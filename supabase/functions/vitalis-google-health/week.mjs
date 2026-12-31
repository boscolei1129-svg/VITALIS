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
function session(s){
 const {startTime:start,endTime:end,civilEndTime}=s.interval;
 const duration=(Date.parse(end)-Date.parse(start))/60000;
 if(![start,end].every(x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT.*Z$/.test(x))||!(duration>0&&duration<=1440))throw Error('interval');
 const asleep=minutes(s.summary?.minutesAsleep);
 if(asleep>Math.ceil(duration))throw Error('summary');
 const stages={};
 for(const x of s.summary.stagesSummary??[]){
  if(!['LIGHT','DEEP','REM','AWAKE','ASLEEP','RESTLESS'].includes(x.type))continue;
  if(Object.hasOwn(stages,x.type))throw Error('duplicate stage');
  stages[x.type]=minutes(x.minutes);
 }
 return {date:day(civilEndTime.date),start,end,asleep,stages,nap:s.metadata?.nap===true,main:s.metadata?.mainSleep===true};
}
async function read(stream,window,token,request){
 const rows=[],seen=new Set();
 let next='';
 for(let page=0;page<3;page++){
  const r=await request(queryURL(stream,window,next),{headers:{Authorization:'Bearer '+token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6500)});
  if(!r.ok){await r.body?.cancel();throw Error('provider')}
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
 const failed=[];
 await Promise.all(streams.slice(0,6).map(async(stream,i)=>{
  const [key,field,label]=i?daily[i-1]:['sleep',null,'sleep'];
  try{
   if(!scopes.includes('https://www.googleapis.com/auth/googlehealth.'+stream[2]+'.readonly'))throw Error('scope');
   const rows=await read(stream,window,token,request);
   const mapped=rows.map(row=>{
    if(!i)return session(row.sleep);
    const point=row[key],value=number(point[field]);
    if((label!=='temp'&&value<0)||(label==='oxygen'&&value>100))throw Error('range');
    return {date:day(point.date),value};
   });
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
  }catch{failed.push(label)}
 }));
 return {days,failed,zone};
}
