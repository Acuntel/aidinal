'use strict';
// smoke/index.js (the hidden self-check runner) against test-support/fake-electron.js, never real Electron, and
// tools/smoke.js (the launcher) with an injected spawn, so no window, no Electron and no Claude Code ever start.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

const fakeElectron = require('../test-support/fake-electron');
const smoke = require('../smoke');
const launcher = require('../tools/smoke');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p06-${tag}-`));
  temps.push(dir);
  return dir;
}
function stepsDir(files) {
  const dir = tempDir('steps');
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}
// The factory's tag, as lib/windows.js keeps it: windows made through makeWindow have a kind, every other one is a stray.
// As lib/windows.js must in the self-check, it also turns off the page's own alert and confirm boxes.
function factory(electron) {
  const kinds = new WeakMap();
  return {
    kindOf: win => kinds.get(win) || null,
    make: (kind, opts = {}) => {
      const win = new electron.BrowserWindow({ show: false, webPreferences: { disableDialogs: true }, ...opts });
      kinds.set(win, kind);
      return win;
    },
  };
}

test('steps run in file-name order with condition waits; a failing step is recorded and the rest run', async () => {
  const dir = stepsDir({
    '20-second.js': "module.exports = async s => { s.ctx.order.push(s.name); s.note('second ran'); s.bench('second', 2); };",
    '10-first.js': "module.exports = async s => { s.ctx.order.push(s.name); let ready = false; setTimeout(() => { ready = true; }, 60); await s.until(() => ready, { what: 'the flag' }); s.note('waited for the flag'); };",
    '30-fails.js': "module.exports = async s => { s.ctx.order.push(s.name); s.assert(1 + 1 === 3, 'Two and one do not make three.'); };",
    '40-after.js': "module.exports = { timeout: 5000, run: async s => { s.ctx.order.push(s.name); await s.until(async () => false, { timeout: 80, every: 10, what: 'a thing that never comes' }); } };",
    '50-slow.js': "module.exports = { timeout: 100, run: s => { s.ctx.order.push(s.name); return new Promise(() => {}); } };",
    '60-last.js': "module.exports = async s => { s.ctx.order.push(s.name); };",
    'helpers.js': "throw new Error('not a step');",
    'notes.txt': 'not a step',
  });
  const electron = fakeElectron.create();
  const out = tempDir('out');
  const ctx = { electron, stepsDir: dir, outDir: out, kindOf: () => 'orb', order: [] };
  const result = await smoke.run(ctx);
  assert.deepEqual(ctx.order, ['10-first', '20-second', '30-fails', '40-after', '50-slow', '60-last']);
  assert.deepEqual(result.steps.map(s => [s.name, s.ok]), [['10-first', true], ['20-second', true], ['30-fails', false], ['40-after', false], ['50-slow', false], ['60-last', true]]);
  assert.deepEqual(result.steps[0].notes, ['waited for the flag']);
  assert.match(result.steps[2].notes.join('\n'), /Two and one do not make three\./);
  assert.match(result.steps[3].notes.join('\n'), /a thing that never comes/);
  assert.match(result.steps[4].notes.join('\n'), /100 ms/);
  for (const s of result.steps) assert.equal(typeof s.ms, 'number');
  assert.deepEqual(result.bench, { second: 2 });
  assert.equal(result.ok, false);
  assert.equal(result.real, false);
  const saved = JSON.parse(fs.readFileSync(path.join(out, 'smoke.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved).sort(), ['bench', 'ok', 'real', 'shown', 'steps', 'strayWindows', 'visibleAtEnd']);
  assert.deepEqual(saved.steps.map(s => s.name), ctx.order);
  assert.match(fs.readFileSync(path.join(out, 'smoke.txt'), 'utf8'), /30-fails failed/);

  const some = await smoke.run({ ...ctx, outDir: tempDir('out'), only: '2,6', order: [] });
  assert.deepEqual(some.steps.map(s => s.name), ['20-second', '60-last']);
  assert.equal(some.ok, true);
  const none = await smoke.run({ ...ctx, outDir: tempDir('out'), only: '9' });
  assert.equal(none.ok, false);
  assert.match(none.steps[0].notes[0], /No step/);
  const missing = await smoke.run({ ...ctx, outDir: tempDir('out'), stepsDir: path.join(dir, 'nothing-here') });
  assert.equal(missing.ok, false);
});

test('run takes its folder, step filter and mode from the environment the launcher sets', async () => {
  const dir = stepsDir({ '10-a.js': 'module.exports = async () => {};', '20-b.js': 'module.exports = async () => {};' });
  const out = tempDir('out');
  const saved = { dir: process.env.AIDINAL_SMOKE_DIR, only: process.env.AIDINAL_SMOKE_ONLY, real: process.env.AIDINAL_SMOKE_REAL };
  Object.assign(process.env, { AIDINAL_SMOKE_DIR: out, AIDINAL_SMOKE_ONLY: '20', AIDINAL_SMOKE_REAL: '1' });
  try {
    const result = await smoke.run({ electron: fakeElectron.create(), stepsDir: dir, kindOf: () => 'orb' });
    assert.deepEqual(result.steps.map(s => s.name), ['20-b']);
    assert.equal(result.real, true);
    assert.ok(fs.existsSync(path.join(out, 'smoke.json')));
  } finally {
    for (const [key, name] of [['dir', 'AIDINAL_SMOKE_DIR'], ['only', 'AIDINAL_SMOKE_ONLY'], ['real', 'AIDINAL_SMOKE_REAL']]) {
      if (saved[key] === undefined) delete process.env[name]; else process.env[name] = saved[key];
    }
  }
});

const TRAPPED_STEP = `module.exports = async s => {
  const e = s.electron;
  const win = s.ctx.make('orb', { title: 'Orb one' });
  win.show(); win.showInactive(); win.focus(); win.moveTop(); win.restore(); win.maximize(); win.setFullScreen(true); win.flashFrame(true);
  win.minimize(); win.setKiosk(true);
  e.Menu.buildFromTemplate([]).popup();
  void e.Tray.prototype.setToolTip;
  const tray = new e.Tray('icon.png'); tray.setToolTip('Covort'); tray.popUpContextMenu(); tray.displayBalloon({});
  s.ctx.answers = [await e.dialog.showMessageBox(win, { message: 'Close it?', buttons: ['Close', 'Keep'], cancelId: 1 }), e.dialog.showMessageBoxSync({ buttons: ['OK'] }),
    e.dialog.showMessageBoxSync({ buttons: ['Delete', 'Cancel'] }),
    await e.dialog.showOpenDialog({}), e.dialog.showOpenDialogSync({}), await e.dialog.showSaveDialog({}), e.dialog.showSaveDialogSync({})];
  e.dialog.showErrorBox('Title', 'Words');
  new e.Notification({ title: 'Done' }).show();
  win.webContents.openDevTools(); win.webContents.toggleDevTools(); win.webContents.inspectElement(0, 0);
  s.ctx.opened = [await e.shell.openPath('x'), await e.shell.openExternal('https://example.com')];
  e.shell.beep(); e.app.focus();
};`;
const TRAPPED = ['BrowserWindow.show', 'BrowserWindow.showInactive', 'BrowserWindow.focus', 'BrowserWindow.moveTop', 'BrowserWindow.restore', 'BrowserWindow.maximize',
  'BrowserWindow.setFullScreen', 'BrowserWindow.flashFrame', 'BrowserWindow.minimize', 'BrowserWindow.setKiosk', 'Menu.popup', 'Tray', 'Tray.popUpContextMenu', 'Tray.displayBalloon', 'dialog.showMessageBox', 'dialog.showMessageBoxSync',
  'dialog.showOpenDialog', 'dialog.showOpenDialogSync', 'dialog.showSaveDialog', 'dialog.showSaveDialogSync', 'dialog.showErrorBox', 'Notification.show', 'webContents.openDevTools',
  'webContents.toggleDevTools', 'webContents.inspectElement', 'shell.openPath', 'shell.openExternal', 'shell.beep', 'app.focus'];

for (const fixedExports of [false, true]) {
  test(`traps record and block every way to show, focus or open something (${fixedExports ? 'fixed exports, as in Electron' : 'plain exports'})`, async () => {
    const electron = fakeElectron.create({ fixedExports });
    const f = factory(electron);
    const original = { Tray: electron.Tray, proto: electron.Tray.prototype };
    const ctx = { electron, stepsDir: stepsDir({ '10-trapped.js': TRAPPED_STEP }), outDir: tempDir('out'), kindOf: f.kindOf, make: f.make, restoreTraps: true };
    const result = await smoke.run(ctx);
    const whats = [...new Set(result.shown.map(e => e.what.replace(/ \(.*\)$/, '')))];
    assert.deepEqual(whats.sort(), [...TRAPPED].sort());
    const show = result.shown.find(e => e.what === 'BrowserWindow.show');
    assert.deepEqual([show.step, show.kind, show.title], ['10-trapped', 'orb', 'Orb one']);
    const leaked = electron.calls.filter(c => c !== 'new Tray' && c !== 'Tray.setToolTip');
    assert.deepEqual(leaked, [], 'nothing reached the real thing');
    assert.equal(electron.calls.includes('new Tray'), fixedExports, 'a fixed Tray export cannot be stopped, only seen at first use');
    assert.equal(result.shown.filter(e => /^Tray( \(seen at first use\))?$/.test(e.what)).length, 1, 'one tray, recorded once');
    assert.deepEqual(ctx.answers, [{ response: 1, checkboxChecked: false }, 0, 1, { canceled: true, filePaths: [] }, undefined, { canceled: true, filePath: '' }, undefined]);
    assert.deepEqual(ctx.opened, ['', undefined]);
    assert.equal(result.visibleAtEnd, 0);
    assert.equal(result.ok, false, 'anything shown fails the check');
    const win = electron.BrowserWindow.getAllWindows()[0];
    win.show();
    electron.Menu.buildFromTemplate([]).popup();
    assert.deepEqual(electron.calls.slice(-2), ['show', 'Menu.popup'], 'with restoreTraps the traps come off when the run ends');
    assert.equal(electron.Tray, original.Tray);
    assert.equal(Object.getPrototypeOf(new electron.Tray('again')), original.proto);
  });
}

test('trap returns an undo that restores every patched function, and records nothing without a run', () => {
  const electron = fakeElectron.create();
  const before = { show: electron.BrowserWindow.prototype.show, popup: electron.Menu.prototype.popup, box: electron.dialog.showMessageBox, open: electron.shell.openExternal };
  const seen = [];
  const undo = smoke.trap(electron, entry => seen.push(entry.what));
  const win = new electron.BrowserWindow({ show: false });
  win.show();
  new electron.BaseWindow().maximize();
  assert.deepEqual(seen, ['BrowserWindow.show', 'BaseWindow.maximize']);
  assert.equal(win.isVisible(), false);
  undo();
  assert.equal(Object.prototype.hasOwnProperty.call(electron.BrowserWindow.prototype, 'show'), false);
  assert.deepEqual([electron.Menu.prototype.popup, electron.dialog.showMessageBox, electron.shell.openExternal], [before.popup, before.box, before.open]);
  assert.equal(electron.BrowserWindow.prototype.show, before.show);
});

test('a window made outside lib/windows.js is a stray, a window made visible is hidden and recorded, and any visible window at a step end makes ok false', async () => {
  const electron = fakeElectron.create();
  const f = factory(electron);
  const dir = stepsDir({
    '10-factory.js': "module.exports = async s => { s.ctx.make('orb', { title: 'Tagged' }); };",
    '20-stray.js': "module.exports = async s => { new s.electron.BrowserWindow({ show: false, title: 'Loose' }); await s.wait(5); };",
    '30-created-visible.js': "module.exports = async s => { s.ctx.make('picker', { show: true, title: 'Shown at birth' }); };",
    // As in Electron, where a show:true window appears just after browser-window-created has run.
    '35-shown-after-event.js': "module.exports = async s => { const w = s.ctx.make('viewer', { title: 'Shown after' }); w.visible = true; await s.wait(5); };",
    '40-visible.js': "module.exports = async s => { const w = s.ctx.make('hub', { title: 'Hub' }); w.visible = true; };",
    '50-closed.js': "module.exports = async s => { for (const w of s.windows()) w.close(); };",
  });
  const result = await smoke.run({ electron, stepsDir: dir, outDir: tempDir('out'), kindOf: f.kindOf, make: f.make, restoreTraps: true });
  assert.deepEqual(result.strayWindows.map(w => [w.step, w.title]), [['20-stray', 'Loose']]);
  assert.deepEqual(result.shown.map(e => [e.what, e.step, e.title]), [['BrowserWindow created visible', '30-created-visible', 'Shown at birth'],
    ['BrowserWindow created visible', '35-shown-after-event', 'Shown after']]);
  assert.deepEqual(result.steps.map(s => [s.name, s.ok]), [['10-factory', true], ['20-stray', false], ['30-created-visible', false], ['35-shown-after-event', false],
    ['40-visible', false], ['50-closed', true]]);
  assert.match(result.steps[4].notes.join('\n'), /1 window was visible at the end of the step: hub "Hub"/);
  assert.equal(result.visibleAtEnd, 1);
  assert.equal(result.ok, false);
  assert.deepEqual(smoke.visibleWindows(electron.BrowserWindow), []);
  new electron.BrowserWindow({ show: true });
  assert.equal(smoke.visibleWindows(electron.BrowserWindow).length, 1);
});

test('a clean run is ok, and a step can take pictures of hidden windows and run code in them', async () => {
  const electron = fakeElectron.create();
  const f = factory(electron);
  const dir = stepsDir({
    '10-clean.js': `module.exports = async s => {
      const w = s.ctx.make('orb', { title: 'Orb' });
      w.webContents.capturePage = async () => ({ toPNG: () => Buffer.from('png') });
      s.note('said ' + await s.js(w, '1 + 1'));
      s.note('picture ' + require('path').basename(await s.shot(w, 'orb')));
      s.note('shown so far ' + s.shown().length + ', windows ' + s.windows().length);
      try { s.fail('Stopped on purpose.'); } catch (e) { s.note(e.message); }
    };`,
  });
  const out = tempDir('out');
  const result = await smoke.run({ electron, stepsDir: dir, outDir: out, kindOf: f.kindOf, make: f.make });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.steps[0].notes, ['said 1 + 1', 'picture orb.png', 'shown so far 0, windows 1', 'Stopped on purpose.']);
  assert.equal(fs.readFileSync(path.join(out, 'orb.png'), 'utf8'), 'png');
  assert.match(fs.readFileSync(path.join(out, 'smoke.txt'), 'utf8'), /^The self-check passed/);
});

test('a step can take a picture before the result folder exists', async () => {
  const electron = fakeElectron.create();
  const f = factory(electron);
  const out = path.join(tempDir('out'), 'made-by-the-run');
  const dir = stepsDir({
    '10-shot.js': `module.exports = async s => {
      const w = s.ctx.make('orb', { title: 'Orb' });
      w.webContents.capturePage = async () => ({ toPNG: () => Buffer.from('png') });
      await s.shot(w, 'orb');
    };`,
  });
  const result = await smoke.run({ electron, stepsDir: dir, outDir: out, kindOf: f.kindOf, make: f.make });
  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.equal(fs.readFileSync(path.join(out, 'orb.png'), 'utf8'), 'png');
});

test('a step that goes on after it timed out is charged for what it shows later, and the step running then is not', async () => {
  const electron = fakeElectron.create();
  const f = factory(electron);
  const dir = stepsDir({
    '10-late.js': "module.exports = { timeout: 100, run: s => new Promise(() => { const w = s.ctx.make('orb', { title: 'Late' }); setTimeout(() => w.show(), 300); }) };",
    '20-busy.js': 'module.exports = async s => { await s.wait(600); };',
  });
  const result = await smoke.run({ electron, stepsDir: dir, outDir: tempDir('out'), kindOf: f.kindOf, make: f.make, restoreTraps: true });
  assert.deepEqual(result.shown.map(e => [e.what, e.step, e.title]), [['BrowserWindow.show', '10-late', 'Late']]);
  assert.deepEqual(result.steps.map(s => [s.name, s.ok]), [['10-late', false], ['20-busy', true]]);
  assert.match(result.steps[0].notes.join('\n'), /took longer than 100 ms[\s\S]*tried to show or open something: BrowserWindow\.show\./);
  assert.deepEqual(electron.calls, [], 'the late call never reached the window');
});

test('the traps stay on after the run, so a call that comes later is blocked, charged to its step, and written again with ok false', async () => {
  const electron = fakeElectron.create();
  const f = factory(electron);
  const out = tempDir('out');
  const dir = stepsDir({
    '10-quick.js': `module.exports = async s => {
      const w = s.ctx.make('orb', { title: 'Later' });
      s.ctx.win = w;
      setTimeout(() => {
        w.show();
        s.electron.dialog.showMessageBoxSync({ buttons: ['OK'] });
        s.ctx.picker = s.ctx.make('picker', { show: true, title: 'Late picker' });
        s.ctx.lateDone = true;
      }, 250);
    };`,
  });
  const ctx = { electron, stepsDir: dir, outDir: out, kindOf: f.kindOf, make: f.make };
  const result = await smoke.run(ctx);
  assert.equal(result.ok, true, 'nothing was shown while the run went on');
  await smoke.until(() => ctx.lateDone, { timeout: 10000, what: 'the late calls' });
  await smoke.until(() => JSON.parse(fs.readFileSync(path.join(out, 'smoke.json'), 'utf8')).shown.length === 3, { timeout: 10000, what: 'the late window' });
  assert.deepEqual(electron.calls, [], 'the late show and message box were blocked');
  assert.deepEqual([ctx.win.isVisible(), ctx.picker.isVisible()], [false, false], 'the window made visible after the run was hidden');
  assert.equal(result.shown.length, 0, 'the result already returned is not changed');
  const saved = JSON.parse(fs.readFileSync(path.join(out, 'smoke.json'), 'utf8'));
  assert.equal(saved.ok, false);
  assert.deepEqual(saved.shown.map(e => [e.what, e.step]), [['BrowserWindow.show', '10-quick'], ['dialog.showMessageBoxSync', '10-quick'], ['BrowserWindow created visible', '10-quick']]);
  assert.deepEqual(saved.steps.map(s => [s.name, s.ok]), [['10-quick', false]]);
  assert.match(saved.steps[0].notes.join('\n'), /tried to show or open something: BrowserWindow\.show, dialog\.showMessageBoxSync, BrowserWindow created visible\./);
  assert.match(fs.readFileSync(path.join(out, 'smoke.txt'), 'utf8'), /^The self-check failed[\s\S]*Shown: BrowserWindow\.show in 10-quick/);

  // A later run on the same electron takes the traps over: the first run sees nothing of it.
  const again = await smoke.run({ ...ctx, stepsDir: stepsDir({ '10-born-visible.js': "module.exports = async s => { s.ctx.make('picker', { show: true, title: 'Second run' }); };" }), outDir: tempDir('out') });
  assert.deepEqual(again.shown.map(e => [e.what, e.step]), [['BrowserWindow created visible', '10-born-visible']]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'smoke.json'), 'utf8')).shown.length, 3, 'the first run did not take the second run\'s window');
});

test('a window minimized to the taskbar counts as on screen, is hidden at the step end, and is not blamed on later steps', async () => {
  const loose = fakeElectron.create();
  const mini = new loose.BrowserWindow({ show: false });
  mini.minimize();
  assert.deepEqual([mini.isVisible(), mini.isMinimized()], [false, true], 'as on Windows, a minimized window is not called visible');
  assert.deepEqual(smoke.visibleWindows(loose.BrowserWindow), [mini]);

  const electron = fakeElectron.create();
  const f = factory(electron);
  // As if minimize() were reached some way no trap can see, such as a copy taken before the run began.
  const ctx = { electron, outDir: tempDir('out'), kindOf: f.kindOf, make: f.make, minimize: electron.BrowserWindow.prototype.minimize };
  ctx.stepsDir = stepsDir({
    '10-minimized.js': "module.exports = async s => { s.ctx.win = s.ctx.make('orb', { title: 'Mini' }); s.ctx.minimize.call(s.ctx.win); };",
    '20-after.js': 'module.exports = async () => {};',
  });
  const result = await smoke.run(ctx);
  assert.deepEqual(result.steps.map(s => [s.name, s.ok]), [['10-minimized', false], ['20-after', true]]);
  assert.match(result.steps[0].notes.join('\n'), /1 window was visible at the end of the step: orb "Mini" \(minimized to the taskbar\)\./);
  assert.equal(result.visibleAtEnd, 1);
  assert.equal(ctx.win.visible, false, 'hidden, so it is off the taskbar');
  assert.equal(result.ok, false);
});

test('a window whose page can still open alert or confirm boxes fails the first step it is seen in', async () => {
  const electron = fakeElectron.create();
  const f = factory(electron);
  const dir = stepsDir({
    '10-dialogs-on.js': "module.exports = async s => { s.ctx.make('viewer', { title: 'Viewer', webPreferences: {} }); };",
    '20-still-open.js': 'module.exports = async () => {};',
    '30-dialogs-off.js': "module.exports = async s => { s.ctx.make('orb', { title: 'Orb' }); };",
    // As while Electron closes a window: its page is already gone, the window not yet.
    '40-closing.js': "module.exports = async s => { s.ctx.make('orb', { title: 'Closing' }).webContents.destroyed = true; };",
  });
  const result = await smoke.run({ electron, stepsDir: dir, outDir: tempDir('out'), kindOf: f.kindOf, make: f.make });
  assert.deepEqual(result.steps.map(s => [s.name, s.ok]), [['10-dialogs-on', false], ['20-still-open', true], ['30-dialogs-off', true], ['40-closing', true]]);
  assert.match(result.steps[0].notes.join('\n'), /without webPreferences\.disableDialogs can open alert and confirm boxes that no trap stops: viewer "Viewer"\./);
  assert.equal(result.ok, false);
});

// ---------- tools/smoke.js ----------

function fakeSpawn(behave) {
  const seen = [];
  const spawn = (file, args, opts) => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    seen.push({ file, args, opts, child, alive: { root: fs.existsSync(opts.env.AIDINAL_USERDATA) } });
    setTimeout(() => behave(child, opts.env), 10);
    return child;
  };
  return { spawn, seen };
}
const exitWith = (child, code) => { child.exitCode = code; child.emit('exit', code, null); child.emit('close', code, null); };
function writeResult(env, result) {
  fs.mkdirSync(env.AIDINAL_SMOKE_DIR, { recursive: true });
  fs.writeFileSync(path.join(env.AIDINAL_SMOKE_DIR, 'smoke.json'), JSON.stringify(result));
}
const GOOD = { ok: true, real: false, steps: [{ name: '10-orb', ok: true, ms: 5, notes: [] }], shown: [], strayWindows: [], visibleAtEnd: 0, bench: {} };
function sink() { let text = ''; return { write: s => { text += s; return true; }, text: () => text }; }
function deps(extra) {
  const stdout = sink(), stderr = sink();
  const env = { PATH: process.env.PATH || '', ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', ANTHROPIC_API_KEY: 'none', CLAUDE_CODE_GIT_BASH_PATH: path.join('Git', 'bin', 'bash.exe') };
  return { stdout, stderr, env, electronPath: () => path.join('dist', 'electron.exe'),
    findClaude: () => '', kill: () => {}, ...extra };
}

test('tools/smoke.js makes temp userData, board, hub, voice file, work folder and CLAUDE_CONFIG_DIR, and points AIDINAL_CLAUDE at the fake', async () => {
  let during = null;
  const { spawn, seen } = fakeSpawn((child, env) => {
    const root = path.dirname(env.AIDINAL_USERDATA);
    during = { root, config: JSON.parse(fs.readFileSync(path.join(env.AIDINAL_USERDATA, 'config.json'), 'utf8')), dirs: [env.AIDINAL_USERDATA, env.CLAUDE_CONFIG_DIR, env.AIDINAL_SMOKE_CLAUDE_CONFIG, env.CLAUDE_CODE_TMPDIR, env.TEMP].map(d => fs.statSync(d).isDirectory()),
      memory: JSON.parse(fs.readFileSync(env.AIDINAL_FAKE_MEMORY, 'utf8')) };
    writeResult(env, GOOD);
    exitWith(child, 0);
  });
  const d = deps({ spawn });
  const code = await launcher.main([], d);
  assert.equal(code, 0, d.stderr.text());
  const { file, args, opts } = seen[0];
  const env = opts.env;
  assert.equal(file, path.join('dist', 'electron.exe'));
  assert.deepEqual(args, [path.join(__dirname, '..')]);
  assert.equal(opts.windowsHide, true);
  assert.equal(env.AIDINAL_SMOKE, '1');
  assert.equal(env.AIDINAL_CLAUDE, path.join(__dirname, '..', 'tools', 'fake-claude.js'));
  assert.equal('ELECTRON_RUN_AS_NODE' in env, false);
  assert.equal('CLAUDE_CODE_ENTRYPOINT' in env, false);
  assert.equal('ANTHROPIC_API_KEY' in env, false, 'no key that could spend money reaches the app');
  assert.equal(env.CLAUDE_CODE_GIT_BASH_PATH, path.join('Git', 'bin', 'bash.exe'));
  assert.equal(env.AIDINAL_SMOKE_NO_PROMPT, undefined);
  assert.equal(env.AIDINAL_SMOKE_REAL, undefined);
  assert.equal(env.CLAUDE_CONFIG_DIR, env.AIDINAL_SMOKE_CLAUDE_CONFIG);
  assert.ok(env.AIDINAL_FAKE_MEMORY.startsWith(env.TEMP + path.sep), 'the made-up free memory sits in the temp folder the app reads it from');
  assert.ok(during.memory.freeMb >= 16 * 1024 && during.memory.totalMb > during.memory.freeMb, 'plenty free, so nothing in the check waits for memory');
  for (const key of ['AIDINAL_USERDATA', 'AIDINAL_BOARD_FILE', 'AIDINAL_HUB_KEEP', 'AIDINAL_VOICE_FILE', 'LOCALFLOW_SERVE_FILE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR', 'TEMP', 'TMP', 'AIDINAL_FAKE_MEMORY']) {
    assert.ok(env[key].startsWith(during.root + path.sep), `${key} is inside the temp folder`);
  }
  assert.ok(during.root.startsWith(os.tmpdir()));
  assert.deepEqual(during.dirs, [true, true, true, true, true]);
  assert.deepEqual(during.config, { v: 1, workdir: path.join(during.root, 'work') });
  assert.equal(fs.existsSync(during.root), false, 'the temp folders are gone afterwards');
  assert.ok(fs.existsSync(path.join(env.AIDINAL_SMOKE_DIR, 'smoke.json')), 'the results stay');
  temps.push(env.AIDINAL_SMOKE_DIR);
  assert.match(d.stdout.text(), /The self-check passed: 1 step/);
});

test('tools/smoke.js --real uses the found claude.exe with no prompt, and stops with a sentence when there is none', async () => {
  const exe = path.join(tempDir('claude'), 'claude.exe');
  fs.writeFileSync(exe, '');
  const { spawn, seen } = fakeSpawn((child, env) => { writeResult(env, { ...GOOD, real: true }); exitWith(child, 0); });
  const out = tempDir('out');
  const d = deps({ spawn, findClaude: () => exe });
  assert.equal(await launcher.main(['--real', '--only', '10,20', '--out', out], d), 0, d.stderr.text());
  const env = seen[0].opts.env;
  assert.deepEqual([env.AIDINAL_CLAUDE, env.AIDINAL_SMOKE_NO_PROMPT, env.AIDINAL_SMOKE_REAL, env.AIDINAL_SMOKE_ONLY, env.AIDINAL_SMOKE_DIR], [exe, '1', '1', '10,20', out]);
  const none = deps({ spawn });
  assert.equal(await launcher.main(['--real'], none), 1);
  assert.match(none.stderr.text(), /Claude Code was not found/);
  assert.equal(seen.length, 1, 'Electron never started without claude.exe');
  const prompt = fakeSpawn((child, env) => { writeResult(env, GOOD); exitWith(child, 0); });
  assert.equal(await launcher.main(['--no-prompt'], deps({ spawn: prompt.spawn })), 0);
  assert.equal(prompt.seen[0].opts.env.AIDINAL_SMOKE_NO_PROMPT, '1');
  temps.push(prompt.seen[0].opts.env.AIDINAL_SMOKE_DIR);
});

test('tools/smoke.js fails on a failed check, on a missing smoke.json, on a hang, and on a flag it does not know', async () => {
  const failed = fakeSpawn((child, env) => { writeResult(env, { ...GOOD, ok: false, steps: [{ name: '10-orb', ok: false, ms: 9, notes: ['Failed: it broke.'] }] }); exitWith(child, 0); });
  const d1 = deps({ spawn: failed.spawn, out: tempDir('out') });
  assert.equal(await launcher.main(['--out', d1.out], d1), 1);
  assert.match(d1.stdout.text(), /The self-check failed[\s\S]*10-orb/);
  const silent = fakeSpawn(child => exitWith(child, 2));
  const out2 = tempDir('out');
  fs.writeFileSync(path.join(out2, 'smoke.json'), JSON.stringify(GOOD));
  const d2 = deps({ spawn: silent.spawn });
  assert.equal(await launcher.main(['--out', out2], d2), 1, 'an old passing result in a reused folder does not count');
  const written = JSON.parse(fs.readFileSync(path.join(out2, 'smoke.json'), 'utf8'));
  assert.equal(written.ok, false);
  assert.match(written.steps[0].notes[0], /exited with code 2 without a readable smoke\.json/);
  const odd = fakeSpawn((child, env) => { writeResult(env, { ok: true }); exitWith(child, 0); });
  const out7 = tempDir('out');
  assert.equal(await launcher.main(['--out', out7], deps({ spawn: odd.spawn })), 1, 'a result without steps is not a pass');
  const claims = fakeSpawn((child, env) => { writeResult(env, { ...GOOD, shown: [{ what: 'BrowserWindow.show', step: '10-orb', kind: 'orb', title: '' }] }); exitWith(child, 0); });
  assert.equal(await launcher.main(['--out', tempDir('out')], deps({ spawn: claims.spawn })), 1, 'ok true with something shown is not a pass');
  const blocked = path.join(tempDir('out'), 'a-file');
  fs.writeFileSync(blocked, '');
  const d8 = deps({ spawn: () => assert.fail('no start') });
  assert.equal(await launcher.main(['--out', path.join(blocked, 'inside')], d8), 1);
  assert.match(d8.stderr.text(), /temp folders for the check could not be made/);
  let killed = 0;
  const hang = fakeSpawn(() => {});
  const d3 = deps({ spawn: hang.spawn, timeoutMs: 50, kill: child => { killed += 1; exitWith(child, null); } });
  const out3 = tempDir('out');
  assert.equal(await launcher.main(['--out', out3], d3), 1);
  assert.equal(killed, 1);
  assert.match(JSON.parse(fs.readFileSync(path.join(out3, 'smoke.json'), 'utf8')).steps[0].notes[0], /did not finish/);
  const stuck = fakeSpawn(() => {});
  const d6 = deps({ spawn: stuck.spawn, timeoutMs: 30, killWaitMs: 30, kill: () => {} });
  const out6 = tempDir('out');
  assert.equal(await launcher.main(['--out', out6], d6), 1, 'a process that will not stop still ends the check');
  assert.match(JSON.parse(fs.readFileSync(path.join(out6, 'smoke.json'), 'utf8')).steps[0].notes[0], /did not finish in 30 ms/);
  const d4 = deps({ spawn: () => assert.fail('no start') });
  assert.equal(await launcher.main(['--loud'], d4), 1);
  assert.match(d4.stderr.text(), /unknown option '--loud'/);
  const d5 = deps({ spawn: () => { throw new Error('no such file'); } });
  assert.equal(await launcher.main(['--out', tempDir('out')], d5), 1);
  assert.match(d5.stderr.text(), /could not start/i);
});

test('tools/smoke.js fails when Electron crashes after writing a passing smoke.json, and names the exit code and the log', async () => {
  const ACCESS_VIOLATION = 3221225477;
  const crash = fakeSpawn((child, env) => {
    writeResult(env, GOOD);
    child.stderr.write('node-pty could not stop its terminal\n');
    setTimeout(() => exitWith(child, ACCESS_VIOLATION), 20);
  });
  const out = tempDir('out');
  const d = deps({ spawn: crash.spawn });
  assert.equal(await launcher.main(['--out', out], d), 1);
  const saved = JSON.parse(fs.readFileSync(path.join(out, 'smoke.json'), 'utf8'));
  assert.equal(saved.ok, false);
  assert.deepEqual(saved.steps.map(s => [s.name, s.ok]), [['10-orb', true], ['electron', false]]);
  assert.match(saved.steps[1].notes[0], new RegExp(`Electron exited with code ${ACCESS_VIOLATION} after it wrote smoke\\.json\\.`));
  assert.ok(saved.steps[1].notes.includes('node-pty could not stop its terminal'), 'the end of the log is kept');
  assert.match(fs.readFileSync(path.join(out, 'smoke.txt'), 'utf8'), /^The self-check failed[\s\S]*electron failed/);
  assert.match(d.stdout.text(), /^The self-check failed/);
});

test('findClaude looks on PATH and in the usual install folder of the profile it is given', () => {
  const home = tempDir('home');
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  assert.equal(launcher.findClaude({ PATH: '', USERPROFILE: home }), '');
  fs.writeFileSync(path.join(bin, 'claude.exe'), '');
  assert.equal(launcher.findClaude({ PATH: '', USERPROFILE: home }), path.join(bin, 'claude.exe'));
  const other = tempDir('path');
  fs.writeFileSync(path.join(other, 'claude.exe'), '');
  assert.equal(launcher.findClaude({ PATH: other, USERPROFILE: home }), path.join(other, 'claude.exe'));
});
