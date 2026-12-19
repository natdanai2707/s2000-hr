import { describe, expect, it } from 'vitest'
import { MAIN_SET, nextSetLabel, setLabels, splitSetName, totalsBySet, withSet } from '@/lib/boq/sets'

describe('BOQ sets', () => {
  it('splits and builds set-prefixed section names', () => {
    expect(splitSetName('งานหลังคา')).toEqual({ set: MAIN_SET, name: 'งานหลังคา' })
    expect(splitSetName('[งานเพิ่ม 1] งานหลังคา')).toEqual({ set: 'งานเพิ่ม 1', name: 'งานหลังคา' })
    expect(withSet('งานเพิ่ม 2', 'งานรางน้ำ')).toBe('[งานเพิ่ม 2] งานรางน้ำ')
    expect(withSet('งานเพิ่ม 2', '[งานเพิ่ม 1] งานรางน้ำ')).toBe('[งานเพิ่ม 2] งานรางน้ำ')
    expect(withSet('', 'งานรางน้ำ')).toBe('งานรางน้ำ')
    expect(withSet('ต่อเติม [B]', 'x')).toBe('[ต่อเติม B] x')
  })

  it('lists sets with the main one first and suggests the next label', () => {
    const names = ['[งานเพิ่ม 1] หลังคา', 'โครงสร้าง', '[งานเพิ่ม 1] ราง']
    expect(setLabels(names)).toEqual([MAIN_SET, 'งานเพิ่ม 1'])
    expect(nextSetLabel(names)).toBe('งานเพิ่ม 2')
    expect(nextSetLabel(['โครงสร้าง'])).toBe('งานเพิ่ม 1')
  })

  it('totals items by set', () => {
    const sections = [{ id: 's1', name: 'โครงสร้าง' }, { id: 's2', name: '[งานเพิ่ม 1] หลังคา' }, { id: 's3', name: '[งานเพิ่ม 1] ราง' }]
    const items = [{ s: 's1', v: 100 }, { s: 's2', v: 30 }, { s: 's3', v: 20 }, { s: null, v: 5 }]
    const t = totalsBySet(sections, items, i => i.s, () => 0, (a, i) => a + i.v)
    expect(t.map(x => [x.set, x.items, x.totals])).toEqual([[MAIN_SET, 2, 105], ['งานเพิ่ม 1', 2, 50]])
  })
})
