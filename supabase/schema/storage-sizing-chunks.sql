-- Bounded, temporary M1 queue. 3 days x (one non-HR task + eight 3h HR tasks).
-- No raw health data and no long-lived credentials. Each task is isolated.
begin;
create table vitalis_private.sizing_chunk (
 sample_day date not null,
 segment smallint not null check(segment between -1 and 7),
 state text not null default 'pending' check(state in ('pending','queued','running','complete','partial','failed')),
 job_id uuid,
 ticket_hash text check(ticket_hash is null or ticket_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz,
 started_at timestamptz,
 finished_at timestamptz,
 request_id bigint,
 refresh_verified boolean not null default false,
 records bigint check(records between 0 and 54000),
 response_bytes bigint check(response_bytes between 0 and 113246208),
 completed_streams smallint check(completed_streams between 0 and 9),
 primary key(sample_day,segment)
);
alter table vitalis_private.sizing_chunk enable row level security;
revoke all on vitalis_private.sizing_chunk from public,anon,authenticated;
grant select,update on vitalis_private.sizing_chunk to service_role;
create function vitalis_private.dispatch_sizing_chunk() returns boolean
language plpgsql security invoker set search_path='' as $$
declare ticket text; jid uuid; rid bigint; day date; seg smallint;
begin
 -- Expired jobs fail rather than being silently retried or counted complete.
 update vitalis_private.sizing_chunk set state='failed',ticket_hash=null,finished_at=now() where state in ('queued','running') and expires_at<=now();
 if not exists(select 1 from vitalis_private.sizing_chunk where state in ('pending','queued','running')) then
  perform cron.unschedule('vitalis-m1-sizing-chunks'); return false;
 end if;
 if not exists(select 1 from vitalis_private.integration_control c where c.singleton and not c.ingest_enabled and pg_database_size(current_database())<c.storage_target_mb::bigint*800000) then return false; end if;
 if (select count(*) from vitalis_private.google_oauth_connection)<>1 or exists(select 1 from vitalis_private.google_oauth_pending where expires_at>now()) then return false; end if;
 if exists(select 1 from vitalis_private.sizing_chunk where started_at>now()-interval '2 minutes') then return false; end if;
 -- Give the six-hour reconciliation priority near its scheduled UTC time.
 if extract(hour from now() at time zone 'UTC')::integer%6=0 and extract(minute from now() at time zone 'UTC') between 12 and 17 then return false; end if;
 if (select count(*) from vitalis_private.sizing_chunk where state in ('partial','failed'))>=3 then
  perform cron.unschedule('vitalis-m1-sizing-chunks');return false;
 end if;
 select c.sample_day,c.segment into day,seg from vitalis_private.sizing_chunk c where state='pending' order by sample_day,segment limit 1;
 if not found then return false; end if;
 jid:=gen_random_uuid();
 update vitalis_private.reconciliation_probe set manual_lease=jid,manual_until=now()+interval '4 minutes' where singleton and (manual_until is null or manual_until<=now()) and (state not in ('queued','running') or expires_at<=now());
 if not found then return false; end if;
 ticket:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 update vitalis_private.sizing_chunk set state='queued',job_id=jid,ticket_hash=encode(sha256(convert_to(ticket,'UTF8')),'hex'),expires_at=now()+interval '4 minutes' where sample_day=day and segment=seg and state='pending';
 if not found then raise exception 'sizing claim conflict'; end if;
 select net.http_post(url:='https://epmjdxoqcoefatsufioi.supabase.co/functions/v1/vitalis-google-health/sizing-chunk',body:='{"action":"sizing_chunk"}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||ticket),timeout_milliseconds:=120000) into rid;
 update vitalis_private.sizing_chunk set request_id=rid where sample_day=day and segment=seg;
 return true;
end $$;
revoke all on function vitalis_private.dispatch_sizing_chunk() from public,anon,authenticated,service_role;

create function public.vitalis_chunk_claim(p_hash text)
returns table(job_id uuid,sample_day date,segment smallint,owner_id uuid,identity_tag text,token_cipher text,scopes text[])
language plpgsql security invoker set search_path='' as $$
declare jid uuid; day date; seg smallint;
begin
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) or (select count(*) from vitalis_private.google_oauth_connection)<>1 or exists(select 1 from vitalis_private.google_oauth_pending where expires_at>now()) then return; end if;
 update vitalis_private.sizing_chunk d set state='running',ticket_hash=null,started_at=now()
 where d.ticket_hash=p_hash and d.state='queued' and d.expires_at>now()
 and exists(select 1 from vitalis_private.reconciliation_probe p where p.singleton and p.manual_lease=d.job_id and p.manual_until>now())
 returning d.job_id,d.sample_day,d.segment into jid,day,seg;
 if jid is null then return; end if;
 return query select jid,day,seg,c.owner_id,c.identity_tag,c.token_cipher,c.scopes from vitalis_private.google_oauth_connection c;
end $$;
create function public.vitalis_chunk_refresh(p_job uuid,p_owner uuid,p_tag text,p_expected text,p_cipher text,p_scopes text[]) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) or not exists(select 1 from vitalis_private.sizing_chunk d join vitalis_private.reconciliation_probe r on r.manual_lease=d.job_id where d.job_id=p_job and d.state='running' and d.expires_at>now() and r.manual_until>now()) then return false; end if;
 update vitalis_private.google_oauth_connection set token_cipher=p_cipher,scopes=p_scopes,verified_at=now() where owner_id=p_owner and identity_tag=p_tag and token_cipher=p_expected;
 if not found then return false; end if;
 update vitalis_private.sizing_chunk set refresh_verified=true where job_id=p_job;
 return true;
end $$;
create function public.vitalis_chunk_finish(p_job uuid,p_results jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare day date; seg smallint; verified boolean; n integer; expected integer; rec bigint; bytes bigint; allowed text[];
begin
 select d.sample_day,d.segment,d.refresh_verified into day,seg,verified from vitalis_private.sizing_chunk d where d.job_id=p_job and d.state='running' and d.expires_at>now()
 and exists(select 1 from vitalis_private.reconciliation_probe p where p.singleton and p.manual_lease=p_job and p.manual_until>now()) for update;
 if not found or not exists(select 1 from vitalis_private.integration_control where singleton and not ingest_enabled) then return false; end if;
 if p_results is null then
  update vitalis_private.sizing_chunk set state='failed',finished_at=now() where sample_day=day and segment=seg;
 else
  expected:=case when seg=-1 then 9 else 1 end;
  allowed:=case when seg=-1 then array['sleep','daily-heart-rate-variability','daily-resting-heart-rate','daily-oxygen-saturation','daily-respiratory-rate','daily-sleep-temperature-derivations','heart-rate-variability','steps','exercise'] else array['heart-rate'] end;
  if not verified or jsonb_typeof(p_results)<>'array' or jsonb_array_length(p_results)<>expected or octet_length(p_results::text)>8000 then return false; end if;
  if exists(select 1 from jsonb_to_recordset(p_results) x(stream text,records bigint,response_bytes bigint,state text) where stream is null or not(stream=any(allowed)) or records is null or records not between 0 and 18000 or response_bytes is null or response_bytes not between 0 and 37748736 or state is null or state not in ('complete','page_limit','cursor_invalid','scope_missing','probe_error','http_error')) then return false; end if;
  if (select count(distinct x.stream) from jsonb_to_recordset(p_results) x(stream text))<>expected then return false; end if;
  select count(*) filter(where state='complete'),sum(records),sum(response_bytes) into n,rec,bytes from jsonb_to_recordset(p_results) x(stream text,records bigint,response_bytes bigint,state text);
  update vitalis_private.sizing_chunk set state=case when n=expected then 'complete' else 'partial' end,finished_at=now(),records=rec,response_bytes=bytes,completed_streams=n where sample_day=day and segment=seg;
 end if;
 update vitalis_private.reconciliation_probe set manual_lease=null,manual_until=null where singleton and manual_lease=p_job;
 return true;
end $$;
create function public.vitalis_chunk_status() returns table(sample_day date,complete_chunks bigint,total_chunks bigint,partial_chunks bigint,pending_chunks bigint,records bigint,response_bytes bigint)
language sql stable security invoker set search_path='' as $$
 select c.sample_day,count(*) filter(where state='complete'),count(*),count(*) filter(where state in ('partial','failed')),count(*) filter(where state in ('pending','queued','running')),sum(records),sum(response_bytes) from vitalis_private.sizing_chunk c group by c.sample_day order by c.sample_day
$$;
revoke all on function public.vitalis_chunk_claim(text),public.vitalis_chunk_refresh(uuid,uuid,text,text,text,text[]),public.vitalis_chunk_finish(uuid,jsonb),public.vitalis_chunk_status() from public,anon,authenticated;
grant execute on function public.vitalis_chunk_claim(text),public.vitalis_chunk_refresh(uuid,uuid,text,text,text,text[]),public.vitalis_chunk_finish(uuid,jsonb),public.vitalis_chunk_status() to service_role;
commit;
