// จัดเอกสารจากไลน์เป็นชุดตามเนื้อหาเอกสาร ไม่ใช้เวลาที่ส่ง เพราะจัดซื้อมักส่งหลายใบหลายงานรวดเดียว
// ใบสั่งซื้อ (หรือใบแจ้งหนี้ ใบเสร็จ) หนึ่งเลขที่ = หนึ่งชุด หลายหน้าที่เลขเดียวกันรวมกัน
// PR ใบเสนอราคา ใบส่งของ ไปอยู่กับใบสั่งซื้อที่อ้างเลขถึงกัน หรือเลขงานและผู้ขายตรงกันและส่งใกล้กันที่สุด
// ข้อความขออนุมัติแยกเป็นช่วง "ฉบับที่ n" แล้วไปอยู่กับใบสั่งซื้อที่เลขตรงกัน
import { documentDigits, documentKey, sameSupplierName } from '@/lib/purchase/duplicates'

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
  doc_kind?: string | null
  doc_no?: string | null
  doc_job?: string | null
  doc_supplier?: string | null
  doc_total?: number | string | null
  doc_refs?: string[] | null
  doc_page?: string | null
  doc_read_at?: string | null
  doc_read_error?: string | null
}

export type CardKind = 'purchase' | 'supporting' | 'other' | 'unread'

export interface LineCard {
  key: string
  kind: CardKind
  group_id: string | null
  sender_name: string | null
  start: string
  end: string
  doc_kind: string | null
  doc_no: string | null
  doc_job: string | null
  supplier: string | null
  total: number | null
  main: LineMessageRow[] // หน้าเอกสารหลักของชุด
  supporting: LineMessageRow[] // PR ใบเสนอราคา ใบส่งของ ที่แนบประกอบ
  text: string
  job_codes: string[]
  file_ids: string[]
  handled: boolean
}

export const PRIMARY_KINDS = ['purchase_order', 'invoice', 'receipt']
export const SUPPORTING_KINDS = ['purchase_request', 'quotation', 'delivery_note']

/** เลข job ในข้อความ เช่น "A6812-02 (S079)" "A6910-04(V099)" ตามลำดับที่พบ ไม่ซ้ำ */
export function jobCodesIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.toUpperCase().matchAll(/\b([A-Z]{1,3}\s?\d{3,6}\s?-\s?\d{1,4})(\s*\(\s*[A-Z]\s?\d{2,4}\s*\))?/g)) {
    const code = m[1].replace(/\s+/g, '') + (m[2] ? ` (${m[2].replace(/[\s()]/g, '')})` : '')
    if (!out.includes(code)) out.push(code)
  }
  return out
}

// รหัสงานแกน เช่น A6812-02 ใช้เทียบว่าสองเอกสารเป็นงานเดียวกัน
function coreJobs(text: string | null | undefined): string[] {
  return [...new Set((text ?? '').toUpperCase().replace(/\s+/g, '').match(/[A-Z]{1,3}\d{3,6}-\d{1,4}/g) ?? [])]
}

/** งานเดียวกันไหม null = บอกไม่ได้ เพราะใบใดใบหนึ่งไม่มีเลขงาน */
function sameJob(a: string | null | undefined, b: string | null | undefined): boolean | null {
  const x = coreJobs(a)
  const y = coreJobs(b)
  if (!x.length || !y.length) return null
  return x.some(j => y.includes(j))
}

const digitsOf = (s: string | null | undefined) => (s ?? '').match(/\d{5,}/g) ?? []
const hours = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 3600000
const isPending = (r: LineMessageRow) => !!r.file_path && !r.doc_read_at

type Draft = LineCard & { numbers: Set<string>; pieces: string[] }

function newCard(r: LineMessageRow, kind: CardKind): Draft {
  return {
    key: r.id,
    kind,
    group_id: r.group_id,
    sender_name: r.sender_name,
    start: r.sent_at,
    end: r.sent_at,
    doc_kind: r.doc_kind ?? null,
    doc_no: r.doc_no ?? null,
    doc_job: r.doc_job ?? null,
    supplier: r.doc_supplier ?? null,
    total: r.doc_total == null ? null : Number(r.doc_total),
    main: [],
    supporting: [],
    text: '',
    job_codes: [],
    file_ids: [],
    handled: true,
    numbers: new Set(),
    pieces: [],
  }
}

function addTo(card: Draft, r: LineMessageRow, as: 'main' | 'supporting') {
  card[as].push(r)
  if (r.sent_at < card.start) card.start = r.sent_at
  if (r.sent_at > card.end) card.end = r.sent_at
  for (const d of [...digitsOf(r.doc_no), ...(r.doc_refs ?? []).flatMap(digitsOf)]) card.numbers.add(d)
  if (as === 'main') {
    card.doc_job ??= r.doc_job ?? null
    card.supplier ??= r.doc_supplier ?? null
    if (card.total == null && r.doc_total != null) card.total = Number(r.doc_total)
  }
}

// ช่วงข้อความ: หัวข้อความ (เช่น "ขออนุมัติการสั่งซื้อ จำนวน 2 ฉบับ") ต่อด้วยแต่ละ "ฉบับที่ n"
export function textSegments(text: string): { body: string; digits: string[]; jobs: string[] }[] {
  const parts = text.split(/(?=ฉบับที่\s*\d+)/)
  const head = /^ฉบับที่\s*\d+/.test(parts[0]) ? '' : parts.shift()!.trim()
  const segs = parts.length ? parts.map(p => (head ? `${head}\n${p.trim()}` : p.trim())) : [head]
  return segs.filter(Boolean).map(body => ({ body, digits: digitsOf(body), jobs: coreJobs(body) }))
}

export function groupLineDocuments(rows: LineMessageRow[]): LineCard[] {
  const sorted = [...rows].sort((a, b) => a.sent_at.localeCompare(b.sent_at))
  const files = sorted.filter(r => r.kind !== 'text')
  const cards: Draft[] = []
  const byNo = new Map<string, Draft>()

  // 1. เอกสารหลัก รวมหน้าที่เลขที่เดียวกัน ใบที่จัดการแล้วกับใบใหม่เลขเดียวกัน (ฉบับแก้ไข) แยกชุด
  for (const r of files) {
    if (isPending(r) || !PRIMARY_KINDS.includes(r.doc_kind ?? '')) continue
    const no = documentDigits(r.doc_no) ?? documentKey(r.doc_no)
    const k = no ? `${r.group_id}|${no}|${r.handled_at ? 'h' : 'p'}` : null
    let card = k ? byNo.get(k) : undefined
    if (!card) {
      card = newCard(r, 'purchase')
      cards.push(card)
      if (k) byNo.set(k, card)
    }
    addTo(card, r, 'main')
  }
  const purchases = [...cards]

  // 2. เอกสารประกอบ ไปอยู่กับใบหลักที่ตรงที่สุด ไม่เจอเป็นชุดเอกสารประกอบของตัวเอง
  const supportByNo = new Map<string, Draft>()
  for (const r of files) {
    if (isPending(r) || !SUPPORTING_KINDS.includes(r.doc_kind ?? '')) continue
    const own = new Set([...digitsOf(r.doc_no), ...(r.doc_refs ?? []).flatMap(digitsOf)])
    let best: Draft | null = null
    let bestScore = 0
    for (const c of purchases) {
      if (c.group_id !== r.group_id) continue
      const dt = hours(r.sent_at, c.start)
      if (dt > 72) continue
      const linked = [...own].some(d => c.numbers.has(d))
      const job = sameJob(r.doc_job, c.doc_job)
      const bothSuppliers = !!r.doc_supplier && !!c.supplier
      const supplierOk = sameSupplierName(r.doc_supplier, c.supplier)
      let score = 0
      if (linked) score = 1000
      else if (job === false || (bothSuppliers && !supplierOk)) continue
      else if (job === true) score = 100 + (bothSuppliers ? 50 : 0)
      else if (r.user_id === c.main[0]?.user_id && dt <= 2) score = 20 + (bothSuppliers ? 50 : 0)
      else continue
      score += r.user_id === c.main[0]?.user_id ? 5 : 0
      score -= Math.min(dt, 72) / 10
      if (score > bestScore) {
        best = c
        bestScore = score
      }
    }
    if (best) {
      addTo(best, r, 'supporting')
      continue
    }
    const no = documentDigits(r.doc_no) ?? documentKey(r.doc_no)
    const k = no ? `${r.group_id}|${r.doc_kind}|${no}` : null
    let card = k ? supportByNo.get(k) : undefined
    if (!card) {
      card = newCard(r, 'supporting')
      cards.push(card)
      if (k) supportByNo.set(k, card)
    }
    addTo(card, r, 'main')
  }

  // 3. ยังไม่ได้อ่าน (รูปที่ส่งพร้อมกันอยู่ด้วยกัน) และเอกสารอื่นหรืออ่านไม่สำเร็จ แสดงแยกให้ตรวจเอง
  const unreadBySet = new Map<string, Draft>()
  for (const r of files) {
    if (isPending(r)) {
      let card = r.image_set_id ? unreadBySet.get(r.image_set_id) : undefined
      if (!card) {
        card = newCard(r, 'unread')
        cards.push(card)
        if (r.image_set_id) unreadBySet.set(r.image_set_id, card)
      }
      addTo(card, r, 'main')
    } else if (!PRIMARY_KINDS.includes(r.doc_kind ?? '') && !SUPPORTING_KINDS.includes(r.doc_kind ?? '')) {
      const card = newCard(r, 'other')
      cards.push(card)
      addTo(card, r, 'main')
    }
  }

  // 4. ข้อความขออนุมัติ แต่ละช่วงไปอยู่กับชุดที่เลขเอกสารตรงกัน ถ้าไม่มีเลขใช้เลขงานจากคนส่งเดียวกันในเวลาใกล้กัน
  for (const t of sorted) {
    if (t.kind !== 'text' || !t.text) continue
    for (const seg of textSegments(t.text)) {
      const near = cards.filter(c => c.group_id === t.group_id && hours(t.sent_at, c.start) <= 24)
      let hits = seg.digits.length ? near.filter(c => seg.digits.some(d => c.numbers.has(d))) : []
      if (!hits.length && seg.jobs.length) {
        hits = near.filter(c => c.main[0]?.user_id === t.user_id && hours(t.sent_at, c.start) <= 2 && sameJob(seg.jobs.join(' '), c.doc_job) === true)
      }
      for (const c of hits) if (!c.pieces.includes(seg.body)) c.pieces.push(seg.body)
    }
  }

  return cards
    .map(({ numbers: _n, pieces, ...c }) => {
      void _n
      const all = [...c.main, ...c.supporting]
      const text = pieces.join('\n\n')
      return {
        ...c,
        text,
        job_codes: jobCodesIn([c.doc_job ?? '', ...c.supporting.map(s => s.doc_job ?? ''), text].join('\n')),
        file_ids: all.map(r => r.id),
        handled: all.every(r => r.handled_at),
      }
    })
    .sort((a, b) => b.end.localeCompare(a.end))
}
