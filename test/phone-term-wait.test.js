'use strict';
// What the phone terminal waits for (PX decision 4; PY decision 3 answers it in the terminal itself, with a tap or a swipe,
// and shows the picker keys only when its picker cannot be read): an orb's terminal stream (lib/phone-orbs.js) says what that orb waits
// for that only a key answers, as a wait event: 'keys' (a menu or a permission), 'picker' (a picker, such as the one
// /model opens) or 'auth' (the main orb's sign-in), and '' once that wait ends. Nothing is said while nothing waits, so
// a stream starts with its replay as before; a fresh replay (a slow phone caught up) is followed by the wait again. The
// wait is looked at when the bus says an orb's status or the main orb changed, and at every watch besides. Your own
// orbs and the main orb only, as the stream itself. The listener runs on port 0 with made-up orbs, phones and terminals.
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { phoneCtx, startServer, pairPhone, addOrb, sats } = require('./fixtures/phone/stand-ins');
const { openTerm, fakeTap, mainHub } = require('./fixtures/phone/orb-routes');
const { createTermTaps } = require('../lib/term-taps');
const orbs = require('../lib/phone-orbs');

const T0 = 1_700_000_000_000;
const ORB = 'sampc1_estimates';
const waits = s => s.events.filter(x => x.event === 'wait').map(x => x.data.wait);

// One of Sam's orbs with a running terminal whose status says what it is doing, and the taps that hear it.
function withOrb(t, status = {}, more = {}) {
  const ctx = phoneCtx(t, more);
  const made = addOrb(ctx, { model: 'fable', orbId: ORB, status: { name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working',
    sats: sats(0, 0, 0, 0), at: 1, ...status } });
  const rec = { ...made, term: {}, startedAt: T0, grid: { cols: 72, rows: 20 } };
  ctx.orbs.set(rec.key, rec);
  const taps = createTermTaps({ bus: ctx.bus });
  t.after(() => taps.close());
  ctx.bus.emit('term-data', rec, 'Welcome\r\n> ');
  return { ctx, rec, taps };
}

// The orb's status file says something new; the bus tells, as the status part does when the state it shows changes.
function setStatus(ctx, rec, status, tell = true) {
  const file = path.join(rec.dir, 'status.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...status }));
  if (tell) ctx.bus.emit('status', rec, String(status.state || 'working'));
}

test('keyWaitOf: keys for a menu or a permission, picker for a picker, nothing for a question asked in words', () => {
  assert.equal(orbs.keyWaitOf({ state: 'keys' }), 'keys');
  assert.equal(orbs.keyWaitOf({ state: 'working', waiting: 'keys' }), 'keys');
  assert.equal(orbs.keyWaitOf({ state: 'question', waiting: 'question', options: ['Opus', 'Sonnet'] }), 'picker');
  assert.equal(orbs.keyWaitOf({ state: 'question', waiting: 'question', options: [], local: { ask: { id: 'a1', kind: 'picker' } } }), 'picker');
  assert.equal(orbs.keyWaitOf({ state: 'question', waiting: 'question', options: [] }), '', 'a question asked in words takes words, so no keys');
  assert.equal(orbs.keyWaitOf({ state: 'working', local: { keysAt: 5, turnAt: 1, inFlight: { c1: { t: 2 } } } }), 'keys', 'a dialog that may still be up');
  assert.equal(orbs.keyWaitOf({ state: 'done' }), '');
  assert.equal(orbs.keyWaitOf(null), '');
  assert.equal(orbs.keyWaitOf('keys'), '');
});

test('your own orb: a menu that waits is said right after the replay, and its end when the bus says the status changed', async t => {
  const { ctx, rec, taps } = withOrb(t, { state: 'keys', waiting: 'keys' });
  const { port } = await startServer(t, ctx, { taps });
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: ORB, cookie });
  await s.waitFor(e => e.some(x => x.event === 'wait'), 'the wait');
  assert.deepEqual(s.events.filter(x => x.event !== 'retry').map(x => x.event), ['replay', 'wait'], 'the replay, then what it waits for');
  assert.deepEqual(waits(s), ['keys']);
  setStatus(ctx, rec, { state: 'working', waiting: null });
  await s.waitFor(e => e.filter(x => x.event === 'wait').length === 2, 'the wait to end');
  assert.deepEqual(waits(s), ['keys', '']);
  setStatus(ctx, rec, { state: 'question', waiting: 'question', options: ['claude-opus-5-6', 'claude-sonnet-5-6'] });
  await s.waitFor(e => e.filter(x => x.event === 'wait').length === 3, 'the picker');
  assert.deepEqual(waits(s), ['keys', '', 'picker']);
  ctx.bus.emit('status', rec, 'question');
  ctx.bus.emit('status', { ...rec, orbId: 'sampc2_other' }, 'working');
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(waits(s), ['keys', '', 'picker'], 'the same wait is said once; another orb\'s status says nothing here');
  s.close();
  await s.ended;
});

test('an orb that waits for nothing says nothing after its replay, so the stream begins as it always did', async t => {
  const { ctx, taps } = withOrb(t);
  const { port } = await startServer(t, ctx, { taps });
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: ORB, cookie });
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(waits(s), []);
  s.close();
  await s.ended;
});

test('a wait the bus did not tell of is found at the next watch', async t => {
  const { ctx, rec, taps } = withOrb(t);
  const { port } = await startServer(t, ctx, { taps, watchMs: 40 });
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: ORB, cookie });
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  setStatus(ctx, rec, { state: 'question', waiting: 'question', options: ['Yes', 'No'] }, false);
  await s.waitFor(e => e.some(x => x.event === 'wait'), 'the watch to find the picker');
  assert.deepEqual(waits(s), ['picker']);
  s.close();
  await s.ended;
});

test('the main orb: its picker, its sign-in and a key it waits for are said, a question in words is not, and the bus says when it changed', async t => {
  const tap = fakeTap({ data: 'Main orb ready\r\n> ', startedAt: T0 });
  const { ctx } = withOrb(t);
  let waiting = 'picker';
  ctx.hub = { ...mainHub({ tap }), state: () => ({ busy: false, space: 'restomo', view: 'everyone', waiting, running: true }) };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: 'main', cookie });
  await s.waitFor(e => e.some(x => x.event === 'wait'), 'the picker');
  const said = async (now, count) => { waiting = now; ctx.bus.emit('main-orb'); await s.waitFor(e => e.filter(x => x.event === 'wait').length === count, `the main orb ${now || 'free'}`); };
  await said('', 2);
  await said('auth', 3);
  await said('keys', 4);
  waiting = 'question';
  ctx.bus.emit('main-orb');
  await s.waitFor(e => e.filter(x => x.event === 'wait').length === 5, 'a question in words: no keys');
  assert.deepEqual(waits(s), ['picker', '', 'auth', 'keys', '']);
  s.close();
  await s.ended;
});

test('a main orb whose state cannot be read waits for nothing, and says why once', async t => {
  const tap = fakeTap({ data: '> ', startedAt: T0 });
  const lines = [];
  const { ctx } = withOrb(t);
  ctx.hub = { ...mainHub({ tap }), state: () => { throw new Error('the session file is busy'); } };
  const { port } = await startServer(t, ctx, { report: line => lines.push(line) });
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: 'main', cookie });
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  ctx.bus.emit('main-orb');
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(waits(s), []);
  assert.deepEqual(lines.filter(l => /waits for/.test(l)), ['The phone could not read what the main orb waits for (the session file is busy).'], 'said once');
  s.close();
  await s.ended;
});

test('the bus is heard only while a terminal stream is open', async t => {
  const { ctx, taps } = withOrb(t, { state: 'keys', waiting: 'keys' });
  const on = ctx.bus.on.bind(ctx.bus);
  const live = new Set();
  ctx.bus.on = (event, fn) => { const off = on(event, fn); const mark = `${event}:${live.size}:${Math.random()}`; live.add(mark); return () => { live.delete(mark); off(); }; };
  const { port } = await startServer(t, ctx, { taps });
  const before = live.size;
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: ORB, cookie });
  await s.waitFor(e => e.some(x => x.event === 'wait'), 'the wait');
  assert.equal(live.size - before, 2, 'status and main-orb, while the stream is open');
  s.close();
  await s.ended;
  await new Promise(r => setTimeout(r, 60));
  assert.equal(live.size, before, 'let go once the last stream closed');
});

test('a Claude Code that ended waits for nothing; started again, the stream says its wait afresh, as the phone forgot it', async t => {
  const { ctx, rec, taps } = withOrb(t, { state: 'keys', waiting: 'keys' });
  const { port } = await startServer(t, ctx, { taps, watchMs: 40 });
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: ORB, cookie });
  await s.waitFor(e => e.some(x => x.event === 'wait'), 'the wait');
  const ended = { ...rec, term: null };
  ctx.orbs.set(rec.key, ended);
  ctx.bus.emit('term-exit', ended, 0);
  await s.waitFor(e => e.some(x => x.event === 'exit'), 'the exit');
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(waits(s), ['keys'], 'its status still says keys, but an orb with no terminal waits for nothing, and the phone cleared the keys itself');
  const again = { ...rec, startedAt: T0 + 5000 };
  ctx.orbs.set(rec.key, again);
  ctx.bus.emit('term-data', again, 'again\r\n');
  await s.waitFor(e => e.filter(x => x.event === 'wait').length === 2, 'the wait said afresh after the start');
  assert.deepEqual(s.events.filter(x => ['started', 'wait', 'exit'].includes(x.event)).map(x => x.event), ['wait', 'exit', 'started', 'wait']);
  s.close();
  await s.ended;
});

test('the main orb not running waits for nothing', async t => {
  const tap = fakeTap({ data: '> ', startedAt: T0 });
  const { ctx } = withOrb(t);
  ctx.hub = { ...mainHub({ tap }), state: () => ({ busy: false, waiting: 'picker', running: false }) };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = await openTerm(port, { orb: 'main', cookie });
  await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(waits(s), []);
  s.close();
  await s.ended;
});
