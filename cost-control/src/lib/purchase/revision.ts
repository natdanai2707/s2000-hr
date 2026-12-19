// เทียบใบสั่งซื้อที่กำลังบันทึกกับใบเดิมที่เลขเอกสารหรือยอดตรงกัน
// บอกว่าเป็นใบซ้ำทั้งใบ หรือเป็นฉบับแก้ไข (ตัดรายการ เพิ่มรายการ แก้จำนวน หรือแก้ราคาต่อหน่วย)

export interface RevisionLine {
  boq_item_id: string
  description: string
  qty: number
  unit: string | null
  unit_price: number
}

export type RevisionRowStatus = 'same' | 'changed' | 'added' | 'removed'

export interface RevisionRow {
  status: RevisionRowStatus
  boq_item_id: string
  description: string
  unit: string | null
  old: { qty: number; unit: string | null; unit_price: number } | null
  new: { qty: number; unit: string | null; unit_price: number } | null
  qtyChanged: boolean
  priceChanged: boolean
}

export interface RevisionDiff {
  identical: boolean
  rows: RevisionRow[]
  counts: Record<RevisionRowStatus, number>
  oldTotal: number
  newTotal: number
}

const QTY_EPS = 1e-6
const PRICE_EPS = 0.005

const sameQty = (a: number, b: number) => Math.abs(a - b) < QTY_EPS
const samePrice = (a: number, b: number) => Math.abs(a - b) < PRICE_EPS
const normUnit = (u: string | null) => (u ?? '').trim().toLowerCase()
const round2 = (n: number) => Math.round(n * 100) / 100

// คำอธิบายที่บันทึกไว้อาจมีส่วนลดต่อท้าย เช่น "เหล็ก (ราคา 1,000.00 ลด 5%)" ตัดออกเวลาแสดง
export function stripDiscountNote(description: string): string {
  return description.replace(/\s*\(ราคา [^()]* ลด [^()]*%\)\s*$/, '').trim()
}

/**
 * จับคู่บรรทัดตามรายการ BOQ เดียวกัน เลือกคู่ที่ใกล้ที่สุดก่อน (ตรงทั้งจำนวนและราคา แล้วตรงราคา แล้วตรงจำนวน)
 * บรรทัดเดิมที่เหลือคือถูกตัด บรรทัดใหม่ที่เหลือคือเพิ่มมา
 */
export function diffPurchase(oldLines: RevisionLine[], newLines: RevisionLine[]): RevisionDiff {
  const oldLeft = oldLines.map((l, i) => ({ l, i, used: false }))
  const pairs: { o: RevisionLine | null; n: RevisionLine | null; order: number }[] = []

  const score = (o: RevisionLine, n: RevisionLine) =>
    (sameQty(o.qty, n.qty) && normUnit(o.unit) === normUnit(n.unit) ? 2 : 0) + (samePrice(o.unit_price, n.unit_price) ? 1 : 0)

  // จับคู่ที่ตรงที่สุดก่อนทั้งหมด แล้วค่อยลดเกณฑ์ ไม่ให้บรรทัดแรกแย่งคู่ที่ตรงกว่าของบรรทัดหลัง
  const newMatched: (number | null)[] = newLines.map(() => null)
  for (const want of [3, 2, 1, 0]) {
    newLines.forEach((n, ni) => {
      if (newMatched[ni] !== null) return
      const hit = oldLeft.find(o => !o.used && o.l.boq_item_id === n.boq_item_id && score(o.l, n) === want)
      if (hit) {
        hit.used = true
        newMatched[ni] = hit.i
      }
    })
  }

  newLines.forEach((n, ni) => {
    const oi = newMatched[ni]
    pairs.push({ o: oi === null ? null : oldLines[oi], n, order: oi === null ? oldLines.length + ni : oi })
  })
  for (const o of oldLeft) if (!o.used) pairs.push({ o: o.l, n: null, order: o.i })
  pairs.sort((a, b) => a.order - b.order)

  const rows: RevisionRow[] = pairs.map(({ o, n }) => {
    const qtyChanged = !!(o && n) && (!sameQty(o.qty, n.qty) || normUnit(o.unit) !== normUnit(n.unit))
    const priceChanged = !!(o && n) && !samePrice(o.unit_price, n.unit_price)
    const status: RevisionRowStatus = !o ? 'added' : !n ? 'removed' : qtyChanged || priceChanged ? 'changed' : 'same'
    const src = n ?? o!
    return {
      status,
      boq_item_id: src.boq_item_id,
      description: stripDiscountNote(n?.description ?? o!.description),
      unit: src.unit,
      old: o ? { qty: o.qty, unit: o.unit, unit_price: o.unit_price } : null,
      new: n ? { qty: n.qty, unit: n.unit, unit_price: n.unit_price } : null,
      qtyChanged,
      priceChanged,
    }
  })

  const counts: Record<RevisionRowStatus, number> = { same: 0, changed: 0, added: 0, removed: 0 }
  for (const r of rows) counts[r.status]++
  const total = (ls: RevisionLine[]) => round2(ls.reduce((s, l) => s + l.qty * l.unit_price, 0))

  return {
    identical: rows.length > 0 && counts.same === rows.length,
    rows,
    counts,
    oldTotal: total(oldLines),
    newTotal: total(newLines),
  }
}

/** สรุปสั้นสำหรับหัวการ์ด เช่น "ตัด 1 · เพิ่ม 2 · แก้ 1" */
export function summarizeDiff(d: RevisionDiff): string {
  if (d.identical) return 'ทุกรายการตรงกับใบเดิม'
  const parts = [
    d.counts.removed ? `ตัด ${d.counts.removed} รายการ` : '',
    d.counts.added ? `เพิ่ม ${d.counts.added} รายการ` : '',
    d.counts.changed ? `แก้ ${d.counts.changed} รายการ` : '',
  ].filter(Boolean)
  return parts.join(' · ') || 'ไม่มีรายการให้เทียบ'
}
