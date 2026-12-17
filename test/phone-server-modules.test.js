'use strict';
// The phone listener's route modules (RM0): lib/phone-server.js takes a list of route modules, the orb routes
// (lib/phone-orbs.js) first. A module's routes are matched after the listener's own, always let in by a paired phone's
// cookie whatever the module says, and get every shared check (Funnel, Host, Origin on a POST, the 16 KB body cap)
// before its handler runs. A module is made once with the listener's deps and closed when the listener closes. The
// listener's broadcast(event, data) reaches every open event stream, and none once it is closed. A real listener on
// port 0 with a made-up shell context; nothing is paired but the made-up phone each test pairs.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { ROUTES } = require('../lib/phone-server');
const { phoneCtx, startServer, pairPhone, ask, MADE_UP_DNS } = require('./fixtures/phone/stand-ins');

const BODY_MAX = 16 * 1024;
const DEPS = ['ctx', 'file', 'send', 'security', 'origins', 'stateFor', 'broadcast', 'reportOnce', 'now'];

// A module with a GET and a POST, which says its routes need no cookie (the listener lets them in by cookie anyway).
function stubModule() {
  const seen = { deps: null, closed: 0, calls: [] };
  const mod = {
    ROUTES: [{ method: 'GET', path: '/api/phone/stub' }, { method: 'POST', path: '/api/phone/stub' }, { method: 'GET', path: '/api/phone/stub/none' }],
    match(method, pathname) {
      if (pathname === '/api/phone/stub') return { name: method === 'GET' ? 'look' : 'write', by: 'none', extra: 7 };
      if (pathname === '/api/phone/stub/none') return { name: 'missing', by: 'cookie' };
      if (pathname === '/api/phone/state') return { name: 'look', by: 'cookie' };   // never wins over the listener's own
      if (pathname === '/api/phone/stub/throws') throw new Error('made-up fault');
      return null;
    },
    create(deps) {
      seen.deps = deps;
      return {
        handlers: {
          look: a => { seen.calls.push(['look', a.device.id, a.route.extra, a.query.get('q')]); deps.send(a.res, 200, { ok: true, device: a.device.name }); },
          write: a => { seen.calls.push(['write', a.body]); deps.send(a.res, 200, { got: a.body }); },
        },
        close() { seen.closed += 1; },
      };
    },
  };
  return { mod, seen };
}

async function setUp(t, more = {}) {
  const ctx = phoneCtx(t);
  const stub = stubModule();
  const { server, port } = await startServer(t, ctx, { modules: [stub.mod], ...more });
  const { cookie } = await pairPhone(ctx, port);
  return { ctx, server, port, cookie, ...stub };
}

test('a module\'s routes are listed by the listener, matched, and answered with the device and the query', async t => {
  const { server, port, cookie, seen } = await setUp(t);
  const listed = server.routes().map(r => `${r.method} ${r.path}`);
  assert.ok(listed.includes('GET /api/phone/stub') && listed.includes('POST /api/phone/stub'), JSON.stringify(listed));
  assert.ok(listed.includes('GET /api/phone/orb/<id>/feed'), 'the orb routes are still listed');
  assert.ok(!ROUTES.some(r => r.path === '/api/phone/stub'), 'the listener\'s own list holds only its own routes and the orb routes');
  const r = await ask(port, { path: '/api/phone/stub?q=one', cookie });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, { ok: true, device: 'iPhone' });
  assert.equal(seen.calls[0][0], 'look');
  assert.equal(seen.calls[0][2], 7, 'the route the module matched reaches its handler');
  assert.equal(seen.calls[0][3], 'one');
  const w = await ask(port, { method: 'POST', path: '/api/phone/stub', cookie, body: { a: 1 }, origin: `http://127.0.0.1:${port}` });
  assert.deepEqual([w.status, w.json], [200, { got: { a: 1 } }]);
});

test('a module gets the listener\'s deps, as the contract names them', async t => {
  const { ctx, seen, port } = await setUp(t);
  assert.deepEqual(DEPS.filter(k => !(k in seen.deps)), []);
  assert.equal(seen.deps.ctx, ctx);
  for (const k of ['send', 'origins', 'stateFor', 'broadcast', 'reportOnce', 'now']) assert.equal(typeof seen.deps[k], 'function', k);
  assert.deepEqual(seen.deps.origins(), [`http://127.0.0.1:${port}`, `https://${MADE_UP_DNS}:8443`]);
  assert.equal(seen.deps.security['x-content-type-options'], 'nosniff');
  assert.equal(seen.deps.stateFor('restomo').v, 1);
  assert.ok(Number.isFinite(seen.deps.now()));
});

test('a module\'s route gets every shared check: Funnel, Host, the cookie whatever it says, Origin on a POST and the body cap', async t => {
  const { port, cookie, seen } = await setUp(t);
  assert.equal((await ask(port, { path: '/api/phone/stub', cookie, headers: { 'tailscale-funnel-request': '?1' } })).status, 403, 'Funnel');
  assert.equal((await ask(port, { path: '/api/phone/stub', cookie, host: 'evil.example.com' })).status, 403, 'a foreign Host');
  assert.equal((await ask(port, { path: '/api/phone/stub' })).status, 401, 'no cookie, though the module said none was needed');
  assert.equal((await ask(port, { path: '/api/phone/stub', cookie: 'aidinal_phone=made-up' })).status, 401, 'a cookie no phone has');
  assert.equal((await ask(port, { method: 'POST', path: '/api/phone/stub', cookie, body: {}, origin: 'https://evil.example.com' })).status, 403, 'a foreign Origin');
  const big = await ask(port, { method: 'POST', path: '/api/phone/stub', cookie, raw: JSON.stringify({ t: 'x'.repeat(BODY_MAX) }) });
  assert.equal(big.status, 413, big.text);
  assert.deepEqual(seen.calls, [], 'no handler ran for a refused request');
});

test('the listener\'s own routes win over a module, a route with no handler is not there, and a module that throws is not there', async t => {
  const { port, cookie, seen, ctx } = await setUp(t);
  const state = await ask(port, { path: '/api/phone/state', cookie });
  assert.equal(state.status, 200);
  assert.equal(state.json.v, 1, 'the state, not the module\'s look');
  assert.equal((await ask(port, { path: '/api/phone/stub/none', cookie })).status, 404);
  assert.equal((await ask(port, { path: '/api/phone/stub/throws', cookie })).status, 404);
  assert.deepEqual(seen.calls, []);
  assert.ok(ctx, 'the context stays the made-up one');
});

test('the orb routes still answer through the list', async t => {
  const { port, cookie } = await setUp(t);
  const main = await ask(port, { path: '/api/phone/orb/main/feed', cookie });
  assert.deepEqual([main.status, main.json], [503, { error: 'The main orb is not running.' }]);
  const gone = await ask(port, { path: '/api/phone/orb/pc1_x/feed', cookie });
  assert.deepEqual([gone.status, gone.json], [404, { error: 'That orb is not open any more.' }]);
  const site = await ask(port, { path: '/api/phone/orb/main/feed', cookie, headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(site.status, 403);
});

test('a module is made once and closed once when the listener closes', async t => {
  const { server, seen } = await setUp(t);
  assert.equal(seen.closed, 0);
  await server.close();
  assert.equal(seen.closed, 1);
});

test('a module that is not one is refused when the listener is made', t => {
  const ctx = phoneCtx(t);
  const file = require('node:path').join(ctx.dataDir, 'phone.json');
  const { createPhoneServer } = require('../lib/phone-server');
  for (const bad of [null, {}, { ROUTES: [], match: () => null }, { ROUTES: 'x', match: () => null, create: () => ({ handlers: {}, close() {} }) }]) {
    assert.throws(() => createPhoneServer({ ctx, file, modules: [bad] }), /route module/, JSON.stringify(bad));
  }
  assert.throws(() => createPhoneServer({ ctx, file, modules: [{ ROUTES: [], match: () => null, create: () => null }] }), /route module/);
  assert.throws(() => createPhoneServer({ ctx, file, modules: 'nope' }), /route modules/);
});

// An event stream held open until the test ends it, with everything it said so far.
function openStream(port, cookie) {
  return new Promise((resolve, reject) => {
    const s = { text: '', req: null };
    s.req = http.request({ host: '127.0.0.1', port, path: '/api/phone/events', headers: { host: `127.0.0.1:${port}`, cookie }, setHost: false }, res => {
      res.setEncoding('utf8');
      res.on('data', c => { s.text += c; });
      resolve(s);
    });
    s.req.on('error', e => { if (!s.text) reject(e); });
    s.req.end();
  });
}

const settle = () => new Promise(r => setTimeout(r, 150));

test('broadcast reaches each open event stream, never with a name that could break the stream, and none after close', async t => {
  const { server, port, cookie, seen } = await setUp(t);
  const a = await openStream(port, cookie);
  const b = await openStream(port, cookie);
  t.after(() => { a.req.destroy(); b.req.destroy(); });
  await settle();
  assert.equal(seen.deps.broadcast('settings', { at: 5 }), 2);
  await settle();
  for (const s of [a, b]) assert.match(s.text, /event: settings\ndata: \{"at":5\}\n\n/);
  assert.equal(seen.deps.broadcast('bad\nevent: change', { at: 6 }), 0, 'a name with a line break is refused');
  assert.equal(seen.deps.broadcast('', {}), 0);
  await settle();
  for (const s of [a, b]) assert.doesNotMatch(s.text, /"at":6/);
  await server.close();
  assert.equal(seen.deps.broadcast('settings', { at: 7 }), 0, 'no stream is open after close');
  await settle();
  for (const s of [a, b]) assert.doesNotMatch(s.text, /"at":7/);
});
