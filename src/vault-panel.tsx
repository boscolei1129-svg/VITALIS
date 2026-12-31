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
 const sealed=useRef<Blob|null>(null);
 const step=useRef('');
 const verified=useRef<FileSystemFileHandle|null>(null);
 const alive=useRef(true),working=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[]);
 async function run(action:()=>Promise<void>){
  if(working.current)return;
  step.current='';working.current=true;wait(true);say('Working…');
  try{await action()}catch(e){
   choose(null);
   const code=e instanceof DOMException?e.name:'';
   if(step.current==='picker'&&code==='AbortError')say('No folder selected. Your restored week is still available. Choose a private subfolder and try again.');
   else if(step.current==='picker'||(step.current==='write'&&['NotAllowedError','SecurityError','NoModificationAllowedError'].includes(code)))say('Folder access unavailable. Open VITALIS directly in desktop Chrome or Edge, choose a dedicated local subfolder and allow changes. Manual downloads still work.');
   else if(step.current==='write'&&code==='QuotaExceededError')say('Insufficient space for the copy. Free space or choose another drive. Keep previous backups.');
   else if(step.current==='write')say('The backup file could not be written. Choose a writable local folder with free space. Keep previous copies.');
   else if(step.current==='readback')say('The new file could not be verified after writing. Keep your original backup and try another local folder.');
   else if(step.current==='previous')say('The previous automatic copy is missing or could not be verified. Check the drive and restore a known good file.');
   else if(step.current==='fetch')say('Could not refresh Sleep and vitals. Check your connection and sign in again before retrying.');
   else if(step.current==='key')say('Weekly key could not be opened. Select your original .vkey file.');
   else if(step.current==='restore')say('Restore failed. Select a complete .vweek file and its matching weekly key.');
   else say('Could not prepare the encrypted file. Keep existing files and retry in a desktop browser.');
  }finally{working.current=false;wait(false)}
 }
 function reset(){sealed.current=null;verified.current=null;setKey(null);setLast(null);choose(null);report([]);say('')}
 async function sync(dest:FileSystemDirectoryHandle|null){
  if(!backend||!key)throw Error();
  step.current='fetch';
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const {data,error}=await backend.functions.invoke('vitalis-google-health',{body:{action:'sleep_week',zone}});
  if(!alive.current)return;
  if(error||!data||data.zone!==zone){reset();throw Error()}
  if(data.failed?.length||data.sleepIssues?.length||data.days?.some((d:{conflicts:string[]})=>d.conflicts.length)){
   choose(null);say('Incomplete or conflicting read. No new copy made. Automatic copies paused. Retry after checking Sleep.');return;
  }
  step.current='pack';
  const {file,copy}=await pack(data,key,last?.id??null);
  if(!alive.current)return;
  const changed=last&&last.week.zone===zone?updatedDates(last.week.days,copy.week.days):[];
  if(dest){
   if(folder){
    step.current='previous';
    if(!verified.current||!last)throw Error();
    const previous=await unpack(await verified.current.getFile(),key);
    if(!alive.current)return;
    if(JSON.stringify(previous)!==JSON.stringify(last))throw Error();
   }
   if(folder&&copy.id===last?.id){
    say('No changes · '+new Date().toLocaleString()+'. No duplicate written.');return
   }
   const {entry,check:checked}=await persist(dest,file,key,copy,s=>step.current=s);
   sealed.current=file;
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
 const f=e.target.files?.[0];e.target.value='';if(f)void run(async()=>{step.current='key';if(f.size>256)throw Error();setKey(await unlock(await f.arrayBuffer()));say('Weekly key loaded for this session.')})}}/></label></>:<>
 <button className="secondary" disabled={busy} onClick={reset}>Lock and clear backup view</button>
 {!folder&&<><button className="secondary" disabled={busy} onClick={()=>run(()=>sync(null))}>Download encrypted week</button>
 <label>Restore weekly file<input style={{display:'block',maxWidth:'100%'}} type="file" accept=".vweek" disabled={busy} onChange={e=>{
 const f=e.target.files?.[0];e.target.value='';if(f)void run(async()=>{step.current='restore';setLast(null);sealed.current=null;report([]);
 if(f.size>4*1024*1024+65536)throw Error();
 const bytes=new Blob([await f.arrayBuffer()]);
 const copy=await unpack(bytes,key);sealed.current=bytes;setLast(copy);say('Saved copy verified and restored.')})}}/></label></>}
 {last&&<><p>Restore verified · Saved on {new Date(last.time).toLocaleString()} · {last.week.zone}</p>
 <details><summary>Inspect restored week</summary>
 {last.week.days.map(d=><div key={d.date}><strong>{d.date}</strong><p>Main sleep · {mainNight(d.sessions)?.asleep??'—'} min</p>
 <p>{Object.entries(d.vitals).map(([k,v])=>k+' '+v).join(' · ')||'No vitals'}</p></div>)}</details>
 {changes.length>0&&<p>Changed source dates · {changes.join(', ')}. Previous files are retained.</p>}
 {folder?<><p>Automatic copies on · every six hours while this signed-in tab is visible. Closing or reloading stops the schedule.</p>
 <button className="secondary" disabled={busy} onClick={()=>run(()=>sync(folder))}>Check for changes now</button>
 <button className="secondary" disabled={busy} onClick={()=>{choose(null);say('Automatic copies stopped.')}}>Stop automatic copies</button></>:picker?<><p>Choose a private folder separate from your key. The first copy uses the restored file. Select Check for changes now afterward to fetch newer readings. Every six hours while this signed-in tab is visible, VITALIS checks the previous file and saves changes as a new copy. Keep a second copy independently.</p>
 <button className="secondary" disabled={busy} onClick={()=>run(async()=>{
 step.current='picker';
 const dest=await picker.call(window,{mode:'readwrite'});
 if(!alive.current)return;
 if(!sealed.current)throw Error();
 const {entry}=await persist(dest,sealed.current,key,last,s=>step.current=s);
 if(!alive.current)return;
 verified.current=entry;choose(dest);say('Encrypted copy written and restored. Check for changes now to refresh readings.');
 })}>Choose folder and start automatic copies</button></>:<p>Folder access unavailable. Use manual downloads or a desktop browser with folder access.</p>}</>}
 </>}
 <p role="status">{message}</p>
 </section>
}
