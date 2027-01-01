const test = require('node:test');
const {assert, environment, deferred, flush, files, read, path} = require('./tour-test-helpers.cjs');

const html = read(files.homeHtml);
const source = read(path.join(__dirname, '..', 'assets/home-boarding.js'));
const now = '2027-01-06T18:00:00Z';
const sample = {
  day: '2027-01-06', updatedAt: now, count: 10, through: null,
  leaders: [{name: 'Sam Lee', count: 4}]
};

function harness({at = now, result = {data: sample}, allowed = true, signedIn = true} = {}) {
  const h = environment({html, at});
  const count = h.get('homeBoardingCount');
  const widget = h.get('homeBoardingWidget');
  const copy = h.get('homeBoardingLabel');
  widget.hidden = true;
  const properties = new Map();
  count.style = {
    setProperty(name, value) { properties.set(name, String(value)); },
    getPropertyValue(name) { return properties.get(name) ?? ''; },
    removeProperty(name) { properties.delete(name); }
  };
  widget.removeAttribute = name => { delete widget.attributes[name]; };
  const events = {};
  h.window.addEventListener = h.context.document.addEventListener = (name, callback) => { events[name] = callback; };
  const requests = [];
  if (!signedIn) h.api.session = null;
  h.context.ensureHqWorkspaceAccess = async session => ({allowed, userId: session.user.id});
  h.context.supabaseClient.functions = {
    async invoke(name, options) {
      requests.push({name, body: JSON.stringify(options.body)});
      return typeof result === 'function' ? result() : result;
    }
  };
  h.evaluate(source, 'assets/home-boarding.js');
  return {...h, widget, count, copy, requests, events, label: () => widget.attributes['aria-label'] || ''};
}

function assertEmpty(h) {
  assert.ok(h.widget.hidden);
  assert.equal(h.count.textContent, '');
  assert.equal(h.copy.textContent, '');
  assert.equal(h.label(), '');
  assert.equal(h.count.classList.contains('is-warm'), false);
  assert.equal(h.count.style.getPropertyValue('--heat'), '');
}

test('the welcome section displays an authorized count and caption without hover or focus controls', async () => {
  const hero = html.match(/<section class="home-welcome [^"]*">([\s\S]*?)<\/section>/)?.[1];
  const output = hero.match(/<output [^>]*id="homeBoardingWidget"[^>]*>[\s\S]*?<\/output>/)?.[0];
  assert.ok(output);
  for (const attr of ['class="home-boarding-wrap"', 'aria-live="polite"', 'aria-atomic="true"', 'hidden']) {
    assert.ok(output.split('>')[0].includes(attr), attr);
  }
  assert.match(output, /<span id="homeBoardingCount" class="home-boarding"><\/span>/);
  assert.match(output, /<span class="home-boarding-copy">\s*<span id="homeBoardingLabel">Boarding reservations<\/span>\s*<span>made today<\/span>\s*<\/span>/);
  assert.doesNotMatch(hero, /<canvas|<details|<summary|<button|tabindex=|title=|tooltip|homeBoarding(?:Tip|Highlight|Leaders|Coverage)/i);
  assert.match(html, /home-boarding\.css/);
  assert.ok(html.indexOf('/assets/home-boarding.js') > html.indexOf('/script.js'));
  assert.doesNotMatch(source, /innerHTML|localStorage|sessionStorage|gingrapp|Connect Gingr|homeBoardingTip/i);
  const css = read(path.join(__dirname, '..', 'assets/home-boarding.css'));
  assert.doesNotMatch(css, /:hover|:focus|tooltip|home-boarding-tip|cursor:\s*pointer/i);
  const h = harness();
  assertEmpty(h);
  await flush();
  assert.deepEqual(h.requests, [{name:'hq-boarding-today', body:'{}'}]);
  assert.equal(h.widget.hidden, false);
  assert.equal(h.count.textContent, '10');
  assert.equal(h.copy.textContent, 'Boarding reservations');
  assert.match(h.label(), /\b10\b/);
  assert.match(h.label(), /boarding/i);
  assert.match(h.label(), /Jan(?:uary)? 6|2027-01-06/);
  assert.doesNotMatch(h.label(), /Sam Lee/);
  for (const node of [h.widget, h.count, h.copy]) assert.deepEqual(Object.keys(node.events), []);
  assert.equal(h.events.keydown, undefined);
});

test('the gradient changes with every booking through 25 and stays warm above 25', async () => {
  for (const count of [...Array(27).keys(), 50, 100, Number.MAX_SAFE_INTEGER]) {
    const h = harness({result:{data:{...sample,count}}});
    await flush();
    assert.equal(h.count.textContent, String(count));
    assert.equal(h.count.style.getPropertyValue('--heat'), String(Math.min(count / 25, 1)));
    assert.equal(h.count.classList.contains('is-warm'), count >= 25);
  }
});

test('refresh updates the color in both directions and access removal clears it', async () => {
  let result = {data:{...sample,count:25}};
  const h = harness({result:() => result});
  await flush();
  assert.ok(h.count.classList.contains('is-warm'));
  for (const [count,updatedAt] of [[24,'2027-01-06T18:05:00Z'], [25,'2027-01-06T18:10:00Z']]) {
    result = {data:{...sample,count,updatedAt}};
    h.setNow(updatedAt);
    h.runTimers(300_000);
    await flush();
    assert.equal(h.count.textContent, String(count));
    assert.equal(h.copy.textContent, 'Boarding reservations');
    assert.equal(h.count.classList.contains('is-warm'), count >= 25);
    assert.equal(h.count.style.getPropertyValue('--heat'), String(count / 25));
  }
  h.events['paws-access-revoked']();
  assertEmpty(h);
  assert.doesNotMatch(JSON.stringify([h.widget.attributes, h.count.dataset, h.count.attributes]), /\b25\b/);
});

test('the visible caption uses singular wording for one booking and updates on refresh', async () => {
  let result = {data:{...sample,count:1,leaders:null}};
  const h = harness({result:() => result});
  await flush();
  assert.equal(h.count.textContent, '1');
  assert.equal(h.copy.textContent, 'Boarding reservation');
  assert.match(h.label(), /1 boarding reservation created/i);
  result = {data:{...sample,count:2,leaders:null,updatedAt:'2027-01-06T18:05:00Z'}};
  h.setNow(result.data.updatedAt);
  h.runTimers(300_000);
  await flush();
  assert.equal(h.count.textContent, '2');
  assert.equal(h.copy.textContent, 'Boarding reservations');
});

test('partial coverage keeps visible digits and provides the stay range to screen readers', async () => {
  const h = harness({result:{data:{...sample, through:'2027-03-31'}}});
  await flush();
  assert.equal(h.count.textContent, '10');
  assert.equal(h.copy.textContent, 'Boarding reservations');
  assert.match(h.label(), /Jan(?:uary)? 6|2027-01-06/);
  assert.match(h.label(), /Mar(?:ch)? 31|2027-03-31/);
  assert.doesNotMatch(h.label(), /Sam Lee|all stay dates/i);
});

test('a confirmed zero remains visible and does not depend on staff information', async () => {
  for (const through of [null, '2027-03-31']) {
    const h = harness({result:{data:{...sample,through,leaders:null,count:0}}});
    await flush();
    assert.equal(h.count.textContent, '0');
    assert.equal(h.copy.textContent, 'Boarding reservations');
    assert.equal(h.widget.hidden, false);
    assert.match(h.label(), /\b0\b/);
  }
});

test('names and untrusted attribution fields never reach the display or accessibility tree', async () => {
  for (const leaders of [null, [], [{name:'<img>',count:1}], [{name:'Pat',count:3},{name:'Sam',count:3}]]) {
    const h = harness({result:{data:{...sample,leaders}}});
    await flush();
    assert.equal(h.count.textContent, '10');
    assert.equal(h.copy.textContent, 'Boarding reservations');
    assert.doesNotMatch(JSON.stringify([h.widget.attributes,h.count.attributes,h.copy.attributes]), /Pat|Sam|<img>/);
  }
});

test('access and connection failures, invalid dates, count errors and stale data fail quietly', async () => {
  for (const opts of [{allowed:false},{signedIn:false}]) {
    const h = harness(opts);
    await flush();
    assertEmpty(h);
    assert.equal(h.requests.length, 0);
  }
  for (const result of [
    {data:sample,error:{context:{status:403}}}, {data:null}, () => Promise.reject(new Error('offline')),
    ...[{day:'2027-01-05'}, {through:'2027-02-31'}, {through:'2027-01-05'}, {through:undefined},
      {count:-1}, {count:'0'}, {updatedAt:'2027-01-06T17:45:00Z'}, {updatedAt:'2027-01-06T18:04:00Z'}]
      .map(fields => ({data:{...sample,...fields}}))
  ]) {
    const h = harness({result});
    await flush();
    assertEmpty(h);
  }
});

test('a failed five-minute refresh clears count, caption and accessible label', async () => {
  let response = {data:sample};
  const h = harness({result:() => response});
  await flush();
  h.events.pageshow();
  h.events.visibilitychange();
  await flush();
  assert.equal(h.requests.length, 1);
  response = {error:new Error('oops')};
  h.setNow('2027-01-06T18:05:00Z');
  h.runTimers(300_000);
  await flush();
  assert.equal(h.requests.length, 2);
  assertEmpty(h);
});

test('Eastern midnight clears old data immediately even while a new request is pending', async () => {
  const at = '2027-07-03T03:59:59Z';
  const prior = {...sample,updatedAt:at,day:'2027-07-02'};
  const next = deferred();
  let response = {data:prior};
  const h = harness({at,result:() => response});
  await flush();
  assert.equal(h.count.textContent, '10');
  h.setNow('2027-07-03T04:00:00Z');
  response = next.promise;
  h.runTimers(1000);
  await flush();
  assertEmpty(h);
  next.resolve({data:prior});
  await flush();
  assertEmpty(h);
  assert.equal(h.requests.length, 2);
});

test('sign-out, page hide and access removal invalidate delayed responses and restore safely', async () => {
  for (const event of ['signOut','pagehide','paws-access-revoked']) {
    const pending = deferred();
    let result = pending.promise;
    const h = harness({result:() => result});
    await flush();
    if (event === 'signOut') h.signOut();
    else h.events[event]();
    pending.resolve({data:sample});
    await flush();
    assertEmpty(h);
    h.events.visibilitychange();
    await flush();
    assert.equal(h.requests.length, 1);
    if (event === 'signOut') continue;
    result = {data:sample};
    h.events[event === 'pagehide' ? 'pageshow' : 'paws-access-restored']();
    await flush();
    assert.equal(h.count.textContent, '10');
  }
});

test('account changes clear the previous count before re-checking the new session', async () => {
  let result = {data:sample};
  const h = harness({result:() => result});
  await flush();
  assert.equal(h.count.textContent, '10');
  const next = deferred();
  result = next.promise;
  h.api.session = {user:{id:'staff-2'}};
  h.api.authCallbacks[0]('SIGNED_IN', h.api.session);
  assertEmpty(h);
  h.runTimers(0);
  await flush();
  assert.equal(h.requests.length, 2);
  next.resolve({data:{...sample,leaders:null,count:7}});
  await flush();
  assert.equal(h.count.textContent, '7');
  assert.equal(h.copy.textContent, 'Boarding reservations');
  h.signOut();
  assertEmpty(h);
});

test('hidden tabs pause requests, and a stalled refresh cannot keep data past the 15-minute limit', async () => {
  const h = harness();
  await flush();
  h.context.document.hidden = true;
  h.setNow('2027-01-06T18:05:00Z');
  h.runTimers(300_000);
  assertEmpty(h);
  assert.equal(h.requests.length, 1);
  h.context.document.hidden = false;
  h.events.visibilitychange();
  await flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.count.textContent, '10');
  const stalled = deferred();
  h.context.supabaseClient.functions.invoke = () => stalled.promise;
  h.setNow('2027-01-06T18:10:00Z');
  h.runTimers(300_000);
  await flush();
  h.setNow('2027-01-06T18:15:00Z');
  h.runTimers(600_000);
  assertEmpty(h);
  stalled.resolve({data:sample});
  await flush();
  assertEmpty(h);
});

test('a slow initial request stays invisible until a verified count is available', async () => {
  const pending = deferred();
  const h = harness({result:pending.promise});
  await flush();
  h.runTimers(350);
  assertEmpty(h);
  pending.resolve({data:{...sample,through:'2028-01-05',leaders:null}});
  await flush();
  assert.equal(h.widget.hidden, false);
  assert.equal(h.count.textContent, '10');
  assert.match(h.label(), /Jan(?:uary)? 5, 2028|2028-01-05/);
});
