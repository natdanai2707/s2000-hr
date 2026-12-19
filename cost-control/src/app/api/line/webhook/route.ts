import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyLineSignature } from '@/lib/line/signature'
import { ingestLineEvents } from '@/lib/line/ingest'
import { identifyLineMessages } from '@/lib/line/identify'
import type { LineWebhookBody } from '@/lib/line/events'

// รับ webhook จากบอทไลน์ ตอบไลน์ทันทีแล้วค่อยดึงรูป บันทึก และให้ Claude อ่านหัวเอกสารหลังตอบ (ไลน์รอคำตอบไม่นาน)
// หน้านี้ไม่ต้องเข้าสู่ระบบ ความปลอดภัยมาจากลายเซ็น x-line-signature ที่ใช้ Channel secret
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(request: Request) {
  const secret = process.env.LINE_CHANNEL_SECRET
  if (!secret || !process.env.LINE_CHANNEL_ACCESS_TOKEN) {
    return NextResponse.json({ ok: false, error: 'LINE bot is not configured' }, { status: 503 })
  }
  const body = await request.text()
  if (!verifyLineSignature(body, request.headers.get('x-line-signature'), secret)) {
    return NextResponse.json({ ok: false, error: 'invalid signature' }, { status: 401 })
  }
  let payload: LineWebhookBody
  try {
    payload = JSON.parse(body) as LineWebhookBody
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid body' }, { status: 400 })
  }
  const events = payload.events ?? []
  // ปุ่ม Verify ในหน้าตั้งค่าของไลน์ส่ง events ว่าง ตอบ 200 ให้ผ่าน
  if (events.length) {
    after(async () => {
      const db = createAdminClient()
      const ids = await ingestLineEvents(db, events)
      if (ids.length) await identifyLineMessages(db, ids)
    })
  }
  return NextResponse.json({ ok: true })
}
