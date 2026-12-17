'use strict';
// lib/hook-settings.js: Claude Code's hook settings, generated at start in exec form from where the app is.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const hookSettings = require('../lib/hook-settings');
const configLib = require('../lib/config');
const launch = require('../lib/launch');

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

const GUARD_MATCHER = `Bash|PowerShell|Monitor|${configLib.DEFAULTS.guard.mcpMatcher}`;

test('the guard comes first: Bash, PowerShell, Monitor and the MCP tools, timeout 900, onFailure block on the hook object', () => {
  const settings = built();
  const first = settings.hooks.PreToolUse[0];
  assert.equal(first.matcher, GUARD_MATCHER);
  assert.equal(first.onFailure, undefined);
  const guard = first.hooks[0];
  assert.equal(guard.command, TOOLS.powershell);
  assert.deepEqual(guard.args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT_A, 'guard.ps1')]);
  assert.equal(guard.timeout, 900);
  assert.equal(guard.onFailure, 'block');
});

// Every step hook, as formats.md lists them: event, matcher, step word, async or not, timeout.
const STEPS = [
  ['PreToolUse', '*', 'pre', true, 10], ['PreToolUse', 'Bash|PowerShell|Agent|Task|Workflow', 'precheck', false, 660],
  ['PostToolUse', '*', 'post', true, 60], ['PostToolUseFailure', undefined, 'fail', true, 10],
  ['StopFailure', undefined, 'stopfail', true, 10], ['Notification', undefined, 'notify', true, 10], ['SessionStart', undefined, 'session', false, 10],
  ['SubagentStart', undefined, 'substart', true, 10], ['SubagentStop', undefined, 'substop', true, 10], ['TaskCreated', undefined, 'task', true, 10],
  ['TaskCompleted', undefined, 'task', true, 10], ['UserPromptSubmit', undefined, 'prompt', false, 10], ['Stop', undefined, 'stop', false, 10],
];

test('hook.js runs with Node on every step: the step hooks async, prompt, stop, session and precheck sync', () => {
  const settings = built();
  for (const [event, matcher, word, async, timeout] of STEPS) {
    const group = settings.hooks[event].find(g => g.hooks.some(h => h.args[1] === word));
    assert.ok(group, `${event} runs ${word}`);
    assert.equal(group.matcher, matcher, event);
    assert.equal(group.hooks.length, 1);
    const h = group.hooks[0];
    assert.equal(h.command, TOOLS.node);
    assert.deepEqual(h.args.slice(0, 2), [path.join(ROOT_A, 'hook.js'), word]);
    assert.deepEqual(h.args.slice(2), word === 'precheck' ? ['gate=600'] : [], `${event} ${word} args`);
    assert.equal(h.timeout, timeout, `${event} ${word}`);
    assert.equal(h.async === true, async, `${event} ${word} async`);
    assert.equal(h.onFailure, undefined, `${event} ${word} never blocks`);
  }
});

test('prewrite is sync, gets the guard\'s PowerShell, timeout 900 and onFailure block on the hook object', () => {
  const pre = built().hooks.PreToolUse;
  const group = pre.find(g => g.matcher === 'Write|Edit|MultiEdit|NotebookEdit');
  assert.ok(group);
  assert.equal(group.onFailure, undefined);
  assert.deepEqual(group.hooks, [{ type: 'command', command: TOOLS.node, args: [path.join(ROOT_A, 'hook.js'), 'prewrite', TOOLS.powershell], timeout: 900, onFailure: 'block' }]);
  assert.deepEqual(pre.map(g => g.matcher), [GUARD_MATCHER, '*', 'Write|Edit|MultiEdit|NotebookEdit', 'Bash|PowerShell|Agent|Task|Workflow']);
});

const precheckOf = settings => settings.hooks.PreToolUse.find(g => g.hooks.some(h => h.args[1] === 'precheck'));

test("the precheck holds new work while memory is low, then takes a check's snapshot: sync, timeout the longest wait plus 60 s, never blocks", () => {
  assert.deepEqual(precheckOf(built()), { matcher: 'Bash|PowerShell|Agent|Task|Workflow',
    hooks: [{ type: 'command', command: TOOLS.node, args: [path.join(ROOT_A, 'hook.js'), 'precheck', 'gate=600'], timeout: 660 }] });
  const three = configLib.set(config, 'memory.maxWaitMin', 3);
  assert.deepEqual(precheckOf(built(ROOT_A, three)).hooks[0].args.slice(2), ['gate=180']);
  assert.equal(precheckOf(built(ROOT_A, three)).hooks[0].timeout, 240);
});

test('with memory.hold off the precheck only takes the check snapshot: Bash and PowerShell, timeout 60, no gate word', () => {
  const off = configLib.set(config, 'memory.hold', false);
  assert.deepEqual(precheckOf(built(ROOT_A, off)), { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: TOOLS.node, args: [path.join(ROOT_A, 'hook.js'), 'precheck'], timeout: 60 }] });
});

test('a memory.heavy list of its own reaches the precheck as one word the gate reads back; the default list adds none', () => {
  const own = configLib.set(config, 'memory.heavy', ['^make\\b', 'rw\\s+"?npm']);
  const args = precheckOf(built(ROOT_A, own)).hooks[0].args;
  assert.equal(args.length, 4);
  assert.deepEqual(require('../lib/hook-ram').gateOptions(args.slice(2)).heavy.map(String), ['/^make\\b/i', '/rw\\s+"?npm/i']);
  assert.deepEqual(hookSettings.check(built(ROOT_A, own), { existsSync: () => true }), [], 'the gate words are not files to look for');
});

test('P01\'s Notification and PostToolUse entries are replaced, never doubled, and no hook runs twice', () => {
  const settings = built();
  assert.deepEqual(settings.hooks.PostToolUse.map(g => [g.matcher, g.hooks.map(h => h.args[1])]), [['*', ['post']]]);
  assert.deepEqual(settings.hooks.Notification.map(g => [g.matcher, g.hooks.map(h => h.args[1])]), [[undefined, ['notify']]]);
  const words = everyHook(settings).filter(h => h.command === TOOLS.node).map(h => h.args[1]);
  assert.ok(!words.includes('tool'));
  const seen = new Set();
  for (const [event, groups] of Object.entries(settings.hooks)) {
    for (const h of groups.flatMap(g => g.hooks)) {
      const key = `${event} ${h.command} ${JSON.stringify(h.args)}`;
      assert.ok(!seen.has(key), key);
      seen.add(key);
    }
  }
  assert.deepEqual(Object.keys(settings.hooks).sort(), ['Notification', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'SessionStart', 'Stop', 'StopFailure',
    'SubagentStart', 'SubagentStop', 'TaskCompleted', 'TaskCreated', 'UserPromptSubmit']);
});

test('statusLine runs lib/statusline.js through node in shell form, the only shell-form command, and an orb finds the found Node first', () => {
  const settings = built(ROOT_B);
  const script = path.join(ROOT_B, 'lib', 'statusline.js').split(path.sep).join('/');
  assert.deepEqual(settings.statusLine, { type: 'command', command: `node "${script}"` }, 'formats.md: node "<root>/lib/statusline.js", read alike by cmd, PowerShell and Bash');
  const portable = path.join('D:', 'portable apps', 'node', 'node.exe');
  const away = hookSettings.build({ root: ROOT_B, tools: { ...TOOLS, node: portable }, config });
  assert.equal(away.statusLine.command, `node "${script}"`, 'a quoted program first would be a string to PowerShell, not a command');
  const env = launch.buildEnv({ base: { Path: path.join('D:', 'elsewhere') }, tools: { nodeDir: path.dirname(portable) } });
  assert.equal(env.Path.split(';')[0], path.dirname(portable), 'an orb\'s Path starts with the found Node\'s folder, so node is that Node');
  assert.ok(everyHook(settings).every(h => Array.isArray(h.args)));
  const off = configLib.set(config, 'orb.statusLine', false);
  assert.equal(built(ROOT_A, off).statusLine, undefined);
  for (const odd of ['say "hi"', 'cost$', 'tick`', '100%']) assert.equal(built(path.join('D:', odd)).statusLine, undefined, odd);
});

test('the top level skips the bypass warning', () => {
  assert.equal(built().skipDangerousModePermissionPrompt, true);
});

test('the guard matcher follows config.guard.mcpMatcher', () => {
  const narrow = configLib.set(config, 'guard.mcpMatcher', 'mcp__(gmail|slack)__.*');
  assert.equal(built(ROOT_A, narrow).hooks.PreToolUse[0].matcher, 'Bash|PowerShell|Monitor|mcp__(gmail|slack)__.*');
});

// Claude Code's matcher rules, as tools/fake-claude.js plays them: a matcher with more than names is a regex, unanchored.
const matches = (matcher, name) => new RegExp(matcher).test(name);
const computerTools = require('../lib/computer-tools').TOOLS.map(t => `mcp__computer__${t.name}`);

test('by default Covort\'s own computer tools skip the guard\'s PowerShell start, and every other MCP tool still reaches the guard', () => {
  const guardMatcher = built().hooks.PreToolUse[0].matcher;
  assert.equal(computerTools.length, 12);
  for (const name of computerTools) {
    assert.equal(matches(guardMatcher, name), false, name);
    assert.equal(matches(`^(?:${guardMatcher})$`, name), false, `${name}, anchored`);
  }
  for (const name of ['mcp__computer__send_email', 'mcp__computer__click_send', 'mcp__computer-use__left_click', 'mcp__claude-in-chrome__computer', 'mcp__gmail__send_message',
    'Bash', 'PowerShell', 'Monitor']) {
    assert.equal(matches(guardMatcher, name), true, name);
    assert.equal(matches(`^(?:${guardMatcher})$`, name), true, `${name}, anchored`);
  }
});

test('a saved config holding the old default, mcp__.*, gets today\'s default; any other matcher is kept as written', () => {
  const old = configLib.set(config, 'guard.mcpMatcher', 'mcp__.*');
  assert.equal(built(ROOT_A, old).hooks.PreToolUse[0].matcher, `Bash|PowerShell|Monitor|${configLib.DEFAULTS.guard.mcpMatcher}`);
  const every = configLib.set(config, 'guard.mcpMatcher', 'mcp__.+');
  assert.equal(built(ROOT_A, every).hooks.PreToolUse[0].matcher, 'Bash|PowerShell|Monitor|mcp__.+', 'every MCP tool to the guard, if a person asks for it');
  assert.ok(matches(built(ROOT_A, every).hooks.PreToolUse[0].matcher, 'mcp__computer__click'));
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
