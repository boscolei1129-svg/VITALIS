import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
try {
 await db.exec(`create table readings(owner_id uuid not null, stream_id smallint not null, observed_at timestamptz not null, reading_scaled integer not null, revision integer not null, quality smallint not null, primary key(owner_id,stream_id,observed_at)); create index readings_time on readings(owner_id,observed_at);`);
 await db.exec(`insert into readings select '11111111-1111-4111-8111-111111111111'::uuid, s, '2025-01-01T00:00:00Z'::timestamptz + m*interval '1 minute', (m%251)+s*1000, 1, 1 from generate_series(1,3) s cross join generate_series(0,129599) m;`);
 const result=(await db.query(`select count(*)::integer as rows, pg_relation_size('readings')::integer as table_bytes, pg_indexes_size('readings')::integer as index_bytes, pg_total_relation_size('readings')::integer as total_bytes from readings`)).rows[0];
 console.log(JSON.stringify({...result, bytes_per_row:result.total_bytes/result.rows,benchmark:'Synthetic typed PostgreSQL storage, PGlite, no production WAL/auth/overhead'},null,2));
}finally{await db.close()}
