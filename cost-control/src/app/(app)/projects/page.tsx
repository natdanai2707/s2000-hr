import Link from 'next/link'
import { requireUser } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { PageHeader, EmptyState, StatusBadge, Money } from '@/components/app/common'
import { Button } from '@/components/ui/button'
import { formatThaiDate } from '@/lib/date'
import { CloseoutTags } from '@/components/app/closeout-tags'
import { FINISHED_STATUSES, closeoutWarnings, isFinished, type CloseoutFigures } from '@/lib/closeout'
import { SORTS, parseSort, sortProjects, type SortKey } from '@/lib/project/sort'
import { cn } from '@/lib/utils'
import { loadJobInbox } from '@/lib/line/jobs-load'

type Row = { id: string; code: string; name: string; customer_name: string | null; status: string; contract_value: number; start_date: string | null; planned_end_date: string | null; created_at: string; branches: unknown }

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ sort?: string; dir?: string }> }) {
  const params = await searchParams
  const sort = parseSort(params.sort, params.dir)
  const supabase = await createClient()
  const [user, { data: projects }, { data: recv }] = await Promise.all([
    requireUser(),
    supabase
      .from('projects')
      .select('id, code, name, customer_name, status, contract_value, start_date, planned_end_date, created_at, branches(name)')
      .order('created_at', { ascending: false }),
    supabase.from('v_project_receivables').select('*').in('status', FINISHED_STATUSES),
  ])
  const figures = new Map(((recv ?? []) as (CloseoutFigures & { project_id: string })[]).map(r => [r.project_id, r]))
  // แยกกลุ่ม: กำลังดำเนินการ (รวมร่าง) แล้วตามด้วยงานเสร็จแล้ว ป้ายเตือนบอกว่ายังขาดส่งงาน วางบิล หรือรับเงิน
  const rows = sortProjects((projects ?? []) as Row[], sort.key, sort.dir)
  const groups = [
    { title: 'กำลังดำเนินการ', items: rows.filter(p => !isFinished(p.status)) },
    { title: 'งานเสร็จแล้ว', items: rows.filter(p => isFinished(p.status)) },
  ].filter(g => g.items.length > 0)
  // กดปุ่มเรียงที่เลือกอยู่ซ้ำเพื่อสลับมากไปน้อย / น้อยไปมาก
  const sortHref = (key: SortKey) => {
    const def = SORTS.find(x => x.key === key)!.defaultDir
    const dir = key === sort.key ? (sort.dir === 'asc' ? 'desc' : 'asc') : def
    if (key === 'recent' && dir === 'desc') return '/projects'
    return `/projects?sort=${key}${dir === def ? '' : `&dir=${dir}`}`
  }
  const canCreate = ['management', 'admin', 'project_manager'].includes(user.profile.role)
  const lineWaiting = canCreate ? (await loadJobInbox(30)).cards.filter(c => !c.handled).length : 0

  return (
    <div>
      <PageHeader title="โครงการ" actions={canCreate ? <Button asChild><Link href="/projects/new">สร้างโครงการ</Link></Button> : undefined} />
      {lineWaiting > 0 && (
        <Link href="/projects/new" className="mb-4 flex min-h-12 items-center justify-between gap-3 rounded-md border border-border border-l-4 border-l-primary bg-card px-4 py-2 hover:bg-muted/40">
          <span>มีงานแจ้งจากไลน์ <span className="font-bold">{lineWaiting} งาน</span> รอเปิดงานหรือเพิ่ม BOQ</span>
          <span className="shrink-0 text-sm font-semibold text-primary">ดูงานจากไลน์</span>
        </Link>
      )}
      {!projects?.length ? (
        <EmptyState title="ยังไม่มีโครงการ" />
      ) : (
        <div className="space-y-6">
          <nav aria-label="เรียงโครงการ" className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">เรียงตาม</span>
            {SORTS.map(s => {
              const active = s.key === sort.key
              return (
                <Link
                  key={s.key}
                  href={sortHref(s.key)}
                  aria-current={active ? 'true' : undefined}
                  title={active ? 'กดอีกครั้งเพื่อสลับลำดับ' : undefined}
                  className={cn(
                    'inline-flex h-9 items-center gap-1 rounded-full border px-3 text-sm',
                    active ? 'border-foreground bg-foreground font-semibold text-background' : 'border-border bg-card text-foreground/80 hover:bg-muted/60',
                  )}
                >
                  {s.label}
                  {active && <span aria-label={sort.dir === 'asc' ? 'น้อยไปมาก' : 'มากไปน้อย'}>{sort.dir === 'asc' ? '↑' : '↓'}</span>}
                </Link>
              )
            })}
          </nav>
          {groups.map(g => (
            <section key={g.title}>
              <h2 className="mb-2">{g.title} <span className="text-sm font-normal text-muted-foreground">{g.items.length} โครงการ</span></h2>
              <div className="grid gap-3 md:grid-cols-2">
                {g.items.map(p => (
                  <Link key={p.id} href={`/projects/${p.id}`} className="min-w-0 rounded-xl border border-border bg-card p-4 hover:bg-muted/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-muted-foreground">
                          {p.code} · {(p.branches as unknown as { name: string } | null)?.name ?? ''}
                        </div>
                        <div className="font-semibold leading-snug line-clamp-2">{p.name}</div>
                        {p.customer_name && <div className="text-sm text-muted-foreground truncate">{p.customer_name}</div>}
                        {isFinished(p.status) && <CloseoutTags warnings={closeoutWarnings(figures.get(p.id))} className="mt-1.5" />}
                      </div>
                      <StatusBadge kind="project" status={p.status} />
                    </div>
                    <div className="mt-2 flex justify-between text-sm">
                      <span className="text-muted-foreground">มูลค่าสัญญา</span>
                      <Money value={p.contract_value} className="font-medium" />
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">วันที่เริ่ม</span>
                      <span>{p.start_date ? formatThaiDate(p.start_date) : '-'}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">กำหนดเสร็จ</span>
                      <span>{p.planned_end_date ? formatThaiDate(p.planned_end_date) : '-'}</span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
