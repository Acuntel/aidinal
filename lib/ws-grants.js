'use strict';
// The repos Covort itself gave each GitHub login (security review M2, 2026-12-18), kept on this computer only, in
// <data>/workspaces/<id>/grants.json: {v: 1, grants: [{github, repos: ["Owner/repo"], at}]}. workspace.json can be
// edited by anyone in the workspace, so Remove takes back only what this ledger says this computer gave, never what a
// workspace.json lists. A ledger read from disk is checked like any file: what does not read as a grant is left out.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const github = require('./github');

const FILE = 'grants.json';
const VERSION = 1;
const MAX_LOGINS = 200;
const MAX_REPOS = 20;
const MAX_BYTES = 256 * 1024;
const WS_ID = /^[a-z0-9-]{1,40}$/;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const lower = v => str(v).toLowerCase();

/**
 * An empty ledger.
 * @returns {{v: number, grants: object[]}}
 */
const empty = () => ({ v: VERSION, grants: [] });

/**
 * Where a workspace's ledger lives: its own folder under the data folder.
 * @param {string} dataDir the app's data folder, a full path
 * @param {string} id the workspace id
 * @returns {string}
 */
function fileFor(dataDir, id) {
  if (!path.isAbsolute(str(dataDir))) throw new Error('The grant ledger needs the app\'s data folder.');
  if (!WS_ID.test(str(id))) throw new Error('The grant ledger needs a workspace id.');
  return path.join(dataDir, 'workspaces', id, FILE);
}

// Owner/repo, each once (case aside), the first spelling kept, at most 20.
function reposOnly(repos) {
  const out = [];
  for (const repo of list(repos)) {
    const r = github.parseRepo(str(repo));
    const full = r ? `${r.owner}/${r.name}` : '';
    if (full && !out.some(x => lower(x) === lower(full))) out.push(full);
  }
  return out.slice(0, MAX_REPOS);
}

function checkedGrant(g) {
  if (!isObj(g) || !github.LOGIN.test(str(g.github))) return null;
  const repos = reposOnly(g.repos);
  return repos.length ? { github: g.github, repos, at: Number.isFinite(g.at) ? g.at : 0 } : null;
}

/**
 * The ledger in a file, checked; empty when there is none, it cannot be read, or it is not version 1.
 * @param {string} file
 * @returns {{v: number, grants: {github: string, repos: string[], at: number}[]}}
 */
function read(file) {
  try {
    if (fs.statSync(file).size > MAX_BYTES) return empty();
  } catch {
    return empty();
  }
  const raw = atomic.readJson(file, null);
  if (!isObj(raw) || raw.v !== VERSION) return empty();
  return { v: VERSION, grants: list(raw.grants).map(checkedGrant).filter(Boolean).slice(-MAX_LOGINS) };
}

/**
 * Writes the ledger whole, so a reader never sees half of it.
 * @param {string} file
 * @param {{v: number, grants: object[]}} ledger
 */
function save(file, ledger) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomic.writeJsonAtomic(file, { v: VERSION, grants: list(isObj(ledger) ? ledger.grants : []).map(checkedGrant).filter(Boolean) });
}

/**
 * The repos Covort gave a login, as recorded here.
 * @param {{grants: object[]}} ledger
 * @param {string} login
 * @returns {string[]}
 */
function grantsOf(ledger, login) {
  const g = list(isObj(ledger) ? ledger.grants : []).find(x => isObj(x) && lower(x.github) === lower(login));
  return g ? [...g.repos] : [];
}

/**
 * The ledger with repos Covort just gave a login added to what it gave before; the newest last, at most 200 logins.
 * The ledger given is not changed. Throws a sentence for a login that is not one.
 * @param {{grants: object[]}} ledger
 * @param {{github: string, repos: string[], at: number}} grant
 * @returns {{v: number, grants: object[]}}
 */
function withGrant(ledger, { github: login, repos, at }) {
  if (!github.LOGIN.test(str(login))) throw new Error(`"${str(login).slice(0, 40)}" is not a GitHub username.`);
  const given = reposOnly(repos);
  if (!given.length) return ledger;
  const all = list(isObj(ledger) ? ledger.grants : []);
  const had = grantsOf(ledger, login);
  const next = { github: login, repos: reposOnly([...had, ...given]), at: Number.isFinite(at) ? at : 0 };
  return { v: VERSION, grants: [...all.filter(g => lower(g.github) !== lower(login)), next].slice(-MAX_LOGINS) };
}

/**
 * The ledger without a login's grants, or with only those Remove could not take back (keep). The ledger given is not
 * changed.
 * @param {{grants: object[]}} ledger
 * @param {string} login
 * @param {string[]} [keep]
 * @returns {{v: number, grants: object[]}}
 */
function without(ledger, login, keep = []) {
  const all = list(isObj(ledger) ? ledger.grants : []);
  const kept = reposOnly(keep);
  return { v: VERSION, grants: all.flatMap(g => (lower(g.github) !== lower(login) ? [g] : kept.length ? [{ ...g, repos: kept }] : [])) };
}

module.exports = { FILE, empty, fileFor, read, save, grantsOf, withGrant, without };
