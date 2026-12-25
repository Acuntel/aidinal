'use strict';
// The phone when the computer cannot be reached. Under Node: lib/phone-view.js decides Online, Offline, Pair, Wait or
// Error from the state route's answer and says when Covort was last seen; web/phone-sw.js sends the shell to the cache
// and every /api request to the network only. Then in Electron, hidden (127.0.0.1 is a secure context, so the service
// worker installs): the page pairs, answers a question and talks to a stand-in main orb, the worker takes over, and with
// the listener gone a reload still renders the cached shell, Offline and 'Last seen 4 minutes ago' from IndexedDB
// within 3 s. Navigation comes from the cache, a fetch that never answers gives up after 4 s, 502 and 503 show Offline,
// and nothing from /api is ever cached. One offscreen window that never shows; port 0; a temp profile, removed after.
// Also: while phone.json cannot be read, a paired phone sees Offline, not the pairing form, and no phone is lost; and the
// page in a made-up browser keeps the newest answer, replaces an event stream that failed for good, empties the
// message box once a message is sent, and draws a working orb's water on every frame.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const view = require('../lib/phone-view');
const sw = require('../web/phone-sw.js');
const phonePart = require('../parts/60-phone.js');
const { phoneState } = require('../lib/phone-server');
const { phoneCtx, phoneFile, ask } = require('./fixtures/phone/stand-ins');
const { bootPage, STREAM_CLOSED } = require('./fixtures/phone/fake-page');

const ROOT = path.join(__dirname, '..');
const OFFLINE_MAIN = path.join(__dirname, 'fixtures', 'phone', 'offline-main.js');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const RUN_MS = 240000;                      // the Electron run, with room for a busy computer
const FAULT_MS = 60000;                     // a fault ends the Electron run at once, not at RUN_MS
const COLD_LIMIT_MS = 3000;                 // the brief: Offline with last seen within 3 s of a cold open
const FETCH_LIMIT_MS = 4000;
const STALL_MAX_MS = FETCH_LIMIT_MS + 4000; // the limit, plus a reload on a loaded computer
const ORIGIN = 'http://127.0.0.1:47318';
const UNREAD = 'Covort could not read the list of paired phones just now, so try again in a moment.';
const EXCLUSIVE = 0x10000000;               // libuv's UV_FS_O_EXLOCK: Windows opens the file with no sharing, as a program holding it does
const FRAME_MS = 1000 / 60;
const SHELL = ['/phone', '/phone.js', '/phone.webmanifest', '/phone-icon-180.png', '/icon.svg', '/x/copy.js', '/x/water.js', '/x/plain-model.js', '/x/phone-view.js', '/web/plain.js',
  '/web/plain-feed.js', '/web/phone-sheet.js', '/web/phone-term.js', '/web/phone-main.js', '/web/phone-update.js', '/web/phone-needs.js', '/web/phone-drops.js',
  '/web/phone-context.js', '/web/phone-settings-look.js', '/web/phone-settings.js', '/web/phone-new.js', '/web/phone-orb-tools.js', '/web/phone-helpers.js', '/web/phone-nav-look.js',
  '/web/phone-nav.js', '/x/xterm.js', '/x/xterm.css', '/web/phone-keys.js', '/x/xterm-links.js', '/web/grow.js', '/web/phone-compose.js', '/web/jump.js', '/web/phone-voice.js', '/web/phone-model-chip.js',
  '/web/phone-viewport.js', '/web/phone-term-text.js', '/web/phone-term-pick.js', '/web/phone-term-look.js', '/web/phone-term-box.js', '/web/phone-term-field.js', '/web/phone-attach.js',
  '/web/phone-term-size.js', '/web/phone-term-crop.js', '/web/phone-term-compose.js', '/web/phone-term-status.js'];

// ---------- what the phone says (lib/phone-view.js) ----------

test('lastSeenText says when Covort last answered, in whole minutes, hours or days', () => {
  const now = 10 * 24 * HOUR;
  assert.equal(view.lastSeenText(0, now), 'Not seen yet.');
  assert.equal(view.lastSeenText(-5, now), 'Not seen yet.');
  assert.equal(view.lastSeenText(Number.NaN, now), 'Not seen yet.');
  assert.equal(view.lastSeenText(now - 59 * 1000, now), 'Last seen less than a minute ago.');
  assert.equal(view.lastSeenText(now - MINUTE, now), 'Last seen 1 minute ago.');
  assert.equal(view.lastSeenText(now - 4 * MINUTE - 30 * 1000, now), 'Last seen 4 minutes ago.');
  assert.equal(view.lastSeenText(now - HOUR, now), 'Last seen 1 hour ago.');
  assert.equal(view.lastSeenText(now - 5 * HOUR - 59 * MINUTE, now), 'Last seen 5 hours ago.');
  assert.equal(view.lastSeenText(now - 24 * HOUR, now), 'Last seen 1 day ago.');
  assert.equal(view.lastSeenText(now - 3 * 24 * HOUR, now), 'Last seen 3 days ago.');
  assert.equal(view.lastSeenText(now - 4 * MINUTE, undefined), 'Last seen less than a minute ago.', 'no clock reads as just now');
});

test('decide: a good answer is Online; 401 asks to pair; 429 waits a minute; no answer, 502, 503 and 504 are Offline', () => {
  const now = 1000 * MINUTE;
  const at = now - 4 * MINUTE;
  assert.deepEqual(view.decide({ lastOkAt: at, now, httpStatus: 200 }), { state: 'online', lastSeen: 'Last seen 4 minutes ago.', retryMs: 0 });
  assert.deepEqual(view.decide({ lastOkAt: at, now, httpStatus: 401 }), { state: 'pair', lastSeen: 'Last seen 4 minutes ago.', retryMs: 0 });
  assert.deepEqual(view.decide({ lastOkAt: at, now, httpStatus: 429 }), { state: 'wait', lastSeen: 'Last seen 4 minutes ago.', retryMs: 60000 });
  for (const httpStatus of [0, 502, 503, 504]) {
    assert.equal(view.decide({ lastOkAt: at, now, httpStatus, failures: 1 }).state, 'offline', `status ${httpStatus}`);
  }
  assert.equal(view.decide({ lastOkAt: at, now, httpStatus: 500 }).state, 'error', 'Covort answered, with a fault: not Offline');
  assert.equal(view.decide({ lastOkAt: at, now, httpStatus: 404 }).state, 'error');
  assert.equal(view.decide({ lastOkAt: at, now }).state, 'offline', 'no status at all is no answer');
  assert.deepEqual(view.decide(null), { state: 'offline', lastSeen: 'Not seen yet.', retryMs: 2000 });
  assert.deepEqual(view.decide('nonsense').state, 'offline');
});

test('decide waits longer after each failure in a row: 2, 4, 8 and 16 s, then 30 s at most', () => {
  const waits = [1, 2, 3, 4, 5, 6, 50].map(failures => view.decide({ httpStatus: 0, failures }).retryMs);
  assert.deepEqual(waits, [2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(view.retryAfter(0), 0);
  assert.equal(view.retryAfter(-3), 0);
  assert.equal(view.retryAfter('2'), 0);
  assert.equal(view.retryAfter(2.9), 4000);
  assert.equal(view.FETCH_LIMIT_MS, FETCH_LIMIT_MS);
  assert.ok(Object.isFrozen(view) && Object.isFrozen(view.OFFLINE));
});

// ---------- what the worker does with each request (web/phone-sw.js) ----------

const req = (url, more = {}) => ({ method: 'GET', url: `${ORIGIN}${url}`, mode: 'no-cors', ...more });

test('the worker serves the shell cache first and sends every /api request to the network only', () => {
  assert.deepEqual([...sw.SHELL].sort(), [...SHELL].sort(), 'the shell is the page and the files it loads, and no /api path');
  assert.equal(sw.kindOf(req('/phone', { mode: 'navigate' }), ORIGIN), 'shell', 'navigation is cache first');
  assert.equal(sw.kindOf(req('/phone?from=home', { mode: 'navigate' }), ORIGIN), 'shell');
  for (const at of SHELL.filter(p => p !== '/phone')) assert.equal(sw.kindOf(req(at), ORIGIN), 'shell', at);
  for (const at of ['/api/phone/state', '/api/phone/state?space=restomo', '/api/phone/orb/main/feed', '/api/phone/orb/pc1_x/feed']) assert.equal(sw.kindOf(req(at), ORIGIN), 'api', at);
  for (const at of ['/api/phone/events', '/api/phone/mock/abc123', '/api/phone/mock/abc123/AAAAAAAAAAAAAAAAAAAAAA/index.html', '/api/phone/orb/main/term', '/api/phone/orb/pc1_x/term']) {
    assert.equal(sw.kindOf(req(at), ORIGIN), 'pass', `${at} streams or is a mock, so the browser has it`);
  }
  assert.equal(sw.kindOf(req('/api/phone/say', { method: 'POST' }), ORIGIN), 'pass', 'only GET is touched');
  assert.equal(sw.kindOf(req('/elsewhere', { mode: 'navigate' }), ORIGIN), 'pass');
  assert.equal(sw.kindOf(req('/phone-sw.js'), ORIGIN), 'pass', 'the worker itself is never cached by the worker');
  assert.equal(sw.kindOf({ method: 'GET', url: 'https://example.com/phone', mode: 'navigate' }, ORIGIN), 'pass', 'other sites');
  assert.equal(sw.kindOf({ method: 'GET', url: 'not a url' }, ORIGIN), 'pass');
  assert.equal(sw.shellKey(req('/x/water.js?v=3')), '/x/water.js');
});

test('a page too old to reload itself is known by the mark it lacks: only a GET to /api from a page, without the mark', () => {
  const marked = { get: name => (name === sw.PAGE_HEADER ? view.PAGE_HEADERS[sw.PAGE_HEADER] : null) };
  const bare = { get: () => null };
  assert.deepEqual(Object.keys(view.PAGE_HEADERS), [sw.PAGE_HEADER], 'the page and the worker name the same mark');
  assert.equal(sw.fromOldPage(req('/api/phone/state', { headers: bare }), ORIGIN), true, 'an old page\'s look at the state');
  assert.equal(sw.fromOldPage(req('/api/phone/state', { headers: marked }), ORIGIN), false, 'a page that reloads itself says so');
  assert.equal(sw.fromOldPage(req('/api/phone/orb/main/feed', { headers: bare }), ORIGIN), true);
  for (const r of [req('/api/phone/state', { headers: bare, mode: 'navigate' }), req('/api/phone/events', { headers: bare }), req('/phone.js', { headers: bare }),
    req('/api/phone/say', { method: 'POST', headers: bare }), { method: 'GET', url: 'https://example.com/api/phone/state', headers: bare }, req('/api/phone/state')]) {
    assert.equal(sw.fromOldPage(r, ORIGIN), false, `${r.method} ${r.url} ${r.mode}`);
  }
  assert.equal(sw.NUDGE_MOST, 4, 'one worker reloads at most four old pages, so nothing can loop');
});

test('a new worker drops the old shells and keeps its own; the listener writes the version in', () => {
  assert.equal(sw.CACHE, `${sw.CACHE_PREFIX}${sw.VERSION}`);
  assert.equal(sw.VERSION, '__SHELL__', 'the file holds the mark; the listener puts the shell version in its place');
  const names = ['aidinal-phone-aaaa', sw.CACHE, 'aidinal-phone-bbbb', 'someone-else', 7, null];
  assert.deepEqual(sw.staleCaches(names), ['aidinal-phone-aaaa', 'aidinal-phone-bbbb']);
  assert.deepEqual(sw.staleCaches(['aidinal-phone-1234'], 'aidinal-phone-1234'), []);
  assert.equal(sw.FETCH_LIMIT_MS, FETCH_LIMIT_MS, 'the worker and the page give up after the same 4 s');
  assert.deepEqual(sw.DB, { name: 'aidinal-phone', store: 'seen', key: 'lastOkAt' });
});

// ---------- the installed shell in Electron ----------

function electronPath() {
  const file = require('electron');
  return typeof file === 'string' && fs.existsSync(file) ? file : '';
}

// Runs the fixture in Electron, hidden, with a profile of its own, and gives what it printed after RESULT.
function runOffline(t, more = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-phone-offline-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_RUN_AS_NODE|AIDINAL_\w+)$/i.test(k)));
  return new Promise((resolve, reject) => {
    const child = spawn(electronPath(), [OFFLINE_MAIN], { cwd: ROOT, env: { ...env, ...more, AIDINAL_PHONE_TEST_PROFILE: profile }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`The offline check took longer than ${RUN_MS} ms. ${err.slice(-800)}`)); }, RUN_MS);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('exit', code => {
      clearTimeout(timer);
      const line = out.split(/\r?\n/).find(l => l.startsWith('RESULT '));
      if (!line) { reject(new Error(`Electron exited with ${code} and no result. ${err.slice(-1200)}`)); return; }
      resolve({ code, result: JSON.parse(line.slice('RESULT '.length)), err });
    });
  });
}

test('in Electron the installed shell opens Offline with when Covort was last seen, and /api is never cached', { timeout: RUN_MS + 30000, skip: !electronPath() && 'Electron is not installed here' }, async t => {
  const { code, result: r } = await runOffline(t);
  assert.equal(r.error, undefined, r.error);
  assert.equal(code, 0);
  // Online first, as a phone uses it: paired through the page, a question answered, a message sent.
  assert.equal(r.devices.length, 1, 'the page paired one phone');
  assert.equal(r.answered, true, 'the answer left the Needs you list');
  assert.deepEqual(r.said, ['Is the import done?'], 'the message went to the main orb through ctx.hub.say');
  assert.equal(r.sayBox, '', 'and the message box is empty, so a second tap cannot send it again');
  // Until the person picks a space the page asks for none, so it shows the one the main orb shows; then the one picked.
  assert.ok(r.spaceBefore.length > 0 && r.spaceBefore.every(q => q === ''), `the page asked for a space nobody picked: ${JSON.stringify(r.spaceBefore)}`);
  assert.ok(r.spacePicked.includes('?space=personal'), `the space picked was not asked for: ${JSON.stringify(r.spacePicked)}`);
  assert.ok(r.seenAfterLoad > 0, 'a state that came back fine noted the time in IndexedDB');
  // Navigation is cache first: a reload fetches no shell file from the network.
  const fetched = r.networkOnReload.filter(p => SHELL.includes(p));
  assert.deepEqual(fetched, [], `the reload fetched the shell from the network: ${JSON.stringify(r.networkOnReload)}`);
  assert.ok(r.networkOnReload.includes('/api/phone/state'), `the reload asked for the state: ${JSON.stringify(r.networkOnReload)}`);
  // The listener is gone: the cached shell says Offline and when Covort was last seen, from IndexedDB, within 3 s.
  assert.ok(r.coldMs <= COLD_LIMIT_MS, `the cold open took ${r.coldMs} ms`);
  assert.match(r.coldText, /Offline/);
  assert.match(r.coldText, /Last seen 4 minutes ago\./);
  assert.equal(r.coldOrbs, 0, 'a cold open draws no orbs it does not know');
  // A computer that takes the connection and never answers: the fetch gives up after 4 s, and the page says Offline.
  assert.ok(r.stallMs >= FETCH_LIMIT_MS - 250 && r.stallMs <= STALL_MAX_MS, `Offline came ${r.stallMs} ms after a reload that never got an answer`);
  assert.equal(r.offlineOn502, true, '502 shows Offline');
  assert.equal(r.offlineOn503, true, '503 shows Offline');
  // Only the shell is cached, in one cache of this page's.
  const cached = r.caches.flatMap(c => c.paths);
  assert.deepEqual(cached.filter(p => p.startsWith('/api/')), [], `an /api answer was cached: ${JSON.stringify(r.caches)}`);
  assert.deepEqual([...new Set(cached)].sort(), [...SHELL].sort());
  assert.ok(r.caches.every(c => /^aidinal-phone-[0-9a-f]{16}$/.test(c.name)), `the cache is named for the shell's version: ${JSON.stringify(r.caches.map(c => c.name))}`);
  const errors = r.logs.filter(l => /error/i.test(String(l.level)) && !/Failed to load resource|ERR_CONNECTION_REFUSED|net::ERR_/.test(l.message));
  assert.deepEqual(errors, [], 'the page logged no errors of its own');
});

test('in Electron a throw in the check\'s own main process ends the run at once with its RESULT, and no dialog', { timeout: FAULT_MS + 30000, skip: !electronPath() && 'Electron is not installed here' }, async t => {
  const started = Date.now();
  const { code, result } = await runOffline(t, { AIDINAL_PHONE_TEST_FAULT: 'throw' });
  assert.equal(code, 1);
  assert.match(String(result.error), /A made-up fault in the offline check/);
  assert.ok(Date.now() - started < FAULT_MS, `the run took ${Date.now() - started} ms to end`);
});

// ---------- phone.json that cannot be read just now ----------

// Reads of one file fail as they do while another program holds it, while writes still work: the moment a list read
// as empty would be saved over the real one.
function readsFail(file) {
  const read = fs.readFileSync;
  fs.readFileSync = function held(p, ...rest) {
    if (typeof p === 'string' && path.resolve(p) === path.resolve(file)) throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${p}'`), { code: 'EBUSY' });
    return read.call(this, p, ...rest);
  };
  return () => { fs.readFileSync = read; };
}

// The phone part in the self-check (no Tailscale), listening on port 0, with one phone paired through the route.
async function pairedPart(t) {
  const ctx = phoneCtx(t, { SMOKE: true });
  phonePart.start(ctx, { runner: async () => { throw new Error('This test runs no Tailscale.'); } });
  const { port } = await ctx.phone.listen({ port: 0 });
  t.after(() => ctx.phone.close());
  const r = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: ctx.phone.newCode().code } });
  assert.equal(r.status, 200, r.text);
  return { ctx, port, cookie: r.headers['set-cookie'][0].split(';')[0], device: ctx.phone.devices()[0] };
}

test('while phone.json cannot be read, a paired phone gets 503 (Offline) instead of the pairing form, and no phone is lost', async t => {
  const { ctx, port, cookie, device } = await pairedPart(t);
  const file = phoneFile(ctx);
  const state = () => ask(port, { path: '/api/phone/state', cookie });
  const refused = async how => {
    const r = await state();
    assert.deepEqual([r.status, r.json.error], [503, UNREAD], `${how}: the state`);
    const tried = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: '123456' } });
    assert.deepEqual([tried.status, tried.json.error], [503, UNREAD], `${how}: pairing`);
    assert.deepEqual(ctx.phone.newCode(), { error: UNREAD }, `${how}: a new code`);
    assert.equal(ctx.phone.revoke(device.id).ok, false, `${how}: removing a phone`);
  };
  if (process.platform === 'win32') {
    const fd = fs.openSync(file, EXCLUSIVE);
    try { await refused('held by another program'); } finally { fs.closeSync(fd); }
  }
  const restore = readsFail(file);
  try { await refused('reads failing while writes work'); } finally { restore(); }
  assert.deepEqual(ctx.phone.devices().map(d => d.id), [device.id], 'the paired phone is still paired');
  assert.equal((await state()).status, 200);
  fs.writeFileSync(file, '{ this is not JSON');
  assert.deepEqual(ctx.phone.devices(), [], 'a file that is not JSON reads as no phones');
  assert.equal(fs.readFileSync(`${file}.bad`, 'utf8'), '{ this is not JSON', 'and is kept beside it as phone.json.bad');
});

// ---------- the page in a made-up browser: how it keeps up with the computer ----------

const MODELS = require('../models.json').models;
const notices = n => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, kind: 'notice', text: `Notice number ${i + 1}.`, buttons: ['dismiss'] }));

function stateWith(more = {}) {
  return phoneState({
    now: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', models: MODELS, lines: [], hub: { busy: false, chat: [] },
    own: [{ id: 'o1', name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working' },
      { id: 'o2', name: 'Calendar', model: { id: 'opus', name: 'Opus' }, workspace: 'restomo', state: 'done' }],
    ...more,
  });
}

async function onlinePage(opts) {
  const page = bootPage(opts);
  await page.flush();
  page.pending('/api/phone/state')[0].answer(200, stateWith());
  await page.flush();
  assert.equal(page.p.ui.mode, 'online');
  return page;
}

// Two looks at the state: the first starts, the second starts `gap` ms later, and both wait for an answer.
async function twoLooks(page, gap = 0) {
  page.fire('online');
  await page.flush();
  page.advance(gap);
  page.streams[0].fire('change');
  await page.flush();
  return page.pending('/api/phone/state');
}

test('the page keeps the newest answer, and an older look that gives up never turns a live page Offline', async () => {
  const page = await onlinePage();
  const [a, b] = await twoLooks(page);
  b.answer(200, stateWith({ lines: notices(2) }));
  await page.flush();
  a.answer(200, stateWith({ lines: notices(1) }));
  await page.flush();
  assert.equal(page.p.ui.state.needs.length, 2, 'the older answer, which came last, did not replace the newer one');
  const [c, d] = await twoLooks(page, 1000);
  d.answer(200, stateWith({ lines: notices(2) }));
  await page.flush();
  page.advance(FETCH_LIMIT_MS - 1000);
  await page.flush();
  assert.equal(c.settled, true, 'the first look gave up after its 4 s');
  assert.deepEqual([page.p.ui.mode, page.streams[0].closed], ['online', false], 'and the page stayed online with its stream open');
  await twoLooks(page, 1000);
  page.advance(FETCH_LIMIT_MS - 1000);
  await page.flush();
  assert.equal(page.p.ui.mode, 'online', 'a newer look is on its way, so the first one giving up decides nothing');
  page.pending('/api/phone/state')[0].answer(200, stateWith());
  await page.flush();
  assert.equal(page.p.ui.mode, 'online');
});

test('the page replaces an event stream that failed for good, keeps one that is trying again by itself, and waits longer each time one is refused again', async () => {
  const page = await onlinePage();
  const [first] = page.streams;
  const look = async ms => { page.advance(ms); await page.flush(); page.pending('/api/phone/state')[0].answer(200, stateWith()); await page.flush(); };
  const refuse = stream => { stream.readyState = STREAM_CLOSED; stream.fire('error'); };
  first.fire('error');
  await look(1000);
  assert.equal(page.streams.length, 1, 'a stream that reconnects by itself is kept');
  refuse(first);
  await look(1000);
  assert.equal(page.streams.length, 2, 'a closed stream is replaced once the state answers');
  assert.deepEqual([first.closed, page.streams[1].readyState], [true, 0]);
  refuse(page.streams[1]);
  page.advance(1000);
  await page.flush();
  assert.equal(page.pending('/api/phone/state').length, 0, 'refused again: no look after 1 s');
  await look(1000);
  assert.equal(page.streams.length, 3, 'but one after 2 s');
  page.streams[2].fire('open');
  refuse(page.streams[2]);
  await look(1000);
  assert.equal(page.streams.length, 4, 'a stream that opened starts the count again');
});

test('a message sent from the page leaves the box empty, so a second tap cannot send it again', async () => {
  const page = await onlinePage();
  page.say('Is the import done?');
  await page.flush();
  const [sent] = page.pending('/api/phone/say');
  assert.deepEqual({ ...JSON.parse(sent.init.body), id: '' }, { text: 'Is the import done?', id: '' });
  sent.answer(200, { ok: true, id: 7, queued: false });
  await page.flush();
  const box = page.parts.composer.querySelector('#say-text');
  assert.deepEqual([box.value, box.disabled], ['', false]);
});

test('a working orb\'s water is drawn on every animation frame, as smooth as the screen allows', async () => {
  let draws = 0;
  const page = await onlinePage({ water: { ANGLES: [], waterBody: () => ({}), drawWater: () => { draws += 1; return []; }, drawGlow() {} } });
  draws = 0;
  for (let i = 1; i <= 12; i++) page.frame(1000 + i * FRAME_MS);
  assert.equal(draws, 12, 'one working orb, drawn on each of 12 frames');
});
