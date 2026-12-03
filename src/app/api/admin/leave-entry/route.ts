import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { daysBetweenInclusive } from '@/lib/date'
import { logAudit } from '@/lib/payrollEngine'

// HR บันทึกวันลา/ขาด/สาย แทนพนักงาน (กรณีพนักงานไม่ได้ยื่นเอง) — อนุมัติทันที
export async function POST(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'
  const b = await request.json().catch(() => ({}))

  const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  if (!b.employee_id || !b.leave_type_id || !isDate(b.start_date)) {
    return NextResponse.json({ error: 'กรอกข้อมูลให้ครบ' }, { status: 400 })
  }
  const { data: lt } = await supabase.from('leave_types').select('id, code, name').eq('id', b.leave_type_id).maybeSingle()
  if (!lt) return NextResponse.json({ error: 'ไม่พบประเภทการลา' }, { status: 400 })

  const isLate = lt.code === 'LATE'
  const end = isLate ? b.start_date : (isDate(b.end_date) ? b.end_date : b.start_date)
  if (end < b.start_date) return NextResponse.json({ error: 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม' }, { status: 400 })
  let totalDays = isLate ? 0 : daysBetweenInclusive(b.start_date, end)
  if (!isLate && b.half_day && totalDays === 1) totalDays = 0.5
  const lateMinutes = isLate ? Math.max(0, parseInt(b.late_minutes, 10) || 0) : 0
  if (isLate && lateMinutes <= 0) return NextResponse.json({ error: 'กรอกจำนวนนาทีที่สาย' }, { status: 400 })

  try {
    const { data, error } = await supabase.from('leave_requests').insert({
      employee_id: b.employee_id,
      leave_type_id: lt.id,
      start_date: b.start_date,
      end_date: end,
      total_days: totalDays,
      late_minutes: lateMinutes,
      reason: `[HR บันทึกแทน] ${(b.reason || '').trim()}`.trim(),
      status: 'approved',
      current_approval_level: 1,
      entered_by: actor,
      decided_by_name: actor,
    }).select('id').single()
    if (error) throw error
    await logAudit(supabase, 'leave_requests', data.id, 'hr_entry',
      { employee_id: b.employee_id, type: lt.code, start: b.start_date, end, total_days: totalDays, late_minutes: lateMinutes }, actor)
    return NextResponse.json({ ok: true, id: data.id })
  } catch (e) {
    console.error('leave entry error:', e)
    return NextResponse.json({ error: 'บันทึกไม่สำเร็จ — ตรวจว่ารัน SQL migration 0004 แล้ว' }, { status: 500 })
  }
}
