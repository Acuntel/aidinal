'use strict';
// lib/hook-settings.js: Claude Code's hook settings, generated at start in exec form from where the app is.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const hookSettings = require('../lib/hook-settings');
const configLib = require('../lib/config');

const ROOT_A = path.join('D:', 'apps', 'aidinal-one');
const ROOT_B = path.join('E:', 'other place', 'aidinal-two');
const TOOLS = { node: path.join('D:', 'node', 'node.exe'), powershell: path.join('D:', 'ps', 'powershell.exe') };
const config = configLib.validate({}).config;
const built = (root = ROOT_A, cfg = config) => hookSettings.build({ root, tools: TOOLS, dataDir: path.join('D:', 'data'), config: cfg, smoke: false });
const everyHook = settings => Object.values(settings.hooks).flatMap(groups => groups.flatMap(g => g.hooks));

test('every hook is exec form: an absolute program, an args list, a timeout and no shell text', () => {
  const hooks = everyHook(built());
  assert.ok(hooks.length >= 5);
  for (const h of hooks) {
    assert.equal(h.type, 'command');
    assert.ok(path.isAbsolute(h.command), h.command);
    assert.ok(Array.isArray(h.args) && h.args.length > 0);
    assert.equal(typeof h.timeout, 'number');
    assert.doesNotMatch(h.command, /\s-|"/);
  }
});

test('the guard comes first: Bash|PowerShell|Monitor|mcp__.*, timeout 900, onFailure block on the hook object', () => {
  const settings = built();
  const first = settings.hooks.PreToolUse[0];
  assert.equal(first.matcher, 'Bash|PowerShell|Monitor|mcp__.*');
  assert.equal(first.onFailure, undefined);
  const guard = first.hooks[0];
  assert.equal(guard.command, TOOLS.powershell);
  assert.deepEqual(guard.args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT_A, 'guard.ps1')]);
  assert.equal(guard.timeout, 900);
  assert.equal(guard.onFailure, 'block');
});

test('hook.js runs with Node for tool, prompt, stop and notify, timeout 10', () => {
  const settings = built();
  const want = { PostToolUse: ['Write|Edit', 'tool'], UserPromptSubmit: [undefined, 'prompt'], Stop: [undefined, 'stop'], Notification: [undefined, 'notify'] };
  for (const [event, [matcher, word]] of Object.entries(want)) {
    const groups = settings.hooks[event];
    assert.equal(groups.length, 1, event);
    assert.equal(groups[0].matcher, matcher, event);
    assert.equal(groups[0].hooks.length, 1);
    const h = groups[0].hooks[0];
    assert.equal(h.command, TOOLS.node);
    assert.deepEqual(h.args, [path.join(ROOT_A, 'hook.js'), word]);
    assert.equal(h.timeout, 10);
  }
});

test('the top level skips the bypass warning', () => {
  assert.equal(built().skipDangerousModePermissionPrompt, true);
});

test('the guard matcher follows config.guard.mcpMatcher', () => {
  const narrow = configLib.set(config, 'guard.mcpMatcher', 'mcp__(gmail|slack)__.*');
  assert.equal(built(ROOT_A, narrow).hooks.PreToolUse[0].matcher, 'Bash|PowerShell|Monitor|mcp__(gmail|slack)__.*');
});

test('built for another root, the settings never hold the first root', () => {
  const b = JSON.stringify(built(ROOT_B));
  assert.ok(!b.includes(ROOT_A));
  assert.ok(!b.includes(JSON.stringify(ROOT_A).slice(1, -1)));
  assert.ok(b.includes(JSON.stringify(path.join(ROOT_B, 'guard.ps1')).slice(1, -1)));
});

test('build needs a full app folder', () => {
  assert.throws(() => hookSettings.build({ root: 'aidinal', tools: TOOLS, config }), /full path/);
  assert.throws(() => hookSettings.build({ tools: TOOLS, config }), /app folder/);
});

test('without a found Node or PowerShell the program is named plainly, and check says so', () => {
  const settings = hookSettings.build({ root: ROOT_A, tools: {}, config });
  const hooks = everyHook(settings);
  assert.equal(hooks[0].command, 'powershell.exe');
  assert.ok(hooks.slice(1).every(h => h.command === 'node.exe'));
  const problems = hookSettings.check(settings, { existsSync: () => true });
  assert.ok(problems.some(p => p.includes('powershell.exe')));
  assert.ok(problems.some(p => p.includes('node.exe')));
});

test('write puts the settings in <data>/generated/claude-settings.json', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-hooks-'));
  try {
    const file = hookSettings.write(data, built());
    assert.equal(file, path.join(data, 'generated', 'claude-settings.json'));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), built());
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('check names each missing file once', () => {
  const settings = built();
  const present = new Set([TOOLS.powershell]);
  const problems = hookSettings.check(settings, { existsSync: p => present.has(p) });
  assert.equal(problems.length, 3);
  assert.ok(problems.some(p => p.includes(path.join(ROOT_A, 'guard.ps1'))));
  assert.ok(problems.some(p => p.includes(path.join(ROOT_A, 'hook.js'))));
  assert.ok(problems.some(p => p.includes(TOOLS.node)));
  for (const p of problems) assert.match(p, /\.$/);
});

test('check finds nothing wrong when every file is there, and reads a broken settings object as a problem', () => {
  assert.deepEqual(hookSettings.check(built(), { existsSync: () => true }), []);
  assert.equal(hookSettings.check(null, { existsSync: () => true }).length, 1);
});
