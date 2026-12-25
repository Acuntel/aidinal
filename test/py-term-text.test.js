'use strict';
// Highlight and copy like normal (PY decision 5, web/phone-term-text.js): a selectable layer of the terminal's own words
// over xterm's rows, one div per buffer line, history and screen, each character on its cell (a wide character takes two,
// its empty half skipped, each run of the same advance spaced to the cell), the terminal's vertical scroller with xterm
// following it a row at a time, only changed lines drawn again, a line off the top at the scrollback's cap for each one
// xterm scrolls, the alternate screen rebuilt, frozen as a snapshot while a selection is open with grid claims held
// (and for a touch held still), Copy all with wrapped lines joined and trailing blanks dropped, and links that are
// web addresses only, all of it made without markup. Run under Node on made-up stand-ins
// (test/fixtures/phone/py-term-fakes.js); nothing is drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../web/phone-term-text.js');
const { fakeDoc, fakeWin, fakeTerm, fakeScreen, lineOf, MARKUP } = require('./fixtures/phone/py-term-fakes');

const CELL = 7, ROW = 15;

// A layer on a made-up terminal, drawn once.
function layer({ cols = 40, rows = 10, scrollback = 2000, lines = [], ...more } = {}) {
  const doc = fakeDoc(), w = fakeWin(), term = fakeTerm({ cols, rows, scrollback });
  lines.forEach(l => term.print(l));
  const { screen, shown } = fakeScreen(doc, term, { cell: CELL, row: ROW });
  const seen = { selecting: [], opened: [] };
  const t = text.createTermText({ term, screen, doc, win: w.win, font: 'monospace', openLink: url => seen.opened.push(url), onSelecting: on => seen.selecting.push(on), ...more });
  w.frame();
  const rowsOf = () => t.el.querySelector('.tt-lines').children;
  return { doc, w, term, screen, shown, t, seen, rowsOf, texts: () => rowsOf().map(d => d.textContent) };
}

test('cellsOf: one run a stretch of the same advance and width, spaced to the cell; a wide character takes two cells, its empty half skipped', () => {
  const measure = { cell: 7, advance: ch => (ch === '\u65e5' ? 13 : ch === '\u2500' ? 8 : 7) };
  assert.deepEqual(text.cellsOf(lineOf('ab\u2500\u2500c\u65e5d', 12), measure), [
    { text: 'ab', width: 1, spacing: 0 },
    { text: '\u2500\u2500', width: 1, spacing: -1 },
    { text: 'c', width: 1, spacing: 0 },
    { text: '\u65e5', width: 2, spacing: 1 },
    { text: 'd', width: 1, spacing: 0 },
  ], 'the box-drawing run is pulled in by a pixel a character, the wide one spread to two cells');
  assert.deepEqual(text.cellsOf(lineOf('', 12), measure), [], 'an empty line has no runs');
  assert.deepEqual(text.cellsOf(lineOf('a  b', 12), measure), [{ text: 'a  b', width: 1, spacing: 0 }], 'spaces inside a line stay; empty cells at its end go');
  assert.deepEqual(text.cellsOf(null, measure), []);
  assert.deepEqual(text.cellsOf(lineOf('a', 4), {}), []);
});

test('the layer: one div per buffer line, history and screen, inside the screen beside xterm, exactly the grid\'s rows tall and its columns wide', () => {
  const l = layer({ lines: Array.from({ length: 14 }, (_, i) => `line ${i}`) });
  assert.equal(l.t.el.parentNode, l.screen, 'in the element holding xterm');
  assert.equal(l.t.el.className, 'term-text');
  assert.notEqual(l.t.el.parentNode.className, 'xterm', 'outside .xterm, so it does not take xterm\'s user-select: none');
  assert.equal(l.rowsOf().length, l.term.buffer.active.length, 'every line of the buffer');
  assert.deepEqual(l.texts().slice(0, 3), ['line 0', 'line 1', 'line 2']);
  assert.deepEqual([l.t.el.style.height, l.t.el.style.width, l.t.el.style.fontSize, l.t.el.style.fontFamily, l.t.el.style['--term-row']], ['150px', '280px', '12px', 'Consolas, monospace', '15px']);
  assert.equal(l.t.el.scrollTop, (l.term.buffer.active.length - 10) * ROW, 'it follows the newest line');
});

test('only lines that changed are drawn again, at most once a frame', () => {
  const l = layer({ lines: ['one', 'two', 'three'] });
  const before = l.rowsOf().slice();
  l.term.onRender.fire({ start: 0, end: 9 });
  l.w.frame();
  assert.ok(l.rowsOf().every((d, i) => d === before[i]), 'a redraw of the same words keeps every div');
  l.term.set(1, 'TWO');
  l.term.onRender.fire({ start: 1, end: 1 });
  l.term.onRender.fire({ start: 1, end: 2 });
  assert.equal(l.w.pending(), 1, 'one frame for both');
  l.w.frame();
  assert.equal(l.rowsOf()[1].textContent, 'TWO');
  assert.ok(l.rowsOf().every((d, i) => i === 1 || d === before[i]), 'the other lines are the same divs');
});

test('new output is added at the end and the layer follows it; the screen\'s rows are looked at after every write', () => {
  const l = layer({ lines: ['a'] });
  for (let i = 0; i < 12; i += 1) l.term.print(`out ${i}`);
  l.w.frame();
  assert.equal(l.rowsOf().length, l.term.buffer.active.length);
  assert.equal(l.texts()[l.term.buffer.active.baseY + 8], 'out 11');
  assert.equal(l.t.el.scrollTop, l.term.buffer.active.baseY * ROW, 'still on the newest line');
  assert.equal(l.term.buffer.active.viewportY, l.term.buffer.active.baseY);
});

test('at the scrollback\'s cap a line goes from the top for each one xterm scrolls: 2,100 lines in, its first and last lines are the buffer\'s', () => {
  const l = layer({ rows: 10, scrollback: 2000 });
  for (let i = 0; i < 2100; i += 1) {
    l.term.print(`row ${i}`);
    if (i % 37 === 0) l.w.frame();
  }
  l.w.frame();
  const b = l.term.buffer.active;
  assert.equal(b.length, 2010, 'the buffer is at its cap');
  assert.equal(l.rowsOf().length, b.length);
  assert.equal(l.texts()[0], b.getLine(0).translateToString(true));
  assert.equal(l.texts()[b.length - 2], b.getLine(b.length - 2).translateToString(true));
  assert.equal(l.texts()[0], 'row 91');
});

test('scrolled by finger, xterm follows a row at a time and its screen is shifted by the leftover fraction; new output leaves it where it is', () => {
  const l = layer({ lines: Array.from({ length: 40 }, (_, i) => `line ${i}`) });
  l.t.el.scrollTop = 5 * ROW + 4;
  l.t.el.fire('scroll');
  assert.equal(l.term.buffer.active.viewportY, 5);
  assert.equal(l.shown.style.transform, 'translateY(-4px)', 'the glyphs stay under the words between rows');
  l.t.el.scrollTop = 6 * ROW;
  l.t.el.fire('scroll');
  assert.equal(l.shown.style.transform, '', 'on a whole row: no shift');
  l.term.print('more');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, 6 * ROW, 'scrolled up, new output does not take it down');
  assert.equal(l.term.buffer.active.viewportY, 6);
  l.t.scrollToBottom();
  assert.equal(l.t.el.scrollTop, l.term.buffer.active.baseY * ROW);
  assert.equal(l.term.buffer.active.viewportY, l.term.buffer.active.baseY);
});

test('scrolled up at the cap, the words in view stay put as lines go from the top', () => {
  const l = layer({ rows: 10, scrollback: 30 });
  for (let i = 0; i < 40; i += 1) l.term.print(`row ${i}`);
  l.w.frame();
  l.t.el.scrollTop = 10 * ROW;
  l.t.el.fire('scroll');
  const shown = l.texts()[10];
  for (let i = 0; i < 3; i += 1) l.term.print(`late ${i}`);
  l.w.frame();
  assert.equal(l.t.el.scrollTop, 7 * ROW, 'three lines went from the top, so it moved up by three rows');
  assert.equal(l.texts()[7], shown, 'the same words are at the top of the view');
  assert.equal(l.term.buffer.active.viewportY, 7);
});

test('the alternate screen is drawn from its own buffer, with no history, and the history comes back after it', () => {
  const l = layer({ lines: Array.from({ length: 20 }, (_, i) => `line ${i}`) });
  const normal = l.rowsOf().length;
  l.term.useAlternate(true);
  l.term.set(0, 'vim');
  l.w.frame();
  assert.equal(l.rowsOf().length, 10);
  assert.equal(l.texts()[0], 'vim');
  l.term.useAlternate(false);
  l.w.frame();
  assert.equal(l.rowsOf().length, normal);
});

test('a selection in the layer freezes it as a snapshot and holds grid claims; when it ends the layer catches up', () => {
  const l = layer({ lines: ['alpha', 'beta'] });
  const first = l.rowsOf()[0];
  l.w.selection.addRange({ node: first });
  l.doc.fire('selectionchange');
  assert.equal(l.t.el.classList.contains('is-frozen'), true);
  assert.deepEqual(l.seen.selecting, [true]);
  assert.equal(l.t.selecting(), true);
  assert.equal(l.t.holds(), true, 'the view claims no new grid');
  l.term.set(0, 'changed underneath');
  l.term.onRender.fire({ start: 0, end: 0 });
  l.w.frame();
  assert.equal(l.rowsOf()[0].textContent, 'alpha', 'what is highlighted never moves while Claude Code keeps drawing');
  l.w.selection.removeAllRanges();
  l.doc.fire('selectionchange');
  l.w.frame();
  assert.deepEqual(l.seen.selecting, [true, false]);
  assert.equal(l.t.el.classList.contains('is-frozen'), false);
  assert.equal(l.rowsOf()[0].textContent, 'changed underneath', 'caught up');
  assert.equal(l.t.holds(), false);
  const outside = { nodeType: 1 };
  l.w.selection.addRange({ node: outside });
  l.doc.fire('selectionchange');
  assert.equal(l.t.selecting(), false, 'a selection elsewhere on the page is not the terminal\'s');
});

test('a touch held still holds grid claims for 800 ms; one that moves is a scroll and lets go at once', () => {
  const l = layer({ lines: ['alpha'] });
  l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 200 }] });
  assert.equal(l.t.holds(), true);
  l.w.pass(799);
  assert.equal(l.t.holds(), true);
  l.w.pass(1);
  assert.equal(l.t.holds(), false);
  assert.deepEqual(l.seen.selecting, [false], 'let go: a waiting claim may be asked');
  l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 200 }] });
  l.t.el.fire('touchmove', { touches: [{ clientX: 104, clientY: 206 }] });
  assert.equal(l.t.holds(), true, 'a tremble is still a press');
  l.t.el.fire('touchmove', { touches: [{ clientX: 100, clientY: 240 }] });
  assert.equal(l.t.holds(), false, 'a scroll lets go');
  l.t.el.fire('touchstart', { touches: [] });
  assert.equal(l.t.holds(), false);
});

test('allText: every line of the terminal, wrapped lines joined with no break and blank lines at the end left out', () => {
  const lines = [lineOf('first line', 10), lineOf('this is lo', 10), lineOf('ng words', 10, { wrapped: true }), lineOf('', 10), lineOf('last', 10), lineOf('', 10), lineOf('   ', 10)];
  const buffer = { length: lines.length, getLine: i => lines[i] };
  assert.equal(text.allText(buffer), 'first line\nthis is long words\n\nlast');
  assert.equal(text.allText(null), '');
});

test('Copy all copies the whole terminal inside the tap and ends the selection; refused, it selects the whole layer instead', async () => {
  const l = layer({ lines: ['alpha', 'beta'] });
  const copied = [];
  l.w.win.navigator.clipboard = { writeText: t => { copied.push(t); return Promise.resolve(); } };
  l.w.selection.addRange({ node: l.rowsOf()[0] });
  l.doc.fire('selectionchange');
  const done = l.t.copyAll();
  assert.equal(copied.length, 1, 'written inside the tap, before anything waits');
  assert.equal(copied[0], 'alpha\nbeta');
  assert.equal(await done, 'copied');
  assert.equal(l.w.selection.rangeCount, 0, 'the selection ends');
  assert.equal(l.t.selecting(), false);
  l.w.win.navigator.clipboard = { writeText: () => Promise.reject(new Error('NotAllowedError')) };
  assert.equal(await l.t.copyAll(), 'select');
  assert.equal(l.w.selection.ranges[0].node, l.t.el.querySelector('.tt-lines'), 'the whole layer is selected, for iOS\'s own Copy');
  delete l.w.win.navigator.clipboard;
  l.w.selection.removeAllRanges();
  assert.equal(await l.t.copyAll(), 'select', 'no clipboard at all');
  l.w.win.navigator.clipboard = { writeText: () => { throw new Error('blocked'); } };
  assert.equal(await l.t.copyAll(), 'select');
});

test('only http and https addresses become links, opened through the page; markup, javascript: and data: addresses stay text', () => {
  const evil = '<img src=x onerror=alert(1)> javascript:alert(1) data:text/html,<b>x</b> https://claude.ai/artifact/0f3b.';
  const l = layer({ cols: 120, lines: [evil, 'see http://localhost:3000/x and done'] });
  const row = l.rowsOf()[0];
  assert.equal(row.textContent, evil, 'every character stays a character');
  const links = l.t.el.querySelectorAll('a');
  assert.deepEqual(links.map(a => [a.href, a.rel, a.textContent]), [['https://claude.ai/artifact/0f3b', 'noopener noreferrer', 'https://claude.ai/artifact/0f3b'],
    ['http://localhost:3000/x', 'noopener noreferrer', 'http://localhost:3000/x']], 'the full stop after an address is not part of it');
  assert.equal(row.querySelectorAll('img, b').length, 0, 'no element came from the output');
  const tap = links[0].childNodes[0].nodeType === 3 ? links[0] : links[0].children[0];
  const e = l.t.el.fire('click', { target: tap });
  assert.equal(e.prevented, true, 'the layer never navigates');
  assert.deepEqual(l.seen.opened, ['https://claude.ai/artifact/0f3b']);
  l.t.el.fire('click', { target: row });
  assert.equal(l.seen.opened.length, 1, 'a tap off a link opens nothing');
  assert.deepEqual(text.linksOf('ftp://x.example/ https://a.example/b), (https://c.example/)'), [{ start: 17, url: 'https://a.example/b', end: 36 }, { start: 40, url: 'https://c.example/', end: 58 }]);
  assert.deepEqual(text.linksOf('https://'), []);
  assert.throws(() => { l.t.el.innerHTML = '<b>'; }, new RegExp(MARKUP));
});

test('a run with letter spacing becomes a span, and a link across runs keeps one anchor', () => {
  const l = layer({ cols: 60, lines: ['\u2500\u2500 https://a.example/\u2500x'] });
  const row = l.rowsOf()[0];
  const spans = row.querySelectorAll('span');
  assert.equal(spans[0].textContent, '\u2500\u2500');
  assert.equal(spans[0].style.letterSpacing, '-1px');
  assert.equal(row.querySelectorAll('a').length, 1);
});

test('lineAt: the buffer line under a point on the layer', () => {
  const l = layer({ lines: Array.from({ length: 30 }, (_, i) => `line ${i}`) });
  l.t.el.rect = { top: 100, left: 0, width: 280, height: 150 };
  const top = l.t.el.scrollTop / ROW;
  assert.equal(l.t.lineAt(100), top);
  assert.equal(l.t.lineAt(100 + ROW * 2 + 3), top + 2);
  assert.equal(l.t.lineAt(-5000), -1);
  assert.equal(l.t.lineAt('x'), -1);
});

test('a resize, a new font size or a reset rebuilds it; stopped, it lets go of xterm and leaves the page', () => {
  const l = layer({ lines: ['alpha'] });
  const first = l.rowsOf()[0];
  l.term.options.fontSize = 10;
  l.t.update();
  l.w.frame();
  assert.notEqual(l.rowsOf()[0], first, 'a new font size: built again');
  assert.equal(l.t.el.style.fontSize, '10px');
  const again = l.rowsOf()[0];
  l.t.reset();
  l.w.frame();
  assert.notEqual(l.rowsOf()[0], again);
  l.term.onResize.fire({ cols: 40, rows: 10 });
  l.w.frame();
  l.t.el.scrollTop = 0;
  l.t.el.fire('scroll');
  l.t.stop();
  l.t.stop();
  assert.equal(l.t.el.parentNode, null);
  assert.equal(l.term.onRender.count() + l.term.onScroll.count() + l.term.onWriteParsed.count(), 0);
  assert.equal(l.term.handlers(), 0, 'its parser hooks are gone');
  assert.equal(l.shown.style.transform, '');
  assert.throws(() => text.createTermText({}), /needs the terminal/);
});

test('a layer that drifted from the buffer is rebuilt by the safety net, at most once a second', () => {
  const l = layer({ lines: ['alpha', 'beta'] });
  const b = l.term.buffer.active;
  b.lines = [lineOf('sneaked in', 40), ...b.lines];
  l.term.onRender.fire({ start: 0, end: 0 });
  l.w.frame();
  assert.equal(l.texts()[0], 'sneaked in', 'the length differed: rebuilt');
  b.lines = [lineOf('again', 40), ...b.lines.slice(1)];
  l.term.onScroll.fire(0);
  l.w.frame();
  assert.equal(l.texts()[0], 'sneaked in', 'within a second of the last rebuild it waits');
  l.w.pass(1000);
  l.w.frame();
  assert.equal(l.texts()[0], 'again', 'then it is rebuilt');
});

// ---------- links across wrapped rows, OSC 8 links, and a finger held on the layer ----------

const anchors = row => row.querySelectorAll('a').map(a => [a.href, a.textContent]);
// An address with a name (and a password) before its host, built here, so the file holds nothing that reads as an email.
const AT = String.fromCharCode(64);
const NAMED = `https://github.com${AT}site.example/x`, NAMED_PW = `https://pat:word${AT}site.example/`;

test('rowLinks: an address that runs onto the next rows is a link on each, every piece opening the whole address, a cut inside its host included', () => {
  assert.deepEqual(text.rowLinks(['see https://exam', 'ple.com/a then  ']), [
    [{ start: 4, end: 16, url: 'https://example.com/a' }], [{ start: 0, end: 9, url: 'https://example.com/a' }]], 'split across 2 rows');
  assert.deepEqual(text.rowLinks(['ab see https://ex.co', 'm/pay now           ']), [
    [{ start: 7, end: 20, url: 'https://ex.com/pay' }], [{ start: 0, end: 5, url: 'https://ex.com/pay' }]], 'cut inside the host: .co on one row, m on the next, opens .com');
  assert.deepEqual(text.rowLinks(['x https://ab', 'c.example.co', 'm/q/r. done ']), [
    [{ start: 2, end: 12, url: 'https://abc.example.com/q/r' }], [{ start: 0, end: 12, url: 'https://abc.example.com/q/r' }],
    [{ start: 0, end: 5, url: 'https://abc.example.com/q/r' }]], 'split across 3 rows, the full stop after it left out');
  assert.deepEqual(text.rowLinks([]), []);
  assert.deepEqual(text.rowLinks(null), []);
});

test('rowLinks: an address reaching the last column, with text on the row after it that is not a wrapped row, may go on there, so it stays text', () => {
  const full = 'see https://a.example/lon';
  assert.deepEqual(text.rowLinks([full], 'g/path'), [[]], 'the next row goes on with text: a cut address could open another site');
  assert.deepEqual(text.rowLinks([full], '    g/path'), [[]], 'an indented row after it may go on too');
  assert.deepEqual(text.rowLinks(['see https://a.example/a.'], 'b/c'), [[]], 'a full stop at the last column may be inside it');
  assert.deepEqual(text.rowLinks([full], ''), [[{ start: 4, end: 25, url: 'https://a.example/lon' }]], 'a blank row after it: it ends there');
  assert.deepEqual(text.rowLinks([full], '   '), [[{ start: 4, end: 25, url: 'https://a.example/lon' }]]);
  assert.deepEqual(text.rowLinks(['see https://a.example/x  '], 'next line'), [[{ start: 4, end: 23, url: 'https://a.example/x' }]], 'one that ends before the last column is whole');
});

test('an address with a name or password before its host is never a link, as openLink would refuse it', () => {
  assert.deepEqual(text.linksOf(`${NAMED} and ${NAMED_PW}`), []);
  assert.deepEqual(text.rowLinks([NAMED]), [[]]);
  const l = layer({ cols: 60, lines: [`open ${NAMED} now`] });
  assert.equal(l.t.el.querySelectorAll('a').length, 0, 'no anchor, so no long-press menu or middle click can follow it');
});

test('a wrapped address in the buffer: each row\'s piece is an anchor with the whole address, opened in a page of its own', () => {
  const l = layer({ cols: 20, lines: ['ab see https://ex.co'] });
  l.term.print('m/pay now', { wrapped: true });
  l.w.frame();
  assert.deepEqual(anchors(l.rowsOf()[0]), [['https://ex.com/pay', 'https://ex.co']], 'the row cut inside the host opens the whole host');
  assert.deepEqual(anchors(l.rowsOf()[1]), [['https://ex.com/pay', 'm/pay']], 'the wrapped row is a link too');
  assert.ok(l.t.el.querySelectorAll('a').every(a => a.target === '_blank' && a.rel === 'noopener noreferrer'), 'a long-press Open never takes the phone page away');
  l.t.el.fire('click', { target: l.rowsOf()[1].querySelector('a') });
  assert.deepEqual(l.seen.opened, ['https://ex.com/pay']);
  const three = layer({ cols: 12, lines: ['x https://ab'] });
  three.term.print('c.example.co', { wrapped: true });
  three.term.print('m/q/r. done', { wrapped: true });
  three.w.frame();
  assert.deepEqual([0, 1, 2].map(i => anchors(three.rowsOf()[i])), [[['https://abc.example.com/q/r', 'https://ab']], [['https://abc.example.com/q/r', 'c.example.co']],
    [['https://abc.example.com/q/r', 'm/q/r']]], 'three rows, each opening the whole address');
});

test('a change to one row of a wrapped address draws its whole group again; a row after a full one, when it changes, draws that one again', () => {
  const l = layer({ cols: 12, lines: ['x https://ab'] });
  l.term.print('c.example.co', { wrapped: true });
  l.term.print('m/q/r. done', { wrapped: true });
  l.w.frame();
  l.term.set(2, 'm/zz done', { wrapped: true });
  l.term.onRender.fire({ start: 2, end: 2 });
  l.w.frame();
  assert.deepEqual(anchors(l.rowsOf()[0]), [['https://abc.example.com/zz', 'https://ab']], 'the first row follows its last');
  assert.deepEqual(anchors(l.rowsOf()[1]), [['https://abc.example.com/zz', 'c.example.co']]);
  const g = layer({ cols: 20, lines: ['go to https://ab.com', '/very/long/path'] });
  assert.equal(g.rowsOf()[0].querySelectorAll('a').length, 0, 'it reaches the last column and the next row goes on: text');
  g.term.set(1, '');
  g.term.onRender.fire({ start: 1, end: 1 });
  g.w.frame();
  assert.deepEqual(anchors(g.rowsOf()[0]), [['https://ab.com', 'https://ab.com']], 'the row after it went blank: the row above is drawn again, a link');
});

test('a link Claude Code marks with OSC 8 is a link on its own words, whatever they say; web addresses only, and words drawn over are not one any more', () => {
  const l = layer({ cols: 40 });
  l.term.printLinked(['See ', { text: 'the docs', url: 'https://example.com/docs/x', params: 'id=7' }, ' and ', { text: 'this file', url: 'file:///etc/passwd' }, '.']);
  l.term.printLinked([{ text: 'pwned', url: NAMED }, ' ', { text: 'click', url: 'javascript:alert(1)' }]);
  l.term.printLinked([{ text: 'https://example.com/long/path', url: 'https://example.com/long/path' }]);
  l.w.frame();
  assert.deepEqual(anchors(l.rowsOf()[0]), [['https://example.com/docs/x', 'the docs']], 'its words open its address; a file: link stays text');
  assert.equal(l.rowsOf()[1].querySelectorAll('a').length, 0, 'a name before the host, or javascript:, is never a link');
  assert.deepEqual(anchors(l.rowsOf()[2]), [['https://example.com/long/path', 'https://example.com/long/path']], 'one anchor where its words are an address too');
  assert.ok(l.t.el.querySelectorAll('a').every(a => a.target === '_blank'));
  l.t.el.fire('click', { target: l.rowsOf()[0].querySelector('a') });
  assert.deepEqual(l.seen.opened, ['https://example.com/docs/x']);
  l.term.set(0, 'See the dogs and this file.');
  l.term.onRender.fire({ start: 0, end: 0 });
  l.w.frame();
  assert.equal(l.rowsOf()[0].querySelectorAll('a').length, 0, 'other words drawn over its cells: not a link any more');
});

test('an OSC 8 link whose words wrap onto the next row is a link on both; Claude Code opening it again on each row it wraps gives the same', () => {
  const l = layer({ cols: 12 });
  const b = l.term.buffer.active;
  b.cursorX = 5;
  l.term.osc(8, ';https://example.com/guide');
  l.term.set(0, 'Read the gui');
  l.term.set(1, 'de now', { wrapped: true });
  Object.assign(b, { cursorY: 1, cursorX: 2 });
  l.term.osc(8, ';');
  l.term.onWriteParsed.fire();
  l.w.frame();
  assert.deepEqual(anchors(l.rowsOf()[0]), [['https://example.com/guide', 'the gui']]);
  assert.deepEqual(anchors(l.rowsOf()[1]), [['https://example.com/guide', 'de']]);
  const ink = layer({ cols: 12 });
  Object.assign(ink.term.buffer.active, { cursorY: 0 });
  ink.term.printLinked([{ text: 'https://exam', url: 'https://example.com/z' }]);
  ink.term.printLinked([{ text: 'ple.com/z', url: 'https://example.com/z' }]);
  ink.w.frame();
  assert.deepEqual([0, 1].map(i => anchors(ink.rowsOf()[i])), [[['https://example.com/z', 'https://exam']], [['https://example.com/z', 'ple.com/z']]],
    'each row opens the whole address, though the rows are not wrapped ones');
});

test('OSC 8 links follow the buffer and never pile up: one drawn again in place is one, lines gone from the top take theirs, and a reset or stop lets go of all', () => {
  const l = layer({ rows: 10, scrollback: 5 });
  const b = l.term.buffer.active;
  for (let i = 0; i < 5; i += 1) { b.cursorY = 0; l.term.printLinked(['go ', { text: 'here', url: 'https://example.com/a' }]); }
  l.w.frame();
  assert.equal(l.term.markers(), 1, 'Claude Code drawing the same link again in place keeps one');
  assert.deepEqual(anchors(l.rowsOf()[0]), [['https://example.com/a', 'here']]);
  for (let i = 0; i < 20; i += 1) l.term.print(`row ${i}`);
  l.w.frame();
  assert.equal(l.term.markers(), 0, 'its line went from the top, and its link with it');
  assert.equal(l.t.el.querySelectorAll('a').length, 0);
  l.term.printLinked(['go ', { text: 'there', url: 'https://example.com/b' }]);
  assert.equal(l.term.markers(), 1);
  l.t.reset();
  assert.equal(l.term.markers(), 0, 'a reset lets go of every link');
  l.term.printLinked(['go ', { text: 'there', url: 'https://example.com/b' }]);
  l.t.stop();
  assert.equal(l.term.markers(), 0, 'stopped: none kept');
  const many = layer({ rows: 10, scrollback: 2000 });
  for (let i = 0; i <= text.LINKS_MOST; i += 1) many.term.printLinked([{ text: `link ${i}`, url: `https://example.com/${i}` }]);
  assert.equal(many.term.markers(), text.LINKS_MOST, 'the newest links are kept, the oldest let go');
});

test('an OSC 8 link on the alternate screen goes with it, and one left open when its line went is dropped', () => {
  const l = layer({ rows: 10, scrollback: 2000 });
  l.term.useAlternate(true);
  l.term.printLinked([{ text: 'alt', url: 'https://example.com/alt' }]);
  l.w.frame();
  assert.deepEqual(anchors(l.rowsOf()[0]), [['https://example.com/alt', 'alt']]);
  l.term.useAlternate(false);
  l.w.frame();
  assert.equal(l.term.markers(), 0, 'the alternate screen\'s links went with it');
  l.term.osc(8, ';https://example.com/open');
  l.term.useAlternate(true);
  l.term.osc(8, ';');
  l.w.frame();
  assert.equal(l.t.el.querySelectorAll('a').length, 0, 'opened on one screen and closed on the other: no link');
  assert.equal(l.term.markers(), 0);
});

test('a finger on the layer is never pulled back to the newest line by new output, not even in a slow drag up of a few pixels', () => {
  const l = layer({ lines: Array.from({ length: 40 }, (_, i) => `line ${i}`) });
  const foot = () => l.term.buffer.active.baseY * ROW;
  const bottom = l.t.el.scrollTop;
  const down = () => l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }] });
  const by = px => { l.t.el.scrollTop += px; l.t.el.fire('scroll'); };
  down();
  by(-3);
  l.term.print('more output');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, bottom - 3, 'touch down, 3 px up, output written: where the finger put it');
  l.t.el.fire('touchend', { touches: [] });
  l.w.frame();
  assert.equal(l.t.el.scrollTop, bottom - 3, 'moved up, and the output took the foot a row further: it stays where the finger left it');
  l.t.scrollToBottom();
  down();
  by(-3);
  l.t.el.fire('touchend', { touches: [] });
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot(), 'lifted within half a row of the foot, it rests on the newest line, as the scroll snap would');
  down();
  l.term.print('still more');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot() - ROW, 'a finger held still at the foot: the words do not move under it');
  l.t.el.fire('touchcancel', { touches: [] });
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot(), 'a tap never stops it following: lifted (here cancelled), it goes to the newest line');
  down();
  l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }, { clientX: 140, clientY: 100 }] });
  l.t.el.fire('touchend', { touches: [{ clientX: 140, clientY: 100 }] });
  l.term.print('two fingers');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot() - ROW, 'one of two fingers lifted: still the finger\'s');
  l.term.print('and on');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot() - 2 * ROW);
  l.t.scrollToBottom();
  assert.equal(l.t.el.scrollTop, foot(), 'Jump to the newest line goes there even with a finger down');
});

test('a touch whose end is never heard (the row under the finger drawn again, so its touchend goes nowhere) counts as lifted after 1 s of quiet', () => {
  const l = layer({ lines: Array.from({ length: 40 }, (_, i) => `line ${i}`) });
  const foot = () => l.term.buffer.active.baseY * ROW;
  l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }] });
  l.term.print('more');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot() - ROW, 'the finger\'s while it is down');
  l.w.pass(900);
  l.t.el.fire('touchmove', { touches: [{ clientX: 101, clientY: 101 }] });
  l.w.pass(900);
  l.t.el.fire('scroll');
  l.w.pass(900);
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot() - ROW, 'each move or scroll of the finger keeps it the finger\'s');
  l.w.pass(100);
  l.w.frame();
  assert.equal(l.t.el.scrollTop, foot(), 'a second with nothing heard: taken as lifted, it follows the newest line again');
  l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }] });
  l.t.el.scrollTop -= 2 * ROW;
  l.t.el.fire('scroll');
  const up = l.t.el.scrollTop;
  l.w.pass(1000);
  l.term.print('later');
  l.w.frame();
  assert.equal(l.t.el.scrollTop, up, 'one that had moved it up leaves it up');
  l.t.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }] });
  l.t.stop();
  assert.equal(l.w.timers.size, 0, 'stopped: no timer left');
});

// PZ C5: what Covort's own typing line (web/phone-term-field.js) reads from the layer to lie over Claude Code's line.
test('geometry, pitch, scrollTop and onPlace: the drawn grid, the line pitch, where the layer rests, and a call after each place', () => {
  const l = layer({ lines: Array.from({ length: 30 }, (_, i) => `line ${i}`) });
  assert.deepEqual(l.t.geometry(), { row: ROW, cell: CELL, size: 12, family: 'Consolas, monospace', rows: 10, cols: 40 });
  assert.equal(l.t.pitch(), ROW);
  assert.equal(l.t.scrollTop(), l.term.buffer.active.baseY * ROW);
  const placed = [];
  const off = l.t.onPlace(() => placed.push(l.t.scrollTop()));
  l.term.print('more');
  l.w.frame();
  assert.deepEqual(placed, [l.term.buffer.active.baseY * ROW], 'called at the end of the place');
  off();
  l.term.print('again');
  l.w.frame();
  assert.equal(placed.length, 1, 'no longer once let go');
  l.shown.rect = null;
  assert.equal(l.t.geometry(), null, 'not drawn: none');
});

test('restore after a remount: following, back to the newest line; else to the line it rested on, before any frame', () => {
  const l = layer({ lines: Array.from({ length: 40 }, (_, i) => `line ${i}`) });
  l.t.el.scrollTop = 5 * ROW;
  l.t.el.fire('scroll');
  l.t.el.scrollTop = 0;   // taken out of the page and put back: the browser forgot where it rested
  l.t.restore();
  assert.equal(l.t.el.scrollTop, 5 * ROW, 'on the line it rested on');
  assert.equal(l.term.buffer.active.viewportY, 5, 'and xterm with it');
  l.w.frame();
  assert.equal(l.term.buffer.active.viewportY, 5, 'the next place keeps it there');
  l.t.scrollToBottom();
  l.t.el.scrollTop = 0;
  l.t.restore();
  assert.equal(l.t.el.scrollTop, l.term.buffer.active.baseY * ROW, 'following: the newest line');
});

// ---------- TC contract C5: the cut (the rows Covort's own box hides) ----------

test('cut: every line from the cut on is drawn as an empty row of the same height; changing it redraws the rows between, cut(-1) brings them back', () => {
  const l = layer({ lines: ['out 0', 'out 1', 'out 2', 'rule', 'prompt', 'rule', 'status $0.42', 'mode'] });
  const before = l.rowsOf().slice();
  l.t.cut(3);
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 8), ['out 0', 'out 1', 'out 2', '', '', '', '', '']);
  assert.equal(l.rowsOf().length, l.term.buffer.active.length, 'every line still has its row, so the pitch never changes');
  assert.ok(l.rowsOf().slice(0, 3).every((d, i) => d === before[i]), 'the rows before the cut are not drawn again');
  assert.equal(l.rowsOf()[3].className, 'tt-row');
  l.t.cut(6);
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 8), ['out 0', 'out 1', 'out 2', 'rule', 'prompt', 'rule', '', '']);
  l.t.cut(-1);
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 8), ['out 0', 'out 1', 'out 2', 'rule', 'prompt', 'rule', 'status $0.42', 'mode']);
});

test('cut: new output under the cut stays empty, a rebuild keeps it, and a frozen layer holds until the selection ends', () => {
  const l = layer({ lines: ['out 0', 'out 1'] });
  l.t.cut(1);
  l.w.frame();
  l.term.set(1, 'status $0.42');
  l.term.onRender.fire({ start: 1, end: 1 });
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 2), ['out 0', ''], 'drawn again, still empty');
  l.term.onResize.fire({ cols: 40, rows: 10 });
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 2), ['out 0', ''], 'a rebuild keeps the cut');
  l.w.selection.addRange({ node: l.rowsOf()[0] });
  l.doc.fire('selectionchange');
  l.t.cut(-1);
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 2), ['out 0', ''], 'frozen while the selection is open');
  l.w.selection.removeAllRanges();
  l.doc.fire('selectionchange');
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 2), ['out 0', 'status $0.42'], 'caught up once it ends');
  l.t.cut('x');
  l.w.frame();
  assert.deepEqual(l.texts().slice(0, 2), ['out 0', 'status $0.42'], 'anything but a whole number is no cut');
});

test('allText(buffer, until) stops before line until; Copy all leaves out the lines from the cut on', async () => {
  const lines = [lineOf('first', 10), lineOf('second', 10), lineOf('$0.42', 10), lineOf('mode', 10)];
  const buffer = { length: lines.length, getLine: i => lines[i] };
  assert.equal(text.allText(buffer, 2), 'first\nsecond');
  assert.equal(text.allText(buffer, 0), '');
  assert.equal(text.allText(buffer, 1.5), 'first\nsecond\n$0.42\nmode', 'not a whole number: every line');
  assert.equal(text.allText(buffer, -1), 'first\nsecond\n$0.42\nmode');
  const l = layer({ lines: ['alpha', 'beta', 'status $0.42', 'mode line'] });
  const copied = [];
  l.w.win.navigator.clipboard = { writeText: t => { copied.push(t); return Promise.resolve(); } };
  l.t.cut(2);
  await l.t.copyAll();
  l.t.cut(-1);
  await l.t.copyAll();
  assert.deepEqual(copied, ['alpha\nbeta', 'alpha\nbeta\nstatus $0.42\nmode line']);
});
