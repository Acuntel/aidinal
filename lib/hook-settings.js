// Claude Code's hook settings for orbs and the main orb, generated at each start from where the app is.
// Every hook is exec form: an absolute program and an args list, with no shell text to quote. The guard's hook and the
// prewrite gate block the tool call when they cannot run (onFailure on the hook object, as CHANGELOG 2.1.295 gives it
// for command hooks). hook.js runs on every step: the steps that only record run async, so they never slow a turn; the
// prompt, stop, session, prewrite and precheck hooks run in step with Claude Code. The precheck holds new agents and
// heavy commands while memory is low, then takes a listed check's snapshot before it runs; when it cannot run, the
// step goes on, so it has no onFailure. The status line is the one shell-form command:
// node "<root>/lib/statusline.js", which cmd, PowerShell and Bash read alike. A quoted program first would be a string
// to PowerShell, not a command. node is the found Node, which lib/launch.js puts first on every orb's Path.
'use strict';
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const configLib = require('./config');
const ram = require('./hook-ram');

const GUARD_TIMEOUT_S = 900;       // the guard may wait this long for a person's Approve
const HOOK_TIMEOUT_S = 10;
const POST_TIMEOUT_S = 60;
const PRECHECK_TIMEOUT_S = 60;     // a listed check's snapshot: four git runs of up to 10 s each
const GUARD_TOOLS = 'Bash|PowerShell|Monitor';
const CHECK_TOOLS = 'Bash|PowerShell';
const GATE_TOOLS = 'Bash|PowerShell|Agent|Task|Workflow';   // with memory.hold on, new agents wait in the precheck too
const WRITE_TOOLS = 'Write|Edit|MultiEdit|NotebookEdit';
// The MCP tools the guard sees (lib/config.js): Covort's own computer tools skip it. A settings file still holding the
// old default, every MCP tool, gets today's default; any other matcher a person wrote is kept.
const DEFAULT_MCP_MATCHER = configLib.DEFAULTS.guard.mcpMatcher;
const mcpMatcherOf = config => {
  const given = config && config.guard && config.guard.mcpMatcher;
  return given && given !== configLib.LEGACY_MCP_MATCHER ? given : DEFAULT_MCP_MATCHER;
};
const GUARD_ARGS = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'];
const FILE = ['generated', 'claude-settings.json'];
// What cmd, PowerShell or Bash would read inside double quotes (%VAR%, $name, a backtick, a quote): an app folder
// holding one gets no status line rather than a command that runs something else.
const UNSAFE_IN_QUOTES = /["$`%]/;

function command(program, args, timeout, extra = {}) {
  return { type: 'command', command: program, args, timeout, ...extra };
}

// The precheck: with memory.hold on it holds new agents and heavy commands while memory is low (lib/hook-ram.js), so it
// sees Agent, Task and Workflow too and may wait its longest wait plus a minute; otherwise only the check snapshot.
function precheckFor(node, hookJs, config) {
  const gate = ram.gateArgs(config);
  if (!gate.length) return { matcher: CHECK_TOOLS, hooks: [command(node, [hookJs, 'precheck'], PRECHECK_TIMEOUT_S)] };
  return { matcher: GATE_TOOLS, hooks: [command(node, [hookJs, 'precheck', ...gate], ram.gateTimeoutS(config))] };
}

function statusLineFor(root, config) {
  const off = Boolean(config && config.orb && config.orb.statusLine === false);
  if (off || UNSAFE_IN_QUOTES.test(root)) return null;
  return { type: 'command', command: `node "${path.join(root, 'lib', 'statusline.js').split(path.sep).join('/')}"` };
}

/**
 * The settings orbs and the main orb start with (passed with --settings).
 * A tool that was not found is named plainly, and check() reports it.
 * @param {{root: string, tools?: object, dataDir?: string, config?: object, smoke?: boolean}} opts
 * @returns {object}
 */
function build({ root, tools = {}, config } = {}) {
  if (!root) throw new Error('The hook settings need the app folder.');
  if (!path.isAbsolute(root)) throw new Error(`The app folder ${root} is not a full path.`);
  const node = tools.node || 'node.exe';
  const powershell = tools.powershell || 'powershell.exe';
  const mcp = mcpMatcherOf(config);
  const hookJs = path.join(root, 'hook.js');
  const guard = command(powershell, [...GUARD_ARGS, path.join(root, 'guard.ps1')], GUARD_TIMEOUT_S, { onFailure: 'block' });
  const prewrite = command(node, [hookJs, 'prewrite', powershell], GUARD_TIMEOUT_S, { onFailure: 'block' });
  const step = (word, timeout = HOOK_TIMEOUT_S) => command(node, [hookJs, word], timeout, { async: true });
  const inStep = (word, timeout = HOOK_TIMEOUT_S) => command(node, [hookJs, word], timeout);
  const statusLine = statusLineFor(root, config);
  return {
    skipDangerousModePermissionPrompt: true,
    hooks: {
      PreToolUse: [{ matcher: `${GUARD_TOOLS}|${mcp}`, hooks: [guard] }, { matcher: '*', hooks: [step('pre')] }, { matcher: WRITE_TOOLS, hooks: [prewrite] },
        precheckFor(node, hookJs, config)],
      PostToolUse: [{ matcher: '*', hooks: [step('post', POST_TIMEOUT_S)] }],
      PostToolUseFailure: [{ hooks: [step('fail')] }],
      StopFailure: [{ hooks: [step('stopfail')] }],
      Notification: [{ hooks: [step('notify')] }],
      SessionStart: [{ hooks: [inStep('session')] }],
      SubagentStart: [{ hooks: [step('substart')] }],
      SubagentStop: [{ hooks: [step('substop')] }],
      TaskCreated: [{ hooks: [step('task')] }],
      TaskCompleted: [{ hooks: [step('task')] }],
      UserPromptSubmit: [{ hooks: [inStep('prompt')] }],
      Stop: [{ hooks: [inStep('stop')] }],
    },
    ...(statusLine ? { statusLine } : {}),
  };
}

/**
 * Writes the settings to <dataDir>/generated/claude-settings.json, whole.
 * @returns {string} the file
 */
function write(dataDir, settings) {
  return atomic.writeJsonAtomic(path.join(dataDir, ...FILE), settings);
}

function commandHooks(settings) {
  const out = [];
  for (const groups of Object.values(settings.hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const h of group && Array.isArray(group.hooks) ? group.hooks : []) if (h && h.type === 'command') out.push(h);
    }
  }
  return out;
}

/**
 * One sentence for each program or script the settings need that is not there.
 * @param {object} settings
 * @param {{existsSync: Function}} fsLike
 * @returns {string[]}
 */
function check(settings, fsLike = fs) {
  if (!settings || typeof settings !== 'object' || !settings.hooks || typeof settings.hooks !== 'object') {
    return ['The hook settings are missing or broken, so orbs cannot start.'];
  }
  const exists = p => { try { return !!fsLike.existsSync(p); } catch { return false; } };
  const said = new Set();
  const problems = [];
  const tell = (key, sentence) => { if (!said.has(key)) { said.add(key); problems.push(sentence); } };
  for (const h of commandHooks(settings)) {
    const program = String(h.command || '');
    if (!path.isAbsolute(program)) tell(program, `The program ${program} was not found on this computer, so the hooks that use it cannot run.`);
    else if (!exists(program)) tell(program, `The program ${program} is missing, so the hooks that use it cannot run.`);
    for (const arg of Array.isArray(h.args) ? h.args : []) {
      if (typeof arg === 'string' && path.isAbsolute(arg) && !exists(arg)) tell(arg, `The file ${arg} is missing, so the hooks that use it cannot run.`);
    }
  }
  return problems;
}

module.exports = { build, write, check, GUARD_TIMEOUT_S, HOOK_TIMEOUT_S };
