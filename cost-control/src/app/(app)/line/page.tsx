import Link from 'next/link'
import { requireRole } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PageHeader, EmptyState } from '@/components/app/common'
import { Alert } from '@/components/ui/alert'
import { LINE_ROLES, loadLineInbox, type InboxBatch } from '@/lib/line/load'
import { matchProjectByJob } from '@/lib/purchase/job'
import { LineBatchActions } from '@/components/app/line-batch-actions'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

type Tab = 'ready' | 'pending' | 'outside' | 'nocode' | 'done'
const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'ready', label: 'งานในระบบ', hint: 'เลขงานตรงกับโครงการที่ยืนยัน BOQ แล้ว กดบันทึกได้เลย' },
  { key: 'pending', label: 'รอยืนยัน BOQ', hint: 'เลขงานตรงกับโครงการในระบบ แต่ยังยืนยัน BOQ ไม่เสร็จ' },
  { key: 'outside', label: 'งานนอกระบบ', hint: 'มีเลขงาน แต่ยังไม่ได้เปิดโครงการในระบบ' },
  { key: 'nocode', label: 'ไม่มีเลขงาน', hint: 'ข้อความไม่มีเลขงาน ให้ระบบอ่านจากเอกสารแทน' },
  { key: 'done', label: 'จัดการแล้ว', hint: 'บันทึกแล้วหรือกดข้ามไว้' },
]

const fmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

type Project = { project_id: string; code: string; name: string; confirmed_version_id: string | null }

export default async function LineInboxPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireRole([...LINE_ROLES])
  const { tab: tabParam } = await searchParams
  const tab: Tab = TABS.some(t => t.key === tabParam) ? (tabParam as Tab) : 'ready'
  const supabase = await createClient()
  const [{ batches, configured }, { data: projects }] = await Promise.all([
    loadLineInbox(30),
    supabase.from('v_project_summary').select('project_id, code, name, confirmed_version_id').in('status', ['draft', 'active', 'closing']),
  ])
  const all = (projects ?? []) as Project[]
  const jobProjects = all.map(p => ({ id: p.project_id, code: p.code, name: p.name }))

  const classify = (b: InboxBatch): { tab: Tab; matched: Project[] } => {
    const matched = [...new Set(b.job_codes.map(c => matchProjectByJob(c, jobProjects)).filter((id): id is string => !!id))].map(id => all.find(p => p.project_id === id)!)
    if (b.handled) return { tab: 'done', matched }
    if (!b.job_codes.length) return { tab: 'nocode', matched }
    if (matched.some(p => p.confirmed_version_id)) return { tab: 'ready', matched }
    if (matched.length) return { tab: 'pending', matched }
    return { tab: 'outside', matched }
  }
  const rows = batches.map(b => ({ b, ...classify(b) }))
  const counts = Object.fromEntries(TABS.map(t => [t.key, rows.filter(r => r.tab === t.key).length])) as Record<Tab, number>
  const shown = rows.filter(r => r.tab === tab)

  return (
    <div className="max-w-4xl">
      <PageHeader title="เอกสารจากไลน์" subtitle="ข้อความขออนุมัติและรูปเอกสารที่จัดซื้อส่งเข้ากลุ่มไลน์ 30 วันล่าสุด แยกตามเลขงานให้แล้ว" />
      {!configured && <Alert tone="warning">ยังไม่ได้สร้างตารางรับข้อความจากไลน์ ให้รัน SQL 0022 ใน Supabase ก่อน</Alert>}

      <nav aria-label="กลุ่มเอกสาร" className="mb-4 flex flex-wrap gap-2">
        {TABS.map(t => (
          <Link
            key={t.key}
            href={t.key === 'ready' ? '/line' : `/line?tab=${t.key}`}
            aria-current={t.key === tab ? 'page' : undefined}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm',
              t.key === tab ? 'border-primary bg-brand-tint font-semibold text-primary' : 'border-border bg-card text-foreground hover:bg-muted',
            )}
          >
            {t.label}
            <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{counts[t.key]}</span>
          </Link>
        ))}
      </nav>
      <p className="mb-3 text-sm text-muted-foreground">{TABS.find(t => t.key === tab)!.hint}</p>

      {shown.length === 0 ? (
        <EmptyState title="ไม่มีรายการ" hint={configured ? 'เอกสารใหม่จากกลุ่มไลน์จะขึ้นที่นี่ภายในไม่กี่วินาที' : undefined} />
      ) : (
        <div className="space-y-3">
          {shown.map(({ b, matched }) => (
            <section key={b.key} className="space-y-3 rounded-md border border-border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <div className="font-semibold">{b.sender_name ?? 'ไม่ทราบชื่อ'}</div>
                  <div className="text-xs text-muted-foreground">
                    {fmt.format(new Date(b.start))}
                    {b.group_name ? ` · ${b.group_name}` : ''} · ไฟล์ {b.files.length}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {b.job_codes.map(code => {
                    const p = matched.find(m => matchProjectByJob(code, [{ id: m.project_id, code: m.code, name: m.name }]))
                    return (
                      <span key={code} className={cn('rounded-sm px-2 py-0.5 text-xs font-bold', p?.confirmed_version_id ? 'bg-success-bg text-success-fg' : p ? 'bg-warning-bg text-warning-fg' : 'bg-muted text-muted-foreground')}>
                        {code}
                      </span>
                    )
                  })}
                </div>
              </div>

              {b.text && <p className="max-h-40 overflow-y-auto whitespace-pre-line rounded bg-muted/60 p-2 text-sm">{b.text}</p>}

              <div className="flex flex-wrap gap-2">
                {b.files.map(f =>
                  f.url && f.content_type?.startsWith('image/') ? (
                    <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="block h-24 w-20 overflow-hidden rounded border border-border bg-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={f.url} alt={f.name} className="h-full w-full object-cover" loading="lazy" />
                    </a>
                  ) : (
                    <a key={f.id} href={f.url ?? undefined} target="_blank" rel="noreferrer" className="flex h-24 w-20 items-center justify-center rounded border border-border bg-muted p-1 text-center text-[11px] break-all text-muted-foreground">
                      {f.error ? 'ดึงไฟล์ไม่สำเร็จ' : f.name}
                    </a>
                  ),
                )}
              </div>

              {matched.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  {matched.map(p => (
                    <div key={p.project_id}>
                      <Link className="underline" href={`/projects/${p.project_id}`}>
                        {p.code} {p.name}
                      </Link>
                      {!p.confirmed_version_id && ' (ยังไม่ยืนยัน BOQ)'}
                    </div>
                  ))}
                </div>
              )}

              <LineBatchActions messageIds={b.message_ids} handled={b.handled} canRecord={b.files.some(f => f.url)} />
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
