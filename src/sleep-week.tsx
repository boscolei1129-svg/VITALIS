import {useState} from 'react';
import {backend} from './backend';
import './sleep-week.css';
type Night={start:string;end:string;asleep:number;main:boolean;nap:boolean;stages:Record<string,number>};
type Day={date:string;sessions:Night[];vitals:Record<string,number>;conflicts:string[]};
type Week={days:Day[];failed:string[];sleepIssues?:string[];zone:string};
const metrics=[['hrv','HRV','ms'],['rest','Resting HR','bpm'],['oxygen','Mean SpO₂','%'],['resp','Breathing','/min'],['temp','Skin temperature','°C']];
const label=(key:string)=>metrics.find(m=>m[0]===key)?.[1]??'Sleep';
const duration=(min:number)=>Math.floor(min/60)+'h '+(min%60)+'m';
const dateText=(d:string,short=false)=>new Date(d+'T12:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',weekday:'short',day:'numeric',month:short?undefined:'short'});
const clock=(s:string)=>new Date(s).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
function primary(day:Day){
 const nights=day.sessions.filter(n=>!n.nap);
 const flagged=nights.filter(n=>n.main);
 return flagged.length===1?flagged[0]:nights.length===1?nights[0]:undefined;
}
export function SleepWeek(){
 const [week,setWeek]=useState<Week|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[index,pick]=useState(6);
 async function load(){
  setBusy(true);setError(false);setWeek(null);
  try{
   if(!backend)throw Error();
   const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
   const {data,error}=await backend.functions.invoke<Week>('vitalis-google-health',{body:{action:'sleep_week',zone}});
   if(error||!data||data.days.length!==7||data.failed.length===6)throw Error();
   const latest=data.days.map(d=>d.sessions.length>0).lastIndexOf(true);
   pick(latest<0?6:latest);setWeek(data);
  }catch{setError(true)}finally{setBusy(false)}
 }
 const selected=week?.days[index];
 const totals=week?.days.map(d=>primary(d)?.asleep);
 const valid=totals?.filter((n):n is number=>n!==undefined)??[];
 const unavailable=week?.failed.includes('sleep');
 const issues=week?.sleepIssues??[];
 const problem=issues.some(x=>['http_403','http_401','scope'].includes(x))?'Check sleep permissions in Settings.':issues.includes('http_429')?'Google requested a pause. Try again later.':issues.some(x=>['date','summary','interval','duration','number'].includes(x))?'Some sleep records have incomplete timing or totals.':'Retry in a few minutes.';
 const peak=Math.max(480,...valid);
 return <div className="week">
 <div className="heading"><div><div className="eyebrow">GOOGLE HEALTH · READ ONLY</div><h1>Sleep</h1></div>
 {week&&<button className="text-btn" onClick={()=>{setWeek(null);setError(false)}}>Clear view</button>}</div>
 {!week?<section className="panel"><h2>Your last seven days</h2><p>See sleep stages and daily vitals through today. This view clears when you leave Sleep. VITALIS saves no measurements.</p>
 <button className="primary" disabled={busy} onClick={load}>{busy?'Reading Google Health…':'Load my seven days'}</button>
 {error&&<p role="alert">Couldn’t load this week. Check Google Health in Settings and try again after the current sync finishes.</p>}</section>
 :selected&&<><section className="panel"><div className="section-top"><div><h2>{unavailable?'Sleep unavailable':valid.length?duration(Math.round(valid.reduce((a,b)=>a+b,0)/valid.length)):'—'}</h2>{!unavailable&&<p>Mean sleep · {valid.length} of 7 nights</p>}</div><button className="text-btn" onClick={load}>Refresh</button></div>
 {(unavailable||issues.length>0)&&<p role="status">{unavailable?'The sleep request failed.':'Only verified sessions are shown.'} {problem} {issues.length>0&&<small>Check code · {issues.join(', ')}</small>}</p>}
 <div className="night-bars">{week.days.map((d,i)=>{
  const n=totals?.[i];
  return <button key={d.date} aria-pressed={i===index} aria-label={dateText(d.date)+' '+(n===undefined?'unavailable':duration(n))} onClick={()=>pick(i)}>
   <span>{n===undefined?'—':Math.floor(n/60)+'h'+String(n%60).padStart(2,'0')}</span>
   {!unavailable&&<i><b style={{height:(n===undefined?0:100*n/peak)+'%'}}/></i>}
   <span>{dateText(d.date,true).split(' ')[0]}</span><strong>{d.date.slice(-2)}</strong></button>
 })}</div>
 {!unavailable&&<p>One main or unambiguous non-nap session per wake date. Missing nights are excluded. Today may still change.</p>}
 {week.failed.some(x=>x!=='sleep')&&<p role="status">Couldn’t verify {week.failed.filter(x=>x!=='sleep').map(label).join(', ')}. Refresh to retry.</p>}</section>
 <section className="panel"><h2>{dateText(selected.date)}</h2>
 {selected.conflicts.length>0&&<p>Conflicting records withheld for {selected.conflicts.map(label).join(', ')}.</p>}
 {!unavailable&&!selected.sessions.length&&<p>No verified sleep session for this date.</p>}
 {selected.sessions.map(n=><article key={n.start}>
 <div className="section-top"><strong>{n.nap?'Nap':n.main?'Main sleep':'Sleep session'}</strong><strong>{duration(n.asleep)} asleep</strong></div>
 <p>{clock(n.start)} – {clock(n.end)} · {week.zone}</p>
 {Object.entries(n.stages).map(([stage,value])=><div className="stage-row" key={stage}><span>{stage}</span><progress aria-label={stage} value={value} max={Math.max(1,...Object.values(n.stages))}/><span>{duration(value)}</span></div>)}
 {!Object.keys(n.stages).length&&<p>Stage breakdown unavailable</p>}</article>)}</section>
 <section className="panel"><h2>Daily vitals</h2><p>Google Health · {dateText(selected.date)}</p>
 {metrics.map(([key,name,unit])=><div key={key} className="metric"><span>{name}</span><strong>{selected.vitals[key]===undefined?'—':selected.vitals[key].toLocaleString('en-GB',{maximumFractionDigits:2})+' '+unit}</strong></div>)}
 <p>Times use your device zone. Dates follow the source record. A dash means no verified value.</p></section></>}
 </div>
}
