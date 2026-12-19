'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { requireUser, loadSettings, type CurrentUser } from '@/lib/auth'
import { usesDirectPurchase } from '@/lib/types'
import { notify, approverIdsFor } from '@/lib/notifications'
import { formatBaht } from '@/lib/format'
import { createAdminClient } from '@/lib/supabase/admin'
import { documentKey, findDuplicatePurchases, replaceability, hasDocumentColumns, prSelect, toDuplicate, sameSupplierName, PRE_APPROVAL_STATUSES, type DuplicatePurchase, type Row as DuplicateRow } from '@/lib/purchase/duplicates'
import { fail, type ActionResult } from './types'

export interface PrLinePayload {
  boq_item_id: string
  description: string
  qty: number
  unit: string | null
  unit_price: number
  // หน่วย BOQ ต่อหนึ่งหน่วยที่ซื้อ ไม่ส่งมา (เช่นคิวออฟไลน์รุ่นเก่า) ถือว่าหน่วยเดียวกัน
  // null = ซื้อเป็นหน่วยอื่นแต่ยังไม่ระบุว่าเท่ากับกี่หน่วย BOQ
  qty_factor?: number | null
  supplier_name: string | null
  supplier_id: string | null
  variance_reason: string | null
}

export interface QueuedPrPayload {
  client_ref: string
  project_id: string
  needed_by_date: string | null
  note: string | null
  // รูปหรือ PDF ของเอกสารจัดซื้อที่แนบไว้ (อัปโหลดตอนให้ Claude อ่าน)
  attachment_path?: string | null
  // ผู้ขายไม่ได้จด VAT ราคาในรายการคือราคาจ่ายจริง
  vat_exempt?: boolean
  // เลขที่เอกสารจากผู้ขาย ใช้หาใบที่บันทึกซ้ำ
  document_no?: string | null
  // ผู้ใช้เห็นคำเตือนใบซ้ำแล้วและยืนยันว่าไม่ใช่ใบเดียวกัน
  confirm_duplicate?: boolean
  // บันทึกเป็นฉบับแก้ไขแทนใบเดิม: ยกเลิกใบเดิม (ถ้าบันทึกซื้อตรง ถอนต้นทุนด้วย) แล้วบันทึกใบนี้
  replaces_pr_id?: string | null
  lines: PrLinePayload[]
}

export type SubmitPrResult =
  | ActionResult<{ id: string; pr_no: string; status: string }>
  | { ok: false; error: string; duplicates: DuplicatePurchase[] }

function payloadTotal(lines: PrLinePayload[]): number {
  return Math.round(lines.reduce((n, l) => n + l.qty * l.unit_price, 0) * 100) / 100
}

const MANAGERS = ['management', 'admin']

type Replaceable = Pick<DuplicatePurchase, 'replace' | 'replace_block' | 'project_id' | 'requested_by'>

// ตัดสิทธิ์ตามผู้ใช้: ยกเลิกรายการซื้อตรงได้เฉพาะฝ่ายบริหาร ยกเลิกใบที่ยังไม่อนุมัติได้เฉพาะผู้ขอซื้อหรือผู้ดูแลโครงการ (ตาม RLS)
async function applyReplacePermission<T extends Replaceable>(list: T[], user: CurrentUser, supabase: Awaited<ReturnType<typeof createClient>>): Promise<T[]> {
  const manager = MANAGERS.includes(user.profile.role)
  const canManage = new Map<string, boolean>()
  for (const d of list) {
    if (d.replace === 'void' && !manager) {
      d.replace = null
      d.replace_block = 'เฉพาะฝ่ายบริหารที่ยกเลิกรายการซื้อตรงได้'
    }
    if (d.replace === 'cancel' && !manager && d.requested_by !== user.id) {
      let ok = canManage.get(d.project_id)
      if (ok === undefined) {
        const { data } = await supabase.rpc('can_manage_project', { p_project_id: d.project_id })
        ok = data === true
        canManage.set(d.project_id, ok)
      }
      if (!ok) {
        d.replace = null
        d.replace_block = 'ยกเลิกใบเดิมได้เฉพาะผู้ขอซื้อหรือผู้จัดการโครงการ'
      }
    }
  }
  return list
}

// เตือนใบซ้ำตั้งแต่อ่านเอกสารเสร็จ ก่อนผู้ใช้เสียเวลาตรวจรายการ
export async function checkPurchaseDuplicates(input: { project_id: string; document_no: string | null; total: number; supplier_name: string | null; boq_item_ids?: string[]; revised_hint?: boolean }): Promise<ActionResult<DuplicatePurchase[]>> {
  const user = await requireUser()
  if (!input.project_id) return { ok: true, data: [] }
  try {
    const list = await findDuplicatePurchases(createAdminClient(), input)
    return { ok: true, data: await applyReplacePermission(list, user, await createClient()) }
  } catch (e) {
    return fail(e)
  }
}

// ใบเดิมในโครงการให้ผู้ใช้เลือกเองว่าใบนี้เป็นฉบับแก้ไขของใบไหน ใช้เมื่อระบบจับคู่เองไม่ได้
// ใช้สิทธิ์ของผู้ใช้ (RLS) เห็นเฉพาะใบในโครงการที่ตัวเองเข้าถึงได้ ผู้ขายเดียวกันขึ้นก่อน
export async function listRevisionCandidates(input: { project_id: string; supplier_name: string | null }): Promise<ActionResult<DuplicatePurchase[]>> {
  const user = await requireUser()
  if (!input.project_id) return { ok: true, data: [] }
  try {
    const supabase = await createClient()
    const since = new Date(Date.now() - 365 * 86400000).toISOString()
    const { data, error } = await supabase
      .from('purchase_requests')
      .select(prSelect(await hasDocumentColumns(supabase)))
      .eq('project_id', input.project_id)
      .neq('status', 'cancelled')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(40)
    if (error) return fail(error)
    const list = ((data ?? []) as unknown as DuplicateRow[]).map(r => toDuplicate(r, 'manual'))
    const mine = (d: DuplicatePurchase) => (input.supplier_name && d.suppliers.some(n => sameSupplierName(n, input.supplier_name)) ? 0 : 1)
    list.sort((a, b) => mine(a) - mine(b))
    await Promise.all(list.map(async d => Object.assign(d, await replaceability(createAdminClient(), d.id, d.status))))
    return { ok: true, data: await applyReplacePermission(list, user, supabase) }
  } catch (e) {
    return fail(e)
  }
}

// ยกเลิกใบเดิมก่อนบันทึกฉบับแก้ไข ใบเดิมที่ยกเลิกไปแล้ว (เช่นกดบันทึกซ้ำหลังล้มกลางทาง) ถือว่าเสร็จแล้ว
async function retireReplacedPurchase(
  user: CurrentUser,
  supabase: Awaited<ReturnType<typeof createClient>>,
  prId: string,
  newPrNo: string
): Promise<ActionResult<{ pr_no: string; project_id: string }>> {
  const { data: old } = await supabase.from('purchase_requests').select('id, pr_no, status, project_id, requested_by').eq('id', prId).maybeSingle()
  if (!old) return fail('ไม่พบใบเดิมที่จะบันทึกแทน')
  if (old.status === 'cancelled') return { ok: true, data: { pr_no: old.pr_no, project_id: old.project_id } }
  const [r] = await applyReplacePermission([{ ...(await replaceability(createAdminClient(), old.id, old.status)), project_id: old.project_id, requested_by: old.requested_by }], user, supabase)
  if (!r.replace) return fail(`บันทึกแทน ${old.pr_no} ไม่ได้: ${r.replace_block ?? 'ใบเดิมยกเลิกไม่ได้'}`)
  if (r.replace === 'void') {
    const { error } = await supabase.rpc('void_direct_purchase', { p_pr_id: old.id, p_reason: `แทนด้วยฉบับแก้ไข ${newPrNo}` })
    if (error) return fail(error)
  } else {
    const { data: done, error } = await supabase
      .from('purchase_requests')
      .update({ status: 'cancelled' })
      .eq('id', old.id)
      .in('status', PRE_APPROVAL_STATUSES)
      .select('id')
    if (error) return fail(error)
    if (!done?.length) return fail(`ยกเลิกใบเดิม ${old.pr_no} ไม่สำเร็จ`)
  }
  revalidatePath(`/pr/${old.id}`)
  return { ok: true, data: { pr_no: old.pr_no, project_id: old.project_id } }
}

// สร้าง PR + รายการ แล้วส่งอนุมัติทันที (routing คำนวณที่ DB) idempotent ด้วย client_ref
export async function submitPurchaseRequest(payload: QueuedPrPayload): Promise<SubmitPrResult> {
  const user = await requireUser()
  const supabase = await createClient()

  if (!payload.project_id) return fail('กรุณาเลือกโครงการ')
  if (!payload.lines?.length) return fail('กรุณาเพิ่มรายการอย่างน้อย 1 รายการ')
  for (const l of payload.lines) {
    if (!l.boq_item_id) return fail('กรุณาเลือกรายการ BOQ')
    if (!(l.qty > 0)) return fail('ปริมาณต้องมากกว่า 0')
    if (!(l.unit_price >= 0)) return fail('ราคาต่อหน่วยไม่ถูกต้อง')
    if (l.qty_factor !== undefined && l.qty_factor !== null && !(l.qty_factor > 0)) return fail('ตัวแปลงหน่วยที่ซื้อต้องมากกว่า 0')
  }

  // กันส่งซ้ำจาก offline queue
  if (payload.client_ref) {
    const { data: existing } = await supabase
      .from('purchase_requests')
      .select('id, pr_no, status')
      .eq('client_ref', payload.client_ref)
      .maybeSingle()
    if (existing) return { ok: true, data: existing }
  }

  // กันบันทึกซ้ำ: เลขที่เอกสารเดียวกัน หรือโครงการ ผู้ขาย ยอดเดียวกัน ต้องให้ผู้ใช้ยืนยันก่อน
  // เลือกบันทึกแทนใบเดิมแล้ว ถือว่าผู้ใช้เห็นรายการที่อาจซ้ำทั้งหมดแล้ว
  if (!payload.confirm_duplicate && !payload.replaces_pr_id) {
    const duplicates = await findDuplicatePurchases(createAdminClient(), {
      project_id: payload.project_id,
      document_no: payload.document_no ?? null,
      total: payloadTotal(payload.lines),
      supplier_name: payload.lines.find(l => l.supplier_name)?.supplier_name ?? null,
      boq_item_ids: payload.lines.map(l => l.boq_item_id),
    })
    if (duplicates.length) {
      return { ok: false, error: `พบรายการที่อาจบันทึกซ้ำ ${duplicates.map(d => d.pr_no).join(', ')} ตรวจแล้วเลือกวิธีบันทึกก่อน`, duplicates: await applyReplacePermission(duplicates, user, supabase) }
    }
  }

  const { data: prNo, error: noErr } = await supabase.rpc('next_document_no', { p_type: 'PR' })
  if (noErr) return fail(noErr)

  // ยกเลิกใบเดิมก่อน เพื่อให้ปริมาณที่สั่งไปแล้วของใบเดิมไม่ถูกนับซ้ำตอนตรวจเกิน BOQ ของฉบับแก้ไข
  // ถ้าบันทึกฉบับแก้ไขล้มหลังจากนี้ ข้อมูลยังอยู่ในฟอร์ม กดบันทึกอีกครั้งได้ (ใบเดิมที่ยกเลิกแล้วข้ามไป)
  let replaced: { pr_no: string; project_id: string } | null = null
  if (payload.replaces_pr_id) {
    const r = await retireReplacedPurchase(user, supabase, payload.replaces_pr_id, prNo as string)
    if (!r.ok) return fail(r.error)
    replaced = r.data
  }
  const revisionNote = replaced ? `ฉบับแก้ไขแทน ${replaced.pr_no}` : null
  const partial = (msg: unknown): SubmitPrResult => {
    const f = fail(msg)
    return replaced ? fail(`ยกเลิกใบเดิม ${replaced.pr_no} แล้ว แต่บันทึกฉบับแก้ไขไม่สำเร็จ: ${f.error} กดบันทึกอีกครั้ง`) : f
  }

  const base = {
    pr_no: prNo as string,
    project_id: payload.project_id,
    requested_by: user.id,
    status: 'draft',
    needed_by_date: payload.needed_by_date || null,
    note: [revisionNote, payload.note].filter(Boolean).join(' · ') || null,
    client_ref: payload.client_ref || null,
    // รับเฉพาะไฟล์ใต้โฟลเดอร์ของโครงการนี้
    attachment_path: payload.attachment_path?.startsWith(`projects/${payload.project_id}/purchases/`) ? payload.attachment_path : null,
    created_by: user.id,
  }
  const extra = {
    vat_exempt: payload.vat_exempt === true,
    document_no: payload.document_no?.trim() || null,
    document_key: documentKey(payload.document_no),
  }
  let { data: pr, error: prErr } = await supabase.from('purchase_requests').insert({ ...base, ...extra }).select('id, pr_no').single()
  // ฐานข้อมูลยังไม่ได้รัน migration ที่เพิ่มคอลัมน์ใหม่ (PGRST204) บันทึกต่อได้โดยไม่มีคอลัมน์นั้น ไม่ให้งานหยุด
  // ราคาของใบไม่มี VAT เป็นยอดจ่ายจริงอยู่แล้ว ต้นทุนถูกต้อง เหลือแค่บอกไว้ในหมายเหตุ
  if (prErr && (prErr.code === 'PGRST204' || prErr.code === '42703' || /schema cache/i.test(prErr.message))) {
    console.warn('purchase_requests ยังไม่มีคอลัมน์ใหม่ ต้องรัน migration 0020-0021:', prErr.message)
    const note = [base.note, extra.vat_exempt ? 'ไม่มี VAT' : null, extra.document_no ? `เลขที่เอกสาร ${extra.document_no}` : null].filter(Boolean).join(' · ') || null
    ;({ data: pr, error: prErr } = await supabase.from('purchase_requests').insert({ ...base, note }).select('id, pr_no').single())
  }
  if (prErr || !pr) return partial(prErr)

  const { error: itemErr } = await supabase.from('purchase_request_items').insert(
    payload.lines.map(l => ({
      pr_id: pr.id,
      boq_item_id: l.boq_item_id,
      description: l.description,
      qty: l.qty,
      unit: l.unit,
      unit_price: l.unit_price,
      qty_factor: l.qty_factor === undefined ? 1 : l.qty_factor,
      supplier_name: l.supplier_name,
      supplier_id: l.supplier_id,
      variance_reason: l.variance_reason,
      created_by: user.id,
    }))
  )
  if (itemErr) {
    await supabase.from('purchase_requests').delete().eq('id', pr.id)
    return partial(itemErr)
  }

  const { data: status, error: subErr } = await supabase.rpc('submit_purchase_request', { p_pr_id: pr.id })
  if (subErr) {
    await supabase.from('purchase_requests').delete().eq('id', pr.id)
    return partial(subErr)
  }

  // โหมดบันทึกซื้อตรง: อนุมัติ ออกใบสั่งซื้อ และรับของให้ในขั้นตอนเดียว ไม่ต้องแจ้งผู้อนุมัติ
  if (usesDirectPurchase(await loadSettings(), user.profile.role)) {
    const { error: directErr } = await supabase.rpc('record_direct_purchase', { p_pr_id: pr.id })
    if (directErr) {
      // RLS ลบได้เฉพาะใบร่าง ถอยสถานะกลับเป็นร่างก่อนลบ ไม่ให้เหลือใบค้างรออนุมัติ
      await supabase.from('purchase_requests').update({ status: 'draft' }).eq('id', pr.id)
      await supabase.from('purchase_requests').delete().eq('id', pr.id)
      return partial(directErr)
    }
    revalidatePath('/pr')
    revalidatePath('/')
    revalidatePath(`/projects/${payload.project_id}`)
    if (replaced && replaced.project_id !== payload.project_id) revalidatePath(`/projects/${replaced.project_id}`)
    return { ok: true, data: { id: pr.id, pr_no: pr.pr_no, status: 'approved' } }
  }

  const { data: full } = await supabase.from('purchase_requests').select('total_amount, projects(name)').eq('id', pr.id).single()
  const projectName = (full?.projects as unknown as { name: string } | null)?.name ?? ''
  await notify({
    event: 'pr_pending',
    userIds: await approverIdsFor(payload.project_id, 'pending_pm'),
    title: `ใบขอซื้อ ${pr.pr_no} รออนุมัติ`,
    body: `${projectName} มูลค่า ${formatBaht(full?.total_amount)} บาท โดย ${user.profile.full_name}`,
    link: `/pr/${pr.id}`,
  })

  revalidatePath('/pr')
  revalidatePath('/approvals')
  return { ok: true, data: { id: pr.id, pr_no: pr.pr_no, status: String(status) } }
}

// ใช้จาก offline queue
export async function submitQueuedPurchaseRequest(payload: QueuedPrPayload): Promise<{ ok: boolean; error?: string }> {
  const res = await submitPurchaseRequest(payload)
  return res.ok ? { ok: true } : { ok: false, error: res.error }
}

export async function decidePurchaseRequest(prId: string, decision: 'approved' | 'rejected', comment: string): Promise<ActionResult<{ status: string }>> {
  const user = await requireUser()
  const supabase = await createClient()
  const { data: status, error } = await supabase.rpc('decide_purchase_request', {
    p_pr_id: prId,
    p_decision: decision,
    p_comment: comment || null,
  })
  if (error) return fail(error)

  const { data: pr } = await supabase
    .from('purchase_requests')
    .select('pr_no, project_id, requested_by, total_amount, projects(name)')
    .eq('id', prId)
    .single()
  if (pr) {
    const projectName = (pr.projects as unknown as { name: string } | null)?.name ?? ''
    if (status === 'pending_management') {
      await notify({
        event: 'pr_pending',
        userIds: await approverIdsFor(pr.project_id, 'pending_management'),
        title: `ใบขอซื้อ ${pr.pr_no} รอฝ่ายบริหารอนุมัติ`,
        body: `${projectName} มูลค่า ${formatBaht(pr.total_amount)} บาท ผ่านขั้นผู้จัดการโครงการแล้ว`,
        link: `/pr/${prId}`,
      })
    } else {
      await notify({
        event: 'pr_decided',
        userIds: [pr.requested_by],
        title: status === 'approved' ? `ใบขอซื้อ ${pr.pr_no} ได้รับอนุมัติ` : `ใบขอซื้อ ${pr.pr_no} ไม่ได้รับอนุมัติ`,
        body: status === 'approved' ? `โดย ${user.profile.full_name}` : `เหตุผล: ${comment}`,
        link: `/pr/${prId}`,
      })
    }
  }

  revalidatePath('/pr')
  revalidatePath(`/pr/${prId}`)
  revalidatePath('/approvals')
  return { ok: true, data: { status: String(status) } }
}

export async function cancelPurchaseRequest(prId: string): Promise<ActionResult> {
  await requireUser()
  const supabase = await createClient()
  const { error } = await supabase
    .from('purchase_requests')
    .update({ status: 'cancelled' })
    .eq('id', prId)
    .in('status', ['draft', 'pending_pm', 'pending_management', 'rejected'])
  if (error) return fail(error)
  revalidatePath('/pr')
  revalidatePath(`/pr/${prId}`)
  return { ok: true, data: undefined }
}

// ใบที่อนุมัติแล้วแต่ยังไม่ออกใบสั่งซื้อ (ค้างจากก่อนเปิดโหมดบันทึกซื้อตรง) บันทึกเป็นต้นทุนในขั้นตอนเดียว
export async function recordApprovedAsDirect(prId: string): Promise<ActionResult> {
  await requireUser()
  const supabase = await createClient()
  const { data: pr } = await supabase.from('purchase_requests').select('project_id').eq('id', prId).maybeSingle()
  const { error } = await supabase.rpc('record_direct_purchase', { p_pr_id: prId })
  if (error) return fail(error)
  revalidatePath('/pr')
  revalidatePath(`/pr/${prId}`)
  revalidatePath('/')
  if (pr) revalidatePath(`/projects/${pr.project_id}`)
  return { ok: true, data: undefined }
}

// ยกเลิกรายการที่บันทึกซื้อตรงผิด ต้นทุนจริงลดลงตาม ต้องระบุเหตุผล
export async function voidDirectPurchase(prId: string, reason: string): Promise<ActionResult> {
  await requireUser()
  const supabase = await createClient()
  const { data: pr } = await supabase.from('purchase_requests').select('project_id').eq('id', prId).maybeSingle()
  const { error } = await supabase.rpc('void_direct_purchase', { p_pr_id: prId, p_reason: reason })
  if (error) return fail(error)
  revalidatePath('/pr')
  revalidatePath(`/pr/${prId}`)
  revalidatePath('/')
  if (pr) revalidatePath(`/projects/${pr.project_id}`)
  return { ok: true, data: undefined }
}

// เติมหรือแก้ตัวแปลงหน่วยของบรรทัดที่บันทึกไปแล้ว null = ยังไม่ทราบ ยอดเงินไม่เปลี่ยน ปริมาณเทียบ BOQ เปลี่ยนตาม
export async function setPurchaseQtyFactor(prItemId: string, factor: number | null): Promise<ActionResult> {
  await requireUser()
  if (factor !== null && !(factor > 0)) return fail('ตัวแปลงหน่วยต้องมากกว่า 0 หรือเว้นว่างไว้')
  const supabase = await createClient()
  const { data: item } = await supabase.from('purchase_request_items').select('pr_id, purchase_requests(project_id)').eq('id', prItemId).maybeSingle()
  const { error } = await supabase.rpc('set_purchase_qty_factor', { p_pr_item_id: prItemId, p_factor: factor })
  if (error) return fail(error)
  revalidatePath('/pr')
  revalidatePath('/')
  if (item) {
    revalidatePath(`/pr/${item.pr_id}`)
    const projectId = (item.purchase_requests as unknown as { project_id: string } | null)?.project_id
    if (projectId) revalidatePath(`/projects/${projectId}`)
  }
  return { ok: true, data: undefined }
}
