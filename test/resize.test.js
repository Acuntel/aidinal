'use strict';
// lib/resize.js: an open orb's glass resized from one of its four corners, the menu's bigger, smaller and square, and a
// remembered size read back. Pure: every answer is a new object and nothing it is given is changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../lib/resize.js');

const START = Object.freeze({ x: 100, y: 200, width: 540, height: 540 });
const MIN = Object.freeze({ w: 340, h: 260 });
const MAX = Object.freeze({ w: 1900, h: 1000 });
const drag = (corner, dx, dy, extra = {}) => R.fromCorner({ start: START, corner, dx, dy, min: MIN, max: MAX, ...extra });
const right = b => b.x + b.width, bottom = b => b.y + b.height;

test('the limits are the sub orb\'s and the main orb\'s smallest glass, and the snap is 12 px', () => {
  assert.deepEqual(R.LIMITS, { orb: { min: { w: 340, h: 260 } }, hub: { min: { w: 420, h: 380 } } });
  assert.equal(R.SNAP, 12);
  assert.ok(Object.isFrozen(R.LIMITS) && Object.isFrozen(R.LIMITS.orb) && Object.isFrozen(R.LIMITS.orb.min) && Object.isFrozen(R.LIMITS.hub.min));
  assert.ok(R.STEP > 1.15 && R.STEP < 1.2, 'one menu step is about the step between today\'s sizes (460, 540, 640)');
});

test('each corner resizes from the opposite corner, which stays put, growing and shrinking', () => {
  const se = drag('se', 120, -80);
  assert.deepEqual(se, { x: 100, y: 200, width: 660, height: 460, square: false }, 'south east: the top left stays');
  const nw = drag('nw', -120, 80);
  assert.deepEqual(nw, { x: -20, y: 280, width: 660, height: 460, square: false }, 'north west: the bottom right stays');
  assert.equal(right(nw), right(START)); assert.equal(bottom(nw), bottom(START));
  const ne = drag('ne', -100, -60);
  assert.deepEqual(ne, { x: 100, y: 140, width: 440, height: 600, square: false }, 'north east: the bottom left stays');
  assert.equal(bottom(ne), bottom(START));
  const sw = drag('sw', 70, 90);
  assert.deepEqual(sw, { x: 170, y: 200, width: 470, height: 630, square: false }, 'south west: the top right stays');
  assert.equal(right(sw), right(START));
});

test('a corner drag stays inside the smallest and the largest size, and the opposite corner still stays put', () => {
  const tiny = drag('nw', 900, 900);
  assert.deepEqual([tiny.width, tiny.height], [340, 260]);
  assert.deepEqual([right(tiny), bottom(tiny)], [right(START), bottom(START)]);
  const huge = drag('se', 5000, 5000);
  assert.deepEqual([huge.x, huge.y, huge.width, huge.height], [100, 200, 1900, 1000]);
  const hub = R.fromCorner({ start: { x: 0, y: 0, width: 580, height: 580 }, corner: 'se', dx: -400, dy: -400, min: R.LIMITS.hub.min, max: MAX });
  assert.deepEqual([hub.width, hub.height, hub.square], [420, 380, false], 'the main orb stops at 420 by 380');
});

test('within 12 px of square it snaps to a square of the average side, and 13 px away it does not', () => {
  const near = drag('se', 12, 0);
  assert.deepEqual(near, { x: 100, y: 200, width: 546, height: 546, square: true });
  const nearNw = drag('nw', -8, 3);
  assert.equal(nearNw.width, nearNw.height);
  assert.deepEqual([right(nearNw), bottom(nearNw)], [right(START), bottom(START)], 'the snap keeps the opposite corner too');
  const away = drag('se', 13, 0);
  assert.deepEqual([away.width, away.height, away.square], [553, 540, false]);
  const back = R.fromCorner({ start: { x: 0, y: 0, width: 700, height: 400 }, corner: 'ne', dx: -150, dy: -140, min: MIN, max: MAX });
  assert.deepEqual([back.width, back.height, back.square], [545, 545, true], 'a rectangle dragged back near square becomes square');
  assert.equal(back.y + back.height, 400, 'from its bottom left');
});

test('holding Shift keeps it square, following the side the hand moved most, inside the limits', () => {
  assert.deepEqual(drag('se', 100, 20, { keepSquare: true }), { x: 100, y: 200, width: 640, height: 640, square: true });
  assert.deepEqual(drag('se', -10, -60, { keepSquare: true }), { x: 100, y: 200, width: 480, height: 480, square: true }, 'shrinking works too');
  assert.deepEqual(drag('se', -90, 0, { keepSquare: true }), { x: 100, y: 200, width: 450, height: 450, square: true }, 'a sideways shrink with Shift held');
  const nw = drag('nw', -300, -10, { keepSquare: true });
  assert.deepEqual([nw.width, nw.height, right(nw), bottom(nw)], [840, 840, right(START), bottom(START)]);
  const big = drag('se', 3000, 0, { keepSquare: true });
  assert.deepEqual([big.width, big.height], [1000, 1000], 'square, held to the shorter side of the largest size');
  const small = drag('se', -900, 0, { keepSquare: true });
  assert.deepEqual([small.width, small.height], [340, 340], 'square, held to the longer side of the smallest size');
  const wide = R.fromCorner({ start: { x: 0, y: 0, width: 800, height: 400 }, corner: 'se', dx: 0, dy: 0, min: MIN, max: MAX, keepSquare: true });
  assert.deepEqual([wide.width, wide.height], [800, 800], 'a rectangle with Shift held becomes square at once');
});

test('a work area smaller than the smallest size wins, so the glass never leaves the display', () => {
  const area = { w: 320, h: 240 };
  const b = R.fromCorner({ start: START, corner: 'se', dx: 0, dy: 0, min: MIN, max: area });
  assert.deepEqual([b.width, b.height], [320, 240]);
  const sq = R.fromCorner({ start: START, corner: 'se', dx: 0, dy: 0, min: MIN, max: { w: 300, h: 1000 }, keepSquare: true });
  assert.deepEqual([sq.width, sq.height, sq.square], [300, 300, true], 'Shift fits the square inside the narrow side');
  const tall = { x: 0, y: 0, width: 400, height: 540 }, odd = { min: { w: 400, h: 400 }, max: { w: 1000, h: 395 } };
  const near = R.fromCorner({ start: tall, corner: 'se', dx: 0, dy: 0, ...odd });
  assert.deepEqual([near.width, near.height, near.square], [400, 395, false], 'a square cannot fit, so 5 px from square it is not snapped');
  const held = R.fromCorner({ start: tall, corner: 'se', dx: 0, dy: 0, ...odd, keepSquare: true });
  assert.deepEqual([held.width, held.height, held.square], [400, 395, false], 'nor kept square');
});

test('given the work area itself, the dragged corner stays on the display, and the smallest size still holds', () => {
  const area = { x: 0, y: 0, width: 1280, height: 800 };
  const b = R.fromCorner({ start: START, corner: 'se', dx: 2000, dy: 2000, min: MIN, max: area });
  assert.deepEqual([b.x, b.y, right(b), bottom(b)], [100, 200, 1280, 800]);
  const nw = R.fromCorner({ start: START, corner: 'nw', dx: -500, dy: -500, min: MIN, max: area });
  assert.deepEqual([nw.x, nw.y, right(nw), bottom(nw)], [0, 0, right(START), bottom(START)]);
  const edge = R.fromCorner({ start: { x: 1100, y: 0, width: 340, height: 300 }, corner: 'se', dx: 0, dy: 0, min: MIN, max: area });
  assert.deepEqual([edge.width, edge.height], [340, 300], 'a glass already past the edge keeps its smallest size');
});

test('a glass already running past the work area does not jump smaller when its corner is first moved', () => {
  // Two displays: the right one's work area starts at x 1920, and the glass straddles the boundary.
  const right2 = { x: 1920, y: 0, width: 1920, height: 1040 }, straddle = { x: 1735, y: 235, width: 518, height: 518 };
  assert.equal(R.fromCorner({ start: straddle, corner: 'nw', dx: 1, dy: 0, min: MIN, max: right2 }).width, 518, 'one pixel in snaps back to its own square');
  const one = R.fromCorner({ start: straddle, corner: 'nw', dx: 20, dy: 0, min: MIN, max: right2 });
  assert.deepEqual([one.width, one.height], [498, 518], 'twenty pixels in is twenty smaller, not the smallest glass');
  assert.equal(right(one), right(straddle), 'the opposite corner stays put');
  const out = R.fromCorner({ start: straddle, corner: 'nw', dx: -60, dy: 0, min: MIN, max: right2 });
  assert.equal(out.width, 518, 'a corner already off the display does not grow further off it');
  const back = R.fromCorner({ start: straddle, corner: 'nw', dx: 100, dy: 100, min: MIN, max: right2 });
  assert.deepEqual([back.width, back.height], [418, 418], 'and it shrinks as far as it is dragged');
  // One display, the glass moved partly above its top.
  const area = { x: 0, y: 0, width: 1920, height: 1040 }, high = { x: 600, y: -15, width: 518, height: 518 };
  const top = R.fromCorner({ start: high, corner: 'nw', dx: 20, dy: 0, min: MIN, max: area });
  assert.deepEqual([top.width, top.height, top.y], [498, 518, -15], 'moving a top grip sideways keeps the height it had');
  const se = R.fromCorner({ start: high, corner: 'se', dx: 40, dy: 40, min: MIN, max: area });
  assert.deepEqual([se.width, se.height], [558, 558], 'the corner on the display still grows as far as the display goes');
});

test('fromCorner answers a plain sentence for what it cannot read, and treats a bad move as none', () => {
  for (const start of [null, {}, { x: 0, y: 0, width: -5, height: 10 }, { x: NaN, y: 0, width: 10, height: 10 }, 'bounds']) {
    const out = R.fromCorner({ start, corner: 'se', dx: 1, dy: 1, min: MIN, max: MAX });
    assert.match(out.error, /^The window's size could not be read, so it was left as it was\.$/);
  }
  assert.match(R.fromCorner({ start: START, corner: 'middle', dx: 1, dy: 1 }).error, /^That corner is not one of the four, so the window was left as it was\.$/);
  assert.match(R.fromCorner().error, /could not be read/);
  assert.deepEqual(drag('se', NaN, 'far'), { ...START, square: true }, 'no move, no change');
  const free = R.fromCorner({ start: START, corner: 'se', dx: 40, dy: -300 });
  assert.deepEqual([free.width, free.height], [580, 240], 'no limits given: any size from 1 px');
  const junk = R.fromCorner({ start: START, corner: 'se', dx: 40, dy: 0, min: { w: 'big' }, max: { w: -1, h: Infinity } });
  assert.deepEqual([junk.width, junk.height], [580, 540], 'limits it cannot read are none');
});

test('fromCorner leaves everything it is given alone and answers whole pixels', () => {
  const input = { start: { x: 10.4, y: 20.6, width: 500.2, height: 300.7 }, corner: 'nw', dx: -3.3, dy: 7.7, min: { ...MIN }, max: { ...MAX } };
  const before = JSON.stringify(input);
  const out = R.fromCorner(input);
  assert.equal(JSON.stringify(input), before);
  for (const k of ['x', 'y', 'width', 'height']) assert.ok(Number.isInteger(out[k]), k);
});

test('scaled makes both sides bigger or smaller by one step with the ratio kept, inside the limits', () => {
  const limits = { min: MIN, max: MAX };
  assert.deepEqual(R.scaled({ w: 540, h: 540 }, 1, limits), { w: Math.round(540 * R.STEP), h: Math.round(540 * R.STEP) });
  assert.deepEqual(R.scaled({ w: 540, h: 540 }, -1, limits), { w: Math.round(540 / R.STEP), h: Math.round(540 / R.STEP) });
  const wide = R.scaled({ w: 800, h: 400 }, 1, limits);
  assert.ok(Math.abs(wide.w / wide.h - 2) < 0.01, 'the ratio is kept');
  assert.deepEqual(R.scaled({ w: 1800, h: 900 }, 1, limits), { w: 1900, h: 950 }, 'bigger stops at the largest, ratio kept');
  assert.deepEqual(R.scaled({ w: 400, h: 300 }, -1, limits), { w: 347, h: 260 }, 'smaller stops at the smallest, ratio kept');
  assert.deepEqual(R.scaled({ w: 340, h: 260 }, -1, limits), { w: 340, h: 260 }, 'already the smallest: no change');
  assert.deepEqual(R.scaled({ w: 540, h: 540 }, 1, R.LIMITS.orb), { w: Math.round(540 * R.STEP), h: Math.round(540 * R.STEP) }, 'LIMITS.orb works as it is');
  assert.deepEqual(R.scaled({ w: 540, h: 540 }, 'lots', limits), { w: 540, h: 540 }, 'a step it cannot read is none');
  assert.deepEqual(R.scaled({ w: 900, h: 900 }, 0, { min: MIN, max: { w: 300, h: 200 } }), { w: 200, h: 200 }, 'a tiny display wins');
  assert.match(R.scaled({ w: 0, h: 5 }, 1, limits).error, /^The orb's size could not be read\.$/);
  assert.match(R.scaled(null, 1).error, /could not be read/);
});

test('squared makes both sides their average, inside the limits', () => {
  const limits = { min: MIN, max: MAX };
  assert.deepEqual(R.squared({ w: 700, h: 400 }, limits), { w: 550, h: 550 });
  assert.deepEqual(R.squared({ w: 701, h: 400 }, limits), { w: 551, h: 551 }, 'half a pixel rounds up');
  assert.deepEqual(R.squared({ w: 1900, h: 300 }, { min: MIN, max: { w: 1900, h: 800 } }), { w: 800, h: 800 }, 'no taller than the display');
  assert.deepEqual(R.squared({ w: 340, h: 260 }, limits), { w: 340, h: 340 }, 'no smaller than the smallest long side');
  assert.deepEqual(R.squared({ w: 500, h: 500 }, limits), { w: 500, h: 500 });
  assert.deepEqual(R.squared({ w: 600, h: 500 }), { w: 550, h: 550 }, 'no limits given');
  assert.deepEqual(R.squared({ w: 600, h: 500 }, { min: { w: 900, h: 900 }, max: { w: 700, h: 400 } }), { w: 400, h: 400 }, 'the display wins');
  assert.match(R.squared({ w: 'x', h: 5 }, limits).error, /could not be read/);
  const size = { w: 700, h: 400 }, before = JSON.stringify(size);
  R.squared(size, limits); R.scaled(size, 1, limits);
  assert.equal(JSON.stringify(size), before);
});

test('fitted makes a size fit the limits with its ratio kept, so a square stays a square, and leaves one that fits alone', () => {
  const limits = { min: MIN, max: { w: 1023, h: 474 } };
  assert.deepEqual(R.fitted({ w: 611, h: 611 }, limits), { w: 474, h: 474 }, 'a square too tall for the display stays a square');
  assert.deepEqual(R.fitted({ w: 1850, h: 932 }, { min: MIN, max: { w: 1296, h: 628 } }), { w: 1247, h: 628 }, 'a rectangle keeps its ratio');
  assert.deepEqual(R.fitted({ w: 700, h: 400 }, limits), { w: 700, h: 400 }, 'a size that fits is left as it is');
  assert.deepEqual(R.fitted({ w: 100, h: 50 }, limits), { w: 520, h: 260 }, 'never under the smallest size, grown with its ratio kept');
  assert.deepEqual(R.fitted({ w: 1800, h: 260 }, { min: MIN, max: { w: 1296, h: 628 } }), { w: 1296, h: 260 }, 'a side the ratio would push under the smallest is held to it');
  assert.deepEqual(R.fitted({ w: 900, h: 900 }), { w: 900, h: 900 }, 'no limits given');
  assert.match(R.fitted({ w: 0, h: 5 }, limits).error, /could not be read/);
  const size = { w: 1850, h: 932 }, before = JSON.stringify(size);
  R.fitted(size, limits);
  assert.equal(JSON.stringify(size), before, 'the size given is left alone');
});

test('sizeFrom reads a remembered size: both sides, else an old side as a square, else the fallback', () => {
  const fallback = { w: 518, h: 518 };
  assert.deepEqual(R.sizeFrom({ cx: 1, cy: 2, w: 700, h: 400, size: 540 }, fallback), { w: 700, h: 400 });
  assert.deepEqual(R.sizeFrom({ cx: 1, cy: 2, size: 640 }, fallback), { w: 640, h: 640 }, 'an old record is a square of its side');
  assert.deepEqual(R.sizeFrom({ w: 700, size: 460 }, fallback), { w: 460, h: 460 }, 'one side alone is not a size');
  assert.deepEqual(R.sizeFrom({ w: 700.6, h: 399.5 }, fallback), { w: 701, h: 400 }, 'whole pixels');
  for (const bad of [null, undefined, 'big', 7, {}, { w: -1, h: 400 }, { w: '700', h: '400' }, { size: NaN }, { w: Infinity, h: 3 }, { w: 1e9, h: 400 }, { size: 0 }]) {
    assert.deepEqual(R.sizeFrom(bad, fallback), fallback, JSON.stringify(bad) || String(bad));
  }
  assert.deepEqual(R.sizeFrom(null, 580), { w: 580, h: 580 }, 'a fallback side is a square');
  assert.equal(R.sizeFrom(null, 'none'), null, 'nothing to fall back on');
  assert.equal(R.sizeFrom(null), null);
  const got = R.sizeFrom(null, fallback);
  assert.notEqual(got, fallback, 'a new object, never the fallback itself');
});

test('within holds each side inside the limits on its own, for a size read from a file', () => {
  const limits = { min: MIN, max: MAX };
  assert.deepEqual(R.within({ w: 3000, h: 100 }, limits), { w: 1900, h: 260 });
  assert.deepEqual(R.within({ w: 700, h: 400 }, limits), { w: 700, h: 400 });
  assert.deepEqual(R.within({ w: 700, h: 400 }, { min: MIN, max: { w: 300, h: 200 } }), { w: 300, h: 200 });
  assert.match(R.within({ w: 700 }, limits).error, /could not be read/);
});
