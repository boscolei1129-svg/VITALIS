import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
// Refuse legacy service_role JWTs and sb_secret keys. No local token persistence.
const permitted = typeof url === 'string' && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)
  && typeof key === 'string' && /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
export const backend = permitted ? createClient(url, key, {
 auth:{persistSession:false,autoRefreshToken:true,detectSessionInUrl:false}
}) : null;

// Check only the expected owner endpoint with the same in-memory token before
// and after local sign-out. The body is never a health-data request.
export async function sessionCheck(token:string):Promise<'live'|'denied'|'unknown'>{
 try{
  if(!permitted)return 'unknown';
  const r=await fetch(url+'/functions/v1/vitalis-google-health',{method:'POST',redirect:'error',cache:'no-store',
   headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({action:'session_check'}),signal:AbortSignal.timeout(8000)});
  const data=await r.json();
  if(r.status===401&&data.error==='Owner MFA required')return 'denied';
  return r.status===200&&data.live===true?'live':'unknown';
 }catch{return 'unknown'}
}
