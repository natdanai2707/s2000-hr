import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { analysisEnabled, anthropicClient, CLAUDE_MODEL, describeApiError } from '@/lib/anthropic'
import { DOCUMENT_KINDS } from '@/lib/purchase/extract'
import { isSpreadsheet } from './jobs'

// อ่านหัวเอกสารที่ส่งเข้ากลุ่มไลน์: ชนิด เลขที่ เลขงาน ผู้ขาย และเลขเอกสารอื่นที่อ้างถึง
// ใช้จัดชุดในกล่องไลน์เท่านั้น ยังไม่อ่านรายการสินค้า (อ่านเต็มตอนผู้ใช้กดบันทึก)

const IdentifySchema = z.object({
  document_kind: z
    .enum(DOCUMENT_KINDS)
    .describe('purchase_order ใบสั่งซื้อ (PO) ที่ออกให้ผู้ขาย, purchase_request ใบขอซื้อ (PR) ภายในบริษัท, quotation ใบเสนอราคาจากผู้ขาย, invoice ใบกำกับภาษีหรือใบแจ้งหนี้, receipt ใบเสร็จหรือบิลเงินสด, delivery_note ใบส่งของ, other อื่นๆ'),
  document_no: z.string().nullable().describe('เลขที่ของเอกสารใบนี้ตามที่พิมพ์ทุกตัวอักษร'),
  job_reference: z.string().nullable().describe('เลขงานหรือ JOB เช่น A6812-02 (S079) ตามที่พิมพ์ null ถ้าไม่มี'),
  supplier_name: z.string().nullable().describe('ชื่อผู้ขาย ไม่ใช่ เอส-2000 ซึ่งเป็นผู้ซื้อ null ถ้าไม่มี เช่น ใบขอซื้อภายใน'),
  document_date: z.string().nullable().describe('วันที่เอกสาร YYYY-MM-DD ปี ค.ศ. ถ้าเป็น พ.ศ. ลบ 543'),
  grand_total: z.number().nullable().describe('ยอดสุทธิตามที่พิมพ์'),
  referenced_numbers: z.array(z.string()).describe('เลขที่เอกสารอื่นที่พิมพ์ในใบนี้ เช่น เลขใบขอซื้อ เลขใบเสนอราคา เลขใบสั่งซื้อที่อ้างอิง ไม่รวมเลขที่ของใบนี้เอง ไม่รวมเบอร์โทรและเลขผู้เสียภาษี'),
  page: z.string().nullable().describe('เลขหน้าถ้าพิมพ์ไว้ เช่น 1/2'),
})
export type IdentifiedDoc = z.infer<typeof IdentifySchema>

const SYSTEM = `คุณคือผู้ช่วยคัดแยกเอกสารจัดซื้อของบริษัทรับเหมางานเหล็ก เอส-2000 สตีล แฟบริเคท
อ่านเฉพาะหัวและท้ายเอกสาร บอกชนิด เลขที่ เลขงาน ผู้ขาย วันที่ ยอดสุทธิ และเลขเอกสารอื่นที่อ้างถึง
อ่านตามที่พิมพ์เท่านั้น ห้ามเดา ช่องไหนไม่มีหรืออ่านไม่ออกให้ null`

export type IdentifyOutcome = { status: 'ok'; doc: IdentifiedDoc } | { status: 'off' } | { status: 'failed'; reason: string }

export async function identifyDocument(file: { data: string; mediaType: string }): Promise<IdentifyOutcome> {
  if (!analysisEnabled()) return { status: 'off' }
  const media = file.mediaType
  const source =
    media === 'application/pdf'
      ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } } as const)
      : media === 'image/png' || media === 'image/jpeg' || media === 'image/webp' || media === 'image/gif'
        ? ({ type: 'image', source: { type: 'base64', media_type: media, data: file.data } } as const)
        : null
  if (!source) return { status: 'failed', reason: `ไม่รองรับไฟล์ชนิด ${media}` }
  try {
    const response = await anthropicClient().beta.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: 4000,
      system: SYSTEM,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(IdentifySchema) },
      messages: [{ role: 'user', content: [source, { type: 'text', text: 'คัดแยกเอกสารนี้' }] }],
    })
    if (response.stop_reason === 'refusal') return { status: 'failed', reason: 'Claude ปฏิเสธการอ่านเอกสารนี้' }
    if (response.stop_reason === 'max_tokens') return { status: 'failed', reason: 'คำตอบยาวเกินกำหนด' }
    const doc = response.parsed_output
    return doc ? { status: 'ok', doc } : { status: 'failed', reason: 'อ่านคำตอบไม่ได้' }
  } catch (e) {
    console.error('คัดแยกเอกสารจากไลน์ไม่สำเร็จ:', e)
    return { status: 'failed', reason: describeApiError(e) }
  }
}

const validDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null)

// อ่านไฟล์ที่ยังไม่ได้อ่าน จองแถวก่อนอ่าน กันสองคำขออ่านไฟล์เดียวกันพร้อมกัน
export async function identifyLineMessages(db: SupabaseClient, ids: string[]): Promise<number> {
  if (!analysisEnabled()) return 0
  const stale = new Date(Date.now() - 5 * 60000).toISOString()
  let done = 0
  await Promise.all(
    ids.map(async id => {
      const { data: claimed } = await db
        .from('line_messages')
        .update({ doc_reading_since: new Date().toISOString() })
        .eq('id', id)
        .is('doc_read_at', null)
        .not('file_path', 'is', null)
        .or(`doc_reading_since.is.null,doc_reading_since.lt.${stale}`)
        .select('file_path, file_name, content_type')
        .maybeSingle()
      if (!claimed) return
      // ไฟล์ Excel (BOQ) ไม่ต้องให้ Claude คัดแยก อ่านตอนนำเข้า BOQ
      if (isSpreadsheet(claimed as { content_type: string | null; file_name: string | null })) {
        await db.from('line_messages').update({ doc_kind: 'other', doc_read_at: new Date().toISOString(), doc_reading_since: null }).eq('id', id)
        return
      }
      const { data: blob, error } = await db.storage.from('project-files').download(claimed.file_path as string)
      const outcome: IdentifyOutcome = error || !blob
        ? { status: 'failed', reason: `เปิดไฟล์ไม่ได้: ${error?.message ?? 'ไม่พบไฟล์'}` }
        : await identifyDocument({ data: Buffer.from(await blob.arrayBuffer()).toString('base64'), mediaType: (claimed.content_type as string | null) ?? blob.type })
      if (outcome.status === 'off') {
        await db.from('line_messages').update({ doc_reading_since: null }).eq('id', id)
        return
      }
      const patch =
        outcome.status === 'ok'
          ? {
              doc_kind: outcome.doc.document_kind,
              doc_no: outcome.doc.document_no?.slice(0, 80) ?? null,
              doc_job: outcome.doc.job_reference?.slice(0, 120) ?? null,
              doc_supplier: outcome.doc.supplier_name?.slice(0, 200) ?? null,
              doc_date: validDate(outcome.doc.document_date),
              doc_total: outcome.doc.grand_total,
              doc_refs: outcome.doc.referenced_numbers.map(r => r.slice(0, 80)).slice(0, 10),
              doc_page: outcome.doc.page?.slice(0, 20) ?? null,
              doc_read_error: null,
            }
          : { doc_read_error: outcome.reason.slice(0, 300) }
      await db.from('line_messages').update({ ...patch, doc_read_at: new Date().toISOString(), doc_reading_since: null }).eq('id', id)
      done++
    }),
  )
  return done
}

/** ไฟล์ที่ยังไม่ได้อ่าน (ใหม่สุดก่อน) */
export async function unreadLineMessageIds(db: SupabaseClient, limit = 8): Promise<string[]> {
  const { data } = await db
    .from('line_messages')
    .select('id')
    .neq('kind', 'text')
    .is('doc_read_at', null)
    .not('file_path', 'is', null)
    .order('sent_at', { ascending: false })
    .limit(limit)
  return (data ?? []).map(r => r.id as string)
}
