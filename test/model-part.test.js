'use strict';
// parts/77-model.js on a fake ctx (MS, 2026-12-16): an open orb's model switched from its chip. Two Claude models on an
// account that has the new one: /model typed into the running Claude Code as a paste then Enter, held while a turn
// runs, while it waits for a key, a picker or a sign-in, or while words wait unsent; confirmed by the status line's meter
// or Claude Code's own "Set model to", and given up after 15 s. Anything else: a restart on the new model with --resume,
// on an account that has it, fresh from the summary when no conversation is found. The orb's records follow the model,
// its colour stays, and the person's own /model is followed too. The terminal functions only record what they were
// asked; everything is in temp folders with made-up people, and nothing starts a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { fakeCtx } = require('../test-support/fake-ctx.js');
const { createDoors } = require('../lib/doors');
const statusPart = require('../parts/20-status.js');
const part = require('../parts/77-model.js');
const { isFullSentence } = require('../lib/copy.js');

const T0 = 1767000000000;
const SESSION = '00000000-0000-4000-8000-0000000000c1';
const PASTE = words => `\x1b[200~${words}\x1b[201~`;
const READY = Object.freeze({ accounts: [{ id: 'pat-main', provider: 'claude', signedIn: true, ready: true }], ollama: { up: true, disk: { 'qwen3.8:27b-q8_0': 29 } }, tools: { claude: 'x' } });
const MAIN = Object.freeze({ id: 'pat-main', label: 'Main', provider: 'claude', slot: '' });
const SECOND = Object.freeze({ id: 'pat-2', label: 'Second', provider: 'claude', slot: 'account-2' });
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

/** The part started on a fake ctx whose terminal functions record what they were asked. clock.now moves by hand. */
function setup({ account = MAIN, next = () => ({ action: 'offer', account: MAIN }), status = false, fetchFn = null } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-ms-part-'));
  temps.push(dataDir);
  const clock = { now: T0 };
  const calls = { typed: [], restart: [], start: [], stop: [], setAccount: [], fetch: [] };
  const ctx = fakeCtx({
    dataDir, SMOKE: false,
    doors: createDoors({ kindOf: s => (s && s.kind) || null, callerOf: s => ({ rec: s && s.rec }) }),
    models: { facts: () => READY },
    accounts: { accountOf: () => account, next: o => next(o), setAccount: (rec, id) => calls.setAccount.push([rec.key, id]) },
    typeWhenReady: (rec, words, o = {}) => { calls.typed.push({ key: rec.key, words, enter: o.enter === true }); return 'typed'; },
    restartTerm: rec => { calls.restart.push({ key: rec.key, id: rec.id, session: rec.session }); rec.startedAt = clock.now; return true; },
    startTerm: (rec, cols, rows) => { calls.start.push({ key: rec.key, id: rec.id, session: rec.session, cols, rows }); rec.term = { write() {} }; rec.startedAt = clock.now; return ''; },
    stopTerm: rec => { calls.stop.push(rec.key); rec.term = null; return true; },
  });
  if (status) statusPart.start(ctx);
  const fetch = async (url, opts = {}) => {
    calls.fetch.push([url, opts.body ? JSON.parse(opts.body) : null]);
    if (typeof fetchFn === 'function') return fetchFn(url);
    return { json: async () => ({ models: [{ name: 'qwen3.8:27b-q8_0' }, { name: 'gemma4:e4b-it-qat' }] }) };
  };
  const api = part.start(ctx, { tickMs: 0, now: () => clock.now, fetch });
  return { ctx, api, calls, clock, dataDir };
}

let seq = 0;
function openOrb(t, { id = 'fable', number = 1, running = true, ready = true } = {}) {
  seq += 1;
  const orbId = `desk1-orb${seq}`, dir = path.join(t.dataDir, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  const names = { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', qwen27: 'Qwen 27B' };
  const rec = { key: `${id}#${seq}`, id, orbId, dir, number, slot: 2, color: '#ed4a78', boardName: `${names[id]} ${number}`, name: '', mode: 'open', session: SESSION,
    term: running ? { write() {} } : null, ready, startedAt: T0 - 60000, grid: { cols: 90, rows: 30 }, win: { isDestroyed: () => false, webContents: { send() {} } } };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}
const door = (t, name, rec, payload) => t.ctx.doors.run(name, payload, { kind: 'orb', rec });
const events = (t, rec) => t.ctx.called('send').filter(a => a[0] === rec && a[1] === 'model').map(a => a[2]);
const lastEvent = (t, rec) => events(t, rec).at(-1);
const meter = (rec, modelId, at) => writeJson(path.join(rec.dir, 'meter.json'), { v: 1, at, model: 'X', modelId, tokens: { in: 1, out: 1 }, costUsd: 0, limits: null });
const statusFile = (rec, state, extra = {}) => writeJson(path.join(rec.dir, 'status.json'), { v: 2, state, waiting: null, options: [], ...extra });

test('orb.models answers the caller\'s own orb: the model it runs, every model in its colour, and why one cannot be picked', async () => {
  const t = setup();
  const rec = openOrb(t);
  const m = await door(t, 'orb.models', rec);
  assert.deepEqual([m.current, m.pending], ['fable', '']);
  const opus = m.items.find(i => i.id === 'opus'), coder = m.items.find(i => i.id === 'coder');
  assert.deepEqual([opus.short, opus.color, opus.on], ['Opus', '#7c3aed', true]);
  assert.equal(coder.on, false);
  assert.ok(isFullSentence(coder.say), coder.say);
  assert.deepEqual(await door(t, 'orb.models', null), { error: 'This window has no orb to switch.' });
});

test('two Claude models on an account that has the new one: /model goes in as a paste then Enter, and the chip shows it on its way', async () => {
  const t = setup();
  statusFile(openOrb(t), 'idle');
  const rec = [...t.ctx.orbs.values()][0];
  const r = await door(t, 'orb.switchModel', rec, { model: 'opus' });
  assert.deepEqual(r, { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' });
  assert.deepEqual(t.calls.typed, [{ key: rec.key, words: PASTE('/model claude-opus-5-5'), enter: true }]);
  assert.equal(rec.id, 'fable', 'its records wait for the switch to be confirmed');
  assert.deepEqual(lastEvent(t, rec), { id: 'fable', short: 'Fable', number: 1, pending: 'opus', pendingShort: 'Opus' });
  assert.equal(t.calls.restart.length, 0, 'nothing restarts');
  assert.equal((await door(t, 'orb.models', rec)).pending, 'opus');
});

test('the status line\'s meter confirms it: the orb\'s model, number and board name follow, its colour stays, and the page and the bus hear it', async () => {
  const t = setup();
  const other = openOrb(t, { id: 'opus', number: 1 });
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  await door(t, 'orb.switchModel', rec, { model: 'opus' });
  meter(rec, 'claude-fable-5-2', T0 + 10);
  t.clock.now = T0 + 500;
  t.api.tick();
  assert.equal(rec.id, 'fable', 'a meter that still names the old model confirms nothing');
  meter(rec, 'claude-opus-5-5', T0 + 800);
  t.clock.now = T0 + 1000;
  t.api.tick();
  assert.deepEqual([rec.id, rec.number, rec.boardName, rec.color, rec.slot], ['opus', 2, 'Opus 2', '#ed4a78', 2]);
  assert.equal(other.number, 1);
  assert.deepEqual(lastEvent(t, rec), { id: 'opus', short: 'Opus', number: 2, pending: '', pendingShort: '', say: 'Now on Opus, in the same chat.', tone: 'on' });
  t.api.tick();
  assert.equal(events(t, rec).length, 2, 'a confirmed switch is said once');
});

test('Claude Code\'s own "Set model to" confirms it as well', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  const heard = [];
  t.ctx.bus.on('status', r => heard.push(r.key));
  await door(t, 'orb.switchModel', rec, { model: 'sonnet' });
  t.ctx.bus.emit('term-data', rec, '\x1b[2m  ⎿  Set model to \x1b[1mclaude-sonnet-');
  assert.equal(rec.id, 'fable');
  t.ctx.bus.emit('term-data', rec, '5-5\x1b[0m\r\n');
  assert.deepEqual([rec.id, rec.boardName], ['sonnet', 'Sonnet 1']);
  assert.deepEqual(heard, [rec.key], 'the home, the main orb and the phone are told once');
});

test('with no confirmation in 15 s the chip goes back and the line says the switch did not take', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  await door(t, 'orb.switchModel', rec, { model: 'opus' });
  t.clock.now = T0 + 14000;
  t.api.tick();
  assert.equal(lastEvent(t, rec).pending, 'opus');
  t.clock.now = T0 + 15000;
  t.api.tick();
  assert.equal(rec.id, 'fable');
  assert.deepEqual(lastEvent(t, rec), { id: 'fable', short: 'Fable', number: 1, pending: '', pendingShort: '', say: 'The switch to Opus did not take. Try again from the chip.', tone: 'bad' });
});

test('a running turn holds the switch, and it is typed once the turn ends; a key or a picker holds it too', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'working');
  assert.deepEqual(await door(t, 'orb.switchModel', rec, { model: 'opus' }), { ok: true, did: 'held', say: 'Switches to Opus when this turn ends.' });
  assert.equal(t.calls.typed.length, 0);
  assert.equal(lastEvent(t, rec).pending, 'opus');
  t.api.tick();
  assert.equal(t.calls.typed.length, 0, 'still working');
  statusFile(rec, 'idle', { waiting: 'keys' });
  t.api.tick();
  assert.equal(t.calls.typed.length, 0, 'a key it waits for holds it');
  statusFile(rec, 'done');
  t.ctx.bus.emit('status', rec, 'done');
  assert.deepEqual(t.calls.typed.map(c => c.words), [PASTE('/model claude-opus-5-5')], 'the turn\'s end types it at once');
  assert.equal(lastEvent(t, rec).say, 'Switching to Opus in the same chat.');
});

test('words waiting unsent in its prompt hold it until the page says they went; a second pick replaces a held one; its own model cancels it', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  const held = await door(t, 'orb.switchModel', rec, { model: 'opus', unsent: true });
  assert.deepEqual(held, { ok: true, did: 'held', say: 'Switches to Opus once the words in its prompt are sent or cleared.' });
  t.api.tick();
  assert.equal(t.calls.typed.length, 0, 'only the page knows when its prompt is clear');
  assert.equal((await door(t, 'orb.switchModel', rec, { model: 'sonnet', unsent: true })).did, 'held');
  assert.equal(lastEvent(t, rec).pending, 'sonnet');
  assert.deepEqual(await door(t, 'orb.switchModel', rec, { model: 'fable' }), { ok: true, did: 'same', say: 'It stays on Fable.' });
  assert.equal(lastEvent(t, rec).pending, '');
  await door(t, 'orb.switchModel', rec, { model: 'opus', unsent: true });
  const r = await door(t, 'orb.switchModel', rec, { model: 'opus', unsent: false });
  assert.equal(r.did, 'typed');
  assert.deepEqual(t.calls.typed.map(c => c.words), [PASTE('/model claude-opus-5-5')]);
  assert.deepEqual(await door(t, 'orb.switchModel', rec, { model: 'opus' }), { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' }, 'a pick of the model on its way types nothing more');
  assert.equal(t.calls.typed.length, 1);
});

test('a local model and a Claude model: a restart on the new model with --resume of its chat, Ollama keeps only what runs, and the new start confirms it', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  const r = await door(t, 'orb.switchModel', rec, { model: 'qwen27' });
  assert.deepEqual(r, { ok: true, did: 'restarted', say: 'Starting again on Qwen 27B with the same chat.' });
  assert.deepEqual(t.calls.restart, [{ key: rec.key, id: 'qwen27', session: SESSION }], 'it starts again on the new model, in its conversation');
  assert.deepEqual([rec.id, rec.boardName], ['qwen27', 'Qwen 27B 1']);
  assert.equal(lastEvent(t, rec).pending, 'qwen27');
  await new Promise(r2 => setTimeout(r2, 20));
  assert.deepEqual(t.calls.fetch.map(c => c[0]), ['http://127.0.0.1:11434/api/ps'], 'Ollama is asked what it has loaded');
  assert.deepEqual(t.calls.fetch.filter(c => /generate$/.test(c[0])), [], 'the model it runs now and the speech tidy-up model stay loaded');
  t.ctx.bus.emit('orb-ready', rec);
  assert.deepEqual(lastEvent(t, rec), { id: 'qwen27', short: 'Qwen 27B', number: 1, pending: '', pendingShort: '', say: 'Now on Qwen 27B, in the same chat.', tone: 'on' });
  const back = await door(t, 'orb.switchModel', rec, { model: 'opus' });
  assert.equal(back.did, 'restarted', 'from a local model back to Claude restarts too');
  await new Promise(r2 => setTimeout(r2, 20));
  assert.deepEqual(t.calls.fetch.filter(c => /generate$/.test(c[0])).map(c => c[1]), [{ model: 'qwen3.8:27b-q8_0', keep_alive: 0 }], 'the local model it left is unloaded');
});

test('an account without the new model moves to the next account that has it, then starts again; with none, nothing changes', async () => {
  const t = setup({ account: SECOND, next: o => (o.model === 'opus' ? { action: 'offer', account: MAIN } : { action: 'wait', account: null }) });
  writeJson(path.join(t.dataDir, 'usage.json'), { v: 1, accounts: { 'pat-2': { at: T0, windows: [{ key: 'seven_day_opus', used: 1, resetsAt: T0 + 3600000 }, { key: 'seven_day_sonnet', used: 1, resetsAt: T0 + 3600000 }] } }, orbs: {} });
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  const menu = await door(t, 'orb.models', rec);
  assert.equal(menu.items.find(i => i.id === 'opus').on, true, 'another account has it');
  assert.deepEqual([menu.items.find(i => i.id === 'sonnet').on, menu.items.find(i => i.id === 'sonnet').say], [false, 'No account on this computer has Sonnet left now.']);
  const r = await door(t, 'orb.switchModel', rec, { model: 'opus' });
  assert.equal(r.did, 'restarted');
  assert.deepEqual(t.calls.setAccount, [[rec.key, 'pat-main']]);
  assert.deepEqual(t.calls.restart.map(c => c.id), ['opus']);
  const none = await door(t, 'orb.switchModel', rec, { model: 'sonnet' });
  assert.deepEqual(none, { ok: false, error: 'No account on this computer has Sonnet left now, so nothing changed.' });
});

test('a resume that finds no conversation starts fresh on the new model from the orb\'s summary', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'idle', { name: 'Estimates: room quantities', done: ['Read the scan.'] });
  await door(t, 'orb.switchModel', rec, { model: 'qwen27' });
  t.ctx.bus.emit('term-data', rec, 'No conversation found with session ID: ' + SESSION + '\r\n');
  rec.term = null;
  t.ctx.bus.emit('term-exit', rec, 1);
  assert.deepEqual(t.calls.start.map(c => [c.id, c.session, c.cols]), [['qwen27', '', 90]]);
  assert.equal(t.calls.typed.length, 1);
  assert.match(t.calls.typed[0].words, /^This chat moved to another account\. Here is where it stood\. The task: Estimates: room quantities\./);
  assert.equal(t.calls.typed[0].enter, true);
  t.ctx.bus.emit('orb-ready', rec);
  assert.equal(lastEvent(t, rec).say, 'Now on Qwen 27B, in a new chat that starts from where the last one stood.');
});

test('an orb whose Claude Code is not running takes the model for its next start, and a refused restart says so', async () => {
  const t = setup();
  const rec = openOrb(t, { running: false });
  assert.deepEqual(await door(t, 'orb.switchModel', rec, { model: 'sonnet' }), { ok: true, did: 'set', say: 'It starts on Sonnet the next time Claude Code starts here.' });
  assert.deepEqual([rec.id, rec.boardName, t.calls.typed.length, t.calls.restart.length], ['sonnet', 'Sonnet 1', 0, 0]);
  assert.deepEqual(lastEvent(t, rec), { id: 'sonnet', short: 'Sonnet', number: 1, pending: '', pendingShort: '' });
  const u = setup();
  u.ctx.restartTerm = r2 => { r2.term = null; return false; };
  const two = openOrb(u);
  statusFile(two, 'idle');
  assert.deepEqual(await door(u, 'orb.switchModel', two, { model: 'qwen27' }), { ok: false, error: 'Claude Code could not start again on Qwen 27B, so press Enter in its terminal to try again.' });
  assert.equal(lastEvent(u, two).pending, '');
});

test('a /model the person types in the terminal is followed once the status line names a model Covort knows', async () => {
  const t = setup();
  const rec = openOrb(t);
  meter(rec, 'claude-sonnet-5-5', T0 - 120000);
  t.api.tick();
  assert.equal(rec.id, 'fable', 'a meter from before this start says nothing');
  meter(rec, 'claude-haiku-9-9', T0);
  t.api.tick();
  assert.equal(rec.id, 'fable', 'a model Covort does not know is not followed');
  meter(rec, 'claude-sonnet-5-5', T0 + 5);
  t.api.tick();
  assert.deepEqual([rec.id, rec.boardName], ['sonnet', 'Sonnet 1']);
  assert.equal(lastEvent(t, rec).say, 'Now on Sonnet, in the same chat.');
});

test('every door refuses what it does not know with one sentence, and a model that cannot run here says why', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'idle');
  for (const bad of [null, 'opus', {}, { model: '' }, { model: 'gpt-9' }, { model: 7 }, { model: 'OPUS' }]) {
    const r = await door(t, 'orb.switchModel', rec, bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(isFullSentence(r.error), r.error);
  }
  assert.deepEqual(await door(t, 'orb.switchModel', rec, { model: 'opus', unsent: 'yes' }), { ok: false, error: 'Say whether words wait unsent in its prompt: true or false.' });
  assert.deepEqual(await door(t, 'orb.switchModel', null, { model: 'opus' }), { ok: false, error: 'This window has no orb to switch.' });
  const off = await door(t, 'orb.switchModel', rec, { model: 'coder' });
  assert.equal(off.ok, false);
  assert.match(off.error, /not on this computer yet/);
  assert.deepEqual(await door(t, 'orb.switchModel', rec, { model: 'fable' }), { ok: true, did: 'same', say: 'It is on Fable already.' });
  assert.equal((await t.ctx.doors.run('orb.switchModel', { model: 'opus' }, { kind: 'hub' })).error, 'The orb.switchModel door is not open to this window.');
  assert.equal(t.calls.typed.length, 0);
});

test('the status part\'s status.json follows the model: the model, the number and a numbered name, its colour kept', async () => {
  const t = setup({ status: true });
  const rec = openOrb(t);
  const beat = () => t.ctx.seams.shownState.at(-1)(rec);
  beat();
  const read = () => JSON.parse(fs.readFileSync(path.join(rec.dir, 'status.json'), 'utf8'));
  assert.deepEqual([read().model, read().name], [{ id: 'fable', name: 'Fable' }, 'Fable 1']);
  await door(t, 'orb.switchModel', rec, { model: 'opus' });
  t.ctx.bus.emit('term-data', rec, 'Set model to claude-opus-5-5\r\n');
  beat();
  assert.deepEqual([read().model, read().number, read().name, read().color], [{ id: 'opus', name: 'Opus' }, 1, 'Opus 1', '#ed4a78']);
});

test('a closed orb forgets its switch, and the part stops with the app', async () => {
  const t = setup();
  const rec = openOrb(t);
  statusFile(rec, 'working');
  await door(t, 'orb.switchModel', rec, { model: 'opus' });
  t.ctx.orbs.delete(rec.key);
  t.ctx.bus.emit('orb-closed', rec);
  t.ctx.bus.emit('status', rec, 'idle');
  assert.equal(t.calls.typed.length, 0);
  t.ctx.bus.emit('quit');
  assert.doesNotThrow(() => t.api.tick());
});
