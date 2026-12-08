'use strict';
// Finds a background task's output file on every supported Claude Code version. Newer versions give it in the tool
// response (backgroundOutputPath); older ones only give the task id, and the file is then
// <CLAUDE_CODE_TMPDIR, TEMP or TMP>/claude/<project key>/<top session>/tasks/<task id>.output. A shell started inside a
// sub-agent writes under the top session too, and the hook input's session_id is always the top session's.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { envGet } = require('./paths.js');

// Task, agent and session ids name folders and files, so only these characters pass (no dots, so no '..').
const ID = /^[A-Za-z0-9_-]{1,128}$/;
// The project folders under <tmp>/claude looked at, at most, so a crowded temp folder cannot stall a hook.
const MAX_PROJECTS = 500;
const OUTPUT_EXT = '.output';

const str = v => (typeof v === 'string' ? v : '');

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

module.exports = { find, tmpRootOf };
