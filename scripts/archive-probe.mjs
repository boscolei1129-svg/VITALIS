import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
const sha=b=>createHash('sha256').update(b).digest('hex');
// Prototype: preserves exact source bytes, not reserialized JSON values. No deletion code.
export function sealArchive(input,key) {
 if(!Buffer.isBuffer(input)||key.length!==32)throw Error('invalid input');
 const manifest={format:'vitalis-lossless-v1',bytes:input.length,sha256:sha(input)};
 const aad=Buffer.from(JSON.stringify(manifest)),nonce=randomBytes(12);
 const c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(aad);
 const encrypted=Buffer.concat([c.update(gzipSync(input)),c.final()]);
 return {manifest,nonce:nonce.toString('base64'),ciphertext:encrypted.toString('base64'),tag:c.getAuthTag().toString('base64')};
}
export function restoreVerified(archive,key) {
 const {manifest,nonce,ciphertext,tag}=archive;
 if(manifest.format!=='vitalis-lossless-v1'||!Number.isSafeInteger(manifest.bytes)||manifest.bytes<0||manifest.bytes>64*1024*1024||!(/^[a-f0-9]{64}$/.test(manifest.sha256)))throw Error('invalid manifest');
 const d=createDecipheriv('aes-256-gcm',key,Buffer.from(nonce,'base64'));
 d.setAAD(Buffer.from(JSON.stringify(manifest)));d.setAuthTag(Buffer.from(tag,'base64'));
 const restored=gunzipSync(Buffer.concat([d.update(Buffer.from(ciphertext,'base64')),d.final()]),{maxOutputLength:Math.max(manifest.bytes,1)});
 if(restored.length!==manifest.bytes||sha(restored)!==manifest.sha256)throw Error('archive failed integrity verification');
 return restored;
}
