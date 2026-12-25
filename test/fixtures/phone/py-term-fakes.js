'use strict';
// Made-up stand-ins for the phone terminal's text layer tests (test/py-term-text.test.js, test/py-term-caret.test.js):
// a document just big enough for the layer (elements, text nodes, classes, styles, listeners, a selection and a range),
// a window whose frames and timers the test runs by hand, and an xterm with a buffer of made-up lines that scrolls as
// a terminal does (the screen fills, then each new line scrolls, and at the scrollback's cap the top line goes). No
// element takes markup: setting innerHTML throws, so a test fails if anything is built from markup.

const MARKUP = 'The text layer must never build from markup.';

// ---------- the document ----------

function matches(el, sel) {
  if (sel.includes(',')) return sel.split(',').some(one => matches(el, one));
  const m = /^([a-z]*)((?:\.[\w-]+)*)$/i.exec(sel.trim());
  if (!m || el.nodeType !== 1) return false;
  const classes = m[2].split('.').filter(Boolean);
  return (!m[1] || el.tagName === m[1].toUpperCase()) && classes.every(c => el.classList.contains(c));
}

function detach(n) {
  if (n.parentNode) n.parentNode.childNodes = n.parentNode.childNodes.filter(c => c !== n);
  n.parentNode = null;
}

function textNode(text) {
  const n = { nodeType: 3, parentNode: null, textContent: String(text) };
  n.remove = () => detach(n);
  return n;
}

function element(tag, markup = false) {
  const classes = new Set();
  const el = { nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], parentNode: null, attrs: {}, listeners: {}, style: {}, dataset: {}, scrollTop: 0, hidden: false, rect: null };
  el.style.setProperty = (k, v) => { el.style[k] = String(v); };
  el.classList = { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } };
  Object.defineProperty(el, 'className', { get: () => [...classes].join(' '), set: v => { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); } });
  Object.defineProperty(el, 'children', { get: () => el.childNodes.filter(n => n.nodeType === 1) });
  Object.defineProperty(el, 'textContent', {
    get: () => el.childNodes.map(n => n.textContent).join(''),
    set: v => { el.childNodes.forEach(n => { n.parentNode = null; }); el.childNodes = []; if (String(v)) el.append(textNode(v)); },
  });
  let html = '';
  Object.defineProperty(el, 'innerHTML', { get: () => { if (!markup) throw new Error(MARKUP); return html; }, set: v => { if (!markup) throw new Error(MARKUP); html = String(v); } });
  el.insertAdjacentHTML = () => { throw new Error(MARKUP); };
  el.append = (...nodes) => nodes.forEach(n => { detach(n); n.parentNode = el; el.childNodes.push(n); });
  el.replaceChildren = (...nodes) => { el.childNodes.forEach(n => { n.parentNode = null; }); el.childNodes = []; el.append(...nodes); };
  el.remove = () => detach(el);
  el.replaceWith = n => { const p = el.parentNode, at = p.childNodes.indexOf(el); detach(n); p.childNodes = p.childNodes.map((c, i) => (i === at ? n : c)); n.parentNode = p; el.parentNode = null; };
  el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
  el.getAttribute = k => (k in el.attrs ? el.attrs[k] : null);
  el.addEventListener = (n, fn, opts) => { el.listeners[n] = [...(el.listeners[n] || []), { fn, opts }]; };
  el.removeEventListener = (n, fn) => { el.listeners[n] = (el.listeners[n] || []).filter(l => l.fn !== fn); };
  el.fire = (n, e = {}) => { const ev = { type: n, target: el, preventDefault() { ev.prevented = true; }, stopPropagation() {}, ...e }; (el.listeners[n] || []).forEach(l => l.fn(ev)); return ev; };
  el.contains = node => { for (let x = node; x; x = x.parentNode) if (x === el) return true; return false; };
  el.closest = sel => { for (let x = el; x && x.nodeType === 1; x = x.parentNode) if (matches(x, sel)) return x; return null; };
  el.querySelectorAll = sel => { const out = []; const walk = n => n.children.forEach(c => { if (matches(c, sel)) out.push(c); walk(c); }); walk(el); return out; };
  el.querySelector = sel => el.querySelectorAll(sel)[0] || null;
  el.getBoundingClientRect = () => el.rect || { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 };
  return el;
}

// Each character's advance in the made-up font: plain characters 7 px, box drawing and the pointer 8, wide ones 13.
const advanceOf = ch => (/[\u4e00-\u9fff]|\p{Extended_Pictographic}/u.test(ch) ? 13 : /[\u2500-\u257f\u276f]/.test(ch) ? 8 : 7);

// markup: elements outside the text layer may take innerHTML (the picker keys' drawn arrows, the + icon); the layer's
// tests leave it off, so markup anywhere throws.
function fakeDoc({ markup = false } = {}) {
  const listeners = {};
  const doc = {
    measured: [],
    createElement: tag => {
      const el = element(tag, markup);
      if (tag === 'canvas') el.getContext = () => ({ font: '', measureText: ch => { doc.measured.push(ch); return { width: advanceOf(ch) }; } });
      return el;
    },
    createTextNode: textNode,
    createRange: () => ({ node: null, selectNodeContents(n) { this.node = n; } }),
    addEventListener: (n, fn) => { listeners[n] = [...(listeners[n] || []), fn]; },
    removeEventListener: (n, fn) => { listeners[n] = (listeners[n] || []).filter(f => f !== fn); },
    fire: n => (listeners[n] || []).forEach(fn => fn({ type: n })),
    listeners,
  };
  return doc;
}

// ---------- the window ----------

function fakeWin() {
  let frames = [], next = 1, t = 0;
  const timers = new Map();
  const selection = { rangeCount: 0, isCollapsed: true, anchorNode: null, ranges: [],
    removeAllRanges() { this.ranges = []; this.rangeCount = 0; this.isCollapsed = true; this.anchorNode = null; },
    addRange(r) { this.ranges.push(r); this.rangeCount = 1; this.isCollapsed = false; this.anchorNode = r.node; } };
  const win = {
    performance: { now: () => t },
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: () => {},
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    getSelection: () => selection,
    navigator: {},
  };
  // Runs the frames asked for (and any they ask for in turn, up to a few rounds).
  const frame = (rounds = 3) => { for (let i = 0; i < rounds && frames.length; i++) { const due = frames; frames = []; due.forEach(fn => fn(t)); } };
  // Moves the clock on, running the timers that came due.
  const pass = ms => { t += ms; [...timers.entries()].filter(([, x]) => x.at <= t).forEach(([id, x]) => { timers.delete(id); x.fn(); }); };
  return { win, frame, pass, selection, timers, pending: () => frames.length };
}

// ---------- the terminal ----------

const isWide = ch => /[\u4e00-\u9fff]|\p{Extended_Pictographic}/u.test(ch);
function cell(ch, width, inverse) { return { getChars: () => ch, getWidth: () => width, isInverse: () => (inverse ? 1 : 0) }; }

/**
 * A buffer line from text: each character a cell (a wide one two, its second empty), the rest of the row empty cells.
 * @param {string} text
 * @param {number} cols
 * @param {{inverse?: number[], wrapped?: boolean}} [o] inverse: the columns drawn in inverse video
 */
function lineOf(text, cols, o = {}) {
  const inverse = new Set(o.inverse || []), cells = [];
  for (const ch of String(text)) {
    const at = cells.length;
    if (isWide(ch)) { cells.push(cell(ch, 2, inverse.has(at)), cell('', 0, inverse.has(at))); } else cells.push(cell(ch, 1, inverse.has(at)));
  }
  while (cells.length < cols) cells.push(cell('', 1, inverse.has(cells.length)));
  return {
    isWrapped: o.wrapped === true, length: cells.length, text: String(text),
    getCell: x => cells[x],
    translateToString: (trim = false) => { const s = cells.map(c => (c.getWidth() === 0 ? '' : c.getChars() || ' ')).join(''); return trim ? s.trimEnd() : s; },
  };
}

function emitter() {
  const fns = [];
  const on = fn => { fns.push(fn); return { dispose: () => { const i = fns.indexOf(fn); if (i >= 0) fns.splice(i, 1); } }; };
  on.fire = x => fns.slice().forEach(f => f(x));
  on.count = () => fns.length;
  return on;
}

function makeBuffer(type, cols, rows) {
  const b = { type, lines: Array.from({ length: rows }, () => lineOf('', cols)), baseY: 0, viewportY: 0, cursorX: 0, cursorY: 0, markers: [] };
  Object.defineProperty(b, 'length', { get: () => b.lines.length });
  b.getLine = i => b.lines[i];
  return b;
}

// The top line of a buffer went: each marker moves up a line, and one on the line that went is disposed, as xterm's do.
function markersUp(b) {
  b.markers.slice().forEach(m => { m.line -= 1; if (m.line < 0) m.dispose(); });
}

/**
 * A made-up xterm: its buffers, events, parser hooks and the calls the layer makes, with print to play output.
 * @param {{cols?: number, rows?: number, scrollback?: number}} [o]
 */
function fakeTerm({ cols = 40, rows = 10, scrollback = 2000 } = {}) {
  const normal = makeBuffer('normal', cols, rows), alternate = makeBuffer('alternate', cols, rows);
  let active = normal, ids = 0;
  const csi = [], esc = [], osc = [];
  const t = {
    cols, rows, options: { fontSize: 12, fontFamily: 'Consolas, monospace', scrollback }, scrolled: [],
    onRender: emitter(), onWriteParsed: emitter(), onScroll: emitter(), onResize: emitter(),
    buffer: { get active() { return active; }, normal, alternate, onBufferChange: emitter() },
    parser: {
      registerCsiHandler: (id, fn) => { const h = { id, fn }; csi.push(h); return { dispose: () => csi.splice(csi.indexOf(h), 1) }; },
      registerEscHandler: (id, fn) => { const h = { id, fn }; esc.push(h); return { dispose: () => esc.splice(esc.indexOf(h), 1) }; },
      registerOscHandler: (id, fn) => { const h = { id, fn }; osc.push(h); return { dispose: () => osc.splice(osc.indexOf(h), 1) }; },
    },
    handlers: () => csi.length + esc.length + osc.length,
    // A marker on the cursor's line (or offset lines from it) in the active buffer, which follows it as lines go.
    registerMarker(offset = 0) {
      const b = active, m = { id: ++ids, line: b.baseY + b.cursorY + offset, isDisposed: false };
      m.dispose = () => { if (m.isDisposed) return; m.isDisposed = true; m.line = -1; b.markers = b.markers.filter(x => x !== m); };
      b.markers.push(m);
      return m;
    },
    markers: () => normal.markers.length + alternate.markers.length,
    scrollToLine(n) { active.viewportY = Math.max(0, Math.min(n, active.baseY)); t.scrolled.push(n); t.onScroll.fire(active.viewportY); },
    // A CSI or ESC sequence as xterm's parser meets it: the hooks run, and what they answer is given back.
    csi: (prefix, final, params) => csi.filter(h => h.id.prefix === prefix && h.id.final === final).map(h => h.fn(params)),
    esc: final => esc.filter(h => h.id.final === final).map(h => h.fn()),
    osc: (ident, data) => osc.filter(h => h.id === ident).map(h => h.fn(data)),
  };
  const cap = () => rows + scrollback;
  // A new line as a terminal makes one: down a row, or the screen scrolls; at the cap the top line goes.
  function newline() {
    const b = active;
    if (b.cursorY < rows - 1) { b.cursorY += 1; return; }
    const scrolledUp = b.viewportY !== b.baseY;
    if (b === alternate) { b.lines = [...b.lines.slice(1), lineOf('', cols)]; markersUp(b); t.onScroll.fire(b.viewportY); return; }
    if (b.lines.length < cap()) {
      b.lines = [...b.lines, lineOf('', cols)];
      b.baseY += 1;
      if (!scrolledUp) b.viewportY = b.baseY;
    } else {
      b.lines = [...b.lines.slice(1), lineOf('', cols)];
      markersUp(b);
      if (scrolledUp) b.viewportY = Math.max(0, b.viewportY - 1);
    }
    t.onScroll.fire(b.viewportY);
  }
  // Writes a line of text where the cursor is, then a new line; then the parser says the write is done.
  t.print = (text, o = {}) => {
    const b = active;
    b.lines = b.lines.map((l, i) => (i === b.baseY + b.cursorY ? lineOf(text, cols, o) : l));
    if (o.stay !== true) newline();
    if (o.quiet !== true) t.onWriteParsed.fire();
  };
  // Writes a line with OSC 8 hyperlinks in it, as Claude Code marks a link: parts are text, or {text, url} for a link,
  // whose OSC 8 opens with the cursor at its first character, once the words before it are drawn, and closes after
  // its words are drawn; then a new line and the write is done.
  t.printLinked = (parts, o = {}) => {
    const b = active, at = b.baseY + b.cursorY;
    let text = '';
    const draw = () => { b.lines = b.lines.map((l, i) => (i === at ? lineOf(text, cols, o) : l)); };
    parts.forEach(part => {
      if (typeof part === 'string') { text += part; return; }
      draw();
      b.cursorX = [...text].length;
      t.osc(8, `${part.params || ''};${part.url}`);
      text += part.text;
      draw();
      b.cursorX = [...text].length;
      t.osc(8, ';');
    });
    draw();
    newline();
    t.onWriteParsed.fire();
  };
  // Puts a line in place without a new line (a redraw), as Claude Code redraws its input line.
  t.set = (index, text, o = {}) => { active.lines = active.lines.map((l, i) => (i === index ? lineOf(text, cols, o) : l)); };
  t.useAlternate = on => { active = on ? alternate : normal; t.buffer.onBufferChange.fire(active); };
  return t;
}

// The element the layer goes in: it holds xterm (its .xterm and .xterm-screen, cols by rows cells drawn at cell by row px).
function fakeScreen(doc, term, { cell = 7, row = 15 } = {}) {
  const screen = doc.createElement('div'), xterm = doc.createElement('div'), shown = doc.createElement('div');
  screen.className = 'term-screen'; xterm.className = 'xterm'; shown.className = 'xterm-screen';
  xterm.append(shown);
  screen.append(xterm);
  shown.rect = { top: 0, left: 0, width: term.cols * cell, height: term.rows * row, bottom: term.rows * row, right: term.cols * cell };
  return { screen, xterm, shown };
}

module.exports = { fakeDoc, fakeWin, fakeTerm, fakeScreen, lineOf, cell, advanceOf, MARKUP };
