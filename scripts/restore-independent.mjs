// Independent reader for both M1 formats. Input key must already be scoped to this archive.
// Validate against an external source digest. Never emit plaintext.
import {readFileSync,statSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
const limit=64*1024*1024;
function check(ok){if(!ok)throw Error('Invalid backup')}
function decode(s,n) {
  check(typeof s==='string');
  const b=Buffer.from(s,'base64');
  check(b.toString('base64')===s && (n===undefined || b.length===n));
  return b;
}
try {
  const [file,expected]=process.argv.slice(2);
  check(/^[a-f0-9]{64}$/.test(expected) && statSync(file).size<=96*1024*1024);
  const {manifest:m,nonce,ciphertext,tag}=JSON.parse(readFileSync(file,'utf8'));
  check(['vitalis-lossless-v1','vitalis-M1-synthetic-archive-v1'].includes(m.format) && m.sha256===expected && Number.isSafeInteger(m.bytes) && m.bytes>=0 && m.bytes<=limit);
  const key=readFileSync(0);
  check(key.length===32);
  const aes=await webcrypto.subtle.importKey('raw',key,'AES-GCM',false,['decrypt']);
  key.fill(0);
  const compressed=await webcrypto.subtle.decrypt({name:'AES-GCM',iv:decode(nonce,12),additionalData:Buffer.from(JSON.stringify(m)),tagLength:128},aes,Buffer.concat([decode(ciphertext),decode(tag,16)]));
  const bytes=gunzipSync(Buffer.from(compressed),{maxOutputLength:Math.max(1,m.bytes)});
  check(bytes.length===m.bytes && Buffer.from(await webcrypto.subtle.digest('SHA-256',bytes)).toString('hex')===expected);
  console.log('VERIFIED');
} catch {process.exitCode=1}
