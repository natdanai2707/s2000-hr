-- ============================================================
-- Feature: หัวหน้า/HR "ไม่อนุมัติ" บันทึกงานได้ พร้อมเหตุผล
--  work_logs.approval_status รองรับค่า 'rejected' (คอลัมน์เดิมเป็น text อยู่แล้ว)
--  เพิ่มคอลัมน์เก็บเหตุผล — พนักงานแก้ไขแล้วส่งใหม่ สถานะกลับเป็น pending
-- รันใน Supabase SQL Editor (รันซ้ำได้)
-- ============================================================
alter table public.work_logs add column if not exists rejection_reason text;
