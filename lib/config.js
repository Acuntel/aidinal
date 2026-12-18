// This computer's own settings: <userData>/config.json. Every key the build uses has a default and a check here.
// A broken file is kept as config.json.bad and reported; keys this build does not know are kept as they are.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const atomic = require('./atomic');
const paths = require('./paths');
const ram = require('./hook-ram');

const FILE = 'config.json';
const BAD_SUFFIX = '.bad';
const BAD = Symbol('bad');
const MAX_ENV = 50;
const MAX_LIST = 50;
const MAX_TEXT = 4000;
const MAX_COMPUTER_ID = 40;            // as paths' orb ids allow
const NO_PERSON_ID = 'owner';

function deepFreeze(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); }
  return o;
}

// The MCP tools the guard sees: every one but the twelve of Covort's own computer server (lib/computer-tools.js), which
// the guard only ever allows, so each of their calls skips a PowerShell start. Any other tool under that server name
// still reaches the guard. The default before computer use, kept in older settings files, was LEGACY_MCP_MATCHER.
const COMPUTER_TOOL_NAMES = 'screenshot|click|move|drag|scroll|type|key|open_app|list_windows|focus_window|element_at|wait';
const MCP_MATCHER = `mcp__(?!computer__(?:${COMPUTER_TOOL_NAMES})$).*`;
const LEGACY_MCP_MATCHER = 'mcp__.*';

const DEFAULTS = deepFreeze({
  v: 1,
  person: { id: '', name: '', color: '' },
  computer: '',
  workdir: '',
  space: 'personal',
  look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' },
  voice: { transcribe: { cmd: [], cwd: '', tidy: false } },
  accounts: { switchAutomatically: false, slotsDir: '' },
  orb: { userSettings: true, todoTools: false, keepAnthropicEnv: false, statusLine: true, env: {} },
  guard: { mcpMatcher: MCP_MATCHER, driveLease: 'turn' },
  workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }],
  phone: { enabled: false, port: 47318, httpsPort: 8443 },
  live: { enabled: true, tools: ['^mcp__computer__', '^mcp__computer-use__', '^mcp__claude-in-chrome__computer$', '^mcp__remote-devices__computer'], corner: 'top-right' },
  shortcuts: { overrides: {}, runAhk: false },
  extraModels: [],
  // The memory gate (lib/hook-ram.js). keepFreeGb 0 is this computer's own default: an eighth of its memory.
  memory: { ...ram.MEMORY_DEFAULTS, heavy: [...ram.DEFAULT_HEAVY] },
});

// The two people this build is for. A new computer guesses its person from the account name; settings can change it.
const PEOPLE = deepFreeze([
  { id: 'sam', name: 'Sam', color: '#8ccbff' },
  { id: 'brady', name: 'Brady', color: '#e3a6ff' },
]);
const NEW_PERSON_COLOR = '#8ccbff';

// ---------- checks: each gives the cleaned value, or BAD ----------

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const noControl = s => !/[\u0000-\u001f\u007f]/.test(s);
const bool = v => (typeof v === 'boolean' ? v : BAD);
const num = (min, max) => v => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : BAD);
const int = (min, max) => v => (Number.isInteger(v) && v >= min && v <= max ? v : BAD);
const oneOf = (...xs) => v => (xs.includes(v) ? v : BAD);
const text = (max, re) => v => (typeof v === 'string' && v.length <= max && noControl(v) && (!re || re.test(v)) ? v : BAD);
const fullPathOrEmpty = v => (v === '' || (typeof v === 'string' && v.length <= 260 && noControl(v) && path.isAbsolute(v) && /^([A-Za-z]:[\\/]|\\\\)/.test(v)) ? v : BAD);

function regex(v) {
  if (typeof v !== 'string' || !v || v.length > 200 || !noControl(v)) return BAD;
  try { new RegExp(v); return v; } catch { return BAD; }
}

const listOf = (max, check) => v => {
  if (!Array.isArray(v) || v.length > max) return BAD;
  const out = v.map(check);
  return out.includes(BAD) ? BAD : out;
};

// Variables Covort sets itself can never come from the config.
const RESERVED_ENV = /^(AIDINAL_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_ENABLE_TODO_TOOLS$|PATH$)/i;
function envMap(v) {
  if (!isPlain(v) || Object.keys(v).length > MAX_ENV) return BAD;
  const ok = Object.entries(v).every(([k, val]) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) && !RESERVED_ENV.test(k) && typeof val === 'string' && val.length <= MAX_TEXT);
  return ok ? { ...v } : BAD;
}

// A workspace's code repo as Owner/repo (GitHub's names), never . or .. as the repo (WS brief decision 2).
const CODE_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const MAX_CODE_REPOS = 10;
// The optional keys of a workspace entry: its name (New workspace), its code repos kept until it is connected, the
// folder of the team's Claude Code files that Create puts in the private repo's claude/ folder, and joined, the repo
// Join set it to (context files waiting on this computer never move into a repo joined from Needs you), and ship, the
// person's own ship rule kept on this computer, which a teammate's edit of workspace.json cannot loosen.
function workspaceExtras(w) {
  if (w.name !== undefined && (text(60)(w.name) === BAD || !w.name.trim())) return false;
  if (w.joined !== undefined && (text(500)(w.joined) === BAD || !w.joined.trim())) return false;
  if (w.ship !== undefined && oneOf('ask', 'checks')(w.ship) === BAD) return false;
  if (w.repos !== undefined && listOf(MAX_CODE_REPOS, text(141, CODE_REPO))(w.repos) === BAD) return false;
  // A folder on this computer only: never a network share, which Windows would sign in to.
  return w.teamKit === undefined || (fullPathOrEmpty(w.teamKit) !== BAD && !/^[\\/]{2}/.test(w.teamKit));
}

function workspaceList(v) {
  if (!Array.isArray(v) || v.length > 20) return BAD;
  const ids = new Set();
  const out = [];
  for (const w of v) {
    if (!isPlain(w) || typeof w.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(w.id) || ids.has(w.id)) return BAD;
    const full = { remote: '', branch: 'mailbox', show: 'everyone', sync: true, ...w };
    if (text(500)(full.remote) === BAD || text(100, /^[\w./-]+$/)(full.branch) === BAD || oneOf('everyone', 'mine')(full.show) === BAD || bool(full.sync) === BAD) return BAD;
    if (!workspaceExtras(full)) return BAD;
    ids.add(w.id);
    out.push(full);
  }
  return out;
}

function modelList(v) {
  if (!Array.isArray(v) || v.length > MAX_LIST) return BAD;
  return v.every(m => isPlain(m) && typeof m.id === 'string' && /^[a-z0-9-]{1,40}$/.test(m.id)) ? v.map(m => ({ ...m })) : BAD;
}

function overrideMap(v) {
  if (!isPlain(v) || Object.keys(v).length > 200) return BAD;
  return Object.values(v).every(isPlain) ? JSON.parse(JSON.stringify(v)) : BAD;
}

const SCHEMA = [
  ['person.id', v => (v === '' ? v : text(32, /^[a-z][a-z0-9-]*$/)(v))],
  ['person.name', text(40)],
  ['person.color', v => (v === '' ? v : text(7, /^#[0-9a-fA-F]{6}$/)(v))],
  ['computer', v => (v === '' ? v : text(40, /^[a-z0-9]+$/)(v))],
  ['workdir', fullPathOrEmpty],
  ['space', text(40, /^[a-z0-9-]+$/)],
  ['look.jiggle', num(0, 1.2)],
  ['look.openDepth', num(0, 1)],
  ['look.view', oneOf('plain', 'terminal')],
  ['look.reduceMotion', oneOf('system', 'on', 'off')],
  ['voice.transcribe.cmd', listOf(32, text(2000))],
  ['voice.transcribe.cwd', fullPathOrEmpty],
  ['voice.transcribe.tidy', bool],
  ['accounts.switchAutomatically', bool],
  ['accounts.slotsDir', fullPathOrEmpty],
  ['orb.userSettings', bool],
  ['orb.todoTools', bool],
  ['orb.keepAnthropicEnv', bool],
  ['orb.statusLine', bool],
  ['orb.env', envMap],
  ['guard.mcpMatcher', regex],
  ['guard.driveLease', oneOf('turn', 'each')],
  ['workspaces', workspaceList],
  ['phone.enabled', bool],
  ['phone.port', int(1024, 65535)],
  ['phone.httpsPort', int(1, 65535)],
  ['live.enabled', bool],
  ['live.tools', listOf(MAX_LIST, regex)],
  ['live.corner', oneOf('top-right', 'top-left', 'bottom-right', 'bottom-left')],
  ['shortcuts.overrides', overrideMap],
  ['shortcuts.runAhk', bool],
  ['extraModels', modelList],
  ['memory.hold', bool],
  ['memory.keepFreeGb', v => (v === 0 ? v : num(...ram.LIMITS.keepFreeGb)(v))],
  ['memory.maxWaitMin', int(...ram.LIMITS.maxWaitMin)],
  ['memory.agentMb', int(...ram.LIMITS.costMb)],
  ['memory.buildMb', int(...ram.LIMITS.costMb)],
  ['memory.orbMb', int(...ram.LIMITS.costMb)],
  ['memory.heavy', listOf(ram.LIMITS.heavy, regex)],
];
const CHECKS = new Map(SCHEMA);
const KEYS = Object.freeze(SCHEMA.map(([k]) => k));
// Every group a key sits in, such as look and voice.transcribe.
const GROUPS = [...new Set(KEYS.flatMap(k => k.split('.').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('.'))))];

// ---------- reading and writing paths in plain objects, without changing them ----------

function getPath(obj, key) {
  let cur = obj;
  for (const part of key.split('.')) {
    if (!isPlain(cur) || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function setPath(obj, key, value) {
  const [head, ...rest] = key.split('.');
  const base = isPlain(obj) ? obj : {};
  return { ...base, [head]: rest.length ? setPath(base[head], rest.join('.'), value) : value };
}

const clone = v => JSON.parse(JSON.stringify(v));

/**
 * Checks raw settings against the build's keys. A value that is not valid goes back to its default with a problem
 * that names it. Keys this build does not know are kept. The input is never changed.
 * @returns {{config: object, problems: string[]}}
 */
function validate(raw) {
  if (!isPlain(raw)) return { config: clone(DEFAULTS), problems: ['The settings were not a group of settings, so the defaults are used.'] };
  const problems = [];
  for (const g of GROUPS) {
    const got = getPath(raw, g);
    if (got !== undefined && !isPlain(got)) problems.push(`The setting ${g} was not a group of settings, so its defaults are used.`);
  }
  let out = { ...clone(raw), v: 1 };
  for (const [key, check] of SCHEMA) {
    const got = getPath(raw, key);
    const value = got === undefined ? BAD : check(got);       // a key inside a group that is not a group reads as missing
    if (got !== undefined && value === BAD) problems.push(`The setting ${key} was not valid, so it is back to its default.`);
    out = setPath(out, key, clone(value === BAD ? getPath(DEFAULTS, key) : value));
  }
  return { config: out, problems };
}

/**
 * A new config with one setting changed. Unknown keys and values that are not valid are refused with a sentence.
 * @returns {object}
 */
function set(config, key, value) {
  const check = CHECKS.get(key);
  if (!check) throw new Error(`There is no setting called ${key}.`);
  const clean = check(value);
  if (clean === BAD) throw new Error(`That value is not valid for the setting ${key}.`);
  return setPath(clone(config), key, clone(clean));
}

/** Guesses who uses this computer from the account name: Sam and Brady are known, anyone else is named from it. */
function guessPerson(username) {
  const u = String(username || '').toLowerCase();
  const known = PEOPLE.find(p => u.startsWith(p.id));
  if (known) return { ...known };
  const id = u.replace(/[^a-z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 20) || 'owner';
  return { id, name: id.charAt(0).toUpperCase() + id.slice(1), color: NEW_PERSON_COLOR };
}

function accountName() {
  try { return os.userInfo().username; } catch { return ''; }
}

// The computer id is the person's id in letters and digits only, then pc and four hex digits, within 40 characters.
function computerIdFor(personId, rand) {
  const suffix = paths.newComputerId(rand);
  const base = String(personId || '').toLowerCase().replace(/[^a-z0-9]/g, '') || NO_PERSON_ID;
  return base.slice(0, MAX_COMPUTER_ID - suffix.length) + suffix;
}

// A new computer gets its person and its id once; both are then saved.
function withIdentity(config, deps) {
  let out = config;
  if (!out.person.id) {
    const guess = guessPerson(deps.username !== undefined ? deps.username : accountName());
    out = { ...out, person: { ...guess, name: out.person.name || guess.name, color: out.person.color || guess.color } };
  }
  if (!out.computer) out = { ...out, computer: computerIdFor(out.person.id, deps.rand || crypto.randomBytes) };
  return out;
}

const codeOf = e => (e && e.code) || String((e && e.message) || e).replace(/[.\s]+$/, '');

// missing: no file yet. unreadable: the file is there but could not be opened (held by another program, no access),
// so nothing about it is known. broken: it was read and is not a group of settings in JSON.
function readFile(file) {
  let textRead;
  try { textRead = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable', code: codeOf(e) }; }
  try {
    const raw = JSON.parse(textRead.replace(/^﻿/, ''));
    return isPlain(raw) ? { state: 'ok', raw } : { state: 'broken' };
  } catch {
    return { state: 'broken' };
  }
}

/** Copies the file to config.json.bad. @returns {string} empty when kept, else why it could not be */
function keepBad(file) {
  try { fs.copyFileSync(file, file + BAD_SUFFIX); return ''; } catch (e) { return codeOf(e); }
}

// A file that could not be opened is never written over: the defaults are used for this start only.
function unreadable(code, deps) {
  return {
    config: withIdentity(validate({}).config, deps),
    problems: [`Covort could not open your settings file (${code}), so it started with the default settings and left the file as it was.`],
    created: false,
    readOnly: true,
  };
}

/**
 * Loads this computer's config, writing it when it is new, broken or had values that were not valid. A file that
 * could not be opened, or whose .bad copy could not be kept, is never written over: readOnly is then true, and
 * nothing should save the config during this start.
 * @param {string} dataDir the userData folder
 * @param {{username?: string, rand?: Function}} deps
 * @returns {{config: object, problems: string[], created: boolean, readOnly: boolean}}
 */
function load(dataDir, deps = {}) {
  const file = path.join(dataDir, FILE);
  const read = readFile(file);
  if (read.state === 'unreadable') return unreadable(read.code, deps);
  const checked = validate(read.state === 'ok' ? read.raw : {});
  const config = withIdentity(checked.config, deps);
  const problems = [...checked.problems];
  const notKept = read.state === 'broken' || problems.length ? keepBad(file) : '';
  if (read.state === 'broken') problems.push(notKept
    ? `Your settings file could not be read, and Covort could not keep a copy of it (${notKept}), so it started with the default settings and left the file as it was.`
    : `Your settings file could not be read, so Covort started with the default settings and kept the old file as ${FILE}${BAD_SUFFIX}.`);
  else if (notKept) problems.push(`Covort could not keep a copy of your settings file (${notKept}), so those settings are fixed for this start only and the file was left as it was.`);
  const changed = read.state !== 'ok' || problems.length > 0 || config !== checked.config;
  if (changed && !notKept) {
    try { save(dataDir, config); } catch (e) { problems.push(`Covort could not save its settings (${codeOf(e)}).`); }
  }
  return { config, problems, created: read.state === 'missing', readOnly: Boolean(notKept) };
}

/** Saves a valid config whole, through a temp file and a rename. A config that is not valid is refused. */
function save(dataDir, config) {
  const { config: clean, problems } = validate(config);
  if (problems.length) throw new Error(problems[0]);
  return atomic.writeJsonAtomic(path.join(dataDir, FILE), clean);
}

module.exports = { DEFAULTS, KEYS, PEOPLE, load, save, validate, set, guessPerson, FILE, LEGACY_MCP_MATCHER };
