import type {Week} from './sleep-week';
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const aad=enc.encode('VITALIS / Google Health / week / v1');
const limit=4*1024*1024;
export type Copy={week:Week;id:string;time:string;previous:string|null};
async function hash(bytes:Uint8Array<ArrayBuffer>){
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export async function newKey(){
 const raw=crypto.getRandomValues(new Uint8Array(32));
 return enc.encode('VITALIS-WEEK-1 '+btoa(String.fromCharCode(...raw))+' '+await hash(raw));
}
export async function unlock(input:ArrayBuffer){
 const [header,base,checksum]=dec.decode(input).split(' ');
 if(header!=='VITALIS-WEEK-1'||!base)throw Error('key');
 const raw=Uint8Array.from(atob(base),s=>s.charCodeAt(0));
 try{
  if(raw.length!==32||await hash(raw)!==checksum)throw Error('key');
  return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
 }finally{raw.fill(0)}
}
export async function fingerprint(w:Week){
 if(!w?.zone||!Array.isArray(w.days)||w.days.length!==7||!Array.isArray(w.failed)||w.failed.length||w.sleepIssues?.length)throw Error('partial');
 let last=0;
 for(const d of w.days){
  const t=Date.parse(d.date+'T00:00:00Z');
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==d.date||(last&&t-last!==86400000)||!Array.isArray(d.sessions)||!d.vitals||!Array.isArray(d.conflicts)||d.conflicts.length)throw Error('invalid');
  last=t;
 }
 const bytes=enc.encode(JSON.stringify(w));
 if(bytes.length>limit-1024)throw Error('size');
 return hash(bytes);
}
export async function pack(week:Week,key:CryptoKey,previous:string|null){
 const copy:Copy={week,id:await fingerprint(week),time:new Date().toISOString(),previous};
 const body=enc.encode(JSON.stringify(copy));
 const compressed=await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},key,compressed);
 return {copy,file:new Blob([iv,cipher],{type:'application/octet-stream'})};
}
export async function unpack(file:Blob,key:CryptoKey):Promise<Copy>{
 if(file.size<29||file.size>limit+65536)throw Error('size');
 const b=await file.arrayBuffer();
 const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12),additionalData:aad},key,b.slice(12));
 const reader=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
 const bits:BlobPart[]=[];let size=0;
 for(;;){
  const {value,done}=await reader.read();if(done)break;
  size+=value.length;if(size>limit){await reader.cancel();throw Error('size')}
  bits.push(new Uint8Array(value));
 }
 const copy=JSON.parse(dec.decode(await new Blob(bits).arrayBuffer()));
 if(copy.id!==await fingerprint(copy.week)||new Date(copy.time).toISOString()!==copy.time)throw Error('integrity');
 return copy;
}
export async function persist(folder:FileSystemDirectoryHandle,file:Blob,key:CryptoKey,copy:Copy,stage:(value:string)=>void=()=>{}){
 stage('write');
 const entry=await folder.getFileHandle('vitalis-'+crypto.randomUUID()+'.vweek',{create:true});
 if((await entry.getFile()).size)throw Error('existing');
 const out=await entry.createWritable();
 try{await out.write(file);await out.close()}catch(e){await out.abort().catch(()=>{});throw e}
 stage('readback');
 const check=await unpack(await entry.getFile(),key);
 if(JSON.stringify(check)!==JSON.stringify(copy))throw Error('readback');
 return {check,entry};
}
