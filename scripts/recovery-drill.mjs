// Local synthetic recovery only. The key is transferred over a private stdin
// pipe to a fresh process, never in argv, logs, the archive, or the environment.
import {makeArchive} from '../supabase/functions/vitalis-google-health/probes.mjs';
import {randomBytes,createHash,hkdfSync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sealArchive} from './archive-probe.mjs';

export function recoveryDrill() {
  const work=mkdtempSync(join(tmpdir(),'vitalis-drill-'));
  const key=randomBytes(32);
  try {
    const a=join(work,'source'), b=join(work,'backup');
    const input=Buffer.from(Array.from({length:10000},(_,i)=>
      JSON.stringify({synthetic:true,sequence:i,source:'fixture',revision:i%5,missing:i%13===0?null:i%211})).join('\r\n')+'\r\n');
    const digest=createHash('sha256').update(input).digest('hex');
    const archive=sealArchive(input,key);
    writeFileSync(a,JSON.stringify(archive),{flag:'wx',mode:0o600});
    copyFileSync(a,b);
    rmSync(a);
    function recover(secret, expected=digest) {
      const child=spawnSync(process.execPath,[fileURLToPath(new URL('./restore-independent.mjs',import.meta.url)),b,expected],{input:secret,timeout:15000,maxBuffer:1024});
      if(child.error || ![0,1].includes(child.status)) throw Error('Restore process unavailable');
      return child.status===0 && child.stdout.toString().trim()==='VERIFIED';
    }
    if(!recover(key))throw Error('Independent recovery failed');
    if(recover(randomBytes(32)) || recover(key,'0'.repeat(64)))throw Error('Invalid key or external digest accepted');
    const copy=readFileSync(b);
    const modified=JSON.parse(copy);
    modified.ciphertext=(modified.ciphertext[0]==='A'?'B':'A')+modified.ciphertext.slice(1);
    writeFileSync(b,JSON.stringify(modified));
    if(recover(key))throw Error('Altered backup accepted');
    writeFileSync(b,copy.subarray(0,-12));
    if(recover(key))throw Error('Truncated backup accepted');
    // Hosted-format fixture with its own disposable synthetic root. Transfer only
    // the derived archive key. The independent reader never sees the root.
    const root=randomBytes(32);
    const hosted=makeArchive(root.toString('base64'));
    const derived=Buffer.from(hkdfSync('sha256',root,'vitalis-M1-probe','synthetic-archive-only',32));
    root.fill(0);
    const reference=createHash('sha256');
    for(let i=0;i<10000;i++)reference.update(JSON.stringify({synthetic:true,sequence:i,value:i*17%113,time:1700000000+i*60})+'\n');
    const expectedHosted=reference.digest('hex');
    writeFileSync(b,hosted);
    if(!recover(derived,expectedHosted) || recover(key,expectedHosted)) throw Error('Hosted format failed');
    derived.fill(0);
    return {hostedFormat:true,synthetic:true,records:10000,sourceBytes:input.length,archiveBytes:copy.length,verified:true,negativeChecks:5};
  } finally {
    key.fill(0);
    rmSync(work,{recursive:true,force:true});
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(recoveryDrill());
