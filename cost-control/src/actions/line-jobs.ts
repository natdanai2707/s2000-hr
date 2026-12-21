'use server'

import { revalidatePath } from 'next/cache'
import { requireUser, hasRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { JOB_OPENERS, linkLineJob } from '@/lib/line/jobs-load'
import { createClient } from '@/lib/supabase/server'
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

/** ผูกไฟล์หรือข้อความจากไลน์กับโครงการเดิม (นำเข้า BOQ งานเพิ่มแล้ว หรือกดเสร็จ) ต้องเห็นโครงการนั้นตามสิทธิ์ของผู้ใช้ */
export async function linkLineToProject(ids: string[], projectId: string): Promise<ActionResult> {
  const user = await requireUser()
  if (!hasRole(user.profile, [...JOB_OPENERS])) return { ok: false, error: 'ไม่มีสิทธิ์' }
  const { data: project } = await (await createClient()).from('projects').select('id').eq('id', projectId).maybeSingle()
  if (!project) return { ok: false, error: 'ไม่พบโครงการ' }
  await linkLineJob(ids, projectId, user.id)
  revalidatePath('/projects/new')
  revalidatePath('/projects')
  revalidatePath(`/projects/${projectId}`)
  return { ok: true, data: undefined }
}
