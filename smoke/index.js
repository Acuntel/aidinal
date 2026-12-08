'use strict';
// The hidden self-check runner. It runs the steps in smoke/steps in file-name order, blocks and records every call that
// could show, focus or open something, checks every window at each step end, and writes smoke.json and smoke.txt.
// It never shows a window and never quits the app; the caller does that once run() resolves.
const fs = require('fs');
const os = require('os');
const path = require('path');

const STEP_TIMEOUT_MS = 120000;
const WAIT_TIMEOUT_MS = 20000;
const WAIT_EVERY_MS = 50;
const STEP_FILE = /^\d.*\.js$/;
const WINDOW_METHODS = ['show', 'showInactive', 'focus', 'moveTop', 'restore', 'maximize', 'setFullScreen', 'flashFrame'];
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

/** Every window that is open and visible right now. */
function visibleWindows(BrowserWindow) {
  return BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.isVisible());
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

async function runStep(run, file) {
  const name = file.replace(/\.js$/, '');
  const notes = [];
  const t0 = Date.now();
  let ok = true;
  try {
    const mod = require(path.join(run.stepsDir, file));
    const fn = typeof mod === 'function' ? mod : mod && mod.run;
    if (typeof fn !== 'function') throw new Error(`${file} does not export a step function.`);
    const timeout = (mod && mod.timeout) || STEP_TIMEOUT_MS;
    await withTimeout(fn(helper(run, name, notes)), timeout, `The step took longer than ${timeout} ms.`);
  } catch (e) {
    ok = false;
    notes.push(`Failed: ${e.message}`);
  }
  return { name, ok, ms: Date.now() - t0, notes };
}

/** After a step: windows outside the factory are strays, and any visible window fails the step. */
function checkStep(run, step, before) {
  run.Windows.getAllWindows().forEach(w => run.checkStray(w, step.name));
  const visible = visibleWindows(run.Windows);
  run.result.visibleAtEnd = Math.max(run.result.visibleAtEnd, visible.length);
  visible.forEach(w => w.hide());
  const shown = run.result.shown.slice(before.shown).map(e => e.what);
  const strays = run.result.strayWindows.slice(before.strays).map(w => `"${w.title}"`);
  const problems = [
    visible.length ? `${visible.length} window${visible.length === 1 ? ' was' : 's were'} visible at the end of the step: ${visible.map(w => label(run.kindOf, w)).join(', ')}.` : '',
    shown.length ? `This step tried to show or open something: ${[...new Set(shown)].join(', ')}.` : '',
    strays.length ? `This step made a window outside lib/windows.js: ${strays.join(', ')}.` : '',
  ].filter(Boolean);
  return problems.length ? { ...step, ok: false, notes: [...step.notes, ...problems] } : step;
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

function setup(ctx) {
  const electron = ctx.electron || require('electron');
  const outDir = ctx.outDir || process.env.AIDINAL_SMOKE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-'));
  const real = ctx.real !== undefined ? !!ctx.real : process.env.AIDINAL_SMOKE_REAL === '1';
  const result = { ok: true, real, steps: [], shown: [], strayWindows: [], visibleAtEnd: 0, bench: {} };
  const run = { ctx, electron, outDir, result, current: '(start)', stepsDir: ctx.stepsDir || path.join(__dirname, 'steps'), kindOf: ctx.kindOf || defaultKindOf(), strays: new WeakSet() };
  // BaseWindow.getAllWindows also lists windows that are not BrowserWindows; older Electron has only BrowserWindow.
  run.Windows = electron.BaseWindow && typeof electron.BaseWindow.getAllWindows === 'function' ? electron.BaseWindow : electron.BrowserWindow;
  run.record = entry => {
    const target = entry.target && entry.target.webContents ? entry.target : electron.BrowserWindow.getAllWindows().find(w => entry.target && w.webContents === entry.target);
    result.shown.push({ what: entry.what, step: entry.step || run.current, kind: target ? kindSafe(run.kindOf, target) : null, title: target ? titleSafe(target) : '' });
  };
  run.checkStray = (win, step) => {
    if (run.strays.has(win) || win.isDestroyed() || kindSafe(run.kindOf, win)) return;
    run.strays.add(win);
    result.strayWindows.push({ step, title: titleSafe(win) });
  };
  // A window made with show:true is on screen as soon as Electron builds it: hide it at once, and look again once the
  // code that made it has finished, when the factory has also tagged it.
  run.onCreated = (event, win) => {
    const step = run.current;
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

/**
 * Runs the self-check. ctx: { electron, stepsDir, outDir, only, real, kindOf, ...anything the steps need }.
 * @returns {Promise<object>} the result, also written to <outDir>/smoke.json and smoke.txt
 */
async function run(ctx = {}) {
  const r = setup(ctx);
  const files = stepFiles(r.stepsDir, ctx.only !== undefined ? ctx.only : process.env.AIDINAL_SMOKE_ONLY);
  const untrap = trap(r.electron, r.record);
  r.electron.app.on('browser-window-created', r.onCreated);
  try {
    if (!files.length) r.result.steps.push({ name: '(steps)', ok: false, ms: 0, notes: [ctx.only || process.env.AIDINAL_SMOKE_ONLY ? `No step matched ${ctx.only || process.env.AIDINAL_SMOKE_ONLY}.` : `No steps were found in ${r.stepsDir}.`] });
    for (const file of files) {
      r.current = file.replace(/\.js$/, '');
      const before = { shown: r.result.shown.length, strays: r.result.strayWindows.length };
      r.result.steps.push(checkStep(r, await runStep(r, file), before));
    }
  } finally {
    r.electron.app.removeListener('browser-window-created', r.onCreated);
    untrap();
  }
  const found = r.result;
  const res = { ...found, ok: passed(found) };
  fs.mkdirSync(r.outDir, { recursive: true });
  fs.writeFileSync(path.join(r.outDir, 'smoke.json'), JSON.stringify(res, null, 2));
  fs.writeFileSync(path.join(r.outDir, 'smoke.txt'), summary(res));
  return res;
}

module.exports = { run, trap, visibleWindows, until, summary, passed };
