import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { notifyDecision, pushLine } from '@/lib/line'
import { logAudit } from '@/lib/payrollEngine'

// HR/Admin อนุมัติแทนหัวหน้า (ลา / OT / บันทึกงาน) ได้ทุกคน — บันทึกชื่อผู้อนุมัติ + audit ทุกครั้ง
export async function POST(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'
  const approverId = session.user.approverId || null

  const body = await request.json().catch(() => ({}))
  const type = body.type as 'leave' | 'ot' | 'worklog'
  const action = body.action as 'approved' | 'rejected'
  const ids: string[] = Array.isArray(body.ids) ? body.ids.slice(0, 500) : []
  const comment = (body.comment || '').trim() || null
  if (!['leave', 'ot', 'worklog'].includes(type) || !['approved', 'rejected'].includes(action) || ids.length === 0) {
    return NextResponse.json({ error: 'ข้อมูลไม่ครบ' }, { status: 400 })
  }

  try {
    const now = new Date().toISOString()
    if (type === 'worklog') {
      if (action === 'rejected') {
        if (!comment) return NextResponse.json({ error: 'กรุณาระบุเหตุผลที่ไม่อนุมัติ' }, { status: 400 })
        const { data, error } = await supabase.from('work_logs')
          .update({ approval_status: 'rejected', rejection_reason: comment, approved_by: approverId, approved_by_name: actor, approved_at: now })
          .in('id', ids).neq('approval_status', 'approved')
          .select('id, log_date, task_description, employee:employees(line_user_id)')
        if (error) throw error
        // แจ้งพนักงานทาง LINE ให้แก้ไขแล้วส่งใหม่
        for (const l of (data || []) as unknown as { log_date: string; task_description: string; employee: { line_user_id: string | null } | null }[]) {
          pushLine(l.employee?.line_user_id, `❌ บันทึกงานวันที่ ${l.log_date} ไม่ได้รับอนุมัติ\n\n📄 ${l.task_description}\n💬 เหตุผล: ${comment}\n\nกรุณาแก้ไขในแอปแล้วส่งใหม่`).catch(() => {})
        }
        await logAudit(supabase, 'work_logs', null, 'reject', { ids: (data || []).map(d => d.id), reason: comment }, actor)
        return NextResponse.json({ ok: true, count: data?.length || 0 })
      }
      const { data, error } = await supabase.from('work_logs')
        .update({ approval_status: 'approved', approved_by: approverId, approved_by_name: actor, approved_at: now })
        .in('id', ids).neq('approval_status', 'approved').select('id')
      if (error) throw error
      await logAudit(supabase, 'work_logs', null, 'approve', { ids: (data || []).map(d => d.id) }, actor)
      return NextResponse.json({ ok: true, count: data?.length || 0 })
    }

    const table = type === 'leave' ? 'leave_requests' : 'ot_requests'
    const actTable = type === 'leave' ? 'approval_actions' : 'ot_approval_actions'
    const fk = type === 'leave' ? 'leave_request_id' : 'ot_request_id'
    const { data: reqs, error: rErr } = await supabase.from(table).select('id, current_approval_level').in('id', ids).eq('status', 'pending')
    if (rErr) throw rErr

    let done = 0
    for (const r of reqs || []) {
      // ประวัติการอนุมัติ (ถ้าผู้ใช้เป็นผู้อนุมัติในระบบด้วย)
      if (approverId) {
        await supabase.from(actTable).insert({
          [fk]: r.id, approver_id: approverId, level: r.current_approval_level || 1, action,
          comment: comment ? `[HR] ${comment}` : '[HR อนุมัติแทน]',
        })
      }
      const { error } = await supabase.from(table)
        .update({ status: action, decided_by_name: actor, updated_at: now })
        .eq('id', r.id).eq('status', 'pending')
      if (error) throw error
      done++
      notifyDecision(type, r.id).catch(() => {})
    }
    await logAudit(supabase, table, null, action, { ids: (reqs || []).map(r => r.id), comment }, actor)
    return NextResponse.json({ ok: true, count: done })
  } catch (e) {
    console.error('admin decide error:', e)
    return NextResponse.json({ error: 'บันทึกไม่สำเร็จ — ตรวจว่ารัน SQL migration 0004 แล้ว' }, { status: 500 })
  }
}
