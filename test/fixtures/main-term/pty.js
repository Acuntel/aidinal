'use strict';
// A stand-in for node-pty, for test/main-term.test.js: spawn() starts nothing. Each terminal keeps what was written to it
// and its size, and a test plays the program's output (data) or its end (exit). kill() ends it the way node-pty does on
// Windows: the exit comes after, so a test can check that an old start's late exit counts for nothing. A spawn can be
// made to throw, as node-pty does when the program cannot start.

function makeTerm(file, args, opts, pid) {
  let dataFns = [];
  let exitFns = [];
  const term = {
    file, args, opts, pid, written: [], size: { cols: opts.cols, rows: opts.rows }, killed: false, disposed: 0,
    write(d) { term.written = [...term.written, String(d)]; },
    resize(cols, rows) { term.size = { cols, rows }; },
    kill() { term.killed = true; },
    onData(fn) { dataFns = [...dataFns, fn]; return { dispose() { term.disposed += 1; dataFns = dataFns.filter(f => f !== fn); } }; },
    onExit(fn) { exitFns = [...exitFns, fn]; return { dispose() { term.disposed += 1; exitFns = exitFns.filter(f => f !== fn); } }; },
    /** Plays output from the program. */
    data(d) { dataFns.forEach(fn => fn(d)); },
    /** Plays the program ending; a disposed listener hears nothing. */
    exit(exitCode = 0) { const fns = exitFns; exitFns = []; fns.forEach(fn => fn({ exitCode })); },
    /** Everything written, as one string. */
    text() { return term.written.join(''); },
  };
  return term;
}

/**
 * @param {{fail?: string}} [opts] fail: every spawn throws an error with this message
 * @returns {{spawn: Function, spawned: object[], last: () => object, failWith: (message: string) => void}}
 */
function create(opts = {}) {
  const spawned = [];
  let fail = opts.fail || '';
  return {
    spawned,
    last: () => spawned[spawned.length - 1],
    failWith(message) { fail = message; },
    spawn(file, args, o = {}) {
      if (fail) throw new Error(fail);
      const term = makeTerm(file, args, o, 7000 + spawned.length);
      spawned.push(term);
      return term;
    },
  };
}

module.exports = { create };
