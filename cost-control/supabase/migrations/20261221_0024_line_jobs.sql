-- ============================================================
-- เปิดงานจากกลุ่มไลน์
-- line_groups.purpose: jobs = กลุ่มแจ้งเปิด Job (ไฟล์ BOQ และ PO ลูกค้า ไม่เข้ากล่องจัดซื้อ), purchase = กลุ่มจัดซื้อ
-- ว่าง = ยังไม่กำหนด ถือเป็นกลุ่มจัดซื้อ บอทตั้งเป็น jobs เองเมื่อกลุ่มใหม่ได้รับข้อความแจ้งเปิด Job
-- line_messages.project_id: โครงการที่เปิดจากข้อความนี้ และไฟล์ที่เก็บไว้กับโครงการ
-- รันไฟล์นี้ใน Supabase SQL Editor
-- ============================================================

alter table public.line_groups add column if not exists purpose text;
alter table public.line_groups drop constraint if exists line_groups_purpose_check;
alter table public.line_groups add constraint line_groups_purpose_check check (purpose is null or purpose in ('purchase', 'jobs'));

alter table public.line_messages add column if not exists project_id uuid references public.projects (id) on delete set null;
create index if not exists line_messages_project_idx on public.line_messages (project_id) where project_id is not null;

notify pgrst, 'reload schema';
