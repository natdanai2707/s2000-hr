'use server'

import { revalidatePath } from 'next/cache'
import { requireUser, hasRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { JOB_OPENERS } from '@/lib/line/jobs-load'
import { fail, type ActionResult } from './types'

const uuid = (ids: string[]) => ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100)

/** ข้ามงานที่แจ้งในไลน์ (ไม่เปิดในระบบ) หรือย้อนกลับเป็นรอเปิด */
export async function skipLineJob(ids: string[], skip: boolean): Promise<ActionResult> {
  const user = await requireUser()
  if (!hasRole(user.profile, [...JOB_OPENERS])) return { ok: false, error: 'ไม่มีสิทธิ์เปิดงาน' }
  const clean = uuid(ids)
  if (!clean.length) return { ok: false, error: 'ไม่พบข้อความ' }
  const { error } = await createAdminClient()
    .from('line_messages')
    .update(skip ? { handled_at: new Date().toISOString(), handled_by: user.id } : { handled_at: null, handled_by: null })
    .in('id', clean)
  if (error) return fail(error)
  revalidatePath('/projects/new')
  revalidatePath('/projects')
  return { ok: true, data: undefined }
}

/** ตั้งหน้าที่ของกลุ่มไลน์: jobs = กลุ่มแจ้งเปิดงาน, purchase = กลุ่มจัดซื้อ */
export async function setLineGroupPurpose(groupId: string, purpose: 'jobs' | 'purchase'): Promise<ActionResult> {
  const user = await requireUser()
  if (!hasRole(user.profile, ['management', 'admin'])) return { ok: false, error: 'เฉพาะฝ่ายบริหารและผู้ดูแลระบบ' }
  if (purpose !== 'jobs' && purpose !== 'purchase') return { ok: false, error: 'หน้าที่ของกลุ่มไม่ถูกต้อง' }
  const { error } = await createAdminClient().from('line_groups').update({ purpose }).eq('group_id', groupId)
  if (error) return fail(error.message.includes('purpose') ? 'ยังไม่ได้รัน SQL 0024 ใน Supabase' : error)
  revalidatePath('/line')
  revalidatePath('/projects/new')
  return { ok: true, data: undefined }
}
