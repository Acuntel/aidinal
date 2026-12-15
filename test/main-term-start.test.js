'use strict';
// The main orb's session engine (lib/main-term.js), its starts and ends: only through the terminal module it is given,
// in the main orb's folder, with only this start's session.json counting; a saved conversation resumed once and a fresh
// start when Claude Code no longer has it; why a start ended; the 300 ms beat only while it runs; a stop, a restart, a
// later session, a start that never gets a session, and starts that are refused. The fake terminal and a fake clock only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fakePty = require('./fixtures/main-term/pty.js');
const fakeClock = require('./fixtures/main-term/clock.js');
const F = require('./fixtures/main-term/files.js');
const { termRig: rig, paste } = require('./fixtures/main-term/rig.js');
const mainTerm = require('../lib/main-term.js');

test('without a terminal module it says so and starts nothing, and words wait for a start', () => {
  const clock = fakeClock.create();
  const term = mainTerm.createMainTerm({ pty: () => null, dir: F.orbDir('none'), clock, spec: () => { throw new Error('never built'); } });
  const r = term.start({ cols: 80, rows: 24 });
  assert.equal(r.ok, false);
  assert.match(r.error, /^The main orb's terminal is not available here, so its Claude Code did not start\.$/);
  assert.equal(term.state().running, false);
  assert.deepEqual(clock.active(), { timeouts: 0, intervals: 0 }, 'no beat without a start');
  const said = term.type('Plan the week.', { enter: true });
  assert.deepEqual(said, { ok: true, id: said.id, queued: true });
  assert.equal(term.state().pending, 1);
});

test('a start spawns the spec in the main orb\'s folder, made when missing', () => {
  const t = rig({ made: false });
  assert.equal(fs.existsSync(t.dir), false);
  const r = t.term.start({ cols: 100, rows: 30 });
  assert.deepEqual(r, { ok: true, started: true, resumed: false });
  assert.equal(fs.existsSync(t.dir), true, 'the folder its hooks write in is made');
  const p = t.pty.last();
  assert.equal(p.file, 'claude.exe');
  assert.deepEqual(p.opts, { name: 'xterm-256color', cols: 100, rows: 30, cwd: t.dir, env: { AIDINAL_HUB: '1' } });
  assert.deepEqual(t.of('started'), [{ startedAt: t.clock.now(), resumed: false }]);
  assert.deepEqual(t.term.state(), { running: true, ready: false, startedAt: t.clock.now(), ended: 0, pending: 0, session: '', resumed: false, stuck: false, exit: null, grid: { cols: 100, rows: 30 } });
  assert.deepEqual(t.term.start({ cols: 90, rows: 20 }), { ok: true, started: false }, 'a second start only resizes');
  assert.deepEqual(p.size, { cols: 90, rows: 20 });
  assert.equal(t.pty.spawned.length, 1);
});

test('a session.json an earlier start left is removed, and one dated before this start never counts', () => {
  const t = rig();
  F.session(t.dir, t.clock.now() - 5000);
  t.term.start({ cols: 80, rows: 24 });
  assert.equal(fs.existsSync(path.join(t.dir, 'session.json')), false, 'the earlier start\'s file is gone');
  F.session(t.dir, t.clock.now() - 1, { id: F.OTHER });
  t.term.type('Plan the week.', { enter: true });
  t.clock.tick(900);
  assert.equal(t.term.state().ready, false, 'a late write from before this start does not count');
  assert.equal(t.pty.last().text(), '', 'nothing is typed before the session starts');
  t.ready();
  assert.equal(t.term.state().ready, true);
  assert.equal(t.term.state().session, F.SESSION);
  assert.deepEqual(t.of('ready'), [{ session: F.SESSION, source: 'startup', at: t.clock.now() - 300 }]);
});

test('a session file that cannot be removed is named once, and never counts for the new start', () => {
  const t = rig();
  fs.mkdirSync(path.join(t.dir, 'session.json'));
  t.term.start({ cols: 80, rows: 24 });
  assert.equal(t.problems.length, 1);
  assert.match(t.problems[0], /^Covort could not remove the session file the main orb's earlier start left \(.+\)\.$/);
  t.clock.tick(900);
  assert.equal(t.term.state().ready, false);
});

test('a saved conversation is tried once; one Claude Code no longer has starts fresh at once with the words kept', () => {
  const t = rig();
  const r = t.term.start({ cols: 80, rows: 24, resume: F.SESSION });
  assert.deepEqual(r, { ok: true, started: true, resumed: true });
  assert.deepEqual(t.specs, [{ resume: F.SESSION }]);
  t.term.type('Plan the week.', { enter: true, id: 'a' });
  t.pty.last().data(`No\x1b[1Cconversation\x1b[1Cfound\x1b[1Cwith\x1b[1Csession\x1b[1CID:\x1b[1C${F.SESSION}\r\n`);
  t.pty.last().exit(1);
  assert.deepEqual(t.specs, [{ resume: F.SESSION }, { resume: '' }], 'a fresh start follows at once');
  assert.deepEqual(t.of('fresh'), [{ lost: F.SESSION }]);
  assert.equal(t.of('exit').length, 0, 'the lost conversation is not an exit');
  assert.equal(t.term.state().running, true);
  assert.equal(t.term.state().resumed, false);
  t.ready();
  t.clock.tick(600);
  assert.deepEqual(t.pty.last().written, [paste('Plan the week.'), '\r'], 'the words go to the fresh start');
  t.term.stop();
  t.term.start({ cols: 80, rows: 24, resume: F.SESSION });
  assert.deepEqual(t.specs[t.specs.length - 1], { resume: '' }, 'a lost conversation is never tried again');
  t.term.stop();
  t.term.start({ cols: 80, rows: 24, resume: 'not-a-session' });
  assert.deepEqual(t.specs[t.specs.length - 1], { resume: '' }, 'an id that is not one is never passed');
});

test('a fresh start is tried only once: when it also ends at once, that is the exit', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24, resume: F.SESSION });
  t.pty.last().data('No conversation found with session ID: x\r\n');
  t.pty.last().exit(1);
  t.pty.last().data('No conversation found with session ID: x\r\n');
  t.pty.last().exit(1);
  assert.equal(t.pty.spawned.length, 2);
  assert.deepEqual(t.of('exit').map(e => [e.code, e.kind]), [[1, 'resume']]);
});

test('why a start ended is read from its last output: a sign-in, a usage limit, or a clean exit', () => {
  const cases = [['Invalid API key · Please run /login\r\n', 1, 'auth'], ['Claude AI usage limit reached|1767000000\r\n', 1, 'limit'], ['Bye.\r\n', 0, 'none'], ['Oops.\r\n', 2, 'other']];
  for (const [said, code, kind] of cases) {
    const t = rig();
    t.term.start({ cols: 80, rows: 24 });
    t.pty.last().data(`\x1b[31m${said}\x1b[0m`);
    assert.equal(t.term.failure().kind, kind === 'none' ? 'other' : kind, said);
    t.pty.last().exit(code);
    assert.equal(t.of('exit')[0].kind, kind, said);
  }
  assert.equal(mainTerm.plainText('a\x1b]8;;https://example.com\x07link\x1b]8;;\x07\x1b[2;1Hb\x1b(Bc\x07'), 'alink\nbc');
});

test('the 300 ms beat runs only while Claude Code runs', () => {
  const t = rig();
  assert.deepEqual(t.clock.active().intervals, 0);
  t.term.start({ cols: 80, rows: 24 });
  assert.deepEqual(t.clock.active().intervals, 1);
  t.clock.tick(900);
  assert.equal(t.of('beat').length, 3);
  t.pty.last().exit(0);
  assert.deepEqual(t.clock.active(), { timeouts: 0, intervals: 0 });
  t.term.start({ cols: 80, rows: 24 });
  assert.equal(t.term.stop(), true);
  assert.equal(t.term.stop(), false, 'nothing runs to stop');
  assert.deepEqual(t.clock.active(), { timeouts: 0, intervals: 0 });
});

test('a stop ends the start on purpose, and that start\'s late exit counts for nothing', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  const old = t.pty.last();
  t.term.type('Plan the week.', { enter: true, id: 'a' });
  t.term.stop();
  assert.equal(old.killed, true);
  const [ended] = t.of('exit');
  assert.deepEqual([ended.code, ended.stopped, ended.left.map(x => x.id)], [null, true, ['a']]);
  t.term.start({ cols: 80, rows: 24 });
  old.data('late words');
  old.exit(1);
  assert.equal(t.of('exit').length, 1, 'the old start\'s exit is not heard');
  assert.equal(t.term.state().running, true);
  assert.equal(t.term.replay().data, '', 'nor its output');
});

test('restart resumes the conversation it is in, and fresh starts a new one', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.ready({ id: F.OTHER });
  assert.deepEqual(t.term.restart({ fresh: false }), { ok: true, started: true, resumed: true });
  assert.deepEqual(t.specs[t.specs.length - 1], { resume: F.OTHER });
  assert.equal(t.of('exit').length, 0, 'a restart is not an exit');
  assert.deepEqual(t.pty.last().size, { cols: 80, rows: 24 }, 'at the same size');
  t.term.restart({ fresh: true });
  assert.deepEqual(t.specs[t.specs.length - 1], { resume: '' });
});

test('a later SessionStart moves it to the session it names', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.clock.tick(5);
  t.ready({ id: F.OTHER, source: 'clear' });
  assert.equal(t.term.state().session, F.OTHER);
  assert.deepEqual(t.of('session').map(s => [s.session, s.source]), [[F.OTHER, 'clear']]);
  assert.equal(t.of('ready').length, 1, 'ready once per start');
});

test('with no session 20 s after its start, it says it is stuck once, so the page can show its terminal', () => {
  const t = rig();
  t.term.start({ cols: 80, rows: 24 });
  t.clock.tick(19800);
  assert.equal(t.of('stuck').length, 0);
  t.clock.tick(600);
  t.clock.tick(3000);
  assert.deepEqual(t.of('stuck'), [{ startedAt: t.clock.now() - 23400 }]);
  assert.equal(t.term.state().stuck, true);
  t.ready();
  assert.equal(t.term.state().stuck, false);
});

test('a refused spec, a spec that throws or a spawn that throws answers with one sentence and starts nothing', () => {
  const refused = rig({ spec: () => ({ error: 'The main orb cannot start Claude Code right now.' }) });
  assert.deepEqual(refused.term.start({ cols: 80, rows: 24 }), { ok: false, error: 'The main orb cannot start Claude Code right now.' });
  const thrown = rig({ spec: () => { throw new Error('no rules file'); } });
  assert.deepEqual(thrown.term.start({ cols: 80, rows: 24 }), { ok: false, error: 'The main orb\'s Claude Code could not be set up (no rules file).' });
  const broken = rig({ pty: fakePty.create({ fail: 'spawn ENOENT' }) });
  assert.deepEqual(broken.term.start({ cols: 80, rows: 24 }), { ok: false, error: 'Covort could not start the main orb\'s Claude Code (spawn ENOENT).' });
  assert.deepEqual(broken.clock.active(), { timeouts: 0, intervals: 0 });
  const odd = rig({ spec: () => null });
  assert.match(odd.term.start({ cols: 80, rows: 24 }).error, /^The main orb's Claude Code could not be set up\.$/);
  const half = rig({ spec: () => ({ file: 'claude.exe' }) });
  assert.match(half.term.start({ cols: 80, rows: 24 }).error, /^The main orb's Claude Code could not be set up\.$/);
});

test('a listener that throws is reported once and never stops the others', () => {
  const t = rig();
  t.term.on('started', () => { throw new Error('boom'); });
  t.term.start({ cols: 80, rows: 24 });
  t.term.stop();
  t.term.start({ cols: 80, rows: 24 });
  assert.deepEqual(t.problems, ['A part listening to the main orb\'s terminal failed (boom).']);
  assert.equal(t.of('started').length, 2);
  assert.throws(() => t.term.on('nope', () => {}), /no event called nope/);
  assert.throws(() => t.term.on('data', 'x'), /a function/);
  const off = t.term.on('data', () => {});
  assert.equal(typeof off, 'function');
  off();
});

test('it needs a folder and a spec to be made', () => {
  assert.throws(() => mainTerm.createMainTerm({ dir: 'relative', spec: () => ({}) }), /full path of the main orb's folder/);
  assert.throws(() => mainTerm.createMainTerm({ dir: F.orbDir('bad'), spec: 'x' }), /a way to build its Claude Code's start/);
});
