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
// make Claude Code draw again. copyAll copies every line of the terminal, but those Covort's own box hides: cut(line) draws
// every line from that one on as an empty row of the same height (TC decision 4), so no selection reaches them and Copy
// all leaves them out. Web addresses are links, opened through the
// page's openLink; everything is made with createElement and textContent, never markup, as terminal output is shaped by
// outsiders. The caret: Claude Code hides the terminal's cursor (DECTCEM), so while it is hidden and the person types in
// the terminal the layer draws a blinking 2 px mint bar at the caret, the parked cursor when it is trusted or else
// Claude Code's own one-cell inverse caret, and covers that inverse cell with a patch of the box's ground, so one caret
// shows. Covort's own typing line (PZ, web/phone-term-field.js) reads the drawn grid, the pitch and where the layer
// rests from it, hears each place, asks for the patch alone while it lies docked, and has a view put back in the page
// restore where it rested. cellsOf, caretCell, allText and linksOf are pure, so tests run them under Node. In a page
// this is window.AidinalPhoneTermText.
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
  const TOUCH_QUIET_MS = 1000;    // a finger heard nothing from this long is taken as lifted (its touchend can be lost)
  const SOLID_MS = 500;           // the caret stays solid this long after a key
  const CARET_ROWS = 12;          // Claude Code's own caret is looked for in the screen's last rows
  const TRUST_COLS = 2;           // a parked cursor is trusted with text this close to its left
  const SPACING_EPS = 0.01;       // px of letter spacing too small to set
  const ROW_SLACK_PX = 0.5;       // a scroll position this close above a row's start is on that row (scrollTop is device pixels)
  const LINKS_MOST = 400;         // OSC 8 links kept, the newest
  const LINK_ROWS_MOST = 16;      // an OSC 8 link whose words take more rows than this is nobody's link
  const OSC_LINK = 8;             // OSC 8: a hyperlink opens (with its address) or closes (with none)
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
   * Every line of a buffer as text to copy (or those before line until, when it is a whole number): a wrapped line joins
   * the one before it with no break, and blank lines at the end are left out.
   * @param {{length: number, getLine: (i: number) => object}} buffer
   * @param {number} [until]
   * @returns {string}
   */
  function allText(buffer, until) {
    if (!isObj(buffer) || !has(buffer, 'getLine')) return '';
    const out = [], end = Number.isInteger(until) && until >= 0 ? Math.min(until, buffer.length) : buffer.length;
    for (let i = 0; i < end; i += 1) {
      const line = buffer.getLine(i), next = i + 1 < end ? buffer.getLine(i + 1) : null;
      if (!line) continue;
      const text = line.translateToString(!(next && next.isWrapped));
      if (line.isWrapped && out.length) out[out.length - 1] += text; else out.push(text);
    }
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out.join('\n');
  }

  // A web address that may be a link: http or https as the URL parser reads it, with no name or password before its
  // host, which would show one site and open another (the page's openLink refuses those too).
  function isSafe(url) {
    if (!WEB.test(url)) return false;
    try { const u = new URL(url); return /^https?:$/.test(u.protocol) && !u.username && !u.password; } catch { return false; }
  }

  // The web addresses in a text: where each starts and ends, and where it ended before the punctuation after it was
  // left out (raw).
  function found(text) {
    return [...str(text).matchAll(FIND_WEB)].map(m => ({ start: m.index, raw: m.index + m[0].length, url: m[0].replace(TRAIL, '') }))
      .filter(l => isSafe(l.url)).map(l => ({ ...l, end: l.start + l.url.length }));
  }

  /**
   * The web addresses in a line of text that may become links: http or https only, as the URL parser reads them, with
   * no name or password before the host, and the punctuation that ends a sentence left out.
   * @param {string} text
   * @returns {{start: number, end: number, url: string}[]}
   */
  function linksOf(text) {
    return found(text).map(({ start, end, url }) => ({ start, end, url }));
  }

  /**
   * The web addresses of a logical line (a buffer line and the wrapped rows after it) as each row's pieces: an address
   * that runs onto the next rows is a link on each, every piece opening the whole address. One that reaches the last
   * column of the last row stays text when the row after it (not a wrapped one) holds text, as it may go on there, and
   * a cut address could open another site.
   * @param {string[]} rows each row's text with one character a cell (a buffer line's every cell, an empty one a space)
   * @param {string} [after] the text of the row after them, when it does not continue them
   * @returns {{start: number, end: number, url: string}[][]} each row's pieces, by character within that row
   */
  function rowLinks(rows, after = '') {
    const texts = Array.isArray(rows) ? rows.map(str) : [];
    const starts = texts.reduce((at, t, k) => [...at, k ? at[k - 1] + texts[k - 1].length : 0], []);
    const whole = texts.join(''), goesOn = /\S/.test(str(after));
    const links = found(whole).filter(l => !(goesOn && l.raw >= whole.length));
    return texts.map((t, k) => links.flatMap(l => {
      const start = Math.max(l.start, starts[k]) - starts[k], end = Math.min(l.end, starts[k] + t.length) - starts[k];
      return start < end ? [{ start, end, url: l.url }] : [];
    }));
  }

  // A buffer line's text with one character for each cell it draws (an empty cell a space, the empty half of a wide
  // character none), as cellsOf reads it, so a line's runs are the start of its text and wrapped rows join as shown.
  function rowText(line) {
    if (!isObj(line) || !has(line, 'getCell')) return '';
    let out = '';
    for (let x = 0; x < line.length; x += 1) { const c = line.getCell(x); if (!c || c.getWidth() !== 0) out += (c && str(c.getChars())) || ' '; }
    return out;
  }
  // Where cell x starts in rowText(line).
  function indexAt(line, x) {
    let at = 0;
    for (let i = 0; i < Math.min(x, line.length); i += 1) { const c = line.getCell(i); if (!c || c.getWidth() !== 0) at += ((c && str(c.getChars())) || ' ').length; }
    return at;
  }

  // One line's element: text nodes, spans for runs that need letter spacing, and an anchor around each link's piece.
  function lineEl(doc, runs, links) {
    const div = doc.createElement('div');
    div.className = CLASS.row;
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

  // A link's piece: a page of its own (iOS's long-press Open, a middle click) never takes the phone page away; a tap goes
  // through the page's openLink.
  function linkEl(doc, url) {
    const a = doc.createElement('a');
    a.className = CLASS.link;
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  // A line's fingerprint, to tell a line that changed (its words or its links) from one drawn again the same.
  const keyOf = (runs, links = []) => `${runs.map(r => `${r.spacing}\u0002${r.text}`).join('\u0001')}\u0003${links.map(l => `${l.start},${l.end},${l.url}`).join('\u0004')}`;
  const overlaps = (a, b) => a.start < b.end && b.start < a.end;
  // A row's links: OSC 8 ones where they are, and web addresses where none is, in order.
  const merged = (web, osc) => [...osc, ...web.filter(w => !osc.some(o => overlaps(o, w)))].sort((a, b) => a.start - b.start);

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
   *   copyAll: () => Promise<'copied'|'select'>, caret: {show: (on: boolean) => void, patch: (on: boolean) => void, key: () => void},
   *   lineAt: (clientY: number) => number, caretLine: () => number, scrollToLine: (n: number) => void,
   *   scrollToBottom: () => void, reset: () => void, geometry: () => object|null, pitch: () => number, scrollTop: () => number,
   *   onPlace: (fn: () => void) => () => void, restore: () => void, cut: (line: number) => void, stop: () => void}} holds: grid claims wait (a selection
   *   open or a touch held still); lineAt: the buffer line under a point, -1; caretLine: the caret's buffer line, -1;
   *   reset: the terminal was emptied, so the layer is built again; geometry: the drawn grid ({row, cell, size, family,
   *   rows, cols}) or null; onPlace: fn is called at the end of each place, until the function it gives is called;
   *   restore: put back in the page, it goes back to where it rested (PZ decision 14c); caret.patch: the patch over
   *   Claude Code's inverse caret cell without the bar, while Covort's own typing line has the focus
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
      frozen: false, open: false, shown: true, caretOn: false, patchOn: false, solid: 0, hold: 0, touch: null, touching: false, quiet: 0, lastTop: 0, caretLine: -1,
      stopped: false, placed: [], cut: -1 };
    const measure = measurer(doc);
    const links = hyperlinks(term);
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

    // A line at or after the cut is drawn as an empty row.
    const isCut = i => s.cut >= 0 && i >= s.cut;
    function runsOf(i) { return isCut(i) ? [] : cellsOf(buf().getLine(i), { cell: s.geo.cell, advance: ch => measure.advance(ch) }); }
    const wrappedAt = i => { const l = buf().getLine(i); return Boolean(l && l.isWrapped); };

    // The rows of the whole logical lines (a line and its wrapped rows) around the given buffer lines, in order, each
    // with its runs, its links and its fingerprint: a link's pieces depend on every row of its line, and an address
    // at a row's end on the row after it.
    function drawn(indices) {
      const b = buf(), osc = links.byLine(), out = [];
      let done = -1;
      [...new Set(indices)].filter(i => i >= 0 && i < b.length).sort((x, y) => x - y).forEach(i => {
        if (i <= done) return;
        let first = i, last = i;
        while (first > 0 && wrappedAt(first)) first -= 1;
        while (last + 1 < b.length && wrappedAt(last + 1)) last += 1;
        out.push(...group(first, last, osc));
        done = last;
      });
      return out;
    }
    function group(first, last, osc) {
      const b = buf(), lines = [], next = b.getLine(last + 1);
      for (let i = first; i <= last; i += 1) lines.push(b.getLine(i));
      const web = rowLinks(lines.map(rowText), next && !next.isWrapped ? rowText(next) : '');
      return lines.map((line, k) => {
        const i = first + k, runs = runsOf(i), pieces = isCut(i) ? [] : merged(web[k], links.on(line, osc.get(i)));
        return { i, runs, pieces, key: keyOf(runs, pieces) };
      });
    }
    const keyAt = i => (drawn([i]).find(r => r.i === i) || { key: '' }).key;

    function rebuild() {
      const b = buf(), rows = [], keys = [];
      drawn(Array.from({ length: b.length }, (_, i) => i)).forEach(r => { rows.push(lineEl(doc, r.runs, r.pieces)); keys.push(r.key); });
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
      // the new top line may be the wrapped end of a line that went: it is drawn again on its own
      s.dirty = new Set([...[...s.dirty].map(i => i - n).filter(i => i >= 0), 0]);
      if (!s.follow) { view.el.scrollTop = Math.max(0, view.el.scrollTop - n * s.pitch); s.lastTop = view.el.scrollTop; }
    }

    // New lines at the end, and the lines that changed with the rest of their logical lines (and the line before each,
    // whose address may end where it begins), drawn again only where their words or links changed.
    function catchUp() {
      trim();
      const b = buf(), old = s.rows.length;
      if (b.length < old) { rebuild(); return; }
      const look = [...s.dirty].filter(i => i < b.length).flatMap(i => [i - 1, i]);
      for (let i = b.length > old ? Math.max(0, old - 1) : b.length; i < b.length; i += 1) look.push(i);
      const rows = [...s.rows], keys = [...s.keys], added = [];
      drawn(look).forEach(r => {
        if (r.i < old && r.key === keys[r.i]) return;
        const div = lineEl(doc, r.runs, r.pieces);
        if (r.i < old) rows[r.i].replaceWith(div); else added.push(div);
        rows[r.i] = div;
        keys[r.i] = r.key;
      });
      if (added.length) view.lines.append(...added);
      Object.assign(s, { rows, keys });
      s.dirty.clear();
      safety();
    }

    // The safety net: a layer whose length, first or last line differs from the buffer's is rebuilt, at most once a
    // second (a later look is kept for when it may).
    function safety() {
      const b = buf(), last = b.length - 1;
      const drift = s.rows.length !== b.length || (last >= 0 && (keyAt(0) !== s.keys[0] || keyAt(last) !== s.keys[last]));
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
    // While a finger is on the layer it is the finger's: new output never moves it (force: Jump to the newest line).
    function place(force = false) {
      const g = s.geo, b = buf(), el = view.el;
      Object.assign(el.style, { height: `${g.rows * g.row}px`, width: `${g.cols * g.cell}px`, fontSize: `${g.size}px`, fontFamily: g.family });
      if (has(el.style, 'setProperty')) el.style.setProperty('--term-row', `${g.row}px`);
      s.pitch = pitchOf();
      if (s.follow && (force || !s.touching)) el.scrollTop = Math.max(0, (s.rows.length - g.rows) * s.pitch);
      s.lastTop = el.scrollTop;
      const at = lineOf(el.scrollTop);
      if (at.line !== b.viewportY) to(at.line);
      shift(at.rest);
      drawCaret();
      s.placed.forEach(fn => fn());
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

    // Within half a row of the foot it follows the newest line; while a finger is down only moving it up at all stops
    // that (output the layer held back meanwhile does not), so a slow drag is never pulled back.
    const atFoot = () => view.el.scrollTop >= Math.max(0, (s.rows.length - s.geo.rows) * s.pitch) - s.pitch / 2;
    function onLayerScroll() {
      const g = s.geo;
      if (s.frozen || !g) return;
      const el = view.el, up = el.scrollTop < s.lastTop - SPACING_EPS;
      s.lastTop = el.scrollTop;
      if (s.touching) heardFinger();
      s.follow = s.touching ? s.follow && !up : atFoot();
      const at = lineOf(el.scrollTop);
      if (at.line !== buf().viewportY) to(at.line);
      shift(at.rest);
      drawCaret();
    }

    // The caret bar while the view shows it, and the patch over Claude Code's own inverse caret cell while the bar shows
    // or the typing line asks for it (caret.patch), so one caret blinks.
    function drawCaret() {
      const g = s.geo, b = buf();
      const cell = g ? caretCell(b, s.shown) : null;
      s.caretLine = s.shown ? b.baseY + b.cursorY : cell ? cell.line : -1;
      const on = Boolean(cell && s.caretOn && !s.frozen), patched = Boolean(cell && cell.inverse && (on || s.patchOn) && !s.frozen);
      view.caret.classList.toggle(CLASS.on, on);
      view.patch.classList.toggle(CLASS.on, patched);
      if (!on && !patched) return;
      const left = `${round(cell.x * g.cell)}px`, top = `${round(cell.line * s.pitch)}px`, row = `${g.row}px`;
      if (on) Object.assign(view.caret.style, { left, top, height: row });
      if (!patched) return;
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
      s.touching = Boolean(t);
      if (t) heardFinger();
      s.touch = t ? { x: t.clientX, y: t.clientY } : null;
      if (!s.touch) return;
      if (s.hold && has(win, 'clearTimeout')) win.clearTimeout(s.hold);
      s.hold = has(win, 'setTimeout') ? win.setTimeout(letGo, HOLD_MS) : 0;
    }
    function touchMove(e) {
      const t = e && e.touches && e.touches[0];
      if (s.touching) heardFinger();
      if (!s.touch || !t || Math.hypot(t.clientX - s.touch.x, t.clientY - s.touch.y) <= STILL_PX) return;
      s.touch = null;
      if (s.hold && has(win, 'clearTimeout')) win.clearTimeout(s.hold);
      letGo();
    }
    function letGo() { s.hold = 0; if (!s.open) onSelecting(false); }
    // The last finger lifted (or the touch was cancelled): a finger that never moved it up (a tap) leaves it following
    // the newest line, and one that did leaves it where it rests, following only from within half a row of the foot.
    function lifted() {
      if (s.quiet && has(win, 'clearTimeout')) win.clearTimeout(s.quiet);
      s.quiet = 0;
      s.touching = false;
      if (!s.geo || s.frozen) return;
      s.follow = s.follow || atFoot();
      schedule();
    }
    function touchEnd(e) { if (e && e.touches && e.touches.length) heardFinger(); else lifted(); }
    // A touch's end goes to the element it began on, and a row drawn again meanwhile is no longer in the page, so its
    // touchend never comes: a finger heard nothing from (no move, no scroll) for a second is taken as lifted.
    function heardFinger() {
      if (s.quiet && has(win, 'clearTimeout')) win.clearTimeout(s.quiet);
      s.quiet = has(win, 'setTimeout') ? win.setTimeout(lifted, TOUCH_QUIET_MS) : 0;
    }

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
      isObj(term.buffer) && has(term.buffer, 'onBufferChange') ? term.buffer.onBufferChange(() => { links.leave(); s.rebuild = true; s.follow = true; schedule(); }) : null,
      ...cursorWatch(term, on => { s.shown = on; schedule(); }, () => links.clear()),
    ];
    const listen = [[view.el, 'scroll', onLayerScroll], [view.el, 'touchstart', touchStart], [view.el, 'touchmove', touchMove], [view.el, 'touchend', touchEnd],
      [view.el, 'touchcancel', touchEnd], [view.el, 'click', onClick], [doc, 'selectionchange', onSelection]];
    listen.forEach(([t, n, fn]) => { if (has(t, 'addEventListener')) t.addEventListener(n, fn, { passive: n !== 'click' }); });

    // A link opens through the page's own openLink; the layer never navigates.
    function onClick(e) {
      const a = e && e.target && has(e.target, 'closest') ? e.target.closest(`a.${CLASS.link}`) : null;
      if (!a) return;
      if (has(e, 'preventDefault')) e.preventDefault();
      openLink(str(a.href));
    }

    // Put back in the page after it was taken out (its scroll position forgotten), before any frame places it: following,
    // the newest line; else the line it rested on.
    function restore() {
      if (s.stopped || !s.geo) return;
      if (s.follow) { if (!s.frozen) place(true); return; }
      view.el.scrollTop = s.lastTop;
      const at = lineOf(view.el.scrollTop);
      if (at.line !== buf().viewportY) to(at.line);
      shift(at.rest);
      drawCaret();
    }

    // Lines from line on drawn empty (-1: none); the rows between the old cut and the new one are drawn again.
    function cut(line) {
      const next = Number.isInteger(line) && line >= 0 ? line : -1, old = s.cut;
      if (next === old) return;
      s.cut = next;
      const open = old < 0 || next < 0, lo = open ? Math.max(old, next) : Math.min(old, next), hi = open ? buf().length - 1 : Math.max(old, next) - 1;
      for (let i = lo; i <= hi; i += 1) s.dirty.add(i);
      schedule();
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
        const text = allText(buf(), s.cut >= 0 ? s.cut : undefined), clip = isObj(win.navigator) && isObj(win.navigator.clipboard) ? win.navigator.clipboard : null;
        let wrote;
        try { wrote = clip && has(clip, 'writeText') ? clip.writeText(text) : Promise.reject(new Error('no clipboard')); } catch (err) { wrote = Promise.reject(err); }
        return Promise.resolve(wrote).then(() => { clearSelection(); return 'copied'; }, () => { selectAll(); return 'select'; });
      },
      caret: {
        show(on) { s.caretOn = on === true; drawCaret(); },
        patch(on) { s.patchOn = on === true; drawCaret(); },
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
      scrollToBottom() { s.follow = true; if (s.geo && !s.frozen) place(true); else schedule(); },
      reset() { links.clear(); s.rebuild = true; s.follow = true; schedule(); },
      geometry() { const g = geometry(); return g ? { row: g.row, cell: g.cell, size: g.size, family: g.family, rows: g.rows, cols: g.cols } : null; },
      pitch: () => s.pitch,
      scrollTop: () => view.el.scrollTop,
      onPlace(fn) {
        if (typeof fn !== 'function') return () => {};
        s.placed = [...s.placed, fn];
        return () => { s.placed = s.placed.filter(f => f !== fn); };
      },
      restore,
      cut,
      stop() {
        if (s.stopped) return;
        s.stopped = true;
        [s.later, s.hold, s.solid, s.quiet].forEach(t => { if (t && has(win, 'clearTimeout')) win.clearTimeout(t); });
        if (s.frame && has(win, 'cancelAnimationFrame')) win.cancelAnimationFrame(s.frame);
        heard.forEach(d => { if (has(d, 'dispose')) d.dispose(); });
        links.dispose();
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

  // Claude Code's DECTCEM (CSI ? 25 h shows the cursor, l hides it) and a reset (ESC c, which shows it and empties the
  // terminal), watched with xterm still acting on each.
  function cursorWatch(term, set, onReset) {
    const p = isObj(term.parser) ? term.parser : null;
    if (!p || !has(p, 'registerCsiHandler')) return [];
    return [
      p.registerCsiHandler({ prefix: '?', final: 'h' }, params => { if (has25(params)) set(true); return false; }),
      p.registerCsiHandler({ prefix: '?', final: 'l' }, params => { if (has25(params)) set(false); return false; }),
      has(p, 'registerEscHandler') ? p.registerEscHandler({ final: 'c' }, () => { set(true); onReset(); return false; }) : null,
    ];
  }

  // OSC 8 hyperlinks, as Claude Code marks its links (an orb's terminal sets FORCE_HYPERLINK): xterm keeps them in cells
  // its API does not show, so the layer hears each one open and close in the stream (xterm still acting on both) and
  // keeps where its words were drawn: a marker on its first line, which follows the buffer as lines go from the top, and
  // the words each of its rows held, so a link whose cells were drawn over is not one any more. Drawn again in place, it
  // is still one link; the newest 400 are kept. Web addresses only, with no name or password before the host.
  function hyperlinks(term) {
    const p = isObj(term.parser) ? term.parser : null;
    const s = { open: null, list: [] };
    const b = () => term.buffer.active;
    const here = () => ({ line: b().baseY + b().cursorY, x: Math.max(0, Math.min(b().cursorX, term.cols)) });
    const drop = l => { if (l && isObj(l.marker) && has(l.marker, 'dispose')) l.marker.dispose(); };
    const live = l => !l.marker.isDisposed;
    function partsOf(start, x, at) {
      const parts = [];
      if (at.line - start >= LINK_ROWS_MOST) return parts;
      for (let line = start; line <= at.line; line += 1) {
        const row = b().getLine(line), x0 = line === start ? x : 0, x1 = line === at.line ? at.x : term.cols;
        if (row && x1 > x0) parts.push({ k: line - start, x0, x1, text: rowText(row).slice(indexAt(row, x0), indexAt(row, x1)) });
      }
      return parts;
    }
    function close(at) {
      const o = s.open;
      s.open = null;
      const parts = !live(o) || o.type !== b().type ? [] : partsOf(o.marker.line, o.x, at);
      if (!parts.length) { drop(o); return; }
      const where = parts.map(r => `${r.k},${r.x0},${r.x1}`).join(';');
      s.list.filter(l => live(l) && l.where === where && l.marker.line === o.marker.line).forEach(drop);
      const list = [...s.list.filter(live), { marker: o.marker, url: o.url, type: o.type, where, parts }];
      list.slice(0, Math.max(0, list.length - LINKS_MOST)).forEach(drop);
      s.list = list.slice(-LINKS_MOST);
    }
    function onOsc(data) {
      const d = str(data), cut = d.indexOf(';'), url = cut >= 0 ? d.slice(cut + 1) : '', at = here();
      if (s.open) close(at);
      const marker = url && isSafe(url) ? term.registerMarker(0) : null;
      if (isObj(marker)) s.open = { marker, x: at.x, url, type: b().type };
      return false;
    }
    const hook = p && has(p, 'registerOscHandler') && has(term, 'registerMarker') ? p.registerOscHandler(OSC_LINK, onOsc) : null;
    const clear = () => { [...s.list, s.open].forEach(drop); s.list = []; s.open = null; };
    return {
      // The live links of the active buffer, by buffer line: each row's part of each, with its address.
      byLine() {
        s.list = s.list.filter(live);
        const map = new Map(), type = b().type;
        s.list.filter(l => l.type === type).forEach(l => l.parts.forEach(pt => { const at = l.marker.line + pt.k; map.set(at, [...(map.get(at) || []), { ...pt, url: l.url }]); }));
        return map;
      },
      // A row's links where its cells still hold their words, by character within its text; the newest wins a cell.
      on(line, parts) {
        if (!parts || !line) return [];
        const text = rowText(line), kept = [];
        [...parts].reverse().forEach(pt => {
          const start = indexAt(line, pt.x0), end = indexAt(line, pt.x1);
          if (end > start && text.slice(start, end) === pt.text && !kept.some(k => overlaps(k, { start, end }))) kept.push({ start, end, url: pt.url });
        });
        return kept;
      },
      // Back on the normal screen: the alternate screen's links went with it.
      leave() {
        if (b().type === 'alternate') return;
        s.list.filter(l => l.type === 'alternate').forEach(drop);
        s.list = s.list.filter(l => l.type !== 'alternate');
      },
      clear,
      dispose() { clear(); if (hook && has(hook, 'dispose')) hook.dispose(); },
    };
  }

  return Object.freeze({ createTermText, cellsOf, caretCell, allText, linksOf, rowLinks, CLASS, HOLD_MS, SOLID_MS, REBUILD_MS, LINKS_MOST });
}));
