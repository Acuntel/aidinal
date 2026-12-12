'use strict';
// The asks waiting for Approve, shared by everything that can approve one (formats: "Asks"). An ask is a file
// <data>/guard-asks/<id>.json written by the one waiting: the guard (guard/asks.ps1) while its Approve window is open,
// or a part of Covort through raiseAsk. It holds what the window shows, word for word. An answer is a second file,
// <id>.answer.json, written once by whoever decided (the phone, or the computer); the one waiting reads it and takes
// both files away. So a decision made on either side clears the ask on both. The guard's own window stays the
// computer's way to answer. Nothing here sends anything: an approved ask only lets the waiting call go on.
// A tripwire, not a lock: the guard asks before an orb writes into this folder or phone.json, as it does for its other
// files, but a program the person runs could still write here.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atomic = require('./atomic');
const { looksSecret, EMAIL } = require('./redact');
// Characters no one can see (lib/hook-prewrite.js): HIDDEN allows a tab and a line break and nothing else unseen. The
// guard escapes every other one as <U+202E> in its box, so one here means the text did not come from its window.
const { HIDDEN } = require('./hook-prewrite.js');

const ASK_DIR = 'guard-asks';
// The guard's window answers itself within 840 s, and the hook gives up at 900 s: no ask waits longer than that.
const ASK_MAX_AGE_MS = 15 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;
const FILE_MAX_BYTES = 64 * 1024;
const BOX_MAX = 20000;
const LIST_MAX = 20;
const POLL_MS = 400;
const WHYS = Object.freeze(['send', 'spend', 'ship', 'ship-unchecked', 'drive', 'protected']);
// What may be approved from the phone: sends, spends, going live and the screen. A change to Covort's own guard and
// hooks waits for the computer.
const PHONE_WHYS = Object.freeze(['send', 'spend', 'ship', 'ship-unchecked', 'drive']);
const ANSWERS = Object.freeze(['approve', 'deny']);
const BY = Object.freeze(['phone', 'computer']);
const ID = /^[0-9a-f]{16}$/;
const ASK_FILE = /^([0-9a-f]{16})\.json$/;
const ANSWER_FILE = /^([0-9a-f]{16})\.answer\.json$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const FALLBACK_COLOR = '#8fa59a';
const FIELDS = Object.freeze({ tool: 120, orb: 80, header: 160, title: 200, reason: 400, approve: 40, lines: 40 });
const RECIPIENT_KEYS = /^(?:to|cc|bcc|recipients?|to_?emails?|recipient_?emails?|channel(?:_?id)?|chat_?id|user(?:_?id)?|email|phone(?:_?number)?|number|thread_?id|conversation_?id)$/i;
const RECIPIENT_MAX = 200;
const SCREEN_TOOL = 'mcp__computer__';      // computer use's tools (lib/computer-tools.js), whose asks say what it will press
const NOTES = Object.freeze({
  computer: "A change to Covort's own files is approved only on the computer.",
  long: 'This one is too long to show here, so approve it on the computer.',
  secret: 'This one holds a key or a password, so it shows only on the computer.',
  hidden: 'This one holds characters that cannot be shown, so approve it on the computer.',
  other: 'Approve this one on the computer.',
});
const SAY = Object.freeze({
  gone: 'That ask is no longer waiting.', answered: 'That ask was already answered.', answer: 'An ask is answered with Approve or Deny.',
  kind: 'That kind of ask is not one Covort knows, so it was not raised.', unwritten: 'Covort could not write the ask, so it was not raised.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const text = (v, max) => typeof v === 'string' && v.length <= max && !HIDDEN.test(v) && !/[\t\n]/.test(v);
const DOT = ` ${String.fromCharCode(0xb7)} `;
const isPid = v => Number.isInteger(v) && v > 0;
const askFile = (dir, id) => path.join(dir, `${id}.json`);
const answerFile = (dir, id) => path.join(dir, `${id}.answer.json`);

/**
 * Whether a process is running, as far as this computer says.
 * @param {number} pid
 * @returns {boolean}
 */
function isAlive(pid) {
  if (!isPid(pid)) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === 'EPERM'); }
}

/**
 * An ask in its own shape, frozen, or null when anything in it is not.
 * @param {*} o
 * @returns {object|null}
 */
function validAsk(o) {
  if (!isObj(o) || o.v !== 1 || !ID.test(str(o.id)) || !isPid(o.pid) || !Number.isFinite(o.at) || o.at <= 0) return null;
  if (!WHYS.includes(o.why) || typeof o.cut !== 'boolean' || typeof o.phone !== 'boolean') return null;
  if (!Object.entries(FIELDS).every(([k, max]) => text(o[k], max))) return null;
  if (o.color !== undefined && !COLOR.test(str(o.color))) return null;
  if (typeof o.box !== 'string' || !o.box.trim() || o.box.length > BOX_MAX) return null;
  return Object.freeze({
    v: 1, id: o.id, pid: o.pid, at: o.at, why: o.why, tool: o.tool, orb: o.orb, header: o.header, color: str(o.color) || FALLBACK_COLOR,
    title: o.title, reason: o.reason, approve: o.approve, box: o.box, lines: o.lines, cut: o.cut, phone: o.phone,
  });
}

function readSmall(file) {
  try {
    if (fs.statSync(file).size > FILE_MAX_BYTES) return null;
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch { return null; }
}

function namesIn(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

// Waiting: in its own shape, under its own name, not from the future or older than an Approve window lasts, its
// process still running, and no answer yet.
function waiting(dir, name, { now, alive }) {
  const m = ASK_FILE.exec(name);
  const ask = m ? validAsk(readSmall(path.join(dir, name))) : null;
  if (!ask || ask.id !== m[1]) return null;
  if (ask.at > now + CLOCK_SKEW_MS || now - ask.at > ASK_MAX_AGE_MS || !alive(ask.pid)) return null;
  return fs.existsSync(answerFile(dir, ask.id)) ? null : ask;
}

const clockOf = o => ({ now: isObj(o) && Number.isFinite(o.now) ? o.now : Date.now(), alive: isObj(o) && typeof o.alive === 'function' ? o.alive : isAlive });

/**
 * The asks waiting now, oldest first, at most 20.
 * @param {string} dir the guard-asks folder
 * @param {{now?: number, alive?: (pid: number) => boolean}} [opts]
 * @returns {object[]}
 */
function listAsks(dir, opts) {
  const c = clockOf(opts);
  return namesIn(dir).map(name => waiting(dir, name, c)).filter(Boolean).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(0, LIST_MAX);
}

/**
 * The answer an ask got: 'approve', 'deny', or '' while it has none (or its file is not an answer).
 * @param {string} dir
 * @param {string} id
 * @returns {string}
 */
function answerOf(dir, id) {
  if (!ID.test(str(id))) return '';
  const a = readSmall(answerFile(dir, id));
  return isObj(a) && a.v === 1 && a.id === id && ANSWERS.includes(a.answer) ? a.answer : '';
}

/**
 * Answers a waiting ask, once.
 * @param {string} dir
 * @param {string} id
 * @param {'approve'|'deny'} answer
 * @param {{now?: number, alive?: Function, by?: 'phone'|'computer'}} [opts]
 * @returns {{ok: true}|{ok: false, why: string}}
 */
function answerAsk(dir, id, answer, opts) {
  if (!ANSWERS.includes(answer)) return { ok: false, why: SAY.answer };
  if (!ID.test(str(id))) return { ok: false, why: SAY.gone };
  const c = clockOf(opts);
  if (fs.existsSync(answerFile(dir, id))) return { ok: false, why: SAY.answered };
  if (!waiting(dir, `${id}.json`, c)) return { ok: false, why: SAY.gone };
  const by = isObj(opts) && BY.includes(opts.by) ? opts.by : 'computer';
  atomic.writeJsonAtomic(answerFile(dir, id), { v: 1, id, answer, by, at: c.now });
  return { ok: true };
}

/**
 * Writes an ask for a part of Covort that waits for Approve itself (computer use, a connector). The guard writes its own.
 * @param {string} dir
 * @param {object} ask the ask's fields without v, id, pid and at
 * @param {{now?: number, pid?: number, newId?: () => string}} [opts]
 * @returns {{ok: true, id: string}|{ok: false, why: string}}
 */
function raiseAsk(dir, ask, opts = {}) {
  const id = typeof opts.newId === 'function' ? opts.newId() : crypto.randomBytes(8).toString('hex');
  const at = Number.isFinite(opts.now) ? opts.now : Date.now();
  const checked = validAsk({ ...(isObj(ask) ? ask : {}), v: 1, id, pid: isPid(opts.pid) ? opts.pid : process.pid, at });
  if (!checked) return { ok: false, why: SAY.kind };
  try {
    fs.mkdirSync(dir, { recursive: true });
    atomic.writeJsonAtomic(askFile(dir, id), { ...checked });
  } catch { return { ok: false, why: SAY.unwritten }; }
  return { ok: true, id };
}

/**
 * Takes an ask and its answer away, once it is decided or no longer wanted.
 * @param {string} dir
 * @param {string} id
 * @returns {void}
 */
function withdraw(dir, id) {
  if (!ID.test(str(id))) return;
  [askFile(dir, id), answerFile(dir, id)].forEach(f => { try { fs.rmSync(f, { force: true }); } catch { /* the next sweep takes it */ } });
}

/**
 * The ids of every ask with a file still in the folder: one waiting, or one answered whose asker has not yet taken the
 * answer. A line that mirrors one of these on the computer is that ask, not an item of its own.
 * @param {string} dir
 * @returns {Set<string>}
 */
function heldIds(dir) {
  return new Set(namesIn(dir).map(n => ASK_FILE.exec(n) || ANSWER_FILE.exec(n)).filter(Boolean).map(m => m[1]));
}

/**
 * Removes asks that stopped waiting without an answer (their guard ended) and answers left without their ask.
 * @param {string} dir
 * @param {{now?: number, alive?: Function}} [opts]
 * @returns {void}
 */
function sweep(dir, opts) {
  const c = clockOf(opts);
  const names = namesIn(dir);
  const live = new Set(names.map(n => ASK_FILE.exec(n)).filter(Boolean).map(m => m[1]).filter(id => {
    const ask = validAsk(readSmall(askFile(dir, id)));
    return ask && ask.id === id && c.now - ask.at <= ASK_MAX_AGE_MS && c.alive(ask.pid);
  }));
  names.forEach(n => {
    const m = ASK_FILE.exec(n) || ANSWER_FILE.exec(n);
    if (m && !live.has(m[1])) { try { fs.rmSync(path.join(dir, n), { force: true }); } catch { /* left for the next sweep */ } }
  });
}

// ---------- what the phone sees ----------

const unquoted = v => v.trim().replace(/^\[|\]$/g, '').split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
// Every -To, -Cc and -Bcc of a command (and --to, --cc, --bcc), wherever it stands.
const RECIPIENT_FLAG = /(?:^|\s)(?:-{1,2}(?:to|cc|bcc))(?:\s+|=)("[^"]*"|'[^']*'|\S+)/gi;

/**
 * Who a send goes to, as its tool call's fields and its command's -To, -Cc, -Bcc, --to, --cc and --bcc say, or ''
 * when none says. Every one the text names is listed, once each, so a line made to look like a recipient (in a
 * comment or inside a value) can add a name but never hide the real one. The exact text stays the authority.
 * @param {string} box the exact text of the ask
 * @returns {string}
 */
function recipientOf(box) {
  const lines = str(box).split('\n');
  const fields = lines.slice(1).map(l => /^([A-Za-z_][\w-]{0,40}):\s?(.*)$/.exec(l)).filter(m => m && RECIPIENT_KEYS.test(m[1])).flatMap(m => unquoted(m[2]));
  const flags = [...str(box).matchAll(RECIPIENT_FLAG)].flatMap(m => unquoted(m[1]));
  const found = [...new Set([...fields, ...flags])].join(', ');
  return found.length > RECIPIENT_MAX ? `${found.slice(0, RECIPIENT_MAX - 1)}…` : found;
}

// A key, a token or a password. An email address is a recipient here, not a secret.
const holdsKey = box => looksSecret(str(box).replace(new RegExp(EMAIL.source, 'g'), 'pat@example.com'));

function blockedBy(ask) {
  if (!PHONE_WHYS.includes(ask.why)) return 'computer';
  if (HIDDEN.test(ask.box)) return 'hidden';
  if (holdsKey(ask.box)) return 'secret';
  if (ask.cut) return 'long';
  return ask.phone ? '' : 'other';
}

/**
 * An ask as the phone shows it: whose it is, what it wants, who it goes to, the exact text, and whether the phone may
 * approve it. Text that cannot be shown whole, or holds a key, is not sent to the phone at all.
 * @param {object} ask a valid ask
 * @returns {{id: string, orb: string, title: string, color: string, said: string, reason: string, to: string, text: string,
 *   lines: string, approve: string, can: boolean, note: string, at: number, screen: boolean}} orb: the asking orb's id, ''
 *   when none; screen: computer use asks it, so its text says what it will do on the screen rather than a command
 */
function phoneView(ask) {
  const blocked = blockedBy(ask);
  const shown = blocked !== 'secret' && blocked !== 'hidden';
  const title = ask.header.split(DOT)[0].trim() || ask.header;
  return {
    id: ask.id, orb: ask.orb, title, color: ask.color, said: ask.title, reason: ask.reason, to: shown ? recipientOf(ask.box) : '', text: shown ? ask.box : '',
    lines: ask.lines, approve: ask.approve, can: !blocked, note: blocked ? NOTES[blocked] : '', at: ask.at, screen: ask.tool.startsWith(SCREEN_TOOL),
  };
}

// ---------- the store a part uses ----------

/**
 * The asks of one data folder, for the parts: list and answer them, and raise one that waits for its answer. A raised
 * ask's decided gives 'approve' or 'deny' from either side, 'timeout' after an Approve window's time, or 'withdrawn'
 * once it was taken away with no answer.
 * @param {{dir: string, now?: () => number, alive?: Function, pid?: number, newId?: Function, pollMs?: number,
 *   setInterval?: Function, clearInterval?: Function}} o
 * @returns {{dir: string, list: () => object[], answer: Function, raise: Function, withdraw: Function, sweep: Function}}
 */
function createAsks(o) {
  if (!isObj(o) || !path.isAbsolute(str(o.dir))) throw new Error('The asks need the full path of their folder.');
  const d = { now: Date.now, alive: isAlive, pid: process.pid, pollMs: POLL_MS, setInterval, clearInterval, ...o };
  const clock = () => ({ now: d.now(), alive: d.alive });
  function raise(ask) {
    const r = raiseAsk(d.dir, ask, { now: d.now(), pid: d.pid, newId: d.newId });
    if (!r.ok) return { id: '', why: r.why, decided: Promise.resolve('deny') };
    const started = d.now();
    const decided = new Promise(resolve => {
      const timer = d.setInterval(() => {
        const got = answerOf(d.dir, r.id);
        const late = d.now() - started > ASK_MAX_AGE_MS;
        const gone = !got && !fs.existsSync(askFile(d.dir, r.id));   // taken away with no answer: its asker stopped waiting
        if (!got && !late && !gone) return;
        d.clearInterval(timer);
        withdraw(d.dir, r.id);
        resolve(got || (gone ? 'withdrawn' : 'timeout'));
      }, d.pollMs);
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
    return { id: r.id, why: '', decided };
  }
  return Object.freeze({
    dir: d.dir, list: () => listAsks(d.dir, clock()), raise, withdraw: id => withdraw(d.dir, id), sweep: () => sweep(d.dir, clock()), held: () => heldIds(d.dir),
    answer: (id, answer, by) => answerAsk(d.dir, id, answer, { ...clock(), by }),
  });
}

module.exports = {
  createAsks, listAsks, answerAsk, answerOf, raiseAsk, withdraw, sweep, heldIds, validAsk, phoneView, recipientOf, isAlive,
  ASK_DIR, ASK_MAX_AGE_MS, PHONE_WHYS, WHYS, NOTES, SAY,
};
