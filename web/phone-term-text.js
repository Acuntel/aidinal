// The phone terminal's words as text you can highlight and copy like normal (PY decisions 4 and 5). xterm draws its rows
// again and again (each redraw replaces them, and its rows take no selection), so createTermText lays a layer of the
// terminal's own words over them: one div per buffer line, history and screen, in xterm's font and size, each the row
// height xterm draws, built cell by cell so each character sits on its cell (a wide character takes two, and each run of
// characters with the same advance gets the letter spacing that makes it a cell wide), its words transparent over
// xterm's own until a selection opens. The layer is the terminal's vertical scroller: it rests on whole rows (scroll
// snap), xterm follows it a row at a time, and between rows xterm's screen is shifted by the leftover fraction, so the
// glyphs stay under the words. Only lines that changed are drawn again, at most once a frame; at the scrollback's cap a
// line off the top goes for each one xterm scrolls; anything that drifts is rebuilt, at most once a second.
// A long-press gives iOS's own selection; while one is open the layer freezes as an opaque snapshot, so what is
// highlighted never moves, and grid claims wait (as they do for a touch held still), so the keyboard closing does not
// make Claude Code draw again. copyAll copies every line of the terminal. Web addresses are links, opened through the
// page's openLink; everything is made with createElement and textContent, never markup, as terminal output is shaped by
// outsiders. The caret: Claude Code hides the terminal's cursor (DECTCEM), so while it is hidden and the person types in
// the terminal the layer draws a blinking 2 px mint bar at the caret, the parked cursor when it is trusted or else
// Claude Code's own one-cell inverse caret, and covers that inverse cell with a patch of the box's ground, so one caret
// shows. cellsOf, caretCell, allText and linksOf are pure, so tests run them under Node. In a page this is
// window.AidinalPhoneTermText.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermText = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const REBUILD_MS = 1000;        // a layer that drifted from the buffer is rebuilt at most this often
  const HOLD_MS = 800;            // a touch held still holds grid claims this long
  const STILL_PX = 10;            // a touch that moves more than this is a scroll, not a press
  const SOLID_MS = 500;           // the caret stays solid this long after a key
  const CARET_ROWS = 12;          // Claude Code's own caret is looked for in the screen's last rows
  const TRUST_COLS = 2;           // a parked cursor is trusted with text this close to its left
  const SPACING_EPS = 0.01;       // px of letter spacing too small to set
  const ROW_SLACK_PX = 0.5;       // a scroll position this close above a row's start is on that row (scrollTop is device pixels)
  const WEB = /^https?:\/\/[^\s<>"']+$/i;
  const FIND_WEB = /https?:\/\/[^\s<>"']+/gi;
  const TRAIL = /[.,;:!?)\]}'"]+$/;   // punctuation that ends a sentence, not an address
  const CLASS = Object.freeze({ layer: 'term-text', lines: 'tt-lines', row: 'tt-row', link: 'tt-link', caret: 'term-caret', patch: 'term-patch',
    frozen: 'is-frozen', solid: 'is-solid', on: 'is-on' });

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const round = v => Math.round(v * 1000) / 1000;

  /**
   * A buffer line as runs of characters: consecutive cells with the same advance and width are one run, whose letter
   * spacing makes each character exactly its cells wide. The empty half of a wide character is skipped; empty cells at
   * the end are left out.
   * @param {{length: number, getCell: (x: number) => object}} line an xterm buffer line
   * @param {{cell: number, advance: (ch: string) => number}} measure cell: one cell's width in px; advance: a character's
   * @returns {{text: string, width: number, spacing: number}[]}
   */
  function cellsOf(line, measure) {
    if (!isObj(line) || !has(line, 'getCell') || !isObj(measure) || !has(measure, 'advance') || !isNum(measure.cell)) return [];
    let end = 0;
    for (let x = 0; x < line.length; x += 1) { const c = line.getCell(x); if (c && str(c.getChars()) && c.getWidth() > 0) end = x + 1; }
    const runs = [];
    for (let x = 0; x < end; x += 1) {
      const c = line.getCell(x), width = c ? c.getWidth() : 1;
      if (width === 0) continue;
      const ch = (c && str(c.getChars())) || ' ', advance = measure.advance(ch), last = runs[runs.length - 1];
      if (last && last.width === width && last.advance === advance) last.text += ch;
      else runs.push({ text: ch, width, advance, spacing: round(width * measure.cell - advance) });
    }
    return runs.map(r => ({ text: r.text, width: r.width, spacing: r.spacing }));
  }

  const charsAt = (line, x) => { const c = line && x >= 0 && x < line.length ? line.getCell(x) : null; return c ? str(c.getChars()) : ''; };
  const inverseAt = (line, x) => { const c = line && x >= 0 && x < line.length ? line.getCell(x) : null; return Boolean(c && c.isInverse()); };

  // The rightmost one-cell run of inverse video on a line (the empty half of a wide character belongs to its cell), -1.
  function singleInverse(line) {
    let found = -1, start = -1, cells = 0;
    for (let x = 0; x <= line.length; x += 1) {
      const c = x < line.length ? line.getCell(x) : null, half = Boolean(c && c.getWidth() === 0);
      if (half) continue;
      if (c && c.isInverse()) { if (start < 0) { start = x; cells = 0; } cells += 1; continue; }
      if (start >= 0 && cells === 1) found = start;
      start = -1;
    }
    return found;
  }

  /**
   * Where the phone draws its caret while the terminal's own cursor is hidden: (a) the parked cursor when it is on screen
   * and trusted (its cell is inverse, or text stands within two columns to its left); (b) else the lowest one-cell
   * inverse run in the screen's last 12 rows, Claude Code's own caret; null when the cursor shows (xterm draws it), for
   * neither, or for a cell out of view.
   * @param {{cursorX: number, cursorY: number, baseY: number, viewportY: number, length: number, getLine: Function}} buffer
   * @param {boolean} shown whether the terminal shows its own cursor
   * @returns {{x: number, y: number, line: number, inverse: boolean}|null} y: the row in view; line: the buffer line
   */
  function caretCell(buffer, shown) {
    if (shown === true || !isObj(buffer) || !has(buffer, 'getLine')) return null;
    const rows = buffer.length - buffer.baseY;
    const at = (line, x) => { const y = line - buffer.viewportY; return y >= 0 && y < rows ? { x, y, line, inverse: inverseAt(buffer.getLine(line), x) } : null; };
    const cursorLine = buffer.baseY + buffer.cursorY, row = buffer.getLine(cursorLine), x = buffer.cursorX;
    const trusted = row && (inverseAt(row, x) || [1, 2].slice(0, TRUST_COLS).some(d => /\S/.test(charsAt(row, x - d))));
    if (trusted && at(cursorLine, x)) return at(cursorLine, x);
    for (let r = rows - 1; r >= Math.max(0, rows - CARET_ROWS); r -= 1) {
      const line = buffer.baseY + r, cell = singleInverse(buffer.getLine(line) || { length: 0 });
      if (cell >= 0) return at(line, cell);
    }
    return null;
  }

  /**
   * Every line of a buffer as text to copy: a wrapped line joins the one before it with no break, and blank lines at
   * the end are left out.
   * @param {{length: number, getLine: (i: number) => object}} buffer
   * @returns {string}
   */
  function allText(buffer) {
    if (!isObj(buffer) || !has(buffer, 'getLine')) return '';
    const out = [];
    for (let i = 0; i < buffer.length; i += 1) {
      const line = buffer.getLine(i), next = buffer.getLine(i + 1);
      if (!line) continue;
      const text = line.translateToString(!(next && next.isWrapped));
      if (line.isWrapped && out.length) out[out.length - 1] += text; else out.push(text);
    }
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out.join('\n');
  }

  /**
   * The web addresses in a line of text that may become links: http or https only, as the URL parser reads them, with
   * the punctuation that ends a sentence left out.
   * @param {string} text
   * @returns {{start: number, end: number, url: string}[]}
   */
  function linksOf(text) {
    return [...str(text).matchAll(FIND_WEB)].map(m => ({ start: m.index, url: m[0].replace(TRAIL, '') })).filter(l => {
      if (!WEB.test(l.url)) return false;
      try { return /^https?:$/.test(new URL(l.url).protocol); } catch { return false; }
    }).map(l => ({ ...l, end: l.start + l.url.length }));
  }

  // One line's element: text nodes, spans for runs that need letter spacing, links around web addresses.
  function lineEl(doc, runs) {
    const div = doc.createElement('div');
    div.className = CLASS.row;
    const links = linksOf(runs.map(r => r.text).join(''));
    let pos = 0, anchor = null, anchorOf = -1;
    runs.forEach(r => {
      for (let i = 0; i < r.text.length;) {
        const at = pos + i, L = links.findIndex(l => at >= l.start && at < l.end);
        const next = links.find(l => l.start > at);
        const stop = Math.min(r.text.length, (L >= 0 ? links[L].end : next ? next.start : Infinity) - pos);
        const piece = pieceEl(doc, r.text.slice(i, stop), r.spacing);
        if (L < 0) { anchorOf = -1; div.append(piece); } else {
          if (anchorOf !== L) { anchor = linkEl(doc, links[L].url); div.append(anchor); anchorOf = L; }
          anchor.append(piece);
        }
        i = stop;
      }
      pos += r.text.length;
    });
    return div;
  }

  function pieceEl(doc, text, spacing) {
    if (Math.abs(spacing) < SPACING_EPS) return doc.createTextNode(text);
    const span = doc.createElement('span');
    span.textContent = text;
    span.style.letterSpacing = `${spacing}px`;
    return span;
  }

  function linkEl(doc, url) {
    const a = doc.createElement('a');
    a.className = CLASS.link;
    a.href = url;
    a.rel = 'noopener noreferrer';
    return a;
  }

  // A line's fingerprint, to tell a line that changed from one drawn again the same.
  const keyOf = runs => runs.map(r => `${r.spacing}\u0002${r.text}`).join('\u0001');

  // Each character's advance in the layer's font, measured once with a canvas, until the font changes.
  function measurer(doc) {
    const canvas = has(doc, 'createElement') ? doc.createElement('canvas') : null;
    const g = canvas && has(canvas, 'getContext') ? canvas.getContext('2d') : null;
    let font = '', seen = new Map();
    return {
      set(next) { if (next !== font) { font = next; seen = new Map(); if (g) g.font = next; } },
      advance(ch) {
        if (seen.has(ch)) return seen.get(ch);
        const w = g ? g.measureText(ch).width : 0;
        seen.set(ch, w);
        return w;
      },
    };
  }

  const has25 = params => Array.isArray(params) && params.some(p => p === 25 || (Array.isArray(p) && p[0] === 25));

  /**
   * The selectable text layer over a phone terminal's rows, its scroller and its caret.
   * @param {{term: object, screen: HTMLElement, box?: HTMLElement, doc: Document, win: Window, font?: string,
   *   openLink?: (url: string) => void, onSelecting?: (open: boolean) => void}} o term: the xterm; screen: the element
   *   holding it (the layer goes in it, beside xterm); box: the box that scrolls it sideways; font: the font family
   *   when xterm's own is not set; onSelecting: a selection opened or closed, or a touch held still let go
   * @returns {{el: HTMLElement, update: () => void, selecting: () => boolean, holds: () => boolean,
   *   copyAll: () => Promise<'copied'|'select'>, caret: {show: (on: boolean) => void, key: () => void},
   *   lineAt: (clientY: number) => number, caretLine: () => number, scrollToLine: (n: number) => void,
   *   scrollToBottom: () => void, reset: () => void, stop: () => void}} holds: grid claims wait (a selection open or a
   *   touch held still); lineAt: the buffer line under a point, -1; caretLine: the caret's buffer line, -1; reset: the
   *   terminal was emptied, so the layer is built again
   */
  function createTermText(o) {
    if (!isObj(o) || !isObj(o.term) || !isObj(o.doc) || !has(o.doc, 'createElement') || !has(o.screen, 'append')) throw new Error('The terminal\'s text needs the terminal and the page it is drawn in.');
    const { term, doc, screen } = o;
    const win = isObj(o.win) ? o.win : {};
    const openLink = typeof o.openLink === 'function' ? o.openLink : () => {};
    const onSelecting = typeof o.onSelecting === 'function' ? o.onSelecting : () => {};
    const view = parts(doc);
    screen.append(view.el);
    const s = { rows: [], keys: [], length: term.buffer.active.length, pitch: 1, dirty: new Set(), frame: 0, rebuild: true, trims: 0, own: false, follow: true, geo: null, rebuiltAt: -Infinity, later: 0,
      frozen: false, open: false, shown: true, caretOn: false, solid: 0, hold: 0, touch: null, caretLine: -1, stopped: false };
    const measure = measurer(doc);
    const now = () => (isObj(win.performance) && has(win.performance, 'now') ? win.performance.now() : Date.now());
    const buf = () => term.buffer.active;
    const cap = () => term.rows + (Number(term.options && term.options.scrollback) || 0);

    function schedule() {
      if (s.frame || s.stopped) return;
      s.frame = has(win, 'requestAnimationFrame') ? win.requestAnimationFrame(flush) : (flush(), 0);
    }

    // xterm's drawn grid: one row's height and one cell's width, and the font; null until it is drawn.
    function geometry() {
      const shown = has(screen, 'querySelector') ? screen.querySelector('.xterm-screen') : null;
      const r = has(shown, 'getBoundingClientRect') ? shown.getBoundingClientRect() : null;
      if (!r || !(r.width > 0) || !(r.height > 0) || !(term.cols > 0) || !(term.rows > 0)) return null;
      const size = Number(term.options && term.options.fontSize) || 0, family = str(term.options && term.options.fontFamily) || str(o.font) || 'monospace';
      return { row: r.height / term.rows, cell: r.width / term.cols, cols: term.cols, rows: term.rows, font: `${size}px ${family}`, size, family, shown };
    }
    const sameGeo = (a, b) => Boolean(a && b && ['row', 'cell', 'cols', 'rows', 'font'].every(k => a[k] === b[k]));

    function runsOf(i) { return cellsOf(buf().getLine(i), { cell: s.geo.cell, advance: ch => measure.advance(ch) }); }

    function rebuild() {
      const b = buf(), rows = [], keys = [];
      for (let i = 0; i < b.length; i += 1) { const runs = runsOf(i); rows.push(lineEl(doc, runs)); keys.push(keyOf(runs)); }
      view.lines.replaceChildren(...rows);
      Object.assign(s, { rows, keys, rebuild: false, trims: 0, rebuiltAt: now(), length: b.length });
      s.dirty.clear();
    }

    // Lines xterm scrolled off the top at the cap go from the layer's top too, and it stays on the same words.
    function trim() {
      const n = Math.min(s.trims, s.rows.length);
      s.trims = 0;
      if (!n) return;
      s.rows.slice(0, n).forEach(d => d.remove());
      s.rows = s.rows.slice(n);
      s.keys = s.keys.slice(n);
      s.dirty = new Set([...s.dirty].map(i => i - n).filter(i => i >= 0));
      if (!s.follow) view.el.scrollTop = Math.max(0, view.el.scrollTop - n * s.pitch);
    }

    function catchUp() {
      trim();
      const b = buf();
      if (b.length < s.rows.length) { rebuild(); return; }
      const added = [], addedKeys = [];
      for (let i = s.rows.length; i < b.length; i += 1) {
        const runs = runsOf(i);
        added.push(lineEl(doc, runs));
        addedKeys.push(keyOf(runs));
        s.dirty.delete(i);
      }
      if (added.length) view.lines.append(...added);
      const rows = [...s.rows, ...added], keys = [...s.keys, ...addedKeys];
      [...s.dirty].filter(i => i < rows.length).forEach(i => {
        const runs = runsOf(i), key = keyOf(runs);
        if (key === keys[i]) return;
        const div = lineEl(doc, runs);
        rows[i].replaceWith(div);
        rows[i] = div;
        keys[i] = key;
      });
      Object.assign(s, { rows, keys });
      s.dirty.clear();
      safety();
    }

    // The safety net: a layer whose length, first or last line differs from the buffer's is rebuilt, at most once a
    // second (a later look is kept for when it may).
    function safety() {
      const b = buf(), last = b.length - 1;
      const drift = s.rows.length !== b.length || (last >= 0 && (keyOf(runsOf(0)) !== s.keys[0] || keyOf(runsOf(last)) !== s.keys[last]));
      if (!drift) return;
      const wait = REBUILD_MS - (now() - s.rebuiltAt);
      if (wait <= 0) { rebuild(); return; }
      if (!s.later && has(win, 'setTimeout')) s.later = win.setTimeout(() => { s.later = 0; schedule(); }, wait);
    }

    function flush() {
      s.frame = 0;
      if (s.stopped || s.frozen) return;
      const geo = geometry();
      if (!geo) return;
      if (!sameGeo(geo, s.geo)) { s.geo = geo; s.rebuild = true; }
      measure.set(geo.font);
      if (s.rebuild) rebuild(); else catchUp();
      place();
    }

    // The distance from one line to the next as laid out (each line takes xterm's row height, which layout keeps to its
    // own fractions of a pixel, as it does xterm's rows); xterm's row height until the lines are laid out.
    function pitchOf() {
      const r = s.rows.length && has(view.lines, 'getBoundingClientRect') ? view.lines.getBoundingClientRect() : null;
      return r && r.height > 0 ? r.height / s.rows.length : s.geo.row;
    }
    // The line a scroll position rests on, and what is left over past it.
    function lineOf(top) {
      const line = Math.min(buf().baseY, Math.max(0, Math.floor((top + ROW_SLACK_PX) / s.pitch)));
      return { line, rest: top - line * s.pitch };
    }

    // The layer's size and scroll, xterm on the same line, the leftover fraction as a shift of xterm's screen, the caret.
    function place() {
      const g = s.geo, b = buf(), el = view.el;
      Object.assign(el.style, { height: `${g.rows * g.row}px`, width: `${g.cols * g.cell}px`, fontSize: `${g.size}px`, fontFamily: g.family });
      if (has(el.style, 'setProperty')) el.style.setProperty('--term-row', `${g.row}px`);
      s.pitch = pitchOf();
      if (s.follow) el.scrollTop = Math.max(0, (s.rows.length - g.rows) * s.pitch);
      const at = lineOf(el.scrollTop);
      if (at.line !== b.viewportY) to(at.line);
      shift(at.rest);
      drawCaret();
    }

    // xterm to a line, flagged as the layer's own, so its scroll is not taken for a line off the top.
    function to(line) {
      if (!has(term, 'scrollToLine')) return;
      s.own = true;
      try { term.scrollToLine(line); } finally { s.own = false; }
    }

    function shift(px) {
      const shown = s.geo && s.geo.shown;
      if (shown && isObj(shown.style)) shown.style.transform = px > SPACING_EPS ? `translateY(${-round(px)}px)` : '';
    }

    function onLayerScroll() {
      const g = s.geo;
      if (s.frozen || !g) return;
      const el = view.el, max = Math.max(0, (s.rows.length - g.rows) * s.pitch);
      s.follow = el.scrollTop >= max - s.pitch / 2;
      const at = lineOf(el.scrollTop);
      if (at.line !== buf().viewportY) to(at.line);
      shift(at.rest);
      drawCaret();
    }

    function drawCaret() {
      const g = s.geo;
      const cell = g ? caretCell(buf(), s.shown) : null;
      const b = buf();
      s.caretLine = s.shown ? b.baseY + b.cursorY : cell ? cell.line : -1;
      const on = Boolean(cell && s.caretOn && !s.frozen);
      view.caret.classList.toggle(CLASS.on, on);
      view.patch.classList.toggle(CLASS.on, on && cell.inverse);
      if (!on) return;
      const left = `${round(cell.x * g.cell)}px`, top = `${round(cell.line * s.pitch)}px`, row = `${g.row}px`;
      Object.assign(view.caret.style, { left, top, height: row });
      if (!cell.inverse) return;
      const c = b.getLine(cell.line).getCell(cell.x), width = Math.max(1, c ? c.getWidth() : 1), ch = (c && str(c.getChars())) || ' ';
      view.patch.textContent = ch;
      Object.assign(view.patch.style, { left, top, height: row, lineHeight: row, width: `${round(width * g.cell)}px`, fontSize: `${g.size}px`, fontFamily: g.family,
        letterSpacing: `${round(width * g.cell - measure.advance(ch))}px` });
    }

    // A selection opened or closed in the layer: frozen as a snapshot while it is open; caught up after.
    function onSelection() {
      const sel = has(win, 'getSelection') ? win.getSelection() : has(doc, 'getSelection') ? doc.getSelection() : null;
      const open = Boolean(sel && sel.rangeCount > 0 && !sel.isCollapsed && has(view.el, 'contains') && view.el.contains(sel.anchorNode));
      if (open === s.open) return;
      s.open = open;
      s.frozen = open;
      view.el.classList.toggle(CLASS.frozen, open);
      if (!open) schedule(); else drawCaret();
      onSelecting(open);
    }

    // A touch held still holds grid claims for a moment, so the keyboard closing as a selection starts does not repaint.
    function touchStart(e) {
      const t = e && e.touches && e.touches[0];
      s.touch = t ? { x: t.clientX, y: t.clientY } : null;
      if (!s.touch) return;
      if (s.hold && has(win, 'clearTimeout')) win.clearTimeout(s.hold);
      s.hold = has(win, 'setTimeout') ? win.setTimeout(letGo, HOLD_MS) : 0;
    }
    function touchMove(e) {
      const t = e && e.touches && e.touches[0];
      if (!s.touch || !t || Math.hypot(t.clientX - s.touch.x, t.clientY - s.touch.y) <= STILL_PX) return;
      s.touch = null;
      if (s.hold && has(win, 'clearTimeout')) win.clearTimeout(s.hold);
      letGo();
    }
    function letGo() { s.hold = 0; if (!s.open) onSelecting(false); }

    // xterm scrolled by itself: at the cap, a scroll that did not make the buffer longer took a line off its top.
    function onScroll() {
      if (s.own) return;
      const length = buf().length;
      if (length >= cap() && length === s.length) s.trims += 1;
      s.length = length;
      schedule();
    }

    const heard = [
      has(term, 'onRender') ? term.onRender(e => { const v = buf().viewportY; for (let r = e.start; r <= e.end; r += 1) s.dirty.add(v + r); schedule(); }) : null,
      has(term, 'onWriteParsed') ? term.onWriteParsed(() => { const b = buf(); for (let r = 0; r < term.rows; r += 1) s.dirty.add(b.baseY + r); schedule(); }) : null,
      has(term, 'onScroll') ? term.onScroll(onScroll) : null,
      has(term, 'onResize') ? term.onResize(() => { s.rebuild = true; schedule(); }) : null,
      isObj(term.buffer) && has(term.buffer, 'onBufferChange') ? term.buffer.onBufferChange(() => { s.rebuild = true; s.follow = true; schedule(); }) : null,
      ...cursorWatch(term, on => { s.shown = on; schedule(); }),
    ];
    const listen = [[view.el, 'scroll', onLayerScroll], [view.el, 'touchstart', touchStart], [view.el, 'touchmove', touchMove], [view.el, 'click', onClick], [doc, 'selectionchange', onSelection]];
    listen.forEach(([t, n, fn]) => { if (has(t, 'addEventListener')) t.addEventListener(n, fn, { passive: n !== 'click' }); });

    // A link opens through the page's own openLink; the layer never navigates.
    function onClick(e) {
      const a = e && e.target && has(e.target, 'closest') ? e.target.closest(`a.${CLASS.link}`) : null;
      if (!a) return;
      if (has(e, 'preventDefault')) e.preventDefault();
      openLink(str(a.href));
    }

    function clearSelection() {
      const sel = has(win, 'getSelection') ? win.getSelection() : null;
      if (sel && has(sel, 'removeAllRanges')) sel.removeAllRanges();
      onSelection();
    }
    function selectAll() {
      const sel = has(win, 'getSelection') ? win.getSelection() : null, range = has(doc, 'createRange') ? doc.createRange() : null;
      if (!sel || !range) return;
      range.selectNodeContents(view.lines);
      if (has(sel, 'removeAllRanges')) sel.removeAllRanges();
      sel.addRange(range);
      onSelection();
    }

    schedule();
    return {
      el: view.el,
      update: () => { s.dirty = new Set([...s.dirty, ...Array.from({ length: term.rows }, (_, r) => buf().baseY + r)]); schedule(); },
      selecting: () => s.open,
      holds: () => s.open || Boolean(s.hold),
      copyAll() {
        const text = allText(buf()), clip = isObj(win.navigator) && isObj(win.navigator.clipboard) ? win.navigator.clipboard : null;
        let wrote;
        try { wrote = clip && has(clip, 'writeText') ? clip.writeText(text) : Promise.reject(new Error('no clipboard')); } catch (err) { wrote = Promise.reject(err); }
        return Promise.resolve(wrote).then(() => { clearSelection(); return 'copied'; }, () => { selectAll(); return 'select'; });
      },
      caret: {
        show(on) { s.caretOn = on === true; drawCaret(); },
        key() {
          view.caret.classList.add(CLASS.solid);
          if (s.solid && has(win, 'clearTimeout')) win.clearTimeout(s.solid);
          s.solid = has(win, 'setTimeout') ? win.setTimeout(() => { s.solid = 0; view.caret.classList.remove(CLASS.solid); }, SOLID_MS) : 0;
          schedule();
        },
      },
      lineAt(clientY) {
        const r = has(view.el, 'getBoundingClientRect') ? view.el.getBoundingClientRect() : null;
        if (!s.geo || !r || !isNum(clientY)) return -1;
        const line = Math.floor((clientY - r.top + view.el.scrollTop) / s.pitch);
        return line >= 0 && line < s.rows.length ? line : -1;
      },
      caretLine: () => s.caretLine,
      scrollToLine(n) { if (s.geo && isNum(n)) { s.follow = false; view.el.scrollTop = Math.max(0, n) * s.pitch; onLayerScroll(); } },
      scrollToBottom() { s.follow = true; if (s.geo && !s.frozen) place(); else schedule(); },
      reset() { s.rebuild = true; s.follow = true; schedule(); },
      stop() {
        if (s.stopped) return;
        s.stopped = true;
        [s.later, s.hold, s.solid].forEach(t => { if (t && has(win, 'clearTimeout')) win.clearTimeout(t); });
        if (s.frame && has(win, 'cancelAnimationFrame')) win.cancelAnimationFrame(s.frame);
        heard.forEach(d => { if (has(d, 'dispose')) d.dispose(); });
        listen.forEach(([t, n, fn]) => { if (has(t, 'removeEventListener')) t.removeEventListener(n, fn); });
        shift(0);
        view.el.remove();
      },
    };
  }

  // The layer: its lines, then the caret and its patch, which take no selection.
  function parts(doc) {
    const el = doc.createElement('div'), lines = doc.createElement('div'), caret = doc.createElement('div'), patch = doc.createElement('div');
    el.className = CLASS.layer; lines.className = CLASS.lines; caret.className = CLASS.caret; patch.className = CLASS.patch;
    [caret, patch].forEach(x => x.setAttribute('aria-hidden', 'true'));
    el.append(lines, caret, patch);
    return { el, lines, caret, patch };
  }

  // Claude Code's DECTCEM (CSI ? 25 h shows the cursor, l hides it) and a reset (ESC c, which shows it), watched with
  // xterm still acting on each.
  function cursorWatch(term, set) {
    const p = isObj(term.parser) ? term.parser : null;
    if (!p || !has(p, 'registerCsiHandler')) return [];
    return [
      p.registerCsiHandler({ prefix: '?', final: 'h' }, params => { if (has25(params)) set(true); return false; }),
      p.registerCsiHandler({ prefix: '?', final: 'l' }, params => { if (has25(params)) set(false); return false; }),
      has(p, 'registerEscHandler') ? p.registerEscHandler({ final: 'c' }, () => { set(true); return false; }) : null,
    ];
  }

  return Object.freeze({ createTermText, cellsOf, caretCell, allText, linksOf, CLASS, HOLD_MS, SOLID_MS, REBUILD_MS });
}));
