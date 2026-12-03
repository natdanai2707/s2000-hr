'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { BottomNav, EmptyState } from '@/components/ui'
import { Icon } from '@/components/icons'
import { SlipCard } from '@/components/SlipCard'
import { currentMonthISO } from '@/lib/date'
import type { PayLine } from '@/lib/payrollEngine'

function shiftMonth(ym: string, d: number): string {
  const [y, m] = ym.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + d, 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`
}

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

  const monthLabel = new Date(month + '-15T12:00:00Z').toLocaleDateString('th-TH', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  const shown = slips.filter(s => s.line && (s.line.grossBeforeDeduct > 0 || s.status !== 'estimate'))

  return (
    <div className="min-h-screen bg-[var(--color-app-bg)]">
      {/* แถบเขียว + เลื่อนเดือน */}
      <div className="bg-brand-700 text-white px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-14">
        <div className="max-w-lg mx-auto flex items-center gap-1">
          <button onClick={() => router.push('/dashboard')} aria-label="ย้อนกลับ" className="tap-target rounded-xl text-white/90 hover:bg-white/10">
            <Icon name="chevronLeft" width={24} height={24} strokeWidth={2.2} />
          </button>
          <h1 className="flex-1 font-bold text-[17px]">สลิปเงินเดือน</h1>
          <div className="flex items-center bg-white text-brand-700 rounded-full mr-1">
            <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="เดือนก่อน" className="tap-target">
              <Icon name="chevronLeft" width={18} height={18} strokeWidth={2.4} />
            </button>
            <label className="relative text-sm font-bold whitespace-nowrap">
              {monthLabel}
              <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} aria-label="เลือกเดือน"
                className="absolute inset-0 opacity-0 cursor-pointer" />
            </label>
            <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="เดือนถัดไป" className="tap-target">
              <Icon name="chevronRight" width={18} height={18} strokeWidth={2.4} />
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 -mt-10 pb-28 space-y-4 [&>div:first-of-type]:shadow-[0_10px_26px_rgba(4,120,87,.16),0_2px_6px_rgba(15,23,42,.06)]">

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-red-600 text-sm">{error}</p>
            <button onClick={fetchSlips} className="text-red-600 text-sm underline">ลองใหม่</button>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-3xl py-10 text-center text-gray-400">กำลังโหลด...</div>
        ) : shown.length > 0 ? (
          shown.map((s, i) => <SlipCard key={i} line={s.line!} title={s.label} status={s.status} payDate={s.run.pay_date} />)
        ) : (
          <EmptyState icon="🧾" title="ยังไม่มีข้อมูลเดือนนี้" hint="สลิปคำนวณจากบันทึกงานและการลาที่อนุมัติแล้ว" />
        )}
      </div>
      <BottomNav />
    </div>
  )
}
