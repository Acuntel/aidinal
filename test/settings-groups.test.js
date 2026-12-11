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
