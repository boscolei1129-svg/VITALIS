import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newKey,unlock,pack,unpack,persist,fingerprint} from '../src/vault.ts';
import {mainNight,timing} from '../src/daily.ts';
import {updatedDates,series} from '../src/weekly-stats.ts';
const week={zone:'UTC',failed:[],days:Array.from({length:7},(_,i)=>({date:'2026-01-0'+(i+1),sessions:[],conflicts:[],vitals:{hrv:40+i}}))};
week.days[1].sessions=[{main:true,nap:false,asleep:402,start:'2026-01-01T23:00Z',end:'2026-01-02T06:30Z'}];
const calc=w=>[series(w.days.map(d=>d.vitals.hrv)),timing(mainNight(w.days[1].sessions))];
test('fresh key import restores identical records and computed values, wrong keys and damage fail',async()=>{
 const raw=await newKey(),key=await unlock(raw.buffer);
 const {file}=await pack(week,key,null);
 const restored=await unpack(file,await unlock(raw.buffer));
 assert.deepEqual(restored.week,week);assert.deepEqual(calc(restored.week),calc(week));
 await assert.rejects(unpack(file,await unlock((await newKey()).buffer)));
 await assert.rejects(unpack(file.slice(0,-1),key));
 const bad=new Uint8Array(await file.arrayBuffer());bad[17]^=1;
 await assert.rejects(unpack(new Blob([bad]),key));
 raw[24]^=1;await assert.rejects(unlock(raw.buffer));
});
test('revisions preserve prior file, failure and partial streams never replace it',async()=>{
 const key=await unlock((await newKey()).buffer);
 const a=await pack(week,key,null),next=structuredClone(week);
 next.days[1].sessions[0].asleep++;
 const b=await pack(next,key,a.copy.id);
 assert.deepEqual(updatedDates(a.copy.week.days,b.copy.week.days),['2026-01-02']);
 assert.equal(b.copy.previous,a.copy.id);assert.notEqual(b.copy.id,a.copy.id);
 assert.equal(await fingerprint((await unpack(a.file,key)).week),a.copy.id);
 for(const data of [{failed:['sleep']},{sleepIssues:['summary']},{days:week.days.slice(1)}])await assert.rejects(pack({...week,...data},key,null));
 const files=new Map();
 const folder={getFileHandle:async name=>({getFile:async()=>files.get(name)||new Blob(),createWritable:async()=>({write:async blob=>files.set(name,blob),close:async()=>{}})})};
 for(const x of [a,b])assert.deepEqual((await persist(folder,x.file,key,x.copy)).check,x.copy);
 assert.equal(files.size,2);
 await assert.rejects(persist({getFileHandle:async()=>{throw Error('offline')}},b.file,key,b.copy));
 await assert.rejects(persist(folder,b.file,key,a.copy));
 assert.deepEqual((await unpack([...files.values()][0],key)).week,week);
});

test('disk full aborts the stream without claiming a verified copy',async()=>{
 const key=await unlock((await newKey()).buffer),a=await pack(week,key,null);
 let aborted=false;
 const folder={getFileHandle:async()=>({getFile:async()=>new Blob(),createWritable:async()=>({
  write:async()=>{throw Error('disk full')},abort:async()=>{aborted=true}
 })})};
 await assert.rejects(persist(folder,a.file,key,a.copy),/disk full/);
 assert.equal(aborted,true);
});
