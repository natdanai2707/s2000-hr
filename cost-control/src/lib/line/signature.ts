import { createHmac, timingSafeEqual } from 'node:crypto'

// ไลน์เซ็นทุก webhook ด้วย HMAC-SHA256 ของ body ดิบ ใช้ Channel secret เป็นกุญแจ ส่งมาใน x-line-signature แบบ base64
// ต้องตรวจก่อนเชื่อข้อมูลทุกครั้ง ไม่อย่างนั้นใครก็ยิงข้อความปลอมเข้ากล่องได้
export function verifyLineSignature(body: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false
  const expected = createHmac('sha256', secret).update(body, 'utf8').digest()
  let given: Buffer
  try {
    given = Buffer.from(signature, 'base64')
  } catch {
    return false
  }
  return given.length === expected.length && timingSafeEqual(given, expected)
}
