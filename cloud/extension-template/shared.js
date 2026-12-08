export const ACTIVE = new Set(['running', 'paused', 'needs_access', 'needs_payment_frame']);
export const BILLING_FIELDS = ['firstName', 'lastName', 'country', 'postalCode'];
export const WORKFLOW_NAMES = {1: 'Trial', 2: 'Cancel (Career)', 3: 'Cancel (Sales)'};
export const NEW_RUN_HINT = 'Choose Trial, Cancel (Career), or Cancel (Sales) to begin a new run.';
export function cardValues(value) {
  const {cardNumber, cardExpiry, cardSecurity} = value || {};
  if (![cardNumber, cardExpiry, cardSecurity].every(field => typeof field === 'string') ||
      !/^[0-9 -]+$/.test(cardNumber) || !/^\d{12,19}$/.test(cardNumber.replace(/[ -]/g, '')) ||
      !/^(0[1-9]|1[0-2])\/?[0-9]{2}$/.test(cardExpiry) || !/^\d{3,4}$/.test(cardSecurity)) {
    throw new Error('Enter the card number, expiration in MM/YY, and security code in Settings.');
  }
  return {cardNumber, cardExpiry, cardSecurity};
}
export function usesCardCheckout(config) {
  return config.steps?.some(step => step.cardField) || false;
}
export function checkoutOrigins(config) {
  const urls = config.trialCheckoutOrigin ? [config.trialCheckoutOrigin] : [config.startUrl, ...(config.trialAlternateUrls || [])];
  return [...new Set(urls.map(originOf).filter(origin => origin.startsWith('https://')))];
}
const LINKEDIN_CHECKOUT_ORIGINS = new Set(['https://www.linkedin.com','https://linkedin.com']);
const LINKEDIN_PAYMENT_ORIGIN = 'https://payment.www.linkedin.com';
export function isLinkedInCheckoutOrigin(url) {
  try { return LINKEDIN_CHECKOUT_ORIGINS.has(originOf(url)); } catch { return false; }
}
export function paymentFrameOrigin(config) {
  if (!usesCardCheckout(config)) return '';
  return checkoutOrigins(config).some(isLinkedInCheckoutOrigin) ? LINKEDIN_PAYMENT_ORIGIN : '';
}
export function originOf(value) {
  const u = new URL(value);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new Error('Use an HTTP or HTTPS URL without credentials.');
  return u.origin;
}
export function hostPattern(value) {
  const u = new URL(originOf(value));
  return `${u.protocol}//${u.hostname}/*`;
}
export function sameStartingPage(actual, expected) {
  try {
    const a = new URL(actual), b = new URL(expected);
    const path = p => p === '/' ? p : p.replace(/\/$/, '');
    return a.origin === b.origin && path(a.pathname) === path(b.pathname) && a.search === b.search && (!b.hash || a.hash === b.hash);
  } catch { return false; }
}
export function matchesStartingPage(actual, config) {
  const alternates = [2, 3].includes(config.workflowNumber) ? [] : (config.trialAlternateUrls || []);
  return [config.startUrl, ...alternates].some(url => sameStartingPage(actual, url));
}
export function workflowConfig(config, number = 1, previousRun = null) {
  if (![1, 2, 3].includes(number)) throw new Error('Choose Trial, Cancel (Career), or Cancel (Sales).');
  const {step2StartUrl, step2SecondUrl, step2Steps, salesSteps, trialAlternateUrls = [], trialBilling, trialCheckoutOrigin, trialCardFrameOrigin, trialChatTooltip, ...base} = config;
  const previous = previousRun?.config;
  // Recover URLs from the matching setup. Both cancellation workflows share a URL pair.
  if (number !== 1) {
    const recover = !config.managedWorkflowUrls && [2, 3].includes(previous?.workflowNumber) && !step2StartUrl && !step2SecondUrl;
    return {...base, workflowNumber: number, startUrl: step2StartUrl || (recover ? previous.startUrl : '') || '',
      secondUrl: step2SecondUrl || (recover ? previous.secondUrl : '') || '', steps: (number === 2 ? step2Steps : salesSteps) || []};
  }
  const recover = !config.managedWorkflowUrls && previous && (previous.workflowNumber || 1) === 1 && !base.startUrl;
  const steps = trialChatTooltip && Array.isArray(base.steps)
    ? base.steps.map((step, index) => index === 0 ? step : {...step, before: [trialChatTooltip, ...(step.before || [])]})
    : base.steps;
  return {...base, steps, trialAlternateUrls, trialBilling, trialCheckoutOrigin, workflowNumber: 1, startUrl: base.startUrl || (recover ? previous.startUrl : '')};
}
export function mergeSettings(defaults, settings) {
  const merged = {...defaults, ...settings, steps: defaults.steps, step2Steps: defaults.step2Steps, salesSteps: defaults.salesSteps, trialChatTooltip: defaults.trialChatTooltip};
  const legacy = ['110001', '110002', '110003', '110006', '110011', '110020'];
  if (settings.delhiPincodes?.length === legacy.length && legacy.every(pin => settings.delhiPincodes.map(String).includes(pin))) merged.delhiPincodes = defaults.delhiPincodes;
  if (usesCardCheckout(defaults)) {
    const billing = settings.trialBilling || defaults.trialBilling;
    merged.trialBilling = Object.fromEntries(BILLING_FIELDS.map(key => [key, typeof billing?.[key] === 'string' ? billing[key] : '']));
    for (const key of ['pincode', 'pincodeMode', 'pincodeSelector', 'delhiPincodes', 'trialCardFrameOrigin']) delete merged[key];
  }
  return merged;
}
export function validateSettings(config) {
  let configured = false;
  if (config.startUrl || config.trialAlternateUrls?.length) { validateConfig(workflowConfig(config, 1)); configured = true; }
  if (config.step2StartUrl || config.step2SecondUrl) { validateConfig(workflowConfig(config, 2)); configured = true; }
  if (!configured) throw new Error('Enter the Trial URL or both Cancel & Refund URLs before saving.');
}
export function validateConfig(config) {
  const cancel = [2, 3].includes(config.workflowNumber);
  if (cancel && (!config.startUrl || !config.secondUrl)) throw new Error('Set both Cancel & Refund URLs in Settings or workflow.json first.');
  if (!config.startUrl) throw new Error('Set your starting page in Settings or workflow.json first.');
  originOf(config.startUrl);
  const alternates = cancel ? [] : (config.trialAlternateUrls ?? []);
  if (!Array.isArray(alternates)) throw new Error('trialAlternateUrls must be an array of full HTTP or HTTPS URLs.');
  for (const url of alternates) {
    if (typeof url !== 'string' || !url.trim()) throw new Error('Each Trial alternate must be a full HTTP or HTTPS URL.');
    originOf(url);
  }
  if (!Array.isArray(config.additionalOrigins)) throw new Error('additionalOrigins must be an array.');
  const origins = [...new Set([originOf(config.startUrl), ...alternates.map(originOf), ...(cancel ? [originOf(config.secondUrl)] : []), ...config.additionalOrigins.map(originOf)])];
  if (!(config.stepTimeoutSeconds >= 10 && config.stepTimeoutSeconds <= 1800)) throw new Error('Step timeout must be 10–1800 seconds.');
  if (!(config.settleMilliseconds >= 200 && config.settleMilliseconds <= 5000)) throw new Error('Settle time must be 200–5000 milliseconds.');
  if (!Array.isArray(config.steps) || config.steps.length === 0) throw new Error('The workflow has no steps.');
  if (usesCardCheckout(config)) {
    const checkout = checkoutOrigins(config);
    if (!checkout.length) throw new Error('Set an HTTPS checkout origin in Settings to use card checkout.');
    if (config.trialCheckoutOrigin) origins.push(...checkout.filter(origin => !origins.includes(origin)));
    const payment = paymentFrameOrigin(config);
    if (payment && !origins.includes(payment)) origins.push(payment);
  }
  if (config.pincodeMode === undefined) return origins;
  if (!['random', 'fixed'].includes(config.pincodeMode)) throw new Error('Choose random or fixed pincode mode.');
  const pins = config.pincodeMode === 'fixed' ? [config.pincode] : config.delhiPincodes;
  if (!Array.isArray(pins) || pins.length === 0 || pins.some(p => !/^110\d{3}$/.test(String(p)))) throw new Error('Enter six-digit Delhi pincodes beginning with 110.');
  return origins;
}
export function newRun(config, tabId, random = crypto.getRandomValues(new Uint32Array(1))[0]) {
  const allowedOrigins = validateConfig(config), now = Date.now();
  const pins = config.pincodeMode === 'fixed' ? [config.pincode] : config.delhiPincodes;
  const values = usesCardCheckout(config) ? {...config.trialBilling} : pins?.length ? {pincode: String(pins[random % pins.length])} : {};
  return {id: crypto.randomUUID(), status: 'running', tabId, config, allowedOrigins,
    index: 0, phase: 'waiting', startedAt: now, stepStartedAt: now,
    deadlineAt: now + config.stepTimeoutSeconds * 1000, values,
    message: 'Waiting for the configured starting page.', log: []};
}
export function logRun(run, message) {
  run.message = message;
  run.log = [...(run.log || []), {at: Date.now(), message}].slice(-80);
  return run;
}
export function advance(run) {
  run.previousActionAt = run.pending?.sentAt || run.pending?.at || Date.now();
  run.previousDocumentId = run.pending?.documentId;
  run.previousUrl = run.pending?.url;
  run.index += 1;
  run.phase = 'waiting';
  run.pending = null;
  run.stepStartedAt = Date.now();
  run.deadlineAt = Date.now() + run.config.stepTimeoutSeconds * 1000;
  return logRun(run, `Waiting for action ${run.index + 1}: ${run.config.steps[run.index].title}.`);
}
export function frameKey(parentFrameId, prefix, css) {
  return JSON.stringify([parentFrameId, prefix, css]);
}
export function contextPlan(run, step) {
  if (!step) return {available: false, hops: []};
  const origin = step.cardField && run.config ? paymentFrameOrigin(run.config) : '';
  if (origin) {
    const key = JSON.stringify(['card-frame', origin]);
    const hops = [{key, kind:'card-frame', origin, parentFrameId:0, prefix:[], css:'iframe'}];
    const binding = run.frameBindings?.[key];
    const inventory = run.frameInventory?.[key];
    if (binding && inventory?.count === 1 && inventory.visibleCount === 1 && Date.now() - inventory.probedAt < 3000) {
      return {available:true, frameId:binding.frameId, step:{...step, cardPanel:false, context:[]}, hops};
    }
    return {available:false, hops, reason:'Waiting for the LinkedIn payment frame to load.'};
  }
  let frameId = 0, prefix = [];
  const context = step.context || [], hops = [];
  // An action may be on the main page while the embedded page stays mounted.
  if (step.topLevelTarget && context.some(part => part.kind === 'frame')) {
    const surveyChoice = step.topLevelTarget.surveyChoice;
    const key = JSON.stringify(surveyChoice ? ['target', 'survey', surveyChoice] : ['target', step.id]);
    hops.push({key, kind: 'target', parentFrameId: 0, prefix: [],
      css: surveyChoice ? undefined : step.topLevelTarget, surveyChoice});
    const inventory = run.frameInventory?.[key];
    if (!inventory?.ready || Date.now() - inventory.probedAt > 1500) return {available: false, hops, reason: 'Checking whether the control is on the main page or in the captured frame.'};
    if (inventory.visibleCount > 0) {
      const locators = surveyChoice && step.action === 'check' ? [{surveyChoice, authoritative: true}] : step.locators;
      return {available: true, frameId: 0, step: {...step, context: [], locators}, hops, fallback: true};
    }
  }
  for (let i = 0; i < context.length; i++) {
    const part = context[i];
    if (part.kind !== 'frame') { prefix.push(part); continue; }
    const key = frameKey(frameId, prefix, part.css);
    hops.push({key, parentFrameId: frameId, prefix, css: part.css});
    const inventory = run.frameInventory?.[key], binding = run.frameBindings?.[key];
    if (binding && inventory?.count === 1 && inventory.visibleCount === 1) {
      frameId = binding.frameId; prefix = []; continue;
    }
    // The site can render the same survey directly after a redirect. A real
    // captured frame, including a hidden or still-loading one, prevents fallback.
    if (frameId === 0 && step.allowTopLevelFallback && !context.slice(i + 1).some(p => p.kind === 'frame') && inventory?.ready && inventory.count === 0 && Date.now() - inventory.since >= 1500) {
      return {available: true, frameId: 0, step: {...step, context: [...prefix, ...context.slice(i + 1)]}, hops, fallback: true};
    }
    return {available: false, hops, reason: inventory?.count > 1 ? 'More than one captured frame is present.' : inventory?.count === 0 ? 'Waiting for the captured frame or the survey on the main page.' : 'Connecting to the embedded page.'};
  }
  return {available: true, frameId, step: {...step, context: prefix}, hops};
}
export function redactedDiagnostics(run, version) {
  if (!run) return {version, status: 'idle'};
  const hidden = [run.config.startUrl, ...(run.config.trialAlternateUrls || []), run.config.secondUrl, ...(run.allowedOrigins || []), ...Object.values(run.values || {}).filter(v => typeof v === 'string' && v.length >= 3)].filter(Boolean).sort((a, b) => b.length - a.length);
  function clean(value) {
    if (typeof value === 'string') { for (const secret of hidden) value = value.replaceAll(secret, '[private value]'); return value.replace(/https?:\/\/[^\s"'<>]+/g, '[private page]'); }
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, clean(v)]));
    return value;
  }
  return clean({version, workflowStep: run.config.workflowNumber || 1, status: run.status, action: run.index + 1, totalActions: run.config.steps.length,
    actionName: run.config.steps[run.index]?.title, phase: run.phase, message: run.message,
    frames: Object.entries(run.actors || {}).map(([frameId, actor]) => ({frameId: Number(frameId), parentFrameId: actor.parentFrameId, readyState: actor.readyState, lastSeenSecondsAgo: Math.round((Date.now() - actor.at) / 1000)})),
    contexts: Object.values(run.frameInventory || {}).map(info => ({count: info.count, visibleCount: info.visibleCount, ready: info.ready})),
    lastInjectionError: run.lastInjectionError || null, recentActivity: (run.log || []).slice(-25)});
}
