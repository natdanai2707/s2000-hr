import { describe, expect, it } from 'vitest'
import { groupLineMessages, jobCodesIn, type LineMessageRow } from '@/lib/line/batches'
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

describe('groupLineMessages', () => {
  it('groups a request text with the images that follow from the same sender', () => {
    const rows = [
      msg({ at: '06:12', text: 'ขออนุมัติการสั่งซื้อ\nA6812-02 (S079)' }),
      msg({ at: '06:13', kind: 'image', file_path: 'line/a.jpg', image_set_id: 's1' }),
      msg({ at: '06:13', kind: 'image', file_path: 'line/b.jpg', image_set_id: 's1' }),
      msg({ at: '06:14', user_id: 'u2', sender_name: 'ผู้บริหาร', text: 'ok' }),
      msg({ at: '06:40', kind: 'image', file_path: 'line/c.jpg' }),
    ]
    const b = groupLineMessages(rows)
    expect(b).toHaveLength(3)
    expect(b[0].files.map(f => f.file_path)).toEqual(['line/a.jpg', 'line/b.jpg'])
    expect(b[0].job_codes).toEqual(['A6812-02 (S079)'])
    expect(b[0].handled).toBe(false)
    expect(b[1].text).toBe('ok')
    expect(b[2].files).toHaveLength(1)
  })
  it('keeps an image set together even when it arrives slowly', () => {
    const rows = [
      msg({ at: '07:00', kind: 'image', image_set_id: 's9' }),
      msg({ at: '07:30', kind: 'image', image_set_id: 's9' }),
    ]
    expect(groupLineMessages(rows)).toHaveLength(1)
  })
  it('is handled only when every message is handled', () => {
    const rows = [msg({ at: '08:00', handled_at: '2026-12-19T09:00:00Z' }), msg({ at: '08:01', kind: 'image' })]
    expect(groupLineMessages(rows)[0].handled).toBe(false)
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
