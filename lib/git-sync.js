'use strict';
// The app's own copy of a workspace's private repo, kept in step with git (formats.md "Mailbox"). Each cycle asks the
// remote for its head with ls-remote, fetches only when it moved, commits this person's own folder, puts that on top of
// what came in and pushes. Nothing is ever forced and nothing asks for a password: every call has
// credential.interactive=false, no askpass, no terminal prompt, ssh in batch mode and a time limit, and a missing
// sign-in stops the sync with one sentence until the person connects again. Only the Connect button in Settings,
// pressed with the person there, may let the Credential Manager ask. Git is started by its full path, never by a bare
// name Windows would first look for in the copy, where anyone who can push could have committed one; and the person's
// own git settings never sign a commit or run a hook in a copy. A history rewritten on the remote (a squash) is told
// apart by ancestry and stops the sync; Connect again then makes a fresh copy that keeps this computer's own folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const mailbox = require('./mailbox');

const LOCAL_MS = 20 * 1000;
const NETWORK_MS = 45 * 1000;
const PRESENT_MS = 3 * 60 * 1000;
const STALE_LOCK_MS = 60 * 1000;                          // a lock this old is left by a git that was stopped
const OUTPUT_MAX = 512 * 1024;
const EVERY_MS = 5000;
const BACKOFF_MS = Object.freeze([10000, 20000, 40000, 60000]);
const TELL_AFTER = 5;                                     // failures in a row before one sentence says so
const CARRY_MAX = 2000;                                   // files of the own folder carried into a fresh copy
const AUTHOR_EMAIL = 'aidinal@example.com';
const ASIDE = '.old';                                     // a replaced copy is kept beside the new one under this name
const DETACHED = '(detached)';
const GIT_FILE = process.platform === 'win32' ? 'git.exe' : 'git';
// A folder of PATH named with its drive or share (from the root elsewhere), never one that depends on the current folder.
const FULL_DIR = process.platform === 'win32' ? /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/ : /^\//;
const BRANCH = /^(?!.*\.\.)(?!.*\/\/)(?!.*\.lock$)(?!.*\/$)[A-Za-z0-9][\w./-]{0,99}$/;
const QUIET = Object.freeze(['-c', 'credential.interactive=false', '-c', 'core.askPass=']);
// Settings a parent process may leave that would point git elsewhere, prompt, or open an editor.
const DROP_ENV = /^(?:GIT_ASKPASS|SSH_ASKPASS|SSH_ASKPASS_REQUIRE|GIT_TERMINAL_PROMPT|GCM_INTERACTIVE|GIT_SSH_COMMAND|GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_COMMON_DIR|GIT_NAMESPACE|GIT_CEILING_DIRECTORIES|GIT_EDITOR|GIT_SEQUENCE_EDITOR|GIT_PAGER|GIT_EXTERNAL_DIFF|GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+)$/i;
// What git says when it has no sign-in it may use.
const SIGNED_OUT = [/terminal prompts disabled/i, /could not read (?:username|password)/i, /authentication failed/i, /permission denied \(publickey/i,
  /host key verification failed/i, /invalid username or password/i, /HTTP Basic: Access denied/i, /returned error: 40[13]\b/i, /repository not found/i, /bad credentials/i];
// A push behind the remote: not a failure, the next cycle brings the new head in first. "[remote rejected]" is refused.
const BEHIND = /(?<!remote )\[rejected\][^\n]*\((?:fetch first|non-fast-forward)\)/;

const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const firstLine = text => (str(text).split(/\r?\n/).map(l => l.replace(/^(?:fatal|error):\s*/i, '').trim()).find(Boolean) || '').replace(/[.\s]+$/, '');
const clipped = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
const isFile = file => {
  try { return fs.statSync(file).isFile(); } catch { return false; }
};

class SyncError extends Error {
  constructor(kind, message, where = 'local', said = '') {
    super(message);
    this.kind = kind;
    this.where = where;
    this.said = said;
  }
}

const sentences = Object.freeze({
  signedOut: name => `Aidinal could not sign in to the private repo for ${name}, so syncing stopped. Press Connect in Settings.`,
  outside: name => `Syncing ${name} stopped because files outside your own folder were staged in its copy.`,
  clash: name => `Syncing ${name} stopped because another computer wrote the same files as you.`,
  rewritten: name => `Syncing ${name} stopped because the history of the private repo was rewritten.`,
  offBranch: (name, branch) => `Syncing ${name} stopped because its copy is not on the ${branch} branch.`,
  unreachable: name => `Aidinal cannot reach the private repo for ${name} right now, and keeps trying every minute.`,
  local: (name, said) => `Git on this computer could not finish for ${name}${said ? ` (${clipped(said, 160)})` : ''}, and Aidinal keeps trying every minute.`,
  noGit: name => `Aidinal could not find Git on this computer, so syncing ${name} stopped. Install Git for Windows, then press Connect in Settings.`,
  slow: name => `The private repo for ${name} took too long to answer.`,
  failed: (name, said) => `Git could not finish for ${name}${said ? ` (${clipped(said, 160)})` : ''}.`,
});

/**
 * The environment every git call runs with: no terminal prompt, no askpass, ssh in batch mode, no editor, and none of
 * the settings a parent process may leave that point git at another repo. With present, the Credential Manager may
 * ask, since the person pressed Connect and is there.
 * @param {object} [base] the environment to start from
 * @param {{present?: boolean}} [opts]
 * @returns {object}
 */
function gitEnv(base = process.env, { present = false } = {}) {
  const from = base && typeof base === 'object' ? base : {};
  const kept = Object.fromEntries(Object.entries(from).filter(([k, v]) => typeof v === 'string' && !DROP_ENV.test(k)));
  const sshKey = Object.keys(from).find(k => k.toUpperCase() === 'GIT_SSH_COMMAND');
  const ssh = str(sshKey ? from[sshKey] : '').trim() || 'ssh';
  const batch = /BatchMode\s*=?\s*yes/i.test(ssh) ? ssh : `${ssh} -o BatchMode=yes`;
  return {
    ...kept, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: batch, GIT_EDITOR: ':', GIT_SEQUENCE_EDITOR: ':', GIT_MERGE_AUTOEDIT: 'no',
    ...(present ? {} : { GCM_INTERACTIVE: 'never' }),
  };
}

let foundGit = { from: null, file: '' };

/**
 * The full path of git: the first git.exe (git on other systems) in a folder of PATH named with its drive or share.
 * Never a bare name, so Windows never looks for git in the folder it starts in first, and never a relative folder.
 * @param {object} [env] where PATH is read from
 * @param {{exists?: (file: string) => boolean}} [opts]
 * @returns {string} '' when there is none
 */
function findGit(env = process.env, { exists = isFile } = {}) {
  const from = env && typeof env === 'object' ? env : {};
  const key = Object.keys(from).find(k => k.toUpperCase() === 'PATH');
  const value = str(key ? from[key] : '');
  const own = exists === isFile;
  if (own && foundGit.from === value && foundGit.file && isFile(foundGit.file)) return foundGit.file;
  const file = value.split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(d => FULL_DIR.test(d))
    .map(d => path.join(d, GIT_FILE)).find(f => exists(f)) || '';
  if (own && file) foundGit = { from: value, file };
  return file;
}

let ownHooks = '';
// An empty folder this run made for git's hooks, when the caller names none; nothing is ever put in it.
function emptyHooks() {
  if (!ownHooks || !fs.existsSync(ownHooks)) ownHooks = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-no-hooks-'));
  return ownHooks;
}

// Stops a git that ran out of time and everything it started (a credential helper, a remote helper). Only our own.
function killTree(child) {
  const plain = () => { try { child.kill(); } catch { /* it is gone */ } };
  if (process.platform !== 'win32' || !child.pid) { plain(); return; }
  const root = process.env.SystemRoot || process.env.SYSTEMROOT || '';
  const taskkill = root ? path.join(root, 'System32', 'taskkill.exe') : 'taskkill';
  try { spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', plain); } catch { plain(); }
}

/**
 * Runs a program with no window and a time limit, and gives what it said.
 * @param {string} file
 * @param {string[]} args
 * @param {{cwd: string, env: object, timeout: number}} opts
 * @returns {Promise<{code: number, stdout: string, stderr: string, timedOut: boolean}>}
 */
function runProcess(file, args, { cwd, env, timeout }) {
  return new Promise(resolve => {
    let out = '';
    let err = '';
    let timer = null;
    let done = false;
    const finish = r => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ stdout: out, stderr: err, timedOut: false, ...r });
    };
    let child;
    try {
      child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      finish({ code: -1, stderr: why(e) });
      return;
    }
    timer = setTimeout(() => { killTree(child); finish({ code: -1, timedOut: true }); }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { if (out.length < OUTPUT_MAX) out += d; });
    child.stderr.on('data', d => { if (err.length < OUTPUT_MAX) err += d; });
    child.on('error', e => finish({ code: -1, stderr: `${err}${why(e)}` }));
    child.on('close', code => finish({ code: Number.isInteger(code) ? code : -1 }));
  });
}

/**
 * A git runner: git(args, {cwd, network}) with the quiet settings first, the environment from gitEnv and a time limit,
 * longer for the network. Every call, the one made with the person present too, has commit.gpgsign=false and
 * core.hooksPath set to an empty folder, so no signer window opens and no hook of the person's runs. With no git on
 * PATH it starts nothing and answers {noGit: true}.
 * @param {{run?: Function, env?: object, present?: boolean, file?: string, hooksDir?: string}} [opts] file: git's full
 *   path (found on PATH when not given); hooksDir: an empty folder the app owns, given as a full path
 * @returns {(args: string[], o: {cwd: string, network?: boolean}) => Promise<object>}
 */
function makeGit({ run = runProcess, env = process.env, present = false, file = '', hooksDir = '' } = {}) {
  const exe = path.isAbsolute(str(file)) ? file : findGit(env);
  const hooks = path.isAbsolute(str(hooksDir)) ? hooksDir : emptyHooks();
  const fullEnv = gitEnv(env, { present });
  const flags = [...(present ? [] : QUIET), '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${hooks}`];
  return (args, { cwd, network = false } = {}) => {
    if (!exe) return Promise.resolve({ code: -1, stdout: '', stderr: '', timedOut: false, noGit: true });
    return run(exe, [...flags, ...args], { cwd, env: fullEnv, timeout: present ? PRESENT_MS : network ? NETWORK_MS : LOCAL_MS });
  };
}

/**
 * The address git is given for a remote, or '' when it is not one Aidinal uses: https or ssh to a repo, the short
 * host/owner/repo form, or a full path to a folder on this computer. Never an option, a transport helper, a network
 * share or a password in the address.
 * @param {string} raw
 * @returns {string}
 */
function remoteUrl(raw) {
  const s = str(raw).trim();
  if (!s || s.length > 500 || /[\u0000-\u001f\u007f]/.test(s) || s.startsWith('-') || s.includes('::')) return '';
  if (path.isAbsolute(s)) return /^[\\/]{2}/.test(s) ? '' : s;
  if (/\s/.test(s)) return '';
  if (/^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/[\w.-]+(?:\/[\w.-]+)*$/.test(s)) return s;
  if (/^ssh:\/\/[\w.-]+@[A-Za-z0-9.-]+(?::\d{1,5})?\/[\w.-]+(?:\/[\w.-]+)*$/.test(s)) return s;
  if (/^[\w.-]+@[A-Za-z0-9.-]+:[\w.-]+(?:\/[\w.-]+)*$/.test(s)) return s;
  if (/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\/[\w.-]+\/[\w.-]+$/.test(s)) return `https://${s.replace(/\.git$/i, '')}.git`;
  return '';
}

/**
 * The staged paths outside mailbox/<me>/ and people/<me>/ (or only the areas given).
 * @param {string[]} names repo paths, as git gives them
 * @param {string} me
 * @param {string[]} [areas]
 * @returns {string[]}
 */
function stagedOutside(names, me, areas) {
  return (Array.isArray(names) ? names : []).filter(n => !mailbox.isOwn(n, me, areas));
}

/**
 * How long until the next cycle: 5 s, then 10, 20, 40 and 60 s after failures in a row; null once stuck.
 * @param {{failures?: number, stuck?: string}} state
 * @returns {number|null}
 */
function nextDelay(state) {
  const s = state && typeof state === 'object' ? state : {};
  if (s.stuck) return null;
  const failures = Number.isInteger(s.failures) && s.failures > 0 ? s.failures : 0;
  return failures ? BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] : EVERY_MS;
}

// What a failed call stands for. A network call that failed is the repo out of reach; any other is this computer's
// own git (a held lock, a full disk), which gets its own sentence.
function failure(r, name, network = false) {
  const where = network ? 'network' : 'local';
  if (r.noGit) return new SyncError('stuck', sentences.noGit(name));
  if (r.timedOut) return new SyncError('fail', sentences.slow(name), where);
  if (SIGNED_OUT.some(re => re.test(str(r.stderr)))) return new SyncError('auth', sentences.signedOut(name));
  const said = firstLine(r.stderr);
  return new SyncError('fail', sentences.failed(name, said), where, said);
}

/**
 * The sentence for a git call that did not finish: no git, no sign-in, too slow, or the first thing git said.
 * @param {{code: number, stderr?: string, timedOut?: boolean, noGit?: boolean}} r
 * @param {string} name the workspace's name
 * @returns {string}
 */
function explain(r, name) {
  return failure(r && typeof r === 'object' ? r : {}, str(name) || 'the workspace').message;
}

/**
 * True when git said a push was turned down because the remote has commits this copy does not have yet.
 * @param {string} stderr
 * @returns {boolean}
 */
const isBehind = stderr => BEHIND.test(str(stderr));

// One "# branch" header or change line of `git status --porcelain=v2 -z`.
function readStatusLine(fields, i, out) {
  const f = fields[i];
  if (f.startsWith('# branch.oid ')) return { ...out, oid: f.slice(13) };
  if (f.startsWith('# branch.head ')) return { ...out, head: f.slice(14) };
  const ab = /^# branch\.ab \+(\d+) -(\d+)$/.exec(f);
  if (ab) return { ...out, ab: { ahead: Number(ab[1]), behind: Number(ab[2]) } };
  const parts = f.split(' ');
  const change = (staged, ...paths) => ({ ...out, changes: [...out.changes, ...paths.map(p => ({ path: p, staged }))] });
  if (parts[0] === '1') return change(parts[1][0] !== '.', parts.slice(8).join(' '));
  if (parts[0] === '2') return { ...change(parts[1][0] !== '.', parts.slice(9).join(' '), str(fields[i + 1])), skip: 1 };
  if (parts[0] === 'u') return { ...change(true, parts.slice(10).join(' ')), unmerged: true };
  if (parts[0] === '?') return change(false, f.slice(2));
  return out;
}

/**
 * The state of a copy from `git status --porcelain=v2 --branch -z`: its head, how far ahead and behind, and its changes.
 * @param {string} text the output
 * @param {string} me
 * @param {string} area 'mailbox' or 'people'
 * @returns {{oid: string, head: string, unborn: boolean, ahead: number, behind: number, hasUpstream: boolean, own: string[], stagedOutside: string[], unmerged: boolean}}
 */
function parseStatus(text, me, area) {
  const fields = str(text).split('\0').filter(Boolean);
  let out = { oid: '', head: '', ab: null, changes: [], unmerged: false };
  for (let i = 0; i < fields.length; i++) {
    out = readStatusLine(fields, i, out);
    if (out.skip) { i += out.skip; out = { ...out, skip: 0 }; }
  }
  const unborn = out.oid === '(initial)';
  return {
    oid: unborn ? '' : out.oid, head: out.head, unborn, ahead: out.ab ? out.ab.ahead : 0, behind: out.ab ? out.ab.behind : 0, hasUpstream: Boolean(out.ab),
    unmerged: out.unmerged,
    own: out.changes.filter(c => mailbox.isOwn(c.path, me, [area])).map(c => c.path),
    stagedOutside: out.changes.filter(c => c.staged && !mailbox.isOwn(c.path, me, [area])).map(c => c.path),
  };
}

function checkSyncOptions(o) {
  if (!o || typeof o !== 'object') throw new Error('createSync needs its options.');
  if (!path.isAbsolute(str(o.repoDir))) throw new Error('createSync needs the full folder of the copy.');
  if (!mailbox.PERSON.test(str(o.me))) throw new Error('createSync needs the person id of lowercase letters, digits and dashes.');
  if (!BRANCH.test(str(o.branch))) throw new Error('createSync needs a branch name such as mailbox.');
  if (typeof o.git !== 'function') throw new Error('createSync needs a git runner.');
  const area = o.area === 'people' ? 'people' : 'mailbox';
  const author = str(o.author).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || o.me;
  return { ...o, area, author, name: str(o.name).trim() || 'the workspace', message: str(o.message).trim() || `${author}'s ${area === 'people' ? 'notes' : 'mailbox'}` };
}

// What a git stopped half way leaves in the copy: a stale index lock, a rebase or a merge. Only the app uses this copy.
function leftovers(repoDir, nowMs) {
  const gitDir = path.join(repoDir, '.git');
  const lock = path.join(gitDir, 'index.lock');
  try {
    if (nowMs - fs.statSync(lock).mtimeMs > STALE_LOCK_MS) fs.unlinkSync(lock);
  } catch { /* no lock, or one in use */ }
  if (fs.existsSync(path.join(gitDir, 'rebase-merge')) || fs.existsSync(path.join(gitDir, 'rebase-apply'))) return ['rebase', '--abort'];
  return fs.existsSync(path.join(gitDir, 'MERGE_HEAD')) ? ['merge', '--abort'] : null;
}

// The git commands of one copy: `git` gives the result, `must` throws the sentence a failed one stands for.
function gitIo(o) {
  const git = (args, network = false) => o.git(args, { cwd: o.repoDir, network });
  const must = async (args, network = false) => {
    const r = await git(args, network);
    if (r.code !== 0) throw failure(r, o.name, network);
    return r;
  };
  return { o, git, must, upstream: `refs/remotes/origin/${o.branch}`, who: ['-c', `user.name=${o.author}`, '-c', `user.email=${AUTHOR_EMAIL}`] };
}

async function trackingHead(io) {
  const r = await io.git(['rev-parse', '-q', '--verify', io.upstream]);
  return r.code === 0 ? str(r.stdout).trim() : '';
}

async function remoteHead(io) {
  const r = await io.must(['ls-remote', 'origin', `refs/heads/${io.o.branch}`], true);
  const m = /^([0-9a-f]{40,64})\s+refs\/heads\//m.exec(str(r.stdout));
  return m ? m[1] : '';
}

// Brings the branch in as FETCH_HEAD only, never through the refspec, and moves the tracking ref to it as a
// fast-forward of what it is now (read again here, as a settings change may have fetched since the last cycle). A
// history rewritten on the remote is told apart by ancestry, not by what git printed, and then nothing moves. Gives
// the fetched commit and whether the history was rewritten.
async function fetchBranch(io) {
  await io.must(['fetch', '-q', '--no-tags', '--refmap=', 'origin', `refs/heads/${io.o.branch}`], true);
  const head = str((await io.must(['rev-parse', '-q', '--verify', 'FETCH_HEAD^{commit}'])).stdout).trim();
  const tracking = await trackingHead(io);
  if (tracking && tracking !== head) {
    const r = await io.git(['merge-base', '--is-ancestor', tracking, head]);
    if (r.code === 1) return { head, rewritten: true };
    if (r.code !== 0) throw failure(r, io.o.name);
  }
  if (tracking !== head) await io.must(['update-ref', io.upstream, head, tracking]);
  return { head, rewritten: false };
}

// The copy's state. A copy left on a commit of its own (a settings change stopped before its push came back) goes
// back to its branch first; the next fetch brings in what that push may have landed.
async function readState(io, again = true) {
  const { o } = io;
  const r = await io.must(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  const s = parseStatus(r.stdout, o.me, o.area);
  if (s.stagedOutside.length || s.unmerged) throw new SyncError('stuck', sentences.outside(o.name));
  if (s.head === DETACHED && again && (await io.git(['checkout', '-q', o.branch])).code === 0) return readState(io, false);
  if (s.head && s.head !== o.branch) throw new SyncError('stuck', sentences.offBranch(o.name, o.branch));
  return s;
}

async function commitOwn(io) {
  const { o } = io;
  await io.must(['add', '-A', '--', `${o.area}/${o.me}`]);
  const names = str((await io.must(['diff', '--cached', '--name-only', '-z'])).stdout).split('\0').filter(Boolean);
  if (stagedOutside(names, o.me, [o.area]).length) throw new SyncError('stuck', sentences.outside(o.name));
  if (!names.length) return false;
  await io.must([...io.who, 'commit', '-q', '--no-edit', '-m', o.message]);
  return true;
}

// Brings in what the remote has: a fast-forward, or this computer's commits put on top of it.
async function integrate(io, s) {
  if (s.unborn || s.ahead === 0) { await io.must(['merge', '-q', '--ff-only', io.upstream]); return; }
  const r = await io.git([...io.who, 'rebase', '-q', '--autostash', io.upstream]);
  if (r.code === 0) return;
  await io.git(['rebase', '--abort']);
  throw new SyncError('stuck', sentences.clash(io.o.name));
}

async function pushNow(io) {
  const r = await io.git(['push', '-q', 'origin', `HEAD:refs/heads/${io.o.branch}`], true);
  if (r.code === 0) return 'pushed';
  if (isBehind(r.stderr)) return 'rejected';
  throw failure(r, io.o.name, true);
}

// One round: undo what a stopped git left, fetch only when the remote moved, commit this computer's own folder, put it
// on top of what the remote has and push. Gives what happened and the remote branch's commit as last seen.
async function steps(io, known, nowMs) {
  const undo = leftovers(io.o.repoDir, nowMs);
  if (undo) await io.git(undo);
  let tracking = known === undefined ? await trackingHead(io) : known;
  const remote = await remoteHead(io);
  const fetched = Boolean(remote) && remote !== tracking;
  if (fetched) {
    const got = await fetchBranch(io);
    if (got.rewritten) throw new SyncError('stuck', sentences.rewritten(io.o.name));
    tracking = got.head;
  }
  let s = await readState(io);
  // A copy with no commit yet takes what the remote has first, so its own first commit sits on top of it.
  if (s.unborn && tracking) { await integrate(io, s); s = await readState(io); }
  const committed = s.own.length ? await commitOwn(io) : false;
  if (committed) s = await readState(io);
  if (s.behind > 0) { await integrate(io, s); s = await readState(io); }
  const pushed = !s.unborn && (s.ahead > 0 || !s.hasUpstream) ? await pushNow(io) : '';
  if (pushed === 'pushed') tracking = await trackingHead(io);
  return { fetched, committed, pushed: pushed === 'pushed', rejected: pushed === 'rejected', tracking };
}

/**
 * One workspace copy's sync. cycle() runs one round and gives {ok, fetched, committed, pushed, rejected, delay} or
 * {ok: false, why | stuck, delay}; stuck() is the sentence it stopped with, or ''; reset() lets it run again after the
 * person connected again. A cycle asked for while one runs gets that one's result.
 * @param {{repoDir: string, me: string, branch: string, git: Function, area?: 'mailbox'|'people', author?: string,
 *   name?: string, message?: string, now?: Function, log?: (line: string) => void}} opts
 * @returns {{cycle: () => Promise<object>, stuck: () => string, reset: () => void, state: () => object}}
 */
function createSync(opts) {
  const o = checkSyncOptions(opts);
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const log = typeof o.log === 'function' ? o.log : () => {};
  const io = gitIo(o);
  let st = { failures: 0, stuck: '', tracking: undefined, lastOk: 0, told: '' };
  let running = null;
  const tell = line => {
    if (st.told === line) return;
    st = { ...st, told: line };
    try { log(line); } catch { /* a broken log never stops a sync */ }
  };
  // A failed round reads the tracking ref again next time, as it may have moved before the failure.
  const failed = e => {
    const err = e instanceof SyncError ? e : new SyncError('fail', sentences.failed(o.name, why(e)), 'local', why(e));
    if (err.kind !== 'fail') {
      st = { ...st, stuck: err.message, tracking: undefined };
      tell(err.message);
      return { ok: false, stuck: err.message, delay: null };
    }
    st = { ...st, failures: st.failures + 1, tracking: undefined };
    if (st.failures === TELL_AFTER) tell(err.where === 'network' ? sentences.unreachable(o.name) : sentences.local(o.name, err.said));
    return { ok: false, why: err.message, delay: nextDelay(st) };
  };
  const once = async () => {
    if (st.stuck) return { ok: false, stuck: st.stuck, delay: null };
    try {
      const { tracking, ...done } = await steps(io, st.tracking, now());
      st = { ...st, tracking, failures: 0, lastOk: now(), told: '' };
      return { ok: true, ...done, delay: nextDelay(st) };
    } catch (e) {
      return failed(e);
    }
  };
  return {
    cycle: () => {
      if (!running) running = once().finally(() => { running = null; });
      return running;
    },
    stuck: () => st.stuck,
    reset: () => { st = { ...st, stuck: '', failures: 0, told: '', tracking: undefined }; },
    state: () => ({ failures: st.failures, stuck: st.stuck, lastOk: st.lastOk }),
  };
}

// ---------- making the copy ----------

async function setUp(io, url, fresh) {
  const { branch } = io.o;
  const settings = [
    ...(fresh ? [['init', '-q'], ['symbolic-ref', 'HEAD', `refs/heads/${branch}`]] : []),
    ['config', 'remote.origin.url', url],
    ['config', 'remote.origin.fetch', `refs/heads/${branch}:refs/remotes/origin/${branch}`],
    ['config', `branch.${branch}.remote`, 'origin'],
    ['config', `branch.${branch}.merge`, `refs/heads/${branch}`],
    ['config', 'core.autocrlf', 'false'],
  ];
  for (const args of settings) await io.must(args);
}

// Brings a copy up to the branch on the remote, when the remote has it; a copy with no commit yet takes it as it is.
async function firstFetch(io) {
  if (!(await remoteHead(io))) return { head: '', rewritten: false };
  const got = await fetchBranch(io);
  if (got.rewritten) return got;
  const head = await io.git(['rev-parse', '-q', '--verify', 'HEAD']);
  if (head.code !== 0) await io.must(['merge', '-q', '--ff-only', io.upstream]);
  return got;
}

// The address a copy was made from, or '' when it has none that can be read.
async function originOf(io) {
  const r = await io.git(['config', '--get', 'remote.origin.url']);
  if (r.noGit) throw failure(r, io.o.name);
  return r.code === 0 ? str(r.stdout).trim() : '';
}

// Every plain file under a folder, as paths relative to it, at most max; a link is never followed or copied.
function plainFiles(root, max = CARRY_MAX) {
  const out = [];
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (out.length >= max) return;
      const next = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) walk(next);
      else if (e.isFile()) out.push(next);
    }
  };
  walk('');
  return out;
}

// This computer's own folder from the old copy, as it was there, in place of the one the remote has: one writer per
// folder, so what this computer had is the newest. Nothing when the old copy has no such folder.
function carryOwn(oldDir, newDir, own) {
  const from = path.join(oldDir, ...own.split('/'));
  let st = null;
  try { st = fs.lstatSync(from); } catch { return; }
  if (!st.isDirectory()) return;
  const to = path.join(newDir, ...own.split('/'));
  fs.rmSync(to, { recursive: true, force: true });
  for (const rel of plainFiles(from)) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
    fs.copyFileSync(path.join(from, rel), path.join(to, rel));
  }
}

const ownArea = (me, area) => (mailbox.PERSON.test(str(me)) && (area === 'mailbox' || area === 'people') ? `${area}/${me}` : '');

/**
 * Takes away a copy clone() made, and puts back the one it set aside, if any.
 * @param {{dir: string, aside?: string}} made what clone() gave, with the folder of the copy
 */
function undoCopy({ dir, aside = '' } = {}) {
  if (!path.isAbsolute(str(dir))) return;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  if (aside && aside === `${dir}${ASIDE}` && fs.existsSync(aside)) fs.renameSync(aside, dir);
}

// The copy moved aside to <dir>.old (an older one there goes first) and made again from the remote, with own carried
// over from it ('' carries nothing). When the new copy cannot be made, the old one is put back as it was.
async function freshCopy(io, url, own) {
  const dir = io.o.repoDir;
  const aside = `${dir}${ASIDE}`;
  fs.rmSync(aside, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  fs.renameSync(dir, aside);
  try {
    fs.mkdirSync(dir, { recursive: true });
    await setUp(io, url, true);
    const got = await firstFetch(io);
    if (own) carryOwn(aside, dir, own);
    return { ok: true, url, head: got.head, fresh: true, aside };
  } catch (e) {
    try { undoCopy({ dir, aside }); } catch { /* the old copy stays beside it, as <dir>.old */ }
    throw e;
  }
}

/**
 * Makes or refreshes the app's copy of one branch: a new folder gets git init, the remote with a fetch refspec that has
 * no +, and the branch as it is on the remote; one made before keeps its files. A copy made from another address is
 * never pointed at this one: it is set aside as <dir>.old and a fresh copy holds nothing of it. A copy whose remote
 * history was rewritten is set aside the same way, and only this computer's own folder (me's, in area) comes along;
 * with renew, a copy made before from this address is too, so its files are the remote's as they are now.
 * A branch the remote does not have yet is started by the first push.
 * @param {{remote: string, dir: string, git: Function, branch?: string, name?: string, me?: string, area?: 'mailbox'|'people', renew?: boolean}} opts
 * @returns {Promise<{ok: true, url: string, head: string, fresh: boolean, aside: string}|{ok: false, why: string}>}
 */
async function clone({ remote, dir, git, branch = 'mailbox', name = 'the workspace', me = '', area = 'mailbox', renew = false } = {}) {
  const url = remoteUrl(remote);
  if (!url) return { ok: false, why: 'That private repo address is not one Aidinal can use. Type it as github.com/owner/repo.' };
  if (!path.isAbsolute(str(dir)) || typeof git !== 'function') return { ok: false, why: 'The copy needs a full folder path and a git runner.' };
  if (!BRANCH.test(str(branch))) return { ok: false, why: 'The branch name is not one git takes.' };
  const io = gitIo({ repoDir: dir, git, branch, name: str(name).trim() || 'the workspace', author: '' });
  try {
    fs.mkdirSync(dir, { recursive: true });
    const had = fs.existsSync(path.join(dir, '.git'));
    if (!had && fs.readdirSync(dir).length) return { ok: false, why: 'The folder for the copy is not empty, so Aidinal left it alone.' };
    if (had && (await originOf(io)) !== url) return await freshCopy(io, url, '');
    if (had && renew === true) return await freshCopy(io, url, ownArea(me, area));
    await setUp(io, url, !had);
    const got = await firstFetch(io);
    if (got.rewritten) return await freshCopy(io, url, ownArea(me, area));
    return { ok: true, url, head: got.head, fresh: !had, aside: '' };
  } catch (e) {
    return { ok: false, why: e instanceof SyncError ? e.message : `Aidinal could not make the copy of the private repo (${why(e)}).` };
  }
}

module.exports = {
  createSync, clone, undoCopy, gitEnv, makeGit, findGit, runProcess, remoteUrl, stagedOutside, nextDelay, parseStatus, explain, isBehind, sentences, BRANCH,
};
