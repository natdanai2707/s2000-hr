'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { setLineGroupPurpose, skipLineJob } from '@/actions/line-jobs'
import { useToast } from './toast'

/** ข้ามงานที่แจ้งในไลน์ หรือย้อนกลับเป็นรอเปิด */
export function LineJobSkip({ ids, skipped }: { ids: string[]; skipped: boolean }) {
  const [pending, start] = useTransition()
  const router = useRouter()
  const toast = useToast()
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await skipLineJob(ids, !skipped)
          if (!res.ok) toast.show({ tone: 'danger', message: res.error })
          else router.refresh()
        })
      }
    >
      {skipped ? 'ย้ายกลับไปรอเปิด' : 'ข้าม'}
    </Button>
  )
}

/** ตั้งว่ากลุ่มไลน์ใช้ทำอะไร กลุ่มเปิดงานไม่ส่งไฟล์เข้ากล่องจัดซื้อ */
export function LineGroupPurpose({ groupId, purpose }: { groupId: string; purpose: string | null }) {
  const initial = purpose === 'jobs' || purpose === 'purchase' ? purpose : ''
  const [value, setValue] = useState(initial)
  const [pending, start] = useTransition()
  const router = useRouter()
  const toast = useToast()
  return (
    <Select
      aria-label="หน้าที่ของกลุ่ม"
      className="w-auto"
      value={value}
      disabled={pending}
      onChange={e => {
        const next = e.target.value as 'jobs' | 'purchase' | ''
        if (!next) return
        setValue(next)
        start(async () => {
          const res = await setLineGroupPurpose(groupId, next)
          if (!res.ok) {
            setValue(initial)
            toast.show({ tone: 'danger', message: res.error })
          } else router.refresh()
        })
      }}
    >
      {!initial && <option value="">ยังไม่ได้เลือก (นับเป็นกลุ่มจัดซื้อ)</option>}
      <option value="purchase">กลุ่มจัดซื้อ</option>
      <option value="jobs">กลุ่มแจ้งเปิดงาน</option>
    </Select>
  )
}
