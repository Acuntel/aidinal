'use strict';
// The phone's terminal keys and size (lib/phone-orbs.js with lib/term-size.js, PT decisions 1 to 3): POST
// /api/phone/orb/<id or main>/keys types a paired phone's keys into your own orb's or the main orb's real terminal, and
// POST /api/phone/orb/<id or main>/size takes that terminal's size while the phone's Terminal tab is on screen (and
// gives it back with leave). Only a paired phone's cookie, from the page itself (Origin and Sec-Fetch-Site), only your
// own orbs and the main orb, never a teammate's, never an orb whose Claude Code is not running; at most 16 KB a post
// and 50 posts a second a phone. A phone whose terminal stream closes lets go of its size. The listener runs on port 0
// with made-up orbs, phones and terminal doors: nothing starts or types into a real terminal.
const http = require('http');
const test = require('node:test');
const assert = require('node:assert/strict');
const { phoneCtx, startServer, pairPhone, ask, addOrb, sats } = require('./fixtures/phone/stand-ins');
const { openTerm, fakeTap, mainHub } = require('./fixtures/phone/orb-routes');
const { ROUTES } = require('../lib/phone-server');
const { createTermTaps } = require('../lib/term-taps');
const orbs = require('../lib/phone-orbs');
const sizes = require('../lib/term-size');

const T0 = 1_700_000_000_000;

// A post sent as text/plain, as a form on another site can send one (the stand-in ask always sends JSON).
function textPost(port, at, { cookie, origin, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: at, setHost: false,
      headers: { host: `127.0.0.1:${port}`, cookie, origin, 'content-type': 'text/plain', 'content-length': Buffer.byteLength(body) } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', c => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text || 'null') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const ORB = 'sampc1_estimates';
const PHONE = { cols: 44, rows: 52 };

// A made-up terminal door, as main.js attaches one for a sub orb and hub.js for the main orb.
function fakeDoor(grid = { cols: 120, rows: 40 }) {
  const d = { grid: { ...grid }, on: true, writes: [], resizes: [] };
  return { d, door: { write: data => { if (!d.on) return false; d.writes.push(data); return true; }, resize: (c, r) => { d.resizes.push([c, r]); d.grid = { cols: c, rows: r }; },
    running: () => d.on, grid: () => ({ ...d.grid }) } };
}

// One of Sam's orbs with a running terminal and its door, the main orb with its door, and the taps.
async function setUp(t, { termSize = true, leaseNow, pingMs } = {}) {
  const ctx = phoneCtx(t);
  const made = addOrb(ctx, { model: 'fable', orbId: ORB, status: { name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working', sats: sats(0, 0, 0, 0), at: 1 } });
  const rec = { ...made, term: {}, startedAt: T0, grid: { cols: 120, rows: 40 } };
  ctx.orbs.set(rec.key, rec);
  ctx.hub = mainHub({ tap: fakeTap({ data: '> ', startedAt: T0 }) });
  const sub = fakeDoor(), main = fakeDoor({ cols: 90, rows: 30 });
  if (termSize) {
    ctx.termSize = sizes.createTermSize(leaseNow ? { now: leaseNow } : {});
    ctx.termSize.attach(sizes.keyOf(rec), sub.door);
    ctx.termSize.attach(sizes.MAIN, main.door);
  }
  const taps = createTermTaps({ bus: ctx.bus });
  t.after(() => taps.close());
  const frozen = Date.now();   // the clock stands still, so the rate limit's second never ends mid-test
  const { port } = await startServer(t, ctx, { taps, now: () => frozen, ...(pingMs ? { pingMs } : {}) });
  const { cookie } = await pairPhone(ctx, port);
  const post = (at, body, more = {}) => ask(port, { method: 'POST', path: `/api/phone/orb/${at}`, cookie, body, origin: `http://127.0.0.1:${port}`, headers: { 'sec-fetch-site': 'same-origin' }, ...more });
  // The phone's Terminal tab on screen: its stream of that terminal, open until the test ends.
  const watch = async orb => {
    const s = await openTerm(port, { orb, cookie });
    await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
    t.after(() => s.close());
    return s;
  };
  return { ctx, rec, sub: sub.d, main: main.d, port, cookie, post, watch, key: sizes.keyOf(rec) };
}

test('the keys and size routes are POST only and on the listener\'s list', () => {
  const list = ROUTES.map(r => `${r.method} ${r.path}`);
  assert.ok(list.includes('POST /api/phone/orb/<id>/keys') && list.includes('POST /api/phone/orb/<id>/size'), list.join(', '));
  assert.deepEqual(orbs.match('POST', `/api/phone/orb/${ORB}/keys`), { name: 'orbKeys', by: 'cookie', orb: ORB });
  assert.deepEqual(orbs.match('POST', '/api/phone/orb/main/size'), { name: 'orbSize', by: 'cookie', orb: 'main' });
  for (const [method, at] of [['GET', '/api/phone/orb/main/keys'], ['GET', '/api/phone/orb/main/size'], ['POST', '/api/phone/orb/main/feed'], ['POST', '/api/phone/orb/main/term'],
    ['PUT', '/api/phone/orb/main/keys'], ['POST', '/api/phone/orb/../keys']]) {
    assert.equal(orbs.match(method, at), null, `${method} ${at}`);
  }
});

test('your own orb: the phone takes its terminal\'s size, types into it, and gives the size back when it leaves', async t => {
  const { ctx, sub, post, key, watch } = await setUp(t);
  await watch(ORB);
  const sized = await post(`${ORB}/size`, PHONE);
  assert.equal(sized.status, 200, sized.text);
  assert.deepEqual(sized.json, { ok: true, cols: 44, rows: 52 });
  assert.equal(sized.headers['cache-control'], 'no-store');
  assert.deepEqual(sub.resizes, [[44, 52]]);
  const typed = await post(`${ORB}/keys`, { d: '\x1b[A\r', cols: 44, rows: 52 });
  assert.deepEqual([typed.status, typed.json], [200, { ok: true }]);
  assert.deepEqual(sub.writes, ['\x1b[A\r'], 'raw keys go in as typed');
  assert.notEqual(ctx.termSize.holder(key), '');
  const left = await post(`${ORB}/size`, { leave: true });
  assert.deepEqual([left.status, left.json], [200, { ok: true }]);
  assert.deepEqual(sub.resizes.at(-1), [120, 40], 'the computer\'s own grid, exactly');
  assert.equal(ctx.termSize.holder(key), '');
});

test('the main orb: keys and size go through its own door', async t => {
  const { main, post, watch } = await setUp(t);
  await watch('main');
  assert.equal((await post('main/size', { cols: 50, rows: 40 })).status, 200);
  assert.equal((await post('main/keys', { d: '/compact' })).status, 200);
  assert.deepEqual([main.resizes, main.writes], [[[50, 40]], ['/compact']]);
});

test('a teammate\'s orb never takes keys or a size: by its owner or by an id that is not one of yours', async t => {
  const { sub, post } = await setUp(t);
  for (const at of [`${ORB}/keys?owner=brady`, `${ORB}/size?owner=brady`, 'main/keys?owner=brady']) {
    const r = await post(at, { d: 'x', ...PHONE });
    assert.deepEqual([r.status, r.json.error], [403, 'A teammate\'s terminal stays on their computer.'], at);
  }
  for (const at of ['bradypc1_room_scan/keys', 'bradypc1_room_scan/size']) {
    const r = await post(at, { d: 'x', ...PHONE });
    assert.deepEqual([r.status, r.json.error], [404, 'That orb is not open any more.'], at);
  }
  assert.deepEqual([sub.writes, sub.resizes], [[], []]);
});

test('an orb whose Claude Code is not running takes no keys and no size', async t => {
  const { sub, main, post } = await setUp(t);
  sub.on = false;
  main.on = false;
  const keys = await post(`${ORB}/keys`, { d: 'ls\r' });
  assert.deepEqual([keys.status, keys.json.error], [409, 'Claude Code is not running in this orb, so nothing was typed.']);
  const size = await post(`${ORB}/size`, PHONE);
  assert.equal(size.status, 409);
  const mainKeys = await post('main/keys', { d: 'ls\r' });
  assert.deepEqual([mainKeys.status, mainKeys.json.error], [409, 'The main orb\'s Claude Code is not running, so nothing was typed.']);
  assert.deepEqual([sub.writes, sub.resizes, main.writes], [[], [], []]);
});

test('only the page itself may post: another site\'s Origin, a cross-site or same-site send, and no cookie are refused', async t => {
  const { port, cookie, sub, post } = await setUp(t);
  const at = `/api/phone/orb/${ORB}/keys`;
  const other = await ask(port, { method: 'POST', path: at, cookie, body: { d: 'x' }, origin: 'https://other.example' });
  assert.equal(other.status, 403);
  for (const site of ['cross-site', 'same-site']) {
    const r = await post(`${ORB}/keys`, { d: 'x' }, { headers: { 'sec-fetch-site': site } });
    assert.deepEqual([r.status, r.json.error], [403, 'The phone page answers only to itself.'], site);
  }
  const anon = await ask(port, { method: 'POST', path: at, body: { d: 'x' }, origin: `http://127.0.0.1:${port}` });
  assert.equal(anon.status, 401);
  const forged = await ask(port, { method: 'POST', path: at, cookie: 'aidinal_phone=forged', body: { d: 'x' }, origin: `http://127.0.0.1:${port}` });
  assert.equal(forged.status, 401);
  assert.deepEqual(sub.writes, []);
});

test('keys and sizes that are not ones, and a post over 16 KB, are refused before anything is typed', async t => {
  const { sub, post } = await setUp(t);
  for (const [body, why] of [[{ d: '' }, 'keys'], [{ d: 7 }, 'keys'], [{}, 'keys'], [{ d: 'x', cols: 3, rows: 3 }, 'grid'], [{ cols: 1000, rows: 10 }, 'grid'], [{ cols: 'a' }, 'grid']]) {
    const at = 'd' in body || why === 'keys' ? `${ORB}/keys` : `${ORB}/size`;
    const r = await post(at, body);
    assert.equal(r.status, 400, `${at} ${JSON.stringify(body)}: ${r.text}`);
    assert.match(r.json.error, /^(Keys for the terminal come as text of at most 16 KB\.|A terminal size is two whole numbers that fit a screen\.)$/);
  }
  const big = await post(`${ORB}/keys`, { d: 'x'.repeat(17 * 1024) });
  assert.equal(big.status, 413);
  const list = await post(`${ORB}/keys`, ['x']);
  assert.equal(list.status, 400);
  assert.deepEqual([sub.writes, sub.resizes], [[], []]);
});

test('at most 50 posts a second from one phone; the rest wait', async t => {
  const { sub, post } = await setUp(t);
  const answers = [];
  for (let i = 0; i < 55; i++) answers.push((await post(`${ORB}/keys`, { d: 'a' })).status);
  assert.deepEqual([answers.filter(s => s === 200).length, answers.filter(s => s === 429).length], [50, 5], answers.join(','));
  const refused = await post(`${ORB}/size`, PHONE);
  assert.deepEqual([refused.status, refused.json.error], [429, 'Keys are coming too fast, so the phone waits a moment.'], 'sizes count in the same second');
  assert.equal(sub.writes.length, 50);
});

// Security review fix 5: a budget of bytes besides the count, and a loose limit on leaving.
test('at most 64 KB of keys a second from one phone, whatever the count; the rest wait and are not typed', async t => {
  const { sub, post } = await setUp(t);
  const piece = 'x'.repeat(8 * 1024);
  const answers = [];
  for (let i = 0; i < 8; i++) answers.push((await post(`${ORB}/keys`, { d: piece })).status);
  assert.deepEqual(answers, Array(8).fill(200), '64 KB in eight posts');
  const over = await post(`${ORB}/keys`, { d: '\u00e9' });
  assert.deepEqual([over.status, over.json.error], [429, 'Keys are coming too fast, so the phone waits a moment.']);
  assert.equal(sub.writes.length, 8, 'the ninth was not typed');
});

test('a phone that leaves is heard at most 5 times a second, apart from the keys\' budget', async t => {
  const { post } = await setUp(t);
  const answers = [];
  for (let i = 0; i < 6; i++) answers.push((await post(`${ORB}/size`, { leave: true })).status);
  assert.deepEqual(answers, [200, 200, 200, 200, 200, 429]);
  assert.equal((await post(`${ORB}/keys`, { d: 'a' })).status, 200, 'keys still go');
});

// Security review fix 2: a phone that went quiet loses the size within a ping of its lease running out.
test('a phone that posts no size or keys for a minute lets go at the next ping, and the computer gets its own grid back', async t => {
  let lease = 0;
  const { ctx, sub, post, key, watch } = await setUp(t, { leaseNow: () => lease, pingMs: 40 });
  await watch(ORB);
  assert.equal((await post(`${ORB}/size`, PHONE)).status, 200);
  await new Promise(r => setTimeout(r, 120));
  assert.notEqual(ctx.termSize.holder(key), '', 'held while its lease runs');
  lease += sizes.LEASE_MS + 1;
  const until = Date.now() + 3000;
  while (ctx.termSize.holder(key) !== '' && Date.now() < until) await new Promise(r => setTimeout(r, 20));
  assert.equal(ctx.termSize.holder(key), '');
  assert.deepEqual(sub.resizes.at(-1), [120, 40], 'the computer\'s own grid, exactly');
  assert.equal((await post(`${ORB}/size`, PHONE)).status, 200, 'its stream still open: asking again takes it again');
  assert.notEqual(ctx.termSize.holder(key), '');
});

test('without the terminal doors, or with no main orb, the routes say so', async t => {
  const { post } = await setUp(t, { termSize: false });
  const r = await post(`${ORB}/keys`, { d: 'x' });
  assert.deepEqual([r.status, r.json.error], [503, 'The phone cannot type into this orb\'s terminal just now.']);
  const s = await setUp(t);
  s.ctx.hub = null;
  const m = await s.post('main/keys', { d: 'x' });
  assert.deepEqual([m.status, m.json.error], [503, 'The main orb is not running.']);
});

test('a phone whose terminal stream closes lets go of the size, unless another stream of it shows the same terminal', async t => {
  const { ctx, port, cookie, post, key, sub } = await setUp(t);
  const one = await openTerm(port, { orb: ORB, cookie });
  await one.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  await post(`${ORB}/size`, PHONE);
  const two = await openTerm(port, { orb: ORB, cookie });
  await two.waitFor(e => e.some(x => x.event === 'replay'), 'the second replay');
  one.close();
  await one.ended;
  await new Promise(r => setTimeout(r, 60));
  assert.notEqual(ctx.termSize.holder(key), '', 'the other stream still shows it');
  two.close();
  await two.ended;
  const until = Date.now() + 2000;
  while (ctx.termSize.holder(key) !== '' && Date.now() < until) await new Promise(r => setTimeout(r, 20));
  assert.equal(ctx.termSize.holder(key), '');
  assert.deepEqual(sub.resizes.at(-1), [120, 40]);
});

test('only a phone showing the terminal takes its size: without its stream a size is refused and keys go in at the size it has', async t => {
  const { ctx, sub, post, key } = await setUp(t);
  const sized = await post(`${ORB}/size`, PHONE);
  assert.deepEqual([sized.status, sized.json.error], [409, 'The terminal is not open on this phone, so its size stays as it is.']);
  const typed = await post(`${ORB}/keys`, { d: 'x', ...PHONE });
  assert.equal(typed.status, 200);
  assert.deepEqual([sub.writes, sub.resizes, ctx.termSize.holder(key)], [['x'], [], '']);
});

test('keys and sizes come as JSON with the page\'s own Origin; leaving is never held back by the budget', async t => {
  const { port, cookie, sub, post, watch } = await setUp(t);
  const at = `/api/phone/orb/${ORB}/keys`;
  const plain = await textPost(port, at, { cookie, origin: `http://127.0.0.1:${port}`, body: JSON.stringify({ d: 'x' }) });
  assert.deepEqual([plain.status, plain.json.error], [415, 'Keys and sizes come as JSON.']);
  const bare = await ask(port, { method: 'POST', path: at, cookie, body: { d: 'x' } });
  assert.deepEqual([bare.status, bare.json.error], [403, 'The phone page answers only to itself.'], 'no Origin at all');
  assert.deepEqual(sub.writes, []);
  await watch(ORB);
  for (let i = 0; i < 50; i++) await post(`${ORB}/keys`, { d: 'a' });
  assert.equal((await post(`${ORB}/size`, PHONE)).status, 429);
  assert.deepEqual([(await post(`${ORB}/size`, { leave: true })).status], [200], 'a phone that leaves is always heard');
});
