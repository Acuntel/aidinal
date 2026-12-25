'use strict';
// Made-up stand-ins for Covort's own typing line (test/pz-term-field.test.js, test/pz-term-send.test.js,
// test/pz-term-mic.test.js): the document of test/fixtures/phone/py-term-fakes.js with what a text box needs (focus,
// a value and its selection, events that bubble, insertion before a sibling, isConnected), a MutationObserver the
// test fires by hand, a fetch the test answers, and a frame of the terminal laid out in px (the frame, the box, the
// layer, the dock and its buttons) so the line's place can be read. Nothing is drawn, typed or sent.
const fakes = require('./py-term-fakes');

class FakeEvent {
  constructor(type, init = {}) { Object.assign(this, { type, bubbles: init.bubbles === true, defaultPrevented: false, stopped: false, target: null }); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

// Adds focus, selection, bubbling and insertion to an element of the PY fakes.
function grow(doc, el) {
  el.ownerDocument = doc;
  el.selectionStart = 0;
  el.selectionEnd = 0;
  let value = '';
  Object.defineProperty(el, 'value', { get: () => value, set: v => { value = String(v); el.selectionStart = value.length; el.selectionEnd = value.length; } });
  el.focus = opts => { doc.activeElement = el; el.focusedWith = opts; doc.focusCount += 1; };
  el.blur = () => { if (doc.activeElement === el) doc.activeElement = null; };
  el.setSelectionRange = (a, b) => { el.selectionStart = a; el.selectionEnd = b; };
  el.removeAttribute = k => { delete el.attrs[k]; };
  el.hasAttribute = k => k in el.attrs;
  el.insertBefore = (node, ref) => {
    if (node.parentNode) node.parentNode.childNodes = node.parentNode.childNodes.filter(c => c !== node);
    const at = ref ? el.childNodes.indexOf(ref) : -1;
    node.parentNode = el;
    if (at < 0) el.childNodes.push(node); else el.childNodes.splice(at, 0, node);
    return node;
  };
  Object.defineProperty(el, 'isConnected', { get: () => { let n = el; while (n.parentNode) n = n.parentNode; return n === doc.documentElement; } });
  el.dispatchEvent = e => {
    e.target = e.target || el;
    for (let x = el; x; x = e.bubbles ? x.parentNode : null) {
      (x.listeners && x.listeners[e.type] || []).slice().forEach(l => l.fn(e));
      if (e.stopped) break;
    }
    if (e.bubbles && !e.stopped) (doc.listeners[e.type] || []).slice().forEach(fn => fn(e));
    return !e.defaultPrevented;
  };
  return el;
}

function pzDoc() {
  const doc = fakes.fakeDoc({ markup: true });
  const make = doc.createElement;
  doc.activeElement = null;
  doc.focusCount = 0;
  doc.createElement = tag => {
    const el = grow(doc, make(tag));
    if (tag === 'canvas') el.getContext = () => ({ font: '', measureText: ch => ({ width: fakes.advanceOf(ch) * [...ch].length }) });
    return el;
  };
  doc.documentElement = doc.createElement('html');
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  doc.documentElement.append(doc.head, doc.body);
  doc.getElementById = id => doc.head.children.find(c => c.id === id) || null;
  return doc;
}

// A key event on an element as a keyboard sends it: keydown bubbles to the document unless stopped.
function key(el, k, more = {}) {
  const e = new FakeEvent('keydown', { bubbles: true });
  Object.assign(e, { key: k, keyCode: k === 'Enter' ? 13 : 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false }, more);
  el.dispatchEvent(e);
  return e;
}
// Words typed or put in a text box as a keyboard does it: the value changes, then input fires.
function type(el, value, more = {}) {
  el.value = value;
  const e = new FakeEvent('input', { bubbles: true });
  Object.assign(e, { inputType: 'insertText', isComposing: false }, more);
  el.dispatchEvent(e);
  return e;
}

function observers() {
  const made = [];
  class MutationObserver {
    constructor(fn) { this.fn = fn; this.on = false; made.push(this); }
    observe(el, opts) { this.el = el; this.opts = opts; this.on = true; }
    disconnect() { this.on = false; }
  }
  // Fires every observer watching el, as a class change does.
  const changed = el => made.filter(o => o.on && o.el === el).forEach(o => o.fn([{ type: 'attributes', attributeName: 'class' }]));
  return { MutationObserver, made, changed };
}

// A window: the PY fakes' frames and timers, a fetch the test answers, an Event to construct and a MutationObserver.
function pzWin() {
  const w = fakes.fakeWin(), posts = [], mo = observers();
  Object.assign(w.win, {
    Event: FakeEvent, MutationObserver: mo.MutationObserver,
    fetch: (url, init) => new Promise(resolve => posts.push({ url, init, body: JSON.parse(init.body), answer: (status = 200, json = {}) => resolve({ status, json: async () => json }) })),
  });
  return { ...w, posts, mo };
}

const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

// ---------- a terminal frame laid out in px ----------

const CELL = 7.5, ROW = 15, COLS = 40, ROWS = 10;
const RULE = '\u2500'.repeat(COLS);
// Where things are, in px from the page's top left: the frame and its box, the layer at the box's padding, the dock's
// buttons at its right (the + then the microphone).
const LAYOUT = Object.freeze({ frame: { left: 0, top: 0, width: 320, height: 220 }, layer: { left: 10, top: 11 }, attach: 216, mic: 264 });
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

// A line with some columns dim, as Claude Code draws its placeholder.
function dimmed(line, cols) {
  const get = line.getCell;
  return { ...line, getCell: x => { const c = get(x); return c ? { ...c, isDim: () => (cols.includes(x) ? 1 : 0) } : c; } };
}

/**
 * A terminal frame with a made-up xterm, the real text layer, a sender on a fetch the test answers, and Covort's own
 * typing line made by createTermField (or not, with make: false).
 * @param {{screen?: string[], field?: object, make?: boolean, boxHeight?: number}} [o]
 */
function fieldRig(o = {}) {
  const fieldMod = require('../../../web/phone-term-field.js');
  const text = require('../../../web/phone-term-text.js');
  const keys = require('../../../web/phone-keys.js');
  const doc = pzDoc(), w = pzWin(), term = fakes.fakeTerm({ cols: COLS, rows: ROWS });
  const el = n => doc.createElement(n);
  const view = el('div'), frame = el('div'), box = el('div'), dock = el('div'), attach = el('button'), copy = el('button'), voice = el('div'), voiceBox = el('textarea');
  view.className = 'term-view'; frame.className = 'term-frame'; box.className = 'term-box'; dock.className = 'term-dock';
  attach.className = 'term-attach'; copy.className = 'term-copy'; voice.className = 'term-voice'; voiceBox.className = 'term-voice-box vh';
  const { screen } = fakes.fakeScreen(doc, term, { cell: CELL, row: ROW });
  box.append(screen);
  voice.append(voiceBox);
  dock.append(attach, copy, voice);
  frame.append(box, dock);
  view.append(frame);
  doc.body.append(view);
  const F = LAYOUT.frame;
  frame.rect = rect(F.left, F.top, F.width, F.height);
  box.rect = rect(F.left, F.top, F.width, F.height);
  Object.assign(box, { clientTop: 1, clientHeight: o.boxHeight || F.height - 2, clientWidth: F.width - 2 });
  attach.rect = rect(LAYOUT.attach, 168, 44, 44);
  copy.rect = rect(0, 0, 0, 0);
  voice.rect = rect(LAYOUT.mic, 168, 44, 44);
  (o.screen || []).forEach((line, i) => term.set(i, line));
  const layer = text.createTermText({ term, screen, box, doc, win: w.win });
  layer.el.rect = rect(LAYOUT.layer.left, LAYOUT.layer.top, COLS * CELL, ROWS * ROW);
  w.frame();
  const said = [];
  const sender = keys.createSender({ win: w.win, url: () => '/api/phone/orb/o1/keys', grid: () => null });
  const waitNow = { wait: '' };
  const field = o.make === false ? null : fieldMod.createTermField({ win: w.win, doc, frame, box, dock, term, text: layer, keys, sender, waits: () => waitNow.wait,
    onLine: line => said.push(line), ...(o.field || {}) });
  // Each wrapped row of the field's words as the browser lays them out: a new line, or every width cells.
  if (field) Object.defineProperty(field.area, 'scrollHeight', { get: () => field.area.value.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 38)), 0) * ROW });
  if (field) made.push(field);
  w.frame();
  const keyPosts = () => w.posts.filter(p => p.url.endsWith('/keys'));
  // Answers every post on its way with status, as often as asked, letting each answer settle.
  const answerAll = async (status = 200) => { for (let i = 0; i < 6; i++) { await settle(); w.posts.filter(p => !p.done).forEach(p => { p.done = true; p.answer(status); }); } await settle(); };
  return { doc, w, term, layer, sender, field, fieldMod, keys, view, frame, box, dock, attach, copy, voice, voiceBox, said, waitNow, keyPosts, answerAll, screen };
}

/**
 * A whole terminal view (web/phone-term.js) on the made-up page: xterm a made-up one whose screen the test sets, the
 * stream a stand-in the test fires, the pointer coarse (a touch screen) or fine (a paired computer).
 * @param {{coarse?: boolean, line?: string, screen?: string[]}} [o]
 */
async function viewRig(o = {}) {
  const termMod = require('../../../web/phone-term.js');
  const doc = pzDoc(), w = pzWin(), sources = [], terms = [];
  class Source {
    constructor(url) { this.url = url; this.readyState = 0; this.handlers = {}; this.closed = false; sources.push(this); }
    addEventListener(name, fn) { this.handlers[name] = [...(this.handlers[name] || []), fn]; }
    close() { this.readyState = 2; this.closed = true; }
    fire(name, data) { (this.handlers[name] || []).forEach(fn => fn({ data: JSON.stringify(data) })); }
  }
  class Terminal {
    constructor(opts) {
      Object.assign(this, fakes.fakeTerm({ cols: COLS, rows: ROWS }));
      this.opts = opts;
      this.options = { ...this.options, fontSize: opts.fontSize };
      this.modes = { applicationCursorKeysMode: false };
      terms.push(this);
    }
    open(el) {
      const x = doc.createElement('div'), shown = doc.createElement('div'), area = doc.createElement('textarea');
      x.className = 'xterm'; shown.className = 'xterm-screen';
      shown.rect = rect(0, 0, COLS * CELL, ROWS * ROW);
      x.append(shown, area);
      el.append(x);
      Object.assign(this, { el, area, shown });
    }
    onData(fn) { this.type = fn; }
    focus() { this.focused = (this.focused || 0) + 1; }
    hasSelection() { return false; }
    write() {}
    reset() {}
    resize(c, r) { this.cols = c; this.rows = r; }
    dispose() { this.disposed = true; }
  }
  const store = new Map();
  Object.assign(w.win, { Terminal, EventSource: Source, getComputedStyle: () => ({}), addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, val) => store.set(k, String(val)) },
    matchMedia: q => ({ matches: q === '(pointer: coarse)' && o.coarse !== false, media: q }) });
  const v = termMod.createTermView({ win: w.win, doc, orb: 'o1', line: o.line });
  const slot = doc.createElement('div');
  doc.body.append(slot);
  v.mount(slot);
  await settle();
  const t = terms[0];
  const q = sel => v.el.querySelector(sel);
  const F = LAYOUT.frame;
  [q('.term-frame'), q('.term-box')].forEach(x => { x.rect = rect(F.left, F.top, F.width, F.height); });
  // a room of exactly the grid's ten rows, so the view keeps it
  Object.assign(q('.term-box'), { clientTop: 1, clientHeight: ROWS * ROW, clientWidth: F.width - 2 });
  q('.term-attach').rect = rect(LAYOUT.attach, 168, 44, 44);
  q('.term-voice').rect = rect(LAYOUT.mic, 168, 44, 44);
  if (q('.term-text')) q('.term-text').rect = rect(LAYOUT.layer.left, LAYOUT.layer.top, COLS * CELL, ROWS * ROW);
  (o.screen || LINE_SCREEN).forEach((line, i) => t.set(i, line));
  sources[0].fire('replay', { data: '', running: true, cols: COLS, rows: ROWS });
  w.frame();
  const field = v.el.querySelector('.term-field-box');
  const keyPosts = () => w.posts.filter(p => p.url.endsWith('/keys'));
  if (field) Object.defineProperty(field, 'scrollHeight', { get: () => field.value.split('\n').length * ROW });
  views.push(v);
  // A tap on a screen row of the terminal, as the box hears a click on the text layer at that row's middle.
  const tap = row => q('.term-box').fire('click', { target: q('.term-text'), clientY: LAYOUT.layer.top + row * ROW + 7 });
  return { doc, w, v, t, q, field, sources, keyPosts, slot, tap };
}
const views = [];
const stopViews = () => { views.splice(0).forEach(v => v.stop()); };

// Every field a rig made, stopped after each test, so one test's send never keeps the module busy in the next.
const made = [];
const stopAll = () => { made.splice(0).forEach(f => f.stop()); };

// Claude Code's 2.x line on a ten-row screen: output, a rule, the prompt row, a rule, its footer.
const LINE_SCREEN = Object.freeze(['  line 0 of the output', '', '\u25cf Done.', '', '', '', RULE, '\u276f ', RULE, '  ? for shortcuts']);

module.exports = { pzDoc, pzWin, key, type, settle, FakeEvent, grow, fieldRig, stopAll, viewRig, stopViews, dimmed, rect, CELL, ROW, COLS, ROWS, RULE, LAYOUT, LINE_SCREEN };
