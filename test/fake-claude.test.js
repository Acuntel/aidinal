'use strict';
// tools/fake-claude.js: the stand-in for claude.exe. It runs a settings file's hooks as written, plays markers as tool
// calls, writes Claude Code's real file layouts, and refuses the real <home>/.claude. Every test uses temp folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { spawn, spawnSync } = require('child_process');

const fake = require('../tools/fake-claude');
const windows = require('../lib/windows');

const FAKE = path.join(__dirname, '..', 'tools', 'fake-claude.js');
const FIX = path.join(__dirname, 'fixtures', 'fake');
const fwd = p => p.split(path.sep).join('/');
const TIMEOUT = { timeout: 90000 };

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

// A clean environment: nothing from the Claude Code session running these tests leaks in.
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)) env[k] = v;
  return env;
}

function sandbox(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p06-fake-'));
  temps.push(root);
  const dirs = { root, config: path.join(root, 'config'), tmp: path.join(root, 'tmp'), work: path.join(root, 'work'), log: path.join(root, 'hooks.jsonl'), notify: path.join(root, 'notify.txt') };
  for (const d of [dirs.config, dirs.tmp, dirs.work]) fs.mkdirSync(d, { recursive: true });
  dirs.env = { ...cleanEnv(), CLAUDE_CONFIG_DIR: dirs.config, CLAUDE_CODE_TMPDIR: dirs.tmp, FAKE_CLAUDE_STEP_MS: '5', FAKE_HOOK_LOG: dirs.log, FAKE_NOTIFY_LOG: dirs.notify, ...extra };
  return dirs;
}

function fill(text, vars = {}) {
  const all = { node: fwd(process.execPath), fixtures: fwd(FIX), ...vars };
  return text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in all ? String(all[k]) : m));
}
function settingsFile(sb, name, vars, as = 'settings.json') {
  const file = path.join(sb.root, as);
  fs.writeFileSync(file, fill(fs.readFileSync(path.join(FIX, name), 'utf8'), vars));
  return file;
}
function inlineSettings(hooks, extra = {}) { return JSON.stringify({ hooks, ...extra }); }
const execHook = (script, args = [], more = {}) => ({ type: 'command', command: fwd(process.execPath), args: [fwd(path.join(FIX, script)), ...args], timeout: 10, ...more });

function sink() {
  let text = '';
  return { write(s) { text += String(s); return true; }, text: () => text, isTTY: false };
}

async function runFake(argv, sb, { stdin, env } = {}) {
  const stdout = sink(), stderr = sink();
  const code = await fake.main(argv, { env: { ...sb.env, ...env }, cwd: sb.work, stdin: stdin || emptyStdin(), stdout, stderr });
  return { code, out: stdout.text(), err: stderr.text() };
}
function emptyStdin() { const s = new PassThrough(); s.end(); return s; }

function readLog(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}
function label(entry) {
  if (entry.event === 'note') {
    const status = (/<status>([^<]*)<\/status>/.exec(entry.note) || [])[1];
    const summary = (/<summary>([^<]*)<\/summary>/.exec(entry.note) || [])[1] || '';
    const kind = /^Background command/.test(summary) ? 'shell' : /^Monitor/.test(summary) ? 'monitor' : /^Dynamic workflow/.test(summary) ? 'workflow' : /^Agent/.test(summary) ? 'agent' : '?';
    return `note:${kind}:${status || 'event'}`;
  }
  const i = entry.input || {};
  return entry.event + (i.tool_name ? ':' + i.tool_name : i.agent_type ? ':' + i.agent_type : '');
}
function assertInOrder(seq, expected) {
  let at = -1;
  for (const want of expected) {
    const next = seq.indexOf(want, at + 1);
    assert.ok(next > at, `expected ${want} after position ${at} in:\n${seq.join('\n')}`);
    at = next;
  }
}
function transcriptRecords(sb) {
  const projects = path.join(sb.config, 'projects');
  const out = [];
  for (const p of fs.readdirSync(projects)) for (const f of fs.readdirSync(path.join(projects, p))) {
    if (f.endsWith('.jsonl')) out.push(...fs.readFileSync(path.join(projects, p, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
  }
  return out;
}
function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}
function runCli(argv, sb, input = '') {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [FAKE, ...argv], { cwd: sb.work, env: sb.env, windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => resolve({ code, out, err }));
    child.stdin.end(input);
  });
}

// ---------- the command line ----------

test('--version answers 2.1.339 (Claude Code) as a real child process', async () => {
  const sb = sandbox();
  const r = await runCli(['--version'], sb);
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), '2.1.339 (Claude Code)');
});

test('auth status is signed in as JSON with the config folder, and signed out when the slot says so', async () => {
  const sb = sandbox();
  const r = await runCli(['auth', 'status'], sb);
  assert.equal(r.code, 0);
  const j = JSON.parse(r.out);
  assert.equal(j.loggedIn, true);
  assert.equal(j.configDirectory, sb.config);
  assert.match(j.email, /@example\.com$/);
  fs.writeFileSync(path.join(sb.config, '.fake-signed-out'), '');
  const out = await runFake(['auth', 'status'], sb);
  assert.equal(out.code, 1);
  assert.equal(JSON.parse(out.out).loggedIn, false);
  const text = await runFake(['auth', 'status', '--text'], sb);
  assert.match(text.out, /^Not signed in\./);
});

test('an unknown option is refused the way the real command line refuses it', async () => {
  const sb = sandbox();
  const r = await runFake(['--no-such-flag'], sb);
  assert.equal(r.code, 1);
  assert.match(r.err, /unknown option '--no-such-flag'/);
  const missing = await runFake(['--settings'], sb);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /argument missing/);
});

test('an unknown --resume says No conversation found, and a known one resumes the same transcript', async () => {
  const sb = sandbox();
  const lost = await runFake(['-p', 'hello', '--resume', '00000000-0000-4000-8000-0000000000ff'], sb);
  assert.equal(lost.code, 1);
  assert.match(lost.err, /No conversation found with session ID: 00000000-0000-4000-8000-0000000000ff/);
  const settings = settingsFile(sb, 'settings-log.json');
  const first = await runFake(['-p', 'first turn', '--settings', settings, '--output-format', 'json'], sb);
  const id = JSON.parse(first.out).session_id;
  const again = await runFake(['-p', 'second turn', '--settings', settings, '--resume', id, '--output-format', 'json'], sb);
  assert.equal(again.code, 0, again.err);
  assert.equal(JSON.parse(again.out).session_id, id);
  const starts = readLog(sb.log).filter(e => e.event === 'SessionStart').map(e => e.input.source);
  assert.deepEqual(starts, ['startup', 'resume']);
  const prompts = transcriptRecords(sb).filter(r => r.type === 'user' && typeof r.message.content === 'string').map(r => r.message.content);
  assert.deepEqual(prompts, ['first turn', 'second turn']);
});

test('it exits 3 with a sentence and writes nothing when its config folder is the real <home>/.claude', async () => {
  const sb = sandbox();
  const home = path.join(sb.root, 'home');
  fs.mkdirSync(home);
  const env = { ...sb.env, USERPROFILE: home, HOME: home };
  delete env.CLAUDE_CONFIG_DIR;
  const stdout = sink(), stderr = sink();
  const code = await fake.main(['-p', '[bash]'], { env, cwd: sb.work, stdin: emptyStdin(), stdout, stderr });
  assert.equal(code, 3);
  assert.match(stderr.text(), /will not use the real Claude Code folder/);
  assert.match(stderr.text(), /\.$/m);
  assert.equal(fs.existsSync(path.join(home, '.claude')), false);
  const inside = await fake.main(['-p', 'hi'], { env: { ...env, CLAUDE_CONFIG_DIR: path.join(home, '.claude', 'slot') }, cwd: sb.work, stdin: emptyStdin(), stdout, stderr });
  assert.equal(inside, 3);
});

test('isRealClaudeDir matches the folder and anything inside it, in any letter case, and nothing else', () => {
  const homes = [path.join('C:', 'Users', 'pat')];
  assert.equal(fake.isRealClaudeDir(path.join('C:', 'Users', 'pat', '.claude'), homes), true);
  assert.equal(fake.isRealClaudeDir(path.join('C:', 'Users', 'pat', '.claude', 'projects'), homes), true);
  if (process.platform === 'win32') assert.equal(fake.isRealClaudeDir(path.join('C:', 'USERS', 'PAT', '.Claude'), homes), true);
  assert.equal(fake.isRealClaudeDir(path.join('C:', 'Users', 'pat', '.claude-accounts', 'account-1'), homes), false);
  assert.equal(fake.isRealClaudeDir(path.join('D:', 'temp', 'config'), homes), false);
});

test('isRealClaudeDir sees through a junction that leads into the real folder, for folders and files not made yet', () => {
  const sb = sandbox();
  const home = path.join(sb.root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  const link = path.join(sb.root, 'looks-like-temp');
  fs.symlinkSync(path.join(home, '.claude'), link, 'junction');
  assert.equal(fake.isRealClaudeDir(link, [home]), true);
  assert.equal(fake.isRealClaudeDir(path.join(link, 'projects', 'not-made-yet', 'x.jsonl'), [home]), true);
  assert.equal(fake.isRealClaudeDir(sb.config, [home]), false);
});

test('a slot folder whose projects folder is a junction into the real <home>/.claude writes nothing there, and a temp folder inside it exits 3', TIMEOUT, async () => {
  const sb = sandbox();
  const home = path.join(sb.root, 'home');
  const realProjects = path.join(home, '.claude', 'projects');
  fs.mkdirSync(realProjects, { recursive: true });
  // The layout an account slot has: its own folder, with projects joined to the real one.
  const slot = path.join(home, '.claude-accounts', 'account-1');
  fs.mkdirSync(slot, { recursive: true });
  fs.symlinkSync(realProjects, path.join(slot, 'projects'), 'junction');
  const r = await runFake(['-p', 'hello'], sb, { env: { CLAUDE_CONFIG_DIR: slot, USERPROFILE: home, HOME: home } });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /will not write inside the real Claude Code folder\./);
  assert.deepEqual(fs.readdirSync(realProjects), [], 'no transcript reached the real projects folder');
  const tmp = await runFake(['-p', 'hello'], sb, { env: { CLAUDE_CODE_TMPDIR: path.join(home, '.claude', 'tmp'), USERPROFILE: home, HOME: home } });
  assert.equal(tmp.code, 3);
  assert.match(tmp.err, /will not use the real Claude Code folder/);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'tmp')), false);
});

// ---------- hooks as written ----------

test('matchers: names, alternatives, regular expressions, star and empty', () => {
  assert.equal(fake.hookMatches('Bash', 'Bash'), true);
  assert.equal(fake.hookMatches('Bash', 'BashOutput'), false);
  assert.equal(fake.hookMatches('Write|Edit', 'Edit'), true);
  assert.equal(fake.hookMatches('Write|Edit', 'Read'), false);
  assert.equal(fake.hookMatches('Bash|PowerShell|Monitor|mcp__.*', 'mcp__gmail__send'), true);
  assert.equal(fake.hookMatches('Bash|PowerShell|Monitor|mcp__.*', 'Monitor'), true);
  assert.equal(fake.hookMatches('Bash|PowerShell|Monitor|mcp__.*', 'Read'), false);
  assert.equal(fake.hookMatches('*', 'Anything'), true);
  assert.equal(fake.hookMatches('', 'Anything'), true);
  assert.equal(fake.hookMatches(undefined, 'Anything'), true);
  assert.equal(fake.hookMatches('general-purpose', 'general-purpose'), true);
  assert.equal(fake.hookMatches('([', 'x'), false);
});

test('exec form runs the program with its args, and a matcher keeps a hook to its own tools', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = inlineSettings({ PreToolUse: [{ matcher: 'Bash', hooks: [execHook('log-hook.js', ['exec'])] }] });
  const r = await runFake(['-p', '[edit] [bash Run the tests|npm test]', '--settings', settings], sb);
  assert.equal(r.code, 0, r.err);
  const log = readLog(sb.log);
  assert.deepEqual(log.map(label), ['PreToolUse:Bash']);
  assert.equal(log[0].tag, 'exec');
  const i = log[0].input;
  assert.deepEqual(i.tool_input, { command: 'npm test', description: 'Run the tests' });
  assert.match(i.tool_use_id, /^toolu_/);
  assert.equal(i.cwd, sb.work);
  assert.match(i.transcript_path, /\.jsonl$/);
  assert.equal(typeof i.session_id, 'string');
});

// Git Bash where Git for Windows installs it, found without asking the fake, so the test does not check the code against itself.
function installedGitBash() {
  if (process.platform !== 'win32') return '';
  return [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean).map(p => path.join(p, 'Git', 'bin', 'bash.exe')).find(f => fs.existsSync(f)) || '';
}

test('shell form runs through Git Bash when found, and through PowerShell otherwise', TIMEOUT, async () => {
  // Git Bash turns $0 into its own path and PowerShell into nothing, so the tag the hook logs tells which shell ran it.
  const shellHook = { type: 'command', command: `node "${fwd(path.join(FIX, 'log-hook.js'))}" "tag-$0"`, timeout: 30 };
  const settings = inlineSettings({ PreToolUse: [{ matcher: 'Bash', hooks: [shellHook] }] });
  const bash = sandbox();
  const viaBash = await runFake(['-p', '[bash]', '--settings', settings], bash);
  assert.equal(viaBash.code, 0, viaBash.err);
  const [first] = readLog(bash.log);
  assert.equal(first.event, 'PreToolUse');
  if (process.platform !== 'win32') assert.match(first.tag, /^tag-\S*sh$/);
  else if (installedGitBash()) assert.match(first.tag, /^tag-\S*bash/i, 'Git Bash ran the hook');
  const ps = sandbox({ FAKE_CLAUDE_SHELL: 'powershell' });
  const viaPs = await runFake(['-p', '[bash]', '--settings', settings], ps);
  assert.equal(viaPs.code, 0, viaPs.err);
  const psTag = readLog(ps.log).map(e => e.tag + ':' + e.event);
  if (process.platform === 'win32') assert.deepEqual(psTag, ['tag-:PreToolUse'], 'PowerShell ran the hook');
  assert.equal(fake.shellFor({ env: { ...cleanEnv(), FAKE_CLAUDE_SHELL: 'powershell' } }).name, process.platform === 'win32' ? 'powershell' : 'sh');
  if (installedGitBash()) assert.equal(fake.shellFor({ env: cleanEnv() }).name, 'bash');
  if (process.platform === 'win32') assert.equal(fake.findGitBash({ PATH: '', CLAUDE_CODE_GIT_BASH_PATH: path.join(FIX, 'no-bash.exe') }), '');
});

async function preToolCase(vars) {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-onfailure.json', { timeout: 10, onFailure: '', arg: '', ...vars });
  const r = await runFake(['-p', '[bash]', '--settings', settings, '--output-format', 'json'], sb);
  const ran = readLog(sb.log).some(e => e.event === 'PostToolUse');
  const blocked = transcriptRecords(sb).some(rec => rec.type === 'user' && Array.isArray(rec.message.content) && rec.message.content.some(c => c.is_error && /hook/i.test(String(c.content))));
  return { r, ran, blocked, sb };
}

test('onFailure block on the hook object: a missing script, a timeout or exit 1 blocks the call', TIMEOUT, async () => {
  const block = ', "onFailure": "block"';
  const missing = await preToolCase({ script: 'no-such-hook.js', onFailure: block });
  assert.equal(missing.ran, false); assert.equal(missing.blocked, true);
  const timeout = await preToolCase({ script: 'slow-hook.js', arg: '4000', timeout: 1, onFailure: block });
  assert.equal(timeout.ran, false); assert.equal(timeout.blocked, true);
  const exit1 = await preToolCase({ script: 'exit-hook.js', arg: '1', onFailure: block });
  assert.equal(exit1.ran, false); assert.equal(exit1.blocked, true);
  const notFound = await preToolCase({ script: 'log-hook.js', onFailure: block });
  assert.equal(notFound.ran, true, 'a hook that works lets the call through');
});

test('without onFailure the same failures pass, and the timed out hook is stopped', TIMEOUT, async () => {
  const missing = await preToolCase({ script: 'no-such-hook.js' });
  assert.equal(missing.ran, true);
  const timeout = await preToolCase({ script: 'slow-hook.js', arg: '2500', timeout: 1 });
  assert.equal(timeout.ran, true);
  await new Promise(r => setTimeout(r, 3000));
  assert.equal(readLog(timeout.sb.log).some(e => e.event === 'slow-hook-finished'), false, 'the timed out hook was ended');
  const exit1 = await preToolCase({ script: 'exit-hook.js', arg: '1' });
  assert.equal(exit1.ran, true);
  const exit2 = await preToolCase({ script: 'exit-hook.js', arg: '2' });
  assert.equal(exit2.ran, false, 'exit 2 always blocks a PreToolUse call');
});

// Long enough that the Edit's PostToolUse hook is logged first even on a busy computer, unless the async hook is awaited.
const ASYNC_HOOK_MS = 3000;

test('a hook asking to deny in JSON blocks, and an async hook neither blocks nor holds up the call, yet still runs before exit', TIMEOUT, async () => {
  const sb = sandbox();
  const deny = { type: 'command', command: fwd(process.execPath), args: ['-e', 'process.stdin.resume();process.stdin.on("end",()=>process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:"Not today."}})))'], timeout: 10 };
  // Awaited, this hook would hold the Edit for ASYNC_HOOK_MS and then block it with exit 2.
  const asyncSlow = { ...execHook('slow-hook.js', [String(ASYNC_HOOK_MS), '2']), async: true, onFailure: 'block' };
  const settings = inlineSettings({ PreToolUse: [{ matcher: 'Bash', hooks: [deny] }, { matcher: 'Edit', hooks: [asyncSlow] }], PostToolUse: [{ matcher: '*', hooks: [execHook('log-hook.js', ['exec'])] }] });
  const r = await runFake(['-p', '[bash] [edit]', '--settings', settings], sb);
  assert.equal(r.code, 0, r.err);
  const log = readLog(sb.log).map(e => e.event === 'PostToolUse' ? 'PostToolUse:' + e.input.tool_name : e.event);
  assert.deepEqual(log, ['PostToolUse:Edit', 'slow-hook-finished'], 'the Edit went on at once, and the fake waited for the async hook before it exited');
  assert.equal(fs.readFileSync(path.join(sb.work, 'notes.md'), 'utf8'), 'A line written by the fake Claude Code.\n', 'the edit was applied');
  const denied = transcriptRecords(sb).find(rec => rec.type === 'user' && Array.isArray(rec.message.content) && rec.message.content[0].is_error);
  assert.match(denied.message.content[0].content, /Not today\./);
});

test('UserPromptSubmit exit 2 blocks the prompt: no tools run and the prompt is not kept', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = inlineSettings({ UserPromptSubmit: [{ hooks: [execHook('exit-hook.js', ['2', 'Another orb is on this.'])] }], PreToolUse: [{ hooks: [execHook('log-hook.js')] }] });
  const r = await runFake(['-p', '[bash]', '--settings', settings, '--output-format', 'json'], sb);
  assert.equal(r.code, 1);
  assert.match(JSON.parse(r.out).result, /Another orb is on this\./);
  assert.deepEqual(readLog(sb.log), []);
  assert.equal(fs.existsSync(path.join(sb.config, 'projects')) && transcriptRecords(sb).some(rec => rec.type === 'user'), false);
});

test('user settings load from the config folder only when --setting-sources includes user', TIMEOUT, async () => {
  const sb = sandbox();
  settingsFile(sb, 'settings-user-notifier.json', {}, path.join('config', 'settings.json'));
  const quiet = await runFake(['-p', '[keys]', '--setting-sources', 'project,local'], sb);
  assert.equal(quiet.code, 0, quiet.err);
  assert.equal(fs.existsSync(sb.notify), false, 'the notifier stayed quiet');
  const loud = await runFake(['-p', '[keys]', '--setting-sources', 'user,project,local'], sb);
  assert.equal(loud.code, 0, loud.err);
  assert.deepEqual(fs.readFileSync(sb.notify, 'utf8').trim().split('\n'), ['Notification', 'Stop']);
  fs.rmSync(sb.notify);
  await runFake(['-p', '[keys]'], sb);
  assert.equal(fs.existsSync(sb.notify), true, 'with no --setting-sources every source loads, as Claude Code does');
  const bad = await runFake(['-p', 'hi', '--setting-sources', 'user,policy'], sb);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /setting source/);
});

test('project and local settings files in the work folder are read, and statusLine comes from the highest source', TIMEOUT, async () => {
  const sb = sandbox();
  fs.mkdirSync(path.join(sb.work, '.claude'));
  fs.writeFileSync(path.join(sb.work, '.claude', 'settings.json'), inlineSettings({ Stop: [{ hooks: [execHook('log-hook.js', ['project'])] }] }));
  fs.writeFileSync(path.join(sb.work, '.claude', 'settings.local.json'), inlineSettings({ Stop: [{ hooks: [execHook('log-hook.js', ['local'])] }] }, { statusLine: { type: 'command', command: 'node -e "process.stdout.write(\'local line\')"' } }));
  const flag = inlineSettings({}, { statusLine: { type: 'command', command: `node "${fwd(path.join(FIX, 'statusline.js'))}"` } });
  const r = await runFake(['[statusline]'], sb, { stdin: endAfter('/exit\r') , env: {} }).catch(e => e);
  assert.equal(r.code, 0);
  assert.deepEqual(readLog(sb.log).map(e => e.tag).filter(Boolean).sort(), ['local', 'project']);
  const sb2 = sandbox();
  fs.mkdirSync(path.join(sb2.work, '.claude'));
  fs.copyFileSync(path.join(sb.work, '.claude', 'settings.local.json'), path.join(sb2.work, '.claude', 'settings.local.json'));
  const top = await runFake(['-p', '[statusline]', '--settings', flag], sb2);
  assert.match(top.out, /unknown model|\| \d+ tokens/);
  assert.ok(readLog(sb2.log).some(e => e.event === 'statusline'), 'the --settings status line won over the local one');
});

function endAfter(text, ms = 400) {
  const s = new PassThrough();
  setTimeout(() => s.write(text), ms);
  setTimeout(() => s.end(), ms + 3000);
  return s;
}

// ---------- markers ----------

test('parseMarkers reads full forms, short forms and leaves other brackets as text', () => {
  const { markers, text } = fake.parseMarkers('Please [bash Run the tests|npm test] then [bgbash 3] and [workflow 3 subhooks off] [monitor 2] [plan update 2 completed] [stopfail auth] [crash 3] [env CLAUDE_CONFIG_DIR] [tool mcp__x__y|{"a":1}] [ask Go on?|Yes|No] [see this] done');
  const byName = markers.map(m => m.name);
  assert.deepEqual(byName, ['bash', 'bgbash', 'workflow', 'monitor', 'plan', 'stopfail', 'crash', 'env', 'tool', 'ask']);
  assert.deepEqual(markers[0].args, { desc: 'Run the tests', cmd: 'npm test' });
  assert.equal(markers[1].args.secs, 3);
  assert.equal(markers[1].args.desc, 'Run the build in the background');
  assert.deepEqual([markers[2].args.agents, markers[2].args.subhooks], [3, false]);
  assert.deepEqual([markers[3].args.events, markers[3].args.secs], [2, 3]);
  assert.deepEqual(markers[4].args.words, ['update', '2', 'completed']);
  assert.equal(markers[5].args.kind, 'auth');
  assert.equal(markers[6].args.code, 3);
  assert.equal(markers[7].args.name, 'CLAUDE_CONFIG_DIR');
  assert.deepEqual([markers[8].args.name, markers[8].args.input], ['mcp__x__y', '{"a":1}']);
  assert.deepEqual(markers[9].args.options, ['Yes', 'No']);
  assert.equal(text, 'Please then and done'.replace('done', '[see this] done'));
  const wf = fake.parseMarkers('[workflow build|2|4|subhooks on]').markers[0].args;
  assert.deepEqual([wf.name, wf.agents, wf.secs, wf.subhooks], ['build', 2, 4, true]);
  assert.equal(fake.parseMarkers('[workflow]').markers[0].args.subhooks, true);
});

test('each marker becomes the tool call Claude Code would make', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const prompt = '[edit page.html] [bash-fail Build it|npm run build] [ask Which one?|Red|Blue] [plan create 2] [plan update 1 completed] [plan delete 2] [tool mcp__computer-use__screenshot] [tool Read|{"file_path":"x"}] [subshell general-purpose|Check the build|npm run build] [env FAKE_HOOK_LOG] [env NOT_SET_ANYWHERE]';
  const r = await runFake(['-p', prompt, '--settings', settings, '--output-format', 'json'], sb);
  assert.equal(r.code, 0, r.err);
  const log = readLog(sb.log);
  const seq = log.map(label);
  assertInOrder(seq, ['PreToolUse:Edit', 'PostToolUse:Edit', 'PreToolUse:Bash', 'PostToolUseFailure:Bash', 'PreToolUse:AskUserQuestion', 'PostToolUse:AskUserQuestion',
    'PreToolUse:TaskCreate', 'TaskCreated', 'PostToolUse:TaskCreate', 'PreToolUse:TaskCreate', 'TaskCreated', 'PostToolUse:TaskCreate',
    'PreToolUse:TaskUpdate', 'TaskCompleted', 'PostToolUse:TaskUpdate', 'PreToolUse:TaskUpdate', 'PostToolUse:TaskUpdate',
    'PreToolUse:mcp__computer-use__screenshot', 'PostToolUse:mcp__computer-use__screenshot', 'PreToolUse:Read', 'PostToolUse:Read',
    'PreToolUse:Agent', 'SubagentStart:general-purpose', 'PreToolUse:Bash', 'PostToolUse:Bash', 'SubagentStop:general-purpose', 'PostToolUse:Agent', 'Stop']);
  const get = name => log.find(e => label(e) === name).input;
  assert.equal(fs.readFileSync(path.join(sb.work, 'page.html'), 'utf8').length > 0, true, 'an edit inside the work folder is applied');
  assert.equal(get('PostToolUse:Edit').tool_response.filePath, path.join(sb.work, 'page.html'));
  const fail = get('PostToolUseFailure:Bash');
  assert.match(fail.error, /^Exit code 1/);
  assert.equal(fail.is_interrupt, false);
  const ask = get('PreToolUse:AskUserQuestion').tool_input.questions[0];
  assert.deepEqual([ask.question, ask.options.map(o => o.label), ask.multiSelect], ['Which one?', ['Red', 'Blue'], false]);
  assert.deepEqual(get('PostToolUse:AskUserQuestion').tool_response.answers, { 'Which one?': 'Red' });
  const created = log.filter(e => e.event === 'TaskCreated').map(e => [e.input.task_id, e.input.task_subject]);
  assert.deepEqual(created, [['1', 'Step 1'], ['2', 'Step 2']]);
  assert.equal(log.find(e => e.event === 'TaskCompleted').input.task_id, '1');
  assert.deepEqual(log.filter(e => label(e) === 'PreToolUse:TaskUpdate').map(e => e.input.tool_input.status), ['completed', 'deleted']);
  assert.deepEqual(get('PostToolUse:mcp__computer-use__screenshot').tool_response, [{ type: 'text', text: 'ok' }]);
  assert.deepEqual(get('PreToolUse:Read').tool_input, { file_path: 'x' });
  const inner = log.filter(e => label(e) === 'PreToolUse:Bash')[1].input;
  const start = get('SubagentStart:general-purpose');
  assert.equal(inner.agent_id, start.agent_id);
  assert.equal(inner.agent_type, 'general-purpose');
  const result = JSON.parse(r.out).result;
  assert.match(result, /FAKE_HOOK_LOG set/);
  assert.match(result, /NOT_SET_ANYWHERE not set/);
  assert.doesNotMatch(result, new RegExp(sb.log.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')), 'never prints a value');
});

test('[stopfail limit] and [stopfail auth] end the turn with StopFailure and no Stop', TIMEOUT, async () => {
  for (const [kind, error] of [['limit', 'rate_limit'], ['auth', 'authentication_failed']]) {
    const sb = sandbox();
    const settings = settingsFile(sb, 'settings-log.json');
    const r = await runFake(['-p', `[stopfail ${kind}] [bash]`, '--settings', settings, '--output-format', 'json'], sb);
    assert.equal(r.code, 1);
    const result = JSON.parse(r.out);
    assert.equal(result.is_error, true);
    const events = readLog(sb.log).map(label);
    assert.deepEqual(events.filter(e => !/^Session/.test(e)), ['UserPromptSubmit', 'StopFailure']);
    const sf = readLog(sb.log).find(e => e.event === 'StopFailure').input;
    assert.equal(sf.error, error);
    assert.equal(typeof sf.error_details, 'string');
    assert.equal(sf.last_assistant_message, result.result);
  }
});

test('[crash 3] exits with code 3 at once: no Stop and no SessionEnd', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const r = await runFake(['-p', '[bash] [crash 3] [edit]', '--settings', settings], sb);
  assert.equal(r.code, 3);
  assert.match(r.err, /stopped unexpectedly/i);
  const events = readLog(sb.log).map(label);
  assert.ok(!events.includes('Stop') && !events.includes('SessionEnd') && !events.includes('PreToolUse:Edit'), events.join(','));
  const cli = await runCli(['-p', '[crash 4]'], sb);
  assert.equal(cli.code, 4);
});

test('[statusline] runs the status line command with model, tokens, cost and rate limits', TIMEOUT, async () => {
  const sb = sandbox({ FAKE_CLAUDE_LIMITS: '{"seven_day":0.97}' });
  const settings = settingsFile(sb, 'settings-log.json');
  const r = await runFake(['-p', '[bash] [statusline]', '--settings', settings, '--model', 'claude-fable-5-2', '--output-format', 'json'], sb);
  assert.equal(r.code, 0, r.err);
  const p = readLog(sb.log).find(e => e.event === 'statusline').input;
  assert.deepEqual(p.model, { id: 'claude-fable-5-2', display_name: 'Fable 5.2' });
  assert.equal(p.rate_limits.seven_day.used_percentage, 97);
  assert.equal(typeof p.rate_limits.five_hour.resets_at, 'number');
  assert.ok(p.context_window.total_input_tokens > 0);
  assert.equal(typeof p.cost.total_cost_usd, 'number');
  const none = await runFake(['-p', '[statusline]'], sandbox());
  assert.equal(none.code, 0);
});

test('[workflow x|2|1|off] keeps its agents quiet: no hook runs for them, yet the note and their files are there', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const r = await runFake(['-p', '[workflow x|2|1|off]', '--settings', settings, '--output-format', 'json'], sb);
  assert.equal(r.code, 0, r.err);
  const log = readLog(sb.log);
  const seq = log.map(label);
  assert.deepEqual(log.filter(e => e.input && e.input.agent_type === 'workflow-subagent').map(label), [], seq.join('\n'));
  assert.equal(seq.some(s => /^Subagent(Start|Stop)/.test(s)), false, seq.join('\n'));
  assert.deepEqual(seq.filter(s => /ToolUse/.test(s)), ['PreToolUse:Workflow', 'PostToolUse:Workflow']);
  assert.ok(log.some(e => e.event === 'note' && /<summary>Dynamic workflow "x" completed<\/summary>/.test(e.note)), seq.join('\n'));
  const session = JSON.parse(r.out).session_id;
  const runs = path.join(sb.config, 'projects', fake.projectKey(sb.work), session, 'subagents', 'workflows');
  const files = walk(runs).map(f => path.basename(f));
  assert.equal(files.filter(f => /^agent-a[0-9a-f]{16}\.jsonl$/.test(f)).length, 2, files.join('\n'));
  assert.equal(files.filter(f => /^agent-a[0-9a-f]{16}\.meta\.json$/.test(f)).length, 2, files.join('\n'));
});

test('[keys elicitation] asks through an MCP elicitation: a Notification with notification_type elicitation_dialog', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const r = await runFake(['-p', '[keys elicitation]', '--settings', settings], sb);
  assert.equal(r.code, 0, r.err);
  const log = readLog(sb.log);
  // In print mode the person's answer is a fixed Decline, so the tool call fails as rejected.
  assertInOrder(log.map(label), ['PreToolUse:mcp__example__ask', 'Notification', 'PostToolUseFailure:mcp__example__ask', 'Stop']);
  const notes = log.filter(e => e.event === 'Notification').map(e => [e.input.notification_type, e.input.message]);
  assert.deepEqual(notes, [['elicitation_dialog', 'An MCP server needs your input']]);
});

// ---------- files in the real layouts ----------

test('files in the real layouts: transcript, sub-agent and workflow files, output files and task notes', TIMEOUT, async () => {
  const sb = sandbox();
  const r = await runFake(['-p', '[agent Explore|Look around|sonnet] [bgagent general-purpose|Read the docs|1] [bgbash Build it|npm run build|1] [movebash Long tests|npm test|1] [monitor Watch the log|tail -f x.log|2|1] [workflow review|2|1]', '--output-format', 'json'], sb);
  assert.equal(r.code, 0, r.err);
  const session = JSON.parse(r.out).session_id;
  const proj = path.join(sb.config, 'projects', fake.projectKey(sb.work));
  assert.equal(fake.projectKey(path.win32.join('C:', 'Users', 'pat', 'work')), ['C', '', 'Users', 'pat', 'work'].join('-'));
  assert.ok(fs.existsSync(path.join(proj, session + '.jsonl')));
  const files = walk(path.join(proj, session)).map(f => path.relative(path.join(proj, session), f).split(path.sep).join('/'));
  const plain = files.filter(f => /^subagents\/agent-a[0-9a-f]{16}\.jsonl$/.test(f));
  const plainMeta = files.filter(f => /^subagents\/agent-a[0-9a-f]{16}\.meta\.json$/.test(f));
  const wf = files.filter(f => /^subagents\/workflows\/wf_[0-9a-f]{8}-[0-9a-f]{3}\/agent-a[0-9a-f]{16}\.jsonl$/.test(f));
  const wfMeta = files.filter(f => /^subagents\/workflows\/wf_[0-9a-f]{8}-[0-9a-f]{3}\/agent-a[0-9a-f]{16}\.meta\.json$/.test(f));
  assert.deepEqual([plain.length, plainMeta.length, wf.length, wfMeta.length], [2, 2, 2, 2], files.join('\n'));
  const metas = plainMeta.map(f => JSON.parse(fs.readFileSync(path.join(proj, session, f), 'utf8')));
  for (const m of metas) { assert.match(m.toolUseId, /^toolu_/); assert.equal(m.finished, true); assert.equal(typeof m.model, 'string'); }
  assert.deepEqual(metas.map(m => m.requestShape).sort(), ['background', 'foreground']);
  const wm = JSON.parse(fs.readFileSync(path.join(proj, session, wfMeta[0]), 'utf8'));
  assert.equal(wm.agentType, 'workflow-subagent');
  assert.equal(wm.inWorkflowRun, true);
  assert.equal('finished' in wm, false);
  const agentLines = fs.readFileSync(path.join(proj, session, plain[0]), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.ok(agentLines.every(l => l.isSidechain === true && /^a[0-9a-f]{16}$/.test(l.agentId)));
  const outputs = walk(path.join(sb.tmp, 'claude'));
  const rel = outputs.map(f => path.relative(path.join(sb.tmp, 'claude'), f).split(path.sep).join('/'));
  assert.ok(rel.length >= 5, rel.join('\n'));
  for (const f of rel) assert.match(f, new RegExp(`^[0-9a-f]{16}/${session}/tasks/[abw][0-9a-z]+\\.output$`));
  const records = transcriptRecords(sb);
  const notes = records.filter(x => x.type === 'attachment' && x.attachment.type === 'queued_command' && x.attachment.commandMode === 'task-notification').map(x => x.attachment.prompt);
  const shellNote = notes.find(n => /Background command "Build it" completed \(exit code 0\)/.test(n));
  assert.match(shellNote, /^<task-notification>\n<task-id>b[0-9a-z]{8}<\/task-id>\n<tool-use-id>toolu_\w+<\/tool-use-id>\n<output-file>[^<]+\.output<\/output-file>\n<status>completed<\/status>\n<summary>/);
  const events = notes.filter(n => /<event>/.test(n));
  assert.equal(events.length, 2);
  for (const e of events) { assert.doesNotMatch(e, /<status>/); assert.match(e, /<summary>Monitor event: "Watch the log"<\/summary>/); }
  assert.ok(notes.some(n => /<summary>Dynamic workflow "review" completed<\/summary>/.test(n)));
  assert.ok(notes.some(n => /<task-id>a[0-9a-f]{16}<\/task-id>[\s\S]*<summary>Agent "Read the docs" finished<\/summary>/.test(n)));
  assert.ok(notes.some(n => /Background command "Long tests" completed/.test(n)));
  const results = records.filter(x => x.toolUseResult).map(x => x.toolUseResult);
  const bg = results.find(x => x.backgroundTaskId && !x.timedOutAfterMs);
  assert.ok(bg.backgroundOutputPath && fs.existsSync(bg.backgroundOutputPath), 'new shape names the output file');
  const moved = results.find(x => x.backgroundTaskId && x.timedOutAfterMs);
  assert.ok(moved, 'a moved command has backgroundTaskId without run_in_background');
  const wfr = results.find(x => x.taskType === 'local_workflow');
  assert.match(wfr.taskId, /^w[0-9a-z]{8}$/);
  assert.ok(wfr.transcriptDir.endsWith(path.join('subagents', 'workflows', wfr.runId)));
  assert.equal(results.find(x => x.isAsync).status, 'async_launched');
  assert.equal(records.find(x => x.type === 'user').version, '2.1.339');
});

test('--old-shapes leaves out backgroundOutputPath as 2.1.318 to 2.1.329 did', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const r = await runFake(['-p', '[bgbash 1] [movebash 1]', '--settings', settings, '--old-shapes', '--output-format', 'json'], sb);
  assert.equal(r.code, 0, r.err);
  const posts = readLog(sb.log).filter(e => e.event === 'PostToolUse').map(e => e.input.tool_response);
  assert.equal(posts.length, 2);
  for (const p of posts) { assert.match(p.backgroundTaskId, /^b[0-9a-z]{8}$/); assert.equal('backgroundOutputPath' in p, false); }
  assert.equal(transcriptRecords(sb).find(x => x.type === 'user').version, '2.1.329');
});

// ---------- the acceptance run ----------

test('end to end: [edit] [bash] [agent] [bgbash 3] [monitor 2] [workflow 3] leave hooks and task notes in order', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const r = await runFake(['-p', '[edit] [bash] [agent] [bgbash 3] [monitor 2] [workflow 3]', '--settings', settings, '--output-format', 'json', '--dangerously-skip-permissions'], sb);
  assert.equal(r.code, 0, r.err);
  const log = readLog(sb.log);
  const seq = log.map(label);
  assertInOrder(seq, ['SessionStart', 'UserPromptSubmit', 'PreToolUse:Edit', 'PostToolUse:Edit', 'PreToolUse:Bash', 'PostToolUse:Bash',
    'PreToolUse:Agent', 'SubagentStart:general-purpose', 'SubagentStop:general-purpose', 'PostToolUse:Agent',
    'PreToolUse:Bash', 'PostToolUse:Bash', 'PreToolUse:Monitor', 'PostToolUse:Monitor', 'PreToolUse:Workflow', 'PostToolUse:Workflow', 'Stop']);
  const mainStop = seq.indexOf('Stop');
  assert.deepEqual(log[mainStop].input.background_tasks.map(t => t.type).sort(), ['monitor', 'shell', 'workflow']);
  const after = seq.slice(mainStop + 1);
  assert.equal(after.filter(s => s === 'SubagentStart:workflow-subagent').length, 3);
  assert.equal(after.filter(s => s === 'SubagentStop:workflow-subagent').length, 3);
  assert.deepEqual(after.filter(s => s.startsWith('note:')).sort(), ['note:monitor:completed', 'note:monitor:event', 'note:monitor:event', 'note:shell:completed', 'note:workflow:completed']);
  assertInOrder(seq, ['Stop', 'note:monitor:event', 'note:monitor:event', 'note:monitor:completed']);
  assertInOrder(seq, ['Stop', 'SubagentStart:workflow-subagent', 'SubagentStop:workflow-subagent', 'note:workflow:completed']);
  assert.ok(seq.lastIndexOf('SubagentStop:workflow-subagent') < seq.indexOf('note:workflow:completed'));
  seq.forEach((s, i) => { if (s.startsWith('note:')) assert.equal(seq[i - 1].startsWith('note:') || seq[i - 1] === 'Stop' ? true : seq.slice(0, i).includes('Stop'), true); });
  const stops = log.filter(e => e.event === 'Stop');
  assert.ok(stops.length >= 2, 'each delivered note wakes a short follow-up turn that ends with Stop');
  assert.deepEqual(stops[stops.length - 1].input.background_tasks, []);
  assert.equal(seq[seq.length - 1], 'SessionEnd');
  const shellPost = log.filter(e => label(e) === 'PostToolUse:Bash')[1].input;
  assert.equal(shellPost.tool_input.run_in_background, true);
  assert.ok(fs.existsSync(shellPost.tool_response.backgroundOutputPath));
});

// ---------- print mode output ----------

test('-p stream-json streams init, tool messages, task events, rate limits and one result per turn', TIMEOUT, async () => {
  const sb = sandbox();
  const r = await runFake(['-p', '[bash] [bgbash 1]', '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-5'], sb);
  assert.equal(r.code, 0, r.err);
  const lines = r.out.trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual([lines[0].type, lines[0].subtype, lines[0].model, lines[0].claude_code_version], ['system', 'init', 'claude-opus-5-5', '2.1.339']);
  assert.ok(lines.some(l => l.type === 'assistant' && l.message.content[0].type === 'tool_use' && l.message.content[0].name === 'Bash'));
  assert.ok(lines.some(l => l.type === 'user' && l.message.content[0].type === 'tool_result'));
  assert.ok(lines.some(l => l.type === 'system' && l.subtype === 'task_started' && l.task_type === 'local_bash'));
  const note = lines.find(l => l.type === 'system' && l.subtype === 'task_notification');
  assert.equal(note.status, 'completed');
  const rate = lines.find(l => l.type === 'rate_limit_event');
  assert.equal(typeof rate.rate_limit_info.unifiedWindows.seven_day.utilization, 'number');
  const results = lines.filter(l => l.type === 'result');
  assert.equal(results.length, 2, 'the turn and the follow-up turn after the task note');
  assert.equal(results[0].session_id, lines[0].session_id);
  assert.equal(lines[lines.length - 1].type, 'result');
});

test('-p reads the prompt from stdin, and stream-json input runs one turn per user line', TIMEOUT, async () => {
  const sb = sandbox();
  const viaStdin = await runFake(['-p', '--output-format', 'json'], sb, { stdin: textStdin('say hi') });
  assert.equal(JSON.parse(viaStdin.out).result, 'say hi');
  const lines = [{ type: 'user', message: { role: 'user', content: 'first' } }, { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'second' }] } }].map(l => JSON.stringify(l)).join('\n');
  const stream = await runFake(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], sb, { stdin: textStdin(lines) });
  const results = stream.out.trim().split('\n').map(l => JSON.parse(l)).filter(l => l.type === 'result').map(l => l.result);
  assert.deepEqual(results, ['first', 'second']);
  const none = await runFake(['-p'], sb);
  assert.equal(none.code, 1);
  assert.match(none.err, /Input must be provided/);
  const text = await runFake(['-p', 'plain words'], sb);
  assert.equal(text.out.trim(), 'plain words');
  const child = await runCli(['-p', '--output-format', 'json'], sb, 'from a pipe');
  assert.equal(JSON.parse(child.out).result, 'from a pipe');
});
function textStdin(text) { const s = new PassThrough(); s.end(text); return s; }

// ---------- the terminal ----------

function terminal(sb, argv = []) {
  const stdin = new PassThrough(), stdout = sink(), stderr = sink();
  const done = fake.main(argv, { env: sb.env, cwd: sb.work, stdin, stdout, stderr });
  const until = async (re, ms = 20000) => {
    const t0 = Date.now();
    while (!re.test(stdout.text())) { if (Date.now() - t0 > ms) throw new Error(`Waited for ${re} in:\n${stdout.text()}`); await new Promise(r => setTimeout(r, 20)); }
  };
  return { stdin, stdout, stderr, done, until, type: s => stdin.write(s) };
}

test('the terminal: typed prompts run, pickers take number keys, other keys show, and a busy turn queues the next', TIMEOUT, async () => {
  const sb = sandbox();
  const settings = settingsFile(sb, 'settings-log.json');
  const t = terminal(sb, ['--settings', settings]);
  await t.until(/> $/);
  assert.match(t.stdout.text(), /\x1b\[\?2004h/, 'bracketed paste is switched on');
  t.type('[ask Pick one?|Red|Blue] [keys]\r');
  await t.until(/2\. Blue/);
  t.type('2');
  await t.until(/Do you want to proceed\?/);
  t.type('\r');
  await t.until(/You chose Yes\./);
  t.type('\x14');
  await t.until(/\(key Ctrl\+T\)/);
  t.type('[bash Slow|sleep|] typed while busy\r');
  t.type('\x1b[200~second\rline\x1b[201~\r');
  await t.until(/second\nline|second\r\nline/);
  t.type('/clear\r');
  await t.until(/new conversation/i);
  t.type('/exit\r');
  assert.equal(await t.done, 0);
  const log = readLog(sb.log);
  const answer = log.find(e => label(e) === 'PostToolUse:AskUserQuestion').input.tool_response.answers;
  assert.deepEqual(answer, { 'Pick one?': 'Blue' });
  const notify = log.find(e => e.event === 'Notification').input;
  assert.equal(notify.notification_type, 'permission_prompt');
  const prompts = log.filter(e => e.event === 'UserPromptSubmit').map(e => e.input.prompt);
  assert.deepEqual(prompts.slice(1), ['[bash Slow|sleep|] typed while busy', 'second\nline']);
  assert.deepEqual(log.filter(e => e.event === 'SessionStart').map(e => e.input.source), ['startup', 'clear']);
  assert.ok(log.some(e => e.event === 'SessionEnd'));
});

test('the terminal: Esc stops a running turn without a Stop, and Ctrl+C twice leaves', TIMEOUT, async () => {
  const sb = sandbox({ FAKE_CLAUDE_STEP_MS: '400' });
  const settings = settingsFile(sb, 'settings-log.json');
  const t = terminal(sb, ['--settings', settings]);
  await t.until(/> $/);
  t.type('[bash] [bash] [bash] [bash]\r');
  await t.until(/\* Bash/);
  t.type('\x1b');
  await t.until(/Interrupted/);
  t.type('\x03');
  await t.until(/Ctrl-C again/);
  t.type('\x03');
  assert.equal(await t.done, 0);
  const events = readLog(sb.log).map(label);
  assert.equal(events.includes('Stop'), false);
  assert.ok(events.filter(e => e === 'PreToolUse:Bash').length < 4);
});

// ---------- the window title (OSC 0), as Claude Code sets it ----------

const MARK = '\u2733';
// Every title an OSC 0, 1 or 2 sequence sets in a terminal's output, in order.
const titlesIn = text => [...String(text).matchAll(/\x1b\][012];([^\x07\x1b]*)(?:\x07|\x1b\\)/g)].map(m => m[1]);

test('the terminal names itself with OSC 0 as Claude Code does: its mark and Claude Code, then the topic of what was asked', TIMEOUT, async () => {
  const sb = sandbox();
  const t = terminal(sb);
  await t.until(/> $/);
  assert.deepEqual(titlesIn(t.stdout.text()), [`${MARK} Claude Code`], 'named before the first prompt');
  t.type('Fix the login page. [bash]\r');
  t.type('[bash]\r');                                   // no words of its own: the title stays
  t.type('Fix the login page again\r');                 // the same topic is not set twice
  t.type('Write the price notes for Tuesday\r');
  await t.until(/Write the price notes for Tuesday\r\n\r\n> $/);
  t.type('/exit\r');
  assert.equal(await t.done, 0);
  assert.deepEqual(titlesIn(t.stdout.text()), [`${MARK} Claude Code`, `${MARK} Fix the login page`, `${MARK} Write the price notes`]);
  assert.ok(t.stdout.text().includes(`\x1b]0;${MARK} Fix the login page\x07`), 'OSC 0, ended with BEL');
});

test('no title in print mode, and none with CLAUDE_CODE_DISABLE_TERMINAL_TITLE set', TIMEOUT, async () => {
  const sb = sandbox();
  for (const format of ['text', 'json', 'stream-json']) {
    const r = await runFake(['-p', 'Fix the login page [bash]', '--output-format', format, '--verbose'], sb);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(titlesIn(r.out), [], format);
  }
  const quiet = sandbox({ CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1' });
  const t = terminal(quiet);
  await t.until(/> $/);
  t.type('Fix the login page\r');
  await t.until(/Fix the login page\r\n\r\n> $/);
  t.type('/exit\r');
  assert.equal(await t.done, 0);
  assert.deepEqual(titlesIn(t.stdout.text()), []);
});

// The orb page's own rule for a title (orb.html fromTitle), read from the page, so the test follows the page.
function pageFromTitle() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8');
  const src = /function fromTitle\(t\) \{[^\n]*\}/.exec(html);
  assert.ok(src, 'orb.html has its fromTitle rule');
  return new Function(`${src[0]}; return fromTitle;`)();
}

test('end to end in a real terminal: the shell keeps the fake\'s titles, drops the program title the console adds, and the orb names itself by the topic', TIMEOUT, t => {
  const sb = sandbox();
  const steps = [{ after: '> ', type: 'Fix the login page. [bash]\r' }, { after: 'Fake output of: npm test', type: '/exit\r' }];
  const run = spawnSync(process.execPath, [path.join(FIX, 'pty-title.js')], {
    input: JSON.stringify({ file: process.execPath, args: [FAKE], cwd: sb.work, env: sb.env, steps }), encoding: 'utf8', windowsHide: true, timeout: 80000,
  });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.deepEqual([out.code, out.error], [0, ''], out.text);
  const raw = titlesIn(out.text);
  assert.ok(raw.includes(`${MARK} Claude Code`) && raw.includes(`${MARK} Fix the login page`), `the terminal showed the titles ${JSON.stringify(raw)}`);
  // The shell's filter, fed the way the terminal's output arrives: in pieces, a title split between two of them.
  const filter = windows.createTitleFilter();
  const pieces = out.text.match(/[^]{1,7}/g) || [];
  const shown = titlesIn(pieces.map(filter).join('') + filter(''));
  assert.deepEqual(shown.filter(x => windows.isProgramTitle(x)), [], `a program title reached the page: ${JSON.stringify(shown)}`);
  assert.deepEqual(shown.filter(x => x.startsWith(MARK)), [`${MARK} Claude Code`, `${MARK} Fix the login page`]);
  // ConPTY usually names the console after its program first (node.exe here); when it does, the filter above drops it.
  t.diagnostic(`the terminal showed ${raw.filter(x => windows.isProgramTitle(x)).length} program title(s), and the page none`);
  const fromTitle = pageFromTitle();
  assert.deepEqual(shown.map(fromTitle).filter(Boolean), ['Fix the login page'], 'Claude Code alone names nothing, and the topic names the orb');
});

test('the terminal: [crash] ends the session with its code and a closed input ends it normally', TIMEOUT, async () => {
  const sb = sandbox();
  const t = terminal(sb);
  await t.until(/> $/);
  t.type('[crash 7]\r');
  assert.equal(await t.done, 7);
  const t2 = terminal(sb, ['first words']);
  await t2.until(/first words/);
  t2.stdin.end();
  assert.equal(await t2.done, 0);
});

test('the fake never writes outside its temp folders and the work folder', TIMEOUT, async () => {
  const sb = sandbox();
  const outside = path.join(sb.root, 'outside.txt');
  await runFake(['-p', `[edit ${outside}] [bash]`], sb);
  assert.equal(fs.existsSync(outside), false, 'an edit outside the work folder is only reported');
  const top = fs.readdirSync(sb.root).sort();
  assert.deepEqual(top, ['config', 'tmp', 'work']);
});
