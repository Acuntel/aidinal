'use strict';
// The phone keeping itself current (web/phone-update.js, PF3): the shell is served cache first, so a new shell reaches an
// open page only through a new worker. When one takes control of a page that already had one, the page reloads itself
// once: at once when no words are held, else as soon as they are sent or emptied, with what is cheap to keep (the main
// orb's box, reply drafts, the open sheet) kept in sessionStorage. It asks the worker to look for a new shell when it
// comes back to the foreground and every 10 minutes while it is seen, and never reloads in a loop. Run under Node on a
// made-up navigator, window, document and session storage; nothing reloads for real.
const test = require('node:test');
const assert = require('node:assert/strict');
const update = require('../web/phone-update.js');

const MINUTE = 60 * 1000;

function madeUpPage({ controller = true, worker = true } = {}) {
  const listeners = { sw: {}, doc: {}, win: {} };
  const on = bag => (type, fn) => { bag[type] = [...(bag[type] || []), fn]; };
  const off = bag => (type, fn) => { bag[type] = (bag[type] || []).filter(f => f !== fn); };
  const fire = (bag, type, e = {}) => (bag[type] || []).forEach(fn => fn(e));
  const store = new Map();
  const timers = new Map();
  let next = 1, now = 50 * MINUTE, reloads = 0;
  const reg = { updates: 0, update() { this.updates += 1; return Promise.resolve(); } };
  const sw = { controller: controller ? { state: 'activated' } : null, addEventListener: on(listeners.sw), removeEventListener: off(listeners.sw) };
  const doc = { hidden: false, addEventListener: on(listeners.doc), removeEventListener: off(listeners.doc) };
  const win = {
    document: doc, navigator: worker ? { serviceWorker: sw } : {},
    location: { reload: () => { reloads += 1; } },
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    setInterval: (fn, ms) => { const id = next++; timers.set(id, { fn, ms, every: true }); return id; },
    clearInterval: id => timers.delete(id),
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, ms, every: false }); return id; },
    clearTimeout: id => timers.delete(id),
    addEventListener: on(listeners.win), removeEventListener: off(listeners.win),
  };
  const run = ms => [...timers].forEach(([id, t]) => { if (t.ms === ms) { if (!t.every) timers.delete(id); t.fn(); } });
  return {
    win, doc, sw, reg, store, timers, run,
    reloads: () => reloads,
    clock: () => now, pass: ms => { now += ms; },
    change: () => fire(listeners.sw, 'controllerchange'),
    show: () => { doc.hidden = false; fire(listeners.doc, 'visibilitychange'); },
    hide: () => { doc.hidden = true; fire(listeners.doc, 'visibilitychange'); },
    pageshow: persisted => fire(listeners.win, 'pageshow', { persisted }),
    listening: () => (listeners.sw.controllerchange || []).length + (listeners.doc.visibilitychange || []).length + (listeners.win.pageshow || []).length,
  };
}

const settle = () => new Promise(r => setImmediate(r));

test('a new worker taking over a page that had one reloads it once, keeping what is cheap to keep', () => {
  const m = madeUpPage();
  const kept = { say: 'Check the tax table', drafts: { l1: 'The second column' }, sheet: { kind: 'main', id: 'main', title: 'Main orb', tab: 'term' } };
  const u = update.createUpdater({ win: m.win, held: () => false, keep: () => kept, now: m.clock });
  m.change();
  assert.equal(m.reloads(), 1);
  assert.equal(u.pending(), true);
  assert.deepEqual(JSON.parse(m.store.get(update.KEYS.kept)), { ...kept, at: m.clock() });
  m.change();
  assert.equal(m.reloads(), 1, 'a page that is already reloading never reloads twice');
  assert.equal(u.check(), false);
});

test('the first worker to take a page that had none (a first install) reloads nothing', () => {
  const m = madeUpPage({ controller: false });
  const u = update.createUpdater({ win: m.win, held: () => false, now: m.clock });
  m.change();
  assert.equal(m.reloads(), 0, 'the page was just installed, not updated');
  assert.equal(u.pending(), false);
  m.change();
  assert.equal(m.reloads(), 1, 'a later worker is a new shell, so the page reloads');
});

test('held words wait: the reload comes once the box is sent or emptied, never while it holds them', () => {
  const m = madeUpPage();
  let held = true;
  const u = update.createUpdater({ win: m.win, held: () => held, now: m.clock });
  m.change();
  assert.equal(m.reloads(), 0, 'words in a box are never lost to a reload');
  assert.equal(u.check(), false);
  assert.equal(m.reloads(), 0);
  held = false;
  assert.equal(u.check(), true, 'the box was sent or emptied');
  assert.equal(m.reloads(), 1);
});

test('while words hold a new shell back, it looks again every second, so no missed event leaves the page old', () => {
  const m = madeUpPage();
  let held = true;
  const u = update.createUpdater({ win: m.win, held: () => held, now: m.clock });
  m.change();
  assert.equal([...m.timers.values()].filter(t => t.ms === update.HELD_MS).length, 1, 'one look waits');
  m.run(update.HELD_MS);
  assert.equal(m.reloads(), 0, 'still held');
  assert.equal([...m.timers.values()].filter(t => t.ms === update.HELD_MS).length, 1, 'and looks again');
  held = false;
  m.run(update.HELD_MS);
  assert.equal(m.reloads(), 1, 'let go, the next look reloads');
  assert.equal([...m.timers.values()].filter(t => t.ms === update.HELD_MS).length, 0);
  u.stop();
  assert.equal(m.timers.size, 0);
});

test('no loop: a page that reloaded for a new shell in the last 30 s waits out the rest of them before it reloads again', () => {
  const m = madeUpPage();
  m.store.set(update.KEYS.reloaded, String(m.clock() - 5000));
  const u = update.createUpdater({ win: m.win, held: () => false, now: m.clock });
  m.change();
  assert.equal(m.reloads(), 0, 'it reloaded 5 s ago');
  assert.equal(u.pending(), true, 'the new shell still waits');
  m.pass(update.CALM_MS);
  m.run(update.CALM_MS - 5000);
  assert.equal(m.reloads(), 1, 'once the 30 s are over it reloads, once');
  assert.equal(Number(m.store.get(update.KEYS.reloaded)), m.clock());
});

test('it asks the worker to look for a new shell when the page is seen again, back from the cache, and every 10 minutes while seen', async () => {
  const m = madeUpPage();
  const u = update.createUpdater({ win: m.win, held: () => false, now: m.clock });
  u.watch(Promise.resolve(m.reg));
  await settle();
  m.hide();
  assert.equal(m.reg.updates, 0, 'hidden, it looks for nothing');
  m.show();
  assert.equal(m.reg.updates, 1, 'back in the foreground');
  m.pageshow(false);
  assert.equal(m.reg.updates, 1, 'an ordinary load is not a page back from the cache');
  m.pageshow(true);
  assert.equal(m.reg.updates, 2, 'back from the back-forward cache');
  m.run(update.EVERY_MS);
  assert.equal(m.reg.updates, 3, 'every 10 minutes while seen');
  m.doc.hidden = true;
  m.run(update.EVERY_MS);
  assert.equal(m.reg.updates, 3, 'not while hidden');
  u.stop();
  assert.equal(m.timers.size, 0, 'stopped, it keeps no timer');
  assert.equal(m.listening(), 0, 'and no listener');
});

test('a registration that failed, or one with no update, is no fault; a phone with no worker gets an updater that does nothing', async () => {
  const m = madeUpPage();
  const u = update.createUpdater({ win: m.win, held: () => false, now: m.clock });
  u.watch(Promise.reject(new Error('no worker')));
  await settle();
  m.show();
  u.watch({});
  await settle();
  m.show();
  assert.equal(m.reg.updates, 0);
  const none = madeUpPage({ worker: false });
  const quiet = update.createUpdater({ win: none.win, held: () => false });
  assert.equal(quiet.check(), false);
  assert.equal(none.timers.size, 0, 'no worker, no timer');
  assert.equal(none.listening(), 0);
  assert.throws(() => update.createUpdater({ win: m.win }), /needs the page/);
  assert.throws(() => update.createUpdater(null), /needs the page/);
});

test('what was kept comes back once, checked, and only while it is fresh', () => {
  const m = madeUpPage();
  const at = m.clock();
  m.store.set(update.KEYS.kept, JSON.stringify({ at, say: 'Check the tax table', drafts: { l1: 'The second column', 'bad id!': 'x', l2: 7 },
    sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'term', extra: 'dropped' },
    lines: { main: '/model', pc1_x: 'git log', '../x': 'no', o2: 'y'.repeat(4001), o3: 3 } }));
  assert.deepEqual(update.takeKept(m.win, at + 1000), { say: 'Check the tax table', drafts: { l1: 'The second column' },
    sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'term' }, lines: { main: '/model', pc1_x: 'git log' } }, 'a terminal\'s box words by orb, each checked');
  assert.equal(update.takeKept(m.win, at + 1000), null, 'once');
  m.store.set(update.KEYS.kept, JSON.stringify({ at, say: 'Old words' }));
  assert.equal(update.takeKept(m.win, at + update.KEPT_MS + 1), null, 'too old to put back');
  m.store.set(update.KEYS.kept, JSON.stringify({ at, say: 'x'.repeat(5000), sheet: { kind: 'mock', id: 'l2' }, drafts: 'nonsense' }));
  assert.deepEqual(update.takeKept(m.win, at), { say: '', drafts: {}, sheet: null, lines: {} }, 'nothing that is not ours comes back');
  m.store.set(update.KEYS.kept, '{ not json');
  assert.equal(update.takeKept(m.win, at), null);
  assert.equal(update.takeKept({}, at), null, 'no session storage');
});

// ---------- in the phone page (web/phone.js), on a made-up browser ----------

const { bootPage } = require('./fixtures/phone/fake-page');
const { madeUpState } = require('./fixtures/phone/stand-ins');

// A worker that already controls the page, a session store and a reload the test counts.
function workerKit(stored = {}) {
  const listeners = [], store = new Map(Object.entries(stored));
  let reloads = 0;
  const reg = { updates: 0, update() { this.updates += 1; return Promise.resolve(); } };
  const sw = { controller: { state: 'activated' }, addEventListener: (type, fn) => { if (type === 'controllerchange') listeners.push(fn); }, register: () => Promise.resolve(reg) };
  const win = { navigator: { serviceWorker: sw }, location: { reload: () => { reloads += 1; } },
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } };
  return { win, store, reg, change: () => listeners.forEach(fn => fn({})), reloads: () => reloads };
}

async function onlineWith(k) {
  const b = bootPage({ win: k.win });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await b.flush();
  return b;
}

test('in a page: a new shell reloads it at once when nothing is held, keeping the main orb\'s box and the open sheet', async () => {
  const k = workerKit();
  const b = await onlineWith(k);
  b.tap({ act: 'main' });
  await b.flush();
  b.parts.composer.querySelector('#say-text').value = 'Half typed';
  k.change();
  assert.equal(k.reloads(), 1);
  const kept = JSON.parse(k.store.get(update.KEYS.kept));
  assert.equal(kept.say, 'Half typed');
  assert.deepEqual(kept.sheet, { kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' });
});

test('in a page: words in a sheet\'s box hold the reload until they are sent, and then it comes once', async () => {
  const k = workerKit();
  const b = await onlineWith(k);
  b.tap({ act: 'orb', orb: '0' });
  await b.flush();
  b.parts.sheet.querySelector('#tell-text').value = 'Use the second column';
  k.change();
  assert.equal(k.reloads(), 0, 'the words are still in the box');
  b.tell('o1', 'Use the second column');
  await b.flush();
  assert.equal(k.reloads(), 0, 'not while they are on their way');
  b.pending('/api/phone/say')[0].answer(200, { ok: true, id: 3, queued: false });
  await b.flush();
  assert.equal(k.reloads(), 1, 'sent, the page reloads');
  k.change();
  await b.flush();
  assert.equal(k.reloads(), 1, 'once');
});

test('in a page: an open reply holding words holds the reload; emptied, the page reloads', async () => {
  const k = workerKit();
  const b = await onlineWith(k);
  b.tap({ act: 'needs-more' });   // l1 is on the Needs you page (PX decision 2), where its reply opens
  b.tap({ act: 'open', id: 'l1', button: 'answer' });
  await b.flush();
  const box = b.parts.sheet.querySelector('form.reply input');
  box.value = 'The second';
  k.change();
  assert.equal(k.reloads(), 0);
  box.value = '';
  b.input({ form: null, value: '' });
  assert.equal(k.reloads(), 1);
});

// The person types in the main orb's box: it has the focus, and Send (the page's submit) takes the focus away.
function typeInComposer(b, text) {
  const box = b.parts.composer.querySelector('#say-text');
  box.value = text;
  box.blur = () => { b.doc.activeElement = null; };
  b.doc.activeElement = box;
  return box;
}
const submit = (b, act, input, more = {}) => b.p.app.fire('submit', { target: { dataset: { act, ...more }, querySelector: () => input }, preventDefault() {} });

test('in a page: a message to the main orb on its way holds the reload; answered, the page reloads once with an empty box, so nothing is sent twice', async () => {
  const k = workerKit();
  const b = await onlineWith(k);
  const box = typeInComposer(b, 'Send the estimate to Brady');
  k.change();
  assert.equal(k.reloads(), 0, 'held while the words are typed');
  submit(b, 'say', box);
  await b.flush();
  assert.equal(b.pending('/api/phone/say').length, 1, 'Send was tapped: the message is on its way');
  assert.equal(k.reloads(), 0, 'never while the message is on its way');
  b.advance(2 * update.HELD_MS);
  assert.equal(k.reloads(), 0, 'nor at the next looks while it waits');
  b.pending('/api/phone/say')[0].answer(200, { ok: true, id: 4, queued: false });
  await b.flush();
  assert.equal(k.reloads(), 1, 'its answer read, the page reloads once');
  assert.equal(JSON.parse(k.store.get(update.KEYS.kept)).say, '', 'the words that went do not come back in the box');
});

test('in a page: a message that could not go keeps its words for after the reload', async () => {
  const k = workerKit();
  const b = await onlineWith(k);
  const box = typeInComposer(b, 'Ship the tax fix');
  submit(b, 'say', box);
  await b.flush();
  k.change();
  assert.equal(k.reloads(), 0, 'a new worker while the message is on its way waits');
  b.pending('/api/phone/say')[0].answer(503, { error: 'Covort cannot be reached right now.' });
  await b.flush();
  assert.equal(k.reloads(), 1);
  assert.equal(JSON.parse(k.store.get(update.KEYS.kept)).say, 'Ship the tax fix', 'not sent, so its words are kept');
});

test('in a page: words that were not sent and cannot all be kept hold the reload: two failed messages, or one from a sheet (PT decision 4)', async () => {
  const k = workerKit();
  const b = await onlineWith(k);
  for (const words of ['Ship the tax fix', 'And the summary']) {
    submit(b, 'say', typeInComposer(b, words));
    await b.flush();
    b.pending('/api/phone/say')[0].answer(503, { error: 'Covort cannot be reached right now.' });
    await b.flush();
  }
  k.change();
  await b.flush();
  assert.equal(k.reloads(), 0, 'one box cannot keep two messages, so the page waits');
  b.tap({ act: 'resend', pending: 'p1' });
  await b.flush();
  b.pending('/api/phone/say')[0].answer(200, { ok: true, id: 3, queued: false });
  await b.flush();
  assert.equal(k.reloads(), 1, 'one left, kept in the empty box: the page reloads');
  assert.equal(JSON.parse(k.store.get(update.KEYS.kept)).say, 'And the summary');
  const sheet = workerKit();
  const s = await onlineWith(sheet);
  s.tap({ act: 'orb', orb: '0' });
  await s.flush();
  s.tell('o1', 'Use the second column');
  await s.flush();
  s.pending('/api/phone/say')[0].answer(503, { error: 'Covort cannot be reached right now.' });
  await s.flush();
  sheet.change();
  await s.flush();
  assert.equal(sheet.reloads(), 0, 'a sheet\'s words have no box kept for them, so the page waits');
});

test('in a page: a pairing code, a Yes and an Approve on their way each hold the reload until their answer is read', async () => {
  const k = workerKit();
  const b = bootPage({ win: k.win });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(401, { error: 'Pair this phone first.' });
  await b.flush();
  submit(b, 'pair', { value: '123 456', blur() {} });
  await b.flush();
  k.change();
  assert.equal(k.reloads(), 0, 'the code is on its way');
  b.pending('/api/phone/pair')[0].answer(200, { ok: true });
  await b.flush();
  assert.equal(k.reloads(), 1, 'paired, then the new shell');
  for (const [tap, route] of [[{ act: 'send', id: 'l3', button: 'yes' }, '/api/phone/needs/l3'], [{ act: 'ask', id: 'a1', answer: 'approve' }, '/api/phone/asks/a1']]) {
    const kit = workerKit();
    const page = await onlineWith(kit);
    page.tap(tap);
    await page.flush();
    kit.change();
    assert.equal(kit.reloads(), 0, `${route} is on its way`);
    page.pending(route)[0].answer(200, { ok: true });
    await page.flush();
    assert.equal(kit.reloads(), 1, `${route} answered`);
  }
});

test('in a page: what was kept comes back after the reload: the open sheet and the main orb\'s words', async () => {
  const k = workerKit({ [update.KEYS.kept]: JSON.stringify({ at: Date.now(), say: 'Half typed', drafts: { l1: 'The second' }, sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' } }) });
  const b = await onlineWith(k);
  assert.deepEqual(b.p.ui.sheet, { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' });
  assert.deepEqual(b.p.ui.drafts, { l1: 'The second' });
  assert.equal(b.parts.composer.querySelector('#say-text').value, 'Half typed');
  assert.equal(k.store.has(update.KEYS.kept), false, 'taken once');
  assert.equal(k.reloads(), 0);
  await b.flush();
  assert.equal(k.reg.updates, 0, 'nothing looks for a shell until the page is seen again');
});

// ---------- a page from before PF3, which cannot reload itself (web/phone-sw.js) ----------

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sw = require('../web/phone-sw.js');

const ORIGIN = 'https://pc.example.com';
const WORKER_FILE = path.join(__dirname, '..', 'web', 'phone-sw.js');
const WORKER = fs.readFileSync(WORKER_FILE, 'utf8');

test('an old page is reloaded only when it is not seen, or when it looks again after a quiet gap; never on the first look the worker hears of', () => {
  const now = 100 * MINUTE;
  assert.equal(sw.nudgeNow({ last: 0, now, hidden: false }), false, 'its first look: it may be in use');
  assert.equal(sw.nudgeNow({ last: now - MINUTE, now, hidden: false }), false, 'it looked a minute ago, as a page that is seen does');
  assert.equal(sw.nudgeNow({ last: now - sw.QUIET_MS, now, hidden: false }), true, 'it was away: nothing is being typed in it');
  assert.equal(sw.nudgeNow({ last: 0, now, hidden: true }), true, 'not seen, nobody types in it');
  assert.ok(sw.QUIET_MS > MINUTE + 4000, 'longer than an old page\'s slow look and its 4 s limit');
  for (const bad of [null, {}, { last: 'x', now }, { last: now - sw.QUIET_MS, now: NaN }]) assert.equal(sw.nudgeNow(bad), false, JSON.stringify(bad));
});

// IndexedDB as the worker uses it: one store, kept across the worker's runs, each request answered on a later turn.
function madeUpIndexedDb() {
  const data = new Map();
  const soon = fn => setImmediate(fn);
  function transaction() {
    const tx = { busy: 0 };
    const end = () => soon(() => { if (!tx.busy && !tx.ended && tx.oncomplete) { tx.ended = true; tx.oncomplete(); } });
    tx.objectStore = () => ({
      get(key) { const r = {}; tx.busy += 1; soon(() => { r.result = data.get(key); tx.busy -= 1; if (r.onsuccess) r.onsuccess(); end(); }); return r; },
      put(value, key) { data.set(key, JSON.parse(JSON.stringify(value))); return {}; },
    });
    end();
    return tx;
  }
  return { data, open() { const req = {}; soon(() => { req.result = { close() {}, transaction }; req.onsuccess(); }); return req; } };
}

// The real worker in a made-up worker scope: one phone window whose looks carry no mark, a clock the test moves, and
// the pages it reloads.
function oldPageWorker(db, clock, client) {
  const listeners = {}, waits = [];
  const self = { location: { origin: ORIGIN }, addEventListener: (type, fn) => { listeners[type] = fn; },
    clients: { get: id => Promise.resolve(id === client.id ? client : null), claim: () => Promise.resolve() }, skipWaiting: () => Promise.resolve() };
  vm.runInNewContext(WORKER, { self, URL, AbortController, setTimeout, clearTimeout, indexedDB: db, Date: { now: () => clock.now },
    Response: class { constructor(body, o) { this.status = o && o.status; } }, caches: { open: async () => ({ match: async () => null }), keys: async () => [] }, fetch: async () => ({ ok: false }) },
  { filename: WORKER_FILE });
  return async function look() {
    listeners.fetch({ clientId: client.id, request: { url: `${ORIGIN}/api/phone/state`, method: 'GET', mode: 'cors', headers: { get: () => null } },
      waitUntil: p => waits.push(p), respondWith() {} });
    await Promise.all(waits);
  };
}

test('the worker reloads an old page at its first look after a quiet gap, also after the browser stopped and restarted the worker', async () => {
  const db = madeUpIndexedDb(), clock = { now: 500 * MINUTE }, navigated = [];
  const client = { id: 'c1', type: 'window', url: `${ORIGIN}/phone`, visibilityState: 'visible', navigate: u => { navigated.push(u); return Promise.resolve(client); } };
  const first = oldPageWorker(db, clock, client);
  await first();
  assert.deepEqual(navigated, [], 'its first look: the person may be typing a reply');
  clock.now += MINUTE;
  await first();
  assert.deepEqual(navigated, [], 'a page that is seen looks once a minute');
  clock.now += 2 * sw.QUIET_MS;
  const restarted = oldPageWorker(db, clock, client);
  await restarted();
  assert.deepEqual(navigated, [`${ORIGIN}/phone`], 'back from a quiet gap, it is reloaded once, though the worker was started again');
  clock.now += 2 * sw.QUIET_MS;
  await restarted();
  assert.equal(navigated.length, 1, 'never twice by one worker');
  assert.deepEqual(Object.keys(db.data.get(sw.LOOKS_KEY)), ['c1'], 'each page\'s last look is kept, by its id only');
});

test('the worker reloads an old page that is not seen at its first look, and never a page that is not the phone\'s', async () => {
  const db = madeUpIndexedDb(), clock = { now: 500 * MINUTE }, navigated = [];
  const hidden = { id: 'c2', type: 'window', url: `${ORIGIN}/phone`, visibilityState: 'hidden', navigate: u => { navigated.push(u); return Promise.resolve(null); } };
  await oldPageWorker(db, clock, hidden)();
  assert.deepEqual(navigated, [`${ORIGIN}/phone`]);
  const other = { ...hidden, id: 'c3', url: `${ORIGIN}/viewer` };
  await oldPageWorker(db, clock, other)();
  assert.equal(navigated.length, 1, 'only the phone page');
  const broken = { open() { throw new Error('no IndexedDB'); } };
  const seen = { ...hidden, id: 'c4', visibilityState: 'visible' };
  const run = oldPageWorker(broken, clock, seen);
  await run();
  clock.now += 2 * sw.QUIET_MS;
  await run();
  assert.equal(navigated.length, 1, 'with no store to know the gap by, a page that is seen waits for its next cold open');
  const closing = { open() { const req = {}; setImmediate(() => { req.result = { close() {}, transaction() { throw new Error('The database is closing.'); } }; req.onsuccess(); }); return req; } };
  const late = oldPageWorker(closing, clock, { ...seen, id: 'c5' });
  await late();
  clock.now += 2 * sw.QUIET_MS;
  await late();
  assert.equal(navigated.length, 1, 'a store that fails mid-way answers too, so the worker is never held');
});