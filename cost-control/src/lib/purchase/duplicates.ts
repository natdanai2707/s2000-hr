import type { SupabaseClient } from '@supabase/supabase-js'
import type { RevisionLine } from './revision'

// กันบันทึกการสั่งซื้อซ้ำ: เลขที่เอกสารเดียวกัน หรือโครงการ ผู้ขาย และยอดเดียวกันภายใน 90 วัน

export interface DuplicatePurchase {
  id: string
  pr_no: string
  project_code: string
  supplier_name: string | null
  document_no: string | null
  total_amount: number
  created_at: string
  reason: 'document_no' | 'same_total'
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

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/\s+/g, '').replace(/^(บริษัท|บจก\.?|หจก\.?)/, '')

type Row = {
  id: string
  pr_no: string
  document_no: string | null
  total_amount: number | string
  created_at: string
  status: string
  project_id: string
  requested_by: string | null
  projects: { code: string } | null
  purchase_request_items: { supplier_name: string | null; boq_item_id: string; description: string; qty: number | string; unit: string | null; unit_price: number | string; qty_factor: number | string | null }[] | null
}

// ใช้ client ที่เห็นทุกโครงการ (service role) เพราะใบซ้ำอาจถูกบันทึกไว้คนละโครงการที่ผู้ใช้มองไม่เห็น
export async function findDuplicatePurchases(
  db: SupabaseClient,
  input: { project_id: string; document_no: string | null; total: number; supplier_name: string | null }
): Promise<DuplicatePurchase[]> {
  const select = 'id, pr_no, document_no, total_amount, created_at, status, project_id, requested_by, projects(code), purchase_request_items(supplier_name, boq_item_id, description, qty, unit, unit_price, qty_factor)'
  const key = documentKey(input.document_no)
  const since = new Date(Date.now() - 90 * 86400000).toISOString()
  const [byDoc, byTotal] = await Promise.all([
    key
      ? db.from('purchase_requests').select(select).eq('document_key', key).neq('status', 'cancelled').limit(5)
      : Promise.resolve({ data: [] as Row[] }),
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
      : Promise.resolve({ data: [] as Row[] }),
  ])
  const out = new Map<string, DuplicatePurchase>()
  const toDup = (r: Row, reason: DuplicatePurchase['reason']): DuplicatePurchase => ({
    id: r.id,
    pr_no: r.pr_no,
    project_code: r.projects?.code ?? '',
    supplier_name: r.purchase_request_items?.find(i => i.supplier_name)?.supplier_name ?? null,
    document_no: r.document_no,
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
  })
  for (const r of (byDoc.data ?? []) as unknown as Row[]) out.set(r.id, toDup(r, 'document_no'))
  const sup = norm(input.supplier_name)
  for (const r of (byTotal.data ?? []) as unknown as Row[]) {
    if (out.has(r.id)) continue
    const d = toDup(r, 'same_total')
    // ยอดเท่ากันในโครงการเดียวกัน นับว่าอาจซ้ำเมื่อผู้ขายเดียวกัน หรือฝั่งใดฝั่งหนึ่งไม่ได้ระบุผู้ขาย
    if (!sup || !d.supplier_name || norm(d.supplier_name) === sup) out.set(r.id, d)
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
