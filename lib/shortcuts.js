'use strict';
// The shortcuts file (shortcuts.json): one list of keys and gestures that drives an orb's own keys (lib/orb-keys.js),
// the Commands list on the settings page, and the key helper Aidinal writes for AutoHotkey v2 (toAhk, at the end).
// Owners: app keys are caught by the orb page; engine keys belong to the dictation program, which reports them in its
// hello; ahk keys work anywhere through the key helper. The chord rules are Brady's, ported from setup/pc/shortcuts.ahk
// (Down and Up), and the double-tap rules from dictation-repaste.ahk (DotStep and DotConfirm, in lib/orb-keys.js), so
// the helper and an orb behave as his scripts do. Nothing here starts a program.
const fs = require('fs');
const path = require('path');
const keys = require('./orb-keys');

const FILE = path.join(__dirname, '..', 'shortcuts.json');
const OWNERS = Object.freeze(['engine', 'app', 'ahk']);
const TYPES = Object.freeze(['press', 'hold', 'release', 'double', 'chord', 'mouse']);
const WHERE = Object.freeze(['orb', 'terminal', 'anywhere']);
const MOUSE = Object.freeze({ tap: 'Tap', double: 'Double tap', hold: 'Hold the orb', right: 'Right click' });
const GROUPS = Object.freeze([
  Object.freeze({ id: 'talking', title: 'Talking' }), Object.freeze({ id: 'text', title: 'Text and pictures' }),
  Object.freeze({ id: 'orbs', title: 'Orbs' }), Object.freeze({ id: 'anywhere', title: 'Anywhere on this computer' }),
]);
const MENU_GROUP = Object.freeze({ id: 'menus', title: 'In the menus' });
const AHK_ACTIONS = Object.freeze(['copy-or-paste', 'terminal', 'screenshot', 'last-shot', 'clear-box']);
const TIMINGS = keys.TIMINGS;
const TIMING_TOP_MS = 5000;
const ENGINE_KEY = keys.ENGINE_KEY;
const ID = /^[a-z][a-z0-9-]{0,40}$/;
const ACTION = /^[a-z][a-zA-Z0-9.-]{0,40}$/;
const CHORD_KEY = /^[A-Z0-9]$/;
const ENGINE_NAME = /^[a-z][a-z0-9-]{0,30}$/;
const KEY_NAME = /^[A-Z][A-Za-z0-9]{0,19}$/;
const LABEL_MAX = 60;
const SAY_MAX = 300;
const MENU_LABEL_MAX = 80;
const MAX_SHORTCUTS = 100;
const ENGINE_PLACES = Object.freeze({
  localflow: "You change it in LocalFlow's tray menu, under Talk key.",
  'ptt-dictate': "You change it in ptt-dictate's own settings.",
});
const NO_ENGINE = 'No dictation program has said hello yet, so Aidinal does not know the talk key.';
// AutoHotkey runs Brady's own scripts from setup/pc; Aidinal's helper is generated/aidinal.ahk.
const OWN_SCRIPTS = /(?:^|[\\/\s"'])(?:shortcuts|dictation-repaste|double-slash)\.ahk\b/i;
const AHK_PROCESS = /^autohotkey(?:64|32|u64|u32|a32)?(?:_uia)?\.exe$/i;

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const shownId = v => (typeof v === 'string' ? v.slice(0, 40) : 'with no id');
const clone = v => JSON.parse(JSON.stringify(v));

// ---------- checking entries ----------

function pressProblem(g, owner) {
  const k = keys.parseKey(g.key);
  if (!k) return `names a key Aidinal does not know (${String(g.key).slice(0, 40)})`;
  if (owner === 'app' && keys.comboText(k) === 'Ctrl+T') return 'takes Ctrl+T, and Plain Ctrl+T always reaches Claude Code';
  return '';
}

function heldKeyProblem(g, owner) {
  if (owner === 'engine') return g.key === ENGINE_KEY ? '' : `belongs to the dictation program, whose key is always ${ENGINE_KEY}`;
  return g.key === ENGINE_KEY || keys.keyName(g.key) ? '' : 'names a key Aidinal does not know';
}

function chordProblem(g) {
  const ok = Array.isArray(g.keys) && g.keys.length === 2 && g.keys.every(k => typeof k === 'string' && CHORD_KEY.test(k)) && g.keys[0] !== g.keys[1];
  if (!ok) return 'needs two different keys, each a capital letter or a digit';
  return g.twice === undefined || g.twice === true ? '' : 'has a twice that is not true';
}

function gestureProblem(g, owner) {
  if (!isPlain(g) || !TYPES.includes(g.type)) return `needs a gesture of one of these types: ${TYPES.join(', ')}`;
  if (g.type === 'press') return pressProblem(g, owner);
  if (g.type === 'chord') return chordProblem(g);
  if (g.type === 'mouse') return Object.prototype.hasOwnProperty.call(MOUSE, g.button) ? '' : 'needs a mouse button of tap, double, hold or right';
  return heldKeyProblem(g, owner);
}

function ownerProblem(e) {
  if (e.owner === 'ahk') {
    if (!['chord', 'double'].includes(e.gesture.type)) return 'belongs to the key helper, which knows chords and double taps only';
    if (!AHK_ACTIONS.includes(e.action)) return `needs an action the key helper knows (${AHK_ACTIONS.join(', ')})`;
    if (e.gesture.type === 'double' && e.where !== 'terminal') return 'is a double tap for the key helper, which watches Windows Terminal only';
  }
  if (e.owner === 'app' && e.where !== 'orb') return 'is an app key, and app keys work in orbs';
  return '';
}

/** The problem with one entry, as the end of a sentence, or ''. */
function entryProblem(e) {
  if (!isPlain(e)) return 'is not a shortcut';
  if (!OWNERS.includes(e.owner)) return `needs an owner of ${OWNERS.join(', ')}`;
  if (!GROUPS.some(g => g.id === e.group)) return `needs a group the Commands list shows (${GROUPS.map(g => g.id).join(', ')})`;
  if (!isText(e.label, LABEL_MAX)) return `needs a label of at most ${LABEL_MAX} characters`;
  if (e.say !== undefined && !isText(e.say, SAY_MAX)) return `has a say line that is not a sentence of at most ${SAY_MAX} characters`;
  if (e.where !== undefined && !WHERE.includes(e.where)) return `has a where that is not ${WHERE.join(', ')}`;
  if (e.action !== undefined && (typeof e.action !== 'string' || !ACTION.test(e.action))) return 'has an action that is not a short name';
  return gestureProblem(e.gesture, e.owner) || ownerProblem(e);
}

// formats.md writes a shortcut as {id, say?, gesture, where?, action?, owner}. An entry without a group or label gets
// them: the group from its owner and where, the label from the first short sentence of its say, else from its id. A
// key-helper entry with no action, named for one (copy-or-paste), does that action. Given values are checked as before.
const groupFor = e => (e.owner === 'engine' ? 'talking' : e.owner === 'ahk' || ['terminal', 'anywhere'].includes(e.where) ? 'anywhere' : 'orbs');

function labelFor(e) {
  const first = typeof e.say === 'string' ? (/^([^.]+)\./.exec(e.say.trim()) || ['', ''])[1].trim() : '';
  const words = typeof e.id === 'string' ? e.id.replace(/-+/g, ' ') : '';
  return first && isText(first, LABEL_MAX) ? first : words.charAt(0).toUpperCase() + words.slice(1);
}

function withDefaults(e) {
  if (!isPlain(e)) return e;
  const named = e.owner === 'ahk' && e.action === undefined && AHK_ACTIONS.includes(e.id) ? { action: e.id } : {};
  return { ...e, group: e.group === undefined ? groupFor(e) : e.group, label: e.label === undefined ? labelFor(e) : e.label, ...named };
}

function cleanEntry(e) {
  const out = { id: e.id, owner: e.owner, group: e.group, label: e.label.trim(), gesture: clone(e.gesture) };
  if (e.say !== undefined) out.say = e.say.trim();
  if (e.where !== undefined) out.where = e.where;
  if (e.action !== undefined) out.action = e.action;
  return out;
}

// The key a press or chord takes, so two shortcuts never share one.
function slotOf(e) {
  const g = e.gesture;
  if (g.type === 'press') return `press ${keys.comboText(keys.parseKey(g.key))}`;
  if (g.type === 'chord') return `chord ${[...g.keys].sort().join('')}${g.twice ? ' twice' : ''}`;
  if (g.type === 'double') return `double ${g.key} ${e.where || ''}`;
  return '';
}

function checkTimings(raw, problems) {
  const given = isPlain(raw) ? raw : {};
  return Object.fromEntries(Object.entries(TIMINGS).map(([name, value]) => {
    if (given[name] === undefined) return [name, value];
    if (Number.isInteger(given[name]) && given[name] >= 1 && given[name] <= TIMING_TOP_MS) return [name, given[name]];
    problems.push(`The timing ${name} must be a whole number of ms from 1 to ${TIMING_TOP_MS}, so it is back to ${value}.`);
    return [name, value];
  }));
}

function checkEntries(list, problems) {
  const kept = [], ids = new Set(), slots = new Map();
  for (const e of list.slice(0, MAX_SHORTCUTS)) {
    const id = isPlain(e) ? e.id : undefined;
    if (typeof id !== 'string' || !ID.test(id)) { problems.push(`A shortcut ${isPlain(e) ? `with the id ${shownId(id)}` : 'that is not a shortcut'} needs a short lowercase id, so it is left out.`); continue; }
    if (ids.has(id)) { problems.push(`There are two shortcuts called ${id}, so the second is left out.`); continue; }
    const filled = withDefaults(e);
    const problem = entryProblem(filled);
    if (problem) { problems.push(`The shortcut ${id} ${problem}, so it is left out.`); continue; }
    const slot = slotOf(filled);
    if (slot && slots.has(slot)) { problems.push(`The shortcut ${id} uses the same keys as ${slots.get(slot)}, so it is left out.`); continue; }
    ids.add(id);
    if (slot) slots.set(slot, id);
    kept.push(cleanEntry(filled));
  }
  if (list.length > MAX_SHORTCUTS) problems.push(`The shortcuts file holds more than ${MAX_SHORTCUTS} shortcuts, so the rest are left out.`);
  return kept;
}

/**
 * Checks a shortcuts file. A broken entry is left out and a bad timing goes back to its default, each with a sentence.
 * An entry in formats.md's shape, without a group or a label, gets them (withDefaults). The input is never changed.
 * @param {*} raw the parsed file
 * @returns {{file: {v: number, timings: object, shortcuts: object[]}, problems: string[]}}
 */
function validate(raw) {
  if (!isPlain(raw) || !Array.isArray(raw.shortcuts)) {
    return { file: { v: 1, timings: { ...TIMINGS }, shortcuts: [] }, problems: ['The shortcuts file is not a list of shortcuts, so no shortcuts are used.'] };
  }
  const problems = [];
  const timings = checkTimings(raw.timings, problems);
  const shortcuts = checkEntries(raw.shortcuts, problems);
  return { file: { v: 1, timings, shortcuts }, problems };
}

// ---------- the person's changes ----------

const sameKeys = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((k, i) => k === b[i]);
const partnerOf = (list, twice) => list.find(s => s.gesture.type === 'chord' && !s.gesture.twice && sameKeys(s.gesture.keys, twice.gesture.keys));

function changeOne(list, id, change, problems) {
  const at = list.findIndex(s => s.id === id);
  if (at < 0) { problems.push(`There is no shortcut called ${shownId(id)}, so its change is left out.`); return list; }
  const current = list[at];
  if (!isPlain(change)) { problems.push(`The change to ${id} is not a group of settings, so its default is kept.`); return list; }
  if (change.off === true) return list.filter(s => s.id !== id);
  if (current.owner === 'engine') { problems.push(`The talk key for ${id} is set in your dictation program, so the change to it is left out.`); return list; }
  if (current.gesture.twice) { problems.push(`The shortcut ${id} is the second tap of a chord and moves with it, so the change to it is left out.`); return list; }
  const next = { ...current, gesture: change.gesture };
  const problem = entryProblem(next);
  if (problem) { problems.push(`The change to ${id} ${problem}, so its default is kept.`); return list; }
  return list.map((s, i) => (i === at ? cleanEntry(next) : s));
}

// The first two shortcuts on the same keys, and the one that gives them up: a changed one (not one of before's own
// objects), never one that kept its default, and of two changed ones the later.
function clashIn(before, list) {
  const at = list.findIndex((s, i) => slotOf(s) && list.slice(0, i).some(h => slotOf(h) === slotOf(s)));
  if (at < 0) return null;
  const s = list[at], holder = list.find(h => slotOf(h) === slotOf(s));
  return before.includes(s) ? { loser: holder, keeper: s } : { loser: s, keeper: holder };
}

// A change never takes keys another shortcut keeps: a changed shortcut on another's keys gets its default back, with a
// sentence, one per round until no two share keys (the defaults never do), so changes that trade keys stand.
function settleClashes(before, after, problems) {
  let list = after;
  for (let round = 0; round <= after.length; round += 1) {
    const clash = clashIn(before, list);
    if (!clash) return list;
    problems.push(`The change to ${clash.loser.id} uses the same keys as ${clash.keeper.id}, so its default is kept.`);
    list = list.flatMap(s => (s !== clash.loser ? [s] : before.filter(b => b.id === s.id)));
  }
  return list.filter((s, i) => !slotOf(s) || list.findIndex(h => slotOf(h) === slotOf(s)) === i);
}

// A second tap follows its chord: it takes the chord's new keys, and goes when the chord is turned off.
function followChords(before, after) {
  return after.flatMap(s => {
    if (s.gesture.type !== 'chord' || !s.gesture.twice) return [s];
    const was = partnerOf(before, s);
    const now = was ? after.find(x => x.id === was.id) : null;
    return now ? [{ ...s, gesture: { ...s.gesture, keys: [...now.gesture.keys] } }] : [];
  });
}

function readFile(file) {
  try { return { raw: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) {
    return { problem: `The shortcuts file could not be read (${e.code || 'it is not JSON'}), so no shortcuts are used.` };
  }
}

/**
 * The shortcuts file with the person's changes (config.shortcuts.overrides, by id): {gesture} moves a key, {off: true}
 * turns one off. The talk key is the dictation program's, so it is never changed here.
 * @param {string} [file] the shortcuts file
 * @param {object} [overrides]
 * @returns {{v: number, timings: object, shortcuts: object[], problems: string[]}}
 */
function load(file = FILE, overrides = {}) {
  const read = readFile(file);
  if (read.problem) return { v: 1, timings: { ...TIMINGS }, shortcuts: [], problems: [read.problem] };
  const { file: checked, problems } = validate(read.raw);
  const changes = isPlain(overrides) ? Object.entries(overrides) : [];
  const changed = changes.reduce((list, [id, change]) => changeOne(list, id, change, problems), checked.shortcuts);
  // Clashes are settled before the second taps follow, so a second tap only ever pairs with its own chord.
  const shortcuts = followChords(checked.shortcuts, settleClashes(checked.shortcuts, changed, problems));
  return { v: 1, timings: checked.timings, shortcuts, problems };
}

// ---------- the Commands list ----------

/** 'LeftAlt' as people say it: 'Left Alt'. */
function keyLabel(name) {
  return String(name || '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
}

/**
 * The talk key a dictation program reported in its hello, how to show it, and where the person changes it.
 * @param {object|null} engine the hello: {engine, talkKey, askKey}
 * @returns {{name: string, key: string, label: string, askKey: string, where: string}}
 */
function talkKey(engine) {
  const ok = isPlain(engine) && typeof engine.talkKey === 'string' && KEY_NAME.test(engine.talkKey);
  if (!ok) return { name: '', key: '', label: '', askKey: '', where: NO_ENGINE };
  const name = typeof engine.engine === 'string' && ENGINE_NAME.test(engine.engine) ? engine.engine : '';
  const askKey = typeof engine.askKey === 'string' && KEY_NAME.test(engine.askKey) ? engine.askKey : '';
  const where = ENGINE_PLACES[name] || (name ? `You change it in ${name}'s own settings.` : 'You change it in your dictation program.');
  return { name, key: engine.talkKey, label: keyLabel(engine.talkKey), askKey, where };
}

function heldKeys(g, talk) {
  const named = g.key === ENGINE_KEY ? talk.label : keyLabel(g.key);
  if (g.type === 'hold') return [named ? `Hold ${named}` : 'Hold the talk key'];
  if (g.type === 'release') return ['Let go'];
  return named ? [named, named] : ['Talk key', 'Talk key'];
}

function keysOf(g, talk) {
  if (g.type === 'press') return keys.comboText(keys.parseKey(g.key)).split('+');
  if (g.type === 'chord') return [...g.keys];
  if (g.type === 'mouse') return [MOUSE[g.button]];
  if (g.type === 'double' && g.key !== ENGINE_KEY) return [g.key, g.key];
  return heldKeys(g, talk);
}

function rowFor(s, talk) {
  const isTalk = s.owner === 'engine' && s.gesture.type === 'hold';
  return { id: s.id, group: s.group, label: s.label, keys: keysOf(s.gesture, talk), after: s.gesture.twice ? 'twice' : '', note: isTalk ? talk.where : '', owner: s.owner };
}

function menuRows(menus) {
  const items = (list, keysText, prefix) => (Array.isArray(list) ? list : [])
    .filter(i => isPlain(i) && isText(i.label, MENU_LABEL_MAX))
    .map((i, n) => ({ id: `menu-${prefix}-${n + 1}`, group: MENU_GROUP.id, label: i.label.trim(), keys: [keysText], after: '', note: '', owner: 'app' }));
  const m = isPlain(menus) ? menus : {};
  return [...items(m.tray, 'Tray icon', 'tray'), ...items(m.orb, 'Right click', 'orb')];
}

/**
 * The Commands list: the shortcuts by group, then the items parts added to the tray and orb menus. The talk row shows the
 * key the dictation program reported and where to change it.
 * @param {object|object[]} shortcuts the loaded file, or its list
 * @param {{tray?: object[], orb?: object[]}} [menuItems] ctx.menus
 * @param {object|null} [engine] the dictation program's hello
 * @param {{helper?: string}} [opts] helper: a sentence about the key helper, shown under its group
 * @returns {{groups: Array<{id: string, title: string, note: string, rows: object[]}>}}
 */
function commandsList(shortcuts, menuItems = {}, engine = null, opts = {}) {
  const given = Array.isArray(shortcuts) ? shortcuts : isPlain(shortcuts) && Array.isArray(shortcuts.shortcuts) ? shortcuts.shortcuts : [];
  const list = given.map(withDefaults).filter(s => !entryProblem(s));
  const talk = talkKey(engine);
  const rows = list.map(s => rowFor(s, talk));
  const helper = isPlain(opts) && typeof opts.helper === 'string' ? opts.helper : '';
  const groups = GROUPS.map(g => ({ id: g.id, title: g.title, note: g.id === 'anywhere' ? helper : '', rows: rows.filter(r => r.group === g.id) }));
  const menus = menuRows(menuItems);
  return { groups: [...groups, { ...MENU_GROUP, note: '', rows: menus }].filter(g => g.rows.length) };
}

// ---------- chords, from setup/pc/shortcuts.ahk Down (196-262) and Up ----------

/** The key helper's chords: each pair of keys in both orders to its action, and the action two taps of a chord give. */
function chordTable(file) {
  const list = (isPlain(file) && Array.isArray(file.shortcuts) ? file.shortcuts : []).filter(s => s.owner === 'ahk' && isPlain(s.gesture) && s.gesture.type === 'chord');
  const singles = list.filter(s => !s.gesture.twice);
  const chords = {}, twiceOf = {};
  for (const s of singles) {
    const [a, b] = s.gesture.keys.map(k => k.toLowerCase());
    chords[a + b] = s.action;
    chords[b + a] = s.action;
  }
  for (const s of list.filter(x => x.gesture.twice)) {
    const partner = partnerOf(singles, s);
    if (partner) twiceOf[partner.action] = s.action;
  }
  const chordKeys = [...new Set(singles.flatMap(s => s.gesture.keys.map(k => k.toLowerCase())))].sort();
  return { chords, twiceOf, keys: chordKeys };
}

/** A fresh chord watch for the file's chords. */
function newChordState(file) {
  return { table: chordTable(file), pend: '', pendAt: 0, blocked: {}, lastCombo: -1e12, waiting: '' };
}

// 'z' a chord key went down, 'z up' it came up, 'ctrl+z' down with Ctrl, Alt or Win held, 'timer' the screenshot
// wait is over, and any other name another key went down.
function readChordEvent(ev, chordKeys) {
  const text = String(ev || '').toLowerCase();
  if (text === 'timer') return { kind: 'timer', key: '' };
  const up = /^(.+) up$/.exec(text);
  if (up) return { kind: chordKeys.includes(up[1]) ? 'up' : 'other-up', key: up[1] };
  const mod = /^(?:ctrl|alt|win)\+(.+)$/.exec(text);
  if (mod) return { kind: chordKeys.includes(mod[1]) ? 'mod' : 'other', key: mod[1] };
  return { kind: chordKeys.includes(text) ? 'down' : 'other', key: text };
}

const flushed = s => (s.pend ? { state: { ...s, pend: '' }, out: [{ do: 'type', key: s.pend }] } : { state: s, out: [] });

function combo(s, key, action, t, tm) {
  const base = { ...s, pend: '', blocked: { ...s.blocked, [s.pend]: true, [key]: true } };
  const second = s.table.twiceOf[action];
  if (second && s.waiting === action) return { state: { ...base, waiting: '', lastCombo: t }, out: [{ do: 'fire', action: second }] };
  if (t - s.lastCombo < tm.comboQuietMs) return { state: base, out: [] };
  if (second) return { state: { ...base, waiting: action }, out: [{ do: 'wait', ms: tm.shotWaitMs }] };
  return { state: { ...base, lastCombo: t }, out: [{ do: 'fire', action }] };
}

function down(s, key, t, tm) {
  if (s.blocked[key]) return { state: s, out: [] };
  if (s.pend === key) return { state: s, out: [] };                 // auto-repeat while held
  if (s.pend) {
    const action = s.table.chords[s.pend + key], dt = t - s.pendAt;
    if (action && (dt <= tm.fastMs || dt >= tm.holdMs)) return combo(s, key, action, t, tm);
    const f = flushed(s);
    return { state: { ...f.state, pend: key, pendAt: t }, out: f.out };
  }
  return { state: { ...s, pend: key, pendAt: t }, out: [] };
}

/**
 * One key event in the chord watch, as the key helper runs it.
 * @param {object} state from newChordState or the last step
 * @param {string} ev 'z', 'z up', 'ctrl+z', 'timer', or another key's name
 * @param {number} t ms
 * @param {object} [timings]
 * @returns {{state: object, out: Array<{do: 'type'|'pass'|'fire'|'wait', key?: string, action?: string, ms?: number}>}}
 */
function chordStep(state, ev, t, timings = TIMINGS) {
  const tm = { ...TIMINGS, ...(isPlain(timings) ? timings : {}) };
  const s = { ...state, blocked: { ...state.blocked } };
  const e = readChordEvent(ev, s.table.keys);
  if (e.kind === 'timer') return s.waiting ? { state: { ...s, waiting: '', lastCombo: t }, out: [{ do: 'fire', action: s.waiting }] } : { state: s, out: [] };
  if (e.kind === 'up') {
    const next = { ...s, blocked: { ...s.blocked, [e.key]: false } };
    return s.pend === e.key ? flushed(next) : { state: next, out: [] };
  }
  if (e.kind === 'other-up') return { state: s, out: [] };
  if (e.kind === 'mod' || e.kind === 'other') {
    if (e.kind === 'mod' && s.blocked[e.key]) return { state: s, out: [] };
    const f = flushed(s);
    return { state: f.state, out: [...f.out, { do: 'pass', key: e.key }] };
  }
  return down(s, e.key, t, tm);
}

// ---------- the key helper: where AutoHotkey is, and whether it may start ----------

/**
 * AutoHotkey v2 where its installer puts it, for everyone or for this person, or ''. The same places are tried on
 * every processor: AutoHotkey64 runs on Windows on Arm too.
 * @param {{env?: object, exists?: Function}} [deps]
 * @returns {string}
 */
function findAhk({ env = process.env, exists = fs.existsSync } = {}) {
  const roots = [env.ProgramFiles, env.ProgramW6432, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(r => typeof r === 'string' && r);
  const names = ['AutoHotkey64.exe', 'AutoHotkey32.exe', 'AutoHotkey.exe'];
  for (const root of roots) {
    for (const name of names) {
      const file = path.join(root, 'AutoHotkey', 'v2', name);
      try { if (exists(file)) return file; } catch { /* a folder that cannot be read has no AutoHotkey */ }
    }
  }
  return '';
}

/**
 * The processes PowerShell listed as JSON (one object or a list of {ProcessId, Name, CommandLine}).
 * @param {string} text
 * @returns {Array<{pid: number, name: string, cmd: string}>}
 */
function parseProcesses(text) {
  let data;
  try { data = JSON.parse(String(text || '')); } catch { return []; }
  return (Array.isArray(data) ? data : [data]).filter(isPlain).map(p => ({
    pid: Number.isInteger(p.ProcessId) ? p.ProcessId : 0, name: typeof p.Name === 'string' ? p.Name : '', cmd: typeof p.CommandLine === 'string' ? p.CommandLine : '',
  }));
}

/**
 * True when AutoHotkey runs one of Brady's own key scripts from setup/pc, which Aidinal's helper would fight with.
 * @param {Array<{name: string, cmd: string}>} processes
 * @returns {boolean}
 */
function ownScriptsRunning(processes) {
  return (Array.isArray(processes) ? processes : []).some(p => isPlain(p) && typeof p.name === 'string' && AHK_PROCESS.test(p.name) && OWN_SCRIPTS.test(String(p.cmd || '')));
}

/**
 * Whether the key helper may start: only with AutoHotkey v2 installed, the helper turned on in settings, and Brady's
 * own scripts not running. Otherwise one sentence says why.
 * @param {{ahk: string, runAhk: boolean, ownRunning: boolean}} facts
 * @returns {{start: boolean, why: string}}
 */
function helperPlan({ ahk, runAhk, ownRunning } = {}) {
  if (!ahk) return { start: false, why: 'AutoHotkey v2 is not installed on this computer, so the key helper cannot run.' };
  if (runAhk !== true) return { start: false, why: 'The key helper is off in settings, so the chords below work only with your own key scripts.' };
  if (ownRunning) return { start: false, why: 'Your own AutoHotkey scripts are running, so the key helper waits until you stop them and open settings again.' };
  return { start: true, why: '' };
}

// ---------- the key helper's text, for AutoHotkey v2 ----------

const AHK_HEAD = [
  "; Aidinal's key helper for AutoHotkey v2. Aidinal writes this file from shortcuts.json at each start, so a change",
  "; made here is written over: change the keys in Aidinal's settings instead. Aidinal starts it only when it is",
  '; turned on there and your own key scripts are not running, and gives it the Aidinal program and process id.',
  '#Requires AutoHotkey v2.0',
  '#SingleInstance Force',
  'A_MaxHotkeysPerInterval := 400',
];

// Which windows are Aidinal's, and which are terminals: an orb counts as a terminal, as Windows Terminal does.
const AHK_WINDOWS = `
AidinalExe := A_Args.Length ? A_Args[1] : ""
AidinalPid := A_Args.Length >= 2 && IsInteger(A_Args[2]) ? Integer(A_Args[2]) : 0
if AidinalPid
    SetTimer(() => ProcessExist(AidinalPid) || ExitApp(), 5000)

ActiveApp() {
    try
        return WinGetProcessName("A")
    return "?"
}

IsAidinal() {
    global AidinalExe
    if AidinalExe = ""
        return false
    try
        return WinGetProcessPath("A") = AidinalExe
    return false
}

IsTerminal() {
    app := ActiveApp()
    return app = "WindowsTerminal.exe" || app = "conhost.exe" || app = "OpenConsole.exe" || IsAidinal()
}

Tip(text) {
    ToolTip text
    SetTimer () => ToolTip(), -900
}

CtrlKey(k) {
    SetKeyDelay 25, 25
    SendEvent "{LCtrl down}" k "{LCtrl up}"
}`;

// What each chord does, as in shortcuts.ahk's Run_, with one change: an orb is sent Ctrl+Insert and copies what is
// selected or pastes by itself, so nothing waits for the clipboard and nothing is pasted twice.
const AHK_ACTIONS_TEXT = `
CopyOrPaste() {
    if IsAidinal() {
        CtrlKey("{Insert}")
        return
    }
    seq := DllCall("GetClipboardSequenceNumber", "UInt")
    if IsTerminal()
        CtrlKey("{Insert}")
    else
        CtrlKey("c")
    Loop 25 {
        if DllCall("GetClipboardSequenceNumber", "UInt") != seq {
            Tip("Copied")
            return
        }
        Sleep 10
    }
    CtrlKey("v")
    Tip("Pasted")
}

OpenTerminal() {
    try {
        Run "wt.exe -w new"
        Tip("Terminal")
    } catch {
        Tip("The terminal could not open")
    }
}

NewestScreenshot() {
    dir := ""
    try dir := RegRead("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders", "My Pictures")
    if dir = ""
        dir := EnvGet("USERPROFILE") "\\Pictures"
    dir := StrReplace(dir, "%USERPROFILE%", EnvGet("USERPROFILE")) "\\Screenshots"
    newest := "", newestTime := 0
    Loop Files dir "\\*.*" {
        if !(A_LoopFileExt ~= "i)^(png|jpg|jpeg)$")
            continue
        if A_LoopFileTimeCreated > newestTime {
            newestTime := A_LoopFileTimeCreated
            newest := A_LoopFileFullPath
        }
    }
    return newest
}

PasteLastShot() {
    file := NewestScreenshot()
    if file = "" {
        Tip("No screenshot was found")
        return
    }
    saved := ClipboardAll()
    A_Clipboard := ""
    A_Clipboard := '"' file '" '
    if !ClipWait(1) {
        A_Clipboard := saved
        Tip("The clipboard was busy")
        return
    }
    CtrlKey("v")
    Sleep 400
    A_Clipboard := saved
    Tip("Pasted the last screenshot")
}

Fire(action) {
    global lastCombo
    Critical "On"
    if action = "copy-or-paste"
        CopyOrPaste()
    else if action = "terminal"
        OpenTerminal()
    else if action = "screenshot"
        Send "#+s"
    else if action = "last-shot"
        PasteLastShot()
    lastCombo := A_TickCount
}`;

// The chord watch, as shortcuts.ahk's Down, Up, Flush and OtherKey (lines 165-262).
const AHK_CHORDS = `
StopHook() {
    global ih
    if ih {
        h := ih
        ih := 0
        h.Stop()
    }
}

Flush() {
    global pendKey, pendShift
    if pendKey = ""
        return
    k := pendKey
    pendKey := ""
    StopHook()
    if pendShift && !GetKeyState("Shift")
        Send "+" k
    else
        Send "{Blind}" k
}

OtherKey(h) {
    global ih
    if h.EndReason != "EndKey" || !(ih && h == ih)
        return
    k := h.EndKey
    ih := 0
    Flush()
    Send "{Blind}{" k "}"
}

FireWaiting() {
    global waiting
    if waiting = ""
        return
    action := waiting
    waiting := ""
    Fire(action)
}

Down(key) {
    global pendKey, pendTime, pendShift, ih, blocked, chords, twice, FastMs, HoldMs, ComboQuietMs, ShotWaitMs, lastCombo, waiting, ChordKeys
    if blocked[key]
        return
    if GetKeyState("Ctrl") || GetKeyState("Alt") || GetKeyState("LWin") || GetKeyState("RWin") {
        Flush()
        Send "{Blind}" key
        return
    }
    if pendKey = key
        return
    if pendKey != "" {
        dt := A_TickCount - pendTime
        pair := pendKey key
        if chords.Has(pair) && (dt <= FastMs || dt >= HoldMs) {
            action := chords[pair]
            blocked[pendKey] := true
            blocked[key] := true
            pendKey := ""
            StopHook()
            if waiting = action && twice.Has(action) {
                SetTimer FireWaiting, 0
                waiting := ""
                Fire(twice[action])
                return
            }
            if A_TickCount - lastCombo < ComboQuietMs
                return
            if twice.Has(action) {
                waiting := action
                SetTimer FireWaiting, -ShotWaitMs
                return
            }
            Fire(action)
            return
        }
        Flush()
    }
    pendKey := key
    pendTime := A_TickCount
    pendShift := GetKeyState("Shift")
    h := InputHook()
    h.KeyOpt("{All}", "ES")
    h.KeyOpt(ChordKeys "{LShift}{RShift}{LCtrl}{RCtrl}{LAlt}{RAlt}{LWin}{RWin}", "-E-S")
    h.OnEnd := OtherKey
    ih := h
    h.Start()
}

Up(key) {
    global pendKey, blocked
    blocked[key] := false
    if pendKey = key
        Flush()
}`;

const ahkString = s => `"${String(s).replace(/"/g, '""')}"`;
const DOUBLE_NAMES = Object.freeze({ '/': 'Slash', '.': 'Dot', ',': 'Comma', ';': 'Semicolon' });
const doubleName = key => DOUBLE_NAMES[key] || `Key${key.replace(/[^A-Za-z0-9]/g, '')}`;

// Two quick taps of a key in Windows Terminal clear the prompt, as Brady's double-slash.ahk does; an orb's page does
// this itself. Below, <N> is the key's name in the script, <KEY> the key, <KEYSTR> it as an AutoHotkey string, and
// <TAP> and <SETTLE> the timings in ms.
const AHK_DOUBLE_TAPS = `
<N>Last := 0, <N>Prev := 0, <N>Released := true, <N>Hook := 0
<N>Watch() {
    global <N>Hook
    if <N>Hook
        <N>Hook.Stop()
    h := InputHook("V T1")
    h.KeyOpt("{All}", "E")
    h.KeyOpt(<KEYSTR>, "-E")
    <N>Hook := h
    h.Start()
}
<N>Down() {
    global <N>Last, <N>Prev, <N>Released, <N>Hook
    if !<N>Released {
        SetTimer <N>Fire, 0
        return
    }
    <N>Released := false
    now := A_TickCount
    gap := now - <N>Last
    prevGap := <N>Last - <N>Prev
    <N>Prev := <N>Last
    <N>Last := now
    otherKeyBetween := <N>Hook && !<N>Hook.InProgress
    SetTimer <N>Fire, 0
    <N>Watch()
    if gap <= <TAP> && prevGap > <TAP> && !otherKeyBetween
        SetTimer <N>Fire, -<SETTLE>
}`;

const AHK_DOUBLE_CLEAR = `
<N>Up() {
    global <N>Released
    <N>Released := true
}
<N>Fire() {
    global <N>Released, <N>Hook
    stillQuiet := <N>Hook && <N>Hook.InProgress
    if <N>Hook
        <N>Hook.Stop()
    if !<N>Released || !stillQuiet || !WinActive("ahk_exe WindowsTerminal.exe")
        return
    SetKeyDelay 30, 20
    SendEvent "{Space}{Esc}{Esc}{Esc}"
    Tip("Cleared")
}

#HotIf WinActive("ahk_exe WindowsTerminal.exe")
~<KEY>::<N>Down()
~<KEY> up::<N>Up()
#HotIf`;

function ahkDouble(s, tm) {
  const key = s.gesture.key;
  const fill = { '<N>': doubleName(key), '<KEY>': key, '<KEYSTR>': ahkString(key), '<TAP>': String(tm.tapMs), '<SETTLE>': String(tm.settleMs) };
  return (AHK_DOUBLE_TAPS + AHK_DOUBLE_CLEAR).replace(/<(?:N|KEY|KEYSTR|TAP|SETTLE)>/g, token => fill[token]);
}

function ahkMap(pairs) {
  return `Map(${pairs.map(([k, v]) => `${ahkString(k)}, ${ahkString(v)}`).join(', ')})`;
}

/**
 * The key helper as AutoHotkey v2 text: every ahk-owned chord and double tap in the file, with its timings. It holds no
 * path: which program is Aidinal comes in as an argument when Aidinal starts it.
 * @param {object} file the loaded shortcuts file
 * @returns {string}
 */
function toAhk(file) {
  const tm = { ...TIMINGS, ...(isPlain(file) && isPlain(file.timings) ? file.timings : {}) };
  const table = chordTable(file);
  const list = isPlain(file) && Array.isArray(file.shortcuts) ? file.shortcuts : [];
  const doubles = list.filter(s => s.owner === 'ahk' && isPlain(s.gesture) && s.gesture.type === 'double' && keys.keyName(s.gesture.key));
  const timingLines = [['FastMs', tm.fastMs], ['HoldMs', tm.holdMs], ['ComboQuietMs', tm.comboQuietMs], ['ShotWaitMs', tm.shotWaitMs], ['TapMs', tm.tapMs],
    ['SettleMs', tm.settleMs], ['QuietMs', tm.quietMs]].map(([name, ms]) => `${name} := ${ms}`);
  const parts = [...AHK_HEAD, '', ...timingLines, AHK_WINDOWS, AHK_ACTIONS_TEXT];
  if (table.keys.length) {
    parts.push('', `chords := ${ahkMap(Object.entries(table.chords))}`, `twice := ${ahkMap(Object.entries(table.twiceOf))}`,
      `blocked := ${ahkMap(table.keys.map(k => [k, 'false'])).replace(/"false"/g, 'false')}`,
      `ChordKeys := ${ahkString(table.keys.map(k => `{${k}}`).join(''))}`,
      'lastCombo := 0', 'pendKey := ""', 'pendTime := 0', 'pendShift := false', 'ih := 0', 'waiting := ""', AHK_CHORDS, '',
      ...table.keys.flatMap(k => [`$*${k}::Down("${k}")`, `$*${k} up::Up("${k}")`]));
  } else {
    parts.push('', '; No chords are turned on.');
  }
  doubles.forEach(s => parts.push(ahkDouble(s, tm)));
  return parts.join('\n') + '\n';
}

module.exports = {
  FILE, GROUPS, TIMINGS, AHK_ACTIONS,
  load, validate, commandsList, talkKey, keyLabel,
  chordTable, newChordState, chordStep,
  doubleStep: keys.doubleStep, newDoubleState: keys.newDoubleState,
  toAhk, findAhk, parseProcesses, ownScriptsRunning, helperPlan,
};
