'use strict';
// The settings page and the keys. This part adds the sections this package owns to the settings model (who you are, the
// look, the orb switches, the keys, live on screen), opens settings.html from the tray menu through ctx.openWindow,
// answers the page's doors, tells orbs, the main orb, viewers and the picker when the look changes, gives orb pages
// their keys from shortcuts.json, and writes the key helper for AutoHotkey v2 into <userData>/generated/aidinal.ahk.
// The helper starts only when AutoHotkey v2 is installed, it is turned on in settings, and Brady's own key scripts are
// not running; otherwise one notice says why. In the self-check it never starts and no process is listed.
// Every change goes through ctx.setConfig, which checks it, writes config.json atomically and tells the bus.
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
const WINDOW = Object.freeze({ width: 600, height: 820, minWidth: 440, minHeight: 520, title: 'Aidinal settings' });
const HELPER_FILE = path.join('generated', 'aidinal.ahk');
const NOTIFY_FLAG = 'CLAUDE_NOTIFY_DRY';
const HEX = /^#[0-9a-f]{6}$/i;
const KEY_MAX = 200;
const TEXT_MAX = 2000;
const SHOWN_MAX = 300;
const LIST_TIMEOUT_MS = 10000;
const LIST_BYTES = 1024 * 1024;
const NEEDS_KEY = 'The settings door needs the name of a setting and its new value.';
const UNCHECKED = 'Aidinal could not see which AutoHotkey scripts are running, so the key helper stays off until you turn it on again.';
const IN_SMOKE = 'The key helper never runs in the self-check.';
const RUNNING = 'The key helper is running.';
const STOPPED = 'The key helper stopped, so turn it off and on again to start it.';
const PS_LIST = "Get-CimInstance Win32_Process -Filter \"Name like 'AutoHotkey%'\" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress";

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
    say: "Orbs start in this folder. A new folder is used from Aidinal's next start.", apply };
}

function lookRows(config) {
  return [
    { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: config.look.jiggle,
      say: 'How much the water moves when you drag an orb or words come in.' },
    { key: 'look.openDepth', label: 'Open depth', kind: 'slider', min: 0, max: 1, step: 0.05, value: config.look.openDepth,
      say: 'How much the water in an open orb moves, compared with a small one.' },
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
        : 'Holding an orb with the mouse records you, and Aidinal finds a program on this computer to turn it into words.' },
    { key: 'shortcuts.runAhk', label: 'Key helper', kind: 'toggle', value: runAhk, disabled: !helper.ahk && !runAhk, note: helper.note,
      say: "Runs Aidinal's own AutoHotkey script, so the chords under Anywhere work in every window." },
    { key: 'commands', label: 'Commands', kind: 'button', value: 'Show every key', press: 'commands', say: 'Every key and gesture, in one list.' },
  ];
}

function liveRows(config) {
  return [{ key: 'live.enabled', label: 'Shrink an orb to a corner while it drives the screen', kind: 'toggle', value: config.live.enabled === true,
    say: 'While an orb works the mouse and keyboard for you, it becomes a small panel in a corner, so it does not cover its work.' }];
}

function addSections(model, ctx, home, facts) {
  const config = () => ctx.config;
  model.addSection({ id: 'you', title: 'You', order: 10, rows: () => [personRow(config()), workdirRow(config(), home)] });
  model.addSection({ id: 'look', title: 'Look', order: 20, rows: () => lookRows(config()) });
  model.addSection({ id: 'orbs', title: 'Orbs', order: 30, rows: () => orbRows(config()) });
  model.addSection({ id: 'keys', title: 'Keys', order: 40, rows: () => keyRows(config(), facts()) });
  model.addSection({ id: 'live', title: 'Live on screen', order: 90, rows: () => liveRows(config()) });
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

/** The key helper's life: its file, whether it may start, the AutoHotkey process, and the sentence that says why. */
function createHelper(ctx, deps, tell) {
  let child = null, generation = 0;
  let status = { ahk: '', state: 'off', why: '' };
  const file = () => (ctx.dataDir ? path.join(ctx.dataDir, HELPER_FILE) : '');

  function stop() {
    const proc = child;
    child = null;
    if (proc) { try { proc.kill(); } catch { /* it has already gone */ } }
  }

  function write(keys) {
    if (!file()) return;
    try { atomic.writeTextAtomic(file(), shortcuts.toAhk(keys)); } catch (e) { tell(`Aidinal could not write the key helper (${why(e)}).`); }
  }

  function findAhk() {
    try { return String(deps.findAhk() || ''); } catch { return ''; }
  }

  function startChild(ahk) {
    try {
      const proc = deps.spawn(ahk, [file(), process.execPath, String(process.pid)], { windowsHide: true, stdio: 'ignore' });
      child = proc;
      status = { ahk, state: 'running', why: '' };
      if (proc && typeof proc.on === 'function') {
        proc.on('error', e => { if (child !== proc) return; child = null; status = { ahk, state: 'failed', why: `The key helper could not start (${why(e)}).` }; ctx.notice(status.why); });
        proc.on('exit', () => { if (child !== proc) return; child = null; status = { ahk, state: 'stopped', why: STOPPED }; });
      }
    } catch (e) {
      status = { ahk, state: 'failed', why: `The key helper could not start (${why(e)}).` };
      ctx.notice(status.why);
    }
  }

  // Decides again from the config as it is now; a change starts the helper again with the new file.
  async function refresh(keys) {
    const gen = ++generation;
    stop();
    write(keys);
    const ahk = findAhk();
    const runAhk = ctx.config.shortcuts.runAhk === true;
    const first = shortcuts.helperPlan({ ahk, runAhk, ownRunning: false });
    if (!first.start || ctx.SMOKE) {
      status = { ahk, state: first.start ? 'smoke' : ahk ? 'off' : 'missing', why: first.start ? IN_SMOKE : first.why };
      if (runAhk && !ctx.SMOKE) ctx.notice(first.why);
      return;
    }
    let own;
    try { own = shortcuts.ownScriptsRunning(await deps.listProcesses()); } catch { own = null; }
    if (gen !== generation) return;
    const plan = own === null ? { start: false, why: UNCHECKED } : shortcuts.helperPlan({ ahk, runAhk, ownRunning: own });
    if (!plan.start) { status = { ahk, state: own === null ? 'unchecked' : 'own', why: plan.why }; ctx.notice(plan.why); return; }
    startChild(ahk);
  }

  // The line under the key helper's switch, and the line under the Anywhere chords.
  const note = () => (status.state === 'running' ? RUNNING : status.state === 'off' ? '' : status.why);
  const line = () => (status.state === 'running' || status.state === 'smoke' ? '' : status.why);
  return { refresh, stop, note, line, ahk: () => status.ahk };
}

// ---------- the page ----------

function validPayload(p) {
  if (!isPlain(p) || typeof p.key !== 'string' || !p.key || p.key.length > KEY_MAX) return false;
  const v = p.value;
  return typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= TEXT_MAX);
}

function createPage(ctx) {
  let win = null;
  let view = VIEWS[0];
  const alive = () => win && !(typeof win.isDestroyed === 'function' && win.isDestroyed());
  function bringUp() {
    if (ctx.SMOKE) return;
    try {
      if (typeof win.isMinimized === 'function' && win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } catch { /* a window closing as it is asked for is left alone */ }
  }
  function open(next) {
    view = VIEWS.includes(next) ? next : VIEWS[0];
    if (alive()) {
      ctx.send(win, 'settings.view', { view });
      bringUp();
      return win;
    }
    win = ctx.openWindow({ kind: KIND, file: path.join(ctx.ROOT, PAGE_FILE), show: true, opts: { ...WINDOW } });
    const opened = win;
    if (opened && typeof opened.on === 'function') opened.on('closed', () => { if (win === opened) win = null; });
    return win;
  }
  return { open, view: () => view };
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

function openDoors(ctx, model, page, getKeys, helper) {
  ctx.doors.handle('settings.start', [KIND], () => ({ view: page.view() }));
  ctx.doors.handle('settings.sections', [KIND], () => model.sections());
  ctx.doors.handle('settings.set', [KIND], async payload => {
    if (!validPayload(payload)) return { error: NEEDS_KEY };
    try {
      const row = await model.set(payload.key, payload.value);
      return { ok: true, row, sections: model.sections() };
    } catch (e) {
      return { error: sentence(e) };
    }
  });
  ctx.doors.handle('settings.commands', [KIND], () => shortcuts.commandsList(getKeys(), ctx.menus, engineOf(ctx), { helper: helper.line() }));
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
  openDoors(ctx, model, page, () => state.keys, helper);
  ctx.menus.tray.push({ label: 'Settings', click: () => page.open('settings') }, { label: 'Commands', click: () => page.open('commands') });
  listen(ctx, state, helper, tell);
  await helper.refresh(state.keys);
}

module.exports = { start };
