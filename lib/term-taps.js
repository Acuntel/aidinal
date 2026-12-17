'use strict';
// Read-only taps of each open orb's terminal output, for the phone's Terminal tab (MT.md MO7). They hear the bus main.js
// already emits on (term-data with the orb and its output, term-exit, orb-closed), so main.js is not changed: each orb
// keeps its last 48 KB, starting at a line, for a phone that opens late, and passes each new piece (32 KB at most) to
// its listeners. A new start of the orb's Claude Code (its startedAt changed) empties the output and says started; an
// exit says its code; a new terminal size says resize; a closed orb says gone and is forgotten. A tap only reads: a
// phone's keys and the size it takes go through lib/term-size.js, whose doors main.js and hub.js attach. Each orb takes
// at most eight listeners of each event.
// The shape is the main orb's ctx.hub.termTap() (replay and on), plus grid, resize and gone.
const { lastBytes, piecesOf } = require('./main-term');

const REPLAY_BYTES = 48 * 1024;
const PIECE_BYTES = 32 * 1024;
const LINE_SEEK = 4096;                    // lib/main-term.js starts a replay at a line this close to its cut
const LISTENERS_MAX = 8;
const EVENTS = Object.freeze(['data', 'started', 'exit', 'resize', 'gone']);
const GRID_MAX = 1000;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keyOf = rec => (isObj(rec) && typeof rec.key === 'string' && rec.key ? rec.key : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const size = v => (Number.isInteger(v) && v > 0 && v <= GRID_MAX ? v : 0);

function gridOf(rec) {
  const g = isObj(rec.grid) ? rec.grid : {};
  return size(g.cols) && size(g.rows) ? { cols: g.cols, rows: g.rows } : null;
}
const sameGrid = (a, b) => (a === null ? b === null : b !== null && a.cols === b.cols && a.rows === b.rows);
const noListeners = () => Object.fromEntries(EVENTS.map(n => [n, []]));

/**
 * The taps of every open orb's terminal, from the app's bus.
 * @param {{bus: {on: Function}, now?: () => number, report?: (line: string) => void}} opts
 * @returns {{tap: (rec: object) => ({replay: Function, on: Function}|null), close: () => void}} tap(rec).replay() gives
 *   {data, running, startedAt, ended, grid}; tap(rec).on(name, fn) gives the function that stops listening
 */
function createTermTaps(opts = {}) {
  const o = isObj(opts) ? opts : {};
  if (!isObj(o.bus) || typeof o.bus.on !== 'function') throw new Error('The terminal taps need the app\'s bus.');
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const report = typeof o.report === 'function' ? o.report : () => {};
  const told = new Set();
  const entries = new Map();
  const put = (key, e) => { entries.set(key, e); return e; };
  const fresh = rec => ({ buf: '', running: Boolean(rec.term), startedAt: num(rec.startedAt), ended: 0, grid: gridOf(rec), listeners: noListeners() });
  const entryOf = rec => entries.get(keyOf(rec)) || put(keyOf(rec), fresh(rec));

  function tell(e, name, payload) {
    for (const fn of e.listeners[name]) {
      try { fn(payload); } catch (err) {
        const line = `A phone could not take a terminal piece (${why(err)}).`;
        if (!told.has(line)) { told.add(line); try { report(line); } catch { /* a broken log never stops the taps */ } }
      }
    }
  }

  // A new start of the orb's Claude Code begins its output again; a new size is said before the output drawn at it.
  function settle(key, rec) {
    let e = entryOf(rec);
    const startedAt = num(rec.startedAt);
    if (startedAt && startedAt !== e.startedAt) {
      e = put(key, { ...e, buf: '', startedAt, ended: 0, running: true });
      tell(e, 'started', { startedAt });
    }
    const grid = gridOf(rec);
    if (grid && !sameGrid(grid, e.grid)) {
      e = put(key, { ...e, grid });
      tell(e, 'resize', { ...grid });
    }
    return e;
  }

  function onData(rec, out) {
    const key = keyOf(rec);
    if (!key || typeof out !== 'string' || !out) return;
    const e = settle(key, rec);
    const joined = e.buf + out;
    const buf = joined.length > 2 * REPLAY_BYTES ? joined.slice(-(REPLAY_BYTES + LINE_SEEK)) : joined;
    const next = put(key, { ...e, buf, running: true, ended: 0 });
    piecesOf(out, PIECE_BYTES).forEach(piece => tell(next, 'data', piece));
  }

  function onExit(rec, code) {
    const key = keyOf(rec), e = key ? entries.get(key) : null;
    if (!e) return;
    tell(put(key, { ...e, running: false, ended: now() }), 'exit', { code: Number.isFinite(code) ? code : null });
  }

  function onClosed(rec) {
    const key = keyOf(rec), e = key ? entries.get(key) : null;
    if (!e) return;
    entries.delete(key);
    tell(e, 'gone', {});
  }

  function listen(key, name, fn) {
    if (!EVENTS.includes(name)) throw new Error(`An orb's terminal has no event called ${String(name).slice(0, 40)}.`);
    if (typeof fn !== 'function') throw new Error('A listener of an orb\'s terminal must be a function.');
    const e = entries.get(key);
    if (!e) return () => {};
    if (e.listeners[name].length >= LISTENERS_MAX) throw new Error(`An orb's terminal takes at most ${LISTENERS_MAX} listeners of each event.`);
    put(key, { ...e, listeners: { ...e.listeners, [name]: [...e.listeners[name], fn] } });
    return () => {
      const cur = entries.get(key);
      if (cur) put(key, { ...cur, listeners: { ...cur.listeners, [name]: cur.listeners[name].filter(f => f !== fn) } });
    };
  }

  function replayOf(key) {
    const e = entries.get(key);
    if (!e) return { data: '', running: false, startedAt: 0, ended: 0, grid: null };
    return { data: lastBytes(e.buf, REPLAY_BYTES), running: e.running, startedAt: e.startedAt, ended: e.ended, grid: e.grid ? { ...e.grid } : null };
  }

  const offs = [o.bus.on('term-data', onData), o.bus.on('term-exit', onExit), o.bus.on('orb-closed', onClosed)];
  return {
    tap(rec) {
      const key = keyOf(rec);
      if (!key) return null;
      entryOf(rec);
      return Object.freeze({ replay: () => replayOf(key), on: (name, fn) => listen(key, name, fn) });
    },
    close() { offs.forEach(off => { try { off(); } catch { /* already gone */ } }); },
  };
}

module.exports = { createTermTaps, REPLAY_BYTES, PIECE_BYTES, LISTENERS_MAX, EVENTS };
