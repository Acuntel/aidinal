'use strict';
// lib/water.js against Brady's own code: voice-orb-mock.html run whole in a vm, and water-terminal-mock.html's
// disturb and integrateSkin. golden.json holds today's mock results for when the mocks are not in the repo.
// Write it again with: AIDINAL_WRITE_GOLDEN=1 node --test test/water-parity.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const W = require('../lib/water.js');
const { seededRandom, makeRecorder, normalize, loadVoiceMock, loadWaterMock } = require('../test-support/mock-dom.js');

const GOLDEN = path.join(__dirname, 'fixtures', 'water', 'golden.json');
const WRITE = process.env.AIDINAL_WRITE_GOLDEN === '1';
const SEED = 20261208, FRAMES = 300, CHECK_EVERY = 25;
const WORDS = ['put', 'overhead', 'and', 'profit', 'above', 'tax', 'in', 'the', 'summary', 'then', 'show', 'me', 'quantities', 'for'];
const ORB = 170;   // the mock's stub orb is 170 px square, so a press is measured from (85, 85)

// The same afternoon for both: a press, a long drag in loops, a release flick, a hard shove, words at fixed frames,
// and a few short frames like the mock's frame loop makes when a frame comes late.
function events(f) {
  const out = [];
  if (f === 20) out.push({ press: { clientX: 52, clientY: 140 } });
  if (f > 20 && f < 140) out.push({ move: { clientX: 52 + 160 * Math.sin(f * 0.11), clientY: 140 + 90 * Math.sin(f * 0.07) } });
  if (f === 140) out.push({ release: true });
  if (f === 200) out.push({ press: { clientX: 120, clientY: 30 } });
  if (f > 200 && f < 214) out.push({ move: { clientX: 120 + (f - 200) * 41, clientY: 30 - (f - 200) * 9 } });
  if (f === 214) out.push({ release: true });
  if (f >= 30 && (f - 30) % 17 === 0) out.push({ word: WORDS[((f - 30) / 17) % WORDS.length] });
  out.push(...(f % 50 === 7 ? [{ step: 0.37 }, { step: 0.63 }] : [{ step: 1 }]));
  return out;
}

function stateOf(p) {
  const m = x => [x.n, x.c, x.s, x.vc, x.vs];
  return { x: p.x, y: p.y, vx: p.vx, vy: p.vy, sloshX: p.sloshX, sloshY: p.sloshY, flowX: p.flowX, flowY: p.flowY,
    modes: Array.from(p.modes, m), voice: Array.from(p.voice, m) };   // Array.from: arrays of this realm, not the vm's
}

function runMock(mock, jiggle) {
  const a = mock.api, p = a.bodies[1], el = a.orbs[1], frames = [];
  a.set('jiggle', jiggle); a.set('strength', 1); a.set('paused', false);
  const fire = (type, e) => el.listeners[type].forEach(fn => fn({ button: 0, pointerId: 1, preventDefault() {}, ...e }));
  for (let f = 0; f < FRAMES; f++) {
    for (const ev of events(f)) {
      if (ev.press) fire('pointerdown', ev.press);
      else if (ev.move) fire('pointermove', ev.move);
      else if (ev.release) fire('pointerup', {});
      else if (ev.word) a.onWord(ev.word);
      else a.step(p, 1, ev.step);
    }
    frames.push(stateOf(p));
  }
  return frames;
}

function startOf(mock) {
  if (mock) { const p = mock.api.bodies[1]; return { x: p.x, y: p.y, bounds: mock.api.bounds() }; }
  return golden().start;
}

function runLib(jiggle, start) {
  const opts = { jiggle, strength: 1, bounds: start.bounds }, rng = seededRandom(SEED), frames = [];
  let body = { ...W.waterBody(), x: start.x, y: start.y }, hold = { x: start.x, y: start.y, dragging: false }, grip = null;
  for (let f = 0; f < FRAMES; f++) {
    for (const ev of events(f)) {
      if (ev.press) {
        const { clientX, clientY } = ev.press;
        body = W.press(body, Math.atan2(clientY - 0 - ORB / 2, clientX - 0 - ORB / 2), opts);
        grip = { dx: body.x - clientX, dy: body.y - clientY }; hold = { ...hold, dragging: true };
      } else if (ev.move) hold = { x: ev.move.clientX + grip.dx, y: ev.move.clientY + grip.dy, dragging: true };
      else if (ev.release) { hold = { ...hold, dragging: false }; grip = null; body = W.release(body, opts); }
      else if (ev.word) body = W.wordPush(body, ev.word.length, opts, rng);
      else body = W.stepBody(body, hold, ev.step, opts);
    }
    frames.push(stateOf(body));
  }
  return frames;
}

let cachedGolden = null;
function golden() {
  if (!cachedGolden) cachedGolden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  return cachedGolden;
}
const fixed = (v, places) => (typeof v === 'number' ? Number(v.toFixed(places)) : Array.isArray(v) ? v.map(x => fixed(x, places)) :
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fixed(x, places)])) : v);
const checkpoints = frames => frames.map((s, f) => [f, s]).filter(([f]) => f % CHECK_EVERY === CHECK_EVERY - 1);

function assertClose(actual, expected, tol, where) {
  if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) <= tol, `${where}: ${actual} is not ${expected}`);
    return;
  }
  if (Array.isArray(expected)) { expected.forEach((e, i) => assertClose(actual[i], e, tol, where + '[' + i + ']')); return; }
  for (const k of Object.keys(expected)) assertClose(actual[k], expected[k], tol, where + '.' + k);
}

// The drawings the parity test compares: a shaken drop, a big one at 1.8 dpr, a still one, and a round one.
function drawCases(frames1) {
  const shaken = frames1[60], late = frames1[215];
  const asBody = s => ({ ...s, modes: s.modes.map(([n, c, si, vc, vs]) => ({ n, c, s: si, vc, vs })), voice: s.voice.map(([n, c, si, vc, vs]) => ({ n, c, s: si, vc, vs })) });
  return [
    { name: 'shaken drop', body: asBody(shaken), phase: 1.25, diameter: 170, index: 1, dpr: 1, paused: false },
    { name: 'open size at 1.8', body: asBody(late), phase: 7.5, diameter: 518, index: 0, dpr: 1.8, paused: false },
    { name: 'paused', body: asBody(shaken), phase: 3.3, diameter: 116, index: 3, dpr: 1, paused: true },
    { name: 'round', body: { ...W.waterBody(), x: 0, y: 0 }, phase: 0, diameter: 96, index: 2, dpr: 1, paused: false }
  ];
}

function drawMock(mock, c) {
  const a = mock.api, rec = makeRecorder();
  mock.useRecorder(rec); mock.setGlobal('devicePixelRatio', c.dpr);
  a.set('phase', c.phase); a.set('paused', c.paused); a.set('diameter', c.diameter);
  a.drawWater(a.orbs[1].firstChild, JSON.parse(JSON.stringify(c.body)), c.index);
  mock.setGlobal('devicePixelRatio', 1); a.set('paused', false);
  return normalize(rec.log);
}

function drawLib(c, colors) {
  const rec = makeRecorder();
  W.drawWater(rec.ctx, c.body, { diameter: c.diameter, dpr: c.dpr, phase: c.phase, index: c.index, color: colors[c.index], paused: c.paused, Path2D: rec.Path2D });
  return normalize(rec.log);
}

const voiceMock = () => loadVoiceMock({ seed: SEED });

if (WRITE) {
  test('golden.json is written from today\'s mocks', () => {
    const mock = voiceMock();
    assert.ok(mock, 'voice-orb-mock.html must be in the repo to write golden.json.');
    const start = startOf(mock), steps = {};
    for (const j of [0.4, 1]) steps[j] = checkpoints(runMock(voiceMock(), j)).map(([f, s]) => [f, fixed(s, 12)]);
    const frames1 = runMock(voiceMock(), 1), colors = mock.api.models.map(m => m.rgb);
    const draws = drawCases(frames1).map(c => ({ ...c, trace: drawMock(voiceMock(), c) }));
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, JSON.stringify({ v: 1, from: 'voice-orb-mock.html', seed: SEED, frames: FRAMES, start, colors, steps, draws }) + '\n');
  });
}

test('the vm harness runs the whole mock and hands back its own functions and constants', () => {
  const mock = voiceMock();
  if (!mock) { assert.ok(fs.existsSync(GOLDEN), 'Without the mock, golden.json must be there.'); return; }
  const a = mock.api;
  for (const name of ['waterBody', 'disturb', 'integrateSkin', 'drawWater', 'pushVoice', 'integrateVoice', 'onWord', 'step', 'clamp']) {
    assert.equal(typeof a[name], 'function', name + ' should come from the mock');
  }
  assert.equal(a.TAU, Math.PI * 2);
  assert.equal(a.samples, W.SAMPLES);
  assert.deepEqual([...a.VOICE], [...W.VOICE]);
  assert.deepEqual({ ...a.TALK }, { ...W.TALK });
  assert.equal(a.get('jiggle'), W.LOOK.jiggle, 'the mock starts at Jiggle 0.4, and so does the orb');
  assert.equal(mock.held.filter(h => h[0] === 'raf').length, 1, 'the mock asked for one frame and it was held');
  const angles = W.makeAngles(a.samples);
  a.angles.forEach((m, i) => {
    assert.equal(angles[i].x, m.x); assert.equal(angles[i].y, m.y);
    assert.deepEqual(Array.from(angles[i].waves, w => [...w]), Array.from(m.waves, w => [...w]));
    assert.deepEqual(Array.from(angles[i].voice, w => [...w]), Array.from(m.voice, w => [...w]));
  });
  assert.deepEqual(stateOf({ ...W.waterBody(), x: 1, y: 2 }), stateOf({ ...a.waterBody(), x: 1, y: 2 }));
});

for (const jiggle of [0.4, 1]) {
  test(`mode, voice and slosh values match the mock for ${FRAMES} steps at Jiggle ${jiggle}, with words at fixed frames`, () => {
    const mock = voiceMock(), lib = runLib(jiggle, startOf(mock));
    if (mock) {
      const want = runMock(mock, jiggle);
      want.forEach((s, f) => assert.deepEqual(lib[f], s, `frame ${f} differs from the mock`));
      if (fs.existsSync(GOLDEN) && !WRITE) {
        for (const [f, s] of golden().steps[jiggle]) assertClose(want[f], s, 1e-9, `golden frame ${f}`);
      }
      const moved = Math.max(...want.map(s => Math.hypot(...s.voice.map(v => v[1]))));
      assert.ok(moved > 0.01, 'the words really moved the skin');
      return;
    }
    for (const [f, s] of golden().steps[jiggle]) assertClose(lib[f], s, 1e-9, `frame ${f}`);
  });
}

test('at Jiggle 1, disturb and integrateSkin match water-terminal-mock.html as Brady wrote them', () => {
  const water = loadWaterMock();
  if (!water) return;   // the steps above already compare against the voice mock or golden.json
  const rng = seededRandom(99), r = (lo, hi) => lo + (hi - lo) * rng();
  const randomBody = () => ({ ...W.waterBody(), x: r(0, 900), y: r(0, 600), vx: r(-9, 9), vy: r(-9, 9), sloshX: r(-.5, .5), sloshY: r(-.5, .5),
    flowX: r(-.1, .1), flowY: r(-.1, .1), modes: [2, 3, 4, 5].map(n => ({ n, c: r(-.3, .3), s: r(-.3, .3), vc: r(-.07, .07), vs: r(-.07, .07) })) });
  const copy = b => JSON.parse(JSON.stringify(b));
  const same = (lib, mockBody) => {
    assert.deepEqual(lib.modes.map(m => [m.c, m.s, m.vc, m.vs]), mockBody.modes.map(m => [m.c, m.s, m.vc, m.vs]));
    assert.deepEqual([lib.sloshX, lib.sloshY, lib.flowX, lib.flowY], [mockBody.sloshX, mockBody.sloshY, mockBody.flowX, mockBody.flowY]);
  };
  for (let i = 0; i < 200; i++) {
    const body = randomBody(), angle = r(-Math.PI, Math.PI), power = r(-.06, .06), m1 = copy(body);
    water.disturb(m1, angle, power); same(W.disturb(body, angle, power, { jiggle: 1 }), m1);
    const ax = r(-30, 30), ay = r(-30, 30), dt = i % 3 ? 1 : r(0.05, 1), m2 = copy(body);
    water.integrateSkin(m2, ax, ay, dt); same(W.integrateSkin(body, ax, ay, dt, { jiggle: 1 }), m2);
  }
  water.setPaused(true);
  const body = randomBody(), m3 = copy(body);
  water.disturb(m3, 1, .05); same(W.disturb(body, 1, .05, { jiggle: 1, paused: true }), m3);
});

test('drawWater makes the same context calls, property sets, gradient stops and Path2D commands as the mock', () => {
  const mock = voiceMock();
  if (mock) {
    const frames1 = runMock(voiceMock(), 1), colors = mock.api.models.map(m => m.rgb);
    for (const c of drawCases(frames1)) {
      const want = drawMock(voiceMock(), c), got = drawLib(c, colors);
      assert.ok(want.length > 150, 'the mock drew a real drop');
      assert.deepEqual(got, want, `${c.name}: lib/water.js drew something else`);
      const gold = fs.existsSync(GOLDEN) && !WRITE ? golden().draws.find(d => d.name === c.name) : null;
      if (gold) assert.deepEqual(want, gold.trace, `${c.name}: golden.json no longer matches the mock`);
    }
    return;
  }
  const g = golden();
  for (const c of g.draws) assert.deepEqual(drawLib(c, g.colors), c.trace, `${c.name}: lib/water.js drew something else than golden.json`);
});

test('golden.json is in the repo, from the voice mock, and covers both Jiggle settings and four drawings', () => {
  const g = golden();
  assert.equal(g.from, 'voice-orb-mock.html');
  assert.deepEqual(Object.keys(g.steps).sort(), ['0.4', '1']);
  assert.equal(g.draws.length, 4);
  for (const d of g.draws) assert.ok(d.trace.some(e => e[0] === 'createRadialGradient') && d.trace.some(e => e[0] === 'path.quadraticCurveTo'));
});
