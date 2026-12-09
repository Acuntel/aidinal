// page-safe
// When each word pushes the water. A dictation engine reports how long each new word is; one push per word goes out,
// the first at once and each next 240 to 500 ms after the one before, so the skin moves the way speech sounds. At most
// 12 wait: when more come, the oldest are dropped. When the engine says the person stopped (end final), what still
// waits lands within 600 ms. An engine without a live feed moves the orb only when its text is pasted into it: one push
// per pasted word, and none when live words came in the last 10 s.
// In a page this is window.AidinalWordSchedule; in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalWordSchedule = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MIN_GAP_MS = 240;
  const MAX_GAP_MS = 500;
  const MAX_WAITING = 12;
  const MAX_LEN = 30;                      // a long number or address still pushes like a long word
  const FINAL_MS = 600;
  const LIVE_QUIET_MS = 10000;
  const LETTER = /[\p{L}\p{N}]/gu;

  const finite = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

  // A gap inside the range for any random source, even a broken one.
  function gapOf(rng) {
    const r = finite(typeof rng === 'function' ? rng() : Math.random(), 0.5);
    return MIN_GAP_MS + Math.min(Math.max(r, 0), 1) * (MAX_GAP_MS - MIN_GAP_MS);
  }

  // Whole lengths from 1 to 30; anything else is not a word. Only the newest 12 are kept.
  function cleanLens(lens) {
    if (!Array.isArray(lens)) return [];
    return lens.filter(n => typeof n === 'number' && Number.isFinite(n) && n >= 1)
      .map(n => Math.min(Math.round(n), MAX_LEN)).slice(-MAX_WAITING);
  }

  /**
   * One push per word: [{at, lens: [n]}]. The first comes a gap after lastAt and never before now; each next comes a
   * gap after the one before. rng gives a number from 0 to 1.
   */
  function schedule(lens, lastAt, now, rng) {
    const t0 = finite(now, 0);
    return cleanLens(lens).reduce((plan, len) => {
      const before = plan.length ? plan[plan.length - 1].at : finite(lastAt, -Infinity);
      return plan.concat([{ at: Math.round(Math.max(t0, before + gapOf(rng))), lens: [len] }]);
    }, []);
  }

  /**
   * What still waits when the engine says the person stopped: batches 240 ms apart, the last within 600 ms of now,
   * and the first at least 240 ms after the last push (lastAt), as far as the 600 ms allow.
   */
  function flush(lens, lastAt, now) {
    const list = cleanLens(lens);
    if (!list.length) return [];
    const t0 = finite(now, 0);
    const start = Math.min(Math.max(t0, finite(lastAt, -Infinity) + MIN_GAP_MS), t0 + FINAL_MS);
    const fit = 1 + Math.floor((t0 + FINAL_MS - start) / MIN_GAP_MS);
    const n = Math.max(1, Math.min(list.length, fit));
    const part = i => list.slice(Math.floor(i * list.length / n), Math.floor((i + 1) * list.length / n));
    return Array.from({ length: n }, (_, i) => ({ at: start + i * MIN_GAP_MS, lens: part(i) }));
  }

  /** The length of each word in a text: its letters and digits, up to 30. Tokens without one are not words. */
  function lensOf(text) {
    return String(text === null || text === undefined ? '' : text).split(/\s+/)
      .map(word => (word.match(LETTER) || []).length).filter(n => n > 0).map(n => Math.min(n, MAX_LEN));
  }

  /** Pushes for text pasted into an orb: none when live words came in the last 10 s (lastLiveAt), else one per word. */
  function forPaste(text, lastLiveAt, lastAt, now, rng) {
    if (finite(now, 0) - finite(lastLiveAt, -Infinity) < LIVE_QUIET_MS) return [];
    return schedule(lensOf(text), lastAt, now, rng);
  }

  return Object.freeze({ schedule, flush, lensOf, forPaste, MIN_GAP_MS, MAX_GAP_MS, MAX_WAITING, MAX_LEN, FINAL_MS, LIVE_QUIET_MS });
});
