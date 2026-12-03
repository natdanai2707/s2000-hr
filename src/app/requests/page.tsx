'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { currentMonthISO, monthRange } from '@/lib/date'
import { StatusChip, BottomNav, EmptyState } from '@/components/ui'
import { Icon } from '@/components/icons'

type TabType = 'all' | 'leave' | 'ot' | 'worklog'

export default function RequestsPage() {
  const { data: session } = useSession()
  const router = useRouter()
  const [tab, setTab] = useState<TabType>('all')
  const [leaves, setLeaves] = useState<any[]>([])
  const [otRequests, setOtRequests] = useState<any[]>([])
  const [workLogs, setWorkLogs] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [filterMonth, setFilterMonth] = useState(currentMonthISO())

  useEffect(() => {
    if (session?.user?.employeeId) fetchAll()
  }, [session, filterMonth])

  async function fetchAll() {
    setLoading(true)
    const { start, end } = monthRange(filterMonth)

    const [leavesRes, otRes, logsRes] = await Promise.all([
      supabase
        .from('leave_requests')
        .select('*, leave_type:leave_types(name, code)')
        .eq('employee_id', session!.user.employeeId!)
        .gte('start_date', start)
        .lte('start_date', end)
        .order('created_at', { ascending: false }),
      supabase
        .from('ot_requests')
        .select('*')
        .eq('employee_id', session!.user.employeeId!)
        .gte('request_date', start)
        .lte('request_date', end)
        .order('created_at', { ascending: false }),
      supabase
        .from('work_logs')
        .select('*, project:projects(project_code, project_name)')
        .eq('employee_id', session!.user.employeeId!)
        .gte('log_date', start)
        .lte('log_date', end)
        .order('log_date', { ascending: false }),
    ])

    setLeaves(leavesRes.data || [])
    setOtRequests(otRes.data || [])
    setWorkLogs(logsRes.data || [])
    setLoading(false)
  }

  const tabs = [
    { key: 'all', label: 'ทั้งหมด', count: leaves.length + otRequests.length + workLogs.length },
    { key: 'leave', label: 'การลา', count: leaves.length },
    { key: 'ot', label: 'OT', count: otRequests.length },
    { key: 'worklog', label: 'บันทึกงาน', count: workLogs.length },
  ]

  const statuses = [
    ...leaves.map(l => l.status),
    ...otRequests.map(o => o.status),
    ...workLogs.map(w => (w.approval_status === 'approved' || w.approval_status === 'rejected' ? w.approval_status : 'pending')),
  ]
  const count = (st: string) => statuses.filter(x => x === st).length
  const monthLabel = new Date(filterMonth + '-15T12:00:00Z').toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const Row = ({ icon, tint, title, sub, extra, right, onClick }: {
    icon: 'clipboard' | 'clock' | 'briefcase'; tint: string; title: string; sub: string; extra?: string; right: React.ReactNode; onClick: () => void
  }) => (
    <li>
      <button onClick={onClick} className="w-full bg-white rounded-2xl px-3 py-3 flex items-center gap-3 text-left shadow-sm min-h-14 active:bg-gray-50">
        <span className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tint}`}><Icon name={icon} width={21} height={21} /></span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-gray-800 truncate">{title}</span>
          <span className="block text-xs text-gray-500 truncate">{sub}</span>
          {extra && <span className="block text-xs text-orange-600">{extra}</span>}
        </span>
        <span className="shrink-0">{right}</span>
      </button>
    </li>
  )

  return (
    <div className="min-h-screen bg-[var(--color-app-bg)]">
      {/* แถบเขียว + เลือกเดือน */}
      <div className="bg-brand-700 text-white px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-14">
        <div className="max-w-lg mx-auto flex items-center gap-1">
          <button onClick={() => router.push('/dashboard')} aria-label="ย้อนกลับ" className="tap-target rounded-xl text-white/90 hover:bg-white/10">
            <Icon name="chevronLeft" width={24} height={24} strokeWidth={2.2} />
          </button>
          <h1 className="flex-1 font-bold text-[17px]">ประวัติคำขอ</h1>
          <label className="relative min-h-11 flex items-center gap-1.5 bg-white/15 rounded-full px-3 text-sm font-semibold mr-1">
            <Icon name="calendar" width={16} height={16} strokeWidth={2} />
            <span>{monthLabel}</span>
            <input type="month" value={filterMonth} onChange={e => setFilterMonth(e.target.value)} aria-label="เลือกเดือน"
              className="absolute inset-0 opacity-0 cursor-pointer" />
          </label>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 -mt-10 pb-28 space-y-4">
        {/* การ์ดสรุป */}
        <section aria-label="สรุปเดือนนี้" className="bg-white rounded-3xl py-3 flex shadow-[0_10px_26px_rgba(4,120,87,.16),0_2px_6px_rgba(15,23,42,.06)]">
          {[
            { n: count('pending'), label: 'รออนุมัติ', cls: 'text-amber-600' },
            { n: count('approved'), label: 'อนุมัติ', cls: 'text-brand-700' },
            { n: count('rejected'), label: 'ไม่อนุมัติ', cls: 'text-red-600' },
          ].map((x, i) => (
            <div key={x.label} className={`flex-1 text-center ${i > 0 ? 'border-l border-gray-100' : ''}`}>
              <p className={`text-2xl font-extrabold tabular-nums ${x.cls}`}>{x.n}</p>
              <p className="text-xs text-gray-500">{x.label}</p>
            </div>
          ))}
        </section>

        {/* Tabs */}
        <div role="tablist" className="flex gap-2 overflow-x-auto -mx-1 px-1">
          {tabs.map(t => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key as TabType)}
              className={`min-h-10 px-4 rounded-full text-sm shrink-0 transition ${tab === t.key ? 'bg-brand-700 text-white font-semibold' : 'bg-white text-gray-600 shadow-sm'}`}
            >
              {t.label}{t.count > 0 && <span className={`ml-1 ${tab === t.key ? 'text-emerald-100' : 'text-gray-400'}`}>{t.count}</span>}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="text-center text-gray-400 py-8">กำลังโหลด...</p>
        ) : (
          <ul className="space-y-2">
            {(tab === 'all' || tab === 'leave') && leaves.map(req => (
              <Row key={req.id} icon="clipboard" tint="bg-emerald-50 text-emerald-700"
                title={`${req.leave_type?.name || 'การลา'}${req.total_days > 0 ? ` · ${req.total_days} วัน` : ''}${req.late_minutes > 0 ? ` · สาย ${req.late_minutes} นาที` : ''}`}
                sub={`${req.start_date}${req.end_date !== req.start_date ? ` ถึง ${req.end_date}` : ''}${req.reason ? ` · ${req.reason}` : ''}`}
                extra={req.cancel_status === 'pending' ? 'รอยกเลิก' : undefined}
                right={<StatusChip status={req.status} />}
                onClick={() => router.push(`/leave/${req.id}`)} />
            ))}
            {(tab === 'all' || tab === 'ot') && otRequests.map(req => (
              <Row key={req.id} icon="clock" tint="bg-amber-50 text-amber-700"
                title={`OT · ${req.ot_hours} ชม.`}
                sub={`${req.request_date} · ${String(req.ot_start || '').slice(0, 5)}–${String(req.ot_end || '').slice(0, 5)}${req.work_description ? ` · ${req.work_description}` : ''}`}
                right={<StatusChip status={req.status} />}
                onClick={() => router.push(`/ot/${req.id}`)} />
            ))}
            {(tab === 'all' || tab === 'worklog') && workLogs.map(log => (
              <Row key={log.id} icon="briefcase" tint="bg-blue-50 text-blue-700"
                title={log.task_description || 'บันทึกงาน'}
                sub={`${log.log_date}${log.project ? ` · ${log.project.project_name}` : ''}${log.hours_spent > 0 ? ` · ${log.hours_spent} ชม.` : ''}${log.ot_hours > 0 ? ` · OT ${log.ot_hours} ชม.` : ''}`}
                extra={log.approval_status === 'rejected' && log.rejection_reason ? `ไม่อนุมัติ: ${log.rejection_reason}` : undefined}
                right={<StatusChip status={log.approval_status === 'approved' || log.approval_status === 'rejected' ? log.approval_status : 'pending'} />}
                onClick={() => router.push('/worklog/new')} />
            ))}
          </ul>
        )}

        {!loading && leaves.length === 0 && otRequests.length === 0 && workLogs.length === 0 && (
          <EmptyState icon="🗂️" title="ไม่มีข้อมูลในเดือนนี้" hint="แตะเดือนด้านบนเพื่อเปลี่ยน หรือเริ่มยื่นคำขอ/บันทึกงานจากหน้าหลัก" />
        )}
      </div>

      <BottomNav />
    </div>
  )
}
