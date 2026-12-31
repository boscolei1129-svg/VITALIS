import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {sealArchive,restoreVerified} from '../scripts/archive-probe.mjs';

test('outstanding encrypted copies share both budgets across retries and rollback',async()=>{
 const db=new PGlite();
 try{
  await db.exec(readFileSync('scripts/storage-reservations.sql','utf8'));
  const data=randomBytes(65536),key=randomBytes(32);
  const archive=sealArchive(data,key),hash=archive.manifest.sha256;
  const size=Buffer.byteLength(JSON.stringify(archive));
  assert.deepEqual(restoreVerified(archive,key),data);
  assert.ok(size>data.length);
  const first=randomUUID(),second=randomUUID(),third=randomUUID();
  const cost=100000,base=350000000-cost*2;
  await db.query('insert into pg_temp.budget values(true,$1,0,$2)',[base,size*2]);
  const run=async(fn,...args)=>(await db.query('select pg_temp.'+fn+'($1,$2,$3,$4) as result',args)).rows[0].result;
  const reserve=(id,d=cost,o=size,h=hash)=>run('reserve_copy',id,h,d,o);
  const account=(d,o,h=hash)=>run('account_copy',first,h,d,o);
  assert.equal(await reserve(first,null),'invalid');
  assert.equal(await reserve(first,cost,0),'invalid');
  await db.exec('begin');
  assert.equal(await reserve(first),'reserved');
  await db.exec('rollback');
  assert.equal(await reserve(first),'reserved');
  assert.equal(await reserve(first),'pending');
  assert.equal(await reserve(first,cost+1),'conflict');
  assert.equal(await reserve(first,cost,size,'0'.repeat(64)),'conflict');
  assert.equal(await reserve(second),'database_full');
  assert.equal(await reserve(second,1),'archive_full');
  assert.equal(await account(base+cost,size,'0'.repeat(64)),'unknown');
  assert.equal(await account(base+cost,size-1),'pending');
  assert.equal(await account(base+cost-1,size),'pending');
  assert.equal(await reserve(second,1),'archive_full');
  assert.equal(await account(base+cost,size),'accounted');
  assert.equal(await account(base+cost,size),'settled');
  assert.equal(await reserve(first),'settled');
  assert.equal(await reserve(second),'database_full');
  assert.equal(await reserve(second,1),'archive_full');
  assert.equal(await reserve(second,cost-1,size-1),'reserved');
  assert.equal(await reserve(third,1,1),'database_full');
  assert.equal((await db.query('select count(*) n from pg_temp.reservations')).rows[0].n,2);
 }finally{await db.close()}
});
