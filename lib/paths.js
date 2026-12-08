// Finds the tools and folders Aidinal needs on whatever PC it runs on, in an order that gives today's values first.
// Nothing here assumes a user folder, and nothing reads the processor type to choose a path.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const EXEC_TIMEOUT_MS = 15000;
const PATH_SCRIPT = "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
const VERSION = /(\d+\.\d+\.\d+)/;
const COMPUTER_ID = /^[a-z0-9]{1,40}$/;
const ORB_ID = /^[a-z0-9]{1,40}_[a-z0-9]{1,12}_[a-f0-9]{4,16}$/;
const ID_BYTES = 2;

/** Runs a program and gives its output as text, with no window and a time limit. */
function defaultExec(file, args, opts = {}) {
  return execFileSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: EXEC_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'], ...opts });
}

/** Reads a variable whatever the case of its name, as Windows does. */
function envGet(env, name) {
  if (!env) return undefined;
  if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
  const key = Object.keys(env).find(k => k.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

const systemRoot = env => envGet(env, 'SystemRoot') || envGet(env, 'windir') || path.join('C:', path.sep, 'Windows');
const system32 = (env, ...parts) => path.join(systemRoot(env), 'System32', ...parts);

/**
 * The Path a fresh shell would have (Machine then User), so tools installed after Aidinal started are found.
 * @returns {string|null} null when PowerShell cannot answer
 */
function registryPath(exec = defaultExec, env = process.env) {
  const ps = system32(env, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const out = String(exec(ps, ['-NoProfile', '-NonInteractive', '-Command', PATH_SCRIPT]));
    const seen = new Set();
    const parts = out.trim().split(';').map(s => s.trim()).filter(s => {
      const key = s.toLowerCase();
      if (!s || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return parts.length ? parts.join(';') : null;
  } catch {
    return null;
  }
}

/** A copy of env with exactly one Path, set to pathVar. */
function cleanPathEnv(env, pathVar) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) if (k.toLowerCase() !== 'path') out[k] = v;
  return { ...out, Path: pathVar };
}

/**
 * The first program where.exe finds for name on pathVar. The $PATH: form searches only those folders, never the
 * current folder, so a program left in whatever folder Aidinal starts from is never picked.
 * @returns {string|null}
 */
function which(name, pathVar, exec = defaultExec, env = process.env) {
  if (!/^[\w.-]+$/.test(String(name))) return null;
  try {
    const out = String(exec(system32(env, 'where.exe'), ['$PATH:' + name], { env: cleanPathEnv(env, pathVar) }));
    return out.split(/\r?\n/).map(s => s.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

/**
 * The version a program reports for --version, such as 2.1.339 from '2.1.339 (Claude Code)'.
 * Never through a shell: orbs and the main orb start programs without one, so a .cmd or .bat that only a shell can
 * start gives no version here, and the start gate refuses it.
 * @returns {string} empty when it does not answer
 */
function versionOf(file, preArgs = [], exec = defaultExec) {
  if (!file) return '';
  try {
    const out = String(exec(file, [...preArgs, '--version']));
    const m = VERSION.exec(out.split(/\r?\n/).find(Boolean) || '');
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

const firstThere = (exists, list) => list.find(p => p && exists(p)) || '';

function findNode(env, find, exists) {
  const local = envGet(env, 'LOCALAPPDATA');
  const portable = local ? path.join(local, 'Programs', 'node', 'node.exe') : '';
  if (portable && exists(portable)) return portable;
  const onPath = find('node.exe');
  if (onPath) return onPath;
  const programs = envGet(env, 'ProgramFiles');
  return programs ? firstThere(exists, [path.join(programs, 'nodejs', 'node.exe')]) : '';
}

// Only claude.exe: the npm install's claude.cmd needs a shell, which the main orb and the account probes never use.
function findClaude(env, find, exists) {
  const home = envGet(env, 'USERPROFILE');
  return find('claude.exe') || firstThere(exists, [home && path.join(home, '.local', 'bin', 'claude.exe')]);
}

function findPowershell(env, find, exists) {
  return find('powershell.exe') || firstThere(exists, [system32(env, 'WindowsPowerShell', 'v1.0', 'powershell.exe')]);
}

// Git Bash sits in <Git>/bin beside git.exe's <Git>/cmd or <Git>/mingw64/bin. The bash.exe of WSL is never used.
function findGitBash(env, find, exists) {
  const own = envGet(env, 'CLAUDE_CODE_GIT_BASH_PATH');
  if (own && exists(own)) return own;
  const git = find('git.exe');
  const nearGit = git ? [path.join(path.dirname(git), '..', 'bin', 'bash.exe'), path.join(path.dirname(git), '..', '..', 'bin', 'bash.exe')].map(p => path.normalize(p)) : [];
  const programs = envGet(env, 'ProgramFiles');
  const local = envGet(env, 'LOCALAPPDATA');
  return firstThere(exists, [...nearGit, programs && path.join(programs, 'Git', 'bin', 'bash.exe'), local && path.join(local, 'Programs', 'Git', 'bin', 'bash.exe')]);
}

function findTailscale(env, find, exists) {
  const programs = envGet(env, 'ProgramFiles');
  return find('tailscale.exe') || firstThere(exists, [programs && path.join(programs, 'Tailscale', 'tailscale.exe')]);
}

/**
 * Every tool Aidinal uses, found on this PC.
 * @param {{env?: object, exec?: Function, exists?: Function, pathVar?: string}} deps
 * @returns {{claude: string, claudeVersion: string, node: string, nodeDir: string, powershell: string, gitBash: string, tailscale: string, pathVar: string}}
 */
function findTools(deps = {}) {
  const env = deps.env || process.env;
  const exec = deps.exec || defaultExec;
  const exists = deps.exists || fs.existsSync;
  const pathVar = deps.pathVar || registryPath(exec, env) || envGet(env, 'Path') || '';
  const find = name => which(name, pathVar, exec, env) || '';
  const node = findNode(env, find, exists);
  const claude = findClaude(env, find, exists);
  return {
    claude,
    claudeVersion: versionOf(claude, [], exec),
    node,
    nodeDir: node ? path.dirname(node) : '',
    powershell: findPowershell(env, find, exists),
    gitBash: findGitBash(env, find, exists),
    tailscale: findTailscale(env, find, exists),
    pathVar,
  };
}

function samePath(a, b) {
  const clean = p => path.resolve(p).replace(/[\\/]+$/, '');
  return clean(a).toLowerCase() === clean(b).toLowerCase();
}

function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function chosenFolder(dir, home, isDir) {
  const refuse = problem => ({ dir: '', created: false, problem });
  if (!path.isAbsolute(dir)) return refuse(`The work folder ${dir} is not a full path, so choose a full path in settings.`);
  if (samePath(dir, home)) return refuse('The work folder cannot be your home folder, because Claude Code never saves trust there, so choose another folder in settings.');
  if (!isDir(dir)) return refuse(`The work folder ${dir} does not exist, so make it or choose another folder in settings.`);
  return { dir, created: false, problem: '' };
}

function defaultFolder(dir, isDir, mkdir, create) {
  if (isDir(dir)) return { dir, created: false, problem: '' };
  if (!create) return { dir: '', created: false, problem: `The work folder ${dir} does not exist yet, and Aidinal makes it at its next start.` };
  try {
    mkdir(dir);
  } catch (e) {
    return { dir: '', created: false, problem: `Aidinal could not make the work folder ${dir} (${e.code || e.message}).` };
  }
  if (!isDir(dir)) return { dir: '', created: false, problem: `Aidinal could not make the work folder ${dir}, because something else has that name.` };
  return { dir, created: true, problem: '' };
}

/**
 * The folder orbs work in: the one chosen in the config, else <home>/Claude, made when missing.
 * Never the home folder itself and never a folder that does not exist.
 * @returns {{dir: string, created: boolean, problem: string}}
 */
function workdir(config, deps = {}) {
  const home = deps.home || os.homedir();
  const isDir = deps.isDir || isDirectory;
  const mkdir = deps.mkdir || (p => fs.mkdirSync(p, { recursive: true }));
  const chosen = String((config && config.workdir) || '').trim();
  if (chosen) return chosenFolder(chosen, home, isDir);
  return defaultFolder(path.join(home, 'Claude'), isDir, mkdir, deps.create !== false);
}

const hex = (rand, bytes) => Buffer.from(rand(bytes)).toString('hex').slice(0, bytes * 2);

/** A short id for this computer, such as pc7f3a; the person's id goes in front of it. */
function newComputerId(rand = crypto.randomBytes) {
  return 'pc' + hex(rand, ID_BYTES);
}

/** An orb's id: computer, time and a random part, such as sampc7f3a_mb2k1x9z_4c1a. */
function newOrbId(computer, now = Date.now(), rand = crypto.randomBytes) {
  if (!COMPUTER_ID.test(String(computer))) throw new Error(`The computer id ${computer} is not valid.`);
  return `${computer}_${Math.floor(now).toString(36)}_${hex(rand, ID_BYTES)}`;
}

const isOrbId = id => typeof id === 'string' && ORB_ID.test(id);

/** The folder an orb's files live in: <dataDir>/orbs/<orbId>. */
function orbDir(dataDir, orbId) {
  if (!isOrbId(orbId)) throw new Error('That orb id is not valid, so it has no folder.');
  return path.join(dataDir, 'orbs', orbId);
}

/** Where Aidinal keeps this computer's own files: AIDINAL_USERDATA, else %APPDATA%/aidinal as Electron does. */
function dataDirFor(env = process.env) {
  const own = envGet(env, 'AIDINAL_USERDATA');
  if (own) return own;
  const appData = envGet(env, 'APPDATA') || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'aidinal');
}

module.exports = {
  registryPath, cleanPathEnv, which, versionOf, findTools, workdir, samePath,
  newComputerId, newOrbId, isOrbId, orbDir, dataDirFor, envGet,
};
