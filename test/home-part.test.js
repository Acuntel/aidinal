'use strict';
// parts/85-home.js: the doors the Covort home and the main orb use. home.state gives the home what lib/home.js makes
// from the shell as it is now (the main orb's Needs you count, whether it works and is shown, the orbs now running, the
// person, the accounts, the phones and the workspaces). home.main brings the main orb forward or opens it, home.orb
// brings one sub orb forward, home.settings opens Settings at a section, and home.show, from the main orb's Home button,
// brings the home back. Every change the shell hears tells an open home to read its state again, once per turn.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeCtx } = require('../test-support/fake-ctx');
const part = require('../parts/85-home');
const home = require('../lib/home');

const PICKER = Object.freeze({ kind: 'picker' });
const HUB = Object.freeze({ kind: 'hub' });
const ORB = Object.freeze({ kind: 'orb' });
const turn = () => new Promise(resolve => setImmediate(resolve));

// A window as the part sees one: it remembers what it was asked to do.
function fakeWin({ minimized = false, visible = true } = {}) {
  const log = [];
  return {
    log, minimized, visible, destroyed: false,
    isDestroyed() { return this.destroyed; }, isMinimized() { return this.minimized; }, isVisible() { return this.visible; },
    restore() { this.minimized = false; log.push('restore'); }, show() { log.push('show'); }, focus() { log.push('focus'); },
  };
}

function setup(over = {}) {
  const hubWin = fakeWin();
  const sent = [], shown = [], pickers = [], needsHeard = [];
  const lines = [{ id: 'a' }, { id: 'b' }, 'not a line'];
  const ctx = fakeCtx({
    hub: { show: () => { shown.push('hub'); return hubWin; }, window: () => hubWin, state: () => ({ busy: true }),
      look: () => [{ key: 'sonnet#1', name: 'Estimates', model: 'Sonnet', color: '#2563EB', state: 'working' }] },
    needs: { list: () => lines, on: fn => needsHeard.push(fn) },
    accounts: { menu: () => [{ id: 'main' }, { id: 'pro' }], list: () => [{ id: 'main' }, { id: 'pro' }, { id: 'lee-pro' }] },
    phone: { devices: () => [{ id: 'p1' }] },
    send: (target, name, payload) => { sent.push([target, name, payload]); return 1; },
    showPicker: () => { pickers.push('home'); return {}; },
    ...over,
  });
  ctx.config = { ...ctx.config, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, workspaces: [{ id: 'restomo' }] };
  part.start(ctx);
  return { ctx, hubWin, sent, shown, pickers, needsHeard, lines };
}

test('the home doors are open only to the windows that use them', async () => {
  const { ctx } = setup();
  for (const name of ['home.state', 'home.main', 'home.orb']) {
    assert.ok(ctx.doors.has(name), name);
    assert.match((await ctx.doors.run(name, {}, ORB)).error, /not open to this window/, name);
    assert.match((await ctx.doors.run(name, {}, HUB)).error, /not open to this window/, name);
  }
  assert.match((await ctx.doors.run('home.show', {}, PICKER)).error, /not open to this window/);
  assert.match((await ctx.doors.run('home.settings', {}, ORB)).error, /not open to this window/);
});

test('home.state: the main orb with its Needs you count and state, the sub orbs, and the entries from the shell', async () => {
  const { ctx } = setup();
  const s = await ctx.doors.run('home.state', undefined, PICKER);
  assert.deepEqual(s.main, home.mainCard({ needsCount: 2, busy: true, open: true }));
  assert.deepEqual(s.subs.map(o => [o.key, o.name, o.model, o.color, o.word]), [['sonnet#1', 'Estimates', 'Sonnet', '#2563EB', 'Working']]);
  assert.deepEqual(s.entries.map(e => e.say), ['You are Sam, with 2 accounts on this computer.', 'Set the look, the keys and how orbs start.',
    'This computer and 1 phone are linked.', 'You work in Restomo.', home.entries({}).find(e => e.id === 'context').say]);
});

test('home.state still answers when the main orb, Needs you, the accounts and the phone are not running', async () => {
  const { ctx } = setup({ hub: null, needs: null, accounts: null, phone: null });
  const s = await ctx.doors.run('home.state', {}, PICKER);
  assert.deepEqual([s.main.needsCount, s.main.glow, s.main.open, s.subs.length], [0, 'idle', false, 0]);
  const broken = setup({ hub: { look: () => { throw new Error('x'); }, state: () => { throw new Error('y'); }, window: () => { throw new Error('z'); } },
    needs: { list: () => { throw new Error('w'); } }, accounts: { menu: () => 'nope' }, phone: { devices: () => null } });
  const b = await broken.ctx.doors.run('home.state', {}, PICKER);
  assert.deepEqual([b.main.needsCount, b.subs.length, b.entries[0].say], [0, 0, 'You are Sam, with 0 accounts on this computer.']);
});

test('home.state passes what the main orb\'s terminal waits for, and only while it runs', async () => {
  let hubState = { busy: false, waiting: 'keys', running: true };
  const { ctx } = setup({ hub: { window: () => null, state: () => hubState } });
  const key = (await ctx.doors.run('home.state', {}, PICKER)).main;
  assert.deepEqual([key.status, key.waiting, key.needsCount], ['Waiting for a key in its terminal.', 'keys', 2]);
  assert.deepEqual(key, home.mainCard({ needsCount: 2, busy: false, open: false, waiting: 'keys', running: true }));
  hubState = { ...hubState, running: false };
  assert.equal((await ctx.doors.run('home.state', {}, PICKER)).main.waiting, '', 'a terminal that is not running waits for no key');
  hubState = { ...hubState, running: true, waiting: 'question' };
  assert.equal((await ctx.doors.run('home.state', {}, PICKER)).main.waiting, '', 'a question is answered in Plain, not with a key');
  const today = setup();
  assert.equal((await today.ctx.doors.run('home.state', {}, PICKER)).main.status, '2 things need you.', 'a main orb that says neither still answers');
});

test('home.state counts the main orb as not open while its window is hidden or gone', async () => {
  const { ctx, hubWin } = setup();
  hubWin.visible = false;
  assert.equal((await ctx.doors.run('home.state', {}, PICKER)).main.button, 'Open the main orb');
  hubWin.visible = true;
  hubWin.destroyed = true;
  assert.equal((await ctx.doors.run('home.state', {}, PICKER)).main.open, false);
});

test('home.main brings the main orb forward, and says why when it is not running', async () => {
  const { ctx, shown } = setup();
  assert.deepEqual(await ctx.doors.run('home.main', {}, PICKER), { ok: true });
  assert.deepEqual(shown, ['hub']);
  const none = setup({ hub: null });
  assert.deepEqual(await none.ctx.doors.run('home.main', {}, PICKER), { error: part.SAY.noMain });
  const failing = setup({ hub: { show: () => { throw new Error('gone'); } } });
  assert.deepEqual(await failing.ctx.doors.run('home.main', {}, PICKER), { error: 'The main orb could not open (gone).' });
});

test('home.orb brings one sub orb forward: restored, shown and focused, never in the self-check', async () => {
  const { ctx } = setup();
  const win = fakeWin({ minimized: true });
  ctx.orbs.set('sonnet#1', { key: 'sonnet#1', win });
  assert.deepEqual(await ctx.doors.run('home.orb', { key: 'sonnet#1' }, PICKER), { ok: true });
  assert.deepEqual(win.log, ['restore', 'show', 'focus']);
  for (const bad of [{}, { key: 'gone#9' }, { key: 5 }, null, 'sonnet#1']) assert.deepEqual(await ctx.doors.run('home.orb', bad, PICKER), { error: part.SAY.noOrb }, JSON.stringify(bad));
  win.destroyed = true;
  assert.deepEqual(await ctx.doors.run('home.orb', { key: 'sonnet#1' }, PICKER), { error: part.SAY.noOrb });
  const smoke = setup({ SMOKE: true });
  const quiet = fakeWin();
  smoke.ctx.orbs.set('a#1', { key: 'a#1', win: quiet });
  assert.deepEqual(await smoke.ctx.doors.run('home.orb', { key: 'a#1' }, PICKER), { ok: true });
  assert.deepEqual(quiet.log, []);
});

test('home.settings opens Settings at the section through settings.open, or at its top while that door is missing', async () => {
  const { ctx } = setup();
  const clicked = [];
  ctx.menus.tray.push({ label: 'Settings', click: () => clicked.push('top') });
  assert.deepEqual(await ctx.doors.run('home.settings', { section: 'devices' }, PICKER), { ok: true, section: '', via: 'tray' });
  assert.deepEqual(clicked, ['top']);
  const heard = [];
  ctx.doors.handle('settings.open', ['picker', 'hub'], (payload, caller) => { heard.push([payload, caller.kind]); return { ok: true }; });
  assert.deepEqual(await ctx.doors.run('home.settings', { section: 'account' }, PICKER), { ok: true, section: 'account', via: 'settings.open' });
  assert.deepEqual(await ctx.doors.run('home.settings', {}, HUB), { ok: true, section: '', via: 'settings.open' });
  assert.deepEqual(heard, [[{ section: 'account' }, 'picker'], [{}, 'hub']]);
  assert.deepEqual(await ctx.doors.run('home.settings', { section: 'secrets' }, PICKER), { error: home.SAY.noSection });
});

test('home.show, from the main orb\'s Home button, brings the home back', async () => {
  const { ctx, pickers } = setup();
  assert.deepEqual(await ctx.doors.run('home.show', {}, HUB), { ok: true });
  assert.deepEqual(pickers, ['home']);
  const failing = setup({ showPicker: () => { throw new Error('no window'); } });
  assert.deepEqual(await failing.ctx.doors.run('home.show', {}, HUB), { error: 'The Covort home could not open (no window).' });
});

test('a change the shell hears tells the home once per turn to read its state again', async () => {
  const { ctx, sent, needsHeard } = setup();
  for (const event of ['status', 'orb-open', 'orb-closed', 'config', 'models']) ctx.bus.emit(event, {});
  needsHeard.forEach(fn => fn());
  assert.equal(needsHeard.length, 1, 'the part listens to Needs you');
  await turn();
  assert.deepEqual(sent, [['picker', 'home.changed', {}]]);
  ctx.bus.emit('status', {});
  await turn();
  assert.equal(sent.length, 2);
  ctx.bus.emit('main-orb');
  await turn();
  assert.equal(sent.length, 3, 'the main orb starting or stopping work, or waiting for a key, is a change too');
  ctx.bus.emit('quit');
  ctx.bus.emit('status', {});
  await turn();
  assert.equal(sent.length, 3, 'nothing is sent after quit');
});
