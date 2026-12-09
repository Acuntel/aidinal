'use strict';
// End to end: the generated hook settings, played through the fake Claude Code (tools/fake-claude.js), write an orb's
// events.jsonl, shell files, checks and meter the way formats.md says, in the current hook input shapes and the older
// ones (--old-shapes, before backgroundOutputPath), and nothing outside the orb's folder: the board and the state word
// belong to the main process, whatever the launch passes. The guard runs headless, so no window can open, and every
// folder is a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { PassThrough } = require('node:stream');
const { execFileSync } = require('node:child_process');

const fake = require('../tools/fake-claude.js');
const hookSettings = require('../lib/hook-settings.js');
const configLib = require('../lib/config.js');

const ROOT = path.join(__dirname, '..');
const CHECK = 'npm test';
// The commands the markers run: [bash] and [bash-fail] run the check, then a build, the long tests and a log watch.
const COMMANDS = [CHECK, 'npm run build', 'npm run test:all', 'tail -f build.log'];
// An Edit of the settings the orb runs under: a file guard-rules.json protects, so prewrite sends it to the guard.
const PROTECTED = '../data/generated/claude-settings.json';
const MARKERS = `[edit] [bash] [bash-fail] [agent] [bgbash 3] [movebash 2] [monitor 2] [workflow 3] [ask] [statusline] [edit ${PROTECTED}]`;
const PROMPT = `Play every kind of step. ${MARKERS}`;
const RUN_TIMEOUT_MS = 240000;
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor']);

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

// A clean environment: nothing from the Claude Code session running these tests leaks in.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)) env[k] = v;
  return { ...env, ...extra };
}

function powershellPath() {
  const system = process.env.SystemRoot || path.join('C:', path.sep, 'Windows');
  return path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

// A work folder that is a git repo with one commit, so the listed check command records its fingerprint.
function gitRepo(dir) {
  const git = args => execFileSync('git', ['-c', 'user.name=Pat', '-c', 'user.email=pat@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: dir, windowsHide: true, stdio: 'ignore' });
  git(['init', '-q']);
  fs.writeFileSync(path.join(dir, 'README.md'), 'A made-up project.\n');
  git(['add', 'README.md']);
  git(['commit', '-q', '-m', 'start']);
}

function sandbox(shape) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p09-e2e-${shape}-`));
  temps.push(root);
  const dirs = { root, config: path.join(root, 'config'), tmp: path.join(root, 'tmp'), work: path.join(root, 'work'), data: path.join(root, 'data') };
  dirs.orb = path.join(dirs.data, 'orbs', 'pc1_orb1');
  dirs.state = path.join(dirs.orb, 'state.txt');
  for (const d of [dirs.config, dirs.tmp, dirs.work, dirs.orb]) fs.mkdirSync(d, { recursive: true });
  gitRepo(dirs.work);
  const settings = hookSettings.build({ root: ROOT, tools: { node: process.execPath, powershell: powershellPath() }, config: configLib.validate({}).config });
  dirs.settings = hookSettings.write(dirs.data, settings);
  dirs.env = cleanEnv({
    CLAUDE_CONFIG_DIR: dirs.config, CLAUDE_CODE_TMPDIR: dirs.tmp, FAKE_CLAUDE_STEP_MS: '5', AIDINAL_ORB_DIR: dirs.orb, AIDINAL_DATA: dirs.data,
    AIDINAL_GUARD_HEADLESS: '1', AIDINAL_CHECKS: JSON.stringify([CHECK]), AIDINAL_ORB_KEY: 'pc1_orb1', AIDINAL_ORB_NAME: 'Orb one',
    AIDINAL_BOARD: path.join(dirs.data, 'board.json'), AIDINAL_ORB_STATE: dirs.state,
  });
  return dirs;
}

function sink() {
  let text = '';
  return { write(s) { text += String(s); return true; }, text: () => text, isTTY: false };
}

const jsonLines = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

async function play(shape) {
  const sb = sandbox(shape);
  const before = fs.readFileSync(sb.settings, 'utf8');
  const stdin = new PassThrough();
  stdin.end();
  const stdout = sink();
  const stderr = sink();
  const argv = ['-p', '--settings', sb.settings, ...(shape === 'old' ? ['--old-shapes'] : []), PROMPT];
  const code = await fake.main(argv, { env: sb.env, cwd: sb.work, stdin, stdout, stderr });
  const lines = jsonLines(path.join(sb.orb, 'events.jsonl'));
  return { name: shape === 'old' ? 'older shapes' : 'current shapes', sb, code, err: stderr.text(), lines, settingsKept: fs.readFileSync(sb.settings, 'utf8') === before };
}

let runs = null;
// Both shapes play at once: each has its own temp folders, and the slow part is waiting on the background tasks.
const both = () => { runs = runs || Promise.all([play('new'), play('old')]); return runs; };

function checkSteps({ name, code, err, lines }) {
  assert.equal(code, 0, `${name}: the fake ended with ${code}: ${err}`);
  const words = new Set(lines.map(l => l.e));
  for (const word of ['session', 'prompt', 'pre', 'post', 'fail', 'substart', 'substop', 'stop']) assert.ok(words.has(word), `${name}: no ${word} line`);
  const posts = lines.filter(l => l.e === 'post');
  assert.ok(posts.some(l => l.tool === 'Edit' && l.ok === true && l.files.some(f => f.endsWith('notes.md'))), `${name}: no edit line`);
  assert.ok(posts.some(l => l.tool === 'Bash' && l.bg === true && !l.moved), `${name}: no background shell line`);
  assert.ok(posts.some(l => l.tool === 'Bash' && l.moved === true && l.bg === true), `${name}: no moved line`);
  assert.ok(posts.some(l => l.tool === 'Monitor' && l.monitor === true), `${name}: no monitor line`);
  const wf = posts.find(l => l.tool === 'Workflow');
  assert.ok(wf && wf.wf && /^w/.test(wf.wf.taskId) && /^wf_/.test(wf.wf.runId), `${name}: no wf line`);
  const agents = type => lines.filter(l => (l.e === 'substart' || l.e === 'substop') && l.atype === type);
  assert.equal(agents('general-purpose').length, 2, `${name}: the agent starts and stops`);
  const parts = agents('workflow-subagent');
  assert.equal(parts.length, 6, `${name}: three workflow agents start and stop`);
  assert.ok(parts.every(l => l.wf.runId === wf.wf.runId), `${name}: every workflow agent names its run`);
  const ask = lines.find(l => l.e === 'pre' && l.tool === 'AskUserQuestion');
  assert.deepEqual([ask.ask, ask.options], ['Which way should I go?', ['Keep it', 'Change it']]);
  const stops = lines.filter(l => l.e === 'stop');
  assert.ok(stops.slice(0, -1).some(l => l.bgTasks && l.bgTasks.length), `${name}: a Stop lists the tasks still running`);
  assert.deepEqual(stops[stops.length - 1].bgTasks, [], `${name}: the last Stop says every background task ended`);
}

test('every step of the fake run lands in events.jsonl through the generated settings, in both hook input shapes', { timeout: RUN_TIMEOUT_MS }, async () => {
  for (const run of await both()) checkSteps(run);
});

test('every shell line names an out file that exists: Claude Code\'s for background shells, the orb\'s own for the rest', { timeout: RUN_TIMEOUT_MS }, async () => {
  for (const { name, sb, lines } of await both()) {
    const shellLines = lines.filter(l => (l.e === 'post' || l.e === 'fail') && SHELLS.has(l.tool));
    assert.equal(shellLines.length, 5, `${name}: bash, bash-fail, bgbash, movebash and monitor`);
    for (const line of shellLines) {
      assert.ok(line.out && path.isAbsolute(line.out), `${name}: ${line.tool} ${line.id} names no out file`);
      assert.ok(fs.existsSync(line.out), `${name}: ${line.out} is missing`);
      const own = line.out.startsWith(path.join(sb.orb, 'shells') + path.sep);
      const claudes = line.out.startsWith(path.join(sb.tmp, 'claude') + path.sep);
      assert.ok(line.bg ? claudes : own, `${name}: ${line.out} is not where a ${line.bg ? 'background' : 'foreground'} shell keeps it`);
      const record = JSON.parse(fs.readFileSync(path.join(sb.orb, 'shells', `${line.id}.json`), 'utf8'));
      assert.equal(record.v, 1);
    }
    const failed = shellLines.find(l => l.e === 'fail');
    assert.match(fs.readFileSync(failed.out, 'utf8'), /The fake command failed: npm test/);
    assert.ok(!lines.some(l => COMMANDS.some(c => JSON.stringify(l).includes(c))), `${name}: no line holds a command`);
  }
});

test('an Edit of the settings the orb runs under goes to the guard, which blocks it with no window', { timeout: RUN_TIMEOUT_MS }, async () => {
  for (const { name, sb, lines, settingsKept } of await both()) {
    const target = path.resolve(sb.work, PROTECTED);
    const pre = lines.find(l => l.e === 'pre' && l.tool === 'Edit' && l.files.includes(target));
    assert.ok(pre, `${name}: no pre line for the protected Edit`);
    assert.ok(lines.some(l => l.e === 'denied' && l.id === pre.id && l.tool === 'Edit'), `${name}: no denied line`);
    assert.ok(!lines.some(l => (l.e === 'post' || l.e === 'fail') && l.id === pre.id), `${name}: the blocked Edit ran`);
    const transcript = jsonLines(lines.find(l => l.e === 'session').tp);
    const result = transcript.flatMap(r => (r.type === 'user' && Array.isArray(r.message.content) ? r.message.content : [])).find(p => p.tool_use_id === pre.id);
    assert.equal(result.is_error, true);
    assert.match(result.content, /^PreToolUse:Edit hook error/);
    assert.ok(settingsKept, `${name}: the settings file changed`);
  }
});

// The prompt gate through the generated settings: a prompt too long to show that names a file another orb is touching
// is held with the words for a long prompt, and runs once go-ahead.json holds a pass for it, as the status part writes
// one when Go ahead anyway is pressed.
test('a held prompt too long to show is held with its hint through the generated settings, and runs once it has a pass', { timeout: RUN_TIMEOUT_MS }, async () => {
  const sb = sandbox('held');
  const touching = files => ({ project: 'work', areas: [], files });
  const other = { id: 'pc1_orb2', name: 'Work: readme', owner: 'pat', ownerName: 'Pat', state: 'working', step: { n: 1, of: 3 }, done: [], touching: touching(['README.md']), at: Date.now() };
  const mine = { id: 'pc1_orb1', owner: 'pat', project: 'work', touching: touching([]) };
  fs.writeFileSync(path.join(sb.orb, 'touching-others.json'), JSON.stringify({ v: 1, mine, others: [other], at: Date.now() }));
  const prompt = `Update README.md for the new rooms. ${'Keep each room on its own line. '.repeat(25)}Then stop.`;
  const send = async () => {
    const stdin = new PassThrough();
    stdin.end();
    const [stdout, stderr] = [sink(), sink()];
    const code = await fake.main(['-p', '--settings', sb.settings, prompt], { env: sb.env, cwd: sb.work, stdin, stdout, stderr });
    return { code, out: stdout.text(), err: stderr.text() };
  };
  const prompts = () => jsonLines(path.join(sb.orb, 'events.jsonl')).filter(l => l.e === 'prompt');
  const held = await send();
  assert.equal(held.code, 1, held.err);
  assert.ok(held.out.trimEnd().endsWith(' The prompt was not sent. Press Go ahead anyway in the Needs you list, then send it again in this orb.'), held.out);
  const kept = JSON.parse(fs.readFileSync(path.join(sb.orb, 'blocked-prompt.json'), 'utf8'));
  assert.deepEqual([kept.fate, kept.prompt, prompts().length], ['long', prompt, 0], 'held, and kept for the status part');
  fs.writeFileSync(path.join(sb.orb, 'go-ahead.json'), JSON.stringify({ v: 1, ids: [], once: [{ other: 'pc1_orb2', hash: kept.hash, at: Date.now() }] }));
  const sent = await send();
  assert.equal(sent.code, 0, `${sent.err} ${sent.out}`);
  assert.deepEqual(prompts().map(l => l.task.slice(0, 20)), ['Update README.md for'], 'the turn ran');
});

test('the run leaves checks, the lease and the status line meter as formats.md says, and no board or state word', { timeout: RUN_TIMEOUT_MS }, async () => {
  for (const { name, sb, lines } of await both()) {
    const checks = JSON.parse(fs.readFileSync(path.join(sb.orb, 'checks.json'), 'utf8'));
    const hash = 'sha256:' + crypto.createHash('sha256').update(CHECK).digest('hex').slice(0, 12);
    assert.deepEqual([checks.v, checks.cmd, checks.ok], [1, hash, false], `${name}: the check failed last, whichever hook finished last`);
    assert.equal(fs.realpathSync.native(checks.repo).toLowerCase(), fs.realpathSync.native(sb.work).toLowerCase());
    assert.match(checks.head, /^[0-9a-f]{40}$/);
    const starts = path.join(sb.orb, 'check-starts');
    assert.deepEqual(fs.existsSync(starts) ? fs.readdirSync(starts) : [], [], `${name}: every check's start file was used`);
    assert.equal(fs.existsSync(path.join(sb.orb, 'drive-lease.json')), false);
    const meter = JSON.parse(fs.readFileSync(path.join(sb.orb, 'meter.json'), 'utf8'));
    assert.equal(meter.v, 1);
    assert.equal(meter.modelId, lines.find(l => l.e === 'substart').model, `${name}: the meter names the session's model`);
    assert.ok(meter.tokens.in > 0);
    assert.deepEqual([fs.existsSync(sb.state), fs.existsSync(path.join(sb.data, 'board.json'))], [false, false], `${name}: the main process owns the state word and the board`);
  }
});
