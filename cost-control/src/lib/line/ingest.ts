import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { acceptedFile, chatId, type LineEvent } from './events'
import { isJobNotice } from '@/lib/project/job-notice'

const API = 'https://api.line.me/v2/bot'
const DATA_API = 'https://api-data.line.me/v2/bot'

function token(): string {
  return process.env.LINE_CHANNEL_ACCESS_TOKEN ?? ''
}

async function lineGet(url: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: `Bearer ${token()}` }, cache: 'no-store' })
}

// ชื่อผู้ส่งในกลุ่ม ไลน์ไม่ส่งชื่อมากับ webhook ต้องถามแยก ถามไม่ได้ (เช่นยังไม่ได้เป็นเพื่อนกับบอท) ปล่อยว่าง
async function senderName(e: LineEvent, cache: Map<string, string | null>): Promise<string | null> {
  const s = e.source
  if (!s?.userId) return null
  const key = `${chatId(s) ?? ''}:${s.userId}`
  if (cache.has(key)) return cache.get(key)!
  const url =
    s.type === 'group' && s.groupId
      ? `${API}/group/${s.groupId}/member/${s.userId}`
      : s.type === 'room' && s.roomId
        ? `${API}/room/${s.roomId}/member/${s.userId}`
        : `${API}/profile/${s.userId}`
  let name: string | null = null
  try {
    const res = await lineGet(url)
    if (res.ok) name = ((await res.json()) as { displayName?: string }).displayName ?? null
  } catch {
    name = null
  }
  cache.set(key, name)
  return name
}

async function groupName(groupId: string): Promise<string | null> {
  try {
    const res = await lineGet(`${API}/group/${groupId}/summary`)
    return res.ok ? (((await res.json()) as { groupName?: string }).groupName ?? null) : null
  } catch {
    return null
  }
}

// ดึงรูปหรือไฟล์จากไลน์ (ไลน์เก็บไว้ชั่วคราว ต้องดึงทันที) แล้วเก็บใน storage
async function storeContent(db: SupabaseClient, e: LineEvent, ext: string, fallbackType: string): Promise<{ path: string; type: string } | { error: string }> {
  const m = e.message!
  let res: Response
  try {
    res =
      m.contentProvider?.type === 'external' && m.contentProvider.originalContentUrl
        ? await fetch(m.contentProvider.originalContentUrl, { cache: 'no-store' })
        : await lineGet(`${DATA_API}/message/${m.id}/content`)
  } catch (err) {
    return { error: `ดึงไฟล์จากไลน์ไม่สำเร็จ: ${(err as Error).message}` }
  }
  if (!res.ok) return { error: `ดึงไฟล์จากไลน์ไม่สำเร็จ (HTTP ${res.status})` }
  // ไฟล์ Excel ไลน์มักส่งชนิดเป็น octet-stream ใช้ชนิดตามนามสกุลแทน
  const header = res.headers.get('content-type')?.split(';')[0]
  const type = ext === 'xlsx' || ext === 'xlsm' || !header ? fallbackType : header
  const realExt = type === 'image/png' ? 'png' : type === 'application/pdf' ? 'pdf' : type.startsWith('image/') ? 'jpg' : ext
  const month = new Date(e.timestamp).toISOString().slice(0, 7)
  const path = `line/${month}/${m.id}.${realExt}`
  const { error } = await db.storage.from('project-files').upload(path, Buffer.from(await res.arrayBuffer()), { contentType: type, upsert: true })
  return error ? { error: `เก็บไฟล์ไม่สำเร็จ: ${error.message}` } : { path, type }
}

// กลุ่มใหม่ที่ยังไม่กำหนดหน้าที่ ได้รับข้อความแจ้งเปิด Job ตั้งเป็นกลุ่มเปิดงาน
// กลุ่มที่ใช้มาก่อนหน้า (มีข้อความเก่ากว่า 1 วัน) และเคยมีใบสั่งซื้อ ใบแจ้งหนี้ ใบเสร็จ ไม่เปลี่ยนเอง กันกลุ่มจัดซื้อกลายเป็นกลุ่มเปิดงาน
// ชื่อกลุ่มมีคำว่าเปิดงานหรือ job ตั้งให้เลย ผู้ดูแลเปลี่ยนเองได้ที่หน้าเอกสารจากไลน์
async function claimJobGroup(db: SupabaseClient, gid: string, sentAt: string) {
  const { data: g, error } = await db.from('line_groups').select('purpose, name').eq('group_id', gid).maybeSingle()
  if (error || !g || g.purpose) return
  if (!/เปิด\s*(งาน|job)|job/i.test((g.name as string | null) ?? '')) {
    const [{ count: old }, { count: purchases }] = await Promise.all([
      db.from('line_messages').select('id', { count: 'exact', head: true }).eq('group_id', gid).lt('sent_at', new Date(Date.parse(sentAt) - 24 * 3600000).toISOString()),
      db.from('line_messages').select('id', { count: 'exact', head: true }).eq('group_id', gid).in('doc_kind', ['purchase_order', 'invoice', 'receipt']),
    ])
    // กลุ่มเก่าที่เคยมีเอกสารจัดซื้อ คือกลุ่มจัดซื้อ ไม่เปลี่ยน
    if (old !== 0 && purchases !== 0) return
  }
  await db.from('line_groups').update({ purpose: 'jobs' }).eq('group_id', gid).is('purpose', null)
}

function allowed(e: LineEvent): boolean {
  const list = (process.env.LINE_ALLOWED_GROUP_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!list.length) return true
  const id = chatId(e.source)
  return !!id && list.includes(id)
}

// บันทึก event จากไลน์: ข้อความ รูป และไฟล์ PDF เข้ากล่องรับเอกสาร บอทเข้าหรือออกจากกลุ่ม บันทึกชื่อกลุ่ม
// คืน id ของแถวไฟล์ที่เก็บได้ เพื่ออ่านหัวเอกสารต่อ
export async function ingestLineEvents(db: SupabaseClient, events: LineEvent[]): Promise<string[]> {
  const names = new Map<string, string | null>()
  const stored: string[] = []
  for (const e of events) {
    try {
      if (!allowed(e)) continue
      const gid = chatId(e.source)
      if (e.type === 'join' && gid) {
        await db.from('line_groups').upsert({ group_id: gid, name: e.source?.type === 'group' ? await groupName(gid) : null, joined_at: new Date(e.timestamp).toISOString(), left_at: null })
        continue
      }
      if (e.type === 'leave' && gid) {
        await db.from('line_groups').update({ left_at: new Date(e.timestamp).toISOString() }).eq('group_id', gid)
        continue
      }
      if (e.type !== 'message' || !e.message) continue
      const m = e.message
      const file = m.type === 'file' ? acceptedFile(m.fileName) : null
      const kind = m.type === 'text' ? 'text' : m.type === 'image' ? 'image' : file ? 'file' : null
      if (!kind) continue

      // ไลน์ส่ง webhook ซ้ำได้ ข้อความที่มีแล้วข้าม
      const { data: exists } = await db.from('line_messages').select('id').eq('message_id', m.id).maybeSingle()
      if (exists) continue

      const row: Record<string, unknown> = {
        message_id: m.id,
        source_type: e.source?.type ?? 'user',
        group_id: gid,
        user_id: e.source?.userId ?? null,
        sender_name: await senderName(e, names),
        kind,
        text: kind === 'text' ? (m.text ?? '').slice(0, 5000) : null,
        file_name: m.fileName ?? null,
        image_set_id: m.imageSet?.id ?? null,
        image_set_index: m.imageSet?.index ?? null,
        image_set_total: m.imageSet?.total ?? null,
        sent_at: new Date(e.timestamp).toISOString(),
      }
      if (kind !== 'text') {
        const stored = await storeContent(db, e, file?.ext ?? 'jpg', file?.type ?? 'image/jpeg')
        if ('error' in stored) row.fetch_error = stored.error
        else Object.assign(row, { file_path: stored.path, content_type: stored.type })
      }
      // ชื่อกลุ่มที่ยังไม่รู้ (บอทเข้ากลุ่มก่อนเปิดระบบนี้) ถามครั้งเดียว
      if (gid && e.source?.type === 'group') {
        const { data: g } = await db.from('line_groups').select('group_id').eq('group_id', gid).maybeSingle()
        if (!g) await db.from('line_groups').upsert({ group_id: gid, name: await groupName(gid) })
      }
      const { data: inserted, error } = await db.from('line_messages').upsert(row, { onConflict: 'message_id', ignoreDuplicates: true }).select('id')
      if (error) console.error('line ingest insert failed', error.message)
      else if (row.file_path) stored.push(...(inserted ?? []).map(r => r.id as string))
      if (!error && gid && kind === 'text' && isJobNotice(row.text as string)) await claimJobGroup(db, gid, row.sent_at as string)
    } catch (err) {
      console.error('line ingest failed', (err as Error).message)
    }
  }
  return stored
}
