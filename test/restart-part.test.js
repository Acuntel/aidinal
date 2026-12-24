'use strict';
// parts/78-restart.js on a fake ctx (PXR, Sam 2026-12-24): Restart all terminals from the main orb's window (its doors)
// and from a paired device (its Settings row through lib/remote-settings.js and lib/remote-policy.js). Every own orb's
// Claude Code and the main orb's restart with --resume of their own chats, one after another through the memory gate;
// a working one waits for its turn to end; one that could not resume is named in Needs you with a way to start it
// again; a teammate's orb is never touched. The terminal functions only record what they were asked; folders are temp
// ones with made-up people, and nothing starts a program.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { fakeCtx } = require('../test-support/fake-ctx.js');
const needsLib = require('../lib/needs.js');
const remoteSettings = require('../lib/remote-settings.js');
const policy = require('../lib/remote-policy.js');
const part = require('../parts/78-restart.js');
const ra = require('../lib/restart-all.js');

const SESSION = '00000000-0000-4000-8000-0000000000a1';
const MODELS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'models.json'), 'utf8'));
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const statusFile = (rec, state, turn = 'none') => writeJson(path.join(rec.dir, 'status.json'), { v: 2, state, waiting: null, options: [], name: '', local: { turn, turnAt: 1, exited: false } });

// The Needs you list as lib/needs.js keeps it, in a temp file, with a stand-in for the models part's own wrap (Yes on
// a model line starts that model), so a press on this part's line is seen never to reach it.
function needsWithModelsWrap(dir, heard) {
  const store = needsLib.createStore({ file: path.join(dir, 'needs.json') });
  const api = { list: () => store.list(), add: l => store.add(l), act: (id, b, w) => store.act(id, b, w), resolveFor: () => [], on: fn => store.on(fn), problem: '' };
  const base = api.act;
  api.act = (id, button, words) => {
    const line = api.list().find(l => l.id === id);
    const r = base(id, button, words);
    if (r.ok && line && line.kind === 'model' && button === 'yes') heard.push(line.id);
    return r;
  };
  return api;
}

function setup({ admit = () => ({ ok: true }), restartOk = () => true, mainFacts = {}, modelsFile = null, peers = [], chats = null } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-pxr-part-'));
  temps.push(dataDir);
  const calls = { restart: [], typed: [], admit: [], mainRestart: 0, mainHow: [], modelsHeard: [], settingsSet: [], chats: [] };
  const main = { running: true, ready: true, startedAt: 1, busy: false, turn: false, taps: {}, chat: '' };
  const ctx = fakeCtx({
    dataDir, ROOT: dataDir, SMOKE: false, cfg: JSON.parse(JSON.stringify(MODELS)), notices: [],
    memory: { admitOrb: rec => { calls.admit.push(rec.key || rec.orbId); calls.asked = [...(calls.asked || []), rec]; return admit(rec); } },
    restartTerm: rec => { calls.restart.push({ key: rec.key, session: rec.session, id: rec.id }); if (!restartOk(rec)) { rec.term = null; return false; } rec.term = { write() {} }; return true; },
    typeWhenReady: (rec, words, o = {}) => { calls.typed.push({ key: rec.key, words, enter: o.enter === true }); return 'queued'; },
    gate: { refusal: () => 'The start check found a problem, so no orb starts.' },
    needs: needsWithModelsWrap(dataDir, calls.modelsHeard),
    mail: { peers: () => peers },
    orbModels: { menu: rec => ({ current: rec.id, pending: '', items: MODELS.models.map(m => ({ id: m.id, short: m.name })) }) },
    hub: {
      restartTerm: how => { calls.mainRestart += 1; calls.mainHow.push(how); main.startedAt = clock.now; main.ready = false; return { ok: true, started: true }; },
      termState: () => ({ running: main.running, ready: main.ready, startedAt: main.startedAt }), chatId: () => main.chat,
      facts: () => ({ busy: main.busy, running: main.turn, waiting: null, exited: false, ...mainFacts }),
      termTap: () => ({ on: (name, fn) => { main.taps[name] = fn; return () => {}; } }),
    },
    ...(chats ? { accounts: { hasChat: (rec, id) => { calls.chats.push([rec ? rec.key : null, id]); return chats(rec, id); } } } : {}),
    settingsApi: {
      sections: () => [{ id: 'look', title: 'Look', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', value: 0.4, min: 0, max: 1.2, step: 0.05 }] }],
      set: async (key, value) => { calls.settingsSet.push([key, value]); return {}; },
      commands: () => ({ groups: [] }),
    },
  });
  ctx.notice = line => ctx.notices.push(line);
  const clock = { now: 1767000000000 };
  const api = part.start(ctx, { tickMs: 0, now: () => clock.now, ...(modelsFile ? { modelsFile } : {}) });
  return { ctx, api, calls, clock, main, dataDir };
}

let seq = 0;
function openOrb(t, { id = 'fable', number = 1, running = true, working = false } = {}) {
  seq += 1;
  const orbId = `desk1-orb${seq}`, dir = path.join(t.dataDir, 'orbs', orbId);
  const names = { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', qwen27: 'Qwen 27B' };
  const rec = { key: `${id}#${seq}`, id, orbId, dir, number, boardName: `${names[id]} ${number}`, name: '', session: SESSION, held: null,
    term: running ? { write() {} } : null, ready: true, grid: { cols: 90, rows: 30 }, win: { isDestroyed: () => false } };
  statusFile(rec, working ? 'working' : 'idle', working ? 'running' : 'none');
  t.ctx.orbs.set(rec.key, rec);
  return rec;
}
const hubDoor = (t, name, payload) => t.ctx.doors.run(name, payload, { kind: 'hub' });
const myLines = t => t.ctx.needs.list().filter(l => l.data && l.data.restartAll === true);

test('the main orb\'s window asks first with the count, then idle orbs restart with their own chats, one after another', async () => {
  const t = setup();
  const a = openOrb(t), b = openOrb(t, { id: 'qwen27' });
  t.main.running = false;
  const plan = await hubDoor(t, 'restart.plan');
  assert.equal(plan.total, 2);
  assert.equal(plan.say, 'Restart all 2 terminals? Each one resumes where it was.');
  assert.deepEqual(plan.items.map(i => i.color), ['#e2620e', '#0e9e90'], 'each in its model\'s colour, as these have none of their own');
  const r = await hubDoor(t, 'restart.run');
  assert.equal(r.ok, true);
  assert.deepEqual(t.calls.restart, [{ key: a.key, session: SESSION, id: 'fable' }], 'its own chat, by its resume id; one at a time');
  t.ctx.bus.emit('orb-ready', a);
  assert.deepEqual(t.calls.restart.map(c => c.key), [a.key, b.key], 'a local-model orb restarts too');
  t.ctx.bus.emit('orb-ready', b);
  const v = await hubDoor(t, 'restart.state');
  assert.equal(v.say, 'Restarted 2 of 2.');
  const told = t.ctx.called('send').filter(c => c[0] === 'hub' && c[1] === 'restart');
  assert.ok(told.length >= 3, 'the main orb\'s window hears each step');
  assert.equal(told.at(-1)[2].say, 'Restarted 2 of 2.');
});

test('the doors answer only the main orb\'s own window', async () => {
  const t = setup();
  openOrb(t);
  for (const name of ['restart.plan', 'restart.run', 'restart.state']) {
    const r = await t.ctx.doors.run(name, {}, { kind: 'orb' });
    assert.match(r.error, /not open to this window/, name);
  }
  assert.deepEqual(t.calls.restart, []);
});

test('a working orb waits for its turn to end, and its own line says so', () => {
  const t = setup();
  t.main.running = false;
  const busy = openOrb(t, { working: true }), idle = openOrb(t, { id: 'sonnet' });
  t.api.run();
  assert.deepEqual(t.calls.restart.map(c => c.key), [idle.key]);
  const chip = t.ctx.called('send').filter(c => c[0] === busy && c[1] === 'model').map(c => c[2]);
  assert.equal(chip.length, 1);
  assert.equal(chip[0].say, 'Restarts when this turn ends.');
  assert.equal(chip[0].id, 'fable', 'the chip keeps its model');
  t.ctx.bus.emit('orb-ready', idle);
  assert.match(t.api.view().say, /Fable 1 restarts when this turn ends\./);
  statusFile(busy, 'idle', 'none');
  t.ctx.bus.emit('status', busy, 'idle');
  assert.deepEqual(t.calls.restart.map(c => c.key), [idle.key, busy.key], 'its turn ended, so it restarts');
});

test('an orb whose resume fails is named in Needs you, and Start again begins a new chat from where it stood', () => {
  const t = setup();
  t.main.running = false;
  const rec = openOrb(t);
  t.api.run();
  t.ctx.bus.emit('term-data', rec, 'No conversation found with session ID: 00000000-0000-4000-8000-0000000000a1');
  rec.term = null;
  t.ctx.bus.emit('term-exit', rec, 1);
  const lines = myLines(t);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'Fable 1 could not resume its chat. Start it again?');
  assert.equal(lines[0].orb, rec.orbId);
  assert.deepEqual(lines[0].buttons, ['start-again', 'no']);
  assert.equal(t.api.view().say, 'Restarted 0 of 1. Fable 1 is in Needs you.');
  const pressed = t.ctx.needs.act(lines[0].id, 'start-again');
  assert.equal(pressed.ok, true);
  assert.deepEqual(t.calls.modelsHeard, [], 'the press never reaches the models part as a model line');
  assert.equal(t.calls.restart.at(-1).session, '', 'a new chat, as the old one was not found');
  assert.equal(t.calls.typed.length, 0, 'no work in its status, so nothing is typed for the person');
  assert.equal(myLines(t).length, 0, 'the line leaves');
});

test('an orb whose chat was never saved starts fresh and is counted as restarted, never named as one that could not resume', () => {
  const saved = new Set(['00000000-0000-4000-8000-0000000000a9']);
  const t = setup({ chats: (rec, id) => saved.has(id) });
  t.main.running = false;
  const opened = openOrb(t), kept = openOrb(t, { id: 'opus' });
  kept.session = '00000000-0000-4000-8000-0000000000a9';
  writeJson(path.join(opened.dir, 'status.json'), { v: 2, state: 'idle', waiting: null, options: [], name: 'Estimates', doing: '', done: [], local: { turn: 'none', turnAt: 1, exited: false } });
  t.api.run();
  assert.deepEqual(t.calls.chats[0], [opened.key, SESSION], 'its account\'s Claude Code folder is asked for the chat');
  assert.deepEqual(t.calls.restart[0], { key: opened.key, session: '', id: 'fable' }, 'opened but never prompted: a fresh start, as --resume would find nothing');
  assert.equal(opened.session, '');
  assert.deepEqual(t.calls.typed, [], 'nothing in its status to carry, so nothing is typed');
  t.ctx.bus.emit('orb-ready', opened);
  assert.deepEqual(t.calls.restart[1], { key: kept.key, session: kept.session, id: 'opus' }, 'a saved chat is resumed');
  t.ctx.bus.emit('orb-ready', kept);
  assert.equal(t.api.view().say, 'Restarted 2 of 2.');
  assert.deepEqual(myLines(t), [], 'no line in Needs you for an orb that had nothing to lose');

  const busy = setup({ chats: () => false });
  busy.main.running = false;
  const worked = openOrb(busy);
  writeJson(path.join(worked.dir, 'status.json'), { v: 2, state: 'done', waiting: null, options: [], name: 'Price book import', doing: 'Reading the price list', done: ['Read the file'],
    local: { turn: 'none', turnAt: 1, exited: false } });
  busy.api.run();
  assert.equal(busy.calls.restart[0].session, '');
  assert.equal(busy.calls.typed.length, 1, 'work its status shows is carried into the new chat in plain words');
  assert.equal(busy.calls.typed[0].enter, true);
});

test('the main orb with no saved chat restarts fresh, and is told nothing about a lost chat', () => {
  const t = setup({ chats: () => false });
  t.main.chat = SESSION;
  t.api.run();
  assert.deepEqual(t.calls.chats, [[null, SESSION]], 'the main orb\'s account is asked');
  assert.deepEqual(t.calls.mainHow, [{ fresh: true }], 'a fresh start, as its resume would fail');
  t.main.ready = true;
  t.api.tick();
  assert.equal(t.api.view().say, 'Restarted 1 of 1.');
  assert.deepEqual(myLines(t), []);
  assert.deepEqual(t.ctx.notices.filter(n => /resume|chat/.test(n)), [], 'and no notice of a lost chat');
  const kept = setup({ chats: () => true });
  kept.main.chat = SESSION;
  kept.api.run();
  assert.deepEqual(kept.calls.mainHow, [{ fresh: false }], 'a saved chat is resumed');
  const none = setup({ chats: () => false });
  none.api.run();
  assert.deepEqual([none.calls.chats, none.calls.mainHow], [[], [{ fresh: false }]], 'no chat id at all: nothing to ask, and its restart resumes nothing');
});

test('a refused restart is named with why, and Start again resumes it; No only puts the line away', () => {
  let ok = false;
  const t = setup({ restartOk: () => ok });
  t.main.running = false;
  const rec = openOrb(t);
  t.api.run();
  const [line] = myLines(t);
  assert.equal(line.text, 'Fable 1 could not start again. Start it again?');
  assert.equal(line.detail, 'The start check found a problem, so no orb starts.');
  ok = true;
  t.ctx.needs.act(line.id, 'start-again');
  assert.deepEqual(t.calls.restart.map(c => c.session), [SESSION, SESSION], 'Start again resumes its chat');
  rec.term = null;
  t.ctx.bus.emit('term-exit', rec, 1);
  const [ended] = myLines(t);
  assert.equal(ended.text, 'Fable 1 could not start again. Start it again?');
  const before = t.calls.restart.length;
  assert.equal(t.ctx.needs.act(ended.id, 'no').ok, true);
  assert.equal(t.calls.restart.length, before);
  assert.equal(myLines(t).length, 0);
});

test('teammates\' orbs are never touched: only this computer\'s orbs and its main orb count', () => {
  const peers = [{ person: 'pat', online: true, orbs: [{ id: 'peer1-orb1', name: 'Pat Fable', workspace: 'team' }] }];
  const t = setup({ peers });
  const rec = openOrb(t);
  const plan = t.api.plan();
  assert.equal(plan.total, 2);
  assert.deepEqual(plan.items.map(i => i.key), [rec.key, 'main']);
  assert.equal(plan.items[1].color, '#ff8a1f', 'the main orb in its orange');
  t.api.run();
  t.ctx.bus.emit('orb-ready', rec);
  assert.ok(t.calls.restart.every(c => c.key === rec.key));
  assert.equal(t.calls.mainRestart, 1);
});

test('the main orb resumes through its own restart, and is counted once its chat is back', () => {
  const t = setup();
  t.api.run();
  assert.equal(t.calls.mainRestart, 1);
  assert.equal(t.calls.admit[0], 'main', 'the main orb goes through the memory gate too');
  t.api.tick();
  assert.equal(t.api.view().done, 0);
  t.main.ready = true;
  t.api.tick();
  assert.equal(t.api.view().say, 'Restarted 1 of 1.');
  const lost = setup();
  lost.api.run();
  lost.main.taps.started({ startedAt: 2 });
  lost.main.ready = true;
  lost.api.tick();
  const [line] = myLines(lost);
  assert.equal(line.text, 'The main orb could not resume its chat, so it started a new one.');
  assert.deepEqual(line.buttons, ['dismiss']);
});

test('a working main orb waits for its turn to end', () => {
  const t = setup();
  t.main.turn = true;
  t.api.run();
  assert.equal(t.calls.mainRestart, 0);
  t.main.turn = false;
  t.ctx.bus.emit('main-orb');
  assert.equal(t.calls.mainRestart, 1);
});

test('the memory gate is respected: nothing restarts while it says no, and the orbs go once it admits them', () => {
  let open = false;
  const t = setup({ admit: () => (open ? { ok: true } : { ok: false, say: 'Waiting for free memory: 2.0 GB free.' }) });
  t.main.running = false;
  const a = openOrb(t), b = openOrb(t);
  t.api.run();
  assert.deepEqual(t.calls.restart, []);
  assert.equal(t.api.view().items[0].say, 'Waiting for free memory: 2.0 GB free.');
  t.api.tick();
  assert.deepEqual(t.calls.admit, [a.key, a.key], 'only the first in line asks');
  open = true;
  t.api.tick();
  assert.deepEqual(t.calls.restart.map(c => c.key), [a.key]);
  t.ctx.bus.emit('orb-ready', a);
  assert.deepEqual(t.calls.restart.map(c => c.key), [a.key, b.key]);
});

test('a paired device runs it from Settings, asked first, and only on this computer\'s own orbs', async () => {
  const peers = [{ person: 'pat', online: true, orbs: [{ id: 'peer1-orb1', name: 'Pat Fable', workspace: 'team' }] }];
  const t = setup({ peers });
  t.main.running = false;
  const rec = openOrb(t);
  const view = remoteSettings.view(await t.ctx.settingsApi.sections(), { group: 'preferences', home: t.dataDir });
  assert.deepEqual(view.sections.map(s => s.id), ['terminals', 'look'], 'first in Preferences');
  const row = view.sections[0].rows[0];
  assert.equal(row.key, 'terminals.restartAll');
  assert.equal(row.kind, 'button');
  assert.equal(row.remote, 'yes');
  assert.equal(row.value, 'Restart all');
  assert.equal(row.confirm, 'Restart 1 terminal? It resumes where it was.', 'the confirm carries the count');
  const o = { api: t.ctx.settingsApi, key: row.key, value: true, home: t.dataDir, waitMs: 2000 };
  const asked = await remoteSettings.set(o);
  assert.equal(asked.status, 409);
  assert.equal(asked.body.confirm, row.confirm);
  assert.deepEqual(t.calls.restart, [], 'nothing before yes');
  const went = await remoteSettings.set({ ...o, confirm: true });
  assert.equal(went.status, 200);
  assert.deepEqual(t.calls.restart.map(c => c.key), [rec.key], 'own orbs only');
  const busy = went.body.row;
  assert.equal(busy.value, 'Restarting');
  assert.equal(busy.disabled, true);
  assert.equal(busy.note, 'Restarted 0 of 1.');
  const wrong = await remoteSettings.set({ ...o, value: 'all', confirm: true });
  assert.equal(wrong.status, 400);
  assert.deepEqual(t.calls.settingsSet, [], 'its own row never reaches the settings model');
  const other = await t.ctx.settingsApi.set('look.jiggle', 0.5);
  assert.deepEqual(other, {});
  assert.deepEqual(t.calls.settingsSet, [['look.jiggle', 0.5]], 'every other row goes on as it was');
});

test('with no terminal running the row is off and says why, and the run is refused with that sentence', async () => {
  const t = setup();
  t.main.running = false;
  const [s] = await t.ctx.settingsApi.sections();
  assert.equal(s.rows[0].disabled, true);
  assert.equal(s.rows[0].note, ra.SAY.none);
  await assert.rejects(t.ctx.settingsApi.set('terminals.restartAll', true), new RegExp(ra.SAY.none));
  const r = await hubDoor(t, 'restart.run');
  assert.equal(r.ok, false);
  assert.equal(r.error, ra.SAY.none);
});

test('the remote policy decides the row, its confirm from the row when it is a sentence', () => {
  const d = policy.decide({ key: 'terminals.restartAll', kind: 'button', value: 'Restart all', confirm: 'Restart all 3 terminals? Each one resumes where it was.' });
  assert.equal(d.remote, 'yes');
  assert.equal(d.confirm, 'Restart all 3 terminals? Each one resumes where it was.');
  assert.equal(policy.decide({ key: 'terminals.restartAll', kind: 'button', value: 'x', confirm: 'not a sentence\u0007' }).confirm, policy.SAY.restartAll);
  assert.equal(policy.decide({ key: 'terminals.restartAll', kind: 'toggle', value: true }).remote, 'read');
  assert.equal(policy.decide({ key: 'phone.remove.d1', kind: 'button', value: 'Remove', confirm: 'Ignored here.' }).confirm, policy.SAY.confirmRemove, 'another row never sets its own confirm');
});

test('models.json is read again before a run, so an Opus orb comes back on the model the file names now', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-pxr-models-')), 'models.json');
  temps.push(path.dirname(file));
  const next = JSON.parse(JSON.stringify(MODELS));
  next.models = next.models.map(m => (m.id === 'opus' ? { ...m, model: 'claude-opus-5-6', full: 'Claude Opus 5.6' } : m));
  writeJson(file, next);
  const t = setup({ modelsFile: file });
  t.main.running = false;
  openOrb(t, { id: 'opus' });
  t.api.run();
  const opus = t.ctx.cfg.models.find(m => m.id === 'opus');
  assert.equal(opus.model, 'claude-opus-5-6');
  assert.equal(t.ctx.cfg.models.length, MODELS.models.length);
  writeJson(file, { models: [{ id: 'Bad Id', model: '--evil', kind: 'claude' }] });
  const bad = setup({ modelsFile: file });
  bad.main.running = false;
  openOrb(bad);
  bad.api.run();
  assert.deepEqual(bad.ctx.cfg.models, MODELS.models, 'a file that is not right changes nothing');
  assert.ok(bad.ctx.notices.some(n => /models\.json/.test(n)));
});

test('an orb closed during the run leaves it, and the part stops its timer on quit', () => {
  const t = setup();
  t.main.running = false;
  const a = openOrb(t), b = openOrb(t);
  t.api.run();
  t.ctx.orbs.delete(b.key);
  t.ctx.bus.emit('orb-closed', b);
  t.ctx.bus.emit('orb-ready', a);
  assert.equal(t.api.view().say, 'Restarted 1 of 1.');
  let stopped = 0;
  const ctx = fakeCtx({ dataDir: t.dataDir, ROOT: t.dataDir, cfg: JSON.parse(JSON.stringify(MODELS)), hub: t.ctx.hub, settingsApi: null, needs: null });
  part.start(ctx, { tickMs: 5, every: () => 7, stop: h => { stopped = h; } });
  ctx.bus.emit('quit');
  assert.equal(stopped, 7);
});

test('a message going in, or words waiting in an orb\'s prompt, hold its restart; the gate hears the first ask', () => {
  const t = setup({ admit: () => ({ ok: true }) });
  t.main.running = false;
  const typing = openOrb(t), drafted = openOrb(t, { id: 'sonnet' });
  typing.typing = true;
  t.ctx.unsentIn = rec => rec === drafted;
  t.api.run();
  assert.deepEqual(t.calls.restart, [], 'neither goes');
  const says = t.api.view().items.map(i => i.say);
  assert.deepEqual(says, ['Restarts when this turn ends.', 'Restarts once the words in its prompt are sent or cleared.']);
  typing.typing = false;
  t.api.tick();
  assert.deepEqual(t.calls.restart.map(c => c.key), [typing.key]);
  assert.deepEqual(t.calls.asked.at(-1), { key: typing.key, orbId: typing.orbId, held: { at: t.clock.now } }, 'its own place in the gate\'s line');
  t.ctx.bus.emit('orb-ready', typing);
  t.ctx.unsentIn = () => false;
  t.api.tick();
  assert.deepEqual(t.calls.restart.map(c => c.key), [typing.key, drafted.key]);
});
