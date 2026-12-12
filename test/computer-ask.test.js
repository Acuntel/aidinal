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
