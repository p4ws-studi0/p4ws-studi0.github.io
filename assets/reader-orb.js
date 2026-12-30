import {MODE_DRAWS, resolvePreset} from './vendor/thinking-orbs-0.3.2/engine.es.js';

// Decorative only. Document access and rendering never wait for the animation.
const canvas = document.getElementById('workingOrb');
const ctx = canvas.getContext('2d');
if (ctx) {
  const size = canvas.width;
  const {mode, speed, opts} = resolvePreset('working', size);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = canvas.height = Math.round(size * dpr);
  ctx.scale(dpr, dpr);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const loading = document.getElementById('loading');
  let frame;

  function draw(now) {
    ctx.clearRect(0, 0, size, size);
    const time = reduced.matches ? 0.6 : now * speed / 1000;
    MODE_DRAWS[mode](ctx, size, time, root.classList.contains('dark'), opts);
    if (!reduced.matches) frame = requestAnimationFrame(draw);
  }
  function update() {
    cancelAnimationFrame(frame);
    if (!document.hidden && !loading.hidden && !canvas.hidden) draw(performance.now());
  }
  const observer = new MutationObserver(update);
  observer.observe(loading, {attributes:true, subtree:true, attributeFilter:['hidden']});
  observer.observe(root, {attributes:true, attributeFilter:['class']});
  document.addEventListener('visibilitychange', update);
  reduced.addEventListener('change', update);
  update();
}
