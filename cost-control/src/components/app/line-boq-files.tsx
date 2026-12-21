'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { linkLineToProject } from '@/actions/line-jobs'
import type { BoqVersionType } from '@/lib/types'
import type { JobFile } from '@/lib/line/jobs-load'
import { BoqImportWizard } from './boq-import-wizard'
import { useErrorToast } from './toast'

export interface LineBoqFile extends JobFile {
  set_label: string
}

// งานเพิ่มใน Job เดิมที่แจ้งในไลน์: ไฟล์ BOQ หลายไฟล์ นำเข้าทีละไฟล์เป็นชุดงานเพิ่ม เข้าร่าง VO เดียวกัน แล้วยืนยันครั้งเดียว
export function LineBoqFiles({
  projectId,
  hasConfirmed,
  currentContract,
  initialType,
  noticeId,
  files,
  attachments,
  text,
}: {
  projectId: string
  hasConfirmed: boolean
  currentContract: number
  initialType: BoqVersionType
  noticeId: string
  files: LineBoqFile[]
  attachments: JobFile[]
  text: string
}) {
  const router = useRouter()
  const [active, setActive] = useState<{ id: string; file: File } | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [done, setDone] = useState<string[]>(files.filter(f => f.handled).map(f => f.id))
  const [lastVersion, setLastVersion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useErrorToast(error)
  const left = files.filter(f => !done.includes(f.id))

  async function start(f: LineBoqFile) {
    if (!f.url) return
    setLoading(f.id)
    setError(null)
    try {
      const res = await fetch(f.url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const blob = await res.blob()
      setActive({ id: f.id, file: new File([blob], f.name, { type: f.content_type ?? blob.type }) })
    } catch (e) {
      setError(`ดึงไฟล์จากไลน์ไม่สำเร็จ (${(e as Error).message})`)
    } finally {
      setLoading(null)
    }
  }

  async function imported(fileId: string, versionId: string) {
    setActive(null)
    setDone(d => [...d, fileId])
    setLastVersion(versionId)
    const rest = files.filter(f => f.id !== fileId && !done.includes(f.id))
    // ไฟล์ BOQ ครบแล้ว ผูกข้อความแจ้งและไฟล์อื่น (รูป PO) กับโครงการด้วย งานนี้จะหายจากรายการรอ
    const ids = rest.length ? [fileId] : [fileId, noticeId, ...attachments.map(a => a.id)]
    const res = await linkLineToProject(ids, projectId)
    if (!res.ok) setError(res.error)
    router.refresh()
  }

  async function finish() {
    const res = await linkLineToProject([noticeId, ...attachments.map(a => a.id)], projectId)
    if (!res.ok) setError(res.error)
    else router.push(lastVersion ? `/projects/${projectId}/boq/${lastVersion}` : `/projects/${projectId}?tab=boq`)
  }

  const current = files.find(f => f.id === active?.id)
  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}
      <section className="space-y-3 rounded border border-border bg-card p-4">
        <h2>ไฟล์ BOQ จากไลน์</h2>
        <p className="max-h-32 overflow-y-auto whitespace-pre-line rounded bg-muted/60 p-2 text-sm">{text}</p>
        {files.length === 0 && <p className="text-sm text-muted-foreground">ไม่มีไฟล์ Excel ส่งมากับข้อความนี้ อัปโหลดไฟล์เองด้านล่างได้</p>}
        {files.map(f => {
          const isDone = done.includes(f.id)
          return (
            <div key={f.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-sm">
              <div className="min-w-0">
                <a href={f.url ?? undefined} target="_blank" rel="noreferrer" className="block truncate underline">{f.name}</a>
                <div className="text-xs text-muted-foreground">ชื่อชุด: {f.set_label || '-'}</div>
              </div>
              {isDone ? (
                <span className="text-sm font-semibold text-success-fg">นำเข้าแล้ว</span>
              ) : (
                <Button type="button" size="sm" variant={active?.id === f.id ? 'outline' : 'default'} disabled={!!loading || !f.url || active?.id === f.id} onClick={() => start(f)}>
                  {loading === f.id ? 'กำลังดึงไฟล์' : active?.id === f.id ? 'กำลังนำเข้า' : 'นำเข้าไฟล์นี้'}
                </Button>
              )}
            </div>
          )
        })}
        {attachments.length > 0 && (
          <div className="border-t border-border pt-2 text-sm">
            <span className="text-muted-foreground">ไฟล์อื่นที่ส่งมา (เก็บไว้กับโครงการ): </span>
            {attachments.map(a => (
              <a key={a.id} href={a.url ?? undefined} target="_blank" rel="noreferrer" className="mr-3 underline">{a.name}</a>
            ))}
          </div>
        )}
        {lastVersion && (
          <Alert tone="success">
            นำเข้าแล้ว {done.length} จาก {files.length} ไฟล์ ทุกไฟล์รวมอยู่ในร่าง BOQ งานเพิ่มฉบับเดียว{' '}
            <Link className="underline" href={`/projects/${projectId}/boq/${lastVersion}`}>ตรวจและยืนยัน BOQ</Link>
          </Alert>
        )}
        <div className="flex justify-end">
          <Button type="button" variant={left.length ? 'ghost' : 'default'} onClick={finish}>
            {left.length ? 'ไม่นำเข้าไฟล์ที่เหลือ ปิดงานนี้' : 'เสร็จ ไปตรวจ BOQ'}
          </Button>
        </div>
      </section>

      {active && current && (
        <section className="space-y-2">
          <h2>นำเข้า {current.name}</h2>
          <BoqImportWizard
            key={active.id}
            projectId={projectId}
            hasConfirmed={hasConfirmed}
            initialType={initialType}
            currentContract={currentContract}
            initialFile={active.file}
            suggestedSetLabel={current.set_label}
            onImported={v => imported(active.id, v)}
          />
        </section>
      )}
    </div>
  )
}
