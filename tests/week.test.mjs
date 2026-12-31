import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sleepWeek} from '../supabase/functions/vitalis-google-health/week.mjs';
const grants=['sleep','health_metrics_and_measurements'].map(s=>'https://www.googleapis.com/auth/googlehealth.'+s+'.readonly');
const date={year:2026,month:12,day:31};
const sleep={interval:{civilEndTime:{date},startTime:'2026-12-30T15:00:00Z',endTime:'2026-12-30T23:00:00Z'},metadata:{mainSleep:true},summary:{minutesAsleep:'420',stagesSummary:[{type:'REM',minutes:'82'}]}};
const point={sleep,name:'private',dataSource:'hidden'};
const run=(fn,scopes=grants)=>sleepWeek('token',scopes,'Asia/Shanghai',new Date('2026-12-30T19:00Z'),async(u,o)=>{
 const v=fn(u.pathname.split('/').at(-2),u.searchParams,o,u.pathname.endsWith(':reconcile'));
 return v instanceof Response?v:Response.json(v);
});
test('seven civil dates cross UTC, pages deduplicate, private fields excluded',async()=>{
 let requests=0;
 const w=await run((s,p,o)=>{
  requests++;
  if(s!=='sleep')assert.match(p.get('filter'),/2026-12-25.*2027-01-01/);
  assert.equal(o.cache,'no-store');
  if(s==='sleep')return {dataPoints:[point],nextPageToken:p.has('pageToken')?'':'page'};
  if(s==='daily-resting-heart-rate')return {dataPoints:[{dailyRestingHeartRate:{date,beatsPerMinute:'55'}}]};
  return {};
 });
 assert.equal(requests,13);assert.deepEqual(w.failed,[]);assert.equal(w.days.length,7);
 const d=w.days.at(-1);assert.equal(d.sessions.length,1);assert.equal(d.sessions[0].stages.REM,82);
 assert.deepEqual(d.vitals,{rest:55});assert.doesNotMatch(JSON.stringify(w),/private|hidden|token/);
});
test('repeated cursor or provider denial discards incomplete streams',async()=>{
 const w=await run(s=>s==='sleep'?{dataPoints:[point],nextPageToken:'same'}:new Response('',{status:403}));
 assert.equal(w.failed.length,6);assert.equal(w.days.at(-1).sessions.length,0);
});
test('overlap and conflicting vitals stay missing, no access without scopes',async()=>{
 const w=await run(s=>s==='sleep'?{dataPoints:[point,{sleep:{...sleep,summary:{minutesAsleep:'410'}}}]}:s==='daily-oxygen-saturation'?{dataPoints:[95,98].map(averagePercentage=>({dailyOxygenSaturation:{date,averagePercentage}}))}:{});
 const d=w.days.at(-1);assert.deepEqual(d.conflicts.sort(),['oxygen','sleep']);assert.deepEqual(d.vitals,{});assert.equal(d.sessions.length,0);
 let count=0;assert.equal((await run(()=>{count++},[])).failed.length,6);assert.equal(count,0);
});
test('invalid summary cannot inflate sleep or suppress independent HRV',async()=>{
 const w=await run(s=>s==='sleep'?{dataPoints:[{sleep:{...sleep,summary:{minutesAsleep:'999'}}}]}:s==='daily-heart-rate-variability'?{dataPoints:[{dailyHeartRateVariability:{date,averageHeartRateVariabilityMilliseconds:48.5}}]}:{});
 assert.deepEqual(w.failed,['sleep']);assert.equal(w.days.at(-1).vitals.hrv,48.5);
});
test('wake offset crosses midnight without civil date and a malformed nap is isolated',async()=>{
 const interval={startTime:'2026-12-30T09:00:00Z',endTime:'2026-12-30T17:00:00Z',endUtcOffset:'28800s'};
 const w=await run(s=>s==='sleep'?{dataPoints:[{sleep:{interval,summary:{minutesAsleep:'420'}}},{sleep:{interval}}]}:{});
 assert.deepEqual(w.failed,[]);assert.deepEqual(w.sleepIssues,['summary']);
 assert.equal(w.days[6].sessions[0].asleep,420);
});
test('negative source offset and missing stage value preserve verified minutes',async()=>{
 const interval={startTime:'2026-12-30T19:00:00Z',endTime:'2026-12-31T03:00:00Z',endUtcOffset:'-14400s'};
 const w=await run(s=>s==='sleep'?{dataPoints:[{sleep:{interval,summary:{minutesAsleep:'419',stagesSummary:[{type:'REM'}]}}}]}:{});
 assert.equal(w.days[5].sessions[0].asleep,419);
 assert.deepEqual(w.days[5].sessions[0].stages,{});
});
test('partial window is flagged while complete windows retain stage totals',async()=>{
 const windows=[];
 const w=await run((s,p)=>{
  if(s!=='sleep')return {};
  const filter=p.get('filter');windows.push(filter);
  if(filter.includes('2026-12-25'))return new Response('',{status:429});
  if(!filter.includes('2027-01-01'))return {};
  return {dataPoints:[{sleep:{...sleep,summary:{stagesSummary:['LIGHT','DEEP','REM'].map(type=>({type,minutes:'120'}))}}}]};
 });
 assert.equal(windows.length,3);assert.deepEqual(w.sleepIssues,['http_429']);
 assert.equal(w.days[6].sessions[0].asleep,360);
});
test('timeline sorts segments on absolute time, preserves gaps and separates brief awakenings',async()=>{
 const a={startTime:'2026-12-30T15:00:00Z',endTime:'2026-12-30T15:30:00Z',type:'LIGHT',privateField:'hidden'};
 const b={startTime:'2026-12-30T17:00:00+01:00',endTime:'2026-12-30T16:30:00Z',type:'REM'};
 const w=await run(s=>s==='sleep'?{dataPoints:[{sleep:{...sleep,stages:[b,a],shortAwakenings:[{...a,endTime:'2026-12-30T15:01:00Z'}]}}]}:{});
 const night=w.days[6].sessions[0];
 assert.deepEqual(night.segments,[[0,1800000,'LIGHT'],[3600000,5400000,'REM']]);
 assert.deepEqual(night.brief,[[0,60000,'BRIEF']]);
 assert.equal(night.asleep,420);assert.ok(!JSON.stringify(w).includes('hidden'));
});
test('malformed, overlapping, unknown and out-of-window segments never discard the session total',async()=>{
 const a={startTime:'2026-12-30T15:00:00Z',endTime:'2026-12-30T15:30:00Z',type:'LIGHT'};
 for(const stages of [[a,a],[{...a,type:'UNKNOWN'}],[{...a,endTime:'invalid'}],[{...a,startTime:'2026-12-30T14:59:59Z'}]]){
  const w=await run(s=>s==='sleep'?{dataPoints:[{sleep:{...sleep,stages}}]}:{});
  const n=w.days[6].sessions[0];assert.equal(n.asleep,420);assert.equal(n.segments,null);
 }
});
test('one-minute discrepancy preserves reconciled summary in either direction',async()=>{
 for(const diff of [-1,1]){
  const w=await run((s,p,o,reconciled)=>s==='sleep'?{dataPoints:[{sleep:{...sleep,summary:{minutesAsleep:String(reconciled?420:420+diff),stagesSummary:['REM','DEEP','LIGHT'].map((type,i)=>({type,minutes:i===0?'139':'140'}))}}}]}:{});
  const n=w.days[6].sessions[0];
  assert.equal(n.asleep,420);assert.equal(n.minuteSource,'summary');assert.equal(n.listMinutes,420+diff);
 }
});
test('ambiguous or failed raw lookups cannot invalidate or replace reconciled totals',async()=>{
 for(const raw of [{dataPoints:[point,point]},new Response('',{status:500})]){
  const w=await run((s,p,o,reconciled)=>s!=='sleep'?{}:reconciled?{dataPoints:[point]}:raw);
  const n=w.days[6].sessions[0];assert.equal(n.asleep,420);assert.equal(n.listMinutes,undefined);
 }
});
