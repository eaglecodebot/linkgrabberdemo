const $ = id => document.getElementById(id);
import {BILLING_FIELDS} from './shared.js';
let managedUrls=false,managedBilling=false;
const fields = ['startUrl', 'step2StartUrl', 'step2SecondUrl', 'trialCheckoutOrigin', 'stepTimeoutSeconds', 'settleMilliseconds'];
const cardFields = ['cardNumber', 'cardExpiry', 'cardSecurity'];
async function send(type, payload = {}) { const r = await chrome.runtime.sendMessage({type, ...payload}); if (r?.error) throw new Error(r.error); return r; }
function error(message) { $('error').textContent = message; $('error').hidden = !message; }
function fill(config) {
  managedUrls=!!config.managedWorkflowUrls;managedBilling=!!config.managedBilling;
  $('managed-urls').hidden=!managedUrls;$('trial-alternates-setup').hidden=managedUrls;
  for(const key of ['startUrl','step2StartUrl','step2SecondUrl','trialAlternateUrls'])$(key).readOnly=managedUrls;
  $('billing-fields').hidden=managedBilling;$('managed-billing').hidden=!managedBilling;
  for (const field of fields) $(field).value = config[field] ?? '';
  for (const field of BILLING_FIELDS) $(field).value = config.trialBilling?.[field] ?? '';
  $('trialAlternateUrls').value = (config.trialAlternateUrls || []).join('\n');
  $('additionalOrigins').value = config.additionalOrigins.join('\n');
  $('steps').replaceChildren(...config.steps.map(s => { const li = document.createElement('li'); li.textContent = s.title; return li; }));
  $('step2Steps').replaceChildren(...(config.step2Steps || []).map(s => { const li = document.createElement('li'); li.textContent = s.title; return li; }));
}
async function refresh() {
  const status = await send('GET_STATUS');
  fill(status.config);
  $('cardStatus').textContent = status.hasCard ? 'Card details are ready for this browser session.' : 'No card details entered for this browser session.';
  $('clearCard').hidden = !status.hasCard;
}
function clearEntry() { for (const field of cardFields) $(field).value = ''; }
$('form').addEventListener('submit', async e => {
  e.preventDefault(); error(''); $('saved').textContent = '';
  try {
    const settings = Object.fromEntries(fields.map(field => [field, $(field).value.trim()]));
    settings.stepTimeoutSeconds = Number(settings.stepTimeoutSeconds); settings.settleMilliseconds = Number(settings.settleMilliseconds);
    settings.additionalOrigins = $('additionalOrigins').value.split(/\s+/).filter(Boolean);
    settings.trialAlternateUrls = $('trialAlternateUrls').value.split(/\s+/).filter(Boolean);
    settings.trialBilling = Object.fromEntries(BILLING_FIELDS.map(field => [field, $(field).value]));
    const card = Object.fromEntries(cardFields.map(field => [field, $(field).value]));
    if(managedUrls)for(const key of ['startUrl','step2StartUrl','step2SecondUrl','trialAlternateUrls'])delete settings[key];
    if(managedBilling)for(const key of ['trialBilling','trialCheckoutOrigin'])delete settings[key];
    await send('SAVE_SETTINGS', {settings, ...(!managedBilling&&Object.values(card).some(Boolean) ? {card} : {})});
    clearEntry();
    await refresh();
    $('saved').textContent = 'Saved.';
  } catch (e) { error(e.message); }
});
$('clearCard').addEventListener('click', async () => {
  try {
    error(''); await send('CLEAR_CARD'); clearEntry(); await refresh();
    $('saved').textContent = 'Card details cleared.';
  } catch (e) { error(e.message); }
});
$('defaults').addEventListener('click', async () => {
  try {
    error(''); await send('RESET_SETTINGS'); clearEntry(); await refresh();
    $('saved').textContent = 'Loaded the current workflow.json defaults.';
  } catch (e) { error(e.message); }
});
refresh().catch(e => error(e.message));
