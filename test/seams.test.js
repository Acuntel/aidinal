'use strict';
// The seams later packages build on: parts (lib/parts.js), doors and events (lib/doors.js), the fake shell context
// (test-support/fake-ctx.js), and main.js itself, started under plain Node with Electron, node-pty, the server, the hub
// and the self-check runner replaced (test/fixtures/seams). Every folder is a temp folder; nothing is shown or started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const { loadParts, createBus, createPages, createHttp, createList } = require('../lib/parts');
const { createDoors, createSender, sizeOf } = require('../lib/doors');
const { fakeCtx } = require('../test-support/fake-ctx');
const windows = require('../lib/windows');
const paths = require('../lib/paths');
const { boot, until } = require('./fixtures/seams/boot');
const hubFake = require('./launch.hub-fake');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'seams');
const ORDER_PARTS = path.join(FIX, 'parts-order');
const BOOT_PARTS = path.join(FIX, 'parts-boot');
const SESSION = '00000000-0000-4000-8000-000000000b08';   // made-up ids start with 00000000-0000- (test/no-secrets.test.js)
const TIMEOUT = { timeout: 120000 };
const SONNET = require('../models.json').models.find(m => m.id === 'sonnet');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(name) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p08-${name}-`));
  temps.push(d);
  return d;
}
async function withApp(t, opts, fn) {
  const app = await boot(t, opts);
  try { return await fn(app); } finally { app.cleanup(); }
}
const writeSession = rec => fs.writeFileSync(path.join(rec.dir, 'session.json'), JSON.stringify({ v: 1, session: SESSION, source: 'startup', at: 1 }));
const door = (app, win, name, payload) => app.electron.ipc.invoke('door', win, name, payload);

// ---------- parts ----------

test('parts start in name order; one that throws is listed with a sentence and the rest start', async () => {
  const ctx = { order: [] };
  const logged = [];
  const got = loadParts(ORDER_PARTS, ctx, line => logged.push(line));
  assert.deepEqual(ctx.order, ['10-first', '30-object', '40-rejects', '60-last']);
  assert.deepEqual(got.started, ['10-first.js', '30-object.js', '40-rejects.js', '60-last.js']);
  assert.deepEqual(got.failed, [
    { name: '15-load-throws.js', error: 'The part 15-load-throws.js could not load (This part cannot load here).' },
    { name: '20-start-throws.js', error: 'The part 20-start-throws.js could not start (boom at start).' },
    { name: '50-not-a-part.js', error: 'The part 50-not-a-part.js does not export a start function.' },
  ]);
  await until(() => logged.length === 4, 'the late failure to be logged');
  assert.deepEqual(logged, [...got.failed.map(f => f.error), 'The part 40-rejects.js failed after it started (later).']);
});

test('parts: a missing folder starts nothing, an unreadable one is one sentence, and a log that throws stops nothing', () => {
  assert.deepEqual(loadParts(path.join(tempDir('noparts'), 'parts'), {}), { started: [], failed: [] });
  const file = path.join(tempDir('partsfile'), 'not-a-folder');
  fs.writeFileSync(file, 'x');
  const got = loadParts(file, {}, () => { throw new Error('log broke'); });
  assert.equal(got.failed.length, 1);
  assert.match(got.failed[0].error, /^Aidinal could not read its parts folder \(.+\)\.$/);
  assert.deepEqual(loadParts(ORDER_PARTS, { order: [] }, () => { throw new Error('log broke'); }).started.length, 4);
});

test('the bus: every listener runs, one that throws or rejects is reported, and on gives a way to stop', async () => {
  const errors = [];
  const bus = createBus(line => errors.push(line));
  const heard = [];
  const stop = bus.on('orb-open', rec => heard.push(['a', rec]));
  bus.on('orb-open', () => { throw new Error('bad listener'); });
  bus.on('orb-open', async () => { throw new Error('late listener'); });
  bus.on('orb-open', rec => heard.push(['b', rec]));
  assert.equal(bus.emit('orb-open', 1), 4);
  assert.deepEqual(heard, [['a', 1], ['b', 1]]);
  await until(() => errors.length === 2, 'the rejected listener to be reported');
  assert.deepEqual(errors, ["A part's listener for orb-open failed (bad listener).", "A part's listener for orb-open failed (late listener)."]);
  stop();
  bus.emit('orb-open', 2);
  assert.deepEqual(heard.slice(2), [['b', 2]]);
  assert.equal(bus.emit('nobody-listens'), 0);
  bus.off('never-added', () => {});
  assert.throws(() => bus.on('Orb Open', () => {}), /must be a short lowercase name\./);
  assert.throws(() => bus.on('orb-open', 'not a function'), /must be a function\./);
});

test('pages, routes, vendor files and lists refuse what they cannot serve, each with a sentence', () => {
  const pages = createPages();
  const file = path.join(ROOT, 'app.html');
  pages.add('settings', file);
  assert.equal(pages.file('settings'), file);
  assert.equal(pages.file('nope'), '');
  assert.deepEqual(pages.names(), ['settings']);
  assert.throws(() => pages.add('settings', file), /already a page called settings\./);
  assert.throws(() => pages.add('Bad Name', file), /must be a short lowercase name\./);
  assert.throws(() => pages.add('rel', 'app.html'), /full path to an \.html file\./);
  const http = createHttp();
  const one = () => 1, under = () => 2, deeper = () => 3;
  http.add('get', '/api/thing', one);
  http.add('GET', '/api/phone/*', under);
  http.add('GET', '/api/phone/mock/*', deeper);
  assert.equal(http.route('GET', '/api/thing'), one);
  assert.equal(http.route('GET', '/api/phone/pair'), under);
  assert.equal(http.route('GET', '/api/phone/mock/3/a.html'), deeper);
  assert.equal(http.route('POST', '/api/thing'), null);
  assert.equal(http.route('GET', '/api/other'), null);
  assert.deepEqual(http.routes().map(r => `${r.method} ${r.path}`), ['GET /api/thing', 'GET /api/phone/*', 'GET /api/phone/mock/*']);
  assert.throws(() => http.add('GET', '/api/thing', one), /already taken\./);
  assert.throws(() => http.add('PATCH', '/x', one), /must be one of GET, POST, PUT, DELETE\./);
  for (const bad of ['api/x', '/a/../b', '/a//b', '/a b']) assert.throws(() => http.add('GET', bad, one), /plain path that starts with a slash\./);
  assert.throws(() => http.add('GET', '/ok', 'x'), /needs a function to answer with\./);
  http.vendor('@xterm/addon-web-links', file);
  assert.equal(http.vendorFile('@xterm/addon-web-links'), file);
  assert.equal(http.vendorFile('left-pad'), '');
  assert.deepEqual(http.vendors(), ['@xterm/addon-web-links']);
  assert.throws(() => http.vendor('../x', file), /must be a package name\./);
  assert.throws(() => http.vendor('ok', 'relative.js'), /must be a full path\./);
  const list = createList('context source');
  const fn = () => 'x';
  list.add(fn);
  assert.deepEqual(list.all(), [fn]);
  assert.throws(() => list.add('x'), /^Error: A context source must be a function\.$/);
});

// ---------- doors and events ----------

const kindOfSender = sender => (sender ? sender.kind : null);

test('doors refuse unknown names, wrong window kinds and payloads over 64 KB, each with a sentence', async () => {
  const doors = createDoors({ kindOf: kindOfSender, callerOf: sender => ({ rec: sender.rec }) });
  doors.handle('app.ping', '*', () => 'pong');
  doors.handle('hub.state', ['hub'], () => ({ orbs: [] }));
  doors.handle('orb.echo', ['orb', 'viewer'], (payload, caller) => ({ payload, kind: caller.kind, rec: caller.rec }));
  const orb = { kind: 'orb', rec: 'r1' }, hub = { kind: 'hub' }, stray = {};
  assert.equal(await doors.run('app.ping', undefined, orb), 'pong');
  assert.deepEqual(await doors.run('hub.state', null, hub), { orbs: [] });
  assert.deepEqual(await doors.run('orb.echo', { a: 1 }, orb), { payload: { a: 1 }, kind: 'orb', rec: 'r1' });
  assert.deepEqual(await doors.run('sat.open', {}, orb), { error: 'Aidinal has no door called sat.open.' });
  assert.deepEqual(await doors.run(42, {}, orb), { error: 'Aidinal has no door called with no name.' });
  assert.deepEqual(await doors.run('hub.state', null, orb), { error: 'The hub.state door is not open to this window.' });
  assert.deepEqual(await doors.run('app.ping', null, stray), { error: 'The app.ping door is not open to this window.' }, 'a window the factory did not make has no kind');
  // 64 KB is the most a payload may be, as JSON.
  assert.equal(await doors.run('app.ping', 'x'.repeat(64 * 1024 - 2), orb), 'pong');
  assert.deepEqual(await doors.run('app.ping', 'x'.repeat(64 * 1024 - 1), orb), { error: 'The app.ping door takes at most 64 KB, and this message is larger.' });
  assert.deepEqual(await doors.run('app.ping', { big: 10n }, orb), { error: 'The app.ping door could not read this message.' });
  assert.deepEqual(doors.names(), ['app.ping', 'hub.state', 'orb.echo']);
  assert.equal(doors.has('app.ping'), true);
  assert.equal(doors.has('toString'), false);
  assert.deepEqual(await doors.run('toString', null, orb), { error: 'Aidinal has no door called toString.' });
});

test('a door whose handler throws or rejects answers {error: sentence}, and opening doors is checked', async () => {
  const doors = createDoors({ kindOf: kindOfSender });
  doors.handle('a.throws', '*', () => { throw new Error('it broke.'); });
  doors.handle('a.rejects', '*', async () => { throw new Error('later'); });
  doors.handle('a.nothing', '*', () => undefined);
  const orb = { kind: 'orb' };
  assert.deepEqual(await doors.run('a.throws', null, orb), { error: 'The a.throws door could not answer (it broke).' });
  assert.deepEqual(await doors.run('a.rejects', null, orb), { error: 'The a.rejects door could not answer (later).' });
  assert.equal(await doors.run('a.nothing', null, orb), null);
  assert.throws(() => doors.handle('a.throws', '*', () => 1), /The a\.throws door is already open\./);
  assert.throws(() => doors.handle('Bad name', '*', () => 1), /must be short words joined by dots, such as app\.ping\./);
  assert.throws(() => doors.handle('a.b', [], () => 1), /must name the window kinds it is open to/);
  assert.throws(() => doors.handle('a.c', '*', 'x'), /needs a function to answer with\./);
  assert.throws(() => createDoors({}), /tell which kind of window is calling\./);
  // A kindOf that throws counts as no kind.
  const shaky = createDoors({ kindOf: () => { throw new Error('gone'); } });
  shaky.handle('app.ping', '*', () => 'pong');
  assert.deepEqual(await shaky.run('app.ping', null, orb), { error: 'The app.ping door is not open to this window.' });
});

test('doors attach behind one ipcMain handler, once', async () => {
  const doors = createDoors({ kindOf: kindOfSender });
  doors.handle('app.ping', '*', () => 'pong');
  const handlers = {};
  doors.attach({ handle: (channel, fn) => { handlers[channel] = fn; } });
  assert.deepEqual(Object.keys(handlers), ['door']);
  assert.equal(await handlers.door({ sender: { kind: 'picker' } }, 'app.ping'), 'pong');
  assert.throws(() => doors.attach({ handle() {} }), /already attached\./);
});

test('events reach the windows a target names, and a bad name or a payload over 64 KB is refused', () => {
  const sent = [];
  const win = (id, extra = {}) => ({ id, isDestroyed: () => false, webContents: { send: (...a) => sent.push([id, ...a]), isDestroyed: () => false }, ...extra });
  const a = win('a'), b = win('b'), gone = win('gone', { isDestroyed: () => true }), broken = win('broken');
  broken.webContents.send = () => { throw new Error('Object has been destroyed'); };
  const refused = [];
  const send = createSender({ windowsOf: t => (t === 'orb' ? [a, b, gone, broken] : []), onRefuse: line => refused.push(line) });
  assert.equal(send('orb', 'look', { jiggle: 0.4 }), 2);
  assert.deepEqual(sent, [['a', 'evt', 'look', { jiggle: 0.4 }], ['b', 'evt', 'look', { jiggle: 0.4 }]]);
  assert.equal(send('hub', 'hub', {}), 0);
  assert.equal(send('orb', 'Not A Name', 1), 0);
  assert.equal(send('orb', 'look', 'x'.repeat(70000)), 0);
  assert.equal(send('orb', 'look', { n: 1n }), 0);
  assert.deepEqual(refused, ['The event name Not A Name must be short words joined by dots.', 'The look event was not sent, because it is larger than 64 KB.',
    'The look event was not sent, because it cannot be sent as a message.']);
  assert.throws(() => createSender({}), /find the windows they go to\./);
  assert.equal(sizeOf(undefined), 0);
});

// preload.js, run with a stand-in for Electron's renderer side.
function loadPreload() {
  const exposed = {}, invoked = [], listeners = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (key, api) => { exposed[key] = api; } },
    ipcRenderer: {
      invoke: (...args) => { invoked.push(args); return Promise.resolve('pong'); },
      send() {},
      on: (channel, fn) => { listeners.push({ channel, fn }); },
      removeListener: (channel, fn) => { const i = listeners.findIndex(l => l.channel === channel && l.fn === fn); if (i >= 0) listeners.splice(i, 1); },
    },
  };
  const source = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  new Function('require', source)(name => (name === 'electron' ? electron : require(name)));
  const emit = (name, payload) => listeners.filter(l => l.channel === 'evt').forEach(l => l.fn({}, name, payload));
  return { api: exposed.aidinal, invoked, listeners, emit };
}

test('preload gives pages call and on: call goes to the door channel, on hears one event name and can stop', async () => {
  const { api, invoked, listeners, emit } = loadPreload();
  assert.equal(await api.call('app.ping', { a: 1 }), 'pong');
  assert.deepEqual(invoked, [['door', 'app.ping', { a: 1 }]]);
  const heard = [];
  const stop = api.on('look', p => heard.push(p));
  emit('look', { jiggle: 0.4 });
  emit('word', 3);
  assert.deepEqual(heard, [{ jiggle: 0.4 }]);
  stop();
  emit('look', { jiggle: 0.9 });
  assert.deepEqual(heard, [{ jiggle: 0.4 }]);
  assert.equal(listeners.filter(l => l.channel === 'evt').length, 0);
  assert.throws(() => api.on('Not A Name', () => {}), /^Error: on needs an event name and a function\.$/);
  assert.throws(() => api.on('look'), /on needs an event name and a function\./);
  // Every door pages had before is still there.
  for (const name of ['pick', 'move', 'settle', 'mode', 'close', 'termStart', 'termWrite', 'onTermData', 'route', 'title', 'onHub', 'hubGo']) assert.equal(typeof api[name], 'function', name);
});

// ---------- the fake shell context ----------

test('fake-ctx answers any unknown member with a recorder, and its known members work as in the app', async () => {
  const ctx = fakeCtx({ SMOKE: true });
  assert.equal(ctx.SMOKE, true);
  // Later packages' members: called, read, awaited and spread at any depth, and recorded.
  ctx.needs.add({ id: 1, text: 'Sonnet is done.' });
  ctx.usage.accounts.read('main');
  const answer = await ctx.mail.note('hi');
  assert.equal(typeof answer, 'function');
  assert.equal(`${ctx.phone}`, '');
  assert.deepEqual([...ctx.accounts], []);
  assert.equal(JSON.stringify({ a: ctx.settings }), '{"a":null}');
  assert.equal(ctx.needs, ctx.needs, 'a recorder is the same each time it is read');
  ctx.typeWhenReady({ key: 'k' }, 'words', { enter: true });
  assert.deepEqual(ctx.calls.map(c => c.path), ['needs.add', 'usage.accounts.read', 'mail.note', 'typeWhenReady']);
  assert.deepEqual(ctx.called('typeWhenReady'), [[{ key: 'k' }, 'words', { enter: true }]]);
  // A member a part sets is kept, on ctx and on a recorder.
  ctx.hub = { window: () => null };
  assert.equal(typeof ctx.hub.window, 'function');
  ctx.engine.name = 'LocalFlow';
  assert.equal(ctx.engine.name, 'LocalFlow');
  // The known members.
  ctx.notice('Once.'); ctx.notice('Once.');
  assert.deepEqual(ctx.notices, ['Once.']);
  ctx.rulesVars.add('MODELS', 'Sonnet and Opus');
  assert.equal(ctx.rulesVars.all().MODELS, 'Sonnet and Opus');
  ctx.board.write(b => { b.notes.push({ text: 'note' }); });
  assert.deepEqual(ctx.board.read().notes, [{ text: 'note' }]);
  ctx.doors.handle('part.door', ['orb'], payload => payload * 2);
  assert.equal(await ctx.doors.run('part.door', 21, { kind: 'orb' }), 42);
  assert.match((await ctx.doors.run('part.door', 21, { kind: 'hub' })).error, /not open to this window/);
  const heard = [];
  ctx.bus.on('orb-ready', rec => heard.push(rec));
  ctx.bus.emit('orb-ready', 'r');
  assert.deepEqual(heard, ['r']);
  ctx.http.add('GET', '/api/part', () => 'ok');
  assert.equal(ctx.http.route('GET', '/api/part')(), 'ok');
  ctx.pages.add('part', path.join(ROOT, 'app.html'));
  ctx.menus.orb.push({ label: 'Part item', click() {} });
  ctx.layouts.panel = () => ({ width: 1, height: 1 });
  const shown = () => 'working', extra = () => ({}), env = () => ({}), rules = () => '';
  ctx.shownState(shown); ctx.extendState(extra); ctx.orbEnv(env); ctx.rulesFileFor(rules);
  assert.deepEqual(ctx.seams, { shownState: [shown], extendState: [extra], orbEnv: [env], rulesFileFor: [rules] });
  ctx.context.addSource(shown);
  assert.deepEqual(ctx.context.sources(), [shown]);
  assert.equal(ctx.then, undefined, 'awaiting ctx gives ctx');
  assert.equal(await ctx, ctx);
});

// ---------- main.js, started under plain Node ----------

test('main.js starts the parts after the hub, and writes the hook settings, style.md and hub.md after them', TIMEOUT, async t => {
  await withApp(t, { partsDir: BOOT_PARTS }, async app => {
    const { ctx, state } = app;
    const saw = ctx.partSaw;
    assert.ok(saw, 'the parts folder from AIDINAL_PARTS_DIR was not started');
    assert.deepEqual(saw.generatedAtStart, [], 'the generated files were written before the parts started');
    assert.equal(saw.settingsAtStart, '');
    assert.equal(saw.hubAtStart, true, 'the parts started before the hub');
    assert.equal(saw.afterBroken, true, 'a broken part stopped the parts after it');
    assert.ok(ctx.problems.includes('The part 20-broken.js could not start (the broken part).'), ctx.problems.join('\n'));
    assert.equal(state.rulesBuilds.length, 2, 'style.md and hub.md are each built once');
    for (const keys of state.rulesBuilds) assert.ok(keys.includes('PART_WORD'), 'a rules value a part added was not known when the rules were written');
    for (const name of ['claude-settings.json', 'style.md', 'hub.md']) assert.ok(fs.existsSync(path.join(app.dirs.userData, 'generated', name)), `${name} was not written`);
    assert.ok(ctx.gate.ok(), ctx.gate.refusal());
  });
});

test('main.js answers doors from pages: app.ping for every window kind, and a part\'s door only for its kinds', TIMEOUT, async t => {
  await withApp(t, { partsDir: BOOT_PARTS }, async app => {
    const { ctx } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    const picker = ctx.showPicker();
    assert.equal(await door(app, rec.win, 'app.ping'), 'pong');
    assert.equal(await door(app, picker, 'app.ping'), 'pong');
    assert.equal(await door(app, app.state.hub.win, 'app.ping'), 'pong', 'the hub window is found through ctx.hub.window()');
    assert.deepEqual(await door(app, rec.win, 'part.echo', { a: 1 }), { echo: { a: 1 }, kind: 'orb', orb: 'sonnet' });
    assert.deepEqual(await door(app, picker, 'part.echo', {}), { error: 'The part.echo door is not open to this window.' });
    assert.deepEqual(await door(app, rec.win, 'no.such'), { error: 'Aidinal has no door called no.such.' });
    assert.match((await door(app, rec.win, 'app.ping', 'x'.repeat(70000))).error, /takes at most 64 KB/);
    const loose = new app.electron.BrowserWindow({ show: false });
    assert.deepEqual(await door(app, loose, 'app.ping'), { error: 'The app.ping door is not open to this window.' });
    assert.equal(ctx.kindOf(rec.win), 'orb');
    assert.equal(ctx.kindOf(rec.win.webContents), 'orb');
    assert.equal(ctx.kindOf(picker), 'picker');
    assert.equal(ctx.kindOf(app.state.hub.win), 'hub');
    assert.equal(ctx.kindOf(loose), null);
    assert.equal(ctx.kindOf(null), null);
  });
});

test('ctx has notice, board, context, shownState, http and rulesVars with today\'s behaviour as defaults', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx } = app;
    for (const name of ['notice', 'board', 'context', 'shownState', 'http', 'rulesVars', 'bus', 'doors', 'pages', 'send', 'menus', 'layouts', 'openWindow',
      'typeWhenReady', 'openOrb', 'startTerm', 'stopTerm', 'restartTerm', 'place', 'showPicker', 'openMock', 'kindOf', 'hub', 'problems', 'extendState', 'orbEnv', 'rulesFileFor']) {
      assert.ok(ctx[name], `ctx.${name} is missing`);
    }
    ctx.notice('One line.'); ctx.notice('One line.'); ctx.notice('');
    assert.equal(ctx.notices.filter(n => n === 'One line.').length, 1);
    ctx.board.write(b => { b.notes.push({ text: 'hello' }); });
    assert.deepEqual(JSON.parse(fs.readFileSync(ctx.board.file, 'utf8')).notes.slice(-1), [{ text: 'hello' }]);
    assert.deepEqual(ctx.board.read().notes.slice(-1), [{ text: 'hello' }]);
    assert.deepEqual(ctx.context.sources(), []);
    const source = () => 'a line';
    ctx.context.addSource(source);
    assert.deepEqual(ctx.context.sources(), [source]);
    const handler = () => 'ok';
    ctx.http.add('GET', '/api/part/thing', handler);
    assert.equal(ctx.http.route('GET', '/api/part/thing'), handler);
    ctx.rulesVars.add('X_WORD', 'x');
    assert.equal(ctx.rulesVars.all().X_WORD, 'x');
    assert.deepEqual(ctx.menus, { tray: [], orb: [] });
    assert.deepEqual(Object.keys(ctx.layouts), []);
    // The state an orb shows comes from its hooks' state file, as today, until a part gives its own.
    const rec = ctx.openOrb('sonnet', { quiet: true });
    const status = [];
    ctx.bus.on('status', (r, word) => status.push(word));
    fs.writeFileSync(rec.stateFile, 'working 1700000000000');
    app.tick(300);
    await app.until(() => rec.win.sentOn('orb-state').length === 1, 'the state from the file');
    assert.deepEqual(rec.win.sentOn('orb-state'), [['working']]);
    assert.equal(rec.stateSeen, 'working 1700000000000');
    ctx.shownState((r, fromFile) => (typeof fromFile === 'function' && r === rec ? 'waiting' : ''));
    app.tick(300);
    await app.until(() => rec.win.sentOn('orb-state').length === 2, 'the state from the part');
    assert.deepEqual(rec.win.sentOn('orb-state')[1], ['waiting']);
    assert.deepEqual(status, ['working', 'waiting']);
    assert.throws(() => ctx.shownState('nope'), /must be a function\./);
    // A part that takes over the board's writes gets main.js's own writes too.
    const writes = [];
    const write = ctx.board.write;
    ctx.board.write = change => { writes.push('write'); write(change); };
    rec.win.close();
    assert.deepEqual(writes, ['write']);
  });
});

test('typeWhenReady types only after the orb\'s session.json appears, and sends Enter 600 ms later', TIMEOUT, async t => {
  await withApp(t, { partsDir: BOOT_PARTS }, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 100, 30);
    const term = pty.spawned[0];
    assert.ok(term, 'Claude Code was not started');
    assert.equal(ctx.typeWhenReady(rec, 'Check the login page.', { enter: true }), 'queued');
    app.tick(15000);
    assert.deepEqual(term.written, [], 'words were typed on a timer');
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(term.written, ['Check the login page.']);
    assert.equal(rec.session, SESSION);
    assert.ok(ctx.partSaw.events.includes(`orb-ready ${rec.key}`));
    app.tick(599);
    assert.deepEqual(term.written, ['Check the login page.']);
    app.tick(1);
    assert.deepEqual(term.written, ['Check the login page.', '\r']);
    // Once ready, words go in at once, and Enter only when asked.
    assert.equal(ctx.typeWhenReady(rec, 'more words'), 'typed');
    app.tick(2000);
    assert.deepEqual(term.written.slice(2), ['more words']);
    // Two jobs in a row: the second waits for the first one's Enter.
    ctx.typeWhenReady(rec, 'one', { enter: true });
    ctx.typeWhenReady(rec, 'two', { enter: true });
    assert.deepEqual(term.written.slice(3), ['one']);
    app.tick(600);
    assert.deepEqual(term.written.slice(3), ['one', '\r', 'two']);
    app.tick(600);
    assert.deepEqual(term.written.slice(3), ['one', '\r', 'two', '\r']);
    assert.equal(ctx.partSaw.events.filter(e => e.startsWith('orb-ready')).length, 1, 'orb-ready is emitted once per session start');
    assert.equal(ctx.typeWhenReady({ key: 'gone' }, 'x'), 'closed');
  });
});

test('typeWhenReady leaves the orb in Terminal with the words queued when no session starts in 20 s', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const rec = ctx.openOrb('opus', { quiet: true });
    ctx.startTerm(rec, 80, 24);
    const term = pty.spawned[0];
    ctx.typeWhenReady(rec, 'Ship the fix.', { enter: true });
    app.tick(19800);
    assert.equal(rec.view, undefined);
    assert.equal(rec.win.sentOn('orb-open').length, 0);
    app.tick(300);
    assert.equal(rec.view, 'terminal');
    assert.equal(rec.win.sentOn('orb-open').length, 1, 'the orb was not opened to its terminal');
    assert.deepEqual(rec.queued, [{ words: 'Ship the fix.', enter: true }]);
    app.tick(60000);
    assert.equal(rec.win.sentOn('orb-open').length, 1, 'the orb was opened more than once');
    assert.deepEqual(term.written, []);
    assert.deepEqual(app.electron.log, [], 'something was shown or focused in the self-check');
    // The person answers what Claude Code asked; its session starts and the words go in.
    writeSession(rec);
    app.tick(300);
    assert.deepEqual(term.written, ['Ship the fix.']);
    app.tick(600);
    assert.deepEqual(term.written, ['Ship the fix.', '\r']);
  });
});

test('words routed or brought back wait for the session too, and a restart waits for the new one', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty, electron } = app;
    // Words spoken into another orb, for a model with no orb yet: typed without Enter once it is ready.
    const from = ctx.openOrb('haiku', { quiet: true });
    assert.equal(await electron.ipc.invoke('route', from.win, 'sonnet', 'check the login page'), 'Sonnet');
    const sonnet = [...ctx.orbs.values()].find(r => r.id === 'sonnet');
    assert.match(sonnet.win.url, /\/orb\?id=sonnet&open$/);
    electron.ipc.send('term-start', sonnet.win, 90, 28);
    const term = pty.spawned[0];
    assert.deepEqual(term.size, { cols: 90, rows: 28 });
    app.tick(5000);
    assert.deepEqual(term.written, []);
    writeSession(sonnet);
    app.tick(300);
    assert.deepEqual(term.written, ['check the login page ']);
    // To an orb that is ready, routed words go in at once and the orb opens.
    await electron.ipc.invoke('route', from.win, 'sonnet', 'and the sign up page');
    assert.deepEqual(term.written.slice(1), ['and the sign up page ']);
    assert.equal(sonnet.win.sentOn('orb-open').length, 1);
    app.tick(1000);
    assert.deepEqual(term.written.slice(2), [], 'routed words are not sent for the person');
    assert.equal(await electron.ipc.invoke('route', from.win, 'no-such-model', 'x'), '');
    // A restart: the same conversation again, and words wait for the new session.
    assert.equal(ctx.restartTerm(sonnet), true);
    const again = pty.spawned[1];
    assert.equal(term.killed, true);
    assert.ok(again.args.includes('--resume') && again.args.includes(SESSION), 'the restart did not resume the conversation');
    assert.equal(fs.existsSync(path.join(sonnet.dir, 'session.json')), false, 'the old session.json counted for the new start');
    assert.deepEqual(again.size, { cols: 90, rows: 28 });
    assert.equal(ctx.typeWhenReady(sonnet, 'after the restart'), 'queued');
    writeSession(sonnet);
    app.tick(300);
    assert.deepEqual(again.written, ['after the restart']);
    assert.equal(sonnet.win.sentOn('term-exit').length, 0, 'a restart told the page that Claude Code ended');
    // Stopping tells the page, and words wait for the next start.
    assert.equal(ctx.stopTerm(sonnet), true);
    assert.equal(ctx.stopTerm(sonnet), false);
    assert.equal(sonnet.win.sentOn('term-exit').length, 1);
    assert.equal(ctx.typeWhenReady(sonnet, 'later'), 'queued');
    // An orb that was working when Aidinal stopped picks the conversation back up, typed once it is ready.
    const back = ctx.openOrb('opus', { quiet: true, wasWorking: true, session: SESSION });
    const resumed = pty.spawned[2];
    assert.ok(resumed && resumed.args.includes(SESSION), 'the working orb was not started at once');
    writeSession(back);
    app.tick(300);
    assert.deepEqual(resumed.written, ['Continue where you left off.']);
    app.tick(600);
    assert.deepEqual(resumed.written, ['Continue where you left off.', '\r']);
  });
});

test('every window comes from the factory without a menu, and an orb is never named after a program path', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, electron, pty } = app;
    const picker = ctx.showPicker();
    assert.equal(ctx.showPicker(), picker, 'a second picker was made');
    const rec = ctx.openOrb('sonnet');
    const settings = ctx.openWindow({ kind: 'settings', file: path.join(ROOT, 'app.html'), show: true });
    const made = electron.BrowserWindow.getAllWindows().filter(w => w !== app.state.hub.win);
    assert.equal(made.length, 3);
    for (const w of made) {
      assert.equal(w.menuRemoved, 1, `the ${ctx.kindOf(w)} window kept its menu`);
      assert.equal(w.opts.show, false);
      assert.equal(w.opts.webPreferences.disableDialogs, true);
      assert.equal(w.opts.webPreferences.preload, path.join(ROOT, 'preload.js'));
    }
    assert.equal(settings.file, path.join(ROOT, 'app.html'));
    settings.emit('ready-to-show');
    rec.win.emit('ready-to-show');
    assert.deepEqual(electron.log, [], 'a window was shown in the self-check');
    // A part cannot weaken a page's sandbox, and a window opens one page.
    const viewer = ctx.openWindow({ kind: 'viewer', path: '/p/viewer', opts: { width: 400, webPreferences: { nodeIntegration: true, sandbox: false, contextIsolation: false } } });
    assert.deepEqual([viewer.opts.webPreferences.nodeIntegration, viewer.opts.webPreferences.sandbox, viewer.opts.webPreferences.contextIsolation], [false, true, true]);
    assert.match(viewer.url, /^http:\/\/127\.0\.0\.1:\d+\/p\/viewer$/);
    assert.throws(() => ctx.openWindow({ kind: 'viewer' }), /either a file or an app page\./);
    assert.throws(() => ctx.openWindow({ kind: 'viewer', file: 'app.html' }), /full path\./);
    assert.throws(() => ctx.openWindow({ kind: 'viewer', path: 'p/x' }), /must start with a slash\./);
    assert.throws(() => ctx.openWindow({ kind: 'Viewer', path: '/p/x' }), /is not a window kind Aidinal makes\./);
    // The name the page gives keeps its words and loses any program path.
    electron.ipc.send('title', rec.win, 'C:\\Program Files\\nodejs\\node.exe \u00b7 Sonnet \u00b7 working');
    assert.equal(rec.name, 'Sonnet \u00b7 working');
    assert.equal(rec.win.getTitle(), 'Sonnet \u00b7 working');
    electron.ipc.send('title', rec.win, 'node.exe');
    assert.equal(rec.win.getTitle(), 'Aidinal');
    // A console's own title never reaches the page; Claude Code's does.
    ctx.startTerm(rec, 80, 24);
    pty.spawned[0].data('\u001b]0;C:\\Program Files\\nodejs\\node.exe\u0007Claude Code\r\n');
    pty.spawned[0].data('\u001b]0;\u2733 Claude Code\u0007');
    pty.spawned[0].data('\u001b]0;node.exe\u0007');
    // A console's title split between two pieces of output is held back until it ends, then dropped.
    pty.spawned[0].data('\u001b]0;C:\\Program Files\\no');
    pty.spawned[0].data('dejs\\node.exe\u0007> ');
    assert.deepEqual(rec.win.sentOn('term-data'), [['Claude Code\r\n'], ['\u001b]0;\u2733 Claude Code\u0007'], ['> ']]);
  });
});

test('events go to pages by window kind, window or orb, and a refused one is named once', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx } = app;
    const a = ctx.openOrb('sonnet', { quiet: true }), b = ctx.openOrb('haiku', { quiet: true });
    assert.equal(ctx.send('orb', 'look', { jiggle: 0.4 }), 2);
    assert.deepEqual(a.win.sentOn('evt'), [['look', { jiggle: 0.4 }]]);
    assert.equal(ctx.send(b, 'word', 'hi'), 1);
    assert.equal(ctx.send([a, b.win], 'listening', true), 2);
    assert.equal(ctx.send('hub', 'hub', {}), 1, 'the hub window is found through ctx.hub.window()');
    assert.equal(ctx.send('viewer', 'hub', {}), 0);
    assert.equal(ctx.send({}, 'hub', {}), 0);
    assert.equal(ctx.send('orb', 'look', 'x'.repeat(70000)), 0);
    assert.ok(ctx.problems.includes('The look event was not sent, because it is larger than 64 KB.'));
  });
});

test('the menus keep their items and add the ones parts give, and a layout a part adds places its mode', TIMEOUT, async t => {
  await withApp(t, { partsDir: BOOT_PARTS }, async app => {
    const { ctx, electron } = app;
    const rec = ctx.openOrb('sonnet', { quiet: true });
    electron.ipc.send('menu', rec.win);
    const menu = electron.templates.pop();
    assert.ok(menu.some(i => i.label === 'Quit Aidinal') && menu.some(i => i.label === 'Make this orb bigger'));
    const item = menu.find(i => i.label === 'Say hello from the part');
    assert.ok(item, 'the part\'s menu item is missing');
    item.click();
    assert.deepEqual(ctx.partSaw.clicked, ['sonnet']);
    ctx.menus.orb.push({ label: 'Broken item' }, { label: 'Throws', click: () => { throw new Error('nope'); } }, { label: 'Off', click() {}, enabled: () => false, checked: () => true });
    electron.ipc.send('menu', rec.win);
    const next = electron.templates.pop();
    assert.ok(!next.some(i => i.label === 'Broken item'));
    assert.ok(ctx.problems.includes('A part added a menu item without a label and a click function, so it is left out.'));
    next.find(i => i.label === 'Throws').click();
    assert.ok(ctx.problems.includes('The menu item Throws could not run (nope).'));
    const off = next.find(i => i.label === 'Off');
    assert.deepEqual([off.enabled, off.type, off.checked], [false, 'checkbox', true]);
    // The part's layout for its own mode.
    assert.equal(await electron.ipc.invoke('mode', rec.win, 'panel'), 116);
    assert.equal(rec.mode, 'panel');
    assert.deepEqual(rec.win.getBounds(), { x: 1600, y: 0, width: 320, height: 240 });
    assert.equal(await electron.ipc.invoke('mode', rec.win, 'open'), rec.size - 22);
    assert.deepEqual(rec.win.getBounds(), { x: Math.round(rec.cx - (rec.size + 48) / 2), y: Math.round(rec.cy - (rec.size + 78) / 2), width: rec.size + 48, height: rec.size + 78 });
    assert.equal(await electron.ipc.invoke('mode', rec.win, 'no-such-mode'), 116);
    assert.equal(rec.mode, 'small');
    ctx.layouts.broken = () => { throw new Error('bad layout'); };
    await electron.ipc.invoke('mode', rec.win, 'broken');
    assert.deepEqual(rec.win.getBounds(), { x: Math.round(rec.cx - 115), y: Math.round(rec.cy - 102), width: 230, height: 204 });
    assert.ok(ctx.problems.includes('The layout for broken could not place the orb (bad layout).'));
    rec.win.close();
    assert.ok(ctx.partSaw.events.includes(`orb-open ${rec.key}`) && ctx.partSaw.events.includes(`orb-closed ${rec.key}`));
  });
});

test('in the self-check main.js hands its ctx to smoke/index.js, makes no tray, and quits when the run ends', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { state, electron, ctx } = app;
    const run = state.runCtx;
    assert.equal(Object.getPrototypeOf(run), ctx, 'the steps do not see the live ctx');
    assert.equal(run.electron, electron);
    assert.equal(run.kindOf, ctx.kindOf);
    assert.equal(run.orbs, ctx.orbs);
    assert.equal(electron.trays.length, 0);
    assert.equal(state.hub.shown, 0, 'the Updates orb was shown at the start of the self-check');
    assert.equal(electron.BrowserWindow.getAllWindows().filter(w => ctx.kindOf(w) === 'picker').length, 0);
    const quits = [];
    ctx.bus.on('quit', () => quits.push('quit'));
    state.finishRun({ ok: true });
    await app.until(() => state.signals.length, 'main.js to quit');
    assert.deepEqual(state.signals, ['SIGINT']);
    assert.deepEqual(quits, ['quit']);
    app.tick(2500);
    assert.ok(electron.log.includes('app.exit 0'), electron.log.join(', '));
    assert.equal(fs.existsSync(app.dirs.stopped), false, 'the self-check left the flag that keeps the watchdog from starting Aidinal');
  });
});

test('an old orbs.json loads, and saved.open keeps each orb\'s id', TIMEOUT, async t => {
  const old = { sonnet: { cx: 700, cy: 500, size: 640, pin: true }, haiku: 'not a place',
    open: [{ id: 'sonnet', session: '', cx: 700, cy: 500, working: false }, { id: 'no-such-model', cx: 1, cy: 1 }, null, 'x'] };
  let first = null;
  await withApp(t, { smoke: false, orbsJson: old }, async app => {
    const { ctx, electron } = app;
    assert.equal(electron.trays.length, 1);
    app.tick(500);
    const recs = [...ctx.orbs.values()];
    assert.equal(recs.length, 1, 'only the known model comes back');
    const rec = recs[0];
    assert.deepEqual([rec.id, rec.size, rec.pin, rec.cx, rec.cy], ['sonnet', 640, true, 700, 500]);
    assert.ok(paths.isOrbId(rec.orbId), 'an orb from an old orbs.json got no id');
    assert.match(rec.win.url, /\/orb\?id=sonnet$/, 'a brought back orb opened by itself');
    assert.equal(rec.win.menuRemoved, 1);
    app.tick(900);
    assert.equal(app.state.hub.shown, 1);
    rec.win.emit('ready-to-show');
    assert.deepEqual(electron.log, ['showInactive'], 'a brought back orb returns quietly');
    app.tick(15000);
    first = JSON.parse(fs.readFileSync(path.join(app.dirs.userData, 'orbs.json'), 'utf8'));
    assert.deepEqual(first.open, [{ id: 'sonnet', orbId: rec.orbId, session: '', cx: 700, cy: 500, working: false }]);
    assert.deepEqual(first.sonnet, old.sonnet);
    // The tray lists the orb and keeps the items parts add.
    ctx.menus.tray.push({ label: 'From a part', click: () => ctx.notice('Clicked.') });
    electron.trays[0].emit('right-click');
    const menu = electron.templates.pop();
    assert.deepEqual(menu.map(i => i.label || '-'), [SONNET.full, '-', 'From a part', '-', 'Show the Updates orb', 'Open a model', '-', 'Quit Aidinal']);
    menu[2].click();
    assert.ok(ctx.notices.includes('Clicked.'));
  });
  await withApp(t, { smoke: false, orbsJson: first }, async app => {
    app.tick(500);
    const back = [...app.ctx.orbs.values()];
    assert.deepEqual(back.map(r => r.orbId), first.open.map(o => o.orbId), 'the orb came back with a new id');
  });
});

test('an orbs.json that is not JSON starts empty, with the picker, and a start clears the quit flag it is given', TIMEOUT, async t => {
  await withApp(t, { smoke: false, orbsText: '{ not json', stopped: true }, async app => {
    assert.equal(fs.existsSync(app.dirs.stopped), false, 'the start did not clear the quit flag named in AIDINAL_STOPPED_FILE');
    app.tick(500);
    assert.equal(app.ctx.orbs.size, 0);
    const pickers = app.electron.BrowserWindow.getAllWindows().filter(w => app.ctx.kindOf(w) === 'picker');
    assert.equal(pickers.length, 1);
    assert.equal(pickers[0].menuRemoved, 1);
  });
});

// ---------- hub.js ----------

function hubRec(id, term) {
  const win = { isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, getBounds: () => ({ x: 0, y: 0, width: 230, height: 204 }), close() {} };
  return { key: `${id}#1`, id, boardName: id === 'sonnet' ? 'Sonnet' : id, name: '', win, term, stateSeen: '' };
}

test('the main orb types into orbs through typeWhenReady, never on a timer, and its window comes from the factory', TIMEOUT, async t => {
  const dir = tempDir('hub');
  const calls = [];
  const startHub = hubFake.loadHub({ cmd: path.join(dir, 'nothing-is-started.cmd'), calls });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const written = [];
  const term = { pid: 1, write: d => written.push(d) };
  const S = { ...hubFake.fakeCtx({ dir, tools: {}, config: require('../lib/config').validate({}).config, notices: [] }),
    doors: createDoors({ kindOf: sender => sender.kind }), orbs: new Map() };
  const running = hubRec('sonnet', term);
  S.orbs.set(running.key, running);
  const typed = [], started = [];
  S.typeWhenReady = (r, words, opts) => { typed.push([r.id, words, opts]); return 'queued'; };
  S.startTerm = (r, cols, rows) => { started.push([r.id, cols, rows]); };
  S.openOrb = (id, opt) => { const r = hubRec(id, null); r.opt = opt; return r; };
  const hub = hubFake.startWithHome(startHub, S, dir);
  assert.deepEqual(hub.act('tell', { a: 'sonnet', b: 'Fix the login page.' }), { say: 'Sent to Sonnet.' });
  assert.deepEqual(hub.act('open', { a: 'opus', b: 'Write the tests.' }), { say: 'Started opus and gave it the job.' });
  assert.deepEqual(typed, [['sonnet', 'Fix the login page.', { enter: true }], ['opus', 'Write the tests.', { enter: true }]]);
  assert.deepEqual(started, [['opus', 53, 18]], 'an orb with Claude Code running was started again, or the new one was not started');
  t.mock.timers.tick(60000);
  assert.deepEqual(written, [], 'the main orb typed on a timer');
  assert.deepEqual(started, [['opus', 53, 18]]);
  // An orb with no Claude Code running is started, then typed into once ready.
  running.term = null;
  hub.act('tell', { a: 'sonnet', b: 'Again.' });
  assert.deepEqual(started.slice(1), [['sonnet', 53, 18]]);
  // The window: from the factory, kind hub; the hub's door answers only the hub.
  const win = hub.show();
  assert.equal(windows.kindOf(win), 'hub');
  assert.deepEqual(await S.doors.run('hub.state', null, { kind: 'orb' }), { error: 'The hub.state door is not open to this window.' });
  const state = await S.doors.run('hub.state', null, { kind: 'hub' });
  assert.deepEqual(state.orbs.map(o => o.key), ['sonnet#1']);
  assert.equal(state.busy, false);
});

test('the guessed waits before typing are gone from main.js and hub.js', () => {
  const bodyOf = (src, name) => {
    const at = src.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `${name} is missing`);
    return src.slice(at, src.indexOf('\n}\n', at) > 0 ? src.indexOf('\n}\n', at) : undefined);
  };
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  for (const name of ['openOrb', 'startTerm', 'typeWhenReady', 'checkReady']) assert.doesNotMatch(bodyOf(main, name), /setTimeout/, `${name} waits on a timer`);
  assert.doesNotMatch(main, /9000|7000/);
  const hub = fs.readFileSync(path.join(ROOT, 'hub.js'), 'utf8');
  const act = hub.slice(hub.indexOf('function act('), hub.indexOf('// ---------- the window'));
  assert.doesNotMatch(act, /setTimeout/);
  assert.doesNotMatch(hub, /9000|2500\)/);
});

// ---------- the fake Claude Code names its terminal as Claude Code does ----------

test('the fake Claude Code sets a terminal title as Claude Code does, with no program path in it', TIMEOUT, async () => {
  const fake = require('../tools/fake-claude');
  const root = tempDir('fake');
  const dirs = { config: path.join(root, 'config'), tmp: path.join(root, 'tmp'), work: path.join(root, 'work') };
  Object.values(dirs).forEach(d => fs.mkdirSync(d, { recursive: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)));
  let text = '';
  const stdout = { write: s => { text += String(s); return true; }, isTTY: false };
  const stdin = new PassThrough();
  const done = fake.main([], { env: { ...env, CLAUDE_CONFIG_DIR: dirs.config, CLAUDE_CODE_TMPDIR: dirs.tmp, FAKE_CLAUDE_STEP_MS: '5' }, cwd: dirs.work, stdin, stdout, stderr: { write: () => true } });
  await until(() => /> $/.test(text), 'the fake to reach its prompt');
  stdin.end();
  assert.equal(await done, 0);
  const titles = [...text.matchAll(/\u001b\][02];([^\u0007]*)\u0007/g)].map(m => m[1]);
  assert.ok(titles.length >= 1, 'the fake set no terminal title');
  assert.match(titles[0], /^\S+ Claude Code$/);
  assert.ok(titles.every(title => !windows.isProgramTitle(title)));
  assert.ok(text.indexOf(titles[0]) < text.indexOf('> '), 'the title comes before the prompt');
});
