import {test} from 'node:test';
import assert from 'node:assert/strict';
import {capacity} from '../scripts/capacity.mjs';
import {recoveryDrill} from '../scripts/recovery-drill.mjs';
const sample=[1,2,3].map(n=>({sample_day:'2026-01-0'+n,total_chunks:9,complete_chunks:9,partial_chunks:0,pending_chunks:0,records:40000,response_bytes:24000000}));
test('capacity includes existing usage, separates raw and typed, and flags peak-day risk',()=>{
 const plan=capacity(sample,13000000);
 assert.deepEqual(plan.forecast.map(x=>x.status),['below_warning','below_warning','below_warning','warning','halt','halt']);
 assert.equal(plan.forecast.at(-1).raw,2160000000);
 assert.equal(plan.forecast.at(-1).typed,554400000);
 assert.equal(capacity(sample,350000000).forecast[0].status,'halt');
 assert.equal(capacity(sample,315000000-40000*154*7).forecast[0].status,'archive_due');
});
test('missing, duplicate, partial, unsafe and zero samples suppress forecasts',()=>{
 for(const patch of [{sample_day:'2026-01-02'},{sample_day:'2026-01-05'},{partial_chunks:1},{complete_chunks:8},{response_bytes:null},{records:0},{records:Number.MAX_SAFE_INTEGER}])
   assert.throws(()=>capacity([{...sample[0],...patch},...sample.slice(1)],13000000));
 assert.throws(()=>capacity(sample.slice(1),13000000));
});
test('separate process independently restores an encrypted copy after original removal',()=>{
 const result=recoveryDrill();
 assert.equal(result.verified,true);assert.equal(result.hostedFormat,true);assert.equal(result.negativeChecks,5);
});
