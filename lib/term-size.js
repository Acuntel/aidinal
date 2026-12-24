'use strict';
// Who sets the size of each orb's terminal (PT decision 2), as tmux's "latest client wins": the computer (its own
// window), or a paired phone whose Terminal tab is on screen. A phone that opens the tab or types takes the size, at the
// grid that fits its box; the computer gets its own size back, exactly as it was, the moment it is used again (keys
// typed there, its window resized or focused) or when that phone leaves (its tab changes, it hides, or its stream
// closes). With two phones on screen the last to open or type has it, and when it leaves the other still showing gets
// it. The computer's last grid is remembered per orb so it can be put back. A terminal's own answers to Claude Code's
// questions (focus, where the cursor is: web/phone-keys.js isReport) never count as its person using it. A phone's hold
// is a lease: one that has posted no size or keys for LEASE_MS lets go (expire), so a phone that went quiet without
// saying so never keeps the computer's size; a page showing the terminal asks for its size again well inside that.
// Each orb's terminal is reached through a door its owner attaches: main.js for a sub orb (keyOf(rec)), hub.js for the
// main orb (MAIN). The phone's keys (decision 3) go through typed(), only into an orb whose Claude Code runs.
const { isReport } = require('../web/phone-keys.js');

const MAIN = 'main';
const KEYS_MAX = 16 * 1024;              // characters of keys one post carries, as hub.term.write takes them
const GRID = Object.freeze({ minCols: 20, maxCols: 400, minRows: 6, maxRows: 200 });   // what a phone may ask for
const CELLS_MAX = 1000;                  // a terminal's own grid, as the computer may have it
const LEASE_MS = 60 * 1000;              // a phone that posted no size or keys for this long lets go of the size

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const within = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const gridOf = g => (isObj(g) && within(g.cols, GRID.minCols, GRID.maxCols) && within(g.rows, GRID.minRows, GRID.maxRows) ? { cols: g.cols, rows: g.rows } : null);
const sameGrid = (a, b) => Boolean(a && b && a.cols === b.cols && a.rows === b.rows);
const realGrid = g => (isObj(g) && within(g.cols, 1, CELLS_MAX) && within(g.rows, 1, CELLS_MAX) ? { cols: g.cols, rows: g.rows } : null);
const isDoor = d => isObj(d) && ['write', 'resize', 'running', 'grid'].every(k => typeof d[k] === 'function');
const refused = whyNot => ({ ok: false, why: whyNot });

/**
 * The key a sub orb's terminal goes by here, from its record in ctx.orbs; '' without one. Never the main orb's.
 * @param {{key?: string}|null} rec
 * @returns {string}
 */
const keyOf = rec => (isObj(rec) && typeof rec.key === 'string' && rec.key ? `orb:${rec.key}` : '');

/**
 * A sub orb's terminal as a door (main.js attaches it with keyOf(rec)): keys go in only while its Claude Code runs, and
 * a size is kept on the record (for a restart) and put on its terminal when it runs. Keys it typed are passed to onKeys,
 * which counts what a phone leaves unsent in the orb's prompt (parts/36-viewer.js), as the main orb's door does.
 * @param {{term?: {write: Function, resize: Function}|null, grid?: {cols: number, rows: number}}} rec the orb's record
 * @param {(cols: number, rows: number) => {cols: number, rows: number}} fit main.js's grid rule (smallest sizes)
 * @param {(keys: string) => void} [onKeys] told only of keys that went into its terminal
 * @returns {{write: Function, resize: Function, running: Function, grid: Function}}
 */
function orbDoor(rec, fit, onKeys) {
  if (!isObj(rec) || typeof fit !== 'function') throw new Error('An orb\'s terminal door needs its record and the grid rule.');
  const told = typeof onKeys === 'function' ? onKeys : () => {};
  return {
    write: data => {
      if (!rec.term) return false;
      rec.term.write(data);
      try { told(data); } catch { /* a count that breaks never stops the keys */ }
      return true;
    },
    resize: (cols, rows) => {
      const grid = fit(cols, rows);
      rec.grid = grid;   // the record is the shell's own live object, as main.js keeps it
      try { if (rec.term) rec.term.resize(grid.cols, grid.rows); } catch { /* the terminal just closed; its size waits on the record */ }
      return { ok: true, ...grid };
    },
    running: () => Boolean(rec.term),
    grid: () => (isObj(rec.grid) ? { cols: rec.grid.cols, rows: rec.grid.rows } : null),
  };
}

/**
 * The main orb's terminal as a door (hub.js attaches it as MAIN): its session's write and resize; keys it took are
 * passed to onKeys, which its model switch counts.
 * @param {{write: Function, resize: Function, termState: Function, tap: Function}} session lib/main-session.js
 * @param {(keys: string) => void} onKeys
 * @returns {{write: Function, resize: Function, running: Function, grid: Function}}
 */
function mainDoor(session, onKeys) {
  if (!isObj(session) || typeof session.write !== 'function' || typeof onKeys !== 'function') throw new Error('The main orb\'s terminal door needs its session.');
  return {
    write: data => { const r = session.write(data); const ok = isObj(r) && r.ok === true; if (ok) onKeys(data); return ok; },
    resize: (cols, rows) => session.resize(cols, rows),
    running: () => Boolean((session.termState() || {}).running),
    grid: () => { const tap = session.tap(); return isObj(tap) ? (tap.replay() || {}).grid || null : null; },
  };
}

// Nothing to size: a shell without lib/term-size.js (a test's) uses this, and its page and window change nothing here.
const NO_SIZES = Object.freeze({ used: () => null, computer: () => null });

/**
 * The context's terminal sizes, or a stand-in that does nothing.
 * @param {object} ctx the shell context
 * @returns {{used: Function, computer: Function}}
 */
const sizesIn = ctx => (isObj(ctx) && isObj(ctx.termSize) && typeof ctx.termSize.used === 'function' && typeof ctx.termSize.computer === 'function' ? ctx.termSize : NO_SIZES);

/**
 * The sizes of the orbs' terminals and the phones' keys into them.
 * @param {{report?: (line: string) => void, now?: () => number}} [opts] now: the clock of the phones' leases
 * @returns {{attach: Function, computer: Function, used: Function, phone: Function, typed: Function, left: Function,
 *   expire: Function, holder: Function, remembered: Function}} expire() lets go for every phone whose lease ran out and
 *   gives [{key, device}] for each
 *   attach(key, door) gives the function that detaches it; a door is {write(data) => boolean, resize(cols, rows),
 *   running() => boolean, grid() => {cols, rows}|null}. phone and typed answer {ok: true} or {ok: false, why: 'none'
 *   (no such terminal), 'off' (its Claude Code is not running), 'grid' or 'keys' (not a size, not keys)}.
 */
function createTermSize(opts = {}) {
  const report = isObj(opts) && typeof opts.report === 'function' ? opts.report : () => {};
  const clock = isObj(opts) && typeof opts.now === 'function' ? opts.now : Date.now;
  const told = new Set();
  // Per key: its door, the computer's last grid, the phone holding it ('' for the computer) and the phones on screen,
  // newest last, each with the grid it asked for and when it last posted (its lease). Entries are replaced whole.
  let entries = new Map();
  const put = (key, e) => { entries = new Map(entries).set(key, Object.freeze(e)); return entries.get(key); };
  const say = line => { if (told.has(line)) return; told.add(line); try { report(line); } catch { /* a broken log never stops a terminal */ } };
  const running = e => { try { return e.door.running() === true; } catch { return false; } };

  function apply(e, grid) {
    if (!grid) return null;
    try { return e.door.resize(grid.cols, grid.rows) || { ok: true, ...grid }; } catch (err) {
      say(`Covort could not resize an orb's terminal (${why(err)}).`);
      return { ok: true, ...grid };
    }
  }
  const doorGrid = e => { try { return realGrid(e.door.grid()); } catch { return null; } };

  // The computer has it again: its own grid goes back. Gives that grid, or null when nothing changed.
  function toComputer(key, e) {
    if (!e.holder) return null;
    const next = put(key, { ...e, holder: '' });
    if (!next.computer) return null;
    apply(next, next.computer);
    return { ...next.computer };
  }

  // A phone takes it at grid: the computer's grid is remembered first, when the computer held it. The terminal is
  // resized unless it already is that size (one started again under the phone is at the computer's).
  function take(key, e, device, grid) {
    const now = doorGrid(e);
    const computer = e.holder ? e.computer : now || e.computer;
    const phones = [...e.phones.filter(p => p.device !== device), Object.freeze({ device, grid, at: clock() })];
    const next = put(key, { ...e, computer, holder: device, phones });
    if (e.holder !== device || !sameGrid(now, grid)) apply(next, grid);
    return next;
  }

  function leaveOne(key, device) {
    const e = entries.get(key);
    if (!e || !e.phones.some(p => p.device === device)) return null;
    const phones = e.phones.filter(p => p.device !== device);
    const next = put(key, { ...e, phones });
    if (next.holder !== device) return null;
    const after = phones[phones.length - 1];
    if (after) { put(key, { ...next, holder: after.device }); apply(next, after.grid); return { ...after.grid }; }
    return toComputer(key, next);
  }

  return {
    attach(key, door) {
      if (!str(key) || !isDoor(door)) throw new Error('A terminal\'s size needs a key and a door to its terminal.');
      const mine = Object.freeze({ ...door });
      put(key, { door: mine, computer: null, holder: '', phones: [] });
      return () => { const e = entries.get(key); if (e && e.door === mine) { const left = new Map(entries); left.delete(key); entries = left; } };
    },
    /** The computer's own size (its window fitted): remembered, taken back from any phone and put on the terminal. */
    computer(key, grid) {
      const e = entries.get(str(key)), g = isObj(grid) && Number.isFinite(grid.cols) && Number.isFinite(grid.rows) && grid.cols > 0 && grid.rows > 0 ? { cols: grid.cols, rows: grid.rows } : null;
      if (!e || !g) return null;
      return apply(put(key, { ...e, computer: g, holder: '' }), g);
    },
    /** The computer was used: keys typed there (data, unless only its terminal's own answers) or its window focused. */
    used(key, data) {
      const e = entries.get(str(key));
      if (!e || (data !== undefined && (typeof data !== 'string' || isReport(data)))) return null;
      return toComputer(key, e);
    },
    /** A phone's Terminal tab is on screen: it takes the size at its grid. */
    phone(key, device, grid) {
      const e = entries.get(str(key)), g = gridOf(grid);
      if (!e) return refused('none');
      if (!g || !str(device)) return refused('grid');
      if (!running(e)) return refused('off');
      take(key, e, device, g);
      return { ok: true, ...g };
    },
    /** Keys from a phone, which takes the size as it types: at grid, or the grid it last asked for. */
    typed(key, device, data, grid) {
      const e = entries.get(str(key));
      if (!e) return refused('none');
      if (typeof data !== 'string' || !data || data.length > KEYS_MAX || !str(device)) return refused('keys');
      const g = grid === undefined || grid === null ? (e.phones.find(p => p.device === device) || {}).grid || null : gridOf(grid);
      if (grid !== undefined && grid !== null && !g) return refused('grid');
      if (!running(e)) return refused('off');
      if (g) take(key, e, device, g);
      let wrote = false;
      try { wrote = e.door.write(data) === true; } catch (err) { say(`Covort could not type a phone's keys into an orb's terminal (${why(err)}).`); }
      return wrote ? { ok: true } : refused('off');
    },
    /** A phone no longer shows the terminal: the next phone on screen has it, else the computer. */
    left: (key, device) => leaveOne(str(key), str(device)),
    /** Every phone that posted no size or keys for LEASE_MS lets go, as if it left. */
    expire() {
      const t = clock();
      const stale = [...entries].flatMap(([key, e]) => e.phones.filter(p => t - p.at > LEASE_MS).map(p => ({ key, device: p.device })));
      stale.forEach(x => leaveOne(x.key, x.device));
      return stale;
    },
    holder: key => (entries.get(str(key)) || { holder: '' }).holder,
    remembered: key => { const e = entries.get(str(key)); return e && e.computer ? { ...e.computer } : null; },
  };
}

/**
 * A grid a phone may ask for, or null.
 * @param {*} g
 * @returns {{cols: number, rows: number}|null}
 */
const phoneGrid = g => gridOf(g);

module.exports = { createTermSize, orbDoor, mainDoor, sizesIn, keyOf, isReport, phoneGrid, MAIN, KEYS_MAX, GRID, LEASE_MS };
