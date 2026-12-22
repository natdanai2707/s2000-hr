import { notFound, redirect } from 'next/navigation'
import { requireRole } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/app/common'
import { ProjectForm } from '@/components/app/project-form'
import { JobNoticeEntry } from '@/components/app/job-notice-entry'
import { LineJobList } from '@/components/app/line-job-list'
import { JOB_OPENERS, loadJobCard, loadJobInbox } from '@/lib/line/jobs-load'
import type { ProfileOption } from '@/actions/job-notice'

// เปิด BOQ จากหน้านี้ต่อได้ทันที การอ่านโครงไฟล์ด้วย Claude ใช้เวลา จึงขยายเวลาเหมือนหน้านำเข้า BOQ
export const maxDuration = 300
export const dynamic = 'force-dynamic'

export default async function NewProjectPage({ searchParams }: { searchParams: Promise<{ line?: string }> }) {
  const { line: lineKey } = await searchParams
  const supabase = await createClient()
  const [, { data: branches }, { data: profiles }] = await Promise.all([
    requireRole([...JOB_OPENERS]),
    supabase.from('branches').select('id, code, name').order('code'),
    supabase.from('profiles').select('id, full_name, role').eq('is_active', true).order('full_name'),
  ])

  // เปิดงานที่แจ้งในไลน์: ข้อความและไฟล์ BOQ กรอกให้แล้ว
  if (lineKey) {
    const found = await loadJobCard(lineKey)
    if (!found) notFound()
    const { card, others } = found
    if (card.mode === 'existing' && card.project_id) redirect(`/projects/${card.project_id}/boq/import?line=${card.key}`)
    return (
      <div className="max-w-4xl">
        <PageHeader title="เปิดงานจากไลน์" subtitle={`${card.code} ${card.name}`} backHref="/projects/new" />
        <JobNoticeEntry
          key={card.key}
          branches={branches ?? []}
          profiles={(profiles ?? []) as ProfileOption[]}
          line={{
            key: card.key,
            text: card.text,
            notice_id: card.notice_id,
            single: card.segments === 1,
            sender_name: card.sender_name,
            sent_at: card.sent_at,
            group_name: card.group_name,
            files: card.files,
            others,
          }}
        />
      </div>
    )
  }

  const { cards } = await loadJobInbox(30)
  const waiting = cards.some(c => !c.handled)
  const entry = (
    <JobNoticeEntry
      branches={branches ?? []}
      profiles={(profiles ?? []) as ProfileOption[]}
      manual={
        <details className="mt-6 rounded border border-border bg-card">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold">กรอกเองทีละช่อง</summary>
          <div className="border-t border-border p-4">
            <ProjectForm branches={branches ?? []} />
          </div>
        </details>
      }
    />
  )
  return (
    <div className="max-w-4xl">
      <PageHeader title="สร้างโครงการ" subtitle="เลือกงานที่แจ้งในไลน์ วางข้อความแจ้งเปิด Job พร้อมแนบ BOQ หรือกรอกเองทีละช่อง" backHref="/projects" />
      <LineJobList cards={cards} />
      {waiting ? (
        // มีงานจากไลน์รออยู่ ฟอร์มวางข้อความเองพับไว้ กันกรอกซ้ำแทนการกดเปิดจากการ์ด ซึ่งดึง BOQ จากไลน์ให้
        <details className="rounded border border-border bg-card">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold">งานที่ไม่ได้แจ้งในไลน์ วางข้อความหรือกรอกเอง</summary>
          <div className="border-t border-border p-4">{entry}</div>
        </details>
      ) : (
        entry
      )}
    </div>
  )
}
