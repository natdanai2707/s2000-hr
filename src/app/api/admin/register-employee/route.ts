import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { logAudit } from '@/lib/payrollEngine'
import { todayISO } from '@/lib/date'

// สร้างพนักงานใหม่จากคำขอลงทะเบียน (พนักงานกรอกชื่อ + LINE ID มาเอง) แล้วผูก LINE ในขั้นตอนเดียว
export async function POST(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'
  const b = await request.json().catch(() => ({}))

  const code = String(b.employee_code || '').trim()
  const name = String(b.name || '').trim()
  const type = b.employee_type === 'monthly' ? 'monthly' : 'daily'
  const rate = Number(b.rate)
  if (!b.registration_id || !code || !name) return NextResponse.json({ error: 'กรอกรหัสและชื่อพนักงานให้ครบ' }, { status: 400 })
  if (!(rate > 0)) return NextResponse.json({ error: type === 'daily' ? 'กรอกค่าแรงต่อวัน' : 'กรอกเงินเดือน' }, { status: 400 })

  try {
    const { data: reg } = await supabase.from('registration_requests').select('*').eq('id', b.registration_id).maybeSingle()
    if (!reg || reg.status !== 'pending') return NextResponse.json({ error: 'คำขอนี้ถูกจัดการไปแล้ว' }, { status: 409 })

    const { data: dupLine } = await supabase.from('employees').select('employee_code, name').eq('line_user_id', reg.line_user_id).maybeSingle()
    if (dupLine) return NextResponse.json({ error: `LINE นี้ผูกกับ ${dupLine.employee_code} ${dupLine.name} อยู่แล้ว` }, { status: 409 })

    const { data: emp, error } = await supabase.from('employees').insert({
      employee_code: code,
      name,
      position: String(b.position || '').trim() || null,
      employee_type: type,
      daily_rate: type === 'daily' ? rate : null,
      monthly_salary: type === 'monthly' ? rate : null,
      start_date: /^\d{4}-\d{2}-\d{2}$/.test(b.start_date || '') ? b.start_date : todayISO(),
      sick_leave_quota: 30,
      personal_leave_quota: 3,
      vacation_leave_quota: 6,
      line_user_id: reg.line_user_id,
      is_active: true,
    }).select('id').single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'รหัสพนักงานนี้มีอยู่แล้ว' }, { status: 409 })
      throw error
    }

    const { error: regErr } = await supabase.from('registration_requests')
      .update({ status: 'linked', updated_at: new Date().toISOString() }).eq('id', reg.id)
    if (regErr) throw regErr

    await logAudit(supabase, 'employees', emp.id, 'create_from_registration',
      { employee_code: code, name, employee_type: type, registration_id: reg.id }, actor)
    return NextResponse.json({ ok: true, id: emp.id })
  } catch (e) {
    console.error('register employee error:', e)
    return NextResponse.json({ error: 'สร้างพนักงานไม่สำเร็จ กรุณาลองใหม่' }, { status: 500 })
  }
}
