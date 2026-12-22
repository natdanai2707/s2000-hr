'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { Settings } from '@/lib/types'
import type { ActionResult } from '@/actions/types'
import { DOCUMENT_KIND_LABELS, isSupportingDocument, type PurchaseDocumentResult } from '@/lib/purchase/document-types'
import type { LineFile, LineSource } from '@/lib/line/load'
import { jpegsToPdf, type JpegPage } from '@/lib/pdf/jpeg-pdf'
import { markLineBatch } from '@/actions/line'
import { useOnline } from '@/lib/hooks/use-online'
import { newClientRef } from '@/lib/offline/queue'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Alert } from '@/components/ui/alert'
import { PrForm, PendingBoqNotice, type PendingProject, type PrFormProject } from './pr-form'
import { matchProjectByJob } from '@/lib/purchase/job'
import { PurchaseDocumentPicker, PurchaseDocumentSummary, prepareFile } from './purchase-document-reader'
import { useToast } from './toast'
import { cn } from '@/lib/utils'

// วาดรูปลง canvas เป็น JPEG ขนาดไม่เกิน 2000px สำหรับรวมเป็นหน้า PDF
async function jpegPage(blob: Blob): Promise<JpegPage> {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const jpg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!jpg) throw new Error('no jpeg')
  return { bytes: new Uint8Array(await jpg.arrayBuffer()), width: canvas.width, height: canvas.height }
}

type BadgeTone = 'info' | 'success' | 'warning' | 'danger' | 'done'
const BADGE: Record<BadgeTone, string> = {
  info: 'bg-brand-tint text-primary',
  success: 'bg-success-bg text-success-fg',
  warning: 'bg-warning-bg text-warning-fg',
  danger: 'bg-danger-bg text-danger-fg',
  done: 'bg-muted text-muted-foreground',
}
const CARD_EDGE: Record<BadgeTone, string> = {
  info: 'border-l-[#93a5d1]',
  success: 'border-l-status-normal',
  warning: 'border-l-status-watch',
  danger: 'border-l-status-alert',
  done: 'border-l-input',
}

// ป้ายสถานะของเอกสารแต่ละใบ ดูแวบเดียวรู้ว่าใบไหนบันทึกได้เลย ใบไหนต้องตรวจ
function docBadge(d: ViewEntry): { label: string; tone: BadgeTone } {
  if (d.status === 'queued') return { label: 'รอคิว', tone: 'info' }
  if (d.status === 'reading') return { label: 'กำลังอ่าน', tone: 'info' }
  if (d.status === 'saved') return { label: 'บันทึกแล้ว', tone: 'done' }
  if (d.status === 'error') return { label: 'อ่านไม่สำเร็จ', tone: 'danger' }
  if (d.support) return { label: `เอกสารประกอบ${d.result?.document_kind ? ` · ${DOCUMENT_KIND_LABELS[d.result.document_kind]}` : ''}`, tone: 'done' }
  if (d.status === 'unassigned') return { label: 'เลือกโครงการ', tone: 'warning' }
  if (d.dupes > 0) return { label: 'ซ้ำหรือแก้ไข', tone: 'danger' }
  const r = d.result
  const checks = (r?.issues.length ?? 0) + (r?.lines.filter(l => !l.boq_item_id).length ?? 0) + (r?.read_error ? 1 : 0)
  return checks ? { label: `ต้องตรวจ ${checks} จุด`, tone: 'warning' } : { label: 'พร้อมบันทึก', tone: 'success' }
}

type Status = 'queued' | 'reading' | 'ready' | 'unassigned' | 'error' | 'saved'

interface DocEntry {
  key: string
  name: string
  file: File
  status: Status
  result: PurchaseDocumentResult | null
  error: string | null
  saved: { id: string; pr_no: string } | null
  pick: string // โครงการที่ผู้ใช้เลือกเมื่อระบบหาจากเลขงานไม่ได้
  dupes: number // ใบเดิมที่อาจซ้ำกับใบนี้
  keep: boolean // ผู้ใช้สั่งให้บันทึกใบนี้ แม้เป็น PR หรือใบเสนอราคาที่แนบประกอบ
}

type ViewEntry = DocEntry & { support: boolean }

// อ่านพร้อมกันได้ไม่เกินเท่านี้ใบ ที่เหลือรอคิว
const PARALLEL = 3

// หน้าบันทึกการสั่งซื้อ: แนบเอกสารได้หลายใบพร้อมกัน คละงานได้ แต่ละใบเป็นหนึ่งรายการสั่งซื้อของโครงการตามเลข JOB
// ไม่ได้แนบเอกสาร ใช้ฟอร์มกรอกเองตามเดิม
export function PurchaseEntry({
  projects,
  pendingProjects = [],
  suppliers,
  settings,
  initialProjectId,
  directMode,
  lineSource = null,
}: {
  projects: PrFormProject[]
  pendingProjects?: PendingProject[]
  suppliers: { id: string; name: string }[]
  settings: Settings
  initialProjectId: string | null
  directMode: boolean
  lineSource?: LineSource | null
}) {
  const online = useOnline()
  const [docs, setDocs] = useState<DocEntry[]>([])
  const toast = useToast()
  const slots = useRef(PARALLEL)
  const waiting = useRef<(() => void)[]>([])

  const patch = (key: string, p: Partial<DocEntry>) => setDocs(ds => ds.map(d => (d.key === key ? { ...d, ...p } : d)))

  async function acquire() {
    if (slots.current > 0) {
      slots.current--
      return
    }
    await new Promise<void>(resolve => waiting.current.push(resolve))
  }
  function release() {
    const next = waiting.current.shift()
    if (next) next()
    else slots.current++
  }

  // อ่านผ่าน Route Handler ให้หลายใบอ่านพร้อมกันได้ และไม่ขวางปุ่มบันทึกของใบที่อ่านเสร็จแล้ว
  // ผลอ่านแต่ละใบเด้งที่มุมขวาล่าง พร้อมปุ่มพาไปที่การ์ดของใบนั้น ไม่ต้องเลื่อนหาเอง
  function announce(entry: { key: string; name: string }, tone: 'danger' | 'warning' | 'success', message: string) {
    toast.show({
      tone,
      message: `${entry.name}: ${message}`,
      action: { label: 'ดู', onClick: () => document.getElementById(`doc-${entry.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
    })
  }

  async function read(entry: { key: string; name: string; file: File }, projectId: string | null, doc: PurchaseDocumentResult['unassigned_doc']) {
    await acquire()
    patch(entry.key, { status: 'reading', error: null })
    try {
      const fd = new FormData()
      fd.append('file', entry.file)
      fd.append('candidate_ids', JSON.stringify(projects.map(p => p.id)))
      if (projectId) fd.append('project_id', projectId)
      if (doc) fd.append('doc', JSON.stringify(doc))
      const res = await fetch('/api/purchase-documents', { method: 'POST', body: fd })
      const json = (await res.json().catch(() => null)) as ActionResult<PurchaseDocumentResult> | null
      if (!json) {
        const msg = `อ่านไม่สำเร็จ (HTTP ${res.status}) ลองใหม่อีกครั้ง`
        patch(entry.key, { status: 'error', error: msg })
        announce(entry, 'danger', msg)
      } else if (!json.ok) {
        patch(entry.key, { status: 'error', error: json.error })
        announce(entry, 'danger', json.error)
      } else {
        const r = json.data
        patch(entry.key, { status: r.project_id ? 'ready' : 'unassigned', result: r })
        const unmatched = r.lines.filter(l => !l.boq_item_id).length
        if (r.read_error) announce(entry, 'warning', r.read_error)
        else if (!r.project_id) announce(entry, 'warning', 'หาโครงการจากเลขงานไม่เจอ เลือกโครงการให้ใบนี้')
        else if (r.issues.length) announce(entry, 'warning', `ตัวเลขในเอกสารไม่ตรงกัน ${r.issues.length} จุด ตรวจกับเอกสารจริง`)
        else if (unmatched) announce(entry, 'warning', `ยังไม่ได้จับคู่ BOQ ${unmatched} บรรทัด`)
        else announce(entry, 'success', `อ่านเสร็จ ${r.lines.length} รายการ`)
      }
    } catch {
      patch(entry.key, { status: 'error', error: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง' })
      announce(entry, 'danger', 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง')
    } finally {
      release()
    }
  }

  async function addFiles(files: File[]) {
    const prepared = await Promise.all(files.map(prepareFile))
    const entries: DocEntry[] = prepared.map((file, i) => ({
      key: newClientRef(),
      name: files[i].name || `เอกสาร ${i + 1}`,
      file,
      status: 'queued',
      result: null,
      error: null,
      saved: null,
      pick: '',
      dupes: 0,
      keep: false,
    }))
    setDocs(ds => [...ds, ...entries])
    for (const e of entries) void read(e, null, null)
  }

  // เปิดจากกล่องไลน์: ดึงไฟล์ในชุดมาอ่านทันที ไม่ต้องดาวน์โหลดแล้วแนบเอง
  // ใบสั่งซื้อหลายหน้า (รูปแยกแต่เลขที่เดียวกัน) รวมเป็น PDF ไฟล์เดียว อ่านและบันทึกเป็นรายการเดียว
  // PR และใบเสนอราคาที่แนบประกอบไม่ส่งให้ Claude อ่าน แสดงไว้ให้ดูเทียบเท่านั้น
  const loaded = useRef(false)
  const [lineError, setLineError] = useState<string | null>(null)
  const lineMain = lineSource ? (lineSource.main.length ? lineSource.main : lineSource.supporting) : []
  const lineSupporting = lineSource && lineSource.main.length ? lineSource.supporting : []
  const [fetching, setFetching] = useState(lineMain.length > 0)
  useEffect(() => {
    if (!lineSource || loaded.current) return
    loaded.current = true
    void (async () => {
      let failed = 0
      const fetched: { meta: LineFile; blob: Blob }[] = []
      for (const f of lineMain) {
        try {
          if (!f.url) throw new Error('no url')
          const res = await fetch(f.url)
          if (!res.ok) throw new Error(String(res.status))
          fetched.push({ meta: f, blob: await res.blob() })
        } catch {
          failed++
        }
      }
      const groups = new Map<string, typeof fetched>()
      for (const x of fetched) {
        const key = x.meta.doc_no && x.blob.type.startsWith('image/') ? `no:${x.meta.doc_no.replace(/\W+/g, '')}` : `id:${x.meta.id}`
        groups.set(key, [...(groups.get(key) ?? []), x])
      }
      const files: File[] = []
      for (const g of groups.values()) {
        if (g.length > 1) {
          try {
            const pages = await Promise.all([...g].sort((a, b) => (a.meta.doc_page ?? '').localeCompare(b.meta.doc_page ?? '')).map(x => jpegPage(x.blob)))
            const pdf = jpegsToPdf(pages)
            files.push(new File([pdf.buffer as ArrayBuffer], `${(g[0].meta.doc_no ?? 'document').replace(/[^\p{L}\p{N}-]+/gu, '_')}.pdf`, { type: 'application/pdf' }))
            continue
          } catch {
            // รวมไม่ได้ อ่านทีละหน้าแทน
          }
        }
        for (const x of g) files.push(new File([x.blob], x.meta.name, { type: x.meta.content_type ?? x.blob.type }))
      }
      if (failed) setLineError(`ดึงไฟล์จากไลน์ไม่สำเร็จ ${failed} ไฟล์ ดาวน์โหลดจากไลน์แล้วแนบเองแทน`)
      if (files.length) await addFiles(files)
      setFetching(false)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineSource])

  const router = useRouter()
  const [marking, startMark] = useTransition()
  const markDone = () =>
    startMark(async () => {
      if (!lineSource) return
      const res = await markLineBatch(lineSource.message_ids, true)
      if (!res.ok) toast.show({ tone: 'danger', message: res.error })
      else router.push('/line')
    })

  // PR ใบเสนอราคา ใบส่งของ ที่แนบมากับใบสั่งซื้อ เป็นเอกสารประกอบ ไม่บันทึกเป็นรายการสั่งซื้อซ้ำ
  const view: ViewEntry[] = docs.map(d => ({
    ...d,
    support:
      !d.keep &&
      (d.status === 'ready' || d.status === 'unassigned') &&
      isSupportingDocument(
        d.result?.document_kind ?? null,
        docs.filter(o => o.key !== d.key).map(o => o.result?.document_kind ?? null),
      ),
  }))
  const remove = (key: string) => setDocs(ds => ds.filter(d => d.key !== key))
  const savedCount = docs.filter(d => d.status === 'saved').length
  const supportCount = view.filter(d => d.support).length
  const busy = docs.filter(d => d.status === 'queued' || d.status === 'reading').length

  // บันทึกครบทุกใบแล้ว ย้ายชุดนี้ไปจัดการแล้วเอง ไม่ต้องกดปุ่ม
  const autoMarked = useRef(false)
  const allDone = !!lineSource && !lineSource.handled && busy === 0 && savedCount > 0 && savedCount + supportCount === docs.length
  useEffect(() => {
    if (!allDone || autoMarked.current || !lineSource) return
    autoMarked.current = true
    void markLineBatch(lineSource.message_ids, true).then(res => {
      if (res.ok) toast.show({ tone: 'success', message: 'บันทึกครบแล้ว ย้ายชุดนี้ไปที่จัดการแล้ว' })
      else autoMarked.current = false
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDone])

  const lineBar = lineSource && (
    <section className="space-y-2 rounded-md border border-border bg-card p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="text-sm">
          <div className="font-semibold">ข้อความจากไลน์ · {lineSource.sender_name ?? 'ไม่ทราบชื่อ'}</div>
          <div className="text-xs text-muted-foreground">
            {new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(lineSource.sent_at))} · เอกสาร {lineMain.length} หน้า{lineSupporting.length ? ` · เอกสารประกอบ ${lineSupporting.length}` : ''}
            {lineSource.handled ? ' · จัดการแล้ว' : ''}
          </div>
        </div>
        <Button type="button" size="sm" variant={busy === 0 && docs.length > 0 && savedCount + supportCount === docs.length ? 'default' : 'outline'} disabled={marking || lineSource.handled} onClick={markDone}>
          ทำเครื่องหมายว่าเสร็จแล้ว
        </Button>
      </div>
      {lineSource.text && <p className="max-h-48 overflow-y-auto whitespace-pre-line rounded bg-muted/60 p-2 text-sm">{lineSource.text}</p>}
      {lineSupporting.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-muted-foreground">เอกสารประกอบ ไม่นับเป็นรายการซื้อ กดเพื่อเปิดดูเทียบ</div>
          <div className="flex flex-wrap gap-2">
            {lineSupporting.map(f => (
              <a key={f.id} href={f.url ?? undefined} target="_blank" rel="noreferrer" className="block w-16">
                {f.url && f.content_type?.startsWith('image/') ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt={f.name} className="h-20 w-16 rounded border border-border bg-muted object-cover" />
                ) : (
                  <span className="flex h-20 w-16 items-center justify-center break-all rounded border border-border bg-muted p-1 text-center text-[10px] text-muted-foreground">{f.name}</span>
                )}
                <span className="block truncate text-[11px] text-muted-foreground">{f.doc_kind ? DOCUMENT_KIND_LABELS[f.doc_kind as keyof typeof DOCUMENT_KIND_LABELS] ?? 'เอกสาร' : 'เอกสาร'}</span>
              </a>
            ))}
          </div>
        </div>
      )}
      {lineError && <Alert tone="warning">{lineError}</Alert>}
    </section>
  )

  if (!online) {
    return <PrForm projects={projects} pendingProjects={pendingProjects} suppliers={suppliers} settings={settings} initialProjectId={initialProjectId} directMode={directMode} />
  }

  return (
    <div className="space-y-4">
      {lineBar}
      <PurchaseDocumentPicker onFiles={files => void addFiles(files)} count={docs.length} />
      {docs.length > 0 && pendingProjects.length > 0 && <PendingBoqNotice projects={pendingProjects} />}

      {fetching && docs.length === 0 ? (
        <div className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">กำลังดึงไฟล์จากไลน์</div>
      ) : docs.length === 0 ? (
        <PrForm projects={projects} pendingProjects={pendingProjects} suppliers={suppliers} settings={settings} initialProjectId={initialProjectId} directMode={directMode} />
      ) : (
        <>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-semibold">เอกสาร {docs.length} ใบ</span>
              <span className="text-muted-foreground">
                อ่านแล้ว {docs.length - busy}{busy ? ` · กำลังอ่าน ${busy}` : ''} · บันทึกแล้ว {savedCount}{supportCount ? ` · เอกสารประกอบ ${supportCount}` : ''}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-border" aria-hidden="true">
              <div className="h-full bg-primary transition-all" style={{ width: `${((docs.length - busy) / docs.length) * 100}%` }} />
            </div>
            {busy === 0 && (
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="ghost" onClick={() => setDocs([])}>
                  {savedCount + supportCount === docs.length ? 'เริ่มชุดใหม่' : 'ล้างทั้งหมด'}
                </Button>
              </div>
            )}
          </div>

          {view.map((d, idx) => (
            <section key={d.key} id={`doc-${d.key}`} aria-busy={d.status === 'queued' || d.status === 'reading'} className={cn('scroll-mt-16 space-y-3 rounded-md border border-l-4 border-border bg-card p-3', CARD_EDGE[docBadge(d).tone])}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs text-muted-foreground">ใบที่ {idx + 1}{d.result?.document_no ? ` · ${d.result.document_no}` : ''}</div>
                  <div className="truncate text-base font-bold">{d.result?.supplier_name || d.name}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className={cn('whitespace-nowrap rounded-sm px-2 py-0.5 text-xs font-bold', BADGE[docBadge(d).tone])}>{docBadge(d).label}</span>
                  {(d.status === 'ready' || d.status === 'unassigned' || d.status === 'error') && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => remove(d.key)}>
                      ลบ
                    </Button>
                  )}
                </div>
              </div>

              {(d.status === 'queued' || d.status === 'reading') && (
                <div className="space-y-2">
                  <div className="h-3.5 w-3/5 animate-pulse rounded bg-border" />
                  <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-2/5 animate-pulse rounded bg-muted" />
                  <p className="text-[13px] text-muted-foreground">{d.status === 'queued' ? 'รอคิวอ่าน' : 'กำลังอ่าน ใช้เวลาประมาณ 30 วินาทีถึง 1 นาที บันทึกใบอื่นระหว่างรอได้'}</p>
                </div>
              )}

              {d.status === 'saved' && d.saved && (
                <Alert tone="success">
                  บันทึกแล้ว <Link className="underline" href={`/pr/${d.saved.id}`}>{d.saved.pr_no}</Link>
                </Alert>
              )}

              {d.support && d.result && (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    ใบนี้เป็น{d.result.document_kind ? DOCUMENT_KIND_LABELS[d.result.document_kind] : 'เอกสาร'}ที่แนบมาประกอบใบสั่งซื้อในชุดเดียวกัน ระบบไม่นับเป็นรายการสั่งซื้อ เพื่อไม่ให้ต้นทุนซ้ำ
                  </p>
                  <details className="rounded border border-border p-2 text-sm">
                    <summary className="cursor-pointer select-none text-muted-foreground">ดูรายละเอียดที่อ่านได้</summary>
                    <div className="mt-2">
                      <PurchaseDocumentSummary result={d.result} />
                    </div>
                  </details>
                  <div className="flex justify-end">
                    <Button type="button" size="sm" variant="ghost" onClick={() => patch(d.key, { keep: true })}>
                      บันทึกใบนี้เป็นรายการสั่งซื้อด้วย
                    </Button>
                  </div>
                </div>
              )}

              {!d.support && (d.status === 'error' || d.status === 'unassigned') && (
                <div className="space-y-3">
                  {d.status === 'error' && <Alert tone="danger">{d.error}</Alert>}
                  {d.status === 'unassigned' && d.result && <PurchaseDocumentSummary result={d.result} />}
                  {d.status === 'unassigned' && d.result && (() => {
                    const id = matchProjectByJob(d.result.job_reference, pendingProjects)
                    const p = pendingProjects.find(x => x.id === id)
                    return p ? (
                      <Alert tone="warning">
                        เลขงานในเอกสารตรงกับ {p.code} {p.name} แต่งานนี้ยังไม่ยืนยัน BOQ จึงบันทึกซื้อไม่ได้{' '}
                        <Link className="font-semibold underline" href={p.draft_version_id ? `/projects/${p.id}/boq/${p.draft_version_id}` : `/projects/${p.id}/boq/import`}>
                          {p.draft_version_id ? 'ไปยืนยัน BOQ' : 'ไปนำเข้า BOQ'}
                        </Link>
                      </Alert>
                    ) : null
                  })()}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Select value={d.pick} onChange={e => patch(d.key, { pick: e.target.value })} className="sm:flex-1">
                      <option value="">{d.status === 'error' ? 'อ่านใหม่โดยให้ระบบหาโครงการ' : 'เลือกโครงการ'}</option>
                      {projects.map(p => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
                    </Select>
                    <Button
                      type="button"
                      disabled={d.status === 'unassigned' && !d.pick}
                      onClick={() => void read(d, d.pick || null, d.status === 'unassigned' ? d.result?.unassigned_doc ?? null : null)}
                    >
                      {d.status === 'unassigned' ? 'ใช้โครงการนี้' : 'อ่านใหม่'}
                    </Button>
                  </div>
                </div>
              )}

              {!d.support && d.status === 'ready' && d.result && (
                <>
                  <PurchaseDocumentSummary result={d.result} />
                  <PrForm
                    projects={projects}
                    suppliers={suppliers}
                    settings={settings}
                    initialProjectId={null}
                    directMode={directMode}
                    initialDocument={d.result}
                    onSaved={pr => patch(d.key, { status: 'saved', saved: pr, dupes: 0 })}
                    onDuplicates={n => {
                      patch(d.key, { dupes: n })
                      if (n) announce(d, 'danger', `พบใบเดิมที่ตรงกัน ${n} ใบ ตรวจว่าเป็นใบซ้ำหรือฉบับแก้ไขก่อนบันทึก`)
                    }}
                  />
                </>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  )
}
