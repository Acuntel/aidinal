'use strict';
// Who is in a workspace and which repos they reach (WS brief decisions 2, 4, 6, 10, 11 and 12), as pure data: the code
// repos typed in Settings, the Covort repo Create aims at, the invites and members edits of workspace.json, the remove
// plan, the team's Claude Code files Create may put in claude/, a new workspace's config entry, and the Settings rows of
// the Workspace section that parts/44-workspace-team.js wires to its actions. The line the inviter sends is written by
// lib/join-guide.js (promptFor) only. Nothing here reads a file, runs a program or calls GitHub.
const github = require('./github');
const seedLib = require('./ws-seed');

const MAX_REPOS = seedLib.MAX_REPOS;
const MAX_INVITES = 20;
const MAX_PEOPLE = 10;
const MAX_WORKSPACES = 20;
const NAME_MAX = 60;
const ID_MAX = 40;
const REMOVE_ARM_MS = 10 * 1000;
const SEG = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const WS_ID = /^[a-z0-9-]{1,40}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// Front matter keys that make a Claude Code agent or skill run commands, start programs or skip permission prompts.
const RUNS_CODE = /^[ \t]*(?:hooks|permissionMode|permission-mode|allowed-tools|allowedTools|mcpServers|mcp-servers)[ \t]*:/m;
// The team's files Create may put in claude/: Markdown and text only, from the kit's agents, skills and ECC rules.
const TEAM_AREAS = Object.freeze([['agents/', 'claude/agents/'], ['skills/', 'claude/skills/'], ['rules/ecc/', 'claude/rules/ecc/']]);
const TEAM_FILE = /\.(?:md|txt)$/i;
const TEAM_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;
const NEVER_TEAM = /^(?:hooks|settings|scripts)$/i;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const lower = s => str(s).toLowerCase();
const shown = (v, max = 40) => str(v).replace(github.HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, max);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fullOf = r => `${r.owner}/${r.name}`;

/** Every sentence of the Workspace rows and actions: the copy of WS brief decisions 4, 6, 10 and 12. */
const SAY = Object.freeze({
  smoke: 'The self-check never calls GitHub.',
  noTarget: 'Type the code repos or the private repo first.',
  nameIt: id => `Name it ${id}${github.REPO_SUFFIX}, so teammates' Covort finds it.`,
  notRepo: text => `"${shown(text)}" is not a repo. Type each code repo as Owner/repo, with commas between.`,
  covortNotCode: repo => `${repo} is the private Covort repo of a workspace, not a code repo.`,
  tooMany: `A workspace lists at most ${MAX_REPOS} code repos.`,
  notConnected: name => `Connect ${name} first.`,
  public: repo => `${repo} is public, so Covort will not keep a workspace in it. Make it private on GitHub, or pick another name.`,
  holds: (repo, name) => `${repo} already holds the ${name} workspace.`,
  made: (repo, name) => `Covort made ${repo} and connected ${name}.`,
  there: (repo, name) => `${repo} was already there, so Covort connected ${name}.`,
  base: (org, repo, permission) => `Everyone in ${org} on GitHub can read ${repo}, as the organization gives its members ${permission} access to every repo. Set the base permission to No permission on GitHub to keep it to the people you invite.`,
  notOnGithub: name => `The private repo of ${name} is not on GitHub, so Covort cannot invite or remove anyone there.`,
  noWho: 'Type their GitHub username first.',
  notLogin: text => `"${shown(text)}" is not a GitHub username.`,
  self: name => `You are already in ${name}.`,
  cannotSee: repo => `Covort cannot see ${repo} on GitHub with your sign-in.`,
  pressAgain: login => `Press again to remove ${login}`,
  orgMember: (login, org) => `${login} is a member of ${org} on GitHub, so they can still read its repos. An owner of ${org} changes that on GitHub.`,
  noName: 'Type the new workspace\'s name first.',
  longName: `A workspace name is one line of at most ${NAME_MAX} characters.`,
  full: `Covort keeps at most ${MAX_WORKSPACES} workspaces.`,
  added: name => `Covort added the workspace ${name}. Type its code repos, then press Create.`,
  copied: 'The line is on the clipboard.',
  noLine: 'There is no line to copy yet. Send the invitations first.',
  invitesFull: `A workspace keeps at most ${MAX_INVITES} invitations. Remove someone first.`,
  unrecorded: (login, name, why) => `Covort gave ${login} access but could not record it in ${name} (${why}). Press Invite again to record it.`,
  kitStopped: max => `Covort read only the first ${max} files of the team kit.`,
  otherOwner: owner => `${owner} is not this workspace's owner.`,
  askRemove: (login, repo) => `Covort did not give ${login} access to ${repo}. Press again to remove them from it anyway.`,
  leftThere: (login, repo) => `Covort left ${login} in ${repo}, which is not this workspace's owner's. Remove them there on GitHub.`,
  notRecorded: (login, repo) => `Covort did not give ${login} access to ${repo}, so Remove asks first. Press Remove twice.`,
  unkept: (login, why) => `Covort gave ${login} access but could not keep a record of it on this computer (${why}). Until it can, Remove takes it back only while Covort runs.`,
  notAdminSkip: repo => `Covort did not give access to ${repo}, as you are not an admin of it on GitHub.`,
});

// ---------- keys ----------

/**
 * A workspace id as a Settings key segment, the way parts/40-sync.js names it.
 * @param {string} id
 * @returns {string}
 */
const keyId = id => `${/^[a-z]/.test(id) ? '' : 'w'}${id.replace(/-/g, '_')}`;

/**
 * Each code repo's key segment: its name with - and . as _, or r<n> (its place, from 1) when that is not a key
 * segment or is taken.
 * @param {string[]} repos Owner/repo
 * @returns {Map<string, string>} lowercase owner/repo to its segment
 */
function repoSegs(repos) {
  const out = new Map();
  const taken = new Set();
  list(repos).forEach((repo, i) => {
    const r = github.parseRepo(repo);
    if (!r || out.has(lower(fullOf(r)))) return;
    const plain = r.name.replace(/[-.]/g, '_');
    let seg = SEG.test(plain) && !taken.has(plain) ? plain : `r${i + 1}`;
    for (let n = i + 1; taken.has(seg); n += 1) seg = `r${n}`;
    taken.add(seg);
    out.set(lower(fullOf(r)), seg);
  });
  return out;
}

/** A GitHub login as a key segment: u and the login with - as _. */
const loginSeg = login => `u${str(login).replace(/-/g, '_')}`;
/** A member with no GitHub login as a key segment: m and the person id with - as _. */
const memberSeg = id => `m${str(id).replace(/-/g, '_')}`;

// ---------- the code repos ----------

/**
 * The code repos typed in Settings: Owner/repo (or any form github.parseRepo reads), with commas or spaces between,
 * each once, at most 10, and never a Covort repo.
 * @param {string} text
 * @returns {{ok: true, repos: string[]}|{ok: false, why: string}}
 */
function parseRepos(text) {
  const words = str(text).split(/[,\s]+/).filter(Boolean);
  const repos = [];
  for (const word of words) {
    const r = github.parseRepo(word);
    if (!r) return { ok: false, why: SAY.notRepo(word) };
    if (lower(r.name).endsWith(github.REPO_SUFFIX)) return { ok: false, why: SAY.covortNotCode(fullOf(r)) };
    if (!repos.some(x => lower(x) === lower(fullOf(r)))) repos.push(fullOf(r));
  }
  return repos.length > MAX_REPOS ? { ok: false, why: SAY.tooMany } : { ok: true, repos };
}

/**
 * The GitHub code repos a workspace.json lists, as Owner/repo, in its order: the first github.com remote of each project.
 * @param {object|null} ws
 * @returns {string[]}
 */
function reposOf(ws) {
  const projects = isObj(ws) ? list(ws.projects).filter(isObj) : [];
  return projects.map(p => list(p.remotes).map(r => github.parseRepo(r)).find(Boolean)).filter(Boolean).map(fullOf);
}

/**
 * Two lists of Owner/repo as one, each repo once (case aside), the first spelling kept, at most 10.
 * @param {string[]} a
 * @param {string[]} b
 * @returns {string[]}
 */
function unionRepos(a, b) {
  const out = [];
  for (const repo of [...list(a), ...list(b)]) if (typeof repo === 'string' && !out.some(x => lower(x) === lower(repo))) out.push(repo);
  return out.slice(0, MAX_REPOS);
}

/**
 * A workspace.json with its GitHub projects set to the code repos (ws-seed's projectsFor: checks kept, unlisted
 * GitHub projects dropped, other projects never touched). The input is not changed.
 * @param {object} ws
 * @param {string[]} repos
 * @returns {object}
 */
const withRepos = (ws, repos) => ({ ...ws, projects: seedLib.projectsFor(repos, list(ws.projects)) });

/**
 * The Covort repo Create makes or connects: the typed Private repo when it is a github.com address (named <id>-covort),
 * else <owner of the first code repo>/<id>-covort.
 * @param {{id: string, remote?: string, repos?: string[]}} o
 * @returns {{ok: true, owner: string, name: string, repo: string, derived: boolean}|{ok: false, why: string}}
 */
function targetOf({ id, remote = '', repos = [] } = {}) {
  const wanted = `${str(id)}${github.REPO_SUFFIX}`;
  const typed = /github\.com/i.test(str(remote)) ? github.parseRepo(remote) : null;
  if (typed) {
    return lower(typed.name) === wanted ? { ok: true, owner: typed.owner, name: typed.name, repo: fullOf(typed), derived: false } : { ok: false, why: SAY.nameIt(id) };
  }
  const first = github.parseRepo(list(repos)[0]);
  if (!first || !github.isRepoName(wanted)) return { ok: false, why: SAY.noTarget };
  return { ok: true, owner: first.owner, name: wanted, repo: `${first.owner}/${wanted}`, derived: true };
}

// ---------- which code repos Invite gives ----------

const ownerOfRepo = repo => lower(str(repo).split('/')[0]);

/**
 * True when a code repo has the Covort repo's owner (case aside). Anyone in a workspace can list code repos in its
 * workspace.json, so only those are given by default.
 * @param {string} repo Owner/repo
 * @param {string} covort the Covort repo, Owner/repo
 * @returns {boolean}
 */
const sameOwner = (repo, covort) => Boolean(ownerOfRepo(covort)) && ownerOfRepo(repo) === ownerOfRepo(covort);

// A code repo's toggle: on unless turned off for the Covort repo's owner, off unless turned on for any other owner.
const isOn = (give, seg, same) => (same ? give[seg] !== false : give[seg] === true);

/**
 * The code repos Invite gives, in the order listed: those of the Covort repo's owner unless turned off, and those of
 * another owner only when turned on.
 * @param {string[]} repos Owner/repo
 * @param {string} covort the Covort repo, Owner/repo
 * @param {Object<string, boolean>} give each repo's toggle by its key segment, as the person set it
 * @returns {string[]}
 */
function chosenRepos(repos, covort, give) {
  const segs = repoSegs(repos);
  const set = isObj(give) ? give : {};
  return list(repos).filter(r => segs.has(lower(r)) && isOn(set, segs.get(lower(r)), sameOwner(r, covort)));
}

// ---------- workspace.json: invites and members ----------

const checkLogin = login => {
  if (!github.LOGIN.test(str(login))) throw new Error(SAY.notLogin(login));
  return login;
};

/**
 * The invites of a workspace.json that read as invites: a login, who invited, when, and the repos Covort granted.
 * @param {object|null} ws
 * @returns {{github: string, by: string, at: number, granted: string[]}[]}
 */
function invitesOf(ws) {
  return (isObj(ws) ? list(ws.invites) : []).filter(i => isObj(i) && github.LOGIN.test(str(i.github)))
    .map(i => ({ ...i, granted: list(i.granted).filter(r => github.parseRepo(r)) }));
}

/**
 * A workspace.json with one invite added, or the one for that login updated: the repos granted before are kept with
 * the new ones. At most 20, the oldest dropped first. The input is not changed.
 * @param {object} ws
 * @param {{github: string, by: string, at: number, granted: string[]}} entry
 * @returns {object}
 */
function withInvite(ws, entry) {
  const login = checkLogin(entry.github);
  const invites = invitesOf(ws);
  const had = invites.find(i => lower(i.github) === lower(login));
  const granted = [...(had ? had.granted : []), ...list(entry.granted)].filter(r => github.parseRepo(r))
    .filter((r, i, all) => all.findIndex(x => lower(x) === lower(r)) === i);
  const updated = { github: login, by: str(entry.by), at: Number(entry.at) || 0, granted };
  const kept = had ? invites.map(i => (i === had ? updated : i)) : [...invites, updated];
  return { ...ws, invites: kept.slice(-MAX_INVITES) };
}

/**
 * A workspace.json without the member whose GitHub login it is (and their own rule) and without their invite. Their
 * people/ folder and mailbox history are not in workspace.json and stay. Repos a Remove could not take back stay in
 * their invite (keep), so pressing Remove again still takes them. The input is not changed.
 * @param {object} ws
 * @param {string} login
 * @param {{keep?: string[]}} [o]
 * @returns {object}
 */
function withoutPerson(ws, login, { keep = [] } = {}) {
  const gone = list(ws.members).filter(m => isObj(m) && lower(m.github) === lower(login)).map(m => m.id);
  const rules = isObj(ws.ownerRules) ? Object.fromEntries(Object.entries(ws.ownerRules).filter(([id]) => !gone.includes(id))) : ws.ownerRules;
  const kept = list(keep).filter(r => github.parseRepo(r));
  const invites = invitesOf(ws).flatMap(i => (lower(i.github) !== lower(login) ? [i] : kept.length ? [{ ...i, granted: kept }] : []));
  return { ...ws, members: list(ws.members).filter(m => !(isObj(m) && gone.includes(m.id))), ...(rules === undefined ? {} : { ownerRules: rules }), invites };
}

/**
 * What Remove takes back, from this computer's own ledger of what Covort gave that login (lib/ws-grants.js), never
 * from workspace.json, which anyone in the workspace can edit: whether Covort added them to the Covort repo, and the
 * code repos it gave them that have the Covort repo's owner, and those of another owner, which Remove leaves.
 * @param {string[]} granted the repos the ledger says Covort gave, Owner/repo
 * @param {string} covort the Covort repo, Owner/repo
 * @returns {{covort: boolean, codeRepos: string[], elsewhere: string[]}}
 */
function removePlan(granted, covort) {
  const repos = unionRepos(list(granted).filter(r => typeof r === 'string' && github.parseRepo(r)), []);
  const code = repos.filter(r => lower(r) !== lower(covort));
  return { covort: repos.some(r => lower(r) === lower(covort)), codeRepos: code.filter(r => sameOwner(r, covort)), elsewhere: code.filter(r => !sameOwner(r, covort)) };
}

// ---------- the notices ----------

const failures = results => list(results).filter(r => isObj(r) && !r.ok).map(r => str(r.why)).filter(Boolean);
const codeOf = (results, covort) => list(results).filter(r => isObj(r) && lower(r.repo) !== lower(covort));

/**
 * The notice after Invite: whom GitHub emailed, or that no invitation went out because they had access already, then
 * one sentence per repo that failed.
 * @param {{login: string, covort: string, ownerType?: string, results: object[]}} o results: one per repo, the Covort
 *   repo's first, as github.grant gives them with repo added
 * @returns {string}
 */
function inviteNotice({ login, covort, ownerType = '', results = [] }) {
  const any = list(results).some(r => isObj(r) && r.ok && (r.invited || r.pending));
  const owner = str(covort).split('/')[0];
  const code = codeOf(results, covort).filter(r => r.ok && (r.granted || r.invited || r.pending)).length;
  const head = any
    ? `Covort invited ${login} to ${covort} and ${plural(code, 'code repo', 'code repos')}. GitHub emails them the invitations.`
    : `${login} already has access to ${covort}${ownerType === 'Organization' ? ` through ${owner}` : ''} on GitHub, so GitHub sent no invitation. Send them the message below.`;
  return [head, ...failures(results)].join(' ');
}

/**
 * The notice after Remove: the code repos taken, then one sentence per repo that failed.
 * @param {{login: string, covort: string, results: object[]}} o
 * @returns {string}
 */
function removeNotice({ login, covort, results = [] }) {
  const code = codeOf(results, covort).filter(r => r.ok).length;
  return [`Covort removed ${login} from ${covort} and ${plural(code, 'code repo', 'code repos')}.`, ...failures(results)].join(' ');
}

// ---------- the team files ----------

/**
 * Where a file of the team kit goes in the Covort repo, or '' when it stays out: only .md and .txt files under the
 * kit's agents/, skills/ and rules/ecc/, as plain names joined by / (at most five deep in the repo), never a dot name,
 * a device name, or anything in a hooks, settings or scripts folder.
 * @param {string} rel the file's path in the kit, with / between names
 * @returns {string}
 */
function teamRel(rel) {
  const r = str(rel);
  const area = TEAM_AREAS.find(([from]) => r.startsWith(from));
  if (!area || !TEAM_FILE.test(r)) return '';
  const out = `${area[1]}${r.slice(area[0].length)}`;
  const names = out.split('/');
  if (!TEAM_PATH.test(out) || names.some(n => DEVICE.test(n) || NEVER_TEAM.test(n))) return '';
  return out;
}

/**
 * True when a team file's text may go in claude/: it has no front matter, or front matter with no key that runs
 * commands, starts a program or skips permission prompts (hooks, permissionMode, allowed-tools, mcpServers).
 * @param {string} text
 * @returns {boolean}
 */
function teamTextOk(text) {
  const t = str(text).replace(/^\ufeff/, '');
  if (!/^---[ \t]*\r?\n/.test(t)) return true;
  const end = t.slice(3).search(/\r?\n---[ \t]*(?:\r?\n|$)/);
  const front = end < 0 ? t : t.slice(0, end + 3);
  return !RUNS_CODE.test(front);
}

/**
 * A list cut into lists of at most size, in order.
 * @param {Array} items
 * @param {number} size
 * @returns {Array[]}
 */
function batches(items, size) {
  const all = list(items);
  return Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
}

// ---------- the config entry ----------

const idFrom = name => lower(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, ID_MAX).replace(/-+$/, '') || 'workspace';

function freeId(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const tail = `-${n}`;
    const id = `${base.slice(0, ID_MAX - tail.length).replace(/-+$/, '')}${tail}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * The config with a new workspace entry: an unused id from its name, the name, no private repo yet, the defaults.
 * @param {object} config
 * @param {string} name
 * @returns {{ok: true, config: object, id: string, name: string}|{ok: false, why: string}}
 */
function newWorkspace(config, name) {
  const text = str(name).trim();
  if (!text) return { ok: false, why: SAY.noName };
  if (text.length > NAME_MAX || CONTROL.test(text)) return { ok: false, why: SAY.longName };
  const spaces = list(isObj(config) ? config.workspaces : []);
  if (spaces.length >= MAX_WORKSPACES) return { ok: false, why: SAY.full };
  const id = freeId(idFrom(text), new Set(spaces.map(w => (isObj(w) ? w.id : ''))));
  const entry = { id, name: text, remote: '', branch: 'mailbox', show: 'everyone', sync: true };
  return { ok: true, config: { ...config, workspaces: [...spaces, entry] }, id, name: text };
}

const withEntry = (config, id, fn) => ({ ...config, workspaces: list(config.workspaces).map(w => (isObj(w) && w.id === id ? fn(w) : w)) });

/**
 * The config with a workspace's typed code repos kept, for before it is connected.
 * @param {object} config
 * @param {string} id
 * @param {string[]} repos
 * @returns {object}
 */
const withConfigRepos = (config, id, repos) => withEntry(config, id, w => ({ ...w, repos: [...list(repos)] }));

/**
 * The config with a workspace's typed code repos cleared, once workspace.json holds them.
 * @param {object} config
 * @param {string} id
 * @returns {object}
 */
const withoutConfigRepos = (config, id) => withEntry(config, id, w => Object.fromEntries(Object.entries(w).filter(([k]) => k !== 'repos')));

/**
 * The config with a workspace made the person's own by Create: its remote set when Create derived one, and joined
 * dropped, so the context files waiting for it on this computer may go into it.
 * @param {object} config
 * @param {string} id
 * @param {string} remote the derived remote, or '' to keep the one there
 * @returns {object}
 */
const ownEntry = (config, id, remote) => withEntry(config, id, w => ({ ...Object.fromEntries(Object.entries(w).filter(([k]) => k !== 'joined')), ...(remote ? { remote } : {}) }));

// ---------- the people ----------

/**
 * The people a workspace shows: its members (with their GitHub login when they have one), then those invited who have
 * not joined, from workspace.json's invites and the last look at the Covort repo's pending invitations; at most 10.
 * @param {object|null} ws
 * @param {{pending?: string[]}|null} look
 * @returns {{seg: string, login: string, name: string, color: string, joined: boolean}[]}
 */
function peopleOf(ws, look) {
  const members = (isObj(ws) ? list(ws.members) : []).filter(m => isObj(m) && str(m.id)).map(m => {
    const login = github.LOGIN.test(str(m.github)) ? m.github : '';
    return { seg: login ? loginSeg(login) : memberSeg(m.id), login, name: shown(m.name) || login || m.id, color: str(m.color), joined: true };
  });
  const known = new Set(members.map(p => lower(p.login)).filter(Boolean));
  const waiting = [...invitesOf(ws).map(i => i.github), ...list(isObj(look) ? look.pending : [])].filter(l => github.LOGIN.test(str(l)));
  const invited = [];
  for (const login of waiting) {
    if (known.has(lower(login))) continue;
    known.add(lower(login));
    invited.push({ seg: loginSeg(login), login, name: login, color: '', joined: false });
  }
  return [...members, ...invited].slice(0, MAX_PEOPLE);
}

/**
 * Who can read an organization's Covort repo on GitHub without being one of its people: the last look's collaborators
 * that no person shown is. None for a repo in a person's own account.
 * @param {object[]} people from peopleOf
 * @param {{collaborators?: string[], ownerType?: string}|null} look
 * @returns {string[]}
 */
function alsoOnGithub(people, look) {
  if (!isObj(look) || look.ownerType !== 'Organization') return [];
  const known = new Set(list(people).map(p => lower(p.login)).filter(Boolean));
  return list(look.collaborators).filter(l => github.LOGIN.test(str(l)) && !known.has(lower(l)));
}

// ---------- the rows ----------

// One row's disabled state and its sentence.
const off = note => (note ? { disabled: true, note } : { disabled: false });

function createRow(v, k, label, act) {
  const target = str(v.target);
  const note = v.smoke ? SAY.smoke : v.noGh ? github.sentences.noGh('Create') : !target ? str(v.targetWhy) || SAY.noTarget : '';
  const what = target || `${v.id}${github.REPO_SUFFIX}`;
  return {
    key: `${k}.create`, label: label('Private repo for Covort'), kind: 'button', value: 'Create', ...off(note), run: () => act.create(v.id),
    say: `Makes ${what} as a private repo with your GitHub sign-in when it is not there yet, puts Covort's files in it and connects it. It holds the context, notes and mailbox, never code.`,
  };
}

// Why Invite cannot run now, or ''.
function inviteBlock(v) {
  if (v.smoke) return SAY.smoke;
  if (v.noGh) return github.sentences.noGh('Invite');
  if (!v.covort) return SAY.notOnGithub(v.title);
  return v.admin === false ? github.sentences.notAdmin(v.covort, v.covort.split('/')[0]) : '';
}

function inviteRows(v, k, label, act) {
  const segs = repoSegs(v.repos);
  const give = isObj(v.give) ? v.give : {};
  const block = inviteBlock(v);
  const toggles = list(v.repos).map(repo => {
    const seg = segs.get(lower(repo));
    const same = sameOwner(repo, v.covort);
    return seg ? { key: `${k}.give.${seg}`, label: label(`Also give them ${repo}`), kind: 'toggle', value: isOn(give, seg, same), run: on => act.give(v.id, seg, on),
      ...(same ? {} : { say: SAY.otherOwner(str(repo).split('/')[0]) }) } : null;
  }).filter(Boolean);
  return [
    { key: `${k}.inviteWho`, label: label('Invite'), kind: 'text', value: str(v.who), placeholder: 'GitHub username', run: text => act.who(v.id, text),
      say: `They get access to ${v.covort || 'the private repo'} and to the code repos left on below, and Covort gives you one line to send them.` },
    ...toggles,
    { key: `${k}.invite`, label: label('Send the invitations'), kind: 'button', value: 'Invite', ...off(block), run: () => act.invite(v.id) },
  ];
}

function promptRows(v, k, label, act) {
  if (!isObj(v.prompt) || !str(v.prompt.line)) return [];
  return [
    { key: `${k}.joinPrompt`, label: label(`Send this to ${v.prompt.login}`), kind: 'shown', value: v.prompt.line,
      say: 'They paste it into Claude Code on their computer. It installs or updates Covort, offers the team\'s agents and skills, and asks them to press Join in Covort.' },
    { key: `${k}.copyPrompt`, label: label('Copy the line'), kind: 'button', value: 'Copy', ...off(v.smoke ? SAY.smoke : ''), run: () => act.copy(v.id) },
  ];
}

function peopleRows(v, k, label, act) {
  const armed = isObj(v.armed) && Number(v.armed.until) > Number(v.now) ? lower(v.armed.login) : '';
  const ask = armed && v.armed.ask === true;
  return list(v.people).flatMap(p => {
    const person = { key: `${k}.person.${p.seg}`, label: label(p.name), kind: 'shown', value: p.joined ? `In ${v.title}.` : 'Invited, not joined yet.', ...(p.color ? { dot: p.color } : {}) };
    const mayRemove = v.admin === true && p.login && lower(p.login) !== lower(v.me) && !v.smoke;
    if (!mayRemove) return [person];
    const remove = { key: `${k}.remove.${loginSeg(p.login)}`, label: label(`Remove ${p.name}`), kind: 'button',
      value: armed === lower(p.login) ? SAY.pressAgain(p.login) : 'Remove', run: () => act.remove(v.id, p.login),
      ...(ask && armed === lower(p.login) ? { note: SAY.askRemove(p.login, v.covort) } : {}) };
    return [person, remove];
  });
}

/**
 * The Workspace rows of one configured workspace in two parts: before the workspace part's Connect, Code repos, and
 * Create while it is not connected; after its rows, once it is, Invite with a toggle per code repo, the line to send
 * with Copy, the people with Remove and Also on GitHub. A row never waits for GitHub: view holds what is known now.
 * @param {object} v the view: {id, title, many, smoke, noGh, connected, reposText, target, targetWhy, covort, repos, give, who,
 *   admin (true, false or null when not looked yet), me (my login), prompt {login, line}, people, githubToo, org,
 *   armed {login, until}, now}
 * @param {object} act the actions the rows run: repos, create, who, give, invite, copy, remove
 * @returns {{before: object[], after: object[]}}
 */
function slotParts(v, act) {
  const k = `workspace.${keyId(v.id)}`;
  const label = text => (v.many ? `${text} (${v.title})` : text);
  const repos = { key: `${k}.repos`, label: label('Code repos'), kind: 'text', value: str(v.reposText), placeholder: 'Restomo/restomo, Restomo/restomo-ios',
    say: 'The repos orbs work in, as Owner/repo with commas between. Invites can give access to them too.', run: text => act.repos(v.id, text) };
  if (!v.connected) return { before: [repos, createRow(v, k, label, act)], after: [] };
  const too = list(v.githubToo);
  const also = too.length ? [{ key: `${k}.githubToo`, label: label('Also on GitHub'), kind: 'shown', value: `${too.join(', ')} can read ${v.covort} through ${v.org}.` }] : [];
  return { before: [repos], after: [...inviteRows(v, k, label, act), ...promptRows(v, k, label, act), ...peopleRows(v, k, label, act), ...also] };
}

/**
 * The Workspace rows of one configured workspace, as slotParts gives them, in one list.
 * @param {object} v the view, as slotParts takes it
 * @param {object} act the actions the rows run
 * @returns {object[]}
 */
function slotRows(v, act) {
  const { before, after } = slotParts(v, act);
  return [...before, ...after];
}

/**
 * The New workspace rows: its name, and Add.
 * @param {{newName?: string}} v
 * @param {{newName: Function, add: Function}} act
 * @returns {object[]}
 */
function newRows(v, act) {
  return [
    { key: 'workspace.new', label: 'New workspace', kind: 'text', value: str(v.newName), placeholder: 'Its name, such as Restomo', run: text => act.newName(text),
      say: 'A workspace is a project you share. Covort keeps its context, notes and mailbox in a private repo of its own, never in the code repos.' },
    { key: 'workspace.add', label: 'Add it', kind: 'button', value: 'Add', run: () => act.add() },
  ];
}

module.exports = {
  SAY, keyId, repoSegs, loginSeg, memberSeg, parseRepos, reposOf, unionRepos, withRepos, targetOf, sameOwner, chosenRepos, invitesOf, withInvite, withoutPerson, removePlan,
  inviteNotice, removeNotice, teamRel, teamTextOk, batches, shown, newWorkspace, withConfigRepos, withoutConfigRepos, peopleOf, alsoOnGithub, slotParts, slotRows, newRows, ownEntry,
  MAX_WORKSPACES, MAX_REPOS, MAX_INVITES, REMOVE_ARM_MS, WS_ID,
};
