// The phone terminal on a touch screen shows Claude Code's transcript down to its last line and hides Claude Code's own
// input box and everything under it (its rules, its prompt row, its status line, its mode line), where Covort's own box
// takes its place (TC decisions 4, 5 and 9). createCrop reads the screen once a frame at most (after the text layer
// places, on a resize, on a buffer change and whenever the view asks) with web/phone-term-box.js and gives the view
// what it read; while a box is read, its foot is Claude Code's footer and no key wait is up, the crop is on: the view
// carries is-cropped, a cover of terminal ground lies over the screen from the box's top edge down (no sliver of the
// rule shows and no tap reaches those rows), the text layer draws those lines empty (no selection reaches them and Copy
// all leaves them out), and target() is the box's scroll that puts that top edge exactly at the visible bottom. It goes
// off at once for a key wait, and 300 ms after the box was last read (a partial repaint, the ? panel); off, target()
// puts the last row with words at the visible bottom, so a dialog drawn at the foot shows whole and one drawn from the top
// shows from its first row. Cropped, when blank rows lie between the last row with words and the box's top edge (a short
// session: the header, then blank rows down to the box), target() rests that last row at the visible bottom instead, so
// with the keyboard up the last line stays right above Covort's box and the blank rows lie under it, above the cover.
// The 300 ms count from the first look that missed the box (TD 12), and while a crop is kept its row is read again from
// the screen (keptFrom), so a box redrawn in pieces, or moved by xterm's own reflow, never has words under its cover nor
// a cover past the screen; the cover follows the row xterm draws, and the rest takes xterm's drawn row height, never
// where a row is drawn (the text layer scrolled into the history moves those, and the box's rest must not move). A screen
// wait starts when for 150 ms no box is read and a picker is on the screen (the trust prompt, /model's picker: 2.1.358's
// pickers replace the box, so with a box read the rows above it are transcript, which outsiders shape, and never one),
// and ends 300 ms after none is; Sam's past messages (a mark at column 0) never count;
// the view treats it as a picker wait, and reads a tap's picker only from pickLines' rows. The
// hidden rows under the room (the reserve, claimed with the grid) follow the foot: it grows to the foot after the foot
// stood above it for 1500 ms, shrinks after 8000 ms below, changes at most once every 2000 ms and only while the crop is
// on, the phone holds the size, Covort's box is steady, nothing is selected or held and the mic is not recording; each
// orb keeps its last one for the page's life. While a selection is open or a touch is held the crop keeps its last
// state. In a page this is window.AidinalPhoneTermCrop.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const pick = root && root.AidinalPhoneTermPick && typeof root.AidinalPhoneTermPick === 'object' ? root.AidinalPhoneTermPick
    : hasModule && typeof require === 'function' ? require('./phone-term-pick.js') : null;
  const api = build(pick);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermCrop = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(pick) {
  'use strict';

  const KEEP_MS = 300;             // a crop whose box was not read this long goes
  const SCREEN_MS = 150;           // a picker on screen this long with no wait said is a screen wait
  const SCREEN_END_MS = 300;       // and it ends once no picker has been there this long
  // The hidden rows under the room: the foot Step 0 measured at 46 columns with --dangerously-skip-permissions (5),
  // the least and most, how long a foot must stand above (grow) or below (shrink), and the least time between changes.
  const RESERVE = Object.freeze({ start: 5, least: 3, most: 12, growMs: 1500, shrinkMs: 8000, gapMs: 2000 });
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);
  const PAST_PROMPT = /^[\u276f>]/; // a mark at column 0: Sam's past message in the transcript (2.1.358's pickers point from column 1 on)
  const RULE = /^\u2500{10,}$/;     // a full rule of Claude Code's box, after trimming
  const PROMPT = /^[\u276f>!](?: |\u00a0|$)/;   // its prompt row: the mark, then a space, a no-break space or the row's end
  const KEPT_LOOK = 12;            // a kept crop's top rule is looked for in the rows that end at the last one with words

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const round = v => Math.round(v * 1000) / 1000;
  const kept = new Map();          // orb -> the reserve it last settled on, for the page's life

  /**
   * A buffer line as the screen readers take it: its text (one character a column), its dim cells and its inverse ones.
   * @param {{length: number, getCell: (x: number) => object}} line an xterm buffer line
   * @returns {{text: string, dim: boolean[], inverse: boolean[]}}
   */
  function screenRow(line) {
    if (!isObj(line) || typeof line.getCell !== 'function') return { text: '', dim: [], inverse: [] };
    const cells = Array.from({ length: Number(line.length) || 0 }, (_, x) => line.getCell(x));
    const text = pick && has(pick, 'rowOf') ? pick.rowOf(line) : cells.map(c => (c && c.getWidth() !== 0 && str(c.getChars()).replace('\u00a0', ' ')) || ' ').join('');
    const is = k => cells.map(c => Boolean(c && typeof c[k] === 'function' && c[k]()));
    return { text, dim: is('isDim'), inverse: is('isInverse') };
  }

  /**
   * The last row holding a character that is not a space, -1 for none.
   * @param {({text: string}|string)[]} rows
   * @returns {number}
   */
  function lastRowOf(rows) {
    if (!Array.isArray(rows)) return -1;
    for (let r = rows.length - 1; r >= 0; r -= 1) if (/\S/.test(str(isObj(rows[r]) ? rows[r].text : rows[r]))) return r;
    return -1;
  }

  /**
   * A kept crop's top edge on the screen now (TD 12b): the lowest full rule (10 or more rule characters and nothing else)
   * whose next row is a prompt row, in the 12 rows that end at the last row with words (a box whose bottom edge is not
   * drawn yet or any more, or moved by xterm's own reflow); else the kept row while it still holds such a rule; else just
   * under the last row with words (a repaint in pieces: only blank rows lie under the cover).
   * @param {({text: string}|string)[]} rows the screen's rows, top down
   * @param {{from?: number}|null} crop the crop kept
   * @returns {number} a screen row
   */
  function keptFrom(rows, crop) {
    const list = Array.isArray(rows) ? rows : [], text = r => str(isObj(list[r]) ? list[r].text : list[r]);
    const last = lastRowOf(list), rule = r => r >= 0 && r < list.length && RULE.test(text(r).trim());
    for (let r = last - 1; r >= Math.max(0, last - KEPT_LOOK + 1); r -= 1) if (rule(r) && PROMPT.test(text(r + 1))) return r;
    const from = isObj(crop) && Number.isInteger(crop.from) ? crop.from : -1;
    return rule(from) ? from : last + 1;
  }

  /**
   * The crop now: none during a key wait or a screen wait (picker); the new one when one was read; the last one while its
   * box has not been read for less than 300 ms; else none.
   * @param {{next: object|null, prev: object|null, lostMs: number, wait?: string, picker?: boolean}} o
   * @returns {object|null}
   */
  function keepCrop(o) {
    const x = isObj(o) ? o : {};
    if (str(x.wait) || x.picker === true) return null;
    if (isObj(x.next)) return x.next;
    return isObj(x.prev) && isNum(x.lostMs) && x.lostMs < KEEP_MS ? x.prev : null;
  }

  /**
   * The hidden rows under the room, as the foot moves: it becomes the foot (within 3 and 12) once the foot has stood above
   * it for 1500 ms in a row, or below it for 8000 ms, at most once every 2000 ms; frozen, it holds and the watch starts
   * again. due: ms until a look is needed, 0 for none.
   * @param {{reserve?: number, foot?: number, since?: {at: number, up: boolean}|null, changedAt?: number|null, now: number, frozen?: boolean}} o
   * @returns {{reserve: number, since: {at: number, up: boolean}|null, changedAt: number|null, due: number}}
   */
  function reserveOf(o) {
    const x = isObj(o) ? o : {}, now = isNum(x.now) ? x.now : 0, changedAt = isNum(x.changedAt) ? x.changedAt : null;
    const reserve = clamp(Number.isInteger(x.reserve) ? x.reserve : RESERVE.start, RESERVE.least, RESERVE.most);
    const goal = isNum(x.foot) ? clamp(Math.round(x.foot), RESERVE.least, RESERVE.most) : reserve;
    if (x.frozen === true || goal === reserve) return { reserve, since: null, changedAt, due: 0 };
    const up = goal > reserve, since = isObj(x.since) && x.since.up === up && isNum(x.since.at) ? x.since : { at: now, up };
    const need = up ? RESERVE.growMs : RESERVE.shrinkMs, held = now - since.at, gap = changedAt === null ? 0 : changedAt + RESERVE.gapMs - now;
    if (held >= need && gap <= 0) return { reserve: goal, since: null, changedAt: now, due: 0 };
    return { reserve, since, changedAt, due: Math.max(need - held, gap, 1) };
  }

  /**
   * The rows a picker may be read from: a row whose mark sits at column 0 blank (2.1.358 draws Sam's past messages so,
   * "❯ 1. fix the tax table" with its further lines two spaces in, which would read as a list, and its own prompt row; its
   * pickers put their pointer at column 1 or more), and with Claude Code's box read every row above its top edge blank
   * too (2.1.358's pickers replace the box, so those rows are transcript, shaped by whatever the model read).
   * @param {string[]} lines the screen's rows, top down (web/phone-term-pick.js rowOf)
   * @param {{top: number}|null} box Claude Code's box as web/phone-term-box.js reads it, or null
   * @returns {string[]}
   */
  function pickLines(lines, box) {
    const top = isObj(box) && Number.isInteger(box.top) ? box.top : 0;
    return Array.isArray(lines) ? lines.map((l, r) => (r < top || PAST_PROMPT.test(str(l)) ? '' : str(l))) : [];
  }

  /**
   * The crop for one terminal view on a touch screen.
   * @param {{win: Window, doc: Document, term: object, text: object, boxEl: HTMLElement, screen: HTMLElement, view: HTMLElement,
   *   orb: string, reader: object, picker?: object, wait?: () => string, steady?: () => boolean, holds?: () => boolean,
   *   recording?: () => boolean, onRead?: (read: object) => void, onScreenWait?: (wait: string) => void,
   *   onReserve?: (rows: number) => void, onTarget?: () => void}} o boxEl: the scrolling .term-box; reader:
   *   web/phone-term-box.js; picker: web/phone-term-pick.js; wait: the stream's wait; steady: Covort's box is steady;
   *   holds: the phone holds the size; recording: the mic records; onTarget: target() changed with the read the same (a
   *   dialog drawn from the top after one at the foot, a new line over the blank rows above the box), so a following
   *   view rests the box again
   * @returns {{refresh: () => void, read: () => object|null, on: () => boolean, target: () => number, edge: () => number,
   *   align: () => void, reserve: () => number, stop: () => void}} edge: the screen row target() rests at the visible bottom
   */
  function createCrop(o) {
    const x = isObj(o) ? o : {};
    if (!isObj(x.term) || !isObj(x.text) || !isObj(x.boxEl) || !has(x.screen, 'append') || !isObj(x.view) || !isObj(x.reader) || !has(x.doc, 'createElement')) {
      throw new Error('The terminal\'s crop needs the terminal, its text layer, its box and the screen reader.');
    }
    const { term, text, boxEl, reader } = x, win = isObj(x.win) ? x.win : {}, orb = str(x.orb);
    const fn = (f, d) => (typeof f === 'function' ? f : () => d);
    const wait = fn(x.wait, ''), steady = fn(x.steady, true), holds = fn(x.holds, false), recording = fn(x.recording, false);
    const onRead = fn(x.onRead), onScreenWait = fn(x.onScreenWait), onReserve = fn(x.onReserve), onTarget = fn(x.onTarget);
    const cover = x.doc.createElement('div');
    cover.className = 'term-crop';
    cover.setAttribute('aria-hidden', 'true');
    cover.hidden = true;
    x.screen.append(cover);
    const s = { crop: null, missedAt: null, kept: false, last: -1, above: -1, read: null, key: '', rest: '', screen: '', candSince: null, goneSince: null, timer: 0, stopped: false,
      reserve: kept.has(orb) ? kept.get(orb) : RESERVE.start, since: null, changedAt: null, due: 0 };
    const now = () => (isObj(win.performance) && has(win.performance, 'now') ? win.performance.now() : Date.now());
    const buf = () => term.buffer.active;
    const frozen = () => has(text, 'holds') && text.holds();
    const pickerOf = isObj(x.picker) && has(x.picker, 'pickerOf') ? x.picker.pickerOf : null;
    const keyWait = () => (KEY_WAITS.includes(wait()) ? wait() : s.screen);

    // xterm's drawn rows, one child of .xterm-rows a viewport row (the viewport follows the text layer's scroll).
    function drawnRows() {
      const holder = has(x.screen, 'querySelector') ? x.screen.querySelector('.xterm-rows') : null;
      return holder && holder.children ? holder.children : [];
    }
    // The top of a screen row as xterm draws it now, from the screen's top (its row height changes with the row count
    // before the text layer places again, and the layer's scroll into the history moves it down); null when not drawn.
    function drawnTop(row) {
      const b = buf(), i = b.baseY + row - b.viewportY, kids = drawnRows(), el = Number.isInteger(i) && i >= 0 && i < kids.length ? kids[i] : null;
      if (!has(el, 'getBoundingClientRect') || !has(x.screen, 'getBoundingClientRect')) return null;
      const top = Number(el.getBoundingClientRect().top) - Number(x.screen.getBoundingClientRect().top);
      return isNum(top) ? top : null;
    }
    // xterm's row height as drawn now, while it draws that screen row at all (whatever the layer's scroll); null else.
    function drawnPitch(row) {
      const kids = drawnRows(), el = Number.isInteger(row) && row >= 0 && row < kids.length ? kids[0] : null;
      const h = has(el, 'getBoundingClientRect') ? Number(el.getBoundingClientRect().height) : NaN;
      return isNum(h) && h > 0 ? h : null;
    }
    // The cover over the rows from the box's top edge down, where xterm draws them now (the text layer's rows when not drawn).
    function placeCover() {
      if (!s.crop) { cover.hidden = true; return; }
      const pitch = Number(text.pitch()) || 0, drawn = drawnTop(s.crop.from);
      const top = drawn !== null ? drawn : (buf().baseY + s.crop.from) * pitch - (Number(text.scrollTop()) || 0);
      cover.hidden = !(pitch > 0) || top >= term.rows * pitch;
      if (isObj(cover.style)) cover.style.top = `${round(Math.max(0, top))}px`;
    }
    function apply() {
      if (has(x.view.classList, 'toggle')) x.view.classList.toggle('is-cropped', Boolean(s.crop));
      if (has(text, 'cut')) text.cut(s.crop ? buf().baseY + s.crop.from : -1);
      placeCover();
    }
    function setScreen(w) { if (w !== s.screen) { s.screen = w; onScreenWait(w); } }

    // A picker on screen with no box read for 150 ms starts a screen wait; none for 300 ms ends it. Sam's past messages (a
    // mark at column 0) are never one.
    function judgeScreen(texts, box, t) {
      const cand = Boolean(pickerOf) && !box && Boolean(pickerOf(pickLines(texts, null)));
      if (cand) {
        s.goneSince = null;
        if (s.candSince === null) s.candSince = t;
        if (t - s.candSince >= SCREEN_MS) setScreen('picker');
        return;
      }
      s.candSince = null;
      if (!s.screen) return;
      if (s.goneSince === null) s.goneSince = t;
      if (t - s.goneSince >= SCREEN_END_MS) { s.goneSince = null; setScreen(''); }
    }

    // The reserve, looked at on each read; a change is told so the view claims the grid once.
    function settle(t) {
      const still = s.crop && holds() && steady() && !frozen() && !recording();
      const r = reserveOf({ reserve: s.reserve, foot: s.crop ? s.crop.foot : NaN, since: s.since, changedAt: s.changedAt, now: t, frozen: !still });
      Object.assign(s, { since: r.since, changedAt: r.changedAt, due: r.due });
      if (r.reserve === s.reserve) return;
      s.reserve = r.reserve;
      kept.set(orb, r.reserve);
      onReserve(r.reserve);
    }

    // One timer for whatever needs a look next: a kept crop running out, a screen wait starting or ending, the reserve.
    function arm(t) {
      const due = [s.crop && s.kept && s.missedAt !== null ? s.missedAt + KEEP_MS - t : -1, s.candSince !== null && !s.screen ? s.candSince + SCREEN_MS - t : -1,
        s.goneSince !== null ? s.goneSince + SCREEN_END_MS - t : -1, s.due > 0 ? s.due : -1].filter(d => d >= 0);
      if (s.timer && has(win, 'clearTimeout')) { win.clearTimeout(s.timer); s.timer = 0; }
      if (!due.length || !has(win, 'setTimeout')) return;
      s.timer = win.setTimeout(() => { s.timer = 0; look(); }, Math.max(1, Math.ceil(Math.min(...due))));
    }

    function look() {
      if (s.stopped) return;
      if (s.timer && has(win, 'clearTimeout')) { win.clearTimeout(s.timer); s.timer = 0; }
      const b = buf(), t = now(), rows = Array.from({ length: term.rows }, (_, r) => screenRow(b.getLine(b.baseY + r)));
      const box = reader.inputBoxOf(rows);
      s.last = lastRowOf(rows);
      judgeScreen(rows.map(r => r.text), box, t);
      if (!frozen()) {
        const w = keyWait(), next = box && !w ? reader.cropOf(rows, { box, wait: w, pickerOf }) : null;
        // the 300 ms count from the first look that missed the box, so a short repaint after a quiet spell keeps it
        if (next) s.missedAt = null; else if (s.missedAt === null) s.missedAt = t;
        s.kept = !next;
        const held = keepCrop({ next, prev: s.crop, lostMs: next ? 0 : t - s.missedAt, wait: w, picker: s.screen === 'picker' });
        s.crop = held && !next ? keep(rows, held) : held;
        s.above = s.crop ? lastRowOf(rows.slice(0, s.crop.from)) : -1;
        apply();
      }
      settle(t);
      const read = { box, menu: box ? reader.slashMenuOf(rows, box) : null, gap: box ? reader.gapOf({ rows, box, cursor: { x: b.cursorX, y: b.cursorY } }) : '', cropped: Boolean(s.crop) };
      s.read = read;
      const key = JSON.stringify(read), rest = `${s.crop ? s.crop.from : -1} ${s.last} ${edge()}`;
      if (key !== s.key) { s.key = key; s.rest = rest; onRead(read); } else if (rest !== s.rest) { s.rest = rest; onTarget(); }
      arm(t);
    }

    // A kept crop at the row the screen shows its box's top edge on now (keptFrom).
    function keep(rows, held) {
      const from = keptFrom(rows, held);
      return from === held.from ? held : { ...held, from, count: rows.length - from };
    }
    // The screen row whose top edge the box rests at the visible bottom: cropped, the crop's top edge, or the row under
    // the last one with words above it when blank rows lie between (a short session, so with the keyboard up its last
    // line stays right above Covort's box and the blank rows lie under the visible bottom, above the cover; a finger
    // never scrolls past it, as the view puts back any scroll past target()); off, the row under the last one with words.
    // target() is the box's scroll for it (rounded up, so the row above it is always whole in view); while cropped, by
    // xterm's drawn row height, which follows the row count at once, never by where the rows are drawn, which the text
    // layer's scroll into the history moves: the rest is the same at any layer scroll.
    const edge = () => (s.crop ? Math.min(s.crop.from, s.above + 1) : s.last + 1);
    function rowIn(row, px) {
      const d = s.crop ? drawnPitch(row) : null;
      return px('paddingTop') + row * (d !== null ? d : (Number(text.pitch()) || 0));
    }
    function target() {
      const cs = typeof win.getComputedStyle === 'function' ? win.getComputedStyle(boxEl) : null, px = k => (cs ? parseFloat(cs[k]) || 0 : 0);
      const v = Math.ceil(rowIn(edge(), px) - ((Number(boxEl.clientHeight) || 0) - px('paddingBottom')));
      return clamp(v, 0, Math.max(0, (Number(boxEl.scrollHeight) || 0) - (Number(boxEl.clientHeight) || 0)));
    }

    const unplace = has(text, 'onPlace') ? text.onPlace(look) : () => {};
    const layer = isObj(text.el) && has(text.el, 'addEventListener') ? text.el : null;
    if (layer) layer.addEventListener('scroll', placeCover, { passive: true });
    const heard = [has(term, 'onResize') ? term.onResize(() => look()) : null,
      isObj(term.buffer) && has(term.buffer, 'onBufferChange') ? term.buffer.onBufferChange(() => look()) : null];
    return {
      refresh: look,
      read: () => s.read,
      on: () => Boolean(s.crop),
      target,
      edge,
      align() { boxEl.scrollTop = target(); },
      reserve: () => s.reserve,
      stop() {
        if (s.stopped) return;
        s.stopped = true;
        if (s.timer && has(win, 'clearTimeout')) win.clearTimeout(s.timer);
        unplace();
        if (layer && has(layer, 'removeEventListener')) layer.removeEventListener('scroll', placeCover);
        heard.forEach(d => { if (has(d, 'dispose')) d.dispose(); });
        s.crop = null;
        apply();
        cover.remove();
      },
    };
  }

  return Object.freeze({ createCrop, screenRow, lastRowOf, keepCrop, keptFrom, reserveOf, pickLines, KEEP_MS, SCREEN_MS, SCREEN_END_MS, RESERVE });
}));
