'use strict';
// A new workspace's private Covort repo (WS brief decisions 2 and 5): the files it starts with, the code repos as
// workspace.json projects, and the seed that puts only the files that are missing on its main branch with the person's
// own git, in a folder of its own that is removed after. Nothing there is ever overwritten (only a JOIN.md of an older
// Covort version is brought up to date), nothing is forced, and nothing goes in context/ or rules/: every file in
// context/ is read by orbs, and the shared rules are the team's to write.
const fs = require('fs');
const path = require('path');
const gitSync = require('./git-sync');
const github = require('./github');
const guide = require('./join-guide');
const mailbox = require('./mailbox');
const workspace = require('./workspace');

const BRANCH = 'main';
const AUTHOR_EMAIL = 'aidinal@example.com';
/** The most code repos a workspace lists. */
const MAX_REPOS = 10;
const ID = /^[a-z0-9-]{1,40}$/;
const ID_MAX = 40;
const COLOR = /^#[0-9a-f]{6}$/i;
const SEED_DIR = /^\.seed-[a-z0-9-]{1,40}$/;
// Plain names joined by /, none starting with a dot: never .git, never .., never a drive or a full path.
const FILE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;
const SEED_PARENT = 'workspaces';
const FILE_MAX = 256 * 1024;
const FILES_MAX = 20;
const JOIN_FILE = 'JOIN.md';
const WS_FILE = 'workspace.json';
const NAME_MAX = 60;
const PERSON_MAX = 40;
const INJECT_CHARS = 1500;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const oneLine = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[\u0000-\u001f\u007f-\u009f]/.test(v);
const shown = (v, max) => str(v).replace(github.HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, max);
const keyOf = r => `${r.owner}/${r.name}`.toLowerCase();

const SAY = Object.freeze({
  needs: 'The seed needs the private repo, a .seed- folder, a git runner and the files.',
  address: 'That private repo address is not one Covort can use. Type it as github.com/owner/repo.',
  folder: 'The seed works only in a .seed- folder of its own in the workspaces folder, given as a full path.',
  notCovort: 'Covort sets up only a private repo on GitHub whose name ends in -covort, or one in a folder on this computer.',
  paths: 'Covort sets up only plain text files inside the private repo, at most 20 of them.',
  none: 'There are no files to set up.',
  holds: (repo, name) => `${repo} already holds the ${name} workspace.`,
  unreadable: repo => `${repo} has a workspace.json Covort cannot read, so Covort left it alone.`,
  crossed: name => `Someone else changed the private repo of ${name} at the same time, so Covort did not finish setting it up. Try again in a moment.`,
  failed: (name, text) => `Covort could not set up the private repo of ${name} (${text}).`,
});

// ---------- the files ----------

const readme = name => `# ${name} in Covort

This private repo is how Covort shares ${name} between the people in it. It holds no code: the code repos are listed in workspace.json under projects.

- workspace.json: who is in the workspace, its code repos and its ship gate. Change it from Covort's Settings.
- context/: how ${name} builds, read by every ${name} orb. Add .md or .txt files with git.
- rules/shared.md: the rules every ${name} orb reads.
- people/<id>/: each person's notes and own context files, written only by their own Covort.
- claude/: the team's Claude Code agents, skills and rules, which Covort's join guide offers a new person, adding only those they say yes to.
- JOIN.md: how a new person joins, for people to read. Their Claude Code follows Covort's own join guide, never this file.
- The mailbox branch: each computer's status and messages, written by Covort.
`;

const claudeReadme = name => `# The team's Claude Code files

Put what everyone in ${name} should have here: agents in agents/<name>.md, skills in skills/<name>/, rules in rules/<name>.md. Covort's join guide lists them for a new person, marks any that run code, and copies only those they say yes to, never over a file they already have. Hooks and settings are never copied. Rules only for ${name} work belong in context/ instead, where only ${name} orbs read them.
`;

// The person making the repo, checked, as its first member.
function memberOf(me) {
  if (!isObj(me)) throw new Error('The files for a new Covort repo need you: your id, name, color and GitHub login.');
  if (!mailbox.PERSON.test(str(me.id))) throw new Error('Your person id must be lowercase letters, digits and dashes.');
  if (!oneLine(me.name, PERSON_MAX)) throw new Error('Your name must be one line of at most 40 characters.');
  if (!COLOR.test(str(me.color))) throw new Error('Your color must look like #8ccbff.');
  if (!github.LOGIN.test(str(me.login))) throw new Error('Your GitHub login is not one GitHub gives.');
  return { id: me.id, name: me.name.trim(), color: me.color.toLowerCase(), github: me.login };
}

/**
 * The files a new Covort repo starts with: workspace.json (checked with workspace.validate), README.md, JOIN.md and
 * claude/README.md. Throws a plain sentence when a field is not a checked one.
 * @param {{id: string, name: string, me: {id: string, name: string, color: string, login: string}, repos?: string[],
 *   covort: {repo: string, branch?: string, commit?: string}, inviter?: string, at?: number}} o
 *   repos: the code repos as Owner/repo; covort.repo: the Covort repo; covort.branch and commit: what this Covort runs;
 *   inviter: whose name JOIN.md says invited (yours by default)
 * @returns {Readonly<Record<string, string>>} path in the repo to text
 */
function filesFor(o) {
  if (!isObj(o)) throw new Error('The files for a new Covort repo need the workspace, you and its repo.');
  if (!ID.test(str(o.id))) throw new Error('The workspace id must be lowercase letters, digits and dashes.');
  if (!oneLine(o.name, NAME_MAX)) throw new Error('The workspace needs a name of at most 60 characters.');
  if (list(o.repos).length > MAX_REPOS) throw new Error('A workspace lists at most 10 code repos.');
  if (!isObj(o.covort)) throw new Error('The files for a new Covort repo need its address.');
  const member = memberOf(o.me);
  const name = o.name.trim();
  // JOIN.md and the readmes take the plain words of the names, so an ordinary name never stops Create.
  const plain = guide.plainName(name, NAME_MAX) || o.id;
  const inviter = guide.plainName(o.inviter === undefined ? member.name : o.inviter, PERSON_MAX) || member.github;
  const at = Number.isFinite(o.at) && o.at >= 0 ? o.at : Date.now();
  const ws = {
    v: 1, id: o.id, name, members: [member], shipping: { gate: 'checks' }, projects: projectsFor(o.repos, []), sync: { branch: 'mailbox' },
    inject: { maxChars: INJECT_CHARS }, invites: [], updatedBy: member.id, updatedAt: at,
  };
  const checked = workspace.validate(ws);
  if (!checked.ok) throw new Error(checked.problems[0]);
  const join = guide.renderJoin({ name: plain, id: o.id, repo: o.covort.repo, inviter, branch: o.covort.branch, commit: o.covort.commit });
  return Object.freeze({ [WS_FILE]: `${JSON.stringify(ws, null, 2)}\n`, 'README.md': readme(plain), [JOIN_FILE]: join, 'claude/README.md': claudeReadme(plain) });
}

// ---------- the code repos as projects ----------

function idFor(repoName) {
  return repoName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, ID_MAX).replace(/-+$/, '') || 'repo';
}

function freeId(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const tail = `-${n}`;
    const id = `${base.slice(0, ID_MAX - tail.length).replace(/-+$/, '')}${tail}`;
    if (!taken.has(id)) return id;
  }
}

// The GitHub repos a project's remotes name, as lowercase owner/name.
const githubOf = p => list(p.remotes).map(r => github.parseRepo(r)).filter(Boolean).map(keyOf);

/**
 * workspace.json projects for the code repos (Owner/repo, or any form github.parseRepo reads): one each, in the order
 * given, at most 10, with an id of its own from the repo name. A current project whose GitHub remote is still listed
 * is kept as it is, with its checks; a GitHub project no longer listed is dropped; a project with no github.com remote
 * is never touched and comes after. Neither list is changed.
 * @param {string[]} repos
 * @param {object[]} current the workspace's projects now
 * @returns {object[]}
 */
function projectsFor(repos, current) {
  const seen = new Set();
  const wanted = list(repos).map(r => github.parseRepo(r)).filter(r => r && !seen.has(keyOf(r)) && seen.add(keyOf(r))).slice(0, MAX_REPOS);
  const existing = list(current).filter(isObj);
  const others = existing.filter(p => githubOf(p).length === 0).map(p => structuredClone(p));
  // A project with two listed remotes is kept once, at the first of them.
  const covered = new Set();
  const matched = [];
  for (const r of wanted) {
    if (covered.has(keyOf(r))) continue;
    const had = existing.find(p => githubOf(p).includes(keyOf(r))) || null;
    for (const k of had ? githubOf(had) : [keyOf(r)]) covered.add(k);
    matched.push({ r, had });
  }
  const taken = new Set([...others, ...matched.filter(m => m.had).map(m => m.had)].map(p => str(p.id)));
  const listed = matched.map(({ r, had }) => {
    if (had) return structuredClone(had);
    const id = freeId(idFor(r.name), taken);
    taken.add(id);
    return { id, remotes: [`github.com/${r.owner}/${r.name}`], checks: [], selfChecking: [] };
  });
  return [...listed, ...others];
}

// ---------- the seed ----------

// The seed's options checked, or {why}.
function checkSeed(opts) {
  const o = isObj(opts) ? opts : {};
  if (!o.remote || !o.dir || typeof o.git !== 'function' || !isObj(o.files)) return { why: SAY.needs };
  const url = gitSync.remoteUrl(o.remote);
  if (!url) return { why: SAY.address };
  // The address itself decides; repo only names it in the sentences.
  const target = github.parseRepo(url);
  if (!path.isAbsolute(url) && !(target && target.name.toLowerCase().endsWith(github.REPO_SUFFIX))) return { why: SAY.notCovort };
  const named = github.parseRepo(o.repo) || target;
  if (!path.isAbsolute(str(o.dir)) || !SEED_DIR.test(path.basename(o.dir)) || path.basename(path.dirname(o.dir)) !== SEED_PARENT) return { why: SAY.folder };
  const entries = Object.entries(o.files);
  if (!entries.length) return { why: SAY.none };
  if (entries.length > FILES_MAX || entries.some(([rel, text]) => !FILE_PATH.test(rel) || rel.split('/').some(p => DEVICE.test(p)) || typeof text !== 'string' || text.length > FILE_MAX)) return { why: SAY.paths };
  let wantedId = ID.test(str(o.id)) ? o.id : '';
  if (o.files[WS_FILE] !== undefined) {
    let parsed = null;
    try { parsed = JSON.parse(o.files[WS_FILE]); } catch { /* checked below */ }
    const v = workspace.validate(parsed);
    if (!v.ok) return { why: `The workspace.json to set up does not check: ${v.problems[0]}` };
    wantedId = v.workspace.id;
  }
  return {
    ok: true, url, dir: o.dir, git: o.git, entries, wantedId, replaceJoin: o.replaceJoin !== false,
    name: shown(o.name, NAME_MAX) || 'the workspace',
    author: shown(o.author, PERSON_MAX).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim() || 'Covort',
    label: named ? `${named.owner}/${named.name}` : 'That private repo',
  };
}

const lstatOf = file => {
  try { return fs.lstatSync(file); } catch { return null; }
};

// Why the repo is another workspace's, or ''. Only the workspace.json on main says so.
function holder(s) {
  const st = lstatOf(path.join(s.dir, WS_FILE));
  if (!st) return '';
  if (!st.isFile() || st.size > FILE_MAX) return SAY.unreadable(s.label);
  let v;
  try { v = workspace.validate(JSON.parse(fs.readFileSync(path.join(s.dir, WS_FILE), 'utf8').replace(/^\ufeff/, ''))); } catch { return SAY.unreadable(s.label); }
  if (!v.ok) return SAY.unreadable(s.label);
  return s.wantedId && v.workspace.id !== s.wantedId ? SAY.holds(s.label, shown(v.workspace.name, NAME_MAX) || v.workspace.id) : '';
}

// True when a file of the seed goes in: it is not there, and no file or link sits where one of its folders goes; or it
// is a JOIN.md with Covort's marker of a lower version than the seed's.
function goesIn(s, rel, text) {
  const segs = rel.split('/');
  let at = s.dir;
  for (const seg of segs.slice(0, -1)) {
    at = path.join(at, seg);
    const st = lstatOf(at);
    if (st && !st.isDirectory()) return false;
  }
  const file = path.join(s.dir, ...segs);
  const st = lstatOf(file);
  if (!st) return true;
  if (rel !== JOIN_FILE || !s.replaceJoin || !st.isFile()) return false;
  const old = fs.readFileSync(file, 'utf8');
  return guide.hasMarker(old) && guide.versionOf(old) < guide.versionOf(text);
}

function writeFiles(s, added) {
  for (const rel of added) {
    const file = path.join(s.dir, ...rel.split('/'));
    const text = s.entries.find(([r]) => r === rel)[1];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // A new file is made new, never written over; only an older JOIN.md, checked above, is replaced.
    fs.writeFileSync(file, text, { flag: lstatOf(file) ? 'w' : 'wx' });
  }
}

class SeedError extends Error {}

function ioOf(s) {
  const run = (args, network = false) => s.git(args, { cwd: s.dir, network });
  const must = async (args, network = false) => {
    const r = await run(args, network);
    if (r.code !== 0) throw new SeedError(gitSync.explain(r, s.name));
    return r;
  };
  return { run, must, who: ['-c', `user.name=${s.author}`, '-c', `user.email=${AUTHOR_EMAIL}`] };
}

// The added files staged by name, checked to be the only ones, and committed as the person.
async function commitAdded(s, io, added) {
  await io.must(['add', '--', ...added]);
  const staged = str((await io.must(['diff', '--cached', '--name-only', '-z'])).stdout).split('\0').filter(Boolean);
  const same = staged.length === added.length && staged.every(n => added.includes(n));
  if (!same) throw new SeedError(SAY.failed(s.name, 'other files were staged in its copy'));
  await io.must([...io.who, 'commit', '-q', '--no-edit', '-m', `Set up ${s.name} for Covort`]);
}

// Pushes main, never forced. Behind once: the remote's main is fetched, the seed put on top of it and pushed again.
async function pushMain(s, io) {
  const push = () => io.run(['push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`], true);
  const first = await push();
  if (first.code === 0) return { ok: true };
  if (!gitSync.isBehind(first.stderr)) return { ok: false, why: gitSync.explain(first, s.name) };
  await io.must(['fetch', '-q', '--no-tags', '--refmap=', 'origin', `refs/heads/${BRANCH}`], true);
  const rebased = await io.run([...io.who, 'rebase', '-q', 'FETCH_HEAD']);
  if (rebased.code !== 0) {
    await io.run(['rebase', '--abort']);
    return { ok: false, why: SAY.crossed(s.name) };
  }
  const again = await push();
  if (again.code === 0) return { ok: true };
  return { ok: false, why: gitSync.isBehind(again.stderr) ? SAY.crossed(s.name) : gitSync.explain(again, s.name) };
}

async function seedIn(s) {
  const made = await gitSync.clone({ remote: s.url, dir: s.dir, git: s.git, branch: BRANCH, name: s.name });
  if (!made.ok) return { ok: false, why: made.why };
  const other = holder(s);
  if (other) return { ok: false, why: other };
  const added = s.entries.filter(([rel, text]) => goesIn(s, rel, text)).map(([rel]) => rel);
  if (!added.length) return { ok: true, added: [] };
  writeFiles(s, added);
  const io = ioOf(s);
  await commitAdded(s, io, added);
  const pushed = await pushMain(s, io);
  return pushed.ok ? { ok: true, added } : pushed;
}

const removeDir = dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

/**
 * Puts the files that are missing on the private repo's main branch: a fresh copy of main in dir (a folder named
 * .seed-<id>, cleared first and removed after, success or not), the missing files added (a JOIN.md with Covort's
 * marker of a lower version is replaced unless replaceJoin is false), one commit as the person with
 * aidinal@example.com, and a push of main that is never forced. A repo whose workspace.json is another workspace's,
 * or cannot be read, is refused before anything is written. Never throws.
 * @param {{remote: string, dir: string, git: Function, files: Record<string, string>, author?: string, name?: string,
 *   replaceJoin?: boolean, id?: string, repo?: string}} opts git: a runner from gitSync.makeGit, made with present
 *   true when the person pressed the button; id: the workspace's id, when files hold no workspace.json; repo: the
 *   Covort repo as owner/name, for the sentences
 * @returns {Promise<{ok: true, added: string[]}|{ok: false, why: string}>}
 */
async function seed(opts) {
  let s;
  try { s = checkSeed(opts); } catch (e) { return { ok: false, why: `${SAY.needs.replace(/\.$/, '')} (${why(e)}).` }; }
  if (!s.ok) return { ok: false, why: s.why };
  try {
    removeDir(s.dir);
    return await seedIn(s);
  } catch (e) {
    return { ok: false, why: e instanceof SeedError ? e.message : SAY.failed(s.name, why(e)) };
  } finally {
    try { removeDir(s.dir); } catch { /* a folder Windows still holds goes at the next seed, which clears it first */ }
  }
}

module.exports = { filesFor, projectsFor, seed, MAX_REPOS };
