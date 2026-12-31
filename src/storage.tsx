import {useState} from 'react';
import {backend} from './backend';
import {capacity} from '../scripts/capacity.mjs';

const target=350_000_000;
const mb=(bytes:number)=>(bytes/1e6).toFixed(2)+' MB';
const level=(n:number)=>n>=target?'At or above target':n>=300_000_000?'Review growth':'Below review level';
type Reading={at:string;bytes:number;plan:ReturnType<typeof capacity>|null;period:string};

export function StorageCentre(){
 const [value,set]=useState<Reading|null>(null),[busy,wait]=useState(false),[error,fail]=useState(false);
 const [days,choose]=useState(30);
 async function measure(){
  wait(true);fail(false);set(null);
  try{
   if(!backend)throw Error();
   const status=await backend.functions.invoke('vitalis-google-health',{body:{action:'status'}});
   if(status.error||!status.data?.configured)throw Error();
   const {data:bytes,error}=await backend.rpc('vitalis_storage_bytes');
   if(error||!Number.isSafeInteger(bytes)||bytes<=0)throw Error();
   const sample=status.data.sizing_chunks;
   let plan=null,period='';
   try{
    plan=capacity(sample,bytes);
    const dates=sample.map((d:{sample_day:string})=>d.sample_day).sort();
    period=dates[0]+' – '+dates[2];
   }catch{plan=null}
   set({at:new Date().toLocaleString(),bytes,plan,period});
  }catch{fail(true)}finally{wait(false)}
 }
 const projection=value?.plan?.forecast.find(f=>f.days===days);
 return <div className="google-health-block">
  <h2>Storage centre</h2>
  <p>Database target · 350 MB. Historical imports are paused. Automatic backups and pruning are off.</p>
  <button className="secondary" disabled={busy} onClick={measure}>{busy?'Checking storage…':value?'Refresh storage':'Check storage'}</button>
  {error&&<p role="alert">Storage could not be verified. Check your session and retry.</p>}
  {value&&<div className="probe-results">
   <strong>{mb(value.bytes)} used · {level(value.bytes)}</strong>
   <progress style={{width:'100%',accentColor:'#78baff'}} aria-label="Database usage against operating target" value={Math.min(value.bytes,target)} max={target}/>
   <p>{mb(Math.max(0,target-value.bytes))} remaining to target · {value.at}</p>
   {value.plan&&projection?<><h3>Historical import estimate</h3>
    <div className="choices">{value.plan.forecast.map(f=><button key={f.days} aria-pressed={days===f.days} onClick={()=>choose(f.days)}>{f.days} days</button>)}</div>
    <div aria-live="polite"><p>Average day model · {mb(value.bytes+projection.typed)} total</p>
    <p>Peak day model · {mb(projection.peakTotal)} total · {level(projection.peakTotal)}</p>
    <p>{projection.peakTotal>=target?'Keep this import blocked.':'Planning only. Every write still requires a separate safety check.'}</p></div>
    <details><summary>How this estimate works</summary>
    <p>{value.period} · Three complete days. Each record is estimated at 154 bytes using a synthetic indexed table. The peak model repeats the busiest day. Both totals include the current database.</p>
    <p>Uncompressed API responses would be about {mb(projection.raw)} separately. Actual usage depends on the schema, revisions and other writes.</p></details>
   </>:<p>Forecast unavailable. Three complete consecutive sample days are required.</p>}
   <p>Database size excludes separate archive objects and transaction logs. This is not a billing or free disk reading.</p>
  </div>}
 </div>
}
