'use strict';
// Claude Code's input line read from the phone terminal's screen (web/phone-term-box.js, PZ decisions 2, 6 and 7, C1):
// inputBoxOf finds the line's box (the old rounded one or the 2.x rules) near the screen's foot, its mark (>, the
// pointer or ! in bash mode), where its words start and end and Claude Code's own words (dim cells are its placeholder);
// slashMenuOf finds the slash menu's rows under it (the older shape); modeOf and liveText decide what Covort's typing
// does with it. All pure: made-up screens of strings, nothing drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const box = require('../web/phone-term-box.js');

const COLS = 40;
const pad = s => (s + ' '.repeat(COLS)).slice(0, COLS);
// A screen of rows from strings; dimCols: per row index, the columns drawn dim.
const screen = (lines, dimCols = {}) => lines.map((t, i) => {
  const text = pad(t), dim = [...text].map((_, x) => Boolean(dimCols[i] && dimCols[i].includes(x)));
  return { text, dim };
});
const RULE = '\u2500'.repeat(COLS);
const rounded = inner => [`\u256d${'\u2500'.repeat(COLS - 2)}\u256e`, `\u2502${(inner + ' '.repeat(COLS)).slice(0, COLS - 2)}\u2502`, `\u2570${'\u2500'.repeat(COLS - 2)}\u256f`];
const filler = n => Array.from({ length: n }, (_, i) => (i % 3 === 0 ? `  line ${i} of the output` : ''));
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

test('inputBoxOf: the old rounded box two rows above the foot, its mark, where its words start and end, and no words of its own', () => {
  const rows = screen([...filler(8), ...rounded(' > '), '  ? for shortcuts']);
  const b = box.inputBoxOf(rows);
  assert.deepEqual(b, { top: 8, bottom: 10, prompt: 9, mark: '>', textCol: 4, rightCol: COLS - 2, contentRows: [9], words: '', lines: [''], shape: 'round' });
});

test('inputBoxOf: the 2.x rules above and below a pointer row, with a footer under them', () => {
  const rows = screen([...filler(10), RULE, '\u276f ', RULE, '  ? for shortcuts']);
  assert.deepEqual(box.inputBoxOf(rows), { top: 10, bottom: 12, prompt: 11, mark: '\u276f', textCol: 2, rightCol: COLS - 1, contentRows: [11], words: '', lines: [''], shape: 'rules' });
  const quote = screen([...filler(10), RULE, '> ', RULE, '  ? for shortcuts']);
  assert.equal(box.inputBoxOf(quote).mark, '>', 'a > row between rules');
});

test('inputBoxOf: bash mode\'s ! is the mark, and its words are Claude Code\'s own', () => {
  const rows = screen([...filler(10), RULE, '! ls -la', RULE, '  ! for bash mode']);
  const b = box.inputBoxOf(rows);
  assert.deepEqual([b.mark, b.textCol, b.words], ['!', 2, 'ls -la']);
});

test('inputBoxOf: an empty line with Claude Code\'s inverse caret cell holds no words; a dim placeholder holds none either', () => {
  const caret = screen([...filler(10), RULE, '\u276f  ', RULE, '']);
  assert.equal(box.inputBoxOf(caret).words, '', 'the caret cell is a space');
  const hint = 'Try "write a test for rooms.js"';
  const placeholder = screen([...filler(10), RULE, `\u276f ${hint}`, RULE, ''], { 11: range(2, 2 + hint.length - 1) });
  assert.equal(box.inputBoxOf(placeholder).words, '', 'dim cells are its placeholder and suggestions');
  const mixed = screen([...filler(10), RULE, '\u276f fix the tax suggestion', RULE, ''], { 11: range(14, 23) });
  assert.equal(box.inputBoxOf(mixed).words, 'fix the tax', 'its real words, without the dim suggestion after them');
});

test('inputBoxOf: Claude Code\'s inverse caret over the first letter of its dim placeholder is no word; an inverse letter among words is one', () => {
  const hint = 'Try "write a test for rooms.js"';
  const rows = screen([...filler(10), RULE, `\u276f ${hint}`, RULE, ''], { 11: range(3, 2 + hint.length - 1) });
  rows[11] = { ...rows[11], inverse: rows[11].dim.map((_, x) => x === 2) };
  assert.equal(box.inputBoxOf(rows).words, '', 'the T under the caret is the placeholder\'s');
  const typed = screen([...filler(10), RULE, '\u276f git status', RULE, '']);
  typed[11] = { ...typed[11], inverse: typed[11].dim.map((_, x) => x === 6) };
  assert.equal(box.inputBoxOf(typed).words, 'git status', 'the caret moved back onto a letter of real words');
});

test('inputBoxOf: real words, and words on two rows (the second row two spaces in) are one line of words', () => {
  const one = screen([...filler(8), ...rounded(' > git status'), '  ? for shortcuts']);
  assert.equal(box.inputBoxOf(one).words, 'git status');
  const two = screen([...filler(8), RULE, '\u276f Wire the quantities to the room size', '  and then the tax', RULE, '']);
  const b = box.inputBoxOf(two);
  assert.deepEqual([b.top, b.bottom, b.prompt, b.contentRows, b.words], [8, 11, 9, [9, 10], 'Wire the quantities to the room size and then the tax']);
});

test('inputBoxOf: a slash menu and the footer under the line are left alone', () => {
  const rows = screen([...filler(6), RULE, '\u276f /mo', RULE, '  /model      Set the AI model', '  /mcp        Manage MCP servers', '  /memory     Edit memory files']);
  const b = box.inputBoxOf(rows);
  assert.deepEqual([b.top, b.bottom, b.words], [6, 8, '/mo']);
});

test('inputBoxOf: a picker on screen with no line is no box; the welcome box (no mark) is none either', () => {
  const picker = screen([...filler(4), ' Select model', '', '   1. Default (recommended)', ' \u276f 2. Opus', '   3. Sonnet', '', ' Enter to confirm \u00b7 Esc to exit']);
  assert.equal(box.inputBoxOf(picker), null);
  const boxed = screen([...filler(4), ...rounded(' Select model'), ...rounded(' \u273b Welcome to Claude Code')]);
  assert.equal(box.inputBoxOf(boxed), null);
});

test('inputBoxOf: a quoted "> " line in the output above the real box is not the line', () => {
  const rows = screen(['> Is Brady on the room scan?', '', '\u25cf Brady is on step 2 of 6.', ...filler(5), RULE, '\u276f ', RULE, '  ? for shortcuts']);
  const b = box.inputBoxOf(rows);
  assert.deepEqual([b.prompt, b.mark], [9, '\u276f']);
});

test('inputBoxOf: a box within 12 rows of the last row with words reads, however high on the screen (TC decision 3); rows of \u2500 too short to be a rule are not rules', () => {
  const high = screen([RULE, '\u276f ', RULE, ...filler(12)]);
  assert.deepEqual([box.inputBoxOf(high).top, box.inputBoxOf(high).bottom], [0, 2], 'its bottom edge is 10 rows above the last row with words (flipped on purpose)');
  assert.equal(box.inputBoxOf(screen([RULE, '\u276f ', RULE, ...filler(13), 'last words'])), null, 'its bottom edge 14 rows above the last row with words');
  const short = '\u2500'.repeat(9);
  assert.equal(box.inputBoxOf(screen([...filler(6), short, '\u276f ', short, ''])), null, 'nine cells is no rule');
  const narrow = '\u2500'.repeat(20);
  assert.equal(box.inputBoxOf(screen([...filler(6), narrow, '\u276f ', narrow, ''])), null, 'half the columns is no rule');
  assert.equal(box.inputBoxOf(screen([...filler(6), `${RULE.slice(0, 30)} x`, '\u276f ', RULE, ''])), null, 'a rule shares its row with nothing');
  assert.equal(box.inputBoxOf(screen([...filler(6), RULE, 'word ', RULE, ''])), null, 'no mark, no line');
  assert.equal(box.inputBoxOf(screen([...filler(6), RULE, '>x', RULE, ''])), null, 'a mark with no space after it is no mark');
  assert.equal(box.inputBoxOf(screen([...filler(6), RULE, RULE, ''])), null, 'no row between the edges');
  assert.equal(box.inputBoxOf(screen([...filler(6), '\u276f ', RULE, ''])), null, 'no top edge');
  assert.equal(box.inputBoxOf([]), null);
  assert.equal(box.inputBoxOf(null), null);
  assert.equal(box.inputBoxOf([{ text: 7 }, null, 'x']), null);
});

test('inputBoxOf: a box whose top edge is more than 10 rows above its bottom is none', () => {
  const rows = screen([RULE, ...Array(10).fill('  more of it'), RULE, '']);
  rows[1] = screen(['\u276f '])[0];
  assert.equal(box.inputBoxOf(rows), null);
});

test('slashMenuOf below the box (the older shape): items whose first word is / and a letter, a name a tap may not type kept as an item with no name, up to 10 rows', () => {
  const long = `/${'a'.repeat(40)}`;
  const rows = screen([...filler(4), RULE, '\u276f /', RULE, '  /model       Set the AI model', '  /mcp__srv:do  A tool', '  /9lives      no', '  /bad$name    no', `  ${long} too long`,
    '  plain words', '\u276f /compact     Clear the history']);
  rows[11] = { text: `  ${long} too long`, dim: [] };   // past the made-up screen's width, as a wider one draws it
  const b = box.inputBoxOf(rows);
  const m = box.slashMenuOf(rows, b);
  assert.equal(m.where, 'below');
  assert.deepEqual(m.items.map(i => [i.name, i.first, i.last, i.selected]), [['/model', 7, 7, false], ['/mcp__srv:do', 8, 8, false], ['', 10, 10, false], ['', 11, 11, false],
    ['/compact', 13, 13, true]], 'a name past the allowed characters or 40 characters is an item with no name; a digit after / is not an item');
  assert.equal(m.items[0].say, 'Set the AI model');
  assert.equal(box.slashMenuOf(rows, null), null);
  const many = screen([RULE, '\u276f /', RULE, ...Array.from({ length: 12 }, (_, i) => `  /cmd${i}  words`)]);
  const near = { top: 0, bottom: 2, prompt: 1, mark: '\u276f', textCol: 2, rightCol: 39, contentRows: [1], words: '/' };
  assert.equal(box.slashMenuOf(many, near).items.length, 10, 'up to 10 rows under the line');
});

test('modeOf: live only for / or ! with no words of Claude Code\'s own; a key wait is a wait', () => {
  assert.equal(box.modeOf({ text: '/mo', wait: '', ownWords: false }), 'live');
  assert.equal(box.modeOf({ text: '!ls', wait: '', ownWords: false }), 'live');
  assert.equal(box.modeOf({ text: '/mo', wait: '', ownWords: true }), 'draft', 'with words of its own a leading / is drafted');
  assert.equal(box.modeOf({ text: 'fix /tmp', wait: '', ownWords: false }), 'draft');
  assert.equal(box.modeOf({ text: '/mo', wait: 'picker', ownWords: false }), 'wait');
  assert.equal(box.modeOf({ text: '', wait: 'auth' }), 'wait');
  assert.equal(box.modeOf({ text: '', wait: 'question' }), 'draft', 'only key waits');
  assert.equal(box.modeOf(null), 'draft');
});

test('liveText: one line, the command name lowercased, curly quotes and the dash iOS makes put back', () => {
  assert.equal(box.liveText('/Model x'), '/model x');
  assert.equal(box.liveText('/Compact'), '/compact');
  assert.equal(box.liveText('!echo \u201chi\u201d \u2018there\u2019 a\u2014b'), '!echo "hi" \'there\' a--b');
  assert.equal(box.liveText('/model\nopus'), '/model opus');
  assert.equal(box.liveText('!ls\r\n-la'), '!ls -la');
  assert.equal(box.liveText('!LS'), '!LS', 'only a slash command\'s name is lowercased');
  assert.equal(box.liveText(null), '');
});

// ---------- a fix from the PZ final review: a path is not a slash command ----------

test('modeOf and liveText: only a command name after the / makes a slash command; a path or a file name stays a draft with its case', () => {
  for (const text of ['/Work/A/b.txt', '/Projects/Rooms/Notes.md', '/notes.md', '/tmp/x', '//', '/a.b c', '/Volumes/Work/My Notes.md']) {
    assert.equal(box.modeOf({ text, wait: '', ownWords: false }), 'draft', text);
  }
  for (const text of ['/', '/Model x', '/mo', '/model\nopus', '/compact ', '/mcp:tool-x args/with.dots', '/ hi', '!ls /tmp/x.txt']) {
    assert.equal(box.modeOf({ text, wait: '', ownWords: false }), 'live', text);
  }
  assert.equal(box.liveText('/Work/A/b.txt'), '/Work/A/b.txt', 'never lowercased');
  assert.equal(box.liveText('/Notes.md'), '/Notes.md');
  assert.equal(box.liveText('/Model x'), '/model x');
  assert.equal(box.liveText('/Model x/Y.md'), '/model x/Y.md', 'only the command name');
});
