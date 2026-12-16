'use strict';
// lib/main-model.js: the main orb's model switched from the chip beside "Main orb" (MS, 2026-12-16). Claude models only.
// On an account that has the new one, /model goes into its running Claude Code through its own typing path (held while
// it works, or waits for a key, a picker or a sign-in), confirmed by its meter or by "Set model to", given up after
// 15 s; otherwise it moves to an account that has it and starts again with --resume. Its model is kept in model.json
// in its folder, so it starts on it next time, and a /model the person types there is followed. Under plain Node, with
// a stand-in session and the test's own clock; nothing starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMainModel } = require('../lib/main-model.js');
const { isFullSentence } = require('../lib/copy.js');

const MODELS = require('../models.json').models;
const T0 = 1767000000000;
const MAIN = Object.freeze({ id: 'pat-main', label: 'Main', provider: 'claude', slot: '' });
const SECOND = Object.freeze({ id: 'pat-2', label: 'Second', provider: 'claude', slot: 'account-2' });
const FACTS = Object.freeze({ accounts: [{ id: 'pat-main', provider: 'claude', signedIn: true, ready: true }], ollama: { up: true, disk: {} }, tools: { claude: 'x' } });

const mocked = new WeakSet();
function setup(t, { account = MAIN, next = () => null, usage = null, saved = null } = {}) {
  if (!mocked.has(t)) { t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 }); mocked.add(t); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-ms-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (saved) fs.writeFileSync(path.join(dir, 'model.json'), JSON.stringify(saved));
  const s = { typed: [], restarts: 0, facts: { busy: false, waiting: '' }, term: { running: true, ready: true, startedAt: T0 - 1000 }, data: [], used: [], sent: [], changed: 0, refuse: false };
  const session = {
    own: words => { s.typed.push(words); return { ok: true, id: `own${s.typed.length}` }; },
    restart: () => { s.restarts += 1; if (s.refuse) return { ok: false, error: 'No.' }; s.term = { running: true, ready: false, startedAt: Date.now() }; return { ok: true }; },
    facts: () => s.facts, termState: () => s.term,
    tap: () => ({ on: (name, fn) => { if (name === 'data') s.data.push(fn); return () => {}; } }),
  };
  const mm = createMainModel({
    dir, models: () => MODELS, fallback: 'fable', session: () => session, facts: () => FACTS, usage: () => usage,
    account: { current: () => account, next: id => next(id), use: id => { s.used.push(id); return true; } },
    send: (name, payload) => s.sent.push([name, payload]), changed: () => { s.changed += 1; },
  });
  t.after(() => mm.stop());
  const meter = (modelId, at) => fs.writeFileSync(path.join(dir, 'meter.json'), JSON.stringify({ v: 1, at, model: 'X', modelId }));
  const out = text => s.data.forEach(fn => fn(text));
  return { mm, s, dir, meter, out, saved: () => JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8')) };
}

test('it starts on the model kept in its folder, else its default; its menu offers Claude models only', t => {
  const h = setup(t);
  assert.deepEqual([h.mm.id(), h.mm.model().model], ['fable', 'claude-fable-5-2']);
  const menu = h.mm.menu();
  assert.equal(menu.current, 'fable');
  const local = menu.items.find(i => i.id === 'qwen27');
  assert.deepEqual([local.on, local.say], [false, 'The main orb runs only Claude models.']);
  assert.equal(menu.items.find(i => i.id === 'opus').on, true);
  const kept = setup(t, { saved: { v: 1, id: 'sonnet' } });
  assert.equal(kept.mm.id(), 'sonnet');
  for (const bad of [{ v: 1, id: 'qwen27' }, { v: 1, id: 'gpt-9' }, 'x', { v: 2, id: 'opus' }]) assert.equal(setup(t, { saved: bad }).mm.id(), 'fable', JSON.stringify(bad));
});

test('a Claude model its account has goes in as /model through its own typing path, and its meter confirms it', t => {
  const h = setup(t);
  const r = h.mm.pick({ model: 'opus' });
  assert.deepEqual(r, { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' });
  assert.deepEqual(h.s.typed, ['/model claude-opus-5-5']);
  assert.deepEqual(h.mm.view(), { id: 'fable', short: 'Fable', pending: 'opus', pendingShort: 'Opus' });
  assert.equal(h.s.restarts, 0);
  h.meter('claude-opus-5-5', Date.now() + 1);
  t.mock.timers.tick(600);
  assert.equal(h.mm.id(), 'opus');
  assert.deepEqual(h.saved(), { v: 1, id: 'opus' }, 'it starts on Opus next time');
  assert.deepEqual(h.s.sent.at(-1), ['model', { id: 'opus', short: 'Opus', pending: '', pendingShort: '', say: 'Now on Opus, in the same chat.', tone: 'on' }]);
  assert.ok(h.s.changed > 0, 'the page and the brief are told');
});

test('"Set model to" in its terminal confirms it too, and with neither in 15 s the chip goes back', t => {
  const h = setup(t);
  h.mm.pick({ model: 'sonnet' });
  h.out('\x1b[2m  Set model to claude-sonnet-5-5\x1b[0m\r\n');
  assert.equal(h.mm.id(), 'sonnet');
  h.mm.pick({ model: 'opus' });
  t.mock.timers.tick(14500);
  assert.equal(h.mm.view().pending, 'opus');
  t.mock.timers.tick(600);
  assert.deepEqual([h.mm.id(), h.mm.view().pending], ['sonnet', '']);
  assert.deepEqual(h.s.sent.at(-1)[1].say, 'The switch to Opus did not take. Try again from the model menu beside its name.');
});

test('a meter from before a confirmed switch never takes it back, nor writes the old model to model.json', t => {
  const h = setup(t);
  h.meter('claude-fable-5-2', T0 - 500);   // its status line ran at this start, before the switch
  h.mm.pick({ model: 'opus' });
  t.mock.timers.tick(300);
  h.out('Set model to claude-opus-5-5\r\n');
  assert.equal(h.mm.id(), 'opus');
  t.mock.timers.tick(600);
  h.mm.look();
  assert.deepEqual([h.mm.id(), h.saved().id], ['opus', 'opus']);
  assert.equal(h.s.sent.at(-1)[1].say, 'Now on Opus, in the same chat.');
  h.meter('claude-sonnet-5-5', Date.now() + 5);
  h.mm.look();
  assert.equal(h.mm.id(), 'sonnet', 'a /model the person types afterwards is followed');
});

test('a turn that is open but quiet, or a message still going in, holds the switch; the hold is said in its view', t => {
  const h = setup(t);
  h.s.facts = { busy: false, running: true, waiting: '', turnAt: T0 - 100000 };
  assert.deepEqual(h.mm.pick({ model: 'opus' }), { ok: true, did: 'held', say: 'Switches to Opus when this turn ends.' });
  assert.deepEqual(h.mm.view(), { id: 'fable', short: 'Fable', pending: 'opus', pendingShort: 'Opus', held: 'turn', heldSay: 'Switches to Opus when this turn ends.' });
  const menu = h.mm.menu();
  assert.deepEqual([menu.pending, menu.held], ['opus', 'turn']);
  const told = h.s.sent.length;
  h.mm.look();
  assert.equal(h.s.sent.length, told, 'the same hold is not said again');
  assert.deepEqual(h.s.typed, []);
  h.s.facts = { busy: false, running: false, waiting: '', turnAt: T0 - 100000 };
  h.s.term = { ...h.s.term, pending: 1 };
  h.mm.look();
  assert.deepEqual(h.s.typed, [], 'a message of its own still going in starts a turn');
  h.s.term = { ...h.s.term, pending: 0 };
  h.mm.look();
  assert.deepEqual(h.s.typed, [], 'and once it went, the turn it starts is waited for');
  h.s.facts = { busy: false, running: false, waiting: '', turnAt: T0 + 50 };
  h.mm.look();
  assert.deepEqual(h.s.typed, ['/model claude-opus-5-5']);
});

test('words typed into its Terminal tab and not sent hold the switch; sent, it waits for their turn to end', t => {
  const h = setup(t);
  h.s.facts = { busy: false, running: false, waiting: '', turnAt: T0 - 9000 };
  h.mm.keys('also fix the tests');
  assert.deepEqual(h.mm.pick({ model: 'opus' }), { ok: true, did: 'held', say: 'Switches to Opus once the words in its prompt are sent or cleared.' });
  h.mm.keys('\x7f');
  assert.deepEqual(h.s.typed, [], 'erasing one letter leaves the rest');
  h.mm.keys('\r');
  assert.deepEqual(h.s.typed, [], 'its Enter starts a turn the watch does not show yet');
  assert.equal(h.mm.view().held, 'turn');
  h.s.facts = { busy: true, running: true, waiting: '', turnAt: T0 + 100 };
  t.mock.timers.tick(600);
  assert.deepEqual(h.s.typed, []);
  h.s.facts = { busy: false, running: false, waiting: '', turnAt: T0 + 100 };
  t.mock.timers.tick(600);
  assert.deepEqual(h.s.typed, ['/model claude-opus-5-5']);
  h.mm.keys('');
  h.mm.keys(7);
  h.s.term = { ...h.s.term, startedAt: T0 + 9000 };
  h.mm.keys('half');
  h.s.term = { ...h.s.term, startedAt: T0 + 9500 };
  assert.equal(h.mm.pick({ model: 'sonnet' }).did, 'typed', 'a new start of Claude Code has an empty prompt');
});

test('while it works or waits for a key the switch is held, and goes in once the turn ends', t => {
  const h = setup(t);
  h.s.facts = { busy: true, waiting: '' };
  assert.deepEqual(h.mm.pick({ model: 'opus' }), { ok: true, did: 'held', say: 'Switches to Opus when this turn ends.' });
  assert.deepEqual(h.s.typed, []);
  h.s.facts = { busy: false, waiting: 'keys' };
  t.mock.timers.tick(1000);
  assert.deepEqual(h.s.typed, [], 'a key it waits for still holds it');
  h.s.facts = { busy: false, waiting: '' };
  h.mm.look();
  assert.deepEqual(h.s.typed, ['/model claude-opus-5-5']);
  assert.equal(h.s.sent.at(-1)[1].say, 'Switching to Opus in the same chat.');
  assert.deepEqual(h.mm.pick({ model: 'fable' }), { ok: true, did: 'same', say: 'It stays on Fable.' });
  assert.equal(h.mm.view().pending, '');
});

test('an account without the model moves it to the next account that has it and starts again with its chat', t => {
  const usage = { v: 1, accounts: { 'pat-2': { at: T0, windows: [{ key: 'seven_day_opus', used: 1, resetsAt: T0 + 3600000 }] } } };
  const h = setup(t, { account: SECOND, usage, next: id => (id === 'opus' ? MAIN : null) });
  const r = h.mm.pick({ model: 'opus' });
  assert.deepEqual(r, { ok: true, did: 'restarted', say: 'Starting again on Opus with the same chat.' });
  assert.deepEqual([h.s.used, h.s.restarts, h.mm.id()], [['pat-main'], 1, 'opus']);
  assert.equal(h.mm.view().pending, 'opus');
  h.s.term = { ...h.s.term, ready: true };
  h.mm.look();
  assert.deepEqual(h.mm.view(), { id: 'opus', short: 'Opus', pending: '', pendingShort: '' });
  const none = setup(t, { account: SECOND, usage, next: () => null });
  assert.deepEqual(none.mm.pick({ model: 'opus' }), { ok: false, error: 'No account on this computer has Opus left now, so nothing changed.' });
  const refused = setup(t, { account: SECOND, usage, next: () => MAIN });
  refused.s.refuse = true;
  assert.equal(refused.mm.pick({ model: 'opus' }).ok, false);
  assert.equal(refused.mm.view().pending, '');
});

test('not running, it takes the model for its next start; a /model the person types there is followed', t => {
  const h = setup(t);
  h.s.term = { running: false, ready: false, startedAt: T0 - 1000 };
  assert.deepEqual(h.mm.pick({ model: 'sonnet' }), { ok: true, did: 'set', say: 'It starts on Sonnet the next time Claude Code starts here.' });
  assert.deepEqual([h.mm.id(), h.saved().id, h.s.typed.length], ['sonnet', 'sonnet', 0]);
  h.s.term = { running: true, ready: true, startedAt: T0 };
  h.meter('claude-opus-5-5', T0 - 5);
  h.mm.look();
  assert.equal(h.mm.id(), 'sonnet', 'a meter from before this start says nothing');
  h.meter('claude-opus-5-5', T0 + 5);
  h.mm.look();
  assert.equal(h.mm.id(), 'opus');
  assert.equal(h.s.sent.at(-1)[1].say, 'Now on Opus, in the same chat.');
});

test('every pick it cannot take is refused with one sentence', t => {
  const h = setup(t);
  for (const bad of [null, 'opus', {}, { model: 'gpt-9' }, { model: 'qwen27' }, { model: 7 }]) {
    const r = h.mm.pick(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(isFullSentence(r.error), r.error);
  }
  assert.deepEqual(h.mm.pick({ model: 'fable' }), { ok: true, did: 'same', say: 'It is on Fable already.' });
  assert.deepEqual(h.s.typed, []);
  assert.throws(() => createMainModel({}), /needs its folder/);
});
