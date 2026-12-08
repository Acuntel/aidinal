// The start gate: what orbs need on this computer, checked at each start and by `npm run doctor`.
// A required check that fails refuses orbs with its one sentence; the others are notices.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const paths = require('./paths');
const atomic = require('./atomic');
const configLib = require('./config');

// Exec-form hook args came in 2.1.139, onFailure on command hooks in 2.1.295, and Monitor in background tasks in 2.1.329.
const MIN_CLAUDE = '2.1.329';
const APP_ROOT = path.join(__dirname, '..');
const NOTIFY_SCRIPT = 'claude-notify.mjs';
const NOTIFY_FLAG = 'CLAUDE_NOTIFY_DRY';
const NOTICE_EVENTS = ['Notification', 'Stop', 'SessionEnd', 'UserPromptSubmit'];
const SCRIPT_FILE = /[^\s"'\\/]+\.(?:mjs|cjs|js|ps1|py|sh|cmd|bat)(?=$|["'\s])/i;
const INLINE_NODE = /(^|[\s"'\\/])node(\.exe)?["']?\s+(-e|--eval|-p|--print)\b/i;
const MAX_NAME = 60;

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

function fileCheck(id, root, name, what, exists) {
  const file = path.join(root, name);
  return exists(file) ? result(id, true, `The ${what} ${name} is in the app folder.`) : result(id, false, `The ${what} ${name} is missing from ${root}, so orbs cannot start.`);
}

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

/**
 * Every check, in the order the command line prints them.
 * @param {{root?: string, tools?: object, workdir?: object, exists?: Function, loadPty?: Function, claudeJson?: object}} deps
 * @returns {{id: string, ok: boolean, say: string, required: boolean}[]}
 */
function check(deps = {}) {
  const tools = deps.tools || {};
  const root = deps.root || APP_ROOT;
  const exists = deps.exists || fs.existsSync;
  const results = [
    claudeCheck(tools),
    toolCheck('node', tools.node, 'Node', 'Node was not found on this computer, so the hooks cannot run and orbs cannot start.'),
    toolCheck('powershell', tools.powershell, 'PowerShell', 'PowerShell was not found on this computer, so the guard cannot run and orbs cannot start.'),
    toolCheck('gitbash', tools.gitBash, 'Git Bash', 'Git Bash was not found, so orbs may not run Bash commands until Git for Windows is installed.', false),
    workdirCheck(deps.workdir),
    fileCheck('guard', root, 'guard.ps1', 'guard file', exists),
    fileCheck('hook', root, 'hook.js', 'hook file', exists),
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

function shellName(text) {
  if (INLINE_NODE.test(text)) return 'an inline Node script';
  const script = SCRIPT_FILE.exec(text);
  if (script) return script[0];
  const pathy = text.split(/\s+/).map(t => t.replace(/^["']|["']$/g, '')).find(t => /[\\/]/.test(t));
  if (pathy) return path.basename(pathy.replace(/[\\/]+$/, '')) || 'a command hook';
  return (text.trim().split(/\s+/)[0] || 'a command hook');
}

/** A short name for a hook, for a notice the person reads. */
function hookName(h) {
  const kinds = { http: 'an http hook', prompt: 'a prompt hook', agent: 'an agent hook', mcp_tool: 'an MCP tool hook' };
  if (!h || typeof h !== 'object') return 'a hook';
  if (h.type !== 'command') return kinds[h.type] || 'a hook';
  const args = Array.isArray(h.args) ? h.args.filter(a => typeof a === 'string') : [];
  const fromArgs = args.find(a => SCRIPT_FILE.test(path.basename(a)));
  const name = fromArgs ? path.basename(fromArgs) : args.length ? path.basename(String(h.command)) : shellName(String(h.command || ''));
  return name.slice(0, MAX_NAME);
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
  return {
    root: deps.root || APP_ROOT,
    tools: deps.tools || paths.findTools(),
    workdir: deps.workdir || paths.workdir(savedConfig(), { create: false }),
    exists: deps.exists || fs.existsSync,
    loadPty: deps.loadPty || loadPtyNative,
    claudeJson: 'claudeJson' in deps ? deps.claudeJson : atomic.readJson(path.join(os.homedir(), '.claude.json'), null),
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

module.exports = { check, canStartOrbs, refusal, noticeHooks, hooksNotice, hookName, trusted, compareVersions, cli, MIN_CLAUDE };
