'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../assets/document-reader.js'), 'utf8');

// Model a short, wide price sheet on a phone by default. Round and clamp scroll positions
// like a browser so accumulated errors across many touch events are observable.
async function openReader(viewportWidth=390) {
  const node = () => ({
    dataset:{}, style:{setProperty(k,v){this[k]=v;}}, classList:{toggle(){}},
    addEventListener(type,fn){this[type]=fn;}, setAttribute(){}, replaceChildren(){}, append(){}, select(){}
  });
  const nodes = {}, get = id => nodes[id] ??= node();
  const stack = node(), sheet = node(), img = {naturalWidth:370,naturalHeight:280,decode:async()=>{}};
  const content = get('content');
  const size = () => parseFloat(stack.style['--width']) || 370;
  const height = () => size()*img.naturalHeight/img.naturalWidth;
  Object.assign(content, {
    clientWidth:viewportWidth, clientHeight:707,
    getBoundingClientRect:()=>({left:0,top:63,width:viewportWidth,height:707}),
    scrollTo({left=0,top=0}={}) {
      const room = parseFloat(stack.style['--zoom-room']) || 0;
      this.scrollLeft = Math.round(Math.max(0,Math.min(left,size()-370)));
      this.scrollTop = Math.round(Math.max(0,Math.min(top,Math.max(room,height()+24-707))));
    }
  });
  Object.assign(sheet, {
    offsetLeft:10,offsetTop:12,closest:()=>sheet,querySelector:s=>s==='img'?img:null,
    getBoundingClientRect:()=>({
      width:size(),height:height(),left:10-content.scrollLeft,top:75-content.scrollTop,
      right:10-content.scrollLeft+size(),bottom:75-content.scrollTop+height()
    })
  });
  const elements = [stack,img,sheet];
  const document = {...node(),getElementById:get,createElement:()=>elements.shift(),elementFromPoint:()=>sheet};
  class Observer { observe(){} disconnect(){} }
  const window = {innerWidth:viewportWidth,getSelection:()=>null};
  vm.runInNewContext(source,{document,window,AbortController,ResizeObserver:Observer,IntersectionObserver:Observer,
    setTimeout,clearTimeout,requestAnimationFrame(fn){fn();},cancelAnimationFrame(){}});
  await new Promise(resolve=>window.PawsReader.open({file:{type:'image/png'},onReady:resolve}));
  const tap = (clientX,clientY) => stack.click({clientX,clientY,target:sheet});
  const touch = (type,x,y,gap) => content[type]({touches:[-1,1].map(sign=>({clientX:x+sign*gap/2,clientY:y}))});
  return {content,tap,touch,size,get};
}

test('typed zoom accepts percentages and decimals and preserves the existing zoom limits', async()=>{
  const {get,size} = await openReader();
  const scale = get('scale');
  const press = key => scale.keydown({key,preventDefault(){}});
  assert.equal(scale.value,'100%');
  scale.value = '137.5%';
  press('Enter');
  assert.deepEqual([scale.value,size()],['137.5%',509]);
  scale.value = '125,25';
  scale.blur();
  assert.equal(scale.value,'125.25%');
  scale.value = '200';
  press('Escape');
  assert.equal(scale.value,'125.25%');
  for (const invalid of ['', '0', '-8', '120px', '120%%']) {
    scale.value = invalid;
    scale.blur();
    assert.equal(scale.value,'125.25%');
  }
  scale.value = '800';
  press('Enter');
  assert.deepEqual([scale.value,get('plus').disabled],['400%',true]);
  scale.value = '40';
  scale.blur();
  assert.deepEqual([scale.value,get('minus').disabled],['60%',true]);
  get('fit').click();
  assert.deepEqual([scale.value,size()],['100%',370]);
});

test('one control fits the page to desktop width and restores the default zoom', async()=>{
  const {get,size} = await openReader(1200);
  const fit = get('fit'), initial = size();
  assert.equal(fit.title, 'Fit to width');
  assert.equal(fit.disabled, false);
  fit.click();
  assert.equal(size(),1180);
  assert.equal(fit.title, 'Reset zoom to 100%');
  fit.click();
  assert.equal(size(),initial);
  assert.equal(fit.title, 'Fit to width');
  const mobile = await openReader();
  assert.equal(mobile.get('fit').disabled,true);
  mobile.get('plus').click();
  assert.equal(mobile.get('fit').disabled,false);
  mobile.get('fit').click();
  assert.equal(mobile.size(),370);
});

test('edge fades track the clipped sheet and ignore blank space below a short document', async()=>{
  const {get,content} = await openReader();
  const edges = () => { content.scroll(); return get('viewer').dataset.fade; };
  assert.equal(edges(),'');
  get('scale').value = '200';
  get('scale').blur();
  assert.equal(edges(),'top left right');
  content.scrollTo({top:0,left:0});
  assert.equal(edges(),'right');
  get('scale').value = '400';
  get('scale').blur();
  content.scrollTo({top:0,left:0});
  assert.equal(edges(),'bottom right');
  content.scrollTo({top:50,left:50});
  assert.equal(edges(),'top bottom left right');
  content.scrollTo({top:2000,left:2000});
  assert.equal(edges(),'top left');
  get('fit').click();
  assert.equal(edges(),'');
});

test('tap keeps a point on a short page stationary even when the enlarged sheet fits on screen', async()=>{
  const {content,tap,size}=await openReader();
  tap(310,295);
  assert.equal(size(),740);
  assert.equal(content.scrollLeft,300);
  assert.equal(content.scrollTop,220);
  tap(310,295);
  assert.deepEqual([size(),content.scrollLeft,content.scrollTop],[370,0,0]);
});

test('a moving pinch follows its original page point without rounding drift or a second tap', async()=>{
  const {content,tap,touch,size}=await openReader();
  touch('touchstart',110,175,60);
  for (let i=1;i<=100;i++) {
    const f=i/100;
    touch('touchmove',110+20*f,175-10*f,60+60*f);
    assert.ok(Math.abs(content.scrollLeft-80*f)<1);
    assert.ok(Math.abs(content.scrollTop-110*f)<1);
  }
  touch('touchmove',148,185,120);
  assert.deepEqual([content.scrollLeft,content.scrollTop],[62,90]);
  content.touchend();
  tap(148,185);
  assert.equal(size(),740);
});
