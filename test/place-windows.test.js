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
  // A display smaller than the orb keeps its top left corner in view.
  assert.deepEqual(place.bounds({ mode: 'open', cx: 300, cy: 300, size: 640 }, { x: 0, y: 0, width: 500, height: 400 }), { x: 0, y: 0, width: 688, height: 718 });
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
    assert.throws(() => windows.makeWindow({ kind, opts: {}, electron }), /is not a window kind Aidinal makes\./);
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
