'use strict';
// The main orb's side of Restart all terminals (PXR): hub.js gives ctx.hub restartTerm, termState and facts, so
// parts/78-restart.js starts its Claude Code again on its own chat, reads when its chat is back and whether a turn is
// open. Electron and the terminal are the main orb's stand-ins (test/fixtures/main-orb), so nothing starts or is spent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SESSION, startMain, tempDir } = require('./fixtures/main-orb/stand-ins');
const F = require('./fixtures/main-term/files');
const part = require('../parts/78-restart.js');

test('ctx.hub restarts the main orb\'s Claude Code on its own chat, and says when its chat is back', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, session: SESSION, term: true, chat: [], queue: [] }));
  const m = startMain(t, { dir });
  m.cc.ready();
  assert.equal(m.pty.spawned.length, 1);
  assert.equal(m.hub.termState().ready, true);
  assert.equal(typeof m.hub.facts().busy, 'boolean');
  const r = m.hub.restartTerm();
  assert.equal(r.ok, true);
  assert.equal(m.pty.spawned.length, 2);
  assert.deepEqual(m.cc.term().args.slice(-2), ['--resume', F.SESSION], 'the chat it is in now goes on');
  assert.equal(m.hub.termState().ready, false, 'not back until its new session starts');
  m.cc.ready();
  assert.equal(m.hub.termState().ready, true);
});

test('Restart all over the real main orb: its restart through the part, counted once its chat is back', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, session: SESSION, term: true, chat: [], queue: [] }));
  const m = startMain(t, { dir });
  m.cc.ready();
  m.S.cfg = JSON.parse(JSON.stringify(m.S.cfg));
  m.S.hub = m.hub;   // as main.js keeps it
  const api = part.start(m.S, { tickMs: 0, modelsFile: path.join(dir, 'no-models.json') });
  const plan = api.plan();
  assert.deepEqual(plan.items.map(i => i.key), ['main']);
  assert.equal(api.run().ok, true);
  assert.equal(m.pty.spawned.length, 2);
  t.mock.timers.tick(1);
  m.cc.ready();
  api.tick();
  assert.equal(api.view().say, 'Restarted 1 of 1.');
});

test('ctx.hub names the chat its restart would resume, and restarts fresh when asked', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, session: SESSION, term: true, chat: [], queue: [] }));
  const m = startMain(t, { dir });
  m.cc.ready();
  assert.equal(m.hub.chatId(), F.SESSION, 'the chat its Claude Code is in now');
  assert.equal(m.hub.restartTerm({ fresh: true }).ok, true);
  assert.equal(m.pty.spawned.length, 2);
  assert.equal(m.cc.term().args.includes('--resume'), false, 'a new chat');
  m.cc.ready();
  assert.equal(m.hub.restartTerm({ fresh: false }).ok, true);
  assert.deepEqual(m.cc.term().args.slice(-2), ['--resume', F.SESSION], 'not fresh: its chat goes on');
});

test('Restart all over the real main orb whose chat was never saved: a fresh start, counted, with no line that its chat was lost', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, session: SESSION, term: true, chat: [], queue: [] }));
  const asked = [];
  const m = startMain(t, { dir, ctx: { accounts: { hasChat: (rec, id) => { asked.push([rec, id]); return false; }, list: () => [], menu: () => [], next: () => ({ action: 'wait', account: null }) } } });
  m.cc.ready();
  m.S.cfg = JSON.parse(JSON.stringify(m.S.cfg));
  m.S.hub = m.hub;
  const api = part.start(m.S, { tickMs: 0, modelsFile: path.join(dir, 'no-models.json') });
  assert.equal(api.run().ok, true);
  assert.deepEqual(asked, [[null, F.SESSION]], 'its account is asked whether the chat is saved');
  assert.equal(m.pty.spawned.length, 2, 'one start, never a failed resume and a second one');
  assert.equal(m.cc.term().args.includes('--resume'), false);
  t.mock.timers.tick(1);
  m.cc.ready();
  api.tick();
  assert.equal(api.view().say, 'Restarted 1 of 1.');
  assert.deepEqual(m.S.needs.list().filter(l => l.data && l.data.restartAll === true), [], 'no line in Needs you');
  assert.equal(m.rec.notices.some(n => /could not resume/.test(n)), false);
});
