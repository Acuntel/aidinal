'use strict';
// A stand-in for Electron that main.js can start on under plain Node, for test/seams.test.js. Nothing is drawn: a window
// remembers its options, bounds, title and what was sent to its page, and every call that would show, focus or open
// something is written to log. ipc lets a test call main.js's IPC handlers the way a page would.
const { EventEmitter } = require('events');

const AREA = Object.freeze({ x: 0, y: 0, width: 1920, height: 1040 });

function makeApp(log) {
  const app = new EventEmitter();
  const paths = {};
  let markReady = null;
  const ready = new Promise(resolve => { markReady = resolve; });
  Object.assign(app, {
    setPath: (name, p) => { paths[name] = p; },
    getPath: name => paths[name] || '',
    requestSingleInstanceLock: () => true,
    whenReady: () => ready,
    exit: code => { log.push(`app.exit ${code}`); },
    quit: () => { log.push('app.quit'); },
    focus: () => { log.push('app.focus'); },
  });
  return { app, markReady: () => markReady() };
}

function makeWindows(app, log) {
  const windows = [];
  class WebContents extends EventEmitter {
    constructor(win, prefs) { super(); this.win = win; this.prefs = { ...(prefs || {}) }; this.sent = []; this.destroyed = false; }
    send(channel, ...args) { this.sent.push({ channel, args }); }
    getURL() { return this.win.url || ''; }
    setWindowOpenHandler(fn) { this.openHandler = fn; }
    executeJavaScript() { return Promise.resolve(null); }
    getLastWebPreferences() { return { ...this.prefs }; }
    isDestroyed() { return this.destroyed; }
  }
  class BrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      Object.assign(this, { opts, title: opts.title || '', visible: opts.show !== false, menuRemoved: 0, destroyed: false, minimized: false, onTop: !!opts.alwaysOnTop });
      this.bounds = { x: opts.x || 0, y: opts.y || 0, width: opts.width || 0, height: opts.height || 0 };
      this.webContents = new WebContents(this, opts.webPreferences);
      windows.push(this);
      app.emit('browser-window-created', {}, this);
      app.emit('web-contents-created', {}, this.webContents);
    }
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
    static fromWebContents(wc) { return windows.find(w => w.webContents === wc) || null; }
    removeMenu() { this.menuRemoved += 1; }
    loadURL(u) { this.url = u; return Promise.resolve(); }
    loadFile(f) { this.file = f; return Promise.resolve(); }
    show() { this.visible = true; log.push('show'); }
    showInactive() { this.visible = true; log.push('showInactive'); }
    focus() { log.push('focus'); }
    moveTop() { log.push('moveTop'); }
    hide() { this.visible = false; }
    restore() { this.minimized = false; log.push('restore'); }
    minimize() { this.minimized = true; log.push('minimize'); }
    isMinimized() { return this.minimized; }
    isVisible() { return this.visible && !this.destroyed; }
    isDestroyed() { return this.destroyed; }
    setBounds(b) { this.bounds = { ...b }; }
    getBounds() { return { ...this.bounds }; }
    setAlwaysOnTop(on) { this.onTop = !!on; }
    isAlwaysOnTop() { return this.onTop; }
    setTitle(t) { this.title = String(t); }
    getTitle() { return this.title; }
    setIgnoreMouseEvents(on) { this.through = !!on; }
    close() {
      if (this.destroyed) return;
      this.emit('close', { preventDefault() {} });
      this.destroyed = true;
      this.webContents.destroyed = true;
      this.emit('closed');
    }
    /** The args of each message main.js sent this window's page on a channel. */
    sentOn(channel) { return this.webContents.sent.filter(s => s.channel === channel).map(s => s.args); }
  }
  return { BrowserWindow, windows };
}

function makeIpc() {
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (channel, fn) => {
    if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
    handlers.set(channel, fn);
  };
  const ipc = {
    send: (channel, win, ...args) => ipcMain.emit(channel, { sender: win.webContents }, ...args),
    invoke: async (channel, win, ...args) => handlers.get(channel)({ sender: win.webContents }, ...args),
    handled: channel => handlers.has(channel),
  };
  return { ipcMain, ipc };
}

/**
 * A fresh stand-in. Besides Electron's own names it gives log, windows, templates (every menu built), trays, ipc and
 * ready() (resolves app.whenReady()).
 * @returns {object}
 */
function create({ area = AREA } = {}) {
  const log = [];
  const templates = [];
  const trays = [];
  const { app, markReady } = makeApp(log);
  const { BrowserWindow, windows } = makeWindows(app, log);
  const { ipcMain, ipc } = makeIpc();
  class Tray extends EventEmitter {
    constructor(icon) { super(); this.icon = icon; trays.push(this); }
    setToolTip(t) { this.tip = t; }
    popUpContextMenu(menu) { log.push('Tray.popUpContextMenu'); this.lastMenu = menu; }
  }
  const Menu = { buildFromTemplate: template => { templates.push(template); return { template, popup: () => { log.push('Menu.popup'); } }; } };
  const screen = { getDisplayNearestPoint: () => ({ workArea: { ...area } }), getCursorScreenPoint: () => ({ x: 960, y: 520 }), getPrimaryDisplay: () => ({ workArea: { ...area } }) };
  const blocked = [];
  const session = { defaultSession: { webRequest: { onBeforeRequest: fn => { blocked.push(fn); } }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } };
  const shell = { openExternal: async () => { log.push('shell.openExternal'); }, openPath: async () => { log.push('shell.openPath'); return ''; } };
  const clipboard = { readText: () => '', readImage: () => ({ isEmpty: () => true }), writeText: () => {} };
  const nativeImage = { createFromPath: p => ({ path: p }) };
  return { app, BrowserWindow, ipcMain, Menu, Tray, screen, session, shell, clipboard, nativeImage, dialog: {}, log, windows, templates, trays, ipc, ready: markReady };
}

module.exports = { create, AREA };
