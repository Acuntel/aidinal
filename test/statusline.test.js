'use strict';
// lib/statusline.js: Claude Code's status line command. It saves meter.json only when something changed, and it
// needs only fs, path and crypto, so a copy runs from any folder under cmd, PowerShell and Git Bash.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PassThrough } = require('node:stream');

const statusline = require('../lib/statusline.js');
const hookSettings = require('../lib/hook-settings.js');
const configLib = require('../lib/config.js');

const SOURCE = path.join(__dirname, '..', 'lib', 'statusline.js');
const LONG = { timeout: 180000 };
const SAMPLE = {
  hook_event_name: 'Status', session_id: '00000000-0000-4000-8000-000000000001', cwd: path.join('D:', 'work'),
  model: { id: 'claude-fable-5-2', display_name: 'Fable 5.2' }, version: '2.1.339',
  cost: { total_cost_usd: 0.0421, total_duration_ms: 5000, total_api_duration_ms: 900, total_lines_added: 3, total_lines_removed: 1 },
  context_window: { total_input_tokens: 12000, total_output_tokens: 400, context_window_size: 200000, used_percentage: 6 },
  rate_limits: { five_hour: { used_percentage: 12, resets_at: 1765000000 }, seven_day: { used_percentage: 34, resets_at: 1765300000 } },
};

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p09-${name}-`));
  temps.push(dir);
  return dir;
}

function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)) env[k] = v;
  return { ...env, ...extra };
}

function sink() {
  let text = '';
  return { write(s) { text += String(s); return true; }, text: () => text };
}

async function run(input, env) {
  const stdin = new PassThrough();
  stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  const stdout = sink();
  const code = await statusline.main(stdin, stdout, env);
  return { code, out: stdout.text() };
}

test('toMeter keeps the model, tokens, effort, context, cost and limits in the meter shape', () => {
  assert.deepEqual(statusline.toMeter(SAMPLE, 42), {
    v: 1, at: 42, model: 'Fable 5.2', modelId: 'claude-fable-5-2', tokens: { in: 12000, out: 400 }, effort: '', contextPct: 6, costUsd: 0.0421,
    limits: { five_hour: { used_percentage: 12, resets_at: 1765000000 }, seven_day: { used_percentage: 34, resets_at: 1765300000 } },
  });
});

test('toMeter keeps no account, email or odd value, and fills what is missing plainly', () => {
  const email = 'pat@example.com';
  const odd = {
    ...SAMPLE, account: { email, name: 'Pat' }, model: { id: 'claude-fable-5-2', display_name: email },
    rate_limits: { five_hour: { used_percentage: 12, owner: email, note: 'x'.repeat(500), deep: { a: { b: { c: 1 } } } }, 'bad key!': 1 },
  };
  const meter = statusline.toMeter(odd, 1);
  assert.ok(!JSON.stringify(meter).includes('@'));
  assert.ok(!JSON.stringify(meter).includes('Pat'));
  assert.equal(meter.model, '');
  assert.deepEqual(meter.limits, { five_hour: { used_percentage: 12 } });
  assert.deepEqual(statusline.toMeter({}, 1), { v: 1, at: 1, model: '', modelId: '', tokens: { in: 0, out: 0 }, effort: '', contextPct: null, costUsd: null, limits: null });
  assert.deepEqual(statusline.toMeter(null, 1).tokens, { in: 0, out: 0 });
  assert.equal(statusline.toMeter({ cost: { total_cost_usd: -1 }, context_window: { total_input_tokens: 'many' } }, 1).costUsd, null);
  assert.equal(statusline.toMeter({ model: 'claude-fable-5-2' }, 1).modelId, 'claude-fable-5-2');
  assert.equal(statusline.toMeter({ rate_limits: { five_hour: { used_percentage: Infinity } } }, 1).limits, null);
});

// Claude Code 2.1.358's status JSON before the first answer, as it came (TC Step 0), with every folder and the session
// replaced by made-up words.
const REAL_358 = {
  session_id: '00000000-0000-4000-8000-000000000358', transcript_path: 'cut', cwd: 'cut', scratchpad_dir: 'cut', effort: { level: 'xhigh' },
  model: { id: 'claude-opus-5-6', display_name: 'Opus 5.6' }, workspace: { current_dir: 'cut', project_dir: 'cut', added_dirs: [] }, version: '2.1.358',
  output_style: { name: 'default' }, cost: { total_cost_usd: 0, total_duration_ms: 30309, total_api_duration_ms: 0, total_lines_added: 0, total_lines_removed: 0 },
  context_window: { total_input_tokens: 0, total_output_tokens: 0, context_window_size: 1000000, current_usage: null, used_percentage: null, remaining_percentage: null },
  exceeds_200k_tokens: false, fast_mode: false, thinking: { enabled: true }, rate_limits: { seven_day: { used_percentage: 20, resets_at: 1798574400 } },
};
const withWindow = more => ({ ...REAL_358, context_window: { ...REAL_358.context_window, ...more } });

test('toMeter keeps Claude Code\'s effort and its own context percentage from the real 2.1.358 status, before the first answer', () => {
  const m = statusline.toMeter(REAL_358, 7);
  assert.equal(m.effort, 'xhigh');
  assert.equal(m.contextPct, null, 'Claude Code has not reported a percentage yet');
  assert.deepEqual(m.tokens, { in: 0, out: 0 });
  assert.equal(m.model, 'Opus 5.6');
  assert.equal(m.modelId, 'claude-opus-5-6');
});

test('contextPct is Claude Code\'s used_percentage to a tenth, only a number from 0 to 1000, and never worked out from current_usage', () => {
  const pct = more => statusline.toMeter(withWindow(more), 1).contextPct;
  assert.equal(pct({ used_percentage: 23.5 }), 23.5);
  assert.equal(pct({ used_percentage: 15.04 }), 15);
  assert.equal(pct({ used_percentage: 0 }), 0);
  assert.equal(pct({ used_percentage: 1000 }), 1000);
  assert.equal(pct({ used_percentage: 5000 }), null);
  assert.equal(pct({ used_percentage: -1 }), null);
  assert.equal(pct({ used_percentage: '15' }), null);
  assert.equal(pct({ used_percentage: Infinity }), null);
  assert.equal(pct({ used_percentage: null, total_input_tokens: 151000, current_usage: { input_tokens: 2000, output_tokens: 300, cache_creation_input_tokens: 9000, cache_read_input_tokens: 140000 } }),
    null, 'no fallback: a share of the auto-compact window cannot be worked out from the status JSON');
});

test('effort is Claude Code\'s own short lower-case word, else empty', () => {
  const effort = level => statusline.toMeter({ ...REAL_358, effort: level === undefined ? undefined : { level } }, 1).effort;
  assert.equal(effort('max'), 'max');
  assert.equal(effort('low'), 'low');
  assert.equal(effort('X HIGH!'), '');
  assert.equal(effort('a'.repeat(40)), '');
  assert.equal(effort(3), '');
  assert.equal(effort(undefined), '');
  assert.equal(statusline.toMeter({ ...REAL_358, effort: 'xhigh' }, 1).effort, '', 'only effort.level counts');
});

test('a run whose content did not change sets meter.json\'s modified time to now and leaves its words alone', async () => {
  const orb = tempDir('touch');
  const env = cleanEnv({ AIDINAL_ORB_DIR: orb });
  const file = path.join(orb, 'meter.json');
  await run(REAL_358, env);
  const written = fs.readFileSync(file, 'utf8');
  const hourAgo = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(file, hourAgo, hourAgo);
  const before = Date.now();
  await run(REAL_358, env);
  assert.equal(fs.readFileSync(file, 'utf8'), written, 'the words are the same');
  assert.ok(fs.statSync(file).mtimeMs >= before - 2, 'the modified time says this run reported it');
  const next = withWindow({ used_percentage: 15 });
  await run(next, env);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).contextPct, 15, 'a new percentage is a change, so it is written');
  await run({ ...next, effort: { level: 'max' } }, env);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).effort, 'max', 'a new effort is a change too');
  assert.deepEqual(fs.readdirSync(orb), ['meter.json']);
});

test('main writes meter.json only when something changed, and prints one short line', async () => {
  const orb = tempDir('meter');
  const env = cleanEnv({ AIDINAL_ORB_DIR: orb });
  const file = path.join(orb, 'meter.json');
  const first = await run(SAMPLE, env);
  assert.equal(first.code, 0);
  assert.equal(first.out, 'Fable 5.2  12.4k tokens  $0.04\n');
  const written = fs.readFileSync(file, 'utf8');
  const stamp = fs.statSync(file).mtimeMs;
  await new Promise(resolve => setTimeout(resolve, 30));
  await run(SAMPLE, env);
  assert.equal(fs.readFileSync(file, 'utf8'), written, 'the same status leaves the content alone');
  assert.ok(fs.statSync(file).mtimeMs >= stamp, 'and its modified time is now at or after the earlier one');
  await run({ ...SAMPLE, context_window: { ...SAMPLE.context_window, total_output_tokens: 900 } }, env);
  const next = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(next.tokens, { in: 12000, out: 900 });
  assert.ok(next.at >= JSON.parse(written).at);
  assert.deepEqual(fs.readdirSync(orb), ['meter.json'], 'no temp file is left behind');
});

test('main prints a line and writes nothing without an orb folder or with unreadable input', async () => {
  const orb = tempDir('meter');
  assert.deepEqual(await run(SAMPLE, cleanEnv()), { code: 0, out: 'Fable 5.2  12.4k tokens  $0.04\n' });
  assert.deepEqual(await run(SAMPLE, cleanEnv({ AIDINAL_ORB_DIR: 'relative' })), { code: 0, out: 'Fable 5.2  12.4k tokens  $0.04\n' });
  const bad = await run('not json', cleanEnv({ AIDINAL_ORB_DIR: orb }));
  assert.equal(bad.code, 0);
  assert.equal(bad.out, 'Claude Code\n');
  assert.deepEqual(fs.readdirSync(orb), []);
  const big = await run({ ...SAMPLE, model: {}, cost: {}, context_window: { total_input_tokens: 2500000, total_output_tokens: 1 } }, cleanEnv());
  assert.equal(big.out, 'Claude Code  2.5M tokens\n');
  const small = await run({ model: { display_name: 'Fable 5.2' }, context_window: { total_input_tokens: 800 } }, cleanEnv());
  assert.equal(small.out, 'Fable 5.2  800 tokens\n');
});

test('statusline.js needs only fs, path and crypto', () => {
  const text = fs.readFileSync(SOURCE, 'utf8');
  const needs = [...text.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m => m[1].replace(/^node:/, ''));
  assert.deepEqual([...new Set(needs)].sort(), ['crypto', 'fs', 'path']);
});

// ---------- the command, in every shell, with node and the app in folders whose names have spaces ----------

function withPath(env, value) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== 'path'));
  return { ...out, Path: value };
}

function nodeInSpacedFolder() {
  const dir = path.dirname(process.execPath);
  if (dir.includes(' ')) return dir;
  const spaced = path.join(tempDir('node'), 'node with space');
  fs.mkdirSync(spaced);
  try { fs.linkSync(process.execPath, path.join(spaced, 'node.exe')); } catch { fs.copyFileSync(process.execPath, path.join(spaced, 'node.exe')); }
  return spaced;
}

function gitBash() {
  const programs = [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean).map(p => path.join(p, 'Git', 'bin', 'bash.exe'));
  const where = spawnSync('where', ['git'], { encoding: 'utf8', windowsHide: true });
  const fromGit = String(where.stdout || '').split(/\r?\n/).filter(Boolean).flatMap(g => [path.join(path.dirname(g), '..', 'bin', 'bash.exe'), path.join(path.dirname(g), '..', '..', 'bin', 'bash.exe')]);
  return [...programs, ...fromGit].find(f => fs.existsSync(f)) || '';
}

test('the statusLine command runs under cmd /c, powershell -Command and Git Bash -c with node and the app in spaced folders', { ...LONG, skip: process.platform !== 'win32' }, () => {
  const app = path.join(tempDir('app'), 'Covort app folder');
  fs.mkdirSync(path.join(app, 'lib'), { recursive: true });
  fs.copyFileSync(SOURCE, path.join(app, 'lib', 'statusline.js'));
  const config = configLib.validate({}).config;
  const command = hookSettings.build({ root: app, tools: { node: process.execPath, powershell: 'powershell.exe' }, config }).statusLine.command;
  const system = process.env.SystemRoot || path.join('C:', path.sep, 'Windows');
  const pathVar = [nodeInSpacedFolder(), path.join(system, 'System32'), system].join(';');
  const bash = gitBash();
  assert.ok(bash, 'Git Bash was not found on this computer.');
  const shells = {
    cmd: [process.env.ComSpec || path.join(system, 'System32', 'cmd.exe'), ['/d', '/s', '/c', `"${command}"`], true],
    powershell: [path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', command], false],
    bash: [bash, ['-c', command], false],
  };
  let tokens = 100;
  for (const [name, [file, args, verbatim]] of Object.entries(shells)) {
    tokens += 1;
    const orb = tempDir('orb');
    const input = JSON.stringify({ ...SAMPLE, context_window: { ...SAMPLE.context_window, total_output_tokens: tokens } });
    const env = withPath(cleanEnv({ AIDINAL_ORB_DIR: orb }), pathVar);
    const r = spawnSync(file, args, { input, env, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: verbatim, timeout: 60000 });
    assert.equal(r.status, 0, `${name}: ${r.stderr || (r.error && r.error.message)}`);
    assert.match(r.stdout, /^Fable 5\.2 {2}12\.\dk tokens {2}\$0\.04\r?\n$/, name);
    assert.equal(JSON.parse(fs.readFileSync(path.join(orb, 'meter.json'), 'utf8')).tokens.out, tokens, name);
  }
});
