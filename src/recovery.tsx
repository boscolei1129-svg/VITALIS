import {useState} from 'react';
import {backend} from './backend';

const digest='acb295ac7e0d1dfa55a490c52b8f54e4f66fc707889eadcc878a279071fbe309';
const size=639154;
const context=new TextEncoder().encode('VITALIS M1 synthetic recovery v1');
async function verify(data:ArrayBuffer) {
 if(data.byteLength!==size)throw Error('size');
 const hash=await crypto.subtle.digest('SHA-256',data);
 if(Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')!==digest)throw Error('digest');
}
async function prepare(){
 if(!backend)throw Error('offline');
 const result=await backend.functions.invoke('vitalis-google-health',{body:{action:'synthetic_export'}});
 if(result.error||typeof result.data!=='string')throw Error('archive');
 const source=new TextEncoder().encode(result.data);
 await verify(source.buffer);
 const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context},key,source);
 return {backup:new Blob([iv,sealed]),key:new Blob([await crypto.subtle.exportKey('raw',key)])};
}
async function restore(backup:File,keyFile:File) {
 if(backup.size!==size+28||keyFile.size!==32)throw Error('file');
 const bytes=await backup.arrayBuffer();
 const key=await crypto.subtle.importKey('raw',await keyFile.arrayBuffer(),'AES-GCM',false,['decrypt']);
 await verify(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData:context},key,bytes.slice(12)));
}
function save(data:Blob,name:string){
 const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=name;
 document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export function Recovery(){
 const [pair,setPair]=useState<Awaited<ReturnType<typeof prepare>>|null>(null);
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [backup,setBackup]=useState<File>(),[key,setKey]=useState<File>();
 async function run(create:boolean){
  setBusy(true);setMessage('');
  try{
   if(create){setPair(null);setPair(await prepare());setMessage('Cloud copy verified. Save both files separately before signing out.')}
   else if(backup&&key){await restore(backup,key);setMessage('Verified all 10,000 synthetic records byte for byte on this device.')}
  }catch{setMessage(create?'Could not verify the hosted test archive. Check your connection and sign in again.':'Verification failed. Select the matching, unmodified backup and test key.')}
  finally{setBusy(false)}
 }
 return <section className="drill"><h2>Recovery drill</h2>
 <p>Use the synthetic cloud archive to test recovery. Your browser creates a new test key for each backup. No personal measurements are included.</p>
 {!pair?<button className="secondary" disabled={busy} onClick={()=>run(true)}>Prepare recovery files</button>:<>
 <button className="secondary" onClick={()=>save(pair.backup,'vitalis-test.backup')}>Save test backup</button>
 <button className="secondary" onClick={()=>save(pair.key,'vitalis-test.key')}>Save test key</button></>}
 <p>Keep the backup on a separate device or drive and the key in a separate secure location. Sign out, sign back in, then select the saved files below. Verification runs locally.</p>
 <label>Test backup<input type="file" disabled={busy} onChange={e=>{setBackup(e.target.files?.[0]);setMessage('')}}/></label>
 <label>Test key<input type="file" disabled={busy} onChange={e=>{setKey(e.target.files?.[0]);setMessage('')}}/></label>
 <button className="secondary" disabled={!backup||!key||busy} onClick={()=>run(false)}>Verify saved files</button>
 <p role="status">{busy?'Checking archive…':message}</p></section>
}
