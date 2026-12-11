'use strict';
// lib/voice-level.js: the loudness math that moves the water while someone talks. The microphone's level each frame
// becomes a push on the skin: a quick rise, a quick fall, jitter whose size follows the loudness, nothing in silence or
// steady room noise, and Jiggle scales it. Under reduced motion it is a gentle swell with no jitter.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const V = require('../lib/voice-level.js');
const W = require('../lib/water.js');

const ROOT = path.join(__dirname, '..');
const dbToRms = db => Math.pow(10, db / 20);
const half = () => 0.5;
// A steady tone of a given RMS, as the analyser's time-domain frame would hold it.
const frameOf = (rmsValue, n = 1024) => Float32Array.from({ length: n }, (_, i) => rmsValue * Math.SQRT2 * Math.sin(i * 0.37));
// Runs step over a list of RMS values, one per 60 fps frame, and keeps every answer.
function runLevels(list, opts = {}) {
  let state = V.initial();
  return list.map(r => { const out = V.step(state, r, { dt: 1, jiggle: 0.4, rng: half, ...opts }); state = out.state; return out; });
}

test('rms is the root mean square of a frame, and 0 for anything that is not one', () => {
  assert.ok(Math.abs(V.rms(frameOf(0.1, 4096)) - 0.1) < 0.002);
  assert.equal(V.rms([0.5, -0.5, 0.5, -0.5]), 0.5);
  assert.equal(V.rms([]), 0);
  assert.equal(V.rms(null), 0);
  assert.equal(V.rms([NaN, 1]), Math.sqrt(0.5), 'a sample that is not a number counts as silence');
});

test('levelOf maps loudness in decibels to 0 at the floor and 1 at the ceiling', () => {
  assert.equal(V.levelOf(0), 0);
  assert.equal(V.levelOf(dbToRms(V.FLOOR_DB - 10)), 0, 'room noise below the floor is silence');
  assert.equal(V.levelOf(dbToRms(V.FLOOR_DB)), 0);
  assert.equal(V.levelOf(dbToRms(V.CEIL_DB)), 1);
  assert.equal(V.levelOf(1), 1, 'past the ceiling it stays at 1');
  const mid = V.levelOf(dbToRms((V.FLOOR_DB + V.CEIL_DB) / 2));
  assert.ok(Math.abs(mid - 0.5) < 1e-9);
  assert.ok(V.levelOf(dbToRms(-30)) < V.levelOf(dbToRms(-20)), 'louder is higher');
  assert.equal(V.levelOf(NaN), 0);
  assert.equal(V.levelOf(-1), 0);
});

test('levelOf takes a gain and a raised floor', () => {
  const r = dbToRms(-34);
  assert.ok(V.levelOf(r, { gain: 2 }) > V.levelOf(r), 'a gain makes a quiet microphone count for more');
  assert.equal(V.levelOf(r, { floorDb: -30 }), 0, 'below a raised floor is silence');
  assert.equal(V.levelOf(r, { gain: 'loud' }), V.levelOf(r), 'a gain that is not a number is 1');
});

test('follow rises quickly and falls quickly, rising faster than it falls', () => {
  const up = V.follow(0, 1, 1), down = V.follow(1, 0, 1);
  assert.ok(up >= 0.5 && up < 1, 'one frame takes it most of the way up');
  assert.ok(down <= 0.8 && down > 0, 'and a good part of the way down');
  assert.ok(up > 1 - down, 'the rise is quicker than the fall');
  let v = 1;
  for (let i = 0; i < 15; i++) v = V.follow(v, 0, 1);
  assert.ok(v < 0.05, 'a quarter second after speech stops it is calm');
});

test('follow is the same at any frame rate', () => {
  const twice = V.follow(V.follow(0, 1, 1), 1, 1), once = V.follow(0, 1, 2);
  assert.ok(Math.abs(twice - once) < 1e-9);
  assert.equal(V.follow(0.3, 1, 0), 0.3, 'no time, no change');
  assert.equal(V.follow(NaN, 1, 1), V.follow(0, 1, 1));
});

test('pushOf gives nothing in silence and a push whose size follows the loudness', () => {
  assert.equal(V.pushOf(0, 0.4, half), null);
  assert.equal(V.pushOf(V.GATE / 2, 0.4, half), null, 'below the gate the water is left calm');
  const quiet = V.pushOf(0.3, 0.4, half), loud = V.pushOf(0.9, 0.4, half);
  assert.ok(quiet && loud);
  assert.ok(loud.power / quiet.power > 0.9 / 0.3, 'a louder voice pushes more than in proportion, so loud and normal look different');
  assert.ok(loud.power <= V.POWER_TOP, 'never a spike');
  assert.ok(quiet.angle >= 0 && quiet.angle < W.TAU);
});

test('pushOf scales with Jiggle, default 0.4', () => {
  const at = j => V.pushOf(0.6, j, half).power;
  assert.ok(Math.abs(at(0.8) - 2 * at(0.4)) < 1e-12);
  assert.equal(V.pushOf(0.6, 0, half), null, 'Jiggle 0 keeps the water still');
  assert.equal(at(undefined), at(0.4), 'Jiggle that is not given is the default');
});

test('the jitter is a share of the push, so it grows with the loudness', () => {
  const spread = level => V.pushOf(level, 0.4, () => 0.999).power - V.pushOf(level, 0.4, () => 0).power;
  assert.ok(spread(0.3) > 0);
  assert.ok(spread(0.9) > spread(0.3) * 2.5);
});

test('step: silence leaves the water calm, speech moves it each frame, and it falls quickly when speech stops', () => {
  const silence = runLevels(Array(60).fill(dbToRms(-70)));
  assert.ok(silence.every(o => o.push === null && o.scale === 1));
  const speech = runLevels([...Array(30).fill(dbToRms(-24)), ...Array(30).fill(dbToRms(-70))]);
  assert.ok(speech.slice(2, 30).every(o => o.push), 'each frame of speech pushes');
  assert.ok(speech[1].level > 0.4, 'it is up within two frames');
  assert.ok(speech.slice(45).every(o => o.push === null), 'and calm a quarter second after');
});

test('step: steady room noise above the floor is learned and stops moving the water', () => {
  const hum = runLevels(Array(60 * 20).fill(dbToRms(V.FLOOR_DB + 8)));
  assert.ok(hum[5].push, 'at first a new noise moves it a little');
  assert.ok(hum.slice(-60).every(o => o.push === null), 'after a while the same noise is silence');
  const after = V.step(hum[hum.length - 1].state, dbToRms(-20), { dt: 1, jiggle: 0.4, rng: half });
  assert.ok(V.step(after.state, dbToRms(-20), { dt: 1, jiggle: 0.4, rng: half }).push, 'speech over the noise still moves it');
});

test('step: speech never teaches the floor so much that speech stops moving the water', () => {
  const talk = runLevels(Array(60 * 60).fill(dbToRms(-26)));
  assert.ok(talk.slice(-60).every(o => o.push), 'a minute of steady talking still moves it');
  assert.ok(talk[talk.length - 1].state.floorDb <= V.FLOOR_TOP_DB);
});

test('step under reduced motion: a gentle swell with the loudness, and no push', () => {
  const out = runLevels([...Array(90).fill(dbToRms(-18)), ...Array(120).fill(dbToRms(-70))], { reduced: true });
  assert.ok(out.every(o => o.push === null), 'no jitter');
  const top = Math.max(...out.map(o => o.scale));
  assert.ok(top > 1.01 && top <= 1 + V.SWELL_TOP, 'it swells a little');
  for (let i = 1; i < out.length; i++) assert.ok(Math.abs(out[i].scale - out[i - 1].scale) < 0.004, 'it swells smoothly, frame ' + i);
  assert.ok(out[1].scale - 1 < (top - 1) / 2, 'slowly, not in one step');
  assert.ok(out[out.length - 1].scale < 1.002, 'and settles when the voice stops');
});

test('step never changes the state it was given and takes bad input calmly', () => {
  const state = Object.freeze(V.initial());
  const out = V.step(state, dbToRms(-20), { dt: 1 });
  assert.notEqual(out.state, state);
  assert.deepEqual(state, V.initial());
  const odd = V.step(undefined, 'loud', { dt: NaN });
  assert.equal(odd.push, null);
  assert.equal(odd.scale, 1);
});

test('apply moves the voice waves and a little of the shape, and leaves the body it was given alone', () => {
  const body = Object.freeze({ ...W.waterBody(), x: 0, y: 0 });
  const moved = V.apply(W, body, { angle: 1, power: 0.02 });
  assert.ok(W.energy(moved) > 0);
  assert.equal(W.energy(body), 0);
  assert.ok(moved.voice.some(m => m.vc !== 0), 'the fine voice waves move');
  assert.ok(moved.modes.some(m => m.vc !== 0), 'and the shape a little');
  assert.equal(V.apply(W, body, null), body, 'no push, no change');
});

test('loud speech moves the skin more than normal speech, and silence not at all', () => {
  const deviation = db => {
    let state = V.initial(), body = { ...W.waterBody(), x: 0, y: 0 }, top = 0, k = 0;
    const rng = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
    for (let f = 0; f < 120; f++) {
      const out = V.step(state, dbToRms(db), { dt: 1, jiggle: 0.4, rng }); state = out.state;
      body = W.stepBody(V.apply(W, body, out.push), { x: 0, y: 0 }, 1, { jiggle: 0.4 });
      if (f > 30) top = Math.max(top, ...W.skinPoints(body, W.ANGLES, { paused: true }).map(([x, y]) => Math.abs(Math.hypot(x, y) - 1)));
    }
    return top;
  };
  const silent = deviation(-70), normal = deviation(-28), loud = deviation(-14);
  assert.ok(silent < 1e-6, 'silence ' + silent);
  assert.ok(normal > 0.01, 'normal speech is seen ' + normal);
  assert.ok(loud > normal * 1.3, 'loud ' + loud + ' over normal ' + normal);
  assert.ok(loud < 0.2, 'and never a spike ' + loud);
});

// How far the skin strays from round, on average, over 4 seconds of a speech-shaped track at a frame of dt 60 fps
// frames, averaged over several seeds so one lucky draw does not decide it.
function meanMotionAt(dt, peakDb) {
  const seconds = 4, frames = Math.round(seconds * 60 / dt);
  let total = 0, count = 0;
  for (let seed = 1; seed <= 6; seed++) {
    let state = V.initial(), body = { ...W.waterBody(), x: 0, y: 0 }, k = seed * 7919;
    const rng = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
    for (let f = 0; f < frames; f++) {
      const t = f * dt / 60, syllable = Math.pow(Math.abs(Math.sin(Math.PI * 4.3 * t)), 1.5);
      const out = V.step(state, dbToRms(-62 + (peakDb + 62) * (0.55 + 0.45 * syllable)), { dt, jiggle: 0.4, rng }); state = out.state;
      body = W.stepBody(V.apply(W, body, out.push), { x: 0, y: 0 }, dt, { jiggle: 0.4 });
      if (t > 0.5) { total += Math.max(...W.skinPoints(body, W.ANGLES, { paused: true }).map(([x, y]) => Math.abs(Math.hypot(x, y) - 1))) * dt; count += dt; }
    }
  }
  return total / count;
}

test('the water moves about the same with the same voice at 30, 60, 120 and 144 frames a second', () => {
  for (const peak of [-24, -12]) {
    const at60 = meanMotionAt(1, peak);
    for (const dt of [2, 0.5, 60 / 144]) {
      const ratio = meanMotionAt(dt, peak) / at60;
      assert.ok(ratio > 0.85 && ratio < 1.18, `at ${Math.round(60 / dt)} fps the skin moved ${ratio.toFixed(2)} times as much as at 60, peak ${peak} dB`);
    }
  }
});

test('a long frame pushes no harder than two short ones, so a stall makes no spike', () => {
  const at = dt => V.pushOf(0.9, 0.4, half, dt).power;
  assert.ok(Math.abs(at(0.5) - at(1) * Math.SQRT1_2) < 1e-12, 'a half frame pushes by the square root of its share');
  assert.equal(at(undefined), at(1), 'a push without a frame length is one frame');
  assert.ok(at(4) <= at(1) * Math.SQRT2 + 1e-12, 'a stalled frame pushes at most as two frames would');
});

test('voice-level is page-safe and loads as window.AidinalVoiceLevel', () => {
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'voice-level.js'), 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  assert.doesNotMatch(src, /require\(|process\.|console\.log/);
  const page = {};
  page.globalThis = page;
  vm.runInNewContext(src, page, { filename: 'voice-level.js' });
  assert.equal(typeof page.AidinalVoiceLevel.step, 'function');
});
