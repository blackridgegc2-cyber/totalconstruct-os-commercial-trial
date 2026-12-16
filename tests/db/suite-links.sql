-- Suite crosswalk and sync-run rules on a disposable database (scripts/ci-db.sh). Synthetic data only.
\set ON_ERROR_STOP 1
begin;
insert into public.profiles(id, full_name, role) values
 ('a0000000-0000-4000-8000-00000000000a','Admin A','admin'),
 ('e0000000-0000-4000-8000-00000000000e','Employee A','employee'),
 ('b0000000-0000-4000-8000-00000000000b','Admin B','admin');
insert into public.companies(id, name) values ('0a000000-0000-4000-8000-000000000001','Fixture GC A'),('0b000000-0000-4000-8000-000000000002','Fixture GC B');
insert into public.company_users(company_id, user_id) values ('0a000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-00000000000a'),('0a000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-00000000000e'),('0b000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-00000000000b');
insert into public.projects(id, company_id, name) values ('0c000000-0000-4000-8000-00000000000a','0a000000-0000-4000-8000-000000000001','Orchard (synthetic)'),('0c000000-0000-4000-8000-00000000000b','0b000000-0000-4000-8000-000000000002','B project');

set local role authenticated; select set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-00000000000a',true) \g /dev/null
do $$ declare r1 public.tc_suite_sync_runs; r2 public.tc_suite_sync_runs; begin
  r1 := public.tc_suite_begin_sync('0c000000-0000-4000-8000-00000000000a','contractor_ledger','push','11111111-1111-4111-8111-111111111111');
  r2 := public.tc_suite_begin_sync('0c000000-0000-4000-8000-00000000000a','contractor_ledger','push','11111111-1111-4111-8111-111111111111');
  if r1.id <> r2.id then raise exception 'same idempotency key started two runs'; end if;
  begin perform public.tc_suite_begin_sync('0c000000-0000-4000-8000-00000000000a','contractor_ledger','push','22222222-2222-4222-8222-222222222222'); raise exception 'second concurrent run allowed';
  exception when sqlstate '55P03' then null; end;
  begin perform public.tc_suite_begin_sync('0c000000-0000-4000-8000-00000000000b','contractor_ledger','push','33333333-3333-4333-8333-333333333333'); raise exception 'A started a sync on B project';
  exception when insufficient_privilege then null; end;
  perform public.tc_suite_finish_sync(r1.id,'conflicts','{"written":3}'::jsonb,'[{"entity":"project","tcId":"0c000000-0000-4000-8000-00000000000a","system":"contractor_ledger","externalId":"tc-0c000000-0000-4000-8000-00000000000a"},{"entity":"project","tcId":"0c000000-0000-4000-8000-00000000000a","system":"contractor_ledger","externalId":"tc-0c000000-0000-4000-8000-00000000000a"}]'::jsonb);
  if (select count(*) from public.tc_suite_links) <> 1 then raise exception 'duplicate link rows'; end if;
  if (select status from public.tc_suite_sync_runs where id = r1.id) <> 'conflicts' then raise exception 'status not stored'; end if;
  begin insert into public.tc_suite_links(company_id,entity,tc_id,system,external_id) values ('0a000000-0000-4000-8000-000000000001','project','x','contractor_ledger','y'); raise exception 'direct insert allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated; select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-00000000000e',true) \g /dev/null
do $$ begin
  if (select count(*) from public.tc_suite_links) <> 1 then raise exception 'company employee cannot read links'; end if;
  begin perform public.tc_suite_begin_sync('0c000000-0000-4000-8000-00000000000a','contractor_ledger','push','44444444-4444-4444-8444-444444444444'); raise exception 'employee started a sync';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated; select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-00000000000b',true) \g /dev/null
do $$ begin
  if exists(select 1 from public.tc_suite_links) or exists(select 1 from public.tc_suite_sync_runs) then raise exception 'company B sees company A suite data'; end if;
end $$;
reset role;
rollback;
\echo Suite links: all checks passed
