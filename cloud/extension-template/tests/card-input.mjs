// Runs the shipped engine against controlled DOM objects with native-setter
// prototypes. These tests exercise event order without contacting a checkout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const engine = await fs.readFile(new URL('../engine.js', import.meta.url), 'utf8');
const config = JSON.parse(await fs.readFile(new URL('../workflow.json', import.meta.url), 'utf8'));
const step = id => config.steps.find(action => action.id === id);

function page() {
  const rect = {top:20,left:20,right:120,bottom:50,width:100,height:30};
  const styles = {display:'block', visibility:'visible', opacity:'1', overflowX:'visible', overflowY:'visible'};
  const doc = {location:{origin:'https://private.example'}, baseURI:'https://private.example/checkout', activeElement:null, hit:null, readyState:'complete'};
  doc.getElementById = id => id === 'payment-panel' ? panel : null;
  doc.elementFromPoint = () => doc.hit;
  class Event {
    constructor(type, init) { this.type = type; Object.assign(this, init); }
  }
  class Element {
    constructor(tagName, attrs = {}) {
      this.ownerDocument = doc; this.tagName = tagName; this.attrs = attrs;
      this.isConnected = true; this.events = []; this.queries = new Map();
    }
    getAttribute(key) {return this.attrs[key] ?? null;}
    getClientRects() {return this.hidden ? [] : [rect];}
    getBoundingClientRect() {return rect;}
    getRootNode() {return doc;}
    querySelectorAll(selector) {return this.queries.get(selector) || [];}
    matches(selector) {
      if (selector.includes(':disabled')) return Boolean(this.disabled);
      return this.tagName === 'INPUT' && /input/.test(selector) && !selector.includes('radio') && !selector.includes('checkbox') && selector !== 'input[type="hidden"]';
    }
    closest(selector) {return selector.includes('aria-busy') && this.busy ? this : null;}
    contains(node) {return node === this;}
    focus() {doc.activeElement = this;}
    blur() {doc.activeElement = null;}
    dispatchEvent(event) {this.events.push(event);return this.onEvent?.(event) !== false;}
    scrollIntoView(options) {this.scrolled = options;}
  }
  class Input extends Element {
    constructor(value = '') {super('INPUT');this.actual = value;this.labels=[];this.validity={valid:true};}
    get value() {return this.actual;}
    set value(value) {this.actual = value;}
  }
  class Select extends Element {
    constructor(options) {
      super('SELECT');
      this.options = options.map(([value,label], index) => ({value,label,index,selected:false,closest(){return null;}}));
      this.selectedIndex = 0;
    }
    set selectedIndex(index) { for (const option of this.options) option.selected = option.index === index; }
  }
  Object.assign(doc, {defaultView:{innerWidth:800,innerHeight:600,frameElement:null,getComputedStyle:()=>styles,HTMLInputElement:Input,HTMLSelectElement:Select,InputEvent:Event,Event}, queries:new Map()});
  doc.querySelectorAll = selector => doc.queries.get(selector) || [];
  const panel = new Element('SECTION');
  const trigger = new Element('BUTTON', {'aria-controls':'payment-panel'});
  doc.queries.set('button[aria-label="Credit/Debit card"][aria-controls], button[aria-controls][aria-expanded]:has(.credit-card-accordion-item)', [trigger]);
  const context = {document:doc, setTimeout, Date, URL};
  vm.runInNewContext(engine,context);
  return {E:context.PrivateWorkflow, doc, Input, Select, Element, panel};
}
test('Other matches the visible survey row across wrappers and generated IDs', () => {
  const {E, doc, Element} = page();
  const checkbox = 'input[type="checkbox"]';
  const group = 'fieldset, [role="group"], form';
  const survey = new Element('FIELDSET');
  const row = new Element('DIV');
  const wrapper = new Element('DIV');
  const text = new Element('SPAN');
  const other = new Element('INPUT', {id: 'new-id-from-the-site'});
  const visualLabel = new Element('LABEL');
  const decoy = new Element('INPUT', {'aria-label': 'Other'});
  text.textContent = ' Other ';
  text.closest = selector => selector === group ? survey : null;
  text.parentElement = wrapper;
  wrapper.parentElement = row;
  row.parentElement = survey;
  other.labels = [visualLabel];
  other.checked = false;
  other.getClientRects = () => [];
  other.matches = selector => selector === 'input[type="radio"], input[type="checkbox"]';
  row.queries.set(checkbox, [other]);
  const configured = {action: 'check', locators: [{surveyChoice: 'Other', authoritative: true}]};
  doc.queries.set(`:is(${group}) ${checkbox}`, [other]);
  doc.queries.set(`:is(${group}) :is(p, span, label, div)`, [text]);
  doc.queries.set(checkbox, [decoy, other]);
  assert.equal(E.inspectSurveyChoice([], 'Other').visibleCount, 1);
  assert.equal(E.resolve(configured).element, other);
  assert.equal(E.postcondition(configured, {}), false);
  doc.hit = visualLabel;
  other.click = () => { other.checked = true; };
  assert.equal(E.perform(configured, {}, other), true);
  assert.equal(E.postcondition(configured, {}), true);
  text.hidden = true;
  assert.equal(E.inspectSurveyChoice([], 'Other').visibleCount, 0);
  assert.equal(E.resolve(configured).element, null);
});
test('Survey Other uses the accessible label and waits when two matching survey checkboxes are visible', () => {
  const {E, doc, Element} = page();
  const other = new Element('INPUT', {'aria-label': 'Other'});
  const duplicate = new Element('INPUT', {'data-test-text-selectable-option__input': 'Other'});
  const selector = ':is(fieldset, [role="group"], form) input[type="checkbox"]';
  const configured = {action: 'check', locators: [{surveyChoice: 'Other', authoritative: true}]};
  doc.queries.set(selector, [other]);
  assert.equal(E.resolve(configured).element, other);
  doc.queries.set(selector, [other, duplicate]);
  assert.equal(E.inspectSurveyChoice([], 'Other').visibleCount, 2);
  assert.equal(E.resolve(configured, {index: 1}).blocked, true);
});
test('billing entry scrolls smoothly and types each character without a paste event', async () => {
  const {E, doc, Input, panel} = page();
  const input = new Input('existing');
  input.labels = [{textContent:'First name'}];
  panel.queries.set('input[type="text"]',[input]);
  doc.hit = input;
  const action = step('first-name');
  const task = {index:9,values:{firstName:' Éva '},smoothScroll:true};
  const resolved = E.resolve(action,task);
  assert.equal(resolved.element,input);
  E.scrollIntoView(input,false,task.smoothScroll);
  assert.equal(input.scrolled.behavior,'smooth');
  assert.equal(await E.typeGradually(action,task,input,()=>true),true);
  assert.equal(input.value,' Éva ');
  assert.equal(E.postcondition(action,task),true);
  const edits = input.events.filter(event => event.type === 'input' && event.inputType === 'insertText');
  assert.deepEqual(edits.map(event=>event.data), [...task.values.firstName]);
  assert.equal(input.events.some(event => event.type === 'paste' || event.inputType === 'insertFromPaste'),false);
  assert.equal(input.events.filter(event => event.type === 'change').length,1);
});
test('typing stops if the workflow stops during an input event', async () => {
  const {E, doc, Input, panel} = page();
  const input = new Input();
  input.labels = [{textContent:'Postal code'}];
  panel.queries.set('input[type="text"]',[input]);
  doc.hit = input;
  let active=true;
  input.onEvent = event => {if (event.type === 'input') active=false;};
  const action = step('postal'),task={index:15,values:{postalCode:'001 07'}};
  assert.equal(await E.typeGradually(action,task,input,()=>active),false);
  assert.equal(input.value,'0');
  assert.equal(input.events.some(event=>event.type==='change'),false);
});
test('the stored expiry tolerates a separator added by the site during typing', async () => {
  const {E, doc, Input, panel} = page();
  const input = new Input();
  const action = step('card-expiry'),task={index:12,values:{cardExpiry:'12/39'}};
  panel.queries.set(action.locators[0].css,[input]);
  doc.hit = input;
  input.onEvent = event => {if(event.type === 'input' && input.value === '12') input.value += '/';};
  assert.equal(await E.typeGradually(action,task,input,()=>true),true);
  assert.equal(input.value,'12/39');
  assert.equal(E.postcondition(action,task),true);
  assert.equal(input.events.some(event=>event.type==='input' && event.data==='/'),false);
});
test('the country dropdown chooses the configured label or code and rejects missing choices', () => {
  const {E,doc,Select,panel}=page();
  const select=new Select([['GB','United Kingdom'],['IN','India']]);
  const action=step('country');
  panel.queries.set(action.locators[0].css,[select]);doc.hit=select;
  assert.equal(E.resolve(action,{index:14,values:{country:'Missing'}}).element,null);
  const task={index:14,values:{country:'India'}};
  assert.equal(E.resolve(action,task).element,select);
  assert.equal(E.perform(action,task,select),true);
  assert.equal(select.options[1].selected,true);
  assert.equal(E.postcondition(action,{values:{country:'IN'}}),true);
  assert.deepEqual(select.events.map(event=>event.type),['input','change']);
});
test('the checkout button waits for Save to disappear and for the payment UI to settle', () => {
  const {E,doc,Element}=page();
  const finish=step('finish');
  const save=new Element('BUTTON'), order=new Element('BUTTON');
  doc.queries.set(finish.waitForHidden[0],[save]);
  doc.queries.set(finish.locators[0].css,[order]);
  doc.hit=order;
  const task={index:17,transitionAt:Date.now()-5000};
  assert.equal(E.resolve(finish,task).element,null);
  save.hidden=true;
  assert.equal(E.resolve(finish,{...task,transitionAt:Date.now()}).element,null);
  assert.equal(E.resolve(finish,task).element,order);
});
test('a readable nested card frame is searched even if its document URL is srcdoc', () => {
  const {E,Input,Element,panel}=page();
  const outer=new Element('IFRAME'), inner=new Element('IFRAME'), isolated=new Element('IFRAME');
  const card=new Input('');
  const action=step('card-number');
  panel.queries.set('iframe',[outer,isolated]);
  outer.contentDocument={location:{origin:'null'},readyState:'complete',querySelectorAll:selector=>selector==='iframe'?[inner]:[]};
  inner.contentDocument={location:{origin:'null'},readyState:'complete',querySelectorAll:selector=>selector===action.locators[0].css?[card]:[]};
  isolated.contentDocument=null;
  assert.equal(E.resolve(action,{index:11}).element,card);
});
test('the card frame probe selects the configured origin only inside the payment panel', () => {
  const {E,doc,Element,panel}=page();
  const real=new Element('IFRAME',{src:'https://payments.example/card?private=1'});
  const wrong=new Element('IFRAME',{src:'https://other.example/card'});
  const outside=new Element('IFRAME',{src:'https://payments.example/other'});
  panel.queries.set('iframe',[real,wrong]);doc.queries.set('iframe',[real,wrong,outside]);
  const report=E.inspectFrame([],'iframe','https://payments.example');
  assert.equal(report.visibleCount,1);
  assert.equal(report.elements[0],real);
});

test('a redirected payment frame inside a readable wrapper can be found without its original src matching', () => {
  const {E,doc,Element,panel}=page();
  const wrapper=new Element('IFRAME',{src:'/card-shell'});
  const terminal=new Element('IFRAME',{src:'/billing-loader'});
  terminal.contentDocument=null;
  const childDoc={...doc,defaultView:{...doc.defaultView,frameElement:wrapper},querySelectorAll:selector=>selector==='iframe'?[terminal]:[],elementFromPoint:()=>terminal};
  terminal.ownerDocument=childDoc;
  terminal.clientTop=terminal.clientLeft=wrapper.clientTop=wrapper.clientLeft=0;
  wrapper.contentDocument=childDoc;
  panel.queries.set('iframe',[wrapper]);
  doc.hit=wrapper;
  const origin='https://payments.example';
  const result=E.inspectFrame([],'iframe',origin);
  assert.equal(result.visibleCount,1);
  assert.equal(result.elements[0],terminal);
  assert.equal(E.childPoint([],'iframe',{x:10,y:10},origin).clear,true);
  doc.hit=new Element('DIV');
  assert.equal(E.childPoint([],'iframe',{x:10,y:10},origin).clear,false);
});
