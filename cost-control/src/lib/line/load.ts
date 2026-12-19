import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { groupLineMessages, type LineBatch, type LineMessageRow } from './batches'

// อ่านกล่องไลน์ผ่าน service role หลังตรวจบทบาทที่หน้าเว็บแล้ว ไฟล์อยู่ใต้ line/ ซึ่งไม่ผูกกับโครงการใด
export const LINE_ROLES = ['management', 'admin', 'purchasing'] as const

const COLUMNS = 'id, group_id, user_id, sender_name, kind, text, file_path, file_name, content_type, image_set_id, fetch_error, sent_at, handled_at'

export interface LineFile {
  id: string
  name: string
  url: string | null
  content_type: string | null
  error: string | null
}

async function sign(paths: string[]): Promise<Map<string, string>> {
  if (!paths.length) return new Map()
  const db = createAdminClient()
  const { data } = await db.storage.from('project-files').createSignedUrls(paths, 3600)
  return new Map((data ?? []).flatMap(d => (d.signedUrl && d.path ? [[d.path, d.signedUrl] as const] : [])))
}

function fileName(r: LineMessageRow, i: number) {
  if (r.file_name) return r.file_name
  const ext = r.content_type?.includes('pdf') ? 'pdf' : r.content_type?.includes('png') ? 'png' : 'jpg'
  return `line-${i + 1}.${ext}`
}

async function toFiles(rows: LineMessageRow[]): Promise<LineFile[]> {
  const urls = await sign(rows.filter(r => r.file_path).map(r => r.file_path!))
  return rows.map((r, i) => ({
    id: r.id,
    name: fileName(r, i),
    url: r.file_path ? (urls.get(r.file_path) ?? null) : null,
    content_type: r.content_type,
    error: r.fetch_error,
  }))
}

export interface InboxBatch extends Omit<LineBatch, 'files'> {
  files: LineFile[]
  group_name: string | null
}

/** ชุดข้อความย้อนหลัง days วัน เฉพาะชุดที่มีไฟล์แนบ ใหม่สุดก่อน */
export async function loadLineInbox(days = 30): Promise<{ batches: InboxBatch[]; configured: boolean }> {
  const db = createAdminClient()
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const [{ data, error }, { data: groups }] = await Promise.all([
    db.from('line_messages').select(COLUMNS).gte('sent_at', since).order('sent_at', { ascending: false }).limit(1500),
    db.from('line_groups').select('group_id, name'),
  ])
  if (error) return { batches: [], configured: false }
  const names = new Map((groups ?? []).map(g => [g.group_id as string, g.name as string | null]))
  const batches = groupLineMessages((data ?? []) as LineMessageRow[]).filter(b => b.files.length > 0)
  batches.reverse()
  const all = await toFiles(batches.flatMap(b => b.files))
  const byId = new Map(all.map(f => [f.id, f]))
  return {
    configured: true,
    batches: batches.map(b => ({ ...b, files: b.files.map(f => byId.get(f.id)!), group_name: b.group_id ? (names.get(b.group_id) ?? null) : null })),
  }
}

export interface LineSource {
  text: string
  sender_name: string | null
  sent_at: string
  files: LineFile[]
  message_ids: string[]
  handled: boolean
}

/** ข้อความชุดที่เลือกจากกล่องไลน์ สำหรับเปิดในหน้าบันทึกการสั่งซื้อ */
export async function loadLineSource(ids: string[]): Promise<LineSource | null> {
  const clean = ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 60)
  if (!clean.length) return null
  const db = createAdminClient()
  const { data } = await db.from('line_messages').select(COLUMNS).in('id', clean).order('sent_at')
  const rows = (data ?? []) as LineMessageRow[]
  if (!rows.length) return null
  const text = rows
    .filter(r => r.kind === 'text' && r.text)
    .map(r => r.text!.trim())
    .join('\n\n')
  return {
    text,
    sender_name: rows[0].sender_name,
    sent_at: rows[0].sent_at,
    files: await toFiles(rows.filter(r => r.kind !== 'text')),
    message_ids: rows.map(r => r.id),
    handled: rows.every(r => r.handled_at),
  }
}
