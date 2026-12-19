// แบ่งยอดเงินของบรรทัดเดียวในเอกสารเข้าหลายรายการ BOQ ตามสัดส่วนงบที่ทดไว้ของแต่ละรายการ
// ปริมาณของแต่ละรายการใช้ส่วนที่ยังเหลือใน BOQ ราคาต่อหน่วยคำนวณให้ยอดรวมเท่ายอดในเอกสาร

export interface AllocItem {
  id: string
  qty: number
  unit_cost: number
  qty_ordered: number
}

export interface Allocation {
  id: string
  qty: number
  unit_price: number
  amount: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** ปริมาณที่ถือว่าซื้อในครั้งนี้: ส่วนที่ยังเหลือ ถ้าสั่งครบแล้วใช้ปริมาณตาม BOQ ถ้าไม่มีปริมาณใช้ 1 */
export function allocQty(i: AllocItem): number {
  const left = Math.round((i.qty - i.qty_ordered) * 1000) / 1000
  if (left > 0) return left
  return i.qty > 0 ? i.qty : 1
}

export function allocateAmount(total: number, items: AllocItem[]): Allocation[] {
  if (!items.length) return []
  const qtys = items.map(allocQty)
  const weights = items.map((i, k) => Math.max(0, qtys[k] * i.unit_cost))
  const sum = weights.reduce((a, b) => a + b, 0)
  const share = (k: number) => (sum > 0 ? weights[k] / sum : 1 / items.length)
  let given = 0
  return items.map((i, k) => {
    const amount = k === items.length - 1 ? round2(total - given) : round2(total * share(k))
    given = round2(given + amount)
    return { id: i.id, qty: qtys[k], unit_price: round2(amount / qtys[k]), amount }
  })
}
