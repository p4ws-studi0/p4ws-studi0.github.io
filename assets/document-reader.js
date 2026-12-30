// Reader works only with the private, tab-local file supplied by resource.js.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const vendor = '/assets/vendor/pdfjs-6.5.438/';
  let prepared;
  function preparePdf() {
    // Start the public PDF code and its worker while access is checked. No document data yet.
    if (!prepared) prepared = import(vendor + 'pdf.min.js').then(async api => {
      api.GlobalWorkerOptions.workerSrc = vendor + 'pdf.worker.min.js';
      const worker = new api.PDFWorker();
      await worker.promise;
      return {api, worker};
    }).catch(() => null);
    return prepared;
  }

  function open({url, file, title, onReady}) {
    const isPdf = file.type === 'application/pdf';
    const container = $('content');
    const stack = document.createElement('div');
    stack.className = 'stack';
    const session = new AbortController();
    const {signal} = session;
    const on = (target, type, handler, opts) => target.addEventListener(type, handler, {...opts, signal});
    const sheets = [], near = new Set();
    let worker, task, pdf, frame, current = 0, zoom = 1, width = 0, raf = 0, timer = 0;
    let pinch, ignoreTap = 0, failed = false;
    const viewport = new ResizeObserver(() => resize(zoom));
    const visible = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const item = sheets[Number(entry.target.dataset.page)];
        if (entry.isIntersecting) near.add(item);
        else {
          near.delete(item);
          release(item);
        }
      }
      drawVisible();
    }, {root:container, rootMargin:'320px 0px'});

    function reveal() {
      onReady?.();
      onReady = null;
    }

    function release(item) {
      item.render?.cancel();
      item.render = null;
      item.pending = null;
      const canvas = item.node.querySelector('canvas');
      if (canvas) {
        canvas.remove();
        canvas.width = canvas.height = 0;
      }
      item.drawn = 0;
      item.pdfPage?.cleanup();
    }

    function destroy() {
      session.abort();
      viewport.disconnect();
      visible.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      frame?.remove();
      for (const item of near) release(item);
      near.clear();
      // PDF.js only disposes workers it created itself.
      if (task) task.destroy().catch(() => {}).finally(() => worker.destroy());
      else worker?.destroy();
      container.replaceChildren();
      $('feedback').hidden = true;
    }

    function unavailable() {
      if (signal.aborted || failed) return;
      failed = true;
      $('controls').hidden = true;
      $('feedback').textContent = 'Preview unavailable. Download the original to open it.';
      $('feedback').hidden = false;
      container.hidden = true;
      reveal();
    }

    function addSheet(ratio) {
      const node = document.createElement('div');
      node.className = 'sheet';
      node.style.aspectRatio = String(ratio);
      node.dataset.page = sheets.length;
      node.setAttribute('role', 'group');
      node.setAttribute('aria-label', 'Page ' + (sheets.length + 1));
      sheets.push({node, drawn:0});
      stack.append(node);
    }

    // Keep the old raster until its sharper replacement is ready. Rendering only
    // nearby pages keeps handbooks from allocating a full document of canvases.
    async function draw(item) {
      if (item.pending === width) return;
      if (item.drawn === width) {
        item.render?.cancel();
        item.pending = item.render = null;
        return;
      }
      const target = width;
      const pending = () => !signal.aborted && near.has(item) && item.pending === target;
      item.render?.cancel();
      item.pending = target;
      try {
        const page = item.pdfPage ||= await pdf.getPage(Number(item.node.dataset.page) + 1);
        if (!pending()) return;
        const natural = page.getViewport({scale:1});
        const ratio = natural.width / natural.height;
        item.node.style.aspectRatio = String(ratio);
        const pixels = Math.min(target * Math.max(2, window.devicePixelRatio || 1),
          Math.sqrt(6000000 * ratio), 4096, 4096 * ratio);
        const view = page.getViewport({scale:pixels / natural.width});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        const render = item.render = page.render({canvas, viewport:view});
        await render.promise;
        if (!pending() || item.render !== render) return;
        item.node.replaceChildren(canvas);
        if (item === sheets[0]) reveal();
        item.drawn = target;
        item.pending = null;
        item.render = null;
      } catch (error) {
        if (pending() && error.name !== 'RenderingCancelledException') unavailable();
      }
    }
    // A large PNG scaled down by the compositor can lose fine print. Sample
    // from the original at the actual display size, never from the last zoom.
    function sampleImage() {
      const node = sheets[0].node, img = node.querySelector('img');
      const w = Math.round(width * (window.devicePixelRatio || 1));
      const h = Math.round(w * img.naturalHeight / img.naturalWidth);
      const previous = node.querySelector('canvas');
      if (w >= img.naturalWidth || w*h > 6000000 || w > 4096 || h > 4096) {
        previous?.remove();
        return;
      }
      if (previous?.width === w) return;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.setAttribute('aria-hidden','true');
      const ctx = canvas.getContext('2d');
      if (!ctx || !('imageSmoothingQuality' in ctx)) return;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = 'white';
      ctx.fillRect(0,0,w,h);
      ctx.drawImage(img,0,0,w,h);
      previous?.remove();
      node.append(canvas);
    }
    function drawVisible() {
      if (!width || signal.aborted || failed) return;
      if (!isPdf) return sampleImage();
      for (const item of near) void draw(item);
    }

    function syncPage() {
      raf = 0;
      if (sheets.length < 2) return;
      const mark = container.scrollTop + container.clientHeight * .4;
      let i = current;
      while (i && sheets[i].node.offsetTop > mark) i--;
      while (i+1 < sheets.length && sheets[i+1].node.offsetTop <= mark) i++;
      if (container.scrollTop + container.clientHeight >= container.scrollHeight - 1) i = sheets.length - 1;
      current = i;
      if (document.activeElement !== $('page')) $('page').value = i + 1;
      $('previous').disabled = !i;
      $('next').disabled = i === sheets.length - 1;
    }
    function go(i) {
      current = Math.max(0, Math.min(sheets.length - 1, i));
      const top = sheets[current].node.offsetTop - sheets[0].node.offsetTop;
      container.scrollTo({top, left:0, behavior:'instant'});
      syncPage();
    }
    function baseWidth() {
      const phone = window.innerWidth <= 720;
      return Math.min(container.clientWidth - (phone ? 20 : 48),
        phone ? 720 : Math.max(570, Math.min(container.clientHeight * .9, 790)));
    }
    function resize(next, x, y) {
      if (signal.aborted || !sheets.length || !container.clientWidth) return;
      zoom = Math.min(4, Math.max(.6, next));
      const nextWidth = Math.max(100, Math.round(baseWidth() * zoom));
      const sheet = sheets[current].node;
      const before = sheet.getBoundingClientRect();
      const bounds = container.getBoundingClientRect();
      x ??= bounds.left + bounds.width / 2;
      y ??= bounds.top + bounds.height / 2;
      const changed = width && width !== nextWidth;
      width = nextWidth;
      stack.style.setProperty('--width', width + 'px');
      stack.classList.toggle('zoomed', zoom > 1);
      if (changed && before.width) {
        const after = sheet.getBoundingClientRect();
        const scale = after.width / before.width;
        container.scrollBy(after.left - x + (x - before.left)*scale, after.top - y + (y - before.top)*scale);
      }
      $('scale').textContent = Math.round(zoom * 100) + '%';
      $('plus').disabled = zoom >= 4;
      $('minus').disabled = zoom <= .6;
      if (changed) {
        clearTimeout(timer);
        timer = setTimeout(drawVisible, 100);
      }
    }

    function print() {
      if (!isPdf) return window.print();
      if (frame) return frame.contentWindow.print();
      // Print the original PDF, including the offscreen pages and vector text.
      frame = document.createElement('iframe');
      frame.className = 'print-frame';
      frame.title = 'Print ' + title;
      frame.src = url;
      on(frame, 'load', () => {
        if (!signal.aborted) frame.contentWindow.print();
      }, {once:true});
      document.body.append(frame);
    }

    function ready() {
      if (signal.aborted) return;
      $('pages').hidden = sheets.length < 2;
      $('total').textContent = sheets.length;
      $('page').style.width = (String(sheets.length).length + 1.4) + 'ch';
      $('page').value = 1;
      $('controls').hidden = false;
      $('print').disabled = false;
      container.replaceChildren(stack);
      container.scrollTo(0,0);
      resize(1);
      syncPage();
      viewport.observe(container);
      if (isPdf) for (const {node} of sheets) visible.observe(node);
      else {
        sampleImage();
        reveal();
      }
    }

    async function init() {
      if (isPdf) {
        const [renderer, buffer] = await Promise.all([preparePdf(), file.arrayBuffer()]);
        if (signal.aborted) return;
        prepared = null;
        if (!renderer) return unavailable();
        worker = renderer.worker;
        task = renderer.api.getDocument({worker, data:buffer, standardFontDataUrl:vendor+'standard_fonts/',
          wasmUrl:vendor+'wasm/', iccUrl:vendor+'iccs/', isEvalSupported:false});
        task.onPassword = unavailable;
        pdf = await task.promise;
        if (signal.aborted) return;
        const first = await pdf.getPage(1);
        if (signal.aborted) return;
        const {width:w, height:h} = first.getViewport({scale:1});
        for (let i = 0; i < pdf.numPages; i++) addSheet(w/h);
        sheets[0].pdfPage = first;
      } else {
        const img = document.createElement('img');
        img.alt = title;
        img.draggable = false;
        img.src = url;
        await img.decode();
        if (signal.aborted) return;
        addSheet(img.naturalWidth/img.naturalHeight);
        sheets[0].node.append(img);
      }
      ready();
    }

    $('pages').hidden = $('controls').hidden = true;
    $('print').disabled = true;
    container.hidden = false;
    $('feedback').hidden = true;
    on($('previous'),'click',()=>go(current-1));
    on($('next'),'click',()=>go(current+1));
    on($('page'),'focus',e=>e.target.select());
    on($('page'),'blur',e=>{
      const value = Number(e.target.value);
      if (Number.isInteger(value) && value > 0) go(value - 1);
      e.target.value = current + 1;
    });
    on($('page'),'keydown',e=>{
      if (e.key === 'Escape') e.target.value = current + 1;
      if (e.key === 'Enter' || e.key === 'Escape') e.target.blur();
    });
    on($('minus'),'click',()=>resize(zoom-.25));
    on($('plus'),'click',()=>resize(zoom+.25));
    on($('scale'),'click',()=>resize(1));
    on($('fit'),'click',()=>resize((container.clientWidth-20)/baseWidth()));
    on($('print'),'click',print);
    on(container,'scroll',()=>{ if (!raf) raf = requestAnimationFrame(syncPage); },{passive:true});
    on(document,'keydown',e=>{
      if (onReady || !sheets.length || failed || e.defaultPrevented || e.target.matches('input,dialog *')) return;
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'p') { e.preventDefault(); print(); }
        return;
      }
      if (e.key === 'Escape') resize(1);
      if (container.scrollWidth > container.clientWidth) return;
      if (e.key === 'ArrowRight') go(current+1);
      if (e.key === 'ArrowLeft') go(current-1);
    });
    on(stack,'click',e=>{
      if (Date.now() > ignoreTap && e.target.closest('.sheet') && !window.getSelection()?.toString()) {
        resize(zoom > 1 ? 1 : 2, e.clientX, e.clientY);
      }
    });
    const distance = (a,b) => Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
    on(container,'touchstart',e=>{
      const [a,b] = e.touches;
      if (b) pinch = {zoom, distance:distance(a,b)};
    }, {passive:true});
    on(container,'touchmove',e=>{
      const [a,b] = e.touches;
      if (!b || !pinch?.distance) return;
      if (e.cancelable) e.preventDefault();
      resize(pinch.zoom*distance(a,b)/pinch.distance,(a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2);
    },{passive:false});
    on(container,'touchend',()=>{
      if (pinch) ignoreTap = Date.now()+400;
      pinch = null;
    },{passive:true});
    init().catch(unavailable);
    return destroy;
  }
  window.PawsReader = {preparePdf, open};
})();
