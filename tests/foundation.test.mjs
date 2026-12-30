import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(p,'utf8');
test('backend fails closed without a publishable credential and avoids persisted session',()=>{
 const s=read('src/backend.ts');assert.match(s,/sb_publishable_/);assert.match(s,/persistSession:false/);assert.match(s,/detectSessionInUrl:false/);assert.match(s,/\) : null/);
});
test('owner table requires self identity and aal2, no client writes',()=>{
 const s=read('supabase/schema/foundation.sql');assert.match(s,/enable row level security/i);assert.match(s,/revoke all on public.app_owner from public, anon, authenticated/i);assert.match(s,/grant select on public.app_owner to authenticated/i);assert.match(s,/auth.uid\(\).* = user_id/);assert.match(s,/'aal'\) = 'aal2'/);assert.match(s,/vitalis_one_owner/);
});
test('ingestion and cloud AI off by default',()=>{
 const s=read('supabase/schema/foundation.sql');assert.match(s,/ingest_enabled boolean not null default false/);assert.match(s,/cloud_ai_enabled boolean not null default false/);assert.match(s,/storage_target_mb integer not null default 350/);
});
test('offline cache is explicit static allowlist, never arbitrary requests',()=>{
 const s=read('scripts/build-sw.mjs');assert.match(s,/u.origin!==scope.origin/);assert.match(s,/FILES.includes\(rel\)/);assert.match(s,/e.request.method!==\'GET\'/);assert.match(s,/!u.search/);
});
