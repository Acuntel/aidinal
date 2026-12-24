'use strict';
// lib/restart-all.js (PXR, Sam 2026-12-24): the plan and the steps of Restart all terminals, with no ctx. Made-up
// terminals stand in for the orbs and the main orb; admit and restart only record what they were asked, and the
// clock moves by hand. Nothing starts a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const ra = require('../lib/restart-all.js');
const { isFullSentence } = require('../lib/copy.js');

const T0 = 1767000000000;

/** An engine over made-up terminals: each {key, name, main?, running, midTurn}. */
function rig(list, over = {}) {
  const clock = { now: T0 };
  const calls = { admit: [], restart: [], failed: [], waiting: [], views: [] };
  const terms = new Map(list.map(t => [t.key, { main: false, running: true, midTurn: false, ...t }]));
  const engine = ra.createRestartAll({
    targets: () => [...terms.values()],
    admit: (t, item) => { calls.admit.push(t.key); return over.admit ? over.admit(t, item) : { ok: true }; },
    restart: (t, item) => { calls.restart.push({ key: t.key, how: item.how || '' }); return over.restart ? over.restart(t, item) : { ok: true }; },
    ready: over.ready,
    onFailed: (t, f) => calls.failed.push({ key: t.key, name: t.name, ...f }),
    onWaiting: t => calls.waiting.push(t.key),
    onView: v => calls.views.push(v),
    now: () => clock.now,
  });
  return { engine, calls, clock, terms, set: (key, fields) => terms.set(key, { ...terms.get(key), ...fields }) };
}

const ORBS = [{ key: 'fable#1', name: 'Fable 1', color: '#ED4A78' }, { key: 'opus#2', name: 'Opus 1' }, { key: 'qwen#3', name: 'Qwen 27B 1' }, { key: 'main', name: 'The main orb', main: true }];

test('the plan counts the terminals running now and the working ones, in a confirm of plain sentences', () => {
  const r = rig([...ORBS.slice(0, 3), { key: 'off#9', name: 'Sonnet 1', running: false }, { ...ORBS[3], midTurn: true }]);
  const p = r.engine.plan();
  assert.equal(p.total, 4, 'an orb whose Claude Code is not running has nothing to restart');
  assert.equal(p.working, 1);
  assert.equal(p.say, 'Restart all 4 terminals? Each one resumes where it was. 1 is working and restarts when its turn ends.');
  assert.deepEqual(p.items.map(i => i.key), ['fable#1', 'opus#2', 'qwen#3', 'main']);
  assert.deepEqual(p.items.map(i => i.color), ['#ed4a78', '', '', ''], 'its own glass colour, when it is one');
  assert.equal(rig([ORBS[0]]).engine.plan().say, 'Restart 1 terminal? It resumes where it was.');
  assert.equal(rig([{ ...ORBS[0], midTurn: true }, { ...ORBS[1], midTurn: true }]).engine.plan().say,
    'Restart all 2 terminals? Each one resumes where it was. 2 are working and restart when their turn ends.');
  assert.equal(rig([]).engine.plan().say, ra.SAY.none);
  for (const s of [p.say, ra.SAY.none, ra.SAY.already, ra.SAY.gone]) assert.ok(isFullSentence(s) && !/[\u2014!]/.test(s), s);
});

test('idle orbs go at once, one after another: the next waits for the last one\'s chat to come back', () => {
  const r = rig(ORBS.slice(0, 3));
  const started = r.engine.run();
  assert.equal(started.ok, true);
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1'], 'one at a time');
  assert.equal(r.engine.view().say, 'Restarted 0 of 3.');
  r.engine.tick();
  assert.equal(r.calls.restart.length, 1, 'the next waits while the last one comes back');
  r.engine.ready('fable#1');
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1', 'opus#2']);
  assert.equal(r.engine.view().say, 'Restarted 1 of 3.');
  r.engine.ready('opus#2');
  r.engine.ready('qwen#3');
  const v = r.engine.view();
  assert.equal(v.finished, true);
  assert.equal(v.say, 'Restarted 3 of 3.');
  assert.deepEqual(v.items.map(i => i.say), ['Restarted.', 'Restarted.', 'Restarted.']);
  assert.equal(v.items[0].color, '#ed4a78');
  assert.ok(r.calls.views.length >= 4, 'each change is told');
});

test('a restart that is slow to come back holds the next one only for the spacing, and counts once it waited its most', () => {
  const r = rig(ORBS.slice(0, 2));
  r.engine.run();
  r.clock.now += ra.SPACING_MS;
  r.engine.tick();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1', 'opus#2']);
  r.clock.now += ra.READY_WAIT_MS;
  r.engine.tick();
  assert.equal(r.engine.view().finished, true);
  assert.equal(r.engine.view().done, 2);
});

test('an orb in the middle of a turn waits for its turn to end, says so, and the others go meanwhile', () => {
  const r = rig([{ ...ORBS[0], midTurn: true }, ORBS[1]]);
  r.engine.run();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['opus#2']);
  assert.deepEqual(r.calls.waiting, ['fable#1']);
  const item = r.engine.view().items.find(i => i.key === 'fable#1');
  assert.equal(item.step, 'turn');
  assert.equal(item.say, 'Restarts when this turn ends.');
  r.engine.ready('opus#2');
  assert.equal(r.engine.view().say, 'Restarted 1 of 2. Fable 1 restarts when this turn ends.');
  r.engine.tick();
  assert.equal(r.calls.restart.length, 1, 'still mid-turn');
  r.set('fable#1', { midTurn: true });
  r.set('fable#1', { midTurn: false });
  r.engine.tick();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['opus#2', 'fable#1'], 'its turn ended, so it restarts');
  assert.equal(r.calls.waiting.length, 1, 'said once');
});

test('an idle orb that starts a turn before its own turn comes waits for that turn too', () => {
  const r = rig(ORBS.slice(0, 2));
  r.engine.run();
  r.set('opus#2', { midTurn: true });
  r.engine.ready('fable#1');
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1']);
  assert.equal(r.engine.view().items[1].step, 'turn');
  assert.deepEqual(r.calls.waiting, ['opus#2']);
});

test('the memory gate is respected: a terminal goes only when it admits it, and the ones behind it wait', () => {
  let open = false;
  const r = rig(ORBS.slice(0, 2), { admit: () => (open ? { ok: true } : { ok: false, say: 'Waiting for free memory: 3.1 GB free.' }) });
  r.engine.run();
  assert.deepEqual(r.calls.restart, [], 'nothing restarts while the gate says no');
  assert.deepEqual(r.calls.admit, ['fable#1'], 'the oldest asks; the one behind it waits its turn');
  const held = r.engine.view().items[0];
  assert.equal(held.step, 'memory');
  assert.equal(held.say, 'Waiting for free memory: 3.1 GB free.');
  r.engine.tick();
  assert.equal(r.calls.restart.length, 0);
  open = true;
  r.engine.tick();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1']);
});

test('a resume Claude Code no longer has is named once and counted as not restarted', () => {
  const r = rig(ORBS.slice(0, 2));
  r.engine.run();
  r.engine.output('fable#1', '\x1b[31mNo conversation found with session ID: 00000000\x1b[0m');
  r.engine.exited('fable#1');
  assert.deepEqual(r.calls.failed, [{ key: 'fable#1', name: 'Fable 1', why: 'lost', error: '' }]);
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1', 'opus#2'], 'the next goes at once');
  r.engine.ready('opus#2');
  const v = r.engine.view();
  assert.equal(v.say, 'Restarted 1 of 2. Fable 1 is in Needs you.');
  assert.equal(v.items[0].say, 'Could not resume its chat.');
  r.engine.exited('fable#1');
  assert.equal(r.calls.failed.length, 1, 'named once');
});

test('a refused restart and a Claude Code that ends before its chat is back are named too', () => {
  const r = rig(ORBS.slice(0, 2), { restart: t => (t.key === 'fable#1' ? { ok: false, error: 'The start check found a problem.' } : { ok: true }) });
  r.engine.run();
  assert.deepEqual(r.calls.failed, [{ key: 'fable#1', name: 'Fable 1', why: 'refused', error: 'The start check found a problem.' }]);
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1', 'opus#2'], 'a refusal starts nothing, so the next goes');
  r.engine.exited('opus#2');
  assert.equal(r.calls.failed[1].why, 'ended');
  assert.equal(r.engine.view().say, 'Restarted 0 of 2. Fable 1 and Opus 1 are in Needs you.');
});

test('the main orb resumes: its chat back is read from its own terminal, and a lost chat it starts afresh is named', () => {
  let ready = false;
  const r = rig([ORBS[3]], { ready: (t, since) => t.main && ready && since === T0 });
  r.engine.run();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['main']);
  r.engine.tick();
  assert.equal(r.engine.view().done, 0);
  ready = true;
  r.engine.tick();
  assert.equal(r.engine.view().say, 'Restarted 1 of 1.');
  const lost = rig([ORBS[3]], { ready: () => true });
  lost.engine.run();
  lost.engine.output('main', 'No conversation found with session ID');
  lost.engine.tick();
  assert.deepEqual(lost.calls.failed.map(f => [f.key, f.why]), [['main', 'lost']]);
  assert.equal(lost.engine.view().items[0].say, 'Could not resume its chat, so it started a new one.');
});

test('a run already going is not started twice, and an orb closed or stopped meanwhile leaves the count', () => {
  const r = rig(ORBS.slice(0, 3));
  r.engine.run();
  const again = r.engine.run();
  assert.equal(again.already, true);
  assert.equal(again.say, ra.SAY.already);
  r.engine.closed('opus#2');
  r.set('qwen#3', { running: false });
  r.engine.ready('fable#1');
  const v = r.engine.view();
  assert.equal(v.finished, true);
  assert.equal(v.total, 1);
  assert.equal(v.say, 'Restarted 1 of 1.');
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1']);
  assert.equal(rig([]).engine.run().error, ra.SAY.none);
});

test('Start again puts one terminal back in line, the way it asks, even when it is not running', () => {
  const r = rig(ORBS.slice(0, 1));
  r.engine.run();
  r.engine.output('fable#1', 'No conversation found');
  r.engine.exited('fable#1');
  r.set('fable#1', { running: false });
  const a = r.engine.again('fable#1', 'fresh');
  assert.equal(a.ok, true);
  assert.deepEqual(r.calls.restart, [{ key: 'fable#1', how: 'resume' }, { key: 'fable#1', how: 'fresh' }]);
  r.engine.ready('fable#1');
  assert.equal(r.engine.view().say, 'Restarted 1 of 1.');
  assert.equal(r.engine.again('gone#7').error, ra.SAY.gone);
  r.set('fable#1', { running: true });
  assert.equal(r.engine.again('fable#1').say, ra.SAY.runsAgain);
});

test('a broken seam never stops the run: a throwing admit lets it go, a throwing restart is a refusal', () => {
  const r = rig(ORBS.slice(0, 2), { admit: () => { throw new Error('no gate'); }, restart: t => { if (t.key === 'fable#1') throw new Error('boom'); return { ok: true }; } });
  r.engine.run();
  assert.equal(r.calls.failed[0].why, 'refused');
  assert.deepEqual(r.calls.restart.map(c => c.key), ['fable#1', 'opus#2']);
  assert.throws(() => ra.createRestartAll({}), /terminals/);
});

test('joinNames reads as a sentence', () => {
  assert.equal(ra.joinNames(['A']), 'A');
  assert.equal(ra.joinNames(['A', 'B']), 'A and B');
  assert.equal(ra.joinNames(['A', 'B', 'C']), 'A, B and C');
});

test('a tick from inside a restart (the main orb\'s started event reaches the bus at once) never restarts it twice', () => {
  let engine = null;
  const restarts = [];
  engine = ra.createRestartAll({ targets: () => [{ key: 'main', name: 'The main orb', main: true, running: false, midTurn: false }], admit: () => ({ ok: true }),
    restart: t => { restarts.push(t.key); engine.tick(); return { ok: true }; }, now: () => T0 });
  engine.again('main', 'resume');
  assert.deepEqual(restarts, ['main'], 'once');
  assert.equal(engine.view().items[0].step, 'restarting');
});

test('words waiting in an orb\'s prompt hold it, with their own line, until they are sent or cleared', () => {
  const r = rig([{ ...ORBS[0], unsent: true }, ORBS[1]]);
  r.engine.run();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['opus#2']);
  const held = r.engine.view().items[0];
  assert.equal(held.step, 'turn');
  assert.equal(held.say, 'Restarts once the words in its prompt are sent or cleared.');
  assert.match(r.engine.view().say, /Fable 1 restarts once the words in its prompt are sent or cleared\./);
  r.engine.ready('opus#2');
  r.set('fable#1', { unsent: false });
  r.engine.tick();
  assert.deepEqual(r.calls.restart.map(c => c.key), ['opus#2', 'fable#1']);
});

test('an orb whose chat came back is restarted even when its history mentions a lost chat; the main orb\'s second start is a lost chat', () => {
  const r = rig([ORBS[0]]);
  r.engine.run();
  r.engine.output('fable#1', 'We fixed the No conversation found message last week.');
  r.engine.ready('fable#1');
  assert.equal(r.engine.view().say, 'Restarted 1 of 1.');
  assert.deepEqual(r.calls.failed, []);
  let ready = false;
  const m = rig([ORBS[3]], { ready: () => ready });
  m.engine.run();
  m.engine.lostChat('main');
  ready = true;
  m.engine.tick();
  assert.deepEqual(m.calls.failed.map(f => [f.key, f.why]), [['main', 'lost']]);
  m.engine.lostChat('nobody');
});

test('a terminal the memory gate holds keeps its first ask, so it keeps its place in the gate\'s line', () => {
  const asks = [];
  const r = rig([ORBS[0]], { admit: (t, item) => { asks.push(item.askedAt); return asks.length < 3 ? { ok: false, say: 'Wait.' } : { ok: true }; } });
  r.engine.run();
  r.clock.now += 2000;
  r.engine.tick();
  r.clock.now += 2000;
  r.engine.tick();
  assert.deepEqual(asks, [T0, T0, T0]);
  assert.equal(r.calls.restart.length, 1);
});
