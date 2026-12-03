-- ============================================================
-- Feature: ลบพนักงานที่เพิ่มผิด (เฉพาะคนที่ยังไม่มีข้อมูลใดๆ ในระบบ)
--  - ตรวจทุกตารางที่ผูกกับพนักงาน ถ้ามีข้อมูลแม้ 1 แถว จะไม่ลบ (ให้ใช้ "ปิดใช้งาน" แทน)
--  - เก็บสำเนาข้อมูลพนักงานที่ลบไว้ใน audit_log ทุกครั้ง
--  - ตารางอื่นยังห้ามลบเหมือนเดิม
-- รันหลัง migration 0004 ใน Supabase SQL Editor (รันซ้ำได้)
-- ============================================================

-- อนุญาตลบเฉพาะเมื่อถูกเรียกผ่านฟังก์ชันด้านล่าง (ตั้งค่าเฉพาะใน transaction นั้น)
create or replace function public.prevent_delete() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'employees' and current_setting('app.allow_employee_delete', true) = 'on' then
    return old;
  end if;
  raise exception 'ห้ามลบข้อมูลในตาราง % — ใช้การยกเลิกแทนเพื่อเก็บประวัติ', tg_table_name;
end $$;

create or replace function public.delete_employee_if_unused(p_id uuid, p_actor text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  emp jsonb;
  n int;
  t text;
begin
  select to_jsonb(e) into emp from public.employees e where e.id = p_id;
  if emp is null then
    return 'not_found';
  end if;

  foreach t in array array['leave_requests','work_logs','ot_requests','attendance_logs',
                           'payroll_run_lines','payroll_adjustments','payroll_overrides'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select count(*) from public.%I where employee_id = $1', t) into n using p_id;
      if n > 0 then
        return 'has_data:' || t;
      end if;
    end if;
  end loop;

  perform set_config('app.allow_employee_delete', 'on', true);
  delete from public.approval_chains where employee_id = p_id;   -- สายอนุมัติเป็นแค่การตั้งค่า
  delete from public.employees where id = p_id;
  perform set_config('app.allow_employee_delete', 'off', true);

  insert into public.audit_log (entity, entity_id, action, detail, actor)
  values ('employees', p_id::text, 'delete_unused', emp, p_actor);
  return 'deleted';
end $$;

grant execute on function public.delete_employee_if_unused(uuid, text) to anon, authenticated;
