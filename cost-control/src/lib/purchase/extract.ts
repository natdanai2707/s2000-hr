import 'server-only'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { analysisEnabled, anthropicClient, CLAUDE_MODEL, describeApiError } from '@/lib/anthropic'

// ให้ Claude อ่านรูปหรือ PDF ของใบสั่งซื้อ ใบเสนอราคา ใบกำกับภาษี หรือใบเสร็จ แล้วจับคู่แต่ละบรรทัดกับรายการ BOQ
//
// ตัวเลขในเอกสารต้องให้ Claude อ่านจากรูป (ไม่มีทางอื่น) แต่ Claude ไม่คำนวณเอง
// โค้ดใน review.ts ตรวจว่าปริมาณ × ราคา = ยอดบรรทัด และยอดรวมกับ VAT ตรงกัน ถ้าอ่านเลขผิดจะถูกเตือน
// ผู้ใช้ตรวจทุกบรรทัดในฟอร์มก่อนกดบันทึกเสมอ

const Line = z.object({
  description: z.string().describe('ชื่อสินค้าหรืองานตามที่เขียนในเอกสาร'),
  qty: z.number().nullable().describe('ปริมาณตามที่พิมพ์ในเอกสาร null ถ้าอ่านไม่ออก'),
  unit: z.string().nullable().describe('หน่วยตามเอกสาร เช่น เส้น แผ่น กก. ชุด'),
  unit_price: z.number().nullable().describe('ราคาต่อหน่วยก่อนส่วนลดของบรรทัด ตามที่พิมพ์ ห้ามคำนวณเอง null ถ้าไม่มีหรืออ่านไม่ออก'),
  // ไม่ใช้ nullable: API จำกัดช่องที่เป็น null ได้ไม่เกิน 16 ช่องต่อ schema ใช้ 0 แทนไม่มีส่วนลด
  discount_pct: z.number().describe('ส่วนลดของบรรทัดเป็นเปอร์เซ็นต์ตามที่พิมพ์ เช่น 16 สำหรับ 16% ใส่ 0 ถ้าบรรทัดนี้ไม่มีส่วนลดหรือส่วนลดเป็นเงิน'),
  discount_amount: z.number().describe('ส่วนลดของบรรทัดเป็นจำนวนเงินรวมทั้งบรรทัดตามที่พิมพ์ ใส่ 0 ถ้าไม่มีหรือเป็นเปอร์เซ็นต์'),
  line_total: z.number().nullable().describe('จำนวนเงินของบรรทัดหลังหักส่วนลดของบรรทัด ตามที่พิมพ์ ห้ามคำนวณเอง'),
  boq_index: z.number().int().nullable().describe('เลข [n] ของรายการ BOQ ที่ตรงกับบรรทัดนี้ null ถ้าไม่ตรงรายการใดเลย'),
  qty_factor: z
    .number()
    .nullable()
    .describe('ถ้าหน่วยในเอกสารต่างจากหน่วยของรายการ BOQ: จำนวนหน่วย BOQ ต่อหนึ่งหน่วยในเอกสาร หาจากข้อมูลในชื่อรายการเท่านั้น null ถ้าหน่วยเดียวกันหรือไม่แน่ใจ'),
  match_note: z.string().nullable().describe('เหตุผลสั้นๆ ถ้าการจับคู่หรือตัวแปลงหน่วยไม่ชัดเจน'),
})

// ช่องที่เป็น null ได้ (nullable) รวมทั้ง schema ต้องไม่เกิน 16 ช่อง ไม่อย่างนั้น API ตอบ 400 ทุกครั้ง
// มีเทสต์นับไว้ใน purchase-extract-request.test.ts
export const DOCUMENT_KINDS = ['purchase_order', 'purchase_request', 'quotation', 'invoice', 'receipt', 'delivery_note', 'other'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export const DocSchema = z.object({
  // enum ไม่ใช่ nullable ไม่นับรวมในขีดจำกัด 16 ช่อง
  document_kind: z
    .enum(DOCUMENT_KINDS)
    .describe('ชนิดเอกสาร: purchase_order ใบสั่งซื้อ (PO) ที่ออกให้ผู้ขาย, purchase_request ใบขอซื้อ (PR) ภายในบริษัท, quotation ใบเสนอราคาจากผู้ขาย, invoice ใบกำกับภาษีหรือใบแจ้งหนี้, receipt ใบเสร็จหรือบิลเงินสด, delivery_note ใบส่งของ, other อื่นๆ'),
  is_purchase_document: z.boolean().describe('true ถ้าเป็นใบสั่งซื้อ ใบเสนอราคา ใบกำกับภาษี ใบส่งของ หรือใบเสร็จที่มีรายการสินค้าและราคา'),
  supplier_name: z.string().nullable().describe('ชื่อผู้ขาย (ไม่ใช่ชื่อบริษัทผู้ซื้อ เอส-2000)'),
  document_no: z.string().nullable(),
  job_reference: z.string().nullable().describe('เลขงานหรือ JOB ที่พิมพ์ในเอกสาร เช่น A6910-05(V100) / 6492 ตามที่เห็นทุกตัวอักษร null ถ้าไม่มี'),
  project_index: z
    .number()
    .int()
    .nullable()
    .describe('เลข [n] ของโครงการในรายการโครงการที่ตรงกับเลขงานหรือชื่องานในเอกสาร null ถ้าไม่ตรงหรือไม่แน่ใจ'),
  document_date: z.string().nullable().describe('วันที่เอกสารแบบ YYYY-MM-DD ปี ค.ศ. ถ้าเอกสารเป็น พ.ศ. ให้ลบ 543'),
  has_vat: z.boolean().describe('เอกสารนี้เก็บ VAT หรือไม่ false เมื่อผู้ขายไม่ได้จด VAT เช่น บุคคลธรรมดา บิลเงินสด ไม่มีบรรทัด VAT และไม่ใช่ใบกำกับภาษี'),
  prices_include_vat: z.boolean().describe('ราคาต่อหน่วยและจำนวนเงินรายบรรทัดในเอกสารรวม VAT แล้วหรือไม่ false เสมอเมื่อ has_vat เป็น false'),
  subtotal: z.number().nullable().describe('ยอดรวมรายการก่อนส่วนลดและ VAT ตามที่พิมพ์'),
  discount: z.number().describe('ส่วนลดท้ายบิล เป็นจำนวนบวก ใส่ 0 ถ้าไม่มี'),
  vat: z.number().nullable(),
  grand_total: z.number().nullable().describe('ยอดสุทธิที่ต้องจ่าย'),
  lines: z.array(Line),
  warnings: z.array(z.string()).describe('ข้อสังเกตภาษาไทยสั้นๆ เช่น ตัวเลขบางช่องไม่ชัด ไม่เกิน 4 ข้อ'),
})

export type ExtractedDoc = z.infer<typeof DocSchema>

// เอกสารที่อ่านแล้วแต่ยังไม่รู้โครงการ ฝั่งเบราว์เซอร์ส่งกลับมาตอนผู้ใช้เลือกโครงการ ตรวจรูปแบบก่อนใช้
export function parseExtractedDoc(v: unknown): ExtractedDoc | null {
  // เอกสารที่อ่านก่อนมีช่อง has_vat หรือส่วนลดรายบรรทัด ถือว่ามี VAT และไม่มีส่วนลดรายบรรทัด
  const withDefaults = (o: Record<string, unknown>) => ({
    has_vat: true,
    document_kind: 'purchase_order',
    ...o,
    discount: o.discount ?? 0,
    lines: Array.isArray(o.lines) ? o.lines.map(l => ({ ...(l as object), discount_pct: (l as { discount_pct?: number | null }).discount_pct ?? 0, discount_amount: (l as { discount_amount?: number | null }).discount_amount ?? 0 })) : o.lines,
  })
  const r = DocSchema.safeParse(v && typeof v === 'object' ? withDefaults(v as Record<string, unknown>) : v)
  return r.success ? r.data : null
}

export interface BoqChoice {
  description: string
  unit: string | null
}

export interface ProjectChoice {
  code: string
  name: string
}

export type ExtractOutcome = { status: 'ok'; doc: ExtractedDoc } | { status: 'off' } | { status: 'failed'; reason: string }

const SYSTEM = `คุณคือผู้ช่วยอ่านเอกสารจัดซื้อของบริษัทรับเหมางานเหล็ก เอส-2000 สตีล แฟบริเคท

หน้าที่ของคุณคือ อ่านรายการสินค้าในเอกสาร แล้วจับคู่แต่ละบรรทัดกับรายการใน BOQ ของโครงการที่ให้ไป

กติกาที่ต้องยึด
1. อ่านตัวเลขตามที่พิมพ์ในเอกสารเท่านั้น ห้ามคำนวณหรือเติมตัวเลขที่ไม่มีในเอกสาร ช่องไหนอ่านไม่ออกให้ null
   ระบบจะเอาตัวเลขไปตรวจการคูณการบวกเอง ถ้าคุณแต่งตัวเลขขึ้นมา การตรวจจะจับความผิดไม่ได้
2. ตัวเลขเป็นตัวเลขล้วน ไม่มีลูกน้ำ ทศนิยมตามที่พิมพ์
3. จับคู่กับ BOQ จากความหมายของสินค้า ไม่ต้องตรงทุกตัวอักษร เช่น ขนาดและสเปกเดียวกันแต่เขียนต่างกัน
   ถ้าไม่มีรายการไหนตรงจริง ให้ boq_index เป็น null อย่าเลือกรายการที่แค่คล้าย
4. หน่วยในเอกสารอาจต่างจาก BOQ เช่น BOQ คิดเหล็กเป็นกิโล แต่ร้านขายเป็นเส้น
   qty_factor คือจำนวนหน่วย BOQ ต่อหนึ่งหน่วยในเอกสาร หาได้จากข้อมูลในชื่อรายการ เช่น 49.9 kg/m ยาว 6 m = 299.4 kg ต่อเส้น
   ถ้าหาไม่ได้จากข้อมูลที่เห็น ให้ null และบอกใน match_note
5. ราคาในเอกสารไทยอาจรวม VAT หรือไม่รวม ดูจากหัวคอลัมน์และท้ายบิล ถ้าท้ายบิลมีบรรทัด VAT แยก แปลว่าราคารายการไม่รวม VAT
   ถ้าเอกสารไม่มี VAT เลย เช่น ผู้ขายเป็นบุคคลธรรมดา (นาย นาง น.ส.) บิลเงินสดหรือใบสำคัญรับเงินที่ไม่มีบรรทัด VAT
   และไม่ได้เขียนว่าใบกำกับภาษีหรือราคารวม VAT ให้ has_vat = false และ prices_include_vat = false อย่าเดาว่ารวม VAT
6. บรรทัดค่าขนส่งหรือค่าบริการให้ใส่เป็นรายการด้วย
   ถ้าตารางมีคอลัมน์ส่วนลดรายบรรทัด (เช่น 16% หรือเป็นบาท) ใส่ใน discount_pct หรือ discount_amount ตามที่พิมพ์
   unit_price คือราคาก่อนลด line_total คือจำนวนเงินหลังลดของบรรทัดนั้น ส่วนลดท้ายบิลใส่ใน discount
7. เอกสารของเอส-2000 มักมีช่อง JOB หรือเลขงาน เช่น A6910-05(V100) ให้ใส่ใน job_reference ตามที่พิมพ์
   แล้วเลือกโครงการที่เลขงานตรงกันใน project_index ถ้าไม่มีเลขงาน ดูจากชื่องานหรือสถานที่ในหมายเหตุ ถ้าไม่แน่ใจให้ null
8. ระบุชนิดเอกสารใน document_kind จากหัวเอกสาร เช่น ใบสั่งซื้อ/PURCHASE ORDER, ใบขอซื้อ/PURCHASE REQUISITION,
   ใบเสนอราคา/QUOTATION, ใบกำกับภาษี/INVOICE, ใบเสร็จรับเงิน/บิลเงินสด, ใบส่งของ ถ้าหัวเอกสารไม่ชัด ดูจากเนื้อหา`

function boqList(items: BoqChoice[]): string {
  return items
    .slice(0, 400)
    .map((it, i) => `[${i}] ${it.description.replace(/\s+/g, ' ').slice(0, 140)} | หน่วย ${it.unit ?? '-'}`)
    .join('\n')
}

function projectList(projects: ProjectChoice[]): string {
  return projects
    .slice(0, 200)
    .map((p, i) => `[${i}] ${p.code} | ${p.name.replace(/\s+/g, ' ').slice(0, 140)}`)
    .join('\n')
}

// boq ว่าง = ยังไม่รู้โครงการ อ่านเอกสารและเลขงานก่อน แล้วจับคู่กับ BOQ ทีหลังด้วย matchLinesToBoq
export async function extractPurchaseDocument(
  file: { data: string; mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'application/pdf' },
  boq: BoqChoice[],
  projects: ProjectChoice[] = []
): Promise<ExtractOutcome> {
  if (!analysisEnabled()) return { status: 'off' }
  try {
    const source =
      file.mediaType === 'application/pdf'
        ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } } as const)
        : ({ type: 'image', source: { type: 'base64', media_type: file.mediaType, data: file.data } } as const)
    const response = await anthropicClient().beta.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(DocSchema) },
      messages: [
        {
          role: 'user',
          content: [
            source,
            {
              type: 'text',
              text: [
                `รายการโครงการ\n${projectList(projects) || '(ไม่มี)'}`,
                boq.length
                  ? `รายการ BOQ ของโครงการที่ผู้ใช้เลือก\n${boqList(boq)}\n\nอ่านเอกสารนี้แล้วจับคู่กับรายการ BOQ ด้านบน`
                  : 'ผู้ใช้ยังไม่ได้เลือกโครงการ อ่านเอกสารนี้ หาเลขงานและโครงการ ให้ boq_index และ qty_factor เป็น null ทุกบรรทัด',
              ].join('\n\n'),
            },
          ],
        },
      ],
    })
    if (response.stop_reason === 'refusal') return { status: 'failed', reason: 'Claude ปฏิเสธการอ่านเอกสารนี้' }
    if (response.stop_reason === 'max_tokens') return { status: 'failed', reason: 'เอกสารยาวเกินกำหนด ลองแยกเป็นหลายรูป' }
    const doc = response.parsed_output
    if (!doc) return { status: 'failed', reason: 'อ่านคำตอบไม่ได้' }
    return { status: 'ok', doc }
  } catch (e) {
    console.error('อ่านเอกสารจัดซื้อไม่สำเร็จ:', e)
    return { status: 'failed', reason: describeApiError(e) }
  }
}

const MatchSchema = z.object({
  lines: z.array(
    z.object({
      line_index: z.number().int().describe('เลข [n] ของบรรทัดในเอกสาร'),
      boq_index: Line.shape.boq_index,
      qty_factor: Line.shape.qty_factor,
      match_note: Line.shape.match_note,
    })
  ),
})

export type MatchOutcome = { status: 'ok'; matches: z.infer<typeof MatchSchema>['lines'] } | { status: 'off' } | { status: 'failed'; reason: string }

// จับคู่บรรทัดที่อ่านจากเอกสารแล้วกับ BOQ ของโครงการที่หาได้จากเลขงาน ส่งเฉพาะข้อความ ไม่ส่งรูปซ้ำ
export async function matchLinesToBoq(lines: { description: string; unit: string | null }[], boq: BoqChoice[]): Promise<MatchOutcome> {
  if (!analysisEnabled()) return { status: 'off' }
  try {
    const docLines = lines.map((l, i) => `[${i}] ${l.description.replace(/\s+/g, ' ').slice(0, 160)} | หน่วย ${l.unit ?? '-'}`).join('\n')
    const response = await anthropicClient().beta.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(MatchSchema) },
      messages: [
        {
          role: 'user',
          content: `รายการ BOQ ของโครงการนี้\n${boqList(boq) || '(ไม่มี)'}\n\nบรรทัดที่อ่านจากเอกสารจัดซื้อ\n${docLines}\n\nจับคู่ทุกบรรทัดในเอกสารกับรายการ BOQ ด้านบน`,
        },
      ],
    })
    if (response.stop_reason === 'refusal') return { status: 'failed', reason: 'Claude ปฏิเสธการจับคู่รายการ' }
    if (response.stop_reason === 'max_tokens') return { status: 'failed', reason: 'รายการยาวเกินกำหนด' }
    const out = response.parsed_output
    if (!out) return { status: 'failed', reason: 'อ่านคำตอบไม่ได้' }
    return { status: 'ok', matches: out.lines }
  } catch (e) {
    console.error('จับคู่รายการกับ BOQ ไม่สำเร็จ:', e)
    return { status: 'failed', reason: describeApiError(e) }
  }
}
