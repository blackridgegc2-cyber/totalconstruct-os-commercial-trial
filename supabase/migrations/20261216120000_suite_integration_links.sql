-- Suite integration: shared identifier crosswalk and sync-run log for TotalConnect ↔ Contractor Ledger
-- ↔ Blackridge Intelligence (Issue #39). TotalConnect is the system of record for project/company/
-- contact identity; external systems keep their own IDs and every pairing is recorded once here.
-- Writes go only through the security-definer functions below (company admins/executives);
-- members of the company can read. No secrets are stored here.
create schema if not exists tc_suite_private;
revoke all on schema tc_suite_private from public, anon;
grant usage on schema tc_suite_private to authenticated;

create table if not exists public.tc_suite_links(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  entity text not null check (entity in ('project','company','contact','sov_line','commitment','change_order','pay_application','cost_code')),
  tc_id text not null check (length(tc_id) between 1 and 200),
  system text not null check (system in ('contractor_ledger','blackridge_intelligence','quickbooks')),
  external_id text not null check (length(external_id) between 1 and 200),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (company_id, entity, tc_id, system, external_id),
  unique (company_id, system, entity, external_id)
);
create index if not exists tc_suite_links_tc on public.tc_suite_links(company_id, entity, tc_id);

create table if not exists public.tc_suite_sync_runs(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  project_id uuid not null,
  system text not null check (system in ('contractor_ledger','blackridge_intelligence')),
  direction text not null check (direction in ('push','pull')),
  idempotency_key uuid not null unique,
  status text not null default 'running' check (status in ('running','succeeded','conflicts','failed')),
  result jsonb not null default '{}'::jsonb,
  requested_by uuid not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists tc_suite_sync_runs_project on public.tc_suite_sync_runs(project_id, started_at desc);
alter table public.tc_suite_links enable row level security;
alter table public.tc_suite_sync_runs enable row level security;

create or replace function tc_suite_private.is_member(p_company uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists(select 1 from public.company_users cu join public.profiles pr on pr.id = cu.user_id
                where cu.company_id = p_company and cu.user_id = auth.uid() and cu.active and pr.active);
$$;
create or replace function tc_suite_private.is_manager(p_company uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists(select 1 from public.company_users cu join public.profiles pr on pr.id = cu.user_id
                where cu.company_id = p_company and cu.user_id = auth.uid() and cu.active and pr.active
                  and pr.role::text in ('admin','executive'));
$$;
revoke all on all functions in schema tc_suite_private from public, anon, authenticated;
grant execute on function tc_suite_private.is_member(uuid) to authenticated;

drop policy if exists tc_suite_links_member_read on public.tc_suite_links;
create policy tc_suite_links_member_read on public.tc_suite_links for select to authenticated using (tc_suite_private.is_member(company_id));
drop policy if exists tc_suite_sync_runs_member_read on public.tc_suite_sync_runs;
create policy tc_suite_sync_runs_member_read on public.tc_suite_sync_runs for select to authenticated using (tc_suite_private.is_member(company_id));
grant select on public.tc_suite_links, public.tc_suite_sync_runs to authenticated;

-- Start a sync. Same idempotency key returns the same run (a double click never starts two).
create or replace function public.tc_suite_begin_sync(p_project uuid, p_system text, p_direction text, p_idempotency uuid)
returns public.tc_suite_sync_runs language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_company uuid; v_run public.tc_suite_sync_runs;
begin
  select company_id into v_company from public.projects where id = p_project;
  if v_company is null then raise exception 'Project not found' using errcode = 'P0002'; end if;
  if not tc_suite_private.is_manager(v_company) then raise exception 'Only company administrators or executives can sync with the ledger' using errcode = '42501'; end if;
  select * into v_run from public.tc_suite_sync_runs where idempotency_key = p_idempotency;
  if found then
    if v_run.project_id <> p_project then raise exception 'Idempotency key already used for another project' using errcode = '22023'; end if;
    return v_run;
  end if;
  if exists(select 1 from public.tc_suite_sync_runs where project_id = p_project and system = p_system and status = 'running' and started_at > now() - interval '10 minutes') then
    raise exception 'A sync for this project is already running' using errcode = '55P03';
  end if;
  insert into public.tc_suite_sync_runs(company_id, project_id, system, direction, idempotency_key, requested_by)
  values (v_company, p_project, p_system, p_direction, p_idempotency, auth.uid()) returning * into v_run;
  return v_run;
end $$;

-- Finish a sync: store the structured result and record crosswalk links (idempotent).
create or replace function public.tc_suite_finish_sync(p_run uuid, p_status text, p_result jsonb, p_links jsonb)
returns public.tc_suite_sync_runs language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_run public.tc_suite_sync_runs; l jsonb;
begin
  select * into v_run from public.tc_suite_sync_runs where id = p_run for update;
  if not found then raise exception 'Sync run not found' using errcode = 'P0002'; end if;
  if v_run.requested_by <> auth.uid() or not tc_suite_private.is_manager(v_run.company_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_run.status <> 'running' then return v_run; end if;
  if p_status not in ('succeeded','conflicts','failed') then raise exception 'Invalid status' using errcode = '22023'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) loop
    insert into public.tc_suite_links(company_id, entity, tc_id, system, external_id, created_by)
    values (v_run.company_id, l->>'entity', l->>'tcId', l->>'system', l->>'externalId', auth.uid())
    on conflict do nothing;
  end loop;
  update public.tc_suite_sync_runs set status = p_status, result = coalesce(p_result, '{}'::jsonb), finished_at = now() where id = p_run returning * into v_run;
  return v_run;
end $$;
revoke all on function public.tc_suite_begin_sync(uuid, text, text, uuid), public.tc_suite_finish_sync(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.tc_suite_begin_sync(uuid, text, text, uuid), public.tc_suite_finish_sync(uuid, text, jsonb, jsonb) to authenticated;
