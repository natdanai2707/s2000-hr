import { requireUser, loadSettings, hasRole } from '@/lib/auth'
import { LINE_ROLES, loadLineSource } from '@/lib/line/load'
import { usesDirectPurchase } from '@/lib/types'
import { createClient } from '@/lib/supabase/server'
import { PageHeader, EmptyState } from '@/components/app/common'
import type { PrFormProject, PendingProject } from '@/components/app/pr-form'
import { PurchaseEntry } from '@/components/app/purchase-entry'

export default async function NewPrPage({ searchParams }: { searchParams: Promise<{ project?: string; line?: string }> }) {
  const user = await requireUser()
  const { project, line } = await searchParams
  // เปิดจากกล่องไลน์: ไฟล์และข้อความของชุดนั้น
  const lineSource = line && hasRole(user.profile, [...LINE_ROLES]) ? await loadLineSource(line.split(',')) : null
  const supabase = await createClient()
  const settings = await loadSettings()
  const direct = usesDirectPurchase(settings, user.profile.role)

  // โครงการที่ผู้ใช้เป็นสมาชิกและมี BOQ ยืนยันแล้ว (RLS กรองให้แล้ว)
  const [{ data: memberships }, { data: suppliers }] = await Promise.all([
    supabase.from('project_members').select('project_id').eq('user_id', user.id),
    supabase.from('suppliers').select('id, name').order('name'),
  ])
  const memberIds = (memberships ?? []).map(m => m.project_id)
  const seesAll = user.profile.role === 'management' || user.profile.role === 'admin'
  const base = supabase.from('v_project_summary').select('project_id, code, name, confirmed_version_id, status').not('confirmed_version_id', 'is', null).in('status', ['active', 'closing'])
  const { data: summaries } = seesAll ? await base : memberIds.length ? await base.in('project_id', memberIds) : { data: [] }
  // งานที่เปิดแล้วแต่ยังไม่ยืนยัน BOQ: แสดงในรายการแต่เลือกไม่ได้ บอกว่าต้องยืนยัน BOQ ก่อน
  const pendingBase = supabase.from('v_project_summary').select('project_id, code, name').is('confirmed_version_id', null).in('status', ['draft', 'active', 'closing'])
  const { data: pendingRows } = seesAll ? await pendingBase : memberIds.length ? await pendingBase.in('project_id', memberIds) : { data: [] }
  const pendingIds = (pendingRows ?? []).map(p => p.project_id as string)
  const { data: drafts } = pendingIds.length
    ? await supabase.from('boq_versions').select('id, project_id, version_no').in('project_id', pendingIds).eq('status', 'draft').order('version_no', { ascending: false })
    : { data: [] as { id: string; project_id: string; version_no: number }[] }
  const pendingProjects: PendingProject[] = (pendingRows ?? []).map(p => ({
    id: p.project_id as string,
    code: p.code as string,
    name: p.name as string,
    draft_version_id: (drafts ?? []).find(d => d.project_id === p.project_id)?.id ?? null,
  }))

  const versionIds = (summaries ?? []).map(s => s.confirmed_version_id as string)
  const { data: items } = versionIds.length
    ? await supabase
        .from('v_boq_item_costs')
        .select('boq_item_id, project_id, item_no, description, unit, category, is_off_boq, qty, unit_cost, qty_ordered, qty_remaining')
        .in('boq_version_id', versionIds)
        .gte('qty', 0) // รายการงานลด (ปริมาณติดลบ) ขอซื้อไม่ได้
        .order('item_no')
    : { data: [] }

  const projects: PrFormProject[] = (summaries ?? []).map(s => ({
    id: s.project_id,
    code: s.code,
    name: s.name,
    items: (items ?? [])
      .filter(i => i.project_id === s.project_id)
      .map(i => ({
        id: i.boq_item_id,
        item_no: i.item_no,
        description: i.description,
        unit: i.unit,
        category: i.category,
        is_off_boq: i.is_off_boq,
        qty: Number(i.qty),
        unit_cost: Number(i.unit_cost),
        qty_ordered: Number(i.qty_ordered),
      })),
  }))

  return (
    <div className="max-w-2xl">
      <PageHeader
        title={direct ? 'บันทึกการสั่งซื้อ' : 'สร้างใบขอซื้อ'}
        subtitle={direct ? 'เลือกรายการ BOQ ใส่ปริมาณและราคา ระบบเทียบกับ BOQ และราคาที่ทดไว้ให้ทันที' : undefined}
        backHref={lineSource ? '/line' : '/pr'}
      />
      {projects.length === 0 && pendingProjects.length === 0 ? (
        <EmptyState title="ไม่มีโครงการที่สร้างใบขอซื้อได้" hint="ต้องเป็นสมาชิกโครงการที่ BOQ ยืนยันแล้ว" />
      ) : (
        <PurchaseEntry projects={projects} pendingProjects={pendingProjects} suppliers={suppliers ?? []} settings={settings} initialProjectId={project ?? null} directMode={direct} lineSource={lineSource} />
      )}
    </div>
  )
}
