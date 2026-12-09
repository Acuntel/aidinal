'use strict';
// The main orb in the shell (hub.js) under plain Node: Electron and spawn are stand-ins, so nothing is started, shown
// or spent. It pins formats.md "Main orb chat" part by part, the queue that waits for a turn, the streamed claude -p
// with its usage read at no extra cost, the account it runs on and the switch after a usage limit, the Needs you
// doors, the space and view, the brief, the commands, the models part (parts/75-models.js) and hubctl.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const childProcess = require('child_process');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { createDoors } = require('../lib/doors');
const needsLib = require('../lib/needs');
const { isFullSentence } = require('../lib/copy');

const ROOT = path.join(__dirname, '..');
const SESSION = '0b6f1c2e-3a4d-4e5f-8a9b-0c1d2e3f4a5b';
const SESSION2 = '1c7a2d3f-4b5e-4f60-9b0c-1d2e3f4a5b6c';
const WAIT = 3000;

// ---------- stand-ins ----------

class FakeChild extends EventEmitter {
  constructor(file, args, opts) {
    super();
    Object.assign(this, { file, args, opts, input: '', killed: false, closed: false });
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.stdin = { end: text => { this.input += String(text || ''); }, write: text => { this.input += String(text || ''); }, on() {} };
  }
  line(obj) { this.stdout.write(JSON.stringify(obj) + '\n'); }
  answer(text, more = {}) {
    this.line({ type: 'system', subtype: 'init', session_id: more.session || SESSION });
    if (more.windows) this.line({ type: 'rate_limit_event', rate_limit_info: { status: more.rejected ? 'rejected' : 'allowed', unifiedWindows: more.windows } });
    this.line({ type: 'result', is_error: more.error === true, result: text, session_id: more.session || SESSION });
  }
  finish(code = 0) { this.stdout.end(); this.stderr.end(); setImmediate(() => { this.closed = true; this.emit('exit', code); this.emit('close', code); }); }
  kill() { this.killed = true; this.finish(1); }
}

class FakeWindow extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
    this.ignore = [];
    this.sent = [];
    this.hidden = 0;
    this.webContents = { send: (...a) => this.sent.push(a), isDestroyed: () => false };
  }
  static fromWebContents() { return null; }
  setIgnoreMouseEvents(on, o) { this.ignore.push([on, o]); }
  loadURL(u) { this.url = u; return Promise.resolve(); }
  showInactive() { this.shownInactive = true; }
  show() { this.shown = true; }
  hide() { this.hidden += 1; }
  focus() {}
  isDestroyed() { return !!this.destroyed; }
  getBounds() { return { ...this.bounds }; }
  setBounds(b) { this.bounds = { ...b }; }
  removeMenu() {}
}
const opened = [];
const FAKE_ELECTRON = {
  BrowserWindow: FakeWindow, ipcMain: { on() {}, handle() {} },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 900 } }) },
  shell: { openExternal: u => { opened.push(['web', u]); return Promise.resolve(); }, openPath: f => { opened.push(['file', f]); return Promise.resolve(''); } },
};

// hub.js with Electron faked and spawn answered by the test: start(file, args, opts) gives a FakeChild, or throws.
function loadHub(start, electron = FAKE_ELECTRON) {
  const electronFile = require.resolve('electron');
  const hubFile = require.resolve('../hub.js');
  const saved = { electron: require.cache[electronFile], spawn: childProcess.spawn, execFile: childProcess.execFile };
  require.cache[electronFile] = { id: electronFile, filename: electronFile, loaded: true, exports: electron, children: [] };
  childProcess.spawn = (file, args, opts) => start(file, args, opts);
  childProcess.execFile = () => { throw new Error('The main orb runs no other program.'); };
  delete require.cache[hubFile];
  try {
    return require(hubFile);
  } finally {
    Object.assign(childProcess, { spawn: saved.spawn, execFile: saved.execFile });
    if (saved.electron) require.cache[electronFile] = saved.electron; else delete require.cache[electronFile];
    delete require.cache[hubFile];
  }
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p16-part-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const CONFIG = require('../lib/config').validate({ person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'desk1',
  workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }] }).config;

function orbRec(id, n, extra = {}) {
  const win = { isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, getBounds: () => ({ x: 0, y: 0, width: 230, height: 204 }), close() { win.closed = true; } };
  const names = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };
  return { key: `${id}#${n}`, id, orbId: `desk1-${id}-${n}`, boardName: extra.boardName || `${names[id] || id} ${n}`, name: '', win, term: { pid: 1, write(d) { win.written = (win.written || '') + d; } },
    stateSeen: extra.state || '', dir: '', ...extra };
}

const ACCOUNTS = [{ id: 'pat-main', label: 'Main', provider: 'claude', slot: '', owner: 'pat' }, { id: 'pat-2', label: 'Second', provider: 'claude', slot: 'account-2', owner: 'pat' }];

const OFFER = () => ({ action: 'offer', model: 'fable', account: { id: 'pat-2', label: 'Second' } });

/**
 * A shell context for the main orb, made of one temp folder, with recorders for what it calls. next answers
 * ctx.accounts.next; a door's caller is the window its stand-in sender names.
 */
function hubCtx(dir, { next = OFFER, ...over } = {}) {
  const rec = { notices: [], sent: [], emitted: [], typed: [], marks: [], configs: [], notes: [] };
  const listeners = {};
  const S = {
    ROOT, cfg: require('../models.json'), orbs: new Map(), SMOKE: false, dataDir: dir, workdir: dir, tools: { claude: path.join(dir, 'claude.exe'), node: process.execPath },
    config: CONFIG, setConfig: next => { const v = require('../lib/config').validate(next); if (v.problems.length) throw new Error(v.problems[0]); rec.configs.push(v.config); S.config = v.config; },
    board: { file: path.join(dir, 'board.json'), read: () => ({ orbs: {}, inbox: {}, notes: [] }) },
    notice: line => rec.notices.push(line), problems: [],
    gate: { ok: () => true, refusal: () => '', results: () => [], recheck: () => true },
    generated: { settings: path.join(dir, 'claude-settings.json'), rules: path.join(dir, 'style.md'), hubRules: path.join(dir, 'hub.md') },
    icon: () => null, url: p => `http://127.0.0.1:1${p}`, prefs: {},
    bus: { on: (e, fn) => { (listeners[e] = listeners[e] || []).push(fn); return () => {}; }, emit: (e, ...a) => { rec.emitted.push([e, ...a]); (listeners[e] || []).forEach(fn => fn(...a)); } },
    send: (target, name, payload) => rec.sent.push([target, name, payload]),
    doors: createDoors({ kindOf: sender => (sender ? sender.kind : null), callerOf: sender => ({ win: sender && sender.win }) }),
    context: { sources: [], addSource(fn) { this.sources.push(fn); } },
    needs: needsLib.createStore({ file: path.join(dir, 'needs.json') }),
    accounts: {
      list: () => ACCOUNTS.map(a => ({ ...a })),
      envFor: id => (id && id !== 'pat-main' ? { CLAUDE_CONFIG_DIR: path.join(dir, 'slots', id) } : {}),
      markOut: (id, model) => rec.marks.push([id, model]),
      next,
      menu: () => [],
    },
    mail: { note: async (n, space) => { rec.notes.push([n, space]); return space === 'personal' ? { ok: false, why: 'Connect first.' } : { ok: true, file: `people/pat/notes/${n.type}-${n.slug}.md` }; }, peers: () => [] },
    typeWhenReady: (r, words, o) => { rec.typed.push([r.key, words, o]); return 'typed'; },
    startTerm: () => '', openOrb: () => null, openMock: () => '',
    ...over,
  };
  return { S, rec };
}

// One main orb with its children, started in the temp folder and shown (as main.js does once the parts started),
// unless shown is false.
function startMain(t, over = {}, script = () => {}) {
  const dir = over.dir || tempDir(t);
  const children = [];
  const start = (file, args, opts) => { if (over.refuse) throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' }); const c = new FakeChild(file, args, opts); children.push(c); setImmediate(() => script(c, children.length)); return c; };
  const startHub = loadHub(start);
  const prev = process.env.AIDINAL_HUB_KEEP;
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  t.after(() => { if (prev === undefined) delete process.env.AIDINAL_HUB_KEEP; else process.env.AIDINAL_HUB_KEEP = prev; });
  const { S, rec } = hubCtx(dir, { ...(over.next ? { next: over.next } : {}), ...(over.ctx || {}) });
  const hub = startHub(S);
  if (over.shown !== false) hub.show();
  return { dir, S, rec, hub, children, startHub };
}

const until = async (cond, what) => {
  const end = Date.now() + WAIT;
  for (;;) { const v = cond(); if (v) return v; if (Date.now() > end) throw new Error(`Waited for ${what}.`); await new Promise(r => setTimeout(r, 5)); }
};
const settled = () => new Promise(r => setImmediate(r));
const chatEvents = rec => rec.emitted.filter(e => e[0] === 'hub.chat').map(e => e[1]);
const answering = text => c => { c.answer(text); c.finish(0); };
// A door as the main orb's own window calls it.
const hubDoor = (S, name, payload = null) => S.doors.run(name, payload, { kind: 'hub' });
const disk = dir => JSON.parse(fs.readFileSync(path.join(dir, 'hub.json'), 'utf8'));

// ---------- formats.md "Main orb chat" ----------

test('ctx.hub has the contract: state, say, chat, tell, addBrief, addCommand and window', t => {
  const { hub } = startMain(t, { shown: false });
  for (const name of ['state', 'say', 'chat', 'tell', 'addBrief', 'addCommand', 'window', 'show', 'account', 'doing']) assert.equal(typeof hub[name], 'function', name);
  assert.equal(hub.window(), null, 'no window until it is shown');
  const s = hub.state();
  assert.deepEqual([s.busy, s.space, s.view, s.queued], [false, 'personal', 'mine', 0]);
  assert.deepEqual(s.usage.windows, []);
});

test('say takes plain text of 1 to 4,000 characters, answers {ok, id, queued}, and never throws for bad text', async t => {
  const { hub, rec } = startMain(t, {}, answering('Hello, Pat.'));
  for (const bad of ['', '   ', undefined, null, 7, {}, 'x'.repeat(4001)]) {
    const r = hub.say(bad, { from: 'phone' });
    assert.equal(r.ok, false);
    assert.ok(isFullSentence(r.error), r.error);
  }
  assert.doesNotThrow(() => hub.say('Hi.', null));
  const r = hub.say('  What is left?  ', { from: 'person' });
  assert.deepEqual([r.ok, typeof r.id, r.queued], [true, 'number', true]);
  await until(() => !hub.state().busy && hub.chat().length >= 4, 'the answers');
  assert.deepEqual(hub.chat().map(m => [m.who, m.text]), [['person', 'Hi.'], ['main', 'Hello, Pat.'], ['person', 'What is left?'], ['main', 'Hello, Pat.']]);
  assert.ok(chatEvents(rec).some(e => e.id === r.id), 'the bus said hub.chat for it');
});

test('a message sent while the turn runs is queued, goes in order when the turn ends, and the bus says each step', async t => {
  let release = null;
  const { hub, rec, children } = startMain(t, {}, (c, n) => {
    if (n === 1) { release = () => { c.answer('First done.'); c.finish(0); }; return; }
    c.answer(`Answer ${n}.`); c.finish(0);
  });
  const first = hub.say('First job.', { from: 'person' });
  assert.equal(first.queued, false);
  await until(() => hub.state().busy && release, 'the first turn');
  const second = hub.say('Second job.', { from: 'phone' });
  const third = hub.say('Third job.', { from: 'person' });
  assert.deepEqual([second.queued, third.queued], [true, true]);
  assert.deepEqual(hub.chat().map(m => [m.text, m.queued]), [['First job.', false], ['Second job.', true], ['Third job.', true]]);
  assert.equal(hub.state().queued, 2);
  assert.equal(children.length, 1, 'nothing more starts while the turn runs');
  release();
  await until(() => children.length === 3 && !hub.state().busy && hub.chat().length === 6, 'the queued messages to go');
  assert.match(children[1].input, /Second job\.$/);
  assert.match(children[2].input, /Third job\.$/);
  assert.deepEqual(hub.chat().map(m => [m.who, m.text, m.queued]), [['person', 'First job.', false], ['main', 'First done.', false],
    ['phone', 'Second job.', false], ['main', 'Answer 2.', false], ['person', 'Third job.', false], ['main', 'Answer 3.', false]]);
  const ids = chatEvents(rec).map(e => e.id);
  assert.ok(ids.filter(id => id === second.id).length >= 3, 'the bus said it was added, that it left the queue and that it got its answer');
  assert.ok(ids.includes(first.id + 1), 'the answer itself was said');
  for (const e of chatEvents(rec)) assert.deepEqual(Object.keys(e), ['id']);
});

test('chat gives the last limit messages, 50 by default and at most 200, with exactly the fields the phone reads', async t => {
  const { hub, S } = startMain(t, {}, answering('Ok — done!'));
  for (let i = 0; i < 3; i++) hub.say(`Message ${i}.`, { from: 'person' });
  await until(() => hub.chat().length === 6 && !hub.state().busy, 'six messages');
  assert.equal(hub.chat(2).length, 2);
  assert.equal(hub.chat(2)[1].text, 'Ok, done.', 'the main orb\'s words follow the copy rules');
  for (const m of hub.chat()) {
    assert.deepEqual(Object.keys(m).sort(), ['at', 'id', 'queued', 'text', 'who']);
    assert.ok(['person', 'phone', 'main'].includes(m.who));
    assert.equal(typeof m.at, 'number');
  }
  // The text is what the main orb's own chat list shows.
  const page = await hubDoor(S, 'hub.state');
  assert.deepEqual(page.chat.map(m => m.text), hub.chat().map(m => m.text));
});

test('the queue survives a restart: what waited goes once the main orb is shown again', async t => {
  const dir = tempDir(t);
  const one = startMain(t, { dir }, () => {});
  one.hub.say('Started.', { from: 'person' });
  await until(() => one.hub.state().busy, 'the turn');
  one.hub.say('Waiting through a restart.', { from: 'phone' });
  const two = startMain(t, { dir, shown: false }, answering('Here now.'));
  assert.deepEqual(two.hub.chat().map(m => [m.text, m.queued]), [['Started.', false], ['Waiting through a restart.', true]]);
  const early = two.hub.say('Before the window.', { from: 'person' });
  assert.equal(early.queued, true, 'nothing goes before the main orb is shown, when the rules and hooks are written');
  assert.equal(two.children.length, 0);
  two.hub.show();
  await until(() => two.children.length === 2 && !two.hub.state().busy && two.hub.chat().length === 5, 'the waiting messages');
  assert.match(two.children[0].input, /Waiting through a restart\.$/);
  assert.match(two.children[1].input, /Before the window\.$/);
});

// ---------- one turn: claude -p, streamed, on the main orb's account ----------

test('a turn runs claude -p with stream-json and --verbose on the main orb\'s account, and reads the usage it reports', async t => {
  const windows = { seven_day: { utilization: 0.44, resetsAt: 1767000000 } };
  const { hub, children, S } = startMain(t, {}, c => { c.answer('Done.', { windows }); c.finish(0); });
  const busyWhenTold = [];
  S.send = (target, name) => { if (target === 'hub' && name === 'hub') busyWhenTold.push(hub.state().busy); };
  hub.say('Hello.', { from: 'person' });
  await until(() => children.length && children[0].closed && !hub.state().busy, 'the turn');
  await settled();
  assert.deepEqual([busyWhenTold[0], busyWhenTold[busyWhenTold.length - 1]], [true, false], 'the page hears the turn start and end');
  const c = children[0];
  assert.ok(c.args.includes('-p'));
  assert.equal(c.args[c.args.indexOf('--output-format') + 1], 'stream-json');
  assert.ok(c.args.includes('--verbose'));
  assert.equal(c.opts.env.AIDINAL_HUB, '1');
  assert.ok(c.opts.env.CLAUDE_CONFIG_DIR === undefined || !c.opts.env.CLAUDE_CONFIG_DIR.includes('slots'), 'Main runs with no slot');
  assert.match(c.input, /^<orbs>\n[^]*<\/orbs>\n\nHello\.$/);
  assert.deepEqual(hub.state().usage.windows.map(w => [w.key, w.used]), [['seven_day', 0.44]]);
  assert.equal(hub.state().usage.account, 'pat-main');
  assert.equal(hub.account(), '', 'no account named: Main');
});

test('across the app, no claude -p probe runs: a made-up day starts nothing, and only launch.js builds -p', t => {
  const started = [];
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const startHub = loadHub(file => { started.push(file); throw new Error('nothing starts'); });
  const dir = tempDir(t);
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  try {
    const hub = startHub(hubCtx(dir).S);
    hub.show();
    t.mock.timers.tick(24 * 60 * 60 * 1000);
  } finally { delete process.env.AIDINAL_HUB_KEEP; }
  assert.deepEqual(started, []);
  const sources = ['main.js', 'server.js', 'hub.js', 'hubctl.js', ...fs.readdirSync(path.join(ROOT, 'parts')).map(f => `parts/${f}`), ...fs.readdirSync(path.join(ROOT, 'lib')).map(f => `lib/${f}`)]
    .filter(f => f.endsWith('.js'));
  const withPrint = sources.filter(f => /['"]-p['"]|['"]--print['"]/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(withPrint, ['lib/launch.js']);
  for (const f of sources) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /['"]auth['"],\s*['"]status['"]|readWeek|readAccounts/, f);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'hub.js'), 'utf8'), /Get-CimInstance|execFile|setInterval/, 'the main orb reads no memory and polls nothing');
});

test('the start gate is checked again for each message, and nothing starts while it refuses', async t => {
  let open = false, checks = 0;
  const SAY = 'The guard file guard.ps1 is missing from the app folder, so orbs cannot start.';
  const gate = { ok: () => true, refusal: () => (open ? '' : SAY), results: () => [], recheck: () => { checks += 1; return open; } };
  const { hub, children } = startMain(t, { ctx: { gate } }, answering('Back.'));
  hub.say('Hello.', { from: 'person' });
  await until(() => hub.chat().length === 2, 'the refusal');
  assert.deepEqual([checks, children.length, hub.chat()[1].text], [1, 0, SAY]);
  open = true;
  hub.say('Hello again.', { from: 'person' });
  await until(() => children.length === 1 && hub.chat().length === 4, 'the answer');
  assert.equal(checks, 2);
});

test('a Claude Code that cannot be started is said once per message, and the main orb stays usable', async t => {
  const { hub } = startMain(t, { refuse: true });
  hub.say('Hello.', { from: 'person' });
  hub.say('Hello again.', { from: 'person' });
  await until(() => hub.chat().length === 4, 'both answers');
  assert.equal(hub.state().busy, false);
  assert.deepEqual(hub.chat().filter(m => m.who === 'main').map(m => m.text), ['I could not start Claude Code (EPERM).', 'I could not start Claude Code (EPERM).']);
});

test('a turn whose rules are missing, whose sign-in ran out or that said nothing is answered with why, and the next goes', async t => {
  const missing = startMain(t, { ctx: { generated: { settings: '', rules: '', hubRules: '' } } });
  missing.hub.say('Hello.', { from: 'person' });
  await until(() => missing.hub.chat().length === 2, 'the refusal');
  assert.match(missing.hub.chat()[1].text, /^The generated hook settings or rules are missing/);
  const { hub, children } = startMain(t, {}, (c, n) => {
    if (n === 1) { c.answer('Invalid API key. Please run /login', { error: true }); c.finish(1); return; }
    c.stderr.write('something odd\n'); c.finish(2);
  });
  hub.say('One.', { from: 'person' });
  hub.say('Two.', { from: 'person' });
  await until(() => children.length === 2 && hub.chat().length === 4 && !hub.state().busy, 'both answers');
  const said = hub.chat().filter(m => m.who === 'main').map(m => m.text);
  assert.match(said[0], /sign-in/);
  assert.equal(said[1], 'I did not get an answer. Ask me again.');
  assert.ok(said.every(isFullSentence));
});

test('a usage limit keeps the conversation, marks the account out, and offers the next account in Needs you', async t => {
  const limit = 'API Error: 429 This account has reached its usage limit. It resets at 6pm.';
  const { hub, rec, children, S, dir } = startMain(t, {}, (c, n) => {
    if (n === 1) { c.answer('Hi.'); c.finish(0); return; }
    if (n === 2) { c.answer(limit, { error: true, rejected: true, windows: { seven_day: { utilization: 1, resetsAt: 1767000000 } } }); c.finish(1); return; }
    c.answer('Moved and answered.', { session: SESSION }); c.finish(0);
  });
  hub.say('Hi.', { from: 'person' });
  await until(() => hub.chat().length === 2 && !hub.state().busy, 'the first answer');
  hub.say('Plan the week.', { from: 'person' });
  const line = await until(() => S.needs.list().find(l => l.kind === 'account'), 'the account line');
  assert.deepEqual(rec.marks, [['pat-main', 'fable']], 'Main is marked out for the main orb\'s model');
  assert.deepEqual(line.buttons, ['switch-account', 'wait']);
  assert.deepEqual([line.data.main, line.data.account, line.orbName], [true, 'pat-2', 'Main orb']);
  assert.ok(isFullSentence(line.text) && line.text.length <= 140, line.text);
  assert.equal(disk(dir).session, SESSION, 'the conversation is kept');
  assert.match(hub.chat().slice(-1)[0].text, /^The Main account ran out of Fable\. Press Switch account in Needs you/);
  assert.equal(hub.state().paused, true);
  const waiting = hub.say('And after that?', { from: 'phone' });
  assert.equal(waiting.queued, true);
  await until(() => children.length === 3, 'the next message to try again');
  assert.match(children[2].input, /Plan the week\.$/, 'the message that met the limit goes first');
  assert.equal(children[2].args.includes('--resume'), true);
  await until(() => !hub.state().busy && children.length === 4, 'the queue to go on');
  assert.match(children[3].input, /And after that\?$/);
});

test('Switch account on the main orb\'s line moves it and sends the held message again on the new account', async t => {
  const { hub, children, S, dir } = startMain(t, {}, (c, n) => {
    if (n === 1) { c.answer('This account has reached its usage limit.', { error: true }); c.finish(1); return; }
    c.answer('Moved and answered.'); c.finish(0);
  });
  hub.say('Plan the week.', { from: 'person' });
  const line = await until(() => S.needs.list().find(l => l.kind === 'account'), 'the account line');
  const r = await hubDoor(S, 'hub.act', { id: line.id, button: 'switch-account' });
  assert.deepEqual(r, { ok: true, did: '' });
  await until(() => children.length === 2 && !hub.state().busy && hub.chat().some(m => m.text === 'Moved and answered.'), 'the message again on the next account');
  assert.equal(hub.account(), 'pat-2');
  assert.equal(children[1].opts.env.CLAUDE_CONFIG_DIR, path.join(dir, 'slots', 'pat-2'));
  assert.ok(children[1].args.includes('--resume'), 'the same conversation goes on');
  assert.match(children[1].input, /Plan the week\.$/);
  assert.equal(disk(dir).account, 'pat-2');
  assert.ok(hub.chat().some(m => m.who === 'main' && /^I moved to Second\./.test(m.text)));
  assert.equal(S.needs.list().length, 0, 'the line left');
});

test('Wait leaves the message held until the next one, and with no account left the line offers only Wait', async t => {
  const { hub, children, S } = startMain(t, { next: () => ({ action: 'wait', model: 'fable', account: null }) }, (c, n) => {
    if (n === 1) { c.answer('Claude AI usage limit reached|1767000000', { error: true }); c.finish(1); return; }
    c.answer(`Answer ${n}.`); c.finish(0);
  });
  hub.say('Plan the week.', { from: 'person' });
  const line = await until(() => S.needs.list().find(l => l.kind === 'account'), 'the account line');
  assert.deepEqual(line.buttons, ['wait']);
  assert.match(line.text, /^No other account has Fable left for the main orb/);
  assert.match(hub.chat().slice(-1)[0].text, /^No other account has Fable left, so I wait/);
  assert.deepEqual(await hubDoor(S, 'hub.act', { id: line.id, button: 'wait' }), { ok: true, did: '' });
  await settled();
  assert.equal(children.length, 1, 'Wait sends nothing');
  hub.say('Try now.', { from: 'person' });
  await until(() => children.length === 3 && !hub.state().busy, 'both messages');
  assert.match(children[1].input, /Plan the week\.$/);
  assert.match(children[2].input, /Try now\.$/);
});

test('with switching by itself on, a usage limit moves the main orb and answers at once', async t => {
  const { hub, children } = startMain(t, { next: () => ({ action: 'switch', model: 'fable', account: { id: 'pat-2', label: 'Second' } }) }, (c, n) => {
    if (n === 1) { c.answer('This account has reached its usage limit.', { error: true }); c.finish(1); return; }
    c.answer('Answered on Second.'); c.finish(0);
  });
  hub.say('Go.', { from: 'person' });
  await until(() => children.length === 2 && !hub.state().busy && hub.chat().some(m => m.text === 'Answered on Second.'), 'the answer');
  assert.equal(hub.account(), 'pat-2');
  assert.ok(hub.chat().some(m => m.who === 'main' && m.text === 'The Main account ran out of Fable, so I moved to Second with the same model.'));
});

test('a conversation Claude Code no longer has starts fresh once', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, session: SESSION, chat: [], queue: [] }));
  const { hub, children } = startMain(t, { dir }, (c, n) => {
    if (n === 1) { c.stderr.write(`No conversation found with session ID: ${SESSION}\n`); c.finish(1); return; }
    c.answer('Fresh.', { session: SESSION2 }); c.finish(0);
  });
  hub.say('Hello.', { from: 'person' });
  await until(() => children.length === 2 && !hub.state().busy && hub.chat().length === 2, 'the fresh answer');
  assert.ok(children[0].args.includes('--resume'));
  assert.ok(!children[1].args.includes('--resume'));
  assert.equal(disk(dir).session, SESSION2);
});

test('the old hub.json in the app folder is carried over once', t => {
  const dir = tempDir(t);
  const app = path.join(dir, 'app'), data = path.join(dir, 'data');
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'hub.json'), JSON.stringify({ session: SESSION, feed: [{ kind: 'you', text: 'Old question.' }, { kind: 'needs', text: 'Old line.' }] }));
  const prev = process.env.AIDINAL_HUB_KEEP;
  delete process.env.AIDINAL_HUB_KEEP;
  t.after(() => { if (prev !== undefined) process.env.AIDINAL_HUB_KEEP = prev; });
  const hub = loadHub(() => { throw new Error('nothing starts'); })(hubCtx(data, { ROOT: app }).S);
  assert.deepEqual(hub.chat().map(m => m.text), ['Old question.']);
  assert.ok(fs.existsSync(path.join(data, 'hub.json')));
});

test('links in an answer become buttons on the main orb\'s page only, and only those links open', async t => {
  const page = path.join(ROOT, 'hub.html');
  const { hub, S } = startMain(t, {}, answering(`The mock is ready.\n${page}\nhttps://example.com/report`));
  hub.say('Show me.', { from: 'person' });
  await until(() => hub.chat().length === 2, 'the answer');
  assert.equal(hub.chat()[1].text, 'The mock is ready.', 'the path became a button, not text');
  const state = await hubDoor(S, 'hub.state');
  assert.deepEqual(state.chat[1].links, [page, 'https://example.com/report']);
  opened.length = 0;
  assert.deepEqual(await hubDoor(S, 'hub.link', { link: page }), { ok: true });
  assert.deepEqual(await hubDoor(S, 'hub.link', { link: 'https://example.com/report' }), { ok: true });
  assert.deepEqual(opened, [['file', page], ['web', 'https://example.com/report']]);
  assert.match((await hubDoor(S, 'hub.link', { link: path.join(ROOT, 'main.js') })).error, /^The main orb opens only/);
  assert.match((await hubDoor(S, 'hub.link', null)).error, /^The main orb opens only/);
  assert.equal(opened.length, 2);
});

// ---------- the doors ----------

test('the doors answer only the main orb\'s window, and a press goes through ctx.needs as it is at that moment', async t => {
  const { hub, S } = startMain(t);
  assert.deepEqual(await S.doors.run('hub.state', null, { kind: 'orb' }), { error: 'The hub.state door is not open to this window.' });
  for (const name of ['hub.say', 'hub.act', 'hub.space', 'hub.link', 'hub.move', 'hub.settle', 'hub.through', 'hub.hide']) {
    assert.match((await S.doors.run(name, {}, { kind: 'orb' })).error, /is not open to this window/, name);
  }
  const line = S.needs.add({ kind: 'notice', text: 'The phone is paired.', buttons: ['dismiss'] }).line;
  const calls = [];
  // Two parts wrap ctx.needs after the main orb starts; the press must reach the one there now.
  const base = S.needs;
  S.needs = { list: () => base.list(), add: l => base.add(l), act: (id, b, w) => { calls.push([id, b, w]); return base.act(id, b, w); }, on: fn => base.on(fn) };
  const r = await S.doors.run('hub.act', { id: line.id, button: 'dismiss' }, { kind: 'hub' });
  assert.deepEqual(r, { ok: true, did: '' });
  assert.deepEqual(calls, [[line.id, 'dismiss', undefined]]);
  assert.equal((await S.doors.run('hub.state', null, { kind: 'hub' })).needs.length, 0, 'the line left as the store said');
  assert.match((await S.doors.run('hub.act', { id: 'x', button: 'explode' }, { kind: 'hub' })).why, /button/);
  assert.equal((await S.doors.run('hub.act', { id: 'x', button: 'dismiss' }, { kind: 'hub' })).why, 'That line is no longer in the list.');
  S.needs = { ...S.needs, act: () => { throw new Error('the store broke'); } };
  assert.match((await S.doors.run('hub.act', { id: 'x', button: 'dismiss' }, { kind: 'hub' })).why, /could not finish \(the store broke\)/);
  const said = await S.doors.run('hub.say', { text: 'From the box.' }, { kind: 'hub' });
  assert.equal(said.ok, true);
  assert.equal(hub.chat()[0].who, 'person');
  // A window of the right kind that is not the main orb's own is refused too.
  assert.deepEqual(await S.doors.run('hub.state', null, { kind: 'hub', win: {} }), { error: 'The hub.state door answers only the main orb\'s own window.' });
  assert.equal((await S.doors.run('hub.state', null, { kind: 'hub', win: hub.window() })).v, 1);
});

test('the main orb\'s window comes from the factory, is the orb\'s size, keeps its place and lets clicks fall through outside', async t => {
  const dir = tempDir(t);
  const { hub, S } = startMain(t, { dir, shown: false });
  const windows = require('../lib/windows');
  const win = hub.show();
  assert.equal(windows.kindOf(win), 'hub');
  assert.equal(hub.window(), win);
  assert.equal(win.bounds.width, win.bounds.height);
  assert.ok(win.bounds.width >= 480 && win.bounds.width <= 600, `the window is ${win.bounds.width} px`);
  assert.equal(win.bounds.x + win.bounds.width / 2, 800, 'in the middle of the screen');
  assert.deepEqual(win.ignore[0], [true, { forward: true }]);
  assert.deepEqual([win.opts.transparent, win.opts.frame, win.opts.show], [true, false, false], 'made hidden, see-through and frameless');
  assert.equal(win.url, 'http://127.0.0.1:1/hub');
  win.emit('ready-to-show');
  assert.equal(win.shownInactive, true, 'it shows without taking the keyboard');
  assert.equal(hub.show(), win, 'one window');
  await S.doors.run('hub.move', { dx: 40, dy: -20 }, { kind: 'hub' });
  await S.doors.run('hub.settle', null, { kind: 'hub' });
  assert.deepEqual(disk(dir).pos, { cx: 840, cy: 430 });
  await S.doors.run('hub.through', { on: false }, { kind: 'hub' });
  assert.deepEqual(win.ignore[win.ignore.length - 1], [false, { forward: true }]);
  await S.doors.run('hub.through', { on: true }, { kind: 'hub' });
  assert.deepEqual(win.ignore[win.ignore.length - 1], [true, { forward: true }]);
  assert.match((await S.doors.run('hub.move', { dx: 'far' }, { kind: 'hub' })).error, /numbers/);
  assert.match((await S.doors.run('hub.move', { dx: 1e9, dy: 0 }, { kind: 'hub' })).error, /numbers/);
  await S.doors.run('hub.hide', null, { kind: 'hub' });
  assert.equal(win.hidden, 1);
  const again = startMain(t, { dir });
  const w2 = again.hub.window();
  assert.equal(w2.bounds.x + w2.bounds.width / 2, 840, 'the next start opens where it was left');
  win.destroyed = true;
  win.emit('closed');
  assert.equal(hub.window(), null);
  assert.deepEqual(await S.doors.run('hub.move', { dx: 1, dy: 1 }, { kind: 'hub' }), { ok: false });
});

test('a place saved off the screen is brought back inside it, and the nearest screen is asked first', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, pos: { cx: 9000, cy: -400 }, chat: [], queue: [] }));
  const asked = [];
  const electron = { ...FAKE_ELECTRON, screen: { ...FAKE_ELECTRON.screen, getDisplayNearestPoint: p => { asked.push(p); return { workArea: { x: 0, y: 0, width: 1600, height: 900 } }; } } };
  const startHub = loadHub(() => { throw new Error('nothing starts'); }, electron);
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  try {
    const win = startHub(hubCtx(dir).S).show();
    assert.deepEqual(asked, [{ x: 9000, y: -400 }]);
    assert.deepEqual([win.bounds.x + win.bounds.width / 2, win.bounds.y + win.bounds.height / 2], [1600 - 145, 145]);
  } finally { delete process.env.AIDINAL_HUB_KEEP; }
});

// ---------- Needs you on the page ----------

test('Needs lines carry the orb\'s name, a full sentence, their buttons and the detail in full up to 600 characters', async t => {
  const { S } = startMain(t);
  const held = 'Fix the login page and run the tests.';
  S.orbs.set('sonnet#1', orbRec('sonnet', 1));
  const add = l => { const r = S.needs.add(l); assert.ok(r.ok, r.why); return r.line; };
  add({ kind: 'finished', orb: 'desk1-sonnet-1', orbName: 'Calendar: sync button', text: 'Calendar: sync button is done.', data: { mock: path.join(ROOT, 'hub.html') } });
  add({ kind: 'question', orb: 'desk1-sonnet-1', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which column is the list price?' });
  add({ kind: 'question', orb: 'desk1-opus-1', orbName: 'Estimates', text: 'Estimates has a question for you.', detail: 'Which way?', options: ['Keep it', 'Change it'] });
  add({ kind: 'overlap', orb: 'desk1-sonnet-1', orbName: 'Login', from: 'bo', fromColor: '#e3a6ff', text: 'Bo is already on the login page.', detail: `Bo's orb changes the same files.\n\nThe prompt held back:\n${held}`, data: { prompt: held } });
  add({ kind: 'overlap', orb: 'desk1-sonnet-1', orbName: 'Login', from: 'bo', text: 'Bo is already on the sign-up page.', detail: 'x'.repeat(600), buttons: ['see-orb', 'open-orb'], data: { unshown: true }, dedupe: 'o2' });
  const state = await hubDoor(S, 'hub.state');
  const byText = text => state.needs.find(l => l.text === text);
  const ids = l => l.buttons.map(b => b.id);
  const fin = byText('Calendar: sync button is done.');
  assert.deepEqual([fin.name, ids(fin), fin.buttons[0].label, fin.color], ['Calendar: sync button', ['open-mock'], 'Open mock', '#2563EB']);
  const q = byText('Price book: import has a question for you.');
  assert.deepEqual([ids(q), q.detail, q.options, q.buttons[0].words], [['answer'], 'Which column is the list price?', [], true]);
  const picker = byText('Estimates has a question for you.');
  assert.deepEqual([ids(picker), picker.options], [['open-orb'], ['Keep it', 'Change it']]);
  const overlap = byText('Bo is already on the login page.');
  assert.ok(overlap.detail.endsWith(`\n${held}`), 'the held prompt is the end of the detail, exactly');
  assert.equal(overlap.color, '#e3a6ff');
  assert.equal(overlap.data, undefined, 'data stays in the main process');
  const unshown = byText('Bo is already on the sign-up page.');
  assert.deepEqual([unshown.detail.length, unshown.unshown, ids(unshown).includes('open-orb')], [600, true, true]);
  assert.ok(state.needs.every(l => isFullSentence(l.text) && l.name));
  assert.deepEqual([state.glow, state.needsCount], ['needs', 5]);
  assert.equal(JSON.stringify(state).includes('"prompt"'), false, 'no line data reaches the page');
});

test('a free-text answer goes through ctx.needs with its words, and the page is told when the list changes', async t => {
  const { S, rec } = startMain(t);
  const calls = [];
  const base = S.needs;
  S.needs = { ...base, list: () => base.list(), add: l => base.add(l), on: fn => base.on(fn), act: (id, b, w) => { calls.push([b, w]); return base.act(id, b, w); } };
  await hubDoor(S, 'hub.state');
  const q = S.needs.add({ kind: 'question', orb: 'desk1-sonnet-1', orbName: 'Price book', text: 'Price book has a question for you.' }).line;
  await settled();
  assert.ok(rec.sent.some(([target, name]) => target === 'hub' && name === 'hub'), 'a new line tells the page');
  assert.deepEqual(await hubDoor(S, 'hub.act', { id: q.id, button: 'answer', words: 'The second column.' }), { ok: true, did: '' });
  assert.deepEqual(calls[0], ['answer', 'The second column.']);
  const noNeeds = startMain(t, { ctx: { needs: null } });
  assert.deepEqual(await hubDoor(noNeeds.S, 'hub.act', { id: 'a', button: 'dismiss' }), { ok: false, why: 'The Needs you list is not running.' });
  assert.deepEqual((await hubDoor(noNeeds.S, 'hub.state')).needs, []);
});

// ---------- space and view ----------

test('the header lists Personal and each workspace with Everyone or Only mine, saved, and new orbs join that space', async t => {
  const { hub, S, rec, dir } = startMain(t);
  const state = await hubDoor(S, 'hub.state');
  assert.deepEqual(state.spaces.map(s => [s.id, s.label]), [['personal', 'Personal'], ['restomo', 'Restomo']]);
  assert.deepEqual([state.space, state.view], ['personal', 'mine']);
  const r = await hubDoor(S, 'hub.space', { space: 'restomo', view: 'mine' });
  assert.deepEqual(r, { ok: true, space: 'restomo', view: 'mine' });
  assert.equal(rec.configs.length, 1, 'saved through ctx.setConfig');
  assert.equal(S.config.space, 'restomo', 'the space new orbs join');
  assert.equal(S.config.workspaces.find(w => w.id === 'restomo').show, 'mine');
  assert.deepEqual([hub.state().space, hub.state().view], ['restomo', 'mine']);
  assert.deepEqual([disk(dir).space, disk(dir).show], ['restomo', 'mine']);
  await hubDoor(S, 'hub.space', { view: 'everyone' });
  assert.equal(hub.state().view, 'everyone');
  assert.match((await hubDoor(S, 'hub.space', { space: 'nowhere' })).error, /^There is no space called nowhere\./);
  assert.match((await hubDoor(S, 'hub.space', { view: 'all' })).error, /Everyone or Only mine/);
  assert.equal(rec.configs.length, 2);
  await settled();
  assert.ok(rec.sent.some(([target, name]) => target === 'hub' && name === 'hub'), 'the page is told');
  await hubDoor(S, 'hub.space', { space: 'personal' });
  assert.deepEqual([hub.state().space, hub.state().view], ['personal', 'mine']);
  S.setConfig = () => { throw new Error('Aidinal could not read your settings file when it started'); };
  assert.equal((await hubDoor(S, 'hub.space', { space: 'restomo' })).error, 'Aidinal could not read your settings file when it started.');
  delete S.setConfig;
  assert.equal((await hubDoor(S, 'hub.space', { space: 'restomo' })).error, 'Aidinal cannot save settings here.');
});

test('the main orb\'s settings rows are one section at order 70, and save only through ctx.setConfig', async t => {
  const { S, rec } = startMain(t);
  const model = require('../lib/settings-model').of(S);
  const row = key => ({ key, label: 'A row', kind: 'shown', value: 'x' });
  model.addSection({ id: 'before', title: 'Before', order: 69, rows: [row('before.one')] });
  model.addSection({ id: 'after', title: 'After', order: 71, rows: [row('after.one')] });
  const ids = model.sections().map(s => s.id);
  assert.deepEqual(ids.filter(id => ['before', 'main', 'after'].includes(id)), ['before', 'main', 'after'], 'the section sits at order 70');
  const section = model.sections().find(s => s.id === 'main');
  assert.deepEqual(section.rows.map(r => [r.key, r.kind]), [['main.space', 'choice'], ['main.account', 'shown'], ['main.model', 'shown']]);
  assert.deepEqual(section.rows.find(r => r.key === 'main.space').options.map(o => o.value), ['personal', 'restomo']);
  assert.deepEqual([section.rows[1].value, section.rows[2].value], ['Main', 'Fable']);
  await model.set('main.space', 'restomo');
  assert.equal(rec.configs.length, 1);
  assert.equal(S.config.space, 'restomo');
});

// ---------- the brief, find and the commands ----------

test('the brief holds 3,000 characters or fewer with 40 orbs: the owner, the counts, and teammates\' orbs in 600', async t => {
  const peers = [{ person: 'bo', name: 'Bo', online: true, main: { doing: 'Room scans' }, orbs: Array.from({ length: 30 }, (_, i) => ({ id: `bo-${i}`, name: `Bo orb ${i}: wall fitting`, state: 'working', step: { n: 2, of: 6 } })) }];
  const { hub, S } = startMain(t, { ctx: { mail: { peers: () => peers, note: async () => ({ ok: true }) } } });
  for (let i = 0; i < 40; i++) S.orbs.set(`sonnet#${i}`, orbRec('sonnet', i, { state: i < 5 ? 'waiting x' : i < 15 ? 'working x' : 'idle', boardName: `Estimates ${i}: room quantities` }));
  assert.doesNotMatch(hub.brief(), /## Teammates/, 'the personal space has no teammates');
  S.config = { ...S.config, space: 'restomo' };
  const text = hub.brief();
  assert.ok(text.length <= 3000, `the brief is ${text.length}`);
  assert.match(text, /Pat has 40 orbs open on this computer: 10 working, 5 waiting on Pat, 25 idle\./);
  assert.match(text, /Pat is in the Restomo space, showing everyone's orbs\./);
  const from = text.indexOf('## Teammates');
  assert.ok(from >= 0, 'the teammates are in the brief');
  const rest = text.slice(from + 3);
  const to = [rest.indexOf('\n## '), rest.indexOf('</orbs>')].filter(i => i >= 0).sort((a, b) => a - b)[0];
  const mates = text.slice(from, from + 3 + to);
  assert.ok(mates.length <= 600, `teammates take ${mates.length}`);
  assert.match(mates, /Bo's main orb is on: Room scans/);
  assert.match(text, /and \d+ more/);
  assert.match(text, /## Usage\n- The main orb runs on the Main account\./);
  // find() is this computer's orbs only: a teammate's orb is never steered.
  assert.equal(hub.act('tell', { a: 'Bo orb 3: wall fitting', b: 'Stop.' }).error, 'No orb is called Bo orb 3: wall fitting. Run list to see the names.');
  assert.deepEqual(hub.act('tell', { a: 'Estimates 7: room quantities', b: 'Go on.' }), { say: 'Sent to Estimates 7: room quantities.' });
  assert.deepEqual(hub.tell('estimates 8', 'Go on.'), { say: 'Sent to Estimates 8: room quantities.' }, 'a name may be the start of one');
  assert.match(hub.act('list', {}).say, /Estimates 39: room quantities/, 'list shows every orb');
  hub.addBrief(() => ({ title: 'From a part', lines: ['- One more fact.'] }));
  hub.addBrief(() => { throw new Error('the part broke'); });
  hub.addBrief(() => 'not a section');
  assert.match(hub.brief(), /## From a part\n- One more fact\./);
  assert.ok(S.problems.includes('A part could not add to the main orb\'s brief (the part broke).'));
  assert.throws(() => hub.addBrief('x'), /function/);
});

test('need, note, stop, close, mock and open work, open refuses a model that is not connected, and a part can add a command', async t => {
  const models = { connected: () => ['opus', 'gemma4'] };
  const { hub, S, rec } = startMain(t, { ctx: { models } });
  const r1 = orbRec('sonnet', 1);
  S.orbs.set('sonnet#1', r1);
  assert.deepEqual(hub.act('need', { a: 'Sonnet 1', b: 'Sonnet 1 needs your eyes on the login page.' }), { say: 'Added a line to Needs you about Sonnet 1.' });
  const need = S.needs.list().find(l => l.orb === 'desk1-sonnet-1');
  assert.deepEqual([need.kind, need.buttons], ['notice', ['open-orb', 'dismiss']]);
  assert.match(hub.act('need', { a: 'Sonnet 1', b: 'not a sentence' }).error, /full sentence/);
  assert.match(hub.act('need', { a: 'Nobody', b: 'A sentence.' }).error, /^No orb is called Nobody/);
  assert.equal(hub.act('open', { a: 'fable', b: 'Write the docs.' }).error, 'Fable is not connected on this computer, so it cannot start. Connected now: Opus, Gemma Small.');
  models.connected = () => [];
  assert.equal(hub.act('open', { a: 'fable' }).error, 'Fable is not connected on this computer, so it cannot start. No model is connected now.');
  assert.match(hub.act('open', { a: 'nope' }).error, /^There is no model called nope\. Ids: fable, opus/);
  models.connected = () => ['opus'];
  S.openOrb = id => { const r = orbRec(id, 9); r.term = null; S.orbs.set(r.key, r); return r; };
  S.startTerm = r => { r.term = { write() {} }; return ''; };
  assert.deepEqual(hub.act('open', { a: 'opus', b: 'Plan the move.' }), { say: 'Started Opus 9 and gave it the job.' });
  assert.deepEqual(rec.typed.pop(), ['opus#9', 'Plan the move.', { enter: true }]);
  const ok = await hub.act('note', { a: 'reference', b: 'Where the price book lives', c: 'The price book is in the shared drive.' });
  S.config = { ...S.config, space: 'restomo' };
  const wrote = await hub.act('note', { a: 'reference', b: 'Where the price book lives', c: 'The price book is in the shared drive.' });
  assert.equal(ok.error, 'Connect first.');
  assert.equal(wrote.say, 'Wrote the note people/pat/notes/reference-where-the-price-book-lives.md.');
  assert.deepEqual(rec.notes[1], [{ type: 'reference', slug: 'where-the-price-book-lives', description: 'Where the price book lives', body: 'The price book is in the shared drive.' }, 'restomo']);
  const feedback = await hub.act('note', { a: 'feedback', b: 'Short answers', c: 'Keep answers short.\nWhy: Pat reads on the phone.\nHow to apply: One line each.' });
  assert.match(feedback.say, /^Wrote/);
  assert.deepEqual([rec.notes[2][0].why, rec.notes[2][0].howToApply, rec.notes[2][0].body], ['Pat reads on the phone.', 'One line each.', 'Keep answers short.']);
  assert.match(hub.act('note', { a: 'diary', b: 'x', c: 'y' }).error, /^A note type is user, feedback, project, reference\./);
  assert.equal(hub.act('note', { a: 'user', b: '', c: 'y' }).error, 'A note needs a description and a body.');
  S.mail = { note: async () => { throw new Error('offline'); } };
  assert.equal((await hub.act('note', { a: 'user', b: 'A', c: 'B' })).error, 'The note could not be written (offline).');
  delete S.mail;
  assert.equal(hub.act('note', { a: 'user', b: 'A', c: 'B' }).error, 'The workspace part is not running, so notes cannot be written.');
  assert.deepEqual(hub.act('stop', { a: 'Sonnet 1' }), { say: 'Stopped Sonnet 1.' });
  assert.equal(r1.win.written, '\x1b', 'stop is an Esc in the orb');
  assert.deepEqual(hub.act('mock', { a: 'Sonnet 1' }), { error: 'Sonnet 1 has not made a mock yet.' });
  S.openMock = () => 'mock.html';
  assert.deepEqual(hub.act('mock', { a: 'Sonnet 1' }), { say: 'Opened mock.html' });
  assert.deepEqual(hub.act('close', { a: 'Sonnet 1' }), { say: 'Closed Sonnet 1.' });
  assert.equal(r1.win.closed, true);
  hub.addCommand('ping', body => ({ say: `Pong ${body.a}.` }));
  assert.deepEqual(await hub.act('ping', { a: 'one' }), { say: 'Pong one.' });
  hub.addCommand('boom', () => { throw new Error('it broke'); });
  assert.equal(hub.act('boom', {}).error, 'The boom command could not finish (it broke).');
  assert.throws(() => hub.addCommand('tell', () => ({})), /already has a command called tell/);
  assert.throws(() => hub.addCommand('Bad Name', () => ({})), /short lowercase name/);
  assert.equal(hub.act('dance', {}).error, 'I do not know how to dance.');
  assert.equal(hub.act('tell', null).error, 'Say which orb, by its name. Run list to see the names.');
});

test('what the main orb is on reaches the orbs and the mailbox only in a workspace, and a quit stops its turn', async t => {
  let release = null;
  const { hub, S, children } = startMain(t, {}, c => { release = () => { c.answer('Done.'); c.finish(0); }; });
  const source = S.context.sources[0];
  hub.say('A private thought.', { from: 'person' });
  await until(() => hub.state().busy && release, 'the turn');
  assert.deepEqual([hub.doing(), source()], ['', null], 'the personal space shares nothing');
  release();
  await until(() => !hub.state().busy, 'the answer');
  S.config = { ...S.config, space: 'restomo' };
  hub.say('Plan the estimates tab for the team.', { from: 'person' });
  await until(() => hub.state().busy && children.length === 2, 'the second turn');
  assert.equal(hub.doing(), 'Plan the estimates tab for the team.');
  assert.deepEqual(source(), { main: 'Plan the estimates tab for the team.' });
  S.bus.emit('quit');
  assert.equal(children[1].killed, true, 'a quit stops the running turn');
  await until(() => !hub.state().busy, 'the end');
  assert.equal(hub.doing(), '');
});

test('the page state has the person, the talk key the dictation program reported, and the orbs in words', async t => {
  const { S } = startMain(t, { ctx: { engine: { talkKey: 'LeftAlt' } } });
  S.orbs.set('sonnet#1', orbRec('sonnet', 1, { state: 'working 1' }));
  const state = await hubDoor(S, 'hub.state');
  assert.deepEqual(state.person, { id: 'pat', name: 'Pat', color: '#8ccbff' });
  assert.equal(state.talkKey, 'Left Alt');
  assert.deepEqual(state.orbs, [{ key: 'sonnet#1', name: 'Sonnet 1', model: 'Sonnet', color: '#2563EB', state: 'working' }]);
  assert.deepEqual([state.busy, state.queued, state.glow, state.account], [false, 0, '', 'Main']);
});

test('the main orb runs on a ctx without the parts, as the seams and launch tests start it', async t => {
  const dir = tempDir(t);
  const bare = { ROOT, cfg: require('../models.json'), orbs: new Map(), SMOKE: false, dataDir: dir, workdir: dir, tools: {}, config: CONFIG,
    board: { file: path.join(dir, 'board.json') }, notice() {}, gate: { recheck: () => true, refusal: () => '' }, generated: {}, icon: () => null, url: p => p, prefs: {},
    openOrb: () => null, startTerm: () => '', openMock: () => '' };
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  t.after(() => { delete process.env.AIDINAL_HUB_KEEP; });
  const hub = loadHub(() => { throw new Error('nothing starts'); })(bare);
  hub.show();
  assert.equal(hub.say('Hello.', {}).ok, true);
  await until(() => hub.chat().length === 2, 'the answer');
  assert.match(hub.chat()[1].text, /Claude Code was not found|missing/);
  assert.equal(hub.brief().startsWith('<orbs>\n## Owner\nPat has no orbs open on this computer.'), true);
});

// ---------- the models part ----------

const MODELS = require('../models.json');
function modelsCtx(t, over = {}) {
  const dir = tempDir(t);
  const routes = {};
  const commands = {}, briefs = [];
  const told = [];
  const ctx = { dataDir: dir, cfg: MODELS, tools: { claude: 'claude.exe' }, config: CONFIG, http: { add: (m, p, fn) => { routes[`${m} ${p}`] = fn; } },
    accounts: { menu: () => [{ id: 'pat-main', provider: 'claude', on: true, signedIn: true, slot: '' }] }, problems: [], notice: line => told.push(line), url: p => `http://127.0.0.1:1${p}`,
    needs: needsLib.createStore({ file: path.join(dir, 'needs.json') }), bus: { on() {}, emit() {} },
    hub: { addCommand: (name, fn) => { commands[name] = fn; }, addBrief: fn => briefs.push(fn), act: (cmd, b) => { told.push(['open', b.a, b.b]); return { say: 'Started.' }; } },
    ...over };
  return { ctx, routes, commands, briefs, told, dir };
}
const tagsFetch = (onDisk, seen = []) => async (u, o) => {
  seen.push([u, o && o.method]);
  if (u.endsWith('/api/tags')) return { ok: true, json: async () => ({ models: onDisk.map(name => ({ name, size: 6e9 })) }) };
  return { ok: true, json: async () => ({}) };
};

test('parts/75-models.js: ctx.models knows the connected models and /api/models gives the picker each one with why', async t => {
  const fetched = [];
  const { ctx, routes, dir } = modelsCtx(t);
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({ v: 1, accounts: { 'pat-main': { at: 1, signedIn: true, ready: true, windows: [] } } }));
  require('../parts/75-models').start(ctx, { fetch: tagsFetch(['gemma4:e4b-it-qat'], fetched) });
  await ctx.models.refresh();
  assert.deepEqual(ctx.models.connected(), ['fable', 'opus', 'sonnet', 'gemma4']);
  const answer = await routes['GET /api/models']({}, {}, { query: new URLSearchParams() });
  assert.deepEqual(answer.models.filter(m => m.connected).map(m => m.id), ['fable', 'opus', 'sonnet', 'gemma4']);
  const coder = answer.models.find(m => m.id === 'coder');
  assert.equal(coder.why, 'Qwen Coder is not on this computer yet. It is a 51 GB download.');
  assert.equal(coder.download, true, 'it can be downloaded once asked');
  assert.ok(answer.models.every(m => m.goodAt.length <= 120));
  assert.equal(answer.ollama.up, true);
  assert.ok(fetched.every(([u]) => u.startsWith('http://127.0.0.1:11434/')), 'only the local Ollama is asked');
  // An account that is signed in but not ready does not connect Claude models.
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({ v: 1, accounts: { 'pat-2': { at: 1, signedIn: true, ready: false, windows: [] } } }));
  ctx.accounts.menu = () => [{ id: 'pat-2', provider: 'claude', on: true, signedIn: true, slot: 'account-2' }];
  assert.deepEqual(ctx.models.connected(), ['gemma4']);
  ctx.accounts.menu = () => { throw new Error('broke'); };
  assert.deepEqual(ctx.models.connected(), ['fable', 'opus', 'sonnet', 'gemma4'], 'without account facts Claude Code alone decides');
});

test('Ollama is asked only on this computer; one that does not answer turns the local models off', async t => {
  const fetched = [];
  const away = modelsCtx(t, { cfg: { ...MODELS, ollama: 'http://example.com:11434' } });
  require('../parts/75-models').start(away.ctx, { fetch: tagsFetch([], fetched) });
  await away.ctx.models.refresh();
  assert.deepEqual(fetched, [], 'nothing off this computer is asked');
  assert.equal(away.ctx.models.facts().ollama.up, false);
  const down = modelsCtx(t);
  require('../parts/75-models').start(down.ctx, { fetch: async () => { throw new Error('ECONNREFUSED'); } });
  await down.ctx.models.refresh();
  assert.deepEqual(down.ctx.models.connected(), ['fable', 'opus', 'sonnet']);
  assert.equal(down.ctx.models.list().find(m => m.id === 'gemma4').why, 'Ollama is not running, so the local models are off.');
});

test('propose adds a model line with its cost, nothing starts or downloads before Yes, and Yes starts the orb with the job', async t => {
  const seen = [];
  const { ctx, commands, told } = modelsCtx(t);
  require('../parts/75-models').start(ctx, { fetch: tagsFetch(['gemma4:e4b-it-qat'], seen), env: () => ({ AIDINAL_TOKEN: 'tok' }) });
  await ctx.models.refresh();
  assert.match(commands.propose({ a: 'opus', b: '' }).error, /^Say what the job is/);
  assert.match(commands.propose({ a: 'nope', b: 'x' }).error, /^There is no model called nope/);
  assert.deepEqual(commands.propose({ a: 'opus', b: 'Plan the move to the new price book.' }), { say: 'Added a line to Needs you asking to start Opus. Nothing starts before Yes.' });
  const line = ctx.needs.list().find(l => l.kind === 'model');
  assert.match(line.text, /^Start an Opus orb for this job\?/);
  assert.deepEqual(told, [], 'nothing started before Yes');
  const r = ctx.needs.act(line.id, 'yes');
  assert.deepEqual([r.ok, r.did], [true, 'opened']);
  assert.deepEqual(told, [['open', 'opus', 'Plan the move to the new price book.']]);
  // A local model that is not on disk: Yes starts its download, and the orb starts once Ollama has it.
  assert.deepEqual(commands.propose({ a: 'coder', b: 'Rename the helper.' }), { say: 'Added a line to Needs you asking to start Qwen Coder. Nothing starts or downloads before Yes.' });
  const local = ctx.needs.list().find(l => l.kind === 'model');
  assert.match(local.text, /51 GB/);
  assert.equal(seen.filter(([u]) => u.endsWith('/api/pull')).length, 0, 'nothing pulled before Yes');
  assert.equal(ctx.needs.act(local.id, 'yes').did, 'downloading');
  await until(() => seen.some(([u]) => u.endsWith('/api/pull')), 'the download to start');
  assert.deepEqual(seen.find(([u]) => u.endsWith('/api/pull')), ['http://127.0.0.1:1/api/pull', 'POST']);
  assert.equal(told.length, 1, 'the orb waits for its model');
  assert.equal(ctx.needs.act('gone', 'yes').ok, false, 'a line that is gone starts nothing');
});

test('a model downloaded after its Yes starts its orb with the job, and No starts nothing', async t => {
  let onDisk = [];
  const timers = [];
  const { ctx, commands, told } = modelsCtx(t);
  const fake = async u => (u.endsWith('/api/tags') ? { ok: true, json: async () => ({ models: onDisk.map(name => ({ name, size: 1 })) }) } : { ok: true, json: async () => ({}) });
  require('../parts/75-models').start(ctx, { fetch: fake, env: () => ({ AIDINAL_TOKEN: 'tok' }), setInterval: fn => { timers.push(fn); return { unref() {} }; }, clearInterval: () => {} });
  await ctx.models.refresh();
  commands.propose({ a: 'glm', b: 'Draft the notes.' });
  const line = ctx.needs.list().find(l => l.kind === 'model');
  ctx.needs.act(line.id, 'yes');
  await until(() => timers.length === 1, 'the download watch');
  onDisk = ['glm-4.7-flash:q8_0'];
  timers[0]();
  await until(() => told.some(x => Array.isArray(x) && x[1] === 'glm'), 'the orb to start');
  assert.deepEqual(told.find(x => Array.isArray(x)), ['open', 'glm', 'Draft the notes.']);
  commands.propose({ a: 'opus', b: 'Nothing.' });
  const no = ctx.needs.list().find(l => l.kind === 'model');
  assert.deepEqual([ctx.needs.act(no.id, 'no').did, told.filter(Array.isArray).length], [undefined, 1]);
});

test('the self-check never downloads, and the picker\'s pull route asks the same way', async t => {
  const { ctx, routes } = modelsCtx(t, { SMOKE: true });
  require('../parts/75-models').start(ctx, { fetch: tagsFetch([]) });
  assert.deepEqual(await routes['POST /api/models/pull']({}, {}, { body: { id: 'coder' } }), { error: 'The self-check downloads no models.' });
  assert.deepEqual(await ctx.models.pull('coder'), { error: 'The self-check downloads no models.' });
  const live = modelsCtx(t);
  require('../parts/75-models').start(live.ctx, { fetch: tagsFetch([]), env: () => ({}) });
  assert.deepEqual(await live.routes['POST /api/models/pull']({}, {}, { body: { id: 'opus' } }), { error: 'Only a local model can be downloaded.' });
  assert.deepEqual(await live.ctx.models.pull('coder'), { error: 'Aidinal could not start the download.' }, 'without the page token nothing is asked');
  const off = modelsCtx(t);
  require('../parts/75-models').start(off.ctx, { fetch: async () => { throw new Error('down'); } });
  assert.deepEqual(await off.ctx.models.pull('coder'), { error: 'Ollama is not running, so nothing can be downloaded.' });
});

test('propose refuses a model that cannot start, and the brief lists the models with what each is good at', async t => {
  const { ctx, commands, briefs } = modelsCtx(t, { accounts: { menu: () => [] } });
  require('../parts/75-models').start(ctx, { fetch: async () => { throw new Error('down'); } });
  await ctx.models.refresh();
  assert.equal(commands.propose({ a: 'opus', b: 'Plan.' }).error, 'No Claude account is signed in on this computer.');
  assert.equal(commands.propose({ a: 'coder', b: 'Code.' }).error, 'Ollama is not running, so the local models are off.');
  const section = briefs[0]();
  assert.equal(section.title, 'Models');
  assert.equal(section.max, 1000);
  assert.equal(section.lines[0], '- fable (Fable) cannot start now. No Claude account is signed in on this computer.');
});

// ---------- hubctl.js, through a stand-in server ----------

test('hubctl.js sends the command and its three words to the main orb, and says what it answered', async t => {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      got.push([req.url, req.headers['x-aidinal'], JSON.parse(body)]);
      const bad = req.url.endsWith('/nope');
      res.writeHead(bad ? 400 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(bad ? { error: 'I do not know how to nope.' } : { say: 'Wrote the note.' }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const run = args => new Promise(resolve => childProcess.execFile(process.execPath, [path.join(ROOT, 'hubctl.js'), ...args], {
    env: { ...process.env, AIDINAL_PORT: String(server.address().port), AIDINAL_TOKEN: 'tok' }, windowsHide: true }, (e, out) => resolve([e ? e.code : 0, out.trim()])));
  assert.deepEqual(await run(['note', 'feedback', 'Short answers', 'Keep it short.']), [0, 'Wrote the note.']);
  assert.deepEqual(got[0], ['/api/hub/note', 'tok', { a: 'feedback', b: 'Short answers', c: 'Keep it short.' }]);
  assert.deepEqual(await run(['nope']), [1, 'I do not know how to nope.']);
  const outside = await new Promise(resolve => childProcess.execFile(process.execPath, [path.join(ROOT, 'hubctl.js'), 'list'],
    { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '' }, windowsHide: true }, (e, out) => resolve([e ? e.code : 0, out.trim()])));
  assert.deepEqual(outside, [1, 'This only works from inside the main orb.']);
});
