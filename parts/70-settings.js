'use strict';
// The settings page and the keys. This part adds the sections this package owns to the settings model (who you are, the
// look, the orb switches, the keys, live on screen), opens settings.html from the tray menu through ctx.openWindow or
// at a group or section through the settings.open door (the picker, the main orb and an orb may call it),
// answers the page's doors, tells orbs, the main orb, viewers and the picker when the look changes, gives orb pages
// their keys from shortcuts.json, and writes the key helper for AutoHotkey v2 into <userData>/generated/aidinal.ahk.
// The helper starts only when AutoHotkey v2 is installed, it is turned on in settings, and Brady's own key scripts are
// not running; otherwise one notice says why. Whenever the settings page reads its sections or the Commands list, the
// helper looks again (AutoHotkey installed, his scripts stopped or started), and every change of its status reaches an
// open page as settings.changed. In the self-check it never starts and no process is listed.
// Every change goes through ctx.setConfig, which checks it, writes config.json atomically and tells the bus.
//
// ctx.settingsApi (RM, the remote does what the computer does) is the one write path the settings.set door and a
// paired device's routes share: sections(), set(key, value, {from}) and commands(). Each write that went through tells
// an open Settings window settings.changed {key, from} (the page shows "Changed from iPhone." under that row) and the
// bus settings {key, from}; a refused write tells neither. Its sections() and commands() never have the key helper look
// again (which starts PowerShell): only the computer's own page asking does that.
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const configLib = require('../lib/config');
const paths = require('../lib/paths');
const atomic = require('../lib/atomic');
const shortcuts = require('../lib/shortcuts');
const settingsModel = require('../lib/settings-model');

const KIND = 'settings';
const PAGE_FILE = 'settings.html';
const VIEWS = Object.freeze(['settings', 'commands']);
const LOOK_TARGETS = Object.freeze(['orb', 'hub', 'viewer', 'picker']);
const KEY_PAGES = Object.freeze(['orb', 'hub', 'viewer', 'settings']);
// The pages that may open Settings at a section: the kinds picker, the main orb, an orb, and the page itself.
const OPEN_FROM = Object.freeze(['picker', 'hub', 'orb', 'settings']);
const FIRST_GROUP = settingsModel.GROUPS[0].id;
const SECTION_MAX = 40;
const NEEDS_SECTION = 'The settings door needs the name of a section, such as devices.';
// Wide enough for the list of sections beside the one in view; below 600 px the list becomes tabs along the top.
const WINDOW = Object.freeze({ width: 860, height: 820, minWidth: 440, minHeight: 520, title: 'Covort settings' });
const HELPER_FILE = path.join('generated', 'aidinal.ahk');
const NOTIFY_FLAG = 'CLAUDE_NOTIFY_DRY';
const HEX = /^#[0-9a-f]{6}$/i;
const KEY_MAX = 200;
const TEXT_MAX = 2000;
const SHOWN_MAX = 300;
const LIST_TIMEOUT_MS = 10000;
const LIST_BYTES = 1024 * 1024;
const NEEDS_KEY = 'The settings door needs the name of a setting and its new value.';
// A paired device's kind as the phone server names it (iPhone, iPad, Android phone, Mac, Windows computer, Browser);
// anything that is not plain words is said as another device, so the computer never shows free text from away.
const FROM = /^[A-Za-z][A-Za-z0-9 ]{0,39}$/;
const ANOTHER = 'another device';
const UNCHECKED = 'Covort could not see which AutoHotkey scripts are running, so the key helper stays off and Covort looks again when you open settings.';
const IN_SMOKE = 'The key helper never runs in the self-check.';
const RUNNING = 'The key helper is running.';
const STOPPED = 'The key helper stopped, so turn it off and on again to start it.';
const PS_LIST = "Get-CimInstance Win32_Process -Filter \"Name like 'AutoHotkey%'\" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress";
// When the settings page asks, the helper looks at the running AutoHotkey scripts again in these states: Brady's own
// may have stopped, the list may read now, or his own may have started beside the helper and catch the same keys.
const LOOK_AGAIN = Object.freeze(['own', 'unchecked', 'running']);

const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sentence = e => `${why(e)}.`;

// ---------- the rows, from the config as it is now ----------

function withPerson(config, id) {
  const known = configLib.PEOPLE.find(p => p.id === id);
  const person = known || config.person;
  return ['id', 'name', 'color'].reduce((next, field) => configLib.set(next, `person.${field}`, person[field] || ''), config);
}

function personRow(config) {
  const current = isPlain(config.person) ? config.person : {};
  const people = configLib.PEOPLE.map(p => ({ value: p.id, label: p.name, color: p.color }));
  const extra = current.id && !people.some(p => p.value === current.id)
    ? [{ value: current.id, label: current.name || current.id, ...(HEX.test(current.color) ? { color: current.color } : {}) }] : [];
  return { key: 'person', label: 'Who you are', kind: 'choice', value: current.id || '', options: [...people, ...extra],
    say: 'Orbs are told your name, so they know who they work for.', apply: withPerson };
}

function workdirRow(config, home) {
  const apply = (next, dir) => {
    const problem = dir ? paths.workdir({ workdir: dir }, { home, create: false }).problem : '';
    if (problem) throw new Error(problem.replace(/ in settings\.$/, '.'));
    return configLib.set(next, 'workdir', dir);
  };
  return { key: 'workdir', label: 'Work folder', kind: 'text', value: config.workdir || '', placeholder: 'The Claude folder in your home folder',
    say: "Orbs start in this folder. A new folder is used from Covort's next start.", apply };
}

function lookRows(config) {
  return [
    { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: config.look.jiggle,
      say: 'How much the water moves when you drag an orb or words come in.' },
  ];
}

const hooksQuiet = config => isPlain(config.orb.env) && typeof config.orb.env[NOTIFY_FLAG] === 'string' && config.orb.env[NOTIFY_FLAG] !== '';
function withHookNotices(config, on) {
  const env = isPlain(config.orb.env) ? config.orb.env : {};
  const rest = Object.fromEntries(Object.entries(env).filter(([k]) => k !== NOTIFY_FLAG));
  return configLib.set(config, 'orb.env', on ? rest : { ...rest, [NOTIFY_FLAG]: '1' });
}

function orbRows(config) {
  return [
    { key: 'orb.userSettings', label: 'Use my own Claude Code settings in orbs', kind: 'toggle', value: config.orb.userSettings === true,
      say: 'On, orbs read your own Claude Code settings and hooks, as a terminal does. Off, they leave them out.' },
    { key: 'orb.hookNotices', label: 'Notices from my own hooks in orbs', kind: 'toggle', value: !hooksQuiet(config),
      say: 'Off, your own notice hook stays quiet while it runs inside an orb.', apply: withHookNotices },
    { key: 'orb.todoTools', label: 'Keep a step list', kind: 'toggle', value: config.orb.todoTools === true,
      say: 'Off by default, so orbs show no step count. On, Claude Code keeps a list of its steps and the orb counts them.' },
  ];
}

function commandText(cmd) {
  const list = Array.isArray(cmd) ? cmd.filter(a => typeof a === 'string') : [];
  if (!list.length) return 'Found by itself';
  return list.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ').slice(0, SHOWN_MAX);
}

function keyRows(config, facts) {
  const talk = shortcuts.talkKey(facts.engine);
  const helper = facts.helper;
  const runAhk = config.shortcuts.runAhk === true;
  const own = commandText(config.voice.transcribe.cmd) !== 'Found by itself';
  return [
    { key: 'engine.talkKey', label: 'Talk key', kind: 'shown', value: talk.label || 'Not known yet', say: talk.where },
    { key: 'voice.transcribe.cmd', label: 'Mouse-hold command', kind: 'shown', value: commandText(config.voice.transcribe.cmd),
      say: own ? 'Holding an orb with the mouse records you, and this program turns it into words. It is set in config.json.'
        : 'Holding an orb with the mouse records you, and Covort finds a program on this computer to turn it into words.' },
    { key: 'shortcuts.runAhk', label: 'Key helper', kind: 'toggle', value: runAhk, disabled: !helper.ahk && !runAhk, note: helper.note,
      say: "Runs Covort's own AutoHotkey script, so the chords under Anywhere work in every window." },
    { key: 'commands', label: 'Commands', kind: 'button', value: 'Show every key', press: 'commands', say: 'Every key and gesture, in one list.' },
  ];
}

function liveRows(config) {
  return [{ key: 'live.enabled', label: 'Shrink an orb to a corner while it drives the screen', kind: 'toggle', value: config.live.enabled === true,
    say: 'While an orb works the mouse and keyboard for you, it becomes a small panel in a corner, so it does not cover its work.' }];
}

// Who you are is in Account; the rest of this part's sections are Preferences, with the work folder beside the orb
// switches, since orbs start in it.
function addSections(model, ctx, home, facts) {
  const config = () => ctx.config;
  model.addSection({ id: 'you', title: 'You', group: 'account', order: 10, rows: () => [personRow(config())] });
  model.addSection({ id: 'look', title: 'Look', group: 'preferences', order: 20, rows: () => lookRows(config()) });
  model.addSection({ id: 'orbs', title: 'Orbs', group: 'preferences', order: 30, rows: () => [workdirRow(config(), home), ...orbRows(config())] });
  model.addSection({ id: 'keys', title: 'Keys', group: 'preferences', order: 40, rows: () => keyRows(config(), facts()) });
  model.addSection({ id: 'live', title: 'Live on screen', group: 'preferences', order: 90, rows: () => liveRows(config()) });
}

// ---------- the key helper ----------

function listAhkProcesses() {
  const shell = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
  return new Promise((resolve, reject) => {
    childProcess.execFile(shell, ['-NoProfile', '-NonInteractive', '-Command', PS_LIST], { windowsHide: true, timeout: LIST_TIMEOUT_MS, maxBuffer: LIST_BYTES },
      (err, stdout) => (err ? reject(err) : resolve(shortcuts.parseProcesses(stdout))));
  });
}

const DEFAULT_DEPS = Object.freeze({
  findAhk: () => shortcuts.findAhk(),
  listProcesses: listAhkProcesses,
  spawn: (cmd, args, opts) => childProcess.spawn(cmd, args, opts),
});

const helperFile = ctx => (ctx.dataDir ? path.join(ctx.dataDir, HELPER_FILE) : '');

function foundAhk(deps) {
  try { return String(deps.findAhk() || ''); } catch { return ''; }
}

/** Whether Brady's own key scripts run now: true, false, or null when the list could not be read. */
async function ownRunning(deps) {
  try { return shortcuts.ownScriptsRunning(await deps.listProcesses()); } catch { return null; }
}

// The helper's state is one record h: the AutoHotkey process, the status the page shows, which decision is the latest
// (generation), and whether a look at the running scripts is under way. A status is replaced whole, never edited, and
// every change tells an open settings page, so the key helper row and the Anywhere note never stay stale.
function setStatus(h, next) {
  const now = h.status;
  if (now.ahk === next.ahk && now.state === next.state && now.why === next.why) return false;
  h.status = Object.freeze({ ahk: next.ahk, state: next.state, why: next.why });
  h.ctx.send(KIND, 'settings.changed', {});
  return true;
}

function stopChild(h) {
  const proc = h.child;
  h.child = null;
  if (proc) { try { proc.kill(); } catch { /* it has already gone */ } }
}

function writeScript(h, keys) {
  const file = helperFile(h.ctx);
  if (!file) return;
  try { atomic.writeTextAtomic(file, shortcuts.toAhk(keys)); } catch (e) { h.tell(`Covort could not write the key helper (${why(e)}).`); }
}

function failed(h, ahk, e) {
  setStatus(h, { ahk, state: 'failed', why: `The key helper could not start (${why(e)}).` });
  h.ctx.notice(h.status.why);
}

function startChild(h, ahk) {
  if (h.child || h.done) return;             // one helper at a time, and none after quit
  try {
    const proc = h.deps.spawn(ahk, [helperFile(h.ctx), process.execPath, String(process.pid)], { windowsHide: true, stdio: 'ignore' });
    h.child = proc;
    setStatus(h, { ahk, state: 'running', why: '' });
    if (!proc || typeof proc.on !== 'function') return;
    proc.on('error', e => { if (h.child !== proc) return; h.child = null; failed(h, ahk, e); });
    proc.on('exit', () => { if (h.child !== proc) return; h.child = null; setStatus(h, { ahk, state: 'stopped', why: STOPPED }); });
  } catch (e) {
    failed(h, ahk, e);
  }
}

// What the process list said: start the helper, or say why it waits. The sentence becomes a notice only when the status
// changed, so looking again while nothing changed says nothing new.
function settle(h, ahk, own) {
  if (own === false) { startChild(h, ahk); return; }
  const said = own === null ? UNCHECKED : shortcuts.helperPlan({ ahk, runAhk: true, ownRunning: true }).why;
  if (setStatus(h, { ahk, state: own === null ? 'unchecked' : 'own', why: said })) h.ctx.notice(said);
}

// Decides from the config as it is now: off, AutoHotkey missing, the self-check, Brady's own scripts running, or start.
async function decide(h, gen) {
  const ahk = foundAhk(h.deps);
  const runAhk = h.ctx.config.shortcuts.runAhk === true;
  const first = shortcuts.helperPlan({ ahk, runAhk, ownRunning: false });
  if (!first.start || h.ctx.SMOKE) {
    setStatus(h, { ahk, state: first.start ? 'smoke' : ahk ? 'off' : 'missing', why: first.start ? IN_SMOKE : first.why });
    if (runAhk && !h.ctx.SMOKE) h.ctx.notice(first.why);
    return;
  }
  const own = await ownRunning(h.deps);
  if (gen === h.generation) settle(h, ahk, own);
}

// A change to the keys: the old helper stops, the file is written again, and the helper is decided again.
function refresh(h, keys) {
  h.generation += 1;
  stopChild(h);
  writeScript(h, keys);
  return decide(h, h.generation);
}

// What a look started by the page found: start once Brady's own scripts are gone, and stop the helper when they run
// beside it, since both would catch the same keys.
function looked(h, gen, own) {
  h.checking = false;
  if (gen !== h.generation) return;
  if (h.status.state !== 'running') { settle(h, h.status.ahk, own); return; }
  if (own === true) { stopChild(h); settle(h, h.status.ahk, own); }
}

// When the settings page asks (its sections or the Commands list, which it reads again whenever its window gets focus):
// AutoHotkey may be installed by now, and Brady's own scripts may have stopped or started. One look at a time, and
// never in the self-check.
function lookAgain(h) {
  if (h.ctx.SMOKE || h.done || h.checking) return;
  const tellFailure = e => { h.checking = false; h.tell(`Covort could not look at the key helper again (${why(e)}).`); };
  if (h.status.state === 'missing') {
    if (!foundAhk(h.deps)) return;
    h.checking = true;
    h.generation += 1;
    decide(h, h.generation).then(() => { h.checking = false; }, tellFailure);
    return;
  }
  if (!LOOK_AGAIN.includes(h.status.state)) return;
  h.checking = true;
  const gen = h.generation;
  ownRunning(h.deps).then(own => looked(h, gen, own)).catch(tellFailure);
}

/** The key helper's life: its file, whether it may start, the AutoHotkey process, and the sentence that says why. */
function createHelper(ctx, deps, tell) {
  const h = { ctx, deps, tell, child: null, generation: 0, checking: false, done: false, status: Object.freeze({ ahk: '', state: 'off', why: '' }) };
  return {
    refresh: keys => refresh(h, keys),
    lookAgain: () => lookAgain(h),
    stop: () => { h.done = true; h.generation += 1; stopChild(h); },
    // The line under the key helper's switch, and the line under the Anywhere chords.
    note: () => (h.status.state === 'running' ? RUNNING : h.status.state === 'off' ? '' : h.status.why),
    line: () => (h.status.state === 'running' || h.status.state === 'smoke' ? '' : h.status.why),
    ahk: () => h.status.ahk,
  };
}

// ---------- the page ----------

function validPayload(p) {
  if (!isPlain(p) || typeof p.key !== 'string' || !p.key || p.key.length > KEY_MAX) return false;
  const v = p.value;
  return typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= TEXT_MAX);
}

// The page's window, the view it shows, and where a deep link put it: {section, anchor?} or null when nothing named a
// section, so the page stays where it was.
function createPage(ctx) {
  let win = null;
  let view = VIEWS[0];
  let place = null;
  const alive = () => win && !(typeof win.isDestroyed === 'function' && win.isDestroyed());
  const where = () => ({ view, ...(view === 'settings' && place ? place : {}) });
  function bringUp() {
    if (ctx.SMOKE) return;
    try {
      if (typeof win.isMinimized === 'function' && win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } catch { /* a window closing as it is asked for is left alone */ }
  }
  function open(next, at = null) {
    view = VIEWS.includes(next) ? next : VIEWS[0];
    place = isPlain(at) ? Object.freeze({ ...at }) : null;
    if (alive()) {
      ctx.send(win, 'settings.view', where());
      bringUp();
      return win;
    }
    win = ctx.openWindow({ kind: KIND, file: path.join(ctx.ROOT, PAGE_FILE), show: true, opts: { ...WINDOW } });
    const opened = win;
    if (opened && typeof opened.on === 'function') opened.on('closed', () => { if (win === opened) win = null; });
    return win;
  }
  return { open, where };
}

// The settings.open door: Settings at a group or a section, or the Commands view. With no section it opens at Account.
function openAt(page, model, payload) {
  const named = isPlain(payload) ? payload.section : undefined;
  if (!isPlain(payload) || (named !== undefined && (typeof named !== 'string' || named.length > SECTION_MAX))) return { error: NEEDS_SECTION };
  const id = named || FIRST_GROUP;
  if (id === 'commands') { page.open('commands'); return { ok: true, view: 'commands' }; }
  const place = model.placeOf(id);
  if (!place) return { error: `Settings has no section called ${id.replace(/[^\w -]/g, '')}.` };
  page.open('settings', place);
  return { ok: true, view: 'settings', ...place };
}

// ---------- start ----------

function loadKeys(ctx, tell) {
  const keys = shortcuts.load(shortcuts.FILE, ctx.config.shortcuts.overrides);
  keys.problems.forEach(tell);
  return keys;
}

function engineOf(ctx) {
  const e = ctx.engine;
  return isPlain(e) ? e : null;
}

// Who made a change: '' for this computer's own page, else the paired device's kind, cleaned.
function fromOf(opts) {
  const from = isPlain(opts) && typeof opts.from === 'string' ? opts.from.trim() : '';
  return !from ? '' : FROM.test(from) ? from : ANOTHER;
}

/**
 * ctx.settingsApi: the settings model's own sections and set, and the Commands list, without the key helper's look.
 * set resolves to the row as it is after the change, or rejects with the sentence that says why nothing was saved.
 * @returns {{sections: Function, set: (key: string, value: *, opts?: {from?: string}) => Promise<object>, commands: Function}}
 */
function createApi(ctx, model, getKeys, helper) {
  async function set(key, value, opts) {
    if (!validPayload({ key, value })) throw new Error(NEEDS_KEY);
    const from = fromOf(opts);
    const row = await model.set(key, value);
    // Saved: telling the page and the bus never turns the write into a refusal.
    try { ctx.send(KIND, 'settings.changed', { key, from }); } catch { /* no settings window is open */ }
    try { ctx.bus.emit('settings', { key, from }); } catch { /* a listener's own problem, said by the bus */ }
    return row;
  }
  return Object.freeze({
    sections: () => model.sections(),
    set,
    commands: () => shortcuts.commandsList(getKeys(), ctx.menus, engineOf(ctx), { helper: helper.line() }),
  });
}

// The page reads its sections or the Commands list when it opens and whenever its window gets focus, so each read also
// has the key helper look again; what that finds reaches the page as settings.changed.
function openDoors(ctx, { model, page, api, helper, getKeys }) {
  ctx.doors.handle('settings.start', [KIND], () => page.where());
  ctx.doors.handle('settings.open', [...OPEN_FROM], payload => openAt(page, model, payload));
  ctx.doors.handle('settings.sections', [KIND], () => { helper.lookAgain(); return api.sections(); });
  ctx.doors.handle('settings.set', [KIND], async payload => {
    if (!validPayload(payload)) return { error: NEEDS_KEY };
    try {
      const row = await api.set(payload.key, payload.value);
      return { ok: true, row, sections: api.sections() };
    } catch (e) {
      return { error: sentence(e) };
    }
  });
  ctx.doors.handle('settings.commands', [KIND], () => { helper.lookAgain(); return api.commands(); });
  ctx.doors.handle('shortcuts.get', [...KEY_PAGES], () => {
    const keys = getKeys(), talk = shortcuts.talkKey(engineOf(ctx));
    return { timings: { ...keys.timings }, shortcuts: keys.shortcuts.filter(s => s.owner === 'app'), engine: { talkKey: talk.key, askKey: talk.askKey } };
  });
}

function listen(ctx, state, helper, tell) {
  ctx.bus.on('config', config => {
    const look = JSON.stringify(config.look);
    if (look !== state.look) { state.look = look; ctx.send([...LOOK_TARGETS], 'look', { ...config.look }); }
    ctx.send(KIND, 'settings.changed', {});
    const keys = JSON.stringify(config.shortcuts);
    if (keys === state.keysOf) return undefined;
    state.keysOf = keys;
    state.keys = loadKeys(ctx, tell);
    return helper.refresh(state.keys);
  });
  ctx.bus.on('quit', () => helper.stop());
}

/**
 * Starts the settings part.
 * @param {object} ctx the shell context
 * @param {{home?: string, findAhk?: Function, listProcesses?: Function, spawn?: Function}} [deps] stand-ins for tests
 * @returns {Promise<void>} once the key helper has been decided
 */
async function start(ctx, deps = {}) {
  const use = { ...DEFAULT_DEPS, ...deps };
  const home = deps.home || os.homedir();
  const tell = line => { if (Array.isArray(ctx.problems) && !ctx.problems.includes(line)) ctx.problems.push(line); };
  const model = settingsModel.of(ctx);
  const helper = createHelper(ctx, use, tell);
  const page = createPage(ctx);
  const state = { look: JSON.stringify(ctx.config.look), keysOf: JSON.stringify(ctx.config.shortcuts), keys: loadKeys(ctx, tell) };
  addSections(model, ctx, home, () => ({ engine: engineOf(ctx), helper: { ahk: helper.ahk(), note: helper.note() } }));
  const getKeys = () => state.keys;
  const api = createApi(ctx, model, getKeys, helper);
  ctx.settingsApi = api;
  openDoors(ctx, { model, page, api, helper, getKeys });
  ctx.menus.tray.push({ label: 'Settings', click: () => page.open('settings') }, { label: 'Commands', click: () => page.open('commands') });
  listen(ctx, state, helper, tell);
  await helper.refresh(state.keys);
}

module.exports = { start };
