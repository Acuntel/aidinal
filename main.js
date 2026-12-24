// Covort's desktop shell. The Covort home (app.html) leads with the main orb, lists the orbs now running, and starts new
// ones. Pick a model there and the home steps aside: that orb then lives on the desktop as its own small round window. Tap it and it opens into a square terminal
// (a rectangle once a corner is dragged) that runs the real Claude Code, the same program a terminal tab runs, so everything a tab can do works here.
// Later packages add to the shell through ctx instead of editing this file: parts in parts/, doors, pages, routes,
// menus, layouts and the bus. Every window comes from lib/windows.js.
'use strict';
const electron = require('electron');
const { app, BrowserWindow, ipcMain, Menu, Tray, screen, session, nativeImage, shell, clipboard } = electron;
const path = require('path');
const net = require('net');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const paths = require('./lib/paths');
const configLib = require('./lib/config');
const hookSettings = require('./lib/hook-settings');
const launch = require('./lib/launch');
const doctor = require('./lib/doctor');
const rulesFile = require('./lib/rules-file');
const atomic = require('./lib/atomic');
const windows = require('./lib/windows');
const placeLib = require('./lib/place');
const { createOrbSize } = require('./lib/orb-size');
const identity = require('./lib/orb-identity');
const { nameFor } = require('./lib/orb-name');
const parts = require('./lib/parts');
const { createDoors, createSender } = require('./lib/doors');
const termSizes = require('./lib/term-size');

const ROOT = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
const SMOKE = process.env.AIDINAL_SMOKE === '1';   // a hidden self-check: nothing is shown on screen
const BEAT_MS = 300;                       // how often each orb's state and session start are looked at
const READY_WAIT_MS = 20000;               // words wait this long for a session before the orb shows its terminal
const ENTER_AFTER_MS = 600;                // Enter follows typed words after this long
const SAVE_EVERY_MS = 15000;               // how often the open orbs are written down
const HUB_AFTER_MS = 900, RESTORE_AFTER_MS = 500, QUIT_WAIT_MS = 2500;
const DEFAULT_GRID = Object.freeze({ cols: 80, rows: 24 });
const QUIET_GRID = Object.freeze({ cols: 53, rows: 18 });   // a small orb's Claude Code, started before its page opens
const SESSION_FILE = 'session.json';       // written by the orb's SessionStart hook; one from this start means the orb is ready
const WORDS_WAIT = 'Press Enter to start Claude Code here. The words waiting for it are typed and sent once it is ready.';
const WORDS_DROPPED = 'The words that were waiting for Claude Code here were not sent.';
const PARTS_DIR = SMOKE && path.isAbsolute(String(process.env.AIDINAL_PARTS_DIR || '')) ? process.env.AIDINAL_PARTS_DIR : path.join(ROOT, 'parts');
let port = 0, token = '', picker = null, tray = null, pty = null, hub = null, quitting = false;
let loopback = null, closing = null;       // the server pages load from, and its closing once quit or a signal began it
const orbs = new Map();                    // orb key -> its rec; several orbs may run the same model
let seq = 0;
if (process.env.AIDINAL_USERDATA) app.setPath('userData', process.env.AIDINAL_USERDATA);   // a hidden self-check runs beside the real app, with its own settings
const DATA = app.getPath('userData');                      // this computer's own files: config, generated hook settings and rules, orb folders
const PREFS = path.join(DATA, 'orbs.json');
const asObject = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
let saved = asObject(atomic.readJson(PREFS, {}));          // where each model's orb was, and which orbs were open
const keep = () => { try { fs.writeFileSync(PREFS, JSON.stringify(saved)); } catch { } };
// Each model's place, its open size (w and h; size is the width, as older versions read it) and its pin.
const remember = r => { const s = placeLib.sidesOf(r); saved = { ...saved, [r.id]: { cx: r.cx, cy: r.cy, size: s.w, w: s.w, h: s.h, pin: !!r.pin } }; keep(); };

// This computer, read by prepare() once the single-instance lock is held: its config, the tools found on it, the work
// folder, and the hook settings and rules generated for orbs. The start gate checks again before each orb start and
// each main-orb message (gateNow), and a refused gate first looks for the tools again (lookAgain).
let config = configLib.validate({}).config, configReadOnly = false, tools = {}, work = { dir: '', created: false, problem: '' };
let generated = { settings: '', rules: '', hubRules: '' }, smokeClaude = '', claudeJson = null;
const startGate = doctor.createGate({ check: gateNow, lookAgain });

// The team board: what each orb was asked, what it did, and notes between them. hook.js reads and writes it too.
const BOARD = process.env.AIDINAL_BOARD_FILE || path.join(ROOT, 'board.json');
// Written when the person quits on purpose, so the watchdog leaves it closed. Tests point it at a temp file.
const STOPPED = process.env.AIDINAL_STOPPED_FILE || path.join(ROOT, 'stopped.flag');
function readBoard() {
  const b = asObject(atomic.readJson(BOARD, {}));
  return { ...b, orbs: asObject(b.orbs), inbox: asObject(b.inbox), notes: Array.isArray(b.notes) ? b.notes : [] };
}
function writeBoard(change) { const b = readBoard(); change(b); try { fs.writeFileSync(BOARD, JSON.stringify(b)); } catch { } }
// The board's orbs as ctx.board reads them, so a part that keeps the board elsewhere is read too.
function boardOrbs() { try { return asObject(asObject(ctx.board.read()).orbs); } catch { return {}; } }
// Only the local model you are using stays in memory, unless another open orb is running a different one.
async function unloadOthers(model) {
  try {
    const inUse = new Set([...orbs.values()].filter(o => o.term).map(o => modelOf(o.id).model)); inUse.add(model); if (cfg.cleaner) inUse.add(cfg.cleaner);   // the small speech tidy-up model stays
    const ps = await (await fetch(cfg.ollama + '/api/ps', { signal: AbortSignal.timeout(2000) })).json();
    for (const l of ps.models || []) if (!inUse.has(l.name)) fetch(cfg.ollama + '/api/generate', { method: 'POST', body: JSON.stringify({ model: l.name, keep_alive: 0 }) }).catch(() => { });
  } catch { }
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
const url = p => `http://127.0.0.1:${port}${p}`;
const prefs = { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true };
const icon = () => nativeImage.createFromPath(path.join(ROOT, 'aidinal.ico'));
const modelOf = id => cfg.models.find(x => x.id === id) || { id, name: id };

// The shell context parts reach the app through. Its tables (doors, pages, routes, menus, layouts, rules values,
// context sources) start empty and parts fill them; board, notice and the state seams start with today's behaviour.
const seams = { extendState: [], orbEnv: [], rulesFileFor: [], mcpConfigFor: [], shownState: null };
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const problem = line => { if (line && !ctx.problems.includes(line)) ctx.problems.push(line); };
const contextSources = parts.createList('context source');
const ctx = {
  ROOT, SMOKE, cfg, dataDir: DATA, orbs, url, prefs, icon,
  get config() { return config; }, get tools() { return tools; }, get workdir() { return work.dir; }, get generated() { return generated; },
  get configReadOnly() { return configReadOnly; },          // true: the settings file could not be read or copied, so nothing saves it this start
  get pty() { return pty; },                                // node-pty, for the main orb's terminal (lib/main-session.js through hub.js)
  problems: [], notices: [],
  notice: line => { if (line && !ctx.notices.includes(line)) ctx.notices.push(line); },
  // ok, refusal and results give the last check; recheck checks again now and says whether orbs may start.
  gate: { ok: () => startGate.ok(), refusal: () => startGate.refusal(), results: () => startGate.results(), recheck: () => doctor.canStartOrbs(startGate.run()) },
  bus: parts.createBus(problem),                           // orb-open, orb-closed, orb-ready, term-data, term-exit, phone-keys, status, quit
  // Who sets each orb's terminal size, the computer or a paired phone showing it, and the phone's keys into it (PT).
  termSize: termSizes.createTermSize({ report: problem }),
  doors: createDoors({ kindOf: x => kindOf(x), callerOf: sender => callerOf(sender) }),
  // send(target, name, payload): an event to pages; target is a window kind, a window, an orb's rec, or a list of them.
  send: createSender({ windowsOf: target => windowsOf(target), onRefuse: problem }),
  pages: parts.createPages(), http: parts.createHttp(), menus: { tray: [], orb: [] }, layouts: Object.create(null),
  openWindow, kindOf,
  // The state an orb shows: fn(rec, fromFile) gives its state word, or a promise of it. The last one given wins.
  shownState: fn => { if (typeof fn !== 'function') throw new Error('The shown state must be a function.'); seams.shownState = fn; },
  extendState: fn => { seams.extendState.push(fn); },
  stateExtras: rec => seams.extendState.reduce((all, fn) => {
    try { const x = fn(rec); return x && typeof x === 'object' ? { ...all, ...x } : all; }
    catch (e) { problem(`A part could not add its state for an orb (${why(e)}).`); return all; }
  }, {}),
  orbEnv: fn => { seams.orbEnv.push(fn); },
  rulesFileFor: fn => { seams.rulesFileFor.push(fn); },
  // fn(rec, or {hub: true} for the main orb) gives an MCP config file its Claude Code starts with, or ''.
  mcpConfigFor: fn => { seams.mcpConfigFor.push(fn); },
  mcpConfigs: who => mcpFor(who),
  rulesVars: rulesFile.createVars(),
  board: { file: BOARD, read: readBoard, write: writeBoard },
  context: { addSource: contextSources.add, sources: contextSources.all },
  openOrb, startTerm, stopTerm, restartTerm, typeWhenReady, openMock, place, showPicker, setConfig, flipToTerminal, rewriteRules: writeGenerated, hub: null,
};
ctx.doors.handle('app.ping', '*', () => 'pong');
ctx.doors.handle('orb.resize', ['orb'], (payload, caller) => orbSize.cornerDrag(caller && caller.rec, payload));

// ---------- windows: what kind each one is, and which orb it belongs to ----------
function hubWindow() { try { return ctx.hub && typeof ctx.hub.window === 'function' ? ctx.hub.window() : null; } catch { return null; } }
function winOf(x) {
  if (!x || typeof x !== 'object') return null;
  if (x.webContents) return x;
  try { return BrowserWindow.fromWebContents(x) || null; } catch { return null; }
}
/** The kind of a window or its page: the factory's tag, else 'hub' for the main orb's window, else null. */
function kindOf(x) {
  const tagged = windows.kindOf(x) || windows.kindOf(winOf(x));
  if (tagged) return tagged;
  const win = winOf(x), hw = hubWindow();
  return win && hw && win === hw ? 'hub' : null;
}
const recOf = win => (win ? [...orbs.values()].find(r => r.win === win) || null : null);
function callerOf(sender) { const win = winOf(sender); return { win, rec: recOf(win) }; }
const byWin = e => recOf(winOf(e && e.sender));
function windowsOf(target) {
  if (typeof target === 'string') return BrowserWindow.getAllWindows().filter(w => kindOf(w) === target);
  if (Array.isArray(target)) return target.flatMap(windowsOf);
  if (target && target.win) return [target.win];
  return target && target.webContents ? [target] : [];
}
const sendTo = (rec, channel, value) => { if (!rec.win.isDestroyed()) rec.win.webContents.send(channel, value); };
function bringUp(rec) { if (SMOKE || rec.win.isDestroyed()) return; if (rec.win.isMinimized()) rec.win.restore(); rec.win.show(); rec.win.focus(); }
function loading(what, promise) {
  Promise.resolve(promise).catch(e => { if (!/ERR_ABORTED/.test(String(e && e.message))) problem(`The ${what} could not load its page (${why(e)}).`); });
}

/**
 * A window for a part: made hidden by the factory with the app's preload, then loaded from a file or an app path.
 * With show, it appears once drawn, never in the self-check.
 * @param {{kind: string, file?: string, path?: string, opts?: object, show?: boolean}} spec
 * @returns {object} the window
 */
function openWindow({ kind, file, path: page, opts = {}, show = false } = {}) {
  if (!file === !page) throw new Error('A window opens either a file or an app page.');
  if (file && (typeof file !== 'string' || !path.isAbsolute(file))) throw new Error('A window file must be a full path.');
  if (page && (typeof page !== 'string' || !page.startsWith('/'))) throw new Error('An app page must start with a slash.');
  const given = asObject(opts);
  const base = { backgroundColor: '#090c0d', title: 'Covort', icon: icon(), autoHideMenuBar: true };
  const win = windows.makeWindow({ kind, smoke: SMOKE, electron, opts: { ...base, ...given, webPreferences: { ...asObject(given.webPreferences), ...prefs } } });
  loading(`${kind} window`, file ? win.loadFile(file) : win.loadURL(url(page)));
  if (show && !SMOKE) win.once('ready-to-show', () => win.show());
  return win;
}

// Everything orbs need on this computer, read at start. Each problem becomes one sentence in ctx.problems.
function prepare() {
  const loaded = configLib.load(DATA);
  config = loaded.config;
  configReadOnly = loaded.readOnly === true;
  loaded.problems.forEach(problem);
  tools = paths.findTools();
  if (loaded.created && !SMOKE) quietNotices();
  claudeJson = atomic.readJson(SMOKE ? path.join(process.env.AIDINAL_SMOKE_CLAUDE_CONFIG, '.claude.json') : path.join(os.homedir(), '.claude.json'), null);
}
function runGate() { for (const r of startGate.run()) if (!r.ok) (r.required ? problem : ctx.notice)(r.say); }

// The start gate as it is now: the work folder found again, doctor's checks, and every program and file the generated
// hook settings name, read back from disk. Orbs in the self-check never load user settings.
function gateNow() {
  const wd = paths.workdir(config, { create: !SMOKE });     // the self-check never makes a folder in the home folder
  if (wd.created) ctx.notice(`Covort made the work folder ${wd.dir} for orbs.`);
  work = wd;
  return doctor.checkGate({ root: ROOT, tools, workdir: work, claudeJson, userSettings: config.orb.userSettings !== false && !SMOKE,
    settings: atomic.readJson(generated.settings, null) });
}

// A refused gate looks for the tools again (claude update, a new install), and writes the hook settings again when
// the programs they name moved.
function lookAgain() {
  const before = JSON.stringify(tools);
  tools = paths.findTools();
  if (JSON.stringify(tools) !== before) writeGenerated();
}

// The self-check runs every Claude Code it starts against a temp folder of its own, with no sign-in from this
// computer: orbs and the main orb through launch, the server's own runs through this process's variables. The weekly
// use a page asks for comes from the accounts part's record (ctx.usage), which runs nothing.
function isolateSmoke() {
  if (!launch.smokeClaudeDir(process.env)) {
    smokeClaude = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-claude-'));
    process.env.AIDINAL_SMOKE_CLAUDE_CONFIG = smokeClaude;
  }
  process.env.CLAUDE_CONFIG_DIR = process.env.AIDINAL_SMOKE_CLAUDE_CONFIG;
  for (const k of launch.signInVars(process.env)) delete process.env[k];
}

// The person's own notice hooks stay quiet inside orbs. On a new computer, claude-notify.mjs is told to print instead
// of showing (CLAUDE_NOTIFY_DRY=1 in orb.env), and any other hook that also runs inside orbs is named once.
function quietNotices() {
  if (!config.orb.userSettings) return;
  const found = doctor.noticeHooks(atomic.readJson(path.join(os.homedir(), '.claude', 'settings.json'), null));
  if (Object.keys(found.env).length) {
    try { config = configLib.set(config, 'orb.env', { ...config.orb.env, ...found.env }); configLib.save(DATA, config); }
    catch (e) { problem(`Covort could not save the setting that keeps your notice hooks quiet in orbs (${why(e)}).`); }
  }
  const said = doctor.hooksNotice(found.unknown);
  if (said) ctx.notice(said);
}

/**
 * Saves new settings for this computer and uses them from now on: the next orb start and gate check read them, the
 * hook settings and rules are written again, and the bus hears 'config'. Refused with a sentence when the settings
 * file could not be read at start, or when a setting is not valid; nothing changes then.
 * @param {object} next the whole config, as ctx.config gives it
 * @returns {object} the config now in use
 */
function setConfig(next) {
  if (configReadOnly) throw new Error('Covort could not read your settings file when it started, so it saves no settings until it starts again.');
  const checked = configLib.validate(next);
  // 'The setting workdir was not valid, so it is back to its default.' becomes '..., so the settings were not saved.'
  const reason = checked.problems.length ? checked.problems[0].replace(/, so [^,]*\.$/, '').replace(/\.$/, '') : '';
  if (reason) throw new Error(`${reason}, so the settings were not saved.`);
  try { configLib.save(DATA, checked.config); } catch (e) { throw new Error(`Covort could not save your settings (${why(e)}).`); }
  config = checked.config;
  writeGenerated();
  ctx.bus.emit('config', config);
  return config;
}

// The hook settings and rules orbs and the main orb start with, written into userData at each start, after the parts
// have added their rules values, and again when the settings change.
function writeGenerated() {
  try {
    const settings = hookSettings.write(DATA, hookSettings.build({ root: ROOT, tools, dataDir: DATA, config, smoke: SMOKE }));
    const vars = { WORKSPACE_CONTEXT: '', PERSONAL_CONTEXT: '', ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: config.person.name, root: ROOT }) };   // parts fill the two (CTP, CTW)
    const rules = name => rulesFile.write(DATA, name, rulesFile.build({ template: fs.readFileSync(path.join(ROOT, name), 'utf8'), vars }));
    generated = { settings, rules: rules('style.md'), hubRules: rules('hub.md') };
  } catch (e) {
    problem(`Covort could not write the hook settings and rules for orbs (${why(e)}).`);
  }
}

// The rules file an orb starts with: the first one a part gives for it, else the generated style.md.
function rulesFor(rec) {
  for (const fn of seams.rulesFileFor) {
    try { const f = fn(rec); if (typeof f === 'string' && f) return f; } catch (e) { problem(`A part could not give the rules for an orb (${why(e)}).`); }
  }
  return generated.rules;
}

// The MCP config files an orb's (or the main orb's) Claude Code starts with: each one a part gives for it.
function mcpFor(who) {
  return seams.mcpConfigFor.flatMap(fn => {
    try { const f = fn(who); return typeof f === 'string' && f ? [f] : []; } catch (e) { problem(`A part could not give an orb its MCP servers (${why(e)}).`); return []; }
  });
}

// The Covort home: one window, shown again wherever it was left. It opens at the start, from the tray icon, from the main
// orb's Home button and from an orb's menu; picking a model only hides it.
function showPicker() {
  if (picker && !picker.isDestroyed()) { if (!SMOKE) { if (picker.isMinimized()) picker.restore(); picker.show(); picker.focus(); } return picker; }
  picker = openWindow({ kind: 'picker', path: '/?pick', show: true, opts: { width: 1180, height: 720, minWidth: 760, minHeight: 520 } });
  picker.on('closed', () => { picker = null; });
  return picker;
}

// Where a new orb goes and how big it opens: given, else where this model's orb was last (unless one is already open),
// else the middle of the screen, a little further along for each orb already open. It opens at this model's last size
// ({w, h}; an old size is a square), else a 540 square. That size is kept as it was left: the display the orb opens on
// fits it each time it opens (lib/place.js shownSides), so a smaller display never shrinks what is remembered.
function orbPlace(id, opt) {
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const was = asObject(saved[id]), twin = [...orbs.values()].some(o => o.id === id), n = orbs.size;
  const pick = (given, before, fallback) => (Number.isFinite(given) ? given : Number.isFinite(before) && !twin ? before : fallback);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  return {
    sides: placeLib.sidesFrom(was), pin: !!was.pin,
    cx: clamp(pick(opt.cx, was.cx, wa.x + wa.width / 2 + n * 44), wa.x + 60, wa.x + wa.width - 60),
    cy: clamp(pick(opt.cy, was.cy, wa.y + wa.height / 2 + n * 26), wa.y + 60, wa.y + wa.height - 60),
  };
}

function orbWindow(id, at, opt) {
  const small = placeLib.SMALL;
  const win = windows.makeWindow({ kind: 'orb', smoke: SMOKE, electron, opts: {
    x: Math.round(at.cx - small.w / 2), y: Math.round(at.cy - small.h / 2), width: small.w, height: small.h, frame: false, transparent: true,
    backgroundColor: '#00000000', hasShadow: false, resizable: false, maximizable: false, minimizable: true, fullscreenable: false, alwaysOnTop: at.pin,
    skipTaskbar: false, title: modelOf(id).full || 'Covort', icon: icon(), webPreferences: prefs } });
  // An orb is an ordinary window: other windows can cover it. The star pins it above everything.
  if (at.pin) win.setAlwaysOnTop(true, 'floating');
  // A newly picked orb arrives the way a new terminal tab does: open, in front, and ready to type in.
  // An orb brought back after a restart returns quietly as a small orb, without taking the screen.
  loading('orb', win.loadURL(url('/orb?id=' + encodeURIComponent(id) + (opt.quiet ? '' : '&open'))));
  win.once('ready-to-show', () => { if (SMOKE) return; if (opt.quiet) { win.showInactive(); return; } win.show(); win.moveTop(); win.focus(); });
  return win;
}

function openOrb(id, opt = {}) {
  // Every orb has its own id and folder in userData; an orb brought back keeps both. They are made before the window,
  // so an id that cannot be made never leaves a window behind.
  const orbId = paths.isOrbId(opt.orbId) ? opt.orbId : paths.newOrbId(config.computer || 'pc'), dir = paths.orbDir(DATA, orbId);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { problem(`Covort could not make the folder for an orb (${why(e)}).`); }
  const at = orbPlace(id, opt);
  const win = orbWindow(id, at, opt);
  // Its own glass colour and number, the lowest free ones or those it was saved with (lib/orb-identity.js), kept for its
  // life; while nothing names it, it is called by its model and number ("Fable 1").
  const key = id + '#' + (++seq), own = identity.assign([...orbs.values()], id, opt);
  const rec = { win, id, key, orbId, dir, sides: at.sides, size: at.sides.w, pin: at.pin, name: '', ...own, boardName: nameFor({ model: modelOf(id), number: own.number }), mode: 'small', term: null,
    session: typeof opt.session === 'string' ? opt.session : '', cx: at.cx, cy: at.cy,
    stateSeen: '', ready: false, queued: [], queuedAt: 0, startedAt: 0, sessionAt: 0, held: null };
  orbs.set(key, rec);
  // A paired phone reaches its terminal through this door (lib/term-size.js); the window focused takes the size back.
  // The keys it typed are heard (phone-keys), so words a phone leaves unsent in the prompt hold a restart or a /model.
  rec.sizeOff = ctx.termSize.attach(termSizes.keyOf(rec), termSizes.orbDoor(rec, gridOf, keys => ctx.bus.emit('phone-keys', rec, keys)));
  win.on('focus', () => ctx.termSize.used(termSizes.keyOf(rec)));
  // Each beat looks at what Claude Code's hooks say it is doing, and whether its session has started.
  rec.watch = setInterval(() => beat(rec), BEAT_MS);
  win.on('close', () => { remember(rec); });
  win.on('closed', () => orbClosed(rec));
  ctx.bus.emit('orb-open', rec);
  // Words sent here by voice from another orb are typed in once Claude Code is ready. They are not sent for you.
  if (opt.pending) typeWhenReady(rec, String(opt.pending) + ' ');
  // It was in the middle of a job when the computer stopped: pick the same conversation back up and carry on. The words
  // are for this start only; a refused one leaves the orb to its person.
  if (opt.wasWorking && rec.session && !startTerm(rec, QUIET_GRID.cols, QUIET_GRID.rows, { mayHold: true })) typeWhenReady(rec, 'Continue where you left off.', { enter: true });
  return rec;
}

function orbClosed(rec) {
  clearInterval(rec.watch);
  if (rec.sizeOff) rec.sizeOff();
  stopTerm(rec, { quiet: true });
  orbs.delete(rec.key);
  ctx.board.write(b => { delete b.orbs[rec.key]; delete b.inbox[rec.key]; });
  ctx.bus.emit('orb-closed', rec);
  if (!quitting) saveOpen();
}

// The board's session for an orb, from its last prompt, wins unless the orb's own SessionStart came later, as after
// /clear or /resume in the orb.
const boardSessionWins = (r, o) => typeof o.session === 'string' && o.session !== '' && (!r.sessionAt || Number(o.at) >= r.sessionAt);
// Which orbs are open, and the conversation each one is in, so a restart or a crash can bring them back.
function saveOpen() {
  const b = boardOrbs();
  const open = [...orbs.values()].map(r => {
    const o = asObject(b[r.key]);
    if (boardSessionWins(r, o)) r.session = o.session;
    return { id: r.id, orbId: r.orbId, session: r.session || '', cx: r.cx, cy: r.cy, working: o.status === 'working', slot: r.slot, number: r.number };
  });
  saved = { ...saved, open };
  keep();
}
// The orbs written down at the last stop that can come back: known models only, from any version of orbs.json.
function reopenable() {
  return (Array.isArray(saved.open) ? saved.open : []).filter(o => o && typeof o === 'object' && cfg.models.some(m => m.id === o.id))
    .map(o => ({ id: o.id, quiet: true, orbId: o.orbId, session: typeof o.session === 'string' ? o.session : '', cx: o.cx, cy: o.cy, wasWorking: o.working === true,
      slot: o.slot, number: o.number }));   // its colour and number come back with it (lib/orb-identity.js checks them)
}

// Open or fold an orb around its own middle, in the bounds lib/place.js gives its mode. A part's layout that fails is
// reported once, and the orb takes today's bounds instead.
const areaAt = rec => screen.getDisplayNearestPoint({ x: Math.round(rec.cx), y: Math.round(rec.cy) }).workArea;
function place(rec) {
  const area = areaAt(rec);
  let b;
  try { b = placeLib.bounds(rec, area, ctx.layouts); }
  catch (e) { problem(e.message); b = placeLib.bounds({ ...rec, mode: rec.mode === 'open' ? 'open' : 'small' }, area); }
  rec.win.setBounds(b);
  return b;
}

// ---------- the beat: the state an orb shows, its session start, and words waiting for it ----------
function beat(rec) {
  if (rec.win.isDestroyed()) return;
  checkSession(rec);
  showTerminalIfStuck(rec);
  showState(rec);
}

// The session this start's SessionStart hook wrote in session.json (formats.md), as {session, at}, or null while there
// is none. A file from before this start never counts: a stopped start's hook may write it late, and another program
// may keep it from being removed.
function sessionOf(rec) {
  const s = asObject(atomic.readJson(path.join(rec.dir, SESSION_FILE), null));
  const at = Number(s.at);
  if (s.v !== 1 || !Number.isFinite(at) || at < rec.startedAt) return null;
  return { session: typeof s.session === 'string' ? s.session : '', at };
}

// The orb is ready once its SessionStart hook has run for this start, and the words waiting for it are then typed. A
// later SessionStart (/clear or /resume in the orb) moves it to the session it names, without another orb-ready.
function checkSession(rec) {
  if (!rec.term) return;
  const s = sessionOf(rec);
  if (!s || (rec.ready && s.at <= rec.sessionAt)) return;
  rec.sessionAt = s.at;
  if (s.session) rec.session = s.session;
  if (rec.ready) return;
  rec.ready = true;
  ctx.bus.emit('orb-ready', rec);
  typeNext(rec);
}

// Opens the orb to its terminal by itself. It never takes the keyboard from where the person is typing (the mode door
// focuses only an open the person asked for), since Enter there could pick an answer to Claude Code's question.
function flipToTerminal(rec) {
  rec.view = 'terminal';
  rec.autoOpen = rec.mode !== 'open';
  sendTo(rec, 'orb-open');
}

// No session 20 s after Claude Code started (or after the words came, if later): it is waiting on a question, a
// sign-in or a picker. The orb opens in Terminal so the person can answer, and the words stay queued.
function showTerminalIfStuck(rec) {
  if (rec.ready || !rec.term || !rec.queued.length || rec.flipped) return;
  if (Date.now() < Math.max(rec.startedAt, rec.queuedAt) + READY_WAIT_MS) return;
  rec.flipped = true;
  flipToTerminal(rec);
}

// Orbs no longer write a state file; the state an orb shows comes from the part that gives it (ctx.shownState), and
// is empty until one does. fromFile stays in the call for parts that still ask for it.
const noState = () => Promise.resolve('');
function showState(rec) {
  if (rec.reading) return;
  rec.reading = true;
  const shown = seams.shownState || noState;
  Promise.resolve().then(() => shown(rec, noState)).then(text => {
    rec.reading = false;
    if (typeof text !== 'string' || !text || text === rec.stateSeen || rec.win.isDestroyed()) return;
    rec.stateSeen = text;
    const word = text.split(' ')[0];
    sendTo(rec, 'orb-state', word);
    ctx.bus.emit('status', rec, word);
  }, e => { rec.reading = false; problem(`A part could not give the state an orb shows (${why(e)}).`); });
}

/**
 * Types words into an orb's Claude Code once its session has started (session.json), never on a timer. With enter,
 * Enter follows 600 ms later. Words wait in order for the start that is running, or for the next one when none is; a
 * restart keeps them, and an exit, a stop or a refused start drops them. Words with Enter for an orb whose Claude Code
 * is not running open it to its terminal (waitForStart).
 * @param {object} rec the orb
 * @param {string} words
 * @param {{enter?: boolean}} [opts]
 * @returns {'typed'|'queued'|'closed'}
 */
function typeWhenReady(rec, words, { enter = false } = {}) {
  if (!rec || !orbs.has(rec.key) || rec.win.isDestroyed()) return 'closed';
  const text = words === undefined || words === null ? '' : String(words);
  if (!text && !enter) return rec.ready && rec.term ? 'typed' : 'queued';
  rec.queued = [...rec.queued, { words: text, enter: !!enter }];
  if (!rec.queuedAt) rec.queuedAt = Date.now();
  if (typeNext(rec)) return 'typed';
  if (enter && !rec.term && !rec.held) waitForStart(rec);
  return 'queued';
}

// The orb opens to its terminal for the words waiting for its Claude Code. A small orb's page starts Claude Code as it
// opens. An open one starts it on Enter, so its terminal asks for that; a small one never does, since Enter pressed
// once Claude Code has started by itself would answer its first question.
function waitForStart(rec) {
  if (rec.mode === 'open') sendTo(rec, 'term-data', `\r\n${WORDS_WAIT}\r\n`);
  flipToTerminal(rec);
}

// Words never outlive the start they were queued for: when it ends or is refused they are dropped, and with tell the
// orb's terminal says so.
function dropWords(rec, tell) {
  if (!rec.queued.length) return;
  Object.assign(rec, { queued: [], queuedAt: 0 });
  if (tell) sendTo(rec, 'term-data', `\r\n${WORDS_DROPPED}\r\n`);
}

function typeNext(rec) {
  if (rec.typing || !rec.ready || !rec.term || !rec.queued.length) return false;
  const [item, ...rest] = rec.queued, term = rec.term;
  rec.queued = rest;
  if (!rest.length) rec.queuedAt = 0;
  if (item.words) term.write(item.words);
  if (!item.enter) { typeNext(rec); return true; }
  rec.typing = true;
  setTimeout(() => { rec.typing = false; if (rec.term === term) term.write('\r'); typeNext(rec); }, ENTER_AFTER_MS);
  return true;
}

// ---------- Claude Code in the orb ----------
const gridOf = (cols, rows) => ({
  cols: Number.isFinite(cols) ? Math.max(20, Math.round(cols)) : DEFAULT_GRID.cols,
  rows: Number.isFinite(rows) ? Math.max(6, Math.round(rows)) : DEFAULT_GRID.rows,
});

// A refusal ends the start as an exit does, so pressing Enter in the orb tries again; the words waiting for it go.
function refuseTerm(rec, say) {
  sendTo(rec, 'term-data', '\r\n' + say + '\r\n');
  dropWords(rec, true); rec.held = null;                   // a held start that is refused waits no more
  problem(say);
  sendTo(rec, 'term-exit', 0);
  return say;
}

// The session.json an earlier start left goes, so that only this start's SessionStart writes one. A file another
// program holds stays and is named once; being older than this start, it never counts (sessionOf).
function clearSession(rec) {
  try { fs.rmSync(path.join(rec.dir, SESSION_FILE), { force: true }); }
  catch (e) { problem(`Covort could not remove the session file an earlier start of ${rec.boardName} left (${why(e)}).`); }
}

/**
 * Starts the real Claude Code in an orb, the way a terminal tab starts it, once the start gate, checked again now, has
 * passed. One already running is only resized. With mayHold, a fresh start waits while memory is low (ctx.memory,
 * parts/45-memory.js): rec.held keeps its size and words until it is admitted or the person presses Enter.
 * @returns {string} '' when Claude Code runs or waits for memory, else the sentence its start was refused with
 */
function startTerm(rec, cols, rows, { mayHold = false } = {}) {
  const grid = gridOf(cols, rows);
  if (rec.term) { try { rec.term.resize(grid.cols, grid.rows); } catch { } rec.grid = grid; return ''; }
  if (mayHold && rec.held) return ''; const memory = mayHold && ctx.memory ? ctx.memory.admitOrb(rec) : null;   // held: only Enter starts it
  if (memory && memory.ok === false) { rec.held = { ...grid, at: Date.now(), say: String(memory.say || '') }; ctx.bus.emit('orb-held', rec); return ''; }
  if (!doctor.canStartOrbs(startGate.run())) return refuseTerm(rec, startGate.refusal());
  const spec = launch.spawnSpec({ model: rec.id, cfg, config, tools, rec, workdir: work.dir, smoke: SMOKE,
    files: { settings: generated.settings, rules: rulesFor(rec), board: BOARD, data: DATA, mcp: mcpFor(rec) }, extraEnv: launch.envFrom(seams.orbEnv, rec, problem) });
  if (spec.error) return refuseTerm(rec, spec.error);
  rec.triedResume = true;                                    // the saved conversation is tried once
  const m = modelOf(rec.id);
  if (m.kind === 'local') unloadOthers(m.model);
  clearSession(rec);
  const startedAt = Date.now();                              // a session.json from before this moment never counts
  let term;
  try {
    term = pty.spawn(spec.file, spec.args, { name: 'xterm-256color', cols: grid.cols, rows: grid.rows, cwd: spec.cwd, env: spec.env });
  } catch (e) { return refuseTerm(rec, `Covort could not start Claude Code (${why(e)}).`); }
  Object.assign(rec, { term, grid, ready: false, flipped: false, startedAt, sessionAt: 0, held: null });
  const titles = windows.createTitleFilter();               // a console's own title names its program; the orb's name never does
  term.onData(d => termData(rec, term, titles(d)));
  term.onExit(e => termExit(rec, term, e));
  return '';
}
function termData(rec, term, out) {
  if (rec.term !== term || !out) return;
  sendTo(rec, 'term-data', out);
  ctx.bus.emit('term-data', rec, out);
}
// Claude Code ended by itself (a stop or a restart takes rec.term first): the words waiting for this start go too.
function termExit(rec, term, e) {
  if (rec.term !== term) return;
  Object.assign(rec, { term: null, ready: false });
  dropWords(rec, true);
  sendTo(rec, 'term-exit', 0);
  ctx.bus.emit('term-exit', rec, e && Number.isFinite(e.exitCode) ? e.exitCode : null);
}

/**
 * Stops an orb's Claude Code, and the words waiting for it are dropped. The page hears that it ended unless quiet.
 * @returns {boolean} whether one was running
 */
function stopTerm(rec, { quiet = false } = {}) {
  const term = rec && rec.term;
  if (!term && rec && rec.held) { rec.held = null; dropWords(rec, !quiet); ctx.bus.emit('orb-held', rec); }   // a held start is called off
  if (!term) return false;
  Object.assign(rec, { term: null, ready: false });
  try { term.kill(); } catch { }
  dropWords(rec, !quiet);
  if (!quiet) { sendTo(rec, 'term-exit', 0); ctx.bus.emit('term-exit', rec, null); }
  return true;
}

/**
 * Starts an orb's Claude Code again in the same conversation, at the same size; words waiting for it wait for the new
 * start.
 * @returns {boolean} whether it is running again
 */
function restartTerm(rec) {
  if (!rec || !orbs.has(rec.key) || rec.win.isDestroyed() || rec.held) return false;   // a held start waits for memory or Enter
  const grid = rec.grid || DEFAULT_GRID, waiting = { queued: rec.queued, queuedAt: rec.queuedAt };
  stopTerm(rec, { quiet: true });
  Object.assign(rec, waiting, { triedResume: false });
  startTerm(rec, grid.cols, grid.rows);
  return !!rec.term;
}

// The last mock an orb made (hook.js notes every page it writes). A double-click on the orb opens it.
function openMock(rec) {
  const f = String(asObject(boardOrbs()[rec.key]).mock || '');
  if (!f || !fs.existsSync(f)) return '';
  if (!SMOKE) shell.openPath(f); return f;
}

function setPin(rec, on) { rec.pin = !!on; rec.win.setAlwaysOnTop(rec.pin, 'floating'); remember(rec); if (!rec.win.isDestroyed()) rec.win.webContents.send('orb-pin', rec.pin); }

// An open orb's size: square by default, a rectangle once a corner is dragged (the orb.resize door), and the menu's
// bigger, smaller and square (lib/orb-size.js).
const orbSize = createOrbSize({ place: rec => place(rec), remember: rec => remember(rec), areaAt: rec => areaAt(rec) });
const modeFor = mode => (mode === 'open' || mode === 'small' ? mode : typeof mode === 'string' && typeof ctx.layouts[mode] === 'function' ? mode : 'small');

// ---------- menus: today's items, then the ones parts add to ctx.menus ----------
function menuItem(item, rec) {
  const ask = (fn, fallback) => { try { return typeof fn === 'function' ? !!fn(rec) : fallback; } catch { return fallback; } };
  const box = typeof item.checked === 'function' ? { type: 'checkbox', checked: ask(item.checked, false) } : {};
  return { label: item.label.slice(0, 80), enabled: ask(item.enabled, true), ...box,
    click: () => { try { item.click(rec); } catch (e) { problem(`The menu item ${item.label} could not run (${why(e)}).`); } } };
}
function partItems(list, rec) {
  const good = item => item && typeof item === 'object' && typeof item.label === 'string' && item.label.trim() && typeof item.click === 'function';
  const items = Array.isArray(list) ? list : [];
  if (items.some(i => !good(i))) problem('A part added a menu item without a label and a click function, so it is left out.');
  return items.filter(good).map(item => menuItem(item, rec));
}
const separator = () => ({ type: 'separator' });
function orbMenu(r) {
  const added = partItems(ctx.menus.orb, r);
  return [
    { label: 'Keep on top of other windows', type: 'checkbox', checked: r.pin, click: () => setPin(r, !r.pin) },
    { label: 'Minimize to the taskbar', click: () => { if (!r.win.isDestroyed()) r.win.minimize(); } },
    separator(),
    ...orbSize.sizeItems(r),
    ...(added.length ? [separator(), ...added] : []),
    separator(),
    { label: 'Open another model', click: showPicker },
    { label: 'Close this orb', click: () => { if (!r.win.isDestroyed()) r.win.close(); } },
    separator(),
    { label: 'Quit Covort', click: quit },
  ];
}
// The tray lists every orb that is running, so a minimized or covered one is one click away.
function trayMenu() {
  const running = [...orbs.values()].map(o => ({ label: (o.name || modelOf(o.id).full || o.id) + (o.win.isMinimized() ? '  (minimized)' : ''), click: () => bringUp(o) }));
  const added = partItems(ctx.menus.tray, null);
  return Menu.buildFromTemplate([...running, ...(orbs.size ? [separator()] : []), ...(added.length ? [...added, separator()] : []),
    { label: 'Show the main orb', click: () => hub.show() }, { label: 'Open the Covort home', click: showPicker }, separator(), { label: 'Quit Covort', click: quit }]);
}

// ---------- what pages ask the shell (the doors in lib/doors.js are the way for new ones) ----------
const isNum = v => typeof v === 'number' && Number.isFinite(v);
ipcMain.on('pick', (e, id) => { if (!cfg.models.some(m => m.id === id)) return; openOrb(id); if (picker && !picker.isDestroyed()) picker.hide(); });
ipcMain.on('move', (e, dx, dy) => { const r = byWin(e); if (!r || !isNum(dx) || !isNum(dy)) return; r.cx += dx; r.cy += dy; const b = r.win.getBounds(); r.win.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height }); });
ipcMain.on('settle', e => { const r = byWin(e); if (!r) return; const b = r.win.getBounds(); r.cx = b.x + b.width / 2; r.cy = b.y + b.height / 2; remember(r); });
// Answers the glass's width in pixels. An orb takes the keyboard only as it opens because the person asked: never when
// it opened by itself (flipToTerminal), and not again while it stays open (each resize asks for open again).
ipcMain.handle('mode', (e, mode) => {
  const r = byWin(e); if (!r) return 0;
  const next = modeFor(mode), asked = next === 'open' && r.mode !== 'open' && !r.autoOpen;
  r.autoOpen = false;
  r.mode = next; place(r);
  if (asked && !SMOKE) r.win.focus();
  return placeLib.glassWidth(r, areaAt(r));
});
ipcMain.on('picker', () => showPicker());
// "Sonnet, check the login page" said into any orb goes to the Sonnet orb, opening one if there is none. The words
// are typed once that orb's Claude Code is ready.
ipcMain.handle('route', (e, id, text) => {
  const from = byWin(e), m = cfg.models.find(x => x.id === id); if (!m) return '';
  const words = text === undefined || text === null ? '' : String(text);
  const r = [...orbs.values()].find(o => o.id === id && o !== from);
  if (!r) { openOrb(id, { pending: words }); return m.name; }
  typeWhenReady(r, words + ' ');
  bringUp(r);
  sendTo(r, 'orb-open');
  return m.name;
});
ipcMain.handle('pin', (e, on) => { const r = byWin(e); if (!r) return false; if (typeof on === 'boolean') setPin(r, on); return r.pin; });
ipcMain.on('minimize', e => { const r = byWin(e); if (r && !r.win.isDestroyed()) r.win.minimize(); });
ipcMain.on('title', (e, t) => { const r = byWin(e); if (!r || r.win.isDestroyed()) return; r.name = windows.cleanTitle(t); r.win.setTitle(r.name || 'Covort'); });
ipcMain.on('close', e => { const r = byWin(e); if (r && !r.win.isDestroyed()) r.win.close(); });
ipcMain.on('through', (e, on) => { const r = byWin(e); if (r && !r.win.isDestroyed()) r.win.setIgnoreMouseEvents(!!on, { forward: true }); });
// The orb's own page: its size is the computer's (a paired phone showing it gives it back), and keys typed there take
// the size back from a phone, unless they are only its terminal's own answers to Claude Code (lib/term-size.js).
const computerSize = (r, cols, rows) => { if (!ctx.termSize.computer(termSizes.keyOf(r), gridOf(cols, rows))) termSizes.orbDoor(r, gridOf).resize(cols, rows); };
// Its first start may wait for memory; a second term-start while it waits is the person's Enter, and starts it anyway.
ipcMain.on('term-start', (e, cols, rows) => { const r = byWin(e); if (!r) return; if (r.term) computerSize(r, cols, rows); else startTerm(r, cols, rows, { mayHold: !r.startedAt && !r.held }); });
ipcMain.on('term-write', (e, data) => { const r = byWin(e); if (!r || !r.term) return; const keys = String(data); ctx.termSize.used(termSizes.keyOf(r), keys); r.term.write(keys); });
ipcMain.on('term-resize', (e, cols, rows) => { const r = byWin(e); if (r && r.term) computerSize(r, cols, rows); });
ipcMain.on('seen', e => { const r = byWin(e); if (r) r.ack = r.stateSeen; });
ipcMain.handle('mock', e => { const r = byWin(e); if (!r) return ''; r.ack = r.stateSeen; return openMock(r); });
ipcMain.handle('clip', () => ({ text: clipboard.readText(), image: !clipboard.readImage().isEmpty() }));
ipcMain.on('copy', (e, text) => clipboard.writeText(String(text)));
ipcMain.on('menu', e => { const r = byWin(e); if (r) Menu.buildFromTemplate(orbMenu(r)).popup({ window: r.win }); });

function quit() {
  quitting = true; saveOpen();
  if (!SMOKE) { try { fs.writeFileSync(STOPPED, new Date().toISOString()); } catch { } }
  for (const r of orbs.values()) stopTerm(r, { quiet: true });
  ctx.bus.emit('quit');
  // The self-check's own temp Claude Code folder goes before the app ends.
  if (smokeClaude) { try { fs.rmSync(smokeClaude, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { } }
  // The server closes (voice.json goes with it), whatever else cleans up on SIGINT runs, and then the app ends.
  closeServer();
  process.emit('SIGINT'); setTimeout(() => app.exit(0), QUIT_WAIT_MS);
}

// The loopback server every page loads from (server.js), on this start's port and token. Dictation engines find it
// through voice.json; the self-check writes that only where it is told to. One that cannot start is named in ctx.problems.
async function startServer() {
  try {
    loopback = await require('./server.js').start(ctx, { port, token, windows: () => BrowserWindow.getAllWindows(),
      focused: () => BrowserWindow.getFocusedWindow(), ...(SMOKE ? { voiceFile: String(process.env.AIDINAL_VOICE_FILE || '') } : {}) });
    port = loopback.port;
    process.on('SIGINT', endOnSignal); process.on('SIGTERM', endOnSignal);
  } catch (e) {
    problem(`Covort could not start the server its pages load from (${why(e)}).`);
  }
}
const closeServer = () => { if (!closing) closing = loopback ? loopback.close().catch(() => { }) : Promise.resolve(); return closing; };
// Ctrl+C or a shutdown, as well as quit: the server closes first, then the app ends, and it ends anyway after a while.
function endOnSignal() { closeServer().then(() => app.exit(0)); setTimeout(() => app.exit(0), QUIT_WAIT_MS); }

// This app may use the microphone (hold to talk). Nothing else is granted, and pages never open other windows.
function guardPages() {
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && wc.getURL().startsWith(url('/'))));
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => permission === 'media' && String(origin).startsWith(`http://127.0.0.1:${port}`));
  app.on('web-contents-created', (e, wc) => {
    wc.setWindowOpenHandler(({ url: u }) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); return { action: 'deny' }; });
    wc.on('will-navigate', (ev, u) => { if (!u.startsWith(url('/'))) ev.preventDefault(); });
  });
}

// The parts start after the hub, so they can reach it; one that fails is named in ctx.problems.
function startParts() { for (const f of parts.loadParts(PARTS_DIR, ctx, problem).failed) problem(f.error); }

// The hidden self-check: the steps in smoke/steps, run by smoke/index.js with this ctx, then the app quits.
async function runSmoke() {
  try {
    await require('./smoke').run(Object.assign(Object.create(ctx), { electron, kindOf }));
  } catch (e) {
    process.stderr.write(`The self-check could not run: ${why(e)}.\n`);
  }
  quit();
}

// Covort stays in the tray by the clock: a click on its icon brings the home back, and a right-click lists the orbs.
function startTray() {
  tray = new Tray(icon()); tray.setToolTip('Covort');
  tray.on('right-click', () => tray.popUpContextMenu(trayMenu()));
  tray.on('click', () => showPicker());
  try { fs.unlinkSync(STOPPED); } catch { }
  setInterval(() => { if (!quitting) saveOpen(); }, SAVE_EVERY_MS);
  setTimeout(() => hub.show(), HUB_AFTER_MS);                // the main orb is always there, in the middle
  // Bring back the orbs that were open when Covort last stopped, and open the home beside them unless this is a quiet start.
  const again = reopenable();
  setTimeout(() => { again.forEach(o => openOrb(o.id, o)); if (!process.argv.includes('--background')) showPicker(); }, RESTORE_AFTER_MS);
}

async function start() {
  pty = require('node-pty');
  if (SMOKE) isolateSmoke();                                 // before anything can start Claude Code
  prepare();                                                 // config, tools and the work folder's trust
  ctx.board.write(b => { b.orbs = {}; b.inbox = {}; b.notes = b.notes.slice(-10); });   // a fresh start: no orbs are running yet
  port = await freePort(); token = crypto.randomBytes(18).toString('hex');
  await startServer();                                       // the pages, their state and events, parts' routes, the word feed
  process.env.AIDINAL_PORT = String(port); process.env.AIDINAL_TOKEN = token;   // the main orb's hubctl.js reaches the server with these
  hub = ctx.hub = require('./hub.js')(ctx);                  // the main orb
  guardPages();
  ctx.doors.attach(ipcMain);
  startParts();
  writeGenerated();                                          // after the parts, so the rules values they added are known
  runGate();
  if (SMOKE) return runSmoke();
  return startTray();
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (e, argv) => { if (!argv.includes('--background')) showPicker(); });
  app.on('window-all-closed', () => { });
  app.whenReady().then(start).catch(e => {
    process.stderr.write(`Covort could not start: ${why(e)}.\n`);
    if (SMOKE) app.exit(1);
  });
}
