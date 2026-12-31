import {Timeline,type TimelineData} from './timeline';
import {series,compareMinutes,timedSleep} from './weekly-stats';
import {useState} from 'react';
import {backend} from './backend';
import './sleep-week.css';
type Night=TimelineData&{start:string;end:string;asleep:number;minuteSource?:'summary'|'stages';listMinutes?:number;main:boolean;nap:boolean;stages:Record<string,number>};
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
function Compare({night}:{night:Night}){
 const {asleep,minuteSource,listMinutes,stages}=night;
 const stageSum=['LIGHT','DEEP','REM'].every(k=>Number.isInteger(stages[k]))?stages.LIGHT+stages.DEEP+stages.REM:stages.ASLEEP;
 const source=minuteSource==='summary'?'Google reconciled total':minuteSource==='stages'?'Calculated from stages':'Session total';
 const [hours,h]=useState(''),[minutes,m]=useState('');
 const delta=compareMinutes(asleep,hours,minutes);
 const timed=timedSleep(Date.parse(night.end)-Date.parse(night.start),night.segments);
 const entered=delta===null?null:asleep-delta;
 const finding=listMinutes===entered?'Your entry matches the raw session.':
  stageSum===entered?'Your entry matches the combined stages.':
  !timed?'Timing check unavailable. The timeline is missing, incomplete or inconsistent.':
  timed.nearest===entered?(timed.seconds===0?'The timed intervals match your entry exactly.':'Your entry matches the timeline rounded to the nearest minute. This is one possible explanation.'):
  'Rounding the full timeline to the nearest minute does not reproduce your entry.';
 return <details className="compare"><summary>Compare with Google Health</summary>
 <p>{source} · {asleep} min</p>
 {minuteSource&&<p>{listMinutes===undefined?'No unique raw session available to compare.':listMinutes===asleep?'Raw and reconciled durations agree.':'Raw session · '+listMinutes+' min'}</p>}
 {minuteSource==='summary'&&stageSum!==undefined&&<p>Sleep stages combined · {stageSum} min</p>}
 {timed&&<p>Timed sleep stages · {timed.minutes} min {timed.seconds} s<br/>Nearest minute · {timed.nearest} min</p>}
 <p>Enter the time asleep for this same session. Use the sleep total excluding awake time. This check stays on your device.</p>
 <div><label>Hours<input inputMode="numeric" autoComplete="off" maxLength={2} value={hours} onChange={e=>h(e.target.value)}/></label>
 <label>Minutes<input inputMode="numeric" autoComplete="off" maxLength={2} value={minutes} onChange={e=>m(e.target.value)}/></label>
 <button className="text-btn" onClick={()=>{h('');m('')}}>Reset</button></div>
 <p role="status">{hours&&minutes?(delta===null?'Enter a duration up to 24 hours with minutes from 0 to 59.':delta===0?'Time asleep matches to the minute.':'VITALIS shows '+Math.abs(delta)+' min '+(delta>0?'more.':'less.')):''}</p>
 {delta!=null&&delta!==0&&<p>{finding} VITALIS keeps the original total.</p>}
 </details>
}
function VitalTrend({days,index,pick}:{days:Day[];index:number;pick:(i:number)=>void}){
 const [metric,change]=useState(0);
 const [key,name,unit]=metrics[metric];
 const values=days.map(d=>d.vitals[key]);
 const {count,median,heights}=series(values);
 const format=(n:number)=>n.toLocaleString('en-GB',{maximumFractionDigits:2})+' '+unit;
 const selected=values[index];
 return <section className="panel"><div className="section-top"><h2>Weekly trend</h2>
 <select aria-label="Vital to chart" value={metric} onChange={e=>change(Number(e.target.value))}>{metrics.map(([k,n],i)=><option key={k} value={i}>{n}</option>)}</select></div>
 <p aria-live="polite">{dateText(days[index].date)} · {name} · {selected===undefined?'Unavailable':format(selected)}</p>
 <div className="series"><svg viewBox="0 0 700 100" preserveAspectRatio="none" aria-hidden="true">
 {[10,50,90].map(y=><line x1="0" y1={y} x2="700" y2={y} key={y} stroke="var(--border)"/>)}
 {heights.map((y,i)=>{const previous=heights[i-1];return y==null||previous==null?null:<line key={i} x1={i*100-50} x2={i*100+50} y1={100-previous} y2={100-y} stroke="var(--green)" strokeWidth="2" vectorEffect="non-scaling-stroke"/>})}</svg>
 {days.map((d,i)=><button key={d.date} aria-label={dateText(d.date)+' '+name+' '+(values[i]===undefined?'unavailable':format(values[i]))} aria-pressed={index===i} onClick={()=>pick(i)}>
 <span>{heights[i]===null?'—':<i style={{bottom:heights[i]+'%'}}/>}</span>{d.date.slice(-2)}</button>)}</div>
 <p>{median===null?'No values available':count<2?'One reading available':'Median '+format(median)} · {count} of 7 days</p>
 {count>1&&<p>Range {format(Math.min(...values.filter(Number.isFinite)))} to {format(Math.max(...values.filter(Number.isFinite)))}. The scale adjusts to this week’s readings.</p>}</section>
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
 {n.minuteSource==='stages'&&<p>Time asleep calculated from stage totals. Google’s session total was unavailable.</p>}
 <Timeline night={n}/>
 {Object.entries(n.stages).map(([stage,value])=><div className="stage-row" key={stage}><span>{stage}</span><progress aria-label={stage} value={value} max={Math.max(1,...Object.values(n.stages))}/><span>{duration(value)}</span></div>)}
 {!Object.keys(n.stages).length&&<p>Stage breakdown unavailable</p>}<Compare night={n} key={n.start}/></article>)}</section>
 <VitalTrend days={week.days} index={index} pick={pick}/>
 <section className="panel"><h2>Daily vitals</h2><p>Google Health · {dateText(selected.date)}</p>
 {metrics.map(([key,name,unit])=><div key={key} className="metric"><span>{name}</span><strong>{selected.vitals[key]===undefined?'—':selected.vitals[key].toLocaleString('en-GB',{maximumFractionDigits:2})+' '+unit}</strong></div>)}
 <p>Times use your device zone. Dates follow the source record. A dash means no verified value.</p></section></>}
 </div>
}
