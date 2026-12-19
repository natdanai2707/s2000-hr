import type { SupabaseClient } from '@supabase/supabase-js'
import type { RevisionLine } from './revision'

// กันบันทึกการสั่งซื้อซ้ำ: เลขที่เอกสารเดียวกัน หรือโครงการ ผู้ขาย และยอดเดียวกันภายใน 90 วัน

export interface DuplicatePurchase {
  id: string
  pr_no: string
  project_code: string
  supplier_name: string | null
  suppliers: string[]
  document_no: string | null
  total_amount: number
  created_at: string
  // document_no = เลขที่เอกสารตรงกัน, document_similar = เลขชุดเดียวกัน, same_total = ยอดตรงกัน, same_items = รายการ BOQ ชุดเดียวกัน
  // manual = ผู้ใช้เลือกเองว่าใบนี้แก้ไขจากใบไหน
  reason: 'document_no' | 'document_similar' | 'same_total' | 'same_items' | 'manual'
  status: string
  project_id: string
  requested_by: string | null
  // รายการในใบเดิม ใช้เทียบว่าเป็นใบซ้ำทั้งใบหรือฉบับแก้ไข
  items: (RevisionLine & { qty_factor: number | null })[]
  // บันทึกฉบับแก้ไขแทนใบนี้ได้หรือไม่: cancel = ยังไม่อนุมัติ ยกเลิกได้, void = บันทึกซื้อตรง ยกเลิกพร้อมต้นทุน
  replace: 'cancel' | 'void' | null
  replace_block: string | null
}

export const PRE_APPROVAL_STATUSES = ['draft', 'pending_pm', 'pending_management', 'rejected']

// ตัดช่องว่างและเครื่องหมาย เหลือตัวอักษรกับตัวเลข ตัวพิมพ์เล็ก
export function documentKey(no: string | null | undefined): string | null {
  const k = (no ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  return k.length >= 3 ? k : null
}

// ชื่อผู้ขายแบบตัดคำนำหน้าและท้ายนิติบุคคล "บริษัท ไทยสุราษฎร์สตีล จำกัด" กับ "บจก.ไทยสุราษฎร์สตีล" เป็นชื่อเดียวกัน
export function supplierKey(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/บริษัท|บจก\.?|หจก\.?|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วน|ห้าง|ร้าน|จำกัด|\(มหาชน\)|มหาชน|สำนักงานใหญ่|สาขา\s*\d*/g, '')
    .replace(/\b(co|company|ltd|limited|inc|plc|part|corp)\b\.?/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '')
}

/** ผู้ขายเดียวกันหรือไม่ ไม่รู้ชื่อฝั่งใดฝั่งหนึ่งถือว่าอาจเป็นรายเดียวกัน ชื่อสั้นยาวต่างกันให้ดูว่าชื่อหนึ่งอยู่ในอีกชื่อ */
export function sameSupplierName(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = supplierKey(a)
  const y = supplierKey(b)
  if (!x || !y) return true
  if (x === y) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short.length >= 4 && long.includes(short)
}

export type Row = {
  id: string
  pr_no: string
  document_no?: string | null
  note: string | null
  total_amount: number | string
  created_at: string
  status: string
  project_id: string
  requested_by: string | null
  projects: { code: string } | null
  purchase_request_items: { supplier_name: string | null; boq_item_id: string; description: string; qty: number | string; unit: string | null; unit_price: number | string; qty_factor: number | string | null }[] | null
}

/** เลขชุดยาวที่สุดในเลขที่เอกสาร (อย่างน้อย 5 หลัก) ใช้จับคู่ "PB6910108" กับ "6910108" หรือ "PO-6910108 Rev.1" */
export function documentDigits(no: string | null | undefined): string | null {
  const runs = (no ?? '').match(/\d+/g) ?? []
  const best = runs.reduce((a, b) => (b.length > a.length ? b : a), '')
  return best.length >= 5 ? best : null
}

/**
 * สัดส่วนรายการ BOQ ที่ตรงกันของสองใบ (เทียบกับใบที่มีรายการมากกว่า) 1 = รายการ BOQ ชุดเดียวกันทั้งหมด
 * ฉบับแก้ไขที่ตัดหรือเพิ่มบางบรรทัดยังได้ค่าสูง ส่วนการซื้อรอบใหม่ที่มีของซ้ำบางตัวได้ค่าต่ำ
 */
export function itemOverlap(a: string[], b: string[]): number {
  const A = new Set(a)
  const B = new Set(b)
  if (!A.size || !B.size) return 0
  let shared = 0
  for (const x of A) if (B.has(x)) shared++
  return shared / Math.max(A.size, B.size)
}

// เกณฑ์ใบที่รายการ BOQ ตรงกันจนน่าจะเป็นฉบับแก้ไข เอกสารที่ระบุว่าเป็นฉบับแก้ไขใช้เกณฑ์ต่ำลง
const OVERLAP_MIN = 0.75
const OVERLAP_MIN_REVISED = 0.5

/** เอกสารบอกว่าเป็นฉบับแก้ไขหรือไม่ จากข้อสังเกตที่ Claude อ่านได้ */
export function looksRevised(texts: (string | null | undefined)[]): boolean {
  return texts.some(t => /revis|rev\.\s*\d|ฉบับแก้|แก้ไข\s*po|ขออนุญาตแก้ไข|ฉบับที่\s*[2-9]/i.test(t ?? ''))
}

const missingColumn = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST204' || e.code === '42703' || /column|schema cache/i.test(e.message ?? ''))

// ฐานข้อมูลที่ยังไม่ได้รัน migration เลขที่เอกสาร ยังหาจากหมายเหตุและรายการได้
export async function hasDocumentColumns(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from('purchase_requests').select('document_no, document_key').limit(1)
  return !missingColumn(error)
}

export function prSelect(hasDocCols: boolean): string {
  const items = 'purchase_request_items(supplier_name, boq_item_id, description, qty, unit, unit_price, qty_factor)'
  const base = `id, pr_no, total_amount, created_at, status, project_id, requested_by, note, projects(code), ${items}`
  return hasDocCols ? `${base}, document_no` : base
}

export function toDuplicate(r: Row, reason: DuplicatePurchase['reason']): DuplicatePurchase {
  const suppliers = [...new Set((r.purchase_request_items ?? []).map(i => i.supplier_name).filter((n): n is string => !!n))]
  return {
    id: r.id,
    pr_no: r.pr_no,
    project_code: r.projects?.code ?? '',
    supplier_name: suppliers[0] ?? null,
    suppliers,
    document_no: r.document_no ?? null,
    total_amount: Number(r.total_amount),
    created_at: r.created_at,
    reason,
    status: r.status,
    project_id: r.project_id,
    requested_by: r.requested_by,
    items: (r.purchase_request_items ?? []).map(i => ({
      boq_item_id: i.boq_item_id,
      description: i.description,
      qty: Number(i.qty),
      unit: i.unit,
      unit_price: Number(i.unit_price),
      qty_factor: i.qty_factor === null ? null : Number(i.qty_factor),
    })),
    replace: null,
    replace_block: null,
  }
}

// ใช้ client ที่เห็นทุกโครงการ (service role) เพราะใบซ้ำอาจถูกบันทึกไว้คนละโครงการที่ผู้ใช้มองไม่เห็น
export async function findDuplicatePurchases(
  db: SupabaseClient,
  input: { project_id: string; document_no: string | null; total: number; supplier_name: string | null; boq_item_ids?: string[]; revised_hint?: boolean }
): Promise<DuplicatePurchase[]> {
  const hasDocCols = await hasDocumentColumns(db)
  const select = prSelect(hasDocCols)
  const key = documentKey(input.document_no)
  const digits = documentDigits(input.document_no)
  const since = new Date(Date.now() - 90 * 86400000).toISOString()
  const itemSince = new Date(Date.now() - 180 * 86400000).toISOString()
  const none = Promise.resolve({ data: [] as Row[] })
  const boqIds = [...new Set(input.boq_item_ids ?? [])].filter(Boolean)

  const [byDoc, byDigits, byTotal, byItemRefs] = await Promise.all([
    key && hasDocCols ? db.from('purchase_requests').select(select).eq('document_key', key).neq('status', 'cancelled').limit(5) : none,
    // เลขชุดเดียวกันแม้ตัวอักษรนำหน้าหรือคำต่อท้ายต่างกัน รวมใบเก่าที่เลขเอกสารไปอยู่ในหมายเหตุ
    digits
      ? db
          .from('purchase_requests')
          .select(select)
          .or(hasDocCols ? `document_key.like.*${digits}*,note.ilike.*${digits}*` : `note.ilike.*${digits}*`)
          .neq('status', 'cancelled')
          .limit(5)
      : none,
    input.total > 0
      ? db
          .from('purchase_requests')
          .select(select)
          .eq('project_id', input.project_id)
          .neq('status', 'cancelled')
          .gte('created_at', since)
          .gte('total_amount', input.total - 0.5)
          .lte('total_amount', input.total + 0.5)
          .limit(10)
      : none,
    boqIds.length
      ? db.from('purchase_request_items').select('pr_id').in('boq_item_id', boqIds).gte('created_at', itemSince).limit(300)
      : Promise.resolve({ data: [] as { pr_id: string }[] }),
  ])

  // ใบในโครงการเดียวกันที่ใช้รายการ BOQ ชุดเดียวกัน (ฉบับแก้ไขที่ยอดเปลี่ยนและเลขเอกสารไม่ตรง)
  const refIds = [...new Set(((byItemRefs.data ?? []) as { pr_id: string }[]).map(r => r.pr_id))].slice(0, 60)
  const byItems = refIds.length
    ? await db.from('purchase_requests').select(select).in('id', refIds).eq('project_id', input.project_id).neq('status', 'cancelled')
    : { data: [] as Row[] }

  const out = new Map<string, DuplicatePurchase>()
  // ผู้ขายเดียวกันเมื่อชื่อใดชื่อหนึ่งในใบเดิมตรงกับผู้ขายของใบนี้
  const sameSupplier = (d: DuplicatePurchase) =>
    !d.items.length || d.suppliers.length === 0 || d.suppliers.some(n => sameSupplierName(n, input.supplier_name))

  for (const r of (byDoc.data ?? []) as unknown as Row[]) out.set(r.id, toDuplicate(r, 'document_no'))
  for (const r of (byDigits.data ?? []) as unknown as Row[]) {
    if (out.has(r.id)) continue
    const d = toDuplicate(r, 'document_similar')
    // เลขชุดตรงกันแต่คนละผู้ขาย อาจเป็นเลขบังเอิญซ้ำ ไม่นับ
    if (sameSupplier(d)) out.set(r.id, d)
  }
  for (const r of (byTotal.data ?? []) as unknown as Row[]) {
    if (out.has(r.id)) continue
    const d = toDuplicate(r, 'same_total')
    // ยอดเท่ากันในโครงการเดียวกัน นับว่าอาจซ้ำเมื่อผู้ขายเดียวกัน หรือฝั่งใดฝั่งหนึ่งไม่ได้ระบุผู้ขาย
    if (sameSupplier(d)) out.set(r.id, d)
  }
  const minOverlap = input.revised_hint ? OVERLAP_MIN_REVISED : OVERLAP_MIN
  for (const r of (byItems.data ?? []) as unknown as Row[]) {
    if (out.has(r.id)) continue
    const d = toDuplicate(r, 'same_items')
    if (!sameSupplier(d)) continue
    if (itemOverlap(d.items.map(i => i.boq_item_id), boqIds) >= minOverlap) out.set(r.id, d)
  }
  const list = [...out.values()]
  await Promise.all(list.map(async d => Object.assign(d, await replaceability(db, d.id, d.status))))
  return list
}

// ใบเดิมยกเลิกแทนได้ไหม: ยังไม่อนุมัติ ยกเลิกได้เลย; บันทึกซื้อตรงที่ยังไม่มีใบแจ้งหนี้ ยกเลิกพร้อมถอนต้นทุน
// ใบที่อนุมัติแล้วผ่านขั้นปกติ (ออก PO รับของ) ต้องไปยกเลิกที่ใบเดิมเอง
export async function replaceability(
  db: SupabaseClient,
  prId: string,
  status: string
): Promise<{ replace: DuplicatePurchase['replace']; replace_block: string | null }> {
  if (PRE_APPROVAL_STATUSES.includes(status)) return { replace: 'cancel', replace_block: null }
  if (status !== 'approved') return { replace: null, replace_block: 'ใบเดิมถูกยกเลิกแล้ว' }
  const [{ data: direct }, { data: pos }] = await Promise.all([
    db.from('approvals').select('id').eq('document_type', 'purchase_request').eq('document_id', prId).eq('step', 'direct').limit(1),
    db.from('purchase_orders').select('id').eq('pr_id', prId).neq('status', 'cancelled'),
  ])
  if (!direct?.length) return { replace: null, replace_block: 'ใบเดิมอนุมัติผ่านขั้นปกติแล้ว ต้องยกเลิกที่ใบเดิมก่อน' }
  const poIds = (pos ?? []).map(p => p.id as string)
  if (poIds.length) {
    const { count } = await db.from('invoices').select('id', { count: 'exact', head: true }).in('po_id', poIds)
    if ((count ?? 0) > 0) return { replace: null, replace_block: 'ใบเดิมมีใบแจ้งหนี้แล้ว ยกเลิกแทนไม่ได้' }
  }
  return { replace: 'void', replace_block: null }
}
