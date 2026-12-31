import {mainNight,timing,shift} from './daily';
import {Timeline,type TimelineData} from './timeline';
import {series,compareMinutes,timedSleep,priorReference,updatedDates} from './weekly-stats';
import {useState,useRef} from 'react';
import {backend} from './backend';
import './sleep-week.css';
type Night=TimelineData&{start:string;end:string;asleep:number;minuteSource?:'summary'|'stages';listMinutes?:number;main:boolean;nap:boolean;stages:Record<string,number>};
type Day={date:string;sessions:Night[];vitals:Record<string,number>;conflicts:string[]};
export type Week={days:Day[];failed:string[];sleepIssues?:string[];zone:string};
const metrics=[['hrv','HRV','ms'],['rest','Resting HR','bpm'],['oxygen','Mean SpO₂','%'],['resp','Breathing','/min'],['temp','Skin temperature','°C']];
const label=(key:string)=>metrics.find(m=>m[0]===key)?.[1]??'Sleep';
const duration=(min:number)=>Math.floor(min/60)+'h '+(min%60)+'m';
const dateText=(d:string,short=false)=>new Date(d+'T12:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',weekday:'short',day:'numeric',month:short?undefined:'short'});
const clock=(s:string)=>new Date(s).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
function primary(day:Day){return mainNight(day.sessions)}
function Rhythm({days,zone}:{days:Day[];zone:string}){
 const rows=days.map(primary);
 const clockMinutes=(s:string)=>{
  const d=new Date(s);return d.getHours()*60+d.getMinutes()+d.getSeconds()/60;
 };
 return <details className="panel coverage"><summary>Sleep timing consistency</summary>
 <p>Average change between consecutive main sessions, in {zone}. Smaller shifts mean more consistent timing in this window.</p>
 {(['start','end'] as const).map(k=>{
  const result=shift(rows.map(n=>n?clockMinutes(n[k]):undefined));
  return <div className="metric" key={k}><span>{k==='start'?'Session start':'Wake time'} · {result.pairs} pairs</span><strong>{result.mean===null?'—':result.mean+' min'}</strong></div>
 })}
 <p>Requires two adjacent-date pairs. Gaps and naps are excluded. Clock changes and travel may affect the result.</p></details>
}
function SessionFacts({night}:{night:Night}){
 const info=timing(night);
 if(!info)return null;
 return <><div className="sleep-facts">
 <div><span>Session length</span><strong>{duration(Math.round(info.elapsed))}</strong></div>
 <div><span>Midpoint</span><strong>{clock(info.midpoint)}</strong></div>
 <div><span>Efficiency*</span><strong>{info.efficiency===null?'—':info.efficiency+'%'}</strong></div>
 </div><p>*Time asleep divided by the recorded session length. This estimate uses session boundaries as a proxy for time in bed.</p></>;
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
function Reference({values,index,unit}:{values:(number|undefined)[];index:number;unit:string}){
 const {count,median,delta}=priorReference(values,index);
 const fmt=(v:number)=>v.toLocaleString('en-GB',{maximumFractionDigits:2});
 return <div className="prior">
 <span>Earlier dates · {count} readings</span>
 {median===null?<p>Needs at least three earlier readings in this week.</p>:<>
 <strong>{delta===null?'No reading on this date':Math.abs(delta)<0.005?'At the earlier median':(delta>0?'+':'−')+fmt(Math.abs(delta))+' '+unit+' vs earlier median'}</strong>
 <p>Earlier median · {fmt(median)} {unit}</p></>}
 </div>
}
function Coverage({week,index,pick}:{week:Week;index:number;pick:(i:number)=>void}){
 const streams=[['sleep','Main sleep'],...metrics];
 function status(key:string,d:Day){
  if(week.failed.includes(key))return 'Failed';
  if(d.conflicts.includes(key))return 'Conflict';
  if(key==='sleep'&&!primary(d)&&d.sessions.length)return 'No single main sleep';
  return (key==='sleep'?!!primary(d):Number.isFinite(d.vitals[key]))?'Available':'Missing';
 }
 return <details className="panel coverage"><summary>Data coverage</summary>
 <p>Select a column to inspect that date. Each mark represents one available daily value.</p>
 <div className="coverage-map"><span/>
 {week.days.map((d,i)=><button key={d.date} aria-label={'Inspect '+dateText(d.date)} aria-pressed={i===index} onClick={()=>pick(i)}>{d.date.slice(-2)}</button>)}
 {streams.map(([key,name])=><div className="coverage-line" key={key}>
 <span>{name}</span>{week.days.map((d,i)=>{
 const state=status(key,d);
 return <span role="img" key={d.date} aria-label={dateText(d.date)+' '+name+' '+state} data-active={i===index} data-state={state}>{state==='Available'?'●':state==='Failed'?'×':state==='Conflict'?'!':state==='Missing'?'–':'○'}</span>
 })}</div>)}</div>
 <p>● Available · – Missing · × Failed · ! Conflict · ○ No single main sleep</p>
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
 <Reference values={values} index={index} unit={unit}/>
 {count>1&&<p>Range {format(Math.min(...values.filter(Number.isFinite)))} to {format(Math.max(...values.filter(Number.isFinite)))}. The scale adjusts to this week’s readings.</p>}</section>
}
export function SleepWeek(){
 const epoch=useRef(0);
 const [week,setWeek]=useState<Week|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[index,pick]=useState(6);
 const [checked,setChecked]=useState(''),[changes,setChanges]=useState(''),[revision,setRevision]=useState(0);
 async function load(){
  setBusy(true);setError(false);setChanges('');
  const ticket=++epoch.current;
  try{
   if(!backend)throw Error();
   const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
   const {data,error}=await backend.functions.invoke<Week>('vitalis-google-health',{body:{action:'sleep_week',zone}});
   if(ticket!==epoch.current)return;
   if(error){setWeek(null);throw Error()}
   if(!data||data.days.length!==7||data.failed.length===6)throw Error();
   const latest=data.days.map(d=>d.sessions.length>0).lastIndexOf(true);
   const keep=data.days.findIndex(d=>d.date===week?.days[index].date);
   const complete=(w:Week)=>!w.failed.length&&!w.sleepIssues?.length;
   if(week&&week.zone===data.zone&&complete(week)&&complete(data)){
    const dates=updatedDates(week.days,data.days);
    setChanges(dates.length?'Updated dates · '+dates.map(d=>dateText(d)).join(', '):'No changes on shared dates.');
   }else if(week)setChanges('History comparison unavailable for a partial read or zone change.');
   setChecked(new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}));
   setRevision(r=>r+1);pick(keep>=0?keep:latest<0?6:latest);setWeek(data);
  }catch{if(ticket===epoch.current)setError(true)}finally{if(ticket===epoch.current)setBusy(false)}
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
 {week&&<button className="text-btn" onClick={()=>{epoch.current++;setBusy(false);setWeek(null);setError(false)}}>Clear view</button>}</div>
 {!week?<section className="panel"><h2>Your last seven days</h2><p>See sleep stages and daily vitals through today. This view clears when you leave Sleep. VITALIS saves no measurements.</p>
 <button className="primary" disabled={busy} onClick={load}>{busy?'Reading Google Health…':'Load my seven days'}</button>
 {error&&<p role="alert">Couldn’t load this week. Check Google Health in Settings and try again after the current sync finishes.</p>}</section>
 :selected&&<><section className="panel"><div className="section-top"><div><h2>{unavailable?'Sleep unavailable':valid.length?duration(Math.round(valid.reduce((a,b)=>a+b,0)/valid.length)):'—'}</h2>{!unavailable&&<p>Mean sleep · {valid.length} of 7 nights</p>}</div><button className="text-btn" disabled={busy} onClick={load}>{busy?'Refreshing…':'Refresh'}</button></div>
 <p role="status">Read at {checked} · {week.zone} {error?'· Refresh failed. Showing the previous view.':changes}</p>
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
 {!unavailable&&<Rhythm days={week.days} zone={week.zone}/>}
 <Coverage week={week} index={index} pick={pick}/>
 <section className="panel" key={revision}><h2>{dateText(selected.date)}</h2>
 {!unavailable&&totals&&<><p>Main sleep · Compared with earlier dates in this week</p><Reference values={totals} index={index} unit="min"/></>}
 {selected.sessions.some(n=>n.nap)&&<p>Naps · {duration(selected.sessions.filter(n=>n.nap).reduce((sum,n)=>sum+n.asleep,0))} · Excluded from main sleep</p>}
 {selected.conflicts.length>0&&<p>Conflicting records withheld for {selected.conflicts.map(label).join(', ')}.</p>}
 {!unavailable&&!selected.sessions.length&&<p>No verified sleep session for this date.</p>}
 {selected.sessions.map(n=><article key={n.start}>
 <div className="section-top"><strong>{n.nap?'Nap':n.main?'Main sleep':'Sleep session'}</strong><strong>{duration(n.asleep)} asleep</strong></div>
 <p>{clock(n.start)} – {clock(n.end)} · {week.zone}</p>
 {n.minuteSource==='stages'&&<p>Time asleep calculated from stage totals. Google’s session total was unavailable.</p>}
 <SessionFacts night={n}/><Timeline night={n}/>
 {Object.entries(n.stages).map(([stage,value])=><div className="stage-row" key={stage}><span>{stage}</span><progress aria-label={stage} value={value} max={Math.max(1,...Object.values(n.stages))}/><span>{duration(value)}</span></div>)}
 {!Object.keys(n.stages).length&&<p>Stage breakdown unavailable</p>}<Compare night={n} key={n.start}/></article>)}</section>
 <VitalTrend days={week.days} index={index} pick={pick}/>
 <section className="panel"><h2>Daily vitals</h2><p>Google Health · {dateText(selected.date)}</p>
 {metrics.map(([key,name,unit])=><div key={key} className="metric"><span>{name}</span><strong>{selected.vitals[key]===undefined?'—':selected.vitals[key].toLocaleString('en-GB',{maximumFractionDigits:2})+' '+unit}</strong></div>)}
 <p>Times use your device zone. Dates follow the source record. A dash means no verified value.</p></section></>}
 </div>
}
