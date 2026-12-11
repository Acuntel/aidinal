'use strict';
// lib/water.js on its own: the look's defaults, the limits on a knock, the kept area, the open orb's calm skin at
// every open size, the state glow drawn from the skin, and no trace of the old wake rings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const W = require('../lib/water.js');
const { seededRandom, makeRecorder } = require('../test-support/mock-dom.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'lib', 'water.js'), 'utf8');
const SIZES = [460, 540, 640];          // the open orb's sides (main.js SIZES); the glass is 22 px less, the window 48 more
const LINES = 'put overhead and profit above tax in the summary then show me the estimate for the kitchen'.split(' ');

const radii = pts => pts.map(([x, y]) => Math.hypot(x, y));
const area = pts => Math.abs(pts.reduce((a, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return a + x * v - u * y; }, 0)) / 2;
const shaken = seed => {
  const rng = seededRandom(seed);
  let body = { ...W.waterBody(), x: 0, y: 0 };
  for (let f = 0; f < 90; f++) {
    if (f % 9 === 0) body = W.wordPush(body, 4 + (f % 7), {}, rng);
    body = W.stepBody(body, { x: 220 * Math.sin(f * .2), y: 120 * Math.cos(f * .13), dragging: f < 60 }, 1, { jiggle: 1 });
  }
  return body;
};

test('the look is Jiggle 0.4 and open depth 0.3 when /api/state has no look, and bad values never get through', () => {
  assert.deepEqual(W.readLook({ models: [] }), { jiggle: 0.4, openDepth: 0.3 });
  assert.deepEqual(W.readLook(undefined), { jiggle: 0.4, openDepth: 0.3 });
  assert.deepEqual(W.readLook({ look: null }), { jiggle: 0.4, openDepth: 0.3 });
  assert.deepEqual(W.readLook({ look: { jiggle: 1, openDepth: 0.5 } }), { jiggle: 1, openDepth: 0.5 });
  assert.deepEqual(W.readLook({ look: { jiggle: '1', openDepth: NaN } }), { jiggle: 0.4, openDepth: 0.3 });
  assert.deepEqual(W.readLook({ look: { jiggle: 9, openDepth: -2 } }), { jiggle: 1.2, openDepth: 0 });
  assert.equal(W.LOOK.jiggle, 0.4);
});

test('a knock is held to 0.075, is inert while paused, and never changes the body it was given', () => {
  const body = { ...W.waterBody(), x: 0, y: 0 }, before = JSON.stringify(body);
  const hard = W.disturb(W.disturb(body, 0.7, 5), 0.7, 5);
  for (const m of hard.modes) { assert.ok(Math.abs(m.vc) <= 0.075 && Math.abs(m.vs) <= 0.075); }
  assert.ok(hard.modes.some(m => Math.abs(m.vc) === 0.075 || Math.abs(m.vs) === 0.075), 'a hard knock reaches the limit');
  assert.equal(W.disturb(body, 1, 0.05, { paused: true }), body);
  assert.equal(JSON.stringify(body), before, 'the given body is left alone');
  const stepped = W.stepBody(hard, { x: 40, y: 0, dragging: true }, 1, {});
  assert.notEqual(stepped, hard);
  assert.ok(Math.abs(hard.modes[0].vc) <= 0.075 && hard.x === 0, 'stepping makes a new body');
});

test('the skin keeps its area however it is shaken', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const body = shaken(seed), pts = W.skinPoints(body, null, { phase: seed, index: 1 });
    assert.ok(Math.abs(area(pts) - Math.PI) / Math.PI < 0.005, `area ${area(pts)} at seed ${seed}`);
    const spread = Math.max(...radii(pts)) - Math.min(...radii(pts));
    assert.ok(spread > 0.1, 'the shaken drop really is out of round');
  }
});

// The open orb, dragged about for 300 frames while words arrive at the mock's own pace (every 18 frames). Each frame's
// skin is drawn twice, with the open range and without it, to count the points the range had to hold in.
const RANGE_HOLDS_UNDER = 0.05;   // depth 0.3 leaves the range at most 1.8 percent of points; depth 1 gives it 38 to 45
function openRun(size, seed) {
  const view = W.orbView({ open: true, look: W.readLook({}), diameter: size - 22, side: size + 48 }), rng = seededRandom(seed);
  let body = { ...W.waterBody(), x: 0, y: 0 }, lo = Infinity, hi = 0, held = 0, points = 0;
  for (let f = 0; f < 300; f++) {
    if (f % 18 === 0) body = W.wordPush(body, LINES[(f / 18) % LINES.length].length, {}, rng);
    const loop = f < 150 ? { x: 180 * Math.cos(f * .105), y: 140 * Math.sin(f * .13) } : { x: f < 230 ? (f - 150) * 14 : 1120, y: 0 };
    body = W.stepBody(body, { ...loop, dragging: f < 230 }, 1, { jiggle: W.LOOK.jiggle });
    const o = { ...view, phase: f / 60, index: 1 }, r = radii(W.skinPoints(body, null, o)), free = radii(W.skinPoints(body, null, { ...o, range: null }));
    lo = Math.min(lo, ...r); hi = Math.max(hi, ...r);
    held += r.filter((x, j) => Math.abs(x - free[j]) > 1e-12).length; points += r.length;
  }
  return { lo, hi, view, held: held / points };
}

test('open depth 0.3 keeps the skin within 0.934 to 1.084 of the radius through 300 frames of dragging and words at 460, 540 and 640', () => {
  assert.equal(W.orbView({ open: true, look: W.readLook({}) }).depth, 0.3, 'an open orb moves 0.3 as much as a small one');
  assert.equal(W.orbView({ open: true, look: W.readLook({ look: { openDepth: 0.5 } }) }).depth, 0.5, 'the look sets the open depth');
  for (const size of SIZES) {
    for (let seed = 1; seed <= 40; seed++) {
      const { lo, hi, view, held } = openRun(size, seed), radius = (size - 22) / 2, at = `size ${size} seed ${seed}`;
      assert.ok(lo >= 0.934 && hi <= 1.084, `${at}: ${lo.toFixed(4)} to ${hi.toFixed(4)}`);
      assert.ok(hi - lo > 0.05, `${at}: the open skin still moves (${(hi - lo).toFixed(4)})`);
      assert.ok(held < RANGE_HOLDS_UNDER, `${at}: the depth keeps the skin in the band and the range only holds in odd points (${(held * 100).toFixed(2)} percent)`);
      assert.ok(lo > W.FACE, 'the face never shows outside the water');
      assert.ok(hi * radius + 0.007 * radius < (size + 48) / 2, 'the water never leaves the window');
      assert.ok(view.extent * (size - 22) <= size + 48 + 1e-9, 'the canvas is no wider than the window');
    }
  }
  const small = W.orbView({ open: false });
  assert.deepEqual([small.depth, small.range, small.extent], [1, null, W.EXTENT], 'a small orb is the mock\'s own drop');
});

test('the open range only eases shapes past its knee and never reaches its edges', () => {
  const body = shaken(9), view = W.orbView({ open: true, diameter: 518, side: 588 });
  const free = radii(W.skinPoints(body, null, { depth: view.depth, phase: 2 }));
  const held = radii(W.skinPoints(body, null, { ...view, phase: 2 }));
  held.forEach((r, j) => {
    assert.ok(r > 0.934 && r < 1.084);
    if (Math.abs(free[j] - 1) <= 0.6 * 0.066) assert.ok(Math.abs(r - free[j]) < 1e-12, 'gentle shapes are drawn exactly');
  });
  const wild = { ...W.waterBody(), modes: W.waterBody().modes.map(m => ({ ...m, c: 0.34 })) };
  const pinned = radii(W.skinPoints(wild, null, { range: [0.934, 1.084], depth: 1, paused: true }));
  assert.ok(Math.min(...pinned) > 0.934 && Math.max(...pinned) < 1.084);
});

test('a word pushes once at a random side, harder when longer, and only its length is used', () => {
  const body = { ...W.waterBody(), x: 0, y: 0 };
  let calls = 0;
  const rng = () => { calls++; return 0.25; };
  const short = W.wordPush(body, 2, {}, rng), long = W.wordPush(body, 10, {}, rng), longer = W.wordPush(body, 40, {}, rng);
  assert.equal(calls, 3, 'one random side per word');
  const swell = b => Math.hypot(...b.voice.map(m => m.vc));
  assert.ok(swell(long) > swell(short), 'a longer word pushes harder');
  assert.equal(swell(longer), swell(long), 'past ten letters it pushes no harder');
  assert.ok(long.flowY > 0 && Math.abs(long.flowX) < 1e-9, 'the light sloshes toward the side it was pushed from');
  assert.deepEqual(W.wordPush(body, NaN, {}, rng).voice, W.wordPush(body, 0, {}, rng).voice, 'a length that is not a number counts as none');
  for (let i = 0; i < 40; i++) {
    const b = W.wordPush(body, 10, { strength: 4 }, () => i / 40);
    for (const m of b.voice) assert.ok(Math.abs(m.vc) <= W.TALK.top && Math.abs(m.vs) <= W.TALK.top);
  }
});

test('the voice waves stay within reach and settle on their own', () => {
  let body = { ...W.waterBody(), x: 0, y: 0 };
  for (let i = 0; i < 30; i++) body = W.integrateVoice(W.pushVoice(body, i, 0.2), 1);
  for (const m of body.voice) assert.ok(Math.abs(m.c) <= W.TALK.reach && Math.abs(m.s) <= W.TALK.reach);
  for (let i = 0; i < 400; i++) body = W.integrateVoice(body, 1);
  assert.ok(W.energy(body) < 1e-10);
});

test('a held drop trails the hold, settles at it when let go, and bounces off its bounds', () => {
  let body = W.waterBody();
  body = W.stepBody(body, { x: 50, y: 60 }, 1, {});
  assert.deepEqual([body.x, body.y], [50, 60], 'a new drop starts where it is held');
  body = W.stepBody(body, { x: 150, y: 60, dragging: true }, 1, {});
  assert.ok(body.x > 50 && body.x < 150, 'it trails the hold');
  for (let f = 0; f < 600; f++) body = W.stepBody(body, { x: 150, y: 60 }, 1, {});
  assert.ok(Math.abs(body.x - 150) < 0.05 && W.energy(body) < 1e-8, 'and comes to rest there');
  const bounced = W.stepBody({ ...W.waterBody(), x: 99, y: 0, vx: 20 }, { x: 99, y: 0 }, 1, { bounds: [0, 100, -10, 10] });
  assert.ok(bounced.x === 100 && bounced.vx < 0, 'a wall sends it back');
  assert.equal(W.stepBody(body, { x: 0, y: 0 }, 0, {}), body, 'no time, no step');
});

test('pressing dents the drop and letting go flicks it, both scaled by Jiggle', () => {
  const body = { ...W.waterBody(), x: 0, y: 0, vx: 12, vy: -5 };
  const weak = W.press(body, 1, { jiggle: 0.2 }), strong = W.press(body, 1, { jiggle: 1 });
  assert.ok(Math.abs(strong.modes[0].vc) > Math.abs(weak.modes[0].vc));
  assert.equal(W.press(body, 1, { jiggle: 0 }).modes[0].vc, 0);
  const flick = W.release(body, { jiggle: 1 });
  assert.ok(flick.modes.some(m => m.vc !== 0 || m.vs !== 0));
  assert.equal(W.release(body, { jiggle: 1, paused: true }), body);
});

test('drawWater sizes its canvas like the mock and draws an open orb no wider than its window', () => {
  const rec = makeRecorder();
  const pts = W.drawWater(rec.ctx, { ...W.waterBody(), x: 0, y: 0 }, { diameter: 116, dpr: 1.8, color: '#E2620E', Path2D: rec.Path2D });
  assert.equal(rec.canvas.width, Math.ceil(116 * 1.65 * 1.8));
  assert.equal(pts.length, W.SAMPLES);
  assert.ok(rec.log.some(e => e[0] === 'addColorStop' && e[3] === 'rgba(226,98,14,.65)'), 'the glass is the model\'s colour');
  const open = makeRecorder(), view = W.orbView({ open: true, diameter: 518, side: 588 });
  W.drawWater(open.ctx, { ...W.waterBody(), x: 0, y: 0 }, { diameter: 518, dpr: 3, ...view, Path2D: open.Path2D });
  assert.equal(open.canvas.width, Math.ceil(588 * 1.8), 'the device pixel ratio stops at 1.8 and the side at the window');
  assert.ok(open.log.some(e => e[0] === 'clearRect' && Math.abs(e[1] + 588 / 518) < 1e-12));
  const odd = makeRecorder();
  W.drawWater(odd.ctx, { ...W.waterBody(), x: 0, y: 0 }, { diameter: 100, color: 'not a colour', Path2D: odd.Path2D });
  assert.ok(odd.log.some(e => e[0] === 'addColorStop' && e[3] === 'rgba(159,180,172,.65)'), 'a bad colour falls back to grey glass');
  assert.throws(() => W.drawWater(odd.ctx, W.waterBody(), { diameter: 10 }), /Path2D/);
});

// The glow drawn after the water on the same canvas: what it set, and the outline it stroked.
function glowOf(state, diameter, view, body = W.waterBody()) {
  const rec = makeRecorder(), o = { ...view, diameter, dpr: 1.8, phase: 1, Path2D: rec.Path2D };
  const points = W.drawWater(rec.ctx, body, o), from = rec.log.length, drew = W.drawGlow(rec.ctx, body, state, { ...o, points });
  const log = rec.log.slice(from), width = rec.canvas.width, unit = width / (2 * view.extent);
  return { drew, log, points, width, unit, sets: Object.fromEntries(log.filter(e => e[0] === 'set').map(e => [e[1], e[2]])), perPx: unit / (diameter / 2) };
}

// Plays a recorded drawing back: at each fill and stroke, what was set, how far it was moved and which clips held.
function replay(log) {
  const stack = [], draws = [];
  let at = { sets: {}, tx: 0, ty: 0, clips: [] };
  for (const [op, ...args] of log) {
    if (op === 'save') stack.push(at);
    else if (op === 'restore') at = stack.pop();
    else if (op === 'set') at = { ...at, sets: { ...at.sets, [args[0]]: args[1] } };
    else if (op === 'translate') at = { ...at, tx: at.tx + args[0], ty: at.ty + args[1] };
    else if (op === 'clip') at = { ...at, clips: [...at.clips, args] };
    else if (op === 'fill' || op === 'stroke') draws.push({ op, path: args[0] && args[0].path, ...at });
  }
  return draws;
}

test('drawGlow strokes the skin in mint #c2efd0 for working and orange #ff8a1f for needs you', () => {
  const body = shaken(3), want = { working: '#c2efd0', listening: '#ffffff' };
  for (const state of ['done', 'waiting', 'question', 'keys', 'failed', 'needs']) want[state] = '#ff8a1f';
  for (const [state, color] of Object.entries(want)) {
    const { drew, log, points, sets } = glowOf(state, 116, W.orbView({ open: false }), body);
    assert.equal(drew, true);
    assert.equal(sets.strokeStyle, color, state);
    assert.equal(sets.shadowColor, state === 'listening' ? '#bff4ce' : color, state);
    const curves = log.filter(e => e[0] === 'path.quadraticCurveTo'), gap = 1 + 6 / 58;
    assert.equal(curves.length, points.length, 'the glow follows every point of the skin');
    curves.forEach((e, j) => { assert.ok(Math.abs(e[2] - points[j][0] * gap) < 1e-12 && Math.abs(e[3] - points[j][1] * gap) < 1e-12); });
    assert.equal(log.filter(e => e[0] === 'save').length, log.filter(e => e[0] === 'restore').length);
    assert.ok(log.some(e => e[0] === 'stroke'));
  }
  const idle = makeRecorder();
  assert.equal(W.drawGlow(idle.ctx, body, 'idle', { Path2D: idle.Path2D }), false);
  assert.equal(idle.log.length, 0, 'idle draws nothing');
  assert.equal(W.glowColor('working'), '#c2efd0');
  assert.equal(W.glowColor('question'), '#ff8a1f');
});

test('the glow is as fine on an open orb as on a small one: 2 px, 3 px when it needs you, 6 px out, glowing 26 px', () => {
  const views = { 96: W.orbView({ open: false }), 116: W.orbView({ open: false }), 518: W.orbView({ open: true, diameter: 518, side: 588 }) };
  for (const [size, view] of Object.entries(views)) {
    const radius = Number(size) / 2;
    for (const [state, width, blur] of [['working', 2, 26], ['waiting', 3, 26], ['listening', 2, 34]]) {
      const { sets, perPx, log, points } = glowOf(state, Number(size), view);
      assert.ok(Math.abs(sets.lineWidth * radius - width) < 1e-9, `${size} ${state}: ${sets.lineWidth * radius} px wide`);
      assert.ok(Math.abs(sets.shadowBlur - blur * perPx) < 1e-9, `${size} ${state}: blur ${sets.shadowBlur / perPx} px`);
      const first = log.find(e => e[0] === 'path.quadraticCurveTo');
      assert.ok(Math.abs(Math.hypot(first[2], first[3]) - Math.hypot(...points[0]) * (1 + 6 / radius)) < 1e-9, `${size} ${state}: 6 px outside`);
    }
  }
  const wide = glowOf('working', 116, W.orbView({ open: false }));
  const custom = makeRecorder(), points = W.drawWater(custom.ctx, W.waterBody(), { diameter: 116, Path2D: custom.Path2D });
  W.drawGlow(custom.ctx, W.waterBody(), 'working', { points, diameter: 116, width: 50, blur: -4, alpha: 0.5, Path2D: custom.Path2D });
  const sets = Object.fromEntries(custom.log.filter(e => e[0] === 'set').map(e => [e[1], e[2]]));
  assert.ok(sets.lineWidth * 58 <= 8 && sets.shadowBlur === 0 && sets.globalAlpha === 0.5, 'widths and blurs stay in range');
  assert.ok(wide.sets.lineWidth > 0);
});

test('the halo can breathe while the line holds: halo scales only the light the outline casts', () => {
  const draw = halo => {
    const rec = makeRecorder(), o = { diameter: 116, dpr: 1.8, Path2D: rec.Path2D }, points = W.drawWater(rec.ctx, W.waterBody(), o), from = rec.log.length;
    W.drawGlow(rec.ctx, W.waterBody(), 'working', { ...o, points, alpha: 0.8, halo });
    return replay(rec.log.slice(from));
  };
  const alphaOf = (draws, op) => draws.filter(d => d.op === op).map(d => d.sets.globalAlpha);
  const soft = draw(0.5), full = draw(undefined), none = draw(0);
  assert.deepEqual(alphaOf(soft, 'fill'), [0.4], 'the halo at half: 0.8 times 0.5');
  assert.deepEqual(alphaOf(soft, 'stroke'), [0.8], 'the line keeps its own strength');
  assert.deepEqual([alphaOf(full, 'fill'), alphaOf(full, 'stroke')], [[0.8], [0.8]], 'no halo given is the whole halo');
  assert.deepEqual([alphaOf(none, 'fill'), alphaOf(none, 'stroke')], [[], [0.8]], 'a halo of 0 casts no light');
});

// OrbStates.png has the glow at about 45 percent just outside the ring, falling off over some 26 px: the whole outline
// casts it, as the old CSS halo's box cast its box-shadow. tools/render/screens/orb.js measures those pixels.
test('the glow is cast by the whole outline, outward only, and glows 26 px (34 while listening) like the old halo', () => {
  const cases = [['done', 116, W.orbView({ open: false }), '#ff8a1f', 26], ['working', 518, W.orbView({ open: true, diameter: 518, side: 588 }), '#c2efd0', 26],
    ['listening', 96, W.orbView({ open: false }), '#bff4ce', 34]];
  for (const [state, diameter, view, shadow, blur] of cases) {
    const { log, points, width, unit, perPx } = glowOf(state, diameter, view, shaken(4)), gap = 1 + 6 / (diameter / 2);
    const draws = replay(log), halo = draws.find(d => d.op === 'fill'), line = draws.find(d => d.op === 'stroke');
    assert.ok(halo && line, `${state}: a halo, then the line`);
    assert.ok(draws.indexOf(halo) < draws.indexOf(line), `${state}: the line is drawn over its halo`);
    assert.equal(halo.path, line.path, `${state}: the halo comes from the same outline the line follows`);
    assert.equal(halo.sets.shadowColor, shadow, state);
    assert.ok(Math.abs(halo.sets.shadowBlur - blur * perPx) < 1e-9, `${state}: the halo glows ${blur} px`);
    // the outline is filled away from the canvas and only its shadow is brought back, exactly over the outline
    assert.ok(halo.ty === 0 && !halo.sets.shadowOffsetY && Math.abs(halo.sets.shadowOffsetX + halo.tx * unit) < 1e-9, `${state}: the light lands on the outline`);
    const leftmost = width / 2 + Math.min(...points.map(([x]) => x * gap)) * unit;
    assert.ok(leftmost + halo.tx * unit > width, `${state}: the fill itself never lands on the canvas`);
    // it falls only outside the outline: an even-odd clip of the whole canvas and the outline
    assert.equal(halo.clips.length, 1);
    const [{ path: outside }, rule] = halo.clips[0], e = view.extent;
    assert.equal(rule, 'evenodd');
    assert.ok(log.some(x => x[0] === 'path.rect' && x[1] === outside && [-e, -e, 2 * e, 2 * e].every((v, k) => Math.abs(x[2 + k] - v) < 1e-12)), `${state}: the clip covers the canvas`);
    assert.ok(log.some(x => x[0] === 'path.addPath' && x[1] === outside && x[2].path === line.path), `${state}: and cuts the outline out of it`);
    // the line itself keeps no clip and no offset
    assert.ok(line.clips.length === 0 && line.tx === 0 && !line.sets.shadowOffsetX, `${state}: the line is drawn where the skin is`);
  }
});

test('every function falls back to its defaults when it is given less', () => {
  const body = { ...W.waterBody(), x: 0, y: 0 };
  const pushed = W.wordPush(body, 5);
  assert.ok(pushed !== body && pushed.voice.some(m => m.vc !== 0), 'no options and no random source still push');
  const held = W.stepBody({ ...body, x: 4, y: -2 }, undefined, 1);
  assert.deepEqual([held.x, held.y], [4, -2], 'with nothing held, a drop at rest stays where it is');
  const floor = W.stepBody({ ...W.waterBody(), x: 0, y: 9, vy: 20 }, { x: 0, y: 9 }, 1, { bounds: [-100, 100, -10, 10] });
  assert.ok(floor.y === 10 && floor.vy < 0, 'the floor sends it back up');
  assert.equal(W.skinPoints(body).length, W.SAMPLES);
  assert.equal(W.orbView({ open: true }).extent, W.EXTENT, 'with no sizes, the open canvas is the mock\'s');
  const rec = makeRecorder(), points = W.drawWater(rec.ctx, body, { color: '226,98,14', Path2D: rec.Path2D });
  assert.equal(rec.canvas.width, Math.ceil(W.EXTENT), 'no diameter draws a one pixel drop');
  assert.ok(rec.log.some(e => e[0] === 'addColorStop' && e[3] === 'rgba(226,98,14,.65)'), 'an "r,g,b" colour is taken as it is');
  assert.equal(W.drawGlow(rec.ctx, body, 'working', { Path2D: rec.Path2D }), true, 'the glow finds its own points');
  const bare = { save() {}, restore() {}, stroke() {} };
  assert.equal(W.drawGlow(bare, body, 'done', { points, Path2D: rec.Path2D }), true);
  assert.equal(bare.shadowBlur, 0, 'a context without a canvas draws no blur');
  assert.equal(W.energy({ ...W.waterBody(), voice: undefined }), 0);
});

test('there is no wake, ring or drawWakes anywhere in the water', () => {
  assert.doesNotMatch(SOURCE, /drawWakes|\bwakes?\b|\brings?\b|lastWake/i);
  assert.ok(!Object.keys(W).some(k => /wake|ring/i.test(k)), 'nothing exported for wakes');
  assert.equal(SOURCE.split(/\r?\n/, 1)[0], '// page-safe', 'the first line, read the same on an LF or a CRLF checkout');
});

test('the energy of a still drop is zero and grows with any motion', () => {
  const still = { ...W.waterBody(), x: 0, y: 0 };
  assert.equal(W.energy(still), 0);
  assert.ok(W.energy({ ...still, vx: 1 }) > 0);
  assert.ok(W.energy(W.press(still, 0, { jiggle: 1 })) > 0);
  assert.ok(W.energy({ ...still, sloshX: 0.1 }) > 0);
});

test('makeAngles falls back to 128 samples and is frozen', () => {
  assert.equal(W.makeAngles(3).length, W.SAMPLES);
  assert.equal(W.makeAngles(64).length, 64);
  assert.ok(Object.isFrozen(W.ANGLES) && Object.isFrozen(W.ANGLES[0]));
});
