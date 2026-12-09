'use strict';
// Where a shell's output is kept (formats.md "Per-shell files"). The orb's own files: shells/<tool_use_id>.json holds a
// shell's command, description and start, and shells/<id>.out the last 64 KB of a foreground shell's output or error;
// neither ever goes in an event line. A background task's output file is Claude Code's own, found on every supported
// version: newer versions give it in the tool response (backgroundOutputPath); older ones only give the task id, and
// the file is then <CLAUDE_CODE_TMPDIR, TEMP or TMP>/claude/<project key>/<top session>/tasks/<task id>.output. A
// shell started inside a sub-agent writes under the top session too, and the hook input's session_id is always the
// top session's.
const fs = require('fs');
const os = require('os');
const path = require('path');
const atomic = require('./atomic.js');
const words = require('./step-words.js');
const { envGet } = require('./paths.js');

// Task, agent, session and tool call ids name folders and files, so only these characters pass (no dots, so no '..').
const ID = /^[A-Za-z0-9_-]{1,128}$/;
// The project folders under <tmp>/claude looked at, at most, so a crowded temp folder cannot stall a hook.
const MAX_PROJECTS = 500;
const OUTPUT_EXT = '.output';
const CMD_MAX = 256 * 1024;
const DESC_MAX = 1000;
const OUT_MAX_BYTES = 64 * 1024;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objOf = v => (isObj(v) ? v : {});
const idOf = v => (ID.test(str(v)) ? v : '');

/**
 * The temp root Claude Code writes task output under, read from the environment the way Claude Code reads it.
 * @param {object} [env]
 * @returns {string}
 */
function tmpRootOf(env = process.env) {
  const given = str(envGet(env, 'CLAUDE_CODE_TMPDIR')) || str(envGet(env, 'TEMP')) || str(envGet(env, 'TMP'));
  return path.resolve(given || os.tmpdir());
}

function exists(fsLike, file) {
  try {
    return Boolean(fsLike.existsSync(file));
  } catch {
    return false;
  }
}

/**
 * The output file of a background task: the path Claude Code gave when it gave a full one, else the first
 * <tmpRoot>/claude/<project>/<session>/tasks/<taskId>.output that exists, else ''.
 * @param {{tmpRoot?: string, sessionId?: string, taskId?: string, given?: string}} opts
 * @param {{readdirSync: Function, existsSync: Function}} [fsLike]
 * @returns {string}
 */
function find(opts, fsLike = fs) {
  const { tmpRoot, sessionId, taskId, given } = opts && typeof opts === 'object' ? opts : {};
  if (str(given) && path.isAbsolute(given)) return given;
  if (!ID.test(str(taskId)) || !ID.test(str(sessionId)) || !str(tmpRoot) || !path.isAbsolute(tmpRoot)) return '';
  const base = path.join(tmpRoot, 'claude');
  let projects;
  try {
    projects = fsLike.readdirSync(base);
  } catch {
    return '';
  }
  for (const project of projects.slice(0, MAX_PROJECTS)) {
    const file = path.join(base, String(project), sessionId, 'tasks', taskId + OUTPUT_EXT);
    if (exists(fsLike, file)) return file;
  }
  return '';
}

// ---------- the orb's per-shell files ----------
const shellFile = (orbDir, id, ext) => path.join(orbDir, 'shells', id + ext);

function shellRecord(input, now) {
  const toolInput = objOf(input.tool_input);
  const tool = str(input.tool_name);
  const cmd = str(toolInput.command) || str(objOf(toolInput.ws).url);
  return { v: 1, cmd: cmd.slice(0, CMD_MAX), desc: str(toolInput.description).slice(0, DESC_MAX), shell: tool,
    bg: tool === 'Monitor' || toolInput.run_in_background === true, out: '', agent: idOf(input.agent_id), startedAt: now };
}

function mergeShell(before, fresh, output, background) {
  const prev = objOf(before);
  return { ...fresh, bg: fresh.bg || prev.bg === true || background, out: output || str(prev.out),
    startedAt: Number.isFinite(prev.startedAt) ? prev.startedAt : fresh.startedAt };
}

// The last bytes of a text, cut where a character starts.
function tailOf(text, max) {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= max) return text;
  let start = buf.length - max;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start += 1;
  return buf.subarray(start).toString('utf8');
}

function outputText(resp) {
  if (typeof resp === 'string') return resp;
  const r = objOf(resp);
  return [str(r.stdout), str(r.stderr)].filter(Boolean).join('\n');
}

const writeOut = (orbDir, id, text) => atomic.writeTextAtomic(shellFile(orbDir, id, '.out'), tailOf(text, OUT_MAX_BYTES));
const findOutput = (env, input, taskId, given) => find({ tmpRoot: tmpRootOf(env), sessionId: str(input.session_id), taskId: str(taskId), given: str(given) });

/**
 * At PreToolUse: writes a shell's record once. A PostToolUse that came first already wrote the whole record, so it stays.
 * @param {object} input the hook input
 * @param {{orbDir: string, now: number}} c
 * @returns {void}
 */
function startShell(input, c) {
  const id = idOf(input.tool_use_id);
  if (!id || !words.isShell(str(input.tool_name))) return;
  fs.mkdirSync(path.join(c.orbDir, 'shells'), { recursive: true });
  try {
    fs.writeFileSync(shellFile(c.orbDir, id, '.json'), JSON.stringify(shellRecord(input, c.now)) + '\n', { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
}

/**
 * At a shell's PostToolUse: its output goes to its .out file (a background task's stays in Claude Code's file), and
 * its record gains the output path. Gives what the event line needs.
 * @param {object} input the hook input
 * @param {{orbDir: string, now: number, env: object}} c
 * @returns {{output: string, shellOut?: string, startedAt?: number}}
 */
function endShell(input, c) {
  const id = idOf(input.tool_use_id);
  const tool = str(input.tool_name);
  const resp = objOf(input.tool_response);
  const taskId = tool === 'Monitor' ? resp.taskId : resp.backgroundTaskId;
  const background = tool === 'Monitor' || Boolean(idOf(taskId));
  const output = background ? findOutput(c.env, input, taskId, resp.backgroundOutputPath) : '';
  if (!id) return { output };
  const before = atomic.readJson(shellFile(c.orbDir, id, '.json'), null);
  const shellOut = background ? '' : writeOut(c.orbDir, id, outputText(input.tool_response));
  atomic.writeJsonAtomic(shellFile(c.orbDir, id, '.json'), mergeShell(before, shellRecord(input, c.now), output, background));
  return { output, shellOut, startedAt: isObj(before) && Number.isFinite(before.startedAt) ? before.startedAt : undefined };
}

/**
 * At a shell's PostToolUseFailure: its error goes only to its .out file.
 * @param {object} input the hook input
 * @param {{orbDir: string, now: number}} c
 * @returns {{shellOut?: string}}
 */
function failShell(input, c) {
  const id = idOf(input.tool_use_id);
  if (!id || !words.isShell(str(input.tool_name))) return {};
  const shellOut = writeOut(c.orbDir, id, str(input.error));
  const before = atomic.readJson(shellFile(c.orbDir, id, '.json'), null);
  atomic.writeJsonAtomic(shellFile(c.orbDir, id, '.json'), mergeShell(before, shellRecord(input, c.now), '', false));
  return { shellOut };
}

/**
 * The output file of a background agent or a workflow, at its PostToolUse.
 * @param {object} input the hook input
 * @param {{env: object}} c
 * @returns {{output?: string}}
 */
function taskOutput(input, c) {
  const tool = str(input.tool_name);
  const resp = objOf(input.tool_response);
  if (words.isAgent(tool) && (resp.isAsync === true || resp.status === 'async_launched')) return { output: findOutput(c.env, input, resp.agentId, resp.outputFile) };
  return tool === 'Workflow' ? { output: findOutput(c.env, input, resp.taskId, '') } : {};
}

module.exports = { find, tmpRootOf, startShell, endShell, failShell, taskOutput };
