'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { PageHeader, Button } from '@/components/ui'

// ตั้งค่า ปกส. / วันเริ่มใช้ระบบ / หัวไฟล์ Payroll ธนาคาร — เปลี่ยนเมื่อกฎหมายหรือธนาคารเปลี่ยน
const BANK_FIELDS: [string, string][] = [
  ['company_short', 'ชื่อย่อบริษัท'], ['company_name_th', 'ชื่อบริษัท (ไทย)'], ['company_name_en', 'ชื่อบริษัท (อังกฤษ)'],
  ['address', 'ที่อยู่'], ['subdistrict', 'ตำบล'], ['district', 'อำเภอ'], ['province', 'จังหวัด'], ['zipcode', 'รหัสไปรษณีย์'],
  ['tax_id', 'เลขผู้เสียภาษี'], ['bank_code', 'รหัสธนาคาร'], ['company_code', 'รหัสบริษัท (Company code)'],
  ['debit_ref', 'บัญชี/รหัสอ้างอิงผู้จ่าย (คอลัมน์ Q)'], ['header_d_monthly', 'ค่าคอลัมน์ D หัวไฟล์ (รายเดือน)'], ['header_d_daily', 'ค่าคอลัมน์ D หัวไฟล์ (รายวัน)'],
]
const inputCls = 'w-full border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800 bg-white mt-1'

export default function PayrollSettingsPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [sso, setSso] = useState({ rate: '5', cap: '875' })
  const [goLive, setGoLive] = useState('')
  const [bank, setBank] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    supabase.from('app_settings').select('key, value').then(({ data, error }) => {
      if (error) { setError('ยังไม่ได้รัน SQL migration 0004'); return }
      for (const r of data || []) {
        if (r.key === 'sso') setSso({ rate: String(Math.round(r.value.rate * 10000) / 100), cap: String(r.value.cap) })
        if (r.key === 'payroll') setGoLive(r.value.go_live_date || '')
        if (r.key === 'bank_file') setBank(r.value)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  async function save(key: string, value: unknown) {
    setBusy(true); setMsg(''); setError('')
    try {
      const res = await fetch('/api/payroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'settings', key, value }) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setMsg('บันทึกแล้ว')
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'บันทึกไม่สำเร็จ')
    } finally {
      setBusy(false)
    }
  }

  if (status === 'loading' || !session?.user?.isAdmin) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="ตั้งค่าเงินเดือน" subtitle="ประกันสังคม · ไฟล์ธนาคาร" onBack={() => router.push('/admin/payroll')} />
      <div className="max-w-lg mx-auto px-4 py-4 space-y-4">
        {error && <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600">{error}</div>}
        {msg && <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-700">{msg}</div>}

        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <p className="font-semibold text-gray-800 text-sm">ประกันสังคม</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-gray-500">อัตรา (%)<input type="number" step="0.01" value={sso.rate} onChange={e => setSso({ ...sso, rate: e.target.value })} className={inputCls} /></label>
            <label className="block text-xs text-gray-500">เพดาน (บาท/เดือน)<input type="number" value={sso.cap} onChange={e => setSso({ ...sso, cap: e.target.value })} className={inputCls} /></label>
          </div>
          <p className="text-xs text-gray-400">มีผลกับรอบที่ยังไม่ปิดเท่านั้น รอบที่ปิดแล้วใช้ยอดเดิม</p>
          <Button fullWidth disabled={busy} onClick={() => save('sso', { rate: Number(sso.rate) / 100, cap: Number(sso.cap) })}>บันทึก</Button>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <p className="font-semibold text-gray-800 text-sm">วันเริ่มใช้ระบบเงินเดือน</p>
          <label className="block text-xs text-gray-500">OT/เบี้ยเลี้ยงที่ตกหล่นก่อนวันนี้ จะไม่ถูกดึงมาจ่ายย้อนหลังอัตโนมัติ
            <input type="date" value={goLive} onChange={e => setGoLive(e.target.value)} className={inputCls} />
          </label>
          <Button fullWidth disabled={busy || !goLive} onClick={() => save('payroll', { go_live_date: goLive })}>บันทึก</Button>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <p className="font-semibold text-gray-800 text-sm">หัวไฟล์ Payroll ธนาคาร</p>
          {BANK_FIELDS.map(([k, label]) => (
            <label key={k} className="block text-xs text-gray-500">{label}
              <input value={bank[k] || ''} onChange={e => setBank({ ...bank, [k]: e.target.value })} className={inputCls} />
            </label>
          ))}
          <Button fullWidth disabled={busy} onClick={() => save('bank_file', bank)}>บันทึก</Button>
        </div>
      </div>
    </div>
  )
}
