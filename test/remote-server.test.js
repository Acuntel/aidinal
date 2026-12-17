'use strict';
// The remote through the phone listener itself (RM9): lib/phone-server.js on port 0 with the remote's route modules as
// parts/60-phone.js gives them (lib/remote-routes.js, with lib/remote-orbs.js and lib/remote-settings.js behind it, and
// lib/remote-helper-routes.js), and a made-up computer behind those. Table-driven over R1 to R20 (R17 and R18 are the
// helpers' routes): every route refuses a request that came through Funnel, a wrong Host, no cookie, a removed device's
// cookie, another site's Origin, a browser's Sec-Fetch-Site cross-site, a POST that is not JSON and a body over 16 KB,
// with nothing done on the computer; and each answers its own happy path through the computer's own function. Writes are
// limited per device across both modules, and bus config becomes the stream's settings event. Port 0 and temp folders;
// no window, no terminal and no program is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const configLib = require('../lib/config');
const phoneAuth = require('../lib/phone-auth');
const { createSettings } = require('../lib/settings-model');
const { createPhoneServer, readPhone, writePhone } = require('../lib/phone-server');
const { REMOTE_MODULES } = require('../parts/60-phone.js');
const { phoneCtx, phoneFile, listenEvents, MADE_UP_DNS } = require('./fixtures/phone/stand-ins');

const ORB = 'sampc1_mb2k1x9z_4c1a';          // your orb, working, its Claude Code running
const ENDED = 'sampc1_mb2k1x9z_7e00';        // your orb whose Claude Code ended
const STARTED = 'sampc1_mb2k1x9z_aa11';      // the orb New orb starts
const PEER_ORB = 'bradypc_mb2k1x9z_9f00';    // Brady's orb in the restomo workspace
const SAT = 'agent-1';
const T0 = 1_760_000_000_000;
const MINUTE = 60 * 1000;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const BIG = 17 * 1024;

// One request, every header as given; a JSON body is sent as JSON unless another type is named.
function request(port, { method = 'GET', at, host, cookie, headers = {}, body, type = 'application/json' }) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const all = { host: host === undefined ? `127.0.0.1:${port}` : host, ...(cookie ? { cookie } : {}),
      ...(data ? { 'content-type': type, 'content-length': Buffer.byteLength(data) } : {}), ...headers };
    const req = http.request({ host: '127.0.0.1', port, method, path: at, headers: all, setHost: false, timeout: 10000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('no answer in 10 s')));
    req.on('error', reject);
    req.end(data || undefined);
  });
}

function writeStatus(dir, status) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ v: 2, owner: 'sam', ...status }));
}

// A rec in ctx.orbs as main.js keeps one: its folder with a status.json, its window, and its terminal while it runs.
function addRec(ctx, calls, orbId, { term, state, name }) {
  const dir = path.join(ctx.dataDir, 'orbs', orbId);
  writeStatus(dir, { id: orbId, name, model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state });
  const rec = { id: 'fable', key: `fable#${ctx.orbs.size + 1}`, orbId, dir, boardName: name, term, startedAt: T0, stateSeen: state,
    win: { close: () => calls.push(['win.close', orbId]), isDestroyed: () => false } };
  ctx.orbs.set(rec.key, rec);
  return rec;
}

function settingsApi(calls) {
  let config = configLib.validate({}).config;
  const model = createSettings({ read: () => config, save: next => { config = next; } });
  model.addSection({ id: 'look', title: 'Look', group: 'preferences', order: 20, rows: () => [
    { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: config.look.jiggle }] });
  return {
    jiggle: () => config.look.jiggle,
    api: {
      sections: () => model.sections(),
      set: (key, value, opts) => { calls.push(['settings.set', key, value, opts]); return model.set(key, value); },
      commands: () => ({ groups: [{ id: 'orb', title: 'In an orb', note: '', rows: [{ label: 'Talk', keys: ['Left Alt'], after: '', note: '' }] }] }),
    },
  };
}

const MODELS = Object.freeze([
  { id: 'fable', name: 'Fable', kind: 'claude', color: '#e2620e', goodAt: 'Most jobs.', cost: 'Uses your plan.' },
  { id: 'opus', name: 'Opus', kind: 'claude', color: '#7c5cff', goodAt: 'Hard problems.', cost: 'Uses your plan.' },
  { id: 'gemma', name: 'Gemma', kind: 'local', tag: 'gemma3:4b', size: 4, color: '#3d8bfd', goodAt: 'Short notes.', cost: 'Free on this computer.' },
]);
const ACCOUNTS = Object.freeze([{ id: 'main', label: 'Main', tag: '', group: 'yours', on: true, owner: 'sam', say: '' },
  { id: 'pooled-brady', label: 'Pooled', tag: 'From Brady', group: 'pooled', on: true, owner: 'brady', say: '' }]);
const MENU = Object.freeze({ current: 'fable', items: MODELS.map(m => ({ id: m.id, name: m.name, short: m.name, color: m.color, kind: m.kind, on: true, say: '' })) });
const PEERS = Object.freeze([{ person: 'brady', name: 'Brady', online: true, orbs: [{ id: PEER_ORB, owner: 'brady', name: 'Room scan', workspace: 'restomo',
  model: { id: 'opus', name: 'Opus' }, state: 'working', doing: 'Changing how walls snap to corners', done: ['Read the scan files'] }] }]);

// The made-up computer: each of its functions the remote reaches is kept in calls when it is called.
function computer(t) {
  const calls = [];
  const did = (name, answer) => (...args) => { calls.push([name, ...args.map(a => (a && a.orbId ? a.orbId : a))]); return typeof answer === 'function' ? answer(...args) : answer; };
  const settings = settingsApi(calls);
  const ctx = phoneCtx(t, {
    cfg: { models: MODELS.map(m => ({ ...m })) }, settingsApi: settings.api,
    contextView: { list: () => ({ v: 1, groups: [{ id: 'personal', title: 'Only you', say: 'Yours.', empty: 'None.', items: [
      { id: 'aaaaaaaaaaaa', kind: 'file', label: 'Your instructions', file: path.join(os.homedir(), '.claude', 'CLAUDE.md'), where: '~\\.claude\\CLAUDE.md', changed: '', size: '1 KB' }] }] }),
    read: q => ({ id: q.id, part: q.part, parts: 1, lines: 1, hidden: 0, text: 'Read the notes first.' }) },
    models: { list: () => MODELS.map(m => ({ ...m, connected: m.kind === 'claude', download: m.kind === 'local', pulling: false, why: '' })), pull: did('models.pull', { ok: true }), connected: () => true },
    accounts: { menu: () => ACCOUNTS, menuFor: () => ACCOUNTS, accountOf: () => ({ id: 'main' }), ready: () => true, switchOrb: did('accounts.switchOrb', { did: 'resumed' }) },
    usage: { read: () => ({ account: { id: 'main' }, week: { used: 0.25 } }) },
    orbModels: { menu: () => MENU, pick: did('orbModels.pick', { ok: true, did: 'typed', say: 'Switching to Opus.' }) },
    live: { stop: did('live.stop', { ok: true, said: 'Stopped.' }) },
    unsentIn: () => false, gate: { refusal: () => '' },
    mail: { peers: () => PEERS, send: did('mail.send', { ok: true }) },
    sats: { list: did('sats.list', { items: [{ id: SAT, kind: 'agent', state: 'running', label: 'Read the scan', minutes: 2, stop: { how: 'interrupt', say: 'Stops this agent.' } }] }),
      stop: did('sats.stop', { ok: true, said: 'Stopped.' }), stopOrb: did('sats.stopOrb', { ok: true, stopped: true, said: 'Stopped.', offer: [{ kind: 'resume' }] }),
      resume: did('sats.resume', { ok: true }), transcript: did('sats.transcript', { id: SAT, kind: 'transcript', live: false, text: 'Read the scan.' }) },
  });
  ctx.restartTerm = did('restartTerm', rec => { rec.term = {}; return true; });
  ctx.hub = {
    say: did('hub.say', { ok: true, id: 1 }), chat: () => [], state: () => ({ busy: false, space: 'restomo', view: 'everyone' }), act: did('hub.act', {}),
    open: did('hub.open', () => { addRec(ctx, calls, STARTED, { term: {}, state: 'idle', name: 'Fable 2' }); return { say: 'Started.', orb: STARTED }; }),
    setSpace: did('hub.setSpace', p => ({ ok: true, space: p.space, view: p.view || 'everyone' })), stop: did('hub.stop', { ok: true, said: 'Stopped.' }),
    models: () => MENU, switchModel: did('hub.switchModel', { ok: true, did: 'typed', say: 'Switching.' }), press: did('hub.press', { ok: true }),
  };
  addRec(ctx, calls, ORB, { term: {}, state: 'working', name: 'Estimates' });
  addRec(ctx, calls, ENDED, { term: null, state: 'idle', name: 'Notes' });
  return { ctx, calls, settings };
}

async function listener(t, ctx, clock) {
  const server = createPhoneServer({ ctx, file: phoneFile(ctx), dnsName: () => MADE_UP_DNS, httpsPort: 8443, now: () => clock.t, modules: REMOTE_MODULES });
  const { port } = await server.listen({ port: 0 });
  t.after(() => server.close());
  return { server, port };
}

async function pairDevice(ctx, port, clock) {
  const made = phoneAuth.newCode(clock.t);
  writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: made.state });
  const r = await request(port, { method: 'POST', at: '/api/phone/pair', body: { code: made.code, name: 'Anything at all' }, headers: { 'user-agent': IPHONE_UA } });
  assert.equal(r.status, 200, r.text);
  const devices = readPhone(phoneFile(ctx)).devices;
  return { cookie: r.headers['set-cookie'][0].split(';')[0], id: devices[devices.length - 1].id };
}

const R = (name, method, at, body, check) => ({ name, method, at, body, check });
const ok = (status = 200) => r => assert.equal(r.status, status, r.text);
const called = (calls, name) => calls.filter(c => c[0] === name);

// R1 to R20, each with its happy path's check.
function routesOf(w) {
  return [
    R('R1 settings', 'GET', '/api/phone/settings?group=preferences', undefined, r => { ok()(r); assert.equal(r.json.sections[0].rows[0].key, 'look.jiggle'); assert.equal(r.json.sections[0].rows[0].remote, 'yes'); }),
    R('R2 settings change', 'POST', '/api/phone/settings', { key: 'look.jiggle', value: 0.65 }, r => {
      ok()(r); assert.equal(w.settings.jiggle(), 0.65); assert.deepEqual(called(w.calls, 'settings.set').at(-1)[3], { from: 'iPhone' }, 'the computer names the device by its kind');
    }),
    R('R3 commands', 'GET', '/api/phone/commands', undefined, r => { ok()(r); assert.deepEqual(r.json.groups[0].items[0].keys, ['Left Alt']); }),
    R('R4 context', 'GET', '/api/phone/context', undefined, r => { ok()(r); assert.doesNotMatch(r.text, /"file":/); assert.ok(!r.text.includes(JSON.stringify(os.homedir()).slice(1, -1))); }),
    R('R5 context part', 'GET', '/api/phone/context/aaaaaaaaaaaa?part=0', undefined, r => { ok()(r); assert.equal(r.json.text, 'Read the notes first.'); }),
    R('R6 models', 'GET', '/api/phone/models', undefined, r => { ok()(r); assert.deepEqual(r.json.items.map(i => i.id), ['fable', 'opus', 'gemma']); assert.equal(r.json.space.view, 'everyone'); }),
    R('R7 new orb', 'POST', '/api/phone/orbs', { model: 'fable', text: 'Read the notes for the price book.' }, r => {
      ok()(r); assert.equal(r.json.orb.id, STARTED);
      assert.deepEqual(called(w.calls, 'hub.open'), [['hub.open', { model: 'fable', text: 'Read the notes for the price book.', account: '' }]]);
      assert.deepEqual(called(w.calls, 'hub.act'), [], 'never the main orb\'s act');
    }),
    R('R8 download', 'POST', '/api/phone/models/gemma/pull', {}, r => { ok()(r); assert.deepEqual(called(w.calls, 'models.pull'), [['models.pull', 'gemma']]); }),
    R('R9 model menu', 'GET', `/api/phone/orb/${ORB}/model`, undefined, r => { ok()(r); assert.equal(r.json.current, 'fable'); }),
    R('R10 model switch', 'POST', `/api/phone/orb/${ORB}/model`, { model: 'opus' }, r => { ok()(r); assert.deepEqual(called(w.calls, 'orbModels.pick'), [['orbModels.pick', ORB, { model: 'opus' }]]); }),
    R('R11 account menu', 'GET', `/api/phone/orb/${ORB}/account`, undefined, r => { ok()(r); assert.equal(r.json.current, 'main'); assert.deepEqual(r.json.items.map(i => i.owner), ['sam', 'brady']); }),
    R('R12 account switch', 'POST', `/api/phone/orb/${ORB}/account`, { account: 'pooled-brady' }, r => { ok()(r); assert.deepEqual(called(w.calls, 'accounts.switchOrb'), [['accounts.switchOrb', ORB, 'pooled-brady']]); }),
    R('R13 stop', 'POST', `/api/phone/orb/${ORB}/stop`, {}, r => { ok()(r); assert.deepEqual(called(w.calls, 'live.stop'), [['live.stop', ORB]]); }),
    R('R14 close', 'POST', `/api/phone/orb/${ORB}/close`, { confirm: true }, r => { ok()(r); assert.deepEqual(called(w.calls, 'win.close'), [['win.close', ORB]]); }),
    R('R15 start my own', 'GET', `/api/phone/peer/brady/${PEER_ORB}/start?space=restomo`, undefined, r => { ok()(r); assert.match(r.json.words, /Brady's orb "Room scan"/); assert.equal(r.json.model, 'opus'); }),
    R('R16 suggest', 'POST', `/api/phone/peer/brady/${PEER_ORB}/suggest`, { text: 'Snap the walls to the corners first.', space: 'restomo' }, r => {
      ok()(r); assert.equal(called(w.calls, 'mail.send')[0][1].to, 'brady');
    }),
    R('R17 helpers', 'GET', `/api/phone/orb/${ORB}/helpers`, undefined, r => { ok()(r); assert.deepEqual(r.json.items.map(i => i.id), [SAT]); }),
    R('R18 helper stop', 'POST', `/api/phone/orb/${ORB}/helpers/${SAT}/stop`, {}, r => { ok()(r); assert.deepEqual(called(w.calls, 'sats.stop'), [['sats.stop', ORB, SAT]]); }),
    R('R19 main space', 'POST', '/api/phone/main/space', { space: 'restomo', view: 'mine' }, r => { ok()(r); assert.deepEqual(r.json, { ok: true, space: 'restomo', view: 'mine' }); }),
    R('R20 start again', 'POST', `/api/phone/orb/${ENDED}/start`, {}, r => { ok()(r); assert.deepEqual(called(w.calls, 'restartTerm'), [['restartTerm', ENDED]]); }),
  ];
}

// The refusals every route has, each with the status it answers; a POST also refuses another type and a big body.
function refusalsOf(route, keys) {
  const post = route.method === 'POST';
  const plain = { method: route.method, at: route.at, body: route.body };
  return [
    ['through Funnel', 403, { ...plain, cookie: keys.kept, host: `${MADE_UP_DNS}:8443`, headers: { 'tailscale-funnel-request': '?1' } }],
    ['a wrong Host', 403, { ...plain, cookie: keys.kept, host: 'other.example:8443' }],
    ['no cookie', 401, { ...plain }],
    ['a removed device', 401, { ...plain, cookie: keys.removed }],
    ['another site\'s Origin', 403, { ...plain, cookie: keys.kept, headers: { origin: 'https://other.example' } }],
    ['Sec-Fetch-Site cross-site', 403, { ...plain, cookie: keys.kept, headers: { 'sec-fetch-site': 'cross-site' } }],
    ...(post ? [['a POST that is not JSON', 415, { ...plain, cookie: keys.kept, type: 'text/plain' }],
      ['a body over 16 KB', 413, { ...plain, cookie: keys.kept, body: { key: 'x'.repeat(BIG) } }]] : []),
  ];
}

test('the phone part gives the listener the remote\'s route modules, and the listener lists every remote route', async t => {
  const w = computer(t);
  const clock = { t: T0 };
  const { server } = await listener(t, w.ctx, clock);
  assert.equal(REMOTE_MODULES.length, 2);
  const listed = server.routes().map(r => `${r.method} ${r.path}`);
  for (const at of ['GET /api/phone/settings', 'POST /api/phone/orbs', 'POST /api/phone/main/space', 'GET /api/phone/orb/<id>/helpers', 'POST /api/phone/orb/<id>/helpers/<sat>/stop']) {
    assert.ok(listed.includes(at), at);
  }
});

test('R1 to R20 through the real listener: every refusal before anything is done, then each happy path', async t => {
  const w = computer(t);
  const clock = { t: T0 };
  const { port } = await listener(t, w.ctx, clock);
  const kept = await pairDevice(w.ctx, port, clock);
  clock.t += 1000;
  const gone = await pairDevice(w.ctx, port, clock);
  const data = readPhone(phoneFile(w.ctx));
  writePhone(phoneFile(w.ctx), { ...data, devices: data.devices.filter(d => d.id !== gone.id) });
  assert.deepEqual(readPhone(phoneFile(w.ctx)).devices.map(d => d.name), ['iPhone'], 'named from the User-Agent, never from the body');
  const keys = { kept: kept.cookie, removed: gone.cookie };
  for (const route of routesOf(w)) {
    const before = JSON.stringify(w.calls);
    for (const [what, status, asked] of refusalsOf(route, keys)) {
      clock.t += MINUTE + 1;   // a fresh minute for each, so six bad keys a minute never turn a 401 into 429
      const r = await request(port, asked);
      assert.equal(r.status, status, `${route.name}, ${what}: ${r.text}`);
      assert.equal(typeof (r.json && r.json.error), 'string', `${route.name}, ${what} says why`);
    }
    assert.equal(JSON.stringify(w.calls), before, `${route.name}: a refused request did nothing on the computer`);
    const r = await request(port, { method: route.method, at: route.at, body: route.body, cookie: keys.kept });
    route.check(r);
    assert.equal(r.headers['cache-control'], 'no-store', route.name);
    assert.equal(r.headers['x-content-type-options'], 'nosniff', route.name);
  }
});

test('a GET answers with its ETag and 304 when nothing changed', async t => {
  const w = computer(t);
  const clock = { t: T0 };
  const { port } = await listener(t, w.ctx, clock);
  const { cookie } = await pairDevice(w.ctx, port, clock);
  for (const at of ['/api/phone/settings?group=preferences', `/api/phone/orb/${ORB}/helpers`]) {
    const first = await request(port, { at, cookie });
    assert.match(first.headers.etag, /^"[0-9a-f]{16}"$/, at);
    const again = await request(port, { at, cookie, headers: { 'if-none-match': first.headers.etag } });
    assert.deepEqual([again.status, again.text], [304, ''], at);
  }
});

test('writes are limited per device across both route modules: 60 a minute in all, then 429 on either', async t => {
  const w = computer(t);
  const clock = { t: T0 };
  const { port } = await listener(t, w.ctx, clock);
  const { cookie } = await pairDevice(w.ctx, port, clock);
  for (let i = 0; i < 60; i += 1) {
    const r = await request(port, { method: 'POST', at: '/api/phone/main/space', body: { space: 'restomo' }, cookie });
    assert.equal(r.status, 200, `write ${i + 1}: ${r.text}`);
  }
  assert.equal((await request(port, { method: 'POST', at: `/api/phone/orb/${ORB}/helpers/${SAT}/stop`, body: {}, cookie })).status, 429, 'a helper Stop is the 61st write');
  assert.equal((await request(port, { method: 'POST', at: '/api/phone/main/space', body: { space: 'restomo' }, cookie })).status, 429);
  assert.deepEqual(called(w.calls, 'sats.stop'), []);
  clock.t += MINUTE + 1;
  assert.equal((await request(port, { method: 'POST', at: `/api/phone/orb/${ORB}/helpers/${SAT}/stop`, body: {}, cookie })).status, 200, 'a new minute');
});

test('a change saved on the computer reaches every open stream as the settings event, with only the time', async t => {
  const w = computer(t);
  const clock = { t: T0 };
  const { port } = await listener(t, w.ctx, clock);
  const { cookie } = await pairDevice(w.ctx, port, clock);
  await request(port, { at: '/api/phone/settings', cookie });   // the routes follow the bus from their first request
  const heard = listenEvents(port, cookie, text => /event: settings\ndata: .*\n\n/.test(text));
  setTimeout(() => w.ctx.bus.emit('config', {}), 200);
  const { text } = await heard;
  assert.match(text, /event: settings\ndata: \{"at":\d+\}\n\n/);
});
