'use strict';
// The main orb's session engine: one long-running interactive Claude Code in a terminal, kept out of ctx.orbs. It starts
// only through the terminal module it is given (main.js's node-pty through ctx.pty, or a stand-in in tests); without one
// it says so and starts nothing. Words are typed as one bracketed paste, so none of them acts as a key, with Enter 600 ms
// later, and only once this start's SessionStart hook has written session.json (one dated before this start never
// counts), as main.js types into a sub orb. Enter goes only to the start its paste went to, and the next words wait for
// it; while Claude Code waits for a key, a picker or a sign-in (held) no paste and no Enter go. Words a start leaves
// untyped are reported when it ends and kept for the next start, never dropped. A saved conversation is resumed once:
// when Claude Code says it no longer has it, a fresh start follows at once with the words kept, and that conversation
// is never tried again. The last 48 KB of output (as a page event carries it) are kept for a page that opens late, the
// last 8 KB tell why a start ended (lib/hub-chat.js classifyFailure), and output goes to listeners in pieces of at most
// 32 KB. A 300 ms beat runs only while Claude Code runs.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const { createTitleFilter } = require('./windows');
const { classifyFailure } = require('./hub-chat');

const BEAT_MS = 300;
const ENTER_AFTER_MS = 600;
const STUCK_MS = 20000;                  // no session this long after a start: it waits on a question, a sign-in or a picker
const REPLAY_BYTES = 48 * 1024;
const PIECE_BYTES = 32 * 1024;
const TAIL_CHARS = 8 * 1024;
const KEYS_MAX = 16 * 1024;
const WORDS_MAX = 16 * 1024;
const PENDING_MAX = 100;
const LINE_SEEK = 4096;                  // the replay starts at the next line when one begins this close to its cut
const ID_MAX = 80;
const GRID = Object.freeze({ cols: 80, rows: 24, minCols: 20, minRows: 6, maxCols: 1000, maxRows: 500 });
const SESSION_FILE = 'session.json';
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
// The characters a message for the main orb may not hold: C0 and C1 controls but the tab and the line feed, and the line
// and paragraph separators, so nothing in the words acts as Enter or a key (lib/main-session.js uses the same rule). A
// CRLF is a line feed by the time it is judged (lineFeeds).
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
const lineFeeds = s => (typeof s === 'string' ? s.replace(/\r\n/g, '\n') : s);
const WIDE = /[^\x00-\xff]/;             // a page event carries such a string at two bytes a character
const EVENTS = Object.freeze(['data', 'started', 'ready', 'session', 'typed', 'exit', 'fresh', 'stuck', 'beat', 'resize']);
const SAY = Object.freeze({
  noPty: 'The main orb\'s terminal is not available here, so its Claude Code did not start.',
  noSpec: 'The main orb\'s Claude Code could not be set up.',
  notRunning: 'The main orb\'s Claude Code is not running.',
  keysText: 'Keys for the terminal come as text.',
  keysLong: 'Keys for the terminal come at most 16 KB at a time.',
  empty: 'Type something first.',
  wordsLong: 'Words typed into the main orb hold at most 16 KB.',
  control: 'The words hold a control character, so nothing was typed.',
  full: `The main orb already has ${PENDING_MAX} messages waiting for its Claude Code to start.`,
  grid: 'A terminal size needs two numbers.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const refuse = error => ({ ok: false, error });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
const gridOf = (cols, rows) => ({ cols: clamp(cols, GRID.minCols, GRID.maxCols), rows: clamp(rows, GRID.minRows, GRID.maxRows) });
const bytesOf = s => (WIDE.test(s) ? 2 : 1) * s.length;
const isHigh = c => c >= 0xd800 && c <= 0xdbff;
const isLow = c => c >= 0xdc00 && c <= 0xdfff;
const copyItem = item => ({ id: item.id, words: item.words, enter: item.enter });
const isId = v => (typeof v === 'string' && v.length > 0 && v.length <= ID_MAX) || isNum(v);

/**
 * The end of a terminal's output that fits max bytes as a page event carries it, starting at a line when one starts
 * close to the cut, and never inside a character.
 * @param {string} s
 * @param {number} max
 * @returns {string}
 */
function lastBytes(s, max) {
  if (bytesOf(s) <= max) return s;
  const narrow = s.slice(-max);
  let cut = WIDE.test(narrow) ? s.slice(-Math.floor(max / 2)) : narrow;
  if (cut && isLow(cut.charCodeAt(0))) cut = cut.slice(1);
  const nl = cut.indexOf('\n');
  return nl >= 0 && nl < LINE_SEEK ? cut.slice(nl + 1) : cut;
}

/**
 * Output in pieces of at most max bytes as a page event carries them, split between whole characters.
 * @param {string} s
 * @param {number} max
 * @returns {string[]}
 */
function piecesOf(s, max) {
  if (bytesOf(s) <= max) return [s];
  const size = WIDE.test(s) ? Math.floor(max / 2) : max;
  const out = [];
  for (let at = 0; at < s.length;) {
    let end = Math.min(s.length, at + size);
    if (end < s.length && isHigh(s.charCodeAt(end - 1))) end -= 1;
    out.push(s.slice(at, end));
    at = end;
  }
  return out;
}

const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const CSI = /\x1b\[[0-?]*[ -/]*([@-~])/g;
const OTHER_ESC = /\x1b(?:[()*+][ -~]|[@-Z\\-_])/g;   // a character set chosen, and the two-character sequences
const MOVES = 'HfABEFd';                 // cursor moves to another line read as a line break; a move along it as a space

/**
 * A terminal's raw output as plain words: escape sequences out, cursor moves read as spaces and line breaks.
 * @param {string} raw
 * @returns {string}
 */
function plainText(raw) {
  return str(raw).replace(OSC, '').replace(CSI, (m, f) => (f === 'C' || f === 'G' ? ' ' : MOVES.includes(f) ? '\n' : ''))
    .replace(OTHER_ESC, '').replace(/\r/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/**
 * The main orb's session engine.
 * @param {{dir: string, spec: (o: {resume: string}) => ({file: string, args: string[], cwd: string, env: object}|{error: string}),
 *   pty?: object|(() => object|null), clock?: object, onProblem?: (line: string) => void, held?: () => boolean}} opts dir is
 *   the main orb's folder (its AIDINAL_ORB_DIR); spec builds Claude Code's start (lib/launch.js mainOrbTermSpec); pty is
 *   node-pty or a getter for it; clock gives now, setTimeout, clearTimeout, setInterval and clearInterval (the real ones
 *   by default); held says Claude Code waits for a key, a picker or a sign-in, when nothing is pasted and no Enter goes
 * @returns {object} start, stop, restart, write, resize, type, replay, state, left, drop, failure, on
 */
function createMainTerm(opts = {}) {
  const o = isObj(opts) ? opts : {};
  if (!path.isAbsolute(str(o.dir))) throw new Error('The main orb\'s terminal needs the full path of the main orb\'s folder.');
  if (typeof o.spec !== 'function') throw new Error('The main orb\'s terminal needs a way to build its Claude Code\'s start.');
  const dir = o.dir;
  const clock = { now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval, ...(isObj(o.clock) ? o.clock : {}) };
  const onProblem = typeof o.onProblem === 'function' ? o.onProblem : () => {};
  const ptyNow = () => { try { return typeof o.pty === 'function' ? o.pty() : o.pty; } catch { return null; } };
  // Whether Claude Code waits for a key, a picker or a sign-in now: nothing is pasted and no Enter goes while it does.
  const isHeld = () => { try { return typeof o.held === 'function' && o.held() === true; } catch { return false; } };
  let listeners = Object.fromEntries(EVENTS.map(n => [n, []]));
  // cur is the running start's record, replaced whole when it changes; each start has its own number, so a start that
  // ended is never heard again.
  let cur = null, starts = 0, beat = null, typing = null, pending = [], lost = new Set(), said = new Set();
  let grid = { cols: GRID.cols, rows: GRID.rows }, replayBuf = '', tailBuf = '', ended = 0, lastExit = null, lastStartedAt = 0, known = '', seq = 0;
  const isCur = id => Boolean(cur) && cur.id === id;
  const setCur = fields => { cur = { ...cur, ...fields }; };
  const kill = term => { try { term.kill(); } catch { /* already gone */ } };

  function report(line) {
    if (said.has(line)) return;
    said = new Set([...said, line]);
    try { onProblem(line); } catch { /* the report itself never stops the terminal */ }
  }
  function emit(name, payload) {
    for (const fn of listeners[name]) {
      try { fn(payload); } catch (e) { report(`A part listening to the main orb's terminal failed (${why(e)}).`); }
    }
  }
  const usable = id => (SESSION.test(str(id)) && !lost.has(id) ? id : '');

  function clearSession() {
    try { fs.rmSync(path.join(dir, SESSION_FILE), { force: true }); } catch (e) {
      report(`Covort could not remove the session file the main orb's earlier start left (${why(e)}).`);
    }
  }
  function specFor(resume) {
    let spec;
    try { spec = o.spec({ resume }); } catch (e) { return { error: `${SAY.noSpec.replace(/\.$/, '')} (${why(e)}).` }; }
    if (!isObj(spec)) return { error: SAY.noSpec };
    if (str(spec.error)) return { error: spec.error };
    return str(spec.file) && Array.isArray(spec.args) ? spec : { error: SAY.noSpec };
  }

  // One start of Claude Code at grid g, resuming resume when it names a conversation.
  function spawnRun(g, resume) {
    const p = ptyNow();
    if (!isObj(p) || typeof p.spawn !== 'function') return refuse(SAY.noPty);
    const spec = specFor(resume);
    if (spec.error) return refuse(spec.error);
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return refuse(`Covort could not make the main orb's folder (${why(e)}).`); }
    clearSession();
    starts += 1;
    const id = starts, startedAt = clock.now();   // a session.json from before this moment never counts
    const made = spawnTerm(p, spec, g, id);
    if (made.error) return refuse(made.error);
    cur = { id, term: made.term, subs: made.subs, startedAt, resume, ready: false, sessionAt: 0, session: '', stuck: false, titles: createTitleFilter() };
    const was = grid;
    grid = g; replayBuf = ''; tailBuf = ''; ended = 0; lastExit = null; lastStartedAt = startedAt;
    beat = clock.setInterval(() => onBeat(id), BEAT_MS);
    if (beat && typeof beat.unref === 'function') beat.unref();
    emit('started', { startedAt, resumed: Boolean(resume) });
    sizeSaid(was);
    return { ok: true, started: true, resumed: Boolean(resume) };
  }
  // The terminal itself, heard by its start's number.
  function spawnTerm(p, spec, g, id) {
    let term = null;
    try {
      term = p.spawn(spec.file, spec.args, { name: 'xterm-256color', cols: g.cols, rows: g.rows, cwd: spec.cwd, env: spec.env });
      return { term, subs: [term.onData(d => onData(id, d)), term.onExit(e => onExit(id, e))] };
    } catch (e) {
      if (term) kill(term);
      return { error: `Covort could not start the main orb's Claude Code (${why(e)}).` };
    }
  }

  // The running start ends: its listeners go, its beat stops, and a paste still waiting for its Enter goes back to the
  // head. Gives the start that ended and the words it left.
  function endRun(code, kind) {
    const run = cur;
    run.subs.forEach(s => { try { s.dispose(); } catch { /* already gone */ } });
    if (beat) clock.clearInterval(beat);
    beat = null;
    if (typing) { clock.clearTimeout(typing.timer); pending = [typing.item, ...pending]; typing = null; }
    cur = null;
    ended = clock.now();
    lastExit = { code, kind };
    return { run, left: pending.map(copyItem) };
  }

  function onData(id, d) {
    if (!isCur(id)) return;
    const out = cur.titles(String(d));
    if (!out) return;
    replayBuf += out;
    if (replayBuf.length > 2 * REPLAY_BYTES) replayBuf = replayBuf.slice(-(REPLAY_BYTES + LINE_SEEK));
    tailBuf += out;
    if (tailBuf.length > 2 * TAIL_CHARS) tailBuf = tailBuf.slice(-TAIL_CHARS);
    piecesOf(out, PIECE_BYTES).forEach(piece => emit('data', piece));
  }

  const failure = () => classifyFailure(null, plainText(tailBuf.slice(-TAIL_CHARS)));

  // Claude Code ended by itself. A resumed start that ended before its session began, because Claude Code no longer has
  // that conversation, starts fresh at once with its words; anything else is the exit, with the words it left.
  function onExit(id, e) {
    if (!isCur(id)) return;
    const code = isObj(e) && isNum(e.exitCode) ? e.exitCode : null;
    const read = failure().kind;
    const kind = code === 0 && read === 'other' ? 'none' : read;
    const { run, left } = endRun(code, kind);
    if (run.resume && !run.ready && kind === 'resume') {
      lost = new Set([...lost, run.resume]);
      if (spawnRun(grid, '').ok) { emit('fresh', { lost: run.resume }); return; }
    }
    emit('exit', { code, kind, left, ready: run.ready, startedAt: run.startedAt, ended, stopped: false });
  }

  // This start's session, from its SessionStart hook: the first makes it ready and types what waits; a later one (/clear,
  // /resume, a compact) moves it to the session it names.
  function readSession() {
    const s = atomic.readJson(path.join(dir, SESSION_FILE), null);
    const at = isObj(s) ? Number(s.at) : NaN;
    if (!isObj(s) || s.v !== 1 || !Number.isFinite(at) || at < cur.startedAt || (cur.ready && at <= cur.sessionAt)) return;
    const session = SESSION.test(str(s.session)) ? s.session : cur.session;
    const source = str(s.source).slice(0, 20);
    const was = cur.ready;
    setCur({ ready: true, sessionAt: at, session });
    if (session) known = session;
    if (was) { emit('session', { session, source, at }); return; }
    emit('ready', { session, source, at });
    typeNext();
  }

  function onBeat(id) {
    if (!isCur(id)) return;
    readSession();
    if (isCur(id)) typeNext();
    if (isCur(id) && !cur.ready && !cur.stuck && clock.now() - cur.startedAt >= STUCK_MS) {
      setCur({ stuck: true });
      emit('stuck', { startedAt: cur.startedAt });
    }
    if (isCur(id)) emit('beat', { at: clock.now() });
  }

  function writeTo(term, data) {
    try { term.write(data); return true; } catch (e) {
      report(`Covort could not type into the main orb's Claude Code (${why(e)}).`);
      return false;
    }
  }
  const typed = item => emit('typed', { ...copyItem(item), at: clock.now() });

  // The words waiting go one after another once the start is ready: each as one paste, Enter 600 ms after its own paste.
  // Nothing goes while Claude Code waits for a key; a beat tries again. held() may read what Claude Code did and end
  // this start, so the start is looked at again after it.
  const canType = () => Boolean(cur && cur.ready && !typing && pending.length);
  function typeNext() {
    while (canType()) {
      if (isHeld() || !canType()) return;
      const id = cur.id, [item, ...rest] = pending;
      if (!writeTo(cur.term, `${PASTE_START}${item.words}${PASTE_END}`)) return;
      pending = rest;
      if (!item.enter) { typed(item); continue; }
      typing = { item, id, timer: clock.setTimeout(() => enterFor(id), ENTER_AFTER_MS) };
    }
  }
  const typingFor = id => Boolean(typing) && typing.id === id && isCur(id);
  // An Enter due while Claude Code waits for a key waits a beat and looks again, so it never answers the dialog.
  function enterFor(id) {
    const held = typingFor(id) && isHeld();
    if (!typingFor(id)) return;
    if (held) { typing = { ...typing, timer: clock.setTimeout(() => enterFor(id), BEAT_MS) }; return; }
    const t = typing;
    typing = null;
    if (!writeTo(cur.term, '\r')) { pending = [t.item, ...pending]; return; }
    typed(t.item);
    typeNext();
  }

  /** Starts Claude Code, or resizes the one running. resume is a conversation to go on with, tried once. */
  function start(p = {}) {
    const q = isObj(p) ? p : {};
    const sized = isNum(q.cols) && isNum(q.rows);
    if (cur) {
      if (sized) resize(q.cols, q.rows);
      return { ok: true, started: false };
    }
    return spawnRun(sized ? gridOf(q.cols, q.rows) : grid, usable(q.resume));
  }

  /** Stops Claude Code on purpose; the words it left wait for the next start. */
  function stop() {
    if (!cur) return false;
    const { run, left } = endRun(null, 'none');
    kill(run.term);
    emit('exit', { code: null, kind: 'none', left, ready: run.ready, startedAt: run.startedAt, ended, stopped: true });
    return true;
  }

  /**
   * Starts Claude Code again at the same size, in its conversation or (fresh) a new one. A new start that is refused
   * ends as an exit with the words left and the reason (refused), as nothing runs after it.
   */
  function restart(p = {}) {
    const resume = isObj(p) && p.fresh === true ? '' : usable((cur && cur.session) || known);
    const was = cur ? endRun(null, 'none').run : null;
    if (was) kill(was.term);
    const r = spawnRun(grid, resume);
    const ran = { ready: Boolean(was && was.ready), startedAt: was ? was.startedAt : lastStartedAt };
    if (!r.ok) emit('exit', { code: null, kind: 'none', left: pending.map(copyItem), ...ran, ended, stopped: false, refused: r.error });
    return r;
  }

  /** The person's keys, as the terminal page sends them. */
  function write(data) {
    if (typeof data !== 'string' || !data) return refuse(SAY.keysText);
    if (data.length > KEYS_MAX) return refuse(SAY.keysLong);
    if (!cur) return refuse(SAY.notRunning);
    return writeTo(cur.term, data) ? { ok: true } : refuse(SAY.notRunning);
  }

  function resize(cols, rows) {
    if (!isNum(cols) || !isNum(rows)) return refuse(SAY.grid);
    const was = grid;
    grid = gridOf(cols, rows);
    if (cur) { try { cur.term.resize(grid.cols, grid.rows); } catch (e) { report(`Covort could not resize the main orb's terminal (${why(e)}).`); } }
    sizeSaid(was);
    return { ok: true, ...grid };
  }
  // A size other than the one before is said, so a read-only view (the phone's) draws at the terminal's own width.
  function sizeSaid(was) {
    if (was.cols !== grid.cols || was.rows !== grid.rows) emit('resize', { ...grid });
  }

  /**
   * Words for Claude Code's prompt, as one paste, with Enter when asked; they wait until this start is ready. first puts
   * them ahead of the words already waiting (a message typed again after a lost conversation).
   */
  function type(given, p = {}) {
    const q = isObj(p) ? p : {};
    const words = lineFeeds(given);
    if (typeof words !== 'string' || !words.trim()) return refuse(SAY.empty);
    if (words.length > WORDS_MAX) return refuse(SAY.wordsLong);
    if (CONTROL.test(words)) return refuse(SAY.control);
    if (pending.length >= PENDING_MAX) return refuse(SAY.full);
    seq += 1;
    const item = { id: isId(q.id) ? q.id : `w${seq}`, words, enter: q.enter === true };
    pending = q.first === true ? [item, ...pending] : [...pending, item];
    const queued = !(cur && cur.ready);
    typeNext();
    return { ok: true, id: item.id, queued };
  }

  const left = () => [...(typing ? [typing.item] : []), ...pending].map(copyItem);
  return {
    start, stop, restart, write, resize, type, failure, left,
    /** The words waiting, given back and forgotten. */
    drop() { const was = left(); pending = []; return was; },
    replay: () => ({ data: lastBytes(replayBuf, REPLAY_BYTES), running: Boolean(cur), startedAt: lastStartedAt, ended }),
    state: () => ({
      running: Boolean(cur), ready: Boolean(cur && cur.ready), startedAt: lastStartedAt, ended, pending: left().length, session: cur ? cur.session : '',
      resumed: Boolean(cur && cur.resume), stuck: Boolean(cur && cur.stuck && !cur.ready), exit: lastExit ? { ...lastExit } : null, grid: { ...grid },
    }),
    /** Listens to one of the events; gives the function that stops listening. */
    on(name, fn) {
      if (!EVENTS.includes(name)) throw new Error(`The main orb's terminal has no event called ${str(name).slice(0, 40)}.`);
      if (typeof fn !== 'function') throw new Error('A listener of the main orb\'s terminal must be a function.');
      listeners = { ...listeners, [name]: [...listeners[name], fn] };
      return () => { listeners = { ...listeners, [name]: listeners[name].filter(f => f !== fn) }; };
    },
  };
}

module.exports = { createMainTerm, plainText, lastBytes, piecesOf, lineFeeds, SAY, CONTROL, BEAT_MS, ENTER_AFTER_MS, STUCK_MS, REPLAY_BYTES, PIECE_BYTES, PASTE_START, PASTE_END };
