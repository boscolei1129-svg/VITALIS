-- M1 one-time storage sizing: counts/bytes/completeness only. No health records.
begin;
create table vitalis_private.sizing_day (
 sample_day date primary key,
 state text not null default 'pending' check(state in ('pending','queued','running','complete','partial','failed')),
 job_id uuid,
 ticket_hash text check(ticket_hash is null or ticket_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz,
 started_at timestamptz,
 finished_at timestamptz,
 request_id bigint,
 refresh_verified boolean not null default false
);
create table vitalis_private.sizing_result (
 sample_day date not null references vitalis_private.sizing_day(sample_day),
 stream text not null check(stream in ('sleep','daily-heart-rate-variability','daily-resting-heart-rate','daily-oxygen-saturation','daily-respiratory-rate','daily-sleep-temperature-derivations','heart-rate-variability','heart-rate','steps','exercise')),
 records integer not null check(records between 0 and 6000),
 response_bytes bigint not null check(response_bytes between 0 and 12582912),
 pages smallint not null check(pages between 0 and 6),
 state text not null check(state in ('complete','page_limit','cursor_invalid','scope_missing','probe_error','http_error')),
 primary key(sample_day,stream)
);
alter table vitalis_private.sizing_day enable row level security;
alter table vitalis_private.sizing_result enable row level security;
revoke all on vitalis_private.sizing_day,vitalis_private.sizing_result from public,anon,authenticated;
grant select,update on vitalis_private.sizing_day to service_role;
grant select,insert on vitalis_private.sizing_result to service_role;

-- Called by postgres only, once per day. Shared manual lease excludes regular
-- reconciliation and owner refresh actions. No long-lived key in the queue.
create function vitalis_private.dispatch_storage_sizing(p_day date) returns boolean
language plpgsql security invoker set search_path='' as $$
declare ticket text; jid uuid; rid bigint;
begin
 if p_day < (now() at time zone 'UTC')::date-7 or p_day >= (now() at time zone 'UTC')::date then return false; end if;
 if not exists(select 1 from vitalis_private.integration_control c where c.singleton and not c.ingest_enabled and pg_database_size(current_database())<c.storage_target_mb::bigint*800000) then return false; end if;
 if (select count(*) from vitalis_private.google_oauth_connection)<>1 or exists(select 1 from vitalis_private.google_oauth_pending where expires_at>now()) then return false; end if;
 if not exists(select 1 from vitalis_private.sizing_day where sample_day=p_day and state='pending') then return false; end if;
 jid:=gen_random_uuid();
 update vitalis_private.reconciliation_probe set manual_lease=jid,manual_until=now()+interval '4 minutes'
 where singleton and (manual_until is null or manual_until<=now()) and (state not in ('queued','running') or expires_at<=now());
 if not found then return false; end if;
 ticket:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 update vitalis_private.sizing_day set state='queued',job_id=jid,ticket_hash=encode(sha256(convert_to(ticket,'UTF8')),'hex'),expires_at=now()+interval '4 minutes' where sample_day=p_day and state='pending';
 if not found then raise exception 'sizing claim conflict'; end if;
 select net.http_post(url:='https://epmjdxoqcoefatsufioi.supabase.co/functions/v1/vitalis-google-health/storage-sizing',body:='{"action":"storage_sizing"}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||ticket),timeout_milliseconds:=120000) into rid;
 update vitalis_private.sizing_day set request_id=rid where sample_day=p_day;
 return true;
end $$;
revoke all on function vitalis_private.dispatch_storage_sizing(date) from public,anon,authenticated,service_role;

create function public.vitalis_sizing_claim(p_hash text)
returns table(job_id uuid,sample_day date,owner_id uuid,identity_tag text,token_cipher text,scopes text[])
language plpgsql security invoker set search_path='' as $$
declare jid uuid; day date;
begin
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) or (select count(*) from vitalis_private.google_oauth_connection)<>1 or exists(select 1 from vitalis_private.google_oauth_pending where expires_at>now()) then return; end if;
 update vitalis_private.sizing_day d set state='running',ticket_hash=null,started_at=now()
 where d.ticket_hash=p_hash and d.state='queued' and d.expires_at>now()
 and exists(select 1 from vitalis_private.reconciliation_probe p where p.singleton and p.manual_lease=d.job_id and p.manual_until>now())
 returning d.job_id,d.sample_day into jid,day;
 if jid is null then return; end if;
 return query select jid,day,c.owner_id,c.identity_tag,c.token_cipher,c.scopes from vitalis_private.google_oauth_connection c;
end $$;
create function public.vitalis_sizing_refresh(p_job uuid,p_owner uuid,p_tag text,p_expected text,p_cipher text,p_scopes text[]) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) or not exists(select 1 from vitalis_private.sizing_day d join vitalis_private.reconciliation_probe r on r.manual_lease=d.job_id where d.job_id=p_job and d.state='running' and d.expires_at>now() and r.manual_until>now()) then return false; end if;
 update vitalis_private.google_oauth_connection set token_cipher=p_cipher,scopes=p_scopes,verified_at=now() where owner_id=p_owner and identity_tag=p_tag and token_cipher=p_expected;
 if not found then return false; end if;
 update vitalis_private.sizing_day set refresh_verified=true where job_id=p_job;
 return true;
end $$;
create function public.vitalis_sizing_finish(p_job uuid,p_results jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare day date; verified boolean; n integer;
begin
 select d.sample_day,d.refresh_verified into day,verified from vitalis_private.sizing_day d
 where d.job_id=p_job and d.state='running' and d.expires_at>now()
 and exists(select 1 from vitalis_private.reconciliation_probe p where p.singleton and p.manual_lease=p_job and p.manual_until>now()) for update;
 if not found then return false; end if;
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) then return false; end if;
 if p_results is null then
  update vitalis_private.sizing_day set state='failed',finished_at=now() where sample_day=day;
 else
  if not verified or jsonb_typeof(p_results)<>'array' or jsonb_array_length(p_results)<>10 or octet_length(p_results::text)>8000 then return false; end if;
  -- Only typed allowlisted summaries can be persisted. Extra fields discarded.
  insert into vitalis_private.sizing_result(sample_day,stream,records,response_bytes,pages,state)
  select day,x.stream,x.records,x.response_bytes,x.pages,x.state
  from jsonb_to_recordset(p_results) as x(stream text,records integer,response_bytes bigint,pages smallint,state text);
  select count(*) into n from vitalis_private.sizing_result where sample_day=day and state='complete';
  update vitalis_private.sizing_day set state=case when n=10 then 'complete' else 'partial' end,finished_at=now() where sample_day=day;
 end if;
 update vitalis_private.reconciliation_probe set manual_lease=null,manual_until=null where singleton and manual_lease=p_job;
 return true;
end $$;
create function public.vitalis_sizing_status() returns table(sample_day date,state text,refresh_verified boolean,finished_at timestamptz,streams_complete bigint,records bigint,response_bytes bigint)
language sql stable security invoker set search_path='' as $$
 select d.sample_day,d.state,d.refresh_verified,d.finished_at,count(r.stream) filter(where r.state='complete'),sum(r.records),sum(r.response_bytes) from vitalis_private.sizing_day d left join vitalis_private.sizing_result r using(sample_day) group by d.sample_day,d.state,d.refresh_verified,d.finished_at order by d.sample_day
$$;
revoke all on function public.vitalis_sizing_claim(text),public.vitalis_sizing_refresh(uuid,uuid,text,text,text,text[]),public.vitalis_sizing_finish(uuid,jsonb),public.vitalis_sizing_status() from public,anon,authenticated;
grant execute on function public.vitalis_sizing_claim(text),public.vitalis_sizing_refresh(uuid,uuid,text,text,text,text[]),public.vitalis_sizing_finish(uuid,jsonb),public.vitalis_sizing_status() to service_role;
commit;
