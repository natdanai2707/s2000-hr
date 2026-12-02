import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import * as XLSX from 'xlsx'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import {
  computeRun, lockedLines, loadSettings, logAudit, runLabel, categoryLabel,
  PayrollRun, PayLine,
} from '@/lib/payrollEngine'

// export รอบเงินเดือน
//  format=table → ตารางจ่าย (.xlsx) คอลัมน์ตามไฟล์จริง + ชีทรายการปรับปรุง + ชีทสลิป
//  format=bank  → ไฟล์ Payroll ธนาคาร (.xls) รูปแบบเดียวกับ Payroll_S2000_YYMMDD_AS.xls (เฉพาะรอบที่ปิดแล้ว)

const TITLE_RE = /^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/

export async function GET(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'
  const sp = new URL(request.url).searchParams
  const id = sp.get('id')
  const format = sp.get('format') || 'table'

  const { data: runData } = await supabase.from('payroll_runs').select('*').eq('id', id).maybeSingle()
  if (!runData) return NextResponse.json({ error: 'ไม่พบรอบ' }, { status: 404 })
  const run = runData as PayrollRun
  const official = run.status !== 'draft'
  const lines = official ? await lockedLines(supabase, run) : (await computeRun(supabase, run)).lines

  const [py, pm, pd] = run.pay_date.split('-')
  const beStamp = `${String(Number(py) + 543).slice(2)}${pm}${pd}`

  if (format === 'bank') {
    if (!official) return NextResponse.json({ error: 'ต้องปิดรอบก่อนจึงจะออกไฟล์ธนาคารได้' }, { status: 400 })
    const { bank } = await loadSettings(supabase)
    const payable = lines.filter(l => l.bankAccount && l.bankAmount > 0)
    const total = payable.reduce((s, l) => s + l.bankAmount, 0)
    const ddmmyyyy = `${pd}${pm}${py}`
    const headerD = run.employee_type === 'monthly' ? bank.header_d_monthly || '3' : bank.header_d_daily || '5'

    const aoa: (string | number | null)[][] = []
    const header: (string | number | null)[] = new Array(21).fill(null)
    Object.assign(header, {
      0: 10, 1: 'H', 2: '0001', 3: headerD, 5: bank.company_short || 'S-2000',
      6: bank.company_name_th || '', 7: bank.company_name_en || '', 8: bank.address || '',
      9: bank.province || '', 10: bank.subdistrict || '', 11: bank.district || '', 12: bank.zipcode || '',
      13: bank.tax_id || '', 15: bank.bank_code || '006', 16: ddmmyyyy, 17: 'C',
      18: bank.company_code || '', 19: String(payable.length), 20: total,
    })
    aoa.push(header)
    payable.forEach((l, i) => {
      const row: (string | number | null)[] = new Array(27).fill(null)
      Object.assign(row, {
        0: 10, 1: 'D', 2: '0001', 3: String(i + 1), 4: 'DCR', 5: l.bankCode || '006',
        8: l.bankAccount, 9: l.name.replace(TITLE_RE, '').replace(/\s+/g, ' ').trim(),
        15: 'N', 16: bank.debit_ref || '', 17: ddmmyyyy, 18: '02', 19: 'OUR', 26: l.bankAmount,
      })
      aoa.push(row)
    })
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    // ให้เลขบัญชี/รหัสเป็นข้อความเสมอ (กันเลข 0 นำหน้าหาย)
    for (const ref of Object.keys(ws)) {
      if (ref.startsWith('!')) continue
      const cell = ws[ref] as XLSX.CellObject
      if (cell.t === 's' && /^\d+$/.test(String(cell.v))) cell.z = '@'
    }
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, `${pd}.${pm}.${beStamp.slice(0, 2)}`)
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xls' }) as Buffer
    await logAudit(supabase, 'payroll_run', run.id, 'export_bank', { version: run.lock_version, count: payable.length, total }, actor)
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.ms-excel',
        'Content-Disposition': `attachment; filename="Payroll_S2000_${beStamp}_AS.xls"`,
      },
    })
  }

  // ---------- ตารางจ่าย ----------
  const wb = new ExcelJS.Workbook()
  wb.creator = 'S-2000 HR'
  const label = runLabel(run)
  const ws = wb.addWorksheet('ตารางจ่าย')
  const ded = (l: PayLine, code: string) => l.deductByCategory?.[code] || 0
  const otherDed = (l: PayLine) => ded(l, 'other_deduction') + ded(l, 'advance')
  const cols: { h: string; w: number; v: (l: PayLine) => string | number }[] = [
    { h: 'รหัส', w: 8, v: l => l.code },
    { h: 'ชื่อ-สกุล', w: 26, v: l => l.name },
    { h: run.employee_type === 'monthly' ? 'เงินเดือน' : 'ค่าแรง/วัน', w: 11, v: l => l.rate },
    { h: 'วัน', w: 6, v: l => l.workDays },
    { h: 'ค่าแรง', w: 11, v: l => l.basePay },
    { h: 'OT (ชม.)', w: 8, v: l => l.otHours },
    { h: 'OT', w: 10, v: l => l.otPay },
    { h: 'เบี้ยเลี้ยง', w: 10, v: l => l.allowance },
    { h: 'ค่าน้ำดื่ม', w: 9, v: l => l.water },
    { h: 'ค่าโทรศัพท์', w: 10, v: l => l.phone },
    { h: 'ค่าสึกหรอรถ', w: 10, v: l => l.vehicle },
    { h: 'รับอื่นๆ', w: 10, v: l => l.otherIncome },
    { h: 'เงินกู้ยืมบริษัท', w: 11, v: l => l.companyLoan },
    { h: 'รวมรายได้ (ไม่รวมเงินเดือน)', w: 13, v: l => l.extrasTotal },
    { h: 'รวมเงินได้ก่อนหัก', w: 13, v: l => l.grossBeforeDeduct },
    { h: 'คืนเงินประกัน', w: 10, v: l => l.depositRefund },
    { h: 'หักปกส', w: 9, v: l => l.sso },
    { h: 'ลาเกิน', w: 9, v: l => l.leaveDeduct },
    { h: 'ขาดงาน', w: 9, v: l => l.absentDeduct },
    { h: 'ค่าของ', w: 9, v: l => ded(l, 'goods') },
    { h: 'กยศ.', w: 9, v: l => ded(l, 'student_loan') },
    { h: 'ค่าปรับจราจร', w: 9, v: l => ded(l, 'traffic_fine') },
    { h: 'ค่าไฟฟ้า', w: 9, v: l => ded(l, 'electricity') },
    { h: 'ค่าบำรุงรักษา', w: 9, v: l => ded(l, 'maintenance') },
    { h: 'ลูกหนี้การค้า', w: 9, v: l => ded(l, 'receivable') },
    { h: 'บังคับคดี', w: 9, v: l => ded(l, 'garnishment') },
    { h: 'ประกันงาน', w: 9, v: l => ded(l, 'work_deposit') },
    { h: 'หักอื่นๆ', w: 9, v: otherDed },
    { h: 'สาย', w: 8, v: l => l.lateDeduct },
    { h: 'หัก ณ ที่จ่าย', w: 9, v: l => ded(l, 'wht') },
    { h: 'รวมรายการหัก', w: 11, v: l => l.deductionsTotal },
    { h: 'จ่ายเงินสุทธิ', w: 12, v: l => l.net },
    { h: 'Payroll', w: 11, v: l => l.bankAmount },
    { h: 'ธนาคาร', w: 6, v: l => l.bankCode },
    { h: 'เลขบัญชี', w: 13, v: l => l.bankAccount },
  ]
  ws.addRow([`ตารางจ่าย${label}${official ? '' : '  (ร่าง — ยังไม่ปิดรอบ)'}`]).font = { bold: true, size: 14 }
  ws.addRow([`ค่าแรง ${run.wage_start} ถึง ${run.wage_end} · OT/เบี้ยเลี้ยง ${run.extras_start} ถึง ${run.extras_end} · วันจ่าย ${run.pay_date}`])
  const hr = ws.addRow(cols.map(c => c.h))
  hr.font = { bold: true }
  hr.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }
  hr.height = 34
  hr.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } } })
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w })
  for (const l of lines) ws.addRow(cols.map(c => c.v(l)))
  const totalRow = ws.addRow(cols.map((c, i) => (i < 4 || ['ธนาคาร', 'เลขบัญชี', 'OT (ชม.)'].includes(c.h) ? (i === 1 ? 'รวม' : '') : lines.reduce((s, l) => s + Number(c.v(l) || 0), 0))))
  totalRow.font = { bold: true }
  ws.eachRow((row, n) => {
    if (n < 3) return
    row.eachCell((cell, col) => { if (col > 2 && typeof cell.value === 'number') cell.numFmt = '#,##0.00;[Red]-#,##0.00;-' })
  })
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }]

  // ชีทรายการปรับปรุง
  const wa = wb.addWorksheet('รายการปรับปรุง')
  wa.addRow(['รหัส', 'ชื่อ', 'ประเภท', 'หมวด', 'รายละเอียด', 'จำนวนเงิน', 'คิด ปกส.', 'งวดผ่อน']).font = { bold: true }
  for (const l of lines) for (const a of l.adjustments || []) {
    wa.addRow([l.code, l.name, a.kind === 'income' ? 'เงินได้' : 'รายการหัก', categoryLabel(a.category), a.description || '',
      Number(a.amount), a.sso_included ? 'ใช่' : '', a.installment_total ? `${a.installment_no}/${a.installment_total}` : ''])
  }
  ;[8, 24, 10, 22, 34, 12, 8, 8].forEach((w, i) => { wa.getColumn(i + 1).width = w })
  wa.getColumn(6).numFmt = '#,##0.00'

  // ชีทสลิป (พิมพ์แจกได้)
  const wsl = wb.addWorksheet('สลิป')
  wsl.getColumn(1).width = 30; wsl.getColumn(2).width = 14; wsl.getColumn(3).width = 30; wsl.getColumn(4).width = 14
  for (const l of lines) {
    wsl.addRow([`สลิปเงินเดือน ${label}`, '', `${l.code} ${l.name}`]).font = { bold: true }
    const inc: [string, number][] = [
      [run.employee_type === 'monthly' ? 'เงินเดือน' : `ค่าแรง ${l.workDays} วัน`, l.basePay], [`OT ${l.otHours} ชม.`, l.otPay], ['เบี้ยเลี้ยง', l.allowance],
      ['ค่าน้ำดื่ม', l.water], ['ค่าโทรศัพท์', l.phone], ['ค่าสึกหรอรถ', l.vehicle], ['รายได้อื่นจากบันทึกงาน', l.logOtherIncome],
      ...(l.adjustments || []).filter(a => a.kind === 'income').map(a => [`${categoryLabel(a.category)}${a.description ? ` (${a.description})` : ''}`, Number(a.amount)] as [string, number]),
    ].filter(x => x[1]) as [string, number][]
    const dd: [string, number][] = [
      ['ประกันสังคม', l.sso], [`ลาเกิน ${l.unpaidLeaveDays} วัน`, l.leaveDeduct], [`ขาดงาน ${l.absentDays} วัน`, l.absentDeduct],
      [`สาย ${l.lateMinutes} นาที`, l.lateDeduct],
      ...(l.adjustments || []).filter(a => a.kind === 'deduction').map(a => [`${categoryLabel(a.category)}${a.description ? ` (${a.description})` : ''}${a.installment_total ? ` ${a.installment_no}/${a.installment_total}` : ''}`, Number(a.amount)] as [string, number]),
    ].filter(x => x[1]) as [string, number][]
    for (let i = 0; i < Math.max(inc.length, dd.length); i++) {
      wsl.addRow([inc[i]?.[0] || '', inc[i]?.[1] ?? '', dd[i]?.[0] || '', dd[i]?.[1] ?? ''])
    }
    const t = wsl.addRow(['รวมเงินได้', l.grossBeforeDeduct + l.depositRefund, 'รวมรายการหัก', l.deductionsTotal]); t.font = { bold: true }
    const n = wsl.addRow(['', '', 'เงินโอนสุทธิ', l.bankAmount]); n.font = { bold: true, size: 13 }
    wsl.addRow([])
  }
  wsl.getColumn(2).numFmt = '#,##0.00'; wsl.getColumn(4).numFmt = '#,##0.00'

  const buffer = await wb.xlsx.writeBuffer()
  await logAudit(supabase, 'payroll_run', run.id, 'export_table', { official, version: run.lock_version }, actor)
  const typeName = run.employee_type === 'monthly' ? 'เดือน' : `วัน${run.round}`
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`ตารางจ่าย${typeName}_${beStamp}${official ? '' : '_ร่าง'}.xlsx`)}`,
    },
  })
}
