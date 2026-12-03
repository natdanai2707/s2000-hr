'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { PageHeader, Button, EmptyState } from '@/components/ui'
import { currentMonthISO } from '@/lib/date'
import { runLabel, defaultWindows, PayrollRun, EmpType } from '@/lib/payrollEngine'

const STATUS: Record<string, { t: string; cls: string }> = {
  draft: { t: 'ร่าง · แก้ไขได้', cls: 'bg-amber-100 text-amber-800' },
  locked: { t: 'ปิดรอบแล้ว · รอโอน', cls: 'bg-blue-100 text-blue-800' },
  paid: { t: 'โอนแล้ว', cls: 'bg-emerald-100 text-emerald-800' },
}

export default function PayrollRunsPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [runs, setRuns] = useState<PayrollRun[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [form, setForm] = useState<{ employee_type: EmpType; pay_month: string; round: number }>({ employee_type: 'monthly', pay_month: currentMonthISO(), round: 1 })
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  async function load() {
    setLoading(true)
    try {
      const res = await fetch('/api/payroll')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setRuns(json.runs)
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'โหลดไม่สำเร็จ')
    } finally {
      setLoading(false)
    }
  }

  async function create() {
    setCreating(true)
    setError('')
    try {
      const res = await fetch('/api/payroll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', ...form }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      router.push(`/admin/payroll/${json.run.id}`)
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'สร้างรอบไม่สำเร็จ')
      setCreating(false)
    }
  }

  if (status === 'loading' || !session?.user?.isAdmin) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }

  const win = defaultWindows(form.employee_type, form.pay_month, form.employee_type === 'monthly' ? 0 : form.round)
  const d = (s: string) => new Date(s + 'T12:00:00Z').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="รอบเงินเดือน" subtitle="คำนวณ · ตรวจ · ปิดรอบ · ออกไฟล์ธนาคาร" onBack={() => router.push('/admin')}
        right={<button onClick={() => router.push('/admin/payroll/settings')} className="min-h-11 px-3 text-sm text-gray-500">ตั้งค่า</button>} />

      <div className="max-w-lg mx-auto px-4 py-4 space-y-4 lg:space-y-0 lg:grid lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-6 lg:items-start">
        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <p className="font-semibold text-gray-800 text-sm">สร้างรอบใหม่</p>
          <div className="flex gap-2">
            {(['monthly', 'daily'] as EmpType[]).map(t => (
              <button key={t} type="button" aria-pressed={form.employee_type === t} onClick={() => setForm({ ...form, employee_type: t })}
                className={`flex-1 min-h-11 rounded-xl text-sm border ${form.employee_type === t ? 'border-brand-600 bg-brand-50 text-brand-700 font-semibold' : 'border-gray-200 text-gray-600'}`}>
                {t === 'monthly' ? 'รายเดือน' : 'รายวัน'}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <label className="flex-1 text-xs text-gray-500">เดือน
              <input type="month" value={form.pay_month} onChange={e => setForm({ ...form, pay_month: e.target.value })}
                className="w-full mt-1 border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800" />
            </label>
            {form.employee_type === 'daily' && (
              <label className="w-28 text-xs text-gray-500">งวด
                <select value={form.round} onChange={e => setForm({ ...form, round: Number(e.target.value) })}
                  className="w-full mt-1 border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800 bg-white">
                  <option value={1}>งวด 1</option>
                  <option value={2}>งวด 2</option>
                </select>
              </label>
            )}
          </div>
          <div className="bg-gray-50 rounded-xl px-3 py-2 text-xs text-gray-600 space-y-0.5">
            <p>ค่าแรง/เงินเดือน/ลา/สาย: {d(win.wage_start)} – {d(win.wage_end)}</p>
            <p>OT/เบี้ยเลี้ยง/ค่าน้ำ: {d(win.extras_start)} – {d(win.extras_end)}</p>
            <p>วันจ่าย: {d(win.pay_date)} <span className="text-gray-400">(แก้ได้หลังสร้าง)</span></p>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button fullWidth onClick={create} disabled={creating}>{creating ? 'กำลังสร้าง...' : 'สร้างรอบ'}</Button>
        </div>

        {loading ? <p className="text-center text-gray-400 py-6">กำลังโหลด...</p> : runs.length === 0 ? (
          <EmptyState icon="🧾" title="ยังไม่มีรอบเงินเดือน" hint="สร้างรอบแรกด้านบน ระบบจะคำนวณจากบันทึกงาน/ลา ที่อนุมัติแล้ว" />
        ) : (
          <ul className="space-y-2">
            {runs.map(r => (
              <li key={r.id}>
                <button onClick={() => router.push(`/admin/payroll/${r.id}`)}
                  className="w-full bg-white rounded-2xl border border-gray-100 p-4 flex items-center gap-3 text-left min-h-16">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-800 text-sm">{runLabel(r)}</p>
                    <p className="text-xs text-gray-400">วันจ่าย {new Date(r.pay_date + 'T12:00:00Z').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                  </div>
                  <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${STATUS[r.status]?.cls}`}>{STATUS[r.status]?.t}</span>
                  <span className="text-gray-300">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
