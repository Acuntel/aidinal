'use strict';
// Keeps the person's own Claude Code setup in every sign-in slot (formats.md "Accounts, slots and usage"). A slot keeps
// its own sign-in (.credentials.json and .claude.json) and its own backups folder, which holds copies of that
// .claude.json; every other top-level folder of the home .claude is a directory junction (no admin rights needed), so
// projects, rules, skills, agents and memory are one set. settings.json, CLAUDE.md and keybindings.json are copied
// before each launch, since Claude Code may rewrite them. From the home .claude.json only the allow-listed keys are
// merged in: never the sign-in (oauthAccount), userID or email. A slot's own folder or file is never deleted: one with
// files in it is moved aside, and only an empty folder or a link is replaced.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const doctor = require('./doctor');
const paths = require('./paths');

const SHARED_KEYS = Object.freeze(['mcpServers', 'hasCompletedOnboarding', 'lastOnboardingVersion', 'theme', 'projects']);
const COPIED = Object.freeze(['settings.json', 'CLAUDE.md', 'keybindings.json']);
// Folders a slot keeps its own: its .claude.json backups, and anything named for credentials.
const OWN_FOLDER = /^backups$|credential/i;
const ASIDE = '.before-aidinal';
const SESSION_ID = /^[A-Za-z0-9-]{1,80}$/;
const MERGE_TRIES = 3;
const LONG_PREFIX = /^\\\\\?\\/;

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const isInside = (child, parent) => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// The real place of a folder, through any link on the way. One that is not there yet is its name under the real place
// of the nearest folder above it.
function realOf(fsx, p) {
  const abs = path.resolve(p);
  try { return fsx.realpathSync(abs); } catch { /* not there yet */ }
  const parent = path.dirname(abs);
  return parent === abs ? abs : path.join(realOf(fsx, parent), path.basename(abs));
}

// A slot and the folder it shares never overlap, by their paths or through a link, so no action ever lands in the
// person's own folder.
function refuseOverlap(fsx, homeClaude, slotDir) {
  const home = realOf(fsx, homeClaude), slot = realOf(fsx, slotDir);
  if (isInside(slotDir, homeClaude) || isInside(slot, home)) throw new Error('A slot cannot be inside the Claude Code folder it shares.');
  if (isInside(homeClaude, slotDir) || isInside(home, slot)) throw new Error('A slot cannot hold the Claude Code folder it shares.');
}

function lstatOf(fsx, p) { try { return fsx.lstatSync(p); } catch { return null; } }
function readOf(fsx, p) { try { return fsx.readFileSync(p); } catch { return null; } }
function linkTarget(fsx, p) { try { return String(fsx.readlinkSync(p)).replace(LONG_PREFIX, ''); } catch { return ''; } }
function isEmptyDir(fsx, p) { try { return fsx.readdirSync(p).length === 0; } catch { return false; } }

function asideName(fsx, p) {
  for (let n = 1; ; n++) {
    const name = p + ASIDE + (n > 1 ? `-${n}` : '');
    if (!lstatOf(fsx, name)) return name;
  }
}

function sharedFolders(fsx, homeClaude) {
  return fsx.readdirSync(homeClaude, { withFileTypes: true })
    .filter(e => (e.isDirectory() || e.isSymbolicLink()) && !OWN_FOLDER.test(e.name))
    .filter(e => { try { return fsx.statSync(path.join(homeClaude, e.name)).isDirectory(); } catch { return false; } })
    .map(e => e.name).sort();
}

// What one shared folder needs in the slot: nothing, a new junction, or the slot's own thing replaced or moved aside.
function folderAction(fsx, at, target) {
  const st = lstatOf(fsx, at);
  if (!st) return { op: 'junction', path: at, target };
  if (st.isSymbolicLink()) return paths.samePath(linkTarget(fsx, at), target) ? null : { op: 'relink', path: at, target };
  if (st.isDirectory() && isEmptyDir(fsx, at)) return { op: 'replace', path: at, target };
  return { op: 'aside', path: at, to: asideName(fsx, at), target };
}

/**
 * What it takes to make slotDir mirror homeClaude now: mkdir, junction, relink, replace, aside and copy actions, in the
 * order apply runs them. Nothing is changed here. Refused for a slot inside the folder it shares or holding it, by path
 * or through a link, and for a missing home.
 * @param {string} homeClaude the person's own .claude folder
 * @param {string} slotDir the slot folder
 * @param {object} [fsx] fs, or a stand-in for tests
 * @returns {object[]}
 */
function plan(homeClaude, slotDir, fsx = fs) {
  refuseOverlap(fsx, homeClaude, slotDir);
  const home = lstatOf(fsx, homeClaude);
  if (!home || !(home.isDirectory() || home.isSymbolicLink())) throw new Error(`The Claude Code folder to share was not found at ${homeClaude}.`);
  const actions = lstatOf(fsx, slotDir) ? [] : [{ op: 'mkdir', path: slotDir }];
  for (const name of sharedFolders(fsx, homeClaude)) {
    const action = folderAction(fsx, path.join(slotDir, name), path.join(homeClaude, name));
    if (action) actions.push(action);
  }
  for (const name of COPIED) {
    const from = path.join(homeClaude, name), to = path.join(slotDir, name);
    const text = readOf(fsx, from);
    const have = readOf(fsx, to);
    if (text !== null && !(have !== null && Buffer.compare(text, have) === 0)) actions.push({ op: 'copy', from, to });
  }
  return actions;
}

function copyWhole(fsx, from, to) {
  const tmp = `${to}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fsx.copyFileSync(from, tmp);
    fsx.renameSync(tmp, to);
  } catch (e) {
    try { fsx.unlinkSync(tmp); } catch { /* the temp file may never have been made */ }
    throw e;
  }
}

const RUN = {
  mkdir: (fsx, a) => fsx.mkdirSync(a.path, { recursive: true }),
  junction: (fsx, a) => fsx.symlinkSync(a.target, a.path, 'junction'),
  // A link is removed as a link: unlink never follows it into the folder it points to.
  relink: (fsx, a) => { fsx.unlinkSync(a.path); fsx.symlinkSync(a.target, a.path, 'junction'); },
  replace: (fsx, a) => { fsx.rmdirSync(a.path); fsx.symlinkSync(a.target, a.path, 'junction'); },
  aside: (fsx, a) => { fsx.renameSync(a.path, a.to); fsx.symlinkSync(a.target, a.path, 'junction'); },
  copy: (fsx, a) => copyWhole(fsx, a.from, a.to),
};

function sayFailed(a, e) {
  const name = path.basename(a.path || a.to || '');
  return a.op === 'copy' ? `Aidinal could not copy ${name} into the slot (${why(e)}).` : `Aidinal could not share the ${name} folder with the slot (${why(e)}).`;
}

/**
 * Runs the actions plan gave, in order. One that fails is named in problems and the rest still run.
 * @param {object[]} actions
 * @param {object} [fsx]
 * @returns {{done: number, problems: string[]}}
 */
function apply(actions, fsx = fs) {
  let done = 0;
  const problems = [];
  for (const a of Array.isArray(actions) ? actions : []) {
    if (!a || !Object.hasOwn(RUN, a.op)) continue;
    try { RUN[a.op](fsx, a); done += 1; } catch (e) { problems.push(sayFailed(a, e)); }
  }
  return { done, problems };
}

const clone = v => JSON.parse(JSON.stringify(v));

function trustFrom(slot, home) {
  const trusted = Object.entries(isObj(home.projects) ? home.projects : {}).filter(([, p]) => isObj(p) && p.hasTrustDialogAccepted === true).map(([k]) => k);
  if (!trusted.length) return slot;
  const projects = isObj(slot.projects) ? slot.projects : {};
  const added = Object.fromEntries(trusted.map(k => [k, { ...(isObj(projects[k]) ? projects[k] : {}), hasTrustDialogAccepted: true }]));
  return { ...slot, projects: { ...projects, ...added } };
}

const MERGE = {
  mcpServers: (s, h) => (isObj(h.mcpServers) ? { ...s, mcpServers: { ...(isObj(s.mcpServers) ? s.mcpServers : {}), ...clone(h.mcpServers) } } : s),
  hasCompletedOnboarding: (s, h) => (h.hasCompletedOnboarding === true ? { ...s, hasCompletedOnboarding: true } : s),
  lastOnboardingVersion: (s, h) => (typeof h.lastOnboardingVersion === 'string' && h.lastOnboardingVersion ? { ...s, lastOnboardingVersion: h.lastOnboardingVersion } : s),
  theme: (s, h) => (typeof h.theme === 'string' && h.theme ? { ...s, theme: h.theme } : s),
  projects: trustFrom,
};

/**
 * The slot's .claude.json with the allow-listed keys of the home one merged in: mcpServers (the home's win), finished
 * onboarding and its version, the theme, and each project's trust. Nothing else, so never oauthAccount, userID or email.
 * @param {object} homeJson
 * @param {object} slotJson
 * @param {string[]} [keys] a part of SHARED_KEYS; any other key is ignored
 * @returns {object} a new object
 */
function syncGlobal(homeJson, slotJson, keys = SHARED_KEYS) {
  const home = isObj(homeJson) ? homeJson : {};
  const start = isObj(slotJson) ? { ...slotJson } : {};
  return (Array.isArray(keys) ? keys : []).filter(k => SHARED_KEYS.includes(k)).reduce((next, k) => MERGE[k](next, home), start);
}

function readText(fsx, file) { try { return fsx.readFileSync(file, 'utf8'); } catch { return null; } }
function parseObj(text) { try { const v = JSON.parse(text.replace(/^\uFEFF/, '')); return isObj(v) ? v : null; } catch { return null; } }

function writeIfSame(fsx, file, before, text) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fsx.writeFileSync(tmp, text);
  if (readText(fsx, file) !== before) { try { fsx.unlinkSync(tmp); } catch { /* gone already */ } return false; }
  fsx.renameSync(tmp, file);
  return true;
}

/**
 * Merges the home .claude.json into the slot's, written whole through a temp file. When the slot file changes while
 * the merge is made (Claude Code writes it while it runs), the merge is made again from the new file.
 * @param {string} homeFile
 * @param {string} slotFile
 * @param {object} [fsx]
 * @returns {{changed: boolean, problem: string}}
 */
function syncGlobalFile(homeFile, slotFile, fsx = fs) {
  const home = parseObj(readText(fsx, homeFile) || '') || {};
  for (let i = 0; i < MERGE_TRIES; i++) {
    const before = readText(fsx, slotFile);
    const slot = before === null ? {} : parseObj(before);
    if (slot === null) return { changed: false, problem: `The slot's .claude.json at ${slotFile} could not be read, so it was left as it is.` };
    const next = syncGlobal(home, slot);
    if (before !== null && JSON.stringify(next) === JSON.stringify(slot)) return { changed: false, problem: '' };
    try {
      if (writeIfSame(fsx, slotFile, before, JSON.stringify(next, null, 2) + '\n')) return { changed: true, problem: '' };
    } catch (e) {
      return { changed: false, problem: `Aidinal could not write the slot's .claude.json (${why(e)}).` };
    }
  }
  return { changed: false, problem: 'The slot\'s .claude.json kept changing, so it is merged at the next start.' };
}

/**
 * Whether Claude Code on this slot would start with no first-run screen for the work folder: finished onboarding, a
 * theme, and trust for the folder or a parent.
 * @param {object} slotJson
 * @param {string} cwd
 * @returns {{ok: boolean, missing: string[]}}
 */
function ready(slotJson, cwd) {
  const j = isObj(slotJson) ? slotJson : {};
  const missing = [];
  if (j.hasCompletedOnboarding !== true) missing.push('onboarding');
  if (!(typeof j.theme === 'string' && j.theme)) missing.push('theme');
  if (!doctor.trusted(j, cwd)) missing.push('trust');
  return { ok: missing.length === 0, missing };
}

/**
 * plan, apply and the .claude.json merge for one slot, as done before each launch.
 * @param {{homeClaude: string, homeJson: string, slotDir: string, fsx?: object}} o
 * @returns {{problems: string[]}}
 */
function mirror({ homeClaude, homeJson, slotDir, fsx = fs }) {
  let actions;
  try { actions = plan(homeClaude, slotDir, fsx); } catch (e) { return { problems: [`${why(e)}.`] }; }
  const done = apply(actions, fsx);
  const merged = lstatOf(fsx, slotDir) ? syncGlobalFile(homeJson, path.join(slotDir, '.claude.json'), fsx) : { problem: '' };
  return { problems: [...done.problems, ...(merged.problem ? [merged.problem] : [])] };
}

/**
 * Whether a chat can be resumed on this Claude Code folder: <dir>/projects/<any project>/<session>.jsonl exists. A slot
 * reaches the person's chats through its shared projects folder.
 * @param {string} configDir
 * @param {string} session
 * @param {object} [fsx]
 * @returns {boolean}
 */
function hasSession(configDir, session, fsx = fs) {
  if (typeof session !== 'string' || !SESSION_ID.test(session) || !configDir) return false;
  const projects = path.join(configDir, 'projects');
  let folders = [];
  try { folders = fsx.readdirSync(projects); } catch { return false; }
  return folders.some(f => { try { return fsx.statSync(path.join(projects, f, `${session}.jsonl`)).isFile(); } catch { return false; } });
}

module.exports = { plan, apply, syncGlobal, syncGlobalFile, ready, mirror, hasSession, SHARED_KEYS, COPIED };
