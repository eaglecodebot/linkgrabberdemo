import {hostPattern, validateConfig, workflowConfig, ACTIVE, BILLING_FIELDS, WORKFLOW_NAMES, NEW_RUN_HINT, usesCardCheckout} from './shared.js';
const $ = id => document.getElementById(id);
let snapshot = null,grabSetup=null,grabSetupError='',billingInfo=null,billingError='';
const stoppedMessage = `Stopped. ${NEW_RUN_HINT}`;
const workflowButtons = [['start',1],['start2',2],['startSales',3]];
const names = {running: 'Running', paused: 'Paused', needs_access: 'Website access needed', needs_payment_frame:'Card fields need attention', stopped: 'Stopped', error: 'Check this action', finished: 'Final click sent'};
async function send(type, payload = {}) { const result = await chrome.runtime.sendMessage({type, ...payload}); if (result?.error) throw new Error(result.error); return result; }
function showError(message) { $('error').textContent = message; $('error').hidden = !message; }
async function render() {
  snapshot = await send('GET_STATUS'); const {run, config} = snapshot;
  $('version').textContent = snapshot.version ? `· v${snapshot.version}` : '';
  $('workflowTitle').textContent = run && run.status !== 'stopped' ? WORKFLOW_NAMES[run.config.workflowNumber || 1] : 'Your workflows';
  $('status').textContent = run?.status === 'finished' && run.config.steps[run.index].action === 'reveal' ? 'QR code ready' : names[run?.status] || 'Ready';
  const total = run?.config.steps.length || config.steps.length;
  const waitingForNext = run && ['observing', 'dispatching'].includes(run.phase) && !run.config.steps[run.index].final;
  $('counter').textContent = run ? `${waitingForNext ? 'Waiting for action ' : 'Action '}${Math.min(run.index + (waitingForNext ? 2 : 1), total)} / ${total}` : '';
  $('progress').max = total; $('progress').value = run?.status === 'finished' ? total : run?.index || 0;
  $('message').textContent = run?.status === 'stopped' ? stoppedMessage : run?.message || (config.startUrl || config.step2StartUrl ? NEW_RUN_HINT : 'Set your private workflow URLs in Settings or workflow.json.');
  for(const [id] of workflowButtons){$(id).hidden=ACTIVE.has(run?.status);$(id).disabled=false;}
  const {grabRun}=await send('GET_GRAB_STATUS');
  $('grab-links').hidden=ACTIVE.has(run?.status);$('grab-links').disabled=grabRun?.status==='running';
  if(grabRun?.status==='running')for(const [id] of workflowButtons)$(id).disabled=true;
  $('grab-status').textContent=grabRun?.message||grabSetupError||(grabSetup?'Saving links to '+grabSetup.owner.username+'.':'Checking capture connection…');
  $('grab-status').dataset.level=grabRun?.level||'info';
  $('start2').hidden = ACTIVE.has(run?.status); $('start2').disabled = grabRun?.status==='running';
  const managed=config.managedBilling;
  $('trial-security').hidden=!managed||ACTIVE.has(run?.status);
  if(managed&&!ACTIVE.has(run?.status)&&!billingInfo)$('start').disabled=true;
  const autoSecurity=!!billingInfo?.hasSavedTestSecurity;
  $('trial-security-code').hidden=autoSecurity;$('trial-security-label').hidden=autoSecurity;
  $('billing-hint').textContent=billingInfo?'Using saved '+(autoSecurity?'demo ':'')+'card ending '+billingInfo.cardLast4+(autoSecurity?'. The saved test security code is filled automatically.':'. Enter the security code for this run.'):billingError||'Checking your saved billing details…';
  $('pause').hidden = run?.status !== 'running';
  $('resume').hidden = !['paused','needs_payment_frame'].includes(run?.status);
  $('resume').textContent = run?.status === 'needs_payment_frame' ? 'Retry card fields' : 'Resume';
  $('allow').hidden = run?.status !== 'needs_access'; $('stop').hidden = !ACTIVE.has(run?.status);
  $('cardSaved').hidden = run?.status !== 'needs_payment_frame';
  const step = run?.config.steps[run.index];
  $('retry').hidden = run?.status !== 'error' || ((step?.noRepeat || (step?.final && step.action === 'click')) && run.phase !== 'waiting');
  $('log').replaceChildren(...[...(run?.log || [])].reverse().slice(0, 12).map(entry => { const li = document.createElement('li'); const message = entry.message === 'Stopped. Press Start for a new run.' ? stoppedMessage : entry.message === 'Workflow updated. Press Start to use the new captured steps.' ? `Workflow updated. ${NEW_RUN_HINT}` : entry.message; li.textContent = `${new Date(entry.at).toLocaleTimeString()} · ${message}`; return li; }));
}
function action(id, fn) { $(id).addEventListener('click', async () => { showError(''); try { await fn(); await render(); } catch (e) { try{await loadBillingInfo();await render();}catch{}showError(e.message); } }); }
async function ensureWebsiteAccess(origins,message){
  const access={origins:[...new Set(origins.map(hostPattern))]};
  if(await chrome.permissions.contains(access))return;
  if(!await chrome.permissions.request(access))throw new Error(message);
}
async function startWorkflow(workflowNumber) {
  const cfg = workflowConfig(snapshot.config, workflowNumber, snapshot.run);
  if(snapshot.config.managedWorkflowUrls&&snapshot.config.workflowConfigError)throw new Error('Cannot load the admin workflow URLs: '+snapshot.config.workflowConfigError);
  if(cfg.managedBilling&&usesCardCheckout(cfg)){if(!billingInfo)throw new Error(billingError||'Save your billing details in your web panel first.');cfg.trialBilling=Object.fromEntries(BILLING_FIELDS.map(key=>[key,billingInfo[key]]));cfg.trialCheckoutOrigin=billingInfo.checkoutOrigin;}
  if (!cfg.startUrl || ([2,3].includes(workflowNumber) && !cfg.secondUrl)) throw new Error(`Set ${workflowNumber === 1 ? 'the Trial URL' : 'both Cancel & Refund URLs'} in Settings or workflow.json first.`);
  const origins = validateConfig(cfg);
  if (usesCardCheckout(cfg) && !cfg.managedBilling && (!snapshot.hasCard || BILLING_FIELDS.some(key => !cfg.trialBilling?.[key]?.trim()))) {
    throw new Error('Enter your billing and card details in Settings before starting Trial.');
  }
  await ensureWebsiteAccess(origins,'Allow website access to run this workflow.');
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  const cardSecurity=cfg.managedBilling&&usesCardCheckout(cfg)&&!billingInfo?.hasSavedTestSecurity?$('trial-security-code').value:undefined;
  if(cfg.managedBilling&&usesCardCheckout(cfg)&&!billingInfo?.hasSavedTestSecurity&&!/^\d{3,4}$/.test(cardSecurity||''))throw new Error('Enter the security code for this Trial run.');
  try{await send('START', {tabId: tab?.id, workflowNumber,...(cardSecurity?{cardSecurity}:{}),...(cfg.managedBilling&&usesCardCheckout(cfg)?{billingRevision:billingInfo.revision}:{})});}finally{$('trial-security-code').value='';}
  window.close();
}
for(const [id,number] of workflowButtons)action(id,()=>startWorkflow(number));
action('grab-links',async()=>{
  if(!grabSetup){try{grabSetup=await send('GET_GRAB_SETUP');grabSetupError='';}catch(e){grabSetupError=e.message;throw e;}}
  await ensureWebsiteAccess([grabSetup.settings.pagePattern],'Allow website access to grab links.');
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  await send('GRAB_LINKS',{tabId:tab?.id});window.close();
});
for (const [id, type] of [['pause','PAUSE'], ['resume','RESUME'], ['stop','STOP'], ['retry','RETRY']]) action(id, () => send(type));
action('allow', async () => {
  await ensureWebsiteAccess(snapshot.run.pendingOrigins||[snapshot.run.blockedOrigin],'Access was not granted.');
  await send('ALLOW');
});
action('cardSaved', () => send('CARD_SAVED_MANUALLY'));
action('settings', () => chrome.runtime.openOptionsPage());
action('diagnostics', async () => {
  const {diagnostics} = await send('DIAGNOSTICS');
  const url = URL.createObjectURL(new Blob([JSON.stringify(diagnostics, null, 2)], {type: 'application/json'}));
  const link = document.createElement('a'); link.href = url; link.download = 'workflow_diagnostics.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
});
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && (changes.run || changes.settings || changes.grabRun)) render().catch(e => showError(e.message)); });
render().then(()=>loadBillingInfo()).then(()=>render()).catch(e=>showError(e.message));

async function loadBillingInfo(){if(!snapshot?.config.managedBilling)return;try{billingInfo=(await send('GET_BILLING_SETUP')).profile;billingError='';}catch(e){billingInfo=null;billingError=e.message;}}
send('GET_GRAB_SETUP').then(data=>{grabSetup=data;grabSetupError='';return render();}).catch(e=>{grabSetupError=e.message;$('grab-status').textContent=e.message;$('grab-status').dataset.level='error';});
