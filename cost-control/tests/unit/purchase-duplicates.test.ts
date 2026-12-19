import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { documentDigits, findDuplicatePurchases, itemOverlap, looksRevised } from '@/lib/purchase/duplicates'

describe('documentDigits', () => {
  it('takes the longest run of at least 5 digits', () => {
    expect(documentDigits('PB6910108')).toBe('6910108')
    expect(documentDigits('6910108')).toBe('6910108')
    expect(documentDigits('PO-6910108 Rev.1')).toBe('6910108')
    expect(documentDigits('INV-123')).toBeNull()
    expect(documentDigits(null)).toBeNull()
  })
})

describe('itemOverlap', () => {
  it('compares against the larger set', () => {
    expect(itemOverlap(['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'e'])).toBe(1)
    expect(itemOverlap(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd', 'e'])).toBe(0.8)
    expect(itemOverlap(['a'], ['a', 'b', 'c', 'd', 'e'])).toBe(0.2)
    expect(itemOverlap([], ['a'])).toBe(0)
  })
})

describe('looksRevised', () => {
  it('spots revision wording', () => {
    expect(looksRevised(['เอกสารเป็นฉบับ REVISED แก้ไขราคารายการที่ 4'])).toBe(true)
    expect(looksRevised(['ขออนุญาตแก้ไข PO 1 ฉบับ'])).toBe(true)
    expect(looksRevised(['อ่านได้ 5 รายการ'])).toBe(false)
  })
})

// ฐานข้อมูลจำลอง: คืนแถวตามตารางและตัวกรองที่ใช้
type Pr = Record<string, unknown> & { id: string }
function fakeDb(prs: Pr[], items: { pr_id: string; boq_item_id: string }[]) {
  const from = (table: string) => {
    const f: { eq: [string, unknown][]; in: [string, unknown[]][]; or: string | null; gte: [string, unknown][]; lte: [string, unknown][] } = { eq: [], in: [], or: null, gte: [], lte: [] }
    const run = () => {
      if (table === 'purchase_request_items') {
        const ids = f.in.find(x => x[0] === 'boq_item_id')?.[1] ?? []
        return { data: items.filter(i => ids.includes(i.boq_item_id)), error: null }
      }
      let rows = prs.filter(p => p.status !== 'cancelled')
      for (const [k, v] of f.eq) rows = rows.filter(p => p[k] === v)
      for (const [k, v] of f.in) rows = rows.filter(p => v.includes(p[k]))
      for (const [k, v] of f.gte) if (k === 'total_amount') rows = rows.filter(p => Number(p[k]) >= Number(v))
      for (const [k, v] of f.lte) if (k === 'total_amount') rows = rows.filter(p => Number(p[k]) <= Number(v))
      if (f.or) {
        const digits = /\*(\d+)\*/.exec(f.or)![1]
        rows = rows.filter(p => String(p.document_key ?? '').includes(digits) || String(p.note ?? '').includes(digits))
      }
      return { data: rows, error: null }
    }
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (f.eq.push([k, v]), q),
      neq: () => q,
      in: (k: string, v: unknown[]) => (f.in.push([k, v]), q),
      gte: (k: string, v: unknown) => (f.gte.push([k, v]), q),
      lte: (k: string, v: unknown) => (f.lte.push([k, v]), q),
      or: (s: string) => ((f.or = s), q),
      limit: () => q,
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}

const pri = (boq: string, price: number) => ({ supplier_name: 'ผู้ขาย ก', boq_item_id: boq, description: `รายการ ${boq}`, qty: 10, unit: 'm', unit_price: price, qty_factor: 1 })
const original: Pr = {
  id: 'old', pr_no: 'PR-0001', status: 'approved', project_id: 'p1', requested_by: 'u', created_at: '2026-12-01', total_amount: 5000,
  document_no: null, document_key: null, note: null, projects: { code: 'A6910-04 (V099)' },
  purchase_request_items: ['a', 'b', 'c', 'd', 'e'].map(b => pri(b, 100)),
}
const refs = ['a', 'b', 'c', 'd', 'e'].map(b => ({ pr_id: 'old', boq_item_id: b }))

describe('findDuplicatePurchases', () => {
  it('finds a revision with a new total and no matching document number by its BOQ items', async () => {
    const res = await findDuplicatePurchases(fakeDb([original], refs), { project_id: 'p1', document_no: 'PB6910108', total: 4910, supplier_name: 'ผู้ขาย ก', boq_item_ids: ['a', 'b', 'c', 'd', 'e'] })
    expect(res.map(r => [r.pr_no, r.reason])).toEqual([['PR-0001', 'same_items']])
  })
  it('matches the document number by its digits', async () => {
    const res = await findDuplicatePurchases(fakeDb([{ ...original, document_no: '6910108', document_key: '6910108' }], []), { project_id: 'p1', document_no: 'PB6910108', total: 4910, supplier_name: 'ผู้ขาย ก' })
    expect(res[0].reason).toBe('document_similar')
  })
  it('matches a number kept in the note of an older request', async () => {
    const res = await findDuplicatePurchases(fakeDb([{ ...original, note: 'เลขที่เอกสาร 6910108' }], []), { project_id: 'p1', document_no: 'PB6910108', total: 4910, supplier_name: null })
    expect(res).toHaveLength(1)
  })
  it('ignores a purchase that shares only one BOQ item', async () => {
    const res = await findDuplicatePurchases(fakeDb([original], [{ pr_id: 'old', boq_item_id: 'a' }]), { project_id: 'p1', document_no: null, total: 999, supplier_name: 'ผู้ขาย ก', boq_item_ids: ['a', 'x', 'y', 'z'] })
    expect(res).toEqual([])
  })
  it('ignores another supplier', async () => {
    const res = await findDuplicatePurchases(fakeDb([original], refs), { project_id: 'p1', document_no: null, total: 4910, supplier_name: 'ผู้ขาย ข', boq_item_ids: ['a', 'b', 'c', 'd', 'e'] })
    expect(res).toEqual([])
  })
})

import { sameSupplierName, supplierKey } from '@/lib/purchase/duplicates'

describe('supplier names', () => {
  it('ignores company prefixes and suffixes', () => {
    expect(supplierKey('บริษัท ไทยสุราษฎร์สตีล จำกัด')).toBe('ไทยสุราษฎร์สตีล')
    expect(supplierKey('บจก. ไทยสุราษฎร์สตีล')).toBe('ไทยสุราษฎร์สตีล')
    expect(supplierKey('Thai Surat Steel Co., Ltd.')).toBe('thaisuratsteel')
  })
  it('matches short and long forms', () => {
    expect(sameSupplierName('บริษัท ไทยสุราษฎร์สตีล จำกัด', 'ไทยสุราษฎร์สตีล')).toBe(true)
    expect(sameSupplierName('บริษัท ไทยสุราษฎร์สตีล จำกัด', 'บริษัท ไทยสุราษฎร์สตีล จำกัด (สำนักงานใหญ่)')).toBe(true)
    expect(sameSupplierName('ไทยสุราษฎร์สตีล', 'สยามเหล็กกล้า')).toBe(false)
    expect(sameSupplierName(null, 'สยามเหล็กกล้า')).toBe(true)
  })
  it('finds a revision whose supplier name was written differently', async () => {
    const old = { ...original, purchase_request_items: ['a', 'b', 'c', 'd', 'e'].map(b => ({ ...pri(b, 100), supplier_name: 'ไทยสุราษฎร์สตีล' })) }
    const res = await findDuplicatePurchases(fakeDb([old], refs), { project_id: 'p1', document_no: 'PB6910108', total: 4910, supplier_name: 'บริษัท ไทยสุราษฎร์สตีล จำกัด', boq_item_ids: ['a', 'b', 'c', 'd', 'e'] })
    expect(res.map(r => r.reason)).toEqual(['same_items'])
  })
})
