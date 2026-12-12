'use strict';
// Part of test/seams.test.js, which runs these tests where it requires this file: words typed into an orb wait for its
// session to start (session.json, from its SessionStart hook), never for a timer, and never outlive the start they were
// queued for. They are kept here so that neither file passes 800 lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { withApp, TIMEOUT } = require('./boot');

const BOOT_PARTS = path.join(__dirname, 'parts-boot');
const SESSION = '00000000-0000-4000-8000-000000000b08';   // made-up ids start with 00000000-0000- (test/no-secrets.test.js)
const SESSION_B = '00000000-0000-4000-8000-000000000b09';
const DROPPED = '\r\nThe words that were waiting for Claude Code here were not sent.\r\n';
const WAITING = '\r\nPress Enter to start Claude Code here. The words waiting for it are typed and sent once it is ready.\r\n';

// What the orb's SessionStart hook writes (formats.md), at the time on the clock main.js reads: the test's mock clock.
const writeSession = (rec, { session = SESSION, source = 'startup', at = Date.now() } = {}) =>
  fs.writeFileSync(path.join(rec.dir, 'session.json'), JSON.stringify({ v: 1, session, source, at }));

test('typeWhenReady types only after the orb\'s session.json appears, and sends Enter 600 ms later', TIMEOUT, async t => {
  await withApp(t, { partsDir: BOOT_PARTS }, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 100, 30);
    const term = pty.spawned[0];
    assert.ok(term, 'Claude Code was not started');
    assert.equal(ctx.typeWhenReady(rec, 'Check the login page.', { enter: true }), 'queued');
    app.tick(15000);
    assert.deepEqual(term.written, [], 'words were typed on a timer');
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(term.written, ['Check the login page.']);
    assert.equal(rec.session, SESSION);
    assert.ok(ctx.partSaw.events.includes(`orb-ready ${rec.key}`));
    app.tick(599);
    assert.deepEqual(term.written, ['Check the login page.']);
    app.tick(1);
    assert.deepEqual(term.written, ['Check the login page.', '\r']);
    // Once ready, words go in at once, and Enter only when asked.
    assert.equal(ctx.typeWhenReady(rec, 'more words'), 'typed');
    app.tick(2000);
    assert.deepEqual(term.written.slice(2), ['more words']);
    // Two jobs in a row: the second waits for the first one's Enter.
    ctx.typeWhenReady(rec, 'one', { enter: true });
    ctx.typeWhenReady(rec, 'two', { enter: true });
    assert.deepEqual(term.written.slice(3), ['one']);
    app.tick(600);
    assert.deepEqual(term.written.slice(3), ['one', '\r', 'two']);
    app.tick(600);
    assert.deepEqual(term.written.slice(3), ['one', '\r', 'two', '\r']);
    assert.equal(ctx.partSaw.events.filter(e => e.startsWith('orb-ready')).length, 1, 'orb-ready is emitted once per session start');
    assert.equal(ctx.typeWhenReady({ key: 'gone' }, 'x'), 'closed');
  });
});

test('typeWhenReady leaves the orb in Terminal with the words queued when no session starts in 20 s', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('opus', { quiet: true });
    ctx.startTerm(rec, 80, 24);
    const term = pty.spawned[0];
    ctx.typeWhenReady(rec, 'Ship the fix.', { enter: true });
    app.tick(19800);
    assert.equal(rec.view, undefined);
    assert.equal(rec.win.sentOn('orb-open').length, 0);
    app.tick(300);
    assert.equal(rec.view, 'terminal');
    assert.equal(rec.win.sentOn('orb-open').length, 1, 'the orb was not opened to its terminal');
    assert.deepEqual(rec.queued, [{ words: 'Ship the fix.', enter: true }]);
    app.tick(60000);
    assert.equal(rec.win.sentOn('orb-open').length, 1, 'the orb was opened more than once');
    assert.deepEqual(term.written, []);
    assert.deepEqual(app.electron.log, [], 'something was shown or focused in the self-check');
    // The person answers what Claude Code asked; its session starts and the words go in.
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(term.written, ['Ship the fix.']);
    app.tick(600);
    assert.deepEqual(term.written, ['Ship the fix.', '\r']);
  });
});

test('words routed or brought back wait for the session too, and a restart waits for the new one', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty, electron } = app;
    // Words spoken into another orb, for a model with no orb yet: typed without Enter once it is ready.
    const from = ctx.openOrb('haiku', { quiet: true });
    assert.equal(await electron.ipc.invoke('route', from.win, 'sonnet', 'check the login page'), 'Sonnet');
    const sonnet = [...ctx.orbs.values()].find(r => r.id === 'sonnet');
    assert.match(sonnet.win.url, /\/orb\?id=sonnet&open$/);
    electron.ipc.send('term-start', sonnet.win, 90, 28);
    const term = pty.spawned[0];
    assert.deepEqual(term.size, { cols: 90, rows: 28 });
    app.tick(5000);
    assert.deepEqual(term.written, []);
    writeSession(sonnet);
    app.tick(300);
    assert.deepEqual(term.written, ['check the login page ']);
    // To an orb that is ready, routed words go in at once and the orb opens.
    await electron.ipc.invoke('route', from.win, 'sonnet', 'and the sign up page');
    assert.deepEqual(term.written.slice(1), ['and the sign up page ']);
    assert.equal(sonnet.win.sentOn('orb-open').length, 1);
    app.tick(1000);
    assert.deepEqual(term.written.slice(2), [], 'routed words are not sent for the person');
    assert.equal(await electron.ipc.invoke('route', from.win, 'no-such-model', 'x'), '');
    // A restart: the same conversation again, and words wait for the new session.
    assert.equal(ctx.restartTerm(sonnet), true);
    const again = pty.spawned[1];
    assert.equal(term.killed, true);
    assert.ok(again.args.includes('--resume') && again.args.includes(SESSION), 'the restart did not resume the conversation');
    assert.equal(fs.existsSync(path.join(sonnet.dir, 'session.json')), false, 'the old session.json counted for the new start');
    assert.deepEqual(again.size, { cols: 90, rows: 28 });
    assert.equal(ctx.typeWhenReady(sonnet, 'after the restart'), 'queued');
    writeSession(sonnet);
    app.tick(300);
    assert.deepEqual(again.written, ['after the restart']);
    assert.equal(sonnet.win.sentOn('term-exit').length, 0, 'a restart told the page that Claude Code ended');
    // Stopping tells the page, and words wait for the next start.
    assert.equal(ctx.stopTerm(sonnet), true);
    assert.equal(ctx.stopTerm(sonnet), false);
    assert.equal(sonnet.win.sentOn('term-exit').length, 1);
    assert.equal(ctx.typeWhenReady(sonnet, 'later'), 'queued');
    // An orb that was working when Covort stopped picks the conversation back up, typed once it is ready.
    const back = ctx.openOrb('opus', { quiet: true, wasWorking: true, session: SESSION });
    const resumed = pty.spawned[2];
    assert.ok(resumed && resumed.args.includes(SESSION), 'the working orb was not started at once');
    writeSession(back);
    app.tick(300);
    assert.deepEqual(resumed.written, ['Continue where you left off.']);
    app.tick(600);
    assert.deepEqual(resumed.written, ['Continue where you left off.', '\r']);
  });
});

test('a session.json from before this start never counts, even one that could not be removed', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true, session: SESSION });
    ctx.startTerm(rec, 80, 24);
    writeSession(rec);
    app.tick(300);
    assert.equal(rec.ready, true);
    // The stopped start's SessionStart writes its file after the restart removed the old one.
    const before = Date.now();
    app.tick(1000);
    assert.equal(ctx.restartTerm(rec), true);
    writeSession(rec, { at: before });
    assert.equal(ctx.typeWhenReady(rec, 'Continue where you left off.', { enter: true }), 'queued');
    app.tick(3000);
    assert.equal(rec.ready, false, 'a session.json older than the start made the orb ready');
    assert.deepEqual(pty.spawned[1].written, [], 'words were typed before this start\'s own SessionStart');
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(pty.spawned[1].written, ['Continue where you left off.']);
    // A file another program holds stays where it is, is named once, and is still not taken for a later start's.
    app.tick(1000);
    const realRm = fs.rmSync;
    const held = t.mock.method(fs, 'rmSync', (file, opts) => {
      if (path.basename(String(file)) === 'session.json') throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      return realRm(file, opts);
    });
    try { ctx.restartTerm(rec); ctx.restartTerm(rec); } finally { held.mock.restore(); }
    assert.equal(fs.existsSync(path.join(rec.dir, 'session.json')), true);
    const said = 'Covort could not remove the session file an earlier start of Sonnet 1 left (EBUSY: resource busy or locked).';
    assert.equal(ctx.problems.filter(p => p === said).length, 1, ctx.problems.join('\n'));
    assert.equal(ctx.typeWhenReady(rec, 'and the tests', { enter: true }), 'queued');
    app.tick(3000);
    assert.equal(rec.ready, false);
    assert.deepEqual(pty.spawned[3].written, []);
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(pty.spawned[3].written, ['and the tests']);
  });
});

test('a later SessionStart with a new session moves the orb to it, so a restart resumes the conversation it is in now', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    const ready = [];
    ctx.bus.on('orb-ready', r => ready.push(r.key));
    ctx.startTerm(rec, 80, 24);
    writeSession(rec);
    app.tick(300);
    assert.equal(rec.session, SESSION);
    // The last prompt put the first session on the board; then /clear starts a new one.
    ctx.board.write(b => { b.orbs[rec.key] = { session: SESSION, status: 'idle', at: Date.now() }; });
    app.tick(1000);
    writeSession(rec, { session: SESSION_B, source: 'clear' });
    app.tick(300);
    assert.equal(rec.session, SESSION_B, 'the new session was not read');
    assert.deepEqual(ready, [rec.key], 'orb-ready was emitted again for the same start');
    // The open orbs are written down every 15 s, and the board's older session does not win.
    app.tick(15000);
    assert.equal(rec.session, SESSION_B, 'the board\'s older session replaced the new one');
    const saved = JSON.parse(fs.readFileSync(path.join(app.dirs.userData, 'orbs.json'), 'utf8'));
    assert.equal(saved.open.find(o => o.orbId === rec.orbId).session, SESSION_B);
    assert.equal(ctx.restartTerm(rec), true);
    assert.ok(pty.spawned[1].args.includes('--resume') && pty.spawned[1].args.includes(SESSION_B), pty.spawned[1].args.join(' '));
    // A prompt in a session the board heard of after the last SessionStart still wins, as before.
    ctx.board.write(b => { b.orbs[rec.key] = { session: SESSION, status: 'working', at: Date.now() + 1 }; });
    app.tick(15000);
    assert.equal(rec.session, SESSION);
  });
});

test('words never outlive the start they were queued for: an exit, a stop or a refused start drops them, and the terminal says so', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty, electron } = app;
    const rec = ctx.openOrb('opus', { quiet: true });
    const lastData = () => rec.win.sentOn('term-data').slice(-1)[0];
    ctx.startTerm(rec, 80, 24);
    assert.equal(ctx.typeWhenReady(rec, 'Delete the old branches.', { enter: true }), 'queued');
    // The person answers No to the trust question, and Claude Code ends before its session starts.
    pty.spawned[0].exit(1);
    assert.deepEqual([rec.queued, rec.queuedAt], [[], 0]);
    assert.deepEqual(lastData(), [DROPPED]);
    ctx.startTerm(rec, 80, 24);
    writeSession(rec);
    app.tick(3000);
    assert.deepEqual(pty.spawned[1].written, [], 'words from a start that ended were typed into the next one');
    // A restart keeps the words waiting for the new start; a stop drops them.
    ctx.restartTerm(rec);
    ctx.typeWhenReady(rec, 'two', { enter: true });
    ctx.restartTerm(rec);
    assert.deepEqual(rec.queued, [{ words: 'two', enter: true }]);
    ctx.stopTerm(rec);
    assert.deepEqual(rec.queued, []);
    assert.deepEqual(lastData(), [DROPPED]);
    // Words with Enter for an orb whose Claude Code is not running open it to its terminal. A small orb's page starts
    // Claude Code as it opens, so nothing asks for Enter there: once it has started, Enter answers its first question.
    const opens = rec.win.sentOn('orb-open').length, said = rec.win.sentOn('term-data').length;
    assert.equal(ctx.typeWhenReady(rec, 'Ship it.', { enter: true }), 'queued');
    assert.equal(rec.win.sentOn('orb-open').length, opens + 1, 'the orb did not open to its terminal');
    assert.equal(rec.view, 'terminal');
    assert.equal(rec.win.sentOn('term-data').length, said, 'a small orb, which starts Claude Code as it opens, asked for Enter');
    // An orb that is open already starts Claude Code on Enter, and its terminal says so.
    await electron.ipc.invoke('mode', rec.win, 'open');
    assert.equal(ctx.typeWhenReady(rec, 'Then the docs.', { enter: true }), 'queued');
    assert.deepEqual(lastData(), [WAITING]);
    assert.equal(rec.win.sentOn('orb-open').length, opens + 2);
    // The page starts Claude Code, and a start the gate refuses drops the words too.
    const settings = ctx.generated.settings;
    fs.renameSync(settings, settings + '.away');
    try {
      electron.ipc.send('term-start', rec.win, 80, 24);
      assert.equal(rec.term, null);
      assert.deepEqual([rec.queued, rec.queuedAt], [[], 0]);
      assert.deepEqual(rec.win.sentOn('term-data').slice(-2), [['\r\nThe hook settings are missing or broken, so orbs cannot start.\r\n'], [DROPPED]]);
      assert.equal(ctx.startTerm(rec, 80, 24), 'The hook settings are missing or broken, so orbs cannot start.', 'startTerm did not say why it was refused');
      // An orb brought back while it was working is told to carry on only in the start that resumes it.
      const back = ctx.openOrb('sonnet', { quiet: true, wasWorking: true, session: SESSION });
      assert.deepEqual([back.term, back.queued, back.win.sentOn('orb-open').length], [null, [], 0]);
    } finally {
      fs.renameSync(settings + '.away', settings);
    }
    assert.equal(ctx.startTerm(rec, 80, 24), '');
    writeSession(rec);
    app.tick(3000);
    assert.deepEqual(pty.spawned.slice(-1)[0].written, [], 'words from a refused start were typed into a later one');
  });
});
