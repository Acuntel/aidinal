'use strict';
// main.js resizing an open orb (SQ, 2026-12-11): square by default (540, its glass 518), a rectangle once a corner is
// dragged through the orb.resize door (start, moves, end; every payload checked), the size remembered per model as
// {w, h} at the end of a drag and on close, the menu's bigger and smaller keeping the ratio and "Make this orb square"
// only when it is not. main.js runs under plain Node with a stand-in Electron (test/fixtures/seams/boot.js): nothing is
// shown, and every file is a temp file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');

const NOT_OPEN = 'Only an open orb can be resized, so it was left as it was.';
const NOT_SIZING = 'The orb was not being resized from that corner, so it was left as it was.';

const door = (ctx, rec, payload) => ctx.doors.run('orb.resize', payload, rec.win.webContents);
const saved = app => { try { return JSON.parse(fs.readFileSync(path.join(app.dirs.userData, 'orbs.json'), 'utf8')); } catch { return {}; } };
const menuOf = (electron, rec) => { electron.ipc.send('menu', rec.win); return electron.templates.pop(); };
const labels = menu => menu.map(i => i.label || '-');

test('an open orb is a 540 square, a corner drag makes it a rectangle, and the size is remembered at the end', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    const { ctx, electron } = app;
    const rec = ctx.openOrb('opus', { quiet: true });
    assert.deepEqual([rec.sides, rec.size], [{ w: 540, h: 540 }, 540]);
    assert.equal((await door(ctx, rec, { phase: 'start', corner: 'se' })).error, NOT_OPEN, 'a small orb is moved, not resized');
    assert.equal(await electron.ipc.invoke('mode', rec.win, 'open'), 518, 'the mode door still answers the glass\'s width');
    const before = rec.win.getBounds();
    assert.deepEqual([before.width, before.height], [588, 618]);
    assert.deepEqual(await door(ctx, rec, { phase: 'start', corner: 'se' }), { ok: true, w: 518, h: 518, square: true });
    assert.deepEqual(await door(ctx, rec, { phase: 'move', corner: 'se', dx: 60, dy: 10 }), { ok: true, w: 578, h: 528, square: false });
    assert.deepEqual(await door(ctx, rec, { phase: 'move', corner: 'se', dx: 120, dy: -60 }), { ok: true, w: 638, h: 458, square: false });
    const b = rec.win.getBounds();
    assert.deepEqual(b, { x: before.x, y: before.y, width: 708, height: 558 }, 'the top left corner stayed put');
    assert.deepEqual([rec.cx, rec.cy], [b.x + b.width / 2, b.y + b.height / 2], 'rec.cx and rec.cy are the window\'s middle');
    assert.deepEqual([rec.sides, rec.size], [{ w: 660, h: 480 }, 660]);
    assert.equal(saved(app).opus, undefined, 'nothing is written while dragging');
    assert.deepEqual(await door(ctx, rec, { phase: 'end', corner: 'se', dx: 120, dy: -60 }), { ok: true, w: 638, h: 458, square: false });
    assert.deepEqual(saved(app).opus, { cx: rec.cx, cy: rec.cy, size: 660, w: 660, h: 480, pin: false });
    assert.equal(await door(ctx, rec, { phase: 'move', corner: 'se', dx: 1, dy: 1 }).then(a => a.error), NOT_SIZING, 'a move after the end');
    // Shift keeps it square; within 12 px of square it snaps to square.
    await door(ctx, rec, { phase: 'start', corner: 'nw' });
    assert.equal((await door(ctx, rec, { phase: 'move', corner: 'nw', dx: -80, dy: 0, keepSquare: true })).square, true);
    assert.equal((await door(ctx, rec, { phase: 'end', corner: 'nw', dx: 98, dy: -74 })).square, true, 'within 12 px of square it snaps');
    assert.equal(rec.sides.w, rec.sides.h);
    // Folded, it is today's small orb; opened again, it keeps the size it was given.
    await electron.ipc.invoke('mode', rec.win, 'small');
    assert.deepEqual([rec.win.getBounds().width, rec.win.getBounds().height], [230, 204]);
    await electron.ipc.invoke('mode', rec.win, 'open');
    assert.equal(rec.win.getBounds().width, rec.sides.w + 48);
  });
});

test('the orb.resize door reads only what it should, and only from an orb\'s own window', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    const { ctx, electron } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    await electron.ipc.invoke('mode', rec.win, 'open');
    const was = rec.win.getBounds();
    for (const bad of [null, 'se', { corner: 'se' }, { phase: 'drag', corner: 'se' }]) assert.match((await door(ctx, rec, bad)).error, /could not be read/, JSON.stringify(bad));
    assert.match((await door(ctx, rec, { phase: 'start', corner: 'middle' })).error, /not one of the four/);
    await door(ctx, rec, { phase: 'start', corner: 'ne' });
    assert.match((await door(ctx, rec, { phase: 'move', corner: 'ne', dx: 'far', dy: 0 })).error, /did not say how far/);
    assert.match((await door(ctx, rec, { phase: 'move', corner: 'ne', dx: 1e9, dy: 0 })).error, /did not say how far/);
    assert.equal((await door(ctx, rec, { phase: 'move', corner: 'sw', dx: 5, dy: 5 })).error, NOT_SIZING, 'another corner than the one pressed');
    assert.deepEqual(rec.win.getBounds(), was, 'nothing that was refused moved the window');
    assert.match((await ctx.doors.run('orb.resize', { phase: 'start', corner: 'se' }, app.state.hub.win.webContents)).error, /not open to this window/);
    // A drag past the display keeps the whole window on it, and never under the smallest glass.
    await door(ctx, rec, { phase: 'start', corner: 'se' });
    await door(ctx, rec, { phase: 'move', corner: 'se', dx: 9000, dy: 9000 });
    const big = rec.win.getBounds();
    assert.deepEqual([big.x + big.width, big.y + big.height], [1920, 1040]);
    await door(ctx, rec, { phase: 'end', corner: 'se', dx: -9000, dy: -9000 });
    assert.deepEqual(rec.sides, { w: 362, h: 282 }, 'the smallest glass is 340 by 260');
  });
});

test('the menu scales both sides by one step with the ratio kept, and squares an orb that is not square', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    const { ctx, electron } = app;
    const rec = ctx.openOrb('fable', { quiet: true });
    await electron.ipc.invoke('mode', rec.win, 'open');
    let menu = menuOf(electron, rec);
    assert.ok(!labels(menu).includes('Make this orb square'), 'a square orb has no square item');
    menu.find(i => i.label === 'Make this orb bigger').click();
    assert.deepEqual(rec.sides, { w: 633, h: 633 });
    assert.equal(rec.win.getBounds().width, 633 + 48, 'an open orb takes its new size at once');
    menuOf(electron, rec).find(i => i.label === 'Make this orb smaller').click();
    menuOf(electron, rec).find(i => i.label === 'Make this orb smaller').click();
    assert.deepEqual(rec.sides, { w: 461, h: 461 });
    await door(ctx, rec, { phase: 'start', corner: 'se' });
    await door(ctx, rec, { phase: 'end', corner: 'se', dx: 300, dy: 0 });
    menu = menuOf(electron, rec);
    const order = labels(menu);
    assert.deepEqual(order.slice(3, 6), ['Make this orb bigger', 'Make this orb smaller', 'Make this orb square']);
    const wide = { ...rec.sides };
    menu.find(i => i.label === 'Make this orb bigger').click();
    assert.ok(Math.abs((rec.sides.w - 22) / (rec.sides.h - 22) - (wide.w - 22) / (wide.h - 22)) < 0.01, 'bigger keeps the ratio');
    menuOf(electron, rec).find(i => i.label === 'Make this orb square').click();
    assert.equal(rec.sides.w, rec.sides.h, 'square makes both sides their average');
    assert.deepEqual([saved(app).fable.w, saved(app).fable.h], [rec.sides.w, rec.sides.h], 'and it is remembered');
    // The smallest orb cannot be made smaller.
    Object.assign(rec, { sides: { w: 362, h: 362 }, size: 362 });
    assert.equal(menuOf(electron, rec).find(i => i.label === 'Make this orb smaller').enabled, false);
  });
});

test('a remembered size opens fitted to the display the orb is on, still square, and the smaller size is never written back', TIMEOUT, async t => {
  const orbsJson = { opus: { cx: 700, cy: 400, w: 633, h: 633, pin: false } };
  await withApp(t, { smoke: false, orbsJson }, async app => {
    const { ctx, electron } = app;
    // A laptop at 150 percent: its work area is 1093 by 574, and the cursor is on it as the orb opens.
    const laptop = { x: 0, y: 0, width: 1093, height: 574 }, big = { x: 0, y: 0, width: 1920, height: 1040 };
    let area = laptop;
    electron.screen.getDisplayNearestPoint = () => ({ workArea: { ...area } });
    electron.screen.getCursorScreenPoint = () => ({ x: 500, y: 300 });
    const rec = ctx.openOrb('opus', { quiet: true });
    assert.deepEqual(rec.sides, { w: 633, h: 633 }, 'the size it was left at is kept as it is');
    assert.equal(await electron.ipc.invoke('mode', rec.win, 'open'), 474, 'the mode door answers the glass it shows');
    const b = rec.win.getBounds();
    assert.deepEqual([b.width - 48, b.height - 78], [496, 496], 'it opens as a square that fits the display');
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= laptop.width && b.y + b.height <= laptop.height, `inside the work area: ${JSON.stringify(b)}`);
    // Moved, pinned and closed there, it still remembers the size it was given, not the smaller one it showed.
    electron.ipc.send('settle', rec.win);
    assert.deepEqual([saved(app).opus.w, saved(app).opus.h], [633, 633], 'a move keeps the size');
    const menu = menuOf(electron, rec);
    assert.equal(menu.find(i => i.label === 'Make this orb bigger').enabled, false, 'it is already as big as this display allows');
    assert.ok(!labels(menu).includes('Make this orb square'), 'and it is square');
    // On the larger display it opens at its own size again.
    area = big;
    await electron.ipc.invoke('mode', rec.win, 'small');
    await electron.ipc.invoke('mode', rec.win, 'open');
    assert.equal(rec.win.getBounds().width, 633 + 48);
    rec.win.close();
    assert.deepEqual([saved(app).opus.w, saved(app).opus.h], [633, 633]);
  });
});

test('a remembered rectangle comes back as it was, an old size as a square, and closing remembers the size', TIMEOUT, async t => {
  const orbsJson = { opus: { cx: 700, cy: 500, w: 700, h: 420, pin: false }, sonnet: { cx: 900, cy: 500, size: 460, pin: false } };
  await withApp(t, { smoke: false, orbsJson }, async app => {
    const { ctx, electron } = app;
    const opus = ctx.openOrb('opus', { quiet: true }), sonnet = ctx.openOrb('sonnet', { quiet: true });
    assert.deepEqual([opus.sides, opus.size], [{ w: 700, h: 420 }, 700]);
    assert.deepEqual(sonnet.sides, { w: 460, h: 460 });
    await electron.ipc.invoke('mode', opus.win, 'open');
    assert.deepEqual(opus.win.getBounds(), { x: 326, y: 251, width: 748, height: 498 });
    opus.win.close();
    assert.deepEqual(saved(app).opus, { cx: 700, cy: 500, size: 700, w: 700, h: 420, pin: false });
  });
});
