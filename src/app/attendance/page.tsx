'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { todayISO, formatThaiTime } from '@/lib/date'
import { BottomNav } from '@/components/ui'
import { Icon } from '@/components/icons'

interface SiteLocation {
  id: string
  name: string
  latitude: number
  longitude: number
  radius_meters: number
  project?: { project_code: string; project_name: string }
}

interface AttendanceLog {
  id: string
  check_in: string
  check_out: string | null
  site_location: SiteLocation | null
  note: string | null
  selfie_url?: string | null
  is_manual?: boolean
  is_outside_geofence?: boolean
  manual_location?: string | null
  gps_missing?: boolean
  gps_missing_reason?: string | null
  check_out_gps_missing?: boolean
  check_out_gps_reason?: string | null
}

const NO_GPS_REASONS = ['GPS ไม่จับ / สัญญาณอ่อน', 'มือถือมีปัญหา', 'อุบัติเหตุ / เหตุฉุกเฉิน', 'ทำงานนอกไซต์ที่กำหนด', 'อื่นๆ']

function calcDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function formatTime(iso: string) {
  return formatThaiTime(iso)
}

function formatDistance(m: number) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} กม.` : `${Math.round(m)} ม.`
}

function calcDuration(checkIn: string, checkOut: string | null) {
  if (!checkOut) return null
  const diff = new Date(checkOut).getTime() - new Date(checkIn).getTime()
  const hours = Math.floor(diff / 3600000)
  const minutes = Math.floor((diff % 3600000) / 60000)
  return `${hours} ชม. ${minutes} นาที`
}

export default function AttendancePage() {
  const { data: session } = useSession()
  const router = useRouter()

  const [sites, setSites] = useState<SiteLocation[]>([])
  const [todayLogs, setTodayLogs] = useState<AttendanceLog[]>([])
  const [activeLog, setActiveLog] = useState<AttendanceLog | null>(null)
  const [myPosition, setMyPosition] = useState<{ lat: number; lng: number } | null>(null)
  const [locationError, setLocationError] = useState('')
  const [loading, setLoading] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [selectedSite, setSelectedSite] = useState<string>('')
  const [note, setNote] = useState('')
  const [actionError, setActionError] = useState('')
  const [selfie, setSelfie] = useState<File | null>(null)
  const [selfiePreview, setSelfiePreview] = useState<string>('')
  // บันทึกย้อนหลัง (กรอกเอง)
  const [manualMode, setManualMode] = useState(false)
  const [manualForm, setManualForm] = useState({ date: '', inTime: '', outTime: '', location: '', note: '' })
  const [manualError, setManualError] = useState('')
  const [manualDone, setManualDone] = useState('')
  // เช็คอิน/เอาท์โดยไม่ใช้ GPS — ต้องมีรูป + เหตุผล
  const [noGps, setNoGps] = useState<null | 'in' | 'out'>(null)
  const [ngReason, setNgReason] = useState('')
  const [ngDetail, setNgDetail] = useState('')
  const [ngSite, setNgSite] = useState('')
  const [ngLocation, setNgLocation] = useState('')
  const [ngPhoto, setNgPhoto] = useState<File | null>(null)
  const [ngPreview, setNgPreview] = useState('')
  const [ngError, setNgError] = useState('')
  // นาฬิกาใหญ่บนแถบเขียว (อัปเดตทุก 15 วินาที)
  const nowHM = () => new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })
  const [clock, setClock] = useState(nowHM)
  useEffect(() => {
    const t = setInterval(() => setClock(nowHM()), 15000)
    return () => clearInterval(t)
  }, [])

  const today = todayISO()

  useEffect(() => {
    if (session?.user?.employeeId) {
      fetchData()
      getLocation()
    }
  }, [session])

  async function fetchData() {
    setLoading(true)
    setActionError('')
    const startOfDay = `${today}T00:00:00+07:00`
    const endOfDay = `${today}T23:59:59+07:00`

    try {
      const [sitesRes, logsRes] = await Promise.all([
        supabase
          .from('site_locations')
          .select('*, project:projects(project_code, project_name)')
          .eq('is_active', true)
          .order('name'),
        supabase
          .from('attendance_logs')
          .select('*, site_location:site_locations(*, project:projects(project_code, project_name))')
          .eq('employee_id', session!.user.employeeId!)
          .gte('check_in', startOfDay)
          .lte('check_in', endOfDay)
          .order('check_in', { ascending: false }),
      ])

      if (sitesRes.error) throw sitesRes.error
      if (logsRes.error) throw logsRes.error

      setSites(sitesRes.data || [])

      const logs = (logsRes.data || []) as AttendanceLog[]
      setTodayLogs(logs)

      // หา log ที่ยังไม่ได้เช็คเอาท์
      const active = logs.find(l => !l.check_out) || null
      setActiveLog(active)
    } catch (e) {
      console.error('attendance fetchData error:', e)
      setActionError('โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setLoading(false)
    }
  }

  function getLocation() {
    if (!navigator.geolocation) {
      setLocationError('เบราว์เซอร์ไม่รองรับ GPS')
      return
    }
    navigator.geolocation.getCurrentPosition(
      pos => {
        setMyPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setLocationError('')
      },
      () => setLocationError('ไม่สามารถดึง GPS ได้ กรุณาอนุญาตการเข้าถึงตำแหน่ง'),
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  useEffect(() => {
    if (!myPosition || sites.length === 0) return
    let nearest: { site: SiteLocation; distance: number } | null = null
    for (const site of sites) {
      const dist = calcDistance(myPosition.lat, myPosition.lng, site.latitude, site.longitude)
      if (!nearest || dist < nearest.distance) nearest = { site, distance: dist }
    }
    if (nearest && nearest.distance <= nearest.site.radius_meters) {
      setSelectedSite(nearest.site.id)
    }
  }, [myPosition, sites])

  const selectedSiteObj = sites.find(s => s.id === selectedSite)
  const distanceToSelected = selectedSiteObj && myPosition
    ? calcDistance(myPosition.lat, myPosition.lng, selectedSiteObj.latitude, selectedSiteObj.longitude)
    : null
  const isInRange = distanceToSelected !== null && selectedSiteObj
    ? distanceToSelected <= selectedSiteObj.radius_meters
    : false

  function onSelfieChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setSelfie(file)
    if (selfiePreview) URL.revokeObjectURL(selfiePreview)
    setSelfiePreview(URL.createObjectURL(file))
  }

  // อัปโหลดรูป selfie ขึ้น Supabase Storage คืน public url (คืน null ถ้าพลาด)
  async function uploadSelfie(file: File, employeeId: string): Promise<string | null> {
    try {
      const ext = file.name.split('.').pop() || 'jpg'
      const path = `${employeeId}/${today}-${Date.now()}.${ext}`
      const { error } = await supabase.storage
        .from('attendance-selfies')
        .upload(path, file, { contentType: file.type, upsert: false })
      if (error) throw error
      const { data } = supabase.storage.from('attendance-selfies').getPublicUrl(path)
      return data.publicUrl
    } catch (e) {
      console.error('selfie upload error:', e)
      return null
    }
  }

  async function handleCheckIn() {
    if (!session?.user?.employeeId || !selectedSite || !myPosition || !isInRange) return
    setProcessing(true)
    setActionError('')
    try {
      // อัปโหลด selfie ก่อน (ถ้ามี) — ถ้าพลาดยังเช็คอินต่อได้
      let selfieUrl: string | null = null
      if (selfie) {
        selfieUrl = await uploadSelfie(selfie, session.user.employeeId)
        if (!selfieUrl) {
          setActionError('อัปโหลดรูปไม่สำเร็จ แต่ระบบจะบันทึกเช็คอินให้ (รูปไม่ถูกบันทึก)')
        }
      }

      const { error } = await supabase.from('attendance_logs').insert({
        employee_id: session.user.employeeId,
        site_location_id: selectedSite,
        check_in: new Date().toISOString(),
        check_in_lat: myPosition.lat,
        check_in_lng: myPosition.lng,
        note: note || null,
        selfie_url: selfieUrl,
      })
      if (error) throw error
      setNote('')
      setSelfie(null)
      if (selfiePreview) URL.revokeObjectURL(selfiePreview)
      setSelfiePreview('')
      await fetchData()
    } catch (e) {
      console.error('check-in error:', e)
      setActionError('เช็คอินไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')
    } finally {
      setProcessing(false)
    }
  }

  async function handleCheckOut() {
    if (!activeLog || !myPosition) return
    setProcessing(true)
    setActionError('')
    try {
      const { error } = await supabase
        .from('attendance_logs')
        .update({
          check_out: new Date().toISOString(),
          check_out_lat: myPosition.lat,
          check_out_lng: myPosition.lng,
        })
        .eq('id', activeLog.id)
      if (error) throw error
      await fetchData()
    } catch (e) {
      console.error('check-out error:', e)
      setActionError('เช็คเอาท์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง')
    } finally {
      setProcessing(false)
    }
  }

  function openNoGps(mode: 'in' | 'out') {
    setNoGps(mode); setNgReason(''); setNgDetail(''); setNgError(''); setNgLocation('')
    setNgSite(mode === 'in' ? selectedSite || '' : '')
    setNgPhoto(null); if (ngPreview) URL.revokeObjectURL(ngPreview); setNgPreview('')
  }

  async function submitNoGps() {
    if (!session?.user?.employeeId || !noGps) return
    setNgError('')
    if (!ngReason) return setNgError('กรุณาเลือกเหตุผลที่ GPS ไม่ทำงาน')
    if (ngReason === 'อื่นๆ' && !ngDetail.trim()) return setNgError('กรุณาระบุรายละเอียดเหตุผล')
    if (!ngPhoto) return setNgError('กรุณาถ่ายรูปยืนยัน')
    if (noGps === 'in' && !ngSite && !ngLocation.trim()) return setNgError('กรุณาเลือกไซต์งาน หรือพิมพ์สถานที่')
    const reason = [ngReason, ngDetail.trim()].filter(Boolean).join(' · ')

    setProcessing(true)
    try {
      // รูปเป็นหลักฐานแทน GPS — อัปโหลดไม่สำเร็จต้องหยุด
      const photoUrl = await uploadSelfie(ngPhoto, session.user.employeeId)
      if (!photoUrl) throw new Error('อัปโหลดรูปไม่สำเร็จ กรุณาลองใหม่')

      const siteName = sites.find(x => x.id === ngSite)?.name
      if (noGps === 'in') {
        const { error } = await supabase.from('attendance_logs').insert({
          employee_id: session.user.employeeId,
          site_location_id: ngSite || null,
          check_in: new Date().toISOString(),
          note: note || null,
          selfie_url: photoUrl,
          manual_location: ngSite ? null : ngLocation.trim(),
          gps_missing: true,
          gps_missing_reason: reason,
        })
        if (error) throw error
      } else {
        if (!activeLog) return
        const { error } = await supabase.from('attendance_logs').update({
          check_out: new Date().toISOString(),
          check_out_gps_missing: true,
          check_out_gps_reason: reason,
          check_out_selfie_url: photoUrl,
        }).eq('id', activeLog.id)
        if (error) throw error
      }

      // แจ้ง HR ทาง LINE ให้ตรวจสอบ
      fetch('/api/notify/manual-attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'no_gps',
          action: noGps === 'in' ? 'เช็คอิน' : 'เช็คเอาท์',
          name: session.user.employeeName || 'พนักงาน',
          date: today,
          inTime: new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }),
          location: noGps === 'in' ? (siteName || ngLocation.trim()) : (activeLog?.site_location?.name || activeLog?.manual_location || '-'),
          reason,
          photoUrl,
        }),
      }).catch(() => {})

      setNoGps(null)
      setNote('')
      await fetchData()
    } catch (e) {
      console.error('no-gps attendance error:', e)
      setNgError(e instanceof Error && e.message.includes('อัปโหลด') ? e.message : 'บันทึกไม่สำเร็จ — ถ้าเพิ่งอัปเดตระบบ ให้แจ้ง HR รัน SQL 0008')
    } finally {
      setProcessing(false)
    }
  }

  // บันทึกเวลาย้อนหลัง กรอกสถานที่เอง — flag ว่าเป็นการทำนอกพื้นที่ + แจ้งแอดมิน
  async function handleManualEntry() {
    if (!session?.user?.employeeId) return
    setManualError('')
    setManualDone('')
    if (!manualForm.date || !manualForm.inTime) {
      setManualError('กรุณากรอกวันที่และเวลาเข้างาน')
      return
    }
    if (!manualForm.location.trim()) {
      setManualError('กรุณากรอกสถานที่ทำงาน')
      return
    }
    if (manualForm.outTime && manualForm.outTime <= manualForm.inTime) {
      setManualError('เวลาออกงานต้องหลังเวลาเข้างาน')
      return
    }

    setProcessing(true)
    try {
      const checkIn = new Date(`${manualForm.date}T${manualForm.inTime}:00+07:00`).toISOString()
      const checkOut = manualForm.outTime
        ? new Date(`${manualForm.date}T${manualForm.outTime}:00+07:00`).toISOString()
        : null

      const { error } = await supabase.from('attendance_logs').insert({
        employee_id: session.user.employeeId,
        site_location_id: null,
        check_in: checkIn,
        check_out: checkOut,
        note: manualForm.note || null,
        is_manual: true,
        is_outside_geofence: true,
        manual_location: manualForm.location.trim(),
      })
      if (error) throw error

      // แจ้งแอดมินว่ามีการบันทึกย้อนหลังนอกพื้นที่
      fetch('/api/notify/manual-attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: session.user.employeeName || 'พนักงาน',
          date: manualForm.date,
          location: manualForm.location.trim(),
          inTime: manualForm.inTime,
          outTime: manualForm.outTime || null,
        }),
      }).catch(() => {})

      setManualDone('บันทึกย้อนหลังเรียบร้อย (ระบบแจ้งแอดมินและกำกับว่าทำนอกพื้นที่)')
      setManualForm({ date: '', inTime: '', outTime: '', location: '', note: '' })
      setManualMode(false)
      await fetchData()
    } catch (e) {
      console.error('manual attendance error:', e)
      setManualError('บันทึกย้อนหลังไม่สำเร็จ กรุณาลองใหม่')
    } finally {
      setProcessing(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-app-bg)]">
        <p className="text-gray-400">กำลังโหลด...</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--color-app-bg)]">
      {/* แถบเขียว + นาฬิกา (design B) */}
      <div className="bg-brand-700 text-white px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-16">
        <div className="max-w-lg mx-auto">
          <div className="flex items-center gap-1">
            <button onClick={() => router.push('/dashboard')} aria-label="ย้อนกลับ" className="tap-target rounded-xl text-white/90 hover:bg-white/10">
              <Icon name="chevronLeft" width={24} height={24} strokeWidth={2.2} />
            </button>
            <h1 className="font-bold text-[17px]">เช็คอิน / เอาท์</h1>
          </div>
          <div className="text-center mt-1">
            <p className="text-5xl font-extrabold tabular-nums tracking-tight">{clock}</p>
            <p className="text-sm text-emerald-100 mt-1">
              {new Date().toLocaleDateString('th-TH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Bangkok' })}
            </p>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 -mt-10 pb-28 space-y-4">

        {/* GPS Status */}
        <div className="bg-white rounded-2xl px-4 py-3 flex items-center gap-2 text-sm shadow-[0_10px_26px_rgba(4,120,87,.16),0_2px_6px_rgba(15,23,42,.06)]">
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${myPosition ? 'bg-emerald-500' : 'bg-red-500'}`} />
          <span className={`flex-1 font-medium ${myPosition ? 'text-emerald-700' : 'text-red-600'}`}>
            {myPosition ? 'GPS พร้อมใช้งาน' : locationError || 'กำลังดึง GPS...'}
          </span>
          {!myPosition && (
            <button onClick={getLocation} className="underline text-xs shrink-0 min-h-11 px-2 text-red-600">ลองใหม่</button>
          )}
        </div>

        {actionError && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3">
            <p className="text-red-600 text-sm">{actionError}</p>
          </div>
        )}

        {/* Active log - รออยู่ระหว่างเช็คอิน */}
        {activeLog && (
          <div className="bg-white rounded-3xl p-5 shadow-sm text-center">
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">กำลังทำงาน</span>
            <p className="text-sm text-gray-700 mt-3">{activeLog.site_location?.name || activeLog.manual_location || 'ไม่ระบุสถานที่'}</p>
            <p className="text-sm text-gray-500">เช็คอิน <b className="text-gray-900 tabular-nums">{formatTime(activeLog.check_in)}</b></p>
            {activeLog.note && <p className="text-xs text-gray-400 mt-1">{activeLog.note}</p>}
            <button
              onClick={handleCheckOut}
              disabled={processing || !myPosition}
              className="mx-auto mt-5 w-44 h-44 rounded-full bg-orange-500 text-white flex flex-col items-center justify-center gap-1 disabled:opacity-50 shadow-[0_0_0_12px_#ffedd5,0_0_0_24px_#fff7ed,0_14px_30px_rgba(249,115,22,.35)] active:scale-[0.98]"
            >
              <Icon name="logout" width={36} height={36} strokeWidth={2} />
              <span className="text-xl font-extrabold">{processing ? 'กำลังบันทึก' : 'เช็คเอาท์'}</span>
              <span className="text-xs text-orange-100">แตะเพื่อบันทึกเวลาออก</span>
            </button>
            <button onClick={() => openNoGps('out')} className="mt-8 min-h-11 px-3 text-sm text-gray-600 underline">
              GPS ไม่ทำงาน? เช็คเอาท์ด้วยรูปถ่ายแทน
            </button>
          </div>
        )}

        {/* ฟอร์มเช็คอินใหม่ (แสดงเสมอถ้าไม่มี active log) */}
        {!activeLog && (
          <div className="bg-white rounded-3xl p-4 shadow-sm space-y-3">
            <p className="font-semibold text-gray-800 text-sm">เลือกไซต์งาน</p>

            <div className="space-y-2">
              {sites.map(site => {
                const dist = myPosition
                  ? calcDistance(myPosition.lat, myPosition.lng, site.latitude, site.longitude)
                  : null
                const inRange = dist !== null && dist <= site.radius_meters
                return (
                  <button
                    key={site.id}
                    onClick={() => setSelectedSite(site.id)}
                    className={`w-full text-left p-3 rounded-xl border transition ${
                      selectedSite === site.id ? 'border-brand-600 bg-brand-50' : 'border-gray-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-gray-800 text-sm">{site.name}</p>
                        <p className="text-xs text-gray-400">รัศมี {site.radius_meters} ม.</p>
                      </div>
                      {dist !== null && (
                        <div className="text-right shrink-0 ml-2">
                          <p className={`text-sm font-semibold ${inRange ? 'text-green-600' : 'text-red-500'}`}>
                            {formatDistance(dist)}
                          </p>
                          <p className={`text-xs ${inRange ? 'text-green-500' : 'text-red-400'}`}>
                            {inRange ? 'อยู่ในรัศมี' : 'นอกรัศมี'}
                          </p>
                        </div>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>

            {/* selfie ตอนเช็คอิน */}
            <div>
              <p className="text-sm font-medium text-gray-700 mb-1">รูปเซลฟี่ตอนเช็คอิน (แนะนำ)</p>
              {selfiePreview ? (
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={selfiePreview} alt="selfie" className="w-full h-48 object-cover rounded-xl border border-gray-200" />
                  <label className="absolute bottom-2 right-2 bg-white/90 text-gray-700 text-xs px-3 py-2 rounded-lg border border-gray-200 cursor-pointer min-h-11 inline-flex items-center">
                    ถ่ายใหม่
                    <input type="file" accept="image/*" capture="user" onChange={onSelfieChange} className="hidden" />
                  </label>
                </div>
              ) : (
                <label className="w-full border-2 border-dashed border-gray-300 rounded-xl py-6 flex flex-col items-center justify-center text-gray-400 cursor-pointer min-h-24">
                  <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8.5A2 2 0 0 1 5 6.5h1.6l1-1.7a1 1 0 0 1 .9-.5h5a1 1 0 0 1 .9.5l1 1.7H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><circle cx="12" cy="13" r="3.4"/></svg>
                  <span className="text-sm mt-1">แตะเพื่อถ่ายรูป</span>
                  <input type="file" accept="image/*" capture="user" onChange={onSelfieChange} className="hidden" />
                </label>
              )}
            </div>

            <input
              type="text"
              value={note}
              onChange={e => setNote(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 min-h-11 text-sm text-gray-800"
              placeholder="หมายเหตุ (ถ้ามี)"
            />

            <div className="flex justify-center pt-4 pb-6">
              <button
                onClick={handleCheckIn}
                disabled={processing || !selectedSite || !myPosition || !isInRange}
                className="w-44 h-44 rounded-full bg-brand-600 text-white flex flex-col items-center justify-center gap-1 disabled:bg-gray-300 disabled:shadow-none shadow-[0_0_0_12px_#d1fae5,0_0_0_24px_#ecfdf5,0_14px_30px_rgba(5,150,105,.35)] active:scale-[0.98]"
              >
                <Icon name="mapPin" width={36} height={36} strokeWidth={2} />
                <span className="text-xl font-extrabold">{processing ? 'กำลังบันทึก' : 'เช็คอิน'}</span>
                <span className="text-xs text-emerald-50 px-4 text-center leading-tight">
                  {!myPosition ? 'รอ GPS...'
                    : !selectedSite ? 'เลือกไซต์งานก่อน'
                    : !isInRange ? 'อยู่นอกรัศมี'
                    : 'แตะเพื่อบันทึกเวลา'}
                </span>
              </button>
            </div>
            <button onClick={() => openNoGps('in')} className="w-full min-h-11 text-sm text-gray-600 underline">
              GPS ไม่ทำงาน / เกิดเหตุฉุกเฉิน? เช็คอินด้วยรูปถ่ายแทน
            </button>
          </div>
        )}

        {/* บันทึกย้อนหลัง / กรอกเอง */}
        {manualDone && (
          <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3">
            <p className="text-green-700 text-sm">{manualDone}</p>
          </div>
        )}
        {!manualMode ? (
          <button
            onClick={() => { setManualMode(true); setManualError(''); setManualDone(''); setManualForm(f => ({ ...f, date: today })) }}
            className="w-full bg-white border border-gray-200 rounded-xl py-3 min-h-11 text-sm text-gray-600 flex items-center justify-center gap-2"
          >
            🕐 ลืมเช็คอิน/เอาท์? บันทึกย้อนหลัง
          </button>
        ) : (
          <div className="bg-white rounded-xl p-4 border border-amber-200 space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-medium text-gray-800 text-sm">บันทึกย้อนหลัง (กรอกเอง)</p>
              <button onClick={() => setManualMode(false)} className="text-gray-400 text-sm min-h-11 px-2">ปิด</button>
            </div>
            <div className="bg-amber-50 rounded-lg px-3 py-2">
              <p className="text-xs text-amber-700">
                ใช้เมื่อออกไซต์ด่วนแล้วลืมเช็คอิน/เอาท์ ระบบจะกำกับว่าเป็นการบันทึกย้อนหลัง
                นอกพื้นที่ที่กำหนด และแจ้งแอดมินให้ตรวจสอบ
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">วันที่</label>
              <input
                type="date"
                value={manualForm.date}
                max={today}
                onChange={e => setManualForm(f => ({ ...f, date: e.target.value }))}
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">เวลาเข้า</label>
                <input
                  type="time"
                  value={manualForm.inTime}
                  onChange={e => setManualForm(f => ({ ...f, inTime: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">เวลาออก (ถ้ามี)</label>
                <input
                  type="time"
                  value={manualForm.outTime}
                  onChange={e => setManualForm(f => ({ ...f, outTime: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">สถานที่ทำงาน</label>
              <input
                type="text"
                value={manualForm.location}
                onChange={e => setManualForm(f => ({ ...f, location: e.target.value }))}
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-gray-800"
                placeholder="เช่น ไซต์หาดใหญ่, ออฟฟิศ, บ้านลูกค้า"
              />
            </div>

            <input
              type="text"
              value={manualForm.note}
              onChange={e => setManualForm(f => ({ ...f, note: e.target.value }))}
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 min-h-11 text-sm text-gray-800"
              placeholder="หมายเหตุ (ถ้ามี)"
            />

            {manualError && <p className="text-red-500 text-sm">{manualError}</p>}

            <button
              onClick={handleManualEntry}
              disabled={processing}
              className="w-full bg-amber-500 text-white rounded-xl py-3 min-h-11 font-semibold disabled:opacity-50"
            >
              {processing ? 'กำลังบันทึก...' : 'บันทึกย้อนหลัง'}
            </button>
          </div>
        )}

        {/* ประวัติวันนี้ */}
        {todayLogs.length > 0 && (
          <div>
            <p className="text-sm font-semibold text-gray-700 mb-2">
              บันทึกวันนี้ ({todayLogs.length} ครั้ง)
            </p>
            <div className="space-y-2">
              {todayLogs.map((log, idx) => (
                <div key={log.id} className={`bg-white rounded-xl p-3 border ${!log.check_out ? 'border-blue-200' : 'border-gray-100'}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-gray-800">
                        ครั้งที่ {todayLogs.length - idx} · {log.site_location?.name || log.manual_location || 'ไม่ระบุสถานที่'}
                      </p>
                      {(log.gps_missing || log.check_out_gps_missing) && (
                        <span className="inline-block text-[11px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full mt-0.5 mr-1">
                          ไม่ใช้ GPS{log.gps_missing && log.check_out_gps_missing ? ' (เข้า+ออก)' : log.gps_missing ? ' (ตอนเข้า)' : ' (ตอนออก)'} · {log.gps_missing_reason || log.check_out_gps_reason}
                        </span>
                      )}
                      {(log.is_manual || log.is_outside_geofence) && (
                        <span className="inline-block text-[11px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full mt-0.5">
                          ⚠️ บันทึกย้อนหลัง · นอกพื้นที่
                        </span>
                      )}
                      <div className="flex gap-4 mt-1 text-xs">
                        <span className="text-green-600">เข้า {formatTime(log.check_in)}</span>
                        {log.check_out
                          ? <span className="text-gray-500">ออก {formatTime(log.check_out)}</span>
                          : <span className="text-orange-500">ยังไม่เช็คเอาท์</span>}
                        {log.check_out && (
                          <span className="text-gray-400">{calcDuration(log.check_in, log.check_out)}</span>
                        )}
                      </div>
                      {log.note && <p className="text-xs text-gray-400 mt-0.5">{log.note}</p>}
                    </div>
                    {log.selfie_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={log.selfie_url} alt="selfie" className="w-12 h-12 rounded-lg object-cover border border-gray-100 ml-2 shrink-0" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {sites.length === 0 && (
          <div className="bg-yellow-50 rounded-xl p-4 text-center">
            <p className="text-yellow-700 text-sm">ยังไม่มีไซต์งาน กรุณาติดต่อ Admin</p>
          </div>
        )}
      </div>

      {noGps && (
        <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="บันทึกเวลาโดยไม่ใช้ GPS">
          <div className="bg-white w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 space-y-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold text-gray-900">{noGps === 'in' ? 'เช็คอิน' : 'เช็คเอาท์'}โดยไม่ใช้ GPS</p>
                <p className="text-xs text-gray-500 mt-0.5">ต้องถ่ายรูปยืนยันและใส่เหตุผล ระบบจะแจ้ง HR ให้ตรวจสอบ</p>
              </div>
              <button onClick={() => setNoGps(null)} className="min-h-11 px-2 text-sm text-gray-500">ปิด</button>
            </div>

            <fieldset>
              <legend className="text-sm font-semibold text-gray-800 mb-2">เหตุผลที่ GPS ไม่ทำงาน *</legend>
              <div className="flex flex-wrap gap-2">
                {NO_GPS_REASONS.map(r => (
                  <button key={r} type="button" aria-pressed={ngReason === r} onClick={() => setNgReason(r)}
                    className={`min-h-10 px-3 rounded-full text-sm border ${ngReason === r ? 'border-brand-600 bg-brand-50 text-brand-700 font-semibold' : 'border-gray-200 text-gray-700'}`}>{r}</button>
                ))}
              </div>
              <input value={ngDetail} onChange={e => setNgDetail(e.target.value)}
                placeholder={ngReason === 'อื่นๆ' ? 'ระบุเหตุผล (จำเป็น)' : 'รายละเอียดเพิ่มเติม (ถ้ามี)'}
                className="w-full mt-2 border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800" aria-label="รายละเอียดเหตุผล" />
            </fieldset>

            {noGps === 'in' && (
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-gray-800">ไซต์งาน
                  <select value={ngSite} onChange={e => setNgSite(e.target.value)} className="w-full mt-1 border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800 bg-white">
                    <option value="">— ไม่อยู่ในไซต์ที่กำหนด —</option>
                    {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
                  </select>
                </label>
                {!ngSite && (
                  <input value={ngLocation} onChange={e => setNgLocation(e.target.value)} placeholder="พิมพ์สถานที่ เช่น โรงพยาบาลหาดใหญ่"
                    className="w-full border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800" aria-label="สถานที่" />
                )}
              </div>
            )}

            <div>
              <p className="text-sm font-semibold text-gray-800 mb-1">รูปถ่ายยืนยัน *</p>
              {ngPreview ? (
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ngPreview} alt="รูปยืนยัน" className="w-full h-48 object-cover rounded-xl border border-gray-200" />
                  <label className="absolute bottom-2 right-2 bg-white/90 text-gray-700 text-xs px-3 rounded-lg border border-gray-200 cursor-pointer min-h-11 inline-flex items-center">
                    ถ่ายใหม่
                    <input type="file" accept="image/*" capture="user" className="hidden" onChange={e => {
                      const f = e.target.files?.[0]; if (!f) return
                      if (ngPreview) URL.revokeObjectURL(ngPreview); setNgPhoto(f); setNgPreview(URL.createObjectURL(f))
                    }} />
                  </label>
                </div>
              ) : (
                <label className="w-full border-2 border-dashed border-gray-300 rounded-xl py-6 flex flex-col items-center justify-center text-gray-500 cursor-pointer min-h-24 text-sm">
                  แตะเพื่อถ่ายรูป (เห็นหน้า + สถานที่)
                  <input type="file" accept="image/*" capture="user" className="hidden" onChange={e => {
                    const f = e.target.files?.[0]; if (!f) return
                    setNgPhoto(f); setNgPreview(URL.createObjectURL(f))
                  }} />
                </label>
              )}
            </div>

            {ngError && <p className="text-sm text-red-600">{ngError}</p>}
            <button onClick={submitNoGps} disabled={processing}
              className={`w-full min-h-12 rounded-2xl text-white font-semibold disabled:opacity-50 ${noGps === 'in' ? 'bg-brand-600' : 'bg-orange-500'}`}>
              {processing ? 'กำลังบันทึก...' : noGps === 'in' ? 'ยืนยันเช็คอิน' : 'ยืนยันเช็คเอาท์'}
            </button>
          </div>
        </div>
      )}

      <BottomNav />
    </div>
  )
}