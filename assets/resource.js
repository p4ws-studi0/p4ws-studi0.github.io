// Document URLs are local to this tab. Only the career chart opens in Google.
(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const key = new URLSearchParams(location.search).get('key');
  const chart = key === 'info-sheets-career-advancement-chart';
  const image = key?.startsWith('price-sheets-') || key === 'info-sheets-2027-peak-calendar' ||
    key === 'printables-grooming-notes-for-customer';
  const ext = image ? 'png' : key === 'printables-special-instructions-sheet' ? 'jpg' : 'pdf';
  const mime = {png:'image/png', jpg:'image/jpeg', pdf:'application/pdf'}[ext];
  let generation = 0, objectUrl, closeReader;

  function clear() {
    generation++;
    closeReader?.();
    closeReader = null;
    el('viewer').hidden = true;
    el('viewer').inert = true;
    el('content').replaceChildren();
    el('download').removeAttribute('href');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
    el('message').textContent = 'Launching secure viewer';
    el('workingOrb').hidden = false;
    el('loading').hidden = false;
    el('actions').hidden = true;
  }

  function unavailable() {
    clear();
    el('message').textContent = 'This document could not be opened. Check your connection and access.';
    el('workingOrb').hidden = true;
    el('actions').hidden = false;
  }

  if (!key || key.length > 96 || !/^(printables|price-sheets|info-sheets)(-[a-z0-9]+)+$/.test(key) ||
      typeof supabaseClient === 'undefined' || typeof ensureHqAccessController !== 'function') {
    unavailable();
    return;
  }

  const title = key.replace('tour-questionarre','tour-questionnaire').replace(/^(printables|price-sheets|info-sheets)-/, '').split('-')
    .map(w => ['sop','opg'].includes(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
  el('loadingName').textContent = title;
  if (!chart && ext === 'pdf') window.PawsReader?.preparePdf();
  window.addEventListener('paws-access-revoked', clear);
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  supabaseClient.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') clear(); });

  document.addEventListener('paws-access-change', async ({detail}) => {
    clear();
    if (!detail?.confirmed || detail.status !== 'allowed' || !detail.userId) return;
    const request = generation;
    try {
      const {data, error} = chart
        ? await supabaseClient.from('hq_resource_links').select('url').eq('resource_key', key).maybeSingle()
        : await supabaseClient.functions.invoke('hq-document', {body:{file:key + '.' + ext}});
      if (request !== generation) return;
      if (error || !data) return unavailable();
      const current = await supabaseClient.auth.getSession();
      if (request !== generation) return;
      if (current.error || current.data?.session?.user?.id !== detail.userId) return unavailable();
      if (chart) {
        if (typeof data.url !== 'string' || !/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+\/edit\?gid=\d+#gid=\d+$/.test(data.url)) return unavailable();
        location.replace(data.url);
        return;
      }
      if (!(data instanceof Blob) || !data.size) return unavailable();
      document.title = title + ' · Paws HQ';
      el('name').textContent = title;
      const file = data.slice(0, data.size, mime);
      objectUrl = URL.createObjectURL(file);
      el('download').href = objectUrl;
      el('download').download = title + '.' + ext;
      // Lay out the pages behind the loader so the first sheet can render at its actual size.
      el('viewer').hidden = false;
      closeReader = window.PawsReader.open({url:objectUrl, file, title, onReady() {
        if (request !== generation) return;
        el('loading').hidden = true;
        el('viewer').inert = false;
      }});
    } catch {
      if (request === generation) unavailable();
    }
  });
})();
