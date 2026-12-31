-- Isolated M1 rehearsal only. All objects live in this session's temp schema.
-- No production tables, network calls, or settings are modified.
create temporary table batch_control (
 singleton boolean primary key check(singleton), enabled boolean not null default false,
 target_bytes bigint not null check(target_bytes between 1 and 350000000)
);
insert into batch_control values(true,false,350000000);
create temporary table batch_manifest (
 batch_id uuid primary key, payload_digest text not null,
 expected_rows integer not null, primary_verified boolean not null,
 backup_verified boolean not null, recovery_verified boolean not null
);
create temporary table batch_rows (
 batch_id uuid references batch_manifest, ordinal int, synthetic_value int,
 primary key(batch_id,ordinal)
);
create temporary table committed_batches (
 batch_id uuid primary key references batch_manifest, payload_digest text not null
);
create function pg_temp.commit_fixture(id uuid, payload text, reserve_bytes bigint)
returns text language plpgsql security invoker set search_path='' as $$
declare gate pg_temp.batch_control%rowtype; m pg_temp.batch_manifest%rowtype;
 actual text; prior text; data jsonb; written int;
begin
 select * into strict gate from pg_temp.batch_control where singleton for update;
 if not gate.enabled then return 'locked'; end if;
 if id is null or payload is null or octet_length(payload) not between 2 and 1048576 then return 'invalid'; end if;
 actual:=encode(sha256(convert_to(payload,'UTF8')),'hex');
 select payload_digest into prior from pg_temp.committed_batches where batch_id=id;
 if found then return case when prior=actual then 'duplicate' else 'conflict' end; end if;
 select * into m from pg_temp.batch_manifest where batch_id=id for update;
 if not found or m.payload_digest<>actual or not(m.primary_verified and m.backup_verified and m.recovery_verified) then return 'unverified'; end if;
 data:=payload::jsonb;
 if jsonb_typeof(data)<>'array' or m.expected_rows not between 1 and 10000 or jsonb_array_length(data)<>m.expected_rows then return 'incomplete'; end if;
 if reserve_bytes is null or reserve_bytes<greatest(65536,m.expected_rows*256,octet_length(payload)*2)
 or reserve_bytes>gate.target_bytes then return 'invalid_reservation'; end if;
 if pg_database_size(current_database())>=gate.target_bytes-reserve_bytes then return 'halt'; end if;
 insert into pg_temp.batch_rows select id,ordinality,value::integer from jsonb_array_elements_text(data) with ordinality;
 get diagnostics written=row_count;
 if written<>m.expected_rows or pg_database_size(current_database())>=gate.target_bytes then raise exception 'batch rolled back'; end if;
 insert into pg_temp.committed_batches values(id,actual);
 return 'committed';
end $$;
