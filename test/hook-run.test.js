'use strict';
// lib/hook-run.js (with lib/bg-output.js and tools/capture-hooks.js): one hook input to one event line, the per-shell
// files, session.json, the context print, checks.json, the drive lease, the prewrite gate and today's board.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { PassThrough } = require('node:stream');

const hookRun = require('../lib/hook-run.js');
const bgOutput = require('../lib/bg-output.js');
const { findProblems } = require('../tools/scrub-fixture.js');

const ROOT = path.resolve(__dirname, '..');
const HOOK = path.join(ROOT, 'hook.js');
const CAPTURE = path.join(ROOT, 'tools', 'capture-hooks.js');
const FIXTURES = path.join(__dirname, 'fixtures', 'hooks', 'inputs.json');
const SESSION = '00000000-0000-4000-8000-000000000009';
const LONG = { timeout: 120000 };
// Made-up keys and commands are built from parts so the repo scanners never see a literal one.
const label = (...p) => p.join('');
const MADE_UP_KEY = label('s', 'k-ant-api03-', 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0Fe');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(name = 'run') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p09-${name}-`));
  temps.push(dir);
  return dir;
}

// A clean environment: nothing from the Claude Code session running these tests leaks in.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)) env[k] = v;
  return { ...env, ...extra };
}

function orbSetup(extra = {}) {
  const root = tempDir('orb');
  const dirs = { root, orb: path.join(root, 'data', 'orbs', 'pc1_orb1'), data: path.join(root, 'data'), work: path.join(root, 'work'), tmp: path.join(root, 'tmp') };
  for (const d of [dirs.orb, dirs.work, dirs.tmp]) fs.mkdirSync(d, { recursive: true });
  dirs.env = cleanEnv({ AIDINAL_ORB_DIR: dirs.orb, AIDINAL_DATA: dirs.data, CLAUDE_CODE_TMPDIR: dirs.tmp, AIDINAL_GUARD_HEADLESS: '1', ...extra });
  return dirs;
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

const base = (event, dirs, extra = {}) => ({ session_id: SESSION, transcript_path: path.join(dirs.root, 'config', 'projects', 'p', SESSION + '.jsonl'), cwd: dirs.work, permission_mode: 'default', hook_event_name: event, ...extra });
const lines = dirs => { try { return fs.readFileSync(path.join(dirs.orb, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const listAll = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []);

// ---------- toEvent ----------

test('the hook fixtures pass the scrubber and say where each shape comes from', () => {
  const text = fs.readFileSync(FIXTURES, 'utf8');
  assert.deepEqual(findProblems(text), []);
  const doc = JSON.parse(text);
  assert.ok(doc.fixtures.length >= 30);
  for (const f of doc.fixtures) assert.match(f.source, /toolUseResult|binary|made up/, f.name);
});

test('toEvent gives the exact line for each fixture', () => {
  const doc = JSON.parse(fs.readFileSync(FIXTURES, 'utf8'));
  for (const f of doc.fixtures) {
    assert.deepEqual(hookRun.toEvent(f.word, f.input, doc.now, f.facts), f.line, f.name);
  }
});

test('toEvent keeps commands, output, errors and keys out of every line, and lines stay under 8 KB', () => {
  const cmd = label('curl -u pat:', 'Hunter2abcdef', ' https://example.com && echo ') + MADE_UP_KEY;
  const input = { session_id: SESSION, tool_name: 'Bash', tool_use_id: 'toolu_x1', tool_input: { command: cmd, description: 'Fetch with ' + MADE_UP_KEY }, error: 'failed: ' + MADE_UP_KEY, tool_response: { stdout: MADE_UP_KEY, stderr: cmd } };
  for (const word of ['pre', 'post', 'fail']) {
    const json = JSON.stringify(hookRun.toEvent(word, input, 1));
    assert.ok(!json.includes('curl') && !json.includes('Hunter2') && !json.includes(MADE_UP_KEY.slice(0, 12)), json);
  }
  const huge = { session_id: SESSION, last_assistant_message: '**Did**\n' + Array.from({ length: 400 }, (_, i) => `- Step ${i} done with a fairly long sentence about the work.`).join('\n'),
    background_tasks: Array.from({ length: 900 }, (_, i) => ({ id: 'b' + String(i).padStart(8, '0'), type: 'shell', status: 'running' })) };
  const line = hookRun.toEvent('stop', huge, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(line)) < 8 * 1024);
  assert.ok(line.did.length <= 8 && line.did.length > 0);
});

test('toEvent reads only what it knows and returns null for an unknown word or input', () => {
  assert.equal(hookRun.toEvent('nope', {}, 1), null);
  assert.equal(hookRun.toEvent('pre', null, 1), null);
  assert.equal(hookRun.toEvent('pre', [], 1), null);
  assert.equal(hookRun.toEvent('pre', { tool_name: { a: 1 } }, 1).tool, '');
  const odd = hookRun.toEvent('pre', { tool_name: 'Bash', tool_use_id: '../../x', tool_input: 'not an object' }, 1);
  assert.equal(odd.id, '');
  assert.equal(odd.say, 'Running a command');
  assert.equal(hookRun.toEvent('session', { source: 'something-new' }, 1).source, 'something-new');
  assert.deepEqual(hookRun.toEvent('stop', { last_assistant_message: 42 }, 1), { t: 1, e: 'stop' });
});

// ---------- bg-output ----------

test('bg-output finds <tmp>/claude/*/<top session>/tasks/<id>.output, also for a shell started inside a sub-agent', () => {
  const tmp = tempDir('bg');
  const tasks = path.join(tmp, 'claude', '0f1e2d3c4b5a6978', SESSION, 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  fs.mkdirSync(path.join(tmp, 'claude', 'another-project'), { recursive: true });
  const file = path.join(tasks, 'b1a2c3d4e.output');
  fs.writeFileSync(file, '');
  assert.equal(bgOutput.find({ tmpRoot: tmp, sessionId: SESSION, taskId: 'b1a2c3d4e' }), file);
  assert.equal(bgOutput.find({ tmpRoot: tmp, sessionId: SESSION, taskId: 'bmissing0' }), '');
  assert.equal(bgOutput.find({ tmpRoot: tmp, sessionId: '00000000-0000-4000-8000-00000000000f', taskId: 'b1a2c3d4e' }), '');
  for (const bad of [{ taskId: '../b1a2c3d4e' }, { sessionId: '..' }, { tmpRoot: 'relative' }, { taskId: '' }, { tmpRoot: path.join(tmp, 'nowhere') }]) {
    assert.equal(bgOutput.find({ tmpRoot: tmp, sessionId: SESSION, taskId: 'b1a2c3d4e', ...bad }), '', JSON.stringify(bad));
  }
  assert.equal(bgOutput.find(null), '');
});

test('bg-output prefers backgroundOutputPath when given, and honours CLAUDE_CODE_TMPDIR before TEMP and TMP', () => {
  const given = path.join(tempDir('bg'), 'given.output');
  assert.equal(bgOutput.find({ tmpRoot: 'relative', sessionId: SESSION, taskId: 'x', given }), given);
  assert.equal(bgOutput.find({ tmpRoot: tempDir('bg'), sessionId: SESSION, taskId: 'b1', given: 'relative.output' }), '');
  const env = { CLAUDE_CODE_TMPDIR: path.join('D:', 'ct'), TEMP: path.join('D:', 'temp'), TMP: path.join('D:', 'tmp') };
  assert.equal(bgOutput.tmpRootOf(env), env.CLAUDE_CODE_TMPDIR);
  assert.equal(bgOutput.tmpRootOf({ TEMP: env.TEMP, TMP: env.TMP }), env.TEMP);
  assert.equal(bgOutput.tmpRootOf({ tmp: env.TMP }), env.TMP);
  assert.equal(bgOutput.tmpRootOf({}), os.tmpdir());
  const fakeFs = { readdirSync: () => { throw new Error('denied'); }, existsSync: () => true };
  assert.equal(bgOutput.find({ tmpRoot: tempDir('bg'), sessionId: SESSION, taskId: 'b1' }, fakeFs), '');
});

// ---------- main: lines and per-shell files ----------

test('a shell\'s command goes only to shells/<id>.json and its output and error only to shells/<id>.out', async () => {
  const dirs = orbSetup();
  const cmd = label('curl -u pat:', 'Hunter2abcdef', ' https://example.com; echo ') + MADE_UP_KEY;
  const ok = { tool_name: 'Bash', tool_use_id: 'toolu_ok1', tool_input: { command: cmd, description: 'Fetch the prices' } };
  assert.equal((await run('pre', base('PreToolUse', dirs, ok), dirs.env)).code, 0);
  assert.equal((await run('post', base('PostToolUse', dirs, { ...ok, tool_response: { stdout: 'out ' + MADE_UP_KEY, stderr: 'warn' } }), dirs.env)).code, 0);
  const bad = { tool_name: 'Bash', tool_use_id: 'toolu_bad1', tool_input: { command: 'npm test ' + MADE_UP_KEY, description: 'Run the tests' } };
  await run('pre', base('PreToolUse', dirs, bad), dirs.env);
  await run('fail', base('PostToolUseFailure', dirs, { ...bad, error: 'Exit code 1\nleaked ' + MADE_UP_KEY, is_interrupt: false }), dirs.env);
  const events = fs.readFileSync(path.join(dirs.orb, 'events.jsonl'), 'utf8');
  for (const secret of [cmd, 'curl', MADE_UP_KEY.slice(0, 12), 'Exit code 1', 'warn']) assert.ok(!events.includes(secret), `events.jsonl holds ${secret}`);
  const shell = readJson(path.join(dirs.orb, 'shells', 'toolu_ok1.json'));
  assert.equal(shell.v, 1);
  assert.equal(shell.cmd, cmd);
  assert.equal(shell.desc, 'Fetch the prices');
  assert.equal(shell.shell, 'Bash');
  assert.equal(shell.bg, false);
  assert.equal(shell.out, '');
  assert.equal(typeof shell.startedAt, 'number');
  assert.equal(fs.readFileSync(path.join(dirs.orb, 'shells', 'toolu_ok1.out'), 'utf8'), 'out ' + MADE_UP_KEY + '\nwarn');
  assert.equal(fs.readFileSync(path.join(dirs.orb, 'shells', 'toolu_bad1.out'), 'utf8'), 'Exit code 1\nleaked ' + MADE_UP_KEY);
  const [pre, post, , fail] = lines(dirs);
  assert.equal(pre.e, 'pre');
  assert.equal(post.out, path.join(dirs.orb, 'shells', 'toolu_ok1.out'));
  assert.ok(post.ms >= 0);
  assert.deepEqual([fail.e, fail.ok, fail.say, fail.out], ['fail', false, 'Run the tests did not work.', path.join(dirs.orb, 'shells', 'toolu_bad1.out')]);
});

test('a background shell\'s file names its output file, found when the version did not give it', async () => {
  const dirs = orbSetup();
  const tasks = path.join(dirs.tmp, 'claude', '0f1e2d3c4b5a6978', SESSION, 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  fs.writeFileSync(path.join(tasks, 'b1a2c3d4e.output'), 'line 1\n');
  const input = { tool_name: 'Bash', tool_use_id: 'toolu_bg1', tool_input: { command: 'npm run build', description: 'Build', run_in_background: true } };
  await run('pre', base('PreToolUse', dirs, input), dirs.env);
  await run('post', base('PostToolUse', dirs, { ...input, tool_response: { stdout: '', stderr: '', backgroundTaskId: 'b1a2c3d4e' } }), dirs.env);
  const shell = readJson(path.join(dirs.orb, 'shells', 'toolu_bg1.json'));
  assert.equal(shell.bg, true);
  assert.equal(shell.out, path.join(tasks, 'b1a2c3d4e.output'));
  assert.equal(lines(dirs)[1].out, path.join(tasks, 'b1a2c3d4e.output'));
  assert.equal(fs.existsSync(path.join(dirs.orb, 'shells', 'toolu_bg1.out')), false);
  const late = { tool_name: 'Monitor', tool_use_id: 'toolu_mon1', agent_id: 'a0000aaaabbbbcccc', tool_input: { command: 'tail -f x.log', description: 'Watch' } };
  await run('post', base('PostToolUse', dirs, { ...late, tool_response: { taskId: 'b1a2c3d4e', persistent: false } }), dirs.env);
  const mon = readJson(path.join(dirs.orb, 'shells', 'toolu_mon1.json'));
  assert.deepEqual([mon.shell, mon.bg, mon.agent, mon.out], ['Monitor', true, 'a0000aaaabbbbcccc', path.join(tasks, 'b1a2c3d4e.output')]);
});

test('a shell file keeps the last 64 KB of output, and a bad tool id gets no file', async () => {
  const dirs = orbSetup();
  const big = 'x'.repeat(70 * 1024) + 'END';
  await run('post', base('PostToolUse', dirs, { tool_name: 'PowerShell', tool_use_id: 'toolu_big', tool_input: { command: 'dir', description: 'List' }, tool_response: { stdout: big } }), dirs.env);
  const out = fs.readFileSync(path.join(dirs.orb, 'shells', 'toolu_big.out'), 'utf8');
  assert.equal(Buffer.byteLength(out), 64 * 1024);
  assert.ok(out.endsWith('END'));
  await run('post', base('PostToolUse', dirs, { tool_name: 'Bash', tool_use_id: '..\\..\\evil', tool_input: { command: 'x' }, tool_response: { stdout: 'y' } }), dirs.env);
  assert.deepEqual(fs.readdirSync(path.join(dirs.orb, 'shells')).sort(), ['toolu_big.json', 'toolu_big.out']);
});

// ---------- main: session, context and prompt ----------

test('SessionStart writes session.json and prints context.txt for clear, compact and resume, and the prompt prints it only when it changed', async () => {
  const dirs = orbSetup();
  const ctxFile = path.join(dirs.orb, 'context.txt');
  fs.writeFileSync(ctxFile, '<aidinal>\nYou are "Shop", one of Pat\'s orbs.\n</aidinal>');
  const start = await run('session', base('SessionStart', dirs, { source: 'startup' }), dirs.env);
  assert.equal(start.out, '');
  const session = readJson(path.join(dirs.orb, 'session.json'));
  assert.deepEqual({ ...session, at: 0 }, { v: 1, session: SESSION, source: 'startup', at: 0 });
  const p1 = await run('prompt', base('UserPromptSubmit', dirs, { prompt: 'Wire the totals' }), dirs.env);
  assert.match(p1.out, /You are "Shop"/);
  const p2 = await run('prompt', base('UserPromptSubmit', dirs, { prompt: 'Next' }), dirs.env);
  assert.equal(p2.out, '');
  fs.writeFileSync(ctxFile, '<aidinal>\nYou are "Shop", one of Pat\'s orbs. Brady is on the price book.\n</aidinal>');
  const p3 = await run('prompt', base('UserPromptSubmit', dirs, { prompt: 'Again' }), dirs.env);
  assert.match(p3.out, /Brady is on the price book/);
  for (const source of ['clear', 'compact', 'resume']) {
    const r = await run('session', base('SessionStart', dirs, { source }), dirs.env);
    assert.match(r.out, /Brady is on the price book/, source);
    assert.equal(readJson(path.join(dirs.orb, 'session.json')).source, source);
    assert.equal((await run('prompt', base('UserPromptSubmit', dirs, { prompt: 'x' }), dirs.env)).out, '', `the prompt after ${source} prints nothing new`);
  }
  await run('session', base('SessionStart', dirs, { source: 'startup' }), dirs.env);
  assert.match((await run('prompt', base('UserPromptSubmit', dirs, { prompt: 'x' }), dirs.env)).out, /Brady/, 'a new process sees the block again');
  const all = lines(dirs);
  const printed = all.filter(l => l.ctx);
  assert.ok(printed.length >= 5);
  for (const l of printed) assert.match(l.ctx, /^[0-9a-f]{16}$/);
  assert.equal(all.filter(l => l.e === 'session').length, 5);
});

test('without context.txt nothing is printed and nothing breaks', async () => {
  const dirs = orbSetup();
  assert.deepEqual(await run('session', base('SessionStart', dirs, { source: 'clear' }), dirs.env), { code: 0, out: '', err: '' });
  assert.deepEqual(await run('prompt', base('UserPromptSubmit', dirs, { prompt: 'x' }), dirs.env), { code: 0, out: '', err: '' });
});

// ---------- main: checks and the drive lease ----------

function gitRepo() {
  const dir = tempDir('repo');
  const git = (...args) => spawnSync('git', ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.com', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'first');
  return { dir, git };
}

function treeOf(dir) {
  const shell = process.platform === 'win32' ? ['cmd.exe', ['/d', '/c']] : ['sh', ['-c']];
  const partOf = c => spawnSync(shell[0], [...shell[1], c], { cwd: dir, encoding: 'utf8', windowsHide: true }).stdout.trim();
  return ['git diff HEAD --binary | git hash-object --stdin', 'git ls-files -o --exclude-standard | git hash-object --stdin',
    'git ls-files -o --exclude-standard | git hash-object --stdin-paths | git hash-object --stdin'].map(partOf).join(':');
}

test('a successful check command records head, tree and ok; its failure or a later write in the repo sets ok false', LONG, async () => {
  const repo = gitRepo();
  fs.writeFileSync(path.join(repo.dir, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(repo.dir, 'new.txt'), 'new\n');
  const dirs = orbSetup({ AIDINAL_CHECKS: JSON.stringify(['npm test', 'npm run lint']) });
  const check = { tool_name: 'Bash', tool_use_id: 'toolu_c1', cwd: repo.dir, tool_input: { command: 'npm  test', description: 'Run the tests' } };
  await run('post', base('PostToolUse', dirs, { ...check, cwd: repo.dir, tool_response: { stdout: 'ok' } }), dirs.env);
  const checks = readJson(path.join(dirs.orb, 'checks.json'));
  const head = repo.git('rev-parse', 'HEAD').stdout.trim();
  assert.equal(checks.v, 1);
  assert.equal(fs.realpathSync.native(checks.repo).toLowerCase(), fs.realpathSync.native(repo.dir).toLowerCase());
  assert.equal(checks.head, head);
  assert.equal(checks.tree, treeOf(repo.dir));
  assert.match(checks.tree, /^[0-9a-f]{40}:[0-9a-f]{40}:[0-9a-f]{40}$/);
  assert.equal(checks.cmd, 'sha256:' + crypto.createHash('sha256').update('npm test').digest('hex').slice(0, 12));
  assert.equal(checks.ok, true);
  assert.equal(typeof checks.at, 'number');
  await run('fail', base('PostToolUseFailure', dirs, { ...check, cwd: repo.dir, error: 'Exit code 1', is_interrupt: false }), dirs.env);
  assert.equal(readJson(path.join(dirs.orb, 'checks.json')).ok, false);
  await run('post', base('PostToolUse', dirs, { ...check, cwd: repo.dir, tool_response: { stdout: 'ok' } }), dirs.env);
  assert.equal(readJson(path.join(dirs.orb, 'checks.json')).ok, true);
  const outside = await run('prewrite', base('PreToolUse', dirs, { tool_name: 'Write', tool_use_id: 'toolu_w0', cwd: dirs.work, tool_input: { file_path: path.join(dirs.work, 'x.md'), content: 'x' } }), dirs.env);
  assert.equal(outside.code, 0);
  assert.equal(readJson(path.join(dirs.orb, 'checks.json')).ok, true, 'a write outside the repo keeps the check');
  const inside = await run('prewrite', base('PreToolUse', dirs, { tool_name: 'Edit', tool_use_id: 'toolu_w1', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'sub', 'b.txt') } }), dirs.env);
  assert.equal(inside.code, 0);
  assert.equal(readJson(path.join(dirs.orb, 'checks.json')).ok, false);
});

test('only a listed check command counts, exactly as listed', LONG, async () => {
  const repo = gitRepo();
  const dirs = orbSetup({ AIDINAL_CHECKS: 'npm test\nnpm run lint' });
  for (const command of ['npm test || true', 'npm test -- --grep x', 'echo npm test', 'npm tests']) {
    await run('post', base('PostToolUse', dirs, { tool_name: 'Bash', tool_use_id: 'toolu_n1', cwd: repo.dir, tool_input: { command }, tool_response: { stdout: '' } }), dirs.env);
    assert.equal(fs.existsSync(path.join(dirs.orb, 'checks.json')), false, command);
  }
  await run('post', base('PostToolUse', dirs, { tool_name: 'PowerShell', tool_use_id: 'toolu_n2', cwd: repo.dir, tool_input: { command: 'NPM RUN LINT' }, tool_response: { stdout: '' } }), dirs.env);
  assert.equal(readJson(path.join(dirs.orb, 'checks.json')).ok, true);
  const none = orbSetup({ AIDINAL_CHECKS: '[not json' });
  await run('post', base('PostToolUse', none, { tool_name: 'Bash', tool_use_id: 'toolu_n3', cwd: repo.dir, tool_input: { command: '[not json' }, tool_response: {} }), none.env);
  assert.equal(fs.existsSync(path.join(none.orb, 'checks.json')), false);
});

test('a check outside a git repo records nothing, and one whose tree cannot be read records an empty tree', LONG, async () => {
  const dirs = orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  await run('post', base('PostToolUse', dirs, { tool_name: 'Bash', tool_use_id: 'toolu_g1', cwd: dirs.work, tool_input: { command: 'npm test' }, tool_response: {} }), dirs.env);
  assert.equal(fs.existsSync(path.join(dirs.orb, 'checks.json')), false, 'no repo, nothing to record');
  const repo = gitRepo();
  const noShell = { ...dirs.env, ComSpec: path.join(dirs.root, 'no-cmd.exe') };
  await run('post', base('PostToolUse', dirs, { tool_name: 'Bash', tool_use_id: 'toolu_g2', cwd: repo.dir, tool_input: { command: 'npm test' }, tool_response: {} }), noShell);
  const checks = readJson(path.join(dirs.orb, 'checks.json'));
  assert.deepEqual([checks.ok, checks.tree, checks.head], [true, '', repo.git('rev-parse', 'HEAD').stdout.trim()]);
});

test('a check that went to the background or was interrupted is not a pass', LONG, async () => {
  const repo = gitRepo();
  const dirs = orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  const call = { tool_name: 'Bash', tool_use_id: 'toolu_b1', cwd: repo.dir, tool_input: { command: 'npm test' } };
  for (const [extra, response] of [[{ run_in_background: true }, { backgroundTaskId: 'b1' }], [{}, { backgroundTaskId: 'b2' }], [{}, { interrupted: true }]]) {
    await run('post', base('PostToolUse', dirs, { ...call, tool_input: { ...call.tool_input, ...extra }, tool_response: { stdout: '', ...response } }), dirs.env);
    assert.equal(fs.existsSync(path.join(dirs.orb, 'checks.json')), false, JSON.stringify(response));
  }
});

// Post hooks run async, so a slow pass can finish after a later step's failure or write: the later result stays.
test('a pass that finishes after a later failure or write never brings the check back; a failure always lands', LONG, async () => {
  const repo = gitRepo();
  const dirs = orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  const file = path.join(dirs.orb, 'checks.json');
  const check = { tool_name: 'Bash', tool_use_id: 'toolu_o1', cwd: repo.dir, tool_input: { command: 'npm test' } };
  const later = Date.now() + 60 * 1000;
  const failed = { v: 1, repo: repo.dir, head: '', tree: '', cmd: 'sha256:000000000000', ok: false, at: later };
  fs.writeFileSync(file, JSON.stringify(failed));
  await run('post', base('PostToolUse', dirs, { ...check, tool_response: { stdout: 'ok' } }), dirs.env);
  assert.deepEqual(readJson(file), failed, 'a pass from an earlier step does not replace a later failure');

  fs.rmSync(file);
  const started = Date.now();
  await run('fail', base('PostToolUseFailure', dirs, { ...check, error: 'Exit code 1', is_interrupt: false }), dirs.env);
  const first = readJson(file);
  assert.deepEqual({ ...first, at: 0 }, { v: 1, repo: '', head: '', tree: '', cmd: 'sha256:' + crypto.createHash('sha256').update('npm test').digest('hex').slice(0, 12), ok: false, at: 0 });
  assert.ok(first.at >= started, 'a failure with no record before it still leaves one, so a slower pass cannot land over it');

  const passed = { ...failed, ok: true, at: later };
  fs.writeFileSync(file, JSON.stringify(passed));
  await run('fail', base('PostToolUseFailure', dirs, { ...check, error: 'Exit code 1', is_interrupt: false }), dirs.env);
  assert.deepEqual(readJson(file), { ...passed, cmd: first.cmd, ok: false }, 'a failure always lands, and never moves the time back');

  const earlier = Date.now() - 60 * 1000;
  fs.writeFileSync(file, JSON.stringify({ ...passed, at: earlier }));
  const before = Date.now();
  await run('prewrite', base('PreToolUse', dirs, { tool_name: 'Edit', tool_use_id: 'toolu_o2', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'a.txt') } }), dirs.env);
  const stale = readJson(file);
  assert.equal(stale.ok, false);
  assert.ok(stale.at >= before, 'a write in the repo dates the stale check, so a pass from before the write cannot land over it');
  await run('post', base('PostToolUse', dirs, { ...check, tool_response: { stdout: 'ok' } }), dirs.env);
  assert.equal(readJson(file).ok, true, 'a pass after the write counts');
});

test('Stop, StopFailure and SessionStart delete drive-lease.json', async () => {
  const dirs = orbSetup();
  const lease = path.join(dirs.orb, 'drive-lease.json');
  for (const [word, event] of [['stop', 'Stop'], ['stopfail', 'StopFailure'], ['session', 'SessionStart']]) {
    fs.writeFileSync(lease, JSON.stringify({ v: 1, at: Date.now() }));
    assert.equal((await run(word, base(event, dirs, { source: 'startup', error: 'rate_limit' }), dirs.env)).code, 0);
    assert.equal(fs.existsSync(lease), false, word);
  }
  fs.writeFileSync(lease, JSON.stringify({ v: 1, at: Date.now() }));
  await run('post', base('PostToolUse', dirs, { tool_name: 'Read', tool_use_id: 'toolu_r', tool_input: {} }), dirs.env);
  assert.equal(fs.existsSync(lease), true, 'a step keeps the lease');
});

// ---------- prewrite ----------

const GUARD_TIMEOUT = { timeout: 180000 };
const PREWRITE_RUNS = 6;
const PREWRITE_OWN_MS = 75;
const writeCall = (dirs, file, tool = 'Write') => base('PreToolUse', dirs, { tool_name: tool, tool_use_id: 'toolu_pw', tool_input: tool === 'NotebookEdit' ? { notebook_path: file, new_source: 'x' } : { file_path: file, content: 'x' } });

test('prewrite sends a protected write to guard.ps1 and passes its exit code and reason', GUARD_TIMEOUT, async () => {
  const dirs = orbSetup();
  const protectedFiles = [
    [path.join(ROOT, 'hook.js'), 'Write'], [path.join(ROOT, 'lib', 'hook-run.js'), 'Edit'], [path.join(dirs.data, 'config.json'), 'MultiEdit'],
    [path.join(dirs.orb, 'checks.json'), 'Write'], [path.join(dirs.work, '.claude', 'settings.json'), 'NotebookEdit'],
  ];
  for (const [file, tool] of protectedFiles) {
    const r = await run('prewrite', writeCall(dirs, file, tool), dirs.env);
    assert.equal(r.code, 2, `${tool} ${file}: ${r.err}`);
    assert.ok(r.err.trim().length > 0, 'the guard says why');
  }
  const denied = lines(dirs).filter(l => l.e === 'denied');
  assert.equal(denied.length, protectedFiles.length);
  assert.deepEqual(Object.keys(denied[0]).sort(), ['e', 'id', 'say', 't', 'tool']);
});

test('prewrite exits 2 on its own errors and 0 fast for a normal path', GUARD_TIMEOUT, async () => {
  const dirs = orbSetup();
  assert.equal((await run('prewrite', '{not json', dirs.env)).code, 2);
  assert.equal((await run('prewrite', writeCall(dirs, path.join(ROOT, 'hook.js')), dirs.env, [path.join(dirs.root, 'no-powershell.exe')])).code, 2);
  const normal = writeCall(dirs, path.join(dirs.work, 'notes.md'));
  assert.deepEqual(await run('prewrite', normal, dirs.env), { code: 0, out: '', err: '' });
  assert.equal((await run('prewrite', base('PreToolUse', dirs, { tool_name: 'Read', tool_input: { file_path: path.join(ROOT, 'hook.js') } }), dirs.env)).code, 0);
  const inProcess = [];
  for (let i = 0; i < 5; i++) {
    const started = process.hrtime.bigint();
    await run('prewrite', normal, dirs.env);
    inProcess.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  assert.ok(Math.min(...inProcess) < 150, `in process: ${inProcess.join(', ')} ms`);
  // Timed the way Claude Code runs it: without the coverage a covered test run switches on for child processes.
  const plainEnv = Object.fromEntries(Object.entries(dirs.env).filter(([k]) => k !== 'NODE_V8_COVERAGE'));
  const timed = async start => { const at = process.hrtime.bigint(); const r = await start(); return { ms: Number(process.hrtime.bigint() - at) / 1e6, r }; };
  const whole = [];
  const bare = [];
  for (let i = 0; i < PREWRITE_RUNS; i++) {
    bare.push((await timed(() => runProcess('', '', plainEnv, [], ['-e', '']))).ms);
    const hook = await timed(() => runProcess('prewrite', normal, plainEnv));
    assert.equal(hook.r.code, 0, hook.r.err);
    whole.push(hook.ms);
  }
  // Node's own start is most of it, and other test files running at once slow every start: the budget is 150 ms for
  // the whole process, or, while a bare node start is slow too, PREWRITE_OWN_MS over a bare start run just before it.
  const own = Math.min(...whole.map((ms, i) => ms - bare[i]));
  const say = `the whole hook process: ${whole.map(Math.round).join(', ')} ms; a bare node start: ${bare.map(Math.round).join(', ')} ms`;
  assert.ok(Math.min(...whole) < 150 || own < PREWRITE_OWN_MS, say);
});

test('prewrite judges a relative or empty path the way the guard does', GUARD_TIMEOUT, async () => {
  const dirs = orbSetup();
  const relative = base('PreToolUse', dirs, { cwd: ROOT, tool_name: 'Edit', tool_use_id: 'toolu_rel', tool_input: { file_path: 'hook.js' } });
  assert.equal((await run('prewrite', relative, dirs.env)).code, 2);
  const empty = base('PreToolUse', dirs, { tool_name: 'Write', tool_use_id: 'toolu_e', tool_input: { file_path: '' } });
  assert.equal((await run('prewrite', empty, dirs.env)).code, 2);
  const home = base('PreToolUse', dirs, { tool_name: 'Write', tool_use_id: 'toolu_h', tool_input: { file_path: '~/.claude/settings.json' } });
  assert.equal((await run('prewrite', home, { ...dirs.env, USERPROFILE: dirs.work })).code, 2, 'a ~ path is the home folder');
});

test('prewrite sends a stream, a device path or a trailing dot to the guard, which blocks what it cannot read', GUARD_TIMEOUT, async () => {
  const dirs = orbSetup();
  const odd = [path.join(ROOT, 'hook.js') + '::$DATA', '\\\\.\\' + path.join(ROOT, 'hook.js'), path.join(ROOT, 'hook.js') + '.', path.join(dirs.work, 'a*.md')];
  for (const file of odd) {
    const r = await run('prewrite', writeCall(dirs, file), dirs.env);
    assert.equal(r.code, 2, `${file}: ${r.err}`);
  }
});

test('prewrite sees through a folder link into Aidinal\'s data, and the guard is asked about the real file', GUARD_TIMEOUT, async () => {
  const dirs = orbSetup();
  // The link points into the temp data folder only, so removing it can never reach a real file.
  const link = path.join(dirs.root, 'looks-harmless');
  fs.mkdirSync(dirs.data, { recursive: true });
  fs.symlinkSync(dirs.data, link, 'junction');
  try {
    const r = await run('prewrite', writeCall(dirs, path.join(link, 'config.json'), 'Edit'), dirs.env);
    assert.equal(r.code, 2, r.err);
    assert.equal((await run('prewrite', writeCall(dirs, path.join(link, 'generated', 'claude-settings.json.')), dirs.env)).code, 2, 'a trailing dot too');
    assert.equal((await run('prewrite', writeCall(dirs, path.join(link, 'notes-for-later.md')), dirs.env)).code, 0);
  } finally {
    fs.rmdirSync(link);
  }
});

// ---------- many hooks at once, no orb folder, and today's board ----------

test('twenty hook processes at once leave twenty whole lines', LONG, async () => {
  const dirs = orbSetup();
  const runs = Array.from({ length: 20 }, (_, i) => runProcess('post', base('PostToolUse', dirs, { tool_name: 'Read', tool_use_id: 'toolu_c' + i, tool_input: { file_path: path.join(dirs.work, 'f' + i + '.ts') }, tool_response: {} }), dirs.env));
  const results = await Promise.all(runs);
  for (const r of results) assert.equal(r.code, 0, r.err);
  const text = fs.readFileSync(path.join(dirs.orb, 'events.jsonl'), 'utf8');
  const all = text.split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.equal(all.length, 20);
  assert.equal(new Set(all.map(l => l.id)).size, 20);
  assert.ok(text.endsWith('\n'));
});

test('without AIDINAL_ORB_DIR nothing is written and nothing is printed', async () => {
  const root = tempDir('none');
  const env = cleanEnv({ AIDINAL_ORB_KEY: 'k1', AIDINAL_ORB_NAME: 'Shop', AIDINAL_BOARD: path.join(root, 'board.json'), AIDINAL_ORB_STATE: path.join(root, 'state.txt'), AIDINAL_CHECKS: '["npm test"]' });
  const dirs = { root, work: root };
  for (const [word, event, extra] of [['session', 'SessionStart', { source: 'clear' }], ['prompt', 'UserPromptSubmit', { prompt: 'x' }], ['pre', 'PreToolUse', { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm test' } }],
    ['post', 'PostToolUse', { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm test' }, tool_response: {} }], ['stop', 'Stop', { last_assistant_message: '**Did**\n- x\n' }], ['notify', 'Notification', { notification_type: 'permission_prompt' }],
    ['prewrite', 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(root, 'a.md') } }]]) {
    const r = await run(word, base(event, dirs, extra), env);
    assert.deepEqual(r, { code: 0, out: '', err: '' }, word);
  }
  assert.deepEqual(fs.readdirSync(root), []);
});

test('hook.js still writes the state word, board.json and today\'s team-board text', LONG, async () => {
  const dirs = orbSetup();
  const board = path.join(dirs.root, 'board.json');
  const orbEnv = (key, name) => ({ ...dirs.env, AIDINAL_ORB_KEY: key, AIDINAL_ORB_NAME: name, AIDINAL_BOARD: board, AIDINAL_ORB_STATE: path.join(dirs.root, key + '.state') });
  const shop = orbEnv('k1', 'Shop'), prices = orbEnv('k2', 'Prices');
  const state = key => fs.readFileSync(path.join(dirs.root, key + '.state'), 'utf8').split(' ')[0];
  assert.equal((await runProcess('prompt', base('UserPromptSubmit', dirs, { prompt: 'Wire the totals' }), shop)).code, 0);
  assert.equal(state('k1'), 'working');
  assert.equal(readJson(board).orbs.k1.task, 'Wire the totals');
  const reply = '**Did**\n- Wired the totals.\n\n**For the team**\n- @Prices: the tax row moved.\n- Totals are live.\n';
  await runProcess('stop', base('Stop', dirs, { last_assistant_message: reply }), shop);
  assert.equal(state('k1'), 'done');
  await runProcess('prompt', base('UserPromptSubmit', dirs, { prompt: 'Update the price book' }), prices);
  const seen = await runProcess('prompt', base('UserPromptSubmit', dirs, { prompt: 'And the storm items' }), prices);
  const b = readJson(board);
  assert.equal(b.orbs.k1.last, 'Wired the totals.');
  assert.ok(b.notes.some(n => n.text === 'Totals are live.'));
  assert.match(seen.out, /<team-board>/);
  assert.match(seen.out, /Shop/);
  assert.match(seen.out, /Totals are live\./);
  await runProcess('prompt', base('UserPromptSubmit', dirs, { prompt: 'x' }), shop);
  await runProcess('post', base('PostToolUse', dirs, { tool_name: 'Write', tool_use_id: 'toolu_h', tool_input: { file_path: path.join(dirs.work, 'mock.html') }, tool_response: {} }), shop);
  assert.equal(readJson(board).orbs.k1.mock, path.join(dirs.work, 'mock.html'));
  await runProcess('notify', base('Notification', dirs, { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }), shop);
  assert.equal(state('k1'), 'working');
  await runProcess('notify', base('Notification', dirs, { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }), shop);
  assert.equal(state('k1'), 'waiting');
});

test('a reply read from the transcript gives the stop line when the input has no last message', async () => {
  const dirs = orbSetup();
  const tp = path.join(dirs.root, 'session.jsonl');
  const rec = (type, content) => JSON.stringify({ type, message: { role: type, content } });
  fs.writeFileSync(tp, [rec('user', 'Do it'), rec('assistant', [{ type: 'text', text: '**Did**\n- Moved the tax row.\n' }]), ''].join('\n'));
  await run('stop', { ...base('Stop', dirs), transcript_path: tp }, dirs.env);
  assert.deepEqual(lines(dirs)[0].did, ['Moved the tax row.']);
});

test('substart reads the agent\'s meta file for its transcript, model and workflow run', async () => {
  const dirs = orbSetup();
  const folder = path.join(dirs.root, 'config', 'projects', 'p', SESSION);
  const plain = path.join(folder, 'subagents');
  const wf = path.join(folder, 'subagents', 'workflows', 'wf_0a1b2c3d-4e5');
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(path.join(plain, 'agent-a0000aaaabbbbcccc.meta.json'), JSON.stringify({ agentType: 'Explore', model: 'claude-fable-5' }));
  fs.writeFileSync(path.join(wf, 'agent-a0000ddddeeeeffff.meta.json'), JSON.stringify({ agentType: 'workflow-subagent', model: 'claude-fable-5', inWorkflowRun: true }));
  await run('substart', base('SubagentStart', dirs, { agent_id: 'a0000aaaabbbbcccc', agent_type: 'Explore' }), dirs.env);
  await run('substart', base('SubagentStart', dirs, { agent_id: 'a0000ddddeeeeffff', agent_type: 'workflow-subagent' }), dirs.env);
  await run('substart', base('SubagentStart', dirs, { agent_id: 'a0000missing', agent_type: 'Explore' }), dirs.env);
  const [a, w, m] = lines(dirs);
  assert.deepEqual([a.atp, a.model, a.wf], [path.join(plain, 'agent-a0000aaaabbbbcccc.jsonl'), 'claude-fable-5', undefined]);
  assert.deepEqual([w.atp, w.wf], [path.join(wf, 'agent-a0000ddddeeeeffff.jsonl'), { taskId: '', runId: 'wf_0a1b2c3d-4e5' }]);
  assert.deepEqual([m.agent, m.atp], ['a0000missing', undefined]);
});

test('an unreadable input or an unknown word writes nothing and never blocks', async () => {
  const dirs = orbSetup();
  for (const word of ['pre', 'post', 'stop', 'nope', '']) assert.equal((await run(word, 'not json', dirs.env)).code, 0, word);
  assert.equal((await run('pre', '[1,2]', dirs.env)).code, 0);
  assert.equal(fs.existsSync(path.join(dirs.orb, 'events.jsonl')), false);
});

// ---------- the capture tool ----------

function capture(event, input, env) {
  return spawnSync(process.execPath, [CAPTURE, ...(event === null ? [] : [event])], { input, env, encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

test('capture-hooks saves each event\'s input scrubbed, and does nothing without its folder', () => {
  const dir = tempDir('capture');
  const env = cleanEnv({ AIDINAL_CAPTURE_DIR: dir });
  const input = JSON.stringify({ session_id: crypto.randomUUID(), tool_name: 'Bash', tool_input: { command: 'deploy --api-key ' + 'a1b2c3d4'.repeat(4) }, cwd: ['C:', 'Users', 'pat', 'work'].join('\\') });
  const r = capture('PostToolUse', input, env);
  assert.equal(r.status, 0, r.stderr);
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^PostToolUse-\d+-[0-9a-f]{6}\.json$/);
  const saved = fs.readFileSync(path.join(dir, files[0]), 'utf8');
  assert.deepEqual(findProblems(saved), []);
  assert.ok(!saved.includes('a1b2c3d4a1b2c3d4'));
  assert.ok(!saved.includes('pat'));
  assert.equal(capture('PostToolUse', input, cleanEnv()).status, 0);
  assert.equal(capture('PostToolUse', 'not json', env).status, 0);
  assert.equal(fs.readdirSync(dir).length, 1);
  const usage = capture(null, '', env);
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /Usage: node tools\/capture-hooks\.js <event> < stdin/);
  assert.equal(capture('../evil', input, env).status, 1);
});
