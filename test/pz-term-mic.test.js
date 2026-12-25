'use strict';
// The mic keeps you exactly where you pressed it, and the terminal view hands typing to Covort's own box on a touch
// screen (PZ decisions 5, 11 to 14, kept by TC decisions 6 and 10; web/phone-term.js with stand-ins for Covort's box and
// its typing line): a press anywhere in the dock, the corner or the status line never moves the focus while its click
// still comes; no new grid while a recording is on, and one asked for when it ends with no input event; a view taken out
// of the page goes back to the line it rested on; the mic's words go to the typing line without moving anything or
// opening the keyboard, held through a key wait; words kept from an older page go into it; a tap on the terminal puts
// the focus in Covort's box, never in xterm's; a send outlives its view, which keeps only its stream's waits for it; a
// paired computer keeps xterm's own typing and pastes the mic's words. Run under Node on the made-up page of
// test/fixtures/phone/tc-term-fakes.js; no microphone, nothing drawn or sent anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('./fixtures/phone/tc-term-fakes');

F.installStandIns();
const field = require('../web/phone-term-field.js');
const { pzDoc, pzWin } = require('./fixtures/phone/pz-term-fakes');

test.afterEach(() => { F.stopViews(); F.resetStandIns(); });

const PASTE = w => `\x1b[200~${w}\x1b[201~`;
const press = (el, name) => { const e = new F.FakeEvent(name, { bubbles: true }); el.dispatchEvent(e); return e; };
// What web/phone-voice.js does with the words it wrote down: into its hidden box, then an input event.
const dictate = (r, words) => { const box = r.q('.term-voice-box'); box.value = words; box.dispatchEvent(new F.FakeEvent('input', { bubbles: true })); };
const callsOf = (who, what) => F.calls.filter(c => c.who === who && c.what === what).map(c => c.args);
async function running(o = {}) {
  const r = await F.tcViewRig(o);
  r.replay();
  await r.take();
  await r.take((cols, rows) => F.ccScreen({ cols, rows }));
  return r;
}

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
  assert.equal(press(area, 'pointerdown').defaultPrevented, false, 'outside it, presses are their own');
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

test('a touch screen: Covort\'s box is inside the frame, outside the terminal\'s box and its text layer; a tap focuses it; xterm\'s box never takes the focus', async () => {
  const r = await running();
  const compose = r.q('.term-compose');
  assert.equal(r.q('.term-box').contains(compose), false);
  assert.equal(r.q('.term-text').contains(compose), false);
  r.q('.term-box').fire('click', { target: r.q('.term-text'), clientY: 20 });
  assert.equal(r.doc.activeElement, r.compose.area, 'a tap on the terminal puts the focus in Covort\'s box');
  assert.deepEqual(r.compose.area.focusedWith, { preventScroll: true });
  assert.equal(r.t.focused, undefined, 'never xterm\'s own box');
  r.t.area.focus();
  r.t.area.dispatchEvent(new F.FakeEvent('focus'));
  assert.equal(r.doc.activeElement, r.compose.area, 'a focus that lands in xterm\'s box goes to Covort\'s');
  assert.equal(r.t.area.getAttribute('tabindex'), '-1');
  assert.equal(r.v.el.querySelector('.term-caret').classList.contains('is-on'), false, 'the drawn caret stays off: iOS draws the only one');
});

test('a press on the corner (Copy all) or on the status line never moves the focus', async () => {
  const r = await running();
  for (const el of [r.q('.term-corner'), r.q('.term-status')]) {
    const inner = r.doc.createElement('span');
    el.append(inner);
    assert.equal(press(inner, 'pointerdown').defaultPrevented, true, el.className);
    assert.equal(press(inner, 'mousedown').defaultPrevented, true, el.className);
  }
});

test('a paired computer (a fine pointer) gets no Covort box: xterm\'s own typing, as before', async () => {
  const r = await running({ coarse: false });
  assert.equal(r.q('.term-compose'), null);
  r.q('.term-box').fire('click', { target: r.q('.term-text'), clientY: 20 });
  assert.equal(r.t.focused, 1, 'xterm\'s own box takes the keyboard');
});

test('a tap on a choice during a key wait answers it and opens no keyboard', async () => {
  const r = await running();
  // the dialog takes the place of Claude Code's box, as 2.1.358's do (with the box still drawn, the rows above it are
  // transcript and take no tap: test/tc-term-view.test.js)
  const lines = F.ccScreen({ cols: r.t.cols, rows: r.t.rows }).map((l, i) => (i >= r.t.rows - 5 ? '' : l));
  [' Allow this?', '', '   1. Yes', ' \u276f 2. No', '   3. Never', '', ' Enter to confirm \u00b7 Esc to exit'].forEach((l, i) => { lines[i] = l; });
  r.t.show(lines);
  r.sources[0].fire('wait', { wait: 'keys' });
  r.w.frame(4);
  const pitch = F.ROWPX, row = 4;
  r.q('.term-box').fire('click', { target: r.q('.term-text'), clientY: row * pitch + 2 });
  await r.answerAll();
  assert.deepEqual(r.keyPosts().map(p => p.body.d), ['\x1b[B\r']);
  assert.notEqual(r.doc.activeElement, r.compose.area, 'a choice never opens the keyboard');
});

test('the mic\'s words go to the typing line, with no scroll, no focus and nothing sent', async () => {
  const r = await running();
  const top = r.q('.term-text').scrollTop, boxTop = r.q('.term-box').scrollTop;
  dictate(r, 'from the photos');
  assert.deepEqual(callsOf('field', 'insert'), [['from the photos']]);
  assert.equal(r.q('.term-voice-box').value, '');
  assert.notEqual(r.doc.activeElement, r.compose.area, 'no keyboard opens by itself');
  assert.equal(r.q('.term-text').scrollTop, top, 'the terminal never moves');
  assert.equal(r.q('.term-box').scrollTop, boxTop);
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0, 'into Covort\'s box, never into Claude Code');
});

test('the mic\'s words during a key wait are held, and go to the typing line when it ends', async () => {
  const r = await running();
  r.field().draft = 'draft';
  r.sources[0].fire('wait', { wait: 'keys' });
  dictate(r, 'said meanwhile');
  assert.deepEqual(callsOf('field', 'insert'), []);
  assert.equal(r.v.words(), 'draft said meanwhile', 'kept words: the draft, then the held voice words');
  r.sources[0].fire('wait', { wait: '' });
  assert.deepEqual(callsOf('field', 'insert'), [['said meanwhile']]);
  await r.answerAll();
  assert.equal(r.keyPosts().length, 0);
});

test('words kept from an older page go back into the typing line, never into Claude Code', async () => {
  const r = await running({ line: 'git log --oneline' });
  r.w.pass(1000);
  await r.answerAll();
  assert.deepEqual(callsOf('field', 'put'), [['git log --oneline']]);
  assert.equal(r.keyPosts().length, 0);
});

test('no new grid is claimed while a recording is on; its end asks for one with no input event', async () => {
  const r = await running();
  const voice = r.q('.term-voice-box'), before = r.sizePosts().length;
  voice.classList.add('voice-away');
  r.w.mo.changed(voice);
  r.lay.viewHeight = 400;   // the keyboard closed under the permission prompt, then opened again
  r.v.fit();
  r.w.pass(200);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before, 'held while it records');
  voice.classList.remove('voice-away');
  r.w.mo.changed(voice);
  r.w.pass(200);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before + 1, 'the recording ended: the waiting grid is asked');
});

test('a view taken out of the page and put back goes to the line it rested on, or the newest line when it followed', async () => {
  const r = await running();
  const layer = r.q('.term-text');
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows }), { alternate: false, history: Array.from({ length: 30 }, (_, i) => `old ${i}`) });
  r.w.frame(4);
  layer.scrollTop = 4 * F.ROWPX;
  layer.fire('scroll');
  r.v.el.remove();
  layer.scrollTop = 0;   // the browser forgot it
  r.v.mount(r.slot);
  assert.equal(layer.scrollTop, 4 * F.ROWPX, 'restored in the same task, before any frame');
  layer.scrollTop = r.t.buffer.active.baseY * F.ROWPX;
  layer.fire('scroll');
  r.v.el.remove();
  layer.scrollTop = 0;
  r.v.mount(r.slot);
  assert.equal(layer.scrollTop, r.t.buffer.active.baseY * F.ROWPX, 'following: the newest line');
});

test('a view stopped while its typing line sends keeps its stream for the waits, hands them on, and closes it once the send ends', async () => {
  const r = await running();
  const f = r.field();
  f.busyNow = true;
  let release = null;
  f.finish = () => { F.calls.push({ who: 'field', what: 'finish', args: [] }); return new Promise(done => { release = done; }); };
  assert.equal(r.v.busy(), true);
  r.v.stop();
  assert.equal(r.sources[0].closed, false, 'its stream stays for the waits');
  assert.deepEqual(callsOf('field', 'stop'), [], 'the typing line is not stopped under its send');
  r.sources[0].fire('wait', { wait: 'picker' });
  assert.equal(f.waits.at(-1), 'picker');
  assert.ok(callsOf('field', 'told').length >= 1);
  r.sources[0].fire('replay', { data: '', running: true, cols: r.t.cols, rows: r.t.rows });
  r.w.pass(300);
  assert.equal(f.waits.at(-1), '', 'a replay\'s quiet says no wait is up');
  release();
  await F.settle();
  assert.equal(r.sources[0].closed, true, 'then its stream closes');
});

test('a paired computer: the mic\'s words paste as before and keep the follow state they had at the press', async () => {
  const r = await running({ coarse: false });
  const layer = r.q('.term-text');
  r.t.show(Array(r.t.rows).fill('').map((_, i) => `row ${i}`), { alternate: false, history: Array.from({ length: 30 }, (_, i) => `old ${i}`) });
  r.w.frame(4);
  layer.scrollTop = 4 * F.ROWPX;
  layer.fire('scroll');
  r.w.pass(400);
  dictate(r, 'quiet words');
  r.w.frame(4);
  await r.answerAll();
  assert.deepEqual(r.keyPosts().map(p => p.body.d), [PASTE('quiet words')]);
  assert.equal(layer.scrollTop, 4 * F.ROWPX, 'still where it was scrolled to');
});
