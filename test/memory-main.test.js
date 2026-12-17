'use strict';
// main.js and the memory guard (CTX decision 11): startTerm holds only a fresh start whose caller lets it wait
// ({mayHold: true}: the orb page's first open, the app-start restore, the main orb's start and tell) while ctx.memory
// refuses it. A held orb keeps its words and shows no "ended" line; the person's Enter (a second term-start) starts it
// at once; a restart, an Enter after an exit and a start with no mayHold never wait; a stop drops the hold and its
// words; restored orbs that were working are held with their "Continue" words. ctx.rewriteRules writes the rules again.
// main.js runs under plain Node with Electron and node-pty replaced (test/fixtures/seams/boot.js); nothing is shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');

const SESSION = '00000000-0000-4000-8000-000000000c11';   // made-up ids start with 00000000-0000- (test/no-secrets.test.js)
const SAY = 'Covort starts Claude Code here when memory frees up. 2 GB is free and Covort keeps 4 GB free. Press Enter to start it now anyway.';
const writeSession = rec => fs.writeFileSync(path.join(rec.dir, 'session.json'), JSON.stringify({ v: 1, session: SESSION, source: 'startup', at: Date.now() }));

// ctx.memory as parts/45-memory.js gives it, with the answer the test sets: low holds every start that may wait.
function fakeMemory(ctx) {
  const m = { low: true, asked: [], held: [] };
  ctx.memory = { admitOrb: rec => { m.asked.push(rec.key); return m.low ? { ok: false, say: SAY } : { ok: true }; }, now: () => ({}), ruleText: () => '' };
  ctx.bus.on('orb-held', rec => m.held.push([rec.key, rec.held ? rec.held.say : '']));
  return m;
}
const texts = rec => rec.win.sentOn('term-data').map(args => String(args[0]));

test('a fresh start that may wait is held while memory is low: nothing starts, its words stay, and no line says it ended', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const m = fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    assert.equal(ctx.startTerm(rec, 90, 30, { mayHold: true }), '');
    assert.equal(pty.spawned.length, 0, 'Claude Code started while memory was low');
    assert.deepEqual(rec.held && [rec.held.cols, rec.held.rows, rec.held.say], [90, 30, SAY]);
    assert.deepEqual(m.held, [[rec.key, SAY]]);
    assert.equal(ctx.typeWhenReady(rec, 'Fix the login page.', { enter: true }), 'queued');
    app.tick(60000);
    assert.deepEqual(rec.queued, [{ words: 'Fix the login page.', enter: true }], 'a held orb keeps its words');
    assert.equal(rec.win.sentOn('term-exit').length, 0, 'a held orb is not an ended one');
    assert.deepEqual(texts(rec).filter(x => /Press Enter to start Claude Code here|were not sent/.test(x)), [], 'no other line about starting or dropped words');
    // Admitted (parts/45-memory.js calls startTerm with no mayHold): it starts, and the words go once its session starts.
    m.low = false;
    assert.equal(ctx.startTerm(rec, rec.held.cols, rec.held.rows), '');
    assert.equal(pty.spawned.length, 1);
    assert.equal(rec.held, null);
    assert.deepEqual(pty.spawned[0].size, { cols: 90, rows: 30 });
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(pty.spawned[0].written, ['Fix the login page.']);
  });
});

test('the orb page\'s first term-start may be held; its second, the person\'s Enter, starts it anyway', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty, electron } = app;
    const m = fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    electron.ipc.send('term-start', rec.win, 80, 24);
    assert.equal(pty.spawned.length, 0);
    assert.ok(rec.held, 'the first open was not held');
    electron.ipc.send('term-start', rec.win, 82, 25);
    assert.equal(pty.spawned.length, 1, 'Enter did not start it');
    assert.deepEqual(pty.spawned[0].size, { cols: 82, rows: 25 });
    assert.equal(rec.held, null);
    assert.deepEqual(m.asked, [rec.key], 'the second term-start never asked memory');
  });
});

test('restarts never wait, and neither does an Enter after an exit or a start that does not say it may', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty, electron } = app;
    const m = fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    assert.equal(ctx.startTerm(rec, 80, 24), '', 'a start with no mayHold');
    assert.equal(pty.spawned.length, 1);
    assert.equal(ctx.restartTerm(rec), true, 'a restart for a model or an account switch');
    assert.equal(pty.spawned.length, 2);
    pty.spawned[1].exit(0);
    electron.ipc.send('term-start', rec.win, 80, 24);       // Enter after it ended
    assert.equal(pty.spawned.length, 3);
    assert.deepEqual(m.asked, []);
    assert.equal(rec.held, null);
  });
});

test('a held orb that is stopped is held no longer, and its words go', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const m = fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 80, 24, { mayHold: true });
    ctx.typeWhenReady(rec, 'Go.', { enter: true });
    assert.equal(ctx.stopTerm(rec), false, 'nothing was running');
    assert.equal(rec.held, null);
    assert.deepEqual(rec.queued, []);
    assert.deepEqual(m.held.map(h => h[1]), [SAY, ''], 'the part hears it is held no longer');
    assert.equal(pty.spawned.length, 0);
  });
});

test('a held orb stays held through another start that may wait (the main orb telling it again, a phone\'s message)', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const m = fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 80, 24, { mayHold: true });
    m.low = false;                                           // even with room now, the line is the memory part's to let go
    assert.equal(ctx.startTerm(rec, 80, 24, { mayHold: true }), '');
    assert.equal(pty.spawned.length, 0, 'a second start that may wait started it');
    assert.ok(rec.held);
    assert.deepEqual(m.asked, [rec.key], 'memory was asked once, for the first start');
  });
});

test('a held orb whose start is then refused is held no longer, so nothing tries it again', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 80, 24, { mayHold: true });
    ctx.typeWhenReady(rec, 'Go.', { enter: true });
    pty.spawn = () => { throw new Error('the terminal could not open'); };
    assert.equal(ctx.startTerm(rec, 80, 24), 'Covort could not start Claude Code (the terminal could not open).');
    assert.equal(rec.held, null);
    assert.deepEqual(rec.queued, [], 'a refused start drops its words, as before');
  });
});

test('with no memory part, or memory to spare, a start that may wait starts at once', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    assert.equal(ctx.startTerm(rec, 80, 24, { mayHold: true }), '');
    assert.equal(pty.spawned.length, 1);
    const m = fakeMemory(ctx);
    m.low = false;
    const two = ctx.openOrb('opus', { quiet: true });
    ctx.startTerm(two, 80, 24, { mayHold: true });
    assert.equal(pty.spawned.length, 2);
    assert.deepEqual(m.asked, [two.key]);
  });
});

test('ctx.rewriteRules writes the rules every orb starts with again, reading the parts\' values each time', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, state } = app;
    assert.equal(typeof ctx.rewriteRules, 'function');
    const builds = state.rulesBuilds.length;
    ctx.rewriteRules();
    assert.equal(state.rulesBuilds.length, builds + 2, 'style.md and hub.md were not written again');
    ctx.rulesVars.add('MEMORY_PROBE', 'A value a part added after the start.');
    ctx.rewriteRules();
    assert.ok(state.rulesBuilds.at(-1).includes('MEMORY_PROBE'), 'the values were not read again');
  });
});

test('the two context values have empty defaults, so the rules are written with no part to fill them', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const keys = app.state.rulesBuilds.at(-1);
    assert.ok(keys.includes('WORKSPACE_CONTEXT') && keys.includes('PERSONAL_CONTEXT'), keys.join(', '));
  });
});

test('a restart of a held orb leaves it held: its words wait and nothing starts', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    fakeMemory(ctx);
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 80, 24, { mayHold: true });
    ctx.typeWhenReady(rec, 'Go.', { enter: true });
    assert.equal(ctx.restartTerm(rec), false);
    assert.equal(pty.spawned.length, 0);
    assert.ok(rec.held);
    assert.deepEqual(rec.queued, [{ words: 'Go.', enter: true }]);
  });
});

const RESTORE = SESSION.replace(/c11$/, 'c12');
test('restored orbs that were working are held while memory is low, keeping their Continue words', TIMEOUT, async t => {
  const orbsJson = { open: [{ id: 'sonnet', session: SESSION, cx: 700, cy: 500, working: true }, { id: 'opus', session: RESTORE, cx: 800, cy: 500, working: true }] };
  await withApp(t, { smoke: false, orbsJson }, async app => {
    const { ctx, pty } = app;
    fakeMemory(ctx);
    app.tick(500);
    const recs = [...ctx.orbs.values()];
    assert.equal(recs.length, 2);
    assert.equal(pty.spawned.length, 0, 'a restored orb started while memory was low');
    assert.ok(recs.every(r => r.held), 'each restored orb is held');
    assert.deepEqual(recs.map(r => r.queued), [[{ words: 'Continue where you left off.', enter: true }], [{ words: 'Continue where you left off.', enter: true }]]);
    assert.equal(recs.filter(r => r.win.sentOn('orb-open').length).length, 0, 'a held restore opened its terminal by itself');
  });
});
