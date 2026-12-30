import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const OWNER='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
// Isolated Postgres WASM engine. These simulated auth helpers are never deployed.
test('Postgres executes deny-by-default schema and owner/MFA RLS',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon nologin; create role authenticated nologin;
   create schema auth; create table auth.users(id uuid primary key);
   create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
   create function auth.uid() returns uuid language sql stable as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
   grant usage on schema auth to anon,authenticated;`);
  await db.exec(fs.readFileSync('supabase/schema/foundation.sql','utf8'));
  await db.query('insert into auth.users(id) values ($1),($2)',[OWNER,OTHER]);
  await db.query('insert into public.app_owner(user_id) values ($1)',[OWNER]);
  await assert.rejects(db.query('insert into public.app_owner(user_id) values ($1)',[OTHER]),e=>e.code==='23505');
  const control=(await db.query('select * from vitalis_private.integration_control')).rows[0];
  assert.equal(control.ingest_enabled,false);assert.equal(control.cloud_ai_enabled,false);assert.equal(control.storage_target_mb,350);
  async function as(role,sub,aal,cb){
   await db.exec('begin');
   try{
    await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub,aal})]);
    await db.exec('set local role '+role);
    await cb();
   }finally{await db.exec('rollback');}
  }
  await as('anon',null,'aal1',async()=>assert.rejects(db.query('select * from public.app_owner'),e=>e.code==='42501'));
  await as('authenticated',OWNER,'aal1',async()=>assert.equal((await db.query('select * from public.app_owner')).rows.length,0));
  await as('authenticated',OTHER,'aal2',async()=>assert.equal((await db.query('select * from public.app_owner')).rows.length,0));
  await as('authenticated',OWNER,'aal2',async()=>assert.equal((await db.query('select * from public.app_owner')).rows[0].user_id,OWNER));
  await as('authenticated',OWNER,'aal2',async()=>assert.rejects(db.query('update public.app_owner set user_id=$1',[OTHER]),e=>e.code==='42501'));
  await as('authenticated',OWNER,'aal2',async()=>assert.rejects(db.query('select * from vitalis_private.integration_control'),e=>e.code==='42501'));
 }finally{await db.close()}
});
