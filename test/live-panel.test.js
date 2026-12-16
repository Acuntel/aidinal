'use strict';
// Live on screen: lib/live-panel.js (isDriving, panelBounds, snapshot and restore) and parts/80-live.js on a fake ctx,
// reading an orb's events.jsonl the way its hooks write it. The part makes the orb the panel when a driving tool starts,
// gives back its mode, pin and place a moment after that tool ends, or at once when the turn ends, and Stop presses Esc.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const live = require('../lib/live-panel.js');
const configLib = require('../lib/config.js');
const { fakeCtx } = require('../test-support/fake-ctx');
const { createDoors } = require('../lib/doors');
const part = require('../parts/80-live.js');

const TOOLS = configLib.DEFAULTS.live.tools;
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

// ---------- isDriving ----------

test('isDriving is true when a tool config.live.tools names starts, and false when it ends or the turn ends', () => {
  assert.equal(live.isDriving({ e: 'pre', tool: 'mcp__computer-use__screenshot' }, TOOLS), true);
  assert.equal(live.isDriving({ e: 'pre', tool: 'mcp__claude-in-chrome__computer' }, TOOLS), true);
  assert.equal(live.isDriving({ e: 'pre', tool: 'mcp__remote-devices__computer_click' }, TOOLS), true);
  for (const e of ['post', 'fail', 'denied']) assert.equal(live.isDriving({ e, tool: 'mcp__computer-use__left_click' }, TOOLS), false, e);
  for (const e of ['stop', 'stopfail', 'exit']) assert.equal(live.isDriving({ e }, TOOLS), false, e);
});

test('isDriving says nothing about other tools and other lines', () => {
  assert.equal(live.isDriving({ e: 'pre', tool: 'Bash' }, TOOLS), null);
  assert.equal(live.isDriving({ e: 'post', tool: 'Read' }, TOOLS), null);
  assert.equal(live.isDriving({ e: 'pre', tool: 'mcp__claude-in-chrome__computer_extra' }, TOOLS), null, 'the $ in a pattern holds');
  assert.equal(live.isDriving({ e: 'prompt' }, TOOLS), null);
  assert.equal(live.isDriving({ e: 'notify', tool: 'mcp__computer-use__screenshot' }, TOOLS), null);
  for (const bad of [null, 'pre', [], { tool: 'mcp__computer-use__x' }]) assert.equal(live.isDriving(bad, TOOLS), null);
  assert.equal(live.isDriving({ e: 'pre', tool: 'mcp__computer-use__x' }, null), null, 'no patterns, no driving');
});

test('isDriving takes patterns as strings or regular expressions, and leaves out one that is not valid', () => {
  assert.equal(live.isDriving({ e: 'pre', tool: 'Drive' }, ['[x', /^Dri/]), true);
  assert.equal(live.isDriving({ e: 'pre', tool: 'Drive' }, ['[x', 'x'.repeat(201), 7]), null);
  assert.equal(live.drives('x'.repeat(201), ['x']), false, 'a tool name too long to be one is not matched');
});

// ---------- panelBounds ----------

test('panelBounds is 300 by 96 px in the chosen corner, 16 px in from the edges', () => {
  assert.deepEqual(live.panelBounds(AREA, 'top-right'), { x: 1604, y: 16, width: 300, height: 96 });
  assert.deepEqual(live.panelBounds(AREA, 'top-left'), { x: 16, y: 16, width: 300, height: 96 });
  assert.deepEqual(live.panelBounds(AREA, 'bottom-right'), { x: 1604, y: 928, width: 300, height: 96 });
  assert.deepEqual(live.panelBounds(AREA, 'bottom-left'), { x: 16, y: 928, width: 300, height: 96 });
  assert.deepEqual(live.panelBounds(AREA, 'middle'), live.panelBounds(AREA, 'top-right'), 'an unknown corner is top-right');
});

test('panelBounds keeps to a work area on another screen, and inside one smaller than the panel', () => {
  assert.deepEqual(live.panelBounds({ x: -1280, y: 40, width: 1280, height: 984 }, 'top-left'), { x: -1264, y: 56, width: 300, height: 96 });
  assert.deepEqual(live.panelBounds({ x: 10, y: 20, width: 200, height: 80 }, 'bottom-right'), { x: 10, y: 20, width: 200, height: 80 });
  assert.deepEqual(live.panelBounds({ x: 0, y: 0, width: 310, height: 100 }, 'top-right'), { x: 5, y: 2, width: 300, height: 96 });
  assert.throws(() => live.panelBounds({ x: 0, y: 0, width: 0, height: 10 }, 'top-right'), /work area/);
  assert.throws(() => live.panelBounds(null, 'top-right'), /work area/);
});

// ---------- snapshot and restore ----------

test('restore gives back the mode, pin and place an orb had, in a new object', () => {
  const rec = { mode: 'open', pin: true, cx: 640.5, cy: 380, size: 560, term: {} };
  const saved = live.snapshot(rec);
  assert.deepEqual({ ...saved }, { mode: 'open', pin: true, cx: 640.5, cy: 380 });
  const back = live.restore(saved);
  assert.deepEqual({ ...back }, { mode: 'open', pin: true, cx: 640.5, cy: 380 });
  assert.notEqual(back, saved);
  assert.ok(Object.isFrozen(back));
  assert.deepEqual(rec, { mode: 'open', pin: true, cx: 640.5, cy: 380, size: 560, term: {} }, 'nothing given is changed');
});

test('restore makes the panel itself, an unknown mode and a missing place into a small orb with no place', () => {
  assert.deepEqual({ ...live.restore({ mode: 'live', pin: 'yes', cx: NaN, cy: '3' }) }, { mode: 'small', pin: false, cx: null, cy: null });
  assert.deepEqual({ ...live.restore(null) }, { mode: 'small', pin: false, cx: null, cy: null });
  assert.deepEqual({ ...live.restore({ mode: 'small', pin: false, cx: 0, cy: -20 }) }, { mode: 'small', pin: false, cx: 0, cy: -20 });
});

// ---------- parts/80-live.js ----------

function fakeTimers() {
  let seq = 0;
  const list = new Map();
  return {
    set: (fn, ms) => { seq += 1; list.set(seq, { fn, ms }); return seq; },
    clear: id => { list.delete(id); },
    pending: () => [...list.values()].map(x => x.ms),
    runAll: () => { const due = [...list.entries()]; list.clear(); for (const [, x] of due) x.fn(); },
  };
}

function fakeWin() {
  return {
    top: [], destroyed: false,
    setAlwaysOnTop(on, level) { this.top.push([on, level]); },
    isDestroyed() { return this.destroyed; },
  };
}

function rig(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const placed = [], sent = [], lives = [];
  const rec = { key: 'fable#1', orbId: 'pcone_mb2k1x9z_4c1a', dir, win: fakeWin(), mode: 'open', pin: false, cx: 500, cy: 400, size: 560,
    term: { pid: 0, writes: [], write(d) { this.writes.push(d); } }, ...opts.rec };
  const config = { ...configLib.DEFAULTS, live: { ...configLib.DEFAULTS.live, ...opts.live } };
  const ctx = fakeCtx({
    config, orbs: new Map([[rec.key, rec]]), doors: createDoors({ kindOf: s => s.kind, callerOf: s => ({ rec: s.rec }) }),
    place: r => { placed.push({ mode: r.mode, cx: r.cx, cy: r.cy }); return {}; },
    send: (target, name, payload) => { sent.push({ target, name, payload }); return 1; },
  });
  ctx.bus.on('live', (r, info) => lives.push({ key: r.key, ...info }));
  const timers = fakeTimers();
  const handle = part.start(ctx, { setInterval: () => 0, clearInterval: () => {}, setTimeout: timers.set, clearTimeout: timers.clear });
  t.after(() => handle.stop());
  const line = ev => fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ t: Date.now(), ...ev }) + '\n');
  handle.tick();
  return { ctx, rec, placed, sent, lives, timers, handle, line, layouts: () => sent.filter(s => s.name === 'layout').map(s => s.payload.mode) };
}

const SHOT = 'mcp__computer-use__screenshot';

test('the part gives orbs a live layout, the live.stop and live.leave doors, and a corner setting', () => {
  const ctx = fakeCtx();
  const handle = part.start(ctx, { setInterval: () => 0, clearInterval: () => {} });
  handle.stop();
  assert.equal(typeof ctx.layouts.live, 'function');
  assert.deepEqual(ctx.layouts.live({}, AREA), live.panelBounds(AREA, 'top-right'));
  assert.ok(ctx.doors.has('live.stop') && ctx.doors.has('live.leave'));
  const row = ctx.settings.sections().find(s => s.id === 'live').rows.find(r => r.key === 'live.corner');
  assert.deepEqual(row.options.map(o => o.value), live.CORNERS);
  assert.equal(row.value, 'top-right');
});

test('a driving tool starting makes the orb the panel: the live layout, kept on top, and the page told', t => {
  const r = rig(t);
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  assert.equal(r.rec.mode, 'live');
  assert.deepEqual(r.placed, [{ mode: 'live', cx: 500, cy: 400 }]);
  assert.deepEqual(r.rec.win.top, [[true, 'floating']]);
  assert.equal(r.rec.pin, false, 'the orb\'s own pin is not changed');
  assert.deepEqual(r.sent.find(s => s.name === 'layout'), { target: r.rec, name: 'layout', payload: { mode: 'live', corner: 'top-right', tool: SHOT } });
  assert.deepEqual(r.lives, [{ key: 'fable#1', on: true, tool: SHOT }]);
  r.line({ e: 'pre', id: 'toolu_2', tool: 'mcp__computer-use__left_click' });
  r.handle.tick();
  assert.equal(r.placed.length, 1, 'a second driving tool keeps the panel as it is');
});

test('the tool ending gives back mode, pin and place a moment later, and another driving tool in that moment keeps the panel', t => {
  const r = rig(t, { rec: { mode: 'small', pin: true, cx: 120, cy: 90 } });
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  r.line({ e: 'post', id: 'toolu_1', tool: SHOT, ok: true });
  r.handle.tick();
  assert.equal(r.rec.mode, 'live', 'not at once');
  assert.deepEqual(r.timers.pending(), [part.LINGER_MS]);
  r.line({ e: 'pre', id: 'toolu_2', tool: SHOT });
  r.handle.tick();
  assert.deepEqual(r.timers.pending(), [], 'the next driving tool keeps it');
  r.line({ e: 'fail', id: 'toolu_2', tool: SHOT, ok: false });
  r.handle.tick();
  r.rec.cx = 9999;
  r.timers.runAll();
  assert.equal(r.rec.mode, 'small');
  assert.deepEqual([r.rec.cx, r.rec.cy], [120, 90]);
  assert.deepEqual(r.placed.at(-1), { mode: 'small', cx: 120, cy: 90 });
  assert.deepEqual(r.rec.win.top, [[true, 'floating'], [true, 'floating']], 'a pinned orb stays pinned');
  assert.deepEqual(r.layouts(), ['live', 'small']);
  assert.deepEqual(r.lives.map(x => x.on), [true, false]);
});

test('the turn ending gives everything back at once', t => {
  const r = rig(t);
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.line({ e: 'post', id: 'toolu_1', tool: SHOT, ok: true });
  r.line({ e: 'stop', session: 's1' });
  r.handle.tick();
  assert.equal(r.rec.mode, 'open');
  assert.deepEqual(r.timers.pending(), []);
  assert.deepEqual(r.rec.win.top, [[true, 'floating'], [false, 'floating']]);
  assert.deepEqual(r.layouts(), ['live', 'open']);
});

test('a pin changed while the orb was the panel is the one kept', t => {
  const r = rig(t);
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  r.rec.pin = true;
  r.line({ e: 'stop' });
  r.handle.tick();
  assert.deepEqual(r.rec.win.top.at(-1), [true, 'floating']);
});

test('with Live on screen turned off nothing changes, and turning it off gives a panel back', t => {
  const off = rig(t, { live: { enabled: false } });
  off.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  off.handle.tick();
  assert.equal(off.rec.mode, 'open');
  assert.deepEqual(off.placed, []);
  const on = rig(t);
  on.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  on.handle.tick();
  assert.equal(on.rec.mode, 'live');
  on.ctx.config.live = { ...on.ctx.config.live, enabled: false };
  on.ctx.bus.emit('config', on.ctx.config);
  assert.equal(on.rec.mode, 'open');
});

test('the corner and the tools come from the config as it is now', t => {
  const r = rig(t, { live: { corner: 'bottom-left', tools: ['^Drive$'] } });
  assert.deepEqual(r.ctx.layouts.live(r.rec, AREA), live.panelBounds(AREA, 'bottom-left'));
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  assert.equal(r.rec.mode, 'open', 'a tool the config does not name');
  r.line({ e: 'pre', id: 'toolu_2', tool: 'Drive' });
  r.handle.tick();
  assert.equal(r.rec.mode, 'live');
  assert.equal(r.sent.find(s => s.name === 'layout').payload.corner, 'bottom-left');
});

test('Stop on the panel presses Esc in the orb\'s Claude Code and gives the orb back', async t => {
  const r = rig(t);
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  assert.deepEqual(await r.ctx.doors.run('live.stop', {}, { kind: 'orb' }), { error: 'This window has no orb.' });
  assert.deepEqual(await r.ctx.doors.run('live.stop', {}, { kind: 'hub', rec: r.rec }), { error: 'The live.stop door is not open to this window.' });
  const answer = await r.ctx.doors.run('live.stop', {}, { kind: 'orb', rec: r.rec });
  assert.equal(answer.ok, true);
  assert.match(answer.said, /Esc/);
  assert.deepEqual(r.rec.term.writes, ['\x1b']);
  assert.equal(r.rec.mode, 'open');
  r.rec.term = null;
  assert.deepEqual(await r.ctx.doors.run('live.stop', {}, { kind: 'orb', rec: r.rec }), { ok: false, why: 'Claude Code is not running in this orb, so there was nothing to stop.' });
});

test('the orb asking for the person, Claude Code ending and the orb closing each end the panel', async t => {
  const r = rig(t);
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  assert.deepEqual(await r.ctx.doors.run('live.leave', {}, { kind: 'orb', rec: r.rec }), { ok: true, was: true });
  assert.equal(r.rec.mode, 'open');
  assert.deepEqual(await r.ctx.doors.run('live.leave', {}, { kind: 'orb', rec: r.rec }), { ok: true, was: false });
  r.line({ e: 'pre', id: 'toolu_2', tool: SHOT });
  r.handle.tick();
  r.ctx.bus.emit('term-exit', r.rec, 1);
  assert.equal(r.rec.mode, 'open');
  r.line({ e: 'pre', id: 'toolu_3', tool: SHOT });
  r.handle.tick();
  r.ctx.bus.emit('orb-closed', r.rec);
  r.ctx.orbs.delete(r.rec.key);
  r.line({ e: 'stop' });
  r.handle.tick();
  assert.equal(r.rec.mode, 'live', 'a closed orb is left alone');
});

// RM3 (2026-12-16): the remote's Stop is ctx.live.stop, the panel's own Stop.
test('ctx.live.stop is the panel\'s own Stop: computer use halts, the orb comes back from the corner, and Claude Code gets one Esc', async t => {
  const r = rig(t);
  const halted = [];
  r.ctx.bus.on('live-stop', rec => halted.push(rec.key));
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  assert.deepEqual(Object.keys(r.ctx.live), ['stop']);
  const said = r.ctx.live.stop(r.rec);
  assert.deepEqual(said, { ok: true, said: 'Covort pressed Esc in this orb, so its turn stops and the orb comes back from the corner.' });
  assert.deepEqual([r.rec.term.writes, halted, r.rec.mode, r.layouts()], [['\x1b'], ['fable#1'], 'open', ['live', 'open']]);
  const other = rig(t);
  assert.deepEqual(await other.ctx.doors.run('live.stop', {}, { kind: 'orb', rec: other.rec }), said, 'the same answer as the panel\'s button');
  const ended = rig(t, { rec: { term: null } });
  assert.deepEqual(ended.ctx.live.stop(ended.rec), { ok: false, why: 'Claude Code is not running in this orb, so there was nothing to stop.' });
  assert.deepEqual(r.ctx.live.stop(null), { error: 'This window has no orb.' });
});

test('a line that is not JSON is skipped, and an orb with no events file yet is read from its first line', t => {
  const r = rig(t);
  fs.appendFileSync(path.join(r.rec.dir, 'events.jsonl'), 'not json\n');
  r.line({ e: 'pre', id: 'toolu_1', tool: SHOT });
  r.handle.tick();
  assert.equal(r.rec.mode, 'live');
  assert.deepEqual(r.ctx.problems, []);
});
