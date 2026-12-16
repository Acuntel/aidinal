'use strict';
// lib/model-switch.js: the pure rules behind switching an open orb's model from the chip in its head row (MS,
// 2026-12-16). Which models the menu offers and why one cannot be picked, whether a switch is typed into the running
// Claude Code or restarts it, when it waits for the turn to end, the words typed, how a switch is confirmed (the status
// line's meter or Claude Code's own "Set model to"), the orb's number and name on its new model, and the sentences.
const test = require('node:test');
const assert = require('node:assert/strict');
const ms = require('../lib/model-switch.js');
const { isFullSentence } = require('../lib/copy.js');

const MODELS = require('../models.json').models;
const byId = id => MODELS.find(m => m.id === id);
const READY = Object.freeze({ models: MODELS, accounts: [{ id: 'pat-main', provider: 'claude', signedIn: true, ready: true }], ollama: { up: true, disk: { 'qwen3.8:27b-q8_0': 29 } }, tools: { claude: 'x' } });
const status = (state, extra = {}) => ({ state, waiting: null, options: [], ...extra });

test('modelOf takes only an id of a model this computer knows', () => {
  assert.equal(ms.modelOf(MODELS, 'opus').id, 'opus');
  for (const bad of ['', 'OPUS', 'gpt-9', 'opus ', '../opus', 7, null, undefined, {}, ['opus'], 'x'.repeat(50)]) assert.equal(ms.modelOf(MODELS, bad), null, String(bad));
  assert.equal(ms.modelOf(null, 'opus'), null);
  assert.equal(ms.shortOf(byId('qwen27')), 'Qwen 27B');
  assert.equal(ms.shortOf({ id: 'x' }), 'x');
});

test('the menu lists every model with its own colour, the current one, and why one cannot be picked', () => {
  const m = ms.menuOf({ models: MODELS, current: 'fable', pending: '', facts: READY, offer: () => '' });
  assert.equal(m.current, 'fable');
  assert.equal(m.pending, '');
  assert.deepEqual(m.items.map(i => i.id), MODELS.map(x => x.id));
  const opus = m.items.find(i => i.id === 'opus');
  assert.deepEqual([opus.name, opus.short, opus.color, opus.kind, opus.on, opus.say], ['Opus', 'Opus', '#7c3aed', 'claude', true, '']);
  const coder = m.items.find(i => i.id === 'coder');
  assert.equal(coder.on, false);
  assert.ok(isFullSentence(coder.say) && /not on this computer yet/.test(coder.say), coder.say);
  assert.equal(m.items.find(i => i.id === 'qwen27').on, true, 'a local model on disk with Ollama running can be picked');
});

test('a model no account has left is dimmed with its sentence, but the model it runs now never is', () => {
  const offer = x => (x.id === 'opus' || x.id === 'fable' ? 'No account on this computer has it left now.' : '');
  const m = ms.menuOf({ models: MODELS, current: 'fable', pending: 'sonnet', facts: READY, offer });
  assert.deepEqual([m.items.find(i => i.id === 'opus').on, m.items.find(i => i.id === 'opus').say], [false, 'No account on this computer has it left now.']);
  assert.equal(m.items.find(i => i.id === 'fable').on, true);
  assert.equal(m.pending, 'sonnet');
  const off = ms.menuOf({ models: MODELS, current: 'opus', facts: { ...READY, tools: { claude: '' } } });
  assert.equal(off.items.find(i => i.id === 'sonnet').on, false);
  assert.match(off.items.find(i => i.id === 'sonnet').say, /not installed/);
  assert.deepEqual(ms.menuOf({}), { current: '', pending: '', items: [] });
});

test('a switch between two Claude models on an account that has the new one is typed; anything else restarts', () => {
  assert.equal(ms.routeOf(byId('fable'), byId('opus'), true), 'type');
  assert.equal(ms.routeOf(byId('fable'), byId('opus'), false), 'restart');
  assert.equal(ms.routeOf(byId('fable'), byId('qwen27'), true), 'restart');
  assert.equal(ms.routeOf(byId('qwen27'), byId('opus'), true), 'restart');
  assert.equal(ms.routeOf(null, byId('opus'), true), 'restart');
});

test('a switch waits for the turn to end, for a key, a picker or a sign-in, and for words waiting unsent', () => {
  assert.equal(ms.holdOf({ status: status('idle'), ready: true, unsent: false }), '');
  assert.equal(ms.holdOf({ status: status('done'), ready: true }), '');
  assert.equal(ms.holdOf({ status: status('working'), ready: true, unsent: true }), 'turn');
  assert.equal(ms.holdOf({ status: status('idle', { waiting: 'keys' }), ready: true }), 'wait');
  assert.equal(ms.holdOf({ status: status('idle', { waiting: 'question', options: ['Red', 'Blue'] }), ready: true }), 'wait');
  assert.equal(ms.holdOf({ status: status('done', { waiting: 'question', options: [] }), ready: true }), '', 'a plain question at the end of a turn leaves the prompt free');
  assert.equal(ms.holdOf({ status: null, ready: false }), 'wait', 'no session yet: a sign-in or a picker');
  assert.equal(ms.holdOf({ status: status('idle'), ready: true, unsent: true }), 'prompt');
  assert.equal(ms.holdOf(), 'wait');
});

test('a turn that is still open holds the switch however long it has been quiet, and so does a message being typed in', () => {
  const quiet = status('idle', { local: { turn: 'running', turnAt: 100, exited: false } });
  assert.equal(ms.holdOf({ status: quiet, ready: true }), 'turn', '90 quiet seconds read as idle, but the turn has not ended');
  assert.equal(ms.holdOf({ status: status('idle', { local: { turn: 'running', turnAt: 100, exited: true } }), ready: true }), '', 'a Claude Code that ended took its turn with it');
  assert.equal(ms.holdOf({ status: status('done', { local: { turn: 'ended', turnAt: 100 } }), ready: true }), '');
  assert.equal(ms.holdOf({ status: status('idle'), ready: true, typing: true }), 'turn', 'a message going in starts a turn');
});

test('words that just went in hold the switch until the status shows their turn, or for a few seconds when they were cleared', () => {
  const before = status('done', { local: { turn: 'ended', turnAt: 100 } });
  const sent = { at: 5000, turnAt: 100 };
  assert.equal(ms.turnAtOf(before), 100);
  assert.equal(ms.turnAtOf(null), 0);
  assert.equal(ms.holdOf({ status: before, ready: true, sent, now: 5000 + ms.SENT_WAIT_MS - 1 }), 'turn', 'no new turn shows yet');
  assert.equal(ms.holdOf({ status: status('working', { local: { turn: 'running', turnAt: 5100 } }), ready: true, sent, now: 5200 }), 'turn');
  assert.equal(ms.holdOf({ status: status('done', { local: { turn: 'ended', turnAt: 5100 } }), ready: true, sent, now: 5300 }), '', 'the turn they started has ended');
  assert.equal(ms.holdOf({ status: before, ready: true, sent, now: 5000 + ms.SENT_WAIT_MS }), '', 'cleared, not sent: no turn came');
  assert.equal(ms.holdOf({ status: before, ready: true, sent: null, now: 5001 }), '');
});

test('every sentence is a plain full sentence that names the model', () => {
  for (const hold of ['turn', 'wait', 'prompt']) {
    const s = ms.heldSay(hold, 'Opus');
    assert.ok(isFullSentence(s) && s.includes('Opus') && !/—/.test(s), s);
  }
  assert.equal(ms.heldSay('turn', 'Opus'), 'Switches to Opus when this turn ends.');
  for (const [k, fn] of Object.entries(ms.SAY)) {
    const s = typeof fn === 'function' ? fn('Opus') : fn;
    assert.ok(isFullSentence(s) && !/[—!]/.test(s), `${k}: ${s}`);
  }
  assert.equal(ms.SAY.restarted('Opus'), 'Starting again on Opus with the same chat.');
  assert.equal(ms.SAY.missed('Opus'), 'The switch to Opus did not take. Try again from the model menu beside its name.');
});

test('the words typed are /model and the model as Claude Code\'s --model takes it, and nothing else', () => {
  assert.equal(ms.slashOf(byId('opus')), '/model claude-opus-5-5');
  assert.equal(ms.slashOf(byId('gemma4')), '/model gemma4:e4b-it-qat');
  assert.equal(ms.slashOf({ model: 'x; rm -rf' }), '');
  assert.equal(ms.slashOf({ model: '-p' }), '');
  assert.equal(ms.slashOf(null), '');
});

test('the status line\'s meter names a model Covort knows, once it is written after the switch', () => {
  const meter = (modelId, at) => ({ v: 1, at, model: 'Opus 5.5', modelId });
  assert.equal(ms.fromMeter(meter('claude-opus-5-5', 200), MODELS, 100).id, 'opus');
  assert.equal(ms.fromMeter(meter('claude-opus-5-5[1m]', 200), MODELS, 100).id, 'opus', 'a context-window suffix still names it');
  assert.equal(ms.fromMeter(meter('claude-opus-5-5-20261101', 200), MODELS, 100).id, 'opus', 'and so does a dated release');
  assert.equal(ms.fromMeter(meter('claude-opus-5-5-mini', 200), MODELS, 100), null, 'another model whose id starts the same does not');
  assert.equal(ms.fromMeter(meter('claude-opus-5-5', 50), MODELS, 100), null, 'a meter from before the switch counts for nothing');
  assert.equal(ms.fromMeter(meter('claude-haiku-9', 200), MODELS, 100), null);
  assert.equal(ms.fromMeter(null, MODELS, 0), null);
  assert.equal(ms.fromMeter({ at: 'soon', modelId: 'claude-opus-5-5' }, MODELS, 0), null);
});

test('Claude Code\'s own "Set model to" names the model it moved to, through colours and cursor moves', () => {
  assert.equal(ms.saidModel('\x1b[2m  ⎿  Set model to \x1b[1mclaude-sonnet-5-5\x1b[0m\r\n> ', MODELS).id, 'sonnet');
  assert.equal(ms.saidModel('Set model to Opus 5.5 (claude-opus-5-5)', MODELS).id, 'opus');
  assert.equal(ms.saidModel('Set model to Claude Fable 5.2', MODELS).id, 'fable', 'by its full name when no id is given');
  assert.equal(ms.saidModel('  ⎿  Set model to Opus 5.5', MODELS).id, 'opus', 'or by its name and version alone');
  assert.equal(ms.saidModel('Set model to Opus 5.5 (claude-opus-5-5-20261101)', MODELS).id, 'opus');
  assert.equal(ms.saidModel('Set model to opus\r\nSet model to claude-sonnet-5-5\r\n', MODELS).id, 'sonnet', 'the last one counts');
  assert.equal(ms.saidModel('Set model to something else', MODELS), null);
  assert.equal(ms.saidModel('nothing here', MODELS), null);
  assert.equal(ms.saidModel(null, MODELS), null);
});

test('an account has a Claude model while its windows and the limits it hit leave it some', () => {
  const now = 1767000000000;
  const usage = { v: 1, accounts: { 'pat-2': { at: now, windows: [{ key: 'seven_day_opus', used: 1, resetsAt: now + 3600000 }] } }, orbs: {}, out: {} };
  const acc = id => ({ id, provider: 'claude' });
  assert.equal(ms.accountHas({ usage, account: acc('pat-main'), model: byId('opus'), models: MODELS, now }), true);
  assert.equal(ms.accountHas({ usage, account: acc('pat-2'), model: byId('opus'), models: MODELS, now }), false, 'its weekly Opus window is used up');
  assert.equal(ms.accountHas({ usage, account: acc('pat-2'), model: byId('sonnet'), models: MODELS, now }), true);
  assert.equal(ms.accountHas({ usage, account: acc('pat-main'), model: byId('qwen27'), models: MODELS, now }), false, 'no account offers a local model');
  assert.equal(ms.accountHas({ usage, account: null, model: byId('opus'), models: MODELS, now }), false);
  assert.equal(ms.accountHas({ usage: null, account: { id: 'pat-3', provider: 'other' }, model: byId('opus'), models: MODELS, now }), false);
});

test('the number on the new model is the lowest no other open orb of it uses', () => {
  const rec = { key: 'fable#1', id: 'fable', number: 1 };
  const orbs = [rec, { key: 'opus#2', id: 'opus', number: 1 }, { key: 'opus#3', id: 'opus', number: 3 }, { key: 'fable#4', id: 'fable', number: 2 }];
  assert.equal(ms.numberIn(orbs, rec, 'opus'), 2);
  assert.equal(ms.numberIn(orbs, rec, 'sonnet'), 1);
  assert.equal(ms.numberIn(new Map(orbs.map(o => [o.key, o])).values(), rec, 'fable'), 1, 'its own number does not count against it');
  assert.equal(ms.numberIn(null, rec, 'opus'), 1);
});

test('the status follows the model: a numbered name follows it, a name from the chat stays, and nothing changed is the same object', () => {
  const s = { v: 2, name: 'Fable 1', model: { id: 'fable', name: 'Fable' }, number: 1, color: '#1364b0' };
  assert.equal(ms.followStatus(s, { id: 'fable', number: 1 }, MODELS), s);
  const moved = ms.followStatus(s, { id: 'opus', number: 2 }, MODELS);
  assert.deepEqual([moved.name, moved.model, moved.number, moved.color], ['Opus 2', { id: 'opus', name: 'Opus' }, 2, '#1364b0']);
  assert.deepEqual(s.model, { id: 'fable', name: 'Fable' }, 'the status given is not changed');
  const named = ms.followStatus({ ...s, name: 'Estimates: room quantities' }, { id: 'opus', number: 2 }, MODELS);
  assert.equal(named.name, 'Estimates: room quantities');
  assert.equal(ms.followStatus({ ...s, name: '' }, { id: 'sonnet', number: 1 }, MODELS).name, 'Sonnet 1');
  assert.equal(ms.followStatus(null, { id: 'opus' }, MODELS), null);
  assert.equal(ms.followStatus(s, null, MODELS), s);
  assert.equal(ms.followStatus(s, { id: 'gpt-9', number: 1 }, MODELS), s, 'a model this computer does not know changes nothing');
});
