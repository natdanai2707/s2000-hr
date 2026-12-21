import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { fileName, loadLineGroups, selectRows, sign, type LineFile } from './load'
import { groupJobNotices, isSpreadsheet, type JobCard, type JobLineRow } from './jobs'
import { normalizeProjectCode } from '@/lib/project/job-notice'

// งานรอเปิดจากไลน์ อ่านผ่าน service role หลังหน้าเว็บตรวจบทบาทผู้เปิดงานแล้ว (ผู้จัดการโครงการไม่มีสิทธิ์อ่านตารางไลน์โดยตรง)
export const JOB_OPENERS = ['management', 'admin', 'project_manager'] as const

export interface JobFile extends LineFile {
  spreadsheet: boolean
  total: number | null
}

export interface JobInboxCard extends Omit<JobCard, 'files'> {
  files: JobFile[]
  group_name: string | null
}

const PROJECT_COL = 'project_id'

function toJobFile(r: JobLineRow, urls: Map<string, string>): JobFile {
  return {
    id: r.id,
    name: fileName(r),
    url: r.file_path ? (urls.get(r.file_path) ?? null) : null,
    content_type: r.content_type,
    error: r.fetch_error ?? null,
    doc_kind: r.doc_kind ?? null,
    doc_no: r.doc_no ?? null,
    doc_page: r.doc_page ?? null,
    spreadsheet: isSpreadsheet(r),
    total: r.doc_total == null ? null : Number(r.doc_total),
  }
}

// งานที่เปิดโครงการแล้ว (เปิดจากไลน์ หรือวางข้อความเปิดเอง) นับว่าจัดการแล้ว ไม่ต้องเปิดซ้ำ
async function openedCodes(): Promise<Map<string, string>> {
  const { data } = await createAdminClient().from('projects').select('id, code').limit(5000)
  return new Map((data ?? []).map(p => [normalizeProjectCode(p.code as string), p.id as string]))
}

function markOpened(cards: JobCard[], opened: Map<string, string>): JobCard[] {
  return cards.map(c => {
    const id = opened.get(normalizeProjectCode(c.code))
    return id ? { ...c, handled: true, project_id: id } : c
  })
}

async function toCards(cards: JobCard[], names: Map<string, string | null>): Promise<JobInboxCard[]> {
  const db = createAdminClient()
  const rows = cards.flatMap(c => c.files)
  const urls = await sign(db, rows.filter(r => r.file_path).map(r => r.file_path!))
  return cards.map(c => ({ ...c, files: c.files.map(r => toJobFile(r, urls)), group_name: c.group_id ? (names.get(c.group_id) ?? null) : null }))
}

/** งานที่แจ้งเปิดในไลน์ days วันล่าสุด ใหม่สุดก่อน */
export async function loadJobInbox(days = 30): Promise<{ cards: JobInboxCard[]; configured: boolean }> {
  const db = createAdminClient()
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const [res, { groups, jobs }, opened] = await Promise.all([
    selectRows<JobLineRow>(cols => db.from('line_messages').select(cols).gte('sent_at', since).order('sent_at', { ascending: false }).limit(2000), PROJECT_COL),
    loadLineGroups(db),
    openedCodes(),
  ])
  if (!res.ok) return { cards: [], configured: false }
  const cards = markOpened(groupJobNotices(res.rows, jobs).cards, opened)
  return { cards: await toCards(cards, new Map(groups.map(g => [g.group_id, g.name]))), configured: true }
}

/** งานเดียวจากไลน์ตาม key "id ข้อความ:ลำดับ" พร้อมไฟล์อื่นในกลุ่มช่วงเดียวกันที่ยังไม่รู้ว่าเป็นของงานไหน ให้ผู้ใช้เลือกเพิ่มได้ */
export async function loadJobCard(key: string): Promise<{ card: JobInboxCard; others: JobFile[] } | null> {
  const m = /^([0-9a-f-]{36}):(\d{1,2})$/i.exec(key)
  if (!m) return null
  const db = createAdminClient()
  const picked = await selectRows<JobLineRow>(cols => db.from('line_messages').select(cols).eq('id', m[1]), PROJECT_COL)
  const notice = picked.rows[0]
  if (!notice) return null
  const t = Date.parse(notice.sent_at)
  const from = new Date(t - 72 * 3600000).toISOString()
  const to = new Date(t + 72 * 3600000).toISOString()
  const [around, { groups, jobs }, opened] = await Promise.all([
    notice.group_id
      ? selectRows<JobLineRow>(cols => db.from('line_messages').select(cols).eq('group_id', notice.group_id!).gte('sent_at', from).lte('sent_at', to).limit(500), PROJECT_COL)
      : Promise.resolve({ rows: [notice], documents: true, ok: true }),
    loadLineGroups(db),
    openedCodes(),
  ])
  const grouped = groupJobNotices(around.rows, jobs)
  const cards = markOpened(grouped.cards, opened)
  const loose = grouped.loose
  const card = cards.find(c => c.key === key)
  if (!card) return null
  const names = new Map(groups.map(g => [g.group_id, g.name]))
  // ไฟล์ที่ไม่ได้อยู่กับงานนี้: ไฟล์ที่หางานไม่เจอ และไฟล์ของงานอื่นที่ยังไม่เปิด (บอทอาจจับคู่ผิด)
  const near = (r: JobLineRow) => Math.abs(Date.parse(r.sent_at) - t) <= 48 * 3600000
  const otherRows = [...loose, ...cards.filter(c => c.key !== key && !c.handled).flatMap(c => c.files)].filter(near)
  const [full, extra] = await toCards([card, { ...card, key: 'others', files: otherRows }], names)
  return { card: full, others: extra.files }
}

// เรียกจาก openJob หลังตรวจสิทธิ์และสร้างโครงการสำเร็จเท่านั้น ไม่ใช่ server action
/** ผูกข้อความแจ้งเปิด Job และไฟล์จากไลน์เข้ากับโครงการที่เปิดแล้ว ยังไม่ได้รัน SQL 0024 ทำเครื่องหมายจัดการแล้วอย่างเดียว */
export async function linkLineJob(ids: string[], projectId: string, userId: string): Promise<void> {
  const clean = ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100)
  if (!clean.length) return
  const db = createAdminClient()
  const base = { handled_at: new Date().toISOString(), handled_by: userId }
  const { error } = await db.from('line_messages').update({ ...base, project_id: projectId }).in('id', clean)
  if (error) await db.from('line_messages').update(base).in('id', clean)
}

/** ไฟล์จากไลน์ที่ผูกกับโครงการตอนเปิดงาน (PO ลูกค้า BOQ) หน้าโครงการตรวจสิทธิ์เห็นโครงการแล้ว */
export async function loadProjectLineFiles(projectId: string): Promise<JobFile[]> {
  const db = createAdminClient()
  const { data, error } = await db
    .from('line_messages')
    .select('id, file_path, file_name, content_type, fetch_error, doc_kind, doc_no, doc_page, doc_total, sent_at')
    .eq('project_id', projectId)
    .neq('kind', 'text')
    .order('sent_at')
  if (error || !data?.length) return []
  const rows = data as unknown as JobLineRow[]
  const urls = await sign(db, rows.filter(r => r.file_path).map(r => r.file_path!))
  return rows.map(r => toJobFile(r, urls))
}
