'use client'

import { useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { PageHeader, Button } from '@/components/ui'
import { SlipCard } from '@/components/SlipCard'
import { formatBaht } from '@/lib/payroll'
import {
  runLabel, categoryLabel, INCOME_CATEGORIES, DEDUCTION_CATEGORIES,
  PayrollRun, PayLine, AdjKind,
} from '@/lib/payrollEngine'

interface AuditRow { id: number; action: string; actor: string; created_at: string; detail: Record<string, unknown> | null }

const inputCls = 'w-full border border-gray-300 rounded-xl px-3 min-h-11 text-sm text-gray-800 bg-white'
const thDate = (s: string) => new Date(s + 'T12:00:00Z').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })
const AUDIT_TEXT: Record<string, string> = {
  create: 'สร้างรอบ', update: 'แก้ช่วงวันที่', lock: 'ปิดรอบ', unlock: 'เปิดรอบแก้ไข', paid: 'ยืนยันโอนแล้ว',
  export_bank: 'ออกไฟล์ธนาคาร', export_table: 'ออกตารางจ่าย',
}

export default function PayrollRunPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const params = useParams()
  const id = String(params.id)

  const [run, setRun] = useState<PayrollRun | null>(null)
  const [lines, setLines] = useState<PayLine[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [official, setOfficial] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [showAdj, setShowAdj] = useState(false)
  const [editDates, setEditDates] = useState(false)
  const [dates, setDates] = useState<Record<string, string>>({})
  const [audit, setAudit] = useState<AuditRow[]>([])

  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) { router.replace('/dashboard'); return }
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, id])

  async function load() {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/payroll?id=${id}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setRun(json.run)
      setLines(json.lines || [])
      setWarnings(json.warnings || [])
      setOfficial(json.official)
      setDates({ wage_start: json.run.wage_start, wage_end: json.run.wage_end, extras_start: json.run.extras_start, extras_end: json.run.extras_end, pay_date: json.run.pay_date })
      const { data: a } = await supabase.from('audit_log').select('id, action, actor, created_at, detail')
        .eq('entity', 'payroll_run').eq('entity_id', id).order('created_at', { ascending: false }).limit(20)
      setAudit((a || []) as AuditRow[])
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'โหลดไม่สำเร็จ')
    } finally {
      setLoading(false)
    }
  }

  async function post(payload: Record<string, unknown>, okMsg: string) {
    setBusy(true)
    setError('')
    setMsg('')
    try {
      const res = await fetch('/api/payroll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error)
      setMsg(okMsg)
      await load()
      return true
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'บันทึกไม่สำเร็จ')
      return false
    } finally {
      setBusy(false)
    }
  }

  const totals = useMemo(() => ({
    gross: lines.reduce((s, l) => s + l.grossBeforeDeduct + l.depositRefund, 0),
    deduct: lines.reduce((s, l) => s + l.deductionsTotal, 0),
    bank: lines.reduce((s, l) => s + l.bankAmount, 0),
  }), [lines])

  if (status === 'loading' || !session?.user?.isAdmin || (loading && !run)) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-gray-400">กำลังโหลด...</p></div>
  }
  if (!run) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50"><p className="text-red-600 text-sm px-6 text-center">{error || 'ไม่พบรอบ'}</p></div>
  }

  const draft = run.status === 'draft'
  const filtered = lines.filter(l => !query || l.name.includes(query) || l.code.toLowerCase().includes(query.toLowerCase()))

  async function lock() {
    if (!window.confirm(`ปิดรอบ ${runLabel(run!)}?\n\nยอดโอนรวม ${totals.bank.toLocaleString()} บาท (${lines.length} คน)\nหลังปิดรอบ ยอดจะถูกบันทึกเป็นสลิปทางการ และแก้ไขไม่ได้จนกว่าจะเปิดรอบ`)) return
    await post({ action: 'lock', id }, 'ปิดรอบแล้ว — ออกไฟล์ธนาคารได้')
  }
  async function unlock() {
    const reason = window.prompt('เหตุผลที่เปิดรอบแก้ไข (บันทึกไว้ในประวัติ)')
    if (!reason) return
    await post({ action: 'unlock', id, reason }, 'เปิดรอบแล้ว — แก้ไขแล้วกดปิดรอบใหม่')
  }
  async function paid() {
    if (!window.confirm('ยืนยันว่าโอนเงินรอบนี้เรียบร้อยแล้ว?\nหลังยืนยันจะเปิดรอบแก้ไม่ได้ (ถ้ามีตกหล่นให้ใส่รายการปรับปรุงรอบถัดไป)')) return
    await post({ action: 'paid', id }, 'บันทึกการโอนแล้ว')
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-10">
      <PageHeader title={runLabel(run)} subtitle={draft ? 'ร่าง · ตัวเลขคำนวณสดจากข้อมูลล่าสุด' : run.status === 'paid' ? 'โอนแล้ว · ยอดทางการ' : `ปิดรอบแล้ว (ครั้งที่ ${run.lock_version}) · ยอดทางการ`}
        onBack={() => router.push('/admin/payroll')} />

      <div className="max-w-2xl mx-auto px-4 py-4 space-y-4">
        {/* ช่วงวันที่ */}
        <div className="bg-white rounded-2xl border border-gray-100 p-4">
          {!editDates ? (
            <div className="flex items-start gap-3">
              <div className="flex-1 text-sm text-gray-700 space-y-0.5">
                <p>ค่าแรง/ลา/สาย: <b>{thDate(run.wage_start)} – {thDate(run.wage_end)}</b></p>
                <p>OT/เบี้ยเลี้ยง/ค่าน้ำ: <b>{thDate(run.extras_start)} – {thDate(run.extras_end)}</b></p>
                <p>วันจ่าย: <b>{thDate(run.pay_date)}</b></p>
              </div>
              {draft && <button onClick={() => setEditDates(true)} className="min-h-11 px-3 text-sm text-brand-700">แก้ไข</button>}
            </div>
          ) : (
            <div className="space-y-2">
              {[['wage_start', 'ค่าแรง เริ่ม'], ['wage_end', 'ค่าแรง ถึง'], ['extras_start', 'OT/เบี้ยเลี้ยง เริ่ม'], ['extras_end', 'OT/เบี้ยเลี้ยง ถึง'], ['pay_date', 'วันจ่าย']].map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-sm text-gray-600">
                  <span className="w-36 shrink-0">{label}</span>
                  <input type="date" value={dates[k] || ''} onChange={e => setDates({ ...dates, [k]: e.target.value })} className={inputCls} />
                </label>
              ))}
              <div className="flex gap-2">
                <Button className="flex-1" disabled={busy} onClick={async () => { if (await post({ action: 'update', id, fields: dates }, 'บันทึกช่วงวันที่แล้ว')) setEditDates(false) }}>บันทึก</Button>
                <Button variant="secondary" className="flex-1" onClick={() => setEditDates(false)}>ยกเลิก</Button>
              </div>
            </div>
          )}
        </div>

        {/* สรุปยอด */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-white rounded-2xl border border-gray-100 p-3"><p className="text-xs text-gray-500">รายได้รวม</p><p className="font-semibold tabular-nums text-sm">{formatBaht(totals.gross)}</p></div>
          <div className="bg-white rounded-2xl border border-gray-100 p-3"><p className="text-xs text-gray-500">รายการหัก</p><p className="font-semibold tabular-nums text-sm text-red-600">{formatBaht(totals.deduct)}</p></div>
          <div className="bg-brand-700 text-white rounded-2xl p-3"><p className="text-xs opacity-80">ยอดโอน {lines.length} คน</p><p className="font-bold tabular-nums">{totals.bank.toLocaleString('th-TH')}</p></div>
        </div>

        {warnings.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 space-y-1">
            {warnings.map((w, i) => <p key={i} className="text-sm text-amber-800">• {w}</p>)}
            <button onClick={() => router.push('/admin/approvals')} className="text-sm text-amber-900 underline min-h-9">ไปหน้าอนุมัติ</button>
          </div>
        )}
        {error && <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600">{error}</div>}
        {msg && <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-sm text-emerald-700">{msg}</div>}

        {/* ปุ่มหลัก */}
        <div className="grid grid-cols-2 gap-2">
          {draft && <Button variant="secondary" onClick={() => setShowAdj(true)}>+ รายการปรับปรุง</Button>}
          <a href={`/api/payroll/export?id=${id}&format=table`} className="inline-flex items-center justify-center rounded-xl min-h-11 text-sm font-medium border border-gray-300 bg-white text-gray-700">
            ตารางจ่าย (Excel){draft ? ' · ร่าง' : ''}
          </a>
          {draft && <Button onClick={lock} disabled={busy || lines.length === 0} className="col-span-2">ปิดรอบ (ยืนยันยอด)</Button>}
          {!draft && (
            <a href={`/api/payroll/export?id=${id}&format=bank`} className="inline-flex items-center justify-center rounded-xl min-h-11 text-sm font-semibold bg-brand-600 text-white">
              ไฟล์ Payroll ธนาคาร (.xls)
            </a>
          )}
          {run.status === 'locked' && <Button variant="secondary" onClick={paid} disabled={busy}>ยืนยันโอนแล้ว</Button>}
          {run.status === 'locked' && <button onClick={unlock} disabled={busy} className="min-h-11 text-sm text-gray-500 underline">เปิดรอบแก้ไข</button>}
        </div>

        {/* รายชื่อ */}
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="ค้นหาชื่อ/รหัส" className={inputCls} aria-label="ค้นหาพนักงาน" />
        <ul className="space-y-2">
          {filtered.map(l => (
            <li key={l.employeeId} className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
              <button onClick={() => setOpenId(openId === l.employeeId ? null : l.employeeId)} aria-expanded={openId === l.employeeId}
                className="w-full px-4 py-3 flex items-center gap-3 text-left min-h-14">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">{l.code} {l.name}</p>
                  <p className="text-xs text-gray-400 truncate">
                    {l.type === 'daily' ? `${l.workDays} วัน` : 'รายเดือน'}
                    {l.otHours ? ` · OT ${l.otHours} ชม.` : ''}
                    {l.adjustments?.length ? ` · ปรับปรุง ${l.adjustments.length}` : ''}
                  </p>
                  {l.warnings?.length > 0 && <p className="text-xs text-amber-700 truncate">⚠ {l.warnings.join(' · ')}</p>}
                </div>
                <span className={`font-semibold tabular-nums text-sm ${l.bankAmount < 0 ? 'text-red-600' : 'text-gray-800'}`}>{l.bankAmount.toLocaleString('th-TH')}</span>
              </button>
              {openId === l.employeeId && (
                <EmployeeDetail line={l} run={run} draft={draft} busy={busy} post={post} />
              )}
            </li>
          ))}
        </ul>

        {/* ประวัติ */}
        {audit.length > 0 && (
          <div className="bg-white rounded-2xl border border-gray-100 p-4">
            <p className="text-sm font-semibold text-gray-700 mb-2">ประวัติรอบนี้</p>
            <ul className="space-y-1.5">
              {audit.map(a => (
                <li key={a.id} className="text-xs text-gray-500">
                  {new Date(a.created_at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' })} · {a.actor} · {AUDIT_TEXT[a.action] || a.action}
                  {a.detail && typeof a.detail.reason === 'string' ? ` — ${a.detail.reason}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {showAdj && <AdjustmentSheet run={run} lines={lines} onClose={() => setShowAdj(false)} post={post} />}
    </div>
  )
}

// ---------- รายละเอียดรายคน ----------
function EmployeeDetail({ line, run, draft, busy, post }: {
  line: PayLine; run: PayrollRun; draft: boolean; busy: boolean
  post: (p: Record<string, unknown>, ok: string) => Promise<boolean>
}) {
  const [days, setDays] = useState(line.workDaysOverride?.toString() ?? '')
  const [adding, setAdding] = useState(false)
  return (
    <div className="border-t border-gray-100 bg-gray-50 p-3 space-y-3">
      <SlipCard line={line} title={runLabel(run)} status={run.status} payDate={run.pay_date} />

      {draft && line.type === 'daily' && (
        <div className="bg-white rounded-xl border border-gray-100 p-3">
          <p className="text-sm text-gray-700">วันทำงานจากบันทึกงาน: <b>{line.workDaysAuto}</b> วัน</p>
          <div className="flex gap-2 mt-2">
            <input type="number" inputMode="decimal" step="0.5" min={0} max={31} value={days} onChange={e => setDays(e.target.value)}
              placeholder="แก้เป็น (เช่น 12.5)" className={inputCls} aria-label="แก้จำนวนวันทำงาน" />
            <Button variant="secondary" disabled={busy} onClick={() => {
              const reason = days === '' ? '' : window.prompt('เหตุผลที่แก้จำนวนวัน') || ''
              if (days !== '' && !reason) return
              post({ action: 'override', id: run.id, employee_id: line.employeeId, work_days: days === '' ? null : days, reason }, 'บันทึกจำนวนวันแล้ว')
            }}>บันทึก</Button>
          </div>
          <p className="text-xs text-gray-400 mt-1">เว้นว่างแล้วกดบันทึก = ใช้ค่าจากบันทึกงาน</p>
        </div>
      )}

      {(line.adjustments?.length || 0) > 0 && (
        <div className="bg-white rounded-xl border border-gray-100">
          <p className="px-3 pt-2.5 text-sm font-semibold text-gray-700">รายการปรับปรุง</p>
          <ul className="divide-y divide-gray-50">
            {line.adjustments.map(a => (
              <li key={a.id} className="px-3 py-2 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-800">{categoryLabel(a.category)}{a.installment_total ? ` (${a.installment_no}/${a.installment_total})` : ''}</p>
                  {a.description && <p className="text-xs text-gray-400 truncate">{a.description}</p>}
                </div>
                <span className={`text-sm tabular-nums ${a.kind === 'deduction' ? 'text-red-600' : 'text-gray-800'}`}>{a.kind === 'deduction' ? '-' : '+'}{formatBaht(Number(a.amount))}</span>
                {draft && (
                  <button aria-label="ยกเลิกรายการ" disabled={busy} onClick={() => {
                    const reason = window.prompt('เหตุผลที่ยกเลิกรายการนี้ (เก็บไว้ในประวัติ ไม่ลบจริง)')
                    if (reason) post({ action: 'adj_void', adj_id: a.id, reason }, 'ยกเลิกรายการแล้ว')
                  }} className="min-h-10 px-2 text-xs text-gray-400 underline">ยกเลิก</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {draft && !adding && <Button variant="secondary" fullWidth onClick={() => setAdding(true)}>+ เพิ่มรายการให้ {line.name}</Button>}
      {draft && adding && <AdjustmentForm run={run} employeeIds={[line.employeeId]} post={post} onDone={() => setAdding(false)} />}
    </div>
  )
}

// ---------- ฟอร์มรายการปรับปรุง ----------
function AdjustmentForm({ run, employeeIds, post, onDone }: {
  run: PayrollRun; employeeIds: string[]
  post: (p: Record<string, unknown>, ok: string) => Promise<boolean>; onDone: () => void
}) {
  const [kind, setKind] = useState<AdjKind>('deduction')
  const [category, setCategory] = useState('goods')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [installments, setInstallments] = useState('1')
  const [sso, setSso] = useState(false)
  const [saving, setSaving] = useState(false)
  const cats = kind === 'income' ? INCOME_CATEGORIES : DEDUCTION_CATEGORIES
  const n = Math.max(1, parseInt(installments) || 1)
  const per = Number(amount) > 0 ? Number(amount) / n : 0

  async function save() {
    if (!(Number(amount) > 0)) return
    setSaving(true)
    let ok = true
    for (const empId of employeeIds) {
      ok = await post({
        action: 'adj_add', employee_id: empId, pay_month: run.pay_month, round: run.round,
        kind, category, amount, description, installments: n, sso_included: sso,
      }, `เพิ่มรายการแล้ว${employeeIds.length > 1 ? ` ${employeeIds.length} คน` : ''}`) && ok
      if (!ok) break
    }
    setSaving(false)
    if (ok) onDone()
  }

  return (
    <div className="bg-white rounded-xl border border-brand-200 p-3 space-y-3">
      <div className="flex gap-2">
        {(['income', 'deduction'] as AdjKind[]).map(k => (
          <button key={k} type="button" aria-pressed={kind === k}
            onClick={() => { setKind(k); setCategory(k === 'income' ? 'other_income' : 'goods'); setSso(false) }}
            className={`flex-1 min-h-11 rounded-xl text-sm border ${kind === k ? (k === 'income' ? 'border-brand-600 bg-brand-50 text-brand-700 font-semibold' : 'border-red-400 bg-red-50 text-red-700 font-semibold') : 'border-gray-200 text-gray-600'}`}>
            {k === 'income' ? '+ เงินได้' : '− รายการหัก'}
          </button>
        ))}
      </div>
      <label className="block text-xs text-gray-500">หมวด
        <select value={category} onChange={e => setCategory(e.target.value)} className={`${inputCls} mt-1`}>
          {cats.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
        </select>
      </label>
      <label className="block text-xs text-gray-500">รายละเอียด
        <input value={description} onChange={e => setDescription(e.target.value)} className={`${inputCls} mt-1`}
          placeholder={kind === 'income' ? 'เช่น OT ตกหล่น 12 ต.ค. 4 ชม.' : 'เช่น รองเท้า safety 1 คู่'} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-gray-500 min-w-0">จำนวนเงินรวม (บาท)
          <input type="number" inputMode="decimal" min={0} value={amount} onChange={e => setAmount(e.target.value)} className={`${inputCls} mt-1`} placeholder="0.00" />
        </label>
        <label className="block text-xs text-gray-500 min-w-0">แบ่งจ่าย/หัก (งวด)
          <input type="number" inputMode="numeric" min={1} max={24} value={installments} onChange={e => setInstallments(e.target.value)} className={`${inputCls} mt-1`} />
        </label>
      </div>
      {n > 1 && per > 0 && <p className="text-xs text-gray-500">งวดละประมาณ {formatBaht(per)} บาท เริ่มรอบนี้ แล้วต่อรอบถัดไปอัตโนมัติ</p>}
      {kind === 'income' && (
        <label className="flex items-center gap-2 text-sm text-gray-700 min-h-11">
          <input type="checkbox" checked={sso} onChange={e => setSso(e.target.checked)} className="w-5 h-5" />
          นำไปคิดฐานประกันสังคม
        </label>
      )}
      <div className="flex gap-2">
        <Button className="flex-1" disabled={saving || !(Number(amount) > 0)} onClick={save}>{saving ? 'กำลังบันทึก...' : 'บันทึกรายการ'}</Button>
        <Button variant="secondary" className="flex-1" onClick={onDone}>ยกเลิก</Button>
      </div>
    </div>
  )
}

// ---------- เพิ่มรายการให้หลายคนพร้อมกัน ----------
function AdjustmentSheet({ run, lines, onClose, post }: {
  run: PayrollRun; lines: PayLine[]; onClose: () => void
  post: (p: Record<string, unknown>, ok: string) => Promise<boolean>
}) {
  const [selected, setSelected] = useState<string[]>([])
  const toggle = (id: string) => setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]))
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="เพิ่มรายการปรับปรุง">
      <div className="bg-gray-50 w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="font-semibold text-gray-800">เพิ่มรายการปรับปรุง</p>
          <button onClick={onClose} className="min-h-11 px-3 text-sm text-gray-500">ปิด</button>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 max-h-56 overflow-y-auto">
          <label className="flex items-center gap-2 px-3 min-h-11 border-b border-gray-50 text-sm font-medium text-gray-700">
            <input type="checkbox" className="w-5 h-5" checked={selected.length === lines.length && lines.length > 0}
              onChange={e => setSelected(e.target.checked ? lines.map(l => l.employeeId) : [])} />
            เลือกทั้งหมด ({lines.length})
          </label>
          {lines.map(l => (
            <label key={l.employeeId} className="flex items-center gap-2 px-3 min-h-11 text-sm text-gray-700">
              <input type="checkbox" className="w-5 h-5" checked={selected.includes(l.employeeId)} onChange={() => toggle(l.employeeId)} />
              {l.code} {l.name}
            </label>
          ))}
        </div>
        {selected.length === 0
          ? <p className="text-sm text-gray-500 text-center py-2">เลือกพนักงานอย่างน้อย 1 คน</p>
          : <AdjustmentForm run={run} employeeIds={selected} post={post} onDone={onClose} />}
      </div>
    </div>
  )
}
