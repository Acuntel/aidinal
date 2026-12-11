'use strict';
// lib/orb-size.js: an open sub orb's size as the shell changes it (SQ, 2026-12-11). The orb.resize door's corner drag
// (start, moves, end) sets the window's bounds and remembers the size only at the end; the menu's bigger and smaller
// keep the ratio, and "Make this orb square" shows only when it is not square. A made-up orb and window, no Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrbSize, SAY } = require('../lib/orb-size');

const AREA = Object.freeze({ x: 0, y: 0, width: 1920, height: 1040 });

// An open 540 square whose window (588 by 618) has its top left corner at 100, 100.
function fakeOrb(over = {}) {
  let bounds = { x: 100, y: 100, width: 588, height: 618 };
  const win = { isDestroyed: () => false, getBounds: () => ({ ...bounds }), setBounds: b => { bounds = { ...b }; } };
  return { id: 'opus', win, mode: 'open', sides: { w: 540, h: 540 }, size: 540, cx: 394, cy: 409, pin: false, ...over };
}
function made() {
  const placed = [], kept = [];
  const size = createOrbSize({ place: r => placed.push({ ...r.sides }), remember: r => kept.push({ ...r.sides }), areaAt: () => AREA });
  return { size, placed, kept };
}
const labels = items => items.map(i => i.label);

test('the shell must give it a way to place, remember and find the display', () => {
  assert.throws(() => createOrbSize(), /place, remember and areaAt/);
  assert.throws(() => createOrbSize({ place() {}, remember() {} }), /place, remember and areaAt/);
  assert.throws(() => createOrbSize({ place() {}, remember: 'no', areaAt() {} }), /place, remember and areaAt/);
});

test('a corner drag sets the window from the press, keeps the opposite corner, and remembers the size at the end', () => {
  const { size, kept } = made(), rec = fakeOrb();
  assert.deepEqual(size.cornerDrag(rec, { phase: 'start', corner: 'se' }), { ok: true, w: 518, h: 518, square: true });
  assert.deepEqual(size.cornerDrag(rec, { phase: 'move', corner: 'se', dx: 60, dy: 10 }), { ok: true, w: 578, h: 528, square: false });
  assert.deepEqual(rec.win.getBounds(), { x: 100, y: 100, width: 648, height: 628 });
  assert.deepEqual([rec.sides, rec.size, rec.cx, rec.cy], [{ w: 600, h: 550 }, 600, 424, 414]);
  assert.equal(kept.length, 0, 'nothing is remembered while dragging');
  assert.deepEqual(size.cornerDrag(rec, { phase: 'end', corner: 'se', dx: 60, dy: 10 }), { ok: true, w: 578, h: 528, square: false });
  assert.deepEqual(kept, [{ w: 600, h: 550 }]);
  assert.equal(rec.sizing, null);
  assert.equal(size.cornerDrag(rec, { phase: 'move', corner: 'se', dx: 1, dy: 1 }).error, SAY.notSizing, 'a move after the end');
});

test('the door answers only an open orb\'s own window, and a drag from the corner it was pressed on', () => {
  const { size } = made();
  assert.equal(size.cornerDrag(null, { phase: 'start', corner: 'se' }).error, SAY.noOrb);
  assert.equal(size.cornerDrag(fakeOrb({ win: { isDestroyed: () => true } }), { phase: 'start', corner: 'se' }).error, SAY.noOrb);
  assert.equal(size.cornerDrag(fakeOrb({ mode: 'small' }), { phase: 'start', corner: 'se' }).error, SAY.notOpen);
  const rec = fakeOrb(), was = rec.win.getBounds();
  assert.match(size.cornerDrag(rec, { phase: 'drag', corner: 'se' }).error, /could not be read/);
  size.cornerDrag(rec, { phase: 'start', corner: 'ne' });
  assert.equal(size.cornerDrag(rec, { phase: 'move', corner: 'sw', dx: 5, dy: 5 }).error, SAY.notSizing);
  assert.match(size.cornerDrag(rec, { phase: 'move', corner: 'ne', dx: 'far', dy: 0 }).error, /did not say how far/);
  assert.deepEqual(rec.win.getBounds(), was, 'nothing refused moved the window');
});

test('the menu scales both sides with the ratio kept, and squares an orb only when it is not square', () => {
  const { size, placed, kept } = made(), rec = fakeOrb();
  assert.deepEqual(labels(size.sizeItems(rec)), ['Make this orb bigger', 'Make this orb smaller']);
  size.sizeItems(rec)[0].click();
  assert.deepEqual([rec.sides, rec.size], [{ w: 633, h: 633 }, 633]);
  assert.deepEqual([placed, kept], [[{ w: 633, h: 633 }], [{ w: 633, h: 633 }]], 'an open orb takes it at once and keeps it');
  const wide = fakeOrb({ sides: { w: 700, h: 420 }, size: 700 });
  const items = size.sizeItems(wide);
  assert.deepEqual(labels(items), ['Make this orb bigger', 'Make this orb smaller', 'Make this orb square']);
  items[2].click();
  assert.equal(wide.sides.w, wide.sides.h, 'both sides their average');
  const least = fakeOrb({ sides: { w: 362, h: 282 }, size: 362 });
  assert.equal(size.sizeItems(least)[1].enabled, false, 'the smallest orb cannot be made smaller');
});

test('on a display smaller than its size, the menu works from the size it shows, and a drag answers the glass it has', () => {
  const placed = [], kept = [], small = { x: 0, y: 0, width: 1366, height: 728 };
  const size = createOrbSize({ place: r => placed.push({ ...r.sides }), remember: r => kept.push({ ...r.sides }), areaAt: () => small });
  const rec = fakeOrb({ sides: { w: 1872, h: 954 }, size: 1872 });
  const items = size.sizeItems(rec);
  assert.deepEqual(labels(items), ['Make this orb bigger', 'Make this orb smaller', 'Make this orb square']);
  assert.equal(items[0].enabled, false, 'it already shows as big as the display allows (1269 by 650)');
  items[1].click();
  assert.deepEqual(rec.sides, { w: 1079, h: 554 }, 'one step smaller than the 1247 by 628 glass it showed, the ratio kept');
  const square = fakeOrb({ sides: { w: 633, h: 633 }, size: 633 });
  assert.deepEqual(labels(size.sizeItems(square)), ['Make this orb bigger', 'Make this orb smaller'], 'a square shown smaller is still a square');
  assert.deepEqual(size.cornerDrag(rec, { phase: 'start', corner: 'se' }), { ok: true, w: 518, h: 518, square: true }, 'the glass in the window it has now');
});

test('a folded orb keeps a new size for when it opens, without being placed', () => {
  const { size, placed, kept } = made(), rec = fakeOrb({ mode: 'small' });
  size.sizeItems(rec)[1].click();
  assert.equal(placed.length, 0);
  assert.equal(kept.length, 1);
  assert.ok(rec.sides.w < 540 && rec.sides.w === rec.sides.h);
});
