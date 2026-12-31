import {sleepWeek} from './week.mjs';
import {createClient} from '@supabase/supabase-js';
import {OAuth2Client,CodeChallengeMethod} from 'google-auth-library';
import {exportSynthetic,storageSample,makeArchive,restoreArchive,reconciliationProbe,storageSizingDay,storageSizingChunk} from './probes.mjs';
import {digest,randomState,makeKeys,seal,unseal,identityTag} from './crypto.ts';
const APP='https://boscolei1129-svg.github.io/VITALIS/';
const ORIGIN='https://boscolei1129-svg.github.io';
const PROJECT='https://epmjdxoqcoefatsufioi.supabase.co';
const CALLBACK=PROJECT+'/functions/v1/vitalis-google-health/callback';
const SCOPES=[
 'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
 'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly'
];
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
const json=(obj:unknown,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
const reply=(message:string,status=400)=>new Response(message,{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
const redirect=()=>new Response(null,{status:303,headers:{...headers,Location:APP+'?google_health=check'}});
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function envKey(group:string,legacy:string){const raw=Deno.env.get(group);if(raw){const key=JSON.parse(raw).default;if(typeof key==='string'&&key)return key}const key=Deno.env.get(legacy);if(!key)throw Error('configuration');return key}
function clients(jwt?:string){
 if(Deno.env.get('SUPABASE_URL')!==PROJECT)throw Error('incorrect project');
 const pub=envKey('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY');
 const sec=envKey('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY');
 const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
 const user=createClient(PROJECT,pub,{auth,global:{headers:jwt?{Authorization:'Bearer '+jwt}:{}}});
 const admin=createClient(PROJECT,sec,{auth});
 return {user,admin};
}
function configuration(){
 const id=Deno.env.get('VITALIS_GOOGLE_CLIENT_ID'),secret=Deno.env.get('VITALIS_GOOGLE_CLIENT_SECRET'),key=Deno.env.get('VITALIS_TOKEN_KEY_V1');
 if(!id||!secret||!key||!id.endsWith('.apps.googleusercontent.com'))return null;
 return {id,secret,key};
}
function oauth(c:{id:string;secret:string}){return new OAuth2Client(c.id,c.secret,CALLBACK)}
function grants(scope?:string|null){return [...new Set((scope??'').split(/\s+/).filter(x=>SCOPES.includes(x)))].sort()}
function expiration(n:unknown){return typeof n==='number'&&Number.isFinite(n)&&n>0?new Date(Date.now()+Math.min(n,315360000)*1000).toISOString():null}
function tokenAAD(owner:string){return 'VITALIS google refresh v1:'+owner}
function verifierAAD(owner:string,session:string,hash:string){return 'VITALIS PKCE v1:'+owner+':'+session+':'+hash}
async function healthIdentity(client:OAuth2Client){
 const response=await client.request<{healthUserId?:string}>({url:'https://health.googleapis.com/v4/users/me/identity',method:'GET',timeout:10000});
 const id=response.data.healthUserId;
 if(typeof id!=='string'||!/^[A-Za-z0-9-]{1,63}$/.test(id))throw Error('unlinked');
 return id;
}
async function authOwner(req:Request){
 const auth=req.headers.get('authorization')??'';
 if(!/^Bearer [A-Za-z0-9._-]+$/.test(auth))return null;
 const jwt=auth.slice(7);if(jwt.length>8192)return null;
 const {user,admin}=clients(jwt);
 // The Auth service verifies the token before any decoded claims are trusted.
 const {data,error}=await user.auth.getUser(jwt);
 if(error||!data.user)return null;
 const payload=JSON.parse(atob(jwt.split('.')[1].replaceAll('-','+').replaceAll('_','/')));
 if(payload.aal!=='aal2'||payload.sub!==data.user.id||!uuid(payload.session_id))return null;
 const owner=data.user.id,session=payload.session_id;
 const own=await user.from('app_owner').select('user_id').eq('user_id',owner).maybeSingle();
 if(own.error||!own.data)return null;
 const live=await admin.rpc('vitalis_google_session_valid',{p_owner:owner,p_session:session});
 if(live.error||live.data!==true)return null;
 return {owner,session,admin};
}
type Admin=ReturnType<typeof clients>['admin'];
async function load(admin:Admin,owner:string,session:string){
 const r=await admin.rpc('vitalis_google_load',{p_owner:owner,p_session:session});
 if(r.error)throw Error('database');
 return Array.isArray(r.data)?r.data[0]??null:null;
}
async function save(admin:Admin,p:{owner:string;session:string;tag:string;cipher:string;scopes:string[];expiry:string|null;expected?:string}){
 const r=await admin.rpc('vitalis_google_save',{p_owner:p.owner,p_session:p.session,p_identity_tag:p.tag,p_token_cipher:p.cipher,p_scopes:p.scopes,p_refresh_expires_at:p.expiry,p_expected_cipher:p.expected??null});
 return !r.error&&r.data===true;
}
async function acquireManual(admin:Admin,owner:string,session:string){
 const r=await admin.rpc('vitalis_refresh_lease',{p_owner:owner,p_session:session});
 if(r.error||!uuid(r.data))return null;return r.data;
}
async function releaseManual(admin:Admin,lease:string){await admin.rpc('vitalis_refresh_release',{p_lease:lease})}
async function scheduledProbe(req:Request){
 const auth=req.headers.get('authorization')??'';
 if(req.method!=='POST'||!/^Bearer [a-f0-9]{64}$/.test(auth))return reply('Not permitted',401);
 const size=Number(req.headers.get('content-length')??'0');
 if(size>128)return reply('Not permitted',400);
 const c=configuration();if(!c)return reply('Unavailable',503);
 const {admin}=clients();
 const claimed=await admin.rpc('vitalis_reconcile_claim',{p_ticket_hash:await digest(auth.slice(7))});
 const current=Array.isArray(claimed.data)?claimed.data[0]:null;
 if(claimed.error)return reply('Unavailable',503);
 if(!current||!uuid(current.job_id)||!uuid(current.owner_id))return reply('Not permitted',401);
 let state='failed',sleepState='not_run',stepsState='not_run';
 try{
  const keys=await makeKeys(c.key);
  const credential=JSON.parse(await unseal(keys,current.token_cipher,tokenAAD(current.owner_id)));
  if(typeof credential.refresh_token!=='string'||typeof credential.health_user_id!=='string')throw Error('credential');
  const client=oauth(c);client.setCredentials({refresh_token:credential.refresh_token});
  const refreshed=await client.refreshAccessToken();
  const id=await healthIdentity(client),tag=await identityTag(keys,id);
  if(id!==credential.health_user_id||tag!==current.identity_tag||!refreshed.credentials.access_token)throw Error('identity');
  const scopes=refreshed.credentials.scope?grants(refreshed.credentials.scope):current.scopes;
  if(!Array.isArray(scopes)||!scopes.length)throw Error('scope');
  const cipher=await seal(keys,JSON.stringify({refresh_token:refreshed.credentials.refresh_token??credential.refresh_token,health_user_id:id}),tokenAAD(current.owner_id));
  const saved=await admin.rpc('vitalis_reconcile_refresh',{p_job:current.job_id,p_owner:current.owner_id,p_tag:tag,p_expected:current.token_cipher,p_cipher:cipher,p_scopes:scopes});
  if(saved.error||saved.data!==true)throw Error('concurrent refresh');
  const outcome=await reconciliationProbe(refreshed.credentials.access_token,scopes);
  state=outcome.state;sleepState=outcome.sleepState;stepsState=outcome.stepsState;
 }catch{/* no provider details, records, token, or identity logged */}
 const finished=await admin.rpc('vitalis_reconcile_finish',{p_job:current.job_id,p_sleep:sleepState,p_steps:stepsState,p_state:state});
 // Return no diagnostic details through pg_net. Owner-only status RPC holds categories.
 return finished.error||finished.data!==true||state==='failed'?reply('Probe failed',503):new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
}
async function scheduledSizing(req:Request){
 const auth=req.headers.get('authorization')??'';
 if(req.method!=='POST'||!/^Bearer [a-f0-9]{64}$/.test(auth))return reply('Not permitted',401);
 const size=Number(req.headers.get('content-length')??'0');
 if(size>128)return reply('Not permitted',400);
 const c=configuration();if(!c)return reply('Unavailable',503);
 const {admin}=clients();
 const claimed=await admin.rpc('vitalis_sizing_claim',{p_hash:await digest(auth.slice(7))});
 const current=Array.isArray(claimed.data)?claimed.data[0]:null;
 if(claimed.error)return reply('Unavailable',503);
 if(!current||!uuid(current.job_id)||!uuid(current.owner_id))return reply('Not permitted',401);
 let results=null;
 try{
  const keys=await makeKeys(c.key);
  const credential=JSON.parse(await unseal(keys,current.token_cipher,tokenAAD(current.owner_id)));
  if(typeof credential.refresh_token!=='string'||typeof credential.health_user_id!=='string')throw Error('credential');
  const client=oauth(c);client.setCredentials({refresh_token:credential.refresh_token});
  const refreshed=await client.refreshAccessToken();
  const id=await healthIdentity(client),tag=await identityTag(keys,id);
  if(id!==credential.health_user_id||tag!==current.identity_tag||!refreshed.credentials.access_token)throw Error('identity');
  const scopes=refreshed.credentials.scope?grants(refreshed.credentials.scope):current.scopes;
  if(!Array.isArray(scopes)||!scopes.length)throw Error('scope');
  const cipher=await seal(keys,JSON.stringify({refresh_token:refreshed.credentials.refresh_token??credential.refresh_token,health_user_id:id}),tokenAAD(current.owner_id));
  const saved=await admin.rpc('vitalis_sizing_refresh',{p_job:current.job_id,p_owner:current.owner_id,p_tag:tag,p_expected:current.token_cipher,p_cipher:cipher,p_scopes:scopes});
  if(saved.error||saved.data!==true)throw Error('concurrent refresh');
  results=await storageSizingDay(refreshed.credentials.access_token,scopes,current.sample_day);
 }catch{/* no provider details, records, token, or identity logged */}
 const finished=await admin.rpc('vitalis_sizing_finish',{p_job:current.job_id,p_results:results});
 // Return no diagnostic details through pg_net. Owner-only status RPC holds categories.
 return finished.error||finished.data!==true||results===null?reply('Probe failed',503):new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
}
async function scheduledChunk(req:Request){
 const auth=req.headers.get('authorization')??'';
 if(req.method!=='POST'||!/^Bearer [a-f0-9]{64}$/.test(auth))return reply('Not permitted',401);
 const size=Number(req.headers.get('content-length')??'0');
 if(size>128)return reply('Not permitted',400);
 const c=configuration();if(!c)return reply('Unavailable',503);
 const {admin}=clients();
 const claimed=await admin.rpc('vitalis_chunk_claim',{p_hash:await digest(auth.slice(7))});
 const current=Array.isArray(claimed.data)?claimed.data[0]:null;
 if(claimed.error)return reply('Unavailable',503);
 if(!current||!uuid(current.job_id)||!uuid(current.owner_id))return reply('Not permitted',401);
 let results=null;
 try{
  const keys=await makeKeys(c.key);
  const credential=JSON.parse(await unseal(keys,current.token_cipher,tokenAAD(current.owner_id)));
  if(typeof credential.refresh_token!=='string'||typeof credential.health_user_id!=='string')throw Error('credential');
  const client=oauth(c);client.setCredentials({refresh_token:credential.refresh_token});
  const refreshed=await client.refreshAccessToken();
  const id=await healthIdentity(client),tag=await identityTag(keys,id);
  if(id!==credential.health_user_id||tag!==current.identity_tag||!refreshed.credentials.access_token)throw Error('identity');
  const scopes=refreshed.credentials.scope?grants(refreshed.credentials.scope):current.scopes;
  if(!Array.isArray(scopes)||!scopes.length)throw Error('scope');
  const cipher=await seal(keys,JSON.stringify({refresh_token:refreshed.credentials.refresh_token??credential.refresh_token,health_user_id:id}),tokenAAD(current.owner_id));
  const saved=await admin.rpc('vitalis_chunk_refresh',{p_job:current.job_id,p_owner:current.owner_id,p_tag:tag,p_expected:current.token_cipher,p_cipher:cipher,p_scopes:scopes});
  if(saved.error||saved.data!==true)throw Error('concurrent refresh');
  results=await storageSizingChunk(refreshed.credentials.access_token,scopes,current.sample_day,current.segment);
 }catch{/* no provider details, records, token, or identity logged */}
 const finished=await admin.rpc('vitalis_chunk_finish',{p_job:current.job_id,p_results:results});
 // Return no diagnostic details through pg_net. Owner-only status RPC holds categories.
 return finished.error||finished.data!==true||results===null?reply('Probe failed',503):new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
}
async function callback(url:URL){
 // Unauthenticated GET callback is intentionally limited to one-time, session-bound state.
 const state=url.searchParams.get('state');
 if(!state||!/^[A-Za-z0-9_-]{43}$/.test(state))return reply('Invalid or expired authorization request.');
 const c=configuration();if(!c)return reply('Google Health authorization is not configured.',503);
 const keys=await makeKeys(c.key);const stateHash=await digest(state);const {admin}=clients();
 const consumed=await admin.rpc('vitalis_google_consume',{p_state_hash:stateHash});
 const pending=Array.isArray(consumed.data)?consumed.data[0]:null;
 if(consumed.error||!pending)return reply('Invalid or expired authorization request.');
 // Consumed even if declined. No replay, no provider error/description reflected to client.
 const code=url.searchParams.get('code');
 if(url.searchParams.has('error')||!code||code.length>4096)return redirect();
 const verifier=await unseal(keys,pending.verifier_cipher,verifierAAD(pending.owner_id,pending.session_id,stateHash));
 const lease=await acquireManual(admin,pending.owner_id,pending.session_id);if(!lease)return reply('Connection maintenance in progress. Return to VITALIS and retry.',409);
 try{
 const client=oauth(c);
 const {tokens,res}=await client.getToken({code,codeVerifier:verifier,redirect_uri:CALLBACK});
 const allowed=grants(tokens.scope);const refresh=tokens.refresh_token;
 if(!tokens.access_token||!refresh||!allowed.length)return reply('Authorization incomplete. Return to VITALIS and retry.');
 client.setCredentials(tokens);
 const id=await healthIdentity(client);
 // Verify the refresh token immediately and confirm the same Google Health identity.
 const refreshClient=oauth(c);refreshClient.setCredentials({refresh_token:refresh});
 const refreshed=await refreshClient.refreshAccessToken();
 const refreshedId=await healthIdentity(refreshClient);
 if(refreshedId!==id)return reply('Account verification failed.');
 const finalRefresh=refreshed.credentials.refresh_token??refresh;
 const finalScopes=refreshed.credentials.scope?grants(refreshed.credentials.scope):allowed;
 if(!finalScopes.length)return reply('No supported permissions granted.');
 const tag=await identityTag(keys,id),cipher=await seal(keys,JSON.stringify({refresh_token:finalRefresh,health_user_id:id}),tokenAAD(pending.owner_id));
 const expiry=expiration((res?.data as Record<string,unknown>|undefined)?.refresh_token_expires_in);
 if(!await save(admin,{owner:pending.owner_id,session:pending.session_id,tag,cipher,scopes:finalScopes,expiry}))return reply('Authorization could not be saved. Confirm your VITALIS session and account.');
 return redirect();
 }finally{await releaseManual(admin,lease)}
}
Deno.serve(async(req)=>{
 try{
  const url=new URL(req.url);
  if(url.pathname.endsWith('/vitalis-google-health/sizing-chunk'))return await scheduledChunk(req);
  if(url.pathname.endsWith('/vitalis-google-health/storage-sizing'))return await scheduledSizing(req);
  if(url.pathname.endsWith('/vitalis-google-health/reconcile-probe'))return await scheduledProbe(req);
  if(req.method==='GET'&&url.pathname.endsWith('/vitalis-google-health/callback'))return await callback(url);
  if(req.method==='OPTIONS'&&req.headers.get('origin')===ORIGIN)return new Response(null,{status:204,headers});
  if(req.method!=='POST'||req.headers.get('origin')!==ORIGIN)return json({error:'Not permitted'},403);
  const owner=await authOwner(req);if(!owner)return json({error:'Owner MFA required'},401);
  const raw=await req.text();if(raw.length>256)return json({error:'Invalid request'},400);
  const {action,zone}=JSON.parse(raw);
  if(action==='session_check')return json({live:true});
  const c=configuration();
  if(action==='status'){
   if(!c)return json({configured:false,connected:false,ingestion_enabled:false});
   const current=await load(owner.admin,owner.owner,owner.session);
   const webhook=await owner.admin.rpc('vitalis_webhook_status');
   const scheduled=await owner.admin.rpc('vitalis_reconcile_status');
   const sizing=await owner.admin.rpc('vitalis_sizing_status');
   const chunks=await owner.admin.rpc('vitalis_chunk_status');
   return json({sizing_chunks:chunks.error?null:chunks.data,storage_sizing:sizing.error?null:sizing.data,scheduled_reconciliation:scheduled.error?null:scheduled.data?.[0]??null,webhook_delivery:webhook.error?null:webhook.data?.[0]??null,configured:true,connected:!!current,scopes:current?.scopes??[],verified_at:current?.verified_at??null,refresh_expires_at:current?.refresh_expires_at??null,ingestion_enabled:false});
  }
  if(!c)return json({error:'Google Health not configured'},503);
  const keys=await makeKeys(c.key);
  if(action==='start'){
   const client=oauth(c);const {codeVerifier,codeChallenge}=await client.generateCodeVerifierAsync();
   if(!codeChallenge)throw Error('PKCE');
   const state=randomState(),stateHash=await digest(state);
   const encrypted=await seal(keys,codeVerifier,verifierAAD(owner.owner,owner.session,stateHash));
   const r=await owner.admin.rpc('vitalis_google_begin',{p_owner:owner.owner,p_session:owner.session,p_state_hash:stateHash,p_verifier_cipher:encrypted});
   if(r.error||r.data!==true)return json({error:'Session expired'},401);
   const authorization_url=client.generateAuthUrl({access_type:'offline',prompt:'consent',response_type:'code',scope:SCOPES,state,code_challenge:codeChallenge,code_challenge_method:CodeChallengeMethod.S256});
   return json({authorization_url,expires_in:600});
  }
  if(action==='sleep_week'||action==='refresh_probe'||action==='storage_sample'){
   const lease=await acquireManual(owner.admin,owner.owner,owner.session);if(!lease)return json({error:'Connection maintenance in progress; retry shortly'},409);
   try{
   const current=await load(owner.admin,owner.owner,owner.session);if(!current)return json({error:'No active connection'},409);
   const credential=JSON.parse(await unseal(keys,current.token_cipher,tokenAAD(owner.owner)));
   if(typeof credential.refresh_token!=='string'||typeof credential.health_user_id!=='string')throw Error('credential');
   const client=oauth(c);client.setCredentials({refresh_token:credential.refresh_token});
   const refreshed=await client.refreshAccessToken();
   const id=await healthIdentity(client),tag=await identityTag(keys,id);
   if(id!==credential.health_user_id||tag!==current.identity_tag)throw Error('account mismatch');
   const newRefresh=refreshed.credentials.refresh_token??credential.refresh_token;
   const scopes=refreshed.credentials.scope?grants(refreshed.credentials.scope):current.scopes;
   if(!scopes.length)throw Error('scope');
   const cipher=await seal(keys,JSON.stringify({refresh_token:newRefresh,health_user_id:id}),tokenAAD(owner.owner));
   if(!await save(owner.admin,{owner:owner.owner,session:owner.session,tag,cipher,scopes,expiry:null,expected:current.token_cipher}))return json({error:'Connection changed; retry'},409);
   if(action==='sleep_week'){
    if(!refreshed.credentials.access_token)throw Error('missing access token');
    const week=await sleepWeek(refreshed.credentials.access_token,scopes,zone);
    const live=await owner.admin.rpc('vitalis_google_session_valid',{p_owner:owner.owner,p_session:owner.session});
    if(live.error||live.data!==true)return json({error:'Owner MFA required'},401);
    return json(week);
   }
   if(action==='storage_sample'){
    if(!refreshed.credentials.access_token)throw Error('missing access token');
    return json(await storageSample(refreshed.credentials.access_token,scopes));
   }
   return json({verified:true,ingestion_enabled:false});
   }finally{await releaseManual(owner.admin,lease)}
  }
  if(action==='archive_upload'||action==='archive_restore'||action==='synthetic_export'){
   const bucket='vitalis-m1-probes',path='synthetic/restore-v1.json';
   const current=await load(owner.admin,owner.owner,owner.session);if(!current)return json({error:'No active connection'},409);
   if(action==='archive_upload'){
    const info=await owner.admin.storage.getBucket(bucket);
    if(info.error){
     const created=await owner.admin.storage.createBucket(bucket,{public:false,fileSizeLimit:1048576,allowedMimeTypes:['application/json']});
     if(created.error)throw Error('archive bucket');
    }else if(info.data.public)throw Error('bucket public');
    const file=makeArchive(c.key);
    const result=await owner.admin.storage.from(bucket).upload(path,file,{contentType:'application/json',upsert:false});
    // Existing probe is accepted only after exact remote restoration. Never overwrite.
    if(result.error){
     const existing=await owner.admin.storage.from(bucket).download(path);if(existing.error)throw Error('archive upload');
     restoreArchive(new Uint8Array(await existing.data.arrayBuffer()),c.key);
    }
    return json({uploaded:true,synthetic:true,ingestion_enabled:false});
   }
   const info=await owner.admin.storage.getBucket(bucket);if(info.error||info.data.public)throw Error('bucket');
   const result=await owner.admin.storage.from(bucket).download(path);if(result.error)throw Error('archive download');
   if(action==='synthetic_export'){
    // verifiedSource only returns bytes identical to the fixed public test fixture.
    const fixture=exportSynthetic(new Uint8Array(await result.data.arrayBuffer()),c.key);
    return new Response(fixture,{headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
   }
   return json({...restoreArchive(new Uint8Array(await result.data.arrayBuffer()),c.key),synthetic:true,ingestion_enabled:false});
  }
  return json({error:'Unknown action'},400);
 }catch{
  // Never log authorization codes, provider errors, tokens, health identifiers or secrets.
  return req.method==='GET'?reply('Authorization verification could not be completed. Return to VITALIS and retry.',400):json({error:'Unable to complete verification'},400);
 }
});
