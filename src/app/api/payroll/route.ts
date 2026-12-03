import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import {
  computeRun, lockedLines, logAudit, defaultWindows, runLabel,
  PayrollRun, EmpType, INCOME_CATEGORIES, DEDUCTION_CATEGORIES,
} from '@/lib/payrollEngine'

// API รอบเงินเดือน — เฉพาะ HR/Admin
// ทุกการเขียนบันทึก audit_log พร้อมชื่อผู้ทำ (จาก session ปลอมไม่ได้)

async function requireAdmin() {
  const session = await auth()
  if (!session?.user?.isAdmin) return null
  return session.user.employeeName || session.user.name || 'admin'
}

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })

async function getRun(id: string): Promise<PayrollRun | null> {
  const { data } = await supabase.from('payroll_runs').select('*').eq('id', id).maybeSingle()
  return (data as PayrollRun) || null
}

function addMonths(ym: string, delta: number) {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export async function GET(request: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return bad('Unauthorized', 403)
  const sp = new URL(request.url).searchParams
  try {
    const id = sp.get('id')
    if (!id) {
      const { data, error } = await supabase.from('payroll_runs').select('*').order('pay_month', { ascending: false }).order('employee_type').order('round')
      if (error) throw error
      return NextResponse.json({ runs: data || [] })
    }
    const run = await getRun(id)
    if (!run) return bad('ไม่พบรอบเงินเดือน', 404)
    if (run.status === 'draft') {
      const result = await computeRun(supabase, run)
      return NextResponse.json({ run, ...result, official: false })
    }
    const lines = await lockedLines(supabase, run)
    return NextResponse.json({ run, lines, warnings: [], official: true })
  } catch (e) {
    console.error('payroll GET error:', e)
    return bad('โหลดข้อมูลไม่สำเร็จ — ตรวจว่ารัน SQL migration 0004 แล้ว', 500)
  }
}

export async function POST(request: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return bad('Unauthorized', 403)
  const body = await request.json().catch(() => ({}))
  const action = body.action as string

  try {
    // ---------- สร้างรอบ ----------
    if (action === 'create') {
      const type = body.employee_type as EmpType
      const month = String(body.pay_month || '')
      const round = type === 'monthly' ? 0 : Number(body.round)
      if (!['monthly', 'daily'].includes(type) || !/^\d{4}-\d{2}$/.test(month)) return bad('ข้อมูลไม่ครบ')
      if (type === 'daily' && ![1, 2].includes(round)) return bad('เลือกงวด 1 หรือ 2')
      const win = { ...defaultWindows(type, month, round), ...(body.windows || {}) }
      const { data, error } = await supabase.from('payroll_runs')
        .insert({ employee_type: type, pay_month: month, round, ...win, created_by: actor })
        .select('*').single()
      if (error) {
        if (error.code === '23505') return bad('มีรอบนี้อยู่แล้ว')
        throw error
      }
      await logAudit(supabase, 'payroll_run', data.id, 'create', { label: runLabel(data), ...win }, actor)
      return NextResponse.json({ run: data })
    }

    // ---------- แก้ช่วงวันที่ / วันจ่าย ----------
    if (action === 'update') {
      const run = await getRun(body.id)
      if (!run) return bad('ไม่พบรอบ', 404)
      if (run.status !== 'draft') return bad('รอบปิดแล้ว แก้ไขไม่ได้')
      const allowed = ['wage_start', 'wage_end', 'extras_start', 'extras_end', 'pay_date', 'note']
      const patch: Record<string, string> = {}
      for (const k of allowed) if (body.fields?.[k] !== undefined) patch[k] = body.fields[k]
      const { error } = await supabase.from('payroll_runs').update(patch).eq('id', run.id)
      if (error) throw error
      await logAudit(supabase, 'payroll_run', run.id, 'update', { before: Object.fromEntries(allowed.map(k => [k, (run as unknown as Record<string, unknown>)[k]])), after: patch }, actor)
      return NextResponse.json({ ok: true })
    }

    // ---------- ปิดรอบ: บันทึกยอดทางการ ----------
    if (action === 'lock') {
      const run = await getRun(body.id)
      if (!run) return bad('ไม่พบรอบ', 404)
      if (run.status !== 'draft') return bad('รอบนี้ปิดไปแล้ว')
      const { lines } = await computeRun(supabase, run)
      const version = (run.lock_version || 0) + 1
      const rows = lines.map(l => ({
        run_id: run.id, employee_id: l.employeeId, snapshot: l, net_pay: l.net, bank_amount: l.bankAmount, version,
      }))
      if (rows.length > 0) {
        const { error: insErr } = await supabase.from('payroll_run_lines')
          .upsert(rows, { onConflict: 'run_id,employee_id,version', ignoreDuplicates: true })
        if (insErr) throw insErr
      }
      // ทำเครื่องหมายบันทึกงานที่จ่าย OT/เบี้ยเลี้ยงแล้ว (กันจ่ายซ้ำ และให้รายการตกหล่นไปเข้ารอบถัดไป)
      const logIds = lines.flatMap(l => l.workLogIds)
      for (let i = 0; i < logIds.length; i += 200) {
        const { error } = await supabase.from('work_logs').update({ paid_run_id: run.id })
          .in('id', logIds.slice(i, i + 200)).is('paid_run_id', null)
        if (error) throw error
      }
      const { error: upErr } = await supabase.from('payroll_runs')
        .update({ status: 'locked', lock_version: version, locked_by: actor, locked_at: new Date().toISOString() })
        .eq('id', run.id).eq('status', 'draft')
      if (upErr) throw upErr
      const total = lines.reduce((s, l) => s + l.bankAmount, 0)
      await logAudit(supabase, 'payroll_run', run.id, 'lock', { version, employees: lines.length, total_bank: total }, actor)
      return NextResponse.json({ ok: true, version })
    }

    // ---------- เปิดรอบอีกครั้ง (ต้องระบุเหตุผล, ยอดเดิมเก็บไว้เป็นประวัติ) ----------
    if (action === 'unlock') {
      const run = await getRun(body.id)
      if (!run) return bad('ไม่พบรอบ', 404)
      if (run.status !== 'locked') return bad(run.status === 'paid' ? 'รอบที่จ่ายเงินแล้วเปิดแก้ไม่ได้ — ใช้รายการปรับปรุงในรอบถัดไป' : 'รอบยังไม่ปิด')
      const reason = String(body.reason || '').trim()
      if (!reason) return bad('กรุณาระบุเหตุผล')
      const { error } = await supabase.from('payroll_runs').update({ status: 'draft' }).eq('id', run.id)
      if (error) throw error
      await logAudit(supabase, 'payroll_run', run.id, 'unlock', { reason, from_version: run.lock_version }, actor)
      return NextResponse.json({ ok: true })
    }

    // ---------- ยืนยันโอนเงินแล้ว ----------
    if (action === 'paid') {
      const run = await getRun(body.id)
      if (!run) return bad('ไม่พบรอบ', 404)
      if (run.status !== 'locked') return bad('ต้องปิดรอบก่อน')
      const { error } = await supabase.from('payroll_runs').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', run.id)
      if (error) throw error
      await logAudit(supabase, 'payroll_run', run.id, 'paid', { version: run.lock_version }, actor)
      return NextResponse.json({ ok: true })
    }

    // ---------- แก้จำนวนวันทำงาน (เฉพาะรอบร่าง) ----------
    if (action === 'override') {
      const run = await getRun(body.id)
      if (!run) return bad('ไม่พบรอบ', 404)
      if (run.status !== 'draft') return bad('รอบปิดแล้ว')
      const wd = body.work_days === null || body.work_days === '' ? null : Number(body.work_days)
      if (wd !== null && (isNaN(wd) || wd < 0 || wd > 31)) return bad('จำนวนวันไม่ถูกต้อง')
      const { error } = await supabase.from('payroll_overrides').upsert({
        run_id: run.id, employee_id: body.employee_id, work_days: wd, reason: body.reason || null,
        updated_by: actor, updated_at: new Date().toISOString(),
      })
      if (error) throw error
      await logAudit(supabase, 'payroll_override', `${run.id}:${body.employee_id}`, 'set', { work_days: wd, reason: body.reason || null }, actor)
      return NextResponse.json({ ok: true })
    }

    // ---------- เพิ่มรายการปรับปรุง (ผ่อนหลายงวดได้) ----------
    if (action === 'adj_add') {
      const kind = body.kind
      const cats = kind === 'income' ? INCOME_CATEGORIES : DEDUCTION_CATEGORIES
      if (!['income', 'deduction'].includes(kind) || !cats.some(c => c.code === body.category)) return bad('ประเภทรายการไม่ถูกต้อง')
      const total = Number(body.amount)
      if (!(total > 0)) return bad('จำนวนเงินต้องมากกว่า 0')
      if (!body.employee_id || !/^\d{4}-\d{2}$/.test(body.pay_month || '')) return bad('ข้อมูลไม่ครบ')
      const { data: emp } = await supabase.from('employees').select('employee_type, name').eq('id', body.employee_id).maybeSingle()
      if (!emp) return bad('ไม่พบพนักงาน')
      const isDaily = emp.employee_type === 'daily'
      let round = isDaily ? Number(body.round) : 0
      if (isDaily && ![1, 2].includes(round)) round = 2
      const n = Math.min(Math.max(parseInt(body.installments || '1', 10) || 1, 1), 24)

      // แบ่งงวด: งวดสุดท้ายรับเศษสตางค์ (รายวันผ่อนต่อเนื่องงวด 1→2→เดือนถัดไป)
      const per = Math.floor((total / n) * 100) / 100
      const group = n > 1 ? crypto.randomUUID() : null
      const rows = []
      let month = body.pay_month as string
      let rd = round
      for (let i = 1; i <= n; i++) {
        const amount = i === n ? Math.round((total - per * (n - 1)) * 100) / 100 : per
        rows.push({
          employee_id: body.employee_id, pay_month: month, round: rd, kind, category: body.category,
          description: (body.description || '').trim() || null, amount,
          sso_included: kind === 'income' && !!body.sso_included,
          installment_group: group, installment_no: n > 1 ? i : null, installment_total: n > 1 ? n : null,
          created_by: actor,
        })
        if (isDaily) { if (rd === 1) rd = 2; else { rd = 1; month = addMonths(month, 1) } }
        else month = addMonths(month, 1)
      }
      const { data, error } = await supabase.from('payroll_adjustments').insert(rows).select('id')
      if (error) {
        if (String(error.message).includes('ปิดแล้ว')) return bad('รอบเงินเดือนนี้ปิดแล้ว — เลือกเดือน/งวดถัดไป')
        throw error
      }
      await logAudit(supabase, 'payroll_adjustment', group || data?.[0]?.id || null, 'add',
        { employee: emp.name, kind, category: body.category, total, installments: n, first: `${body.pay_month}/${round}`, description: body.description || null }, actor)
      return NextResponse.json({ ok: true, count: rows.length })
    }

    // ---------- ยกเลิกรายการปรับปรุง (ไม่ลบจริง) ----------
    if (action === 'adj_void') {
      const reason = String(body.reason || '').trim()
      if (!reason) return bad('กรุณาระบุเหตุผลที่ยกเลิก')
      const { data: adj } = await supabase.from('payroll_adjustments').select('*').eq('id', body.adj_id).maybeSingle()
      if (!adj) return bad('ไม่พบรายการ')
      if (adj.voided_at) return bad('รายการนี้ถูกยกเลิกแล้ว')
      const { error } = await supabase.from('payroll_adjustments')
        .update({ voided_at: new Date().toISOString(), voided_by: actor, void_reason: reason }).eq('id', adj.id)
      if (error) {
        if (String(error.message).includes('ปิดแล้ว')) return bad('รอบเงินเดือนนี้ปิดแล้ว ยกเลิกไม่ได้')
        throw error
      }
      await logAudit(supabase, 'payroll_adjustment', adj.id, 'void', { reason, amount: adj.amount, category: adj.category }, actor)
      return NextResponse.json({ ok: true })
    }

    // ---------- ตั้งค่า ปกส. / หัวไฟล์ธนาคาร ----------
    if (action === 'settings') {
      const key = body.key
      if (!['sso', 'payroll', 'bank_file', 'ot'].includes(key)) return bad('key ไม่ถูกต้อง')
      const value = body.value
      if (key === 'sso' && !(Number(value?.rate) > 0 && Number(value?.rate) < 1 && Number(value?.cap) > 0)) return bad('อัตรา/เพดานไม่ถูกต้อง')
      if (key === 'ot') {
        const okRate = (n: unknown) => Number(n) >= 1 && Number(n) <= 5
        if (!okRate(value?.normal) || !okRate(value?.rest_day) || !okRate(value?.holiday)
          || !Array.isArray(value?.rest_days) || value.rest_days.some((d: unknown) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) {
          return bad('ตัวคูณ OT ต้องอยู่ระหว่าง 1–5 และเลือกวันหยุดให้ถูกต้อง')
        }
      }
      const { data: before } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle()
      const { error } = await supabase.from('app_settings').upsert({ key, value, updated_by: actor, updated_at: new Date().toISOString() })
      if (error) throw error
      await logAudit(supabase, 'app_settings', key, 'update', { before: before?.value, after: value }, actor)
      return NextResponse.json({ ok: true })
    }

    return bad('action ไม่ถูกต้อง')
  } catch (e) {
    console.error('payroll POST error:', e)
    const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: string }).message) : ''
    return bad(msg.includes('ห้าม') || msg.includes('ปิดแล้ว') ? msg : 'บันทึกไม่สำเร็จ กรุณาลองใหม่', 500)
  }
}
