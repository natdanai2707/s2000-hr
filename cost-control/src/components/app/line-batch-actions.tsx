'use client'

import { useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { markLineBatch } from '@/actions/line'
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
