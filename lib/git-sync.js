'use strict';
// The app's own copy of a workspace's private repo, kept in step with git (formats.md "Mailbox"). Each cycle asks the
// remote for its head with ls-remote, fetches only when it moved, commits this person's own folder, puts that on top of
// what came in and pushes. Nothing is ever forced and nothing asks for a password: every call has
// credential.interactive=false, no askpass, no terminal prompt, ssh in batch mode and a time limit, and a missing
// sign-in stops the sync with one sentence until the person connects again. Only the Connect button in Settings,
// pressed with the person there, may let the Credential Manager ask.
const fs = require('fs');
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
const AUTHOR_EMAIL = 'aidinal@example.com';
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
const firstLine = text => str(text).split(/\r?\n/).map(l => l.replace(/^(?:fatal|error):\s*/i, '').trim()).find(Boolean) || '';
const clipped = (text, n) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);

class SyncError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const sentences = Object.freeze({
  signedOut: name => `Aidinal could not sign in to the private repo for ${name}, so syncing stopped. Press Connect in Settings.`,
  outside: name => `Syncing ${name} stopped because files outside your own folder were staged in its copy.`,
  clash: name => `Syncing ${name} stopped because another computer wrote the same files as you.`,
  rewritten: name => `Syncing ${name} stopped because the history of the private repo was rewritten.`,
  offBranch: (name, branch) => `Syncing ${name} stopped because its copy is not on the ${branch} branch.`,
  unreachable: name => `Aidinal cannot reach the private repo for ${name} right now, and keeps trying every minute.`,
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
 * longer for the network. With present, the one call made while the person is there may let the Credential Manager ask.
 * @param {{run?: Function, env?: object, present?: boolean, file?: string}} [opts]
 * @returns {(args: string[], o: {cwd: string, network?: boolean}) => Promise<object>}
 */
function makeGit({ run = runProcess, env = process.env, present = false, file = 'git' } = {}) {
  const fullEnv = gitEnv(env, { present });
  const flags = present ? [] : [...QUIET];
  return (args, { cwd, network = false } = {}) => run(file, [...flags, ...args], { cwd, env: fullEnv, timeout: present ? PRESENT_MS : network ? NETWORK_MS : LOCAL_MS });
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

function failure(r, name) {
  if (r.timedOut) return new SyncError('fail', sentences.slow(name));
  if (SIGNED_OUT.some(re => re.test(str(r.stderr)))) return new SyncError('auth', sentences.signedOut(name));
  return new SyncError('fail', sentences.failed(name, firstLine(r.stderr)));
}

/**
 * The sentence for a git call that did not finish: no sign-in, too slow, or the first thing git said.
 * @param {{code: number, stderr?: string, timedOut?: boolean}} r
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
    if (r.code !== 0) throw failure(r, o.name);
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

async function fetchNow(io) {
  const r = await io.git(['fetch', '-q', '--no-tags', 'origin'], true);
  if (r.code === 0) return;
  if (/\[rejected\]|non-fast-forward/i.test(str(r.stderr))) throw new SyncError('stuck', sentences.rewritten(io.o.name));
  throw failure(r, io.o.name);
}

async function readState(io) {
  const { o } = io;
  const r = await io.must(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  const s = parseStatus(r.stdout, o.me, o.area);
  if (s.stagedOutside.length || s.unmerged) throw new SyncError('stuck', sentences.outside(o.name));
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
  throw failure(r, io.o.name);
}

// One round: undo what a stopped git left, fetch only when the remote moved, commit this computer's own folder, put it
// on top of what the remote has and push. Gives what happened and the remote branch's commit as last seen.
async function steps(io, known, nowMs) {
  const undo = leftovers(io.o.repoDir, nowMs);
  if (undo) await io.git(undo);
  let tracking = known === undefined ? await trackingHead(io) : known;
  const remote = await remoteHead(io);
  const fetched = Boolean(remote) && remote !== tracking;
  if (fetched) { await fetchNow(io); tracking = remote; }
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
  const failed = e => {
    const err = e instanceof SyncError ? e : new SyncError('fail', sentences.failed(o.name, why(e)));
    if (err.kind !== 'fail') {
      st = { ...st, stuck: err.message };
      tell(err.message);
      return { ok: false, stuck: err.message, delay: null };
    }
    st = { ...st, failures: st.failures + 1 };
    if (st.failures === TELL_AFTER) tell(sentences.unreachable(o.name));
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

async function setUp(run, url, branch, fresh, name) {
  const steps = [
    ...(fresh ? [['init', '-q'], ['symbolic-ref', 'HEAD', `refs/heads/${branch}`]] : []),
    ['config', 'remote.origin.url', url],
    ['config', 'remote.origin.fetch', `refs/heads/${branch}:refs/remotes/origin/${branch}`],
    ['config', `branch.${branch}.remote`, 'origin'],
    ['config', `branch.${branch}.merge`, `refs/heads/${branch}`],
    ['config', 'core.autocrlf', 'false'],
  ];
  for (const args of steps) {
    const r = await run(args);
    if (r.code !== 0) throw failure(r, name);
  }
}

// Brings a copy with no commit yet up to the branch on the remote, when the remote has it.
async function firstFetch(run, branch, name) {
  const peek = await run(['ls-remote', 'origin', `refs/heads/${branch}`], true);
  if (peek.code !== 0) throw failure(peek, name);
  const m = /^([0-9a-f]{40,64})\s/m.exec(str(peek.stdout));
  if (!m) return '';
  const fetched = await run(['fetch', '-q', '--no-tags', 'origin'], true);
  if (fetched.code !== 0) throw failure(fetched, name);
  const head = await run(['rev-parse', '-q', '--verify', 'HEAD']);
  if (head.code === 0) return m[1];
  const ff = await run(['merge', '-q', '--ff-only', `refs/remotes/origin/${branch}`]);
  if (ff.code !== 0) throw failure(ff, name);
  return m[1];
}

/**
 * Makes or refreshes the app's copy of one branch: a new folder gets git init, the remote with a fetch refspec that has
 * no +, and the branch as it is on the remote; one made before keeps its files and gets the address again. A branch the
 * remote does not have yet is started by the first push.
 * @param {{remote: string, dir: string, git: Function, branch?: string, name?: string}} opts
 * @returns {Promise<{ok: true, url: string, head: string}|{ok: false, why: string}>}
 */
async function clone({ remote, dir, git, branch = 'mailbox', name = 'the workspace' } = {}) {
  const url = remoteUrl(remote);
  if (!url) return { ok: false, why: 'That private repo address is not one Aidinal can use. Type it as github.com/owner/repo.' };
  if (!path.isAbsolute(str(dir)) || typeof git !== 'function') return { ok: false, why: 'The copy needs a full folder path and a git runner.' };
  if (!BRANCH.test(str(branch))) return { ok: false, why: 'The branch name is not one git takes.' };
  const label = str(name).trim() || 'the workspace';
  const run = (args, network = false) => git(args, { cwd: dir, network });
  try {
    fs.mkdirSync(dir, { recursive: true });
    const fresh = !fs.existsSync(path.join(dir, '.git'));
    if (fresh && fs.readdirSync(dir).length) return { ok: false, why: 'The folder for the copy is not empty, so Aidinal left it alone.' };
    await setUp(run, url, branch, fresh, label);
    return { ok: true, url, head: await firstFetch(run, branch, label) };
  } catch (e) {
    return { ok: false, why: e instanceof SyncError ? e.message : `Aidinal could not make the copy of the private repo (${why(e)}).` };
  }
}

module.exports = { createSync, clone, gitEnv, makeGit, runProcess, remoteUrl, stagedOutside, nextDelay, parseStatus, explain, isBehind, sentences, BRANCH };
