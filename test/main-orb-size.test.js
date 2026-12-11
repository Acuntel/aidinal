'use strict';
// The main orb's size (hub.js) under plain Node, on the stand-ins of test/fixtures/main-orb: it opens square, at the
// window side 580 (the glass 512 inside it), and its page drags one of four corner grips through the hub.resize doors.
// The shell resizes from the opposite corner with lib/resize.js (the main orb's smallest glass, the display's work area,
// a snap to square within 12 px, Shift keeping it square), keeps the size beside its place in the chat state, and makes
// it square again on a double-click. Nothing is shown or started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const resize = require('../lib/resize');
const { isFullSentence } = require('../lib/copy');
const { FAKE_ELECTRON, loadHub, tempDir, hubCtx, startMain, disk } = require('./fixtures/main-orb/stand-ins');

const AREA = Object.freeze({ x: 0, y: 0, width: 1600, height: 900 });
const door = (S, name, payload = null) => S.doors.run(name, payload, { kind: 'hub' });
const boundsOf = win => ({ ...win.bounds });
const centre = b => [b.x + b.width / 2, b.y + b.height / 2];

// A main orb started in a temp folder whose hub.json holds a saved place, shown.
function startWith(t, saved) {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, pos: saved, chat: [], queue: [] }));
  return startMain(t, { dir });
}

// One drag of a corner grip, as the page sends it: start, the moves (each the total since the press), end.
async function dragCorner(S, corner, moves, square = false) {
  const said = [await door(S, 'hub.resize.start', { corner })];
  for (const [dx, dy] of moves) said.push(await door(S, 'hub.resize.drag', { dx, dy, square }));
  said.push(await door(S, 'hub.resize.end'));
  return said;
}

test('the main orb\'s window says its sizes: a 580 px square by default, the glass 34 px inside it, and the smallest glass from lib/resize.js', t => {
  const startHub = loadHub(() => { throw new Error('nothing starts'); });
  assert.deepEqual(startHub.WINDOW, { side: 580, room: 34, min: { w: 420 + 68, h: 380 + 68 } });
  assert.ok(Object.isFrozen(startHub.WINDOW) && Object.isFrozen(startHub.WINDOW.min));
  assert.deepEqual(resize.LIMITS.hub.min, { w: 420, h: 380 }, 'the glass limits come from lib/resize.js');
  const page = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
  assert.match(page, /const MARGIN = 34;/, 'hub.html draws the glass the same 34 px inside its window');
  const { hub } = startMain(t);
  const b = boundsOf(hub.window());
  assert.deepEqual([b.width, b.height], [580, 580], 'square by default');
});

test('a saved place with no size opens today\'s square, and a remembered size opens as it was left, held inside the display', async t => {
  const old = startWith(t, { cx: 700, cy: 400 });
  assert.deepEqual(boundsOf(old.hub.window()), { x: 410, y: 110, width: 580, height: 580 }, 'an old state means the 580 square');
  const { S, hub } = startMain(t);
  await dragCorner(S, 'se', [[180, -60]]);
  const left = boundsOf(hub.window());
  assert.deepEqual([left.width, left.height], [760, 520]);
  const win = hub.window();
  win.destroyed = true;
  win.emit('closed');
  const again = boundsOf(hub.show());
  assert.deepEqual([again.width, again.height], [760, 520], 'a window made again keeps the size it was left at');
  assert.deepEqual(centre(again), centre(left), 'and its place');
});

test('a size kept beside the place in hub.json opens at that size at the next start, held to the smallest and the display', t => {
  const kept = startWith(t, { cx: 800, cy: 450, w: 760, h: 520 });
  assert.deepEqual(boundsOf(kept.hub.window()), { x: 420, y: 190, width: 760, height: 520 });
  const tiny = startWith(t, { cx: 800, cy: 450, w: 100, h: 90 });
  assert.deepEqual([tiny.hub.window().bounds.width, tiny.hub.window().bounds.height], [498, 448], 'never below the smallest glass, its ratio kept');
  const huge = startWith(t, { cx: 800, cy: 450, w: 9000, h: 9000 });
  assert.deepEqual([huge.hub.window().bounds.width, huge.hub.window().bounds.height], [AREA.height, AREA.height], 'never past the work area, and a square stays a square');
  const wide = startWith(t, { cx: 800, cy: 450, w: 2400, h: 1200 });
  assert.deepEqual([wide.hub.window().bounds.width, wide.hub.window().bounds.height], [1600, 800], 'a rectangle keeps its ratio');
});

test('a size fitted to a smaller display is not written back: moving it keeps the size it was left at', async t => {
  const { S, hub, dir } = startWith(t, { cx: 800, cy: 450, w: 1200, h: 1200 });
  assert.deepEqual([hub.window().bounds.width, hub.window().bounds.height], [900, 900], 'it opens as large a square as the display holds');
  await door(S, 'hub.move', { dx: 40, dy: -20 });
  await door(S, 'hub.settle');
  const pos = disk(dir).pos;
  assert.deepEqual([pos.cx, pos.cy], centre(boundsOf(hub.window())), 'the place is the new middle');
  assert.deepEqual([pos.w, pos.h], [1200, 1200], 'and the size is still the one it was left at');
  await dragCorner(S, 'se', [[-100, -60]]);
  const b = boundsOf(hub.window());
  assert.deepEqual([disk(dir).pos.w, disk(dir).pos.h], [b.width, b.height], 'a size the person drags is the one kept');
  const win = hub.window();
  win.destroyed = true;
  win.emit('closed');
  const again = boundsOf(hub.show());
  assert.deepEqual([again.width, again.height], [b.width, b.height], 'and the one it opens at again');
});

test('a corner drag resizes from the opposite corner, which stays put, and answers the size it took', async t => {
  const { S, hub } = startMain(t);
  const start = boundsOf(hub.window());
  const [began, moved, ended] = await dragCorner(S, 'se', [[180, -60]]);
  assert.deepEqual(began, { ok: true });
  assert.deepEqual(moved, { ok: true, width: 760, height: 520, square: false });
  assert.deepEqual(ended, { ok: true });
  assert.deepEqual(boundsOf(hub.window()), { x: start.x, y: start.y, width: 760, height: 520 }, 'south east: the top left stays');
  const before = boundsOf(hub.window());
  await dragCorner(S, 'nw', [[-20, -10], [-40, 30]]);
  const after = boundsOf(hub.window());
  assert.deepEqual([after.width, after.height], [800, 490], 'each move is the whole way since the press, not a step');
  assert.deepEqual([after.x + after.width, after.y + after.height], [before.x + before.width, before.y + before.height], 'north west: the bottom right stays');
});

test('within 12 px of square it snaps to square, Shift keeps it square, and it stops at the smallest glass and the work area', async t => {
  const { S, hub } = startMain(t);
  await dragCorner(S, 'se', [[100, 92]]);
  assert.deepEqual([hub.window().bounds.width, hub.window().bounds.height], [676, 676], 'snapped to a square of the average side');
  await dragCorner(S, 'se', [[50, 10]], true);
  assert.deepEqual([hub.window().bounds.width, hub.window().bounds.height], [726, 726], 'Shift keeps it square');
  await dragCorner(S, 'nw', [[2000, 2000]]);
  const small = boundsOf(hub.window());
  assert.deepEqual([small.width, small.height], [488, 448], 'the smallest glass is 420 by 380, in a window 34 px larger on each side');
  await dragCorner(S, 'se', [[9000, 9000]]);
  const big = boundsOf(hub.window());
  assert.deepEqual([big.x + big.width, big.y + big.height], [AREA.x + AREA.width, AREA.y + AREA.height], 'the dragged corner stays on the display');
});

test('the end of a drag keeps the size beside the place, and the place is the window\'s new middle', async t => {
  const { S, hub, dir } = startMain(t);
  await dragCorner(S, 'ne', [[60, -100]]);
  const b = boundsOf(hub.window());
  const pos = disk(dir).pos;
  assert.deepEqual([pos.cx, pos.cy], centre(b));
  assert.ok(pos.w === undefined || (pos.w === b.width && pos.h === b.height), 'the size goes beside the place when the chat state keeps it');
});

test('a double-click on a grip makes it square again: both sides their average, around the same middle, kept', async t => {
  const { S, hub } = startMain(t);
  await dragCorner(S, 'se', [[180, -60]]);
  const rect = boundsOf(hub.window());
  assert.deepEqual(await door(S, 'hub.resize.square'), { ok: true });
  const sq = boundsOf(hub.window());
  assert.deepEqual([sq.width, sq.height], [640, 640]);
  assert.deepEqual(centre(sq), centre(rect));
  const win = hub.window();
  win.destroyed = true;
  win.emit('closed');
  const again = boundsOf(hub.show());
  assert.deepEqual([again.width, again.height], [640, 640], 'the square is kept');
});

test('a square made near the edge of the display is held on it, and a square that is already square stays as it is', async t => {
  const { S, hub } = startMain(t);
  await dragCorner(S, 'nw', [[-600, -100]]);
  const wide = boundsOf(hub.window());
  assert.deepEqual(wide, { x: 0, y: 60, width: 1090, height: 680 }, 'a wide rectangle, to the left edge of the display');
  await door(S, 'hub.resize.square');
  const sq = boundsOf(hub.window());
  assert.deepEqual([sq.width, sq.height], [885, 885], 'the average of its sides, which fits the display');
  assert.ok(Math.abs(centre(sq)[0] - centre(wide)[0]) <= 0.5, 'across, around the same middle');
  assert.equal(sq.y, AREA.y, 'grown past the top of the work area, it is held inside it');
  await door(S, 'hub.resize.square');
  assert.deepEqual(boundsOf(hub.window()), sq, 'square already');
});

test('the resize doors check what they are given and answer only the main orb\'s own window', async t => {
  const { S, hub } = startMain(t);
  const start = boundsOf(hub.window());
  for (const bad of [null, {}, { corner: 'up' }, { corner: 'NW' }, { corner: 7 }]) {
    const r = await door(S, 'hub.resize.start', bad);
    assert.ok(isFullSentence(r.error), JSON.stringify(r));
  }
  assert.deepEqual(await door(S, 'hub.resize.drag', { dx: 10, dy: 10 }), { ok: false }, 'a drag with no press does nothing');
  assert.deepEqual(await door(S, 'hub.resize.end'), { ok: false });
  await door(S, 'hub.resize.start', { corner: 'se' });
  for (const bad of [null, { dx: 'far', dy: 0 }, { dx: 1e9, dy: 0 }, { dx: 1, dy: NaN }, { dx: 1, dy: 1, square: 'yes' }]) {
    const r = await door(S, 'hub.resize.drag', bad);
    assert.ok(isFullSentence(r.error), JSON.stringify(r));
  }
  assert.deepEqual(boundsOf(hub.window()), start, 'nothing moved');
  for (const name of ['hub.resize.start', 'hub.resize.drag', 'hub.resize.end', 'hub.resize.square']) {
    assert.match((await S.doors.run(name, { corner: 'se', dx: 1, dy: 1 }, { kind: 'orb' })).error, /is not open to this window/, name);
    assert.match((await S.doors.run(name, { corner: 'se', dx: 1, dy: 1 }, { kind: 'hub', win: {} })).error, /answers only the main orb's own window/, name);
  }
});

test('with no window the resize doors do nothing', async t => {
  const { S } = startMain(t, { shown: false });
  assert.deepEqual(await door(S, 'hub.resize.start', { corner: 'se' }), { ok: false });
  assert.deepEqual(await door(S, 'hub.resize.drag', { dx: 1, dy: 1 }), { ok: false });
  assert.deepEqual(await door(S, 'hub.resize.square'), { ok: false });
});

test('when the nearest display cannot be read, the primary display holds the drag', async t => {
  const electron = { ...FAKE_ELECTRON, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 900 } }), getDisplayNearestPoint: () => null } };
  const startHub = loadHub(() => { throw new Error('nothing starts'); }, electron);
  const dir = tempDir(t);
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  t.after(() => { delete process.env.AIDINAL_HUB_KEEP; });
  const { S } = hubCtx(dir);
  const hub = startHub(S);
  const win = hub.show();
  await dragCorner(S, 'se', [[100, 40]]);
  assert.deepEqual([win.bounds.width, win.bounds.height], [680, 620], 'the primary display stands in for the nearest one');
});
