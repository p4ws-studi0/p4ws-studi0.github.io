(() => {
  'use strict';

  const preference = 'paws.snow';

  function fillSnowfall(field, icon) {
    const count = Math.min(120, Math.max(32, Math.round(innerWidth * innerHeight / 10500)));
    const flakes = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      const crystal = i % 7 === 0;
      const flake = crystal ? icon.cloneNode(true) : document.createElement('i');
      const size = crystal ? 10 + depth * 7 : 2 + depth * 4;
      const seconds = 10 + (1 - depth) * 12;
      flake.style.left = `${(i + Math.random()) / count * 100}%`;
      flake.style.width = flake.style.height = `${size}px`;
      flake.style.opacity = 0.35 + depth * 0.55;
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
      if (enabled) fillSnowfall(field, this.button.querySelector('svg'));
      else field.replaceChildren();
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
