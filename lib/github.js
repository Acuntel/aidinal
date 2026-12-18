'use strict';
// GitHub for a workspace's private Covort repo, through the GitHub CLI's `gh api` only and with the person's own gh
// sign-in (WS brief decision 3). gh is found like git, by its full path, never by a bare name, and every call is
// `gh api -i --hostname github.com -X <METHOD> <route> [-f|-F field=value]` given as an argument list with no shell, no
// window, a 30 s limit and capped output. Covort never asks gh for a token or a sign-in and never deletes a repo: the
// runner refuses anything but an api call, and refuses a repo delete, graphql and a file read even then. Only gh reads
// the person's sign-in. Every owner, repo, login and id is checked against GitHub's name rules before it goes into a
// route, and everything GitHub sends back is untrusted: checked, cut, with control characters and secrets taken out.
// Every call answers {ok: true, ...} or {ok: false, kind, why} with one plain sentence, and never throws.
const fs = require('fs');
const os = require('os');
const path = require('path');
const gitSync = require('./git-sync');
const redact = require('./redact');

const HOST = 'github.com';
const TIMEOUT_MS = 30 * 1000;
const TIMEOUT_WORDS = 'it took longer than 30 seconds to answer';
const SAID_MAX = 160;
const NAME_MAX = 60;
const FILE_MAX = 256 * 1024;
const PAGE = 100;
const PAGES_MAX = 3;
const ARGS_MAX = 40;
const FIELD_MAX = 1000;
const DEFAULT_BUTTON = 'the button';
const GH_FILE = process.platform === 'win32' ? 'gh.exe' : 'gh';
// A folder of PATH named with its drive or share (from the root elsewhere), never one that depends on the current folder.
const FULL_DIR = process.platform === 'win32' ? /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/ : /^\//;
// What a parent process may leave that would point gh at another host, page, open a browser or an editor, print its
// traffic, or dress its output for a terminal.
const DROP_ENV = /^(?:GH_HOST|GH_PAGER|PAGER|GH_BROWSER|BROWSER|GH_EDITOR|EDITOR|VISUAL|GH_DEBUG|DEBUG|GH_FORCE_TTY|CLICOLOR_FORCE|GH_REPO)$/i;
const QUIET_ENV = Object.freeze({ GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1', NO_COLOR: '1' });

/** A GitHub login or owner: letters and digits, single dashes between them, at most 39. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
/** The same rule for the owner of a repo, a user or an organization. */
const OWNER = LOGIN;
/** A repo name: letters, digits, dots, dashes and underscores, at most 100, and never . or .. (see isRepoName). */
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
/** An id GitHub gives an invitation: digits. */
const ID = /^[0-9]{1,15}$/;
const METHODS = Object.freeze(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const ACCEPTS = Object.freeze(['application/vnd.github.raw', 'application/vnd.github+json']);
const ROUTE = /^[A-Za-z0-9_][A-Za-z0-9._~/-]{0,299}(?:\?[A-Za-z0-9._~=&,-]{0,200})?$/;
const FIELD_KEY = /^[a-z][a-z_]{0,39}$/;
const FILE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$/;
// A name Windows keeps for a device, which no file of a repo may be called.
const DEVICE = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(?:\..*)?$/i;
const SUFFIX = /^-[a-z0-9-]{1,20}$/;
const REPO_SUFFIX = '-covort';
const SCOPE = /^[a-z][a-z_:]{0,39}$/;
const READ_ORG = Object.freeze(['read:org', 'write:org', 'admin:org']);
const PERMISSIONS = Object.freeze(['none', 'read', 'write', 'admin']);
const OWNER_TYPES = Object.freeze(['Organization', 'User']);
const SIGNED_OUT = /gh auth login|not logged in|authentication required|bad credentials/i;
const AUTH_EXIT = 4;
const SSO_URL = /\burl=(https:\/\/github\.com\/[A-Za-z0-9._~/?&=%#-]{1,300})/;
/**
 * Characters no one sees: control characters, direction marks, zero-width and filler characters, variation selectors
 * and the tag block that can spell words. Global: use it only with replace.
 */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb]|[\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu;
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const lower = s => str(s).toLowerCase();
const isFile = file => {
  try { return fs.statSync(file).isFile(); } catch { return false; }
};
const envValue = (env, name) => {
  const key = Object.keys(env).find(k => k.toUpperCase() === name.toUpperCase());
  return str(key ? env[key] : '');
};

/**
 * True for a repo name GitHub takes: REPO, and never . or .. alone.
 * @param {string} name
 * @returns {boolean}
 */
const isRepoName = name => REPO.test(str(name)) && name !== '.' && name !== '..';

// Text from GitHub or gh made safe to show: hidden characters gone, secrets and paths taken out, one line, cut.
function clean(text, max = SAID_MAX) {
  let s = str(text).replace(ANSI, '').replace(/[\t\n\v\f\r\u2028\u2029]/g, ' ').replace(HIDDEN, '');
  for (const shape of redact.SECRET_SHAPES) s = s.replace(shape.re, shape.to || '<secret>');
  s = redact.stripPaths(s).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
const said = text => clean(text).replace(/[.\s]+$/, '');

// ---------- the sentences ----------

/** One sentence for each thing that can be missing or refused (WS brief decision 3), with the button named. */
const sentences = Object.freeze({
  noGh: (button = DEFAULT_BUTTON) => `Covort uses the GitHub CLI for this, and it is not on this computer. Install it with winget install --id GitHub.cli -e, run gh auth login once, start Covort again, then press ${button} again.`,
  signedOut: (button = DEFAULT_BUTTON) => `The GitHub CLI on this computer is not signed in. Run gh auth login in a terminal, then press ${button} again.`,
  noRepoScope: (button = DEFAULT_BUTTON) => `Your GitHub CLI sign-in cannot make or share private repos. Run gh auth refresh -h github.com -s repo in a terminal, then press ${button} again.`,
  noReadOrg: (org, repo) => `Covort could not check who in ${org} can read ${repo}, as your GitHub CLI sign-in lacks read:org.`,
  sso: (org, button = DEFAULT_BUTTON, url = '') => `${org} asks for single sign-on. Authorize your GitHub CLI sign-in for ${org} on GitHub${url ? ` at ${url}` : ''}, then press ${button} again.`,
  notAdmin: (repo, org) => `Only an admin of ${repo} can invite or remove people there. An owner of ${org} can make you one on GitHub.`,
  orgRefused: (org, name) => `GitHub did not let you make a repo in ${org}. An owner of ${org} can make ${name} as a private repo and add you as its admin, then press Create again.`,
  notYours: () => 'Covort makes the repo only in your own account or an organization you belong to.',
  nameIt: id => `Name it ${id}${REPO_SUFFIX}, so teammates' Covort finds it.`,
  covortOnly: () => `Covort makes only repos whose name ends in ${REPO_SUFFIX}, so teammates' Covort finds them.`,
  exists: repo => `${repo} is already on GitHub, so Covort did not make it again.`,
  noAccount: owner => `GitHub has no account called ${owner}.`,
  self: () => 'You cannot remove yourself here.',
  failed: (doing, text = '') => `GitHub did not ${doing}${text ? ` (${text})` : ''}.`,
});

/**
 * The sentence for a failed result, for the button the person pressed. '' for a result that did not fail.
 * @param {{ok?: boolean, kind?: string, said?: string, status?: number, org?: string, ssoUrl?: string, why?: string}} res
 * @param {{button?: string, doing?: string, org?: string}} [o] doing: what GitHub did not do, such as "make a/b"
 * @returns {string}
 */
function explain(res, { button = DEFAULT_BUTTON, doing = 'answer', org = '' } = {}) {
  const r = isObj(res) ? res : { ok: false, kind: 'failed' };
  if (r.ok) return '';
  if (r.kind === 'noGh') return sentences.noGh(button);
  if (r.kind === 'signedOut') return sentences.signedOut(button);
  if (r.kind === 'scope') return sentences.noRepoScope(button);
  if (r.kind === 'sso') return sentences.sso(str(r.org) || org || 'The organization', button, str(r.ssoUrl));
  if (r.kind === 'timeout') return sentences.failed(doing, TIMEOUT_WORDS);
  if (r.kind === 'http' || r.kind === 'failed' || !str(r.why)) return sentences.failed(doing, str(r.said) || (r.status ? `HTTP ${r.status}` : ''));
  return str(r.why);
}

// ---------- finding and running gh ----------

/**
 * The full path of gh: the first gh.exe (gh elsewhere) in a PATH folder named with its drive, then the GitHub CLI
 * folder in Program Files on Windows. Never a bare name and never a relative folder.
 * @param {object} [env] where PATH and ProgramFiles are read from
 * @param {{exists?: (file: string) => boolean}} [opts]
 * @returns {string} '' when there is none
 */
function findGh(env = process.env, { exists = isFile } = {}) {
  const from = isObj(env) ? env : {};
  const onPath = envValue(from, 'PATH').split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(d => FULL_DIR.test(d)).map(d => path.join(d, GH_FILE));
  const pf = process.platform === 'win32' ? envValue(from, 'ProgramFiles').trim() : '';
  const fallback = FULL_DIR.test(pf) ? [path.join(pf, 'GitHub CLI', GH_FILE)] : [];
  return [...onPath, ...fallback].find(f => exists(f)) || '';
}

/**
 * The environment gh runs with: the person's own, minus what would point it elsewhere, page, open a browser or an
 * editor or print its traffic, plus no prompts, no update notice, no spinner and no color.
 * @param {object} [base]
 * @returns {object}
 */
function ghEnv(base = process.env) {
  const from = isObj(base) ? base : {};
  const kept = Object.fromEntries(Object.entries(from).filter(([k, v]) => typeof v === 'string' && !DROP_ENV.test(k)));
  return { ...kept, ...QUIET_ENV };
}

// The only calls Covort makes (WS brief decision 3), as method and route. Nothing here deletes or changes a repo
// itself, and every name in a route is one of GitHub's.
const NAME = '[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}';
const REPO_PART = '[A-Za-z0-9._-]{1,100}';
const ID_PART = '[0-9]{1,15}';
const PATH_PART = '[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(?:/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}';
const IN_REPO = `repos/${NAME}/${REPO_PART}`;
const CALLS = Object.freeze([
  ['GET', 'user'], ['GET', `users/${NAME}`], ['GET', IN_REPO], ['POST', `orgs/${NAME}/repos`], ['POST', 'user/repos'], ['GET', `orgs/${NAME}`],
  ['GET', `${IN_REPO}/collaborators/${NAME}`], ['PUT', `${IN_REPO}/collaborators/${NAME}`], ['DELETE', `${IN_REPO}/collaborators/${NAME}`],
  ['GET', `${IN_REPO}/invitations\\?per_page=100`], ['DELETE', `${IN_REPO}/invitations/${ID_PART}`], ['GET', `orgs/${NAME}/members/${NAME}`],
  ['GET', `${IN_REPO}/collaborators\\?affiliation=all&per_page=100`], ['GET', 'user/repository_invitations\\?per_page=100'],
  ['PATCH', `user/repository_invitations/${ID_PART}`], ['GET', 'user/repos\\?affiliation=collaborator,organization_member&per_page=100&page=[1-9]'],
  ['GET', `${IN_REPO}/contents/${PATH_PART}\\?ref=main`],
].map(([method, route]) => Object.freeze({ method, re: new RegExp(`^${route}$`) })));

/**
 * True for a method and route Covort calls: one of its own calls, with no empty, . or .. part and no Windows device
 * name.
 * @param {string} method
 * @param {string} route
 * @returns {boolean}
 */
function isOwnCall(method, route) {
  const r = str(route);
  if (!ROUTE.test(r)) return false;
  const parts = r.split('?')[0].split('/');
  if (parts.some(p => p === '' || p === '.' || p === '..' || DEVICE.test(p))) return false;
  return CALLS.some(c => c.method === method && c.re.test(r));
}

const ONLY_API = 'Covort runs gh only as gh api -i --hostname github.com -X <method> <route>, for the calls it makes.';

// Why the fields after a route are not -f text or -F true, false or a whole number, or ''.
function refusedFields(rest) {
  if (rest.length % 2) return ONLY_API;
  for (let j = 0; j < rest.length; j += 2) {
    const flag = rest[j];
    const kv = str(rest[j + 1]);
    const eq = kv.indexOf('=');
    if ((flag !== '-f' && flag !== '-F') || eq < 1 || !FIELD_KEY.test(kv.slice(0, eq))) return ONLY_API;
    const value = kv.slice(eq + 1);
    if (flag === '-F' && !/^(?:true|false|-?[0-9]{1,15})$/.test(value)) return 'Covort never sends a file through gh.';
    if (flag === '-f' && (value.startsWith('@') || /[\u0000-\u001f\u007f]/.test(value))) return 'Covort never sends a file through gh.';
  }
  return '';
}

// Why an argument list is not one Covort runs, or ''. Only the exact layout api builds, for one of Covort's own
// calls: never a repo delete, graphql, a file read, another host, or a word that asks for a sign-in or a token.
function refusedArgs(args) {
  if (!Array.isArray(args) || args.length > ARGS_MAX || args.some(a => typeof a !== 'string' || a.includes('\u0000'))) return 'Covort runs gh only with a short list of plain arguments.';
  const [verb, include, hostFlag, host, methodFlag, method, ...rest] = args;
  if (verb !== 'api' || include !== '-i' || hostFlag !== '--hostname' || host !== HOST || methodFlag !== '-X' || !METHODS.includes(method)) return ONLY_API;
  const accept = rest[0] === '-H' ? str(rest[1]) : '';
  if (rest[0] === '-H' && !ACCEPTS.some(a => accept === `Accept: ${a}`)) return ONLY_API;
  const from = rest[0] === '-H' ? 2 : 0;
  if (!isOwnCall(method, rest[from])) return 'Covort makes only the GitHub calls it is built for.';
  return refusedFields(rest.slice(from + 1));
}

/**
 * A gh runner: gh(args) with the full path, the quiet environment, no window, a 30 s limit and capped output. With
 * no gh on this computer it starts nothing and answers {noGh: true}; an argument list Covort never runs is refused.
 * @param {{run?: Function, env?: object, file?: string}} [opts] run: as git-sync's runProcess; file: gh's full path
 * @returns {(args: string[]) => Promise<{code: number, stdout: string, stderr: string, timedOut: boolean, noGh?: boolean, refused?: boolean}>}
 */
function makeGh({ run = gitSync.runProcess, env = process.env, file = '' } = {}) {
  const exe = path.isAbsolute(str(file)) ? file : findGh(env);
  const fullEnv = ghEnv(env);
  return async args => {
    const refused = refusedArgs(args);
    if (refused) return { code: -1, stdout: '', stderr: refused, timedOut: false, refused: true };
    if (!exe) return { code: -1, stdout: '', stderr: '', timedOut: false, noGh: true };
    return run(exe, [...args], { cwd: os.tmpdir(), env: fullEnv, timeout: TIMEOUT_MS });
  };
}

// ---------- reading what gh printed ----------

/**
 * gh api -i's output read apart: the status from its first line, the headers by lowercase name (cleaned), and the
 * body after the first blank line. Output with no status line is all body, with status 0.
 * @param {string} stdout
 * @returns {{status: number, headers: object, body: string}}
 */
function parseResponse(stdout) {
  const text = str(stdout);
  const first = /^(?:\u001b\[[0-9;]*m)*HTTP\/[0-9.]+\s+(\d{3})\b[^\n]*\n/.exec(text);
  if (!first) return { status: 0, headers: {}, body: text };
  const rest = text.slice(first[0].length);
  const end = /\r?\n\r?\n|^\r?\n/.exec(rest);
  const head = end ? rest.slice(0, end.index) : rest;
  const body = end ? rest.slice(end.index + end[0].length) : '';
  const headers = {};
  for (const line of head.split(/\r?\n/)) {
    const plain = line.replace(ANSI, '');
    const colon = plain.indexOf(':');
    if (colon <= 0) continue;
    const name = plain.slice(0, colon).trim().toLowerCase();
    if (!/^[a-z0-9-]{1,80}$/.test(name)) continue;
    const value = plain.slice(colon + 1).replace(HIDDEN, '').trim().slice(0, 1000);
    headers[name] = headers[name] ? `${headers[name]}, ${value}` : value;
  }
  return { status: Number(first[1]), headers, body };
}

/**
 * The scopes of a classic gh sign-in from the X-OAuth-Scopes header, or null when there is no such header (a
 * fine-grained sign-in, which Covort lets act and reads each 403 or 404 of).
 * @param {object} headers
 * @returns {string[]|null}
 */
function scopesOf(headers) {
  if (!isObj(headers)) return null;
  const key = Object.keys(headers).find(k => k.toLowerCase() === 'x-oauth-scopes');
  if (!key) return null;
  return str(headers[key]).split(',').map(s => s.trim()).filter(s => SCOPE.test(s));
}

const parseJson = text => {
  const t = str(text).trim();
  if (!/^[[{]/.test(t)) return null;
  try { return JSON.parse(t); } catch { return null; }
};

// GitHub's own words for a refusal: its message, with the first error's message after it.
function messageOf(data) {
  if (!isObj(data)) return '';
  const first = list(data.errors).find(e => isObj(e) && typeof e.message === 'string');
  const main = str(data.message).replace(/[.\s]+$/, '');
  return said(first ? `${main}${main ? ': ' : ''}${first.message}` : main);
}

const firstLine = text => said(str(text).split(/\r?\n/).map(l => l.replace(/^(?:gh|error|fatal):\s*/i, '').trim()).find(Boolean) || '');

// What gh's run came to: {ok, status, headers, data, text} or {ok: false, kind, said, ...}.
function resultOf(r, org) {
  const res = isObj(r) ? r : { code: -1, stderr: 'gh gave no answer' };
  const base = { ok: false, status: 0, headers: {}, data: null, text: '' };
  if (res.noGh) return { ...base, kind: 'noGh' };
  if (res.refused) return { ...base, kind: 'refused', why: str(res.stderr) };
  if (res.timedOut) return { ...base, kind: 'timeout' };
  const { status, headers, body } = parseResponse(res.stdout);
  const data = parseJson(body);
  const got = { ...base, status, headers, data, text: body };
  if (status >= 200 && status < 300) return { ...got, ok: true };
  const stderr = str(res.stderr);
  if (status === 401 || (!status && (res.code === AUTH_EXIT || SIGNED_OUT.test(stderr)))) return { ...got, kind: 'signedOut' };
  const sso = headers['x-github-sso'];
  if (status === 403 && sso) {
    const m = SSO_URL.exec(sso);
    return { ...got, kind: 'sso', org, ssoUrl: m ? m[1] : '' };
  }
  if (status) return { ...got, kind: 'http', said: messageOf(data) || said(`HTTP ${status}`) };
  return { ...got, kind: 'failed', said: firstLine(stderr) || said(`gh stopped with code ${res.code}`) };
}

// Field arguments: -f for text, -F only for true, false and whole numbers, which gh types. null when one is not.
function fieldArgs(fields) {
  if (fields === undefined || fields === null) return [];
  if (!isObj(fields)) return null;
  const out = [];
  for (const [k, v] of Object.entries(fields)) {
    if (!FIELD_KEY.test(k)) return null;
    if (typeof v === 'boolean' || Number.isSafeInteger(v)) out.push('-F', `${k}=${v}`);
    else if (typeof v === 'string' && v.length <= FIELD_MAX && !/[\u0000-\u001f\u007f]/.test(v) && !v.startsWith('@')) out.push('-f', `${k}=${v}`);
    else return null;
  }
  return out;
}

const shape = text => ({ ok: false, kind: 'shape', status: 0, headers: {}, data: null, text: '', why: text });

/**
 * One GitHub API call through gh. Never throws.
 * @param {Function} gh a runner from makeGh
 * @param {string} method GET, POST, PUT, PATCH or DELETE
 * @param {string} route such as repos/owner/repo, built only from checked names
 * @param {{fields?: object, accept?: string, org?: string, button?: string, doing?: string}} [o]
 * @returns {Promise<{ok: boolean, status: number, headers: object, data: *, text: string, why: string, kind?: string, said?: string}>}
 */
async function api(gh, method, route, { fields, accept = '', org = '', button = DEFAULT_BUTTON, doing = 'answer' } = {}) {
  const m = str(method).toUpperCase();
  const r = str(route);
  if (typeof gh !== 'function') return shape('Covort has no way to reach GitHub here.');
  if (!METHODS.includes(m)) return shape('Covort sends GitHub only GET, POST, PUT, PATCH and DELETE.');
  if (!isOwnCall(m, r)) return shape('Covort did not send that to GitHub, as it is not one of the calls Covort makes.');
  const extra = fieldArgs(fields);
  if (!extra) return shape('Covort did not send that to GitHub, as a field is not plain text, true, false or a whole number.');
  if (accept && !ACCEPTS.includes(accept)) return shape('Covort did not send that to GitHub, as it asked for a kind of answer it does not read.');
  const args = ['api', '-i', '--hostname', HOST, '-X', m, ...(accept ? ['-H', `Accept: ${accept}`] : []), r, ...extra];
  let ran;
  try { ran = await gh(args); } catch (e) { ran = { code: -1, stdout: '', stderr: why(e) }; }
  const res = resultOf(ran, org);
  return res.ok ? { ...res, why: '' } : { ...res, why: explain(res, { button, doing, org }) };
}

// ---------- the calls ----------

const repoOf = (o, r) => `${o}/${r}`;
const badName = (what, value) => shape(`Covort did not ask GitHub, as ${str(value) ? `"${clean(value, 40)}"` : 'an empty name'} is not a GitHub ${what}.`);
// The first name that breaks GitHub's rules, as a refusal, or null.
function checkNames({ owner, repo, login } = {}) {
  if (owner !== undefined && !OWNER.test(str(owner))) return badName('account name', owner);
  if (repo !== undefined && !isRepoName(repo)) return badName('repo name', repo);
  if (login !== undefined && !LOGIN.test(str(login))) return badName('username', login);
  return null;
}
const idOf = v => (ID.test(String(v)) && Number.isSafeInteger(Number(v)) ? Number(v) : null);
const fail = (res, why) => ({ ...res, ok: false, why });

/**
 * Who the gh sign-in is, and the scope check every action makes first: a classic sign-in without repo is refused
 * before any change. readOrg is false only when the scopes are known and lack read:org.
 * @param {Function} gh
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, login: string, name: string, scopes: string[]|null, readOrg: boolean}|{ok: false, kind: string, why: string}>}
 */
async function me(gh, { button = DEFAULT_BUTTON } = {}) {
  const r = await api(gh, 'GET', 'user', { button, doing: 'say who you are signed in as' });
  if (!r.ok) return r;
  const login = str(isObj(r.data) ? r.data.login : '');
  if (!LOGIN.test(login)) return { ok: false, kind: 'http', status: r.status, why: sentences.failed('say who you are signed in as', 'its answer had no username Covort can read') };
  const scopes = scopesOf(r.headers);
  if (scopes && !scopes.includes('repo')) return { ok: false, kind: 'scope', status: r.status, login, scopes, why: sentences.noRepoScope(button) };
  return { ok: true, login, name: clean(r.data.name, NAME_MAX) || login, scopes, readOrg: !scopes || scopes.some(s => READ_ORG.includes(s)) };
}

/**
 * Whether an account is an Organization or a User.
 * @param {Function} gh
 * @param {string} owner
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, type: 'Organization'|'User', login: string}|{ok: false, kind: string, why: string}>}
 */
async function ownerKind(gh, owner, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner });
  if (bad) return bad;
  const r = await api(gh, 'GET', `users/${owner}`, { button, org: owner, doing: `show the account ${owner}` });
  if (r.status === 404) return fail({ ...r, kind: 'notFound' }, sentences.noAccount(owner));
  if (!r.ok) return r;
  const type = str(isObj(r.data) ? r.data.type : '');
  if (!OWNER_TYPES.includes(type)) return fail({ ...r, kind: 'http' }, sentences.failed(`say what kind of account ${owner} is`, `it said ${clean(type, 40) || 'nothing'}`));
  const login = str(r.data.login);
  return { ok: true, type, login: LOGIN.test(login) ? login : owner };
}

/**
 * A repo as the person sees it: exists, private, and their admin and push. A 404 is a repo that is missing or that
 * the person cannot see, which GitHub does not tell apart.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, exists: boolean, private: boolean, admin: boolean, push: boolean, repo: string, ownerType: string}|{ok: false, kind: string, why: string}>}
 */
async function repoInfo(gh, owner, repo, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner, repo });
  if (bad) return bad;
  const full = repoOf(owner, repo);
  const r = await api(gh, 'GET', `repos/${full}`, { button, org: owner, doing: `show ${full}` });
  if (r.status === 404) return { ok: true, exists: false, private: false, admin: false, push: false, repo: full, ownerType: '' };
  if (!r.ok) return r;
  const d = isObj(r.data) ? r.data : {};
  const perms = isObj(d.permissions) ? d.permissions : {};
  const named = parseRepo(d.full_name);
  const ownerType = isObj(d.owner) && OWNER_TYPES.includes(d.owner.type) ? d.owner.type : '';
  const admin = perms.admin === true;
  return { ok: true, exists: true, private: d.private === true, admin, push: admin || perms.push === true, repo: named ? repoOf(named.owner, named.name) : full, ownerType };
}

// A sentence for a repo that cannot be made, or null when it may be asked for.
function createRefusal({ owner, name, org, me: login }) {
  const bad = checkNames({ owner, repo: name });
  if (bad) return bad;
  if (!lower(name).endsWith(REPO_SUFFIX) || lower(name) === REPO_SUFFIX) return shape(sentences.covortOnly());
  if (org !== true && (!LOGIN.test(str(login)) || lower(login) !== lower(owner))) return { ...shape(sentences.notYours()), kind: 'notYours' };
  return null;
}

/**
 * Makes a private repo, with no issues, wiki or projects: in an organization (org: true) or in the person's own
 * account (org false, and owner must be me, the signed-in login). Only a name ending in -covort; a repo that is there
 * already is never made again.
 * @param {Function} gh
 * @param {{owner: string, name: string, org: boolean, me?: string, description?: string}} what
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, created: true, repo: string}|{ok: false, kind: string, why: string}>}
 */
async function createRepo(gh, what, { button = 'Create' } = {}) {
  const w = isObj(what) ? what : {};
  const refused = createRefusal(w);
  if (refused) return refused;
  const { owner, name, org } = w;
  const full = repoOf(owner, name);
  const description = clean(w.description, 200).replace(/^@+\s*/, '') || 'The private Covort repo of a workspace. It holds no code.';
  const fields = { name, private: true, description, has_issues: false, has_wiki: false, has_projects: false };
  const r = await api(gh, 'POST', org === true ? `orgs/${owner}/repos` : 'user/repos', { fields, button, org: owner, doing: `make ${full}` });
  if (r.ok) {
    const named = parseRepo(isObj(r.data) ? r.data.full_name : '');
    return { ok: true, created: true, repo: named ? repoOf(named.owner, named.name) : full };
  }
  if (r.status === 422 && /already exists/i.test(str(r.said))) return fail({ ...r, kind: 'exists' }, sentences.exists(full));
  if (org === true && (r.kind === 'http' && [403, 404, 422].includes(r.status))) return fail({ ...r, kind: 'refused' }, sentences.orgRefused(owner, name));
  return r;
}

/**
 * An organization's base permission for its members: none, read, write or admin, or null when GitHub does not say
 * (a sign-in without read:org, or someone who is not an owner).
 * @param {Function} gh
 * @param {string} org
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, permission: string|null}|{ok: false, kind: string, why: string}>}
 */
async function basePermission(gh, org, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner: org });
  if (bad) return bad;
  const r = await api(gh, 'GET', `orgs/${org}`, { button, org, doing: `show ${org}` });
  if (!r.ok) return r;
  const p = isObj(r.data) ? r.data.default_repository_permission : null;
  return { ok: true, permission: PERMISSIONS.includes(p) ? p : null };
}

/**
 * Whether a login can reach a repo now: 204 yes, 404 no.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {string} login
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, access: boolean}|{ok: false, kind: string, why: string}>}
 */
async function hasAccess(gh, owner, repo, login, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner, repo, login });
  if (bad) return bad;
  const full = repoOf(owner, repo);
  const r = await api(gh, 'GET', `repos/${full}/collaborators/${login}`, { button, org: owner, doing: `say whether ${login} can reach ${full}` });
  if (r.status === 404) return { ok: true, access: false };
  if (!r.ok) return r;
  return { ok: true, access: r.status === 204 };
}

const adminRefusal = (r, owner, full) => (r.status === 403 && r.kind === 'http' && /admin/i.test(str(r.said)) ? fail({ ...r, kind: 'notAdmin' }, sentences.notAdmin(full, owner)) : null);

/**
 * Gives a login push access to a repo. It asks first whether they can reach it or have an invitation waiting, and
 * sends nothing for either, as a PUT would change their permission or that invitation's (pending: true is an
 * invitation sent before, by anyone). 201 is an invitation GitHub emails; 204 is access through the
 * organization, with no invitation. granted is true only when they had no access before and GitHub said yes.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {string} login
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, invited: boolean, already: boolean, granted: boolean, had: boolean, pending: boolean}|{ok: false, kind: string, why: string}>}
 */
async function grant(gh, owner, repo, login, { button = 'Invite' } = {}) {
  const before = await hasAccess(gh, owner, repo, login, { button });
  if (!before.ok) return before;
  if (before.access) return { ok: true, invited: false, already: true, granted: false, had: true, pending: false };
  const waiting = await invitationsOf(gh, owner, repo, { button });
  if (!waiting.ok) return waiting;
  if (waiting.invitations.some(i => lower(i.login) === lower(login))) return { ok: true, invited: true, already: false, granted: false, had: false, pending: true };
  const full = repoOf(owner, repo);
  const doing = `give ${login} access to ${full}`;
  const r = await api(gh, 'PUT', `repos/${full}/collaborators/${login}`, { fields: { permission: 'push' }, button, org: owner, doing });
  if (r.ok) return { ok: true, invited: r.status === 201, already: r.status !== 201, granted: true, had: false, pending: false };
  const notAdmin = adminRefusal(r, owner, full);
  if (notAdmin) return notAdmin;
  if (r.kind === 'http' && (r.status === 403 || r.status === 422)) return { ...r, kind: 'refused' };
  return r;
}

/**
 * Takes a login off a repo's collaborators. Never yourself: me is the signed-in login and must be given.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {string} login
 * @param {{me: string, button?: string}} o
 * @returns {Promise<{ok: true, removed: boolean}|{ok: false, kind: string, why: string}>}
 */
async function revoke(gh, owner, repo, login, { me: self = '', button = 'Remove' } = {}) {
  const bad = checkNames({ owner, repo, login });
  if (bad) return bad;
  if (!LOGIN.test(str(self))) return shape('Covort needs to know who you are on GitHub before it removes anyone.');
  if (lower(self) === lower(login)) return { ...shape(sentences.self()), kind: 'self' };
  const full = repoOf(owner, repo);
  const r = await api(gh, 'DELETE', `repos/${full}/collaborators/${login}`, { button, org: owner, doing: `remove ${login} from ${full}` });
  if (r.status === 404) return { ok: true, removed: false };
  if (r.ok) return { ok: true, removed: true };
  return adminRefusal(r, owner, full) || r;
}

/**
 * A repo's pending invitations.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, invitations: {id: number, login: string, permission: string}[]}|{ok: false, kind: string, why: string}>}
 */
async function invitationsOf(gh, owner, repo, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner, repo });
  if (bad) return bad;
  const full = repoOf(owner, repo);
  const r = await api(gh, 'GET', `repos/${full}/invitations?per_page=${PAGE}`, { button, org: owner, doing: `list the invitations to ${full}` });
  if (!r.ok) return adminRefusal(r, owner, full) || r;
  const invitations = list(r.data).filter(i => isObj(i) && idOf(i.id) !== null && isObj(i.invitee) && LOGIN.test(str(i.invitee.login)))
    .map(i => ({ id: idOf(i.id), login: i.invitee.login, permission: clean(i.permissions, 20) }));
  return { ok: true, invitations };
}

/**
 * Takes back one pending invitation to a repo. A 404 is one that is no longer there.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {number|string} id
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, cancelled: boolean}|{ok: false, kind: string, why: string}>}
 */
async function cancelInvitation(gh, owner, repo, id, { button = 'Remove' } = {}) {
  const bad = checkNames({ owner, repo });
  if (bad) return bad;
  const n = idOf(id);
  if (n === null) return shape('Covort did not ask GitHub, as that invitation id is not a number.');
  const full = repoOf(owner, repo);
  const r = await api(gh, 'DELETE', `repos/${full}/invitations/${n}`, { button, org: owner, doing: `take back the invitation to ${full}` });
  if (r.status === 404) return { ok: true, cancelled: false };
  if (!r.ok) return adminRefusal(r, owner, full) || r;
  return { ok: true, cancelled: true };
}

/**
 * Whether a login is a member of an organization: 204 yes, 404 no.
 * @param {Function} gh
 * @param {string} org
 * @param {string} login
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, member: boolean}|{ok: false, kind: string, why: string}>}
 */
async function orgMember(gh, org, login, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner: org, login });
  if (bad) return bad;
  const r = await api(gh, 'GET', `orgs/${org}/members/${login}`, { button, org, doing: `say whether ${login} is in ${org}` });
  if (r.status === 404) return { ok: true, member: false };
  if (!r.ok) return r;
  return { ok: true, member: r.status === 204 };
}

/**
 * Everyone who can reach a repo, however they got there, with their admin and push.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, people: {login: string, admin: boolean, push: boolean, role: string}[]}|{ok: false, kind: string, why: string}>}
 */
async function collaborators(gh, owner, repo, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner, repo });
  if (bad) return bad;
  const full = repoOf(owner, repo);
  const r = await api(gh, 'GET', `repos/${full}/collaborators?affiliation=all&per_page=${PAGE}`, { button, org: owner, doing: `list who can reach ${full}` });
  if (!r.ok) return r;
  const people = list(r.data).filter(p => isObj(p) && LOGIN.test(str(p.login))).map(p => {
    const perms = isObj(p.permissions) ? p.permissions : {};
    return { login: p.login, admin: perms.admin === true, push: perms.admin === true || perms.push === true, role: clean(p.role_name, 20) };
  });
  return { ok: true, people };
}

/**
 * The invitations waiting for the signed-in person, each with its repo and who sent it.
 * @param {Function} gh
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, invitations: {id: number, repo: string, inviter: {login: string, name: string}}[]}|{ok: false, kind: string, why: string}>}
 */
async function myInvitations(gh, { button = 'Join' } = {}) {
  const r = await api(gh, 'GET', `user/repository_invitations?per_page=${PAGE}`, { button, doing: 'list your invitations' });
  if (!r.ok) return r;
  const invitations = list(r.data).map(i => {
    const named = isObj(i) && isObj(i.repository) ? parseRepo(i.repository.full_name) : null;
    const who = isObj(i) && isObj(i.inviter) ? i.inviter : {};
    if (!named || idOf(i.id) === null) return null;
    return { id: idOf(i.id), repo: repoOf(named.owner, named.name), inviter: { login: LOGIN.test(str(who.login)) ? who.login : '', name: clean(who.name, NAME_MAX) } };
  }).filter(Boolean);
  return { ok: true, invitations };
}

/**
 * Accepts one of the signed-in person's invitations. A 404 is one no longer waiting (accepted or taken back).
 * @param {Function} gh
 * @param {number|string} id
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, accepted: boolean}|{ok: false, kind: string, why: string}>}
 */
async function acceptInvitation(gh, id, { button = 'Join' } = {}) {
  const n = idOf(id);
  if (n === null) return shape('Covort did not ask GitHub, as that invitation id is not a number.');
  const r = await api(gh, 'PATCH', `user/repository_invitations/${n}`, { button, doing: 'accept the invitation' });
  if (r.status === 404) return { ok: true, accepted: false };
  if (!r.ok) return r;
  return { ok: true, accepted: true };
}

/**
 * The repos the signed-in person reaches as a collaborator or an organization member whose name ends in suffix
 * (case aside), from at most 3 pages of 100.
 * @param {Function} gh
 * @param {{suffix?: string}} [what]
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, repos: {repo: string, owner: string, name: string, private: boolean, admin: boolean, push: boolean}[]}|{ok: false, kind: string, why: string}>}
 */
async function myRepos(gh, { suffix = REPO_SUFFIX } = {}, { button = 'Join' } = {}) {
  if (!SUFFIX.test(str(suffix))) return shape('Covort looks only for repos whose name ends in a dash and plain letters, such as -covort.');
  const repos = [];
  for (let page = 1; page <= PAGES_MAX; page++) {
    const r = await api(gh, 'GET', `user/repos?affiliation=collaborator,organization_member&per_page=${PAGE}&page=${page}`, { button, doing: 'list your repos' });
    if (!r.ok) return r;
    const items = list(r.data);
    for (const d of items) {
      const named = isObj(d) ? parseRepo(d.full_name) : null;
      if (!named || !lower(named.name).endsWith(suffix)) continue;
      const perms = isObj(d.permissions) ? d.permissions : {};
      repos.push({ repo: repoOf(named.owner, named.name), owner: named.owner, name: named.name, private: d.private === true, admin: perms.admin === true, push: perms.admin === true || perms.push === true });
    }
    if (items.length < PAGE) break;
  }
  return { ok: true, repos };
}

/**
 * One file on a repo's main branch, as raw text with any byte order mark taken off; a missing file (or repo, or
 * branch) is exists: false. The path is plain names joined by /, with no dot names.
 * @param {Function} gh
 * @param {string} owner
 * @param {string} repo
 * @param {string} file such as workspace.json or claude/README.md
 * @param {{button?: string}} [o]
 * @returns {Promise<{ok: true, exists: boolean, text: string}|{ok: false, kind: string, why: string}>}
 */
async function readFile(gh, owner, repo, file, { button = DEFAULT_BUTTON } = {}) {
  const bad = checkNames({ owner, repo });
  if (bad) return bad;
  if (!FILE_PATH.test(str(file)) || str(file).split('/').some(p => DEVICE.test(p))) return shape('Covort did not ask GitHub, as that file path is not plain names joined by /.');
  const full = repoOf(owner, repo);
  const r = await api(gh, 'GET', `repos/${full}/contents/${file}?ref=main`, { accept: ACCEPTS[0], button, org: owner, doing: `send ${file} of ${full}` });
  if (r.status === 404) return { ok: true, exists: false, text: '' };
  if (!r.ok) return r;
  if (r.text.length > FILE_MAX) return fail({ ...r, kind: 'tooBig' }, `${file} in ${full} is larger than Covort reads.`);
  return { ok: true, exists: true, text: r.text.charCodeAt(0) === 0xfeff ? r.text.slice(1) : r.text };
}

/**
 * {owner, name} from Owner/repo, github.com/Owner/repo, or an https or ssh address of a repo on github.com; null for
 * anything else, a name that breaks GitHub's rules, or an address with a sign-in, a query or more parts.
 * @param {string} text
 * @returns {{owner: string, name: string}|null}
 */
function parseRepo(text) {
  const s = str(text).trim();
  if (!s || s.length > 300) return null;
  const m = /^(?:(?:https:\/\/(?:www\.)?)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)?([^/\s:@?#]+)\/([^/\s:@?#]+?)(?:\.git)?\/?$/i.exec(s);
  if (!m || !OWNER.test(m[1]) || !isRepoName(m[2])) return null;
  return { owner: m[1], name: m[2] };
}

module.exports = {
  findGh, makeGh, ghEnv, api, parseResponse, scopesOf, sentences, explain, parseRepo, isRepoName,
  me, ownerKind, repoInfo, createRepo, basePermission, hasAccess, grant, revoke, invitationsOf, cancelInvitation, orgMember, collaborators,
  myInvitations, acceptInvitation, myRepos, readFile,
  isOwnCall, LOGIN, OWNER, REPO, ID, HIDDEN, REPO_SUFFIX, TIMEOUT_MS,
};
