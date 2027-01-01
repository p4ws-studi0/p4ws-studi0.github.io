(() => {
  'use strict';

  const widget = document.getElementById('homeBoardingWidget');
  const number = document.getElementById('homeBoardingCount');
  const caption = document.getElementById('homeBoardingLabel');
  if (!widget || !number || !caption || typeof supabaseClient === 'undefined' || typeof ensureHqWorkspaceAccess !== 'function') return;
  const redAt = 25;

  const timeZone = 'America/New_York';
  const calendar = new Intl.DateTimeFormat('sv-SE', {timeZone});
  const date = new Intl.DateTimeFormat('en-US', {timeZone, month:'short', day:'numeric', year:'numeric'});
  const today = () => calendar.format(Date.now());
  const refreshMs = 5 * 60_000;
  const maxAge = 15 * 60_000;
  let epoch = 0, userId = null, nextRefresh = 0, timer, expiry;
  let revoked = false, away = false, shownDay = '', expiresAt = 0;

  function clear() {
    clearTimeout(expiry);
    shownDay = '';
    expiresAt = 0;
    widget.hidden = true;
    number.style.removeProperty('--heat');
    number.classList.remove('is-warm');
    number.textContent = '';
    caption.textContent = '';
    widget.setAttribute('aria-label', '');
  }

  function reset() {
    epoch++;
    clearTimeout(timer);
    nextRefresh = 0;
    clear();
  }

  function render({day, count, updatedAt, through}) {
    const updated = Date.parse(updatedAt);
    const age = Date.now() - updated;
    if (day !== today() || !Number.isSafeInteger(count) || count < 0 || !Number.isFinite(updated) ||
        age >= maxAge || age < -60_000 || calendar.format(updated) !== day) return clear();

    const start = Date.parse(day + 'T12:00:00Z');
    const partial = through !== null;
    const end = Date.parse(through + 'T12:00:00Z');
    if (partial && (!Number.isFinite(end) || end < start || calendar.format(end) !== through)) return clear();

    const label = count === 1 ? 'reservation' : 'reservations';
    const range = partial ? 'for stays starting ' + date.formatRange(start, end) : 'across all stay dates';
    widget.setAttribute('aria-label', count + ' boarding ' + label + ' created ' + date.format(start) + ' ' + range);
    if (number.textContent !== String(count)) {
      number.textContent = String(count);
      caption.textContent = 'Boarding ' + label;
      number.style.setProperty('--heat', String(Math.min(1, count / redAt)));
      number.classList.toggle('is-warm', count >= redAt);
    }
    shownDay = day;
    expiresAt = updated + maxAge;
    clearTimeout(expiry);
    expiry = setTimeout(clear, maxAge - age);
    widget.hidden = false;
  }

  async function refresh() {
    const now = Date.now();
    const day = today();
    if (shownDay && (shownDay !== day || now >= expiresAt)) clear();
    if (away || revoked || now < nextRefresh) return;
    // An Eastern day always starts on a UTC hour, even on DST weekends.
    const delay = Math.min(refreshMs, 3_600_000 - now % 3_600_000);
    const request = ++epoch;
    clearTimeout(timer);
    if (document.hidden) return clear();
    nextRefresh = now + delay;
    timer = setTimeout(() => {
      nextRefresh = 0;
      void refresh();
    }, delay);

    try {
      const {data:auth,error} = await supabaseClient.auth.getSession();
      if (request !== epoch) return;
      const session = auth?.session;
      if (error || !session?.user?.id) return clear();
      if (userId !== session.user.id) clear();
      userId = session.user.id;
      const access = await ensureHqWorkspaceAccess(session);
      if (request !== epoch) return;
      if (!access?.allowed) return clear();
      const result = await supabaseClient.functions.invoke('hq-boarding-today', {body:{}});
      if (request !== epoch) return;
      if (result.error || !result.data || day !== today()) return clear();
      render(result.data);
    } catch {
      if (request === epoch) clear();
    }
  }

  window.addEventListener('pagehide', () => { away = true; reset(); });
  window.addEventListener('pageshow', () => { away = false; void refresh(); });
  window.addEventListener('paws-access-revoked', () => { revoked = true; reset(); });
  window.addEventListener('paws-access-restored', () => { revoked = false; void refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
  supabaseClient.auth.onAuthStateChange((event, session) => {
    const id = event === 'SIGNED_OUT' ? null : session?.user?.id;
    if (id && id === userId) return;
    reset();
    userId = id;
    if (id) setTimeout(refresh, 0);
  });
  void refresh();
})();
