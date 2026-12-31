import {createClient} from 'npm:@supabase/supabase-js@2.121.0';
import {equalSecret,verifyWebhook,signatureKeyId,isVerification,notificationIdentities} from './signature.mjs';
import {makeKeys,identityTag} from './crypto.ts';
const project='https://epmjdxoqcoefatsufioi.supabase.co';
const keyURL='https://www.gstatic.com/googlehealthapi/webhooks/webhooks_public_keyset.json';
const respond=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
let cache:{data:any;loaded:number}|null=null;
async function bounded(response:Request|Response,max:number){const reader=response.body?.getReader();if(!reader)throw Error('body');let n=0;const chunks:Uint8Array[]=[];try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>max){await reader.cancel();throw Error('too large')}chunks.push(value)}}finally{reader.releaseLock()}const bytes=new Uint8Array(n);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}return bytes}
async function keys(id:number){const now=Date.now();if(cache&&now-cache.loaded<3600000&&(cache.data.key.some((k:any)=>k.keyId===id)||now-cache.loaded<60000))return cache.data;
 const response=await fetch(keyURL,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!response.ok)throw Error('keyset');const data=JSON.parse(new TextDecoder().decode(await bounded(response,65536)));if(!Array.isArray(data.key)||!data.key.length||data.key.length>100)throw Error('keyset');cache={data,loaded:now};return data}
Deno.serve(async req=>{
 if(req.method!=='POST')return respond(405);
 const secret=Deno.env.get('VITALIS_WEBHOOK_SECRET');
 if(!secret||!/^[-A-Za-z0-9+/=_]{43,128}$/.test(secret)||!equalSecret(req.headers.get('authorization'), 'Bearer '+secret))return respond(401);
 try{
  if(Deno.env.get('SUPABASE_URL')!==project)return respond(503);
  if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return respond(415);
  const raw=await bounded(req,262144);const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  // The Google registration handshake has no signature; only this exact payload is exempt.
  if(isVerification(payload))return respond(201);
  const header=req.headers.get('google-health-api-signature'),id=signatureKeyId(header);if(id===null||!verifyWebhook(raw,header,await keys(id)))return respond(401);
  const ids=notificationIdentities(payload);const root=Deno.env.get('VITALIS_TOKEN_KEY_V1');if(!root)return respond(503);
  const identityKeys=await makeKeys(root);const tags=await Promise.all(ids.map(x=>identityTag(identityKeys,x)));
  const group=Deno.env.get('SUPABASE_SECRET_KEYS');const service=group?JSON.parse(group).default:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');if(!service)return respond(503);
  const admin=createClient(project,service,{auth:{persistSession:false,autoRefreshToken:false}});
  // One aggregate receipt per matched delivery. No event, interval, identity or measurement persisted.
  // This is a delivery probe, NOT a production queue; events will be re-queried at ingestion enablement.
  const r=await admin.rpc('vitalis_webhook_receipt',{p_tags:tags});if(r.error)return respond(503);
  return respond(204);
 }catch{return respond(400)}
});
