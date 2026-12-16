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
    sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'term', extra: 'dropped' } }));
  assert.deepEqual(update.takeKept(m.win, at + 1000), { say: 'Check the tax table', drafts: { l1: 'The second column' },
    sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'term' } });
  assert.equal(update.takeKept(m.win, at + 1000), null, 'once');
  m.store.set(update.KEYS.kept, JSON.stringify({ at, say: 'Old words' }));
  assert.equal(update.takeKept(m.win, at + update.KEPT_MS + 1), null, 'too old to put back');
  m.store.set(update.KEYS.kept, JSON.stringify({ at, say: 'x'.repeat(5000), sheet: { kind: 'mock', id: 'l2' }, drafts: 'nonsense' }));
  assert.deepEqual(update.takeKept(m.win, at), { say: '', drafts: {}, sheet: null }, 'nothing that is not ours comes back');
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
  b.tap({ act: 'open', id: 'l1', button: 'answer' });
  await b.flush();
  const box = b.parts.needs.querySelector('form.reply input');
  box.value = 'The second';
  k.change();
  assert.equal(k.reloads(), 0);
  box.value = '';
  b.input({ form: null, value: '' });
  assert.equal(k.reloads(), 1);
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