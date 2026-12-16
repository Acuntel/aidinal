'use strict';
// Stand-ins for the main orb's tests (hub.js under plain Node): an Electron with a window that only records, hub.js
// loaded with it and with child_process refused, a shell context made of one temp folder, and the fake terminal
// (test/fixtures/main-term/pty.js) as ctx.pty, so its Claude Code is a stand-in that starts nothing. A test plays what
// Claude Code would write in the main orb's folder (session.json, events.jsonl, its transcript) through cc. Nothing
// here starts a program, shows a window or spends anything; every name is made up.
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { EventEmitter } = require('events');
const { createDoors } = require('../../../lib/doors');
const needsLib = require('../../../lib/needs');
const configLib = require('../../../lib/config');
const fakePty = require('../main-term/pty');
const F = require('../main-term/files');

const ROOT = path.join(__dirname, '..', '..', '..');
const SESSION = '00000000-0000-4000-8000-000000000001';
const T0 = 1767000000000;
const WAIT = 3000;
const BEAT_MS = 300;
const ENTER_MS = 600;

/** A window that records its bounds, its click-through and what it was asked to do. */
class FakeWindow extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
    this.ignore = [];
    this.sent = [];
    this.hidden = 0;
    this.visible = true;
    this.webContents = { send: (...a) => this.sent.push(a), isDestroyed: () => false };
  }
  static fromWebContents() { return null; }
  setIgnoreMouseEvents(on, o) { this.ignore.push([on, o]); }
  loadURL(u) { this.url = u; return Promise.resolve(); }
  showInactive() { this.shownInactive = true; this.visible = true; }
  show() { this.shown = true; this.visible = true; }
  hide() { this.hidden += 1; this.visible = false; }
  isVisible() { return this.visible; }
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

/** hub.js with Electron faked; a program it tried to start through child_process goes to start(file), which refuses. */
function loadHub(start = () => { throw new Error('The main orb starts no program but through its terminal.'); }, electron = FAKE_ELECTRON) {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-mo3-hub-'));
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
 * ctx.accounts.next; a door's caller is the window its stand-in sender names; pty is the fake terminal.
 */
function hubCtx(dir, { next = OFFER, pty = fakePty.create(), ...over } = {}) {
  const rec = { notices: [], sent: [], emitted: [], typed: [], marks: [], configs: [], notes: [] };
  const listeners = {};
  const S = {
    ROOT, cfg: require('../../../models.json'), orbs: new Map(), SMOKE: false, dataDir: dir, workdir: dir, tools: { claude: path.join(dir, 'claude.exe'), node: process.execPath },
    config: CONFIG, setConfig: c => { const v = configLib.validate(c); if (v.problems.length) throw new Error(v.problems[0]); rec.configs.push(v.config); S.config = v.config; },
    board: { file: path.join(dir, 'board.json'), read: () => ({ orbs: {}, inbox: {}, notes: [] }) },
    notice: line => rec.notices.push(line), problems: [],
    gate: { ok: () => true, refusal: () => '', results: () => [], recheck: () => true },
    generated: { settings: path.join(dir, 'claude-settings.json'), rules: path.join(dir, 'style.md'), hubRules: path.join(dir, 'hub.md') },
    icon: () => null, url: p => `http://127.0.0.1:1${p}`, prefs: {}, pty,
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

const mocked = new WeakSet();

/**
 * One main orb started in a temp folder and shown (as main.js does once the parts started), unless shown is false.
 * With timers (the default) the clock is the test's own (t.mock.timers), moved by cc.tick; pty null means no terminal.
 * cc plays Claude Code in the main orb's folder: ready() writes this start's session.json and lets a beat read it.
 */
function startMain(t, over = {}) {
  if (over.timers !== false && !mocked.has(t)) { t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: T0 }); mocked.add(t); }
  const dir = over.dir || tempDir(t);
  const prev = process.env.AIDINAL_HUB_KEEP;
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  t.after(() => { if (prev === undefined) delete process.env.AIDINAL_HUB_KEEP; else process.env.AIDINAL_HUB_KEEP = prev; });
  const pty = over.pty === null ? null : over.pty || fakePty.create();
  const { S, rec } = hubCtx(dir, { ...(over.next ? { next: over.next } : {}), pty, ...(over.ctx || {}) });
  const hub = loadHub()(S);
  t.after(() => { try { S.bus.emit('quit'); } catch { /* a test that quit already */ } });
  if (over.shown !== false) hub.show();
  const mainDir = path.join(dir, 'main-orb');
  const cc = {
    dir: mainDir,
    tick: ms => t.mock.timers.tick(ms),
    beat: () => t.mock.timers.tick(BEAT_MS),
    enter: () => t.mock.timers.tick(ENTER_MS),
    ready: (o = {}) => { F.session(mainDir, Date.now(), o); t.mock.timers.tick(BEAT_MS); },
    lines: (...evs) => F.lines(mainDir, ...evs),
    events: () => (fs.existsSync(path.join(mainDir, 'events.jsonl')) ? F.readLines(mainDir) : []),
    term: () => (pty && pty.spawned.length ? pty.last() : null),
    text: () => (pty && pty.spawned.length ? pty.last().text() : ''),
  };
  cc.tr = F.transcript(mainDir);
  return { dir, S, rec, hub, pty, cc };
}

const until = async (cond, what) => {
  const end = Date.now() + WAIT;
  for (;;) { const v = cond(); if (v) return v; if (Date.now() > end) throw new Error(`Waited for ${what}.`); await new Promise(r => setTimeout(r, 5)); }
};
const settled = () => new Promise(r => setImmediate(r));
const chatEvents = rec => rec.emitted.filter(e => e[0] === 'hub.chat').map(e => e[1]);
// A door as the main orb's own window calls it.
const hubDoor = (S, name, payload = null) => S.doors.run(name, payload, { kind: 'hub' });
const disk = dir => JSON.parse(fs.readFileSync(path.join(dir, 'hub.json'), 'utf8'));
const paste = words => `\x1b[200~${words}\x1b[201~`;

module.exports = {
  ROOT, SESSION, T0, CONFIG, FAKE_ELECTRON, opened, FakeWindow, loadHub, tempDir, orbRec, hubCtx, startMain, until, settled, chatEvents, hubDoor, disk, paste,
};
