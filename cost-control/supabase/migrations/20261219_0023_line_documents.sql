-- ============================================================
-- อ่านเอกสารที่ส่งเข้ากลุ่มไลน์ทันทีที่รับ: ชนิดเอกสาร เลขที่ เลขงาน ผู้ขาย และเลขเอกสารที่อ้างถึง
-- กล่องไลน์ใช้ข้อมูลนี้จัดชุดตามใบสั่งซื้อ แทนการเดาจากเวลาที่ส่ง
-- รันไฟล์นี้ใน Supabase SQL Editor หลังไฟล์ 0022
-- ============================================================

alter table public.line_messages
  add column if not exists doc_kind text,             -- purchase_order, purchase_request, quotation, invoice, receipt, delivery_note, other
  add column if not exists doc_no text,
  add column if not exists doc_job text,
  add column if not exists doc_supplier text,
  add column if not exists doc_date date,
  add column if not exists doc_total numeric(14, 2),
  add column if not exists doc_refs text[] not null default '{}',  -- เลขเอกสารอื่นที่พิมพ์อยู่ในใบนี้ เช่น เลข PR ในใบ PO
  add column if not exists doc_page text,             -- หน้า เช่น 1/2
  add column if not exists doc_read_at timestamptz,
  add column if not exists doc_read_error text,
  add column if not exists doc_reading_since timestamptz;

create index if not exists line_messages_unread_idx on public.line_messages (sent_at)
  where kind <> 'text' and doc_read_at is null and file_path is not null;

notify pgrst, 'reload schema';
