import {Buffer} from "node:buffer";
import { createPublicKey, verify, createHash, timingSafeEqual } from 'node:crypto';
const type='type.googleapis.com/google.crypto.tink.EcdsaPublicKey';
export const equalSecret=(actual,expected)=>typeof actual==='string'&&typeof expected==='string'&&expected.length>=40&&timingSafeEqual(createHash('sha256').update(actual).digest(),createHash('sha256').update(expected).digest());
function fields(bytes){
 let i=0;const result=new Map();
 function varint(){let n=0,shift=0;for(let j=0;j<5;j++){if(i>=bytes.length)throw Error('truncated');const b=bytes[i++];n+=(b&127)*2**shift;if(!(b&128))return n;shift+=7}throw Error('varint')}
 while(i<bytes.length){const tag=varint(),id=tag>>>3,wire=tag&7;if(!id||result.has(id))throw Error('invalid field');let value;if(wire===0)value=varint();else if(wire===2){const len=varint();if(len>bytes.length-i)throw Error('length');value=bytes.subarray(i,i+len);i+=len}else throw Error('wire');result.set(id,value)}return result;
}
function coordinate(raw){if(!(raw instanceof Uint8Array)||raw.length===0||raw.length>33||(raw.length===33&&raw[0]!==0))throw Error('coordinate');const b=Buffer.alloc(32);Buffer.from(raw.length===33?raw.subarray(1):raw).copy(b,32-Math.min(raw.length,32));return b.toString('base64url')}
function keyFor(entry){
 if(entry.status!=='ENABLED'||entry.outputPrefixType!=='TINK'||entry.keyData?.typeUrl!==type||entry.keyData?.keyMaterialType!=='ASYMMETRIC_PUBLIC')throw Error('key type');
 const f=fields(Buffer.from(entry.keyData.value,'base64')),p=fields(f.get(2));
 // Tink EcdsaParams: SHA256, NIST_P256, DER. Reject unsupported algorithms and versions.
 if((f.get(1)??0)!==0||p.get(1)!==3||p.get(2)!==2||p.get(3)!==2)throw Error('parameters');
 return createPublicKey({key:{kty:'EC',crv:'P-256',x:coordinate(f.get(3)),y:coordinate(f.get(4))},format:'jwk'});
}
export function signatureKeyId(header){if(typeof header!=='string'||header.length>256||!/^[A-Za-z0-9+/]+={0,2}$/.test(header))return null;const b=Buffer.from(header,'base64');return b.length>=13&&b.length<=85&&b[0]===1?b.readUInt32BE(1):null}
export function verifyWebhook(raw,header,keyset){try{const id=signatureKeyId(header);if(id===null||!Array.isArray(keyset?.key))return false;const entries=keyset.key.filter(k=>k.keyId===id);if(entries.length!==1)return false;return verify('sha256',raw,keyFor(entries[0]),Buffer.from(header,'base64').subarray(5))}catch{return false}}
export function isVerification(payload){return !!payload&&!Array.isArray(payload)&&Object.keys(payload).length===1&&payload.type==='verification'}
export function notificationIdentities(payload){if(!Array.isArray(payload)||payload.length===0||payload.length>1000)throw Error('invalid notification');const ids=new Set();for(const item of payload){const d=item?.data;if(d?.version!=='1'||typeof d.healthUserId!=='string'||!/^[A-Za-z0-9-]{1,63}$/.test(d.healthUserId)||!['UPSERT','DELETE'].includes(d.operation)||typeof d.dataType!=='string'||!Array.isArray(d.intervals))throw Error('invalid notification');ids.add(d.healthUserId)}return [...ids]}
