import {test} from 'node:test';
import assert from 'node:assert/strict';
import {series,compareMinutes} from '../src/weekly-stats.ts';
test('seven date median omits gaps and keeps genuine zero, even samples and flat series',()=>{
 const empty=Array(7).fill(undefined);
 assert.equal(series(empty).median,null);
 assert.equal(series(Array(7).fill(1)).heights[0],50);
 assert.deepEqual(series([0,undefined,4,8,2,undefined,undefined]),{count:4,median:3,heights:[10,null,50,90,30,null,null]});
 assert.equal(series([1,NaN,Infinity,3,2,undefined,undefined]).median,2);
 assert.throws(()=>series([3]));
});
test('session comparison uses exact minutes and rejects missing or invalid inputs',()=>{
 for(const [h,m,out] of [['07','11',0],['7','10',1],['7','12',-1],['','0',null],['24','01',null],['2','60',null],['-1','0',null]])assert.equal(compareMinutes(431,h,m),out);
});
import {timedSleep} from '../src/weekly-stats.ts';
test('stage time sums exact intervals before rounding once, omits awake and restless',()=>{
 assert.deepEqual(timedSleep(180000,[[0,45000,'LIGHT'],[45000,105000,'DEEP'],[105000,150000,'REM'],[150000,180000,'AWAKE']]),{minutes:2,seconds:30,nearest:3});
 assert.deepEqual(timedSleep(180000,[[0,149999,'ASLEEP'],[149999,180000,'RESTLESS']]),{minutes:2,seconds:29.999,nearest:2});
});
test('incomplete, mixed, unknown or overlapping primary stages never explain a mismatch',()=>{
 for(const s of [null,[],[[1,100,'LIGHT']],[[0,99,'LIGHT']],[[0,70,'REM'],[60,100,'DEEP']],[[0,100,'OTHER']],[[0,50,'LIGHT'],[50,100,'ASLEEP']]])assert.equal(timedSleep(100,s),null);
});
