import type { ExtractedDoc, DocumentKind } from './extract'
import type { ReviewedLine } from './review'

// ผลอ่านเอกสารจัดซื้อหนึ่งใบ ใช้ทั้งฝั่งเซิร์ฟเวอร์และฟอร์ม
export interface PurchaseDocumentResult {
  // โครงการที่ใช้อ่าน: ที่ผู้ใช้เลือก หรือที่หาได้จากเลขงานในเอกสาร null = ยังหาไม่ได้ ผู้ใช้ต้องเลือก
  project_id: string | null
  job_reference: string | null
  // null เมื่อยังไม่รู้โครงการ ไฟล์จะอัปโหลดตอนผู้ใช้เลือกโครงการ
  attachment_path: string | null
  // null เมื่ออ่านด้วย Claude ไม่ได้ ไฟล์ยังแนบไว้ได้ ผู้ใช้กรอกรายการเอง
  read_error: string | null
  supplier_name: string | null
  // ชนิดเอกสารที่ Claude อ่านได้ null = อ่านไม่ได้ ใช้แยก PR และใบเสนอราคาที่แนบมาประกอบ PO ไม่ให้บันทึกซ้ำ
  document_kind: DocumentKind | null
  document_no: string | null
  document_date: string | null
  grand_total: number | null
  total_excl_vat: number | null
  // ยอดตามเอกสาร หลังส่วนลด ก่อน VAT (ไม่มี VAT = ยอดจ่าย) ใช้เทียบกับยอดที่บันทึก
  printed_total_excl_vat: number | null
  // เอกสารไม่มี VAT (ผู้ขายไม่ได้จด VAT) ฟอร์มเริ่มที่ ไม่มี VAT
  vat_exempt: boolean
  // ราคาในรายการถูกถอด VAT ออกแล้ว ใช้ตอนผู้ใช้เปลี่ยนเป็นไม่มี VAT จะได้คืนราคาเต็ม
  vat_removed: boolean
  lines: ReviewedLine[]
  issues: string[]
  notes: string[]
  warnings: string[]
  // เอกสารที่อ่านแล้วเมื่อยังไม่รู้โครงการ ส่งกลับมาพร้อมโครงการที่เลือก จะได้ไม่ต้องให้ Claude อ่านรูปซ้ำ
  unassigned_doc: ExtractedDoc | null
}

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  purchase_order: 'ใบสั่งซื้อ',
  purchase_request: 'ใบขอซื้อ',
  quotation: 'ใบเสนอราคา',
  invoice: 'ใบแจ้งหนี้',
  receipt: 'ใบเสร็จ',
  delivery_note: 'ใบส่งของ',
  other: 'เอกสารอื่น',
}

// เอกสารที่ใช้บันทึกการสั่งซื้อจริง กับเอกสารที่แนบมาประกอบ (รายการซ้ำกับใบสั่งซื้อ ห้ามนับซ้ำ)
const PRIMARY_KINDS: DocumentKind[] = ['purchase_order', 'invoice', 'receipt']
const SUPPORTING_KINDS: DocumentKind[] = ['purchase_request', 'quotation', 'delivery_note']

/** ใบนี้เป็นเอกสารประกอบเมื่อเป็น PR ใบเสนอราคา หรือใบส่งของ และในชุดเดียวกันมีใบสั่งซื้อหรือใบแจ้งหนี้อยู่แล้ว */
export function isSupportingDocument(kind: DocumentKind | null, others: (DocumentKind | null)[]): boolean {
  return !!kind && SUPPORTING_KINDS.includes(kind) && others.some(k => !!k && PRIMARY_KINDS.includes(k))
}
