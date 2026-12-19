import { describe, expect, it } from 'vitest'
import { diffPurchase, stripDiscountNote, summarizeDiff, type RevisionLine } from '@/lib/purchase/revision'

const L = (boq: string, qty: number, price: number, unit = 'm2', description = `รายการ ${boq}`): RevisionLine => ({ boq_item_id: boq, description, qty, unit, unit_price: price })

describe('diffPurchase', () => {
  const old = [L('a', 10, 100), L('b', 5, 130), L('c', 2, 50), L('d', 1, 1000)]

  it('detects an identical document', () => {
    const d = diffPurchase(old, [...old].reverse())
    expect(d.identical).toBe(true)
    expect(d.counts.same).toBe(4)
    expect(summarizeDiff(d)).toBe('ทุกรายการตรงกับใบเดิม')
  })

  it('detects removed, added, and changed lines', () => {
    const next = [L('a', 10, 100), L('b', 5, 121), L('c', 3, 50), L('e', 4, 25)]
    const d = diffPurchase(old, next)
    expect(d.identical).toBe(false)
    expect(d.counts).toEqual({ same: 1, changed: 2, added: 1, removed: 1 })
    const b = d.rows.find(r => r.boq_item_id === 'b')!
    expect(b.priceChanged).toBe(true)
    expect(b.qtyChanged).toBe(false)
    expect(b.old!.unit_price).toBe(130)
    expect(b.new!.unit_price).toBe(121)
    const c = d.rows.find(r => r.boq_item_id === 'c')!
    expect(c.qtyChanged).toBe(true)
    expect(d.rows.find(r => r.boq_item_id === 'd')!.status).toBe('removed')
    expect(d.rows.find(r => r.boq_item_id === 'e')!.status).toBe('added')
    expect(summarizeDiff(d)).toBe('ตัด 1 รายการ · เพิ่ม 1 รายการ · แก้ 2 รายการ')
    expect(d.oldTotal).toBe(2750)
    expect(d.newTotal).toBe(10 * 100 + 5 * 121 + 3 * 50 + 4 * 25)
  })

  it('pairs the closest line when one BOQ item has several lines', () => {
    const o = [L('a', 1, 200), L('a', 5, 100)]
    const n = [L('a', 5, 100), L('a', 1, 180)]
    const d = diffPurchase(o, n)
    expect(d.counts).toEqual({ same: 1, changed: 1, added: 0, removed: 0 })
    const changed = d.rows.find(r => r.status === 'changed')!
    expect(changed.old!.unit_price).toBe(200)
    expect(changed.new!.unit_price).toBe(180)
  })

  it('treats a unit change as a quantity change', () => {
    const d = diffPurchase([L('a', 10, 100, 'kg')], [L('a', 10, 100, 'เส้น')])
    expect(d.rows[0].status).toBe('changed')
    expect(d.rows[0].qtyChanged).toBe(true)
  })

  it('ignores sub-satang price noise', () => {
    expect(diffPurchase([L('a', 1, 100.001)], [L('a', 1, 100)]).identical).toBe(true)
  })

  it('keeps removed lines in their original position', () => {
    const d = diffPurchase(old, [L('a', 10, 100), L('c', 2, 50), L('d', 1, 1000)])
    expect(d.rows.map(r => r.boq_item_id)).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('stripDiscountNote', () => {
  it('removes the saved discount suffix', () => {
    expect(stripDiscountNote('แผ่นหลังคา (ราคา 1,000.00 ลด 5%)')).toBe('แผ่นหลังคา')
    expect(stripDiscountNote('เหล็ก (V100)')).toBe('เหล็ก (V100)')
  })
})
