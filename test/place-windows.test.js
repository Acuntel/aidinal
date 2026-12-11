'use strict';
// lib/place.js (where an orb's window goes in each mode) and lib/windows.js (the one window factory), with a stand-in
// for Electron's BrowserWindow, so no window is ever made. The static scan reads the app's own tracked files. The focus
// test starts main.js under plain Node (test/fixtures/seams/boot.js), where nothing is shown or focused for real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { EventEmitter } = require('events');

const place = require('../lib/place');
const windows = require('../lib/windows');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');

const ROOT = path.join(__dirname, '..');
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

// ---------- place ----------

test('place: a small orb is 230 by 204 around its middle, and is never pulled back on screen', () => {
  assert.deepEqual(place.bounds({ mode: 'small', cx: 500, cy: 400, size: 540 }, AREA), { x: 385, y: 298, width: 230, height: 204 });
  // A small orb dragged half off an edge stays where it was put, as today.
  assert.deepEqual(place.bounds({ mode: 'small', cx: 10, cy: 10, size: 540 }, AREA), { x: -105, y: -92, width: 230, height: 204 });
  assert.deepEqual(place.bounds({ cx: 500, cy: 400 }, AREA), { x: 385, y: 298, width: 230, height: 204 }, 'no mode is the small orb');
});

test('place: an open orb is its size plus 48 wide and plus 78 high, as today', () => {
  for (const size of [460, 540, 640]) {
    const b = place.bounds({ mode: 'open', cx: 900, cy: 500, size }, AREA);
    assert.equal(b.width, size + 48);
    assert.equal(b.height, size + 78);
    assert.equal(b.x, Math.round(900 - (size + 48) / 2));
    assert.equal(b.y, Math.round(500 - (size + 78) / 2));
  }
});

test('place: an open orb is pulled inside the work area on every edge', () => {
  const area = { x: 100, y: 50, width: 1200, height: 800 };
  assert.deepEqual(place.bounds({ mode: 'open', cx: 110, cy: 60, size: 540 }, area), { x: 100, y: 50, width: 588, height: 618 });
  assert.deepEqual(place.bounds({ mode: 'open', cx: 1290, cy: 840, size: 540 }, area), { x: 712, y: 232, width: 588, height: 618 });
  // A display smaller than the orb opens it as large as fits, inside the display.
  assert.deepEqual(place.bounds({ mode: 'open', cx: 300, cy: 300, size: 640 }, { x: 0, y: 0, width: 500, height: 400 }), { x: 90, y: 0, width: 410, height: 400 });
});

test('place: rec.small and rec.pad are used when set, and values that are not sizes are ignored', () => {
  assert.deepEqual(place.bounds({ mode: 'small', cx: 500, cy: 500, small: { w: 300, h: 260 } }, AREA), { x: 350, y: 370, width: 300, height: 260 });
  assert.deepEqual(place.bounds({ mode: 'open', cx: 900, cy: 500, size: 540, pad: 120 }, AREA), { x: 570, y: 155, width: 660, height: 690 });
  assert.deepEqual(place.bounds({ mode: 'open', cx: 900, cy: 500, size: 540, pad: 0 }, AREA), { x: 630, y: 215, width: 540, height: 570 });
  assert.deepEqual(place.bounds({ mode: 'small', cx: 500, cy: 400, small: { w: -3, h: 'big' }, pad: -1 }, AREA), { x: 385, y: 298, width: 230, height: 204 });
  assert.deepEqual(place.bounds({ mode: 'open', cx: 900, cy: 500, size: 'huge', pad: Infinity }, AREA), place.bounds({ mode: 'open', cx: 900, cy: 500, size: 540 }, AREA));
});

test('place: a layout a part adds for its own mode is used, with full bounds or a size around the middle', () => {
  const layouts = {
    panel: (rec, area) => ({ x: area.x + area.width - 320, y: area.y, width: 320, height: 240 }),
    wide: () => ({ width: 801, height: 301 }),
  };
  assert.deepEqual(place.bounds({ mode: 'panel', cx: 1, cy: 1 }, AREA, layouts), { x: 1600, y: 0, width: 320, height: 240 });
  assert.deepEqual(place.bounds({ mode: 'wide', cx: 1000, cy: 500 }, AREA, layouts), { x: 600, y: 350, width: 801, height: 301 });
  // A layout for small or open replaces the built-in one.
  assert.deepEqual(place.bounds({ mode: 'open', cx: 1000, cy: 500, size: 540 }, AREA, { open: () => ({ width: 10, height: 20 }) }), { x: 995, y: 490, width: 10, height: 20 });
  // A mode no layout knows is the small orb.
  assert.deepEqual(place.bounds({ mode: 'mystery', cx: 500, cy: 400 }, AREA, layouts), { x: 385, y: 298, width: 230, height: 204 });
});

test('place: a layout that throws or gives something that is not a window size is refused with a sentence', () => {
  const rec = { mode: 'panel', cx: 1, cy: 1 };
  assert.throws(() => place.bounds(rec, AREA, { panel: () => { throw new Error('boom'); } }), /The layout for panel could not place the orb \(boom\)\./);
  for (const bad of [null, 'big', { width: 0, height: 10 }, { width: 10 }, { x: 1, y: 2, width: NaN, height: 3 }]) {
    assert.throws(() => place.bounds(rec, AREA, { panel: () => bad }), /The layout for panel did not give a window size\./);
  }
});

test('place: the glass is the open size less 22, or 116 when small, as the mode door answers today', () => {
  assert.equal(place.glassWidth({ mode: 'open', size: 540 }), 518);
  assert.equal(place.glassWidth({ mode: 'open', size: 640 }), 618);
  assert.equal(place.glassWidth({ mode: 'small', size: 640 }), 116);
  assert.equal(place.glassWidth({ mode: 'open', size: 'x' }), 518);
  assert.equal(place.glassWidth({}), 116);
});

test('place: bounds never change the rec or the layouts it is given', () => {
  const rec = Object.freeze({ mode: 'open', cx: 10, cy: 10, size: 540, small: Object.freeze({ w: 1, h: 1 }) });
  const layouts = Object.freeze({});
  assert.doesNotThrow(() => place.bounds(rec, Object.freeze({ ...AREA }), layouts));
  const sized = Object.freeze({ mode: 'open', cx: 10, cy: 10, size: 640, sides: Object.freeze({ w: 700, h: 420 }) });
  assert.doesNotThrow(() => place.bounds(sized, Object.freeze({ ...AREA })));
  assert.doesNotThrow(() => place.scaledSides(sized, 1, AREA));
  assert.doesNotThrow(() => place.squaredSides(sized, AREA));
});

// ---------- place: the open orb is a square or a rectangle (SQ) ----------

test('place: an open orb with sides is that wide and high plus 48, and 30 more for its title; its glass is each side less 22', () => {
  const rec = { mode: 'open', cx: 900, cy: 500, size: 640, sides: { w: 700, h: 420 } };
  assert.deepEqual(place.bounds(rec, AREA), { x: 526, y: 251, width: 748, height: 498 });
  assert.deepEqual(place.sidesOf(rec), { w: 700, h: 420 }, 'the sides win over an old size');
  assert.deepEqual(place.glassOf(rec), { w: 678, h: 398 });
  assert.equal(place.glassWidth(rec), 678, 'the mode door still answers the glass\'s width');
  assert.deepEqual(place.glassOf({ ...rec, mode: 'small' }), { w: 116, h: 116 }, 'a small orb keeps its round glass');
  // An old rec with only a size is a square of that side, and nothing at all is today's 540.
  assert.deepEqual(place.sidesOf({ size: 460 }), { w: 460, h: 460 });
  assert.deepEqual(place.sidesOf({ sides: { w: -1, h: 300 } }), { w: 540, h: 540 }, 'sides that are not lengths are ignored');
  assert.deepEqual(place.sidesOf({}), { w: 540, h: 540 });
  assert.deepEqual(place.glassOf({ mode: 'open' }), { w: 518, h: 518 });
});

test('place: a remembered size comes back as {w, h}, an old one as a square, held to the smallest glass and the display', () => {
  assert.deepEqual(place.sidesFrom({ cx: 1, cy: 2, w: 700, h: 420 }, AREA), { w: 700, h: 420 });
  assert.deepEqual(place.sidesFrom({ cx: 1, cy: 2, size: 640 }, AREA), { w: 640, h: 640 }, 'an old record is a square of its side');
  assert.deepEqual(place.sidesFrom({}, AREA), { w: 540, h: 540 }, 'nothing remembered is today\'s 540');
  assert.deepEqual(place.sidesFrom(null, AREA), { w: 540, h: 540 });
  assert.deepEqual(place.sidesFrom({ w: 100, h: 50 }, AREA), { w: 362, h: 282 }, 'never under the smallest glass, 340 by 260');
  // A work area of 1200 by 700: the glass is at most 1200 less 70 wide and 700 less 100 high.
  assert.deepEqual(place.sidesFrom({ w: 5000, h: 5000 }, { x: 0, y: 0, width: 1200, height: 700 }), { w: 1152, h: 622 });
  assert.deepEqual(place.sidesFrom({ w: 900, h: 'tall' }, AREA), { w: 540, h: 540 }, 'one side alone is not a size');
  // Read with no display, as the shell reads it, a size is held only to the smallest glass: the display it opens on
  // fits it when it opens (shownSides), and the size itself is kept for a larger display.
  assert.deepEqual(place.sidesFrom({ w: 1872, h: 954 }), { w: 1872, h: 954 });
  assert.deepEqual(place.sidesFrom({ w: 100, h: 50 }), { w: 362, h: 282 });
});

test('place: an open orb never opens larger than the work area it opens on, and the size it was given is kept', () => {
  // Sized on a 1920 by 1032 display, then opened on a 1366 by 728 one to its right.
  const rec = Object.freeze({ mode: 'open', cx: 2603, cy: 384, sides: Object.freeze({ w: 1872, h: 954 }) }), small = { x: 1920, y: 0, width: 1366, height: 728 };
  const b = place.bounds(rec, small);
  assert.ok(b.x >= small.x && b.y >= small.y && b.x + b.width <= small.x + small.width && b.y + b.height <= small.y + small.height, `inside the work area: ${JSON.stringify(b)}`);
  assert.deepEqual(place.shownSides(rec, small), { w: 1269, h: 650 }, 'the glass 1850 by 932 fits as 1247 by 628, its ratio kept');
  assert.deepEqual(rec.sides, { w: 1872, h: 954 }, 'the size it was given is kept for a larger display');
  assert.deepEqual(place.shownSides(rec, AREA), { w: 1872, h: 954 }, 'on a display it fits, it opens as it was left');
  assert.equal(place.glassWidth(rec, small), 1247, 'the mode door answers the glass it shows');
  assert.deepEqual(place.glassOf(rec, small), { w: 1247, h: 628 });
  // A square that has to shrink stays a square, the default 540 one included.
  const laptop = { x: 0, y: 0, width: 1093, height: 574 };
  assert.deepEqual(place.shownSides({ mode: 'open', sides: { w: 633, h: 633 } }, laptop), { w: 496, h: 496 });
  assert.deepEqual(place.shownSides({ mode: 'open' }, laptop), { w: 496, h: 496 });
  assert.equal(place.isSquare({ mode: 'open', sides: { w: 633, h: 633 } }, laptop), true);
  assert.deepEqual(place.shownSides(rec), { w: 1872, h: 954 }, 'no work area, no fitting');
  // Bigger, smaller and square start from the size it shows.
  assert.deepEqual(place.scaledSides(rec, -1, small), place.scaledSides({ ...rec, sides: { w: 1269, h: 650 } }, -1, small));
  assert.deepEqual(place.squaredSides(rec, small), { w: 650, h: 650 });
});

test('place: bigger and smaller scale both sides with the ratio kept, and square makes both sides their average', () => {
  const rec = { mode: 'open', cx: 900, cy: 500, sides: { w: 540, h: 540 } };
  const up = place.scaledSides(rec, 1, AREA), down = place.scaledSides(rec, -1, AREA);
  assert.deepEqual(up, { w: 633, h: 633 }, 'one step of 1.18 on the glass, 518 to 611');
  assert.deepEqual(down, { w: 461, h: 461 });
  const wide = { ...rec, sides: { w: 762, h: 452 } };
  const bigger = place.scaledSides(wide, 1, AREA);
  assert.ok(Math.abs((bigger.w - 22) / (bigger.h - 22) - 740 / 430) < 0.01, `the ratio is kept: ${JSON.stringify(bigger)}`);
  assert.deepEqual(place.scaledSides({ ...rec, sides: { w: 362, h: 282 } }, -1, AREA), { w: 362, h: 282 }, 'the smallest stays the smallest');
  assert.deepEqual(place.scaledSides({ ...rec, sides: { w: 1900, h: 1000 } }, 1, AREA), { w: 1827, h: 962 }, 'never past the display, the ratio kept');
  assert.deepEqual(place.squaredSides(wide, AREA), { w: 607, h: 607 }, 'the glass 740 by 430 becomes 585 square');
  assert.deepEqual(place.squaredSides({ ...rec, sides: { w: 1872, h: 300 } }, { x: 0, y: 0, width: 1920, height: 600 }), { w: 522, h: 522 }, 'held to the display');
  assert.equal(place.isSquare(rec), true);
  assert.equal(place.isSquare(wide), false);
});

test('place: a corner drag is read only when it names a phase, one of the four corners and finite moves within reason', () => {
  assert.deepEqual(place.readDrag({ phase: 'start', corner: 'se' }), { phase: 'start', corner: 'se', dx: 0, dy: 0, keepSquare: false });
  assert.deepEqual(place.readDrag({ phase: 'move', corner: 'nw', dx: -12.5, dy: 40, keepSquare: true }), { phase: 'move', corner: 'nw', dx: -12.5, dy: 40, keepSquare: true });
  assert.deepEqual(place.readDrag({ phase: 'end', corner: 'ne', dx: 3, dy: 4, keepSquare: 'yes' }).keepSquare, false, 'only true keeps it square');
  for (const bad of [null, 'se', [], 7, { corner: 'se' }, { phase: 'drag', corner: 'se' }]) {
    assert.match(place.readDrag(bad).error, /could not be read/, JSON.stringify(bad));
  }
  for (const corner of ['n', 'SE', '', undefined, 'constructor', '__proto__']) {
    assert.equal(place.readDrag({ phase: 'move', corner, dx: 1, dy: 1 }).error, 'That corner is not one of the four, so the orb was left as it was.', String(corner));
  }
  for (const [dx, dy] of [[NaN, 0], [0, Infinity], ['5', 0], [0, null], [20001, 0], [0, -20001], [undefined, 1]]) {
    assert.equal(place.readDrag({ phase: 'move', corner: 'se', dx, dy }).error, 'The drag did not say how far it moved, so the orb was left as it was.', `${dx} ${dy}`);
  }
});

test('place: the glass inside an open window, and a corner drag gives the new sides, middle and bounds', () => {
  const win = { x: 630, y: 215, width: 588, height: 618 };
  const glass = place.glassIn(win, 48);
  assert.deepEqual(glass, { x: 665, y: 250, width: 518, height: 518 }, '35 px in from each side, and the title row under it');
  const drag = { corner: 'se', dx: 120, dy: -60, keepSquare: false };
  const got = place.dragTo({ start: glass, drag, area: AREA, pad: 48 });
  assert.deepEqual(got.sides, { w: 660, h: 480 });
  assert.equal(got.square, false);
  assert.deepEqual(got.bounds, { x: 630, y: 215, width: 708, height: 558 }, 'the top left corner stays put');
  assert.deepEqual([got.cx, got.cy], [630 + 708 / 2, 215 + 558 / 2], 'the middle is the window\'s middle');
  // The top left corner, dragged in: the bottom right corner stays put, and the drag snaps to square within 12 px.
  const nw = place.dragTo({ start: glass, drag: { corner: 'nw', dx: 40, dy: 50, keepSquare: false }, area: AREA, pad: 48 });
  assert.equal(nw.square, true);
  assert.equal(nw.bounds.x + nw.bounds.width, win.x + win.width);
  assert.equal(nw.bounds.y + nw.bounds.height, win.y + win.height);
  // Held to the smallest glass and to the work area less the room around the glass.
  const tiny = place.dragTo({ start: glass, drag: { corner: 'se', dx: -900, dy: -900, keepSquare: false }, area: AREA, pad: 48 });
  assert.deepEqual(tiny.sides, { w: 362, h: 282 });
  const huge = place.dragTo({ start: glass, drag: { corner: 'se', dx: 5000, dy: 5000, keepSquare: false }, area: AREA, pad: 48 });
  assert.deepEqual([huge.bounds.x + huge.bounds.width, huge.bounds.y + huge.bounds.height], [AREA.width, AREA.height], 'the window stays on the display');
  // More room for drops round the glass keeps the glass in from the window's edge by that much more.
  assert.deepEqual(place.glassIn({ x: 0, y: 0, width: 640, height: 670 }, 100), { x: 61, y: 61, width: 518, height: 518 });
  assert.match(place.dragTo({ start: null, drag, area: AREA, pad: 48 }).error, /could not be read/);
});

// ---------- windows ----------

// A stand-in for Electron's BrowserWindow that records how it was made and whether its menu went.
function fakeElectron({ withRemoveMenu = true } = {}) {
  const made = [];
  class BrowserWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.webContents = new EventEmitter();
      this.menuRemoved = 0;
      made.push(this);
    }
  }
  if (withRemoveMenu) BrowserWindow.prototype.removeMenu = function removeMenu() { this.menuRemoved += 1; };
  return { BrowserWindow, made };
}

function withSmokeEnv(value, fn) {
  const was = process.env.AIDINAL_SMOKE;
  if (value === undefined) delete process.env.AIDINAL_SMOKE; else process.env.AIDINAL_SMOKE = value;
  try { return fn(); } finally { if (was === undefined) delete process.env.AIDINAL_SMOKE; else process.env.AIDINAL_SMOKE = was; }
}

test('windows: makeWindow tags the kind on the window and its page before it returns, and takes the menu away', () => {
  const electron = fakeElectron();
  const win = withSmokeEnv(undefined, () => windows.makeWindow({ kind: 'orb', opts: { width: 230, title: 'Sonnet' }, electron }));
  assert.equal(windows.kindOf(win), 'orb');
  assert.equal(windows.kindOf(win.webContents), 'orb');
  assert.equal(win.menuRemoved, 1);
  assert.equal(win.opts.width, 230);
  assert.equal(win.opts.title, 'Sonnet');
  for (const kind of ['hub', 'picker', 'viewer', 'settings']) {
    const w = windows.makeWindow({ kind, opts: {}, electron });
    assert.equal(windows.kindOf(w), kind);
    assert.equal(w.menuRemoved, 1, `the ${kind} window kept its menu`);
  }
  assert.equal(windows.kindOf(new electron.BrowserWindow({})), null, 'a window from outside the factory has no kind');
  assert.equal(windows.kindOf(null), null);
  assert.equal(windows.kindOf({}), null);
});

test('windows: makeWindow forces show false and turns off page dialogs in the self-check, from the flag or AIDINAL_SMOKE', () => {
  const electron = fakeElectron();
  const opts = Object.freeze({ show: true, webPreferences: Object.freeze({ preload: 'p.js', sandbox: true }) });
  const byFlag = withSmokeEnv(undefined, () => windows.makeWindow({ kind: 'orb', opts, smoke: true, electron }));
  assert.equal(byFlag.opts.show, false);
  assert.deepEqual(byFlag.opts.webPreferences, { preload: 'p.js', sandbox: true, disableDialogs: true });
  // The environment wins over a caller that says it is not the self-check.
  const byEnv = withSmokeEnv('1', () => windows.makeWindow({ kind: 'hub', opts, smoke: false, electron }));
  assert.equal(byEnv.opts.show, false);
  assert.equal(byEnv.opts.webPreferences.disableDialogs, true);
  assert.equal(opts.show, true, 'the options given were changed');
});

test('windows: outside the self-check a window is hidden until asked, and keeps its own preferences', () => {
  const electron = fakeElectron();
  withSmokeEnv(undefined, () => {
    const quiet = windows.makeWindow({ kind: 'picker', opts: { webPreferences: { preload: 'p.js' } }, electron });
    assert.equal(quiet.opts.show, false);
    assert.deepEqual(quiet.opts.webPreferences, { preload: 'p.js' });
    assert.equal(windows.makeWindow({ kind: 'picker', opts: { show: true }, electron }).opts.show, true);
  });
});

test('windows: a window kind that is not a plain name is refused with a sentence and makes no window', () => {
  const electron = fakeElectron();
  for (const kind of ['', 'Orb', 'orb window', '9orb', null, undefined, 42, 'a'.repeat(40)]) {
    assert.throws(() => windows.makeWindow({ kind, opts: {}, electron }), /is not a window kind Covort makes\./);
  }
  assert.equal(electron.made.length, 0);
});

test('windows: a stand-in without removeMenu still gets its kind', () => {
  const electron = fakeElectron({ withRemoveMenu: false });
  const win = windows.makeWindow({ kind: 'hub', opts: {}, electron });
  assert.equal(windows.kindOf(win), 'hub');
});

test('windows: an orb name keeps the words and drops any program path or program file', () => {
  assert.equal(windows.cleanTitle('Estimates: room quantities \u00b7 Sonnet \u00b7 working'), 'Estimates: room quantities \u00b7 Sonnet \u00b7 working');
  assert.equal(windows.cleanTitle('C:\\Program Files\\nodejs\\node.exe \u00b7 Sonnet'), 'Sonnet');
  assert.equal(windows.cleanTitle('Administrator: C:\\WINDOWS\\system32\\cmd.exe \u00b7 Opus \u00b7 done'), 'Opus \u00b7 done');
  assert.equal(windows.cleanTitle('node.exe \u00b7 Sonnet'), 'Sonnet');
  assert.equal(windows.cleanTitle('/usr/local/bin/node \u00b7 Sonnet'), 'Sonnet');
  assert.equal(windows.cleanTitle('\\\\server\\share\\claude.exe'), '');
  assert.equal(windows.cleanTitle('powershell.EXE'), '');
  assert.equal(windows.cleanTitle('Fix the build.cmd file \u00b7 Sonnet'), 'Fix the build.cmd file \u00b7 Sonnet', 'a program name inside words is kept');
  assert.equal(windows.cleanTitle('Fix the /api/usage route \u00b7 Sonnet'), 'Fix the /api/usage route \u00b7 Sonnet', 'a path inside words is kept');
  assert.equal(windows.cleanTitle('Docs: /p/settings page'), 'Docs: /p/settings page');
  assert.equal(windows.cleanTitle(path.join('C:', 'Users', 'pat', 'work') + ' \u00b7 Haiku'), 'Haiku', 'a bare folder is a path too');
  assert.equal(windows.cleanTitle('Ship\u0007 it\u001b[0m'), 'Ship it');
  assert.equal(windows.cleanTitle('x'.repeat(200)).length, 80);
  assert.equal(windows.cleanTitle(undefined), '');
  assert.equal(windows.cleanTitle(12), '12');
});

test('windows: a terminal title that names only a program is dropped from the output, and Claude Code\'s own titles pass', () => {
  const ESC = '\u001b', BEL = '\u0007';
  const path1 = `${ESC}]0;C:\\Program Files\\nodejs\\node.exe${BEL}`;
  const path2 = `${ESC}]2;\\\\server\\share\\claude.exe${ESC}\\`;
  const own = `${ESC}]0;\u2733 Claude Code${BEL}`;
  assert.equal(windows.dropProgramTitles(`${path1}Claude Code 2.1.339${path2}\r\n${own}> `), `Claude Code 2.1.339\r\n${own}> `);
  assert.equal(windows.dropProgramTitles(`${ESC}]0;Administrator: C:\\WINDOWS\\system32\\cmd.exe${BEL}ok`), 'ok');
  assert.equal(windows.dropProgramTitles(`${ESC}]0;Fix the login page${BEL}`), `${ESC}]0;Fix the login page${BEL}`);
  assert.equal(windows.dropProgramTitles('plain text with no titles'), 'plain text with no titles');
  assert.equal(windows.dropProgramTitles(`${ESC}[31mred${ESC}[0m`), `${ESC}[31mred${ESC}[0m`, 'colours are left alone');
  assert.equal(windows.isProgramTitle(''), false);
  assert.equal(windows.isProgramTitle('node.exe'), true);
});

test('windows: a program title split between two pieces of terminal output is held back until it ends, then dropped', () => {
  const ESC = '\u001b', BEL = '\u0007';
  const filter = windows.createTitleFilter();
  assert.equal(filter(`banner\r\n${ESC}]0;C:\\Program Files\\no`), 'banner\r\n');
  assert.equal(filter(`dejs\\node.exe${BEL}> `), '> ');
  // Split right after the escape, and Claude Code's own title split in three: each passes whole once it ends.
  assert.equal(filter(`one${ESC}`), 'one');
  assert.equal(filter(`]0;\u2733 Claude`), '');
  assert.equal(filter(` Code${BEL}two`), `${ESC}]0;\u2733 Claude Code${BEL}two`);
  // A title that ends with ESC \ instead of BEL.
  assert.equal(filter(`${ESC}]2;node.exe${ESC}`), '');
  assert.equal(filter('\\three'), 'three');
  // Colours and plain text are never held back, and a sequence that never ends is let go once it is too long to be a title.
  assert.equal(filter(`${ESC}[31mred${ESC}[0m`), `${ESC}[31mred${ESC}[0m`);
  const endless = `${ESC}]0;${'x'.repeat(5000)}`;
  assert.equal(filter(endless), endless);
  // Each filter keeps its own held-back piece.
  const other = windows.createTitleFilter();
  assert.equal(filter(`${ESC}]0;C:\\a.exe`), '');
  assert.equal(other('plain'), 'plain');
  assert.equal(filter(`${BEL}`), '');
});

// ---------- the static scan: every window comes from the factory ----------

const SCANNED = /\.(c|m)?js$|\.html$/;
// Separate programs with their own Electron or none: tests, their stand-ins, and the tools (fake Claude Code, the
// self-check launcher and P03's hidden render harness). Everything the app itself runs is scanned.
const OUTSIDE_APP = /^(test|test-support|tools)\//;
const MAKES_WINDOW = /new\s+(?:[\w$]+\s*\.\s*)*(?:BrowserWindow|BaseWindow)\b/;

test('windows: a static scan finds new BrowserWindow only in lib/windows.js', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    .split('\0').filter(f => f && SCANNED.test(f) && !OUTSIDE_APP.test(f) && fs.existsSync(path.join(ROOT, f)));
  assert.ok(files.includes('main.js') && files.includes('hub.js') && files.includes('lib/windows.js'), 'the scan did not see the app files');
  const found = files.filter(f => fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/).some(line => MAKES_WINDOW.test(line)));
  assert.deepEqual(found, ['lib/windows.js']);
});

// ---------- focus: an orb that opens by itself never takes the keyboard ----------

test('an orb that opens to its terminal by itself never takes the keyboard, and the person opening it still does', TIMEOUT, async t => {
  await withApp(t, { smoke: false }, async app => {
    const { ctx, electron } = app;
    const rec = ctx.openOrb('opus', { quiet: true });
    const focused = () => electron.log.filter(x => x === 'focus').length;
    const mode = m => electron.ipc.invoke('mode', rec.win, m);
    ctx.startTerm(rec, 80, 24);
    ctx.typeWhenReady(rec, 'Ship the fix.', { enter: true });
    app.tick(20100);
    assert.equal(rec.win.sentOn('orb-open').length, 1, 'the orb did not open to its terminal');
    // Its page opens when it hears orb-open, and asks again each time it is resized.
    await mode('open');
    await mode('open');
    assert.equal(focused(), 0, 'the orb opening by itself took the keyboard');
    // The person folds it and opens it again: that open takes the keyboard, once.
    await mode('small');
    await mode('open');
    await mode('open');
    assert.equal(focused(), 1);
    // Words with Enter for an orb whose Claude Code is not running open it the same way.
    await mode('small');
    ctx.stopTerm(rec);
    ctx.typeWhenReady(rec, 'Ship it now.', { enter: true });
    assert.equal(rec.win.sentOn('orb-open').length, 2);
    await mode('open');
    assert.equal(focused(), 1, 'the orb opening for waiting words took the keyboard');
  });
});
