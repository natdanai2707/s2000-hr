-- ============================================================
-- Feature: จัดการวันหยุดในแอป + OT คิดอัตราตามประเภทวัน
--  - ตั้งค่า OT: วันทำงาน 1.5 / วันหยุดประจำสัปดาห์ 2 / วันหยุดนักขัตฤกษ์ 3
--    วันหยุดประจำสัปดาห์ค่าเริ่มต้น = อาทิตย์ (บริษัททำงานวันเสาร์) แก้ได้ในหน้าตั้งค่า
--  - เปิดสิทธิ์ให้แอปเพิ่ม/แก้วันหยุด (ไม่มีลบ — ใช้ปิดใช้งานแทน)
-- รันหลัง migration 0004 ใน Supabase SQL Editor (รันซ้ำได้)
-- ============================================================

insert into public.app_settings (key, value) values
  ('ot', '{"normal": 1.5, "rest_day": 2, "holiday": 3, "rest_days": [0]}')
on conflict (key) do nothing;

-- holidays: แอปเพิ่ม/แก้ได้ (ถ้าตารางเปิด RLS อยู่)
drop policy if exists "holidays select" on public.holidays;
create policy "holidays select" on public.holidays for select to anon, authenticated using (true);
drop policy if exists "holidays insert" on public.holidays;
create policy "holidays insert" on public.holidays for insert to anon, authenticated with check (true);
drop policy if exists "holidays update" on public.holidays;
create policy "holidays update" on public.holidays for update to anon, authenticated using (true) with check (true);

-- ห้ามลบวันหยุด (ใช้ปิดใช้งานแทน เพื่อให้คำนวณ OT ย้อนหลังได้ถูก)
drop trigger if exists no_delete on public.holidays;
create trigger no_delete before delete on public.holidays
  for each row execute function public.prevent_delete();
