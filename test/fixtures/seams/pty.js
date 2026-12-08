'use strict';
// A stand-in for node-pty, for test/seams.test.js: spawn() starts nothing. Each terminal keeps what was written to it,
// and a test can play output (data) or the program ending (exit).

function makeTerm(file, args, opts, pid) {
  let dataFns = [];
  let exitFns = [];
  const term = {
    file, args, opts, pid, written: [], size: { cols: opts.cols, rows: opts.rows }, killed: false,
    write(d) { term.written = [...term.written, String(d)]; },
    resize(cols, rows) { term.size = { cols, rows }; },
    kill() { if (term.killed) return; term.killed = true; term.exit(0); },
    onData(fn) { dataFns = [...dataFns, fn]; return { dispose() { dataFns = dataFns.filter(f => f !== fn); } }; },
    onExit(fn) { exitFns = [...exitFns, fn]; return { dispose() { exitFns = exitFns.filter(f => f !== fn); } }; },
    /** Plays output from the program. */
    data(d) { dataFns.forEach(fn => fn(d)); },
    /** Plays the program ending. */
    exit(exitCode = 0) { const fns = exitFns; exitFns = []; fns.forEach(fn => fn({ exitCode })); },
  };
  return term;
}

/** @returns {{spawn: Function, spawned: object[]}} */
function create() {
  const spawned = [];
  return {
    spawned,
    spawn(file, args, opts = {}) {
      const term = makeTerm(file, args, opts, 4000 + spawned.length);
      spawned.push(term);
      return term;
    },
  };
}

module.exports = { create };
