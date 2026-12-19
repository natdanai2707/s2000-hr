import { describe, expect, it } from 'vitest'
import { groupLineDocuments, jobCodesIn, textSegments, type LineMessageRow } from '@/lib/line/batches'
import { jpegsToPdf } from '@/lib/pdf/jpeg-pdf'
import { verifyLineSignature } from '@/lib/line/signature'
import { createHmac } from 'node:crypto'

let n = 0
const msg = (p: Partial<LineMessageRow> & { at: string }): LineMessageRow => ({
  id: `m${++n}`,
  group_id: 'g1',
  user_id: 'u1',
  sender_name: 'จัดซื้อ',
  kind: 'text',
  text: null,
  file_path: null,
  file_name: null,
  content_type: null,
  image_set_id: null,
  fetch_error: null,
  sent_at: `2026-12-19T${p.at}:00Z`,
  handled_at: null,
  ...p,
})

describe('jobCodesIn', () => {
  it('reads job codes with V or S numbers', () => {
    const text = 'ฉบับที่ 2 6912046\nงานโครงสร้างเหล็ก\n      A6812-02 (S079)\nและ A6910-04(V099) อีกครั้ง A6812-02 (S079)'
    expect(jobCodesIn(text)).toEqual(['A6812-02 (S079)', 'A6910-04 (V099)'])
  })
  it('ignores plain document numbers', () => {
    expect(jobCodesIn('ฉบับที่ 1 PG6912008')).toEqual([])
  })
})

describe('groupLineDocuments', () => {
  const doc = (p: Partial<LineMessageRow> & { at: string }) => msg({ kind: 'image', file_path: `line/${n}.jpg`, doc_read_at: '2026-12-19T07:00:00Z', ...p })
  const request = [
    'ขออนุมัติการสั่งซื้อ จำนวน 2 ฉบับ',
    'ฉบับที่ 1 PG6912008',
    'งานหลังคา A6910-04 (V099)',
    'ฉบับที่ 2 6912046',
    'งานโครงสร้างเหล็ก A6812-02 (S079)',
    'เกิน BOQ เนื่องจากเพิ่มเสา',
  ].join('\n')

  it('groups by PO number even when everything is sent at once', () => {
    const rows = [
      msg({ at: '06:12', text: request }),
      doc({ at: '06:13', doc_kind: 'purchase_order', doc_no: 'PG6912008', doc_job: 'A6910-04(V099)', doc_supplier: 'บจก.ไทยสตีล' }),
      doc({ at: '06:13', doc_kind: 'quotation', doc_no: 'QT-1188', doc_supplier: 'บริษัท ไทยสตีล จำกัด' }),
      doc({ at: '06:13', doc_kind: 'purchase_order', doc_no: 'PG6912046', doc_job: 'A6812-02 (S079)', doc_supplier: 'หจก.เหล็กใต้', doc_page: '1/2' }),
      doc({ at: '06:13', doc_kind: 'purchase_order', doc_no: 'PG6912046', doc_job: 'A6812-02 (S079)', doc_supplier: 'หจก.เหล็กใต้', doc_page: '2/2' }),
      doc({ at: '06:14', doc_kind: 'purchase_request', doc_no: 'PR6912031', doc_job: 'A6812-02(S079)' }),
    ]
    const cards = groupLineDocuments(rows)
    expect(cards).toHaveLength(2)
    const po1 = cards.find(c => c.doc_no === 'PG6912008')!
    const po2 = cards.find(c => c.doc_no === 'PG6912046')!
    expect(po1.main).toHaveLength(1)
    expect(po1.supporting.map(s => s.doc_kind)).toEqual(['quotation'])
    expect(po1.text).toContain('ฉบับที่ 1 PG6912008')
    expect(po1.text).not.toContain('6912046')
    expect(po1.job_codes).toEqual(['A6910-04 (V099)'])
    expect(po2.main).toHaveLength(2)
    expect(po2.supporting.map(s => s.doc_kind)).toEqual(['purchase_request'])
    expect(po2.text).toContain('เกิน BOQ')
    expect(po2.text).toContain('ขออนุมัติการสั่งซื้อ จำนวน 2 ฉบับ')
    expect(po2.job_codes).toEqual(['A6812-02 (S079)'])
  })

  it('links a PR to its PO by the number printed on the PO', () => {
    const rows = [
      doc({ at: '06:00', doc_kind: 'purchase_order', doc_no: 'PO7000111', doc_job: 'A6812-02', doc_refs: ['PR7000999'] }),
      doc({ at: '06:00', doc_kind: 'purchase_order', doc_no: 'PO7000112', doc_job: 'A6812-02' }),
      doc({ at: '06:01', doc_kind: 'purchase_request', doc_no: 'PR7000999', doc_job: 'A6812-02' }),
    ]
    const cards = groupLineDocuments(rows)
    expect(cards.find(c => c.doc_no === 'PO7000111')!.supporting).toHaveLength(1)
    expect(cards.find(c => c.doc_no === 'PO7000112')!.supporting).toHaveLength(0)
  })

  it('keeps unread images, unknown documents and orphan quotations for manual checking', () => {
    const rows = [
      msg({ at: '07:00', kind: 'image', file_path: 'line/x.jpg', image_set_id: 's1' }),
      msg({ at: '07:00', kind: 'image', file_path: 'line/y.jpg', image_set_id: 's1' }),
      doc({ at: '07:01', doc_kind: 'other' }),
      doc({ at: '07:02', doc_kind: 'quotation', doc_no: 'QT-55', doc_job: 'A6999-01' }),
    ]
    const kinds = groupLineDocuments(rows).map(c => c.kind).sort()
    expect(kinds).toEqual(['other', 'supporting', 'unread'])
  })

  it('splits a revised PO from the one already recorded', () => {
    const rows = [
      doc({ at: '06:00', doc_kind: 'purchase_order', doc_no: 'PB6910108', handled_at: '2026-12-19T06:30:00Z' }),
      doc({ at: '09:00', doc_kind: 'purchase_order', doc_no: 'PB6910108' }),
    ]
    const cards = groupLineDocuments(rows)
    expect(cards).toHaveLength(2)
    expect(cards.map(c => c.handled)).toEqual([false, true])
  })

  it('splits request text into one piece per document', () => {
    expect(textSegments(request).map(s => s.digits)).toEqual([['6912008'], ['6912046']])
  })
})

describe('jpegsToPdf', () => {
  it('writes a PDF whose cross-reference table points at every object', () => {
    const fake = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 100, height: 140 }
    const pdf = jpegsToPdf([fake, fake])
    const text = new TextDecoder('latin1').decode(pdf)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Count 2')
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(xrefAt, xrefAt + 4)).toBe('xref')
    const offsets = [...text.slice(xrefAt).matchAll(/(\d{10}) 00000 n/g)].map(m => Number(m[1]))
    expect(offsets).toHaveLength(8)
    offsets.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj\n`)).toBe(true))
  })
})

describe('verifyLineSignature', () => {
  it('accepts the right signature and rejects others', () => {
    const body = '{"events":[]}'
    const sig = createHmac('sha256', 'secret').update(body).digest('base64')
    expect(verifyLineSignature(body, sig, 'secret')).toBe(true)
    expect(verifyLineSignature(body, sig, 'other')).toBe(false)
    expect(verifyLineSignature(body + ' ', sig, 'secret')).toBe(false)
    expect(verifyLineSignature(body, null, 'secret')).toBe(false)
  })
})

describe('S numbers and supporting documents', () => {
  it('sorts and matches projects by (S079) as well as (V099)', async () => {
    const { vNumber } = await import('@/lib/project/sort')
    const { matchProjectByJob } = await import('@/lib/purchase/job')
    expect(vNumber('A6812-02 (S079)')).toBe(79)
    expect(vNumber('A6910-04 (V099)')).toBe(99)
    const projects = [
      { id: 'a', code: 'A6812-02 (S079)', name: 'งาน S' },
      { id: 'b', code: 'A6812-02 (V080)', name: 'งาน V' },
    ]
    expect(matchProjectByJob('A6812-02 (S079)', projects)).toBe('a')
  })

  it('treats a PR or quotation as supporting only when a PO is in the same set', async () => {
    const { isSupportingDocument } = await import('@/lib/purchase/document-types')
    expect(isSupportingDocument('quotation', ['purchase_order'])).toBe(true)
    expect(isSupportingDocument('purchase_request', ['purchase_order', 'quotation'])).toBe(true)
    expect(isSupportingDocument('quotation', ['quotation'])).toBe(false)
    expect(isSupportingDocument('purchase_order', ['purchase_order'])).toBe(false)
    expect(isSupportingDocument(null, ['purchase_order'])).toBe(false)
  })
})
