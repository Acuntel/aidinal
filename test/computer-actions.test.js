'use strict';
// lib/computer-actions.js: each action as the input helper's small steps, with the Mac version's pauses, and Stop
// halting it between any two steps with every held key and button let go. A recorder stands in for the helper.
const test = require('node:test');
const assert = require('node:assert/strict');
const actionsLib = require('../lib/computer-actions');
const keys = require('../lib/computer-keys');

function rig({ failOn } = {}) {
  const steps = [], waits = [];
  const request = async (op, args) => {
    steps.push([op, args]);
    if (failOn && failOn(op, args)) throw new Error('Windows took no input from Covort just now.');
    return { ok: true };
  };
  const sleep = async (ms, signal) => { waits.push(ms); if (signal && signal.aborted) throw actionsLib.stopped(); };
  return { steps, waits, actions: actionsLib.createActions({ request, sleep }) };
}
const ops = steps => steps.map(([op, a]) => (op === 'key' ? `key:${a.vk}:${a.down ? 'down' : 'up'}${a.ext ? ':ext' : ''}` : op === 'button' ? `button:${a.button}:${a.down ? 'down' : 'up'}` : op === 'move' ? `move:${a.x},${a.y}` : op));

test('a click moves, presses and lets go, with a double click pausing between clicks', async () => {
  const r = rig();
  await r.actions.click({ x: 10, y: 20 }, { button: 'left', clicks: 2, mods: [] }, new AbortController().signal);
  assert.deepEqual(ops(r.steps), ['move:10,20', 'button:left:down', 'button:left:up', 'button:left:down', 'button:left:up']);
  assert.deepEqual(r.waits, [50, 10, 60, 10]);
});

test('held keys go down in order before the click and come up in reverse after it', async () => {
  const r = rig();
  await r.actions.click({ x: 1, y: 1 }, { button: 'right', clicks: 1, mods: ['ctrl', 'shift'] }, new AbortController().signal);
  assert.deepEqual(ops(r.steps), ['move:1,1', 'key:17:down', 'key:16:down', 'button:right:down', 'button:right:up', 'key:16:up', 'key:17:up']);
});

test('a key press holds its modifiers, taps the key with its extended flag, and the win key is extended too', async () => {
  const r = rig();
  await r.actions.press(keys.parseKeys('ctrl+shift+left').combo, new AbortController().signal);
  assert.deepEqual(ops(r.steps), ['key:17:down', 'key:16:down', 'key:37:down:ext', 'key:37:up:ext', 'key:16:up', 'key:17:up']);
  const w = rig();
  await w.actions.press(keys.parseKeys('win+d').combo, new AbortController().signal);
  assert.deepEqual(ops(w.steps), ['key:91:down:ext', 'key:68:down', 'key:68:up', 'key:91:up:ext']);
});

test('typing sends each run as Unicode units, Enter for a line break, and pauses between runs', async () => {
  const r = rig();
  await r.actions.type('hi\nthere', new AbortController().signal);
  assert.deepEqual(r.steps.map(([op, a]) => (op === 'text' ? `text:${String.fromCharCode(...a.units)}` : `key:${a.vk}:${a.down}`)), ['text:hi', 'key:13:true', 'key:13:false', 'text:there']);
  assert.equal(r.waits.filter(ms => ms === 15).length, 3);
});

test('a drag presses at the start, moves in 20 steps, and lets go at the end', async () => {
  const r = rig();
  await r.actions.drag({ x: 0, y: 0 }, { x: 100, y: 40 }, new AbortController().signal);
  const o = ops(r.steps);
  assert.equal(o[0], 'move:0,0');
  assert.equal(o[1], 'button:left:down');
  assert.equal(o.filter(s => s.startsWith('move:')).length, 21);
  assert.equal(o[o.length - 2], 'move:100,40');
  assert.equal(o[o.length - 1], 'button:left:up');
});

test('a scroll moves there and turns the wheel one notch at a time', async () => {
  const r = rig();
  await r.actions.scroll({ x: 5, y: 6 }, 'down', 3, new AbortController().signal);
  assert.deepEqual(r.steps.map(([op, a]) => (op === 'wheel' ? `wheel:${a.dir}:${a.notches}` : op)), ['move', 'wheel:down:1', 'wheel:down:1', 'wheel:down:1']);
});

test('Stop between two steps halts at once and lets go of every held key and button', async () => {
  const stop = new AbortController();
  let n = 0;
  const steps = [];
  const actions = actionsLib.createActions({
    request: async (op, args) => { steps.push([op, args]); n += 1; if (n === 3) stop.abort(); return { ok: true }; },
    sleep: async (ms, signal) => { if (signal.aborted) throw actionsLib.stopped(); },
  });
  await assert.rejects(actions.drag({ x: 0, y: 0 }, { x: 50, y: 50 }, stop.signal), e => e.stopped === true);
  assert.deepEqual(ops(steps).slice(-1), ['button:left:up'], 'the button held for the drag is let go');
  const t = rig();
  const halt = new AbortController();
  halt.abort();
  await assert.rejects(t.actions.press(keys.parseKeys('ctrl+c').combo, halt.signal), e => e.stopped === true);
  assert.deepEqual(t.steps, [], 'an action stopped before it began sends nothing');
});

test('a step the helper refuses ends the action, and what was held is let go', async () => {
  const r = rig({ failOn: (op, a) => op === 'key' && a.vk === 0x43 && a.down });
  await assert.rejects(r.actions.press(keys.parseKeys('ctrl+c').combo, new AbortController().signal), /took no input/);
  assert.deepEqual(ops(r.steps), ['key:17:down', 'key:67:down', 'key:17:up']);
});

test('the real sleep waits, and stops waiting the moment Stop is pressed', async () => {
  const stop = new AbortController();
  const started = Date.now();
  setTimeout(() => stop.abort(), 20);
  await assert.rejects(actionsLib.sleep(5000, stop.signal), e => e.stopped === true);
  assert.ok(Date.now() - started < 2000);
  await actionsLib.sleep(1, new AbortController().signal);
});
