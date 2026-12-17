'use strict';
// The phone's orb routes (lib/phone-orbs.js, MT.md MO7): GET /api/phone/orb/<id or main>/feed gives the same Plain feed
// the computer shows (your own orbs and the main orb; a teammate's orb only its public feed), and GET
// /api/phone/orb/<id or main>/term streams that orb's terminal: the last 48 KB first, then live pieces, with
// secret-looking text masked. Both answer only a paired phone's cookie, on this computer's Host or its MagicDNS name,
// from the page itself; a teammate's terminal never streams; four streams at most, two from one phone; a removed
// phone's stream ends; a slow phone gets a fresh replay instead of a queue that grows. The listener runs on port 0 with
// made-up orbs, phones, feeds and terminals; nothing types into a terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phoneCtx, startServer, pairPhone, ask, addOrb, addTeammates, phoneFile, sats } = require('./fixtures/phone/stand-ins');
const { openTerm, fakeTap, mainHub } = require('./fixtures/phone/orb-routes');
const { readPhone, writePhone, ROUTES } = require('../lib/phone-server');
const { createTermTaps } = require('../lib/term-taps');
const orbs = require('../lib/phone-orbs');
const phonePart = require('../parts/60-phone.js');
const { DOT } = require('../lib/term-mask');

const T0 = 1_700_000_000_000;
const KEY = ['s', 'k-ant-', 'api03-', 'Z9'.repeat(24)].join('');
const PRIVATE = 'This message holds something private, so it shows only on the computer.';
// Made-up paths under a user folder, made at run time so this file holds none for the repo's user path scan.
const userPath = (...parts) => ['C:', 'Users', 'pat', ...parts].join('\\');

// One of Sam's orbs with a running terminal, and the taps that hear it.
function withOrb(t, more = {}) {
  const ctx = phoneCtx(t, more);
  const made = addOrb(ctx, { model: 'fable', orbId: 'sampc1_estimates', status: { name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working', sats: sats(0, 0, 0, 0), at: 1 } });
  const rec = { ...made, term: {}, startedAt: T0, grid: { cols: 72, rows: 20 } };
  ctx.orbs.set(rec.key, rec);
  const taps = createTermTaps({ bus: ctx.bus });
  t.after(() => taps.close());
  return { ctx, rec, taps };
}

const FEED = [
  { id: 'y1', t: 1, k: 'you', text: 'Wire quantities to the room size' },
  { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Read 3 files', calls: ['c1'], tally: [] },
  { id: 's2', t: 3, k: 'step', dot: 'ok', text: `Used ${KEY}` },
  { id: 's3', t: 4, k: 'step', dot: 'run', text: `Editing ${userPath('code', 'estimate.js')}`, bg: true },
  { id: 'p1', t: 5, k: 'plan', title: 'Room quantities', n: 4, of: 7 },
  { id: 'e1', t: 6, k: 'end', dot: 'ok', text: 'Quantities now come from each room.', meta: '2 min · 4.1k tokens', links: [userPath('x.html')] },
  { id: 'z1', t: 7, k: 'nonsense', text: 'dropped' },
];

test('the feed and the terminal stream are GET only; the only posts are an orb\'s keys and size (test/phone-orb-keys.test.js)', async t => {
  const list = ROUTES.map(r => `${r.method} ${r.path}`);
  assert.ok(list.includes('GET /api/phone/orb/<id>/feed') && list.includes('GET /api/phone/orb/<id>/term'), list.join(', '));
  assert.deepEqual(list.filter(r => r.includes('/orb/') && !r.startsWith('GET ')), ['POST /api/phone/orb/<id>/keys', 'POST /api/phone/orb/<id>/size']);
  const { ctx } = withOrb(t);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  for (const [method, at] of [['POST', '/api/phone/orb/sampc1_estimates/term'], ['PUT', '/api/phone/orb/sampc1_estimates/term'], ['POST', '/api/phone/orb/main/term'],
    ['POST', '/api/phone/orb/main/feed'], ['GET', '/api/phone/orb/main/write'], ['GET', '/api/phone/orb/main/resize'], ['GET', '/api/phone/orb/main/keys'],
    ['PUT', '/api/phone/orb/main/keys'], ['GET', '/api/phone/orb/../feed'], ['GET', '/api/phone/orb//term']]) {
    const r = await ask(port, { method, path: at, cookie, body: method === 'GET' ? undefined : { data: 'ls\r' } });
    assert.equal(r.status, 404, `${method} ${at} answered ${r.status}`);
  }
});

test('your own orb\'s feed is the computer\'s Plain feed, its words judged for the phone, and unchanged it answers 304', async t => {
  const { ctx } = withOrb(t);
  ctx.feeds = { of: rec => (rec.orbId === 'sampc1_estimates' ? FEED : []) };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/sampc1_estimates/feed', cookie });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual([r.json.v, r.json.orb, r.json.earlier], [1, 'sampc1_estimates', []]);
  assert.deepEqual(r.json.items.map(i => [i.k, i.text || i.title || '']), [['you', 'Wire quantities to the room size'], ['step', 'Read 3 files'], ['step', ''],
    ['step', 'Editing estimate.js'], ['plan', 'Room quantities'], ['end', 'Quantities now come from each room.']]);
  assert.deepEqual(r.json.items[3], { id: 's3', t: 4, k: 'step', dot: 'run', text: 'Editing estimate.js', bg: true });
  assert.deepEqual(r.json.items[4], { id: 'p1', t: 5, k: 'plan', title: 'Room quantities', n: 4, of: 7 });
  assert.ok(!r.text.includes(KEY.slice(10)) && !r.text.includes('pat') && !r.text.includes('links') && !r.text.includes('calls'), r.text);
  assert.match(r.headers.etag, /^"[0-9a-f]{16}"$/);
  const same = await ask(port, { path: '/api/phone/orb/sampc1_estimates/feed', cookie, headers: { 'if-none-match': r.headers.etag } });
  assert.deepEqual([same.status, same.text], [304, '']);
  const gone = await ask(port, { path: '/api/phone/orb/sampc1_nothing/feed', cookie });
  assert.deepEqual([gone.status, gone.json.error], [404, 'That orb is not open any more.']);
});

test('the main orb\'s feed comes from ctx.hub.feed(): whole answers keep their paragraphs, Earlier its older messages, under 56 KB', async t => {
  const answer = `First part of the answer.\n\nSecond part, ${'with more words '.repeat(60).trim()}.`;
  const { ctx } = withOrb(t);
  ctx.hub = mainHub({ feed: () => ({ v: 1, items: [{ id: 'y1', t: 1, k: 'you', text: '', who: 'phone' }, { id: 'e1', t: 2, k: 'end', dot: 'ok', text: answer, meta: '', links: ['https://example.com/a', userPath('x.html'), `https://example.com/?key=${KEY}`, 'javascript:alert(1)'] },
    { id: 'e2', t: 3, k: 'end', dot: 'ok', text: `The key is ${KEY}.` }],
  earlier: [{ who: 'person', text: 'What changed?', links: [] }, { who: 'main', text: `Use ${KEY}.` }, { who: 'main', text: 'Tax moved.\n\nIt rounds half up.', links: ['https://example.com/tax', userPath('t.pdf')] }, 'junk'] }) });
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/main/feed', cookie });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.orb, 'main');
  assert.deepEqual(r.json.items[0], { id: 'y1', t: 1, k: 'you', text: '', who: 'phone' });
  assert.equal(r.json.items[1].text, answer, 'a whole answer, paragraphs and all');
  assert.equal(r.json.items[2].text, PRIVATE);
  assert.deepEqual(r.json.items[1].links, ['https://example.com/a'], 'its answers keep their web links; a file on the computer, a secret or a script stays there');
  assert.deepEqual(r.json.earlier, [{ who: 'you', text: 'What changed?' }, { who: 'main', text: PRIVATE }, { who: 'main', text: 'Tax moved.\n\nIt rounds half up.', links: ['https://example.com/tax'] }]);
  assert.ok(!r.text.includes('pat') && !r.text.includes(KEY.slice(10)), r.text);
  const many = Array.from({ length: 2000 }, (_, i) => ({ id: `s${i}`, t: i, k: 'step', dot: 'ok', text: `Read file number ${i} of the long list` }));
  const older = Array.from({ length: 40 }, (_, i) => ({ who: 'main', text: `Answer ${i}. ${'More words in this answer. '.repeat(40).trim()}` }));
  ctx.hub = mainHub({ feed: () => ({ v: 1, items: many, earlier: older }) });
  const big = await ask(port, { path: '/api/phone/orb/main/feed', cookie });
  assert.ok(big.bytes <= 56 * 1024, `${big.bytes} bytes`);
  assert.equal(big.json.items[big.json.items.length - 1].id, 's1999', 'the newest are kept');
  assert.ok(big.json.items.length > 300, `older messages leave room for the feed (${big.json.items.length} items)`);
  assert.ok(Buffer.byteLength(JSON.stringify(big.json.earlier)) <= 16 * 1024 + 64 && big.json.earlier.slice(-1)[0].text.startsWith('Answer 39.'), 'Earlier keeps its newest');
  ctx.hub = null;
  const none = await ask(port, { path: '/api/phone/orb/main/feed', cookie });
  assert.deepEqual([none.status, none.json.error], [503, 'The main orb is not running.']);
  ctx.hub = { ...mainHub(), feed: undefined };
  assert.equal((await ask(port, { path: '/api/phone/orb/main/feed', cookie })).status, 503, 'a main orb with no feed yet');
});

test('a teammate\'s orb gives only its public feed, never their words, and their terminal is refused', async t => {
  const { ctx } = withOrb(t);
  addTeammates(ctx);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/bradypc1_room_scan/feed?owner=brady&space=restomo', cookie });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.orb, r.json.owner], ['bradypc1_room_scan', 'brady']);
  assert.ok(r.json.items.some(i => i.k === 'step' && i.text === 'Changing how walls snap to corners'), JSON.stringify(r.json.items));
  assert.ok(r.json.items.some(i => i.k === 'plan' && i.n === 2 && i.of === 6));
  assert.ok(r.json.items.every(i => i.k !== 'you'), 'none of their words');
  assert.equal((await ask(port, { path: '/api/phone/orb/bradypc1_gone/feed?owner=brady&space=restomo', cookie })).status, 404);
  const asked = await openTerm(port, { orb: 'bradypc1_room_scan', cookie, query: '?owner=brady' });
  assert.deepEqual([asked.status, asked.json.error], [403, 'A teammate\'s terminal stays on their computer.']);
  const plain = await openTerm(port, { orb: 'bradypc1_room_scan', cookie });
  assert.deepEqual([plain.status, plain.json.error], [404, 'That orb is not open any more.'], 'their orb is not one of yours, so it has no terminal here');
  const mine = await openTerm(port, { orb: 'sampc1_estimates', cookie, query: '?owner=brady' });
  assert.equal(mine.status, 403, 'your orb asked for as theirs is refused too');
});

test('no cookie, another phone, a wrong Host, another site and Funnel are refused on both routes', async t => {
  const { ctx } = withOrb(t);
  ctx.feeds = { of: () => FEED };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const other = `aidinal_phone=${'y'.repeat(43)}`;
  for (const at of ['/api/phone/orb/sampc1_estimates/feed', '/api/phone/orb/main/feed']) {
    assert.equal((await ask(port, { path: at })).status, 401, `${at} with no cookie`);
    assert.equal((await ask(port, { path: at, cookie: other })).status, 401, `${at} from a phone that is not paired`);
    assert.equal((await ask(port, { path: at, cookie, host: 'other.example:8443' })).status, 403, `${at} at another Host`);
    assert.equal((await ask(port, { path: at, cookie, origin: 'https://other.example' })).status, 403, `${at} from another site`);
    assert.equal((await ask(port, { path: at, cookie, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403, `${at} sent by another site`);
    assert.equal((await ask(port, { path: at, cookie, headers: { 'tailscale-funnel-request': '?1' } })).status, 403, `${at} through Funnel`);
  }
  for (const [what, o] of [['no cookie', {}], ['another phone', { cookie: other }], ['a wrong Host', { cookie, host: 'other.example:8443' }],
    ['another site', { cookie, headers: { origin: 'null' } }], ['a cross-site send', { cookie, headers: { 'sec-fetch-site': 'cross-site' } }]]) {
    const r = await openTerm(port, { orb: 'sampc1_estimates', ...o });
    assert.ok([401, 403, 429].includes(r.status), `the terminal with ${what} answered ${r.status}`);
    assert.deepEqual(r.events, [], `the terminal with ${what} streamed nothing`);
  }
  const own = await ask(port, { path: '/api/phone/orb/sampc1_estimates/feed', cookie, origin: `http://127.0.0.1:${port}`, headers: { 'sec-fetch-site': 'same-origin' } });
  assert.equal(own.status, 200, 'the page itself is let in');
});

test('your own orb\'s terminal streams the replay first, then live pieces, with keys masked, and says each start, exit, size and close', async t => {
  const { ctx, rec, taps } = withOrb(t);
  ctx.bus.emit('term-data', rec, `Welcome\r\nexport KEY=${KEY}\r\n`);
  const { port } = await startServer(t, ctx, { taps });
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: 'sampc1_estimates', cookie });
  assert.equal(s.status, 200);
  assert.match(s.headers['content-type'], /^text\/event-stream/);
  assert.equal(s.headers['cache-control'], 'no-store');
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  const replay = s.events.find(x => x.event === 'replay').data;
  assert.deepEqual(replay, { data: `Welcome\r\nexport KEY=${DOT.repeat(KEY.length)}\r\n`, running: true, startedAt: T0, ended: 0, cols: 72, rows: 20 });
  ctx.bus.emit('term-data', rec, 'live piece\r\n');
  await s.waitFor(e => e.some(x => x.event === 'data'), 'a live piece');
  assert.deepEqual(s.events.find(x => x.event === 'data').data, { d: 'live piece\r\n' });
  ctx.bus.emit('term-exit', rec, 0);
  await s.waitFor(e => e.some(x => x.event === 'exit'), 'the exit');
  ctx.bus.emit('term-data', { ...rec, startedAt: T0 + 5000, grid: { cols: 100, rows: 30 } }, 'again\r\n');
  await s.waitFor(e => e.some(x => x.event === 'resize'), 'the new size');
  assert.deepEqual(s.events.filter(x => x.event !== 'replay' && x.event !== 'retry').map(x => [x.event, x.data]), [['data', { d: 'live piece\r\n' }], ['exit', { code: 0 }],
    ['started', { startedAt: T0 + 5000 }], ['resize', { cols: 100, rows: 30 }], ['data', { d: 'again\r\n' }]]);
  ctx.bus.emit('orb-closed', rec);
  await s.waitFor(e => e.some(x => x.event === 'gone'), 'the orb to go');
  await s.ended;
});

test('the main orb\'s terminal comes from ctx.hub.termTap(); before it has one the stream says so and ends, to be asked again', async t => {
  const tap = fakeTap({ data: 'Main orb ready\r\n> ', startedAt: T0 });
  const { ctx } = withOrb(t);
  ctx.hub = mainHub({ tap });
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: 'main', cookie });
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  assert.deepEqual(s.events.find(x => x.event === 'replay').data, { data: 'Main orb ready\r\n> ', running: true, startedAt: T0, ended: 0, cols: 0, rows: 0 });
  tap.emit('data', `token=${'q'.repeat(30)}\r\n`);
  await s.waitFor(e => e.some(x => x.event === 'data'), 'a piece');
  assert.deepEqual(s.events.find(x => x.event === 'data').data, { d: `token=${DOT.repeat(30)}\r\n` });
  s.close();
  await s.ended;
  await new Promise(r => setTimeout(r, 50));
  assert.equal(tap.count('data'), 0, 'a closed stream stops listening');
  ctx.hub = mainHub({ tap: null });
  const none = await openTerm(port, { orb: 'main', cookie });
  await none.ended;
  assert.deepEqual(none.events.map(x => [x.event, x.data]), [['retry', 5000], ['replay', { data: '', running: false, startedAt: 0, ended: 0, cols: 0, rows: 0 }]]);
  ctx.hub = null;
  const noMain = await openTerm(port, { orb: 'main', cookie });
  assert.deepEqual([noMain.status, noMain.json.error], [503, 'The main orb is not running.']);
});

test('at most four streams, two from one phone; a removed phone\'s stream ends; closing the listener ends the rest', async t => {
  const { ctx, taps } = withOrb(t);
  const { server, port } = await startServer(t, ctx, { taps, watchMs: 40 });
  const a = (await pairPhone(ctx, port)).cookie, b = (await pairPhone(ctx, port)).cookie, c = (await pairPhone(ctx, port)).cookie;
  const open = cookie => openTerm(port, { orb: 'sampc1_estimates', cookie });
  const fromA = [await open(a), await open(a)];
  const third = await open(a);
  assert.deepEqual([third.status, third.json.error], [429, 'Two terminals are open on this phone already, so close one first.']);
  const fromB = [await open(b), await open(b)];
  const fifth = await open(c);
  assert.deepEqual([fifth.status, fifth.json.error], [429, 'Four terminals are open on your phones already, so close one first.']);
  const data = readPhone(phoneFile(ctx));
  writePhone(phoneFile(ctx), { ...data, devices: data.devices.slice(1) });
  await Promise.all(fromA.map(s => s.ended));
  assert.equal((await open(c)).status, 200, 'room again once a phone was removed');
  await server.close();
  await Promise.all(fromB.map(s => s.ended));
});

test('the phone part hears every orb\'s terminal from its start, so a phone that opens later still gets the replay', async t => {
  const ctx = phoneCtx(t, { SMOKE: true });
  phonePart.start(ctx, { runner: async () => ({ code: 0, stdout: '{}', stderr: '' }) });
  const made = addOrb(ctx, { orbId: 'sampc1_notes', status: { name: 'Notes', workspace: 'personal', state: 'idle', at: 1 } });
  const rec = { ...made, term: {}, startedAt: T0, grid: { cols: 60, rows: 18 } };
  ctx.orbs.set(rec.key, rec);
  ctx.bus.emit('term-data', rec, 'Said before any phone listened\r\n');
  const { port } = await ctx.phone.listen({ port: 0 });
  t.after(() => ctx.phone.close());
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: 'sampc1_notes', cookie });
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  assert.equal(s.events.find(x => x.event === 'replay').data.data, 'Said before any phone listened\r\n');
  ctx.bus.emit('quit');
  await s.ended;
});

// Security review fix 2: a phone that went away without closing is found at the next write, and its stream ends.
test('a write that fails, or throws, tells the stream once per write, so it ends', () => {
  let errors = 0, fail = null;
  const res = { writableLength: 0, writableEnded: false, once() {}, write: (chunk, done) => { if (fail === 'throw') throw new Error('gone'); done(fail); return true; } };
  const w = orbs.streamWriter(res, { onError: () => { errors += 1; } });
  w.comment('ping');
  assert.equal(errors, 0, 'written');
  fail = new Error('EPIPE');
  w.comment('ping');
  fail = 'throw';
  w.send('data', { d: 'x' });
  assert.equal(errors, 2);
  assert.doesNotThrow(() => orbs.streamWriter(res, {}).comment('ping'), 'without onError a failed write is only dropped');
});

test('a slow phone is not queued without end: past the mark its pieces are dropped, and once it drains it gets a fresh replay', () => {
  const written = [], once = {};
  const res = { writableLength: 0, writableEnded: false, write: chunk => { written.push(chunk); return true; }, once: (name, fn) => { once[name] = fn; } };
  let replays = 0;
  const w = orbs.streamWriter(res, { highWater: 100, resync: () => { replays += 1; w.send('replay', { data: 'fresh' }); } });
  w.send('data', { d: 'one' });
  res.writableLength = 500;
  w.send('data', { d: 'two' });
  w.send('data', { d: 'three' });
  assert.deepEqual(written, ['event: data\ndata: {"d":"one"}\n\n'], 'past the mark nothing more is written');
  assert.equal(w.behind(), true);
  res.writableLength = 0;
  once.drain();
  assert.equal(replays, 1);
  assert.equal(w.behind(), false);
  assert.deepEqual(written.slice(-1), ['event: replay\ndata: {"data":"fresh"}\n\n']);
  res.writableEnded = true;
  w.send('data', { d: 'after the end' });
  assert.equal(written.length, 2);
});
