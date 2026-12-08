import {billingConnectionKey,readBilling} from './billing.mjs';
import JSZip from 'jszip';
import { readCaptureScript, captureSettings } from './capture.mjs';
import { hostPattern } from './extension-template/shared.js';
import { extensionRelease } from './extension-release.mjs';
import { workflowSettings, WORKFLOW_URL_FIELDS } from './workflow-settings.mjs';

// Template files are bundled code. Only connection data varies by signed-in user.
export async function extensionDownload(repo,user,panelOrigin,secret) {
  const data=await readCaptureScript(repo,user,panelOrigin,secret,{forExtension:true});
  const captureKey=data.script.match(/"captureKey":"([a-f0-9]{64})"/)?.[1];
  if(!captureKey)throw new Error('Your script needs a replacement before downloading an extension.');
  const settings=await captureSettings(repo);
  if(!settings.configured)throw new Error('The administrator must configure the main webpage before downloading an extension.');
  const release=await extensionRelease(),zip=new JSZip(),urls=await workflowSettings(repo);
  for(const [file,bytes] of release.files)zip.file(file,bytes);
  const profile=(await readBilling(repo,user,secret)).profile;
  const manifest=structuredClone(release.manifest);
  manifest.host_permissions=[...new Set([...(manifest.host_permissions||[]),hostPattern(panelOrigin),hostPattern(settings.pagePattern),...WORKFLOW_URL_FIELDS.filter(field=>urls[field]).map(field=>hostPattern(urls[field])),...urls.trialAlternateUrls.map(hostPattern),...(profile.checkoutOrigin?[hostPattern(profile.checkoutOrigin)]:[])])];
  zip.file('manifest.json',JSON.stringify(manifest,null,2)+'\n');
  zip.file('capture-connection.json',JSON.stringify({version:6,panelOrigin,captureKey,billingKey:billingConnectionKey(user,secret),username:data.owner.username,pagePattern:settings.pagePattern},null,2)+'\n');
  const workflow=JSON.parse(release.files.get('workflow.json').toString());
  zip.file('workflow.json',JSON.stringify({...workflow,...urls,managedWorkflowUrls:true,managedBilling:true},null,2)+'\n');
  zip.file('CAPTURE_SETUP.txt',`PERSONAL LINK GRABBER EXTENSION v1.13.0

Connected account: ${data.owner.username}

Extract this ZIP to a permanent folder. Open chrome://extensions, enable
Developer mode, choose Load unpacked and select the folder with manifest.json.
For an update, replace files in the SAME installed folder, press Reload, then
refresh already-open website tabs. Stop an active workflow before upgrading.

Buttons: Trial | Grab Links | Cancel (Career) | Cancel (Sales).

TRIAL DETAILS
Log in to your Link Grabber web panel and open Your Trial billing details.
Save your first name, last name, card number, expiry, country and postal code.
Demo mode also saves a test security code for your company sandbox-only cards.
No public provider card-number list is required.
Trial fetches your latest details automatically, including the saved demo code.
Other profiles ask for a security code in the popup for each new Trial run.
Edits apply on the next fresh Trial start; no new ZIP is needed for profile edits.
Clearing the profile blocks a new Trial until you save details again.
The HTTPS checkout website is pinned in your profile. Review it before saving.
Downloads declare the saved checkout website and fixed LinkedIn payment host
as required access. With that access granted, Trial starts without requesting
additional payment-host permission. Chrome controls installation/update
approvals. Withheld access or a newly configured website can still need consent.

GRAB LINKS
Uses the admin-configured page and services. It reuses a matching tab or opens
the configured page in the current tab; a new tab is used only when needed.
Sign in to the source website if asked, then click Grab Links again.
Success is shown only after the database confirms the save. Success, duplicate
and missing-link results appear on the webpage and in the colored popup status.
Ready links are scanned immediately, with up to 3 seconds for missing links.
Initial page loading and network/database saves can take longer.

PRIVATE CONNECTION
Keep this ZIP private. It contains capture and billing connection keys, giving
access to your saved Trial profile. It contains no panel password or saved card
values. Do not share the ZIP, installed folder or capture-connection.json.
Password changes, account disablement and script revocation revoke this
connection too. Regenerate your script, then download a new personal ZIP.
Reloading an old ZIP cannot restore a revoked connection.

Workflow URLs and Trial alternate pages come from the administrator and refresh
on workflow start. Saved user details are separate from those shared URLs.
Grab Links and both cancel workflows do not require a saved Trial billing profile.
Both cancel buttons share the admin Cancel & Refund URL 1 / URL 2 settings.
Sales uses the supplied smooth-scroll clicks, opens URL 2 after Confirm cancel,
and sends its final Submit once. Career retains the final support-link action.
The console capture script remains available separately in your web panel.
`);
  const buffer=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  // Recheck revocation and replacement after ZIP construction, before releasing it.
  const current=await readCaptureScript(repo,user,panelOrigin,secret,{forExtension:true});
  if(current.scriptId!==data.scriptId){const e=new Error('Your capture connection changed. Download the extension again.');e.status=409;throw e;}
  return {buffer,release:{id:release.id,version:release.version},filename:'Private_Workflow_'+data.owner.username+'_v'+release.version.replaceAll('.','_')+'.zip'};
}
