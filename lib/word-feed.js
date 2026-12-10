// The main process's side of the word feed (docs/word-feed.md). A dictation engine posts how long each word it hears
// is; this checks each body, keeps the engine's hello, latches the window a start is for, and moves that window's water
// one word at a time through lib/word-schedule.js. Bodies carry lengths only: one with text, or any field the format
// does not name, is refused. voice.json tells engines where to post and with which token.
'use strict';
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const { envGet } = require('./paths');
const ws = require('./word-schedule');

const ENGINES = Object.freeze(['localflow', 'ptt-dictate']);
const TYPES = Object.freeze(['hello', 'start', 'listen', 'words', 'end']);
const REASONS = Object.freeze(['final', 'cancel', 'empty', 'failed', 'loading']);
const COMMON = Object.freeze(['v', 'engine', 'type']);
const FIELDS = Object.freeze({ hello: ['talkKey', 'askKey'], start: ['utterance', 'hwnd'], listen: ['utterance'], words: ['utterance', 'lens'], end: ['utterance', 'reason'] });
const TEXT_FIELDS = new Set(['text', 'words', 'word', 'transcript', 'partial', 'final']);
const UTTERANCE = /^[a-z]+-[0-9]{1,9}$/;
const KEY_NAME = /^[A-Za-z0-9][A-Za-z0-9 +_-]{0,39}$/;
const TOKEN = /^[\x21-\x7e]{8,512}$/;
const MAX_LENS = 12;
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
  if (b.type === 'words' && !(Array.isArray(b.lens) && b.lens.length >= 1 && b.lens.length <= MAX_LENS && b.lens.every(n => wholeIn(n, 1, ws.MAX_LEN)))) {
    return `The lens must be 1 to ${MAX_LENS} whole word lengths from 1 to ${ws.MAX_LEN}.`;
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
  if (!TYPES.includes(body.type)) return no('The type must be hello, start, listen, words or end.');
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

function waitingLens(queue) {
  return queue.reduce((n, item) => n + (item.lens ? item.lens.length : 0), 0);
}

const byTime = (a, b) => a.at - b.at;

// The newest words, at most 12 in all: the oldest waiting go first, and the rest move up into their place so the water
// does not stop while speech goes on. Items that turn listening off always stay where they are.
function capWaiting(queue) {
  const sorted = [...queue].sort(byTime);
  let drop = waitingLens(sorted) - ws.MAX_WAITING;
  if (drop <= 0) return sorted;
  const firstAt = sorted.find(i => i.lens).at;
  const kept = sorted.reduce((acc, item) => {
    if (!item.lens || drop <= 0) return [...acc, item];
    const cut = Math.min(drop, item.lens.length);
    drop -= cut;
    return cut < item.lens.length ? [...acc, { ...item, lens: item.lens.slice(cut) }] : acc;
  }, []);
  const shift = firstAt - kept.find(i => i.lens).at;
  return kept.map(i => (i.lens ? { ...i, at: i.at + shift } : i));
}

// The pushes waiting to go out, to every window: each goes at its time, the words for one window merged into one push.
function createPusher({ now, timers, send }) {
  let queue = [], lastAt = -Infinity, timer = null, closed = false;

  function fire() {
    timer = null;
    const t = now();
    const due = queue.filter(i => i.at <= t).sort(byTime);
    queue = queue.filter(i => i.at > t);
    const targets = [...new Set(due.filter(i => i.lens).map(i => i.target))];
    targets.forEach(target => send(target, 'word', { lens: due.filter(i => i.lens && i.target === target).flatMap(i => i.lens) }));
    if (targets.length) lastAt = t;
    due.filter(i => i.off).forEach(i => send(i.target, 'listening', { on: false }));
    arm();
  }

  // A push that is due now goes at once; the next one waits for its time.
  function arm() {
    if (timer) timers.clear(timer);
    timer = null;
    if (closed || !queue.length) return;
    const wait = Math.min(...queue.map(i => i.at)) - now();
    if (wait <= 0) { fire(); return; }
    timer = timers.set(fire, wait);
  }

  return {
    add(plan) { queue = capWaiting([...queue, ...plan]); arm(); },
    // What waits for an utterance is dropped; keep gives what goes in its place.
    replace(utterance, keep) { queue = [...queue.filter(i => i.utterance !== utterance), ...keep]; arm(); },
    waitingFor: utterance => queue.filter(i => i.utterance === utterance && i.lens).flatMap(i => i.lens),
    lastPlanned: () => (queue.length ? Math.max(...queue.map(i => i.at)) : lastAt),
    lastAt: () => lastAt,
    waiting: () => waitingLens(queue),
    close() { closed = true; if (timer) timers.clear(timer); timer = null; queue = []; },
  };
}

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

// One push per new word, for the utterance's window, after what is already planned.
function wordPlan(pusher, u, v, t, rng) {
  return ws.schedule(v.lens, pusher.lastPlanned(), t, rng).map(p => ({ ...p, target: u.target, utterance: v.utterance }));
}

// What lands after end final: the words still waiting, within 600 ms, and then listening goes off.
function finalPlan(pusher, u, v, t) {
  const plan = ws.flush(pusher.waitingFor(v.utterance), pusher.lastAt(), t).map(p => ({ ...p, target: u.target, utterance: v.utterance }));
  const offAt = plan.length ? plan[plan.length - 1].at : t;
  return [...plan, ...(u.listening ? [{ at: offAt, target: u.target, utterance: v.utterance, off: true }] : [])];
}

/**
 * The word feed for one start of Covort.
 * @param {{now?: () => number, rng?: () => number, deliver: (win: object, name: string, payload: object) => *,
 *   pick: (hwnd: number) => object|null, onHello?: (hello: object) => void, timers?: {set: Function, clear: Function}}} deps
 *   deliver sends a page event to a window; pick gives the window a start is for, or null
 * @returns {{handle: (value: object) => object, engine: () => object|null, waiting: () => number, wordsAt: () => number, close: () => void}}
 */
function createFeed({ now = Date.now, rng = Math.random, deliver, pick, onHello = () => {}, timers = DEFAULT_TIMERS } = {}) {
  if (typeof deliver !== 'function') throw new Error('The word feed needs a way to reach a window.');
  if (typeof pick !== 'function') throw new Error('The word feed needs a way to find the window words are for.');
  const send = (win, name, payload) => { try { deliver(win, name, payload); } catch { /* a window that went away misses a push */ } };
  const pusher = createPusher({ now, timers, send });
  // An utterance leaves: its listening goes off now and what waits for it is dropped, unless keep gives what lands first.
  const leave = (id, u, keep = []) => {
    if (u && u.listening && !keep.some(i => i.off)) send(u.target, 'listening', { on: false });
    pusher.replace(id, keep);
  };
  const open = createUtterances({ now, timers, leave });
  let hello = null, wordsAt = -Infinity, closed = false;

  function step(v) {
    if (v.type === 'start') {
      const target = pick(v.hwnd) || null;
      open.add(v.utterance, { target, listening: false, at: now() });
      return { ok: true, target: Boolean(target) };
    }
    const u = open.get(v.utterance);
    if (!u) return v.type === 'end' ? { ok: true } : { ok: true, target: false };
    if (v.type === 'end') {
      const keep = v.reason === 'final' && u.target ? finalPlan(pusher, u, v, now()) : [];
      open.set(v.utterance, null);
      leave(v.utterance, u, keep);
      return { ok: true };
    }
    if (!u.target) return { ok: true, target: false };
    open.set(v.utterance, { ...u, at: now(), ...(v.type === 'listen' ? { listening: true } : {}) });
    if (v.type === 'listen' && !u.listening) send(u.target, 'listening', { on: true });
    if (v.type === 'words') { wordsAt = now(); pusher.add(wordPlan(pusher, u, v, wordsAt, rng)); }
    return { ok: true, target: true };
  }

  function handle(v) {
    if (closed) return { ok: false, error: 'The word feed is closed.' };
    if (v.type !== 'hello') { const answer = step(v); open.sweep(); return answer; }
    hello = Object.freeze({ engine: v.engine, talkKey: v.talkKey || '', askKey: v.askKey || '', at: now() });
    try { onHello(hello); } catch { /* a listener that fails never stops the feed */ }
    return { ok: true };
  }

  const close = () => { closed = true; pusher.close(); open.close(); };
  return { handle, close, engine: () => hello, waiting: pusher.waiting, wordsAt: () => wordsAt };
}

module.exports = { parse, pickTarget, handleOf, discoveryFile, writeDiscovery, removeDiscovery, createFeed, ENGINES, TYPES, REASONS, IDLE_END_MS, MAX_OPEN };
