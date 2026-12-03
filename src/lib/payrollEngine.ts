// เครื่องคำนวณรอบเงินเดือน — สูตรตามไฟล์ตารางจ่ายจริงของ S-2000
//  - OT = ค่าแรงต่อชั่วโมง × ตัวคูณตามประเภทวัน × ชม. (รายวัน: ค่าแรง/วัน ÷ 8, รายเดือน: เงินเดือน ÷ 30 ÷ 8)
//      วันทำงาน 1.5 / วันหยุดประจำสัปดาห์ 2 / วันหยุดนักขัตฤกษ์ (ตาราง holidays) 3 — ตั้งค่าได้ในหน้า admin
//  - สาย = ค่าแรงต่อชั่วโมง × นาที/60
//  - ลาเกิน/ขาดงาน (รายเดือน) = เงินเดือน ÷ 30 × วัน  (รายวันได้ค่าแรงตามวันทำงานจริงอยู่แล้ว จึงไม่หักซ้ำ)
//  - ปกส. = อัตรา × ฐาน สูงสุดตามเพดาน (ค่าเริ่มต้น 5% / 875 ตั้งค่าได้ในหน้า admin)
//      ฐานรายเดือน = เงินเดือน + ค่าโทรศัพท์ + รายการปรับปรุงที่ติ๊ก "คิด ปกส."
//      ฐานรายวัน   = ค่าแรง + รายการปรับปรุงที่ติ๊ก "คิด ปกส." (งวด 2 หักได้ไม่เกินเพดานที่เหลือจากงวด 1)
//  - ยอดโอนธนาคาร = เงินสุทธิปัดเป็นบาท

import type { SupabaseClient } from '@supabase/supabase-js'

export type EmpType = 'monthly' | 'daily'
export type AdjKind = 'income' | 'deduction'

export interface Category { code: string; label: string; ssoDefault?: boolean }

export const INCOME_CATEGORIES: Category[] = [
  { code: 'other_income', label: 'รับอื่นๆ' },
  { code: 'ot_backpay', label: 'OT ตกหล่น/ย้อนหลัง' },
  { code: 'bonus', label: 'โบนัส/เบี้ยขยัน' },
  { code: 'company_loan', label: 'เงินกู้ยืมบริษัท' },
  { code: 'deposit_refund', label: 'คืนเงินประกัน' },
]

export const DEDUCTION_CATEGORIES: Category[] = [
  { code: 'goods', label: 'ค่าของ (รองเท้า/อุปกรณ์)' },
  { code: 'student_loan', label: 'กยศ.' },
  { code: 'traffic_fine', label: 'ค่าปรับจราจร' },
  { code: 'electricity', label: 'ค่าไฟฟ้า' },
  { code: 'maintenance', label: 'ค่าบำรุงรักษา' },
  { code: 'receivable', label: 'ลูกหนี้การค้า' },
  { code: 'garnishment', label: 'บังคับคดี' },
  { code: 'work_deposit', label: 'ประกันงาน' },
  { code: 'advance', label: 'เบิกล่วงหน้า' },
  { code: 'wht', label: 'หัก ณ ที่จ่าย' },
  { code: 'other_deduction', label: 'หักอื่นๆ' },
]

export function categoryLabel(code: string): string {
  return [...INCOME_CATEGORIES, ...DEDUCTION_CATEGORIES].find(c => c.code === code)?.label || code
}

export interface PayrollRun {
  id: string
  employee_type: EmpType
  pay_month: string
  round: number
  wage_start: string
  wage_end: string
  extras_start: string
  extras_end: string
  pay_date: string
  status: 'draft' | 'locked' | 'paid'
  lock_version: number
  note?: string | null
  locked_by?: string | null
  locked_at?: string | null
}

export interface AdjustmentRow {
  id: string
  employee_id: string
  kind: AdjKind
  category: string
  description: string | null
  amount: number
  sso_included: boolean
  installment_no: number | null
  installment_total: number | null
}

export interface PayLine {
  employeeId: string
  code: string
  name: string
  position: string
  type: EmpType
  bankCode: string
  bankAccount: string
  rate: number                 // ค่าแรง/วัน หรือ เงินเดือน
  workDays: number
  workDaysAuto: number
  workDaysOverride: number | null
  basePay: number
  otHours: number
  otPay: number
  otHoursByType?: { normal: number; rest_day: number; holiday: number }
  backHours: number            // OT ของบันทึกงานย้อนหลัง (ตกหล่นจากรอบก่อน) — รวมอยู่ใน otHours แล้ว
  allowance: number
  water: number
  logOtherIncome: number
  phone: number
  vehicle: number
  adjustments: AdjustmentRow[]
  otherIncome: number          // รับอื่นๆ (รวม OT ตกหล่น/โบนัส/รายได้อื่นจากบันทึกงาน)
  companyLoan: number
  depositRefund: number
  extrasTotal: number          // รวมรายได้ (ไม่รวมเงินเดือน)
  grossBeforeDeduct: number    // รวมเงินได้ก่อนหัก
  ssoBase: number
  sso: number
  unpaidLeaveDays: number
  leaveDeduct: number
  absentDays: number
  absentDeduct: number
  lateMinutes: number
  lateDeduct: number
  deductByCategory: Record<string, number>
  deductionsTotal: number
  net: number
  bankAmount: number
  workLogIds: string[]
  warnings: string[]
}

export interface RunResult {
  lines: PayLine[]
  warnings: string[]
  pendingWorkLogs: number
  pendingLeaves: number
}

export interface SsoSetting { rate: number; cap: number }
export interface OtSetting { normal: number; rest_day: number; holiday: number; rest_days: number[] }
export const DEFAULT_OT: OtSetting = { normal: 1.5, rest_day: 2, holiday: 3, rest_days: [0] }

// ประเภทวันของวันที่ (YYYY-MM-DD)
export function dayType(date: string, holidays: Set<string>, ot: OtSetting): 'normal' | 'rest_day' | 'holiday' {
  if (holidays.has(date)) return 'holiday'
  const dow = new Date(date + 'T12:00:00Z').getUTCDay()
  return ot.rest_days.includes(dow) ? 'rest_day' : 'normal'
}

const r2 = (n: number) => Math.round(n * 100) / 100

// ---------- ช่วงวันที่เริ่มต้นของแต่ละรอบ ----------
function pad(n: number) { return String(n).padStart(2, '0') }
function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
}
function lastDay(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`
}

export function defaultWindows(type: EmpType, ym: string, round: number) {
  const prev = addMonths(ym, -1)
  const next = addMonths(ym, 1)
  if (type === 'monthly') {
    return { wage_start: `${ym}-01`, wage_end: lastDay(ym), extras_start: `${prev}-26`, extras_end: `${ym}-25`, pay_date: `${next}-03` }
  }
  if (round === 1) {
    return { wage_start: `${ym}-01`, wage_end: `${ym}-15`, extras_start: `${prev}-26`, extras_end: `${ym}-10`, pay_date: `${ym}-18` }
  }
  return { wage_start: `${ym}-16`, wage_end: lastDay(ym), extras_start: `${ym}-11`, extras_end: `${ym}-25`, pay_date: `${next}-03` }
}

export function runLabel(run: Pick<PayrollRun, 'employee_type' | 'pay_month' | 'round'>): string {
  const [y, m] = run.pay_month.split('-').map(Number)
  const monthName = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return run.employee_type === 'monthly' ? `รายเดือน ${monthName}` : `รายวัน ${monthName} งวด ${run.round}`
}

function minusDays(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

// ---------- settings ----------
export async function loadSettings(sb: SupabaseClient) {
  const { data } = await sb.from('app_settings').select('key, value')
  const map: Record<string, unknown> = {}
  for (const r of data || []) map[r.key] = r.value
  const sso = (map.sso as SsoSetting) || { rate: 0.05, cap: 875 }
  const payroll = (map.payroll as { go_live_date?: string }) || {}
  const bank = (map.bank_file as Record<string, string>) || {}
  const ot = { ...DEFAULT_OT, ...((map.ot as Partial<OtSetting>) || {}) }
  return { sso, goLive: payroll.go_live_date || '2026-11-26', bank, ot }
}

// ---------- คำนวณรอบ ----------
export async function computeRun(
  sb: SupabaseClient,
  run: PayrollRun,
  opts: { employeeIds?: string[] } = {}
): Promise<RunResult> {
  const { sso: ssoSet, goLive, ot: otSet } = await loadSettings(sb)
  const isDaily = run.employee_type === 'daily'

  let empQ = sb.from('employees')
    .select('id, employee_code, name, position, employee_type, daily_rate, monthly_salary, bank_code, bank_account, phone_allowance, vehicle_allowance, sso_exempt, is_active')
    .eq('employee_type', run.employee_type)
    .eq('is_active', true)
    .order('employee_code')
  if (opts.employeeIds) empQ = empQ.in('id', opts.employeeIds)
  const { data: emps, error: empErr } = await empQ
  if (empErr) throw empErr
  const employees = emps || []
  const ids = employees.map(e => e.id)
  if (ids.length === 0) return { lines: [], warnings: [], pendingWorkLogs: 0, pendingLeaves: 0 }

  // OT/เบี้ยเลี้ยง ย้อนหลังได้ไม่เกิน 92 วัน และไม่ก่อนวันเริ่มใช้ระบบเงินเดือน
  const backFloor = [minusDays(run.extras_start, 92), goLive].sort().reverse()[0]
  const logStart = [backFloor, run.wage_start].sort()[0]
  const logEnd = [run.extras_end, run.wage_end].sort().reverse()[0]

  const [logsRes, leavesRes, pendLeavesRes, adjRes, ovRes, holRes] = await Promise.all([
    sb.from('work_logs')
      .select('id, employee_id, log_date, ot_hours, daily_allowance, water_allowance, other_income, approval_status, paid_run_id')
      .in('employee_id', ids).gte('log_date', logStart).lte('log_date', logEnd),
    sb.from('leave_requests')
      .select('employee_id, start_date, total_days, late_minutes, leave_type:leave_types(code, is_paid)')
      .in('employee_id', ids).eq('status', 'approved')
      .gte('start_date', run.wage_start).lte('start_date', run.wage_end),
    sb.from('leave_requests')
      .select('id', { count: 'exact', head: true })
      .in('employee_id', ids).eq('status', 'pending')
      .gte('start_date', run.wage_start).lte('start_date', run.wage_end),
    sb.from('payroll_adjustments')
      .select('id, employee_id, kind, category, description, amount, sso_included, installment_no, installment_total')
      .in('employee_id', ids).eq('pay_month', run.pay_month).eq('round', run.round).is('voided_at', null)
      .order('created_at'),
    run.id ? sb.from('payroll_overrides').select('employee_id, work_days').eq('run_id', run.id) : Promise.resolve({ data: [], error: null }),
    sb.from('holidays').select('date').eq('is_active', true).gte('date', logStart).lte('date', logEnd),
  ])
  const holidaySet = new Set(((holRes.data || []) as { date: string }[]).map(h => h.date))
  if (logsRes.error) throw logsRes.error
  if (leavesRes.error) throw leavesRes.error
  if (adjRes.error) throw adjRes.error

  // งวด 2 รายวัน: ปกส. หักได้ไม่เกินเพดานที่เหลือจากงวด 1
  const ssoUsed: Record<string, number> = {}
  if (isDaily && run.round === 2) {
    const { data: r1 } = await sb.from('payroll_runs').select('id, lock_version, status')
      .eq('employee_type', 'daily').eq('pay_month', run.pay_month).eq('round', 1).maybeSingle()
    if (r1 && r1.status !== 'draft') {
      const { data: l1 } = await sb.from('payroll_run_lines').select('employee_id, snapshot')
        .eq('run_id', r1.id).eq('version', r1.lock_version)
      for (const l of l1 || []) ssoUsed[l.employee_id] = Number((l.snapshot as PayLine).sso || 0)
    }
  }

  type Log = { id: string; employee_id: string; log_date: string; ot_hours: number | null; daily_allowance: number | null; water_allowance: number | null; other_income: number | null; approval_status: string | null; paid_run_id: string | null }
  type Leave = { employee_id: string; total_days: number; late_minutes: number | null; leave_type: { code?: string; is_paid?: boolean } | null }
  const logs = (logsRes.data || []) as Log[]
  const leaves = (leavesRes.data || []) as unknown as Leave[]
  const adjs = (adjRes.data || []) as AdjustmentRow[]
  const overrides: Record<string, number | null> = {}
  for (const o of (ovRes.data || []) as { employee_id: string; work_days: number | null }[]) overrides[o.employee_id] = o.work_days

  let pendingWorkLogs = 0
  const lines: PayLine[] = employees.map(emp => {
    const warnings: string[] = []
    const myLogs = logs.filter(l => l.employee_id === emp.id)
    const approved = (l: Log) => l.approval_status === 'approved'
    const inWage = (l: Log) => l.log_date >= run.wage_start && l.log_date <= run.wage_end
    const inExtrasOrBack = (l: Log) => l.log_date >= backFloor && l.log_date <= run.extras_end

    const pend = myLogs.filter(l => l.approval_status !== 'approved' && l.approval_status !== 'rejected' && (inWage(l) || (l.log_date >= run.extras_start && l.log_date <= run.extras_end))).length
    pendingWorkLogs += pend
    if (pend > 0) warnings.push(`บันทึกงานรออนุมัติ ${pend} รายการ (ยังไม่นับเงิน)`)

    // วันทำงาน (รายวัน) = วันที่ไม่ซ้ำที่มีบันทึกงานอนุมัติแล้วในช่วงค่าแรง
    const workDaysAuto = isDaily ? new Set(myLogs.filter(l => approved(l) && inWage(l)).map(l => l.log_date)).size : 30
    const ov = overrides[emp.id]
    const workDays = isDaily && ov != null ? Number(ov) : workDaysAuto

    const rate = isDaily ? Number(emp.daily_rate || 0) : Number(emp.monthly_salary || 0)
    if (!rate) warnings.push(isDaily ? 'ยังไม่ได้ตั้งค่าแรง/วัน' : 'ยังไม่ได้ตั้งเงินเดือน')
    if (!emp.bank_account) warnings.push('ยังไม่มีเลขบัญชีธนาคาร')
    const basePay = isDaily ? rate * workDays : rate
    const hourly = isDaily ? rate / 8 : rate / 30 / 8

    // OT/เบี้ยเลี้ยง/ค่าน้ำ: บันทึกอนุมัติแล้ว ในช่วงรอบ + ที่ตกหล่นจากรอบก่อน (ยังไม่เคยจ่าย)
    const extraLogs = myLogs.filter(l => approved(l) && inExtrasOrBack(l) && (!l.paid_run_id || l.paid_run_id === run.id))
    const backLogs = extraLogs.filter(l => l.log_date < run.extras_start)
    if (backLogs.length > 0) warnings.push(`รวมบันทึกงานย้อนหลังที่ตกหล่น ${backLogs.length} รายการ`)
    const sum = (arr: Log[], k: keyof Log) => arr.reduce((s, l) => s + Number(l[k] || 0), 0)
    const otHours = sum(extraLogs, 'ot_hours')
    const backHours = sum(backLogs, 'ot_hours')
    const otHoursByType = { normal: 0, rest_day: 0, holiday: 0 }
    for (const l of extraLogs) otHoursByType[dayType(l.log_date, holidaySet, otSet)] += Number(l.ot_hours || 0)
    const otPay = hourly * (otSet.normal * otHoursByType.normal + otSet.rest_day * otHoursByType.rest_day + otSet.holiday * otHoursByType.holiday)
    const allowance = sum(extraLogs, 'daily_allowance')
    const water = sum(extraLogs, 'water_allowance')
    const logOtherIncome = sum(extraLogs, 'other_income')

    // ค่าโทรศัพท์/สึกหรอรถ: รายเดือนจ่ายทุกเดือน, รายวันจ่ายในงวด 2
    const payFixed = !isDaily || run.round === 2
    const phone = payFixed ? Number(emp.phone_allowance || 0) : 0
    const vehicle = payFixed ? Number(emp.vehicle_allowance || 0) : 0

    const myAdj = adjs.filter(a => a.employee_id === emp.id)
    const incomeAdj = myAdj.filter(a => a.kind === 'income')
    const dedAdj = myAdj.filter(a => a.kind === 'deduction')
    const adjSum = (arr: AdjustmentRow[], codes?: string[]) =>
      arr.filter(a => !codes || codes.includes(a.category)).reduce((s, a) => s + Number(a.amount), 0)
    const companyLoan = adjSum(incomeAdj, ['company_loan'])
    const depositRefund = adjSum(incomeAdj, ['deposit_refund'])
    const otherIncome = logOtherIncome + adjSum(incomeAdj.filter(a => !['company_loan', 'deposit_refund'].includes(a.category)))

    const extrasTotal = otPay + allowance + water + phone + vehicle + otherIncome + companyLoan
    const grossBeforeDeduct = basePay + extrasTotal

    // ลา/ขาด/สาย ในช่วงค่าแรง
    const myLeaves = leaves.filter(l => l.employee_id === emp.id)
    const lateMinutes = myLeaves.filter(l => l.leave_type?.code === 'LATE').reduce((s, l) => s + Number(l.late_minutes || 0), 0)
    const absentDays = myLeaves.filter(l => l.leave_type?.code === 'ABSENT').reduce((s, l) => s + Number(l.total_days || 0), 0)
    const unpaidLeaveDays = myLeaves
      .filter(l => !l.leave_type?.is_paid && l.leave_type?.code !== 'ABSENT' && l.leave_type?.code !== 'LATE')
      .reduce((s, l) => s + Number(l.total_days || 0), 0)
    const lateDeduct = hourly * (lateMinutes / 60)
    const leaveDeduct = isDaily ? 0 : (rate / 30) * unpaidLeaveDays
    const absentDeduct = isDaily ? 0 : (rate / 30) * absentDays

    // ปกส.
    const ssoBase = (isDaily ? basePay : rate + phone) + adjSum(myAdj.filter(a => a.kind === 'income' && a.sso_included))
    const capLeft = Math.max(0, ssoSet.cap - (ssoUsed[emp.id] || 0))
    const sso = emp.sso_exempt ? 0 : r2(Math.min(ssoBase * ssoSet.rate, capLeft))

    const deductByCategory: Record<string, number> = {}
    for (const a of dedAdj) deductByCategory[a.category] = (deductByCategory[a.category] || 0) + Number(a.amount)
    const deductionsTotal = sso + leaveDeduct + absentDeduct + lateDeduct + adjSum(dedAdj)
    const net = grossBeforeDeduct + depositRefund - deductionsTotal
    const bankAmount = Math.round(net)
    if (net < 0) warnings.push('ยอดสุทธิติดลบ — ตรวจรายการหัก')

    return {
      employeeId: emp.id,
      code: emp.employee_code || '',
      name: emp.name || '',
      position: emp.position || '',
      type: run.employee_type,
      bankCode: emp.bank_code || '006',
      bankAccount: (emp.bank_account || '').replace(/\D/g, ''),
      rate,
      workDays,
      workDaysAuto,
      workDaysOverride: isDaily && ov != null ? Number(ov) : null,
      basePay: r2(basePay),
      otHours,
      otPay: r2(otPay),
      otHoursByType,
      backHours,
      allowance,
      water,
      logOtherIncome,
      phone,
      vehicle,
      adjustments: myAdj,
      otherIncome: r2(otherIncome),
      companyLoan,
      depositRefund,
      extrasTotal: r2(extrasTotal),
      grossBeforeDeduct: r2(grossBeforeDeduct),
      ssoBase: r2(ssoBase),
      sso,
      unpaidLeaveDays,
      leaveDeduct: r2(leaveDeduct),
      absentDays,
      absentDeduct: r2(absentDeduct),
      lateMinutes,
      lateDeduct: r2(lateDeduct),
      deductByCategory,
      deductionsTotal: r2(deductionsTotal),
      net: r2(net),
      bankAmount,
      workLogIds: extraLogs.map(l => l.id),
      warnings,
    }
  })

  const warnings: string[] = []
  const pendingLeaves = pendLeavesRes.count || 0
  if (pendingWorkLogs > 0) warnings.push(`มีบันทึกงานรออนุมัติ ${pendingWorkLogs} รายการ — ยังไม่ถูกนับเงิน`)
  if (pendingLeaves > 0) warnings.push(`มีคำขอลารออนุมัติ ${pendingLeaves} รายการในช่วงรอบนี้`)
  const noBank = lines.filter(l => !l.bankAccount).length
  if (noBank > 0) warnings.push(`${noBank} คนยังไม่มีเลขบัญชี — จะไม่อยู่ในไฟล์ธนาคาร`)

  return { lines, warnings, pendingWorkLogs, pendingLeaves }
}

// อ่านยอดทางการของรอบที่ปิดแล้ว (เวอร์ชันล่าสุด)
export async function lockedLines(sb: SupabaseClient, run: PayrollRun): Promise<PayLine[]> {
  const { data, error } = await sb.from('payroll_run_lines').select('snapshot')
    .eq('run_id', run.id).eq('version', run.lock_version)
  if (error) throw error
  return ((data || []).map(d => d.snapshot as PayLine)).sort((a, b) => a.code.localeCompare(b.code))
}

export async function logAudit(sb: SupabaseClient, entity: string, entityId: string | null, action: string, detail: unknown, actor: string) {
  const { error } = await sb.from('audit_log').insert({ entity, entity_id: entityId, action, detail, actor })
  if (error) console.error('audit log error:', error)
}
