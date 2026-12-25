'use strict';
// Covort's own typing line in the phone's terminal (PZ decisions 2 to 15), rendered hidden (tools/render/harness.js) at
// a phone's 390 by 844 on the real phone page, with a coarse-pointer stand-in (matchMedia('(pointer: coarse)') answers
// true, as on an iPhone), the page's own viewport tag (it holds maximum-scale=1; the stand-in sets it only on a page that
// lacks it), and the page's own web/phone-term-box.js and web/phone-term-field.js. Claude Code is a stand-in that draws
// its screen at the phone's grid (tools/render/term-sample.js claudeScreen), in the 2.x shape (rules around a pointer
// row) or the old rounded box, and keeps its input line as the keys posted make it, so live mode mirrors under the
// field. Every shot is your own orb's sheet on Terminal unless it says:
//   pz-field-over-rules.png      the field over Claude Code's empty 2.x line, in its font, size and row: one caret
//   pz-field-over-round.png      the same over the old rounded box, inside its borders
//   pz-field-typed.png           words typed: they stay on the phone (no key posted)
//   pz-field-grown.png           three lines: grown upward a whole row at a time, its bottom on the prompt row
//   pz-field-selection.png       a selection open inside it, in the system's own highlight
//   pz-field-live-slash.png      /Mo typed: live, lowercased, mirrored, with Claude Code's slash menu under the line
//   pz-field-slash-tapped.png    a tap on the menu's /model row: the field says "/model " and Claude Code's line too
//   pz-field-live-bash.png       bash mode: ! with straight quotes, mirrored; the field's own ! over Claude Code's mark
//   pz-field-docked-none.png     a line shape Covort does not know: docked in the dock's strip after 500 ms
//   pz-field-docked-path.png     the + path in Claude Code's own line: docked under it after 1500 ms
//   pz-field-docked-recording.png  docked while the microphone records: the field veiled, the pill across the dock
//   pz-field-picker.png          a picker wait: the field veiled, the focus kept, the picker answered by taps
//   pz-field-keyboard.png        the keyboard open on the field: fewer rows, the field on the line above the keyboard
//   pz-field-recording-keyboard.png  the microphone recording with the keyboard up: its pill in the dock, nothing moved
//   pz-field-home-keyboard.png   the home's main orb on Terminal with the keyboard open on the field
// and pz-field.json: the keys log for Return (one paste, then Enter alone 600 ms or more after its answer), for a Return
// whose Enter met a key wait (held until it ended), and for the slash row, with every check's numbers. No microphone is
// asked for (its recording look is set as web/phone-voice.js sets it). Every name, path and number is made up; nothing
// leaves this computer.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const TERM = require('../term-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390, HEIGHT = 844;
const KEYBOARD_PX = 336;
const SETTLE_MS = 700;
const MINUTE = 60 * 1000;
const COMPUTER = Object.freeze({ main: { cols: 72, rows: 30 }, o1: { cols: 64, rows: 24 } });
const ENTER_GAP_MS = 600;
const PATH_WORDS = '"D:\\work\\restomo\\photos\\kitchen-ceiling.jpg"';

// ---------- in the page, before its own scripts ----------

// An iPhone's coarse pointer, and the viewport tag that stops it zooming into the 12 px field.
function coarse() {
  const real = window.matchMedia.bind(window);
  const said = q => ({ matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.matchMedia = q => (/\(pointer:\s*coarse\)/.test(String(q)) ? said(q) : real(q));
  const hold = () => { const m = document.querySelector('meta[name=viewport]'); if (m && !m.content.includes('maximum-scale=1')) m.content = 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover'; };
  document.addEventListener('DOMContentLoaded', hold);
}

// The terminal stream and Claude Code as stand-ins: the replay at the computer's grid, the phone's size taken with a
// redraw, each key post applied to Claude Code's input line and drawn again, and window.__pz to set its shape.
function standIns(computer) {
  const grids = {}, live = new Map(), realFetch = window.fetch.bind(window);
  const st = { o1: { line: '', shape: 'rules', kind: 'placeholder', wait: '' }, main: { line: '', shape: 'rules', kind: 'placeholder', wait: '' } };
  window.__render = Object.assign(window.__render || {}, { sizes: [], keys: [] });
  const gridOf = orb => grids[orb] || computer[orb] || { cols: 64, rows: 24 };
  async function draw(orb) {
    const g = gridOf(orb), s = st[orb], kind = s.kind === 'placeholder' && s.line ? 'line' : s.kind;
    const q = new URLSearchParams({ cols: g.cols, rows: g.rows, shape: s.shape, kind, words: s.line });
    return (await realFetch(`/__pz/screen?${q}`)).text();
  }
  async function redraw(orb) { const src = live.get(orb); if (src) src.emit('data', { d: await draw(orb) }); }
  class TermSource extends EventTarget {
    constructor(url) {
      super();
      this.url = url; this.readyState = 0;
      this.orb = decodeURIComponent((/\/api\/phone\/orb\/([^/]+)\/term$/.exec(url) || [])[1] || '');
      live.set(this.orb, this);
      setTimeout(async () => {
        this.readyState = 1;
        const g = gridOf(this.orb);
        this.emit('replay', { data: await draw(this.orb), running: true, startedAt: 1, ended: 0, cols: g.cols, rows: g.rows });
        if (st[this.orb].wait) this.emit('wait', { wait: st[this.orb].wait });
      }, 30);
    }
    emit(name, data) { this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) })); }
    close() { this.readyState = 2; if (live.get(this.orb) === this) live.delete(this.orb); }
  }
  const RealSource = window.EventSource;
  window.EventSource = function EventSource(url, opts) { return /\/api\/phone\/orb\/[^/]+\/term$/.test(String(url)) ? new TermSource(String(url)) : new RealSource(url, opts); };
  // Claude Code's line as the keys make it: a paste goes in (its new lines as spaces), DEL takes one character out,
  // Enter sends the line (it empties); escape sequences change nothing here.
  function apply(orb, d) {
    const s = st[orb];
    const rest = String(d).replace(/\x1b\[200~([\s\S]*?)\x1b\[201~/g, (m, w) => { s.line += w.replace(/\n/g, ' '); return ''; }).replace(/\x1b(\[[0-9;]*[A-Za-z~]|O[A-Z])?/g, '');
    for (const ch of rest) { if (ch === '\x7f') s.line = s.line.slice(0, -1); else if (ch === '\r') s.line = ''; else if (ch >= ' ') s.line += ch; }
  }
  window.fetch = async (url, init) => {
    const res = await realFetch(url, init);
    const m = /\/api\/phone\/orb\/([^/]+)\/(size|keys)$/.exec(String(url));
    if (!m || !init || !init.body) return res;
    const orb = decodeURIComponent(m[1]), body = JSON.parse(init.body);
    if (m[2] === 'keys') { window.__render.keys.push({ orb, d: body.d, at: performance.now() }); apply(orb, body.d); redraw(orb); return res; }
    window.__render.sizes.push({ orb, ...body });
    if (!body.cols) return res;
    grids[orb] = { cols: body.cols, rows: body.rows };
    const s = live.get(orb);
    if (s) setTimeout(async () => { s.emit('resize', { cols: body.cols, rows: body.rows }); s.emit('data', { d: await draw(orb) }); }, 20);
    return res;
  };
  window.__pz = {
    set: (orb, patch) => { Object.assign(st[orb], patch); return redraw(orb).then(() => true); },
    wait: (orb, w) => { st[orb].wait = w; const s = live.get(orb); if (s) s.emit('wait', { wait: w }); return true; },
    line: orb => st[orb].line,
  };
  const vv = new EventTarget();
  let kb = 0;
  Object.defineProperties(vv, { height: { get: () => window.innerHeight - kb }, width: { get: () => window.innerWidth }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 } });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
  window.__keyboard = px => {
    kb = px;
    let pad = document.getElementById('render-keyboard');
    if (!pad) { pad = document.createElement('div'); pad.id = 'render-keyboard'; document.body.append(pad); }
    pad.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:99;background:linear-gradient(#2c3035,#232629);border-top:1px solid #3a3f44`;
    pad.hidden = !px;
    vv.dispatchEvent(new Event('resize'));
  };
}

// ---------- the harness's side ----------

function modelMenu(current) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models.filter(m => m.kind === 'claude');
  return { current, items: models.map(m => ({ id: m.id, name: m.name, short: m.name, full: m.full, kind: m.kind, color: m.color.toLowerCase(), on: true, say: '' })) };
}

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
      doing: 'Reading the room sizes', done: ['Added the rooms'], at: now - MINUTE }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

function routes(kit) {
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web/phone.js'), 'utf8') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: fs.readFileSync(path.join(ROOT, 'web/phone.webmanifest'), 'utf8') }));
  kit.route('GET /x/xterm-links.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'node_modules/@xterm/addon-web-links/lib/addon-web-links.js'), 'utf8') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route('GET /__pz/screen', url => TERM.claudeScreen({ cols: Number(url.searchParams.get('cols')), rows: Number(url.searchParams.get('rows')), shape: url.searchParams.get('shape'),
    kind: url.searchParams.get('kind'), words: url.searchParams.get('words') || '' }));
  for (const orb of ['o1', 'main']) {
    kit.route(`GET /api/phone/orb/${orb}/feed`, () => ({ v: 1, orb, items: [], earlier: [] }));
    kit.route(`POST /api/phone/orb/${orb}/size`, () => ({ ok: true }));
    kit.route(`POST /api/phone/orb/${orb}/keys`, () => ({ ok: true }));
    kit.route(`GET /api/phone/orb/${orb}/model`, () => modelMenu(orb === 'main' ? 'opus' : 'fable'));
  }
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: '', items: [], usage: {} }));
  kit.route('GET /api/phone/models', () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [], memory: { used: 0, total: 0 }, items: [], accounts: [] }));
}

// Runs in the page: the field, Claude Code's prompt row in xterm's own rows, and whether the field lies on it in the
// terminal's font, size and row; the dock, the zoom check (PZ C6) and what has the focus.
const measure = part => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), at = el => el.getBoundingClientRect();
  const f = root && root.querySelector('.term-field'), a = f && f.querySelector('.term-field-box'), screen = root && root.querySelector('.xterm-screen');
  if (!f || !a || !screen) return null;
  const rows = [...root.querySelectorAll('.xterm-rows > div')], row = at(screen).height / rows.length;
  const text = r => r.textContent.replace(/\\u00a0/g, ' ');
  const prompt = rows.map((r, i) => ({ r, i })).reverse().find(x => x.i > 0 && /^\\s*(?:\\u2502\\s*)?[\\u276f>!] /.test(text(x.r)) && /^\\s*[\\u2500\\u256d]/.test(text(rows[x.i - 1]))
    && Boolean(rows[x.i + 1]) && /^\\s*[\\u2500\\u2570]/.test(text(rows[x.i + 1])));
  const markLeft = r => { const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.search(/[\\u276f>!]/); if (i >= 0) { const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + 1); const b = g.getBoundingClientRect(); return { left: b.left, width: b.width }; } } return null; };
  const fr = at(f), cs = getComputedStyle(a), fcs = getComputedStyle(f), mark = prompt ? markLeft(prompt.r) : null, pr = prompt ? at(prompt.r) : null;
  const dock = root.querySelector('.term-dock'), pill = dock.querySelector('.voice-pill'), shown = el => Boolean(el) && at(el).width > 0 && getComputedStyle(el).display !== 'none';
  const held = ((document.querySelector('meta[name=viewport]') || {}).content || '').includes('maximum-scale=1');
  const small = [...document.querySelectorAll('input, select, textarea')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16 && !(held && e.hasAttribute('data-zoom-held'))).map(e => e.className || e.id);
  const layer = root.querySelector('.term-text');
  return { place: f.getAttribute('data-place'), veiled: f.classList.contains('is-veiled'), opacity: fcs.opacity, focused: document.activeElement === a,
    xtermFocused: document.activeElement && document.activeElement.classList.contains('xterm-helper-textarea'), value: a.value,
    rect: { left: Math.round(fr.left * 10) / 10, top: Math.round(fr.top * 10) / 10, width: Math.round(fr.width), height: Math.round(fr.height * 10) / 10, bottom: Math.round(fr.bottom * 10) / 10 },
    font: { size: cs.fontSize, family: cs.fontFamily, line: cs.lineHeight, spacing: cs.letterSpacing, xterm: getComputedStyle(root.querySelector('.xterm-rows')).fontSize },
    ground: fcs.backgroundColor, border: fcs.borderTopWidth, caretColorSet: a.style.caretColor !== '', row, rows: rows.length,
    prompt: pr ? { index: prompt.i, top: Math.round(pr.top * 10) / 10, bottom: Math.round(pr.bottom * 10) / 10, text: prompt.r.textContent.trim().slice(0, 30), markLeft: mark ? Math.round(mark.left * 10) / 10 : null, cell: mark ? mark.width : null } : null,
    pill: shown(pill), small, held, view: window.visualViewport.height, layerTop: layer ? layer.scrollTop : null, scrollY: window.scrollY,
    dockFirst: (() => { const b = [...dock.children].find(c => shown(c)); return b ? Math.round(at(b).left) : null; })() };
})()`;

// The field lies on Claude Code's prompt row: its bottom on the row's bottom, its left two cells after the mark, in the
// terminal's own size, on the box's ground with no border.
function judgeOver(kit, file, m, more = {}) {
  const why = [];
  if (!m) { kit.fail(`${file}: the field or the terminal is missing.`); return; }
  if (m.place !== 'over') why.push(`it is ${m.place}, not over Claude Code's line`);
  if (!m.prompt) why.push('Claude Code\'s prompt row was not found in xterm\'s rows');
  if (m.prompt && Math.abs(m.rect.bottom - m.prompt.bottom) > 1.5) why.push(`its bottom ${m.rect.bottom} is not on the prompt row's bottom ${m.prompt.bottom}`);
  // in bash mode Claude Code takes the ! as its mark, so the field's own ! lies over it
  const want = m.prompt && m.prompt.markLeft !== null ? m.prompt.markLeft + (more.atMark ? 0 : 2 * m.prompt.cell) : null;
  if (want !== null && Math.abs(m.rect.left - want) > 1.5) why.push(`its left ${m.rect.left} is not ${more.atMark ? 'on the mark' : 'two cells after the mark'} (${want})`);
  if (m.font.size !== m.font.xterm) why.push(`its font is ${m.font.size}, the terminal's ${m.font.xterm}`);
  if (Math.abs(parseFloat(m.font.line) - m.row) > 0.6) why.push(`its line is ${m.font.line}, the terminal's row ${m.row}`);
  if (m.ground !== 'rgb(6, 10, 9)' || m.border !== '0px') why.push(`it is not on the box's ground with no border (${m.ground}, ${m.border})`);
  if (m.caretColorSet) why.push('a caret colour is set, so iOS would not draw its own blue caret');
  if (more.rows && Math.abs(m.rect.height - more.rows * m.row) > 1.5) why.push(`it is ${m.rect.height} px tall, not ${more.rows} rows`);
  if (m.veiled !== Boolean(more.veiled)) why.push(more.veiled ? 'it is not veiled' : 'it is veiled');
  if (m.small.length) why.push(`fields under 16 px with no zoom held: ${m.small.join(', ')}`);
  why.forEach(w => kit.fail(`${file}: ${w}. ${JSON.stringify(m)}`));
}
function judgeDock(kit, file, m, more = {}) {
  const why = [];
  if (!m) { kit.fail(`${file}: the field is missing.`); return; }
  if (m.place !== 'dock') why.push(`it is ${m.place}, not docked`);
  if (m.place === 'dock' && (Math.abs(m.rect.height - 44) > 1 || m.rect.left < 8)) why.push(`it is not 44 px tall from 8 px in (${JSON.stringify(m.rect)})`);
  if (m.place === 'dock' && m.dockFirst !== null && !more.veiled && m.rect.left + m.rect.width > m.dockFirst - 7) why.push('it runs into the dock\'s buttons');
  if (m.veiled !== Boolean(more.veiled)) why.push(more.veiled ? 'it is not veiled' : 'it is veiled');
  why.forEach(w => kit.fail(`${file}: ${w}. ${JSON.stringify(m)}`));
}

function pageErrors(kit, page, file) {
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

async function shot(kit, page, file, part = '.sheet') {
  await page.wait(SETTLE_MS);
  const m = await page.js(measure(part));
  await page.shot(file);
  pageErrors(kit, page, file);
  return { file, ...m };
}

// Typing as iOS's keyboard does it, into the focused field: the words land, then input fires.
const typeIn = (part, words) => `(() => { const a = document.querySelector(${JSON.stringify(part)} + ' .term-field-box'); a.value = ${JSON.stringify(words)};
  a.setSelectionRange(a.value.length, a.value.length); a.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); return a.value; })()`;
const keyIn = (part, key, more = {}) => `(() => { const a = document.querySelector(${JSON.stringify(part)} + ' .term-field-box');
  const e = new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(more)} }); a.dispatchEvent(e); return e.defaultPrevented; })()`;
// A tap on a screen row of the terminal: a click on the text layer at that xterm row's middle.
const tapRow = (part, index) => `(() => { const rows = [...document.querySelectorAll(${JSON.stringify(part)} + ' .xterm-rows > div')], r = rows[${index}].getBoundingClientRect();
  document.querySelector(${JSON.stringify(part)} + ' .term-text').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 60, clientY: r.top + r.height / 2 })); return true; })()`;
const rowIndex = (part, re) => `[...document.querySelectorAll(${JSON.stringify(part)} + ' .xterm-rows > div')].findIndex(r => ${re}.test(r.textContent))`;
const keysSince = n => `window.__render.keys.slice(${n})`;
// The microphone recording, set as web/phone-voice.js sets it (no microphone asked for), or put back.
const recording = (part, on) => `(() => { const v = document.querySelector(${JSON.stringify(part)} + ' .term-voice'); const pill = v.querySelector('.voice-pill'), stop = v.querySelector('.voice-stop'), mic = v.querySelector('.voice-mic');
  pill.hidden = ${!on}; stop.hidden = ${!on}; mic.hidden = ${on}; pill.setAttribute('data-phase', '${on ? 'recording' : 'idle'}'); v.querySelector('.term-voice-box').classList.toggle('voice-away', ${on}); return true; })()`;

async function openSheet(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1");
  await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows && document.querySelector('.sheet .term-field')); })()", 20000);
  return page;
}

// The field over each line shape, typed in, grown, with a selection.
async function overShots(kit, page) {
  const out = [];
  await page.js("document.querySelector('.sheet .term-text').click(); true");
  await page.js(tapRow('.sheet', 3));
  const empty = await shot(kit, page, 'pz-field-over-rules.png');
  judgeOver(kit, empty.file, empty);
  if (!empty.focused || empty.xtermFocused) kit.fail(`pz-field-over-rules.png: a tap should put the focus in the field, never xterm's box: ${JSON.stringify(empty)}.`);
  out.push(empty);
  await page.js("window.__pz.set('o1', { shape: 'round' })");
  const round = await shot(kit, page, 'pz-field-over-round.png');
  judgeOver(kit, round.file, round);
  out.push(round);
  await page.js("window.__pz.set('o1', { shape: 'rules' })");
  const before = await page.js('window.__render.keys.length');
  await page.js(typeIn('.sheet', 'Price the drying from the photos'));
  const typed = await shot(kit, page, 'pz-field-typed.png');
  judgeOver(kit, typed.file, typed);
  const sent = await page.js(keysSince(before));
  if (sent.length) kit.fail(`pz-field-typed.png: words typed went to Claude Code before Return: ${JSON.stringify(sent)}.`);
  out.push({ ...typed, sent });
  await page.js(typeIn('.sheet', 'Price the drying\nfrom the photos\nand the moisture readings'));
  const grown = await shot(kit, page, 'pz-field-grown.png');
  judgeOver(kit, grown.file, grown, { rows: 3 });
  out.push(grown);
  await page.js("(() => { const a = document.querySelector('.sheet .term-field-box'); a.focus({ preventScroll: true }); a.setSelectionRange(6, 22); return true; })()");
  const selection = await shot(kit, page, 'pz-field-selection.png');
  judgeOver(kit, selection.file, selection, { rows: 3 });
  const frozen = await page.js("document.querySelector('.sheet .term-text').classList.contains('is-frozen')");
  if (frozen) kit.fail('pz-field-selection.png: a selection in the field froze the terminal.');
  out.push({ ...selection, frozen });
  return out;
}

// Return: one paste alone, then Enter alone at least 600 ms after its answer; then a Return whose Enter meets a key wait.
async function sendShots(kit, page) {
  const log = {};
  let n = await page.js('window.__render.keys.length');
  await page.js(keyIn('.sheet', 'Enter'));
  await page.until(`window.__render.keys.length >= ${n + 2}`, 5000);
  log.ret = await page.js(keysSince(n));
  const [paste, enter] = log.ret;
  if (!paste || !/^\x1b\[200~Price the drying\nfrom the photos\nand the moisture readings\x1b\[201~$/.test(paste.d) || !enter || enter.d !== '\r' || enter.at - paste.at < ENTER_GAP_MS) {
    kit.fail(`keys log for Return: not one paste, then Enter alone 600 ms after: ${JSON.stringify(log.ret)}.`);
  }
  n = await page.js('window.__render.keys.length');
  await page.js(typeIn('.sheet', 'Check the tax table next'));
  await page.js(keyIn('.sheet', 'Enter'));
  await page.until(`window.__render.keys.length >= ${n + 1}`, 5000);
  await page.js("window.__pz.wait('o1', 'keys')");
  await page.wait(1200);
  const held = await page.js(keysSince(n));
  await page.js("window.__pz.wait('o1', '')");
  await page.until(`window.__render.keys.length >= ${n + 2}`, 5000);
  log.waited = await page.js(keysSince(n));
  if (held.length !== 1 || log.waited.length !== 2 || log.waited[1].d !== '\r') kit.fail(`keys log for a Return during a wait: the Enter was not held until the wait ended: ${JSON.stringify({ held, waited: log.waited })}.`);
  return log;
}

// Live slash mode with the menu, a tapped row, and bash mode.
async function liveShots(kit, page) {
  const out = [];
  let n = await page.js('window.__render.keys.length');
  await page.js(typeIn('.sheet', '/'));
  await page.js(typeIn('.sheet', '/Mo'));
  await page.until("window.__pz.line('o1') === '/mo'", 5000);
  const slash = await shot(kit, page, 'pz-field-live-slash.png');
  judgeOver(kit, slash.file, slash);
  if (slash.value !== '/mo') kit.fail(`pz-field-live-slash.png: the command name is not lowercased in the field (${JSON.stringify(slash.value)}).`);
  out.push({ ...slash, line: await page.js("window.__pz.line('o1')") });
  const at = await page.js(rowIndex('.sheet', '/^\\s*\\/model\\s/'));
  if (at < 0) kit.fail('pz-field-live-slash.png: the slash menu\'s /model row is not on the screen.');
  else await page.js(tapRow('.sheet', at));
  await page.until("window.__pz.line('o1') === '/model '", 5000);
  const tapped = await shot(kit, page, 'pz-field-slash-tapped.png');
  if (tapped.value !== '/model ' || !tapped.focused) kit.fail(`pz-field-slash-tapped.png: a tap on /model should set the field to "/model " and keep the keyboard: ${JSON.stringify(tapped)}.`);
  out.push(tapped);
  await page.js(keyIn('.sheet', 'Enter'));
  await page.until(`window.__render.keys.slice(${n}).some(k => k.d === '\\r')`, 5000);
  const slashLog = await page.js(keysSince(n));
  const mirrored = slashLog.filter(k => k.d !== '\r').map(k => k.d).join('');
  if (!mirrored.startsWith('/mo') || slashLog.at(-1).d !== '\r' || slashLog.some(k => k.d !== '\r' && k.d.includes('\r'))) kit.fail(`keys log for the slash row: ${JSON.stringify(slashLog)}.`);
  await page.wait(300);
  n = await page.js('window.__render.keys.length');
  await page.js(typeIn('.sheet', '!grep \u201ctax\u201d rooms.js'));
  await page.until("window.__pz.line('o1') === '!grep \"tax\" rooms.js'", 5000);
  const bash = await shot(kit, page, 'pz-field-live-bash.png');
  judgeOver(kit, bash.file, bash, { atMark: true });
  out.push({ ...bash, line: await page.js("window.__pz.line('o1')") });
  await page.js(typeIn('.sheet', ''));
  await page.js("(() => { const a = document.querySelector('.sheet .term-field-box'); a.value = ''; a.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' })); return true; })()");
  await page.until("window.__pz.line('o1') === ''", 5000);
  return { out, slashLog, bashLog: await page.js(keysSince(n)) };
}

// Docked: a shape Covort does not know, the + path in Claude Code's line, and a recording; then a picker's wait.
async function dockShots(kit, page) {
  const out = [];
  await page.js("window.__pz.set('o1', { kind: 'unknown', line: '' })");
  await page.wait(700);
  const none = await shot(kit, page, 'pz-field-docked-none.png');
  judgeDock(kit, none.file, none);
  out.push(none);
  await page.js(`window.__pz.set('o1', { kind: 'line', line: ${JSON.stringify(PATH_WORDS + ' ')} })`);
  await page.wait(1700);
  const own = await shot(kit, page, 'pz-field-docked-path.png');
  judgeDock(kit, own.file, own);
  out.push(own);
  await page.js(recording('.sheet', true));
  const rec = await shot(kit, page, 'pz-field-docked-recording.png');
  judgeDock(kit, rec.file, rec, { veiled: true });
  if (!rec.pill) kit.fail('pz-field-docked-recording.png: the recording pill is not in the dock.');
  out.push(rec);
  await page.js(recording('.sheet', false));
  await page.js("window.__pz.set('o1', { kind: 'picker', line: '' })");
  await page.js("window.__pz.wait('o1', 'picker')");
  const picker = await shot(kit, page, 'pz-field-picker.png');
  if (!picker.veiled || !picker.focused || picker.opacity !== '0') kit.fail(`pz-field-picker.png: during a picker wait the field is veiled and keeps the focus: ${JSON.stringify(picker)}.`);
  out.push(picker);
  await page.js("window.__pz.wait('o1', '')");
  await page.js("window.__pz.set('o1', { kind: 'placeholder', line: '' })");
  return out;
}

// The keyboard open on the field, then the microphone recording with it up: nothing moves.
async function keyboardShots(kit, page) {
  await page.js(tapRow('.sheet', 3));
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && r && s.rows < 30 && r.children.length === s.rows); })()`, 20000);
  const kb = await shot(kit, page, 'pz-field-keyboard.png');
  judgeOver(kit, kb.file, kb);
  if (kb.rect.bottom > kb.view || !kb.focused) kit.fail(`pz-field-keyboard.png: the field is not on the line above the keyboard, focused: ${JSON.stringify(kb)}.`);
  await page.js(recording('.sheet', true));
  const rec = await shot(kit, page, 'pz-field-recording-keyboard.png');
  const moved = ['left', 'top', 'width', 'height'].filter(k => Math.abs(rec.rect[k] - kb.rect[k]) > 0.5);
  if (moved.length || rec.layerTop !== kb.layerTop || rec.scrollY !== kb.scrollY || !rec.pill || rec.veiled || rec.rows !== kb.rows) {
    kit.fail(`pz-field-recording-keyboard.png: a recording with the keyboard up moved something (${moved.join(', ')}): ${JSON.stringify({ kb, rec })}.`);
  }
  await page.js(recording('.sheet', false));
  return [kb, rec];
}

// The home's main orb on Terminal with the keyboard open on the field.
async function homeShot(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('[data-part=\"chat\"] .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows && document.querySelector('[data-part=\"chat\"] .term-field')); })()", 20000);
  await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
  const whole = await page.js('window.__render.sizes.slice(-1)[0].rows');
  await page.js(tapRow('[data-part="chat"]', 3));
  await page.until("document.activeElement && document.activeElement.classList.contains('term-field-box')", 5000);
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('[data-part="chat"] .xterm-rows'); return Boolean(s && s.rows < ${whole} && r && r.children.length === s.rows); })()`, 20000);
  const m = await shot(kit, page, 'pz-field-home-keyboard.png', '[data-part="chat"]');
  judgeOver(kit, m.file, m);
  if (!m.focused || m.rect.bottom > m.view) kit.fail(`pz-field-home-keyboard.png: the field is not focused above the keyboard: ${JSON.stringify(m)}.`);
  page.close();
  return m;
}

// The zoom check holds the 12 px field only while the viewport tag holds maximum-scale=1.
async function zoomHeld(kit, page) {
  const without = await page.js(`(() => { const m = document.querySelector('meta[name=viewport]'), was = m.content; m.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
    const got = ${measure('.sheet')}; m.content = was; return got.small; })()`);
  if (!without.includes('term-field-box')) kit.fail(`the zoom check must fail the 12 px field once maximum-scale=1 is gone: ${JSON.stringify(without)}.`);
  return without;
}

module.exports = async function pzField(kit) {
  routes(kit);
  const inject = [`(${coarse.toString()})();`, `(${standIns.toString()})(${JSON.stringify(COMPUTER)});`];
  const page = await openSheet(kit, inject);
  const over = await overShots(kit, page);
  const sent = await sendShots(kit, page);
  const live = await liveShots(kit, page);
  const docked = await dockShots(kit, page);
  const keyboard = await keyboardShots(kit, page);
  const zoom = await zoomHeld(kit, page);
  page.close();
  const home = await homeShot(kit, inject);
  const summary = { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: KEYBOARD_PX }, over, keys: { return: sent.ret, returnDuringWait: sent.waited, slashRow: live.slashLog, bash: live.bashLog },
    live: live.out, docked, keyboard, home, zoomWithoutMaxScale: zoom };
  kit.write('pz-field.json', summary);
  return { shots: [...over, ...live.out, ...docked, ...keyboard, home].map(s => s.file) };
};
// The stand-ins and in-page helpers, for tools/render/screens/pz-int.js, which drives the same field end to end.
Object.assign(module.exports, { COMPUTER, KEYBOARD_PX, standIns, routes, measure, judgeOver, typeIn, keyIn, tapRow, rowIndex, keysSince, recording });
