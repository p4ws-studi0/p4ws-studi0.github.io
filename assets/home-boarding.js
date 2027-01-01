(() => {
  'use strict';

  const widget = document.getElementById('homeBoardingWidget');
  const number = document.getElementById('homeBoardingCount');
  const caption = document.getElementById('homeBoardingLabel');
  if (!widget || !number || !caption || typeof supabaseClient === 'undefined' || typeof ensureHqWorkspaceAccess !== 'function') return;
  const redAt = 25;

  const timeZone = 'America/New_York';
  const calendar = new Intl.DateTimeFormat('sv-SE', {timeZone});
  const clock = new Intl.DateTimeFormat('en-US', {timeZone, hour:'2-digit', hourCycle:'h23'});
  const date = new Intl.DateTimeFormat('en-US', {timeZone, month:'short', day:'numeric', year:'numeric'});
  const today = () => calendar.format(Date.now());
  const pollMs = 60_000;
  const refreshMs = 5 * pollMs;
  const maxAge = 15 * 60_000;
  let epoch = 0, userId = null, nextRefresh = 0, timer, expiry, retry;
  let revoked = false, away = false, shownDay = '', expiresAt = 0;
  let liveCheck = null;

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
    liveCheck = null;
    clearTimeout(timer);
    clearTimeout(retry);
    nextRefresh = 0;
    clear();
  }

  function render({day, count, updatedAt, through}) {
    const updated = Date.parse(updatedAt);
    const age = Date.now() - updated;
    if (day !== today() || !Number.isSafeInteger(count) || count < 0 || !Number.isFinite(updated) ||
        age >= maxAge || age < -60_000 || calendar.format(updated) !== day ||
        updated + maxAge <= expiresAt) return;

    const start = Date.parse(day + 'T12:00:00Z');
    const partial = through !== null;
    const end = Date.parse(through + 'T12:00:00Z');
    if (partial && (!Number.isFinite(end) || end < start || calendar.format(end) !== through)) return;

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

  // Read the staff-only aggregate without waiting for the Gingr scan. No browser storage.
  async function snapshot(request, remaining, approval) {
    if (request !== epoch || document.hidden) return;
    try {
      const [result, access] = await Promise.all([supabaseClient.rpc('hq_boarding_today_snapshot'), approval]);
      if (request !== epoch || !access?.allowed) return;
      const {data, error, status} = result;
      if (status === 401 || status === 403) {
        epoch++;
        liveCheck = null;
        return clear();
      }
      if (!error && data) render(data);
    } catch { /* The independent live request can still succeed. */ }
    if (remaining && request === epoch && expiresAt < Date.now() + maxAge - refreshMs) {
      retry = setTimeout(() => void snapshot(request, remaining - 1, approval), 15_000);
    }
  }

  async function refresh() {
    const now = Date.now();
    const day = today();
    if (shownDay && (shownDay !== day || now >= expiresAt)) clear();
    if (away || revoked || now < nextRefresh) return;
    // An Eastern day always starts on a UTC hour, even on DST weekends.
    const hour = Number(clock.format(now));
    const interval = hour >= 6 && hour < 20 ? pollMs : refreshMs;
    const delay = Math.min(interval, 3_600_000 - now % 3_600_000);
    clearTimeout(timer);
    clearTimeout(retry);
    if (document.hidden) return reset();
    nextRefresh = now + delay;
    timer = setTimeout(() => {
      nextRefresh = 0;
      void refresh();
    }, delay);

    // Between full checks, use only the shared, staff-gated row. Keep in-flight scans valid.
    if (liveCheck?.day === day && now < liveCheck.until) {
      return snapshot(epoch, 0, liveCheck.approval);
    }
    const request = ++epoch;
    let approval;
    try {
      const {data:auth,error} = await supabaseClient.auth.getSession();
      if (request !== epoch) return;
      const session = auth?.session;
      if (error || !session?.user?.id) return clear();
      if (userId !== session.user.id) clear();
      userId = session.user.id;
      // The RPC independently checks active membership. Wait for both gates before painting.
      approval = ensureHqWorkspaceAccess(session);
      void snapshot(request, 0, approval);
      const access = await approval;
      if (request !== epoch) return;
      if (!access?.allowed) return clear();
      liveCheck = {day, until: now + refreshMs, approval};
    } catch {
      if (request === epoch) clear();
      return;
    }
    try {
      const {data, error} = await supabaseClient.functions.invoke('hq-boarding-today', {body:{}});
      if (request !== epoch) return;
      const status = error?.context?.status;
      if (status === 401 || status === 403 || day !== today()) {
        epoch++;
        liveCheck = null;
        return clear();
      }
      if (error || !data) return;
      if (data.pending) {
        // Another device or the scheduler owns this scan. Only re-read the shared result.
        retry = setTimeout(() => void snapshot(request, 5, approval), 15_000);
      } else {
        render(data);
      }
    } catch {
      // Leave a valid count visible only until its original expiry.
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
