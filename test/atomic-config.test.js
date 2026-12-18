'use strict';
// lib/atomic.js and lib/config.js: JSON files that never end half written, and the per-computer config.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const atomic = require('../lib/atomic');
const configLib = require('../lib/config');
const paths = require('../lib/paths');

const temps = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-config-'));
  temps.push(dir);
  return dir;
}
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

const fixedRand = bytes => Buffer.alloc(bytes, 0x7f);
const deps = { username: 'pat', rand: fixedRand };
const tmpFiles = dir => fs.readdirSync(dir).filter(f => f.endsWith('.tmp'));

// ---------- atomic ----------

test('readJson gives the fallback for a missing or broken file and reads a file with a byte order mark', () => {
  const dir = tmp();
  assert.deepEqual(atomic.readJson(path.join(dir, 'none.json'), { a: 1 }), { a: 1 });
  fs.writeFileSync(path.join(dir, 'bad.json'), '{ not json');
  assert.equal(atomic.readJson(path.join(dir, 'bad.json'), null), null);
  fs.writeFileSync(path.join(dir, 'bom.json'), '﻿{"b":2}');
  assert.deepEqual(atomic.readJson(path.join(dir, 'bom.json'), null), { b: 2 });
});

test('writeJsonAtomic writes through a temp file and a rename, and leaves no temp file', () => {
  const dir = tmp();
  const file = path.join(dir, 'sub', 'x.json');
  const renames = [];
  const real = fs.renameSync;
  fs.renameSync = (from, to) => { renames.push([from, to]); return real(from, to); };
  try { atomic.writeJsonAtomic(file, { a: 1 }); atomic.writeJsonAtomic(file, { a: 2 }); } finally { fs.renameSync = real; }
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 2 });
  assert.equal(renames.length, 2);
  for (const [from, to] of renames) {
    assert.equal(to, file);
    assert.equal(path.dirname(from), path.dirname(file));
    assert.match(from, /\.tmp$/);
  }
  assert.deepEqual(tmpFiles(path.dirname(file)), []);
});

test('writeJsonAtomic retries a rename Windows refuses for a moment, and removes the temp file when it gives up', () => {
  const dir = tmp();
  const file = path.join(dir, 'busy.json');
  const real = fs.renameSync;
  let tries = 0;
  fs.renameSync = (from, to) => { tries += 1; if (tries < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(from, to); };
  try { atomic.writeJsonAtomic(file, { ok: 1 }); } finally { fs.renameSync = real; }
  assert.equal(tries, 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ok: 1 });
  fs.renameSync = () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); };
  try { assert.throws(() => atomic.writeJsonAtomic(file, { ok: 2 }), /no space/); } finally { fs.renameSync = real; }
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ok: 1 });
  assert.deepEqual(tmpFiles(dir), []);
});

test('writeJsonAtomic refuses a value that is not JSON and keeps the old file', () => {
  const dir = tmp();
  const file = path.join(dir, 'x.json');
  atomic.writeJsonAtomic(file, { keep: true });
  assert.throws(() => atomic.writeJsonAtomic(file, undefined), /JSON/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { keep: true });
  assert.deepEqual(tmpFiles(dir), []);
});

test('writeTextAtomic writes text whole', () => {
  const dir = tmp();
  const file = path.join(dir, 'a', 'b.md');
  atomic.writeTextAtomic(file, 'hello\n');
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello\n');
  assert.throws(() => atomic.writeTextAtomic(file, 42), /text/);
});

test('appendLine adds one whole JSON line per call', () => {
  const dir = tmp();
  const file = path.join(dir, 'orb', 'events.jsonl');
  atomic.appendLine(file, { e: 'pre', n: 1 });
  atomic.appendLine(file, { e: 'post', n: 2 });
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  assert.equal(lines.pop(), '');
  assert.deepEqual(lines.map(l => JSON.parse(l)), [{ e: 'pre', n: 1 }, { e: 'post', n: 2 }]);
});

test('appendLine moves a full file to .1 before it writes, so the file stays capped', () => {
  const dir = tmp();
  const file = path.join(dir, 'events.jsonl');
  const line = { pad: 'x'.repeat(40) };
  const size = Buffer.byteLength(JSON.stringify(line) + '\n');
  atomic.appendLine(file, line, size * 2);
  atomic.appendLine(file, line, size * 2);
  assert.equal(fs.statSync(file).size, size * 2);
  atomic.appendLine(file, line, size * 2);
  assert.equal(fs.statSync(file).size, size);
  assert.equal(fs.statSync(file + '.1').size, size * 2);
});

test('appendLine refuses a line longer than the cap', () => {
  const dir = tmp();
  const file = path.join(dir, 'events.jsonl');
  assert.throws(() => atomic.appendLine(file, { pad: 'x'.repeat(100) }, 50), /longer than 50 bytes/);
  assert.equal(fs.existsSync(file), false);
  assert.throws(() => atomic.appendLine(file, undefined), /JSON/);
});

// ---------- config ----------

const BUILD_KEYS = [
  'v', 'person.id', 'person.name', 'person.color', 'computer', 'workdir', 'space',
  'look.jiggle', 'look.openDepth', 'look.view', 'look.reduceMotion',
  'voice.transcribe.cmd', 'voice.transcribe.cwd', 'voice.transcribe.tidy',
  'accounts.switchAutomatically', 'accounts.slotsDir',
  'orb.userSettings', 'orb.todoTools', 'orb.keepAnthropicEnv', 'orb.statusLine', 'orb.env',
  'guard.mcpMatcher', 'guard.driveLease', 'workspaces',
  'phone.enabled', 'phone.port', 'phone.httpsPort',
  'live.enabled', 'live.tools', 'live.corner',
  'shortcuts.overrides', 'shortcuts.runAhk', 'extraModels',
  'memory.hold', 'memory.keepFreeGb', 'memory.maxWaitMin', 'memory.agentMb', 'memory.buildMb', 'memory.orbMb', 'memory.heavy',
];
const at = (obj, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

test('DEFAULTS holds every key of the build, jiggle exactly 0.4 and todoTools off', () => {
  for (const key of BUILD_KEYS) assert.notEqual(at(configLib.DEFAULTS, key), undefined, key);
  assert.equal(configLib.DEFAULTS.look.jiggle, 0.4);
  assert.equal(configLib.DEFAULTS.orb.todoTools, false);
  assert.equal(configLib.DEFAULTS.orb.userSettings, true);
  assert.equal(configLib.DEFAULTS.orb.keepAnthropicEnv, false);
  // Every MCP tool but Covort's own twelve computer tools (lib/computer-tools.js), which the guard only ever allows.
  assert.equal(configLib.DEFAULTS.guard.mcpMatcher, 'mcp__(?!computer__(?:screenshot|click|move|drag|scroll|type|key|open_app|list_windows|focus_window|element_at|wait)$).*');
  assert.equal(configLib.DEFAULTS.guard.driveLease, 'turn');
  assert.equal(configLib.DEFAULTS.accounts.switchAutomatically, false);
  assert.equal(configLib.DEFAULTS.phone.port, 47318);
  assert.deepEqual(configLib.DEFAULTS.workspaces, [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }]);
  assert.ok(Object.isFrozen(configLib.DEFAULTS.look));
});

test('every key of the build can be set, and nothing else', () => {
  const keys = configLib.KEYS.slice().sort();
  assert.deepEqual(keys, BUILD_KEYS.filter(k => k !== 'v').sort());
});

test('load on an empty folder writes config.json with the defaults, a person and a computer id', () => {
  const dir = tmp();
  const first = configLib.load(dir, deps);
  assert.equal(first.created, true);
  assert.deepEqual(first.problems, []);
  assert.equal(first.config.look.jiggle, 0.4);
  assert.equal(first.config.orb.todoTools, false);
  assert.equal(first.config.person.id, 'pat');
  assert.equal(first.config.person.name, 'Pat');
  assert.equal(first.config.computer, 'patpc7f7f');
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(onDisk.computer, 'patpc7f7f');
  const second = configLib.load(dir, { username: 'pat', rand: bytes => Buffer.alloc(bytes, 0x11) });
  assert.equal(second.created, false);
  assert.equal(second.config.computer, 'patpc7f7f');
  assert.deepEqual(tmpFiles(dir), []);
});

test('the person is guessed from the account name: Sam and Brady are known', () => {
  assert.deepEqual(configLib.guessPerson('samuel'), { id: 'sam', name: 'Sam', color: '#8ccbff' });
  assert.deepEqual(configLib.guessPerson('Brady'), { id: 'brady', name: 'Brady', color: '#e3a6ff' });
  assert.deepEqual(configLib.guessPerson('pat.lee'), { id: 'patlee', name: 'Patlee', color: '#8ccbff' });
  assert.deepEqual(configLib.guessPerson(''), { id: 'owner', name: 'Owner', color: '#8ccbff' });
});

test('a broken file gives the defaults, one problem and a .bad copy', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ "v": 1, "look": ');
  const r = configLib.load(dir, deps);
  assert.equal(r.config.look.jiggle, 0.4);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /config\.json\.bad/);
  assert.match(r.problems[0], /\.$/);
  assert.equal(fs.readFileSync(file + '.bad', 'utf8'), '{ "v": 1, "look": ');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).look.jiggle, 0.4);
});

// Runs fn while fs[name] throws an error with the given code for one file, then puts fs back.
function failingFor(file, name, code, fn) {
  const real = fs[name];
  fs[name] = (p, ...rest) => {
    if (path.resolve(String(p)) === path.resolve(file)) throw Object.assign(new Error(`${code}: the file is held by another program`), { code });
    return real(p, ...rest);
  };
  try { return fn(); } finally { fs[name] = real; }
}

test('a settings file that cannot be opened is left as it was, and the defaults are used for this start only', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  const original = JSON.stringify({ v: 1, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'patpc0001', workdir: path.join(dir, 'work'), look: { jiggle: 1 } });
  fs.writeFileSync(file, original);
  const r = failingFor(file, 'readFileSync', 'EBUSY', () => failingFor(file, 'copyFileSync', 'EBUSY', () => configLib.load(dir, deps)));
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(fs.existsSync(file + '.bad'), false);
  assert.deepEqual(tmpFiles(dir), []);
  assert.equal(r.config.look.jiggle, 0.4);
  assert.equal(r.config.workdir, '');
  assert.equal(r.created, false);
  assert.equal(r.readOnly, true);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /EBUSY/);
  assert.match(r.problems[0], /left the file as it was\.$/);
});

test('a broken settings file is never replaced when its .bad copy cannot be kept', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{ "v": 1, "workdir": ');
  const r = failingFor(file, 'copyFileSync', 'EPERM', () => configLib.load(dir, deps));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "v": 1, "workdir": ');
  assert.equal(fs.existsSync(file + '.bad'), false);
  assert.equal(r.config.look.jiggle, 0.4);
  assert.equal(r.readOnly, true);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /EPERM/);
  assert.match(r.problems[0], /left the file as it was\.$/);
});

test('settings that are not valid are fixed for this start only when the .bad copy cannot be kept', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  const original = JSON.stringify({ v: 1, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'patpc0001', look: { jiggle: 5 }, later: { a: 1 } });
  fs.writeFileSync(file, original);
  const r = failingFor(file, 'copyFileSync', 'EBUSY', () => configLib.load(dir, deps));
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(r.config.look.jiggle, 0.4);
  assert.deepEqual(r.config.later, { a: 1 });
  assert.equal(r.readOnly, true);
  assert.match(r.problems.join(' '), /look\.jiggle/);
  assert.match(r.problems[r.problems.length - 1], /EBUSY/);
  for (const p of r.problems) assert.match(p, /\.$/);
});

test('a readable file reports readOnly false', () => {
  const dir = tmp();
  assert.equal(configLib.load(dir, deps).readOnly, false);
  assert.equal(configLib.load(dir, deps).readOnly, false);
});

test('a person id with a hyphen still gives a computer id that orb ids accept', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, person: { id: 'mary-jo', name: 'Mary Jo', color: '#8ccbff' } }));
  const r = configLib.load(dir, deps);
  assert.deepEqual(r.problems, []);
  assert.equal(r.config.person.id, 'mary-jo');
  assert.equal(r.config.computer, 'maryjopc7f7f');
  assert.ok(paths.isOrbId(paths.newOrbId(r.config.computer)));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).computer, 'maryjopc7f7f');
});

test('the computer id stays within 40 characters for the longest person id', () => {
  const dir = tmp();
  const id = 'a-' + 'b'.repeat(30);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ v: 1, person: { id, name: 'Long', color: '#8ccbff' } }));
  const r = configLib.load(dir, deps);
  assert.deepEqual(r.problems, []);
  assert.ok(r.config.computer.length <= 40);
  assert.match(r.config.computer, /^[a-z0-9]+pc7f7f$/);
  assert.ok(paths.isOrbId(paths.newOrbId(r.config.computer)));
});

test('a file that is JSON but not a group of settings is broken too', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'config.json'), '[1, 2]');
  const r = configLib.load(dir, deps);
  assert.equal(r.problems.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'config.json.bad')));
  assert.equal(r.config.orb.userSettings, true);
});

test('unknown keys are kept, on load and on save', () => {
  const dir = tmp();
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, computer: 'patpc0001', person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, later: { a: 1 }, look: { jiggle: 0.8, sparkle: true } }));
  const r = configLib.load(dir, deps);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.config.later, { a: 1 });
  assert.equal(r.config.look.sparkle, true);
  assert.equal(r.config.look.jiggle, 0.8);
  assert.equal(r.config.look.openDepth, 0.3);
  configLib.save(dir, configLib.set(r.config, 'look.jiggle', 1));
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(onDisk.later, { a: 1 });
  assert.equal(onDisk.look.sparkle, true);
  assert.equal(onDisk.look.jiggle, 1);
});

test('a value that is not valid goes back to its default with a problem that names the key', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ v: 1, look: { jiggle: 5 }, guard: { driveLease: 'never' }, orb: 'yes' }));
  const r = configLib.load(dir, deps);
  assert.equal(r.config.look.jiggle, 0.4);
  assert.equal(r.config.guard.driveLease, 'turn');
  assert.equal(r.config.orb.todoTools, false);
  const said = r.problems.join(' ');
  assert.match(said, /look\.jiggle/);
  assert.match(said, /guard\.driveLease/);
  assert.match(said, /\borb\b/);
  for (const p of r.problems) assert.match(p, /\.$/);
  assert.ok(fs.existsSync(path.join(dir, 'config.json.bad')));
});

test('validate never changes what it is given', () => {
  const raw = { v: 1, look: { jiggle: 9 }, orb: { env: { A: '1' } } };
  const copy = JSON.parse(JSON.stringify(raw));
  const { config } = configLib.validate(raw);
  assert.deepEqual(raw, copy);
  assert.notEqual(config.orb.env, raw.orb.env);
});

test('orb.env takes plain variables and refuses the ones Covort sets itself', () => {
  const { config, problems } = configLib.validate({ orb: { env: { CLAUDE_NOTIFY_DRY: '1' } } });
  assert.deepEqual(problems, []);
  assert.deepEqual(config.orb.env, { CLAUDE_NOTIFY_DRY: '1' });
  for (const env of [{ AIDINAL_ORB_DIR: 'x' }, { CLAUDE_CONFIG_DIR: 'x' }, { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' }, { Path: 'x' }, { 'A-B': 'x' }, { A: 1 }]) {
    const r = configLib.validate({ orb: { env } });
    assert.deepEqual(r.config.orb.env, {}, JSON.stringify(env));
    assert.equal(r.problems.length, 1);
  }
});

test('the guard matcher and Live patterns must be regular expressions', () => {
  assert.equal(configLib.validate({ guard: { mcpMatcher: 'mcp__(gmail|slack)__.*' } }).config.guard.mcpMatcher, 'mcp__(gmail|slack)__.*');
  assert.equal(configLib.validate({ guard: { mcpMatcher: '(' } }).config.guard.mcpMatcher, configLib.DEFAULTS.guard.mcpMatcher);
  assert.equal(configLib.validate({ guard: { mcpMatcher: '' } }).config.guard.mcpMatcher, configLib.DEFAULTS.guard.mcpMatcher);
  assert.deepEqual(configLib.validate({ live: { tools: ['[x'] } }).config.live.tools, configLib.DEFAULTS.live.tools);
});

test('the memory gate holds by default with this computer\'s own keep line, and each memory key keeps to its range', () => {
  const m = configLib.DEFAULTS.memory;
  assert.deepEqual([m.hold, m.keepFreeGb, m.maxWaitMin, m.agentMb, m.buildMb, m.orbMb], [true, 0, 10, 512, 1536, 819]);
  assert.ok(Array.isArray(m.heavy) && m.heavy.length > 0 && Object.isFrozen(m.heavy));
  const ok = configLib.validate({ memory: { hold: false, keepFreeGb: 2.5, maxWaitMin: 30, agentMb: 64, buildMb: 32768, orbMb: 900, heavy: ['^make\\b'] } });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.config.memory, { hold: false, keepFreeGb: 2.5, maxWaitMin: 30, agentMb: 64, buildMb: 32768, orbMb: 900, heavy: ['^make\\b'] });
  for (const [key, bad] of [['hold', 'yes'], ['keepFreeGb', 0.5], ['keepFreeGb', 33], ['keepFreeGb', '4'], ['maxWaitMin', 0], ['maxWaitMin', 31], ['maxWaitMin', 1.5],
    ['agentMb', 63], ['buildMb', 40000], ['orbMb', 'big'], ['heavy', ['(']], ['heavy', 'npm'], ['heavy', Array(51).fill('x')]]) {
    const r = configLib.validate({ memory: { [key]: bad } });
    assert.deepEqual(r.config.memory[key], m[key], `${key} ${JSON.stringify(bad)}`);
    assert.deepEqual(r.problems, [`The setting memory.${key} was not valid, so it is back to its default.`]);
  }
  assert.equal(configLib.set(configLib.validate({}).config, 'memory.keepFreeGb', 0).memory.keepFreeGb, 0, 'zero is the default for this computer');
});

test('folders must be full paths or empty', () => {
  const full = path.join(os.tmpdir(), 'work');
  assert.equal(configLib.validate({ workdir: full }).config.workdir, full);
  assert.equal(configLib.validate({ workdir: 'Claude' }).config.workdir, '');
  assert.equal(configLib.validate({ accounts: { slotsDir: 'slots' } }).problems.length, 1);
});

test('workspaces need unique ids and known values', () => {
  const ok = configLib.validate({ workspaces: [{ id: 'restomo' }, { id: 'side', show: 'mine', sync: false }] });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.config.workspaces[0], { id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true });
  assert.equal(ok.config.workspaces[1].show, 'mine');
  assert.equal(configLib.validate({ workspaces: [{ id: 'a' }, { id: 'a' }] }).problems.length, 1);
  assert.equal(configLib.validate({ workspaces: [{ id: 'a', show: 'all' }] }).problems.length, 1);
});

// WS brief decision 2: a workspace made with New workspace has a name; its code repos are kept here until it is
// connected; teamKit is the folder of the team's Claude Code files Create puts in its private repo's claude/ folder.
test('a workspace may carry a one-line name, at most 10 code repos as Owner/repo, and a full path for its team kit', () => {
  const kit = path.join(os.tmpdir(), 'team-kit');
  const ok = configLib.validate({ workspaces: [{ id: 'side', name: 'Side projects', repos: ['example-org/side', 'pat-dev/side.web'], teamKit: kit }, { id: 'restomo', teamKit: '' }] });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.config.workspaces[0], { id: 'side', name: 'Side projects', repos: ['example-org/side', 'pat-dev/side.web'], teamKit: kit, remote: '', branch: 'mailbox', show: 'everyone', sync: true });
  for (const bad of [{ name: '' }, { name: 'x'.repeat(61) }, { name: 'two\nlines' }, { name: 3 }, { repos: 'example-org/side' }, { repos: ['not a repo'] },
    { repos: ['example-org/..'] }, { repos: ['-x/side'] }, { repos: Array.from({ length: 11 }, (_, i) => `example-org/r${i}`) }, { teamKit: 'relative/kit' }, { teamKit: '\\\\host\\share\\kit' }]) {
    assert.equal(configLib.validate({ workspaces: [{ id: 'side', ...bad }] }).problems.length, 1, JSON.stringify(bad));
  }
});

// Security review M3: joined names the repo Join set, so context files waiting on this computer never move into it.
test('a workspace may carry joined, one line naming the repo Join set it to', () => {
  const ok = configLib.validate({ workspaces: [{ id: 'restomo', remote: 'github.com/example-org/restomo-covort', joined: 'github.com/example-org/restomo-covort' }] });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.config.workspaces[0].joined, 'github.com/example-org/restomo-covort');
  assert.equal(configLib.validate({ workspaces: [{ id: 'restomo', ship: 'ask' }] }).config.workspaces[0].ship, 'ask', 'your own ship rule, kept here');
  for (const bad of [{ joined: '' }, { joined: true }, { joined: 'two\nlines' }, { joined: 'x'.repeat(501) }, { ship: 'owner' }, { ship: true }]) {
    assert.equal(configLib.validate({ workspaces: [{ id: 'restomo', ...bad }] }).problems.length, 1, JSON.stringify(bad));
  }
});

test('set gives a new config, and refuses unknown keys and values that are not valid', () => {
  const { config } = configLib.validate({});
  const next = configLib.set(config, 'look.jiggle', 0.8);
  assert.equal(next.look.jiggle, 0.8);
  assert.equal(config.look.jiggle, 0.4);
  assert.notEqual(next, config);
  assert.equal(configLib.set(config, 'orb.env', { CLAUDE_NOTIFY_DRY: '1' }).orb.env.CLAUDE_NOTIFY_DRY, '1');
  assert.throws(() => configLib.set(config, 'look.sparkle', 1), /There is no setting called look\.sparkle\./);
  assert.throws(() => configLib.set(config, 'look.jiggle', 1.5), /look\.jiggle/);
  assert.throws(() => configLib.set(config, 'orb.env', { AIDINAL_OWNER: 'x' }), /orb\.env/);
  assert.throws(() => configLib.set(config, 'v', 2), /no setting/);
});

test('save refuses a config that is not valid and keeps the old file', () => {
  const dir = tmp();
  const { config } = configLib.load(dir, deps);
  const file = path.join(dir, 'config.json');
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => configLib.save(dir, { ...config, look: { ...config.look, jiggle: 7 } }), /look\.jiggle/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(tmpFiles(dir), []);
});
