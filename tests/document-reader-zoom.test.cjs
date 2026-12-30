'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../assets/document-reader.js'), 'utf8');

// Model a short, wide price sheet on a phone. Round and clamp scroll positions
// like a browser so accumulated errors across many touch events are observable.
async function phone() {
  const node = () => ({
    dataset:{}, style:{setProperty(k,v){this[k]=v;}}, classList:{toggle(){}},
    addEventListener(type,fn){this[type]=fn;}, setAttribute(){}, replaceChildren(){}, append(){}
  });
  const nodes = {}, get = id => nodes[id] ??= node();
  const stack = node(), sheet = node(), img = {naturalWidth:370,naturalHeight:280,decode:async()=>{}};
  const content = get('content');
  const size = () => parseFloat(stack.style['--width']) || 370;
  const height = () => size()*img.naturalHeight/img.naturalWidth;
  Object.assign(content, {
    clientWidth:390, clientHeight:707,
    getBoundingClientRect:()=>({left:0,top:63,width:390,height:707}),
    scrollTo({left=0,top=0}={}) {
      const room = parseFloat(stack.style['--zoom-room']) || 0;
      this.scrollLeft = Math.round(Math.max(0,Math.min(left,size()-370)));
      this.scrollTop = Math.round(Math.max(0,Math.min(top,Math.max(room,height()+24-707))));
    }
  });
  Object.assign(sheet, {
    offsetLeft:10,offsetTop:12,closest:()=>sheet,querySelector:s=>s==='img'?img:null,
    getBoundingClientRect:()=>({width:size(),height:height(),left:10-content.scrollLeft,top:75-content.scrollTop})
  });
  const elements = [stack,img,sheet];
  const document = {...node(),getElementById:get,createElement:()=>elements.shift(),elementFromPoint:()=>sheet};
  class Observer { observe(){} disconnect(){} }
  const window = {innerWidth:390,getSelection:()=>null};
  vm.runInNewContext(source,{document,window,AbortController,ResizeObserver:Observer,IntersectionObserver:Observer,
    setTimeout,clearTimeout,cancelAnimationFrame(){}});
  await new Promise(resolve=>window.PawsReader.open({file:{type:'image/png'},onReady:resolve}));
  const tap = (clientX,clientY) => stack.click({clientX,clientY,target:sheet});
  const touch = (type,x,y,gap) => content[type]({touches:[-1,1].map(sign=>({clientX:x+sign*gap/2,clientY:y}))});
  return {content,tap,touch,size};
}

test('tap keeps a point on a short page stationary even when the enlarged sheet fits on screen', async()=>{
  const {content,tap,size}=await phone();
  tap(310,295);
  assert.equal(size(),740);
  assert.equal(content.scrollLeft,300);
  assert.equal(content.scrollTop,220);
  tap(310,295);
  assert.deepEqual([size(),content.scrollLeft,content.scrollTop],[370,0,0]);
});

test('a moving pinch follows its original page point without rounding drift or a second tap', async()=>{
  const {content,tap,touch,size}=await phone();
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
