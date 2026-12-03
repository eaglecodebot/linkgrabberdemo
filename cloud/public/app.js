const $ = id => document.getElementById(id);
let billingRevision=null;
const billingIds={firstName:'billing-first-name',lastName:'billing-last-name',country:'billing-country',postalCode:'billing-postal',checkoutOrigin:'billing-checkout-origin',cardExpiry:'billing-card-expiry'};
let token = sessionStorage.getItem('lg-cloud-token') || '', me = null, users = [], refreshVersion = 0, scriptRequest = 0, scriptMutation = false, displayedScriptId = '';
let catalogRevision=-1,serviceDraft=null,scriptUpdateNotice='';
let noticeTimer=null,noticeDuration=4000,backgroundError='',extensionState=null,captureActive=false,extensionRefresh=null,extensionDownloading=false;
function dismissNotice(){clearTimeout(noticeTimer);noticeTimer=null;$('notice').hidden=true;}
function scheduleNotice(){clearTimeout(noticeTimer);if(!$('notice').hidden)noticeTimer=setTimeout(dismissNotice,noticeDuration);}
function note(message,level='info') {
 const value=String(message),notice=$('notice');
 if(!notice.hidden&&$('notice-text').textContent===value&&notice.dataset.level===level)return;
 clearTimeout(noticeTimer);$('notice-text').textContent=value;
 notice.className=level==='error'?'error':level==='warning'?'warning':'';notice.dataset.level=level;
 notice.setAttribute('role',level==='error'?'alert':'status');notice.hidden=false;
 noticeDuration=level==='error'?8000:level==='warning'?6000:4000;scheduleNotice();
}
$('notice-dismiss').onclick=dismissNotice;
$('notice').onmouseenter=()=>clearTimeout(noticeTimer);
$('notice').onmouseleave=scheduleNotice;
$('notice').onfocusin=()=>clearTimeout(noticeTimer);
$('notice').onfocusout=event=>{if(!$('notice').contains(event.relatedTarget))scheduleNotice();};
function el(tag, text) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; }
function action(text, fn) { const b = el('button', text); b.onclick = run(fn); return b; }
function run(fn) { return async event => { event?.preventDefault(); const b = event?.submitter || (event?.currentTarget?.tagName === 'BUTTON' ? event.currentTarget : null); if (b) b.disabled = true; try { await fn(); } catch (e) { note(e.message,'error'); } finally { if (b?.isConnected) b.disabled = false; } }; }
async function request(path, data) {
 const requestToken=token;
 const r=await fetch('/api/'+path,{headers:{Authorization:'Bearer '+requestToken,...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 if(!r.ok){const b=await r.json();if(r.status===401&&path!=='login'&&token===requestToken){signOut();note(b.error||'Please log in again.','error');}const e=new Error(b.error||'Request failed.');e.status=r.status;e.scriptStatus=b.scriptStatus;throw e;}return r;
}
async function api(path,data){return (await request(path,data)).json();}
function clearScript(){captureActive=false;$('download-extension').disabled=true;displayedScriptId='';$('console-script').value='';$('script-area').hidden=true;$('script-area').open=false;$('generate-script').hidden=true;$('download-extension').hidden=true;$('revoke-scripts').hidden=true;if(me)sessionStorage.removeItem('lg-web-script:'+me.id);}
function signOut() {clearBillingInputs();catalogRevision=-1;scriptUpdateNotice='';extensionRefresh=null;extensionState=null;$('extension-update').hidden=true;scriptRequest++;clearScript();$('script-status').hidden=false;$('script-status-title').textContent='Checking script…';$('script-status-reason').textContent='';$('regenerate-script').hidden=true;$('retry-script-status').hidden=true;token='';me=null;refreshVersion++;sections.reset();$('exports').replaceChildren();sessionStorage.removeItem('lg-cloud-token');$('workspace').hidden=true;$('login-card').hidden=false;$('auth-loading').hidden=true;$('logout').hidden=true;}
function renderScriptStatus(status){
 const active=status.status==='active',extensionAllowed=active||status.extensionAllowed;captureActive=extensionAllowed;$('download-extension').disabled=!active||extensionDownloading;
 $('script-status').hidden=active;$('retry-script-status').hidden=true;
 if(!active){clearScript();$('script-status-title').textContent=status.status==='missing'?'Generate your private script':status.code==='service-matcher-update'?'Console script update required':'Script revoked · replacement required';$('script-status-reason').textContent=status.reason;}
 $('regenerate-script').hidden=!status.canRegenerate;
 $('regenerate-script').textContent=status.status==='missing'?'Generate script':'Regenerate script';
 if(extensionAllowed){captureActive=true;$('download-extension').hidden=false;$('download-extension').disabled=extensionDownloading;$('revoke-scripts').hidden=false;}
 if(status.code==='service-matcher-update'&&scriptUpdateNotice!==status.code){scriptUpdateNotice=status.code;note('New services are enabled. Regenerate your console script once, or use the updated extension.','warning');}
 if(active){$('download-extension').hidden=false;$('generate-script').hidden=false;$('revoke-scripts').hidden=false;}
 renderExtensionRelease();
}
function unavailableScript(message){clearScript();$('script-status').hidden=false;$('script-status-title').textContent='Script unavailable';$('script-status-reason').textContent=message;$('regenerate-script').hidden=true;$('retry-script-status').hidden=false;}
async function checkScript(){
 if(!me||scriptMutation)return;
 const ownRequest=++scriptRequest,session=token;
 try{
  const {scriptStatus}=await api('capture-script/status');
  if(ownRequest!==scriptRequest||session!==token||!me)return;
  renderScriptStatus(scriptStatus);
  if(scriptStatus.status==='active'&&displayedScriptId!==scriptStatus.scriptId){
   const data=await api('capture-script');
   if(ownRequest===scriptRequest&&session===token&&me)showScript(data);
  }
 }catch(e){
  if(ownRequest!==scriptRequest||session!==token||!me)return;
  if(e.scriptStatus)renderScriptStatus(e.scriptStatus);else unavailableScript(e.message);
 }
}
async function changeScript(fn){if(scriptMutation)return;scriptMutation=true;scriptRequest++;try{await fn();}finally{scriptRequest++;scriptMutation=false;}}
function params() { const p = new URLSearchParams({ status: $('status').value, q: $('search').value }); if (me?.role === 'admin' && $('history-user').value) p.set('userId', $('history-user').value); return p; }
const date = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST';
const sections = createLinkSections({ container: $('link-sections'), load: p => api('links?' + p),
  copy: async rows => { await navigator.clipboard.writeText(rows.map(r => r.url).join('\n')); note(rows.length + ' URLs copied.'); },
  exportSection: (service, format) => exportLinks(service, format), date, onError: message=>note(message,'error') });
function saveFile(blob,filename){const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function download(item){saveFile(new Blob([item.text??(item.urls.join('\r\n')+'\r\n')],{type:'text/plain;charset=utf-8'}),item.filename);}
async function downloadExcel(path,data){const response=await request(path,data);const filename=response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]||'Decoded_Links.xlsx';saveFile(await response.blob(),filename);}
async function renderUsers() {
  if (me.role !== 'admin') return;
  const selected = $('history-user').value || me.id; users = (await api('admin/users')).users;
  $('users').replaceChildren(); $('history-user').replaceChildren(); $('reset-user').replaceChildren();
  for (const u of users) {
    $('history-user').add(new Option(u.name + ' (' + u.username + ')', u.id));
    if (u.role === 'user') $('reset-user').add(new Option(u.username, u.id));
    const row = el('div'); row.className = 'profile-item'; const info = el('div'); info.append(el('strong', u.name + ' · ' + u.username), el('small', u.active ? ' Active' : ' Disabled'));
    const controls = el('div'); controls.className = 'row'; controls.append(action('View history', async () => { $('history-user').value = u.id; refreshVersion++; sections.reset(); $('exports').replaceChildren(); await refresh(); }));
    controls.append(action('Revoke script',async()=>{await api('admin/users/revoke-script',{id:u.id});if(u.id===me.id){scriptRequest++;await checkScript();}note('Capture scripts revoked for '+u.username+'. The user must click Regenerate script.','success');}));
    if (u.role === 'user') controls.append(action(u.active ? 'Disable' : 'Enable', async () => { await api('admin/users/update', { id: u.id, active: !u.active }); await renderUsers(); }));
    row.append(info, controls); $('users').append(row);
  }
  $('history-user').value = selected; if (!$('history-user').value) $('history-user').value = me.id;
}
function renderSettings(settings, editForm = false) {
 sections.setServices(settings.historyServices||settings.availableServices);
 sections.setEnabledServices(settings.enabledServices);
 renderServiceSwitches(settings,editForm);
 $('configured-page').textContent=settings.configured?settings.pagePattern:'The administrator must configure the main webpage.';
 $('configured-services').textContent=settings.enabledServices.length?settings.enabledServices.join(', '):'Capture paused — no services enabled';
 if(editForm&&me?.role==='admin'){
  $('page-pattern').value=settings.pagePattern;
  for(const input of document.querySelectorAll('input[name="service"]'))input.checked=settings.enabledServices.includes(input.value);
 }
}
async function enter() {
 me=(await api('me')).user;
 $('login-card').hidden=true; $('auth-loading').hidden=true; $('workspace').hidden=false; $('logout').hidden=false;
 $('welcome').textContent='Signed in as '+me.name;
 $('capture-owner').textContent='Saving to: '+me.username;
 $('billing-owner').textContent='Saved for: '+me.username;
 await loadBilling().catch(e=>{$('billing-state').textContent=e.message;});
 $('admin').hidden=me.role!=='admin'; $('history-user').hidden=me.role!=='admin';
 renderSettings((await api('settings')).settings,true);
 if(me.role==='admin'){renderWorkflowSettings((await api('workflow-settings')).workflowUrls);await loadServiceCatalog();}
 sessionStorage.removeItem('lg-web-script:'+me.id);
 await checkScript();
 if(!me)return;await renderUsers();await refresh();
}
function showScript(data){renderScriptStatus(data.scriptStatus);displayedScriptId=data.scriptId;$('console-script').value=data.script;$('script-area').hidden=false;}
$('settings-form').onsubmit=run(async()=>{
 const enabledServices=[...document.querySelectorAll('input[name="service"]:checked')].map(input=>input.value);
 await api('settings',{pagePattern:$('page-pattern').value,enabledServices});
 renderSettings((await api('settings')).settings,true);
 note('Capture settings saved for all users. Current capture clients use the changes automatically. Older matchers receive an update prompt when needed.','success');
});
async function copyMine(){
 const session=token,request=++scriptRequest;
 try{
  const data=await api('capture-script');if(request!==scriptRequest||session!==token||!me)return;showScript(data);
  try{await navigator.clipboard.writeText(data.script);note('Your permanent script is copied. Check Saving to: '+data.owner.username+' on the source page.','success');}
  catch{$('script-area').open=true;$('console-script').focus();$('console-script').select();throw new Error('Script selected. Press Ctrl+C to copy it.');}
 }catch(e){if(session===token&&me){if(e.scriptStatus)renderScriptStatus(e.scriptStatus);else if(e.status)unavailableScript(e.message);}throw e;}
}
$('generate-script').onclick=run(copyMine);
$('retry-script-status').onclick=run(checkScript);
$('regenerate-script').onclick=run(()=>changeScript(async()=>{
 clearScript();const session=token;const data=await api('capture-script/regenerate',{});if(session!==token||!me)return;
 showScript(data);note('Script ready. Click Copy my script.','success');
}));
$('revoke-scripts').onclick=run(()=>changeScript(async()=>{
 await api('capture-scripts/revoke',{});clearScript();const {scriptStatus}=await api('capture-script/status');renderScriptStatus(scriptStatus);note('All your capture scripts have been revoked.','success');
}));
$('import-capture').onclick=run(async()=>{const raw=$('manual-capture').value.trim();if(!/^LG_WEB_V[456]:/.test(raw))throw new Error('Paste a Link Grabber Web capture packet.');let packet;try{packet=JSON.parse(raw.slice(raw.indexOf(':')+1));}catch{throw new Error('Invalid capture packet.');}
 const data=await api('capture-import',packet);note('Saving to: '+data.result.owner.username+' · '+data.result.message,data.result.level);$('manual-capture').value='';await refresh();});
async function refresh() {
  if (!me) return;
  const ownVersion = ++refreshVersion;
    const settings=await api('settings');
    if(ownVersion!==refreshVersion||!me)return;
    renderSettings(settings.settings);
    if(me.role==='admin'&&catalogRevision!==settings.settings.serviceCatalogRevision)await loadServiceCatalog();
    await refreshExtensionRelease();
    if(ownVersion!==refreshVersion||!me)return;
    const p = params();
    const selected = users.find(u => u.id === $('history-user').value); $('history-title').textContent = selected ? selected.name + ' — links by service' : 'Your links by service';
    const data = await sections.refresh(p);
    if (!data || ownVersion !== refreshVersion || !me) return;
    $('count').textContent = data.total + ' matching links';
    const history = await api('exports?' + p);
    if (ownVersion !== refreshVersion || !me) return;
    $('exports').replaceChildren();
    for (const item of history.exports) { const row = el('div'); row.className = 'profile-item'; row.append(el('span', item.filename + ' · ' + item.count + ' links · ' + date(item.createdAt)), action('Download again', async () => { const q = params(); q.set('id', item._id); if(item.format==='xlsx')await downloadExcel('exports/get?'+q);else download((await api('exports/get?' + q)).export); })); $('exports').append(row); }
}
$('login').onsubmit = run(async () => { const r = await api('login', { username: $('username').value, password: $('password').value }); $('password').value = ''; token = r.token; sessionStorage.setItem('lg-cloud-token', token); dismissNotice();await enter(); });
$('logout').onclick = run(async () => { await api('logout', {}); signOut(); });
$('create-user').onsubmit = run(async () => { await api('admin/users', { username: $('new-username').value, name: $('new-name').value, password: $('create-password').value }); $('create-password').value = ''; $('new-username').value = ''; $('new-name').value = ''; await renderUsers(); note('User created.'); });
$('reset-password').onsubmit = run(async () => { await api('admin/users/update', { id: $('reset-user').value, password: $('reset-value').value }); $('reset-value').value = ''; note('Password reset. Earlier sessions and capture scripts are revoked. The user must log in and click Regenerate script.'); });
$('change-password').onsubmit = run(async () => { await api('password', { currentPassword: $('current-password').value, password: $('new-password').value }); $('current-password').value = ''; $('new-password').value = ''; signOut(); note('Password changed. Your capture script was revoked. Log in again, then click Regenerate script.'); });
async function exportLinks(service,format='txt') {
 const p=params();if(service)p.set('service',service);p.set('format',format);
 if(format==='xlsx')await downloadExcel('exports',Object.fromEntries(p));else download((await api('exports',Object.fromEntries(p))).export);
 await refresh();note((service||'Combined')+' '+(format==='xlsx'?'Excel':'TXT')+' prepared. Saved links remain available in history.');
}
$('export').onclick=run(()=>exportLinks());
$('export-excel').onclick=run(()=>exportLinks('', 'xlsx'));
for (const id of ['history-user','status']) $(id).onchange = run(async () => { refreshVersion++; sections.reset(); $('exports').replaceChildren(); await refresh(); });
let timer; $('search').oninput = () => { clearTimeout(timer); timer = setTimeout(run(async () => { sections.reset(); await refresh(); }), 300); };
setInterval(()=>{if(me)refresh().then(()=>{backgroundError='';}).catch(e=>{if(backgroundError!==e.message){backgroundError=e.message;note(e.message,'error');}});},5000);
setInterval(()=>void checkScript(),2000);
window.addEventListener('focus',()=>void checkScript());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkScript();});
async function restoreSession(){
 $('auth-loading').hidden=false;$('login-card').hidden=true;$('auth-retry').hidden=true;
 $('auth-message').textContent='Checking your session…';
 try{await enter();}catch(e){
  if(!token){note(e.message,'error');return;}
  if(me){note(e.message,'error');return;}
  $('auth-message').textContent='Could not check your session. Try again when connected.';
  $('auth-retry').hidden=false;
 }
}
$('auth-retry').onclick=run(restoreSession);
if(token)void restoreSession();else signOut();

function renderWorkflowSettings(values){
 for(const [field,id] of [['startUrl','workflow-start-url'],['step2StartUrl','workflow-step2-start-url'],['step2SecondUrl','workflow-step2-second-url']])$(id).value=values[field]||'';
 $('workflow-trial-alternates').value=(values.trialAlternateUrls||[]).join('\n');
}
$('workflow-settings-form').onsubmit=run(async()=>{
 await api('workflow-settings',{startUrl:$('workflow-start-url').value,step2StartUrl:$('workflow-step2-start-url').value,step2SecondUrl:$('workflow-step2-second-url').value,trialAlternateUrls:$('workflow-trial-alternates').value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean)});
 renderWorkflowSettings((await api('workflow-settings')).workflowUrls);
 note('Workflow URLs saved. Extensions use them on their next workflow start. Trial alternates require extension v1.10+.','success');
});
function renderExtensionRelease(){
 const state=extensionState;$('extension-update').hidden=!state||state.downloaded;
 $('download-extension').textContent=state&&!state.downloaded?'Update & download extension':'Download my extension';
 if(!state)return;
 $('extension-update-title').textContent='Extension v'+state.release.version+' available';
 $('extension-update-text').textContent='Download your personal update, replace the files in your installed extension folder, then press Reload on the browser extensions page.';
 $('download-extension').disabled=!captureActive||extensionDownloading;
 if(!captureActive)$('extension-update-text').textContent+=' Generate or regenerate your capture script first to enable the download.';
 $('extension-release-admin').textContent='Current extension version: '+state.release.version+'. Users receive one notification for each changed release.';
}
async function refreshExtensionRelease(){
 if(extensionRefresh)return extensionRefresh;
 const session=token;
 const pending=(async()=>{
  const data=await api('extension-release');if(session!==token||!me)return;
  extensionState=data;renderExtensionRelease();
  if(data.notify&&!data.downloaded&&$('notice').hidden){
   const claim=await api('extension-release/seen',{releaseId:data.release.id});
   if(session===token&&me&&claim.notify)note('Extension v'+data.release.version+' is available. Use Update & download extension in your capture setup.');
  }
 })();extensionRefresh=pending;
 try{await pending;}finally{if(extensionRefresh===pending)extensionRefresh=null;}
}
async function downloadMyExtension(){
 if(extensionDownloading)return;extensionDownloading=true;renderExtensionRelease();
 try{
 const session=token,response=await request('extension-download');
 const filename=response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]||'Private_Workflow.zip',releaseId=response.headers.get('X-Extension-Release');
 const blob=await response.blob();if(session!==token||!me)return;
 saveFile(blob,filename);
 if(releaseId)await api('extension-download/confirm',{releaseId});
 await refreshExtensionRelease();
 note('Your personal extension downloaded. Replace its installed files and press Reload on the browser extensions page.','success');
 }finally{extensionDownloading=false;renderExtensionRelease();}
}
$('download-extension').onclick=run(downloadMyExtension);

function renderServiceSwitches(settings,editForm){
 const container=$('capture-service-switches'),names=settings.availableServices;
 const existing=new Map([...container.querySelectorAll('input')].map(n=>[n.value,n.checked]));
 if(JSON.stringify([...existing.keys()])!==JSON.stringify(names)||editForm){
  container.replaceChildren(...names.map(name=>{const label=el('label');label.className='check';const input=el('input');input.type='checkbox';input.name='service';input.value=name;input.checked=!editForm&&existing.has(name)?existing.get(name):settings.enabledServices.includes(name);label.append(input,document.createTextNode(name));return label;}));
 }
}
async function loadServiceCatalog(){
 if(me?.role!=='admin')return;
 const {catalog}=await api('admin/services');catalogRevision=catalog.revision;
 $('service-catalog').replaceChildren(...catalog.services.map(item=>{
  const row=el('div');row.className='profile-item';const info=el('div');
  const rule=item.rule;info.append(el('strong',item.name+(item.removed?' · removed':'')),el('small',rule.hosts.join(', ')+(rule.exactPath!==undefined?' · '+rule.exactPath:'')+' · parameters: '+(rule.queryAll||rule.queryAny||[]).join(', ')));
  row.append(info,action(item.removed?'Restore':'Remove',()=>modifyService(item.removed?'restore':'remove',item.name)));return row;
 }));
}
async function modifyService(kind,name){
 const result=await api('admin/services',{action:kind,name,revision:catalogRevision,...(kind==='add'?{sampleUrl:$('service-sample').value}:{})});
 renderSettings(result.settings,true);await loadServiceCatalog();await refresh();await checkScript();
 note(kind==='remove'?'Service removed. Its saved history remains available.':kind==='restore'?'Service restored and enabled.':'Service added and enabled. Users with current capture clients need no new script or extension.','success');
 if(kind==='add'){$('service-name').value='';$('service-sample').value='';serviceDraft=null;$('service-preview').hidden=true;}
}
$('service-form').onsubmit=run(async()=>{
 const name=$('service-name').value,sampleUrl=$('service-sample').value;
 const {draft}=await api('admin/services/preview',{name,sampleUrl});if(name!==$('service-name').value||sampleUrl!==$('service-sample').value)return;serviceDraft=draft;
 $('service-preview-text').textContent=draft.name+' → '+draft.preview.host+draft.preview.path+' · required parameters: '+(draft.preview.requiredParameters.join(', ')||'none');$('service-preview').hidden=false;
});
for(const id of ['service-name','service-sample'])$(id).oninput=()=>{serviceDraft=null;$('service-preview').hidden=true;};
$('add-service').onclick=run(async()=>{if(!serviceDraft)throw new Error('Preview the service first.');await modifyService('add',serviceDraft.name);});

function clearBillingInputs(){billingRevision=null;for(const id of [...Object.values(billingIds),'billing-card-number','billing-test-security'])$(id).value='';$('billing-clear').hidden=true;$('billing-state').textContent='Loading your saved profile…';}
function renderBilling(profile){
 billingRevision=profile.revision;
 for(const [field,id] of Object.entries(billingIds))$(id).value=profile[field]||'';
 $('billing-card-number').value='';$('billing-test-security').value='';$('billing-demo').checked=profile.configured?!!profile.demoMode:true;
 $('billing-test-security').disabled=!$('billing-demo').checked;
 $('billing-test-security').placeholder=profile.hasSavedTestSecurity?'Leave blank to keep the saved demo code':'Enter the test security code';
 $('billing-clear').hidden=!profile.configured;
 $('billing-state').textContent=profile.configured?'Saved card ending '+profile.cardLast4+' · last updated '+date(profile.updatedAt):'No billing profile saved yet.';
}
async function loadBilling(){
 const session=token,data=await api('billing');if(session!==token||!me)return;
 renderBilling(data.profile);
 if(!data.profile.checkoutOrigin){try{const {workflowUrls}=await api('workflow-settings');if(session===token&&me&&workflowUrls.startUrl)$('billing-checkout-origin').value=new URL(workflowUrls.startUrl).origin;}catch{}}
}
$('billing-form').onsubmit=run(async()=>{
 const session=token,payload=Object.fromEntries(Object.entries(billingIds).map(([field,id])=>[field,$(id).value]));payload.cardNumber=$('billing-card-number').value;payload.revision=billingRevision;payload.demoMode=$('billing-demo').checked;if(payload.demoMode)payload.cardSecurity=$('billing-test-security').value;
 const data=await api('billing',payload);if(session!==token||!me)return;
 renderBilling(data.profile);note('Your billing details are saved. The next Trial run uses them automatically.','success');
});
$('billing-reload').onclick=run(loadBilling);
$('billing-clear').onclick=run(async()=>{const session=token,data=await api('billing/clear',{revision:billingRevision});if(session===token&&me){renderBilling(data.profile);note('Your saved billing profile was cleared.','success');}});

$('billing-demo').onchange=()=>{$('billing-test-security').disabled=!$('billing-demo').checked;if(!$('billing-demo').checked)$('billing-test-security').value='';};
