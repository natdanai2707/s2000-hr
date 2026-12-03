'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { PageHeader, EmptyState } from '@/components/ui'
import { SlipCard } from '@/components/SlipCard'
import { currentMonthISO } from '@/lib/date'
import type { PayLine } from '@/lib/payrollEngine'

interface Slip { label: string; status: string; run: { pay_date?: string }; line: PayLine | null }

export default function PayslipPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [month, setMonth] = useState(currentMonthISO())
  const [slips, setSlips] = useState<Slip[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (status === 'unauthenticated') { router.replace('/login'); return }
    if (session?.user?.employeeId) fetchSlips()
    else if (status === 'authenticated') setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, month, status])

  async function fetchSlips() {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/payslip?month=${month}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setSlips(json.slips || [])
    } catch (e) {
      console.error('payslip error:', e)
      setError('โหลดสลิปไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setLoading(false)
    }
  }

  if (status === 'loading') {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }

  const shown = slips.filter(s => s.line && (s.line.grossBeforeDeduct > 0 || s.status !== 'estimate'))

  return (
    <div className="min-h-screen bg-gray-50">
      <PageHeader title="สลิปเงินเดือน" subtitle="ดูย้อนหลังได้ทุกเดือน" onBack={() => router.push('/dashboard')} />

      <div className="max-w-lg mx-auto px-4 py-4 space-y-4">
        <div>
          <label htmlFor="slip-month" className="block text-xs text-gray-500 mb-1">เลือกเดือน</label>
          <input
            id="slip-month"
            type="month"
            value={month}
            onChange={e => setMonth(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-2 min-h-11 text-sm text-gray-800 bg-white"
          />
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-red-600 text-sm">{error}</p>
            <button onClick={fetchSlips} className="text-red-600 text-sm underline">ลองใหม่</button>
          </div>
        )}

        {loading ? (
          <p className="text-center text-gray-400 py-8">กำลังโหลด...</p>
        ) : shown.length > 0 ? (
          shown.map((s, i) => <SlipCard key={i} line={s.line!} title={s.label} status={s.status} payDate={s.run.pay_date} />)
        ) : (
          <EmptyState icon="🧾" title="ยังไม่มีข้อมูลเดือนนี้" hint="สลิปคำนวณจากบันทึกงานและการลาที่อนุมัติแล้ว" />
        )}
      </div>
    </div>
  )
}
