// รูปแบบ webhook event ของ LINE Messaging API เฉพาะส่วนที่ใช้

export interface LineSource {
  type: 'group' | 'room' | 'user'
  groupId?: string
  roomId?: string
  userId?: string
}

export interface LineMessage {
  id: string
  type: string
  text?: string
  fileName?: string
  fileSize?: number
  contentProvider?: { type: 'line' | 'external'; originalContentUrl?: string }
  imageSet?: { id: string; index: number; total: number }
}

export interface LineEvent {
  type: string
  timestamp: number
  source?: LineSource
  message?: LineMessage
  webhookEventId?: string
}

export interface LineWebhookBody {
  destination?: string
  events?: LineEvent[]
}

export const chatId = (s: LineSource | undefined): string | null => s?.groupId ?? s?.roomId ?? null

// ไฟล์ที่ระบบอ่านเป็นเอกสารจัดซื้อได้ ไฟล์อื่น (Excel Word) เก็บข้อความไว้แต่ไม่ดึงไฟล์
export function acceptedFile(name: string | undefined): { ext: string; type: string } | null {
  const ext = (name ?? '').toLowerCase().split('.').pop() ?? ''
  if (ext === 'pdf') return { ext, type: 'application/pdf' }
  if (ext === 'jpg' || ext === 'jpeg') return { ext: 'jpg', type: 'image/jpeg' }
  if (ext === 'png') return { ext, type: 'image/png' }
  return null
}
