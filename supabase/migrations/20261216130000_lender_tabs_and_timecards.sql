-- Issue #39 slices 4 and 5.
-- (4) Lender selected-tab access: per project, the GC grants a lender user specific pay-application package
--     sections. The lender can read only their own grant; portal code must call tc_lender_tabs().
-- (5) Timecards with a database-enforced approval chain and lock (replaces the app-only lock for projects
--     that use the cloud): submit → approve/return; approved and exported rows cannot be changed.
create schema if not exists tc_suite_private;
revoke all on schema tc_suite_private from public, anon;
grant usage on schema tc_suite_private to authenticated;

create or replace function tc_suite_private.project_role(p_project uuid) returns text
language sql stable security definer set search_path = pg_catalog, public as $$
  select case
    when exists(select 1 from public.projects p join public.company_users cu on cu.company_id = p.company_id join public.profiles pr on pr.id = cu.user_id
                where p.id = p_project and cu.user_id = auth.uid() and cu.active and pr.active and pr.role::text in ('admin','executive')) then 'manager'
    else (select lower(m.role::text) from public.project_members m join public.profiles pr on pr.id = m.user_id
          where m.project_id = p_project and m.user_id = auth.uid() and m.active and pr.active limit 1) end;
$$;
revoke all on function tc_suite_private.project_role(uuid) from public, anon;
grant execute on function tc_suite_private.project_role(uuid) to authenticated; -- returns only the caller's own role; used by RLS policies

-- (4) lender grants
create table if not exists public.tc_lender_tab_grants(
  project_id uuid not null references public.projects(id),
  lender_user_id uuid not null references public.profiles(id),
  tabs text[] not null default '{}',
  granted_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (project_id, lender_user_id),
  constraint tc_lender_tabs_allowed check (tabs <@ array['g702','g703','change_orders','lien_waivers','photos','schedule','stored_materials','inspection_reports']::text[])
);
alter table public.tc_lender_tab_grants enable row level security;
drop policy if exists tc_lender_tab_grants_read on public.tc_lender_tab_grants;
create policy tc_lender_tab_grants_read on public.tc_lender_tab_grants for select to authenticated
  using (lender_user_id = auth.uid() or tc_suite_private.project_role(project_id) in ('manager','pm','apm'));
grant select on public.tc_lender_tab_grants to authenticated;

create or replace function public.tc_lender_set_tabs(p_project uuid, p_lender uuid, p_tabs text[])
returns public.tc_lender_tab_grants language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.tc_lender_tab_grants;
begin
  if coalesce(tc_suite_private.project_role(p_project), '') not in ('manager','pm') then raise exception 'Only the project manager or a company administrator can change lender access' using errcode = '42501'; end if;
  if not exists(select 1 from public.project_members m where m.project_id = p_project and m.user_id = p_lender and m.active and lower(m.role::text) = 'lender') then
    raise exception 'That user is not an active lender on this project' using errcode = '22023'; end if;
  insert into public.tc_lender_tab_grants(project_id, lender_user_id, tabs, granted_by) values (p_project, p_lender, coalesce(p_tabs, '{}'), auth.uid())
  on conflict (project_id, lender_user_id) do update set tabs = excluded.tabs, granted_by = excluded.granted_by, updated_at = now()
  returning * into r;
  return r;
end $$;

create or replace function public.tc_lender_tabs(p_project uuid) returns text[]
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select g.tabs from public.tc_lender_tab_grants g join public.project_members m on m.project_id = g.project_id and m.user_id = g.lender_user_id and m.active
                   where g.project_id = p_project and g.lender_user_id = auth.uid()), '{}'::text[]);
$$;
revoke all on function public.tc_lender_set_tabs(uuid, uuid, text[]), public.tc_lender_tabs(uuid) from public, anon;
grant execute on function public.tc_lender_set_tabs(uuid, uuid, text[]), public.tc_lender_tabs(uuid) to authenticated;

-- (5) timecards
create table if not exists public.tc_timecards(
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  employee_name text not null check (length(trim(employee_name)) > 0),
  employee_ref text,
  work_date date not null,
  cost_code text not null check (length(trim(cost_code)) > 0),
  regular_hours numeric(5,2) not null default 0 check (regular_hours >= 0),
  overtime_hours numeric(5,2) not null default 0 check (overtime_hours >= 0),
  notes text,
  status text not null default 'draft' check (status in ('draft','submitted','approved','rejected','exported')),
  client_request_id uuid unique,
  created_by uuid not null default auth.uid(),
  submitted_by uuid, submitted_at timestamptz,
  approved_by uuid, approved_at timestamptz,
  rejected_by uuid, rejected_at timestamptz, reject_reason text,
  export_batch text, exported_at timestamptz,
  created_at timestamptz not null default now(),
  constraint tc_timecards_day check (regular_hours + overtime_hours > 0 and regular_hours + overtime_hours <= 24)
);
create index if not exists tc_timecards_project_date on public.tc_timecards(project_id, work_date);
alter table public.tc_timecards enable row level security;
drop policy if exists tc_timecards_read on public.tc_timecards;
create policy tc_timecards_read on public.tc_timecards for select to authenticated
  using (tc_suite_private.project_role(project_id) in ('manager','pm','apm','superintendent','foreman') or created_by = auth.uid());
grant select on public.tc_timecards to authenticated;

-- All writes go through this function. Approved/exported rows are immutable.
create or replace function public.tc_timecard_action(p_action text, p_id uuid default null, p_data jsonb default '{}'::jsonb)
returns public.tc_timecards language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.tc_timecards; role_ text; day_total numeric;
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_action = 'create' then
    role_ := coalesce(tc_suite_private.project_role((p_data->>'project_id')::uuid), '');
    if role_ not in ('manager','pm','apm','superintendent','foreman') then raise exception 'Your role cannot enter timecards on this project' using errcode = '42501'; end if;
    select * into r from public.tc_timecards where client_request_id = (p_data->>'client_request_id')::uuid;
    if found then return r; end if;
    insert into public.tc_timecards(project_id, employee_name, employee_ref, work_date, cost_code, regular_hours, overtime_hours, notes, client_request_id)
    values ((p_data->>'project_id')::uuid, p_data->>'employee_name', p_data->>'employee_ref', (p_data->>'work_date')::date, p_data->>'cost_code',
            coalesce((p_data->>'regular_hours')::numeric, 0), coalesce((p_data->>'overtime_hours')::numeric, 0), p_data->>'notes', (p_data->>'client_request_id')::uuid)
    returning * into r;
    return r;
  end if;
  select * into r from public.tc_timecards where id = p_id for update;
  if not found then raise exception 'Timecard not found' using errcode = 'P0002'; end if;
  role_ := coalesce(tc_suite_private.project_role(r.project_id), '');
  if p_action = 'submit' then
    if role_ not in ('manager','pm','apm','superintendent','foreman') then raise exception 'Your role cannot submit timecards' using errcode = '42501'; end if;
    if r.status not in ('draft','rejected') then raise exception 'Only draft or returned timecards can be submitted' using errcode = '22023'; end if;
    select coalesce(sum(regular_hours + overtime_hours), 0) into day_total from public.tc_timecards
      where lower(employee_name) = lower(r.employee_name) and work_date = r.work_date and status <> 'rejected' and id <> r.id;
    if day_total + r.regular_hours + r.overtime_hours > 24 then raise exception 'More than 24 hours for % on %', r.employee_name, r.work_date using errcode = '22023'; end if;
    update public.tc_timecards set status = 'submitted', submitted_by = auth.uid(), submitted_at = now() where id = r.id returning * into r;
  elsif p_action = 'approve' then
    if role_ not in ('manager','pm','apm') then raise exception 'Only a project manager or administrator can approve timecards' using errcode = '42501'; end if;
    if r.status <> 'submitted' then raise exception 'Only submitted timecards can be approved' using errcode = '22023'; end if;
    if r.submitted_by = auth.uid() and role_ <> 'manager' then raise exception 'You cannot approve your own timecard' using errcode = '42501'; end if;
    update public.tc_timecards set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = r.id returning * into r;
  elsif p_action = 'reject' then
    if role_ not in ('manager','pm','apm') then raise exception 'Only a project manager or administrator can return timecards' using errcode = '42501'; end if;
    if r.status <> 'submitted' then raise exception 'Only submitted timecards can be returned' using errcode = '22023'; end if;
    if coalesce(trim(p_data->>'reason'), '') = '' then raise exception 'Give a reason for returning the timecard' using errcode = '22023'; end if;
    update public.tc_timecards set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), reject_reason = p_data->>'reason' where id = r.id returning * into r;
  elsif p_action = 'export' then
    if role_ not in ('manager','pm') then raise exception 'Only a project manager or administrator can export timecards' using errcode = '42501'; end if;
    if r.status <> 'approved' then raise exception 'Only approved, unexported timecards can be exported' using errcode = '22023'; end if;
    update public.tc_timecards set status = 'exported', export_batch = p_data->>'batch_id', exported_at = now() where id = r.id returning * into r;
  else raise exception 'Unknown action' using errcode = '22023'; end if;
  return r;
end $$;
revoke all on function public.tc_timecard_action(text, uuid, jsonb) from public, anon;
grant execute on function public.tc_timecard_action(text, uuid, jsonb) to authenticated;
