// page-safe
// The loudness math that moves an orb's water while someone talks into it, the way Wispr Flow's bars move: each
// animation frame the microphone's loudness (the RMS of one analyser frame) becomes a level from 0 to 1, which rises
// quickly and falls quickly, and the level becomes one small push on the skin at a random side, its size jittered by a
// share of itself, so a louder voice jitters more. Silence and steady room noise (learned as the noise floor) leave
// the water calm. Jiggle scales every push. Under reduced motion there is no push: the level swells the drop a little,
// slowly. Nothing here records or keeps sound; it only turns one number per frame into another.
// In a page this is window.AidinalVoiceLevel; in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalVoiceLevel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TAU = Math.PI * 2;
  // dBFS: the floor is a quiet room on a laptop microphone, the ceiling a raised voice close to it.
  const FLOOR_DB = -52, CEIL_DB = -14, SILENT_DB = -100;
  // The noise floor is learned: it drops at once to anything quieter and creeps up slowly under a steady sound, 6 dB
  // under which a sound is silence. It never climbs past -36 dB, so a minute of talking still moves the water.
  const NOISE_START_DB = -60, NOISE_FALL = 0.3, NOISE_CREEP_DB = 0.04, MARGIN_DB = 6, FLOOR_TOP_DB = -36;
  // Per 60 fps frame: the share of the way to the new level it goes, up and down.
  const RISE = 0.6, FALL = 0.22;
  // The push at level 1 and Jiggle 1, the curve that keeps a loud voice clearly bigger than a normal one before the
  // skin's own limits (lib/water.js TALK.top and reach) hold it, the share of a push that is random, and the most one
  // frame may push (no spikes).
  const GAIN = 0.05, CURVE = 1.5, JITTER = 0.5, GATE = 0.04, POWER_TOP = 0.05, JIGGLE_DEFAULT = 0.4, JIGGLE_TOP = 1.2;
  // How much of a push reaches the drop's shape, as a word's push does (lib/water.js TALK.big).
  const BIG = 0.15;
  // Reduced motion: the drop swells up to 3.5 percent, following the level slowly.
  const SWELL_TOP = 0.035, SWELL_RISE = 0.08, SWELL_FALL = 0.06;
  // The longest frame the level follows, and the longest a single push stands for (in 60 fps frames).
  const FRAME_TOP = 4, PUSH_FRAMES_TOP = 2;

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const finite = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

  /** The root mean square of a frame of samples (-1 to 1). A sample that is not a number counts as silence. */
  function rms(samples) {
    if (!samples || typeof samples.length !== 'number' || !samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) { const s = finite(samples[i], 0); sum += s * s; }
    return Math.sqrt(sum / samples.length);
  }

  const dbOf = r => (r > 0 ? Math.max(SILENT_DB, 20 * Math.log10(r)) : SILENT_DB);

  /**
   * The level from 0 to 1 of one frame's RMS: 0 at the floor and below, 1 at the ceiling and above, even in decibels.
   * @param {number} rmsValue
   * @param {{gain?: number, floorDb?: number}} [opts] gain multiplies the RMS first; floorDb raises the floor
   * @returns {number}
   */
  function levelOf(rmsValue, opts) {
    const o = opts || {}, r = finite(rmsValue, 0) * Math.max(0, finite(o.gain, 1));
    if (!(r > 0)) return 0;
    const floor = clamp(finite(o.floorDb, FLOOR_DB), SILENT_DB, CEIL_DB - 1);
    return clamp((dbOf(r) - floor) / (CEIL_DB - floor), 0, 1);
  }

  /** Moves from prev toward target by the rise or fall share per 60 fps frame, for dt frames, at any frame rate. */
  function follow(prev, target, dt, rise = RISE, fall = FALL) {
    const from = finite(prev, 0), to = finite(target, 0), frames = clamp(finite(dt, 0), 0, FRAME_TOP);
    const k = to > from ? rise : fall;
    return from + (to - from) * (1 - Math.pow(1 - k, frames));
  }

  /**
   * One frame's push on the skin, or null when the level is under the gate or Jiggle is 0. Pushes come from random
   * sides, so they add up by the square root of their number: a frame dt long pushes by the square root of dt, and the
   * water moves about the same at 30, 60, 120 or 144 frames a second. A long frame (a stall) pushes at most as two do.
   * @param {number} level 0 to 1
   * @param {number} [jiggle] 0.4 when not given
   * @param {() => number} [rng] 0 to 1, called for the side and then for the jitter
   * @param {number} [dt] the frame's length in 60 fps frames, 1 when not given
   * @returns {{angle: number, power: number}|null}
   */
  function pushOf(level, jiggle, rng, dt) {
    const l = clamp(finite(level, 0), 0, 1), j = clamp(finite(jiggle, JIGGLE_DEFAULT), 0, JIGGLE_TOP);
    if (l < GATE || j <= 0) return null;
    const draw = typeof rng === 'function' ? rng : Math.random, r = () => clamp(finite(draw(), 0.5), 0, 1);
    const angle = (r() * TAU) % TAU, share = 1 - JITTER + 2 * JITTER * r();
    const frame = Math.sqrt(clamp(finite(dt, 1), 0, PUSH_FRAMES_TOP));
    return { angle, power: Math.min(POWER_TOP, GAIN * Math.pow(l, CURVE) * j * share) * frame };
  }

  /**
   * Where a frame starts when someone begins to talk: from a quiet room, or from the noise floor the last talk learned,
   * held low enough that a voice still moves the water.
   * @param {number} [noiseDb] the floor a meter learned before, in dBFS
   * @returns {{level: number, swell: number, noiseDb: number, floorDb: number}}
   */
  function initial(noiseDb) {
    const noise = clamp(finite(noiseDb, NOISE_START_DB), SILENT_DB, FLOOR_TOP_DB - MARGIN_DB);
    return { level: 0, swell: 0, noiseDb: noise, floorDb: clamp(noise + MARGIN_DB, FLOOR_DB, FLOOR_TOP_DB) };
  }

  // The noise floor after one frame at db: down at once to a quieter sound, up slowly under a louder one.
  function learnNoise(noiseDb, db, dt) {
    const n = clamp(finite(noiseDb, NOISE_START_DB), SILENT_DB, 0);
    if (db < n) return follow(n, db, dt, NOISE_FALL, NOISE_FALL);
    return Math.min(db, n + NOISE_CREEP_DB * dt);
  }

  /**
   * One animation frame: the loudness moves the level, and the level gives the push (or, under reduced motion, the
   * swell). Answers a new state and leaves the one it was given alone.
   * @param {object} state from initial() or the last step
   * @param {number} rmsValue this frame's RMS
   * @param {{dt?: number, jiggle?: number, reduced?: boolean, rng?: () => number, gain?: number}} [opts] dt in 60 fps frames
   * @returns {{state: object, level: number, push: {angle: number, power: number}|null, scale: number}}
   */
  function step(state, rmsValue, opts) {
    const s = { ...initial(), ...(state && typeof state === 'object' ? state : {}) }, o = opts || {};
    const dt = clamp(finite(o.dt, 1), 0, FRAME_TOP), gain = Math.max(0, finite(o.gain, 1));
    const noiseDb = learnNoise(s.noiseDb, dbOf(finite(rmsValue, 0) * gain), dt);
    const floorDb = clamp(noiseDb + MARGIN_DB, FLOOR_DB, FLOOR_TOP_DB);
    const level = follow(s.level, levelOf(rmsValue, { gain, floorDb }), dt);
    const swell = follow(s.swell, level, dt, SWELL_RISE, SWELL_FALL);
    const reduced = o.reduced === true;
    return { state: { level, swell, noiseDb, floorDb }, level, push: reduced ? null : pushOf(level, o.jiggle, o.rng, dt), scale: reduced ? 1 + SWELL_TOP * swell : 1 };
  }

  /**
   * The push on a water body (lib/water.js): the fine voice waves, and a little of the shape. No push, no change.
   * @param {object} W lib/water.js
   * @param {object} body
   * @param {{angle: number, power: number}|null} push
   * @returns {object} a new body
   */
  function apply(W, body, push) {
    if (!push || !(push.power > 0)) return body;
    return W.disturb(W.pushVoice(body, push.angle, push.power, W.TALK), push.angle, push.power * BIG, {});
  }

  return Object.freeze({ FLOOR_DB, CEIL_DB, FLOOR_TOP_DB, GATE, GAIN, JITTER, POWER_TOP, SWELL_TOP, RISE, FALL,
    rms, levelOf, follow, pushOf, initial, step, apply });
});
