'use strict';
// A stand-in for the electron module, for the self-check runner's tests. Nothing here draws anything: a window only
// remembers whether it would be visible, and every call that would show, open or focus something is logged in calls.
// With fixedExports the exports are getters that cannot be replaced, as in Electron, and Tray.prototype is writable
// but not configurable, as in Electron.
const { EventEmitter } = require('events');

/**
 * @param {{ fixedExports?: boolean }} [options]
 * @returns {object} app, BaseWindow, BrowserWindow, Menu, Tray, dialog, Notification, shell, webContents, calls, windows
 */
function create({ fixedExports = false } = {}) {
  const calls = [];
  const windows = [];
  const log = what => { calls.push(what); };
  const app = new EventEmitter();
  app.focus = () => log('app.focus');
  app.quit = () => log('app.quit');

  class WebContents extends EventEmitter {
    constructor(prefs) { super(); this.prefs = { ...prefs }; }
    openDevTools() { log('openDevTools'); }
    toggleDevTools() { log('toggleDevTools'); }
    inspectElement() { log('inspectElement'); }
    executeJavaScript(code) { return Promise.resolve(code); }
    // In Electron's native bindings, not its typings: the webPreferences the window was made with.
    getLastWebPreferences() {
      if (this.destroyed) throw new Error('Object has been destroyed');
      return { ...this.prefs };
    }
    isDestroyed() { return !!this.destroyed; }
  }
  class BaseWindow extends EventEmitter {
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
  }
  // Minimized windows behave as on Windows: minimize() puts even a hidden window on the taskbar, a minimized window is
  // not called visible, and hide() takes it off the taskbar but leaves it minimized.
  Object.assign(BaseWindow.prototype, {
    show() { this.visible = true; log('show'); },
    showInactive() { this.visible = true; log('showInactive'); },
    focus() { log('focus'); },
    moveTop() { log('moveTop'); },
    restore() { this.visible = true; this.minimized = false; log('restore'); },
    maximize() { this.visible = true; log('maximize'); },
    minimize() { this.visible = true; this.minimized = true; log('minimize'); },
    setFullScreen(on) { if (on) this.visible = true; log('setFullScreen'); },
    setKiosk(on) { if (on) this.visible = true; log('setKiosk'); },
    flashFrame() { log('flashFrame'); },
    hide() { this.visible = false; },
    isVisible() { return !!this.visible && !this.minimized && !this.destroyed; },
    isMinimized() { return !!this.minimized && !this.destroyed; },
    isDestroyed() { return !!this.destroyed; },
    getTitle() { return this.title; },
    close() { this.destroyed = true; this.emit('closed'); },
    destroy() { this.destroyed = true; },
  });
  class BrowserWindow extends BaseWindow {
    constructor(opts = {}) {
      super();
      this.id = windows.length + 1;
      this.visible = opts.show !== false;
      this.title = opts.title || '';
      this.webContents = new WebContents(opts.webPreferences);
      windows.push(this);
      app.emit('browser-window-created', {}, this);
      app.emit('web-contents-created', {}, this.webContents);
    }
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
  }
  class Menu {
    popup() { log('Menu.popup'); }
    static buildFromTemplate() { return new Menu(); }
  }
  // A plain function, so its prototype can be swapped the way Electron's own Tray allows.
  function Tray(icon) {
    if (!new.target) throw new TypeError('Tray must be called with new.');
    log('new Tray');
    this.icon = icon;
  }
  Tray.prototype.popUpContextMenu = function popUpContextMenu() { log('popUpContextMenu'); };
  Tray.prototype.displayBalloon = function displayBalloon() { log('displayBalloon'); };
  Tray.prototype.setToolTip = function setToolTip() { log('Tray.setToolTip'); };
  Tray.prototype.destroy = function destroy() { log('Tray.destroy'); };
  const dialog = {
    showMessageBox: async () => { log('dialog.showMessageBox'); return { response: 0, checkboxChecked: false }; },
    showMessageBoxSync: () => { log('dialog.showMessageBoxSync'); return 0; },
    showOpenDialog: async () => { log('dialog.showOpenDialog'); return { canceled: false, filePaths: ['chosen'] }; },
    showOpenDialogSync: () => { log('dialog.showOpenDialogSync'); return ['chosen']; },
    showSaveDialog: async () => { log('dialog.showSaveDialog'); return { canceled: false, filePath: 'chosen' }; },
    showSaveDialogSync: () => { log('dialog.showSaveDialogSync'); return 'chosen'; },
    showErrorBox: () => { log('dialog.showErrorBox'); },
  };
  class Notification {
    constructor(opts) { this.opts = opts; }
    show() { log('Notification.show'); }
    static isSupported() { return true; }
  }
  const shell = {
    openPath: async () => { log('shell.openPath'); return ''; },
    openExternal: async () => { log('shell.openExternal'); },
    beep: () => { log('shell.beep'); },
    showItemInFolder: () => { log('shell.showItemInFolder'); },
  };
  const webContents = { getAllWebContents: () => windows.map(w => w.webContents) };
  const exported = { app, BaseWindow, BrowserWindow, Menu, Tray, dialog, Notification, shell, webContents };
  if (!fixedExports) return { ...exported, calls, windows };
  const fixed = {};
  for (const [key, value] of Object.entries(exported)) Object.defineProperty(fixed, key, { get: () => value, enumerable: true, configurable: false });
  Object.defineProperty(fixed, 'calls', { value: calls });
  Object.defineProperty(fixed, 'windows', { value: windows });
  return fixed;
}

module.exports = { create };
