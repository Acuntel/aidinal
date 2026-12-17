'use strict';
// Settings, Commands and Context as a paired device sees them (RM.md D2, D5 and R1 to R5). The rows come from the same
// settings model the computer's Settings window reads, and a change goes through the same write (ctx.settingsApi.set:
// the row's run, or its apply and ctx.setConfig), after lib/remote-policy.js decides what the remote may do with the row
// as it is at that moment and the value asked for. Nothing private leaves: a private row is never sent, every value,
// say and note has its keys hidden (lib/context-text.js masks them in place, and lib/redact.js judges what is left), and
// a path is shown from the home folder (~\Claude) or as its last two parts, never whole. Context is read-only and
// carries no file path; the reader's text is cut to 64 KB on a line, and a live pairing code in it is hidden. Pure but
// for the one write: nothing here reads a file, starts a program or keeps state.
const policy = require('./remote-policy');
const { GROUPS } = require('./settings-model');
const { looksSecret, EMAIL, clip } = require('./redact');
const { maskLine, maskText, MASK } = require('./context-text');

// The settings model's key shape (lib/settings-model.js KEY), so a key is checked before any row is read.
const KEY = /^[a-z][a-zA-Z0-9]{0,40}(?:\.[A-Za-z][A-Za-z0-9_]{0,40}){0,4}$/;
const KEY_MAX = 200, VALUE_MAX = 2000;           // as the settings door takes them (parts/70-settings.js validPayload)
const WAIT_MS = 3000;                            // a write past this answers 202 (D2)
const READ_BYTES = 64 * 1024;                    // the most of one Context part a device gets
const FROM_MAX = 40, KEYS_MAX = 6, KEY_TEXT_MAX = 40, GROUP_ID_MAX = 60, DEFAULT_GROUP = 'account';
const GROUP_IDS = Object.freeze(GROUPS.map(g => g.id));
const CONTEXT_ID = /^[a-f0-9]{12}$/;
const CONTEXT_KINDS = Object.freeze(['file', 'missing', 'prefs']);
const DEVICE_ID = /^[A-Za-z0-9_]{1,40}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const CONTROL = /[\u0000-\u001f\u007f]/g;
// A full path on a drive or a share: folders that may hold single spaces, then the last part (as lib/redact.js reads
// one). A web address is never one: its scheme follows a letter, and its two slashes are forward.
const FULL_PATH = /(?:(?<![A-Za-z0-9])[A-Za-z]:|\\\\[^\\\s]+)[\\/]+(?:[^\s"'<>|\\/:]+(?: [^\s"'<>|\\/:]+)*[\\/]+)*[^\s"'<>|\\/]*/g;
// The same written the Unix way (Git Bash, WSL, a Mac), as lib/redact.js reads one; a slash command or web address is not.
const POSIX_PATH = /(^|[\s("'=])\/+(?:[^\s/"'<>|]+(?: [^\s/"'<>|]+)*\/+)+[^\s/"'<>|]*/g;
const DRIVE = /^[A-Za-z]:$/;
// A live pairing code, as Context's "Your Covort preferences" writes the code row: hidden even before the row is
// marked private (check S2).
const CODE_LINE = /^(Code: )\d{3} \d{3}$/gm;

const SAY = Object.freeze({
  hidden: 'Hidden, as it looks like a key.', saving: 'Saving on the computer.', noRow: 'That setting is not one the remote can change.',
  needsKey: 'Name a setting, and give it on or off, a number, or a line of at most 2,000 characters.', confirm: 'Confirm is either sent as true or left out.',
  notReady: 'Settings are not ready on the computer yet, so try again in a moment.', failed: 'The computer did not take that change.',
  nothing: 'There is nothing to read here yet.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const whole = v => (Number.isInteger(v) && v >= 0 ? v : 0);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const refuse = (status, error) => ({ status, body: { error } });
const nowOf = now => (typeof now === 'function' ? now() : Date.now());
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- text that leaves the computer ----------

// The home folder in any case and with either slash, only as a whole folder: a folder whose name merely starts with
// the home folder's last part is not under it.
const WHOLE_FOLDER = '(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])';
function makeHomeRe(h) {
  if (!/^(?:[A-Za-z]:[\\/]|[\\/])/.test(h)) return null;
  const parts = h.split(/[\\/]+/).filter(Boolean).map(escapeRe);
  if (!parts.length) return null;
  const lead = /^[\\/]{2}/.test(h) ? '[\\\\/]{2}' : /^[\\/]/.test(h) ? '[\\\\/]' : '';
  return new RegExp(`(?<![A-Za-z0-9_.-])${lead}${parts.join('[\\\\/]+')}${WHOLE_FOLDER}`, 'gi');
}

// The same home folder as Git Bash and WSL write it: the drive's letter after a slash (or after /mnt), then its folders.
function makePosixHomeRe(h) {
  const m = /^([A-Za-z]):[\\/]+(.+)$/.exec(h);
  const parts = m ? m[2].split(/[\\/]+/).filter(Boolean).map(escapeRe) : [];
  return parts.length ? new RegExp(`(?<![A-Za-z0-9_.~-])(?:/mnt)?/${m[1]}/+${parts.join('/+')}${WHOLE_FOLDER}`, 'gi') : null;
}

// One view cleans many texts for the same home folder, so its patterns are made once per folder.
const HOME_RES = new Map();
const HOME_RES_MAX = 4;
function homeRes(home) {
  const h = str(home);
  if (!HOME_RES.has(h)) {
    if (HOME_RES.size >= HOME_RES_MAX) HOME_RES.clear();
    HOME_RES.set(h, [makeHomeRe(h), makePosixHomeRe(h)].filter(Boolean));
  }
  return HOME_RES.get(h);
}

// A full path's last two parts, joined with the slash it used; a drive is never one of them.
function lastTwo(p) {
  const parts = str(p).split(/[\\/]+/).filter(x => x && !DRIVE.test(x));
  return parts.slice(-2).join(p.includes('\\') ? '\\' : '/');
}

/**
 * A text with every path under the home folder shown from it (~\Claude) and every other full path, on a drive, a share
 * or written the Unix way, cut to its last two parts. Keys are left to the caller.
 * @param {*} s
 * @param {string} [home]
 * @returns {string}
 */
function shortPaths(s, home) {
  const homed = homeRes(home).reduce((text, re) => text.replace(re, '~'), str(s));
  return homed.replace(FULL_PATH, lastTwo).replace(POSIX_PATH, (m, lead) => lead + lastTwo(m.slice(lead.length)));
}

const secretIn = text => looksSecret(text.replace(EMAIL, ''));

/**
 * One value, say or note as it may leave the computer: paths shortened, keys masked in place, and the whole text hidden
 * when something still looks like a key. An email address stays: a menu's account label is often one (RM.md risk 10).
 * @param {*} s
 * @param {string} [home]
 * @returns {string}
 */
function cleanText(s, home) {
  if (typeof s !== 'string' || !s) return '';
  const masked = shortPaths(s, home).split('\n').map(line => maskLine(line).text).join('\n');
  return secretIn(masked) ? SAY.hidden : masked;
}

// ---------- the view (R1) ----------

const isSelf = (key, deviceId) => DEVICE_ID.test(str(deviceId)) && key === `phone.remove.d${deviceId}`;
const pick = (row, fields) => Object.fromEntries(fields.filter(f => row[f] !== undefined).map(f => [f, row[f]]));
const texts = (row, fields, text) => Object.fromEntries(fields.filter(f => typeof row[f] === 'string').map(f => [f, text(row[f])]));
const optionOf = (o, text) => ({ value: o.value, label: text(o.label), ...(HEX.test(str(o.color)) ? { color: o.color } : {}) });
const codeOf = c => (isObj(c) && Number.isFinite(c.box) && typeof c.d === 'string' ? { code: { box: c.box, d: c.d } } : {});

function decided(d, self) {
  return {
    remote: d.remote, ...(d.why ? { why: d.why } : {}),
    ...(d.confirm ? { confirm: self ? policy.SAY.confirmRemoveSelf : d.confirm } : {}),
    ...(d.only ? { only: [...d.only] } : {}), ...(d.link ? { link: d.link } : {}), ...(self ? { self: true } : {}),
  };
}

/**
 * One row as the remote draws it, or null when it is never sent: the fields the page draws, every word cleaned, and
 * what the remote may do with it (remote, why, confirm, only, link, self).
 * @param {object} row a row as the settings model gives it
 * @param {{deviceId?: string, home?: string}} [o] deviceId marks this device's own Remove row
 * @returns {object|null}
 */
function viewRow(row, o = {}) {
  if (!isObj(row) || typeof row.key !== 'string') return null;
  const d = policy.decide(row);
  if (d.remote === 'never') return null;
  const text = s => cleanText(s, o.home);
  const value = typeof row.value === 'string' && row.kind !== 'choice' ? text(row.value) : row.value;
  return {
    key: row.key, label: text(row.label), kind: row.kind, value,
    ...texts(row, ['say', 'note', 'placeholder'], text), ...pick(row, ['disabled', 'min', 'max', 'step', 'dot']),
    ...(Array.isArray(row.options) ? { options: row.options.filter(isObj).map(op => optionOf(op, text)) } : {}),
    ...(row.kind === 'qr' && value === row.value ? codeOf(row.code) : {}),
    ...decided(d, isSelf(row.key, o.deviceId)),
  };
}

/**
 * The R1 answer: one group's sections as the remote shows them, with the five groups to switch between.
 * @param {object[]} sections what ctx.settingsApi.sections() gives
 * @param {{group?: string, deviceId?: string, home?: string, now?: () => number}} [o] group defaults to account
 * @returns {{v: 1, groups: object[], group: string, sections: object[], at: number}}
 */
function view(sections, o = {}) {
  const group = GROUP_IDS.includes(o.group) ? o.group : DEFAULT_GROUP;
  const text = s => cleanText(s, o.home);
  const shown = list(sections).filter(s => isObj(s) && s.group === group).map(s => ({
    id: str(s.id), title: text(s.title), ...(typeof s.say === 'string' ? { say: text(s.say) } : {}),
    rows: list(s.rows).map(r => viewRow(r, o)).filter(Boolean),
  })).filter(s => s.rows.length);
  return { v: 1, groups: GROUPS.map(g => ({ id: g.id, title: g.title, say: g.say })), group, sections: shown, at: nowOf(o.now) };
}

// ---------- a change (R2) ----------

const validValue = v => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= VALUE_MAX);

function inputProblem(key, value, confirm) {
  if (typeof key !== 'string' || key.length > KEY_MAX || !KEY.test(key) || !validValue(value)) return SAY.needsKey;
  return confirm === undefined || confirm === true ? '' : SAY.confirm;
}

// The sections as they are now, or null when the settings model cannot give them.
async function sectionsOf(api) {
  if (!isObj(api) || typeof api.sections !== 'function' || typeof api.set !== 'function') return null;
  try {
    const got = await api.sections();
    return Array.isArray(got) ? got : null;
  } catch { return null; }
}

const rowIn = (sections, key) => sections.filter(isObj).flatMap(s => list(s.rows)).find(r => isObj(r) && r.key === key) || null;

/**
 * Whether the remote may make this change, decided against the row as it is now and the value asked for; nothing is
 * changed. 400 a bad key, value or confirm; 503 no settings model; 403 no such row, a row the remote may not change or
 * a value outside its `only`; 409 {confirm} when the row asks first. Allowed: {ok: true, row (as R1 draws it), decision}.
 * @param {{api: object, key: *, value: *, confirm?: *, deviceId?: string, home?: string}} o api is ctx.settingsApi
 * @returns {Promise<{status: number, body: object}|{ok: true, row: object, decision: object}>}
 */
async function check(o = {}) {
  const problem = inputProblem(o.key, o.value, o.confirm);
  if (problem) return refuse(400, problem);
  const sections = await sectionsOf(o.api);
  if (!sections) return refuse(503, SAY.notReady);
  const row = rowIn(sections, o.key);
  if (!row) return refuse(403, SAY.noRow);
  const d = policy.decide(row);
  if (!policy.allows(d, o.value)) return refuse(403, d.why || SAY.noRow);
  if (d.confirm && o.confirm !== true) return { status: 409, body: { confirm: isSelf(o.key, o.deviceId) ? policy.SAY.confirmRemoveSelf : d.confirm } };
  return { ok: true, row: viewRow(row, o), decision: d };
}

const fromOf = from => clip(str(from).replace(CONTROL, ''), FROM_MAX);

// The write itself, through the computer's own function, and the row as it is after it (null when it went).
async function write(o) {
  let r;
  try { r = await o.api.set(o.key, o.value, { from: fromOf(o.from) }); } catch (e) { return refuse(400, cleanText(`${why(e)}.`, o.home) || SAY.failed); }
  if (isObj(r) && typeof r.error === 'string') return refuse(400, cleanText(r.error, o.home) || SAY.failed);
  if (isObj(r) && r.ok === false) return refuse(400, cleanText(str(r.why), o.home) || SAY.failed);
  const sections = await sectionsOf(o.api);
  const row = sections ? rowIn(sections, o.key) : null;
  return { status: 200, body: { ok: true, row: row ? viewRow(row, o) : null, at: nowOf(o.now) } };
}

// The write's answer, or 202 once it has taken waitMs; a later result goes to onLate, so it is never lost.
function race(running, o) {
  const wait = Number.isFinite(o.waitMs) && o.waitMs >= 0 ? o.waitMs : WAIT_MS;
  const setT = typeof o.setTimeout === 'function' ? o.setTimeout : setTimeout;
  const clearT = typeof o.clearTimeout === 'function' ? o.clearTimeout : clearTimeout;
  const late = typeof o.onLate === 'function' ? o.onLate : () => {};
  return new Promise(resolve => {
    let answered = false;
    const timer = setT(() => {
      if (answered) return;
      answered = true;
      resolve({ status: 202, body: { ok: true, pending: true, say: SAY.saving } });
    }, wait);
    running.then(result => {
      if (!answered) { answered = true; clearT(timer); resolve(result); return; }
      try { late(result); } catch { /* a broken listener never stops a write */ }
    });
  });
}

/**
 * The R2 change: check, then the computer's own write (ctx.settingsApi.set(key, value, {from})). 200 {ok, row, at};
 * 202 {ok, pending, say} when it takes longer than waitMs (3 s), with its result given to onLate later; 400 the row's
 * own sentence; 403 and 409 as check gives them.
 * @param {{api: object, key: *, value: *, confirm?: *, from?: string, deviceId?: string, home?: string,
 *   now?: () => number, waitMs?: number, setTimeout?: Function, clearTimeout?: Function,
 *   onLate?: (r: {status: number, body: object}) => void}} o from names the device, as "Changed from iPhone."
 * @returns {Promise<{status: number, body: object}>}
 */
async function set(o = {}) {
  const allowed = await check(o);
  if (!allowed.ok) return allowed;
  const running = write(o).catch(e => refuse(400, cleanText(`${why(e)}.`, o.home) || SAY.failed));
  return race(running, o);
}

// ---------- Commands (R3) ----------

/**
 * The R3 answer from the Commands list (lib/shortcuts.js commandsList): each group's title and note, each item's keys
 * and words.
 * @param {*} listed {groups: [{title, note, rows: [{label, keys, after, note}]}]}
 * @param {{home?: string}} [o]
 * @returns {{v: 1, groups: Array<{title: string, note?: string, items: object[]}>}}
 */
function commandsView(listed, o = {}) {
  const text = s => cleanText(s, o.home);
  const item = r => ({
    keys: list(r.keys).filter(k => typeof k === 'string').map(k => clip(k, KEY_TEXT_MAX)).filter(Boolean).slice(0, KEYS_MAX), say: text(r.label),
    ...(r.after === 'twice' ? { twice: true } : {}), ...(str(r.note) ? { note: text(r.note) } : {}),
  });
  const groups = isObj(listed) ? list(listed.groups).filter(isObj) : [];
  return { v: 1, groups: groups.map(g => ({ title: text(g.title), ...(str(g.note) ? { note: text(g.note) } : {}), items: list(g.rows).filter(isObj).map(item) })) };
}

// ---------- Context (R4, R5) ----------

// Where a file lives: from the home folder as the computer shows it, else its last two parts.
function whereOf(where, home) {
  const shown = cleanText(where, home);
  return !shown || /^~(?:[\\/]|$)/.test(shown) ? shown : lastTwo(shown);
}

const orbsOf = (orbs, text) => {
  const named = list(orbs).filter(o => isObj(o) && typeof o.name === 'string' && o.name && (o.color === '' || HEX.test(str(o.color))));
  return named.length ? { orbs: named.map(o => ({ name: text(o.name), color: o.color })) } : {};
};
const personOf = p => (isObj(p) && typeof p.name === 'string' && p.name && HEX.test(str(p.color)) ? { person: { name: p.name, color: p.color } } : {});

function contextItem(i, home) {
  if (!isObj(i) || !CONTEXT_ID.test(str(i.id))) return null;
  const text = s => cleanText(s, home);
  return {
    id: i.id, kind: CONTEXT_KINDS.includes(i.kind) ? i.kind : 'file', label: text(i.label),
    ...(str(i.note) ? { note: text(i.note) } : {}), ...(str(i.say) ? { say: text(i.say) } : {}), ...(str(i.tag) ? { who: text(i.tag) } : {}),
    where: whereOf(i.where, home), changed: text(i.changed), size: text(i.size), ...orbsOf(i.orbs, text), ...personOf(i.person),
  };
}

/**
 * The R4 answer from the Context list (ctx.contextView.list(), lib/context-files.js gather): the same groups, and each
 * item without its file, where shown from the home folder or as its last two parts.
 * @param {*} listed {groups: [{id, title, say, empty, items}]}
 * @param {{home?: string}} [o]
 * @returns {{v: 1, groups: object[]}}
 */
function contextList(listed, o = {}) {
  const text = s => cleanText(s, o.home);
  const groups = isObj(listed) ? list(listed.groups).filter(isObj) : [];
  return { v: 1, groups: groups.map(g => ({
    id: clip(str(g.id), GROUP_ID_MAX), title: text(g.title), say: text(g.say), empty: text(g.empty),
    items: list(g.items).map(i => contextItem(i, o.home)).filter(Boolean),
  })) };
}

// The text cut to max bytes of UTF-8 on a line (or, for one long line, on a character), and whether it was cut.
function fitBytes(text, max) {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= max) return { text, cut: false };
  let end = max;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  const head = buf.subarray(0, end).toString('utf8');
  const nl = head.lastIndexOf('\n');
  return { text: nl > 0 ? head.slice(0, nl) : head, cut: true };
}

/**
 * The R5 answer from one part of one file (ctx.contextView.read, lib/context-files.js readView): its keys hidden (again,
 * whatever the door did), a live pairing code hidden, paths shortened, and the text cut to 64 KB on a line.
 * @param {*} v {id, part, parts, lines, hidden, text} or {error}
 * @param {{home?: string}} [o]
 * @returns {{id: string, part: number, parts: number, lines: number, hidden: number, text: string, cut?: true}|{error: string}}
 */
function contextRead(v, o = {}) {
  if (!isObj(v)) return { error: SAY.nothing };
  if (typeof v.error === 'string') return { error: cleanText(v.error, o.home) || SAY.nothing };
  const masked = maskText(str(v.text));
  const codes = (masked.text.match(CODE_LINE) || []).length;
  const fit = fitBytes(shortPaths(masked.text.replace(CODE_LINE, `$1${MASK}`), o.home), READ_BYTES);
  return {
    id: CONTEXT_ID.test(str(v.id)) ? v.id : '', part: whole(v.part), parts: whole(v.parts), lines: whole(v.lines),
    hidden: whole(v.hidden) + masked.hidden + codes, text: fit.text, ...(fit.cut ? { cut: true } : {}),
  };
}

module.exports = { view, viewRow, check, set, commandsView, contextList, contextRead, cleanText, shortPaths, KEY, SAY };
