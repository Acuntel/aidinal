'use strict';
// A key wait answered in the terminal itself, with no keys (PY decision 3, web/phone-term-pick.js): the picker is read
// from the screen's visible rows in Claude Code's own shapes (numbered and not, wrapped labels and descriptions, the
// pointer anywhere in the list, a boxed picker, the footer that names Esc), and nothing that is not one is read as one
// (a lone quoted > line). A tap on a choice gives the Up or Down presses from the pointer to it, then Enter; a tap on
// the pointer's own choice is Enter; a tap on the footer is Esc; any other tap is nobody's. A swipe right is Esc only when
// it is long, level and quick, and starts clear of the edge iOS keeps for Back. The first three key waits show a hint.
// Every screen here is made up; nothing is drawn or typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const pick = require('../web/phone-term-pick.js');

// /model's picker as Claude Code draws it: a heading, a blank row, four numbered choices with the pointer on the second,
// a blank row and its footer.
const MODEL = [
  ' Select model',
  ' Switch between Claude models for this session.',
  '',
  '   1. Default (recommended)',
  ' \u276f 2. Opus',
  '   3. Sonnet',
  '   4. Haiku',
  '',
  ' Enter to confirm \u00b7 Esc to exit',
];

test('a numbered picker: its choices, the pointer on the second, the footer two rows under the block', () => {
  const p = pick.pickerOf(MODEL);
  assert.deepEqual(p, { pointer: 1, choices: [{ first: 3, last: 3 }, { first: 4, last: 4 }, { first: 5, last: 5 }, { first: 6, last: 6 }], footer: 8 });
});

test('tapOf: a choice above the pointer is Up presses then Enter, below is Down, the pointer\'s own is Enter, the footer is Esc', () => {
  const p = pick.pickerOf(MODEL);
  assert.deepEqual(pick.tapOf(p, 3), { up: 1 });
  assert.deepEqual(pick.tapOf(p, 4), { enter: true });
  assert.deepEqual(pick.tapOf(p, 5), { down: 1 });
  assert.deepEqual(pick.tapOf(p, 6), { down: 2 });
  assert.deepEqual(pick.tapOf(p, 8), { esc: true });
  assert.equal(pick.tapOf(p, 0), null, 'a heading above the first choice is nobody\'s tap');
  assert.equal(pick.tapOf(p, 2), null, 'a blank row above the block');
  assert.equal(pick.tapOf(p, 7), null, 'a blank row between the block and its footer');
  assert.equal(pick.tapOf(p, 40), null);
  assert.equal(pick.tapOf(null, 3), null, 'no picker: every tap is an ordinary tap');
});

test('unnumbered choices, wrapped labels and description lines belong to the choice above them', () => {
  const screen = [
    'Some output from before.',
    '',
    '  Choose how to continue',
    '',
    '  \u276f Keep going with the plan',
    '      and check each step against the tests',
    '    Stop here',
    '      Nothing else is changed.',
    '    Start over',
    '',
    '  Esc to cancel',
  ];
  const p = pick.pickerOf(screen);
  assert.deepEqual(p, { pointer: 0, choices: [{ first: 4, last: 5 }, { first: 6, last: 7 }, { first: 8, last: 8 }], footer: 10 }, 'the pointer at the top');
  assert.deepEqual(pick.tapOf(p, 5), { enter: true }, 'a tap on a wrapped label picks its choice');
  assert.deepEqual(pick.tapOf(p, 7), { down: 1 }, 'a tap on a description picks its choice');
  assert.deepEqual(pick.tapOf(p, 8), { down: 2 });
  assert.equal(pick.tapOf(p, 2), null);
});

test('the pointer at the bottom of the list, and a footer further than three rows under it is no footer', () => {
  const screen = ['   1. Yes', '   2. Yes, and do not ask again', ' \u276f 3. No, and tell Claude what to do', '', '', '', ' Esc to cancel'];
  const p = pick.pickerOf(screen);
  assert.deepEqual(p, { pointer: 2, choices: [{ first: 0, last: 0 }, { first: 1, last: 1 }, { first: 2, last: 2 }], footer: -1 });
  assert.deepEqual(pick.tapOf(p, 0), { up: 2 });
  assert.equal(pick.tapOf(p, 6), null);
});

test('a boxed picker: its leading and trailing borders are set aside with the columns kept, and its border rows end the block', () => {
  const W = 40;
  const row = t => `\u2502${t}${' '.repeat(W - 2 - t.length)}\u2502`;
  const screen = [
    `\u256d${'\u2500'.repeat(W - 2)}\u256e`,
    row(' Bash command'),
    row('   npm test -- rooms'),
    row(' Do you want to proceed?'),
    row(' \u276f 1. Yes'),
    row('   2. Yes, and do not ask again'),
    row('   3. No, and tell Claude'),
    row(''),
    row(' Esc to cancel'),
    `\u2570${'\u2500'.repeat(W - 2)}\u256f`,
  ];
  const p = pick.pickerOf(screen);
  assert.deepEqual(p, { pointer: 0, choices: [{ first: 4, last: 4 }, { first: 5, last: 5 }, { first: 6, last: 6 }], footer: 8 });
  assert.deepEqual(pick.tapOf(p, 6), { down: 2 });
  assert.equal(pick.tapOf(p, 3), null, 'the question above the first choice');
  assert.equal(pick.tapOf(p, 9), null, 'the box\'s bottom border');
});

test('a numbered picker takes only numbered rows as choices; a row of other words ends it', () => {
  const screen = ['   1. Opus', ' \u276f 2. Sonnet', '   Learn more about models', '   3. Haiku'];
  const p = pick.pickerOf(screen);
  assert.deepEqual(p.choices, [{ first: 0, last: 0 }, { first: 1, last: 1 }], 'the row of words is not a choice, and the block stops there');
  assert.equal(pick.tapOf(p, 3), null);
  assert.equal(pick.pickerOf(['    1) one', '\u276f 2) two']), null, 'a row past the pointer\'s label column above the first choice is no choice');
  assert.deepEqual(pick.pickerOf([' \u276f 1) one', '   2) two']).choices, [{ first: 0, last: 0 }, { first: 1, last: 1 }], '1) counts as a number too');
});

test('a blank row inside a list ends the block, so only the pointer\'s part of it is the picker', () => {
  const p = pick.pickerOf(['   1. Opus', ' \u276f 2. Sonnet', '', '   3. Haiku', '   4. Fable']);
  assert.deepEqual(p.choices, [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
  assert.equal(pick.tapOf(p, 3), null);
});

test('a lone quoted > line, or a pointer with one choice, is not a picker', () => {
  assert.equal(pick.pickerOf(['Here is what you said:', '', '> Fix the tax table', '', 'Done.']), null, 'a lone > line in the output');
  assert.equal(pick.pickerOf([' \u276f 1. Only one']), null, 'a picker has two choices at least');
  assert.equal(pick.pickerOf(['', '   ', '']), null);
  assert.equal(pick.pickerOf([]), null);
  assert.equal(pick.pickerOf(null), null);
  assert.equal(pick.pickerOf(['>no space', '  two']), null, '> must be followed by one space and a word');
  assert.equal(pick.pickerOf(['\u2502 > \u2502']), null, 'an empty input box');
});

test('a quoted > line in the output above a real picker: the lowest pointer row is the picker\'s', () => {
  const screen = ['> Fix the tax table', '  and the totals', '', 'Pick one:', '> 1. Keep it', '  2. Undo it', '', 'Esc to cancel'];
  const p = pick.pickerOf(screen);
  assert.deepEqual(p, { pointer: 0, choices: [{ first: 4, last: 4 }, { first: 5, last: 5 }], footer: 7 });
  assert.equal(pick.tapOf(p, 0), null, 'the quoted line is output');
});

test('what you said, wrapped onto a second line as Claude Code shows it, is not a picker: a > pointer needs numbered choices', () => {
  assert.equal(pick.pickerOf(['> Wire quantities to the room size, then tax, then', '  the summary.', '', '\u25cf Bash(npm test)', '\u2502 >  \u2502']), null);
  assert.equal(pick.pickerOf(['> Keep it', '  Undo it']), null, 'unnumbered > choices are not read');
  assert.deepEqual(pick.pickerOf(['> 1. Keep it', '  2. Undo it']).choices, [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
  assert.deepEqual(pick.pickerOf([' \u276f Keep going', '   Stop here']).choices, [{ first: 0, last: 0 }, { first: 1, last: 1 }], '\u276f needs no numbers');
});

test('with \u276f and > both on screen, \u276f wins even above a > row', () => {
  const screen = [' \u276f 1. Opus', '   2. Sonnet', '', '> Use the second price column', '  then the third'];
  const p = pick.pickerOf(screen);
  assert.deepEqual(p.choices, [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
  assert.deepEqual(pick.tapOf(p, 1), { down: 1 });
  assert.equal(pick.tapOf(p, 4), null);
});

test('rowOf reads a buffer line cell by cell with its columns kept: a wide character keeps its two columns', () => {
  const cells = [['\u276f', 1], [' ', 1], ['\u65e5', 2], ['', 0], ['x', 1], ['\ud83d\ude00', 2], ['', 0], ['', 1]];
  const line = { length: cells.length, getCell: x => ({ getChars: () => cells[x][0], getWidth: () => cells[x][1] }) };
  const row = pick.rowOf(line);
  assert.equal(row.length, cells.length, 'one character a column');
  assert.equal(row[0], '\u276f');
  assert.equal(row[2], '\u65e5');
  assert.equal(row[3], ' ', 'the empty half of a wide character');
  assert.equal(row[4], 'x');
  assert.equal(pick.rowOf(null), '');
});

test('swipeOf: long, level and quick, one finger, starting 40 px in from the edge; off while selecting or with a sideways box', () => {
  const s = (x, y, more = {}) => ({ x, y, ...more });
  assert.equal(pick.swipeOf(s(60, 300), s(140, 310), 300, 0), true);
  assert.equal(pick.swipeOf(s(39, 300), s(200, 300), 300, 0), false, 'the edge belongs to iOS\'s Back');
  assert.equal(pick.swipeOf(s(40, 300), s(120, 300), 300, 0), true, 'exactly 40 px in');
  assert.equal(pick.swipeOf(s(70, 300), s(140, 300), 300, 30), true, 'measured from the screen\'s left edge');
  assert.equal(pick.swipeOf(s(60, 300), s(123, 300), 300, 0), false, 'at least 64 px long');
  assert.equal(pick.swipeOf(s(60, 300), s(124, 300), 300, 0), true);
  assert.equal(pick.swipeOf(s(60, 300), s(140, 341), 300, 0), false, 'twice as far sideways as up or down');
  assert.equal(pick.swipeOf(s(60, 300), s(140, 260), 300, 0), true);
  assert.equal(pick.swipeOf(s(60, 300), s(140, 300), 600, 0), false, 'in under 600 ms');
  assert.equal(pick.swipeOf(s(200, 300), s(100, 300), 300, 0), false, 'a swipe left is not one');
  assert.equal(pick.swipeOf(s(60, 300, { fingers: 2 }), s(140, 300), 300, 0), false, 'two fingers');
  assert.equal(pick.swipeOf(s(60, 300), s(140, 300, { fingers: 2 }), 300, 0), false);
  assert.equal(pick.swipeOf(s(60, 300, { selecting: true }), s(140, 300), 300, 0), false, 'off while a selection is open');
  assert.equal(pick.swipeOf(s(60, 300, { sideways: true }), s(140, 300), 300, 0), false, 'off while the box scrolls sideways');
  assert.equal(pick.swipeOf(null, s(140, 300), 300, 0), false);
  assert.equal(pick.swipeOf(s('a', 300), s(140, 300), 300, 0), false);
  assert.equal(pick.swipeOf(s(60, 300), s(140, 300), -1, 0), false);
  assert.equal(pick.swipeOf(s(60, 300), s(140, 300), 300), true, 'the edge at 0 when not given');
  assert.equal(pick.swipeOf(s(69, 300), s(140, 300), 300, 30), false, 'under 40 px in from an edge at 30');
});

test('hint: the first three key waits on a phone say how to answer one, counted in the page\'s storage', () => {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  assert.deepEqual([pick.hint(storage), pick.hint(storage), pick.hint(storage), pick.hint(storage)], [true, true, true, false]);
  assert.equal(store.get('aidinal-phone-pick-hints'), '3');
  assert.equal(pick.WORDS.hint, 'Tap a choice to pick it, or swipe right to close it.');
  assert.equal(pick.hint(null), false, 'no storage: no count, no hint');
  assert.equal(pick.hint({ getItem: () => { throw new Error('blocked'); } }), false, 'storage that refuses');
  store.set('aidinal-phone-pick-hints', 'nonsense');
  assert.equal(pick.hint(storage), true, 'a count that is not a number starts again');
});

test('faceOf: a picker\'s choices without its pointer, so a pointer moved by the arrows a tap sent is the same picker; another picker, or none, is not', () => {
  const face = pick.faceOf(MODEL);
  assert.equal(face, ['   1. Default (recommended)', '   2. Opus', '   3. Sonnet', '   4. Haiku'].join('\n'));
  const moved = MODEL.map((row, i) => (i === 4 ? '   2. Opus' : i === 6 ? ' \u276f 4. Haiku' : row));
  assert.equal(pick.faceOf(moved), face, 'Claude Code moved the pointer for the arrows: the same picker');
  const quoted = ['   1. Yes', ' > 2. No', ''];
  assert.equal(pick.faceOf(quoted), '   1. Yes\n   2. No', 'a > pointer is taken out too');
  const boxed = ['\u2502 \u276f 1. Yes    \u2502', '\u2502   2. No     \u2502'];
  assert.equal(pick.faceOf(boxed), pick.faceOf(['\u2502   1. Yes    \u2502', '\u2502 \u276f 2. No     \u2502']), 'a boxed picker, its border set aside');
  assert.notEqual(pick.faceOf([' Allow this edit?', '', ' \u276f 1. Yes', '   2. No']), face, 'the next dialog is another picker');
  assert.equal(pick.faceOf(['> what you said', '  goes on here']), '', 'no picker: no face');
  assert.equal(pick.faceOf(null), '');
});
