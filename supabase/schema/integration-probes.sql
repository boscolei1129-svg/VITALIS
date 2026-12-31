begin;
create table if not exists vitalis_private.webhook_probe (
 singleton boolean primary key default true check(singleton),
 matched_deliveries bigint not null default 0 check(matched_deliveries>=0),
 last_delivery_at timestamptz
);
alter table vitalis_private.webhook_probe enable row level security;
revoke all on vitalis_private.webhook_probe from public,anon,authenticated;
grant select,insert,update on vitalis_private.webhook_probe to service_role;
insert into vitalis_private.webhook_probe(singleton) values(true) on conflict do nothing;
create or replace function public.vitalis_webhook_receipt(p_tags text[]) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if cardinality(p_tags) not between 1 and 1000 or not exists(select 1 from vitalis_private.google_oauth_connection where identity_tag=any(p_tags)) then return false; end if;
 update vitalis_private.webhook_probe set matched_deliveries=matched_deliveries+1,last_delivery_at=now() where singleton;
 return true;
end $$;
create or replace function public.vitalis_webhook_status() returns table(matched_deliveries bigint,last_delivery_at timestamptz)
language sql stable security invoker set search_path='' as $$ select matched_deliveries,last_delivery_at from vitalis_private.webhook_probe where singleton $$;
revoke all on function public.vitalis_webhook_receipt(text[]),public.vitalis_webhook_status() from public,anon,authenticated;
grant execute on function public.vitalis_webhook_receipt(text[]),public.vitalis_webhook_status() to service_role;
commit;
