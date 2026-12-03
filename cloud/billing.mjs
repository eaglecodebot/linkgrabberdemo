import {createCipheriv,createDecipheriv,createHmac,hkdfSync,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {workflowSettings} from './workflow-settings.mjs';

// Documented test PANs from Stripe and Adyen; never infer test status from a user label.
export const TEST_CARD_NUMBERS=new Set(['4111111111111111','4242424242424242','5555555555554444','2223003122003222','4000056655665556','5200828282828210','5105105105105100','378282246310005','371449635398431','6011111111111117','6011000990139424','6011981111111113','3056930009020004','36227206271667','6555900000604105','3566002020360505','6200000000000005','6200000000000047','6205500000000000004','4000000000000002','4000000000009995','4000000000009987','4000000000009979','4000000000000069','4000000000000127','4000000000000119','4242424242424241','4000000000006975','4111111145551142','4111112014267661','4988438843884305','4166676667666746','4646464646464644','4444333322221111']);
export const BILLING_FIELDS=['firstName','lastName','country','postalCode'];
const failure=(message,status=400)=>Object.assign(new Error(message),{status});
function master(secret){
  if(!/^[a-f0-9]{64}$/i.test(secret||''))throw failure('Ask the administrator to configure the existing SCRIPT_ENCRYPTION_KEY before saving billing details.',503);
  return Buffer.from(secret,'hex');
}
function encryptionKey(secret){return Buffer.from(hkdfSync('sha256',master(secret),'Link Grabber billing v1','profile encryption',32));}
export function billingConnectionKey(user,secret){
  return createHmac('sha256',master(secret)).update(JSON.stringify(['billing connection v1',user._id,user.authVersion,Number(user.scriptVersion)||0])).digest('hex');
}
function authorizeConnection(user,value,secret){
  if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value)||!timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(billingConnectionKey(user,secret),'hex')))throw failure('Download your updated personal extension to connect your saved billing details.',401);
}
function open(record,secret){
  try{
    const bytes=Buffer.from(record.ciphertext,'base64'),decipher=createDecipheriv('aes-256-gcm',encryptionKey(secret),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(JSON.stringify([record._id,record.revision])));decipher.setAuthTag(bytes.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8'));
  }catch(e){if(e.status===503)throw e;throw failure('Saved billing details could not be opened. Restore the original SCRIPT_ENCRYPTION_KEY; do not replace it.',503);}
}
function seal(value,record,secret){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(secret),iv);cipher.setAAD(Buffer.from(JSON.stringify([record._id,record.revision])));
  const bytes=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');
}
function summary(value,record){
  return {configured:!!record,revision:record?.revision||null,updatedAt:record?.updatedAt||null,
    ...Object.fromEntries(BILLING_FIELDS.map(key=>[key,value?.[key]||''])),checkoutOrigin:value?.checkoutOrigin||'',
    demoMode:!!value?.demoMode,hasSavedTestSecurity:!!(value?.demoMode&&value?.cardSecurity),hasCard:!!value?.cardNumber,cardLast4:value?.cardNumber?.replace(/[ -]/g,'').slice(-4)||'',cardExpiry:value?.cardExpiry||''};
}
async function currentUser(repo,user){
  const current=await repo.userById(user._id);if(!current?.active||current.authVersion!==user.authVersion)throw failure('Your account changed. Log in again.',401);return current;
}
export async function readBilling(repo,user,secret){
  const record=await repo.billingProfile(user._id),value=record?open(record,secret):null;await currentUser(repo,user);
  return {profile:summary(value,record)};
}
export async function saveBilling(repo,user,input,secret){
  const allowed=new Set([...BILLING_FIELDS,'checkoutOrigin','cardNumber','cardExpiry','cardSecurity','demoMode','revision']);
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.has(key)))throw failure('Use the billing form fields only. Security codes can be saved only in demo mode for recognized test cards.');
  const previous=await repo.billingProfile(user._id);
  if((input.revision||null)!==(previous?.revision||null))throw failure('Your saved details changed in another window. Reload them before saving.',409);
  const old=previous?open(previous,secret):{},value={};
  for(const key of BILLING_FIELDS){
    if(typeof input[key]!=='string'||!input[key].trim()||input[key].length>(key==='postalCode'?40:120)||/[\u0000-\u001f\u007f]/.test(input[key]))throw failure('Enter a valid '+({firstName:'first name',lastName:'last name',country:'country',postalCode:'postal code'}[key])+'.');
    value[key]=input[key];
  }
  let origin=input.checkoutOrigin;
  if(!origin)origin=(await workflowSettings(repo)).startUrl;
  try{const url=new URL(origin);if(url.protocol!=='https:'||url.username||url.password)throw Error();value.checkoutOrigin=url.origin;}catch{throw failure('Enter the trusted HTTPS checkout website, or ask the admin to configure the Trial URL.');}
  const number=input.cardNumber===undefined?'':input.cardNumber,expiry=input.cardExpiry===undefined?'':input.cardExpiry;
  if(typeof number!=='string'||typeof expiry!=='string')throw failure('Enter valid card details.');
  if(number){if(!/^[0-9 -]{12,25}$/.test(number)||!/^\d{12,19}$/.test(number.replace(/[ -]/g,'')))throw failure('Enter a card number containing 12–19 digits.');value.cardNumber=number;}
  else value.cardNumber=old.cardNumber;
  value.cardExpiry=expiry||old.cardExpiry;
  if(!value.cardNumber||!value.cardExpiry||!/^(0[1-9]|1[0-2])\/?[0-9]{2}$/.test(value.cardExpiry))throw failure('Enter the card number and expiration in MM/YY.');
  if(input.demoMode!==undefined&&typeof input.demoMode!=='boolean')throw failure('Choose whether this is a demo profile.');
  value.demoMode=input.demoMode===true;
  if(input.cardSecurity!==undefined&&typeof input.cardSecurity!=='string')throw failure('Enter a test security code of 3 or 4 digits.');
  if(value.demoMode){
    if(!TEST_CARD_NUMBERS.has(value.cardNumber.replace(/[ -]/g,'')))throw failure('Saving a demo security code requires a recognized provider test card number. Use a listed demo card or turn off demo mode.');
    const sameCard=old.cardNumber?.replace(/[ -]/g,'')===value.cardNumber.replace(/[ -]/g,'');
    value.cardSecurity=input.cardSecurity||(old.demoMode&&sameCard?old.cardSecurity:'');
    if(!/^\d{3,4}$/.test(value.cardSecurity||''))throw failure('Enter a test security code of 3 or 4 digits for the demo card.');
  }else if(input.cardSecurity)throw failure('Security codes can be saved only for recognized demo cards. Real-card codes are entered for one run in the extension.');
  const record={_id:user._id,revision:randomUUID(),updatedAt:new Date().toISOString()};record.ciphertext=seal(value,record,secret);
  await currentUser(repo,user);await repo.saveBillingProfile(previous,record);
  return {profile:summary(value,record)};
}
export async function clearBilling(repo,user,input){
  const previous=await repo.billingProfile(user._id);
  if((input.revision||null)!==(previous?.revision||null))throw failure('Your saved details changed. Reload them before clearing.',409);
  await currentUser(repo,user);if(previous)await repo.clearBillingProfile(user._id,previous.revision);return {profile:summary(null,null)};
}
export async function extensionBilling(repo,user,packet,secret){
  authorizeConnection(user,packet.billingKey,secret);
  const record=await repo.billingProfile(user._id);if(!record)throw failure('Save your Trial billing details in your web panel before starting Trial.',409);
  const value=open(record,secret),current=await currentUser(repo,user);authorizeConnection(current,packet.billingKey,secret);
  if(packet.includeCard===false)return {profile:summary(value,record)};
  return {revision:record.revision,demoMode:!!value.demoMode,trialBilling:Object.fromEntries(BILLING_FIELDS.map(key=>[key,value[key]])),trialCheckoutOrigin:value.checkoutOrigin,
    card:{cardNumber:value.cardNumber,cardExpiry:value.cardExpiry,...(value.demoMode?{cardSecurity:value.cardSecurity}:{})}};
}
