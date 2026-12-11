'use strict';
// lib/orb-frame.js: an open orb's square or rectangle, laid out from its own window (SQ, 2026-12-11). The glass is the
// window less the room round it and the title's row; the face is the glass inset by the water band, its corner the
// glass's less the band; the four corner grips; where a press is on the glass; the satellites' geometry; the terminal's
// refit at most every 100 ms and once at the end; a corner drag sent at most once a frame; and the pad the window shows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const F = require('../lib/orb-frame.js');
const W = require('../lib/water.js');
const SAT = require('../lib/satellite-model.js');

const ROOM = Object.freeze({ trim: 22, pad: 48, label: 30 });

test('openFrame: the glass is the window less 70 each way and the 30 px title row, square by default', () => {
  const f = F.openFrame({ width: 588, height: 618, room: ROOM, pad: 0 });
  assert.deepEqual(f.glass, { w: 518, h: 518, round: 28 });
  assert.equal(f.band, 23);
  assert.deepEqual(f.face, { w: 472, h: 472, round: 5 }, 'the face is inset by the band, its corner the glass\'s less the band');
  assert.deepEqual(f.center, { x: 294, y: 294 }, 'the glass sits 15 px above the window\'s middle, over the title row');
  assert.equal(f.k, 1);
  assert.equal(f.narrow, false);
  assert.ok(Object.isFrozen(f) && Object.isFrozen(f.glass));
  // Room for the drops: the window grows by twice the pad and the glass stays.
  assert.deepEqual(F.openFrame({ width: 628, height: 658, room: ROOM, pad: 20 }).glass, f.glass);
  assert.deepEqual(F.openFrame({ width: 588, height: 618 }).glass, f.glass, 'today\'s room when none is given');
});

test('openFrame: a rectangle, the smallest glass, and windows too small or unreadable', () => {
  const wide = F.openFrame({ width: 830, height: 530, room: ROOM, pad: 0 });
  assert.deepEqual(wide.glass, { w: 760, h: 430, round: W.roundOf(760, 430) });
  assert.equal(wide.band, W.bandOf(760, 430));
  assert.deepEqual(wide.face, { w: 760 - 2 * wide.band, h: 430 - 2 * wide.band, round: Math.max(4, wide.glass.round - wide.band) });
  assert.ok(Math.abs(wide.k - 430 / 518) < 1e-9, 'the words scale with the short side');
  const least = F.openFrame({ width: 410, height: 360, room: ROOM, pad: 0 });
  assert.deepEqual([least.glass.w, least.glass.h, least.band], [340, 260, 12]);
  assert.equal(least.narrow, true, 'a narrow face takes the views switch on a row of its own');
  assert.equal(least.k, 0.8);
  assert.equal(F.openFrame({ width: 1400, height: 1400, room: ROOM, pad: 0 }).k, 1.2);
  const crushed = F.openFrame({ width: 30, height: 20, room: ROOM, pad: 0 });
  assert.ok(crushed.glass.w >= 1 && crushed.glass.h >= 1 && crushed.face.w >= 1 && crushed.face.h >= 1);
  const junk = F.openFrame({ width: 'wide', height: NaN, room: { trim: -5, pad: 'x' }, pad: -3 });
  assert.ok(junk.glass.w >= 1 && Number.isFinite(junk.center.x));
  assert.deepEqual(F.openFrame(null).glass, { w: 1, h: 1, round: W.roundOf(1, 1) });
});

test('gripAt: a 20 px grip at each corner of the glass, 6 px outside it and 14 in', () => {
  const g = { w: 518, h: 518, round: 28 };
  assert.equal(F.gripAt(259, 259, g), 'se');
  assert.equal(F.gripAt(-259, -259, g), 'nw');
  assert.equal(F.gripAt(264, -264, g), 'ne');
  assert.equal(F.gripAt(-250, 250, g), 'sw');
  assert.equal(F.gripAt(266, 259, g), '', 'more than 6 px outside');
  assert.equal(F.gripAt(244, 259, g), '', 'more than 14 px in');
  assert.equal(F.gripAt(0, 0, g), '');
  assert.equal(F.gripAt(259, 0, g), '', 'an edge is not a corner');
  assert.equal(F.gripAt(NaN, 0, g), '');
  assert.equal(F.gripAt(259, 259, null), '');
  assert.deepEqual(F.CORNERS, ['nw', 'ne', 'sw', 'se']);
});

test('onGlass: anywhere on the rounded rectangle and 10 px round it, never past its rounded corners', () => {
  const g = { w: 518, h: 518, round: 28 };
  assert.equal(F.onGlass(0, 0, g), true);
  assert.equal(F.onGlass(268, 0, g), true, '9 px off the edge is still on it');
  assert.equal(F.onGlass(270, 0, g), false);
  assert.equal(F.onGlass(259, 259, g), false, 'the square\'s own corner is outside its rounded corner');
  assert.equal(F.onGlass(259, 259, g, 12), true, 'with more slop it is on it');
  assert.equal(F.onGlass(0, 0, null), false);
});

test('satGeometry: what lib/satellite-model.js needs round an open orb, the window without its pad', () => {
  const f = F.openFrame({ width: 628, height: 658, room: ROOM, pad: 20 }), area = { width: 1920, height: 1040 };
  const g = F.satGeometry(f, ROOM, area);
  assert.deepEqual(g, { glass: 518, box: { w: 518, h: 518, round: 28 }, base: { width: 588, height: 618 }, center: { x: 294, y: 294 }, area });
  const laid = SAT.layout([{ id: 'a', state: 'running' }], g);
  assert.equal(laid.drops.length, 1);
  assert.ok(laid.pad > 0);
});

test('createThrottle: runs at once, then at most once every 100 ms while called, and once more after the last call', () => {
  let now = 0, timer = null;
  const timers = { now: () => now, set: (fn, ms) => { timer = { fn, at: now + ms }; return timer; }, clear: t => { if (t === timer) timer = null; } };
  let runs = 0;
  const t = F.createThrottle(() => { runs += 1; }, 100, timers);
  t.run(); assert.equal(runs, 1, 'the first call runs at once');
  now = 30; t.run(); now = 60; t.run();
  assert.equal(runs, 1, 'calls inside the 100 ms wait');
  assert.equal(timer.at, 100, 'one run is kept for the end of the wait');
  now = 100; timer.fn();
  assert.equal(runs, 2, 'and it runs once');
  now = 250; t.run(); assert.equal(runs, 3, 'a call after the wait runs at once');
  now = 260; t.run(); t.cancel(); assert.equal(timer, null, 'cancel drops the kept run');
  assert.throws(() => F.createThrottle(null, 100), /needs a function/);
  assert.equal(F.REFIT_MS, 100);
});

test('createCornerDrag: start goes at once, moves at most once a frame with the latest place, and end goes at once', async () => {
  const sent = [], frames = [];
  const drag = F.createCornerDrag({ send: p => { sent.push(p); return Promise.resolve({ ok: true }); }, frame: cb => { frames.push(cb); return frames.length; } });
  assert.equal(drag.move(5, 5, false), false, 'a move before any start sends nothing');
  assert.equal(drag.start('north', 100, 100), false, 'a corner that is not one of the four starts nothing');
  assert.equal(drag.start('se', 100, 100), true);
  assert.deepEqual(sent, [{ phase: 'start', corner: 'se' }]);
  assert.equal(drag.active(), 'se');
  drag.move(110, 105, false); drag.move(120, 130, true);
  assert.equal(frames.length, 1, 'one frame asked for');
  assert.equal(sent.length, 1, 'nothing sent before the frame');
  frames[0]();
  assert.deepEqual(sent[1], { phase: 'move', corner: 'se', dx: 20, dy: 30, keepSquare: true }, 'the latest place, once');
  drag.move(121, 131, false);
  drag.end(125, 131, false);
  assert.deepEqual(sent[2], { phase: 'end', corner: 'se', dx: 25, dy: 31, keepSquare: false });
  frames[1]();
  assert.equal(sent.length, 3, 'a frame after the end sends nothing');
  assert.equal(drag.active(), '');
  assert.equal(drag.end(1, 1, false), false, 'an end with no drag sends nothing');
  assert.throws(() => F.createCornerDrag({ send: null, frame: () => 0 }), /needs a way to send/);
});

test('padAfterResize: the window shows the new pad once it grew by twice the change both ways', () => {
  assert.equal(F.padAfterResize({ asked: 20, shown: 0, from: { w: 588, h: 618 }, to: { w: 628, h: 658 } }), 20);
  assert.equal(F.padAfterResize({ asked: 20, shown: 0, from: { w: 588, h: 618 }, to: { w: 600, h: 618 } }), 0, 'a corner drag is not a pad');
  assert.equal(F.padAfterResize({ asked: 0, shown: 20, from: { w: 628, h: 658 }, to: { w: 588, h: 618 } }), 0, 'room taken away too');
  assert.equal(F.padAfterResize({ asked: 20, shown: 20, from: { w: 1, h: 1 }, to: { w: 41, h: 41 } }), 20);
  assert.equal(F.padAfterResize(null), 0);
});

test('lib/orb-frame.js is page-safe and loads as window.AidinalOrbFrame after water.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'orb-frame.js'), 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  const page = {};
  page.window = page;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'water.js'), 'utf8'), page, { filename: 'water.js' });
  vm.runInNewContext(src, page, { filename: 'orb-frame.js' });
  assert.deepEqual({ ...page.AidinalOrbFrame.openFrame({ width: 588, height: 618 }).glass }, { w: 518, h: 518, round: 28 });
});
