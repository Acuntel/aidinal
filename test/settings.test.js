'use strict';
// The settings page: sections parts add and the page draws from data (lib/settings-model.js), the part that adds this
// package's sections, doors, menu items and the key helper (parts/70-settings.js), and the page's own drawing
// (web/settings.js). Every change goes through ctx.setConfig, which writes config.json atomically; here that is the
// same validate-and-save main.js does, into a temp folder. Nothing here opens a window or starts a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../lib/settings-model');
const configLib = require('../lib/config');
const atomic = require('../lib/atomic');
const shortcuts = require('../lib/shortcuts');
const part = require('../parts/70-settings');
const page = require('../web/settings');
const { fakeCtx } = require('../test-support/fake-ctx');

const ROOT = path.join(__dirname, '..');
const LOCALFLOW = Object.freeze({ engine: 'localflow', talkKey: 'LeftAlt', askKey: 'RightAlt' });
const LOOK_TARGETS = ['orb', 'hub', 'viewer', 'picker'];
const SETTINGS = Object.freeze({ kind: 'settings' });
const BROKEN_COPY = /[\u{2014}\u{FE0F}\p{Emoji_Presentation}]|[\p{L}\p{N}]!+/u;

const door = (ctx, name, payload, sender = SETTINGS) => ctx.doors.run(name, payload, sender);
const rowsOf = sections => sections.flatMap(s => s.rows);
const noHelper = Object.freeze({ findAhk: () => '', listProcesses: async () => [], spawn: () => { throw new Error('The key helper must not start here.'); } });
const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const AHK = path.join('X:', 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
const OWN_SCRIPTS = Object.freeze([Object.freeze({ name: 'AutoHotkey64.exe', cmd: 'AutoHotkey64.exe D:\\code\\aidinal\\setup\\pc\\shortcuts.ahk' })]);
const HELPER_ON = Object.freeze({ shortcuts: { overrides: {}, runAhk: true } });
const changedSent = ctx => ctx.called('send').filter(args => args[0] === 'settings' && args[1] === 'settings.changed').length;
const helperRow = sections => rowsOf(sections).find(r => r.key === 'shortcuts.runAhk');
const anywhereNote = list => list.groups.find(g => g.id === 'anywhere').note;

/** A stand-in for spawn that keeps every AutoHotkey process it was asked for. */
function fakeProcs() {
  const procs = [];
  const spawn = (...args) => {
    const p = { args, handlers: {}, killed: 0, on(name, f) { this.handlers[name] = f; }, kill() { this.killed += 1; } };
    procs.push(p);
    return p;
  };
  return { procs, spawn };
}

function tempDirs(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p12-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const dirs = { root, home: path.join(root, 'home'), work: path.join(root, 'work'), other: path.join(root, 'other'), userData: path.join(root, 'userData') };
  [dirs.home, dirs.work, dirs.other, dirs.userData].forEach(d => fs.mkdirSync(d));
  return dirs;
}

/** A part started on a fake ctx whose setConfig does what main.js's does, into a temp userData folder. */
async function app(t, { config = {}, overrides = {}, deps = {} } = {}) {
  const dirs = tempDirs(t);
  const first = configLib.validate({ v: 1, workdir: dirs.work, ...config }).config;
  configLib.save(dirs.userData, first);
  const ctx = fakeCtx({
    ROOT, dataDir: dirs.userData, config: first, engine: LOCALFLOW,
    setConfig(next) {
      const checked = configLib.validate(next);
      if (checked.problems.length) throw new Error(`${checked.problems[0].replace(/, so [^,]*\.$/, '')}, so the settings were not saved.`);
      configLib.save(dirs.userData, checked.config);
      ctx.config = checked.config;
      ctx.bus.emit('config', checked.config);
      return checked.config;
    },
    ...overrides,
  });
  await part.start(ctx, { home: dirs.home, ...noHelper, ...deps });
  return { ctx, dirs, file: path.join(dirs.userData, 'config.json') };
}

// ---------- the model ----------

function memoryModel(start = {}) {
  let config = configLib.validate(start).config;
  const saved = [], problems = [];
  const m = model.createSettings({ read: () => config, save: next => { saved.push(next); config = next; return next; }, onProblem: p => problems.push(p) });
  return { m, saved, problems, config: () => config };
}

test('sections render from data: parts add them, and the page gets them in order with the values as they are now', async () => {
  const { m, saved, config } = memoryModel();
  m.addSection({ id: 'later', title: 'Later', order: 60, rows: [{ key: 'live.enabled', label: 'Live', kind: 'toggle', value: true }] });
  m.addSection({ id: 'look', title: 'Look', order: 20, rows: () => [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: config().look.jiggle }] });
  const got = m.sections();
  assert.deepEqual(got.map(s => [s.id, s.title]), [['look', 'Look'], ['later', 'Later']]);
  assert.equal(got[0].rows[0].value, 0.4);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), got, 'only data reaches the page');
  const after = await m.set('look.jiggle', 0.8);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].look.jiggle, 0.8);
  assert.equal(after.value, 0.8, 'set gives the row as it is now');
  assert.equal(m.sections()[0].rows[0].value, 0.8);
  assert.equal(m.has('look.jiggle'), true);
  assert.equal(m.has('look.view'), false);
});

test('validateRow names what is wrong, and a broken row is left out with one problem', () => {
  assert.equal(model.validateRow({ key: 'orb.todoTools', label: 'Fine', kind: 'toggle', value: false }), '');
  const bad = [
    null,
    { key: '', label: 'No key', kind: 'toggle', value: true },
    { key: 'a.b', label: '', kind: 'toggle', value: true },
    { key: 'a.b', label: 'Wheel', kind: 'wheel', value: 1 },
    { key: 'a.b', label: 'Toggle', kind: 'toggle', value: 'yes' },
    { key: 'a.b', label: 'Slider', kind: 'slider', min: 2, max: 1, step: 0.1, value: 1 },
    { key: 'a.b', label: 'Slider', kind: 'slider', min: 0, max: 1, step: 0, value: 0.5 },
    { key: 'a.b', label: 'Choice', kind: 'choice', options: [], value: 'x' },
    { key: 'a.b', label: 'Choice', kind: 'choice', options: [{ value: 'x', label: 'X' }], value: 'y' },
    { key: 'a.b', label: 'Text', kind: 'text', value: 3 },
    { key: 'a.b', label: 'Fine', kind: 'toggle', value: true, say: 7 },
  ];
  for (const row of bad) assert.match(model.validateRow(row), /^[A-Z].*\.$/, JSON.stringify(row));
  const { m, problems } = memoryModel();
  m.addSection({ id: 'x', title: 'X', rows: [{ key: 'a.b', label: 'Bad', kind: 'toggle', value: 'yes' }, { key: 'live.enabled', label: 'Good', kind: 'toggle', value: true }] });
  m.addSection({ id: 'y', title: 'Y', rows: () => { throw new Error('no rows today'); } });
  assert.deepEqual(rowsOf(m.sections()).map(r => r.key), ['live.enabled']);
  assert.deepEqual(rowsOf(m.sections()).map(r => r.key), ['live.enabled']);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.ok(problems.some(p => p.includes('no rows today')));
  assert.throws(() => m.addSection({ id: 'Bad Id', title: 'X', rows: [] }), /^Error: The settings section/);
  assert.throws(() => m.addSection({ id: 'z', title: '', rows: [] }), /needs a title/);
});

test('set refuses unknown keys, shown rows and values out of range, each with a sentence, and saves nothing then', async () => {
  const { m, saved } = memoryModel();
  m.addSection({ id: 'look', title: 'Look', rows: () => [
    { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.4 },
    { key: 'engine.talkKey', label: 'Talk key', kind: 'shown', value: 'Left Alt', say: 'You change it in LocalFlow.' },
    { key: 'live.enabled', label: 'Live on screen', kind: 'toggle', value: true },
    { key: 'look.view', label: 'View', kind: 'choice', value: 'plain', options: [{ value: 'plain', label: 'Plain' }, { value: 'terminal', label: 'Terminal' }] },
    { key: 'shortcuts.runAhk', label: 'Key helper', kind: 'toggle', value: false, disabled: true, note: 'AutoHotkey v2 is not installed on this computer.' },
  ] });
  await assert.rejects(m.set('nope', 1), { message: 'There is no setting called nope.' });
  await assert.rejects(m.set('engine.talkKey', 'F13'), /Talk key is shown here, and it is changed elsewhere\. You change it in LocalFlow\./);
  await assert.rejects(m.set('look.jiggle', 2), /Jiggle takes a number from 0 to 1\.2\./);
  await assert.rejects(m.set('look.jiggle', '0.5'), /Jiggle takes a number/);
  await assert.rejects(m.set('live.enabled', 'yes'), /Live on screen is either on or off\./);
  await assert.rejects(m.set('look.view', 'wide'), /View takes one of: Plain, Terminal\./);
  await assert.rejects(m.set('shortcuts.runAhk', true), /AutoHotkey v2 is not installed/);
  assert.equal(saved.length, 0);
  await m.set('look.jiggle', 0.73);
  assert.equal(saved[0].look.jiggle, 0.75, 'a slider value lands on its step');
});

test('a button row runs its own action, a row may change a setting its own way, and a model without a save refuses', async () => {
  const { m, saved } = memoryModel();
  const ran = [];
  m.addSection({ id: 'acts', title: 'Actions', rows: () => [
    { key: 'accounts.check', label: 'Check accounts', kind: 'button', value: 'Check now', run: v => { ran.push(v); } },
    { key: 'accounts.nothing', label: 'Nothing here', kind: 'button', value: 'Press' },
    { key: 'look.view', label: 'View', kind: 'choice', value: 'plain', options: [{ value: 'plain', label: 'Plain' }, { value: 'terminal', label: 'Terminal' }],
      apply: (config, value) => ({ ...config, look: { ...config.look, view: value, reduceMotion: 'on' } }) },
    { key: 'workdir', label: 'Work folder', kind: 'text', value: '' },
  ] });
  assert.equal((await m.set('accounts.check', 'anything')).key, 'accounts.check');
  assert.deepEqual(ran, [true]);
  await assert.rejects(m.set('accounts.nothing', true), /Nothing here has nothing to change\./);
  await m.set('look.view', 'terminal');
  assert.deepEqual([saved[0].look.view, saved[0].look.reduceMotion], ['terminal', 'on'], 'the row\'s own change is saved whole');
  await assert.rejects(m.set('workdir', 'a\nb'), /Work folder takes text of at most 2000 characters on one line\./);
  const bare = model.createSettings();
  bare.addSection({ id: 'look', title: 'Look', rows: [{ key: 'live.enabled', label: 'Live', kind: 'toggle', value: true }] });
  await assert.rejects(bare.set('live.enabled', false), /Settings cannot be saved here\./);
  assert.throws(() => bare.addSection({ id: 'look', title: 'Look', rows: 'none' }), /needs rows/);
  assert.throws(() => bare.addSection({ id: 'look', title: 'Look', rows: [], order: 'first' }), /order or a say line/);
  const noisy = model.createSettings({ onProblem: () => { throw new Error('a listener that breaks'); } });
  noisy.addSection({ id: 'x', title: 'X', rows: () => 'not a list' });
  assert.deepEqual(noisy.sections(), [], 'a broken listener never stops the page');
});

test('a section added again takes the new rows, and a line already shown moves to the section that adds it last', () => {
  const { m } = memoryModel();
  m.addSection({ id: 'orbs', title: 'Orbs', order: 30, rows: [{ key: 'live.enabled', label: 'Live on screen', kind: 'toggle', value: true }, { key: 'orb.todoTools', label: 'Keep a step list', kind: 'toggle', value: false }] });
  m.addSection({ id: 'live', title: 'Live', order: 90, rows: [{ key: 'live.enabled', label: 'Show the live panel', kind: 'toggle', value: true }] });
  m.addSection({ id: 'orbs', title: 'Orbs', rows: [{ key: 'orb.statusLine', label: 'Status line', kind: 'toggle', value: true }] });
  const got = m.sections();
  assert.deepEqual(got.map(s => [s.id, s.rows.map(r => r.key)]), [['orbs', ['orb.todoTools', 'orb.statusLine']], ['live', ['live.enabled']]]);
  assert.equal(got[1].rows[0].label, 'Show the live panel');
});

test('of(ctx) gives one model for a ctx, so a part that starts earlier can add its section first', async t => {
  const ctx = fakeCtx({ ROOT });
  const first = model.of(ctx);
  first.addSection({ id: 'accounts', title: 'Accounts', order: 25, rows: [{ key: 'accounts.switchAutomatically', label: 'Move to the next account by itself', kind: 'toggle', value: false }] });
  assert.equal(model.of(ctx), first);
  await part.start(ctx, { home: os.tmpdir(), ...noHelper });
  assert.equal(ctx.settings, first);
  const ids = (await door(ctx, 'settings.sections')).map(s => s.id);
  assert.deepEqual(ids, ['you', 'look', 'accounts', 'orbs', 'keys', 'live']);
  t.diagnostic(`sections: ${ids.join(', ')}`);
});

// ---------- the part ----------

test('the settings door writes config.json atomically through ctx.setConfig, and refuses an unknown key with nothing written', async t => {
  const writes = t.mock.method(atomic, 'writeJsonAtomic');
  const { ctx, dirs, file } = await app(t);
  const answer = await door(ctx, 'settings.set', { key: 'look.jiggle', value: 0.8 });
  assert.equal(answer.ok, true);
  assert.ok(Array.isArray(answer.sections), 'the page redraws from the answer');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).look.jiggle, 0.8);
  assert.ok(writes.mock.calls.some(c => c.arguments[0] === file), 'config.json went through the atomic writer');
  assert.deepEqual(fs.readdirSync(dirs.userData).filter(f => f.endsWith('.tmp')), [], 'no temp file is left');
  assert.equal(ctx.config.look.jiggle, 0.8);
  const before = fs.readFileSync(file, 'utf8');
  assert.deepEqual(await door(ctx, 'settings.set', { key: 'nope', value: 1 }), { error: 'There is no setting called nope.' });
  assert.deepEqual(await door(ctx, 'settings.set', { key: 'look.jiggle', value: 9 }), { error: 'Jiggle takes a number from 0 to 1.2.' });
  assert.match((await door(ctx, 'settings.set', 'look.jiggle')).error, /needs the name of a setting and its new value/);
  assert.match((await door(ctx, 'settings.set', { key: 'look.jiggle', value: { a: 1 } })).error, /needs the name of a setting and its new value/);
  assert.match((await door(ctx, 'settings.set', { key: 'look.jiggle', value: 0.5 }, { kind: 'orb' })).error, /not open to this window/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a refused save says why in a sentence and changes nothing', async t => {
  const { ctx, file } = await app(t, { overrides: { setConfig: () => { throw new Error('Covort could not read your settings file when it started, so it saves no settings until it starts again.'); } } });
  const before = fs.readFileSync(file, 'utf8');
  assert.deepEqual(await door(ctx, 'settings.set', { key: 'look.jiggle', value: 0.6 }),
    { error: 'Covort could not read your settings file when it started, so it saves no settings until it starts again.' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a Jiggle change sends the look event to orbs, the main orb, viewers and the picker, and other changes do not', async t => {
  const { ctx } = await app(t);
  await door(ctx, 'settings.set', { key: 'look.jiggle', value: 0.8 });
  const looks = () => ctx.called('send').filter(args => args[1] === 'look');
  assert.equal(looks().length, 1);
  assert.deepEqual(looks()[0][0], LOOK_TARGETS);
  assert.equal(looks()[0][2].jiggle, 0.8);
  assert.equal(looks()[0][2].openDepth, 0.3);
  await door(ctx, 'settings.set', { key: 'orb.todoTools', value: true });
  assert.equal(looks().length, 1, 'no look event without a look change');
  assert.ok(ctx.called('send').some(args => args[0] === 'settings' && args[1] === 'settings.changed'), 'an open settings page hears that something changed');
  // The main orb is dark glass with no water now (PF2), so the open depth moves nothing and no row sets it.
  assert.deepEqual(await door(ctx, 'settings.set', { key: 'look.openDepth', value: 0.5 }), { error: 'There is no setting called look.openDepth.' });
  assert.equal(looks().length, 1, 'a refused change sends no look event');
});

test('the rows cover who you are, the work folder, Jiggle, the orb switches, the step list, the talk key, the mouse-hold command and live on screen', async t => {
  const { ctx } = await app(t);
  const sections = await door(ctx, 'settings.sections');
  const rows = rowsOf(sections);
  const row = key => rows.find(r => r.key === key);
  assert.deepEqual(sections.map(s => s.title), ['You', 'Look', 'Orbs', 'Keys', 'Live on screen']);
  assert.deepEqual([row('person').label, row('person').kind], ['Who you are', 'choice']);
  assert.deepEqual(row('person').options.slice(0, 2), [{ value: 'sam', label: 'Sam', color: '#8ccbff' }, { value: 'brady', label: 'Brady', color: '#e3a6ff' }]);
  assert.deepEqual([row('workdir').label, row('workdir').kind], ['Work folder', 'text']);
  assert.deepEqual([row('look.jiggle').label, row('look.jiggle').kind, row('look.jiggle').min, row('look.jiggle').max, row('look.jiggle').value], ['Jiggle', 'slider', 0, 1.2, 0.4]);
  assert.equal(row('look.openDepth'), undefined, 'no open orb is water now, the main orb included, so no depth row');
  assert.deepEqual(sections.find(s => s.title === 'Look').rows.map(r => r.key), ['look.jiggle']);
  assert.deepEqual([row('orb.userSettings').label, row('orb.userSettings').value], ['Use my own Claude Code settings in orbs', true]);
  assert.deepEqual([row('orb.hookNotices').label, row('orb.hookNotices').kind], ['Notices from my own hooks in orbs', 'toggle']);
  assert.deepEqual([row('orb.todoTools').label, row('orb.todoTools').value], ['Keep a step list', false]);
  assert.match(row('orb.todoTools').say, /^Off by default/);
  assert.deepEqual([row('engine.talkKey').label, row('engine.talkKey').kind, row('engine.talkKey').value], ['Talk key', 'shown', 'Left Alt']);
  assert.match(row('engine.talkKey').say, /LocalFlow's tray menu/);
  assert.deepEqual([row('voice.transcribe.cmd').label, row('voice.transcribe.cmd').kind, row('voice.transcribe.cmd').value], ['Mouse-hold command', 'shown', 'Found by itself']);
  assert.deepEqual([row('live.enabled').kind, row('live.enabled').value], ['toggle', true]);
  assert.equal(row('shortcuts.runAhk').disabled, true);
  assert.match(row('shortcuts.runAhk').note, /AutoHotkey v2 is not installed/);
  assert.deepEqual([row('commands').kind, row('commands').press], ['button', 'commands']);
  for (const r of rows) {
    assert.doesNotMatch(`${r.label} ${r.say || ''} ${r.note || ''} ${r.value}`, BROKEN_COPY, r.key);
    if (r.say) assert.match(r.say, /^[A-Z].*\.$/, `${r.key} says a full sentence`);
  }
});

test('without a dictation program the talk key says so, and a set mouse-hold command is shown as it is', async t => {
  const cmd = ['made-up-transcriber.exe', '--file', 'the recording.wav'];
  const { ctx } = await app(t, { config: { voice: { transcribe: { cmd, cwd: '', tidy: false } } }, overrides: { engine: undefined } });
  const rows = rowsOf(await door(ctx, 'settings.sections'));
  const talk = rows.find(r => r.key === 'engine.talkKey');
  assert.equal(talk.value, 'Not known yet');
  assert.match(talk.say, /No dictation program has said hello yet/);
  assert.equal(rows.find(r => r.key === 'voice.transcribe.cmd').value, 'made-up-transcriber.exe --file "the recording.wav"');
});

test('the work folder refuses the home folder, a missing folder and a part path with a sentence, and empty means the default', async t => {
  const { ctx, dirs } = await app(t);
  assert.match((await door(ctx, 'settings.set', { key: 'workdir', value: dirs.home })).error, /cannot be your home folder/);
  assert.match((await door(ctx, 'settings.set', { key: 'workdir', value: path.join(dirs.root, 'missing') })).error, /does not exist/);
  assert.match((await door(ctx, 'settings.set', { key: 'workdir', value: 'relative' })).error, /not a full path/);
  assert.equal(ctx.config.workdir, dirs.work);
  assert.equal((await door(ctx, 'settings.set', { key: 'workdir', value: `  ${dirs.other}  ` })).ok, true);
  assert.equal(ctx.config.workdir, dirs.other);
  assert.equal((await door(ctx, 'settings.set', { key: 'workdir', value: '' })).ok, true);
  assert.equal(ctx.config.workdir, '');
  const shown = rowsOf(await door(ctx, 'settings.sections')).find(r => r.key === 'workdir');
  assert.equal(shown.value, '');
  assert.match(shown.placeholder, /Claude folder in your home folder/);
});

test('notices from my own hooks set and clear CLAUDE_NOTIFY_DRY in orb.env and keep the other variables', async t => {
  const { ctx } = await app(t, { config: { orb: { env: { CLAUDE_NOTIFY_DRY: '1', MADE_UP: 'x' } } } });
  const value = async () => rowsOf(await door(ctx, 'settings.sections')).find(r => r.key === 'orb.hookNotices').value;
  assert.equal(await value(), false, 'quiet in orbs');
  await door(ctx, 'settings.set', { key: 'orb.hookNotices', value: true });
  assert.deepEqual(ctx.config.orb.env, { MADE_UP: 'x' });
  assert.equal(await value(), true);
  await door(ctx, 'settings.set', { key: 'orb.hookNotices', value: false });
  assert.deepEqual(ctx.config.orb.env, { MADE_UP: 'x', CLAUDE_NOTIFY_DRY: '1' });
});

test('who you are sets the id, the name and the color together, and keeps a person who is neither Sam nor Brady', async t => {
  const { ctx } = await app(t, { config: { person: { id: 'pat', name: 'Pat', color: '#8ccbff' } } });
  const person = async () => rowsOf(await door(ctx, 'settings.sections')).find(r => r.key === 'person');
  assert.deepEqual((await person()).options.map(o => o.value), ['sam', 'brady', 'pat']);
  assert.equal((await person()).value, 'pat');
  await door(ctx, 'settings.set', { key: 'person', value: 'brady' });
  assert.deepEqual(ctx.config.person, { id: 'brady', name: 'Brady', color: '#e3a6ff' });
  assert.match((await door(ctx, 'settings.set', { key: 'person', value: 'someone' })).error, /Who you are takes one of/);
});

test('the settings page opens hidden from settings.html through ctx.openWindow, once, from the tray menu', async t => {
  const opened = [];
  const fakeWindow = () => {
    const handlers = {};
    const win = { destroyed: false, calls: [], handlers, isDestroyed: () => win.destroyed, once: (n, f) => { handlers[n] = f; }, on: (n, f) => { handlers[n] = f; },
      show: () => win.calls.push('show'), focus: () => win.calls.push('focus'), isMinimized: () => false, restore: () => win.calls.push('restore') };
    return win;
  };
  const { ctx } = await app(t, { overrides: { openWindow: spec => { const w = fakeWindow(); opened.push({ spec, w }); return w; } } });
  const item = label => ctx.menus.tray.find(i => i.label === label);
  assert.ok(item('Settings') && item('Commands'), 'the tray menu has Settings and Commands');
  item('Settings').click();
  assert.equal(opened.length, 1);
  const { spec, w } = opened[0];
  assert.deepEqual([spec.kind, spec.file, spec.show], ['settings', path.join(ROOT, 'settings.html'), true]);
  assert.equal(spec.path, undefined, 'a file, not an app page');
  assert.equal(path.isAbsolute(spec.file) && fs.existsSync(spec.file), true);
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'settings' });
  item('Commands').click();
  assert.equal(opened.length, 1, 'the open page is used again');
  assert.ok(ctx.called('send').some(args => args[0] === w && args[1] === 'settings.view' && args[2].view === 'commands'));
  assert.deepEqual(w.calls, ['show', 'focus'], 'brought up outside the self-check');
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'commands' });
  w.destroyed = true;
  w.handlers.closed();
  item('Commands').click();
  assert.equal(opened.length, 2, 'a closed page opens again');
});

test('in the self-check the open page is never shown or focused again', async t => {
  const calls = [];
  const win = { isDestroyed: () => false, once() {}, on() {}, show: () => calls.push('show'), focus: () => calls.push('focus') };
  const { ctx } = await app(t, { overrides: { SMOKE: true, openWindow: () => win } });
  ctx.menus.tray.find(i => i.label === 'Settings').click();
  ctx.menus.tray.find(i => i.label === 'Commands').click();
  assert.deepEqual(calls, []);
});

test('the commands door gives the Commands list with the menus and the talk key, and orb pages get their keys', async t => {
  const { ctx } = await app(t);
  ctx.menus.orb.push({ label: 'Switch account', click() {} });
  const list = await door(ctx, 'settings.commands');
  const rows = list.groups.flatMap(g => g.rows);
  assert.deepEqual(rows.find(r => r.id === 'talk').keys, ['Hold Left Alt']);
  assert.ok(rows.some(r => r.label === 'Switch account' && r.keys[0] === 'Right click'));
  assert.ok(rows.some(r => r.label === 'Settings' && r.keys[0] === 'Tray icon'));
  assert.match(list.groups.find(g => g.id === 'anywhere').note, /AutoHotkey v2 is not installed/);
  const keys = await door(ctx, 'shortcuts.get', undefined, { kind: 'orb' });
  assert.deepEqual(keys.engine, { talkKey: 'LeftAlt', askKey: 'RightAlt' });
  assert.equal(keys.timings.settleMs, 250);
  assert.ok(keys.shortcuts.length > 0 && keys.shortcuts.every(s => s.owner === 'app'), 'pages get the app keys');
  assert.match((await door(ctx, 'settings.commands', undefined, { kind: 'orb' })).error, /not open to this window/);
});

// ---------- the key helper ----------

test('the key helper is written as text to generated/aidinal.ahk and is not started when it is off', async t => {
  const spawned = [];
  const { ctx, dirs } = await app(t, { deps: { findAhk: () => path.join('X:', 'AutoHotkey64.exe'), spawn: (...a) => { spawned.push(a); return { on() {}, kill() {} }; } } });
  const file = path.join(dirs.userData, 'generated', 'aidinal.ahk');
  assert.equal(fs.readFileSync(file, 'utf8'), shortcuts.toAhk(shortcuts.load(shortcuts.FILE, {})));
  assert.deepEqual(spawned, []);
  assert.deepEqual(ctx.notices, []);
});

test('turned on, the key helper starts with AutoHotkey v2 and the Covort program, and stops at quit', async t => {
  const spawned = [], killed = [];
  const ahk = path.join('X:', 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
  const { ctx, dirs } = await app(t, { config: { shortcuts: { overrides: {}, runAhk: true } },
    deps: { findAhk: () => ahk, listProcesses: async () => [], spawn: (...a) => { spawned.push(a); return { on() {}, kill: () => killed.push(1) }; } } });
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].slice(0, 2), [ahk, [path.join(dirs.userData, 'generated', 'aidinal.ahk'), process.execPath, String(process.pid)]], 'the script, then Covort\'s program and process id');
  assert.equal(spawned[0][2].windowsHide, true);
  assert.deepEqual(ctx.notices, []);
  ctx.bus.emit('quit');
  assert.equal(killed.length, 1);
});

test('a key helper that cannot start says why, and a change to the keys writes the script again and starts it again', async t => {
  const ahk = path.join('X:', 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
  const on = { shortcuts: { overrides: {}, runAhk: true } };
  const broken = await app(t, { config: on, deps: { findAhk: () => ahk, listProcesses: async () => [], spawn: () => { throw new Error('spawn EACCES.'); } } });
  assert.deepEqual(broken.ctx.notices, ['The key helper could not start (spawn EACCES).']);
  const procs = [];
  const spawn = () => { const p = { handlers: {}, killed: 0, on(name, f) { this.handlers[name] = f; }, kill() { this.killed += 1; } }; procs.push(p); return p; };
  const { ctx, dirs } = await app(t, { config: on, deps: { findAhk: () => ahk, listProcesses: async () => [], spawn } });
  const script = () => fs.readFileSync(path.join(dirs.userData, 'generated', 'aidinal.ahk'), 'utf8');
  assert.ok(script().includes('"zc", "screenshot"'));
  ctx.setConfig({ ...ctx.config, look: { ...ctx.config.look, jiggle: 0.6 } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(procs.length, 1, 'a change to anything but the keys leaves the helper running');
  ctx.setConfig({ ...ctx.config, shortcuts: { ...ctx.config.shortcuts, overrides: { screenshot: { gesture: { type: 'chord', keys: ['Q', 'W'] } } } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(script().includes('"qw", "screenshot"'), 'the script follows the new chord');
  assert.deepEqual([procs.length, procs[0].killed], [2, 1], 'the old helper stops and a new one starts');
  procs[0].handlers.exit();
  procs[1].handlers.error(new Error('spawn ENOENT'));
  assert.deepEqual(ctx.notices, ['The key helper could not start (spawn ENOENT).'], 'the old one ending says nothing');
  const rows = rowsOf(await door(ctx, 'settings.sections'));
  assert.match(rows.find(r => r.key === 'shortcuts.runAhk').note, /could not start \(spawn ENOENT\)/);
});

test('the key helper waits while Brady\'s own scripts run, says so once, and never runs in the self-check', async t => {
  const spawned = [];
  const ahk = path.join('X:', 'AutoHotkey64.exe');
  const own = [{ name: 'AutoHotkey64.exe', cmd: 'AutoHotkey64.exe D:\\code\\aidinal\\setup\\pc\\shortcuts.ahk' }];
  const spawn = (...a) => { spawned.push(a); return { on() {}, kill() {} }; };
  const busy = await app(t, { config: { shortcuts: { overrides: {}, runAhk: true } }, deps: { findAhk: () => ahk, listProcesses: async () => own, spawn } });
  assert.deepEqual(spawned, []);
  assert.equal(busy.ctx.notices.length, 1);
  assert.match(busy.ctx.notices[0], /own AutoHotkey scripts are running/);
  const rows = rowsOf(await door(busy.ctx, 'settings.sections'));
  assert.match(rows.find(r => r.key === 'shortcuts.runAhk').note, /own AutoHotkey scripts are running/);
  let listed = 0;
  const smoke = await app(t, { config: { shortcuts: { overrides: {}, runAhk: true } }, overrides: { SMOKE: true },
    deps: { findAhk: () => ahk, listProcesses: async () => { listed += 1; return []; }, spawn } });
  await door(smoke.ctx, 'settings.sections');
  await door(smoke.ctx, 'settings.commands');
  await flush();
  assert.deepEqual([spawned.length, listed, smoke.ctx.notices.length], [0, 0, 0], 'the page asking in the self-check lists nothing either');
  const missing = await app(t, { config: { shortcuts: { overrides: {}, runAhk: true } }, deps: { findAhk: () => '', spawn } });
  assert.match(missing.ctx.notices[0], /AutoHotkey v2 is not installed/);
  assert.equal(spawned.length, 0);
});

test('the page hears when the key helper decides after a late process list, and then shows why it waits', async t => {
  let answer = () => {};
  const listProcesses = () => new Promise(resolve => { answer = resolve; });
  const { procs, spawn } = fakeProcs();
  const { ctx } = await app(t, { deps: { findAhk: () => AHK, listProcesses, spawn } });
  const on = await door(ctx, 'settings.set', { key: 'shortcuts.runAhk', value: true });
  assert.equal(on.ok, true);
  assert.deepEqual([helperRow(on.sections).value, helperRow(on.sections).note], [true, ''], 'the answer comes before the list does');
  const before = changedSent(ctx);
  answer(OWN_SCRIPTS);
  await flush();
  assert.ok(changedSent(ctx) > before, 'the page is told the helper decided');
  assert.match(helperRow(await door(ctx, 'settings.sections')).note, /own AutoHotkey scripts are running/);
  assert.match(anywhereNote(await door(ctx, 'settings.commands')), /own AutoHotkey scripts are running/);
  assert.deepEqual([procs.length, ctx.notices.length], [0, 1]);
});

test('once Brady\'s own scripts stop, the key helper starts the next time the page asks, and it stops when they run again', async t => {
  let running = OWN_SCRIPTS;
  const { procs, spawn } = fakeProcs();
  const { ctx, dirs } = await app(t, { config: HELPER_ON, deps: { findAhk: () => AHK, listProcesses: async () => running, spawn } });
  assert.deepEqual([procs.length, ctx.notices.length], [0, 1]);
  await door(ctx, 'settings.sections');
  await flush();
  assert.deepEqual([procs.length, ctx.notices.length], [0, 1], 'while they run, asking again starts nothing and says nothing new');
  running = [];
  const before = changedSent(ctx);
  await door(ctx, 'settings.sections');
  await flush();
  assert.equal(procs.length, 1, 'the key helper starts');
  assert.deepEqual(procs[0].args.slice(0, 2), [AHK, [path.join(dirs.userData, 'generated', 'aidinal.ahk'), process.execPath, String(process.pid)]]);
  assert.ok(changedSent(ctx) > before, 'and the page is told');
  assert.equal(helperRow(await door(ctx, 'settings.sections')).note, 'The key helper is running.');
  await flush();
  running = OWN_SCRIPTS;
  await door(ctx, 'settings.commands');
  await flush();
  assert.equal(procs[0].killed, 1, 'both would catch the same keys, so Covort\'s helper stops');
  assert.match(helperRow(await door(ctx, 'settings.sections')).note, /own AutoHotkey scripts are running/);
  assert.match(anywhereNote(await door(ctx, 'settings.commands')), /own AutoHotkey scripts are running/);
  await flush();
  assert.equal(procs.length, 1);
});

test('when the process list cannot be read the key helper waits, and starts the next time the page asks and the list is clear', async t => {
  let broken = true;
  const { procs, spawn } = fakeProcs();
  const listProcesses = async () => { if (broken) throw new Error('PowerShell did not answer'); return []; };
  const { ctx } = await app(t, { config: HELPER_ON, deps: { findAhk: () => AHK, listProcesses, spawn } });
  assert.equal(procs.length, 0);
  assert.match(ctx.notices[0], /could not see which AutoHotkey scripts are running/);
  assert.match(ctx.notices[0], /open settings/, 'it says when it looks again');
  broken = false;
  await door(ctx, 'settings.sections');
  await flush();
  assert.equal(procs.length, 1);
  assert.equal(helperRow(await door(ctx, 'settings.sections')).note, 'The key helper is running.');
});

test('AutoHotkey installed while Covort runs: the key helper switch opens up the next time the page asks', async t => {
  let installed = '';
  const { ctx } = await app(t, { deps: { findAhk: () => installed } });
  const missing = helperRow(await door(ctx, 'settings.sections'));
  assert.equal(missing.disabled, true);
  assert.match(missing.note, /AutoHotkey v2 is not installed/);
  installed = AHK;
  const before = changedSent(ctx);
  const found = helperRow(await door(ctx, 'settings.sections'));
  assert.deepEqual([found.disabled, found.note], [false, ''], 'the answer itself is current');
  assert.ok(changedSent(ctx) > before, 'and any other open page is told');
  assert.match(anywhereNote(await door(ctx, 'settings.commands')), /off in settings/);
  assert.deepEqual(ctx.notices, []);
});

// ---------- the page ----------

const SAMPLE = [{ id: 's', title: 'Look <b>', rows: [
  { key: 'live.enabled', label: 'Live <i>', kind: 'toggle', value: true, say: 'A sentence & more.' },
  { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.4 },
  { key: 'person', label: 'Who you are', kind: 'choice', value: 'sam', options: [{ value: 'sam', label: 'Sam', color: '#8ccbff' }, { value: 'brady', label: 'Brady', color: '#e3a6ff' }] },
  { key: 'workdir', label: 'Work folder', kind: 'text', value: '', placeholder: 'The Claude folder in your home folder' },
  { key: 'engine.talkKey', label: 'Talk key', kind: 'shown', value: 'Left Alt' },
  { key: 'commands', label: 'Commands', kind: 'button', value: 'Show every key', press: 'commands' },
  { key: 'shortcuts.runAhk', label: 'Key helper', kind: 'toggle', value: false, disabled: true, note: 'It cannot run here.' },
] }];

test('web/settings.js draws every row kind from data and escapes what it shows', () => {
  const html = page.sectionsHtml(SAMPLE);
  assert.match(html, /<h2[^>]*>Look &lt;b&gt;<\/h2>/);
  assert.ok(!html.includes('<b>') && !html.includes('<i>'), 'no markup from the data');
  assert.match(html, /role="switch"[^>]*aria-checked="true"[^>]*data-key="live\.enabled"/);
  assert.match(html, /type="range"[^>]*min="0"[^>]*max="1\.2"[^>]*step="0\.05"[^>]*value="0\.4"/);
  assert.match(html, /aria-pressed="true"[^>]*data-choice="sam"/);
  assert.match(html, /--dot:#8ccbff/);
  assert.match(html, /The Claude folder in your home folder/);
  assert.match(html, /Left Alt/);
  assert.match(html, /data-press="commands"/);
  assert.match(html, /role="switch"[^>]*aria-checked="false"[^>]*disabled/);
  assert.match(html, /It cannot run here\./);
  assert.match(html, /A sentence &amp; more\./);
  assert.equal(page.sectionsHtml([]).includes('class="empty"'), true, 'nothing to show says so');
  const list = page.commandsHtml({ groups: [{ id: 'talking', title: 'Talking', note: '', rows: [{ id: 'talk', label: 'Talk <now>', keys: ['Hold Left Alt'], note: 'You change it in LocalFlow.' }, { id: 'last-shot', label: 'Paste', keys: ['Z', 'C'], after: 'twice' }] }] });
  assert.match(list, /<h2[^>]*>Talking<\/h2>/);
  assert.match(list, /Talk &lt;now&gt;/);
  assert.match(list, /<kbd class="cap">Hold Left Alt<\/kbd>/);
  assert.match(list, /<kbd class="cap">Z<\/kbd><kbd class="cap">C<\/kbd><span class="after">twice<\/span>/);
  assert.match(page.commandsHtml(null), /class="empty"/);
});

test('web/settings.js draws a refused setting in its own row: the reason by the control and tied to it, and a refused path kept in its box', () => {
  const refused = { workdir: { value: 'D:\\New <b>', error: 'Refused & why.' }, 'live.enabled': { error: 'Not saved.' }, 'look.jiggle': { error: 'No.' }, person: { error: 'No.' } };
  const html = page.sectionsHtml(SAMPLE, refused);
  const box = /<input type="text" class="field"[^>]*>/.exec(html)[0];
  assert.ok(box.includes('value="D:\\New &lt;b&gt;"'), box);
  assert.ok(box.includes('aria-invalid="true"') && box.includes('aria-describedby="x-workdir"'), box);
  assert.match(html, /<span class="refused" id="x-workdir">Refused &amp; why\.<\/span><\/li>/, 'under the box, at the end of its row');
  assert.match(html, /role="switch"[^>]*aria-describedby="x-live-enabled"/);
  assert.match(html, /<span class="refused" id="x-live-enabled">Not saved\.<\/span><\/div>/, 'beside the switch, under its words');
  assert.match(html, /type="range"[^>]*aria-describedby="x-look-jiggle"/);
  assert.match(html, /class="choice" role="group"[^>]*aria-describedby="x-person"/);
  assert.equal(page.sectionsHtml(SAMPLE, null), page.sectionsHtml(SAMPLE), 'nothing refused draws as before');
  assert.ok(!page.sectionsHtml(SAMPLE, { nope: { error: 'No.' } }).includes('refused'), 'a key no row shows draws nothing');
});

// Just enough of a page for web/settings.js: elements with ids, data attributes, classes and listeners. innerHTML is
// kept as text, so a test reads what the page drew.
function fakeElement({ classes = [], dataset = {}, attrs = {}, value = '', disabled = false } = {}) {
  const listeners = {}, attributes = { ...attrs }, found = {};
  const el = {
    textContent: '', innerHTML: '', hidden: false, disabled, value, dataset: { ...dataset }, found, focused: 0, blurred: 0, removed: 0, selection: null,
    style: { props: {}, setProperty(name, v) { this.props[name] = v; } },
    classList: { contains: c => classes.includes(c) },
    setAttribute(name, v) { attributes[name] = String(v); }, getAttribute: name => (name in attributes ? attributes[name] : null),
    removeAttribute(name) { delete attributes[name]; },
    addEventListener(name, f) { (listeners[name] = listeners[name] || []).push(f); },
    fire(name, e) { (listeners[name] || []).forEach(f => f(e)); },
    closest: () => el, querySelector: sel => found[sel] || null, contains: () => true,
    focus() { el.focused += 1; }, blur() { el.blurred += 1; }, remove() { el.removed += 1; },
    setSelectionRange(start, end) { el.selection = [start, end]; },
  };
  return el;
}

function fakePage(answers) {
  const els = { settings: fakeElement(), commands: fakeElement(), status: fakeElement(), title: fakeElement() };
  els.commands.hidden = true;
  const extra = {};
  const tabs = ['settings', 'commands'].map(view => fakeElement({ dataset: { view } }));
  const doc = { title: '', readyState: 'complete', activeElement: null, getElementById: id => els[id] || extra[id] || null, querySelectorAll: sel => (sel === '[data-view]' ? tabs : []) };
  const calls = [], events = {}, rootListeners = {};
  const shell = {
    async call(name, payload) {
      calls.push([name, payload]);
      const answer = answers[name];
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? answer(payload) : answer;
    },
    on(name, cb) { events[name] = cb; return () => {}; },
  };
  const root = { aidinal: shell, addEventListener(name, f) { rootListeners[name] = f; } };
  return { els, extra, tabs, doc, calls, events, rootListeners, root, named: name => calls.filter(c => c[0] === name) };
}

const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const COMMANDS = { groups: [{ id: 'talking', title: 'Talking', rows: [{ id: 'talk', label: 'Talk to the orb you are in', keys: ['Hold Left Alt'] }] }] };

test('the live page draws the sections, saves a switch, a choice, a slider and a button through settings.set, and says so', async () => {
  const saved = [];
  const p = fakePage({ 'settings.start': { view: 'settings' }, 'settings.sections': SAMPLE, 'settings.commands': COMMANDS,
    'settings.set': payload => { saved.push(payload); return { ok: true, row: {}, sections: SAMPLE }; } });
  page.boot(p.root, p.doc);
  await settle();
  assert.match(p.els.settings.innerHTML, /data-key="live\.enabled"/);
  assert.deepEqual([p.els.title.textContent, p.doc.title, p.tabs.map(t => t.getAttribute('aria-pressed')), p.els.commands.hidden], ['Settings', 'Covort settings', ['true', 'false'], true]);
  const fire = (name, target) => p.els.settings.fire(name, { target, key: 'Enter' });
  fire('click', fakeElement({ classes: ['switch'], dataset: { key: 'live.enabled' }, attrs: { 'aria-checked': 'true' } }));
  fire('click', fakeElement({ classes: ['opt'], dataset: { key: 'person', index: '1' } }));
  fire('click', fakeElement({ classes: ['opt'], dataset: { key: 'person', index: '0' } }));
  fire('click', fakeElement({ classes: ['switch'], dataset: { key: 'shortcuts.runAhk' }, disabled: true }));
  fire('click', fakeElement({ classes: ['btn'], dataset: { key: 'accounts.check' } }));
  const out = fakeElement();
  p.els.settings.found['[data-out="look.jiggle"]'] = out;
  const slider = fakeElement({ classes: ['slider'], dataset: { key: 'look.jiggle' }, value: '0.75' });
  fire('input', slider);
  assert.deepEqual([out.textContent, slider.style.props['--fill']], ['0.75', '63%'], 'the number and the fill move while it is dragged');
  fire('change', slider);
  await settle();
  assert.deepEqual(saved, [{ key: 'live.enabled', value: false }, { key: 'person', value: 'brady' }, { key: 'accounts.check', value: true }, { key: 'look.jiggle', value: 0.75 }],
    'a choice already picked and a disabled switch send nothing');
  assert.deepEqual([p.els.status.textContent, p.els.status.dataset.tone], ['Saved.', 'ok']);
  fire('click', fakeElement({ classes: ['btn'], dataset: { key: 'commands', press: 'commands' } }));
  await settle();
  assert.deepEqual([p.els.title.textContent, p.doc.title, p.els.settings.hidden, p.els.commands.hidden], ['Commands', 'Covort commands', true, false]);
  assert.match(p.els.commands.innerHTML, /<kbd class="cap">Hold Left Alt<\/kbd>/);
});

test('the live page keeps a refused folder in its box, puts a refused switch back, and follows the shell\'s events', async () => {
  const p = fakePage({ 'settings.start': { view: 'commands' }, 'settings.sections': SAMPLE, 'settings.commands': COMMANDS,
    'settings.set': { error: 'The work folder is not a full path, so choose a full path.' } });
  page.boot(p.root, p.doc);
  await settle();
  assert.equal(p.els.title.textContent, 'Commands', 'the page opens on the view the tray asked for');
  p.events['settings.view']({ view: 'settings' });
  await settle();
  const field = fakeElement({ classes: ['field'], dataset: { key: 'workdir' }, value: 'some folder', attrs: { 'aria-invalid': 'true' } });
  p.els.settings.fire('change', { target: field });
  await settle();
  assert.deepEqual([p.els.status.textContent, p.els.status.dataset.tone], ['The work folder is not a full path, so choose a full path.', 'error']);
  assert.match(p.els.settings.innerHTML, /<input type="text" class="field" value="some folder"[^>]*aria-invalid="true"/, 'the refused path stays in its box, marked');
  p.els.settings.fire('keydown', { target: field, key: 'Enter' });
  assert.equal(field.blurred, 1, 'Enter leaves the box, which saves it');
  p.els.settings.fire('click', { target: null });
  p.els.settings.fire('click', { target: fakeElement({ dataset: { key: 'live.enabled' } }) });
  await settle();
  assert.equal(p.named('settings.set').length, 1, 'a click on no control sends nothing');
  p.els.settings.innerHTML = 'changed by hand';
  const again = fakeElement();
  p.els.settings.found['[data-key="live.enabled"]'] = again;
  p.doc.activeElement = fakeElement({ classes: ['switch'], dataset: { key: 'live.enabled' }, attrs: { 'aria-checked': 'true' } });
  p.els.settings.fire('click', { target: p.doc.activeElement });
  await settle();
  assert.match(p.els.settings.innerHTML, /data-key="live\.enabled"/, 'a refused switch is drawn again as it is saved');
  assert.equal(again.focused, 1, 'and the keyboard stays on it');
  const before = p.named('settings.sections').length;
  p.events['settings.changed']();
  p.rootListeners.focus();
  await settle();
  assert.equal(p.named('settings.sections').length, before + 2, 'a change elsewhere and coming back both read the sections again');
  p.events['settings.view'](null);
  p.tabs[1].fire('click');
  await settle();
  assert.equal(p.els.title.textContent, 'Commands', 'the tabs switch the view');
});

test('a refused folder keeps the typed path and its reason through a focus reload and other saves, until it is saved or edited', async () => {
  const typed = 'D:\\Work\\New';
  const refusal = `The work folder ${typed} does not exist, so make it or choose another folder.`;
  let refuse = true;
  const p = fakePage({ 'settings.start': { view: 'settings' }, 'settings.sections': SAMPLE, 'settings.commands': COMMANDS,
    'settings.set': ({ key }) => (key === 'workdir' && refuse ? { error: refusal } : { ok: true, row: {}, sections: SAMPLE }) });
  page.boot(p.root, p.doc);
  await settle();
  const box = () => (/<input type="text" class="field"[^>]*>/.exec(p.els.settings.innerHTML) || [''])[0];
  const kept = when => {
    assert.ok(box().includes(`value="${typed}"`), `${when}: the box holds the typed path, not ${box()}`);
    assert.ok(box().includes('aria-invalid="true"') && box().includes('aria-describedby="x-workdir"'), `${when}: the box is marked`);
    assert.ok(p.els.settings.innerHTML.includes(`<span class="refused" id="x-workdir">${refusal}</span>`), `${when}: the reason is in its row`);
  };
  const typeIn = value => p.els.settings.fire('change', { target: fakeElement({ classes: ['field'], dataset: { key: 'workdir' }, value }) });
  typeIn(typed);
  await settle();
  kept('refused');
  p.rootListeners.focus();
  await settle();
  kept('the window got focus again');
  p.els.settings.fire('click', { target: fakeElement({ classes: ['switch'], dataset: { key: 'live.enabled' }, attrs: { 'aria-checked': 'true' } }) });
  await settle();
  kept('another setting saved');
  p.events['settings.changed']();
  await settle();
  kept('something else changed');
  const note = fakeElement();
  p.extra['x-workdir'] = note;
  const editing = fakeElement({ classes: ['field'], dataset: { key: 'workdir' }, value: 'D:\\Work\\Ne', attrs: { 'aria-invalid': 'true', 'aria-describedby': 'x-workdir' } });
  p.els.settings.fire('input', { target: editing });
  assert.deepEqual([editing.getAttribute('aria-invalid'), editing.getAttribute('aria-describedby'), note.removed], [null, null, 1], 'an edit makes the box the person\'s again');
  p.rootListeners.focus();
  await settle();
  assert.ok(!box().includes('aria-invalid') && !p.els.settings.innerHTML.includes('class="refused"'), 'nothing refused is drawn after an edit');
  typeIn(typed);
  await settle();
  kept('refused again');
  refuse = false;
  typeIn(typed);
  await settle();
  assert.ok(!p.els.settings.innerHTML.includes('class="refused"'), 'saved, the reason goes');
  assert.deepEqual([p.els.status.textContent, p.els.status.dataset.shown], ['Saved.', '']);
});

test('a refused switch goes back and says why in its own row, and the status line says it to screen readers only', async () => {
  const refusal = 'Covort could not read your settings file when it started, so it saves no settings until it starts again.';
  const p = fakePage({ 'settings.start': { view: 'settings' }, 'settings.sections': SAMPLE, 'settings.commands': COMMANDS, 'settings.set': { error: refusal } });
  page.boot(p.root, p.doc);
  await settle();
  p.els.settings.fire('click', { target: fakeElement({ classes: ['switch'], dataset: { key: 'live.enabled' }, attrs: { 'aria-checked': 'true' } }) });
  await settle();
  assert.match(p.els.settings.innerHTML, /role="switch" aria-checked="true"[^>]*aria-describedby="x-live-enabled"/, 'back as it is saved, and tied to its reason');
  assert.ok(p.els.settings.innerHTML.includes(`<span class="refused" id="x-live-enabled">${refusal}</span>`));
  assert.deepEqual([p.els.status.textContent, p.els.status.dataset.tone, p.els.status.dataset.shown], [refusal, 'error', 'row'], 'said once on screen, in the row');
  p.rootListeners.focus();
  await settle();
  assert.ok(p.els.settings.innerHTML.includes('id="x-live-enabled"'), 'a reload keeps it');
});

test('a redraw while the person types keeps what is in the box and where the caret is', async () => {
  const p = fakePage({ 'settings.start': { view: 'settings' }, 'settings.sections': SAMPLE, 'settings.commands': COMMANDS });
  page.boot(p.root, p.doc);
  await settle();
  const again = fakeElement();
  p.els.settings.found['[data-key="workdir"]'] = again;
  p.doc.activeElement = Object.assign(fakeElement({ classes: ['field'], dataset: { key: 'workdir' }, value: 'D:\\Half typ' }), { selectionStart: 4, selectionEnd: 6 });
  p.events['settings.changed']();
  await settle();
  assert.deepEqual([again.value, again.focused, again.selection], ['D:\\Half typ', 1, [4, 6]]);
});

test('the live page says so when Covort does not answer, and reads an odd answer as no answer', async () => {
  const p = fakePage({ 'settings.start': new Error('gone'), 'settings.sections': { nothing: true }, 'settings.commands': 'not a list', 'settings.set': new Error('gone') });
  page.boot(p.root, { ...p.doc, readyState: 'loading', addEventListener: (name, f) => { p.ready = [name, f]; } });
  assert.equal(p.ready[0], 'DOMContentLoaded', 'a page still loading starts when it is ready');
  p.ready[1]();
  await settle();
  assert.deepEqual([p.els.status.textContent, p.els.status.dataset.tone], ['Covort did not answer, so try again.', 'error']);
  p.events['settings.view']({ view: 'commands' });
  await settle();
  assert.equal(p.els.status.textContent, 'Covort did not answer, so try again.');
});

test('web/settings.js loads as a plain script, and outside Covort the page says where to open it', () => {
  const src = fs.readFileSync(path.join(ROOT, 'web', 'settings.js'), 'utf8');
  const els = {};
  const el = id => (els[id] = els[id] || { id, textContent: '', innerHTML: '', hidden: false, dataset: {}, listeners: {}, setAttribute() {}, addEventListener(n, f) { this.listeners[n] = f; }, querySelectorAll: () => [] });
  const doc = { getElementById: el, querySelectorAll: () => [], addEventListener() {} };
  const win = { document: doc };
  win.window = win;
  vm.runInNewContext(src, win, { filename: 'settings.js' });
  assert.equal(typeof win.AidinalSettingsPage.sectionsHtml, 'function');
  assert.match(els.status.textContent, /This page opens from Covort's tray menu\./);
});
