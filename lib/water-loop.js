// page-safe
// When an orb's frame loop runs, and the one safety step it may take. The loop runs only while something moves: a
// drag, a voice, work in progress, or water that has not settled. A hidden window or a person who asked for reduced
// motion stops it. If frames keep taking too long, the water is drawn a little lighter, one level at a time, and the
// page logs it. That step must never fire on the PCs this is built for; the render bench counts it.
// In a page this is window.AidinalWaterLoop; in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalWaterLoop = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Energy (lib/water.js energy) below this is water at rest: under a hundredth of a pixel on the largest orb.
  const REST = 1e-6;
  // frameMs is the time the frame's own work took (stepping and drawing), measured in the page.
  const SLOW_MS = 12, QUICK_MS = 6, SLOW_RUN = 30, QUICK_RUN = 120;
  const LEVELS = Object.freeze([
    Object.freeze({ name: 'full', samples: 128, dpr: 1.8 }),
    Object.freeze({ name: 'lighter', samples: 96, dpr: 1.5 }),
    Object.freeze({ name: 'lightest', samples: 64, dpr: 1.25 })
  ]);
  const TOP = LEVELS.length - 1;

  // facts: hidden, reducedMotion, dragging, listening, working, moving (true or false) and energy (a number).
  function shouldRun(facts) {
    const f = facts || {};
    if (f.hidden === true || f.reducedMotion === true) return false;
    if (f.dragging === true || f.listening === true || f.working === true || f.moving === true) return true;
    return typeof f.energy === 'number' && f.energy > REST;
  }

  const count = v => (Number.isInteger(v) && v >= 0 ? v : 0);
  function countersOf(c) {
    const o = c || {};
    return { slow: count(o.slow), quick: count(o.quick), stepDowns: count(o.stepDowns), stepUps: count(o.stepUps) };
  }
  const levelOf = level => (Number.isFinite(level) ? Math.max(0, Math.min(TOP, Math.floor(level))) : 0);

  // Answers { level, counters, log } and leaves the counters it was given alone. 30 slow frames in a row step down
  // one level and log a sentence; 120 quick frames in a row step back up; anything in between holds the level.
  function nextLevel(level, frameMs, counters) {
    const at = levelOf(level), c = countersOf(counters);
    if (typeof frameMs !== 'number' || !(frameMs >= 0)) return { level: at, counters: c, log: '' };
    if (frameMs >= SLOW_MS) return slower(at, c);
    if (frameMs < QUICK_MS) return quicker(at, c);
    return { level: at, counters: { ...c, slow: 0, quick: 0 }, log: '' };
  }

  function slower(at, c) {
    const slow = c.slow + 1;
    if (slow < SLOW_RUN || at === TOP) return { level: at, counters: { ...c, slow, quick: 0 }, log: '' };
    const down = at + 1, to = LEVELS[down];
    const log = 'Aidinal drew the water lighter (' + to.name + ', ' + to.samples + ' points) after ' + SLOW_RUN +
      ' frames in a row took ' + SLOW_MS + ' ms or more.';
    return { level: down, counters: { ...c, slow: 0, quick: 0, stepDowns: c.stepDowns + 1 }, log };
  }

  function quicker(at, c) {
    const quick = c.quick + 1;
    if (quick < QUICK_RUN || at === 0) return { level: at, counters: { ...c, slow: 0, quick }, log: '' };
    return { level: at - 1, counters: { ...c, slow: 0, quick: 0, stepUps: c.stepUps + 1 }, log: '' };
  }

  return Object.freeze({ REST, SLOW_MS, QUICK_MS, SLOW_RUN, QUICK_RUN, LEVELS, shouldRun, nextLevel });
});
