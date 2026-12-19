import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/app/common'
import { BoqImportWizard } from '@/components/app/boq-import-wizard'
import { nextSetLabel } from '@/lib/boq/sets'

// การอ่านโครงไฟล์ด้วย Claude ใช้เวลาต่อชีต จึงขยายเวลาสูงสุดของฟังก์ชันนี้
export const maxDuration = 300

export default async function BoqImportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ type?: string }> }) {
  const { id } = await params
  const { type } = await searchParams
  await requireUser()
  const supabase = await createClient()
  const { data: project } = await supabase.from('projects').select('id, name, code, contract_value').eq('id', id).maybeSingle()
  if (!project) notFound()
  // ชื่อชุดถัดไปดูจากหมวดของ BOQ ที่ยืนยันและร่าง VO ที่ค้างอยู่ (ร่างอาจมีงานเพิ่มที่ยังไม่ยืนยัน)
  const { data: versions } = await supabase.from('boq_versions').select('id, status, type').eq('project_id', id).in('status', ['confirmed', 'draft'])
  const hasConfirmed = (versions ?? []).some(v => v.status === 'confirmed')
  const relevant = (versions ?? []).filter(v => v.status === 'confirmed' || v.type === 'variation_order').map(v => v.id)
  // มี BOQ ที่ยืนยันแล้ว ค่าเริ่มต้นคือเพิ่มชุดใหม่ ต้องเลือกเองถ้าจะแทนทั้งชุด
  const addSet = hasConfirmed && type !== 'quotation'
  const { data: sections } = relevant.length ? await supabase.from('boq_sections').select('name').in('boq_version_id', relevant) : { data: [] }

  return (
    <div>
      <PageHeader title={addSet ? 'เพิ่ม BOQ งานเพิ่ม' : 'นำเข้า BOQ'} subtitle={`${project.code} ${project.name}`} backHref={`/projects/${id}`} />
      <BoqImportWizard projectId={id} hasConfirmed={hasConfirmed} initialType={addSet ? 'variation_order' : 'quotation'} currentContract={Number(project.contract_value ?? 0)} suggestedSetLabel={nextSetLabel((sections ?? []).map(s => s.name))} />
    </div>
  )
}
