// AES-256-GCM with distinct HKDF-derived encryption and identity-MAC keys.
// Key is a user-provisioned server-only 32-byte base64 secret. Ciphertexts are versioned.
const encoder=new TextEncoder(),decoder=new TextDecoder();
export const hex=(b:ArrayBuffer|Uint8Array)=>Array.from(b instanceof Uint8Array?b:new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const unb64=(s:string)=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),x=>x.charCodeAt(0));
export const randomState=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
export async function digest(s:string){return hex(await crypto.subtle.digest('SHA-256',encoder.encode(s)))}
export async function makeKeys(raw:string){
 const bytes=unb64(raw);if(bytes.length!==32)throw Error('invalid key');
 const root=await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveKey']);
 const derive=(info:string)=>({name:'HKDF',hash:'SHA-256',salt:encoder.encode('VITALIS google oauth v1'),info:encoder.encode(info)});
 const aes=await crypto.subtle.deriveKey(derive('AES-GCM'),root,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const mac=await crypto.subtle.deriveKey(derive('identity HMAC'),root,{name:'HMAC',hash:'SHA-256',length:256},false,['sign']);
 return {aes,mac};
}
type Keys=Awaited<ReturnType<typeof makeKeys>>;
export async function seal(keys:Keys,value:string,aad:string){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(aad)},keys.aes,encoder.encode(value));
 return 'v1.'+b64(iv)+'.'+b64(new Uint8Array(encrypted));
}
export async function unseal(keys:Keys,encrypted:string,aad:string){
 const [v,iv,data,...extra]=encrypted.split('.');if(v!=='v1'||!iv||!data||extra.length)throw Error('invalid ciphertext');
 const nonce=unb64(iv);if(nonce.length!==12)throw Error('invalid nonce');
 return decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:encoder.encode(aad)},keys.aes,unb64(data)));
}
export async function identityTag(keys:Keys,healthId:string){return hex(await crypto.subtle.sign('HMAC',keys.mac,encoder.encode(healthId)))}
