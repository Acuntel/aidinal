'use strict';
// Runs Brady's own mock code in a vm, so the water tests compare lib/water.js with the mocks themselves and no
// constant is copied by hand. voice-orb-mock.html runs whole (its one <script>) against stub elements, a recording
// 2D context and a Path2D recorder; water-terminal-mock.html gives up disturb and integrateSkin by name.
// Nothing here draws, opens a window or touches the network.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const VOICE_MOCK = path.join(ROOT, 'voice-orb-mock.html');
const WATER_MOCK = path.join(ROOT, 'water-terminal-mock.html');
const ROUND = 1e6;

// A small seeded generator (mulberry32), so the mock's Math.random and the library's rng give the same numbers.
function seededRandom(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CTX_METHODS = new Set(['save', 'restore', 'setTransform', 'resetTransform', 'transform', 'translate', 'rotate', 'scale',
  'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'arc', 'ellipse', 'rect',
  'quadraticCurveTo', 'bezierCurveTo', 'fill', 'stroke', 'clip', 'drawImage', 'fillText', 'strokeText', 'setLineDash']);
const PATH_METHODS = ['moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'closePath', 'arc', 'ellipse', 'rect', 'addPath'];

// One recording session: every context call, property set, gradient stop, canvas size and Path2D command, in order.
function makeRecorder() {
  const log = [];
  let paths = 0, gradients = 0;
  const canvas = { width: 0, height: 0 };
  const canvasProxy = new Proxy(canvas, {
    set(target, key, value) { log.push(['canvas.' + String(key), value]); target[key] = value; return true; }
  });
  class Path2D {
    constructor() { this.__path = ++paths; log.push(['Path2D', this.__path]); }
  }
  for (const name of PATH_METHODS) {
    Path2D.prototype[name] = function (...args) { log.push(['path.' + name, this.__path, ...args.map(ref)]); };   // addPath logs { path }
  }
  const ref = v => (v instanceof Path2D ? { path: v.__path } : v && v.__gradient ? { gradient: v.__gradient } : v);
  const gradient = (kind, args) => {
    const id = ++gradients;
    log.push([kind, id, ...args]);
    return { __gradient: id, addColorStop: (offset, color) => log.push(['addColorStop', id, offset, color]) };
  };
  const state = {};
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === 'canvas') return canvasProxy;
      if (key === 'createRadialGradient' || key === 'createLinearGradient') return (...args) => gradient(key, args);
      if (typeof key === 'string' && CTX_METHODS.has(key)) return (...args) => { log.push([key, ...args.map(ref)]); };
      return target[key];
    },
    set(target, key, value) { log.push(['set', String(key), ref(value)]); target[key] = value; return true; }
  });
  return { ctx, canvas: canvasProxy, Path2D, log };
}

// Numbers rounded to 1e-6 (and -0 made 0), so two traces can be compared exactly.
function normalize(log) {
  const fix = v => {
    if (typeof v === 'number') { const r = Math.round(v * ROUND) / ROUND; return Object.is(r, -0) ? 0 : r; }
    if (Array.isArray(v)) return v.map(fix);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)]));
    return v;
  };
  return log.map(fix);
}

function scriptOf(file) {
  const html = fs.readFileSync(file, 'utf8');
  const start = html.indexOf('<script>'), end = html.lastIndexOf('</script>');
  if (start < 0 || end < start) throw new Error('No inline script was found in ' + path.basename(file) + '.');
  return html.slice(start + '<script>'.length, end);
}

// A stub element: enough of the DOM for the mock's own setup code, with its event listeners kept for the tests.
function stubElement(canvas) {
  const listeners = {};
  return {
    style: { transform: '', setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} },
    attributes: {}, textContent: '', hidden: false, firstChild: canvas || null, listeners,
    setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return this.attributes[k]; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    append() {}, setPointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 170, height: 170, right: 170, bottom: 170 }; }
  };
}

// The canvas the mock draws into: its context and size go to whichever recorder the test chose.
function mockCanvas(session) {
  return {
    getContext() { return session.recorder.ctx; },
    get width() { return session.recorder.canvas.width; }, set width(v) { session.recorder.canvas.width = v; },
    get height() { return session.recorder.canvas.height; }, set height(v) { session.recorder.canvas.height = v; }
  };
}

function voiceContext(session, seed) {
  const elements = new Map(), held = [];
  const element = sel => {
    if (!elements.has(sel)) elements.set(sel, stubElement(/^#orb\d$/.test(sel) ? mockCanvas(session) : null));
    return elements.get(sel);
  };
  const sandbox = {
    document: {
      querySelector: element, querySelectorAll: () => [], createElement: () => stubElement(null),
      documentElement: { style: { setProperty() {} } }, title: ''
    },
    matchMedia: () => ({ matches: false }), innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { protocol: 'file:', hostname: '', search: '' }, URLSearchParams,
    requestAnimationFrame: fn => { held.push(['raf', fn]); return held.length; },
    setTimeout: (fn, ms) => { held.push(['timeout', fn, ms]); return held.length; },
    performance: { now: () => session.now }, navigator: {}, addEventListener() {}, Path2D: makeRecorder().Path2D
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext('Math.random = ' + seededSource(seed), context);
  return { context, elements, held };
}

// The seeded generator rebuilt inside the vm, so the mock's Math.random needs nothing from outside.
function seededSource(seed) {
  return '(' + seededRandom.toString() + ')(' + (seed >>> 0) + ')';
}

const EXPOSE = `({ waterBody, disturb, integrateSkin, drawWater, pushVoice, integrateVoice, onWord, step, bounds, home, spot,
  TAU, VOICE, TALK, samples, angles, clamp, models, bodies, orbs, S,
  set(name, value) {
    if (name === 'jiggle') jiggle = value; else if (name === 'paused') paused = value; else if (name === 'phase') phase = value;
    else if (name === 'strength') strength = value; else if (name === 'diameter') diameter = value;
    else throw new Error('The mock has no setting called ' + name + '.');
  },
  get(name) { return { jiggle, paused, phase, strength, diameter }[name]; } })`;

// Loads voice-orb-mock.html's whole script. Answers null when the mock is not in the repo.
function loadVoiceMock(opts = {}) {
  if (!fs.existsSync(VOICE_MOCK)) return null;
  const session = { now: 0, recorder: makeRecorder() };
  const { context, elements, held } = voiceContext(session, opts.seed === undefined ? 1 : opts.seed);
  vm.runInContext(scriptOf(VOICE_MOCK), context, { filename: 'voice-orb-mock.html' });
  const api = vm.runInContext(EXPOSE, context);
  return {
    api, elements, held, context, session,
    useRecorder(recorder) { session.recorder = recorder; context.Path2D = recorder.Path2D; },
    setGlobal(name, value) { context[name] = value; }
  };
}

function functionSource(text, name) {
  const at = text.indexOf('function ' + name + '(');
  if (at < 0) return null;
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
  }
  return null;
}

// Brady's first water mock: disturb and integrateSkin as he wrote them (the 1.0 Jiggle numbers).
function loadWaterMock() {
  if (!fs.existsSync(WATER_MOCK)) return null;
  const text = scriptOf(WATER_MOCK);
  const parts = ['disturb', 'integrateSkin'].map(n => functionSource(text, n));
  if (parts.some(p => !p)) return null;
  const context = vm.createContext({});
  vm.runInContext('let paused = false; const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));\n' + parts.join('\n'), context);
  return vm.runInContext('({ disturb, integrateSkin, setPaused(v) { paused = v; } })', context);
}

module.exports = { seededRandom, makeRecorder, normalize, loadVoiceMock, loadWaterMock, functionSource, scriptOf, ROOT, VOICE_MOCK, WATER_MOCK };
