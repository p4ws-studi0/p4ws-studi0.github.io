// A copied HQ link always goes back through the current staff check.
// Google destinations are never stored in the page, URL parameters or client storage.
(() => {
  'use strict';
  const message = document.getElementById('message');
  const actions = document.getElementById('actions');
  const key = new URLSearchParams(location.search).get('key');
  const destination = /^https:\/\/(?:drive\.google\.com\/file\/d\/[\w-]+\/view|docs\.google\.com\/(?:document|spreadsheets)\/d\/[\w-]+\/edit)(?:\?(?:usp=sharing|pli=1|gid=\d+(?:#gid=\d+)?))?$/;
  let generation = 0;

  function unavailable() {
    message.textContent = 'This document could not be opened.';
    actions.hidden = false;
  }

  if (!key || key.length > 96 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) ||
      typeof supabaseClient === 'undefined' || typeof ensureHqAccessController !== 'function') {
    unavailable();
    return;
  }

  window.addEventListener('paws-access-revoked', () => { generation++; });
  window.addEventListener('pagehide', () => { generation++; });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

  // script.js handles missing sessions, new staff enrollment and access notices.
  document.addEventListener('paws-access-change', async ({detail}) => {
    const request = ++generation;
    if (!detail?.confirmed || detail.status !== 'allowed' || !detail.userId) return;
    try {
      const {data, error} = await supabaseClient.from('hq_resource_links')
        .select('url').eq('resource_key', key).maybeSingle();
      if (request !== generation) return;
      if (error || typeof data?.url !== 'string' || !destination.test(data.url)) return unavailable();
      // Ignore a response that arrives after sign-out or a change of account.
      const current = await supabaseClient.auth.getSession();
      if (request !== generation) return;
      if (current.error || current.data?.session?.user?.id !== detail.userId) return unavailable();
      location.replace(data.url);
    } catch {
      if (request === generation) unavailable();
    }
  });
})();
