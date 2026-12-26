'use strict';
// TD decisions 5 to 8 and contracts C1, C11 and C12: what a focus does to the phone page. web/phone-viewport.js places
// the page at the keyboard's last height at once on a focus in either box (Plain's or the terminal's), keeps that height
// per orientation across launches (validated on read), follows the visual viewport every frame for a second after each
// focus or viewport event (so a top iOS moves with no event is followed), writes only what changed, rests a page that is
// short by 40 px or less with no field focused, says html[data-room="short"] while the keyboard is up on a short visible
// part, tells the terminal whether the keyboard is up (keyboard()), and puts back any sheet that must never scroll.
// phone.html and web/phone-nav-look.js: the Terminal sheet and the wide panes cannot scroll, the Plain sheet's glide is
// gone (the home bar keeps its own), the fixed home card keeps the page's sides, the short room hides the meta line and
// the tabs, and the keyboard's room is the page's own ground. Every window, document and element is made up: nothing
// opens and no browser runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const VP = require('../web/phone-viewport.js');
const navLook = require('../web/phone-nav-look.js');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'phone.html'), 'utf8').replace(/\r\n/g, '\n');   // the checkout may use CRLF
const NAV = navLook.CSS;
const HOME_TERM = '.main-card .term-view';

// A target with listeners the test fires by hand; the options each listener was added with are kept.
function target(extra = {}) {
  const on = {}, opts = {};
  return {
    ...extra, on, opts,
    addEventListener(type, fn, o) { on[type] = [...(on[type] || []), fn]; opts[type] = o; },
    removeEventListener(type, fn) { on[type] = (on[type] || []).filter(f => f !== fn); },
    fire(type, e = {}) { (on[type] || []).forEach(fn => fn({ type, ...e })); },
  };
}

// Something on the page: it matches a selector list when one of the list's parts is among its own; inside the home's
// terminal when made with home.
const node = (sels, o = {}) => ({ ...o, matches: sel => sel.split(',').some(s => sels.includes(s.trim())), closest: sel => (o.home && sel === HOME_TERM ? {} : null) });
const plainBox = () => node(['form.composer textarea', 'textarea']);
const termBox = home => node(['.term-compose-box', 'textarea'], { home });
const voiceBox = () => node(['.term-voice-box', 'textarea', '[tabindex="-1"]']);
const reply = () => node(['input']);
const button = () => node([]);

// A made-up phone of 390 by 844: a visual viewport the test moves, timers on a hand clock, frames run on request (each
// with its own id, cancellable), a localStorage stand-in, the page's scroll and every scrollTo asked for.
function phone(o = {}) {
  let now = 0, next = 1, timers = new Map(), frames = new Map(), sets = 0;
  const vv = target({ height: 844, width: 390, offsetTop: 0, scale: 1 });
  const props = {}, dataset = {};
  const root = { style: { setProperty: (k, v) => { sets += 1; props[k] = v; } }, dataset };
  const doc = target({ documentElement: root, readyState: 'complete', activeElement: null, querySelector: () => null, querySelectorAll: () => [] });
  const store = new Map(o.stored === undefined ? [] : [[VP.GUESS_KEY, o.stored]]);
  const writes = [];
  const storage = o.storage === 'throws'
    ? { getItem() { throw new Error('no storage'); }, setItem() { throw new Error('no storage'); } }
    : { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { writes.push([k, v]); store.set(k, String(v)); } };
  const scrolls = [];
  const win = target({
    innerHeight: 844, innerWidth: 390, visualViewport: vv, document: doc, scrollY: 0, localStorage: storage, performance: { now: () => now },
    scrollTo(x, y) { scrolls.push([x, y]); this.scrollY = y; },
    setTimeout: (fn, ms) => { const id = next++; timers = new Map([...timers, [id, { fn, at: now + ms }]]); return id; },
    clearTimeout: id => { timers = new Map([...timers].filter(([k]) => k !== id)); },
    ...(o.noRaf ? {} : {
      requestAnimationFrame: fn => { const id = next++; frames = new Map([...frames, [id, fn]]); return id; },
      cancelAnimationFrame: id => { frames = new Map([...frames].filter(([k]) => k !== id)); },
    }),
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
  const frame = () => { const due = [...frames.values()]; frames = new Map(); due.forEach(fn => fn(now)); };
  const keyboard = (px, top = 0) => { vv.height = 844 - px; vv.offsetTop = top; vv.fire('resize'); };
  const focus = el => { const was = doc.activeElement; doc.activeElement = el; if (was) doc.fire('focusout', { target: was, relatedTarget: el }); doc.fire('focusin', { target: el }); };
  const blur = () => { const was = doc.activeElement; doc.activeElement = null; doc.fire('focusout', { target: was, relatedTarget: null }); };
  return { win, doc, vv, root, props, dataset, store, writes, scrolls, advance, frame, keyboard, focus, blur,
    frames: () => frames.size, sets: () => sets };
}
const vars = ph => [ph.props['--vvh'], ph.props['--vvtop'], ph.props['--kb'], ph.dataset.keyboard];
// The keyboard at rest: a frame STEADY_MS later reads the same height (a step of a slide never lasts that long).
function rest(ph) { ph.advance(VP.STEADY_MS); ph.frame(); }
// A first keyboard of px upright under a field being typed in, at rest, then down, so the viewport has kept its height.
function learn(ph, px = 336) { ph.focus(reply()); ph.keyboard(px); rest(ph); ph.keyboard(0); ph.blur(); ph.advance(VP.REFOCUS_MS); }
// The visible part read at each height in turn, each on frames 16 ms apart (per: how many frames see each height).
function slide(ph, heights, per = 1) {
  return heights.map(h => { ph.vv.height = h; for (let i = 0; i < per; i += 1) { ph.advance(16); ph.frame(); } return ph.props['--vvh']; });
}

// ---------- the module (C1) ----------

test('the module says its new constants and selectors exactly, and its keyboard answer with nothing watched', () => {
  assert.equal(VP.KB_HOLD_PX, 40);
  assert.equal(VP.SHORT_PX, 360);
  assert.equal(VP.SETTLE_MS, 1000);
  assert.equal(VP.ARRIVE_PX, 4);
  assert.equal(VP.STEADY_MS, 100);
  assert.equal(VP.GUESS_KEY, 'aidinal-phone-kb');
  assert.deepEqual(VP.GUESS, { least: 120, share: 0.7 });
  assert.ok(Object.isFrozen(VP.GUESS));
  assert.equal(VP.BOX, 'form.composer textarea, .term-compose-box');
  assert.equal(VP.STILL, '.sheet:has(> .term-panel), html[data-keyboard="open"] .sheet:has(> .tell-bar .composer:focus-within)');
  assert.equal(VP.EDIT, 'textarea, input, [contenteditable]:not([contenteditable="false"])');
  for (const k of ['keyboard', 'editing', 'keepStill']) assert.equal(typeof VP[k], 'function', k);
  assert.deepEqual(VP.keyboard(), { up: false, kb: 0, orientation: 'portrait' }, 'nothing watched: down');
  assert.ok(Object.isFrozen(VP));
});

test('editing: a focused textarea, input or editable element is a field being typed in; a button, nothing or no document is not', () => {
  assert.equal(VP.editing({ activeElement: plainBox() }), true);
  assert.equal(VP.editing({ activeElement: reply() }), true);
  assert.equal(VP.editing({ activeElement: node(['[contenteditable]:not([contenteditable="false"])']) }), true);
  assert.equal(VP.editing({ activeElement: button() }), false);
  assert.equal(VP.editing({ activeElement: null }), false);
  assert.equal(VP.editing(null), false);
  assert.equal(VP.editing({ activeElement: { matches() { throw new SyntaxError('no :has here'); } } }), false, 'a selector the engine refuses is no match');
});

// ---------- keyboard() (C1, decision 9 a's source) ----------

test('keyboard(): down at rest, up once the visual viewport is 336 px short, and up before any resize when placed ahead', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  assert.deepEqual(vp.keyboard(), { up: false, kb: 0, orientation: 'portrait' });
  ph.focus(reply());
  ph.keyboard(336);
  assert.deepEqual(vp.keyboard(), { up: true, kb: 336, orientation: 'portrait' });
  rest(ph);
  ph.keyboard(0);
  ph.blur();
  ph.advance(VP.REFOCUS_MS);
  assert.equal(vp.keyboard().up, false);
  ph.focus(termBox());
  assert.deepEqual(vp.keyboard(), { up: true, kb: 336, orientation: 'portrait' }, 'placed at the last height and held: up before iOS says anything');
  vp.stop();
});

test('a 55 px bar (a hardware keyboard) with a field focused is up and written as measured', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  ph.doc.activeElement = reply();
  ph.keyboard(55);
  assert.deepEqual(vars(ph), ['789px', '0px', '55px', '']);
  assert.deepEqual(vp.keyboard(), { up: true, kb: 55, orientation: 'portrait' }, 'over 40 px: up, though not open');
  vp.stop();
});

test('a page 24 px short with no field focused is the page at rest: written as the window, and down; with a textarea focused it is up', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.keyboard(24);
  assert.deepEqual(vars(ph), ['844px', '0px', '0px', ''], 'the window itself');
  assert.deepEqual(vp.keyboard(), { up: false, kb: 0, orientation: 'portrait' });
  ph.doc.activeElement = button();
  ph.vv.fire('resize');
  assert.equal(ph.props['--vvh'], '844px', 'a button is no field');
  ph.doc.activeElement = plainBox();
  ph.vv.fire('resize');
  assert.deepEqual(vars(ph), ['820px', '0px', '24px', ''], 'with a field focused the shortness is written as measured');
  assert.deepEqual(vp.keyboard(), { up: true, kb: 24, orientation: 'portrait' });
  ph.doc.activeElement = null;
  ph.keyboard(41);
  assert.deepEqual(vars(ph), ['803px', '0px', '41px', ''], 'more than 40 px is a keyboard, focused or not');
  assert.equal(vp.keyboard().up, true);
  ph.keyboard(0); ph.vv.height = 700; ph.vv.offsetTop = 120; ph.vv.fire('resize');
  assert.deepEqual(vars(ph), ['700px', '120px', '24px', ''], 'short of the window by 144 px (a real top): written as measured, never rested');
  vp.stop();
});

test('keyboard(): pinch zoomed with the keyboard down is down, and a stopped viewport is down', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.vv.scale = 2; ph.vv.height = 422; ph.vv.fire('resize');
  assert.deepEqual(vp.keyboard(), { up: false, kb: 0, orientation: 'portrait' });
  ph.vv.scale = 1;
  ph.keyboard(336);
  assert.equal(vp.keyboard().up, true);
  vp.stop();
  assert.deepEqual(vp.keyboard(), { up: false, kb: 0, orientation: 'portrait' });
});

test('the page-wide keyboard() answers from the page watched, with its orientation', () => {
  const ph = phone();
  const off = VP.watch(ph.win, ph.doc);
  ph.win.innerWidth = 844; ph.win.innerHeight = 390; ph.vv.height = 190; ph.vv.fire('resize');
  assert.deepEqual(VP.keyboard(), { up: true, kb: 200, orientation: 'landscape' });
  off();
  assert.equal(VP.keyboard().up, false);
});

// ---------- placed ahead: the terminal's box too (decision 5 a) ----------

test('a focus in the terminal\'s box places the page at the last height at once, with no glide, and holds it for HOLD_MS', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  learn(ph);
  ph.focus(termBox());
  assert.deepEqual(vars(ph), ['508px', '0px', '336px', 'open']);
  assert.equal(ph.dataset.glide, undefined, 'the terminal has no bar to glide');
  ph.vv.fire('scroll');
  ph.frame();
  assert.equal(ph.props['--vvh'], '508px', 'a look or a frame before the keyboard answers keeps the placement');
  ph.advance(VP.HOLD_MS - 1);
  assert.equal(ph.dataset.keyboard, 'open');
  ph.advance(1);
  assert.deepEqual(vars(ph), ['844px', '0px', '0px', ''], 'no keyboard came in a second: the page rests');
  vp.stop();
});

test('a placement no keyboard comes to while the field keeps the focus (a hardware keyboard\'s 55 px bar) drops that height, in storage too, so the next focus places nothing', () => {
  const ph = phone({ stored: JSON.stringify({ portrait: 336, landscape: 200 }) });
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  ph.vv.height = 789;
  vp.update();
  const box = termBox();
  ph.focus(box);
  assert.deepEqual(vars(ph), ['508px', '0px', '336px', 'open'], 'placed from the kept height');
  ph.vv.fire('resize');
  ph.advance(500); ph.frame();
  assert.deepEqual(vars(ph), ['508px', '0px', '336px', 'open'], 'held while a keyboard may still come');
  ph.advance(VP.HOLD_MS - 500);
  assert.deepEqual(vars(ph), ['789px', '0px', '55px', ''], 'no keyboard came: the page as measured');
  assert.equal(vp.keyboardGuess(), 0, 'that height is gone');
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { landscape: 200 }, 'from storage too; the other orientation\'s stays');
  ph.blur();
  ph.advance(VP.REFOCUS_MS);
  ph.focus(box);
  assert.deepEqual(vars(ph), ['789px', '0px', '55px', ''], 'a second focus places nothing');
  ph.advance(VP.HOLD_MS);
  assert.equal(ph.dataset.keyboard, '');
  vp.stop();
});

test('a placement the keyboard reached keeps its height, though the keyboard goes down again with the focus kept, or the focus leaves before the second ends', () => {
  const ph = phone({ stored: JSON.stringify({ portrait: 336 }) });
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(termBox());
  ph.keyboard(336);
  assert.equal(ph.props['--vvh'], '508px', 'reached');
  ph.keyboard(0);   // an iPad's keyboard hidden with the field still focused
  ph.advance(VP.HOLD_MS);
  assert.equal(vp.keyboardGuess(), 336, 'the hold had ended: nothing is dropped');
  ph.blur();
  ph.advance(VP.REFOCUS_MS);
  ph.focus(termBox());
  ph.blur();
  ph.advance(VP.HOLD_MS);
  assert.equal(vp.keyboardGuess(), 336, 'the focus left first: nothing is dropped');
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 336 });
  vp.stop();
});

test('a Plain box still glides; a hidden voice box, a button and a reply are never placed', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  learn(ph);
  for (const el of [voiceBox(), button(), reply()]) {
    ph.focus(el);
    assert.deepEqual([ph.dataset.keyboard, ph.dataset.glide], ['', undefined]);
    ph.blur();
    ph.advance(VP.REFOCUS_MS);
  }
  ph.focus(plainBox());
  assert.deepEqual([ph.props['--vvh'], ph.dataset.keyboard, ph.dataset.glide], ['508px', 'open', 'start']);
  vp.stop();
});

// ---------- the guesses kept across launches (decision 5 b) ----------

test('an open keyboard\'s height is saved per orientation once it is at rest under a field, only when it changed by 1 px or more, and read by the next viewport', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.keyboard(336);
  rest(ph);
  assert.deepEqual(ph.writes, [], 'no field focused (a keyboard going after a blur): nothing kept');
  ph.keyboard(0);
  ph.focus(reply());
  ph.keyboard(55);
  rest(ph);
  assert.deepEqual(ph.writes, [], 'nothing is written for a 55 px bar');
  ph.keyboard(336);
  assert.deepEqual(ph.writes, [], 'a height read once may be a step of the slide: not yet');
  rest(ph);
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 336 }, 'at rest: kept');
  ph.vv.fire('scroll');
  rest(ph);
  assert.equal(ph.writes.length, 1, 'the same height is not written again');
  ph.keyboard(320);
  rest(ph);
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 320 });
  ph.keyboard(0);
  ph.win.innerWidth = 844; ph.win.innerHeight = 390; ph.vv.height = 190; ph.vv.fire('resize');
  rest(ph);
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 320, landscape: 200 });
  vp.stop();
  const next = phone({ stored: ph.store.get(VP.GUESS_KEY) });
  const vp2 = VP.createViewport({ win: next.win, doc: next.doc });
  vp2.update();
  assert.equal(vp2.keyboardGuess(), 320, 'a new launch knows the keyboard');
  next.focus(termBox());
  assert.deepEqual(vars(next), ['524px', '0px', '320px', 'open'], 'and places the page ahead on its first focus');
  vp2.stop();
});

test('an open keyboard taller than 0.7 of the window (a visible part of 230 upright) is never kept: the last good height stays', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(reply());
  ph.keyboard(336);
  rest(ph);
  ph.keyboard(844 - 230);
  rest(ph);
  assert.equal(ph.dataset.keyboard, 'open', 'still written as measured');
  assert.equal(vp.keyboardGuess(), 336);
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 336 });
  ph.keyboard(0);
  ph.blur();
  ph.advance(VP.REFOCUS_MS);
  ph.focus(termBox());
  assert.equal(ph.props['--vvh'], '508px', 'placed at the good height');
  vp.stop();
});

test('a keyboard closing after a blur, read on every frame mid-slide, never teaches a guess, and neither does one closing in steps under the words', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(termBox());              // no guess yet: nothing is placed
  ph.keyboard(336);
  rest(ph);
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 336 });
  ph.blur();
  slide(ph, [540, 600, 660, 720, 790, 844]);
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 336 }, 'the close after the blur taught nothing (today 184)');
  assert.equal(vp.keyboardGuess(), 336);
  ph.advance(VP.SETTLE_MS);
  ph.focus(termBox());
  assert.deepEqual(vars(ph), ['508px', '0px', '336px', 'open'], 'the next focus is placed where the keyboard will reach (today 660px)');
  ph.keyboard(336);
  rest(ph);
  slide(ph, [550, 592, 634, 676, 718, 760, 802, 844], 3);   // steps 48 ms apart, each read on 3 frames, the words still focused
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 336 }, 'no step of a slide reads steady');
  vp.stop();
});

test('a page placed ahead holds through the keyboard\'s slide read on every frame, and follows the keyboard once it reaches the placement', () => {
  const ph = phone({ stored: '{"portrait":336}' });
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(termBox());
  const steps = [802, 760, 718, 676, 634, 592, 550, 508];
  assert.deepEqual(slide(ph, steps), steps.map(() => '508px'), 'one frame each: the box never drops (today 634, 592, 550 at the last four)');
  ph.keyboard(320);
  assert.equal(ph.props['--vvh'], '524px', 'let go: the keyboard is followed again at once');
  ph.blur(); ph.keyboard(0); ph.advance(VP.SETTLE_MS);
  ph.focus(termBox());
  assert.deepEqual(slide(ph, steps, 3), steps.map(() => '508px'), 'steps 48 ms apart read on 3 frames each: held too');
  vp.stop();
});

test('a keyboard at rest shorter than the placement is followed once it reads steady and becomes the guess; a taller one is followed at once', () => {
  const ph = phone({ stored: '{"portrait":336}' });
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(termBox());
  ph.keyboard(291);                 // no row of suggestions this time
  assert.equal(ph.props['--vvh'], '508px', 'read once: it may be a step of the slide');
  ph.advance(VP.STEADY_MS - 16); ph.frame();
  assert.equal(ph.props['--vvh'], '508px');
  ph.advance(16); ph.frame();
  assert.deepEqual(vars(ph), ['553px', '0px', '291px', 'open'], 'at rest: followed');
  assert.deepEqual(JSON.parse(ph.store.get(VP.GUESS_KEY)), { portrait: 291 });
  ph.blur(); ph.keyboard(0); ph.advance(VP.SETTLE_MS);
  ph.focus(termBox());
  assert.equal(ph.props['--vvh'], '553px', 'placed at the new height');
  ph.keyboard(336);
  assert.deepEqual(vars(ph), ['508px', '0px', '336px', 'open'], 'taller than the placement: followed at once');
  vp.stop();
});

test('a stored guess is used only as a whole number from 120 to 0.7 of the window: anything else is no guess, and nothing throws', () => {
  const bad = ['{"portrait":50}', '{"portrait":900}', '{"portrait":"x"}', '{"portrait":336.5}', '{portrait:', '"336"', 'null', '[336]'];
  for (const stored of bad) {
    const ph = phone({ stored });
    let vp;
    assert.doesNotThrow(() => { vp = VP.createViewport({ win: ph.win, doc: ph.doc }); vp.update(); }, stored);
    assert.equal(vp.keyboardGuess(), 0, stored);
    ph.focus(termBox());
    assert.equal(ph.dataset.keyboard, '', `${stored}: nothing placed ahead`);
    vp.stop();
  }
  const ph = phone({ storage: 'throws' });
  let vp;
  assert.doesNotThrow(() => { vp = VP.createViewport({ win: ph.win, doc: ph.doc }); vp.update(); ph.focus(reply()); ph.keyboard(336); rest(ph); });
  assert.equal(vp.keyboardGuess(), 336, 'storage that throws: the guess still holds for this launch');
  vp.stop();
  const edge = phone({ stored: '{"portrait":120,"landscape":273}' });
  edge.win.innerWidth = 390; edge.win.innerHeight = 844;
  const vp3 = VP.createViewport({ win: edge.win, doc: edge.doc });
  assert.equal(vp3.keyboardGuess(), 120, '120 is the least');
  edge.win.innerWidth = 844; edge.win.innerHeight = 390;
  assert.equal(vp3.keyboardGuess(), 273, 'each orientation is held to its own height: 273 of 390');
  vp3.stop();
  const none = phone();
  delete none.win.localStorage;
  assert.doesNotThrow(() => { const v = VP.createViewport({ win: none.win, doc: none.doc }); v.update(); none.focus(reply()); none.keyboard(336); rest(none); v.stop(); }, 'no storage at all');
});

// ---------- followed every frame while it settles (decision 5 c) ----------

test('a top iOS moves with no event is followed within one frame, while the page settles', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(termBox());
  ph.keyboard(336, 0);
  assert.deepEqual(vars(ph), ['508px', '0px', '336px', 'open']);
  ph.vv.offsetTop = 296;          // WebKit 237851: the pan lands with no event
  ph.frame();
  assert.equal(ph.props['--vvtop'], '296px', 'within one frame');
  assert.equal(ph.props['--kb'], '40px');
  vp.stop();
});

test('the settle loop writes only on a change, stops a second after the last event, and needs requestAnimationFrame', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.keyboard(336);
  const before = ph.sets();
  for (let i = 0; i < 60; i += 1) { ph.frame(); ph.advance(16); }
  assert.equal(ph.sets(), before, '60 frames with nothing changed write nothing');
  assert.ok(ph.frames() > 0, 'still settling at 960 ms');
  ph.advance(VP.SETTLE_MS);
  assert.equal(ph.frames(), 0, 'no frame is pending after a second');
  ph.vv.offsetTop = 120;
  ph.advance(100);
  assert.equal(ph.props['--vvtop'], '0px', 'settled: nothing follows until the next event');
  ph.win.fire('resize');
  assert.equal(ph.props['--vvtop'], '120px', 'a window resize looks and settles again');
  assert.ok(ph.frames() > 0);
  vp.stop();
  assert.equal(ph.frames(), 0, 'stop drops the pending frame');
  const still = phone({ noRaf: true });
  const vp2 = VP.createViewport({ win: still.win, doc: still.doc });
  assert.doesNotThrow(() => { vp2.update(); still.focus(termBox()); still.keyboard(336); });
  assert.equal(still.dataset.keyboard, 'open', 'no requestAnimationFrame: the events alone are followed');
  assert.equal(vp2.keyboardGuess(), 0, 'read once: not kept yet');
  still.advance(VP.SETTLE_MS);
  assert.equal(vp2.keyboardGuess(), 336, 'the settle\'s last look, a second after the last event, finds it at rest and keeps it');
  vp2.stop();
});

test('a requestAnimationFrame that runs its callback at once is no frame: the loop never recurses', () => {
  const ph = phone();
  let calls = 0;
  ph.win.requestAnimationFrame = fn => { calls += 1; fn(0); return 0; };
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  assert.doesNotThrow(() => { vp.update(); ph.keyboard(336); ph.focus(termBox()); ph.blur(); });
  assert.ok(calls < 20, `asked for ${calls} frames`);
  vp.stop();
});

test('update() writes nothing when nothing measured changed', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  const n = ph.sets();
  vp.update(); vp.update();
  assert.equal(ph.sets(), n);
  ph.keyboard(336);
  assert.ok(ph.sets() > n, 'a change is written');
  vp.stop();
});

// ---------- the short room (decision 7) ----------

test('data-room is short while the keyboard is open on a visible part under 360 px, and gone otherwise', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  assert.equal(ph.dataset.room, undefined);
  ph.keyboard(844 - 230);
  assert.deepEqual([ph.dataset.keyboard, ph.dataset.room], ['open', 'short']);
  ph.keyboard(336);
  assert.deepEqual([ph.dataset.keyboard, ph.dataset.room], ['open', undefined], '508 px is not short');
  ph.keyboard(844 - 359);
  assert.equal(ph.dataset.room, 'short');
  ph.keyboard(844 - 360);
  assert.equal(ph.dataset.room, undefined, '360 px is not short');
  ph.keyboard(844 - 230); ph.keyboard(0);
  assert.deepEqual([ph.dataset.keyboard, ph.dataset.room], ['', undefined], 'closed: never short');
  ph.win.innerWidth = 844; ph.win.innerHeight = 390; ph.vv.height = 190; ph.vv.fire('resize');
  assert.equal(ph.dataset.room, 'short', 'turned with a 200 px keyboard');
  vp.stop();
});

// ---------- containers that never scroll (decision 6 b) ----------

test('keepStill puts a Terminal sheet, and a Plain sheet typed in with the keyboard open, back to the top; nothing else', () => {
  const STILL_TERM = '.sheet:has(> .term-panel)', STILL_PLAIN = 'html[data-keyboard="open"] .sheet:has(> .tell-bar .composer:focus-within)';
  const term = { ...node([STILL_TERM]), scrollTop: 115 };
  const plain = { ...node([STILL_PLAIN]), scrollTop: 322.2 };
  const settings = { ...node(['.sheet']), scrollTop: 240 };
  const feed = { ...node(['.plain']), scrollTop: 600 };
  VP.keepStill({ target: term });
  VP.keepStill({ target: plain });
  VP.keepStill({ target: settings });
  VP.keepStill({ target: feed });
  assert.deepEqual([term.scrollTop, plain.scrollTop, settings.scrollTop, feed.scrollTop], [0, 0, 240, 600]);
  assert.doesNotThrow(() => { VP.keepStill({ target: {} }); VP.keepStill({}); VP.keepStill(null); }, 'the document itself, or nothing');
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  assert.deepEqual(ph.doc.opts.scroll, { capture: true, passive: true }, 'one capture listener on the document, passive');
  const again = { ...node([STILL_TERM]), scrollTop: 40 };
  ph.doc.fire('scroll', { target: again });
  assert.equal(again.scrollTop, 0);
  vp.stop();
  assert.equal(ph.doc.on.scroll.length, 0, 'stop removes it');
});

// ---------- the home's kept scroll on an early return (decision 5 c) ----------

test('the focus moving into the home\'s terminal with the keyboard already open keeps the scroll, and a focusout puts it back', () => {
  const ph = phone();
  const vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  vp.update();
  ph.focus(reply());              // a Needs reply on the home
  ph.keyboard(336);
  ph.win.scrollY = 300;
  const n = ph.sets();
  ph.focus(termBox(true));        // nothing measured changes: write() returns early
  assert.equal(ph.sets(), n, 'nothing written');
  assert.equal(vp.heldScroll(), 300, 'kept at the focus');
  ph.win.scrollY = 0;             // iOS pulls the page under the fixed card
  ph.blur();
  assert.deepEqual(ph.scrolls, [[0, 300]], 'put back the moment the card stops being fixed');
  vp.stop();
});

// ---------- phone.html (C11) ----------

const ruleOf = (css, selector) => { const at = css.indexOf(`${selector} {`); return at < 0 ? null : css.slice(at, css.indexOf('}', at) + 1); };

test('the Terminal sheet cannot scroll: overflow hidden, then clip, in that order', () => {
  const rule = ruleOf(HTML, '.sheet:has(.term-panel)');
  assert.ok(rule, 'the Terminal sheet\'s rule');
  assert.match(rule, /overflow:hidden; overflow:clip; \}$/);
});

test('the Plain sheet\'s glide is gone; the home bar keeps its glide and its reduced-motion rule', () => {
  assert.doesNotMatch(HTML, /data-glide="(start|on)"\][^{\n]*\.sheet/, 'no glide rule for a sheet');
  assert.doesNotMatch(HTML, /data-glide[^{\n]*\.tell-bar/);
  assert.match(HTML, /\n {2}html\[data-keyboard="open"\] \.app > \.bottom \{ transform:translate3d\(0, calc\(-1 \* var\(--kb, 0px\)\), 0\); padding-bottom:8px; \}\n/);
  assert.match(HTML, /\n {2}html\[data-glide\] \.app > \.bottom \{ transition:transform \.25s cubic-bezier\(\.2,\.9,\.25,1\); \}\n/);
  assert.ok(HTML.includes('\n  @media (prefers-reduced-motion: reduce) { html[data-glide] .app > .bottom { transition:none; } }\n'), 'the home part of the reduced-motion rule, alone');
  assert.doesNotMatch(HTML, /rises into place/);
  assert.match(HTML, /the sheet holds the visible part of the screen at once, as on Terminal/);
});

test('the fixed home card keeps the page\'s sides and the top it has in the page, and is never fixed in the wide layout', () => {
  const sel = 'html[data-keyboard="open"] .app:not([data-layout="wide"]) .main-card:has(.term-view:focus-within)';
  const rule = ruleOf(HTML, sel);
  assert.ok(rule, 'the card\'s rule, narrowed to the narrow layout');
  assert.ok(rule.includes('padding:18px max(20px, env(safe-area-inset-right)) 8px max(20px, env(safe-area-inset-left));'));
  const inFlow = /\n {2}\.chat \{ padding:(\d+)px 0 8px; \}\n/.exec(HTML), fixed = /padding:(\d+)px max\(20px/.exec(rule);
  assert.ok(inFlow && fixed && inFlow[1] === fixed[1], 'the card fixed to the visible part keeps the top padding it has in the page (.chat), so its title, tabs and terminal do not move on a tap');
  for (const want of ['position:fixed;', 'z-index:15;', 'top:var(--vvtop, 0px);', 'left:0;', 'right:0;', 'height:var(--vvh, 100dvh);', 'background:var(--bg);']) assert.ok(rule.includes(want), want);
  assert.doesNotMatch(HTML, /max\(16px, env\(safe-area-inset/, 'no 16 px sides left');
  assert.ok(!HTML.includes('\n  html[data-keyboard="open"] .main-card:has(.term-view:focus-within) {'), 'the old selector is gone');
});

test('the short room\'s three rules (and the tools row) and the ground strip\'s two, which starts where the visible part ends', () => {
  const short = [
    'html[data-room="short"] :is(.sheet:has(.term-panel), .sheet:has(> .tell-bar .composer:focus-within)) :is(.sheet-meta, .tabs),',
    'html[data-room="short"] .main-card:has(.term-view:focus-within) .tabs { display:none; }',
    'html[data-room="short"] :is(.sheet, .main-card) .term-panel, html[data-room="short"] .sheet:has(> .tell-bar .composer:focus-within) .plain { min-height:0; }',
  ];
  const strip = [
    'html[data-keyboard="open"] body:is(.has-sheet, :has(.main-card .term-view:focus-within)):not(:has(> .app[data-layout="wide"]))::after {',
    '  content:""; position:fixed; left:0; right:0; top:calc(var(--vvtop, 0px) + var(--vvh, 100dvh)); bottom:0; z-index:14; background:var(--bg); }',
    'html[data-keyboard="open"] body.has-sheet:not(:has(> .app[data-layout="wide"]))::after { z-index:19; }',
  ];
  assert.ok(HTML.includes(short.map(l => `\n  ${l}`).join('')), 'the short room');
  const tools = 'html[data-room="short"] :is(.sheet:has(.term-panel), .sheet:has(> .tell-bar .composer:focus-within)) > .rmt { display:none; }';
  assert.ok(HTML.indexOf(tools) > HTML.indexOf(short[2]) && HTML.indexOf(tools) < HTML.indexOf(strip[0]), 'the orb\'s tools row steps aside too, right after');
  assert.ok(HTML.includes(strip.map(l => `\n  ${l}`).join('')), 'the ground strip');
  assert.ok(HTML.indexOf(short[0]) < HTML.indexOf(strip[0]), 'the strip after the short room');
  const card = HTML.indexOf('html[data-keyboard="open"] .app:not([data-layout="wide"]) .main-card:has(.term-view:focus-within)');
  assert.ok(card > 0 && card < HTML.indexOf(short[0]), 'both after the fixed card');
});

// ---------- web/phone-nav-look.js (C12) ----------

test('the wide layout\'s docked Terminal sheet and docked main orb cannot scroll and hold the visible part with the keyboard up', () => {
  const W = '.app[data-layout="wide"]', OPEN = `body:not(.has-sheet) ${W}`;
  const rules = [
    `${W} .sheet:has(.term-panel) { overflow:hidden; overflow:clip; height:auto; }`,
    `html[data-keyboard="open"] ${W} .sheet:has(.term-panel) { top:calc(var(--vvtop, 0px) + 16px); bottom:auto; height:calc(var(--vvh, 100dvh) - 32px); }`,
    `${OPEN} > [data-part="chat"]:has(.term-panel) { overflow:hidden; overflow:clip; }`,
    `html[data-keyboard="open"] ${OPEN} > [data-part="chat"]:has(.term-view:focus-within) { top:calc(var(--vvtop, 0px) + 16px); bottom:auto; height:calc(var(--vvh, 100dvh) - 32px); }`,
  ];
  rules.forEach(r => assert.ok(NAV.includes(r), r));
  const foot = [`html[data-keyboard="open"] ${OPEN} > [data-part="chat"]:has(.term-view:focus-within) { padding-bottom:8px; }`,
    `html[data-keyboard="open"] ${OPEN} .main-card:has(.term-view:focus-within) { padding-bottom:0; }`];
  foot.forEach(r => assert.ok(NAV.includes(r) && NAV.indexOf(r) > NAV.indexOf(rules[3]), `${r}: the docked main orb keeps 8 px at its foot while typed in`));
  assert.doesNotMatch(NAV, /\.main-card[^{]*\{[^}]*padding-top/, 'the docked card keeps the top it has with the keyboard down: its title, chip and Open never move');
  const status = `html[data-room="short"] :is(${W} .sheet, ${OPEN} > [data-part="chat"]) .term-status { display:none; }`;
  assert.ok(NAV.includes(status) && NAV.indexOf(status) > NAV.indexOf(foot[1]), 'a short docked pane lets the status line step aside, so the box stays inside the terminal\'s frame');
  assert.equal(NAV.split('padding-top').length - 1, 0);
  const plainPane = NAV.indexOf('html[data-keyboard="open"] .app[data-layout="wide"] .sheet:has(> .tell-bar .composer:focus-within)');
  assert.ok(plainPane > 0 && plainPane < NAV.indexOf(rules[0]), 'after the Plain pane\'s rule');
});
