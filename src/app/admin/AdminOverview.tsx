'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { Icon, IconName } from '@/components/icons'
import { todayISO } from '@/lib/date'
import { runLabel, PayrollRun } from '@/lib/payrollEngine'

// ภาพรวมสำหรับ HR บนคอมพิวเตอร์ — สรุปงานที่ต้องทำ แทนการแสดงเมนูซ้ำกับ sidebar
interface Stats {
  pendingLogs: number
  pendingLeaves: number
  pendingOt: number
  employees: number
  daily: number
  monthly: number
  noBank: number
  unregistered: number
}

const RUN_STATUS: Record<string, { t: string; cls: string }> = {
  draft: { t: 'ร่าง', cls: 'bg-amber-100 text-amber-800' },
  locked: { t: 'ปิดรอบ · รอโอน', cls: 'bg-blue-100 text-blue-800' },
  paid: { t: 'โอนแล้ว', cls: 'bg-emerald-100 text-emerald-800' },
}

export default function AdminOverview({ name }: { name: string }) {
  const [stats, setStats] = useState<Stats | null>(null)
  const [runs, setRuns] = useState<PayrollRun[]>([])
  const [holidays, setHolidays] = useState<{ date: string; name: string }[]>([])

  useEffect(() => {
    const head = { count: 'exact' as const, head: true }
    Promise.all([
      supabase.from('work_logs').select('id', head).neq('approval_status', 'approved'),
      supabase.from('leave_requests').select('id', head).eq('status', 'pending'),
      supabase.from('ot_requests').select('id', head).eq('status', 'pending'),
      supabase.from('employees').select('employee_type, bank_account, line_user_id').eq('is_active', true),
      supabase.from('registration_requests').select('id', head).eq('status', 'pending'),
      supabase.from('holidays').select('date, name').eq('is_active', true).gte('date', todayISO()).order('date').limit(4),
      fetch('/api/payroll').then(r => (r.ok ? r.json() : { runs: [] })).catch(() => ({ runs: [] })),
    ]).then(([logs, leaves, ots, emps, regs, hol, pr]) => {
      const list = (emps.data || []) as { employee_type: string; bank_account?: string | null }[]
      setStats({
        pendingLogs: logs.count || 0,
        pendingLeaves: leaves.count || 0,
        pendingOt: ots.count || 0,
        employees: list.length,
        daily: list.filter(e => e.employee_type === 'daily').length,
        monthly: list.filter(e => e.employee_type === 'monthly').length,
        noBank: list.filter(e => !e.bank_account).length,
        unregistered: regs.count || 0,
      })
      setHolidays(hol.data || [])
      setRuns(((pr.runs || []) as PayrollRun[]).slice(0, 5))
    }).catch(e => console.error('admin overview error:', e))
  }, [])

  const pendingTotal = stats ? stats.pendingLogs + stats.pendingLeaves + stats.pendingOt : 0
  const hello = new Date().toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' })
  const thDate = (s: string) => new Date(s + 'T12:00:00Z').toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

  const Stat = ({ label, value, sub, href, icon, alert }: { label: string; value: string | number; sub?: string; href: string; icon: IconName; alert?: boolean }) => (
    <Link href={href} className={`bg-white rounded-2xl p-5 border transition hover:shadow-md ${alert ? 'border-amber-300' : 'border-gray-100'}`}>
      <div className="flex items-center justify-between">
        <p className="text-sm text-gray-500">{label}</p>
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${alert ? 'bg-amber-100 text-amber-700' : 'bg-brand-50 text-brand-700'}`}>
          <Icon name={icon} width={19} height={19} />
        </span>
      </div>
      <p className={`text-3xl font-extrabold mt-2 tabular-nums ${alert ? 'text-amber-700' : 'text-gray-900'}`}>{value}</p>
      {sub && <p className="text-xs text-gray-500 mt-1">{sub}</p>}
    </Link>
  )

  return (
    <div className="px-8 py-6 space-y-6 max-w-7xl">
      <div>
        <p className="text-sm text-gray-500">{hello}</p>
        <h1 className="text-2xl font-bold text-gray-900">สวัสดี {name}</h1>
      </div>

      {/* ตัวเลขสรุป */}
      <div className="grid grid-cols-4 gap-4">
        <Stat label="รออนุมัติทั้งหมด" icon="checkCircle" href="/admin/approvals" alert={pendingTotal > 0}
          value={stats ? pendingTotal : '–'}
          sub={stats ? `บันทึกงาน ${stats.pendingLogs} · ลา ${stats.pendingLeaves} · OT ${stats.pendingOt}` : undefined} />
        <Stat label="พนักงานปัจจุบัน" icon="users" href="/admin/staff"
          value={stats ? stats.employees : '–'}
          sub={stats ? `รายเดือน ${stats.monthly} · รายวัน ${stats.daily}` : undefined} />
        <Stat label="ยังไม่มีเลขบัญชี" icon="receipt" href="/admin/staff" alert={!!stats && stats.noBank > 0}
          value={stats ? stats.noBank : '–'} sub="ไม่อยู่ในไฟล์โอนเงินธนาคาร" />
        <Stat label="รอผูก LINE" icon="link" href="/admin/employees" alert={!!stats && stats.unregistered > 0}
          value={stats ? stats.unregistered : '–'} sub="คำขอลงทะเบียนจากพนักงานใหม่" />
      </div>

      <div className="grid grid-cols-3 gap-4">
        {/* รอบเงินเดือนล่าสุด */}
        <section className="col-span-2 bg-white rounded-2xl border border-gray-100">
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            <h2 className="font-semibold text-gray-800">รอบเงินเดือนล่าสุด</h2>
            <Link href="/admin/payroll" className="text-sm text-brand-700 font-medium min-h-11 flex items-center">สร้าง / ดูทั้งหมด</Link>
          </div>
          {runs.length === 0 ? (
            <p className="px-5 pb-6 text-sm text-gray-400">ยังไม่มีรอบเงินเดือน — กด “สร้าง / ดูทั้งหมด” เพื่อเริ่มรอบแรก</p>
          ) : (
            <ul className="divide-y divide-gray-50">
              {runs.map(r => (
                <li key={r.id}>
                  <Link href={`/admin/payroll/${r.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-gray-50 min-h-14">
                    <span className="flex-1 text-sm font-medium text-gray-800">{runLabel(r)}</span>
                    <span className="text-xs text-gray-500">จ่าย {thDate(r.pay_date)}</span>
                    <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${RUN_STATUS[r.status]?.cls}`}>{RUN_STATUS[r.status]?.t}</span>
                    <Icon name="chevronRight" width={18} height={18} className="text-gray-300" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* วันหยุดที่จะถึง */}
        <section className="bg-white rounded-2xl border border-gray-100">
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            <h2 className="font-semibold text-gray-800">วันหยุดที่จะถึง</h2>
            <Link href="/admin/holidays" className="text-sm text-brand-700 font-medium min-h-11 flex items-center">จัดการ</Link>
          </div>
          {holidays.length === 0 ? (
            <p className="px-5 pb-6 text-sm text-gray-400">ยังไม่มีวันหยุดข้างหน้า — เพิ่มวันหยุดปีนี้/ปีหน้า</p>
          ) : (
            <ul className="px-5 pb-4 space-y-2.5">
              {holidays.map(h => (
                <li key={h.date} className="flex items-center gap-3">
                  <span className="w-20 shrink-0 text-xs font-semibold text-purple-700 bg-purple-50 rounded-lg px-2 py-1 text-center">{thDate(h.date)}</span>
                  <span className="text-sm text-gray-700 truncate">{h.name}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* ทางลัด */}
      <section>
        <h2 className="font-semibold text-gray-800 mb-3">ทางลัด</h2>
        <div className="flex flex-wrap gap-3">
          {[
            { href: '/admin/approvals', label: 'อนุมัติทั้งหมด', icon: 'checkCircle' as IconName },
            { href: '/admin/payroll', label: 'สร้างรอบเงินเดือน', icon: 'receipt' as IconName },
            { href: '/admin/leave-entry', label: 'บันทึกลาแทนพนักงาน', icon: 'clipboard' as IconName },
            { href: '/admin/staff', label: 'เพิ่มพนักงาน', icon: 'plus' as IconName },
          ].map(a => (
            <Link key={a.href + a.label} href={a.href} className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:border-brand-300 hover:text-brand-700">
              <Icon name={a.icon} width={18} height={18} />{a.label}
            </Link>
          ))}
          <a href="/api/admin/backup" className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl bg-white border border-gray-200 text-sm font-medium text-gray-700 hover:border-brand-300 hover:text-brand-700">
            <Icon name="download" width={18} height={18} />สำรองข้อมูล
          </a>
        </div>
      </section>
    </div>
  )
}
