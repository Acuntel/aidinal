// Aidinal's desktop shell. The picker shows the orbs. Pick one and the picker goes away: that orb then lives on the
// desktop as its own small window, always on top. Tap it and it opens into a round terminal that runs the real
// Claude Code, the same program a terminal tab runs, so everything a tab can do works here.
'use strict';
const { app, BrowserWindow, ipcMain, Menu, Tray, screen, session, nativeImage, shell, clipboard } = require('electron');
const path = require('path');
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');
const paths = require('./lib/paths');
const configLib = require('./lib/config');
const hookSettings = require('./lib/hook-settings');
const launch = require('./lib/launch');
const doctor = require('./lib/doctor');
const rulesFile = require('./lib/rules-file');
const atomic = require('./lib/atomic');

const ROOT = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
const SMALL = { w: 230, h: 204 };          // the orb at rest
const SIZES = [460, 540, 640];             // the open orb's side: small, normal, large
const SMOKE = process.env.AIDINAL_SMOKE === '1';   // a hidden self-check: nothing is shown on screen
let port = 0, token = '', picker = null, tray = null, pty = null, hub = null;
const orbs = new Map();                    // orb key -> { win, id, key, size, mode, term }; several orbs may run the same model
const os = require('os');
let seq = 0;
const PAD = 48, LABEL = 30;                // room around an open orb for its jiggle, and under it for its title
if (process.env.AIDINAL_USERDATA) app.setPath('userData', process.env.AIDINAL_USERDATA);   // a hidden self-check runs beside the real app, with its own settings
const DATA = app.getPath('userData');                      // this computer's own files: config, generated hook settings and rules, orb folders
const PREFS = path.join(DATA, 'orbs.json');
let saved = {}; try { saved = JSON.parse(fs.readFileSync(PREFS, 'utf8')); } catch { }
const keep = () => { try { fs.writeFileSync(PREFS, JSON.stringify(saved)); } catch { } };
const remember = r => { saved[r.id] = { cx: r.cx, cy: r.cy, size: r.size, pin: !!r.pin }; keep(); };

// This computer, read by prepare() once the single-instance lock is held: its config, the tools found on it, the work
// folder, and the hook settings and rules generated for orbs. The start gate checks again before each orb start and
// each main-orb message (gateNow), and a refused gate first looks for the tools again (lookAgain).
let config = configLib.validate({}).config, configReadOnly = false, tools = {}, work = { dir: '', created: false, problem: '' };
let generated = { settings: '', rules: '', hubRules: '' }, smokeClaude = '', claudeJson = null;
const startGate = doctor.createGate({ check: gateNow, lookAgain });

// The team board: what each orb was asked, what it did, and notes between them. hook.js reads and writes it too.
const BOARD = process.env.AIDINAL_BOARD_FILE || path.join(ROOT, 'board.json');
const STOPPED = path.join(ROOT, 'stopped.flag');           // written when the person quits on purpose, so the watchdog leaves it closed
function board(change) { let b; try { b = JSON.parse(fs.readFileSync(BOARD, 'utf8')); } catch { b = {}; } b.orbs = b.orbs || {}; b.inbox = b.inbox || {}; b.notes = Array.isArray(b.notes) ? b.notes : []; change(b); try { fs.writeFileSync(BOARD, JSON.stringify(b)); } catch { } }
// Only the local model you are using stays in memory, unless another open orb is running a different one.
async function unloadOthers(model) {
  try {
    const inUse = new Set([...orbs.values()].filter(o => o.term).map(o => (cfg.models.find(x => x.id === o.id) || {}).model)); inUse.add(model); if (cfg.cleaner) inUse.add(cfg.cleaner);   // the small speech tidy-up model stays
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

// The shell context later parts reach the app through (P08 completes it). The seams are lists parts add to.
const seams = { extendState: [], orbEnv: [], rulesFileFor: [] };
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const problem = line => { if (line && !ctx.problems.includes(line)) ctx.problems.push(line); };
const ctx = {
  ROOT, SMOKE, cfg, dataDir: DATA, orbs, url, prefs, icon,
  get config() { return config; }, get tools() { return tools; }, get workdir() { return work.dir; }, get generated() { return generated; },
  get configReadOnly() { return configReadOnly; },          // true: the settings file could not be read or copied, so nothing saves it this start
  problems: [], notices: [],
  notice: line => { if (line && !ctx.notices.includes(line)) ctx.notices.push(line); },
  // ok, refusal and results give the last check; recheck checks again now and says whether orbs may start.
  gate: { ok: () => startGate.ok(), refusal: () => startGate.refusal(), results: () => startGate.results(), recheck: () => doctor.canStartOrbs(startGate.run()) },
  extendState: fn => { seams.extendState.push(fn); },
  stateExtras: rec => seams.extendState.reduce((all, fn) => {
    try { const x = fn(rec); return x && typeof x === 'object' ? { ...all, ...x } : all; }
    catch (e) { problem(`A part could not add its state for an orb (${why(e)}).`); return all; }
  }, {}),
  orbEnv: fn => { seams.orbEnv.push(fn); },
  rulesFileFor: fn => { seams.rulesFileFor.push(fn); },
  rulesVars: rulesFile.createVars(),
  board: { file: BOARD, write: board },
  openOrb, startTerm, openMock, place, showPicker, hub: null,
};

// Everything orbs need on this computer, read at start. Each problem becomes one sentence in ctx.problems.
function prepare() {
  const loaded = configLib.load(DATA);
  config = loaded.config;
  configReadOnly = loaded.readOnly === true;
  loaded.problems.forEach(problem);
  tools = paths.findTools();
  if (loaded.created && !SMOKE) quietNotices();
  claudeJson = atomic.readJson(SMOKE ? path.join(process.env.AIDINAL_SMOKE_CLAUDE_CONFIG, '.claude.json') : path.join(os.homedir(), '.claude.json'), null);
  writeGenerated();
  for (const r of startGate.run()) if (!r.ok) (r.required ? problem : ctx.notice)(r.say);
}

// The start gate as it is now: the work folder found again, doctor's checks, and every program and file the generated
// hook settings name, read back from disk. Orbs in the self-check never load user settings.
function gateNow() {
  const wd = paths.workdir(config, { create: !SMOKE });     // the self-check never makes a folder in the home folder
  if (wd.created) ctx.notice(`Aidinal made the work folder ${wd.dir} for orbs.`);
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
// computer: orbs and the main orb through launch, the server's own runs through this process's variables. A page
// asking for the weekly use would start claude -p for one word, so in the self-check that request never leaves.
function isolateSmoke() {
  if (!launch.smokeClaudeDir(process.env)) {
    smokeClaude = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-claude-'));
    process.env.AIDINAL_SMOKE_CLAUDE_CONFIG = smokeClaude;
  }
  process.env.CLAUDE_CONFIG_DIR = process.env.AIDINAL_SMOKE_CLAUDE_CONFIG;
  for (const k of launch.signInVars(process.env)) delete process.env[k];
  session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: isUsageRead(details.url) }));
}
const isUsageRead = u => { try { return new URL(u).pathname === '/api/usage'; } catch { return false; } };

// The person's own notice hooks stay quiet inside orbs. On a new computer, claude-notify.mjs is told to print instead
// of showing (CLAUDE_NOTIFY_DRY=1 in orb.env), and any other hook that also runs inside orbs is named once.
function quietNotices() {
  if (!config.orb.userSettings) return;
  const found = doctor.noticeHooks(atomic.readJson(path.join(os.homedir(), '.claude', 'settings.json'), null));
  if (Object.keys(found.env).length) {
    try { config = configLib.set(config, 'orb.env', { ...config.orb.env, ...found.env }); configLib.save(DATA, config); }
    catch (e) { problem(`Aidinal could not save the setting that keeps your notice hooks quiet in orbs (${why(e)}).`); }
  }
  const said = doctor.hooksNotice(found.unknown);
  if (said) ctx.notice(said);
}

// The hook settings and rules orbs and the main orb start with, written into userData at each start.
function writeGenerated() {
  try {
    const settings = hookSettings.write(DATA, hookSettings.build({ root: ROOT, tools, dataDir: DATA, config, smoke: SMOKE }));
    const vars = { ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: config.person.name, root: ROOT }) };
    const rules = name => rulesFile.write(DATA, name, rulesFile.build({ template: fs.readFileSync(path.join(ROOT, name), 'utf8'), vars }));
    generated = { settings, rules: rules('style.md'), hubRules: rules('hub.md') };
  } catch (e) {
    problem(`Aidinal could not write the hook settings and rules for orbs (${why(e)}).`);
  }
}

// The rules file an orb starts with: the first one a part gives for it, else the generated style.md.
function rulesFor(rec) {
  for (const fn of seams.rulesFileFor) {
    try { const f = fn(rec); if (typeof f === 'string' && f) return f; } catch (e) { problem(`A part could not give the rules for an orb (${why(e)}).`); }
  }
  return generated.rules;
}

function showPicker() {
  if (picker && !picker.isDestroyed()) { picker.show(); picker.focus(); return; }
  picker = new BrowserWindow({ width: 1180, height: 720, minWidth: 760, minHeight: 520, backgroundColor: '#090c0d', title: 'Aidinal',
    icon: icon(), autoHideMenuBar: true, show: false, webPreferences: prefs });
  picker.removeMenu();
  picker.loadURL(url('/?pick'));
  picker.once('ready-to-show', () => { if (!SMOKE) picker.show(); });
  picker.on('closed', () => { picker = null; });
}

function openOrb(id, opt = {}) {
  // Every orb has its own id and folder in userData; an orb brought back keeps both. They are made before the window,
  // so an id that cannot be made never leaves a window behind.
  const orbId = paths.isOrbId(opt.orbId) ? opt.orbId : paths.newOrbId(config.computer || 'pc'), dir = paths.orbDir(DATA, orbId);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { problem(`Aidinal could not make the folder for an orb (${why(e)}).`); }
  const wa = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const was = saved[id] || {};
  const size = SIZES.includes(was.size) ? was.size : SIZES[1];
  const n = orbs.size, key = id + '#' + (++seq), twin = [...orbs.values()].some(o => o.id === id);
  // The orb's middle is what is remembered, so it stays put when it opens and folds.
  let cx = Number.isFinite(opt.cx) ? opt.cx : Number.isFinite(was.cx) && !twin ? was.cx : wa.x + wa.width / 2 + n * 44, cy = Number.isFinite(opt.cy) ? opt.cy : Number.isFinite(was.cy) && !twin ? was.cy : wa.y + wa.height / 2 + n * 26;
  cx = Math.max(wa.x + 60, Math.min(cx, wa.x + wa.width - 60)); cy = Math.max(wa.y + 60, Math.min(cy, wa.y + wa.height - 60));
  const win = new BrowserWindow({ x: Math.round(cx - SMALL.w / 2), y: Math.round(cy - SMALL.h / 2), width: SMALL.w, height: SMALL.h, frame: false, transparent: true,
    backgroundColor: '#00000000', hasShadow: false, resizable: false, maximizable: false, minimizable: true, fullscreenable: false, alwaysOnTop: !!was.pin,
    skipTaskbar: false, title: (cfg.models.find(x => x.id === id) || {}).full || 'Aidinal', icon: icon(), show: false, webPreferences: prefs });
  // An orb is an ordinary window: other windows can cover it. The star pins it above everything.
  if (was.pin) win.setAlwaysOnTop(true, 'floating');
  // A newly picked orb arrives the way a new terminal tab does: open, in front, and ready to type in.
  // An orb brought back after a restart returns quietly as a small orb, without taking the screen.
  win.loadURL(url('/orb?id=' + encodeURIComponent(id) + (opt.quiet ? '' : '&open')));
  win.once('ready-to-show', () => { if (SMOKE) return; if (opt.quiet) { win.showInactive(); return; } win.show(); win.moveTop(); win.focus(); });
  const mdl = cfg.models.find(x => x.id === id) || { name: id }, same = [...orbs.values()].filter(o => o.id === id).length;
  const rec = { win, id, key, orbId, dir, size, pin: !!was.pin, name: '', boardName: mdl.name + (same ? ' ' + (same + 1) : ''), mode: 'small', term: null, session: opt.session || '', pending: opt.pending || '', cx, cy, stateFile: path.join(os.tmpdir(), 'aidinal-orb-' + process.pid + '-' + seq + '.state'), stateSeen: '' };
  orbs.set(key, rec);
  // Claude Code's own hooks write what it is doing to this file: working, done, or waiting on the person.
  rec.watch = setInterval(() => { fs.readFile(rec.stateFile, 'utf8', (err, t) => { if (err || t === rec.stateSeen || win.isDestroyed()) return; rec.stateSeen = t; win.webContents.send('orb-state', t.split(' ')[0]); }); }, 300);
  win.on('close', () => { remember(rec); });
  win.on('closed', () => { clearInterval(rec.watch); fs.unlink(rec.stateFile, () => { }); if (rec.term) { try { rec.term.kill(); } catch { } rec.term = null; } orbs.delete(key); board(b => { delete b.orbs[key]; delete b.inbox[key]; }); if (!quitting) saveOpen(); });
  // It was in the middle of a job when the computer stopped: pick the same conversation back up and carry on.
  if (opt.wasWorking && opt.session) setTimeout(() => { if (win.isDestroyed()) return; startTerm(rec, 53, 18); setTimeout(() => { if (rec.term) rec.term.write('Continue where you left off.'); setTimeout(() => { if (rec.term) rec.term.write('\r'); }, 600); }, 9000); }, 2500);
  return rec;
}

// Which orbs are open, and the conversation each one is in, so a restart or a crash can bring them back.
let quitting = false;
function saveOpen() {
  let b = {}; try { b = JSON.parse(fs.readFileSync(BOARD, 'utf8')).orbs || {}; } catch { }
  saved.open = [...orbs.values()].map(r => { const o = b[r.key] || {}; if (o.session) r.session = o.session; return { id: r.id, orbId: r.orbId, session: r.session || '', cx: r.cx, cy: r.cy, working: o.status === 'working' }; });
  keep();
}

// Open or fold an orb around its own middle. An open orb is pulled back on screen if it would hang off an edge.
function place(rec) {
  const open = rec.mode === 'open', w = open ? rec.size + PAD : SMALL.w, h = open ? rec.size + PAD + LABEL : SMALL.h;
  const wa = screen.getDisplayNearestPoint({ x: Math.round(rec.cx), y: Math.round(rec.cy) }).workArea;
  let x = rec.cx - w / 2, y = rec.cy - h / 2;
  if (open) { x = Math.max(wa.x, Math.min(x, wa.x + wa.width - w)); y = Math.max(wa.y, Math.min(y, wa.y + wa.height - h)); }
  rec.win.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: h });
}

// The real Claude Code, started the way a terminal tab starts it, once the start gate, checked again now, has passed.
function startTerm(rec, cols, rows) {
  if (rec.term) { rec.term.resize(Math.max(20, cols), Math.max(6, rows)); return; }
  const send = (ch, v) => { if (!rec.win.isDestroyed()) rec.win.webContents.send(ch, v); };
  // A refusal ends the start as an exit does, so pressing Enter in the orb tries again.
  const refuse = say => { send('term-data', '\r\n' + say + '\r\n'); problem(say); send('term-exit', 0); };
  if (!doctor.canStartOrbs(startGate.run())) return refuse(startGate.refusal());
  const spec = launch.spawnSpec({ model: rec.id, cfg, config, tools, rec, workdir: work.dir, smoke: SMOKE,
    files: { settings: generated.settings, rules: rulesFor(rec), board: BOARD, data: DATA }, extraEnv: launch.envFrom(seams.orbEnv, rec, problem) });
  if (spec.error) return refuse(spec.error);
  rec.triedResume = true;                                    // the saved conversation is tried once
  const m = cfg.models.find(x => x.id === rec.id);
  if (m.kind === 'local') unloadOthers(m.model);
  try {
    rec.term = pty.spawn(spec.file, spec.args, { name: 'xterm-256color', cols: Math.max(20, cols), rows: Math.max(6, rows), cwd: spec.cwd, env: spec.env });
  } catch (e) { refuse(`Aidinal could not start Claude Code (${why(e)}).`); return; }
  rec.term.onData(d => send('term-data', d));
  // Words sent here by voice from another orb are typed in once Claude Code is ready. They are not sent for you.
  if (rec.pending) { const words = rec.pending; rec.pending = ''; setTimeout(() => { if (rec.term) rec.term.write(words + ' '); }, 7000); }
  rec.term.onExit(() => { rec.term = null; send('term-exit', 0); });
}

// The last mock an orb made (hook.js notes every page it writes). A double-click on the orb opens it.
function openMock(rec) {
  let f = ''; try { f = (JSON.parse(fs.readFileSync(BOARD, 'utf8')).orbs[rec.key] || {}).mock || ''; } catch { }
  if (!f || !fs.existsSync(f)) return '';
  if (!SMOKE) shell.openPath(f); return f;
}

function setPin(rec, on) { rec.pin = !!on; rec.win.setAlwaysOnTop(rec.pin, 'floating'); remember(rec); if (!rec.win.isDestroyed()) rec.win.webContents.send('orb-pin', rec.pin); }
function resize(rec, step) {
  const i = Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(rec.size) + step)); if (SIZES[i] === rec.size) return;
  rec.size = SIZES[i]; if (rec.mode === 'open') place(rec); remember(rec);
}

const byWin = e => { const w = BrowserWindow.fromWebContents(e.sender); for (const r of orbs.values()) if (r.win === w) return r; return null; };

ipcMain.on('pick', (e, id) => { openOrb(String(id)); if (picker && !picker.isDestroyed()) picker.close(); });
ipcMain.on('move', (e, dx, dy) => { const r = byWin(e); if (!r) return; r.cx += dx; r.cy += dy; const b = r.win.getBounds(); r.win.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height }); });
ipcMain.on('settle', e => { const r = byWin(e); if (!r) return; const b = r.win.getBounds(); r.cx = b.x + b.width / 2; r.cy = b.y + b.height / 2; remember(r); });
ipcMain.handle('mode', (e, mode) => { const r = byWin(e); if (!r) return 0; r.mode = mode === 'open' ? 'open' : 'small'; place(r); if (r.mode === 'open' && !SMOKE) r.win.focus(); return r.mode === 'open' ? r.size - 22 : 116; });   // answers the glass's width in pixels
ipcMain.on('picker', () => showPicker());
// "Sonnet, check the login page" said into any orb goes to the Sonnet orb, opening one if there is none.
ipcMain.handle('route', (e, id, text) => {
  const from = byWin(e), m = cfg.models.find(x => x.id === id); if (!m) return '';
  let r = [...orbs.values()].find(o => o.id === id && o !== from);
  if (r) { if (r.term) r.term.write(String(text) + ' '); else r.pending = String(text); if (r.win.isMinimized()) r.win.restore(); r.win.show(); r.win.webContents.send('orb-open'); r.win.focus(); }
  else openOrb(id, { pending: String(text) });
  return m.name;
});
ipcMain.handle('pin', (e, on) => { const r = byWin(e); if (!r) return false; if (typeof on === 'boolean') setPin(r, on); return r.pin; });
ipcMain.on('minimize', e => { const r = byWin(e); if (r && !r.win.isDestroyed()) r.win.minimize(); });
ipcMain.on('title', (e, t) => { const r = byWin(e); if (!r || r.win.isDestroyed()) return; r.name = String(t || '').slice(0, 80); r.win.setTitle(r.name || 'Aidinal'); });
ipcMain.on('close', e => { const r = byWin(e); if (r && !r.win.isDestroyed()) r.win.close(); });
ipcMain.on('through', (e, on) => { const r = byWin(e); if (r && !r.win.isDestroyed()) r.win.setIgnoreMouseEvents(!!on, { forward: true }); });
ipcMain.on('term-start', (e, cols, rows) => { const r = byWin(e); if (r) startTerm(r, cols, rows); });
ipcMain.on('term-write', (e, data) => { const r = byWin(e); if (r && r.term) r.term.write(String(data)); });
ipcMain.on('term-resize', (e, cols, rows) => { const r = byWin(e); if (r && r.term) { try { r.term.resize(Math.max(20, cols), Math.max(6, rows)); } catch { } } });
ipcMain.on('seen', e => { const r = byWin(e); if (r) r.ack = r.stateSeen; });
ipcMain.handle('mock', e => { const r = byWin(e); if (!r) return ''; r.ack = r.stateSeen; return openMock(r); });
ipcMain.handle('clip', () => ({ text: clipboard.readText(), image: !clipboard.readImage().isEmpty() }));
ipcMain.on('copy', (e, text) => clipboard.writeText(String(text)));
ipcMain.on('menu', e => {
  const r = byWin(e); if (!r) return;
  Menu.buildFromTemplate([
    { label: 'Keep on top of other windows', type: 'checkbox', checked: r.pin, click: () => setPin(r, !r.pin) },
    { label: 'Minimize to the taskbar', click: () => { if (!r.win.isDestroyed()) r.win.minimize(); } },
    { type: 'separator' },
    { label: 'Make this orb bigger', enabled: r.size < SIZES[SIZES.length - 1], click: () => resize(r, 1) },
    { label: 'Make this orb smaller', enabled: r.size > SIZES[0], click: () => resize(r, -1) },
    { type: 'separator' },
    { label: 'Open another model', click: showPicker },
    { label: 'Close this orb', click: () => { if (!r.win.isDestroyed()) r.win.close(); } },
    { type: 'separator' },
    { label: 'Quit Aidinal', click: quit }
  ]).popup({ window: r.win });
});

function quit() { quitting = true; saveOpen(); if (!SMOKE) { try { fs.writeFileSync(STOPPED, new Date().toISOString()); } catch { } } for (const r of orbs.values()) if (r.term) { try { r.term.kill(); } catch { } }
  // The self-check's own temp Claude Code folder goes before the server stops the process.
  if (smokeClaude) { try { fs.rmSync(smokeClaude, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { } }
  process.emit('SIGINT'); setTimeout(() => app.exit(0), 2500);
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (e, argv) => { if (!argv.includes('--background')) showPicker(); });
  // With every orb closed and no picker, Aidinal stays in the tray by the clock so a model is one click away.
  app.on('window-all-closed', () => { });
  app.whenReady().then(async () => {
    pty = require('node-pty');
    if (SMOKE) isolateSmoke();                               // before anything can start Claude Code
    prepare();                                               // config, tools, generated settings and rules, work folder, start gate
    board(b => { b.orbs = {}; b.inbox = {}; b.notes = b.notes.slice(-10); });   // a fresh start: no orbs are running yet
    port = await freePort(); token = crypto.randomBytes(18).toString('hex');
    process.env.AIDINAL_PORT = String(port); process.env.AIDINAL_TOKEN = token; process.env.AIDINAL_NO_WINDOW = '1';
    require('./server.js');                                  // the picker's page, model status and local speech-to-text
    hub = ctx.hub = global.aidinalHub = require('./hub.js')(ctx);   // the Updates orb
    // This app may use the microphone (hold to talk). Nothing else is granted.
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && wc.getURL().startsWith(url('/'))));
    session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => permission === 'media' && String(origin).startsWith(`http://127.0.0.1:${port}`));
    app.on('web-contents-created', (e, wc) => {
      wc.setWindowOpenHandler(({ url: u }) => { if (/^https?:\/\//.test(u)) shell.openExternal(u); return { action: 'deny' }; });
      wc.on('will-navigate', (ev, u) => { if (!u.startsWith(url('/'))) ev.preventDefault(); });
    });
    if (SMOKE) {
      const out = process.env.AIDINAL_SMOKE_DIR || ROOT, note = [], wait = ms => new Promise(r => setTimeout(r, ms));
      const js = (win, code) => win.webContents.executeJavaScript(code);
      setTimeout(async () => {
        try {
          showPicker(); await wait(3500); note.push('picker orbs: ' + await js(picker, "document.querySelectorAll('.orb').length"));
          await js(picker, "window.aidinal.pick('sonnet'); 1"); await wait(3000);
          note.push('picker gone: ' + (picker === null)); const rec = [...orbs.values()][0]; note.push('small ' + JSON.stringify(rec.win.getBounds()));
          await wait(8000);   // it opens by itself now
          note.push('open ' + JSON.stringify(rec.win.getBounds()) + ' terminal running: ' + !!rec.term);
          note.push('grid: ' + await js(rec.win, "term.cols + ' columns by ' + term.rows + ' rows'"));
          note.push('screen:\n' + await js(rec.win, "(() => { const b = term.buffer.active, l = []; for (let i = 0; i < term.rows; i++) { const t = b.getLine(b.viewportY + i); if (t) l.push(t.translateToString(true)); } return l.filter(x => x.trim()).slice(0, 14).join('\\n'); })()"));
          // With AIDINAL_SMOKE_NO_PROMPT=1 nothing is typed, so the real Claude Code is started and nothing is spent.
          if (process.env.AIDINAL_SMOKE_NO_PROMPT === '1' || !rec.term) note.push('no prompt sent');
          else {
            const seen = []; const t0 = Date.now(); rec.term.write('Reply with only the word: hello'); await wait(600); if (rec.term) rec.term.write('\r');
            while (Date.now() - t0 < 40000) { await wait(400); const st = rec.stateSeen.split(' ')[0]; if (st && seen[seen.length - 1] !== st) seen.push(st); if (st === 'done') break; }
            note.push('states from hooks: ' + (seen.join(' > ') || 'none'));
          }
          note.push('title: ' + await js(rec.win, "document.querySelector('#title').textContent"));
          note.push('bottom line: ' + await js(rec.win, "document.querySelector('#say').textContent"));
          note.push('on top at start: ' + rec.win.isAlwaysOnTop()); await js(rec.win, "document.querySelector('#pin').click(); 1"); await wait(500); note.push('after the star: on top ' + rec.win.isAlwaysOnTop() + ', star lit ' + await js(rec.win, "document.querySelector('#pin').classList.contains('lit')"));
          await js(rec.win, "document.querySelector('#pin').click(); 1"); await wait(400); note.push('star off again: on top ' + rec.win.isAlwaysOnTop() + ', taskbar title: ' + rec.win.getTitle());
          if (process.env.AIDINAL_SMOKE_HUB === '1') {
            const hw = hub.show(); await wait(2500); const first = hub.look()[0]; note.push('hub sees: ' + JSON.stringify(first && { name: first.name, state: first.state, needs: first.needs, line: first.line, mb: first.mb }));
            note.push('hub list rows: ' + await js(hw, "document.querySelectorAll('#list .orb').length") + ', orange messages: ' + await js(hw, "document.querySelectorAll('.msg.needs').length") + ', lines: ' + await js(hw, "document.querySelectorAll('#lines line').length") + ', hub orange: ' + await js(hw, "document.body.classList.contains('needs')"));
            note.push('hub message: ' + await js(hw, "(document.querySelector('.msg.needs') || {}).textContent || ''"));
            try { fs.writeFileSync(path.join(out, 'hub.png'), (await hw.webContents.capturePage()).toPNG()); } catch (e) { note.push('hub picture failed: ' + e.message); }
            if (process.env.AIDINAL_SMOKE_ASK) { const said = await hub.ask(process.env.AIDINAL_SMOKE_ASK); note.push('hub answered: ' + said); await wait(800); note.push('hub feed shows: ' + await js(hw, "[...document.querySelectorAll('.msg')].map(x => x.textContent).join(' | ')")); try { fs.writeFileSync(path.join(out, 'hub-after.png'), (await hw.webContents.capturePage()).toPNG()); } catch { } }
            rec.ack = rec.stateSeen; await wait(900); note.push('after it is seen, hub orange: ' + await js(hw, "document.body.classList.contains('needs')"));
          }
          await js(rec.win, 'foldOrb().then(() => 1)'); await wait(700); note.push('folded ' + JSON.stringify(rec.win.getBounds()) + ' terminal still running: ' + !!rec.term);
          await js(rec.win, "document.querySelector('#close').click(); 1").catch(() => { }); await wait(900); note.push('closed by its button: ' + (orbs.size === 0));
        } catch (e) { note.push('ERROR ' + e.message); }
        note.push('start gate: ' + (startGate.ok() ? 'orbs can start' : startGate.refusal()));
        note.push('problems: ' + JSON.stringify(ctx.problems)); note.push('notices: ' + JSON.stringify(ctx.notices));
        fs.writeFileSync(path.join(out, 'smoke.txt'), note.join('\n')); quit();
      }, 1200);
      return;
    }
    tray = new Tray(icon()); tray.setToolTip('Aidinal');
    // The tray lists every orb that is running, so a minimized or covered one is one click away.
    const trayMenu = () => Menu.buildFromTemplate([...[...orbs.values()].map(o => ({ label: (o.name || (cfg.models.find(x => x.id === o.id) || {}).full || o.id) + (o.win.isMinimized() ? '  (minimized)' : ''), click: () => { if (o.win.isMinimized()) o.win.restore(); o.win.show(); o.win.focus(); } })),
      ...(orbs.size ? [{ type: 'separator' }] : []), { label: 'Show the Updates orb', click: () => hub.show() }, { label: 'Open a model', click: showPicker }, { type: 'separator' }, { label: 'Quit Aidinal', click: quit }]);
    tray.on('right-click', () => tray.popUpContextMenu(trayMenu()));
    tray.on('click', () => { if (orbs.size) tray.popUpContextMenu(trayMenu()); else showPicker(); });
    try { fs.unlinkSync(STOPPED); } catch { }
    setInterval(() => { if (!quitting) saveOpen(); }, 15000);
    setTimeout(() => hub.show(), 900);                       // the Updates orb is always there, in the middle
    // Bring back the orbs that were open when Aidinal last stopped. With none, show the picker, unless this is a quiet start.
    const again = Array.isArray(saved.open) ? saved.open.filter(o => cfg.models.some(m => m.id === o.id)) : [];
    setTimeout(() => { if (again.length) for (const o of again) openOrb(o.id, { quiet: true, orbId: o.orbId, session: o.session, cx: o.cx, cy: o.cy, wasWorking: o.working }); else if (!process.argv.includes('--background')) showPicker(); }, 500);
  });
}
