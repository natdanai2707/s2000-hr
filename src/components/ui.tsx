'use client'

import { useRouter, usePathname } from 'next/navigation'
import { ButtonHTMLAttributes, ReactNode } from 'react'
import { Icon, IconName } from './icons'

/* ============================================================
   S-2000 HR — Shared UI Components
   ปุ่ม/ชิปสถานะ/empty state/หัวข้อ/แถบเมนูล่าง แบบเดียวกันทั้งแอป
   touch target ขั้นต่ำ 44px (min-h-11)
   ============================================================ */

// ---------- Button ----------
type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-700 disabled:opacity-50',
  secondary: 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 disabled:opacity-50',
  danger: 'bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 disabled:opacity-50',
  ghost: 'bg-transparent text-gray-600 hover:bg-gray-100 disabled:opacity-50',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  fullWidth?: boolean
  children: ReactNode
}

export function Button({
  variant = 'primary',
  fullWidth,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 min-h-11 font-medium text-sm transition disabled:cursor-not-allowed ${buttonVariants[variant]} ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {children}
    </button>
  )
}

// ---------- StatusChip (แหล่งเดียวของสี/ข้อความสถานะทั้งแอป) ----------
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

const statusConfig: Record<RequestStatus, { label: string; className: string }> = {
  pending: { label: 'รออนุมัติ', className: 'bg-[var(--color-pending-bg)] text-[var(--color-pending-fg)]' },
  approved: { label: 'อนุมัติแล้ว', className: 'bg-[var(--color-approved-bg)] text-[var(--color-approved-fg)]' },
  rejected: { label: 'ไม่อนุมัติ', className: 'bg-[var(--color-rejected-bg)] text-[var(--color-rejected-fg)]' },
  cancelled: { label: 'ยกเลิก', className: 'bg-[var(--color-neutral-bg)] text-[var(--color-neutral-fg)]' },
}

export function StatusChip({ status }: { status: string }) {
  const cfg = statusConfig[status as RequestStatus] ?? statusConfig.cancelled
  return (
    <span className={`inline-block text-xs font-medium px-2.5 py-1 rounded-full shrink-0 ${cfg.className}`}>
      {cfg.label}
    </span>
  )
}

export function statusText(status: string): string {
  return (statusConfig[status as RequestStatus] ?? statusConfig.cancelled).label
}

// ---------- EmptyState ----------
export function EmptyState({
  icon = '📭',
  title,
  hint,
  action,
}: {
  icon?: string
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 px-6 py-10 text-center">
      <div className="text-4xl mb-3">{icon}</div>
      <p className="text-gray-700 font-medium text-sm">{title}</p>
      {hint && <p className="text-gray-400 text-xs mt-1.5 max-w-xs mx-auto">{hint}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

// ---------- FieldError (ข้อความ validation ใต้ field) ----------
export function FieldError({ message }: { message?: string | null }) {
  if (!message) return null
  return <p className="text-red-500 text-xs mt-1">{message}</p>
}

// ---------- PageHeader ----------
export function PageHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string
  subtitle?: string
  onBack?: () => void
  right?: ReactNode
}) {
  const router = useRouter()
  return (
    <div className="bg-brand-700 text-white px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-3 flex items-center gap-1 sticky top-0 z-20 shadow-sm [&_button]:text-white/90">
      <button
        onClick={onBack || (() => router.back())}
        aria-label="ย้อนกลับ"
        className="tap-target rounded-xl hover:bg-white/10"
      >
        <Icon name="chevronLeft" width={24} height={24} strokeWidth={2.2} />
      </button>
      <div className="flex-1 min-w-0">
        <h1 className="font-bold text-[17px] truncate">{title}</h1>
        {subtitle && <p className="text-xs text-emerald-100 truncate">{subtitle}</p>}
      </div>
      {right}
    </div>
  )
}

// ---------- BottomNav (เมนูหลัก แทนการกด back ไปมา) ----------
const navItems: { href: string; label: string; icon: IconName }[] = [
  { href: '/dashboard', label: 'หน้าหลัก', icon: 'home' },
  { href: '/requests', label: 'ประวัติ', icon: 'fileText' },
  { href: '/attendance', label: 'เช็คอิน', icon: 'mapPin' }, // ปุ่มกลางวงกลม
  { href: '/payslip', label: 'สลิป', icon: 'receipt' },
  { href: '/calendar', label: 'ปฏิทิน', icon: 'calendar' },
]

export function BottomNav() {
  const router = useRouter()
  const pathname = usePathname()
  return (
    <nav className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-gray-100 pb-[env(safe-area-inset-bottom)]">
      <div className="max-w-lg mx-auto grid grid-cols-5 items-end">
        {navItems.map((item, i) => {
          const active = pathname === item.href
          if (i === 2) {
            return (
              <button
                key={item.href}
                onClick={() => router.push(item.href)}
                aria-label={item.label}
                className="flex flex-col items-center gap-1 pb-1.5 text-brand-700"
              >
                <span className="w-14 h-14 -mt-6 rounded-full bg-brand-600 text-white flex items-center justify-center border-4 border-white shadow-[0_8px_18px_rgba(5,150,105,.35)]">
                  <Icon name={item.icon} width={25} height={25} strokeWidth={2.1} />
                </span>
                <span className="text-[11px] font-semibold">{item.label}</span>
              </button>
            )
          }
          return (
            <button
              key={item.href}
              onClick={() => router.push(item.href)}
              className={`flex flex-col items-center justify-center gap-1 min-h-14 py-1.5 transition ${
                active ? 'text-brand-700' : 'text-gray-400'
              }`}
            >
              <Icon name={item.icon} width={23} height={23} strokeWidth={active ? 2.2 : 1.9} />
              <span className={`text-[11px] ${active ? 'font-semibold' : ''}`}>{item.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

