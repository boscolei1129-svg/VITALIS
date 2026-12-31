import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sleepWeek} from '../supabase/functions/vitalis-google-health/week.mjs';
const grants=['sleep','health_metrics_and_measurements'].map(s=>'https://www.googleapis.com/auth/googlehealth.'+s+'.readonly');
const date={year:2026,month:12,day:31};
const sleep={interval:{civilEndTime:{date},startTime:'2026-12-30T15:00:00Z',endTime:'2026-12-30T23:00:00Z'},metadata:{mainSleep:true},summary:{minutesAsleep:'420',stagesSummary:[{type:'REM',minutes:'82'}]}};
const point={sleep,name:'private',dataSource:'hidden'};
const run=(fn,scopes=grants)=>sleepWeek('token',scopes,'Asia/Shanghai',new Date('2026-12-30T19:00Z'),async(u,o)=>{
 const v=fn(u.pathname.split('/').at(-2),u.searchParams,o);
 return v instanceof Response?v:Response.json(v);
});
test('seven civil dates cross UTC, pages deduplicate, private fields excluded',async()=>{
 let requests=0;
 const w=await run((s,p,o)=>{
  requests++;
  assert.match(p.get('filter'),/2026-12-25.*2027-01-01/);
  assert.equal(o.cache,'no-store');
  if(s==='sleep')return {dataPoints:[point],nextPageToken:p.has('pageToken')?'':'page'};
  if(s==='daily-resting-heart-rate')return {dataPoints:[{dailyRestingHeartRate:{date,beatsPerMinute:'55'}}]};
  return {};
 });
 assert.equal(requests,7);assert.deepEqual(w.failed,[]);assert.equal(w.days.length,7);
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
