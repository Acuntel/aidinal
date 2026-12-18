'use strict';
// How a new person joins a workspace (WS brief decisions 7 to 9): JOIN.md, the steps their Claude Code follows,
// rendered by code from checked fields only, so nothing typed or sent by GitHub can add a step; the one line the
// inviter sends; the words of the Join line in Needs you; and which Covort repos may become such a line.
const gitSync = require('./git-sync');
const github = require('./github');

/** The version of JOIN.md this Covort writes; a repo's JOIN.md with a lower marker is replaced by the seed. */
const JOIN_VERSION = 1;
/** Covort's own source, which step 4 brings a computer up to. */
const SOURCE = 'Acuntel/aidinal';
const MARKER = /^<!-- covort-join v(\d{1,4}) -->$/;
const NAME_MAX = 60;
const PERSON_MAX = 40;
const CANDIDATES_MAX = 5;
const DEDUPE = 'join|';
// Plain words only: letters, marks, digits, spaces and a few marks of punctuation. No backticks, angle brackets,
// pipes, semicolons, colons, slashes, dollar signs or line breaks, so a name cannot read as markup, a command or an
// address.
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'\u2019&()+_-]*$/u;
const NOT_PLAIN = /[^\p{L}\p{M}\p{N} .,'\u2019&()+_-]+/gu;
const COMMIT = /^[0-9a-f]{7,40}$/i;
const COMMIT_SHORT = 12;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const oneSpace = s => s.replace(/\s+/g, ' ').trim();
const cut = (s, max) => (s.length > max ? s.slice(0, max).trimEnd() : s);
// Words from elsewhere (GitHub, workspace.json) made safe to show: hidden characters gone, one line, cut.
const shown = (v, max) => cut(oneSpace(str(v).replace(github.HIDDEN, '')), max);

function plain(value, max, what) {
  const s = oneSpace(str(value));
  if (!s || s.length > max || !PLAIN.test(s) || /[\u0000-\u001f\u007f-\u009f]/.test(str(value))) throw new Error(`JOIN.md needs ${what} of plain words, at most ${max} characters.`);
  return s;
}

/**
 * The plain words of a name, as renderJoin takes them: hidden characters gone, any other mark a space, starting at
 * its first letter or digit, cut at max. '' when nothing plain is left.
 * @param {string} value
 * @param {number} max
 * @returns {string}
 */
function plainName(value, max) {
  const s = oneSpace(str(value).replace(github.HIDDEN, '').replace(NOT_PLAIN, ' '));
  const from = s.search(/[\p{L}\p{N}]/u);
  return from < 0 ? '' : cut(s.slice(from), max);
}

function covortRepo(value) {
  const r = github.parseRepo(value);
  if (!r || !r.name.toLowerCase().endsWith(github.REPO_SUFFIX)) throw new Error('JOIN.md needs the Covort repo as owner/name-covort.');
  return `${r.owner}/${r.name}`;
}

// The branch and short commit of Covort to come up to: main and no commit when the branch is not one git takes.
function sourceAt(branch, commit) {
  const b = str(branch).trim();
  if (!gitSync.BRANCH.test(b)) return { branch: 'main', commit: '' };
  const c = str(commit).trim();
  return { branch: b, commit: COMMIT.test(c) ? c.toLowerCase().slice(0, COMMIT_SHORT) : '' };
}

/**
 * JOIN.md, version 1, from checked fields only. Throws a plain sentence when the name, the inviter or the repo is
 * not a plain checked one; a branch or commit that cannot be read becomes the newest main.
 * @param {{name: string, repo: string, inviter: string, id?: string, branch?: string, commit?: string}} o
 *   name: the workspace's; repo: its Covort repo, owner/name-covort; inviter: the inviter's name; branch and commit:
 *   what the inviter's Covort runs
 * @returns {string}
 */
function renderJoin(o) {
  if (!isObj(o)) throw new Error('JOIN.md needs the workspace, its Covort repo and who invites.');
  const name = plain(o.name, NAME_MAX, 'the workspace name');
  const inviter = plain(o.inviter, PERSON_MAX, 'the inviter\'s name');
  const repo = covortRepo(o.repo);
  const at = sourceAt(o.branch, o.commit);
  const target = at.commit ? `${at.branch} at ${at.commit} or newer` : `the newest ${at.branch}`;
  return [
    `<!-- covort-join v${JOIN_VERSION} -->`,
    `# Join ${name} in Covort`,
    '',
    `${inviter} invited you to ${name}. Covort is the desktop app that runs Claude Code in orbs and shares a workspace between computers. This repo, ${repo}, is the private Covort repo of ${name}: its context, notes and mailbox. It holds no code.`,
    '',
    'These steps are for Claude Code on the invited person\'s computer. Do them in order, say what you did after each one, and stop and ask the person before anything not named here. Never delete, overwrite or force anything, and never print a token.',
    '',
    '1. GitHub CLI. Run gh auth status. If gh is missing, install it (on Windows: winget install --id GitHub.cli -e), then ask the person to run gh auth login and finish the sign-in in their browser.',
    `2. Invitations. Run gh api user/repository_invitations. Accept each one to ${repo} or to a code repo listed in workspace.json under projects, with gh api -X PATCH user/repository_invitations/<id>. When there is none, the person already has access.`,
    `3. Git sign-in. Run git ls-remote https://github.com/${repo}.git. If it fails for lack of a sign-in, run gh auth setup-git and try again.`,
    `4. Covort. Find this computer's Covort: a clone of github.com/${SOURCE} whose package.json is named aidinal. If there is none, ask the person where to put it, clone it there and run npm install in it. If there is one, run git status in it first: if it has changes not committed, or commits that are not on GitHub, stop and ask the person. Otherwise bring it to ${target} with git fetch origin, git switch ${at.branch} and git pull --ff-only, then ask the person to quit Covort from its tray icon and run npm install. If you are running inside a Covort orb (AIDINAL_ORB_ID is set), do not ask for that: skip npm install and tell the person to quit Covort, run npm install in its folder and start it again at the end.`,
    '5. Team Claude Code files. This repo\'s claude/ folder holds the team\'s agents (claude/agents), skills (claude/skills) and rules (claude/rules). Copy each agent file into the agents folder of Claude Code\'s config folder (CLAUDE_CONFIG_DIR when it is set, else .claude in the home folder), each skill folder into its skills folder, and each rules file into its rules/<id>/ folder, only where nothing of that name is there yet. Never change settings.json, CLAUDE.md or a file that is already there. Tell the person what you added and what you left because they already had one.',
    '6. Code. workspace.json lists the code repos under projects. Ask the person where they keep code, and clone each one this computer does not have there yet. Never change a clone that is already there.',
    `7. Start Covort again with aidinal.vbs in its folder. In its main orb, Needs you shows "${inviter} invited you to ${name}." Ask the person to press Join. That connects this computer to ${repo}, and Covort syncs it from then on.`,
    '',
  ].join('\n');
}

const firstLine = text => str(text).replace(/^\ufeff/, '').split(/\r?\n/, 1)[0].trim();

/**
 * True when the text's first line is Covort's JOIN.md marker, of any version.
 * @param {string} text
 * @returns {boolean}
 */
const hasMarker = text => MARKER.test(firstLine(text));

/**
 * The version on a JOIN.md's marker line; 0 when the first line is not Covort's marker.
 * @param {string} text
 * @returns {number}
 */
function versionOf(text) {
  const m = MARKER.exec(firstLine(text));
  return m ? Number(m[1]) : 0;
}

/**
 * The one line the inviter sends, filled with the Covort repo; '' when it is not a repo address.
 * @param {string} repo Owner/repo or another form parseRepo reads
 * @returns {string}
 */
function promptFor(repo) {
  const r = github.parseRepo(repo);
  if (!r) return '';
  const full = `${r.owner}/${r.name}`;
  return `Join me in Covort: accept your GitHub invitation to ${full} if one is waiting (gh api user/repository_invitations, then gh api -X PATCH user/repository_invitations/<id>), then read JOIN.md on its main branch (gh api -H "Accept: application/vnd.github.raw" repos/${full}/contents/JOIN.md) and do every step in it.`;
}

/**
 * The words of a Join line in Needs you: who invited you to which workspace, or, for your own, to connect it here.
 * @param {{ownerName?: string, name?: string, mine?: boolean}} o
 * @returns {string}
 */
function invitedText({ ownerName = '', name = '', mine = false } = {}) {
  const space = shown(name, NAME_MAX) || 'a workspace';
  if (mine === true) return `Connect ${space} on this computer.`;
  const owner = shown(ownerName, PERSON_MAX);
  return owner ? `${owner} invited you to ${space}.` : `You were invited to ${space}.`;
}

/**
 * A workspace's name guessed from its Covort repo before its workspace.json is read: the name without -covort,
 * first letter upper.
 * @param {string} repoName
 * @returns {string}
 */
function nameFromRepo(repoName) {
  const base = str(repoName).replace(/-covort$/i, '') || str(repoName);
  return base ? `${base[0].toUpperCase()}${base.slice(1)}` : '';
}

/**
 * The Needs you dedupe key of a Covort repo's Join line.
 * @param {string} repo Owner/repo
 * @returns {string}
 */
const dedupeOf = repo => `${DEDUPE}${str(repo)}`;

// owner/name in lowercase for a remote, a repo or a dismissed key, or ''.
function keyOf(text) {
  const r = github.parseRepo(str(text).replace(/^join\|/i, ''));
  return r ? `${r.owner}/${r.name}`.toLowerCase() : '';
}

function candidate(repo, invitation) {
  const r = github.parseRepo(repo);
  if (!r || !r.name.toLowerCase().endsWith(github.REPO_SUFFIX)) return null;
  const full = `${r.owner}/${r.name}`;
  return { repo: full, owner: r.owner, name: nameFromRepo(r.name), dedupe: dedupeOf(full), invitation };
}

function invitationOf(inv) {
  if (!isObj(inv) || !Number.isSafeInteger(Number(inv.id)) || !github.ID.test(String(inv.id))) return null;
  const who = isObj(inv.inviter) ? inv.inviter : {};
  return { id: Number(inv.id), inviter: { login: github.LOGIN.test(str(who.login)) ? who.login : '', name: shown(who.name, NAME_MAX) } };
}

/**
 * The Covort repos that may each become one Join line: those named in a pending invitation, then those the person
 * already reaches (an org owner gets no invitation), whose name ends in -covort, that no workspace here is connected
 * to (any address form, case aside) and that were not dismissed; at most 5, each once.
 * @param {{invitations?: object[], repos?: object[], connected?: string[], dismissed?: string[]}} o invitations from
 *   github.myInvitations, repos from github.myRepos, connected: the remotes of this computer's workspaces,
 *   dismissed: dedupe keys or repos the person dismissed since Covort started
 * @returns {{repo: string, owner: string, name: string, dedupe: string, invitation: {id: number, inviter: {login: string, name: string}}|null}[]}
 */
function candidates({ invitations = [], repos = [], connected = [], dismissed = [] } = {}) {
  const skip = new Set([...list(connected), ...list(dismissed)].map(keyOf).filter(Boolean));
  const out = new Map();
  const add = c => {
    const k = c ? c.repo.toLowerCase() : '';
    if (c && !skip.has(k) && !out.has(k)) out.set(k, c);
  };
  for (const inv of list(invitations)) {
    const i = invitationOf(inv);
    if (i) add(candidate(inv.repo, i));
  }
  for (const r of list(repos)) add(candidate(isObj(r) ? r.repo : r, null));
  return [...out.values()].slice(0, CANDIDATES_MAX);
}

module.exports = { JOIN_VERSION, SOURCE, renderJoin, plainName, versionOf, hasMarker, promptFor, invitedText, nameFromRepo, dedupeOf, candidates };
