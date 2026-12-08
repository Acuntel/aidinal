'use strict';
// lib/paths.js: tools and folders are found on any PC, never assumed. Made-up profiles only: the user name is FAKE.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const paths = require('../lib/paths');
const launch = require('../lib/launch');
const configLib = require('../lib/config');

const FAKE = 'pat';
const HOME = path.join('C:', 'Users', FAKE);
const LOCAL = path.join(HOME, 'AppData', 'Local');
const ROAMING = path.join(HOME, 'AppData', 'Roaming');
const WINDOWS = path.join('C:', 'Windows');
const PROGRAMS = path.join('C:', 'Program Files');
const PORTABLE = path.join(LOCAL, 'Programs', 'node');
const LOCAL_BIN = path.join(HOME, '.local', 'bin');
const ENV = { USERPROFILE: HOME, LOCALAPPDATA: LOCAL, APPDATA: ROAMING, ProgramFiles: PROGRAMS, SystemRoot: WINDOWS, Path: 'inherited' };
const REGISTRY = [path.join(WINDOWS, 'system32'), path.join(PROGRAMS, 'nodejs'), path.join(PROGRAMS, 'Git', 'cmd'), LOCAL_BIN].join(';');

const norm = p => path.normalize(p).toLowerCase();
const existsIn = list => { const set = new Set(list.map(norm)); return p => set.has(norm(p)); };

// A stand-in for execFileSync: PowerShell answers the registry Path, where.exe answers from a table, programs their version.
// As on Node since 18.20.2, a .cmd or .bat cannot be started without a shell.
function fakeExec({ registry = REGISTRY, where = {}, versions = {} } = {}) {
  const calls = [];
  const exec = (file, args = [], opts = {}) => {
    calls.push({ file, args, opts });
    if (/\.(cmd|bat)"?$/i.test(String(file)) && !opts.shell) throw Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' });
    const base = path.basename(String(file)).toLowerCase();
    if (base === 'powershell.exe' || base === 'powershell') {
      if (registry === null) throw new Error('PowerShell is not here.');
      return registry + '\r\n';
    }
    if (base === 'where.exe') {
      const hits = where[String(args[0]).replace(/^\$PATH:/, '').toLowerCase()];
      if (!hits || !hits.length) throw Object.assign(new Error('INFO: Could not find files.'), { status: 1 });
      return hits.join('\r\n') + '\r\n';
    }
    if (args.includes('--version')) {
      const v = versions[file];
      if (!v) throw new Error('No such program.');
      return v;
    }
    throw new Error('Unexpected call to ' + file);
  };
  exec.calls = calls;
  return exec;
}

test('registryPath reads the Machine and User Path and drops empty and repeated entries', () => {
  const exec = fakeExec({ registry: 'A;;B;a;' });
  assert.equal(paths.registryPath(exec, ENV), 'A;B');
  const call = exec.calls[0];
  assert.match(call.args.join(' '), /GetEnvironmentVariable\('Path','Machine'\)/);
  assert.match(call.args.join(' '), /GetEnvironmentVariable\('Path','User'\)/);
  assert.equal(paths.registryPath(fakeExec({ registry: null }), ENV), null);
  assert.equal(paths.registryPath(fakeExec({ registry: '  ' }), ENV), null);
});

test('cleanPathEnv leaves exactly one Path', () => {
  const out = paths.cleanPathEnv({ PATH: 'a', path: 'b', Path: 'c', X: '1' }, 'new');
  assert.deepEqual(out, { X: '1', Path: 'new' });
});

test('which asks where.exe with the given Path only, never the current folder, and gives the first line, or null', () => {
  const exec = fakeExec({ where: { 'node.exe': [path.join('D:', 'one', 'node.exe'), path.join('D:', 'two', 'node.exe')] } });
  assert.equal(paths.which('node.exe', 'P1;P2', exec, ENV), path.join('D:', 'one', 'node.exe'));
  assert.equal(exec.calls[0].opts.env.Path, 'P1;P2');
  assert.equal(path.basename(exec.calls[0].file).toLowerCase(), 'where.exe');
  assert.deepEqual(exec.calls[0].args, ['$PATH:node.exe']);
  assert.equal(paths.which('missing.exe', 'P1', exec, ENV), null);
  assert.equal(paths.which('..\\evil', 'P1', exec, ENV), null);
});

test('findTools takes the portable Node first', () => {
  const exec = fakeExec({ where: { 'node.exe': [path.join(PROGRAMS, 'nodejs', 'node.exe')] } });
  const tools = paths.findTools({ env: ENV, exec, exists: existsIn([path.join(PORTABLE, 'node.exe')]) });
  assert.equal(tools.node, path.join(PORTABLE, 'node.exe'));
  assert.equal(tools.nodeDir, PORTABLE);
  assert.equal(tools.pathVar, REGISTRY);
});

test('findTools then asks where.exe for node on the registry Path, then looks in Program Files', () => {
  const onPath = path.join('D:', 'tools', 'node.exe');
  const viaWhere = paths.findTools({ env: ENV, exec: fakeExec({ where: { 'node.exe': [onPath] } }), exists: existsIn([]) });
  assert.equal(viaWhere.node, onPath);
  assert.equal(viaWhere.nodeDir, path.dirname(onPath));
  const programFiles = path.join(PROGRAMS, 'nodejs', 'node.exe');
  const last = paths.findTools({ env: ENV, exec: fakeExec(), exists: existsIn([programFiles]) });
  assert.equal(last.node, programFiles);
  const none = paths.findTools({ env: ENV, exec: fakeExec(), exists: existsIn([]) });
  assert.equal(none.node, '');
  assert.equal(none.nodeDir, '');
});

test('findTools finds Claude Code with where.exe, else in .local/bin, and reads its version', () => {
  const winget = path.join('D:', 'winget', 'claude.exe');
  const viaWhere = paths.findTools({ env: ENV, exec: fakeExec({ where: { 'claude.exe': [winget] }, versions: { [winget]: '2.1.339 (Claude Code)\n' } }), exists: existsIn([]) });
  assert.equal(viaWhere.claude, winget);
  assert.equal(viaWhere.claudeVersion, '2.1.339');
  const inBin = path.join(LOCAL_BIN, 'claude.exe');
  const viaBin = paths.findTools({ env: ENV, exec: fakeExec({ versions: { [inBin]: '2.1.330 (Claude Code)' } }), exists: existsIn([inBin]) });
  assert.equal(viaBin.claude, inBin);
  assert.equal(viaBin.claudeVersion, '2.1.330');
  const none = paths.findTools({ env: ENV, exec: fakeExec(), exists: existsIn([]) });
  assert.equal(none.claude, '');
  assert.equal(none.claudeVersion, '');
});

test('findTools asks where.exe for node before it looks in Program Files', () => {
  const onPath = path.join('D:', 'tools', 'node.exe');
  const programFiles = path.join(PROGRAMS, 'nodejs', 'node.exe');
  const tools = paths.findTools({ env: ENV, exec: fakeExec({ where: { 'node.exe': [onPath] } }), exists: existsIn([programFiles]) });
  assert.equal(tools.node, onPath);
  assert.equal(tools.nodeDir, path.dirname(onPath));
});

test('findTools takes Claude Code from where.exe before an older one left in .local/bin', () => {
  const onPath = path.join('D:', 'winget', 'claude.exe');
  const inBin = path.join(LOCAL_BIN, 'claude.exe');
  const exec = fakeExec({ where: { 'claude.exe': [onPath] }, versions: { [onPath]: '2.1.339 (Claude Code)', [inBin]: '2.1.300 (Claude Code)' } });
  const tools = paths.findTools({ env: ENV, exec, exists: existsIn([inBin]) });
  assert.equal(tools.claude, onPath);
  assert.equal(tools.claudeVersion, '2.1.339');
});

test('findTools never takes a lone claude.cmd, which orbs and the main orb cannot start', () => {
  const npm = path.join(ROAMING, 'npm', 'claude.cmd');
  const exec = fakeExec({ where: { 'claude.cmd': [npm] }, versions: { [npm]: '2.1.339 (Claude Code)', [`"${npm}"`]: '2.1.339 (Claude Code)' } });
  const tools = paths.findTools({ env: ENV, exec, exists: existsIn([npm]) });
  assert.equal(tools.claude, '');
  assert.equal(tools.claudeVersion, '');
});

test('versionOf never runs a program through a shell, so a .cmd gives no version and the gate refuses it', () => {
  const cmd = path.join('D:', 'npm', 'claude.cmd');
  const exec = fakeExec({ versions: { [cmd]: '2.1.339 (Claude Code)', [`"${cmd}"`]: '2.1.339 (Claude Code)' } });
  assert.equal(paths.versionOf(cmd, [], exec), '');
  assert.ok(exec.calls.length > 0);
  for (const call of exec.calls) assert.notEqual(call.opts && call.opts.shell, true);
});

test('versionOf parses the version and gives an empty string when the program does not answer', () => {
  const prog = path.join('D:', 'c', 'claude.exe');
  assert.equal(paths.versionOf(prog, [], fakeExec({ versions: { [prog]: '2.1.339 (Claude Code)' } })), '2.1.339');
  assert.equal(paths.versionOf(prog, [], fakeExec({ versions: { [prog]: 'no version here' } })), '');
  assert.equal(paths.versionOf(prog, [], fakeExec()), '');
});

test('findTools finds PowerShell, Git Bash beside git.exe and tailscale.exe, and never the WSL bash', () => {
  const git = path.join(PROGRAMS, 'Git', 'cmd', 'git.exe');
  const bash = path.join(PROGRAMS, 'Git', 'bin', 'bash.exe');
  const ts = path.join(PROGRAMS, 'Tailscale', 'tailscale.exe');
  const ps = path.join(WINDOWS, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const exec = fakeExec({ where: { 'git.exe': [git], 'bash.exe': [path.join(WINDOWS, 'System32', 'bash.exe')], 'tailscale.exe': [ts], 'powershell.exe': [ps] } });
  const tools = paths.findTools({ env: ENV, exec, exists: existsIn([bash, ts, ps]) });
  assert.equal(tools.gitBash, bash);
  assert.equal(tools.tailscale, ts);
  assert.equal(tools.powershell, ps);
  const bare = paths.findTools({ env: ENV, exec: fakeExec({ where: { 'bash.exe': [path.join(LOCAL, 'Microsoft', 'WindowsApps', 'bash.exe')] } }), exists: existsIn([]) });
  assert.equal(bare.gitBash, '');
  assert.equal(bare.tailscale, '');
  assert.equal(bare.powershell, '');
});

test('findTools honours CLAUDE_CODE_GIT_BASH_PATH and finds Git under mingw64 and in Program Files', () => {
  const own = path.join('D:', 'git', 'bin', 'bash.exe');
  const honoured = paths.findTools({ env: { ...ENV, CLAUDE_CODE_GIT_BASH_PATH: own }, exec: fakeExec(), exists: existsIn([own]) });
  assert.equal(honoured.gitBash, own);
  const mingw = path.join('E:', 'Git', 'mingw64', 'bin', 'git.exe');
  const mingwBash = path.join('E:', 'Git', 'bin', 'bash.exe');
  const viaMingw = paths.findTools({ env: ENV, exec: fakeExec({ where: { 'git.exe': [mingw] } }), exists: existsIn([mingwBash]) });
  assert.equal(viaMingw.gitBash, mingwBash);
  const pf = path.join(PROGRAMS, 'Git', 'bin', 'bash.exe');
  assert.equal(paths.findTools({ env: ENV, exec: fakeExec(), exists: existsIn([pf]) }).gitBash, pf);
});

test('findTools falls back to the inherited Path when the registry cannot be read', () => {
  const tools = paths.findTools({ env: ENV, exec: fakeExec({ registry: null }), exists: existsIn([]) });
  assert.equal(tools.pathVar, 'inherited');
});

test('no module of this package reads process.arch', () => {
  for (const name of ['paths', 'config', 'atomic', 'hook-settings', 'launch', 'doctor', 'rules-file']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', name + '.js'), 'utf8');
    assert.doesNotMatch(src, /process\.arch/, name);
  }
});

test('made-up profile: the work folder is <home>/Claude, nodeDir is the portable folder, Claude Code is found, and settings and style come from userData', () => {
  const app = path.join(HOME, 'Claude', 'aidinal');
  const claude = path.join(LOCAL_BIN, 'claude.exe');
  const exec = fakeExec({ where: { 'claude.exe': [claude], 'node.exe': [path.join(PROGRAMS, 'nodejs', 'node.exe')] }, versions: { [claude]: '2.1.339 (Claude Code)' } });
  const tools = paths.findTools({ env: ENV, exec, exists: existsIn([path.join(PORTABLE, 'node.exe'), claude]) });
  assert.equal(tools.claude, claude);
  assert.equal(tools.nodeDir, PORTABLE);
  const work = path.join(HOME, 'Claude');
  const wd = paths.workdir({ workdir: '' }, { home: HOME, isDir: p => norm(p) === norm(work), mkdir: () => { throw new Error('It exists already.'); } });
  assert.deepEqual(wd, { dir: work, created: false, problem: '' });
  const userData = paths.dataDirFor(ENV);
  assert.equal(userData, path.join(ROAMING, 'aidinal'));
  const config = { ...configLib.validate({}).config, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'patpc0001' };
  const orbId = paths.newOrbId(config.computer, 1700000000000, () => Buffer.from([0x4c, 0x1a]));
  const rec = { key: 'sonnet#1', orbId, dir: paths.orbDir(userData, orbId), boardName: 'Sonnet', stateFile: path.join(userData, 'state') };
  const files = { settings: path.join(userData, 'generated', 'claude-settings.json'), rules: path.join(userData, 'generated', 'style.md'), board: path.join(app, 'board.json'), data: userData };
  const spec = launch.spawnSpec({ model: 'sonnet', cfg: require('../models.json'), config, tools, rec, files, workdir: wd.dir, extraEnv: {}, smoke: false, baseEnv: ENV });
  assert.equal(spec.error, undefined);
  assert.equal(spec.file, claude);
  assert.equal(spec.cwd, work);
  assert.ok(spec.env.Path.startsWith(PORTABLE + ';'));
  const after = flag => spec.args[spec.args.indexOf(flag) + 1];
  assert.equal(after('--settings'), files.settings);
  assert.equal(after('--append-system-prompt-file'), files.rules);
  assert.ok(!after('--settings').startsWith(app));
  assert.equal(spec.env.AIDINAL_ORB_DIR, path.join(userData, 'orbs', orbId));
});

// ---------- the work folder ----------

const temps = [];
function tmpHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-home-'));
  temps.push(dir);
  return dir;
}
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

test('workdir makes <home>/Claude when no folder is chosen and says it made it', () => {
  const home = tmpHome();
  const first = paths.workdir({ workdir: '' }, { home });
  assert.deepEqual(first, { dir: path.join(home, 'Claude'), created: true, problem: '' });
  assert.ok(fs.statSync(first.dir).isDirectory());
  assert.deepEqual(paths.workdir({}, { home }), { dir: path.join(home, 'Claude'), created: false, problem: '' });
});

test('workdir uses the chosen folder when it exists', () => {
  const home = tmpHome();
  const chosen = path.join(home, 'work');
  fs.mkdirSync(chosen);
  assert.deepEqual(paths.workdir({ workdir: chosen }, { home }), { dir: chosen, created: false, problem: '' });
  assert.equal(fs.existsSync(path.join(home, 'Claude')), false);
});

test('workdir never gives the home folder itself', () => {
  const home = tmpHome();
  for (const chosen of [home, home + path.sep, home.toUpperCase()]) {
    const r = paths.workdir({ workdir: chosen }, { home });
    assert.equal(r.dir, '');
    assert.match(r.problem, /home folder/);
    assert.match(r.problem, /\.$/);
  }
});

test('workdir never gives a missing folder, a relative folder or a file', () => {
  const home = tmpHome();
  const missing = paths.workdir({ workdir: path.join(home, 'nope') }, { home });
  assert.equal(missing.dir, '');
  assert.match(missing.problem, /does not exist/);
  assert.equal(fs.existsSync(path.join(home, 'nope')), false);
  const relative = paths.workdir({ workdir: 'Claude' }, { home });
  assert.equal(relative.dir, '');
  assert.match(relative.problem, /full path/);
  fs.writeFileSync(path.join(home, 'Claude'), 'a file');
  const file = paths.workdir({ workdir: '' }, { home });
  assert.equal(file.dir, '');
  assert.match(file.problem, /\.$/);
});

test('workdir with create off reports a missing <home>/Claude and makes nothing', () => {
  const home = tmpHome();
  const r = paths.workdir({ workdir: '' }, { home, create: false });
  assert.equal(r.dir, '');
  assert.equal(r.created, false);
  assert.match(r.problem, /does not exist yet/);
  assert.equal(fs.existsSync(path.join(home, 'Claude')), false);
});

// ---------- ids and folders ----------

test('newComputerId, newOrbId and orbDir make safe ids', () => {
  const two = () => Buffer.from([0x7f, 0x3a]);
  assert.equal(paths.newComputerId(two), 'pc7f3a');
  const id = paths.newOrbId('sampc7f3a', 1700000000000, () => Buffer.from([0x4c, 0x1a]));
  assert.equal(id, 'sampc7f3a_' + (1700000000000).toString(36) + '_4c1a');
  assert.ok(paths.isOrbId(id));
  const data = path.join(os.tmpdir(), 'data');
  assert.equal(paths.orbDir(data, id), path.join(data, 'orbs', id));
  assert.match(paths.newOrbId('pc0001'), /^pc0001_[a-z0-9]+_[a-f0-9]{4}$/);
});

test('orbDir and newOrbId refuse ids that could leave the orbs folder', () => {
  const data = path.join(os.tmpdir(), 'data');
  for (const bad of ['..', '../x_1_aaaa', 'a_b', 'A_1_aaaa', 'x_1_zzzz', '', null]) {
    assert.equal(paths.isOrbId(bad), false, String(bad));
    assert.throws(() => paths.orbDir(data, bad), /orb id/);
  }
  assert.throws(() => paths.newOrbId('Bad Computer'), /computer id/);
});

test('dataDirFor uses AIDINAL_USERDATA, else APPDATA/aidinal', () => {
  const own = path.join(os.tmpdir(), 'ud');
  assert.equal(paths.dataDirFor({ ...ENV, AIDINAL_USERDATA: own }), own);
  assert.equal(paths.dataDirFor(ENV), path.join(ROAMING, 'aidinal'));
  assert.equal(paths.envGet({ appdata: 'x' }, 'APPDATA'), 'x');
});
