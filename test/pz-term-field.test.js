'use strict';
// Covort's own typing line in the phone terminal (web/phone-term-field.js, PZ decisions 2, 3, 6 to 9 and 12, C2 and
// C3): one native text box Covort owns, laid over Claude Code's input line in the terminal's own font, size, row and
// colours (iOS draws its own caret and blue selection), docked at the terminal's foot when the line cannot be read or
// holds words of Claude Code's own, veiled during a key wait or out of view, growing upward by whole rows; slash
// commands and bash mode mirrored live as one line; hardware keys passed through. Run under Node on the made-up frame of
// test/fixtures/phone/pz-term-fakes.js with the real text layer; nothing is drawn or sent anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const look = require('../web/phone-term-look.js');
const { fieldRig, key, type, settle, dimmed, FakeEvent, LINE_SCREEN, RULE, CELL, ROW, LAYOUT } = require('./fixtures/phone/pz-term-fakes');
const { stopAll } = require('./fixtures/phone/pz-term-fakes');

test.afterEach(stopAll);
const { lineOf } = require('./fixtures/phone/py-term-fakes');

const px = n => `${n}px`;
const PROMPT_ROW = 7;
// a field's width is its cells and half a pixel, so a full row of words never wraps early
const OVER = { left: px(LAYOUT.layer.left + 2 * CELL), top: px(LAYOUT.layer.top + PROMPT_ROW * ROW), width: px(38 * CELL + 0.5) };

test('the field: one textarea in its own wrapper, a child of the terminal\'s frame between the box and the dock, outside the text layer', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const el = r.field.el, area = r.field.area;
  assert.deepEqual(r.frame.children.map(c => c.className), ['term-box', 'term-field', 'term-dock'], 'between the box and the dock');
  assert.equal(r.box.contains(el), false, 'never inside the box, so its taps never reach the box\'s tap handler');
  assert.equal(r.layer.el.contains(el), false, 'never inside the text layer, so a selection in it never freezes the terminal');
  assert.equal(r.view.contains(el), true, 'inside the terminal\'s view, so the home card\'s keyboard rule and the frame\'s focus edge still match');
  assert.deepEqual(el.children.map(c => [c.tagName, c.className]), [['SPAN', 'term-field-mark'], ['TEXTAREA', 'term-field-box']]);
  assert.deepEqual([el.children[0].textContent, el.children[0].getAttribute('aria-hidden')], ['\u276f', 'true']);
  const want = { rows: '1', 'data-zoom-held': '', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true', autocomplete: 'off', enterkeyhint: 'send',
    'aria-label': 'Your message to Claude Code. Return sends it.' };
  Object.entries(want).forEach(([k, v]) => assert.equal(area.getAttribute(k), v, k));
  assert.equal(area.getAttribute('placeholder'), null, 'no placeholder');
  assert.equal(area.style.caretColor, undefined, 'iOS draws its own caret');
  r.field.stop();
  assert.equal(el.parentNode, null);
});

test('its look: no caret colour and no selection colour of its own; the text layer\'s selection keeps its words\' colours on the system\'s own highlight', () => {
  const rules = look.STYLE.split('}').filter(rule => /term-field/.test(rule));
  assert.ok(rules.length >= 4, 'the field is styled');
  assert.equal(rules.some(rule => /caret-color|::selection/.test(rule)), false);
  assert.equal(/caret-color/.test(look.STYLE), false);
  const selection = look.STYLE.split('}').filter(rule => /::selection/.test(rule));
  assert.deepEqual(selection, ['.term-text ::selection{background-color:Highlight;color:transparent', '.term-text.is-frozen ::selection{color:#e6ece8'],
    'the system\'s own highlight colour (over phone.html\'s green for the whole page), never one of ours');
  assert.match(look.STYLE, /\.term-field\{position:absolute;left:0;top:0;z-index:8;[^}]*background:#060a09\}/, 'above the layer and xterm\'s helpers, on the box\'s ground');
  assert.match(look.STYLE, /\.term-frame>\.term-dock\{z-index:8\}/, 'the dock at the same layer, later in the page, so it wins an overlap');
  assert.match(look.STYLE, /\.term-field\.is-veiled\{opacity:0;pointer-events:none\}/);
  assert.match(look.STYLE, /\.term-field\[data-place="dock"\]\{border:1px solid var\(--line\);border-radius:14px;/);
  assert.match(look.STYLE, /\.term-field-box\{[^}]*padding:0;border:0;[^}]*outline:none;box-shadow:none;resize:none;/);
  assert.equal(/\.term-field[^{]*\{[^}]*transition/.test(look.STYLE), false, 'nothing moves but iOS\'s own caret');
});

test('the terminal\'s live font: its size, family and drawn row, and letter spacing from a made-up measure of M', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const s = r.field.area.style;
  assert.deepEqual([s.fontSize, s.fontFamily, s.lineHeight, s.letterSpacing], ['12px', 'Consolas, monospace', px(ROW), px(CELL - 7)], 'a cell is 7.5 px, an M 7 px');
  r.term.options.fontSize = 13;
  r.layer.update();
  r.w.frame();
  assert.equal(s.fontSize, '13px', 'it refits on every font size change');
});

test('over: on Claude Code\'s prompt row from its words\' column to its right edge, one row tall', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const s = r.field.el.style;
  assert.equal(r.field.el.getAttribute('data-place'), 'over');
  assert.deepEqual([s.left, s.top, s.width, s.height], [OVER.left, OVER.top, OVER.width, px(ROW)]);
  assert.equal(r.field.el.classList.contains('is-veiled'), false);
  r.layer.el.rect = { ...r.layer.el.rect, left: LAYOUT.layer.left - 6 };
  r.box.fire('scroll');
  r.w.frame();
  assert.equal(s.left, px(LAYOUT.layer.left - 6 + 2 * CELL), 'scrolled sideways with the box');
  r.layer.el.rect = { ...r.layer.el.rect, left: LAYOUT.layer.left - 40 };
  r.box.fire('scroll');
  r.w.frame();
  assert.equal(r.field.el.classList.contains('is-veiled'), true, 'its start scrolled out of the box: veiled');
});

test('the old rounded box: over its prompt row, inside its borders', () => {
  const r = fieldRig({ screen: ['', '', '', '', '', '', `\u256d${RULE.slice(2)}\u256e`, `\u2502 > ${' '.repeat(35)}\u2502`, `\u2570${RULE.slice(2)}\u256f`, '  ? for shortcuts'] });
  const s = r.field.el.style;
  assert.deepEqual([s.left, s.top, s.width], [px(LAYOUT.layer.left + 4 * CELL), OVER.top, px(35 * CELL + 0.5)]);
});

test('docked when the line cannot be read for 500 ms: in the dock\'s strip, from 8 px in to 8 px before the +, 44 px tall, with its mark', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.term.set(PROMPT_ROW, 'something else');
  r.layer.update();
  r.w.frame();
  r.w.pass(16);
  r.w.frame();
  assert.equal(r.field.el.getAttribute('data-place'), 'over', 'a flicker never moves it');
  r.w.pass(500);
  r.w.frame();
  const s = r.field.el.style;
  assert.equal(r.field.el.getAttribute('data-place'), 'dock');
  assert.deepEqual([s.left, s.bottom, s.top, s.width, s.height], ['8px', '8px', 'auto', px(LAYOUT.attach - 8 - 8), '44px']);
  assert.deepEqual([s.paddingTop, s.paddingBottom], [px((44 - 2 - ROW) / 2), px((44 - 2 - ROW) / 2)], 'one line sits in the middle of the strip');
  r.term.set(PROMPT_ROW, '\u276f ');
  r.layer.update();
  r.w.frame();
  assert.equal(r.field.el.getAttribute('data-place'), 'over', 'read again: over again');
});

test('docked 1500 ms after Claude Code\'s line holds words of its own (the + path), with its inverse caret patched while the field has the focus', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.focus();
  r.term.set(PROMPT_ROW, '\u276f "D:/work/photo.jpg"  ', { inverse: [22] });
  r.layer.update();
  r.w.frame();
  r.w.pass(1400);
  r.w.frame();
  assert.equal(r.field.el.getAttribute('data-place'), 'over');
  r.w.pass(100);
  r.w.frame();
  assert.equal(r.field.el.getAttribute('data-place'), 'dock');
  r.term.csi('?', 'l', [25]);
  r.layer.update();
  r.w.frame();
  const patch = r.layer.el.querySelector('.term-patch'), caret = r.layer.el.querySelector('.term-caret');
  assert.deepEqual([patch.classList.contains('is-on'), caret.classList.contains('is-on')], [true, false], 'only the field\'s caret blinks');
  r.field.area.blur();
  r.field.area.dispatchEvent(new FakeEvent('blur'));
  r.w.frame();
  assert.equal(patch.classList.contains('is-on'), false, 'not focused: Claude Code\'s own block shows');
});

test('dim words are Claude Code\'s placeholder, never words of its own: the field stays over them', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const line = lineOf('\u276f Try "fix lint errors"', 40);
  r.term.buffer.active.lines[PROMPT_ROW] = dimmed(line, Array.from({ length: 21 }, (_, i) => i + 2));
  r.layer.update();
  r.w.frame();
  r.w.pass(3000);
  r.w.frame();
  assert.equal(r.field.el.getAttribute('data-place'), 'over');
});

test('grows upward a whole terminal row at a time, its bottom on the prompt row, up to 6 rows or 40 percent of the box, then scrolls inside', () => {
  const r = fieldRig({ screen: LINE_SCREEN, boxHeight: 600 });
  const s = r.field.el.style, area = r.field.area;
  type(area, 'one\ntwo\nthree');
  r.w.frame();
  assert.deepEqual([s.height, s.top, area.style.height], [px(3 * ROW), px(LAYOUT.layer.top + (PROMPT_ROW - 2) * ROW), px(3 * ROW)], 'three rows, grown upward');
  assert.deepEqual([s['--lead'], s['--row']], [px(2 * CELL), px(ROW)], 'the rows above its line covered from their first column, the prompt row\'s mark kept');
  type(area, Array(9).fill('row').join('\n'));
  r.w.frame();
  assert.deepEqual([s.height, area.style.overflowY], [px(6 * ROW), 'auto'], 'six rows, then it scrolls inside');
  const small = fieldRig({ screen: LINE_SCREEN });
  type(small.field.area, Array(9).fill('row').join('\n'));
  small.w.frame();
  assert.equal(small.field.el.style.height, px(5 * ROW), '40 percent of a 218 px box is 5 rows');
});

test('docked, it grows upward the same way from the dock\'s strip', () => {
  const r = fieldRig({ screen: ['', '', '', '', '', '', '', '', '', ''] });
  r.w.pass(600);
  r.w.frame();
  type(r.field.area, 'one\ntwo');
  r.w.frame();
  assert.deepEqual([r.field.el.getAttribute('data-place'), r.field.el.style.height, r.field.el.style.bottom], ['dock', px(44 + ROW), '8px']);
});

test('veiled while its row is out of view, keeping the focus; the first key brings the terminal back to the newest line', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `old ${i}`);
  const r = fieldRig({ screen: LINE_SCREEN });
  lines.forEach(l => r.term.print(l, { quiet: true }));
  LINE_SCREEN.forEach((l, i) => r.term.set(r.term.buffer.active.baseY + i, l));
  r.layer.update();
  r.w.frame();
  r.field.focus();
  assert.equal(r.field.el.classList.contains('is-veiled'), false);
  r.layer.scrollToLine(2);
  r.layer.el.fire('scroll');
  r.w.frame();
  assert.equal(r.field.el.classList.contains('is-veiled'), true, 'scrolled into the history');
  assert.equal(r.doc.activeElement, r.field.area, 'it keeps the focus');
  key(r.field.area, 'a');
  r.w.frame();
  assert.equal(r.layer.scrollTop(), r.term.buffer.active.baseY * ROW, 'back at the newest line');
  assert.equal(r.field.el.classList.contains('is-veiled'), false);
});

test('a key wait veils it and keeps the focus, sets its draft aside, and gives it back with the caret at the end when the wait ends', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.focus();
  type(r.field.area, 'price the drying');
  r.field.setWait('picker');
  r.w.frame();
  assert.equal(r.field.el.classList.contains('is-veiled'), true);
  assert.equal(r.doc.activeElement, r.field.area, 'never a focus move');
  assert.notEqual(r.field.el.style.display, 'none');
  assert.equal(r.field.area.value, '', 'the draft is set aside');
  assert.equal(r.field.words(), 'price the drying', 'and still the draft');
  r.field.setWait('');
  r.w.frame();
  assert.deepEqual([r.field.area.value, r.field.area.selectionStart, r.field.area.selectionEnd], ['price the drying', 16, 16]);
  assert.equal(r.field.el.classList.contains('is-veiled'), false);
});

test('hardware keys pass through: Esc, Tab, Shift+Tab, Ctrl+C, and Up and Down when the field is empty; the page never sees them', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const heard = [];
  r.doc.addEventListener('keydown', e => heard.push(e.key));
  const area = r.field.area;
  const esc = key(area, 'Escape');
  assert.deepEqual([esc.defaultPrevented, esc.stopped], [true, true]);
  key(area, 'Tab');
  key(area, 'Tab', { shiftKey: true });
  key(area, 'c', { ctrlKey: true });
  key(area, 'ArrowUp');
  r.term.modes = { applicationCursorKeysMode: true };
  key(area, 'ArrowDown');
  await r.answerAll();
  assert.deepEqual(heard, [], 'the page\'s own Escape (closing the sheet) never hears it');
  assert.equal(r.keyPosts().map(p => p.body.d).join(''), '\x1b\t\x1b[Z\x03\x1b[A\x1bOB');
  type(area, 'words');
  const up = key(area, 'ArrowUp');
  assert.equal(up.defaultPrevented, false, 'with words, Up moves the caret in them');
  const shiftReturn = key(area, 'Enter', { shiftKey: true });
  assert.equal(shiftReturn.defaultPrevented, false, 'Shift+Return adds a new line to a draft');
});

test('the attributes never change while it is focused, whatever is typed', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.focus();
  const before = JSON.stringify(r.field.area.attrs);
  type(r.field.area, '/mo');
  r.w.frame();
  type(r.field.area, '');
  r.field.setWait('keys');
  r.field.setWait('');
  type(r.field.area, '!ls');
  assert.equal(JSON.stringify(r.field.area.attrs), before);
});

test('live mode: a slash command is mirrored into Claude Code\'s line as it is typed, as one line, and leaves it when the / goes', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const area = r.field.area;
  type(area, '/');
  type(area, '/Mo');
  await r.answerAll();
  assert.equal(area.value, '/mo', 'the command name lowercased in the field');
  type(area, '/mo\u201cx\u201d');
  type(area, '/model opus\nnow');
  await r.answerAll();
  assert.equal(area.value, '/model opus now', 'a new line from a paste becomes a space');
  const shift = key(area, 'Enter', { shiftKey: true });
  assert.equal(shift.defaultPrevented, true, 'Shift+Return does nothing in live mode');
  type(area, 'model opus now', { inputType: 'deleteContentBackward' });
  await r.answerAll();
  const sent = r.keyPosts().map(p => p.body.d);
  const all = sent.join('');
  assert.equal(all.includes('\r'), false, 'never an Enter but Return');
  assert.equal(area.value, 'model opus now', 'the rest stays as a draft');
  const replay = (s => { let line = ''; for (const ch of s) line = ch === '\x7f' ? line.slice(0, -1) : line + ch; return line; })(all);
  assert.equal(replay, '', 'Claude Code\'s line is empty again');
});

test('live mode for bash: ! with curly quotes and iOS\'s dash put back; dictation with a new line gives no Enter', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '!echo \u201chi\u201d a\u2014b');
  type(r.field.area, '!echo "hi" a--b\nnext', { inputType: 'insertText' });
  await r.answerAll();
  const all = r.keyPosts().map(p => p.body.d).join('');
  assert.equal(all, '!echo "hi" a--b next');
  assert.equal(r.field.area.value, '!echo "hi" a--b next');
  r.term.set(7, '! echo "hi" a--b next');
  r.layer.update();
  r.w.frame();
  assert.equal(r.field.el.style.left, px(LAYOUT.layer.left), 'Claude Code took the ! as its mark: the field\'s own ! lies over it');
});

test('a / with words of Claude Code\'s own in its line is drafted, never mirrored', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.term.set(PROMPT_ROW, '\u276f "D:/work/photo.jpg"');
  r.layer.update();
  r.w.frame();
  type(r.field.area, '/model');
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0);
});

test('live mode keeps covering every content row as read, and keeps the last overlay when the line cannot be read', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '!ls');
  r.term.set(6, RULE); r.term.set(7, '! ls'); r.term.set(8, RULE);
  r.layer.update();
  r.w.frame();
  const at = { ...r.field.el.style };
  r.term.set(6, 'redrawing');
  r.layer.update();
  r.w.frame();
  r.w.pass(3000);
  r.w.frame();
  assert.equal(r.field.el.getAttribute('data-place'), 'over');
  assert.deepEqual([r.field.el.style.top, r.field.el.style.left], [at.top, at.left]);
});

test('a tap on a slash menu row sets the field to that command and mirrors it; anything else on the screen is not one', async () => {
  const r = fieldRig({ screen: ['', '', '', RULE, '\u276f ', RULE, '', '', '', ''] });
  type(r.field.area, '/m');
  ['\u276f /m', RULE, '  /model      Set the AI model', '  /mcp        Manage MCP servers', '  /bad$x      no'].forEach((l, i) => r.term.set(4 + i, l));
  r.layer.update();
  r.w.frame();
  assert.equal(r.field.tapRow(2), false, 'not a slash row');
  assert.equal(r.field.tapRow(8), false, 'a name past the allowed characters');
  assert.equal(r.field.tapRow(6), true);
  await r.answerAll();
  assert.equal(r.field.area.value, '/model ');
  const all = r.keyPosts().map(p => p.body.d).join('');
  assert.equal(all, '/m' + 'odel ');
  const draft = fieldRig({ screen: ['', '', '', RULE, '\u276f ', RULE, '  /model      Set the AI model', '', '', ''] });
  assert.equal(draft.field.tapRow(6), false, 'only in live mode');
});

test('words() is the draft; put() puts kept words back into the field, never into Claude Code', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.put('git log --oneline');
  assert.equal(r.field.words(), 'git log --oneline');
  r.field.put('then status');
  assert.equal(r.field.words(), 'git log --oneline then status');
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0);
});

test('a selection inside the field does not freeze the text layer', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'select me');
  r.w.selection.addRange({ node: r.field.area });
  r.doc.fire('selectionchange');
  assert.equal(r.layer.selecting(), false);
  assert.equal(r.layer.el.classList.contains('is-frozen'), false);
});

test('createTermField needs the terminal and the page it is drawn in', () => {
  const field = require('../web/phone-term-field.js');
  assert.throws(() => field.createTermField({}), /needs/);
  assert.throws(() => field.createTermField(null), /needs/);
  assert.equal(typeof field.busy(), 'boolean');
});

test('stop: gone from the page, deaf to the terminal, and the patch off', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const el = r.field.el;
  r.field.stop();
  r.field.stop();
  assert.equal(el.parentNode, null);
  type(r.field.area, '/model');
  r.w.frame();
  assert.equal(r.keyPosts().length, 0);
  assert.equal(r.field.tapRow(6), false);
  return settle();
});

// ---------- fixes from the PZ review ----------

const replayed = s => { let line = ''; for (const ch of s) line = ch === '\x7f' ? line.slice(0, -1) : line + ch; return line; };

test('kept words that start with / or ! are never typed into Claude Code by themselves: only the person\'s next edit makes them live', async () => {
  for (const kept of ['/mo', '!rm -rf build']) {
    const r = fieldRig({ screen: LINE_SCREEN });
    r.field.put(kept);
    r.w.frame();
    r.w.pass(2000);
    r.w.frame();
    r.layer.update();
    r.w.frame();
    await r.answerAll();
    assert.equal(r.keyPosts().length, 0, `${kept}: nothing goes until the person types`);
    assert.equal(r.field.area.value, kept);
    type(r.field.area, `${kept}x`);
    await r.answerAll();
    assert.equal(replayed(r.keyPosts().map(p => p.body.d).join('')), `${kept}x`, 'typed: now it is live');
  }
});

test('a / drafted while Claude Code\'s line had words of its own is never typed by itself once that line clears', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.term.set(PROMPT_ROW, '\u276f "D:/work/photo.jpg"');
  r.layer.update();
  r.w.frame();
  type(r.field.area, '/model');
  r.term.set(PROMPT_ROW, '\u276f ');
  r.layer.update();
  r.w.frame();
  r.w.pass(2000);
  r.w.frame();
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0);
  assert.equal(r.field.area.value, '/model', 'still a draft, sent only on Return');
});

test('live words are in Claude Code\'s line already: words() leaves them out, during a key wait too, so a new view never types them twice', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/mo');
  await r.answerAll();
  assert.equal(r.field.words(), '');
  r.field.setWait('keys');
  assert.equal(r.field.words(), '');
  r.field.setWait('');
  assert.equal(r.field.area.value, '/mo', 'the field still shows them');
  type(r.field.area, 'mo', { inputType: 'deleteContentBackward' });
  assert.equal(r.field.words(), 'mo', 'out of live mode they are a draft again');
});

test('while its row is out of view the veiled field is parked inside the box\'s visible part, never past the frame', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  Array.from({ length: 30 }, (_, i) => `old ${i}`).forEach(l => r.term.print(l, { quiet: true }));
  LINE_SCREEN.forEach((l, i) => r.term.set(r.term.buffer.active.baseY + i, l));
  r.layer.update();
  r.w.frame();
  const inside = () => {
    const s = r.field.el.style, n = v => Number.parseFloat(v);
    const F = LAYOUT.frame;
    assert.ok(n(s.top) >= r.box.clientTop, `top ${s.top} inside the box`);
    assert.ok(n(s.top) + n(s.height) <= r.box.clientTop + r.box.clientHeight, `bottom ${n(s.top) + n(s.height)} inside the box`);
    assert.ok(n(s.top) + n(s.height) <= F.height, 'never past the frame');
    assert.ok(n(s.left) >= 0 && n(s.left) + n(s.width) <= F.width, 'across, inside the frame');
  };
  inside();
  r.layer.scrollToLine(2);
  r.layer.el.fire('scroll');
  r.w.frame();
  assert.equal(r.field.el.classList.contains('is-veiled'), true, 'out of view: veiled');
  inside();
  type(r.field.area, '/model opus\nnow');
  r.layer.scrollToLine(2);
  r.layer.el.fire('scroll');
  r.w.frame();
  assert.equal(r.field.el.classList.contains('is-veiled'), true, 'still out of view, judged from its true row');
  inside();
});

// ---------- a fix from the PZ final review: a path is not a slash command ----------

test('a path pasted or dictated into an empty field stays a draft: nothing typed, and Return sends it as one paste with its case and new lines', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const words = '/Projects/Rooms/Notes.md\nis the file to read';
  type(r.field.area, words, { inputType: 'insertFromPaste' });
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0, 'nothing typed into Claude Code while drafting');
  assert.equal(r.field.area.value, words, 'its case and its new line kept');
  key(r.field.area, 'Enter');
  await r.answerAll();
  r.w.pass(600);
  await r.answerAll();
  assert.deepEqual(r.keyPosts().map(p => p.body.d), [`\x1b[200~${words}\x1b[201~`, '\r']);
});

test('a slash command that turns into a path leaves live mode: Claude Code\'s line is emptied, the words stay a draft, and /Model x is still live', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const area = r.field.area;
  type(area, '/');
  type(area, '/U');
  type(area, '/u/');
  type(area, '/u/A.txt');
  await r.answerAll();
  const all = r.keyPosts().map(p => p.body.d).join('');
  const replay = (s => { let line = ''; for (const ch of s) line = ch === '\x7f' ? line.slice(0, -1) : line + ch; return line; })(all);
  assert.equal(replay, '', 'Claude Code\'s line is empty again');
  assert.equal(area.value, '/u/A.txt', 'the rest is a draft: A.txt keeps its case');
  area.value = '';
  type(area, '/Model x');
  await r.answerAll();
  assert.equal(area.value, '/model x');
  assert.equal(r.keyPosts().map(p => p.body.d).slice(-1)[0], '/model x');
});

// ---------- a fix from the PZ final review: the sheet's menus over the terminal ----------

test('the terminal\'s frame is its own stacking context with no layer of its own, so the field, the dock and the text layer all go under the sheet\'s menus', () => {
  const frame = look.STYLE.split('}').filter(rule => /(^|,)\.term-frame\{/.test(rule));
  assert.deepEqual(frame, ['.term-frame{position:relative;isolation:isolate'], 'isolation makes it a stacking context at the page\'s own level');
  assert.equal(/\.term-frame\{[^}]*z-index/.test(look.STYLE), false, 'no z-index: it stays under the tools\' row (6) and its scrim');
  assert.match(look.STYLE, /\.term-field\{[^}]*z-index:8/, 'inside it the field still lies over the layer (6) and xterm\'s helpers (7)');
  assert.match(look.STYLE, /\.term-frame>\.term-dock\{z-index:8\}/);
  assert.match(look.STYLE, /\.term-box \.jump-bar\{z-index:9\}/);
});
