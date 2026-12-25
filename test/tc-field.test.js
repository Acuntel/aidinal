'use strict';
// Covort's typing in its own box (web/phone-term-field.js, TC decisions 6 to 10, C8): the field types into Covort's box
// (web/phone-term-compose.js) and reads no screen of its own; the view hands it what it read from Claude Code's screen
// (C3). Claude Code's own words show in the box as a read-only grey line after 150 ms (never the field's own sent or
// mirrored words), Return and the send arrow join a draft to them with the gap the screen asks for, a tap on a menu row
// or on the older shape's list picks a command, steady() tells the reserve when the box is still, and a field with no
// text layer still types and sends. Run under Node on the made-up frame of test/fixtures/phone/pz-term-fakes.js with a
// clock moved by hand; nothing is drawn or sent anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fieldRig, readOf, key, type, settle, FakeEvent, LINE_SCREEN, stopAll } = require('./fixtures/phone/pz-term-fakes');

test.afterEach(stopAll);

const PASTE = w => `\x1b[200~${w}\x1b[201~`;
const sent = r => r.keyPosts().map(p => p.body.d);
async function answer(r, status = 200) { await settle(); r.w.posts.filter(p => !p.done).forEach(p => { p.done = true; p.answer(status); }); await settle(); }
const own = r => r.compose.el.querySelector('.term-compose-own');
const ownText = r => (own(r).hidden ? '' : r.compose.el.querySelector('.term-compose-own-words').textContent);
const click = el => { const e = new FakeEvent('click', { bubbles: true }); el.dispatchEvent(e); return e; };
const MENU_ABOVE = { where: 'above', items: [{ name: '/model', first: 25, last: 26, selected: true, say: 'Switch model (currently Opus 5.6)' },
  { name: '/mobile', first: 27, last: 28, selected: false, say: 'Download the app' }, { name: '', first: 23, last: 24, selected: false, say: 'not tappable' }] };
const MENU_BELOW = { where: 'below', items: [{ name: '/model', first: 9, last: 9, selected: true, say: 'Set the AI model' }, { name: '/mcp', first: 10, last: 10, selected: false, say: 'Manage MCP servers' }] };

// ---------- the field on Covort's box ----------

test('the field types into Covort\'s box: its element and text box are the box\'s, and nothing of the old line is left', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  assert.equal(r.field.el, r.compose.el);
  assert.equal(r.field.area, r.compose.area);
  assert.equal(r.field.area.hasAttribute('data-zoom-held'), false);
  assert.equal(r.frame.querySelector('.term-field'), null);
  assert.equal(r.frame.querySelector('.term-field-mark'), null);
});

test('createTermField needs Covort\'s box, the terminal, its keys and its sender; the text layer may be left out', () => {
  const r = fieldRig({ screen: LINE_SCREEN, make: false });
  const base = { win: r.w.win, doc: r.doc, compose: r.compose, term: r.term, keys: r.keys, sender: r.sender };
  assert.throws(() => r.fieldMod.createTermField({ ...base, compose: null }), /needs/);
  assert.throws(() => r.fieldMod.createTermField({ ...base, compose: {} }), /needs/);
  assert.throws(() => r.fieldMod.createTermField({ ...base, sender: null }), /needs/);
  const f = r.fieldMod.createTermField({ ...base, text: null });
  assert.equal(typeof f.refresh, 'function');
  f.stop();
});

test('typing stacks the box in the same handler and Return clears it back to one row; the send arrow shows while there are words', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'f');
  assert.deepEqual([r.compose.el.getAttribute('data-shape'), r.compose.send.hidden], ['stack', false]);
  type(r.field.area, 'fix the tax');
  key(r.field.area, 'Enter');
  assert.deepEqual([r.field.area.value, r.compose.el.getAttribute('data-shape'), r.compose.send.hidden], ['', 'row', true]);
  await answer(r);
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('fix the tax'), '\r']);
});

// ---------- the send arrow ----------

test('the send arrow is Return: one paste alone, then Enter alone 600 ms after its answer; the focus never moves', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.focus();
  type(r.field.area, 'price the drying');
  const down = new FakeEvent('pointerdown', { bubbles: true });
  r.compose.send.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true, 'the press keeps the keyboard up');
  click(r.compose.send);
  assert.equal(r.doc.activeElement, r.field.area);
  assert.equal(r.field.area.value, '');
  await answer(r);
  r.w.pass(599);
  await settle();
  assert.deepEqual(sent(r), [PASTE('price the drying')]);
  r.w.pass(1);
  await settle();
  assert.deepEqual(sent(r), [PASTE('price the drying'), '\r']);
});

test('the send arrow does nothing during a key wait (no Enter queued for when it ends) or after the field stopped', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'words');
  r.field.setWait('picker');
  r.w.pass(2000);
  click(r.compose.send);
  await answer(r);
  assert.deepEqual(sent(r), [], 'a press during a wait answers nothing');
  assert.equal(r.field.busy(), false, 'nothing was queued behind the wait');
  r.field.setWait('');
  assert.equal(r.field.area.value, 'words');
  r.w.pass(600);
  await answer(r);
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(sent(r), [], 'no Enter alone after the picker closes: only Sam\'s own press after it sends');
  assert.equal(r.field.busy(), false);
  r.field.stop();
  click(r.compose.send);
  await answer(r);
  assert.deepEqual(sent(r), []);
});

test('with an empty draft and Claude Code\'s own words in its line, the send arrow sends Enter alone, so they go', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('"D:/work/kitchen.jpg" ');
  r.w.pass(150);
  assert.equal(r.compose.send.hidden, false, 'shown for Claude Code\'s own words');
  click(r.compose.send);
  await settle();
  assert.deepEqual(sent(r), ['\r']);
});

// ---------- Claude Code's own words ----------

test('Claude Code\'s own words show in the box after 150 ms, not 149, and go 150 ms after they leave its line', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('"D:/work/kitchen.jpg" ');
  r.w.pass(149);
  assert.equal(ownText(r), '');
  r.w.pass(1);
  assert.equal(ownText(r), '"D:/work/kitchen.jpg" ');
  assert.equal(r.compose.el.getAttribute('data-shape'), 'stack');
  r.show('');
  r.w.pass(149);
  assert.equal(ownText(r), '"D:/work/kitchen.jpg" ');
  r.w.pass(1);
  assert.equal(ownText(r), '');
  assert.equal(r.compose.el.getAttribute('data-shape'), 'row');
});

test('a repaint flicker never shows: words gone for less than 150 ms stay, and words there for less than 150 ms never show', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('typed on the computer');
  r.w.pass(100);
  r.show('');
  r.w.pass(100);
  assert.equal(ownText(r), '');
  r.show('typed on the computer');
  r.w.pass(150);
  r.show('', { box: null });
  r.w.pass(100);
  r.show('typed on the computer more');
  assert.equal(ownText(r), 'typed on the computer more', 'still there: the words follow at once');
  r.w.pass(1000);
  assert.equal(ownText(r), 'typed on the computer more');
});

test('a message the main orb queued (in the line about 600 ms) does show, and goes once Claude Code takes it', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('Check the tax table next.');
  r.w.pass(150);
  assert.equal(ownText(r), 'Check the tax table next.');
  r.w.pass(450);
  r.show('');
  r.w.pass(150);
  assert.equal(ownText(r), '');
});

test('with Claude Code\'s ! mark the grey line starts "! "; written as text only, a tag stays literal', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('ls -la', { mark: '!' });
  r.w.pass(150);
  assert.equal(ownText(r), '! ls -la');
  r.show('<b>bold</b>');
  assert.equal(ownText(r), '<b>bold</b>');
  assert.equal(r.compose.el.querySelector('.term-compose-own-words').innerHTML, '');
});

test('bash mode with an empty line, read from the real ! screen, shows as a grey "!" in the box (stacked, send shown), so a draft is never run as a shell command unseen', async () => {
  const boxMod = require('../web/phone-term-box.js');
  const { rowsOf } = require('./fixtures/phone/cc-2.1.358-screens');
  const real = boxMod.inputBoxOf(rowsOf('bang'));
  assert.deepEqual([real.mark, real.words], ['!', '']);
  const r = fieldRig({ screen: LINE_SCREEN });
  const read = { box: real, menu: null, gap: boxMod.gapOf({ rows: rowsOf('bang'), box: real, cursor: { x: 2, y: 30 } }), cropped: true };
  r.field.refresh(read);
  r.w.pass(149);
  assert.equal(ownText(r), '');
  r.w.pass(1);
  assert.equal(ownText(r), '!', 'Claude Code\'s bash mode shows');
  assert.deepEqual([r.compose.el.getAttribute('data-shape'), r.compose.send.hidden], ['stack', false]);
  type(r.field.area, '/model');
  assert.deepEqual(sent(r), [], 'in bash mode a / is a draft, never mirrored as a command');
  type(r.field.area, 'remove the old rooms');
  key(r.field.area, 'Enter');
  await answer(r);
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('remove the old rooms'), '\r'], 'pasted with no gap after the mark, under the grey "!" Sam saw');
});

test('the field\'s own ! (live) never shows as Claude Code\'s bash mode; once it is gone (Backspace leaves bash mode) nothing shows', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '!');
  assert.deepEqual(sent(r), ['!']);
  r.field.refresh(readOf('', { mark: '!' }));
  r.w.pass(2000);
  assert.equal(ownText(r), '', 'live: the mark is the field\'s own');
  type(r.field.area, '');
  r.field.refresh(readOf(''));
  r.w.pass(2000);
  assert.equal(ownText(r), '');
});

test('while they show, the words\' aria-describedby points at the hidden sentence; gone, it is taken away', () => {
  const r = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o4' } });
  r.show('a path ');
  r.w.pass(150);
  assert.equal(r.field.area.getAttribute('aria-describedby'), 'term-own-o4');
  assert.equal(r.doc.body.querySelector('.vh').textContent, 'These words are in Claude Code\'s line already, and Return sends them with yours.');
  r.show('');
  r.w.pass(150);
  assert.equal(r.field.area.hasAttribute('aria-describedby'), false);
});

test('the field\'s own sent words never show as Claude Code\'s own: not while sending, nor until 1000 ms after its Enter\'s answer', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'Check the tax table next.');
  key(r.field.area, 'Enter');
  r.show('Check the tax table next.');
  await answer(r);
  r.w.pass(600);
  await settle();
  r.w.pass(500);
  assert.equal(ownText(r), '', 'sending');
  await answer(r);
  r.show('Check the tax table next.');
  r.w.pass(999);
  assert.equal(ownText(r), '', 'quiet for 1000 ms after the Enter\'s answer');
  r.show('');
  r.w.pass(2000);
  assert.equal(ownText(r), '', 'Claude Code took it: nothing to show');
});

test('live mode\'s own mirror never shows as Claude Code\'s words: not while live, and quiet 1000 ms after leaving it', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/mo');
  r.show('/mo');
  r.w.pass(500);
  assert.equal(ownText(r), '', 'live');
  type(r.field.area, '', { inputType: 'deleteContentBackward' });
  r.show('/mo');
  r.w.pass(999);
  assert.equal(ownText(r), '', 'quiet after the live key that left live mode');
  r.show('');
  r.w.pass(1000);
  assert.equal(ownText(r), '');
  await answer(r);
});

test('a slash tap is a live key: quiet 1000 ms after it too', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/m');
  r.show('/m', { menu: MENU_ABOVE });
  assert.equal(r.field.tapRow(25), true);
  r.field.area.value = '';
  r.field.area.dispatchEvent(Object.assign(new FakeEvent('input', { bubbles: true }), { inputType: 'deleteContentBackward' }));
  r.w.pass(500);
  r.show('/model ');
  r.w.pass(400);
  assert.equal(ownText(r), '');
});

test('Backspace on an empty box sends DEL and is no live key: the next read shrinks the grey line as it comes', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('"D:/a.jpg" ');
  r.w.pass(150);
  key(r.field.area, 'Backspace');
  r.show('"D:/a.jpg"');
  assert.equal(ownText(r), '"D:/a.jpg"');
  await answer(r);
  assert.deepEqual(sent(r), ['\x7f']);
});

// ---------- the gap ----------

test('Return with Claude Code\'s own words in its line pastes the gap and the draft: no gap after a trailing space, one after a word', async () => {
  const path = fieldRig({ screen: LINE_SCREEN });
  path.show('"D:/work/kitchen.jpg" ');
  type(path.field.area, 'and this');
  key(path.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(path), [PASTE('and this')], 'the + path ends in a space');
  const typed = fieldRig({ screen: LINE_SCREEN });
  typed.show('words typed on the computer');
  type(typed.field.area, 'and this');
  key(typed.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(typed), [PASTE(' and this')]);
  const spaced = fieldRig({ screen: LINE_SCREEN });
  spaced.show('words typed on the computer');
  type(spaced.field.area, ' and this');
  key(spaced.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(spaced), [PASTE(' and this')], 'a draft that starts with white space gets no second one');
  const none = fieldRig({ screen: LINE_SCREEN });
  none.show('', { gap: ' ' });
  type(none.field.area, 'and this');
  key(none.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(none), [PASTE('and this')], 'no words of its own: no gap');
});

test('the gap is a space or nothing, whatever the read says', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('words', { gap: '\x1b[201~\r' });
  type(r.field.area, 'next');
  key(r.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(r), [PASTE('next')]);
});

test('a refused paste puts back only the draft, never the gap', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.show('typed on the computer');
  type(r.field.area, 'and this');
  key(r.field.area, 'Enter');
  await answer(r, 409);
  assert.equal(r.field.area.value, 'and this');
});

// ---------- slash taps ----------

test('tapRow: in live mode a tap on a menu row above the box sets /<name> and mirrors it; the row\'s continuation picks it too', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/mo');
  r.show('/mo', { menu: MENU_ABOVE });
  assert.equal(r.field.tapRow(26), true, 'the description\'s wrapped row');
  await answer(r);
  assert.equal(r.field.area.value, '/model ');
  assert.equal(sent(r).join(''), '/mo' + 'del ');
  assert.equal(r.field.tapRow(27), true);
  await answer(r);
  assert.equal(r.field.area.value, '/mobile ');
});

test('tapRow refuses a row with no item, an item that cannot be tapped, a draft, and a field with no text layer', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/m');
  r.show('/m', { menu: MENU_ABOVE });
  assert.equal(r.field.tapRow(24), false, 'no name: cannot be tapped');
  assert.equal(r.field.tapRow(29), false, 'no item');
  assert.equal(r.field.tapRow(2.5), false);
  const draft = fieldRig({ screen: LINE_SCREEN });
  draft.show('', { menu: MENU_ABOVE });
  assert.equal(draft.field.tapRow(25), false, 'only in live mode');
  const bare = fieldRig({ screen: LINE_SCREEN, field: { text: null } });
  type(bare.field.area, '/m');
  bare.show('/m', { menu: MENU_ABOVE });
  assert.equal(bare.field.tapRow(25), false, 'no text layer: no row taps');
});

test('tapRow below the box (the older shape) picks the same way', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/m');
  r.show('/m', { menu: MENU_BELOW });
  assert.equal(r.field.tapRow(10), true);
  await answer(r);
  assert.equal(r.field.area.value, '/mcp ');
});

test('the older shape\'s commands show as a list above the box in live mode only, and a tap on one picks it', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const menu = r.compose.el.querySelector('.term-compose-menu');
  r.show('', { menu: MENU_BELOW });
  assert.equal(menu.hidden, true, 'a draft: no list');
  type(r.field.area, '/m');
  r.show('/m', { menu: MENU_BELOW });
  assert.equal(menu.hidden, false);
  assert.deepEqual(menu.querySelectorAll('.term-compose-cmd').map(c => c.children[0].textContent), ['/model', '/mcp']);
  click(menu.querySelectorAll('.term-compose-cmd')[1]);
  await answer(r);
  assert.equal(r.field.area.value, '/mcp ');
  assert.equal(sent(r).join(''), '/m' + 'cp ');
  r.show('/mcp ', { menu: MENU_ABOVE });
  assert.equal(menu.hidden, true, 'a menu above the box shows in the terminal itself');
  r.show('/m', { menu: MENU_BELOW, cropped: false });
  assert.equal(menu.hidden, true, 'not cropped: its rows show in the terminal');
  key(r.field.area, 'Enter');
  r.show('', { menu: MENU_BELOW });
  assert.equal(menu.hidden, true, 'out of live mode: gone');
});

test('tapName picks only a name in the current list below the box, matching a command, in live mode', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/m');
  r.show('/m', { menu: MENU_BELOW });
  assert.equal(r.field.tapName('/mobile'), false, 'not in the list');
  assert.equal(r.field.tapName(`/m${'x'.repeat(45)}`), false, 'past the command\'s length');
  assert.equal(r.field.tapName('/mo$del'), false);
  assert.equal(r.field.tapName('model'), true, 'with or without its slash');
  await answer(r);
  assert.equal(r.field.area.value, '/model ');
  r.show('/model ', { menu: MENU_ABOVE });
  assert.equal(r.field.tapName('/mobile'), false, 'above the box: rows are tapped, not names');
  const draft = fieldRig({ screen: LINE_SCREEN });
  draft.show('', { menu: MENU_BELOW });
  assert.equal(draft.field.tapName('/model'), false, 'only live');
});

// ---------- steady, waits and reads ----------

test('steady(): a still draft; not while live, in a wait, sending, or in the quiet second after', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  assert.equal(r.field.steady(), true);
  type(r.field.area, 'draft words');
  assert.equal(r.field.steady(), true, 'a draft is steady');
  r.field.setWait('keys');
  assert.equal(r.field.steady(), false);
  r.field.setWait('');
  key(r.field.area, 'Enter');
  assert.equal(r.field.steady(), false, 'sending');
  await answer(r);
  r.w.pass(600);
  await answer(r);
  assert.equal(r.field.steady(), false, 'the quiet second');
  r.w.pass(1000);
  assert.equal(r.field.steady(), true);
  type(r.field.area, '/m');
  assert.equal(r.field.steady(), false, 'live');
});

test('a key wait freezes and dims the box with the draft set aside as its mirror; when it ends the draft comes back and the box refits', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.focus();
  type(r.field.area, 'price the drying');
  r.field.setWait('picker');
  const held = r.compose.el.querySelector('.term-compose-held');
  assert.equal(r.compose.el.classList.contains('is-waiting'), true);
  assert.deepEqual([held.hidden, held.textContent, r.field.area.value], [false, 'price the drying', '']);
  assert.equal(r.compose.el.getAttribute('data-shape'), 'stack', 'its shape frozen');
  assert.equal(r.compose.attach.disabled, true);
  assert.equal(r.doc.activeElement, r.field.area);
  r.field.setWait('');
  assert.equal(r.compose.el.classList.contains('is-waiting'), false);
  assert.deepEqual([held.hidden, r.field.area.value, r.compose.attach.disabled], [true, 'price the drying', false]);
});

test('Claude Code\'s own words do not move the box during a key wait; they are looked at again when it ends', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.setWait('keys');
  r.show('typed on the computer');
  r.w.pass(500);
  assert.equal(ownText(r), '');
  assert.equal(r.compose.el.getAttribute('data-shape'), 'row');
  r.field.setWait('');
  r.w.pass(150);
  assert.equal(ownText(r), 'typed on the computer');
});

test('a null read changes nothing it should not: the draft, live mode and what was sent stay; the grey line goes after 150 ms', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/mo');
  await answer(r);
  const before = sent(r).slice();
  r.field.refresh(null);
  r.field.refresh(undefined);
  r.field.refresh({ box: 'nonsense', menu: { where: 'sideways', items: 'x' }, gap: 7 });
  await answer(r);
  assert.equal(r.field.area.value, '/mo');
  assert.deepEqual(sent(r), before);
  assert.equal(r.field.words(), '', 'still live');
  const words = fieldRig({ screen: LINE_SCREEN });
  words.show('a path ');
  words.w.pass(150);
  words.field.refresh(null);
  words.w.pass(150);
  assert.equal(ownText(words), '');
});

test('a field with no text layer types, sends, and holds Claude Code\'s own words just the same', async () => {
  const r = fieldRig({ screen: LINE_SCREEN, field: { text: null } });
  r.show('typed on the computer');
  r.w.pass(150);
  assert.equal(ownText(r), 'typed on the computer');
  type(r.field.area, 'and send');
  key(r.field.area, 'Enter');
  await answer(r);
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(sent(r), [PASTE(' and send'), '\r']);
});

test('after a send the terminal follows its newest line again', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  Array.from({ length: 30 }, (_, i) => `old ${i}`).forEach(l => r.term.print(l, { quiet: true }));
  r.layer.update();
  r.w.frame();
  r.layer.scrollToLine(2);
  type(r.field.area, 'go');
  key(r.field.area, 'Enter');
  r.w.frame();
  assert.equal(r.layer.scrollTop(), r.term.buffer.active.baseY * 15);
  await answer(r);
});

test('readOf in the rig hands the field exactly the C3 shape', () => {
  const read = readOf('x');
  assert.deepEqual(Object.keys(read), ['box', 'menu', 'gap', 'cropped']);
  assert.equal(read.gap, ' ');
});

test('a key wait already up when the field is made freezes and dims the box from the start', () => {
  const r = fieldRig({ screen: LINE_SCREEN, field: { waits: () => 'picker' } });
  assert.equal(r.compose.el.classList.contains('is-waiting'), true);
  assert.equal(r.compose.attach.disabled, true);
  r.field.setWait('');
  assert.equal(r.compose.el.classList.contains('is-waiting'), false);
});

test('words typed in the box before the field was made, with a key wait already up, are set aside as the mirror and come back when it ends', () => {
  const r = fieldRig({ screen: LINE_SCREEN, make: false });
  r.compose.area.value = 'typed before xterm loaded';
  const f = r.fieldMod.createTermField({ win: r.w.win, doc: r.doc, compose: r.compose, term: r.term, text: r.layer, keys: r.keys, sender: r.sender, waits: () => 'keys' });
  try {
    const held = r.compose.el.querySelector('.term-compose-held');
    assert.deepEqual([held.hidden, held.textContent, r.compose.area.value], [false, 'typed before xterm loaded', '']);
    assert.equal(f.words(), 'typed before xterm loaded', 'kept if the view stops now');
    f.setWait('');
    assert.equal(r.compose.area.value, 'typed before xterm loaded');
  } finally { f.stop(); }
});

test('the mic\'s words never move the terminal, even when they start a slash command and the box goes live', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  Array.from({ length: 30 }, (_, i) => `old ${i}`).forEach(l => r.term.print(l, { quiet: true }));
  r.layer.update();
  r.w.frame();
  r.layer.scrollToLine(2);
  r.w.frame();
  const top = r.layer.scrollTop();
  r.field.insert('/model');
  r.w.frame();
  await answer(r);
  assert.equal(sent(r).join(''), '/model', 'live: mirrored into Claude Code\'s line');
  assert.equal(r.layer.scrollTop(), top, 'the terminal stays where Sam was reading');
  type(r.field.area, '', { inputType: 'deleteContentBackward' });
  await answer(r);
  type(r.field.area, '/mo');
  r.w.frame();
  assert.equal(r.layer.scrollTop(), r.term.buffer.active.baseY * 15, 'his own typing into live mode still brings it back to the newest line');
  await answer(r);
});

test('a row taken from outside the screen (a negative row) never picks, even against an item read with no rows', () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '/m');
  r.show('/m', { menu: { where: 'above', items: [{ name: '/model', first: 'x', last: null, selected: true, say: 'bad rows' }] } });
  assert.equal(r.field.tapRow(-1), false);
});
