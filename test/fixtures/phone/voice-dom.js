'use strict';
// A browser for web/phone-voice.js under Node: elements in a tree with attributes, classes, hidden, disabled, a text
// box's value and cursor, events that bubble, and the simple selectors the module and its tests use (a tag, #id, .class, [attr] and
// [attr="value"], joined); a window with timers and animation frames the test moves by hand, matchMedia, fetch and
// getUserMedia that the test answers, and an AudioContext whose worklet (or, without one, script processor) the test
// feeds with made-up sound; the worklet answers done when told to stop, unless it stalls as a suspended one would.
// Nothing here opens a microphone, plays a sound, opens a socket or draws.

class FakeEvent {
  constructor(type, init = {}) { this.type = type; this.bubbles = init.bubbles === true; this.defaultPrevented = false; this.target = null; }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
}

const SIMPLE = /^([a-z]+)?(#[\w-]+)?((?:\.[\w-]+)*)((?:\[[\w-]+(?:="[^"]*")?\])*)$/i;
function matchesOne(el, sel) {
  const m = SIMPLE.exec(sel.trim());
  if (!m || !el.tagName) return false;
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  if (m[2] && el.getAttribute('id') !== m[2].slice(1)) return false;
  const classes = m[3] ? m[3].split('.').filter(Boolean) : [];
  if (!classes.every(c => el.classList.contains(c))) return false;
  const attrs = [...(m[4] || '').matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
  return attrs.every(([, name, value]) => el.hasAttribute(name) && (value === undefined || el.getAttribute(name) === value));
}
const matches = (el, sel) => sel.split(',').some(s => matchesOne(el, s));

class ClassList {
  constructor() { this.set = new Set(); }
  add(...c) { c.forEach(x => this.set.add(x)); }
  remove(...c) { c.forEach(x => this.set.delete(x)); }
  toggle(c, on) { const want = on === undefined ? !this.set.has(c) : Boolean(on); if (want) this.set.add(c); else this.set.delete(c); return want; }
  contains(c) { return this.set.has(c); }
  toString() { return [...this.set].join(' '); }
}

class FakeElement {
  constructor(doc, tag) {
    Object.assign(this, { ownerDocument: doc, tagName: tag.toUpperCase(), children: [], parentNode: null, attrs: new Map(), classList: new ClassList(),
      style: {}, listeners: {}, hidden: false, disabled: false, readOnly: false, textContent: '', html: '', value: '', selectionStart: 0, selectionEnd: 0, type: '' });
    this.dataset = new Proxy({}, {
      get: (t, k) => this.getAttribute(`data-${String(k).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`) ?? undefined,
      set: (t, k, v) => { this.setAttribute(`data-${String(k).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, String(v)); return true; },
    });
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.classList.toString(); }
  set className(v) { this.classList = new ClassList(); String(v).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c)); }
  get innerHTML() { return this.html; }
  set innerHTML(v) { this.html = String(v); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'disabled') this.disabled = true; if (k === 'readonly') this.readOnly = true; if (k === 'type') this.type = String(v); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k) || (k === 'disabled' && this.disabled); }
  removeAttribute(k) { this.attrs.delete(k); if (k === 'disabled') this.disabled = false; }
  get parentElement() { return this.parentNode && this.parentNode.tagName ? this.parentNode : null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.root; }
  appendChild(n) { this.append(n); return n; }
  append(...nodes) { nodes.forEach(n => { if (n.parentNode) n.remove(); n.parentNode = this; this.children.push(n); }); this.ownerDocument.changed(); }
  insertAt(i, nodes) { nodes.forEach((n, j) => { if (n.parentNode) n.remove(); n.parentNode = this; this.children.splice(i + j, 0, n); }); this.ownerDocument.changed(); }
  before(...nodes) { const p = this.parentNode; nodes.forEach(n => { if (n.parentNode) n.remove(); }); p.insertAt(p.children.indexOf(this), nodes); }
  after(...nodes) { const p = this.parentNode; nodes.forEach(n => { if (n.parentNode) n.remove(); }); p.insertAt(p.children.indexOf(this) + 1, nodes); }
  remove() { const p = this.parentNode; if (!p) return; p.children = p.children.filter(c => c !== this); this.parentNode = null; this.ownerDocument.changed(); }
  replaceWith(n) { this.before(n); this.remove(); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  matches(sel) { return matches(this, sel); }
  closest(sel) { for (let x = this; x && x.tagName; x = x.parentNode) if (matches(x, sel)) return x; return null; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter(c => matches(c, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(type, fn) { this.listeners[type] = [...(this.listeners[type] || []), fn]; }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
  dispatchEvent(e) {
    e.target = e.target || this;
    for (let x = this; x && x.listeners; x = e.bubbles ? x.parentNode : null) {
      (x.listeners[e.type] || []).forEach(fn => fn(e));
      if (e.stopped) break;
    }
    return !e.defaultPrevented;
  }
  click() { if (!this.disabled) this.dispatchEvent(new FakeEvent('click', { bubbles: true })); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  // What a person sees: hidden by itself, by a parent, or by the module's own away class.
  get shown() { for (let x = this; x && x.tagName; x = x.parentNode) if (x.hidden || x.classList.contains('voice-away')) return false; return true; }
}

function fakeDocument() {
  const doc = { listeners: {}, hidden: false, activeElement: null, changes: 0 };
  doc.root = { tagName: '', children: [], parentNode: null, ownerDocument: doc };
  doc.changed = () => { doc.changes += 1; };
  doc.createElement = tag => new FakeElement(doc, tag);
  doc.documentElement = doc.createElement('html');
  doc.documentElement.parentNode = doc.root;
  doc.root.children.push(doc.documentElement);
  doc.body = doc.createElement('body');
  doc.documentElement.append(doc.body);
  doc.querySelectorAll = sel => doc.documentElement.querySelectorAll(sel);
  doc.querySelector = sel => doc.documentElement.querySelector(sel);
  doc.addEventListener = (type, fn) => { doc.listeners[type] = [...(doc.listeners[type] || []), fn]; };
  doc.fire = type => (doc.listeners[type] || []).forEach(fn => fn(new FakeEvent(type)));
  return doc;
}

// An element from a short description: [tag, {attr: value}, ...children]; class, id, value and disabled are set as such.
function build(doc, [tag, attrs = {}, ...kids]) {
  const el = doc.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') el.className = v; else if (k === 'value') el.value = v; else if (k === 'disabled') { if (v) el.setAttribute('disabled', ''); } else el.setAttribute(k, v);
  });
  kids.forEach(k => el.append(build(doc, k)));
  return el;
}

// ---------- sound ----------

function fakeTrack() {
  const t = { kind: 'audio', readyState: 'live', stopped: false, listeners: {} };
  t.stop = () => { t.stopped = true; t.readyState = 'ended'; };
  t.addEventListener = (type, fn) => { t.listeners[type] = [...(t.listeners[type] || []), fn]; };
  t.end = () => { t.readyState = 'ended'; (t.listeners.ended || []).forEach(fn => fn()); };
  return t;
}

function fakeStream() {
  const tracks = [fakeTrack()];
  return { tracks, getTracks: () => tracks, getAudioTracks: () => tracks };
}

// Audio contexts the module makes, each remembered: resumed, its nodes connected, and closed. worklet: false is a
// browser without AudioWorklet; stall: a worklet that never says done.
function fakeAudio(rate = 48000, log = [], { worklet = true, stall = false } = {}) {
  const made = [];
  class AudioContext {
    constructor(opts) {
      Object.assign(this, { sampleRate: rate, state: 'suspended', destination: { name: 'destination' }, opts, nodes: [] });
      if (worklet) this.audioWorklet = { addModule: url => { log.push(`addModule ${url}`); return Promise.resolve(); } };
      made.push(this);
      log.push('context');
    }
    resume() { log.push('resume'); this.state = 'running'; return Promise.resolve(); }
    close() { log.push('close'); this.state = 'closed'; return Promise.resolve(); }
    node(kind) {
      const n = { kind, to: [], connected: true, connect: target => { n.to.push(target); return target; }, disconnect: () => { n.connected = false; n.to = []; } };
      this.nodes.push(n);
      return n;
    }
    createMediaStreamSource(stream) { const n = this.node('source'); n.stream = stream; return n; }
    createScriptProcessor(size, inputs, outputs) { const n = this.node('processor'); Object.assign(n, { size, inputs, outputs, onaudioprocess: null }); return n; }
    createGain() { const n = this.node('gain'); n.gain = { value: 1 }; return n; }
  }
  class AudioWorkletNode {
    constructor(ctx, name, opts) {
      const n = ctx.node('worklet');
      const port = { onmessage: null, posted: [] };
      port.postMessage = m => {
        port.posted.push(m);
        if (m === 'stop' && !stall) Promise.resolve().then(() => { if (port.onmessage) port.onmessage({ data: 'done' }); });
      };
      Object.assign(n, { name, opts, port });
      return n;
    }
  }
  // Hands the newest context's worklet (as its messages) or processor this much sound, in pieces of size samples.
  const feed = (samples, size = 4096) => {
    const ctx = made[made.length - 1];
    const node = ctx && ctx.nodes.find(n => n.kind === 'worklet' || n.kind === 'processor');
    if (!node) return false;
    const hear = node.kind === 'worklet'
      ? node.port.onmessage && (piece => node.port.onmessage({ data: Float32Array.from(piece) }))
      : node.onaudioprocess && (piece => node.onaudioprocess({ inputBuffer: { numberOfChannels: 1, length: piece.length, getChannelData: () => piece } }));
    if (!hear) return false;
    for (let at = 0; at < samples.length; at += size) hear(samples.subarray(at, at + size));
    return true;
  };
  return { AudioContext, AudioWorkletNode: worklet ? AudioWorkletNode : undefined, made, feed, log };
}

// ---------- the window ----------

function fakeWindow({ rate = 48000, reduced = false, worklet = true, stall = false } = {}) {
  const doc = fakeDocument();
  const log = [];
  const audio = fakeAudio(rate, log, { worklet, stall });
  let now = 0, next = 1, timers = new Map(), frames = new Map();
  const fetches = [];
  const asks = [];
  const win = {
    document: doc, Event: FakeEvent, AbortController, AudioContext: audio.AudioContext, AudioWorkletNode: audio.AudioWorkletNode, listeners: {},
    performance: { now: () => now }, Date: { now: () => now },
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, at: now + (Number(ms) || 0) }); return id; },
    clearTimeout: id => { timers.delete(id); },
    requestAnimationFrame: fn => { const id = next++; frames.set(id, fn); return id; },
    cancelAnimationFrame: id => { frames.delete(id); },
    matchMedia: q => ({ matches: reduced && /reduced-motion/.test(q), media: q }),
    addEventListener: (type, fn) => { win.listeners[type] = [...(win.listeners[type] || []), fn]; },
    fire: type => (win.listeners[type] || []).forEach(fn => fn(new FakeEvent(type))),
    isSecureContext: true,
    navigator: { mediaDevices: { getUserMedia: constraints => { log.push('getUserMedia'); return new Promise((resolve, reject) => asks.push({ constraints, resolve, reject })); } } },
    fetch: (url, init) => new Promise((resolve, reject) => {
      const f = { url, init, resolve, reject };
      fetches.push(f);
      if (init && init.signal) init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }),
  };
  // Moves the clock: timers fire in order, and each 16 ms an animation frame runs.
  function advance(ms, frameMs = 16) {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + frameMs);
      [...timers].filter(([, x]) => x.at <= now).sort((a, b) => a[1].at - b[1].at).forEach(([id, x]) => { timers.delete(id); x.fn(); });
      const due = [...frames];
      frames = new Map();
      due.forEach(([, fn]) => fn(now));
    }
  }
  const answer = (i, status, json, headers = {}) => fetches[i].resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(json),
    headers: { get: name => (Object.hasOwn(headers, name.toLowerCase()) ? headers[name.toLowerCase()] : null) } });
  return { win, doc, audio, log, fetches, asks, advance, answer, clock: () => now, build: spec => build(doc, spec) };
}

// Lets every promise that is ready settle.
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };

module.exports = { fakeWindow, fakeStream, FakeEvent, flush };
