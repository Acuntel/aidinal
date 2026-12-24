'use strict';
// The phone's Terminal tab as a real terminal (PT decisions 1 to 3, PX decision 4: typed straight into), rendered
// hidden (tools/render/harness.js) at a phone's 390 by 844:
//   phone-term-home.png      the home's main orb on Terminal, scrolled to it: the phone took the terminal's size, so
//                            the whole grid shows at 12 px, Claude Code's prompt and status line included; no key bar,
//                            no box, no page box below; the round microphone at the terminal's bottom right, in the
//                            room it keeps clear under Claude Code's last line
//   phone-term-sheet.png     your own orb's sheet on Terminal: the whole grid under its tabs, down to the safe area
//   phone-term-keyboard.png  the home's terminal typed in (xterm's own text box focused) with the keyboard open (the
//                            visual viewport 336 px shorter): the card holds the visible part of the screen and the grid
//                            has fewer rows, Claude Code's input line and the microphone in sight above the keyboard
//   phone-term-sheet-keyboard.png  the same on the sheet
//   phone-term-picker.png    /model's picker open in your own orb (the stream says it waits for a picker): only up,
//                            down, Enter and Esc show, at the dock's left, the microphone still at its right
//   phone-term-picker-done.png  the picker answered: the keys hide again
//   phone-term-theirs.png    a teammate's orb: Plain only, no tabs, no terminal, no keys, no microphone
//   phone-term-slash-home.png   /model sent from the home's box on Plain: the home switched to the main orb's Terminal by
//                            itself, which came into sight, took the phone's size and shows whole
//   phone-term-slash-sheet.png  the same from your own orb's sheet: the sheet shows that orb's Terminal, whole
// The terminal stream is played in the page by a stand-in (injected before the page's scripts): a replay at the
// computer's grid, then, when the page posts the size it wants to the harness, the resize and Claude Code's redraw at
// that size, as the listener and Claude Code do; window.__render.picker(orb, on) opens /model's picker in it, with the
// stream's wait event, or closes it. The visual viewport is a stand-in too, so the keyboard can open. The microphone is
// drawn by the page's own web/phone-voice.js and never pressed: no microphone is asked for. Every name, path and number
// here is made up; no real terminal runs and nothing leaves this computer.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390, HEIGHT = 844;
const KEYBOARD_PX = 336;       // an iPhone's keyboard with its suggestion bar
const SETTLE_MS = 900;
const PHONE_PX = 12;           // the size the phone holds the terminal at (web/phone-term.js SIZE.phone)
const MINUTE = 60 * 1000;
const COMPUTER = Object.freeze({ main: { cols: 72, rows: 30 }, o1: { cols: 110, rows: 34 } });

// Claude Code's screen at a grid, exactly rows lines, its prompt box and status line at the foot, or with picker, /model's
// picker in place of the prompt. Runs in the page.
function drawScreen(orb, cols, rows, picker) {
  const E = '\x1b[', paint = (c, s) => `${E}${c}m${s}${E}0m`, ORANGE = '38;5;173', GRAY = '90', GREEN = '32', DIM = '2';
  const plainLen = s => s.replace(/\x1b\[[0-9;]*m/g, '').length;
  const wrap = (text, width, lead = '') => {
    const out = [];
    let line = '';
    text.split(' ').forEach(w => { if (line && (line + ' ' + w).length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; });
    if (line) out.push(line);
    return out.map((l, i) => (i ? lead : '') + l);
  };
  const box = (lines, color) => {
    const inner = cols - 2, row = t => paint(color, '\u2502') + t + ' '.repeat(Math.max(0, inner - plainLen(t))) + paint(color, '\u2502');
    return [paint(color, `\u256d${'\u2500'.repeat(inner)}\u256e`), ...lines.map(row), paint(color, `\u2570${'\u2500'.repeat(inner)}\u256f`)];
  };
  const said = { main: 'Is Brady on the room scan, and how far is the estimate?', o1: 'Wire quantities to the room size, then tax, then the summary.' }[orb] || 'Go on.';
  const answer = { main: 'Brady is on step 2 of 6 of the room scan. The estimate is on step 4 of 7, and I told it to check the tax table next.',
    o1: 'Quantities now come from each room. Running the tests before tax.' }[orb] || '';
  const top = [
    ...box([` ${paint(ORANGE, '\u273b')} Welcome to Claude Code`, '', '   cwd: D:\\work\\restomo'], ORANGE), '',
    ...wrap(said, cols - 2, '  ').map((l, i) => (i ? l : `${paint(GRAY, '>')} ${l}`)), '',
    `${paint(GREEN, '\u25cf')} Bash(npm test -- rooms)`, `  ${paint(GRAY, '\u23bf')}  42 passing`, '',
    ...wrap(answer, cols - 2, '  ').map((l, i) => (i ? l : `${paint('37', '\u25cf')} ${l}`)), '',
    ...wrap(`${paint(ORANGE, '\u2736')} Reading the report draft\u2026 ${paint(DIM, '(31s \u00b7 esc to interrupt)')}`, cols + 20, '  '),
  ];
  const choices = ['Default (recommended)', 'Opus', 'Sonnet', 'Haiku'];
  const pick = [paint(ORANGE, ' Select model'), paint(GRAY, ' Switch between Claude models for this session.'), '',
    ...choices.map((c, i) => (i === 1 ? `${paint(ORANGE, ' \u276f')} ${paint(ORANGE, `${i + 1}. ${c}`)}` : `   ${i + 1}. ${c}`)), '', paint(GRAY, ' Enter to confirm \u00b7 Esc to exit')];
  const foot = picker ? pick : [...box([` ${paint(GRAY, '>')} `], GRAY), paint(GRAY, '  ? for shortcuts')];
  const room = rows - foot.length;
  const body = top.length > room ? top.slice(top.length - room) : [...top, ...Array(room - top.length).fill('')];
  return [...body, ...foot].join('\r\n');
}

// Injected before the page's scripts: the terminal stream and the visual viewport as stand-ins the screen drives.
function standIns(computer, draw) {
  const grids = {}, live = new Map(), picking = new Set();
  window.__render = Object.assign(window.__render || {}, { sizes: [], keys: [] });
  const drawn = (orb, g) => draw(orb, g.cols, g.rows, picking.has(orb));
  class TermSource extends EventTarget {
    constructor(url) {
      super();
      this.url = url; this.readyState = 0;
      this.orb = decodeURIComponent((/\/api\/phone\/orb\/([^/]+)\/term$/.exec(url) || [])[1] || '');
      live.set(this.orb, this);
      const g = grids[this.orb] || computer[this.orb] || { cols: 80, rows: 24 };
      setTimeout(() => {
        this.readyState = 1;
        this.emit('replay', { data: drawn(this.orb, g), running: true, startedAt: 1, ended: 0, cols: g.cols, rows: g.rows });
        if (picking.has(this.orb)) this.emit('wait', { wait: 'picker' });
      }, 30);
    }
    emit(name, data) { this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) })); }
    close() { this.readyState = 2; if (live.get(this.orb) === this) live.delete(this.orb); }
  }
  const RealSource = window.EventSource;
  window.EventSource = function EventSource(url, opts) { return /\/api\/phone\/orb\/[^/]+\/term$/.test(String(url)) ? new TermSource(String(url)) : new RealSource(url, opts); };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    const res = await realFetch(url, init);
    const m = /\/api\/phone\/orb\/([^/]+)\/(size|keys)$/.exec(String(url));
    if (!m || !init || !init.body) return res;
    const orb = decodeURIComponent(m[1]), body = JSON.parse(init.body);
    if (m[2] === 'keys') { window.__render.keys.push({ orb, ...body }); return res; }
    window.__render.sizes.push({ orb, ...body });
    if (!body.cols) return res;
    grids[orb] = { cols: body.cols, rows: body.rows };
    const s = live.get(orb);
    if (s) setTimeout(() => { s.emit('resize', { cols: body.cols, rows: body.rows }); s.emit('data', { d: '\x1b[H\x1b[2J' + drawn(orb, grids[orb]) }); }, 20);
    return res;
  };
  // /model's picker opens in an orb (or closes): Claude Code redraws, and the stream says what it waits for, as
  // lib/phone-orbs.js does.
  window.__render.picker = (orb, on) => {
    if (on) picking.add(orb); else picking.delete(orb);
    const s = live.get(orb), g = grids[orb] || computer[orb] || { cols: 80, rows: 24 };
    if (!s) return false;
    s.emit('data', { d: '\x1b[H\x1b[2J' + drawn(orb, g) });
    s.emit('wait', { wait: on ? 'picker' : '' });
    return true;
  };
  // The visual viewport: the window's own until the keyboard opens (window.__keyboard(px)).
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

// A model chip's menu (the remote's model route), so the main orb's chip on the home names its model as PXA draws it.
function modelMenu(current) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models.filter(m => m.kind === 'claude');
  return { current, items: models.map(m => ({ id: m.id, name: m.name, short: m.name, full: m.full, kind: m.kind, color: m.color.toLowerCase(), on: true, say: '' })) };
}

// Sam's two orbs and one of Brady's, the main orb mid-turn.
function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
      doing: 'Reading the room sizes', done: ['Added the rooms'], at: now - MINUTE }],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' }, color: PALETTE[4], number: 1,
      step: { n: 2, of: 6 }, at: now - MINUTE, doing: 'Writing the owner report', done: ['Pulled last week\'s jobs and payments.'] }],
    colors: { brady: '#e3a6ff' }, lines: [], mockable: new Set(),
    hub: { busy: true, chat: [{ id: 1, who: 'person', text: 'Is Brady on the room scan?', at: now - 5 * MINUTE, queued: false }] },
  });
}

function routes(kit) {
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web/phone.js'), 'utf8') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: fs.readFileSync(path.join(ROOT, 'web/phone.webmanifest'), 'utf8') }));
  kit.route('GET /x/xterm-links.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'node_modules/@xterm/addon-web-links/lib/addon-web-links.js'), 'utf8') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  for (const orb of ['o1', 'main']) {
    kit.route(`GET /api/phone/orb/${orb}/feed`, () => ({ v: 1, orb, items: [], earlier: [] }));
    kit.route(`POST /api/phone/orb/${orb}/size`, () => ({ ok: true }));
    kit.route(`POST /api/phone/orb/${orb}/keys`, () => ({ ok: true }));
    kit.route(`GET /api/phone/orb/${orb}/model`, () => modelMenu(orb === 'main' ? 'opus' : 'fable'));
  }
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: '', items: [], usage: {} }));
  // A message from Plain: taken, as the computer takes a slash command it types into the orb with Enter.
  kit.route('POST /api/phone/say', () => ({ ok: true, id: 7, queued: false }));
  kit.route('GET /api/phone/models', () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [], memory: { used: 0, total: 0 }, items: [], accounts: [] }));
}

// Runs in the page: the terminal that shows in part, its grid, the font it is drawn at, whether all of it is in its box
// and on screen, Claude Code's input line, the microphone and the picker keys in the dock at its foot, and what else is
// on screen below it.
const measure = part => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), at = el => el.getBoundingClientRect();
  const box = root && root.querySelector('.term-box'), rows = box ? [...box.querySelectorAll('.xterm-rows > div')] : [], dock = root && root.querySelector('.term-dock');
  if (!box || !rows.length || !dock) return null;
  const shown = el => { if (!el) return false; const r = at(el); return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden'; };
  const b = at(box), last = at(rows[rows.length - 1]), mic = dock.querySelector('.term-voice .voice-mic'), pick = dock.querySelector('.term-pick');
  const keys = pick ? [...pick.querySelectorAll('.term-key')].filter(shown) : [];
  const input = rows.map(r => r).reverse().find(r => /^\s*[\u2502]?\s*>\s*$/.test(r.textContent) || /^\s*\u2502 > /.test(r.textContent) || /^\s*\u276f /.test(r.textContent));
  const m = mic ? at(mic) : null, area = box.querySelector('textarea.xterm-helper-textarea');
  const composer = document.querySelector('[data-part="composer"]'), tell = document.querySelector('.sheet .tell-bar');
  return { rows: rows.length, font: parseFloat(getComputedStyle(box.querySelector('.xterm-rows')).fontSize), lastRow: rows[rows.length - 1].textContent.trim(),
    lastInBox: Math.round(last.bottom) <= Math.round(b.bottom) - 1, scrollsDown: box.scrollHeight > box.clientHeight + 2, scrollsSide: box.scrollWidth > box.clientWidth + 2,
    boxTop: Math.round(b.top), boxBottom: Math.round(b.bottom), boxRight: Math.round(b.right), view: window.visualViewport.height,
    mic: mic && shown(mic) ? { left: Math.round(m.left), top: Math.round(m.top), right: Math.round(m.right), bottom: Math.round(m.bottom), width: Math.round(m.width), round: getComputedStyle(mic).borderRadius } : null,
    micClear: Boolean(m) && m.top >= last.bottom - 1, keys: keys.map(k => k.dataset.key), keyHeight: keys.length ? Math.round(at(keys[0]).height) : 0,
    keysClear: keys.every(k => at(k).top >= last.bottom - 1 && at(k).right <= (m ? m.left : innerWidth)),
    input: input ? { text: input.textContent.trim().slice(0, 40), bottom: Math.round(at(input).bottom) } : null,
    oldPad: Boolean(root.querySelector('.term-pad, .term-line, .term-keys')), typable: Boolean(area) && area.getAttribute('enterkeyhint') === 'send' && area.getAttribute('autocapitalize') === 'off',
    composer: composer ? shown(composer) : false, tell: tell ? shown(tell) : false, sizes: window.__render.sizes.slice(-1)[0] || null };
})()`;

function judge(kit, file, m, more = {}) {
  if (!m) { kit.fail(`${file}: the terminal, its rows or its dock are missing.`); return; }
  const why = [];
  if (!m.sizes || !m.sizes.cols || m.sizes.rows !== m.rows) why.push(`the grid drawn (${m.rows} rows) is not the size the phone asked for (${JSON.stringify(m.sizes)})`);
  if (Math.abs(m.font - PHONE_PX) > 0.01) why.push(`it is drawn at ${m.font} px, not ${PHONE_PX}`);
  if (!m.lastInBox || m.scrollsDown || m.scrollsSide) why.push('part of the grid is outside its box');
  const foot = more.picker ? /Esc to exit/ : /for shortcuts/;
  if (!foot.test(m.lastRow)) why.push(`its last row is ${JSON.stringify(m.lastRow)}, not Claude Code's ${more.picker ? 'picker hint' : 'status line'}`);
  if (m.oldPad) why.push('the key bar or the box is still there');
  if (!m.typable) why.push('xterm\'s own text box is not set to be typed in as a terminal (no capitals, Return marked send)');
  if (!m.mic) why.push('the microphone is missing');
  if (m.mic && (m.mic.width < 44 || m.mic.round !== '50%')) why.push(`the microphone is not a round button of 44 px at least (${JSON.stringify(m.mic)})`);
  if (m.mic && (m.boxRight - m.mic.right > 14 || m.boxBottom - m.mic.bottom > 14)) why.push(`the microphone is not at the terminal's bottom right (${JSON.stringify(m.mic)})`);
  if (!m.micClear || !m.keysClear) why.push('the dock covers part of Claude Code\'s screen');
  if (m.mic && m.mic.bottom > m.view + 1) why.push(`the microphone ends at ${m.mic.bottom} px, below the visible ${m.view} px`);
  if (m.boxBottom > m.view + 1) why.push(`the terminal ends at ${m.boxBottom} px, below the visible ${m.view} px`);
  const want = more.picker ? ['up', 'down', 'enter', 'esc'] : [];
  if (JSON.stringify(m.keys) !== JSON.stringify(want)) why.push(`the keys showing are ${JSON.stringify(m.keys)}, not ${JSON.stringify(want)}`);
  if (want.length && m.keyHeight < 44) why.push(`its keys are ${m.keyHeight} px tall, under 44`);
  if (!more.picker && (!m.input || m.input.bottom > m.view)) why.push(`Claude Code's input line is not in sight (${JSON.stringify(m.input)})`);
  if (m.composer || m.tell) why.push('a page message box still shows under the terminal');
  if (more.rows && m.rows >= more.rows) why.push(`it has ${m.rows} rows with the keyboard open, not fewer than ${more.rows}`);
  if (more.inView && m.boxTop < 0) why.push(`its top is ${-m.boxTop} px above the screen: it did not come into sight`);
  why.forEach(w => kit.fail(`${file}: ${w}. ${JSON.stringify(m)}`));
}

async function shot(kit, page, file, part, more) {
  await page.wait(SETTLE_MS);
  const m = await page.js(measure(part));
  await page.shot(file);
  judge(kit, file, m, more);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file, ...m };
}

const until = (page, part, foot = 'for shortcuts') => page.until(`(() => { const r = document.querySelector(${JSON.stringify(part)} + ' .xterm-rows'), s = window.__render.sizes.slice(-1)[0];
  return Boolean(r && s && s.cols && r.children.length === s.rows && r.textContent.includes(${JSON.stringify(foot)}) && document.querySelector(${JSON.stringify(part)} + ' .term-voice .voice-mic')); })()`, 20000);
// Typing into the terminal as a person does: xterm's own text box takes the focus (a tap on the terminal gives it).
const typeIn = part => `(() => { const a = document.querySelector(${JSON.stringify(part)} + ' textarea.xterm-helper-textarea'); a.focus({ preventScroll: true }); return document.activeElement === a; })()`;

async function home(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
  await until(page, '[data-part="chat"]');
  await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
  const whole = await shot(kit, page, 'phone-term-home.png', '[data-part="chat"]');
  if (!await page.js(typeIn('[data-part="chat"]'))) kit.fail('phone-term-keyboard.png: xterm\'s own text box did not take the focus.');
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('[data-part="chat"] .xterm-rows'); return Boolean(s && s.rows < ${whole.rows || 999} && r && r.children.length === s.rows); })()`, 20000);
  const typing = await shot(kit, page, 'phone-term-keyboard.png', '[data-part="chat"]', { rows: whole.rows });
  page.close();
  return [whole, typing];
}

async function sheets(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 2");
  await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await until(page, '.sheet');
  const whole = await shot(kit, page, 'phone-term-sheet.png', '.sheet');
  if (!await page.js(typeIn('.sheet'))) kit.fail('phone-term-sheet-keyboard.png: xterm\'s own text box did not take the focus.');
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.rows < ${whole.rows || 999} && r && r.children.length === s.rows); })()`, 20000);
  const typing = await shot(kit, page, 'phone-term-sheet-keyboard.png', '.sheet', { rows: whole.rows });
  await page.js(`window.__keyboard(0); document.activeElement.blur(); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.rows === ${whole.rows || 0} && r && r.children.length === s.rows); })()`, 20000);
  const picker = await picked(kit, page);
  await page.js(`document.querySelector('.sheet [data-act="close"]').click(); true`);
  await page.until('!document.querySelector(".sheet")');
  await page.js(`document.querySelector('[data-act="orb"][data-orb="1"]').click(); true`);
  await page.until("!!document.querySelector('.sheet .sheet-meta')");
  await page.wait(SETTLE_MS);
  await page.shot('phone-term-theirs.png');
  const theirs = await page.js("({ parts: document.querySelectorAll('.sheet [role=\"tablist\"], .sheet .term-slot, .sheet .term-box, .sheet .term-dock, .sheet .voice-mic, .sheet .term-pick, .sheet [data-act=\"tell\"]').length, "
    + "owner: (document.querySelector('.sheet .sheet-meta .owner') || {}).textContent || '' })");
  if (theirs.parts !== 0 || theirs.owner !== 'Brady') kit.fail(`phone-term-theirs.png: a teammate's orb shows Plain only, with no tabs, terminal, keys or box: ${JSON.stringify(theirs)}.`);
  page.close();
  return [whole, typing, ...picker, { file: 'phone-term-theirs.png', ...theirs }];
}

// /model's picker opens in your own orb: only the keys a picker needs show; answered, they hide again.
async function picked(kit, page) {
  await page.js("window.__render.picker('o1', true)");
  await page.until("(() => { const p = document.querySelector('.sheet .term-pick'); return Boolean(p && !p.hidden && document.querySelector('.sheet .xterm-rows').textContent.includes('Esc to exit')); })()", 20000);
  const open = await shot(kit, page, 'phone-term-picker.png', '.sheet', { picker: true });
  await page.js("window.__render.picker('o1', false)");
  await page.until("(() => { const p = document.querySelector('.sheet .term-pick'); return Boolean(p && p.hidden && document.querySelector('.sheet .xterm-rows').textContent.includes('for shortcuts')); })()", 20000);
  const done = await shot(kit, page, 'phone-term-picker-done.png', '.sheet');
  return [open, done];
}

// A slash command sent from Plain (PT decision 5): the page switches to that orb's Terminal by itself, with no tap on
// it, and the terminal comes into sight and takes the phone's size, so the picker it opens shows whole with its keys.
async function slashed(kit, inject) {
  const onPlain = [...inject, "localStorage.setItem('aidinal-phone-tab', 'plain');"];
  const send = sel => `(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.focus(); i.value = '/model'; i.form.requestSubmit(); return true; })()`;
  const onTerm = part => `(document.querySelector(${JSON.stringify(part)} + ' [role="tab"][data-tab="term"]') || {}).getAttribute && document.querySelector(${JSON.stringify(part)} + ' [role="tab"][data-tab="term"]').getAttribute('aria-selected') === 'true'`;
  const home = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject: onPlain });
  await home.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('#say-text') && !document.querySelector('.term-slot')");
  await home.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
  await home.js(send('#say-text'));
  await home.until(onTerm('[data-part="chat"]'), 20000);
  await until(home, '[data-part="chat"]');
  const fromHome = await shot(kit, home, 'phone-term-slash-home.png', '[data-part="chat"]', { inView: true });
  home.close();
  const sheet = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject: onPlain });
  await sheet.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"orb\"][data-orb=\"0\"]')");
  await sheet.js(`document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await sheet.until("!!document.querySelector('.sheet #tell-text')");
  await sheet.js(send('.sheet #tell-text'));
  await sheet.until(onTerm('.sheet'), 20000);
  await until(sheet, '.sheet');
  const fromSheet = await shot(kit, sheet, 'phone-term-slash-sheet.png', '.sheet', { inView: true });
  sheet.close();
  return [fromHome, fromSheet];
}

module.exports = async function phoneTerminal(kit) {
  routes(kit);
  const inject = [`(${standIns.toString()})(${JSON.stringify(COMPUTER)}, ${drawScreen.toString()});`];
  const shots = [...await home(kit, inject), ...await sheets(kit, inject), ...await slashed(kit, inject)];
  kit.write('phone-terminal.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: KEYBOARD_PX }, shots });
  return { shots };
};
