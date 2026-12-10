// The start gate: what orbs need on this computer, checked at each start and by `npm run doctor`.
// A required check that fails refuses orbs with its one sentence; the others are notices.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const paths = require('./paths');
const atomic = require('./atomic');
const configLib = require('./config');
const hookSettings = require('./hook-settings');

// Exec-form hook args came in 2.1.139, onFailure on command hooks in 2.1.295, and Monitor in background tasks in 2.1.329.
const MIN_CLAUDE = '2.1.329';
const APP_ROOT = path.join(__dirname, '..');
const NOTIFY_SCRIPT = 'claude-notify.mjs';
const NOTIFY_FLAG = 'CLAUDE_NOTIFY_DRY';
const NOTICE_EVENTS = ['Notification', 'Stop', 'SessionEnd', 'UserPromptSubmit'];
const INLINE_NODE = /(^|[\s"'\\/])node(\.exe)?["']?\s+(-e|--eval|-p|--print)\b/i;
const MAX_NAME = 60;
// Either key, in any settings file an orb loads, turns off the hooks the Approve check (guard.ps1) runs in.
const HOOKS_OFF_KEYS = ['disableAllHooks', 'allowManagedHooksOnly'];
const RECHECK_TOOLS_MS = 30 * 1000;    // a refused gate looks for the tools again at most this often
// The guard's parts are the list guard.ps1 itself loads them from, $script:Parts = @('util', 'rules', ...), each one
// guard/<name>.ps1 beside it. It is read from the file at each check, never copied, since the guard gains parts.
const GUARD_PARTS = /\$script:Parts\s*=\s*@\(([^)]*)\)/i;
const QUOTED = /'([^']*)'|"([^"]*)"/g;
const PART_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const STATUS_LINE = path.join('lib', 'statusline.js');   // the status line command the generated settings run

// Naming a person's hook: only its program, or the script file a known interpreter runs. Arguments can hold webhook
// addresses and tokens, so no other word of the command is ever used.
const URL_LIKE = /:\/\//;
const HOST_PATH = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?[\\/]/i;     // ntfy.sh/topic: an address, not a file
const ENV_WORD = /^[A-Za-z_][A-Za-z0-9_]*=/;                      // VAR=value before a program
const SCRIPT_NAME = /^[^\s"'\\/]+\.(?:mjs|cjs|js|ps1|py|sh|cmd|bat)$/i;
const LEAD_WORDS = new Set(['!', 'then', 'do', 'else', 'exec', 'command', 'call', 'env', 'nohup', 'time']);
const TEST_WORDS = new Set(['[', '[[', 'test', 'if', 'while', 'until']);
const INTERPRETERS = new Set(['node', 'nodejs', 'bun', 'deno', 'python', 'python3', 'py', 'pythonw', 'bash', 'sh', 'zsh',
  'pwsh', 'powershell', 'cscript', 'wscript', 'ruby', 'perl']);

/** Compares two versions such as 2.1.339 and 2.1.329, part by part. */
function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

const result = (id, ok, say, required = true) => ({ id, ok, say, required });

function claudeCheck(tools) {
  if (!tools.claude) return result('claude', false, 'Claude Code was not found on this computer, so orbs cannot start until it is installed.');
  const v = tools.claudeVersion;
  if (!v) return result('claude', false, 'Claude Code did not report its version, so orbs cannot start until claude --version answers.');
  if (compareVersions(v, MIN_CLAUDE) < 0) return result('claude', false, `Claude Code ${v} is older than ${MIN_CLAUDE}, so orbs cannot start until you run claude update.`);
  return result('claude', true, `Claude Code ${v} is installed.`);
}

function toolCheck(id, file, name, missing, required = true) {
  return file ? result(id, true, `${name} is at ${file}.`, required) : result(id, false, missing, required);
}

function workdirCheck(wd) {
  if (!wd || !wd.dir) return result('workdir', false, (wd && wd.problem) || 'There is no usable work folder, so orbs cannot start.');
  return result('workdir', true, wd.created ? `Aidinal made the work folder ${wd.dir} for orbs.` : `The work folder is ${wd.dir}.`);
}

function fileCheck(id, root, name, what, exists, { then = 'orbs cannot start', required = true } = {}) {
  const file = path.join(root, name);
  return exists(file) ? result(id, true, `The ${what} ${name} is in the app folder.`, required) : result(id, false, `The ${what} ${name} is missing from ${root}, so ${then}.`, required);
}

/**
 * The parts guard.ps1 loads, in its own order, read from its $script:Parts list. Null when the text holds no such list,
 * or the list holds anything but quoted plain names.
 * @param {string} text guard.ps1's text
 * @returns {string[]|null}
 */
function guardParts(text) {
  const m = GUARD_PARTS.exec(typeof text === 'string' ? text : '');
  if (!m || m[1].replace(QUOTED, '').replace(/[\s,]/g, '')) return null;
  const names = [...m[1].matchAll(QUOTED)].map(q => (q[1] === undefined ? q[2] : q[1]));
  return names.length && names.every(n => PART_NAME.test(n)) ? names : null;
}

function readParts(file, readText) {
  try { return guardParts(readText(file)); } catch { return null; }
}

// One line for the guard's parts when every one is there, else one sentence for each missing part. Without guard.ps1
// its own line says so, and there is no list to read.
function guardPartsChecks(root, exists, readText) {
  const guard = path.join(root, 'guard.ps1');
  if (!exists(guard)) return [];
  const names = readParts(guard, readText);
  if (!names) return [result('guardparts', false, 'Aidinal could not read the list of parts in the guard file guard.ps1, so orbs cannot start.')];
  const missing = names.map(n => path.join('guard', `${n}.ps1`)).filter(rel => !exists(path.join(root, rel)));
  if (!missing.length) return [result('guardparts', true, `The guard's ${names.length === 1 ? 'one part is' : `${names.length} parts are`} in the app folder.`)];
  return missing.map(rel => result('guardparts', false, `The guard part ${rel} is missing from ${root}, so the guard cannot run and orbs cannot start.`));
}

const readUtf8 = file => fs.readFileSync(file, 'utf8');

function loadPtyNative() {
  return require('node-pty/lib/utils').loadNativeModule('conpty');
}

// node-pty loads its own build first, then the prebuild for this computer's platform and processor.
function ptyCheck(loadPty) {
  let dir;
  try {
    dir = String((loadPty() || {}).dir || '');
  } catch (e) {
    const why = String((e && e.message) || e).split(/\r?\n/)[0].replace(/[.\s]+$/, '');
    return result('pty', false, `The terminal part node-pty could not load on this computer (${why}), so orbs cannot open a terminal.`);
  }
  const prebuild = /prebuilds[\\/]+([^\\/]+)/.exec(dir);
  if (prebuild) return result('pty', true, `The terminal part node-pty ${prebuild[1]} loads on this computer.`);
  return result('pty', true, 'The terminal part node-pty, built on this computer, loads.');
}

const trustKey = p => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * Whether Claude Code has trusted a folder: projects[<folder or a parent>].hasTrustDialogAccepted in .claude.json.
 * @returns {boolean}
 */
function trusted(claudeJson, dir) {
  const projects = claudeJson && typeof claudeJson === 'object' ? claudeJson.projects : null;
  if (!projects || typeof projects !== 'object' || !dir) return false;
  const table = new Map(Object.entries(projects).map(([k, v]) => [trustKey(k), v]));
  for (let cur = path.resolve(dir); ; cur = path.dirname(cur)) {
    const entry = table.get(trustKey(cur));
    if (entry && entry.hasTrustDialogAccepted === true) return true;
    if (path.dirname(cur) === cur) return false;
  }
}

function trustCheck(claudeJson, dir) {
  return trusted(claudeJson, dir)
    ? result('trust', true, 'Claude Code trusts the work folder.', false)
    : result('trust', false, 'Claude Code has not trusted the work folder yet, so the first orb there may ask whether to trust it.', false);
}

// The settings files orbs load besides Aidinal's own: the person's, unless user settings are off for orbs, and the
// work folder's project and local files, which orbs always load.
function orbSettingsFiles(home, userSettings, workdir) {
  const own = userSettings ? [path.join(home, '.claude', 'settings.json')] : [];
  const wd = workdir && workdir.dir;
  return wd ? [...own, path.join(wd, '.claude', 'settings.json'), path.join(wd, '.claude', 'settings.local.json')] : own;
}

function hooksCheck(files, readJson) {
  for (const file of files) {
    const s = readJson(file, null);
    const key = s && typeof s === 'object' && !Array.isArray(s) ? HOOKS_OFF_KEYS.find(k => s[k] === true) : '';
    if (key) return result('hooks', false, `The settings file ${file} sets ${key}, which turns off the Approve check in orbs, so orbs cannot start until that setting is removed.`);
  }
  return result('hooks', true, 'No settings file turns off the hooks the Approve check runs in.');
}

// The status line shows an orb's tokens, cost and usage limits, so a missing one is a notice, and there is nothing to
// look for when it is turned off (config.orb.statusLine false).
function statusLineChecks(root, exists, on) {
  if (!on) return [];
  return [fileCheck('statusline', root, STATUS_LINE, 'status line file', exists, { then: 'orbs cannot show their tokens, cost or usage limits', required: false })];
}

/**
 * Every check, in the order the command line prints them.
 * @param {{root?: string, tools?: object, workdir?: object, exists?: Function, readText?: Function, loadPty?: Function,
 *   claudeJson?: object, readJson?: Function, home?: string, userSettings?: boolean, statusLine?: boolean}} deps
 *   readText reads a file as text (guard.ps1, for its list of parts); statusLine false skips the status line's file
 * @returns {{id: string, ok: boolean, say: string, required: boolean}[]}
 */
function check(deps = {}) {
  const tools = deps.tools || {};
  const root = deps.root || APP_ROOT;
  const exists = deps.exists || fs.existsSync;
  const settingsFiles = orbSettingsFiles(deps.home || os.homedir(), deps.userSettings !== false, deps.workdir);
  const results = [
    claudeCheck(tools),
    toolCheck('node', tools.node, 'Node', 'Node was not found on this computer, so the hooks cannot run and orbs cannot start.'),
    toolCheck('powershell', tools.powershell, 'PowerShell', 'PowerShell was not found on this computer, so the guard cannot run and orbs cannot start.'),
    toolCheck('gitbash', tools.gitBash, 'Git Bash', 'Git Bash was not found, so orbs may not run Bash commands until Git for Windows is installed.', false),
    workdirCheck(deps.workdir),
    fileCheck('guard', root, 'guard.ps1', 'guard file', exists),
    ...guardPartsChecks(root, exists, deps.readText || readUtf8),
    fileCheck('hook', root, 'hook.js', 'hook file', exists),
    ...statusLineChecks(root, exists, deps.statusLine !== false),
    hooksCheck(settingsFiles, deps.readJson || atomic.readJson),
    ptyCheck(deps.loadPty || loadPtyNative),
  ];
  const wd = deps.workdir && deps.workdir.dir;
  return wd ? [...results, trustCheck(deps.claudeJson, wd)] : results;
}

/** True when every required check passed. */
function canStartOrbs(results) {
  return Array.isArray(results) && results.every(r => r.ok || !r.required);
}

/** The sentence an orb is refused with: the first required check that failed, or an empty string. */
function refusal(results) {
  const failed = (Array.isArray(results) ? results : []).find(r => !r.ok && r.required);
  return failed ? failed.say : '';
}

/**
 * Every check the app's start gate runs: check() plus one Blocked line for each program or file the generated hook
 * settings need that is missing. deps.settings is those settings as read back from disk, or null when unreadable.
 * @returns {{id: string, ok: boolean, say: string, required: boolean}[]}
 */
function checkGate(deps = {}) {
  const exists = deps.exists || fs.existsSync;
  const missing = hookSettings.check(deps.settings, { existsSync: exists }).map(say => result('hookfiles', false, say));
  return [...check(deps), ...missing];
}

/**
 * The start gate a running app keeps. run() checks again before each orb start and each main-orb message, so a file
 * or tool that went missing after start refuses the orb. When the last run refused, it first calls lookAgain() (the
 * tools found again), at most once per `every` ms, so claude update or a newly made folder takes effect.
 * @param {{check: Function, lookAgain?: Function, now?: Function, every?: number}} opts
 * @returns {{run: Function, ok: Function, refusal: Function, results: Function}}
 */
function createGate({ check: checkNow, lookAgain = () => {}, now = Date.now, every = RECHECK_TOOLS_MS }) {
  let results = [];
  let lookedAt = -Infinity;
  return {
    run() {
      if (!canStartOrbs(results) && now() - lookedAt >= every) { lookedAt = now(); lookAgain(); }
      results = checkNow();
      return results;
    },
    ok: () => canStartOrbs(results),
    refusal: () => refusal(results),
    results: () => results,
  };
}

// ---------- the person's own hooks that also run inside orbs ----------

function expandHome(p, home) {
  const out = String(p).replace(/^["']|["']$/g, '')
    .replace(/^(\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%|~)(?=[\\/]|$)/i, () => home);
  return path.normalize(path.isAbsolute(out) ? out : path.join(home, out));
}

function hookText(h) {
  return [h.command, ...(Array.isArray(h.args) ? h.args : [])].filter(x => typeof x === 'string').join(' ');
}

function notifyScript(h, home) {
  const text = hookText(h);
  const m = /(["']?)([^"'\s]*claude-notify\.mjs)\1/i.exec(text);
  return m ? expandHome(m[2], home) : '';
}

function honoursDry(script, fsLike) {
  try { return String(fsLike.readFileSync(script, 'utf8')).includes(NOTIFY_FLAG); } catch { return false; }
}

const isAddress = w => URL_LIKE.test(w) || HOST_PATH.test(w);

// Shell text as commands of words: quotes keep a word whole, and && || ; | & split commands (not the & of 2>&1).
function shellCommands(text) {
  const commands = [[]];
  let word = null;
  let quote = '';
  const endWord = () => { if (word !== null) commands[commands.length - 1].push(word); word = null; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ''; else word += c; continue; }
    if (c === '"' || c === "'") { quote = c; word = word || ''; continue; }
    if (/\s/.test(c)) { endWord(); continue; }
    if ('&|;'.includes(c) && !(c === '&' && /[<>]/.test(text[i - 1] || ''))) {
      endWord();
      if (commands[commands.length - 1].length) commands.push([]);
      continue;
    }
    word = (word || '') + c;
  }
  endWord();
  return commands.filter(words => words.length);
}

// One command's name: its program, or the script file a known interpreter runs. Never an address, never a
// VAR=value word, and never a test such as [ -f x ].
function commandName(words) {
  let i = 0;
  while (i < words.length && (!words[i] || ENV_WORD.test(words[i]) || LEAD_WORDS.has(words[i]))) i++;
  const program = words[i];
  if (!program || TEST_WORDS.has(program) || isAddress(program)) return '';
  const base = path.basename(program.replace(/[\\/]+$/, ''));
  if (!INTERPRETERS.has(base.toLowerCase().replace(/\.exe$/, ''))) return base;
  const script = words.slice(i + 1).find(w => !w.startsWith('-') && !isAddress(w) && SCRIPT_NAME.test(path.basename(w)));
  return script ? path.basename(script) : base;
}

function shellName(text) {
  if (INLINE_NODE.test(text)) return 'an inline Node script';
  return shellCommands(text).map(commandName).find(Boolean) || 'a command hook';
}

/** A short name for a hook, for a notice the person reads: its program or its script, never an argument or address. */
function hookName(h) {
  const kinds = { http: 'an http hook', prompt: 'a prompt hook', agent: 'an agent hook', mcp_tool: 'an MCP tool hook' };
  if (!h || typeof h !== 'object') return 'a hook';
  if (h.type !== 'command') return kinds[h.type] || 'a hook';
  const args = Array.isArray(h.args) ? h.args.filter(a => typeof a === 'string') : [];
  const name = args.length ? commandName([String(h.command || ''), ...args]) : shellName(String(h.command || ''));
  return (name || 'a command hook').slice(0, MAX_NAME);
}

function groupsOf(hooks, event) {
  return Array.isArray(hooks[event]) ? hooks[event] : [];
}

/**
 * The person's own hooks that also run inside orbs (orbs load user settings unless that is turned off).
 * claude-notify.mjs prints instead of showing when CLAUDE_NOTIFY_DRY is set, so it is quieted through env;
 * any other hook on Notification, Stop, SessionEnd or UserPromptSubmit is named as unknown, once.
 * @returns {{env: object, unknown: {event: string, name: string}[]}}
 */
function noticeHooks(userSettings, fsLike = fs, opts = {}) {
  const hooks = userSettings && typeof userSettings === 'object' ? userSettings.hooks : null;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return { env: {}, unknown: [] };
  const home = opts.home || os.homedir();
  let env = {};
  const unknown = [];
  for (const event of NOTICE_EVENTS) {
    for (const group of groupsOf(hooks, event)) {
      for (const h of group && Array.isArray(group.hooks) ? group.hooks : []) {
        const script = h && h.type === 'command' ? notifyScript(h, home) : '';
        if (script && honoursDry(script, fsLike)) { env = { [NOTIFY_FLAG]: '1' }; continue; }
        const name = hookName(h);
        if (!unknown.some(u => u.event === event && u.name === name)) unknown.push({ event, name });
      }
    }
  }
  return { env, unknown };
}

const joinAnd = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/** One sentence naming the person's other hooks that run inside orbs, or an empty string. */
function hooksNotice(unknown) {
  if (!Array.isArray(unknown) || !unknown.length) return '';
  const events = [...new Set(unknown.map(u => u.event))];
  const parts = events.map(e => `${e} (${unknown.filter(u => u.event === e).map(u => u.name).join(', ')})`);
  return `Your own Claude Code hooks for ${joinAnd(parts)} also run inside orbs, unless user settings are turned off for orbs.`;
}

// ---------- the command line: npm run doctor ----------

function savedConfig() {
  return configLib.validate(atomic.readJson(path.join(paths.dataDirFor(), configLib.FILE), {})).config;
}

// Read only: the command line never writes the config, never makes the work folder and never changes .claude.json.
function liveDeps(deps) {
  const saved = deps.workdir && 'userSettings' in deps ? null : savedConfig();
  return {
    root: deps.root || APP_ROOT,
    tools: deps.tools || paths.findTools(),
    workdir: deps.workdir || paths.workdir(saved, { create: false }),
    exists: deps.exists || fs.existsSync,
    readText: deps.readText || readUtf8,
    loadPty: deps.loadPty || loadPtyNative,
    claudeJson: 'claudeJson' in deps ? deps.claudeJson : atomic.readJson(path.join(os.homedir(), '.claude.json'), null),
    readJson: deps.readJson || atomic.readJson,
    home: deps.home || os.homedir(),
    userSettings: 'userSettings' in deps ? deps.userSettings : saved.orb.userSettings !== false,
    statusLine: 'statusLine' in deps ? deps.statusLine : !saved || saved.orb.statusLine !== false,
  };
}

const LABEL = r => (r.ok ? 'OK' : r.required ? 'Blocked' : 'Notice');

/**
 * Prints one line per check and a last line, and gives the exit code: 0 when orbs can start, else 1.
 * @returns {number}
 */
function cli(deps = {}) {
  const write = deps.write || (line => process.stdout.write(line + '\n'));
  const results = check(liveDeps(deps));
  for (const r of results) write(`${LABEL(r)} ${r.say}`);
  const ok = canStartOrbs(results);
  write(ok ? 'Orbs can start on this computer.' : 'Orbs cannot start on this computer until each Blocked line is fixed.');
  return ok ? 0 : 1;
}

if (require.main === module) process.exitCode = cli();

module.exports = {
  check, checkGate, createGate, canStartOrbs, refusal, noticeHooks, hooksNotice, hookName, trusted, compareVersions, cli, guardParts,
  MIN_CLAUDE, RECHECK_TOOLS_MS,
};
