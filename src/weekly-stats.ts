export function series(values:(number|undefined)[]){
 if(values.length!==7)throw Error('expected seven dates');
 const sorted=values.filter((x):x is number=>x!==undefined&&Number.isFinite(x)).sort((a,b)=>a-b);
 const count=sorted.length;
 const middle=Math.floor(count/2);
 const median=count===0?null:count%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
 const lo=sorted[0],hi=sorted[count-1];
 const heights=values.map(v=>v===undefined||!Number.isFinite(v)?null:hi===lo?50:10+80*(v-lo)/(hi-lo));
 return {median,count,heights};
}
export function compareMinutes(reference:number,hours:string,minutes:string){
 if(!/^\d{1,2}$/.test(hours)||!/^\d{1,2}$/.test(minutes)||Number(minutes)>59)return null;
 const total=Number(hours)*60+Number(minutes);
 return total>1440?null:reference-total;
}

// Local display diagnostic only. Require contiguous coverage and one staging model.
// Brief-awakening overlays are not additional primary stage intervals.
export function timedSleep(span:number,segments?:[number,number,string][]|null){
 if(!segments?.length||!Number.isSafeInteger(span)||span<=0||span>86400000)return null;
 let cursor=0,elapsed=0,classic=false,staged=false;
 for(const [a,b,t] of segments){
  if(a!==cursor||!Number.isSafeInteger(b)||b<=a||b>span)return null;
  cursor=b;
  if(t==='AWAKE')continue;
  if(t==='ASLEEP'||t==='RESTLESS')classic=true;
  else if(['REM','DEEP','LIGHT'].includes(t))staged=true;
  else return null;
  if(t!=='RESTLESS')elapsed+=b-a;
 }
 if(cursor!==span||(classic&&staged))return null;
 return {minutes:Math.floor(elapsed/60000),seconds:(elapsed%60000)/1000,nearest:Math.round(elapsed/60000)};
}
