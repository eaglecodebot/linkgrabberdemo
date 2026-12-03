import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import JSZip from 'jszip';
import {createApp,bootstrap} from '../cloud/app.mjs';
import {MemoryRepository} from './cloud-memory.mjs';
import {billingConnectionKey} from '../cloud/billing.mjs';
const secret='d8'.repeat(32),number='4111111111111111';
const profile={firstName:'Ada',lastName:'Example',country:'United Kingdom',postalCode:' 001 AB ',checkoutOrigin:'https://www.linkedin.com',cardNumber:number,cardExpiry:'12/30',revision:null};
async function fixture(){
 const repo=new MemoryRepository();await bootstrap(repo,'admin','a');const server=createApp(repo,{scriptSecret:secret});server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 const raw=(path,token='',data,headers={})=>fetch(origin+'/api/'+path,{headers:{Authorization:'Bearer '+token,...(data===undefined?{}:{'Content-Type':'application/json'}),...headers},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 const api=async(path,token='',data)=>{const r=await raw(path,token,data),body=await r.json();assert(r.ok,body.error);return body;};
 const admin=await api('login','',{username:'admin',password:'a'}),users=[];
 for(const username of ['alice','bob']){const {user}=await api('admin/users',admin.token,{username,password:'a'});users.push({...user,...await api('login','',{username,password:'a'})});}
 await api('settings',admin.token,{pagePattern:'https://source.example/perks*',enabledServices:['YouTube']});
 await api('workflow-settings',admin.token,{startUrl:'https://www.linkedin.com/feed',step2StartUrl:'https://www.linkedin.com/manage',step2SecondUrl:'https://www.linkedin.com/refund'});
 const connection=async user=>{await api('capture-script/regenerate',user.token,{});const response=await raw('extension-download',user.token);assert.equal(response.status,200);const zip=await JSZip.loadAsync(await response.arrayBuffer());return {zip,data:JSON.parse(await zip.file('capture-connection.json').async('string'))};};
 const packet=connection=>({version:6,captureKey:connection.captureKey,billingKey:connection.billingKey});
 return {repo,raw,api,admin,alice:users[0],bob:users[1],connection,packet,close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
test('saved billing is encrypted, masked in the panel, private per user and uses optimistic updates',async()=>{
 const f=await fixture();try{
  assert.equal((await f.raw('billing')).status,401);
  const saved=(await f.api('billing',f.alice.token,profile)).profile;assert.equal(saved.cardLast4,'1111');assert.equal(saved.postalCode,profile.postalCode);assert.equal(saved.cardNumber,undefined);
  const record=await f.repo.billingProfile(f.alice.id);assert.deepEqual(Object.keys(record).sort(),['_id','ciphertext','revision','updatedAt']);assert(!JSON.stringify(record).includes(number));
  assert.equal((await f.api('billing?userId='+f.alice.id,f.bob.token)).profile.configured,false);assert.equal((await f.api('billing?userId='+f.alice.id,f.admin.token)).profile.configured,false);
  assert.equal((await f.raw('billing',f.bob.token,{...profile,userId:f.alice.id})).status,400);
  assert.equal((await f.raw('billing',f.alice.token,profile)).status,409);
  const update={...profile,firstName:'Grace',cardNumber:'',revision:saved.revision};const next=(await f.api('billing',f.alice.token,update)).profile;assert.equal(next.firstName,'Grace');assert.equal(next.cardLast4,'1111');
  assert.equal((await f.raw('billing/clear',f.alice.token,{revision:saved.revision})).status,409);assert.equal((await f.api('billing',f.alice.token)).profile.revision,next.revision);
  const before=await f.repo.billingProfile(f.alice.id);await f.api('billing',f.alice.token,{...update,revision:next.revision});const after=await f.repo.billingProfile(f.alice.id);assert.notEqual(after.ciphertext,before.ciphertext);
 }finally{await f.close();}
});
test('billing rejects security-code storage and invalid origins without overwriting an existing profile',async()=>{
 const f=await fixture();try{
  const saved=(await f.api('billing',f.alice.token,profile)).profile;
  for(const extra of [{cardSecurity:'123'},{cvv:'123'},{cvc:'123'},{checkoutOrigin:'http://www.linkedin.com'},{checkoutOrigin:'https://user:pass@example.com'},{cardNumber:'wrong'},{cardExpiry:'99/30'},{country:''}])assert.equal((await f.raw('billing',f.alice.token,{...profile,revision:saved.revision,...extra})).status,400);
  assert.equal((await f.api('billing',f.alice.token)).profile.revision,saved.revision);
  assert.equal((await f.api('billing/clear',f.alice.token,{revision:saved.revision})).profile.configured,false);assert.equal(await f.repo.billingProfile(f.alice.id),undefined);
 }finally{await f.close();}
});
test('private extension billing requires its separate owner-bound key and returns current values without embedding them in downloads',async()=>{
 const f=await fixture();try{
  const saved=(await f.api('billing',f.alice.token,profile)).profile,a=await f.connection(f.alice),b=await f.connection(f.bob);
  assert.notEqual(a.data.billingKey,b.data.billingKey);assert.notEqual(a.data.billingKey,a.data.captureKey);
  for(const file of Object.values(a.zip.files))if(!file.dir)assert(!(await file.async('string')).includes(number));
  const workflow=JSON.parse(await a.zip.file('workflow.json').async('string'));assert.equal(workflow.managedBilling,true);assert.equal(workflow.trialBilling.firstName,'');
  const packet=f.packet(a.data);assert.equal((await f.raw('extension/billing','',{...packet,billingKey:undefined})).status,401);assert.equal((await f.raw('extension/billing','',{...packet,billingKey:b.data.billingKey})).status,401);
  assert.equal((await f.raw('extension/billing','',packet,{Origin:'https://source.example'})).status,403);
  const preview=await f.api('extension/billing','',{...packet,includeCard:false});assert.equal(preview.profile.cardLast4,'1111');assert.equal(preview.card,undefined);
  const details=await f.api('extension/billing','',packet);assert.deepEqual(details.card,{cardNumber:number,cardExpiry:'12/30'});assert.equal(details.trialBilling.firstName,'Ada');assert.equal(details.card.cardSecurity,undefined);
  await f.api('billing',f.alice.token,{...profile,firstName:'Latest',postalCode:'SW1A 1AA',cardNumber:'',revision:saved.revision});const fresh=await f.api('extension/billing','',packet);assert.equal(fresh.trialBilling.firstName,'Latest');assert.equal(fresh.trialBilling.postalCode,'SW1A 1AA');
  const captures=await f.api('extension/workflow','',packet);assert(!JSON.stringify(captures).includes(number));assert.equal((await f.api('billing',f.bob.token)).profile.configured,false);
  await f.api('capture-scripts/revoke',f.alice.token,{});assert.equal((await f.raw('extension/billing','',packet)).status,401);
  const current=await f.repo.userById(f.alice.id);assert.notEqual(billingConnectionKey(current,secret),a.data.billingKey);
 }finally{await f.close();}
});
test('wrong encryption keys or cross-owner ciphertext cannot expose or replace saved card data',async()=>{
 const f=await fixture();let other;try{
  const saved=(await f.api('billing',f.alice.token,profile)).profile,original=await f.repo.billingProfile(f.alice.id);
  other=createApp(f.repo,{scriptSecret:'ef'.repeat(32)});other.listen(0,'127.0.0.1');await once(other,'listening');const origin='http://127.0.0.1:'+other.address().port;
  const r=await fetch(origin+'/api/billing',{headers:{Authorization:'Bearer '+f.alice.token}});assert.equal(r.status,503);assert(!(await r.text()).includes(number));
  f.repo.billingProfiles.set(f.bob.id,{...original,_id:f.bob.id});assert.equal((await f.raw('billing',f.bob.token)).status,503);
  assert.equal((await f.api('billing',f.alice.token)).profile.revision,saved.revision);
 }finally{if(other){other.closeAllConnections();await new Promise(r=>other.close(r));}await f.close();}
});
test('private sandbox card numbers save encrypted demo codes and update without another extension download',async()=>{
 const f=await fixture();try{
  const payload={...profile,demoMode:true,cardSecurity:'737'},saved=(await f.api('billing',f.alice.token,payload)).profile;
  assert.equal(saved.demoMode,true);assert.equal(saved.hasSavedTestSecurity,true);assert.equal(saved.cardSecurity,undefined);
  const connection=await f.connection(f.alice),packet=f.packet(connection.data),details=await f.api('extension/billing','',packet);
  assert.equal(details.demoMode,true);assert.equal(details.card.cardSecurity,'737');assert.equal((await f.api('billing',f.bob.token)).profile.hasSavedTestSecurity,false);
  const retained=(await f.api('billing',f.alice.token,{...payload,cardNumber:'',cardSecurity:'',revision:saved.revision})).profile;
  assert.equal((await f.api('extension/billing','',packet)).card.cardSecurity,'737');
  const edited=(await f.api('billing',f.alice.token,{...payload,cardSecurity:'456',revision:retained.revision})).profile;
  assert.equal((await f.api('extension/billing','',packet)).card.cardSecurity,'456');
  const customNumber='1234567890123456',custom=(await f.api('billing',f.alice.token,{...payload,cardNumber:customNumber,revision:edited.revision})).profile;
  const customDetails=await f.api('extension/billing','',packet);assert.equal(customDetails.card.cardNumber,customNumber);assert.equal(customDetails.card.cardSecurity,'737');
  assert.equal(custom.cardLast4,'3456');assert.equal(custom.cardNumber,undefined);assert.equal(custom.cardSecurity,undefined);
  assert(!JSON.stringify(await f.repo.billingProfile(f.alice.id)).includes(customNumber));
  const kept=(await f.api('billing',f.alice.token,{...payload,cardNumber:'',cardSecurity:'',revision:custom.revision})).profile;
  assert.equal((await f.api('extension/billing','',packet)).card.cardSecurity,'737');
  assert.equal((await f.raw('billing',f.alice.token,{...payload,cardNumber:'4242424242424242',cardSecurity:'',revision:kept.revision})).status,400);
  for(const extra of [{cardNumber:'123X567890123456'},{cardSecurity:'12'},{cardSecurity:'12x'},{cardSecurity:'12345'},{demoMode:'true'}])assert.equal((await f.raw('billing',f.alice.token,{...payload,revision:kept.revision,...extra})).status,400);
  assert.equal((await f.raw('billing',f.alice.token,{...payload,demoMode:false,revision:kept.revision})).status,400);
  const plain=(await f.api('billing',f.alice.token,{...profile,demoMode:false,cardNumber:'',revision:kept.revision})).profile;assert.equal(plain.hasSavedTestSecurity,false);
  assert.equal((await f.api('extension/billing','',packet)).card.cardSecurity,undefined);
 }finally{await f.close();}
});
