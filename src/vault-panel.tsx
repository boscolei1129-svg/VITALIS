import {useEffect,useRef,useState} from 'react';
import {backend} from './backend';
import {mainNight} from './daily';
import {updatedDates} from './weekly-stats';
import {newKey,unlock,pack,unpack,persist,type Copy} from './vault';
const picker=(window as Window & {showDirectoryPicker?:(options:{mode:string})=>Promise<FileSystemDirectoryHandle>}).showDirectoryPicker;
function download(blob:Blob,name:string){
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export function VaultPanel({visible}:{visible:boolean}){
 const [key,setKey]=useState<CryptoKey|null>(null),[last,setLast]=useState<Copy|null>(null);
 const [folder,choose]=useState<FileSystemDirectoryHandle|null>(null),[busy,wait]=useState(false);
 const [message,say]=useState(''),[changes,report]=useState<string[]>([]);
 const verified=useRef<FileSystemFileHandle|null>(null);
 const alive=useRef(true),working=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 async function run(action:()=>Promise<void>){
  if(working.current)return;
  working.current=true;wait(true);say('Working…');
  try{await action()}catch{
   choose(null);say('Could not verify this step. Automatic copies paused. Check the files, connection and available space. Keep your previous copies.');
  }finally{working.current=false;wait(false)}
 }
 function reset(){verified.current=null;setKey(null);setLast(null);choose(null);report([]);say('')}
 async function sync(dest:FileSystemDirectoryHandle|null){
  if(!backend||!key)throw Error();
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const {data,error}=await backend.functions.invoke('vitalis-google-health',{body:{action:'sleep_week',zone}});
  if(!alive.current)return;
  if(error||!data||data.zone!==zone){reset();throw Error()}
  if(data.failed?.length||data.sleepIssues?.length||data.days?.some((d:{conflicts:string[]})=>d.conflicts.length)){
   choose(null);say('Incomplete or conflicting read. No new copy made. Automatic copies paused. Retry after checking Sleep.');return;
  }
  const {file,copy}=await pack(data,key,last?.id??null);
  if(!alive.current)return;
  const changed=last&&last.week.zone===zone?updatedDates(last.week.days,copy.week.days):[];
  if(dest){
   if(folder){
    if(!verified.current||!last)throw Error();
    const previous=await unpack(await verified.current.getFile(),key);
    if(!alive.current)return;
    if(JSON.stringify(previous)!==JSON.stringify(last))throw Error();
   }
   if(folder&&copy.id===last?.id){
    say('No changes · '+new Date().toLocaleString()+'. No duplicate written.');return
   }
   const {entry,check:checked}=await persist(dest,file,key,copy);
   verified.current=entry;
   setLast(checked);report(changed);say('Encrypted copy written and restored · '+new Date().toLocaleString());
  }else{
   const check=await unpack(file,key);
   if(JSON.stringify(check)!==JSON.stringify(copy)||!alive.current)throw Error();
   download(file,'vitalis-'+crypto.randomUUID()+'.vweek');
   say('Download requested. Select the saved .vweek file below to verify it.');
  }
 }
 useEffect(()=>{
  if(!folder)return;
  const timer=setInterval(()=>{if(document.visibilityState==='visible')void run(()=>sync(folder))},21600000);
  return ()=>clearInterval(timer);
 },[folder,key,last]);
 if(!visible)return folder?<p role="status" className="muted">Weekly backups on · {message}</p>:null;
 return <section className="panel settings" style={{marginBottom:18}}>
 <h2>Encrypted weekly backups</h2>
 <p>Save a private copy of the seven-day Sleep and vitals view. Includes missing dates. Excludes raw sensor feeds, check-ins and account credentials. Restore opens a separate read-only view.</p>
 {!key?<><p>Keep your key separately from backups. Use a private location. Losing the key prevents recovery.</p>
 <button className="secondary" disabled={busy} onClick={()=>run(async()=>{
 const bytes=await newKey();if(alive.current)download(new Blob([bytes]),'VITALIS-week-'+crypto.randomUUID()+'.vkey');
 say('Save the key separately, then select it below. Reuse your existing key for later copies.');
 })}>Download new weekly key</button>
 <label>Open weekly key<input style={{display:'block',maxWidth:'100%'}} type="file" accept=".vkey" disabled={busy} onChange={e=>{
 const f=e.target.files?.[0];e.target.value='';if(f)void run(async()=>{if(f.size>256)throw Error();setKey(await unlock(await f.arrayBuffer()));say('Weekly key loaded for this session.')})}}/></label></>:<>
 <button className="secondary" disabled={busy} onClick={reset}>Lock and clear backup view</button>
 {!folder&&<><button className="secondary" disabled={busy} onClick={()=>run(()=>sync(null))}>Download encrypted week</button>
 <label>Restore weekly file<input style={{display:'block',maxWidth:'100%'}} type="file" accept=".vweek" disabled={busy} onChange={e=>{
 const f=e.target.files?.[0];e.target.value='';if(f)void run(async()=>{setLast(null);report([]);const copy=await unpack(f,key);setLast(copy);say('Saved copy verified and restored.')})}}/></label></>}
 {last&&<><p>Restored · {new Date(last.time).toLocaleString()} · {last.week.zone}</p>
 <details><summary>Inspect restored week</summary>
 {last.week.days.map(d=><div key={d.date}><strong>{d.date}</strong><p>Main sleep · {mainNight(d.sessions)?.asleep??'—'} min</p>
 <p>{Object.entries(d.vitals).map(([k,v])=>k+' '+v).join(' · ')||'No vitals'}</p></div>)}</details>
 {changes.length>0&&<p>Changed source dates · {changes.join(', ')}. Previous files are retained.</p>}
 {folder?<><p>Automatic copies on · every six hours while this signed-in tab is visible. Closing or reloading stops the schedule.</p>
 <button className="secondary" disabled={busy} onClick={()=>run(()=>sync(folder))}>Check for changes now</button>
 <button className="secondary" disabled={busy} onClick={()=>{choose(null);say('Automatic copies stopped.')}}>Stop automatic copies</button></>:picker?<><p>Choose a private folder separate from your key. A first copy is written immediately. Every six hours while this signed-in tab is visible, VITALIS checks the previous file and saves changes as a new copy. Keep a second copy independently.</p>
 <button className="secondary" disabled={busy} onClick={()=>run(async()=>{
 const dest=await picker.call(window,{mode:'readwrite'});
 if(!alive.current)return;
 choose(dest);await sync(dest);
 })}>Choose folder and start automatic copies</button></>:<p>Folder access unavailable. Use manual downloads or a desktop browser with folder access.</p>}</>}
 </>}
 <p role="status">{message}</p>
 </section>
}
