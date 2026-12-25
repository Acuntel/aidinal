'use strict';
// The crop and the steady size (TC decisions 4, 5 and 9, contracts C4 and C6): the pure helpers (a crop kept through a
// partial repaint, the reserve growing and shrinking with the foot, the last row with words, a buffer line as the
// readers take it, the resting room and the steady row count, the grid with hidden rows), and the crop's runtime on
// Claude Code 2.1.358's real screens: is-cropped, the box's scroll that puts the top rule exactly at the visible bottom,
// the cover over the hidden rows in the alternate and the normal buffer, the text layer's cut, off at once for a key
// wait and 300 ms after the box is lost, the screen wait for a picker nobody reported (never for Sam's past messages),
// and one reserve change for a foot that held. Run under Node on test/fixtures/phone/tc-term-fakes.js; nothing is drawn.
const test = require('node:test');
const assert = require('node:assert/strict');
const crop = require('../web/phone-term-crop.js');
const size = require('../web/phone-term-size.js');
const { SCREENS, linesOf, bufferLine } = require('./fixtures/phone/cc-2.1.358-screens');
const { cropRig, ccScreen, ROWPX, styleFor, RULE } = require('./fixtures/phone/tc-term-fakes');

// ---------- keepCrop ----------

test('keepCrop: a crop read is the crop; the last one is kept for 299 ms of no box and dropped at 300; a wait or a picker drops it at once', () => {
  const prev = { from: 29, count: 5, foot: 5 }, next = { from: 28, count: 6, foot: 5 };
  assert.equal(crop.keepCrop({ next, prev, lostMs: 0 }), next);
  assert.equal(crop.keepCrop({ next: null, prev, lostMs: 299 }), prev);
  assert.equal(crop.keepCrop({ next: null, prev, lostMs: 300 }), null);
  assert.equal(crop.keepCrop({ next, prev, lostMs: 0, wait: 'keys' }), null);
  assert.equal(crop.keepCrop({ next: null, prev, lostMs: 10, picker: true }), null);
  assert.equal(crop.keepCrop({ next: null, prev: null, lostMs: 0 }), null);
  assert.equal(crop.keepCrop(null), null);
  assert.equal(crop.KEEP_MS, 300);
});

// ---------- reserveOf ----------

test('reserveOf: starts at Step 0\'s foot of 5 and grows to a taller foot after 1500 ms in a row, not at 700 or 1499', () => {
  assert.equal(crop.RESERVE.start, 5, 'Step 0 (c): a foot of 5 rows at 41, 46 and 50 columns');
  let r = crop.reserveOf({ reserve: 5, foot: 6, since: null, changedAt: null, now: 0 });
  assert.deepEqual([r.reserve, r.due], [5, 1500]);
  assert.equal(crop.reserveOf({ ...r, foot: 6, now: 700 }).reserve, 5);
  assert.equal(crop.reserveOf({ ...r, foot: 6, now: 1499 }).reserve, 5);
  r = crop.reserveOf({ ...r, foot: 6, now: 1500 });
  assert.deepEqual([r.reserve, r.changedAt, r.since, r.due], [6, 1500, null, 0]);
});

test('reserveOf: shrinks after 8000 ms below, keeps 2000 ms between changes, stays within 3 and 12, and a flip of direction starts again', () => {
  let r = crop.reserveOf({ reserve: 6, foot: 5, since: null, changedAt: null, now: 0 });
  assert.equal(crop.reserveOf({ ...r, foot: 5, now: 7999 }).reserve, 6);
  assert.equal(crop.reserveOf({ ...r, foot: 5, now: 8000 }).reserve, 5);
  r = crop.reserveOf({ reserve: 5, foot: 7, since: { at: 0, up: true }, changedAt: 1000, now: 1500 });
  assert.deepEqual([r.reserve, r.due], [5, 1500], 'the gap since the last change still runs');
  assert.equal(crop.reserveOf({ ...r, foot: 7, now: 3000 }).reserve, 7);
  assert.equal(crop.reserveOf({ reserve: 5, foot: 40, since: { at: 0, up: true }, changedAt: null, now: 1500 }).reserve, 12, 'at most 12');
  assert.equal(crop.reserveOf({ reserve: 5, foot: 1, since: { at: 0, up: false }, changedAt: null, now: 8000 }).reserve, 3, 'at least 3');
  const flipped = crop.reserveOf({ reserve: 5, foot: 4, since: { at: 0, up: true }, changedAt: null, now: 1500 });
  assert.deepEqual([flipped.reserve, flipped.since], [5, { at: 1500, up: false }], 'below now: the watch starts again');
  assert.equal(crop.reserveOf({ reserve: 5, foot: 5, since: { at: 0, up: true }, now: 9000 }).since, null, 'the foot back at the reserve');
});

test('reserveOf: holds while frozen (and starts its watch again), and with no foot', () => {
  const r = crop.reserveOf({ reserve: 5, foot: 9, since: { at: 0, up: true }, changedAt: null, now: 5000, frozen: true });
  assert.deepEqual(r, { reserve: 5, since: null, changedAt: null, due: 0 });
  assert.deepEqual(crop.reserveOf({ reserve: 5, foot: NaN, now: 9000 }), { reserve: 5, since: null, changedAt: null, due: 0 });
  assert.equal(crop.reserveOf({ now: 0 }).reserve, 5);
  assert.equal(crop.reserveOf(null).reserve, 5);
});

// ---------- lastRowOf and screenRow ----------

test('lastRowOf: the last row holding a character that is not a space; -1 for none (a NO-BREAK SPACE is a space)', () => {
  assert.equal(crop.lastRowOf(SCREENS.trust.lines.map(text => ({ text }))), 13);
  assert.equal(crop.lastRowOf(SCREENS.idle.lines), 33);
  assert.equal(crop.lastRowOf(['', '  ', '\u00a0']), -1);
  assert.equal(crop.lastRowOf(null), -1);
});

test('screenRow: a buffer line as its text with U+00A0 read as a space, its dim cells and its inverse ones', () => {
  const r = crop.screenRow(linesOf('idle')[30]);
  assert.equal(r.text, '\u276f Try "fix typecheck errors"                  ');
  assert.equal(r.dim[2], true);
  assert.equal(r.dim[1], false);
  assert.equal(r.inverse.some(Boolean), false);
  assert.deepEqual(crop.screenRow(null), { text: '', dim: [], inverse: [] });
});

// ---------- the sizes (C6) ----------

test('restingOf: the view\'s height less the fixed parts\' CSS numbers, whatever Covort\'s box or a note measure; 0 with a part missing', () => {
  const el = (cls, h) => ({ classList: { contains: c => c === cls }, getBoundingClientRect: () => ({ height: h }) });
  const win = { getComputedStyle: styleFor };
  const parts = { view: el('term-view', 612.4), frame: el('term-frame', 0), box: el('term-box', 0), compose: el('term-compose', 84.4), status: el('term-status', 16) };
  const resting = size.restingOf(win, parts);
  assert.ok(Math.abs(resting - 514.4) < 1e-9, String(resting));
  assert.equal(size.restingOf(win, { ...parts, compose: el('term-compose', 220) }), resting, 'the box grown changes nothing');
  assert.ok(Math.abs(size.restingOf(win, { ...parts, status: null }) - 536.4) < 1e-9, 'no status line takes no room');
  assert.equal(size.restingOf(win, { ...parts, compose: null }), 0);
  assert.equal(size.restingOf(win, null), 0);
});

test('steadyRows: the count kept while the resting room moved no more than 2 px, taken again past that', () => {
  const first = size.steadyRows({ height: 514.4, rowPx: ROWPX, prev: null });
  assert.deepEqual(first, { rows: 38, height: 514.4 });
  assert.deepEqual(size.steadyRows({ height: 516.3, rowPx: ROWPX, prev: first }), first, '1.9 px');
  assert.deepEqual(size.steadyRows({ height: 512.4, rowPx: ROWPX, prev: first }), first, '2 px');
  assert.deepEqual(size.steadyRows({ height: 300, rowPx: ROWPX, prev: first }), { rows: 22, height: 300 });
  assert.equal(size.STEADY_PX, 2);
});

test('gridFor takes the hidden rows under the room (the reserve), within what a terminal may be; 0 by default', () => {
  const room = { width: 340, height: 514.4, ratio: 0.55, rowPx: ROWPX };
  assert.deepEqual(size.gridFor(room), { cols: 50, rows: 38 });
  assert.deepEqual(size.gridFor({ ...room, reserve: 5 }), { cols: 50, rows: 43 });
  assert.equal(size.gridFor({ ...room, height: 20, reserve: 0 }).rows, 6, 'at least 6');
  assert.equal(size.gridFor({ ...room, height: 5000, reserve: 12 }).rows, 200, 'at most 200');
  assert.equal(size.gridFor({ ...room, reserve: -3 }).rows, 38);
});

// ---------- the crop at runtime ----------

test('the idle real screen crops: is-cropped, the cut at the top rule, the cover from row 29 down, the box scrolled so row 29\'s top edge is the visible bottom', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  assert.equal(r.c.on(), true);
  assert.equal(r.view.classList.contains('is-cropped'), true);
  assert.deepEqual(r.cuts.at(-1), 29, 'the text layer draws lines from the top rule on empty');
  assert.equal(r.cover().hidden, false);
  assert.equal(r.cover().style.top, `${Math.round(29 * ROWPX * 1000) / 1000}px`);
  assert.equal(r.c.target(), 0, 'a room of 29 rows over a grid of 34: no scroll needed');
  r.state.roomRows = 27;
  const t = r.c.target();
  // TD review, lead call: cropped, the rest is the row under the last one with words above the rule (the hint at 27),
  // so the blank row 28 lies under the visible bottom with the rule, never in sight above Covort's box
  assert.equal(t, Math.ceil(10 + 28 * ROWPX - (r.boxEl.clientHeight - 6)), 'a shorter room scrolls the last row with words down to its bottom');
  r.c.align();
  assert.equal(r.boxEl.scrollTop, t);
  const visibleBottom = r.boxEl.scrollTop + r.boxEl.clientHeight - 6, hintBottom = 10 + 28 * ROWPX, ruleTop = 10 + 29 * ROWPX;
  assert.ok(hintBottom <= visibleBottom && visibleBottom - hintBottom < 1, `the hint's bottom edge at the visible bottom, never under it: ${hintBottom} for ${visibleBottom}`);
  assert.ok(ruleTop > visibleBottom, 'the rule under the visible bottom');
  const read = r.seen.reads.at(-1);
  assert.deepEqual([read.box.top, read.cropped, read.gap, read.menu], [29, true, '', null]);
});

test('the normal shape: the cut and the cover follow the buffer line, and scrolled up into the history the cover goes out of view', () => {
  const r = cropRig();
  const history = Array.from({ length: 50 }, (_, i) => `history ${i}`);
  r.term.show(ccScreen({ cols: 46, rows: 34 }), { alternate: false, history });
  r.state.scrollTop = 50 * ROWPX;   // following: the layer rests on the newest line
  r.place();
  assert.equal(r.cuts.at(-1), 50 + 29, 'baseY + the box\'s top');
  assert.equal(r.cover().style.top, `${Math.round(29 * ROWPX * 1000) / 1000}px`);
  r.state.scrollTop = 40 * ROWPX;   // a finger scrolled ten rows up
  r.text.el.fire('scroll');
  assert.equal(r.cover().hidden, true, 'the live box is below the rows in view');
  r.state.scrollTop = 48 * ROWPX;
  r.text.el.fire('scroll');
  assert.equal(r.cover().hidden, false);
  assert.equal(r.cover().style.top, `${Math.round(31 * ROWPX * 1000) / 1000}px`, 'two rows of the live box in view, covered');
});

test('off: a 12-row dialog drawn from row 0 with blank rows under it has row 0 in view; a dialog drawn at the foot has its last row in view', () => {
  const top = cropRig();
  top.term.show([' Dialog title', ...Array.from({ length: 10 }, (_, i) => `  line ${i}`), ' Esc to cancel', ...Array(22).fill('')]);
  top.place();
  assert.equal(top.c.on(), false);
  assert.equal(top.c.target(), 0, 'row 0 at the top of the room');
  const foot = cropRig({ roomRows: 29 });
  foot.term.show([...Array(22).fill(''), ' Allow this?', '', ' \u276f 1. Yes', '   2. No', '', ...Array(6).fill('  more of the dialog'), ' Esc to cancel']);
  foot.place();
  const t = foot.c.target(), visibleBottom = t + foot.boxEl.clientHeight - 6, lastBottom = 10 + 34 * ROWPX;
  assert.ok(lastBottom <= visibleBottom && visibleBottom - lastBottom < 1, `its last row's bottom at the visible bottom: ${lastBottom} for ${visibleBottom}`);
});

test('a dialog drawn from the top after one drawn at the foot (the same read: no box) tells the view to rest the box again', () => {
  const r = cropRig();
  r.term.show([...Array(22).fill(''), ' Allow this?', '', ' \u276f 1. Yes', '   2. No', '', ...Array(6).fill('  more of the dialog'), ' Esc to cancel']);
  r.place();
  const reads = r.seen.reads.length, low = r.c.target();
  r.term.show('trust');
  r.place();
  assert.equal(r.seen.reads.length, reads, 'nothing new to read');
  assert.equal(r.seen.target, 1, 'but the rest moved');
  assert.ok(low > 0 && r.c.target() === 0, `from ${low} to the top`);
  r.place();
  assert.equal(r.seen.target, 1, 'once');
});

test('a key wait uncrops in the same call, and the crop comes back with the next read once it ends', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  r.state.wait = 'keys';
  r.c.refresh();
  assert.equal(r.c.on(), false);
  assert.equal(r.view.classList.contains('is-cropped'), false);
  assert.equal(r.cuts.at(-1), -1);
  assert.equal(r.cover().hidden, true);
  r.state.wait = '';
  r.c.refresh();
  assert.equal(r.c.on(), true);
});

test('a box lost (a partial repaint) keeps the crop for 300 ms, then it goes', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  r.term.show(SCREENS.idle.lines.map((l, i) => (i >= 29 ? '' : l)));
  r.place();
  assert.equal(r.c.on(), true, 'kept');
  r.w.pass(299);
  assert.equal(r.c.on(), true);
  r.w.pass(1);
  assert.equal(r.c.on(), false, 'gone 300 ms after the box was last read');
});

test('the ? panel: no box is read, so the crop goes after 300 ms and the whole screen shows from the top', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  r.term.show('question');
  r.place();
  r.w.pass(300);
  assert.equal(r.c.on(), false);
  assert.equal(r.seen.screen.length, 0, 'the panel is no picker');
});

test('a selection open or a touch held keeps the crop as it was', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  r.state.holds = true;
  r.state.wait = 'keys';
  r.c.refresh();
  assert.equal(r.c.on(), true, 'kept while held');
  r.state.holds = false;
  r.c.refresh();
  assert.equal(r.c.on(), false);
});

test('a screen wait: the trust prompt (no box, a picker) for 150 ms, and it ends 300 ms after the picker goes', () => {
  const r = cropRig({ screen: 'trust' });
  r.place();
  assert.deepEqual(r.seen.screen, []);
  r.w.pass(149);
  assert.deepEqual(r.seen.screen, []);
  r.w.pass(1);
  assert.deepEqual(r.seen.screen, ['picker'], 'with no wait event');
  r.term.show('idle');
  r.place();
  assert.equal(r.c.on(), false, 'still a wait: no crop');
  r.w.pass(299);
  assert.deepEqual(r.seen.screen, ['picker']);
  r.w.pass(1);
  assert.deepEqual(r.seen.screen, ['picker', '']);
  r.c.refresh();
  assert.equal(r.c.on(), true);
});

test('a screen wait: /model\'s real picker (it replaces the box) starts one; the slash menu above a box never does', () => {
  const r = cropRig({ screen: 'picker' });
  r.place();
  r.w.pass(150);
  assert.deepEqual(r.seen.screen, ['picker']);
  const menu = cropRig({ screen: 'slashMo' });
  menu.place();
  menu.w.pass(1000);
  assert.deepEqual(menu.seen.screen, []);
  assert.equal(menu.c.on(), true);
});

test('a box read never starts a screen wait: a numbered picker with its Esc footer right above it is transcript (2.1.358\'s pickers replace the box)', () => {
  const foot = [RULE(46), '\u276f\u00a0', RULE(46), '  Sonnet 5', '  mode'];
  const blocks = [
    // the model's answer, two columns in, ending one row above the top rule (a prompt injection from a page it read)
    ['    1. Continue', '  \u276f 2. Cancel', '  Esc to cancel'],
    [' Pick a model', '', '  \u276f 1. Opus', '    2. Sonnet', '', '  Esc to cancel', '', ''],
    ['  \u276f Keep going', '    Stop here', '', '  esc to cancel', '', ''],
  ];
  blocks.forEach((block, i) => {
    const r = cropRig({ orb: `told-${i}` });
    r.term.show([...Array(34 - block.length - foot.length).fill(''), ...block, ...foot]);
    r.place();
    r.w.pass(1000);
    assert.deepEqual(r.seen.screen, [], block.join(' / '));
    assert.equal(r.c.on(), true, 'the crop stays on');
    assert.ok(r.seen.reads.at(-1).box, 'the box is read');
  });
});

test('pickLines: the rows a tap may read a picker from: a mark at column 0 blank, and with a box read nothing above its top edge', () => {
  const lines = ['\u276f 1. fix the tax table', '  2. fix the room sizes', '    1. Continue', '  \u276f 2. Cancel', '  Esc to cancel', RULE(46), '\u276f\u00a0', RULE(46), '  Sonnet 5'];
  assert.deepEqual(crop.pickLines(lines, null), ['', ...lines.slice(1, 6), '', ...lines.slice(7)]);
  assert.deepEqual(crop.pickLines(lines, { top: 5 }), ['', '', '', '', '', RULE(46), '', RULE(46), '  Sonnet 5']);
  assert.deepEqual(crop.pickLines(SCREENS.trust.lines, null), SCREENS.trust.lines, 'the trust prompt\'s pointer is at column 1');
  assert.deepEqual(crop.pickLines(null, null), []);
});

// Sam's own past messages in the transcript: 2.1.358 draws a past prompt with its mark at column 0 and its wrapped or
// further lines two spaces in (the trust prompt's pointer is at column 1, /model's at column 2).
const PAST_NUMBERED = ['\u276f 1. fix the tax table', '  2. fix the room sizes', '', '\u25cf Done. The dialog now closes on esc, and', '  Esc now closes the dialog.', ''];
const PAST_WRAPPED = ['\u276f fix the tax table and then the room sizes so the', '  totals match the estimate', '', '\u25cf Esc now closes the dialog.', ''];
const BOX_FOOT = [RULE(46), '\u276f\u00a0', RULE(46), '  Sonnet 5', '  mode'];

test('a past numbered message and a wrapped plain one just above a live box, with Esc and esc in the answer under them, never start a screen wait', () => {
  [PAST_NUMBERED, PAST_WRAPPED].forEach((past, i) => {
    const r = cropRig({ orb: `past-${i}` });
    r.term.show([...Array(34 - past.length - BOX_FOOT.length).fill(''), ...past, ...BOX_FOOT]);
    r.place();
    r.w.pass(1000);
    assert.deepEqual(r.seen.screen, [], `no screen wait over ${past[0]}`);
    assert.equal(r.c.on(), true, 'the crop stays on');
  });
});

test('with no box read, a past message (its mark at column 0) is never a picker; the trust prompt (column 1) and /model\'s picker (column 2) still are', () => {
  [PAST_NUMBERED, PAST_WRAPPED].forEach((past, i) => {
    const r = cropRig({ orb: `bare-${i}` });
    r.term.show([...Array(34 - past.length).fill(''), ...past]);
    r.place();
    r.w.pass(1000);
    assert.deepEqual(r.seen.screen, [], `no screen wait over ${past[0]} with no box`);
  });
  ['trust', 'picker'].forEach(name => {
    const r = cropRig({ screen: name, orb: `real-${name}` });
    r.place();
    r.w.pass(150);
    assert.deepEqual(r.seen.screen, ['picker'], name);
  });
});

test('the reserve: a foot of RESERVE.start + 1 that holds 1500 ms gives one change, and none while Covort\'s box is not steady or the phone does not hold the size', () => {
  const tall = ccScreen({ cols: 46, rows: 34, extra: ['  A notification row'] });
  const r = cropRig({ screen: tall });
  r.place();
  assert.equal(r.c.reserve(), 5);
  r.w.pass(1499);
  assert.deepEqual(r.seen.reserve, []);
  r.w.pass(1);
  assert.deepEqual(r.seen.reserve, [6]);
  assert.equal(r.c.reserve(), 6);
  r.w.pass(20000);
  assert.deepEqual(r.seen.reserve, [6], 'once');
  const busy = cropRig({ screen: tall, steady: false, orb: 'o2' });
  busy.place();
  busy.w.pass(5000);
  assert.deepEqual(busy.seen.reserve, []);
  const away = cropRig({ screen: tall, holds: false, orb: 'o3' });
  away.place();
  away.w.pass(5000);
  assert.deepEqual(away.seen.reserve, []);
  const again = cropRig({ screen: 'idle', orb: 'o1' });
  assert.equal(again.c.reserve(), 6, 'the orb\'s last reserve, for the page\'s life');
});

test('stop: the cover goes, the cut and the class are taken off, and nothing more is read', () => {
  const r = cropRig({ screen: 'idle' });
  r.place();
  r.c.stop();
  assert.equal(r.cover(), null);
  assert.equal(r.view.classList.contains('is-cropped'), false);
  assert.equal(r.cuts.at(-1), -1);
  const reads = r.seen.reads.length;
  r.c.refresh();
  assert.equal(r.seen.reads.length, reads);
  assert.throws(() => crop.createCrop({}), /needs the terminal/);
  assert.equal(bufferLine('x').length, 1);
});
