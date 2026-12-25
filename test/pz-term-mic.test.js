'use strict';
// The mic keeps you exactly where you pressed it, and the terminal view with Covort's own typing line (PZ decisions 5,
// 11 to 14, web/phone-term.js with web/phone-term-field.js): a press anywhere in the dock never moves the focus while
// its click still comes; no new grid while a recording is on, and one asked for when it ends with no input event; a view
// taken out of the page goes back to the line it rested on; the mic's words land at the field's caret without moving
// anything or opening the keyboard; a tap on the terminal puts the focus in the field, never in xterm's box; a send
// outlives its view; its delayed Enter waits while a broken or emptied stream leaves the wait unknown, a stopped view's
// too; a fine pointer keeps xterm's own typing. Run under Node on the made-up page of
// test/fixtures/phone/pz-term-fakes.js; no microphone, nothing drawn or sent anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const field = require('../web/phone-term-field.js');
const { viewRig, stopViews, stopAll, pzDoc, pzWin, FakeEvent, key, type, settle, ROW, LAYOUT } = require('./fixtures/phone/pz-term-fakes');

test.afterEach(() => { stopViews(); stopAll(); });

const PASTE = w => `\x1b[200~${w}\x1b[201~`;
const press = (el, name) => { const e = new FakeEvent(name, { bubbles: true }); el.dispatchEvent(e); return e; };
async function answer(r, status = 200) { await settle(); r.w.posts.filter(p => !p.done).forEach(p => { p.done = true; p.answer(status); }); await settle(); }
// What web/phone-voice.js does with the words it wrote down: into its hidden box, then an input event.
const dictate = (r, words) => { const box = r.q('.term-voice-box'); box.value = words; box.dispatchEvent(new FakeEvent('input', { bubbles: true })); };

test('keepDock: a press anywhere in the dock (a button put there later included) never moves the focus, and its click still comes', () => {
  const doc = pzDoc(), dock = doc.createElement('div'), area = doc.createElement('textarea');
  doc.body.append(dock, area);
  const stop = field.keepDock(dock);
  const later = doc.createElement('button');
  dock.append(later);
  let clicked = 0;
  later.addEventListener('click', () => { clicked += 1; });
  assert.equal(press(later, 'pointerdown').defaultPrevented, true);
  assert.equal(press(later, 'mousedown').defaultPrevented, true);
  press(later, 'click');
  assert.equal(clicked, 1, 'the click still comes, so the microphone\'s permission and sound still start');
  assert.equal(press(area, 'pointerdown').defaultPrevented, false, 'the field is not in the dock: its presses are its own');
  stop();
  assert.equal(press(later, 'mousedown').defaultPrevented, false, 'stopped');
  assert.equal(typeof field.keepDock(null), 'function');
});

test('watchVoice: the end of a recording (voice-away taken off the box) is heard with no input event; a start is not an end', () => {
  const w = pzWin(), doc = pzDoc(), box = doc.createElement('textarea');
  let ended = 0;
  const stop = field.watchVoice(box, () => { ended += 1; }, w.win);
  box.classList.add('voice-away');
  w.mo.changed(box);
  assert.equal(ended, 0, 'recording');
  box.classList.remove('voice-away');
  w.mo.changed(box);
  assert.equal(ended, 1, 'ended or cancelled');
  stop();
  assert.equal(w.mo.made[0].on, false);
  assert.equal(typeof field.watchVoice(box, () => {}, {}), 'function', 'no MutationObserver: nothing to watch');
});

test('a touch screen gets the field: inside the terminal\'s view, outside its box and its text layer; xterm\'s box never takes the focus', async () => {
  const r = await viewRig();
  const el = r.q('.term-field');
  assert.ok(el, 'the field is there');
  assert.equal(r.v.el.classList.contains('has-field'), true);
  assert.equal(r.q('.term-box').contains(el), false);
  assert.equal(r.q('.term-text').contains(el), false);
  assert.deepEqual(r.q('.term-frame').children.map(c => c.className).slice(0, 3), ['term-box', 'term-field', 'term-dock']);
  r.tap(2);
  assert.equal(r.doc.activeElement, r.field, 'a tap on the terminal puts the focus in the field');
  assert.deepEqual(r.field.focusedWith, { preventScroll: true });
  assert.equal(r.t.focused, undefined, 'never xterm\'s own box');
  r.t.area.focus();
  r.t.area.dispatchEvent(new FakeEvent('focus'));
  assert.equal(r.doc.activeElement, r.field, 'a focus that lands in xterm\'s box goes to the field');
  assert.equal(r.t.area.getAttribute('tabindex'), '-1');
  key(r.field, 'g');
  type(r.field, 'git status');
  await answer(r);
  assert.equal(r.keyPosts().length, 0, 'drafting sends nothing');
  assert.equal(r.v.el.querySelector('.term-caret').classList.contains('is-on'), false, 'the drawn caret stays off: iOS draws the only one');
});

test('a fine pointer (a paired computer) gets no field: xterm\'s own typing, as before', async () => {
  const r = await viewRig({ coarse: false });
  assert.equal(r.q('.term-field'), null);
  assert.equal(r.v.el.classList.contains('has-field'), false);
  r.tap(2);
  assert.equal(r.t.focused, 1, 'xterm\'s own box takes the keyboard');
});

test('a tap on a choice during a key wait answers it and opens no keyboard; a tap on a slash menu row picks it', async () => {
  const r = await viewRig();
  [' Select model', '', '   1. Default (recommended)', ' \u276f 2. Opus', '   3. Sonnet', '', ' Enter to confirm \u00b7 Esc to exit'].forEach((l, i) => r.t.set(i + 1, l));
  r.sources[0].fire('wait', { wait: 'picker' });
  r.w.frame();
  r.tap(5);
  await answer(r);
  assert.deepEqual(r.keyPosts().map(p => p.body.d), ['\x1b[B\r']);
  assert.notEqual(r.doc.activeElement, r.field, 'a choice never opens the keyboard');
  assert.equal(r.q('.term-field').classList.contains('is-veiled'), true, 'veiled during the wait');
});

test('the mic\'s words land at the field\'s caret, followed by an input event, with no scroll and no focus', async () => {
  const r = await viewRig();
  type(r.field, 'price the drying');
  const top = r.v.el.querySelector('.term-text').scrollTop;
  dictate(r, 'from the photos');
  assert.equal(r.field.value, 'price the drying from the photos', 'not focused: at the end of the draft');
  assert.notEqual(r.doc.activeElement, r.field, 'no keyboard opens by itself');
  r.field.focus();
  r.field.setSelectionRange(5, 5);
  let heard = 0;
  r.field.addEventListener('input', () => { heard += 1; });
  dictate(r, 'all');
  assert.equal(r.field.value, 'price all the drying from the photos', 'at the caret it had at the press');
  assert.equal(heard, 1, 'heard as typing');
  assert.equal(r.v.el.querySelector('.term-text').scrollTop, top, 'the terminal never moves');
  await answer(r);
  assert.equal(r.keyPosts().length, 0, 'into the field, never into Claude Code');
});

test('the mic\'s words during a key wait are held, and go into the field when it ends, after the draft comes back', async () => {
  const r = await viewRig();
  type(r.field, 'draft');
  r.sources[0].fire('wait', { wait: 'keys' });
  dictate(r, 'said meanwhile');
  assert.equal(r.field.value, '');
  assert.equal(r.v.words(), 'draft said meanwhile', 'kept words: the draft, then the held voice words');
  r.sources[0].fire('wait', { wait: '' });
  assert.equal(r.field.value, 'draft said meanwhile');
  await answer(r);
  assert.equal(r.keyPosts().length, 0);
});

test('words kept from an older page go back into the field, never into Claude Code', async () => {
  const r = await viewRig({ line: 'git log --oneline' });
  r.w.pass(1000);
  await answer(r);
  assert.equal(r.field.value, 'git log --oneline');
  assert.equal(r.keyPosts().length, 0);
  assert.equal(r.v.words(), 'git log --oneline');
});

test('docked while the mic records, the field is veiled; over, recording changes nothing', async () => {
  const r = await viewRig({ screen: Array(10).fill('') });
  const el = r.q('.term-field'), box = r.q('.term-voice-box');
  r.w.pass(600);
  r.w.frame();
  assert.equal(el.getAttribute('data-place'), 'dock');
  box.classList.add('voice-away');
  r.w.mo.changed(box);
  r.w.frame();
  assert.equal(el.classList.contains('is-veiled'), true);
  box.classList.remove('voice-away');
  r.w.mo.changed(box);
  r.w.frame();
  assert.equal(el.classList.contains('is-veiled'), false);
  const over = await viewRig();
  over.q('.term-voice-box').classList.add('voice-away');
  over.w.mo.changed(over.q('.term-voice-box'));
  over.w.frame();
  assert.deepEqual([over.q('.term-field').getAttribute('data-place'), over.q('.term-field').classList.contains('is-veiled')], ['over', false]);
});

test('no new grid is claimed while a recording is on; its end asks for one with no input event', async () => {
  const r = await viewRig();
  const box = r.q('.term-box'), voice = r.q('.term-voice-box');
  box.clientWidth = 300; box.clientHeight = 400;
  r.v.fit();
  r.w.pass(200);
  await answer(r);
  const sizes = () => r.w.posts.filter(p => p.url.endsWith('/size')).length;
  const took = r.w.posts.filter(p => p.url.endsWith('/size')).at(-1).body;
  r.sources[0].fire('resize', { cols: took.cols, rows: took.rows });   // the computer took the phone's size
  const before = sizes();
  voice.classList.add('voice-away');
  r.w.mo.changed(voice);
  box.clientHeight = 200;   // the keyboard closed under the permission prompt, then opened again
  r.v.fit();
  r.w.pass(200);
  await answer(r);
  assert.equal(sizes(), before, 'held while it records');
  voice.classList.remove('voice-away');
  r.w.mo.changed(voice);
  r.w.pass(200);
  await answer(r);
  assert.equal(sizes(), before + 1, 'the recording ended: the waiting grid is asked');
});

test('a view taken out of the page and put back goes to the line it rested on, or the newest line when it followed', async () => {
  const r = await viewRig();
  const layer = r.q('.term-text');
  Array.from({ length: 30 }, (_, i) => `old ${i}`).forEach(l => r.t.print(l));
  r.w.frame();
  layer.scrollTop = 4 * ROW;
  layer.fire('scroll');
  r.v.el.remove();
  layer.scrollTop = 0;   // the browser forgot it
  r.v.mount(r.slot);
  assert.equal(layer.scrollTop, 4 * ROW, 'restored in the same task, before any frame');
  r.w.frame();
  assert.equal(r.t.buffer.active.viewportY, 4);
  r.v.el.querySelector('.term-text').scrollTop = r.t.buffer.active.baseY * ROW;
  layer.fire('scroll');
  r.v.el.remove();
  layer.scrollTop = 0;
  r.v.mount(r.slot);
  assert.equal(layer.scrollTop, r.t.buffer.active.baseY * ROW, 'following: the newest line');
});

test('Return then the view stops within 600 ms: the Enter still goes, the stream hears only waits, and busy holds until its answer', async () => {
  const r = await viewRig();
  type(r.field, 'go now');
  key(r.field, 'Enter');
  assert.equal(r.v.busy(), true);
  await answer(r);
  r.v.stop();
  assert.equal(r.sources[0].closed, false, 'its stream stays for the waits');
  assert.equal(field.busy(), true, 'a new shell does not reload under it');
  r.sources[0].fire('wait', { wait: 'picker' });
  r.w.pass(600);
  await settle();
  assert.deepEqual(r.keyPosts().map(p => p.body.d), [PASTE('go now')], 'held while the picker is up');
  r.sources[0].fire('wait', { wait: '' });
  r.w.pass(600);
  await settle();
  assert.deepEqual(r.keyPosts().map(p => p.body.d), [PASTE('go now'), '\r']);
  await answer(r);
  assert.equal(field.busy(), false);
  assert.equal(r.sources[0].closed, true, 'then its stream closes');
});

test('without the field, the mic\'s words paste as before and keep the follow state they had at the press', async () => {
  const r = await viewRig({ coarse: false });
  const layer = r.q('.term-text');
  Array.from({ length: 30 }, (_, i) => `old ${i}`).forEach(l => r.t.print(l));
  r.w.frame();
  layer.scrollTop = 4 * ROW;
  layer.fire('scroll');
  r.w.pass(400);
  dictate(r, 'quiet words');
  r.w.frame();
  await answer(r);
  assert.deepEqual(r.keyPosts().map(p => p.body.d), [PASTE('quiet words')]);
  assert.equal(layer.scrollTop, 4 * ROW, 'still where it was scrolled to');
  assert.equal(LAYOUT.frame.width > 0, true);
});

test('a tap on a slash menu row in live mode sets the field to that command, mirrors it and keeps the keyboard', async () => {
  const RULE = '\u2500'.repeat(40);
  const r = await viewRig({ screen: ['', '', '', RULE, '\u276f ', RULE, '', '', '', ''] });
  type(r.field, '/m');
  ['\u276f /m', RULE, '  /model      Set the AI model', '  /mcp        Manage MCP servers'].forEach((l, i) => r.t.set(4 + i, l));
  r.v.fit();
  r.w.frame();
  r.tap(6);
  await answer(r);
  await answer(r);
  assert.equal(r.field.value, '/model ');
  assert.equal(r.doc.activeElement, r.field);
  assert.equal(r.keyPosts().map(p => p.body.d).join(''), '/model ');
});

// ---------- fixes from the PZ review ----------

// A view scrolled up into its history: 30 lines of output, Claude Code's line on the screen below, the layer 4 rows down.
async function scrolledBack(o) {
  const r = await viewRig(o);
  const layer = r.q('.term-text');
  Array.from({ length: 30 }, (_, i) => `old ${i}`).forEach(l => r.t.print(l, { quiet: true }));
  (o && o.screen || require('./fixtures/phone/pz-term-fakes').LINE_SCREEN).forEach((l, i) => r.t.set(r.t.buffer.active.baseY + i, l));
  r.t.onWriteParsed.fire();
  r.w.frame();
  layer.scrollTop = 4 * ROW;
  layer.fire('scroll');
  r.w.frame();
  return { ...r, layer };
}

test('the mic\'s words never move a terminal scrolled up into its history, also when a key wait held them', async () => {
  const r = await scrolledBack();
  assert.equal(r.q('.term-field').classList.contains('is-veiled'), true, 'the field\'s row is out of view');
  type(r.field, 'price the drying');
  r.layer.scrollTop = 4 * ROW;
  r.layer.fire('scroll');
  r.w.frame();
  dictate(r, 'from the photos');
  r.w.frame();
  assert.equal(r.field.value, 'price the drying from the photos');
  assert.equal(r.layer.scrollTop, 4 * ROW, 'it stays where Sam pressed the mic');
  r.sources[0].fire('wait', { wait: 'keys' });
  r.w.frame();
  dictate(r, 'and the fans');
  r.w.pass(900);
  r.sources[0].fire('wait', { wait: '' });
  r.w.frame();
  assert.equal(r.field.value, 'price the drying from the photos and the fans', 'released after the wait, at the end of the draft');
  assert.equal(r.layer.scrollTop, 4 * ROW, 'still where it was');
  assert.notEqual(r.doc.activeElement, r.field, 'no keyboard opens by itself');
  await answer(r);
  assert.equal(r.keyPosts().length, 0);
});

test('a kept line starting with / or ! types nothing into Claude Code when the view opens; the person\'s next edit does', async () => {
  for (const line of ['/mo', '!rm -rf build']) {
    const r = await viewRig({ line });
    r.w.pass(1000);
    r.w.frame();
    await answer(r);
    r.w.pass(2000);
    r.w.frame();
    await answer(r);
    assert.deepEqual(r.keyPosts().map(p => p.body.d), [], `${line}: nothing typed by itself`);
    assert.equal(r.field.value, line);
    type(r.field, `${line}x`);
    await answer(r);
    assert.equal(r.keyPosts().map(p => p.body.d).join(''), `${line}x`, 'typed by the person: live');
    stopViews();
  }
});

test('a tab switch in live mode never types the words twice: they are in Claude Code\'s line, not kept for the next view', async () => {
  const r = await viewRig();
  type(r.field, '/mo');
  await answer(r);
  assert.equal(r.keyPosts().map(p => p.body.d).join(''), '/mo');
  r.t.set(7, '\u276f /mo');
  r.w.frame();
  const left = r.v.words();
  assert.equal(left, '', 'nothing to keep');
  r.v.stop();
  const screen = ['  line 0 of the output', '', '\u25cf Done.', '', '', '', '\u2500'.repeat(40), '\u276f /mo', '\u2500'.repeat(40), '  ? for shortcuts'];
  const next = await viewRig({ line: left, screen });
  next.w.pass(2000);
  next.w.frame();
  await answer(next);
  assert.deepEqual(next.keyPosts().map(p => p.body.d), [], 'the new view types nothing');
  assert.equal(next.field.value, '');
});

test('a send that outlives its view and is then refused keeps its words for the next view of that orb, which says so', async () => {
  const r = await viewRig();
  type(r.field, 'price the drying');
  key(r.field, 'Enter');
  assert.equal(r.v.words(), '', 'Return took the words out of the field');
  r.v.stop();
  await answer(r, 500);
  assert.equal(field.busy(), true, 'the words wait for a home, so a new shell does not reload under them');
  const next = await viewRig();
  assert.equal(next.field.value, 'price the drying');
  assert.equal(next.q('.term-note').textContent, field.WORDS.back);
  assert.equal(next.v.words(), 'price the drying');
  assert.equal(field.busy(), false);
  await answer(next);
  assert.equal(next.keyPosts().length, 0, 'back in the field, never into Claude Code');
  next.sources[0].fire('replay', { data: '', running: true, cols: 40, rows: 10 });
  assert.equal(next.q('.term-note').textContent, field.WORDS.back, 'the stream opened again: the sentence stays');
  key(next.field, 'Enter');
  await answer(next);
  next.w.pass(600);
  await answer(next);
  assert.deepEqual(next.keyPosts().map(p => p.body.d), [PASTE('price the drying'), '\r']);
  assert.equal(next.q('.term-note').textContent, '', 'sent: the sentence goes');
  next.sources[0].fire('replay', { data: '', running: true, cols: 40, rows: 10 });
  assert.equal(next.q('.term-note').textContent, '', 'and stays gone');
});

// ---------- fixes from the PZ final review: a delayed Enter waits for a wait nobody has said ----------

const keysOf = r => r.keyPosts().map(p => p.body.d);
// Return with words, the paste answered: the delayed Enter is now armed for 600 ms.
async function sentWords(r, words) {
  type(r.field, words);
  key(r.field, 'Enter');
  await answer(r);
  assert.deepEqual(keysOf(r), [PASTE(words)]);
}

test('paste answered, then the stream breaks: no Enter 600 ms later; it goes 600 ms after the replay\'s quiet says no wait is up', async () => {
  const r = await viewRig();
  r.w.pass(400);
  await sentWords(r, 'price the drying');
  r.sources[0].fire('error', {});
  r.w.pass(600);
  await settle();
  assert.deepEqual(keysOf(r), [PASTE('price the drying')], 'a dialog may have come up that the phone cannot hear of');
  r.w.pass(5000);
  await settle();
  assert.equal(keysOf(r).length, 1, 'still held while the stream is away');
  r.sources[0].fire('replay', { data: '', running: true, cols: 40, rows: 10 });
  r.w.pass(299);
  r.w.pass(600);
  await settle();
  assert.equal(keysOf(r).length, 1, 'the replay\'s own setWait(\'\') releases nothing');
  r.w.pass(1);
  r.w.pass(600);
  await settle();
  assert.deepEqual(keysOf(r), [PASTE('price the drying'), '\r'], 'nothing said within 300 ms of the replay: none is up, so it goes');
  await answer(r);
});

test('a wait the computer repeats right after a replay keeps the held Enter until it ends; a wait event after a break is what tells', async () => {
  const r = await viewRig();
  r.w.pass(400);
  await sentWords(r, 'fix the tax');
  r.sources[0].fire('wait', { wait: 'picker' });
  r.w.pass(600);
  await settle();
  r.sources[0].fire('replay', { data: '', running: true, cols: 40, rows: 10 });
  r.w.pass(100);
  r.sources[0].fire('wait', { wait: 'picker' });
  r.w.pass(2000);
  await settle();
  assert.equal(keysOf(r).length, 1, 'the picker is still up after the replay: held');
  r.sources[0].fire('error', {});
  r.sources[0].fire('wait', { wait: '' });
  r.w.pass(599);
  await settle();
  assert.equal(keysOf(r).length, 1);
  r.w.pass(1);
  await settle();
  assert.deepEqual(keysOf(r), [PASTE('fix the tax'), '\r'], 'the computer said no wait is up: 600 ms later');
  await answer(r);
});

test('a stopped view\'s send: a stream error holds its Enter, a replay\'s quiet or a wait event lets it go, and a send right after a start still goes', async () => {
  const r = await viewRig();
  r.w.pass(400);
  await sentWords(r, 'go now');
  r.v.stop();
  r.sources[0].fire('error', {});
  r.w.pass(600);
  await settle();
  assert.deepEqual(keysOf(r), [PASTE('go now')], 'held in the stopped view too');
  r.sources[0].fire('replay', { data: '', running: true, cols: 40, rows: 10 });
  r.w.pass(300);
  r.w.pass(600);
  await answer(r);
  assert.deepEqual(keysOf(r), [PASTE('go now'), '\r']);
  assert.equal(field.busy(), false);
  assert.equal(r.sources[0].closed, true);
  const fresh = await viewRig();
  await sentWords(fresh, 'right after the start');
  fresh.v.stop();
  fresh.w.pass(600);
  await settle();
  assert.deepEqual(keysOf(fresh), [PASTE('right after the start'), '\r'], 'the start\'s 300 ms still pass in a stopped view');
  await answer(fresh);
});

test('a wait up when the stream replays: the replay\'s setWait(\'\') releases nothing, and the Enter goes 600 ms after its quiet says none is up', async () => {
  const r = await viewRig();
  r.w.pass(400);
  await sentWords(r, 'check the tax table');
  r.sources[0].fire('wait', { wait: 'keys' });
  r.w.pass(600);
  await settle();
  assert.equal(keysOf(r).length, 1, 'held while the dialog is up');
  r.sources[0].fire('replay', { data: '', running: true, cols: 40, rows: 10 });
  r.w.pass(299);
  r.w.pass(600);
  await settle();
  assert.equal(keysOf(r).length, 1, 'the terminal emptied: the wait is unknown until the computer says, so nothing goes 600 ms after the replay');
  r.w.pass(600);
  await settle();
  assert.deepEqual(keysOf(r), [PASTE('check the tax table'), '\r'], '300 ms with no wait said, then 600 ms');
  await answer(r);
});
