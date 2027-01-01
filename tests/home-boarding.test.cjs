const test = require('node:test');
const {assert, environment, deferred, flush, files, read, path} = require('./tour-test-helpers.cjs');

const html = read(files.homeHtml);
const source = read(path.join(__dirname, '..', 'assets/home-boarding.js'));
const now = '2027-01-06T18:00:00Z';
const sample = {
  day: '2027-01-06', updatedAt: now, count: 10, through: null,
  leaders: [{name: 'Sam Lee', count: 4}]
};
const snapshot = {day:sample.day, updatedAt:'2027-01-06T17:58:00Z', count:6, through:'2028-01-05'};

function harness({at = now, result = {data: sample}, cached = {data:null}, allowed = true, signedIn = true} = {}) {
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
  const requests = [], snapshots = [];
  if (!signedIn) h.api.session = null;
  h.context.ensureHqWorkspaceAccess = async session => ({allowed:await allowed, userId: session.user.id});
  h.context.supabaseClient.rpc = async name => {
    snapshots.push(name);
    return typeof cached === 'function' ? cached() : cached;
  };
  h.context.supabaseClient.functions = {
    async invoke(name, options) {
      requests.push({name, body: JSON.stringify(options.body)});
      return typeof result === 'function' ? result() : result;
    }
  };
  h.evaluate(source, 'assets/home-boarding.js');
  return {...h, widget, count, copy, requests, snapshots, events, label: () => widget.attributes['aria-label'] || ''};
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
  assert.ok(html.indexOf('<script src="/assets/home-boarding.js') > html.indexOf('/script.js'));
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

test('the protected snapshot starts alongside approval, but displays only after access is granted', async () => {
  for (const count of [0, 1, 6]) {
    const approval = deferred(), live = deferred();
    const h = harness({allowed:approval.promise, cached:{data:{...snapshot,count}}, result:live.promise});
    await flush();
    assertEmpty(h);
    assert.deepEqual(h.snapshots, ['hq_boarding_today_snapshot']);
    assert.deepEqual(h.requests, []);
    approval.resolve(true);
    await flush();
    assert.deepEqual(h.snapshots, ['hq_boarding_today_snapshot']);
    assert.deepEqual(h.requests, [{name:'hq-boarding-today',body:'{}'}]);
    assert.equal(h.widget.hidden, false);
    assert.equal(h.count.textContent, String(count));
    assert.equal(h.copy.textContent, count === 1 ? 'Boarding reservation' : 'Boarding reservations');
    assert.match(h.label(), /Jan(?:uary)? 5, 2028|2028-01-05/);
    live.resolve({data:sample});
    await flush();
    assert.equal(h.count.textContent, '10');
    assert.equal(h.copy.textContent, 'Boarding reservations');
    assert.match(h.label(), /all stay dates/i);
  }
});

test('a late snapshot cannot replace the live count or its coverage', async () => {
  const cache = deferred();
  const h = harness({cached:cache.promise});
  await flush();
  assert.equal(h.snapshots.length, 1);
  assert.equal(h.count.textContent, '10');
  const label = h.label();
  cache.resolve({data:snapshot});
  await flush();
  assert.equal(h.count.textContent, '10');
  assert.equal(h.label(), label);
});

test('visible dashboards read the protected snapshot every minute and call the live function every five minutes', async () => {
  const nextLive = deferred();
  let cached = {data:snapshot}, live = {data:sample};
  const h = harness({cached:() => cached,result:() => live});
  await flush();
  assert.equal(h.count.textContent, '10');
  assert.equal(h.snapshots.length, 1);
  assert.equal(h.requests.length, 1);
  live = nextLive.promise;
  for (let minute = 1; minute <= 5; minute++) {
    const updatedAt = new Date(Date.parse(now) + minute * 60_000).toISOString();
    const count = 10 + minute;
    cached = {data:{...snapshot,updatedAt,count}};
    h.setNow(updatedAt);
    h.runTimers(60_000);
    await flush();
    assert.equal(h.count.textContent, String(count));
    assert.equal(h.snapshots.length, 1 + minute);
    assert.equal(h.snapshots[minute], 'hq_boarding_today_snapshot');
    assert.equal(h.requests.length, minute === 5 ? 2 : 1);
  }
  assert.deepEqual(h.requests[1], {name:'hq-boarding-today',body:'{}'});
  h.setNow('2027-01-06T18:05:10Z');
  nextLive.resolve({data:{...sample,count:16,updatedAt:'2027-01-06T18:05:10Z'}});
  await flush();
  assert.equal(h.count.textContent, '16');
});

for (const [day, offset] of [
  ['2027-01-06', '-05:00'], // Winter weekday
  ['2027-03-14', '-04:00'], // Spring DST change, Sunday
  ['2027-07-03', '-04:00'], // Summer Saturday
  ['2027-11-07', '-05:00']  // Autumn DST change, Sunday
]) {
  test('Eastern polling switches at 6 AM and 8 PM on ' + day, async () => {
    const at = clock => day + 'T' + clock + ':00' + offset;
    async function checkSchedule(start, steps) {
      let data = {...sample,day,updatedAt:at(start)};
      const h = harness({at:data.updatedAt,cached:() => ({data}),result:() => ({data})});
      await flush();
      assert.equal(h.snapshots.length, 1);
      assert.equal(h.requests.length, 1);
      for (const [clock, minutes, liveCalls] of steps) {
        const previousReads = h.snapshots.length;
        data = {...data,updatedAt:at(clock),count:data.count + 1};
        h.setNow(data.updatedAt);
        h.runTimers(minutes * 60_000);
        await flush();
        assert.equal(h.count.textContent, String(data.count), clock);
        assert.equal(h.snapshots.length, previousReads + 1, clock);
        assert.equal(h.requests.length, liveCalls, clock);
      }
    }
    // Shorten the last overnight interval to reach 6 AM exactly.
    await checkSchedule('05:53', [['05:58',5,2], ['06:00',2,2], ['06:01',1,2]]);
    await checkSchedule('19:58', [['19:59',1,1], ['20:00',1,1], ['20:05',5,2]]);
  });
}

test('late minute poll replies cannot replace newer totals or restore a revoked dashboard', async () => {
  const first = deferred(), third = deferred();
  let cached = {data:snapshot};
  const h = harness({cached:() => cached});
  await flush();
  async function poll(at, response) {
    cached = response;
    h.setNow(at);
    h.runTimers(60_000);
    await flush();
  }
  await poll('2027-01-06T18:01:00Z', first.promise);
  await poll('2027-01-06T18:02:00Z', {data:{...snapshot,count:12,updatedAt:'2027-01-06T18:02:00Z'}});
  assert.equal(h.count.textContent, '12');
  first.resolve({data:{...snapshot,count:11,updatedAt:'2027-01-06T18:01:00Z'}});
  await flush();
  assert.equal(h.count.textContent, '12');
  await poll('2027-01-06T18:03:00Z', third.promise);
  assert.equal(h.snapshots.length, 4);
  h.events['paws-access-revoked']();
  assertEmpty(h);
  third.resolve({data:{...snapshot,count:13,updatedAt:'2027-01-06T18:03:00Z'}});
  await flush();
  assertEmpty(h);
  await poll('2027-01-06T18:05:00Z', {data:sample});
  assert.equal(h.snapshots.length, 4);
  assert.equal(h.requests.length, 1);
  assertEmpty(h);
});

test('the minute poll clears the displayed count immediately on an explicit RPC denial', async () => {
  for (const status of [401,403]) {
    let cached = {data:snapshot};
    const h = harness({cached:() => cached});
    await flush();
    assert.equal(h.count.textContent, '10');
    cached = {data:null,error:{message:'denied'},status};
    h.setNow('2027-01-06T18:01:00Z');
    h.runTimers(60_000);
    await flush();
    assert.equal(h.snapshots.length, 2);
    assert.equal(h.requests.length, 1);
    assertEmpty(h);
  }
});

test('pending shared work only polls the snapshot, then stops when fresh or signed out', async () => {
  for (const signOut of [false, true]) {
    let data = {...snapshot,updatedAt:'2027-01-06T17:50:00Z'};
    const h = harness({cached:() => ({data}),result:{data:{pending:true}}});
    await flush();
    assert.equal(h.count.textContent, '6');
    h.setNow('2027-01-06T18:00:15Z');
    h.runTimers(15_000);
    await flush();
    assert.equal(h.count.textContent, '6');
    assert.equal(h.snapshots.length, 2);
    if (signOut) h.signOut();
    data = sample;
    h.setNow('2027-01-06T18:00:30Z');
    h.runTimers(15_000);
    await flush();
    h.runTimers(15_000);
    await flush();
    assert.equal(h.requests.length, 1);
    assert.equal(h.snapshots.length, signOut ? 2 : 3);
    if (signOut) assertEmpty(h);
    else assert.equal(h.count.textContent, '10');
  }
});

test('absent, failed, malformed or expired snapshots stay hidden and never block the live total', async () => {
  for (const cached of [
    {data:null}, {data:snapshot,error:new Error('RPC unavailable')}, () => Promise.reject(new Error('offline')),
    ...[{count:-1}, {count:'6'}, {through:'2027-02-31'}, {day:'2027-01-05'},
      {updatedAt:'2027-01-06T17:45:00Z'}, {updatedAt:'2027-01-06T17:35:00Z'}]
      .map(fields => ({data:{...snapshot,...fields}}))
  ]) {
    const live = deferred();
    const h = harness({cached,result:live.promise});
    await flush();
    assertEmpty(h);
    assert.equal(h.requests.length, 1);
    live.resolve({data:sample});
    await flush();
    assert.equal(h.count.textContent, '10');
  }
});

test('an explicit access denial clears cached counts and blocks late snapshots', async () => {
  for (const status of [401,403]) {
    for (const cacheFirst of [true,false]) {
      const cache = deferred(), live = deferred();
      const h = harness({cached:cache.promise, result:live.promise});
      await flush();
      if (cacheFirst) {
        cache.resolve({data:snapshot});
        await flush();
        assert.equal(h.count.textContent, '6');
      }
      live.resolve({data:null,error:{context:{status}}});
      await flush();
      assertEmpty(h);
      if (!cacheFirst) {
        cache.resolve({data:snapshot});
        await flush();
        assertEmpty(h);
      }
    }
  }
});

test('a transient live error keeps a valid snapshot only until 15 minutes after its own timestamp', async () => {
  for (const result of [{error:{context:{status:503}}}, () => Promise.reject(new Error('offline'))]) {
    const cached = {data:{...snapshot, updatedAt:'2027-01-06T17:46:00Z'}};
    const h = harness({cached,result});
    await flush();
    assert.equal(h.count.textContent, '6');
    h.setNow('2027-01-06T18:01:00Z');
    h.runTimers(60_000);
    await flush();
    assertEmpty(h);
  }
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
    h.runTimers(60_000);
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
  h.runTimers(60_000);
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
    const h = harness({...opts,cached:{data:snapshot}});
    await flush();
    assertEmpty(h);
    assert.equal(h.requests.length, 0);
    assert.equal(h.snapshots.length, opts.signedIn === false ? 0 : 1);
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

test('a transient five-minute refresh error preserves the displayed count without extending its expiry', async () => {
  let response = {data:sample};
  const h = harness({result:() => response});
  await flush();
  h.events.pageshow();
  h.events.visibilitychange();
  await flush();
  assert.equal(h.requests.length, 1);
  const label = h.label();
  response = {error:new Error('oops')};
  h.setNow('2027-01-06T18:05:00Z');
  h.runTimers(60_000);
  await flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.snapshots.length, 2);
  assert.equal(h.count.textContent, '10');
  assert.equal(h.copy.textContent, 'Boarding reservations');
  assert.equal(h.label(), label);
  h.setNow('2027-01-06T18:15:00Z');
  h.runTimers(900_000);
  assertEmpty(h);
});

test('Eastern midnight clears old data immediately even while a new request is pending', async () => {
  const at = '2027-07-03T03:59:59Z';
  const prior = {...sample,updatedAt:at,day:'2027-07-02'};
  const next = deferred();
  let response = {data:prior};
  const h = harness({at,cached:{data:prior},result:() => response});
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
  assert.equal(h.snapshots.length, 2);
});

test('sign-out, page hide and access removal invalidate delayed responses and restore safely', async () => {
  for (const event of ['signOut','pagehide','paws-access-revoked']) {
    const pending = deferred(), cache = deferred();
    let result = pending.promise;
    const h = harness({cached:cache.promise,result:() => result});
    await flush();
    if (event === 'signOut') h.signOut();
    else h.events[event]();
    cache.resolve({data:snapshot});
    await flush();
    assertEmpty(h);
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

test('account changes clear a cached count and ignore late results from the previous session', async () => {
  const previous = deferred(), next = deferred();
  let result = previous.promise, cached = {data:snapshot};
  const h = harness({cached:() => cached,result:() => result});
  await flush();
  assert.equal(h.count.textContent, '6');
  result = next.promise;
  cached = {data:null};
  h.api.session = {user:{id:'staff-2'}};
  h.api.authCallbacks[0]('SIGNED_IN', h.api.session);
  assertEmpty(h);
  h.runTimers(0);
  await flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.snapshots.length, 2);
  previous.resolve({data:sample});
  await flush();
  assertEmpty(h);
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
  h.events.visibilitychange();
  h.setNow('2027-01-06T18:01:00Z');
  h.runTimers(60_000);
  await flush();
  assert.equal(h.snapshots.length, 1);
  assert.equal(h.requests.length, 1);
  h.setNow('2027-01-06T18:05:00Z');
  h.runTimers(60_000);
  await flush();
  assertEmpty(h);
  assert.equal(h.snapshots.length, 1);
  assert.equal(h.requests.length, 1);
  h.context.document.hidden = false;
  h.events.visibilitychange();
  await flush();
  assert.equal(h.requests.length, 2);
  assert.equal(h.snapshots.length, 2);
  assert.equal(h.count.textContent, '10');
  const stalled = deferred();
  h.context.supabaseClient.functions.invoke = () => stalled.promise;
  h.setNow('2027-01-06T18:10:00Z');
  h.runTimers(60_000);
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
  h.setNow('2027-01-06T18:01:00Z');
  h.runTimers(60_000);
  await flush();
  assert.equal(h.snapshots.length, 2);
  assert.equal(h.requests.length, 1);
  assertEmpty(h);
  pending.resolve({data:{...sample,through:'2028-01-05',leaders:null}});
  await flush();
  assert.equal(h.widget.hidden, false);
  assert.equal(h.count.textContent, '10');
  assert.match(h.label(), /Jan(?:uary)? 5, 2028|2028-01-05/);
});
