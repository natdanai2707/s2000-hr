'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { PageHeader, Button, EmptyState } from '@/components/ui'

// จัดการวันหยุดบริษัท — ใช้ทั้งปฏิทิน, การลา, คำขอ OT และคำนวณ OT 3 เท่าในรอบเงินเดือน
interface Holiday { id: string; date: string; name: string; is_active: boolean }

const inputCls = 'w-full border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800 bg-white'
const thDate = (s: string) => new Date(s + 'T12:00:00Z').toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export default function HolidaysPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const thisYear = new Date().getFullYear()
  const [year, setYear] = useState(thisYear)
  const [list, setList] = useState<Holiday[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ date: '', name: '' })
  const [copyFrom, setCopyFrom] = useState<Holiday[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, year])

  async function load() {
    setLoading(true)
    const [cur, prev] = await Promise.all([
      supabase.from('holidays').select('id, date, name, is_active').gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('date'),
      supabase.from('holidays').select('id, date, name, is_active').gte('date', `${year - 1}-01-01`).lte('date', `${year - 1}-12-31`).eq('is_active', true).order('date'),
    ])
    setList((cur.data || []) as Holiday[])
    setCopyFrom((prev.data || []) as Holiday[])
    setLoading(false)
  }

  async function post(body: Record<string, unknown>, ok: string) {
    setBusy(true); setError(''); setMsg('')
    try {
      const res = await fetch('/api/admin/holidays', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setMsg(ok)
      await load()
      return true
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'บันทึกไม่สำเร็จ')
      return false
    } finally {
      setBusy(false)
    }
  }

  // คัดลอกวันหยุดปีก่อนมาเป็นร่าง (วันเดียวกัน ปีนี้) — HR ตรวจ/แก้วันที่ที่เลื่อนทุกปี เช่น สงกรานต์ชดเชย วันพระ
  async function copyLastYear() {
    if (!window.confirm(`คัดลอกวันหยุด ${copyFrom.length} วันจากปี ${year - 1 + 543} มาเป็นปี ${year + 543}?\nวันหยุดที่เลื่อนทุกปี (เช่น มาฆบูชา วิสาขบูชา วันหยุดชดเชย) ให้แก้วันที่หลังคัดลอก`)) return
    const items = copyFrom.map(h => ({ date: `${year}${h.date.slice(4)}`, name: h.name }))
      .filter(i => !Number.isNaN(new Date(i.date + 'T12:00:00Z').getTime()) && new Date(i.date + 'T12:00:00Z').toISOString().slice(0, 10) === i.date)
    await post({ action: 'add', items }, `คัดลอกแล้ว ${items.length} วัน — ตรวจวันที่ที่เลื่อนทุกปีด้วย`)
  }

  if (status === 'loading' || !session?.user?.isAdmin) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }

  const active = list.filter(h => h.is_active).length

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="วันหยุดบริษัท" subtitle="ใช้กับปฏิทิน การลา และ OT วันหยุด (3 เท่า)" onBack={() => router.push('/admin')} />
      <div className="max-w-lg mx-auto px-4 py-4 space-y-4">
        <div className="flex items-center justify-between bg-white rounded-2xl border border-gray-100 px-2">
          <button onClick={() => setYear(y => y - 1)} aria-label="ปีก่อน" className="min-w-11 min-h-11 text-xl text-gray-500">‹</button>
          <p className="font-semibold text-gray-800">ปี {year + 543} · {active} วัน</p>
          <button onClick={() => setYear(y => y + 1)} aria-label="ปีถัดไป" className="min-w-11 min-h-11 text-xl text-gray-500">›</button>
        </div>

        <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
          <p className="font-semibold text-gray-800 text-sm">เพิ่มวันหยุด</p>
          <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
            <input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={inputCls} aria-label="วันที่" />
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={inputCls} placeholder="เช่น วันสงกรานต์" aria-label="ชื่อวันหยุด" />
          </div>
          <Button fullWidth disabled={busy || !form.date || !form.name.trim()} onClick={async () => {
            if (await post({ action: 'add', date: form.date, name: form.name }, 'เพิ่มวันหยุดแล้ว')) setForm({ date: '', name: '' })
          }}>เพิ่ม</Button>
          {list.length === 0 && copyFrom.length > 0 && (
            <Button variant="secondary" fullWidth disabled={busy} onClick={copyLastYear}>คัดลอกวันหยุดจากปี {year - 1 + 543} ({copyFrom.length} วัน)</Button>
          )}
        </div>

        {error && <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600">{error}</div>}
        {msg && <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-700">{msg}</div>}

        {loading ? <p className="text-center text-gray-400 py-6">กำลังโหลด...</p> : list.length === 0 ? (
          <EmptyState icon="📅" title={`ยังไม่มีวันหยุดปี ${year + 543}`} hint="เพิ่มทีละวันด้านบน หรือคัดลอกจากปีก่อน" />
        ) : (
          <ul className="bg-white rounded-2xl border border-gray-100 divide-y divide-gray-50">
            {list.map(h => (
              <li key={h.id} className={`px-4 py-2.5 flex items-center gap-2 ${h.is_active ? '' : 'opacity-50'}`}>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-800 truncate">{h.name}</p>
                  <p className="text-xs text-gray-400">{thDate(h.date)}{h.is_active ? '' : ' · ปิดใช้งาน'}</p>
                </div>
                <button disabled={busy} onClick={() => {
                  const name = window.prompt('ชื่อวันหยุด', h.name)
                  if (name && name.trim() && name !== h.name) post({ action: 'update', id: h.id, name }, 'แก้ชื่อแล้ว')
                }} className="min-h-11 px-2 text-xs text-gray-500 underline">แก้ชื่อ</button>
                <button disabled={busy} onClick={() => post({ action: 'update', id: h.id, is_active: !h.is_active }, h.is_active ? 'ปิดใช้งานแล้ว' : 'เปิดใช้งานแล้ว')}
                  className={`min-h-11 px-3 rounded-lg text-xs font-medium ${h.is_active ? 'text-gray-600 border border-gray-200' : 'text-brand-700 bg-brand-50'}`}>
                  {h.is_active ? 'ปิด' : 'เปิด'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-gray-400 px-1">ถ้าวันที่ผิด ให้ "ปิด" วันเดิมแล้วเพิ่มวันที่ถูก — ระบบไม่ลบวันหยุดเพื่อให้คิด OT ย้อนหลังได้ถูกต้อง</p>
      </div>
    </div>
  )
}
