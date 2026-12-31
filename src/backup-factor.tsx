import {useEffect,useState} from 'react';
import {backend,sessionCheck} from './backend';

const name='VITALIS backup';
type Setup={id:string;qr:string;secret:string};
export function BackupFactor({count,onVerified}:{count:number;onVerified:()=>Promise<void>}){
 const [setup,setSetup]=useState<Setup|null>(null);
 const [busy,setBusy]=useState(false),[code,setCode]=useState(''),[message,setMessage]=useState('');
 function clear(){setSetup(null);setCode('')}
 useEffect(()=>{
  if(!setup)return;
  const timer=setTimeout(()=>{clear();setMessage('Setup expired. Start again to get a new code.')},300000);
  return ()=>clearTimeout(timer);
 },[setup]);
 async function begin(){
  if(!backend||busy)return;
  setBusy(true);setMessage('');
  try{
   const current=await backend.auth.getSession();
   const token=current.data.session?.access_token;
   if(!token||await sessionCheck(token)!=='live')throw Error();
   const prior=await backend.auth.mfa.listFactors();
   if(prior.error||prior.data.totp.filter(f=>f.status==='verified').length!==1)throw Error();
   for(const f of prior.data.all){
    if(f.factor_type==='totp'&&f.status==='unverified'&&f.friendly_name===name){
     const removed=await backend.auth.mfa.unenroll({factorId:f.id});
     if(removed.error)throw Error();
    }
   }
   const r=await backend.auth.mfa.enroll({factorType:'totp',friendlyName:name,issuer:'VITALIS Backup'});
   if(r.error||!r.data.totp.qr_code.startsWith('data:image/svg+xml;'))throw Error();
   setSetup({id:r.data.id,qr:r.data.totp.qr_code,secret:r.data.totp.secret});
  }catch{setMessage('Unable to start setup. Sign in again with your existing authenticator and retry.')}
  finally{setBusy(false)}
 }
 async function confirm(){
  if(!backend||busy||!setup||!/^\d{6}$/.test(code))return;
  setBusy(true);setMessage('');
  try{
   const result=await backend.auth.mfa.challengeAndVerify({factorId:setup.id,code});
   if(result.error){setMessage('Code rejected. Check the backup entry and try a fresh code.');return}
   clear();await onVerified();
  }catch{clear();setMessage('Setup could not be confirmed. Sign in again to check available authenticators.')}
  finally{setBusy(false);setCode('')}
 }
 return <section className="drill backup-factor">
 <h2>Account recovery</h2>
 {count>=2?<p role="status">Two or more authenticators are verified. Test the backup by selecting it at your next sign-in.</p>:<>
 <p>A second authenticator lets you sign in if you lose access to the first. Use a separate trusted device. Verifying a new authenticator signs out other sessions.</p>
 {!setup?<button className="secondary" disabled={busy||count!==1} onClick={begin}>Add backup authenticator</button>:
 <form onSubmit={e=>{e.preventDefault();void confirm()}}>
 <p>Scan this private code with the backup device. Keep the original entry. Do not share the QR code or setup key.</p>
 <img className="qr" src={setup.qr} alt="Backup authenticator setup QR code"/>
 <details className="mfa-manual"><summary>Enter a setup key instead</summary><code>{setup.secret}</code></details>
 <label>Backup authentication code<input value={code} disabled={busy} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required onChange={e=>setCode(e.target.value)}/></label>
 <button className="primary" disabled={busy||code.length!==6}>Verify backup</button>
 <button className="secondary" type="button" disabled={busy} onClick={()=>{clear();setMessage('Setup closed. The next setup replaces the unfinished backup.')}}>Cancel setup</button>
 </form>}
 {message&&<p role="status">{message}</p>}
 </>}
 </section>
}
