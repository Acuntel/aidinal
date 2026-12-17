'use strict';
// The checks every request passes (lib/auth.js) and the route table (lib/routes.js), alone and through the server:
// this computer's Host only, the page token in constant time on every /api route and part route, no other site's
// Origin, a body past its cap answering 413, every __TOKEN__ in a page replaced, and the generic /p, /web, /x and
// /vendor routes serving only what they should.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const auth = require('../lib/auth');
const routes = require('../lib/routes');
const { request, tempDir, startServer } = require('./fixtures/server/http');

const ROOT = path.join(__dirname, '..');
const ANSWER_WAIT_MS = 10000;
const FAILED = 'Something went wrong in Covort. Try again.';

// A request's answer, or a failure when none comes in time, so an answer that never comes fails a test, not hangs it.
function answered(pending, what) {
  let timer = null;
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`No answer came for ${what} within ${ANSWER_WAIT_MS} ms.`)), ANSWER_WAIT_MS); });
  return Promise.race([pending, late]).finally(() => clearTimeout(timer));
}

// ---------- lib/auth.js ----------

test('sameToken is true only for two equal, non-empty strings', () => {
  const token = 'f'.repeat(36);
  assert.equal(auth.sameToken(token, 'f'.repeat(36)), true);
  assert.equal(auth.sameToken(token, 'f'.repeat(35) + 'e'), false);
  assert.equal(auth.sameToken(token, 'f'.repeat(37)), false, 'a different length');
  assert.equal(auth.sameToken(token, ''), false);
  assert.equal(auth.sameToken('', ''), false);
  assert.equal(auth.sameToken(undefined, undefined), false);
  assert.equal(auth.sameToken(token, ['f'.repeat(36)]), false);
});

test('sameToken compares in constant time: fixed-length digests through timingSafeEqual, whatever the lengths', t => {
  const safe = t.mock.method(crypto, 'timingSafeEqual');
  auth.sameToken('a'.repeat(36), 'b' + 'a'.repeat(35));
  auth.sameToken('a'.repeat(36), 'a'.repeat(5));
  assert.equal(safe.mock.callCount(), 2, 'no early answer for a different length');
  for (const call of safe.mock.calls) assert.deepEqual(call.arguments.map(b => b.length), [32, 32]);
});

test('hostAllowed takes only the listed hosts, in any case', () => {
  const hosts = ['127.0.0.1:4317', 'localhost:4317'];
  assert.equal(auth.hostAllowed('127.0.0.1:4317', hosts), true);
  assert.equal(auth.hostAllowed('LOCALHOST:4317', hosts), true);
  for (const bad of ['127.0.0.1:4318', '127.0.0.1', 'example.com:4317', 'evil.localhost:4317', '', undefined, 7]) assert.equal(auth.hostAllowed(bad, hosts), false, String(bad));
  assert.equal(auth.hostAllowed('127.0.0.1:4317', 'nope'), false);
});

test('originAllowed takes no Origin or the app\'s own, never another site or null', () => {
  const origins = ['http://127.0.0.1:4317', 'http://localhost:4317'];
  assert.equal(auth.originAllowed(undefined, origins), true);
  assert.equal(auth.originAllowed('', origins), true);
  assert.equal(auth.originAllowed('http://127.0.0.1:4317', origins), true);
  for (const bad of ['https://example.com', 'null', 'http://127.0.0.1:9999', 'http://127.0.0.1:4317.example.com', 5]) assert.equal(auth.originAllowed(bad, origins), false, String(bad));
  assert.equal(auth.originAllowed('http://127.0.0.1:4317', null), false);
});

// A request stand-in: chunks arrive when the test plays them.
function fakeReq(headers = {}) {
  const req = new EventEmitter();
  return Object.assign(req, { headers, complete: false, destroyed: false, destroy() { req.destroyed = true; } });
}

test('readBody gives the JSON, {} for nothing, and always settles', async () => {
  const play = async (chunks, headers) => {
    const req = fakeReq(headers);
    const p = auth.readBody(req, 64);
    chunks.forEach(c => req.emit('data', Buffer.from(c)));
    req.complete = true;
    req.emit('end');
    req.emit('close');
    return p;
  };
  assert.deepEqual(await play(['{"a":', '1}']), { a: 1 });
  assert.deepEqual(await play(['﻿{"a":2}']), { a: 2 }, 'a byte order mark is not part of the JSON');
  assert.deepEqual(await play([]), {});
  assert.deepEqual(await play(['  ']), {});
  await assert.rejects(play(['{"a":']), e => e.status === 400 && e.expose === true && /not valid JSON/.test(e.message));
  await assert.rejects(play(['x'.repeat(65)]), e => e.status === 413 && e.expose === true && /larger than 1 KB/.test(e.message));
  await assert.rejects(play(['{}'], { 'content-length': '65' }), e => e.status === 413, 'a declared length past the cap');
  const cut = fakeReq();
  const p = auth.readBody(cut, 64);
  cut.emit('data', Buffer.from('{"a"'));
  cut.emit('close');
  await assert.rejects(p, e => e.status === 400 && /ended before/.test(e.message));
  const flood = fakeReq();
  const q = auth.readBody(flood, 10);
  for (let i = 0; i < 20; i++) flood.emit('data', Buffer.alloc(10));
  await assert.rejects(q, e => e.status === 413);
  assert.equal(flood.destroyed, true, 'a body far past the cap is cut off');
});

test('rateLimiter allows max uses in each window, per key', () => {
  let now = 0;
  const limit = auth.rateLimiter({ max: 2, windowMs: 1000, now: () => now });
  assert.deepEqual([limit.take('a'), limit.take('a'), limit.take('a'), limit.take('b')], [true, true, false, true]);
  now = 999;
  assert.equal(limit.take('a'), false);
  now = 1000;
  assert.equal(limit.take('a'), true, 'a new window');
  limit.reset();
  assert.equal(limit.take('b'), true);
  const few = auth.rateLimiter({ max: 1, maxKeys: 2, now: () => 0 });
  assert.deepEqual([few.take('x'), few.take('y'), few.take('z'), few.take('x')], [true, true, true, true], 'a full table starts again rather than growing');
  const plain = auth.rateLimiter({ max: -1, windowMs: 'soon' });
  assert.equal(plain.take(), true, 'bad options fall back to the defaults');
});

test('rateLimiter can weigh a use, as a budget of bytes; a bad weight counts as one', () => {
  const bytes = auth.rateLimiter({ max: 10, windowMs: 1000, now: () => 0 });
  assert.deepEqual([bytes.take('a', 6), bytes.take('a', 5), bytes.take('a', 4), bytes.take('a', 1)], [true, false, true, false], 'six, then five is too many, four fills it');
  const odd = auth.rateLimiter({ max: 2, now: () => 0 });
  assert.deepEqual([odd.take('a', 0), odd.take('a', -3), odd.take('a', 1.5)], [true, true, false], 'each of those counts as one');
});

// ---------- lib/routes.js ----------

function tempRoot(t) {
  const root = tempDir(t, 'aidinal-p10-routes-');
  fs.mkdirSync(path.join(root, 'lib'));
  fs.mkdirSync(path.join(root, 'web'));
  fs.writeFileSync(path.join(root, 'lib', 'safe-one.js'), '// page-safe\n(function () {})();\n');
  fs.writeFileSync(path.join(root, 'lib', 'crlf.js'), '// page-safe\r\n1;\r\n');
  fs.writeFileSync(path.join(root, 'lib', 'node-only.js'), "'use strict';\nrequire('fs');\n");
  fs.writeFileSync(path.join(root, 'lib', 'late.js'), "'use strict';\n// page-safe\n");
  fs.writeFileSync(path.join(root, 'web', 'plain-view.js'), 'window.x = 1;\n');
  fs.writeFileSync(path.join(root, 'vendor.js'), 'v();\n');
  fs.writeFileSync(path.join(root, 'page.html'), '<p>__TOKEN__</p>');
  return root;
}

test('/x serves a lib module only when its first line is // page-safe', t => {
  const root = tempRoot(t);
  const table = routes.createRoutes({ root });
  assert.deepEqual(table.match('GET', '/x/safe-one.js'), { kind: 'file', file: path.join(root, 'lib', 'safe-one.js'), type: 'text/javascript; charset=utf-8' });
  assert.equal(table.match('GET', '/x/crlf.js').kind, 'file', 'read the same on a CRLF checkout');
  for (const p of ['/x/node-only.js', '/x/late.js', '/x/missing.js', '/x/safe-one', '/x/Safe-One.js', '/x/../server.js', '/x/sub/safe-one.js', '/x/.js']) {
    assert.equal(table.match('GET', p), null, p);
  }
  assert.equal(table.match('POST', '/x/safe-one.js'), null, 'files answer GET only');
  assert.equal(routes.isPageSafe(path.join(root, 'nope.js')), false);
});

test('the real page-safe modules are served at /x and the rest of lib/ is not', () => {
  const table = routes.createRoutes({ root: ROOT });
  for (const name of ['water', 'water-loop', 'copy', 'voice-level', 'voice-meter']) assert.equal(table.match('GET', `/x/${name}.js`).kind, 'file', name);
  for (const name of ['config', 'paths', 'word-feed', 'auth', 'routes', 'transcribe']) assert.equal(table.match('GET', `/x/${name}.js`), null, name);
});

test('/web serves lowercase-dash names from the web folder; /p serves pages parts added', t => {
  const root = tempRoot(t);
  const pages = { file: name => (name === 'settings' ? path.join(root, 'page.html') : '') };
  const table = routes.createRoutes({ root, pages });
  assert.equal(table.match('GET', '/web/plain-view.js').file, path.join(root, 'web', 'plain-view.js'));
  for (const p of ['/web/missing.js', '/web/Plain.js', '/web/plain-view', '/web/../vendor.js', '/web/x/plain-view.js']) assert.equal(table.match('GET', p), null, p);
  assert.deepEqual(table.match('GET', '/p/settings'), { kind: 'page', file: path.join(root, 'page.html') });
  assert.equal(table.match('GET', '/p/other'), null);
  assert.equal(table.match('GET', '/p/Settings'), null);
  assert.equal(routes.createRoutes({ root }).match('GET', '/p/settings'), null, 'no pages table, no pages');
});

test('/vendor serves only names the server or a part allowed', t => {
  const root = tempRoot(t);
  const file = path.join(root, 'vendor.js');
  const http = { vendorFile: name => (name === '@xterm/addon-web-links' ? file : ''), route: () => null };
  const table = routes.createRoutes({ root, http });
  table.vendor('own-lib', file);
  assert.equal(table.match('GET', '/vendor/own-lib').file, file);
  assert.equal(table.match('GET', '/vendor/@xterm/addon-web-links').type, 'text/javascript; charset=utf-8');
  for (const p of ['/vendor/other', '/vendor/../vendor.js', '/vendor/%2e%2e', '/vendor/']) assert.equal(table.match('GET', p), null, p);
  table.vendor('gone', path.join(root, 'missing.js'));
  assert.equal(table.match('GET', '/vendor/gone'), null, 'a registered file that is not there');
  assert.throws(() => table.vendor('Bad Name', file), /package name/);
  assert.throws(() => table.vendor('ok', 'relative.js'), /full path/);
});

test('own routes, pages and files, then part routes; an exact route wins, then the longest', t => {
  const root = tempRoot(t);
  const partRoute = () => 'part';
  const http = { route: (m, p) => (m === 'POST' && p.startsWith('/api/part/') ? partRoute : null), vendorFile: () => '' };
  const table = routes.createRoutes({ root, http });
  const wide = () => 'wide', longer = () => 'longer', exact = () => 'exact', render = () => 'page';
  table.add('GET', '/api/thing/*', wide);
  table.add('GET', '/api/thing/deep/*', longer);
  table.add('GET', '/api/thing/one', exact);
  table.add('POST', '/api/voice/words', exact, { auth: 'voice' });
  table.pages({ '/': path.join(root, 'page.html'), '/hub': render });
  table.file('/icon.svg', path.join(root, 'vendor.js'));
  assert.equal(table.match('GET', '/api/thing/one').handler, exact);
  assert.equal(table.match('GET', '/api/thing/two').handler, wide);
  assert.equal(table.match('GET', '/api/thing/deep/x').handler, longer);
  assert.equal(table.match('POST', '/api/voice/words').auth, 'voice');
  assert.equal(table.match('GET', '/api/thing/one').auth, 'page');
  assert.deepEqual(table.match('GET', '/'), { kind: 'page', file: path.join(root, 'page.html') });
  assert.equal(table.match('GET', '/hub').render, render);
  assert.equal(table.match('GET', '/icon.svg').type, 'text/javascript; charset=utf-8');
  assert.equal(routes.typeOf('blob.bin'), 'application/octet-stream');
  assert.deepEqual(table.match('POST', '/api/part/go'), { kind: 'route', handler: partRoute, auth: 'page', part: true });
  assert.equal(table.match('GET', '/api/part/go'), null);
  assert.equal(table.match('GET', 'no-slash'), null);
  assert.throws(() => table.add('GET', '/api/thing/one', exact), /already taken/);
  assert.throws(() => table.add('PATCH', '/x', exact), /must be one of/);
  assert.throws(() => table.add('GET', '/a/../b', exact), /plain path/);
  assert.throws(() => table.add('GET', '/ok', 'not a function'), /function to answer/);
  assert.throws(() => table.add('GET', '/ok2', exact, { auth: 'nobody' }), /page token or the voice token/);
  assert.throws(() => table.pages({ '/x': 'relative.html' }), /\.html file or a function/);
  assert.throws(() => table.file('/y', 'relative'), /full path/);
  assert.throws(() => routes.createRoutes({ root: 'relative' }), /full path/);
  assert.equal(routes.typeOf('a.CSS'), 'text/css; charset=utf-8');
});

// ---------- through the server ----------

test('the server answers only this computer\'s Host, and never another site\'s Origin', async t => {
  const { s } = await startServer(t);
  const asked = (host, origin) => request(s.port, { route: '/api/state', headers: { host, 'x-aidinal': s.token, ...(origin ? { origin } : {}) } });
  assert.equal((await asked(`127.0.0.1:${s.port}`)).status, 200);
  assert.equal((await asked(`localhost:${s.port}`)).status, 200);
  for (const host of [`127.0.0.1:${s.port + 1}`, `example.com:${s.port}`, '127.0.0.1', `evil.example.com:${s.port}`]) {
    assert.equal((await asked(host)).status, 403, host);
  }
  assert.equal((await request(s.port, { route: '/', headers: { host: `example.com:${s.port}` } })).status, 403, 'pages too');
  assert.equal((await asked(`127.0.0.1:${s.port}`, `http://127.0.0.1:${s.port}`)).status, 200);
  for (const origin of ['https://example.com', 'null', `http://localhost:${s.port + 1}`]) assert.equal((await asked(`127.0.0.1:${s.port}`, origin)).status, 403, origin);
});

test('every /api route and every part route needs the page token, by header or ?t=', async t => {
  const seen = [];
  const { s, ctx, get, post } = await startServer(t);
  ctx.http.add('POST', '/api/part/*', (req, res, { body, url }) => { seen.push([url.pathname, body]); return { ok: true }; });
  ctx.http.add('GET', '/part-data', () => ({ rows: 2 }));
  ctx.http.add('GET', '/part-error', () => ({ error: 'That did not work.' }));
  assert.equal((await get('/api/state', {})).status, 403);
  assert.equal((await get('/api/state', { 'x-aidinal': 'x'.repeat(36) })).status, 403);
  assert.equal((await get(`/api/state?t=${s.token}`, {})).status, 200);
  assert.equal((await get('/api/no-such-route', {})).status, 403, 'an unknown /api route without the token learns nothing');
  assert.equal((await get('/api/no-such-route')).status, 404);
  assert.equal((await post('/api/part/go', { n: 1 }, {})).status, 403);
  const ran = await post('/api/part/go', { n: 1 });
  assert.deepEqual([ran.status, ran.json, seen], [200, { ok: true }, [['/api/part/go', { n: 1 }]]]);
  assert.equal((await get('/part-data', {})).status, 403, 'a part route outside /api is guarded too');
  assert.deepEqual((await get('/part-data')).json, { rows: 2 });
  assert.equal((await get('/part-error')).status, 400);
});

test('a body past its cap answers 413 and the server keeps answering', async t => {
  const { s, ctx, post } = await startServer(t);
  let ran = 0;
  ctx.http.add('POST', '/api/part/big', () => { ran += 1; return { ok: true }; });
  const big = await post('/api/part/big', 'x'.repeat(2 * 1024 * 1024 + 10));
  assert.equal(big.status, 413);
  assert.match(big.json.error, /larger than 2048 KB/);
  assert.equal(ran, 0);
  const broken = await post('/api/part/big', '{"half":');
  assert.equal(broken.status, 400);
  assert.equal((await request(s.port, { route: '/api/state', headers: { 'x-aidinal': s.token } })).status, 200);
});

test('a part route whose answer JSON cannot hold answers 500 with a sentence and one problem line', async t => {
  const { ctx, get } = await startServer(t);
  const circular = { rows: 2 };
  circular.self = circular;
  ctx.http.add('GET', '/api/part/circular', () => circular);
  ctx.http.add('GET', '/api/part/size', () => ({ bytes: 10n }));
  for (const route of ['/api/part/circular', '/api/part/size']) {
    const r = await answered(get(route), route);
    assert.deepEqual([r.status, r.json], [500, { error: FAILED }], route);
  }
  assert.equal(ctx.problems.length, 2, ctx.problems.join('\n'));
  ctx.problems.forEach(line => assert.match(line, /^A request to the server failed \([^\r\n]+\)\.$/));
  assert.match(ctx.problems[0], /circular/i);
  assert.match(ctx.problems[1], /BigInt/);
  assert.equal((await answered(get('/api/state'), '/api/state')).status, 200, 'and the server keeps answering');
});

test('every __TOKEN__ in a page is replaced, in the app\'s pages and in pages parts add', async t => {
  const page = path.join(tempDir(t), 'demo.html');
  fs.writeFileSync(page, '<script>const a = "__TOKEN__", b = "__TOKEN__";</script>');
  const hubPage = '<p>__TOKEN__ __TOKEN__</p>';
  const { s, ctx } = await startServer(t, { ctx: { hub: { page: () => hubPage, act: () => ({}) } } });
  ctx.pages.add('demo', page);
  for (const route of ['/', '/orb', '/hub', '/p/demo']) {
    const r = await request(s.port, { route });
    assert.equal(r.status, 200, route);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.doesNotMatch(r.text, /__TOKEN__/, route);
    assert.ok(r.text.includes(s.token), route);
  }
  assert.equal((await request(s.port, { route: '/p/demo' })).text, `<script>const a = "${s.token}", b = "${s.token}";</script>`);
  ctx.pages.add('gone', path.join(path.dirname(page), 'gone.html'));
  assert.equal((await request(s.port, { route: '/p/gone' })).status, 404, 'a page whose file is not there');
  assert.deepEqual(ctx.problems, [], 'and that is not a problem of the server');
});

test('the generic routes answer through the server: /x, /vendor, /web and the terminal files', async t => {
  const vendorFile = path.join(tempDir(t), 'links.js');
  fs.writeFileSync(vendorFile, 'links();');
  const { s, ctx } = await startServer(t);
  ctx.http.vendor('@xterm/addon-web-links', vendorFile);
  const got = route => request(s.port, { route });
  for (const name of ['water', 'water-loop']) {
    const r = await got(`/x/${name}.js`);
    assert.equal(r.status, 200, name);
    assert.equal(r.text, fs.readFileSync(path.join(ROOT, 'lib', `${name}.js`), 'utf8'));
    assert.equal(r.headers['content-type'], 'text/javascript; charset=utf-8');
  }
  assert.equal((await got('/x/config.js')).status, 404);
  assert.equal((await got('/x/..%2fserver.js')).status, 404);
  assert.equal((await got('/vendor/@xterm/addon-web-links')).text, 'links();');
  assert.equal((await got('/vendor/left-pad')).status, 404);
  assert.equal((await got('/web/no-such-page.js')).status, 404, 'a /web name with no file behind it');
  for (const [route, type] of [['/x/xterm.js', 'text/javascript'], ['/x/xterm.css', 'text/css'], ['/x/fit.js', 'text/javascript'], ['/vendor/@xterm/xterm', 'text/javascript'], ['/vendor/@xterm/addon-fit', 'text/javascript']]) {
    const r = await got(route);
    assert.equal(r.status, 200, route);
    assert.ok(r.headers['content-type'].startsWith(type), route);
  }
  assert.equal((await got('/icon.svg')).headers['content-type'], 'image/svg+xml');
  assert.equal((await got('/server.js')).status, 404);
  assert.equal((await got('/package.json')).status, 404);
});
