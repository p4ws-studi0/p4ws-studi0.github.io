(() => {
  'use strict';

  const preference = 'paws.snow';

  function fillSnowfall(field, icon, dark) {
    const area = innerWidth * innerHeight;
    const count = dark
      ? Math.min(120, Math.max(32, Math.round(area / 10500)))
      : Math.min(52, Math.max(14, Math.round(area / 27000)));
    const minCrystalSize = dark ? 10 : 8;
    const flakes = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      const crystal = !dark || i % 7 === 0;
      const flake = crystal ? icon.cloneNode(true) : document.createElement('i');
      const size = crystal ? minCrystalSize + depth * 7 : 2 + depth * 4;
      const seconds = 10 + (1 - depth) * 12;
      flake.style.left = `${(i + Math.random()) / count * 100}%`;
      flake.style.width = flake.style.height = `${size}px`;
      flake.style.opacity = dark ? 0.35 + depth * 0.55 : 0.24 + depth * 0.22;
      flake.style.setProperty('--fall', `${seconds}s`);
      flake.style.setProperty('--drift', `${10 + Math.random() * 26}px`);
      // Start at different heights so turning on the snow feels immediate.
      flake.style.animationDelay = `${-Math.random() * seconds}s`;
      flakes.append(flake);
    }
    field.replaceChildren(flakes);
  }

  // The footer partial can arrive before or after this script.
  customElements.define('paws-snow', class extends HTMLElement {
    connectedCallback() {
      this.button = this.querySelector('button');
      this.button.onclick = () => {
        const enabled = this.button.getAttribute('aria-pressed') !== 'true';
        this.setSnow(enabled);
        try {
          if (enabled) sessionStorage.setItem(preference, 'on');
          else sessionStorage.removeItem(preference);
        } catch { /* Snow still works on the current page with storage disabled. */ }
      };
      this.restore();
      window.addEventListener('pageshow', this.restore);
      this.hidden = false;
    }

    disconnectedCallback() {
      window.removeEventListener('pageshow', this.restore);
      this.setSnow(false);
    }

    restore = () => {
      let enabled = false;
      try { enabled = sessionStorage.getItem(preference) === 'on'; } catch { return; }
      this.setSnow(enabled);
    };

    setSnow(enabled) {
      if (this.button.getAttribute('aria-pressed') === String(enabled)) return;
      this.button.setAttribute('aria-pressed', String(enabled));
      this.button.title = enabled ? 'Stop the snow' : 'Let it snow';
      const field = this.querySelector('.paws-snowfall');
      if (!enabled) {
        this.themeObserver?.disconnect();
        this.themeObserver = null;
        field.replaceChildren();
        return;
      }

      // Change the mix of flakes when the theme switches while snow is on.
      const icon = this.button.querySelector('svg');
      let lastDark;
      const render = () => {
        const dark = document.documentElement.classList.contains('dark');
        if (dark === lastDark) return;
        lastDark = dark;
        fillSnowfall(field, icon, dark);
      };
      render();
      this.themeObserver = new MutationObserver(render);
      this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
  });

  // Standalone pages lack the standard #footer slot and its partial loader.
  if (!document.getElementById('footer')) {
    fetch('/partials/footer.html')
      .then(response => response.ok ? response.text() : '')
      .then(html => document.body.insertAdjacentHTML('beforeend', html))
      .catch(() => { /* An unavailable decoration should never interrupt a page. */ });
  }
})();
