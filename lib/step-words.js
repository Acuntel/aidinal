'use strict';
// A tool call in plain words, from the tool's name and the description the model gave it, never from a command,
// a search pattern or a URL's path. Replaces describe() in server.js. Secret-looking descriptions are dropped
// before they are clipped (lib/redact.js keep), so a step never carries a piece of a key. One exception: a shell
// command that is exactly one call of the main orb's hubctl.js is said by its command word and the orb or model it
// names ("Told Fable 2", "Started Sonnet"), never its message, its path or the description.
const { keep } = require('./redact.js');

const SAY_MAX = 120;
const HELPER_MAX = 60;
const QUERY_MAX = 60;
const HOST_MAX = 60;
const NAME_MAX = 80;
const SHELLS = Object.freeze(['Bash', 'PowerShell', 'Monitor']);
const AGENTS = Object.freeze(['Agent', 'Task']);
const WRITES = Object.freeze(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SHELL_FALLBACK = Object.freeze({ Bash: 'Running a command', PowerShell: 'Running a PowerShell command', Monitor: 'Watching a command' });
const FIXED = Object.freeze({
  Grep: 'Searching the files', Glob: 'Finding files', Workflow: 'Running a workflow', AskUserQuestion: 'Asking you a question',
  TodoWrite: 'Updating the plan', TaskCreate: 'Adding a step to the plan', TaskUpdate: 'Updating a step of the plan',
});
const HOME_PARENT = /^(?:users|home)$/i;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const inputOf = v => (isObj(v) ? v : {});
const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);

// The last two parts of a path, or only the file name when its folder is a home folder (no user name).
function shortFile(p) {
  const parts = str(p).split(/[\\/]+/).filter(Boolean);
  if (!parts.length) return '';
  const nearHome = parts.length >= 3 && HOME_PARENT.test(parts[parts.length - 3]);
  return (parts.length >= 2 && !nearHome ? parts.slice(-2) : parts.slice(-1)).join('/');
}

const pathOf = input => str(input.file_path) || str(input.notebook_path);

function fileSay(verb, input) {
  const file = keep(shortFile(pathOf(input)), SAY_MAX - verb.length - 1);
  return file ? `${verb} ${file}` : `${verb} a file`;
}

function hostOf(url) {
  try {
    return keep(new URL(str(url)).hostname, HOST_MAX);
  } catch {
    return '';
  }
}

function mcpSay(name) {
  const [, server = '', tool = ''] = name.split('__');
  const said = [server, tool.replace(/_/g, ' ')].filter(Boolean).join(': ');
  return keep(said, NAME_MAX) || 'A connector step';
}

// ---------- the main orb's hubctl.js calls ----------
const HUBCTL_RUNNERS = Object.freeze(['Bash', 'PowerShell']);
const HUBCTL_NAME_MAX = 40;
// One call and nothing else: an optional call operator, node (bare, or a quoted full path to it), hubctl.js (bare or
// quoted), the command word, then its words. What follows the command word is read only for its first word.
const HUBCTL_CALL = /^\s*(?:&\s*)?(?:"[^"\r\n]*node(?:\.exe)?"|'[^'\r\n]*node(?:\.exe)?'|[^\s"'&;|]*node(?:\.exe)?)\s+(?:"[^"\r\n]*hubctl\.js"|'[^'\r\n]*hubctl\.js'|[^\s"'&;|]*hubctl\.js)\s+([a-z]+)(?=\s|$)([^]*)$/i;
const FIRST_WORD = /^\s+(?:"((?:[^"\\\r\n]|\\.)*)"|'([^'\r\n]*)'|([^\s"'&;|]+))/;
// Outside quotes, a separator, a pipe, a line break, a substitution, a redirect or a second hubctl.js makes it more
// than one call.
const MORE_THAN_ONE = /[;&|\r\n`$()<>]|hubctl\.js/i;
const HUBCTL_COMMAND_MAX = 64 * 1024;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,39}$/i;
const NOT_IN_NAME = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const AN_ORB = 'an orb';
// Each command: what it says once it ran and when it did not, from the orb's name or the model's.
const HUBCTL_WORDS = Object.freeze({
  list: { arg: 'none', did: () => 'Looked at the orbs', not: () => 'Could not look at the orbs' },
  tell: { arg: 'orb', did: n => `Told ${n}`, not: n => `Could not tell ${n}` },
  open: { arg: 'model', did: n => `Started ${n}`, not: n => `Could not start ${n}` },
  propose: { arg: 'model', did: n => `Proposed ${n}`, not: n => `Could not propose ${n}` },
  need: { arg: 'orb', did: n => `Added ${n} to Needs you`, not: n => `Could not add ${n} to Needs you` },
  note: { arg: 'none', did: () => 'Wrote a note', not: () => 'Could not write a note' },
  stop: { arg: 'orb', did: n => `Stopped ${n}`, not: n => `Could not stop ${n}` },
  close: { arg: 'orb', did: n => `Closed ${n}`, not: n => `Could not close ${n}` },
  mock: { arg: 'orb', did: n => `Opened the mock of ${n}`, not: n => `Could not open the mock of ${n}` },
});

// An orb by its name as plain text on one line, cut short; a model by its id with a capital ("sonnet" is "Sonnet").
const NAMERS = Object.freeze({
  orb: raw => keep(str(raw).replace(NOT_IN_NAME, ' '), HUBCTL_NAME_MAX) || AN_ORB,
  model: raw => (MODEL_ID.test(str(raw)) ? raw.charAt(0).toUpperCase() + raw.slice(1) : AN_ORB),
  none: () => '',
});

// The first word after the command word: double quoted (its backslash escapes undone), single quoted, or bare.
function firstWord(rest) {
  const m = FIRST_WORD.exec(rest);
  if (!m) return '';
  if (m[1] !== undefined) return m[1].replace(/\\(.)/g, '$1');
  return m[2] !== undefined ? m[2] : m[3];
}

// The command's text outside its quotes ("..." with backslash escapes, and '...'), read once from left to right so a
// long command costs no more than its length; null when a quote is never closed.
function outsideQuotes(text) {
  const out = [];
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === '"' && ch === '\\') i += 1;
    else if (quote) quote = ch === quote ? '' : quote;
    else if (ch === '"' || ch === '\'') quote = ch;
    else out.push(ch);
  }
  return quote ? null : out.join('');
}

// The command word and what it names, when the command is exactly one known hubctl.js call; null otherwise.
function hubctlCall(toolName, input) {
  const command = str(input.command);
  if (!HUBCTL_RUNNERS.includes(toolName) || command.length > HUBCTL_COMMAND_MAX) return null;
  const m = HUBCTL_CALL.exec(command);
  const words = m ? own(HUBCTL_WORDS, m[1].toLowerCase()) : undefined;
  const bare = words ? outsideQuotes(m[2]) : null;
  if (bare === null || MORE_THAN_ONE.test(bare)) return null;
  return { words, name: NAMERS[words.arg](firstWord(m[2])) };
}

const SAYERS = {
  Read: input => fileSay('Reading', input),
  WebFetch: input => { const host = hostOf(input.url); return host ? `Reading a page on ${host}` : 'Reading a web page'; },
  WebSearch: input => { const q = keep(input.query, QUERY_MAX); return q ? `Searching the web for ${q}` : 'Searching the web'; },
};
for (const tool of WRITES) SAYERS[tool] = input => fileSay('Writing', input);
for (const tool of AGENTS) SAYERS[tool] = input => { const d = keep(input.description, HELPER_MAX); return d ? `Asking a helper: ${d}` : 'Asking a helper'; };

/**
 * True for the tools that run a command: Bash, PowerShell and Monitor.
 * @param {*} name
 * @returns {boolean}
 */
function isShell(name) {
  return typeof name === 'string' && SHELLS.includes(name);
}

/**
 * True for the tools that start a sub-agent: Agent and its older name Task.
 * @param {*} name
 * @returns {boolean}
 */
function isAgent(name) {
  return typeof name === 'string' && AGENTS.includes(name);
}

/**
 * The step in plain words, at most 120 characters. A shell step is its description, never its command.
 * @param {string} toolName
 * @param {object} toolInput
 * @returns {string}
 */
function say(toolName, toolInput) {
  const name = str(toolName);
  const input = inputOf(toolInput);
  if (!name) return 'A step';
  const call = hubctlCall(name, input);
  if (call) return call.words.did(call.name);
  if (isShell(name)) return keep(input.description, SAY_MAX) || SHELL_FALLBACK[name];
  const sayer = own(SAYERS, name);
  if (sayer) return sayer(input);
  const fixed = own(FIXED, name);
  if (fixed) return fixed;
  if (name.startsWith('mcp__')) return mcpSay(name);
  return keep(name, NAME_MAX) || 'A step';
}

/**
 * The sentence for a step that did not work.
 * @param {string} toolName
 * @param {object} toolInput
 * @returns {string}
 */
function failed(toolName, toolInput) {
  const call = hubctlCall(str(toolName), inputOf(toolInput));
  if (call) return `${call.words.not(call.name)}.`;
  return `${say(toolName, toolInput).replace(/[\s.:;,]+$/, '')} did not work.`;
}

/**
 * The files a step writes, as given (absolute in Claude Code's tool input). Reads, searches and commands touch nothing.
 * @param {string} toolName
 * @param {object} toolInput
 * @returns {string[]}
 */
function filesOf(toolName, toolInput) {
  if (!WRITES.includes(toolName)) return [];
  const file = pathOf(inputOf(toolInput));
  return file ? [file] : [];
}

module.exports = { say, failed, filesOf, isShell, isAgent, SAY_MAX };
