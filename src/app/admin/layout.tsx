'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession, signOut } from 'next-auth/react'
import { Icon } from '@/components/icons'
import { ADMIN_MENU_GROUPS } from './menu'

// โครงหน้าจัดการระบบ: บนคอมพิวเตอร์ (จอ ≥ 1024px) มีเมนูด้านซ้ายตลอด และเนื้อหากว้างเต็มจอ
// บนมือถือ sidebar ถูกซ่อน ใช้หน้ารวมเมนู /admin เหมือนเดิม
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { data: session } = useSession()

  const isActive = (href: string) =>
    href === pathname || (href !== '/admin' && pathname.startsWith(href + '/') && !(href === '/admin/payroll' && pathname.startsWith('/admin/payroll/settings')))

  return (
    <div className="admin-shell lg:flex lg:min-h-screen">
      <aside className="hidden lg:flex lg:flex-col w-72 shrink-0 bg-white border-r border-gray-200 sticky top-0 h-screen" aria-label="เมนูจัดการระบบ">
        <Link href="/admin" className="bg-brand-700 text-white px-5 py-5 flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center font-extrabold">S2</span>
          <span className="min-w-0">
            <span className="block font-bold leading-tight">S-2000 HR</span>
            <span className="block text-xs text-emerald-100 truncate">จัดการระบบ · {session?.user?.employeeName || session?.user?.name || ''}</span>
          </span>
        </Link>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          <Link
            href="/admin"
            aria-current={pathname === '/admin' ? 'page' : undefined}
            className={`flex items-center gap-3 px-3 min-h-11 rounded-xl text-sm ${pathname === '/admin' ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-gray-700 hover:bg-gray-50'}`}
          >
            <Icon name="home" width={20} height={20} />
            ภาพรวม
          </Link>
          {ADMIN_MENU_GROUPS.map(g => (
            <div key={g.title}>
              <p className="px-3 mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{g.title}</p>
              <ul className="space-y-0.5">
                {g.items.map(m => {
                  const active = isActive(m.href)
                  const cls = `flex items-center gap-3 px-3 min-h-11 rounded-xl text-sm ${active ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-gray-700 hover:bg-gray-50'}`
                  return (
                    <li key={m.href}>
                      {m.href.startsWith('/api/') ? (
                        <a href={m.href} className={cls}><Icon name={m.icon} width={20} height={20} />{m.label}</a>
                      ) : (
                        <Link href={m.href} aria-current={active ? 'page' : undefined} className={cls}>
                          <Icon name={m.icon} width={20} height={20} />
                          <span className="truncate">{m.label}</span>
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-gray-100 p-3 space-y-1">
          {session?.user?.employeeId && (
            <Link href="/dashboard" className="flex items-center gap-3 px-3 min-h-11 rounded-xl text-sm text-gray-600 hover:bg-gray-50">
              <Icon name="chevronLeft" width={20} height={20} />กลับหน้าพนักงาน
            </Link>
          )}
          <button onClick={() => signOut({ callbackUrl: '/login' })} className="w-full flex items-center gap-3 px-3 min-h-11 rounded-xl text-sm text-gray-600 hover:bg-gray-50">
            <Icon name="logout" width={20} height={20} />ออกจากระบบ
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0">{children}</main>
    </div>
  )
}
