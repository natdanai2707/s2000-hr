'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { PageHeader, Button } from '@/components/ui'
import { todayISO, formatThaiDate } from '@/lib/date'

// HR บันทึกลา/ขาด/สาย แทนพนักงาน — มีผลทันที (อนุมัติแล้ว) และเข้ารอบเงินเดือนอัตโนมัติ
interface Emp { id: string; employee_code: string; name: string; employee_type: string }
interface LType { id: string; name: string; code: string; is_paid: boolean }
interface Recent { id: string; start_date: string; end_date: string; total_days: number; late_minutes: number | null; employee: { name: string } | null; leave_type: { name: string } | null; entered_by: string | null; created_at: string }

const inputCls = 'w-full border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800 bg-white'

export default function LeaveEntryPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [emps, setEmps] = useState<Emp[]>([])
  const [types, setTypes] = useState<LType[]>([])
  const [recent, setRecent] = useState<Recent[]>([])
  const [form, setForm] = useState({ employee_id: '', leave_type_id: '', start_date: todayISO(), end_date: todayISO(), half_day: false, late_minutes: '', reason: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  async function load() {
    const [e, t, r] = await Promise.all([
      supabase.from('employees').select('id, employee_code, name, employee_type').eq('is_active', true).order('employee_code'),
      supabase.from('leave_types').select('id, name, code, is_paid').order('name'),
      supabase.from('leave_requests').select('id, start_date, end_date, total_days, late_minutes, entered_by, created_at, employee:employees(name), leave_type:leave_types(name)')
        .not('entered_by', 'is', null).order('created_at', { ascending: false }).limit(15),
    ])
    setEmps(e.data || [])
    setTypes(t.data || [])
    setRecent((r.data || []) as unknown as Recent[])
  }

  const type = types.find(t => t.id === form.leave_type_id)
  const isLate = type?.code === 'LATE'

  async function save() {
    setError('')
    setMsg('')
    if (!form.employee_id || !form.leave_type_id) return setError('เลือกพนักงานและประเภทการลา')
    setSaving(true)
    try {
      const res = await fetch('/api/admin/leave-entry', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      const emp = emps.find(e => e.id === form.employee_id)
      setMsg(`บันทึก${type?.name || ''}ของ ${emp?.name || ''} แล้ว`)
      setForm(f => ({ ...f, reason: '', late_minutes: '', half_day: false }))
      load()
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'บันทึกไม่สำเร็จ')
    } finally {
      setSaving(false)
    }
  }

  if (status === 'loading' || !session?.user?.isAdmin) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="บันทึกลาแทนพนักงาน" subtitle="ลา / ขาดงาน / มาสาย ที่พนักงานไม่ได้ยื่นเอง" onBack={() => router.push('/admin')} />
      <div className="max-w-lg mx-auto px-4 py-4 space-y-4">
        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <label className="block text-sm font-medium text-gray-700">พนักงาน
            <select value={form.employee_id} onChange={e => setForm({ ...form, employee_id: e.target.value })} className={`${inputCls} mt-1`}>
              <option value="">— เลือก —</option>
              {emps.map(e => <option key={e.id} value={e.id}>{e.employee_code} {e.name} ({e.employee_type === 'daily' ? 'รายวัน' : 'รายเดือน'})</option>)}
            </select>
          </label>

          <fieldset>
            <legend className="text-sm font-medium text-gray-700 mb-1">ประเภท</legend>
            <div className="flex flex-wrap gap-2">
              {types.map(t => (
                <button key={t.id} type="button" aria-pressed={form.leave_type_id === t.id}
                  onClick={() => setForm({ ...form, leave_type_id: t.id })}
                  className={`min-h-10 px-3 rounded-full text-sm border ${form.leave_type_id === t.id ? 'border-brand-600 bg-brand-50 text-brand-700 font-medium' : 'border-gray-200 bg-white text-gray-600'}`}>
                  {t.name}{!t.is_paid && t.code !== 'LATE' ? ' (หักเงิน)' : ''}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-gray-700 min-w-0">{isLate ? 'วันที่' : 'วันที่เริ่ม'}
              <input type="date" value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value, end_date: e.target.value > form.end_date ? e.target.value : form.end_date })} className={`${inputCls} mt-1`} />
            </label>
            {isLate ? (
              <label className="block text-sm font-medium text-gray-700 min-w-0">สายกี่นาที
                <input type="number" inputMode="numeric" min={1} value={form.late_minutes} onChange={e => setForm({ ...form, late_minutes: e.target.value })} className={`${inputCls} mt-1`} placeholder="เช่น 15" />
              </label>
            ) : (
              <label className="block text-sm font-medium text-gray-700 min-w-0">วันที่สิ้นสุด
                <input type="date" value={form.end_date} min={form.start_date} onChange={e => setForm({ ...form, end_date: e.target.value })} className={`${inputCls} mt-1`} />
              </label>
            )}
          </div>

          {!isLate && form.start_date === form.end_date && (
            <label className="flex items-center gap-2 text-sm text-gray-700 min-h-11">
              <input type="checkbox" checked={form.half_day} onChange={e => setForm({ ...form, half_day: e.target.checked })} className="w-5 h-5" />
              ครึ่งวัน
            </label>
          )}

          <label className="block text-sm font-medium text-gray-700">หมายเหตุ
            <input value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} className={`${inputCls} mt-1`} placeholder="เช่น หัวหน้าแจ้งทางโทรศัพท์" />
          </label>

          {error && <p className="text-sm text-red-600">{error}</p>}
          {msg && <p className="text-sm text-emerald-700">{msg}</p>}
          <Button fullWidth onClick={save} disabled={saving}>{saving ? 'กำลังบันทึก...' : 'บันทึก (อนุมัติทันที)'}</Button>
          <p className="text-xs text-gray-400">ระบบบันทึกชื่อผู้บันทึกไว้ และนำไปคิดในรอบเงินเดือนอัตโนมัติ</p>
        </div>

        {recent.length > 0 && (
          <div className="bg-white rounded-2xl border border-gray-100">
            <p className="px-4 pt-3 pb-1 text-sm font-semibold text-gray-700">บันทึกโดย HR ล่าสุด</p>
            <ul className="divide-y divide-gray-50">
              {recent.map(r => (
                <li key={r.id} className="px-4 py-2.5">
                  <p className="text-sm text-gray-800">{r.employee?.name} · {r.leave_type?.name} {r.late_minutes ? `${r.late_minutes} นาที` : `${r.total_days} วัน`}</p>
                  <p className="text-xs text-gray-400">{formatThaiDate(r.start_date, { day: 'numeric', month: 'short', year: 'numeric' })} · โดย {r.entered_by}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
