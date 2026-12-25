'use strict';
// Made-up stand-ins for the phone terminal on a touch screen (test/tc-term-crop.test.js, test/tc-term-view.test.js,
// test/pz-term-mic.test.js): an xterm whose screen the test shows whole (Claude Code 2.1.358's real screens from
// test/fixtures/phone/cc-2.1.358-screens.js, or a made-up one in their shape at any grid) and that a resize really
// resizes; a laid-out page in fractional px (the view's height, the frame's and the box's CSS numbers, Covort's box's and
// a note's heights), so the room and the claims can be checked; and stand-ins for Covort's own box, its typing line and
// its status line (TC contracts C7, C8 and C13, built by the other lanes), set as globals before web/phone-term.js loads,
// each recording what the view asked of it; and an iPhone's window (390 by 844) with a visual viewport the view hears,
// which a keyboard of px makes shorter (TD). Nothing is drawn, typed or sent.
const { pzDoc, pzWin, settle, FakeEvent } = require('./pz-term-fakes');
const { SCREENS, bufferLine, NBSP } = require('./cc-2.1.358-screens');

const CELL = 7.2, ROWPX = 13.44;
const RULE = n => '\u2500'.repeat(n);
const STATUS = '  Sonnet 5  12.4k tokens  $0.42';
const MODE = '  \u23f5\u23f5 bypass permissions on';
// The box's CSS numbers on a touch screen (TC decision 6), as getComputedStyle gives them.
const CSS = Object.freeze({
  'term-frame': { borderTopWidth: '1px', borderBottomWidth: '1px', paddingTop: '0px', paddingBottom: '8px' },
  'term-box': { paddingTop: '10px', paddingBottom: '6px', paddingLeft: '1px', paddingRight: '1px' },
  'term-compose': { marginTop: '2px', minHeight: '48px' },
  'term-status': { marginTop: '6px', height: '16px' },
});
const styleFor = el => {
  const cls = el && el.classList ? Object.keys(CSS).find(c => el.classList.contains(c)) : null;
  return cls ? { ...CSS[cls] } : {};
};

/**
 * A Claude Code 2.1.358 screen at any grid, as tools/render/term-sample.js draws it: the transcript at the top, blank
 * rows, then the foot at the last rows: the top rule, the prompt row (U+00A0 after the mark), the bottom rule, the status
 * row and the mode line, with extra rows after them when asked (a notification, a wrapped bypass line).
 * @param {{cols: number, rows: number, words?: string, extra?: string[], transcript?: string[], bottomFree?: number}} o
 * @returns {string[]}
 */
function ccScreen(o) {
  const cols = o.cols, rows = o.rows, foot = [RULE(cols), `\u276f${NBSP}${o.words || ''}`, RULE(cols), STATUS, MODE, ...(o.extra || [])];
  const top = (o.transcript || ['\u25cf The estimate is on step 4 of 7.', '', '  Worked for 2m 13s']).slice(0, Math.max(0, rows - foot.length));
  return [...top, ...Array(Math.max(0, rows - foot.length - top.length)).fill(''), ...foot].map(l => (l + ' '.repeat(cols)).slice(0, Math.max(cols, [...l].length)));
}

function emitter() {
  const fns = [];
  const on = fn => { fns.push(fn); return { dispose: () => { const i = fns.indexOf(fn); if (i >= 0) fns.splice(i, 1); } }; };
  on.fire = v => fns.slice().forEach(f => f(v));
  return on;
}

/**
 * A made-up xterm with a normal and an alternate buffer the test fills whole with show(), resized for real by resize().
 * @param {{cols?: number, rows?: number}} [o]
 * @param {object} [into] the object to make it on (a made-up Terminal's own instance)
 */
function screenTerm(o = {}, into = {}) {
  const make = type => ({ type, lines: [], baseY: 0, viewportY: 0, cursorX: 0, cursorY: 0, get length() { return this.lines.length; }, getLine(i) { return this.lines[i]; } });
  const normal = make('normal'), alternate = make('alternate');
  let active = normal;
  const t = Object.assign(into, {
    cols: o.cols || 46, rows: o.rows || 34, options: { fontSize: 12, fontFamily: 'Consolas, monospace', scrollback: 2000 }, modes: { applicationCursorKeysMode: false },
    onRender: emitter(), onWriteParsed: emitter(), onScroll: emitter(), onResize: emitter(),
    buffer: { get active() { return active; }, normal, alternate, onBufferChange: emitter() },
    scrollToLine(n) { active.viewportY = Math.max(0, Math.min(n, active.baseY)); },
  });
  const fill = b => { while (b.lines.length < t.rows) b.lines.push(bufferLine('', [], t.cols)); b.baseY = Math.max(0, b.lines.length - t.rows); b.viewportY = b.baseY; };
  [normal, alternate].forEach(fill);
  /**
   * Shows a whole screen: lines (strings) or a real screen's name; history: lines above it (the normal shape only).
   * @param {string|string[]} what
   * @param {{alternate?: boolean, history?: string[], dim?: object, cursor?: {x: number, y: number}}} [s]
   */
  t.show = (what, s = {}) => {
    const real = typeof what === 'string' ? SCREENS[what] : null, lines = real ? real.lines : what, dim = real ? real.dim : (s.dim || {});
    const alt = s.alternate !== undefined ? s.alternate : real ? real.type === 'alternate' : true, b = alt ? alternate : normal;
    const screen = lines.slice(-t.rows).map((l, r) => bufferLine(l, dim[r] || [], t.cols));
    b.lines = [...(alt ? [] : (s.history || []).map(l => bufferLine(l, [], t.cols))), ...Array(Math.max(0, t.rows - screen.length)).fill(0).map(() => bufferLine('', [], t.cols)), ...screen];
    b.baseY = b.lines.length - t.rows; b.viewportY = b.baseY;
    const c = s.cursor || (real ? real.cursor : { x: 2, y: t.rows - 4 });
    b.cursorX = c.x; b.cursorY = c.y;
    const changed = active !== b;
    active = b;
    if (changed) t.buffer.onBufferChange.fire(b);
    t.onWriteParsed.fire();
  };
  t.resize = (c, r) => {
    t.cols = c; t.rows = r;
    [normal, alternate].forEach(b => { b.lines = b.type === 'alternate' ? b.lines.slice(-r) : b.lines; fill(b); });
    t.onResize.fire({ cols: c, rows: r });
  };
  return t;
}

/**
 * The crop on its own (web/phone-term-crop.js) over a made-up terminal, a text layer stand-in and a box laid out with a
 * room of roomRows rows and the grid's rows drawn.
 * @param {{screen?: string|string[], rows?: number, cols?: number, roomRows?: number, holds?: boolean, steady?: boolean, orb?: string}} [o]
 */
function cropRig(o = {}) {
  const crop = require('../../../web/phone-term-crop.js');
  const reader = require('../../../web/phone-term-box.js');
  const picker = require('../../../web/phone-term-pick.js');
  const doc = pzDoc(), w = pzWin(), term = screenTerm({ cols: o.cols || 46, rows: o.rows || 34 });
  const view = doc.createElement('div'), boxEl = doc.createElement('div'), screen = doc.createElement('div'), layer = doc.createElement('div');
  view.className = 'term-view'; boxEl.className = 'term-box'; screen.className = 'term-screen';
  boxEl.append(screen);
  view.append(boxEl);
  doc.body.append(view);
  const state = { pitch: ROWPX, scrollTop: 0, holds: false, phoneHolds: o.holds !== false, steady: o.steady !== false, wait: '', recording: false, roomRows: o.roomRows || 29 };
  const pad = { top: 10, bottom: 6 };
  Object.defineProperty(boxEl, 'clientHeight', { get: () => pad.top + state.roomRows * state.pitch + pad.bottom });
  Object.defineProperty(boxEl, 'scrollHeight', { get: () => pad.top + term.rows * state.pitch + pad.bottom });
  w.win.getComputedStyle = el => styleFor(el);
  const cuts = [], placed = [], seen = { reads: [], screen: [], reserve: [], target: 0 };
  const text = { el: layer, pitch: () => state.pitch, scrollTop: () => state.scrollTop, cut: line => cuts.push(line), holds: () => state.holds,
    onPlace(fn) { placed.push(fn); return () => { placed.splice(placed.indexOf(fn), 1); }; } };
  if (o.screen) term.show(o.screen);
  const c = crop.createCrop({ win: w.win, doc, term, text, boxEl, screen, view, orb: o.orb || 'o1', reader, picker, wait: () => state.wait, steady: () => state.steady,
    holds: () => state.phoneHolds, recording: () => state.recording, onRead: r => seen.reads.push(r), onScreenWait: s => seen.screen.push(s), onReserve: n => seen.reserve.push(n), onTarget: () => { seen.target += 1; } });
  const place = () => placed.slice().forEach(fn => fn());
  return { crop, c, doc, w, term, text, view, boxEl, screen, state, cuts, seen, place, cover: () => screen.querySelector('.term-crop') };
}

// ---------- the view on a touch screen ----------

const calls = [];
const note = (who, what, ...args) => calls.push({ who, what, args });

// Covort's own box (C7): the markup the view mounts, recording each call.
const StandInCompose = Object.freeze({
  createTermCompose(o) {
    const doc = o.doc, el = doc.createElement('div'), area = doc.createElement('textarea'), attach = doc.createElement('button'), voiceWrap = doc.createElement('div');
    const voice = doc.createElement('textarea'), send = doc.createElement('button');
    el.className = 'term-compose'; area.className = 'term-compose-box'; attach.className = 'attach'; voiceWrap.className = 'term-compose-voice'; send.className = 'send';
    voice.className = 'term-voice-box vh';
    voice.id = `term-voice-${o.orb}`;
    voice.setAttribute('data-voice', 'term');
    attach.setAttribute('data-attach', '');
    attach.setAttribute('data-attach-into', 'term');
    attach.setAttribute('data-orb', o.orb);
    voiceWrap.append(voice);
    el.append(area, attach, voiceWrap, send);
    el.rect = { left: 0, top: 0, width: 300, height: 48, right: 300, bottom: 48 };
    const made = { el, area, attach, voice, send, opts: o,
      setOwn: t => note('compose', 'setOwn', t), setMenu: i => note('compose', 'setMenu', i), setWait: (on, saved) => note('compose', 'setWait', on, saved),
      relayout: () => note('compose', 'relayout'), stop: () => note('compose', 'stop') };
    StandInCompose.made.push(made);
    return made;
  },
  made: [],
});

// Covort's typing line (C8): it types into the box's text area and records what the view tells it.
const StandInField = Object.freeze({
  createTermField(o) {
    const f = {
      opts: o, el: o.compose.el, area: o.compose.area, waits: [], reads: [], rows: [], kept: [], draft: '', steadyNow: true, busyNow: false,
      focus: opts => { o.compose.area.focus(opts); note('field', 'focus', opts); },
      focused: () => o.doc.activeElement === o.compose.area,
      words: () => f.draft,
      put: w => { f.draft = w; note('field', 'put', w); },
      insert: w => { f.draft = f.draft ? `${f.draft} ${w}` : w; note('field', 'insert', w); },
      setWait: w => { f.waits.push(w); note('field', 'setWait', w); },
      told: () => note('field', 'told'),
      refresh: r => { f.reads.push(r); },
      tapRow: r => { f.rows.push(r); note('field', 'tapRow', r); },
      tapName: n => note('field', 'tapName', n),
      sendNow: () => note('field', 'sendNow'),
      steady: () => f.steadyNow,
      busy: () => f.busyNow,
      finish: () => { note('field', 'finish'); return Promise.resolve(); },
      stop: () => note('field', 'stop'),
    };
    StandInField.made.push(f);
    return f;
  },
  busy: () => StandInField.made.some(f => f.busyNow),
  keepDock(el) { const hold = e => e.preventDefault(); ['pointerdown', 'mousedown'].forEach(n => el.addEventListener(n, hold)); return () => {}; },
  watchVoice(voice, onEnd, win) {
    const MO = win && win.MutationObserver;
    if (!MO) return () => {};
    let away = voice.classList.contains('voice-away');
    const seen = new MO(() => { const now = voice.classList.contains('voice-away'); if (away && !now) onEnd(); away = now; });
    seen.observe(voice, { attributes: true, attributeFilter: ['class'] });
    return () => seen.disconnect();
  },
  made: [],
});

// Covort's status line (C13): its element and what it was told.
const StandInStatus = Object.freeze({
  createTermStatus(o) {
    const el = o.doc.createElement('p');
    el.className = 'term-status';
    const s = { el, sets: [], stales: [], set: x => s.sets.push(x), stale: on => s.stales.push(on), stop: () => note('status', 'stop') };
    StandInStatus.made.push(s);
    return s;
  },
  made: [],
});

/** Puts the three stand-ins on globalThis, where web/phone-term.js's loader finds them before any file. */
function installStandIns() {
  Object.assign(globalThis, { AidinalPhoneTermCompose: StandInCompose, AidinalPhoneTermField: StandInField, AidinalPhoneTermStatus: StandInStatus });
}
const resetStandIns = () => { [StandInCompose, StandInField, StandInStatus].forEach(m => m.made.splice(0)); calls.splice(0); };

/**
 * A whole terminal view (web/phone-term.js) on the made-up page with a touch screen (coarse: false for a paired
 * computer): the real text layer, crop, readers and sizes, the stand-ins for Covort's box, typing line and status line,
 * a made-up xterm the test shows screens on, the stream a stand-in the test fires, and a page laid out in px.
 * @param {{coarse?: boolean, viewHeight?: number, width?: number, line?: string, orb?: string, noBuffer?: boolean, termMod?: object, roundScreen?: boolean}} [o] termMod: the view
 *   module to use (a copy loaded on its own), else web/phone-term.js; roundScreen: xterm's screen drawn in whole px
 */
async function tcViewRig(o = {}) {
  const termMod = o.termMod || require('../../../web/phone-term.js');
  const doc = pzDoc(), w = pzWin(), sources = [], terms = [];
  class Source {
    constructor(url) { this.url = url; this.readyState = 0; this.handlers = {}; this.closed = false; sources.push(this); }
    addEventListener(name, fn) { this.handlers[name] = [...(this.handlers[name] || []), fn]; }
    close() { this.readyState = 2; this.closed = true; }
    fire(name, data) { (this.handlers[name] || []).forEach(fn => fn({ data: JSON.stringify(data) })); }
  }
  const lay = { viewHeight: o.viewHeight || 612.4, width: o.width || 360, compose: 48, note: 0 };
  class Terminal {
    constructor(opts) {
      screenTerm({ cols: opts.cols, rows: opts.rows }, this);
      this.opts = opts;
      this.options = { ...this.options, fontSize: opts.fontSize };
      terms.push(this);
    }
    open(el) {
      const x = doc.createElement('div'), shown = doc.createElement('div'), area = doc.createElement('textarea');
      if (o.noBuffer) delete this.buffer;
      x.className = 'xterm'; shown.className = 'xterm-screen';
      // xterm draws its screen in whole px (roundScreen), so a row measured from it drifts with the row count
      const high = () => (o.roundScreen ? Math.round(this.rows * ROWPX) : this.rows * ROWPX);
      Object.defineProperty(shown, 'rect', { get: () => ({ left: 0, top: 0, width: this.cols * CELL, height: high(), right: this.cols * CELL, bottom: high() }) });
      x.append(shown, area);
      el.append(x);
      Object.assign(this, { el, area, shown });
    }
    onData(fn) { this.type = fn; }
    focus() { this.focused = (this.focused || 0) + 1; }
    hasSelection() { return false; }
    write() {}
    reset() {}
    dispose() { this.disposed = true; }
  }
  const store = new Map();
  // An iPhone's window and its visual viewport (TD): 390 by 844 upright, the visual viewport the window's height until a
  // keyboard takes some of it; the view hears its resize, as it does on a phone.
  const heard = {};
  const vv = { height: 844, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1,
    addEventListener(n, fn) { heard[n] = [...(heard[n] || []), fn]; }, removeEventListener(n, fn) { heard[n] = (heard[n] || []).filter(f => f !== fn); },
    fire(n) { (heard[n] || []).slice().forEach(fn => fn({ type: n })); } };
  Object.assign(w.win, { Terminal, EventSource: Source, getComputedStyle: el => styleFor(el), addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, val) => store.set(k, String(val)) },
    matchMedia: q => ({ matches: q === '(pointer: coarse)' && o.coarse !== false, media: q }), innerWidth: 390, innerHeight: 844, visualViewport: vv, document: doc });
  const v = termMod.createTermView({ win: w.win, doc, orb: o.orb || 'o1', main: o.orb === 'main', line: o.line });
  const q = sel => v.el.querySelector(sel);
  // The page's layout: the view's height from its parent, the box's room what the frame leaves it.
  const box = q('.term-box'), coarse = Boolean(q('.term-compose'));
  v.el.getBoundingClientRect = () => ({ left: 0, top: 0, width: lay.width, height: lay.viewHeight, right: lay.width, bottom: lay.viewHeight });
  const fixedPx = coarse ? 1 + 8 + 1 + 2 + 6 + 16 : 2;
  Object.defineProperty(box, 'clientHeight', { get: () => Math.round(lay.viewHeight - fixedPx - (coarse ? lay.compose : 0) - lay.note) });
  Object.defineProperty(box, 'clientWidth', { get: () => lay.width - (coarse ? 18 : 2) });
  Object.defineProperty(box, 'scrollHeight', { get: () => { const t = terms[0]; return Math.max(box.clientHeight, 16 + (t ? t.rows * ROWPX : 0)); } });
  const slot = doc.createElement('div');
  doc.body.append(slot);
  v.mount(slot);
  await settle();
  const t = terms[0];
  const sizePosts = () => w.posts.filter(p => p.url.endsWith('/size'));
  const keyPosts = () => w.posts.filter(p => p.url.endsWith('/keys'));
  const answerAll = async (status = 200) => { for (let i = 0; i < 4; i++) { await settle(); w.posts.filter(p => !p.done).forEach(p => { p.done = true; p.answer(status); }); } await settle(); };
  // The computer takes the grid the phone asked for (the stream's resize), and Claude Code draws at it.
  const take = async (screen = null) => {
    w.pass(200);
    await answerAll();
    const last = sizePosts().at(-1);
    if (last) sources[0].fire('resize', { cols: last.body.cols, rows: last.body.rows });
    if (screen) t.show(typeof screen === 'function' ? screen(t.cols, t.rows) : screen);
    w.frame(4);
  };
  views.push(v);
  // A keyboard of px: the visual viewport that much shorter than the window, and the view what the page then gives it
  // (px less the 4 px the sheet's foot gives back while the keyboard is open, phone.html:401), or view when given; the
  // visual viewport's resize follows, as on a phone.
  const rest = lay.viewHeight;
  const keyboard = (px, view) => {
    vv.height = w.win.innerHeight - px;
    const open = vv.height < w.win.innerHeight * 0.8;
    lay.viewHeight = view !== undefined ? view : rest - px + (px && open ? 4 : 0);
    vv.fire('resize');
  };
  return { doc, w, v, t, q, sources, slot, lay, box, sizePosts, keyPosts, answerAll, take, vv, keyboard,
    compose: StandInCompose.made.at(-1), field: () => StandInField.made.at(-1), status: StandInStatus.made.at(-1),
    replay: (x = {}) => { sources.at(-1).fire('replay', { data: '', running: true, cols: t.cols, rows: t.rows, ...x }); w.frame(4); } };
}
const views = [];
const stopViews = () => { views.splice(0).forEach(v => v.stop()); };

module.exports = { ccScreen, screenTerm, cropRig, tcViewRig, stopViews, installStandIns, resetStandIns, StandInCompose, StandInField, StandInStatus, calls,
  styleFor, CSS, CELL, ROWPX, RULE, STATUS, MODE, FakeEvent, settle };
