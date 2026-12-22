import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { groupLineDocuments, type LineCard, type LineMessageRow } from './batches'
import { documentKey } from '@/lib/purchase/duplicates'

// อ่านกล่องไลน์ผ่าน service role หลังตรวจบทบาทที่หน้าเว็บแล้ว ไฟล์อยู่ใต้ line/ ซึ่งไม่ผูกกับโครงการใด
export const LINE_ROLES = ['management', 'admin', 'purchasing'] as const

const BASE = 'id, group_id, user_id, sender_name, kind, text, file_path, file_name, content_type, image_set_id, fetch_error, sent_at, handled_at'
const DOC = 'doc_kind, doc_no, doc_job, doc_supplier, doc_total, doc_refs, doc_page, doc_read_at, doc_read_error'

export interface LineFile {
  id: string
  name: string
  url: string | null
  content_type: string | null
  error: string | null
  doc_kind: string | null
  doc_no: string | null
  doc_page: string | null
}

export interface InboxCard extends Omit<LineCard, 'main' | 'supporting'> {
  main: LineFile[]
  supporting: LineFile[]
  group_name: string | null
}

type Query = (cols: string) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>

// ฐานข้อมูลที่ยังไม่ได้รัน SQL 0023 ไม่มีช่อง doc_* ถือว่าอ่านแล้วแต่ไม่รู้ชนิด จะแสดงเป็นเอกสารอื่นให้ตรวจเอง
// extra: ช่องจาก SQL รุ่นหลัง (เช่น project_id จาก 0024) ยังไม่ได้รันก็อ่านต่อได้โดยไม่มีช่องนั้น
export async function selectRows<R extends LineMessageRow = LineMessageRow>(q: Query, extra = ''): Promise<{ rows: R[]; documents: boolean; ok: boolean }> {
  if (extra) {
    const withExtra = await q(`${BASE}, ${DOC}, ${extra}`)
    if (!withExtra.error) return { rows: (withExtra.data ?? []) as R[], documents: true, ok: true }
  }
  const full = await q(`${BASE}, ${DOC}`)
  if (!full.error) return { rows: (full.data ?? []) as R[], documents: true, ok: true }
  const base = await q(BASE)
  if (base.error) return { rows: [], documents: false, ok: false }
  return { rows: ((base.data ?? []) as R[]).map(r => ({ ...r, doc_read_at: r.sent_at })), documents: false, ok: true }
}

/** กลุ่มไลน์ที่บอทอยู่ และกลุ่มที่ตั้งเป็นกลุ่มเปิดงาน (ยังไม่ได้รัน SQL 0024 ไม่มีกลุ่มเปิดงาน) */
export async function loadLineGroups(db: SupabaseClient): Promise<{ groups: { group_id: string; name: string | null; purpose: string | null; left_at: string | null }[]; jobs: Set<string>; purposes: boolean }> {
  const full = await db.from('line_groups').select('group_id, name, purpose, left_at')
  if (!full.error) {
    const groups = (full.data ?? []) as { group_id: string; name: string | null; purpose: string | null; left_at: string | null }[]
    return { groups, jobs: new Set(groups.filter(g => g.purpose === 'jobs').map(g => g.group_id)), purposes: true }
  }
  const { data } = await db.from('line_groups').select('group_id, name, left_at')
  return { groups: ((data ?? []) as { group_id: string; name: string | null; left_at: string | null }[]).map(g => ({ ...g, purpose: null })), jobs: new Set(), purposes: false }
}

export async function sign(db: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  if (!paths.length) return new Map()
  const { data } = await db.storage.from('project-files').createSignedUrls(paths, 3600)
  return new Map((data ?? []).flatMap(d => (d.signedUrl && d.path ? [[d.path, d.signedUrl] as const] : [])))
}

export function fileName(r: LineMessageRow) {
  if (r.file_name) return r.file_name
  const ext = r.content_type?.includes('pdf') ? 'pdf' : r.content_type?.includes('png') ? 'png' : 'jpg'
  const label = r.doc_no ? r.doc_no.replace(/[^\p{L}\p{N}-]+/gu, '_') : `line-${r.id.slice(0, 8)}`
  return `${label}${r.doc_page ? `_p${r.doc_page.replace(/\D+/g, '-')}` : ''}.${ext}`
}

async function withUrls(db: SupabaseClient, cards: LineCard[]): Promise<(Omit<InboxCard, 'group_name'>)[]> {
  const rows = cards.flatMap(c => [...c.main, ...c.supporting])
  const urls = await sign(db, rows.filter(r => r.file_path).map(r => r.file_path!))
  const toFile = (r: LineMessageRow): LineFile => ({
    id: r.id,
    name: fileName(r),
    url: r.file_path ? (urls.get(r.file_path) ?? null) : null,
    content_type: r.content_type,
    error: r.fetch_error ?? r.doc_read_error ?? null,
    doc_kind: r.doc_kind ?? null,
    doc_no: r.doc_no ?? null,
    doc_page: r.doc_page ?? null,
  })
  return cards.map(c => ({ ...c, main: c.main.map(toFile), supporting: c.supporting.map(toFile) }))
}

/** ชุดเอกสารย้อนหลัง days วัน ใหม่สุดก่อน */
export async function loadLineInbox(days = 30): Promise<{ cards: InboxCard[]; configured: boolean; documents: boolean; unread: number }> {
  const db = createAdminClient()
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const [res, { groups, jobs }] = await Promise.all([
    selectRows(cols => db.from('line_messages').select(cols).gte('sent_at', since).order('sent_at', { ascending: false }).limit(2000)),
    loadLineGroups(db),
  ])
  if (!res.ok) return { cards: [], configured: false, documents: false, unread: 0 }
  const names = new Map(groups.map(g => [g.group_id, g.name]))
  // กลุ่มเปิดงานส่ง BOQ และ PO ลูกค้า ไม่ใช่เอกสารจัดซื้อ ไปอยู่ที่หน้าสร้างโครงการแทน
  const grouped = groupLineDocuments(res.rows.filter(r => !r.group_id || !jobs.has(r.group_id)))
  await closeRecorded(db, grouped)
  const cards = await withUrls(db, grouped)
  return {
    configured: true,
    documents: res.documents,
    unread: cards.filter(c => c.kind === 'unread').reduce((n, c) => n + c.main.length, 0),
    cards: cards.map(c => ({ ...c, group_name: c.group_id ? (names.get(c.group_id) ?? null) : null })),
  }
}

/**
 * ใบที่บันทึกในระบบแล้ว (เลขที่เอกสารตรงกับรายการสั่งซื้อที่ไม่ยกเลิก และบันทึกหลังไลน์ส่งมา) ย้ายไปจัดการแล้วเอง
 * กันกรณีบันทึกเสร็จแต่ไม่ได้กดทำเครื่องหมาย ใบฉบับแก้ไขที่ส่งมาหลังบันทึกยังรอตรวจตามเดิม
 */
async function closeRecorded(db: SupabaseClient, cards: LineCard[]): Promise<void> {
  const open = cards.filter(c => c.kind === 'purchase' && !c.handled && documentKey(c.doc_no))
  if (!open.length) return
  const keys = [...new Set(open.map(c => documentKey(c.doc_no)!))]
  const { data, error } = await db.from('purchase_requests').select('document_key, created_at').in('document_key', keys).neq('status', 'cancelled')
  if (error || !data?.length) return
  const saved = new Map<string, string>()
  for (const r of data as { document_key: string; created_at: string }[]) {
    const prev = saved.get(r.document_key)
    if (!prev || r.created_at > prev) saved.set(r.document_key, r.created_at)
  }
  const now = new Date().toISOString()
  const ids: string[] = []
  for (const c of open) {
    const at = saved.get(documentKey(c.doc_no)!)
    if (!at || Date.parse(at) < Date.parse(c.end)) continue
    ids.push(...c.file_ids)
    c.handled = true
    for (const r of [...c.main, ...c.supporting]) r.handled_at = now
  }
  if (ids.length) await db.from('line_messages').update({ handled_at: now }).in('id', ids).is('handled_at', null)
}

export interface LineSource {
  text: string
  sender_name: string | null
  sent_at: string
  main: LineFile[]
  supporting: LineFile[]
  message_ids: string[]
  handled: boolean
}

/** ชุดเอกสารที่เลือกจากกล่องไลน์ จัดชุดใหม่จากข้อความรอบๆ ให้ได้ข้อความขออนุมัติที่ตรงกับใบนั้น */
export async function loadLineSource(ids: string[]): Promise<LineSource | null> {
  const clean = ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 60)
  if (!clean.length) return null
  const db = createAdminClient()
  const picked = await selectRows(cols => db.from('line_messages').select(cols).in('id', clean))
  if (!picked.rows.length) return null
  const times = picked.rows.map(r => Date.parse(r.sent_at))
  const from = new Date(Math.min(...times) - 72 * 3600000).toISOString()
  const to = new Date(Math.max(...times) + 72 * 3600000).toISOString()
  const groupIds = [...new Set(picked.rows.map(r => r.group_id).filter((g): g is string => !!g))]
  const around = await selectRows(cols => {
    const q = db.from('line_messages').select(cols).gte('sent_at', from).lte('sent_at', to)
    return groupIds.length ? q.in('group_id', groupIds) : q.in('id', clean)
  })
  const cards = groupLineDocuments(around.rows).filter(c => c.file_ids.some(id => clean.includes(id)))
  if (!cards.length) return null
  const [card] = await withUrls(db, [
    {
      ...cards[0],
      main: cards.flatMap(c => c.main).filter(r => clean.includes(r.id)),
      supporting: cards.flatMap(c => c.supporting).filter(r => clean.includes(r.id)),
      text: [...new Set(cards.map(c => c.text).filter(Boolean))].join('\n\n'),
    },
  ])
  return {
    text: card.text,
    sender_name: card.sender_name,
    sent_at: card.start,
    main: card.main,
    supporting: card.supporting,
    message_ids: clean,
    handled: picked.rows.every(r => r.handled_at),
  }
}
