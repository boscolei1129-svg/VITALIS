import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
test('15 minute typed blocks preserve all synthetic timestamps, nulls, flags and order',async()=>{
 const db=new PGlite();
 try{
  const result=await db.exec(readFileSync('scripts/block-benchmark.sql','utf8'));
  const row=result.find(x=>x.rows?.[0]?.source_rows)?.rows[0];
  assert.equal(row.source_rows,120000);
  assert.equal(row.blocks,288);
  assert.equal(row.restored_rows,row.source_rows);
  assert.equal(row.differences,0);
  assert.ok(row.total_bytes>row.index_bytes && row.index_bytes>0);
  assert.equal((await db.query("select to_regclass('bench_blocks') as t")).rows[0].t,null);
  console.log(row);
 }finally{await db.close()}
});
import {packSeries,unpackSeries} from '../scripts/typed-blocks.mjs';
const point=(atUs,valueScaled=0,quality=0)=>({atUs,valueScaled,quality});
test('exact boundaries, tied timestamps, missing readings, extremes and sparse intervals round-trip',()=>{
 const input=[point(0,null,32767),point(0,-2147483648),point(899999999,2147483647),point(900000000),point(1704067200000001,1,4)];
 const blocks=packSeries(input);
 assert.equal(blocks.length,3);
 assert.deepEqual(unpackSeries(JSON.parse(JSON.stringify(blocks))),input);
});
test('unsupported precision, fields, overfull blocks and structural damage are rejected',()=>{
 for(const rows of [[point(1.1)],[point(0,0.5)],[point(0,0,32768)],[{...point(0),extra:1}],[point(2),point(1)],Array(4097).fill(point(0))])
  assert.throws(()=>packSeries(rows));
 const [block]=packSeries([point(0),point(10)]);
 for(const patch of [{base:1},{flags:[0]},{offsets:[0,900000000]},{offsets:[10,0]},{readings:[0,undefined]}])assert.throws(()=>unpackSeries([{...block,...patch}]));
 assert.throws(()=>unpackSeries([block,block]));
});
test('irregular sample times and values survive SQL benchmark with zero differences',async()=>{
 const db=new PGlite();
 try{
  const query=readFileSync('scripts/block-benchmark.sql','utf8')
   .replace('(i%19)*31','((i::bigint*15485863)%1000003)')
   .replace('50+(i*7919%107)','(hashint4(i) & 255)');
  const results=await db.exec(query);
  const row=results.find(x=>x.rows?.[0]?.source_rows)?.rows[0];
  assert.equal(row.differences,0);assert.equal(row.restored_rows,120000);
  assert.equal(row.blocks,288);console.log('irregular',row);
 }finally{await db.close()}
});
