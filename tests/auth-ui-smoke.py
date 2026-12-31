"""Optional browser smoke test against synthetic intercepted Auth/REST only. Build the connected app first. Requires Python Playwright."""
import datetime,json,base64,time,threading,functools,os
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from pathlib import Path
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*_):pass
server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(Path('dist').resolve())))
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}/'
uid='11111111-1111-4111-8111-111111111111'
backup='55555555-5555-4555-8555-555555555555'
fid='33333333-3333-4333-8333-333333333333'
fake_email='synthetic@example.invalid'
def enc(x):return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
def token(aal):return enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'sub':uid,'role':'authenticated','aal':aal,'iat':int(time.time()),'exp':int(time.time())+3600,'amr':[{'method':'password','timestamp':int(time.time())}]})+'.'+('A'*43)
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('VITALIS_CHROMIUM_EXECUTABLE') or None,args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--single-process','--no-zygote'])
 offset=(8-datetime.datetime.now(datetime.timezone.utc).hour+11)%24-11
 zone='Etc/GMT'+format(-offset,'+d') if offset else 'UTC'
 context=browser.new_context(timezone_id=zone,viewport={'width':int(os.environ.get('VITALIS_TEST_WIDTH','390')),'height':844},service_workers='block')
 state={'verified':False,'pending':False,'owner':True,'aal':'aal1','owner_reads':0}
 def user():
  result={'id':uid,'aud':'authenticated','role':'authenticated','email':fake_email,'email_confirmed_at':'2026-01-01T00:00:00Z','created_at':'2026-01-01T00:00:00Z','app_metadata':{'provider':'email','providers':['email']},'user_metadata':{},'factors':[{'id':fid,'friendly_name':'VITALIS','factor_type':'totp','status':'verified' if state['verified'] else 'unverified','created_at':'2026-01-01T00:00:00Z','updated_at':'2026-01-01T00:00:00Z'}] if state['verified'] or state['pending'] else []}
  if state.get('backup'):
   result['factors'].insert(0,dict(result['factors'][0],id=backup,friendly_name='VITALIS backup',status=state['backup']))
  return result
 def session():return {'access_token':token(state['aal']),'refresh_token':'synthetic-refresh-only','expires_in':3600,'token_type':'bearer','user':user()}
 unexpected=[]
 def mock(route):
  request=route.request; path=urlparse(request.url).path; method=request.method
  def respond(data,status=200):
   route.fulfill(status=status,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET, POST, OPTIONS, DELETE','content-type':'application/json'},body=json.dumps(data))
  if method=='OPTIONS':return respond({})
  if path=='/auth/v1/token' and method=='POST':
   state['signedout']=False;state['aal']='aal1';return respond(session())
  if path=='/auth/v1/user' and method=='GET':return respond(user())
  if path=='/auth/v1/factors' and method=='POST':
   if request.post_data_json.get('friendly_name')=='VITALIS backup':
    assert state['aal']=='aal2' and state['owner'] and state['verified']
    state['backup']='unverified'
    return respond({'id':backup,'type':'totp','friendly_name':'VITALIS backup','totp':{'qr_code':'<svg xmlns="http://www.w3.org/2000/svg"></svg>','secret':'BACKUPTESTONLY','uri':'otpauth://totp/mock'}})
   state['pending']=True
   return respond({'id':fid,'type':'totp','friendly_name':'VITALIS','totp':{'qr_code':'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" fill="white"/></svg>','secret':'SYNTHETICSETUPKEY','uri':'otpauth://totp/mock'}})
  if path.endswith('/challenge') and method=='POST':
   return respond({'id':'44444444-4444-4444-8444-444444444444','type':'totp','expires_at':int(time.time())+300})
  if path.endswith('/verify') and method=='POST':
   expected='654321' if backup in path else '123456'
   if (request.post_data_json or {}).get('code')!=expected:return respond({'message':'bad code','code':'mfa_verification_failed'},400)
   if backup in path:state['backup']='verified'
   state['verified']=True;state['pending']=False;state['aal']='aal2';return respond(session())
  if path=='/rest/v1/rpc/vitalis_storage_bytes':
   assert state['owner'] and state['aal']=='aal2'
   return respond(None if state.get('no_usage') else 14000000)
  if path=='/rest/v1/app_owner' and method=='GET':
   state['owner_reads']+=1
   return respond([{'user_id':uid}] if state['aal']=='aal2' and state['owner'] else [])
  if path=='/functions/v1/vitalis-google-health' and method=='POST':
   assert state['aal']=='aal2' and state['owner']
   action=(request.post_data_json or {}).get('action')
   if action=='session_check':
    assert request.headers['authorization'].startswith('Bearer ')
    if state.get('signedout'):return respond({'error':'Owner MFA required'},401)
    return respond({'live':True})
   if action=='sleep_week':
    assert request.post_data_json.get('zone')
    if state.get('denied_week'):return respond({'error':'Owner MFA required'},401)
    days=[dict(date=f'2026-12-{i}',vitals={},conflicts=[],sessions=[]) for i in range(25,32)]
    if state.get('today_test'):
     for j,day in enumerate(days):
      day['date']=(datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=offset))).date()-datetime.timedelta(days=6-j)).isoformat()
    if state.get('sleep_failed'):return respond(dict(zone=request.post_data_json['zone'],days=days,failed=['sleep'],sleepIssues=['summary']))
    days[1]['vitals']={'hrv':42.5}
    days[-1].update(vitals={'hrv':46.5},sessions=[dict(start='2026-12-30T23:00:00Z',end='2026-12-31T07:00:00Z',main=True,nap=False,asleep=431,minuteSource='summary',listMinutes=430,segments=[[0,600000,'LIGHT'],[600000,800000,'REM'],[1000000,28800000,'DEEP']],brief=[[20000,30000,'BRIEF']],stages={'REM':90,'LIGHT':270,'DEEP':71})])
    if state.get('today_test') and state.get('today_changed'):days[-1]['vitals']['rest']=59
    if state.get('full_stages'):
     days[-1]['sessions'][0]['segments']=[[0,25890000,'LIGHT'],[25890000,28800000,'AWAKE']]
     for i in range(3):
      days[i]['vitals']={'hrv':40+i}
     if state.get('corrected'):days[1]['vitals']['hrv']=55
     return respond(dict(zone=request.post_data_json['zone'],days=days,failed=[]))
    return respond(dict(zone=request.post_data_json['zone'],days=days,failed=['oxygen']))
   if action=='synthetic_export':
    fixture=''.join(json.dumps(dict(synthetic=True,sequence=i,value=(i*17)%113,time=1700000000+i*60),separators=(',',':'))+chr(10) for i in range(10000))
    return route.fulfill(status=200,headers={'access-control-allow-origin':'*','content-type':'text/plain; charset=utf-8'},body=fixture)
   if action=='status':return respond({'sizing_chunks':[dict(sample_day='2026-01-0'+str(i),total_chunks=9,complete_chunks=9,partial_chunks=0,pending_chunks=0,records=40000,response_bytes=24000000) for i in range(1,4)],'configured':True,'connected':False,'ingestion_enabled':False})
   if action=='start':return respond({'authorization_url':'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic','expires_in':600})
  if path=='/auth/v1/logout' and method=='POST':state['signedout']=True;return route.fulfill(status=204,headers={'access-control-allow-origin':'*'})
  unexpected.append((method,path));return respond({'message':'unexpected synthetic endpoint'},404)
 def restrict(route):
  # No real Auth calls, no third-party network and no real credentials.
  req=route.request.url
  if req.startswith(url):return route.continue_()
  if req.startswith('https://epmjdxoqcoefatsufioi.supabase.co/'):return mock(route)
  return route.abort()
 context.route('**/*',restrict)
 context.add_init_script('''window.showDirectoryPicker=async()=>{
 if(window.pickerError)throw new DOMException('fixture',window.pickerError);
 if(window.failWrite)return {getFileHandle:async()=>{throw new DOMException('fixture','QuotaExceededError')}};
 return navigator.storage.getDirectory()};
 const schedule=window.setInterval.bind(window);
 window.setInterval=(f,ms,...args)=>{if(ms===21600000)window.testTick=f;return schedule(f,ms,...args)};''')
 page=context.new_page(); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 def wait_text(t):page.get_by_text(t,exact=False).first.wait_for(timeout=8000)
 def login():
  page.get_by_label('Email',exact=True).fill(fake_email)
  page.get_by_label('Password',exact=True).fill('synthetic-password-only')
  page.get_by_role('button',name='Sign in',exact=True).click()
  wait_text('Verify your identity')
 page.goto(url); login()
 assert state['owner_reads']==0
 assert not page.get_by_text('Private session · live ingestion disabled').is_visible()
 page.get_by_role('button',name='Set up authenticator').click()
 page.get_by_text('Setting up on this device?').click();wait_text('SYNTHETICSETUPKEY')
 page.get_by_label('Authentication code').fill('111111')
 page.get_by_role('button',name='Verify',exact=True).click();wait_text('Verification failed.')
 assert state['owner_reads']==0
 page.get_by_label('Authentication code').fill('123456')
 page.get_by_role('button',name='Verify',exact=True).click();wait_text('Private session · live ingestion disabled')
 assert state['owner_reads']>=1
 page.get_by_role('dialog').wait_for(timeout=11000)
 assert page.locator('.ratings [aria-pressed=true]').count()==0
 page.get_by_role('button',name='Skip today').click()
 state['today_test']=True
 page.get_by_role('button',name='Load sleep & vitals').click()
 wait_text('Main sleep lasted 7h 11m')
 state['today_changed']=True
 page.get_by_role('button',name='Refresh readings').click()
 wait_text('First read')
 wait_text('59 bpm')
 page.get_by_role('button',name='First read').click()
 assert '59 bpm' not in page.locator('.daily').inner_text()
 page.get_by_role('button',name='Latest').click()
 wait_text('59 bpm')
 print('PASS automatic morning prompt, skip, original and latest snapshots')
 page.get_by_role('button',name='Previous day').click()
 wait_text('No verified main sleep')
 page.get_by_role('button',name='Next day').click()
 wait_text('Main sleep lasted 7h 11m')
 if not page.get_by_role('dialog').is_visible():page.get_by_role('button',name='Morning check-in').click()
 wait_text('How are you feeling?')
 assert page.locator('.ratings [aria-pressed=true]').count()==0
 page.get_by_role('button',name='Study',exact=True).click()
 page.get_by_role('button',name='Study readiness 3 of 5').click()
 page.get_by_role('button',name='Daily readiness 4 of 5').click()
 page.get_by_role('button',name='Perceived stress 2 of 5').click()
 page.get_by_role('button',name='Detailed',exact=True).click()
 page.get_by_label('Private note').fill('fixture-not-for-storage')
 assert page.evaluate('document.querySelector("dialog").scrollWidth<=document.querySelector("dialog").clientWidth')
 page.get_by_role('button',name='Save for this session').click()
 wait_text('readiness 4/5 and stress 2/5')
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 page.get_by_role('button',name='Edit check-in').click()
 page.get_by_role('button',name='Daily readiness 4 of 5').click()
 page.get_by_role('button',name='Save for this session').click()
 wait_text('Entry 2')
 assert page.locator('.daily .ring-value').nth(1).inner_text().startswith('—')
 assert page.evaluate('localStorage.length+sessionStorage.length')==0
 page.get_by_role('button',name='Clear this day’s entries').click()
 page.get_by_role('button',name='Clear readings').click()
 assert 'fixture-not-for-storage' not in page.content()
 print('PASS Today, missing and cleared ratings, session revisions, study context and daily navigation')
 state['today_test']=False
 page.locator('nav button:visible').filter(has_text='Sleep').first.click()
 page.get_by_role('button',name='Load my seven days').click()
 wait_text('7h 11m asleep')
 wait_text('89.8%')
 page.locator('.coverage summary').first.click()
 wait_text('Session start · 0 pairs')
 page.locator('.coverage summary').first.click()
 wait_text('46.5 ms')
 wait_text('Median 44.5 ms')
 inspector=page.get_by_role('slider',name='Inspect sleep stages')
 inspector.press('ArrowRight')
 assert 'Brief awakening' in inspector.get_attribute('aria-valuetext')
 inspector.press('ArrowRight')
 inspector.press('ArrowRight')
 assert 'REM' in inspector.get_attribute('aria-valuetext')
 inspector.press('ArrowRight')
 assert 'No stage recorded' in inspector.get_attribute('aria-valuetext')
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 print('PASS stage timeline, brief wake marker and gap')
 page.locator('.compare summary').click()
 page.get_by_label('Hours',exact=True).fill('7')
 page.get_by_label('Minutes',exact=True).fill('11')
 wait_text('matches to the minute')
 wait_text('Google reconciled total · 431 min')
 page.get_by_label('Minutes',exact=True).fill('12')
 wait_text('VITALIS shows 1 min less.')
 wait_text('Timing check unavailable.')
 page.get_by_label('Minutes',exact=True).fill('10')
 wait_text('Your entry matches the raw session.')
 page.locator('.series button').nth(1).click()
 wait_text('No verified sleep session')
 assert page.locator('.series svg line').count()==3
 page.get_by_label('Vital to chart').select_option('2')
 wait_text('No values available')
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 page.locator('.night-bars button').first.click()
 wait_text('No verified sleep session')
 assert '46.5 ms' not in page.content()
 page.get_by_role('button',name='Clear view').click()
 wait_text('Load my seven days')
 state['sleep_failed']=True
 page.get_by_role('button',name='Load my seven days').click()
 wait_text('Sleep unavailable')
 assert '0 of 7 nights' not in page.content()
 assert page.locator('.night-bars i').count()==0
 state['sleep_failed']=False
 state['full_stages']=True
 page.get_by_role('button',name='Refresh',exact=True).click()
 wait_text('7h 11m asleep')
 page.locator('.compare summary').click()
 wait_text('Timed sleep stages · 431 min 30 s')
 page.get_by_label('Hours',exact=True).fill('7')
 page.get_by_label('Minutes',exact=True).fill('12')
 wait_text('Your entry matches the timeline rounded')
 wait_text('+5.5 ms vs earlier median')
 page.locator('.coverage summary').last.click()
 page.locator('.coverage-map button').nth(1).click()
 wait_text('No verified sleep session')
 state['corrected']=True
 page.get_by_role('button',name='Refresh',exact=True).click()
 wait_text('Updated dates')
 wait_text('55 ms')
 assert page.locator('.night-bars button').nth(1).get_attribute('aria-pressed')=='true'
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 state['denied_week']=True
 page.get_by_role('button',name='Refresh',exact=True).click()
 wait_text('Couldn’t load this week')
 assert '55 ms' not in page.content()
 print('PASS history correction, prior median, coverage selection and session denial')
 assert page.evaluate('localStorage.length+sessionStorage.length')==0
 page.locator('nav button:visible').filter(has_text='Today').first.click()
 print('PASS private sleep week, gaps, clear and navigation')
 assert page.get_by_text('Awaiting your rhythm',exact=True).is_visible()
 assert not page.get_by_text('Synthetic preview — not your health data').is_visible()
 assert page.evaluate('localStorage.length')==0
 page.get_by_role('button',name='Settings',exact=True).first.click()
 wait_text('Ready for read-only authorization testing.')
 page.get_by_role('button',name='Check storage').click()
 wait_text('14.00 MB used')
 wait_text('Peak day model · 198.80 MB')
 page.get_by_role('button',name='90 days',exact=True).click()
 wait_text('Keep this import blocked.')
 assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 state['no_usage']=True
 page.get_by_role('button',name='Refresh storage').click()
 wait_text('Storage could not be verified')
 assert '14.00 MB used' not in page.content()
 print('PASS storage projection, ceiling and stale data removal')
 page.get_by_role('button',name='Prepare Google authorization').click()
 link=page.get_by_role('link',name='Continue to Google in a new tab')
 link.wait_for(timeout=8000)
 assert link.get_attribute('href').startswith('https://accounts.google.com/o/oauth2/v2/auth?')
 assert link.get_attribute('rel')=='noopener noreferrer'
 page.get_by_role('button',name='Prepare recovery files').click()
 wait_text('Cloud copy verified')
 import tempfile
 with tempfile.TemporaryDirectory() as folder:
  state['denied_week']=False
  state['full_stages']=True
  state['corrected']=False
  with page.expect_download() as keyfile:page.get_by_role('button',name='Download new weekly key').click()
  keyfile.value.save_as(Path(folder)/'test.vkey')
  page.get_by_label('Open weekly key').set_input_files(Path(folder)/'test.vkey')
  with page.expect_download() as weekfile:page.get_by_role('button',name='Download encrypted week').click()
  weekfile.value.save_as(Path(folder)/'test.vweek')
  assert b'2026-12-31' not in (Path(folder)/'test.vweek').read_bytes()
  for label,name in [('Save test backup','fixture.backup'),('Save test key','fixture.key')]:
   with page.expect_download(timeout=5000) as download:page.get_by_role('button',name=label).click()
   download.value.save_as(Path(folder)/name)
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.get_by_role('button',name='Sign out and verify').click()
  wait_text('Sign-out verified.')
  page.reload();login()
  page.get_by_label('Authentication code').fill('123456')
  page.get_by_role('button',name='Verify',exact=True).click()
  wait_text('Private session · live ingestion disabled')
  page.get_by_role('button',name='Settings',exact=True).first.click()
  page.get_by_label('Open weekly key').set_input_files(Path(folder)/'test.vkey')
  page.get_by_label('Restore weekly file').set_input_files(Path(folder)/'test.vweek')
  wait_text('Saved copy verified and restored')
  start=page.get_by_role('button',name='Choose folder and start')
  for code,notice in [('AbortError','No folder selected'),('NotAllowedError','Folder access unavailable')]:
   page.evaluate('v=>window.pickerError=v',code)
   start.click();wait_text(notice)
   wait_text('Restore verified')
  page.evaluate('window.pickerError=null;window.failWrite=true')
  start.click();wait_text('Insufficient space')
  page.evaluate('window.failWrite=false')
  state['denied_week']=True
  page.get_by_role('button',name='Choose folder and start').click()
  wait_text('Encrypted copy written and restored')
  state['denied_week']=False
  print('PASS cancel, denied folder, full disk and offline first copy')
  page.get_by_role('button',name='Check for changes now').click()
  wait_text('No duplicate written')
  state['corrected']=True
  page.evaluate('window.testTick()')
  wait_text('Changed source dates · 2026-12-26')
  assert page.evaluate('async()=>{let n=0;for await(const f of (await navigator.storage.getDirectory()).keys())n++;return n}')==2
  state['full_stages']=False
  page.get_by_role('button',name='Check for changes now').click()
  wait_text('Incomplete or conflicting read')
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.get_by_role('button',name='Lock and clear backup view').click()
  print('PASS weekly key, saved restore, readback, deduplication, late correction, partial stop')
  page.get_by_label('Test backup',exact=True).set_input_files(Path(folder)/'fixture.backup')
  page.get_by_label('Test key',exact=True).set_input_files({'name':'wrong.key','mimeType':'application/octet-stream','buffer':bytes(32)})
  page.get_by_role('button',name='Verify saved files').click()
  wait_text('Verification failed. Select')
  page.get_by_label('Test key',exact=True).set_input_files(Path(folder)/'fixture.key')
  page.get_by_role('button',name='Verify saved files').click()
  wait_text('Verified all 10,000')
  assert page.evaluate('localStorage.length')==0
  print('PASS local encrypted export, logout denial, fresh sign-in, wrong key rejection, independent restore')
 page.get_by_role('button',name='Add backup authenticator').click()
 wait_text('Keep the original entry')
 page.get_by_label('Backup authentication code').fill('111111')
 page.get_by_role('button',name='Verify backup').click()
 wait_text('Code rejected')
 assert state['backup']=='unverified'
 page.get_by_label('Backup authentication code').fill('654321')
 page.get_by_role('button',name='Verify backup').click()
 wait_text('Two or more authenticators')
 assert state['verified'] and state['backup']=='verified'
 assert 'BACKUPTESTONLY' not in page.content()
 page.reload();login()
 selector=page.get_by_role('combobox',name='Authenticator')
 assert selector.input_value()==fid
 page.get_by_label('Authentication code').fill('111111')
 selector.select_option(label='Backup authenticator')
 assert page.get_by_label('Authentication code').input_value()==''
 page.get_by_label('Authentication code').fill('654321')
 page.get_by_role('button',name='Verify',exact=True).click()
 wait_text('Private session · live ingestion disabled')
 print('PASS secondary enrollment, wrong code, primary default, backup sign-in')
 page.reload();page.get_by_label('Email',exact=True).wait_for(timeout=8000)
 state['owner']=False
 login();assert not page.get_by_role('button',name='Set up authenticator').is_visible()
 page.get_by_label('Authentication code').fill('123456')
 page.get_by_role('button',name='Verify',exact=True).click();wait_text('Access not authorised.')
 assert not page.get_by_text('Private session · live ingestion disabled').is_visible()
 page.get_by_role('button',name='Sign out',exact=True).click();page.get_by_label('Email',exact=True).wait_for(timeout=8000)
 page.get_by_role('button',name='Explore synthetic preview').click();wait_text('Synthetic preview — not your health data')
 assert not errors,errors
 assert not unexpected,unexpected
 print('PASS synthetic mocked browser: AAL1 locked, setup/manual key, bad code rejection, AAL2 owner accepted, no localStorage tokens, reload locks, AAL2 non-owner denied, signout, labelled demo, owner-only Google authorization UI')
 browser.close()
server.shutdown()
