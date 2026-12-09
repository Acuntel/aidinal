'use strict';
// A listed check's record (formats.md "Session and checks files"). A check is a Bash or PowerShell command that matches
// AIDINAL_CHECKS exactly (spaces and letter case aside). Its head and tree are taken BEFORE it runs, by the synchronous
// PreToolUse precheck, into <orb>/check-starts/<tool_use_id>.json, so nothing done during or after the check (a shell
// edit, a sub-agent's edit, another orb's edit) can enter its pass: the guard compares the recorded tree with the one
// it finds. The check's PostToolUse reads and deletes that file and writes checks.json from it with ok true; its
// PostToolUseFailure writes ok false. No start file, an unreadable one, or a background run never gives a pass. Post
// hooks run async, so a pass never replaces a record with a later at, while a failure, or a later write in the repo,
// always lands, dated no earlier than the record it replaces. Start files older than 24 h go at SessionStart.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const atomic = require('./atomic.js');
const { envGet } = require('./paths.js');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const SHA = /^[0-9a-f]{40,64}$/i;
const CMD = /^sha256:[0-9a-f]{12}$/;
const CHECK_SHELLS = Object.freeze(['Bash', 'PowerShell']);
const CHECK_HASH_CHARS = 12;
const GIT_TIMEOUT_MS = 10 * 1000;
const TREE_TIMEOUT_MS = 10 * 1000;
const START_MAX_AGE_MS = 24 * 3600 * 1000;
const STARTS_DIR = 'check-starts';
// Every part is computed by git itself, so guard.ps1 gets the same text (formats.md, checks.json tree).
const TREE_PARTS = Object.freeze([
  'git diff HEAD --binary | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin-paths | git hash-object --stdin',
]);

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objOf = v => (isObj(v) ? v : {});
const idOf = v => (ID.test(str(v)) ? v : '');
const normCommand = s => str(s).replace(/\s+/g, ' ').trim();
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

function checkEntries(env) {
  const raw = str(envGet(env, 'AIDINAL_CHECKS')).trim();
  if (!raw) return [];
  if (!raw.startsWith('[')) return raw.split(/\r?\n/).map(normCommand).filter(Boolean);
  try {
    const parsed = JSON.parse(raw);
    return (Array.isArray(parsed) ? parsed : []).filter(x => typeof x === 'string').map(normCommand).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The listed check a shell call runs, exactly as listed (spaces and letter case aside), or ''.
 * @param {object} input the hook input
 * @param {object} env
 * @returns {string}
 */
function checkFor(input, env) {
  if (!CHECK_SHELLS.includes(str(objOf(input).tool_name))) return '';
  const command = normCommand(objOf(input.tool_input).command).toLowerCase();
  return command ? checkEntries(env).find(e => e.toLowerCase() === command) || '' : '';
}

const gitEnv = env => ({ ...env, GIT_OPTIONAL_LOCKS: '0' });

function gitInfo(cwd, env) {
  if (!cwd || !path.isAbsolute(cwd)) return null;
  const r = childProcess.spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel', 'HEAD'], { env: gitEnv(env), encoding: 'utf8', windowsHide: true, timeout: GIT_TIMEOUT_MS });
  if (r.error || r.status !== 0) return null;
  const [top, head] = String(r.stdout).split(/\r?\n/).map(s => s.trim());
  return top && SHA.test(head || '') ? { top: path.resolve(top), head } : null;
}

function shellOf(env) {
  if (process.platform !== 'win32') return ['/bin/sh', ['-c']];
  const comspec = str(envGet(env, 'ComSpec')) || path.join(str(envGet(env, 'SystemRoot')) || path.join('C:', path.sep, 'Windows'), 'System32', 'cmd.exe');
  return [comspec, ['/d', '/c']];
}

/**
 * The working folder's fingerprint "<A>:<B>:<C>", or '' when any part fails or runs past its limit.
 * @param {string} repo the repo's root
 * @param {object} env
 * @returns {string}
 */
function treeOf(repo, env) {
  const [shell, pre] = shellOf(env);
  const parts = [];
  for (const command of TREE_PARTS) {
    const r = childProcess.spawnSync(shell, [...pre, command], { cwd: repo, env: gitEnv(env), encoding: 'utf8', windowsHide: true, timeout: TREE_TIMEOUT_MS });
    const out = !r.error && r.status === 0 ? String(r.stdout).trim() : '';
    if (!SHA.test(out)) return '';
    parts.push(out);
  }
  return parts.join(':');
}

const checksFile = orbDir => path.join(orbDir, 'checks.json');
const startFile = (orbDir, id) => path.join(orbDir, STARTS_DIR, `${id}.json`);
const checkHash = entry => 'sha256:' + sha256(entry).slice(0, CHECK_HASH_CHARS);
const atOf = checks => Number(objOf(checks).at) || 0;

/**
 * The synchronous PreToolUse step: for a listed check (not a background run) in a git repo, head and tree now, before
 * it runs. Writes nothing for any other call or a tool_use_id that is not an id.
 * @param {object} input the hook input
 * @param {{orbDir: string, env: object, now: number}} c
 * @returns {boolean} whether a start file was written
 */
function precheck(input, c) {
  const entry = checkFor(input, c.env);
  const id = entry ? idOf(objOf(input).tool_use_id) : '';
  if (!id || objOf(input.tool_input).run_in_background === true) return false;
  const git = gitInfo(str(input.cwd), c.env);
  if (!git) return false;
  atomic.writeJsonAtomic(startFile(c.orbDir, id), { v: 1, id, repo: git.top, head: git.head, tree: treeOf(git.top, c.env), cmd: checkHash(entry), at: c.now });
  return true;
}

// The check's start file, read and then deleted; null when it is missing or not one this hook wrote.
function takeStart(orbDir, id) {
  const file = startFile(orbDir, id);
  const s = atomic.readJson(file, null);
  fs.rmSync(file, { force: true });
  const ok = isObj(s) && s.v === 1 && s.id === id && path.isAbsolute(str(s.repo)) && SHA.test(str(s.head)) && typeof s.tree === 'string' && Number.isFinite(s.at);
  return ok ? s : null;
}

// A pass is written from the check's start and dated by it, unless a later record is there.
function recordPass(orbDir, start, entry) {
  const file = checksFile(orbDir);
  if (atOf(atomic.readJson(file, null)) > start.at) return;
  const cmd = CMD.test(str(start.cmd)) ? start.cmd : checkHash(entry);
  atomic.writeJsonAtomic(file, { v: 1, repo: start.repo, head: start.head, tree: start.tree, cmd, ok: true, at: start.at });
}

// A failure is written even with no record before it, so a slower pass from an earlier step cannot land over it.
function recordFailure(orbDir, entry, now) {
  const before = objOf(atomic.readJson(checksFile(orbDir), null));
  const kept = { v: 1, repo: str(before.repo), head: str(before.head), tree: str(before.tree) };
  atomic.writeJsonAtomic(checksFile(orbDir), { ...kept, cmd: checkHash(entry), ok: false, at: Math.max(now, atOf(before)) });
}

/**
 * The PostToolUse (passed) or PostToolUseFailure step of a listed check. A pass needs this call's start file and a
 * command that finished here: not one that went to the background or was interrupted.
 * @param {object} input the hook input
 * @param {{orbDir: string, env: object, now: number}} c
 * @param {boolean} passed
 * @returns {void}
 */
function afterCheck(input, c, passed) {
  const entry = checkFor(input, c.env);
  if (!entry) return;
  const id = idOf(input.tool_use_id);
  const start = id ? takeStart(c.orbDir, id) : null;
  if (!passed) { recordFailure(c.orbDir, entry, c.now); return; }
  const resp = objOf(input.tool_response);
  const finished = !idOf(resp.backgroundTaskId) && objOf(input.tool_input).run_in_background !== true && resp.interrupted !== true;
  if (finished && start) recordPass(c.orbDir, start, entry);
}

const inside = (file, dir) => Boolean(dir) && (file.toLowerCase() === dir.toLowerCase() || file.toLowerCase().startsWith(dir.toLowerCase() + path.sep));

/**
 * A write in the checked repo makes its check stale, whatever the record said, dated no earlier than the record, so a
 * pass from before the write cannot land over it.
 * @param {string} orbDir
 * @param {string[]} paths the written file's spellings
 * @param {number} now
 * @param {(p: string) => string} [resolve] the repo's real path (links followed)
 * @returns {void}
 */
function staleCheck(orbDir, paths, now, resolve = () => '') {
  const checks = atomic.readJson(checksFile(orbDir), null);
  const repo = isObj(checks) && str(checks.repo) ? path.resolve(str(checks.repo)) : '';
  if (!repo || !paths.length) return;
  const repos = [repo, resolve(repo)].filter(Boolean);
  if (paths.some(p => repos.some(r => inside(p, r)))) atomic.writeJsonAtomic(checksFile(orbDir), { ...checks, ok: false, at: Math.max(now, atOf(checks)) });
}

/**
 * Deletes start files older than 24 h: a check whose post hook never came.
 * @param {string} orbDir
 * @param {number} now
 * @returns {number} how many went
 */
function clearOldStarts(orbDir, now) {
  const dir = path.join(orbDir, STARTS_DIR);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  return names.filter(n => /\.json$/i.test(n)).filter(n => {
    try {
      const file = path.join(dir, n);
      if (now - fs.statSync(file).mtimeMs <= START_MAX_AGE_MS) return false;
      fs.rmSync(file, { force: true });
      return true;
    } catch {
      return false;
    }
  }).length;
}

module.exports = { checkFor, precheck, afterCheck, staleCheck, clearOldStarts, treeOf, gitInfo, checkHash, checksFile, startFile, TREE_PARTS, START_MAX_AGE_MS };
