'use strict';
// Covort's own typing line end to end (PZ-INT steps 4 and 5), rendered hidden (tools/render/harness.js) at a phone's
// 390 by 844 on the real phone page: phone.html with every script it loads (the box reader and the field among them)
// and its own viewport tag, with a coarse-pointer stand-in (matchMedia('(pointer: coarse)') answers true, as on an
// iPhone; nothing else changes). Claude Code and its terminal stream are pz-field.js's stand-ins (its screen drawn at the
// phone's grid in the 2.x shape, its input line kept as the keys make it); the page's event stream, a service worker
// and a keys log that outlives a reload are this screen's own. No microphone is asked for: a press on it is a
// pointerdown and a mousedown only, and its recording look and its words are set as web/phone-voice.js sets them.
//   pz-int-tapped.png       your orb's sheet on Terminal: a tap on the output put the focus in the field, never in
//                           xterm's box
//   pz-int-enter-held.png   Return pressed: the paste went alone, then a picker wait came up before its Enter, so the
//                           field is veiled, keeps the focus, and no Enter goes until the wait ends
//   pz-int-live-slash.png   /Mo typed: live, lowercased, Claude Code's line mirrors /mo with its menu under it
//   pz-int-slash-tapped.png the menu's /model row tapped: the field and Claude Code's line say "/model "
//   pz-int-picker.png       /model run and its picker up: the field veiled and focused, a digit typed in the wait's first
//                           800 ms dropped and one typed after it sent straight to Claude Code
//   pz-int-esc.png          a hardware Esc in the sheet: sent to Claude Code, unseen by the page, the sheet still open
//   pz-int-repaint.png      the history scrolled up by a finger, the field not focused, the microphone pressed and
//                           recording, and the sheet drawn again: the terminal rests on the same line (the voice module
//                           draws its idle look again once the sheet is drawn, since no real recording runs, so the
//                           screen notes the recording was on as the terminal went back in, and sets the look again)
//   pz-int-closed.png       Return then Close at once: the home, the Enter still sent after the view stopped, and a new
//                           shell's reload waiting for that Enter's answer (it comes once the answer does)
//   pz-int-mic-home.png     the home's main orb with the keyboard up: the microphone pressed and its words put in at the
//                           field's caret, the field, the terminal and the page where they were
//   pz-int-model-menu.png   your orb's sheet on Terminal, short (the keyboard's room left out), the model menu open:
//                           nothing of the terminal (the field, the + and the microphone, the text layer) draws over
//                           the menu or takes its taps, and outside it the scrim covers them
//   pz-int-more-menu.png    the same with the More menu
// and pz-int.json: the keys log of each step and every check's numbers. Every name and number is made up; nothing
// leaves this computer and no real terminal runs.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const PZ = require('./pz-field');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390, HEIGHT = 844;
const SETTLE_MS = 700;
const ENTER_GAP_MS = 600;       // a paste's Enter goes this long after its answer, and after a key wait ends
const WAIT_DROP_MS = 800;       // keys typed this soon after a key wait begins are dropped
const HELD_LOOK_MS = 2500;      // how long the screen watches a new shell wait for the Enter's answer
const MINUTE = 60 * 1000;
const NAME = 'Estimates: room quantities';
const SHEET = '.sheet', HOME = '[data-part="chat"]';

// ---------- in the page, after pz-field's stand-ins and before the page's own scripts ----------

// A coarse pointer and nothing else; a service worker whose controllerchange the screen fires; the page's event stream,
// which says change when told; each terminal stream kept so earlier output can be written into it; and every keys post
// logged in sessionStorage (it outlives a reload), the Enter's answer held while __pzi.holdEnter is on.
function pageStandIns() {
  const real = window.matchMedia.bind(window);
  const said = q => ({ matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.matchMedia = q => (/\(pointer:\s*coarse\)/.test(String(q)) ? said(q) : real(q));
  const sw = new EventTarget();
  sw.controller = {};
  sw.register = () => Promise.resolve({ update: () => Promise.resolve(), active: {} });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
  const terms = new Map(), prev = window.EventSource;
  let events = null;
  class PageEvents extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 0; events = this; setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); }, 10); }
    close() { this.readyState = 2; }
  }
  window.EventSource = function EventSource(url, opts) {
    if (/\/api\/phone\/events/.test(String(url))) return new PageEvents(String(url));
    const s = new prev(url, opts);
    if (s && s.orb) terms.set(s.orb, s);
    return s;
  };
  const LOG = '__pzi-keys', log = () => JSON.parse(sessionStorage.getItem(LOG) || '[]');
  const before = window.fetch;
  let release = null;
  window.fetch = async (url, init) => {
    const m = /\/api\/phone\/orb\/([^/]+)\/keys$/.exec(String(url));
    const res = await before(url, init);
    if (!m || !init || !init.body) return res;
    const d = JSON.parse(init.body).d;
    sessionStorage.setItem(LOG, JSON.stringify([...log(), { orb: decodeURIComponent(m[1]), d, at: Date.now() }]));
    if (d === '\r' && window.__pzi.holdEnter) await new Promise(r => { release = r; });
    return res;
  };
  sessionStorage.setItem('__pzi-boots', String(Number(sessionStorage.getItem('__pzi-boots') || 0) + 1));
  window.__pzi = {
    holdEnter: false, log,
    release: () => { if (release) { const r = release; release = null; sessionStorage.setItem('__pzi-released', String(Date.now())); r(); } return true; },
    change: () => { if (events) events.dispatchEvent(new MessageEvent('change', { data: '{}' })); return Boolean(events); },
    controllerchange: () => { sw.dispatchEvent(new Event('controllerchange')); return true; },
    write: (orb, d) => { const s = terms.get(orb); if (s) s.emit('data', { d }); return Boolean(s); },
  };
}

// ---------- the harness's side ----------

// The orb works until the computer says it stopped (changed): then its sheet's row loses Stop, so the sheet is drawn again.
function state(now, changed) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: NAME, model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: changed ? 'idle' : 'working',
      step: { n: 3, of: 7 }, doing: changed ? '' : 'Reading the room sizes', done: ['Added the rooms'], at: now - MINUTE }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

// Your orb's model menu with every model in the list, Claude's and this computer's, so it is long enough to open over
// the terminal's foot.
function modelMenu() {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return { current: 'fable', items: models.map(m => ({ id: m.id, name: m.name, short: m.name, full: m.full, kind: m.kind, color: m.color.toLowerCase(), on: true, say: '' })) };
}

function routes(kit, computer) {
  PZ.routes(kit);
  kit.route('GET /api/phone/orb/o1/model', modelMenu);
  kit.route('GET /api/phone/state', () => state(Date.now(), computer.changed));
  kit.route('GET /__pzi/change', () => { computer.changed = true; return { ok: true }; });
}

// The page's errors since the last look. A picker refused by the harness is not one, nor Chromium's notice that a
// ResizeObserver's last change waits a frame (see py-int.js).
const seenErrors = new WeakMap();
function pageErrors(kit, page, file) {
  const from = seenErrors.get(page) || 0;
  seenErrors.set(page, page.logs.length);
  const errors = page.logs.slice(from).filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker|^ResizeObserver loop completed with undelivered notifications\.$/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

async function shot(kit, page, file, part = SHEET) {
  await page.wait(SETTLE_MS);
  const m = await page.js(PZ.measure(part));
  await page.shot(file);
  pageErrors(kit, page, file);
  return { file, ...m };
}

// A look that may meet the page while it reloads: a look that cannot run counts as not yet.
async function untilSafe(page, code, ms) {
  const end = Date.now() + ms;
  for (;;) {
    try { if (await page.js(code)) return true; } catch { /* the page is between documents */ }
    if (Date.now() > end) return false;
    await page.wait(100);
  }
}

// The field on the very row xterm draws (pz-field.js lets 1.5 px pass): a quarter pixel off would show an edge of Claude
// Code's caret cell above or below it.
const ROW_FIT_PX = 0.25;
function onRow(kit, file, m) {
  if (!m || !m.prompt) return;
  const off = Math.max(Math.abs(m.rect.top - m.prompt.top), Math.abs(m.rect.bottom - m.prompt.bottom));
  if (off > ROW_FIT_PX) kit.fail(`${file}: the field lies ${off.toFixed(2)} px off the row xterm draws (${JSON.stringify({ rect: m.rect, prompt: m.prompt })}).`);
}

const keyCount = 'window.__render.keys.length';
const lineIs = words => `window.__pz.line('o1') === ${JSON.stringify(words)}`;

async function openSheet(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1");
  await page.js(`document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows && document.querySelector('.sheet .term-field')); })()", 20000);
  // every focus xterm's own text box ever takes is counted: with the field on, there is none
  await page.js("window.__xtermFocus = 0; document.querySelector('.sheet .xterm-helper-textarea').addEventListener('focus', () => { window.__xtermFocus += 1; }); window.__docEsc = 0; document.addEventListener('keydown', e => { if (e.key === 'Escape') window.__docEsc += 1; }); true");
  return page;
}

// A tap on the output: the field takes the focus, xterm's box never does; words typed stay on the phone.
async function tapAndType(kit, page) {
  await page.js(PZ.tapRow(SHEET, 3));
  const tapped = await shot(kit, page, 'pz-int-tapped.png');
  PZ.judgeOver(kit, tapped.file, tapped);
  onRow(kit, tapped.file, tapped);
  const xterm = await page.js('window.__xtermFocus');
  if (!tapped.focused || tapped.xtermFocused || xterm) kit.fail(`pz-int-tapped.png: a tap should focus the field and never xterm's box (${xterm} focus): ${JSON.stringify(tapped)}.`);
  const n = await page.js(keyCount);
  await page.js(PZ.typeIn(SHEET, 'Price the drying from the photos'));
  await page.wait(300);
  const early = await page.js(PZ.keysSince(n));
  if (early.length) kit.fail(`pz-int-tapped.png: words typed went to Claude Code before Return: ${JSON.stringify(early)}.`);
  return { ...tapped, xtermFocus: xterm };
}

// Return: one paste alone; a picker wait raised before its Enter holds the Enter until 600 ms after the wait ends.
async function returnThroughWait(kit, page) {
  const n = await page.js(keyCount);
  await page.js(PZ.keyIn(SHEET, 'Enter'));
  await page.until(`${keyCount} >= ${n + 1}`, 5000);
  const raisedAt = await page.js("(() => { window.__pz.wait('o1', 'picker'); return performance.now(); })()");
  await page.wait(ENTER_GAP_MS + 900);
  const held = await page.js(PZ.keysSince(n));
  const m = await shot(kit, page, 'pz-int-enter-held.png');
  const endedAt = await page.js("(() => { window.__pz.wait('o1', ''); return performance.now(); })()");
  await page.until(`${keyCount} >= ${n + 2}`, 5000);
  const keys = await page.js(PZ.keysSince(n));
  const [paste, enter] = keys;
  const why = [];
  if (!paste || paste.d !== '\x1b[200~Price the drying from the photos\x1b[201~') why.push('the words did not go as one bracketed paste');
  if (paste && raisedAt - paste.at >= ENTER_GAP_MS) why.push(`the wait came ${Math.round(raisedAt - paste.at)} ms after the paste's answer, not within 600 ms`);
  if (held.length !== 1) why.push('an Enter went during the picker wait');
  if (!m.veiled || !m.focused) why.push('the field was not veiled with the focus kept during the wait');
  if (!enter || enter.d !== '\r' || keys.length !== 2) why.push('the Enter did not go alone after the wait');
  if (enter && (enter.at - endedAt < ENTER_GAP_MS || enter.at - paste.at < ENTER_GAP_MS)) why.push(`the Enter went ${Math.round(enter.at - endedAt)} ms after the wait ended, not 600 or more`);
  why.forEach(w => kit.fail(`pz-int-enter-held.png: ${w}: ${JSON.stringify({ keys, raisedAt, endedAt, held })}.`));
  return { ...m, keys, raisedAt, endedAt };
}

// /Mo typed: live and mirrored as /mo; the menu's /model row tapped; Return runs it.
async function liveSlash(kit, page) {
  const n = await page.js(keyCount);
  await page.js(PZ.typeIn(SHEET, '/'));
  await page.js(PZ.typeIn(SHEET, '/Mo'));
  const mirrored = await untilSafe(page, lineIs('/mo'), 5000);
  const slash = await shot(kit, page, 'pz-int-live-slash.png');
  PZ.judgeOver(kit, slash.file, slash);
  const typed = await page.js(PZ.keysSince(n));
  if (!mirrored || slash.value !== '/mo' || typed.some(k => k.d.includes('\r'))) kit.fail(`pz-int-live-slash.png: /Mo is not live as /mo with no Enter: ${JSON.stringify({ value: slash.value, typed })}.`);
  const at = await page.js(PZ.rowIndex(SHEET, '/^\\s*\\/model\\s/'));
  if (at < 0) kit.fail('pz-int-live-slash.png: the slash menu\'s /model row is not on the screen.');
  else await page.js(PZ.tapRow(SHEET, at));
  const picked = await untilSafe(page, lineIs('/model '), 5000);
  const tapped = await shot(kit, page, 'pz-int-slash-tapped.png');
  if (!picked || tapped.value !== '/model ' || !tapped.focused) kit.fail(`pz-int-slash-tapped.png: a tap on /model should set the field and Claude Code's line to "/model " and keep the focus: ${JSON.stringify(tapped)}.`);
  await page.js(PZ.keyIn(SHEET, 'Enter'));
  await page.until(`window.__render.keys.slice(${n}).some(k => k.d === '\\r')`, 5000);
  const keys = await page.js(PZ.keysSince(n));
  if (keys.at(-1).d !== '\r' || keys.slice(0, -1).some(k => k.d.includes('\r'))) kit.fail(`pz-int-slash-tapped.png: the slash keys are not mirrors then one Enter: ${JSON.stringify(keys)}.`);
  return { slash: { ...slash, typed }, tapped, keys };
}

// /model's picker up: the field veils with the focus kept; a digit in the first 800 ms is dropped, one after goes in.
async function pickerDigit(kit, page) {
  await page.js("window.__pz.set('o1', { kind: 'picker', line: '' })");
  const n = await page.js(keyCount);
  await page.js("window.__pz.wait('o1', 'picker'); true");
  await page.js(PZ.keyIn(SHEET, '2'));
  await page.wait(WAIT_DROP_MS + 200);
  await page.js(PZ.keyIn(SHEET, '1'));
  await page.until(`${keyCount} >= ${n + 1}`, 5000);
  const m = await shot(kit, page, 'pz-int-picker.png');
  const keys = await page.js(PZ.keysSince(n));
  if (!m.veiled || !m.focused || m.opacity !== '0') kit.fail(`pz-int-picker.png: during the picker's wait the field is veiled and keeps the focus: ${JSON.stringify(m)}.`);
  if (keys.length !== 1 || keys[0].d !== '1') kit.fail(`pz-int-picker.png: only the digit typed after 800 ms should go, straight in: ${JSON.stringify(keys)}.`);
  await page.js("window.__pz.wait('o1', ''); window.__pz.set('o1', { kind: 'placeholder', line: '' })");
  return { ...m, keys };
}

// A hardware Esc: sent as ESC, kept from the page's own Escape, the sheet still open.
async function hardwareEsc(kit, page) {
  const n = await page.js(keyCount);
  const stopped = await page.js(PZ.keyIn(SHEET, 'Escape'));
  await page.until(`${keyCount} >= ${n + 1}`, 5000);
  const m = await shot(kit, page, 'pz-int-esc.png');
  const keys = await page.js(PZ.keysSince(n));
  const seen = await page.js("({ open: Boolean(document.querySelector('.sheet [data-act=\"close\"]')), doc: window.__docEsc })");
  if (!stopped || keys.length !== 1 || keys[0].d !== '\x1b' || !seen.open || seen.doc) kit.fail(`pz-int-esc.png: a hardware Esc should go to Claude Code alone and leave the sheet open: ${JSON.stringify({ stopped, keys, seen })}.`);
  return { ...m, keys, ...seen };
}

// Earlier output for the history, then a finger's scroll up (touch events through the hidden page's own debugger
// protocol, as phone-terminal.js plays them; nothing reaches the computer's own input).
async function scrollUp(kit, page) {
  const lines = Array.from({ length: 60 }, (_, i) => `  \x1b[32m\u2713\x1b[0m rooms \u203a quantity from the room size, case ${i + 1}`).join('\r\n');
  await page.js(`window.__pzi.write('o1', ${JSON.stringify(`\x1b[H\x1b[2J${lines}\r\n`)})`);
  await page.js("window.__pz.set('o1', { kind: 'placeholder', line: '' })");
  await page.wait(SETTLE_MS);
  const at = await page.js("(() => { const r = document.querySelector('.sheet .term-text').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 3) }; })()");
  const dbg = page.win.webContents.debugger, touch = (type, y) => dbg.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: at.x, y }] });
  try {
    if (!dbg.isAttached()) dbg.attach('1.3');
    await touch('touchStart', at.y);
    for (let i = 1; i <= 10; i += 1) await touch('touchMove', at.y + i * 24);
    await touch('touchEnd', null);
  } catch (e) { kit.fail(`pz-int-repaint.png: the touch scroll could not be played (${e.message}).`); }
  if (dbg.isAttached()) dbg.detach();
  await page.wait(900);
}

const restingLine = `(() => { const l = document.querySelector('.sheet .term-text'), h = parseFloat(l.style.getPropertyValue('--term-row'));
  const s = document.querySelector('.sheet .term-slot'); return { top: l.scrollTop, line: Math.round(l.scrollTop / h), max: l.scrollHeight - l.clientHeight, row: h, slot: Boolean(s && s.__pzi) }; })()`;
const pressMic = part => `(() => { const b = document.querySelector(${JSON.stringify(part)} + ' .term-voice .voice-mic'), was = document.activeElement;
  const ptr = new PointerEvent('pointerdown', { bubbles: true, cancelable: true }), down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  b.dispatchEvent(ptr); b.dispatchEvent(down); return { kept: ptr.defaultPrevented && down.defaultPrevented, focus: document.activeElement === was }; })()`;

// The history scrolled up, the field not focused, the microphone recording; a change on the computer draws the sheet
// again, which takes the terminal out of the page and back: it rests on the same line.
async function repaintWhileRecording(kit, page) {
  await page.js('document.activeElement && document.activeElement.blur(); true');
  await scrollUp(kit, page);
  const before = await page.js(restingLine);
  const press = await page.js(pressMic(SHEET));
  await page.js(PZ.recording(SHEET, true));
  await page.wait(300);
  // the recording as the terminal goes back in its new slot: seen in the same turn, before the voice module looks again
  await page.js(`(() => { window.__awayAtRemount = null; const part = document.querySelector('[data-part="sheet"]');
    const mo = new MutationObserver(() => { const s = part.querySelector('.term-slot'), b = part.querySelector('.term-voice-box');
      if (s && !s.__pzi && window.__awayAtRemount === null) { window.__awayAtRemount = Boolean(b && b.classList.contains('voice-away') && s.contains(b)); mo.disconnect(); } });
    mo.observe(part, { childList: true, subtree: true }); return true; })()`);
  await page.js("document.querySelector('.sheet .term-slot').__pzi = true; fetch('/__pzi/change').then(() => window.__pzi.change()); true");
  const redrawn = await untilSafe(page, "(() => { const s = document.querySelector('.sheet .term-slot'); return Boolean(s && !s.__pzi && !document.querySelector('.sheet .rmt-stop')); })()", 10000);
  const away = await page.js('window.__awayAtRemount');
  await page.js(PZ.recording(SHEET, true));
  const after = await page.js(restingLine);
  const m = await shot(kit, page, 'pz-int-repaint.png');
  await page.js(PZ.recording(SHEET, false));
  const why = [];
  if (!press.kept || !press.focus) why.push('a press on the microphone was not cancelled, so it would move the focus');
  if (!(before.top < before.max - before.row)) why.push('the history was not scrolled up');
  if (!redrawn) why.push('the sheet was not drawn again');
  if (away !== true) why.push('the recording was not on as the terminal went back in its new slot');
  if (after.line !== before.line) why.push(`the terminal rested on line ${before.line} and came back on ${after.line}`);
  why.forEach(w => kit.fail(`pz-int-repaint.png: ${w}: ${JSON.stringify({ before, after, press })}.`));
  return { ...m, before, after, press, recordingAtRemount: away };
}

// Return then Close at once: the Enter still goes after the view stopped, and a new shell waits for its answer.
async function returnThenClose(kit, page) {
  await page.js("window.__pz.set('o1', { kind: 'placeholder', line: '' })");
  await page.js(PZ.tapRow(SHEET, 3));
  await page.js(PZ.typeIn(SHEET, 'Check the tax table next'));
  const from = await page.js('window.__pzi.log().length');
  await page.js("window.__pzi.holdEnter = true; true");
  await page.js(`(() => { ${PZ.keyIn(SHEET, 'Enter')}; window.__closedAt = Date.now(); document.querySelector('.sheet [data-act="close"]').click(); return true; })()`);
  const closedAt = await page.js('window.__closedAt');
  await page.js("window.__pzi.controllerchange()");
  const sent = await untilSafe(page, `window.__pzi.log().slice(${from}).some(k => k.d === '\\r')`, 6000);
  await page.wait(HELD_LOOK_MS);
  const waiting = await page.js("({ boots: sessionStorage.getItem('__pzi-boots'), reloaded: sessionStorage.getItem('aidinal-phone-reloaded'), sheet: Boolean(document.querySelector('.sheet')), busy: window.AidinalPhoneTermField.busy() })");
  const m = await shot(kit, page, 'pz-int-closed.png', HOME);
  const keys = await page.js(`window.__pzi.log().slice(${from})`);
  await page.js('window.__pzi.release()');
  const reloaded = await untilSafe(page, "Number(sessionStorage.getItem('__pzi-boots')) >= 2 && document.readyState === 'complete'", 10000);
  const after = reloaded ? await page.js("({ released: Number(sessionStorage.getItem('__pzi-released')), reloaded: Number(sessionStorage.getItem('aidinal-phone-reloaded')) })") : null;
  const [paste, enter] = keys;
  const why = [];
  if (!sent || !paste || paste.d !== '\x1b[200~Check the tax table next\x1b[201~' || !enter || enter.d !== '\r' || keys.length !== 2) why.push('the keys log is not one paste then Enter alone');
  if (enter && closedAt >= enter.at) why.push('the sheet closed after the Enter went, so the send never outlived its view');
  if (enter && paste && enter.at - paste.at < ENTER_GAP_MS) why.push('the Enter went less than 600 ms after the paste');
  if (waiting.sheet || waiting.reloaded || waiting.boots !== '1' || !waiting.busy) why.push('the page reloaded, or stopped holding the reload, before the Enter\'s answer');
  if (!reloaded || !after || !(after.reloaded >= after.released)) why.push('the new shell did not come in once the Enter\'s answer did');
  why.forEach(w => kit.fail(`pz-int-closed.png: ${w}: ${JSON.stringify({ keys, closedAt, waiting, after })}.`));
  return { file: m.file, keys, closedAt, waiting, after };
}

// The home's main orb with the keyboard up: the microphone pressed, recording, and its words put in at the caret.
async function micOnHome(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  try {
    await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]')");
    await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
    await page.until("(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('[data-part=\"chat\"] .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows && document.querySelector('[data-part=\"chat\"] .term-field')); })()", 20000);
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    const whole = await page.js('window.__render.sizes.slice(-1)[0].rows');
    await page.js(PZ.tapRow(HOME, 3));
    await page.js(PZ.typeIn(HOME, 'Measure the hall and the doors'));
    await page.js("(() => { const a = document.querySelector('[data-part=\"chat\"] .term-field-box'); a.setSelectionRange(11, 11); return true; })()");
    await page.js(`window.__keyboard(${PZ.KEYBOARD_PX}); true`);
    await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('[data-part="chat"] .xterm-rows'); return Boolean(s && s.rows < ${whole} && r && r.children.length === s.rows); })()`, 20000);
    await page.wait(SETTLE_MS);
    const before = await page.js(PZ.measure(HOME));
    const press = await page.js(pressMic(HOME));
    await page.js(PZ.recording(HOME, true));
    await page.wait(400);
    await page.js("(() => { const v = document.querySelector('[data-part=\"chat\"] .term-voice-box'); v.value = 'kitchen'; v.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
    await page.js(PZ.recording(HOME, false));
    const m = await shot(kit, page, 'pz-int-mic-home.png', HOME);
    onRow(kit, m.file, m);
    const caret = await page.js("document.querySelector('[data-part=\"chat\"] .term-field-box').selectionStart");
    const moved = ['left', 'top', 'width', 'height'].filter(k => Math.abs(m.rect[k] - before.rect[k]) > 0.5);
    const why = [];
    if (!press.kept || !press.focus) why.push('a press on the microphone was not cancelled, so it would move the focus');
    if (m.value !== 'Measure the kitchen hall and the doors' || caret !== 'Measure the kitchen'.length) why.push(`the words did not land at the caret (${JSON.stringify(m.value)}, caret ${caret})`);
    if (moved.length || m.layerTop !== before.layerTop || m.scrollY !== before.scrollY || m.rows !== before.rows || !m.focused) why.push(`something moved (${moved.join(', ')})`);
    why.forEach(w => kit.fail(`pz-int-mic-home.png: ${w}: ${JSON.stringify({ before, after: m, press })}.`));
    return { ...m, before: { rect: before.rect, layerTop: before.layerTop, scrollY: before.scrollY, rows: before.rows }, press, caret };
  } finally { page.close(); }
}

// The sheet's menus over the terminal: every point inside the open menu where it shows (its edge and corners set aside,
// and cut at the sheet's foot, above the keyboard) is the menu's,
// a menu item over the field or the dock is the menu's there, and the field, the + and the microphone outside the menu
// lie under the scrim, so nothing of the terminal draws over a menu or takes its taps.
const MENU_INSET_PX = 14, MENU_STEP_PX = 10;
const menuLook = `(() => {
  const q = s => document.querySelector(s), pop = q('.sheet .rmt-pop'), box = e => e.getBoundingClientRect();
  if (!pop || !q('.sheet .rmt-scrim')) return null;
  const what = e => (!e ? 'nothing' : e.closest('.rmt-pop') ? 'menu' : e.closest('.rmt-scrim') ? 'scrim' : e.closest('.term-field') ? 'field'
    : e.closest('.term-dock') ? 'dock' : e.closest('.term-text') ? 'layer' : String(e.className || e.tagName));
  const sheet = box(q('.sheet')), r0 = box(pop), foot = Math.min(r0.bottom, sheet.bottom, window.visualViewport.height);
  const m = { left: r0.left, right: r0.right, top: Math.max(r0.top, sheet.top), bottom: foot, height: foot - Math.max(r0.top, sheet.top) };
  const at = (x, y) => what(document.elementFromPoint(x, y)), inMenu = (x, y) => x >= m.left && x <= m.right && y >= m.top && y <= m.bottom;
  const off = [];
  let checked = 0;
  for (let y = m.top + ${MENU_INSET_PX}; y <= m.bottom - ${MENU_INSET_PX}; y += ${MENU_STEP_PX}) {
    for (let x = m.left + ${MENU_INSET_PX}; x <= m.right - ${MENU_INSET_PX}; x += ${MENU_STEP_PX}) {
      checked += 1;
      const w = at(x, y);
      if (w !== 'menu') off.push({ x: Math.round(x), y: Math.round(y), w });
    }
  }
  const parts = [['field', q('.sheet .term-field')], ['attach', q('.sheet .term-attach')], ['mic', q('.sheet .term-voice .voice-mic')]]
    .filter(([, e]) => e && e.getClientRects().length).map(([name, e]) => { const r = box(e), x = r.left + r.width / 2, y = r.top + r.height / 2; return { name, rect: r.toJSON(), inMenu: inMenu(x, y), hit: at(x, y) }; });
  const items = [...pop.querySelectorAll('.rmt-item')].map(box).filter(r => r.bottom <= m.bottom && r.top >= m.top);
  const over = items.flatMap(r => parts.filter(p => r.top < p.rect.bottom && r.bottom > p.rect.top).map(p => {
    const x = Math.min(Math.max(p.rect.left + p.rect.width / 2, r.left + ${MENU_INSET_PX}), r.right - ${MENU_INSET_PX});
    const y = (Math.max(r.top, p.rect.top) + Math.min(r.bottom, p.rect.bottom)) / 2;
    return { part: p.name, x: Math.round(x), y: Math.round(y), hit: at(x, y) };
  }));
  return { menu: m, checked, off: off.slice(0, 12), offCount: off.length, parts, over };
})()`;

async function judgeMenu(kit, page, file, needOver) {
  const look = await page.js(menuLook);
  const m = await shot(kit, page, file);
  const why = [];
  if (!look) why.push('no menu with its scrim is open');
  else {
    if (look.offCount) why.push(`${look.offCount} of ${look.checked} points inside the menu show something else on top`);
    look.parts.filter(p => p.hit !== (p.inMenu ? 'menu' : 'scrim')).forEach(p => why.push(`the ${p.name} ${p.inMenu ? 'draws over the menu' : 'is not under the scrim'} (${p.hit} is on top)`));
    look.over.filter(o => o.hit !== 'menu').forEach(o => why.push(`a menu item over the ${o.part} shows ${o.hit} there`));
    if (needOver && !look.over.length) why.push('no menu item lies over the field or the dock, so the check proves nothing');
  }
  why.forEach(w => kit.fail(`${file}: ${w}: ${JSON.stringify(look)}.`));
  return { ...m, menuLook: look };
}

// Your orb's sheet on Terminal with the keyboard's room left out (so the terminal's foot sits under the menus), the
// field out of focus as a tap on the chip leaves it on an iPhone (a focused box holds its part from repaints), the
// model menu open, then the More menu.
async function menusOverTerminal(kit, inject) {
  const page = await openSheet(kit, inject);
  try {
    const whole = await page.js('window.__render.sizes.slice(-1)[0].rows');
    await page.js(PZ.tapRow(SHEET, 3));
    await page.js(`window.__keyboard(${PZ.KEYBOARD_PX}); true`);
    await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.rows < ${whole} && r && r.children.length === s.rows); })()`, 20000);
    await page.js('document.activeElement && document.activeElement.blur(); true');
    await page.wait(SETTLE_MS);
    await page.js("document.querySelector('.sheet .rmt-chip').click(); true");
    await page.until("!!document.querySelector('.sheet .rmt-pop .rmt-item')", 10000);
    const model = await judgeMenu(kit, page, 'pz-int-model-menu.png', true);
    await page.js("document.querySelector('.sheet .rmt-chip').click(); true");
    await page.until("!document.querySelector('.sheet .rmt-pop')", 10000);
    await page.js("document.querySelector('.sheet [data-act=\"rm-tool-more\"]').click(); true");
    await page.until("!!document.querySelector('.sheet .rmt-pop.rmt-small .rmt-item')", 10000);
    const more = await judgeMenu(kit, page, 'pz-int-more-menu.png', false);
    return { model, more };
  } finally { page.close(); }
}

module.exports = async function pzInt(kit) {
  const computer = { changed: false };
  routes(kit, computer);
  const inject = [`(${PZ.standIns.toString()})(${JSON.stringify(PZ.COMPUTER)});`, `(${pageStandIns.toString()})();`];
  const page = await openSheet(kit, inject);
  let sheet;
  try {
    const tapped = await tapAndType(kit, page);
    const held = await returnThroughWait(kit, page);
    const live = await liveSlash(kit, page);
    const picker = await pickerDigit(kit, page);
    const esc = await hardwareEsc(kit, page);
    const repaint = await repaintWhileRecording(kit, page);
    const closed = await returnThenClose(kit, page);
    sheet = { tapped, held, live, picker, esc, repaint, closed };
  } finally { page.close(); }
  const home = await micOnHome(kit, inject);
  const menus = await menusOverTerminal(kit, inject);
  kit.write('pz-int.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: PZ.KEYBOARD_PX }, ...sheet, home, menus });
  return { shots: ['pz-int-tapped.png', 'pz-int-enter-held.png', 'pz-int-live-slash.png', 'pz-int-slash-tapped.png', 'pz-int-picker.png', 'pz-int-esc.png', 'pz-int-repaint.png',
    'pz-int-closed.png', 'pz-int-mic-home.png', 'pz-int-model-menu.png', 'pz-int-more-menu.png'] };
};
