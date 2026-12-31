-- M1 infrastructure-only cron probe. No external requests, no measurements, no token access.
begin;
create extension if not exists pg_cron with schema pg_catalog;
create table if not exists vitalis_private.scheduler_probe (
 singleton boolean primary key default true check(singleton),
 last_run_at timestamptz,
 runs bigint not null default 0,
 database_bytes bigint,
 storage_status text check(storage_status in ('normal','warning','archive_due','halt'))
);
alter table vitalis_private.scheduler_probe enable row level security;
revoke all on vitalis_private.scheduler_probe from public,anon,authenticated;
insert into vitalis_private.scheduler_probe(singleton) values(true) on conflict do nothing;
create or replace function vitalis_private.run_scheduler_probe() returns void
language plpgsql security invoker set search_path='' as $$
declare d bigint; target bigint;
begin
  select storage_target_mb::bigint*1000000 into target from vitalis_private.integration_control where singleton;
  d:=pg_catalog.pg_database_size(pg_catalog.current_database());
  update vitalis_private.scheduler_probe set last_run_at=now(), runs=runs+1, database_bytes=d,
  storage_status=case when d>=target then 'halt' when d>=target*0.9 then 'archive_due' when d>=target*0.8 then 'warning' else 'normal' end
  where singleton;
end $$;
revoke all on function vitalis_private.run_scheduler_probe() from public,anon,authenticated;
-- Six-hour preflight is deliberately low duty cycle. Status must not be confused with reconciliation.
select cron.schedule('vitalis-m1-storage-preflight','0 */6 * * *','select vitalis_private.run_scheduler_probe()');
commit;
