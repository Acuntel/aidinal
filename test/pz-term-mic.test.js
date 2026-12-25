'use strict';
// The mic keeps you exactly where you pressed it, and the terminal view with Covort's own typing line (PZ decisions 5,
// 11 to 14, web/phone-term.js with web/phone-term-field.js): a press anywhere in the dock never moves the focus while
// its click still comes; no new grid while a recording is on, and one asked for when it ends with no input event; a view
// taken out of the page goes back to the line it rested on; the mic's words land at the field's caret without moving
// anything or opening the keyboard; a tap on the terminal puts the focus in the field, never in xterm's box; a send
// outlives its view; a fine pointer keeps xterm's own typing. Run under Node on the made-up page of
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
