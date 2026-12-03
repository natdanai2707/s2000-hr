-- ============================================================
-- Feature: เช็คอิน/เอาท์ได้แม้ GPS ไม่ทำงาน (อุบัติเหตุ / มือถือมีปัญหา)
--  ต้องถ่ายรูปยืนยัน + ใส่เหตุผลทุกครั้ง, ระบบติดป้ายไว้ให้ HR ตรวจ และแจ้งทาง LINE
-- เพิ่มคอลัมน์ nullable/มี default — ไม่กระทบ schema เดิม
-- รันใน Supabase SQL Editor (รันซ้ำได้)
-- ============================================================
alter table public.attendance_logs add column if not exists gps_missing boolean not null default false; -- เช็คอินโดยไม่มี GPS
alter table public.attendance_logs add column if not exists gps_missing_reason text;                    -- เหตุผลตอนเช็คอิน
alter table public.attendance_logs add column if not exists check_out_gps_missing boolean not null default false;
alter table public.attendance_logs add column if not exists check_out_gps_reason text;                  -- เหตุผลตอนเช็คเอาท์
alter table public.attendance_logs add column if not exists check_out_selfie_url text;                  -- รูปยืนยันตอนเช็คเอาท์
