'use strict';
// TB decisions 1 and 2, the shared box (web/grow.js): every message box starts one line high and grows with its words,
// line by line, to at most 40 percent of the visible height (the visual viewport on a phone, so it stays above the
// keyboard), then scrolls inside; set empty it shrinks back to one line. On a touch device Return makes a new line and
// the send button sends; with a keyboard Enter sends and Shift with Enter makes a new line, and a word being composed
// (an input method) is never sent. The page parts run on a made-up page under Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const GROW = require('../web/grow.js');

test('a box is one line at least, its words\' height up to the room, then that room and scrolling inside', () => {
  assert.deepEqual(GROW.heightFor({ content: 48, most: 300 }), { height: 48, scrolls: false });
  assert.deepEqual(GROW.heightFor({ content: 136, most: 300 }), { height: 136, scrolls: false }, 'four lines show whole');
  assert.deepEqual(GROW.heightFor({ content: 900, most: 300 }), { height: 300, scrolls: true });
  assert.deepEqual(GROW.heightFor({ content: 40.2, least: 48, most: 300 }), { height: 48, scrolls: false }, 'never under one line');
  assert.deepEqual(GROW.heightFor({ content: 120, least: 48, most: 30 }), { height: 48, scrolls: true }, 'a room smaller than a line still keeps the line');
  assert.deepEqual(GROW.heightFor({ content: 120 }), { height: 120, scrolls: false }, 'with no room known it shows every line');
  assert.deepEqual(GROW.heightFor(null), { height: 0, scrolls: false });
});

test('the room is 40 percent of the visible height: the visual viewport where there is one, else the window', () => {
  assert.equal(GROW.SHARE, 0.4);
  assert.equal(GROW.mostFor({ visualViewport: { height: 500 }, innerHeight: 844 }), 200, 'the keyboard is up: the part above it');
  assert.equal(GROW.mostFor({ innerHeight: 600 }), 240);
  assert.equal(GROW.mostFor({ visualViewport: { height: 0 }, innerHeight: 0 }), 0);
  assert.equal(GROW.mostFor(null), 0);
});

test('Return makes a new line on a touch device; with a keyboard Enter sends and Shift with Enter makes a new line', () => {
  const key = (k, o = {}) => ({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, keyCode: 13, ...o });
  assert.equal(GROW.keyAction(key('Enter'), true), 'line');
  assert.equal(GROW.keyAction(key('Enter', { shiftKey: true }), true), 'line');
  assert.equal(GROW.keyAction(key('Enter'), false), 'send');
  assert.equal(GROW.keyAction(key('Enter', { shiftKey: true }), false), 'line');
  assert.equal(GROW.keyAction(key('Enter', { isComposing: true }), false), '', 'a word being composed is never sent');
  assert.equal(GROW.keyAction(key('Enter', { keyCode: 229 }), false), '');
  assert.equal(GROW.keyAction(key('Enter', { ctrlKey: true }), false), '', 'Ctrl, Alt and the Windows or Command key with Enter are left alone');
  assert.equal(GROW.keyAction(key('a'), false), '');
  assert.equal(GROW.keyAction(null, false), '');
});

test('a touch device is one with no hover and a coarse pointer', () => {
  const win = q => ({ matchMedia: m => ({ matches: m === q }) });
  assert.equal(GROW.isTouch(win(GROW.TOUCH)), true);
  assert.equal(GROW.isTouch(win('nothing')), false);
  assert.equal(GROW.isTouch({}), false);
});

// ---------- in a page ----------

// A made-up textarea: the height its words need (need) and its own style, as a page lays it out.
function box({ need = 22, lineHeight = '22px', pad = 12, border = 1, grow = true, form = null } = {}) {
  const el = { style: {}, value: '', tagName: 'TEXTAREA', form, dataset: grow ? { grow: '' } : {},
    matches: sel => grow && sel === GROW.SELECTOR, get scrollHeight() { return need + 2 * pad; } };
  el.cs = { borderTopWidth: `${border}px`, borderBottomWidth: `${border}px`, paddingTop: `${pad}px`, paddingBottom: `${pad}px`, lineHeight };
  return el;
}

function page({ vv = 844, touch = false, boxes = [] } = {}) {
  const heard = {};
  const on = (where, name, fn) => { heard[`${where}:${name}`] = fn; };
  const doc = { addEventListener: (n, fn) => on('doc', n, fn), querySelectorAll: () => boxes, body: {}, defaultView: null };
  const win = {
    document: doc, innerHeight: vv, getComputedStyle: el => el.cs, matchMedia: q => ({ matches: touch && q === GROW.TOUCH }),
    visualViewport: { height: vv, addEventListener: (n, fn) => on('vv', n, fn) }, addEventListener: (n, fn) => on('win', n, fn),
    MutationObserver: function Observer(fn) { heard.mutation = fn; this.observe = (target, o) => { heard.observed = [target, o]; }; },
  };
  doc.defaultView = win;
  return { win, doc, heard };
}

test('fit sizes a box to its words, one line at least, and lets it scroll only past the room', () => {
  const { win } = page({ vv: 844 });
  const one = box({ need: 22 });
  GROW.fit(one, win);
  assert.deepEqual([one.style.height, one.style.overflowY], ['48px', 'hidden'], 'one line: 12 + 22 + 12 and the two borders');
  const four = box({ need: 88 });
  GROW.fit(four, win);
  assert.deepEqual([four.style.height, four.style.overflowY], ['114px', 'hidden'], 'four lines show whole');
  const long = box({ need: 1200 });
  GROW.fit(long, win);
  assert.deepEqual([long.style.height, long.style.overflowY], ['337px', 'auto'], '40 percent of 844, then it scrolls inside');
  const empty = box({ need: 0 });
  GROW.fit(empty, win);
  assert.equal(empty.style.height, '48px', 'empty, it is one line high again');
  const hidden = { ...box({ need: 88 }), getClientRects: () => [] };
  assert.equal(GROW.fit(hidden, win), false, 'a box not laid out (hidden, or on a tab not shown) is fitted when it shows');
  assert.equal(hidden.style.height, undefined);
  assert.doesNotThrow(() => GROW.fit(null, win));
  assert.doesNotThrow(() => GROW.fit(one, null));
});

test('set puts words in a box and fits it at once, as a sent box empties', () => {
  const { win } = page();
  const el = box({ need: 88 });
  GROW.set(el, 'Line one\nLine two', win);
  assert.equal(el.value, 'Line one\nLine two');
  assert.equal(el.style.height, '114px');
});

test('wired, a page fits a box as it is typed in and when the visible height changes, and every new box at once', () => {
  const a = box({ need: 44 }), b = box({ need: 22 });
  const { win, doc, heard } = page({ boxes: [a, b] });
  GROW.wire(win);
  heard['doc:input']({ target: a });
  assert.equal(a.style.height, '70px');
  heard['doc:input']({ target: { matches: () => false, style: {} } });
  win.visualViewport.height = 300;
  const tall = box({ need: 400 });
  heard['doc:input']({ target: tall });
  assert.deepEqual([tall.style.height, tall.style.overflowY], ['120px', 'auto'], 'the keyboard came up: 40 percent of what is left');
  heard['vv:resize']();
  assert.equal(b.style.height, '48px', 'every box is fitted again');
  assert.equal(heard.observed[0], doc.body);
  const added = box({ need: 66 });
  const holder = { nodeType: 1, matches: () => false, querySelectorAll: () => [added] };
  heard.mutation([{ addedNodes: [holder, { nodeType: 3 }] }]);
  assert.equal(added.style.height, '92px', 'a box drawn again with its words is fitted');
  assert.equal(GROW.wire(win), false, 'a page is wired once');
});

test('wired, Enter in a box sends its form with a keyboard and makes a new line on a touch device', () => {
  const sent = [];
  const form = { requestSubmit: () => sent.push('submit') };
  const key = (target, o = {}) => { const e = { key: 'Enter', target, shiftKey: false, isComposing: false, keyCode: 13, prevented: false, preventDefault() { e.prevented = true; }, ...o }; return e; };
  const desk = page({ touch: false });
  GROW.wire(desk.win);
  const el = box({ form });
  const enter = key(el);
  desk.heard['doc:keydown'](enter);
  assert.deepEqual([sent, enter.prevented], [['submit'], true], 'Enter sends, and makes no new line');
  const shift = key(el, { shiftKey: true });
  desk.heard['doc:keydown'](shift);
  assert.deepEqual([sent.length, shift.prevented], [1, false], 'Shift with Enter makes a new line');
  const loose = key(box({ form: null }));
  desk.heard['doc:keydown'](loose);
  assert.equal(loose.prevented, false, 'a box with no form of its own (Paste text, a page with its own keys) keeps Enter as a new line');
  const other = key({ matches: () => false });
  desk.heard['doc:keydown'](other);
  assert.equal(other.prevented, false, 'a box that does not grow is left alone');
  const phone = page({ touch: true });
  GROW.wire(phone.win);
  const tap = key(box({ form }));
  phone.heard['doc:keydown'](tap);
  assert.deepEqual([sent.length, tap.prevented], [1, false], 'on a touch device Return makes a new line; the send button sends');
});
