-- Synthetic, isolated benchmark. All tables disappear at commit.
-- Preserve timestamp precision, quality flags, source and revision in a typed
-- query cache. The separately archived original response remains authoritative.
begin;
create temporary table bench_source on commit drop as
select i::integer as ordinal,
  (1704067200000000::bigint+i::bigint*2160000+(i%19)*31)::bigint as at_us,
  case when i%103=0 then null else 50+(i*7919%107) end::integer as value_scaled,
  (i%5)::smallint as quality
from generate_series(0,119999) i;
create temporary table bench_blocks (
 owner_id uuid not null, stream_id smallint not null, source_id integer not null,
 block_start_us bigint not null, revision integer not null,
 offsets_us integer[] not null, readings integer[] not null, flags smallint[] not null,
 primary key(owner_id,stream_id,source_id,block_start_us,revision),
 check(cardinality(offsets_us) between 1 and 4096 and cardinality(offsets_us)=cardinality(readings)
 and cardinality(flags)=cardinality(readings))
) on commit drop;
create index bench_blocks_time on bench_blocks(owner_id,block_start_us);
insert into bench_blocks
select '11111111-1111-4111-8111-111111111111'::uuid,1,1,base,1,
 array_agg((at_us-base)::integer order by ordinal),
 array_agg(value_scaled order by ordinal),array_agg(quality order by ordinal)
from (select *,at_us/900000000*900000000 as base from bench_source) t
group by base order by base;
create temporary table bench_restore on commit drop as
select (row_number() over(order by b.block_start_us,u.pos)-1)::integer as ordinal,
 b.block_start_us+u.delta as at_us,u.value_scaled,u.quality
from bench_blocks b cross join lateral unnest(b.offsets_us,b.readings,b.flags)
 with ordinality u(delta,value_scaled,quality,pos);
select (select count(*) from bench_source) as source_rows,
 (select count(*) from bench_blocks) as blocks,
 (select count(*) from bench_restore) as restored_rows,
 (select count(*) from ((select * from bench_source except all select * from bench_restore)
 union all (select * from bench_restore except all select * from bench_source)) diff) as differences,
 pg_total_relation_size('bench_blocks') as total_bytes,
 pg_indexes_size('bench_blocks') as index_bytes;
commit;
