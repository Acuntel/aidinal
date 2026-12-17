'use strict';
// The remote's routes (RM.md 4.1 and 4.2, R1 to R16, R19, R20 and the settings event), as one route module for the
// phone listener: each route's match and its checks before anything is looked up (another site refused, JSON only,
// limits per device, ids by shape), the ETag, Settings through lib/remote-settings.js, and orbs through the orbs module
// (RM2's lib/remote-orbs.js, faked here). Made-up req and res objects stand in for the listener; nothing listens on a
// port, opens a window or types into a terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const configLib = require('../lib/config');
const { createSettings } = require('../lib/settings-model');
const routes = require('../lib/remote-routes');
const phoneOrbs = require('../lib/phone-orbs');
const { SAY: POLICY } = require('../lib/remote-policy');

const T0 = 1_700_000_000_000;
const ORIGIN = 'http://127.0.0.1:4100';
const HOME = ['C:', 'Users', 'pat'].join('\\');
const PHONE = Object.freeze({ id: '0a1b2c3d4e5f6a7b', name: 'iPhone' });
const IPAD = Object.freeze({ id: '9f8e7d6c5b4a3a2b', name: 'iPad' });
const ORB = 'sampc1_mb2k1x9z_4c1a';
const PEER_ORB = 'bradypc_mb2k1x9z_9f00';

function fakeRes() {
  const res = new EventEmitter();
  Object.assign(res, { status: 0, headers: {}, text: '', writableEnded: false, headersSent: false });
  res.writeHead = (status, headers = {}) => { res.status = status; res.headers = { ...headers }; res.headersSent = true; return res; };
  res.end = (text = '') => { res.text = String(text); res.writableEnded = true; };
  return res;
}

function fakeBus() {
  const listeners = new Map();
  return {
    on(event, fn) {
      listeners.set(event, [...(listeners.get(event) || []), fn]);
      return () => listeners.set(event, (listeners.get(event) || []).filter(f => f !== fn));
    },
    emit: (event, data) => (listeners.get(event) || []).forEach(fn => fn(data)),
    count: () => [...listeners.values()].reduce((n, l) => n + l.length, 0),
  };
}

// The orbs module's side: every call recorded, and an answer per function that a test may replace.
function fakeOrbs(answers = {}) {
  const calls = [];
  const fns = ['modelsView', 'start', 'pull', 'modelMenu', 'switchModel', 'accountMenu', 'switchAccount', 'stop', 'close', 'startAgain', 'mainSpace', 'peerStart', 'suggest'];
  const orbs = Object.fromEntries(fns.map(name => [name, async (ctx, ...args) => {
    calls.push([name, ...args]);
    return answers[name] ? answers[name](...args) : { status: 200, body: { ok: true, did: name } };
  }]));
  return { orbs, calls };
}

function settingsWorld() {
  let config = configLib.validate({}).config;
  let phoneOn = true;
  const ran = [];
  const model = createSettings({ read: () => config, save: next => { config = next; } });
  model.addSection({ id: 'look', title: 'Look', group: 'preferences', order: 20, rows: () => [
    { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: config.look.jiggle }] });
  model.addSection({ id: 'phone', title: 'Phone', group: 'devices', order: 80, rows: () => [
    { key: 'phone.connect.dns', label: 'Turn on HTTPS certificates', kind: 'button', value: 'Open the DNS page', run: () => ran.push('dns') },
    { key: 'phone.connect.check', label: 'Turned it on', kind: 'button', value: 'Check again', run: () => ran.push('check') },
    ...(phoneOn ? [{ key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: true, run: v => { ran.push(['enabled', v]); phoneOn = v; } }] : []),
  ] });
  const api = {
    sections: () => model.sections(),
    async set(key, value) { try { return { ok: true, row: await model.set(key, value) }; } catch (e) { return { error: e.message }; } },
    commands: () => ({ groups: [{ id: 'orb', title: 'In an orb', note: '', rows: [{ label: 'Talk', keys: ['Left Alt'], after: '', note: '' }] }] }),
  };
  return { api, ran, config: () => config, phoneOn: () => phoneOn };
}

const LISTED = { v: 1, groups: [{ id: 'personal', title: 'Only you', say: 'Yours.', empty: 'None.', items: [
  { id: 'aaaaaaaaaaaa', kind: 'file', label: 'Your instructions', file: [HOME, '.claude', 'CLAUDE.md'].join('\\'), where: '~\\.claude\\CLAUDE.md', changed: '', size: '1 KB' }] }] };

function harness(t, more = {}) {
  const bus = fakeBus();
  const world = settingsWorld();
  const reads = [];
  const contextView = { list: () => LISTED, read: q => { reads.push(q); return q.id === 'bbbbbbbbbbbb' ? { error: 'This file is not there any more.' } : { id: q.id, part: q.part, parts: 2, lines: 3, hidden: 0, text: 'Line one.' }; } };
  const ctx = { bus, cfg: { models: [{ id: 'fable' }, { id: 'opus' }, { id: 'gemma' }] }, config: { workspaces: [{ id: 'restomo' }, 'junk'] },
    settingsApi: world.api, contextView, ...(more.ctx || {}) };
  const { orbs, calls } = fakeOrbs(more.answers);
  const clock = { t: T0 };
  const timers = [];
  const broadcasts = [], reports = [];
  const deps = {
    ctx, file: 'phone.json', origins: () => [ORIGIN], stateFor: () => ({}), security: { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' },
    send: (res, status, body, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(body)); },
    broadcast: (event, data) => broadcasts.push([event, data]), reportOnce: line => { if (!reports.includes(line)) reports.push(line); }, now: () => clock.t,
    orbs: 'orbs' in more ? more.orbs : orbs, home: HOME, ...(more.settingsView ? { settingsView: more.settingsView } : {}),
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length - 1; }, clearTimeout: i => { if (timers[i]) timers[i].live = false; },
  };
  const mod = routes.create(deps);
  t.after(() => mod.close());
  async function call(method, url, o = {}) {
    const [pathname, qs = ''] = url.split('?');
    const route = routes.match(method, pathname);
    if (!route) return { status: 404, matched: false };
    const headers = { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(o.headers || {}) };
    const res = fakeRes();
    await mod.handlers[route.name]({ req: { method, url, headers }, res, query: new URLSearchParams(qs), body: method === 'POST' ? (o.body === undefined ? {} : o.body) : null, device: o.device || PHONE, route });
    return { status: res.status, headers: res.headers, body: res.text ? JSON.parse(res.text) : null, res };
  }
  const fire = () => timers.filter(x => x.live).forEach(x => { x.live = false; x.fn(); });
  return { call, calls, world, bus, mod, clock, timers, fire, broadcasts, reports, reads, ctx };
}

// ---------- the routes and their match ----------

test('the route list names R1 to R16, R19 and R20, and each path matches its own handler', () => {
  const list = routes.ROUTES.map(r => `${r.method} ${r.path}`);
  assert.equal(list.length, 18);
  assert.ok(Object.isFrozen(routes.ROUTES));
  const cases = [
    ['GET', '/api/phone/settings', 'rmSettings'], ['POST', '/api/phone/settings', 'rmSettingsSet'], ['GET', '/api/phone/commands', 'rmCommands'],
    ['GET', '/api/phone/context', 'rmContext'], ['GET', '/api/phone/context/aaaaaaaaaaaa', 'rmContextRead'], ['GET', '/api/phone/models', 'rmModels'],
    ['POST', '/api/phone/orbs', 'rmOrbStart'], ['POST', '/api/phone/models/gemma/pull', 'rmModelPull'], ['GET', `/api/phone/orb/${ORB}/model`, 'rmOrbModel'],
    ['POST', '/api/phone/orb/main/model', 'rmOrbModelSet'], ['GET', '/api/phone/orb/main/account', 'rmOrbAccount'], ['POST', `/api/phone/orb/${ORB}/account`, 'rmOrbAccountSet'],
    ['POST', `/api/phone/orb/${ORB}/stop`, 'rmOrbStop'], ['POST', `/api/phone/orb/${ORB}/close`, 'rmOrbClose'], ['POST', `/api/phone/orb/${ORB}/start`, 'rmOrbStartAgain'],
    ['GET', `/api/phone/peer/brady/${PEER_ORB}/start`, 'rmPeerStart'], ['POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, 'rmPeerSuggest'], ['POST', '/api/phone/main/space', 'rmMainSpace'],
  ];
  for (const [method, at, name] of cases) {
    const m = routes.match(method, at);
    assert.equal(m && m.name, name, `${method} ${at}`);
    assert.equal(m.by, 'cookie');
    assert.equal(phoneOrbs.match(method, at), null, 'the orb module never answers it');
  }
  assert.equal(routes.match('GET', `/api/phone/peer/brady/${PEER_ORB}/start`).owner, 'brady');
  for (const [method, at] of [['GET', '/api/phone/orbs'], ['POST', '/api/phone/commands'], ['GET', `/api/phone/orb/${ORB}/stop`], ['GET', `/api/phone/orb/${ORB}/feed`],
    ['POST', `/api/phone/orb/${ORB}/term`], ['GET', '/api/phone/settings/x'], ['PUT', '/api/phone/settings'], ['GET', '/api/phone/orb//model'], ['GET', 42]]) {
    assert.equal(routes.match(method, at), null, `${method} ${at}`);
  }
  assert.ok(Object.values(routes.create({ ctx: { bus: fakeBus() }, send() {}, origins: () => [] }).handlers).every(h => typeof h === 'function'));
  assert.throws(() => routes.create({}), /need the shell/);
});

test('another site is refused on every route, by its Origin or by what the browser says, and nothing is looked up', async t => {
  const h = harness(t);
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example.com' }, { origin: 'null' }]) {
    for (const [method, at] of [['GET', '/api/phone/settings'], ['POST', '/api/phone/settings'], ['GET', '/api/phone/models'], ['POST', '/api/phone/orbs'], ['GET', '/api/phone/context']]) {
      const r = await h.call(method, at, { headers, body: { key: 'look.jiggle', value: 0.5 } });
      assert.equal(r.status, 403, `${method} ${at} ${JSON.stringify(headers)}`);
      assert.deepEqual(r.body, { error: routes.SAY.site });
    }
  }
  assert.ok((await h.call('GET', '/api/phone/models', { headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } })).status === 200);
  assert.deepEqual(h.calls.map(c => c[0]), ['modelsView']);
  assert.equal(h.reads.length, 0);
});

test('a POST that is not JSON is 415, a body that is not a group of fields is 400, and every answer carries its safety headers', async t => {
  const h = harness(t);
  for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
    const r = await h.call('POST', '/api/phone/main/space', { headers: { 'content-type': type }, body: { space: 'restomo' } });
    assert.equal(r.status, 415, String(type));
  }
  assert.equal((await h.call('POST', '/api/phone/main/space', { headers: { 'content-type': 'application/json; charset=utf-8' }, body: { space: 'restomo' } })).status, 200);
  for (const body of [[], 'x', 7, null]) assert.equal((await h.call('POST', '/api/phone/main/space', { body })).status, 400, JSON.stringify(body));
  const r = await h.call('GET', '/api/phone/models');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.equal(r.headers['referrer-policy'], 'no-referrer');
  assert.match(r.headers.etag, /^"[a-f0-9]{16}"$/);
});

// ---------- limits ----------

test('writes are limited per device: 60 a minute in all, and the next is 429 until the minute passes', async t => {
  const h = harness(t);
  for (let i = 0; i < 60; i += 1) assert.equal((await h.call('POST', '/api/phone/main/space', { body: { space: 'restomo' } })).status, 200, `write ${i + 1}`);
  const over = await h.call('POST', '/api/phone/main/space', { body: { space: 'restomo' } });
  assert.equal(over.status, 429);
  assert.equal(over.body.error, routes.SAY.writes);
  assert.equal((await h.call('POST', '/api/phone/main/space', { body: { space: 'restomo' }, device: IPAD })).status, 200, 'another device has its own count');
  h.clock.t += 60 * 1000;
  assert.equal((await h.call('POST', '/api/phone/main/space', { body: { space: 'restomo' } })).status, 200);
});

test('four new orbs, two downloads and six suggestions a minute from one device, and one Check again every 10 s', async t => {
  const h = harness(t);
  const cases = [
    [4, () => h.call('POST', '/api/phone/orbs', { body: { model: 'fable' } }), routes.SAY.orbs],
    [2, () => h.call('POST', '/api/phone/models/gemma/pull'), routes.SAY.pulls],
    [6, () => h.call('POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { body: { text: 'Use the room size.', space: 'restomo' } }), routes.SAY.suggests],
    [1, () => h.call('POST', '/api/phone/settings', { body: { key: 'phone.connect.check', value: true } }), routes.SAY.check],
  ];
  for (const [n, go, say] of cases) {
    for (let i = 0; i < n; i += 1) assert.equal((await go()).status, 200, `${say} ${i + 1}`);
    const over = await go();
    assert.equal(over.status, 429, say);
    assert.equal(over.body.error, say);
  }
  assert.deepEqual(h.world.ran, ['check']);
  h.clock.t += 10 * 1000;
  assert.equal((await h.call('POST', '/api/phone/settings', { body: { key: 'phone.connect.check', value: true } })).status, 200);
  assert.deepEqual(h.world.ran, ['check', 'check']);
});

test('reads are limited per device: 240 a minute in all and 30 a minute for Context', async t => {
  const h = harness(t);
  for (let i = 0; i < 30; i += 1) assert.equal((await h.call('GET', i % 2 ? '/api/phone/context' : '/api/phone/context/aaaaaaaaaaaa')).status, 200, `context ${i + 1}`);
  const context = await h.call('GET', '/api/phone/context');
  assert.equal(context.status, 429);
  assert.equal(context.body.error, routes.SAY.context);
  for (let i = 0; i < 209; i += 1) assert.equal((await h.call('GET', '/api/phone/models')).status, 200, `read ${i + 32}`);
  const over = await h.call('GET', '/api/phone/models');
  assert.equal(over.status, 429);
  assert.equal(over.body.error, routes.SAY.reads);
});

// ---------- ids and words by shape, before any lookup ----------

test('a bad id, part, model, space, teammate or account is 400 before anything is looked up', async t => {
  const h = harness(t);
  const bad = [
    ['GET', '/api/phone/orb/a%20b/model'], ['GET', `/api/phone/orb/${'x'.repeat(81)}/account`], ['POST', '/api/phone/orb/a.b/stop'], ['POST', '/api/phone/orb/..%2F/close'],
    ['POST', `/api/phone/orb/${ORB}/model`, { model: 'gpt' }], ['POST', `/api/phone/orb/${ORB}/model`, { model: '../fable' }], ['POST', '/api/phone/orb/main/model', {}],
    ['POST', `/api/phone/orb/${ORB}/account`, { account: 'Brady Main' }], ['POST', `/api/phone/orb/${ORB}/account`, {}],
    ['GET', '/api/phone/context/ABCDEF123456'], ['GET', '/api/phone/context/aaaaaaaaaaaa?part=1e3'], ['GET', '/api/phone/context/aaaaaaaaaaaa?part=01x'],
    ['GET', '/api/phone/context/aaaaaaaaaaaa?part=-1'], ['GET', '/api/phone/context/aaaaaaaaaaaa?part=10000'], ['GET', '/api/phone/context/aaaaaaaaaaaa?part='],
    ['POST', '/api/phone/models/gpt/pull'], ['POST', '/api/phone/models/a%2Fb/pull'],
    ['POST', '/api/phone/orbs', { model: 'gpt' }], ['POST', '/api/phone/orbs', {}], ['POST', '/api/phone/orbs', { model: 'fable', space: 'nowhere' }],
    ['POST', '/api/phone/orbs', { model: 'fable', account: 'Not An Id' }], ['POST', '/api/phone/orbs', { model: 'fable', text: '!rm -rf' }],
    ['POST', '/api/phone/orbs', { model: 'fable', text: '/model opus' }], ['POST', '/api/phone/orbs', { model: 'fable', text: 'two\nlines' }],
    ['POST', '/api/phone/orbs', { model: 'fable', text: 'hidden​' }], ['POST', '/api/phone/orbs', { model: 'fable', text: 'x'.repeat(2001) }],
    ['POST', '/api/phone/orbs', { model: 'fable', text: 5 }],
    ['POST', '/api/phone/orbs', { model: 'fable', from: { owner: 'Brady', orb: PEER_ORB, space: 'restomo' } }],
    ['POST', '/api/phone/orbs', { model: 'fable', from: { owner: 'brady', orb: 'not-an-orb', space: 'restomo' } }],
    ['POST', '/api/phone/orbs', { model: 'fable', from: { owner: 'brady', orb: PEER_ORB, space: 'elsewhere' } }], ['POST', '/api/phone/orbs', { model: 'fable', from: 'brady' }],
    ['GET', `/api/phone/peer/Brady/${PEER_ORB}/start?space=restomo`], ['GET', '/api/phone/peer/brady/not-an-orb/start?space=restomo'],
    ['GET', `/api/phone/peer/brady/${PEER_ORB}/start`], ['GET', `/api/phone/peer/brady/${PEER_ORB}/start?space=nowhere`],
    ['POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { text: 'x'.repeat(601), space: 'restomo' }], ['POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { text: 'Fine.' }],
    ['POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { text: '', space: 'restomo' }], ['POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { text: '!ls', space: 'restomo' }],
    ['POST', '/api/phone/main/space', { space: 'nowhere' }], ['POST', '/api/phone/main/space', { space: 'restomo', view: 'all' }], ['POST', '/api/phone/main/space', { space: 'Restomo' }],
    ['POST', `/api/phone/orb/${ORB}/close`, { confirm: 'yes' }], ['POST', `/api/phone/orb/${ORB}/close`, { confirm: false }],
    ['GET', '/api/phone/settings?group=nope'], ['POST', '/api/phone/settings', { key: 'look.jiggle', value: { x: 1 } }],
  ];
  for (const [method, at, body] of bad) {
    h.clock.t += 60 * 1000;   // a refused request still counts toward the minute's limits
    const r = await h.call(method, at, { body });
    assert.equal(r.status, 400, `${method} ${at} ${JSON.stringify(body || {}).slice(0, 80)}`);
    assert.equal(typeof r.body.error, 'string');
    assert.match(r.body.error, /^[A-Z].*\.$/);
  }
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.reads, []);
});

test('the main orb is refused where only your own orbs act, with its own sentence', async t => {
  const h = harness(t);
  for (const [at, body, say] of [['/api/phone/orb/main/account', { account: 'sam-main' }, routes.SAY.mainAccount], ['/api/phone/orb/main/close', { confirm: true }, routes.SAY.mainClose],
    ['/api/phone/orb/main/start', {}, routes.SAY.mainStart]]) {
    const r = await h.call('POST', at, { body });
    assert.equal(r.status, 403, at);
    assert.equal(r.body.error, say);
  }
  assert.deepEqual(h.calls, []);
});

// ---------- each route's own answer ----------

test('an unchanged GET answers 304 to its ETag, and a change gives a new one', async t => {
  const h = harness(t);
  const first = await h.call('GET', '/api/phone/settings?group=preferences');
  assert.equal(first.status, 200);
  h.clock.t += 1000;
  const again = await h.call('GET', '/api/phone/settings?group=preferences', { headers: { 'if-none-match': first.headers.etag } });
  assert.equal(again.status, 304, 'only the time moved');
  assert.equal(again.res.text, '');
  assert.equal(again.headers['cache-control'], 'no-store');
  await h.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.8 } });
  const changed = await h.call('GET', '/api/phone/settings?group=preferences', { headers: { 'if-none-match': first.headers.etag } });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);
  const models = await h.call('GET', '/api/phone/models');
  assert.equal((await h.call('GET', '/api/phone/models', { headers: { 'if-none-match': models.headers.etag } })).status, 304);
});

test('R1 gives the group asked for, Account when none is named, with this device\'s own rows marked', async t => {
  const h = harness(t);
  const r = await h.call('GET', '/api/phone/settings?group=devices');
  assert.equal(r.body.group, 'devices');
  assert.deepEqual(r.body.sections[0].rows.map(x => [x.key, x.remote]), [['phone.connect.dns', 'computer'], ['phone.connect.check', 'yes'], ['phone.enabled', 'yes']]);
  assert.equal((await h.call('GET', '/api/phone/settings')).body.group, 'account');
  const none = harness(t, { ctx: { settingsApi: undefined } });
  assert.equal((await none.call('GET', '/api/phone/settings')).status, 503);
  assert.equal((await none.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.5 } })).status, 503);
  assert.equal((await none.call('GET', '/api/phone/commands')).status, 503);
});

test('R2 changes a row through the one write, names the device, and refuses the DNS button with no browser opened', async t => {
  const h = harness(t);
  const r = await h.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.63 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.row.value, 0.65);
  assert.equal(h.world.config().look.jiggle, 0.65);
  const dns = await h.call('POST', '/api/phone/settings', { body: { key: 'phone.connect.dns', value: true } });
  assert.equal(dns.status, 403);
  assert.equal(dns.body.error, POLICY.dns);
  assert.deepEqual(h.world.ran, []);
  assert.equal((await h.call('POST', '/api/phone/settings', { body: { key: 'guard.mcpMatcher', value: '.*' } })).status, 403);
});

test('R2 answers 202 after 3 s while the write goes on, and reports a late write that did not take', async t => {
  let finish;
  const h = harness(t);
  const slowApi = { ...h.world.api, set: () => new Promise(resolve => { finish = resolve; }) };
  h.ctx.settingsApi = slowApi;
  const pending = h.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.8 } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.timers.filter(x => x.live).map(x => x.ms), [3000]);
  h.fire();
  const r = await pending;
  assert.equal(r.status, 202);
  assert.deepEqual(r.body, { ok: true, pending: true, say: 'Saving on the computer.' });
  finish({ error: 'The workspace could not be written.' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.reports.length, 1);
  assert.match(h.reports[0], /look\.jiggle/);
});

test('a write that answered 202 and then did not take is told to the device that made it, in its next Settings, and to it alone', async t => {
  let finish;
  const h = harness(t);
  h.ctx.settingsApi = { ...h.world.api, set: () => new Promise(resolve => { finish = resolve; }) };
  const pending = h.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.8 } });
  await new Promise(resolve => setImmediate(resolve));
  h.fire();
  assert.equal((await pending).status, 202);
  finish({ error: 'The workspace could not be written.' });
  await new Promise(resolve => setImmediate(resolve));
  h.fire();
  assert.deepEqual(h.broadcasts, [['settings', { at: T0 }]], 'the settings event tells the device to look again');
  const mine = await h.call('GET', '/api/phone/settings?group=preferences');
  assert.deepEqual(mine.body.failed, { 'look.jiggle': 'The workspace could not be written.' });
  const other = await h.call('GET', '/api/phone/settings?group=preferences', { device: IPAD });
  assert.equal(other.body.failed, undefined, 'another device made no such change');
  assert.equal((await h.call('GET', '/api/phone/settings?group=account')).body.failed, undefined, 'only for a row the group shows');
  h.clock.t += 61 * 1000;
  assert.equal((await h.call('GET', '/api/phone/settings?group=preferences')).body.failed, undefined, 'kept for a minute');
});

test('a newer change of the same setting from that device forgets an older one that did not take', async t => {
  let finish;
  const h = harness(t);
  const slow = { ...h.world.api, set: () => new Promise(resolve => { finish = resolve; }) };
  h.ctx.settingsApi = slow;
  const pending = h.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.8 } });
  await new Promise(resolve => setImmediate(resolve));
  h.fire();
  await pending;
  finish({ error: 'The workspace could not be written.' });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok((await h.call('GET', '/api/phone/settings?group=preferences')).body.failed);
  h.ctx.settingsApi = h.world.api;
  assert.equal((await h.call('POST', '/api/phone/settings', { body: { key: 'look.jiggle', value: 0.5 } })).status, 200);
  assert.equal((await h.call('GET', '/api/phone/settings?group=preferences')).body.failed, undefined);
});

test('the late writes (lib/remote-late.js) keep the newest 64, take only a refusal, and need their clock and their ways to tell', () => {
  const late = require('../lib/remote-late');
  assert.throws(() => late.create({}), /need a clock/);
  let now = T0, told = 0;
  const reports = [];
  const l = late.create({ now: () => now, reportOnce: line => reports.push(line), changed: () => { told += 1; } });
  l.settle('d1', 'look.jiggle', { status: 200, body: { ok: true } });
  l.settle('d1', 'look.jiggle', null);
  assert.deepEqual([reports, told], [[], 0], 'a write that took is nothing to tell');
  for (let i = 0; i < 70; i += 1) l.settle('d1', `k${i}`, { status: 400, body: {} });
  const all = l.failed('d1', Array.from({ length: 70 }, (_, i) => `k${i}`));
  assert.equal(Object.keys(all).length, 64);
  assert.equal(all.k69, 'The computer did not take that change.');
  assert.equal(all.k0, undefined, 'the oldest go first');
  assert.deepEqual(l.failed('d1', 'not a list'), {});
  now += late.KEEP_MS;
  assert.deepEqual(l.failed('d1', ['k69']), {});
});

test('R2 turning phone access off asks first, then answers before the save, which runs once the answer is sent', async t => {
  const h = harness(t);
  const asked = await h.call('POST', '/api/phone/settings', { body: { key: 'phone.enabled', value: false } });
  assert.equal(asked.status, 409);
  assert.deepEqual(asked.body, { confirm: POLICY.confirmPhoneOff });
  const on = await h.call('POST', '/api/phone/settings', { body: { key: 'phone.enabled', value: true, confirm: true } });
  assert.equal(on.status, 403, 'never turned on from a device');
  const off = await h.call('POST', '/api/phone/settings', { body: { key: 'phone.enabled', value: false, confirm: true } });
  assert.equal(off.status, 200);
  assert.deepEqual({ ok: off.body.ok, row: off.body.row }, { ok: true, row: null });
  assert.ok(off.res.writableEnded, 'the answer is sent');
  assert.deepEqual(h.world.ran, [], 'and nothing is saved yet');
  off.res.emit('finish');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.world.ran, [['enabled', false]]);
  assert.equal(h.world.phoneOn(), false);
  off.res.emit('close');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.world.ran, [['enabled', false]], 'saved once');
  const gone = harness(t);
  const left = await gone.call('POST', '/api/phone/settings', { body: { key: 'phone.enabled', value: false, confirm: true } });
  left.res.emit('close');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(gone.world.ran, [['enabled', false]], 'a device that went away before the answer arrived still turned it off');
});

test('R3 gives the Commands list, R4 the Context list without files, and R5 one part or 404', async t => {
  const h = harness(t);
  assert.deepEqual((await h.call('GET', '/api/phone/commands')).body, { v: 1, groups: [{ title: 'In an orb', items: [{ keys: ['Left Alt'], say: 'Talk' }] }] });
  const list = await h.call('GET', '/api/phone/context');
  assert.equal(list.body.groups[0].items[0].where, '~\\.claude\\CLAUDE.md');
  assert.ok(!JSON.stringify(list.body).includes(HOME) && !('file' in list.body.groups[0].items[0]));
  const part = await h.call('GET', '/api/phone/context/aaaaaaaaaaaa?part=01');
  assert.deepEqual(part.body, { id: 'aaaaaaaaaaaa', part: 1, parts: 2, lines: 3, hidden: 0, text: 'Line one.' });
  assert.deepEqual(h.reads, [{ id: 'aaaaaaaaaaaa', part: 1 }]);
  await h.call('GET', '/api/phone/context/aaaaaaaaaaaa');
  assert.deepEqual(h.reads[1], { id: 'aaaaaaaaaaaa', part: 0 });
  const gone = await h.call('GET', '/api/phone/context/bbbbbbbbbbbb');
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error, 'This file is not there any more.');
  const none = harness(t, { ctx: { contextView: null } });
  assert.equal((await none.call('GET', '/api/phone/context')).status, 503);
  assert.equal((await none.call('GET', '/api/phone/context/aaaaaaaaaaaa')).status, 503);
});

test('R6 to R13, R15, R16 and R19 pass only checked fields to the orbs module and answer what it answers', async t => {
  const h = harness(t, { answers: { start: () => ({ status: 409, body: { error: 'Twelve orbs are open on the computer, so close one first.' } }) } });
  const started = await h.call('POST', '/api/phone/orbs', { body: { model: 'fable', text: '  Price the kitchen.  ', account: 'brady-2', space: 'restomo', extra: 'dropped',
    from: { owner: 'brady', orb: PEER_ORB, space: 'restomo', more: 1 } } });
  assert.equal(started.status, 409);
  assert.equal(started.body.error, 'Twelve orbs are open on the computer, so close one first.');
  await h.call('POST', '/api/phone/orbs', { body: { model: 'opus', text: '   ', account: '' } });
  await h.call('POST', '/api/phone/models/gemma/pull', { body: { anything: 1 } });
  await h.call('GET', `/api/phone/orb/${ORB}/model`);
  await h.call('POST', '/api/phone/orb/main/model', { body: { model: 'opus', unsent: 'x' } });
  await h.call('GET', '/api/phone/orb/main/account');
  await h.call('POST', `/api/phone/orb/${ORB}/account`, { body: { account: 'brady-2' } });
  await h.call('POST', '/api/phone/orb/main/stop');
  await h.call('GET', `/api/phone/peer/brady/${PEER_ORB}/start?space=restomo`);
  await h.call('POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { body: { text: ' Use the room size. ', space: 'restomo' } });
  await h.call('POST', '/api/phone/main/space', { body: { space: 'personal' } });
  await h.call('POST', '/api/phone/main/space', { body: { space: 'restomo', view: 'mine' } });
  await h.call('GET', '/api/phone/models');
  assert.deepEqual(h.calls, [
    ['start', { model: 'fable', text: 'Price the kitchen.', account: 'brady-2', space: 'restomo', from: { owner: 'brady', orb: PEER_ORB, space: 'restomo' } }],
    ['start', { model: 'opus' }],
    ['pull', 'gemma'],
    ['modelMenu', ORB], ['switchModel', 'main', { model: 'opus' }], ['accountMenu', 'main'], ['switchAccount', ORB, { account: 'brady-2' }], ['stop', 'main'],
    ['peerStart', 'brady', PEER_ORB, 'restomo'], ['suggest', 'brady', PEER_ORB, { text: 'Use the room size.', space: 'restomo' }],
    ['mainSpace', { space: 'personal' }], ['mainSpace', { space: 'restomo', view: 'mine' }], ['modelsView'],
  ]);
});

test('R14 asks first and closes once confirmed, and R20 starts an orb again', async t => {
  const h = harness(t, { answers: { close: (id, body) => (body.confirm ? { status: 200, body: { ok: true } } : { status: 409, body: { confirm: 'Close Fable 1? Its Claude Code ends.' } }) } });
  const asked = await h.call('POST', `/api/phone/orb/${ORB}/close`);
  assert.equal(asked.status, 409);
  assert.deepEqual(asked.body, { confirm: 'Close Fable 1? Its Claude Code ends.' });
  const closed = await h.call('POST', `/api/phone/orb/${ORB}/close`, { body: { confirm: true } });
  assert.deepEqual([closed.status, closed.body], [200, { ok: true }]);
  const again = await h.call('POST', `/api/phone/orb/${ORB}/start`);
  assert.equal(again.status, 200);
  assert.deepEqual(h.calls, [['close', ORB, {}], ['close', ORB, { confirm: true }], ['startAgain', ORB]]);
});

test('without the orbs module the orb routes answer 503, and a broken answer or a throw is 500 told once', async t => {
  const none = harness(t, { orbs: {} });
  assert.equal((await none.call('GET', '/api/phone/models')).status, 503);
  assert.equal((await none.call('POST', '/api/phone/orb/main/stop')).status, 503);
  const h = harness(t, { answers: { stop: () => { throw new Error(`the terminal in ${HOME}\\work went away`); }, modelsView: () => ({ status: 'fine' }), pull: () => ({ status: 200, body: 'x' }) } });
  const thrown = await h.call('POST', '/api/phone/orb/main/stop');
  assert.equal(thrown.status, 500);
  assert.equal(thrown.body.error, routes.SAY.failed);
  await h.call('POST', '/api/phone/orb/main/stop');
  assert.equal(h.reports.length, 1);
  assert.match(h.reports[0], /the terminal in ~\\work went away/, 'told with the path shown from the home folder');
  assert.equal((await h.call('GET', '/api/phone/models')).status, 500);
  assert.equal((await h.call('POST', '/api/phone/models/gemma/pull')).status, 500);
  const broken = harness(t, { settingsView: { view: () => undefined, contextList: () => { throw new Error(`no ${HOME}`); } } });
  assert.equal((await broken.call('GET', '/api/phone/settings')).status, 500);
  assert.equal((await broken.call('GET', '/api/phone/context')).status, 500);
  assert.deepEqual(broken.reports, ['The remote could not read Context (rmContext).'], 'nothing from Context reaches a report');
});

// ---------- the settings event ----------

test('bus config and settings become one settings event with the time, and close leaves no listener or timer', async t => {
  const h = harness(t);
  assert.equal(h.bus.count(), 2);
  h.bus.emit('config', { look: {} });
  h.bus.emit('settings', { key: 'look.jiggle', from: 'iPhone' });
  assert.deepEqual(h.broadcasts, [], 'a burst waits a moment');
  h.clock.t += 50;
  h.fire();
  assert.deepEqual(h.broadcasts, [['settings', { at: T0 + 50 }]], 'only the time, never the key or who changed it');
  h.bus.emit('settings', { key: 'x' });
  h.fire();
  assert.equal(h.broadcasts.length, 2);
  h.bus.emit('config', {});
  h.mod.close();
  assert.equal(h.bus.count(), 0);
  assert.ok(h.timers.every(x => !x.live), 'the waiting event is dropped');
  h.mod.close();
  await h.call('GET', '/api/phone/models');
  assert.equal(h.bus.count(), 2, 'a request after the listener opens again follows the bus again');
});

test('a ctx with no bus, or a bus that refuses, still answers', async t => {
  const h = harness(t, { ctx: { bus: { on() { throw new Error('no'); } } } });
  assert.equal((await h.call('GET', '/api/phone/models')).status, 200);
  const quiet = harness(t, { ctx: { bus: null } });
  assert.equal((await quiet.call('GET', '/api/phone/models')).status, 200);
});
