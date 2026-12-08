'use strict';
// Renders Aidinal's pages in hidden offscreen Electron windows and writes pictures and numbers, for checks and for
// people to look at. Nothing is shown on screen: every window is offscreen and never shown, input is in-page events
// only, sound is muted, no browser opens and nothing outside 127.0.0.1 is fetched. No real user state is read: pages
// get a made-up /api/state, and Electron's own profile lives in a temp folder that is removed after the run.
//
//   npx electron tools/render/harness.js <screen> --out <folder> [--scale 1.8] [--fps 60] [--timeout 240]
//
// <screen> is tools/render/screens/<screen>.js. It exports async function (kit) and may return a summary object.
// What a screen gets (kit):
//   kit.root, kit.out, kit.scale, kit.fps, kit.args (the rest of the command line), kit.token
//   kit.state(extra)            a made-up /api/state: the models from models.json, no agents, no notes, Ollama off
//   kit.route('GET /api/x', fn)  answer a path; fn(url, req) returns an object (sent as JSON), a string (HTML when it
//                                starts with <, else text) or { status, type, body }; { sse: true } holds an event stream
//   kit.shell(config)           script for a stand-in window.aidinal: records calls in window.__render.calls, keeps
//                                listeners, and window.__render.emit(name, payload) fires them ('state', 'word', ...);
//                                config.glass is what mode('open') answers (518 for the 540 orb)
//   kit.open({ path, width, height, transparent, background, inject, texture })  a hidden offscreen window. inject is
//                                a list of scripts that run in the page before its own scripts (and in its iframes that
//                                carry the same __render key). texture: true hands frames over as GPU textures instead
//                                of copying each one into memory, for timing. Answers a page:
//     page.js(code)  page.until(code, ms)  page.wait(ms)  page.shot(name)  page.paints  page.logs  page.key  page.close()
//     page.viewport  [innerWidth, innerHeight, devicePixelRatio] as the page saw them once loaded
//     page.frames    how frames arrived: 'texture' or 'bitmap'
//     page.painted   for texture frames, when the compositor painted each one (ms) and its frame number, as
//                    [{ at, count }]; page.paints holds when each frame reached the harness
//   kit.write(name, data)       writes JSON (objects) or text into out
//   kit.fail(sentence)          marks the run failed; the harness exits 1 after the screen finishes
//   kit.blocked()               what the kit refused so far (see below), as sentences, and clears them; whatever is
//                                left at the end fails the run, so only a screen that tries these on purpose takes them
// Pages are served as server.js serves them: / is app.html, /<name> is <name>.html, /x/xterm.js, /x/xterm.css and
// /x/fit.js come from node_modules, /x/<name>.js from lib/<name>.js when its first line is // page-safe, /web/<file>
// from web/, and images and styles from the repo root. __TOKEN__ in a page becomes the harness's token.
//
// Native windows: alert, confirm and prompt answer at once and show nothing (disableDialogs). Every page served gets
// a first script that refuses print, the file and colour pickers and the file system pickers; a download is cancelled;
// a window's show, focus, maximize and the like are refused. Each refusal is reported and fails the run.
//
// The scale: pages draw at devicePixelRatio --scale (1.8 by default) through offscreen.deviceScaleFactor, which is what
// sets it for offscreen windows. The hidden native window behind each one is held at scale 1 with
// --force-device-scale-factor=1: forced to 1.8 instead, Windows shrinks any window bigger than its work area, and a
// 1920 by 1080 screen then holds no more than about 1067 by 575 CSS px, so the picker and the open orb were cut short.
// kit.open checks the page got the size and scale it asked for, and fails the run if not.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

// Written straight to the file descriptors, so the lines survive app.exit.
const say = (fd, text) => { try { fs.writeSync(fd, text + '\n'); } catch { /* nowhere left to say it */ } };
let profileDir = '';
const stop = (sentence, err) => {
  say(2, 'The render harness stopped: ' + sentence + (err && err.stack ? '\n' + err.stack : ''));
  if (profileDir) removeLater(profileDir);
  process.exit(1);
};

const { app, BrowserWindow, session } = require('electron');

const ROOT = path.join(__dirname, '..', '..');
const SCREENS = path.join(__dirname, 'screens');
const DEFAULTS = Object.freeze({ scale: 1.8, fps: 60, timeout: 240 });
const HARD_STOP_S = 30;
const TYPES = Object.freeze({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' });
const VENDOR = Object.freeze({ '/x/xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js', '/x/xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
  '/x/fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js' });
const ROOT_ASSETS = new Set(['.svg', '.png', '.ico', '.css']);
const KEY = /^[a-z0-9]{6,32}$/;
// What a page or a screen tried that would have put a native window on screen. Each report starts with these words.
const BLOCKED = 'The render harness blocked ';
const GUARD_PATH = '/__render/guard.js';
const GUARD_TAG = '<script src="' + GUARD_PATH + '"></script>';
const WINDOW_CALLS = Object.freeze(['show', 'showInactive', 'focus', 'maximize', 'minimize', 'restore', 'setFullScreen', 'setKiosk']);

function parseArgs(argv) {
  const opts = { ...DEFAULTS, screen: '', out: '', args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === '--out') opts.out = next();
    else if (a === '--scale') opts.scale = Number(next());
    else if (a === '--fps') opts.fps = Number(next());
    else if (a === '--timeout') opts.timeout = Number(next());
    else if (!opts.screen && /^[a-z][a-z0-9-]*$/.test(a)) opts.screen = a;
    else opts.args.push(a);
  }
  if (!opts.screen) throw new Error('Name a screen, for example: npx electron tools/render/harness.js orb --out <folder>.');
  if (!fs.existsSync(path.join(SCREENS, opts.screen + '.js'))) throw new Error('There is no screen called ' + opts.screen + ' in tools/render/screens.');
  if (!opts.out) throw new Error('Say where the pictures go with --out <folder>.');
  if (!(opts.scale >= 1 && opts.scale <= 4) || !(opts.fps >= 1 && opts.fps <= 240) || !(opts.timeout > 0)) throw new Error('The scale, frame rate or timeout is out of range.');
  return { ...opts, out: path.resolve(opts.out) };
}

// A file inside the repo, or null. Nothing outside the repo and no hidden files are ever served.
function inRoot(rel) {
  if (typeof rel !== 'string' || !rel || /[\0\\]/.test(rel) || rel.split('/').some(p => p === '..' || p.startsWith('.'))) return null;
  const file = path.resolve(ROOT, rel);
  return file.startsWith(ROOT + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}
const pageSafe = file => fs.readFileSync(file, 'utf8').split(/\r?\n/, 1)[0].trim() === '// page-safe';
function fileFor(pathname) {
  if (VENDOR[pathname]) return inRoot(VENDOR[pathname]);
  const lib = pathname.match(/^\/x\/([a-z0-9-]+)\.js$/);
  if (lib) { const f = inRoot('lib/' + lib[1] + '.js'); return f && pageSafe(f) ? f : null; }
  if (pathname.startsWith('/web/')) return inRoot(pathname.slice(1));
  const asset = pathname.match(/^\/([\w-]+\.[a-z]+)$/);
  return asset && ROOT_ASSETS.has(path.extname(asset[1])) ? inRoot(asset[1]) : null;
}
function pageFor(pathname) {
  if (pathname === '/') return inRoot('app.html');
  const m = pathname.match(/^\/([a-z][a-z0-9-]*)$/);
  return m ? inRoot(m[1] + '.html') : null;
}

function send(res, status, type, body) {
  res.writeHead(status, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
function answer(res, out) {
  if (out && out.sse) { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write('retry: 60000\n\n'); return; }
  if (typeof out === 'string') return out.trimStart().startsWith('<') ? send(res, 200, 'text/html', withInjections(out, [])) : send(res, 200, 'text/plain', out);
  if (out && out.body !== undefined) {
    const type = out.type || 'application/json', body = typeof out.body === 'string' ? out.body : JSON.stringify(out.body);
    return send(res, out.status || 200, type, /^text\/html\b/.test(type) ? withInjections(body, []) : body);
  }
  return send(res, 200, 'application/json', JSON.stringify(out === undefined ? {} : out));
}
// The page guard goes first, then the screen's scripts, at the top of <head> (after the doctype when there is no head).
function withInjections(html, scripts) {
  const tags = GUARD_TAG + scripts.map(code => '<script>' + code + '</script>').join('');
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, m => m + tags);
  const doctype = html.match(/^\s*<!doctype[^>]*>/i);
  return doctype ? doctype[0] + tags + html.slice(doctype[0].length) : tags + html;
}

// Runs first in every page the harness serves. Print and the pickers open native windows that no offscreen setting
// holds back, so each is refused here and reported on the console, which the harness turns into a failure. A click the
// page sends a picker itself is stopped before it is sent; one it does not send (a label passing it on, a key) is
// cancelled on its way down, before the dialog would open.
function pageGuard(blocked) {
  if (window.__renderGuard) return;
  Object.defineProperty(window, '__renderGuard', { value: true });
  const say = what => { console.error(blocked + what); };
  const mark = fn => Object.defineProperty(fn, '__renderGuard', { value: true });
  const kind = el => (el instanceof HTMLLabelElement ? kind(el.control) : el instanceof HTMLInputElement && (el.type === 'file' || el.type === 'color') ? el.type : '');
  const clicked = el => 'a click on a ' + kind(el) + ' input, which opens a native dialog.';
  window.print = mark(() => say('window.print, which opens the print dialog.'));
  for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) {
    window[name] = mark(() => { say(name + ', which opens a file dialog.'); return Promise.reject(new DOMException('The render harness opens no file dialogs.', 'AbortError')); });
  }
  const click = HTMLElement.prototype.click, showPicker = HTMLInputElement.prototype.showPicker, dispatch = EventTarget.prototype.dispatchEvent;
  HTMLElement.prototype.click = mark(function () { return kind(this) ? say(clicked(this)) : click.call(this); });
  if (showPicker) HTMLInputElement.prototype.showPicker = mark(function () { return kind(this) ? say('showPicker on a ' + kind(this) + ' input, which opens a native dialog.') : showPicker.call(this); });
  EventTarget.prototype.dispatchEvent = mark(function (event) {
    if (event && event.type === 'click' && kind(this)) { say(clicked(this)); return false; }
    return dispatch.call(this, event);
  });
  window.addEventListener('click', e => { if (kind(e.target)) { e.preventDefault(); say(clicked(e.target)); } }, true);
}
const GUARD_SCRIPT = '(' + pageGuard.toString() + ')(' + JSON.stringify(BLOCKED) + ');';

function makeServer({ token, routes, injections }) {
  let port = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.headers.host !== '127.0.0.1:' + port) return send(res, 403, 'text/plain', 'Only this computer.');
    if (req.method === 'GET' && url.pathname === GUARD_PATH) return send(res, 200, 'text/javascript', GUARD_SCRIPT);   // no route can take its place
    const route = routes.get(req.method + ' ' + url.pathname);
    if (route) return answer(res, route(url, req));
    if (req.method !== 'GET') return send(res, 405, 'application/json', '{}');
    const page = pageFor(url.pathname), key = url.searchParams.get('__render');
    if (page) return send(res, 200, 'text/html', withInjections(fs.readFileSync(page, 'utf8').split('__TOKEN__').join(token), injections.get(KEY.test(key || '') ? key : '') || []));
    const file = fileFor(url.pathname);
    if (file) return send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', fs.readFileSync(file));
    return send(res, 404, 'application/json', JSON.stringify({ error: 'The render harness has nothing at ' + url.pathname + '.' }));
  });
  return {
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(port); }); }),
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); })
  };
}

// The models as server.js shows them, and nothing else from models.json.
function madeUpState(extra) {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
  const models = cfg.models.map(m => ({ id: m.id, name: m.name, full: m.full, kind: m.kind, color: m.color, note: m.note, size: m.size || 0, tag: m.model }));
  return { models, agents: [], notes: [], ollama: { up: false, live: {}, disk: {} }, voice: {}, pulls: {}, memory: {}, ...(extra || {}) };
}

// A stand-in for preload.js's window.aidinal, as page script. Calls are recorded; listeners are kept for emit.
function stubShell(config) {
  const listeners = {}, calls = [], glass = config.glass || 518;
  const keep = name => cb => { (listeners[name] = listeners[name] || []).push(cb); };
  const record = name => (...args) => { calls.push([name, ...args]); };
  window.__render = { calls, listeners, emit(name, payload) { (listeners[name] || []).forEach(cb => cb(payload)); } };
  window.aidinal = {
    pick: record('pick'), move: record('move'), settle: record('settle'), close: record('close'), through: record('through'), menu: record('menu'),
    termStart: record('termStart'), termWrite: record('termWrite'), termResize: record('termResize'), title: record('title'),
    minimize: record('minimize'), picker: record('picker'), copy: record('copy'), seen: record('seen'),
    mode: m => { calls.push(['mode', m]); return Promise.resolve(m === 'open' ? glass : 116); },
    pin: v => Promise.resolve(v === undefined ? false : !!v), route: () => Promise.resolve(''), clip: () => Promise.resolve({}), mock: () => Promise.resolve(false),
    onTermData: keep('termData'), onTermExit: keep('termExit'), onPin: keep('pin'), onOpen: keep('open'), onState: keep('state'),
    on: (name, cb) => keep(name)(cb), call: (name, ...args) => { calls.push(['call', name, ...args]); return Promise.resolve(undefined); }
  };
}

const wait = ms => new Promise(r => setTimeout(r, ms));
function consoleLine(e) {
  const level = e && typeof e.level === 'string' ? e.level : 'info';
  return { level, message: String(e && e.message !== undefined ? e.message : '') };
}

function makePage({ win, out, key, block }) {
  const wc = win.webContents, paints = [], painted = [], logs = [];
  let frames = '';
  wc.on('paint', e => {
    paints.push(performance.now());
    if (!(e && e.texture)) { frames = frames || 'bitmap'; return; }
    const info = e.texture.textureInfo || {}, meta = info.metadata || {};
    frames = 'texture';
    painted.push({ at: info.timestamp / 1000, count: meta.frameCount });
    e.texture.release();   // textures are few: hand each back at once
  });
  wc.on('console-message', e => { const line = consoleLine(e); logs.push(line); if (line.message.startsWith(BLOCKED)) block(line.message); });   // any frame's
  wc.on('render-process-gone', (e, d) => { logs.push({ level: 'error', message: 'The page stopped: ' + (d && d.reason) }); });
  const page = {
    win, key, paints, painted, logs, viewport: null,
    get frames() { return frames; },
    js: code => wc.executeJavaScript(String(code), true),
    wait,
    async until(code, ms = 15000) {
      const end = Date.now() + ms;
      for (;;) {
        if (await page.js(code)) return true;
        if (Date.now() > end) throw new Error('The page never got to: ' + code);
        await wait(50);
      }
    },
    async shot(name) {
      const image = await wc.capturePage(undefined, { stayHidden: true }), file = path.join(out, name);
      fs.writeFileSync(file, image.toPNG());
      return { file, ...image.getSize() };
    },
    close: () => { if (!win.isDestroyed()) win.destroy(); }
  };
  return page;
}

function makeKit({ opts, base, token, routes, injections, windows, failures, blocked }) {
  let opened = 0;
  return {
    root: ROOT, out: opts.out, scale: opts.scale, fps: opts.fps, args: opts.args, token, base,
    state: madeUpState,
    route(name, fn) { if (!/^(GET|POST) \/\S*$/.test(name) || typeof fn !== 'function') throw new Error('A route is "GET /path" and a function.'); routes.set(name, fn); },
    shell: config => '(' + stubShell.toString() + ')(' + JSON.stringify(config || {}) + ');',
    write(name, data) { fs.writeFileSync(path.join(opts.out, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'); },
    fail(sentence) { failures.push(String(sentence)); },
    blocked: () => blocked.splice(0),
    async open({ path: at = '/', width = 800, height = 600, transparent = false, background = '#090c0d', inject = [], texture = false } = {}) {
      const key = 'w' + (++opened) + crypto.randomBytes(4).toString('hex');
      injections.set(key, inject);
      const win = new BrowserWindow({ width, height, useContentSize: true, show: false, frame: false, transparent, backgroundColor: transparent ? '#00000000' : background,
        webPreferences: { offscreen: { deviceScaleFactor: opts.scale, useSharedTexture: !!texture }, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
          sandbox: true, disableDialogs: true } });
      windows.push(win);
      const page = makePage({ win, out: opts.out, key, block: sentence => blocked.push(sentence) });
      win.webContents.setFrameRate(opts.fps);
      await win.loadURL(base + at + (at.includes('?') ? '&' : '?') + '__render=' + key);
      page.viewport = await page.js('[innerWidth, innerHeight, devicePixelRatio]');
      const [vw, vh, dpr] = page.viewport;
      if (vw !== width || vh !== height || Math.abs(dpr - opts.scale) > 1e-6) failures.push('The window for ' + at + ' came out ' + vw + ' by ' + vh + ' at scale ' + dpr + ', not ' + width + ' by ' + height + ' at ' + opts.scale + '.');
      return page;
    }
  };
}

// A window's own calls that would put it on screen are refused and reported. Electron announces each new window from
// inside its constructor, so these are in place before kit.open or a screen holds the window. One that shows anyway
// is destroyed and the run stops.
function guardWindow(win, block) {
  for (const name of WINDOW_CALLS) {
    const refuse = () => { block(BLOCKED + 'BrowserWindow.' + name + ', which puts a window on screen.'); };
    win[name] = Object.defineProperty(refuse, '__renderGuard', { value: true });
  }
  win.on('show', () => { win.destroy(); stop('a window tried to show itself on screen.'); });
}

// Hold the line: nothing leaves this computer, no window opens, shows or navigates away, no permission is granted and
// no download starts (each would open a Save As dialog).
function lockDown(base, block) {
  const allowed = url => url === base || url.startsWith(base + '/') || url.startsWith('data:') || url.startsWith('blob:');
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !allowed(details.url) }));
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.on('will-download', (e, item) => {
    const url = item.getURL();
    e.preventDefault();
    block(BLOCKED + 'a download of ' + url + ', which opens a Save As dialog.');
  });
  app.on('web-contents-created', (e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (ev, url) => { if (!allowed(url)) ev.preventDefault(); });
  });
  app.on('browser-window-created', (e, win) => guardWindow(win, block));
}

// Electron holds its profile until it exits, so a small hidden helper removes it once this process is gone.
function removeLater(dir) {
  const script = 'const fs=require("fs");const [d,pid]=process.argv.slice(1);const gone=()=>{try{process.kill(+pid,0);return false}catch{return true}};' +
    'const t=setInterval(()=>{if(!gone())return;try{fs.rmSync(d,{recursive:true,force:true});clearInterval(t);process.exit(0)}catch{}},250);setTimeout(()=>process.exit(0),60000);';
  spawn(process.execPath, ['-e', script, dir, String(process.pid)], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).unref();
}

async function runScreen(opts, failures, blocked) {
  const token = crypto.randomBytes(18).toString('hex'), routes = new Map(), injections = new Map(), windows = [];
  const server = makeServer({ token, routes, injections }), port = await server.listen(), base = 'http://127.0.0.1:' + port;
  lockDown(base, sentence => blocked.push(sentence));
  const kit = makeKit({ opts, base, token, routes, injections, windows, failures, blocked });
  kit.route('GET /api/state', () => madeUpState());
  kit.route('GET /api/usage', () => ({}));
  kit.route('GET /api/events', () => ({ sse: true }));
  const screen = require(path.join(SCREENS, opts.screen + '.js'));
  if (typeof screen !== 'function') throw new Error('tools/render/screens/' + opts.screen + '.js must export an async function (kit).');
  let timer = null;
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('The screen took longer than ' + opts.timeout + ' seconds.')), opts.timeout * 1000); });
  try { return await Promise.race([screen(kit), late]); }
  finally { clearTimeout(timer); windows.forEach(w => { if (!w.isDestroyed()) w.destroy(); }); await server.close(); }
}

// What follows this file's own path on the command line (Electron may put its own switches before it).
function ownArgs(argv) {
  const at = argv.findIndex(a => /(^|[\\/])harness\.js$/.test(a));
  return argv.slice(at < 0 ? 1 : at + 1);
}

function main() {
  process.on('uncaughtException', e => stop('something threw.', e));
  process.on('unhandledRejection', e => stop('a promise failed.', e));
  let opts;
  try { opts = parseArgs(ownArgs(process.argv)); } catch (e) { stop(e.message); }
  profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-render-'));
  app.setPath('userData', profileDir);
  app.setPath('crashDumps', path.join(profileDir, 'crashes'));
  app.commandLine.appendSwitch('force-device-scale-factor', '1');   // the native windows; pages draw at opts.scale (see the top)
  app.commandLine.appendSwitch('mute-audio');
  app.on('window-all-closed', () => {});
  // A last line of defence: whatever hangs, the run ends a little after its own time limit.
  setTimeout(() => stop('the run went past ' + (opts.timeout + HARD_STOP_S) + ' seconds.'), (opts.timeout + HARD_STOP_S) * 1000);
  fs.mkdirSync(opts.out, { recursive: true });
  const failures = [], blocked = [];
  app.whenReady().then(() => runScreen(opts, failures, blocked)).then(summary => {
    const all = [...failures, ...blocked];   // a refusal no screen took is a failure
    say(1, JSON.stringify({ screen: opts.screen, out: opts.out, ok: all.length === 0, failures: all, summary: summary || null }, null, 2));
    removeLater(profileDir);
    app.exit(all.length ? 1 : 0);
  }, e => stop(e.message, e));
}

// Electron's default app loads this file through the ES module loader, where require.main is not this module, so
// the run starts whenever this is Electron's main process. Under plain Node (tests) it only exports its helpers.
if (process.type === 'browser') main();
module.exports = { parseArgs, ownArgs, inRoot, fileFor, pageFor, madeUpState, withInjections, consoleLine };
