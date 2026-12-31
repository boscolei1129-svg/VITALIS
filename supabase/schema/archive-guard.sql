-- Private single-owner append path. No API role can call this or write directly.
create table vitalis_private.archive_revision (
 batch uuid primary key,
 prior uuid references vitalis_private.archive_revision(batch),
 version bigint generated always as identity unique,
 sealed bytea not null check(octet_length(sealed) between 32 and 2097152),
 created_at timestamptz not null default clock_timestamp()
);
alter table vitalis_private.archive_revision enable row level security;
revoke all on vitalis_private.archive_revision from public,anon,authenticated,service_role;
create function vitalis_private.append_revision(p_batch uuid,p_prior uuid,p_sealed bytea)
returns text language plpgsql security invoker set search_path='' as $$
declare control vitalis_private.integration_control%rowtype;
 old vitalis_private.archive_revision%rowtype;
 head uuid; ceiling bigint; cost bigint;
begin
 if p_batch is null or p_sealed is null or octet_length(p_sealed) not between 32 and 2097152 then return 'invalid'; end if;
 select * into strict control from vitalis_private.integration_control where singleton for update;
 if not control.ingest_enabled then return 'locked'; end if;
 select * into old from vitalis_private.archive_revision where batch=p_batch;
 if found then
  if old.prior is not distinct from p_prior and old.sealed=p_sealed then return 'duplicate'; end if;
  return 'conflict';
 end if;
 select batch into head from vitalis_private.archive_revision order by version desc limit 1;
 if head is distinct from p_prior then return 'stale'; end if;
 ceiling=least(control.storage_target_mb,350)*1000000::bigint;
 -- Conservative metadata allowance and growth margin. WAL requires a separate gate.
 cost=2::bigint*octet_length(p_sealed)+1048576;
 if pg_database_size(current_database())+cost>=ceiling then return 'pressure'; end if;
 update vitalis_private.integration_control set updated_at=clock_timestamp() where singleton;
 insert into vitalis_private.archive_revision(batch,prior,sealed) values(p_batch,p_prior,p_sealed);
 if pg_database_size(current_database())>=ceiling then raise exception 'capacity changed' using errcode='P0001'; end if;
 return 'appended';
end $$;
revoke all on function vitalis_private.append_revision(uuid,uuid,bytea) from public,anon,authenticated,service_role;
