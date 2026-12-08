// State-machine regression tests, no dependencies beyond Node.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import * as shared from '../shared.js';
const defaults = JSON.parse(await fs.readFile(new URL('./fixtures/upi-workflow.json', import.meta.url), 'utf8'));
const cardWorkflow = JSON.parse(await fs.readFile(new URL('../workflow.json', import.meta.url), 'utf8'));
const source = (await fs.readFile(new URL('../background.js', import.meta.url), 'utf8')).replace(/^import .*?;\n/gm, '');
const event = () => ({listeners: [], addListener(fn) { this.listeners.push(fn); }});
function harness(workflow = defaults, startUrl = 'https://private.example/start') {
  const data = {}, session = {}, cfg = {...workflow, startUrl, steps: workflow.steps.map(step => ({...step, context: []}))};
  let chrome, reads = 0, respond = async () => undefined;
  const browsers = new Map();
  let openTabs = [{id: 7, url: cfg.startUrl, active: true}], updates = [], creations = [];
  const clone = value => structuredClone(value);
  function restart() {
    chrome = {
      runtime: {id: 'test', getManifest: () => ({version: '1.2.0'}), getURL: s => `chrome-extension://test/${s}`, onMessage: event(), onStartup: event(), onInstalled: event()},
      storage: {local: {get: async key => { reads++; return {[key]: clone(data[key])}; }, set: async values => Object.assign(data, clone(values)), remove: async key => delete data[key], setAccessLevel: async () => {}},
        session: {get: async key => ({[key]: clone(session[key])}), set: async values => Object.assign(session, clone(values)), remove: async keys => {for (const key of [].concat(keys)) delete session[key];}}},
      permissions: {contains: async () => true},
      scripting: {getRegisteredContentScripts: async () => [], registerContentScripts: async () => {}, executeScript: async () => {}},
      tabs: {get: async id => {const t=openTabs.find(t=>t.id===id);if(!t)throw Error('Tab closed');return t;}, query: async q => openTabs.filter(t=>!q.active||t.active), create: async details => {creations.push(clone(details));const tab={id:Math.max(0,...openTabs.map(t=>t.id))+1,...details};openTabs.push(tab);return tab;}, update: async (id, details) => {updates.push({id,...details});}, sendMessage: async (...args) => respond(...args), onRemoved: event()},
      action: {setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}},
      alarms: {create: async () => {}, clear: async () => {}, onAlarm: event()},
      webNavigation: {...Object.fromEntries(['onCommitted', 'onDOMContentLoaded', 'onCompleted', 'onHistoryStateUpdated', 'onReferenceFragmentUpdated', 'onCreatedNavigationTarget'].map(k => [k, event()])),
        getFrame:async ({frameId})=>browsers.get(frameId), getAllFrames:async()=>[...browsers.values()]}
    };
    const context = vm.createContext({...shared, grabIsRunning:()=>false,grabStatus:async()=>null,grabSetup:async()=>({owner:{username:'test'},settings:{pagePattern:'https://private.example/'}}),startGrab:async()=>({started:true}), chrome, crypto: webcrypto, Date, URL, fetch: async () => ({json: async () => clone(cfg)})});
    vm.runInContext(source, context);
  }
  const ui = {id: 'test', url: 'chrome-extension://test/options.html', tab: {id: 99}, frameId: 0};
  const page = {id: 'test', url: cfg.startUrl, tab: {id: 7}, frameId: 0, documentId: 'document-one'};
  async function send(type, body = {}, sender = ui) { return new Promise(resolve => chrome.runtime.onMessage.listeners[0]({type, ...body}, sender, resolve)); }
  const request = (type, body = {}, sender = page) => send(type, {runId: data.run.id, index: data.run.index, url: cfg.startUrl, ...body}, sender);
  restart();
  return {data, session, cfg, page, ui, restart, send, request, browsers, responder: fn => {respond=fn;}, setTabs: tabs => {openTabs=tabs;}, updates: () => updates, creations: () => creations, startup: () => chrome.runtime.onStartup.listeners[0](), reads: () => reads};
}
function configureStep2(h) {h.cfg.step2StartUrl='https://private.example/subscriptions';h.cfg.step2SecondUrl='https://refund.example/request';}
test('either workflow button starts a fresh run directly after Stop', async () => {
  for (const previous of [1,2]) for (const selected of [1,2]) {
    const h=harness();configureStep2(h);await h.send('START',{workflowNumber:previous,tabId:7});
    const oldId=h.data.run.id;h.data.run.index=4;await h.send('STOP');
    assert.match(h.data.run.message,/Choose Trial, Cancel \(Career\), or Cancel \(Sales\)/);
    assert.ok(!(await h.send('START',{workflowNumber:selected,tabId:7})).error);
    assert.notEqual(h.data.run.id,oldId);assert.equal(h.data.run.index,0);assert.equal(h.data.run.phase,'waiting');
    assert.equal(h.data.run.config.workflowNumber,selected);
  }
});
test('a stopped workflow recovers missing URLs while using current action definitions', async () => {
  for (const number of [1,2]) {
    const h=harness();configureStep2(h);await h.send('START',{workflowNumber:number,tabId:7});
    const savedUrl=h.data.run.config.startUrl,savedSecond=h.data.run.config.secondUrl;
    await h.send('STOP');h.data.run.config.steps=[{id:'obsolete-action'}];h.data.run.config.workflowRevision=0;
    if(number===1)h.cfg.startUrl='';else{h.cfg.step2StartUrl='';h.cfg.step2SecondUrl='';}
    h.restart();assert.ok(!(await h.send('START',{workflowNumber:number,tabId:7})).error);
    assert.equal(h.data.run.config.startUrl,savedUrl);assert.equal(h.data.run.config.secondUrl,savedSecond);
    assert.equal(h.data.run.config.workflowRevision,defaults.workflowRevision);assert.notEqual(h.data.run.config.steps[0].id,'obsolete-action');
    await h.send('STOP');const replacement='https://new.example/start';
    if(number===1)h.cfg.startUrl=replacement;else{h.cfg.step2StartUrl=replacement;h.cfg.step2SecondUrl='https://new.example/refund';}
    h.restart();await h.send('START',{workflowNumber:number,tabId:7});assert.equal(h.data.run.config.startUrl,replacement);
  }
});
test('URL recovery never borrows another workflow or completes a partially changed URL pair', () => {
  const previous={config:{workflowNumber:2,startUrl:'https://old.example/start',secondUrl:'https://old.example/refund'}};
  const missing={...defaults,startUrl:'',step2StartUrl:'',step2SecondUrl:''};
  assert.equal(shared.workflowConfig(missing,1,previous).startUrl,'');
  const partial=shared.workflowConfig({...missing,step2StartUrl:'https://new.example/start'},2,previous);
  assert.equal(partial.startUrl,'https://new.example/start');assert.equal(partial.secondUrl,'');assert.throws(()=>shared.validateConfig(partial),/both Cancel & Refund URLs/);
  assert.equal(shared.workflowConfig(missing,2,{config:{workflowNumber:1,startUrl:'https://old.example/trial'}}).startUrl,'');
});
test('workflow selection isolates actions/URLs and validates both Step 2 URLs', () => {
  const h=harness();configureStep2(h);
  const one=shared.workflowConfig(h.cfg,1),two=shared.workflowConfig(h.cfg,2);
  assert.equal(one.startUrl,h.cfg.startUrl);assert.equal(one.steps[0].id,'premium');assert.equal(one.secondUrl,undefined);
  assert.equal(two.startUrl,h.cfg.step2StartUrl);assert.equal(two.steps[0].action,'prepare');assert.equal(two.steps[6].action,'navigate');
  assert.ok(shared.validateConfig(two).includes('https://refund.example'));
  assert.throws(()=>shared.validateConfig({...two,secondUrl:''}),/both Cancel & Refund URLs/);
  assert.throws(()=>shared.workflowConfig(h.cfg,4),/Cancel \(Sales\)/);
});
test('legacy six-pin defaults expand while private URLs and custom pin lists are preserved', () => {
  const legacy=['110001','110002','110003','110006','110011','110020'];
  const migrated=shared.mergeSettings(defaults,{startUrl:'https://private.example/custom',delhiPincodes:legacy});
  assert.equal(migrated.startUrl,'https://private.example/custom');assert.equal(migrated.delhiPincodes.length,56);assert.equal(new Set(migrated.delhiPincodes).size,56);
  assert.ok(legacy.every(pin=>migrated.delhiPincodes.includes(pin)));
  assert.deepEqual(shared.mergeSettings(defaults,{delhiPincodes:['110001']}).delhiPincodes,['110001']);
});
test('Step 2 opens URL 1 in the selected existing tab and needs both URLs', async () => {
  const h=harness();configureStep2(h);await h.send('START',{workflowNumber:2,tabId:7});
  assert.equal(h.data.run.config.workflowNumber,2);assert.equal(h.data.run.tabId,7);
  assert.deepEqual(h.updates(),[{id:7,url:h.cfg.step2StartUrl,active:true}]);
  const missing=harness();missing.cfg.step2StartUrl='https://private.example/subscriptions';
  assert.match((await missing.send('START',{workflowNumber:2,tabId:7})).error,/both Cancel & Refund URLs/);assert.equal(missing.data.run,undefined);
});
test('optional Step 2 tooltip preparation advances only on the configured first page', async () => {
  const h=harness();configureStep2(h);await h.send('START',{workflowNumber:2,tabId:7});
  h.responder(async(tab,msg)=>msg.type==='DISMISS_CAPTURED'?{ready:true,absent:true}:undefined);
  assert.equal((await h.request('PREPARE_BEFORE')).ready,false);assert.equal(h.data.run.index,0);
  const correct={...h.page,url:h.cfg.step2StartUrl};const result=await h.request('PREPARE_BEFORE',{},correct);
  assert.equal(result.advanced,true);assert.equal(h.data.run.index,1);assert.equal(h.data.run.phase,'waiting');
});
test('URL 2 navigation is saved once and survives a worker restart without replaying cancellation', async () => {
  const h=harness();configureStep2(h);await h.send('START',{workflowNumber:2,tabId:7});
  const idx=h.data.run.config.steps.findIndex(s=>s.action==='navigate');h.data.run.index=idx;h.data.run.openingStart=false;h.restart();
  assert.equal((await h.request('NAVIGATE',{}, {...h.page,tab:{id:999}})).ok,false);
  await h.request('NAVIGATE');const pending=structuredClone(h.data.run.pending);assert.equal(h.data.run.phase,'navigating');
  assert.equal((await h.request('NAVIGATE')).ok,false);assert.equal(h.updates().filter(t=>t.url===h.cfg.step2SecondUrl).length,1);
  h.restart();assert.equal((await h.request('PULL')).task,null);
  const nextPage={...h.page,url:h.cfg.step2SecondUrl,documentId:'second-url-document'};
  const task=(await h.request('PULL',{url:h.cfg.step2SecondUrl},nextPage)).task;assert.equal(task.phase,'navigating');assert.equal(task.next.id,'refund-submit');
  await h.request('OBSERVED',{token:pending.token},nextPage);assert.equal(h.data.run.config.steps[h.data.run.index].id,'refund-submit');
  assert.equal(h.updates().filter(t=>t.url===h.cfg.step2SecondUrl).length,1);
});
test('Step 2 diagnostics identify the workflow and redact both private URLs', async () => {
  const h=harness();configureStep2(h);await h.send('START',{workflowNumber:2,tabId:7});
  const run=h.data.run;run.message=run.config.startUrl+' '+run.config.secondUrl;
  const diagnostics=shared.redactedDiagnostics(run,'1.6.0');assert.equal(diagnostics.workflowStep,2);
  const encoded=JSON.stringify(diagnostics);assert.ok(!encoded.includes(run.config.startUrl));assert.ok(!encoded.includes(run.config.secondUrl));
});
test('Sales and Career use the same saved URLs and permissions with different subscription controls', async () => {
  const h = harness(cardWorkflow);
  const settings = {step2StartUrl: 'https://private.example/subscriptions', step2SecondUrl: 'https://refund.example/sales'};
  const missing = await h.send('START', {workflowNumber: 3});
  assert.match(missing.error, /both Cancel & Refund URLs/);
  assert.ok(!(await h.send('SAVE_SETTINGS', {settings})).error);
  const {run: career} = await h.send('START', {workflowNumber: 2});
  await h.send('STOP');
  const {run: sales} = await h.send('START', {workflowNumber: 3});
  assert.equal(sales.config.startUrl, career.config.startUrl);
  assert.equal(sales.config.secondUrl, career.config.secondUrl);
  assert.deepEqual(sales.allowedOrigins, career.allowedOrigins);
  assert.equal(sales.config.trialBilling, undefined);
  assert.equal(h.session.runCard, undefined);
  assert.equal(career.config.steps.find(step => step.id === 'premium-career').locators[0].text, 'Premium Career');
  assert.equal(sales.config.steps[0].locators[0].text, 'Sales Navigator Core');
  assert.equal(sales.config.steps.at(-1).id, 'refund-submit');
  assert.equal(sales.config.steps.at(-1).final, true);
  assert.deepEqual(h.updates().at(-1), {id: 7, url: settings.step2StartUrl, active: true});
  assert.deepEqual(h.creations(), []);
  const start = {...h.page, url: settings.step2StartUrl};
  const {task} = await h.request('PULL', {url: start.url}, start);
  assert.equal(task.smoothScroll, true);
  assert.equal(task.step.id, 'sales-navigator-core');
  await h.send('STOP');
  const restarted = await h.send('START', {workflowNumber: 3});
  assert.equal(restarted.run.config.workflowNumber, 3);
  assert.notEqual(restarted.run.id, sales.id);
});
test('Sales observes both Continue screens, then opens URL 2 once before Submit', async () => {
  const h = harness(cardWorkflow);
  configureStep2(h);
  h.setTabs([{id: 7, active: true, url: h.cfg.step2StartUrl}]);
  await h.send('START', {workflowNumber: 3});
  let page = {...h.page, url: h.cfg.step2StartUrl};
  const request = (type, values = {}) => h.request(type, {url: page.url, ...values}, page);
  const ids = ['sales-navigator-core', 'cancel-subscription', 'continue-cancel-1', 'continue-cancel-2', 'confirm-cancel'];
  for (const id of ids) {
    const {task} = await request('PULL');
    assert.equal(task.step.id, id);
    const repeated = id === 'continue-cancel-1';
    if (repeated) assert.equal(task.step.transitionRequired, true);
    const {allowed, token} = await request('CLAIM', {nextPresentBefore: repeated, contextSignature: repeated ? 'first-screen' : undefined});
    assert.equal(allowed, true);
    if (repeated) assert.equal((await request('OBSERVED', {token})).ok, false);
    assert.equal((await request('RESULT', {token})).ok, true);
    assert.equal((await request('OBSERVED', {token, postcondition: repeated})).ok, true);
  }
  assert.equal(h.updates().some(update => update.url === h.cfg.step2SecondUrl), false);
  assert.equal((await request('PULL')).task.step.id, 'open-second-url');
  assert.equal((await request('NAVIGATE')).ok, true);
  assert.equal((await request('NAVIGATE')).ok, false);
  assert.equal((await request('PULL')).task, null);
  page = {...page, url: h.cfg.step2SecondUrl, documentId: 'refund-page'};
  const {task} = await request('PULL');
  assert.equal(task.next.id, 'refund-submit');
  assert.equal(task.smoothScroll, true);
  await request('OBSERVED', {token: task.pending.token});
  const {allowed, token} = await request('CLAIM');
  assert.equal(allowed, true);
  assert.equal((await request('RESULT', {token})).ok, true);
  assert.equal(h.data.run.status, 'finished');
  assert.equal((await request('CLAIM')).allowed, false);
  assert.deepEqual(h.updates().filter(update => update.url === h.cfg.step2SecondUrl), [
    {id: 7, url: h.cfg.step2SecondUrl, active: true}
  ]);
});
test('Start attaches to the selected matching document without navigating or creating a tab', async () => {
  const h=harness();h.setTabs([{id:7,url:h.cfg.startUrl,active:false},{id:8,url:h.cfg.startUrl,active:true}]);
  await h.send('START',{tabId:8});assert.equal(h.data.run.tabId,8);
  assert.deepEqual(h.updates(),[{id:8,active:true}]);
});
test('Start navigates the selected unrelated page to the configured URL', async () => {
  const h=harness();h.setTabs([{id:7,url:'https://unrelated.example/',active:true}]);
  assert.ok(!(await h.send('START',{tabId:7})).error);
  assert.equal(h.data.run.tabId,7);assert.deepEqual(h.updates(),[{id:7,url:h.cfg.startUrl,active:true}]);
  assert.equal((await h.request('PULL',{url:'https://unrelated.example/'})).task,null);
  assert.equal(h.data.run.status,'running','the outgoing website must not request unrelated site access');
});
test('both workflows start from blank and browser New Tab pages in the same tab', async () => {
  for (const workflowNumber of [1,2]) for (const url of ['about:blank','chrome://newtab/','edge://newtab/']) {
    const h=harness();configureStep2(h);h.setTabs([{id:7,url,active:true}]);
    assert.ok(!(await h.send('START',{workflowNumber,tabId:7})).error);
    assert.equal(h.data.run.tabId,7);
    assert.deepEqual(h.updates(),[{id:7,url:workflowNumber===1?h.cfg.startUrl:h.cfg.step2StartUrl,active:true}]);
  }
});
test('both workflows reuse a matching background tab before replacing the active page', async () => {
  for (const workflowNumber of [1,2]) {
    const h=harness();configureStep2(h);const start=workflowNumber===1?h.cfg.startUrl:h.cfg.step2StartUrl;
    h.setTabs([{id:7,url:'chrome://newtab/',active:true},{id:8,url:start,active:false}]);
    assert.ok(!(await h.send('START',{workflowNumber,tabId:7})).error);
    assert.equal(h.data.run.tabId,8);assert.deepEqual(h.updates(),[{id:8,active:true}]);
  }
});
test('both workflows create a tab only when no existing tab is available', async () => {
  for (const workflowNumber of [1,2]) {
    const h=harness();configureStep2(h);h.setTabs([]);
    assert.ok(!(await h.send('START',{workflowNumber})).error);
    assert.equal(h.data.run.tabId,1);
    assert.deepEqual(h.creations(),[{url:'about:blank',active:true}]);
    assert.deepEqual(h.updates(),[{id:1,url:workflowNumber===1?h.cfg.startUrl:h.cfg.step2StartUrl,active:true}]);
  }
});
test('start-page comparison preserves query and origin restrictions', () => {
  assert.equal(shared.sameStartingPage('https://x.test/start/', 'https://x.test/start'), true);
  assert.equal(shared.sameStartingPage('https://x.test/start?q=2', 'https://x.test/start?q=1'), false);
  assert.equal(shared.sameStartingPage('https://y.test/start', 'https://x.test/start'), false);
  assert.equal(shared.sameStartingPage('https://x.test/start#b', 'https://x.test/start#a'), false);
  assert.throws(() => shared.originOf('javascript:alert(1)'));
});
test('Trial start matching accepts only its primary and explicit alternate pages', () => {
  const config = shared.workflowConfig({...defaults, startUrl:'https://private.example/entry', trialAlternateUrls:['https://private.example/variant/', 'https://alternate.example/landing?view=one#panel']});
  for (const url of [config.startUrl, 'https://private.example/variant', 'https://private.example/variant/#local', 'https://alternate.example/landing?view=one#panel']) assert.equal(shared.matchesStartingPage(url, config), true, url);
  for (const url of ['https://private.example/variant/child', 'https://private.example/variant?different=yes', 'https://private.example/other', 'https://alternate.example/landing?view=two#panel', 'https://alternate.example/landing?view=one#other', 'https://wrong.example/variant', 'about:blank']) assert.equal(shared.matchesStartingPage(url, config), false, url);
  assert.deepEqual(shared.validateConfig(config), ['https://private.example','https://alternate.example']);
});
test('alternate configuration rejects malformed URLs and never leaks into Cancel & Refund', () => {
  const h=harness();configureStep2(h);
  for (const trialAlternateUrls of ['https://alternate.example/', [''], ['javascript:alert(1)'], ['https://user:secret@alternate.example/'], [42]]) assert.throws(()=>shared.validateConfig(shared.workflowConfig({...h.cfg, trialAlternateUrls},1)));
  h.cfg.trialAlternateUrls=['https://alternate.example/landing'];
  const two=shared.workflowConfig(h.cfg,2);
  assert.equal(two.trialAlternateUrls,undefined);assert.equal(shared.matchesStartingPage(h.cfg.trialAlternateUrls[0],two),false);
  assert.equal(shared.validateConfig(two).includes('https://alternate.example'),false);
  assert.throws(()=>shared.validateSettings({...h.cfg,startUrl:''}),/starting page/);
});
test('Trial reuses selected or background alternate tabs without reloading', async () => {
  for (const alternate of ['https://private.example/variant','https://alternate.example/landing']) for (const selected of [true,false]) {
    const h=harness();h.cfg.trialAlternateUrls=[alternate];
    h.setTabs(selected?[{id:7,url:alternate,active:true},{id:8,url:h.cfg.startUrl,active:false}]:[{id:7,url:'about:blank',active:true},{id:8,url:alternate,active:false}]);
    assert.ok(!(await h.send('START',{tabId:7})).error);
    assert.equal(h.data.run.tabId,selected?7:8);assert.equal(h.data.run.openingStart,false);
    assert.deepEqual(h.updates(),[{id:selected?7:8,active:true}]);assert.deepEqual(h.creations(),[]);
  }
});
test('Trial opens only its primary URL when no acceptable starting tab is open', async () => {
  const h=harness();h.cfg.trialAlternateUrls=['https://private.example/variant','https://alternate.example/landing'];
  h.setTabs([{id:7,url:'https://private.example/variant/child',active:true}]);
  await h.send('START',{tabId:7});assert.equal(h.data.run.openingStart,true);
  assert.deepEqual(h.updates(),[{id:7,url:h.cfg.startUrl,active:true}]);
  assert.deepEqual(h.creations(),[]);
});
test('a configured Trial redirect releases the starting gate and survives worker recreation', async () => {
  for (const url of ['https://private.example/variant','https://alternate.example/landing']) {
    const h=harness();h.cfg.trialAlternateUrls=[url];h.setTabs([{id:7,url:'about:blank',active:true}]);
    await h.send('START',{tabId:7});const sender={...h.page,url,documentId:'redirected-document'};
    const pull=await h.request('PULL',{url},sender);
    assert.equal(pull.task.step.id,'premium');assert.equal(h.data.run.status,'running');
    assert.equal((await h.request('PREPARE_BEFORE',{},sender)).ready,true);
    const claim=await h.request('CLAIM',{url},sender);assert.equal(claim.allowed,true);
    h.restart();const after=(await h.request('PULL',{url},sender)).task;
    assert.equal(after.phase,'dispatching');assert.equal(after.pending.token,claim.token);
    assert.equal((await h.request('CLAIM',{url},sender)).allowed,false);
  }
});
test('unlisted start pages cannot prepare or claim the first Trial action', async () => {
  const h=harness();h.cfg.trialAlternateUrls=['https://private.example/variant'];await h.send('START');
  for (const url of ['https://private.example/variant/child','https://private.example/variant?other=1','https://private.example/elsewhere']) {
    const sender={...h.page,url};assert.equal((await h.request('PULL',{url},sender)).task,null);
    assert.equal((await h.request('PREPARE_BEFORE',{},sender)).ready,false);
    assert.equal((await h.request('CLAIM',{url},sender)).allowed,false);
    assert.equal(h.data.run.index,0);assert.equal(h.data.run.phase,'waiting');
  }
});
test('current alternate list and browser overrides win over historical run settings', () => {
  const previous={config:{workflowNumber:1,startUrl:'https://old.example/entry',trialAlternateUrls:['https://old.example/variant']}};
  const config={...defaults,startUrl:'',trialAlternateUrls:['https://current.example/variant']};
  const selected=shared.workflowConfig(config,1,previous);
  assert.equal(selected.startUrl,previous.config.startUrl);assert.deepEqual(selected.trialAlternateUrls,config.trialAlternateUrls);
  assert.deepEqual(shared.mergeSettings(config,{}).trialAlternateUrls,config.trialAlternateUrls);
  assert.deepEqual(shared.mergeSettings(config,{trialAlternateUrls:[]}).trialAlternateUrls,[]);
});
test('Trial diagnostics redact alternate URLs and never export their settings', async () => {
  const h=harness();h.cfg.trialAlternateUrls=['https://private.example/variant?private=secret'];await h.send('START');
  h.data.run.message=h.cfg.trialAlternateUrls[0];
  const encoded=JSON.stringify(shared.redactedDiagnostics(h.data.run,'1.7.6'));
  assert.ok(!encoded.includes('secret'));assert.ok(!encoded.includes('trialAlternateUrls'));
});
test('plan routing probes the captured main-page target before choosing its frame', () => {
  const step=defaults.steps.find(s=>s.id==='redeem'), frameCss=step.context[0].css;
  const frameKey=shared.frameKey(0,[],frameCss), targetKey=JSON.stringify(['target',step.id]);
  const run={frameInventory:{[frameKey]:{count:1,visibleCount:1}},frameBindings:{[frameKey]:{frameId:5,documentId:'embedded'}}};
  assert.equal(shared.contextPlan(run,step).available,false);
  run.frameInventory[targetKey]={ready:true,count:0,visibleCount:0,probedAt:Date.now()};
  assert.equal(shared.contextPlan(run,step).frameId,5,'captured frame still works when the main page has no target');
  run.frameInventory[targetKey]={ready:true,count:1,visibleCount:1,probedAt:Date.now()};
  const main=shared.contextPlan(run,step);assert.equal(main.frameId,0);assert.deepEqual(main.step.context,[]);
  run.frameInventory[targetKey].visibleCount=2;
  assert.equal(shared.contextPlan(run,step).frameId,0,'multiple main targets must be resolved as ambiguous on that page');
  run.frameInventory[targetKey].visibleCount=0;
  assert.equal(shared.contextPlan(run,step).frameId,5,'hidden main controls do not displace the captured frame');
  run.frameInventory[targetKey].probedAt=Date.now()-2000;
  assert.equal(shared.contextPlan(run,step).available,false,'old probes cannot authorize an action after a worker wake');
});
test('only the challenged main document can report a plan target; it is not a frame binding', async () => {
  const h=harness(),index=h.cfg.steps.findIndex(s=>s.id==='redeem');h.cfg.steps[index]=structuredClone(defaults.steps[index]);
  await h.send('START');h.data.run.index=index-1;h.restart();
  const packet=await h.request('PULL'),probe=packet.discoveries.find(hop=>hop.kind==='target');assert.ok(probe);
  const report={key:probe.key,nonce:probe.nonce,count:1,visibleCount:1,ready:true,sourceUrl:''};
  assert.equal((await h.request('FRAME_REPORT',report,{...h.page,frameId:8})).ok,false);
  assert.equal((await h.request('FRAME_REPORT',report,{...h.page,documentId:'old-document'})).ok,false);
  assert.equal((await h.request('FRAME_REPORT',{...report,nonce:'wrong'})).ok,false);
  assert.equal((await h.request('FRAME_REPORT',report)).ok,true);
  assert.equal((await h.request('BIND_FRAME',{nonce:probe.nonce},{...h.page,frameId:8,documentId:'embedded'})).ok,false);
  assert.equal(h.data.run.frameBindings[probe.key],undefined);
  h.data.run.index=index;h.restart();assert.equal((await h.request('CLAIM')).allowed,true);
});
test('a checkpoint survives worker recreation and prevents another claim', async () => {
  const h = harness(); await h.send('START');
  const pin = h.data.run.values.pincode;
  const claimed = await h.request('CLAIM', {nextPresentBefore: true}); assert.equal(claimed.allowed, true);
  h.restart();
  const pulled = await h.request('PULL'); assert.equal(pulled.task.phase, 'dispatching'); assert.equal(pulled.task.values.pincode, pin);
  const navigated = await h.request('PULL', {url: 'https://private.example/survey'});
  assert.equal(navigated.task.phase, 'dispatching', 'the first action may finish on a different page');
  assert.equal((await h.request('CLAIM')).allowed, false);
  assert.equal((await h.request('OBSERVED', {token: claimed.token, postcondition: false})).ok, false);
  assert.equal(h.data.run.index, 0, 'a next control already on the page is not evidence the click happened');
  await h.request('RESULT', {token: claimed.token});
  await h.request('OBSERVED', {token: claimed.token}); assert.equal(h.data.run.index, 1);
});
test('wrong tabs, tokens and website-origin controls cannot drive a run', async () => {
  const h = harness();
  assert.match((await h.send('START', {}, h.page)).error, /only from the extension/);
  await h.send('START');
  assert.equal((await h.request('PULL', {}, {...h.page, tab: {id: 8}})).task, null);
  assert.equal((await h.request('PULL', {url: 'https://private.example/wrong'})).task, null);
  const {token} = await h.request('CLAIM');
  await h.request('RESULT', {token: 'wrong', verified: true}); assert.equal(h.data.run.index, 0);
  await h.send('STOP'); assert.equal((await h.request('CAN_ACT', {token})).allowed, false);
  await h.request('RESULT', {token, verified: true}); assert.equal(h.data.run.index, 0);
});
test('pause before a claimed action can abandon the unexecuted checkpoint', async () => {
  const h = harness(); await h.send('START'); const {token} = await h.request('CLAIM');
  await h.send('PAUSE'); assert.equal((await h.request('CAN_ACT', {token})).allowed, false);
  await h.request('ABANDON', {token}); assert.equal(h.data.run.phase, 'waiting');
  await h.send('RESUME'); assert.equal((await h.request('CLAIM')).allowed, true);
});
test('unknown website access pauses without discarding the action checkpoint', async () => {
  const h = harness(); await h.send('START'); const {token} = await h.request('CLAIM');
  await h.request('PULL', {url: 'https://checkout.example/next'});
  assert.equal(h.data.run.status, 'needs_access'); assert.equal(h.data.run.pending.token, token);
  await h.send('ALLOW'); assert.equal(h.data.run.status, 'running'); assert.ok(h.data.run.allowedOrigins.includes('https://checkout.example'));
});
test('an interrupted final click is never automatically repeated', async () => {
  const h = harness(); await h.send('START'); h.data.run.index = defaults.steps.findIndex(s=>s.id==='finish'); h.restart();
  const {token} = await h.request('CLAIM'); assert.ok(token);
  h.restart(); assert.equal((await h.request('CLAIM')).allowed, false);
  h.data.run.deadlineAt = Date.now() - 1; h.restart(); await h.request('PULL'); assert.equal(h.data.run.status, 'error');
  assert.match((await h.send('RETRY')).error, /final click may already have been sent/);
  assert.equal(h.data.run.phase, 'dispatching');
});
test('a final claim released before dispatch can wait and claim again', async () => {
  const h=harness();await h.send('START');h.data.run.index=defaults.steps.findIndex(s=>s.id==='finish');h.restart();
  const first=await h.request('CLAIM');assert.equal(first.allowed,true);
  await h.request('ABANDON',{token:first.token});assert.equal(h.data.run.phase,'waiting');
  const second=await h.request('CLAIM');assert.equal(second.allowed,true);assert.notEqual(second.token,first.token);
});
test('submission stays checkpointed until the QR page; reveal cannot repeat the order', async () => {
  const h=harness();await h.send('START');h.data.run.index=defaults.steps.findIndex(s=>s.id==='finish');h.restart();
  const {token}=await h.request('CLAIM');await h.request('RESULT',{token});
  assert.equal(h.data.run.phase,'observing');assert.equal(h.data.run.status,'running');
  assert.equal((await h.request('CLAIM')).allowed,false);
  const qrPage={...h.page,url:'https://private.example/payment',documentId:'qr-document'};
  assert.equal((await h.request('PULL',{url:qrPage.url},qrPage)).task.navigationChanged,true);
  await h.request('OBSERVED',{token},qrPage);assert.equal(h.data.run.config.steps[h.data.run.index].action,'reveal');
  h.restart();const task=(await h.request('PULL',{url:qrPage.url},qrPage)).task;
  assert.equal(task.navigationChanged,true);assert.equal(task.step.id,'show-qr');
  assert.equal((await h.request('REVEALED')).ok,false,'old pre-order document cannot finish the QR action');
  assert.equal((await h.request('REVEALED',{}, {...qrPage,tab:{id:999}})).ok,false);
  await h.request('REVEALED',{},qrPage);assert.equal(h.data.run.status,'finished');
  assert.match(h.data.run.message,/QR code loaded/);
});
test('a reported checkout error stops the current payment observation without enabling a repeat', async () => {
  const h=harness();await h.send('START');
  assert.equal((await h.request('CHECKOUT_ERROR')).ok,false);
  h.data.run.index=defaults.steps.findIndex(s=>s.id==='finish');h.restart();
  assert.equal((await h.request('CHECKOUT_ERROR')).ok,false,'an unsubmitted checkout is not a payment result');
  const {token}=await h.request('CLAIM');await h.request('RESULT',{token});
  assert.equal((await h.request('CHECKOUT_ERROR',{}, {...h.page,tab:{id:999}})).ok,false);
  assert.equal((await h.request('CHECKOUT_ERROR',{}, {...h.page,frameId:5})).ok,false);
  assert.equal((await h.request('CHECKOUT_ERROR',{errorText:'PRIVATE_SENTINEL'})).ok,true);
  assert.equal(h.data.run.status,'error');assert.equal(h.data.run.siteError,'checkout');
  assert.ok(!JSON.stringify(h.data.run).includes('PRIVATE_SENTINEL'));
  assert.match((await h.send('RETRY')).error,/final click may already have been sent/);
});
const billing = {firstName:'Éva', lastName:'De Silva', country:'India', postalCode:'001 07'};
const testCard = {cardNumber:'4242 4242 4242 4242', cardExpiry:'12/39', cardSecurity:'078'};

async function cardRun(h, config = {}) {
  const saved = await h.send('SAVE_SETTINGS', {settings:{trialBilling:billing, ...config}, card:testCard});
  assert.ok(!saved.error, saved.error);
  const started = await h.send('START');
  assert.ok(!started.error, started.error);
  return started.run;
}
function atAction(h, id) {
  h.data.run.index = h.data.run.config.steps.findIndex(step => step.id === id);
  h.data.run.phase = 'waiting';
  h.restart();
}
test('Trial checks the captured tooltip on refreshed survey, Career, and checkout pages without adding actions', async () => {
  const h = harness(cardWorkflow);
  await cardRun(h);
  assert.equal(h.data.run.config.steps.length, cardWorkflow.steps.length);
  for (const id of ['other', 'next', 'career', 'monthly', 'postal']) {
    atAction(h, id);
    const index = h.data.run.index;
    const refreshed = {...h.page, url: `https://private.example/${id}`, documentId: `refresh-${id}`};
    const packet = await h.request('PULL', {url: refreshed.url, readyState: 'interactive'}, refreshed);
    assert.equal(packet.task.step.id, id);
    assert.deepEqual(structuredClone(packet.task.step.before), [cardWorkflow.trialChatTooltip]);
    const requests = [];
    h.responder(async (tab, message, destination) => {
      if (message.type !== 'DISMISS_CAPTURED') return;
      requests.push(message);
      assert.equal(tab, 7);
      assert.equal(destination.documentId, refreshed.documentId);
      if (message.commit) return {ready: false, clicked: true};
      return requests.length === 1 ? {canClick: true, token: 'close'} : {ready: true, absent: true};
    });
    assert.equal((await h.request('PREPARE_BEFORE', {}, refreshed)).ready, false);
    assert.equal((await h.request('PREPARE_BEFORE', {}, refreshed)).ready, true);
    assert.deepEqual(requests.map(request => request.commit ?? null), [null, 'close', null]);
    assert.ok(requests.every(request => request.index === index));
    assert.equal(h.data.run.index, index);
    assert.equal(h.data.run.phase, 'waiting');
  }
});
test('Trial can prepare the next control before observing it in its bound frame', async () => {
  const h = harness(cardWorkflow);
  const career = h.cfg.steps.find(step => step.id === 'career');
  career.context = cardWorkflow.steps.find(step => step.id === 'career').context;
  await cardRun(h);
  const index = h.data.run.config.steps.findIndex(step => step.id === 'next');
  const token = 'previous-action';
  const child = {...h.page, frameId: 5, documentId: 'career-frame'};
  const css = career.context[0].css;
  const key = shared.frameKey(0, [], css);
  Object.assign(h.data.run, {index, phase: 'observing', pending: {token, at: Date.now(), documentId: h.page.documentId},
    actors: {0: {documentId: h.page.documentId, parentFrameId: -1}, 5: {documentId: child.documentId, parentFrameId: 0}},
    frameBindings: {[key]: {frameId: 5, documentId: child.documentId, parentFrameId: 0, prefix: [], css}},
    frameInventory: {[key]: {count: 1, visibleCount: 1}}});
  h.restart();
  const task = (await h.request('PULL', {}, child)).task;
  assert.equal(task.next.id, 'career');
  assert.equal(task.prepareNext, true);
  const messages = [];
  h.responder(async (_tab, message, destination) => {
    messages.push([message.type, destination.frameId, message.commit]);
    if (message.type === 'CHECK_CHILD_POINT') return {clear: destination.frameId === 0};
    if (destination.frameId === 0) return {ready: true, absent: true};
    if (message.commit) return {ready: false, clicked: true};
    return {canClick: true, token: 'career-tooltip', point: {x: 20, y: 30}};
  });
  assert.equal((await h.request('PREPARE_BEFORE', {token}, h.page)).ready, false);
  assert.equal((await h.request('PREPARE_BEFORE', {token: 'stale'}, child)).ready, false);
  assert.deepEqual(messages, []);
  assert.equal((await h.request('PREPARE_BEFORE', {token}, child)).ready, false);
  assert.deepEqual(messages, [
    ['DISMISS_CAPTURED', 0, undefined],
    ['DISMISS_CAPTURED', 5, undefined],
    ['CHECK_CHILD_POINT', 0, undefined],
    ['DISMISS_CAPTURED', 5, 'career-tooltip']
  ]);
  assert.equal(h.data.run.index, index);
  assert.equal(h.data.run.phase, 'observing');
});
test('Trial can dismiss the parent tooltip while the survey frame is still unavailable', async () => {
  const h = harness(cardWorkflow);
  const other = h.cfg.steps.find(step => step.id === 'other');
  other.context = cardWorkflow.steps.find(step => step.id === 'other').context;
  await cardRun(h);
  const token = 'open-survey';
  Object.assign(h.data.run, {phase: 'observing', pending: {token, at: Date.now(), documentId: h.page.documentId}});
  h.restart();
  const packet = await h.request('PULL');
  assert.equal(packet.task, null);
  assert.equal(packet.passive, false);
  assert.equal(packet.prepareBefore.token, token);
  const frames = [];
  h.responder(async (_tab, message, destination) => {
    if (message.type !== 'DISMISS_CAPTURED') return;
    frames.push(destination.frameId);
    assert.equal(message.index, 1);
    return {ready: true, absent: true};
  });
  assert.equal((await h.request('PREPARE_BEFORE', packet.prepareBefore)).ready, true);
  assert.deepEqual(frames, [0]);
  assert.equal(h.data.run.index, 0);
});
test('Trial routes Other and Next to a confirmed main-page survey even when an iframe is still bound', async () => {
  const other = cardWorkflow.steps.find(step => step.id === 'other');
  const next = cardWorkflow.steps.find(step => step.id === 'next');
  const css = other.context[0].css;
  const frameKey = shared.frameKey(0, [], css);
  const run = {frameInventory: {[frameKey]: {count: 1, visibleCount: 1}},
    frameBindings: {[frameKey]: {frameId: 5, documentId: 'embedded'}}};
  const probe = shared.contextPlan(run, other).hops[0];
  assert.equal(probe.surveyChoice, 'Other');
  assert.equal(shared.contextPlan(run, next).hops[0].key, probe.key);
  run.frameInventory[probe.key] = {ready: true, count: 0, visibleCount: 0, probedAt: Date.now()};
  assert.equal(shared.contextPlan(run, other).frameId, 5);
  assert.equal(shared.contextPlan(run, next).frameId, 5);
  run.frameInventory[probe.key] = {ready: true, count: 1, visibleCount: 1, probedAt: Date.now()};
  const main = shared.contextPlan(run, other);
  assert.equal(main.frameId, 0);
  assert.deepEqual(main.step.locators, [{surveyChoice: 'Other', authoritative: true}]);
  assert.equal(shared.contextPlan(run, next).frameId, 0);
  assert.deepEqual(shared.contextPlan(run, next).step.requires, ['other']);
});
test('card settings preserve exact strings and expose no card values in stored runs, status, or diagnostics', async () => {
  const h = harness(cardWorkflow);
  assert.match((await h.send('START')).error, /first name/);
  const bad = await h.send('SAVE_SETTINGS', {settings:{trialBilling:billing}, card:{...testCard,cardExpiry:'16/39'}});
  assert.match(bad.error, /expiration/);
  assert.equal(h.session.trialCard, undefined);
  await cardRun(h);
  assert.deepEqual(h.data.settings.trialBilling, billing);
  assert.deepEqual(h.session.trialCard, testCard);
  assert.deepEqual(h.data.run.values, billing);
  assert.equal((await h.send('GET_STATUS')).hasCard,true);
  for (const result of [h.data, await h.send('GET_STATUS'), await h.send('DIAGNOSTICS')]) {
    for (const value of Object.values(testCard)) assert.ok(!JSON.stringify(result).includes(JSON.stringify(value)));
  }
  assert.equal((await h.request('PULL')).task.smoothScroll,true);
  assert.deepEqual(Object.entries((await h.request('PULL')).task.values), []);
  assert.match((await h.send('CLEAR_CARD')).error, /Stop the current run/);
  await h.send('STOP');
  assert.equal(h.session.runCard, undefined);
  assert.equal((await h.send('CLEAR_CARD')).ok,true);
  assert.equal(h.session.trialCard, undefined);
});
test('only the approved top-level checkout receives the card value required for that step', async () => {
  const h = harness(cardWorkflow);
  await cardRun(h, {trialCheckoutOrigin:'https://checkout.example', additionalOrigins:['https://unrelated.example']});
  atAction(h, 'card-number');
  const sender = {...h.page, url:'https://checkout.example/card', documentId:'checkout-document'};
  const data = await h.request('PULL',{url:sender.url},sender);
  assert.deepEqual(Object.entries(data.task.values), [['cardNumber', testCard.cardNumber]]);
  assert.equal((await h.request('PULL',{url:sender.url},{...sender,frameId:1})).task,null);
  assert.equal((await h.request('PULL',{url:sender.url},{...sender,tab:{id:99}})).task,null);
  const wrong = {...sender,url:'https://unrelated.example/card',documentId:'redirected-document'};
  assert.equal((await h.request('PULL',{url:wrong.url},wrong)).task,null);
  assert.equal(h.data.run.status,'error');
  assert.match(h.data.run.message,/outside the HTTPS origin/);
});
test('card Save and Start trial each get one checkpoint and preserve their order', async () => {
  const h = harness(cardWorkflow);
  await cardRun(h);
  atAction(h, 'save-card');
  const save = (await h.request('PULL')).task;
  assert.equal(save.step.id,'save-card');
  assert.deepEqual(Object.fromEntries(Object.entries(save.values)), {...billing,...testCard});
  const {token} = await h.request('CLAIM');
  assert.ok(token);
  await h.request('RESULT',{token});
  const observing = (await h.request('PULL')).task;
  assert.equal(observing.phase,'observing');
  assert.equal(observing.next.id,'finish');
  assert.match(observing.next.waitForHidden[0], /save-card-button/);
  assert.deepEqual(Object.entries(observing.values), []);
  assert.equal((await h.request('CLAIM')).allowed,false);
  await h.request('OBSERVED',{token});
  const final=(await h.request('CLAIM')).token;
  assert.ok(final);
  await h.request('RESULT',{token:final});
  assert.equal(h.data.run.status,'finished');
  assert.equal(h.session.runCard,undefined);
  assert.equal((await h.request('CLAIM')).allowed,false);
});
test('a card Save interrupted after dispatch cannot be retried automatically', async () => {
  const h = harness(cardWorkflow);
  await cardRun(h);
  atAction(h, 'save-card');
  assert.equal((await h.request('CLAIM')).allowed,true);
  h.data.run.deadlineAt=Date.now()-10;
  h.restart();
  await h.request('PULL');
  assert.equal(h.data.run.status,'error');
  assert.match((await h.send('RETRY')).error, /may already have been sent/);
});
test('the current Cancel & Refund workflow starts independently of any billing profile or session card', async () => {
  const h = harness(cardWorkflow);
  configureStep2(h);
  assert.ok(!(await h.send('START',{workflowNumber:2})).error);
  assert.equal(h.data.run.config.workflowNumber,2);
  assert.equal(h.data.run.config.trialBilling, undefined);
  assert.equal(h.session.runCard,undefined);
});
test('only the current action owner can request its configured tooltip preparation', async () => {
  const h=harness();await h.send('START');h.data.run.index=defaults.steps.findIndex(s=>s.id==='next');h.restart();
  assert.equal((await h.request('PREPARE_BEFORE',{}, {...h.page,tab:{id:999}})).ready,false);
  assert.equal((await h.request('PREPARE_BEFORE',{}, {...h.page,frameId:5})).ready,false);
});
test('upgrading the captured workflow stops old snapshots; same-version restart pauses', async () => {
  const h = harness(); await h.send('START'); h.data.run.config.workflowRevision = 1; h.restart();
  await h.startup(); assert.equal(h.data.run.status, 'stopped');
  await h.send('START'); await h.startup(); assert.equal(h.data.run.status, 'paused');
});
test('polling uses the worker cache instead of repeated storage reads', async () => {
  const h = harness(); await h.send('START'); const before = h.reads();
  for (let i = 0; i < 25; i++) await h.request('PULL');
  assert.equal(h.reads(), before);
});
test('frame routing keeps a real captured frame separate from main-page controls', () => {
  const step = {...defaults.steps[1], allowTopLevelFallback: true};
  const key = shared.frameKey(0, [], step.context[0].css);
  const run = {frameInventory: {[key]: {count: 1, visibleCount: 1, ready: true, since: 0}}, frameBindings: {[key]: {frameId: 7}}};
  assert.equal(shared.contextPlan(run, step).frameId, 7);
  run.frameBindings = {}; assert.equal(shared.contextPlan(run, step).available, false);
  run.frameInventory[key].count = 0; run.frameInventory[key].visibleCount = 0;
  assert.equal(shared.contextPlan(run, step).frameId, 0);
  run.frameInventory[key].ready = false; assert.equal(shared.contextPlan(run, step).available, false);
});
test('diagnostics redact page URLs and entered values even when an error echoes them', async () => {
  const h = harness(); await h.send('START'); const run = h.data.run;
  run.message = `${run.config.startUrl} / ${run.values.pincode}`;
  run.log = [{at: Date.now(), message: run.message}];
  const result = JSON.stringify(shared.redactedDiagnostics(run, '1.2.0'));
  assert.ok(!result.includes(run.config.startUrl)); assert.ok(!result.includes(run.values.pincode));
  assert.ok(!result.includes('startUrl')); assert.ok(!result.includes('allowedOrigins'));
});

test('the fixed LinkedIn payment frame receives only its current value after binding, and Save checks that exact document', async () => {
  const h = harness(cardWorkflow, 'https://www.linkedin.com/start');
  const origin = 'https://payment.www.linkedin.com';
  h.data.settings = {trialCardFrameOrigin:'https://stale-payment.example'};
  await cardRun(h, {trialCardFrameOrigin:'https://another-payment.example'});
  assert.equal(h.data.settings.trialCardFrameOrigin, undefined, 'saving preferences clears the old frame setting');
  assert.ok(!h.data.run.allowedOrigins.includes('https://another-payment.example'));
  assert.ok(h.data.run.allowedOrigins.includes(origin));
  atAction(h, 'card-number');
  const top = {...h.page, url:'https://www.linkedin.com/checkout', documentId:'checkout-document'};
  const child = {...h.page, url:origin+'/fields?private=1', documentId:'payment-document', frameId:5};
  const stranger = {...child, url:'https://other.example/frame', frameId:9, documentId:'other-document'};
  h.browsers.set(0,{...top, parentFrameId:-1});
  h.browsers.set(6,{frameId:6,documentId:'wrapper-document',url:'https://www.linkedin.com/card-wrapper',parentFrameId:0});
  h.browsers.set(5,{...child, parentFrameId:6});
  h.browsers.set(9,{...stranger, parentFrameId:0});
  const pull = sender => h.request('PULL',{url:sender.url},sender);
  const packet = await pull(top);
  assert.equal(packet.task,null);
  const hop = packet.discoveries.find(item=>item.kind==='card-frame');
  assert.equal(hop.origin,origin);
  const report = {key:hop.key,nonce:hop.nonce,count:1,visibleCount:1,ready:true};
  await h.request('FRAME_REPORT',report,top);
  assert.equal((await pull(child)).task,null,'an unbound frame receives no value');
  assert.equal((await h.request('BIND_FRAME',{nonce:hop.nonce},stranger)).ok,false);
  h.browsers.set(6,{...h.browsers.get(6),url:'https://other.example/wrapper'});
  assert.equal((await h.request('BIND_FRAME',{nonce:hop.nonce},child)).ok,false);
  h.browsers.set(6,{...h.browsers.get(6),url:'https://www.linkedin.com/card-wrapper'});
  assert.equal((await h.request('BIND_FRAME',{nonce:hop.nonce},child)).ok,true);
  assert.equal((await pull(stranger)).task,null);
  assert.equal((await pull(top)).task,null);
  const task = (await pull(child)).task;
  assert.deepEqual(Object.entries(task.values),[['cardNumber',testCard.cardNumber]]);
  assert.equal(task.preconditions.length,0);
  assert.equal(task.step.cardPanel,false);
  const messages=[];
  let fieldsReady=false;
  h.responder(async (tabId,message,target)=>{
    messages.push({tabId,message,target});
    if(message.type==='CHECK_CHILD_POINT') return {clear:true,point:message.point};
    if(message.type==='CHECK_PAYMENT_FIELDS') return {ready:fieldsReady};
  });
  const claim=await h.request('CLAIM',{url:child.url,point:{x:3,y:4}},child);
  assert.equal(claim.allowed,true);
  h.browsers.set(5,{...child, url:stranger.url,parentFrameId:0});
  assert.equal((await h.request('CAN_ACT',{token:claim.token},child)).allowed,false,'recheck after a frame redirect');
  h.browsers.set(5,{...child,parentFrameId:6});
  await h.request('RESULT',{token:claim.token,verified:true},child);
  atAction(h,'save-card');
  await pull(top);
  const saveTask=(await pull(top)).task;
  assert.ok(Object.keys(saveTask.values).every(key=>!(key in testCard)),'parent does not receive cross-origin card data');
  assert.match((await h.request('CLAIM',{url:top.url},top)).reason,/missing or invalid/);
  const checks=messages.filter(x=>x.message.type==='CHECK_PAYMENT_FIELDS');
  assert.equal(checks.length,1);
  assert.equal(checks[0].target.documentId,child.documentId);
  assert.equal(checks[0].target.frameId,child.frameId);
  fieldsReady=true;
  assert.equal((await h.request('CLAIM',{url:top.url},top)).allowed,true);
  assert.ok(!JSON.stringify(h.data).includes(testCard.cardNumber));
  assert.ok(!JSON.stringify(h.data).includes('?private=1'));
});

test('only real LinkedIn checkout origins request the built-in payment frame permission', () => {
  const origin = 'https://payment.www.linkedin.com';
  for (const link of ['https://www.linkedin.com/start','https://linkedin.com/start']) {
    const config = shared.workflowConfig({...cardWorkflow, startUrl:link, trialCardFrameOrigin:'https://stale-payment.example'});
    assert.equal(shared.paymentFrameOrigin(config),origin);
    assert.ok(shared.validateConfig(config).includes(origin));
    assert.equal(config.trialCardFrameOrigin,undefined);
  }
  for (const link of ['http://www.linkedin.com/start','https://www.linkedin.com.example/start','https://private.example/start']) {
    const config = shared.workflowConfig({...cardWorkflow, startUrl:link, trialCardFrameOrigin:origin});
    assert.equal(shared.paymentFrameOrigin(config),'');
  }
  const cancel = shared.workflowConfig({...cardWorkflow, startUrl:'https://www.linkedin.com/start', step2StartUrl:'https://www.linkedin.com/cancel', step2SecondUrl:'https://www.linkedin.com/refund'},2);
  assert.ok(!shared.validateConfig(cancel).includes(origin));
});

test('a missing card input pauses and retries the same action without a frame chooser', async () => {
  const h=harness(cardWorkflow,'https://www.linkedin.com/start');
  await cardRun(h);
  atAction(h,'card-number');
  const savedId=h.data.run.id, savedIndex=h.data.run.index;
  h.data.run.stepStartedAt=Date.now()-9000;
  h.restart();
  const top={...h.page,url:'https://www.linkedin.com/checkout',documentId:'checkout'};
  h.browsers.set(0,{...top,parentFrameId:-1});
  await h.request('CARD_INPUT_UNAVAILABLE',{readyState:'complete'},{...top,tab:{id:123}});
  assert.equal(h.data.run.status,'running');
  await h.request('CARD_INPUT_UNAVAILABLE',{readyState:'complete'},top);
  assert.equal(h.data.run.status,'needs_payment_frame');
  const status=await h.send('GET_STATUS');
  assert.equal(status.paymentOrigins,undefined);
  assert.ok(!(await h.send('RESUME')).error);
  assert.equal(h.data.run.status,'running');
  assert.equal(h.data.run.id,savedId);
  assert.equal(h.data.run.index,savedIndex);
  assert.equal(shared.paymentFrameOrigin(h.data.run.config),'https://payment.www.linkedin.com');
});

test('manual Save confirmation goes to the existing final readiness gate without sending Save', async () => {
  const h=harness(cardWorkflow);
  await cardRun(h);
  atAction(h,'card-expiry');
  h.data.run.stepStartedAt=Date.now()-10000; h.restart();
  const top={...h.page,url:'https://private.example/checkout',documentId:'checkout'};
  h.browsers.set(0,{...top,parentFrameId:-1});
  await h.request('CARD_INPUT_UNAVAILABLE',{},top);
  assert.equal(h.data.run.status,'needs_payment_frame');
  assert.match((await h.request('CARD_SAVED_MANUALLY',{},top)).error,/only from the extension/);
  assert.ok(!(await h.send('CARD_SAVED_MANUALLY')).error);
  const {task}=await h.request('PULL',{url:top.url},top);
  assert.equal(task.step.id,'finish');
  assert.ok(task.step.waitForHidden.includes('button[data-test-save-card-button]'));
  assert.equal(task.step.noRepeat,true);
  assert.ok(task.transitionAt > Date.now()-2000);
  assert.ok(!h.data.run.log.some(entry=>/Action .*Save the card/.test(entry.message)));
});
