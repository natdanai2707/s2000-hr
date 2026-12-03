'use client'

import type { PayLine } from '@/lib/payrollEngine'
import { categoryLabel } from '@/lib/payrollEngine'
import { formatBaht } from '@/lib/payroll'

// การ์ดสลิปเงินเดือน (ใช้ทั้งหน้าพนักงานและหน้า HR)
export function SlipCard({ line, title, status, payDate }: { line: PayLine; title: string; status: string; payDate?: string }) {
  const isDaily = line.type === 'daily'
  const income: [string, number, string?][] = [
    [isDaily ? `ค่าแรง ${line.workDays} วัน` : 'เงินเดือน', line.basePay],
    [`ค่าล่วงเวลา (OT) ${line.otHours} ชม.`, line.otPay, [
      line.otHoursByType?.rest_day ? `วันหยุดประจำสัปดาห์ ${line.otHoursByType.rest_day} ชม.` : '',
      line.otHoursByType?.holiday ? `วันหยุดนักขัตฤกษ์ ${line.otHoursByType.holiday} ชม.` : '',
      line.backHours ? `รวม OT ตกหล่นจากรอบก่อน ${line.backHours} ชม.` : '',
    ].filter(Boolean).join(' · ') || undefined],
    ['เบี้ยเลี้ยง', line.allowance],
    ['ค่าน้ำดื่ม', line.water],
    ['ค่าโทรศัพท์', line.phone],
    ['ค่าสึกหรอรถ', line.vehicle],
    ['รายได้อื่นจากบันทึกงาน', line.logOtherIncome],
    ...(line.adjustments || []).filter(a => a.kind === 'income')
      .map(a => [categoryLabel(a.category), Number(a.amount), a.description || undefined] as [string, number, string?]),
  ]
  const deduct: [string, number, string?][] = [
    ['ประกันสังคม', line.sso],
    [`ลาเกิน ${line.unpaidLeaveDays} วัน`, line.leaveDeduct],
    [`ขาดงาน ${line.absentDays} วัน`, line.absentDeduct],
    [`มาสาย ${line.lateMinutes} นาที`, line.lateDeduct],
    ...(line.adjustments || []).filter(a => a.kind === 'deduction')
      .map(a => [
        `${categoryLabel(a.category)}${a.installment_total ? ` (งวด ${a.installment_no}/${a.installment_total})` : ''}`,
        Number(a.amount), a.description || undefined,
      ] as [string, number, string?]),
  ]
  const totalIncome = line.grossBeforeDeduct + line.depositRefund
  const official = status === 'locked' || status === 'paid'

  const Row = ({ label, value, note, minus }: { label: string; value: number; note?: string; minus?: boolean }) => (
    <div className="flex justify-between items-start gap-3 py-1.5">
      <div className="min-w-0">
        <p className="text-sm text-gray-700">{label}</p>
        {note && <p className="text-xs text-gray-400">{note}</p>}
      </div>
      <span className={`text-sm tabular-nums shrink-0 ${minus ? 'text-red-600' : 'text-gray-800'}`}>{minus ? '-' : ''}{formatBaht(value)}</span>
    </div>
  )

  return (
    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
      <div className="bg-brand-700 text-white px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm opacity-90">{title}</p>
          <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${official ? 'bg-white text-brand-700' : 'bg-amber-100 text-amber-800'}`}>
            {status === 'paid' ? 'โอนแล้ว' : official ? 'ยอดทางการ' : 'ประมาณการ'}
          </span>
        </div>
        <p className="text-xs opacity-80 mt-1">เงินโอนสุทธิ</p>
        <p className="text-3xl font-bold tabular-nums">฿{line.bankAmount.toLocaleString('th-TH')}</p>
        {payDate && <p className="text-xs opacity-80 mt-0.5">วันจ่าย {payDate}</p>}
      </div>

      <div className="px-4 py-3">
        <p className="text-xs font-semibold text-brand-700 mb-1">รายได้</p>
        {income.filter(r => r[1]).map((r, i) => <Row key={i} label={r[0]} value={r[1]} note={r[2]} />)}
        {line.depositRefund > 0 && <Row label="คืนเงินประกัน" value={line.depositRefund} />}
        <div className="border-t border-dashed border-gray-200 mt-1 flex justify-between py-2">
          <span className="text-sm font-semibold text-gray-800">รวมรายได้</span>
          <span className="text-sm font-semibold tabular-nums">{formatBaht(totalIncome)}</span>
        </div>

        <p className="text-xs font-semibold text-red-700 mt-2 mb-1">รายการหัก</p>
        {deduct.filter(r => r[1]).length === 0 && <p className="text-sm text-gray-400 py-1">ไม่มี</p>}
        {deduct.filter(r => r[1]).map((r, i) => <Row key={i} label={r[0]} value={r[1]} note={r[2]} minus />)}
        <div className="border-t border-dashed border-gray-200 mt-1 flex justify-between py-2">
          <span className="text-sm font-semibold text-gray-800">รวมรายการหัก</span>
          <span className="text-sm font-semibold tabular-nums text-red-600">-{formatBaht(line.deductionsTotal)}</span>
        </div>
        <div className="border-t-2 border-gray-200 pt-2 flex justify-between items-center">
          <span className="font-semibold text-gray-800">เงินสุทธิ</span>
          <span className="font-bold text-lg text-brand-700 tabular-nums">{formatBaht(line.net)} บาท</span>
        </div>
      </div>

      {!official && (
        <div className="bg-amber-50 px-4 py-2.5">
          <p className="text-[11px] text-amber-700">* ยอดประมาณการจากบันทึกที่อนุมัติแล้ว ยอดจริงยึดตามที่ HR ปิดรอบ</p>
        </div>
      )}
    </div>
  )
}
