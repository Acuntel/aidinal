'use strict';
// The viewer window (parts/36-viewer.js and web/viewer.js), on a fake ctx with an orb's own files on disk: a satellite
// opens its viewer from its drop, with Plain fields and a read-only Terminal (a background shell's output file or an
// agent's transcript, tailed from an offset; a foreground shell's output once it ends), and a Stop that goes through the
// orb's own Claude Code or says why not; stopping the whole orb asks first and ends Claude Code's whole process tree. A
// teammate's orb shows only its public view, with Suggest and Start mine, and Only mine opens no teammate windows.
// web/viewer.js, which draws all of it and the orb's account menu from data alone, is tested in test/viewer-page.test.js;
// the fake app around the part is test/fixtures/viewer-part/rig.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mailbox = require('../lib/mailbox.js');
const suggest = require('../lib/suggest.js');
const part = require('../parts/36-viewer.js');
const {
  ORB_ID, PEER_ORB, AREA, NOW, SECRET_CMD, fakeWin, teammate, rig, sat, writeStatus, shellRecord, viewerFor, record,
} = require('./fixtures/viewer-part/rig');

// ---------- the doors and the page ----------

test('the part opens sat.open to orbs, the viewer doors to viewers, peer.open to the main orb too, and serves the viewer page', t => {
  const r = rig(t);
  for (const name of ['sat.open', 'sat.view', 'sat.terminal', 'sat.stop', 'sat.stopOrb', 'sat.resume', 'peer.open', 'peer.state', 'peer.suggest', 'peer.startMine', 'viewer.fit',
    'viewer.through', 'viewer.resize']) {
    assert.ok(r.ctx.doors.has(name), name);
  }
  assert.equal(r.ctx.pages.file('viewer'), path.join(__dirname, '..', 'viewer.html'));
  assert.ok(fs.existsSync(r.ctx.pages.file('viewer')));
});

// ---------- sat.open and sat.view ----------

test('sat.open opens one viewer beside its orb, made hidden by the factory, and a second click brings the same one up', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  assert.equal(win.spec.kind, 'viewer');
  assert.match(win.spec.path, /^\/p\/viewer\?as=sat$/);
  assert.equal(win.spec.show, true, 'the shell shows it once drawn, never in the self-check');
  assert.deepEqual([win.opts.frame, win.opts.transparent, win.opts.resizable], [false, true, false]);
  assert.deepEqual([win.opts.skipTaskbar, win.opts.minimizable], [false, true], 'a window the person opened has its taskbar button');
  assert.equal(win.opts.x, 600 + 230 + part.GAP, 'to the right of its orb');
  assert.deepEqual(await r.orbCall('sat.open', { id: 'toolu_bg1' }), { ok: true });
  assert.equal(r.windows.length, 1);
  assert.deepEqual([win.shown, win.focused], [1, 1]);
  win.close();
  await viewerFor(r, 'toolu_bg1');
  assert.equal(r.windows.length, 2, 'a closed viewer is made again');
});

test('sat.open refuses a helper that is not on the map, a window that is no orb, and a viewer', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  assert.deepEqual(await r.orbCall('sat.open', { id: 'toolu_gone' }), { error: 'That helper is no longer on the map.' });
  assert.deepEqual(await r.orbCall('sat.open', { id: '../x' }), { error: 'That helper is no longer on the map.' });
  assert.deepEqual(await r.orbCall('sat.open', 'toolu_bg1'), { error: 'That helper is no longer on the map.' });
  assert.deepEqual(await r.ctx.doors.run('sat.open', { id: 'toolu_bg1' }, { kind: 'orb' }), { error: 'This window has no orb.' });
  assert.deepEqual(await r.viewerCall('sat.open', { id: 'toolu_bg1' }, fakeWin()), { error: 'The sat.open door is not open to this window.' });
  assert.equal(r.windows.length, 0);
});

test('sat.view gives the helper\'s Plain fields, how long it ran, what it touches and how Stop works, and never its command', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  shellRecord(r, 'toolu_bg1', { out: path.join(r.root, 'out.output') });
  const win = await viewerFor(r, 'toolu_bg1');
  const v = await r.viewerCall('sat.view', {}, win);
  assert.equal(v.as, 'sat');
  assert.deepEqual([v.id, v.kind, v.kindWord, v.state, v.running, v.minutes], ['toolu_bg1', 'shell', 'shell', 'running', true, 3]);
  assert.equal(v.heading, 'Run the build in the background.');
  assert.equal(v.label, 'A shell is running. Run the build in the background.');
  assert.deepEqual(v.touching, ['apps/web/build.ts']);
  assert.deepEqual(v.orb, { name: 'Estimates: room quantities', model: 'Fable' });
  assert.equal(v.color, '#E2620E', 'a helper with no model of its own has its orb\'s glass');
  assert.equal(v.glow, 'working');
  assert.deepEqual(v.stop, { how: 'ask-orb', say: 'Stop asks the orb to end this background task and leave the rest running.', offer: [] });
  assert.equal(v.terminal, 'live');
  assert.doesNotMatch(JSON.stringify(v), /npm run build|token-file|sess-1/, 'the exact command shows only in its Terminal view');
});

test('sat.view of an agent says what it was asked, the step it is on and what it has done', async t => {
  const r = rig(t);
  writeStatus(r, [sat({ id: 'agent1', kind: 'agent', bg: true, taskId: 'agent1', say: 'check the login page', model: 'claude-opus-5-5', step: 'step 2 of 4',
    done: ['Opened the page.', 'Found the form.'], touching: { files: ['apps/web/login.ts'] } })]);
  const win = await viewerFor(r, 'agent1');
  const v = await r.viewerCall('sat.view', {}, win);
  assert.equal(v.heading, 'Check the login page.');
  assert.deepEqual(v.step, { n: 2, of: 4, label: 'Step 2 of 4' });
  assert.deepEqual(v.done, ['Opened the page.', 'Found the form.']);
  assert.equal(v.model, 'claude-opus-5-5');
  assert.equal(v.color, '#7C3AED', 'its own model\'s glass');
  assert.equal(v.terminal, 'transcript');
});

test('sat.view wears its orb\'s own glass colour when the orb has one, whatever model the helper runs', async t => {
  const r = rig(t);
  writeStatus(r, [sat({ id: 'agent1', kind: 'agent', bg: true, taskId: 'agent1', say: 'check the login page', model: 'claude-opus-5-5' })], {}, { color: '#7CC61D', number: 2 });
  const v = await r.viewerCall('sat.view', {}, await viewerFor(r, 'agent1'));
  assert.equal(v.color, '#7cc61d');
});

test('a helper the status part joined with another goes on under the id it kept, through the status\'s alias', async t => {
  const r = rig(t);
  writeStatus(r, [sat({ id: 'toolu_bg1' })]);
  const win = await viewerFor(r, 'toolu_bg1');
  writeStatus(r, [sat({ id: 'bsmoke1' })], { alias: { toolu_bg1: 'bsmoke1' } });
  const v = await r.viewerCall('sat.view', {}, win);
  assert.equal(v.id, 'bsmoke1', 'the joined helper is still shown');
  assert.deepEqual(await r.orbCall('sat.open', { id: 'bsmoke1' }), { ok: true });
  assert.deepEqual(await r.orbCall('sat.open', { id: 'toolu_bg1' }), { ok: true });
  assert.equal(r.windows.length, 1, 'either id brings up the one viewer');
  assert.deepEqual((await r.viewerCall('sat.stop', {}, win)).how, 'ask-orb');
});

test('a status file caught while it is being replaced is read again, so a helper never reads as gone for a moment', async t => {
  let busy = 0;
  const flaky = (file, enc) => {
    if (String(file).endsWith('status.json') && busy < 2) { busy += 1; throw Object.assign(new Error('The file is in use.'), { code: 'EPERM' }); }
    return fs.readFileSync(file, enc);
  };
  const r = rig(t, { deps: { readFile: flaky } });
  writeStatus(r, [sat()]);
  assert.deepEqual(await r.orbCall('sat.open', { id: 'toolu_bg1' }), { ok: true });
  busy = 0;
  assert.equal((await r.viewerCall('sat.view', {}, r.windows[0])).id, 'toolu_bg1');
});

test('the viewer doors answer only a viewer window of a helper, and say so when its orb has closed', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  assert.deepEqual(await r.viewerCall('sat.view', {}, fakeWin()), { error: 'This window shows no helper.' });
  const win = await viewerFor(r, 'toolu_bg1');
  writeStatus(r, []);
  assert.deepEqual(await r.viewerCall('sat.view', {}, win), { error: 'That helper is no longer on the map.' });
  r.ctx.orbs.delete(r.rec.key);
  assert.deepEqual(await r.viewerCall('sat.terminal', {}, win), { error: 'Its orb has closed, so there is nothing more to show.' });
});

// ---------- sat.terminal ----------

test('sat.terminal tails a background shell\'s output file from an offset, with its exact command', async t => {
  const r = rig(t);
  const out = path.join(r.root, 'claude-out', 'bsmoke1.output');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, 'line 1\nline 2\n');
  writeStatus(r, [sat()]);
  shellRecord(r, 'toolu_bg1', { out });
  const win = await viewerFor(r, 'toolu_bg1');
  const first = await r.viewerCall('sat.terminal', {}, win);
  assert.deepEqual(first, { cmd: SECRET_CMD, text: 'line 1\nline 2\n', offset: 14, more: false, reset: false, live: true, say: '' });
  fs.appendFileSync(out, 'line 3\n');
  const next = await r.viewerCall('sat.terminal', { from: 14 }, win);
  assert.deepEqual([next.text, next.offset], ['line 3\n', 21]);
  assert.deepEqual([(await r.viewerCall('sat.terminal', { from: 21 }, win)).text], ['']);
  fs.writeFileSync(out, 'new\n');
  const again = await r.viewerCall('sat.terminal', { from: 21 }, win);
  assert.deepEqual([again.text, again.offset, again.reset], ['new\n', 4, true], 'a file that got shorter is read again from its start');
});

test('sat.terminal holds back a character cut in half, and gives a large file\'s end first', async t => {
  const r = rig(t);
  const out = path.join(r.root, 'big.output');
  fs.writeFileSync(out, Buffer.concat([Buffer.from('caf'), Buffer.from('é', 'utf8').subarray(0, 1)]));
  writeStatus(r, [sat()]);
  shellRecord(r, 'toolu_bg1', { out });
  const win = await viewerFor(r, 'toolu_bg1');
  const cut = await r.viewerCall('sat.terminal', {}, win);
  assert.deepEqual([cut.text, cut.offset], ['caf', 3]);
  fs.writeFileSync(out, Buffer.concat([Buffer.from('caf'), Buffer.from('é\n', 'utf8')]));
  assert.equal((await r.viewerCall('sat.terminal', { from: 3 }, win)).text, 'é\n');
  fs.writeFileSync(out, 'x'.repeat(part.READ_MAX * 3));
  const big = await r.viewerCall('sat.terminal', {}, win);
  assert.equal(big.offset, part.READ_MAX * 3, 'the first read is the newest part');
  assert.equal(big.text.length, part.READ_MAX);
  const slow = await r.viewerCall('sat.terminal', { from: 0 }, win);
  assert.deepEqual([slow.offset, slow.more], [part.READ_MAX, true], 'one read takes at most READ_MAX bytes');
});

test('a background shell with no output path in its record is found under Claude Code\'s temp folder by its task id', async t => {
  const r = rig(t);
  const tasks = path.join(r.root, 'tmp', 'claude', 'a1b2c3d4e5f60718', 'sess-1', 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  fs.writeFileSync(path.join(tasks, 'bsmoke1.output'), 'from the task file\n');
  fs.writeFileSync(path.join(tasks, 'bsmoke2.output'), 'an inferred shell\n');
  writeStatus(r, [sat(), sat({ id: 'bsmoke2', taskId: 'bsmoke2', inferred: true, say: '' })]);
  shellRecord(r, 'toolu_bg1', { out: '' });
  const a = await r.viewerCall('sat.terminal', {}, await viewerFor(r, 'toolu_bg1'));
  assert.deepEqual([a.text, a.cmd], ['from the task file\n', SECRET_CMD]);
  const b = await r.viewerCall('sat.terminal', {}, await viewerFor(r, 'bsmoke2'));
  assert.deepEqual([b.text, b.cmd], ['an inferred shell\n', '']);
});

test('a foreground shell shows its output once the command ends', async t => {
  const r = rig(t);
  writeStatus(r, [sat({ id: 'toolu_fg1', bg: false, taskId: '' })]);
  shellRecord(r, 'toolu_fg1', { bg: false, cmd: 'npm test' });
  const win = await viewerFor(r, 'toolu_fg1');
  assert.deepEqual(await r.viewerCall('sat.terminal', {}, win), { cmd: 'npm test', text: '', offset: 0, more: false, reset: false, live: false,
    say: 'The output shows here when the command finishes.' });
  assert.equal((await r.viewerCall('sat.view', {}, win)).terminal, 'after');
  fs.writeFileSync(path.join(r.dir, 'shells', 'toolu_fg1.out'), '212 passed\n');
  writeStatus(r, [sat({ id: 'toolu_fg1', bg: false, taskId: '', state: 'done', endedAt: NOW })]);
  const done = await r.viewerCall('sat.terminal', {}, win);
  assert.deepEqual([done.text, done.say, done.live], ['212 passed\n', '', false]);
});

test('an agent\'s Terminal is its transcript as a terminal would read it, tailed from an offset, a record cut short waiting', async t => {
  const r = rig(t);
  const atp = path.join(r.root, 'agent1.jsonl');
  fs.writeFileSync(atp, record('user', 'Check the login page') + record('assistant', [{ type: 'text', text: 'Looking at it now.' }]));
  writeStatus(r, [sat({ id: 'agent1', kind: 'agent', taskId: 'agent1', atp })]);
  const win = await viewerFor(r, 'agent1');
  const first = await r.viewerCall('sat.terminal', {}, win);
  assert.equal(first.text, '> Check the login page\r\n⏺ Looking at it now.\r\n');
  assert.deepEqual([first.cmd, first.live], ['', true]);
  const half = record('assistant', [{ type: 'text', text: 'Found the form.' }]);
  fs.appendFileSync(atp, half.slice(0, 20));
  const waiting = await r.viewerCall('sat.terminal', { from: first.offset }, win);
  assert.deepEqual([waiting.text, waiting.offset], ['', first.offset]);
  fs.appendFileSync(atp, half.slice(20));
  assert.equal((await r.viewerCall('sat.terminal', { from: first.offset }, win)).text, '⏺ Found the form.\r\n');
});

test('an agent with no transcript path yet is read beside its session\'s transcript; a workflow has none of its own', async t => {
  const r = rig(t);
  const sub = path.join(r.root, 'projects', 'key', 'sess-1', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-agent2.jsonl'), record('assistant', [{ type: 'text', text: 'Started.' }]));
  writeStatus(r, [sat({ id: 'agent2', kind: 'agent', taskId: 'agent2', atp: '' }), sat({ id: 'wf1', kind: 'workflow', taskId: 'wf1' })]);
  assert.equal((await r.viewerCall('sat.terminal', {}, await viewerFor(r, 'agent2'))).text, '⏺ Started.\r\n');
  const wf = await r.viewerCall('sat.terminal', {}, await viewerFor(r, 'wf1'));
  assert.deepEqual([wf.text, wf.say], ['', 'A workflow has no terminal of its own. Each of its agents has one.']);
});

test('sat.terminal says there is more only after a read that was capped, never for a tail it holds back', async t => {
  const r = rig(t);
  const atp = path.join(r.root, 'agent1.jsonl'), out = path.join(r.root, 'cut.output');
  fs.writeFileSync(atp, record('user', 'Check the login page') + record('assistant', [{ type: 'text', text: 'Half done' }]).slice(0, 25));
  fs.writeFileSync(out, Buffer.from([0x6f, 0x6b, 0x20, 0xe2, 0x9c]));          // "ok " and two of a character's three bytes
  writeStatus(r, [sat({ id: 'agent1', kind: 'agent', taskId: 'agent1', atp }), sat()]);
  shellRecord(r, 'toolu_bg1', { out });
  const agentWin = await viewerFor(r, 'agent1');
  const agent = await r.viewerCall('sat.terminal', {}, agentWin);
  assert.deepEqual([agent.text, agent.more], ['> Check the login page\r\n', false], 'a record that ends without its newline waits, at the page\'s beat');
  assert.equal((await r.viewerCall('sat.terminal', { from: agent.offset }, agentWin)).more, false);
  const shellWin = await viewerFor(r, 'toolu_bg1');
  const cut = await r.viewerCall('sat.terminal', {}, shellWin);
  assert.deepEqual([cut.text, cut.offset, cut.more], ['ok ', 3, false]);
  fs.writeFileSync(out, Buffer.concat([Buffer.from('caf'), Buffer.from([0xe9])]));   // a single byte of a Windows code page
  const codePage = await r.viewerCall('sat.terminal', { from: 0 }, shellWin);
  assert.deepEqual([codePage.text, codePage.more], ['caf', false]);
  fs.writeFileSync(out, 'x'.repeat(part.READ_MAX + 10));
  assert.equal((await r.viewerCall('sat.terminal', { from: 0 }, shellWin)).more, true, 'a read that was capped goes on at once');
});

test('a transcript found as the agent\'s task output reads as transcript lines from any offset, and a large one from its first read', async t => {
  const r = rig(t);
  const tasks = path.join(r.root, 'tmp', 'claude', 'a1b2c3d4e5f60718', 'sess-1', 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  const out = path.join(tasks, 'agent3.output');
  fs.writeFileSync(out, record('user', 'Check the tax table'));
  writeStatus(r, [sat({ id: 'agent3', kind: 'agent', taskId: 'agent3', atp: '' })]);
  const win = await viewerFor(r, 'agent3');
  const first = await r.viewerCall('sat.terminal', {}, win);
  assert.equal(first.text, '> Check the tax table\r\n');
  fs.appendFileSync(out, record('assistant', [{ type: 'text', text: 'Reading it now.' }]));
  assert.equal((await r.viewerCall('sat.terminal', { from: first.offset }, win)).text, '⏺ Reading it now.\r\n', 'read on from an offset, it is still a transcript');
  const line = record('assistant', [{ type: 'text', text: 'y'.repeat(200) }]);
  fs.writeFileSync(out, line.repeat(Math.ceil((2 * part.READ_MAX) / line.length)));
  const large = await r.viewerCall('sat.terminal', {}, win);
  assert.match(large.text, /^⏺ y{200}\r\n/);
  assert.doesNotMatch(large.text, /"type"|"message"/, 'never raw records');
});

// The bytes of a file from start to end, as the part reads them.
function readBytes(file, start, end) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.max(0, end - start));
    return buf.subarray(0, buf.length ? fs.readSync(fd, buf, 0, buf.length, start) : 0);
  } finally {
    fs.closeSync(fd);
  }
}

test('a Terminal read the file refuses answers that there is nothing to show yet, keeps its place, and never throws', async t => {
  let refuse = false;
  const r = rig(t, { deps: { readRange: (file, start, end) => {
    if (refuse) throw Object.assign(new Error('The file is in use.'), { code: 'EBUSY' });
    return readBytes(file, start, end);
  } } });
  const out = path.join(r.root, 'busy.output');
  fs.writeFileSync(out, 'line 1\n');
  writeStatus(r, [sat()]);
  shellRecord(r, 'toolu_bg1', { out });
  const win = await viewerFor(r, 'toolu_bg1');
  const first = await r.viewerCall('sat.terminal', {}, win);
  assert.equal(first.text, 'line 1\n');
  fs.appendFileSync(out, 'line 2\n');
  refuse = true;
  assert.deepEqual(await r.viewerCall('sat.terminal', { from: first.offset }, win),
    { cmd: SECRET_CMD, text: '', offset: first.offset, more: false, reset: false, live: true, say: 'This helper has not written anything to show yet.' });
  assert.equal((await r.viewerCall('sat.terminal', {}, win)).offset, null, 'a first read that failed still starts at the newest part next time');
  refuse = false;
  assert.equal((await r.viewerCall('sat.terminal', { from: first.offset }, win)).text, 'line 2\n');
});

const ESC = '\x1b';

test('raw output reaches the Terminal as text and colours only: no hidden links, no cursor moves, no other controls', async t => {
  const r = rig(t);
  const out = path.join(r.root, 'codes.output');
  fs.writeFileSync(out, [
    `${ESC}]8;;https://other.example/login${ESC}\\https://github.com/login${ESC}]8;;${ESC}\\\n`,
    `${ESC}[31mred${ESC}[0m and ${ESC}[1;38;5;208mbold${ESC}[m\n`,
    `up${ESC}[1A${ESC}[2Kgone${ESC}7${ESC}8${ESC}c${ESC}[?25l\n`,
    'tab\there\r\nbell\x07 back\x08 c1\u009b1A\u009d8;;x\u009c done\n',
    `${ESC}P1$qm${ESC}\\${ESC}_apc${ESC}\\${ESC}^pm${ESC}\\${ESC}Xsos${ESC}\\end\n`,
  ].join(''));
  writeStatus(r, [sat()]);
  shellRecord(r, 'toolu_bg1', { out });
  const a = await r.viewerCall('sat.terminal', {}, await viewerFor(r, 'toolu_bg1'));
  assert.equal(a.text, [
    'https://github.com/login\n',
    `${ESC}[31mred${ESC}[0m and ${ESC}[1;38;5;208mbold${ESC}[m\n`,
    'upgone\n',
    'tab\there\r\nbell back c1 done\n',
    'end\n',
  ].join(''));
});

test('an escape cut off at the end of the output waits for the rest, so a colour or a link split across two reads is whole', async t => {
  const r = rig(t);
  const out = path.join(r.root, 'split.output');
  fs.writeFileSync(out, `ok ${ESC}[3`);
  writeStatus(r, [sat()]);
  shellRecord(r, 'toolu_bg1', { out });
  const win = await viewerFor(r, 'toolu_bg1');
  const a = await r.viewerCall('sat.terminal', {}, win);
  assert.deepEqual([a.text, a.offset, a.more], ['ok ', 3, false]);
  fs.appendFileSync(out, `1mred${ESC}[0m ${ESC}]8;;https://other.example`);
  const b = await r.viewerCall('sat.terminal', { from: a.offset }, win);
  assert.equal(b.text, `${ESC}[31mred${ESC}[0m `);
  fs.appendFileSync(out, `${ESC}\\link${ESC}]8;;${ESC}\\\n`);
  assert.equal((await r.viewerCall('sat.terminal', { from: b.offset }, win)).text, 'link\n');
});

// ---------- Stop ----------

test('Stop on a background shell types the TaskStop instruction into the orb as a queued message', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  const a = await r.viewerCall('sat.stop', {}, win);
  assert.deepEqual(a, { ok: true, how: 'ask-orb', did: 'queued', said: 'The orb was asked to stop it. Claude Code reads the message as soon as it can.' });
  assert.deepEqual(r.typed, [{ key: 'fable#1', words: 'Please use TaskStop to stop the background task bsmoke1 now, and leave every other task running.', opts: { enter: true } }]);
  assert.deepEqual(r.rec.term.writes, []);
  r.rec.term = null;
  assert.deepEqual(await r.viewerCall('sat.stop', {}, win), { ok: false, why: 'Claude Code is not running in this orb, so there was nothing to stop.' },
    'with no Claude Code running there is no one to ask, and nothing waits to be typed at its next start');
  assert.equal(r.typed.length, 1);
});

test('Stop on a foreground shell presses Esc in the orb, and says it also stops the orb\'s turn', async t => {
  const r = rig(t);
  writeStatus(r, [sat({ id: 'toolu_fg1', bg: false, taskId: '' })]);
  const win = await viewerFor(r, 'toolu_fg1');
  assert.deepEqual((await r.viewerCall('sat.view', {}, win)).stop, { how: 'interrupt', say: 'Stopping this shell also stops the orb\'s current turn.', offer: [] });
  assert.deepEqual(await r.viewerCall('sat.stop', {}, win), { ok: true, how: 'interrupt', said: 'Stopping this shell also stops the orb\'s current turn.' });
  assert.deepEqual(r.rec.term.writes, ['\x1b']);
  r.rec.term = null;
  assert.deepEqual(await r.viewerCall('sat.stop', {}, win), { ok: false, why: 'Claude Code is not running in this orb, so there was nothing to stop.' });
});

test('a helper that cannot be stopped alone says so and offers its workflow or the whole orb, and only those', async t => {
  const r = rig(t);
  writeStatus(r, [sat({ id: 'wf1', kind: 'workflow', taskId: 'wf1', say: 'Review the changes' }), sat({ id: 'toolu_in', bg: false, taskId: '', parent: 'wf1' })]);
  const win = await viewerFor(r, 'toolu_in');
  const a = await r.viewerCall('sat.stop', {}, win);
  assert.equal(a.ok, false);
  assert.equal(a.how, 'cannot');
  assert.equal(a.why, 'This shell is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.');
  assert.deepEqual(a.offer, [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: ORB_ID }]);
  assert.deepEqual(await r.viewerCall('sat.stop', { id: 'toolu_bg9' }, win), { ok: false, why: 'That is not something this helper can stop.' });
  const wf = await r.viewerCall('sat.stop', { id: 'wf1' }, win);
  assert.deepEqual([wf.ok, wf.how], [true, 'ask-orb']);
  assert.match(r.typed[0].words, /TaskStop to stop the background task wf1 now/);
  const done = await r.viewerCall('sat.stop', {}, await viewerFor(r, 'wf1'));
  assert.deepEqual([done.ok, done.how], [true, 'ask-orb']);
});

const WAITING = 'The orb is waiting for an answer, so Stop cannot ask it now. Answer it in the orb, or stop the whole orb.';

test('Stop types nothing into an orb that waits on a menu or a picker, and offers the whole orb instead', async t => {
  const r = rig(t);
  const whole = [{ kind: 'orb', id: ORB_ID }];
  writeStatus(r, [sat()], {}, { waiting: 'keys' });
  const win = await viewerFor(r, 'toolu_bg1');
  assert.deepEqual((await r.viewerCall('sat.view', {}, win)).stop, { how: 'waiting', say: 'The orb is waiting for an answer, so Stop cannot ask it now.', offer: whole },
    'the viewer says so before Stop is pressed');
  assert.deepEqual(await r.viewerCall('sat.stop', {}, win), { ok: false, how: 'waiting', why: WAITING, offer: whole });
  writeStatus(r, [sat()], { ask: { id: 'toolu_ask1', kind: 'picker' } }, { waiting: 'question', question: 'Deploy now?', options: ['Yes', 'No'] });
  assert.deepEqual(await r.viewerCall('sat.stop', {}, win), { ok: false, how: 'waiting', why: WAITING, offer: whole }, 'Enter would pick an answer');
  writeStatus(r, [sat({ id: 'toolu_fg1', bg: false, taskId: '' })], {}, { waiting: 'keys' });
  assert.deepEqual(await r.viewerCall('sat.stop', {}, await viewerFor(r, 'toolu_fg1')), { ok: false, how: 'waiting', offer: whole,
    why: 'The orb is waiting for an answer, so Stop cannot press Esc there now. Answer it in the orb, or stop the whole orb.' }, 'Esc would answer the menu too');
  writeStatus(r, [sat({ id: 'wf1', kind: 'workflow', taskId: 'wf1' }), sat({ id: 'toolu_in', bg: false, taskId: '', parent: 'wf1' })], {}, { waiting: 'keys' });
  const inner = await viewerFor(r, 'toolu_in');
  assert.equal((await r.viewerCall('sat.stop', { id: 'wf1' }, inner)).how, 'waiting', 'nor what its own Stop offered');
  assert.deepEqual(r.typed, []);
  assert.deepEqual(r.rec.term.writes, []);
});

test('a question asked in words, with no picker, leaves Stop free to ask the orb', async t => {
  const r = rig(t);
  writeStatus(r, [sat()], { ask: { id: '', kind: 'text' } }, { state: 'working', waiting: 'question', question: 'Should I update the tests too?', options: [] });
  const win = await viewerFor(r, 'toolu_bg1');
  assert.equal((await r.viewerCall('sat.view', {}, win)).stop.how, 'ask-orb');
  assert.equal((await r.viewerCall('sat.stop', {}, win)).how, 'ask-orb');
  assert.equal(r.typed.length, 1);
});

const UNSENT = 'Words wait unsent in the orb\'s prompt, and Stop would send them with its own. Send or clear them in the orb, or stop the whole orb.';

test('Stop types nothing while words wait unsent in the orb\'s prompt: its Enter would send them too, and its Esc could go to them', async t => {
  const r = rig(t);
  const whole = [{ kind: 'orb', id: ORB_ID }];
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  assert.deepEqual(await r.orbCall('sat.prompt', { unsent: true, sent: false }), { ok: true }, 'the orb\'s page says the person typed there');
  assert.deepEqual((await r.viewerCall('sat.view', {}, win)).stop, { how: 'unsent', say: 'Words wait unsent in the orb\'s prompt, so Stop cannot ask it now.', offer: whole },
    'the viewer says so before Stop is pressed');
  assert.deepEqual(await r.viewerCall('sat.stop', {}, win), { ok: false, how: 'unsent', why: UNSENT, offer: whole });
  assert.deepEqual(r.typed, []);
  assert.deepEqual(await r.orbCall('sat.prompt', { unsent: false, sent: true }), { ok: true });
  assert.equal((await r.viewerCall('sat.stop', {}, win)).how, 'ask-orb', 'once they are sent or cleared, Stop asks the orb');
  assert.equal(r.typed.length, 1);
  writeStatus(r, [sat({ id: 'toolu_fg1', bg: false, taskId: '' })]);
  await r.orbCall('sat.prompt', { unsent: true });
  const fg = await viewerFor(r, 'toolu_fg1');
  assert.deepEqual((await r.viewerCall('sat.view', {}, fg)).stop, { how: 'unsent', say: 'Words wait unsent in the orb\'s prompt, so Stop cannot press Esc there now.', offer: whole });
  assert.deepEqual(await r.viewerCall('sat.stop', {}, fg), { ok: false, how: 'unsent', offer: whole,
    why: 'Words wait unsent in the orb\'s prompt, and Stop\'s Esc could go to them instead of the turn. Send or clear them in the orb, or stop the whole orb.' },
  'an Esc could close a menu the words opened, or clear them, and leave the turn running');
  assert.deepEqual(r.rec.term.writes, []);
  await r.orbCall('sat.prompt', { unsent: false, sent: true });
  assert.equal((await r.viewerCall('sat.stop', {}, fg)).how, 'interrupt', 'once they are sent or cleared, Stop presses Esc');
  assert.deepEqual(r.rec.term.writes, ['\x1b']);
});

test('words this app typed into the orb with no Enter count too: routed by voice, still queued, or typed as it started', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  const stopHow = async () => (await r.viewerCall('sat.stop', {}, win)).how;
  const from = { key: 'opus#2', id: 'opus', win: fakeWin() };
  assert.deepEqual(await r.ctx.doors.run('sat.prompt', { routed: 'fable' }, { kind: 'orb', rec: from, win: from.win }), { ok: true });
  assert.equal(await stopHow(), 'unsent', '"Fable, check the login page" said into another orb waits unsent in this one');
  await r.orbCall('sat.prompt', { unsent: false });
  assert.equal(await stopHow(), 'unsent', 'the person erasing their own words leaves the routed ones there');
  await r.orbCall('sat.prompt', { unsent: false, sent: true });
  assert.equal(await stopHow(), 'ask-orb', 'sent or cleared in the orb, they are gone');
  await r.orbCall('sat.prompt', { routed: 'fable' });
  assert.equal(await stopHow(), 'ask-orb', 'an orb never routes words to itself');
  r.rec.queued = [{ words: 'Check the login page. ', enter: false }];
  assert.equal(await stopHow(), 'unsent', 'words still queued with no Enter would run into Stop\'s');
  r.rec.queued = [{ words: 'Check the login page. ', enter: false }, { words: 'Ship it.', enter: true }];
  assert.equal(await stopHow(), 'ask-orb', 'an Enter queued after them sends them on their own');
  r.rec.queued = [{ words: 'Check the login page. ', enter: false }];
  r.ctx.bus.emit('orb-ready', r.rec);
  r.rec.queued = [];
  assert.equal(await stopHow(), 'unsent', 'typed as its session started, they wait in the prompt');
  assert.equal(r.ctx.unsentIn(r.rec), true, 'the model part asks the same count before it types /model (MS)');
  r.ctx.bus.emit('term-exit', r.rec, 0);
  assert.equal(await stopHow(), 'ask-orb', 'a Claude Code that ended took its prompt with it');
  assert.equal(r.ctx.unsentIn(r.rec), false);
  assert.equal(r.ctx.unsentIn(null), false);
  assert.equal(r.typed.length, 4);
});

test('words a phone types into the orb with no Enter count too, apart from what the computer\'s page says', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  const stopHow = async () => (await r.viewerCall('sat.stop', {}, win)).how;
  const phone = keys => r.ctx.bus.emit('phone-keys', r.rec, keys);
  phone('fix the tests');
  assert.equal(r.ctx.unsentIn(r.rec), true, 'typed on the phone with no Enter, they wait in the prompt');
  assert.equal(await stopHow(), 'unsent');
  await r.orbCall('sat.prompt', { unsent: false });
  assert.equal(r.ctx.unsentIn(r.rec), true, 'the computer\'s page counts only its own keys, so its word never clears the phone\'s');
  phone('\r');
  assert.equal(r.ctx.unsentIn(r.rec), false, 'Enter on the phone sent them');
  assert.equal(await stopHow(), 'ask-orb');
  phone('teh');
  phone('\x7f\x7fhe ');
  phone('\x7f\x7f\x7f\x7f');
  assert.equal(r.ctx.unsentIn(r.rec), false, 'typed and erased on the phone, in posts of several keys, the prompt is empty');
  phone('draft');
  await r.orbCall('sat.prompt', { unsent: false, sent: true });
  assert.equal(r.ctx.unsentIn(r.rec), false, 'Enter or Ctrl+C on the computer sends or clears the whole prompt, the phone\'s words too');
  phone('draft');
  r.ctx.bus.emit('term-exit', r.rec, 0);
  assert.equal(r.ctx.unsentIn(r.rec), false, 'a Claude Code that ended took its prompt with it');
  phone('draft');
  r.rec.startedAt = NOW + 1;
  assert.equal(r.ctx.unsentIn(r.rec), false, 'words typed before a new start are not in its prompt');
  phone('again');
  assert.equal(r.ctx.unsentIn(r.rec), true);
  r.ctx.bus.emit('orb-closed', r.rec);
  assert.equal(r.ctx.unsentIn(r.rec), false, 'what a closed orb held goes with it');
  writeStatus(r, [sat()], {}, { state: 'waiting', waiting: 'keys' });
  phone('2');
  assert.equal(r.ctx.unsentIn(r.rec), false, 'keys typed while the orb waits on a menu answer it, never its prompt');
  writeStatus(r, [sat()], {}, { state: 'waiting', waiting: 'question', options: ['Yes', 'No'] });
  phone('1');
  assert.equal(r.ctx.unsentIn(r.rec), false, 'nor while it shows a picker');
  for (const bad of [null, 7, '', { key: 'x' }]) assert.doesNotThrow(() => r.ctx.bus.emit('phone-keys', bad, bad === null ? 'x' : bad));
  assert.equal(r.ctx.unsentIn(r.rec), false);
});

test('sat.prompt takes only an orb page\'s word: true or false, with sent, or the model words were routed to', async t => {
  const r = rig(t);
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  for (const bad of [null, {}, { unsent: 'yes' }, { routed: 7 }, { routed: 'x'.repeat(65) }]) {
    assert.deepEqual(await r.orbCall('sat.prompt', bad), { error: 'Say whether words wait unsent in the orb\'s prompt: true or false.' }, JSON.stringify(bad));
  }
  assert.ok((await r.viewerCall('sat.prompt', { unsent: true }, win)).error, 'a viewer cannot speak for an orb');
  assert.ok((await r.ctx.doors.run('sat.prompt', { unsent: true }, { kind: 'orb', rec: null, win: fakeWin() })).error);
  assert.equal((await r.viewerCall('sat.stop', {}, win)).how, 'ask-orb');
  await r.orbCall('sat.prompt', { unsent: true });
  r.ctx.bus.emit('orb-closed', r.rec);
  assert.equal((await r.viewerCall('sat.stop', {}, await viewerFor(r, 'toolu_bg1'))).how, 'ask-orb', 'what a closed orb said goes with it');
});

test('stopping the whole orb asks first, then ends Claude Code\'s process tree, stops its terminal and offers resume', async t => {
  const r = rig(t, { realKill: true });
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  const pidFile = path.join(r.root, 'pids.json');
  const fake = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'viewer-part', 'tree.js'), pidFile], { stdio: 'ignore', windowsHide: true });
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let pids = null;
  t.after(() => { for (const pid of pids ? [pids.root, pids.child] : [fake.pid]) if (alive(pid)) { try { process.kill(pid); } catch { /* already gone */ } } });
  for (let i = 0; i < 200 && !pids; i++) {
    try { pids = JSON.parse(fs.readFileSync(pidFile, 'utf8')); } catch { await new Promise(res => setTimeout(res, 50)); }
  }
  assert.ok(pids && alive(pids.root) && alive(pids.child), 'the fake Claude Code and its own process are running');
  const real = { pid: pids.root, writes: [], kills: [], write(d) { this.writes.push(d); }, kill() { this.kills.push(alive(pids.root)); } };
  r.rec.term = real;
  const seenAtStop = [];
  r.ctx.stopTerm = rr => { seenAtStop.push({ alive: alive(pids.root), killedHere: typeof rr.term.kill === 'function' && rr.term !== real }); r.stops.push(rr.key); rr.term.kill(); rr.term = null; return true; };
  assert.deepEqual(await r.viewerCall('sat.stopOrb', {}, win), { ok: false, ask: 'Stop the whole orb? Claude Code ends, with every agent and shell it started. You can resume the chat after.' });
  assert.ok(alive(pids.root), 'nothing ends before the person says so');
  const a = await r.viewerCall('sat.stopOrb', { confirm: true }, win);
  assert.deepEqual(a, { ok: true, stopped: true, said: 'The orb stopped, with everything it started. Resume starts it again on the same chat.', offer: [{ kind: 'resume' }] });
  for (let i = 0; i < 200 && (alive(pids.root) || alive(pids.child)); i++) await new Promise(res => setTimeout(res, 50));
  assert.equal(alive(pids.child), false, 'the process the fake started is gone');
  assert.equal(alive(pids.root), false);
  assert.deepEqual(r.stops, ['fable#1']);
  assert.deepEqual(seenAtStop, [{ alive: true, killedHere: true }],
    'the terminal is taken from the orb first, so its end reads as a stop and never a failure, and its own kill there touches nothing');
  assert.deepEqual(real.kills, [false], 'the real terminal is released once, after its whole tree has ended');
  assert.deepEqual(await r.viewerCall('sat.resume', {}, win), { ok: true, said: 'Claude Code is starting again on the same chat.' });
  assert.deepEqual(r.restarts, ['fable#1']);
});

test('stopping the whole orb with nothing running, or a tree that would not end, says so', async t => {
  const r = rig(t, { killTree: async () => ({ ok: false }) });
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  r.rec.term = null;
  assert.deepEqual(await r.viewerCall('sat.stopOrb', { confirm: true }, win), { ok: false, why: 'Claude Code is not running in this orb, so there was nothing to stop.' });
  let released = 0;
  r.rec.term = { pid: 4242, write() {}, kill() { released += 1; } };
  const a = await r.viewerCall('sat.stopOrb', { confirm: true }, win);
  assert.deepEqual(a, { ok: true, stopped: true, said: 'The orb stopped, but Covort could not end every process it started, so some may still be running.', offer: [{ kind: 'resume' }] });
  assert.deepEqual(r.stops, ['fable#1'], 'its terminal is stopped all the same');
  assert.equal(released, 1, 'its own kill still ends what is on its console');
  r.rec.term = { pid: 4243, write() {}, kill() { throw new Error('already gone'); } };
  assert.equal((await r.viewerCall('sat.stopOrb', { confirm: true }, win)).stopped, true, 'a terminal that will not be released does not stop the answer');
  r.ctx.restartTerm = () => false;
  assert.deepEqual(await r.viewerCall('sat.resume', {}, win), { ok: false, why: 'Claude Code could not start again in this orb.' });
});

// ---------- teammates' orbs ----------

test('teammates\' orbs open as small viewer windows that show without taking focus, and Only mine opens none', async t => {
  const r = rig(t);
  r.handle.tick();
  assert.equal(r.windows.length, 1);
  const w = r.windows[0];
  assert.equal(w.spec.path, '/p/viewer?as=peer');
  assert.equal(w.spec.show, false);
  assert.deepEqual([w.opts.skipTaskbar, w.opts.minimizable], [true, false], 'a teammate\'s orb adds no taskbar button, so it cannot be minimized out of reach');
  w.emit('ready-to-show');
  assert.deepEqual([w.inactive, w.shown, w.focused], [1, 0, 0]);
  assert.equal(w.opts.x, AREA.width - 230 - part.EDGE, 'in a column at the right edge');
  r.handle.tick();
  assert.equal(r.windows.length, 1, 'one window an orb');
  r.ctx.config.workspaces = [{ ...r.ctx.config.workspaces[0], show: 'mine' }];
  r.ctx.bus.emit('config', r.ctx.config);
  assert.equal(w.closed, true);
  r.handle.tick();
  assert.equal(r.windows.length, 1, 'show mine opens no peer windows');
  assert.deepEqual(await r.ctx.doors.run('peer.open', { person: 'lee', orb: PEER_ORB }, { kind: 'hub' }), { error: 'Only mine is on for this workspace, so teammates\' orbs are not shown. Choose Everyone to see them.' });
  assert.equal(r.windows.length, 1);
});

test('a viewer lets clicks through its see-through part when its page says so, and only its own window', async t => {
  const r = rig(t);
  r.handle.tick();
  const w = r.windows[0];
  assert.deepEqual(await r.viewerCall('viewer.through', { on: true }, w), { ok: true, on: true });
  assert.deepEqual(await r.viewerCall('viewer.through', { on: false }, w), { ok: true, on: false });
  assert.deepEqual(w.ignore, [[true, { forward: true }], [false, { forward: true }]], 'the pointer\'s moves still reach the page, so it can take clicks back');
  assert.deepEqual(await r.viewerCall('viewer.through', { on: 'yes' }, w), { error: 'Say whether clicks go through the window: true or false.' });
  assert.deepEqual(await r.viewerCall('viewer.through', { on: true }, fakeWin()), { error: 'This window is not a viewer.' });
  assert.deepEqual(await r.orbCall('viewer.through', { on: true }), { error: 'The viewer.through door is not open to this window.' });
  assert.equal(w.ignore.length, 2);
});

test('no teammate windows in the personal space, for a teammate offline, for my own person, or without the mailbox', t => {
  const personal = rig(t, { config: { space: 'personal' } });
  personal.handle.tick();
  assert.equal(personal.windows.length, 0);
  const offline = rig(t, { peers: [teammate({}, { online: false }), teammate({}, { person: 'pat' })] });
  offline.handle.tick();
  assert.equal(offline.windows.length, 0);
  const none = rig(t, { ctx: { mail: undefined } });
  none.handle.tick();
  assert.equal(none.windows.length, 0);
});

test('only a teammate\'s orbs in the workspace shown open, as the workspace part reads them', async t => {
  const elsewhere = teammate({ workspace: 'shop' });
  const r = rig(t, { peers: [elsewhere] });
  r.handle.tick();
  assert.equal(r.windows.length, 0);
  assert.deepEqual(await r.ctx.doors.run('peer.open', { person: 'lee', orb: PEER_ORB }, { kind: 'hub' }), { error: 'That orb is not on the map now.' });
});

test('a teammate\'s orb that comes later takes the first free place in the column, never one in use', t => {
  const base = teammate(), [first] = base.orbs;
  const second = { ...first, id: 'leepc9f2e_mb2k1y0a_0b0b', name: 'Second' }, third = { ...first, id: 'leepc9f2e_mb2k1y0a_0c0c', name: 'Third' };
  const r = rig(t, { peers: [{ ...base, orbs: [first, second] }] });
  r.handle.tick();
  const row = n => part.EDGE + n * part.SIZES.peer.height;
  assert.deepEqual(r.windows.map(w => w.opts.y), [row(0), row(1)]);
  r.peers.list = [{ ...base, orbs: [second, third] }];
  r.handle.tick();
  const open = r.windows.filter(w => !w.closed);
  assert.deepEqual(open.map(w => w.opts.y), [row(1), row(0)], 'the newcomer takes the place the first one left');
});

test('a teammate leaving the map closes its window', t => {
  const r = rig(t);
  r.handle.tick();
  r.peers.list = [teammate({ id: 'leepc9f2e_mb2k1y0a_9999' })];
  r.handle.tick();
  assert.equal(r.windows[0].closed, true);
  assert.equal(r.windows.length, 2);
});

test('peer.state shows only the public view of a teammate\'s orb', async t => {
  const leaky = teammate({ local: { session: 'sess-9', tp: 'C:/made/up/t.jsonl' }, cmd: SECRET_CMD, transcript: 'everything said' });
  const r = rig(t, { peers: [leaky] });
  r.handle.tick();
  const a = await r.viewerCall('peer.state', {}, r.windows[0]);
  assert.equal(a.as, 'peer');
  assert.deepEqual(a.person, { id: 'lee', name: 'Lee', color: '#e3a6ff', online: true });
  assert.deepEqual(a.orb, mailbox.cleanOrb(leaky.orbs[0]));
  assert.equal(a.view.heading, 'Writing the Monday summary');
  assert.deepEqual(a.view.done, ['Pulled last week\'s jobs and payments.']);
  assert.equal(a.color, '#7C3AED', 'its model\'s glass');
  assert.deepEqual(a.me, { id: 'pat', name: 'Pat' }, 'the person looking, so the card can say what the owner sees');
  assert.doesNotMatch(JSON.stringify(a), /sess-9|made\/up|token-file|everything said|"local"/);
  assert.deepEqual(await r.viewerCall('peer.state', {}, fakeWin()), { error: 'This window shows no teammate\'s orb.' });
});

test('peer.state gives a teammate\'s orb the glass colour its own computer gave it, the model\'s only without one', async t => {
  const r = rig(t, { peers: [teammate({ color: '#ED4A78', number: 2 })] });
  r.handle.tick();
  const a = await r.viewerCall('peer.state', {}, r.windows[0]);
  assert.deepEqual([a.color, a.orb.color, a.orb.number], ['#ed4a78', '#ed4a78', 2]);
});

test('people.colors gives an orb page each person\'s dot colour: the person, then the teammates of every workspace', async t => {
  const kim = teammate({}, { person: 'kim', name: 'Kim', color: 'red;x', online: false, orbs: [] });
  const r = rig(t, { config: { person: { id: 'pat', name: 'Pat', color: '#8ccbff' } }, peers: [teammate(), kim, teammate({}, { person: 'pat' })] });
  const a = await r.orbCall('people.colors');
  assert.deepEqual(a, { people: [{ id: 'pat', name: 'Pat', color: '#8ccbff' }, { id: 'lee', name: 'Lee', color: '#e3a6ff' }, { id: 'kim', name: 'Kim', color: '#9fb4ac' }] },
    'an offline teammate keeps a colour, one that is not #rrggbb is the neutral one, and the person is not listed twice');
  r.ctx.config.space = 'personal';
  assert.equal((await r.orbCall('people.colors')).people.length, 3, 'the workspaces listed count, whatever space shows now');
  const none = rig(t, { ctx: { mail: undefined } });
  assert.deepEqual(await none.orbCall('people.colors'), { people: [{ id: 'pat', name: 'Pat', color: '#9fb4ac' }] });
  assert.deepEqual(await r.viewerCall('people.colors', {}, fakeWin()), { error: 'The people.colors door is not open to this window.' });
});

test('peer.open opens the teammate\'s orb card beside its orb, and brings it up again; a teammate\'s orb that is gone says so', async t => {
  const r = rig(t);
  r.handle.tick();
  const small = r.windows[0];
  assert.deepEqual(await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, small), { ok: true });
  const card = r.windows[1];
  assert.equal(card.spec.path, '/p/viewer?as=card');
  assert.equal(card.spec.show, true);
  assert.equal(card.opts.x, small.opts.x - part.CARD.width - part.GAP, 'the card goes where there is room, here to its left');
  assert.equal((await r.viewerCall('peer.state', {}, card)).as, 'card');
  assert.deepEqual(await r.ctx.doors.run('peer.open', { person: 'lee', orb: PEER_ORB }, { kind: 'orb', rec: r.rec }), { ok: true });
  assert.deepEqual([r.windows.length, card.focused], [2, 1]);
  assert.deepEqual(await r.viewerCall('peer.open', { person: 'lee', orb: 'leepc9f2e_mb2k1y0a_0000' }, small), { error: 'That orb is not on the map now.' });
  assert.deepEqual(await r.viewerCall('peer.open', { person: '../x', orb: PEER_ORB }, small), { error: 'That orb is not on the map now.' });
  r.peers.list = [];
  const gone = await r.viewerCall('peer.state', {}, card);
  assert.deepEqual(gone, { as: 'card', gone: true, say: 'Lee\'s orb is not on the map now.' });
});

test('Suggest sends the words through the mailbox to the orb\'s owner, and the card remembers what was sent', async t => {
  const r = rig(t);
  r.handle.tick();
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, r.windows[0]);
  const card = r.windows[1];
  const a = await r.viewerCall('peer.suggest', { text: 'Lead with the money collected this week.' }, card);
  assert.deepEqual(a, { ok: true, said: 'Lee sees it as From Pat and says yes or no. Nothing changes in the orb until then.' });
  assert.deepEqual(r.mails, [{ to: 'lee', orb: PEER_ORB, orbName: 'Romo: owner report', text: 'Lead with the money collected this week.', space: 'restomo' }]);
  assert.deepEqual((await r.viewerCall('peer.state', {}, card)).sent, [{ text: 'Lead with the money collected this week.', at: NOW }]);
  assert.deepEqual(await r.viewerCall('peer.suggest', { text: '   ' }, card), { ok: false, why: 'Write what should change first.' });
  assert.deepEqual(await r.viewerCall('peer.suggest', { text: 'x'.repeat(601) }, card), { ok: false, why: 'That is longer than 600 characters, so say it in fewer words.' });
  assert.deepEqual(await r.viewerCall('peer.suggest', { text: 'Hi.' }, r.windows[0]), { error: 'Suggest and Start mine are on the orb\'s card.' });
  assert.equal(r.mails.length, 1);
});

test('a suggestion the mailbox refuses says why', async t => {
  const r = rig(t, { sendAnswer: { ok: false, why: 'This computer is not connected to the workspace yet.' } });
  r.handle.tick();
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, r.windows[0]);
  assert.deepEqual(await r.viewerCall('peer.suggest', { text: 'Please add a test.' }, r.windows[1]), { ok: false, why: 'This computer is not connected to the workspace yet.' });
  assert.deepEqual((await r.viewerCall('peer.state', {}, r.windows[1])).sent, []);
});

test('Start mine opens an orb on this computer and account with a first prompt from the name, what was done and what it touches', async t => {
  const r = rig(t);
  r.handle.tick();
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, r.windows[0]);
  const a = await r.viewerCall('peer.startMine', {}, r.windows[1]);
  assert.deepEqual(a, { ok: true, model: 'Opus', said: 'Your own orb is opening with its first words typed in. Press Enter in its Terminal to send them.' });
  const first = suggest.startFrom(mailbox.cleanOrb(teammate().orbs[0]), 'Lee');
  assert.deepEqual(r.opened, [{ id: 'opus', opt: { pending: first } }]);
  assert.equal(r.made[0].view, 'terminal', 'the words wait in Claude Code\'s own prompt, so the new orb shows its Terminal from the start');
  assert.match(first, /Lee's orb "Romo: owner report"/);
  assert.match(first, /It works in restomo\./);
  assert.match(first, /Pulled last week's jobs and payments\./);
  assert.deepEqual(r.mails, [{ kind: 'started-from', to: 'lee', orb: PEER_ORB, orbName: 'Romo: owner report', space: 'restomo' }], 'the owner is told');
});

test('Start mine takes a model this computer has, and refuses an orb with nothing public to start from', async t => {
  const r = rig(t, { peers: [teammate({ model: { id: 'made-up', name: 'Made Up' } })] });
  r.handle.tick();
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, r.windows[0]);
  assert.equal((await r.viewerCall('peer.startMine', {}, r.windows[1])).model, 'Fable', 'the first Claude model when the teammate\'s is not here');
  assert.equal(r.opened[0].id, 'fable');
  r.peers.list = [];
  assert.deepEqual(await r.viewerCall('peer.startMine', {}, r.windows[1]), { ok: false, why: 'That orb is not on the map now.' });
});

test('viewer.fit sizes a viewer\'s window to what it shows, within limits', async t => {
  const r = rig(t);
  r.handle.tick();
  const w = r.windows[0];
  assert.deepEqual(await r.viewerCall('viewer.fit', { height: 333.4 }, w), { ok: true, height: 333 });
  assert.equal(w.bounds.height, 333);
  assert.equal((await r.viewerCall('viewer.fit', { height: 99999 }, w)).height, part.FIT.most);
  assert.equal((await r.viewerCall('viewer.fit', { height: 1 }, w)).height, part.FIT.least);
  assert.deepEqual(await r.viewerCall('viewer.fit', { height: 'tall' }, w), { error: 'Say how tall the window should be.' });
  assert.deepEqual(await r.viewerCall('viewer.fit', { height: 300 }, fakeWin()), { error: 'This window is not a viewer.' });
});

test('viewer.fit keeps a card inside the work area, moving it up when it grows past the bottom', async t => {
  const area = { x: 0, y: 0, width: 1280, height: 672 };                   // 1920 by 1080 at 150 percent
  const r = rig(t, { deps: { workArea: () => area } });
  r.handle.tick();
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, r.windows[0]);
  const card = r.windows[1];
  card.setBounds({ y: 240 });
  assert.deepEqual(await r.viewerCall('viewer.fit', { height: 466 }, card), { ok: true, height: 466 });
  assert.deepEqual([card.bounds.y, card.bounds.height], [206, 466], 'its foot stays on the screen');
  assert.deepEqual(await r.viewerCall('viewer.fit', { height: 700 }, card), { ok: true, height: 672 });
  assert.deepEqual([card.bounds.y, card.bounds.height], [0, 672], 'never taller than the work area');
  card.setBounds({ y: 100 });
  assert.deepEqual(await r.viewerCall('viewer.fit', { height: 300 }, card), { ok: true, height: 300 });
  assert.equal(card.bounds.y, 100, 'a card that fits stays where it is');
});

test('nothing the doors see is logged: no console line, no problem, no notice', async t => {
  const r = rig(t);
  const said = [];
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, k, (...args) => said.push(args));
  writeStatus(r, [sat(), sat({ id: 'toolu_fg1', bg: false, taskId: '' })]);
  shellRecord(r, 'toolu_bg1', { out: path.join(r.root, 'missing.output') });
  const win = await viewerFor(r, 'toolu_bg1');
  for (const [name, payload] of [['sat.view', {}], ['sat.terminal', {}], ['sat.terminal', { from: -4 }], ['sat.stop', {}], ['sat.stopOrb', {}], ['sat.stop', { id: 'x' }]]) {
    await r.viewerCall(name, payload, win);
  }
  r.handle.tick();
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, r.windows.at(-1));
  await r.viewerCall('peer.suggest', { text: 'Use the short job names.' }, r.windows.at(-1));
  await r.viewerCall('peer.state', {}, r.windows.at(-1));
  assert.deepEqual(said, []);
  assert.deepEqual(r.ctx.problems, []);
  assert.deepEqual(r.ctx.notices, []);
});
