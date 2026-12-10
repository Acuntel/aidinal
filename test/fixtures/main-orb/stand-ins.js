'use strict';
// Stand-ins for test/main-orb-part.test.js: a child process that streams what a claude -p turn would, an Electron with
// a window that only records, hub.js loaded with them, and a shell context made of one temp folder. Nothing here starts
// a program, shows a window or spends anything; every name is made up.
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { createDoors } = require('../../../lib/doors');
const needsLib = require('../../../lib/needs');
const configLib = require('../../../lib/config');

const ROOT = path.join(__dirname, '..', '..', '..');
const SESSION = '00000000-0000-4000-8000-000000000001';
const WAIT = 3000;

/** A claude -p child: what it is given on stdin, and the stream-json lines a test makes it write. */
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

/** A window that records its bounds, its click-through and what it was asked to do. */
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

/** hub.js with Electron faked and spawn answered by the test: start(file, args, opts) gives a FakeChild, or throws. */
function loadHub(start, electron = FAKE_ELECTRON) {
  const electronFile = require.resolve('electron');
  const hubFile = require.resolve('../../../hub.js');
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

const CONFIG = configLib.validate({ person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'desk1',
  workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }] }).config;

/** An orb's rec as main.js keeps it, with a terminal and a window that record what reaches them. */
function orbRec(id, n, extra = {}) {
  const win = { isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, getBounds: () => ({ x: 0, y: 0, width: 230, height: 204 }), close() { win.closed = true; } };
  const names = { sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };
  return { key: `${id}#${n}`, id, orbId: `desk1-${id}-${n}`, boardName: extra.boardName || `${names[id] || id} ${n}`, name: '', win, term: { pid: 1, write(d) { win.written = (win.written || '') + d; } },
    stateSeen: extra.state || '', dir: '', ...extra };
}

const ACCOUNTS = [{ id: 'pat-main', label: 'Main', provider: 'claude', slot: '', owner: 'pat' }, { id: 'pat-2', label: 'Second', provider: 'claude', slot: 'account-2', owner: 'pat' }];
const OFFER = () => ({ action: 'offer', model: 'fable', account: { id: 'pat-2', label: 'Second' } });

function accountsFor(dir, rec, next) {
  return {
    list: () => ACCOUNTS.map(a => ({ ...a })),
    envFor: id => (id && id !== 'pat-main' ? { CLAUDE_CONFIG_DIR: path.join(dir, 'slots', id) } : {}),
    markOut: (id, model) => rec.marks.push([id, model]),
    next,
    menu: () => [],
  };
}

/**
 * A shell context for the main orb, made of one temp folder, with recorders for what it calls. next answers
 * ctx.accounts.next; a door's caller is the window its stand-in sender names.
 */
function hubCtx(dir, { next = OFFER, ...over } = {}) {
  const rec = { notices: [], sent: [], emitted: [], typed: [], marks: [], configs: [], notes: [] };
  const listeners = {};
  const S = {
    ROOT, cfg: require('../../../models.json'), orbs: new Map(), SMOKE: false, dataDir: dir, workdir: dir, tools: { claude: path.join(dir, 'claude.exe'), node: process.execPath },
    config: CONFIG, setConfig: c => { const v = configLib.validate(c); if (v.problems.length) throw new Error(v.problems[0]); rec.configs.push(v.config); S.config = v.config; },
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
    accounts: accountsFor(dir, rec, next),
    mail: { note: async (n, space) => { rec.notes.push([n, space]); return space === 'personal' ? { ok: false, why: 'Connect first.' } : { ok: true, file: `people/pat/notes/${n.type}-${n.slug}.md` }; }, peers: () => [] },
    typeWhenReady: (r, words, o) => { rec.typed.push([r.key, words, o]); return 'typed'; },
    startTerm: () => '', openOrb: () => null, openMock: () => '',
    ...over,
  };
  return { S, rec };
}

/**
 * One main orb with its children, started in a temp folder and shown (as main.js does once the parts started), unless
 * shown is false. script(child, n) plays each turn's child.
 */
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

module.exports = {
  ROOT, SESSION, CONFIG, FAKE_ELECTRON, opened, FakeChild, FakeWindow, loadHub, tempDir, orbRec, hubCtx, startMain, until, settled, chatEvents, answering, hubDoor, disk,
};
