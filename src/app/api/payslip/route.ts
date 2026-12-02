import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { computeRun, defaultWindows, runLabel, PayrollRun, PayLine, EmpType } from '@/lib/payrollEngine'

// สลิปเงินเดือนของพนักงาน 1 คน ในเดือนที่เลือก
//  - รอบที่ปิดแล้ว → ยอดทางการ (ภาพนิ่ง)
//  - ยังไม่ปิด/ยังไม่สร้างรอบ → ยอดประมาณการ (คำนวณสด)
export async function GET(request: NextRequest) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const sp = new URL(request.url).searchParams
  const month = sp.get('month') || ''
  const requested = sp.get('employeeId')
  const empId = session.user.isAdmin && requested ? requested : session.user.employeeId
  if (!empId || !/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: 'bad request' }, { status: 400 })

  try {
    const { data: emp } = await supabase.from('employees').select('id, name, employee_type').eq('id', empId).maybeSingle()
    if (!emp) return NextResponse.json({ error: 'ไม่พบพนักงาน' }, { status: 404 })
    const type = emp.employee_type as EmpType
    const rounds = type === 'monthly' ? [0] : [1, 2]

    const { data: runs } = await supabase.from('payroll_runs').select('*')
      .eq('employee_type', type).eq('pay_month', month).in('round', rounds)

    const slips: { label: string; status: string; run: Partial<PayrollRun>; line: PayLine | null }[] = []
    for (const round of rounds) {
      const existing = (runs || []).find(r => r.round === round) as PayrollRun | undefined
      if (existing && existing.status !== 'draft') {
        const { data } = await supabase.from('payroll_run_lines').select('snapshot')
          .eq('run_id', existing.id).eq('employee_id', empId).eq('version', existing.lock_version).maybeSingle()
        slips.push({ label: runLabel(existing), status: existing.status, run: existing, line: (data?.snapshot as PayLine) || null })
        continue
      }
      const run: PayrollRun = existing || {
        id: '', employee_type: type, pay_month: month, round, status: 'draft', lock_version: 0,
        ...defaultWindows(type, month, round),
      }
      const { lines } = await computeRun(supabase, run, { employeeIds: [empId] })
      slips.push({ label: runLabel(run), status: 'estimate', run, line: lines[0] || null })
    }
    return NextResponse.json({ name: emp.name, type, slips })
  } catch (e) {
    console.error('payslip error:', e)
    return NextResponse.json({ error: 'โหลดสลิปไม่สำเร็จ' }, { status: 500 })
  }
}
