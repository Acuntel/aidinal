'use strict';
// lib/usage.js: usage per model at no cost. Windows come from the status line's rate_limits and from rate_limit_event
// lines (each window its own line, unknown keys included), tokens and cost per model come from the orbs' meters, and
// only models.json limitKeys tie a window to one model.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const usage = require('../lib/usage');
const SHAPES = require('./fixtures/usage/shapes.json');
const REPO_MODELS = require('../models.json').models;

const MS = s => s * 1000;
const NOW = MS(4102000000);
const MODELS = Object.freeze([
  { id: 'fable', name: 'Fable', kind: 'claude', model: 'claude-fable-5-2' },
  { id: 'opus', name: 'Opus', kind: 'claude', model: 'claude-opus-5-5', limitKeys: ['seven_day_opus'] },
  { id: 'sonnet', name: 'Sonnet', kind: 'claude', model: 'claude-sonnet-5-5', limitKeys: ['seven_day_sonnet'] },
  { id: 'qwen', name: 'Qwen', kind: 'local', model: 'qwen3:8b' },
]);
const STATUS_WINDOWS = Object.freeze([
  { key: 'five_hour', used: 0.12, resetsAt: MS(4102444800) },
  { key: 'seven_day', used: 0.445, resetsAt: MS(4102531200) },
  { key: 'seven_day_omelette', used: 0.05, resetsAt: MS(4102531200) },
  { key: 'seven_day_opus', used: 1, resetsAt: MS(4102531200) },
  { key: 'seven_day_sonnet', used: 0.3, resetsAt: MS(4102531200) },
]);

test('parseStatusline turns every rate_limits window into its own window, unknown keys included', () => {
  assert.deepEqual(usage.parseStatusline(SHAPES.statusLine), STATUS_WINDOWS);
  assert.deepEqual(usage.parseStatusline(null), []);
  assert.deepEqual(usage.parseStatusline({ five_hour: { used_percentage: 150, resets_at: MS(4102444800) } }), [{ key: 'five_hour', used: 1, resetsAt: MS(4102444800) }],
    'a value over 100 is full, and a time already in milliseconds stays as it is');
  assert.deepEqual(usage.parseStatusline({ seven_day: { used_percentage: 20 } }), [{ key: 'seven_day', used: 0.2, resetsAt: 0 }]);
});

test('parseRateEvent reads unifiedWindows and the event\'s own window, from an object or a stream-json line', () => {
  const expected = [
    { key: 'five_hour', used: 0.12, resetsAt: MS(4102444800) },
    { key: 'seven_day', used: 0.445, resetsAt: MS(4102531200) },
    { key: 'seven_day_omelette', used: 0.05, resetsAt: MS(4102531200) },
    { key: 'seven_day_opus', used: 0.91, resetsAt: MS(4102531200) },
    { key: 'seven_day_sonnet', used: 0.3, resetsAt: MS(4102531200) },
  ];
  assert.deepEqual(usage.parseRateEvent(SHAPES.rateEvent), expected);
  assert.deepEqual(usage.parseRateEvent(JSON.stringify(SHAPES.rateEvent)), expected);
  assert.deepEqual(usage.parseRateEvent(SHAPES.rejected), [{ key: 'five_hour', used: 1, resetsAt: MS(4102444800) }], 'rejected means that window ran out');
  assert.deepEqual(usage.parseRateEvent({ type: 'result', rate_limit_info: {} }), []);
  assert.deepEqual(usage.parseRateEvent('{ not json'), []);
});

test('merge keeps each account\'s windows by key, drops windows past their reset, and never changes the cache given', () => {
  const empty = usage.empty();
  assert.deepEqual(empty, { v: 1, accounts: {}, models: {}, orbs: {} });
  const one = usage.merge(empty, 'pat-main', STATUS_WINDOWS, NOW, 'statusline');
  assert.deepEqual(empty.accounts, {});
  assert.equal(one.accounts['pat-main'].at, NOW);
  assert.equal(one.accounts['pat-main'].source, 'statusline');
  const two = usage.merge(one, 'pat-main', [{ key: 'seven_day', used: 0.5, resetsAt: MS(4102531200) }, { key: 'five_hour', used: 0.2, resetsAt: NOW - 1 }], NOW + 5, 'rate-event');
  const keys = two.accounts['pat-main'].windows.map(w => [w.key, w.used]);
  assert.deepEqual(keys, [['seven_day', 0.5], ['seven_day_omelette', 0.05], ['seven_day_opus', 1], ['seven_day_sonnet', 0.3]]);
  assert.equal(two.accounts['pat-main'].source, 'rate-event');
  assert.deepEqual(usage.normalize({ v: 1, accounts: { 'pat-main': { windows: [{ key: 'Bad Key', used: 1 }, { key: 'seven_day', used: 0.1, resetsAt: 5 }] } }, orbs: [] }),
    { v: 1, accounts: { 'pat-main': { at: 0, source: '', windows: [{ key: 'seven_day', used: 0.1, resetsAt: 5 }] } }, models: {}, orbs: {} });
});

test('perModel sums the meters\' tokens and cost by model, for one account or for all', () => {
  assert.deepEqual(usage.perModel(SHAPES.orbs, 'pat-main'), { fable: { tokens: 2000, costUsd: 0.75 }, sonnet: { tokens: 500, costUsd: 0.1 } });
  assert.deepEqual(usage.perModel(SHAPES.orbs), { fable: { tokens: 2000, costUsd: 0.75 }, sonnet: { tokens: 9500, costUsd: 4.1 } });
  assert.deepEqual(usage.perModel(null, 'pat-main'), {});
});

test('linesFor shows each window as its own line and each Claude model with its own limit or the sentence that it has none', () => {
  const lines = usage.linesFor(STATUS_WINDOWS, MODELS, usage.perModel(SHAPES.orbs, 'pat-main'));
  assert.deepEqual(lines.windows.map(w => [w.key, w.label, w.say]), [
    ['five_hour', 'Five-hour limit', 'Five-hour limit: 12 percent used.'],
    ['seven_day', 'Weekly limit', 'Weekly limit: 45 percent used.'],
    ['seven_day_omelette', 'Weekly Omelette limit', 'Weekly Omelette limit: 5 percent used.'],
    ['seven_day_opus', 'Weekly Opus limit', 'Weekly Opus limit: 100 percent used.'],
    ['seven_day_sonnet', 'Weekly Sonnet limit', 'Weekly Sonnet limit: 30 percent used.'],
  ]);
  assert.deepEqual(lines.windows.find(w => w.key === 'seven_day_opus').models, ['opus']);
  assert.deepEqual(lines.windows.find(w => w.key === 'seven_day').models, ['fable', 'opus', 'sonnet'], 'the account-wide windows count for every Claude model');
  assert.deepEqual(lines.windows.find(w => w.key === 'seven_day_omelette').models, [], 'an unknown window is tied to no model');
  assert.deepEqual(lines.models.map(m => [m.model, m.tokens, m.costUsd, m.say]), [
    ['fable', 2000, 0.75, 'No separate limit is reported for it.'],
    ['opus', 0, 0, 'Its own limit is the Weekly Opus limit, at 100 percent.'],
    ['sonnet', 500, 0.1, 'Its own limit is the Weekly Sonnet limit, at 30 percent.'],
  ]);
  const plain = usage.linesFor(STATUS_WINDOWS, REPO_MODELS, {});
  assert.ok(plain.models.length >= 3 && plain.models.every(m => m.say === 'No separate limit is reported for it.'), 'models.json maps no window to a model yet');
  assert.deepEqual(usage.linesFor([{ key: 'monthly_spend', used: 0.25, resetsAt: 0 }], MODELS, {}).windows[0].label, 'Monthly spend limit');
});

test('ranOut: the account-wide windows count for every model, a model window only through limitKeys, and a passed reset never', () => {
  assert.equal(usage.ranOut(STATUS_WINDOWS, 'opus', MODELS, NOW), true);
  assert.equal(usage.ranOut(STATUS_WINDOWS, 'fable', MODELS, NOW), false);
  assert.equal(usage.ranOut(STATUS_WINDOWS, 'sonnet', MODELS, NOW), false);
  const weekFull = [{ key: 'seven_day', used: 1, resetsAt: MS(4102531200) }];
  assert.equal(usage.ranOut(weekFull, 'fable', MODELS, NOW), true);
  assert.equal(usage.ranOut(weekFull, 'fable', MODELS, MS(4102531200) + 1), false);
  assert.equal(usage.ranOut([{ key: 'seven_day_omelette', used: 1, resetsAt: 0 }], 'fable', MODELS, NOW), false);
  assert.equal(usage.ranOut([{ key: 'seven_day_opus', used: 1, resetsAt: 0 }], 'opus', REPO_MODELS, NOW), false, 'with no limitKeys a model window ties to nothing');
});

test('markOut and isOut keep a usage limit an orb hit until its time, and clearOut ends it early', () => {
  const marked = usage.markOut(usage.empty(), 'pat-main', 'fable', NOW + 1000);
  assert.equal(usage.isOut(marked, 'pat-main', 'fable', NOW), true);
  assert.equal(usage.isOut(marked, 'pat-main', 'opus', NOW), false);
  assert.equal(usage.isOut(marked, 'pat-main', 'fable', NOW + 1001), false);
  assert.equal(usage.isOut(usage.clearOut(marked, 'pat-main', 'fable'), 'pat-main', 'fable', NOW), false);
  assert.deepEqual(usage.clearOut(usage.empty(), 'pat-main', 'fable'), usage.empty());
});

test('the shapes file holds no real names, paths or keys', () => {
  const text = JSON.stringify(SHAPES);
  assert.ok(!/C:[\\/]+Users|@(?!example\.com)|sk-ant/i.test(text));
  assert.equal(path.basename(require.resolve('./fixtures/usage/shapes.json')), 'shapes.json');
});
