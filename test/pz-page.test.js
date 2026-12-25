'use strict';
// PZ decision 14e and contract C9: the phone page keeps the home where it was while the main orb's terminal holds the
// keyboard (web/phone-viewport.js keeps window.scrollY from the focusin and puts it back the moment the main card stops
// being fixed to the visible screen, and again 300 ms later); a new shell never reloads the page while the terminal's
// own typing line has a send on its way (window.AidinalPhoneTermField's busy()); and the home's Open pill beside the
// chip opens the main orb's sheet. Every window, document and name here is made up: nothing opens and no browser runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const VP = require('../web/phone-viewport.js');
const chip = require('../web/phone-model-chip.js');
const tools = require('../web/phone-orb-tools.js');
const nav = require('../web/phone-nav.js');
const { madeUpState } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

// ---------- the scroll keep ----------

function target(extra = {}) {
  const on = {};
  return {
    ...extra,
    addEventListener(type, fn) { on[type] = [...(on[type] || []), fn]; },
    removeEventListener(type, fn) { on[type] = (on[type] || []).filter(f => f !== fn); },
    fire(type, e = {}) { (on[type] || []).forEach(fn => fn({ type, ...e })); },
  };
}

// Something on the page that can take the focus: inside the home's main card's terminal, a sheet's terminal, or neither.
const HOME_TERM = '.main-card .term-view';
const el = where => ({ matches: () => false, closest: sel => (sel === HOME_TERM && where === 'home' ? {} : null) });

// A made-up phone of 390 by 844: a visual viewport the test moves, timers on a hand clock, the page's scroll and every
// scrollTo it is asked for.
function phone() {
  let now = 0, next = 1, timers = new Map();
  const vv = target({ height: 844, width: 390, offsetTop: 0 });
  const dataset = {};
  const root = { style: { setProperty() {} }, dataset };
  const doc = target({ documentElement: root, readyState: 'complete', activeElement: null, querySelector: () => null, querySelectorAll: () => [] });
  const scrolls = [];
  const win = target({
    innerHeight: 844, innerWidth: 390, visualViewport: vv, document: doc, scrollY: 0,
    scrollTo(x, y) { scrolls.push([x, y]); this.scrollY = y; },
    setTimeout: (fn, ms) => { const id = next++; timers = new Map([...timers, [id, { fn, at: now + ms }]]); return id; },
    clearTimeout: id => { timers = new Map([...timers].filter(([k]) => k !== id)); },
    requestAnimationFrame: fn => fn(),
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
  const keyboard = px => { vv.height = 844 - px; vv.fire('resize'); };
  // the focus moves to an element: the document says it at once, then hears focusin (as a browser does)
  const focus = node => { const was = doc.activeElement; doc.activeElement = node; if (was) doc.fire('focusout', { target: was, relatedTarget: node }); doc.fire('focusin', { target: node }); };
  const blur = () => { const was = doc.activeElement; doc.activeElement = null; doc.fire('focusout', { target: was, relatedTarget: null }); };
  return { win, doc, vv, dataset, scrolls, advance, keyboard, focus, blur, timers: () => timers.size };
}

// The home scrolled down to its main orb, a tap in its terminal, and iOS pulling the page while the card is fixed.
function typingOnHome(ph, vp, from = 300) {
  ph.win.scrollY = from;
  vp.update();
  ph.focus(el('home'));
  ph.win.scrollY = 0;           // iOS scrolls the page toward the field it focused
  ph.keyboard(336);
  assert.equal(ph.dataset.keyboard, 'open');
}

test('the module keeps its API and adds heldScroll, null with nothing watched', () => {
  for (const k of ['update', 'watch', 'keyboardGuess', 'measure', 'createViewport', 'boot', 'heldScroll']) assert.equal(typeof VP[k], 'function', k);
  assert.equal(VP.heldScroll(), null);
});

test('the scroll seen at the focusin in the home\'s terminal is kept, and put back at once and 300 ms later when the focus leaves', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  typingOnHome(ph, vp);
  assert.equal(vp.heldScroll(), 300, 'kept at the focusin, before iOS pulled the page');
  assert.deepEqual(ph.scrolls, [], 'nothing moves while the card is fixed');
  ph.blur();
  assert.deepEqual(ph.scrolls, [[0, 300]], 'the card stopped being fixed: the home is put back at once');
  ph.win.scrollY = 120;         // the keyboard sliding away pulls it again
  ph.advance(299);
  assert.deepEqual(ph.scrolls, [[0, 300]]);
  ph.advance(1);
  assert.deepEqual(ph.scrolls, [[0, 300], [0, 300]], 'and again in the 300 ms look');
  assert.equal(vp.heldScroll(), null, 'then nothing is kept');
  ph.advance(5000);
  assert.equal(ph.scrolls.length, 2);
  vp.stop();
});

test('a focus move inside the home\'s terminal keeps the card fixed: nothing is put back, the first scroll stays kept', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  typingOnHome(ph, vp);
  ph.focus(el('home'));         // xterm's box to the typing line, or back
  assert.deepEqual(ph.scrolls, []);
  assert.equal(vp.heldScroll(), 300);
  ph.advance(1000);
  assert.deepEqual(ph.scrolls, []);
  vp.stop();
});

test('a keyboard iOS closes by itself, the focus still in the terminal, puts the home back too, and a keyboard up again keeps it again', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  typingOnHome(ph, vp);
  ph.keyboard(0);               // a permission prompt, Done, a swipe down
  assert.equal(ph.dataset.keyboard, '');
  assert.deepEqual(ph.scrolls, [[0, 300]]);
  ph.advance(300);
  assert.deepEqual(ph.scrolls, [[0, 300], [0, 300]]);
  assert.equal(vp.heldScroll(), null);
  ph.win.scrollY = 260;
  ph.keyboard(336);             // a tap brings the keyboard back with no new focusin
  assert.equal(vp.heldScroll(), 260);
  ph.blur();
  assert.deepEqual(ph.scrolls.slice(2), [[0, 260]]);
  vp.stop();
});

test('the focus coming back within the 300 ms keeps the scroll it was put back to and drops the second look', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  typingOnHome(ph, vp);
  ph.blur();
  assert.deepEqual(ph.scrolls, [[0, 300]]);
  ph.focus(el('home'));
  assert.equal(vp.heldScroll(), 300);
  ph.win.scrollY = 0;
  ph.advance(1000);
  assert.deepEqual(ph.scrolls, [[0, 300]], 'no stale look moves the page while the card is fixed again');
  ph.blur();
  assert.deepEqual(ph.scrolls, [[0, 300], [0, 300]]);
  vp.stop();
});

test('nothing is kept or put back on a sheet\'s terminal, in a message box, or when the card was never fixed', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  ph.win.scrollY = 300;
  vp.update();
  ph.focus(el('sheet'));
  assert.equal(vp.heldScroll(), null, 'a sheet holds the screen itself; the page under it is left alone');
  ph.keyboard(336);
  ph.blur();
  ph.keyboard(0);
  ph.advance(1000);
  assert.deepEqual(ph.scrolls, []);
  ph.focus(el('home'));         // a hardware keyboard: the on-screen one never opens, so the card never became fixed
  assert.equal(vp.heldScroll(), 300);
  ph.win.scrollY = 500;         // the person scrolled the page meanwhile
  ph.blur();
  ph.advance(1000);
  assert.deepEqual(ph.scrolls, [], 'the page is never moved back to a place it was not pulled from');
  assert.equal(vp.heldScroll(), null);
  vp.stop();
});

test('stop drops a look that waits, and the page-wide heldScroll answers from the page watched', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  typingOnHome(ph, vp);
  ph.blur();
  vp.stop();
  ph.advance(1000);
  assert.deepEqual(ph.scrolls, [[0, 300]], 'stopped: no second look');
  const ph2 = phone();
  ph2.win.scrollY = 80;
  const off = VP.watch(ph2.win, ph2.doc);
  ph2.focus(el('home'));
  assert.equal(VP.heldScroll(), 80);
  off();
  assert.equal(VP.heldScroll(), null);
});

test('a window with no scrollTo is never asked to scroll', () => {
  const ph = phone(), vp = VP.createViewport({ win: ph.win, doc: ph.doc });
  delete ph.win.scrollTo;
  typingOnHome(ph, vp);
  assert.doesNotThrow(() => ph.blur());
  vp.stop();
});

// ---------- the reload guard ----------

function workerKit() {
  const listeners = [], store = new Map();
  let reloads = 0;
  const reg = { update: () => Promise.resolve() };
  const sw = { controller: { state: 'activated' }, addEventListener: (type, fn) => { if (type === 'controllerchange') listeners.push(fn); }, register: () => Promise.resolve(reg) };
  const win = { navigator: { serviceWorker: sw }, location: { reload: () => { reloads += 1; } },
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } };
  return { win, change: () => listeners.forEach(fn => fn({})), reloads: () => reloads };
}

test('a new shell never reloads the page while the terminal\'s typing line has a send on its way; once it ends it comes', async () => {
  const k = workerKit();
  let busy = true;
  const b = bootPage({ win: { ...k.win, AidinalPhoneTermField: { busy: () => busy } } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await b.flush();
  k.change();
  assert.equal(k.reloads(), 0, 'held while a Return\'s words or its Enter are still going, with nothing in any box');
  b.advance(5000);
  assert.equal(k.reloads(), 0);
  busy = false;
  b.advance(1000);
  assert.equal(k.reloads(), 1);
});

test('a page without the typing line, or one that says nothing is going, holds nothing', async () => {
  for (const AidinalPhoneTermField of [undefined, {}, { busy: () => false }, { busy: 'yes' }]) {
    const k = workerKit();
    const b = bootPage({ win: { ...k.win, AidinalPhoneTermField } });
    await b.flush();
    b.pending('/api/phone/state')[0].answer(200, madeUpState());
    await b.flush();
    k.change();
    assert.equal(k.reloads(), 1, JSON.stringify(AidinalPhoneTermField));
  }
});

// ---------- the home's Open pill ----------

test('a press on the Open pill beside the chip opens the main orb\'s sheet, as the name does', async t => {
  globalThis.AidinalPhoneOrbTools = tools;
  globalThis.AidinalPhoneModelChip = chip;
  globalThis.AidinalPhoneRemote = nav;
  t.after(() => { delete globalThis.AidinalPhoneOrbTools; delete globalThis.AidinalPhoneModelChip; delete globalThis.AidinalPhoneRemote; });
  const b = bootPage({ win: { history: { pushState() {}, replaceState() {}, back() {}, state: null }, location: { pathname: '/phone', search: '', hash: '' }, innerWidth: 390 } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await b.flush();
  const home = b.parts.chat.innerHTML;
  const pill = /<span class="main-go" data-act="([^"]+)" aria-hidden="true">/.exec(home);
  assert.ok(pill, 'the Open pill sits in the head with the chip');
  assert.match(home, /<div class="main-head"><button type="button" class="main-open" data-act="main"[^>]*>.*?<\/button><div class="main-model"><button type="button" class="rmt-chip"/);
  const span = { tagName: 'SPAN', dataset: { act: pill[1] } };
  b.click({ closest: sel => (sel === '[data-act]' ? span : null) });
  await b.flush();
  assert.equal(b.p.ui.sheet && b.p.ui.sheet.kind, 'main');
});

// ---------- the home's scroll bar ----------

// The home is shorter with the chip beside Main orb, so in a desktop browser it can fit with no scroll bar until its box
// grows. A bar that then came would narrow the box after web/grow.js fitted it (and grow.js measures with the box one
// line high, when the page may fit again), so the words would wrap one line taller and scroll. The narrow home keeps its
// scroll bar all the time, as a page that scrolls does; a sheet still holds the page still under it (body.has-sheet,
// which only reaches the page while html leaves its overflow alone), and the two panes keep theirs as they were. An
// iPhone's bars take no width either way.
const fs = require('fs');
const path = require('path');
const PAGE_CSS = [...fs.readFileSync(path.join(__dirname, '..', 'phone.html'), 'utf8').matchAll(/<style>([\s\S]*?)<\/style>/g)]
  .map(m => m[1].replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
const pageRules = () => [...PAGE_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].replace(/^[\s\S]*@media[^{]*$/, '').trim(), body: m[2] }));
const NARROW_HOME = 'html:not(:has(> body.has-sheet, > body > .app[data-layout="wide"]))';

test('the narrow home with no sheet open keeps its scroll bar, so a growing box never wraps again under a new one', () => {
  const held = pageRules().filter(r => /(?:^|;|\s)overflow(?:-y)?\s*:\s*scroll/.test(r.body));
  assert.equal(held.length, 1, 'one rule holds the bar');
  assert.equal(held[0].selector, NARROW_HOME, 'the root only, and never under a sheet or in two panes');
  assert.match(held[0].body, /^\s*overflow-y\s*:\s*scroll\s*;?\s*$/, 'the side bar alone, nothing else');
});

test('a sheet still holds the page still, and no rule reserves an empty strip instead of the bar', () => {
  const rules = pageRules();
  assert.ok(rules.some(r => r.selector === 'body.has-sheet' && /overflow\s*:\s*hidden/.test(r.body)), 'body.has-sheet still hides the page\'s overflow');
  assert.ok(rules.every(r => !/scrollbar-gutter/.test(r.body)), 'a gutter leaves an empty strip the home bar cannot reach');
  const root = rules.filter(r => r.selector.split(',').some(s => /^html\b/.test(s.trim())) && /overflow/.test(r.body));
  assert.deepEqual(root.map(r => r.selector), [NARROW_HOME], 'html sets its overflow only on the narrow home with no sheet');
  assert.ok(rules.some(r => /scrollbar-width\s*:\s*thin/.test(r.body) && /scrollbar-color\s*:\s*var\(--edge\) transparent/.test(r.body)), 'in the page\'s own thin colors');
});
