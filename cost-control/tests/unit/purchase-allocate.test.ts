import { describe, expect, it } from 'vitest'
import { allocateAmount } from '@/lib/purchase/allocate'

describe('allocateAmount', () => {
  it('splits by budgeted cost and adds up to the document total', () => {
    const out = allocateAmount(21600, [
      { id: 'a', qty: 1, unit_cost: 6600, qty_ordered: 0 },
      { id: 'b', qty: 2, unit_cost: 3000, qty_ordered: 0 },
      { id: 'c', qty: 10, unit_cost: 900, qty_ordered: 0 },
    ])
    expect(out.map(o => o.qty)).toEqual([1, 2, 10])
    expect(out.reduce((n, o) => n + o.amount, 0)).toBeCloseTo(21600, 2)
    // งบ 6600 : 6000 : 9000 ทุกรายการแพงกว่างบเท่ากัน 21600 / 21600 = 1
    expect(out[0].amount).toBe(6600)
    expect(out[1].unit_price).toBe(3000)
    expect(out[2].unit_price).toBe(900)
  })

  it('uses what is left to order, and splits evenly when nothing has a budget', () => {
    const left = allocateAmount(1000, [{ id: 'a', qty: 10, unit_cost: 100, qty_ordered: 6 }])
    expect(left[0]).toEqual({ id: 'a', qty: 4, unit_price: 250, amount: 1000 })
    const even = allocateAmount(100, [
      { id: 'a', qty: 1, unit_cost: 0, qty_ordered: 0 },
      { id: 'b', qty: 1, unit_cost: 0, qty_ordered: 0 },
      { id: 'c', qty: 1, unit_cost: 0, qty_ordered: 0 },
    ])
    expect(even.map(o => o.amount)).toEqual([33.33, 33.33, 33.34])
  })
})
