'use strict';
// How test/guard.test.js runs guard.ps1. Every run is windowless: -Check, -Words, -RenderTo, AIDINAL_GUARD_HEADLESS=1,
// AIDINAL_GUARD_FORCE_ERROR=build, which makes the window step throw before any window exists, or a harness that
// loads the guard's functions and swaps the window for a fake that answers at once. No run starts before the
// preflight passed: a guard without the headless switches (an older one, through a bisect or a revert) would put
// real Approve windows on screen.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { HOOK_HARNESS, BOX_HARNESS } = require('./scripts');

const ROOT = path.join(__dirname, '..', '..', '..');
const GUARD = path.join(ROOT, 'guard.ps1');
const RULES = path.join(ROOT, 'guard-rules.json');
const CASES = path.join(__dirname, 'cases.jsonl');
const RUN_TIMEOUT_MS = 120000;
// A -Check run of a whole case file (2,042 cases in fix round 6) takes 45 to 65 s alone on the build PC and went over
// 120 s at the start of a full npm test, when every test file runs at once. Its time is judged by the calibrated test
// at the end of guard.test.js; this limit only stops a run that hangs.
const CHECK_RUN_TIMEOUT_MS = 360000;
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
// The owner as launch passes them (formats.md, Orb environment): the name for sentences, the id for the board.
const OWNER = 'Pat';
const OWNER_ID = 'pat';
const COMMIT_ARGS = ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.com', '-c', 'commit.gpgsign=false'];

function tempDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-guard-${tag}-`));
}

function cleanEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^AIDINAL_/i.test(k)) env[k] = v;
  for (const [k, v] of Object.entries(extra || {})) if (v !== null && v !== undefined) env[k] = v;
  return env;
}

let preflightPassed = false;

function assertPreflight() {
  if (!preflightPassed) throw new Error('The preflight did not pass, so no guard run may start.');
}

// One asking case through -Check, with empty stdin. A guard that knows -Check prints exactly one verdict line
// and never opens a window there; the guard before this package prints nothing and exits 0 on empty stdin.
function preflight() {
  const dir = tempDir('preflight');
  try {
    const file = path.join(dir, 'one.jsonl');
    fs.writeFileSync(file, JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'sendmail pat@example.com' }, env: {}, files: {} }) + '\n');
    const r = spawnSync('powershell.exe', [...PS_ARGS, '-File', GUARD, '-Check', file], {
      input: '', env: cleanEnv({ AIDINAL_GUARD_HEADLESS: '1' }), cwd: ROOT, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, windowsHide: true,
    });
    const lines = String(r.stdout || '').split(/\r?\n/).filter(l => l.includes('"verdict"'));
    const ok = r.status === 0 && lines.length === 1 && /"verdict":"ask"/.test(lines[0]);
    if (!ok) throw new Error(`guard.ps1 does not answer -Check, so it could open real windows. This file stops here. Exit ${r.status}, ${lines.length} lines.`);
    preflightPassed = true;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Runs guard.ps1. Without FORCE_ERROR the run is always headless, so no Approve window can open.
function runGuard({ args = [], input = '', env = {}, cwd = ROOT, script = GUARD, timeout = RUN_TIMEOUT_MS } = {}) {
  assertPreflight();
  const forced = env.AIDINAL_GUARD_FORCE_ERROR === 'build';
  const runEnv = forced ? env : { ...env, AIDINAL_GUARD_HEADLESS: '1' };
  const started = Date.now();
  const r = spawnSync('powershell.exe', [...PS_ARGS, '-File', script, ...args], {
    input, env: cleanEnv(runEnv), cwd, encoding: 'utf8', timeout, windowsHide: true,
  });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', ms: Date.now() - started };
}

function readCases() {
  return fs.readFileSync(CASES, 'utf8').split(/\r?\n/).filter(l => l.trim()).map(line => {
    try { return JSON.parse(line); } catch { return { name: 'a line that is not JSON', expect: 'block', why: 'unreadable', broken: true }; }
  });
}

// One -Check run: one {verdict, why} per case, and the run's last line {calibrationMs, decisionsMs}.
function runCheckTimed(file, env = {}, script = GUARD) {
  const r = runGuard({ args: ['-Check', file], env, script, timeout: CHECK_RUN_TIMEOUT_MS });
  assert.equal(r.code, 0, `-Check failed: ${r.err}`);
  const lines = r.out.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l));
  const timing = lines.pop();
  assert.ok(timing && Number.isFinite(timing.calibrationMs) && Number.isFinite(timing.decisionsMs), 'the last line is the timing line');
  return { results: lines, timing };
}

function runCheck(file, env = {}, script = GUARD) {
  return runCheckTimed(file, env, script).results;
}

// Writes case objects to a file in dir and runs them through -Check. Returns one {verdict, why} per case.
function checkCases(dir, cases, script = GUARD) {
  const file = path.join(dir, 'cases.jsonl');
  fs.writeFileSync(file, cases.map(c => JSON.stringify({ env: {}, files: {}, ...c })).join('\n'));
  return runCheck(file, {}, script);
}

// Runs a PowerShell harness script that loads the guard's functions itself (it gets -Guard).
function runHarness(text, args, { input = '', env = {}, guard = GUARD } = {}) {
  assertPreflight();
  const dir = tempDir('harness');
  try {
    const script = path.join(dir, 'harness.ps1');
    fs.writeFileSync(script, text);
    const r = spawnSync('powershell.exe', [...PS_ARGS, '-File', script, '-Guard', guard, ...args], {
      input, env: cleanEnv(env), cwd: ROOT, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, windowsHide: true,
    });
    if (r.error) throw r.error;
    return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Runs the hook with the fake window. Returns the exit code, stderr, and what each window would have shown.
function runAnswered(answer, call, env, lock = '') {
  const dir = tempDir('answer');
  try {
    const record = path.join(dir, 'shown.jsonl');
    const args = ['-Answer', answer, '-Record', record, ...(lock ? ['-Lock', lock] : [])];
    const r = runHarness(HOOK_HARNESS, args, { input: JSON.stringify(call), env });
    const shown = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l)) : [];
    return { ...r, shown };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function answeredRun(answer, call, extraEnv = {}) {
  const data = tempDir('data');
  const orb = path.join(data, 'orbs', 'own');
  fs.mkdirSync(orb, { recursive: true });
  const env = { AIDINAL_DATA: data, AIDINAL_ORB_DIR: orb, AIDINAL_OWNER: OWNER_ID, AIDINAL_OWNER_NAME: OWNER, AIDINAL_DRIVE_LEASE: 'turn', ...extraEnv };
  return { data, orb, r: runAnswered(answer, call, env) };
}

// Runs a drive harness (BUSY or LATE) on a call, with the other window's marker written for otherPid.
function driveRun(harness, call, otherPid, stamp, extraArgs = []) {
  const data = tempDir('data');
  const orb = path.join(data, 'orbs', 'own');
  fs.mkdirSync(orb, { recursive: true });
  const record = path.join(data, 'shown.txt');
  const env = { AIDINAL_DATA: data, AIDINAL_ORB_DIR: orb, AIDINAL_OWNER: OWNER_ID, AIDINAL_OWNER_NAME: OWNER, AIDINAL_DRIVE_LEASE: 'turn' };
  const r = runHarness(harness, ['-Record', record, '-OtherPid', String(otherPid), '-Stamp', stamp, ...extraArgs], { input: JSON.stringify(call), env });
  const shown = fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split(/\r?\n/).filter(Boolean) : [];
  return { data, orb, r, shown, lease: fs.existsSync(path.join(orb, 'drive-lease.json')) };
}

function readLog(data) {
  return fs.readFileSync(path.join(data, 'guard-log.txt'), 'utf8').trim().split(/\r?\n/);
}

function guardCopy(dir, rulesText) {
  fs.copyFileSync(GUARD, path.join(dir, 'guard.ps1'));
  fs.cpSync(path.join(ROOT, 'guard'), path.join(dir, 'guard'), { recursive: true });
  if (rulesText !== undefined) fs.writeFileSync(path.join(dir, 'guard-rules.json'), rulesText);
  return path.join(dir, 'guard.ps1');
}

// The words of each {shell, command} line, one list of simple commands per line.
function runWords(lines) {
  const dir = tempDir('words');
  try {
    const file = path.join(dir, 'words.jsonl');
    fs.writeFileSync(file, lines.map(([shell, command]) => JSON.stringify({ shell, command })).join('\n'));
    const r = runGuard({ args: ['-Words', file] });
    assert.equal(r.code, 0, r.err);
    return r.out.split(/\r?\n/).filter(l => l.trim()).map(l => JSON.parse(l));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Runs the guard's own Format-Box on text given as UTF-16 code units in hex, so characters that JSON cannot
// carry (a lone surrogate) reach it too.
function formatBox(text) {
  const units = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16)).join(',');
  const r = runHarness(BOX_HARNESS, ['-Units', units]);
  assert.equal(r.code, 0, r.err);
  return String.fromCharCode(...r.out.trim().split(/\r?\n/).pop().split(',').map(h => parseInt(h, 16)));
}

// A small PNG reader (8-bit RGB or RGBA, not interlaced), enough to check the rendered picture.
function readPng(buf) {
  assert.equal(buf.toString('latin1', 1, 4), 'PNG');
  let pos = 8; let width = 0; let height = 0; let type = 0; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos); const kind = buf.toString('latin1', pos + 4, pos + 8); const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9]; assert.equal(data[8], 8); assert.equal(data[12], 0); }
    if (kind === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp; const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]; const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0; const c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
      px[y * stride + x] = (v + [0, a, b, (a + b) >> 1, paeth][f]) & 255;
    }
  }
  return { width, height, at: (x, y) => { const i = (Math.round(y) * width + Math.round(x)) * bpp; return [px[i], px[i + 1], px[i + 2]]; } };
}

function hex(rgb) { return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase(); }
function near(rgb, want, tol) {
  const w = [1, 3, 5].map(i => parseInt(want.slice(i, i + 2), 16));
  return rgb.every((v, i) => Math.abs(v - w[i]) <= tol);
}

function render(env, extraArgs = []) {
  const dir = tempDir('render');
  const png = path.join(dir, 'guard.png');
  const r = runGuard({ args: ['-RenderTo', png, ...extraArgs], env });
  assert.equal(r.code, 0, r.err);
  const report = JSON.parse(r.out.trim().split(/\r?\n/).pop());
  const image = readPng(fs.readFileSync(png));
  fs.rmSync(dir, { recursive: true, force: true });
  return { report, image };
}

function renderSample(call, env = {}) {
  const dir = tempDir('sample');
  try {
    const sample = path.join(dir, 'call.json');
    fs.writeFileSync(sample, JSON.stringify(call));
    return render(env, ['-Sample', sample]).report.parts;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { env: cleanEnv(), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

// A repository in dir with one commit on main and the branch fix checked out.
function makeRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  fs.writeFileSync(path.join(dir, 'rooms.txt'), 'kitchen\n');
  git(dir, ['add', 'rooms.txt']);
  git(dir, [...COMMIT_ARGS, 'commit', '-q', '-m', 'rooms']);
  git(dir, ['checkout', '-q', '-b', 'fix']);
  return dir;
}

// formats.md's three tree commands, run exactly as lib/hook-run.js runs them: cmd /d /c in the repo root.
const TREE_PARTS = [
  'git diff HEAD --binary | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin-paths | git hash-object --stdin',
];

function nodeTree(repo) {
  const comspec = process.env.ComSpec || path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  return TREE_PARTS.map(part => {
    const r = spawnSync(comspec, ['/d', '/c', part], { cwd: repo, env: { ...cleanEnv(), GIT_OPTIONAL_LOCKS: '0' }, encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(r.status, 0, r.stderr);
    return String(r.stdout).trim();
  }).join(':');
}

module.exports = {
  ROOT, GUARD, RULES, CASES, RUN_TIMEOUT_MS, PS_ARGS, OWNER, OWNER_ID, COMMIT_ARGS,
  tempDir, cleanEnv, assertPreflight, preflight, runGuard, readCases, runCheck, runCheckTimed, checkCases, runHarness, runAnswered,
  answeredRun, driveRun, readLog, guardCopy, runWords, formatBox, readPng, hex, near, render, renderSample,
  git, makeRepo, nodeTree,
};
