// รวมรูป JPEG หลายหน้าเป็น PDF ไฟล์เดียว (หนึ่งรูปต่อหนึ่งหน้า) ใช้รวมใบสั่งซื้อหลายหน้าที่ส่งเป็นรูปแยก
// ให้ Claude อ่านทุกหน้าพร้อมกันและแนบเป็นไฟล์เดียวกับรายการสั่งซื้อ ไม่ต้องใช้ไลบรารี PDF
export interface JpegPage {
  bytes: Uint8Array
  width: number
  height: number
}

export function jpegsToPdf(pages: JpegPage[]): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let size = 0
  const push = (c: Uint8Array | string) => {
    const b = typeof c === 'string' ? enc.encode(c) : c
    chunks.push(b)
    size += b.length
  }
  const obj = (n: number, body: (string | Uint8Array)[]) => {
    offsets[n] = size
    push(`${n} 0 obj\n`)
    body.forEach(push)
    push('\nendobj\n')
  }

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const pageIds = pages.map((_, i) => 3 + i * 3)
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  obj(2, [`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`])
  pages.forEach((p, i) => {
    const id = pageIds[i]
    // หน้ากว้างเท่า A4 (595pt) สูงตามสัดส่วนรูป
    const w = 595
    const h = Math.round((p.height / p.width) * w * 100) / 100
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
    obj(id, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`])
    obj(id + 1, [`<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`])
    obj(id + 2, [`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`, p.bytes, '\nendstream'])
  })
  const count = 3 + pages.length * 3
  const xref = size
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
