// Executes the shipped popup JS with a small DOM/API adapter; no browser/layout claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import * as shared from '../cloud/extension-template/shared.js';
const root=new URL('../cloud/extension-template/',import.meta.url),html=await readFile(new URL('popup.html',root),'utf8'),source=(await readFile(new URL('popup.js',root),'utf8')).replace(/^import .*?;\n/gm,'');
const defaults=JSON.parse(await readFile(new URL('workflow.json',root),'utf8'));
async function popup(demoMode,granted=true,approve=true){
 const node=()=>({hidden:false,disabled:false,value:'',textContent:'',dataset:{},listeners:{},addEventListener(type,fn){this.listeners[type]=fn;},replaceChildren(){},append(){}});
 const nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>[match[1],node()])),sent=[],grants=[],checks=[];
 const profile={revision:'billing-revision',firstName:'Demo',lastName:'Person',country:'US',postalCode:'00001',checkoutOrigin:'https://www.linkedin.com',hasCard:true,cardLast4:'1111',hasSavedTestSecurity:demoMode};
 const config={...defaults,startUrl:'https://www.linkedin.com/feed',managedWorkflowUrls:true,managedBilling:true,step2StartUrl:'https://www.linkedin.com/cancel',step2SecondUrl:'https://www.linkedin.com/refund'};
 const chrome={runtime:{sendMessage:async msg=>{
  if(msg.type==='GET_STATUS')return {config,run:null,version:'1.13.0'};
  if(msg.type==='GET_GRAB_STATUS')return {};
  if(msg.type==='GET_GRAB_SETUP')return {owner:{username:'alice'},settings:{pagePattern:'https://www.linkedin.com/perks'}};
  if(msg.type==='GET_BILLING_SETUP')return {profile};
  sent.push(structuredClone(msg));return {};
 },openOptionsPage:async()=>{}},tabs:{query:async()=>[{id:7}]},permissions:{contains:async({origins})=>{checks.push(...origins);return granted;},request:async({origins})=>{grants.push(...origins);return approve;}},storage:{onChanged:{addListener(){}}}};
 vm.runInNewContext(source,{...shared,chrome,document:{getElementById:id=>nodes.get(id),createElement:node},window:{close(){}},URL,Blob,Date,setTimeout,clearTimeout});
 for(let i=0;i<50&&nodes.get('start').disabled;i++)await new Promise(r=>setTimeout(r,2));
 // Let the initial async render/setup chains settle before exercising controls.
 await new Promise(r=>setTimeout(r,10));
 return {nodes,sent,grants,checks,click:(id='start')=>nodes.get(id).listeners.click()};
}
test('the real popup starts a saved demo profile without asking the user for its security code',async()=>{
 const h=await popup(true);assert.equal(h.nodes.get('start').disabled,false);assert.equal(h.nodes.get('trial-security-code').hidden,true);
 await h.click();const start=h.sent.find(msg=>msg.type==='START');assert(start);assert.equal(start.cardSecurity,undefined);assert.equal(start.billingRevision,'billing-revision');assert(h.checks.includes('https://payment.www.linkedin.com/*'));assert.deepEqual(h.grants,[]);
});
test('the real popup requests a one-run code only when the profile has no saved demo code',async()=>{
 const h=await popup(false);assert.equal(h.nodes.get('trial-security-code').hidden,false);await h.click();assert.equal(h.sent.some(msg=>msg.type==='START'),false);
 h.nodes.get('trial-security-code').value='123';await h.click();assert.equal(h.sent.find(msg=>msg.type==='START').cardSecurity,'123');assert.equal(h.nodes.get('trial-security-code').value,'');
});

test('a missing website permission still requires consent and denial cannot start Trial',async()=>{
 const h=await popup(true,false,false);await h.click();assert(h.grants.includes('https://payment.www.linkedin.com/*'));assert.equal(h.sent.some(msg=>msg.type==='START'),false);assert.match(h.nodes.get('error').textContent,/Allow website access/);
});
test('Career and Sales cancel buttons use their own workflows without requiring a billing code',async()=>{
 const h=await popup(false);await h.click('startSales');assert.equal(h.sent.find(msg=>msg.type==='START').workflowNumber,3);assert.equal(h.sent.find(msg=>msg.type==='START').cardSecurity,undefined);assert.deepEqual(h.grants,[]);
 const career=await popup(false);await career.click('start2');assert.equal(career.sent.find(msg=>msg.type==='START').workflowNumber,2);assert.deepEqual(career.grants,[]);
});
test('Grab Links skips permission requests when its declared source access is available',async()=>{
 const h=await popup(true);await h.click('grab-links');assert(h.sent.some(msg=>msg.type==='GRAB_LINKS'));assert.deepEqual(h.grants,[]);
});
