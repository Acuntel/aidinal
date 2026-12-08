'use strict';
// A tool call in plain words, from the tool's name and the description the model gave it, never from a command,
// a search pattern or a URL's path. Replaces describe() in server.js. Secret-looking descriptions are dropped
// before they are clipped (lib/redact.js keep), so a step never carries a piece of a key.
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
