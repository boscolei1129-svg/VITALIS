import fs from 'node:fs';
import crypto from 'node:crypto';
const paths=['index.html','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png',...fs.readdirSync('dist/assets').map(x=>'assets/'+x)];
const cache='vitalis-shell-'+crypto.createHash('sha256').update(paths.map(p=>fs.readFileSync('dist/'+p)).reduce((a,b)=>Buffer.concat([a,b]),Buffer.alloc(0))).digest('hex').slice(0,12);
fs.writeFileSync('dist/sw.js',`const CACHE=${JSON.stringify(cache)};const FILES=${JSON.stringify(paths)};
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('vitalis-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url),scope=new URL(self.registration.scope);if(e.request.method!=='GET'||u.origin!==scope.origin||!u.pathname.startsWith(scope.pathname))return;const rel=u.pathname.slice(scope.pathname.length);if(e.request.mode==='navigate'&&(rel===''||rel==='index.html')&&!u.search){e.respondWith(fetch(e.request).catch(()=>caches.open(CACHE).then(c=>c.match('index.html'))));return;}if(!u.search&&FILES.includes(rel)){e.respondWith(caches.open(CACHE).then(async c=>(await c.match(rel))||fetch(e.request)));}});
`);
