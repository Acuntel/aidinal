'use strict';
// The viewer window (parts/36-viewer.js and web/viewer.js), on a fake ctx with an orb's own files on disk: a satellite
// opens its viewer from its drop, with Plain fields and a read-only Terminal (a background shell's output file or an
// agent's transcript, tailed from an offset; a foreground shell's output once it ends), and a Stop that goes through the
// orb's own Claude Code or says why not; stopping the whole orb asks first and ends Claude Code's whole process tree. A
// teammate's orb shows only its public view, with Suggest and Start mine, and Only mine opens no teammate windows.
// web/viewer.js draws all of it, and the orb's account menu and usage lines, from data alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { fakeCtx } = require('../test-support/fake-ctx');
const { createDoors } = require('../lib/doors');
const configLib = require('../lib/config.js');
const mailbox = require('../lib/mailbox.js');
const suggest = require('../lib/suggest.js');
const VIEW = require('../web/viewer.js');
const part = require('../parts/36-viewer.js');

const ORB_ID = 'patpc0a1b_mb2k1x9z_4c1a';
const PEER_ORB = 'leepc9f2e_mb2k1y0a_7d3e';
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const NOW = 1800000000000;
const MIN = 60000;
const SECRET_CMD = 'npm run build -- --token-file C:/made/up/key.txt';

// ---------- a fake app around the part ----------

function fakeWin(opts = {}) {
  const on = new Map();
  const add = (name, fn) => on.set(name, [...(on.get(name) || []), fn]);
  const w = {
    opts, closed: false, shown: 0, inactive: 0, focused: 0, ignore: [],
    bounds: { x: opts.x || 0, y: opts.y || 0, width: opts.width || 230, height: opts.height || 204 },
    on(name, fn) { add(name, fn); return w; },
    once(name, fn) { add(name, fn); return w; },
    emit(name, ...args) { for (const fn of on.get(name) || []) fn(...args); },
    isDestroyed: () => w.closed,
    close() { if (!w.closed) { w.closed = true; w.emit('closed'); } },
    getBounds: () => ({ ...w.bounds }),
    setBounds(b) { w.bounds = { ...w.bounds, ...b }; },
    setIgnoreMouseEvents(on, o) { w.ignore.push([on, o]); },
    show() { w.shown += 1; }, showInactive() { w.inactive += 1; }, focus() { w.focused += 1; },
    isMinimized: () => false, restore() {},
    webContents: { isDestroyed: () => false },
  };
  return w;
}

function teammate(orbOver = {}, over = {}) {
  return {
    person: 'lee', name: 'Lee', color: '#e3a6ff', computer: 'leepc9f2e', online: true, working: true, beat: NOW, main: { doing: '' }, pooled: [],
    orbs: [{
      v: 2, id: PEER_ORB, name: 'Romo: owner report', owner: 'lee', computer: 'leepc9f2e', model: { id: 'opus', name: 'Opus' }, workspace: 'restomo',
      state: 'working', waiting: null, mainFailed: '', step: { n: 3, of: 5 }, doing: 'Writing the Monday summary', done: ['Pulled last week\'s jobs and payments.'],
      question: '', options: [], failed: '', touching: { project: 'restomo', areas: ['apps/web'], files: ['apps/web/report.ts'] }, tokens: 1200, minutes: 14,
      driving: false, sats: { agents: { running: 1, done: 0 }, shells: { running: 0, done: 2 } }, at: NOW, satellites: [], more: { agents: 0, shells: 0 }, ...orbOver,
    }],
    ...over,
  };
}

function rig(t, over = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-viewer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'orbs', ORB_ID);
  fs.mkdirSync(path.join(dir, 'shells'), { recursive: true });
  const windows = [], typed = [], opened = [], made = [], stops = [], restarts = [], mails = [];
  const rec = { key: 'fable#1', id: 'fable', orbId: ORB_ID, dir, win: fakeWin({ x: 600, y: 300, width: 230, height: 204 }), name: '', mode: 'small',
    term: { pid: 0, writes: [], write(d) { this.writes.push(d); } } };
  const peers = { list: over.peers || [teammate()] };
  const config = { ...configLib.DEFAULTS, person: { id: 'pat', name: 'Pat' }, space: 'restomo',
    workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }], ...over.config };
  const ctx = fakeCtx({
    cfg: require('../models.json'), dataDir: root, config, orbs: new Map([[rec.key, rec]]),
    doors: createDoors({ kindOf: s => s.kind, callerOf: s => ({ win: s.win, rec: s.rec }) }),
    openWindow: spec => { const w = fakeWin(spec.opts); w.spec = spec; windows.push(w); return w; },
    typeWhenReady: (r, words, opts) => { typed.push({ key: r.key, words, opts }); return 'queued'; },
    stopTerm: r => { stops.push(r.key); r.term = null; return true; },
    restartTerm: r => { restarts.push(r.key); return true; },
    openOrb: (id, opt) => { opened.push({ id, opt }); const orb = { key: `${id}#2` }; made.push(orb); return orb; },
    mail: { peers: space => (space === 'restomo' ? peers.list : []), send: async m => { mails.push(m); return over.sendAnswer || { ok: true, id: 'pat-0001' }; } },
    ...over.ctx,
  });
  const deps = { workArea: () => AREA, env: { CLAUDE_CODE_TMPDIR: path.join(root, 'tmp') }, setInterval: () => 0, clearInterval: () => {}, now: () => NOW, ...over.deps };
  const handle = part.start(ctx, over.realKill ? deps : { ...deps, killTree: over.killTree || (async () => ({ ok: true })) });
  t.after(() => handle.stop());
  return {
    ctx, rec, dir, root, windows, typed, opened, made, stops, restarts, mails, peers, handle,
    orbCall: (name, payload) => ctx.doors.run(name, payload, { kind: 'orb', rec, win: rec.win }),
    viewerCall: (name, payload, win) => ctx.doors.run(name, payload, { kind: 'viewer', win }),
  };
}

function sat(over = {}) {
  return { id: 'toolu_bg1', kind: 'shell', parent: '', monitor: false, state: 'running', bg: true, say: 'Run the build in the background', type: '', model: '',
    step: '', done: [], touching: { files: ['apps/web/build.ts'] }, startedAt: NOW - 3 * MIN, endedAt: 0, taskId: 'bsmoke1', atp: '', inferred: false, ...over };
}

// The orb's status.json as the status part saves it; over changes its top fields (waiting, question, options).
function writeStatus(r, satellites, local = {}, over = {}) {
  const status = {
    v: 2, id: ORB_ID, name: 'Estimates: room quantities', owner: 'pat', computer: 'patpc0a1b', model: { id: 'fable', name: 'Fable' }, workspace: 'personal',
    state: 'working', waiting: null, mainFailed: '', step: null, doing: 'Wiring quantities', done: [], question: '', options: [], failed: '',
    touching: { project: '', areas: [], files: [] }, tokens: 0, minutes: 6, driving: false, sats: { agents: { running: 0, done: 0 }, shells: { running: 1, done: 0 } },
    ...over, satellites, at: NOW, local: { session: 'sess-1', tp: path.join(r.root, 'projects', 'key', 'sess-1.jsonl'), ...local },
  };
  fs.writeFileSync(path.join(r.dir, 'status.json'), JSON.stringify(status));
}

function shellRecord(r, id, fields) {
  fs.writeFileSync(path.join(r.dir, 'shells', `${id}.json`), JSON.stringify({ v: 1, cmd: SECRET_CMD, desc: 'Run the build in the background', shell: 'Bash', bg: true, out: '', agent: '', startedAt: NOW - 3 * MIN, ...fields }));
}

// Opens the viewer of one satellite and gives its window.
async function viewerFor(r, id) {
  const before = r.windows.length;
  assert.deepEqual(await r.orbCall('sat.open', { id }), { ok: true });
  assert.equal(r.windows.length, before + 1);
  return r.windows.at(-1);
}

const record = (role, content) => JSON.stringify({ type: role, message: { role, content } }) + '\n';

// ---------- the doors and the page ----------

test('the part opens sat.open to orbs, the viewer doors to viewers, peer.open to the main orb too, and serves the viewer page', t => {
  const r = rig(t);
  for (const name of ['sat.open', 'sat.view', 'sat.terminal', 'sat.stop', 'sat.stopOrb', 'sat.resume', 'peer.open', 'peer.state', 'peer.suggest', 'peer.startMine', 'viewer.fit',
    'viewer.through']) {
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
  assert.equal((await r.viewerCall('sat.stop', {}, await viewerFor(r, 'toolu_fg1'))).how, 'waiting', 'Esc would answer the menu too');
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

test('Stop types nothing while words wait unsent in the orb\'s prompt, since its Enter would send them too', async t => {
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
  assert.equal((await r.viewerCall('sat.stop', {}, await viewerFor(r, 'toolu_fg1'))).how, 'interrupt', 'Esc sends nothing, so words waiting do not hold it back');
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
  r.ctx.bus.emit('term-exit', r.rec, 0);
  assert.equal(await stopHow(), 'ask-orb', 'a Claude Code that ended took its prompt with it');
  assert.equal(r.typed.length, 4);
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
  assert.deepEqual(a, { ok: true, stopped: true, said: 'The orb stopped, but Aidinal could not end every process it started, so some may still be running.', offer: [{ kind: 'resume' }] });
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

// ---------- web/viewer.js ----------

const SAT_VIEW = {
  as: 'sat', id: 'toolu_bg1', kind: 'shell', kindWord: 'shell', state: 'running', running: true, label: 'A shell is running. Run the build.', heading: 'Run the build <now>.',
  minutes: 3, model: '', step: null, done: ['Compiled the pages.'], touching: ['apps/web/build.ts'], orb: { name: 'Estimates: room quantities', model: 'Fable' },
  color: '#E2620E', glow: 'working', stop: { how: 'interrupt', say: 'Stopping this shell also stops the orb\'s current turn.', offer: [] }, terminal: 'after',
};

test('render draws a helper\'s viewer: both views, its Plain words escaped, how long it ran, what it touches and Stop', () => {
  const html = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain' });
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>Plain</);
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>Terminal</);
  assert.match(html, /Run the build &lt;now&gt;\./);
  assert.doesNotMatch(html, /<now>/);
  assert.match(html, /Compiled the pages\./);
  assert.match(html, /Shell · running · 3 minutes/);
  assert.match(html, /apps\/web\/build\.ts/);
  assert.match(html, /data-act="stop"/);
  assert.match(html, /Stopping this shell also stops the orb&#39;s current turn\./);
  assert.match(html, /Estimates: room quantities/);
  const term = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'terminal' });
  assert.match(term, /aria-selected="true"[^>]*>Terminal</);
  assert.match(term, /Read only/);
});

test('render shows what Stop answered: a question for the whole orb, offers, and Resume', () => {
  const ask = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', stop: { ask: 'Stop the whole orb?', offer: [] } });
  assert.match(ask, /Stop the whole orb\?/);
  assert.match(ask, /data-act="stop-orb-yes"/);
  const offers = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', stop: { why: 'This shell is part of a workflow.', offer: [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: ORB_ID }] } });
  assert.match(offers, /data-act="stop-other" data-id="wf1"[^>]*>Stop its workflow</);
  assert.match(offers, /data-act="stop-orb"[^>]*>Stop the whole orb</);
  const resume = VIEW.render({ as: 'sat', sat: SAT_VIEW, tab: 'plain', stop: { said: 'The orb stopped.', offer: [{ kind: 'resume' }] } });
  assert.match(resume, /data-act="resume"[^>]*>Resume</);
  assert.equal(VIEW.render({ as: 'sat', sat: { error: 'That helper is no longer on the map.' } }).includes('That helper is no longer on the map.'), true);
});

const PEER = { as: 'card', person: { id: 'lee', name: 'Lee', color: '#e3a6ff', online: true }, color: '#7C3AED',
  orb: { name: 'Romo: owner report', model: { id: 'opus', name: 'Opus' }, state: 'working', minutes: 14 },
  view: { heading: 'Writing the Monday summary', step: { n: 3, of: 5, label: 'Step 3 of 5' }, done: ['Pulled last week\'s jobs.'], say: '', tone: 'working' }, sent: [] };

test('render draws a teammate\'s orb card in Plain only, with its owner\'s dot, Suggest and Start mine', () => {
  const html = VIEW.render(PEER);
  assert.match(html, /class="dot" style="background:#e3a6ff"/);
  assert.match(html, /View only/);
  assert.match(html, /Romo: owner report/);
  assert.match(html, /Opus · working · 14 min/);
  assert.match(html, /Step 3 of 5\. Writing the Monday summary\./);
  assert.match(html, /data-act="suggest"[^>]*>Suggest a change</);
  assert.match(html, /data-act="start-mine"[^>]*>Start my own from this</);
  assert.match(html, /You can look and suggest\. Only Lee types into this orb\./);
  assert.doesNotMatch(html, /Terminal/);
  const small = VIEW.render({ ...PEER, as: 'peer' });
  assert.match(small, /class="dot" style="background:#e3a6ff"/);
  assert.match(small, /<small class="working">.*Lee · Opus · working/);
  assert.doesNotMatch(small, /Suggest a change/);
  assert.match(VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, state: 'question' } }), /<small class="needs">.*Lee · Opus · needs Lee/, 'its state lights its line, as on your own orbs');
  assert.match(VIEW.render({ ...PEER, as: 'peer', orb: { ...PEER.orb, state: 'done' } }), /<small>.*Lee · Opus · done/);
  assert.match(VIEW.render({ as: 'card', gone: true, say: 'Lee\'s orb is not on the map now.' }), /Lee&#39;s orb is not on the map now\./);
  assert.match(VIEW.render({ ...PEER, person: { ...PEER.person, color: 'red;background:url(x)' } }), /class="dot" style="background:#9fb4ac"/, 'only a #rrggbb colour reaches a style');
});

test('render draws the Suggest box with what was sent earlier', () => {
  const html = VIEW.render({ ...PEER, suggest: { open: true, text: 'Lead <b>', said: '', why: '' }, sent: [{ text: 'Use the short job names.', at: NOW }] });
  assert.match(html, /Suggest to Lee/);
  assert.match(html, /What should change/);
  assert.match(html, /<textarea[^>]*>Lead &lt;b&gt;<\/textarea>/);
  assert.match(html, /data-act="send"[^>]*>Send to Lee</);
  assert.match(html, /Lee sees it as From you and says yes or no\. Nothing changes in the orb until then\./);
  assert.match(html, /Sent from here/);
  assert.match(html, /Use the short job names\./);
  assert.match(VIEW.render({ ...PEER, suggest: { open: true, text: '', why: 'Write what should change first.' } }), /class="said needs">Write what should change first\./);
});

test('the Suggest box shows the orb as a small drop of its glass, never a dot, says the person\'s own name, and gives the talk hint', () => {
  const html = VIEW.render({ ...PEER, me: { id: 'pat', name: 'Pat' }, hint: 'Hold Right Alt to talk', suggest: { open: true, text: '' } });
  assert.match(html, /<p class="orbline"><canvas class="mini" id="miniGlass" aria-hidden="true"><\/canvas><b>Romo: owner report<\/b>/);
  assert.doesNotMatch(html, /class="dot"/, 'a dot is a person, and this line names an orb');
  assert.match(html, /Lee sees it as From Pat and says yes or no\. Nothing changes in the orb until then\./);
  assert.match(html, /<span class="hint">Hold Right Alt to talk<\/span>/);
});

const ACCOUNTS = { current: 'pat-1', items: [
  { id: 'pat-1', label: 'Pat Max 1', owner: 'pat', group: 'yours', tag: 'Yours, pooled', on: true, signedIn: true, say: '' },
  { id: 'pat-2', label: 'Pat Max 2', owner: 'pat', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: '' },
  { id: 'lee-3', label: 'Lee Max 3', owner: 'lee', group: 'pooled', tag: 'Pooled, from Lee', on: false, signedIn: false, say: 'Lee signs in to this account once on this computer, and then it works here.' },
] };
const PEOPLE = [{ id: 'pat', name: 'Pat', color: '#8ccbff' }, { id: 'lee', name: 'Lee', color: '#e3a6ff' }];
const USAGE = { at: NOW, week: { used: 0.38, resets: NOW + 86400000 }, account: { id: 'pat-1', label: 'Pat Max 1', tag: 'Yours, pooled' },
  windows: [{ key: 'seven_day', label: 'Weekly limit', used: 0.38, resetsAt: 0, say: 'Weekly limit: 38 percent used.', models: ['fable'] }],
  models: [{ model: 'fable', name: 'Fable', tokens: 0, costUsd: 0, limits: [], say: 'No separate limit is reported for it.' }], orb: { tokens: 48210, costUsd: 0, minutes: 6, model: 'fable', account: 'pat-1' } };

test('the account menu and its usage lines draw from the orb.accounts and orb.usage answers', () => {
  const html = VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE });
  assert.match(html, /<h4>Yours<\/h4>/);
  assert.match(html, /<h4>Pooled<\/h4>/);
  assert.match(html, /data-account="pat-1"[^>]*aria-checked="true"/);
  assert.match(html, /data-account="pat-2"[^>]*aria-checked="false"/);
  assert.match(html, /data-account="lee-3"[^>]*disabled/);
  assert.match(html, /Yours, pooled/);
  assert.match(html, /Pooled, from Lee/);
  assert.match(html, /This orb is on it\./);
  assert.match(html, /Lee signs in to this account once on this computer, and then it works here\./);
  assert.match(html, /62% left/);
  assert.match(html, /Weekly limit: 38 percent used\./);
  assert.match(html, /Fable: No separate limit is reported for it\./);
  assert.match(html, /This orb has used 48,210 tokens\./);
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: USAGE }), /Pat Max 1[\s\S]*Yours, pooled[\s\S]*62% left/);
});

const FIVE_WINDOWS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet', 'seven_day_oauth_apps'].map((key, i) => ({ key, label: key, used: i / 10, resetsAt: 0,
  say: `Limit ${key}: ${i * 10} percent used.`, models: [] }));

test('the menu\'s foot is one line, what this orb used, with every limit, each on its own line, behind Limits', () => {
  const usage = { ...USAGE, windows: FIVE_WINDOWS };
  const shut = VIEW.accountMenu({ accounts: ACCOUNTS, usage });
  assert.match(shut, /<div class="usehead"><p class="usesum num">This orb has used 48,210 tokens\.<\/p><button type="button" class="usemore" data-act="limits" aria-expanded="false" aria-controls="uselines">Limits<\/button><\/div>/,
    'a measurement, so it is set in Consolas (the num class)');
  const lines = [...FIVE_WINDOWS.map(w => w.say), 'Fable: No separate limit is reported for it.'];
  assert.ok(shut.includes(`<ul class="uselines" id="uselines" hidden>${lines.map(l => `<li>${l}</li>`).join('')}</ul>`), 'the limits wait behind the button, each window its own line');
  const open = VIEW.accountMenu({ accounts: ACCOUNTS, usage, limits: true });
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /<ul class="uselines" id="uselines"><li>/);
  const noTokens = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...usage, orb: null } });
  assert.match(noTokens, /<p class="usesum num">Limit five_hour: 0 percent used\.<\/p>/, 'without this orb\'s count the first limit stands in');
  const one = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...usage, windows: [], models: [] } });
  assert.match(one, /<p class="usesum num">This orb has used 48,210 tokens\.<\/p><\/div>/);
  assert.doesNotMatch(one, /Limits|uselines/, 'nothing to open, no button');
});

test('the account menu and usage lines hide when P13\'s doors are absent', () => {
  const absent = { error: 'Aidinal has no door called orb.accounts.' };
  assert.equal(VIEW.accountMenu({ accounts: absent, usage: USAGE }), '');
  assert.equal(VIEW.accountPill({ accounts: absent, usage: USAGE }), '');
  assert.equal(VIEW.accountMenu({ accounts: { current: '', items: [] }, usage: null }), '');
  const noUsage = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { error: 'Aidinal has no door called orb.usage.' } });
  assert.match(noUsage, /Pat Max 1/);
  assert.doesNotMatch(noUsage, /percent used|left|tokens/);
  assert.equal(VIEW.usageLines(null), '');
  assert.equal(VIEW.usageLines({ at: 0, week: null }), '');
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: null }), /Pat Max 1/);
  assert.doesNotMatch(VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE, said: 'Switching restarts the orb.' }), /Switching restarts|class="said"/,
    'what a switch said goes in the orb\'s own line, so the menu never gives up the accounts\' room for it');
});

// When a moment falls, in the words the menu uses: Fri 6 AM, or Fri 6:30 AM.
function resetWords(at) {
  const d = new Date(at), h = d.getHours(), m = d.getMinutes();
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

test('the account the orb is on says when its week starts again', () => {
  const html = VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE });
  assert.match(html, new RegExp(`This orb is on it\\. Resets ${resetWords(USAGE.week.resets)}\\.`));
  const at = new Date(2027, 0, 8, 6, 30).getTime();
  assert.match(VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...USAGE, week: { used: 0.5, resets: at } } }), /This orb is on it\. Resets Fri 6:30 AM\./);
  const unknown = VIEW.accountMenu({ accounts: ACCOUNTS, usage: { ...USAGE, week: { used: 0.5, resets: 0 } } });
  assert.match(unknown, /This orb is on it\.<\/span>/, 'no reset time when the usage gives none');
  assert.doesNotMatch(VIEW.accountMenu({ accounts: { ...ACCOUNTS, current: 'pat-2' }, usage: USAGE }), /Resets/, 'only the account the usage is for');
});

test('each account\'s dot is its owner, in that person\'s colour: on the pill, and on a teammate\'s pooled account in the menu', () => {
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: USAGE, people: PEOPLE }), /^<span class="dot" style="background:#8ccbff" aria-hidden="true"><\/span><span class="aname">Pat Max 1/);
  assert.match(VIEW.accountPill({ accounts: ACCOUNTS, usage: USAGE }), /class="dot" style="background:#9fb4ac"/, 'an owner with no colour known has the neutral dot');
  const menu = VIEW.accountMenu({ accounts: ACCOUNTS, usage: USAGE, people: PEOPLE });
  assert.match(menu, /data-account="lee-3"[^>]*>.*?<span class="chip"><span class="dot" style="background:#e3a6ff" aria-hidden="true"><\/span>Pooled, from Lee<\/span>/);
  assert.match(menu, /data-account="pat-2"[^>]*>.*?<span class="chip">Yours<\/span>/, 'your own accounts carry no dot in the menu');
});

test('the Live panel draws the orb\'s name, Live on screen with its model, what it is doing and Stop', () => {
  const html = VIEW.livePanel({ name: 'Calendar: sync <button>', model: 'Opus', doing: 'Clicking Save on the settings page.' });
  assert.match(html, /Calendar: sync &lt;button&gt;/);
  assert.match(html, /Live on screen · Opus/);
  assert.match(html, /Clicking Save on the settings page\./);
  assert.match(html, /data-act="live-stop"[^>]*>Stop</);
  assert.match(VIEW.livePanel({}), /It is working on the screen\./);
});

// ---------- the pages' own helpers in web/viewer.js ----------

test('the Suggest box says it is sending, and takes no second send or new words until the answer comes', () => {
  const sending = VIEW.render({ ...PEER, suggest: { open: true, text: 'Lead with the money.', sending: true } });
  assert.match(sending, /<textarea class="words" id="words" rows="3" readonly>Lead with the money\.<\/textarea>/);
  assert.match(sending, /<button type="button" data-act="send" class="primary" disabled>Sending…<\/button>/);
  assert.doesNotMatch(VIEW.render({ ...PEER, suggest: { open: true, text: 'x' } }), /disabled|readonly/);
});

test('the read-only Terminal reads again at once after a capped read, on its beat while it runs, and later each time after a failure', () => {
  assert.equal(VIEW.termNext({ more: true, live: true }), 50);
  assert.equal(VIEW.termNext({ live: true }), 1000);
  assert.equal(VIEW.termNext({ running: true }), 1000);
  assert.equal(VIEW.termNext({ quiet: 3 }), 1000, 'a few reads after it ends, since its output can land just after');
  assert.equal(VIEW.termNext({ quiet: 4 }), -1);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 9].map(fails => VIEW.termNext({ failed: true, running: true, fails })), [1000, 2000, 4000, 8000, 16000, 16000, 16000]);
  assert.deepEqual([1, 3, 4].map(fails => VIEW.termNext({ failed: true, live: true, fails })), [1000, 4000, -1], 'one that was live is tried a few times');
  assert.equal(VIEW.termNext({ failed: true, fails: 1 }), -1, 'nothing running and nothing live: no more reads');
  assert.equal(VIEW.termNext(null), 1000);
});

test('the keyboard goes back to the same control after the face is drawn again', () => {
  assert.equal(VIEW.focusSelector({ id: 'words', act: '' }), '[id="words"]');
  assert.equal(VIEW.focusSelector({ id: '', act: 'stop-other', dataId: 'wf1' }), '[data-act="stop-other"][data-id="wf1"]');
  assert.equal(VIEW.focusSelector({ act: 'suggest' }), '[data-act="suggest"]');
  assert.equal(VIEW.focusSelector({ id: 'a"]b' }), '', 'a name no selector can hold safely is not used');
  assert.equal(VIEW.focusSelector({}), '');
  assert.equal(VIEW.focusSelector(null), '');
});

test('the account menu\'s keys move between the accounts that can be picked, round and round', () => {
  assert.equal(VIEW.menuMove('ArrowDown', 3, -1), 0);
  assert.equal(VIEW.menuMove('ArrowUp', 3, -1), 2);
  assert.equal(VIEW.menuMove('ArrowDown', 3, 2), 0);
  assert.equal(VIEW.menuMove('ArrowUp', 3, 0), 2);
  assert.equal(VIEW.menuMove('ArrowDown', 3, 1), 2);
  assert.equal(VIEW.menuMove('Enter', 3, 1), -1);
  assert.equal(VIEW.menuMove('ArrowDown', 0, -1), -1);
});

test('a switch of account says what happened in a sentence', () => {
  assert.equal(VIEW.switchSaid({ ok: true, did: 'resumed' }), 'The orb is starting again on that account, on the same chat.');
  assert.equal(VIEW.switchSaid({ ok: true, did: 'same' }), 'This orb is already on that account.');
  assert.equal(VIEW.switchSaid({ ok: true, did: 'made-up' }), '');
  assert.equal(VIEW.switchSaid({ ok: false, say: 'That account is not signed in here.' }), 'That account is not signed in here.');
  assert.equal(VIEW.switchSaid({ error: 'Aidinal has no door called orb.switchAccount.' }), 'Aidinal has no door called orb.switchAccount.');
  assert.equal(VIEW.switchSaid(null), 'The account could not be switched. Try again in a moment.');
  assert.equal(VIEW.switchSaid({ ok: false }), 'The account could not be switched. Try again in a moment.');
});

test('the orb\'s page tells what waits unsent in Claude Code\'s prompt from what its terminal sends', () => {
  const after = (inputs, status = null) => inputs.reduce((p, d) => VIEW.promptAfter(p, d, status), null);
  const pair = p => [p.unsent, p.sent];
  assert.deepEqual(pair(VIEW.promptAfter(null, '', null)), [false, false]);
  assert.deepEqual(pair(after(['A', 'l', 's', 'o'])), [true, false]);
  assert.deepEqual(pair(after(['ab', '\x7f', '\x7f'])), [false, false], 'typed and erased, it is empty again');
  assert.deepEqual(pair(after(['Also fix the login page', '\r'])), [false, true], 'Enter sends it');
  assert.deepEqual(pair(after(['first line\\', '\r'])), [true, false], 'a backslash before Enter makes a new line and sends nothing');
  assert.deepEqual(pair(after(['draft', '\x03'])), [false, true], 'Ctrl+C clears it');
  assert.deepEqual(pair(after(['line one\rline two'])), [true, true], 'text with an Enter inside sends what came before it');
  assert.deepEqual(pair(after(['\x1b\r'])), [true, false], 'Alt+Enter is a new line');
  assert.equal(after(['\x1b[200~pasted\x1b[201~']).unsent, true, 'a paste');
  assert.equal(after(['\x1b[200~pasted\x1b[201~', ...Array(7).fill('\x7f')]).unsent, true, 'a paste can stand as one mark, so erasing is not counted');
  for (const k of ['\x1b[A', '\x1bOB', '\x1bv', '\x19', '\x12', '\x07']) assert.equal(after([k]).unsent, true, `${JSON.stringify(k)} can put words in`);
  for (const k of ['\x1b', '\x1b[C', '\x1b[D', '\x1b[1;5C', '\x1b[H', '\x1b[F', '\x1b[I', '\x1b[O', '\x1b[Z', '\x1b[12;1R', '\x1b[?1;2c', '\x1b]11;rgb:0000/0000/0000\x1b\\',
    '\x1b[<64;10;5M', '\x0c', '\x0f', '\x02', '\x1b[15~']) {
    assert.equal(after([k]).unsent, false, `${JSON.stringify(k)} moves, switches a mode or answers a query, and leaves the prompt empty`);
  }
  for (const k of ['\x1b[3~', '\x15', '\x17', '\x0b', '\t', '\x1b\x7f']) assert.equal(after([k]).unsent, false, `${JSON.stringify(k)} takes nothing from an empty prompt`);
  assert.equal(after(['ab', '\x15', '\x7f', '\x7f']).unsent, true, 'after Ctrl+U the count is not known, so only sending or clearing empties it');
  const menu = { waiting: 'keys', options: [] }, picker = { waiting: 'question', options: ['Yes', 'No'] };
  assert.deepEqual(pair(after(['2', '\r'], menu)), [false, false], 'keys on a menu answer it and never reach the prompt');
  assert.deepEqual(pair(VIEW.promptAfter(after(['draft']), '\r', picker)), [true, false], 'Enter on a picker answers it, and the words wait on');
  assert.deepEqual(pair(after(['x', '\r'], { waiting: 'question', options: [] })), [false, true], 'a question asked in words is no menu');
  assert.deepEqual(pair(VIEW.promptAfter(after(['draft']), { clear: true }, null)), [false, true], 'the page cleared it (two quick slashes)');
  assert.deepEqual(pair(VIEW.promptAfter(after(['draft']), { clear: true }, menu)), [true, false]);
  assert.deepEqual(pair(VIEW.promptAfter({ n: -3, exact: 'yes' }, 7, 'busy')), [false, false], 'what it is given is checked');
  assert.ok(Object.isFrozen(after(['a'])));
});

test('the orb\'s page tells the viewer part only when whether words wait changes, or when they were sent or cleared', () => {
  const told = [], tell = x => told.push(x);
  let p = VIEW.promptTold(null, 'ab', null, tell);
  p = VIEW.promptTold(p, 'c', null, tell);
  assert.deepEqual(told, [{ unsent: true, sent: false }], 'one word for the first key, none for the next');
  p = VIEW.promptTold(p, '\r', null, tell);
  p = VIEW.promptTold(p, '\r', null, tell);
  assert.deepEqual(told.slice(1), [{ unsent: false, sent: true }, { unsent: false, sent: true }], 'Enter on an empty prompt still sends what this app typed there');
  p = VIEW.promptTold(p, null, null, tell);
  assert.equal(told.length, 3, 'a start with nothing waiting says nothing');
  p = VIEW.promptTold(VIEW.promptTold(p, 'x', null, tell), null, null, tell);
  assert.deepEqual(told.slice(3), [{ unsent: true, sent: false }, { unsent: false, sent: false }], 'an end takes the prompt with it');
  assert.equal(p.unsent, false);
  assert.doesNotThrow(() => VIEW.promptTold(null, 'y', null, null), 'no one to tell is no fault');
});

test('orb.html tells the viewer part when words are routed by voice into another orb', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8');
  assert.match(page, /await shell\.route\(to\.model\.id, to\.rest\);[^\n]*call\('sat\.prompt', \{ routed: to\.model\.id \}\)/,
    'main.js types routed words with no Enter, so the orb they went to holds them unsent');
});

test('the Live panel\'s words come as text, so the page can change them without drawing the panel again', () => {
  assert.deepEqual(VIEW.liveText({ name: 'Calendar: sync <b>', model: 'Opus', doing: 'clicking Save' }), { name: 'Calendar: sync <b>', doing: 'clicking Save.' });
  assert.deepEqual(VIEW.liveText({ model: 'Opus' }), { name: 'Opus', doing: 'It is working on the screen.' });
});

// A stand-in for an element: its text, what it was set to, and the keyboard.
function fakeEl(over = {}) {
  const el = { textContent: '', innerHTML: '', hidden: true, attrs: {}, focused: 0, sets: 0, ...over };
  el.setAttribute = (k, v) => { el.attrs[k] = v; };
  el.focus = () => { el.focused += 1; };
  return el;
}

test('the Live panel\'s words change in place, and only the ones that changed', () => {
  const name = fakeEl({ textContent: 'Calendar: sync button' }), doing = fakeEl({ textContent: 'Clicking Save.' });
  let writes = 0;
  for (const el of [name, doing]) Object.defineProperty(el, 'textContent', { get: () => el.text, set: v => { writes += 1; el.text = v; } });
  name.text = 'Calendar: sync button'; doing.text = 'Clicking Save.';
  const panel = { querySelector: sel => ({ '.lname': name, '.ldoing': doing }[sel] || null) };
  VIEW.liveWords(panel, { name: 'Calendar: sync button', model: 'Opus', doing: 'Typing the event name' });
  assert.deepEqual([name.text, doing.text, writes], ['Calendar: sync button', 'Typing the event name.', 1]);
  VIEW.liveWords({ querySelector: () => null }, { name: 'x' });
});

test('the account doors\' answers come cleaned: a refused door is nothing, and the person\'s own dot stands in for people.colors', async () => {
  const answers = { 'orb.accounts': ACCOUNTS, 'orb.usage': { error: 'Aidinal has no door called orb.usage.' }, 'people.colors': null };
  const asked = [];
  const got = await VIEW.accountAnswers(async name => { asked.push(name); return answers[name]; }, PEOPLE[0]);
  assert.deepEqual(asked.sort(), ['orb.accounts', 'orb.usage', 'people.colors']);
  assert.deepEqual(got, { accounts: ACCOUNTS, usage: null, people: [PEOPLE[0]] });
  assert.deepEqual((await VIEW.accountAnswers(async name => (name === 'people.colors' ? { people: PEOPLE } : null), null)).people, PEOPLE);
  assert.deepEqual((await VIEW.accountAnswers(async () => null, null)).people, []);
});

test('the account menu opens with the keyboard on the ticked account, and closes', () => {
  const ticked = fakeEl(), first = fakeEl();
  const wrap = fakeEl({ querySelector: sel => (sel === '[aria-checked="true"]' ? ticked : first) }), pill = fakeEl();
  assert.equal(VIEW.menuShow(wrap, pill, '<div class="acmenu"></div>'), true);
  assert.deepEqual([wrap.innerHTML, wrap.hidden, pill.attrs['aria-expanded'], ticked.focused, first.focused], ['<div class="acmenu"></div>', false, 'true', 1, 0]);
  assert.equal(VIEW.menuShow(wrap, pill, ''), false);
  assert.deepEqual([wrap.hidden, pill.attrs['aria-expanded'], wrap.innerHTML], [true, 'false', '<div class="acmenu"></div>'], 'closing leaves the last menu drawn, only hidden');
  const none = fakeEl({ querySelector: sel => (sel === '[aria-checked="true"]' ? null : first) });
  VIEW.menuShow(none, pill, '<div></div>');
  assert.equal(first.focused, 1, 'with none ticked, the first account');
});

test('the account menu\'s keys: Escape asks to close it, Up and Down move between the accounts that can be picked', () => {
  const items = [fakeEl(), fakeEl(), fakeEl()], wrap = { querySelectorAll: sel => (sel === '.acitem:not(:disabled)' ? items : []) };
  const key = k => { const e = { key: k, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } }; return e; };
  const esc = key('Escape');
  assert.equal(VIEW.menuKey(esc, wrap, items[0]), 'close');
  assert.equal(esc.stopped, 1, 'Escape stays with the menu, and never reaches the orb\'s own keys');
  const down = key('ArrowDown');
  assert.equal(VIEW.menuKey(down, wrap, items[2]), 'moved');
  assert.deepEqual([down.prevented, items[0].focused], [1, 1]);
  const other = key('a');
  assert.equal(VIEW.menuKey(other, wrap, items[0]), '');
  assert.equal(other.prevented, 0);
});

test('a small glass is drawn sized for its light: its water, then its state\'s light, on the canvas given', () => {
  const drawn = [];
  const water = { drawWater: (g, body, o) => { drawn.push(['water', o.extent, o.diameter]); return [[1, 0]]; }, drawGlow: (g, body, glow, o) => { drawn.push(['glow', glow, o.points]); } };
  const canvas = { style: {}, getContext: () => ({}) };
  assert.equal(VIEW.smallGlass(water, canvas, {}, { diameter: 50, gap: 3, blur: 6, width: 1.6, glow: 'working' }), true);
  assert.deepEqual(drawn, [['water', 1 + (3 + 2.2 * 6) / 25, 50], ['glow', 'working', [[1, 0]]]]);
  assert.equal(canvas.style.width, `${(50 * (1 + (3 + 2.2 * 6) / 25)).toFixed(1)}px`);
  assert.equal(VIEW.smallGlass(water, null, {}, { diameter: 50, gap: 3, blur: 6 }), false, 'no canvas, nothing drawn');
  VIEW.smallGlass(water, canvas, {}, { diameter: 18, gap: 1.5, blur: 3, width: 1, glow: '' });
  assert.equal(drawn.length, 3, 'no light for an orb at rest');
});

test('orb.html stays within the 800-line cap', () => {
  const lines = (fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8').match(/\n/g) || []).length;
  assert.ok(lines <= 800, `orb.html has ${lines} lines.`);
});
