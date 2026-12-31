import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
test('private guard locks, serialises revisions, checks pressure and rolls back',async()=>{
 const db=new PGlite();
 try{
 await db.exec('create role anon; create role authenticated; create role service_role; create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;create function auth.jwt() returns jsonb language sql as $$select null::jsonb$$;');
 for(const file of ['foundation','archive-guard'])await db.exec(readFileSync('supabase/schema/'+file+'.sql','utf8'));
 const first=randomUUID(),next=randomUUID();
 const append=async(id=first,prev=null,x=1)=>(await db.query('select vitalis_private.append_revision($1,$2,$3) result',[id,prev,Buffer.alloc(128,x)])).rows[0].result;
 assert.equal(await append(),'locked');
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  await assert.rejects(append(),e=>e.code==='42501');
  await db.exec('reset role');
 }
 await db.exec('update vitalis_private.integration_control set ingest_enabled=true,storage_target_mb=1');
 assert.equal(await append(),'pressure');
 await db.exec('update vitalis_private.integration_control set storage_target_mb=350'); await db.exec('begin');
 assert.equal(await append(),'appended');
 await db.exec('rollback');
 assert.equal(await append(),'appended');
 assert.equal(await append(),'duplicate');
 assert.equal(await append(first,null,2),'conflict');
 assert.equal(await append(next),'stale');
 assert.equal(await append(next,first,2),'appended');
 assert.equal(await append(randomUUID(),first),'stale');
 assert.equal((await db.query('select count(*)::int n from vitalis_private.archive_revision')).rows[0].n,2);
 }finally{await db.close()}
});
