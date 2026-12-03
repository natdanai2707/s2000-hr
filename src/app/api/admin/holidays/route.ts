import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { supabase } from '@/lib/supabase'
import { logAudit } from '@/lib/payrollEngine'

// จัดการวันหยุดบริษัท — เพิ่ม / แก้ชื่อ / เปิด-ปิดใช้งาน (ไม่มีลบ เพื่อให้คิด OT ย้อนหลังได้ถูก)
export async function POST(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  const actor = session.user.employeeName || session.user.name || 'admin'
  const b = await request.json().catch(() => ({}))
  const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

  try {
    if (b.action === 'add') {
      const items: { date: string; name: string }[] = (Array.isArray(b.items) ? b.items : [b])
        .map((x: { date?: string; name?: string }) => ({ date: x.date || '', name: (x.name || '').trim() }))
        .filter((x: { date: string; name: string }) => isDate(x.date) && x.name)
      if (items.length === 0) return NextResponse.json({ error: 'กรอกวันที่และชื่อวันหยุด' }, { status: 400 })

      // วันที่ซ้ำ: เปิดใช้งาน + อัปเดตชื่อแทนการเพิ่มใหม่
      const { data: existing } = await supabase.from('holidays').select('id, date').in('date', items.map(i => i.date))
      const byDate = new Map((existing || []).map(e => [e.date, e.id]))
      let added = 0, updated = 0
      for (const it of items) {
        const id = byDate.get(it.date)
        const { error } = id
          ? await supabase.from('holidays').update({ name: it.name, is_active: true }).eq('id', id)
          : await supabase.from('holidays').insert({ date: it.date, name: it.name, is_active: true })
        if (error) throw error
        if (id) updated++
        else added++
      }
      await logAudit(supabase, 'holidays', null, 'add', { items }, actor)
      return NextResponse.json({ ok: true, added, updated })
    }

    if (b.action === 'update') {
      const patch: Record<string, unknown> = {}
      if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim()
      if (typeof b.is_active === 'boolean') patch.is_active = b.is_active
      if (!b.id || Object.keys(patch).length === 0) return NextResponse.json({ error: 'ข้อมูลไม่ครบ' }, { status: 400 })
      const { data: before } = await supabase.from('holidays').select('*').eq('id', b.id).maybeSingle()
      const { error } = await supabase.from('holidays').update(patch).eq('id', b.id)
      if (error) throw error
      await logAudit(supabase, 'holidays', String(b.id), 'update', { before, after: patch }, actor)
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'action ไม่ถูกต้อง' }, { status: 400 })
  } catch (e) {
    console.error('holidays error:', e)
    return NextResponse.json({ error: 'บันทึกไม่สำเร็จ — ตรวจว่ารัน SQL migration 0006 แล้ว' }, { status: 500 })
  }
}
