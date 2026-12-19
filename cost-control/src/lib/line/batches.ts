// จัดข้อความจากไลน์เป็นชุด: จัดซื้อส่งข้อความขออนุมัติ (บอกเลข job) แล้วแนบรูป PO PR ใบเสนอราคา ตามมา
// ข้อความและรูปจากคนเดียวกันในกลุ่มเดียวกันที่ส่งห่างกันไม่เกิน GAP นาทีนับเป็นชุดเดียว
// รูปที่ส่งพร้อมกันหลายรูป (imageSet เดียวกัน) อยู่ชุดเดียวกันเสมอ

export interface LineMessageRow {
  id: string
  group_id: string | null
  user_id: string | null
  sender_name: string | null
  kind: 'text' | 'image' | 'file'
  text: string | null
  file_path: string | null
  file_name: string | null
  content_type: string | null
  image_set_id: string | null
  fetch_error: string | null
  sent_at: string
  handled_at: string | null
}

export interface LineBatch {
  key: string // id ของข้อความแรกในชุด
  group_id: string | null
  sender_name: string | null
  start: string
  end: string
  text: string
  files: LineMessageRow[]
  message_ids: string[]
  handled: boolean
  job_codes: string[]
}

export const GAP_MINUTES = 10

/** เลข job ในข้อความ เช่น "A6812-02 (S079)" "A6910-04(V099)" ตามลำดับที่พบ ไม่ซ้ำ */
export function jobCodesIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.toUpperCase().matchAll(/\b([A-Z]{1,3}\s?\d{3,6}\s?-\s?\d{1,4})(\s*\(\s*[A-Z]\s?\d{2,4}\s*\))?/g)) {
    const code = m[1].replace(/\s+/g, '') + (m[2] ? ` (${m[2].replace(/[\s()]/g, '')})` : '')
    if (!out.includes(code)) out.push(code)
  }
  return out
}

export function groupLineMessages(rows: LineMessageRow[], gapMinutes = GAP_MINUTES): LineBatch[] {
  const sorted = [...rows].sort((a, b) => a.sent_at.localeCompare(b.sent_at))
  const gap = gapMinutes * 60000
  const batches: (LineBatch & { last: number; members: LineMessageRow[] })[] = []
  const open = new Map<string, (typeof batches)[number]>()
  const bySet = new Map<string, (typeof batches)[number]>()

  for (const r of sorted) {
    const t = Date.parse(r.sent_at)
    const who = `${r.group_id ?? 'dm'}:${r.user_id ?? r.sender_name ?? '?'}`
    let b = (r.image_set_id && bySet.get(r.image_set_id)) || open.get(who)
    if (b && !(r.image_set_id && bySet.get(r.image_set_id) === b) && t - b.last > gap) b = undefined
    if (!b) {
      b = { key: r.id, group_id: r.group_id, sender_name: r.sender_name, start: r.sent_at, end: r.sent_at, text: '', files: [], message_ids: [], handled: true, job_codes: [], last: t, members: [] }
      batches.push(b)
      open.set(who, b)
    }
    b.members.push(r)
    b.last = Math.max(b.last, t)
    b.end = r.sent_at
    if (r.image_set_id) bySet.set(r.image_set_id, b)
  }

  return batches.map(({ members, ...rest }) => {
    const { last: _, ...b } = rest
    void _
    const text = members
      .filter(m => m.kind === 'text' && m.text)
      .map(m => m.text!.trim())
      .join('\n\n')
    return {
      ...b,
      text,
      files: members.filter(m => m.kind !== 'text'),
      message_ids: members.map(m => m.id),
      handled: members.every(m => m.handled_at),
      job_codes: jobCodesIn(text),
    }
  })
}
