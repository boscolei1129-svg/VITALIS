// Synthetic rehearsal only. No network, scheduled tasks or real records.
import {createHash,randomBytes,publicEncrypt,privateDecrypt} from 'node:crypto';
import {readFileSync,writeFileSync,linkSync,unlinkSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {sealArchive,restoreVerified} from './archive-probe.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
const profile={oaepHash:'sha256',oaepLabel:Buffer.from('VITALIS synthetic export v1')};
export function syntheticPackage(publicKey){
 const input=Buffer.from(JSON.stringify(Array.from({length:10000},(_,i)=>({synthetic:true,i,value:i%113}))));
 const key=randomBytes(32);
 try{
  const wrapped=publicEncrypt({...profile,key:publicKey},key).toString('base64');
  const bytes=Buffer.from(JSON.stringify({wrapped,archive:sealArchive(input,key)}));
  return {bytes,receipt:{file:digest(bytes),source:digest(input)}};
 }finally{key.fill(0)}
}
function checkFile(path,receipt){
 const s=lstatSync(path);
 if(!s.isFile()||s.size>2000000)throw Error('invalid file');
 const bytes=readFileSync(path);
 if(digest(bytes)!==receipt.file)throw Error('copy mismatch');
 return bytes;
}
// Caller must provide trusted receipts through an independent channel.
// Only encrypted packages are copied. No keys or cleartext enter the folder.
export function mirror(inbox,folder,receipt){
 if(!/^[a-f0-9]{64}$/.test(receipt.file))throw Error('invalid receipt');
 const name=receipt.file+'.trial';
 const src=join(inbox,name),dest=join(folder,name);
 const bytes=checkFile(src,receipt);
 const tmp=dest+'.'+randomBytes(16).toString('hex')+'.partial';
 writeFileSync(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
 try{
  checkFile(tmp,receipt);
  try{linkSync(tmp,dest)}catch(e){if(e.code!=='EEXIST')throw e}
 }finally{unlinkSync(tmp)}
 const a=lstatSync(src),b=lstatSync(dest);
 if(a.dev===b.dev&&a.ino===b.ino)throw Error('same copy');
 checkFile(dest,receipt);
 return dest;
}
export function verifyMirror(path,receipt,privateKey){
 const {wrapped,archive}=JSON.parse(checkFile(path,receipt));
 const key=privateDecrypt({...profile,key:privateKey},Buffer.from(wrapped,'base64'));
 try{
  const clear=restoreVerified(archive,key);
  try{if(digest(clear)!==receipt.source)throw Error('source mismatch');return true}
  finally{clear.fill(0)}
 }finally{key.fill(0)}
}
