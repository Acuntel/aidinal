'use strict';
// web/satellites.js createSprites: the satellites' water drops in a page, one canvas each, drawn in the orb's own frame
// loop. Run here with stand-in canvases and the real lib/water.js maths on a recording 2D context: each drop's canvas
// goes where layout() put it, is painted again only when its glass, state or size changed, a drop gone takes its canvas
// with it, the moving ones settle a few at a time, and a running one is knocked now and then.
const test = require('node:test');
const assert = require('node:assert/strict');

const SATS = require('../web/satellites.js');
const W = require('../lib/water.js');
const LOOP = require('../lib/water-loop.js');

// A canvas that keeps its style and counts what was drawn on it.
function fakeCanvas() {
  const c = { width: 0, height: 0, style: {}, removed: false, draws: 0, remove() { this.removed = true; } };
  const noop = () => {};
  const g = new Proxy({ canvas: c }, { get: (t, k) => (k in t ? t[k] : k === 'createRadialGradient' || k === 'createLinearGradient' ? () => ({ addColorStop: noop }) : k === 'stroke' ? () => { c.draws += 1; } : noop),
    set: (t, k, v) => { t[k] = v; return true; } });
  c.getContext = () => g;
  return c;
}
class Path2D { moveTo() {} quadraticCurveTo() {} closePath() {} bezierCurveTo() {} rect() {} addPath() {} }

function setup(extra = {}) {
  const made = [], layer = { kids: [], append(c) { this.kids.push(c); } };
  let rnd = 0;
  const sprites = SATS.createSprites({ water: { ...W, drawWater: (g, b, o) => W.drawWater(g, b, { ...o, Path2D }), drawGlow: (g, b, s, o) => W.drawGlow(g, b, s, { ...o, Path2D }) },
    rest: LOOP.REST, layer, make: () => { const c = fakeCanvas(); made.push(c); return c; }, random: () => (rnd = (rnd + 0.37) % 1),
    now: () => ({ phase: 1, jiggle: 0.4, paused: false, dpr: 1.5 }), ...extra });
  return { sprites, made, layer };
}
const drop = (id, fields = {}) => ({ id, x: 0, y: -80, r: 12, state: 'running', running: true, ...fields });

test('each drop gets a canvas where layout put it, painted again only when its glass, state or size changed', () => {
  const { sprites, made, layer } = setup();
  sprites.place([drop('a'), drop('b', { x: 40, state: 'done', running: false })], { x: 100, y: 90 }, () => '#2563EB');
  assert.equal(made.length, 2);
  assert.equal(layer.kids.length, 2);
  const [a, b] = made;
  const half = parseFloat(a.style.width) / 2;
  assert.ok(Math.abs(parseFloat(a.style.left) - (100 - half)) < 0.11 && Math.abs(parseFloat(a.style.top) - (90 - 80 - half)) < 0.11, JSON.stringify(a.style));
  assert.ok(half > 12, 'the canvas has room past the drop for its line and light');
  assert.deepEqual([a.style.opacity, b.style.opacity], ['1', '.62'], 'a finished drop is quieter');
  assert.ok(a.width > 0 && a.draws > 0, 'the running drop is painted, with its line');
  const drawn = a.draws;
  sprites.place([drop('a', { x: 5 }), drop('b', { x: 40, state: 'done', running: false })], { x: 100, y: 90 }, () => '#2563EB');
  assert.equal(a.draws, drawn, 'moved only: not painted again');
  sprites.place([drop('a', { state: 'failed', running: false })], { x: 100, y: 90 }, () => '#2563EB');
  assert.ok(a.draws > drawn, 'a new state is painted');
  assert.equal(b.removed, true, 'a drop gone takes its canvas with it');
  assert.equal(sprites.moving(), true, 'a new drop arrives with a small knock');
});

test('each frame the moving drops settle and a few are painted again, a running one is knocked now and then, and at rest nothing moves', () => {
  const { sprites, made } = setup();
  const list = Array.from({ length: 6 }, (_, i) => drop('d' + i, { x: i * 30, state: 'done', running: false }));
  sprites.place(list, { x: 0, y: 0 }, () => '#15803D');
  const before = made.map(c => c.draws);
  sprites.step(1);
  assert.equal(made.filter((c, i) => c.draws > before[i]).length, 3, 'at most three drops painted a frame');
  for (let f = 0; f < 4000 && sprites.moving(); f++) sprites.step(1);
  assert.equal(sprites.moving(), false, 'finished drops come to rest');
  const running = setup();
  running.sprites.place([drop('r')], { x: 0, y: 0 }, () => '#15803D');
  for (let f = 0; f < 4000 && running.sprites.moving(); f++) running.sprites.step(1);
  let knocked = false;
  for (let f = 0; f < 50; f++) { running.sprites.step(1); knocked = knocked || running.sprites.moving(); }
  assert.equal(knocked, true, 'a running drop is knocked again within 45 frames');
  const still = setup({ now: () => ({ phase: 1, jiggle: 0.4, paused: true, dpr: 1 }) });
  still.sprites.place([drop('x')], { x: 0, y: 0 }, () => '#15803D');
  for (let f = 0; f < 200; f++) still.sprites.step(1);
  assert.equal(still.sprites.moving(), false, 'under reduced motion no drop is knocked');
  const empty = setup();
  empty.sprites.place([], { x: 0, y: 0 }, () => '#000000');
  empty.sprites.step(1);
  assert.equal(empty.sprites.moving(), false);
  assert.throws(() => SATS.createSprites({ water: W, rest: 1e-6 }), /needs the water and a layer/);
});
