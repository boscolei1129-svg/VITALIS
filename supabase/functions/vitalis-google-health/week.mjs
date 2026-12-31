import {streams,queryURL,boundedJSON} from './probes.mjs';
const daily=[
 ['dailyHeartRateVariability','averageHeartRateVariabilityMilliseconds','hrv'],
 ['dailyRestingHeartRate','beatsPerMinute','rest'],
 ['dailyOxygenSaturation','averagePercentage','oxygen'],
 ['dailyRespiratoryRate','breathsPerMinute','resp'],
 ['dailySleepTemperatureDerivations','nightlyTemperatureCelsius','temp']
];
function day(d){
 if(!d||![d.year,d.month,d.day].every(Number.isInteger))throw Error('date');
 const s=[d.year,String(d.month).padStart(2,'0'),String(d.day).padStart(2,'0')].join('-');
 if(new Date(s).toISOString().slice(0,10)!==s)throw Error('date');
 return s;
}
function number(x){
 if(typeof x==='string'&&/^\d+$/.test(x))x=Number(x);
 if(!Number.isFinite(x)||Math.abs(x)>Number.MAX_SAFE_INTEGER)throw Error('number');
 return x;
}
function minutes(x){
 const n=number(x);
 if(!Number.isInteger(n)||n<0||n>1440)throw Error('duration');
 return n;
}
function wakeDate(interval){
 if(interval.civilEndTime?.date)return day(interval.civilEndTime.date);
 const offset=interval.endUtcOffset;
 if(typeof offset!=='string'||!/^[-+]?\d+(?:\.0+)?s$/.test(offset))throw Error('date');
 const seconds=Number(offset.slice(0,-1));
 if(Math.abs(seconds)>64800)throw Error('date');
 return new Date(Date.parse(interval.endTime)+1000*seconds).toISOString().slice(0,10);
}
// Display-only elapsed milliseconds. Never recalculate source summary minutes.
export function timeline(s,start,end){
 const origin=Date.parse(start),span=Date.parse(end)-origin;
 const groups=[];
 for(const [items,marker] of [[s.stages,false],[s.shortAwakenings,true]]){
  if(items==null){groups.push([]);continue}
  try{
   if(!Array.isArray(items)||items.length>2048)throw Error();
   const sorted=items.map(item=>{
    const {startTime:a,endTime:b}=item;
    if(![a,b].every(x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(x)))throw Error();
    const from=Date.parse(a)-origin,to=Date.parse(b)-origin;
    if(!(from>=0&&from<to&&to<=span))throw Error();
    if(marker)return [from,to,'BRIEF'];
    if(!['LIGHT','DEEP','REM','AWAKE','RESTLESS','ASLEEP'].includes(item.type))throw Error();
    return [from,to,item.type];
   }).sort((a,b)=>a[0]-b[0]);
   if(sorted.some((x,i)=>i&&sorted[i-1][1]>x[0]))throw Error();
   groups.push(sorted);
  }catch{groups.push(null)}
 }
 return {segments:groups[0],brief:groups[1]};
}
function session(s){
 const {startTime:start,endTime:end}=s.interval;
 const duration=(Date.parse(end)-Date.parse(start))/60000;
 if(![start,end].every(x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(x))||!(duration>0&&duration<=1440))throw Error('interval');
 const date=wakeDate(s.interval);
 let stages={};
 try{
  for(const x of s.summary?.stagesSummary??[]){
   if(!['LIGHT','DEEP','REM','AWAKE','ASLEEP','RESTLESS'].includes(x.type))continue;
   if(Object.hasOwn(stages,x.type))throw Error('duplicate stage');
   stages[x.type]=minutes(x.minutes);
  }
  if(Object.values(stages).reduce((a,b)=>a+b,0)>Math.ceil(duration)+3)throw Error('inconsistent');
 }catch{stages={}}
 let asleep;
 if(s.summary?.minutesAsleep!=null)asleep=minutes(s.summary.minutesAsleep);
 else if(['LIGHT','DEEP','REM'].every(k=>Object.hasOwn(stages,k))&&stages.ASLEEP===undefined)
  asleep=stages.LIGHT+stages.DEEP+stages.REM;
 else if(s.type==='CLASSIC'&&stages.ASLEEP!==undefined)asleep=stages.ASLEEP;
 else throw Error('summary');
 if(asleep>Math.ceil(duration))throw Error('summary');
 return {date,start,end,asleep,minuteSource:s.summary?.minutesAsleep!=null?'summary':'stages',stages,...timeline(s,start,end),nap:s.metadata?.nap===true,main:s.metadata?.mainSleep===true};
}
async function read(stream,window,token,request,mode='list'){
 const rows=[],seen=new Set();
 let next='';
 for(let page=0;page<3;page++){
  const r=await request(queryURL(stream,window,next,mode),{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500)});
  if(!r.ok){await r.body?.cancel();throw Error('http_'+r.status)}
  const {data}=await boundedJSON(r);
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!['dataPoints','nextPageToken'].includes(k)))throw Error('shape');
  const points=data.dataPoints===undefined?[]:data.dataPoints;
  if(!Array.isArray(points)||points.length>stream[3])throw Error('page');
  rows.push(...points);
  if(data.nextPageToken===undefined||data.nextPageToken==='')return rows;
  next=data.nextPageToken;
  if(typeof next!=='string'||next.length>8192||seen.has(next))throw Error('cursor');
  seen.add(next);
 }
 throw Error('partial');
}
export async function sleepWeek(token,scopes,zone,now=new Date(),request=fetch){
 if(typeof zone!=='string'||zone.length>80)throw Error('zone');
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric'}).formatToParts(now);
 const fields=Object.fromEntries(parts.map(x=>[x.type,Number(x.value)]));
 const today=Date.parse(day(fields));
 const iso=i=>new Date(today+i*86400000).toISOString().slice(0,10);
 const window={start:iso(-6),end:iso(1)};
 const days=Array.from({length:7},(_,i)=>({date:iso(i-6),sessions:[],vitals:{},conflicts:[]}));
 const failed=[],sleepIssues=new Set();
 const issue=e=>sleepIssues.add(['scope','interval','date','summary','number','duration','shape','page','cursor','partial','http_400','http_401','http_403','http_429'].includes(e?.message)?e.message:'request');
 await Promise.all(streams.slice(0,6).map(async(stream,i)=>{
  const [key,field,label]=i?daily[i-1]:['sleep',null,'sleep'];
  try{
   if(!scopes.includes('https://www.googleapis.com/auth/googlehealth.'+stream[2]+'.readonly'))throw Error('scope');
   let rows;
   if(i)rows=await read(stream,window,token,request);
   else{
    // Keep sleep responses small. Preserve other complete windows on partial failure.
    const chunks=await Promise.allSettled([-6,-3,0].map(n=>read(stream,{start:iso(n),end:iso(Math.min(n+3,1))},token,request,'reconcile')));
    rows=[];
    for(const r of chunks){
     if(r.status==='fulfilled')rows.push(...r.value);
     else issue(r.reason);
    }
   }
   const mapped=i===0?[]:rows.map(row=>{
    const point=row[key],value=number(point[field]);
    if((label!=='temp'&&value<0)||(label==='oxygen'&&value>100))throw Error('range');
    return {date:day(point.date),value};
   });
   if(!i){
    for(const row of rows){
     try{mapped.push(session(row.sleep))}catch(e){issue(e)}
    }
    if(sleepIssues.size&&!mapped.length)failed.push('sleep');
    // Diagnostic only. Do not merge a raw session into the canonical result.
    if(mapped.length&&!sleepIssues.has('http_429')){
     try{
      const raw=await read(stream,window,token,request);
      for(const m of mapped){
       const matches=raw.filter(r=>r?.sleep?.interval?.startTime===m.start&&r.sleep.interval.endTime===m.end);
       if(matches.length!==1)continue;
       try{
        const prior=session(matches[0].sleep);
        if(prior.date===m.date)m.listMinutes=prior.asleep;
       }catch{/* No comparison for an invalid record. */}
      }
     }catch{/* Raw lookup is optional. Keep the reconciled result. */}
    }
   }
   for(const d of days){
    const items=mapped.filter(m=>m.date===d.date);
    if(!i){
     const unique=new Map(items.map(m=>[JSON.stringify(m),m]));
     const sorted=[...unique.values()].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
     if(sorted.some((m,j)=>j&&Date.parse(m.start)<Date.parse(sorted[j-1].end)))d.conflicts.push('sleep');
     else d.sessions=sorted;
    }else if(new Set(items.map(m=>m.value)).size>1)d.conflicts.push(label);
    else if(items.length)d.vitals[label]=items[0].value;
   }
  }catch(e){if(!i)issue(e);failed.push(label)}
 }));
 return {days,failed,zone,sleepIssues:[...sleepIssues]};
}
