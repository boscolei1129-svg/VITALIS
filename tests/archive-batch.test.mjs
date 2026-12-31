import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,realpathSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {sealArchive,restoreVerified} from '../scripts/archive-probe.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('two restored copies required before synthetic commit, damaged and aliased copies blocked',async()=>{
 const db=new PGlite(),dir=mkdtempSync(join(tmpdir(),'vitalis-receipt-'));
 const key=randomBytes(32),backupKey=randomBytes(32);
 try{
  await db.exec(readFileSync('scripts/batch-rehearsal.sql','utf8'));
  await db.exec('update pg_temp.batch_control set enabled=true');
  const payload=Buffer.from(JSON.stringify(Array.from({length:10000},(_,i)=>i%111)));
  const id=randomUUID(),digest=sha(payload);
  const first=join(dir,'primary'),second=join(dir,'backup');
  const write=(file,data)=>writeFileSync(file,JSON.stringify(data),{mode:0o600});
  write(first,sealArchive(payload,key));
  const copy=sealArchive(payload,backupKey);
  const run=async file=>{
   const a=statSync(first),b=statSync(file);
   if(realpathSync(first)===realpathSync(file)||(a.dev===b.dev&&a.ino===b.ino))return 'same_copy';
   const restored=restoreVerified(JSON.parse(readFileSync(first)),key);
   if(sha(restored)!==digest)return 'primary_failed';
   const result=spawnSync(process.execPath,['scripts/restore-independent.mjs',file,digest],{input:backupKey,timeout:15000});
   if(result.status!==0||result.stdout.toString().trim()!=='VERIFIED')return 'backup_failed';
   return db.transaction(async tx=>{
    const count=JSON.parse(restored.toString()).length;
    await tx.query('insert into pg_temp.batch_manifest values($1,$2,$3,true,true,true) on conflict do nothing',[id,digest,count]);
    const r=await tx.query('select pg_temp.commit_fixture($1,$2,$3) as result',[id,restored.toString(),Math.max(65536,count*256,restored.length*2)]);
    return r.rows[0].result;
   });
  };
  assert.equal(await run(first),'same_copy');
  write(second,sealArchive(Buffer.from('[1]'),backupKey));
  assert.equal(await run(second),'backup_failed');
  write(second,{...copy,tag:Buffer.alloc(16).toString('base64')});
  assert.equal(await run(second),'backup_failed');
  assert.equal((await db.query('select * from pg_temp.batch_manifest')).rows.length,0);
  write(second,copy);
  assert.equal(await run(second),'committed');
  assert.equal(await run(second),'duplicate');
  assert.equal((await db.query('select count(*)::integer as n from pg_temp.batch_rows')).rows[0].n,10000);
 }finally{key.fill(0);backupKey.fill(0);rmSync(dir,{recursive:true,force:true});await db.close()}
});
