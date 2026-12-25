'use strict';
// lib/phone-meter.js (TC decision 12, C11): the four facts the phone's status line shows, from the orb's meter.json as
// lib/statusline.js saves it. Live only while Claude Code runs and only for a meter this start reported (its modified
// time at or after the start); a fixed whitelist (model, tokens, effort, context), never money, limits, the model id,
// a path or an account. The orb's folder is found as lib/phone-uploads.js finds it, never from the request. Every
// name, folder and number here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pm = require('../lib/phone-meter.js');
const hookSettings = require('../lib/hook-settings.js');
const configLib = require('../lib/config.js');
const launch = require('../lib/launch.js');

const T0 = 1_700_000_000_000;
const RUN = Object.freeze({ running: true, startedAt: T0, mtimeMs: T0 + 5000, statusLineOn: true });
const METER = Object.freeze({
  v: 1, at: T0 + 4000, model: 'Opus 5.6', modelId: 'claude-opus-5-6', tokens: { in: 150000, out: 1348 }, effort: 'xhigh', contextPct: 15.04,
  costUsd: 0.42, limits: { five_hour: { used_percentage: 12 } },
});
const DATA = path.join(os.tmpdir(), 'aidinal-tc-made-up', 'data');

test('a fresh meter of a running Claude Code gives the four facts and nothing else', () => {
  assert.deepEqual(pm.phoneMeter(METER, RUN), { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
});

test('not running is stopped, whatever the meter says', () => {
  assert.deepEqual(pm.phoneMeter(METER, { ...RUN, running: false }), { v: 1, live: false, why: 'stopped' });
  assert.deepEqual(pm.phoneMeter(null, { ...RUN, running: false, statusLineOn: false }), { v: 1, live: false, why: 'stopped' });
});

test('a meter from before this start, or none at all, is not live: none, or off when Covort\'s status line is off', () => {
  assert.deepEqual(pm.phoneMeter(METER, { ...RUN, mtimeMs: T0 - 1 }), { v: 1, live: false, why: 'none' });
  assert.deepEqual(pm.phoneMeter(METER, { ...RUN, mtimeMs: T0 }), { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 }, 'at the start counts');
  assert.deepEqual(pm.phoneMeter(METER, { ...RUN, startedAt: 0 }), { v: 1, live: false, why: 'none' }, 'a start the shell does not know is never fresh');
  assert.deepEqual(pm.phoneMeter(METER, { ...RUN, mtimeMs: 0 }), { v: 1, live: false, why: 'none' });
  assert.deepEqual(pm.phoneMeter(null, RUN), { v: 1, live: false, why: 'none' });
  assert.deepEqual(pm.phoneMeter(null, { ...RUN, statusLineOn: false }), { v: 1, live: false, why: 'off' });
  assert.deepEqual(pm.phoneMeter(METER, { ...RUN, mtimeMs: T0 - 1, statusLineOn: false }), { v: 1, live: false, why: 'off' });
});

test('an unreadable meter is treated as none (or off): another version, tokens that are not counts, not an object', () => {
  const bad = [{ ...METER, v: 2 }, { ...METER, tokens: { in: -1, out: 0 } }, { ...METER, tokens: { in: 1.5, out: 0 } }, { ...METER, tokens: { in: '5', out: 0 } },
    { ...METER, tokens: null }, 'meter', [METER], 7];
  bad.forEach(m => assert.deepEqual(pm.phoneMeter(m, RUN), { v: 1, live: false, why: 'none' }, JSON.stringify(m)));
  assert.deepEqual(pm.phoneMeter({ ...METER, v: 2 }, { ...RUN, statusLineOn: false }), { v: 1, live: false, why: 'off' });
  assert.deepEqual(pm.phoneMeter(METER, null), { v: 1, live: false, why: 'stopped' }, 'no run at all is not running');
});

test('an old meter without effort or context gives neither; a meter before the first answer gives 0 tokens and no context', () => {
  const { effort, contextPct, ...old } = METER;
  assert.deepEqual(pm.phoneMeter(old, RUN), { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: '', context: null });
  const first = { ...METER, tokens: { in: 0, out: 0 }, contextPct: null };
  assert.deepEqual(pm.phoneMeter(first, RUN), { v: 1, live: true, model: 'Opus 5.6', tokens: 0, effort: 'xhigh', context: null });
});

test('a model Covort runs through Ollama (an id not starting claude-) keeps no effort and no context', () => {
  const local = { ...METER, model: 'qwen3.6:27b', modelId: 'qwen3.6:27b' };
  assert.deepEqual(pm.phoneMeter(local, RUN), { v: 1, live: true, model: 'qwen3.6:27b', tokens: 151348, effort: '', context: null });
  assert.deepEqual(pm.phoneMeter({ ...METER, modelId: '' }, RUN).context, null);
});

test('the model is one plain line of at most 40 characters, and empty when it holds @, a slash, a backslash, a dollar or a secret shape', () => {
  const model = m => pm.phoneMeter({ ...METER, model: m }, RUN).model;
  assert.equal(model('  Opus\n5.6\t(1M context) '), 'Opus 5.6 (1M context)');
  assert.equal(model('Opus\u0007 5.6\u202e'), 'Opus 5.6');
  assert.equal(model('M'.repeat(60)).length, 40);
  ['pat@example.com', 'models/opus', 'C:\\models\\opus', 'Opus $5', `sk-ant-api03-${'a'.repeat(40)}`].forEach(m => assert.equal(model(m), '', m));
  assert.equal(model(42), '');
});

test('tokens are the count the computer\'s footer shows (in plus out), capped at a trillion; effort and context are checked again', () => {
  const live = m => pm.phoneMeter({ ...METER, ...m }, RUN);
  assert.equal(live({ tokens: { in: 1e12, out: 1e12 } }).tokens, 1e12);
  assert.equal(live({ effort: 'X HIGH!' }).effort, '');
  assert.equal(live({ effort: 'max' }).effort, 'max');
  assert.equal(live({ contextPct: 0 }).context, 0);
  assert.equal(live({ contextPct: 0.44 }).context, 0.4);
  assert.equal(live({ contextPct: 999.9 }).context, 999.9);
  assert.equal(live({ contextPct: 1000 }).context, null);
  assert.equal(live({ contextPct: -2 }).context, null);
  assert.equal(live({ contextPct: '15' }).context, null);
});

test('the payload never holds money, limits, the model id, a dollar, an @ or a path', () => {
  const shapes = [pm.phoneMeter(METER, RUN), pm.phoneMeter({ ...METER, model: 'pat@example.com', modelId: 'C:\\pat\\claude' }, RUN), pm.phoneMeter(null, RUN),
    pm.phoneMeter(null, { ...RUN, statusLineOn: false }), pm.phoneMeter(METER, { ...RUN, running: false })];
  for (const p of shapes) {
    const text = JSON.stringify(p);
    ['cost', 'limit', 'modelId', '$', '@', ':\\'].forEach(bad => assert.ok(!text.includes(bad), `${text} holds ${bad}`));
  }
});

// ---------- whether Covort's status line is on ----------

test('statusLineOn is off for statusLine false and for an app folder holding a quote, a dollar, a backtick or a percent', () => {
  const on = cfg => configLib.validate(cfg).config;
  const app = path.join(os.tmpdir(), 'aidinal-tc-made-up', 'Covort app');
  assert.equal(pm.statusLineOn({ ROOT: app, config: on({}) }), true);
  assert.equal(pm.statusLineOn({ ROOT: app, config: on({ orb: { statusLine: false } }) }), false);
  ['"', '$', '`', '%'].forEach(c => assert.equal(pm.statusLineOn({ ROOT: `${app}${c}x`, config: on({}) }), false, c));
  assert.equal(pm.statusLineOn({}), true, 'a context without the app folder or the config counts as on');
  assert.equal(pm.statusLineOn({ config: { orb: null } }), true);
});

test('statusLineOn agrees with the generated settings: a status line exactly when they carry one', () => {
  const base = path.join(os.tmpdir(), 'aidinal-tc-made-up');
  const roots = ['Covort app', 'Covort "app', 'Covort $app', 'Covort `app', 'Covort %app%', 'Covort app (2)'].map(n => path.join(base, n));
  const configs = [{}, { orb: { statusLine: false } }, { orb: { statusLine: true } }].map(c => configLib.validate(c).config);
  for (const root of roots) {
    for (const config of configs) {
      const built = hookSettings.build({ root, tools: { node: process.execPath, powershell: 'powershell.exe' }, config });
      assert.equal(pm.statusLineOn({ ROOT: root, config }), Boolean(built.statusLine), `${root} ${JSON.stringify(config.orb)}`);
    }
  }
});

// ---------- the orb's folder ----------

const hub = { say: () => ({ ok: true }) };
function ctxWith(orbs, more = {}) {
  return { dataDir: DATA, hub: null, orbs: new Map(orbs.map(r => [r.key, r])), ...more };
}

test('meterDirOf: an own orb at its own folder in the data folder, and the main orb\'s folder while there is a main orb', () => {
  const own = { key: 'fable#1', orbId: 'sampc1_estimates', dir: path.join(DATA, 'orbs', 'sampc1_estimates') };
  assert.equal(pm.meterDirOf(ctxWith([own]), 'sampc1_estimates'), path.resolve(own.dir));
  assert.equal(pm.meterDirOf(ctxWith([], { hub }), 'main'), launch.mainOrbDir(DATA));
  assert.equal(pm.meterDirOf(ctxWith([], { hub }), 'main'), path.join(DATA, 'main-orb'));
});

test('meterDirOf refuses any other folder: elsewhere, a sibling orb\'s, relative, a relative data folder, the main orb with no hub, no orb', () => {
  const at = (dir, id = 'sampc1_estimates') => ctxWith([{ key: 'fable#1', orbId: id, dir }]);
  assert.equal(pm.meterDirOf(at(path.join(os.tmpdir(), 'aidinal-tc-made-up', 'elsewhere')), 'sampc1_estimates'), null);
  assert.equal(pm.meterDirOf(at(path.join(DATA, 'orbs', 'sampc2_calendar')), 'sampc1_estimates'), null);
  assert.equal(pm.meterDirOf(at(path.join('orbs', 'sampc1_estimates')), 'sampc1_estimates'), null);
  assert.equal(pm.meterDirOf({ ...at(path.join(DATA, 'orbs', 'sampc1_estimates')), dataDir: 'data' }, 'sampc1_estimates'), null);
  assert.equal(pm.meterDirOf(ctxWith([]), 'main'), null);
  assert.equal(pm.meterDirOf(ctxWith([], { hub: { say: 'no' } }), 'main'), null);
  assert.equal(pm.meterDirOf(ctxWith([]), 'sampc9_none'), null);
  assert.equal(pm.meterDirOf({ dataDir: DATA, orbs: null }, 'sampc1_estimates'), null);
  assert.equal(pm.meterDirOf({}, 'main'), null);
});

// ---------- the reader ----------

function fakeDisk(files) {
  const reads = [];
  return {
    reads,
    statSync: f => { if (!Object.hasOwn(files, f)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return { mtimeMs: files[f].mtimeMs, size: files[f].size }; },
    readJson: (f, fallback) => { reads.push(f); return Object.hasOwn(files, f) ? files[f].json : fallback; },
  };
}

test('the reader reads an orb\'s meter.json again only when its modified time or size changed', () => {
  const dir = path.join(DATA, 'orbs', 'sampc1_estimates');
  const file = path.join(dir, 'meter.json');
  const files = { [file]: { mtimeMs: T0 + 5000, size: 300, json: METER } };
  const disk = fakeDisk(files);
  const reader = pm.createMeterReader(disk);
  const ctx = { ...ctxWith([{ key: 'fable#1', orbId: 'sampc1_estimates', dir }]), ROOT: path.join(os.tmpdir(), 'aidinal-tc-made-up', 'app') };
  const run = { running: true, startedAt: T0 };
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', run), { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
  reader.look(ctx, 'sampc1_estimates', run);
  assert.equal(disk.reads.length, 1, 'the same stamp is not read again');
  files[file] = { ...files[file], mtimeMs: T0 + 9000 };
  reader.look(ctx, 'sampc1_estimates', run);
  assert.equal(disk.reads.length, 2, 'a new time is');
  files[file] = { ...files[file], size: 301, json: { ...METER, contextPct: 16 } };
  assert.equal(reader.look(ctx, 'sampc1_estimates', run).context, 16, 'a new size is');
  assert.equal(disk.reads.length, 3);
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', { running: true, startedAt: T0 + 10000 }), { v: 1, live: false, why: 'none' }, 'older than this start');
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', { running: false, startedAt: T0 }), { v: 1, live: false, why: 'stopped' });
  assert.deepEqual(reader.look(ctx, 'sampc2_other', run), { v: 1, live: false, why: 'none' }, 'an orb that is not yours has nothing');
  assert.deepEqual(reader.look({ ...ctx, config: { orb: { statusLine: false } } }, 'sampc2_other', run), { v: 1, live: false, why: 'off' });
  delete files[file];
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', run), { v: 1, live: false, why: 'none' }, 'a meter that went is none');
});

test('a failed read is never kept, so the next look at the same stamp reads the meter again', () => {
  const dir = path.join(DATA, 'orbs', 'sampc1_estimates');
  const file = path.join(dir, 'meter.json');
  const stamp = { mtimeMs: T0 + 5000, size: 300 };
  const reads = [];
  // the first read fails as a sharing violation or a read racing the status line's rename would, the second does not
  const answers = [null, METER];
  const reader = pm.createMeterReader({
    statSync: f => { if (f !== file) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return { ...stamp }; },
    readJson: (f, fallback) => { reads.push(f); return reads.length <= answers.length && answers[reads.length - 1] !== null ? answers[reads.length - 1] : fallback; },
  });
  const ctx = ctxWith([{ key: 'fable#1', orbId: 'sampc1_estimates', dir }]);
  const run = { running: true, startedAt: T0 };
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', run), { v: 1, live: false, why: 'none' }, 'nothing true to say while the read fails');
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', run), { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 },
    'the same stamp is read again, and the meter on disk shows');
  assert.equal(reads.length, 2);
  reader.look(ctx, 'sampc1_estimates', run);
  assert.equal(reads.length, 2, 'a read that worked is kept for its stamp');
});

test('a meter.json over 64 KB is never read (an orb\'s own Claude Code can write any file into its folder): it counts as no meter', () => {
  const dir = path.join(DATA, 'orbs', 'sampc1_estimates');
  const file = path.join(dir, 'meter.json');
  const files = { [file]: { mtimeMs: T0 + 5000, size: 64 * 1024 + 1, json: METER } };
  const disk = fakeDisk(files);
  const reader = pm.createMeterReader(disk);
  const ctx = ctxWith([{ key: 'fable#1', orbId: 'sampc1_estimates', dir }]);
  const run = { running: true, startedAt: T0 };
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', run), { v: 1, live: false, why: 'none' });
  assert.equal(disk.reads.length, 0, 'not read at all');
  files[file] = { ...files[file], size: 64 * 1024 };
  assert.equal(reader.look(ctx, 'sampc1_estimates', run).live, true, '64 KB is still read');
});

test('a model name of megabytes is cut before it is cleaned, so one look stays quick and still gives at most 40 plain characters', () => {
  const huge = `Opus 5.6 ${'x'.repeat(4 * 1024 * 1024)}`;
  const t = process.hrtime.bigint();
  const got = pm.phoneMeter({ ...METER, model: huge }, RUN);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.equal(got.model, `Opus 5.6 ${'x'.repeat(31)}`);
  assert.ok(ms < 250, `one look took ${ms.toFixed(1)} ms`);
  assert.equal(pm.phoneMeter({ ...METER, model: `${' '.repeat(5000)}Opus 5.6` }, RUN).model, '', 'only the start of the name is looked at');
});

test('the reader works on the real disk with its defaults', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-tc-meter-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const dir = path.join(data, 'orbs', 'sampc1_estimates');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'meter.json'), JSON.stringify(METER));
  const reader = pm.createMeterReader();
  const ctx = { dataDir: data, orbs: new Map([['fable#1', { key: 'fable#1', orbId: 'sampc1_estimates', dir }]]) };
  assert.equal(reader.look(ctx, 'sampc1_estimates', { running: true, startedAt: T0 }).live, true);
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', { running: true, startedAt: Date.now() + 60000 }), { v: 1, live: false, why: 'none' });
  fs.writeFileSync(path.join(dir, 'meter.json'), '{ not json');
  assert.deepEqual(reader.look(ctx, 'sampc1_estimates', { running: true, startedAt: T0 }), { v: 1, live: false, why: 'none' });
});
