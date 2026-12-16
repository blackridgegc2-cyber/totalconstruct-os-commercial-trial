-- CI ONLY — never apply to Supabase. Stand-ins for hosted-Supabase objects and the TotalConnect base
-- tables that the suite migration references (projects, profiles, company_users). Columns are the
-- minimum the repository migrations use; the production base schema is not in this repository.
create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
create table if not exists public.profiles(id uuid primary key, full_name text, role text not null default 'employee', active boolean not null default true);
create table if not exists public.companies(id uuid primary key default gen_random_uuid(), name text);
create table if not exists public.company_users(company_id uuid references public.companies(id), user_id uuid references public.profiles(id), active boolean not null default true, primary key(company_id, user_id));
create table if not exists public.projects(id uuid primary key default gen_random_uuid(), company_id uuid references public.companies(id), name text, job text);
create table if not exists public.project_members(project_id uuid references public.projects(id), user_id uuid references public.profiles(id), role text, active boolean default true, permissions jsonb default '{}'::jsonb);
alter table public.profiles enable row level security; alter table public.company_users enable row level security; alter table public.projects enable row level security;
