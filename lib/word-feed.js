// The main process's side of the word feed (docs/word-feed.md). A dictation engine posts when the talk key goes down
// and up and how long each word it hears is; this checks each body, keeps the engine's hello, latches the window a
// start is for, and turns that window's listening on at listen and off at the end. Release (the key let go) closes the
// window's microphone at once and leaves its listening look on until the end. While it listens the window moves
// its own water by the microphone's loudness (lib/voice-meter.js), so words move nothing: they keep the utterance open
// and tell the engine whether a window still watches. Bodies carry lengths only: one with text, or any field the format
// does not name, is refused. voice.json tells engines where to post and with which token.
'use strict';
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const { envGet } = require('./paths');

const ENGINES = Object.freeze(['localflow', 'ptt-dictate']);
const TYPES = Object.freeze(['hello', 'start', 'listen', 'release', 'words', 'end']);
const REASONS = Object.freeze(['final', 'cancel', 'empty', 'failed', 'loading']);
const COMMON = Object.freeze(['v', 'engine', 'type']);
const FIELDS = Object.freeze({ hello: ['talkKey', 'askKey'], start: ['utterance', 'hwnd'], listen: ['utterance'], release: ['utterance'],
  words: ['utterance', 'lens'], end: ['utterance', 'reason'] });
const TEXT_FIELDS = new Set(['text', 'words', 'word', 'transcript', 'partial', 'final']);
const UTTERANCE = /^[a-z]+-[0-9]{1,9}$/;
const KEY_NAME = /^[A-Za-z0-9][A-Za-z0-9 +_-]{0,39}$/;
const TOKEN = /^[\x21-\x7e]{8,512}$/;
const MAX_LENS = 12;
const MAX_LEN = 30;                          // a long number or address still counts as one long word
const MAX_OPEN = 8;                          // utterances that may still get an end; LocalFlow keeps as many
const IDLE_END_MS = 10 * 60 * 1000;          // an utterance nobody ended stops listening after this long without a post
const DEFAULT_TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: t => clearTimeout(t) });
const LENGTHS_ONLY = 'The word feed takes word lengths only, never the words themselves.';

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const wholeIn = (v, lo, hi) => Number.isSafeInteger(v) && v >= lo && v <= hi;
const no = error => ({ ok: false, error });

function checkFields(b) {
  const allowed = new Set([...COMMON, ...FIELDS[b.type]]);
  const extra = Object.keys(b).filter(k => !allowed.has(k));
  if (extra.some(k => TEXT_FIELDS.has(k))) return LENGTHS_ONLY;
  if (extra.length) return `A ${b.type} body does not take the field ${extra[0].replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30) || 'given'}. ${LENGTHS_ONLY}`;
  return '';
}

function checkType(b) {
  if (has(b, 'utterance') || FIELDS[b.type].includes('utterance')) {
    if (typeof b.utterance !== 'string' || !UTTERANCE.test(b.utterance)) return 'The utterance must be a short name such as hold-12.';
  }
  if (b.type === 'hello' && ['talkKey', 'askKey'].some(k => has(b, k) && (typeof b[k] !== 'string' || !KEY_NAME.test(b[k])))) {
    return 'A talk or ask key must be a key name of at most 40 letters, digits, spaces, plus signs, dashes or underscores.';
  }
  if (b.type === 'start' && has(b, 'hwnd') && !wholeIn(b.hwnd, 0, Number.MAX_SAFE_INTEGER)) return 'The window (hwnd) must be a whole number, 0 when it is not known.';
  if (b.type === 'words' && !(Array.isArray(b.lens) && b.lens.length >= 1 && b.lens.length <= MAX_LENS && b.lens.every(n => wholeIn(n, 1, MAX_LEN)))) {
    return `The lens must be 1 to ${MAX_LENS} whole word lengths from 1 to ${MAX_LEN}.`;
  }
  if (b.type === 'end' && !REASONS.includes(b.reason)) return 'The reason an utterance ended must be final, cancel, empty, failed or loading.';
  return '';
}

/**
 * Checks one posted body against the format.
 * @param {*} body the parsed JSON
 * @returns {{ok: true, value: object} | {ok: false, error: string}} value is a frozen copy with hwnd 0 for a start without one
 */
function parse(body) {
  if (!isPlain(body)) return no('A word feed body must be a JSON object.');
  if (body.v !== 1) return no('The word feed takes version 1 bodies only.');
  if (!ENGINES.includes(body.engine)) return no('The engine must be localflow or ptt-dictate.');
  if (!TYPES.includes(body.type)) return no('The type must be hello, start, listen, release, words or end.');
  const problem = checkFields(body) || checkType(body);
  if (problem) return no(problem);
  const value = { ...body, ...(body.type === 'start' ? { hwnd: has(body, 'hwnd') ? body.hwnd : 0 } : {}), ...(body.lens ? { lens: [...body.lens] } : {}) };
  return { ok: true, value: Object.freeze(value) };
}

/**
 * The window a start is for: the target whose handle is hwnd, else, when the engine gave no window (0), the focused
 * window when it is a target. Anything else has no target.
 * @param {{hwnd?: number, targets?: {win: object, hwnd: number}[], focused?: object}} spec
 * @returns {object|null} the target's win
 */
function pickTarget({ hwnd, targets, focused } = {}) {
  const list = Array.isArray(targets) ? targets.filter(t => t && t.win) : [];
  if (Number.isSafeInteger(hwnd) && hwnd > 0) {
    const hit = list.find(t => t.hwnd === hwnd);
    return hit ? hit.win : null;
  }
  const own = focused ? list.find(t => t.win === focused) : null;
  return own ? own.win : null;
}

/**
 * A window's native handle as a number, from Electron's getNativeWindowHandle buffer (8 bytes on 64-bit Windows, 4 on
 * 32-bit). 0 when there is none.
 * @param {object} win
 * @returns {number}
 */
function handleOf(win) {
  try {
    const buf = win && typeof win.getNativeWindowHandle === 'function' ? win.getNativeWindowHandle() : null;
    if (!Buffer.isBuffer(buf)) return 0;
    if (buf.length >= 8) {
      const n = buf.readBigUInt64LE(0);
      return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : 0;
    }
    return buf.length >= 4 ? buf.readUInt32LE(0) : 0;
  } catch {
    return 0;
  }
}

/**
 * Where voice.json is: AIDINAL_VOICE_FILE, else %LOCALAPPDATA%/Aidinal/voice.json, else '' (nowhere).
 * @param {object} [env]
 * @returns {string}
 */
function discoveryFile(env = process.env) {
  const own = String(envGet(env, 'AIDINAL_VOICE_FILE') || '').trim();
  if (own) return own;
  const local = String(envGet(env, 'LOCALAPPDATA') || '').trim();
  // %LOCALAPPDATA%\Aidinal keeps the app's first name on purpose: LocalFlow and ptt-dictate look for voice.json in that
  // folder in their own code, so it is a contract between programs, and tools/rename-product.js keeps it.
  return local ? path.join(local, 'Aidinal', 'voice.json') : '';
}

/**
 * Writes voice.json {"v":1,"port","token","pid"} whole.
 * @param {string} file
 * @param {{port: number, token: string, pid: number}} info
 * @returns {string} the file
 * @throws {Error} a sentence when a value is not one an engine can use
 */
function writeDiscovery(file, info) {
  if (typeof file !== 'string' || !file) throw new Error('The word feed needs to know where to write voice.json.');
  const i = isPlain(info) ? info : {};
  if (!wholeIn(i.port, 1, 65535)) throw new Error('The word feed port must be a whole number from 1 to 65535.');
  if (typeof i.token !== 'string' || !TOKEN.test(i.token)) throw new Error('The word feed token must be 8 to 512 printable characters without spaces.');
  if (!wholeIn(i.pid, 1, Number.MAX_SAFE_INTEGER)) throw new Error('The word feed needs the process id of the main process.');
  return atomic.writeJsonAtomic(file, { v: 1, port: i.port, token: i.token, pid: i.pid });
}

/**
 * Removes voice.json when it still holds this token; a file another Covort wrote since is left alone.
 * @param {string} file
 * @param {string} token
 * @returns {boolean} whether it was removed
 */
function removeDiscovery(file, token) {
  if (typeof file !== 'string' || !file) return false;
  const now = atomic.readJson(file, null);
  if (!isPlain(now) || now.token !== token) return false;
  try {
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
}

// ---------- the feed ----------

// The utterances that may still get an end: at most 8, and one left 10 minutes without a post is forgotten. leave(id, u)
// hears each one that goes without its end.
function createUtterances({ now, timers, leave }) {
  let open = new Map(), idleTimer = null, closed = false;
  const set = (id, u) => { open = new Map(open); if (u) open.set(id, u); else open.delete(id); };
  const drop = id => { const u = open.get(id); set(id, null); leave(id, u); };

  function sweep() {
    if (idleTimer) timers.clear(idleTimer);
    idleTimer = null;
    const t = now();
    [...open].filter(([, u]) => t - u.at >= IDLE_END_MS).forEach(([id]) => drop(id));
    if (!closed && open.size) idleTimer = timers.set(sweep, Math.max(0, Math.min(...[...open.values()].map(u => u.at)) + IDLE_END_MS - t));
  }

  return {
    get: id => open.get(id),
    set,
    // A new utterance goes last; the oldest beyond 8 go without their end.
    add(id, u) {
      set(id, null);
      set(id, u);
      [...open.keys()].slice(0, Math.max(0, open.size - MAX_OPEN)).forEach(drop);
    },
    sweep,
    close() { closed = true; if (idleTimer) timers.clear(idleTimer); idleTimer = null; open = new Map(); },
  };
}

/**
 * The word feed for one start of Covort.
 * @param {{now?: () => number, deliver: (win: object, name: string, payload: object) => *, pick: (hwnd: number) => object|null,
 *   onHello?: (hello: object) => void, timers?: {set: Function, clear: Function}}} deps
 *   deliver sends a page event to a window; pick gives the window a start is for, or null
 * @returns {{handle: (value: object) => object, engine: () => object|null, wordsAt: () => number, close: () => void}}
 */
function createFeed({ now = Date.now, deliver, pick, onHello = () => {}, timers = DEFAULT_TIMERS } = {}) {
  if (typeof deliver !== 'function') throw new Error('The word feed needs a way to reach a window.');
  if (typeof pick !== 'function') throw new Error('The word feed needs a way to find the window words are for.');
  const send = (win, name, payload) => { try { deliver(win, name, payload); } catch { /* a window that went away misses it */ } };
  // Each window answers to the utterance that latched it last. The page's listening event names no utterance, so an
  // older hold whose full pass is still running must not turn off, or reopen, a window a newer hold has taken.
  let owners = new Map();
  const owns = (id, u) => Boolean(u && u.target) && owners.get(u.target) === id;
  const listening = (id, u, payload) => { if (owns(id, u)) send(u.target, 'listening', payload); };
  // An utterance leaves: its window stops listening, which stops its microphone, and the window is no one's.
  const leave = (id, u) => {
    if (!owns(id, u)) return;
    if (u.listening) send(u.target, 'listening', { on: false });
    owners = new Map([...owners].filter(([win]) => win !== u.target));
  };
  const open = createUtterances({ now, timers, leave });
  let hello = null, wordsAt = -Infinity, closed = false;

  function step(v) {
    if (v.type === 'start') {
      const target = pick(v.hwnd) || null;
      open.add(v.utterance, { target, listening: false, at: now() });
      if (target) owners = new Map([...owners, [target, v.utterance]]);
      return { ok: true, target: Boolean(target) };
    }
    const u = open.get(v.utterance);
    if (!u) return v.type === 'end' || v.type === 'release' ? { ok: true } : { ok: true, target: false };
    if (v.type === 'end') {
      open.set(v.utterance, null);
      leave(v.utterance, u);
      return { ok: true };
    }
    if (v.type === 'release') return release(v.utterance, u);
    if (!u.target) return { ok: true, target: false };
    open.set(v.utterance, { ...u, at: now(), ...(v.type === 'listen' ? { listening: true } : {}) });
    if (v.type === 'listen' && !u.listening) listening(v.utterance, u, u.released ? { on: true, mic: false } : { on: true });
    if (v.type === 'words') wordsAt = now();
    return { ok: true, target: true };
  }

  // The talk key was let go: the window's microphone closes at once, while its listening look stays until the end,
  // which comes only after the engine's full pass, its cleanup and the paste.
  function release(id, u) {
    if (u.released || !u.target) return { ok: true };
    open.set(id, { ...u, at: now(), released: true });
    if (u.listening) listening(id, u, { on: true, mic: false });
    return { ok: true };
  }

  function handle(v) {
    if (closed) return { ok: false, error: 'The word feed is closed.' };
    if (v.type !== 'hello') { const answer = step(v); open.sweep(); return answer; }
    hello = Object.freeze({ engine: v.engine, talkKey: v.talkKey || '', askKey: v.askKey || '', at: now() });
    try { onHello(hello); } catch { /* a listener that fails never stops the feed */ }
    return { ok: true };
  }

  const close = () => { closed = true; open.close(); owners = new Map(); };
  return { handle, close, engine: () => hello, wordsAt: () => wordsAt };
}

module.exports = { parse, pickTarget, handleOf, discoveryFile, writeDiscovery, removeDiscovery, createFeed, ENGINES, TYPES, REASONS, IDLE_END_MS, MAX_OPEN, MAX_LEN };
