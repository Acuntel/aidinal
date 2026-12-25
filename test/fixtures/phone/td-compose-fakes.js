'use strict';
// A browser for the one shared message box (web/phone-compose.js, TD decisions 3, 4 and 13 to 15) under Node: elements
// in a tree with attributes, classes, a text box's value and selection, focus with its options (a document may refuse
// it, as iOS can), client rects that a hidden ancestor takes away, and events that go down through capture listeners,
// reach their target and bubble back up to the document, so a capture listener on the document runs before every
// bubble listener, as in a page. Selectors: tags, #id, .class, [attr] and [attr="value"], joined, with descendants and
// lists. A window with a stand-in visual viewport, matchMedia for a touch screen, a ResizeObserver the test fires by hand
// and frames it can count. Nothing is drawn, typed or sent.

class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, { type, bubbles: init.bubbles === true, defaultPrevented: false, stopped: false, target: null }, init);
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

const ONE = /^([a-z]+)?((?:#[\w-]+)?)((?:\.[\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)$/i;
function matchesOne(el, simple) {
  const m = ONE.exec(simple);
  if (!m || !el || !el.tagName) return false;
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  if (m[2] && el.getAttribute('id') !== m[2].slice(1)) return false;
  if (!(m[3] ? m[3].split('.').filter(Boolean) : []).every(c => el.classList.contains(c))) return false;
  return [...(m[4] || '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, k, v]) => el.hasAttribute(k) && (v === undefined || el.getAttribute(k) === v));
}
// One complex selector: its last part on the element, each earlier part on some ancestor, in order.
function matchesComplex(el, sel) {
  const parts = sel.trim().split(/\s+/);
  if (!matchesOne(el, parts[parts.length - 1])) return false;
  let at = el.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (at && at.tagName && !matchesOne(at, parts[i])) at = at.parentNode;
    if (!at || !at.tagName) return false;
    at = at.parentNode;
  }
  return true;
}
const matches = (el, sel) => sel.split(',').some(s => matchesComplex(el, s));

class ClassList {
  constructor(owner) { this.set = new Set(); this.owner = owner; }
  add(...c) { c.forEach(x => this.set.add(x)); }
  remove(...c) { c.forEach(x => this.set.delete(x)); }
  toggle(c, on) { const want = on === undefined ? !this.set.has(c) : Boolean(on); if (want) this.set.add(c); else this.set.delete(c); return want; }
  contains(c) { return this.set.has(c); }
  toString() { return [...this.set].join(' '); }
}

class FakeElement {
  constructor(doc, tag) {
    Object.assign(this, { ownerDocument: doc, tagName: tag.toUpperCase(), children: [], parentNode: null, attrs: new Map(), style: {}, listeners: {},
      hidden: false, gone: false, selectionStart: 0, selectionEnd: 0, focusedWith: undefined, textContent: '', innerHTML: '' });
    this.classList = new ClassList(this);
    let value = '';
    Object.defineProperty(this, 'value', { get: () => value, set: v => { value = String(v); this.selectionStart = value.length; this.selectionEnd = value.length; } });
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.classList.toString(); }
  set className(v) { this.classList = new ClassList(this); String(v).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c)); }
  get disabled() { return this.attrs.has('disabled'); }
  set disabled(v) { if (v) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); }
  get form() { return this.closest('form'); }
  get parentElement() { return this.parentNode && this.parentNode.tagName ? this.parentNode : null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.documentElement; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  append(...nodes) { nodes.forEach(n => { if (n.parentNode) n.remove(); n.parentNode = this; this.children.push(n); }); }
  remove() { const p = this.parentNode; if (!p) return; p.children = p.children.filter(c => c !== this); this.parentNode = null; }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let x = this; x && x.tagName; x = x.parentNode) if (matches(x, sel)) return x; return null; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter(c => matches(c, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  // Laid out unless it or an ancestor is gone (display:none): then a browser gives no client rects.
  getClientRects() { for (let x = this; x && x.tagName; x = x.parentNode) if (x.gone) return []; return [{}]; }
  addEventListener(type, fn, opts) { listen(this, type, fn, opts); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(l => l.fn !== fn); }
  dispatchEvent(e) { return dispatch(this.ownerDocument, this, e); }
  focus(opts) {
    const doc = this.ownerDocument;
    doc.focusCalls.push({ el: this, opts });
    if (this.disabled || doc.refuseFocus) return;
    doc.activeElement = this;
    this.focusedWith = opts;
  }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  requestSubmit() { this.ownerDocument.submitted.push(this); }
}

function listen(target, type, fn, opts) {
  const capture = opts === true || Boolean(opts && opts.capture);
  target.listeners[type] = [...(target.listeners[type] || []), { fn, capture }];
}

// Down through the capture listeners (the document first), the target's own, then back up through the bubble
// listeners to the document, as a page does.
function dispatch(doc, target, e) {
  e.target = e.target || target;
  const chain = [];
  for (let x = target.parentNode; x && x.tagName; x = x.parentNode) chain.unshift(x);
  const run = (node, capture) => { for (const l of (node.listeners[e.type] || []).slice()) { if (capture === null || l.capture === capture) l.fn(e); } };
  const path = [doc, ...chain];
  for (const node of path) { run(node, true); if (e.stopped) return !e.defaultPrevented; }
  run(target, null);
  if (e.bubbles) for (const node of path.slice().reverse()) { if (e.stopped) break; run(node, false); }
  return !e.defaultPrevented;
}

function fakeDocument() {
  const doc = { listeners: {}, activeElement: null, refuseFocus: false, focusCalls: [], submitted: [] };
  doc.createElement = tag => new FakeElement(doc, tag);
  doc.documentElement = doc.createElement('html');
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  doc.documentElement.append(doc.head, doc.body);
  doc.querySelectorAll = sel => doc.documentElement.querySelectorAll(sel);
  doc.querySelector = sel => doc.documentElement.querySelector(sel);
  doc.getElementById = id => doc.documentElement.all().find(e => e.id === id) || null;
  doc.addEventListener = (type, fn, opts) => listen(doc, type, fn, opts);
  doc.removeEventListener = (type, fn) => { doc.listeners[type] = (doc.listeners[type] || []).filter(l => l.fn !== fn); };
  return doc;
}

// An element from a short description: [tag, {attr: value}, ...children]; class, value and disabled are set as such.
function build(doc, [tag, attrs = {}, ...kids]) {
  const el = doc.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') el.className = v; else if (k === 'value') el.value = v; else if (k === 'disabled') el.disabled = Boolean(v); else el.setAttribute(k, v);
  });
  kids.forEach(k => el.append(build(doc, k)));
  return el;
}

// The page's own HTML (the real boxHtml) as elements of this browser, under one div: tags, attributes (class as
// classes, disabled as such) and a textarea's words as its value.
const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source', 'wbr']);
const TOKEN = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&');
function parse(doc, html) {
  const root = doc.createElement('div'), stack = [root];
  for (const m of html.matchAll(TOKEN)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { if (top.tagName === 'TEXTAREA') top.value += unescape(m[5]); continue; }
    if (m[1]) { const at = stack.map(e => e.tagName).lastIndexOf(m[2].toUpperCase()); if (at > 0) stack.length = at; continue; }
    const el = doc.createElement(m[2]);
    for (const a of m[3].matchAll(/([^\s=>/]+)(?:="([^"]*)")?/g)) {
      if (a[1] === 'class') el.className = unescape(a[2] || ''); else el.setAttribute(a[1], unescape(a[2] === undefined ? '' : a[2]));
    }
    top.append(el);
    if (!m[4] && !VOID.has(m[2].toLowerCase())) stack.push(el);
  }
  return root;
}

function observers() {
  const made = [];
  class ResizeObserver {
    constructor(fn) { this.fn = fn; this.targets = []; made.push(this); }
    observe(el) { this.targets.push(el); }
    unobserve(el) { this.targets = this.targets.filter(t => t !== el); }
    disconnect() { this.targets = []; }
  }
  // Reports each target's width now, as a browser does after layout.
  const report = (width = 0) => made.forEach(o => o.fn(o.targets.map(target => ({ target, contentRect: { width: typeof width === 'function' ? width(target) : width } })), o));
  return { ResizeObserver, made, report };
}

/**
 * A window for the shared box: a document, a stand-in visual viewport of a given height, matchMedia for a touch
 * screen or not, a ResizeObserver to fire by hand and frames it counts.
 * @param {{touch?: boolean, height?: number, viewport?: boolean}} [o]
 */
function fakeWindow(o = {}) {
  const doc = fakeDocument(), ro = observers(), frames = [];
  const vv = { height: o.height || 844, listeners: {}, addEventListener(type, fn) { this.listeners[type] = [...(this.listeners[type] || []), fn]; } };
  const win = {
    document: doc, Event: FakeEvent, innerHeight: 844, innerWidth: 390, ResizeObserver: ro.ResizeObserver, listeners: {},
    visualViewport: o.viewport === false ? undefined : vv,
    matchMedia: q => ({ matches: o.touch === true && /coarse/.test(q), media: q }),
    addEventListener(type, fn) { this.listeners[type] = [...(this.listeners[type] || []), fn]; },
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
  };
  const fire = (target, type) => (target.listeners[type] || []).forEach(fn => fn(new FakeEvent(type)));
  // The page's HTML put in its body, as a part of the page drawn anew.
  const mount = html => { const root = parse(doc, html); doc.body.append(root); return root; };
  return { win, doc, vv, ro, frames, fire, mount, build: spec => build(doc, spec) };
}

// A text box's words as a browser lays them out: CHARS characters a line, LINE px each, PAD px of padding.
const LINE = 22, PAD = 14, CHARS = 30;
const linesOf = text => String(text).split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / CHARS)), 0);
function sized(area) {
  area.reads = 0;
  Object.defineProperty(area, 'scrollHeight', { configurable: true, get: () => { area.reads += 1; return linesOf(area.value) * LINE + PAD; } });
  return area;
}

// Words typed or put in a box as a keyboard does it: the value changes, then a bubbling input.
function type(el, value, more = {}) {
  el.value = value;
  const e = new FakeEvent('input', { bubbles: true, inputType: 'insertText', ...more });
  el.dispatchEvent(e);
  return e;
}
// A press on an element: pointerdown (with its pointer type), then mousedown, as a browser sends them.
function press(el, type, more = {}) {
  const e = new FakeEvent(type, { bubbles: true, ...more });
  el.dispatchEvent(e);
  return e;
}
function key(el, k, more = {}) {
  const e = new FakeEvent('keydown', { bubbles: true, key: k, keyCode: k === 'Enter' ? 13 : 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...more });
  el.dispatchEvent(e);
  return e;
}

module.exports = { FakeEvent, fakeWindow, sized, type, press, key, linesOf, LINE, PAD, CHARS };
