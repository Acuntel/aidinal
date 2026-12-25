'use strict';
// Words stay on the phone until Return (PZ decisions 4, 5 and 7, kept by TC in Covort's own box: web/phone-term-field.js
// on web/phone-term-compose.js): Return sends the draft as one bracketed paste alone, then Enter alone 600 ms after its
// answer, held while a key wait is up or unknown; an empty Return sends Enter; a second Return waits its turn; a
// refused paste puts the words back, a refused Enter says so; Backspace in an empty box deletes in Claude Code's line;
// a send outlives its view for up to 10 s; during a key wait single keys go straight in after its first 800 ms, and
// several characters with no key are dropped (or, at a sign-in, sent clean); the field's own sent words never show as
// Claude Code's own. Run under Node on the made-up frame of test/fixtures/phone/pz-term-fakes.js (Covort's box at its
// foot) with a clock moved by hand.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fieldRig, key, type, settle, LINE_SCREEN } = require('./fixtures/phone/pz-term-fakes');
const { stopAll } = require('./fixtures/phone/pz-term-fakes');

test.afterEach(stopAll);

const PASTE = w => `\x1b[200~${w}\x1b[201~`;
const sent = r => r.keyPosts().map(p => p.body.d);
// Answers the posts on their way, one round at a time.
async function answer(r, status = 200) { await settle(); r.w.posts.filter(p => !p.done).forEach(p => { p.done = true; p.answer(status); }); await settle(); }

test('Return with words: the field clears at once, one paste goes alone, then Enter alone 600 ms after its answer; busy until the Enter\'s answer', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const area = r.field.area;
  type(area, 'Price the drying\nfrom the photos');
  const ret = key(area, 'Enter');
  assert.equal(ret.defaultPrevented, true);
  assert.equal(area.value, '', 'cleared at once');
  assert.equal(r.field.busy(), true);
  assert.equal(r.fieldMod.busy(), true, 'the module is busy while any field sends');
  await settle();
  assert.deepEqual(sent(r), [PASTE('Price the drying\nfrom the photos')], 'one paste, its new line inside it');
  await answer(r);
  r.w.pass(599);
  await settle();
  assert.equal(sent(r).length, 1, 'not yet');
  r.w.pass(1);
  await settle();
  assert.deepEqual(sent(r), [PASTE('Price the drying\nfrom the photos'), '\r'], 'Enter alone, never merged into the paste');
  assert.equal(r.field.busy(), true, 'busy until the Enter\'s answer');
  await answer(r);
  assert.equal(r.field.busy(), false);
  assert.equal(r.fieldMod.busy(), false);
});

test('a key wait raised between the paste\'s answer and the 600 ms holds the Enter until 600 ms after it ends', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'fix the tax');
  key(r.field.area, 'Enter');
  await answer(r);
  r.w.pass(300);
  r.field.setWait('picker');
  r.w.pass(300);
  await settle();
  assert.equal(sent(r).length, 1, 'held: it never answers a dialog');
  r.w.pass(5000);
  r.field.setWait('keys');
  r.w.pass(5000);
  await settle();
  assert.equal(sent(r).length, 1, 'still held, looked at again on every wait change');
  r.field.setWait('');
  r.w.pass(599);
  await settle();
  assert.equal(sent(r).length, 1);
  r.w.pass(1);
  await settle();
  assert.deepEqual(sent(r).slice(1), ['\r']);
});

test('Return with an empty field (spaces alone count as empty) sends Enter alone at once, so whatever Claude Code\'s line holds goes', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, '   ');
  key(r.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(r), ['\r']);
  assert.equal(r.field.busy(), true);
  await answer(r);
  assert.equal(r.field.busy(), false);
});

test('a second Return while a send is going queues its words: their paste goes after the first Enter\'s answer', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'first');
  key(r.field.area, 'Enter');
  type(r.field.area, 'second');
  key(r.field.area, 'Enter');
  await answer(r);
  r.w.pass(600);
  await settle();
  assert.deepEqual(sent(r), [PASTE('first'), '\r']);
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('first'), '\r', PASTE('second')], 'after the first Enter\'s answer');
  await answer(r);
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('first'), '\r', PASTE('second'), '\r']);
  assert.equal(r.field.busy(), false);
});

test('a refused paste puts the words back in front of anything typed since, and says so', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'price the drying');
  key(r.field.area, 'Enter');
  type(r.field.area, 'and the fans');
  await answer(r, 409);
  assert.equal(r.field.area.value, 'price the drying and the fans');
  assert.deepEqual(r.said, ['The words did not reach the computer, so they are back in the box. Press Return to try again.']);
  assert.equal(r.field.busy(), false);
  r.w.pass(1000);
  await settle();
  assert.equal(sent(r).length, 1, 'no Enter after a refused paste');
});

test('a refused Enter says the words are in the terminal\'s line but were not sent; the next send clears it', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'go');
  key(r.field.area, 'Enter');
  await answer(r);
  r.w.pass(600);
  await answer(r, 500);
  assert.deepEqual(r.said, ['The words are in the terminal\'s line but were not sent. Press Return to send them.']);
  assert.equal(r.field.busy(), false);
  key(r.field.area, 'Enter');
  await answer(r);
  assert.deepEqual(r.said.slice(1), [''], 'sent: the line goes');
});

test('Backspace in an empty field sends DEL, so Claude Code\'s own words can be removed; with words it edits the field', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const del = key(r.field.area, 'Backspace');
  assert.equal(del.defaultPrevented, true);
  type(r.field.area, 'ab');
  const edit = key(r.field.area, 'Backspace');
  assert.equal(edit.defaultPrevented, false);
  await answer(r);
  assert.deepEqual(sent(r), ['\x7f']);
});

test('Shift+Return adds a new line to the draft, and Return while composing sends nothing', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'one');
  assert.equal(key(r.field.area, 'Enter', { shiftKey: true }).defaultPrevented, false);
  assert.equal(key(r.field.area, 'Enter', { isComposing: true }).defaultPrevented, false);
  assert.equal(key(r.field.area, 'Enter', { keyCode: 229 }).defaultPrevented, false);
  await answer(r);
  assert.deepEqual(sent(r), []);
  assert.equal(r.field.area.value, 'one');
});

test('finish within the 600 ms: the field leaves the page, the Enter still goes, and the module is busy until its answer', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'go now');
  key(r.field.area, 'Enter');
  await answer(r);
  let ended = false;
  r.field.finish().then(() => { ended = true; });
  assert.equal(r.field.el.parentNode, null, 'off the page at once');
  assert.equal(r.fieldMod.busy(), true);
  r.w.pass(600);
  await settle();
  assert.deepEqual(sent(r), [PASTE('go now'), '\r']);
  assert.equal(ended, false);
  await answer(r);
  assert.equal(ended, true);
  assert.equal(r.fieldMod.busy(), false);
});

test('finish with a key wait still up after 10 s: the Enter is not sent, and the module lets go', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'stays in the line');
  key(r.field.area, 'Enter');
  await answer(r);
  r.field.setWait('picker');
  let ended = false;
  r.field.finish().then(() => { ended = true; });
  r.w.pass(9999);
  await settle();
  assert.equal(r.fieldMod.busy(), true);
  r.w.pass(1);
  await settle();
  assert.equal(ended, true);
  assert.equal(r.fieldMod.busy(), false);
  r.field.setWait('');
  r.w.pass(2000);
  await settle();
  assert.deepEqual(sent(r), [PASTE('stays in the line')], 'no Enter: the words stay in Claude Code\'s line');
  const idle = fieldRig({ screen: LINE_SCREEN });
  let done = false;
  await idle.field.finish().then(() => { done = true; });
  assert.equal(done, true, 'nothing pending: it ends at once');
});

test('stop with a send pending drops it at once', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'gone');
  key(r.field.area, 'Enter');
  r.field.stop();
  assert.equal(r.fieldMod.busy(), false);
  await answer(r);
  r.w.pass(600);
  await settle();
  assert.deepEqual(sent(r), [PASTE('gone')]);
});

test('during a key wait single keys go straight in from keydown, after its first 800 ms; the field empties again', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.setWait('picker');
  const early = key(r.field.area, 'Enter');
  assert.equal(early.defaultPrevented, true, 'a Return meant for the draft never answers a dialog that just appeared');
  key(r.field.area, '2');
  r.w.pass(800);
  key(r.field.area, '2');
  key(r.field.area, 'y');
  key(r.field.area, 'Backspace');
  key(r.field.area, 'Enter');
  key(r.field.area, 'Escape');
  await answer(r);
  await answer(r);
  assert.equal(sent(r).join(''), '2y\x7f\r\x1b');
  assert.equal(r.field.area.value, '');
});

test('several characters with no key during a keys or picker wait are dropped; at a sign-in they go clean, never with an Enter', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  r.field.setWait('keys');
  r.w.pass(900);
  type(r.field.area, 'predicted word', { inputType: 'insertReplacementText' });
  assert.equal(r.field.area.value, '');
  r.field.setWait('auth');
  r.w.pass(900);
  type(r.field.area, 'abc-123\n\x1b[201~', { inputType: 'insertFromPaste' });
  assert.equal(r.field.area.value, '');
  await answer(r);
  assert.deepEqual(sent(r), ['abc-123[201~'], 'control characters and new lines taken out');
  r.field.setWait('picker');
  type(r.field.area, 'x');
  r.w.pass(900);
  type(r.field.area, '3');
  await answer(r);
  assert.deepEqual(sent(r).slice(1), ['3'], 'one character with no key is a key, once the first 800 ms passed');
});

test('the field\'s own sent words never show as Claude Code\'s own: Claude Code\'s line holding them stays out of the box until 1000 ms after its Enter\'s answer', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  const own = () => r.compose.el.querySelector('.term-compose-own');
  type(r.field.area, 'Check the tax table next.');
  key(r.field.area, 'Enter');
  r.show('Check the tax table next.');
  await answer(r);
  r.w.pass(600);
  r.show('Check the tax table next.');
  r.w.pass(1000);
  await answer(r);
  r.show('Check the tax table next.');
  r.w.pass(900);
  assert.equal(own().hidden, true, 'quiet until 1000 ms after its Enter\'s answer');
  assert.equal(r.compose.el.getAttribute('data-shape'), 'row', 'the box never stacks for them');
});

// ---------- fixes from the PZ review: a refusal that comes after the view stopped ----------

test('finish, then the paste refused: the words wait in the page for the next field of that orb, which puts them back and says so', async () => {
  const r = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o7' } });
  type(r.field.area, 'price the drying');
  key(r.field.area, 'Enter');
  key(r.field.area, 'Enter');
  let ended = false;
  r.field.finish().then(() => { ended = true; });
  await answer(r, 500);
  assert.equal(ended, true, 'the stopped view lets go');
  assert.deepEqual(r.said, [], 'nothing said on a view that is gone');
  assert.equal(r.fieldMod.busy(), true, 'the words wait for a home: no reload under them');
  const other = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o8' } });
  assert.equal(other.field.area.value, '', 'another orb\'s field takes nothing');
  const next = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o7' } });
  assert.equal(next.field.area.value, 'price the drying');
  assert.deepEqual(next.said, [r.fieldMod.WORDS.back]);
  assert.equal(r.fieldMod.busy(), false);
  await next.answerAll();
  assert.equal(next.keyPosts().length, 0, 'into the field, never into Claude Code');
  assert.equal(fieldRig({ screen: LINE_SCREEN, field: { orb: 'o7' } }).field.area.value, '', 'taken once');
});

test('a field of that orb already open takes the refused words at once, in front of its draft, or of the draft a key wait set aside', async () => {
  const r = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o9' } });
  type(r.field.area, 'first words');
  key(r.field.area, 'Enter');
  r.field.finish();
  const open = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o9' } });
  type(open.field.area, 'typed since');
  await answer(r, 409);
  assert.equal(open.field.area.value, 'first words typed since');
  assert.deepEqual(open.said, [r.fieldMod.WORDS.back]);
  assert.equal(r.fieldMod.busy(), false);
  const again = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o9' } });
  type(again.field.area, 'second');
  key(again.field.area, 'Enter');
  again.field.finish();
  open.field.setWait('picker');
  await answer(again, 500);
  assert.equal(open.field.area.value, '', 'veiled during the wait');
  assert.equal(open.field.words(), 'second first words typed since');
  open.field.setWait('');
  assert.equal(open.field.area.value, 'second first words typed since');
});

test('finish, then the Enter refused: the next field of that orb says the words are in the terminal\'s line, with nothing put back', async () => {
  const r = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o10' } });
  type(r.field.area, 'go');
  key(r.field.area, 'Enter');
  await answer(r);
  r.field.finish();
  r.w.pass(600);
  await answer(r, 500);
  assert.equal(r.fieldMod.busy(), false, 'no words wait: nothing to hold a reload for');
  const next = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o10' } });
  assert.equal(next.field.area.value, '');
  assert.deepEqual(next.said, [r.fieldMod.WORDS.notSent]);
});

test('refused words never go into live mode\'s mirrored line: they wait, and come in once Return ends live mode', async () => {
  const open = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o11' } });
  type(open.field.area, '/mo');
  await answer(open);
  const r = fieldRig({ screen: LINE_SCREEN, field: { orb: 'o11' } });
  type(r.field.area, 'words to keep');
  key(r.field.area, 'Enter');
  r.field.finish();
  await answer(r, 500);
  assert.equal(open.field.area.value, '/mo', 'the mirrored line is left alone');
  assert.equal(r.fieldMod.busy(), true, 'the words wait');
  key(open.field.area, 'Enter');
  assert.equal(open.field.area.value, 'words to keep', 'live mode ended: they come in');
  assert.deepEqual(open.said, [r.fieldMod.WORDS.back]);
  await answer(open);
  assert.deepEqual(sent(open), ['/mo', '\r'], 'only the slash command and its Enter went');
  assert.equal(r.fieldMod.busy(), false);
});

test('a slash command typed while the field\'s own send is going waits for its Enter, then goes live; the words just sent never hold it back', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'hello');
  key(r.field.area, 'Enter');
  await answer(r);
  r.term.set(7, '\u276f hello');
  r.layer.update();
  r.w.frame();
  type(r.field.area, '/mo');
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('hello')], 'never typed between the paste and its Enter');
  r.w.pass(600);
  await settle();
  assert.deepEqual(sent(r), [PASTE('hello'), '\r']);
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('hello'), '\r', '/mo'], 'the Enter answered: the person\'s command goes in');
  type(r.field.area, '/mod');
  await answer(r);
  assert.deepEqual(sent(r).slice(3), ['d'], 'and is live from then on');
});

test('right after a send, Claude Code\'s line still showing the sent words never keeps a slash command from going live', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'hello');
  key(r.field.area, 'Enter');
  await answer(r);
  r.w.pass(600);
  await answer(r);
  r.term.set(7, '\u276f hello');
  r.layer.update();
  r.w.frame();
  type(r.field.area, '/m');
  await answer(r);
  assert.deepEqual(sent(r), [PASTE('hello'), '\r', '/m']);
});

test('a slash command typed during a send that is then refused stays a draft behind the words put back', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  type(r.field.area, 'hello');
  key(r.field.area, 'Enter');
  type(r.field.area, '/mo');
  await answer(r, 409);
  r.w.pass(2000);
  await answer(r);
  assert.equal(r.field.area.value, 'hello /mo');
  assert.deepEqual(sent(r), [PASTE('hello')]);
});

// ---------- fixes from the PZ final review: an Enter that is not Sam's Return, and a wait nobody has said ----------

test('a line break with no Return during a keys or picker wait (iOS dictation saying new line) sends no Enter; nor at a sign-in', async () => {
  const r = fieldRig({ screen: LINE_SCREEN });
  for (const wait of ['keys', 'picker', 'auth']) {
    r.field.setWait(wait);
    r.w.pass(900);
    type(r.field.area, '\n', { inputType: 'insertLineBreak' });
    assert.equal(r.field.area.value, '', `${wait}: the field empties`);
    type(r.field.area, '\n', { inputType: 'insertParagraph' });
    assert.equal(r.field.area.value, '');
    r.field.setWait('');
  }
  await answer(r);
  assert.deepEqual(sent(r), [], 'no Enter: only Sam\'s own Return answers a dialog');
  r.field.setWait('picker');
  r.w.pass(900);
  key(r.field.area, 'Enter');
  await answer(r);
  assert.deepEqual(sent(r), ['\r'], 'the Return key itself still answers it');
});

test('a wait nobody has said (the stream broke) holds the delayed Enter; it goes 600 ms after the computer says, never before', async () => {
  const k = { known: true };
  const r = fieldRig({ screen: LINE_SCREEN, field: { known: () => k.known } });
  type(r.field.area, 'price the drying');
  key(r.field.area, 'Enter');
  await answer(r);
  k.known = false;
  r.w.pass(600);
  await settle();
  assert.deepEqual(sent(r), [PASTE('price the drying')], 'paste answered, stream error, 600 ms: no Enter');
  r.w.pass(5000);
  r.field.setWait('');
  await settle();
  assert.equal(sent(r).length, 1, 'a wait ending while still unknown releases nothing');
  k.known = true;
  r.field.told();
  r.w.pass(599);
  await settle();
  assert.equal(sent(r).length, 1);
  r.w.pass(1);
  await settle();
  assert.deepEqual(sent(r), [PASTE('price the drying'), '\r'], 'the computer said: Enter alone 600 ms later');
  await answer(r);
  assert.equal(r.field.busy(), false);
});

test('an empty Return while the wait is unknown is held too, and the computer saying a wait keeps it held until that wait ends', async () => {
  const k = { known: false };
  const r = fieldRig({ screen: LINE_SCREEN, field: { known: () => k.known } });
  key(r.field.area, 'Enter');
  await settle();
  assert.deepEqual(sent(r), [], 'held: nothing says no dialog is up');
  assert.equal(r.field.busy(), true);
  k.known = true;
  r.field.setWait('picker');
  r.field.told();
  r.w.pass(2000);
  await settle();
  assert.deepEqual(sent(r), [], 'a picker is up: still held');
  r.field.setWait('');
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(sent(r), ['\r']);
  assert.equal(r.field.busy(), false);
  r.field.told();
  r.w.pass(2000);
  await answer(r);
  assert.deepEqual(sent(r), ['\r'], 'told with nothing held sends nothing');
});
