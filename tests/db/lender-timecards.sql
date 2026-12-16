-- Lender selected-tab access and database-locked timecards (synthetic data, disposable database).
\set ON_ERROR_STOP 1
begin;
insert into public.profiles(id, full_name, role) values
 ('a1000000-0000-4000-8000-00000000000a','Admin','admin'),('d1000000-0000-4000-8000-00000000000d','PM','employee'),
 ('f1000000-0000-4000-8000-00000000000f','Foreman','employee'),('c1000000-0000-4000-8000-00000000000c','Lender A','lender'),
 ('c2000000-0000-4000-8000-00000000000c','Lender other','lender'),('e1000000-0000-4000-8000-00000000000e','Field user','employee');
insert into public.companies(id, name) values ('0a100000-0000-4000-8000-000000000001','GC');
insert into public.company_users(company_id, user_id) values ('0a100000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-00000000000a');
insert into public.projects(id, company_id, name) values ('0c100000-0000-4000-8000-00000000000a','0a100000-0000-4000-8000-000000000001','Orchard (synthetic)');
insert into public.project_members(project_id, user_id, role) values
 ('0c100000-0000-4000-8000-00000000000a','d1000000-0000-4000-8000-00000000000d','pm'),
 ('0c100000-0000-4000-8000-00000000000a','f1000000-0000-4000-8000-00000000000f','foreman'),
 ('0c100000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000c','lender'),
 ('0c100000-0000-4000-8000-00000000000a','e1000000-0000-4000-8000-00000000000e','subcontractor');

-- PM grants lender A two tabs
set local role authenticated; select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-00000000000d',true) \g /dev/null
do $$ begin
  perform public.tc_lender_set_tabs('0c100000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000c',array['g702','lien_waivers']);
  begin perform public.tc_lender_set_tabs('0c100000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000c',array['g702','budget_internal']); raise exception 'unknown tab accepted';
  exception when check_violation then null; end;
  begin perform public.tc_lender_set_tabs('0c100000-0000-4000-8000-00000000000a','c2000000-0000-4000-8000-00000000000c',array['g702']); raise exception 'non-member lender granted';
  exception when sqlstate '22023' then null; end;
end $$;
reset role;
set local role authenticated; select set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-00000000000c',true) \g /dev/null
do $$ begin
  if public.tc_lender_tabs('0c100000-0000-4000-8000-00000000000a') <> array['g702','lien_waivers'] then raise exception 'lender sees wrong tabs'; end if;
  begin perform public.tc_lender_set_tabs('0c100000-0000-4000-8000-00000000000a','c1000000-0000-4000-8000-00000000000c',array['g702','g703','photos']); raise exception 'lender granted itself tabs';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated; select set_config('request.jwt.claim.sub','c2000000-0000-4000-8000-00000000000c',true) \g /dev/null
do $$ begin
  if cardinality(public.tc_lender_tabs('0c100000-0000-4000-8000-00000000000a')) <> 0 then raise exception 'unassigned lender sees tabs'; end if;
  if exists(select 1 from public.tc_lender_tab_grants) then raise exception 'other lender reads grants'; end if;
end $$;
reset role;

-- Timecards: foreman enters + submits, PM approves, lock holds
set local role authenticated; select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-00000000000f',true) \g /dev/null
create temp table ids(k text, v uuid) on commit drop; grant all on ids to authenticated;
do $$ declare r public.tc_timecards; r2 public.tc_timecards; begin
  r := public.tc_timecard_action('create', null, '{"project_id":"0c100000-0000-4000-8000-00000000000a","employee_name":"Joe Carpenter","work_date":"2026-12-14","cost_code":"06 10 00","regular_hours":8,"overtime_hours":1,"client_request_id":"99999999-0000-4000-8000-000000000001"}');
  r2 := public.tc_timecard_action('create', null, '{"project_id":"0c100000-0000-4000-8000-00000000000a","employee_name":"Joe Carpenter","work_date":"2026-12-14","cost_code":"06 10 00","regular_hours":8,"overtime_hours":1,"client_request_id":"99999999-0000-4000-8000-000000000001"}');
  if r.id <> r2.id then raise exception 'retried create made a duplicate'; end if;
  perform public.tc_timecard_action('submit', r.id);
  begin perform public.tc_timecard_action('approve', r.id); raise exception 'foreman approved';
  exception when insufficient_privilege then null; end;
  insert into ids values ('t1', r.id);
  r2 := public.tc_timecard_action('create', null, '{"project_id":"0c100000-0000-4000-8000-00000000000a","employee_name":"joe carpenter","work_date":"2026-12-14","cost_code":"03 30 00","regular_hours":16,"client_request_id":"99999999-0000-4000-8000-000000000002"}');
  begin perform public.tc_timecard_action('submit', r2.id); raise exception '24h cap not enforced';
  exception when sqlstate '22023' then null; end;
  begin update public.tc_timecards set regular_hours = 1; raise exception 'direct update allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role authenticated; select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-00000000000d',true) \g /dev/null
do $$ declare id_ uuid := (select v from ids where k='t1'); begin
  perform public.tc_timecard_action('approve', id_);
  begin perform public.tc_timecard_action('submit', id_); raise exception 'approved timecard reopened';
  exception when sqlstate '22023' then null; end;
  perform public.tc_timecard_action('export', id_, '{"batch_id":"b1"}');
  begin perform public.tc_timecard_action('export', id_, '{"batch_id":"b2"}'); raise exception 'exported twice';
  exception when sqlstate '22023' then null; end;
  if (select status from public.tc_timecards where id = id_) <> 'exported' then raise exception 'status wrong'; end if;
end $$;
reset role;
set local role authenticated; select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-00000000000e',true) \g /dev/null
do $$ begin
  if exists(select 1 from public.tc_timecards) then raise exception 'subcontractor reads crew timecards'; end if;
  begin perform public.tc_timecard_action('create', null, '{"project_id":"0c100000-0000-4000-8000-00000000000a","employee_name":"X","work_date":"2026-12-14","cost_code":"1","regular_hours":1}'); raise exception 'sub created timecard';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
\echo Lender tabs and timecards: all checks passed
