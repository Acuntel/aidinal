'use strict';
// Settings in five groups a person scans at once: Account, Preferences, Devices, Workspace and Context. The model tags each
// section with its group (lib/settings-model.js) and finds where a deep link lands; the parts put their sections in
// their groups; the Devices group shows this computer, the phones and teammates' computers (lib/device-rows.js,
// parts/65-devices.js); the settings.open door opens Settings at a group from the picker, the main orb or an orb; and
// the page draws a list of the groups beside the one in view (web/settings.js). Nothing here opens a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../lib/settings-model');
const configLib = require('../lib/config');

const GROUP_IDS = ['account', 'preferences', 'devices', 'workspace', 'context'];
const row = (key, extra = {}) => ({ key, label: 'A row', kind: 'shown', value: 'x', ...extra });

function memoryModel() {
  let config = configLib.validate({}).config;
  const problems = [];
  const m = model.createSettings({ read: () => config, save: next => { config = next; return next; }, onProblem: p => problems.push(p) });
  return { m, problems };
}

// ---------- the model ----------

test('there are five groups, in the order the page lists them, each with a title and a full sentence', () => {
  assert.deepEqual(model.GROUPS.map(g => g.id), GROUP_IDS);
  assert.deepEqual(model.GROUPS.map(g => g.title), ['Account', 'Preferences', 'Devices', 'Workspace', 'Context']);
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

// ---------- the page: a list of the groups beside the one in view ----------

const page = require('../web/settings');

const PAGE_SECTIONS = Object.freeze([
  { id: 'you', title: 'You', group: 'account', rows: [{ key: 'person', label: 'Who you are', kind: 'choice', value: 'sam', options: [{ value: 'sam', label: 'Sam', color: '#8ccbff' }] }] },
  { id: 'look', title: 'Look <b>', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.4 }] },
  { id: 'computer', title: 'This computer', group: 'devices', rows: [{ key: 'devices.computer.name', label: 'This computer', kind: 'shown', value: 'DESK-7', dot: '#8ccbff' }] },
  { id: 'phone', title: 'Phone', group: 'devices', say: 'Your phone.', rows: [{ key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: false }] },
  { id: 'odd', title: 'Odd', group: 'nowhere', rows: [{ key: 'odd.one', label: 'Odd one', kind: 'toggle', value: true }] },
]);

const paneOf = (html, id) => new RegExp(`<section class="pane" role="tabpanel" id="g-${id}"[^>]*>([\\s\\S]*?)</section><!--/g-${id}-->`).exec(html);

test('the page knows the same five groups as the model, in the same order', () => {
  assert.deepEqual(page.GROUPS.map(g => [g.id, g.title]), model.GROUPS.map(g => [g.id, g.title]));
  for (const g of page.GROUPS) assert.match(`${g.hint} ${g.empty}`, /^[A-Z][^!\u2014]*\.? [A-Z][^!\u2014]*\.$/, g.id);
});

test('groupsHtml draws a list of the five groups and every group\'s pane, with only the current one in view', () => {
  const html = page.groupsHtml(PAGE_SECTIONS, {}, 'devices');
  const tabs = [...html.matchAll(/<button type="button" class="side-item" role="tab" id="t-(\w+)" aria-selected="(true|false)" aria-controls="g-\1" tabindex="(0|-1)" data-section="\1">/g)];
  assert.deepEqual(tabs.map(m => [m[1], m[2], m[3]]), [['account', 'false', '-1'], ['preferences', 'false', '-1'], ['devices', 'true', '0'], ['workspace', 'false', '-1'], ['context', 'false', '-1']]);
  assert.match(html, /role="tablist" aria-orientation="vertical" aria-label="Settings sections"/);
  const devices = paneOf(html, 'devices');
  assert.ok(devices && !/hidden/.test(devices[0].slice(0, devices[0].indexOf('>'))), 'the current pane is in view');
  assert.match(devices[1], /<h2 class="pane-title"[^>]*>Devices<\/h2>/);
  assert.match(devices[1], /<h3 id="s-computer">This computer<\/h3>[\s\S]*<h3 id="s-phone">Phone<\/h3>/, 'sections keep their order, as smaller headings');
  assert.match(devices[1], /<span class="dot" aria-hidden="true" style="--dot:#8ccbff"><\/span>/, 'a person\'s dot beside the label');
  assert.match(paneOf(html, 'account')[0], /^<section class="pane"[^>]*hidden>/, 'other panes are drawn but hidden');
  assert.match(paneOf(html, 'preferences')[1], /Look &lt;b&gt;[\s\S]*data-key="odd\.one"/, 'a section in a group the page does not know goes in Preferences');
  assert.match(paneOf(html, 'workspace')[1], /<p class="empty">[^<]+<\/p>/, 'an empty group says so');
  assert.equal(page.groupsHtml(PAGE_SECTIONS, {}, 'nope'), page.groupsHtml(PAGE_SECTIONS, {}, 'account'), 'an unknown group shows Account');
  assert.ok(!html.includes('<b>'));
});

function pageEl({ classes = [], dataset = {}, attrs = {} } = {}) {
  const listeners = {}, attributes = { ...attrs }, found = {};
  const el = {
    textContent: '', innerHTML: '', hidden: false, dataset: { ...dataset }, found, focused: 0, scrolled: 0,
    classList: { contains: c => classes.includes(c) },
    setAttribute(n, v) { attributes[n] = String(v); }, getAttribute: n => (n in attributes ? attributes[n] : null), removeAttribute(n) { delete attributes[n]; },
    addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); }, fire(n, e) { (listeners[n] || []).forEach(f => f(e)); },
    closest: sel => (sel === '[data-section]' && el.dataset.section ? el : sel === '[data-key]' && el.dataset.key ? el : null),
    querySelector: sel => found[sel] || null, focus() { el.focused += 1; }, scrollIntoView() { el.scrolled += 1; },
  };
  return el;
}

function livePage(start) {
  const els = { settings: pageEl(), commands: pageEl(), status: pageEl(), title: pageEl() };
  els.commands.hidden = true;
  const extra = {};
  const tabs = ['settings', 'commands'].map(view => pageEl({ dataset: { view } }));
  const doc = { title: '', readyState: 'complete', activeElement: null, getElementById: id => els[id] || extra[id] || null, querySelectorAll: sel => (sel === '[data-view]' ? tabs : []) };
  const events = {}, scrolls = [];
  const answers = { 'settings.start': start, 'settings.sections': PAGE_SECTIONS, 'settings.commands': { groups: [] } };
  const shell = { call: async name => answers[name], on(name, cb) { events[name] = cb; return () => {}; } };
  const root = { aidinal: shell, addEventListener() {}, scrollTo: (x, y) => scrolls.push([x, y]) };
  return { els, extra, doc, events, root, scrolls, shown: () => /aria-selected="true"[^>]*data-section="(\w+)"/.exec(els.settings.innerHTML)[1] };
}
const settled = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };

test('the live page opens at the group settings.start names, and a click on the list shows another group from its top', async () => {
  const p = livePage({ view: 'settings', section: 'devices' });
  page.boot(p.root, p.doc);
  await settled();
  assert.equal(p.shown(), 'devices');
  p.els.settings.fire('click', { target: pageEl({ dataset: { section: 'workspace' } }) });
  assert.equal(p.shown(), 'workspace');
  assert.deepEqual(p.scrolls.pop(), [0, 0]);
  p.els.settings.fire('click', { target: pageEl({ dataset: { section: 'made-up' } }) });
  assert.equal(p.shown(), 'workspace', 'a group the page does not know changes nothing');
  const plain = livePage({ view: 'settings' });
  page.boot(plain.root, plain.doc);
  await settled();
  assert.equal(plain.shown(), 'account', 'with no section named it opens at Account');
});

test('a deep link while the page is open moves it to the group and brings the section into view', async () => {
  const p = livePage({ view: 'commands' });
  page.boot(p.root, p.doc);
  await settled();
  const phone = pageEl();
  p.extra['s-phone'] = phone;
  p.events['settings.view']({ view: 'settings', section: 'devices', anchor: 'phone' });
  await settled();
  assert.deepEqual([p.shown(), p.els.settings.hidden, p.els.commands.hidden, phone.scrolled], ['devices', false, true, 1]);
  p.events['settings.changed']();
  await settled();
  assert.deepEqual([p.shown(), phone.scrolled], ['devices', 1], 'a redraw keeps the group and does not scroll again');
  p.events['settings.view']({ view: 'settings' });
  await settled();
  assert.equal(p.shown(), 'devices', 'the tray, naming no section, leaves the page where it was');
});

test('the arrow keys, Home and End move along the list and the keyboard follows', async () => {
  const p = livePage({ view: 'settings', section: 'account' });
  page.boot(p.root, p.doc);
  await settled();
  const tab = section => pageEl({ dataset: { section } });
  const next = pageEl();
  p.els.settings.found['[data-section="preferences"]'] = next;
  const press = (key, section) => { const e = { key, target: tab(section), prevented: 0, preventDefault() { this.prevented += 1; } }; p.els.settings.fire('keydown', e); return e; };
  assert.equal(press('ArrowDown', 'account').prevented, 1);
  assert.deepEqual([p.shown(), next.focused], ['preferences', 1]);
  press('ArrowRight', 'preferences');
  assert.equal(p.shown(), 'devices');
  press('ArrowUp', 'account');
  assert.equal(p.shown(), 'context', 'up from the first goes round to the last');
  press('Home', 'context');
  assert.equal(p.shown(), 'account');
  press('End', 'account');
  assert.equal(p.shown(), 'context');
  assert.equal(press('a', 'context').prevented, 0, 'other keys are left alone');
});