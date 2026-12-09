'use strict';
// parts/30-accounts.js on a fake ctx with the real status part before it, as main.js starts them, and accounts.ps1. A
// usage limit becomes an account line (or a switch and a notice when switching by itself is on), Switch account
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
const SESSION = '0b7a51e4-1111-4c1a-9d1e-2a3b4c5d6e7f';
const FUTURE_S = 4102444800;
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

/** Both parts started on a fake ctx whose terminal functions only record what they were asked. */
function setup({ auto = false, space = 'shop', trusted = true, seed = null } = {}) {
  const root = tempDir('part');
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const h = madeUpHome(root, work, { trusted });
  if (seed) writeJson(path.join(root, 'data', 'accounts.json'), seed);
  const config = { ...configLib.validate({}).config, person: { id: 'pat', name: 'Pat', color: '' }, computer: 'patpc0a1b', space, workdir: work,
    accounts: { switchAutomatically: auto, slotsDir: h.slotsDir } };
  const calls = { start: [], stop: [], restart: [], typed: [], writes: [] };
  const term = () => ({ write: s => { calls.writes.push(s); }, kill() {}, resize() {} });
  let ctx = null;
  const envNow = rec => launch.envFrom(ctx.seams.orbEnv, rec, line => ctx.problems.push(line));
  ctx = fakeCtx({
    dataDir: path.join(root, 'data'), config, workdir: work,
    doors: createDoors({ kindOf: s => (s && s.kind) || null, callerOf: s => ({ rec: s && s.rec }) }),
    startTerm: rec => { calls.start.push({ key: rec.key, session: rec.session, env: envNow(rec) }); rec.term = term(); return ''; },
    stopTerm: rec => { calls.stop.push(rec.key); const had = Boolean(rec.term); rec.term = null; return had; },
    restartTerm: rec => { calls.restart.push({ key: rec.key, session: rec.session, env: envNow(rec) }); rec.term = term(); rec.triedResume = false; return true; },
    typeWhenReady: (rec, words, opts = {}) => { calls.typed.push({ key: rec.key, words, enter: opts.enter === true }); return 'queued'; },
    setConfig: next => { ctx.config = configLib.validate(next).config; ctx.bus.emit('config', ctx.config); },
  });
  statusPart.start(ctx);
  const api = part.start(ctx, { home: h.home, homeClaude: h.homeClaude, homeJson: h.homeJson, tickMs: 0 });
  quits.push(() => ctx.bus.emit('quit'));
  return { ctx, api, calls, work, root, ...h };
}

let seq = 0;
function openOrb(t, { id = 'sonnet', session = SESSION } = {}) {
  seq += 1;
  const orbId = `patpc0a1b_orb${seq}_0a0${seq % 10}`;
  const dir = path.join(t.ctx.dataDir, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { key: `${id}#${seq}`, id, orbId, dir, boardName: 'Sonnet', mode: 'small', win: fakeWin(), term: { write() {} }, ready: true, name: '', session, grid: { cols: 100, rows: 30 } };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}
const hookLine = (rec, line) => fs.appendFileSync(path.join(rec.dir, 'events.jsonl'), JSON.stringify({ t: Date.now(), ...line }) + '\n');
const accountLines = (t, rec) => t.ctx.needs.list().filter(l => l.kind === 'account' && l.orb === rec.orbId);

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

test('with switching by itself on, a usage limit moves the orb and adds a notice instead of a line', () => {
  const t = setup({ auto: true });
  const rec = openOrb(t);
  hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
  t.api.tick();
  assert.equal(t.calls.restart.length, 1);
  assert.equal(t.calls.restart[0].env.CLAUDE_CONFIG_DIR, path.join(t.slotsDir, 'account-1'));
  assert.equal(rec.keep.account, 'pat-1');
  assert.deepEqual(accountLines(t, rec), []);
  assert.ok(t.ctx.notices.includes('Sonnet ran out on Main, so it moved to Account 1 with the same model.'), t.ctx.notices.join(' | '));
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
  assert.ok(rec.win.sent('orb-open').length >= 1, 'the orb opens to its terminal for the person');
  assert.equal(rec.view, 'terminal');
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

test('the doors give an orb its menu and switch it, and the main orb its menu; other windows are refused', async () => {
  const t = setup();
  const rec = openOrb(t);
  const menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.equal(menu.current, 'pat-main');
  assert.deepEqual(menu.items.map(i => [i.id, i.tag, i.on]), [['pat-main', 'Yours', true], ['pat-1', 'Yours', true], ['pat-2', 'Yours', false]]);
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

test('a teammate\'s pooled account from peer-accounts.json shows in the menu once linked to a slot here', async () => {
  const t = setup();
  writeJson(path.join(t.ctx.dataDir, 'peer-accounts.json'), { v: 1, peers: { lee: { name: 'Lee', pooled: [{ id: 'lee-1', label: 'Lee Max', provider: 'claude' }] } } });
  t.api.refresh();
  const rec = openOrb(t);
  let menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.deepEqual(menu.items.filter(i => i.group === 'pooled').map(i => [i.id, i.tag, i.on]), [['lee-1', 'Pooled, from Lee', false]]);
  t.ctx.accounts.link({ id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee' }, 'account-2');
  fs.writeFileSync(path.join(t.slotsDir, 'account-2', '.credentials.json'), '{}');
  t.api.refresh();
  menu = await t.ctx.doors.run('orb.accounts', null, { kind: 'orb', rec });
  assert.deepEqual(menu.items.map(i => [i.id, i.tag, i.on]), [['pat-main', 'Yours', true], ['pat-1', 'Yours', true], ['lee-1', 'Pooled, from Lee', true]]);
});

test('an orb on a teammate\'s account that is no longer pooled starts on Main and says so', () => {
  const t = setup();
  const peers = path.join(t.ctx.dataDir, 'peer-accounts.json');
  writeJson(peers, { v: 1, peers: { lee: { name: 'Lee', pooled: [{ id: 'lee-1', label: 'Lee Max', provider: 'claude' }] } } });
  t.ctx.accounts.link({ id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee' }, 'account-2');
  fs.writeFileSync(path.join(t.slotsDir, 'account-2', '.credentials.json'), '{}');
  t.api.refresh();
  const rec = openOrb(t);
  t.api.setAccount(rec, 'lee-1');
  assert.deepEqual(launch.envFrom(t.ctx.seams.orbEnv, rec), { CLAUDE_CONFIG_DIR: path.join(t.slotsDir, 'account-2') });
  writeJson(peers, { v: 1, peers: { lee: { name: 'Lee', pooled: [] } } });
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

test('nothing the part does starts a program: zero claude -p probes', () => {
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
  const real = Object.fromEntries(names.map(n => [n, childProcess[n]]));
  const ran = [];
  for (const n of names) childProcess[n] = (...args) => { ran.push([n, ...args.slice(0, 2)]); throw new Error('No program may start here.'); };
  try {
    const t = setup({ auto: true });
    const rec = openOrb(t);
    writeJson(path.join(rec.dir, 'meter.json'), { v: 1, at: Date.now(), model: 'Sonnet', modelId: 'claude-sonnet-5-5', tokens: { in: 1, out: 1 }, costUsd: 0, limits: null });
    hookLine(rec, { e: 'stopfail', session: SESSION, err: 'limit' });
    t.api.refresh();
    t.api.tick();
    t.ctx.usage.read({ orb: rec.orbId });
    settingsModel.of(t.ctx).sections();
  } finally {
    Object.assign(childProcess, real);
  }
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
  const r = childProcess.spawnSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'accounts.ps1'), 'status', '-Json'],
    { env: { ...process.env, USERPROFILE: home }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes('@'), 'no email');
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out, { v: 1, slots: [
    { slot: '', provider: 'claude', signedIn: true },
    { slot: 'account-1', provider: 'claude', signedIn: true },
    { slot: 'account-2', provider: 'claude', signedIn: false },
    { slot: 'openai-1', provider: 'openai', signedIn: true },
  ] });
});
