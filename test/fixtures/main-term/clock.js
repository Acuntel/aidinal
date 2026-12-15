'use strict';
// A clock a test moves by hand, for test/main-term.test.js and test/main-watch.test.js: now(), setTimeout,
// clearTimeout, setInterval and clearInterval, run only by tick(ms) in time order. active() counts what is still set,
// so a test can see that the 300 ms beat stops when Claude Code ends.

/** @param {number} [start] the time it starts at, in ms */
function create(start = 1767000000000) {
  let now = start;
  let seq = 0;
  let timers = [];
  const add = (fn, ms, every) => {
    seq += 1;
    timers = [...timers, { id: seq, at: now + Math.max(0, Number(ms) || 0), fn, every }];
    return { id: seq, unref() {} };
  };
  const clear = handle => { const id = handle && handle.id; timers = timers.filter(t => t.id !== id); };
  const clock = {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    setInterval: (fn, ms) => add(fn, ms, Math.max(1, Number(ms) || 1)),
    clearTimeout: clear,
    clearInterval: clear,
    /** Moves the clock on by ms, running every timer that falls due, in order. */
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!due) break;
        now = due.at;
        timers = due.every ? timers.map(t => (t.id === due.id ? { ...t, at: t.at + t.every } : t)) : timers.filter(t => t.id !== due.id);
        due.fn();
      }
      now = end;
    },
    /** How many timeouts and intervals are still set. */
    active: () => ({ timeouts: timers.filter(t => !t.every).length, intervals: timers.filter(t => t.every).length }),
  };
  return clock;
}

module.exports = { create };
