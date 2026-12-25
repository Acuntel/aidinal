'use strict';
// The terminal view on a touch screen (TC decisions 2 to 6, 9, 11 to 13, contract C9): Covort's own box and the status
// line inside the terminal's frame, no dock; one claim at open, the resting room's rows (a part row counted, TD 11) plus
// the hidden rows; no claim when Covort's box grows, a note shows, a send goes, Claude Code's own line grows (fractional
// heights) or the keyboard opens (TD 9), one when the room changes with the keyboard down and one when a taller foot holds; the crop on the real screen, a scroll never down into the hidden rows,
// a tap on the cover focusing the box, a key wait uncropping in the same call, a screen wait for a picker nobody reported
// handed to the typing line and Sam's past messages never one (a tap on them sends nothing); Copy all at the bottom
// left and Jump in the box; the note out of the frame's flow; the status line's facts asked for and heard; a view without
// the text layer still typing; a paired computer exactly as before; the optional loader. Covort's box, its typing line
// and its status line are stand-ins (test/fixtures/phone/tc-term-fakes.js), set before web/phone-term.js loads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const F = require('./fixtures/phone/tc-term-fakes');

F.installStandIns();
const term = require('../web/phone-term.js');
const look = require('../web/phone-term-look.js');
const crop = require('../web/phone-term-crop.js');

test.afterEach(() => { F.stopViews(); F.resetStandIns(); });

const RESTING = 612.4 - (1 + 8 + 1) - (10 + 6) - (2 + 48) - (6 + 16);
const GUESS = 12 * 1.35;
// The rows a touch screen claims from a resting room: a part row counts from 2 percent of a row on (TD 11).
const FILL = resting => Math.ceil(resting / F.ROWPX - 0.02);
// The view running at the grid it claimed, the computer having taken it, a 2.1.358 screen drawn at that grid.
async function running(o = {}) {
  const r = await F.tcViewRig(o);
  r.replay();
  await r.take();
  await r.take(o.screen || ((cols, rows) => F.ccScreen({ cols, rows })));
  r.w.frame(4);
  return r;
}

test('a touch screen: the frame holds the box (the screen, then the corner with Copy all), Covort\'s box, the status line and the picker keys; no dock', async () => {
  const r = await F.tcViewRig();
  const frame = r.q('.term-frame');
  assert.deepEqual(frame.children.map(c => c.className), ['term-box', 'term-compose', 'term-status', 'term-pick']);
  assert.equal(r.v.el.classList.contains('has-compose'), true, 'from creation');
  assert.equal(r.q('.term-dock'), null);
  const box = r.q('.term-box');
  assert.deepEqual(box.children.map(c => c.className).slice(0, 2), ['term-screen', 'term-corner']);
  assert.equal(r.q('.term-corner').children[0].className, 'term-copy', 'Copy all at the terminal\'s bottom left');
  assert.equal(r.q('.term-voice-box'), r.compose.voice, 'the mic\'s box is Covort\'s box\'s');
  assert.equal(r.compose.opts.orb, 'o1');
  assert.ok(r.sources[0].url.endsWith('/term?meter=1'), r.sources[0].url);
  assert.ok(r.sources[0].handlers.meter, 'the meter event is heard');
  const f = r.field();
  assert.equal(f.opts.compose, r.compose, 'the typing line types into Covort\'s box');
  assert.ok(f.opts.text, 'with the text layer');
  assert.equal(f.opts.frame, undefined, 'no frame, box or dock');
});

test('one claim at open: the resting room\'s rows by a row measured at 12 px, plus RESERVE.start; none once the computer takes it', async () => {
  const r = await F.tcViewRig();
  r.replay();
  r.w.pass(200);
  await r.answerAll();
  assert.equal(r.sizePosts().length, 1, 'no first guess at the row before xterm draws at 12 px');
  assert.deepEqual(r.sizePosts()[0].body, { cols: 46, rows: FILL(RESTING) + crop.RESERVE.start });
  await r.take();
  await r.take();
  assert.equal(r.sizePosts().length, 1, 'one claim, one resize');
});

test('one claim at open when xterm draws its screen in whole px, so the row measured at 12 px drifts with the row count across a row\'s edge', async () => {
  // just under the part row's edge by the exact row (38.02 rows), just over it by a row measured from a whole-px screen
  const resting = 38.02 * F.ROWPX - 0.01, r = await F.tcViewRig({ viewHeight: resting + (612.4 - RESTING), roundScreen: true });
  r.replay();
  r.w.pass(200);
  await r.answerAll();
  await r.take();
  await r.take();
  r.w.pass(3000);
  await r.answerAll();
  assert.equal(r.sizePosts().length, 1, `one claim: ${JSON.stringify(r.sizePosts().map(p => p.body.rows))}`);
  assert.ok([38, 39].includes(r.sizePosts()[0].body.rows - crop.RESERVE.start));
});

test('a paired computer takes the row xterm draws on every fit, as at 7561929: the whole-px drift guard is the touch screen\'s alone', async () => {
  // a room of 511 px: guessed 31 rows, drawn 511 / 31 px a row gives 37, drawn 497 / 37 px a row gives 38
  const r = await F.tcViewRig({ coarse: false, viewHeight: 511 + 16 + 2, roundScreen: true });
  r.replay();
  for (let i = 0; i < 4; i += 1) await r.take();
  r.w.pass(3000);
  await r.answerAll();
  assert.deepEqual(r.sizePosts().map(p => p.body.rows), [31, 37, 38]);
});

test('no claim for Covort\'s box grown, a note, a send or Claude Code\'s own line growing, nor when the box and the note go back (fractional heights)', async () => {
  const r = await running();
  const before = r.sizePosts().length;
  r.lay.compose = 84.4;
  r.v.fit();
  r.lay.note = 19.575;
  r.v.fit();
  r.field().steadyNow = false;
  r.v.fit();
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows, words: 'a'.repeat(r.t.cols - 2) }));
  r.w.frame(4);
  r.lay.compose = 132;
  r.v.fit();
  r.lay.compose = 48;
  r.lay.note = 0;
  r.field().steadyNow = true;
  r.v.fit();
  r.w.pass(3000);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before, 'not one size post');
});

test('Claude Code\'s line growing over three rows keeps the foot, so no claim; the keyboard opening claims nothing (TD 9), a room change with it down does', async () => {
  const r = await running();
  const before = r.sizePosts().length;
  const rows = r.t.rows, cols = r.t.cols;
  const screen = F.ccScreen({ cols, rows });
  const three = [...screen.slice(0, rows - 7), F.RULE(cols), '\u276f\u00a0one', '  two', '  three', F.RULE(cols), F.STATUS, F.MODE];
  r.t.show(three);
  r.w.frame(4);
  r.w.pass(9000);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before);
  r.compose.area.focus({ preventScroll: true });
  r.keyboard(336);
  r.w.pass(200);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before, 'the keyboard moved the view by hundreds of px, and the grid is held');
  r.keyboard(0);
  r.compose.area.blur();
  r.lay.viewHeight = 300;
  r.v.fit();
  r.w.pass(200);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before + 1, 'the room itself changed, the keyboard down');
  assert.equal(r.sizePosts().at(-1).body.rows, FILL(300 - (612.4 - RESTING)) + crop.RESERVE.start);
});

test('a foot one taller than RESERVE.start that holds 1500 ms claims once, with one more hidden row', async () => {
  const r = await running({ orb: 'o-tall' });
  const before = r.sizePosts().length, rows = r.sizePosts().at(-1).body.rows;
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows, extra: ['  A notification row'] }));
  r.w.frame(4);
  r.w.pass(1499);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before);
  r.w.pass(1);
  r.w.pass(200);
  await r.answerAll();
  assert.equal(r.sizePosts().length, before + 1);
  assert.equal(r.sizePosts().at(-1).body.rows, rows + 1);
});

test('the crop on the real grid: is-cropped, the cover from the top rule down, the read handed to the typing line', async () => {
  const r = await running();
  assert.equal(r.v.el.classList.contains('is-cropped'), true);
  const cover = r.q('.term-crop');
  assert.ok(cover && !cover.hidden);
  assert.ok(r.q('.term-screen').contains(cover));
  const read = r.field().reads.at(-1);
  assert.deepEqual([read.box.top, read.cropped], [r.t.rows - 5, true]);
  assert.equal(r.q('.term-text').querySelector('.tt-lines').textContent.includes('$0.42'), false, 'no hidden word in the layer');
});

test('the box never scrolls down into the hidden rows: a scroll past the crop\'s rest is put back, one up is kept and stops following, near the rest follows again', async () => {
  // a transcript that reaches Claude Code's box, so the rest is the box's top rule (TD review: a shorter one rests at its
  // last row with words)
  const full = (cols, rows, last) => F.ccScreen({ cols, rows, transcript: Array.from({ length: rows - 5 }, (_, i) => (i === rows - 6 && last ? last : `  line ${i + 1} of the answer`)) });
  const r = await running({ screen: full });
  r.lay.compose = 84.4;
  r.v.fit();
  const box = r.q('.term-box');
  const rest = box.scrollTop;
  assert.ok(rest > 0, `a grown box leaves the rows above the cut to scroll: ${rest}`);
  box.scrollTop = rest + 40;
  box.fire('scroll');
  assert.equal(box.scrollTop, rest, 'put back');
  box.scrollTop = rest - 30;
  box.fire('scroll');
  assert.equal(box.scrollTop, rest - 30, 'a finger may go up');
  r.t.show(full(r.t.cols, r.t.rows, 'new output'));
  r.w.frame(4);
  assert.equal(box.scrollTop, rest - 30, 'not following: output never pulls it back');
  box.scrollTop = rest - 10;
  box.fire('scroll');
  r.v.fit();
  assert.equal(box.scrollTop, rest, 'within 12 px of its rest it follows again');
});

test('a tap on the cover focuses Covort\'s box with no scroll and picks no row; a tap on a transcript row is offered to the typing line', async () => {
  const r = await running();
  const f = r.field();
  r.q('.term-box').fire('click', { target: r.q('.term-crop'), clientY: 500 });
  assert.equal(r.doc.activeElement, r.compose.area);
  assert.deepEqual(r.compose.area.focusedWith, { preventScroll: true });
  assert.deepEqual(f.rows, []);
  r.q('.term-box').fire('click', { target: r.q('.term-text'), clientY: 7 });
  assert.equal(f.rows.length, 1);
  assert.equal(r.t.focused, undefined, 'xterm\'s own box never takes the focus');
});

test('a key wait from the stream uncrops in the same call; the wait\'s end crops again', async () => {
  const r = await running();
  r.sources[0].fire('wait', { wait: 'keys' });
  assert.equal(r.v.el.classList.contains('is-cropped'), false);
  assert.equal(r.q('.term-crop').hidden, true);
  assert.deepEqual(r.field().waits.at(-1), 'keys');
  r.sources[0].fire('wait', { wait: '' });
  assert.equal(r.v.el.classList.contains('is-cropped'), true);
});

test('a screen wait (the trust prompt with no wait event) gives the typing line a picker wait after 150 ms, and ends 300 ms after it goes', async () => {
  const r = await running();
  r.t.show('trust');
  r.w.frame(4);
  r.w.pass(149);
  assert.equal(r.field().waits.includes('picker'), false);
  r.w.pass(1);
  assert.equal(r.field().waits.at(-1), 'picker');
  assert.equal(r.v.waits(), 'picker');
  assert.equal(r.v.el.classList.contains('waits'), true);
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows }));
  r.w.frame(4);
  r.w.pass(300);
  assert.equal(r.field().waits.at(-1), '');
  assert.equal(r.v.waits(), '');
});

test('Sam\'s past messages just above the live box (numbered, or wrapped, with Esc and esc in the answer): no screen wait, the crop stays, and a tap on one sends no key', async () => {
  const past = [['\u276f 1. fix the tax table', '  2. fix the room sizes', '', '\u25cf Done. The dialog now closes on esc, and', '  Esc now closes the dialog.', ''],
    ['\u276f fix the tax table and then the room sizes so the', '  totals match the estimate', '', '\u25cf Esc now closes the dialog.', '']];
  for (const lines of past) {
    const r = await running();
    const rows = r.t.rows, screen = F.ccScreen({ cols: r.t.cols, rows }), at = rows - 5 - lines.length;
    r.t.show([...screen.slice(0, at), ...lines, ...screen.slice(rows - 5)]);
    r.w.frame(4);
    r.w.pass(1000);
    await r.answerAll();
    assert.equal(r.v.waits(), '', lines[0]);
    assert.equal(r.field().waits.includes('picker'), false);
    assert.equal(r.v.el.classList.contains('is-cropped'), true);
    const sent = r.keyPosts().length;
    r.q('.term-box').fire('click', { target: r.q('.term-text'), clientY: (at + 1) * F.ROWPX + 2 });
    await r.answerAll();
    assert.equal(r.keyPosts().length, sent, 'no arrow and no Enter');
    assert.equal(r.field().rows.at(-1), at + 1, 'the tap went to the typing line as a row, not to a picker');
  }
});

// Lines put just above the live box of a 2.1.358 screen at the view's grid, at row `at` and on.
function aboveBox(r, lines) {
  const rows = r.t.rows, screen = F.ccScreen({ cols: r.t.cols, rows }), at = rows - 5 - lines.length;
  r.t.show([...screen.slice(0, at), ...lines, ...screen.slice(rows - 5)]);
  return at;
}
const tapRow = (r, row) => r.q('.term-box').fire('click', { target: r.q('.term-text'), clientY: row * F.ROWPX + 2 });

test('a numbered block with an Esc line in the model\'s answer, two columns in, right above the box: no screen wait, and no key from a tap, even in a stream wait', async () => {
  const r = await running();
  const at = aboveBox(r, ['    1. Continue', '  \u276f 2. Cancel', '  Esc to cancel']);
  r.w.frame(4);
  r.w.pass(1000);
  await r.answerAll();
  assert.equal(r.v.waits(), '', 'no screen wait');
  assert.equal(r.field().waits.includes('picker'), false);
  assert.equal(r.v.el.classList.contains('is-cropped'), true);
  const sent = r.keyPosts().length;
  tapRow(r, at);
  await r.answerAll();
  assert.equal(r.keyPosts().length, sent, 'no arrow and no Enter');
  r.sources[0].fire('wait', { wait: 'keys' });
  r.w.frame(4);
  r.w.pass(400);
  [at, at + 1, at + 2].forEach(row => tapRow(r, row));
  r.w.pass(2100);
  await r.answerAll();
  assert.equal(r.keyPosts().length, sent, 'a stream wait with the box still drawn: the transcript above it takes no tap, nor its Esc line');
  assert.equal(r.q('.term-pick').hidden, false, 'the picker keys show, as for a wait whose picker cannot be read');
});

test('a stream wait while the prompt row is still drawn: Sam\'s numbered past message above it takes no tap (a touch screen and a paired computer)', async () => {
  for (const coarse of [true, false]) {
    const r = await running({ coarse });
    const at = aboveBox(r, ['\u276f 1. fix the tax table', '  2. fix the room sizes', '']);
    r.w.frame(4);
    r.sources[0].fire('wait', { wait: 'keys' });
    r.w.frame(4);
    r.w.pass(400);
    await r.answerAll();
    const sent = r.keyPosts().length;
    tapRow(r, at + 1);
    tapRow(r, at);
    r.w.pass(2100);
    await r.answerAll();
    assert.equal(r.keyPosts().length, sent, `no key (${coarse ? 'touch' : 'paired computer'})`);
    assert.equal(r.q('.term-pick').hidden, false, `the picker keys show (${coarse ? 'touch' : 'paired computer'})`);
    F.stopViews();
  }
});

test('a real picker still takes taps in a stream wait: the trust prompt\'s second choice is Down then Enter, its lowercase esc line Esc', async () => {
  const r = await running();
  r.sources[0].fire('wait', { wait: 'keys' });
  r.t.show('trust');
  r.w.frame(4);
  r.w.pass(400);
  await r.answerAll();
  const sent = r.keyPosts().length, off = r.t.rows - 34;   // the 34 real rows at the foot of the claimed grid
  tapRow(r, 11 + off);
  await r.answerAll();
  assert.deepEqual(r.keyPosts().slice(sent).map(p => p.body.d), ['\x1b[B\r']);
  r.w.pass(2100);
  tapRow(r, 13 + off);
  await r.answerAll();
  assert.deepEqual(r.keyPosts().slice(sent + 1).map(p => p.body.d), ['\x1b']);
  assert.equal(r.q('.term-pick').hidden, true, 'read, so no picker keys');
});

test('a dialog at the foot, then the trust prompt drawn from the top: the box rests at the top again, so the prompt shows from its first row', async () => {
  const r = await running();
  const lines = F.ccScreen({ cols: r.t.cols, rows: r.t.rows }).slice(0, r.t.rows - 12).concat([' Allow this?', '', ' \u276f 1. Yes', '   2. No', '', ...Array(6).fill('  more'), ' Esc to cancel']);
  r.t.show(lines);
  r.sources[0].fire('wait', { wait: 'keys' });
  r.w.frame(4);
  const box = r.q('.term-box');
  assert.ok(box.scrollTop > 0, `the dialog's last row at the visible bottom: ${box.scrollTop}`);
  r.sources[0].fire('wait', { wait: '' });
  r.t.show('trust');
  r.w.frame(4);
  assert.equal(box.scrollTop, 0);
});

test('a remount puts the box back at the crop\'s rest', async () => {
  const r = await running();
  r.lay.compose = 84.4;
  r.v.fit();
  const box = r.q('.term-box'), rest = box.scrollTop;
  r.v.el.remove();
  box.scrollTop = 0;
  r.v.mount(r.slot);
  assert.equal(box.scrollTop, rest);
});

test('the status line: its facts set from the meter event, stale when the stream breaks, fresh on the next replay', async () => {
  const r = await running();
  const payload = { v: 1, live: true, model: 'Opus 5.6', tokens: 0, effort: 'xhigh', context: null };
  r.sources[0].fire('meter', payload);
  assert.deepEqual(r.status.sets.at(-1), payload);
  r.sources[0].fire('error', {});
  assert.deepEqual(r.status.stales.at(-1), true);
  r.replay();
  assert.deepEqual(r.status.stales.at(-1), false);
  r.v.stop();
  assert.ok(F.calls.some(c => c.who === 'status' && c.what === 'stop'));
  assert.ok(F.calls.some(c => c.who === 'compose' && c.what === 'stop'));
});

test('without the text layer (an xterm with no buffer) the typing line still types into Covort\'s box, with no crop and no cover', async () => {
  const r = await F.tcViewRig({ noBuffer: true });
  r.replay();
  const f = r.field();
  assert.ok(f, 'the typing line is made');
  assert.equal(f.opts.text, null);
  assert.ok(f.opts.sender && f.opts.keys);
  assert.equal(r.q('.term-crop'), null);
  assert.equal(r.v.el.classList.contains('is-cropped'), false);
  r.q('.term-box').fire('click', { target: r.q('.term-box'), clientY: 10 });
  assert.equal(r.doc.activeElement, r.compose.area);
});

test('a paired computer (a fine pointer): no crop, no reserve, no Covort box, no status line, no ?meter=1 and no meter listener; the dock as before', async () => {
  const r = await F.tcViewRig({ coarse: false });
  assert.ok(r.q('.term-dock'));
  assert.deepEqual(r.q('.term-frame').children.map(c => c.className), ['term-box', 'term-dock', 'term-pick']);
  assert.equal(r.q('.term-compose'), null);
  assert.equal(r.q('.term-status'), null);
  assert.equal(r.v.el.classList.contains('has-compose'), false);
  assert.ok(r.sources[0].url.endsWith('/term'), r.sources[0].url);
  assert.equal(r.sources[0].handlers.meter, undefined);
  assert.equal(F.StandInCompose.made.length + F.StandInField.made.length + F.StandInStatus.made.length, 0);
  r.replay();
  r.w.pass(200);
  await r.answerAll();
  const room = r.box.clientHeight - 16;
  assert.equal(r.sizePosts()[0].body.rows, Math.floor(room / GUESS), 'the room\'s rows, no hidden ones');
  r.t.show('idle');
  r.w.frame(4);
  assert.equal(r.q('.term-crop'), null);
  assert.equal(r.v.el.classList.contains('is-cropped'), false);
});

test('the look keeps the dock above the text layer for a paired computer, and draws the touch screen\'s frame, cover, corner and picker row', () => {
  const css = look.STYLE;
  assert.ok(css.includes('.term-frame>.term-dock{z-index:8}'), 'the dock\'s only z-index');
  assert.match(css, /\.term-view\.has-compose \.term-frame\{[^}]*border:1px solid var\(--line\);[^}]*border-radius:14px;[^}]*background:#060a09;[^}]*padding:0 8px 8px/);
  assert.match(css, /\.term-view\.has-compose \.term-box\{[^}]*padding:10px 1px 6px;[^}]*scrollbar-width:none/);
  assert.match(css, /\.term-view\.has-compose \.term-box::-webkit-scrollbar\{[^}]*width:0;height:0/);
  assert.match(css, /\.term-crop\{[^}]*position:absolute;[^}]*z-index:8;[^}]*background:#060a09/);
  assert.match(css, /\.term-view\.is-cropped \.term-crop\{display:block\}/);
  assert.match(css, /\.term-corner\{position:sticky;bottom:0;height:0;z-index:9;pointer-events:none\}/);
  assert.match(css, /\.term-corner>\.term-copy\{[^}]*position:absolute;left:0;bottom:6px;[^}]*pointer-events:auto/);
  assert.match(css, /\.term-view\.has-compose \.term-frame>\.term-pick\{left:8px;right:8px;bottom:30px;height:48px\}/);
  assert.doesNotMatch(css, /\.term-field/, 'the PZ field\'s CSS is gone');
});

test('the frame is a stacking context of its own with no layer of its own, so the cover, Copy all\'s corner, Jump and the dock all lie under the sheet\'s menus', () => {
  const css = look.STYLE;
  const frame = css.split('}').filter(rule => /(^|,)\.term-frame\{/.test(rule));
  assert.deepEqual(frame, ['.term-frame{position:relative;isolation:isolate'], 'isolation makes it a stacking context at the page\'s own level');
  assert.equal(/\.term-frame\{[^}]*z-index/.test(css), false, 'no z-index: it stays under the tools\' row (6) and its scrim');
  assert.match(css, /\.term-frame>\.term-dock\{z-index:8\}/);
  assert.match(css, /\.term-box \.jump-bar\{z-index:9\}/);
  assert.match(css, /\.term-crop\{[^}]*z-index:8/, 'the cover over the layer (6) and xterm\'s helpers (7)');
  assert.match(css, /\.term-corner\{[^}]*z-index:9/);
});

test('a touch screen: the cover and Copy all\'s corner are inside the isolated frame, and the note lies over the terminal\'s top, taking no room, so Covort\'s box never moves when it shows', async () => {
  const r = await F.tcViewRig();
  const frame = r.q('.term-frame');
  assert.ok(frame.contains(r.q('.term-corner')));
  r.replay();
  assert.ok(frame.contains(r.q('.term-crop')));
  assert.equal(r.q('.term-note').parentNode, r.v.el, 'the note is the view\'s, outside the frame');
  const css = look.STYLE;
  assert.match(css, /\.term-view\.has-compose\{position:relative\}/);
  const rule = (css.split('}').find(x => x.startsWith('.term-view.has-compose>.term-note{')) || '');
  assert.match(rule, /position:absolute;/, 'out of the flow: the frame keeps its height');
  assert.match(rule, /top:8px;/, 'over the terminal\'s top, away from a dialog\'s choices at the foot and from Copy all and Jump');
  assert.match(rule, /pointer-events:none/, 'a tap through it reaches the terminal');
  assert.doesNotMatch(rule, /z-index/, 'it stays under the sheet\'s menus');
  assert.equal(/\.term-note[^{]*\{[^}]*(transition|animation)/.test(css), false, 'it never moves');
});

test('the note\'s card lies under a dialog drawn from the top (the trust prompt), never over its first rows; over the top for a dialog at the foot and while cropped', async () => {
  const r = await running();
  const note = r.q('.term-note');
  r.t.show('trust');
  r.w.frame(4);
  r.w.pass(400);
  await r.answerAll();
  assert.equal(r.v.waits(), 'picker');
  assert.equal(note.hidden, false, 'the hint shows');
  assert.equal(note.textContent, 'Tap a choice to pick it, or swipe right to close it.');
  const last = r.t.rows - 34 + 13;   // the trust prompt's "esc to cancel" row on the claimed grid
  assert.equal(note.style.top, `${Math.round(1 + 10 + (last + 1) * F.ROWPX + 8)}px`, 'just under the prompt\'s last row');
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows }));
  r.w.frame(4);
  r.w.pass(400);
  await r.answerAll();
  assert.equal(r.v.el.classList.contains('is-cropped'), true);
  r.v.fit();
  assert.equal(note.style.top, '', 'cropped: back over the terminal\'s top (its CSS)');
  const lines = F.ccScreen({ cols: r.t.cols, rows: r.t.rows }).slice(0, r.t.rows - 12).concat([' Allow this?', '', ' \u276f 1. Yes', '   2. No', '', ...Array(6).fill('  more'), ' Esc to cancel']);
  r.t.show(lines);
  r.sources[0].fire('wait', { wait: 'keys' });
  r.w.frame(4);
  r.w.pass(400);
  await r.answerAll();
  assert.equal(note.style.top, '', 'a dialog at the foot: the card stays over the top, away from its choices');
});

// The view loaded on its own with a stand-in for Jump to newest (the made-up page takes no markup, so web/jump.js
// cannot draw its button here) that records how it was mounted.
function viewWithJump() {
  const web = path.join(__dirname, '..', 'web'), mounted = [];
  const AidinalJump = { mountTermJump(o) { const bar = o.doc.createElement('div'); bar.className = 'jump-bar'; o.host.append(bar); mounted.push(o); return { stop() {} }; } };
  const sandbox = { module: { exports: {} }, require: file => require(path.join(web, file)), setTimeout, clearTimeout, AidinalJump,
    AidinalPhoneTermCompose: F.StandInCompose, AidinalPhoneTermField: F.StandInField, AidinalPhoneTermStatus: F.StandInStatus };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(web, 'phone-term.js'), 'utf8'), sandbox);
  return { termMod: sandbox.module.exports, mounted };
}

test('Jump to newest stays in the box on a touch screen: after the screen and Copy all\'s corner, at the foot of the box that scrolls (where \'in\')', async () => {
  const j = viewWithJump();
  const r = await F.tcViewRig({ termMod: j.termMod });
  const box = r.q('.term-box');
  assert.deepEqual(box.children.map(c => c.className), ['term-screen', 'term-corner', 'jump-bar']);
  assert.equal(j.mounted.length, 1);
  assert.equal(j.mounted[0].where, 'in', 'at the foot of the box, its bottom right, never laid over it');
  assert.equal(j.mounted[0].host, box);
  assert.equal(j.mounted[0].box, r.q('.term-text'), 'it watches the text layer, which xterm follows');
});

test('optional: the page\'s global when set; null only when the file itself is missing; anything else throws', () => {
  const mine = { a: 1 };
  assert.equal(term.optional('X', './phone-term-x.js', { root: { X: mine } }), mine);
  const missing = file => Object.assign(new Error(`Cannot find module '${file}'\nRequire stack:\n- web/phone-term.js`), { code: 'MODULE_NOT_FOUND' });
  assert.equal(term.optional('X', './phone-term-x.js', { root: {}, req: () => { throw missing('./phone-term-x.js'); } }), null);
  assert.throws(() => term.optional('X', './phone-term-x.js', { root: {}, req: () => { throw Object.assign(new Error('Cannot find module \'./dep.js\'\nRequire stack:\n- web/phone-term-x.js'), { code: 'MODULE_NOT_FOUND' }); } }), /dep\.js/);
  assert.throws(() => term.optional('X', './phone-term-x.js', { root: {}, req: () => { throw new SyntaxError('broken'); } }), /broken/);
  assert.equal(term.optional('X', './phone-term-x.js', { root: {} }), null, 'no require');
  assert.equal(term.optional('X', './phone-term-x.js', null), null);
});

test('the view loads with Covort\'s box, its typing line and its status line all missing, and a touch screen then gets the paired computer\'s terminal', async () => {
  const web = path.join(__dirname, '..', 'web');
  const gone = new Set(['./phone-term-compose.js', './phone-term-field.js', './phone-term-status.js']);
  const req = file => {
    if (gone.has(file)) throw Object.assign(new Error(`Cannot find module '${file}'\nRequire stack:\n- ${path.join(web, 'phone-term.js')}`), { code: 'MODULE_NOT_FOUND' });
    return require(path.join(web, file));
  };
  const sandbox = { module: { exports: {} }, require: req, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(web, 'phone-term.js'), 'utf8'), sandbox);
  const lone = sandbox.module.exports;
  assert.equal(typeof lone.createTermView, 'function');
  const r = await F.tcViewRig({ termMod: lone });
  assert.ok(r.q('.term-dock'), 'the dock, as a paired computer has it');
  assert.equal(r.q('.term-compose'), null);
  assert.equal(r.v.el.classList.contains('has-compose'), false);
  assert.ok(r.sources[0].url.endsWith('/term'));
  assert.equal(F.StandInCompose.made.length, 0, 'the stand-ins on this page\'s global were not the sandbox\'s');
});
