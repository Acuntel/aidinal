'use strict';
// lib/usage.js: usage per model at no cost. Windows come from the status line's rate_limits and from rate_limit_event
// lines (each window its own line, unknown keys included), tokens and cost per model come from the orbs' meters, and
// only models.json limitKeys tie a window to one model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const usage = require('../lib/usage');
const SHAPES = require('./fixtures/usage/shapes.json');
const REPO_MODELS = require('../models.json').models;

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p13-${label}-`));
  temps.push(dir);
  return dir;
}

const MS = s => s * 1000;
const NOW = MS(4102000000);
const DAY = MS(86400);
const LATER = MS(4102531200);
// The fixture's meters counted the way the part counts them: tokens in and out together.
const meterOf = m => ({ at: m.at, tokens: m.tokens.in + m.tokens.out, costUsd: m.costUsd });
const COUNTED = SHAPES.meters.reduce((u, m) => usage.countMeter(u, { orbId: m.orb, model: m.model, account: m.account, meter: meterOf(m.meter) }), usage.empty());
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

test('merge keeps the newer observation of each window whichever meter is read first, and drops passed resets by the clock', () => {
  const fresh = [{ key: 'seven_day', used: 0.5, resetsAt: LATER }];
  const stale = [{ key: 'seven_day', used: 0.3, resetsAt: LATER }, { key: 'five_hour', used: 0.9, resetsAt: NOW - 1 }];
  const freshFirst = usage.merge(usage.merge(usage.empty(), 'pat-main', fresh, NOW, 'statusline', NOW - 1000), 'pat-main', stale, NOW, 'statusline', NOW - DAY);
  const staleFirst = usage.merge(usage.merge(usage.empty(), 'pat-main', stale, NOW, 'statusline', NOW - DAY), 'pat-main', fresh, NOW, 'statusline', NOW - 1000);
  for (const u of [freshFirst, staleFirst]) {
    const acc = u.accounts['pat-main'];
    assert.deepEqual(acc.windows, [{ key: 'seven_day', used: 0.5, resetsAt: LATER, at: NOW - 1000 }], 'the day-old 30 percent never replaces the newer 50 percent');
    assert.equal(acc.at, NOW - 1000, 'the account says when its newest data was seen, not when it was read');
  }
  const older = usage.merge(freshFirst, 'pat-main', [{ key: 'seven_day_opus', used: 0.2, resetsAt: LATER }], NOW, 'rate-event', NOW - DAY);
  assert.deepEqual(older.accounts['pat-main'].windows.map(w => [w.key, w.at]), [['seven_day', NOW - 1000], ['seven_day_opus', NOW - DAY]], 'an older window with a new key still shows');
  assert.deepEqual([older.accounts['pat-main'].at, older.accounts['pat-main'].source], [NOW - 1000, 'statusline']);
});

test('countMeter adds only what a meter added since the last one of its start, keeps each account\'s usage apart, and counts a lower counter from 0', () => {
  const orb = 'patpc0a1b_orb1_0a01';
  const count = (u, account, at, tokens, costUsd, start) => usage.countMeter(u, { orbId: orb, model: 'sonnet', account, meter: { at, tokens, costUsd }, start });
  let u = count(usage.empty(), 'pat-main', NOW, 600000, 8);
  u = count(u, 'pat-main', NOW + 10, 900000, 12.5);
  assert.deepEqual(usage.perModel(u, 'pat-main'), { sonnet: { tokens: 900000, costUsd: 12.5 } });
  assert.deepEqual(count(u, 'pat-main', NOW + 10, 950000, 13), u, 'a meter no newer than the last one counted is never counted again');
  // Switch account: the last meter of the start on Main comes in after the switch, then the new start on pat-1 counts from 0.
  const START = NOW + 1000;
  u = count(u, 'pat-1', NOW + 20, 910000, 12.7, START);
  u = count(u, 'pat-1', START + 5, 1500, 0.02, START);
  assert.deepEqual(usage.perModel(u, 'pat-main'), { sonnet: { tokens: 910000, costUsd: 12.7 } }, 'what the orb used on Main stays Main\'s');
  assert.deepEqual(usage.perModel(u, 'pat-1'), { sonnet: { tokens: 1500, costUsd: 0.02 } });
  assert.deepEqual(usage.perModel(u), { sonnet: { tokens: 911500, costUsd: 12.72 } });
  assert.deepEqual([u.orbs[orb].tokens, u.orbs[orb].costUsd, u.orbs[orb].account], [911500, 12.72, 'pat-main'], 'the orb\'s own totals cover both starts, and its account is not moved here');
  // The app starts again: the record read back skips the meter it counted, and a new start with lower counters counts from 0.
  const back = usage.normalize(JSON.parse(JSON.stringify(u)));
  assert.deepEqual(count(back, 'pat-1', START + 5, 1500, 0.02), back);
  const after = count(back, 'pat-1', START + 9000, 400, 0.01);
  assert.deepEqual(usage.perModel(after, 'pat-1'), { sonnet: { tokens: 1900, costUsd: 0.03 } });
  assert.deepEqual(usage.countMeter(back, { orbId: orb, model: 'sonnet', account: 'pat-1', meter: { at: 'soon' } }), back, 'a meter with no time is not counted');
});

test('carryOver adds what the run counted to the record read back, keeps later windows and limits, and each orb as the run has it', () => {
  const orb = 'patpc0a1b_orb1_0a01';
  const quiet = 'patpc0a1b_orb2_0a02';
  let read = usage.merge(usage.empty(), 'pat-1', [{ key: 'seven_day', used: 0.3, resetsAt: LATER }], NOW, 'statusline', NOW - 50);
  read = usage.markOut(read, 'pat-1', 'sonnet', NOW + 5000);
  read = usage.countMeter(read, { orbId: orb, model: 'sonnet', account: 'pat-main', meter: { at: NOW - 900, tokens: 5000, costUsd: 2 }, start: NOW - 1000 });
  read = usage.countMeter(read, { orbId: quiet, model: 'sonnet', account: 'pat-main', meter: { at: NOW - 800, tokens: 40, costUsd: 0 }, start: NOW - 1000 });
  let run = usage.merge(usage.empty(), 'pat-1', [{ key: 'seven_day', used: 0.5, resetsAt: LATER }], NOW, 'statusline', NOW - 10);
  run = usage.markOut(run, 'pat-1', 'sonnet', NOW + 1000);
  run = usage.markOut(run, 'pat-1', 'opus', NOW + 2000);
  run = usage.countMeter(run, { orbId: orb, model: 'sonnet', account: 'pat-1', meter: { at: NOW, tokens: 30, costUsd: 0.25 }, start: NOW - 5 });
  run = { ...run, orbs: { ...run.orbs, [quiet]: { tokens: 0, costUsd: 0, minutes: 3, model: 'sonnet', account: 'pat-1' } } };
  const before = JSON.stringify([read, run]);
  const u = usage.carryOver(read, run, NOW);
  assert.equal(JSON.stringify([read, run]), before, 'neither record is changed');
  assert.deepEqual(usage.perModel(u), { sonnet: { tokens: 5070, costUsd: 2.25 } });
  assert.deepEqual(usage.perModel(u, 'pat-main'), { sonnet: { tokens: 5040, costUsd: 2 } });
  assert.deepEqual(usage.perModel(u, 'pat-1'), { sonnet: { tokens: 30, costUsd: 0.25 } });
  assert.equal(u.accounts['pat-1'].windows[0].used, 0.5, 'the later reading');
  assert.equal(u.accounts['pat-1'].at, NOW - 10);
  assert.deepEqual(u.accounts['pat-1'].out, { sonnet: NOW + 5000, opus: NOW + 2000 }, 'each usage limit until the later time');
  assert.deepEqual([u.orbs[orb].tokens, u.orbs[orb].account, u.orbs[orb].meter.at], [5030, 'pat-1', NOW], 'the run\'s account and last meter');
  assert.deepEqual([u.orbs[quiet].account, u.orbs[quiet].minutes, u.orbs[quiet].meter.at], ['pat-1', 3, NOW - 800], 'with no meter counted in the run, the file\'s last one stays');
  assert.deepEqual(usage.carryOver(read, usage.empty(), NOW), usage.normalize(read), 'an empty run changes nothing');
});

test('perModel gives the counted tokens and cost by model, for one account or for all', () => {
  assert.deepEqual(usage.perModel(COUNTED, 'pat-main'), { fable: { tokens: 2000, costUsd: 0.75 }, sonnet: { tokens: 500, costUsd: 0.1 } });
  assert.deepEqual(usage.perModel(COUNTED), { fable: { tokens: 2000, costUsd: 0.75 }, sonnet: { tokens: 9500, costUsd: 4.1 } });
  assert.deepEqual(usage.perModel(null, 'pat-main'), {});
  assert.deepEqual(usage.normalize(COUNTED), COUNTED, 'the running totals survive a save and a read');
});

test('a usage limit is kept for any models.json id, dashed or starting with a digit', () => {
  for (const model of ['sonnet-1m', '4o', 'claude-fable-5-2', 'fable']) {
    const marked = usage.normalize(usage.markOut(usage.empty(), 'pat-1', model, NOW + 1000));
    assert.equal(usage.isOut(marked, 'pat-1', model, NOW), true, model);
  }
  assert.equal(usage.normalize(usage.markOut(usage.empty(), 'pat-1', 'Bad Model', NOW + 1000)).accounts['pat-1'].out, undefined);
});

test('load reads usage.json, keeps a broken one as usage.json.bad, and blocks saving over one it cannot read or set aside', () => {
  const dir = tempDir('usage-load');
  const file = path.join(dir, 'usage.json');
  assert.deepEqual(usage.load(file), { doc: usage.empty(), blocked: false, problem: '' }, 'a missing file is an empty record');
  fs.writeFileSync(file, JSON.stringify({ v: 1, orbs: { o1: { tokens: 5, costUsd: 0, minutes: 0, model: 'sonnet', account: 'pat-1' } } }));
  assert.equal(usage.load(file).doc.orbs.o1.account, 'pat-1');
  const truncated = '{"v":1,"orbs":{"o1":{"tok';
  fs.writeFileSync(file, truncated);
  const broken = usage.load(file);
  assert.deepEqual([broken.blocked, broken.doc], [false, usage.empty()]);
  assert.equal(broken.problem, 'The usage record could not be read, so it was kept as usage.json.bad and starts again.');
  assert.equal(fs.readFileSync(`${file}.bad`, 'utf8'), truncated);
  assert.ok(!fs.existsSync(file));
  // A broken file that cannot be set aside stays as it is, and nothing may be saved over it.
  fs.writeFileSync(file, '{ broken');
  fs.rmSync(`${file}.bad`);
  fs.mkdirSync(`${file}.bad`);
  fs.writeFileSync(path.join(`${file}.bad`, 'kept.txt'), 'x');
  const stuck = usage.load(file);
  assert.equal(stuck.blocked, true);
  assert.match(stuck.problem, /^The usage record could not be read or set aside \(.+\), so nothing is saved to it until it can be\.$/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
  // A file that cannot be read at all (here a folder in its place) blocks saving too.
  fs.rmSync(file);
  fs.mkdirSync(file);
  const unreadable = usage.load(file);
  assert.equal(unreadable.blocked, true);
  assert.match(unreadable.problem, /^The usage record could not be read \(.+\), so nothing is saved to it until it can be\.$/);
});

test('linesFor shows each window as its own line and each Claude model with its own limit or the sentence that it has none', () => {
  const lines = usage.linesFor(STATUS_WINDOWS, MODELS, usage.perModel(COUNTED, 'pat-main'));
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
  const repo = usage.linesFor(STATUS_WINDOWS, REPO_MODELS, {});
  assert.deepEqual(repo.models.map(m => [m.model, m.say]), [
    ['fable', 'No separate limit is reported for it.'],
    ['opus', 'Its own limit is the Weekly Opus limit, at 100 percent.'],
    ['sonnet', 'Its own limit is the Weekly Sonnet limit, at 30 percent.'],
  ], 'models.json ties the Opus and Sonnet windows to their models through limitKeys');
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
  assert.equal(usage.ranOut([{ key: 'seven_day_opus', used: 1, resetsAt: 0 }], 'opus', REPO_MODELS, NOW), true, 'models.json ties the Opus window to opus');
  assert.equal(usage.ranOut([{ key: 'seven_day_opus', used: 1, resetsAt: 0 }], 'fable', REPO_MODELS, NOW), false, 'with no limitKeys a model window ties to nothing');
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
