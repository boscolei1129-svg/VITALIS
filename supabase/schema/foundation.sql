-- DRAFT schema: apply only to dedicated VITALIS project after inspecting it.
-- Default deny; no automatic signup, token storage or ingestion functionality.
begin;
create schema if not exists vitalis_private;
revoke all on schema vitalis_private from public, anon, authenticated;
create table if not exists public.app_owner (
 user_id uuid primary key references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
-- Single-user enforcement even if another user is created accidentally.
create unique index if not exists vitalis_one_owner on public.app_owner ((true));
alter table public.app_owner enable row level security;
revoke all on public.app_owner from public, anon, authenticated;
grant select on public.app_owner to authenticated;
create policy "owner self read with mfa" on public.app_owner for select to authenticated
 using ((select auth.uid()) = user_id and (select auth.jwt()->>'aal') = 'aal2');
create table if not exists vitalis_private.integration_control (
 singleton boolean primary key default true check(singleton),
 ingest_enabled boolean not null default false,
 cloud_ai_enabled boolean not null default false,
 storage_target_mb integer not null default 350 check(storage_target_mb between 1 and 350),
 updated_at timestamptz not null default now()
);
alter table vitalis_private.integration_control enable row level security;
revoke all on vitalis_private.integration_control from public, anon, authenticated;
insert into vitalis_private.integration_control(singleton) values(true) on conflict do nothing;
commit;
