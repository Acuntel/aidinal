'use strict';
// Shared by test/hook-run.test.js and the case files it requires (check-cases.js, overlap-cases.js), so no test file
// passes 800 lines: temp orb folders, a clean environment, running lib/hook-run.js in this process or hook.js as its
// own process, made-up git repos and the tree fingerprint formats.md gives. Every folder is a temp folder, removed after.
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { PassThrough } = require('node:stream');

const hookRun = require('../../../lib/hook-run.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const HOOK = path.join(ROOT, 'hook.js');
const SESSION = '00000000-0000-4000-8000-000000000009';
const LONG = Object.freeze({ timeout: 120000 });
const GUARD_TIMEOUT = Object.freeze({ timeout: 180000 });
// formats.md "Session and checks files": the three parts of a check's tree, each run by cmd /d /c in the repo root.
const TREE_PARTS = Object.freeze(['git diff HEAD --binary | git hash-object --stdin', 'git ls-files -o --exclude-standard | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin-paths | git hash-object --stdin']);
// Made-up keys and commands are built from parts so the repo scanners never see a literal one.
const label = (...p) => p.join('');
const MADE_UP_KEY = label('s', 'k-ant-api03-', 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0Fe');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

function tempDir(name = 'run') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p11-${name}-`));
  temps.push(dir);
  return dir;
}

// A clean environment: nothing from the Claude Code session running these tests leaks in.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)) env[k] = v;
  return { ...env, ...extra };
}

function orbSetup(extra = {}, orbId = 'pc1_orb1') {
  const root = tempDir('orb');
  const dirs = { root, orb: path.join(root, 'data', 'orbs', orbId), data: path.join(root, 'data'), work: path.join(root, 'work'), tmp: path.join(root, 'tmp') };
  for (const d of [dirs.orb, dirs.work, dirs.tmp]) fs.mkdirSync(d, { recursive: true });
  dirs.env = cleanEnv({ AIDINAL_ORB_DIR: dirs.orb, AIDINAL_DATA: dirs.data, CLAUDE_CODE_TMPDIR: dirs.tmp, AIDINAL_GUARD_HEADLESS: '1', ...extra });
  return dirs;
}

// A second orb beside the first, in the same data folder, with its own folder and environment.
function secondOrb(dirs, orbId = 'pc1_orb2') {
  const orb = path.join(dirs.data, 'orbs', orbId);
  fs.mkdirSync(orb, { recursive: true });
  return { ...dirs, orb, env: { ...dirs.env, AIDINAL_ORB_DIR: orb } };
}

function sink() {
  let text = '';
  return { write(s) { text += String(s); return true; }, text: () => text };
}

function stdinOf(value) {
  const s = new PassThrough();
  s.end(typeof value === 'string' ? value : JSON.stringify(value));
  return s;
}

// lib/hook-run.js in this process.
async function run(word, input, env, args = []) {
  const stdout = sink(), stderr = sink();
  const code = await hookRun.main(word, env, stdinOf(input), stdout, stderr, args);
  return { code, out: stdout.text(), err: stderr.text() };
}

// Runs hook.js with a step word; `node` replaces the script and word (['-e', ''] times a bare node start).
function runProcess(word, input, env, args = [], node = [HOOK, word]) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [...node, ...args], { env, windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => resolve({ code, out, err }));
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

const base = (event, dirs, extra = {}) => ({ session_id: SESSION, transcript_path: path.join(dirs.root, 'config', 'projects', 'p', SESSION + '.jsonl'), cwd: dirs.work,
  permission_mode: 'default', hook_event_name: event, ...extra });
const lines = dirs => { try { return fs.readFileSync(path.join(dirs.orb, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeCall = (dirs, file, tool = 'Write', extra = {}) => base('PreToolUse', dirs, { tool_name: tool, tool_use_id: 'toolu_pw',
  tool_input: tool === 'NotebookEdit' ? { notebook_path: file, new_source: 'x' } : { file_path: file, content: 'x' }, ...extra });

// A made-up repo with one commit; origin names its project when given.
function gitRepo(origin = '') {
  const dir = tempDir('repo');
  const git = (...args) => spawnSync('git', ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  if (origin) git('remote', 'add', 'origin', origin);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(dir, 'src', 'prices.md'), 'Prices.\n');
  git('add', 'a.txt', 'src/prices.md');
  git('commit', '-q', '-m', 'first');
  return { dir, git, head: () => git('rev-parse', 'HEAD').stdout.trim() };
}

// The repo's tree fingerprint now, computed as formats.md gives it.
function treeOf(dir) {
  const shell = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c']] : ['sh', ['-c']];
  const partOf = c => spawnSync(shell[0], [...shell[1], c], { cwd: dir, encoding: 'utf8', windowsHide: true }).stdout.trim();
  return TREE_PARTS.map(partOf).join(':');
}

// A few milliseconds, so the next step's clock reads later than the last one's.
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

// The drive's other names for one folder: its volume name, its device, its DOS device link, and (where this computer
// serves its admin share) the share in long and plain form. Only spellings that name the same folder here are kept.
function driveSpellings(folder) {
  const { root } = path.parse(folder);
  const rest = folder.slice(root.length);
  const identity = p => { try { const s = fs.statSync(p, { bigint: true }); return `${s.dev}:${s.ino}`; } catch { return ''; } };
  const want = identity(folder);
  const volume = String(spawnSync('mountvol', [root, '/L'], { encoding: 'utf8', windowsHide: true }).stdout || '').trim();
  const devices = Array.from({ length: 64 }, (_, i) => `\\\\?\\GLOBALROOT\\Device\\HarddiskVolume${i + 1}\\`);
  const prefixes = {
    volume, device: devices.find(d => identity(d + rest) === want) || '', dosDevice: `\\\\?\\GLOBALROOT\\GLOBAL??\\${root[0]}:\\`,
    longShare: `\\\\?\\UNC\\localhost\\${root[0]}$\\`, share: `\\\\localhost\\${root[0]}$\\`,
  };
  return Object.fromEntries(Object.entries(prefixes).filter(([, p]) => p && want && identity(p + rest) === want));
}

const spell = (prefix, file) => prefix + file.slice(path.parse(file).root.length);

module.exports = {
  ROOT, HOOK, SESSION, LONG, GUARD_TIMEOUT, MADE_UP_KEY, label, tempDir, cleanEnv, orbSetup, secondOrb, sink, run, runProcess, base, lines, readJson,
  writeCall, gitRepo, treeOf, tick, driveSpellings, spell,
};
