'use strict';
// The terminal stream's meter event (TC decision 12, C12): only a stream opened with ?meter=1 (a touch screen's Terminal
// tab) hears it; every other stream hears exactly the events it always did. It carries lib/phone-meter.js's payload,
// the four facts of the phone's status line or why there are none, and is sent only when that payload changed: after
// each replay (after its wait), on started, on exit, when the bus names the orb, at every watch, and at most once every
// 300 ms of terminal data (the status line command writes meter.json before Claude Code prints the footer). Your own
// orbs and the main orb only; a teammate is still refused. The listener runs on port 0 with made-up orbs, phones,
// terminals and meters; a stand-in rig with hand-moved timers pins the throttle, the resync and an end inside it.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const test = require('node:test');
const assert = require('node:assert/strict');
const { phoneCtx, startServer, pairPhone, addOrb, sats } = require('./fixtures/phone/stand-ins');
const { openTerm, fakeTap, mainHub } = require('./fixtures/phone/orb-routes');
const { createTermTaps } = require('../lib/term-taps');
const launch = require('../lib/launch');
const orbs = require('../lib/phone-orbs');

const T0 = 1_700_000_000_000;
const ORB = 'sampc1_estimates';
const QUERY = '?meter=1';
const QUIET_MS = 150;
const meters = s => s.events.filter(x => x.event === 'meter').map(x => x.data);
const pause = ms => new Promise(r => setTimeout(r, ms));
const LIVE = Object.freeze({ v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });

function writeMeter(dir, more = {}) {
  const meter = { v: 1, at: Date.now(), model: 'Opus 5.6', modelId: 'claude-opus-5-6', tokens: { in: 150000, out: 1348 }, effort: 'xhigh', contextPct: 15,
    costUsd: 0.42, limits: { five_hour: { used_percentage: 12 } }, ...more };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meter.json'), JSON.stringify(meter) + '\n');
  return path.join(dir, 'meter.json');
}

// One of Sam's orbs with a running terminal, its meter written by this start, and the taps that hear it.
function withOrb(t, { status = {}, meter = {} } = {}) {
  const ctx = phoneCtx(t);
  const made = addOrb(ctx, { model: 'fable', orbId: ORB, status: { name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working',
    sats: sats(0, 0, 0, 0), at: 1, ...status } });
  const rec = { ...made, term: {}, startedAt: T0, grid: { cols: 46, rows: 34 } };
  ctx.orbs.set(rec.key, rec);
  const taps = createTermTaps({ bus: ctx.bus });
  t.after(() => taps.close());
  ctx.bus.emit('term-data', rec, 'Welcome\r\n');
  const file = meter === null ? path.join(rec.dir, 'meter.json') : writeMeter(rec.dir, meter);
  return { ctx, rec, taps, file };
}

async function open(t, ctx, opts = {}) {
  const { port } = await startServer(t, ctx, opts);
  const { cookie } = await pairPhone(ctx, port);
  return { port, cookie };
}

test('no meter event without ?meter=1, whatever happens on the terminal, so every stream that did not ask hears what it always did', async t => {
  const { ctx, rec, taps, file } = withOrb(t);
  const { port, cookie } = await open(t, ctx, { taps, watchMs: 40 });
  for (const query of ['', '?meter=0', '?meter=yes']) {
    const s = await openTerm(port, { orb: ORB, cookie, query });
    await s.waitFor(e => e.some(x => x.event === 'replay'), 'the replay');
    writeMeter(rec.dir, { contextPct: 40 });
    ctx.bus.emit('term-data', rec, 'more\r\n');
    ctx.bus.emit('status', rec, 'working');
    await pause(QUIET_MS * 3);
    assert.deepEqual(meters(s), [], `${query || 'no query'} hears no meter`);
    s.close();
    await s.ended;
  }
  assert.ok(fs.existsSync(file));
});

test('with ?meter=1 the meter follows the replay and its wait, with the four facts and nothing else', async t => {
  const { ctx, taps } = withOrb(t, { status: { state: 'keys', waiting: 'keys' } });
  const { port, cookie } = await open(t, ctx, { taps });
  const s = await openTerm(port, { orb: ORB, cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the meter');
  assert.deepEqual(s.events.filter(x => x.event !== 'retry').map(x => x.event), ['replay', 'wait', 'meter'], 'the replay, what it waits for, then the meter');
  assert.deepEqual(meters(s), [LIVE]);
  const raw = JSON.stringify(s.events.find(x => x.event === 'meter').data);
  ['cost', 'limit', 'modelId', '$', '@', ':\\'].forEach(bad => assert.ok(!raw.includes(bad), `the meter holds ${bad}`));
  s.close();
  await s.ended;
});

test('a new meter reaches the phone through the terminal\'s data, with no watch to find it', async t => {
  const { ctx, rec, taps } = withOrb(t);
  const { port, cookie } = await open(t, ctx, { taps, watchMs: 600000 });
  const s = await openTerm(port, { orb: ORB, cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the first meter');
  // a size of its own: Windows stamps a file's time at the clock's tick (about 15 ms), and the status line command runs at
  // most every 300 ms, but this test writes twice within a tick
  writeMeter(rec.dir, { tokens: { in: 160000, out: 2000 }, contextPct: 16.5 });
  const sent = Date.now();
  ctx.bus.emit('term-data', rec, '\x1b[33;3H  Opus 5.6  162.0k tokens\r\n');
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 2, 'the meter after the footer\'s redraw', 3000);
  assert.ok(Date.now() - sent < 3000, 'well inside a watch');
  assert.deepEqual(meters(s)[1], { ...LIVE, tokens: 162000, context: 16.5 });
  s.close();
  await s.ended;
});

test('a new effort or context with no terminal data is found at the next watch; a touch alone sends nothing', async t => {
  const { ctx, rec, taps, file } = withOrb(t);
  const { port, cookie } = await open(t, ctx, { taps, watchMs: 40 });
  const s = await openTerm(port, { orb: ORB, cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the first meter');
  const now = new Date(Date.now() + 1000);
  fs.utimesSync(file, now, now);
  await pause(QUIET_MS * 2);
  assert.equal(meters(s).length, 1, 'the same facts are not sent again');
  writeMeter(rec.dir, { effort: 'max' });
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 2, 'the watch to find the new effort');
  assert.deepEqual(meters(s)[1], { ...LIVE, effort: 'max' });
  s.close();
  await s.ended;
});

test('a new start says none until its own Claude Code reports, then live; an exit says stopped', async t => {
  const { ctx, rec, taps, file } = withOrb(t);
  const { port, cookie } = await open(t, ctx, { taps, watchMs: 40 });
  const s = await openTerm(port, { orb: ORB, cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the first meter');
  ctx.bus.emit('term-exit', rec, 0);
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 2, 'stopped');
  assert.deepEqual(meters(s)[1], { v: 1, live: false, why: 'stopped' });
  assert.deepEqual(s.events.filter(x => ['exit', 'meter'].includes(x.event)).map(x => x.event).slice(-2), ['exit', 'meter'], 'said after the exit');
  const startedAt = Date.now() + 60000;
  const again = { ...rec, startedAt };
  ctx.orbs.set(rec.key, again);
  ctx.bus.emit('term-data', again, 'again\r\n');
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 3, 'none after the start');
  assert.deepEqual(meters(s)[2], { v: 1, live: false, why: 'none' }, 'the meter on disk is the last start\'s');
  const reported = new Date(startedAt + 500);
  fs.utimesSync(file, reported, reported);
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 4, 'live once this start reported');
  assert.deepEqual(meters(s)[3], LIVE);
  s.close();
  await s.ended;
});

test('a meter from before this start is none, and off when Covort\'s status line is off', async t => {
  const { ctx, taps, file } = withOrb(t);
  const old = new Date(T0 - 1000);
  fs.utimesSync(file, old, old);
  const { port, cookie } = await open(t, ctx, { taps, watchMs: 40 });
  const s = await openTerm(port, { orb: ORB, cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the meter');
  assert.deepEqual(meters(s), [{ v: 1, live: false, why: 'none' }]);
  ctx.config = { ...ctx.config, orb: { ...ctx.config.orb, statusLine: false } };
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 2, 'off');
  assert.deepEqual(meters(s)[1], { v: 1, live: false, why: 'off' });
  s.close();
  await s.ended;
});

test('the bus naming the orb looks again; another orb\'s status does not', async t => {
  const { ctx, rec, taps } = withOrb(t);
  const { port, cookie } = await open(t, ctx, { taps, watchMs: 600000 });
  const s = await openTerm(port, { orb: ORB, cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the first meter');
  writeMeter(rec.dir, { contextPct: 22.5 });
  ctx.bus.emit('status', { ...rec, orbId: 'sampc2_other' }, 'working');
  await pause(QUIET_MS);
  assert.equal(meters(s).length, 1, 'another orb\'s status says nothing here');
  ctx.bus.emit('status', rec, 'working');
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 2, 'the status naming this orb');
  assert.equal(meters(s)[1].context, 22.5);
  s.close();
  await s.ended;
});

test('the main orb\'s meter comes from its own folder; a teammate\'s terminal is still refused', async t => {
  const tap = fakeTap({ data: 'Main orb ready\r\n', startedAt: T0 });
  const { ctx, taps } = withOrb(t);
  ctx.hub = mainHub({ tap });
  writeMeter(launch.mainOrbDir(ctx.dataDir), { model: 'Sonnet 5', modelId: 'claude-sonnet-5', tokens: { in: 800, out: 12 }, effort: 'high', contextPct: 0.4 });
  const { port, cookie } = await open(t, ctx, { taps });
  const s = await openTerm(port, { orb: 'main', cookie, query: QUERY });
  await s.waitFor(e => e.some(x => x.event === 'meter'), 'the main orb\'s meter');
  assert.deepEqual(meters(s), [{ v: 1, live: true, model: 'Sonnet 5', tokens: 812, effort: 'high', context: 0.4 }]);
  tap.emit('exit', { code: 0 });
  await s.waitFor(e => e.filter(x => x.event === 'meter').length === 2, 'stopped');
  assert.deepEqual(meters(s)[1], { v: 1, live: false, why: 'stopped' });
  s.close();
  await s.ended;
  const theirs = await openTerm(port, { orb: ORB, cookie, query: '?owner=brady&meter=1' });
  assert.deepEqual([theirs.status, theirs.json.error], [403, 'A teammate\'s terminal stays on their computer.']);
});

test('the main orb before it has a terminal: one replay and no meter', async t => {
  const { ctx, taps } = withOrb(t);
  ctx.hub = mainHub({ tap: null });
  writeMeter(launch.mainOrbDir(ctx.dataDir));
  const { port, cookie } = await open(t, ctx, { taps });
  const none = await openTerm(port, { orb: 'main', cookie, query: QUERY });
  await none.ended;
  assert.deepEqual(none.events.map(x => x.event), ['retry', 'replay']);
});

// ---------- a stand-in rig: the routes made by hand, their timers moved by the test ----------

function fakeRes() {
  const res = new EventEmitter();
  return Object.assign(res, {
    written: [], writableLength: 0, writableEnded: false, status: 0,
    writeHead(status) { res.status = status; },
    write(text, cb) { res.written.push(text); if (typeof cb === 'function') cb(); return true; },
    end() { res.writableEnded = true; },
  });
}
const eventsIn = res => res.written.join('').split('\n\n').filter(b => /^event: /m.test(b))
  .map(b => ({ event: /^event: (.+)$/m.exec(b)[1], data: JSON.parse(/^data: (.+)$/m.exec(b)[1]) }));

function rig(t, { query = 'meter=1' } = {}) {
  const ctx = phoneCtx(t);
  const rec = { id: 'fable', key: 'fable#1', orbId: ORB, dir: path.join(ctx.dataDir, 'orbs', ORB), term: {}, startedAt: T0 };
  ctx.orbs.set(rec.key, rec);
  writeMeter(rec.dir);
  let next = 1, timers = new Map();
  const tap = fakeTap({ data: '> ', startedAt: T0 });
  const routes = orbs.createOrbRoutes({
    ctx, send: () => {}, origins: () => [], stateFor: () => ({}), taps: { tap: () => tap }, highWater: 100,
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => { timers.delete(id); },
    setInterval: () => next++, clearInterval: () => {},
  });
  t.after(() => routes.close());
  const req = Object.assign(new EventEmitter(), { headers: {} });
  const res = fakeRes();
  routes.term({ req, res, query: new URLSearchParams(query), route: { name: 'orbTerm', orb: ORB }, device: { id: 'd1' } });
  const meterTimers = () => [...timers].filter(([, x]) => x.ms === 300);
  const fire = () => meterTimers().forEach(([id, x]) => { timers.delete(id); x.fn(); });
  return { ctx, rec, tap, req, res, routes, timers, meterTimers, fire };
}

test('terminal data looks at the meter at most once every 300 ms, through one timer per stream', t => {
  const r = rig(t);
  assert.equal(eventsIn(r.res).filter(x => x.event === 'meter').length, 1, 'the meter after the replay');
  ['a', 'b', 'c', 'd'].forEach(p => r.tap.emit('data', `${p}\r\n`));
  assert.equal(r.meterTimers().length, 1, 'many pieces, one look');
  writeMeter(r.rec.dir, { contextPct: 31.5 });   // a size of its own: both writes may share one tick of Windows' file clock
  r.fire();
  assert.deepEqual(eventsIn(r.res).filter(x => x.event === 'meter').map(x => x.data.context), [15, 31.5]);
  r.tap.emit('data', 'e\r\n');
  assert.equal(r.meterTimers().length, 1, 'the next piece arms the next look');
  r.fire();
  assert.equal(eventsIn(r.res).filter(x => x.event === 'meter').length, 2, 'nothing changed, nothing sent');
});

test('a stream that did not ask arms no meter timer and writes no meter', t => {
  const r = rig(t, { query: '' });
  r.tap.emit('data', 'a\r\n');
  assert.equal(r.meterTimers().length, 0);
  assert.deepEqual(eventsIn(r.res).map(x => x.event), ['replay', 'data']);
});

test('a stream ended inside the 300 ms writes nothing after, and its timer is cleared', t => {
  const r = rig(t);
  r.tap.emit('data', 'a\r\n');
  assert.equal(r.meterTimers().length, 1);
  const before = r.res.written.length;
  r.req.emit('close');
  assert.equal(r.meterTimers().length, 0, 'the end clears the timer');
  writeMeter(r.rec.dir, { contextPct: 50 });
  r.tap.emit('data', 'b\r\n');
  assert.equal(r.meterTimers().length, 0, 'an ended stream arms nothing');
  assert.equal(r.res.written.length, before, 'and writes nothing');
});

test('a resync after a slow phone catches up sends the meter again with its fresh replay', t => {
  const r = rig(t);
  assert.equal(eventsIn(r.res).filter(x => x.event === 'meter').length, 1);
  r.res.writableLength = 500;
  r.tap.emit('data', 'dropped\r\n');
  r.res.writableLength = 0;
  r.res.emit('drain');
  assert.deepEqual(eventsIn(r.res).map(x => x.event).slice(-2), ['replay', 'meter'], 'the replay, then the same meter again');
  assert.deepEqual(eventsIn(r.res).filter(x => x.event === 'meter').map(x => x.data), [LIVE, LIVE]);
});

test('a started event resets the run: none for a meter older than the start', t => {
  const r = rig(t);
  r.tap.emit('started', { startedAt: Date.now() + 60000 });
  const said = eventsIn(r.res);
  assert.deepEqual(said.map(x => x.event).slice(-2), ['started', 'meter']);
  assert.deepEqual(said.slice(-1)[0].data, { v: 1, live: false, why: 'none' });
});
