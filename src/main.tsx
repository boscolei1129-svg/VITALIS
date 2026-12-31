import {VaultPanel} from './vault-panel';
import {StorageCentre} from './storage';
import {Today} from './today';
import {SleepWeek} from './sleep-week';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Activity,ArrowDown,ArrowRight,ArrowUpRight,Brain,CalendarDays,ChevronLeft,ChevronRight,Clock,Dumbbell,HeartPulse,House,LayoutGrid,Lock,Moon,Plus,Settings,ShieldCheck,Sun,Utensils,UserRound,Wind,Zap,LogOut,SlidersHorizontal,CheckCircle2,AlertCircle} from 'lucide-react';
import type {Session} from '@supabase/supabase-js';
import {backend,sessionCheck} from './backend';
import {BackupFactor} from './backup-factor';
import {Recovery} from './recovery';
import {GoogleHealthConnection} from './google-health';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import './style.css';

type GateStage = 'checking'|'signedout'|'mfa'|'ready'|'denied';
type Module = 'Today'|'Sleep'|'Stress'|'Fitness'|'Nutrition'|'Intelligence'|'Settings'|'Modules';
const modules: {name:Module;icon:typeof House;desc:string}[] = [
 {name:'Today',icon:House,desc:'Your daily overview'},{name:'Sleep',icon:Moon,desc:'Sleep architecture and recovery'},
 {name:'Stress',icon:Wind,desc:'Physiological and perceived stress'},{name:'Fitness',icon:Dumbbell,desc:'Exercise and movement'},
 {name:'Nutrition',icon:Utensils,desc:'Nutrition and hydration'},{name:'Intelligence',icon:Brain,desc:'Patterns and personal insights'},{name:'Settings',icon:Settings,desc:'Privacy, appearance and data'}
];
const sample={sleep:86,readiness:82,stress:27};
const fmt=(d:Date)=>new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric'}).format(d);
function Mark(){return <div className="brand"><img src="./icon.svg" alt="" /><span>VITALIS<small>Understand your rhythm</small></span></div>}
function Ring({name,value,color,desc}:{name:string;value:number|null;color:string;desc:string}){
 return <div className="ring-card"><div className="ring"><svg viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="46" className="track"/><circle cx="56" cy="56" r="46" stroke={color} className="arc" strokeDasharray={`${(value??0)*2.89} 289`} transform="rotate(-90 56 56)"/></svg><div className="ring-value">{value??'—'}<small>{value===null?'Unavailable':'/ 100'}</small></div></div><strong>{name}</strong><span>{desc}</span></div>
}
function Trend({demo}:{demo:boolean}){return <div className="chart"><div className="axis"><span>90</span><span>65</span><span>40</span></div><div className="plot"><div className="gridlines"/>{demo?<svg viewBox="0 0 420 120" preserveAspectRatio="none" aria-label="Illustrative energy trend"><defs><linearGradient id="fade" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#699bff" stopOpacity=".25"/><stop offset="1" stopColor="#699bff" stopOpacity="0"/></linearGradient></defs><path d="M0 88 C25 86 35 40 65 43 S110 19 140 46 S190 71 225 51 S280 19 310 43 S365 79 420 61 L420 120 L0 120 Z" fill="url(#fade)"/><path d="M0 88 C25 86 35 40 65 43 S110 19 140 46 S190 71 225 51 S280 19 310 43 S365 79 420 61" fill="none" stroke="#699bff" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/></svg>:<div className="no-chart">Awaiting verified measurements</div>}<div className="times"><span>06:00</span><span>10:00</span><span>14:00</span><span>18:00</span><span>22:00</span></div></div></div>}
function App(){
 const [rechecking,setRechecking]=useState(false);
 const [session,setSession]=useState<Session|null>(null);
 const [stage,setStage]=useState<GateStage>('checking');
 const stageRef=useRef<GateStage>('checking'),verificationEpoch=useRef(0);
 function transition(next:GateStage){setRechecking(false);stageRef.current=next;setStage(next)}
 const [demo,setDemo]=useState(false),[light,setLight]=useState(false);
 const [module,setModule]=useState<Module>('Today'),[date,setDate]=useState(new Date());
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[code,setCode]=useState('');
 const [choices,setChoices]=useState<{id:string;label:string}[]>([]);
 const [factor,setFactor]=useState(''),[qr,setQr]=useState(''),[manualKey,setManualKey]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [widgets,setWidgets]=useState(['Energy pattern','Overnight vitals','Daily readiness']);
 const [editing,setEditing]=useState(false);
 useEffect(()=>{document.documentElement.dataset.theme=light?'light':'dark'},[light]);
 const clearFactor=()=>{setQr('');setManualKey('');setFactor('');setCode('')};
 const verify=async(s:Session|null)=>{
   const epoch=++verificationEpoch.current;
   const current=()=>epoch===verificationEpoch.current;
   setSession(s);clearFactor();
   if(!s||!backend){setChoices([]);transition('signedout');return;}
   if(stageRef.current!=='ready')transition('checking');else setRechecking(true);
   try{
     // Check signed session with Auth, then require an actual verified authenticator.
     const {data:auth,error}=await backend.auth.mfa.getAuthenticatorAssuranceLevel(s.access_token);
     if(!current())return;
     if(error||!auth)throw Error('Auth verification failed');
     const {data:factors,error:factorError}=await backend.auth.mfa.listFactors();
     if(!current())return;
     if(factorError||!factors)throw Error('Factor lookup failed');
     const verified=factors.totp.find(f=>f.status==='verified');
     const options=factors.totp.filter(f=>f.status==='verified').map((f,i)=>({
       id:f.id,label:f.friendly_name==='VITALIS backup'?'Backup authenticator':f.friendly_name==='VITALIS'?'Primary authenticator':'Authenticator '+(i+1)
     })).sort((a,b)=>Number(a.label==='Backup authenticator')-Number(b.label==='Backup authenticator'));
     setChoices(options);
     if(auth.currentLevel!=='aal2'){
       if(verified)setFactor(options[0].id);
       transition('mfa');return;
     }
     if(!verified){transition('denied');setMessage('A verified authenticator is required. Sign in again.');return;}
     // RLS independently checks the signed uid and aal2. No owner record = deny.
     const {data,error:ownerError}=await backend.from('app_owner').select('user_id').eq('user_id',s.user.id).maybeSingle();
     if(!current())return;
     if(ownerError||!data){transition('denied');setMessage('This account is not enabled for VITALIS.');return;}
     setMessage('');transition('ready');
   }catch{
     if(current()){transition('denied');setMessage('Could not verify secure access. Sign out and retry.')}
   }
 };
 useEffect(()=>{
   if(!backend){transition('signedout');return;}
   const client=backend;let cancelled=false;
   client.auth.getSession().then(({data,error})=>{if(!cancelled){if(error){transition('signedout');setMessage('Could not check session. Sign in again.')}else void verify(data.session)}}).catch(()=>{if(!cancelled)transition('signedout')});
   const {data:{subscription}}=client.auth.onAuthStateChange((event,s)=>{
     if(event==='SIGNED_OUT'){verificationEpoch.current++;setSession(null);transition('signedout');setDemo(false);clearFactor();}
     else if(event==='TOKEN_REFRESHED'&&stageRef.current!=='signedout'){
       setSession(s);
       // Defer Auth calls outside the SDK's callback to avoid internal lock contention.
       if(stageRef.current==='ready'||!s)window.setTimeout(()=>{if(!cancelled&&stageRef.current!=='signedout')void verify(s)},0);
     }
   });
   const recheck=()=>{if(document.visibilityState==='visible'&&stageRef.current==='ready'){
     client.auth.getSession().then(({data,error})=>{if(!cancelled&&stageRef.current==='ready')void verify(error?null:data.session)}).catch(()=>{if(!cancelled&&stageRef.current==='ready')void verify(null)});
   }};
   document.addEventListener('visibilitychange',recheck);
   return ()=>{cancelled=true;verificationEpoch.current++;subscription.unsubscribe();document.removeEventListener('visibilitychange',recheck)};
 },[]);
 async function login(e:React.FormEvent){
   e.preventDefault();if(!backend||busy)return;
   setBusy(true);setMessage('');const epoch=++verificationEpoch.current;
   try{
     const {data,error}=await backend.auth.signInWithPassword({email:email.trim(),password});
     setPassword('');if(epoch!==verificationEpoch.current)return;
     if(error||!data.session){setMessage('Sign-in failed. Check your account or contact the project owner.');return;}
     await verify(data.session);
   }catch{if(epoch===verificationEpoch.current)setMessage('Connection failed. Try again.')}
   finally{setPassword('');setBusy(false)}
 }
 async function enroll(){
   if(!backend||busy||stageRef.current!=='mfa')return;
   setBusy(true);setMessage('');const epoch=verificationEpoch.current;
   try{
     // Discard only previous incomplete VITALIS enrollments; never remove verified factors.
     const prior=await backend.auth.mfa.listFactors();
     if(prior.error||!prior.data)throw Error('Factor lookup failed');
     for(const f of prior.data.all.filter(f=>f.factor_type==='totp'&&f.status==='unverified'&&f.friendly_name==='VITALIS')){
       if(epoch!==verificationEpoch.current)return;
       const removed=await backend.auth.mfa.unenroll({factorId:f.id});if(removed.error)throw removed.error;
     }
     if(epoch!==verificationEpoch.current)return;
     const result=await backend.auth.mfa.enroll({factorType:'totp',friendlyName:'VITALIS',issuer:'VITALIS'});
     if(epoch!==verificationEpoch.current)return;
     if(result.error||!result.data)throw Error('Enrollment failed');
     setFactor(result.data.id);setQr(result.data.totp.qr_code);setManualKey(result.data.totp.secret);
   }catch{if(epoch===verificationEpoch.current)setMessage('Could not create an authenticator. Sign out and retry.')}
   finally{setBusy(false)}
 }
 async function mfa(e:React.FormEvent){
   e.preventDefault();if(!backend||!factor||busy)return;
   setBusy(true);setMessage('');const epoch=verificationEpoch.current;
   try{
     const result=await backend.auth.mfa.challengeAndVerify({factorId:factor,code});
     setCode('');if(epoch!==verificationEpoch.current)return;
     if(result.error){setMessage('Verification failed. Check your authenticator code.');return;}
     const {data,error}=await backend.auth.getSession();
     if(epoch!==verificationEpoch.current)return;
     await verify(error?null:data.session);
   }catch{if(epoch===verificationEpoch.current)setMessage('Verification failed.')}
   finally{setBusy(false)}
 }
 async function signout(test=false){
   const token=test&&session?.access_token;
   verificationEpoch.current++;setDemo(false);setModule('Today');setMessage('');setChoices([]);clearFactor();setPassword('');setEmail('');setSession(null);transition('signedout');setBusy(true);
   try{if(backend){
     const before=token?await sessionCheck(token):'unknown';
     const {error}=await backend.auth.signOut({scope:'local'});if(error)throw error;
     if(token){
       const after=await sessionCheck(token);
       setMessage(before==='live'&&after==='denied'?'Sign-out verified. The previous session was denied access.':after==='live'?'Warning: the previous session still has access.':'Signed out. The server check was inconclusive.');
     }
   }}
   catch{setMessage('Local access is locked. Server sign-out could not be confirmed; close this tab and retry online.')}
   finally{setBusy(false)}
 }
 const active=demo||stage==='ready';
 if(!active)return <main className="gate"><div className="gate-bg"/><div className="gate-content"><Mark/><div className="gate-panel"><div className="lockicon"><ShieldCheck size={25}/></div><h1>Your rhythm.<br/>Your data.</h1><p className="muted">Private physiological intelligence, protected by account access and multi-factor authentication.</p>
 {stage==='checking'?<p role="status">Checking secure access…</p>:stage==='mfa'?<><h2>Verify your identity</h2>{!factor?<button className="primary" onClick={enroll} disabled={busy}>Set up authenticator</button>:<form onSubmit={mfa}>{choices.length>1&&<label>Authenticator<select disabled={busy} value={factor} onChange={e=>{setCode('');setMessage('');setFactor(e.target.value)}}>{choices.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}{qr&&<><p>Scan this QR code with your authenticator app. Keep it private.</p><img className="qr" src={qr} alt="Authenticator setup QR code"/>{manualKey&&<details className="mfa-manual"><summary>Setting up on this device?</summary><p>Add a time-based account in your authenticator using this setup key. Never share it.</p><code>{manualKey}</code></details>}</>}<label>Authentication code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={e=>setCode(e.target.value)}/></label><button className="primary" disabled={busy}>Verify</button></form>}<button className="secondary" onClick={()=>signout()}>Sign out</button></>:stage==='denied'?<><p>Access not authorised.</p><button className="secondary" onClick={()=>signout()}>Sign out</button></>:backend?<form onSubmit={login}><label>Email<input type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary" disabled={busy}>{busy?'Signing in…':'Sign in'}</button></form>:<div className="callout"><Lock size={18}/><span>Secure backend not configured. Personal data access is disabled.</span></div>}
 {message&&<p role="alert" className="error">{message}</p>}
 <button className="secondary" disabled={busy} onClick={()=>{setDemo(true);setModule('Today')}}>Explore synthetic preview <ArrowRight size={16}/></button><small className="muted">Preview contains illustrative values only. No health records are stored or accessed.</small></div></div></main>;
 return <div className="app" inert={rechecking} style={rechecking?{visibility:"hidden"}:undefined}><aside className="sidebar"><Mark/><nav>{modules.map(x=><button key={x.name} className={module===x.name?'nav active':'nav'} onClick={()=>setModule(x.name)}><x.icon size={19}/>{x.name}</button>)}</nav><div className="side-bottom"><div className="connection"><span className="dot"/>{demo?'Synthetic preview':'Private session'}</div><button className="nav" onClick={()=>signout()}><LogOut size={18}/>{demo?'Exit preview':'Sign out'}</button></div></aside><main className="workspace"><header><div className="mobile-brand"><Mark/></div><div className="header-right"><button className="icon-btn" aria-label="Toggle theme" onClick={()=>setLight(!light)}>{light?<Moon size={20}/>:<Sun size={20}/>}</button><button className="icon-btn" aria-label="Settings" onClick={()=>setModule('Settings')}><UserRound size={20}/></button></div></header>
 {demo?<div className="preview"><span><AlertCircle size={16}/> Synthetic preview — not your health data</span><button onClick={()=>signout()}>Exit</button></div>:<div className="preview secure"><span><ShieldCheck size={16}/> Private session · live ingestion disabled</span></div>}
 {!demo&&stage==='ready'&&<Today active={module==='Today'} openSleep={()=>setModule('Sleep')}/>}
 {!demo&&stage==='ready'&&<VaultPanel visible={module==='Settings'}/>}
 {module==='Today'&&!demo?null:module==='Today'?<><div className="heading"><div><div className="eyebrow">YOUR DAILY RHYTHM</div><h1>Today</h1><p className="muted">{fmt(date)}</p></div><div className="date-controls"><button className="icon-btn" aria-label="Previous day" onClick={()=>setDate(d=>new Date(d.getFullYear(),d.getMonth(),d.getDate()-1))}><ChevronLeft size={20}/></button><CalendarDays size={18}/><button className="icon-btn" aria-label="Next day" onClick={()=>setDate(d=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+1))}><ChevronRight size={20}/></button></div></div>
 <section className="hero"><div className="section-top"><div><h2>Daily overview</h2><p className="muted">{demo?'Illustrative scores':'Open Sleep to view your last seven days'}</p></div><Activity size={21}/></div><div className="rings"><Ring name="Sleep" value={demo?sample.sleep:null} color="#ad95ff" desc={demo?'Restorative':'No score'}/><Ring name="Readiness" value={demo?sample.readiness:null} color="#75dbb3" desc={demo?'Ready for the day':'No score'}/><Ring name="Stress" value={demo?sample.stress:null} color="#699bff" desc={demo?'Lower arousal':'No score'}/></div><div className="briefing"><div className="brief-icon"><Zap size={20}/></div><div><strong>{demo?'A steady start':'Awaiting your rhythm'}</strong><p>{demo?'Illustrative briefing: sleep and recovery patterns support a balanced day.':'Daily intelligence will appear after verified ingestion and calibration.'}</p></div></div></section>
 <div className="section-top widget-heading"><h2>Your insights</h2><button className="text-btn" onClick={()=>setEditing(!editing)}><SlidersHorizontal size={17}/>{editing?'Done':'Edit widgets'}</button></div>
 {editing&&<div className="widget-editor">{['Energy pattern','Overnight vitals','Daily readiness'].map(w=><button key={w} onClick={()=>setWidgets(a=>a.includes(w)?a.filter(v=>v!==w):[...a,w])}>{widgets.includes(w)?<CheckCircle2 size={16}/>:<Plus size={16}/>} {w}</button>)}<button onClick={()=>setWidgets(a=>[...a].reverse())}>Reverse order <ArrowDown size={16}/></button></div>}
 <div className="widgets">{widgets.map(w=>w==='Energy pattern'?<section className="panel energy" key={w}><div className="section-top"><div><h2>Energy pattern</h2><p className="muted">{demo?'Illustrative daytime variation':'Awaiting data'}</p></div><Zap size={20}/></div><Trend demo={demo}/></section>:w==='Overnight vitals'?<section className="panel" key={w}><div className="section-top"><div><h2>Overnight vitals</h2><p className="muted">Personal baseline</p></div><HeartPulse size={20}/></div><div className="vitals">{[['HRV','54','ms'],['Resting HR','58','bpm'],['Respiratory rate','14.8','/min']].map(([n,v,u])=><div key={n}><span>{n}</span><strong>{demo?v:'—'} <small>{u}</small></strong></div>)}</div></section>:<section className="panel" key={w}><div className="section-top"><div><h2>Daily readiness</h2><p className="muted">Contextual estimates</p></div><Brain size={20}/></div>{[['Study','88'],['Everyday','82'],['Physical','76']].map(([n,v])=><div className="readiness-row" key={n}><span>{n}</span><div className="bar"><div style={{width:demo?v+'%':'0%'}}/></div><b>{demo?v:'—'}</b></div>)}</section>)}</div>
 </>:module==='Sleep'&&!demo?<SleepWeek/>:module==='Modules'?<><div className="heading"><h1>Modules</h1></div><div className="modules">{modules.filter(x=>x.name!=='Today').map(x=><button className="panel module-card" key={x.name} onClick={()=>setModule(x.name)}><x.icon size={23}/><strong>{x.name}</strong><span>{x.desc}</span><ArrowUpRight size={16}/></button>)}</div></>:module==='Settings'?<><div className="heading"><div><h1>Settings</h1><p className="muted">Privacy and appearance</p></div></div><section className="panel settings"><h2>Appearance</h2><button className="secondary" onClick={()=>setLight(!light)}>{light?'Switch to dark':'Switch to light'}</button><h2>Account & security</h2><p>{demo?'Synthetic preview; no account connected.':session?'Authenticated session; personal data ingestion locked.':'No account connected.'}</p>{!demo&&<><button className="secondary" disabled={busy} onClick={()=>signout(true)}>Sign out and verify</button><BackupFactor count={choices.length} onVerified={async()=>{if(backend){const s=await backend.auth.getSession();await verify(s.data.session)}}}/><StorageCentre/><Recovery/><GoogleHealthConnection/></>}<h2>Data lifecycle</h2><p>350 MB operating target · archive verification required before pruning.</p><h2>AI providers</h2><p>External providers disabled. Local Qwen integration is planned.</p><button className="secondary" onClick={()=>signout()}>{demo?'Exit preview':'Sign out'}</button></section></>:<><div className="heading"><div><h1>{module}</h1><p className="muted">{modules.find(x=>x.name===module)?.desc}</p></div></div><section className="panel empty"><Clock size={30}/><h2>Coming in a later milestone</h2><p>Live calculations and tracking are not enabled in the secure foundation.</p><button className="secondary" onClick={()=>setModule('Today')}>Return to Today</button></section></>}
 <footer>VITALIS · Weekly backups · v0.3.3</footer></main><nav className="mobile-nav">{([{name:'Today',icon:House},{name:'Sleep',icon:Moon},{name:'Stress',icon:Wind},{name:'Modules',icon:LayoutGrid},{name:'Settings',icon:UserRound}] as {name:Module;icon:typeof House}[]).map(x=><button key={x.name} className={module===x.name?'active':''} onClick={()=>setModule(x.name)}><x.icon size={20}/><span>{x.name==='Settings'?'You':x.name}</span></button>)}</nav></div>
}
createRoot(document.getElementById('root')!).render(<App/>);
// PWA shell only. No health responses or credentials are cached.
if(import.meta.env.PROD && 'serviceWorker' in navigator) {
 window.addEventListener('load',()=>{void navigator.serviceWorker.register('./sw.js').catch(()=>{})});
}
