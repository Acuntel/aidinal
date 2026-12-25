'use strict';
// A blinking caret when tapped in, one mark only (PY decision 4, web/phone-term-text.js): Claude Code hides the
// terminal's cursor (DECTCEM, CSI ? 25 l), so while it is hidden the phone draws its own 2 px mint bar at the caret: the
// parked cursor when it is on screen and trusted (its cell is inverse, or text stands just to its left), else Claude
// Code's own caret, the lowest one-cell inverse run in the screen's last 12 rows; none otherwise. Its inverse cell is
// covered by a patch, so the bar is the only caret. It shows only while the view says so (the text box focused, no key
// wait, no selection), never on a frozen snapshot, stays solid for a moment after each key, and a program that shows its
// cursor gets xterm's own. Both caret shapes are played on made-up streams; nothing is drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../web/phone-term-text.js');
const { fakeDoc, fakeWin, fakeTerm, fakeScreen, lineOf } = require('./fixtures/phone/py-term-fakes');

const CELL = 7, ROW = 15, COLS = 40, ROWS = 10;

// A buffer of rows lines, with the cursor where Claude Code parks it.
function buffer(lines, { cursorX = 0, cursorY = 0, baseY = 0, viewportY = baseY } = {}) {
  const all = lines.map(l => (typeof l === 'string' ? lineOf(l, COLS) : l));
  return { cursorX, cursorY, baseY, viewportY, length: all.length, getLine: i => all[i] };
}
const screenOf = rows => Array.from({ length: ROWS }, (_, i) => (i in rows ? rows[i] : ''));

test('caretCell (a): the parked cursor at the end of what was typed, trusted by the text to its left', () => {
  const lines = screenOf({ 7: '\u2502 > fix the tax tab', 9: '  ? for shortcuts' });
  assert.deepEqual(text.caretCell(buffer(lines, { cursorX: 19, cursorY: 7 }), false), { x: 19, y: 7, line: 7, inverse: false });
  assert.deepEqual(text.caretCell(buffer(lines, { cursorX: 20, cursorY: 7 }), false), { x: 20, y: 7, line: 7, inverse: false }, 'one space after a word is still beside text');
  assert.equal(text.caretCell(buffer(lines, { cursorX: 19, cursorY: 7 }), true), null, 'a cursor that shows is xterm\'s to draw');
});

test('caretCell (b): a cursor parked below the frame on a blank row is not trusted; Claude Code\'s own inverse caret is used', () => {
  const lines = screenOf({ 6: '\u2502 > fix the tax table', 7: lineOf('\u2502 > fix the tax table ', COLS, { inverse: [20] }), 9: '' });
  const b = buffer(lines.map((l, i) => (i === 7 ? l : l)), { cursorX: 0, cursorY: 9 });
  assert.deepEqual(text.caretCell(b, false), { x: 20, y: 7, line: 7, inverse: true });
  const inverseCursor = buffer(screenOf({ 3: lineOf('   ', COLS, { inverse: [2] }) }), { cursorX: 2, cursorY: 3 });
  assert.deepEqual(text.caretCell(inverseCursor, false), { x: 2, y: 3, line: 3, inverse: true }, 'a parked cursor on an inverse cell is trusted');
});

test('caretCell: a run of several inverse cells is a highlight, not a caret; rows above the last 12 are not looked at; nothing found is none', () => {
  const highlight = screenOf({ 4: lineOf('  Opus  ', COLS, { inverse: [2, 3, 4, 5] }) });
  assert.equal(text.caretCell(buffer(highlight, { cursorX: 0, cursorY: 9 }), false), null);
  const two = screenOf({ 2: lineOf('ab', COLS, { inverse: [0] }), 5: lineOf('cd', COLS, { inverse: [1] }) });
  assert.deepEqual(text.caretCell(buffer(two, { cursorX: 0, cursorY: 9 }), false), { x: 1, y: 5, line: 5, inverse: true }, 'the lowest one');
  const tall = Array.from({ length: 30 }, (_, i) => (i === 3 ? lineOf('x', COLS, { inverse: [0] }) : ''));
  const deep = { ...buffer(tall, { cursorX: 0, cursorY: 29 }), length: 30 };
  assert.equal(text.caretCell({ ...deep, baseY: 0 }, false), null, 'row 3 of 30 is above the last 12');
  const wide = screenOf({ 4: lineOf('\u65e5', COLS, { inverse: [0] }) });
  assert.deepEqual(text.caretCell(buffer(wide, { cursorX: 0, cursorY: 9 }), false), { x: 0, y: 4, line: 4, inverse: true }, 'a wide character is one cell');
  assert.equal(text.caretCell(buffer(screenOf({}), { cursorX: 0, cursorY: 9 }), false), null);
  assert.equal(text.caretCell(null, false), null);
});

test('caretCell: a caret out of view (the history scrolled up) is not drawn', () => {
  const lines = [...Array.from({ length: 20 }, (_, i) => `old ${i}`), ...screenOf({ 7: '> typed' })];
  assert.deepEqual(text.caretCell(buffer(lines, { cursorX: 7, cursorY: 7, baseY: 20 }), false), { x: 7, y: 7, line: 27, inverse: false });
  assert.equal(text.caretCell(buffer(lines, { cursorX: 7, cursorY: 7, baseY: 20, viewportY: 5 }), false), null);
});

// A layer on a made-up terminal whose screen has Claude Code's input line at row 7.
function withCaret({ inverseAt = -1, cursor = { x: 9, y: 7 } } = {}) {
  const doc = fakeDoc(), w = fakeWin(), term = fakeTerm({ cols: COLS, rows: ROWS });
  term.set(7, '\u2502 > hello ', inverseAt >= 0 ? { inverse: [inverseAt] } : {});
  Object.assign(term.buffer.active, { cursorX: cursor.x, cursorY: cursor.y });
  const { screen } = fakeScreen(doc, term, { cell: CELL, row: ROW });
  const t = text.createTermText({ term, screen, doc, win: w.win });
  w.frame();
  const caret = t.el.querySelector('.term-caret'), patch = t.el.querySelector('.term-patch');
  return { doc, w, term, t, caret, patch, on: el => el.classList.contains('is-on') };
}

test('DECTCEM: CSI ? 25 l hides the cursor, so the phone draws its caret; ? 25 h shows it, so xterm draws its own; xterm still acts on both', () => {
  const c = withCaret();
  c.t.caret.show(true);
  assert.equal(c.on(c.caret), false, 'the cursor shows: xterm draws its own blinking mint bar');
  assert.deepEqual(c.term.csi('?', 'l', [25]), [false], 'returning false, so xterm still hides it');
  c.w.frame();
  assert.equal(c.on(c.caret), true);
  assert.deepEqual([c.caret.style.left, c.caret.style.top, c.caret.style.height], [`${9 * CELL}px`, `${7 * ROW}px`, `${ROW}px`]);
  assert.equal(c.t.caretLine(), 7);
  c.term.csi('?', 'h', [1, [25]]);
  c.w.frame();
  assert.equal(c.on(c.caret), false, 'shown again (25 among other modes)');
  c.term.csi('?', 'l', [1049]);
  c.w.frame();
  assert.equal(c.on(c.caret), false, 'another mode says nothing about the cursor');
  c.term.csi('?', 'l', [25]);
  c.w.frame();
  assert.equal(c.on(c.caret), true);
  assert.deepEqual(c.term.esc('c'), [false], 'a reset');
  c.w.frame();
  assert.equal(c.on(c.caret), false, 'a reset shows the cursor');
});

test('one mark: Claude Code\'s inverse caret cell is covered by a patch holding its character, so the bar is the only caret', () => {
  const c = withCaret({ inverseAt: 10, cursor: { x: 0, y: 9 } });
  c.term.csi('?', 'l', [25]);
  c.t.caret.show(true);
  c.w.frame();
  assert.equal(c.on(c.caret), true);
  assert.equal(c.caret.style.left, `${10 * CELL}px`, 'at Claude Code\'s own caret, as the parked cursor is not trusted');
  assert.equal(c.on(c.patch), true);
  assert.deepEqual([c.patch.textContent, c.patch.style.left, c.patch.style.width, c.patch.style.fontSize], [' ', `${10 * CELL}px`, `${CELL}px`, '12px']);
  c.t.caret.show(false);
  assert.deepEqual([c.on(c.caret), c.on(c.patch)], [false, false], 'the phone\'s caret hides: the patch goes, and Claude Code\'s block shows as it draws it');
});

test('the caret shows only when the view says so, never on a frozen snapshot, and stays solid for 500 ms after a key', () => {
  const c = withCaret();
  c.term.csi('?', 'l', [25]);
  c.w.frame();
  assert.equal(c.on(c.caret), false, 'not tapped in');
  c.t.caret.show(true);
  assert.equal(c.on(c.caret), true);
  c.t.caret.key();
  assert.equal(c.caret.classList.contains('is-solid'), true);
  c.w.pass(499);
  c.t.caret.key();
  c.w.pass(499);
  assert.equal(c.caret.classList.contains('is-solid'), true, 'each key starts the 500 ms again');
  c.w.pass(1);
  assert.equal(c.caret.classList.contains('is-solid'), false, 'then it blinks');
  c.w.selection.addRange({ node: c.t.el.querySelector('.tt-row') });
  c.doc.fire('selectionchange');
  assert.equal(c.on(c.caret), false, 'a selection is open');
  c.w.selection.removeAllRanges();
  c.doc.fire('selectionchange');
  c.w.frame();
  assert.equal(c.on(c.caret), true);
});

test('the caret and its patch take no part in a selection or a copy', () => {
  const c = withCaret();
  assert.equal(c.caret.getAttribute('aria-hidden'), 'true');
  assert.equal(c.patch.getAttribute('aria-hidden'), 'true');
  assert.equal(c.caret.parentNode, c.t.el);
  assert.notEqual(c.caret.parentNode, c.t.el.querySelector('.tt-lines'), 'outside the lines, which are what Copy selects');
});

// PZ C5: with Covort's own typing line docked under Claude Code's line, the inverse caret cell gets its patch while
// the line has the focus, without the drawn bar, so only the typing line's caret blinks.
test('caret.patch: the inverse caret cell\'s patch without the drawn bar, and off again', () => {
  const c = withCaret({ inverseAt: 10, cursor: { x: 0, y: 9 } });
  c.term.csi('?', 'l', [25]);
  c.t.caret.patch(true);
  c.w.frame();
  assert.deepEqual([c.on(c.caret), c.on(c.patch)], [false, true], 'the patch alone');
  assert.deepEqual([c.patch.textContent, c.patch.style.left, c.patch.style.top], [' ', `${10 * CELL}px`, `${7 * ROW}px`]);
  c.t.caret.patch(false);
  assert.deepEqual([c.on(c.caret), c.on(c.patch)], [false, false]);
  const plain = withCaret({ cursor: { x: 9, y: 7 } });
  plain.term.csi('?', 'l', [25]);
  plain.t.caret.patch(true);
  plain.w.frame();
  assert.equal(plain.on(plain.patch), false, 'a caret cell that is not inverse needs no patch');
});
