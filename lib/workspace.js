'use strict';
// workspace.json on the private repo's main branch (formats.md "workspace.json and notes"): who is in the workspace,
// the gate its orbs ship by, and which commands count as checks in each project. It is changed only from Settings,
// by a pull, an edit, a commit and a push; a change that crosses a teammate's stops with a notice and leaves the file
// as the teammate left it. The shared rules every workspace orb reads are rules/shared.md on the same branch.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const configLib = require('./config');
const gitSync = require('./git-sync');
const mailbox = require('./mailbox');

const FILE = 'workspace.json';
const RULES_FILE = ['rules', 'shared.md'];
const FILE_BYTES = 256 * 1024;
const SHARED_CAP = 6000;
const BRANCH = 'main';
const GATES = Object.freeze(['checks', 'ask', 'owner']);
const OWN_RULES = Object.freeze(['checks', 'ask']);
const ID = /^[a-z0-9-]{1,40}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const LIMITS = Object.freeze({ name: 60, memberName: 40, members: 20, projects: 20, remotes: 10, remote: 500, commands: 20, command: 200 });
const INJECT = Object.freeze({ min: 200, max: 6000, fallback: 1500 });
const AUTHOR_EMAIL = 'aidinal@example.com';
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const has = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const unique = items => [...new Set(items)];
const noBom = text => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const oneLine = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max && !CONTROL.test(v);

// ---------- reading and checking ----------

function checkMembers(raw, problems) {
  const members = list(raw);
  if (!members.length || members.length > LIMITS.members) problems.push('The workspace needs its members, from 1 to 20 people.');
  const seen = new Set();
  return members.map(m => {
    const id = isObj(m) ? str(m.id) : '';
    if (!mailbox.PERSON.test(id) || seen.has(id)) problems.push('Each member needs an id of lowercase letters, digits and dashes, used once.');
    if (!isObj(m) || !oneLine(m.name, LIMITS.memberName)) problems.push(`Member ${id || 'without an id'} needs a name of at most 40 characters.`);
    if (!isObj(m) || !COLOR.test(str(m.color))) problems.push(`The color of ${id || 'a member'} must look like #8ccbff.`);
    seen.add(id);
    return isObj(m) ? { ...m, id, name: str(m.name).trim(), color: str(m.color).toLowerCase() } : {};
  });
}

function checkCommands(raw, problems) {
  const commands = list(raw);
  if (commands.length > LIMITS.commands || commands.some(c => !oneLine(c, LIMITS.command))) {
    problems.push('Each check command must be one line of at most 200 characters, and a project has at most 20.');
  }
  return unique(commands.filter(c => typeof c === 'string').map(c => c.trim()));
}

function checkProjects(raw, problems) {
  const projects = list(raw);
  if (raw !== undefined && !Array.isArray(raw)) problems.push('The projects must be a list.');
  if (projects.length > LIMITS.projects) problems.push('A workspace has at most 20 projects.');
  return projects.map(p => {
    if (!isObj(p) || !ID.test(str(p.id))) problems.push('Each project needs an id of lowercase letters, digits and dashes.');
    const remotes = list(isObj(p) ? p.remotes : []);
    if (remotes.length > LIMITS.remotes || remotes.some(r => !oneLine(r, LIMITS.remote))) problems.push('Each project remote must be one line, such as github.com/owner/repo.');
    const x = isObj(p) ? p : {};
    return { ...x, id: str(x.id), remotes: remotes.map(r => str(r).trim()), checks: checkCommands(x.checks, problems), selfChecking: checkCommands(x.selfChecking, problems) };
  });
}

function checkOwnerRules(raw, problems) {
  if (raw === undefined) return {};
  if (!isObj(raw)) { problems.push('The owner rules must be a group of person ids.'); return {}; }
  for (const [person, rule] of Object.entries(raw)) {
    if (!mailbox.PERSON.test(person) || !OWN_RULES.includes(rule)) problems.push(`${mailbox.PERSON.test(person) ? person : 'A person'}'s own rule must be checks or ask.`);
  }
  return { ...raw };
}

function checkTop(raw, problems) {
  if (raw.v !== 1) problems.push('workspace.json must be version 1.');
  if (!ID.test(str(raw.id))) problems.push('The workspace id must be lowercase letters, digits and dashes.');
  if (!oneLine(raw.name, LIMITS.name)) problems.push('The workspace needs a name of at most 60 characters.');
  // The spec's default: an orb ships when its checks pass.
  const gate = isObj(raw.shipping) && raw.shipping.gate !== undefined ? raw.shipping.gate : 'checks';
  if (!GATES.includes(gate)) problems.push('The ship gate must be checks, ask or owner.');
  const branch = isObj(raw.sync) && raw.sync.branch !== undefined ? str(raw.sync.branch) : 'mailbox';
  if (!gitSync.BRANCH.test(branch) || branch === BRANCH) problems.push('The sync branch is not a branch name git takes, other than main.');
  const maxChars = isObj(raw.inject) && raw.inject.maxChars !== undefined ? raw.inject.maxChars : INJECT.fallback;
  if (!Number.isInteger(maxChars) || maxChars < INJECT.min || maxChars > INJECT.max) problems.push('inject.maxChars must be a whole number from 200 to 6000.');
  if (raw.updatedBy !== undefined && raw.updatedBy !== '' && !mailbox.PERSON.test(str(raw.updatedBy))) problems.push('updatedBy must be a person id.');
  if (raw.updatedAt !== undefined && !(Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0)) problems.push('updatedAt must be a time in milliseconds.');
  return { gate, branch, maxChars };
}

/**
 * Checks a workspace.json and gives it with every known key in its place and the keys it does not know kept.
 * @param {object} raw
 * @returns {{ok: boolean, workspace: object|null, problems: string[]}}
 */
function validate(raw) {
  if (!isObj(raw)) return { ok: false, workspace: null, problems: ['workspace.json must be a group of fields.'] };
  const problems = [];
  const top = checkTop(raw, problems);
  const workspace = {
    v: 1, id: str(raw.id), name: str(raw.name).trim(), members: checkMembers(raw.members, problems), shipping: { ...(isObj(raw.shipping) ? raw.shipping : {}), gate: top.gate },
    ownerRules: checkOwnerRules(raw.ownerRules, problems), projects: checkProjects(raw.projects, problems), sync: { ...(isObj(raw.sync) ? raw.sync : {}), branch: top.branch },
    inject: { ...(isObj(raw.inject) ? raw.inject : {}), maxChars: top.maxChars }, updatedBy: str(raw.updatedBy), updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
  const later = Object.fromEntries(Object.entries(raw).filter(([k]) => !has(workspace, k)));
  const kept = unique(problems);
  return { ok: kept.length === 0, workspace: kept.length ? null : { ...workspace, ...later }, problems: kept };
}

function readSmallText(file) {
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > FILE_BYTES) throw new Error('too big');
  return noBom(fs.readFileSync(file, 'utf8'));
}

/**
 * The workspace.json in a copy of the private repo's main branch, checked.
 * @param {string} repoDir
 * @returns {{ok: boolean, workspace: object|null, why: string}}
 */
function readWorkspace(repoDir) {
  if (!path.isAbsolute(str(repoDir))) return { ok: false, workspace: null, why: 'The copy of the private repo needs a full folder path.' };
  let raw;
  try {
    raw = JSON.parse(readSmallText(path.join(repoDir, FILE)));
  } catch (e) {
    return { ok: false, workspace: null, why: e && e.code === 'ENOENT' ? 'The private repo has no workspace.json yet.' : 'The workspace.json in the private repo could not be read.' };
  }
  const v = validate(raw);
  return v.ok ? { ok: true, workspace: v.workspace, why: '' } : { ok: false, workspace: null, why: v.problems[0] };
}

/**
 * The gate a person's workspace orbs ship by: checks or ask. The owner gate takes each person's own rule, and anyone
 * without one, or any gate that is not known, asks. A person's own rule of ask holds under every gate (Join sets it,
 * security review M4), and their own checks never loosens an ask gate. mine is the rule kept on this computer (config's
 * ship), which a teammate's edit of workspace.json cannot loosen.
 * @param {object|null} ws
 * @param {string} person
 * @param {string} [mine] 'ask', 'checks' or ''
 * @returns {'checks'|'ask'}
 */
function gateFor(ws, person, mine = '') {
  const gate = isObj(ws) && isObj(ws.shipping) ? ws.shipping.gate : '';
  if (mine === 'ask' || (isObj(ws) && has(ws.ownerRules, person) && ws.ownerRules[person] === 'ask')) return 'ask';
  if (gate === 'checks') return 'checks';
  if (gate !== 'owner') return 'ask';
  return has(ws.ownerRules, person) && ws.ownerRules[person] === 'checks' ? 'checks' : 'ask';
}

const repoName = remote => str(remote).trim().replace(/\.git$/i, '').split(/[/:\\]/).filter(Boolean).pop() || '';

/**
 * The commands that count as checks, and those that check themselves, for one project (found by its id or the name
 * of one of its remotes). With no project named, the lists of the workspace's only project; when it lists more than
 * one, none, as one project's commands must never count in another's repo. A project the workspace does not list has
 * none either, so its orbs ask.
 * @param {object|null} ws
 * @param {string} [project]
 * @returns {{checks: string[], selfChecking: string[]}}
 */
function checksFor(ws, project = '') {
  const projects = isObj(ws) ? list(ws.projects).filter(isObj) : [];
  const key = str(project).trim().toLowerCase();
  const only = projects.length === 1 ? projects : [];
  const from = key ? projects.filter(p => str(p.id) === key || list(p.remotes).some(r => repoName(r).toLowerCase() === key)) : only;
  return {
    checks: unique(from.flatMap(p => list(p.checks).filter(c => typeof c === 'string'))),
    selfChecking: unique(from.flatMap(p => list(p.selfChecking).filter(c => typeof c === 'string'))),
  };
}

/**
 * The workspace's shared rules (rules/shared.md), cut at the cap on a line boundary; '' when there are none.
 * @param {string} repoDir the copy of the main branch
 * @param {number} [cap]
 * @returns {string}
 */
function rules(repoDir, cap = SHARED_CAP) {
  if (!path.isAbsolute(str(repoDir))) return '';
  let text;
  try { text = readSmallText(path.join(repoDir, ...RULES_FILE)).replace(/\r\n/g, '\n').trim(); } catch { return ''; }
  if (text.length <= cap) return text;
  const cut = text.slice(0, cap);
  const nl = cut.lastIndexOf('\n');
  return (nl > 0 ? cut.slice(0, nl) : cut).trimEnd();
}

const code = c => `\`${c}\``;
const joined = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0]);

/**
 * The ship sentence a workspace orb's rules file carries for its gate, naming the commands.
 * @param {{gate: string, owner: string, name: string, checks?: string[], selfChecking?: string[]}} o
 * @returns {string}
 */
function shipRule({ gate, owner, name, checks = [], selfChecking = [] }) {
  const who = str(owner).trim() || 'the owner';
  const space = str(name).trim() || 'this workspace';
  const repos = 'Follow each repo\'s own CLAUDE.md or AGENTS.md over anything else.';
  const run = list(checks).filter(c => typeof c === 'string' && c);
  const self = list(selfChecking).filter(c => typeof c === 'string' && c);
  if (gate !== 'checks' || (!run.length && !self.length)) return `In ${space}, nothing reaches production without ${who}'s Yes on that specific change. ${repos}`;
  const parts = [`In ${space}, a change may reach production without asking only after its checks pass on that exact commit${run.length ? `: ${joined(run.map(code))}` : ''}.`];
  if (self.length === 1) parts.push(`${code(self[0])} checks itself.`);
  if (self.length > 1) parts.push(`${joined(self.map(code))} each check themselves.`);
  parts.push(`Anything else waits for ${who}'s Yes.`, repos);
  return parts.join(' ');
}

/**
 * The members, or the two people Covort knows when the workspace names none.
 * @param {object|null} ws
 * @returns {{id: string, name: string, color: string}[]}
 */
function membersOf(ws) {
  const members = isObj(ws) ? list(ws.members).filter(m => isObj(m) && mailbox.PERSON.test(str(m.id))) : [];
  return members.length ? members : configLib.PEOPLE.map(p => ({ id: p.id, name: p.name, color: p.color }));
}

// ---------- changing it: pull, edit, commit, push ----------

const crossedSentence = name => `Someone else changed the ${name} settings at the same time, so your change was not saved. Make it again if it still matters.`;
const busySentence = name => `The ${name} settings changed twice while saving, so your change was not saved. Make it again in a moment.`;

class ChangeError extends Error {}

async function step(run, args, label, network = false) {
  const r = await run(args, network);
  if (r.code !== 0) throw new ChangeError(gitSync.explain(r, label));
  return r;
}

// Brings main up to date with the private repo: a fast-forward, or this computer's notes put on top.
async function pull(run, who, label) {
  await step(run, ['fetch', '-q', '--no-tags', 'origin'], label, true);
  const tracking = await run(['rev-parse', '-q', '--verify', `refs/remotes/origin/${BRANCH}`]);
  if (tracking.code !== 0) return;
  const s = gitSync.parseStatus((await step(run, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=no'], label)).stdout, 'nobody', 'people');
  if (s.behind === 0 && !s.unborn) return;
  if (s.ahead === 0 || s.unborn) { await step(run, ['merge', '-q', '--ff-only', `refs/remotes/origin/${BRANCH}`], label); return; }
  const r = await run([...who, 'rebase', '-q', '--autostash', `refs/remotes/origin/${BRANCH}`]);
  if (r.code === 0) return;
  await run(['rebase', '--abort']);
  throw new ChangeError(`The copy of the ${label} settings could not take in the newest ones, so nothing was saved.`);
}

// Main again, with nothing of a change that did not go through left in the files.
async function backToMain(run) {
  await run(['checkout', '-q', 'HEAD', '--', FILE]);
  await run(['checkout', '-q', BRANCH]);
}

function edited(current, edit, person, at) {
  let raw;
  try {
    raw = edit(structuredClone(current));
  } catch (e) {
    return { ok: false, why: `The change could not be made (${String((e && e.message) || e).replace(/[.\s]+$/, '')}).` };
  }
  const v = validate(isObj(raw) ? { ...raw, updatedBy: person, updatedAt: at } : raw);
  if (!v.ok) return { ok: false, why: v.problems[0] };
  const plain = ws => JSON.stringify({ ...ws, updatedBy: '', updatedAt: 0 });
  return plain(v.workspace) === plain(current) ? { ok: true, unchanged: true } : { ok: true, workspace: v.workspace };
}

// After a push the private repo turned down: did the teammate change workspace.json itself, or something else?
async function afterRejected(run, base, who, label) {
  await step(run, ['fetch', '-q', '--no-tags', 'origin'], label, true);
  const diff = await run(['diff', '--quiet', base, `refs/remotes/origin/${BRANCH}`, '--', FILE]);
  if (diff.code === 1) return 'crossed';
  if (diff.code !== 0) throw new ChangeError(gitSync.explain(diff, label));
  const r = await run([...who, 'rebase', '-q', `refs/remotes/origin/${BRANCH}`]);
  if (r.code !== 0) { await run(['rebase', '--abort']); return 'crossed'; }
  const again = await run(['push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`], true);
  if (again.code === 0) return 'pushed';
  if (gitSync.isBehind(again.stderr)) return 'busy';
  throw new ChangeError(gitSync.explain(again, label));
}

// The edited file committed on a detached HEAD and pushed, so main moves only once the private repo took it.
async function commitAndPush(run, repoDir, ws, who, label) {
  const base = str((await step(run, ['rev-parse', 'HEAD'], label)).stdout).trim();
  await step(run, ['checkout', '-q', '--detach'], label);
  atomic.writeTextAtomic(path.join(repoDir, FILE), `${JSON.stringify(ws, null, 2)}\n`);
  await step(run, ['add', '--', FILE], label);
  await step(run, [...who, 'commit', '-q', '-m', `Change the ${label} settings`, '--', FILE], label);
  const first = await run(['push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`], true);
  if (first.code !== 0 && !gitSync.isBehind(first.stderr)) throw new ChangeError(gitSync.explain(first, label));
  const outcome = first.code === 0 ? 'pushed' : await afterRejected(run, base, who, label);
  if (outcome !== 'pushed') return outcome;
  const made = str((await step(run, ['rev-parse', 'HEAD'], label)).stdout).trim();
  await step(run, ['checkout', '-q', BRANCH], label);
  await step(run, ['merge', '-q', '--ff-only', made], label);
  return 'pushed';
}

/**
 * Changes workspace.json the only way it changes: pull, edit, commit, push. A change that crosses a teammate's
 * change to the file leaves it as the teammate left it and adds one notice.
 * @param {string} repoDir the copy of the main branch
 * @param {(ws: object) => object} edit gets a copy and gives the new workspace
 * @param {string} person who changes it
 * @param {Function} git a runner from lib/git-sync.js makeGit
 * @param {{now?: Function, notice?: (line: string) => void, name?: string}} [opts]
 * @returns {Promise<{ok: boolean, workspace?: object, unchanged?: boolean, conflict?: boolean, why?: string}>}
 */
async function change(repoDir, edit, person, git, opts = {}) {
  const o = isObj(opts) ? opts : {};
  if (!path.isAbsolute(str(repoDir)) || typeof edit !== 'function' || typeof git !== 'function') return { ok: false, why: 'A settings change needs the copy, the change and a git runner.' };
  if (!mailbox.PERSON.test(str(person))) return { ok: false, why: 'A settings change needs the person who makes it.' };
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const run = (args, network = false) => git(args, { cwd: repoDir, network });
  let label = str(o.name).trim() || 'workspace';
  let who = ['-c', `user.name=${person}`, '-c', `user.email=${AUTHOR_EMAIL}`];
  try {
    await backToMain(run);
    await pull(run, who, label);
    const current = readWorkspace(repoDir);
    if (!current.ok) return { ok: false, why: current.why };
    label = str(o.name).trim() || current.workspace.name;
    const me = current.workspace.members.find(m => m.id === person);
    who = ['-c', `user.name=${me ? me.name : person}`, '-c', `user.email=${AUTHOR_EMAIL}`];
    const next = edited(current.workspace, edit, person, now());
    if (!next.ok || next.unchanged) return next.ok ? { ok: true, unchanged: true, workspace: current.workspace } : { ok: false, why: next.why };
    const outcome = await commitAndPush(run, repoDir, next.workspace, who, label);
    if (outcome === 'pushed') return { ok: true, workspace: next.workspace };
    await backToMain(run);
    await pull(run, who, label);
    const why = outcome === 'crossed' ? crossedSentence(label) : busySentence(label);
    if (outcome === 'crossed' && typeof o.notice === 'function') o.notice(why);
    return { ok: false, conflict: outcome === 'crossed', why };
  } catch (e) {
    await backToMain(run);
    return { ok: false, why: e instanceof ChangeError ? e.message : `Covort could not save the ${label} settings (${String((e && e.message) || e).replace(/[.\s]+$/, '')}).` };
  }
}

module.exports = { readWorkspace, validate, gateFor, checksFor, rules, shipRule, membersOf, change, FILE, GATES, SHARED_CAP };
