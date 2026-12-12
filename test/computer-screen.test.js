'use strict';
// lib/computer-screen.js: every display as the model sees it, a screenshot's size (scaled to at most 1280 px on its
// long side, never up), a region of a display, and a pixel in the latest screenshot mapped back to a real pixel on the
// screen, with display scaling right. Made-up displays only; nothing here looks at the screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const scr = require('../lib/computer-screen');

// Two displays as Electron gives them (bounds in DIP) with their physical rectangles: a 4K laptop at 150 percent and
// a 1080p display to its left at 100 percent.
const ELECTRON = [
  { id: 11, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1.5 },
  { id: 22, bounds: { x: -1920, y: 200, width: 1920, height: 1080 }, scaleFactor: 1 },
];
const PHYS = { 11: { x: 0, y: 0, width: 3840, height: 2160 }, 22: { x: -1920, y: 300, width: 1920, height: 1080 } };
const physical = d => PHYS[d.id];

test('fit scales the long side to 1280 at most, keeps the shape and never scales up', () => {
  assert.deepEqual(scr.fit(3840, 2160), { width: 1280, height: 720 });
  assert.deepEqual(scr.fit(1080, 1920), { width: 720, height: 1280 });
  assert.deepEqual(scr.fit(800, 600), { width: 800, height: 600 });
  assert.deepEqual(scr.fit(3000, 1), { width: 1280, height: 1 }, 'never 0 pixels');
  assert.deepEqual(scr.fit(1000, 500, 100), { width: 100, height: 50 });
});

test('displays are numbered from 1, the primary first, then left to right, each with its physical rectangle', () => {
  const list = scr.displays(ELECTRON, { primaryId: 11, physical });
  assert.deepEqual(list.map(d => [d.n, d.id, d.primary]), [[1, 11, true], [2, 22, false]]);
  assert.deepEqual(list[0].phys, PHYS[11]);
  assert.equal(list[0].scale, 1.5);
  assert.ok(Object.isFrozen(list[0]));
  const noPrimary = scr.displays(ELECTRON, { physical });
  assert.deepEqual(noPrimary.map(d => d.id), [22, 11], 'with no primary known, left to right');
});

test('a display whose rectangle cannot be read falls back to its bounds times its scale, and a broken one is left out', () => {
  const list = scr.displays([...ELECTRON, { id: 33, bounds: { x: 0, y: 0, width: 0, height: 10 }, scaleFactor: 1 }, null], { primaryId: 11, physical: () => { throw new Error('no'); } });
  assert.deepEqual(list.map(d => d.id), [11, 22]);
  assert.deepEqual(list[0].phys, { x: 0, y: 0, width: 3840, height: 2160 });
  assert.deepEqual(list[1].phys, { x: -1920, y: 200, width: 1920, height: 1080 });
});

test('a whole display maps its screenshot pixels to real pixels, the center of each pixel', () => {
  const [d] = scr.displays(ELECTRON, { primaryId: 11, physical });
  const m = scr.mapping(d);
  assert.deepEqual({ ...m.image }, { width: 1280, height: 720 });
  assert.equal(m.region, false);
  assert.deepEqual(scr.toPhysical(m, 0, 0), { ok: true, x: 1, y: 1 });
  assert.deepEqual(scr.toPhysical(m, 640, 360), { ok: true, x: 1921, y: 1081 });
  assert.deepEqual(scr.toPhysical(m, 1279, 719), { ok: true, x: 3838, y: 2158 });
});

test('a display left of the primary maps into negative screen pixels', () => {
  const d = scr.displays(ELECTRON, { primaryId: 11, physical })[1];
  const m = scr.mapping(d);
  assert.deepEqual({ ...m.image }, { width: 1280, height: 720 });
  assert.deepEqual(scr.toPhysical(m, 0, 0), { ok: true, x: -1920, y: 300 });
  assert.deepEqual(scr.toPhysical(m, 1279, 719), { ok: true, x: -1, y: 1379 });
});

test('a pixel outside the screenshot is refused with a sentence that says to take a new one', () => {
  const m = scr.mapping(scr.displays(ELECTRON, { primaryId: 11, physical })[0]);
  for (const [x, y] of [[1280, 0], [0, 720], [-1, 5], [5.5, 2], [NaN, 1]]) {
    const r = scr.toPhysical(m, x, y);
    assert.equal(r.ok, false, `${x},${y}`);
    assert.match(r.error, /outside the screenshot \(1280x720\)\. Take a new screenshot/);
  }
});

test('a region is given in the pixels of the display\'s whole screenshot, and maps back through it', () => {
  const d = scr.displays(ELECTRON, { primaryId: 11, physical })[0];
  const r = scr.regionMapping(d, { x: 640, y: 360, width: 320, height: 180 });
  assert.equal(r.ok, true);
  assert.equal(r.mapping.region, true);
  assert.deepEqual({ ...r.mapping.phys }, { x: 1920, y: 1080, width: 960, height: 540 });
  assert.deepEqual({ ...r.mapping.image }, { width: 960, height: 540 }, 'a region keeps its real pixels up to 1280');
  assert.deepEqual(scr.toPhysical(r.mapping, 0, 0), { ok: true, x: 1920, y: 1080 });
  assert.deepEqual(scr.toPhysical(r.mapping, 959, 539), { ok: true, x: 2879, y: 1619 });
});

test('a region outside its display, empty or not whole numbers is refused', () => {
  const d = scr.displays(ELECTRON, { primaryId: 11, physical })[0];
  for (const bad of [{ x: 1200, y: 0, width: 100, height: 10 }, { x: 0, y: 0, width: 0, height: 10 }, { x: -1, y: 0, width: 10, height: 10 }, { x: 0, y: 0, width: 10.5, height: 10 }, null, 'all']) {
    const r = scr.regionMapping(d, bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.error, /region/);
  }
});

test('describe names the display shown, its size, and how to see the others', () => {
  const list = scr.displays(ELECTRON, { primaryId: 11, physical });
  const text = scr.describe(scr.mapping(list[0]), list);
  assert.match(text, /^Display 1 of 2 \(primary\), 1280 by 720\./);
  assert.match(text, /Coordinates for the other tools are pixels in this image\./);
  assert.match(text, /Display 2 is 1920 by 1080 pixels; pass display 2 to see it\./);
  const region = scr.regionMapping(list[0], { x: 0, y: 0, width: 100, height: 100 }).mapping;
  assert.match(scr.describe(region, list), /^A region of display 1, 300 by 300\./, 'a region is shown at its real pixels, so it reads as a zoom');
  const one = scr.displays([ELECTRON[1]], { physical });
  assert.match(scr.describe(scr.mapping(one[0]), one), /^Display 1 of 1, 1280 by 720\. Coordinates for the other tools are pixels in this image\.$/);
});

test('pick finds a display by its number, else the primary, and says which numbers there are', () => {
  const list = scr.displays(ELECTRON, { primaryId: 11, physical });
  assert.equal(scr.pick(list, undefined).display.id, 11);
  assert.equal(scr.pick(list, 2).display.id, 22);
  assert.match(scr.pick(list, 3).error, /There is no display 3\. Displays: 1, 2\./);
  assert.match(scr.pick([], 1).error, /No display/);
});
