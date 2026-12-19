import { cn } from '@/lib/utils'

// เวอร์ชันของโปรแกรมที่ build ไว้ (ตั้งใน next.config.ts) ใช้เช็กว่าเครื่องนี้เป็นรุ่นล่าสุดหรือยัง
export const APP_VERSION = process.env.APP_VERSION ?? 'dev'
const COMMIT = process.env.APP_COMMIT ?? ''
const BUILT_AT = process.env.APP_BUILT_AT ?? ''

export function AppVersion({ className }: { className?: string }) {
  return (
    <div className={cn('text-[11px] leading-tight tabular', className)} title={[COMMIT && `commit ${COMMIT}`, BUILT_AT && `build ${BUILT_AT}`].filter(Boolean).join(' · ')}>
      เวอร์ชัน {APP_VERSION}
      {BUILT_AT && <span className="opacity-80"> · {BUILT_AT}</span>}
    </div>
  )
}
