-- ============================================================
-- Feature: ระบบรอบเงินเดือนครบวงจร (แทน Excel)
--  1) รายการปรับปรุงเงินเดือน (เงินได้/รายการหัก manual ไม่จำกัดรายการ, ผ่อนหลายงวดได้)
--  2) รอบจ่ายเงิน (payroll_runs) + ภาพนิ่งยอดจ่ายตอนปิดรอบ (payroll_run_lines)
--  3) ข้อมูลบัญชีธนาคาร/ค่าโทรศัพท์/ค่าสึกหรอรถ ของพนักงาน
--  4) ตั้งค่า ปกส. / หัวไฟล์ Payroll ธนาคาร (app_settings)
--  5) บันทึกประวัติการแก้ไข (audit_log) + กันการลบข้อมูลสำคัญทุกตาราง
-- เพิ่มตาราง/คอลัมน์ใหม่เท่านั้น — ไม่กระทบ schema เดิม
-- รันไฟล์นี้ใน Supabase SQL Editor (รันซ้ำได้)
-- ============================================================

-- ---------- 1) ข้อมูลเพิ่มของพนักงาน ----------
alter table public.employees add column if not exists bank_code text default '006';        -- 006 = กรุงไทย
alter table public.employees add column if not exists bank_account text;                    -- เลขบัญชี (ตัวเลขล้วน)
alter table public.employees add column if not exists phone_allowance numeric not null default 0;   -- ค่าโทรศัพท์/เดือน (คิดฐาน ปกส.)
alter table public.employees add column if not exists vehicle_allowance numeric not null default 0; -- ค่าสึกหรอรถ/เดือน
alter table public.employees add column if not exists sso_exempt boolean not null default false;    -- ไม่หัก ปกส. (เช่น กรรมการ)

-- ใครเป็นคนอนุมัติ/บันทึกแทน (เก็บชื่อไว้ตรวจย้อนหลัง)
alter table public.work_logs add column if not exists approved_by_name text;
alter table public.work_logs add column if not exists paid_run_id uuid;          -- รอบเงินเดือนที่จ่าย OT/เบี้ยเลี้ยงของบันทึกนี้แล้ว
alter table public.leave_requests add column if not exists entered_by text;      -- HR บันทึกแทนพนักงาน
alter table public.leave_requests add column if not exists decided_by_name text; -- ชื่อผู้อนุมัติ/ไม่อนุมัติล่าสุด
alter table public.ot_requests add column if not exists decided_by_name text;

-- ---------- 2) ตั้งค่าระบบ ----------
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

insert into public.app_settings (key, value) values
  ('sso', '{"rate": 0.05, "cap": 875}'),
  ('payroll', '{"go_live_date": "2026-11-26"}'),
  ('bank_file', '{
     "company_short": "S-2000",
     "company_name_th": "บริษัท เอส-2000 สตีล แฟบริเคท จำกัด",
     "company_name_en": "S-2000 STEEL FABRICATE",
     "address": "1 หมู่1 ถ.ชุมแสง",
     "province": "สงขลา",
     "subdistrict": "บ้านพรุ",
     "district": "หาดใหญ่",
     "zipcode": "90250",
     "tax_id": "0905540001241",
     "bank_code": "006",
     "company_code": "LSMEA06289",
     "debit_ref": "9116030001",
     "header_d_monthly": "3",
     "header_d_daily": "5"
   }')
on conflict (key) do nothing;

-- ---------- 3) รอบจ่ายเงิน ----------
create table if not exists public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  employee_type text not null check (employee_type in ('monthly', 'daily')),
  pay_month text not null,                      -- YYYY-MM
  round int not null default 0,                 -- 0 = รายเดือน, 1/2 = งวดรายวัน
  wage_start date not null,                     -- ช่วงคิดค่าแรง/เงินเดือน/ลา/สาย
  wage_end date not null,
  extras_start date not null,                   -- ช่วงคิด OT/เบี้ยเลี้ยง/ค่าน้ำ
  extras_end date not null,
  pay_date date not null,
  status text not null default 'draft' check (status in ('draft', 'locked', 'paid')),
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  locked_by text,
  locked_at timestamptz,
  paid_at timestamptz,
  lock_version int not null default 0,          -- ปิดรอบครั้งที่เท่าไร (เปิด-ปิดใหม่ = เวอร์ชันใหม่ เก็บของเก่าไว้)
  unique (employee_type, pay_month, round)
);

-- ภาพนิ่งยอดจ่ายของแต่ละคน ณ เวลาปิดรอบ (สลิปทางการ — ไม่เปลี่ยนแม้เรทเปลี่ยนภายหลัง)
create table if not exists public.payroll_run_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs(id),
  employee_id uuid not null,
  snapshot jsonb not null,
  net_pay numeric not null,
  bank_amount numeric not null,
  version int not null default 1,               -- ตรงกับ payroll_runs.lock_version = ยอดทางการ
  created_at timestamptz not null default now(),
  unique (run_id, employee_id, version)
);

-- HR แก้ค่าในรอบได้ (เช่น จำนวนวันทำงาน) โดยไม่แตะข้อมูลต้นทาง
create table if not exists public.payroll_overrides (
  run_id uuid not null references public.payroll_runs(id),
  employee_id uuid not null,
  work_days numeric,
  reason text,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (run_id, employee_id)
);

-- ---------- 4) รายการปรับปรุงเงินเดือน ----------
create table if not exists public.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null,
  pay_month text not null,                      -- YYYY-MM ที่จะจ่าย/หัก
  round int not null default 0,                 -- 0 = รายเดือน, 1/2 = งวดรายวัน
  kind text not null check (kind in ('income', 'deduction')),
  category text not null,
  description text,
  amount numeric not null check (amount > 0),
  sso_included boolean not null default false,  -- นำไปคิดฐาน ปกส.
  installment_group uuid,                       -- ผ่อนหลายงวด: กลุ่มเดียวกัน
  installment_no int,
  installment_total int,
  created_by text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,                        -- ยกเลิก (ไม่ลบจริง)
  voided_by text,
  void_reason text
);
create index if not exists payroll_adjustments_month_idx on public.payroll_adjustments (pay_month, round);
create index if not exists payroll_adjustments_emp_idx on public.payroll_adjustments (employee_id);

-- ---------- 5) ประวัติการแก้ไข ----------
create table if not exists public.audit_log (
  id bigserial primary key,
  entity text not null,
  entity_id text,
  action text not null,
  detail jsonb,
  actor text,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_entity_idx on public.audit_log (entity, entity_id);

-- ---------- 6) RLS: แอปใช้ anon key — เปิด select/insert/update แต่ไม่มี delete ----------
do $$
declare t text;
begin
  foreach t in array array['app_settings','payroll_runs','payroll_run_lines','payroll_overrides','payroll_adjustments','audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "%s select" on public.%I', t, t);
    execute format('create policy "%s select" on public.%I for select to anon, authenticated using (true)', t, t);
    execute format('drop policy if exists "%s insert" on public.%I', t, t);
    execute format('create policy "%s insert" on public.%I for insert to anon, authenticated with check (true)', t, t);
    if t <> 'audit_log' then
      execute format('drop policy if exists "%s update" on public.%I', t, t);
      execute format('create policy "%s update" on public.%I for update to anon, authenticated using (true) with check (true)', t, t);
    end if;
  end loop;
end $$;

-- ---------- 7) กันข้อมูลหาย: ห้ามลบแถวในตารางสำคัญ (ใช้ยกเลิก/เปลี่ยนสถานะแทน) ----------
create or replace function public.prevent_delete() returns trigger
language plpgsql as $$
begin
  raise exception 'ห้ามลบข้อมูลในตาราง % — ใช้การยกเลิกแทนเพื่อเก็บประวัติ', tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array['employees','leave_requests','work_logs','ot_requests','attendance_logs',
                           'approval_actions','ot_approval_actions',
                           'payroll_runs','payroll_run_lines','payroll_overrides','payroll_adjustments','audit_log'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists no_delete on public.%I', t);
      execute format('create trigger no_delete before delete on public.%I for each row execute function public.prevent_delete()', t);
    end if;
  end loop;
end $$;

-- ---------- 8) ปิดรอบแล้วห้ามแก้ยอด ----------
-- 8.1 ภาพนิ่งยอดจ่ายแก้ไม่ได้
create or replace function public.payroll_lines_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'ยอดจ่ายของรอบที่ปิดแล้วแก้ไขไม่ได้';
end $$;
drop trigger if exists lines_immutable on public.payroll_run_lines;
create trigger lines_immutable before update on public.payroll_run_lines
  for each row execute function public.payroll_lines_immutable();

-- 8.2 รายการปรับปรุง/ค่าแก้ไข ของรอบที่ปิดแล้ว เพิ่ม/แก้ไม่ได้
create or replace function public.payroll_guard_locked() returns trigger
language plpgsql as $$
declare emp_type text; locked boolean;
begin
  if tg_table_name = 'payroll_adjustments' then
    select employee_type into emp_type from public.employees where id = new.employee_id;
    select exists(
      select 1 from public.payroll_runs r
      where r.employee_type = emp_type and r.pay_month = new.pay_month
        and r.round = new.round and r.status <> 'draft'
    ) into locked;
  else
    select exists(select 1 from public.payroll_runs r where r.id = new.run_id and r.status <> 'draft') into locked;
  end if;
  if locked then
    raise exception 'รอบเงินเดือนนี้ปิดแล้ว — เปิดรอบก่อนจึงจะแก้ไขได้';
  end if;
  return new;
end $$;
drop trigger if exists guard_locked on public.payroll_adjustments;
create trigger guard_locked before insert or update on public.payroll_adjustments
  for each row execute function public.payroll_guard_locked();
drop trigger if exists guard_locked on public.payroll_overrides;
create trigger guard_locked before insert or update on public.payroll_overrides
  for each row execute function public.payroll_guard_locked();
