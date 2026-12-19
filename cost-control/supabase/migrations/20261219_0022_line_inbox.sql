-- ============================================================
-- กล่องรับเอกสารจากไลน์กลุ่มจัดซื้อ
-- บอท LINE Official Account อยู่ในกลุ่ม รับข้อความ รูป และไฟล์ PDF ที่ส่งเข้ากลุ่ม เก็บไว้ให้ตรวจและบันทึกในเว็บ
-- บอทเขียนผ่าน service role เท่านั้น ผู้ใช้อ่านและทำเครื่องหมายว่าจัดการแล้วได้ตามบทบาท
-- รันไฟล์นี้ใน Supabase SQL Editor
-- ============================================================

create table if not exists public.line_groups (
  group_id text primary key,
  name text,
  joined_at timestamptz not null default now(),
  left_at timestamptz
);

create table if not exists public.line_messages (
  id uuid primary key default gen_random_uuid(),
  message_id text not null unique,          -- id ข้อความของไลน์ กันบันทึกซ้ำเมื่อไลน์ส่ง webhook ซ้ำ
  source_type text not null,                -- group, room, user
  group_id text,                            -- กลุ่มหรือห้อง (ว่างเมื่อแชตตรงกับบอท)
  user_id text,                             -- ผู้ส่ง
  sender_name text,
  kind text not null check (kind in ('text', 'image', 'file')),
  text text,
  file_path text,                           -- ไฟล์ใน storage project-files ใต้ line/
  file_name text,
  content_type text,
  image_set_id text,                        -- รูปที่ส่งพร้อมกันหลายรูปในครั้งเดียว
  image_set_index integer,
  image_set_total integer,
  fetch_error text,                         -- ดึงรูปจากไลน์ไม่สำเร็จ
  sent_at timestamptz not null,
  handled_at timestamptz,                   -- บันทึกแล้วหรือข้ามแล้ว
  handled_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists line_messages_sent_at_idx on public.line_messages (sent_at desc);
create index if not exists line_messages_pending_idx on public.line_messages (sent_at desc) where handled_at is null;

alter table public.line_groups enable row level security;
alter table public.line_messages enable row level security;

drop policy if exists line_groups_select on public.line_groups;
create policy line_groups_select on public.line_groups for select to authenticated
  using (public.current_role_name() in ('management', 'admin', 'purchasing'));

drop policy if exists line_messages_select on public.line_messages;
create policy line_messages_select on public.line_messages for select to authenticated
  using (public.current_role_name() in ('management', 'admin', 'purchasing'));

-- ผู้ใช้แก้ได้แค่สถานะจัดการแล้ว ช่องอื่นมาจากไลน์ ห้ามแก้
drop policy if exists line_messages_update on public.line_messages;
create policy line_messages_update on public.line_messages for update to authenticated
  using (public.current_role_name() in ('management', 'admin', 'purchasing'))
  with check (public.current_role_name() in ('management', 'admin', 'purchasing'));
revoke update on public.line_messages from authenticated;
grant update (handled_at, handled_by) on public.line_messages to authenticated;

notify pgrst, 'reload schema';
