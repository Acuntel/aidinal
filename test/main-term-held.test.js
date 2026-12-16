'use strict';
// The main orb's session engine (lib/main-term.js) never lets typed words answer a menu: while held() says Claude Code
// waits for a key, a picker or a sign-in, a paste already in keeps its Enter and the next words keep their paste, both
// going once the wait is over. Words retyped after a lost conversation go ahead of the ones waiting, and a restart that
// is refused ends as an exit with the words it left. The fake terminal and a fake clock only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { termRig: rig, paste } = require('./fixtures/main-term/rig.js');
const { ENTER_AFTER_MS, BEAT_MS } = require('../lib/main-term.js');

test('an Enter held while Claude Code waits for a picker goes only once the picker is gone', () => {
  let held = false;
  const t = rig({ held: () => held });
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.term.type('Also check the inbox.', { enter: true, id: 1 });
  assert.equal(t.pty.last().text(), paste('Also check the inbox.'));
  held = true;
  t.clock.tick(ENTER_AFTER_MS * 5);
  assert.equal(t.pty.last().text(), paste('Also check the inbox.'), 'no Enter reaches the picker');
  assert.deepEqual(t.of('typed'), []);
  held = false;
  t.clock.tick(BEAT_MS);
  assert.equal(t.pty.last().text(), `${paste('Also check the inbox.')}\r`);
  assert.deepEqual(t.of('typed').map(e => e.id), [1]);
});

test('the next words keep their paste while a key dialog is open, and go after it closes', () => {
  let held = false;
  const t = rig({ held: () => held });
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.term.type('One.', { enter: true, id: 1 });
  t.term.type('Two.', { enter: true, id: 2 });
  t.clock.tick(ENTER_AFTER_MS);
  assert.equal(t.pty.last().text(), `${paste('One.')}\r${paste('Two.')}`);
  t.clock.tick(ENTER_AFTER_MS);
  held = true;
  t.term.type('Three.', { enter: true, id: 3 });
  t.clock.tick(ENTER_AFTER_MS * 4);
  assert.equal(t.pty.last().text(), `${paste('One.')}\r${paste('Two.')}\r`, 'nothing is pasted while it waits for a key');
  assert.equal(t.term.state().pending, 1);
  held = false;
  t.clock.tick(BEAT_MS + ENTER_AFTER_MS);
  assert.equal(t.pty.last().text(), `${paste('One.')}\r${paste('Two.')}\r${paste('Three.')}\r`);
});

test('a held() that throws counts as not held, and a restart from inside it types nothing into the new start', () => {
  const t = rig({ held: () => { throw new Error('no'); } });
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.term.type('Go.', { enter: true, id: 1 });
  t.clock.tick(ENTER_AFTER_MS);
  assert.equal(t.pty.last().text(), `${paste('Go.')}\r`);
  let calls = 0;
  const r = rig({ held: () => { calls += 1; if (calls === 1) r.term.restart(); return false; } });
  r.term.start({ cols: 80, rows: 24 });
  r.ready();
  r.term.type('Kept.', { enter: true, id: 2 });
  assert.equal(r.pty.spawned.length, 2, 'the restart ran');
  assert.equal(r.pty.spawned[0].text(), '', 'the start that ended got nothing');
  assert.equal(r.pty.last().text(), '', 'the new start waits for its own session');
  assert.equal(r.term.state().pending, 1);
});

test('words typed first go ahead of the ones waiting', () => {
  const t = rig();
  t.term.type('Newer.', { enter: true, id: 4 });
  t.term.type('Older, retyped.', { enter: true, id: 3, first: true });
  assert.deepEqual(t.term.left().map(l => l.id), [3, 4]);
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.clock.tick(ENTER_AFTER_MS * 2);
  assert.equal(t.pty.last().text(), `${paste('Older, retyped.')}\r${paste('Newer.')}\r`);
});

test('a restart that is refused ends as an exit with the words it left and the reason', () => {
  let refuse = false;
  const t = rig({ spec: () => (refuse ? { error: 'The start gate is closed.' } : { file: 'claude.exe', args: [], cwd: 'C:\\', env: {} }) });
  t.term.start({ cols: 80, rows: 24 });
  t.ready();
  t.term.type('Waiting for its Enter.', { enter: true, id: 7 });
  refuse = true;
  const r = t.term.restart({ fresh: false });
  assert.deepEqual(r, { ok: false, error: 'The start gate is closed.' });
  const exits = t.of('exit');
  assert.equal(exits.length, 1);
  assert.deepEqual([exits[0].stopped, exits[0].code, exits[0].refused, exits[0].left.map(l => l.id)], [false, null, 'The start gate is closed.', [7]]);
  assert.equal(t.term.state().running, false);
  const again = t.term.restart({ fresh: false });
  assert.equal(again.ok, false);
  assert.equal(t.of('exit').length, 2, 'a refused restart with nothing running says so too');
});
