'use strict';
// The pure half of Join (WS brief decision 9, and the trust rules of 2026-12-18 14:20): the Needs you line a Covort
// repo becomes, the refusals checked before anything changes, the config entry Join sets (and puts back when Connect
// fails), the member it adds to workspace.json once, the code repos' invitations it may accept, and the notices of a
// Join. The line always names who invited (by GitHub login when GitHub vouches for one) and which account owns the
// repo, so the person can check both before pressing Join. Nothing here calls GitHub, git or the disk.
const github = require('./github');
const guide = require('./join-guide');
const mailbox = require('./mailbox');

const WS_ID = /^[a-z0-9-]{1,40}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOR = '#8ccbff';
const WORKSPACES_MAX = 20;
const MEMBERS_MAX = 20;
const NAME_MAX = 60;
const PERSON_MAX = 40;
const TEXT_MAX = 140;
const DETAIL_MAX = 600;
const CHECK_MAX = 60;
const CHECKS_WORDS_MAX = 200;
const AGAIN = /press Join again/i;
/** The dedupe of each kind of line Join adds, before the repo. */
const DEDUPE = Object.freeze({ join: 'join|', joining: 'joining|', result: 'joined|' });

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const lower = v => str(v).toLowerCase();
const upperFirst = s => (s ? `${s[0].toUpperCase()}${s.slice(1)}` : s);
const cut = (s, max) => (s.length > max ? s.slice(0, max).trimEnd() : s);
// Words from workspace.json or GitHub made safe to show: hidden characters gone, one line, cut.
const shown = (v, max) => cut(str(v).replace(github.HIDDEN, '').replace(/\s+/g, ' ').trim(), max);
const keyOf = text => {
  const r = github.parseRepo(text);
  return r ? lower(`${r.owner}/${r.name}`) : '';
};

/** Every sentence a Join can end with, plain and whole. */
const SAY = Object.freeze({
  noPerson: 'Covort does not know who you are on this computer yet. Choose it in Settings > Account, then press Join again.',
  otherRemote: (name, other) => `This computer already connects ${name} to ${other}. Change its private repo in Settings first.`,
  otherId: (repo, id) => `This computer already connects ${repo} as another workspace, ${id}. Remove that one in Settings first.`,
  memberTaken: (name, id) => `${name} already has a member called ${id}. Change who you are in Settings > Account first.`,
  membersFull: name => `${name} already has 20 members, so Covort cannot add you.`,
  tooMany: `This computer already has ${WORKSPACES_MAX} workspaces, so Covort cannot add another. Remove one in Settings first.`,
  notRepo: 'That is not a Covort repo on GitHub, so Covort did not join it.',
  gone: (repo, who) => `The invitation to ${repo} has expired or was taken back, so your GitHub account cannot reach it. Ask ${who} to invite you again.`,
  noWorkspace: (repo, who) => `${repo} has no Covort workspace yet. Ask ${who} to press Create in Covort.`,
  unreadable: repo => `${repo} has a workspace.json Covort cannot read, so Covort did not join it.`,
  isPublic: repo => `${repo} is public, so Covort will not keep a workspace in it.`,
  update: 'Update Covort: this one cannot connect workspaces from Needs you.',
  codeInvite: (repo, why) => `Covort could not accept the invitation to ${repo} (${why}).`,
  outside: (repo, owner) => `The invitation to ${repo} waits on GitHub, as that repo is outside ${owner}. Accept it there only if you expected it.`,
  held: 'Context files waiting for it on this computer stay on this computer: Covort never moves them into a workspace you joined.',
  checking: 'Covort is still checking this invitation with GitHub. Press Join again in a minute.',
  member: (name, said) => `Covort could not add you to the members of ${name}. ${str(said).trim().replace(/[.\s]*$/, '.')}`,
  smoke: 'The self-check never calls GitHub.',
  again: 'Press Join again when it shows.',
});

// ---------- who invited, and the line ----------

/**
 * The workspace's name: from its workspace.json once read, else from the repo name.
 * @param {object|null} ws a checked workspace.json
 * @param {{name?: string}} cand
 * @returns {string}
 */
const spaceName = (ws, cand) => shown(isObj(ws) ? ws.name : '', NAME_MAX) || shown(isObj(cand) ? cand.name : '', NAME_MAX) || 'a workspace';

/**
 * Who invited this login. Only a pending invitation's inviter is GitHub's own word, so only it gives a login, shown as
 * "GitHub user <login>". Anyone in a workspace can edit its workspace.json, so from there (the member invites[].by
 * names for this login, else its first member) only a name is taken, never a login GitHub would seem to vouch for.
 * mine only when that member has your person id and your GitHub login.
 * @param {{invitation?: object|null}} cand
 * @param {object|null} ws
 * @param {{id?: string, login?: string}} me
 * @returns {{login: string, name: string, mine: boolean}}
 */
function whoInvited(cand, ws, me) {
  const inv = isObj(cand) && isObj(cand.invitation) && isObj(cand.invitation.inviter) ? cand.invitation.inviter : null;
  if (inv && (github.LOGIN.test(str(inv.login)) || str(inv.name))) return { login: github.LOGIN.test(str(inv.login)) ? inv.login : '', name: shown(inv.name, PERSON_MAX), mine: false };
  const members = isObj(ws) ? list(ws.members).filter(isObj) : [];
  const login = lower(isObj(me) ? me.login : '');
  const invite = isObj(ws) && login ? list(ws.invites).find(i => isObj(i) && lower(i.github) === login) : null;
  const member = (invite && members.find(m => m.id === invite.by)) || members[0];
  if (!member) return { login: '', name: '', mine: false };
  const mine = Boolean(isObj(me) && str(me.id) && member.id === me.id && login && lower(member.github) === login);
  return { login: '', name: shown(member.name, PERSON_MAX), mine };
}

/**
 * The words that name whoever invited, mid-sentence.
 * @param {{login?: string, name?: string}} who
 * @returns {string}
 */
function whoWords(who) {
  const w = isObj(who) ? who : {};
  if (github.LOGIN.test(str(w.login))) return `GitHub user ${w.login}`;
  return upperFirst(guide.plainName(w.name, PERSON_MAX)) || 'whoever invited you';
}

// The check commands a workspace.json lists, each once, made safe to show (anyone in the workspace can write them).
function checksOf(ws) {
  const projects = isObj(ws) ? list(ws.projects).filter(isObj) : [];
  const all = projects.flatMap(p => [...list(p.checks), ...list(p.selfChecking)]).map(c => shown(c, CHECK_MAX)).filter(Boolean);
  return [...new Set(all)];
}

// "<lead> a, b, c." with as many checks as fit in 200 characters and "and <n> more" for the rest; "It lists no checks."
function checksWords(ws, lead) {
  const all = checksOf(ws);
  if (!all.length) return 'It lists no checks.';
  for (let k = all.length; k > 0; k -= 1) {
    const rest = all.length - k;
    const words = `${lead} ${all.slice(0, k).join(', ')}${rest ? ` and ${rest} more` : ''}.`;
    if (words.length <= CHECKS_WORDS_MAX) return words;
  }
  return `It lists ${all.length} checks.`;
}

// Whole sentences, in order, as many as fit with the last one, which always ends the detail.
function sentencesUpTo(parts, last) {
  const room = DETAIL_MAX - last.length - 1;
  let body = '';
  for (const p of parts.filter(Boolean)) {
    const next = body ? `${body} ${p}` : p;
    if (next.length <= room) body = next;
  }
  return body ? `${body} ${last}` : cut(last, DETAIL_MAX);
}

/**
 * What the joined notice says of the checks: the commands the workspace lists, and that your orbs ask before anything
 * ships until you change your own rule.
 * @param {object|null} ws a checked workspace.json
 * @param {string} name the workspace's
 * @returns {string}
 */
function checksNote(ws, name) {
  const n = shown(name, NAME_MAX) || 'this workspace';
  return `${checksWords(ws, 'Its checks are')} Your ${n} orbs ask you before anything ships until you change Your own rule in Settings > Workspace.`;
}

// This computer's own workspace of that id, not connected yet: Join connects it, and what waits in it stays here.
const waitingHere = (config, ws) => isObj(ws) && list(isObj(config) ? config.workspaces : []).some(w => isObj(w) && w.id === ws.id && !str(w.remote).trim());

/**
 * The Needs you line of a Covort repo this computer may join: who invited you to which workspace and which account
 * owns its repo, with Join and Dismiss. null for a candidate that is not a Covort repo.
 * @param {{repo: string, owner: string, name: string, invitation?: object|null}} cand from join-guide candidates
 * @param {{ws?: object|null, me?: {id?: string, login?: string}, config?: object}} [o] ws: its checked workspace.json,
 *   when read; config: this computer's, to say when Join connects a workspace already here
 * @returns {object|null}
 */
function lineFor(cand, { ws = null, me = {}, config = null } = {}) {
  const r = isObj(cand) ? github.parseRepo(cand.repo) : null;
  if (!r || !lower(r.name).endsWith(github.REPO_SUFFIX)) return null;
  const repo = `${r.owner}/${r.name}`;
  const name = spaceName(ws, cand);
  const who = whoInvited(cand, ws, me);
  const text = guide.invitedText({ ownerLogin: who.login, ownerName: who.name, name, mine: who.mine, org: r.owner });
  const detail = sentencesUpTo([
    `Join connects this computer to ${repo}, the private Covort repo of ${name}, and accepts the invitations to its code repos in ${r.owner}.`,
    `Its rules, checks and ship gate steer your ${name} orbs, and Covort sets your own ship rule to ask, so nothing ships from them without your Yes.`,
    isObj(ws) ? checksWords(ws, 'Its checks:') : 'Covort shows its checks once you join.',
    waitingHere(config, ws) ? `This computer's own ${name} workspace connects to it; context files waiting for it here stay on this computer.` : '',
  ], `Press it only if you know who invited you and expected a workspace in ${r.owner}.`);
  return { kind: 'notice', text, detail, buttons: ['join', 'dismiss'], dedupe: `${DEDUPE.join}${repo}`, data: { repo } };
}

// ---------- refusals and the config entry ----------

/**
 * The remotes this computer's workspaces are set to, the empty ones left out.
 * @param {object} config
 * @returns {string[]}
 */
const remotesOf = config => list(isObj(config) ? config.workspaces : []).filter(isObj).map(w => str(w.remote).trim()).filter(Boolean);

/**
 * Why this computer may not join the repo, or '': no person yet, its id already set to another remote, the repo
 * already set under another id, or a member with your id and another GitHub login.
 * @param {{ws: object, config: object, login: string, repo: string}} o
 * @returns {string}
 */
function refusal({ ws, config, login, repo } = {}) {
  const person = isObj(config) && isObj(config.person) ? config.person : {};
  if (!mailbox.PERSON.test(str(person.id))) return SAY.noPerson;
  const name = spaceName(ws, null);
  const id = isObj(ws) ? str(ws.id) : '';
  const want = keyOf(repo);
  const entries = list(config.workspaces).filter(isObj);
  const same = entries.find(w => w.id === id);
  if (same && str(same.remote).trim() && keyOf(same.remote) !== want) return SAY.otherRemote(name, shown(same.remote, 200));
  const elsewhere = entries.find(w => w.id !== id && keyOf(w.remote) === want);
  if (elsewhere) return SAY.otherId(repo, elsewhere.id);
  const clash = list(isObj(ws) ? ws.members : []).find(m => isObj(m) && m.id === person.id && str(m.github) && lower(m.github) !== lower(login));
  return clash ? SAY.memberTaken(name, person.id) : '';
}

/**
 * The config with this workspace set to the repo: a new entry, or its empty remote filled, marked joined (its waiting
 * context files stay here) and with your own ship rule ask, kept on this computer where no teammate's edit of
 * workspace.json reaches it. The config given is never changed. before is the entry as it was (null when new).
 * @param {object} config
 * @param {{id: string, repo: string}} o
 * @returns {{ok: true, config: object, before: object|null, changed: boolean}|{ok: false, why: string}}
 */
function configWith(config, { id, repo } = {}) {
  const r = github.parseRepo(repo);
  if (!WS_ID.test(str(id)) || !r || !isObj(config)) return { ok: false, why: SAY.notRepo };
  const remote = `github.com/${r.owner}/${r.name}`;
  const entries = list(config.workspaces).filter(isObj);
  const before = entries.find(w => w.id === id) || null;
  if (before && keyOf(before.remote) === keyOf(remote)) return { ok: true, config, before, changed: false };
  if (before && str(before.remote).trim()) return { ok: false, why: SAY.otherRemote(id, shown(before.remote, 200)) };
  if (!before && entries.length >= WORKSPACES_MAX) return { ok: false, why: SAY.tooMany };
  const workspaces = before
    ? entries.map(w => (w.id === id ? { ...w, remote, joined: remote, ship: 'ask' } : { ...w }))
    : [...entries.map(w => ({ ...w })), { id, remote, branch: 'mailbox', show: 'everyone', sync: true, joined: remote, ship: 'ask' }];
  return { ok: true, config: { ...config, workspaces }, before: before ? { ...before } : null, changed: true };
}

/**
 * The config with the workspace's entry as it was before configWith: taken out when it was new.
 * @param {object} config
 * @param {{id: string, before: object|null}} o
 * @returns {object}
 */
function configBack(config, { id, before } = {}) {
  const entries = list(isObj(config) ? config.workspaces : []).filter(isObj);
  const workspaces = before ? entries.map(w => (w.id === id ? { ...before } : { ...w })) : entries.filter(w => w.id !== id).map(w => ({ ...w }));
  return { ...config, workspaces };
}

// ---------- whom this computer already works with ----------

const ownerOfAddress = text => {
  const r = github.parseRepo(text);
  return r ? lower(r.owner) : '';
};

/**
 * The GitHub owners this computer's person already works with: their own login, the owners of the code repos typed in
 * this computer's config, and the owners of its own private repos, never one it joined from Needs you.
 * @param {object} config
 * @param {string} login the person's GitHub login
 * @returns {Set<string>} lowercase owners
 */
function trustedOwners(config, login) {
  const entries = list(isObj(config) ? config.workspaces : []).filter(isObj);
  const own = entries.filter(w => !str(w.joined).trim()).map(w => ownerOfAddress(w.remote));
  const typed = entries.flatMap(w => list(w.repos)).map(ownerOfAddress);
  return new Set([github.LOGIN.test(str(login)) ? lower(login) : '', ...own, ...typed].filter(Boolean));
}

/**
 * True when Join must ask a separate yes that names the repo's owner first: none of this computer's own workspaces
 * or code repos is there, and it is not the person's own account.
 * @param {object} config
 * @param {string} login
 * @param {string} repo Owner/name-covort
 * @returns {boolean}
 */
const needsYes = (config, login, repo) => !trustedOwners(config, login).has(ownerOfAddress(repo));

/**
 * The separate yes for a Covort repo whose owner this computer does not work with yet: it names the owner, and Join on
 * it joins.
 * @param {{repo: string}} cand
 * @param {string} name the workspace's
 * @returns {object}
 */
function askLine(cand, name) {
  const repo = repoOf(cand);
  const owner = repo.split('/')[0];
  const n = shown(name, NAME_MAX) || 'a workspace';
  return {
    kind: 'notice', text: fit(x => `Join ${x} in ${owner}? None of your workspaces or code repos are there yet.`, n),
    detail: cut(`${owner} owns ${repo}. Its people can change the rules, checks and ship gate your ${n} orbs follow. Press Join again only if you expected a workspace in ${owner}.`, DETAIL_MAX),
    buttons: ['join', 'dismiss'], dedupe: `${DEDUPE.join}${repo}`, data: { repo, ask: true },
  };
}

// ---------- workspace.json ----------

/**
 * The edit Join gives ctx.mail.change: you as a member with your GitHub login, added once; a login you lacked is
 * filled in; and your own ship rule set to ask (security review M4), so nothing ships from your orbs without your Yes
 * until you change it. Throws a sentence when your id is a member under another login, or when the workspace is full.
 * @param {{id: string, name?: string, color?: string}} person this computer's person
 * @param {string} login your GitHub login
 * @returns {(ws: object) => object}
 */
function memberEdit(person, login) {
  const id = str(isObj(person) ? person.id : '');
  const name = shown(isObj(person) ? person.name : '', PERSON_MAX) || upperFirst(id);
  const color = COLOR.test(str(isObj(person) ? person.color : '')) ? person.color.toLowerCase() : DEFAULT_COLOR;
  return ws => {
    const members = list(ws.members).filter(isObj);
    const space = spaceName(ws, null);
    const mine = members.find(m => m.id === id);
    const asked = { ...ws, ownerRules: { ...(isObj(ws.ownerRules) ? ws.ownerRules : {}), [id]: 'ask' } };
    if (mine && str(mine.github) && lower(mine.github) !== lower(login)) throw new Error(SAY.memberTaken(space, id));
    if (mine && str(mine.github)) return asked;
    if (mine) return { ...asked, members: members.map(m => (m.id === id ? { ...m, github: login } : m)) };
    if (members.some(m => lower(m.github) === lower(login) && str(m.github))) return asked;
    if (members.length >= MEMBERS_MAX) throw new Error(SAY.membersFull(space));
    return { ...asked, members: [...members, { id, name, color, github: login }] };
  };
}

/**
 * The code repos a workspace lists, as lowercase owner/repo, those on github.com only.
 * @param {object|null} ws
 * @returns {string[]}
 */
function codeRepos(ws) {
  const remotes = list(isObj(ws) ? ws.projects : []).filter(isObj).flatMap(p => list(p.remotes));
  return [...new Set(remotes.filter(t => /^(?:https:\/\/)?github\.com\//i.test(str(t))).map(keyOf).filter(Boolean))];
}

const ownerOf = repo => lower(str(repo).split('/')[0]);
const listed = (invitations, ws) => {
  const wanted = new Set(codeRepos(ws));
  return list(invitations).filter(i => isObj(i) && github.ID.test(String(i.id)) && wanted.has(keyOf(i.repo)));
};

/**
 * The waiting invitations Join accepts: to the code repos the workspace lists that the Covort repo's own owner owns,
 * and to no other repo. workspace.json is the team's to write, so a repo of anyone else is never accepted unasked.
 * @param {{id: number, repo: string}[]} invitations from github.myInvitations
 * @param {object|null} ws
 * @param {string} owner the owner of the Covort repo
 * @returns {{id: number, repo: string}[]}
 */
function codeInvitations(invitations, ws, owner) {
  return listed(invitations, ws).filter(i => ownerOf(keyOf(i.repo)) === lower(owner) && str(owner));
}

/**
 * The waiting invitations to listed code repos of another owner, which Join leaves for the person to accept on GitHub.
 * @param {{id: number, repo: string}[]} invitations
 * @param {object|null} ws
 * @param {string} owner the owner of the Covort repo
 * @returns {{id: number, repo: string}[]}
 */
function outsideInvitations(invitations, ws, owner) {
  return listed(invitations, ws).filter(i => ownerOf(keyOf(i.repo)) !== lower(owner) || !str(owner));
}

// ---------- the notices of a Join ----------

const fit = (make, name) => make(cut(name, Math.max(1, TEXT_MAX - make('').length)));
const repoOf = cand => {
  const r = isObj(cand) ? github.parseRepo(cand.repo) : null;
  return r ? `${r.owner}/${r.name}` : '';
};

/**
 * The line while a Join runs. It goes when the Join is done.
 * @param {{repo: string}} cand
 * @param {string} name the workspace's
 * @returns {object}
 */
function joiningLine(cand, name) {
  const repo = repoOf(cand);
  const owner = repo.split('/')[0];
  return { kind: 'notice', text: fit(n => `Covort is joining ${n} in ${owner}.`, shown(name, NAME_MAX)),
    detail: `It accepts the invitations, makes this computer's copies of ${repo} and connects it. This line goes when it is done.`, buttons: ['dismiss'], dedupe: `${DEDUPE.joining}${repo}`, data: { repo } };
}

/**
 * The line once joined, with a sentence for each smaller thing that did not work.
 * @param {{repo: string}} cand
 * @param {string} name
 * @param {string[]} [notes]
 * @returns {object}
 */
function joinedLine(cand, name, notes = []) {
  const repo = repoOf(cand);
  const say = n => `You joined ${n}. Covort syncs it now, and ${n} orbs get its context.`;
  const n = cut(shown(name, NAME_MAX), Math.floor((TEXT_MAX - say('').length) / 2));
  return { kind: 'notice', text: say(n),
    detail: cut(list(notes).map(str).filter(Boolean).join(' '), DETAIL_MAX), buttons: ['dismiss'], dedupe: `${DEDUPE.result}${repo}`, data: { repo } };
}

/**
 * The line when a Join did not finish: why, and that the Join line shows again.
 * @param {{repo: string}} cand
 * @param {string} name
 * @param {string} why one or more plain sentences
 * @returns {object}
 */
function failedLine(cand, name, why) {
  const repo = repoOf(cand);
  const said = shown(why, DETAIL_MAX) || 'Something went wrong.';
  const detail = AGAIN.test(said) ? said : `${cut(said, DETAIL_MAX - SAY.again.length - 1)} ${SAY.again}`;
  return { kind: 'notice', text: fit(n => `Covort could not join ${n}.`, shown(name, NAME_MAX)), detail, buttons: ['dismiss'], dedupe: `${DEDUPE.result}${repo}`, data: { repo } };
}

module.exports = {
  SAY, DEDUPE, spaceName, whoInvited, whoWords, lineFor, remotesOf, refusal, configWith, configBack, memberEdit, codeRepos, codeInvitations, outsideInvitations,
  trustedOwners, needsYes, askLine, checksNote, joiningLine, joinedLine, failedLine,
};
