import { describe, expect, it } from 'vitest'
import { groupJobNotices, nameSimilarity, isSpreadsheet, type JobLineRow } from '@/lib/line/jobs'
import { isJobNotice, parseJobNotice, projectCodeFromNotice, splitJobNotices } from '@/lib/project/job-notice'
import { acceptedFile } from '@/lib/line/events'
import { vNumber } from '@/lib/project/sort'
import { matchProjectByJob } from '@/lib/purchase/job'

let n = 0
const msg = (p: Partial<JobLineRow> & { at: string }): JobLineRow => ({
  id: `m${++n}`,
  group_id: 'jobs',
  user_id: 'u1',
  sender_name: 'ธุรการ',
  kind: 'text',
  text: null,
  file_path: null,
  file_name: null,
  content_type: null,
  image_set_id: null,
  fetch_error: null,
  sent_at: `2026-12-20T${p.at}:00Z`,
  handled_at: null,
  ...p,
})
const file = (name: string, at: string, group = 'jobs') =>
  msg({ at, kind: 'file', file_name: name, file_path: `line/${name}`, group_id: group, content_type: name.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf' })

const ONE_LINE = 'แจ้ง เปิด Job/เพิ่มแผนก - D6912-02(Q011) ค่าออกแบบอาคารโกดังเก็บสินค้า(เฟสที่1) (ตัวอย่าง บจก.สมมติ) - ผู้รับผิดชอบ สมชาย - จัดซื้อ สมศรี ค่ะ'

describe('ข้อความแจ้งเปิด Job แบบใหม่', () => {
  it('อ่านเลข Q และข้อความที่พิมพ์ต่อกันบรรทัดเดียว', () => {
    const notice = parseJobNotice(ONE_LINE)
    expect(notice.code).toBe('D6912-02')
    expect(notice.version).toBe('Q011')
    expect(projectCodeFromNotice(notice)).toBe('D6912-02 (Q011)')
    expect(notice.title).toBe('ค่าออกแบบอาคารโกดังเก็บสินค้า(เฟสที่1)')
    expect(notice.customer_hint).toBe('ตัวอย่าง บจก.สมมติ')
    expect(notice.people.map(p => [p.role, p.name])).toEqual([
      ['project_manager', 'สมชาย'],
      ['purchasing', 'สมศรี'],
    ])
  })

  it('แยกข้อความที่แจ้งหลายงาน และไม่นับข้อความทั่วไปเป็นแจ้งเปิดงาน', () => {
    const two = `แจ้ง เปิด Job\n- A6912-03(V120) งานรั้วเหล็ก (ลูกค้าเอ)\n- ผู้รับผิดชอบ สมชาย\n\nแจ้ง เปิด Job\n- A6912-04(V121) งานบันไดเหล็ก (ลูกค้าบี)\n- ผู้รับผิดชอบ สมหญิง`
    expect(splitJobNotices(two).map(t => parseJobNotice(t).code)).toEqual(['A6912-03', 'A6912-04'])
    expect(isJobNotice('ขออนุมัติการสั่งซื้อ งานหลังคา A6910-04 (V099)')).toBe(false)
    expect(isJobNotice(ONE_LINE)).toBe(true)
  })

  it('เลข Q ใช้เรียงและจับคู่งานได้เหมือนเลข V', () => {
    expect(vNumber('D6912-02 (Q011)')).toBe(11)
    expect(matchProjectByJob('D6912-02(Q011)', [{ id: 'p1', code: 'D6912-02 (Q011)', name: 'x' }])).toBe('p1')
  })
})

describe('ไฟล์ Excel จากไลน์', () => {
  it('รับ .xlsx และรู้ว่าเป็นสเปรดชีต', () => {
    expect(acceptedFile('งาน.xlsx')?.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(acceptedFile('งาน.docx')).toBeNull()
    expect(isSpreadsheet({ content_type: null, file_name: 'boq.XLSX' })).toBe(true)
    expect(isSpreadsheet({ content_type: 'application/pdf', file_name: 'po.pdf' })).toBe(false)
  })
})

describe('จับคู่ไฟล์กับงานที่แจ้ง', () => {
  it('ชื่อไฟล์คล้ายชื่องาน', () => {
    expect(nameSimilarity('2569-11-26 ค่าออกแบบอาคารโกดัง.xlsx', 'ค่าออกแบบอาคารโกดังเก็บสินค้า(เฟสที่1)')).toBeGreaterThan(0.6)
    expect(nameSimilarity('PO2605775_บจก.เอส-2000_PR2604767 ค่าออกแบบอาคารโกดังสินค้า.pdf', 'ค่าออกแบบอาคารโกดังเก็บสินค้า(เฟสที่1)')).toBeGreaterThan(0.45)
    expect(nameSimilarity('งานรั้วเหล็กหน้าโรงงาน.xlsx', 'ค่าออกแบบอาคารโกดังเก็บสินค้า')).toBeLessThan(0.45)
  })

  it('แจ้งสองงานติดกันแล้วส่งไฟล์ตามมา ไฟล์ไปอยู่กับงานที่ชื่อตรง ไม่ใช่งานล่าสุด', () => {
    const rows = [
      msg({ at: '09:00', text: 'แจ้ง เปิด Job\n- A6912-03(V120) งานรั้วเหล็กหน้าโรงงาน (ลูกค้าเอ)\n- ผู้รับผิดชอบ สมชาย' }),
      msg({ at: '09:01', text: ONE_LINE }),
      file('2569-12-20 งานรั้วเหล็กหน้าโรงงาน.xlsx', '09:05'),
      file('2569-12-20 ค่าออกแบบอาคารโกดัง.xlsx', '09:06'),
      file('PO2605775_บจก.เอส-2000 ค่าออกแบบอาคารโกดังสินค้า.pdf', '09:07'),
      file('scan001.pdf', '09:08'),
    ]
    const { cards, loose } = groupJobNotices(rows, new Set(['jobs']))
    expect(cards.map(c => c.code)).toEqual(['D6912-02 (Q011)', 'A6912-03 (V120)'])
    const [design, fence] = cards
    expect(fence.files.map(f => f.file_name)).toEqual(['2569-12-20 งานรั้วเหล็กหน้าโรงงาน.xlsx'])
    // ชื่อไม่บอก ใช้งานที่แจ้งล่าสุดก่อนไฟล์
    expect(design.files.map(f => f.file_name)).toEqual(['2569-12-20 ค่าออกแบบอาคารโกดัง.xlsx', 'PO2605775_บจก.เอส-2000 ค่าออกแบบอาคารโกดังสินค้า.pdf', 'scan001.pdf'])
    expect(loose).toEqual([])
    expect(design.segments).toBe(1)
  })

  it('Excel ในกลุ่มที่ยังไม่ได้ตั้งเป็นกลุ่มเปิดงาน ก็มาอยู่กับงานที่แจ้ง', () => {
    const rows = [msg({ at: '10:00', text: ONE_LINE, group_id: 'unset' }), file('ค่าออกแบบอาคารโกดัง.xlsx', '10:05', 'unset'), file('po.pdf', '10:06', 'unset')]
    const { cards } = groupJobNotices(rows, new Set(['jobs']))
    expect(cards[0].files.map(f => f.file_name)).toEqual(['ค่าออกแบบอาคารโกดัง.xlsx'])
  })

  it('PDF จากกลุ่มจัดซื้อไม่มาอยู่กับงาน และไฟล์ที่ไม่มีงานแจ้งใกล้ๆ เป็นไฟล์ลอย', () => {
    const rows = [
      msg({ at: '10:00', text: ONE_LINE }),
      file('ค่าออกแบบอาคารโกดัง.pdf', '10:05', 'purchase'),
      msg({ at: '10:00', kind: 'file', file_name: 'old.pdf', file_path: 'line/old.pdf', sent_at: '2026-12-10T10:00:00Z' }),
    ]
    const { cards, loose } = groupJobNotices(rows, new Set(['jobs']))
    expect(cards[0].files).toEqual([])
    expect(loose.map(f => f.file_name)).toEqual(['old.pdf'])
  })

  it('ข้อความแจ้งในกลุ่มไหนก็ขึ้นเป็นงานรอเปิด', () => {
    const { cards } = groupJobNotices([msg({ at: '11:00', group_id: 'purchase', text: ONE_LINE, handled_at: '2026-12-20T12:00:00Z' })], new Set(['jobs']))
    expect(cards).toHaveLength(1)
    expect(cards[0].handled).toBe(true)
  })
})

describe('ชื่อลูกค้าเต็มจากชื่อย่อหลายคำ', () => {
  it('ลองทีละคำเมื่อทั้งก้อนไม่ตรง และรับเฉพาะเซลล์ชื่อบริษัท', async () => {
    const { customerFromCells } = await import('@/lib/project/job-notice')
    const cells = ['ใบเสนอราคา', 'งานออกแบบสมมติการช่าง', 'บริษัท สมมติการช่าง จำกัด', 'ผู้เสนอราคา']
    expect(customerFromCells('XYZ บจก.สมมติการช่างฯ', cells)).toBe('บริษัท สมมติการช่าง จำกัด')
    expect(customerFromCells('XYZ บจก.ไม่มีในไฟล์ฯ', cells)).toBeNull()
  })
})

describe('ใช้ Job เดิม เพิ่มงานในโครงการที่เปิดแล้ว', () => {
  const REUSE = `ใช้ Job เดิม นะคะ
- A6906-06(V072) บ้านคุณสมมติ
1.งานผนังกันสาดหลังบ้าน
2.งานผนังทางเข้าออกครัว
- ผู้รับผิดชอบ สมชาย
- จัดซื้อ สมศรี ค่ะ
** งานเสร็จเรียบร้อยแล้ว ค่ะ`

  it('อ่านรายการงานย่อย และรู้ว่าเป็นงานเดิม', async () => {
    const n = parseJobNotice(REUSE)
    expect(n.reuse).toBe(true)
    expect(n.title).toBe('บ้านคุณสมมติ')
    expect(n.items).toEqual(['งานผนังกันสาดหลังบ้าน', 'งานผนังทางเข้าออกครัว'])
    expect(isJobNotice(REUSE)).toBe(true)
  })

  it('โครงการเปิดไว้ก่อนแจ้ง เป็นงานเพิ่มในโครงการเดิม ไม่นับว่าจัดการแล้ว', async () => {
    const { markOpened } = await import('@/lib/line/jobs')
    const rows = [msg({ at: '07:05', text: REUSE }), file('R2- งานผนังทางเข้า-ออก ครัว (ok).xlsx', '07:06'), file('R3-งานผนังกันสาดหลังบ้าน.xlsx', '07:07')]
    const { cards } = groupJobNotices(rows, new Set(['jobs']))
    const old = [{ id: 'p1', code: 'A6906-06 (V072)', name: 'บ้านคุณสมมติ', created_at: '2026-07-01T00:00:00Z' }]
    const [card] = markOpened(cards, old)
    expect(card.mode).toBe('existing')
    expect(card.project_id).toBe('p1')
    expect(card.handled).toBe(false)
    expect(card.files).toHaveLength(2)
    // เปิดโครงการหลังข้อความแจ้ง = เปิดจากข้อความนี้แล้ว
    const [opened] = markOpened(cards, [{ ...old[0], created_at: '2026-12-20T08:00:00Z' }])
    expect(opened.handled).toBe(true)
  })

  it('ชื่อชุดงานเพิ่มจากรายการในข้อความ หรือจากชื่อไฟล์', async () => {
    const { setLabelFor } = await import('@/lib/line/jobs')
    const items = ['งานผนังกันสาดหลังบ้าน', 'งานผนังทางเข้าออกครัว']
    expect(setLabelFor('R3-งานผนังกันสาดหลังบ้าน.xlsx', items)).toBe('งานผนังกันสาดหลังบ้าน')
    expect(setLabelFor('R2- งานผนังทางเข้า-ออก ครัว (ok).xlsx', items)).toBe('งานผนังทางเข้าออกครัว')
    expect(setLabelFor('R1-งานชั้นวางของโรงจอดรถ.xlsx', items)).toBe('งานชั้นวางของโรงจอดรถ')
  })
})
