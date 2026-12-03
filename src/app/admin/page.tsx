'use client'

import { useEffect } from 'react'
import { useSession, signOut } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { Icon } from '@/components/icons'
import { ADMIN_MENU_GROUPS } from './menu'
import AdminOverview from './AdminOverview'

export default function AdminPage() {
  const { data: session, status } = useSession()
  const router = useRouter()

  // guard: เฉพาะ admin เท่านั้น
  useEffect(() => {
    if (status === 'loading') return
    if (!session?.user?.isAdmin) {
      router.replace('/dashboard')
    }
  }, [session, status, router])

  if (status === 'loading' || !session?.user?.isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <p className="text-gray-400">กำลังตรวจสอบสิทธิ์...</p>
      </div>
    )
  }


  const isManager = session?.user?.isManager

  return (
    <div className="min-h-screen bg-gray-50">
      {/* คอมพิวเตอร์: เมนูอยู่ที่ sidebar แล้ว หน้านี้เป็นภาพรวมงาน */}
      <div className="hidden lg:block">
        <AdminOverview name={session?.user?.employeeName || session?.user?.name || ''} />
      </div>

      {/* มือถือ: หน้ารวมเมนู */}
      <div className="lg:hidden">
      <div className="bg-brand-700 text-white px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-4 sticky top-0 z-20 flex items-center gap-3">
        {isManager ? (
          <div className="w-11 h-11 rounded-xl bg-white/15 text-white flex items-center justify-center font-bold -ml-1">S2</div>
        ) : (
          <button onClick={() => router.push('/dashboard')} className="text-white/90 text-xl min-w-11 min-h-11 -ml-2 flex items-center">←</button>
        )}
        <div className="flex-1 min-w-0">
          <h1 className="font-bold text-white text-[17px]">จัดการระบบ</h1>
          <p className="text-xs text-emerald-100">{isManager ? `ผู้จัดการ · ${session?.user?.name || ''}` : 'สำหรับ HR / ผู้ดูแลระบบ'}</p>
        </div>
        {isManager && (
          <button onClick={() => signOut({ callbackUrl: '/login' })} className="text-xs text-emerald-100 min-h-11 px-2">ออกจากระบบ</button>
        )}
      </div>

      <div className="max-w-lg mx-auto px-4 py-6 space-y-6">
        {ADMIN_MENU_GROUPS.map(g => (
          <section key={g.title} aria-label={g.title}>
            <h2 className="px-1 mb-2 text-xs font-semibold text-gray-500">{g.title}</h2>
            <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
              {g.items.map(m => (
                <button
                  key={m.href}
                  onClick={() => (m.href.startsWith('/api/') ? (window.location.href = m.href) : router.push(m.href))}
                  className="w-full bg-white rounded-2xl p-4 border border-gray-100 flex items-center gap-4 text-left hover:border-brand-200 hover:bg-brand-50/40 transition min-h-16"
                >
                  <span className="w-11 h-11 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
                    <Icon name={m.icon} width={22} height={22} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-gray-800 text-sm">{m.label}</p>
                    <p className="text-xs text-gray-500 mt-0.5">{m.sub}</p>
                  </div>
                  <Icon name="chevronRight" width={18} height={18} className="text-gray-300 shrink-0" />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
    </div>
  )
}
