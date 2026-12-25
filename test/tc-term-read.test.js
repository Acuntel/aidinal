'use strict';
// Claude Code 2.1.358's screen read the way the phone needs it (TC decision 3, contracts C1 and C2): its input box on
// every real screen the lead captured (a NO-BREAK SPACE after the live prompt row's mark), the crop under it and the
// rows a crop must refuse, the slash menu it draws ABOVE its box (and the older one under it), the gap a draft needs
// after Claude Code's own words, and the picker reader that now reads U+00A0 as a space and a numbered picker drawn
// above a prompt row that is still drawn. Every screen is the real one from test/fixtures/phone/cc-2.1.358-screens.js
// or made up in its shape; all pure, nothing drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const box = require('../web/phone-term-box.js');
const pick = require('../web/phone-term-pick.js');
const { SCREENS, rowsOf, NBSP } = require('./fixtures/phone/cc-2.1.358-screens');

const texts = name => rowsOf(name).map(r => r.text);
const RULE46 = '\u2500'.repeat(46);
const pad = (s, n = 46) => (s + ' '.repeat(n)).slice(0, n);
// A screen of rows from strings, each padded to n columns, nothing dim.
const made = (lines, n = 46) => lines.map(t => { const text = pad(t, n); return { text, dim: [...text].map(() => false), inverse: [...text].map(() => false) }; });
// The idle screen with some rows put in place of its own.
const withRows = (name, rows) => rowsOf(name).map((r, i) => (rows[i] !== undefined ? made([rows[i]])[0] : r));
const BOX = Object.freeze({ top: 29, bottom: 31, prompt: 30, textCol: 2, rightCol: 45, contentRows: [30] });
const pickOf = lines => pick.pickerOf(lines.map(l => (typeof l === 'string' ? l : l.text)));

// ---------- inputBoxOf on the real screens ----------

test('inputBoxOf: the real idle, cleared, /, /mo, words and ! screens give the box at rows 29 to 31 with Claude Code\'s own words', () => {
  const want = { idle: ['\u276f', ''], cleared: ['\u276f', ''], slash: ['\u276f', '/'], slashMo: ['\u276f', '/mo'], words: ['\u276f', 'hello there from the probe'], bang: ['!', ''] };
  for (const [name, [mark, words]] of Object.entries(want)) {
    const b = box.inputBoxOf(rowsOf(name));
    assert.ok(b, `${name} reads`);
    assert.deepEqual(b, { ...BOX, mark, words, lines: [words], shape: 'rules' }, name);
  }
});

test('inputBoxOf: the ? panel moves the box to rows 15 to 17 and fills the foot, so no box is read; /model\'s picker and the trust prompt have none', () => {
  assert.equal(box.inputBoxOf(rowsOf('question')), null);
  assert.equal(box.inputBoxOf(rowsOf('picker')), null, 'the picker replaces the box; its \u2594 edge is no rule');
  assert.equal(box.inputBoxOf(rowsOf('trust')), null, 'a rule at the top and no bottom rule');
});

test('inputBoxOf: the screen after Esc in the picker reads the live box, not the past prompt "\u276f /model" in the transcript', () => {
  assert.deepEqual(box.inputBoxOf(rowsOf('afterEsc')), { ...BOX, mark: '\u276f', words: '', lines: [''], shape: 'rules' });
});

test('inputBoxOf: the bypass idle screens at 41, 46 and 50 columns read the box, its right edge the last column', () => {
  for (const [name, right] of [['bypass41', 40], ['bypass46', 45], ['bypass50', 49]]) {
    assert.deepEqual(box.inputBoxOf(rowsOf(name)), { ...BOX, rightCol: right, mark: '\u276f', words: '', lines: [''], shape: 'rules' }, name);
  }
});

test('inputBoxOf: the real rows carry U+00A0 after the mark, and a plain space reads the same', () => {
  assert.equal(SCREENS.idle.lines[30][1], NBSP, 'the fixture keeps the real NO-BREAK SPACE');
  const plain = rowsOf('words').map(r => ({ ...r, text: r.text.replace(/\u00a0/g, ' ') }));
  assert.deepEqual(box.inputBoxOf(plain), box.inputBoxOf(rowsOf('words')));
});

// ---------- inputBoxOf's shape rules ----------

test('inputBoxOf: a mark with no space after it, or a mark not at the box\'s column, is no line', () => {
  assert.equal(box.inputBoxOf(withRows('idle', { 30: '\u276fx' })), null, '\u276fx');
  assert.equal(box.inputBoxOf(withRows('idle', { 30: '>x' })), null, '>x');
  assert.equal(box.inputBoxOf(withRows('idle', { 30: ' \u276f 1. Yes' })), null, 'a choice one column in between two rules');
  assert.equal(box.inputBoxOf(withRows('idle', { 30: '  \u276f /model' })), null, 'a menu row two columns in');
  assert.ok(box.inputBoxOf(withRows('idle', { 30: '\u276f' })), 'the mark at the end of its row is a line');
  assert.ok(box.inputBoxOf(withRows('idle', { 30: `>${NBSP}words` })), '> then U+00A0');
});

test('inputBoxOf: the rounded box reads with its mark at column 2, and not at column 1 or 3', () => {
  const W = 46, inner = W - 2;
  const round = mid => made([`\u256d${'\u2500'.repeat(inner)}\u256e`, `\u2502${pad(mid, inner)}\u2502`, `\u2570${'\u2500'.repeat(inner)}\u256f`, '  ? for shortcuts']);
  const b = box.inputBoxOf([...made(Array(10).fill('  output')), ...round(` >${NBSP}git status`)]);
  assert.deepEqual([b.mark, b.textCol, b.rightCol, b.words, b.shape], ['>', 4, 44, 'git status', 'round']);
  assert.equal(box.inputBoxOf([...made(['  output']), ...round('> x')]), null, 'the mark at column 1');
  assert.equal(box.inputBoxOf([...made(['  output']), ...round('  > x')]), null, 'the mark at column 3');
});

test('inputBoxOf: a box high on a short normal-shape screen reads: the bottom edge is looked for from the last row with words', () => {
  const rows = made([' Claude Code', '', '\u25cf Done.', RULE46, `\u276f${NBSP}`, RULE46, '  Sonnet 5', '  ? for shortcuts', ...Array(26).fill('')]);
  const b = box.inputBoxOf(rows);
  assert.deepEqual([b.top, b.bottom, b.prompt], [3, 5, 4]);
  const far = made([RULE46, `\u276f${NBSP}`, RULE46, ...Array(12).fill('  out'), ...Array(10).fill('')]);
  assert.equal(box.inputBoxOf(far), null, 'twelve rows of words under it: its bottom edge is out of the window');
});

test('inputBoxOf: two content rows give one line of words; a row whose words reach the right edge joins the next with no space', () => {
  const b = box.inputBoxOf(withRows('idle', { 28: RULE46, 29: `\u276f${NBSP}fix the tax table`, 30: '  and the totals', 31: RULE46 }));
  assert.deepEqual([b.top, b.bottom, b.contentRows, b.words, b.lines], [28, 31, [29, 30], 'fix the tax table and the totals', ['fix the tax table', 'and the totals']]);
  const full = box.inputBoxOf(withRows('idle', { 28: RULE46, 29: `\u276f${NBSP}${'a'.repeat(44)}`, 30: '  bcd', 31: RULE46 }));
  assert.equal(full.words, `${'a'.repeat(44)}bcd`, 'a word cut at the edge goes on with no space');
  assert.deepEqual(full.lines, ['a'.repeat(44), 'bcd']);
});

// ---------- gapOf ----------

test('gapOf: after a path\'s trailing space nothing, after a word one space, off the content rows one space, with no words nothing', () => {
  const path = withRows('idle', { 30: `\u276f${NBSP}"D:\\work\\estimate\\photo.jpg" ` });
  const pathBox = box.inputBoxOf(path);
  assert.equal(pathBox.words, '"D:\\work\\estimate\\photo.jpg"');
  assert.equal(box.gapOf({ rows: path, box: pathBox, cursor: { x: 31, y: 30 } }), '', 'the computer typed the path and a space');
  const words = rowsOf('words'), wordsBox = box.inputBoxOf(words), real = SCREENS.words.cursor;
  assert.equal(box.gapOf({ rows: words, box: wordsBox, cursor: real }), ' ', 'the real cursor after "probe"');
  assert.equal(box.gapOf({ rows: words, box: wordsBox, cursor: { x: 28, y: 7 } }), ' ', 'the cursor parked off the content rows');
  const idle = rowsOf('idle');
  assert.equal(box.gapOf({ rows: idle, box: box.inputBoxOf(idle), cursor: SCREENS.idle.cursor }), '', 'no words of its own');
  assert.equal(box.gapOf({ rows: idle, box: null, cursor: { x: 0, y: 0 } }), '');
  assert.equal(box.gapOf(null), '');
});

// ---------- slashMenuOf ----------

test('slashMenuOf: /mo gives /model on rows 25 to 26 (selected) and /mobile on 27 to 28, drawn above the box', () => {
  const rows = rowsOf('slashMo');
  assert.deepEqual(box.slashMenuOf(rows, box.inputBoxOf(rows)), { where: 'above', items: [
    { name: '/model', first: 25, last: 26, selected: true, say: 'Switch model (currently Opus 5.6)' },
    { name: '/mobile', first: 27, last: 28, selected: false, say: 'Show QR code to download the Claude m\u2026' },
  ] });
});

test('slashMenuOf: / gives /apple-design and /impeccable, each with its wrapped description', () => {
  const rows = rowsOf('slash');
  const m = box.slashMenuOf(rows, box.inputBoxOf(rows));
  assert.deepEqual(m.items.map(i => [i.name, i.first, i.last, i.selected]), [['/apple-design', 25, 26, true], ['/impeccable', 27, 28, false]]);
  assert.equal(m.items[0].say, 'Create Apple-inspired modern, minimalist UI\u2026');
  const itemAt = row => (m.items.find(i => row >= i.first && row <= i.last) || {}).name || '';
  assert.deepEqual([24, 25, 26, 27, 28, 29].map(itemAt), ['', '/apple-design', '/apple-design', '/impeccable', '/impeccable', '']);
});

test('slashMenuOf: the hints (/snow to turn off, ctrl+y to paste deleted text), a transcript row starting with /, and a block with no \u276f row are no menu', () => {
  for (const name of ['idle', 'cleared', 'words', 'afterEsc']) {
    const rows = rowsOf(name);
    assert.equal(box.slashMenuOf(rows, box.inputBoxOf(rows)), null, name);
  }
  const transcript = withRows('idle', { 28: '/compact ran and kept a summary' });
  assert.equal(box.slashMenuOf(transcript, box.inputBoxOf(transcript)), null, 'a transcript row');
  const unselected = withRows('slashMo', { 25: '    /model            Switch model' });
  assert.equal(box.slashMenuOf(unselected, box.inputBoxOf(unselected)), null, 'no selected row');
  const two = withRows('slashMo', { 27: '  \u276f /mobile           Show QR code to' });
  assert.equal(box.slashMenuOf(two, box.inputBoxOf(two)), null, 'two selected rows');
  assert.equal(box.slashMenuOf(rowsOf('idle'), null), null);
});

test('slashMenuOf: a name past what a tap may type stays an item that cannot be tapped; orphan continuations at the top are dropped', () => {
  const odd = withRows('slashMo', { 23: '                      orphan words', 24: '    /bad$name         A tool' });
  const m = box.slashMenuOf(odd, box.inputBoxOf(odd));
  assert.deepEqual(m.items.map(i => [i.name, i.first, i.last]), [['', 24, 24], ['/model', 25, 26], ['/mobile', 27, 28]]);
  const long = withRows('slashMo', { 27: `    /${'a'.repeat(40)} x` });
  assert.equal(box.slashMenuOf(long, box.inputBoxOf(long)).items[1].name, '', 'a name over 40 characters');
});

test('slashMenuOf: the older shape draws the menu under the box: its items, the selected one, and a row indented past the name continuing one', () => {
  const rows = made([...Array(20).fill(''), '  output', RULE46, `\u276f${NBSP}/m`, RULE46, '  \u276f /model      Set the AI model', '               for this session',
    '    /mcp        Manage MCP servers', '    /bad$x      no', '  plain words', '    /memory     Edit memory files', ...Array(4).fill('')]);
  const m = box.slashMenuOf(rows, box.inputBoxOf(rows));
  assert.deepEqual(m, { where: 'below', items: [
    { name: '/model', first: 24, last: 25, selected: true, say: 'Set the AI model for this session' },
    { name: '/mcp', first: 26, last: 26, selected: false, say: 'Manage MCP servers' },
    { name: '', first: 27, last: 27, selected: false, say: 'no' },
    { name: '/memory', first: 29, last: 29, selected: false, say: 'Edit memory files' },
  ] });
});

// ---------- cropOf ----------

test('cropOf: the six real box screens crop from the top rule down, a foot of 5 (the status row and the mode line keep it on)', () => {
  for (const name of ['idle', 'cleared', 'slash', 'slashMo', 'words', 'bang', 'afterEsc']) {
    const rows = rowsOf(name);
    assert.deepEqual(box.cropOf(rows, { box: box.inputBoxOf(rows), wait: '', pickerOf: pick.pickerOf }), { from: 29, count: 5, foot: 5 }, name);
  }
});

test('cropOf: the bypass screens at 41, 46 and 50 columns have Step 0\'s foot of 5', () => {
  for (const name of ['bypass41', 'bypass46', 'bypass50']) {
    const rows = rowsOf(name);
    assert.deepEqual(box.cropOf(rows, { box: box.inputBoxOf(rows), pickerOf: pick.pickerOf }), { from: 29, count: 5, foot: 5 }, name);
  }
});

test('cropOf: a line of three rows crops from its top rule, and its foot is still the foot of a one-row line', () => {
  const rows = withRows('idle', { 27: RULE46, 28: `\u276f${NBSP}one`, 29: '  two', 30: '  three', 31: RULE46 });
  assert.deepEqual(box.cropOf(rows, { box: box.inputBoxOf(rows), pickerOf: pick.pickerOf }), { from: 27, count: 7, foot: 5 });
});

test('cropOf: none while a key wait is up, and none with no box', () => {
  const rows = rowsOf('idle'), b = box.inputBoxOf(rows);
  for (const wait of ['keys', 'picker', 'auth']) assert.equal(box.cropOf(rows, { box: b, wait, pickerOf: pick.pickerOf }), null, wait);
  assert.ok(box.cropOf(rows, { box: b, wait: 'question' }), 'only key waits');
  assert.equal(box.cropOf(rows, { box: null }), null);
  assert.equal(box.cropOf(null, { box: b }), null);
});

test('cropOf: refused (a) for the real ? panel and a 110-column panel of six rows under the box', () => {
  assert.equal(box.cropOf(rowsOf('question'), { box: { top: 15, bottom: 17, prompt: 16, textCol: 2, rightCol: 45, contentRows: [16] }, pickerOf: pick.pickerOf }), null);
  const R = '\u2500'.repeat(110);
  const wide = made([...Array(20).fill(''), R, `\u276f${NBSP}`, R, ...Array.from({ length: 6 }, (_, i) => `  shortcut ${i}          more of it          and more`)], 110);
  assert.equal(box.cropOf(wide, { box: box.inputBoxOf(wide), pickerOf: pick.pickerOf }), null);
});

test('cropOf: refused (b) and (c) for a two-choice picker indented under the box with the status line off; (c) for a lone choice row', () => {
  const rows = made([...Array(26).fill(''), '  output', RULE46, `\u276f${NBSP}`, RULE46, '  \u276f 1. Yes', '    2. No', '', '']);
  const b = box.inputBoxOf(rows);
  assert.equal(box.cropOf(rows, { box: b, pickerOf: pick.pickerOf }), null, 'by (b)');
  assert.equal(box.cropOf(rows, { box: b }), null, 'by (c) with no picker reader');
  const lone = made([...Array(27).fill(''), '  output', RULE46, `\u276f${NBSP}`, RULE46, '  \u276f 1. Yes', '', '']);
  assert.equal(box.cropOf(lone, { box: box.inputBoxOf(lone), pickerOf: pick.pickerOf }), null, 'by (c)');
});

test('cropOf: the older slash menu under the box (its \u276f row included) keeps the crop on; the menu and hints above are outside it', () => {
  const rows = made([...Array(20).fill(''), '  output', RULE46, `\u276f${NBSP}/m`, RULE46, '  \u276f /model      Set the AI model', '    /mcp        Manage MCP servers',
    '    /memory     Edit memory files', '    /mobile     Show QR code', '    /mode       Switch mode', '  Sonnet 5', '', '', '', '']);
  assert.deepEqual(box.cropOf(rows, { box: box.inputBoxOf(rows), pickerOf: pick.pickerOf }), { from: 21, count: 13, foot: 9 });
  const above = rowsOf('slashMo');
  assert.equal(box.cropOf(above, { box: box.inputBoxOf(above) }).from, 29, 'rows 25 to 28 (the menu) and the hint rows show');
});

// ---------- the picker reader (C2) ----------

test('rowOf gives a space for a U+00A0 cell; pickerOf and faceOf read raw U+00A0 the same as spaces', () => {
  const cells = [...`\u276f${NBSP}1. Yes`].map(ch => ({ getChars: () => ch, getWidth: () => 1 }));
  assert.equal(pick.rowOf({ length: cells.length, getCell: x => cells[x] }), '\u276f 1. Yes');
  const raw = [`${NBSP}\u276f${NBSP}1. Yes`, `${NBSP}${NBSP} 2. No`], plain = [' \u276f 1. Yes', '   2. No'];
  assert.deepEqual(pick.pickerOf(raw), pick.pickerOf(plain));
  assert.ok(pick.pickerOf(raw));
  assert.equal(pick.faceOf(raw), pick.faceOf(plain));
});

test('pickerOf: nothing on the idle, words and slash screens (the prompt row is one choice between two rules)', () => {
  for (const name of ['idle', 'words', 'slash', 'slashMo', 'bang', 'afterEsc', 'bypass41']) assert.equal(pick.pickerOf(texts(name)), null, name);
});

test('pickerOf: /model\'s real picker (two spaces after the number, wrapped descriptions, the \u25b8 row) and the real trust prompt read', () => {
  const p = pick.pickerOf(texts('picker'));
  // its "· esc to cancel" is row 33, seven rows under the block, past the three a footer may be under it (swipe right is its Esc)
  assert.deepEqual(p, { pointer: 1, choices: [{ first: 14, last: 15 }, { first: 16, last: 18 }, { first: 19, last: 21 }, { first: 22, last: 24 }, { first: 25, last: 26 }], footer: -1 });
  assert.deepEqual(pick.tapOf(p, 19), { down: 1 });
  const t = pick.pickerOf(texts('trust'));
  assert.deepEqual(t, { pointer: 0, choices: [{ first: 10, last: 10 }, { first: 11, last: 11 }], footer: 13 }, 'its lowercase "esc to cancel" is the footer');
  assert.deepEqual(pick.tapOf(t, 13), { esc: true });
});

test('pickerOf: a footer names Esc in either case, as 2.1.358 writes "esc to cancel", but never inside another word', () => {
  const block = [' \u276f 1. Yes', '   2. No', ''];
  assert.equal(pick.pickerOf([...block, ' Esc to cancel']).footer, 3);
  assert.equal(pick.pickerOf([...block, ' enter to confirm \u00b7 esc to cancel']).footer, 3);
  assert.equal(pick.pickerOf([...block, ' ESC closes it']).footer, 3);
  assert.equal(pick.pickerOf([...block, ' Escape the plan']).footer, -1);
  assert.equal(pick.pickerOf([...block, ' the rescue team']).footer, -1);
});

test('pickerOf: a numbered picker drawn above a prompt row that is still drawn reads; an unnumbered block or a past message there does not', () => {
  const foot = [RULE46, `\u276f${NBSP}`, RULE46, '  Sonnet 5', '  \u23f5\u23f5 auto mode on'];
  const numbered = [...Array(20).fill(''), ' Pick a model', '', '  \u276f 1. Opus', '    2. Sonnet', '', '  Esc to cancel', '', '', '', ...foot];
  assert.deepEqual(pickOf(numbered), { pointer: 0, choices: [{ first: 22, last: 22 }, { first: 23, last: 23 }], footer: 25 });
  const plain = [...Array(24).fill(''), '  \u276f Keep going', '    Stop here', '', '', '', ...foot];
  assert.equal(pickOf(plain), null, 'not numbered');
  const said = [...Array(24).fill(''), '\u276f fix the tax table', '  and the totals', '', '', '', ...foot];
  assert.equal(pickOf(said), null, 'what was said, wrapped two spaces in');
  const saidNumbered = [...Array(23).fill(''), '\u276f 1. fix the tax table', '  2. fix the room sizes', '', '', '', '', ...foot];
  assert.equal(pickOf(saidNumbered), null, 'a numbered past message: its mark at column 0, so never one of the further pointer rows');
  const realPast = [...Array(23).fill(''), '\u276f 1. fix the tax table', '  2. fix the room sizes', '', ...SCREENS.afterEsc.lines.slice(26)];
  assert.equal(pickOf(realPast), null, 'nor over the real prompt row after Esc');
  const tooFar = [' \u276f 1. Opus', '   2. Sonnet', '', '\u276f a', '', '\u276f b', '', '\u276f c', '', ...foot];
  assert.equal(pickOf(tooFar), null, 'at most two more pointer rows up are tried');
  assert.equal(pick.pickerOf(numbered, { lowest: true }), null, 'lowest: only the lowest pointer row, as a tap reads it');
  assert.equal(pick.faceOf(numbered, { lowest: true }), '');
  assert.ok(pick.pickerOf(texts('picker'), { lowest: true }), 'a real picker\'s pointer is its lowest');
});
