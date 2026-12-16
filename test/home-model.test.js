'use strict';
// lib/home.js: what the Covort home shows. The main orb comes first, in its own card, with its Needs you count and one
// button; the orbs now running are sub orbs, each with its model colour, name and state; five entries open Settings at
// Account, Preferences, Devices, Workspace and Context, through the settings.open door when it is there and answers, else
// Settings at its top through the tray's Settings item.
const test = require('node:test');
const assert = require('node:assert/strict');
const home = require('../lib/home');
const { createDoors } = require('../lib/doors');

test('the sections the home opens Settings at are account, preferences, devices, workspace and context', () => {
  assert.deepEqual([...home.SECTIONS], ['account', 'preferences', 'devices', 'workspace', 'context']);
  assert.equal(home.MAIN_NAME, 'Main orb');
  assert.ok(Object.isFrozen(home.SECTIONS));
});

test('the main orb card: its name, what it does, its Needs you count, its glow and one button', () => {
  const needs = home.mainCard({ needsCount: 3, busy: true, open: true });
  assert.deepEqual(needs, {
    name: 'Main orb', say: 'It holds Needs you, a Plain view and its own terminal, and runs your other orbs in plain English.', needsCount: 3,
    glow: 'working', status: '3 things need you.', button: 'Bring the main orb forward', open: true, waiting: '',
  });
  assert.equal(home.mainCard({ needsCount: 1 }).status, '1 thing needs you.');
  assert.equal(home.mainCard({ needsCount: 2 }).glow, 'idle', 'its orange ring is the main orb; its count says it needs you, not a second orange glow');
  const busy = home.mainCard({ needsCount: 0, busy: true, open: false });
  assert.deepEqual([busy.glow, busy.status, busy.button], ['working', 'Working on your message.', 'Open the main orb']);
  const quiet = home.mainCard({});
  assert.deepEqual([quiet.needsCount, quiet.glow, quiet.status, quiet.button], [0, 'idle', 'Nothing needs you right now.', 'Open the main orb']);
});

test('the main orb card says when its terminal waits for a key, a picker or a sign-in, before its count and its work', () => {
  const KEY = 'Waiting for a key in its terminal.';
  for (const waiting of ['keys', 'picker', 'auth']) {
    const card = home.mainCard({ needsCount: 0, busy: false, open: true, waiting, running: true });
    assert.deepEqual([card.status, card.waiting, card.glow], [KEY, waiting, 'idle'], waiting);
  }
  const busy = home.mainCard({ needsCount: 2, busy: true, waiting: 'keys' });
  assert.deepEqual([busy.status, busy.glow, busy.needsCount], [KEY, 'idle', 2], 'a key wait stops its work, and it says so before its count');
  assert.equal(home.mainCard({ waiting: 'picker' }).status, KEY, 'running not given counts as running');
});

test('the main orb card says nothing of a key wait while its terminal is not running, or for anything else', () => {
  const off = home.mainCard({ waiting: 'keys', running: false });
  assert.deepEqual([off.status, off.waiting], ['Nothing needs you right now.', '']);
  for (const waiting of ['', 'question', 'KEYS', 'dancing', 3, null, undefined, { keys: true }]) {
    const card = home.mainCard({ busy: true, waiting });
    assert.deepEqual([card.status, card.waiting, card.glow], ['Working on your message.', '', 'working'], String(waiting));
  }
  assert.equal(home.mainCard({}).waiting, '');
});

test('the main orb card refuses a count that is not a whole number of lines', () => {
  for (const bad of [-1, 1.5, NaN, Infinity, '3', null]) assert.equal(home.mainCard({ needsCount: bad }).needsCount, 0, String(bad));
  assert.equal(home.mainCard(null).needsCount, 0);
  assert.equal(home.mainCard('x').glow, 'idle');
});

test('sub orbs: each running orb with its model colour, name and state, in the order given', () => {
  const subs = home.subOrbs([
    { key: 'sonnet#1', name: 'Estimates: room quantities', model: 'Sonnet', color: '#2563EB', state: 'working' },
    { key: 'opus#2', name: 'Calendar', model: 'Opus', color: '#7C3AED', state: 'waiting' },
    { key: 'coder#3', name: '', model: 'Qwen Coder', color: 'red', state: 'done' },
    { key: 'gemma4#4', name: 'Tidy up', model: 'Gemma Small', color: '#64748B', state: 'idle' },
    { key: 'fable#5', name: 'Later', model: 'Fable', color: '#E2620E', state: 'off' },
    { key: 'glm#6', name: 'Odd', model: 'GLM', color: '#0891B2', state: 'dancing' },
  ]);
  assert.deepEqual(subs.map(s => [s.key, s.name, s.model, s.color, s.state, s.word]), [
    ['sonnet#1', 'Estimates: room quantities', 'Sonnet', '#2563EB', 'working', 'Working'],
    ['opus#2', 'Calendar', 'Opus', '#7C3AED', 'waiting', 'Needs you'],
    ['coder#3', 'Qwen Coder', 'Qwen Coder', home.NO_COLOR, 'done', 'Done'],
    ['gemma4#4', 'Tidy up', 'Gemma Small', '#64748B', 'idle', 'Ready'],
    ['fable#5', 'Later', 'Fable', '#E2620E', 'off', 'Not started'],
    ['glm#6', 'Odd', 'GLM', '#0891B2', 'idle', 'Ready'],
  ]);
});

test('sub orbs: two orbs of one model each keep their own colour and number', () => {
  const subs = home.subOrbs([
    { key: 'fable#1', name: 'Fable 1', model: 'Fable', color: '#7cc61d', number: 1, state: 'idle' },
    { key: 'fable#2', name: 'Estimates: room quantities', model: 'Fable', color: '#ed4a78', number: 2, state: 'working' },
    { key: 'fable#3', name: 'Fable', model: 'Fable', color: '#1364b0', number: 'x', state: 'idle' },
  ]);
  assert.deepEqual(subs.map(s => [s.name, s.color, s.number]), [['Fable 1', '#7cc61d', 1], ['Estimates: room quantities', '#ed4a78', 2], ['Fable', '#1364b0', 0]]);
});

test('sub orbs: anything without a key is left out, a long name is cut, and a list that is not one gives none', () => {
  assert.deepEqual(home.subOrbs('nope'), []);
  assert.deepEqual(home.subOrbs(null), []);
  const subs = home.subOrbs([null, 3, { name: 'no key' }, { key: '' }, { key: 'k#1', name: 'x'.repeat(80), model: 'M', state: 'working' }]);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].name.length, home.NAME_MAX);
  assert.ok(subs[0].name.endsWith('...'));
});

test('the entries: Account, Preferences, Devices, Workspace and Context, each with one sentence from what is known', () => {
  const plain = home.entries({});
  assert.deepEqual(plain.map(e => [e.id, e.label, e.section]), [
    ['account', 'Account', 'account'], ['preferences', 'Preferences', 'preferences'], ['devices', 'Devices', 'devices'], ['workspace', 'Workspace', 'workspace'],
    ['context', 'Context', 'context'],
  ]);
  const CONTEXT_SAY = 'Read what every orb is told.';
  assert.deepEqual(plain.map(e => e.say), [
    'See who is signed in, each account as Yours or Pooled, and its usage.',
    'Set the look, the keys and how orbs start.',
    'See this computer, your phone and your teammates\' computers.',
    'Set up a workspace to share notes and orbs with your team.',
    CONTEXT_SAY,
  ]);
  const known = home.entries({ person: { name: 'Sam' }, accounts: 2, phones: 1, workspaces: ['restomo', 'big-job'] });
  assert.deepEqual(known.map(e => e.say), [
    'You are Sam, with 2 accounts on this computer.',
    'Set the look, the keys and how orbs start.',
    'This computer and 1 phone are linked.',
    'You work in Restomo and Big Job.',
    CONTEXT_SAY,
  ]);
  const one = home.entries({ person: { name: 'Brady' }, accounts: 1, phones: 3, workspaces: ['restomo'] });
  assert.deepEqual(one.map(e => e.say).filter((s, i) => i !== 1 && i !== 4), ['You are Brady, with 1 account on this computer.', 'This computer and 3 phones are linked.', 'You work in Restomo.']);
  const three = home.entries({ workspaces: ['a', 'b', 'c'] });
  assert.equal(three[3].say, 'You work in A, B and C.');
});

test('every sentence the home model writes is a plain full sentence: no em dash, no exclamation mark', () => {
  const state = home.homeState({ main: { needsCount: 2 }, orbs: [{ key: 'a#1', name: 'A', model: 'Sonnet', state: 'working' }], person: { name: 'Sam' }, accounts: 1 });
  const cards = [{ busy: true }, {}, { waiting: 'keys' }].map(f => home.mainCard(f).status);
  const words = [state.main.say, state.main.status, state.main.button, state.newOrb, state.settings, ...state.entries.map(e => e.say), ...cards];
  for (const w of words) {
    assert.doesNotMatch(w, /waits? for its turn|waiting for its turn/i, w);
    assert.match(w, /^[A-Z0-9].*[.]$|^[A-Z][a-z ]+$/, w);
    assert.doesNotMatch(w, /—|!/, w);
  }
});

test('the home state: the main orb first, then the sub orbs, the entries, the new orb heading and Settings', () => {
  const state = home.homeState({ main: { needsCount: 0, open: true }, orbs: [{ key: 's#1', name: 'Job', model: 'Sonnet', color: '#2563EB', state: 'working' }] });
  assert.equal(state.v, 1);
  assert.equal(state.main.name, 'Main orb');
  assert.deepEqual(state.subs.map(s => s.key), ['s#1']);
  assert.equal(state.entries.length, 5);
  assert.equal(state.newOrb, 'Start a new orb');
  assert.equal(state.settings, 'Settings');
  assert.deepEqual(home.homeState(undefined).subs, []);
});

test('sectionOf: no section is Settings at its top, a known one is kept, anything else is refused', () => {
  assert.equal(home.sectionOf(undefined), '');
  assert.equal(home.sectionOf({}), '');
  assert.equal(home.sectionOf({ section: '' }), '');
  for (const s of home.SECTIONS) assert.equal(home.sectionOf({ section: s }), s);
  assert.equal(home.sectionOf({ section: 'Account' }), null);
  assert.equal(home.sectionOf({ section: 7 }), null);
  assert.equal(home.sectionOf('account'), null);
});

// The doors as main.js makes them, with a window kind read from a made-up sender.
function doorsFor() {
  return createDoors({ kindOf: sender => (sender && sender.kind) || null });
}
const PICKER = Object.freeze({ kind: 'picker' });

test('openSettings goes through the settings.open door with the section when it is there', async () => {
  const doors = doorsFor(), heard = [], clicked = [];
  doors.handle('settings.open', ['picker', 'hub'], payload => { heard.push(payload); return { ok: true }; });
  const menus = { tray: [{ label: 'Settings', click: () => clicked.push('tray') }] };
  assert.deepEqual(await home.openSettings({ doors, menus, section: 'devices', sender: PICKER }), { ok: true, section: 'devices', via: 'settings.open' });
  assert.deepEqual(await home.openSettings({ doors, menus, section: '', sender: PICKER }), { ok: true, section: '', via: 'settings.open' });
  assert.deepEqual(heard, [{ section: 'devices' }, {}]);
  assert.deepEqual(clicked, []);
});

test('openSettings opens Settings at its top through the tray item when the door is missing or refuses', async () => {
  const clicked = [];
  const menus = { tray: [{ label: 'Commands', click: () => clicked.push('commands') }, { label: 'Settings', click: () => clicked.push('settings') }] };
  assert.deepEqual(await home.openSettings({ doors: doorsFor(), menus, section: 'account', sender: PICKER }), { ok: true, section: '', via: 'tray' });
  const shut = doorsFor();
  shut.handle('settings.open', ['settings'], () => ({ ok: true }));
  assert.deepEqual(await home.openSettings({ doors: shut, menus, section: 'workspace', sender: PICKER }), { ok: true, section: '', via: 'tray' });
  const failing = doorsFor();
  failing.handle('settings.open', ['picker'], () => ({ error: 'There is no section called that.' }));
  assert.deepEqual(await home.openSettings({ doors: failing, menus, section: 'preferences', sender: PICKER }), { ok: true, section: '', via: 'tray' });
  assert.deepEqual(clicked, ['settings', 'settings', 'settings']);
});

test('openSettings says why when Settings cannot open at all, and refuses a section it does not know', async () => {
  assert.deepEqual(await home.openSettings({ doors: doorsFor(), menus: { tray: [] }, section: '', sender: PICKER }), { error: home.SAY.noSettings });
  assert.deepEqual(await home.openSettings({ doors: null, menus: null, section: '', sender: PICKER }), { error: home.SAY.noSettings });
  const broken = { tray: [{ label: 'Settings', click: () => { throw new Error('gone'); } }] };
  assert.deepEqual(await home.openSettings({ doors: doorsFor(), menus: broken, section: '', sender: PICKER }), { error: 'Settings could not open (gone).' });
  assert.deepEqual(await home.openSettings({ doors: doorsFor(), menus: { tray: [] }, section: null, sender: PICKER }), { error: home.SAY.noSection });
});
