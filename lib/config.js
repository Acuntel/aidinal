// This computer's own settings: <userData>/config.json. Every key the build uses has a default and a check here.
// A broken file is kept as config.json.bad and reported; keys this build does not know are kept as they are.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const atomic = require('./atomic');
const paths = require('./paths');

const FILE = 'config.json';
const BAD_SUFFIX = '.bad';
const BAD = Symbol('bad');
const MAX_ENV = 50;
const MAX_LIST = 50;
const MAX_TEXT = 4000;

function deepFreeze(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); }
  return o;
}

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
  guard: { mcpMatcher: 'mcp__.*', driveLease: 'turn' },
  workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }],
  phone: { enabled: false, port: 47318, httpsPort: 8443 },
  live: { enabled: true, tools: ['^mcp__computer-use__', '^mcp__claude-in-chrome__computer$', '^mcp__remote-devices__computer'], corner: 'top-right' },
  shortcuts: { overrides: {}, runAhk: false },
  extraModels: [],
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

// Variables Aidinal sets itself can never come from the config.
const RESERVED_ENV = /^(AIDINAL_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_ENABLE_TODO_TOOLS$|PATH$)/i;
function envMap(v) {
  if (!isPlain(v) || Object.keys(v).length > MAX_ENV) return BAD;
  const ok = Object.entries(v).every(([k, val]) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) && !RESERVED_ENV.test(k) && typeof val === 'string' && val.length <= MAX_TEXT);
  return ok ? { ...v } : BAD;
}

function workspaceList(v) {
  if (!Array.isArray(v) || v.length > 20) return BAD;
  const ids = new Set();
  const out = [];
  for (const w of v) {
    if (!isPlain(w) || typeof w.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(w.id) || ids.has(w.id)) return BAD;
    const full = { remote: '', branch: 'mailbox', show: 'everyone', sync: true, ...w };
    if (text(500)(full.remote) === BAD || text(100, /^[\w./-]+$/)(full.branch) === BAD || oneOf('everyone', 'mine')(full.show) === BAD || bool(full.sync) === BAD) return BAD;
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

// A new computer gets its person and its id once; both are then saved.
function withIdentity(config, deps) {
  let out = config;
  if (!out.person.id) {
    const guess = guessPerson(deps.username !== undefined ? deps.username : accountName());
    out = { ...out, person: { ...guess, name: out.person.name || guess.name, color: out.person.color || guess.color } };
  }
  if (!out.computer) out = { ...out, computer: out.person.id + paths.newComputerId(deps.rand || crypto.randomBytes) };
  return out;
}

function readFile(file) {
  let textRead;
  try { textRead = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { state: 'missing' } : { state: 'broken' }; }
  try {
    const raw = JSON.parse(textRead.replace(/^﻿/, ''));
    return isPlain(raw) ? { state: 'ok', raw } : { state: 'broken' };
  } catch {
    return { state: 'broken' };
  }
}

function keepBad(file) {
  try { fs.copyFileSync(file, file + BAD_SUFFIX); return true; } catch { return false; }
}

/**
 * Loads this computer's config, writing it when it is new, broken or had values that were not valid.
 * @param {string} dataDir the userData folder
 * @param {{username?: string, rand?: Function}} deps
 * @returns {{config: object, problems: string[], created: boolean}}
 */
function load(dataDir, deps = {}) {
  const file = path.join(dataDir, FILE);
  const read = readFile(file);
  const checked = validate(read.state === 'ok' ? read.raw : {});
  const config = withIdentity(checked.config, deps);
  const problems = [...checked.problems];
  if (read.state === 'broken' || problems.length) {
    const kept = keepBad(file);
    if (read.state === 'broken') problems.push(kept
      ? `Your settings file could not be read, so Aidinal started with the default settings and kept the old file as ${FILE}${BAD_SUFFIX}.`
      : 'Your settings file could not be read, so Aidinal started with the default settings.');
  }
  const changed = read.state !== 'ok' || problems.length > 0 || config !== checked.config;
  if (changed) {
    try { save(dataDir, config); } catch (e) { problems.push(`Aidinal could not save its settings (${e.code || e.message}).`); }
  }
  return { config, problems, created: read.state === 'missing' };
}

/** Saves a valid config whole, through a temp file and a rename. A config that is not valid is refused. */
function save(dataDir, config) {
  const { config: clean, problems } = validate(config);
  if (problems.length) throw new Error(problems[0]);
  return atomic.writeJsonAtomic(path.join(dataDir, FILE), clean);
}

module.exports = { DEFAULTS, KEYS, PEOPLE, load, save, validate, set, guessPerson, FILE };
