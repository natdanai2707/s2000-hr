'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { PageHeader, Button, EmptyState } from '@/components/ui'
import { formatThaiDate } from '@/lib/date'

// กล่องอนุมัติรวมสำหรับ HR/Admin — อนุมัติแทนหัวหน้าได้ทุกคน
type Tab = 'worklog' | 'leave' | 'ot'

interface LeaveRow { id: string; start_date: string; end_date: string; total_days: number; late_minutes: number | null; reason: string | null; employee: { name: string } | null; leave_type: { name: string; code: string } | null }
interface OtRow { id: string; request_date: string; ot_start: string; ot_end: string; ot_hours: number; work_description: string | null; employee: { name: string } | null }
interface LogRow { id: string; employee_id: string; log_date: string; task_description: string; hours_spent: number | null; ot_hours: number | null; daily_allowance: number | null; water_allowance: number | null; other_income: number | null; employee: { name: string; employee_code: string } | null }

export default function ApprovalsInboxPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('worklog')
  const [leaves, setLeaves] = useState<LeaveRow[]>([])
  const [ots, setOts] = useState<OtRow[]>([])
  const [logs, setLogs] = useState<LogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  async function load() {
    setLoading(true)
    setError('')
    try {
      const [l, o, w] = await Promise.all([
        supabase.from('leave_requests').select('id, start_date, end_date, total_days, late_minutes, reason, employee:employees(name), leave_type:leave_types(name, code)').eq('status', 'pending').order('start_date'),
        supabase.from('ot_requests').select('id, request_date, ot_start, ot_end, ot_hours, work_description, employee:employees(name)').eq('status', 'pending').order('request_date'),
        supabase.from('work_logs').select('id, employee_id, log_date, task_description, hours_spent, ot_hours, daily_allowance, water_allowance, other_income, employee:employees(name, employee_code)').eq('approval_status', 'pending').order('log_date').limit(1000),
      ])
      if (l.error) throw l.error
      if (o.error) throw o.error
      if (w.error) throw w.error
      setLeaves((l.data || []) as unknown as LeaveRow[])
      setOts((o.data || []) as unknown as OtRow[])
      setLogs((w.data || []) as unknown as LogRow[])
    } catch (e) {
      console.error('approvals load error:', e)
      setError('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setLoading(false)
    }
  }

  async function decide(type: Tab, ids: string[], action: 'approved' | 'rejected', key: string) {
    let comment = ''
    if (action === 'rejected') {
      const c = window.prompt('เหตุผลที่ไม่อนุมัติ (พนักงานจะได้รับแจ้งทาง LINE)')
      if (c === null) return
      if (type === 'worklog' && !c.trim()) { setError('กรุณาระบุเหตุผลที่ไม่อนุมัติ'); return }
      comment = c
    }
    setBusy(key)
    setError('')
    setMsg('')
    try {
      const res = await fetch('/api/admin/decide', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, ids, action, comment }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setMsg(`${action === 'approved' ? 'อนุมัติ' : 'ไม่อนุมัติ'} ${json.count} รายการแล้ว`)
      if (type === 'leave') setLeaves(r => r.filter(x => !ids.includes(x.id)))
      if (type === 'ot') setOts(r => r.filter(x => !ids.includes(x.id)))
      if (type === 'worklog') setLogs(r => r.filter(x => !ids.includes(x.id)))
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'บันทึกไม่สำเร็จ')
    } finally {
      setBusy(null)
    }
  }

  if (status === 'loading' || !session?.user?.isAdmin) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }

  const byEmp: Record<string, { name: string; code: string; logs: LogRow[] }> = {}
  for (const l of logs) {
    byEmp[l.employee_id] ??= { name: l.employee?.name || '-', code: l.employee?.employee_code || '', logs: [] }
    byEmp[l.employee_id].logs.push(l)
  }
  const tabs: { key: Tab; label: string; n: number }[] = [
    { key: 'worklog', label: 'บันทึกงาน', n: logs.length },
    { key: 'leave', label: 'การลา', n: leaves.length },
    { key: 'ot', label: 'OT', n: ots.length },
  ]
  const baht = (n: number | null) => (n ? `${n.toLocaleString()} บ.` : '')

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="อนุมัติทั้งหมด (HR)" subtitle="อนุมัติแทนหัวหน้างานได้ทุกคน · บันทึกชื่อผู้อนุมัติไว้" onBack={() => router.push('/admin')} />

      <div className="max-w-lg mx-auto px-4 py-4 space-y-3">
        <div role="tablist" className="flex gap-2">
          {tabs.map(t => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={`flex-1 min-h-11 rounded-full text-sm font-medium ${tab === t.key ? 'bg-brand-700 text-white' : 'bg-white text-gray-600 border border-gray-200'}`}>
              {t.label}{t.n > 0 && <span className={`ml-1.5 text-xs px-1.5 rounded-full ${tab === t.key ? 'bg-white/20' : 'bg-red-100 text-red-700'}`}>{t.n}</span>}
            </button>
          ))}
        </div>

        {error && <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600">{error}</div>}
        {msg && <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-700">{msg}</div>}

        {loading ? <p className="text-center text-gray-400 py-8">กำลังโหลด...</p> : (
          <>
            {tab === 'worklog' && (Object.keys(byEmp).length === 0
              ? <EmptyState icon="✅" title="ไม่มีบันทึกงานรออนุมัติ" />
              : Object.entries(byEmp).map(([empId, g]) => (
                <div key={empId} className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-50">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-800 text-sm truncate">{g.name}</p>
                      <p className="text-xs text-gray-400">{g.code} · รออนุมัติ {g.logs.length} รายการ</p>
                    </div>
                    <Button variant="primary" className="px-3 shrink-0" disabled={busy === empId}
                      onClick={() => decide('worklog', g.logs.map(l => l.id), 'approved', empId)}>
                      {busy === empId ? '...' : `อนุมัติทั้งหมด (${g.logs.length})`}
                    </Button>
                  </div>
                  <ul className="divide-y divide-gray-50">
                    {g.logs.map(l => (
                      <li key={l.id} className="px-4 py-2.5 flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-gray-400">{formatThaiDate(l.log_date, { day: 'numeric', month: 'short', weekday: 'short' })}</p>
                          <p className="text-sm text-gray-800 truncate">{l.task_description}</p>
                          <p className="text-xs text-gray-500 flex flex-wrap gap-x-2">
                            {(l.hours_spent || 0) > 0 && <span>{l.hours_spent} ชม.</span>}
                            {(l.ot_hours || 0) > 0 && <span className="text-orange-600">OT {l.ot_hours} ชม.</span>}
                            {(l.daily_allowance || 0) > 0 && <span>เบี้ยเลี้ยง {baht(l.daily_allowance)}</span>}
                            {(l.water_allowance || 0) > 0 && <span>ค่าน้ำ {baht(l.water_allowance)}</span>}
                            {(l.other_income || 0) > 0 && <span>อื่นๆ {baht(l.other_income)}</span>}
                          </p>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <button onClick={() => decide('worklog', [l.id], 'rejected', l.id)} disabled={busy === l.id}
                            className="min-h-11 px-3 rounded-lg text-sm text-red-600 border border-red-200 font-medium">ไม่อนุมัติ</button>
                          <button onClick={() => decide('worklog', [l.id], 'approved', l.id)} disabled={busy === l.id}
                            className="min-h-11 px-3 rounded-lg text-sm text-brand-700 bg-brand-50 font-medium">อนุมัติ</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )))}

            {tab === 'leave' && (leaves.length === 0 ? <EmptyState icon="✅" title="ไม่มีคำขอลารออนุมัติ" /> : leaves.map(r => (
              <div key={r.id} className="bg-white rounded-2xl border border-gray-100 p-4">
                <p className="font-medium text-gray-800 text-sm">{r.employee?.name}</p>
                <p className="text-sm text-gray-700 mt-0.5">
                  {r.leave_type?.name} · {r.leave_type?.code === 'LATE' ? `${r.late_minutes} นาที` : `${r.total_days} วัน`}
                </p>
                <p className="text-xs text-gray-400">
                  {formatThaiDate(r.start_date, { day: 'numeric', month: 'short', year: 'numeric' })}
                  {r.end_date !== r.start_date && ` – ${formatThaiDate(r.end_date, { day: 'numeric', month: 'short', year: 'numeric' })}`}
                </p>
                {r.reason && <p className="text-xs text-gray-500 mt-1">เหตุผล: {r.reason}</p>}
                <div className="flex gap-2 mt-3">
                  <Button variant="primary" className="flex-1" disabled={busy === r.id} onClick={() => decide('leave', [r.id], 'approved', r.id)}>อนุมัติ</Button>
                  <button onClick={() => decide('leave', [r.id], 'rejected', r.id)} disabled={busy === r.id}
                    className="flex-1 min-h-11 rounded-xl border border-red-200 text-red-600 text-sm font-medium">ไม่อนุมัติ</button>
                </div>
              </div>
            )))}

            {tab === 'ot' && (ots.length === 0 ? <EmptyState icon="✅" title="ไม่มีคำขอ OT รออนุมัติ" /> : ots.map(r => (
              <div key={r.id} className="bg-white rounded-2xl border border-gray-100 p-4">
                <p className="font-medium text-gray-800 text-sm">{r.employee?.name}</p>
                <p className="text-sm text-gray-700 mt-0.5">OT {r.ot_hours} ชม. · {r.ot_start?.slice(0, 5)}–{r.ot_end?.slice(0, 5)}</p>
                <p className="text-xs text-gray-400">{formatThaiDate(r.request_date, { day: 'numeric', month: 'short', year: 'numeric', weekday: 'short' })}</p>
                {r.work_description && <p className="text-xs text-gray-500 mt-1">{r.work_description}</p>}
                <div className="flex gap-2 mt-3">
                  <Button variant="primary" className="flex-1" disabled={busy === r.id} onClick={() => decide('ot', [r.id], 'approved', r.id)}>อนุมัติ</Button>
                  <button onClick={() => decide('ot', [r.id], 'rejected', r.id)} disabled={busy === r.id}
                    className="flex-1 min-h-11 rounded-xl border border-red-200 text-red-600 text-sm font-medium">ไม่อนุมัติ</button>
                </div>
              </div>
            )))}
          </>
        )}
      </div>
    </div>
  )
}
