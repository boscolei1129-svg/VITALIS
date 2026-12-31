// One series, source and revision per call. Times are UTC microseconds.
// Scaled integers only. Other types remain in their lossless source archive.
const span = 900_000_000;
const maxRows = 4096;
function integer(x,lo,hi){
 if(!Number.isSafeInteger(x)||x<lo||x>hi||Object.is(x,-0))throw Error('invalid integer');
 return x;
}
function validate(row){
 if(!row||Object.keys(row).sort().join(',')!=='atUs,quality,valueScaled')throw Error('unsupported field');
 integer(row.atUs,0,Number.MAX_SAFE_INTEGER);
 if(row.valueScaled!==null)integer(row.valueScaled,-2147483648,2147483647);
 integer(row.quality,0,32767);
}
export function packSeries(rows){
 if(!Array.isArray(rows))throw Error('invalid source');
 const blocks=[];
 let prior=-1,block;
 for(const row of rows){
  validate(row);
  if(row.atUs<prior)throw Error('out of order');
  prior=row.atUs;
  const base=prior-prior%span;
  if(!block||block.base!==base){
   block={base,offsets:[],readings:[],flags:[]};
   blocks.push(block);
  }
  if(block.offsets.length>=maxRows)throw Error('block full');
  block.offsets.push(prior-base);
  block.readings.push(row.valueScaled);
  block.flags.push(row.quality);
 }
 return blocks;
}
export function unpackSeries(blocks){
 if(!Array.isArray(blocks))throw Error('invalid blocks');
 const rows=[];
 let lastBase=-1;
 for(const block of blocks){
  if(!block||Object.keys(block).sort().join(',')!=='base,flags,offsets,readings')throw Error('invalid block');
  const {base,offsets,readings,flags}=block;
  integer(base,0,Number.MAX_SAFE_INTEGER);
  if(base%span!==0||base<=lastBase)throw Error('misaligned or repeated block');
  lastBase=base;
  if(![offsets,readings,flags].every(Array.isArray)||offsets.length!==readings.length||offsets.length!==flags.length)throw Error('array length');
  integer(offsets.length,1,maxRows);
  for(let i=0;i<offsets.length;i++){
   const delta=integer(offsets[i],0,span-1);
   if(i>0&&delta<offsets[i-1])throw Error('out of order');
   const row={atUs:base+delta,valueScaled:readings[i],quality:flags[i]};
   validate(row);rows.push(row);
  }
 }
 return rows;
}
