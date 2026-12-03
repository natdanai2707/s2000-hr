'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { PageHeader, Button, FieldError } from '@/components/ui'

interface Employee {
  id: string
  employee_code: string
  name: string
  position: string | null
  employee_type: 'daily' | 'monthly'
  daily_rate: number | null
  monthly_salary: number | null
  sick_leave_quota: number | null
  personal_leave_quota: number | null
  vacation_leave_quota: number | null
  start_date: string | null
  line_user_id: string | null
  is_active: boolean
  bank_code?: string | null
  bank_account?: string | null
  phone_allowance?: number | null
  vehicle_allowance?: number | null
  sso_exempt?: boolean | null
}

const emptyForm = () => ({
  employee_code: '',
  name: '',
  position: '',
  employee_type: 'daily' as 'daily' | 'monthly',
  daily_rate: '',
  monthly_salary: '',
  sick_leave_quota: '30',
  personal_leave_quota: '3',
  vacation_leave_quota: '6',
  start_date: '',
  line_user_id: '',
  is_active: true,
  bank_code: '006',
  bank_account: '',
  phone_allowance: '',
  vehicle_allowance: '',
  sso_exempt: false,
})

export default function StaffPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [list, setList] = useState<Employee[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm())
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  // มีคอลัมน์ธนาคาร/ค่าโทรศัพท์ (หลังรัน migration 0004) หรือยัง
  const hasPayrollCols = list.length > 0 && 'phone_allowance' in list[0]

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    fetchData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, status])

  async function fetchData() {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('employees')
        .select('*')
        .order('employee_code')
      if (error) throw error
      setList((data || []) as Employee[])
    } catch (e) {
      console.error('fetch staff error:', e)
    } finally {
      setLoading(false)
    }
  }

  function openNew() {
    setForm(emptyForm())
    setEditingId(null)
    setFormError('')
    setShowForm(true)
  }

  function openEdit(emp: Employee) {
    setForm({
      employee_code: emp.employee_code || '',
      name: emp.name || '',
      position: emp.position || '',
      employee_type: emp.employee_type === 'monthly' ? 'monthly' : 'daily',
      daily_rate: emp.daily_rate?.toString() || '',
      monthly_salary: emp.monthly_salary?.toString() || '',
      sick_leave_quota: (emp.sick_leave_quota ?? 0).toString(),
      personal_leave_quota: (emp.personal_leave_quota ?? 0).toString(),
      vacation_leave_quota: (emp.vacation_leave_quota ?? 0).toString(),
      start_date: emp.start_date || '',
      line_user_id: emp.line_user_id || '',
      is_active: emp.is_active,
      bank_code: emp.bank_code || '006',
      bank_account: emp.bank_account || '',
      phone_allowance: emp.phone_allowance ? String(emp.phone_allowance) : '',
      vehicle_allowance: emp.vehicle_allowance ? String(emp.vehicle_allowance) : '',
      sso_exempt: !!emp.sso_exempt,
    })
    setEditingId(emp.id)
    setFormError('')
    setShowForm(true)
  }

  async function handleSubmit() {
    if (!form.employee_code.trim()) return setFormError('กรุณากรอกรหัสพนักงาน')
    if (!form.name.trim()) return setFormError('กรุณากรอกชื่อ-สกุล')
    setSubmitting(true)
    setFormError('')

    const num = (s: string) => (s.trim() === '' ? null : parseFloat(s))
    const intNum = (s: string) => (s.trim() === '' ? 0 : parseInt(s) || 0)

    const payload = {
      employee_code: form.employee_code.trim(),
      name: form.name.trim(),
      position: form.position.trim() || null,
      employee_type: form.employee_type,
      daily_rate: form.employee_type === 'daily' ? num(form.daily_rate) : null,
      monthly_salary: form.employee_type === 'monthly' ? num(form.monthly_salary) : null,
      sick_leave_quota: intNum(form.sick_leave_quota),
      personal_leave_quota: intNum(form.personal_leave_quota),
      vacation_leave_quota: intNum(form.vacation_leave_quota),
      start_date: form.start_date || null,
      line_user_id: form.line_user_id.trim() || null,
      is_active: form.is_active,
      // ข้อมูลเงินเดือน/ธนาคาร (มีหลังรัน migration 0004)
      ...(hasPayrollCols ? {
        bank_code: form.bank_code.trim() || '006',
        bank_account: form.bank_account.replace(/\D/g, '') || null,
        phone_allowance: num(form.phone_allowance) ?? 0,
        vehicle_allowance: num(form.vehicle_allowance) ?? 0,
        sso_exempt: form.sso_exempt,
      } : {}),
    }

    try {
      const { error } = editingId
        ? await supabase.from('employees').update(payload).eq('id', editingId)
        : await supabase.from('employees').insert(payload)
      if (error) {
        if (error.code === '23505') throw new Error('รหัสพนักงานนี้มีอยู่แล้ว')
        throw error
      }
      // บันทึกประวัติการแก้ไขเรท/ข้อมูลพนักงาน (ตรวจย้อนหลังได้)
      if (hasPayrollCols) {
        const before = editingId ? list.find(e => e.id === editingId) : null
        const changed = Object.fromEntries(Object.entries(payload).filter(([k, v]) => !before || (before as unknown as Record<string, unknown>)[k] !== v))
        await supabase.from('audit_log').insert({
          entity: 'employees', entity_id: editingId || payload.employee_code, action: editingId ? 'update' : 'create',
          detail: { changed, before: before ? Object.fromEntries(Object.keys(changed).map(k => [k, (before as unknown as Record<string, unknown>)[k]])) : null },
          actor: session?.user?.employeeName || session?.user?.name || 'admin',
        })
      }
      await fetchData()
      setShowForm(false)
    } catch (e: any) {
      console.error('save staff error:', e)
      setFormError(e?.message || 'บันทึกไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete() {
    const emp = list.find(e => e.id === editingId)
    if (!emp || !window.confirm(`ลบ ${emp.employee_code} ${emp.name} ออกจากระบบ?\n\nใช้สำหรับพนักงานที่เพิ่มผิดเท่านั้น ระบบจะเก็บสำเนาไว้ในประวัติ`)) return
    setSubmitting(true)
    setFormError('')
    try {
      const res = await fetch('/api/admin/delete-employee', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: emp.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      await fetchData()
      setShowForm(false)
    } catch (e) {
      setFormError(e instanceof Error && e.message ? e.message : 'ลบไม่สำเร็จ')
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleActive(emp: Employee) {
    try {
      const { error } = await supabase.from('employees').update({ is_active: !emp.is_active }).eq('id', emp.id)
      if (error) throw error
      await fetchData()
    } catch (e) {
      console.error('toggle active error:', e)
      alert('เปลี่ยนสถานะไม่สำเร็จ กรุณาลองใหม่')
    }
  }

  if (status === 'loading' || !session?.user?.isAdmin) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังตรวจสอบสิทธิ์...</p></div>
  }

  const inputCls = 'w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800'

  if (showForm) {
    return (
      <div className="min-h-screen bg-gray-50">
        <PageHeader title={editingId ? 'แก้ไขพนักงาน' : 'เพิ่มพนักงาน'} onBack={() => setShowForm(false)} />
        <div className="max-w-lg mx-auto px-4 py-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">รหัสพนักงาน *</label>
              <input value={form.employee_code} onChange={e => setForm({ ...form, employee_code: e.target.value })} className={inputCls} placeholder="เช่น 001" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">วันเริ่มงาน</label>
              <input type="date" value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} className={inputCls} />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">ชื่อ-สกุล *</label>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={inputCls} placeholder="เช่น สมชาย ใจดี" />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">ตำแหน่ง</label>
            <input value={form.position} onChange={e => setForm({ ...form, position: e.target.value })} className={inputCls} placeholder="เช่น ช่างเชื่อม" />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">ประเภทการจ้าง</label>
            <div className="grid grid-cols-2 gap-2">
              {(['daily', 'monthly'] as const).map(t => (
                <button
                  key={t}
                  onClick={() => setForm({ ...form, employee_type: t })}
                  className={`rounded-xl py-2.5 min-h-11 text-sm border transition ${form.employee_type === t ? 'border-brand-500 bg-brand-50 text-brand-700 font-medium' : 'border-gray-200 text-gray-600'}`}
                >
                  {t === 'daily' ? 'รายวัน' : 'รายเดือน'}
                </button>
              ))}
            </div>
          </div>

          {form.employee_type === 'daily' ? (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">ค่าแรง/วัน (บาท)</label>
              <input type="number" inputMode="decimal" value={form.daily_rate} onChange={e => setForm({ ...form, daily_rate: e.target.value })} className={inputCls} placeholder="0" min={0} />
            </div>
          ) : (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">เงินเดือน (บาท)</label>
              <input type="number" inputMode="decimal" value={form.monthly_salary} onChange={e => setForm({ ...form, monthly_salary: e.target.value })} className={inputCls} placeholder="0" min={0} />
            </div>
          )}

          {hasPayrollCols && (
            <div className="space-y-3 rounded-xl bg-gray-50 p-3">
              <p className="text-sm font-medium text-gray-700">ข้อมูลจ่ายเงินเดือน</p>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <p className="text-xs text-gray-400 mb-1">ธนาคาร</p>
                  <input value={form.bank_code} onChange={e => setForm({ ...form, bank_code: e.target.value })} className={inputCls} placeholder="006" aria-label="รหัสธนาคาร" />
                </div>
                <div className="col-span-2">
                  <p className="text-xs text-gray-400 mb-1">เลขบัญชี</p>
                  <input inputMode="numeric" value={form.bank_account} onChange={e => setForm({ ...form, bank_account: e.target.value })} className={inputCls} placeholder="ตัวเลข 10 หลัก" aria-label="เลขบัญชี" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-xs text-gray-400 mb-1">ค่าโทรศัพท์/เดือน</p>
                  <input type="number" inputMode="decimal" value={form.phone_allowance} onChange={e => setForm({ ...form, phone_allowance: e.target.value })} className={inputCls} placeholder="0" min={0} aria-label="ค่าโทรศัพท์" />
                </div>
                <div>
                  <p className="text-xs text-gray-400 mb-1">ค่าสึกหรอรถ/เดือน</p>
                  <input type="number" inputMode="decimal" value={form.vehicle_allowance} onChange={e => setForm({ ...form, vehicle_allowance: e.target.value })} className={inputCls} placeholder="0" min={0} aria-label="ค่าสึกหรอรถ" />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700 min-h-11">
                <input type="checkbox" checked={form.sso_exempt} onChange={e => setForm({ ...form, sso_exempt: e.target.checked })} className="w-5 h-5" />
                ไม่หักประกันสังคม (เช่น กรรมการ)
              </label>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">โควต้าการลา (วัน/ปี)</label>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <p className="text-xs text-gray-400 mb-1">ลาป่วย</p>
                <input type="number" value={form.sick_leave_quota} onChange={e => setForm({ ...form, sick_leave_quota: e.target.value })} className={inputCls} min={0} />
              </div>
              <div>
                <p className="text-xs text-gray-400 mb-1">ลากิจ</p>
                <input type="number" value={form.personal_leave_quota} onChange={e => setForm({ ...form, personal_leave_quota: e.target.value })} className={inputCls} min={0} />
              </div>
              <div>
                <p className="text-xs text-gray-400 mb-1">พักร้อน</p>
                <input type="number" value={form.vacation_leave_quota} onChange={e => setForm({ ...form, vacation_leave_quota: e.target.value })} className={inputCls} min={0} />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Line ID (ถ้ามี)</label>
            <input value={form.line_user_id} onChange={e => setForm({ ...form, line_user_id: e.target.value })} className={`${inputCls} font-mono text-sm`} placeholder="Uxxxxxxxx..." />
          </div>

          <label className="flex items-center gap-2 py-2">
            <input type="checkbox" checked={form.is_active} onChange={e => setForm({ ...form, is_active: e.target.checked })} className="w-5 h-5" />
            <span className="text-sm text-gray-700">เปิดใช้งาน (พนักงานปัจจุบัน)</span>
          </label>

          <FieldError message={formError} />

          <Button variant="primary" fullWidth onClick={handleSubmit} disabled={submitting} className="py-3">
            {submitting ? 'กำลังบันทึก...' : editingId ? 'บันทึกการแก้ไข' : 'เพิ่มพนักงาน'}
          </Button>

          {editingId && (
            <div className="pt-4 mt-2 border-t border-gray-100">
              <Button variant="danger" fullWidth onClick={handleDelete} disabled={submitting}>
                ลบพนักงานนี้ (เฉพาะที่เพิ่มผิด)
              </Button>
              <p className="text-xs text-gray-400 mt-1.5">
                ลบได้เฉพาะคนที่ยังไม่มีข้อมูลในระบบ (ลา บันทึกงาน เช็คอิน OT เงินเดือน) — ถ้ามีแล้วให้ใช้ปุ่ม &quot;ปิด&quot; แทน
              </p>
            </div>
          )}
        </div>
      </div>
    )
  }

  const visible = list.filter(e => showInactive || e.is_active)

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader
        title="จัดการพนักงาน & เรท"
        onBack={() => router.push('/admin')}
        right={<Button variant="primary" onClick={openNew} className="px-3">+ เพิ่ม</Button>}
      />

      <div className="max-w-lg mx-auto px-4 py-4 space-y-3">
        <label className="flex items-center gap-2 text-sm text-gray-500">
          <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} className="w-4 h-4" />
          แสดงพนักงานที่ปิดใช้งานด้วย
        </label>

        {loading ? (
          <p className="text-center text-gray-400 py-8">กำลังโหลด...</p>
        ) : visible.length === 0 ? (
          <p className="text-center text-gray-400 py-8">ยังไม่มีพนักงาน</p>
        ) : (
          visible.map(emp => (
            <div key={emp.id} className={`bg-white rounded-xl p-3 border ${emp.is_active ? 'border-gray-100' : 'border-gray-200 opacity-60'}`}>
              <div className="flex items-start justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">
                    {emp.name} <span className="text-gray-400 font-normal">({emp.employee_code})</span>
                  </p>
                  <p className="text-xs text-gray-400">{emp.position || '-'}</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {emp.employee_type === 'daily'
                      ? `รายวัน · ${emp.daily_rate ? emp.daily_rate.toLocaleString() : '—'} บ./วัน`
                      : `รายเดือน · ${emp.monthly_salary ? emp.monthly_salary.toLocaleString() : '—'} บ.`}
                    {!emp.line_user_id && <span className="text-amber-500"> · ยังไม่ผูก LINE</span>}
                  </p>
                </div>
                <div className="flex gap-2 shrink-0 ml-2">
                  <button onClick={() => openEdit(emp)} className="text-xs text-blue-500 border border-blue-200 px-2 py-1 rounded-lg min-h-8">แก้ไข</button>
                  <button onClick={() => toggleActive(emp)} className="text-xs text-gray-500 border border-gray-200 px-2 py-1 rounded-lg min-h-8">{emp.is_active ? 'ปิด' : 'เปิด'}</button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
