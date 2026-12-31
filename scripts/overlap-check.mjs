// Optional test on a disposable localhost PostgreSQL database with pg installed.
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const options={host:'127.0.0.1',database:'postgres',port:Number(process.env.PGPORT),statement_timeout:8000};
const [a,b]=[new pg.Client(options),new pg.Client(options)];
const schema='trial_'+randomUUID().replaceAll('-','');
const sql=readFileSync('scripts/storage-reservations.sql','utf8')
 .replaceAll('pg_temp.',schema+'.').replaceAll('create temporary table ','create table '+schema+'.');
await a.connect();
try{
 await b.connect();
 assert.notEqual(a.processID,b.processID);
 await a.query('create schema '+schema+';'+sql);
 for(const [db,limit,end,expected] of [[349850000,500000,'commit','database_full'],[0,150000,'commit','archive_full'],[0,150000,'rollback','reserved']]){
  await a.query('truncate '+schema+'.budget,'+schema+'.reservations');
  await a.query('insert into '+schema+'.budget values(true,$1,0,$2)',[db,limit]);
  const reserve=async client=>(await client.query('select '+schema+'.reserve_copy($1,$2,100000,100000) outcome',[randomUUID(),'a'.repeat(64)])).rows[0].outcome;
  await a.query('begin');
  assert.equal(await reserve(a),'reserved');
  const waiting=reserve(b);
  let blocked=false;
  for(let i=0;i<50&&!blocked;i++){
   blocked=(await a.query('select pg_backend_pid()=any(pg_blocking_pids($1)) waiting',[b.processID])).rows[0].waiting;
   if(!blocked)await new Promise(r=>setTimeout(r,20));
  }
  await a.query(end);
  assert.equal(await waiting,expected);
  assert.ok(blocked);
  assert.equal((await a.query('select * from '+schema+'.reservations')).rowCount,1);
  console.log('PASS confirmed lock wait',end,expected);
 }
}finally{
 await a.query('rollback');
 await a.query('drop schema if exists '+schema+' cascade');
 await Promise.all([a.end(),b.end()]);
}
