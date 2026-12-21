import Link from 'next/link'
import { Button } from '@/components/ui/button'
import type { JobInboxCard } from '@/lib/line/jobs-load'
import { LineJobSkip } from './line-job-actions'

const fmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// งานที่แจ้งเปิดในกลุ่มไลน์ รอเปิดในระบบ กดเปิดแล้วระบบกรอกข้อความและอ่าน BOQ ให้
export function LineJobList({ cards }: { cards: JobInboxCard[] }) {
  const waiting = cards.filter(c => !c.handled)
  const done = cards.filter(c => c.handled).slice(0, 10)
  if (!cards.length) return null
  return (
    <section className="mb-6 space-y-2">
      <h2>
        งานแจ้งเปิดจากไลน์ <span className="text-sm font-normal text-muted-foreground">{waiting.length ? `รอเปิด ${waiting.length} งาน` : 'เปิดครบแล้ว'}</span>
      </h2>
      {waiting.map(c => (
        <div key={c.key} className="space-y-2 rounded-md border border-border border-l-4 border-l-primary bg-card p-3">
          <div className="text-xs text-muted-foreground">
            {c.sender_name ?? 'ไม่ทราบชื่อ'} · {fmt.format(new Date(c.sent_at))}
            {c.group_name ? ` · ${c.group_name}` : ''}
          </div>
          <div>
            <span className="font-bold">{c.code}</span> <span className="font-semibold">{c.name}</span>
            {c.customer_hint && <span className="text-muted-foreground"> ({c.customer_hint})</span>}
          </div>
          {c.people.length > 0 && <div className="text-sm text-muted-foreground">{c.people.map(p => `${p.label} ${p.name}`).join(' · ')}</div>}
          <div className="text-sm">
            {c.files.length === 0
              ? <span className="text-muted-foreground">ยังไม่มีไฟล์ตามมา</span>
              : c.files.map(f => (
                  <a key={f.id} href={f.url ?? undefined} target="_blank" rel="noreferrer" className="mr-3 inline-block max-w-full truncate align-bottom underline">
                    {f.spreadsheet ? 'BOQ ' : f.doc_kind === 'purchase_order' ? 'PO ' : ''}{f.name}
                  </a>
                ))}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <LineJobSkip ids={[c.notice_id]} skipped={false} />
            <Button asChild size="sm">
              <Link href={`/projects/new?line=${c.key}`}>เปิดงานนี้</Link>
            </Button>
          </div>
        </div>
      ))}
      {done.length > 0 && (
        <details className="rounded-md border border-border bg-card">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm text-muted-foreground">เปิดแล้วหรือข้ามแล้ว {done.length} งานล่าสุด</summary>
          <div className="divide-y divide-border border-t border-border">
            {done.map(c => (
              <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {c.code} {c.name}
                </span>
                {c.project_id ? (
                  <Link className="text-primary underline" href={`/projects/${c.project_id}`}>ไปหน้าโครงการ</Link>
                ) : (
                  <LineJobSkip ids={[c.notice_id]} skipped />
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  )
}
