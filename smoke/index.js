'use strict';
// The hidden self-check runner. It runs the steps in smoke/steps in file-name order, blocks and records every call that
// could show, focus or open something, checks every window at each step end, and writes smoke.json and smoke.txt.
// It never shows a window and never quits the app; the caller does that once run() resolves. The traps stay on after
// that, unless ctx.restoreTraps, so a step still going after its time is up cannot reach the screen: what it tries then
// is charged to it, and smoke.json and smoke.txt are written again with ok false.
// A page's own alert() and confirm() boxes do not go through the dialog module, so no trap here stops them, even in a
// hidden window. lib/windows.js must make every window with webPreferences.disableDialogs while the self-check runs;
// a window without it fails the first step it is seen in.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const STEP_TIMEOUT_MS = 120000;
const WAIT_TIMEOUT_MS = 20000;
const WAIT_EVERY_MS = 50;
const STEP_FILE = /^\d.*\.js$/;
const AFTER_STEPS = '(after the steps)';
// minimize() puts even a hidden window on the taskbar, and setKiosk() goes full screen without setFullScreen().
const WINDOW_METHODS = ['show', 'showInactive', 'focus', 'moveTop', 'restore', 'maximize', 'minimize', 'setFullScreen', 'setKiosk', 'flashFrame'];
const DEVTOOLS_METHODS = ['openDevTools', 'toggleDevTools', 'inspectElement'];
const optionsOf = args => (args.length > 1 ? args[1] : args[0]) || {};
// The answer a person closing the box would give: cancelId, else the first Cancel or No button, else the first, as Electron does.
const CANCEL_LABEL = /^(cancel|no)$/i;
const cancelOf = o => (typeof o.cancelId === 'number' ? o.cancelId : Math.max(0, (o.buttons || []).findIndex(b => CANCEL_LABEL.test(String(b).trim()))));
const DIALOG_ANSWERS = {
  showMessageBox: o => Promise.resolve({ response: cancelOf(o), checkboxChecked: false }),
  showMessageBoxSync: o => cancelOf(o),
  showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }),
  showOpenDialogSync: () => undefined,
  showSaveDialog: () => Promise.resolve({ canceled: true, filePath: '' }),
  showSaveDialogSync: () => undefined,
  showErrorBox: () => undefined,
  showCertificateTrustDialog: () => Promise.resolve(),
};
const SHELL_ANSWERS = { openPath: () => Promise.resolve(''), openExternal: () => Promise.resolve(), beep: () => undefined, showItemInFolder: () => undefined };

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const isMinimized = win => typeof win.isMinimized === 'function' && win.isMinimized();

/** Every open window on screen right now: visible, or minimized to the taskbar, which Windows does not call visible. */
function visibleWindows(BrowserWindow) {
  return BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && (w.isVisible() || isMinimized(w)));
}

/** Replaces target[key] with make(original) and remembers how to put the original back. */
function patcher(undo) {
  return (target, key, make) => {
    if (!target || typeof target[key] !== 'function') return;
    const own = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { value: make(target[key]), writable: true, configurable: true });
    undo.push(() => (own ? Object.defineProperty(target, key, own) : delete target[key]));
  };
}

// Electron's own Tray export cannot be replaced, so its prototype is watched instead: a tray is seen the first time it
// is used. A replaceable export (a test double) is swapped for one that never makes a tray.
function trapTray(electron, record, undo) {
  const Tray = electron.Tray;
  if (typeof Tray !== 'function') return;
  const original = Tray.prototype;
  const desc = Object.getOwnPropertyDescriptor(electron, 'Tray');
  if (desc && 'value' in desc && (desc.writable || desc.configurable)) {
    const Trapped = function Tray(...args) { record({ what: 'Tray', args }); return Object.create(original); };
    Object.defineProperty(electron, 'Tray', { ...desc, value: Trapped });
    undo.push(() => Object.defineProperty(electron, 'Tray', desc));
    return;
  }
  const protoDesc = Object.getOwnPropertyDescriptor(Tray, 'prototype');
  if (!protoDesc || !protoDesc.writable) return;
  const seen = new WeakSet();
  let proxy = null;
  const watch = (target, key, receiver) => {
    const isTray = receiver !== target && receiver !== proxy && receiver && typeof receiver === 'object';
    if (isTray && !seen.has(receiver)) { seen.add(receiver); record({ what: 'Tray (seen at first use)' }); }
    return Reflect.get(target, key, receiver);
  };
  proxy = new Proxy(original, { get: watch });
  Tray.prototype = proxy;
  undo.push(() => { Tray.prototype = original; });
}

/**
 * Blocks and records everything that could put something on screen or open something.
 * @param {object} electron the electron module
 * @param {(entry: {what: string, target?: object, args?: any[]}) => void} record
 * @returns {() => void} undo, which puts every original back
 */
function trap(electron, record) {
  const undo = [];
  const patch = patcher(undo);
  const block = (what, answer = () => undefined) => () => function trapped(...args) { record({ what, target: this, args }); return answer(...args); };
  const { app, BaseWindow, BrowserWindow, Menu, Tray, dialog, Notification, shell } = electron;
  WINDOW_METHODS.forEach(m => patch(BaseWindow && BaseWindow.prototype, m, block(`BaseWindow.${m}`)));
  WINDOW_METHODS.forEach(m => patch(BrowserWindow && BrowserWindow.prototype, m, block(`BrowserWindow.${m}`)));
  patch(Menu && Menu.prototype, 'popup', block('Menu.popup'));
  ['popUpContextMenu', 'displayBalloon'].forEach(m => patch(Tray && Tray.prototype, m, block(`Tray.${m}`)));
  trapTray(electron, record, undo);
  Object.keys(DIALOG_ANSWERS).forEach(k => patch(dialog, k, block(`dialog.${k}`, (...args) => DIALOG_ANSWERS[k](optionsOf(args)))));
  patch(Notification && Notification.prototype, 'show', block('Notification.show'));
  Object.keys(SHELL_ANSWERS).forEach(k => patch(shell, k, block(`shell.${k}`, SHELL_ANSWERS[k])));
  patch(app, 'focus', block('app.focus'));
  const protos = new Set();
  const watchContents = wc => {
    const proto = wc && Object.getPrototypeOf(wc);
    if (!proto || protos.has(proto)) return;
    protos.add(proto);
    DEVTOOLS_METHODS.forEach(m => patch(proto, m, block(`webContents.${m}`)));
  };
  if (BrowserWindow) BrowserWindow.getAllWindows().forEach(w => watchContents(w.webContents));
  const onContents = (event, wc) => watchContents(wc);
  if (app && app.on) { app.on('web-contents-created', onContents); undo.push(() => app.removeListener('web-contents-created', onContents)); }
  return () => [...undo].reverse().forEach(u => u());
}

function defaultKindOf() {
  try {
    const windows = require('../lib/windows');
    if (typeof windows.kindOf === 'function') return windows.kindOf;
  } catch {
    // lib/windows.js arrives with the window factory; until then every window counts as a stray.
  }
  return () => null;
}
const kindSafe = (kindOf, win) => { try { return kindOf(win) || null; } catch { return null; } };
const titleSafe = win => { try { return win.getTitle() || ''; } catch { return ''; } };
const label = (kindOf, win) => `${kindSafe(kindOf, win) || 'stray'} "${titleSafe(win)}"`;

function stepFiles(dir, only) {
  const wanted = String(only || '').split(',').map(s => s.trim()).filter(Boolean);
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => STEP_FILE.test(f)).sort() : [];
  return all.filter(f => !wanted.length || wanted.some(w => f.startsWith(w)));
}

async function until(cond, { timeout = WAIT_TIMEOUT_MS, every = WAIT_EVERY_MS, what = 'the condition' } = {}) {
  const start = Date.now();
  for (;;) {
    const value = await cond();
    if (value) return value;
    if (Date.now() - start >= timeout) throw new Error(`Waited ${timeout} ms for ${what}.`);
    await sleep(every);
  }
}
function withTimeout(promise, ms, message) {
  let timer = null;
  const limit = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([Promise.resolve(promise), limit]).finally(() => clearTimeout(timer));
}

/** The helper a step gets: its name, notes, waits, code in a window, pictures, checks and bench numbers. */
function helper(run, name, notes) {
  const fail = message => { throw new Error(message); };
  return {
    name, ctx: run.ctx, electron: run.electron, real: run.result.real, out: run.outDir,
    note: text => { notes.push(String(text)); },
    wait: sleep,
    until,
    js: (win, code) => win.webContents.executeJavaScript(code),
    shot: async (win, file) => {
      const image = await win.webContents.capturePage();
      const target = path.join(run.outDir, `${file}.png`);
      fs.writeFileSync(target, image.toPNG());
      return target;
    },
    assert: (cond, message) => (cond ? undefined : fail(message)),
    fail,
    bench: (key, value) => { run.result.bench[key] = value; },
    windows: () => run.electron.BrowserWindow.getAllWindows(),
    shown: () => [...run.result.shown],
  };
}

/** Loads a step and starts it, with its time limit. */
function startStep(run, file, name, notes) {
  const mod = require(path.join(run.stepsDir, file));
  const fn = typeof mod === 'function' ? mod : mod && mod.run;
  if (typeof fn !== 'function') throw new Error(`${file} does not export a step function.`);
  const timeout = (mod && mod.timeout) || STEP_TIMEOUT_MS;
  return withTimeout(fn(helper(run, name, notes)), timeout, `The step took longer than ${timeout} ms.`);
}

async function runStep(run, file) {
  const name = file.replace(/\.js$/, '');
  const notes = [];
  const t0 = Date.now();
  let ok = true;
  try {
    // The step runs in its own async context, so a call it makes after its time is up is still charged to it.
    await run.stepOf.run(name, () => startStep(run, file, name, notes));
  } catch (e) {
    ok = false;
    notes.push(`Failed: ${e.message}`);
  }
  return { name, ok, ms: Date.now() - t0, notes: [...notes] };
}

const lastPrefs = win => { try { return win.webContents.getLastWebPreferences() || {}; } catch { return {}; } };
// A closing window's page can be gone before the window is; a page that is gone opens nothing.
const pageGone = win => !win.webContents || (typeof win.webContents.isDestroyed === 'function' && win.webContents.isDestroyed());
/** True the first time a window is seen whose page can open alert and confirm boxes: one made without disableDialogs. */
function dialogsOpen(run, win) {
  if (pageGone(win) || run.dialogsSeen.has(win) || lastPrefs(win).disableDialogs === true) return false;
  run.dialogsSeen.add(win);
  return true;
}

/** After a step: windows outside the factory are strays, any window on screen fails the step, and so does a window whose page can open dialogs. */
function checkStep(run, step) {
  const open = run.Windows.getAllWindows().filter(w => !w.isDestroyed());
  open.forEach(w => run.checkStray(w, step.name));
  // Hiding a minimized window takes it off the taskbar but leaves it minimized, so one hidden here counts again only once visible.
  const onScreen = visibleWindows(run.Windows).filter(w => w.isVisible() || !run.hiddenMinimized.has(w));
  const onScreenLabels = onScreen.map(w => label(run.kindOf, w) + (isMinimized(w) ? ' (minimized to the taskbar)' : ''));
  const dialogs = open.filter(w => dialogsOpen(run, w)).map(w => label(run.kindOf, w));
  run.result.visibleAtEnd = Math.max(run.result.visibleAtEnd, onScreen.length);
  onScreen.forEach(w => { if (isMinimized(w)) run.hiddenMinimized.add(w); w.hide(); });
  const problems = [
    onScreen.length ? `${onScreen.length} window${onScreen.length === 1 ? ' was' : 's were'} visible at the end of the step: ${onScreenLabels.join(', ')}.` : '',
    dialogs.length ? `${dialogs.length === 1 ? 'A window' : `${dialogs.length} windows`} without webPreferences.disableDialogs can open alert and confirm boxes that no trap stops: ${dialogs.join(', ')}.` : '',
  ].filter(Boolean);
  return problems.length ? { ...step, ok: false, notes: [...step.notes, ...problems] } : step;
}

/** Each step with what was charged to it, even after it ended: what it tried to show or open, and the stray windows it made. */
function charged(result) {
  return result.steps.map(step => {
    const shown = [...new Set(result.shown.filter(e => e.step === step.name).map(e => e.what))];
    const strays = result.strayWindows.filter(w => w.step === step.name).map(w => `"${w.title}"`);
    const problems = [
      shown.length ? `This step tried to show or open something: ${shown.join(', ')}.` : '',
      strays.length ? `This step made a window outside lib/windows.js: ${strays.join(', ')}.` : '',
    ].filter(Boolean);
    return problems.length ? { ...step, ok: false, notes: [...step.notes, ...problems] } : step;
  });
}

/** True when every step passed, nothing was shown, no window was a stray and none was visible at a step end. */
function passed(result) {
  return result.steps.every(s => s.ok) && !result.shown.length && !result.strayWindows.length && result.visibleAtEnd === 0;
}

function summary(result) {
  const failed = result.steps.filter(s => !s.ok);
  const head = result.ok ? `The self-check passed: ${result.steps.length} step${result.steps.length === 1 ? '' : 's'}, nothing shown, no stray windows.`
    : `The self-check failed: ${failed.length} of ${result.steps.length} steps failed, ${result.shown.length} things shown, ${result.strayWindows.length} stray windows, ${result.visibleAtEnd} visible at a step end.`;
  const steps = result.steps.flatMap(s => [`${s.name} ${s.ok ? 'passed' : 'failed'} in ${s.ms} ms.`, ...s.notes.map(n => `  ${n}`)]);
  const shown = result.shown.map(e => `Shown: ${e.what} in ${e.step}${e.kind || e.title ? ` (${e.kind || 'stray'} "${e.title}")` : ''}.`);
  const strays = result.strayWindows.map(w => `Stray window "${w.title}" from ${w.step}.`);
  return [head, ...steps, ...shown, ...strays].join('\n') + '\n';
}

/** Writes smoke.json and smoke.txt from what the run has found so far, and returns that result. */
function save(run) {
  const r = run.result;
  const found = { ...r, steps: charged(r), shown: [...r.shown], strayWindows: [...r.strayWindows], bench: { ...r.bench } };
  const res = { ...found, ok: passed(found) };
  fs.writeFileSync(path.join(run.outDir, 'smoke.json'), JSON.stringify(res, null, 2));
  fs.writeFileSync(path.join(run.outDir, 'smoke.txt'), summary(res));
  run.saved = true;
  return res;
}

/** What a run records: calls that were blocked, stray windows, and windows made visible. */
function recorders(run) {
  const { electron, result } = run;
  // Once smoke.json is written, anything found later writes it again, with ok false.
  const changed = () => {
    if (!run.saved) return;
    try { save(run); } catch (e) { process.stderr.write(`The self-check could not write its result again: ${e.message}\n`); }
  };
  run.record = entry => {
    const target = entry.target && entry.target.webContents ? entry.target : electron.BrowserWindow.getAllWindows().find(w => entry.target && w.webContents === entry.target);
    result.shown.push({ what: entry.what, step: entry.step || run.stepNow(), kind: target ? kindSafe(run.kindOf, target) : null, title: target ? titleSafe(target) : '' });
    changed();
  };
  run.checkStray = (win, step) => {
    if (run.strays.has(win) || win.isDestroyed() || kindSafe(run.kindOf, win)) return;
    run.strays.add(win);
    result.strayWindows.push({ step, title: titleSafe(win) });
    changed();
  };
  // A window made with show:true is on screen as soon as Electron builds it: hide it at once, and look again once the
  // code that made it has finished, when the factory has also tagged it.
  run.onCreated = (event, win) => {
    const step = run.stepNow();
    const look = () => {
      if (win.isDestroyed() || !win.isVisible()) return;
      win.hide();
      run.record({ what: 'BrowserWindow created visible', target: win, step });
    };
    look();
    setImmediate(() => { look(); run.checkStray(win, step); });
  };
  return run;
}

function setup(ctx) {
  const electron = ctx.electron || require('electron');
  const outDir = ctx.outDir || process.env.AIDINAL_SMOKE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-'));
  // Made before the first step, so a step can save a picture there.
  fs.mkdirSync(outDir, { recursive: true });
  const real = ctx.real !== undefined ? !!ctx.real : process.env.AIDINAL_SMOKE_REAL === '1';
  const result = { ok: true, real, steps: [], shown: [], strayWindows: [], visibleAtEnd: 0, bench: {} };
  const run = {
    ctx, electron, outDir, result, current: '(start)', saved: false, stepsDir: ctx.stepsDir || path.join(__dirname, 'steps'), kindOf: ctx.kindOf || defaultKindOf(),
    stepOf: new AsyncLocalStorage(), strays: new WeakSet(), hiddenMinimized: new WeakSet(), dialogsSeen: new WeakSet(),
  };
  // BaseWindow.getAllWindows also lists windows that are not BrowserWindows; older Electron has only BrowserWindow.
  run.Windows = electron.BaseWindow && typeof electron.BaseWindow.getAllWindows === 'function' ? electron.BaseWindow : electron.BrowserWindow;
  // A call made inside a step's own code is charged to that step, even after its time is up; any other to the step running now.
  run.stepNow = () => run.stepOf.getStore() || run.current;
  return recorders(run);
}

// A run's traps stay on after it ends; the next run on the same electron takes them off before it puts on its own.
const lingering = new WeakMap();
/** Puts a run's traps on, after taking off any an earlier run left, and returns how to take them off. */
function trapFor(r) {
  const earlier = lingering.get(r.electron);
  if (earlier) earlier();
  const untrap = trap(r.electron, r.record);
  r.electron.app.on('browser-window-created', r.onCreated);
  let on = true;
  const release = () => {
    if (!on) return;
    on = false;
    if (lingering.get(r.electron) === release) lingering.delete(r.electron);
    r.electron.app.removeListener('browser-window-created', r.onCreated);
    untrap();
  };
  lingering.set(r.electron, release);
  return release;
}

/**
 * Runs the self-check. ctx: { electron, stepsDir, outDir, only, real, kindOf, restoreTraps, ...anything the steps need }.
 * The traps stay on after it resolves unless ctx.restoreTraps is true.
 * @returns {Promise<object>} the result, also written to <outDir>/smoke.json and smoke.txt
 */
async function run(ctx = {}) {
  const r = setup(ctx);
  const files = stepFiles(r.stepsDir, ctx.only !== undefined ? ctx.only : process.env.AIDINAL_SMOKE_ONLY);
  const release = trapFor(r);
  try {
    if (!files.length) r.result.steps.push({ name: '(steps)', ok: false, ms: 0, notes: [ctx.only || process.env.AIDINAL_SMOKE_ONLY ? `No step matched ${ctx.only || process.env.AIDINAL_SMOKE_ONLY}.` : `No steps were found in ${r.stepsDir}.`] });
    for (const file of files) {
      r.current = file.replace(/\.js$/, '');
      r.result.steps.push(checkStep(r, await runStep(r, file)));
    }
  } finally {
    r.current = AFTER_STEPS;
    if (ctx.restoreTraps) release();
  }
  return save(r);
}

module.exports = { run, trap, visibleWindows, until, summary, passed };
