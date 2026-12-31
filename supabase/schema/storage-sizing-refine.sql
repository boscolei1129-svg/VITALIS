-- Increase only the diagnostic summary limits for 8 non-overlapping 3h HR queries.
begin;
alter table vitalis_private.sizing_result drop constraint sizing_result_records_check, drop constraint sizing_result_response_bytes_check, drop constraint sizing_result_pages_check;
alter table vitalis_private.sizing_result add constraint sizing_result_records_check check(records between 0 and 24000), add constraint sizing_result_response_bytes_check check(response_bytes between 0 and 50331648), add constraint sizing_result_pages_check check(pages between 0 and 24);
-- Allow replacing incomplete diagnostic summaries only (never actual records).
grant update on vitalis_private.sizing_result to service_role;
create or replace function public.vitalis_sizing_finish(p_job uuid,p_results jsonb) returns boolean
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
  from jsonb_to_recordset(p_results) as x(stream text,records integer,response_bytes bigint,pages smallint,state text)
  on conflict(sample_day,stream) do update set records=excluded.records,response_bytes=excluded.response_bytes,pages=excluded.pages,state=excluded.state;
  select count(*) into n from vitalis_private.sizing_result where sample_day=day and state='complete';
  update vitalis_private.sizing_day set state=case when n=10 then 'complete' else 'partial' end,finished_at=now() where sample_day=day;
 end if;
 update vitalis_private.reconciliation_probe set manual_lease=null,manual_until=null where singleton and manual_lease=p_job;
 return true;
end $$;
commit;
