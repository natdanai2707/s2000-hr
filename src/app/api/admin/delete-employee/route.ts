import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'

// ลบพนักงานที่เพิ่มผิด — ฐานข้อมูลตรวจเองว่าไม่มีข้อมูลใดๆ ผูกอยู่ (ฟังก์ชัน delete_employee_if_unused)
const TABLE_TH: Record<string, string> = {
  leave_requests: 'ประวัติการลา',
  work_logs: 'บันทึกงาน',
  ot_requests: 'คำขอ OT',
  attendance_logs: 'ประวัติเช็คอิน',
  payroll_run_lines: 'สลิปเงินเดือน',
  payroll_adjustments: 'รายการปรับปรุงเงินเดือน',
  payroll_overrides: 'ข้อมูลรอบเงินเดือน',
}

export async function POST(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'
  const { id } = await request.json().catch(() => ({}))
  if (!id) return NextResponse.json({ error: 'ไม่ระบุพนักงาน' }, { status: 400 })

  const { data, error } = await supabase.rpc('delete_employee_if_unused', { p_id: id, p_actor: actor })
  if (error) {
    console.error('delete employee error:', error)
    return NextResponse.json({ error: 'ลบไม่สำเร็จ — ตรวจว่ารัน SQL migration 0005 แล้ว' }, { status: 500 })
  }
  const result = String(data || '')
  if (result === 'deleted') return NextResponse.json({ ok: true })
  if (result === 'not_found') return NextResponse.json({ error: 'ไม่พบพนักงาน' }, { status: 404 })
  const table = result.replace('has_data:', '')
  return NextResponse.json(
    { error: `ลบไม่ได้ เพราะมี${TABLE_TH[table] || 'ข้อมูล'}อยู่แล้ว — ใช้ปุ่ม "ปิด" (ปิดใช้งาน) แทนเพื่อเก็บประวัติ` },
    { status: 409 }
  )
}
