'use strict';
// Settings in four groups a person scans at once: Account, Preferences, Devices and Workspace. The model tags each
// section with its group (lib/settings-model.js) and finds where a deep link lands; the parts put their sections in
// their groups; the Devices group shows this computer, the phones and teammates' computers (lib/device-rows.js,
// parts/65-devices.js); the settings.open door opens Settings at a group from the picker, the main orb or an orb; and
// the page draws a list of the groups beside the one in view (web/settings.js). Nothing here opens a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../lib/settings-model');
const configLib = require('../lib/config');

const GROUP_IDS = ['account', 'preferences', 'devices', 'workspace'];
const row = (key, extra = {}) => ({ key, label: 'A row', kind: 'shown', value: 'x', ...extra });

function memoryModel() {
  let config = configLib.validate({}).config;
  const problems = [];
  const m = model.createSettings({ read: () => config, save: next => { config = next; return next; }, onProblem: p => problems.push(p) });
  return { m, problems };
}

// ---------- the model ----------

test('there are four groups, in the order the page lists them, each with a title and a full sentence', () => {
  assert.deepEqual(model.GROUPS.map(g => g.id), GROUP_IDS);
  assert.deepEqual(model.GROUPS.map(g => g.title), ['Account', 'Preferences', 'Devices', 'Workspace']);
  for (const g of model.GROUPS) assert.match(g.say, /^[A-Z][^!—]*\.$/, g.id);
  assert.ok(Object.isFrozen(model.GROUPS) && model.GROUPS.every(Object.isFrozen));
});

test('a section carries the group its part names, Preferences when it names none, and the main orb\'s section sits in Workspace', () => {
  const { m } = memoryModel();
  m.addSection({ id: 'you', title: 'You', group: 'account', order: 10, rows: [row('person')] });
  m.addSection({ id: 'look', title: 'Look', order: 20, rows: [row('look.jiggle')] });
  m.addSection({ id: 'main', title: 'Main orb', order: 70, rows: [row('main.space')] });
  m.addSection({ id: 'phone', title: 'Phone', group: 'devices', order: 80, rows: [row('phone.enabled')] });
  const got = m.sections();
  assert.deepEqual(got.map(s => [s.id, s.group]), [['you', 'account'], ['look', 'preferences'], ['main', 'workspace'], ['phone', 'devices']]);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), got, 'only data reaches the page');
});

test('a later call may move a section to another group, and one that names no group keeps the group it has', () => {
  const { m } = memoryModel();
  m.addSection({ id: 'live', title: 'Live on screen', group: 'preferences', order: 90, rows: [row('live.enabled')] });
  m.addSection({ id: 'live', title: 'Live on screen', rows: [row('live.corner')] });
  assert.equal(m.sections()[0].group, 'preferences');
  m.addSection({ id: 'live', title: 'Live on screen', group: 'devices', rows: [] });
  assert.equal(m.sections()[0].group, 'devices');
  assert.throws(() => m.addSection({ id: 'x', title: 'X', group: 'Settings', rows: [] }), /^Error: The settings section x names a group the page does not have\.$/);
  assert.throws(() => m.addSection({ id: 'x', title: 'X', group: 7, rows: [] }), /names a group the page does not have/);
});

test('placeOf finds where a deep link lands: a group by its id, or the group of a section and the section itself', () => {
  const { m } = memoryModel();
  m.addSection({ id: 'phone', title: 'Phone', group: 'devices', order: 80, rows: [row('phone.enabled')] });
  m.addSection({ id: 'look', title: 'Look', order: 20, rows: [row('look.jiggle')] });
  for (const id of GROUP_IDS) assert.deepEqual(m.placeOf(id), { section: id });
  assert.deepEqual(m.placeOf('phone'), { section: 'devices', anchor: 'phone' });
  assert.deepEqual(m.placeOf('look'), { section: 'preferences', anchor: 'look' });
  for (const odd of ['nope', '', null, 7, { section: 'devices' }, 'constructor', 'toString']) assert.equal(m.placeOf(odd), null, String(odd));
});

test('a row may carry a person\'s dot, a color the page draws beside its label, and nothing else', () => {
  assert.equal(model.validateRow(row('devices.peer.n0', { dot: '#e3a6ff' })), '');
  assert.match(model.validateRow(row('devices.peer.n0', { dot: 'pink' })), /dot/);
  const { m, problems } = memoryModel();
  m.addSection({ id: 'teammates', title: 'Teammates', group: 'devices', rows: [row('devices.peer.n0', { dot: '#e3a6ff' }), row('devices.peer.n1', { dot: 'url(x)' })] });
  assert.deepEqual(m.sections()[0].rows.map(r => [r.key, r.dot]), [['devices.peer.n0', '#e3a6ff']]);
  assert.equal(problems.length, 1);
});

// ---------- the parts: each section in its group, and the deep link ----------

const os = require('node:os');
const path = require('node:path');
const { fakeCtx } = require('../test-support/fake-ctx');
const settingsPart = require('../parts/70-settings');
const devicesPart = require('../parts/65-devices');
const deviceRows = require('../lib/device-rows');
const { lastSeenText } = require('../lib/phone-view');

const ROOT = path.join(__dirname, '..');
const noHelper = Object.freeze({ findAhk: () => '', listProcesses: async () => [], spawn: () => { throw new Error('The key helper must not start here.'); } });
const door = (ctx, name, payload, kind = 'settings') => ctx.doors.run(name, payload, { kind });
const MINUTE_MS = 60 * 1000;

function fakeWindow() {
  const win = { destroyed: false, calls: [], handlers: {}, isDestroyed: () => win.destroyed, on: (n, f) => { win.handlers[n] = f; },
    show: () => win.calls.push('show'), focus: () => win.calls.push('focus'), isMinimized: () => false, restore: () => win.calls.push('restore') };
  return win;
}

async function settingsApp(overrides = {}) {
  const opened = [];
  const ctx = fakeCtx({ ROOT, config: configLib.validate({ v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' } }).config,
    openWindow: spec => { const w = fakeWindow(); opened.push({ spec, w }); return w; }, ...overrides });
  await settingsPart.start(ctx, { home: os.tmpdir(), ...noHelper });
  return { ctx, opened };
}

test('the settings part puts who you are in Account, and the look, the orb switches, the work folder, the keys and live on screen in Preferences', async () => {
  const { ctx } = await settingsApp();
  const sections = await door(ctx, 'settings.sections');
  assert.deepEqual(sections.map(s => [s.id, s.group]), [['you', 'account'], ['look', 'preferences'], ['orbs', 'preferences'], ['keys', 'preferences'], ['live', 'preferences']]);
  const keysOf = id => sections.find(s => s.id === id).rows.map(r => r.key);
  assert.deepEqual(keysOf('you'), ['person']);
  assert.deepEqual(keysOf('orbs'), ['workdir', 'orb.userSettings', 'orb.hookNotices', 'orb.todoTools'], 'the work folder moved beside the orb switches');
});

test('settings.open opens Settings at a group for the picker, the main orb, an orb and the page itself, and settings.start says which', async () => {
  const { ctx, opened } = await settingsApp();
  for (const kind of ['picker', 'hub', 'orb', 'settings']) assert.equal((await door(ctx, 'settings.open', { section: 'devices' }, kind)).ok, true, kind);
  assert.match((await door(ctx, 'settings.open', { section: 'devices' }, 'viewer')).error, /not open to this window/);
  assert.equal(opened.length, 1, 'one window, used again');
  assert.deepEqual([opened[0].spec.kind, opened[0].spec.show], ['settings', true]);
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'settings', section: 'devices' });
  const views = () => ctx.called('send').filter(a => a[0] === opened[0].w && a[1] === 'settings.view').map(a => a[2]);
  assert.deepEqual(views()[0], { view: 'settings', section: 'devices' }, 'an open page moves to the group');
  assert.deepEqual(opened[0].w.calls.slice(0, 2), ['show', 'focus'], 'and comes up');
});

test('settings.open lands on a section inside its group, opens Commands, and refuses what it does not know with a sentence', async () => {
  const { ctx } = await settingsApp();
  assert.deepEqual(await door(ctx, 'settings.open', { section: 'keys' }, 'hub'), { ok: true, view: 'settings', section: 'preferences', anchor: 'keys' });
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'settings', section: 'preferences', anchor: 'keys' });
  assert.deepEqual(await door(ctx, 'settings.open', { section: 'commands' }, 'orb'), { ok: true, view: 'commands' });
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'commands' });
  assert.deepEqual(await door(ctx, 'settings.open', {}, 'hub'), { ok: true, view: 'settings', section: 'account' }, 'no section opens at Account');
  for (const bad of [{ section: 'nope' }, { section: 7 }, 'devices', null, { section: 'x'.repeat(200) }]) {
    assert.match((await door(ctx, 'settings.open', bad, 'hub')).error, /^Settings has no section called |^The settings door needs /, JSON.stringify(bad));
  }
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'settings', section: 'account' }, 'a refused link changes nothing');
});

test('the tray opens Settings where the page was, with no section named', async () => {
  const { ctx, opened } = await settingsApp();
  await door(ctx, 'settings.open', { section: 'workspace' }, 'picker');
  ctx.menus.tray.find(i => i.label === 'Settings').click();
  assert.deepEqual(await door(ctx, 'settings.start'), { view: 'settings' });
  const last = ctx.called('send').filter(a => a[0] === opened[0].w && a[1] === 'settings.view').pop();
  assert.deepEqual(last[2], { view: 'settings' });
});

test('in the self-check settings.open never shows or focuses the window', async () => {
  const { ctx, opened } = await settingsApp({ SMOKE: true });
  await door(ctx, 'settings.open', { section: 'devices' }, 'hub');
  await door(ctx, 'settings.open', { section: 'account' }, 'hub');
  assert.deepEqual(opened[0].w.calls, []);
});

// ---------- Devices ----------

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const PEERS = Object.freeze([
  { person: 'brady', name: 'Brady', color: '#e3a6ff', computer: 'bradyarm1', online: true, working: true, beat: NOW - MINUTE_MS },
  { person: 'lee', name: 'Lee', color: '#8ccbff', computer: 'leepc2', online: false, working: false, beat: NOW - 3 * 60 * MINUTE_MS },
]);

test('this computer shows its name, its id, who uses it with their dot, and the dictation program that said hello', () => {
  const rows = deviceRows.computerRows({ hostname: 'DESK-7', computer: 'sampc0a1', person: { name: 'Sam', color: '#8ccbff' }, engine: { engine: 'localflow' } });
  const by = Object.fromEntries(rows.map(r => [r.key, r]));
  assert.deepEqual([by['devices.computer.name'].value, by['devices.computer.name'].dot], ['DESK-7', '#8ccbff']);
  assert.match(by['devices.computer.name'].say, /^Sam uses this computer\./);
  assert.equal(by['devices.computer.id'].value, 'sampc0a1');
  assert.equal(by['devices.computer.dictation'].value, 'LocalFlow');
  const bare = deviceRows.computerRows({});
  assert.deepEqual(bare.map(r => r.value), ['This computer', 'Not set yet', 'Not connected']);
  for (const r of [...rows, ...bare]) assert.equal(model.validateRow(r), '', r.key);
});

test('teammates\' computers are online or offline, with when each was last seen, and the person\'s dot', () => {
  const rows = deviceRows.teammateRows(PEERS, NOW);
  assert.deepEqual(rows.map(r => [r.label, r.value, r.dot]), [["Brady's computer", 'Online, working', '#e3a6ff'], ["Lee's computer", 'Offline', '#8ccbff']]);
  assert.match(rows[0].say, /bradyarm1/);
  assert.ok(rows[1].say.includes(lastSeenText(NOW - 3 * 60 * MINUTE_MS, NOW)), rows[1].say);
  const none = deviceRows.teammateRows([], NOW);
  assert.deepEqual(none.map(r => [r.key, r.value]), [['devices.peers.none', 'None yet']]);
  const odd = deviceRows.teammateRows([null, { person: 'x' }, { name: 'Pat', computer: 'patpc', online: false, beat: 0, color: 'red' }], NOW);
  assert.deepEqual(odd.map(r => [r.label, r.value, r.dot]), [["Pat's computer", 'Offline', undefined]]);
  assert.match(odd[0].say, /Not seen yet\./);
  for (const r of [...rows, ...none, ...odd]) assert.equal(model.validateRow(r), '', r.key);
});

test('the devices part adds This computer and Teammates\' computers to Devices, reading every workspace\'s mailbox', () => {
  const asked = [];
  const mail = { peers: space => { asked.push(space); return space === 'shop' ? PEERS : space === 'home' ? [PEERS[0], { ...PEERS[0], beat: NOW - 2 * MINUTE_MS }] : 'not a list'; } };
  const config = { ...configLib.validate({ v: 1 }).config, computer: 'sampc0a1', workspaces: [{ id: 'shop' }, { id: 'home' }, { id: 'odd' }] };
  const ctx = fakeCtx({ ROOT, config, mail, engine: { engine: 'localflow' } });
  devicesPart.start(ctx, { now: () => NOW, hostname: () => 'DESK-7' });
  const sections = model.of(ctx).sections();
  assert.deepEqual(sections.map(s => [s.id, s.group]), [['computer', 'devices'], ['teammates', 'devices']]);
  const peers = sections.find(s => s.id === 'teammates').rows;
  assert.deepEqual(peers.map(r => r.label), ["Brady's computer", "Lee's computer"], 'one line for each computer, online first');
  assert.deepEqual(asked.sort(), ['home', 'odd', 'shop']);
  const quiet = fakeCtx({ ROOT });
  devicesPart.start(quiet, { now: () => NOW, hostname: () => { throw new Error('no name'); } });
  const rows = model.of(quiet).sections().flatMap(s => s.rows);
  assert.equal(rows.find(r => r.key === 'devices.computer.name').value, 'This computer');
  assert.equal(rows.find(r => r.key === 'devices.peers.none').value, 'None yet', 'with no mailbox it says none yet');
});
