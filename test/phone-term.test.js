'use strict';
// The phone's Terminal tab (web/phone-term.js, PT decisions 1 to 3): xterm on the phone page, loaded only when a
// terminal is first opened (the computer's copy, at /x/xterm.js and /x/xterm.css, then its links addon), drawing the
// orb's real output from the replay then live pieces. While Claude Code runs the phone takes the terminal's size, the
// grid its box holds at 12 px, so the whole terminal shows; a grid the computer holds is fitted to the phone's width by
// font size, with sideways scroll only when even the smallest size is too wide. It is typed straight into (xterm's own
// text box, PX decision 4), with the picker keys only while the orb waits for one and the microphone's words as a paste
// with no Enter, never a terminal's own answers; web links open in a page of their own; a start
// empties it, an exit, a closed orb and a stream that cannot open say so in a sentence, and the page tries again by
// itself. Run under Node on a made-up window, document, EventSource, fetch and Terminal; nothing is drawn or typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const term = require('../web/phone-term.js');

const settle = () => new Promise(r => setImmediate(r));
// The view: its frame (the box that scrolls, then the dock with the picker keys and the microphone), then its note.
const boxOf = v => v.el.children[0].children[0];
const dockOf = v => v.el.children[0].children[1];

// An element just big enough for the view: children, attributes, classes and its width.
function element(tag) {
  const el = { tagName: tag.toUpperCase(), children: [], attrs: {}, classes: new Set(), dataset: {}, hidden: false, textContent: '', clientWidth: 0, parentNode: null, tabIndex: 0, value: '', style: {} };
  el.append = (...kids) => kids.forEach(k => { if (k.parentNode) k.parentNode.children = k.parentNode.children.filter(c => c !== k); k.parentNode = el; el.children.push(k); });
  el.remove = () => { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el); el.parentNode = null; };
  el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
  el.classList = { toggle: (c, on) => { if (on) el.classes.add(c); else el.classes.delete(c); }, contains: c => el.classes.has(c), add: c => el.classes.add(c) };
  el.querySelector = sel => (sel === 'textarea' ? el.textarea || null : sel === '.composition-view' ? el.composition || null : null);
  el.listeners = {};
  el.addEventListener = (n, fn) => { el.listeners[n] = [...(el.listeners[n] || []), fn]; };
  el.fire = (n, e = {}) => (el.listeners[n] || []).forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, ...e }));
  el.contains = other => other === el || el.children.some(c => c.contains && c.contains(other));
  el.focus = () => { el.focused = true; };
  return el;
}

function fakeBrowser({ xterm = true, viewport = false, observer = false, posts = null, links = false } = {}) {
  const sources = [], terms = [], timers = new Map(), listeners = {}, seen = { viewport: {}, observed: [], observers: [] }, opened = [];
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
    constructor(opts) { this.opts = opts; this.options = { fontSize: opts.fontSize }; this.calls = []; this.modes = { applicationCursorKeysMode: false }; this.addons = []; terms.push(this); }
    onData(fn) { this.type = fn; }
    focus() { this.focused = (this.focused || 0) + 1; }
    hasSelection() { return this.selected === true; }
    loadAddon(a) { this.addons.push(a); }
    open(el) { this.el = el; el.textarea = element('textarea'); el.composition = element('div'); this.calls.push(['open']); }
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
    open: (url, target, features) => { opened.push([url, target, features]); },
  };
  // posts: a list the page's posts go to, each answered by the test (answer(status, json)).
  if (posts) {
    win.fetch = (url, init) => new Promise(resolve => posts.push({ url, init, body: JSON.parse(init.body), answer: (status = 200, json = {}) => resolve({ status, json: async () => json }) }));
  }
  // An iPhone's keyboard shrinks the visual viewport, not the window; a box's own size change is seen by ResizeObserver.
  if (viewport) {
    win.visualViewport = { addEventListener: (n, fn) => { seen.viewport[n] = [...(seen.viewport[n] || []), fn]; },
      removeEventListener: (n, fn) => { seen.viewport[n] = (seen.viewport[n] || []).filter(f => f !== fn); } };
  }
  if (observer) {
    win.ResizeObserver = class { constructor(fn) { this.fn = fn; this.on = true; seen.observers.push(this); } observe(el) { seen.observed.push(el); } disconnect() { this.on = false; } };
  }
  // The script tags load xterm, then its links addon: each onload puts its global on the window, as the real files do.
  const load = async (ok = true) => {
    const script = head.children.find(c => c.tagName === 'SCRIPT');
    if (ok && xterm) { win.Terminal = FakeTerminal; script.onload(); } else script.onerror();
    await settle();
    const addon = head.children.filter(c => c.tagName === 'SCRIPT')[1];
    if (!addon) return;
    if (links) { win.WebLinksAddon = { WebLinksAddon: class { constructor(fn) { this.open = fn; } } }; addon.onload(); } else addon.onerror();
    await settle();
  };
  const run = ms => [...timers.entries()].filter(([, t]) => ms === undefined || t.ms === ms).forEach(([id, t]) => { timers.delete(id); t.fn(); });
  return { win, doc, head, sources, terms, timers, listeners, seen, load, opened, run, tick: () => { const due = [...timers.values()]; timers.clear(); due.forEach(t => t.fn()); } };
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

test('the view loads xterm once with its links addon, takes keys like a terminal, and draws the replay, then each piece, a start and a new size', async () => {
  const b = fakeBrowser();
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_estimates' });
  assert.deepEqual(b.head.children.map(c => [c.tagName, c.href || c.src]), [['LINK', '/x/xterm.css'], ['SCRIPT', '/x/xterm.js']]);
  assert.equal(v.el.children[1].textContent, 'Opening the terminal.');
  await b.load();
  assert.deepEqual(b.head.children.map(c => c.href || c.src), ['/x/xterm.css', '/x/xterm.js', '/x/xterm-links.js'], 'then its links addon');
  const t = b.terms[0];
  assert.equal(t.opts.disableStdin, undefined, 'it takes keys');
  assert.equal(t.opts.fontFamily, 'Consolas, monospace');
  assert.equal(t.opts.cursorInactiveStyle, 'none');
  assert.equal(t.opts.linkHandler.allowNonHttpProtocols, false);
  const box = t.el.textarea.attrs;
  assert.deepEqual([box.autocorrect, box.autocapitalize, box.spellcheck, box.autocomplete, box.enterkeyhint, box.readonly, box.inputmode], ['off', 'off', 'false', 'off', 'send', undefined, undefined],
    'its text box takes the phone\'s keyboard as a terminal does, its Return marked send');
  assert.equal(b.sources[0].url, '/api/phone/orb/pc1_estimates/term');
  const slot = element('div');
  v.mount(slot);
  assert.equal(v.el.parentNode, slot);
  boxOf(v).clientWidth = 358;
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
  assert.equal(b.head.children.length, 3, 'xterm and its addon are loaded once a page');
  assert.equal(b.sources[1].url, '/api/phone/orb/main/term');
  again.stop();
});

test('it says when Claude Code is not running, ended or the orb closed, and the main orb in its own words', async () => {
  const b = fakeBrowser();
  b.win.Terminal = null;
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_x' });
  await b.load();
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
  await b.load();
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
  await b.load();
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
  await b.load(false);
  await settle();
  assert.equal(v.el.children[1].textContent, 'The terminal could not load on this phone.');
  assert.equal(b.sources.length, 0);
  const c = fakeBrowser();
  const early = term.createTermView({ win: c.win, doc: c.doc, orb: 'pc1_x' });
  early.stop();
  await c.load();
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
  await b.load();
  await settle();
  const t = b.terms[0], box = boxOf(v);
  v.mount(element('div'));
  box.clientWidth = 358;
  box.clientHeight = 600;
  b.sources[0].fire('replay', { data: 'Hello\r\n', running: true, cols: 60, rows: 30 });
  assert.equal(t.options.fontSize, 10, '60 columns fit at 10 px');
  assert.deepEqual(t.calls.slice(-2), [['resize', 60, 44], ['write', 'Hello\r\n']], 'its own 60 columns, and 44 rows to fill the room (30 are its own), before the replay is written');
  b.sources[0].fire('resize', { cols: 60, rows: 50 });
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 50]], 'an orb with more rows than the room keeps them all');
  b.sources[0].fire('resize', { cols: 60, rows: 20 });
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 44]]);
  box.clientHeight = 300;
  b.seen.viewport.resize.forEach(fn => fn());
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 22]], 'the keyboard opened: the room is smaller');
  box.clientHeight = 450;
  b.seen.observers[0].fn([]);
  assert.deepEqual(t.calls.slice(-1), [['resize', 60, 33]], 'the box changed size');
  assert.deepEqual(b.seen.observed, [box], 'it watches its own box');
  const before = t.calls.length;
  b.seen.observers[0].fn([]);
  assert.equal(t.calls.length, before, 'the same room asks for no new size');
  v.stop();
  assert.equal(b.seen.viewport.resize.length, 0, 'stopped, it hears the keyboard no more');
  assert.equal(b.seen.observers[0].on, false);
});
// A view on the page with a room, its stream open and Claude Code running at the computer's grid.
async function running({ width = 358, height = 616, cols = 120, rows = 40, ...more } = {}) {
  const posts = [];
  const b = fakeBrowser({ posts, viewport: true, ...more });
  b.win.getComputedStyle = () => ({ paddingLeft: '8px', paddingRight: '8px', paddingTop: '8px', paddingBottom: '8px' });
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'main', main: true });
  await b.load();
  const t = b.terms[0], box = boxOf(v);
  v.mount(element('div'));
  box.clientWidth = width;
  box.clientHeight = height;
  b.sources[0].fire('replay', { data: '> ', running: true, cols, rows });
  return { b, v, t, box, posts };
}
const sizePosts = posts => posts.filter(p => p.url.endsWith('/size'));

test('gridFor: the columns and rows a phone\'s room holds at 12 px, within what a terminal may be', () => {
  assert.deepEqual(term.gridFor({ width: 342, height: 600, ratio: 0.55, rowPx: 15 }), { cols: 50, rows: 40 });
  assert.deepEqual(term.gridFor({ width: 100, height: 20, ratio: 0.55, rowPx: 15 }), { cols: 20, rows: 6 }, 'never under 20 by 6');
  assert.deepEqual(term.gridFor({ width: 9000, height: 9000, ratio: 0.55, rowPx: 15 }), { cols: 400, rows: 200 });
  assert.equal(term.gridFor({ width: 342, height: 0, ratio: 0.55, rowPx: 15 }), null, 'not on the page yet');
  assert.equal(term.gridFor({ width: 342, height: 600, ratio: 2, rowPx: 15 }), null);
  assert.equal(term.gridFor(null), null);
  assert.equal(term.routeOf('pc1 x', 'keys'), '/api/phone/orb/pc1%20x/keys');
});

test('on screen with Claude Code running, the phone takes the terminal\'s size: the whole grid at 12 px, and fewer rows when the keyboard opens', async () => {
  const { b, t, box, posts } = await running();
  assert.equal(sizePosts(posts).length, 0, 'asked once the room settles');
  b.run(150);
  await settle();
  assert.deepEqual(sizePosts(posts).map(p => [p.url, p.body]), [['/api/phone/orb/main/size', { cols: 50, rows: 37 }]]);
  assert.equal(sizePosts(posts)[0].init.credentials, 'same-origin');
  sizePosts(posts)[0].answer(200, { ok: true, cols: 50, rows: 37 });
  b.sources[0].fire('resize', { cols: 50, rows: 37 });
  assert.equal(t.options.fontSize, 12, 'its own grid, at 12 px');
  assert.deepEqual(t.calls.at(-1), ['resize', 50, 37], 'every row of it, no more');
  await settle();
  box.clientHeight = 316;
  b.seen.viewport.resize.forEach(fn => fn());
  b.run(150);
  await settle();
  assert.deepEqual(sizePosts(posts).at(-1).body, { cols: 50, rows: 18 }, 'the keyboard opened: fewer rows, asked at once as it holds the size');
});

test('while the computer holds its own size the phone draws that grid fitted, keeps its own room for the next keys, and typing takes the size again', async () => {
  const { b, t, box, posts } = await running();
  b.run(150);
  await settle();
  sizePosts(posts)[0].answer(200);
  b.sources[0].fire('resize', { cols: 50, rows: 37 });
  await settle();
  b.sources[0].fire('resize', { cols: 120, rows: 40 });
  assert.equal(t.options.fontSize, 9, 'the computer used it again: its 120 columns at the smallest size');
  box.clientHeight = 316;
  b.seen.viewport.resize.forEach(fn => fn());
  b.run(150);
  await settle();
  assert.equal(sizePosts(posts).length, 1, 'a new room does not take it from the computer by itself');
  t.type('y');
  await settle();
  const typed = posts.filter(p => p.url.endsWith('/keys'));
  assert.deepEqual(typed.map(p => p.body), [{ d: 'y', cols: 50, rows: 18 }], 'the keys carry the room it has now, so typing takes the size');
  typed[0].answer(200);
});

test('keys: xterm\'s go straight to Claude Code and follow the newest line; a terminal\'s own answers are never sent', async () => {
  const { t, box, posts } = await running();
  const keyPosts = () => posts.filter(p => p.url === '/api/phone/orb/main/keys');
  t.type('\x1b[I');
  t.type('\x1b[?62;22c');
  await settle();
  assert.equal(keyPosts().length, 0, 'the computer\'s terminal answers Claude Code already');
  box.scrollHeight = 900;
  box.scrollTop = 0;
  box.fire('scroll');
  t.type('/compact');
  await settle();
  assert.deepEqual(keyPosts().map(p => p.body.d), ['/compact']);
  assert.equal(box.scrollTop, 900, 'typing follows the newest line again, so the input line is in sight');
  keyPosts()[0].answer(200);
  t.type('\r');
  await settle();
  assert.equal(keyPosts()[1].body.d, '\r', 'Return is Enter');
  keyPosts()[1].answer(200);
});

test('typing goes through xterm\'s own text box exactly once: the view hears it before xterm and sends what the box gained', async () => {
  const { t, posts } = await running();
  const area = t.el.textarea, screen = t.el;
  const fire = (type, init) => {
    const e = { type, target: area, ...init, preventDefault() { e.prevented = true; }, stopPropagation() { e.stopped = true; } };
    (screen.listeners[type] || []).forEach(fn => fn(e));
    return e;
  };
  const down = fire('keydown', { key: 'y', keyCode: 89 });
  assert.equal(down.stopped, true, 'xterm never sees the letter');
  area.value = 'y';
  area.selectionStart = area.selectionEnd = 1;
  fire('input', { inputType: 'insertText', data: 'y' });
  await settle();
  assert.deepEqual(posts.filter(p => p.url.endsWith('/keys')).map(p => p.body.d), ['y']);
  const empty = fire('keydown', { key: 'Backspace', keyCode: 8 });
  assert.equal(empty.prevented, undefined, 'with a letter in the box, the box takes it out');
});

test('an IME\'s words show at the cursor while they are being made, in xterm\'s own composition view, and go once committed', async () => {
  const { t, posts } = await running();
  const area = t.el.textarea, view = t.el.composition, screen = t.el;
  area.style = { left: '84px', top: '336px' };
  const fire = (type, init) => (screen.listeners[type] || []).forEach(fn => fn({ type, target: area, preventDefault() {}, stopPropagation() {}, ...init }));
  fire('compositionstart', { data: '' });
  area.value = '\u65e5\u672c';
  fire('input', { inputType: 'insertCompositionText', data: area.value, isComposing: true });
  fire('compositionupdate', { data: '\u65e5\u672c' });
  assert.deepEqual([view.textContent, view.classes.has('active'), view.style.left, view.style.top, view.style.fontSize], ['\u65e5\u672c', true, '84px', '336px', '9px'],
    'shown where the cursor is, at the terminal\'s size');
  await settle();
  assert.equal(posts.filter(p => p.url.endsWith('/keys')).length, 0, 'nothing goes while it is being made');
  fire('compositionend', { data: '\u65e5\u672c' });
  await settle();
  assert.deepEqual([view.textContent, view.classes.has('active')], ['', false]);
  assert.deepEqual(posts.filter(p => p.url.endsWith('/keys')).map(p => p.body.d), ['\u65e5\u672c']);
});

test('keys that did not go, or a Claude Code that started, ended or was replayed afresh, start the typing mirror afresh', async () => {
  const { b, t, posts } = await running();
  const area = t.el.textarea, screen = t.el;
  const fire = (type, init) => (screen.listeners[type] || []).forEach(fn => fn({ type, target: area, preventDefault() {}, stopPropagation() {}, ...init }));
  const typeLine = text => { area.value = text; area.selectionStart = area.selectionEnd = text.length; fire('input', { inputType: 'insertText', data: text.slice(-1) }); };
  const keyPosts = () => posts.filter(p => p.url.endsWith('/keys'));
  typeLine('ab');
  await settle();
  keyPosts()[0].answer(409, { error: 'Claude Code is not running in this orb, so nothing was typed.' });
  await settle();
  assert.equal(area.value, '', 'the keys did not go: the box starts afresh');
  for (const [event, data] of [['started', { startedAt: 9 }], ['exit', { code: 0 }], ['replay', { data: '> ', running: true, cols: 120, rows: 40 }]]) {
    typeLine('xy');
    b.sources[0].fire(event, data);
    assert.equal(area.value, '', `after ${event} the box starts afresh`);
  }
});

test('a tap on the terminal opens the keyboard on it, unless it ended a selection', async () => {
  const { t, box } = await running();
  box.fire('click');
  assert.equal(t.focused, 1);
  t.selected = true;
  box.fire('click');
  assert.equal(t.focused, 1, 'a selection is left to be copied');
});

test('a tap on Jump to the newest line, or on a link in the output, never opens the keyboard over the terminal', async () => {
  const { t, box } = await running();
  const inside = matches => ({ closest: sel => (sel.split(',').map(s => s.trim()).some(s => matches.includes(s)) ? {} : null) });
  box.fire('click', { target: inside(['button', '.jump-bar']) });
  assert.equal(t.focused, undefined, 'Jump keeps the person reading, with no keyboard over half the terminal');
  box.fire('click', { target: inside(['a']) });
  assert.equal(t.focused, undefined, 'a link opens, and the keyboard stays down');
  box.fire('click', { target: inside([]) });
  assert.equal(t.focused, 1, 'a tap on the terminal itself still opens the keyboard on it');
  box.fire('click', { target: {} });
  assert.equal(t.focused, 2, 'a target that cannot say where it is counts as the terminal');
  t.opts.linkHandler.activate({}, 'https://example.com/report');
  box.fire('click', { target: inside([]) });
  assert.equal(t.focused, 2, 'a link xterm drew in the output opened in a page of its own, and the tap opens no keyboard');
});

test('the tap on a link the links addon found opens no keyboard either', async () => {
  const { b, t, box } = await running({ links: true });
  t.addons[0].open({}, 'https://example.com/report');
  assert.deepEqual(b.opened.map(o => o[0]), ['https://example.com/report']);
  box.fire('click', { target: {} });
  assert.equal(t.focused, undefined);
});

test('the picker keys show only while the orb waits for a key or a picker, and send exactly what a picker needs', async () => {
  const { b, v, t, posts } = await running();
  const pick = dockOf(v).children[0];
  assert.equal(pick.className, 'term-pick');
  assert.equal(pick.hidden, true, 'nothing waits: no keys');
  assert.equal(v.waits(), '');
  b.sources[0].fire('wait', { wait: 'picker' });
  assert.deepEqual([pick.hidden, v.waits(), v.el.classes.has('waits')], [false, 'picker', true]);
  assert.deepEqual(pick.children.map(k => k.dataset.key), ['up', 'down', 'enter', 'esc']);
  t.modes.applicationCursorKeysMode = true;
  pick.children[1].fire('click');
  await settle();
  const keyPosts = () => posts.filter(p => p.url.endsWith('/keys'));
  assert.equal(keyPosts()[0].body.d, '\x1bOB', 'down, as the terminal asked for the arrows');
  keyPosts()[0].answer(200);
  await settle();
  pick.children[2].fire('click');
  await settle();
  assert.equal(keyPosts()[1].body.d, '\r');
  b.sources[0].fire('wait', { wait: '' });
  assert.equal(pick.hidden, true, 'the wait ended: the keys hide again');
  for (const [event, data] of [['wait', { wait: 'keys' }], ['exit', { code: 0 }], ['wait', { wait: 'auth' }], ['started', { startedAt: 3 }], ['wait', { wait: 'question' }]]) b.sources[0].fire(event, data);
  assert.equal(pick.hidden, true, 'an exit or a start ends a wait; a question asked in words is no key wait');
  b.sources[0].fire('wait', { wait: 'keys' });
  b.sources[0].fire('replay', { data: '> ', running: true, cols: 120, rows: 40 });
  assert.equal(pick.hidden, true, 'a fresh replay starts with nothing waiting, until the stream says so again');
});

test('the microphone sits at the end of the terminal\'s room, marked for web/phone-voice.js; its words go in as one paste with no Enter', async () => {
  const { v, posts } = await running();
  const voice = dockOf(v).children[1];
  assert.equal(voice.className, 'term-voice');
  const area = voice.children[0];
  assert.deepEqual([area.tagName, area.attrs['data-voice'], area.attrs.tabindex, area.attrs['aria-hidden'], area.id], ['TEXTAREA', 'term', '-1', 'true', 'term-voice-main']);
  assert.equal(area.className, 'term-voice-box vh', 'never seen, never focused: only the mic beside it shows');
  area.value = 'Use the second price column';
  area.fire('input');
  await settle();
  assert.deepEqual(posts.filter(p => p.url.endsWith('/keys')).map(p => p.body.d), ['\x1b[200~Use the second price column\x1b[201~'], 'no Enter: put right, then sent with Return');
  assert.equal(area.value, '', 'emptied for the next recording');
  area.value = '   ';
  area.fire('input');
  await settle();
  assert.equal(posts.filter(p => p.url.endsWith('/keys')).length, 1, 'no words: nothing');
});

test('a refused key post says why under the terminal, and the next one that goes clears it', async () => {
  const { t, v, posts } = await running();
  const note = v.el.children[1];
  t.type('x');
  await settle();
  posts.find(p => p.url.endsWith('/keys')).answer(409, { error: 'The main orb\'s Claude Code is not running, so nothing was typed.' });
  await settle();
  assert.deepEqual([note.hidden, note.textContent], [false, 'The main orb\'s Claude Code is not running, so nothing was typed.']);
  t.type('z');
  await settle();
  posts.filter(p => p.url.endsWith('/keys'))[1].answer(200);
  await settle();
  assert.equal(note.hidden, true);
});

test('stopped, the view tells the route the phone no longer shows the terminal; one that never asked tells nothing', async () => {
  const { b, v, posts } = await running();
  b.run(150);
  await settle();
  v.stop();
  await settle();
  const leave = sizePosts(posts).at(-1);
  assert.deepEqual([leave.body, leave.init.keepalive], [{ leave: true }, true]);
  const quiet = await running();
  quiet.b.sources[0].fire('replay', { data: '', running: false, cols: 0, rows: 0 });
  quiet.v.stop();
  await settle();
  assert.equal(sizePosts(quiet.posts).length, 0, 'Claude Code not running: the phone never took the size');
});

test('links in the output open in a page of their own, web addresses only; the links addon is used when it loaded', async () => {
  const b = fakeBrowser({ links: true });
  term.createTermView({ win: b.win, doc: b.doc, orb: 'o1' });
  await b.load();
  const t = b.terms[0];
  t.opts.linkHandler.activate({}, 'https://claude.ai/public/artifacts/abc');
  t.opts.linkHandler.activate({}, 'file:///etc/passwd');
  t.opts.linkHandler.activate({}, 'javascript:alert(1)');
  assert.equal(t.addons.length, 1);
  t.addons[0].open({}, 'http://localhost:3000/');
  assert.deepEqual(b.opened, [['https://claude.ai/public/artifacts/abc', '_blank', 'noopener,noreferrer'], ['http://localhost:3000/', '_blank', 'noopener,noreferrer']]);
  assert.equal(term.openLink({}, 'https://example.com'), false, 'a page that cannot open one says so');
});

test('the visual viewport is given to the page for its layout, and the keyboard marked open', async () => {
  const b = fakeBrowser({ viewport: true });
  const set = {};
  b.doc.documentElement = { style: { setProperty: (k, val) => { set[k] = val; } }, dataset: {} };
  b.win.innerHeight = 844;
  b.win.visualViewport.height = 844;
  b.win.visualViewport.offsetTop = 0;
  term.createTermView({ win: b.win, doc: b.doc, orb: 'o1' });
  assert.deepEqual([set['--vvh'], set['--vvtop'], b.doc.documentElement.dataset.keyboard], ['844px', '0px', '']);
  b.win.visualViewport.height = 508;
  b.win.visualViewport.offsetTop = 12;
  b.seen.viewport.scroll.forEach(fn => fn());
  assert.deepEqual([set['--vvh'], set['--vvtop'], b.doc.documentElement.dataset.keyboard], ['508px', '12px', 'open']);
});

test('brought on screen by a tap, the home\'s main orb scrolls into view once; the field typed in keeps the focus when the view moves', async () => {
  const b = fakeBrowser();
  const scrolled = [];
  const card = { scrollIntoView: o => scrolled.push(o) };
  const slot = element('div'), next = element('div');
  slot.closest = sel => (sel === '.main-card' ? card : null);
  next.closest = slot.closest;
  b.win.navigator = { userActivation: { isActive: true } };
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'main', main: true });
  v.mount(slot);
  v.mount(slot);
  assert.deepEqual(scrolled, [{ block: 'end', behavior: 'smooth' }]);
  await b.load();
  const input = b.terms[0].el.textarea;
  b.doc.activeElement = input;
  v.mount(next);
  assert.equal(v.el.parentNode, next);
  assert.equal(input.focused, undefined, 'still focused: nothing to give back');
  b.doc.activeElement = null;
  const c = fakeBrowser();
  c.win.navigator = { userActivation: { isActive: false } };
  term.createTermView({ win: c.win, doc: c.doc, orb: 'main', main: true }).mount(slot);
  assert.equal(scrolled.length, 1, 'opened by the page itself (a reload on Terminal): the home stays where it is');
});

test('a size post that was not heard is asked again later, a little later each time; one the route refused is not', async () => {
  const { b, posts } = await running();
  b.run(150);
  await settle();
  sizePosts(posts)[0].answer(0);
  await settle();
  b.run(1000);
  b.run(150);
  await settle();
  assert.equal(sizePosts(posts).length, 2, 'no answer: asked again a second later');
  sizePosts(posts)[1].answer(503);
  await settle();
  b.run(1000);
  b.run(150);
  await settle();
  assert.equal(sizePosts(posts).length, 2, 'the next wait is longer');
  b.run(2000);
  b.run(150);
  await settle();
  assert.equal(sizePosts(posts).length, 3);
  sizePosts(posts)[2].answer(409, { error: 'The terminal is not open on this phone, so its size stays as it is.' });
  await settle();
  b.run();
  await settle();
  assert.equal(sizePosts(posts).length, 3, 'refused: not asked again until the room changes');
});

test('a link carrying a name or password before its host never opens', () => {
  const opened = [];
  const win = { open: (...a) => opened.push(a) };
  const at = String.fromCharCode(64);   // built here, so the file holds no address that reads as an email
  assert.equal(term.openLink(win, `https://claude.ai${at}site.example/`), false, 'shows one site and opens another');
  assert.equal(term.openLink(win, `https://pat:word${at}site.example/`), false);
  assert.equal(term.openLink(win, 'https://claude.ai/artifact/0f3b'), true);
  assert.deepEqual(opened.map(a => a[0]), ['https://claude.ai/artifact/0f3b']);
});

// PT-INT fix 3: a slash command sent from Plain switches to Terminal (web/phone.js toTerminal) and says so on the
// document; the view of that orb comes into sight even with no tap, and fits again, so the picker shows whole.
test('a slash command sent from Plain brings that orb\'s view into sight and fits it; another orb\'s, or a view not on the page, stays as it is', async () => {
  const page = require('../web/phone.js');
  assert.equal(term.SLASH_EVENT, page.SLASH_EVENT, 'the terminal hears the event the page sends');
  const b = fakeBrowser();
  const heard = {};
  b.doc.addEventListener = (n, fn) => { heard[n] = [...(heard[n] || []), fn]; };
  b.doc.removeEventListener = (n, fn) => { heard[n] = (heard[n] || []).filter(f => f !== fn); };
  const say = orb => (heard[term.SLASH_EVENT] || []).forEach(fn => fn({ type: term.SLASH_EVENT, detail: { orb } }));
  b.win.navigator = { userActivation: { isActive: false } };
  const scrolled = [];
  const slot = element('div');
  slot.closest = sel => (sel === '.main-card' ? { scrollIntoView: o => scrolled.push(o) } : null);
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'main', main: true });
  await b.load();
  const t = b.terms[0], box = boxOf(v);
  say('main');
  assert.deepEqual(scrolled, [], 'not on the page yet: nothing to bring into sight');
  v.mount(slot);
  assert.deepEqual(scrolled, [{ block: 'end', behavior: 'smooth' }], 'heard before it was on the page (its part waited): it comes into sight once it is, with no tap');
  v.mount(slot);
  assert.equal(scrolled.length, 1, 'once');
  scrolled.length = 0;
  box.clientWidth = 358;
  box.clientHeight = 600;
  b.sources[0].fire('replay', { data: '> ', running: true, cols: 60, rows: 30 });
  box.clientHeight = 450;
  say('pc1_other');
  assert.deepEqual(scrolled, [], 'another orb\'s slash command');
  const before = t.calls.length;
  say('main');
  assert.deepEqual(scrolled, [{ block: 'end', behavior: 'smooth' }], 'its own: the card comes into sight');
  assert.deepEqual(t.calls.slice(before), [['resize', 60, 33]], 'and the terminal fits its room again');
  v.stop();
  assert.deepEqual(heard[term.SLASH_EVENT], [], 'stopped, it listens no more');
});

// PT-INT fix 6, after PX decision 4: there is no box to keep, as what is typed is in Claude Code's own line; words an
// older page's box held come back into that line once, as a paste with no Enter, when Claude Code runs.
test('words: nothing is held by the view; words kept from an older page go into Claude Code\'s line once it runs; busy while keys are on their way', async () => {
  const posts = [];
  const b = fakeBrowser({ posts });
  const v = term.createTermView({ win: b.win, doc: b.doc, orb: 'pc1_x', line: 'git log --oneline' });
  assert.equal(v.words(), '');
  assert.equal(v.busy(), false);
  await b.load();
  b.sources[0].fire('replay', { data: '', running: false, cols: 0, rows: 0 });
  await settle();
  assert.equal(posts.length, 0, 'not while Claude Code is not running');
  b.sources[0].fire('replay', { data: '> ', running: true, cols: 80, rows: 24 });
  await settle();
  assert.deepEqual(posts.map(p => p.body.d), ['\x1b[200~git log --oneline\x1b[201~']);
  assert.equal(v.busy(), true, 'a key on its way');
  posts[0].answer(200, { ok: true });
  await settle();
  assert.equal(v.busy(), false);
  b.sources[0].fire('replay', { data: '> ', running: true, cols: 80, rows: 24 });
  await settle();
  assert.equal(posts.length, 1, 'once');
});

// Security review fix 2: the computer's hold for a phone is a lease of a minute, so the phone renews it.
test('while the phone holds the size it asks for it again every 20 s; once the computer took it back, or the view stops, it does not', async () => {
  const { b, v, posts } = await running();
  b.run(150);
  await settle();
  sizePosts(posts)[0].answer(200, { ok: true, cols: 50, rows: 37 });
  b.sources[0].fire('resize', { cols: 50, rows: 37 });
  await settle();
  assert.deepEqual([...b.timers.values()].map(x => x.ms), [20000], 'the next ask waits 20 s');
  b.run(20000);
  await settle();
  assert.deepEqual(sizePosts(posts).map(p => p.body), [{ cols: 50, rows: 37 }, { cols: 50, rows: 37 }], 'the same grid, asked again');
  sizePosts(posts)[1].answer(200, { ok: true, cols: 50, rows: 37 });
  await settle();
  b.sources[0].fire('resize', { cols: 120, rows: 40 });
  b.run(20000);
  await settle();
  assert.equal(sizePosts(posts).length, 2, 'the computer used it again: the phone does not take it back by itself');
  const again = await running();
  again.b.run(150);
  await settle();
  sizePosts(again.posts)[0].answer(200);
  again.b.sources[0].fire('resize', { cols: 50, rows: 37 });
  await settle();
  again.v.stop();
  assert.equal([...again.b.timers.values()].filter(x => x.ms === 20000).length, 0, 'stopped: nothing is asked again');
  v.stop();
});
