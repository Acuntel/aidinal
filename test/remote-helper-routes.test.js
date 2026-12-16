'use strict';
// An orb's helpers on the remote (lib/remote-helper-routes.js, briefs/RM.md R17 and R18, plus a helper's newest output),
// a route module for the phone listener, with made-up requests and answers and a made-up ctx.sats. The listener has
// already let the request in (Funnel, Host, a POST's Origin, a paired device's cookie); this module refuses another
// site's request, a POST that is not JSON and a device past its reads or writes a minute, checks every id by its shape
// before it looks anything up, reaches only this computer's own open orbs, and keeps keys and paths off the device.
const test = require('node:test');
const assert = require('node:assert/strict');
const routes = require('../lib/remote-helper-routes.js');

const ORIGIN = 'http://127.0.0.1:4321';
const SECURITY = Object.freeze({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
// A key-shaped word and a made-up person's full path, made here at run time, so the repo never holds either.
const KEY = ['s', 'k', '-ant-'].join('') + 'Ab3x'.repeat(9);
const HOME_FILE = ['C:', 'Users', 'pat', 'work', 'restomo', 'src', 'tax.ts'].join('\\');

function fakeRes() {
  return {
    status: 0, headers: {}, body: '', ended: false,
    writeHead(status, headers) { this.status = status; this.headers = { ...headers }; return this; },
    end(body) { this.body = body === undefined ? '' : String(body); this.ended = true; },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
}

// The listener's own JSON answer (lib/phone-server.js sendJson), made up.
function send(res, status, value, extra = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body), ...SECURITY, ...extra });
  res.end(body);
}

function item(over = {}) {
  return { id: 'toolu_bg1', kind: 'shell', kindWord: 'shell', parent: '', state: 'running', running: true, minutes: 3, model: '', label: 'A shell is running. Run the build.',
    doing: 'Run the build.', step: '', terminal: 'live', stop: { how: 'ask-orb', say: 'Stop asks the orb to end this background task and leave the rest running.', offer: [] }, ...over };
}

// A made-up ctx: two open orbs of this computer, and ctx.sats that records every call.
function rig(over = {}) {
  const calls = [];
  const recs = [{ key: 'fable#1', orbId: 'o1' }, { key: 'opus#1', orbId: 'o2' }];
  const sats = {
    list: rec => { calls.push(['list', rec.orbId]); return over.list ? over.list(rec) : { items: [item()] }; },
    stop: (rec, id) => { calls.push(['stop', rec.orbId, id]); return over.stop ? over.stop(rec, id) : { ok: true, how: 'ask-orb', did: 'queued', said: 'The orb was asked to stop it.' }; },
    stopOrb: async (rec, confirm) => { calls.push(['stopOrb', rec.orbId, confirm]); return confirm === true ? { ok: true, stopped: true, said: 'The orb stopped.', offer: [{ kind: 'resume' }] } : { ok: false, ask: 'Stop the whole orb?' }; },
    resume: rec => { calls.push(['resume', rec.orbId]); return { ok: true }; },
    transcript: (rec, id) => { calls.push(['transcript', rec.orbId, id]); return over.transcript ? over.transcript(rec, id) : { id, kind: 'live', live: true, cut: false, text: 'built in 4 s\n', say: '' }; },
  };
  const ctx = { orbs: new Map(recs.map(r => [r.key, r])), ...(over.noSats ? {} : { sats }) };
  let now = 1800000000000;
  const reported = [];
  const made = routes.create({ ctx, file: '', send, security: SECURITY, origins: () => [ORIGIN], stateFor: () => ({}), broadcast: () => 0,
    reportOnce: line => reported.push(line), now: () => now });
  async function call(method, path, o = {}) {
    const route = routes.match(method, path);
    assert.ok(route, `${method} ${path} is a route`);
    const res = fakeRes();
    const headers = { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...o.headers };
    await made.handlers[route.name]({ req: { method, url: path, headers }, res, query: new URLSearchParams(''), body: method === 'POST' ? (o.body === undefined ? {} : o.body) : null,
      device: o.device || { id: 'd1', name: 'iPhone' }, route });
    return res;
  }
  return { ctx, calls, made, call, reported, later: ms => { now += ms; } };
}

// ---------- the routes ----------

test('the module names its three routes and matches only them', () => {
  assert.deepEqual(routes.ROUTES, [
    { method: 'GET', path: '/api/phone/orb/<id>/helpers' },
    { method: 'POST', path: '/api/phone/orb/<id>/helpers/<sat>/stop' },
    { method: 'GET', path: '/api/phone/orb/<id>/helpers/<sat>/transcript' },
  ]);
  assert.deepEqual(routes.match('GET', '/api/phone/orb/o1/helpers'), { name: 'helpers', by: 'cookie', orb: 'o1', sat: '' });
  assert.deepEqual(routes.match('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop'), { name: 'helperStop', by: 'cookie', orb: 'o1', sat: 'toolu_bg1' });
  assert.deepEqual(routes.match('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript'), { name: 'helperTranscript', by: 'cookie', orb: 'o1', sat: 'toolu_bg1' });
  for (const [method, path] of [['POST', '/api/phone/orb/o1/helpers'], ['GET', '/api/phone/orb/o1/helpers/toolu_bg1/stop'], ['POST', '/api/phone/orb/o1/helpers/toolu_bg1/transcript'],
    ['GET', '/api/phone/orb/o1/feed'], ['GET', '/api/phone/orb/o1/helpers/'], ['GET', '/api/phone/orb//helpers'], ['GET', '/api/phone/orb/o1/helpers/a/b/stop'], ['DELETE', '/api/phone/orb/o1/helpers']]) {
    assert.equal(routes.match(method, path), null, `${method} ${path}`);
  }
  assert.equal(routes.match('GET', 42), null);
});

test('the list gives an open orb\'s helpers, each word judged as the phone\'s state judges it, with an ETag', async () => {
  const r = rig({ list: () => ({ items: [
    item({ doing: `Use ${KEY} for the build.`, label: `A shell is running. Edit ${HOME_FILE} now.` }),
    item({ id: 'wf1', kind: 'workflow', kindWord: 'workflow', terminal: 'none', step: 'Step 12 of 30', stop: { how: 'cannot', say: 'This workflow has already finished.', offer: [
      { kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: 'patpc0a1b_mb2k1x9z_4c1a' }, { kind: 'agent', id: '../x' }, { kind: 'resume', id: 'x' }] } }),
    item({ id: 'toolu_x', kind: 'nonsense', state: 'odd', terminal: 'weird', minutes: -4, stop: null }), 'not an item',
  ] }) });
  const res = await r.call('GET', '/api/phone/orb/o1/helpers');
  assert.equal(res.status, 200);
  assert.deepEqual(r.calls, [['list', 'o1']]);
  const body = res.json();
  assert.equal(body.v, 1);
  assert.equal(body.items.length, 3);
  assert.equal(body.items[0].doing, '', 'a key-shaped word takes its whole line off the device');
  assert.equal(body.items[0].label, 'A shell is running. Edit tax.ts now.', 'a path keeps only its last part');
  assert.deepEqual(body.items[1].stop.offer, [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb' }], 'only offers it knows, ids by their shape');
  assert.deepEqual([body.items[2].kind, body.items[2].state, body.items[2].terminal, body.items[2].minutes, body.items[2].stop.how], ['agent', 'done', 'none', 0, 'cannot']);
  assert.equal(body.more, 0);
  assert.doesNotMatch(res.body, new RegExp(KEY));
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.match(res.headers.etag, /^"[0-9a-f]{16}"$/);
  const again = await r.call('GET', '/api/phone/orb/o1/helpers', { headers: { 'if-none-match': res.headers.etag } });
  assert.deepEqual([again.status, again.body, again.headers.etag, again.headers['cache-control']], [304, '', res.headers.etag, 'no-store']);
});

test('a long list keeps the first 80 helpers and says how many more there are', async () => {
  const many = Array.from({ length: 95 }, (_, i) => item({ id: `toolu_${i}` }));
  const r = rig({ list: () => ({ items: many }) });
  const body = (await r.call('GET', '/api/phone/orb/o2/helpers')).json();
  assert.deepEqual([body.items.length, body.more, body.items[79].id], [80, 15, 'toolu_79']);
});

test('an orb that is not one of this computer\'s open orbs, the main orb, or one that closed answers 404 and acts on nothing', async () => {
  const r = rig({ list: () => ({ error: 'Its orb has closed, so there is nothing more to show.' }) });
  const theirs = await r.call('GET', '/api/phone/orb/leepc9f2e_mb2k1y0a_7d3e/helpers');
  assert.deepEqual([theirs.status, theirs.json()], [404, { error: 'That orb is not open on your computer.' }], 'a teammate\'s orb is never reachable');
  const main = await r.call('GET', '/api/phone/orb/main/helpers');
  assert.deepEqual([main.status, main.json()], [404, { error: 'The main orb\'s helpers show on the computer.' }]);
  const closed = await r.call('GET', '/api/phone/orb/o1/helpers');
  assert.deepEqual([closed.status, closed.json()], [404, { error: 'Its orb has closed, so there is nothing more to show.' }]);
  assert.deepEqual(r.calls, [['list', 'o1']]);
});

test('a request a browser marks as from another site, or another site\'s Origin, is refused before anything is looked up', async () => {
  const r = rig();
  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers', { headers: { 'sec-fetch-site': site } })).status, 403, `GET ${site}`);
    assert.equal((await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop', { headers: { 'sec-fetch-site': site } })).status, 403, `POST ${site}`);
    assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript', { headers: { 'sec-fetch-site': site } })).status, 403);
  }
  const foreign = await r.call('GET', '/api/phone/orb/o1/helpers', { headers: { origin: 'https://example.com' } });
  assert.deepEqual([foreign.status, foreign.json()], [403, { error: 'The phone page answers only to itself.' }]);
  assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers', { headers: { 'sec-fetch-site': 'same-origin', origin: ORIGIN } })).status, 200);
  assert.deepEqual(r.calls, [['list', 'o1']]);
});

test('a POST that is not JSON is refused with 415, and a stop\'s body takes only whole and confirm, each only true', async () => {
  const r = rig();
  for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
    const res = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop', { headers: { 'content-type': type } });
    assert.equal(res.status, 415, String(type));
  }
  assert.equal((await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop', { headers: { 'content-type': 'Application/JSON; charset=utf-8' } })).status, 200);
  for (const body of [{ whole: 'yes' }, { whole: false }, { confirm: true }, { whole: true, confirm: 1 }, { reason: 'x' }, [], 'stop', null]) {
    const res = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop', { body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof res.json().error, 'string');
  }
  assert.deepEqual(r.calls, [['stop', 'o1', 'toolu_bg1']]);
});

test('ids are checked by their shape before any lookup', async () => {
  const r = rig();
  for (const path of ['/api/phone/orb/o1/helpers/..%2Fx/transcript', '/api/phone/orb/o1/helpers/%E0%A4%A/transcript', '/api/phone/orb/o1/helpers/-x/transcript',
    `/api/phone/orb/o1/helpers/${'a'.repeat(129)}/transcript`, '/api/phone/orb/o1/helpers/a%20b/transcript']) {
    const res = await r.call('GET', path);
    assert.deepEqual([res.status, res.json()], [400, { error: 'That helper\'s name is not one Covort gives.' }], path);
  }
  for (const path of ['/api/phone/orb/o.1/helpers', '/api/phone/orb/%2E%2E/helpers', `/api/phone/orb/${'o'.repeat(81)}/helpers`]) {
    const res = await r.call('GET', path);
    assert.deepEqual([res.status, res.json()], [400, { error: 'That orb\'s name is not one Covort gives.' }], path);
  }
  assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers/toolu%3Aa.1/transcript')).status, 200, 'an id with a colon or a dot, sent encoded, is read back');
  assert.deepEqual(r.calls, [['transcript', 'o1', 'toolu:a.1']]);
});

test('Stop on one helper answers as the viewer\'s sat.stop does: 200 when it went, 409 with why and what else can be stopped', async () => {
  const r = rig({ stop: (rec, id) => (id === 'toolu_in'
    ? { ok: false, how: 'cannot', why: 'This shell is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.',
      offer: [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: 'o1x' }] }
    : id === 'toolu_gone' ? { error: 'That helper is no longer on the map.' } : { ok: true, how: 'interrupt', said: 'Stopping this shell also stops the orb\'s current turn.', extra: 'dropped' }) });
  const ok = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_fg1/stop');
  assert.deepEqual([ok.status, ok.json()], [200, { ok: true, how: 'interrupt', said: 'Stopping this shell also stops the orb\'s current turn.' }]);
  const no = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_in/stop');
  assert.equal(no.status, 409);
  assert.deepEqual(no.json().offer, [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb' }]);
  assert.equal(no.json().how, 'cannot');
  const gone = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_gone/stop');
  assert.deepEqual([gone.status, gone.json()], [404, { error: 'That helper is no longer on the map.' }]);
  assert.deepEqual(r.calls.map(c => c[0]), ['stop', 'stop', 'stop']);
});

test('the whole orb stops only with its confirm, answered as sat.stopOrb answers, with Resume offered after', async () => {
  const r = rig();
  const ask = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop', { body: { whole: true } });
  assert.deepEqual([ask.status, ask.json()], [409, { ok: false, ask: 'Stop the whole orb?' }]);
  const done = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop', { body: { whole: true, confirm: true } });
  assert.deepEqual([done.status, done.json()], [200, { ok: true, stopped: true, said: 'The orb stopped.', offer: [{ kind: 'resume' }] }]);
  assert.deepEqual(r.calls, [['stopOrb', 'o1', false], ['stopOrb', 'o1', true]]);
});

test('a helper\'s newest output is masked as the phone\'s terminal masks it, and a key still being written is masked too', async () => {
  const tail = 'Zq9' + 'Wm4Tn7'.repeat(3);
  const r = rig({ transcript: (rec, id) => (id === 'toolu_gone' ? { error: 'That helper is no longer on the map.' }
    : { id, kind: 'live', live: true, cut: true, text: `token: ${KEY}\nok 12 tests\n${KEY} done\nwriting ${tail}`, say: '', cmd: 'npm run x' }) });
  const res = await r.call('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript');
  assert.equal(res.status, 200);
  const body = res.json();
  assert.deepEqual([body.v, body.id, body.kind, body.live, body.cut, body.say], [1, 'toolu_bg1', 'live', true, true, '']);
  assert.doesNotMatch(res.body, new RegExp(KEY), 'no key reaches the device');
  assert.doesNotMatch(res.body, new RegExp(tail), 'a run of key characters at the end, maybe a key not all written yet, is masked');
  assert.match(body.text, /ok 12 tests\n/);
  assert.equal(body.cmd, undefined);
  assert.match(res.headers.etag, /^"[0-9a-f]{16}"$/);
  assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript', { headers: { 'if-none-match': res.headers.etag } })).status, 304);
  const gone = await r.call('GET', '/api/phone/orb/o1/helpers/toolu_gone/transcript');
  assert.deepEqual([gone.status, gone.json()], [404, { error: 'That helper is no longer on the map.' }]);
});

test('a helper\'s output past 48 KB keeps its newest part, from a whole line', async () => {
  const r = rig({ transcript: (rec, id) => ({ id, kind: 'output', live: false, cut: false, text: `${'old line\n'.repeat(8000)}the newest line\n`, say: '' }) });
  const body = (await r.call('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript')).json();
  assert.ok(Buffer.byteLength(body.text) <= 48 * 1024);
  assert.match(body.text, /^old line\n/);
  assert.match(body.text, /the newest line\n$/);
  assert.equal(body.cut, true);
});

test('each device makes at most 240 reads and 60 writes a minute, and another device is not held back by it', async () => {
  const r = rig();
  for (let i = 0; i < 240; i += 1) assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers')).status, 200, `read ${i + 1}`);
  const over = await r.call('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript');
  assert.deepEqual([over.status, over.json()], [429, { error: 'This device asked for too much in a minute, so wait a moment and try again.' }]);
  assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers', { device: { id: 'd2', name: 'iPad' } })).status, 200);
  for (let i = 0; i < 60; i += 1) assert.equal((await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop')).status, 200, `write ${i + 1}`);
  const tooMany = await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop');
  assert.deepEqual([tooMany.status, tooMany.json()], [429, { error: 'This device pressed too much in a minute, so wait a moment and try again.' }]);
  assert.equal(r.calls.filter(c => c[0] === 'stop').length, 60);
  r.later(61 * 1000);
  assert.equal((await r.call('POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop')).status, 200, 'a minute later it may again');
  assert.equal((await r.call('GET', '/api/phone/orb/o1/helpers')).status, 200);
});

test('no read changes anything, and a computer without the viewer part says the helpers cannot be reached', async () => {
  const r = rig();
  await r.call('GET', '/api/phone/orb/o1/helpers');
  await r.call('GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript');
  assert.deepEqual(r.calls.map(c => c[0]), ['list', 'transcript']);
  const none = rig({ noSats: true });
  for (const [method, path] of [['GET', '/api/phone/orb/o1/helpers'], ['POST', '/api/phone/orb/o1/helpers/toolu_bg1/stop'], ['GET', '/api/phone/orb/o1/helpers/toolu_bg1/transcript']]) {
    const res = await none.call(method, path);
    assert.deepEqual([res.status, res.json()], [503, { error: 'This orb\'s helpers cannot be reached just now.' }], path);
  }
});

test('a helper call that fails answers a plain sentence and tells the computer once, never the error', async () => {
  const r = rig({ list: () => { throw new Error(`broke at ${HOME_FILE} with ${KEY}`); } });
  const res = await r.call('GET', '/api/phone/orb/o1/helpers');
  assert.deepEqual([res.status, res.json()], [500, { error: 'Something went wrong in Covort. Try again.' }]);
  assert.deepEqual(r.reported, ['The phone could not reach an orb\'s helpers.']);
  assert.doesNotMatch(res.body, /Users|broke/);
});

test('create needs the listener\'s deps, and close leaves nothing behind', () => {
  assert.throws(() => routes.create({}), /need the shell/);
  assert.throws(() => routes.create(null), /need the shell/);
  const r = rig();
  assert.equal(r.made.close(), undefined);
  assert.deepEqual(Object.keys(r.made.handlers).sort(), ['helperStop', 'helperTranscript', 'helpers']);
});
