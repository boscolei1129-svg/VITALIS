"""Run with Python Playwright and Chromium. No connections or account needed."""
import os, pathlib, tempfile, shutil
from playwright.sync_api import sync_playwright
html=pathlib.Path('scripts/VITALIS-Recovery.html').resolve()
with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
 browser=pw.chromium.launch(executable_path=os.getenv('VITALIS_CHROMIUM_EXECUTABLE') or shutil.which('chromium'))
 ctx=browser.new_context(offline=True)
 page=ctx.new_page()
 page.set_default_timeout(4500)
 page.on("pageerror",lambda exc: print(exc))
 requests=[]
 page.on('request',lambda req: requests.append(req.url))
 page.goto(html.as_uri())
 fixture=page.evaluate(r"""async()=>{
 const key=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
 const encoder=new TextEncoder();
 const data=encoder.encode(Array.from({length:10000},(_,i)=>JSON.stringify({synthetic:true,sequence:i,value:i*17%113,time:1700000000+i*60})).join('\n')+'\n');
 const aes=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);
 const enc=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('VITALIS M1 synthetic recovery v1')},aes,data);
 return [Array.from(key),Array.from(new Uint8Array(await new Blob([iv,enc]).arrayBuffer()))]
 }""")
 key,data=map(bytes,fixture)
 a=pathlib.Path(tmp)/'sample.backup'
 k=pathlib.Path(tmp)/'sample.key'
 for width in [390,820,1440]:
  page.set_viewport_size(dict(width=width,height=850))
  for backup,secret,expected in [(data,key,True),(data,bytes(32),False),(data[:-1],key,False),(bytes([data[0]^1])+data[1:],key,False)]:
   a.write_bytes(backup)
   k.write_bytes(secret)
   page.set_input_files('#archive',a)
   page.set_input_files('#secret',k)
   page.click('button')
   page.wait_for_function("()=>!document.querySelector('#secret').disabled")
   assert page.locator('output').get_attribute('data-pass')==str(expected).lower()
   assert page.evaluate("()=>Array.from(document.querySelectorAll('input')).every(i=>!i.files.length)")
   assert page.evaluate('()=>document.documentElement.scrollWidth<=innerWidth')
 assert requests==[html.as_uri()],requests
 browser.close()
 print('PASS offline test, 12 cases, no external requests')
