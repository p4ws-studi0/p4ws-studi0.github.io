'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const shared = fs.readFileSync(require.resolve('../script.js'), 'utf8');
const access = fs.readFileSync(require.resolve('../assets/hq-access.js'), 'utf8');
const session = id => ({user: {id, user_metadata: {full_name: 'Active Staff'}}});
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
function target() {
  const listeners = new Map();
  return {addEventListener(type, handler) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(handler); }, removeEventListener(type, handler) { listeners.get(type)?.delete(handler); }, dispatchEvent(event) { for (const handler of listeners.get(event.type) || []) handler(event); }};
}
function node(tag) {
  return Object.assign(target(), {tagName: tag, children: [], dataset: {}, style: {}, attributes: {}, classList: {add() {}, remove() {}, contains() { return false; }}, open: false,
    append(...children) { this.children.push(...children); }, replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name]; },
    querySelector(selector) { return this.children.find(child => child.tagName === selector) || null; }, querySelectorAll() { return []; },
    showModal() { this.open = true; }, close() { this.open = false; }, remove() { this.removed = true; },
  });
}
function harness(options = {}) {
  const scripts = [], styles = [], events = [], authCallbacks = [], timers = new Map(), intervals = new Map(), redirects = [], calls = [], authMutations = [], storageMutations = [];
  let id = 0, context;
  const state = {session: session('active'), active: true, staffMissing: false, staffError: null, authError: null, kbFailure: Boolean(options.kbFailure), knowledge: options.knowledge || (async () => [{path: '/kb/safety', title: 'Safety', search_text: 'Private approved content'}])};
  const elements = {searchResults: node('div')};
  const body = node('body'), html = node('html'), head = node('head');
  const document = Object.assign(target(), {readyState: 'loading', visibilityState: 'visible', body, documentElement: html, head, createElement: node,
    getElementById(key) { return elements[key] || null; }, querySelector() { return null; }, querySelectorAll(selector) { return selector.startsWith('link') ? styles : []; },
  });
  head.append = child => styles.push(child);
  body.append = child => {
    body.children.push(child);
    if (!child.src) return;
    scripts.push(child.src);
    if (child.src.includes('hq-access.js')) { vm.runInContext(access, context); child.onload?.(); }
    else if (child.src.includes('knowledge-base.js')) {
      if (state.kbFailure) { state.kbFailure = false; child.onerror?.(); }
      else { context.PawsKnowledgeBase = {loadSearchIndex: () => state.knowledge()}; child.onload?.(); }
    }
  };
  const client = {auth: {
    async getSession() { calls.push('getSession'); return {data: {session: state.session}, error: state.authError}; },
    onAuthStateChange(callback) { authCallbacks.push(callback); return {data: {subscription: {unsubscribe() {}}}}; },
    signOut() { authMutations.push('signOut'); return Promise.resolve(); },
  }, functions: {async invoke(name, request) {
    calls.push({invoke: name, request});
    return options.invoke ? options.invoke(state, name, request) : {data: {success: false, error: {code: state.active === false ? 'SLACK_DEACTIVATED' : 'WORKSPACE_ACCESS_DENIED'}}, error: null};
  }}, from(table) { return {select(fields) { calls.push({table, fields}); return this; }, eq(key, value) { this.userId = value; return this; }, async maybeSingle() { if (options.staffPending) return options.staffPending; return {data: state.staffMissing ? null : {user_id: this.userId, active: state.active}, error: state.staffError}; }}; }};
  const sandbox = Object.assign(target(), {document, URL, URLSearchParams, Promise, Date, console: {log() {}, warn() {}},
    location: {href: 'https://hq.pawspet.com' + (options.path || '/tours'), search: options.search || '', origin: 'https://hq.pawspet.com', replace(value) { redirects.push(value); }, reload() { authMutations.push('reload'); }},
    localStorage: {getItem() { return null; }, setItem(...args) { storageMutations.push(args); }, removeItem() { storageMutations.push('removeItem'); }, clear() { storageMutations.push('clear'); }},
    supabase: {createClient(...args) { calls.push({createClient: args}); return client; }},
    MutationObserver: class { observe() {} disconnect() {} }, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; }},
    setTimeout(fn) { const next = ++id; timers.set(next, fn); return next; }, clearTimeout(next) { timers.delete(next); },
    setInterval(fn, ms) { const next = ++id; intervals.set(next, {fn, ms}); return next; }, clearInterval(next) { intervals.delete(next); },
    requestAnimationFrame(fn) { fn(); },
  });
  sandbox.window = sandbox;
  const dispatch = sandbox.dispatchEvent;
  sandbox.dispatchEvent = event => { events.push(event); dispatch(event); };
  context = vm.createContext(sandbox);
  vm.runInContext(shared + '\nglobalThis.sharedAccessTest = {enforceAuthGate, ensureHqAccessController, ensureHqWorkspaceAccess, loadSearchIndex, searchKB, getController: () => hqAccessController, getSearchState: () => ({ready: SEARCH_READY, rows: SEARCH_INDEX}), receiveHqAccess};', context);
  return {context, client, state, scripts, styles, calls, elements, body, html, events, timers, redirects, authMutations, storageMutations, authCallbacks,
    api: context.sharedAccessTest, async start() { document.dispatchEvent({type: 'DOMContentLoaded'}); sandbox.dispatchEvent({type: 'load'}); await flush(); },
    async runTimers() { const pending = [...timers.values()]; timers.clear(); for (const fn of pending) fn(); await flush(); },
  };
}

test('shared auth keeps the same persistent client and loads security dependencies before navigation', async () => {
  const h = harness(); await h.start();
  const clients = h.calls.filter(call => call.createClient);
  assert.equal(clients.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(clients[0].createClient[2])), {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}});
  const asset = name => h.scripts.findIndex(src => src.includes(name));
  assert.ok(asset('hq-access.js') < asset('knowledge-base.js'));
  assert.ok(asset('knowledge-base.js') < asset('paws-navigation.js'));
  const version = shared.match(/const HQ_ASSET_VERSION = '([^']+)'/)[1];
  assert.ok(h.scripts.every(src => src.endsWith(`?v=${version}`)));
  assert.equal(h.body.dataset.auth, 'ok');
  assert.equal(h.body.style.opacity, '1');
  assert.deepEqual(h.authMutations, []);
  assert.deepEqual(h.storageMutations, []);
  assert.deepEqual(h.redirects, []);
});

test('routine and delayed sign-in checks never display a connection screen', async () => {
  const pending = deferred(), h = harness({staffPending: pending.promise});
  await h.start();
  assert.ok(!h.html.children.some(child => child.className === 'hq-access-connection' && !child.removed));
  assert.equal(h.api.getController().getState().allowed, false);
  pending.resolve({data: {user_id: 'active', active: true}, error: null});
  await flush();
  assert.equal(h.body.dataset.auth, 'ok');
  assert.ok(!h.html.children.some(child => child.className === 'hq-access-connection' && !child.removed));
  assert.deepEqual(h.authMutations, []);
  assert.deepEqual(h.storageMutations, []);
});

test('account switches hide old content without a checking screen or discarded drafts', async () => {
  const options = {}, h = harness(options), form = {unsaved: 'Keep this draft'};
  h.body.children.push(form); await h.start();
  const pending = deferred(); options.staffPending = pending.promise;
  h.state.session = session('another-user');
  const checking = h.api.getController().check(h.state.session); await flush();
  assert.equal(h.body.style.opacity, '0');
  assert.ok(!h.html.children.some(child => child.className === 'hq-access-connection' && !child.removed));
  assert.ok(h.body.children.includes(form));
  pending.resolve({data: {user_id: 'another-user', active: true}, error: null});
  await checking;
  assert.equal(h.body.style.opacity, '1');
  assert.equal(h.body.dataset.auth, 'ok');
  assert.deepEqual(h.authMutations, []);
});

test('active users survive connection failures without login redirects, reloads, or session changes', async () => {
  const h = harness(); await h.start();
  h.state.authError = {message: 'offline'};
  await h.api.enforceAuthGate();
  assert.equal(h.api.getController().getState().status, 'unavailable');
  assert.equal(h.api.getController().getState().allowed, true);
  assert.equal(h.body.dataset.auth, 'ok');
  assert.deepEqual(h.redirects, []);
  assert.deepEqual(h.authMutations, []);
  assert.deepEqual(h.storageMutations, []);
});

test('confirmed deactivation clears private search, raises a notice, and preserves unsaved form nodes', async () => {
  const h = harness(); const form = {unsaved: 'Keep this draft'}; h.body.children.push(form);
  await h.start(); await h.api.loadSearchIndex();
  assert.equal(h.api.searchKB('private').length, 1);
  h.state.active = false;
  await h.api.getController().check();
  assert.equal(h.body.dataset.auth, 'restricted');
  assert.equal(h.api.getSearchState().ready, false);
  assert.equal(h.api.searchKB('private').length, 0);
  assert.ok(h.events.some(event => event.type === 'paws-access-revoked'));
  assert.equal(h.body.children.find(child => child.tagName === 'dialog').open, true);
  assert.ok(h.body.children.includes(form));
  assert.equal(form.unsaved, 'Keep this draft');
  assert.deepEqual(h.authMutations, []);
  assert.deepEqual(h.storageMutations, []);
});

test('confirmed restoration refreshes protected KB once without reloading the page or disturbing token refreshes', async () => {
  const h = harness(); await h.start();
  h.state.active = false; await h.api.getController().check();
  h.state.active = true; await h.api.getController().check();
  assert.equal(h.events.filter(event => event.type === 'paws-access-restored').length, 1);
  await h.api.getController().check();
  for (const callback of h.authCallbacks) callback('TOKEN_REFRESHED', session('active'));
  await h.runTimers();
  assert.equal(h.events.filter(event => event.type === 'paws-access-restored').length, 1);
  assert.equal(h.body.dataset.auth, 'ok');
  assert.deepEqual(h.authMutations, []);
});

test('a truly absent session retains the login flow but an initial network error does not impersonate logout', async () => {
  const missing = harness(); missing.state.session = null; await missing.start();
  assert.deepEqual(missing.redirects, ['/login']);
  assert.deepEqual(missing.authMutations, []);
  const offline = harness(); offline.state.staffError = {message: 'offline'}; await offline.start();
  assert.deepEqual(offline.redirects, []);
  assert.ok(offline.html.children.some(child => child.className === 'hq-access-connection' && !child.removed));
  assert.equal(offline.body.children.find(child => child.tagName === 'dialog').open, false);
  assert.deepEqual(offline.authMutations, []);
});

test('legacy private search ignores a pending result from the prior identity', async () => {
  const pending = deferred(), h = harness({knowledge: () => pending.promise}); await h.start();
  const search = h.api.loadSearchIndex(); await flush();
  h.state.session = session('another-user');
  await h.api.getController().check(h.state.session);
  pending.resolve([{path: '/kb/old-account', title: 'Old private page', search_text: 'Previous identity secret'}]);
  await search;
  assert.equal(h.api.getSearchState().ready, false);
  assert.equal(h.api.searchKB('secret').length, 0);
  assert.ok(h.events.some(event => event.type === 'paws-access-revoked' && event.detail.reason === 'identity-changed'));
  assert.ok(h.events.some(event => event.type === 'paws-access-restored'));
});

test('shared auth UI never calls Supabase synchronously inside the auth callback', async () => {
  const h = harness(); await h.start();
  const calls = h.calls.length;
  for (const callback of h.authCallbacks) callback('TOKEN_REFRESHED', session('active'));
  assert.equal(h.calls.length, calls);
  await h.runTimers();
  assert.equal(h.api.getController().getState().status, 'allowed');
  assert.deepEqual(h.authMutations, []);
});

test('a transient dependency failure can be retried without recreating the client or losing navigation', async () => {
  const h = harness({kbFailure: true}); await h.start();
  await h.api.enforceAuthGate(); await flush();
  assert.equal(h.api.getController().getState().status, 'allowed');
  assert.equal(h.scripts.filter(src => src.includes('paws-navigation.js')).length, 1);
  assert.equal(h.calls.filter(call => call.createClient).length, 1);
  assert.deepEqual(h.authMutations, []);
  assert.deepEqual(h.storageMutations, []);
});


test('an explicitly removed membership clears private caches even when Slack verification is unavailable', async () => {
  const h = harness({invoke:()=>({data:null,error:new Error('offline')})}); await h.start(); await h.api.loadSearchIndex();
  assert.equal(h.api.searchKB('private').length,1);
  h.state.active=false; await h.api.getController().check();
  assert.equal(h.api.getController().getState().allowed,false);
  assert.equal(h.api.searchKB('private').length,0);
  assert.ok(h.events.some(event=>event.type==='paws-access-revoked'));
  assert.deepEqual(h.authMutations,[]);
});

function documentTab(result, search = '?key=printables-example') {
  const h = harness({path: '/resource', search});
  const original = h.client.from;
  h.lookups = [];
  h.client.from = table => {
    if (table !== 'hq_resource_links') return original(table);
    return {
      select(fields) { assert.equal(fields, 'url'); return this; },
      eq(field, value) { h.lookups.push([field, value]); return this; },
      maybeSingle() { return result; },
    };
  };
  h.context.Blob = Blob;
  const {invoke} = h.client.functions;
  h.client.functions.invoke = async (name, opts) => {
    if (name !== 'hq-document') return invoke(name,opts);
    h.lookups.push([name, opts.body.file]); return result;
  };
  h.context.PawsReader = {
    preparePdf() { h.preparedPdf = true; },
    open({url, file, title, onReady}) {
      h.reveal = onReady;
      h.preview = {url, file, title};
      return () => { h.preview = null; };
    }
  };
  for (const id of ['loading','loadingName','viewer','download','name','content','workingOrb']) h.elements[id] = node('div');
  h.elements.download.removeAttribute = name => { delete h.elements.download[name]; };
  h.elements.message = node('p');
  h.elements.actions = node('div');
  h.elements.actions.hidden = true;
  vm.runInContext(fs.readFileSync(require.resolve('../assets/resource.js'), 'utf8'), h.context);
  return h;
}

test('only the career chart continues to open its original sheet', async () => {
  const url = 'https://docs.google.com/spreadsheets/d/test/edit?gid=42#gid=42';
  const h = documentTab({data:{url}}, '?key=info-sheets-career-advancement-chart');
  await h.start();
  assert.deepEqual(h.lookups, [['resource_key', 'info-sheets-career-advancement-chart']]);
  assert.deepEqual(h.redirects, [url]);
  const invalid = documentTab({data:{url:'https://other.example/'}}, '?key=info-sheets-career-advancement-chart');
  await invalid.start();
  assert.deepEqual(invalid.redirects, []);
});

test('the loading card uses the same title as the viewer before the file arrives', async () => {
  const pending = deferred();
  const h = documentTab(pending.promise, '?key=printables-special-instructions-sheet');
  await h.start();
  assert.equal(h.elements.loadingName.textContent, 'Special Instructions Sheet');
  assert.equal(h.elements.download.href, undefined);
  pending.resolve({data:new Blob(['example'])});
  await flush();
  assert.equal(h.elements.name.textContent, h.elements.loadingName.textContent);
});

test('the secure viewer starts before window load and ignores a stale first page after revocation', async () => {
  const h = documentTab({data:new Blob(['example'])});
  h.context.document.dispatchEvent({type:'DOMContentLoaded'});
  await flush();
  assert.equal(h.lookups.length,1);
  assert.equal(h.elements.loading.hidden,false);
  assert.equal(h.elements.message.textContent,'Launching secure viewer');
  assert.equal(h.elements.workingOrb.hidden,false);
  assert.equal(h.elements.viewer.inert,true);
  h.context.dispatchEvent({type:'load'});
  await flush();
  assert.equal(h.lookups.length,1);
  h.context.dispatchEvent({type:'paws-access-revoked'});
  h.reveal();
  assert.equal(h.elements.loading.hidden,false);
  assert.equal(h.elements.viewer.hidden,true);
  assert.equal(h.elements.viewer.inert,true);
});

test('private documents use tab-local previews that clear on revocation', async () => {
  for (const [key, ext] of [['printables-employee-handbook','pdf'],['printables-special-instructions-sheet','jpg'],
    ['printables-grooming-notes-for-customer','png'],['price-sheets-puppy','png'],['info-sheets-2027-peak-calendar','png']]) {
    const h = documentTab({data:new Blob(['example'])}, '?key=' + key);
    await h.start();
    assert.deepEqual(h.lookups, [['hq-document',key + '.' + ext]]);
    assert.deepEqual(h.redirects, []);
    assert.equal(h.elements.loading.hidden,false);
    h.reveal();
    assert.equal(h.elements.loading.hidden,true);
    assert.equal(h.elements.viewer.inert,false);
    assert.equal(h.elements.viewer.hidden,false);
    const link = h.elements.download.href;
    assert.match(link,/^blob:/);
    assert.equal(h.preview.url,link);
    assert.equal(h.preview.file.type,{jpg:'image/jpeg',png:'image/png',pdf:'application/pdf'}[ext]);
    assert.equal(Boolean(h.preparedPdf),ext==='pdf');
    h.context.dispatchEvent({type:'paws-access-revoked'});
    assert.equal(h.elements.download.href,undefined);
    assert.equal(h.preview,null);
    assert.equal(h.elements.content.children.length,0);
    assert.equal(h.elements.viewer.hidden,true);
    assert.deepEqual(h.storageMutations,[]);
  }
});

test('no document lookup before sign-in or for unapproved or inactive accounts', async () => {
  for (const state of [{session: null}, {active: false}, {staffMissing: true}, {staffError: {message: 'offline'}}]) {
    const h = documentTab({data: {url: 'https://drive.google.com/file/d/test/view'}});
    Object.assign(h.state, state);
    await h.start();
    assert.deepEqual(h.lookups, []);
    assert.deepEqual(h.redirects, state.session === null ? ['/login'] : []);
    assert.deepEqual(h.authMutations, []);
  }
});

test('a document lookup cannot redirect after an account switch, revocation, or leaving the page', async () => {
  for (const reason of ['switch', 'paws-access-revoked', 'pagehide']) {
    const pending = deferred(), h = documentTab(pending.promise);
    await h.start();
    assert.equal(h.lookups.length, 1);
    if (reason === 'switch') h.state.session = session('different');
    else h.context.dispatchEvent({type: reason});
    pending.resolve({data:new Blob(['stale'])});
    await flush();
    assert.equal(h.elements.viewer.hidden, true);
    assert.deepEqual(h.redirects, []);
  }
});

test('document lookup failures and unsafe destinations never fall back to a public URL', async () => {
  for (const result of [{data: null}, {error: {message: 'unavailable'}}, {data: {url: 'javascript:alert(1)'}},
    {data: {url: 'https://drive.google.com@invalid.example/file/d/test/view'}}, {data: {url: 'https://drive.google.com/redirect?dest=external'}}]) {
    const h = documentTab(result);
    await h.start();
    assert.deepEqual(h.redirects, []);
    assert.equal(h.elements.actions.hidden, false);
    assert.equal(h.elements.workingOrb.hidden, true);
    assert.match(h.elements.message.textContent,/could not be opened/);
  }
  const invalid = documentTab({}, '?key=https://invalid.example/');
  await invalid.start();
  assert.deepEqual(invalid.lookups, []);
  assert.deepEqual(invalid.redirects, []);
});

test('the loading card and viewer both link the crown and Paws HQ wordmark home', () => {
  const html = fs.readFileSync(require.resolve('../resource.html'), 'utf8');
  const home = /<a href="\/" class="home"[^>]*>\s*<img src="\/paws-crown\.png"[^>]*><span>Paws HQ<\/span>\s*<\/a>/g;
  assert.equal(html.match(home)?.length, 2);
});
