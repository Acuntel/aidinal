// The phone terminal's sizes (moved out of web/phone-term.js unchanged, TC contract C6): the font size that fits the
// computer's columns into the box, the rows drawn for a grid the computer holds, the grid a phone takes at 12 px, a
// character's width for each px of the terminal's font, the box's room inside its padding, one row's height as xterm
// draws it, the visual viewport's height and top for the page's layout, and the watch that fits again when the room may
// have changed. And, for a touch screen with Covort's own box under the terminal (TC decision 5): restingOf, the room the
// terminal's rows would have with that box at rest and no note, read from the view's height and the fixed parts' CSS
// numbers, so the box growing, a note or a menu never move it; and steadyRows, which keeps a row count until that room
// moved more than 2 px, so layout's fractions of a pixel never flip it. The grid a phone takes may carry hidden rows
// under the room (the reserve), where Claude Code's own box and footer go, and on a touch screen counts a part row (TD
// 11). keyboardOf says whether a keyboard is up, and heldClaim keeps the room and the columns from before it while it
// is (TD 9), so opening and closing it never makes Claude Code draw again. In a page this is window.AidinalPhoneTermSize.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermSize = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const FONT = 'Consolas, monospace';
  // px; min is the smallest that still reads on a phone; room keeps a little off the edge; phone is the size the
  // terminal is drawn at while this phone holds its size
  const SIZE = Object.freeze({ min: 9, max: 13, start: 9, step: 0.25, room: 0.98, phone: 12 });
  const GRID = Object.freeze({ cols: 80, rows: 24, most: 1000 });
  const HOLD = Object.freeze({ minCols: 20, maxCols: 400, minRows: 6, maxRows: 200 });   // lib/term-size.js GRID
  const ROW_GUESS = 1.35;                  // a row's height for each px of font size, until xterm's screen can be measured (a
                                           // little over, so a first guess never asks for a row the room cannot hold)
  const KEYBOARD = 0.8;                    // a visual viewport this much of the window or less: the keyboard is open
  const RATIO = Object.freeze({ low: 0.3, high: 1, guess: 0.6, sample: 'MMMMMMMMMM' });
  const STEADY_PX = 2;                     // a resting room that moved no more than this keeps its row count
  const KB_HOLD_PX = 40;                   // a visual viewport this much short of the window or more: a keyboard (a hardware
                                           // keyboard's bar is about 55 px); less, with no field focused, is the page at rest
  const ZOOMED = 1.01;                     // a visual viewport scaled more than this is pinch zoomed: no keyboard
  const PART_MIN = 0.02;                   // a part row under this share of a row does not count (fill)
  const EDIT = 'textarea, input, [contenteditable]:not([contenteditable="false"])';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const cell = v => (Number.isInteger(v) && v > 0 && v <= GRID.most ? v : 0);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /**
   * The font size that fits cols columns into width px, in quarter pixels between 9 and 13, and whether even 9 px is
   * too wide, so the terminal scrolls sideways.
   * @param {{width?: number, cols?: number, ratio?: number}} o ratio: a character's width for each px of font size
   * @returns {{size: number, scroll: boolean}}
   */
  function fontFor(o) {
    const x = isObj(o) ? o : {};
    const ok = isNum(x.width) && x.width > 0 && cell(x.cols) && isNum(x.ratio) && x.ratio > RATIO.low && x.ratio < RATIO.high;
    if (!ok) return { size: SIZE.start, scroll: false };
    const fits = Math.floor((x.width * SIZE.room) / x.cols / x.ratio / SIZE.step) * SIZE.step;
    const size = Math.min(SIZE.max, Math.max(SIZE.min, fits));
    return { size, scroll: x.cols * x.ratio * size > x.width };
  }

  /**
   * The rows drawn for a grid the computer holds: its own at least, so Claude Code's screen lands where it should, and
   * more when the room is taller, so the terminal fills it.
   * @param {{height?: number, rowPx?: number, rows?: number}} o height: the room in px; rowPx: one row's height
   * @returns {number}
   */
  function rowsFor(o) {
    const x = isObj(o) ? o : {};
    const rows = cell(x.rows) || GRID.rows;
    if (!(isNum(x.height) && x.height > 0 && isNum(x.rowPx) && x.rowPx > 0)) return rows;
    return Math.min(GRID.most, Math.max(rows, Math.floor(x.height / x.rowPx)));
  }

  /**
   * The grid a phone takes: the columns and rows its room holds at 12 px, plus the hidden rows under the room (reserve,
   * 0 by default), within what a terminal may be; null while the room is not known. With fill a part row counts from 2
   * percent of a row on, so the rows above the cut always fill the room (its top row may lie partly above it).
   * @param {{width?: number, height?: number, ratio?: number, rowPx?: number, reserve?: number, fill?: boolean}} o
   * @returns {{cols: number, rows: number}|null}
   */
  function gridFor(o) {
    const x = isObj(o) ? o : {};
    if (![x.width, x.height, x.ratio, x.rowPx].every(v => isNum(v) && v > 0) || x.ratio <= RATIO.low || x.ratio >= RATIO.high) return null;
    const reserve = Number.isInteger(x.reserve) && x.reserve > 0 ? x.reserve : 0, held = x.height / x.rowPx;
    const room = x.fill === true ? Math.max(Math.floor(held), Math.ceil(held - PART_MIN)) : Math.floor(held);
    const cols = Math.floor((x.width * SIZE.room) / (x.ratio * SIZE.phone)), rows = room + reserve;
    return { cols: clamp(cols, HOLD.minCols, HOLD.maxCols), rows: clamp(rows, HOLD.minRows, HOLD.maxRows) };
  }

  /**
   * The width of a character of the terminal's font, for each px of its size.
   * @param {Document} doc
   * @returns {number}
   */
  function ratioOf(doc) {
    const canvas = doc.createElement('canvas');
    const g = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!g) return RATIO.guess;
    g.font = `100px ${FONT}`;
    const r = g.measureText(RATIO.sample).width / (100 * RATIO.sample.length);
    return r > RATIO.low && r < RATIO.high ? r : RATIO.guess;
  }

  // An element's computed style as numbers, 0 for what cannot be read.
  function styleOf(win, el) {
    const cs = isObj(el) && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el) : null;
    return k => (cs ? parseFloat(cs[k]) || 0 : 0);
  }

  /**
   * The box's room inside its padding, in CSS px.
   * @param {Window} win
   * @param {HTMLElement} box
   * @returns {{width: number, height: number}}
   */
  function roomOf(win, box) {
    const px = styleOf(win, box);
    return { width: (Number(box.clientWidth) || 0) - px('paddingLeft') - px('paddingRight'), height: (Number(box.clientHeight) || 0) - px('paddingTop') - px('paddingBottom') };
  }

  /**
   * The room the terminal's rows have with Covort's own box at rest and no note under the terminal: the view's height
   * less the fixed parts, each its CSS number (the frame's borders and paddings, the box's paddings, Covort's box's top
   * margin and resting height, the status line's top margin and height). A box that grows, a note, a menu or a line
   * copied never change it. 0 while the view, the frame, the box or Covort's box is missing; the status line counts when
   * it is there.
   * @param {Window} win
   * @param {{view: HTMLElement, frame: HTMLElement, box: HTMLElement, compose: HTMLElement, status?: HTMLElement|null}} parts
   * @returns {number}
   */
  function restingOf(win, parts) {
    const p = isObj(parts) ? parts : {};
    if (![p.view, p.frame, p.box, p.compose].every(el => has(el, 'getBoundingClientRect'))) return 0;
    const height = Number(p.view.getBoundingClientRect().height) || 0;
    const frame = styleOf(win, p.frame), box = styleOf(win, p.box), compose = styleOf(win, p.compose), status = isObj(p.status) ? styleOf(win, p.status) : () => 0;
    const fixed = frame('borderTopWidth') + frame('paddingTop') + frame('paddingBottom') + frame('borderBottomWidth') + box('paddingTop') + box('paddingBottom')
      + compose('marginTop') + compose('minHeight') + status('marginTop') + status('height');
    return Math.max(0, height - fixed);
  }

  /**
   * The rows a resting room holds, kept from before while that room moved no more than 2 px from the height the kept
   * count came from.
   * @param {{height?: number, rowPx?: number, prev?: {rows: number, height: number}|null}} o
   * @returns {{rows: number, height: number}}
   */
  function steadyRows(o) {
    const x = isObj(o) ? o : {}, prev = isObj(x.prev) && isNum(x.prev.height) ? x.prev : null;
    const height = isNum(x.height) && x.height > 0 ? x.height : 0, rowPx = isNum(x.rowPx) && x.rowPx > 0 ? x.rowPx : 0;
    const kept = prev && Math.abs(height - prev.height) <= STEADY_PX ? prev.height : height;
    return { rows: rowPx ? Math.floor(kept / rowPx) : 0, height: kept };
  }

  // Whether a text field of the page has the focus (its keyboard may show any height, a hardware one's bar included).
  function editing(doc) {
    const el = isObj(doc) ? doc.activeElement : null;
    if (!isObj(el)) return false;
    if (has(el, 'matches')) { try { return el.matches(EDIT) === true; } catch { return false; } }
    return /^(TEXTAREA|INPUT)$/.test(String(el.tagName)) || el.isContentEditable === true;
  }

  /**
   * Whether a keyboard is up: the page's viewport says (web/phone-viewport.js keyboard(), placed ahead and held
   * included); without it the visual viewport: more than 40 px short of the window, or any px while a text field has
   * the focus; never while pinch zoomed.
   * @param {Window} win
   * @returns {{up: boolean, kb: number, landscape: boolean}} kb: the px the keyboard takes
   */
  function keyboardOf(win) {
    const w = isObj(win) ? win : {}, vp = w.AidinalPhoneViewport;
    let said = null;
    if (has(vp, 'keyboard')) { try { said = vp.keyboard(); } catch { said = null; } }
    if (isObj(said)) return { up: said.up === true, kb: isNum(said.kb) ? Math.max(0, said.kb) : 0, landscape: said.orientation === 'landscape' };
    const vv = isObj(w.visualViewport) ? w.visualViewport : null, landscape = isNum(w.innerWidth) && isNum(w.innerHeight) && w.innerWidth > w.innerHeight;
    if (!vv || !isNum(vv.height) || !isNum(w.innerHeight) || (isNum(vv.scale) && vv.scale > ZOOMED)) return { up: false, kb: 0, landscape };
    const kb = Math.max(0, Math.round(w.innerHeight - vv.height));
    return { up: kb > KB_HOLD_PX || (kb > 0 && editing(w.document)), kb, landscape };
  }

  /**
   * The room a touch screen claims its grid from (TD 9): with the keyboard up, the room and the columns kept from
   * before it (a turn meanwhile takes the new columns with the kept height; with none kept, the room as it is, marked
   * as taken while up); with it down, the resting room, kept while it moved no more than 2 px from a steady of this row
   * taken with the keyboard down in this orientation, else measured afresh. Never changes the steady passed in.
   * @param {{kb?: {up: boolean, landscape: boolean}, steady?: object|null, room?: {width: number, height: number}, rowPx?: number}} o
   *   steady: {height, rows, width, rowPx, up, landscape} as given back before
   * @returns {{width: number, height: number, steady: object}}
   */
  function heldClaim(o) {
    const x = isObj(o) ? o : {}, k = isObj(x.kb) ? x.kb : {}, room = isObj(x.room) ? x.room : {};
    const width = isNum(room.width) ? room.width : 0, height = isNum(room.height) ? room.height : 0, rowPx = isNum(x.rowPx) && x.rowPx > 0 ? x.rowPx : 0;
    const landscape = k.landscape === true, s = isObj(x.steady) && isNum(x.steady.height) && isNum(x.steady.width) ? x.steady : null;
    const mine = Boolean(s) && s.rowPx === rowPx;
    if (k.up === true && mine && s.landscape === landscape) return { width: s.width, height: s.height, steady: s };
    if (k.up === true && mine) return { width, height: s.height, steady: { ...s, width, landscape, up: true } };
    if (k.up === true) return { width, height, steady: { ...steadyRows({ height, rowPx }), width, rowPx, up: true, landscape } };
    const prev = mine && s.up !== true && s.landscape === landscape ? s : null, r = steadyRows({ height, rowPx, prev });
    return { width, height: r.height, steady: { ...r, width, rowPx, up: false, landscape } };
  }

  /**
   * One row's height as drawn: xterm's screen over its rows; 0 until it is drawn.
   * @param {HTMLElement} screenEl the element holding xterm
   * @param {{rows: number}} term
   * @returns {number}
   */
  function drawnRow(screenEl, term) {
    const shown = has(screenEl, 'querySelector') ? screenEl.querySelector('.xterm-screen') : null;
    const h = has(shown, 'getBoundingClientRect') ? shown.getBoundingClientRect().height : 0;
    return h > 0 && cell(term.rows) ? h / term.rows : 0;
  }

  /**
   * The visual viewport for the page's layout: its height and top as --vvh and --vvtop, and whether the keyboard is
   * open. web/phone-viewport.js is the page's one writer when it is there (PY decision 10); without it the view writes them.
   * @param {Window} win
   * @param {Document} doc
   */
  function viewportVars(win, doc) {
    const shared = isObj(win.AidinalPhoneViewport) && has(win.AidinalPhoneViewport, 'update') ? win.AidinalPhoneViewport : null;
    if (shared) { shared.update(); return; }
    const vv = isObj(win.visualViewport) ? win.visualViewport : null, root = isObj(doc.documentElement) ? doc.documentElement : null;
    if (!vv || !root || !has(root.style, 'setProperty') || !isNum(vv.height)) return;
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    root.style.setProperty('--vvtop', `${Math.round(Number(vv.offsetTop) || 0)}px`);
    if (isObj(root.dataset)) root.dataset.keyboard = isNum(win.innerHeight) && vv.height < win.innerHeight * KEYBOARD ? 'open' : '';
  }

  /**
   * Calls fit when the room may have changed: the phone turned, the keyboard opened (the visual viewport) or the box
   * changed size.
   * @param {Window} win
   * @param {Document} doc
   * @param {HTMLElement} box
   * @param {() => void} fit
   * @returns {() => void} stops listening
   */
  function watchRoom(win, doc, box, fit) {
    const vv = has(win.visualViewport, 'addEventListener') ? win.visualViewport : null;
    const seen = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => fit()) : null;
    const onViewport = () => { viewportVars(win, doc); fit(); };
    win.addEventListener('resize', fit);
    if (vv) { vv.addEventListener('resize', onViewport); vv.addEventListener('scroll', onViewport); }
    if (seen) seen.observe(box);
    viewportVars(win, doc);
    return () => {
      win.removeEventListener('resize', fit);
      if (vv) { vv.removeEventListener('resize', onViewport); vv.removeEventListener('scroll', onViewport); }
      if (seen) seen.disconnect();
    };
  }

  return Object.freeze({ fontFor, rowsFor, gridFor, ratioOf, roomOf, restingOf, steadyRows, keyboardOf, heldClaim, drawnRow, viewportVars, watchRoom,
    FONT, SIZE, GRID, HOLD, ROW_GUESS, RATIO, KEYBOARD, STEADY_PX, KB_HOLD_PX, PART_MIN });
}));
