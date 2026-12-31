import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
test('isolated batch rehearsal rejects unsafe imports, handles replays and rolls back failures',async()=>{
 const db=new PGlite();
 try{
  await db.exec(readFileSync('scripts/batch-rehearsal.sql','utf8'));
  const id=randomUUID(),payload='[1,2,3]';
  const digest=x=>createHash('sha256').update(x).digest('hex');
  const commit=async(body=payload,reserve=100000,job=id)=>
   (await db.query('select pg_temp.commit_fixture($1,$2,$3) as outcome',[job,body,reserve])).rows[0].outcome;
  const count=async()=>Number((await db.query('select count(*) n from pg_temp.batch_rows')).rows[0].n);
  assert.equal(await commit(),'locked');
  await db.exec('update pg_temp.batch_control set enabled=true');
  assert.equal(await commit(),'unverified');
  await db.query('insert into pg_temp.batch_manifest values($1,$2,4,true,true,false)',[id,digest(payload)]);
  assert.equal(await commit(),'unverified');
  await db.exec('update pg_temp.batch_manifest set recovery_verified=true');
  assert.equal(await commit(),'incomplete');
  await db.exec('update pg_temp.batch_manifest set expected_rows=3');
  assert.equal(await commit('[1,2,4]'),'unverified');
  assert.equal(await commit(payload,0),'invalid_reservation');
  assert.equal(await commit(payload,350000000),'halt');
  assert.equal(await count(),0);
  assert.equal(await commit(),'committed');
  assert.equal(await commit(),'duplicate');
  assert.equal(await commit('[1,2,4]'),'conflict');
  const bad='[7,"invalid",3]',other=randomUUID();
  await db.query('insert into pg_temp.batch_manifest values($1,$2,3,true,true,true)',[other,digest(bad)]);
  await assert.rejects(commit(bad,100000,other),e=>e.code==='22P02');
  assert.equal(await count(),3);
  assert.equal((await db.query('select * from pg_temp.committed_batches')).rows.length,1);
 }finally{await db.close()}
});
