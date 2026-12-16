'use strict';
// The main orb's session engine (lib/main-term.js) on the fake terminal and a fake clock, in a temp main orb folder,
// for test/main-term.test.js and test/main-term-start.test.js, with every event it gave recorded. Only the fake
// terminal ever spawns.
const fakePty = require('./pty.js');
const fakeClock = require('./clock.js');
const F = require('./files.js');
const mainTerm = require('../../../lib/main-term.js');

const EVENTS = Object.freeze(['data', 'started', 'ready', 'session', 'typed', 'exit', 'fresh', 'stuck', 'beat']);

/** Words as one bracketed paste, as the engine types them. */
const paste = words => `\x1b[200~${words}\x1b[201~`;

/**
 * @param {{pty?: object, made?: boolean, spec?: Function, held?: Function}} [opts] made: false leaves the folder for the
 *   engine to make; held: whether Claude Code waits for a key now
 * @returns {object} term, pty, clock, dir, specs (what each start asked for), problems, heard, of(name), ready(o)
 */
function termRig({ pty = fakePty.create(), made = true, spec, held } = {}) {
  const clock = fakeClock.create();
  const dir = F.orbDir('term', made);
  const specs = [], problems = [], heard = [];
  const term = mainTerm.createMainTerm({
    pty: () => pty, dir, clock, onProblem: line => problems.push(line), ...(held ? { held } : {}),
    spec: spec || (o => { specs.push(o); return { file: 'claude.exe', args: o.resume ? ['--resume', o.resume] : [], cwd: dir, env: { AIDINAL_HUB: '1' } }; }),
  });
  for (const name of EVENTS) term.on(name, p => heard.push([name, p]));
  const of = name => heard.filter(h => h[0] === name).map(h => h[1]);
  // The SessionStart hook of the running start writes session.json now, and the next beat reads it.
  const ready = (o = {}) => { F.session(dir, clock.now(), o); clock.tick(300); };
  return { term, pty, clock, dir, specs, problems, heard, of, ready };
}

module.exports = { termRig, paste };
