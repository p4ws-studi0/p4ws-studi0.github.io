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
    const viewer = $('viewer'), container = $('content'), scale = $('scale'), fit = $('fit');
    const stack = document.createElement('div');
    stack.className = 'stack';
    const session = new AbortController();
    const {signal} = session;
    const on = (target, type, handler, opts) => target.addEventListener(type, handler, {...opts, signal});
    const sheets = [], near = new Set();
    let worker, task, pdf, frame, current = 0, zoom = 1, width = 0, raf = 0, timer = 0;
    let pinch, ignoreTap = 0, failed = false;
    const viewport = new ResizeObserver(entries => {
      if (entries.some(entry => entry.target === container)) resize(zoom);
      syncPage();
    });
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
      delete viewer.dataset.fade;
      $('feedback').hidden = true;
    }

    function unavailable() {
      if (signal.aborted || failed) return;
      failed = true;
      delete viewer.dataset.fade;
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

    function syncEdges() {
      // Measure the sheets themselves, excluding toolbar clearance and pinch padding.
      const bounds = container.getBoundingClientRect();
      const first = sheets[0].node.getBoundingClientRect();
      const last = sheets.length === 1 ? first : sheets[sheets.length - 1].node.getBoundingClientRect();
      const edges = [];
      if (first.top < bounds.top - .5) edges.push('top');
      if (last.bottom > bounds.top + container.clientHeight + .5) edges.push('bottom');
      if (first.left < bounds.left - .5) edges.push('left');
      if (first.right > bounds.left + container.clientWidth + .5) edges.push('right');
      const fade = edges.join(' ');
      if (viewer.dataset.fade !== fade) viewer.dataset.fade = fade;
    }
    function syncPage() {
      if (failed || signal.aborted || !sheets.length) return;
      syncEdges();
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
    function zoomText() {
      return Math.round(zoom * 10000) / 100 + '%';
    }
    // Keep the page and the point touched at the start of a pinch, even as
    // the page counter changes or the midpoint travels across the screen.
    function anchorAt(x, y) {
      const hit = document.elementFromPoint(x, y)?.closest('.sheet');
      const sheet = hit || sheets[current].node;
      const rect = sheet.getBoundingClientRect();
      const fraction = v => Math.max(0, Math.min(1, v));
      return {sheet, u:fraction((x-rect.left)/rect.width), v:fraction((y-rect.top)/rect.height)};
    }
    function resize(next, x, y, anchor) {
      if (signal.aborted || !sheets.length || !container.clientWidth) return;
      zoom = Math.min(4, Math.max(.6, next));
      const nextWidth = Math.max(100, Math.round(baseWidth() * zoom));
      const bounds = container.getBoundingClientRect();
      x ??= bounds.left + bounds.width / 2;
      y ??= bounds.top + bounds.height / 2;
      const changed = width && width !== nextWidth;
      if (changed && !anchor) anchor = anchorAt(x, y);
      width = nextWidth;
      stack.style.setProperty('--width', width + 'px');
      stack.classList.toggle('zoomed', zoom > 1);
      if (anchor) {
        const {sheet, u, v} = anchor;
        const rect = sheet.getBoundingClientRect();
        const left = sheet.offsetLeft + u * rect.width - (x - bounds.left);
        const top = sheet.offsetTop + v * rect.height - (y - bounds.top);
        if (sheets.length === 1) {
          // A short sheet may still fit the viewport at 2×. Preserve just
          // enough of the blank space below it to allow the requested scroll.
          const room = Math.max(0, Math.min(top, rect.height - rect.height / zoom));
          stack.style.setProperty('--zoom-room', Math.ceil(room) + 'px');
        }
        container.scrollTo({left, top, behavior:'instant'});
      }
      if (document.activeElement !== scale) scale.value = zoomText();
      const reset = zoom !== 1;
      fit.classList.toggle('reset', reset);
      fit.title = reset ? 'Reset zoom to 100%' : 'Fit to width';
      fit.setAttribute('aria-label', fit.title);
      fit.disabled = !reset && width === container.clientWidth - 20;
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
      viewport.observe(stack);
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
    on(scale,'focus',()=>scale.select());
    on(scale,'blur',()=>{
      if (scale.value === zoomText()) return;
      const value = scale.value.trim().replace(/\s*%$/, '').replace(',', '.');
      if (/^\d+(?:\.\d*)?$/.test(value) && Number(value) > 0) resize(Number(value)/100);
      scale.value = zoomText();
    });
    on(scale,'keydown',e=>{
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      if (e.key === 'Escape') scale.value = zoomText();
      scale.blur();
    });
    on(fit,'click',()=>resize(zoom === 1 ? (container.clientWidth-20)/baseWidth() : 1));
    on($('print'),'click',print);
    on(container,'scroll',()=>{
      if (!raf) raf = requestAnimationFrame(()=>{ raf = 0; syncPage(); });
    },{passive:true});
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
    function gesture([a,b]) {
      return {
        distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
        x:(a.clientX+b.clientX)/2, y:(a.clientY+b.clientY)/2
      };
    }
    on(container,'touchstart',e=>{
      if (e.touches.length !== 2 || !sheets.length) return;
      if (e.cancelable) e.preventDefault();
      const {distance, x, y} = gesture(e.touches);
      pinch = {zoom, distance, anchor:anchorAt(x,y)};
    }, {passive:false});
    on(container,'touchmove',e=>{
      if (e.touches.length !== 2 || !pinch?.distance) return;
      if (e.cancelable) e.preventDefault();
      const {distance, x, y} = gesture(e.touches);
      resize(pinch.zoom*distance/pinch.distance, x, y, pinch.anchor);
    },{passive:false});
    function endPinch() {
      if (pinch) ignoreTap = Date.now()+400;
      pinch = null;
    }
    on(container,'touchend',endPinch,{passive:true});
    on(container,'touchcancel',endPinch,{passive:true});
    init().catch(unavailable);
    return destroy;
  }
  window.PawsReader = {preparePdf, open};
})();
