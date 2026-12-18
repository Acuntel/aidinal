'use strict';
// The workspace team part (WS brief decisions 2, 4, 6, 10, 11 and 12): Create, Invite, Remove and New workspace in
// Settings > Workspace, after the workspace part's own rows. Create makes the workspace's private Covort repo with the
// person's own gh sign-in when it is missing, seeds only the files that are missing (workspace.json, the readmes,
// JOIN.md and the team's Claude Code files from the kit folder named in config, never hooks or settings), and connects
// it through ctx.mail.connect, which moves the files kept in <data>/context/pending/<space>/ into it. Invite gives a
// GitHub user the Covort repo and the code repos left on (another owner's only when turned on, and only where GitHub
// says you are admin), keeps what Covort gave in this computer's own ledger (lib/ws-grants.js), lists the invite in
// workspace.json through ctx.mail.change, and shows the one line to send, which names Covort's own join guide. Remove
// takes back only what the ledger says Covort gave, and asks first before taking someone Covort did not add off the
// Covort repo. All of it is computer only (lib/remote-policy.js) and never runs in the self-check; rows read a
// cached look at GitHub and never wait for it. GitHub is reached only through lib/github.js.
const fs = require('fs');
const path = require('path');
const gitSync = require('../lib/git-sync');
const github = require('../lib/github');
const grantsLib = require('../lib/ws-grants');
const guide = require('../lib/join-guide');
const seedLib = require('../lib/ws-seed');
const settingsModel = require('../lib/settings-model');
const team = require('../lib/ws-team');
const workspace = require('../lib/workspace');

const LOOK_EVERY_MS = 10 * 60 * 1000;
const GH_FOUND_MS = 30 * 1000;
const RECHECK_TRIES = 3;
const RECHECK_MS = 1000;
const SEED_BATCH = 20;
const KIT_FILES_MAX = 400;
const KIT_FILE_BYTES = 256 * 1024;
const KIT_BYTES_MAX = 5 * 1024 * 1024;
const KIT_DEPTH = 6;
const KIT_AREAS = Object.freeze(['agents', 'skills', 'rules/ecc']);
const HOOKS_DIR = '.no-hooks';
const WS_FILE = 'workspace.json';
const SECTION = Object.freeze({ id: 'workspace', title: 'Workspace', group: 'workspace', order: 60 });
const SECTION_SAY = 'The private repo keeps a workspace in step: who is working on what, suggestions, the shared rules, notes and the ship gate.';
const SAY = Object.freeze({
  unknown: 'Covort does not know that workspace.',
  busy: name => `Covort is still working on ${name}. Try again in a moment.`,
  noMail: 'Update Covort: this one cannot connect workspaces from Settings.',
  unreadable: repo => `${repo} has a workspace.json Covort cannot read, so Covort left it alone.`,
  notYet: repo => `GitHub made ${repo} but does not show it yet. Press Create again in a moment.`,
  leftOut: n => `Covort left out ${n === 1 ? '1 file' : `${n} files`} of the team kit, as claude/ takes only Markdown and text files of agents, skills and ECC rules, never hooks, settings or scripts.`,
  adopt: (name, why) => `Covort connected ${name} but could not add its code repos to the private repo (${why}). Type them again in Code repos.`,
  copyFailed: why => `Covort could not put the line on the clipboard (${why}).`,
  noGuide: name => `Covort could not bring README.md and JOIN.md of ${name} up to date. The invitation still stands.`,
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const lower = s => str(s).toLowerCase();
const upperFirst = t => (t ? `${t[0].toUpperCase()}${t.slice(1)}` : t);
const fail = text => { throw new Error(text); };
const must = r => (r && r.ok ? r : fail(str(r && r.why) || 'GitHub did not answer.'));

// ---------- config, the copy of main and the cached look ----------

const cfg = state => (isObj(state.ctx.config) ? state.ctx.config : {});
const person = state => (isObj(cfg(state).person) ? cfg(state).person : {});
const myName = state => str(person(state).name).trim() || upperFirst(str(person(state).id));
const configured = state => list(cfg(state).workspaces).filter(w => isObj(w) && team.WS_ID.test(str(w.id)));
const entryOf = (state, id) => configured(state).find(w => w.id === id) || null;
const notice = (state, line) => { try { state.ctx.notice(line); } catch { /* a notice that cannot be shown never stops an action */ } };

function copyOf(state, id) {
  const mail = state.ctx.mail;
  if (!isObj(mail) || typeof mail.mainCopy !== 'function') return null;
  try { const c = mail.mainCopy(id); return isObj(c) && isObj(c.workspace) ? c : null; } catch { return null; }
}

function titleOf(state, id) {
  const copy = copyOf(state, id);
  return (copy && team.shown(copy.workspace.name, 60)) || ownName(state, id);
}

// The workspace's name as this computer's config gives it, never one a teammate wrote: for the line to send.
function ownName(state, id) {
  const w = entryOf(state, id);
  return (w && team.shown(w.name, 60)) || upperFirst(id);
}

// The Covort repo a connected workspace syncs with, as Owner/repo, or '' when its address is not a GitHub repo's.
function covortOf(state, id) {
  const w = entryOf(state, id);
  const r = w && /github\.com/i.test(str(w.remote)) ? github.parseRepo(w.remote) : null;
  return r ? `${r.owner}/${r.name}` : '';
}

// gh's full path, looked for at most every 30 seconds, so drawing the rows never walks PATH each time.
function ghPath(state) {
  const now = state.d.now();
  if (now - state.gh.at < GH_FOUND_MS && state.gh.at) return state.gh.file;
  let file = '';
  try { file = str(state.d.findGh(state.d.env())); } catch { file = ''; }
  state.gh = { at: now, file };
  return file;
}

const runner = state => github.makeGh({ run: state.d.run, env: state.d.env(), file: ghPath(state) });

// Covort's git for the seed, with the person present (they pressed the button), and hooks looked for in an empty folder.
function gitFor(state) {
  const hooksDir = path.join(state.ctx.dataDir, 'workspaces', HOOKS_DIR);
  return (args, o) => {
    try { fs.mkdirSync(hooksDir, { recursive: true }); } catch { /* git finds no hooks in a folder that is not there */ }
    return state.d.makeGit({ env: state.d.env(), present: true, hooksDir })(args, o);
  };
}

const seedDir = (state, id) => path.join(state.ctx.dataDir, 'workspaces', `.seed-${id}`);

// ---------- the look at GitHub behind the rows ----------

async function lookAt(gh, covort, at) {
  const [owner, name] = covort.split('/');
  const empty = { at, admin: null, me: '', ownerType: '', pending: [], collaborators: [], why: '' };
  const who = await github.me(gh);
  if (!who.ok) return { ...empty, why: who.why };
  const info = await github.repoInfo(gh, owner, name);
  if (!info.ok || !info.exists) return { ...empty, me: who.login, why: str(info.why) };
  const pending = info.admin ? await github.invitationsOf(gh, owner, name) : null;
  const people = info.push ? await github.collaborators(gh, owner, name) : null;
  return {
    ...empty, admin: info.admin, me: who.login, ownerType: info.ownerType,
    pending: pending && pending.ok ? pending.invitations.map(i => i.login) : [], collaborators: people && people.ok ? people.people.map(p => p.login) : [],
  };
}

/** Reads the Covort repo's admin, pending invitations and collaborators into the cache; never throws. */
async function look(state, id, force = false) {
  if (state.ctx.SMOKE || state.looking.has(id) || !ghPath(state)) return;
  const had = state.looks.get(id);
  if (!force && had && state.d.now() - had.at < LOOK_EVERY_MS) return;
  const covort = covortOf(state, id);
  if (!covort || !copyOf(state, id)) return;
  state.looking.add(id);
  try {
    state.looks.set(id, await lookAt(runner(state), covort, state.d.now()));
  } catch (e) {
    state.looks.set(id, { at: state.d.now(), admin: null, me: '', ownerType: '', pending: [], collaborators: [], why: why(e) });
  } finally {
    state.looking.delete(id);
  }
}

// ---------- the team kit ----------

function readText(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > KIT_FILE_BYTES) return null;
    const text = fs.readFileSync(file, 'utf8');
    return text.includes('\u0000') ? null : text.replace(/^\ufeff/, '');
  } catch { return null; }
}

/**
 * The team's Claude Code files from the kit folder a workspace names in config (teamKit), as {path in the repo: text}:
 * Markdown and text under its agents, skills and rules/ecc folders only, no links, no front matter that runs code, at
 * most 400 files and 5 MB, one name per spelling. left counts the files there that stay out; stopped, a kit cut short.
 */
// A folder of the kit that is a real folder on this computer: not a link or junction, not on a network share.
function realFolder(dir) {
  if (!path.isAbsolute(dir) || /^[\\/]{2}/.test(dir)) return false;
  try { const st = fs.lstatSync(dir); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; }
}

function kitFiles(w) {
  const dir = str(w && w.teamKit);
  const kit = { files: {}, left: 0, seen: 0, bytes: 0, names: new Set(), stopped: false };
  if (!dir || !realFolder(dir)) return kit;
  for (const area of KIT_AREAS) {
    const root = path.join(dir, ...area.split('/'));
    if (realFolder(root)) walkKit(kit, root, area, 0);
  }
  return kit;
}

function takeKitFile(kit, abs, rel) {
  const to = team.teamRel(rel);
  const text = to && !kit.names.has(lower(to)) ? readText(abs) : null;
  if (text === null || !team.teamTextOk(text) || kit.bytes + text.length > KIT_BYTES_MAX) { kit.left += 1; return; }
  kit.names.add(lower(to));
  kit.bytes += text.length;
  kit.files[to] = text;
}

function walkKit(kit, abs, rel, depth) {
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (kit.seen >= KIT_FILES_MAX) { kit.stopped = true; return; }
    const childRel = `${rel}/${e.name}`;
    if (e.isDirectory() && !e.isSymbolicLink()) { if (depth < KIT_DEPTH) walkKit(kit, path.join(abs, e.name), childRel, depth + 1); continue; }
    kit.seen += 1;
    if (e.isFile()) takeKitFile(kit, path.join(abs, e.name), childRel);
    else kit.left += 1;
  }
}

// ---------- Create ----------

// The repo there, private, or made: {created, ownerType}. Refuses a public one, and makes one only in an organization
// or in the person's own account.
async function ensureRepo(state, gh, target, who) {
  const info = must(await github.repoInfo(gh, target.owner, target.name, { button: 'Create' }));
  if (info.exists) return info.private ? { created: false, ownerType: info.ownerType } : fail(team.SAY.public(info.repo));
  const kind = must(await github.ownerKind(gh, target.owner, { button: 'Create' }));
  const org = kind.type === 'Organization';
  if (!org && lower(kind.login) !== lower(who.login)) fail(github.sentences.notYours());
  const made = await github.createRepo(gh, { owner: target.owner, name: target.name, org, me: who.login }, { button: 'Create' });
  if (!made.ok && made.kind !== 'exists') fail(made.why);
  for (let i = 0; i < RECHECK_TRIES; i += 1) {
    const again = await github.repoInfo(gh, target.owner, target.name, { button: 'Create' });
    if (again.ok && again.exists) return again.private ? { created: made.ok, ownerType: kind.type } : fail(team.SAY.public(again.repo));
    if (i < RECHECK_TRIES - 1) await state.d.sleep(RECHECK_MS);
  }
  return fail(SAY.notYet(target.repo));
}

// True when main already holds this workspace's workspace.json; refuses another workspace's or one it cannot read.
async function holdsThis(gh, target, id) {
  const got = must(await github.readFile(gh, target.owner, target.name, WS_FILE, { button: 'Create' }));
  if (!got.exists) return false;
  let v = null;
  try { v = workspace.validate(JSON.parse(got.text)); } catch { v = null; }
  if (!v || !v.ok) fail(SAY.unreadable(target.repo));
  return v.workspace.id === id ? true : fail(team.SAY.holds(target.repo, v.workspace.name));
}

// The branch and short commit this Covort runs, read once with git in its own folder; main with none when unknown.
async function sourceOf(state) {
  if (state.source) return state.source;
  let got = { branch: 'main', commit: '' };
  try { got = { ...got, ...(await state.d.source()) }; } catch { /* the newest main is named instead */ }
  state.source = got;
  return got;
}

async function readSource(state) {
  const git = state.d.makeGit({ env: state.d.env(), hooksDir: path.join(state.ctx.dataDir, 'workspaces', HOOKS_DIR) });
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: state.ctx.ROOT });
  const commit = await git(['rev-parse', 'HEAD'], { cwd: state.ctx.ROOT });
  const b = branch.code === 0 ? str(branch.stdout).trim() : '';
  return { branch: gitSync.BRANCH.test(b) && b !== 'HEAD' ? b : 'main', commit: commit.code === 0 ? str(commit.stdout).trim() : '' };
}

async function filesOf(state, { id, name, w, login, repo, repos }) {
  const source = await sourceOf(state);
  const me = { id: str(person(state).id), name: myName(state), color: str(person(state).color), login };
  try {
    return seedLib.filesFor({ id, name, me, repos, covort: { repo, branch: source.branch, commit: source.commit }, inviter: me.name });
  } catch (e) {
    return fail(`Covort could not write the files of ${name}'s private repo (${why(e)}).`);
  }
}

// Seeds the missing files in batches of 20 (the seed's own limit), the core files first; a batch that fails stops
// with its sentence, and pressing again carries on, as every file there already is skipped.
async function seedAll(state, { id, name, remote, repo, files }) {
  for (const batch of team.batches(Object.entries(files), SEED_BATCH)) {
    const r = await state.d.seed({ remote, dir: seedDir(state, id), git: gitFor(state), files: Object.fromEntries(batch), author: myName(state), name, replaceJoin: true, id, repo });
    if (!r || !r.ok) fail(str(r && r.why) || `Covort could not set up the private repo of ${name}.`);
  }
}

async function connectNow(state, id) {
  const mail = state.ctx.mail;
  if (!isObj(mail) || typeof mail.connect !== 'function') fail(SAY.noMail);
  await mail.connect(id);
}

// The code repos typed before Connect go into workspace.json, next to any it lists, and leave config.
async function adoptRepos(state, id) {
  const w = entryOf(state, id);
  const typed = list(w && w.repos);
  if (!typed.length) return;
  const mail = state.ctx.mail;
  if (!isObj(mail) || typeof mail.change !== 'function') fail(SAY.noMail);
  await mail.change(id, ws => team.withRepos(ws, team.unionRepos(team.reposOf(ws), typed)));
  state.ctx.setConfig(team.withoutConfigRepos(cfg(state), id));
}

// Who in the organization can read the repo besides the people invited, as one notice.
async function baseCheck(state, gh, target, who, ownerType) {
  if (ownerType !== 'Organization') return;
  if (!who.readOrg) { notice(state, github.sentences.noReadOrg(target.owner, target.repo)); return; }
  const base = await github.basePermission(gh, target.owner, { button: 'Create' });
  if (base.ok && base.permission && base.permission !== 'none') notice(state, team.SAY.base(target.owner, target.repo, base.permission));
}

// The doors of the workspace part Create and the actions need, checked before anything changes.
function mailDoors(state, ...names) {
  const mail = state.ctx.mail;
  if (!isObj(mail) || names.some(n => typeof mail[n] !== 'function')) fail(SAY.noMail);
  return mail;
}

async function create(state, id) {
  if (state.ctx.SMOKE) fail(team.SAY.smoke);
  const w = entryOf(state, id) || fail(SAY.unknown);
  mailDoors(state, 'connect', 'change');
  const target = team.targetOf({ id, remote: w.remote, repos: list(w.repos) });
  if (!target.ok) fail(target.why);
  const gh = runner(state);
  const who = must(await github.me(gh, { button: 'Create' }));
  const made = await ensureRepo(state, gh, target, who);
  const name = titleOf(state, id);
  const held = await holdsThis(gh, target, id);
  const remote = target.derived ? state.d.urlOf(target.repo) : w.remote;
  const core = await filesOf(state, { id, name, w, login: who.login, repo: target.repo, repos: list(w.repos) });
  const kit = kitFiles(w);
  const files = { ...Object.fromEntries(Object.entries(core).filter(([rel]) => !(held && rel === WS_FILE))), ...kit.files };
  await seedAll(state, { id, name, remote, repo: target.repo, files });
  if (target.derived || str(w.joined)) state.ctx.setConfig(team.ownEntry(cfg(state), id, target.derived ? remote : ''));
  await connectNow(state, id);
  await adoptRepos(state, id);
  notice(state, made.created ? team.SAY.made(target.repo, name) : team.SAY.there(target.repo, name));
  if (kit.left) notice(state, SAY.leftOut(kit.left));
  if (kit.stopped) notice(state, team.SAY.kitStopped(KIT_FILES_MAX));
  await baseCheck(state, gh, target, who, made.ownerType);
  await look(state, id, true);
}

// ---------- Invite and Remove ----------

// What Invite and Remove need first: not the self-check, connected, a Covort repo on GitHub, and who you are.
async function ready(state, id, button) {
  if (state.ctx.SMOKE) fail(team.SAY.smoke);
  const name = titleOf(state, id);
  const copy = copyOf(state, id) || fail(team.SAY.notConnected(name));
  const covort = covortOf(state, id) || fail(team.SAY.notOnGithub(name));
  mailDoors(state, 'change');
  const gh = runner(state);
  const who = must(await github.me(gh, { button }));
  return { name, covort, gh, who, ws: copy.workspace };
}

// The Covort repo as you see it, with admin required.
async function adminOf(gh, covort, button) {
  const [owner, repo] = covort.split('/');
  const info = must(await github.repoInfo(gh, owner, repo, { button }));
  if (!info.exists) fail(team.SAY.cannotSee(covort));
  return info.admin ? info : fail(github.sentences.notAdmin(covort, owner));
}

async function grantOne(gh, repo, login) {
  const r = github.parseRepo(repo);
  const got = await github.grant(gh, r.owner, r.name, login, { button: 'Invite' });
  return { ...got, repo };
}

// A code repo is given only when GitHub says you are its admin; any other is left out with its sentence, as anyone in
// the workspace can list a code repo in workspace.json.
async function grantCode(gh, repo, login) {
  const r = github.parseRepo(repo);
  const info = await github.repoInfo(gh, r.owner, r.name, { button: 'Invite' });
  if (!info.ok) return { repo, ok: false, why: info.why };
  return info.exists && info.admin ? grantOne(gh, repo, login) : { repo, ok: false, why: team.SAY.notAdminSkip(repo) };
}

// README.md and JOIN.md brought up to date on the Covort repo; a failure is told and the invite still stands.
async function repairGuide(state, { id, name, covort, login, ws }) {
  try {
    const all = await filesOf(state, { id, name, login, repo: covort, repos: team.reposOf(ws) });
    const files = { 'README.md': all['README.md'], 'JOIN.md': all['JOIN.md'] };
    const r = await state.d.seed({ remote: str(entryOf(state, id).remote), dir: seedDir(state, id), git: gitFor(state), files, author: myName(state), name, replaceJoin: true, id, repo: covort });
    if (!r || !r.ok) notice(state, str(r && r.why) || SAY.noGuide(name));
  } catch (e) {
    notice(state, why(e));
  }
}

// ---------- the ledger of what Covort gave ----------

const unkeptKey = (id, login) => `${id}|${lower(login)}`;
const ledgerFile = (state, id) => grantsLib.fileFor(state.ctx.dataDir, id);

/** The repos Covort gave a login in a workspace: the ledger on disk, and any this run could not write to it. */
function grantsHere(state, id, login) {
  return team.unionRepos(grantsLib.grantsOf(grantsLib.read(ledgerFile(state, id)), login), state.unkept.get(unkeptKey(id, login)) || []);
}

// Keeps what Invite gave in the ledger; when the file cannot be written, it is kept for this run and told.
function keepGrants(state, id, login, given) {
  const key = unkeptKey(id, login);
  const all = team.unionRepos(state.unkept.get(key) || [], given);
  if (!all.length) return;
  try {
    const file = ledgerFile(state, id);
    grantsLib.save(file, grantsLib.withGrant(grantsLib.read(file), { github: login, repos: all, at: state.d.now() }));
    state.unkept.delete(key);
  } catch (e) {
    state.unkept.set(key, all);
    notice(state, team.SAY.unkept(login, why(e)));
  }
}

// After Remove: the login's grants gone from the ledger, but for the repos it could not take back.
function dropGrants(state, id, login, keep) {
  const key = unkeptKey(id, login);
  try {
    const file = ledgerFile(state, id);
    grantsLib.save(file, grantsLib.without(grantsLib.read(file), login, keep));
    if (keep.length) state.unkept.set(key, keep); else state.unkept.delete(key);
  } catch (e) {
    notice(state, team.SAY.unkept(login, why(e)));
  }
}

// The invite is listed in workspace.json, so everyone sees who was invited; what it lists as granted is only shown,
// never acted on, as anyone in the workspace can edit it.
async function record(state, { id, name, login }) {
  try {
    await state.ctx.mail.change(id, x => team.withInvite(x, { github: login, by: str(person(state).id), at: state.d.now(), granted: grantsHere(state, id, login) }));
  } catch (e) {
    notice(state, team.SAY.unrecorded(login, name, why(e)));
  }
}

// The login to invite, checked before anything is asked of GitHub.
function inviteeOf(state, id) {
  const login = str(state.who.get(id)).trim();
  if (!login) fail(team.SAY.noWho);
  return github.LOGIN.test(login) ? login : fail(team.SAY.notLogin(login));
}

async function invite(state, id) {
  const login = inviteeOf(state, id);
  const { name, covort, gh, who, ws } = await ready(state, id, 'Invite');
  if (lower(login) === lower(who.login)) fail(team.SAY.self(name));
  const invites = team.invitesOf(ws);
  if (invites.length >= team.MAX_INVITES && !invites.some(i => lower(i.github) === lower(login))) fail(team.SAY.invitesFull);
  const info = await adminOf(gh, covort, 'Invite');
  const first = await grantOne(gh, covort, login);
  if (!first.ok) fail(first.why);
  const results = [first];
  for (const repo of team.chosenRepos(team.reposOf(ws), covort, state.give.get(id))) results.push(await grantCode(gh, repo, login));
  keepGrants(state, id, login, results.filter(r => r.ok && r.granted).map(r => r.repo));
  await record(state, { id, name, login });
  await repairGuide(state, { id, name, covort, login: who.login, ws });
  const source = await sourceOf(state);
  state.prompts.set(id, { login, line: guide.promptFor(covort, { branch: source.branch, commit: source.commit, login: who.login, name: ownName(state, id) }) });
  notice(state, team.inviteNotice({ login, covort, ownerType: info.ownerType, results }));
  await look(state, id, true);
}

// Takes a login off one repo: the collaborator, then any invitation of theirs still waiting.
async function takeOff(gh, repo, login, self) {
  const r = github.parseRepo(repo);
  const gone = await github.revoke(gh, r.owner, r.name, login, { me: self, button: 'Remove' });
  if (!gone.ok) return { repo, ok: false, why: gone.why };
  const waiting = await github.invitationsOf(gh, r.owner, r.name, { button: 'Remove' });
  if (!waiting.ok) return { repo, ok: false, why: waiting.why };
  for (const inv of waiting.invitations.filter(i => lower(i.login) === lower(login))) {
    const back = await github.cancelInvitation(gh, r.owner, r.name, inv.id, { button: 'Remove' });
    if (!back.ok) return { repo, ok: false, why: back.why };
  }
  return { repo, ok: true };
}

// anyway: the person said yes to taking someone Covort did not add off the Covort repo.
async function remove(state, id, login, { anyway = false } = {}) {
  if (!github.LOGIN.test(str(login))) fail(team.SAY.notLogin(login));
  const { covort, gh, who } = await ready(state, id, 'Remove');
  if (lower(login) === lower(who.login)) fail(github.sentences.self());
  const plan = team.removePlan(grantsHere(state, id, login), covort);
  if (!plan.covort && !anyway) fail(team.SAY.notRecorded(login, covort));
  const info = await adminOf(gh, covort, 'Remove');
  const first = await takeOff(gh, covort, login, who.login);
  if (!first.ok) fail(first.why);
  const results = [first];
  for (const repo of plan.codeRepos) results.push(await takeOff(gh, repo, login, who.login));
  const keep = results.filter(r => !r.ok).map(r => r.repo);
  dropGrants(state, id, login, [...keep, ...plan.elsewhere]);
  for (const repo of plan.elsewhere) notice(state, team.SAY.leftThere(login, repo));
  await state.ctx.mail.change(id, x => team.withoutPerson(x, login, { keep }));
  const owner = covort.split('/')[0];
  if (info.ownerType === 'Organization') {
    const member = await github.orgMember(gh, owner, login, { button: 'Remove' });
    if (member.ok && member.member) notice(state, team.SAY.orgMember(login, owner));
  }
  notice(state, team.removeNotice({ login, covort, results }));
  const shown = state.prompts.get(id);
  if (shown && lower(shown.login) === lower(login)) state.prompts.delete(id);
  await look(state, id, true);
}

// The first press arms Remove for 10 seconds, and asks first when Covort did not add them to the Covort repo; the
// second, in time, removes.
async function pressRemove(state, id, login) {
  const now = state.d.now();
  const a = state.armed;
  if (!(a && a.id === id && lower(a.login) === lower(login) && a.until > now)) {
    const ask = !team.removePlan(grantsHere(state, id, login), covortOf(state, id)).covort;
    state.armed = { id, login, until: now + team.REMOVE_ARM_MS, ask };
    return;
  }
  state.armed = null;
  await guarded(state, id, () => remove(state, id, login, { anyway: a.ask === true }));
}

// One action at a time for a workspace.
async function guarded(state, id, fn) {
  if (state.busy.has(id)) fail(SAY.busy(titleOf(state, id)));
  state.busy.add(id);
  try { await fn(); } finally { state.busy.delete(id); }
}

// ---------- the simple rows ----------

async function setRepos(state, id, text) {
  const parsed = team.parseRepos(text);
  if (!parsed.ok) fail(parsed.why);
  if (copyOf(state, id)) {
    const mail = state.ctx.mail;
    if (typeof mail.change !== 'function') fail(SAY.noMail);
    await mail.change(id, ws => team.withRepos(ws, parsed.repos));
    return;
  }
  const config = cfg(state);
  state.ctx.setConfig(parsed.repos.length ? team.withConfigRepos(config, id, parsed.repos) : team.withoutConfigRepos(config, id));
}

function copyLine(state, id) {
  if (state.ctx.SMOKE) fail(team.SAY.smoke);
  const shown = state.prompts.get(id) || fail(team.SAY.noLine);
  try { state.d.copy(shown.line); } catch (e) { fail(SAY.copyFailed(why(e))); }
}

function addWorkspace(state) {
  const made = team.newWorkspace(cfg(state), state.newName);
  if (!made.ok) fail(made.why);
  state.ctx.setConfig(made.config);
  state.newName = '';
}

// ---------- the rows ----------

function viewOf(state, w, many) {
  const id = w.id;
  const copy = copyOf(state, id);
  const looked = state.looks.get(id) || null;
  const covort = covortOf(state, id);
  const repos = copy ? team.reposOf(copy.workspace) : list(w.repos);
  const target = team.targetOf({ id, remote: w.remote, repos: list(w.repos) });
  const people = team.peopleOf(copy ? copy.workspace : null, looked);
  return {
    id, title: titleOf(state, id), many, smoke: Boolean(state.ctx.SMOKE), noGh: !ghPath(state), connected: Boolean(copy), reposText: repos.join(', '),
    target: target.ok ? target.repo : '', targetWhy: target.ok ? '' : target.why, covort, repos, give: state.give.get(id) || {}, who: state.who.get(id) || '', admin: looked ? looked.admin : null,
    me: looked ? looked.me : '', prompt: state.prompts.get(id) || null, people, githubToo: team.alsoOnGithub(people, looked), org: covort.split('/')[0],
    armed: state.armed && state.armed.id === id ? state.armed : null, now: state.d.now(),
  };
}

function actsOf(state) {
  return Object.freeze({
    repos: (id, text) => setRepos(state, id, text),
    create: id => guarded(state, id, () => create(state, id)),
    who: (id, text) => { state.who.set(id, str(text).trim()); },
    give: (id, seg, on) => { state.give.set(id, { ...(state.give.get(id) || {}), [seg]: on === true }); },
    invite: id => guarded(state, id, () => invite(state, id)),
    copy: id => copyLine(state, id),
    remove: (id, login) => pressRemove(state, id, login),
    newName: text => { state.newName = str(text).trim(); },
    add: () => addWorkspace(state),
  });
}

// The workspace part's own rows of one workspace (ctx.mail.rows) with Code repos and Create put before its Connect. A row
// given again in a later call is drawn there only (lib/settings-model.js), so the workspace part's rows move here with
// ours. Without that door (an older workspace part), only ours.
function placed(state, w, many, before) {
  const mail = state.ctx.mail;
  const own = isObj(mail) && typeof mail.rows === 'function' ? list(mail.rows(w.id, many)).filter(isObj) : [];
  const at = own.findIndex(r => str(r.key).endsWith('.connect'));
  return at < 0 ? [...own, ...before] : [...own.slice(0, at), ...before, ...own.slice(at)];
}

// Two calls per workspace place (at most 20), so each workspace's rows stay together and no call passes the settings
// model's 40 rows: the workspace part's rows with Code repos and Create before Connect, then Invite, the line to send and
// the people. Then New workspace.
function addSettings(state) {
  const model = settingsModel.of(state.ctx);
  const act = actsOf(state);
  const at = (i, pick) => () => {
    const all = configured(state);
    return all[i] ? pick(team.slotParts(viewOf(state, all[i], all.length > 1), act), all[i], all.length > 1) : [];
  };
  for (let i = 0; i < team.MAX_WORKSPACES; i += 1) {
    model.addSection({ ...SECTION, say: SECTION_SAY, rows: at(i, (p, w, many) => placed(state, w, many, p.before)) });
    model.addSection({ ...SECTION, say: SECTION_SAY, rows: at(i, p => p.after) });
  }
  model.addSection({ ...SECTION, say: SECTION_SAY, rows: () => team.newRows({ newName: state.newName }, act) });
}

// After a main sync or Connect: the code repos typed before Connect are adopted, and GitHub is looked at again when
// the last look is 10 minutes old.
function onMain(state, e) {
  const id = isObj(e) ? str(e.space) : '';
  const w = entryOf(state, id);
  if (!w) return;
  // Typed code repos wait in config until workspace.json holds them: tried after every main sync while connected,
  // one action at a time, and a failure is told once.
  if (list(w.repos).length && !state.busy.has(id) && copyOf(state, id)) {
    guarded(state, id, () => adoptRepos(state, id)).catch(err => {
      const line = SAY.adopt(titleOf(state, id), why(err));
      if (state.told.has(line)) return;
      state.told.add(line);
      notice(state, line);
    });
  }
  look(state, id).catch(() => {});
}

function clipboardCopy(text) {
  const electron = require('electron');
  if (!electron || !electron.clipboard || typeof electron.clipboard.writeText !== 'function') throw new Error('there is no clipboard here');
  electron.clipboard.writeText(String(text));
}

/**
 * Starts the workspace team part: its rows in Settings > Workspace and a listener for workspace-main.
 * @param {object} ctx the shell context
 * @param {{findGh?: Function, run?: Function, env?: Function, now?: Function, sleep?: Function, copy?: Function,
 *   source?: Function, seed?: Function, makeGit?: Function, urlOf?: Function}} [deps] stand-ins for tests: where gh is,
 *   how a program runs, the environment, the clock, a wait, the clipboard, the branch and commit Covort runs, the seed,
 *   the git runner maker, and the address git uses for a Covort repo
 * @returns {{look: (id: string) => Promise<void>}}
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(str(ctx.dataDir))) throw new Error('The workspace team part needs the app\'s data folder.');
  const state = {
    ctx, d: null, gh: { at: 0, file: '' }, looks: new Map(), looking: new Set(), busy: new Set(), who: new Map(), give: new Map(), prompts: new Map(),
    armed: null, newName: '', source: null, unkept: new Map(), told: new Set(),
  };
  state.d = {
    findGh: github.findGh, run: gitSync.runProcess, env: () => process.env, now: Date.now, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    copy: clipboardCopy, source: () => readSource(state), seed: seedLib.seed, makeGit: gitSync.makeGit, urlOf: repo => `github.com/${repo}`,
    ...(isObj(deps) ? deps : {}),
  };
  addSettings(state);
  ctx.bus.on('workspace-main', e => onMain(state, e));
  return { look: id => look(state, str(id), true) };
}

module.exports = { start };
