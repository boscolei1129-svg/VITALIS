import {Buffer} from "node:buffer";
import {createCipheriv,createDecipheriv,createHash,randomBytes,hkdfSync,timingSafeEqual} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
const scope='https://www.googleapis.com/auth/googlehealth.';
export const streams=[
 ['sleep','interval.civil_end_time','sleep',25],
 ['daily-heart-rate-variability','date','health_metrics_and_measurements',1000],
 ['daily-resting-heart-rate','date','health_metrics_and_measurements',1000],
 ['daily-oxygen-saturation','date','health_metrics_and_measurements',1000],
 ['daily-respiratory-rate','date','health_metrics_and_measurements',1000],
 ['daily-sleep-temperature-derivations','date','health_metrics_and_measurements',1000],
 ['heart-rate-variability','sample_time.physical_time','health_metrics_and_measurements',1000],
 ['heart-rate','sample_time.physical_time','health_metrics_and_measurements',1000],
 ['steps','interval.start_time','activity_and_fitness',1000],
 ['exercise','interval.civil_start_time','activity_and_fitness',25]
];
export const windowFor=(now=new Date())=>{const end=new Date(now);end.setUTCHours(0,0,0,0);const start=new Date(end.getTime()-3*86400000);return {start:start.toISOString(),end:end.toISOString(),days:3}};
export function queryURL(stream,window,pageToken='',mode='list'){
 const [type,field,,limit]=stream;
 const time=x=>field==='date'||field.includes('civil')?x.slice(0,10):x;
 const name=type.replaceAll('-','_')+'.'+field;
 const u=new URL('https://health.googleapis.com/v4/users/me/dataTypes/'+type+'/dataPoints'+(mode==='reconcile'?':reconcile':''));
 u.searchParams.set('filter',name+' >= "'+time(window.start)+'" AND '+name+' < "'+time(window.end)+'"');
 u.searchParams.set('pageSize',String(limit));if(pageToken)u.searchParams.set('pageToken',pageToken);return u;
}
export async function boundedJSON(response,max=2*1024*1024){
 const reader=response.body?.getReader();if(!reader)throw Error('missing response');let n=0;let chunks=[];
 try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>max){await reader.cancel();throw Error('body limit')}chunks.push(value)}}finally{reader.releaseLock()}
 const raw=Buffer.concat(chunks);return {data:JSON.parse(raw.toString('utf8')),bytes:n};
}
export async function sampleStream(stream,window,token,scopes,mode='list',request=fetch){
 let count=0,bytes=0,pages=0,next='';const seen=new Set(),type=stream[0];
 if(!scopes.includes(scope+stream[2]+'.readonly'))return {type,count,bytes,pages,state:'scope_missing',mode};
 try{for(let i=0;i<3;i++){
  const response=await request(queryURL(stream,window,next,mode),{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(7000),redirect:'error'});
  if(!response.ok){try{await response.body?.cancel()}catch{}return {type,count,bytes,pages,state:'http_'+response.status,mode}}
  const {data,bytes:payloadBytes}=await boundedJSON(response);
  // Google omits dataPoints for a successful empty list. Never interpret an unexpected response as empty.
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!['dataPoints','nextPageToken'].includes(k))||(data.dataPoints!==undefined&&!Array.isArray(data.dataPoints))||(data.nextPageToken!==undefined&&typeof data.nextPageToken!=='string'))throw Error('schema');
  const rows=data.dataPoints??[];if(rows.length>stream[3])throw Error('page cap');
  count+=rows.length;bytes+=payloadBytes;pages++;next=data.nextPageToken??'';
  if(!next)return {type,count,bytes,pages,state:'complete',mode};
  if(next.length>8192||seen.has(next))return {type,count,bytes,pages,state:'cursor_invalid',mode};seen.add(next);
 }return {type,count,bytes,pages,state:'page_limit',mode}}catch{return {type,count,bytes,pages,state:'probe_error',mode}}
}
export async function storageSample(token,scopes,now=new Date(),request=fetch){
 const window=windowFor(now);let results=[];
 // Small batches limit instantaneous memory, API rate and execution time. No raw payload or token returned.
 for(let i=0;i<streams.length;i+=3)results.push(...await Promise.all(streams.slice(i,i+3).map(s=>sampleStream(s,window,token,scopes,'list',request))));
 // Sample one reconciled stream separately to avoid conflating raw counts with deduplicated counts.
 const reconcile=await sampleStream(streams.find(s=>s[0]==='steps'),window,token,scopes,'reconcile',request);
 const allComplete=results.every(x=>x.state==='complete');
 const count=results.reduce((n,x)=>n+x.count,0),bytes=results.reduce((n,x)=>n+x.bytes,0);
 return {window,results,reconcile,complete:allComplete,counts:count,uncompressed_response_bytes:bytes,estimated_90_day_typed_bytes:allComplete?Math.ceil(count/3*90*154):null,estimated_90_day_raw_response_bytes:allComplete?Math.ceil(bytes/3*90):null,ingestion_enabled:false};
}
const sha=b=>createHash('sha256').update(b).digest('hex');
// Synthetic test only: separate HKDF purpose, explicitly not a production archive key.
const archiveKey=root=>Buffer.from(hkdfSync('sha256',Buffer.from(root,'base64'),'vitalis-M1-probe','synthetic-archive-only',32));
const source=()=>Buffer.from(Array.from({length:10000},(_,i)=>JSON.stringify({synthetic:true,sequence:i,value:(i*17)%113,time:1700000000+i*60})).join('\n')+'\n');
export function makeArchive(root){
 const input=source(),manifest={format:'vitalis-M1-synthetic-archive-v1',bytes:input.length,sha256:sha(input)},nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',archiveKey(root),nonce);
 cipher.setAAD(Buffer.from(JSON.stringify(manifest)));
 const data=Buffer.concat([cipher.update(gzipSync(input)),cipher.final()]);
 return Buffer.from(JSON.stringify({manifest,nonce:nonce.toString('base64'),ciphertext:data.toString('base64'),tag:cipher.getAuthTag().toString('base64')}));
}
function verifiedSource(input,root){
 if(input.length>1024*1024)throw Error('archive cap');
 const {manifest,nonce,ciphertext,tag}=JSON.parse(Buffer.from(input).toString('utf8'));
 if(manifest.format!=='vitalis-M1-synthetic-archive-v1'||!Number.isSafeInteger(manifest.bytes)||manifest.bytes<1||manifest.bytes>1024*1024||!/^[0-9a-f]{64}$/.test(manifest.sha256))throw Error('manifest');
 const d=createDecipheriv('aes-256-gcm',archiveKey(root),Buffer.from(nonce,'base64'));d.setAAD(Buffer.from(JSON.stringify(manifest)));d.setAuthTag(Buffer.from(tag,'base64'));
 const raw=gunzipSync(Buffer.concat([d.update(Buffer.from(ciphertext,'base64')),d.final()]),{maxOutputLength:manifest.bytes});
 const expected=source();if(raw.length!==manifest.bytes||sha(raw)!==manifest.sha256||raw.length!==expected.length||!timingSafeEqual(raw,expected))throw Error('not exact');
 return raw;
}
export function exportSynthetic(input,root){return verifiedSource(input,root).toString("utf8")}
export function restoreArchive(input,root){
 const raw=verifiedSource(input,root);
 return {verified:true,source_bytes:raw.length,archive_bytes:input.length,record_count:10000};
}

// Scheduled M1 diagnostics: one completed UTC day (civil dates for sleep).
// Keep only categorical outcome, never counts, values, payloads or page tokens.
export async function reconciliationProbe(token,scopes,now=new Date(),request=fetch){
 const end=new Date(now);end.setUTCHours(0,0,0,0);const start=new Date(end.getTime()-86400000);
 const window={start:start.toISOString(),end:end.toISOString(),days:1};
 const outcome=r=>r.state==='complete'?(r.count?'complete_data':'complete_empty'):r.state==='scope_missing'?'scope_missing':['page_limit','cursor_invalid'].includes(r.state)?'incomplete':'request_failed';
 const [sleep,steps]=await Promise.all(['sleep','steps'].map(t=>sampleStream(streams.find(s=>s[0]===t),window,token,scopes,'reconcile',request)));
 const sleepState=outcome(sleep),stepsState=outcome(steps);
 const state=[sleepState,stepsState].every(s=>s.startsWith('complete_'))?'complete':'partial';
 return {sleepState,stepsState,state};
}

// One complete day, with high-volume physical streams partitioned into nonoverlapping
// 3-hour heart-rate windows and 12-hour windows for other high-volume streams. All summaries are typed; page limit in any partition is incomplete.
export async function storageSizingDay(token,scopes,day,request=fetch){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('invalid day');
 const start=new Date(day+'T00:00:00Z'),mid=new Date(start.getTime()+43200000),end=new Date(start.getTime()+86400000);
 const grouped=[];
 for(const stream of streams){
  const high=stream[1].includes('physical_time')||stream[1]==='interval.start_time';
  const boundaries=stream[0]==='heart-rate'?Array.from({length:9},(_,i)=>new Date(start.getTime()+i*10800000)):high?[start,mid,end]:[start,end];
  grouped.push(boundaries.slice(0,-1).map((x,i)=>({stream,window:{start:x.toISOString(),end:boundaries[i+1].toISOString()}})));
 }
 const tasks=grouped.flat(),results=[];
 for(let i=0;i<tasks.length;i+=4)results.push(...await Promise.all(tasks.slice(i,i+4).map(t=>sampleStream(t.stream,t.window,token,scopes,'list',request))));
 return streams.map(s=>{
  const parts=results.filter(x=>x.type===s[0]);
  const failure=parts.find(x=>x.state!=='complete');
  return {stream:s[0],records:parts.reduce((n,x)=>n+x.count,0),response_bytes:parts.reduce((n,x)=>n+x.bytes,0),pages:parts.reduce((n,x)=>n+x.pages,0),state:failure?(failure.state.startsWith('http_')?'http_error':failure.state):'complete'};
 });
}

// Paused between jobs by the database. HR is restricted to six 30-minute
// windows per 3-hour task; non-HR data gets its own independent task.
export async function storageSizingChunk(token,scopes,day,segment,request=fetch){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day||!Number.isInteger(segment)||segment< -1||segment>7)throw Error('invalid chunk');
 const start=new Date(day+'T00:00:00Z').getTime(),tasks=[],chosen=segment===-1?streams.filter(s=>s[0]!=='heart-rate'):streams.filter(s=>s[0]==='heart-rate');
 for(const stream of chosen){
  const physical=stream[1].includes('physical_time')||stream[1]==='interval.start_time';
  const offsets=segment>=0?Array.from({length:7},(_,i)=>segment*10800000+i*1800000):physical?[0,43200000,86400000]:[0,86400000];
  for(let i=0;i<offsets.length-1;i++)tasks.push({stream,window:{start:new Date(start+offsets[i]).toISOString(),end:new Date(start+offsets[i+1]).toISOString()}});
 }
 const results=[];
 // Two concurrent requests, every query bounded. Do not retry a throttled query inside the worker.
 for(let i=0;i<tasks.length;i+=2)results.push(...await Promise.all(tasks.slice(i,i+2).map(t=>sampleStream(t.stream,t.window,token,scopes,'list',request))));
 return chosen.map(s=>{
  const parts=results.filter(x=>x.type===s[0]),failure=parts.find(x=>x.state!=='complete');
  return {stream:s[0],records:parts.reduce((n,x)=>n+x.count,0),response_bytes:parts.reduce((n,x)=>n+x.bytes,0),state:failure?(failure.state.startsWith('http_')?'http_error':failure.state):'complete'};
 });
}
