// จัดข้อความแจ้งเปิด Job จากกลุ่มไลน์เป็นงานรอเปิด พร้อมไฟล์ BOQ และ PO ลูกค้าที่ส่งตามมา
// ไฟล์ไปอยู่กับงานที่ชื่อไฟล์ตรงกับชื่องานมากที่สุด ถ้าชื่อไม่บอก ใช้ข้อความแจ้งล่าสุดก่อนหน้าในกลุ่มเดียวกัน
import { normalizeProjectCode, parseJobNotice, projectCodeFromNotice, projectNameFromNotice, splitJobNotices, type NoticePerson } from '@/lib/project/job-notice'
import type { LineMessageRow } from './batches'
import { matchProjectByJob } from '@/lib/purchase/job'

export interface JobLineRow extends LineMessageRow {
  project_id?: string | null
}

export interface JobCard {
  key: string // id ข้อความ:ลำดับงานในข้อความ
  notice_id: string
  segment: number
  segments: number // จำนวนงานในข้อความเดียวกัน
  group_id: string | null
  sender_name: string | null
  sent_at: string
  text: string
  code: string
  name: string
  customer_hint: string | null
  people: NoticePerson[]
  items: string[]
  reuse: boolean // ข้อความบอกว่าใช้ Job เดิม
  // new = เปิดโครงการใหม่, existing = รหัสนี้มีโครงการอยู่แล้วก่อนแจ้ง เพิ่ม BOQ งานเพิ่มในโครงการเดิม
  mode: 'new' | 'existing'
  files: JobLineRow[]
  handled: boolean
  project_id: string | null
}

const HOUR = 3600000

export const SPREADSHEET_TYPES = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel.sheet.macroEnabled.12']
export const isSpreadsheet = (r: { content_type: string | null; file_name: string | null }) =>
  SPREADSHEET_TYPES.includes(r.content_type ?? '') || /\.xls[xm]$/i.test(r.file_name ?? '')

// ตัดส่วนที่ไม่ใช่ชื่องานออกจากชื่อไฟล์: นามสกุล วันที่ เลขเอกสาร ชื่อบริษัทเรา
function stem(s: string): string {
  return s
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\b(po|pr|qt|quotation|boq)[-_ ]?\d*/gi, '')
    .replace(/บจก\.?|บริษัท|จำกัด|เอส\s*-?\s*2000|s\s*-?\s*2000|ค่ะ|ครับ/gi, '')
    .replace(/[\d\s_\-.,()[\]/\\:]+/g, '')
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

/** ความเหมือนระหว่างชื่อไฟล์กับชื่องาน 0 ถึง 1 นับคู่ตัวอักษรที่ตรงกันเทียบกับข้างที่สั้นกว่า */
export function nameSimilarity(fileName: string, title: string): number {
  const a = bigrams(stem(fileName))
  const b = bigrams(stem(title))
  if (a.size < 3 || b.size < 3) return 0
  let hit = 0
  for (const x of a) if (b.has(x)) hit++
  return hit / Math.min(a.size, b.size)
}

const MATCH = 0.45

/**
 * notices: ข้อความทุกกลุ่ม (ข้อความแจ้งเปิด Job ส่งที่กลุ่มไหนก็ขึ้น)
 * files: ไฟล์และรูปจากกลุ่มเปิดงานเท่านั้น
 * คืนงานใหม่สุดก่อน และไฟล์ที่หางานไม่เจอ
 */
export function groupJobNotices(rows: JobLineRow[], jobGroups: Set<string>): { cards: JobCard[]; loose: JobLineRow[] } {
  const sorted = [...rows].sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at))
  const cards: JobCard[] = []
  for (const r of sorted) {
    if (r.kind !== 'text' || !r.text) continue
    const parts = splitJobNotices(r.text)
    parts.forEach((text, i) => {
      const n = parseJobNotice(text)
      cards.push({
        key: `${r.id}:${i}`,
        notice_id: r.id,
        segment: i,
        segments: parts.length,
        group_id: r.group_id,
        sender_name: r.sender_name,
        sent_at: r.sent_at,
        text,
        code: projectCodeFromNotice(n),
        name: projectNameFromNotice(n),
        customer_hint: n.customer_hint,
        people: n.people,
        items: n.items,
        reuse: n.reuse,
        mode: 'new',
        files: [],
        handled: !!r.handled_at,
        project_id: r.project_id ?? null,
      })
    })
  }

  const loose: JobLineRow[] = []
  for (const f of sorted) {
    // ไฟล์ Excel ไม่ใช่เอกสารจัดซื้อ ถือเป็น BOQ ของงานที่แจ้งแม้กลุ่มยังไม่ได้ตั้งเป็นกลุ่มเปิดงาน
    if (f.kind === 'text' || !f.group_id || !(jobGroups.has(f.group_id) || isSpreadsheet(f))) continue
    const t = Date.parse(f.sent_at)
    const near = cards.filter(c => c.group_id === f.group_id && Math.abs(Date.parse(c.sent_at) - t) <= 48 * HOUR)
    let best: JobCard | null = null
    let bestScore = MATCH
    for (const c of near) {
      const score = Math.max(nameSimilarity(f.file_name ?? '', `${c.name} ${c.customer_hint ?? ''}`), ...c.items.map(i => nameSimilarity(f.file_name ?? '', i)))
      // ชื่อเหมือนกันเท่ากัน เลือกงานที่แจ้งก่อนไฟล์และใกล้ที่สุด
      const tie = (Date.parse(c.sent_at) <= t ? 0.01 : 0) - Math.abs(Date.parse(c.sent_at) - t) / (1000 * HOUR)
      if (score + tie > bestScore) {
        best = c
        bestScore = score + tie
      }
    }
    if (!best) {
      // ชื่อไฟล์ไม่บอกว่าเป็นงานไหน: ใช้งานที่แจ้งล่าสุดก่อนไฟล์ใน 24 ชม. หรือที่แจ้งตามมาใน 3 ชม.
      const before = near.filter(c => Date.parse(c.sent_at) <= t && t - Date.parse(c.sent_at) <= 24 * HOUR)
      const after = near.filter(c => Date.parse(c.sent_at) > t && Date.parse(c.sent_at) - t <= 3 * HOUR)
      best = before[before.length - 1] ?? after[0] ?? null
    }
    if (best) best.files.push(f)
    else loose.push(f)
  }
  return { cards: cards.reverse(), loose }
}

/** ชื่อชุด BOQ งานเพิ่มจากไฟล์: รายการงานย่อยในข้อความที่ชื่อตรงกับไฟล์ ถ้าไม่มีใช้ชื่อไฟล์ ตัดเลขลำดับ R1- และ (ok) ออก */
export function setLabelFor(fileName: string, items: string[]): string {
  let best: string | null = null
  let bestScore = MATCH
  for (const item of items) {
    const score = nameSimilarity(fileName, item)
    if (score > bestScore) {
      best = item
      bestScore = score
    }
  }
  const label =
    best ??
    fileName
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/^\s*(?:R|rev|v)?\s*\d+\s*[-_.)]\s*/i, '')
      .replace(/\(\s*ok\s*\)/gi, '')
      .replace(/^\d{4}-\d{1,2}-\d{1,2}\s*/, '')
  return label.replace(/\s+/g, ' ').trim().slice(0, 60)
}

export type ProjectRef = { id: string; code: string; name: string; created_at: string }

// รหัสงานที่มีโครงการอยู่แล้ว: เปิดหลังข้อความแจ้ง (จากไลน์หรือวางข้อความเอง) นับว่าจัดการแล้ว
// เปิดไว้ก่อนข้อความแจ้ง (ใช้ Job เดิม) เป็นงานเพิ่มในโครงการเดิม รอนำเข้า BOQ งานเพิ่ม
export function markOpened(cards: JobCard[], projects: ProjectRef[]): JobCard[] {
  return cards.map(c => {
    const want = normalizeProjectCode(c.code)
    const id = projects.find(p => normalizeProjectCode(p.code) === want)?.id ?? matchProjectByJob(c.code, projects)
    const p = id ? projects.find(x => x.id === id) : null
    if (!p) return c
    if (Date.parse(p.created_at) >= Date.parse(c.sent_at) - 60000) return { ...c, handled: true, project_id: p.id }
    return { ...c, mode: 'existing', project_id: p.id }
  })
}
