import Link from 'next/link'
import { requireRole } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PageHeader, EmptyState } from '@/components/app/common'
import { Alert } from '@/components/ui/alert'
import { LINE_ROLES, loadLineGroups, loadLineInbox, type InboxCard, type LineFile } from '@/lib/line/load'
import { createAdminClient } from '@/lib/supabase/admin'
import { LineGroupPurpose } from '@/components/app/line-job-actions'
import { matchProjectByJob } from '@/lib/purchase/job'
import { DOCUMENT_KIND_LABELS } from '@/lib/purchase/document-types'
import type { DocumentKind } from '@/lib/purchase/extract'
import { formatBaht } from '@/lib/format'
import { LineBatchActions, LineAutoRead } from '@/components/app/line-batch-actions'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'
// ปุ่มอ่านเอกสารที่ค้าง (server action) ให้ Claude อ่านหลายใบ ใช้เวลานาน
export const maxDuration = 300

type Tab = 'ready' | 'pending' | 'outside' | 'nocode' | 'check' | 'done'
const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'ready', label: 'งานในระบบ', hint: 'เลขงานตรงกับโครงการที่ยืนยัน BOQ แล้ว กดบันทึกได้เลย' },
  { key: 'pending', label: 'รอยืนยัน BOQ', hint: 'เลขงานตรงกับโครงการในระบบ แต่ยังยืนยัน BOQ ไม่เสร็จ' },
  { key: 'outside', label: 'งานนอกระบบ', hint: 'มีเลขงาน แต่ยังไม่ได้เปิดโครงการในระบบ' },
  { key: 'nocode', label: 'ไม่มีเลขงาน', hint: 'เอกสารและข้อความไม่มีเลขงาน ตรวจเองว่าเป็นงานไหน' },
  { key: 'check', label: 'ต้องตรวจเอง', hint: 'เอกสารที่ยังอ่านไม่เสร็จ อ่านไม่ออก หรือเป็น PR และใบเสนอราคาที่ยังไม่เจอใบสั่งซื้อ' },
  { key: 'done', label: 'จัดการแล้ว', hint: 'บันทึกแล้วหรือกดข้ามไว้' },
]

const fmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const kindLabel = (k: string | null) => (k && k in DOCUMENT_KIND_LABELS ? DOCUMENT_KIND_LABELS[k as DocumentKind] : 'เอกสาร')

type Project = { project_id: string; code: string; name: string; confirmed_version_id: string | null }

function Thumbs({ files }: { files: LineFile[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {files.map(f => (
        <a key={f.id} href={f.url ?? undefined} target="_blank" rel="noreferrer" title={f.error ?? f.name} className="block w-20">
          {f.url && f.content_type?.startsWith('image/') ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.url} alt={f.name} className="h-24 w-20 rounded border border-border bg-muted object-cover" loading="lazy" />
          ) : (
            <span className="flex h-24 w-20 items-center justify-center break-all rounded border border-border bg-muted p-1 text-center text-[11px] text-muted-foreground">{f.url ? f.name : 'ดึงไฟล์ไม่สำเร็จ'}</span>
          )}
          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
            {kindLabel(f.doc_kind)}
            {f.doc_page ? ` ${f.doc_page}` : ''}
          </span>
        </a>
      ))}
    </div>
  )
}

export default async function LineInboxPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireRole([...LINE_ROLES])
  const isBoss = user.profile.role === 'management' || user.profile.role === 'admin'
  const { tab: tabParam } = await searchParams
  const tab: Tab = TABS.some(t => t.key === tabParam) ? (tabParam as Tab) : 'ready'
  const supabase = await createClient()
  const [{ cards, configured, documents, unread }, { data: projects }, lineGroups] = await Promise.all([
    loadLineInbox(30),
    supabase.from('v_project_summary').select('project_id, code, name, confirmed_version_id').in('status', ['draft', 'active', 'closing']),
    isBoss ? loadLineGroups(createAdminClient()) : Promise.resolve(null),
  ])
  const all = (projects ?? []) as Project[]
  const jobProjects = all.map(p => ({ id: p.project_id, code: p.code, name: p.name }))

  const classify = (c: InboxCard): { tab: Tab; matched: Project[] } => {
    const refs = [c.doc_job, ...c.job_codes].filter((x): x is string => !!x)
    const ids = [...new Set(refs.map(r => matchProjectByJob(r, jobProjects)).filter((id): id is string => !!id))]
    const matched = ids.map(id => all.find(p => p.project_id === id)!)
    if (c.handled) return { tab: 'done', matched }
    if (c.kind !== 'purchase') return { tab: 'check', matched }
    if (!c.job_codes.length && !c.doc_job) return { tab: 'nocode', matched }
    if (matched.some(p => p.confirmed_version_id)) return { tab: 'ready', matched }
    if (matched.length) return { tab: 'pending', matched }
    return { tab: 'outside', matched }
  }
  const rows = cards.map(c => ({ c, ...classify(c) }))
  const counts = Object.fromEntries(TABS.map(t => [t.key, rows.filter(r => r.tab === t.key).length])) as Record<Tab, number>
  const shown = rows.filter(r => r.tab === tab)

  return (
    <div className="max-w-4xl">
      <PageHeader title="เอกสารจากไลน์" subtitle="เอกสารที่จัดซื้อส่งเข้ากลุ่มไลน์ 30 วันล่าสุด จัดชุดตามเลขที่ใบสั่งซื้อ แนบ PR ใบเสนอราคา และข้อความขออนุมัติที่ตรงกันให้แล้ว" />
      {!configured && <Alert tone="warning">ยังไม่ได้สร้างตารางรับข้อความจากไลน์ ให้รัน SQL 0022 ใน Supabase ก่อน</Alert>}
      {configured && !documents && <Alert tone="warning">ยังไม่ได้รัน SQL 0023 ระบบจึงยังจัดชุดตามเอกสารไม่ได้</Alert>}
      {documents && unread > 0 && <LineAutoRead unread={unread} />}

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
          {shown.map(({ c, matched }) => (
            <section key={c.key} className="space-y-3 rounded-md border border-border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-muted-foreground">
                    {c.kind === 'unread' ? 'กำลังอ่านเอกสาร' : kindLabel(c.doc_kind)}
                    {c.doc_no ? ` · ${c.doc_no}` : ''} · {c.sender_name ?? 'ไม่ทราบชื่อ'} · {fmt.format(new Date(c.start))}
                    {c.group_name ? ` · ${c.group_name}` : ''}
                  </div>
                  <div className="truncate text-base font-bold">{c.supplier ?? (c.kind === 'unread' ? 'รอ Claude อ่าน' : 'ไม่ทราบผู้ขาย')}</div>
                  {c.total != null && <div className="text-sm tabular-nums">{formatBaht(c.total)}</div>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(c.job_codes.length ? c.job_codes : c.doc_job ? [c.doc_job] : []).map(code => {
                    const p = matched.find(m => matchProjectByJob(code, [{ id: m.project_id, code: m.code, name: m.name }]))
                    return (
                      <span key={code} className={cn('rounded-sm px-2 py-0.5 text-xs font-bold', p?.confirmed_version_id ? 'bg-success-bg text-success-fg' : p ? 'bg-warning-bg text-warning-fg' : 'bg-muted text-muted-foreground')}>
                        {code}
                      </span>
                    )
                  })}
                </div>
              </div>

              {c.text && <p className="max-h-40 overflow-y-auto whitespace-pre-line rounded bg-muted/60 p-2 text-sm">{c.text}</p>}

              <Thumbs files={c.main} />
              {c.supporting.length > 0 && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-muted-foreground">เอกสารประกอบ {c.supporting.length} ใบ (ไม่นับเป็นรายการซื้อ)</div>
                  <Thumbs files={c.supporting} />
                </div>
              )}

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

              <LineBatchActions messageIds={c.file_ids} handled={c.handled} canRecord={c.kind !== 'unread' && c.main.some(f => f.url)} />
            </section>
          ))}
        </div>
      )}
      {lineGroups && lineGroups.groups.some(g => !g.left_at) && (
        <details className="mt-8 rounded-md border border-border bg-card" open={lineGroups.groups.some(g => !g.left_at && !g.purpose)}>
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-semibold">กลุ่มไลน์ที่บอทอยู่</summary>
          <div className="space-y-2 border-t border-border p-3">
            <p className="text-sm text-muted-foreground">
              กลุ่มแจ้งเปิดงาน: ข้อความแจ้งเปิด Job ไฟล์ BOQ และ PO ลูกค้า ไปขึ้นที่หน้าสร้างโครงการ ไม่เข้าหน้านี้
              {!lineGroups.purposes && ' (ต้องรัน SQL 0024 ก่อนจึงตั้งได้)'}
            </p>
            {lineGroups.groups.filter(g => !g.left_at).map(g => (
              <div key={g.group_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                <span className="min-w-0 truncate">
                  {g.name ?? 'ไม่ทราบชื่อกลุ่ม'}
                </span>
                <LineGroupPurpose groupId={g.group_id} purpose={g.purpose} />
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
