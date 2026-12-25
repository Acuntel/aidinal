'use strict';
// Covort's typing in the phone terminal (web/phone-term-field.js, PZ decisions 4 to 8 and 12, kept by TC on Covort's own
// box, web/phone-term-compose.js, TC C7 and C8): the words stay in the box until Return; slash commands and bash mode are
// mirrored live as one line; a key wait sets the draft aside with the focus kept; hardware keys pass through; kept words
// come back into the box, never into Claude Code. What PZ placed over Claude Code's line (over, docked, veiled, in the
// terminal's font) is gone: Covort's box sits at the terminal's foot (test/tc-compose.test.js, test/tc-field.test.js).
// Run under Node on the made-up frame of test/fixtures/phone/pz-term-fakes.js with the real text layer; nothing is
// drawn or sent anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fieldRig, key, type, settle, LINE_SCREEN, stopAll } = require('./fixtures/phone/pz-term-fakes');

test.afterEach(stopAll);

const replayed = s => { let line = ''; for (const ch of s) line = ch === '\x7f' ? line.slice(0, -1) : line + ch; return line; };

test('the field is Covort\'s box at the terminal\'s foot: inside the frame after the box, outside the box and the text layer, inside the view', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const el = r.field.el, area = r.field.area;
  assert.deepEqual(r.frame.children.map(c => c.className), ['term-box', 'term-compose'], 'after the box that scrolls');
  assert.equal(r.box.contains(el), false, 'never inside the box, so its taps never reach the box\'s tap handler');
  assert.equal(r.layer.el.contains(el), false, 'never inside the text layer, so a selection in it never freezes the terminal');
  assert.equal(r.view.contains(el), true, 'inside the terminal\'s view, so the home card\'s keyboard rule and the frame\'s focus edge still match');
  assert.equal(area.tagName, 'TEXTAREA');
  const want = { rows: '1', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true', autocomplete: 'off', enterkeyhint: 'send',
    'aria-label': 'Your message to Claude Code. Return sends it.', placeholder: 'Message Claude Code' };
  Object.entries(want).forEach(([k, v]) => assert.equal(area.getAttribute(k), v, k));
  assert.equal(area.hasAttribute('data-zoom-held'), false, 'no zoom hold: its words are 16 px');
  assert.equal(area.style.caretColor, undefined, 'iOS draws its own caret');
  r.field.stop();
  assert.equal(el.parentNode, null);
});

test('a key wait dims the box and keeps the focus, sets its draft aside, and gives it back with the caret at the end when the wait ends', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.focus();
  type(r.field.area, 'price the drying');
  r.field.setWait('picker');
  assert.equal(r.compose.el.classList.contains('is-waiting'), true);
  assert.equal(r.doc.activeElement, r.field.area, 'never a focus move');
  assert.notEqual(r.field.area.style.display, 'none');
  assert.equal(r.field.area.value, '', 'the draft is set aside');
  assert.equal(r.field.words(), 'price the drying', 'and still the draft');
  r.field.setWait('');
  assert.deepEqual([r.field.area.value, r.field.area.selectionStart, r.field.area.selectionEnd], ['price the drying', 16, 16]);
  assert.equal(r.compose.el.classList.contains('is-waiting'), false);
});

test('hardware keys pass through: Esc, Tab, Shift+Tab, Ctrl+C, and Up and Down when the box is empty; the page never sees them', async () => {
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
  type(r.field.area, '');
  r.field.setWait('keys');
  r.field.setWait('');
  type(r.field.area, '!ls');
  r.show('words');
  r.w.pass(1500);
  r.show('');
  r.w.pass(1500);
  const { 'aria-describedby': described, ...now } = r.field.area.attrs;
  assert.equal(described, undefined);
  assert.equal(JSON.stringify(now), before);
});

test('live mode: a slash command is mirrored into Claude Code\'s line as it is typed, as one line, and leaves it when the / goes', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const area = r.field.area;
  type(area, '/');
  type(area, '/Mo');
  await r.answerAll();
  assert.equal(area.value, '/mo', 'the command name lowercased in the box');
  type(area, '/mo\u201cx\u201d');
  type(area, '/model opus\nnow');
  await r.answerAll();
  assert.equal(area.value, '/model opus now', 'a new line from a paste becomes a space');
  const shift = key(area, 'Enter', { shiftKey: true });
  assert.equal(shift.defaultPrevented, true, 'Shift+Return does nothing in live mode');
  type(area, 'model opus now', { inputType: 'deleteContentBackward' });
  await r.answerAll();
  const all = r.keyPosts().map(p => p.body.d).join('');
  assert.equal(all.includes('\r'), false, 'never an Enter but Return');
  assert.equal(area.value, 'model opus now', 'the rest stays as a draft');
  assert.equal(replayed(all), '', 'Claude Code\'s line is empty again');
});

test('live mode for bash: ! with curly quotes and iOS\'s dash put back; dictation with a new line gives no Enter', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '!echo \u201chi\u201d a\u2014b');
  type(r.field.area, '!echo "hi" a--b\nnext', { inputType: 'insertText' });
  await r.answerAll();
  const all = r.keyPosts().map(p => p.body.d).join('');
  assert.equal(all, '!echo "hi" a--b next');
  assert.equal(r.field.area.value, '!echo "hi" a--b next');
});

test('a / with words of Claude Code\'s own in its line is drafted, never mirrored', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('"D:/work/photo.jpg"');
  type(r.field.area, '/model');
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0);
});

test('a tap on a slash menu row sets the box to that command and mirrors it; anything else on the screen is not one', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/m');
  const menu = { where: 'above', items: [{ name: '/model', first: 3, last: 3, selected: true, say: 'Set the AI model' },
    { name: '/mcp', first: 4, last: 4, selected: false, say: 'Manage MCP servers' }, { name: '', first: 5, last: 5, selected: false, say: 'no' }] };
  r.show('/m', { menu });
  assert.equal(r.field.tapRow(2), false, 'not a slash row');
  assert.equal(r.field.tapRow(5), false, 'a name past the allowed characters');
  assert.equal(r.field.tapRow(3), true);
  await r.answerAll();
  assert.equal(r.field.area.value, '/model ');
  const all = r.keyPosts().map(p => p.body.d).join('');
  assert.equal(all, '/m' + 'odel ');
  const draft = fieldRig({ screen: LINE_SCREEN });
  draft.show('', { menu });
  assert.equal(draft.field.tapRow(3), false, 'only in live mode');
});

test('words() is the draft; put() puts kept words back into the box, never into Claude Code', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.put('git log --oneline');
  assert.equal(r.field.words(), 'git log --oneline');
  assert.equal(r.compose.el.getAttribute('data-shape'), 'stack', 'the box shows them on their own line');
  r.field.put('then status');
  assert.equal(r.field.words(), 'git log --oneline then status');
  r.field.setWait('keys');
  r.field.put('and more');
  assert.equal(r.field.words(), 'git log --oneline then status and more', 'during a wait, into the words set aside');
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0);
});

test('a selection inside the box does not freeze the text layer', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'select me');
  r.w.selection.addRange({ node: r.field.area });
  r.doc.fire('selectionchange');
  assert.equal(r.layer.selecting(), false);
  assert.equal(r.layer.el.classList.contains('is-frozen'), false);
});

test('createTermField needs Covort\'s box, the terminal and the page it is drawn in', () => {
  const field = require('../web/phone-term-field.js');
  assert.throws(() => field.createTermField({}), /needs/);
  assert.throws(() => field.createTermField(null), /needs/);
  assert.equal(typeof field.busy(), 'boolean');
});

test('stop: gone from the page and deaf to it', () => {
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

test('kept words that start with / or ! are never typed into Claude Code by themselves: only the person\'s next edit makes them live', async () => {
  for (const kept of ['/mo', '!rm -rf build']) {
    const r = fieldRig({ screen: LINE_SCREEN });
    r.field.put(kept);
    r.show('');
    r.w.pass(2000);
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
  r.show('"D:/work/photo.jpg"');
  type(r.field.area, '/model');
  r.show('');
  r.w.pass(2000);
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
  assert.equal(r.field.area.value, '/mo', 'the box still shows them');
  type(r.field.area, 'mo', { inputType: 'deleteContentBackward' });
  assert.equal(r.field.words(), 'mo', 'out of live mode they are a draft again');
});

// ---------- a fix from the PZ final review: a path is not a slash command ----------

test('a path pasted or dictated into an empty box stays a draft: nothing typed, and Return sends it as one paste with its case and new lines', async () => {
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
  assert.equal(replayed(all), '', 'Claude Code\'s line is empty again');
  assert.equal(area.value, '/u/A.txt', 'the rest is a draft: A.txt keeps its case');
  area.value = '';
  type(area, '/Model x');
  await r.answerAll();
  assert.equal(area.value, '/model x');
  assert.equal(r.keyPosts().map(p => p.body.d).slice(-1)[0], '/model x');
});
