-- Isolated synthetic trial. Never install as a production writer.
-- Account for pending work until a fresh measurement includes the completed job.
create temporary table budget (
 singleton boolean primary key check(singleton),
 db_used bigint not null check(db_used>=0),
 objects_used bigint not null check(objects_used>=0),
 object_limit bigint not null check(object_limit>0)
);
create temporary table reservations (
 job uuid primary key, digest text not null,
 db_bytes bigint not null check(db_bytes>0),
 object_bytes bigint not null check(object_bytes>0),
 settled boolean not null default false
);
create function pg_temp.reserve_copy(j uuid, fingerprint text, db_cost bigint, object_cost bigint)
returns text language plpgsql security invoker set search_path='' as $$
declare b pg_temp.budget%rowtype; old pg_temp.reservations%rowtype; d numeric; o numeric;
begin
 if j is null or fingerprint is null or fingerprint !~ '^[0-9a-f]{64}$'
 or db_cost is null or object_cost is null or db_cost<=0 or object_cost<=0 then return 'invalid'; end if;
 select * into strict b from pg_temp.budget where singleton for update;
 select * into old from pg_temp.reservations where job=j;
 if found then
  if (old.digest,old.db_bytes,old.object_bytes) is distinct from (fingerprint,db_cost,object_cost) then return 'conflict'; end if;
  return case when old.settled then 'settled' else 'pending' end;
 end if;
 select coalesce(sum(db_bytes),0),coalesce(sum(object_bytes),0) into d,o
 from pg_temp.reservations where not settled;
 if b.db_used+d+db_cost>=350000000 then return 'database_full'; end if;
 if b.objects_used+o+object_cost>=b.object_limit then return 'archive_full'; end if;
 update pg_temp.budget set db_used=db_used where singleton; -- force stale snapshot writers to retry
 insert into pg_temp.reservations values(j,fingerprint,db_cost,object_cost,false);
 return 'reserved';
end $$;
-- Simulate a fresh accounting snapshot. Require at least the reserved growth
-- in each pool before retiring a reservation. Uncertain outcomes stay pending.
create function pg_temp.account_copy(j uuid, fingerprint text, db_now bigint, objects_now bigint)
returns text language plpgsql security invoker set search_path='' as $$
declare b pg_temp.budget%rowtype; r pg_temp.reservations%rowtype;
begin
 select * into strict b from pg_temp.budget where singleton for update;
 select * into r from pg_temp.reservations where job=j;
 if not found or r.digest is distinct from fingerprint then return 'unknown'; end if;
 if r.settled then return 'settled'; end if;
 if db_now is null or objects_now is null or db_now<b.db_used::numeric+r.db_bytes
 or objects_now<b.objects_used::numeric+r.object_bytes then return 'pending'; end if;
 update pg_temp.budget set db_used=db_now,objects_used=objects_now;
 update pg_temp.reservations set settled=true where job=j;
 return 'accounted';
end $$;
