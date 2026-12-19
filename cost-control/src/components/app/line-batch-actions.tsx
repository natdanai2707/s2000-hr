'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { identifyPendingLine, markLineBatch } from '@/actions/line'
import { useToast } from './toast'

export function LineBatchActions({ messageIds, handled, canRecord }: { messageIds: string[]; handled: boolean; canRecord: boolean }) {
  const [pending, start] = useTransition()
  const router = useRouter()
  const toast = useToast()
  const mark = (value: boolean) =>
    start(async () => {
      const res = await markLineBatch(messageIds, value)
      if (!res.ok) toast.show({ tone: 'danger', message: res.error })
      else router.refresh()
    })

  if (handled) {
    return (
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => mark(false)}>
          ย้ายกลับไปรอจัดการ
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => mark(true)}>
        ข้าม
      </Button>
      {canRecord && (
        <Button asChild size="sm">
          <Link href={`/pr/new?line=${messageIds.join(',')}`}>บันทึกการสั่งซื้อ</Link>
        </Button>
      )}
    </div>
  )
}

// เอกสารที่บอทยังอ่านไม่ทัน ให้ Claude อ่านต่อเมื่อเปิดหน้านี้ แล้วโหลดหน้าใหม่ให้เห็นชุดที่จัดแล้ว
export function LineAutoRead({ unread }: { unread: number }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const left = useRef(unread)
  useEffect(() => {
    left.current = unread
  }, [unread])
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      // อ่านทีละไม่เกิน 8 ใบ ใบที่บอทกำลังอ่านอยู่จะไม่ถูกอ่านซ้ำ รอสักครู่แล้วโหลดใหม่
      for (let round = 0; round < 15 && left.current > 0; round++) {
        const res = await identifyPendingLine().catch(() => null)
        if (!res || !res.ok) {
          setError(res && !res.ok ? res.error : 'อ่านเอกสารไม่สำเร็จ ลองโหลดหน้าใหม่')
          return
        }
        if (res.data === 0) await new Promise(r => setTimeout(r, 8000))
        router.refresh()
      }
    })()
  }, [router])
  return <p className="mb-3 rounded border border-border bg-brand-tint px-3 py-2 text-sm text-primary">{error ?? `กำลังให้ Claude อ่านเอกสาร ${unread} ใบ จัดชุดเสร็จแล้วจะขึ้นเอง`}</p>
}
