import {useEffect,useState} from 'react';
import {backend} from './backend';
type Reconciliation={enabled:boolean;state:string;finished_at:string|null;last_success_at:string|null;attempts:number;complete_runs:number;refresh_verified:boolean;sleep_state:string;steps_state:string};
type Status={scheduled_reconciliation?:Reconciliation|null;webhook_delivery?:{matched_deliveries:number;last_delivery_at:string|null}|null;configured:boolean;connected:boolean;scopes?:string[];verified_at?:string|null;refresh_expires_at?:string|null;ingestion_enabled:false};
type Stream={type:string;count:number;bytes:number;pages:number;state:string;mode:string};
type Sample={window:{start:string;end:string;days:number};results:Stream[];reconcile:Stream;complete:boolean;counts:number;uncompressed_response_bytes:number;estimated_90_day_typed_bytes:number|null;estimated_90_day_raw_response_bytes:number|null};
type Archive={verified:boolean;record_count:number;source_bytes:number;archive_bytes:number};
const mb=(n:number)=>(n/1000000).toFixed(2)+' MB';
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
 const [sample,setSample]=useState<Sample|null>(null),[archive,setArchive]=useState<Archive|null>(null);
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
 async function runProbe(action:'storage_sample'|'archive_upload'|'archive_restore'){
  setBusy(true);setMessage('');
  try{
   if(action==='storage_sample'){setSample(null);setSample(await call<Sample>(action));setMessage('Sizing probe completed. Only aggregate counts and response sizes were returned.')}
   else if(action==='archive_upload'){await call(action);setMessage('Synthetic encrypted archive uploaded. Sign out and back in before running the independent restore test.')}
   else{setArchive(await call<Archive>(action));setMessage('Remote synthetic archive restored and matched exactly.')}
  }catch{setMessage('Probe could not complete. No production records were imported. Try again or report the error.')}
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
  {status?.connected&&<div className="integration-probes">
   <h2>Integration verification</h2>
   <p>Signed webhook deliveries matched: {status.webhook_delivery?.matched_deliveries??'Not available'}{status.webhook_delivery?.last_delivery_at?' · '+new Date(status.webhook_delivery.last_delivery_at).toLocaleString():''}. Delivery alone does not confirm synchronisation.</p>
   {status.scheduled_reconciliation&&<div className="probe-results"><strong>Scheduled reconciliation · {status.scheduled_reconciliation.enabled?'Enabled':'Paused'}</strong><p>Read-only diagnostic every six hours; no health measurements stored.</p><p>Status: {status.scheduled_reconciliation.state} · {status.scheduled_reconciliation.complete_runs} complete runs</p><p>Sleep: {status.scheduled_reconciliation.sleep_state.replaceAll('_',' ')} · Steps: {status.scheduled_reconciliation.steps_state.replaceAll('_',' ')}</p><p>Token renewal: {status.scheduled_reconciliation.refresh_verified?'Verified':'Not verified in latest run'}</p>{status.scheduled_reconciliation.last_success_at&&<p>Last complete run: {new Date(status.scheduled_reconciliation.last_success_at).toLocaleString()}</p>}</div>}
   <p>Run a bounded three-day read-only request. Measurements are processed temporarily on the server for sizing only, not stored, logged or sent to AI. A partial result cannot establish a storage forecast.</p>
   <button className="secondary" disabled={busy} onClick={()=>runProbe('storage_sample')}>Run storage sizing probe</button>
   {sample&&<div className="probe-results"><strong>{sample.complete?'Complete bounded sample':'Partial sample — not a complete forecast'}</strong><p>{sample.window.start.slice(0,10)} to {sample.window.end.slice(0,10)} (exclusive; UTC for physical timestamps, civil dates for daily/session streams).</p><ul className="google-scopes">{sample.results.map(r=><li key={r.type}><strong>{r.type}</strong><span>{r.count.toLocaleString()} records · {mb(r.bytes)} · {r.state.replaceAll('_',' ')}</span></li>)}</ul><p>Steps reconcile: {sample.reconcile.count.toLocaleString()} records · {sample.reconcile.state.replaceAll('_',' ')}</p><p>Total response size: {mb(sample.uncompressed_response_bytes)}.</p>{sample.estimated_90_day_typed_bytes!==null&&<p>Illustrative 90-day typed-row estimate: {mb(sample.estimated_90_day_typed_bytes)} (based on prior synthetic benchmark; excludes actual payloads, overhead, growth). Raw API response estimate: {mb(sample.estimated_90_day_raw_response_bytes!)}.</p>}</div>}
   <p>Verify private Storage with a synthetic, encrypted 10,000-record archive. No health records are involved. The test uses a separate derived probe key, not the production archival key.</p>
   <button className="secondary" disabled={busy} onClick={()=>runProbe('archive_upload')}>Upload synthetic archive</button>
   <button className="secondary" disabled={busy} onClick={()=>runProbe('archive_restore')}>Restore and verify archive</button>
   {archive&&<p>Exact restore: {archive.record_count.toLocaleString()} synthetic records · {mb(archive.source_bytes)} original · {mb(archive.archive_bytes)} encrypted.</p>}
  </div>}
  {message&&<p role="status">{message}</p>}
 </div>
}
