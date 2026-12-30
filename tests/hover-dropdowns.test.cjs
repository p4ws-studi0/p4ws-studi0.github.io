'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../assets/hover-dropdowns.js'), 'utf8');

function harness(hover = true) {
  const timers = new Map();
  let now = 0, id = 0;
  function tick(ms) {
    for (const [key, timer] of timers) {
      if (timer.time <= now + ms) { timers.delete(key); timer.fn(); }
    }
    now += ms;
  }
  function element() {
    const listeners = new Map();
    return {
      isConnected:true, children:[], style:{}, classList:{add(){}},
      addEventListener(name, fn) { listeners.set(name, [...(listeners.get(name) || []), fn]); },
      emit(name, props={}) {
        const event = {target:this, pointerType:'mouse', buttons:0, preventDefault(){}, stopPropagation(){}, ...props};
        for (const fn of listeners.get(name) || []) fn(event);
      },
      setAttribute(k,v){this[k]=v;}, getAttribute(k){return this[k];},
      contains(other){return this===other || this.children.includes(other);},
      closest(){return null;}, getClientRects(){return [{}];},
      matches(selector){return selector.includes('disabled') ? !!this.disabled : selector.includes('select') && !!this.options;},
      getBoundingClientRect(){return {top:200,bottom:240,width:180,left:0};},
      append(n){this.children.push(n);n.parentElement=this;},
      remove(){this.parentElement.children=this.parentElement.children.filter(c=>c!==this);},
    };
  }
  const document=element(), window=element();
  document.createElement=element;
  document.body=element();
  window.matchMedia=()=>({matches:hover});
  class Observer { observe(){} disconnect(){} }
  vm.runInNewContext(source,{window,document,Event,CSS:{supports:()=>false},MutationObserver:Observer,ResizeObserver:Observer,
    innerHeight:720,innerWidth:1200,clearTimeout:key=>timers.delete(key),
    setTimeout(fn,delay){timers.set(++id,{fn,time:now+delay});return id;}});
  function menu() {
    const button=element(), panel=element();
    const set=shown=>button.setAttribute('aria-expanded',String(shown));
    const open=()=>button.getAttribute('aria-expanded')==='true';
    const pin=window.PawsDropdowns.bind(button,panel,()=>set(true),()=>set(false));
    return {button,panel,open,pin};
  }
  return {menu,window,document,tick,element};
}

test('hover ignores touch, dragging, disabled triggers and quick flyovers',()=>{
  for (const hover of [true,false]) {
    const {menu,tick}=harness(hover), m=menu();
    for (const props of [{pointerType:'touch'},{buttons:1}]) {
      m.button.emit('pointerenter',props);tick(400);assert.ok(!m.open());
    }
    m.button.emit('pointerenter');tick(50);m.button.emit('pointerleave');tick(400);assert.ok(!m.open());
    m.button.disabled=hover;m.button.emit('pointerenter');tick(400);assert.ok(!m.open());
  }
});
test('pointer can cross the gap and switch menus even during a delayed close',()=>{
  const {menu,tick}=harness(), a=menu(), b=menu();
  a.button.emit('pointerenter');tick(180);assert.ok(a.open());
  a.button.emit('pointerleave');tick(90);a.panel.emit('pointerenter');tick(500);assert.ok(a.open());
  a.panel.emit('pointerleave');tick(150);b.button.emit('pointerenter');tick(110);assert.ok(!a.open());
  tick(80);assert.ok(b.open());b.button.emit('pointerleave');tick(300);assert.ok(!b.open());
});
test('a first click or focus in the search box keeps a preview open, Escape dismisses an untouched one',()=>{
  const {menu,tick,document}=harness();
  for (const method of ['pin','focus','escape']) {
    const m=menu();
    m.button.emit('pointerenter');tick(180);
    if (method==='pin') {assert.ok(m.pin());assert.ok(!m.pin());}
    if (method==='focus') m.panel.emit('focusin');
    if (method==='escape') document.emit('keydown',{key:'Escape'});
    m.button.emit('pointerleave');tick(400);assert.equal(m.open(),method!=='escape');
  }
});
test('field preview never focuses or commits on hover and emits exactly one input/change on selection',()=>{
  const {element,document,tick}=harness(), field=element(), calls=[];
  field.options=field.children;
  for (const label of ['All','Today','Disabled']) {
    const opt=element();opt.label=label;opt.index=field.options.length;opt.selected=!opt.index;opt.disabled=opt.index===2;
    field.append(opt);
  }
  field.focus=()=>calls.push('focus');
  field.dispatchEvent=e=>calls.push(e.type);
  document.emit('pointerover',{target:field,pointerType:'touch'});tick(300);assert.equal(document.body.children.length,0);
  document.emit('pointerover',{target:field});tick(200);
  const [panel]=document.body.children;
  document.emit('pointerout',{target:field});panel.emit('pointerenter');tick(500);
  assert.equal(document.body.children.length,1);assert.deepEqual(calls,[]);
  panel.emit('click',{target:panel.children[2]});assert.deepEqual(calls,[]);
  panel.emit('click',{target:panel.children[1]});
  assert.equal(field.selectedIndex,1);assert.deepEqual(calls,['focus','input','change']);assert.equal(document.body.children.length,0);
});
test('outside clicks, Escape and session loss discard previews without selecting',()=>{
  const {document,window,element,tick}=harness(), field=element();
  field.options=field.children;field.append(element());
  for (const action of ['pointerdown','keydown','paws-access-revoked']) {
    document.emit('pointerover',{target:field});tick(200);assert.equal(document.body.children.length,1);
    if(action==='paws-access-revoked')window.emit(action);else document.emit(action,{key:'Escape'});
    assert.equal(document.body.children.length,0);
  }
});
