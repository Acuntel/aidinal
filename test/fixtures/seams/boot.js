'use strict';
// Starts main.js under plain Node for test/seams.test.js. Electron, node-pty, the server, the hub, the self-check
// runner and the tool search are replaced; every folder is a temp folder, the home folder is one too, and every timer
// main.js sets runs on the test's mock clock. Nothing is shown, started or sent, and SIGINT never reaches the process.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const fakeElectron = require('./electron');
const fakePty = require('./pty');

const ROOT = path.join(__dirname, '..', '..', '..');
const MAIN = path.join(ROOT, 'main.js');
const FAKE_CLAUDE = path.join(ROOT, 'tools', 'fake-claude.js');
const NOW = Date.UTC(2026, 0, 5, 9, 0, 0);
const WAIT_MS = 20000;
// Every program the gate looks for is this Node, which exists; nothing is ever started with it here.
const TOOLS = Object.freeze({ claude: process.execPath, claudeVersion: '2.1.339', node: process.execPath, nodeDir: path.dirname(process.execPath),
  powershell: process.execPath, gitBash: '', tailscale: '', pathVar: '' });
// The start gate's terminal check loads node-pty's own native part, which is built for Electron, not this Node. The
// stand-in answers as a build made on this computer would, for any processor.
const PTY_UTILS = { loadNativeModule: () => ({ dir: path.join('node_modules', 'node-pty', 'build', 'Release') }) };

// Real time: Date runs on the mock clock.
const realMs = () => Number(process.hrtime.bigint() / 1000000n);
const turn = () => new Promise(resolve => setImmediate(resolve));

/** Waits, letting real I/O run, until cond() gives something truthy. */
async function until(cond, what = 'the condition', ms = WAIT_MS) {
  const t0 = realMs();
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (realMs() - t0 > ms) throw new Error(`Waited ${ms} ms for ${what}.`);
    await turn();
  }
}

function tempDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p08-seams-'));
  const at = name => path.join(root, name);
  const dirs = { root, userData: at('userData'), work: at('work'), home: at('home'), claude: at('claude-config'), out: at('out'), tmp: at('tmp'), stopped: at('stopped.flag') };
  [dirs.userData, dirs.work, dirs.home, dirs.claude, dirs.out, dirs.tmp].forEach(d => fs.mkdirSync(d, { recursive: true }));
  fs.writeFileSync(path.join(dirs.userData, 'config.json'), JSON.stringify({ v: 1, workdir: dirs.work }));
  return dirs;
}

// The orbs' state files go in os.tmpdir(), so it is this run's own temp folder too, and the flag a quit on purpose
// leaves for the watchdog is a temp file, so a start never removes the real one beside main.js.
function envFor(dirs, { smoke, partsDir }) {
  const base = { AIDINAL_USERDATA: dirs.userData, AIDINAL_BOARD_FILE: path.join(dirs.root, 'board.json'), AIDINAL_HUB_KEEP: path.join(dirs.root, 'hub.json'),
    AIDINAL_STOPPED_FILE: dirs.stopped, TEMP: dirs.tmp, TMP: dirs.tmp };
  if (!smoke) return base;
  return { ...base, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_DIR: dirs.out, AIDINAL_SMOKE_CLAUDE_CONFIG: dirs.claude, AIDINAL_CLAUDE: FAKE_CLAUDE, ...(partsDir ? { AIDINAL_PARTS_DIR: partsDir } : {}) };
}

// Sets the variables main.js reads, with nothing inherited that names real state; gives a function that puts every
// variable back as it was, including the ones main.js itself set or removed.
function useEnv(values) {
  const before = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^(AIDINAL_\w*|CLAUDE_CONFIG_DIR)$/i.test(k)) delete process.env[k];
  Object.assign(process.env, values);
  return () => {
    for (const k of Object.keys(process.env)) if (!Object.prototype.hasOwnProperty.call(before, k)) delete process.env[k];
    for (const [k, v] of Object.entries(before)) if (process.env[k] !== v) process.env[k] = v;
  };
}

function standIns(electron, state) {
  const realPaths = require('../../../lib/paths');
  const realRules = require('../../../lib/rules-file');
  const hubStandIn = S => {
    state.hubCtx = S;
    // Made outside the factory on purpose: main.js finds the hub window through ctx.hub.window().
    const win = new electron.BrowserWindow({ show: false, title: 'Updates' });
    state.hub = { win, shown: 0 };
    return { show: () => { state.hub.shown += 1; return win; }, ask: async () => '', act: () => ({ say: '' }), look: () => [], window: () => win, page: () => '' };
  };
  return {
    './server.js': {},
    './hub.js': hubStandIn,
    './smoke': { run: c => { state.runCtx = c; return new Promise(resolve => { state.finishRun = resolve; }); } },
    './lib/paths': { ...realPaths, findTools: () => ({ ...TOOLS }) },
    './lib/rules-file': { ...realRules, build: args => { state.rulesBuilds.push(Object.keys(args.vars || {}).sort()); return realRules.build(args); } },
  };
}

function hook(electron, pty, state, home) {
  const realLoad = Module._load, realHome = os.homedir, realEmit = process.emit;
  const replaced = standIns(electron, state);
  Module._load = function load(request, parent, isMain) {
    if (request === 'electron') return electron;
    if (request === 'node-pty') return pty;
    if (request === 'node-pty/lib/utils') return PTY_UTILS;
    if (parent && parent.filename === MAIN && Object.prototype.hasOwnProperty.call(replaced, request)) return replaced[request];
    return realLoad.call(this, request, parent, isMain);
  };
  os.homedir = () => home;
  process.emit = function emit(event, ...args) {
    if (event === 'SIGINT' || event === 'SIGTERM') { state.signals.push(event); return false; }
    return realEmit.call(this, event, ...args);
  };
  const failed = e => { state.bootError = e; };
  process.on('unhandledRejection', failed);
  return () => {
    Module._load = realLoad;
    os.homedir = realHome;
    process.emit = realEmit;
    process.removeListener('unhandledRejection', failed);
  };
}

/**
 * Starts main.js. opts: smoke (default true), partsDir, orbsJson or orbsText (written to orbs.json first), and
 * stopped (the quit-on-purpose flag is there first).
 * @param {object} t the node:test context; its mock timers run main.js's timers
 * @returns {Promise<object>} {ctx, electron, pty, dirs, state, tick, until, turn, cleanup}
 */
async function boot(t, { smoke = true, partsDir = '', orbsJson = null, orbsText = null, stopped = false } = {}) {
  const dirs = tempDirs();
  const prefs = orbsText !== null ? orbsText : orbsJson ? JSON.stringify(orbsJson) : null;
  if (prefs !== null) fs.writeFileSync(path.join(dirs.userData, 'orbs.json'), prefs);
  if (stopped) fs.writeFileSync(dirs.stopped, 'quit on purpose');
  const electron = fakeElectron.create();
  const pty = fakePty.create();
  const state = { rulesBuilds: [], signals: [], runCtx: null, hubCtx: null, hub: null, finishRun: null, bootError: null };
  const restoreEnv = useEnv(envFor(dirs, { smoke, partsDir }));
  const unhook = hook(electron, pty, state, dirs.home);
  // Closes every window, drops main.js's timers with the mock clock, and puts the process back as it was.
  const cleanup = () => {
    electron.BrowserWindow.getAllWindows().forEach(w => w.close());
    t.mock.timers.reset();
    unhook();
    restoreEnv();
    delete global.aidinalHub;
    delete require.cache[MAIN];
    fs.rmSync(dirs.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
    delete require.cache[MAIN];
    require(MAIN);
    electron.ready();
    await until(() => { if (state.bootError) throw state.bootError; return smoke ? state.runCtx : electron.trays.length; }, 'main.js to finish starting');
  } catch (e) {
    cleanup();
    throw e;
  }
  return { ctx: state.hubCtx, electron, pty, dirs, state, tick: ms => t.mock.timers.tick(ms), until, turn, cleanup };
}

module.exports = { boot, until, turn, TOOLS, NOW };
