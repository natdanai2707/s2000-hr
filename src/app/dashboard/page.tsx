'use client'

import { useEffect, useState } from 'react'
import { useSession, signOut } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { LeaveRequest } from '@/lib/types'
import { monthRange, eachDateInclusive } from '@/lib/date'
import { StatusChip, BottomNav, EmptyState } from '@/components/ui'
import { Icon } from '@/components/icons'
import type { IconName } from '@/components/icons'

interface DayData {
  hasWorkLog: boolean
  hasLeave: boolean
  leaveStatus: string | null
  isHoliday: boolean
  holidayName: string | null
}

export default function DashboardPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [myRequests, setMyRequests] = useState<LeaveRequest[]>([])
  const [pendingApprovals, setPendingApprovals] = useState<LeaveRequest[]>([])
  const [pendingOt, setPendingOt] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [dayData, setDayData] = useState<Record<string, DayData>>({})
  const [calLoading, setCalLoading] = useState(true)
  const [showForceLogout, setShowForceLogout] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [regFirst, setRegFirst] = useState('')
  const [regLast, setRegLast] = useState('')
  const [regSubmitting, setRegSubmitting] = useState(false)
  const [regDone, setRegDone] = useState(false)
  const [regError, setRegError] = useState('')
  const [todayLog, setTodayLog] = useState<{ check_in: string | null; check_out: string | null } | null>(null)
  const [leaveLeft, setLeaveLeft] = useState<{ sick: number; personal: number; vacation: number } | null>(null)

  const today = new Date()
  const [viewYear, setViewYear] = useState(today.getFullYear())
  const [viewMonth, setViewMonth] = useState(today.getMonth())
  const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`

  // Force logout timer ถ้าโหลดนานเกิน 6 วินาที
  useEffect(() => {
    const timer = setTimeout(() => setShowForceLogout(true), 6000)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login')
  }, [status, router])

  // ผู้จัดการ (login ด้วยอีเมล) ไม่ใช้หน้าพนักงาน — ส่งไปหน้าจัดการระบบ
  useEffect(() => {
    if (status === 'loading') return
    if (session?.user?.isManager && !session?.user?.employeeId) {
      router.replace('/admin')
    }
  }, [session, status, router])

  useEffect(() => {
    if (!session) return
    if (!session?.user?.employeeId) {
      setLoading(false)
      return
    }
    fetchData()
  }, [session])

  useEffect(() => {
    if (!session?.user?.employeeId) return
    fetchCalendarData()
  }, [session, viewYear, viewMonth])

  async function fetchData() {
    setLoading(true)
    setLoadError('')
    try {
      const { data: requests, error: reqErr } = await supabase
        .from('leave_requests')
        .select('*, leave_type:leave_types(*)')
        .eq('employee_id', session!.user.employeeId!)
        .order('created_at', { ascending: false })
        .limit(5)
      if (reqErr) throw reqErr
      setMyRequests(requests || [])

      // การ์ดวันนี้: เช็คอินล่าสุด + วันลาคงเหลือ (ไม่ให้ล้มทั้งหน้าถ้าพลาด)
      const empId = session!.user.employeeId!
      const tStart = `${todayStr}T00:00:00+07:00`
      const tEnd = `${todayStr}T23:59:59+07:00`
      const yr = todayStr.slice(0, 4)
      Promise.all([
        supabase.from('attendance_logs').select('check_in, check_out').eq('employee_id', empId)
          .gte('check_in', tStart).lte('check_in', tEnd).order('check_in', { ascending: false }).limit(1),
        supabase.from('employees').select('sick_leave_quota, personal_leave_quota, vacation_leave_quota').eq('id', empId).maybeSingle(),
        supabase.from('leave_requests').select('total_days, leave_type:leave_types(code)').eq('employee_id', empId)
          .eq('status', 'approved').gte('start_date', `${yr}-01-01`).lte('end_date', `${yr}-12-31`),
      ]).then(([att, emp, lv]) => {
        setTodayLog(att.data?.[0] || null)
        if (emp.data) {
          const u = { sick: 0, personal: 0, vacation: 0 }
          for (const l of (lv.data || []) as { total_days: number; leave_type: { code?: string } | null }[]) {
            const c = l.leave_type?.code
            if (c === 'SICK' || c === 'SICK_NODOC') u.sick += l.total_days
            if (c === 'PERSONAL') u.personal += l.total_days
            if (c === 'VACATION') u.vacation += l.total_days
          }
          setLeaveLeft({
            sick: (emp.data.sick_leave_quota || 0) - u.sick,
            personal: (emp.data.personal_leave_quota || 0) - u.personal,
            vacation: (emp.data.vacation_leave_quota || 0) - u.vacation,
          })
        }
      }).catch(e => console.error('today card error:', e))

      if (session?.user?.approverId) {
        const { data: chains, error: chErr } = await supabase
          .from('approval_chains')
          .select('employee_id, level')
          .eq('approver_id', session.user.approverId)
        if (chErr) throw chErr

        // map employee_id -> level ที่ผู้อนุมัติคนนี้ต้องอนุมัติ
        const levelByEmp = new Map<string, number>()
        for (const c of chains || []) levelByEmp.set(c.employee_id, c.level)
        const empIds = [...levelByEmp.keys()]

        if (empIds.length > 0) {
          // batch query เดียวแทน loop ทีละคน (แก้ปัญหา N+1)
          // ดึงทั้งคำขอลาและ OT ที่รออนุมัติพร้อมกัน
          const [leaveRes, otRes] = await Promise.all([
            supabase
              .from('leave_requests')
              .select('*, employee:employees(*), leave_type:leave_types(*)')
              .in('employee_id', empIds)
              .eq('status', 'pending'),
            supabase
              .from('ot_requests')
              .select('*, employee:employees(*)')
              .in('employee_id', empIds)
              .eq('status', 'pending'),
          ])
          if (leaveRes.error) throw leaveRes.error
          if (otRes.error) throw otRes.error

          // แสดงเฉพาะรายการที่ตรงกับ level ของผู้อนุมัติคนนี้
          setPendingApprovals(
            (leaveRes.data || []).filter(r => levelByEmp.get(r.employee_id) === r.current_approval_level)
          )
          setPendingOt(
            (otRes.data || []).filter(r => levelByEmp.get(r.employee_id) === r.current_approval_level)
          )
        } else {
          setPendingApprovals([])
          setPendingOt([])
        }
      }
    } catch (e) {
      console.error('fetchData error:', e)
      setLoadError('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setLoading(false)
    }
  }

  async function fetchCalendarData() {
    setCalLoading(true)
    const ym = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`
    const { start: startDate, end: endDate } = monthRange(ym)

    try {
      const [logsRes, leavesRes, holidaysRes] = await Promise.all([
        supabase.from('work_logs').select('log_date').eq('employee_id', session!.user.employeeId!).gte('log_date', startDate).lte('log_date', endDate),
        supabase.from('leave_requests').select('start_date, end_date, status').eq('employee_id', session!.user.employeeId!).gte('start_date', startDate).lte('end_date', endDate),
        supabase.from('holidays').select('date, name').gte('date', startDate).lte('date', endDate).eq('is_active', true),
      ])

      const data: Record<string, DayData> = {}

      for (const log of logsRes.data || []) {
        const d = log.log_date
        if (!data[d]) data[d] = emptyDay()
        data[d].hasWorkLog = true
      }

      for (const leave of leavesRes.data || []) {
        for (const dateStr of eachDateInclusive(leave.start_date, leave.end_date)) {
          if (!data[dateStr]) data[dateStr] = emptyDay()
          data[dateStr].hasLeave = true
          data[dateStr].leaveStatus = leave.status
        }
      }

      for (const h of holidaysRes.data || []) {
        if (!data[h.date]) data[h.date] = emptyDay()
        data[h.date].isHoliday = true
        data[h.date].holidayName = h.name
      }

      setDayData(data)
    } catch (e) {
      console.error('fetchCalendarData error:', e)
    } finally {
      setCalLoading(false)
    }
  }

  function emptyDay(): DayData {
    return { hasWorkLog: false, hasLeave: false, leaveStatus: null, isHoliday: false, holidayName: null }
  }

  function prevMonth() {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11) }
    else setViewMonth(m => m - 1)
  }

  function nextMonth() {
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0) }
    else setViewMonth(m => m + 1)
  }

  function getDots(dateStr: string) {
    const d = dayData[dateStr]
    if (!d) return []
    const dots = []
    if (d.isHoliday) dots.push('bg-purple-400')
    if (d.hasLeave) {
      if (d.leaveStatus === 'approved') dots.push('bg-red-500')
      else if (d.leaveStatus === 'pending') dots.push('bg-yellow-400')
    }
    if (d.hasWorkLog) dots.push('bg-green-500')
    return dots
  }

  const thaiMonths = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม']
  const thaiDays = ['อา','จ','อ','พ','พฤ','ศ','ส']

  const firstDay = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]
  while (cells.length % 7 !== 0) cells.push(null)

  if (status === 'loading' || loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 gap-4">
        <p className="text-gray-500">กำลังโหลด...</p>
        {showForceLogout && (
          <div className="text-center">
            <p className="text-xs text-gray-400 mb-2">ใช้เวลานานเกินไป</p>
            <button
              onClick={() => signOut({ callbackUrl: '/login' })}
              className="text-sm text-red-500 border border-red-300 px-4 py-2 rounded-lg"
            >
              ออกจากระบบ
            </button>
          </div>
        )}
      </div>
    )
  }

  if (!session?.user?.employeeId) {
    // ผู้จัดการถูกส่งไป /admin โดย effect ด้านบน — แสดงจอรอระหว่างเปลี่ยนหน้า
    if (session?.user?.isManager) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <p className="text-gray-400">กำลังเข้าสู่หน้าจัดการระบบ...</p>
        </div>
      )
    }
    const submitRegistration = async () => {
      if (!regFirst.trim() || !regLast.trim()) {
        setRegError('กรุณากรอกชื่อจริงและนามสกุล')
        return
      }
      setRegSubmitting(true)
      setRegError('')
      try {
        const res = await fetch('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ firstName: regFirst.trim(), lastName: regLast.trim() }),
        })
        if (!res.ok) {
          const j = await res.json().catch(() => ({}))
          throw new Error(j?.error || 'ส่งข้อมูลไม่สำเร็จ')
        }
        setRegDone(true)
      } catch (e: any) {
        console.error('register error:', e)
        setRegError(e?.message || 'ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่')
      } finally {
        setRegSubmitting(false)
      }
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-gray-100 p-6">
          {regDone ? (
            <div className="text-center">
              <div className="text-4xl mb-3">✅</div>
              <p className="text-gray-800 font-semibold mb-1">ส่งข้อมูลเรียบร้อยแล้ว</p>
              <p className="text-sm text-gray-500 mb-4">
                ระบบบันทึกชื่อและบัญชี LINE ของคุณแล้ว<br />
                รอ HR ยืนยันและเพิ่มคุณเข้าระบบ จากนั้นเข้าสู่ระบบใหม่อีกครั้ง
              </p>
              <button onClick={() => signOut({ callbackUrl: '/login' })} className="text-xs text-gray-400 underline min-h-11">
                ออกจากระบบ
              </button>
            </div>
          ) : (
            <>
              <div className="text-center mb-4">
                <div className="text-4xl mb-2">👋</div>
                <p className="text-gray-800 font-semibold">ยินดีต้อนรับสู่ S-2000 HR</p>
                <p className="text-sm text-gray-500 mt-1">
                  บัญชี LINE ของคุณยังไม่ได้ลงทะเบียน<br />กรอกชื่อ-นามสกุลเพื่อส่งข้อมูลเข้าระบบ
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">ชื่อจริง</label>
                  <input
                    type="text"
                    value={regFirst}
                    onChange={e => { setRegFirst(e.target.value); setRegError('') }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800"
                    placeholder="เช่น สมชาย"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">นามสกุล</label>
                  <input
                    type="text"
                    value={regLast}
                    onChange={e => { setRegLast(e.target.value); setRegError('') }}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800"
                    placeholder="เช่น ใจดี"
                  />
                </div>

                {regError && <p className="text-red-500 text-sm">{regError}</p>}

                <button
                  onClick={submitRegistration}
                  disabled={regSubmitting}
                  className="w-full bg-brand-600 text-white rounded-xl py-3 min-h-11 font-medium disabled:opacity-50"
                >
                  {regSubmitting ? 'กำลังส่ง...' : 'ส่งข้อมูลเข้าระบบ'}
                </button>

                <button
                  onClick={() => signOut({ callbackUrl: '/login' })}
                  className="w-full text-xs text-gray-400 underline min-h-11"
                >
                  ออกจากระบบ
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    )
  }

  const fmtTime = (iso: string | null) =>
    iso ? new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : '--:--'
  const todayLabel = today.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' })
  const checkState = !todayLog ? 'none' : todayLog.check_out ? 'done' : 'in'
  const pendingCount = pendingApprovals.length + pendingOt.length
  const myPending = myRequests.filter(r => r.status === 'pending').length

  const services: { icon: IconName; label: string; href: string; tint: string; badge?: number }[] = [
    { icon: 'clipboard', label: 'ยื่นลา', href: '/leave/new', tint: 'bg-emerald-50 text-emerald-700' },
    { icon: 'briefcase', label: 'บันทึกงาน', href: '/worklog/new', tint: 'bg-blue-50 text-blue-700' },
    { icon: 'clock', label: 'ขอ OT', href: '/ot/new', tint: 'bg-amber-50 text-amber-700' },
    { icon: 'receipt', label: 'สลิป', href: '/payslip', tint: 'bg-violet-50 text-violet-700' },
    { icon: 'fileText', label: 'ประวัติ', href: '/requests', tint: 'bg-slate-100 text-slate-700', badge: myPending || undefined },
    ...(session.user.approverId || session.user.isAdmin
      ? ([
          { icon: 'users', label: 'ทีมวันนี้', href: '/team', tint: 'bg-sky-50 text-sky-700' },
          { icon: 'checkCircle', label: 'อนุมัติงาน', href: session.user.isAdmin ? '/admin/approvals' : '/worklog/approve', tint: 'bg-teal-50 text-teal-700', badge: pendingCount || undefined },
        ] as { icon: IconName; label: string; href: string; tint: string; badge?: number }[])
      : [{ icon: 'calendar', label: 'ปฏิทิน', href: '/calendar', tint: 'bg-rose-50 text-rose-700' } as { icon: IconName; label: string; href: string; tint: string }]),
    ...(session.user.isAdmin
      ? [{ icon: 'settings', label: 'จัดการระบบ', href: '/admin', tint: 'bg-gray-100 text-gray-700' } as { icon: IconName; label: string; href: string; tint: string }]
      : [{ icon: 'mapPin', label: 'เช็คอิน', href: '/attendance', tint: 'bg-orange-50 text-orange-700' } as { icon: IconName; label: string; href: string; tint: string }]),
  ]

  return (
    <div className="min-h-screen bg-[var(--color-app-bg)]">
      {/* แถบเขียว */}
      <div className="bg-brand-700 text-white px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-20">
        <div className="max-w-lg mx-auto flex items-center gap-3">
          <div className="w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center font-bold text-lg shrink-0">
            {(session.user.employeeName || 'S').trim().charAt(0)}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-emerald-100">สวัสดี</p>
            <p className="font-bold truncate leading-tight">{session.user.employeeName}</p>
          </div>
          <button
            onClick={() => signOut({ callbackUrl: '/login' })}
            aria-label="ออกจากระบบ"
            className="tap-target rounded-xl text-white/90 hover:bg-white/10"
          >
            <Icon name="logout" width={21} height={21} />
          </button>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 pb-28 -mt-16 space-y-4">
        {/* การ์ดวันนี้ (ลอยทับแถบเขียว) */}
        <section aria-label="วันนี้" className="bg-white rounded-3xl p-4 shadow-[0_10px_26px_rgba(4,120,87,.16),0_2px_6px_rgba(15,23,42,.06)]">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">วันนี้ · {todayLabel}</p>
            <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
              checkState === 'none' ? 'bg-amber-100 text-amber-800' : checkState === 'in' ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'
            }`}>
              {checkState === 'none' ? 'ยังไม่เช็คอิน' : checkState === 'in' ? 'กำลังทำงาน' : 'เช็คเอาท์แล้ว'}
            </span>
          </div>
          <div className="flex items-end gap-3 mt-2">
            <div className="flex-1">
              <p className="text-xs text-gray-400">เข้า – ออก</p>
              <p className="text-3xl font-extrabold tabular-nums text-gray-900 leading-tight">
                {fmtTime(todayLog?.check_in || null)}<span className="text-gray-300 font-bold"> – </span>{fmtTime(todayLog?.check_out || null)}
              </p>
            </div>
            <button
              onClick={() => router.push('/attendance')}
              className="min-h-12 px-5 rounded-2xl bg-brand-600 text-white font-semibold text-sm flex items-center gap-2 shadow-[0_8px_18px_rgba(5,150,105,.3)] active:scale-[0.98]"
            >
              <Icon name="mapPin" width={19} height={19} strokeWidth={2.1} />
              {checkState === 'in' ? 'เช็คเอาท์' : 'เช็คอิน'}
            </button>
          </div>
          {leaveLeft && (
            <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-gray-100">
              {[
                { label: 'ลาป่วยเหลือ', v: leaveLeft.sick },
                { label: 'ลากิจเหลือ', v: leaveLeft.personal },
                { label: 'พักร้อนเหลือ', v: leaveLeft.vacation },
              ].map(x => (
                <div key={x.label} className="text-center">
                  <p className={`text-xl font-extrabold tabular-nums ${x.v <= 1 ? 'text-amber-600' : 'text-gray-900'}`}>{x.v}</p>
                  <p className="text-[11px] text-gray-500">{x.label}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {loadError && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center justify-between">
            <p className="text-red-600 text-sm">{loadError}</p>
            <button onClick={() => fetchData()} className="text-red-600 text-sm underline shrink-0 ml-2 min-h-11">ลองใหม่</button>
          </div>
        )}

        {/* รออนุมัติจากคุณ */}
        {pendingCount > 0 && (
          <button
            onClick={() => router.push(session.user.isAdmin ? '/admin/approvals' : pendingApprovals[0] ? `/approve/${pendingApprovals[0].id}` : `/ot/${pendingOt[0].id}`)}
            className="w-full bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center gap-3 text-left min-h-14"
          >
            <span className="w-9 h-9 rounded-full bg-amber-400 text-white font-bold flex items-center justify-center">{pendingCount}</span>
            <span className="flex-1 text-sm text-amber-900 font-medium">
              คำขอรออนุมัติจากคุณ
              <span className="block text-xs font-normal text-amber-700">
                {pendingApprovals.length > 0 && `ลา ${pendingApprovals.length}`}{pendingApprovals.length > 0 && pendingOt.length > 0 && ' · '}{pendingOt.length > 0 && `OT ${pendingOt.length}`}
              </span>
            </span>
            <Icon name="chevronRight" width={20} height={20} className="text-amber-700" />
          </button>
        )}

        {/* บริการ */}
        <section aria-label="บริการ" className="bg-white rounded-3xl p-3 shadow-sm">
          <div className="grid grid-cols-4 gap-y-2">
            {services.slice(0, 8).map(a => (
              <button key={a.href + a.label} onClick={() => router.push(a.href)} className="flex flex-col items-center gap-1.5 py-2 rounded-2xl active:bg-gray-50 min-h-11">
                <span className={`relative w-12 h-12 rounded-2xl flex items-center justify-center ${a.tint}`}>
                  <Icon name={a.icon} width={23} height={23} />
                  {a.badge ? (
                    <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center">{a.badge}</span>
                  ) : null}
                </span>
                <span className="text-xs text-gray-700 font-medium">{a.label}</span>
              </button>
            ))}
          </div>
        </section>

        {/* ปฏิทินย่อ */}
        <section aria-label="ปฏิทิน" className="bg-white rounded-3xl p-3 shadow-sm">
          <div className="flex items-center justify-between px-1">
            <button onClick={prevMonth} aria-label="เดือนก่อน" className="tap-target rounded-xl hover:bg-gray-100 text-gray-500"><Icon name="chevronLeft" width={20} height={20} /></button>
            <span className="font-semibold text-gray-800 text-sm">{thaiMonths[viewMonth]} {viewYear + 543}</span>
            <button onClick={nextMonth} aria-label="เดือนถัดไป" className="tap-target rounded-xl hover:bg-gray-100 text-gray-500"><Icon name="chevronRight" width={20} height={20} /></button>
          </div>
          <div className="grid grid-cols-7">
            {thaiDays.map((d, i) => (
              <div key={d} className={`text-center text-[11px] font-semibold py-1 ${i === 0 ? 'text-red-500' : 'text-gray-400'}`}>{d}</div>
            ))}
          </div>
          {calLoading ? (
            <div className="h-40 flex items-center justify-center"><p className="text-gray-300 text-sm">กำลังโหลด...</p></div>
          ) : (
            <div className="grid grid-cols-7">
              {cells.map((day, idx) => {
                if (!day) return <div key={idx} />
                const dateStr = `${viewYear}-${String(viewMonth+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`
                const isToday = dateStr === todayStr
                const isSunday = idx % 7 === 0
                const isHoliday = dayData[dateStr]?.isHoliday
                const dots = getDots(dateStr)
                return (
                  <button
                    key={idx}
                    onClick={() => router.push(`/calendar/${dateStr}`)}
                    aria-label={`${day} ${thaiMonths[viewMonth]}${isHoliday ? ` วันหยุด ${dayData[dateStr]?.holidayName || ''}` : ''}`}
                    className="flex flex-col items-center justify-center h-11"
                  >
                    <span className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm font-medium ${
                      isToday ? 'bg-brand-700 text-white font-bold' : isHoliday ? 'bg-purple-50 text-purple-700' : isSunday ? 'text-red-500' : 'text-gray-700'
                    }`}>{day}</span>
                    <span className="flex gap-0.5 h-1.5 -mt-0.5">
                      {dots.slice(0, 3).map((color, i) => <span key={i} className={`w-1.5 h-1.5 rounded-full ${color}`} />)}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1 px-1">
            {[
              { color: 'bg-green-500', label: 'บันทึกงาน' },
              { color: 'bg-red-500', label: 'ลา' },
              { color: 'bg-yellow-400', label: 'รออนุมัติ' },
              { color: 'bg-purple-400', label: 'วันหยุด' },
            ].map(item => (
              <div key={item.label} className="flex items-center gap-1">
                <div className={`w-2 h-2 rounded-full ${item.color}`} />
                <span className="text-[11px] text-gray-400">{item.label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* คำขอล่าสุด */}
        <section aria-label="คำขอลาล่าสุด">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-sm font-semibold text-gray-700 px-1">คำขอลาล่าสุด</h2>
            <button onClick={() => router.push('/requests')} className="text-xs text-brand-700 font-medium min-h-11 px-2">ดูทั้งหมด</button>
          </div>
          {myRequests.length === 0 ? (
            <EmptyState icon="📋" title="ยังไม่มีคำขอลา" hint="กด “ยื่นลา” ด้านบนเพื่อยื่นลา มาสาย หรือขาดงาน" />
          ) : (
            <div className="space-y-2">
              {myRequests.slice(0, 3).map((req) => (
                <button key={req.id} onClick={() => router.push(`/leave/${req.id}`)} className="w-full bg-white rounded-2xl px-4 py-3 flex items-center gap-3 text-left shadow-sm min-h-14">
                  <span className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0"><Icon name="clipboard" width={20} height={20} /></span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-gray-800 text-sm truncate">{(req as any).leave_type?.name} · {req.total_days} วัน</span>
                    <span className="block text-xs text-gray-500 truncate">{req.start_date}{req.end_date !== req.start_date ? ` ถึง ${req.end_date}` : ''}</span>
                  </span>
                  <StatusChip status={req.status} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <BottomNav />
    </div>
  )
}
