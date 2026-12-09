'use strict';
// Starts main.js under plain Node with a server.js that records what main.js asks of it, for test/server.test.js: the
// options start is given, and what main.js does with the server at quit and on a signal. Electron and node-pty are the
// seams stand-ins; the hub, the self-check runner and the tool search are replaced; every folder is a temp folder; and
// every timer main.js sets runs on the test's mock clock. Nothing is shown, started or sent: SIGINT and SIGTERM never
// reach the process, and the listeners main.js adds for them are handed to the test and removed after it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const fakeElectron = require('../seams/electron');
const fakePty = require('../seams/pty');
const { until, TOOLS, NOW } = require('../seams/boot');

const ROOT = path.join(__dirname, '..', '..', '..');
const MAIN = path.join(ROOT, 'main.js');
const SERVED_PORT = 45678;                  // the port the recording server says it took, as a real one may on a taken port
const SIGNALS = Object.freeze(['SIGINT', 'SIGTERM']);
const PTY_UTILS = { loadNativeModule: () => ({ dir: path.join('node_modules', 'node-pty', 'build', 'Release') }) };

function recordingServer(state) {
  return {
    start: async (ctx, opts) => {
      state.started = [...state.started, { ctx, opts }];
      if (state.startError) throw state.startError;
      return { port: SERVED_PORT, token: opts.token, close: async () => { state.closed += 1; } };
    },
  };
}

function standIns(state) {
  const realPaths = require('../../../lib/paths');
  const hub = () => ({ show: () => null, ask: async () => '', act: () => ({ say: '' }), look: () => [], window: () => null, page: () => '' });
  return {
    './server.js': recordingServer(state),
    './hub.js': hub,
    './smoke': { run: () => new Promise(resolve => { state.finishRun = resolve; }) },
    './lib/paths': { ...realPaths, findTools: () => ({ ...TOOLS }) },
  };
}

function hook(state, electron, pty, home) {
  const realLoad = Module._load, realHome = os.homedir, realEmit = process.emit;
  const replaced = standIns(state);
  Module._load = function load(request, parent, isMain) {
    if (request === 'electron') return electron;
    if (request === 'node-pty') return pty;
    if (request === 'node-pty/lib/utils') return PTY_UTILS;
    if (parent && parent.filename === MAIN && Object.prototype.hasOwnProperty.call(replaced, request)) return replaced[request];
    return realLoad.call(this, request, parent, isMain);
  };
  os.homedir = () => home;
  process.emit = function emit(event, ...args) {
    if (SIGNALS.includes(event)) { state.signals = [...state.signals, event]; return false; }
    return realEmit.call(this, event, ...args);
  };
  return () => { Module._load = realLoad; os.homedir = realHome; process.emit = realEmit; };
}

// The variables main.js reads, with nothing inherited that names real state, the self-check's included; gives a
// function that puts every variable back as it was.
function useEnv(root) {
  const at = name => path.join(root, name);
  const before = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^(AIDINAL_\w*|CLAUDE_CONFIG_DIR)$/i.test(k)) delete process.env[k];
  Object.assign(process.env, {
    AIDINAL_USERDATA: at('userData'), AIDINAL_BOARD_FILE: at('board.json'), AIDINAL_HUB_KEEP: at('hub.json'), AIDINAL_STOPPED_FILE: at('stopped.flag'),
    TEMP: at('tmp'), TMP: at('tmp'), AIDINAL_SMOKE: '1', AIDINAL_SMOKE_DIR: at('out'), AIDINAL_SMOKE_CLAUDE_CONFIG: at('claude-config'),
    AIDINAL_CLAUDE: path.join(ROOT, 'tools', 'fake-claude.js'), AIDINAL_PARTS_DIR: at('parts'), AIDINAL_VOICE_FILE: at('voice.json'),
  });
  return () => {
    for (const k of Object.keys(process.env)) if (!Object.prototype.hasOwnProperty.call(before, k)) delete process.env[k];
    for (const [k, v] of Object.entries(before)) if (process.env[k] !== v) process.env[k] = v;
  };
}

/**
 * Starts main.js as the self-check does, up to the point its steps would run. startError makes the server fail to start.
 * @param {object} t the node:test context; its mock timers run main.js's timers
 * @returns {Promise<{electron: object, state: object, root: string, added: Function, tick: Function, cleanup: Function}>}
 *   state has started ([{ctx, opts}] for each start), closed (how often close ran), signals (those main.js emitted) and
 *   finishRun (ends the self-check, so main.js quits); added() gives the SIGINT and SIGTERM listeners main.js added
 */
async function bootMain(t, { startError = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p10-main-'));
  ['userData', 'work', 'home', 'tmp', 'out', 'claude-config', 'parts'].forEach(d => fs.mkdirSync(path.join(root, d)));
  fs.writeFileSync(path.join(root, 'userData', 'config.json'), JSON.stringify({ v: 1, workdir: path.join(root, 'work') }));
  const electron = fakeElectron.create();
  const state = { started: [], closed: 0, signals: [], finishRun: null, startError };
  const before = Object.fromEntries(SIGNALS.map(s => [s, process.listeners(s)]));
  const added = () => Object.fromEntries(SIGNALS.map(s => [s, process.listeners(s).filter(f => !before[s].includes(f))]));
  const restoreEnv = useEnv(root);
  const unhook = hook(state, electron, fakePty.create(), path.join(root, 'home'));
  const cleanup = () => {
    Object.entries(added()).forEach(([s, fns]) => fns.forEach(f => process.removeListener(s, f)));
    electron.BrowserWindow.getAllWindows().forEach(w => w.close());
    t.mock.timers.reset();
    unhook();
    restoreEnv();
    delete require.cache[MAIN];
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
    delete require.cache[MAIN];
    require(MAIN);
    electron.ready();
    await until(() => {
      if (electron.log.includes('app.exit 1')) throw new Error('main.js could not start.');
      return state.finishRun;
    }, 'main.js to start its self-check');
  } catch (e) {
    cleanup();
    throw e;
  }
  return { electron, state, root, added, tick: ms => t.mock.timers.tick(ms), cleanup };
}

module.exports = { bootMain, SERVED_PORT };
