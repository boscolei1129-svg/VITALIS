import {useEffect,useState} from 'react';
import {backend} from './backend';
type Status={configured:boolean;connected:boolean;scopes?:string[];verified_at?:string|null;refresh_expires_at?:string|null;ingestion_enabled:false};
const scopes=[
 ['Sleep','https://www.googleapis.com/auth/googlehealth.sleep.readonly','Sleep duration, stages and timing for sleep intelligence.'],
 ['Activity and fitness','https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly','Movement and exercise context for daily readiness.'],
 ['Health metrics','https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly','Heart rate, HRV and overnight physiological signals.']
];
async function call<T>(action:string):Promise<T>{
 if(!backend)throw Error('Backend unavailable');
 const result=await backend.functions.invoke('vitalis-google-health',{body:{action}});
 if(result.error||!result.data)throw Error('Connection probe failed');
 return result.data as T;
}
export function GoogleHealthConnection(){
 const [status,setStatus]=useState<Status|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[link,setLink]=useState('');
 const check=async()=>{setBusy(true);setMessage('');try{setStatus(await call<Status>('status'))}catch{setMessage('Connection verification is temporarily unavailable. Try again.')}finally{setBusy(false)}};
 useEffect(()=>{void check()},[]);
 async function start(){
  setLink('');setBusy(true);setMessage('');
  try{
   const r=await call<{authorization_url:string}>('start');
   const u=new URL(r.authorization_url);
   // Only link directly to Google's OAuth endpoint; never accept an arbitrary redirect.
   if(u.origin!=='https://accounts.google.com'||u.pathname!=='/o/oauth2/v2/auth')throw Error('Invalid authorization URL');
   setLink(u.toString());
  }catch{setMessage('Could not start authorization. Confirm the backend is configured and your MFA session is active.')}
  finally{setBusy(false)}
 }
 async function verify(){
  setBusy(true);setMessage('');
  try{await call('refresh_probe');setStatus(await call<Status>('status'));setMessage('Refresh and Google Health identity verified. No measurements imported.')}
  catch{setMessage('Refresh could not be verified. Retry or re-authorize if access was revoked.')}
  finally{setBusy(false)}
 }
 return <div className="google-health-block">
  <h2>Google Health · Fitbit Air</h2>
  <div className="callout"><span>{status?.connected?'Authorisation verified; health-data ingestion is still locked.':status?.configured?'Ready for read-only authorization testing.':status?'Waiting for private server configuration.':'Checking connection…'}</span></div>
  <p>VITALIS requests read-only access for this initial connection test. No measurements are imported until the scientific, storage and integration gates pass.</p>
  <ul className="google-scopes">{scopes.map(([name,scope,description])=><li key={scope}><strong>{name}{status?.connected?(status.scopes?.includes(scope)?' · Granted':' · Not granted'):''}</strong><span>{description}</span></li>)}</ul>
  {status?.verified_at&&<p>Last successful identity / refresh verification: {new Date(status.verified_at).toLocaleString()}</p>}
  {status?.connected&&<p>{status.refresh_expires_at?'Reported refresh expiry: '+new Date(status.refresh_expires_at).toLocaleString():'Google did not report a refresh expiry. Long-term validity is not yet proven.'}</p>}
  {status?.configured&&<button className="primary" disabled={busy} onClick={start}>{status.connected?'Re-authorize Google Health':'Prepare Google authorization'}</button>}
  {link&&<><a className="secondary google-link" href={link} target="_blank" rel="noopener noreferrer">Continue to Google in a new tab</a><p>Use the Google account linked to your Fitbit Air. If Google rejects an embedded browser, open VITALIS in Safari or Chrome. After consent, return here and select Check connection.</p></>}
  <button className="secondary" disabled={busy} onClick={check}>Check connection</button>
  {status?.connected&&<button className="secondary" disabled={busy} onClick={verify}>Verify token renewal</button>}
  {message&&<p role="status">{message}</p>}
 </div>
}
