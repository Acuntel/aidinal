'use strict';
// Temp git repos for the sync tests (test/git-sync.test.js, test/mailbox-suggest.test.js, test/workspace-notes.test.js
// and test/sync-part.test.js): a bare origin, clones made the way Covort makes them, and git runners that record every
// call. Git reads its settings from an empty temp file only, never this computer's, so no credential helper, editor,
// signing key or hook of the person's is ever used, and every remote is a folder: nothing goes on the network. The
// git the tests run by hand is found by its full path, so a git.exe a test commits into a copy never runs.
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const gitSync = require('../../../lib/git-sync.js');
const mailbox = require('../../../lib/mailbox.js');

const temps = [];
test.after(() => {
  for (const d of temps) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A new empty folder in the temp folder, removed after the tests. */
function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p15-${label}-`));
  temps.push(dir);
  return dir;
}

// git's full path from PATH, found here and not by the code under test.
function gitOnPath() {
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  const key = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH');
  const dirs = String((key && process.env[key]) || '').split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(d => path.isAbsolute(d));
  const found = dirs.map(d => path.join(d, name)).find(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  if (!found) throw new Error('The sync tests need git on PATH.');
  return found;
}
const GIT = gitOnPath();

const CONFIG_HOME = tempDir('gitconfig');
const GLOBAL = path.join(CONFIG_HOME, 'gitconfig');
fs.writeFileSync(GLOBAL, '');
/** The environment every test git runs with: no system settings, and an empty file for the person's own. */
const ENV = Object.freeze({ ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: GLOBAL });
/** An empty folder for git's hooks, as the app gives one, removed after the tests. */
const HOOKS = tempDir('no-hooks');

const spawnGit = (cwd, args) => spawnSync(GIT, args, { cwd, env: gitSync.gitEnv(ENV), encoding: 'utf8', windowsHide: true, timeout: 30000 });

/** Runs git by hand, as a test sets things up, and gives its output. */
function gitRaw(cwd, ...args) {
  const r = spawnGit(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

const SEED = ['-c', 'user.name=Seed', '-c', 'user.email=seed@example.com'];

/** Writes files into a folder: {'rel/path': text, bytes or object}. */
function writeFiles(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 2));
  }
}

// A seed clone of a branch of a bare origin, as a teammate's computer would have it.
function seedClone(originDir, branch) {
  const dir = tempDir('seed');
  gitRaw(dir, 'init', '-q');
  gitRaw(dir, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`);
  const has = gitRaw(dir, 'ls-remote', originDir, `refs/heads/${branch}`);
  if (has) {
    gitRaw(dir, 'fetch', '-q', originDir, `refs/heads/${branch}`);
    gitRaw(dir, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  }
  return dir;
}

/** Commits files on a branch of a bare origin from a seed clone of its own, as a teammate's computer would. */
function seed(originDir, branch, files) {
  const dir = seedClone(originDir, branch);
  writeFiles(dir, files);
  gitRaw(dir, 'add', '--', ...Object.keys(files));
  gitRaw(dir, ...SEED, 'commit', '-q', '-m', 'Seed');
  gitRaw(dir, 'push', '-q', originDir, `HEAD:refs/heads/${branch}`);
}

/** Removes files from a branch of a bare origin in one commit by Seed, as a teammate's computer would. */
function removeFiles(originDir, branch, rels) {
  const dir = seedClone(originDir, branch);
  gitRaw(dir, 'rm', '-q', '--', ...rels);
  gitRaw(dir, ...SEED, 'commit', '-q', '-m', 'Seed removes');
  gitRaw(dir, 'push', '-q', originDir, `HEAD:refs/heads/${branch}`);
}

/**
 * Squashes a branch of a bare origin into one new commit with the same files, as a person cleaning up the mailbox
 * history by hand would. Gives the new head.
 */
function squash(originDir, branch) {
  const head = gitRaw(originDir, ...SEED, 'commit-tree', `refs/heads/${branch}^{tree}`, '-m', 'Squash the mailbox');
  gitRaw(originDir, 'update-ref', `refs/heads/${branch}`, head);
  return head;
}

/** A bare origin in the temp folder (or at dir), with files on main when given. */
function bareOrigin(main = null, dir = path.join(tempDir('origin'), 'origin.git')) {
  gitRaw(os.tmpdir(), 'init', '-q', '--bare', dir);
  gitRaw(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  if (main) seed(dir, 'main', main);
  return dir;
}

/** The head of a branch in a bare origin, or ''. */
const headOf = (dir, branch) => {
  const r = spawnGit(dir, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`]);
  return r.status === 0 ? r.stdout.trim() : '';
};

/** A file on a branch of a bare origin, or null. */
const showFile = (dir, branch, rel) => {
  const r = spawnGit(dir, ['show', `refs/heads/${branch}:${rel}`]);
  return r.status === 0 ? r.stdout : null;
};

/**
 * Covort's git runner with the test environment, recording each call as {file, args, timeout, env}.
 * @param {object[]} calls where the calls go
 * @param {object} [opts] more makeGit options, such as present or env
 */
function recordingGit(calls = [], opts = {}) {
  const run = (file, args, o) => { calls.push({ file, args: [...args], timeout: o.timeout, env: o.env, cwd: o.cwd }); return gitSync.runProcess(file, args, o); };
  return gitSync.makeGit({ env: ENV, hooksDir: HOOKS, run, ...opts });
}

/** A computer's clone and its sync, as Covort makes them: the mailbox branch, or main with area people. */
async function side(originDir, me, { calls = [], branch = 'mailbox', area = 'mailbox', name = 'Restomo', log = () => {}, env = ENV } = {}) {
  const dir = path.join(tempDir(`clone-${me}`), 'repo');
  const git = recordingGit(calls, { env });
  const made = await gitSync.clone({ remote: originDir, dir, git, branch, me, area });
  if (!made.ok) throw new Error(made.why);
  const told = [];
  const sync = gitSync.createSync({ repoDir: dir, me, author: me === 'sam' ? 'Sam' : 'Brady', branch, area, name, git, log: line => { told.push(line); log(line); } });
  return { dir, me, git, calls, sync, told };
}

const ORB = { sam: 'sampc0a1b_mb2k1x9z_4c1a', brady: 'bradypc9f2e_mb2k1y0a_7d3e' };

/** A made-up public orb, as lib/status.js publicView gives it. */
function publicOrb(over = {}) {
  return {
    v: 2, id: ORB.brady, name: 'Romo: owner report', owner: 'brady', computer: 'bradypc9f2e', model: { id: 'opus', name: 'Opus' }, workspace: 'restomo',
    state: 'working', waiting: null, mainFailed: '', step: { n: 3, of: 5 }, doing: 'Writing the Monday summary', done: ['Pulled last week\'s jobs and payments.'],
    question: '', options: [], failed: '', touching: { project: 'restomo', areas: ['apps/web'], files: ['apps/web/report.ts'] }, tokens: 1200, minutes: 14,
    driving: false, sats: { agents: { running: 1, done: 0 }, shells: { running: 0, done: 2 } }, at: 1000, satellites: [], more: { agents: 0, shells: 0 }, ...over,
  };
}

/** Writes a status for me in a clone, as the part does. */
const status = (s, now, over = {}) => mailbox.writeStatus(s.dir, s.me, { computer: `${s.me}pc0a1b`, main: { doing: '' }, orbs: [publicOrb({ owner: s.me, ...over })] }, now);

module.exports = { tempDir, ENV, HOOKS, GIT, gitRaw, writeFiles, seed, removeFiles, squash, bareOrigin, headOf, showFile, recordingGit, side, publicOrb, status, ORB };
