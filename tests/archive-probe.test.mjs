import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {sealArchive,restoreVerified} from '../scripts/archive-probe.mjs';
test('synthetic raw data archive: encrypted, byte-exact restore, tampering and wrong key rejected',()=>{
 const lines=[];
 for(let i=0;i<10000;i++)lines.push(JSON.stringify({source:'synthetic',value:i%137,acc:0.125,rev:i%3,missing:i%11===0?null:undefined}));
 const input=Buffer.from(lines.join('\n')+'\n');const key=randomBytes(32);
 const archive=sealArchive(input,key);assert.deepEqual(restoreVerified(archive,key),input);
 assert.notEqual(sealArchive(input,key).nonce,archive.nonce);
 assert.throws(()=>restoreVerified(archive,randomBytes(32)));
 assert.throws(()=>restoreVerified({...archive,manifest:{...archive.manifest,bytes:1}},key));
 const bytes=Buffer.from(archive.ciphertext,'base64');bytes[0]^=1;
 assert.throws(()=>restoreVerified({...archive,ciphertext:bytes.toString('base64')},key));
 assert.throws(()=>restoreVerified({...archive,ciphertext:bytes.subarray(0,-1).toString('base64')},key));
});
