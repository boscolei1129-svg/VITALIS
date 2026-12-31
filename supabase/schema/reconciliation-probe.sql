-- M1 bounded, read-only background reconciliation test.
-- No health records, repeated credential, or service key in the HTTP queue.
begin;
create extension if not exists pg_net with schema extensions;
create table if not exists vitalis_private.reconciliation_probe (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 state text not null default 'idle' check(state in ('idle','queued','running','complete','partial','failed')),
 run_id uuid,
 ticket_hash text check(ticket_hash is null or ticket_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz,
 queued_at timestamptz,
 started_at timestamptz,
 finished_at timestamptz,
 last_success_at timestamptz,
 attempts bigint not null default 0,
 complete_runs bigint not null default 0,
 refresh_verified boolean not null default false,
 sleep_state text not null default 'not_run' check(sleep_state in ('not_run','complete_data','complete_empty','incomplete','request_failed','scope_missing')),
 steps_state text not null default 'not_run' check(steps_state in ('not_run','complete_data','complete_empty','incomplete','request_failed','scope_missing')),
 request_id bigint,
 manual_lease uuid,
 manual_until timestamptz
);
alter table vitalis_private.reconciliation_probe enable row level security;
revoke all on vitalis_private.reconciliation_probe from public,anon,authenticated;
grant select,update on vitalis_private.reconciliation_probe to service_role;
grant select on vitalis_private.integration_control to service_role;
insert into vitalis_private.reconciliation_probe(singleton) values(true) on conflict do nothing;

-- A lease prevents owner refresh/consent actions racing the scheduler's token refresh.
create or replace function public.vitalis_refresh_lease(p_owner uuid,p_session uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare acquired uuid;
begin
 if not vitalis_private.owner_session_ok(p_owner,p_session) then return null; end if;
 update vitalis_private.reconciliation_probe p set manual_lease=gen_random_uuid(),manual_until=now()+interval '3 minutes'
 where p.singleton and (p.manual_until is null or p.manual_until<=now())
 and (p.state not in ('queued','running') or p.expires_at<=now())
 returning p.manual_lease into acquired;
 return acquired;
end $$;
create or replace function public.vitalis_refresh_release(p_lease uuid) returns boolean
language sql security invoker set search_path='' as $$
 with released as (
  update vitalis_private.reconciliation_probe set manual_lease=null,manual_until=null where singleton and manual_lease=p_lease returning 1
 ) select exists(select 1 from released)
$$;

-- Called by database scheduler only. Ticket exists in the queue transiently and
-- is scoped to a single, already-authorized bounded diagnostic. No bearer token
-- capable of accessing Google or the database is transmitted via pg_net.
create or replace function vitalis_private.dispatch_reconciliation_probe() returns boolean
language plpgsql security invoker set search_path='' as $$
declare ticket text; rowid uuid; rid bigint;
begin
 if not exists(select 1 from vitalis_private.integration_control c where c.singleton and not c.ingest_enabled and pg_database_size(current_database())<c.storage_target_mb::bigint*900000) then return false; end if;
 if (select count(*) from vitalis_private.google_oauth_connection)<>1 or exists(select 1 from vitalis_private.google_oauth_pending where expires_at>now()) then return false; end if;
 ticket:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 update vitalis_private.reconciliation_probe p set state='queued',run_id=gen_random_uuid(),ticket_hash=encode(sha256(convert_to(ticket,'UTF8')),'hex'),expires_at=now()+interval '4 minutes',queued_at=now(),started_at=null,finished_at=null,refresh_verified=false,sleep_state='not_run',steps_state='not_run',attempts=p.attempts+1
 where p.singleton and p.enabled and (p.manual_until is null or p.manual_until<=now())
 and (p.queued_at is null or p.queued_at<=now()-interval '5 hours')
 and (p.state not in ('queued','running') or p.expires_at<=now())
 returning p.run_id into rowid;
 if rowid is null then return false; end if;
 select net.http_post(url:='https://epmjdxoqcoefatsufioi.supabase.co/functions/v1/vitalis-google-health/reconcile-probe',body:='{"action":"scheduled_reconcile_probe"}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||ticket),timeout_milliseconds:=90000) into rid;
 update vitalis_private.reconciliation_probe set request_id=rid where singleton and run_id=rowid;
 return true;
end $$;
revoke all on function vitalis_private.dispatch_reconciliation_probe() from public,anon,authenticated,service_role;

-- Atomic single-use claim. Exposed through service-only function; no browser role can invoke it.
create or replace function public.vitalis_reconcile_claim(p_ticket_hash text)
returns table(job_id uuid,owner_id uuid,identity_tag text,token_cipher text,scopes text[])
language plpgsql security invoker set search_path='' as $$
declare claimed uuid;
begin
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) then return; end if;
 if (select count(*) from vitalis_private.google_oauth_connection)<>1 then return; end if;
 if exists(select 1 from vitalis_private.google_oauth_pending where expires_at>now()) then return; end if;
 update vitalis_private.reconciliation_probe p set ticket_hash=null,state='running',started_at=now()
 where p.singleton and p.enabled and p.state='queued' and p.expires_at>now()
 and p.ticket_hash=p_ticket_hash and (p.manual_until is null or p.manual_until<=now())
 returning p.run_id into claimed;
 if claimed is null then return; end if;
 return query select claimed,c.owner_id,c.identity_tag,c.token_cipher,c.scopes from vitalis_private.google_oauth_connection c;
end $$;
create or replace function public.vitalis_reconcile_refresh(p_job uuid,p_owner uuid,p_tag text,p_expected text,p_cipher text,p_scopes text[]) returns boolean
language plpgsql security invoker set search_path='' as $$
declare changed integer;
begin
 if not exists(select 1 from vitalis_private.reconciliation_probe where singleton and enabled and state='running' and run_id=p_job and expires_at>now()) then return false; end if;
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) then return false; end if;
 update vitalis_private.google_oauth_connection set token_cipher=p_cipher,scopes=p_scopes,verified_at=now() where owner_id=p_owner and identity_tag=p_tag and token_cipher=p_expected;
 get diagnostics changed=row_count;
 if changed=1 then update vitalis_private.reconciliation_probe set refresh_verified=true where singleton and run_id=p_job; end if;
 return changed=1;
end $$;
create or replace function public.vitalis_reconcile_finish(p_job uuid,p_sleep text,p_steps text,p_state text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare changed integer;
begin
 if p_state not in ('complete','partial','failed') then return false; end if;
 if p_state='complete' and (p_sleep not in ('complete_data','complete_empty') or p_steps not in ('complete_data','complete_empty')) then return false; end if;
 update vitalis_private.reconciliation_probe set sleep_state=p_sleep,steps_state=p_steps,state=p_state,finished_at=now(),complete_runs=complete_runs+case when p_state='complete' then 1 else 0 end,last_success_at=case when p_state='complete' then now() else last_success_at end
 where singleton and run_id=p_job and enabled and state='running' and expires_at>now() and (p_state<>'complete' or refresh_verified);
 get diagnostics changed=row_count; return changed=1;
end $$;
create or replace function public.vitalis_reconcile_status() returns table(enabled boolean,state text,queued_at timestamptz,started_at timestamptz,finished_at timestamptz,last_success_at timestamptz,attempts bigint,complete_runs bigint,refresh_verified boolean,sleep_state text,steps_state text)
language sql stable security invoker set search_path='' as $$
 select enabled,state,queued_at,started_at,finished_at,last_success_at,attempts,complete_runs,refresh_verified,sleep_state,steps_state from vitalis_private.reconciliation_probe where singleton
$$;
revoke all on function public.vitalis_refresh_lease(uuid,uuid),public.vitalis_refresh_release(uuid),public.vitalis_reconcile_claim(text),public.vitalis_reconcile_refresh(uuid,uuid,text,text,text,text[]),public.vitalis_reconcile_finish(uuid,text,text,text),public.vitalis_reconcile_status() from public,anon,authenticated;
grant execute on function public.vitalis_refresh_lease(uuid,uuid),public.vitalis_refresh_release(uuid),public.vitalis_reconcile_claim(text),public.vitalis_reconcile_refresh(uuid,uuid,text,text,text,text[]),public.vitalis_reconcile_finish(uuid,text,text,text),public.vitalis_reconcile_status() to service_role;
commit;
