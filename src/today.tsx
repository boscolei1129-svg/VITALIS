import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,SlidersHorizontal,ArrowUpRight} from 'lucide-react';
import type {Week} from './sleep-week';
import {backend} from './backend';
import {priorReference} from './weekly-stats';
import {dayKey,datesEndingAt,due,groups,mainNight,rating,changeText} from './daily';
import {Morning,type Entry} from './morning';
import './today.css';
const duration=(n:number)=>Math.floor(n/60)+'h '+n%60+'m';
const clock=(s:string)=>new Date(s).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
const cards=['Overnight vitals','Readiness by activity','Check-in history'];
const metrics=[['hrv','HRV','ms'],['rest','Resting HR','bpm'],['oxygen','Mean SpO₂','%'],['resp','Breathing','/min'],['temp','Skin temperature','°C']];
type Read={data:Week;at:string};
function Gauge({name,n,max,unit,color,caption}:{name:string;n:number|null;max:number;unit:string;color:string;caption:string}){
 return <div className="ring-card"><div className="ring"><svg viewBox="0 0 112 112" aria-hidden="true">
 <circle cx="56" cy="56" r="46" className="track"/>
 {n!==null&&n>0&&<circle cx="56" cy="56" r="46" className="arc" stroke={color} pathLength="100" strokeDasharray={Math.min(100,n/max*100)+' 100'} transform="rotate(-90 56 56)"/>}</svg>
 <div className="ring-value">{n===null?'—':unit==='asleep'?Math.floor(n/60)+':'+String(n%60).padStart(2,'0'):n}<small>{n===null?'No reading':unit}</small></div>
 </div><strong>{name}</strong><span>{caption}</span></div>
}
export function Today({active,openSleep}:{active:boolean;openSleep:()=>void}){
 const [now,tick]=useState(new Date()),[chosen,select]=useState(''),[reads,read]=useState<Read[]>([]),[view,choose]=useState(0);
 const [busy,wait]=useState(false),[error,fail]=useState(false),epoch=useRef(0);
 const [entries,record]=useState<Record<string,Entry[]>>({}),[modal,show]=useState(false);
 const [asked,ask]=useState(''),[until,delay]=useState(0),[start,schedule]=useState('06:00'),[auto,toggle]=useState(true);
 const [sections,include]=useState(Object.keys(groups)),[widgets,arrange]=useState(cards),[editing,edit]=useState(false);
 const today=dayKey(now),dates=datesEndingAt(now),date=dates.includes(chosen)?chosen:today;
 const latest=entries[today]?.at(-1);
 useEffect(()=>{
  const update=()=>tick(new Date());
  const id=setInterval(update,30000);document.addEventListener('visibilitychange',update);
  return ()=>{clearInterval(id);document.removeEventListener('visibilitychange',update)};
 },[]);
 useEffect(()=>{show(false);select('');delay(0)},[today]);
 useEffect(()=>{
  if(!active||!auto||modal||editing||date!==today||!due(now,start,until,asked===today||!!latest))return;
  const id=setTimeout(()=>{if(document.visibilityState==='visible'){show(true);ask(today)}},4500);
  return ()=>clearTimeout(id);
 },[active,auto,modal,editing,now,date,start,until,asked,today,latest]);
 function clear(){epoch.current++;read([]);choose(0);wait(false);fail(false)}
 async function load(){
  const ticket=++epoch.current;
  wait(true);fail(false);
  try{
   if(!backend)throw Error();
   const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
   const {data,error}=await backend.functions.invoke<Week>('vitalis-google-health',{body:{action:'sleep_week',zone}});
   if(ticket!==epoch.current)return;
   if(error||!data||data.zone!==zone||data.days.length!==7||data.failed.length===6)throw Error();
   const item={data,at:new Date().toISOString()};
   read(old=>old.length?[old[0],item]:[item]);choose(1);
  }catch{if(ticket===epoch.current){read([]);choose(0);fail(true)}}finally{if(ticket===epoch.current)wait(false)}
 }
 useEffect(()=>{if(!active)show(false)},[active]);
 if(!active)return null;
 const snapshot=reads[view]??reads[0],week=snapshot?.data;
 const i=week?.days.findIndex(d=>d.date===date)??-1,day=week?.days[i];
 const minutes=day?mainNight(day.sessions)?.asleep:undefined;
 const baseline=week&&i>=0?priorReference(week.days.map(d=>mainNight(d.sessions)?.asleep),i):null;
 const diff=changeText(minutes,baseline?.median??null,'min');
 const versions=entries[date]??[],entry=versions.at(-1),ans=entry?.answers??{};
 const readiness=rating(ans,'Daily readiness'),stress=rating(ans,'Perceived stress');
 const line=minutes!==undefined?'Main sleep lasted '+duration(minutes)+(diff?', '+diff:'')+'.':week?'No verified main sleep for this date.':'Load sleep and vitals or start a check-in.';
 const dateLabel=new Date(date+'T12:00:00').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'short'});
 function begin(){ask(today);show(true)}
 return <div className="daily">
 <div className="heading"><div><div className="eyebrow">YOUR DAILY RHYTHM</div><h1>{date===today?'Today':dateLabel}</h1><p className="muted">{date===today?dateLabel:'Last seven days'}</p></div>
 <div className="date-controls"><button aria-label="Previous day" className="icon-btn" disabled={date===dates[0]} onClick={()=>select(dates[dates.indexOf(date)-1])}><ChevronLeft/></button>
 <button className="text-btn" onClick={()=>select('')}>Today</button><button aria-label="Next day" className="icon-btn" disabled={date===today} onClick={()=>select(dates[dates.indexOf(date)+1])}><ChevronRight/></button></div></div>
 <section className="hero">
 <div className="section-top"><h2>Daily overview</h2><button className="text-btn" disabled={busy} onClick={load}>{busy?'Reading…':week?'Refresh readings':'Load sleep & vitals'}</button></div>
 {error&&<p role="alert">Couldn’t verify readings. Check your connection and retry.</p>}
 {week&&<div className="read-info"><span>Google Health · Read {clock(snapshot.at)}</span><button className="text-btn" onClick={clear}>Clear readings</button></div>}
 {reads.length===2&&<div className="choices">{reads.map((x,j)=><button key={j} aria-pressed={view===j} onClick={()=>choose(j)}>{j?'Latest':'First read'} · {clock(x.at)}</button>)}</div>}
 {week&&(week.failed.length||week.sleepIssues?.length)?<p role="status">Partial data. Open Sleep for coverage details.</p>:null}
 <div className="rings">
 <Gauge name="Sleep" n={minutes??null} max={720} color="#ad95ff" unit="asleep" caption="12h scale"/>
 <Gauge name="Readiness" n={readiness} max={5} color="#75dbb3" unit="of 5" caption="Self-rated"/>
 <Gauge name="Stress" n={stress} max={5} color="#699bff" unit="of 5" caption="Self-rated"/>
 </div>
 <div className="briefing"><div><strong>{week||entry?'Daily briefing':'Awaiting your rhythm'}</strong>
 <p>{line} {entry&&(readiness||stress?'You reported '+[readiness&&'readiness '+readiness+'/5',stress&&'stress '+stress+'/5'].filter(Boolean).join(' and ')+'.':'Check-in saved. No readiness or stress rating.')}</p>
 {entry?.plans.length?<p>Planned · {entry.plans.join(' · ')}</p>:null}
 </div></div>
 <div className="daily-actions">{date===today&&<button className="primary" onClick={begin}>{latest?'Edit check-in':'Morning check-in'}</button>}
 <button className="text-btn" onClick={openSleep}>Sleep details <ArrowUpRight size={16}/></button></div>
 <p className="small">Session only. The first and latest reads stay in this tab until cleared, signed out or reloaded. Sleep shows duration, not a score.</p></section>
 <details className="panel prompt-options"><summary>Check-in preferences</summary>
 <label><input type="checkbox" checked={auto} onChange={()=>toggle(!auto)}/> Prompt after viewing Today</label>
 <label>From <input type="time" min="00:00" max="11:59" value={start} onChange={e=>{if(e.target.validity.valid&&e.target.value)schedule(e.target.value)}}/> until noon</label>
 <p>Once each morning during this session. Choose your sections.</p>
 <div className="choices">{Object.keys(groups).map(g=><button key={g} aria-pressed={sections.includes(g)} onClick={()=>include(a=>a.includes(g)?a.filter(x=>x!==g):[...a,g])}>{g}</button>)}</div>
 </details>
 <div className="section-top widget-heading"><h2>Your insights</h2><button className="text-btn" onClick={()=>edit(!editing)}><SlidersHorizontal size={16}/>{editing?'Done':'Edit widgets'}</button></div>
 {editing&&<div className="widget-editor">{cards.map(c=><button key={c} aria-pressed={widgets.includes(c)} onClick={()=>arrange(old=>old.includes(c)?old.filter(x=>x!==c):[...old,c])}>{widgets.includes(c)?'✓ ':''}{c}</button>)}{widgets.slice(1).map(c=><button key={'move-'+c} onClick={()=>arrange(old=>{const a=[...old],i=a.indexOf(c);if(i>0)[a[i-1],a[i]]=[a[i],a[i-1]];return a})}>↑ Move {c} up</button>)}</div>}
 <div className="widgets">{widgets.map(c=><section key={c} className="panel"><h2>{c}</h2>
 {c===cards[0]?metrics.map(([k,n,u])=>{
 const value=day?.vitals[k],ref=week&&i>=0?priorReference(week.days.map(d=>d.vitals[k]),i):null;
 return <div className="daily-row" key={k}><span>{n}<small>{changeText(value,ref?.median??null,u)}</small></span><strong>{value===undefined?'—':value.toLocaleString('en-GB',{maximumFractionDigits:2})+' '+u}</strong></div>
 }):c===cards[1]?<><p>From your check-in</p>{['Daily','Study','Sports'].map(x=><div key={x} className="daily-row"><span>{x}</span><strong>{rating(ans,x+' readiness')?rating(ans,x+' readiness')+'/5':'—'}</strong></div>)}</>:<>
 {versions.length===0&&<p>No check-in for this date in this session.</p>}
 {versions.map((e,j)=><details key={j}><summary>Entry {j+1} · {clock(e.at)}</summary>{Object.entries(e.answers).filter(([,v])=>v!=null).map(([k,v])=><p key={k}>{k} · {v}/5</p>)}<p>{e.plans.join(' · ')}</p><p>{e.mood}</p><p>{e.note}</p></details>)}
 {entry&&<button className="text-btn" onClick={()=>record(old=>({...old,[date]:[]}))}>Clear this day’s entries</button>}</>}
 </section>)}</div>
 {modal&&date===today&&<Morning sections={sections} initial={latest} close={()=>show(false)} skip={()=>{ask(today);show(false)}} later={()=>{ask('');delay(Date.now()+1800000);show(false)}} save={e=>{record(old=>({...old,[today]:[...(old[today]??[]),e]}));show(false)}}/>}
 </div>
}
