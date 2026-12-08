'use strict';
// Used by launch.test.js: loads hub.js (the main orb) under plain Node with a stand-in for Electron, a ctx made of temp
// folders, and spawn and execFile wrapped so a test can see what hub.js tried to start. Only the test's own stand-in
// file is ever passed to the real spawn or execFile; every other program is refused or answered with an error.
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const AREA = { x: 0, y: 0, width: 800, height: 600 };

// A window that records what the main process sends it.
class FakeWindow {
  constructor() { this.sent = []; this.webContents = { send: (channel, value) => this.sent.push({ channel, value }) }; }
  static fromWebContents() { return null; }
  setIgnoreMouseEvents() {}
  loadURL() {}
  once() {}
  on() {}
  show() {}
  showInactive() {}
  focus() {}
  hide() {}
  isDestroyed() { return false; }
  getBounds() { return { ...AREA }; }
  lastData() { return (this.sent.filter(s => s.channel === 'hub-data').pop() || {}).value; }
}

const FAKE_ELECTRON = {
  BrowserWindow: FakeWindow,
  ipcMain: { on() {}, handle() {} },
  screen: { getPrimaryDisplay: () => ({ workArea: { ...AREA } }) },
  shell: { openExternal() {}, openPath() {} },
};

/**
 * hub.js's startHub, loaded with Electron faked and child_process wrapped. Each start attempt is pushed to calls as
 * [kind, file]; only `cmd` reaches the real spawn or execFile.
 * @param {{cmd: string, calls: Array}} opts
 * @returns {Function}
 */
function loadHub({ cmd, calls }) {
  const electronFile = require.resolve('electron');
  const hubFile = require.resolve('../hub.js');
  const saved = { electron: require.cache[electronFile], spawn: childProcess.spawn, execFile: childProcess.execFile };
  require.cache[electronFile] = { id: electronFile, filename: electronFile, loaded: true, exports: FAKE_ELECTRON, children: [] };
  childProcess.spawn = (file, ...rest) => {
    calls.push(['spawn', file]);
    if (file !== cmd) throw new Error('Only the stand-in may be started in tests.');
    return saved.spawn(file, ...rest);
  };
  childProcess.execFile = (file, args, opts, cb) => {
    calls.push(['execFile', file]);
    if (file === cmd) return saved.execFile(file, args, opts, cb);
    const done = typeof opts === 'function' ? opts : cb;
    setImmediate(() => done(new Error('Nothing else is started in tests.'), ''));
    return null;
  };
  delete require.cache[hubFile];
  try {
    return require(hubFile);
  } finally {
    childProcess.spawn = saved.spawn;
    childProcess.execFile = saved.execFile;
    if (saved.electron) require.cache[electronFile] = saved.electron; else delete require.cache[electronFile];
    delete require.cache[hubFile];
  }
}

/** The shell context main.js gives hub.js, made of one temp folder. */
function fakeCtx({ dir, tools, config, notices }) {
  return {
    ROOT: dir, cfg: require('../models.json'), orbs: new Map(), SMOKE: false, dataDir: dir, workdir: dir, tools, config,
    board: { file: path.join(dir, 'board.json') },
    notice: line => { if (line && !notices.includes(line)) notices.push(line); },   // as main.js: each line once
    gate: { ok: () => true, refusal: () => '', results: () => [], recheck: () => true },
    generated: { settings: path.join(dir, 'claude-settings.json'), rules: path.join(dir, 'style.md'), hubRules: path.join(dir, 'hub.md') },
    icon: () => null, url: p => p, prefs: {},
    openOrb: () => null, startTerm: () => {}, openMock: () => '',
  };
}

/** Starts the hub with the home folder pointed at a temp folder, so its account slots are looked for there. */
function startWithHome(startHub, S, home) {
  const real = os.homedir;
  os.homedir = () => home;
  try {
    return startHub(S);
  } finally {
    os.homedir = real;
  }
}

module.exports = { loadHub, fakeCtx, startWithHome };
