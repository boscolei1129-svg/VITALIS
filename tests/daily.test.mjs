import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mainNight,timing,shift,datesEndingAt,due,rating,changeText} from '../src/daily.ts';
const r={start:'2026-10-04T01:00:00+10:00',end:'2026-10-04T09:00:00+11:00',asleep:378,main:false,nap:false};
test('actual elapsed time and midpoint respect offset change and preserve reported minutes',()=>{
 assert.deepEqual(timing(r),{elapsed:420,efficiency:90,midpoint:'2026-10-03T18:30:00.000Z'});
 assert.equal(timing({...r,asleep:421}).efficiency,null);
 assert.equal(timing({...r,end:r.start}),null);
 assert.equal(timing({...r,asleep:0}).efficiency,0);
});
test('naps and ambiguous sessions never become a main sleep estimate',()=>{
 const m={...r,main:true};
 assert.equal(mainNight([r,m]),m);assert.equal(mainNight([m,m]),undefined);
 assert.equal(mainNight([{...m,nap:true}]),undefined);assert.equal(mainNight([r,r]),undefined);
});
test('clock changes wrap around midnight, omit gaps and need two consecutive pairs',()=>{
 assert.deepEqual(shift([1430,10,undefined,20,60]),{pairs:2,mean:30});
 assert.deepEqual(shift([20,undefined,30,31]),{pairs:1,mean:null});
 assert.deepEqual(shift([0,0,0]),{pairs:2,mean:0});
});
test('local week, voluntary check-in timing and postponement',()=>{
 const d=new Date(2027,0,1,8,1);
 assert.equal(datesEndingAt(d)[0],'2026-12-26');
 assert.equal(due(d,'08:00',0,false),true);
 assert.equal(due(d,'08:00',0,true),false);
 assert.equal(due(d,'08:00',d.getTime()+100,false),false);
 assert.equal(due(new Date(2027,0,1,12),'08:00',0,false),false);
});
test('missing and invalid responses stay unavailable, no proxy or computed readiness',()=>{
 for(const n of [0,6,2.5,undefined,null,'3'])assert.equal(rating({x:n},'x'),null);
 for(const n of [1,2,3,4,5])assert.equal(rating({x:n},'x'),n);
 assert.equal(changeText(undefined,56,'ms'),null);assert.equal(changeText(42,null,'ms'),null);
 assert.equal(changeText(41.5,43,'ms'),'1.5 ms below the earlier median');
});
