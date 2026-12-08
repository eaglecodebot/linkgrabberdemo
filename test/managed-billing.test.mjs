import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import * as shared from '../cloud/extension-template/shared.js';
const defaults=JSON.parse(await readFile(new URL('../cloud/extension-template/workflow.json',import.meta.url),'utf8'));
const source=(await readFile(new URL('../cloud/extension-template/background.js',import.meta.url),'utf8')).replace(/^import .*?;\n/gm,'');
const event=()=>({listeners:[],addListener(fn){this.listeners.push(fn);}});
function harness(demoMode=true){
 const origin='https://private.example',cfg={...defaults,managedWorkflowUrls:true,managedBilling:true,startUrl:origin+'/start'},local={settings:{managedBilling:false,trialBilling:{firstName:'STALE'},trialCheckoutOrigin:'https://stale.example'}},session={},calls=[];
 let billing={demoMode,trialBilling:{firstName:'First',lastName:'Person',country:'United Kingdom',postalCode:' 001 AB '},trialCheckoutOrigin:origin,card:{cardNumber:'4111111111111111',cardExpiry:'12/30',...(demoMode?{cardSecurity:'737'}:{})}},chrome;
 const ui={id:'test',url:'chrome-extension://test/popup.html'},page={id:'test',url:cfg.startUrl,tab:{id:7},frameId:0,documentId:'doc'};
 function restart(){
  chrome={runtime:{id:'test',getURL:name=>'chrome-extension://test/'+name,getManifest:()=>({version:'1.13.0'}),onMessage:event(),onInstalled:event(),onStartup:event()},
   storage:{local:{get:async key=>({[key]:structuredClone(local[key])}),set:async values=>Object.assign(local,structuredClone(values)),remove:async key=>delete local[key],setAccessLevel:async()=>{}},session:{get:async key=>({[key]:structuredClone(session[key])}),set:async values=>Object.assign(session,structuredClone(values)),remove:async keys=>{for(const key of [].concat(keys))delete session[key];}}},
   permissions:{contains:async()=>true},action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},alarms:{create:async()=>{},clear:async()=>{},onAlarm:event()},
   scripting:{getRegisteredContentScripts:async()=>[],registerContentScripts:async()=>{},unregisterContentScripts:async()=>{},executeScript:async()=>[]},
   tabs:{get:async()=>({id:7,url:cfg.startUrl}),query:async()=>[{id:7,url:cfg.startUrl,active:true}],update:async()=>{},sendMessage:async()=>{},onRemoved:event()},
   webNavigation:{getAllFrames:async()=>[],...Object.fromEntries(['onCommitted','onDOMContentLoaded','onHistoryStateUpdated','onReferenceFragmentUpdated','onCreatedNavigationTarget'].map(name=>[name,event()]))}};
  vm.runInNewContext(source,{...shared,chrome,crypto:webcrypto,URL,Date,fetch:async()=>({json:async()=>structuredClone(cfg)}),grabIsRunning:()=>false,grabSetup:async()=>({}),grabStatus:async()=>null,startGrab:async()=>({}),
   workflowSetup:async()=>({workflowUrls:{startUrl:cfg.startUrl,trialAlternateUrls:[],step2StartUrl:origin+'/cancel',step2SecondUrl:origin+'/refund'}}),
   billingSetup:async includeCard=>{calls.push(includeCard);if(billing instanceof Error)throw billing;return includeCard?structuredClone(billing):{profile:{...billing.trialBilling,checkoutOrigin:billing.trialCheckoutOrigin,cardLast4:'1111',hasCard:true,hasSavedTestSecurity:!!billing.demoMode}};}});
 }
 restart();const send=(type,body={},sender=ui)=>new Promise(resolve=>chrome.runtime.onMessage.listeners[0]({type,...body},sender,resolve));
 return {local,session,calls,page,send,restart,setBilling:value=>{billing=value;},getBilling:()=>structuredClone(billing)};
}
test('managed demo Trial fetches current saved details, fills test security automatically and keeps payment values out of persistent state',async()=>{
 const h=harness();const status=await h.send('GET_STATUS');assert.equal(status.config.managedBilling,true);assert.deepEqual(Object.keys(status.config.trialBilling),[]);
 const first=await h.send('START',{workflowNumber:1,tabId:7});assert(!first.error,first.error);assert.equal(h.session.runCard.values.cardSecurity,'737');assert.equal(h.session.trialCard,undefined);
 assert.equal(h.local.run.values.postalCode,' 001 AB ');assert.equal(h.local.run.config.trialCheckoutOrigin,'https://private.example');assert(!JSON.stringify(h.local.run).includes('4111111111111111'));assert(!JSON.stringify(await h.send('DIAGNOSTICS')).includes('4111111111111111'));
 await h.send('STOP');assert.equal(h.session.runCard,undefined);
 const latest=h.getBilling();latest.trialBilling.firstName='Latest';latest.trialBilling.postalCode='SW1A 1AA';latest.card.cardSecurity='456';h.setBilling(latest);
 const again=await h.send('START',{workflowNumber:1,tabId:7});assert(!again.error,again.error);assert.equal(h.local.run.values.firstName,'Latest');assert.equal(h.session.runCard.values.cardSecurity,'456');assert.equal(h.calls.filter(Boolean).length,2);
});
test('managed billing and admin URLs cannot be overridden by local settings or source-page messages',async()=>{
 const h=harness();for(const settings of [{trialBilling:{firstName:'Other'}},{trialCheckoutOrigin:'https://wrong.example'},{managedBilling:false},{startUrl:'https://wrong.example'}])assert((await h.send('SAVE_SETTINGS',{settings})).error);
 assert((await h.send('SAVE_SETTINGS',{settings:{},card:{cardSecurity:'123'}})).error);
 const blocked=await h.send('START',{tabId:7},{...h.page,url:'https://private.example/start'});assert.match(blocked.error,/only from the extension/);assert.equal(h.calls.length,0);
 const preview=await h.send('GET_BILLING_SETUP');assert.equal(preview.card,undefined);assert.equal(preview.profile.hasSavedTestSecurity,true);assert.deepEqual(h.calls,[false]);
});
test('real-card security is required per run and no session card is reused',async()=>{
 const h=harness(false),missing=await h.send('START',{workflowNumber:1,tabId:7});assert.match(missing.error,/security code/);assert.equal(h.session.runCard,undefined);
 const first=await h.send('START',{workflowNumber:1,tabId:7,cardSecurity:'123'});assert(!first.error,first.error);await h.send('STOP');assert.equal(h.session.runCard,undefined);
 assert((await h.send('START',{workflowNumber:1,tabId:7})).error);
});
test('saved card values are discarded after the Save observation and final-step recovery does not require them again',async()=>{
 const h=harness();assert(!(await h.send('START',{workflowNumber:1,tabId:7})).error);
 const run=h.local.run,index=run.config.steps.findIndex(step=>step.id==='save-card');run.index=index;run.phase='observing';run.pending={token:'token',at:Date.now(),documentId:'doc'};h.restart();
 const result=await h.send('OBSERVED',{runId:run.id,index,token:'token',postcondition:true},h.page);assert.equal(result.ok,true);assert.equal(h.local.run.config.steps[h.local.run.index].id,'finish');assert.equal(h.session.runCard,undefined);
 h.local.run.status='paused';h.restart();assert(!(await h.send('RESUME')).error);assert.equal(h.local.run.status,'running');
});
test('managed Career and Sales use the shared admin URL pair even when no billing profile is available',async()=>{
 const h=harness();h.setBilling(new Error('No billing profile configured'));
 for(const workflowNumber of [2,3]){
  const result=await h.send('START',{workflowNumber,tabId:7});assert(!result.error,result.error);
  assert.equal(h.local.run.config.workflowNumber,workflowNumber);assert.equal(h.local.run.config.startUrl,'https://private.example/cancel');assert.equal(h.local.run.config.secondUrl,'https://private.example/refund');
  assert.equal(h.local.run.config.steps[0].id,workflowNumber===2?'dismiss-tooltip':'sales-navigator-core');assert.equal(h.session.runCard,undefined);await h.send('STOP');
 }
 assert.equal(h.calls.length,0);
});
