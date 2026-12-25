'use strict';
// PY decision 10 and contract C7 (web/phone-viewport.js): the visible part of the screen for the whole phone page.
// --vvh, --vvtop, --kb and html[data-keyboard] follow the visual viewport always; an offsetTop iOS 26 leaves behind is
// read as 0 once the visual viewport is 95 percent of the window or more; the keyboard counts as open under 80
// percent; the last keyboard height is kept per orientation, and a focus in a message box places the bar there at once,
// gliding, until the keyboard says where it is; a focusout looks again at once and 300 ms later; --bar-h follows the
// home bar. Every window and document here is made up: nothing opens, and no real browser runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const VP = require('../web/phone-viewport.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'web', 'phone-viewport.js'), 'utf8');

// A target with listeners the test fires by hand.
function target(extra = {}) {
  const on = {};
  return {
    ...extra, on,
    addEventListener(type, fn) { on[type] = [...(on[type] || []), fn]; },
    removeEventListener(type, fn) { on[type] = (on[type] || []).filter(f => f !== fn); },
    fire(type, e = {}) { (on[type] || []).forEach(fn => fn({ type, ...e })); },
  };
}

// A made-up phone: a window of 390 by 844 with a visual viewport the test moves, timers on a hand clock, frames run on
// request, a home bar and feeds that can be at their end.
function phone(o = {}) {
  let now = 0, next = 1, timers = new Map(), frames = [];
  const vv = target({ height: o.vvh || 844, width: 390, offsetTop: o.top || 0 });
  const props = {}, dataset = {};
  const root = { style: { setProperty: (k, v) => { props[k] = v; } }, dataset };
  const bar = { h: o.barH === undefined ? 72 : o.barH, getBoundingClientRect() { return { height: this.h }; } };
  const feeds = o.feeds || [];
  const observers = [];
  const doc = target({ documentElement: root, readyState: 'complete', activeElement: null,
    querySelector: sel => (sel === '#app > [data-part="composer"]' && o.bar !== false ? bar : null),
    querySelectorAll: sel => (sel === '.plain' ? feeds : []) });
  const win = target({
    innerHeight: 844, innerWidth: 390, visualViewport: o.noVv ? undefined : vv, document: doc, performance: { now: () => now },
    setTimeout: (fn, ms) => { const id = next++; timers = new Map([...timers, [id, { fn, at: now + ms }]]); return id; },
    clearTimeout: id => { timers = new Map([...timers].filter(([k]) => k !== id)); },
    requestAnimationFrame: fn => { frames = [...frames, fn]; return frames.length; },
    ResizeObserver: o.noRo ? undefined : class { constructor(fn) { this.fn = fn; this.seen = []; observers.push(this); } observe(el) { this.seen.push(el); } disconnect() { this.off = true; } },
  });
  const advance = ms => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers = new Map([...timers].filter(([k]) => k !== due[0]));
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  const keyboard = (px, top = 0) => { vv.height = 844 - px; vv.offsetTop = top; vv.fire('resize'); };
  const frame = () => { const due = frames; frames = []; due.forEach(fn => fn()); };
  return { win, doc, vv, root, props, dataset, bar, observers, advance, keyboard, frame, timers: () => timers.size };
}
// A message box matches the page's box list (TD C1: Plain's box or the terminal's) and is a textarea; a field that is no
// message box matches nothing.
const among = (sel, own) => sel.split(',').map(s => s.trim()).some(s => own.includes(s));
const box = () => ({ matches: sel => sel === VP.BOX || among(sel, ['form.composer textarea', 'textarea']) });
const termBox = () => ({ matches: sel => sel === VP.BOX || among(sel, ['.term-compose-box', 'textarea']) });
const field = () => ({ matches: () => false });
// The keyboard at rest: the settle's last look, a second after the last event, reads the same height (TD: a keyboard's
// height is kept only at rest under a field being typed in, never from a step of its slide).
const rest = ph => ph.advance(VP.SETTLE_MS);
// A first keyboard of px under a message box, at rest, so the viewport keeps its height.
function learn(ph, px = 336) { ph.doc.activeElement = box(); ph.keyboard(px); rest(ph); }

test('the module says what it is: KEYBOARD 0.8, update, watch, keyboardGuess, and the pure measure', () => {
  assert.equal(VP.KEYBOARD, 0.8);
  for (const k of ['update', 'watch', 'keyboardGuess', 'measure', 'createViewport', 'boot']) assert.equal(typeof VP[k], 'function', k);
  assert.equal(VP.update(), null, 'with nothing watched, update does nothing');
  assert.equal(VP.keyboardGuess(), 0);
});

test('measure: the visible height and top, the keyboard\'s height never below 0, and open only under 80 percent', () => {
  const at = (height, offsetTop, inner = 844, width = 390) => VP.measure({ innerHeight: inner, innerWidth: width, visualViewport: { height, offsetTop } });
  assert.deepEqual(at(844, 0), { vvh: 844, vvtop: 0, kb: 0, open: false, orientation: 'portrait', inner: 844, zoomed: false });
  assert.deepEqual(at(508, 0), { vvh: 508, vvtop: 0, kb: 336, open: true, orientation: 'portrait', inner: 844, zoomed: false });
  assert.deepEqual(at(508, 336), { vvh: 508, vvtop: 336, kb: 0, open: true, orientation: 'portrait', inner: 844, zoomed: false }, 'iOS moved the view up: nothing is under it');
  assert.equal(at(508, 400).kb, 0, 'never below 0');
  assert.equal(at(676, 0).open, false, '80 percent is not open');
  assert.equal(at(675, 0).open, true, 'under 80 percent is');
  assert.equal(at(500, 0, 390, 844).orientation, 'landscape');
  assert.deepEqual(VP.measure({ innerHeight: 700, innerWidth: 390 }), { vvh: 700, vvtop: 0, kb: 0, open: false, orientation: 'portrait', inner: 700, zoomed: false }, 'no visual viewport: the window');
  assert.deepEqual(VP.measure(null), { vvh: 0, vvtop: 0, kb: 0, open: false, orientation: 'portrait', inner: 0, zoomed: false });
});

test('the iOS 26 offset: a visual viewport 95 percent of the window or more counts its offsetTop as 0', () => {
  const at = (height, offsetTop) => VP.measure({ innerHeight: 844, innerWidth: 390, visualViewport: { height, offsetTop } });
  assert.equal(at(844, 336).vvtop, 0, 'the keyboard closed, the stale offset is gone');
  assert.equal(at(802, 40).vvtop, 0, 'exactly 95 percent');
  assert.equal(at(801, 40).vvtop, 40, 'under 95 percent the offset is real');
  assert.equal(at(844, 336).kb, 0);
  assert.equal(at(700, -12).vvtop, 0, 'a negative offset is 0');
});

test('pinch zoom is not a keyboard: measure reads the visual viewport at its unzoomed height, and a pan is not a top', () => {
  const at = (height, scale, offsetTop = 0) => VP.measure({ innerHeight: 844, innerWidth: 390, visualViewport: { height, offsetTop, scale } });
  assert.deepEqual(at(422, 2), { vvh: 844, vvtop: 0, kb: 0, open: false, orientation: 'portrait', inner: 844, zoomed: true }, 'zoomed 2x, no keyboard');
  assert.deepEqual(at(422, 2, 300), { vvh: 844, vvtop: 0, kb: 0, open: false, orientation: 'portrait', inner: 844, zoomed: true }, 'panned down: the offset is the pan');
  assert.equal(at(649, 1.3).open, false, '1.3x, where the zoomed height is under 80 percent');
  assert.deepEqual(at(254, 2), { vvh: 508, vvtop: 0, kb: 336, open: true, orientation: 'portrait', inner: 844, zoomed: true }, 'zoomed with the keyboard up');
  assert.equal(at(840, 1.005).zoomed, false, 'a scale of 1.01 or less is not a zoom');
  assert.equal(at(844, 0).zoomed, false, 'no scale: not zoomed');
});

test('while zoomed no keyboard height is kept and nothing is placed ahead; the bar rests, or keeps the keyboard it had', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.vv.scale = 2; ph.vv.height = 422; ph.vv.fire('resize');
  assert.deepEqual([ph.props['--vvh'], ph.props['--vvtop'], ph.props['--kb'], ph.dataset.keyboard], ['844px', '0px', '0px', ''], 'zoomed 2x with no keyboard: the page rests');
  assert.equal(vp.keyboardGuess(), 0, 'no keyboard height guessed from a zoom');
  ph.vv.offsetTop = 300; ph.vv.fire('scroll');
  assert.deepEqual([ph.props['--vvtop'], ph.props['--kb'], ph.dataset.keyboard], ['0px', '0px', ''], 'a pan moves nothing');
  ph.vv.scale = 1; ph.vv.offsetTop = 0;
  learn(ph);
  assert.equal(vp.keyboardGuess(), 336);
  ph.vv.scale = 2; ph.vv.height = 200; ph.vv.fire('resize');
  assert.deepEqual([ph.props['--vvh'], ph.props['--kb'], ph.dataset.keyboard], ['508px', '336px', 'open'], 'zoomed with the keyboard up: the last state stays');
  assert.equal(vp.keyboardGuess(), 336, 'and the guess is not overwritten');
  ph.vv.height = 422; ph.doc.fire('focusout', { target: box() });
  assert.deepEqual([ph.props['--vvh'], ph.props['--kb'], ph.dataset.keyboard], ['844px', '0px', ''], 'the keyboard went while zoomed: the bar comes down');
  ph.doc.fire('focusin', { target: box() });
  assert.deepEqual([ph.dataset.keyboard, ph.dataset.glide], ['', undefined], 'a focus while zoomed is not placed at the guess');
  ph.vv.scale = 1; ph.vv.height = 844; ph.vv.fire('resize');
  ph.doc.fire('focusout', { target: box() });
  ph.advance(300);
  ph.doc.fire('focusin', { target: box() });
  assert.deepEqual([ph.props['--kb'], ph.dataset.keyboard], ['336px', 'open'], 'back at 1x the guess places the bar again');
  vp.stop();
  const first = phone();
  first.vv.scale = 2; first.vv.height = 200;
  const vp2 = VP.createViewport({ win: first.win, doc: first.doc });
  assert.equal(vp2.update().open, false, 'zoomed with the keyboard up and nothing seen before: the page rests');
  assert.equal(first.dataset.keyboard, '');
  vp2.stop();
});

test('watch writes the variables at once and on every change of the visual viewport, and stop ends it', () => {
  const ph = phone();
  const stop = VP.watch(ph.win, ph.doc);
  assert.deepEqual([ph.props['--vvh'], ph.props['--vvtop'], ph.props['--kb'], ph.dataset.keyboard], ['844px', '0px', '0px', '']);
  ph.doc.activeElement = box();
  ph.keyboard(336);
  assert.deepEqual([ph.props['--vvh'], ph.props['--vvtop'], ph.props['--kb'], ph.dataset.keyboard], ['508px', '0px', '336px', 'open']);
  ph.vv.offsetTop = 120; ph.vv.fire('scroll');
  assert.deepEqual([ph.props['--vvtop'], ph.props['--kb']], ['120px', '216px'], 'a scroll of the visual viewport too');
  assert.equal(VP.update().kb, 216, 'update() measures for the terminal (web/phone-term.js viewportVars)');
  rest(ph);
  assert.equal(VP.keyboardGuess(), 336, 'the keyboard\'s height in this orientation, kept at rest');
  stop();
  ph.keyboard(0);
  assert.equal(ph.props['--vvh'], '508px', 'stopped: nothing written');
  assert.equal(VP.update(), null);
  assert.ok(Object.values(ph.vv.on).every(l => l.length === 0) && Object.values(ph.doc.on).every(l => l.length === 0) && Object.values(ph.win.on).every(l => l.length === 0), 'every listener removed');
});

test('a window resize, a focusin and a focusout each look again; a focusout looks once more 300 ms later', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.vv.height = 508;
  ph.win.fire('resize');
  assert.equal(ph.dataset.keyboard, 'open', 'resize');
  ph.vv.height = 844;
  ph.doc.fire('focusin', { target: field() });
  assert.equal(ph.dataset.keyboard, '', 'focusin');
  ph.vv.height = 508;
  ph.doc.fire('focusout', { target: field() });
  assert.equal(ph.dataset.keyboard, 'open', 'focusout looks at once');
  ph.vv.height = 844;   // the keyboard slid away with no resize of its own
  ph.advance(299);
  assert.equal(ph.dataset.keyboard, 'open');
  ph.advance(1);
  assert.equal(ph.dataset.keyboard, '', 'and again 300 ms later');
  vp.stop();
});

test('the keyboard\'s last height is kept per orientation, and a guess is 0 until one was seen', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  assert.equal(vp.keyboardGuess(), 0);
  learn(ph);
  assert.equal(vp.keyboardGuess(), 336);
  ph.keyboard(0);
  assert.equal(vp.keyboardGuess(), 336, 'kept after it closes');
  ph.win.innerHeight = 390; ph.win.innerWidth = 844;
  ph.vv.height = 390; ph.vv.fire('resize');
  assert.equal(vp.keyboardGuess(), 0, 'turned: none seen yet that way');
  ph.vv.height = 190; ph.vv.fire('resize');
  rest(ph);
  assert.equal(vp.keyboardGuess(), 200);
  ph.win.innerHeight = 844; ph.win.innerWidth = 390; ph.vv.height = 844; ph.vv.fire('resize');
  assert.equal(vp.keyboardGuess(), 336, 'back upright, its own height');
  vp.stop();
});

test('a focus in a message box places the bar at the last height at once, gliding, and holds it until the keyboard answers', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.doc.fire('focusin', { target: box() });
  assert.equal(ph.dataset.glide, undefined, 'no height seen yet: nothing to place it at');
  learn(ph);
  ph.keyboard(0);
  ph.doc.fire('focusout', { target: box() });
  ph.advance(300);
  ph.doc.fire('focusin', { target: box() });
  assert.deepEqual([ph.props['--vvh'], ph.props['--kb'], ph.dataset.keyboard, ph.dataset.glide], ['508px', '336px', 'open', 'start'], 'at once, at the last height');
  ph.frame();
  assert.equal(ph.dataset.glide, 'start', 'the bar is drawn where it was for a frame');
  ph.frame();
  assert.equal(ph.dataset.glide, 'on', 'then let go to glide');
  ph.vv.fire('scroll');
  assert.equal(ph.props['--kb'], '336px', 'a look before the keyboard says where it is keeps the placement');
  ph.advance(VP.GLIDE_MS);
  assert.equal(ph.dataset.glide, 'on');
  ph.advance(VP.GLIDE_END_MS);
  assert.equal(ph.dataset.glide, undefined, 'the glide ends with its transition');
  ph.keyboard(320);
  assert.equal(ph.props['--vvh'], '508px', 'a height short of the placement, read once, may be a step of the slide: held');
  ph.advance(VP.STEADY_MS);
  ph.frame();
  assert.deepEqual([ph.props['--vvh'], ph.props['--kb']], ['524px', '320px'], 'at rest at another height: the late resize corrects it');
  vp.stop();
});

test('a placement the keyboard never confirms (a hardware keyboard) goes back after a second', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  learn(ph); ph.keyboard(0);
  ph.doc.fire('focusin', { target: box() });
  assert.equal(ph.dataset.keyboard, 'open');
  ph.advance(VP.HOLD_MS - 1);
  assert.equal(ph.dataset.keyboard, 'open');
  ph.advance(1);
  assert.deepEqual([ph.dataset.keyboard, ph.props['--kb'], ph.props['--vvh']], ['', '0px', '844px']);
  vp.stop();
});

test('only a message box is placed ahead (Plain\'s or, since TD, the terminal\'s, with no glide): a reply, xterm\'s own box and an open keyboard are not', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  learn(ph); ph.keyboard(0); ph.doc.activeElement = null;
  ph.doc.fire('focusin', { target: field() });
  assert.equal(ph.dataset.keyboard, '');
  ph.doc.fire('focusin', { target: null });
  assert.equal(ph.dataset.keyboard, '');
  ph.doc.fire('focusin', { target: termBox() });
  assert.deepEqual([ph.props['--vvh'], ph.dataset.keyboard, ph.dataset.glide], ['508px', 'open', undefined], 'Covort\'s box in the terminal: placed at once, nothing to glide');
  ph.doc.fire('focusout', { target: termBox() });
  ph.advance(300);
  ph.keyboard(300);
  ph.doc.fire('focusin', { target: box() });
  assert.deepEqual([ph.props['--kb'], ph.dataset.glide], ['300px', undefined], 'already open: it stays where the keyboard is');
  vp.stop();
});

test('under reduced motion nothing glides: the glide mark still goes on, and the CSS has no motion under the media query', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'phone.html'), 'utf8');
  assert.match(html, /html\[data-glide\] \.app > \.bottom \{ transition:transform \.25s cubic-bezier\(\.2,\.9,\.25,1\); \}/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\) \{[^\n]*html\[data-glide\] \.app > \.bottom[^\n]*transition:none/);
  assert.doesNotMatch(html, /html\[data-glide[^\n]*\.tell-bar/, 'an orb sheet\'s bar no longer glides (TD 6c): only the home bar does');
});

test('--bar-h follows the home bar\'s height as it changes, and is measured on each look without a ResizeObserver', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  assert.equal(ph.props['--bar-h'], '72px');
  assert.equal(ph.observers.length, 1);
  assert.equal(ph.observers[0].seen[0], ph.bar);
  ph.bar.h = 118.4;
  ph.observers[0].fn([]);
  assert.equal(ph.props['--bar-h'], '118px');
  vp.update();
  assert.equal(ph.observers.length, 1, 'observed once');
  vp.stop();
  assert.equal(ph.observers[0].off, true);
  const plain = phone({ noRo: true });
  const vp2 = VP.createViewport({ win: plain.win, doc: plain.doc });
  vp2.update();
  plain.bar.h = 90;
  vp2.update();
  assert.equal(plain.props['--bar-h'], '90px');
  vp2.stop();
  const none = phone({ bar: false });
  const vp3 = VP.createViewport({ win: none.win, doc: none.doc });
  vp3.update();
  assert.equal(none.props['--bar-h'], undefined, 'no bar yet: nothing written, and found later');
  vp3.stop();
});

test('a feed at its newest line stays there when the visible part changes; one scrolled up keeps its place', () => {
  const at = { scrollTop: 600, clientHeight: 400, scrollHeight: 1000 }, up = { scrollTop: 100, clientHeight: 400, scrollHeight: 1000 };
  const ph = phone({ feeds: [at, up] });
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.keyboard(336);
  at.clientHeight = 64; up.clientHeight = 64;
  ph.frame();
  assert.equal(at.scrollTop, 1000, 'the newest line still shows');
  assert.equal(up.scrollTop, 100);
  vp.stop();
});

test('in a page it boots itself once, as window.AidinalPhoneViewport, and follows the page before its body exists', () => {
  const ph = phone({ bar: false });
  ph.doc.readyState = 'loading';
  const ctx = { window: null, document: ph.doc, ...ph.win };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(SOURCE, ctx);
  assert.equal(typeof ctx.AidinalPhoneViewport, 'object');
  assert.equal(ph.props['--vvh'], '844px', 'written at once');
  learn(ph);
  assert.equal(ph.dataset.keyboard, 'open');
  assert.equal(ctx.AidinalPhoneViewport.keyboardGuess(), 336);
  ctx.AidinalPhoneViewport.boot(ctx);
  assert.equal(ph.doc.on.focusin.length, 1, 'booted once');
  assert.equal(ph.doc.on.DOMContentLoaded.length, 1, 'it looks again once the page is parsed');
});

test('a page with no visual viewport still gets the window\'s height, and nothing throws without a document element', () => {
  const ph = phone({ noVv: true });
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  assert.equal(vp.update().vvh, 844);
  assert.equal(ph.props['--vvh'], '844px');
  vp.stop();
  assert.throws(() => VP.createViewport({}), /needs a window/);
  const bare = VP.createViewport({ win: { innerHeight: 1, innerWidth: 1 }, doc: {} });
  assert.equal(bare.update().vvh, 1);
  bare.stop();
});
