'use strict';
// The keyboard never makes Claude Code draw again (TD decisions 9 and 10, contracts C2 and C3): keyboardOf reads the
// keyboard from the page's viewport or from the visual viewport (a hardware keyboard's bar and any shortness while a field
// has the focus count as up; a zoom never does); gridFor's fill counts a part row; heldClaim keeps the room and the
// columns from before the keyboard while it is up, claims a turn's new columns with the kept rows, and measures afresh
// once it is down after a claim made while it was up. On the view (made-up page, the stand-ins of
// test/fixtures/phone/tc-term-fakes.js): no size post for an instant, a sliding, a 55 px or a short keyboard round; one
// for a room change or a reserve change with the keyboard down; a foot held with the keyboard up claims only once it is
// down; a turn with it up claims the new columns and the kept rows, then the resting room once it is down; a claim on
// its way changes nothing locally (no new rows, the font kept at 12 px); with the keyboard up a short session keeps its
// header and last line in view, and a longer one rests its last line at the visible bottom, which a finger never
// scrolls past. A paired computer still claims on the keyboard (test/phone-term.test.js, unchanged).
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('./fixtures/phone/tc-term-fakes');

F.installStandIns();
// The crop as the view makes it, its options kept so the test can ask its holds().
const realCrop = require('../web/phone-term-crop.js');
const crops = [], made = [];
globalThis.AidinalPhoneTermCrop = Object.freeze({ ...realCrop, createCrop(o) { crops.push(o); const c = realCrop.createCrop(o); made.push(c); return c; } });
const size = require('../web/phone-term-size.js');
require('../web/phone-term.js');

test.afterEach(() => { F.stopViews(); F.resetStandIns(); crops.splice(0); made.splice(0); });

const FIXED = (1 + 8 + 1) + (10 + 6) + (2 + 48) + (6 + 16);
const RESTING = 612.4 - FIXED;
const RESERVE = realCrop.RESERVE.start;
const rowsOf = resting => Math.ceil(resting / F.ROWPX - size.PART_MIN) + RESERVE;

// ---------- keyboardOf ----------

const textarea = { tagName: 'TEXTAREA' };
const winOf = (o = {}) => ({ innerWidth: 390, innerHeight: 844, document: { activeElement: o.focused || null },
  ...(o.vv === null ? {} : { visualViewport: { height: 844, offsetTop: 0, scale: 1, ...(o.vv || {}) } }), ...(o.more || {}) });

test('keyboardOf: no visual viewport, the whole window, a zoom and a short page at rest read down; a keyboard, a 55 px bar and any shortness while a field is focused read up', () => {
  assert.deepEqual(size.keyboardOf(winOf({ vv: null })), { up: false, kb: 0, landscape: false }, 'no visual viewport');
  assert.deepEqual(size.keyboardOf(winOf()), { up: false, kb: 0, landscape: false }, '844 of 844');
  assert.deepEqual(size.keyboardOf(winOf({ vv: { height: 508 } })), { up: true, kb: 336, landscape: false });
  assert.deepEqual(size.keyboardOf(winOf({ vv: { height: 789 } })), { up: true, kb: 55, landscape: false }, 'a hardware keyboard\'s bar');
  assert.deepEqual(size.keyboardOf(winOf({ vv: { height: 820 } })), { up: false, kb: 24, landscape: false }, '24 px short with no field focused is the page at rest');
  assert.deepEqual(size.keyboardOf(winOf({ vv: { height: 820 }, focused: textarea })), { up: true, kb: 24, landscape: false }, 'with a textarea focused');
  assert.equal(size.keyboardOf(winOf({ vv: { height: 820 }, focused: { tagName: 'INPUT' } })).up, true);
  assert.equal(size.keyboardOf(winOf({ vv: { height: 820 }, focused: { tagName: 'DIV', isContentEditable: true } })).up, true, 'an editable element');
  assert.equal(size.keyboardOf(winOf({ vv: { height: 820 }, focused: { tagName: 'BUTTON' } })).up, false);
  assert.equal(size.keyboardOf(winOf({ vv: { height: 820 }, focused: { tagName: 'DIV', matches: sel => sel.includes('textarea') } })).up, true, 'matches() when the element has it');
  assert.deepEqual(size.keyboardOf(winOf({ vv: { height: 562, scale: 1.5 } })), { up: false, kb: 0, landscape: false }, 'pinch zoomed: no keyboard');
  assert.equal(size.keyboardOf(winOf({ more: { innerWidth: 844, innerHeight: 390 }, vv: { height: 190 } })).landscape, true);
  assert.deepEqual(size.keyboardOf(null), { up: false, kb: 0, landscape: false });
  assert.equal(size.KB_HOLD_PX, 40);
});

test('keyboardOf asks the page\'s viewport first: placed ahead and held reads up before any resize; a broken answer falls back to the visual viewport', () => {
  const held = winOf({ more: { AidinalPhoneViewport: { keyboard: () => ({ up: true, kb: 336, orientation: 'portrait' }) } } });
  assert.deepEqual(size.keyboardOf(held), { up: true, kb: 336, landscape: false });
  const turned = winOf({ more: { AidinalPhoneViewport: { keyboard: () => ({ up: false, kb: 0, orientation: 'landscape' }) } } });
  assert.deepEqual(size.keyboardOf(turned), { up: false, kb: 0, landscape: true });
  const odd = winOf({ vv: { height: 508 }, more: { AidinalPhoneViewport: { keyboard: () => 'up' } } });
  assert.deepEqual(size.keyboardOf(odd), { up: true, kb: 336, landscape: false }, 'not an object: the visual viewport says');
  const throws = winOf({ vv: { height: 508 }, more: { AidinalPhoneViewport: { keyboard: () => { throw new Error('gone'); } } } });
  assert.equal(size.keyboardOf(throws).up, true);
  const bad = winOf({ more: { AidinalPhoneViewport: { keyboard: () => ({ up: 'yes', kb: -4, orientation: 'sideways' }) } } });
  assert.deepEqual(size.keyboardOf(bad), { up: false, kb: 0, landscape: false }, 'only true is up, a kb under 0 is 0');
});

// ---------- gridFor with fill ----------

test('gridFor with fill counts a part row from 2 percent of a row on; without it the floor, as today', () => {
  const room = { width: 360, ratio: 0.55, rowPx: 15.6667, reserve: 5 };
  const rows = height => size.gridFor({ ...room, height, fill: true }).rows;
  assert.equal(rows(546), 35 + 5, '34.851 rows');
  assert.equal(rows(547.9), 35 + 5, '34.972 rows');
  assert.equal(rows(533.2), 35 + 5, '34.034 rows');
  assert.equal(rows(532.8), 34 + 5, '34.008 rows: a sliver under 2 percent does not count');
  assert.equal(rows(15.6667 * 34), 34 + 5, 'a whole number of rows');
  assert.equal(size.gridFor({ ...room, height: 546 }).rows, 34 + 5, 'no fill: the floor');
  assert.equal(size.gridFor({ ...room, height: 546, fill: false }).rows, 34 + 5);
  assert.equal(size.gridFor({ ...room, height: 20, reserve: 0, fill: true }).rows, 6, 'never under 6');
  assert.equal(size.PART_MIN, 0.02);
});

// ---------- heldClaim ----------

test('heldClaim: up keeps the steady room and columns; a turn while up takes the new columns with the kept height; up with none takes the room, marked up', () => {
  const steady = Object.freeze({ height: 514.4, rows: 38, width: 342, rowPx: F.ROWPX, up: false, landscape: false });
  const up = { up: true, kb: 336, landscape: false };
  const same = size.heldClaim({ kb: up, steady, room: { width: 342, height: 182.4 }, rowPx: F.ROWPX });
  assert.deepEqual([same.width, same.height], [342, 514.4]);
  assert.equal(same.steady, steady, 'the same steady');
  const home = size.heldClaim({ kb: up, steady, room: { width: 350, height: 182.4 }, rowPx: F.ROWPX });
  assert.equal(home.width, 342, 'the columns held while the card is wider with the keyboard up');
  const turned = size.heldClaim({ kb: { up: true, kb: 200, landscape: true }, steady, room: { width: 800, height: 90 }, rowPx: F.ROWPX });
  assert.deepEqual([turned.width, turned.height], [800, 514.4], 'the new columns, the kept rows');
  assert.deepEqual(turned.steady, { ...steady, width: 800, landscape: true, up: true });
  const again = size.heldClaim({ kb: { up: true, kb: 200, landscape: true }, steady: turned.steady, room: { width: 800, height: 90 }, rowPx: F.ROWPX });
  assert.deepEqual([again.width, again.height], [800, 514.4], 'still up, sideways: held');
  const none = size.heldClaim({ kb: up, steady: null, room: { width: 342, height: 182.4 }, rowPx: F.ROWPX });
  assert.deepEqual([none.width, none.height, none.steady.up, none.steady.height, none.steady.width], [342, 182.4, true, 182.4, 342]);
  const other = size.heldClaim({ kb: up, steady: { ...steady, rowPx: 15 }, room: { width: 342, height: 182.4 }, rowPx: F.ROWPX });
  assert.deepEqual([other.height, other.steady.up], [182.4, true], 'a steady of another row is none');
});

test('heldClaim: down after a steady marked up measures afresh; down within 2 px of a down steady keeps its height; the steady passed in is never changed', () => {
  const marked = Object.freeze({ height: 182.4, rows: 14, width: 342, rowPx: F.ROWPX, up: true, landscape: false });
  const fresh = size.heldClaim({ kb: { up: false, kb: 0, landscape: false }, steady: marked, room: { width: 342, height: 514.4 }, rowPx: F.ROWPX });
  assert.deepEqual([fresh.width, fresh.height], [342, 514.4]);
  assert.deepEqual(fresh.steady, { rows: 38, height: 514.4, width: 342, rowPx: F.ROWPX, up: false, landscape: false });
  const down = Object.freeze({ ...fresh.steady });
  const kept = size.heldClaim({ kb: { up: false, kb: 0, landscape: false }, steady: down, room: { width: 342, height: 515.9 }, rowPx: F.ROWPX });
  assert.equal(kept.height, 514.4, 'within 2 px');
  const moved = size.heldClaim({ kb: { up: false, kb: 0, landscape: false }, steady: down, room: { width: 342, height: 517 }, rowPx: F.ROWPX });
  assert.equal(moved.height, 517);
  const sideways = size.heldClaim({ kb: { up: false, kb: 0, landscape: true }, steady: down, room: { width: 800, height: 515 }, rowPx: F.ROWPX });
  assert.deepEqual([sideways.height, sideways.width, sideways.steady.landscape], [515, 800, true], 'turned with the keyboard down: measured afresh');
  assert.deepEqual(marked, { height: 182.4, rows: 14, width: 342, rowPx: F.ROWPX, up: true, landscape: false });
  const empty = size.heldClaim(null);
  assert.deepEqual([empty.width, empty.height, empty.steady.up], [0, 0, false]);
});

// ---------- the view on the made-up page ----------

// The view running at the grid it claimed, the computer having taken it, a 2.1.358 screen drawn at that grid.
async function running(o = {}) {
  const r = await F.tcViewRig(o);
  r.replay();
  await r.take();
  await r.take(o.screen || ((cols, rows) => F.ccScreen({ cols, rows })));
  r.w.frame(4);
  return r;
}
// The size posts that asked for a new grid (the 20 s renewals of the one held are no claim).
const claims = r => r.sizePosts().filter((p, i, all) => !i || p.body.cols !== all[i - 1].body.cols || p.body.rows !== all[i - 1].body.rows);
const settleAll = async r => { r.w.pass(200); await r.answerAll(); r.w.frame(4); };
const focus = r => r.compose.area.focus({ preventScroll: true });
const blur = r => r.compose.area.blur();

test('the view claims the room plus the reserve with a part row counted: ceil(resting / row - 0.02) + 5', async () => {
  const r = await running();
  assert.deepEqual(r.sizePosts()[0].body, { cols: 46, rows: rowsOf(RESTING) });
  assert.equal(claims(r).length, 1);
});

test('an instant keyboard round of 336 px (the view 612.4 to 280.4 and back) posts nothing, twice', async () => {
  const r = await running();
  const before = claims(r).length;
  for (let i = 0; i < 2; i += 1) {
    focus(r);
    r.keyboard(336);
    await settleAll(r);
    r.keyboard(0);
    blur(r);
    r.v.fit();
    await settleAll(r);
  }
  r.w.pass(3000);
  await r.answerAll();
  assert.equal(claims(r).length, before, JSON.stringify(r.sizePosts().map(p => p.body)));
});

test('a keyboard sliding in 8 steps 40 ms apart posts nothing, up and down', async () => {
  const r = await running();
  const before = claims(r).length;
  focus(r);
  for (let i = 1; i <= 8; i += 1) { r.keyboard(42 * i); r.w.pass(40); }
  await settleAll(r);
  for (let i = 7; i >= 0; i -= 1) { r.keyboard(42 * i); r.w.pass(40); }
  blur(r);
  await settleAll(r);
  assert.equal(claims(r).length, before);
});

test('a hardware keyboard\'s 55 px bar posts nothing', async () => {
  const r = await running();
  const before = claims(r).length;
  focus(r);
  r.keyboard(55);
  await settleAll(r);
  r.keyboard(0);
  blur(r);
  await settleAll(r);
  assert.equal(claims(r).length, before);
});

test('a round that comes back short (844 to 508 to 820 with the words focused) posts nothing, nor the blur that rests the page, nor 820 then 844 focused', async () => {
  const r = await running();
  const before = claims(r).length;
  focus(r);
  r.keyboard(336, 276.4);
  await settleAll(r);
  r.keyboard(24, 588.4);
  await settleAll(r);
  assert.equal(claims(r).length, before, 'short with the words focused: held');
  blur(r);
  r.lay.viewHeight = 612.4;   // the page rested at the window's height (TD 5e), the visual viewport still 820
  r.v.fit();
  await settleAll(r);
  assert.equal(claims(r).length, before, 'the blur: down, the same room');
  focus(r);
  r.keyboard(24, 588.4);
  await settleAll(r);
  r.keyboard(0, 612.4);
  await settleAll(r);
  blur(r);
  assert.equal(claims(r).length, before);
});

test('a room 120 px shorter with the keyboard down posts once with the part row counted, and once when it comes back', async () => {
  const r = await running();
  const before = claims(r).length;
  r.lay.viewHeight -= 120;
  r.v.fit();
  await r.take();
  assert.equal(claims(r).length, before + 1);
  assert.equal(r.sizePosts().at(-1).body.rows, rowsOf(RESTING - 120));
  r.lay.viewHeight += 120;
  r.v.fit();
  await r.take();
  assert.equal(claims(r).length, before + 2);
  assert.equal(r.sizePosts().at(-1).body.rows, rowsOf(RESTING));
});

test('a foot of 6 held 3000 ms with the keyboard up posts nothing (the crop\'s holds is false while up), then once 1500 ms after it closes', async () => {
  const r = await running({ orb: 'o-foot' });
  const before = claims(r).length, rows = r.sizePosts().at(-1).body.rows;
  const holds = crops.at(-1).holds;
  assert.equal(holds(), true, 'down: the phone holds the size');
  focus(r);
  r.keyboard(336);
  assert.equal(holds(), false, 'up: the reserve waits');
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows, extra: ['  A notification row'] }));
  r.w.frame(4);
  r.w.pass(3000);
  await r.answerAll();
  assert.equal(claims(r).length, before);
  r.keyboard(0);
  blur(r);
  assert.equal(holds(), true);
  r.w.pass(1499);
  await r.answerAll();
  assert.equal(claims(r).length, before, 'the foot\'s 1500 ms start once the keyboard is down');
  r.w.pass(1);
  await settleAll(r);
  assert.equal(claims(r).length, before + 1);
  assert.equal(r.sizePosts().at(-1).body.rows, rows + 1);
});

test('turned with the keyboard up: one post with the new columns and the kept rows, then one of the resting room once it closes', async () => {
  const r = await running();
  const before = claims(r).length, held = r.sizePosts().at(-1).body;
  focus(r);
  r.keyboard(336);
  await settleAll(r);
  Object.assign(r.w.win, { innerWidth: 844, innerHeight: 390 });
  r.lay.width = 820;
  r.keyboard(200, 120);
  await r.take();
  assert.equal(claims(r).length, before + 1);
  const turned = r.sizePosts().at(-1).body;
  assert.notEqual(turned.cols, held.cols, 'the new columns');
  assert.equal(turned.rows, held.rows, 'the kept rows');
  r.keyboard(0, 320);
  blur(r);
  await r.take();
  assert.equal(claims(r).length, before + 2);
  assert.deepEqual(r.sizePosts().at(-1).body, { cols: turned.cols, rows: rowsOf(320 - FIXED) });
});

test('a view whose first claim is made with the keyboard up posts once from the room as it is, then once from the resting room after it closes', async () => {
  const r = await F.tcViewRig();
  focus(r);
  r.keyboard(336);
  r.replay();
  await settleAll(r);
  assert.equal(r.sizePosts().length, 1);
  assert.equal(r.sizePosts()[0].body.rows, rowsOf(280.4 - FIXED), 'the room as it is');
  await r.take();
  r.keyboard(0);
  blur(r);
  await r.take();
  assert.equal(claims(r).length, 2);
  assert.equal(r.sizePosts().at(-1).body.rows, rowsOf(RESTING));
});

test('while a re-claim is on its way nothing changes locally: no new rows drawn and the font kept at 12 px, until the computer takes it', async () => {
  const r = await running();
  r.lay.viewHeight -= 120;
  r.v.fit();
  await r.take();
  const drawn = r.t.rows, resized = [];
  const real = r.t.resize;
  r.t.resize = (c, n) => { resized.push([c, n]); real(c, n); };
  r.lay.viewHeight += 120;
  r.v.fit();
  assert.equal(r.t.options.fontSize, 12, 'the claim waits its 150 ms');
  r.w.pass(150);
  r.v.fit();
  assert.equal(r.t.options.fontSize, 12, 'the post is on its way');
  await r.answerAll();
  r.v.fit();
  r.w.frame(4);
  assert.equal(r.t.options.fontSize, 12, 'answered, the computer\'s redraw not come yet');
  assert.deepEqual(resized, [], `no rows drawn locally: ${JSON.stringify(resized)}`);
  assert.equal(r.t.rows, drawn);
  const want = r.sizePosts().at(-1).body;
  r.sources[0].fire('resize', want);
  r.w.frame(4);
  assert.deepEqual(resized.at(-1), [want.cols, want.rows], 'the screen changes once, with the computer\'s grid');
});

test('the computer taking its own size back after this phone\'s claim landed fits it by font, as before (no claim on its way)', async () => {
  const r = await running();
  r.sources[0].fire('resize', { cols: 120, rows: 40 });
  r.w.frame(4);
  assert.ok(r.t.options.fontSize < 12, `fitted by font: ${r.t.options.fontSize}`);
  assert.equal(r.t.cols, 120);
});

// ---------- the rest at the last row with words (lead call on TD review finding 2) ----------

const said = n => Array.from({ length: n }, (_, i) => `  line ${i + 1} of the answer`);
const scrollBox = (r, top) => { r.box.scrollTop = top; r.box.dispatchEvent(new F.FakeEvent('scroll')); };

test('with the keyboard up a short session keeps its header and last line in view (the box from the top), and a longer one with blank rows above Claude Code\'s box rests its last line at the visible bottom, which a finger never scrolls past', async () => {
  const r = await running();
  focus(r);
  r.keyboard(336);
  await settleAll(r);
  const crop = made.at(-1), from = r.t.rows - 5;
  assert.equal(crop.on(), true);
  assert.equal(crop.edge(), 3, '"Worked for 2m 13s" on row 2: the rest just under it');
  assert.equal(r.box.scrollTop, 0, 'the short transcript from the top, not the blank rows above Claude Code\'s box');
  r.t.show(F.ccScreen({ cols: r.t.cols, rows: r.t.rows, transcript: [...said(20), ...Array(from - 20).fill('')] }));
  r.w.frame(4);
  const visible = r.box.clientHeight - 6, rest = Math.ceil(10 + 20 * F.ROWPX - visible);
  assert.equal(crop.edge(), 20);
  assert.ok(rest > 0 && rest < Math.ceil(10 + from * F.ROWPX - visible), `the rest above the box's row: ${rest}`);
  assert.equal(r.box.scrollTop, rest, 'its last line right above Covort\'s box');
  scrollBox(r, rest + 60);
  assert.equal(r.box.scrollTop, rest, 'a finger never scrolls the blank rows under it into view');
  scrollBox(r, rest - 40);
  assert.equal(r.box.scrollTop, rest - 40, 'up into the transcript is free');
  r.keyboard(0);
  blur(r);
  r.v.fit();
  await settleAll(r);
  assert.equal(r.box.scrollTop, rest - 40, 'scrolled up, the view does not follow back');
  scrollBox(r, 0);
  r.v.fit();
  assert.equal(crop.target(), 0, 'the keyboard down: every row above the box fits the room');
});

test('a paired computer (a fine pointer) still claims when the keyboard opens', async () => {
  const r = await F.tcViewRig({ coarse: false });
  r.replay();
  await r.take();
  await r.take();
  const before = r.sizePosts().length;
  r.keyboard(336);
  await settleAll(r);
  assert.equal(r.sizePosts().length, before + 1, 'its keyboard claims, as at a9ba796');
});
