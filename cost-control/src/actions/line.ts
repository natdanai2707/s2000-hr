'use server'

import { revalidatePath } from 'next/cache'
import { requireUser, hasRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { LINE_ROLES } from '@/lib/line/load'
import { identifyLineMessages, unreadLineMessageIds } from '@/lib/line/identify'
import { fail, type ActionResult } from './types'

/** ทำเครื่องหมายว่าชุดข้อความจากไลน์บันทึกหรือข้ามแล้ว (handled=false ย้อนกลับเป็นรอจัดการ) */
export async function markLineBatch(messageIds: string[], handled: boolean): Promise<ActionResult> {
  const user = await requireUser()
  if (!hasRole(user.profile, [...LINE_ROLES])) return { ok: false, error: 'ไม่มีสิทธิ์จัดการกล่องไลน์' }
  const ids = messageIds.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200)
  if (!ids.length) return { ok: false, error: 'ไม่พบข้อความ' }
  const db = createAdminClient()
  const { error } = await db
    .from('line_messages')
    .update(handled ? { handled_at: new Date().toISOString(), handled_by: user.id } : { handled_at: null, handled_by: null })
    .in('id', ids)
  if (error) return fail(error)
  revalidatePath('/line')
  return { ok: true, data: undefined }
}

/** ให้ Claude อ่านหัวเอกสารที่ค้างอยู่ (บอทอ่านไม่ทันหรืออ่านไม่สำเร็จตอนรับ) คืนจำนวนที่อ่านได้ */
export async function identifyPendingLine(): Promise<ActionResult<number>> {
  const user = await requireUser()
  if (!hasRole(user.profile, [...LINE_ROLES])) return { ok: false, error: 'ไม่มีสิทธิ์จัดการกล่องไลน์' }
  const db = createAdminClient()
  const ids = await unreadLineMessageIds(db, 8)
  if (!ids.length) return { ok: true, data: 0 }
  return { ok: true, data: await identifyLineMessages(db, ids) }
}
