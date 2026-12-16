'use strict';
// RM3 (the remote does what the computer does, 2026-12-16): the settings part's one write path, ctx.settingsApi, which
// the settings.set door and the remote's routes both call. A write, from either side, tells the Settings window
// (settings.changed {key, from}) and the bus (settings {key, from}) once; a refused write tells neither. sections() and
// commands() are the page's own answers without the key helper's look, so a remote that asks every 15 s starts no
// process. A row may be private (the live pairing code): the computer's page still draws it, and "Your Covort
// preferences" in Context leaves it out. Everything is in temp folders with made-up people; nothing starts a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const configLib = require('../lib/config');
const settingsModel = require('../lib/settings-model');
const contextText = require('../lib/context-text');
const connect = require('../lib/phone-connect');
const part = require('../parts/70-settings');
const page = require('../web/settings');
const { fakeCtx } = require('../test-support/fake-ctx');

const ROOT = path.join(__dirname, '..');
const SETTINGS = Object.freeze({ kind: 'settings' });
const LOOK_TARGETS = ['orb', 'hub', 'viewer', 'picker'];
const AHK = path.join('X:', 'AutoHotkey', 'v2', 'AutoHotkey64.exe');
const OWN_SCRIPTS = Object.freeze([Object.freeze({ name: 'AutoHotkey64.exe', cmd: 'AutoHotkey64.exe D:\\code\\aidinal\\setup\\pc\\shortcuts.ahk' })]);
// A made-up six-digit code, built at run time so the repo holds none.
const CODE = [4, 1, 8, 2, 0, 7].map(String).join('');
const SHOWN_CODE = `${CODE.slice(0, 3)} ${CODE.slice(3)}`;

const door = (ctx, name, payload) => ctx.doors.run(name, payload, SETTINGS);
const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const changedWith = ctx => ctx.called('send').filter(a => a[0] === 'settings' && a[1] === 'settings.changed' && a[2] && a[2].key).map(a => a[2]);

/** The settings part on a fake ctx whose setConfig validates and saves into a temp folder, as main.js does. */
async function app(t, { config = {}, overrides = {}, deps = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-rm3-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const userData = path.join(root, 'userData');
  fs.mkdirSync(userData);
  const first = configLib.validate({ v: 1, ...config }).config;
  configLib.save(userData, first);
  const ctx = fakeCtx({
    ROOT, dataDir: userData, config: first,
    setConfig(next) {
      const checked = configLib.validate(next);
      if (checked.problems.length) throw new Error(`${checked.problems[0].replace(/[.\s]+$/, '')}.`);
      configLib.save(userData, checked.config);
      ctx.config = checked.config;
      ctx.bus.emit('config', checked.config);
      return checked.config;
    },
    ...overrides,
  });
  const told = [];
  ctx.bus.on('settings', ev => told.push(ev));
  const counts = { listed: 0, spawned: 0 };
  await part.start(ctx, {
    home: root, findAhk: () => '', spawn: () => { counts.spawned += 1; throw new Error('No program starts here.'); },
    listProcesses: async () => { counts.listed += 1; return []; }, ...deps,
  });
  return { ctx, told, counts, file: path.join(userData, 'config.json') };
}

test('the settings.set door and ctx.settingsApi.set are one write path, and each write tells the page and the bus once', async t => {
  const { ctx, told, file } = await app(t);
  const api = ctx.settingsApi;
  assert.deepEqual(Object.keys(api).sort(), ['commands', 'sections', 'set']);
  const fromPage = await door(ctx, 'settings.set', { key: 'look.jiggle', value: 0.8 });
  assert.equal(fromPage.ok, true);
  assert.deepEqual(changedWith(ctx), [{ key: 'look.jiggle', from: '' }], 'the computer\'s own page names no device');
  assert.deepEqual(told, [{ key: 'look.jiggle', from: '' }]);
  const row = await api.set('look.jiggle', 0.6, { from: 'iPhone' });
  assert.deepEqual(row, { ...fromPage.row, value: 0.6 }, 'the same row, as it is after the change');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).look.jiggle, 0.6, 'saved through ctx.setConfig');
  assert.deepEqual(changedWith(ctx), [{ key: 'look.jiggle', from: '' }, { key: 'look.jiggle', from: 'iPhone' }]);
  assert.deepEqual(told, [{ key: 'look.jiggle', from: '' }, { key: 'look.jiggle', from: 'iPhone' }]);
  const looks = ctx.called('send').filter(a => a[1] === 'look');
  assert.deepEqual([looks.length, looks[1][0], looks[1][2].jiggle], [2, LOOK_TARGETS, 0.6], 'the orbs hear the look either way');
  const again = await door(ctx, 'settings.set', { key: 'look.jiggle', value: 0.6 });
  assert.deepEqual(again.row, row, 'the door answers the same row the api gave');
  assert.deepEqual(again.sections, api.sections());
});

test('a row that runs something tells the page and the bus too, though no config changed', async t => {
  const { ctx, told } = await app(t);
  const ran = [];
  settingsModel.of(ctx).addSection({ id: 'made', title: 'Made up', group: 'devices', rows: () => [
    { key: 'phone.remove.d1', label: 'Made-up phone', kind: 'button', value: 'Remove', run: v => { ran.push(v); } }] });
  const row = await ctx.settingsApi.set('phone.remove.d1', true, { from: 'iPad' });
  assert.deepEqual([ran, row.key], [[true], 'phone.remove.d1']);
  assert.deepEqual(changedWith(ctx), [{ key: 'phone.remove.d1', from: 'iPad' }]);
  assert.deepEqual(told, [{ key: 'phone.remove.d1', from: 'iPad' }]);
});

test('a refused write tells neither the page nor the bus, from either side, saves nothing, and says why as the door does', async t => {
  const broken = 'Covort could not read your settings file when it started, so it saves no settings until it starts again.';
  const { ctx, told, file } = await app(t);
  const before = fs.readFileSync(file, 'utf8');
  const api = ctx.settingsApi;
  await assert.rejects(api.set('nope', 1, { from: 'iPhone' }), { message: 'There is no setting called nope.' });
  await assert.rejects(api.set('look.jiggle', 9, { from: 'iPhone' }), { message: 'Jiggle takes a number from 0 to 1.2.' });
  await assert.rejects(api.set('look.jiggle', { a: 1 }), /needs the name of a setting and its new value/);
  await assert.rejects(api.set('', true), /needs the name of a setting and its new value/);
  await assert.rejects(api.set('workdir', 'x'.repeat(2001)), /needs the name of a setting and its new value/);
  assert.deepEqual(await door(ctx, 'settings.set', { key: 'look.jiggle', value: 9 }), { error: 'Jiggle takes a number from 0 to 1.2.' });
  await assert.rejects(api.set('engine.talkKey', 'F13', { from: 'iPhone' }), /Talk key is shown here, and it is changed elsewhere/);
  assert.deepEqual([changedWith(ctx), told], [[], []]);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  const refusing = await app(t, { overrides: { setConfig: () => { throw new Error(broken); } } });
  await assert.rejects(refusing.ctx.settingsApi.set('look.jiggle', 0.5, { from: 'iPhone' }), { message: broken });
  assert.deepEqual(await door(refusing.ctx, 'settings.set', { key: 'look.jiggle', value: 0.5 }), { error: broken });
  assert.deepEqual([changedWith(refusing.ctx), refusing.told], [[], []]);
});

test('a page that cannot be told never turns a saved write into a refusal', async t => {
  const send = (target, name, payload) => { if (name === 'settings.changed' && payload && payload.key) throw new Error('the window is closing'); };
  const { ctx, file } = await app(t, { overrides: { send } });
  const row = await ctx.settingsApi.set('look.jiggle', 0.7, { from: 'iPhone' });
  assert.equal(row.value, 0.7);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).look.jiggle, 0.7);
});

test('a device name that is not plain words is said as another device, so the computer never shows free text from away', async t => {
  const { ctx, told } = await app(t);
  const names = [[{ from: 'Windows computer' }, 'Windows computer'], [{ from: ' Android phone ' }, 'Android phone'], [{ from: '<img src=x>' }, 'another device'],
    [{ from: 'x'.repeat(41) }, 'another device'], [{ from: '' }, ''], [{ from: 42 }, ''], [{}, ''], [undefined, ''], ['iPhone', '']];
  for (const [opts, from] of names) await ctx.settingsApi.set('orb.todoTools', true, opts).then(() => assert.equal(told.at(-1).from, from, JSON.stringify(opts)));
  assert.equal(new Set(changedWith(ctx).map(c => c.from)).size, 4);
});

test('ctx.settingsApi.sections() and commands() are the page\'s own answers without the key helper\'s look, so a remote asking starts no process', async t => {
  let listed = 0;
  const { ctx, counts } = await app(t, { config: { shortcuts: { overrides: {}, runAhk: true } },
    deps: { findAhk: () => AHK, listProcesses: async () => { listed += 1; return OWN_SCRIPTS; } } });
  await flush();
  const before = listed;
  assert.equal(before, 1, 'the start looked once, and found Brady\'s own scripts running');
  for (let i = 0; i < 8; i += 1) { ctx.settingsApi.sections(); ctx.settingsApi.commands(); }
  await flush();
  assert.deepEqual([listed, counts.spawned], [before, 0], 'eight reads of each listed no process and started none');
  const sections = await door(ctx, 'settings.sections');
  await flush();
  assert.equal(listed, before + 1, 'the computer\'s own page still has the helper look again');
  assert.deepEqual(ctx.settingsApi.sections(), sections);
  assert.deepEqual(ctx.settingsApi.commands(), await door(ctx, 'settings.commands'));
  assert.equal(counts.spawned, 0);
});

// ---------- a private row ----------

test('a row may be private: validateRow takes true or false, and the model keeps it so the computer\'s page still draws the row', () => {
  const row = { key: 'phone.code', label: 'Code', kind: 'shown', value: SHOWN_CODE, say: 'Type this code in the Covort app on the phone.' };
  assert.equal(settingsModel.validateRow({ ...row, private: true }), '');
  assert.equal(settingsModel.validateRow({ ...row, private: false }), '');
  assert.match(settingsModel.validateRow({ ...row, private: 'yes' }), /private/);
  const m = settingsModel.createSettings();
  m.addSection({ id: 'phone', title: 'Phone', group: 'devices', rows: () => [{ ...row, private: true }, { key: 'phone.pair', label: 'Pair', kind: 'button', value: 'Make a code' }] });
  const [shown, pair] = m.sections()[0].rows;
  assert.equal(shown.private, true);
  assert.equal(pair.private, undefined, 'a row that is not private carries nothing');
  assert.ok(page.sectionsHtml(m.sections()).includes(SHOWN_CODE), 'the computer\'s page draws it');
});

test('the live pairing code row is private, and no other row of the Connect your phone card is', () => {
  const facts = { smoke: false, installed: true, tailnet: { running: true, dnsName: 'made-up.example', certsOn: true, phones: 1 }, enabled: true,
    setup: { state: 'ok', steps: '' }, url: 'https://made-up.example/phone', paired: 1, code: { code: CODE }, full: false };
  const rows = connect.connectRows(facts);
  assert.deepEqual(rows.filter(r => r.private === true).map(r => [r.key, r.value]), [['phone.code', SHOWN_CODE]]);
  assert.deepEqual(connect.connectRows({ ...facts, code: null }).filter(r => r.private), []);
});

test('Your Covort preferences leaves out every private row, and keeps the rest', () => {
  const sections = [{ id: 'phone', title: 'Phone', group: 'devices', rows: [
    { key: 'phone.pair', label: 'Pair another phone', kind: 'button', value: 'Make a code' },
    { key: 'phone.code', label: 'Code', kind: 'shown', value: SHOWN_CODE, private: true },
    { key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: true },
  ] }, { id: 'look', title: 'Look', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', value: 0.4, min: 0, max: 1.2, step: 0.05 }] }];
  const text = contextText.prefsText(sections, settingsModel.GROUPS);
  assert.ok(!text.includes(CODE.slice(0, 3)) && !text.includes('Code:'), text);
  assert.match(text, /Phone page: On/);
  assert.match(text, /Jiggle: 0\.4/);
});

test('the Context group says its files go only to your own paired devices, on the computer\'s page and in the model alike', () => {
  const said = 'What every orb is told, read from where it lives. It is never sent anywhere except to your own paired devices, when you open it there.';
  assert.equal(settingsModel.GROUPS.find(g => g.id === 'context').say, said);
  assert.equal(page.GROUPS.find(g => g.id === 'context').say, said);
});
