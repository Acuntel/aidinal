'use strict';
// The phone's Terminal tab as a real terminal (PT decisions 1 to 3, PX decision 4, PY decisions 2 to 7: only the
// terminal), rendered hidden (tools/render/harness.js) at a phone's 390 by 844:
//   phone-term-home.png      the home's main orb on Terminal, scrolled to it: the phone took the terminal's size, so
//                            the whole grid shows at 12 px, Claude Code's prompt and status line included; nothing but the
//                            terminal: no key, no box, no page box below; the + and the round microphone at its bottom
//                            right, 8 px apart, in the room it keeps clear under Claude Code's last line
//   phone-term-home-caret.png  the home's terminal tapped in: Claude Code's own inverse caret (it parks the cursor below
//                            its frame) gets the phone's blinking mint bar, and a patch hides its block, so one caret shows
//   phone-term-sheet.png     your own orb's sheet on Terminal: the whole grid under its tabs, down to the safe area; in its
//                            history, a web address wrapped at the phone's width is an anchor on each row opening the
//                            whole address, and a link marked with OSC 8 is one on its own words
//   phone-term-caret-on.png, phone-term-caret-off.png  the sheet's terminal after a tap: the caret just after "> " where
//                            Claude Code parks the hidden cursor, on, then off half a second later (it blinks in steps)
//   phone-term-keyboard.png  the home's terminal typed in (xterm's own text box focused) with the keyboard open (the
//                            visual viewport 336 px shorter): the card holds the visible part of the screen and the grid
//                            has fewer rows, Claude Code's input line and the microphone in sight above the keyboard
//   phone-term-sheet-keyboard.png  the same on the sheet
//   phone-term-selection.png a selection open in the sheet's terminal: the words frozen as an opaque snapshot under the
//                            system's own highlight (PZ decision 3), Copy all in the dock in place of the + and the microphone
//   phone-term-scrolled.png  the sheet's history scrolled up by a finger (a touch scroll gesture in the page): xterm
//                            follows the text layer on whole rows, and Jump to the newest line shows at the bottom right
//   phone-term-picker.png    /model's picker open in your own orb (the stream says it waits for a picker): no key at
//                            all, the + and the microphone gone, and the hint line under the terminal; a double tap on a
//                            choice is then made and the one post it makes is logged in phone-terminal.json
//   phone-term-picker-recording.png  the picker's wait while the microphone records (its pill and Stop set as
//                            web/phone-voice.js sets them; no microphone is asked for): the pill and Stop stay in sight
//   phone-term-picker-done.png  the picker answered: the hint goes, the + and the microphone come back
//   phone-term-keys-unread.png  the safety net: a key wait whose picker cannot be read from the screen (a sign-in) shows
//                            up, down, Enter and Esc at the terminal's foot, for that wait alone
//   phone-term-theirs.png    a teammate's orb: Plain only, no tabs, no terminal, no keys, no +, no microphone
//   phone-term-slash-home.png   /model sent from the home's box on Plain: the home switched to the main orb's Terminal by
//                            itself, which came into sight, took the phone's size and shows whole
//   phone-term-slash-sheet.png  the same from your own orb's sheet: the sheet shows that orb's Terminal, whole
// The terminal stream is played in the page by a stand-in (injected before the page's scripts): a replay at the
// computer's grid (with earlier output above it for your orb, so there is history to scroll), then, when the page posts
// the size it wants to the harness, the resize and Claude Code's redraw at that size, as the listener and Claude Code do;
// window.__render.picker(orb, on) opens /model's picker in it, with the stream's wait event, or closes it. Claude Code's
// cursor is hidden and parked as it leaves it: at the input line in your orb, below its frame (with its own inverse caret)
// in the main orb. The PY modules (web/phone-term-text.js, web/phone-term-pick.js, web/phone-term-look.js) load as
// phone.html loads them, with the viewport module and the + for files. The visual viewport is a stand-in, so the
// keyboard can open. The microphone is drawn by the page's own web/phone-voice.js and never pressed: no microphone is
// asked for. Every name, path and number here is made up; no real terminal runs and nothing leaves this computer.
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
  // Claude Code's input line: in the main orb its own inverse caret after "> " (the hidden cursor parked below the frame),
  // in your orb nothing drawn there (the hidden cursor parked just after "> ").
  const own = orb === 'main';
  const input = own ? ` ${paint(GRAY, '>')} ${E}7m ${E}27m` : ` ${paint(GRAY, '>')} `;
  const foot = picker ? pick : [...box([input], GRAY), paint(GRAY, '  ? for shortcuts')];
  const room = rows - foot.length;
  const body = top.length > room ? top.slice(top.length - room) : [...top, ...Array(room - top.length).fill('')];
  const park = picker || own ? `${E}${rows};1H` : `${E}${rows - 2};5H`;
  return `${E}?25l${[...body, ...foot].join('\r\n')}${park}`;
}

// Earlier output in your orb, above its screen in the replay, so its history can be scrolled by finger: the test lines,
// a web address long enough to wrap at the phone's width (xterm wraps it as the phone takes its size), and a link Claude
// Code marks with OSC 8 whose words are not its address.
const LINKS = Object.freeze({ wrapped: 'https://example.com/restomo/estimates/rooms/quantities?from=room-size&case=48', osc: 'https://example.com/docs/room-scan',
  label: 'the room scan guide' });
// The history ends with a screen's worth of empty rows, so a resize's clear (which erases rows and moves none into the
// scrollback) never reaches it, however many rows the phone's grid gains.
function earlier(orb, links, rows) {
  if (orb !== 'o1') return '';
  const lines = Array.from({ length: 48 }, (_, i) => `  \x1b[32m\u2713\x1b[0m rooms \u203a quantity from the room size, case ${i + 1}`);
  const osc = (url, words) => `\x1b]8;;${url}\x1b\\${words}\x1b]8;;\x1b\\`;
  return `${[...lines, `  Notes: ${links.wrapped}`, `  See ${osc(links.osc, links.label)}.`].join('\r\n')}${'\r\n'.repeat(rows + 1)}`;
}

// Injected before the page's scripts: the terminal stream and the visual viewport as stand-ins the screen drives.
function standIns(computer, draw, history) {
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
        this.emit('replay', { data: history(this.orb) + drawn(this.orb, g), running: true, startedAt: 1, ended: 0, cols: g.cols, rows: g.rows });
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
  // A key wait with no picker on screen (a sign-in, or a shape the phone cannot read): only the stream's wait event.
  window.__render.wait = (orb, w) => { const s = live.get(orb); if (!s) return false; s.emit('wait', { wait: w }); return true; };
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
// and on screen, Claude Code's input line, the + and the microphone in the dock at its foot, any key or Copy all showing,
// the line under it, the caret, whether the text layer's words sit on xterm's glyphs, and what else is on screen below.
const measure = part => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), at = el => el.getBoundingClientRect();
  const box = root && root.querySelector('.term-box'), rows = box ? [...box.querySelectorAll('.xterm-rows > div')] : [], dock = root && root.querySelector('.term-dock');
  if (!box || !rows.length || !dock) return null;
  const shown = el => { if (!el) return false; const r = at(el); return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden'; };
  const b = at(box), last = at(rows[rows.length - 1]), mic = dock.querySelector('.term-voice .voice-mic'), plus = dock.querySelector('.term-attach'), copy = dock.querySelector('.term-copy');
  const keys = [...root.querySelectorAll('.term-key')].filter(shown), keysClear = keys.every(k => at(k).top >= last.bottom - 1);
  const input = rows.map(r => r).reverse().find(r => /^\\s*[\\u2502]?\\s*>\\s*$/.test(r.textContent) || /^\\s*\\u2502 > /.test(r.textContent) || /^\\s*\\u276f /.test(r.textContent));
  const m = mic ? at(mic) : null, p = plus && shown(plus) ? at(plus) : null, area = box.querySelector('textarea.xterm-helper-textarea');
  const composer = document.querySelector('[data-part="composer"]'), tell = document.querySelector('.sheet .tell-bar'), note = root.querySelector('.term-note');
  const layer = box.querySelector('.term-text'), caret = layer && layer.querySelector('.term-caret'), patch = layer && layer.querySelector('.term-patch');
  // The text layer's words on xterm's glyphs: the left edge of the same character (a box corner, the prompt) in both.
  const charLeft = (el, ch) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(ch);
    if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().left; } } return null; };
  const lines = layer ? [...layer.querySelectorAll('.tt-row')] : [], top = layer && layer.style.getPropertyValue('--term-row') ? window.__termTop(layer, parseFloat(layer.style.getPropertyValue('--term-row'))) : 0;
  const drift = rows.map((r, i) => ['\\u256e', '\\u276f', '>', '\\u23bf'].map(ch => { const a = charLeft(r, ch), l = lines[top + i] ? charLeft(lines[top + i], ch) : null; return a === null || l === null ? null : Math.abs(a - l); })).flat().filter(x => x !== null);
  const ring = plus ? parseFloat(getComputedStyle(plus, '::before').width) : 0;
  return { rows: rows.length, font: parseFloat(getComputedStyle(box.querySelector('.xterm-rows')).fontSize), lastRow: rows[rows.length - 1].textContent.trim(),
    lastInBox: Math.round(last.bottom) <= Math.round(b.bottom) - 1, scrollsDown: box.scrollHeight > box.clientHeight + 2, scrollsSide: box.scrollWidth > box.clientWidth + 2,
    boxTop: Math.round(b.top), boxBottom: Math.round(b.bottom), boxRight: Math.round(b.right), view: window.visualViewport.height,
    mic: mic && shown(mic) ? { left: Math.round(m.left), top: Math.round(m.top), right: Math.round(m.right), bottom: Math.round(m.bottom), width: Math.round(m.width), round: getComputedStyle(mic).borderRadius } : null,
    plus: p ? { left: Math.round(p.left), right: Math.round(p.right), top: Math.round(p.top), bottom: Math.round(p.bottom), width: Math.round(p.width), height: Math.round(p.height), ring,
      label: plus.getAttribute('aria-label') } : null,
    copy: shown(copy), micClear: !m || m.top >= last.bottom - 1, plusClear: !p || p.top >= last.bottom - 1, keys: keys.map(k => k.dataset.key),
    keyHeight: keys.length ? Math.round(at(keys[0]).height) : 0, keysClear,
    input: input ? { text: input.textContent.trim().slice(0, 40), bottom: Math.round(at(input).bottom) } : null,
    note: note && !note.hidden ? note.textContent : '', layer: Boolean(layer), frozen: Boolean(layer && layer.classList.contains('is-frozen')),
    layerGround: layer ? getComputedStyle(layer).backgroundColor : '', drift: drift.length ? Math.max(...drift) : null, compared: drift.length,
    lines: lines.length, buffer: lines.length,
    caret: caret && shown(caret) ? { left: Math.round(at(caret).left), top: Math.round(at(caret).top), width: Math.round(at(caret).width), opacity: getComputedStyle(caret).opacity } : null,
    patch: Boolean(patch && shown(patch)), xtermCursor: root.querySelectorAll('.xterm-cursor').length,
    oldPad: Boolean(root.querySelector('.term-pad, .term-line, .term-keys')), typable: Boolean(area) && area.getAttribute('enterkeyhint') === 'send' && area.getAttribute('autocapitalize') === 'off',
    composer: composer ? shown(composer) : false, tell: tell ? shown(tell) : false, sizes: window.__render.sizes.slice(-1)[0] || null };
})()`;

function judge(kit, file, m, more = {}) {
  if (!m) { kit.fail(`${file}: the terminal, its rows or its dock are missing.`); return; }
  const why = [];
  if (!m.sizes || !m.sizes.cols || m.sizes.rows !== m.rows) why.push(`the grid drawn (${m.rows} rows) is not the size the phone asked for (${JSON.stringify(m.sizes)})`);
  if (Math.abs(m.font - PHONE_PX) > 0.01) why.push(`it is drawn at ${m.font} px, not ${PHONE_PX}`);
  if (!m.lastInBox || m.scrollsDown || m.scrollsSide) why.push('part of the grid is outside its box');
  const foot = more.picker && !more.unread ? /Esc to exit/ : /for shortcuts/;
  if (!more.scrolled && !foot.test(m.lastRow)) why.push(`its last row is ${JSON.stringify(m.lastRow)}, not Claude Code's ${more.picker ? 'picker hint' : 'status line'}`);
  if (m.oldPad) why.push('the key bar or the box is still there');
  if (!m.typable) why.push('xterm\'s own text box is not set to be typed in as a terminal (no capitals, Return marked send)');
  const keysWanted = more.unread ? ['up', 'down', 'enter', 'esc'] : [];
  if (JSON.stringify(m.keys) !== JSON.stringify(keysWanted)) why.push(`the keys showing are ${JSON.stringify(m.keys)}, not ${JSON.stringify(keysWanted)}`);
  if (more.unread && (m.keyHeight < 44 || !m.keysClear)) why.push(`the picker keys are not 44 px tall at the terminal's foot, clear of its screen (${m.keyHeight} px)`);
  if (!m.layer) why.push('the text layer is missing');
  if (!more.selection && (m.drift === null || m.drift > 1)) why.push(`the text layer's words are not on xterm's glyphs (drift ${m.drift} px over ${m.compared} characters)`);
  if (more.picker || more.selection) judgeGone(m, why, more); else judgeDock(m, why);
  if (m.mic && m.mic.bottom > m.view + 1) why.push(`the microphone ends at ${m.mic.bottom} px, below the visible ${m.view} px`);
  if (m.boxBottom > m.view + 1) why.push(`the terminal ends at ${m.boxBottom} px, below the visible ${m.view} px`);
  if (!more.picker && !more.scrolled && (!m.input || m.input.bottom > m.view)) why.push(`Claude Code's input line is not in sight (${JSON.stringify(m.input)})`);
  if (m.composer || m.tell) why.push('a page message box still shows under the terminal');
  if (more.rows && m.rows >= more.rows) why.push(`it has ${m.rows} rows with the keyboard open, not fewer than ${more.rows}`);
  if (more.inView && m.boxTop < 0) why.push(`its top is ${-m.boxTop} px above the screen: it did not come into sight`);
  if (more.note !== undefined && m.note !== more.note) why.push(`the line under it says ${JSON.stringify(m.note)}, not ${JSON.stringify(more.note)}`);
  if (m.xtermCursor) why.push('xterm draws a cursor of its own while Claude Code hides it');
  why.forEach(w => kit.fail(`${file}: ${w}. ${JSON.stringify(m)}`));
}

// The dock as it is most of the time: the + then the round microphone at the terminal's bottom right, 8 px apart, both
// in the room under Claude Code's last line, and no Copy all.
function judgeDock(m, why) {
  if (!m.mic) why.push('the microphone is missing');
  if (m.mic && (m.mic.width < 44 || m.mic.round !== '50%')) why.push(`the microphone is not a round button of 44 px at least (${JSON.stringify(m.mic)})`);
  if (m.mic && (m.boxRight - m.mic.right > 14 || m.boxBottom - m.mic.bottom > 14)) why.push(`the microphone is not at the terminal's bottom right (${JSON.stringify(m.mic)})`);
  if (!m.plus) why.push('the + is missing');
  if (m.plus && m.mic && Math.abs(m.mic.left - m.plus.right - 8) > 1) why.push(`the + is not 8 px left of the microphone (${JSON.stringify(m.plus)})`);
  if (m.plus && (m.plus.width < 44 || m.plus.height < 44 || Math.abs(m.plus.ring - 36) > 0.5)) why.push(`the + is not 36 px drawn in a 44 px hit area (${JSON.stringify(m.plus)})`);
  if (m.plus && m.plus.label !== 'Add a photo or file to the terminal') why.push(`the + is labelled ${JSON.stringify(m.plus.label)}`);
  if (!m.micClear || !m.plusClear) why.push('the dock covers part of Claude Code\'s screen');
  if (m.copy) why.push('Copy all shows with no selection open');
}

// While a key wait is up or a selection is open, the + and the microphone are gone; Copy all shows only for a selection.
function judgeGone(m, why, more) {
  if (m.plus || m.mic) why.push(`the + or the microphone shows (${JSON.stringify({ plus: m.plus, mic: m.mic })})`);
  if (Boolean(more.selection) !== m.copy) why.push(more.selection ? 'Copy all is missing while a selection is open' : 'Copy all shows during a key wait');
  if (more.selection && (!m.frozen || m.layerGround !== 'rgb(6, 10, 9)')) why.push(`the layer is not an opaque snapshot (${m.layerGround})`);
}

function pageErrors(kit, page, file) {
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

async function shot(kit, page, file, part, more) {
  await page.wait(SETTLE_MS);
  const m = await page.js(measure(part));
  await page.shot(file);
  judge(kit, file, m, more);
  pageErrors(kit, page, file);
  return { file, ...m };
}

const until = (page, part, foot = 'for shortcuts') => page.until(`(() => { const r = document.querySelector(${JSON.stringify(part)} + ' .xterm-rows'), s = window.__render.sizes.slice(-1)[0];
  return Boolean(r && s && s.cols && r.children.length === s.rows && r.textContent.includes(${JSON.stringify(foot)}) && document.querySelector(${JSON.stringify(part)} + ' .term-voice .voice-mic')
    && document.querySelector(${JSON.stringify(part)} + ' .term-text .tt-row')); })()`, 20000);
// Typing into the terminal as a person does: xterm's own text box takes the focus (a tap on the terminal gives it).
const typeIn = part => `(() => { const a = document.querySelector(${JSON.stringify(part)} + ' textarea.xterm-helper-textarea'); a.focus({ preventScroll: true }); return document.activeElement === a; })()`;
// A tap on a screen row of the terminal, as the page hears one: a click on the text layer at that row's middle.
const tapRow = (part, row) => `(() => { const l = document.querySelector(${JSON.stringify(part)} + ' .term-text'), h = parseFloat(l.style.getPropertyValue('--term-row')), r = l.getBoundingClientRect();
  const t = window.__termTop(l, h), y = r.top + (t + ${row}) * h - l.scrollTop + h / 2;
  l.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 40, clientY: y })); return y; })()`;
// The caret's blink: waits until its opacity is the one asked for (1 on, 0 off).
const caretAt = (part, opacity) => `(() => { const c = document.querySelector(${JSON.stringify(part)} + ' .term-caret.is-on'); return Boolean(c) && getComputedStyle(c).opacity === ${JSON.stringify(String(opacity))}; })()`;

async function home(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
  await until(page, '[data-part="chat"]');
  await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
  const whole = await shot(kit, page, 'phone-term-home.png', '[data-part="chat"]');
  await page.js(tapRow('[data-part="chat"]', 0));
  await page.until("document.activeElement && document.activeElement.classList.contains('xterm-helper-textarea')", 5000);
  await page.wait(SETTLE_MS);
  await page.until(caretAt('[data-part="chat"]', 1), 5000);
  const caret = { file: 'phone-term-home-caret.png', ...await page.js(measure('[data-part="chat"]')) };
  await page.shot('phone-term-home-caret.png');
  judge(kit, caret.file, caret, {});
  if (!caret.caret || !caret.patch) kit.fail(`phone-term-home-caret.png: Claude Code's inverse caret did not get the phone's bar and its patch: ${JSON.stringify(caret.caret)}.`);
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('[data-part="chat"] .xterm-rows'); return Boolean(s && s.rows < ${whole.rows || 999} && r && r.children.length === s.rows); })()`, 20000);
  const typing = await shot(kit, page, 'phone-term-keyboard.png', '[data-part="chat"]', { rows: whole.rows });
  page.close();
  return [whole, caret, typing];
}

// A picture of the sheet's caret in one half of its blink (opacity 1 on, 0 off), taken the moment it gets there.
async function caretShot(kit, page, file, opacity) {
  await page.until(caretAt('.sheet', opacity), 5000);
  const m = await page.js(measure('.sheet'));
  await page.shot(file);
  judge(kit, file, m, {});
  return { file, ...m };
}

// The sheet's terminal tapped in: the caret just after "> ", on, then off half a second later.
async function blink(kit, page) {
  await page.js(tapRow('.sheet', 0));
  await page.until("document.activeElement && document.activeElement.classList.contains('xterm-helper-textarea')", 5000);
  await page.wait(SETTLE_MS);
  const on = await caretShot(kit, page, 'phone-term-caret-on.png', 1);
  const off = await caretShot(kit, page, 'phone-term-caret-off.png', 0);
  const where = await page.js(`(() => { const l = document.querySelector('.sheet .term-text'), rows = [...document.querySelectorAll('.sheet .xterm-rows > div')];
    const input = rows.reverse().find(r => /\\u2502 > /.test(r.textContent)); if (!input) return null; const w = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf('>'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const g = r.getBoundingClientRect(); return { left: g.left, top: g.top, width: g.width }; } } return null; })()`);
  const expected = where ? Math.round(where.left + 2 * where.width) : null;
  if (!on.caret || on.caret.opacity !== '1' || on.patch) kit.fail(`phone-term-caret-on.png: the caret is not on, alone, after a tap: ${JSON.stringify(on.caret)}.`);
  if (on.caret && (expected === null || Math.abs(on.caret.left - expected) > 1)) kit.fail(`phone-term-caret-on.png: the caret is at ${on.caret.left}, not just after "> " at ${expected}.`);
  if (!off.caret || off.caret.opacity !== '0') kit.fail(`phone-term-caret-off.png: the caret did not blink off: ${JSON.stringify(off.caret)}.`);
  return [on, off];
}

// A selection open in the sheet's terminal: four lines of its words, as a long-press and a drag give.
async function selected(kit, page) {
  await page.js(`(() => { const rows = [...document.querySelectorAll('.sheet .term-text .tt-row')].filter(r => r.textContent.trim()); const pick = rows.slice(-9, -5);
    const r = document.createRange(); r.setStart(pick[0].firstChild || pick[0], 0); r.setEndAfter(pick[pick.length - 1]); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`);
  await page.until("document.querySelector('.sheet .term-view.selecting') && document.querySelector('.sheet .term-text.is-frozen')", 5000);
  const open = await shot(kit, page, 'phone-term-selection.png', '.sheet', { selection: true });
  await page.js('getSelection().removeAllRanges(); true');
  await page.until("!document.querySelector('.sheet .term-view.selecting')", 5000);
  return open;
}

// A finger scrolls the history up: touch events played into the hidden page through its own debugger protocol (a press,
// a drag down of 240 px in ten steps, a lift), so the browser scrolls the text layer as a finger does; nothing reaches
// the computer's own input. Then Jump to the newest line takes it back down.
async function fingerScroll(kit, page) {
  const at = await page.js("(() => { const r = document.querySelector('.sheet .term-text').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 3) }; })()");
  const dbg = page.win.webContents.debugger, touch = (type, y) => dbg.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: at.x, y }] });
  let how = 'touch';
  try {
    if (!dbg.isAttached()) dbg.attach('1.3');
    await touch('touchStart', at.y);
    for (let i = 1; i <= 10; i += 1) await touch('touchMove', at.y + i * 24);
    await touch('touchEnd', null);
  } catch (e) { how = `not run: ${e.message}`; kit.fail(`phone-term-scrolled.png: the touch scroll could not be played (${e.message}).`); }
  if (dbg.isAttached()) dbg.detach();
  await page.wait(900);
  const state = await page.js(`(() => { const l = document.querySelector('.sheet .term-text'), h = parseFloat(l.style.getPropertyValue('--term-row')), j = document.querySelector('.sheet .term-box .jump');
    const max = l.scrollHeight - l.clientHeight; return { scrollTop: l.scrollTop, max, row: h, onRow: Math.abs(l.scrollTop / h - Math.round(l.scrollTop / h)) < 0.02,
      jump: Boolean(j && j.classList.contains('is-on')), first: (document.querySelector('.sheet .xterm-rows > div') || {}).textContent || '' }; })()`);
  const up = await shot(kit, page, 'phone-term-scrolled.png', '.sheet', { scrolled: true });
  if (!(state.scrollTop < state.max - state.row) || !state.jump || !state.onRow) kit.fail(`phone-term-scrolled.png: the history did not scroll up by finger onto whole rows with Jump to the newest line shown: ${JSON.stringify(state)}.`);
  await page.js("document.querySelector('.sheet .term-box .jump').click(); true");
  await page.until("(() => { const l = document.querySelector('.sheet .term-text'); return l.scrollHeight - l.clientHeight - l.scrollTop < 2; })()", 5000);
  return { ...up, how, scroll: state };
}

async function sheets(kit, inject) {
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 2");
  await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await until(page, '.sheet');
  const whole = await shot(kit, page, 'phone-term-sheet.png', '.sheet');
  const links = await linked(kit, page);
  const caret = await blink(kit, page);
  if (!await page.js(typeIn('.sheet'))) kit.fail('phone-term-sheet-keyboard.png: xterm\'s own text box did not take the focus.');
  await page.js(`window.__keyboard(${KEYBOARD_PX}); true`);
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.rows < ${whole.rows || 999} && r && r.children.length === s.rows); })()`, 20000);
  const typing = await shot(kit, page, 'phone-term-sheet-keyboard.png', '.sheet', { rows: whole.rows });
  await page.js(`window.__keyboard(0); document.activeElement.blur(); true`);
  // the whole screen drawn again at the taller grid (its welcome box back at the top), so the selection holds it
  await page.until(`(() => { const s = window.__render.sizes.slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.rows === ${whole.rows || 0} && r && r.children.length === s.rows
    && r.textContent.includes('Welcome to Claude Code') && r.textContent.includes('for shortcuts')); })()`, 20000);
  await page.wait(SETTLE_MS);
  const selection = await selected(kit, page);
  const scrolled = await fingerScroll(kit, page);
  const picker = await picked(kit, page);
  await page.js(`document.querySelector('.sheet [data-act="close"]').click(); true`);
  await page.until('!document.querySelector(".sheet")');
  await page.js(`document.querySelector('[data-act="orb"][data-orb="1"]').click(); true`);
  await page.until("!!document.querySelector('.sheet .sheet-meta')");
  await page.wait(SETTLE_MS);
  await page.shot('phone-term-theirs.png');
  const theirs = await page.js("({ parts: document.querySelectorAll('.sheet [role=\"tablist\"], .sheet .term-slot, .sheet .term-box, .sheet .term-dock, .sheet .voice-mic, .sheet .term-pick, .sheet .term-attach, .sheet .term-text, .sheet [data-act=\"tell\"]').length, "
    + "owner: (document.querySelector('.sheet .sheet-meta .owner') || {}).textContent || '' })");
  if (theirs.parts !== 0 || theirs.owner !== 'Brady') kit.fail(`phone-term-theirs.png: a teammate's orb shows Plain only, with no tabs, terminal, keys, + or box: ${JSON.stringify(theirs)}.`);
  page.close();
  return [{ ...whole, links }, ...caret, typing, selection, scrolled, ...picker, { file: 'phone-term-theirs.png', ...theirs }];
}

// The links in the sheet's history: the long address wrapped at the phone's width is an anchor on each of its rows,
// each opening the whole address; the OSC 8 link is one on its own words; every one opens in a page of its own.
async function linked(kit, page) {
  const got = await page.js(`(() => [...document.querySelectorAll('.sheet .term-text a.tt-link')].map(a => ({ href: a.href, text: a.textContent, target: a.target,
    row: [...a.closest('.tt-lines').children].indexOf(a.closest('.tt-row')) })))()`);
  const wrapped = got.filter(a => a.href === LINKS.wrapped), osc = got.filter(a => a.href === LINKS.osc);
  const rows = new Set(wrapped.map(a => a.row));
  const why = [];
  if (wrapped.length < 2 || rows.size !== wrapped.length || wrapped.map(a => a.text).join('') !== LINKS.wrapped) why.push('the wrapped address is not an anchor on each of its rows, each opening the whole address');
  if (osc.length !== 1 || osc[0].text !== LINKS.label) why.push('the OSC 8 link is not one anchor on its own words');
  if (got.some(a => a.target !== '_blank') || got.length !== wrapped.length + osc.length) why.push('an anchor does not open in a page of its own, or one is not ours');
  why.forEach(w => kit.fail(`phone-term-sheet.png: ${w}: ${JSON.stringify(got)}.`));
  return got;
}

const HINT = 'Tap a choice to pick it, or swipe right to close it.';
// /model's picker opens in your own orb: no key at all, the hint under the terminal; a tap on Sonnet (one below the
// pointer on Opus) posts Down then Enter in one post; answered, the hint goes and the dock comes back.
async function picked(kit, page) {
  await page.js("window.__render.picker('o1', true)");
  await page.until("(() => { const v = document.querySelector('.sheet .term-view'); return Boolean(v && v.classList.contains('waits') && document.querySelector('.sheet .xterm-rows').textContent.includes('Esc to exit')); })()", 20000);
  const open = await shot(kit, page, 'phone-term-picker.png', '.sheet', { picker: true, note: HINT });
  await page.js('document.activeElement && document.activeElement.blur(); true');
  const before = await page.js('window.__render.keys.length');
  // a double tap on Sonnet, as a quick finger or a retry on a slow link makes: one answer goes
  await page.js(`(() => { const rows = [...document.querySelectorAll('.sheet .xterm-rows > div')]; const i = rows.findIndex(r => /3\\. Sonnet/.test(r.textContent));
    const l = document.querySelector('.sheet .term-text'), r = rows[i].getBoundingClientRect(), tap = () => l.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 60, clientY: r.top + r.height / 2 }));
    tap(); tap(); return i; })()`);
  await page.until(`window.__render.keys.length > ${before}`, 5000);
  await page.wait(SETTLE_MS);
  const posted = await page.js(`window.__render.keys.slice(${before})`);
  const focused = await page.js("document.activeElement && document.activeElement.classList.contains('xterm-helper-textarea')");
  if (JSON.stringify(posted.map(k => k.d)) !== JSON.stringify(['\x1b[B\r']) || focused) kit.fail(`phone-term-picker.png: a double tap on Sonnet should post Down then Enter once, in one post, and leave the keyboard down: ${JSON.stringify({ posted, focused })}.`);
  const recording = await recorded(kit, page);
  await page.js("window.__render.picker('o1', false)");
  await page.until("(() => { const v = document.querySelector('.sheet .term-view'); return Boolean(v && !v.classList.contains('waits') && document.querySelector('.sheet .xterm-rows').textContent.includes('for shortcuts')); })()", 20000);
  const done = await shot(kit, page, 'phone-term-picker-done.png', '.sheet', { note: '' });
  return [{ ...open, tapped: 'Sonnet twice', posted }, recording, done, await unread(kit, page)];
}

// A key wait that comes while the microphone records: its pill and Stop stay in sight, so it can be seen and stopped.
// No microphone is asked for: web/phone-voice.js's own pill, Stop and microphone are set as it sets them while it
// records, and put back after.
async function recorded(kit, page) {
  const as = on => `(() => { const v = document.querySelector('.sheet .term-voice'); const pill = v.querySelector('.voice-pill'), stop = v.querySelector('.voice-stop'), mic = v.querySelector('.voice-mic');
    pill.hidden = ${on ? 'false' : 'true'}; stop.hidden = ${on ? 'false' : 'true'}; mic.hidden = ${on ? 'true' : 'false'}; pill.setAttribute('data-phase', '${on ? 'recording' : 'idle'}'); return true; })()`;
  await page.js(as(true));
  await page.wait(SETTLE_MS);
  await page.shot('phone-term-picker-recording.png');
  const m = await page.js(`(() => { const shown = el => Boolean(el) && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none';
    const v = document.querySelector('.sheet .term-view'), dock = v.querySelector('.term-dock'), r = el => { const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; };
    return { waits: v.classList.contains('waits'), pill: shown(dock.querySelector('.voice-pill')), stop: shown(dock.querySelector('.voice-stop')), plus: shown(dock.querySelector('.term-attach')),
      keys: [...v.querySelectorAll('.term-key')].filter(shown).length, stopAt: shown(dock.querySelector('.voice-stop')) ? r(dock.querySelector('.voice-stop')) : null, view: window.visualViewport.height }; })()`);
  if (!m.waits || !m.pill || !m.stop || m.plus || m.keys || (m.stopAt && m.stopAt.bottom > m.view)) kit.fail(`phone-term-picker-recording.png: a recording during a key wait should keep its pill and Stop in sight, with no + and no keys: ${JSON.stringify(m)}.`);
  await page.js(as(false));
  pageErrors(kit, page, 'phone-term-picker-recording.png');
  return { file: 'phone-term-picker-recording.png', ...m };
}

// The safety net: a key wait whose picker cannot be read from the screen (here a sign-in) shows up, down, Enter and Esc
// at the terminal's foot, a moment after it begins, and only for that wait.
async function unread(kit, page) {
  await page.js("window.__render.wait('o1', 'auth')");
  await page.until("(() => { const p = document.querySelector('.sheet .term-frame > .term-pick'); return Boolean(p && !p.hidden); })()", 5000);
  const m = await shot(kit, page, 'phone-term-keys-unread.png', '.sheet', { picker: true, unread: true, note: '' });
  await page.js("window.__render.wait('o1', '')");
  await page.until("(() => { const p = document.querySelector('.sheet .term-frame > .term-pick'); return Boolean(p && p.hidden); })()", 5000);
  return m;
}

// A slash command sent from Plain (PT decision 5): the page switches to that orb's Terminal by itself, with no tap on
// it, and the terminal comes into sight and takes the phone's size, so the picker it opens shows whole.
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

// The first line of the screen a layer resting on whole rows shows (its scroll position is in device pixels, so it is
// rounded to the nearest row).
const TERM_TOP = 'window.__termTop = (l, h) => Math.round(l.scrollTop / h);';

module.exports = async function phoneTerminal(kit) {
  routes(kit);
  const history = `orb => (${earlier.toString()})(orb, ${JSON.stringify(LINKS)}, ${COMPUTER.o1.rows})`;
  const inject = [TERM_TOP, `(${standIns.toString()})(${JSON.stringify(COMPUTER)}, ${drawScreen.toString()}, ${history});`];
  const shots = [...await home(kit, inject), ...await sheets(kit, inject), ...await slashed(kit, inject)];
  kit.write('phone-terminal.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: KEYBOARD_PX }, shots });
  return { shots };
};
module.exports.earlier = earlier;   // for test/pz-int.test.js
