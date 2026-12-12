'use strict';
// lib/computer-ask.js: an Approve for computer use is a line in Needs you. The action waits until the person presses
// Approve or Deny (on the computer, or wherever else ctx.needs.act is pressed), the line goes away by any other road,
// Stop is pressed, or the wait runs out. Built on the real Needs you store in a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const needsLib = require('../lib/needs');
const askLib = require('../lib/computer-ask');

function rig(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-ask-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = needsLib.createStore({ file: path.join(dir, 'needs.json') });
  const needs = { list: () => store.list(), add: l => store.add(l), act: (id, b, w) => store.act(id, b, w), on: fn => store.on(fn) };
  const timers = [];
  const asks = askLib.createAsks({ needs, waitMs: 1000, newId: (() => { let n = 0; return () => `a${++n}`; })(),
    timers: { set: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clear: id => { if (timers[id - 1]) timers[id - 1].fn = null; } }, ...opts });
  return { needs, store, asks, timers };
}
const line = id => ({ kind: 'approval', orb: 'pc_one', orbName: 'Fable 2', text: 'Fable 2 wants to press "Send" in Outlook, which may send something to a person.',
  detail: 'To: Pat\nNothing happens until you press Approve.', buttons: ['approve', 'deny'], data: { computer: { ask: id } }, dedupe: `approval|computer|${id}` });
const flush = () => new Promise(r => setImmediate(r));

test('an ask adds its line and waits; Approve resolves it and the line leaves', async t => {
  const r = rig(t);
  r.asks.attach();
  const waiting = r.asks.ask(line, { key: 'fable#1', signal: new AbortController().signal });
  await flush();
  const shown = r.needs.list();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].kind, 'approval');
  assert.equal(r.asks.pending(), 1);
  assert.equal(r.needs.act(shown[0].id, 'approve').ok, true);
  assert.equal(await waiting, 'approve');
  assert.deepEqual(r.needs.list(), []);
  assert.equal(r.asks.pending(), 0);
});

test('onChange hears which orbs have an Approve waiting, each time that changes', async t => {
  const heard = [];
  const r = rig(t, { onChange: keys => heard.push([...keys].sort()) });
  r.asks.attach();
  const one = r.asks.ask(line, { key: 'fable#1', signal: new AbortController().signal });
  const two = r.asks.ask(line, { key: 'opus#1', signal: new AbortController().signal });
  await flush();
  assert.deepEqual(heard, [['fable#1'], ['fable#1', 'opus#1']]);
  assert.deepEqual([...r.asks.waiting()].sort(), ['fable#1', 'opus#1']);
  r.needs.act(r.needs.list()[0].id, 'approve');
  assert.equal(await one, 'approve');
  r.asks.cancel('opus#1');
  assert.equal(await two, 'stopped');
  assert.deepEqual(heard.slice(2), [['opus#1'], []]);
});

test('Deny, a dismiss and a line that goes some other way all say no', async t => {
  const r = rig(t);
  r.asks.attach();
  const a = r.asks.ask(line, { key: 'k', signal: new AbortController().signal });
  r.needs.act(r.needs.list()[0].id, 'deny');
  assert.equal(await a, 'deny');
  const b = r.asks.ask(line, { key: 'k', signal: new AbortController().signal });
  r.needs.act(r.needs.list()[0].id, 'dismiss');
  assert.equal(await b, 'deny');
  const c = r.asks.ask(line, { key: 'k', signal: new AbortController().signal });
  r.store.act(r.needs.list()[0].id, 'deny');               // pressed below every wrapper, as another road would
  assert.equal(await c, 'deny');
});

test('a press through a wrapper added later still reaches the ask, and an async act is followed', async t => {
  const r = rig(t);
  r.asks.attach();
  const base = r.needs.act;
  r.needs.act = (id, b, w) => Promise.resolve(base(id, b, w));
  const a = r.asks.ask(line, { key: 'k', signal: new AbortController().signal });
  await r.needs.act(r.needs.list()[0].id, 'approve');
  assert.equal(await a, 'approve');
});

test('Stop and the end of the wait take the line away and say so', async t => {
  const r = rig(t);
  r.asks.attach();
  const stop = new AbortController();
  const a = r.asks.ask(line, { key: 'k', signal: stop.signal });
  stop.abort();
  assert.equal(await a, 'stopped');
  assert.deepEqual(r.needs.list(), []);
  const b = r.asks.ask(line, { key: 'k', signal: new AbortController().signal });
  assert.equal(r.timers[r.timers.length - 1].ms, 1000);
  r.timers[r.timers.length - 1].fn();
  assert.equal(await b, 'timeout');
  assert.deepEqual(r.needs.list(), []);
  const pre = new AbortController(); pre.abort();
  assert.equal(await r.asks.ask(line, { key: 'k', signal: pre.signal }), 'stopped');
  assert.deepEqual(r.needs.list(), [], 'an ask stopped before it began shows nothing');
});

test('cancel stops every ask of one orb and leaves the others', async t => {
  const r = rig(t);
  r.asks.attach();
  const mine = r.asks.ask(line, { key: 'fable#1', signal: new AbortController().signal });
  const other = r.asks.ask(line, { key: 'fable#2', signal: new AbortController().signal });
  r.asks.cancel('fable#1');
  assert.equal(await mine, 'stopped');
  assert.equal(r.asks.pending(), 1);
  r.needs.act(r.needs.list()[0].id, 'approve');
  assert.equal(await other, 'approve');
});

test('without the Needs you list, or with a line it refuses, the ask cannot be shown', async t => {
  const none = askLib.createAsks({ needs: null });
  assert.equal(await none.ask(line, { key: 'k', signal: new AbortController().signal }), 'unavailable');
  const r = rig(t);
  r.asks.attach();
  assert.equal(await r.asks.ask(() => ({ kind: 'approval', text: 'not a sentence' }), { key: 'k', signal: new AbortController().signal }), 'unavailable');
});

// ---------- one Approve, shown on the computer and the phone (ctx.asks, lib/asks.js) ----------

const sharedLib = require('../lib/asks');
const SHARED = Object.freeze({ why: 'send', tool: 'mcp__computer__click', orb: 'pc_one', header: `Fable 2 ${String.fromCharCode(0xb7)} Fable`, color: '#2f7fe0',
  title: 'Fable 2 wants to press "Send" in Outlook', reason: 'This may send something to a person.', approve: 'Approve and send',
  box: 'It wants to press "Send" in Outlook.\nTo: pat@example.com\nButton: Send', lines: '3 lines', cut: false, phone: true });

function sharedRig(t) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-shared-')), sharedLib.ASK_DIR);
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  // A real timer the test keeps alive (the store's own is unref'd, as the app's event loop never ends).
  const shared = sharedLib.createAsks({ dir, pollMs: 5, setInterval: (fn, ms) => ({ t: setInterval(fn, ms) }), clearInterval: h => clearInterval(h.t) });
  const answered = [];
  const store = { ...shared, answer: (id, a, by) => { answered.push([id, a, by]); return shared.answer(id, a, by); } };
  return { ...rig(t, { store }), shared, answered, dir };
}
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error('waited too long'); await new Promise(res => setTimeout(res, 5)); }
};

test('an ask is raised once for the phone and shows once on the computer, under the same id', async t => {
  const r = sharedRig(t);
  r.asks.attach();
  const waiting = r.asks.ask(line, { key: 'fable#1', signal: new AbortController().signal, shared: SHARED });
  const [ask] = r.shared.list();
  assert.ok(ask, 'the phone can see it');
  assert.deepEqual([ask.why, ask.orb, ask.color, ask.box, ask.phone], ['send', 'pc_one', '#2f7fe0', SHARED.box, true]);
  const shown = r.needs.list();
  assert.equal(shown.length, 1, 'one line on the computer, not two');
  assert.equal(askLib.askIdOf(shown[0]), ask.id);
  r.needs.act(shown[0].id, 'deny');
  assert.equal(await waiting, 'deny');
});

test('Approve on the computer answers the shared ask as the computer, and clears it on the phone', async t => {
  const r = sharedRig(t);
  r.asks.attach();
  const waiting = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  const id = r.shared.list()[0].id;
  assert.equal(r.needs.act(r.needs.list()[0].id, 'approve').ok, true);
  assert.equal(await waiting, 'approve');
  assert.deepEqual(r.answered, [[id, 'approve', 'computer']]);
  assert.deepEqual(r.shared.list(), [], 'gone from the phone');
  assert.deepEqual(r.needs.list(), [], 'gone from the computer');
  await until(() => !fs.existsSync(r.dir) || fs.readdirSync(r.dir).length === 0);
});

test('Approve or Deny on the phone resolves it, and its line leaves the computer', async t => {
  const r = sharedRig(t);
  r.asks.attach();
  const yes = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  assert.deepEqual(r.shared.answer(r.shared.list()[0].id, 'approve', 'phone'), { ok: true });
  assert.equal(await yes, 'approve');
  assert.deepEqual(r.needs.list(), []);
  assert.equal(r.asks.pending(), 0);
  const no = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  r.shared.answer(r.shared.list()[0].id, 'deny', 'phone');
  assert.equal(await no, 'deny');
  assert.deepEqual(r.needs.list(), []);
  assert.deepEqual(r.shared.list(), []);
});

test('when the phone answered first, a press on the computer is refused and the phone\'s answer stands', async t => {
  const r = sharedRig(t);
  r.asks.attach();
  const waiting = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  r.shared.answer(r.shared.list()[0].id, 'deny', 'phone');
  const pressed = r.needs.act(r.needs.list()[0].id, 'approve');
  assert.equal(pressed.ok, false);
  assert.match(pressed.why, /already answered/);
  assert.equal(await waiting, 'deny');
  assert.deepEqual(r.needs.list(), []);
});

test('when the shared answer cannot be written, a press on the computer still decides, and the phone\'s copy is withdrawn', async t => {
  const r = sharedRig(t);
  const broken = askLib.createAsks({ needs: r.needs, store: { ...r.shared, answer: () => { throw new Error('The disk is full.'); } }, waitMs: 1000,
    timers: { set: () => 0, clear: () => {} } });
  broken.attach();
  const waiting = broken.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  assert.equal(r.shared.list().length, 1);
  assert.equal(r.needs.act(r.needs.list()[0].id, 'approve').ok, true);
  assert.equal(await waiting, 'approve');
  assert.deepEqual([r.needs.list(), r.shared.list()], [[], []]);
});

test('Stop, the end of the wait and a line that leaves some other way all take the ask off the phone too', async t => {
  const r = sharedRig(t);
  r.asks.attach();
  const stop = new AbortController();
  const a = r.asks.ask(line, { key: 'k', signal: stop.signal, shared: SHARED });
  stop.abort();
  assert.equal(await a, 'stopped');
  assert.deepEqual(r.shared.list(), []);
  const b = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  r.timers[r.timers.length - 1].fn();
  assert.equal(await b, 'timeout');
  assert.deepEqual(r.shared.list(), []);
  const c = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  r.store.act(r.needs.list()[0].id, 'deny');
  assert.equal(await c, 'deny');
  assert.deepEqual(r.shared.list(), []);
  const d = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: SHARED });
  r.asks.cancel('k');
  assert.equal(await d, 'stopped');
  assert.deepEqual([r.shared.list(), r.needs.list()], [[], []]);
});

test('an ask the shared store refuses still shows on the computer, and one with no line to show is not left on the phone', async t => {
  const r = sharedRig(t);
  r.asks.attach();
  const odd = r.asks.ask(line, { key: 'k', signal: new AbortController().signal, shared: { ...SHARED, why: 'launch' } });
  assert.deepEqual(r.shared.list(), []);
  assert.equal(r.needs.list().length, 1, 'the computer still asks');
  r.needs.act(r.needs.list()[0].id, 'approve');
  assert.equal(await odd, 'approve');
  assert.equal(await r.asks.ask(() => ({ kind: 'approval', text: 'not a sentence' }), { key: 'k', signal: new AbortController().signal, shared: SHARED }), 'unavailable');
  assert.deepEqual(r.shared.list(), [], 'withdrawn when its line could not be shown');
});

test('sweep takes away Approve lines an earlier start left, and close says no to what still waits', async t => {
  const r = rig(t);
  r.store.add(line('old1'));
  r.store.add({ kind: 'notice', text: 'Something else.', dedupe: 'n1' });
  r.asks.attach();
  r.asks.sweep();
  assert.deepEqual(r.needs.list().map(l => l.kind), ['notice']);
  const a = r.asks.ask(line, { key: 'k', signal: new AbortController().signal });
  r.asks.close();
  assert.equal(await a, 'stopped');
  assert.deepEqual(r.needs.list().map(l => l.kind), ['notice']);
});
