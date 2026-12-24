'use strict';
// parts/30-accounts.js on a fake ctx with the real status part before it, as main.js starts them, and accounts.ps1. A
// usage limit becomes an account line (or a switch and a line saying so when switching by itself is on), Switch account
// restarts the orb on the slot with --resume once and starts fresh from the summary when no conversation is found, a
// slot that needs a first start opens in Terminal with the person, usage reads come from meter files, and nothing runs
// claude -p. Everything is in temp folders with made-up people; no window opens and no program starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

const { fakeCtx } = require('../test-support/fake-ctx.js');
const { createDoors } = require('../lib/doors');
const configLib = require('../lib/config');
const launch = require('../lib/launch');
const settingsModel = require('../lib/settings-model');
const statusPart = require('../parts/20-status.js');
const part = require('../parts/30-accounts.js');

const ROOT = path.join(__dirname, '..');
const SESSION = '00000000-0000-4000-8000-000000000013';
const FUTURE_S = 4102444800;
const DAY_MS = 86400000;
const MODS = Object.freeze({ fakeCtx, createDoors, configLib, launch, settingsModel, statusPart, part });
// The person already said the sign-in in account-1 is theirs; nobody said anything about account-2 yet.
const MINE = Object.freeze({ v: 1, accounts: [{ id: 'pat-1', label: 'Account 1', provider: 'claude', slot: 'account-1', owner: 'pat', pooled: false }] });
const LEE_1 = Object.freeze({ id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee', ownerName: 'Lee', workspace: 'shop' });
const MOVED = 'Sonnet ran out on Main, so it moved to Account 1 with the same model.';
const temps = [];
const quits = [];
test.after(() => {
  for (const quit of quits) quit();
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
});
function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p13-${label}-`));
  temps.push(dir);
  return dir;
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

/** A made-up home: .claude with a shared chat, a ready .claude.json, and two slots, account-1 signed in and account-2 not. */
function madeUpHome(root, work, { trusted = true } = {}) {
  const home = path.join(root, 'home');
  const homeClaude = path.join(home, '.claude');
  const key = work.replace(/[^A-Za-z0-9]/g, '-');
  fs.mkdirSync(path.join(homeClaude, 'projects', key), { recursive: true });
  fs.mkdirSync(path.join(homeClaude, 'skills'));
  fs.writeFileSync(path.join(homeClaude, 'projects', key, `${SESSION}.jsonl`), '{}\n');
  fs.writeFileSync(path.join(homeClaude, 'settings.json'), JSON.stringify({ env: { MADE_UP: '1' } }));
  const projects = trusted ? { [work.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } : {};
  writeJson(path.join(home, '.claude.json'), { hasCompletedOnboarding: true, theme: 'dark', oauthAccount: { accountUuid: 'made-up', emailAddress: 'pat@example.com' }, projects });
  const slotsDir = path.join(home, '.claude-accounts');
  fs.mkdirSync(path.join(slotsDir, 'account-1'), { recursive: true });
  fs.writeFileSync(path.join(slotsDir, 'account-1', '.credentials.json'), '{}');
  fs.mkdirSync(path.join(slotsDir, 'account-2'));
  return { home, homeClaude, homeJson: path.join(home, '.claude.json'), slotsDir };
}

function fakeWin() {
  const calls = [];
  return {
    calls, sent: channel => calls.filter(c => c[0] === 'send' && c[1] === channel),
    isDestroyed: () => false, isMinimized: () => false, show() { calls.push(['show']); }, focus() { calls.push(['focus']); }, restore() {},
    webContents: { send: (...args) => { calls.push(['send', ...args]); }, isDestroyed: () => false },
  };
}

/**
 * Both parts started on a fake ctx whose terminal functions only record what they were asked. seed is accounts.json
 * as it is before the start (null for none); before(dataDir) can put other files there first.
 */
function setup({ auto = false, space = 'shop', trusted = true, seed = MINE, before = null, mods = MODS } = {}) {
  const root = tempDir('part');
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const h = madeUpHome(root, work, { trusted });
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  if (seed) writeJson(path.join(dataDir, 'accounts.json'), seed);
  if (before) before(dataDir);
  const config = { ...mods.configLib.validate({}).config, person: { id: 'pat', name: 'Pat', color: '' }, computer: 'patpc0a1b', space, workdir: work,
    accounts: { switchAutomatically: auto, slotsDir: h.slotsDir } };
  const calls = { start: [], stop: [], restart: [], typed: [], writes: [] };
  const term = () => ({ write: s => { calls.writes.push(s); }, kill() {}, resize() {} });
  // As in main.js, a start notes when it began, so a meter written before it belongs to the start before.
  const begin = rec => { rec.term = term(); rec.startedAt = Date.now(); };
  let ctx = null;
  const envNow = rec => mods.launch.envFrom(ctx.seams.orbEnv, rec, line => ctx.problems.push(line));
  ctx = mods.fakeCtx({
    dataDir, config, workdir: work,
    doors: mods.createDoors({ kindOf: s => (s && s.kind) || null, callerOf: s => ({ rec: s && s.rec }) }),
    startTerm: rec => { calls.start.push({ key: rec.key, session: rec.session, env: envNow(rec) }); begin(rec); return ''; },
    stopTerm: rec => { calls.stop.push(rec.key); const had = Boolean(rec.term); rec.term = null; return had; },
    restartTerm: rec => { calls.restart.push({ key: rec.key, session: rec.session, env: envNow(rec) }); begin(rec); rec.triedResume = false; return true; },
    typeWhenReady: (rec, words, opts = {}) => { calls.typed.push({ key: rec.key, words, enter: opts.enter === true }); return 'queued'; },
    setConfig: next => { ctx.config = mods.configLib.validate(next).config; ctx.bus.emit('config', ctx.config); },
  });
  mods.statusPart.start(ctx);
  const api = mods.part.start(ctx, { home: h.home, homeClaude: h.homeClaude, homeJson: h.homeJson, tickMs: 0 });
  quits.push(() => ctx.bus.emit('quit'));
  return { ctx, api, calls, work, root, ...h };
}

let seq = 0;
function openOrb(t, { id = 'sonnet', session = SESSION, orbId = '' } = {}) {
  seq += 1;
  const oid = orbId || `patpc0a1b_orb${seq}_0a0${seq % 10}`;
  const dir = path.join(t.ctx.dataDir, 'orbs', oid);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { key: `${id}#${seq}`, id, orbId: oid, dir, boardName: 'Sonnet', mode: 'small', win: fakeWin(), term: { write() {} }, ready: true, name: '', session, grid: { cols: 100, rows: 30 } };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}
const hookLine = (rec, line) => fs.appendFileSync(path.join(rec.dir, 'events.jsonl'), JSON.stringify({ t: Date.now(), ...line }) + '\n');
const accountLines = (t, rec) => t.ctx.needs.list().filter(l => l.kind === 'account' && l.orb === rec.orbId);
const meterAt = (rec, at, { tokens = 0, costUsd = 0, limits = null } = {}) =>
  writeJson(path.join(rec.dir, 'meter.json'), { v: 1, at, model: 'Sonnet', modelId: 'claude-sonnet-5-5', tokens: { in: tokens, out: 0 }, costUsd, limits });
const weekAt = used => ({ seven_day: { used_percentage: used, resets_at: FUTURE_S + 86400 } });
const peerFile = (t, pooled) => writeJson(path.join(t.ctx.dataDir, 'peer-accounts.json'), { v: 1, at: Date.now(), pooled });
const accountsRows = (t, model = settingsModel.of(t.ctx)) => model.sections().find(s => s.id === 'accounts').rows;
/** Lee pools lee-1 in the shop workspace and signed in to it once here, in account-2. */
function leeLinked(t) {
  peerFile(t, [LEE_1]);
  t.ctx.accounts.link(LEE_1, 'account-2');
  fs.writeFileSync(path.join(t.slotsDir, 'account-2', '.credentials.json'), '{}');
  t.api.refresh();
}

test('a usage limit adds an account line with Switch account and Wait, naming the next ready account', () => {
  const t = setup();
  const rec = openOrb(t);
  assert.equal(rec.keep.account, 'pat-main', 'a new orb runs on Main, kept in rec.keep');
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
  t.api.tick();
  const [line] = accountLines(t, rec);
  assert.ok(line, 'an account line');
  assert.deepEqual(line.buttons, ['switch-account', 'wait']);
  assert.equal(line.text, 'The Main account ran out for Sonnet, and Account 1 still has it.');
  assert.deepEqual([line.data.account, line.data.from, line.data.model], ['pat-1', 'pat-main', 'sonnet']);
  assert.deepEqual(t.calls.restart, [], 'nothing switches before the person says so');
  t.api.tick();
  assert.equal(accountLines(t, rec).length, 1, 'the same limit is one line');
  assert.ok(t.ctx.needs.act(line.id, 'wait').ok);
  assert.deepEqual(accountLines(t, rec), []);
  assert.deepEqual(t.calls.restart, []);
});

test('Switch account restarts the orb on the slot with --resume once, and the slot keeps the person\'s settings', () => {
  const t = setup();
  const rec = openOrb(t);
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
  t.api.tick();
  const [line] = accountLines(t, rec);
  const r = t.ctx.needs.act(line.id, 'switch-account');
  assert.equal(r.ok, true);
  assert.equal(r.did, 'resumed');
  const slot = path.join(t.slotsDir, 'account-1');
  assert.equal(t.calls.restart.length, 1);
  assert.equal(t.calls.restart[0].session, SESSION, 'restartTerm keeps the session, so launch adds --resume once');
  assert.equal(t.calls.restart[0].env.CLAUDE_CONFIG_DIR, slot);
  assert.equal(rec.keep.account, 'pat-1');
  assert.equal(fs.readFileSync(path.join(slot, 'settings.json'), 'utf8'), fs.readFileSync(path.join(t.homeClaude, 'settings.json'), 'utf8'));
  assert.ok(fs.lstatSync(path.join(slot, 'projects')).isSymbolicLink(), 'the chat is reached through the shared projects folder');
  assert.equal(readJson(path.join(slot, '.claude.json')).oauthAccount, undefined, 'the sign-in is never copied');
  assert.deepEqual(t.ctx.called('send').filter(a => a[0] === rec && a[1] === 'account').map(a => a[2].id), ['pat-1'], 'the orb page hears its new account');
  assert.equal(readJson(path.join(t.ctx.dataDir, 'usage.json')).orbs[rec.orbId].account, 'pat-1', 'the orb keeps its account across restarts');
  // The orb is ready on the slot: the switch is done, and an exit later starts nothing.
  t.ctx.bus.emit('orb-ready', rec);
  assert.deepEqual(t.calls.typed, [], 'a switch the person chose types nothing into the resumed chat');
  t.ctx.bus.emit('term-data', rec, 'No conversation found with session ID: x');
  t.ctx.bus.emit('term-exit', rec, 1);
  assert.deepEqual(t.calls.start, []);
});

test('a resume that finds no conversation starts fresh and types the summary only through typeWhenReady', () => {
  const t = setup();
  const rec = openOrb(t);
  writeJson(path.join(rec.dir, 'status.json'), { v: 2, name: 'Price list update', doing: 'Checking the totals', done: ['Changed three prices'], step: null });
  const did = t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec });
  return did.then(answer => {
    assert.deepEqual(answer, { ok: true, did: 'resumed', account: 'pat-1' });
    t.ctx.bus.emit('term-data', rec, '\r\nNo conversation found with session ID: ' + SESSION + '\r\n');
    t.ctx.bus.emit('term-exit', rec, 1);
    assert.equal(t.calls.start.length, 1);
    assert.equal(t.calls.start[0].session, '', 'the fresh start has no --resume');
    assert.equal(t.calls.start[0].env.CLAUDE_CONFIG_DIR, path.join(t.slotsDir, 'account-1'));
    assert.equal(t.calls.typed.length, 1);
    assert.equal(t.calls.typed[0].enter, true);
    assert.match(t.calls.typed[0].words, /^This chat moved to another account\. .*Price list update.*Changed three prices/);
    assert.deepEqual(t.calls.writes, [], 'nothing is written into the terminal before session.json; typeWhenReady waits for it');
  });
});

test('with switching by itself on, a usage limit moves the orb, says so in its own line, and the resumed chat carries on once', () => {
  const t = setup({ auto: true });
  const rec = openOrb(t);
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit', t: 1000 });
  t.api.tick();
  assert.equal(t.calls.restart.length, 1);
  assert.equal(t.calls.restart[0].env.CLAUDE_CONFIG_DIR, path.join(t.slotsDir, 'account-1'));
  assert.equal(rec.keep.account, 'pat-1');
  const [line] = accountLines(t, rec);
  assert.deepEqual([line.text, line.buttons, line.data.moved], [MOVED, ['dismiss'], true]);
  assert.ok(!t.ctx.notices.includes(MOVED), 'a line in Needs you, not a notice');
  assert.deepEqual(t.calls.typed, [], 'nothing is typed before the resumed chat is ready');
  t.ctx.bus.emit('orb-ready', rec);
  assert.deepEqual(t.calls.typed, [{ key: rec.key, words: 'Continue where you left off.', enter: true }]);
  t.ctx.bus.emit('orb-ready', rec);
  assert.equal(t.calls.typed.length, 1, 'only once');
});

test('each move by itself is its own line in Needs you, even when its words are the same as an earlier one', () => {
  const t = setup({ auto: true });
  const rec = openOrb(t);
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit', t: 1000 });
  t.api.tick();
  t.api.setAccount(rec, 'pat-main');
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit', t: 2000 });
  t.api.tick();
  assert.equal(t.calls.restart.length, 2);
  assert.deepEqual(accountLines(t, rec).map(l => l.text), [MOVED, MOVED]);
});

test('with something still running in the orb, switching by itself becomes an offer that says the switch stops it', () => {
  const t = setup({ auto: true });
  const rec = openOrb(t);
  writeJson(path.join(rec.dir, 'status.json'), { v: 2, name: '', done: [], doing: '', step: null, sats: { agents: { running: 0, done: 1 }, shells: { running: 1, done: 0 } } });
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
  t.api.tick();
  assert.deepEqual([t.calls.restart, t.calls.stop], [[], []], 'nothing running was stopped');
  assert.equal(rec.keep.account, 'pat-main');
  const [line] = accountLines(t, rec);
  assert.deepEqual(line.buttons, ['switch-account', 'wait']);
  assert.equal(line.text, 'The Main account ran out for Sonnet, and Account 1 still has it.');
  assert.equal(line.detail, 'Switching restarts the orb and stops what still runs in it: 1 shell.');
});

test('picking the account an orb is already on changes nothing and restarts nothing', async () => {
  const t = setup();
  const rec = openOrb(t);
  assert.deepEqual(await t.ctx.doors.run('orb.switchAccount', { account: 'pat-main' }, { kind: 'orb', rec }), { ok: true, did: 'same', account: 'pat-main' });
  assert.deepEqual([t.calls.restart, t.calls.start, t.calls.stop, t.calls.typed], [[], [], [], []]);
  assert.deepEqual(t.ctx.called('send').filter(a => a[0] === rec && a[1] === 'account'), [], 'the orb page hears of no change');
});

test('switching an orb with no chat yet starts it on the new account and types nothing', async () => {
  const t = setup();
  const rec = openOrb(t, { session: '' });
  assert.deepEqual(await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec }), { ok: true, did: 'fresh', account: 'pat-1' });
  assert.equal(t.calls.start.length, 1);
  assert.equal(t.calls.start[0].env.CLAUDE_CONFIG_DIR, path.join(t.slotsDir, 'account-1'));
  assert.deepEqual(t.calls.typed, [], 'no prompt the person never wrote');
});

test('switching a new orb that has its session but no chat yet types nothing, though the status part named it after its model', async () => {
  const t = setup();
  const started = '00000000-0000-4000-8000-0000000000a1';   // from its SessionStart; no transcript before the first prompt
  const rec = openOrb(t, { session: started });
  hookLine(rec, { e: 'session', session: started, source: 'startup' });
  t.ctx.bus.emit('orb-ready', rec);
  assert.equal(readJson(path.join(rec.dir, 'status.json')).name, 'Sonnet', 'the status part names the new orb after its model');
  assert.deepEqual(await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec }), { ok: true, did: 'fresh', account: 'pat-1' });
  assert.equal(t.calls.start.length, 1);
  assert.equal(t.calls.start[0].env.CLAUDE_CONFIG_DIR, path.join(t.slotsDir, 'account-1'));
  assert.deepEqual(t.calls.typed, [], 'no prompt the person never wrote');
});

test('with no account left the orb waits, and a later finished turn ends the limit', () => {
  const t = setup({ auto: true });
  fs.rmSync(path.join(t.slotsDir, 'account-1', '.credentials.json'));
  t.api.refresh();
  const rec = openOrb(t);
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
  t.api.tick();
  const [line] = accountLines(t, rec);
  assert.equal(line.text, 'No other account has Sonnet left, so this orb waits for its own to reset.');
  assert.deepEqual(line.buttons, ['wait']);
  assert.deepEqual(t.calls.restart, []);
  hookLine(rec, { e: 'stop', session: SESSION });
  t.api.tick();
  assert.equal(readJson(path.join(t.ctx.dataDir, 'usage.json')).accounts['pat-main'].out, undefined);
});

test('a slot that needs a first start gets a line that opens it in Terminal with the person', async () => {
  const t = setup({ trusted: false });
  const rec = openOrb(t);
  const answer = await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec });
  assert.deepEqual(answer, { ok: false, say: 'Account 1 needs one first start in Terminal, so a line in Needs you opens it with you.' });
  const [line] = accountLines(t, rec);
  assert.deepEqual(line.buttons, ['open-orb']);
  assert.equal(line.text, 'Account 1 needs one first start in Terminal before this orb can use it.');
  assert.deepEqual(t.calls.restart, []);
  const r = t.ctx.needs.act(line.id, 'open-orb');
  assert.equal(r.ok, true);
  assert.equal(t.calls.restart.length, 1, 'the orb starts on the slot');
  assert.equal(t.calls.restart[0].env.CLAUDE_CONFIG_DIR, path.join(t.slotsDir, 'account-1'));
  assert.deepEqual(t.ctx.called('flipToTerminal'), [[rec]], 'the orb opens to its terminal for the person, through the shell\'s own flip');
});

test('orbEnv gives Main nothing and a slot its CLAUDE_CONFIG_DIR, mirrored before the start', () => {
  const t = setup();
  const rec = openOrb(t);
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), {});
  t.api.setAccount(rec, 'pat-1');
  const slot = path.join(t.slotsDir, 'account-1');
  fs.writeFileSync(path.join(t.homeClaude, 'settings.json'), JSON.stringify({ env: { CHANGED: '2' } }));
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), { CLAUDE_CONFIG_DIR: slot });
  assert.equal(fs.readFileSync(path.join(slot, 'settings.json'), 'utf8'), JSON.stringify({ env: { CHANGED: '2' } }), 'copied again before each launch');
  assert.equal(readJson(path.join(slot, '.claude.json')).hasCompletedOnboarding, true);
});

test('ctx.usage reads windows and per-model lines from the meter files, and /api/usage needs nothing run', async () => {
  const t = setup();
  const rec = openOrb(t);
  writeJson(path.join(rec.dir, 'meter.json'), { v: 1, at: Date.now(), model: 'Sonnet', modelId: 'claude-sonnet-5-5', tokens: { in: 100, out: 50 }, costUsd: 0.02,
    limits: { five_hour: { used_percentage: 12, resets_at: FUTURE_S }, seven_day: { used_percentage: 44, resets_at: FUTURE_S + 86400 } } });
  t.api.tick();
  const u = t.ctx.usage.read({ orb: rec.orbId });
  assert.deepEqual(u.week, { used: 0.44, resets: (FUTURE_S + 86400) * 1000 });
  assert.deepEqual(u.account, { id: 'pat-main', label: 'Main', tag: 'Yours' });
  assert.deepEqual(u.windows.map(w => w.key), ['five_hour', 'seven_day']);
  assert.equal(u.models.find(m => m.model === 'sonnet').tokens, 150);
  assert.equal(u.models.find(m => m.model === 'fable').say, 'No separate limit is reported for it.');
  assert.deepEqual(u.orb, { tokens: 150, costUsd: 0.02, minutes: 0, model: 'sonnet', account: 'pat-main' });
  assert.ok(u.at > 0);
  const saved = readJson(path.join(t.ctx.dataDir, 'usage.json'));
  assert.equal(saved.accounts['pat-main'].source, 'statusline');
  assert.equal(saved.accounts['pat-main'].signedIn, true);
  assert.deepEqual(await t.ctx.doors.run('orb.usage', null, { kind: 'orb', rec }), u);
  assert.equal(t.ctx.usage.read({}).account.id, 'pat-main', 'with no orb named, the main account');
});

test('tokens and cost stay with the account each start ran on, across a switch, and a restart of the app counts nothing twice', async () => {
  const t = setup();
  const rec = openOrb(t);
  rec.startedAt = Date.now() - 60000;
  meterAt(rec, rec.startedAt + 1000, { tokens: 1500, costUsd: 0.5 });
  t.api.tick();
  await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec });
  // The start on Main wrote one more meter as it stopped, read only after the switch; then the start on the slot.
  meterAt(rec, rec.startedAt - 1, { tokens: 1600, costUsd: 0.6 });
  t.api.tick();
  meterAt(rec, rec.startedAt + 10, { tokens: 300, costUsd: 0.1 });
  t.api.tick();
  const file = path.join(t.ctx.dataDir, 'usage.json');
  const saved = readJson(file);
  assert.deepEqual(saved.accounts['pat-main'].models, { sonnet: { tokens: 1600, costUsd: 0.6 } }, 'what the orb used on Main stays Main\'s');
  assert.deepEqual(saved.accounts['pat-1'].models, { sonnet: { tokens: 300, costUsd: 0.1 } });
  assert.deepEqual(saved.models, { sonnet: { tokens: 1900, costUsd: 0.7 } });
  assert.deepEqual(t.ctx.usage.read({ orb: rec.orbId }).orb, { tokens: 1900, costUsd: 0.7, minutes: 0, model: 'sonnet', account: 'pat-1' });
  assert.equal(t.ctx.usage.read({ orb: rec.orbId }).models.find(m => m.model === 'sonnet').tokens, 300, 'the slot\'s lines count only what ran on it');
  // The app starts again with the same records, and reads the same last meter: nothing is counted twice.
  const again = setup({ before: dataDir => fs.copyFileSync(file, path.join(dataDir, 'usage.json')) });
  const back = openOrb(again, { orbId: rec.orbId });
  writeJson(path.join(back.dir, 'meter.json'), readJson(path.join(rec.dir, 'meter.json')));
  again.api.tick();
  assert.deepEqual(readJson(path.join(again.ctx.dataDir, 'usage.json')).models, { sonnet: { tokens: 1900, costUsd: 0.7 } });
});

test('of two orbs on one account, the newer meter gives the window, whichever is read first', () => {
  for (const newerFirst of [true, false]) {
    const t = setup();
    const a = openOrb(t), b = openOrb(t);
    const now = Date.now();
    meterAt(newerFirst ? a : b, now - 1000, { limits: weekAt(50) });
    meterAt(newerFirst ? b : a, now - DAY_MS, { limits: weekAt(30) });
    t.api.tick();
    const u = t.ctx.usage.read({ orb: a.orbId });
    assert.equal(u.week.used, 0.5, `newer meter read ${newerFirst ? 'first' : 'last'}`);
    assert.equal(u.at, now - 1000, 'when the newest reading was seen, not when it was read');
  }
});

test('a usage record that cannot be read is set aside as usage.json.bad with one notice, or never written over until it can be read', () => {
  const truncated = '{"v":1,"orbs":{"o1":{"tok';
  const t = setup({ before: dataDir => fs.writeFileSync(path.join(dataDir, 'usage.json'), truncated) });
  assert.ok(t.ctx.notices.includes('The usage record could not be read, so it was kept as usage.json.bad and starts again.'), t.ctx.notices.join(' | '));
  assert.equal(fs.readFileSync(path.join(t.ctx.dataDir, 'usage.json.bad'), 'utf8'), truncated);
  const rec = openOrb(t);
  meterAt(rec, Date.now(), { tokens: 10 });
  t.api.tick();
  assert.equal(readJson(path.join(t.ctx.dataDir, 'usage.json')).orbs[rec.orbId].tokens, 10);
  // A record that cannot be read at all (here a folder in its place) is never written over, and is read again later.
  const held = setup({ before: dataDir => fs.mkdirSync(path.join(dataDir, 'usage.json')) });
  const file = path.join(held.ctx.dataDir, 'usage.json');
  const told = () => held.ctx.notices.filter(n => n.startsWith('The usage record'));
  assert.equal(told().length, 1);
  assert.match(told()[0], /^The usage record could not be read \(.+\), so nothing is saved to it until it can be\.$/);
  const orb = openOrb(held);
  meterAt(orb, Date.now() - 5000, { tokens: 10, limits: weekAt(20) });
  held.api.tick();
  assert.ok(fs.statSync(file).isDirectory(), 'nothing was written in its place');
  fs.rmSync(file, { recursive: true });
  writeJson(file, { v: 1, accounts: {}, models: { sonnet: { tokens: 5000, costUsd: 2 } }, orbs: {} });
  meterAt(orb, Date.now(), { tokens: 30, limits: weekAt(25) });
  held.api.tick();
  const back = readJson(file);
  assert.deepEqual(back.models, { sonnet: { tokens: 5030, costUsd: 2 } }, 'the record read back is kept, and the orb\'s meter counts on it once');
  assert.equal(back.accounts['pat-main'].windows.find(w => w.key === 'seven_day').used, 0.25, 'with the newer window this run saw');
  assert.equal(told().length, 1, 'one notice');
});

test('once the usage record can be read again, what this run counted meanwhile is added to it, and an orb keeps the account it moved to', async () => {
  const held = setup({ before: dataDir => fs.mkdirSync(path.join(dataDir, 'usage.json')) });
  const file = path.join(held.ctx.dataDir, 'usage.json');
  const orb = openOrb(held);
  // A meter from before this run may be counted in the record that cannot be read yet, so it waits.
  meterAt(orb, Date.now() - DAY_MS, { tokens: 900 });
  held.api.tick();
  meterAt(orb, Date.now(), { tokens: 10 });
  held.api.tick();
  assert.equal((await held.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec: orb })).did, 'resumed');
  fs.rmSync(file, { recursive: true });
  writeJson(file, { v: 1, accounts: {}, models: { sonnet: { tokens: 5000, costUsd: 2 } }, orbs: {} });
  meterAt(orb, Date.now(), { tokens: 30, limits: weekAt(25) });
  held.api.tick();
  const back = readJson(file);
  assert.deepEqual(back.models, { sonnet: { tokens: 5040, costUsd: 2 } }, 'the 10 counted meanwhile and the 30 of the start on the slot, and never the 900 again');
  assert.deepEqual(back.accounts['pat-main'].models, { sonnet: { tokens: 10, costUsd: 0 } });
  assert.deepEqual(back.accounts['pat-1'].models, { sonnet: { tokens: 30, costUsd: 0 } });
  assert.equal(back.orbs[orb.orbId].account, 'pat-1', 'the account the orb moved to while the record could not be read');
  assert.equal(back.accounts['pat-1'].windows.find(w => w.key === 'seven_day').used, 0.25);
  assert.equal(held.ctx.accounts.accountOf(orb).id, 'pat-1');
});

test('the doors give an orb its menu and switch it, and the main orb its menu; other windows are refused', async () => {
  const t = setup();
  const rec = openOrb(t);
  const menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.equal(menu.current, 'pat-main');
  assert.deepEqual(menu.items.map(i => [i.id, i.tag, i.on]), [['pat-main', 'Yours', true], ['pat-1', 'Yours', true], ['pat-2', 'New sign-in', false]]);
  assert.equal((await t.ctx.doors.run('hub.accounts', null, { kind: 'hub' })).current, 'pat-main');
  assert.match((await t.ctx.doors.run('orb.accounts', null, { kind: 'settings' })).error, /not open to this window/);
  assert.match((await t.ctx.doors.run('orb.switchAccount', { account: 'nobody' }, { kind: 'orb', rec })).error, /There is no account called nobody\./);
  assert.match((await t.ctx.doors.run('orb.switchAccount', { account: 'pat-2' }, { kind: 'orb', rec })).error, /signed out/);
  rec.term = null;
  assert.deepEqual(await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec }), { ok: true, did: 'set', account: 'pat-1' }, 'an orb that is not running starts on it next time');
  assert.deepEqual(t.calls.restart, []);
  assert.equal(t.ctx.accounts.accountOf(rec).id, 'pat-1');
});

test('the Accounts settings section has order 50 and saves through ctx.setConfig; pooling writes accounts.json', async () => {
  const t = setup();
  const model = settingsModel.of(t.ctx);
  const sections = model.sections();
  const ids = sections.map(s => s.id);
  assert.ok(ids.includes('accounts'));
  const section = sections.find(s => s.id === 'accounts');
  assert.equal(section.title, 'Accounts');
  const keys = section.rows.map(r => r.key);
  assert.deepEqual(keys.slice(0, 2), ['accounts.switchAutomatically', 'accounts.slotsDir']);
  assert.ok(keys.includes('accounts.pool.a_pat_1'), 'inside a workspace each own account can be pooled');
  await model.set('accounts.switchAutomatically', true);
  assert.equal(t.ctx.config.accounts.switchAutomatically, true);
  await model.set('accounts.pool.a_pat_1', true);
  assert.equal(readJson(path.join(t.ctx.dataDir, 'accounts.json')).accounts.find(a => a.id === 'pat-1').pooled, true);
  assert.deepEqual(t.ctx.accounts.publishable(), [{ id: 'pat-1', label: 'Account 1', provider: 'claude' }]);
  const personal = setup({ space: 'personal' });
  assert.ok(!settingsModel.of(personal.ctx).sections().find(s => s.id === 'accounts').rows.some(r => r.key.startsWith('accounts.pool.')), 'no pooling outside a workspace');
});

test('a teammate\'s pooled account from peer-accounts.json, in the shape the workspace part writes, shows in the menu once linked to a slot here', async () => {
  const t = setup();
  peerFile(t, [LEE_1, { ...LEE_1, id: 'lee-7', label: 'Lee Other', workspace: 'other' }]);
  t.api.refresh();
  const rec = openOrb(t);
  let menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.deepEqual(menu.items.filter(i => i.group === 'pooled').map(i => [i.id, i.tag, i.on]), [['lee-1', 'Pooled, from Lee', false]], 'only what Lee pools in this space');
  t.ctx.accounts.link(LEE_1, 'account-2');
  fs.writeFileSync(path.join(t.slotsDir, 'account-2', '.credentials.json'), '{}');
  t.api.refresh();
  menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.deepEqual(menu.items.map(i => [i.id, i.tag, i.on]), [['pat-main', 'Yours', true], ['pat-1', 'Yours', true], ['lee-1', 'Pooled, from Lee', true]]);
});

test('an orb on a teammate\'s account that is no longer pooled starts on Main and says so', () => {
  const t = setup();
  leeLinked(t);
  const rec = openOrb(t);
  t.api.setAccount(rec, 'lee-1');
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), { CLAUDE_CONFIG_DIR: path.join(t.slotsDir, 'account-2') });
  peerFile(t, []);
  t.api.refresh();
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), {});
  assert.equal(rec.keep.account, 'pat-main');
  assert.ok(t.ctx.notices.includes('Sonnet starts on Main, since Lee Max is no longer pooled for you on this computer.'), t.ctx.notices.join(' | '));
});

test('a slot that cannot be used is said in a notice and the orb starts on Main, never through a throw', () => {
  const codex = { id: 'pat-9', label: 'Codex', provider: 'openai', slot: 'openai-1', owner: 'pat', pooled: false };
  const t = setup({ seed: { v: 1, accounts: [codex] } });
  const rec = openOrb(t);
  t.api.setAccount(rec, 'pat-9');
  const problems = [];
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec, line => problems.push(line)), {});
  assert.deepEqual(problems, [], 'nothing was thrown');
  assert.ok(t.ctx.notices.includes('Sonnet starts on Main, since Codex could not be used (The account Codex is not a Claude account).'), t.ctx.notices.join(' | '));
});

test('the main orb starts on a teammate\'s account only while it is pooled for you in the space in use, and its tag never says Yours', async () => {
  const t = setup();
  leeLinked(t);
  t.ctx.hub = { account: () => 'lee-1' };
  assert.deepEqual(t.ctx.accounts.envFor('lee-1'), { CLAUDE_CONFIG_DIR: path.join(t.slotsDir, 'account-2') });
  let hub = await t.ctx.doors.run('hub.accounts', null, { kind: 'hub' });
  assert.deepEqual([hub.current, hub.usage.account.tag], ['lee-1', 'Pooled, from Lee']);
  const rec = openOrb(t);
  t.api.setAccount(rec, 'lee-1');
  peerFile(t, []);
  t.api.refresh();
  assert.deepEqual(t.ctx.accounts.envFor('lee-1'), {});
  assert.ok(t.ctx.notices.includes('The main orb starts on Main, since Lee Max is no longer pooled for you on this computer.'), t.ctx.notices.join(' | '));
  hub = await t.ctx.doors.run('hub.accounts', null, { kind: 'hub' });
  assert.deepEqual([hub.current, hub.usage.account.id, hub.usage.account.tag], ['pat-main', 'pat-main', 'Yours']);
  assert.equal(t.ctx.usage.read({ orb: rec.orbId }).account.tag, 'From Lee', 'an orb still running on it says whose it is');
  // Pooled again, but the person now works in the personal space.
  peerFile(t, [LEE_1]);
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  assert.deepEqual(t.ctx.accounts.envFor('lee-1'), {});
  assert.equal((await t.ctx.doors.run('hub.accounts', null, { kind: 'hub' })).current, 'pat-main');
});

test('an orb keeps the pooled accounts of the space it opened in, and an orb opened later gets the space in use then', async () => {
  const t = setup();
  leeLinked(t);
  const rec = openOrb(t);
  t.api.setAccount(rec, 'lee-1');
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), { CLAUDE_CONFIG_DIR: path.join(t.slotsDir, 'account-2') });
  assert.equal(rec.keep.account, 'lee-1');
  const menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.deepEqual(menu.items.filter(i => i.group === 'pooled').map(i => [i.id, i.on]), [['lee-1', true]]);
  const later = openOrb(t);
  assert.deepEqual((await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec: later })).items.filter(i => i.group === 'pooled'), []);
  assert.match((await t.ctx.doors.run('orb.switchAccount', { account: 'lee-1' }, { kind: 'orb', rec: later })).error, /not in the account menu/);
});

test('a sign-in found in a slot is off until the person says in Settings whose it is: theirs, or a teammate\'s pooled account', async () => {
  const t = setup({ seed: null });
  const model = settingsModel.of(t.ctx);
  const keys = () => accountsRows(t, model).map(r => r.key);
  assert.deepEqual(t.ctx.accounts.menu().map(i => [i.id, i.tag, i.on]), [['pat-main', 'Yours', true], ['pat-1', 'New sign-in', false], ['pat-2', 'New sign-in', false]]);
  assert.ok(keys().includes('accounts.whose.account_1') && keys().includes('accounts.whose.account_2'), keys().join(' '));
  assert.ok(!keys().some(k => k === 'accounts.pool.a_pat_1' || k === 'accounts.slot.a_pat_1'), 'no pooling until it is said whose it is');
  assert.deepEqual(t.ctx.accounts.publishable(), []);
  const rec = openOrb(t);
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
  t.api.tick();
  assert.equal(accountLines(t, rec)[0].text, 'No other account has Sonnet left, so this orb waits for its own to reset.', 'a new sign-in is never offered');
  await model.set('accounts.whose.account_1', 'mine');
  assert.deepEqual(t.ctx.accounts.menu().filter(i => i.id === 'pat-1').map(i => [i.tag, i.on]), [['Yours', true]]);
  assert.equal(readJson(path.join(t.ctx.dataDir, 'accounts.json')).accounts.find(a => a.id === 'pat-1').found, undefined);
  assert.ok(keys().includes('accounts.pool.a_pat_1') && !keys().includes('accounts.whose.account_1'));
  // account-2 is where Lee signed in once for the account Lee pools in this workspace.
  peerFile(t, [LEE_1]);
  t.api.refresh();
  const whose = accountsRows(t, model).find(r => r.key === 'accounts.whose.account_2');
  assert.deepEqual(whose.options.map(o => [o.value, o.label]), [['mine', 'Mine'], ['link:lee-1', 'Lee Max, from Lee']]);
  await model.set('accounts.whose.account_2', 'link:lee-1');
  fs.writeFileSync(path.join(t.slotsDir, 'account-2', '.credentials.json'), '{}');
  t.api.refresh();
  assert.deepEqual(t.ctx.accounts.menu().map(i => [i.id, i.tag, i.on]), [['pat-main', 'Yours', true], ['pat-1', 'Yours', true], ['lee-1', 'Pooled, from Lee', true]]);
});

test('a pooled account with the longest label and owner name still shows in the whose choice, its option cut to fit', () => {
  const t = setup({ seed: null });
  peerFile(t, [{ ...LEE_1, label: 'L'.repeat(40), ownerName: 'N'.repeat(40) }]);
  t.api.refresh();
  const whose = accountsRows(t).find(r => r.key === 'accounts.whose.account_2');
  assert.ok(whose, `the row is shown: ${t.ctx.problems.join(' | ')}`);
  const option = whose.options.find(o => o.value === 'link:lee-1');
  assert.ok(option.label.length <= 80 && option.label.startsWith(`${'L'.repeat(40)}, from N`), option.label);
});

test('when the person\'s id changes, the accounts on this computer stay theirs, with the same ids', () => {
  const t = setup();
  const rec = openOrb(t);
  t.api.setAccount(rec, 'pat-1');
  t.ctx.setConfig({ ...t.ctx.config, person: { ...t.ctx.config.person, id: 'kim' } });
  assert.deepEqual(t.ctx.accounts.menu().map(i => [i.id, i.owner, i.tag]), [['pat-main', 'kim', 'Yours'], ['pat-1', 'kim', 'Yours'], ['pat-2', 'kim', 'New sign-in']]);
  assert.deepEqual(readJson(path.join(t.ctx.dataDir, 'accounts.json')).accounts.map(a => [a.id, a.owner]), [['pat-main', 'kim'], ['pat-1', 'kim'], ['pat-2', 'kim']]);
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), { CLAUDE_CONFIG_DIR: path.join(t.slotsDir, 'account-1') }, 'the orb keeps its account');
});

test('an account list that cannot be read is never written over, and is read again at each look, keeping what changed meanwhile', async () => {
  const t = setup({ seed: null, before: dataDir => fs.mkdirSync(path.join(dataDir, 'accounts.json')) });
  const file = path.join(t.ctx.dataDir, 'accounts.json');
  const told = () => t.ctx.notices.filter(n => n.startsWith('The account list'));
  assert.equal(told().length, 1);
  assert.match(told()[0], /^The account list could not be read \(.+\), so nothing is saved to it until it can be\.$/);
  // Changes the person makes meanwhile are kept, and made again on the list once it can be read, as Needs you does.
  t.ctx.accounts.setPooled('pat-main', true);
  await settingsModel.of(t.ctx).set('accounts.whose.account_2', 'mine');
  t.api.refresh();
  assert.ok(fs.statSync(file).isDirectory(), 'nothing was written in its place');
  fs.rmSync(file, { recursive: true });
  writeJson(file, { v: 1, accounts: [{ id: 'pat-1', label: 'Pat Max', provider: 'claude', slot: 'account-1', owner: 'pat', pooled: true }] });
  t.api.refresh();
  assert.deepEqual(t.ctx.accounts.menu().map(i => [i.id, i.label, i.tag]), [['pat-main', 'Main', 'Yours, pooled'], ['pat-1', 'Pat Max', 'Yours, pooled'], ['pat-2', 'Account 2', 'Yours']]);
  const saved = readJson(file).accounts;
  assert.deepEqual(saved.map(a => [a.id, a.pooled, a.found]), [['pat-main', true, undefined], ['pat-1', true, undefined], ['pat-2', false, undefined]], 'once it could be read, the list is kept, with the changes, and saved again');
  assert.equal(told().length, 1);
});

test('with the slots folder moved by the setting, Settings and a signed-out slot give the full sign-in command with -SlotsDir', () => {
  const t = setup({ seed: { v: 1, accounts: [...MINE.accounts, { id: 'pat-2', label: 'Account 2', provider: 'claude', slot: 'account-2', owner: 'pat', pooled: false }] } });
  const say = () => accountsRows(t).find(r => r.key === 'accounts.slotsDir').say;
  assert.equal(say(), `Each extra account signs in once in its own folder here. Run accounts.ps1 signin -SlotsDir "${t.slotsDir}" to make one.`);
  assert.equal(t.ctx.accounts.menu().find(i => i.id === 'pat-2').say, `This account is signed out on this computer. Sign in to it again with accounts.ps1 signin 2 -SlotsDir "${t.slotsDir}".`);
  t.ctx.setConfig({ ...t.ctx.config, accounts: { ...t.ctx.config.accounts, slotsDir: '' } });
  assert.equal(say(), 'Each extra account signs in once in its own folder here. Run accounts.ps1 signin to make one.');
  assert.equal(t.ctx.accounts.menu().find(i => i.id === 'pat-2').say, 'This account is signed out on this computer. Sign in to it again with accounts.ps1 signin 2.');
});

// Every module of the app loads again after the replacements below, so a function a module takes out of child_process
// as it loads (lib/paths.js takes execFileSync) is the replacement too. The modules loaded before come back afterwards.
function withFreshModules(fn) {
  const appFile = f => f.startsWith(ROOT + path.sep) && !f.includes(`${path.sep}node_modules${path.sep}`) && f !== __filename;
  const before = Object.fromEntries(Object.keys(require.cache).filter(appFile).map(f => [f, require.cache[f]]));
  Object.keys(before).forEach(f => { delete require.cache[f]; });
  try {
    return fn({
      fakeCtx: require('../test-support/fake-ctx.js').fakeCtx, createDoors: require('../lib/doors').createDoors, configLib: require('../lib/config'),
      launch: require('../lib/launch'), settingsModel: require('../lib/settings-model'), statusPart: require('../parts/20-status.js'),
      part: require('../parts/30-accounts.js'), paths: require('../lib/paths'),
    });
  } finally {
    Object.keys(require.cache).filter(appFile).forEach(f => { delete require.cache[f]; });
    Object.assign(require.cache, before);
  }
}

test('nothing the part does starts a program, not even through a function a module took from child_process as it loaded', () => {
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
  const real = Object.fromEntries(names.map(n => [n, childProcess[n]]));
  const ran = [];
  for (const n of names) childProcess[n] = (...args) => { ran.push([n, String(args[0])]); throw new Error('No program may start here.'); };
  let tried = [];
  try {
    withFreshModules(mods => {
      assert.notEqual(mods.part, part, 'the part loaded again, after the replacements');
      // The check sees a taken-out function: lib/paths.js calls its own execFileSync here.
      assert.equal(mods.paths.versionOf('made-up-tool'), '');
      tried = ran.splice(0);
      const t = setup({ auto: true, mods });
      const rec = openOrb(t);
      meterAt(rec, Date.now(), { tokens: 2, limits: weekAt(10) });
      hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
      t.api.refresh();
      t.api.tick();
      t.ctx.bus.emit('orb-ready', rec);
      t.ctx.usage.read({ orb: rec.orbId });
      mods.settingsModel.of(t.ctx).sections();
      mods.launch.envFrom(t.ctx.seams.orbEnv, rec);
    });
  } finally {
    Object.assign(childProcess, real);
  }
  assert.deepEqual(tried, [['execFileSync', 'made-up-tool']], 'the replacement was in place before the modules loaded');
  assert.deepEqual(ran, []);
});

test('accounts.ps1 status -Json prints the slots and whether each is signed in, and no email', () => {
  const root = tempDir('ps1');
  const home = path.join(root, 'home');
  writeJson(path.join(home, '.claude', '.credentials.json'), {});
  writeJson(path.join(home, '.claude.json'), { oauthAccount: { emailAddress: 'pat@example.com' } });
  writeJson(path.join(home, '.claude-accounts', 'account-1', '.claude.json'), { oauthAccount: { emailAddress: 'pat@example.com' } });
  writeJson(path.join(home, '.claude-accounts', 'account-2', '.claude.json'), { theme: 'dark' });
  writeJson(path.join(home, '.claude-accounts', 'openai-1', 'auth.json'), {});
  const shell = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
  const status = (...more) => childProcess.spawnSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'accounts.ps1'), 'status', '-Json', ...more],
    { env: { ...process.env, USERPROFILE: home }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const r = status();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes('@'), 'no email');
  const all = { v: 1, slots: [
    { slot: '', provider: 'claude', signedIn: true },
    { slot: 'account-1', provider: 'claude', signedIn: true },
    { slot: 'account-2', provider: 'claude', signedIn: false },
    { slot: 'openai-1', provider: 'openai', signedIn: true },
  ] };
  assert.deepEqual(JSON.parse(r.stdout), all);
  // The setting can move the slots folder; -SlotsDir points the script at it.
  const moved = path.join(root, 'elsewhere');
  fs.renameSync(path.join(home, '.claude-accounts'), moved);
  assert.deepEqual(JSON.parse(status().stdout), { v: 1, slots: [all.slots[0]] }, 'without -SlotsDir the moved slots are not found');
  const m = status('-SlotsDir', moved);
  assert.equal(m.status, 0, m.stderr);
  assert.deepEqual(JSON.parse(m.stdout), all);
});

test('the Accounts section is in the Account group, and each sign-in says whether it is yours or pooled and what each model used on it', async () => {
  const t = setup();
  const rec = openOrb(t);
  await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec });
  meterAt(rec, rec.startedAt + 10, { tokens: 12300, costUsd: 0.4, limits: weekAt(42) });
  t.api.tick();
  const section = settingsModel.of(t.ctx).sections().find(s => s.id === 'accounts');
  assert.equal(section.group, 'account');
  const signin = section.rows.find(r => r.key === 'accounts.slot.a_pat_1');
  assert.equal(signin.label, 'Account 1');
  assert.match(signin.say, /^Yours\. /);
  assert.match(signin.say, /Weekly limit: 42 percent used\./);
  assert.match(signin.say, /Used so far: Sonnet, 12,300 tokens\./);
  const main = section.rows.find(r => r.key === 'accounts.slot.a_pat_main');
  assert.match(main.say, /Nothing is counted on it yet\.$/);
  leeLinked(t);
  const lee = settingsModel.of(t.ctx).sections().find(s => s.id === 'accounts').rows.find(r => r.key === 'accounts.slot.a_lee_1');
  assert.ok(lee, 'a teammate\'s pooled sign-in has its own line');
  assert.match(lee.say, /^Pooled, from Lee\. /);
  for (const r of section.rows) assert.equal(settingsModel.validateRow(r), '', r.key);
});

// RM3 (2026-12-16): the remote's account pill reads an orb's menu in its own space, and New orb offers ready accounts.
test('ctx.accounts.menuFor gives an orb\'s menu in the space it opened in, and ready says which accounts start with no first-run screen', async () => {
  const t = setup();
  leeLinked(t);
  const rec = openOrb(t);
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  const own = t.ctx.accounts.menuFor(rec);
  assert.deepEqual(own, (await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec })).items, 'the same menu the orb\'s own pill shows');
  assert.deepEqual(own.filter(i => i.group === 'pooled').map(i => [i.id, i.on]), [['lee-1', true]], 'in the shop space it opened in');
  assert.deepEqual(t.ctx.accounts.menu().filter(i => i.group === 'pooled'), [], 'the space in use now has none');
  assert.deepEqual(['pat-main', 'pat-1', 'lee-1', 'nope', undefined, '__proto__'].map(id => t.ctx.accounts.ready(id)), [true, true, true, false, false, false]);
  const fresh = setup({ trusted: false });
  assert.deepEqual(['pat-main', 'pat-1'].map(id => fresh.ctx.accounts.ready(id)), [true, false], 'a slot that still shows a first-run screen is not ready');
});

// Review fix (2026-12-16): New orb on the remote checks the account in the space it joins before the main orb moves.
test('ctx.accounts.hasChat says whether a chat is saved for --resume in the Claude Code folder an orb or the main orb runs on', async () => {
  const t = setup();
  const rec = openOrb(t);
  const never = '00000000-0000-4000-8000-0000000000f1';
  assert.equal(t.ctx.accounts.hasChat(rec, SESSION), true, 'its chat is in ~/.claude, where Main runs');
  assert.equal(t.ctx.accounts.hasChat(rec, never), false, 'opened but never prompted: a session id and no saved chat');
  assert.equal(t.ctx.accounts.hasChat(null, SESSION), true, 'the main orb asks for its own account');
  assert.equal(t.ctx.accounts.hasChat(null, never), false);
  for (const bad of ['', '../x', 7, null]) assert.equal(t.ctx.accounts.hasChat(rec, bad), false, JSON.stringify(bad));
  assert.deepEqual(await t.ctx.doors.run('orb.switchAccount', { account: 'pat-1' }, { kind: 'orb', rec }), { ok: true, did: 'resumed', account: 'pat-1' });
  assert.equal(t.ctx.accounts.hasChat(rec, SESSION), true, 'on a slot account its own Claude Code folder is looked in, which reaches the shared chats');
  assert.equal(t.ctx.accounts.hasChat(rec, never), false);
});

test('ctx.accounts.menuIn gives the menu a new orb would have in a named space, and the space in use without one', () => {
  const t = setup();
  leeLinked(t);
  const rec = openOrb(t);
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  const shop = t.ctx.accounts.menuFor(rec);
  assert.deepEqual(t.ctx.accounts.menuIn('shop'), shop, 'the same menu as an orb that opened in that space');
  assert.deepEqual(t.ctx.accounts.menuIn('personal').filter(i => i.group === 'pooled'), []);
  assert.deepEqual(t.ctx.accounts.menuIn(''), t.ctx.accounts.menu(), 'no space named is the space in use');
  assert.deepEqual(t.ctx.accounts.menuIn(42), t.ctx.accounts.menu());
});