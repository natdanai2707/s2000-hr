import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { todayISO } from '@/lib/date'
import { logAudit } from '@/lib/payrollEngine'

// สำรองข้อมูลทุกตารางของระบบ HR เป็นไฟล์ Excel (1 ตาราง = 1 ชีท) — เฉพาะ HR/Admin
// ใช้เก็บไว้เองเป็นรายเดือน เผื่อฐานข้อมูลมีปัญหา
const TABLES = [
  'employees', 'approvers', 'approval_chains', 'leave_types', 'leave_requests', 'approval_actions',
  'ot_requests', 'ot_approval_actions', 'work_logs', 'attendance_logs', 'site_locations', 'projects',
  'holidays', 'payroll_periods', 'payroll_runs', 'payroll_run_lines', 'payroll_adjustments',
  'payroll_overrides', 'app_settings', 'audit_log', 'registration_requests',
]

export const maxDuration = 60

export async function GET() {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'

  const wb = new ExcelJS.Workbook()
  const summary = wb.addWorksheet('สรุป')
  summary.addRow(['ตาราง', 'จำนวนแถว', 'หมายเหตุ']).font = { bold: true }
  const counts: Record<string, number> = {}

  for (const table of TABLES) {
    const rows: Record<string, unknown>[] = []
    let note = ''
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table).select('*').range(from, from + 999)
      if (error) { note = 'ไม่มีตาราง/อ่านไม่ได้'; break }
      rows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
    counts[table] = rows.length
    summary.addRow([table, rows.length, note])
    if (rows.length === 0) continue
    const ws = wb.addWorksheet(table.slice(0, 31))
    const cols = Object.keys(rows[0])
    ws.addRow(cols).font = { bold: true }
    for (const r of rows) {
      ws.addRow(cols.map(c => {
        const v = r[c]
        return v !== null && typeof v === 'object' ? JSON.stringify(v) : (v as string | number | boolean | null)
      }))
    }
  }
  summary.getColumn(1).width = 26

  const buffer = await wb.xlsx.writeBuffer()
  await logAudit(supabase, 'backup', null, 'download', counts, actor)
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="S2000-HR-backup-${todayISO()}.xlsx"`,
    },
  })
}
