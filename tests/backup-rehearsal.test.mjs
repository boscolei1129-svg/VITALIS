import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createPrivateKey,randomBytes} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {syntheticPackage,mirror,verifyMirror} from '../scripts/backup-rehearsal.mjs';
test('synthetic mirror retries, independent key restore, no overwrite on damaged destination',()=>{
 const root=mkdtempSync(join(tmpdir(),'vitalis-copy-'));
 const folder=join(root,'laptop'),secret=randomBytes(32);
 try{
  mkdirSync(folder);
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072});
  const saved=privateKey.export({format:'pem',type:'pkcs8',cipher:'aes-256-cbc',passphrase:secret});
  const {bytes,receipt}=syntheticPackage(publicKey);
  const original=join(root,receipt.file+'.trial');
  writeFileSync(original,bytes);
  assert.throws(()=>mirror(root,root,receipt),/same copy/);
  const copy=mirror(root,folder,receipt);
  assert.equal(mirror(root,folder,receipt),copy);
  assert.equal(readdirSync(folder).length,1);
  rmSync(original);
  assert.throws(()=>createPrivateKey({key:saved,passphrase:randomBytes(32)}));
  const recovered=createPrivateKey({key:saved,passphrase:secret});
  assert.equal(verifyMirror(copy,receipt,recovered),true);
  assert.throws(()=>verifyMirror(copy,{...receipt,source:'0'.repeat(64)},recovered));
  writeFileSync(original,bytes);writeFileSync(copy,bytes.subarray(0,80));
  assert.throws(()=>mirror(root,folder,receipt),/copy mismatch/);
  assert.throws(()=>verifyMirror(copy,receipt,recovered),/copy mismatch/);
  assert.equal(readdirSync(folder).length,1);
 }finally{secret.fill(0);rmSync(root,{recursive:true,force:true})}
});
