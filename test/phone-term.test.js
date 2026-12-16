'use strict';
// The phone's Terminal tab (web/phone-term.js): xterm on the phone page, read-only, loaded only when a terminal is
// first opened (the computer's copy, at /x/xterm.js and /x/xterm.css), drawing the orb's real output from the replay
// then live pieces; fitted to the phone's width by font size, with sideways scroll only when even the smallest size is
// too wide; a start empties it, an exit, a closed orb and a stream that cannot open say so in a sentence, and the page
// tries again by itself. Run under Node on a made-up window, document, EventSource and Terminal; nothing is drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const term = require('../web/phone-term.js');

const settle = () => new Promise(r => setImmediate(r));

// An element just big enough for the view: children, attributes, classes and its width.
function element(tag) {
  const el = { tagName: tag.toUpperCase(), children: [], attrs: {}, classes: new Set(), dataset: {}, hidden: false, textContent: '', clientWidth: 0, parentNode: null, tabIndex: 0 };
  el.append = (...kids) => kids.forEach(k => { if (k.parentNode) k.parentNode.children = k.parentNode.children.filter(c => c !== k); k.parentNode = el; el.children.push(k); });
  el.remove = () => { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el); el.parentNode = null; };
  el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
  el.classList = { toggle: (c, on) => { if (on) el.classes.add(c); else el.classes.delete(c); }, contains: c => el.classes.has(c) };
  el.querySelector = sel => (sel === 'textarea' ? el.textarea || null : null);
  return el;
}

function fakeBrowser({ xterm = true, viewport = false, observer = false } = {}) {
  const sources = [], terms = [], timers = new Map(), listeners = {}, seen = { viewport: {}, observed: [], observers: [] };
  let next = 1;
  const head = element('head');
  const doc = {
    head,
    createElement: tag => {
      const el = element(tag);
      if (tag === 'canvas') el.getContext = () => ({ font: '', measureText: t => ({ width: t.length * 55 }) });
      return el;
    },
  };
  class FakeTerminal {
    constructor(opts) { this.opts = opts; this.options = { fontSize: opts.fontSize }; this.calls = []; terms.push(this); }
    open(el) { this.el = el; el.textarea = element('textarea'); this.calls.push(['open']); }
    write(d) { this.calls.push(['write', d]); }
    reset() { this.calls.push(['reset']); }
    resize(c, r) { this.calls.push(['resize', c, r]); }
    dispose() { this.calls.push(['dispose']); }
  }
  class FakeSource {
    constructor(url) { this.url = url; this.readyState = 0; this.handlers = {}; this.closed = false; sources.push(this); }
    addEventListener(name, fn) { this.handlers[name] = [...(this.handlers[name] || []), fn]; }
    close() { this.closed = true; this.readyState = 2; }
    fire(name, data) { (this.handlers[name] || []).forEach(fn => fn({ data: data === undefined ? undefined : JSON.stringify(data) })); }
  }
  const win = {
    EventSource: FakeSource,
    getComputedStyle: () => ({ paddingLeft: '8px', paddingRight: '8px' }),
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    addEventListener: (n, fn) => { listeners[n] = [...(listeners[n] || []), fn]; },
    removeEventListener: (n, fn) => { listeners[n] = (listeners[n] || []).filter(f => f !== fn); },
  };
  // An iPhone's keyboard shrinks the visual viewport, not the window; a box's own size change is seen by ResizeObserver.
  if (viewport) {
    win.visualViewport = { addEventListener: (n, fn) => { seen.viewport[n] = [...(seen.viewport[n] || []), fn]; },
      removeEventListener: (n, fn) => { seen.viewport[n] = (seen.viewport[n] || []).filter(f => f !== fn); } };
  }
  if (observer) {
    win.ResizeObserver = class { constructor(fn) { this.fn = fn; this.on = true; seen.observers.push(this); } observe(el) { seen.observed.push(el); } disconnect() { this.on = false; } };
  }
  // The script tag loads xterm: its onload puts Terminal on the window, as the real file does.
  const load = (ok = true) => {
    const script = head.children.find(c => c.tagName === 'SCRIPT');
    if (ok && xterm) { win.Terminal = FakeTerminal; script.onload(); } else script.onerror();
  };
  return { win, doc, head, sources, terms, timers, listeners, seen, load, tick: () => { const due = [...timers.values()]; timers.clear(); due.forEach(t => t.fn()); } };
}

test('fontFor fits the orb\'s columns to the phone\'s width by font size, and scrolls sideways only below the smallest size', () => {
  assert.deepEqual(term.fontFor({ width: 342, cols: 60, ratio: 0.55 }), { size: 10, scroll: false });
  assert.deepEqual(term.fontFor({ width: 342, cols: 40, ratio: 0.55 }), { size: 13, scroll: false }, 'never larger than the computer\'s own size');
  assert.deepEqual(term.fontFor({ width: 342, cols: 80, ratio: 0.55 }), { size: 9, scroll: true }, 'never smaller than 9 px, so it reads on a phone; then sideways');
  assert.deepEqual(term.fontFor({ width: 342, cols: 120, ratio: 0.55 }), { size: 9, scroll: true }, 'too many columns: the smallest size, then sideways');
  assert.deepEqual(term.fontFor({}), { size: 9, scroll: false });
  assert.deepEqual(term.fontFor({ width: 'x', cols: -1, ratio: 9 }), { size: 9, scroll: false });
  assert.equal(term.termUrl('main'), '/api/phone/orb/main/term');
  assert.equal(term.termUrl('pc1 x'), '/api/phone/orb/pc1%20x/term');
});

test('the view loads xterm once, read-only, and draws the replay, then each piece, a start and a new size', async () => {
  const b = fakeBrowser();
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_estimates' });
  assert.deepEqual(b.head.children.map(c => [c.tagName, c.href || c.src]), [['LINK', '/x/xterm.css'], ['SCRIPT', '/x/xterm.js']]);
  assert.equal(v.el.children[1].textContent, 'Opening the terminal.');
  b.load();
  await settle();
  const t = b.terms[0];
  assert.equal(t.opts.disableStdin, true);
  assert.equal(t.opts.fontFamily, 'Consolas, monospace');
  assert.equal(t.opts.cursorInactiveStyle, 'none');
  assert.equal(t.opts.linkHandler.activate(), undefined, 'a link in the output opens nothing on the phone');
  assert.deepEqual([t.el.textarea.attrs.readonly, t.el.textarea.attrs.inputmode, t.el.textarea.tabIndex], ['', 'none', -1], 'tapping it never brings up the keyboard');
  assert.equal(b.sources[0].url, '/api/phone/orb/pc1_estimates/term');
  const slot = element('div');
  v.mount(slot);
  assert.equal(v.el.parentNode, slot);
  v.el.children[0].clientWidth = 358;
  b.sources[0].fire('replay', { data: 'Hello\r\n', running: true, startedAt: 1, ended: 0, cols: 80, rows: 24 });
  assert.deepEqual(t.calls.slice(1), [['reset'], ['resize', 80, 24], ['write', 'Hello\r\n']]);
  assert.equal(t.options.fontSize, 9);
  assert.equal(v.el.children[1].hidden, true, 'a running terminal says nothing under it');
  b.sources[0].fire('data', { d: '> ' });
  b.sources[0].fire('started', { startedAt: 2 });
  b.sources[0].fire('resize', { cols: 120, rows: 30 });
  assert.deepEqual(t.calls.slice(4), [['write', '> '], ['reset'], ['resize', 120, 30]]);
  assert.equal(t.options.fontSize, 9);
  assert.equal(v.el.classes.has('scrolls'), true, 'past the smallest size it scrolls sideways');
  b.sources[0].fire('data', 'not json');
  b.sources[0].fire('resize', { cols: 0, rows: 0 });
  assert.equal(t.calls.length, 7, 'nothing that is not a piece is written, and no size that is not one is taken');
  const again = term.createTermView({ win: b.win, doc: b.doc, orb: 'main', main: true });
  await settle();
  assert.equal(b.head.children.length, 2, 'xterm is loaded once a page');
  assert.equal(b.sources[1].url, '/api/phone/orb/main/term');
  again.stop();
});

test('it says when Claude Code is not running, ended or the orb closed, and the main orb in its own words', async () => {
  const b = fakeBrowser();
  b.win.Terminal = null;
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_x' });
  b.load();
  await settle();
  const note = v.el.children[1];
  b.sources[0].fire('replay', { data: '', running: false, startedAt: 0, ended: 0, cols: 0, rows: 0 });
  assert.equal(note.textContent, 'Claude Code is not running in this orb.');
  assert.deepEqual(b.terms[0].calls.slice(-1), [['resize', 80, 24]], 'no size given: 80 by 24');
  b.sources[0].fire('started', { startedAt: 5 });
  assert.equal(note.hidden, true);
  b.sources[0].fire('exit', { code: 0 });
  assert.equal(note.textContent, 'Claude Code ended in this orb.');
  b.sources[0].fire('gone', {});
  assert.equal(note.textContent, 'This orb closed.');
  assert.equal(b.sources[0].closed, true);
  const m = term.createTermView({ win: b.win, doc: b.doc, orb: 'main', main: true });
  await settle();
  b.sources[1].fire('replay', { data: '', running: false });
  assert.equal(m.el.children[1].textContent, 'The main orb\'s Claude Code has not started yet.');
  b.sources[1].fire('exit', { code: 1 });
  assert.equal(m.el.children[1].textContent, 'The main orb\'s Claude Code ended.');
});

test('a stream that cannot open says so and is tried again later, a little later each time; one that is retrying is left to the browser', async () => {
  const b = fakeBrowser();
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_x' });
  b.load();
  await settle();
  b.sources[0].readyState = 0;
  b.sources[0].fire('error');
  assert.equal(b.timers.size, 0, 'the browser tries again by itself');
  b.sources[0].readyState = 2;
  b.sources[0].fire('error');
  assert.equal(v.el.children[1].textContent, 'The terminal cannot be shown right now, so the page tries again by itself.');
  assert.deepEqual([...b.timers.values()].map(t => t.ms), [5000]);
  b.tick();
  assert.equal(b.sources.length, 2);
  b.sources[1].readyState = 2;
  b.sources[1].fire('error');
  assert.deepEqual([...b.timers.values()].map(t => t.ms), [10000]);
  b.tick();
  b.sources[2].fire('replay', { data: 'back', running: true, cols: 80, rows: 24 });
  b.sources[2].readyState = 2;
  b.sources[2].fire('error');
  assert.deepEqual([...b.timers.values()].map(t => t.ms), [5000], 'a stream that worked starts the count again');
  v.stop();
  assert.equal(b.timers.size, 0);
});

test('stop closes the stream, frees the terminal, takes the view off the page and stops fitting it', async () => {
  const b = fakeBrowser();
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_x' });
  b.load();
  await settle();
  const slot = element('div');
  v.mount(slot);
  assert.equal((b.listeners.resize || []).length, 1, 'a turned phone fits it again');
  v.stop();
  assert.equal(b.sources[0].closed, true);
  assert.deepEqual(b.terms[0].calls.slice(-1), [['dispose']]);
  assert.equal(slot.children.length, 0);
  assert.equal((b.listeners.resize || []).length, 0);
  v.mount(slot);
  assert.equal(slot.children.length, 0, 'a stopped view is never put back');
});

test('without xterm on the phone it says the terminal could not load, and a view stopped before xterm came opens nothing', async () => {
  const b = fakeBrowser({ xterm: false });
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_x' });
  b.load(false);
  await settle();
  assert.equal(v.el.children[1].textContent, 'The terminal could not load on this phone.');
  assert.equal(b.sources.length, 0);
  const c = fakeBrowser();
  const early = term.createTermView({ win: c.win, doc: c.doc, orb: 'pc1_x' });
  early.stop();
  c.load();
  await settle();
  assert.deepEqual([c.terms.length, c.sources.length], [0, 0]);
  assert.throws(() => term.createTermView({}), /needs the page/);
});

test('rowsFor keeps the orb\'s own rows at least, and adds rows to fill a taller room', () => {
  assert.equal(term.rowsFor({ height: 600, rowPx: 12.5, rows: 30 }), 48, 'the room holds 48 rows');
  assert.equal(term.rowsFor({ height: 200, rowPx: 12.5, rows: 30 }), 30, 'never fewer than the orb\'s own, so its screen lands where it should');
  assert.equal(term.rowsFor({ height: 0, rowPx: 12.5, rows: 30 }), 30, 'not on the page yet');
  assert.equal(term.rowsFor({ height: 600, rowPx: 0, rows: 30 }), 30);
  assert.equal(term.rowsFor({ height: 1e9, rowPx: 1, rows: 30 }), 1000, 'at most 1,000 rows');
  assert.equal(term.rowsFor({}), 24, 'no size known: 24');
  assert.equal(term.rowsFor(null), 24);
});

test('the terminal fills the height between the tabs and the message box, and fits again when the keyboard opens or the phone turns', async () => {
  const b = fakeBrowser({ viewport: true, observer: true });
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'main', main: true });
  b.load();
  await settle();
  const t = b.terms[0], box = v.el.children[0];
  v.mount(element('div'));
  box.clientWidth = 358;
  box.clientHeight = 600;
  b.sources[0].fire('replay', { data: 'Hello\r\n', running: true, cols: 60, rows: 30 });
  assert.equal(t.options.fontSize, 10, '60 columns fit at 10 px');
  assert.deepEqual(t.calls.slice(-2), [['resize', 60, 48], ['write', 'Hello\r\n']], 'its own 60 columns, and 48 rows to fill the room (30 are its own), before the replay is written');
  b.sources[0].fire('resize', { cols: 60, rows: 50 });
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 50]], 'an orb with more rows than the room keeps them all');
  b.sources[0].fire('resize', { cols: 60, rows: 20 });
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 48]]);
  box.clientHeight = 300;
  b.seen.viewport.resize.forEach(fn => fn());
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 24]], 'the keyboard opened: the room is smaller');
  box.clientHeight = 450;
  b.seen.observers[0].fn([]);
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 36]], 'the box changed size');
  assert.deepEqual(b.seen.observed, [box], 'it watches its own box');
  const before = t.calls.length;
  b.seen.observers[0].fn([]);
  assert.equal(t.calls.length, before, 'the same room asks for no new size');
  v.stop();
  assert.equal(b.seen.viewport.resize.length, 0, 'stopped, it hears the keyboard no more');
  assert.equal(b.seen.observers[0].on, false);
});