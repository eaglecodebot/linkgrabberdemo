// Exercise the actual panel form handlers with a DOM/API adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../cloud/public/index.html',import.meta.url),'utf8'),app=await readFile(new URL('../cloud/public/app.js',import.meta.url),'utf8');
const source=app.slice(app.indexOf('function clearBillingInputs()'));
const ids={firstName:'billing-first-name',lastName:'billing-last-name',country:'billing-country',postalCode:'billing-postal',checkoutOrigin:'billing-checkout-origin',cardExpiry:'billing-card-expiry'};
function harness(){
 const nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>[match[1],{value:'',hidden:false,disabled:false,checked:false,textContent:'',placeholder:''}])),calls=[];
 let profile={configured:true,revision:'one',firstName:'Demo',lastName:'Person',country:'GB',postalCode:' 001 AB ',checkoutOrigin:'https://www.linkedin.com',cardExpiry:'12/30',cardLast4:'1111',hasSavedTestSecurity:true,demoMode:true,updatedAt:new Date().toISOString()},pending;
 const context=vm.createContext({billingRevision:null,billingIds:ids,token:'alice-session',me:{username:'alice'},$:id=>nodes.get(id),date:()=> 'now',note(){},run:fn=>async()=>fn(),api:async(path,data)=>{
  calls.push({path,data:structuredClone(data)});if(pending)return pending;
  if(data){profile={...profile,...data,revision:'two'};delete profile.cardNumber;delete profile.cardSecurity;}return {profile:structuredClone(profile)};
 }});vm.runInContext(source,context);
 return {nodes,calls,context,load:()=>vm.runInContext('loadBilling()',context),clear:()=>vm.runInContext('clearBillingInputs()',context),hold:promise=>{pending=promise;},profile};
}
test('the panel demo form sends saved test fields once and clears sensitive inputs after a successful save',async()=>{
 const h=harness();await h.load();assert.equal(h.nodes.get('billing-demo').checked,true);assert.equal(h.nodes.get('billing-card-number').value,'');assert.equal(h.nodes.get('billing-test-security').value,'');
 assert.equal(h.nodes.get('billing-postal').value,' 001 AB ');h.nodes.get('billing-card-number').value='4111111111111111';h.nodes.get('billing-test-security').value='737';
 await h.nodes.get('billing-form').onsubmit();const payload=h.calls.find(call=>call.path==='billing'&&call.data).data;assert.equal(payload.demoMode,true);assert.equal(payload.cardSecurity,'737');assert.equal(payload.revision,'one');
 assert.equal(h.nodes.get('billing-card-number').value,'');assert.equal(h.nodes.get('billing-test-security').value,'');
 h.nodes.get('billing-demo').checked=false;h.nodes.get('billing-test-security').value='123';h.nodes.get('billing-demo').onchange();assert.equal(h.nodes.get('billing-test-security').disabled,true);assert.equal(h.nodes.get('billing-test-security').value,'');
 await h.nodes.get('billing-form').onsubmit();assert.equal(h.calls.at(-1).data.cardSecurity,undefined);
});
test('a delayed profile response cannot refill billing details after switching user sessions',async()=>{
 const h=harness();let release;h.hold(new Promise(resolve=>{release=resolve;}));const loading=h.load();h.context.token='bob-session';h.context.me={username:'bob'};h.clear();release({profile:h.profile});await loading;
 assert.equal(h.nodes.get('billing-first-name').value,'');assert.equal(h.nodes.get('billing-card-number').value,'');assert.equal(h.nodes.get('billing-test-security').value,'');
});
