'use strict';
// A helper's viewer as an open orb is now (SQ, 2026-12-11): a square of its model's water by default, and a rectangle
// when a corner is dragged. The part's viewer.resize door sets the window's bounds from a corner drag the page reports
// (lib/viewer-drag.js over lib/resize.js fromCorner: the opposite corner stays put, the smallest glass and the display
// hold it, near square snaps to square, Shift keeps it square), and the size is remembered for the session. The page is
// read as text: its square of water and its rounded face, the grips, the hit test on the rounded rectangle, and the
// teammate's small orb that stays round. The fake app is test/fixtures/viewer-part/rig.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const resize = require('../lib/resize.js');
const drags = require('../lib/viewer-drag.js');
const part = require('../parts/36-viewer.js');
const { PEER_ORB, AREA, fakeWin, rig, sat, writeStatus, viewerFor } = require('./fixtures/viewer-part/rig');

const PAGE = fs.readFileSync(path.join(__dirname, '..', 'viewer.html'), 'utf8');
const SAY = Object.freeze({
  how: 'Say which corner is dragged (nw, ne, sw or se), how far in px (dx and dy), and whether the drag starts, moves or ends.',
  notResizable: 'Only a helper\'s viewer is resized from its corners.',
  noDrag: 'That corner drag had not started, so the window was left as it was.',
  otherCorner: 'That is not the corner the drag started from, so the window was left as it was.',
});
const LEAST = Object.freeze({ w: 400, h: 320 });
// The helper's viewer opens beside its orb (600, 300, 230 by 204 in the rig): to its right, centred on it.
const OPENED = Object.freeze({ x: 600 + 230 + part.GAP, y: 300 + (204 - part.SIZES.sat.height) / 2, ...part.SIZES.sat });

async function helper(t, over) {
  const r = rig(t, over);
  writeStatus(r, [sat()]);
  const win = await viewerFor(r, 'toolu_bg1');
  const drag = (phase, corner, dx, dy, shift) => r.viewerCall('viewer.resize', { phase, corner, dx, dy, ...(shift === undefined ? {} : { shift }) }, win);
  return { r, win, drag };
}

// ---------- the part: viewer.resize ----------

test('the viewer.resize door is open to viewers only, and a helper\'s viewer opens square with see-through room round its glass', async t => {
  const { r, win } = await helper(t);
  assert.ok(r.ctx.doors.has('viewer.resize'));
  assert.deepEqual(await r.orbCall('viewer.resize', { phase: 'start', corner: 'se' }), { error: 'The viewer.resize door is not open to this window.' });
  assert.deepEqual(win.getBounds(), OPENED);
  assert.equal(part.SIZES.sat.width, part.SIZES.sat.height, 'square by default');
  assert.equal(part.SIZES.sat.width - 2 * drags.PAD, 440, 'the glass keeps today\'s size');
  assert.deepEqual(drags.LEAST, { w: resize.LIMITS.orb.min.w + 2 * drags.PAD, h: resize.LIMITS.orb.min.h + 2 * drags.PAD },
    'the window\'s smallest size is the smallest open orb\'s glass and the room round it');
});

test('dragging a corner resizes the window from the opposite corner, freely in both directions, into a rectangle', async t => {
  const { win, drag } = await helper(t);
  assert.deepEqual(await drag('start', 'se', 0, 0), { ok: true, width: 500, height: 500 });
  assert.deepEqual(await drag('move', 'se', 260, 20), { ok: true, x: OPENED.x, y: OPENED.y, width: 760, height: 520, square: false });
  assert.deepEqual(win.getBounds(), { x: OPENED.x, y: OPENED.y, width: 760, height: 520 });
  assert.deepEqual(await drag('move', 'se', 40, -100), { ok: true, x: OPENED.x, y: OPENED.y, width: 540, height: 400, square: false },
    'each move counts from where the press began, not from the last move');
  assert.deepEqual(await drag('end', 'se', 40, -100), { ok: true, x: OPENED.x, y: OPENED.y, width: 540, height: 400, square: false });
  assert.deepEqual(await drag('start', 'nw', 0, 0), { ok: true, width: 540, height: 400 });
  assert.deepEqual(await drag('move', 'nw', 100, 50), { ok: true, x: OPENED.x + 100, y: OPENED.y + 50, width: 440, height: 350, square: false },
    'from the top left corner the bottom right one stays put');
  assert.deepEqual(await drag('move', 'nw', -60, -40), { ok: true, x: OPENED.x - 60, y: OPENED.y - 40, width: 600, height: 440, square: false });
});

test('within 12 px of square the window snaps to square, and Shift keeps it square', async t => {
  const { drag } = await helper(t);
  await drag('start', 'se', 0, 0);
  const near = await drag('move', 'se', 100, 108);
  assert.deepEqual([near.width, near.height, near.square], [604, 604, true], 'about square is square, so getting back is easy');
  const held = await drag('move', 'se', 200, 20, true);
  assert.deepEqual([held.width, held.height, held.square], [700, 700, true], 'Shift follows the side the hand moved most');
  const tall = await drag('move', 'se', 10, -120, true);
  assert.deepEqual([tall.width, tall.height], [400, 400]);
  assert.equal(resize.SNAP, 12);
});

test('the window never goes below the smallest glass, and the dragged corner stays on the display', async t => {
  const { drag } = await helper(t);
  await drag('start', 'se', 0, 0);
  const small = await drag('move', 'se', -400, -400);
  assert.deepEqual([small.width, small.height], [LEAST.w, LEAST.h]);
  const big = await drag('move', 'se', 5000, 5000);
  assert.deepEqual([big.width, big.height], [AREA.width - OPENED.x, AREA.height - OPENED.y], 'its corner stops at the work area\'s edge');
  await drag('end', 'se', 5000, 5000);
  await drag('start', 'nw', 0, 0);
  const up = await drag('move', 'nw', -5000, -5000);
  assert.deepEqual([up.x, up.y], [AREA.x, AREA.y], 'the top left corner stops at the work area\'s top left');
});

test('the size is remembered for the session: the next helper\'s viewer opens at it, beside its orb, inside the work area', async t => {
  let area = AREA;
  const { r, win, drag } = await helper(t, { deps: { workArea: () => area } });
  await drag('start', 'se', 0, 0);
  await drag('move', 'se', 260, 20);
  assert.equal((await drag('end', 'se', 260, 20)).width, 760);
  win.close();
  const again = await viewerFor(r, 'toolu_bg1');
  assert.deepEqual(again.getBounds(), { x: OPENED.x, y: 300 + (204 - 520) / 2, width: 760, height: 520 });
  again.close();
  area = { x: 0, y: 0, width: 700, height: 480 };
  const held = await viewerFor(r, 'toolu_bg1');
  assert.deepEqual([held.opts.width, held.opts.height], [700, 480], 'a smaller display holds the remembered size');
  const fresh = rig(t);
  writeStatus(fresh, [sat()]);
  const first = await viewerFor(fresh, 'toolu_bg1');
  assert.deepEqual([first.opts.width, first.opts.height], [500, 500], 'a new session starts square, at today\'s size');
});

test('a move with no drag started, after its end, or from another corner leaves the window as it was', async t => {
  const { win, drag } = await helper(t);
  assert.deepEqual(await drag('move', 'se', 10, 10), { error: SAY.noDrag });
  await drag('start', 'se', 0, 0);
  assert.deepEqual(await drag('move', 'ne', 10, 10), { error: SAY.otherCorner });
  await drag('end', 'se', 20, 20);
  assert.deepEqual(await drag('move', 'se', 200, 200), { error: SAY.noDrag }, 'a drag that ended is over');
  assert.deepEqual(win.getBounds(), { ...OPENED, width: 520, height: 520 });
});

test('viewer.resize takes only a corner, a phase, finite moves and a true or false Shift', async t => {
  const { r, win, drag } = await helper(t);
  await drag('start', 'se', 0, 0);
  const bad = [null, 'se', [], { phase: 'start' }, { phase: 'drag', corner: 'se', dx: 1, dy: 1 }, { phase: 'move', corner: 'n', dx: 1, dy: 1 },
    { phase: 'move', corner: '__proto__', dx: 1, dy: 1 }, { phase: 'move', corner: 'se', dx: '10', dy: 1 }, { phase: 'move', corner: 'se', dx: 1 },
    { phase: 'move', corner: 'se', dx: NaN, dy: 1 }, { phase: 'move', corner: 'se', dx: Infinity, dy: 1 }, { phase: 'move', corner: 'se', dx: 1, dy: 1e9 },
    { phase: 'move', corner: 'se', dx: 1, dy: 1, shift: 'yes' }];
  for (const payload of bad) assert.deepEqual(await r.viewerCall('viewer.resize', payload, win), { error: SAY.how }, JSON.stringify(payload));
  assert.deepEqual(win.getBounds(), OPENED, 'nothing it could not read moved the window');
  assert.deepEqual(await drag('move', 'se', 30.6, 0.4), { ok: true, x: OPENED.x, y: OPENED.y, width: 531, height: 500, square: false }, 'fractions of a px are rounded');
});

test('a teammate\'s orb and its card are never resized, and a window that is no viewer is refused', async t => {
  const r = rig(t);
  r.handle.tick();
  const small = r.windows[0];
  assert.deepEqual(await r.viewerCall('viewer.resize', { phase: 'start', corner: 'se' }, small), { error: SAY.notResizable });
  await r.viewerCall('peer.open', { person: 'lee', orb: PEER_ORB }, small);
  assert.deepEqual(await r.viewerCall('viewer.resize', { phase: 'start', corner: 'se' }, r.windows[1]), { error: SAY.notResizable });
  assert.deepEqual(await r.viewerCall('viewer.resize', { phase: 'start', corner: 'se' }, fakeWin()), { error: 'This window is not a viewer.' });
  assert.equal(small.getBounds().width, part.SIZES.peer.width);
});

test('a viewer\'s window stays frameless and see-through, never natively resizable, so the page draws its grips', async t => {
  const { win } = await helper(t);
  assert.deepEqual([win.opts.frame, win.opts.transparent, win.opts.resizable], [false, true, false]);
});

// ---------- lib/viewer-drag.js on its own ----------

test('readDrag answers a new object with only what a drag says, and a sentence for anything else', () => {
  const given = { phase: 'move', corner: 'nw', dx: -3, dy: 4, shift: true, extra: 'x' };
  const said = drags.readDrag(given);
  assert.deepEqual(said, { phase: 'move', corner: 'nw', dx: -3, dy: 4, shift: true });
  assert.notEqual(said, given);
  assert.deepEqual(drags.readDrag({ phase: 'end', corner: 'sw', dx: 0, dy: 0 }), { phase: 'end', corner: 'sw', dx: 0, dy: 0, shift: false });
  assert.deepEqual(drags.readDrag({ phase: 'start', corner: 'ne', dx: 'ignored' }), { phase: 'start', corner: 'ne' }, 'a start takes no move');
  assert.deepEqual(drags.readDrag({ phase: 'move', corner: 'se', dx: 20000, dy: -20000 }).dx, 20000);
  assert.deepEqual(drags.readDrag({ phase: 'move', corner: 'se', dx: 20001, dy: 0 }), { error: SAY.how });
  assert.deepEqual(drags.readDrag(undefined), { error: SAY.how });
});

test('begin keeps a copy of the bounds and the work area, frozen, so nothing the caller changes moves the drag', () => {
  const bounds = { x: 10, y: 20, width: 500, height: 500 }, area = { x: 0, y: 0, width: 1280, height: 720 };
  const drag = drags.begin(bounds, 'se', area);
  bounds.width = 1; area.width = 1;
  assert.deepEqual(drag, { start: { x: 10, y: 20, width: 500, height: 500 }, corner: 'se', area: { x: 0, y: 0, width: 1280, height: 720 } });
  assert.ok(Object.isFrozen(drag) && Object.isFrozen(drag.start) && Object.isFrozen(drag.area));
});

test('boundsFor refuses a drag that never began or another corner, and holds the dragged corner on its display', () => {
  const drag = drags.begin({ x: 100, y: 100, width: 500, height: 500 }, 'se', { x: 0, y: 0, width: 800, height: 600 });
  assert.deepEqual(drags.boundsFor(null, { corner: 'se', dx: 1, dy: 1 }), { error: SAY.noDrag });
  assert.deepEqual(drags.boundsFor(drag, { corner: 'nw', dx: 1, dy: 1 }), { error: SAY.otherCorner });
  assert.deepEqual(drags.boundsFor(drag, { corner: 'se', dx: 900, dy: 0 }), { x: 100, y: 100, width: 700, height: 500, square: false });
  assert.deepEqual(drags.boundsFor(drag, { corner: 'se', dx: 0, dy: 0, shift: true }), { x: 100, y: 100, width: 500, height: 500, square: true });
  const odd = drags.begin({ x: 0, y: 0, width: 'wide', height: 500 }, 'se', { x: 0, y: 0, width: 800, height: 600 });
  assert.match(drags.boundsFor(odd, { corner: 'se', dx: 1, dy: 1 }).error, /could not be read/, 'bounds it cannot read leave the window as it was');
});

test('openSize opens at the size left this session, else today\'s square, held inside the work area', () => {
  const today = { width: 500, height: 500 }, area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(drags.openSize(null, today, area), today);
  assert.deepEqual(drags.openSize({ width: 760, height: 520 }, today, area), { width: 760, height: 520 });
  assert.deepEqual(drags.openSize({ width: 100, height: 3000 }, today, area), { width: LEAST.w, height: 1040 });
  assert.deepEqual(drags.openSize({ width: 760, height: 520 }, today, { x: 0, y: 0, width: 360, height: 300 }), { width: 360, height: 300 }, 'a smaller display wins');
  assert.deepEqual(drags.openSize({ width: 'big', height: 520 }, today, area), today, 'a size it cannot read is today\'s square');
});

// ---------- the page, read as text ----------

// The declarations of the rule whose selector is exactly this, at the start of its own line in the page's style.
const css = selector => {
  const m = new RegExp(`(?:^|\\n)[ \\t]*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(PAGE);
  return m ? m[1] : '';
};

test('the page lays the helper\'s glass out from its own window, with the same see-through room as the part', () => {
  assert.match(PAGE, new RegExp(`\\bPAD = ${drags.PAD}\\b`), 'viewer.html and lib/viewer-drag.js agree on the room round the glass');
  assert.match(PAGE, /innerWidth - 2 \* PAD/);
  assert.match(PAGE, /innerHeight - 2 \* PAD/);
  assert.match(PAGE, /addEventListener\('resize'/, 'it lays itself out again when the shell sets its bounds');
  assert.match(PAGE, /view = \{ box: \{ w, h, round: WATER\.roundOf\(w, h\) \} \};/, 'its glass is a rounded rectangle with the corners of lib/water.js');
  assert.doesNotMatch(PAGE, /WATER\.boxView\(|WATER\.bandOf\(/, 'an open helper has no water band (ID, 2026-12-11)');
  assert.match(css('body.as-sat .blob'), /left:var\(--pad\); top:var\(--pad\); right:var\(--pad\); bottom:var\(--pad\)/);
  assert.doesNotMatch(PAGE, /DIAMETER = \{ sat:/, 'the helper has no diameter any more');
});

// Only a helper's viewer has a face (a teammate's orb at rest hides it, and a card has no glass), so its rules are .face's.
test('the helper\'s face is the whole glass with its corners, a thin edge and a glow in its orb\'s colour, and its round buttons are 7 px rounded squares', () => {
  const face = css('.face');
  assert.match(face, /inset:\s*0;/);
  assert.match(face, /border-radius:\s*var\(--round\)/);
  assert.match(face, /border:\s*1\.5px solid var\(--glass\)/, 'the edge is the orb\'s own colour');
  assert.doesNotMatch(face, /border-radius:\s*50%/);
  assert.match(css('.halo'), /box-shadow:0 0 22px 2px rgba\(var\(--glow-rgb\), \.85\)/, 'and so is the glow, in a light tone of it');
  assert.match(css('body.as-sat .water, body:not(.as-sat) .halo'), /display:none/, 'no water band; the glow is the helper\'s alone');
  assert.match(PAGE, /OPEN\.styleOf\(OPEN\.glowOf\(\{ look: glass\.glow === 'working' \? 'working' : '', seconds: phase, paused: still\(\) \}\)\)\.opacity/, 'it breathes while the helper runs');
  assert.match(PAGE, /st\.chip = OPEN\.satChipOf\(v\.state\)/, 'its state is a chip in its head row');
  assert.match(css('.face .rnd'), /border-radius:\s*7px/);
  assert.match(css('.rnd'), /border-radius:\s*50%/, 'the card\'s buttons are not on an open square, and stay round');
  assert.match(css('body.as-peer .face'), /display:none/, 'a teammate\'s orb at rest shows no face');
});

test('inside the square the helper reads as a rectangle: the head row on top, Plain or the Terminal in the middle, its time, its orb and Stop below', () => {
  assert.match(css('.face'), /display:\s*grid/);
  assert.match(css('.face .cap'), /grid-row:\s*1/);
  assert.match(css('.face .cap'), /justify-content:\s*space-between/, 'what it is on the left, close on the right');
  assert.match(css('.views'), /grid-row:\s*1/);
  assert.match(css('.views'), /justify-self:\s*center/);
  assert.match(css('.views'), /-webkit-app-region:\s*no-drag/, 'the views switch sits on the head row, which drags the window');
  for (const sel of ['.plain', '.screen']) assert.match(css(sel), /grid-row:\s*3/, sel);
  for (const [sel, row] of [['.meta', 4], ['.from', 5], ['.stoprow', 6], ['.stopsay', 6]]) assert.match(css(`.face ${sel}`), new RegExp(`grid-row:\\s*${row}`), sel);
  assert.match(css('.face .stoprow + .stopsay'), /grid-column:\s*2/, 'what Stop does sits beside it');
  assert.doesNotMatch(PAGE, /inset:4\.5%|left:13%|top:23%/, 'nothing is laid out for a circle any more');
});

test('four corner grips, each a 20 px hit area with an L-shaped mark shown on hover, send the drag at most once a frame', () => {
  for (const corner of ['nw', 'ne', 'sw', 'se']) assert.match(PAGE, new RegExp(`'${corner}'`), corner);
  assert.match(css('.grip'), /width:\s*20px/);
  assert.match(css('.grip'), /height:\s*20px/);
  assert.match(css('.grip.nw, .grip.se'), /cursor:\s*nwse-resize/);
  assert.match(css('.grip.ne, .grip.sw'), /cursor:\s*nesw-resize/);
  assert.match(css('.grip:hover::after, .grip.held::after'), /opacity:\s*1/);
  assert.match(PAGE, /call\('viewer\.resize', \{ phase: 'start'/);
  assert.match(PAGE, /call\('viewer\.resize', \{ phase: 'end'/);
  assert.match(PAGE, /requestAnimationFrame\(sendResize\)/, 'moves are sent from the next animation frame, the last one only');
  assert.match(PAGE, /REFIT_MS = 100\b/, 'the terminal refits at most every 100 ms while the window changes');
});

test('the helper is held on its rounded rectangle; the teammate\'s small orb keeps its circle and its drop', () => {
  assert.match(PAGE, /WATER\.inBox\(x - [^,]+, y - [^,]+, view\.box, SLOP\)/);
  assert.match(PAGE, /onGrip\(x, y\)/, 'a grip just outside the glass still takes the pointer');
  assert.match(PAGE, /Math\.hypot\(x - r\.left - r\.width \/ 2, y - r\.top - r\.height \/ 2\) <= r\.width \/ 2 \+ SLOP/, 'the peer is still a circle');
  assert.match(PAGE, /WATER\.orbView\(\{ open: false, look, diameter: PEER_DIAMETER/);
  assert.match(PAGE, /PEER_DIAMETER = 116\b/);
  assert.match(css('body.as-peer'), /--d:116px/);
});
