'use strict';
// Electron's main process for test/phone-offline.test.js. Nothing is shown: one offscreen window that never shows,
// muted, with every request outside the phone listener on 127.0.0.1 cancelled. It runs the real phone listener on port
// 0 with made-up orbs and a stand-in main orb, pairs through the page as a phone would, answers a question and sends a
// message through the page, then takes the listener away and checks the installed shell: Offline with when Covort was
// last seen, navigation from the cache, a 4 second limit on a fetch that never answers, 502 and 503 shown as Offline,
// and nothing from /api in any cache. Prints one line: RESULT <json>. Whatever goes wrong (a throw anywhere in this
// process, a window that tries to show) ends the run at once with RESULT {error}, never with Electron's error dialog.
// AIDINAL_PHONE_TEST_FAULT=throw makes this process throw once it is ready, so the test can see that it does.
const fs = require('fs');
const net = require('net');
const path = require('path');
const http = require('http');
const { app, BrowserWindow, session } = require('electron');
const phoneAuth = require('../../../lib/phone-auth');
const { createPhoneServer, readPhone, writePhone } = require('../../../lib/phone-server');
const { standInHub, addOrb, phoneCtx, sats } = require('./stand-ins');

const MINUTE = 60 * 1000;
const STEP_MS = 15000;
const profile = process.env.AIDINAL_PHONE_TEST_PROFILE;
if (!profile || !path.isAbsolute(profile)) { fs.writeSync(2, 'The offline check needs AIDINAL_PHONE_TEST_PROFILE.\n'); process.exit(2); }
app.setPath('userData', profile);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.on('window-all-closed', () => {});

const cleanups = [];
const t = { after: fn => cleanups.push(fn) };
let finished = false;

// The one way out: the RESULT line, the temp folders removed, and the exit code.
async function finish(code, result) {
  if (finished) return;
  finished = true;
  fs.writeSync(1, `RESULT ${JSON.stringify(result)}\n`);
  for (const fn of cleanups) { try { await fn(); } catch { /* temp folders the test removes too */ } }
  app.exit(code);
}
const failed = what => e => finish(1, { error: [what, e ? String(e.stack || e) : ''].filter(Boolean).join(' ') });
// With a handler of its own, Electron shows no 'A JavaScript error occurred in the main process' dialog.
process.on('uncaughtException', failed('Something threw in the offline check.'));
process.on('unhandledRejection', failed('A promise failed in the offline check.'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const js = (win, code) => win.webContents.executeJavaScript(String(code), true);

async function until(win, code, what, ms = STEP_MS) {
  const end = Date.now() + ms;
  for (;;) {
    if (await js(win, code).catch(() => false)) return Date.now();
    if (Date.now() > end) throw new Error(`The page never got to: ${what}`);
    await wait(40);
  }
}

// Nothing leaves this computer, no window shows, no permission is granted; every request the network sees is noted,
// and for the state, the space it asked for.
function lockDown(base, seen, asked) {
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    const ok = details.url === base || details.url.startsWith(base + '/');
    if (ok) {
      const url = new URL(details.url);
      seen.push(url.pathname);
      if (url.pathname === '/api/phone/state') asked.push(url.search);
    }
    cb({ cancel: !ok });
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(false));
  app.on('web-contents-created', (e, wc) => wc.setWindowOpenHandler(() => ({ action: 'deny' })));
  app.on('browser-window-created', (e, win) => win.on('show', () => { win.destroy(); failed('A window tried to show itself.')(); }));
}

function madeUpCtx() {
  const ctx = phoneCtx(t);
  addOrb(ctx, { model: 'fable', orbId: 'sampc1_estimates', status: { name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo',
    state: 'working', step: { n: 3, of: 7 }, doing: 'Reading the room sizes', sats: sats(2, 0, 1, 0), at: 2000 } });
  addOrb(ctx, { model: 'coder', orbId: 'sampc1_price_book', status: { name: 'Price book: import', model: { id: 'coder', name: 'Qwen Coder' }, workspace: 'restomo',
    state: 'question', waiting: 'question', question: 'Which price column is the list price?', at: 2100 } });
  const asked = ctx.needs.add({ kind: 'question', orb: 'sampc1_price_book', orbName: 'Price book: import', text: 'Price book: import has a question for you.',
    detail: 'Which price column is the list price?' });
  ctx.hub = standInHub(ctx.bus);
  return { ctx, asked: asked.line.id };
}

// A port that takes connections and never answers, or answers every request with one status.
function standIn(port, status) {
  const server = status ? http.createServer((req, res) => { res.writeHead(status, { 'content-type': 'text/plain' }); res.end('Not here.'); }) : net.createServer(() => {});
  const sockets = new Set();
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(() => new Promise(done => { sockets.forEach(s => s.destroy()); server.close(() => done()); })));
  });
}

const modeIs = mode => `document.getElementById('app').dataset.mode === ${JSON.stringify(mode)}`;
const netText = "document.querySelector('[data-part=\"net\"]').textContent";
const SEED = `new Promise(resolve => { const o = indexedDB.open('aidinal-phone', 1); o.onupgradeneeded = () => o.result.createObjectStore('seen');
  o.onsuccess = () => { const tx = o.result.transaction('seen', 'readwrite'); tx.objectStore('seen').put(Date.now() - 4 * 60 * 1000, 'lastOkAt'); tx.oncomplete = () => { o.result.close(); resolve(true); }; }; })`;
const SEEN = `new Promise(resolve => { const o = indexedDB.open('aidinal-phone', 1); o.onupgradeneeded = () => o.result.createObjectStore('seen');
  o.onsuccess = () => { const r = o.result.transaction('seen').objectStore('seen').get('lastOkAt'); r.onsuccess = () => { o.result.close(); resolve(r.result || 0); }; }; })`;
const CACHED = `caches.keys().then(names => Promise.all(names.map(n => caches.open(n).then(c => c.keys()).then(keys => ({ name: n, paths: keys.map(k => new URL(k.url).pathname) })))))`;

async function pairAndUse(win, made, ctx, asked) {
  await until(win, modeIs('pair'), 'the pairing form');
  await js(win, `(() => { const i = document.querySelector('#pair-code'); i.value = ${JSON.stringify(`${made.code.slice(0, 3)} ${made.code.slice(3)}`)}; i.form.requestSubmit(); })()`);
  await until(win, modeIs('online'), 'online after pairing');
  await until(win, "document.querySelectorAll('canvas[data-drop]').length === 2", 'two water drops');
  await js(win, `document.querySelector('[data-act="open"][data-button="answer"]').click()`);
  await until(win, "document.querySelector('form.reply input') !== null", 'the answer box');
  await js(win, `(() => { const i = document.querySelector('form.reply input'); i.value = 'The second column.'; i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit(); })()`);
  await until(win, `!document.querySelector('[data-id="${asked}"]')`, 'the answered line leaving the list');
  await js(win, `(() => { const i = document.querySelector('#say-text'); i.value = 'Is the import done?'; i.form.requestSubmit(); })()`);
  // The line shows at once, marked while it goes (PT decision 4); the mark goes once the computer took it.
  await until(win, "document.querySelector('.chat') && document.querySelector('.chat').textContent.includes('Is the import done?') && !document.querySelector('#say-text').disabled"
    + " && !document.querySelector('.chat .fd-pending.is-sending')", 'the message in the main orb\'s Plain, taken, and the box ready for the next one');
  const sayBox = await js(win, "document.querySelector('#say-text').value");
  return { answered: !ctx.needs.list().some(l => l.id === asked), said: ctx.hub.calls.map(c => c[0]), sayBox };
}

// Until the person picks a space, the page asks for none, so it shows the main orb's; a space picked is then asked for.
const pickSpace = id => `(() => { const s = document.querySelector('select[data-act="space"]'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
async function spaceSwitch(win, asked) {
  const before = [...asked];
  await js(win, pickSpace('personal'));
  await until(win, "document.querySelector('select[data-act=\"space\"]').value === 'personal' && document.querySelectorAll('canvas[data-drop]').length === 0", 'the Personal space');
  const picked = asked.slice(before.length);
  await js(win, pickSpace('restomo'));
  await until(win, "document.querySelectorAll('canvas[data-drop]').length === 2", 'the Restomo space again');
  return { spaceBefore: before, spacePicked: picked };
}

async function offlineChecks(win, base, port, seen, server) {
  const out = {};
  await until(win, 'navigator.serviceWorker.controller !== null', 'the worker controlling the page');
  out.seenAfterLoad = await js(win, SEEN);
  seen.length = 0;
  await win.loadURL(base + '/phone');
  await until(win, modeIs('online'), 'online again after a reload');
  out.networkOnReload = [...seen];
  await server.close();
  await js(win, SEED);
  const t0 = Date.now();
  win.webContents.reload();
  out.coldMs = (await until(win, `${modeIs('offline')} && ${netText}.includes('Last seen 4 minutes ago')`, 'Offline with last seen')) - t0;
  out.coldText = await js(win, netText);
  out.coldOrbs = await js(win, "document.querySelectorAll('canvas[data-drop]').length");
  const stall = await standIn(port, 0);
  const t1 = Date.now();
  win.webContents.reload();
  await until(win, modeIs('loading'), 'loading while the fetch waits', 5000);
  out.stallMs = (await until(win, modeIs('offline'), 'Offline after the fetch limit', 12000)) - t1;
  await stall();
  for (const status of [502, 503]) {
    const stop = await standIn(port, status);
    win.webContents.reload();
    out[`offlineOn${status}`] = await until(win, modeIs('offline'), `Offline on ${status}`).then(() => true);
    await stop();
  }
  out.caches = await js(win, CACHED);
  return out;
}

async function run() {
  const { ctx, asked: line } = madeUpCtx();
  const file = path.join(ctx.dataDir, 'phone.json');
  const server = createPhoneServer({ ctx, file, dnsName: () => '', httpsPort: 8443 });
  const { port } = await server.listen({ port: 0 });
  const base = `http://127.0.0.1:${port}`;
  const seen = [], asked = [];
  lockDown(base, seen, asked);
  const made = phoneAuth.newCode(Date.now());
  writePhone(file, { ...readPhone(file), code: made.state });
  const win = new BrowserWindow({ width: 390, height: 844, show: false, frame: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const logs = [];
  win.webContents.on('console-message', e => logs.push({ level: e.level, message: String(e.message) }));
  await win.loadURL(base + '/phone');
  const used = await pairAndUse(win, made, ctx, line);
  const spaces = await spaceSwitch(win, asked);
  const devices = readPhone(file).devices.map(d => d.name);
  const checks = await offlineChecks(win, base, port, seen, server);
  win.destroy();
  return { ...used, ...spaces, devices, ...checks, logs };
}

// The made-up fault: a throw from a timer, outside any promise, as a stray throw in an event listener would be.
function madeUpFault() {
  setTimeout(() => { throw new Error('A made-up fault in the offline check.'); }, 0);
  return new Promise(() => {});
}

app.whenReady().then(() => (process.env.AIDINAL_PHONE_TEST_FAULT === 'throw' ? madeUpFault() : run()))
  .then(result => finish(0, result), e => finish(1, { error: String((e && e.stack) || e) }));
