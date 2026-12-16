// The phone's Terminal tab: an orb's real terminal, live and read-only (MT.md MO7). xterm is the computer's own copy,
// served at /x/xterm.js and /x/xterm.css, loaded only when a terminal first opens, since it is large. The view takes the
// orb's terminal stream (/api/phone/orb/<id or main>/term): the replay of its last output, then each piece, a start that
// empties it, an exit, a new size and an orb that closed. It is drawn at the orb's own columns and rows, so Claude Code's
// screen lands where it should, and fitted to the phone's width by font size, down to 9 px (smaller does not read on a
// phone), with sideways scroll only past that. It fills the height between its tabs and the message box: when that
// room holds more rows than the orb's own, it draws more, so its newest lines sit at the foot of the room; never fewer.
// It fits again when the phone turns, the keyboard opens (the visual viewport) or its box changes size. xterm follows
// the newest line unless the person scrolled up. Nothing typed here reaches the orb: input is off and the hidden text
// box never takes the keyboard; the phone types through its message box only. A stream that cannot open says so in a
// sentence and is tried again, 5 s later, then longer. In a page this is window.AidinalPhoneTerm.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTerm = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const XTERM = Object.freeze({ js: '/x/xterm.js', css: '/x/xterm.css' });
  const FONT = 'Consolas, monospace';
  // px; min is the smallest that still reads on a phone; room keeps a little off the edge
  const SIZE = Object.freeze({ min: 9, max: 13, start: 9, step: 0.25, room: 0.98 });
  const GRID = Object.freeze({ cols: 80, rows: 24, most: 1000 });
  const ROW_GUESS = 1.25;                  // a row's height for each px of font size, until xterm's screen can be measured
  const BAR_PX = 6;                        // the sideways bar's room, when the terminal scrolls sideways
  const FOLLOW_PX = 12;                    // this close to the foot still follows the newest line
  const SCROLLBACK = 2000;
  const RETRY_MS = 5000, RETRY_MOST_MS = 30000;
  const CLOSED = 2;                        // EventSource.CLOSED: the browser will not try again by itself
  const RATIO = Object.freeze({ low: 0.3, high: 1, guess: 0.6, sample: 'MMMMMMMMMM' });
  const THEME = Object.freeze({ background: 'rgba(0,0,0,0)', foreground: '#e6ece8', cursor: 'rgba(0,0,0,0)', cursorAccent: 'rgba(0,0,0,0)', selectionBackground: '#3b5346' });
  const WORDS = Object.freeze({
    opening: 'Opening the terminal.', notRunning: 'Claude Code is not running in this orb.', mainNotRunning: 'The main orb\'s Claude Code has not started yet.',
    ended: 'Claude Code ended in this orb.', mainEnded: 'The main orb\'s Claude Code ended.', gone: 'This orb closed.',
    cannot: 'The terminal cannot be shown right now, so the page tries again by itself.', noXterm: 'The terminal could not load on this phone.',
    label: 'The orb\'s terminal, read only', mainLabel: 'The main orb\'s terminal, read only',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const cell = v => (Number.isInteger(v) && v > 0 && v <= GRID.most ? v : 0);
  const parse = text => { try { const v = JSON.parse(str(text)); return isObj(v) ? v : null; } catch { return null; } };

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
   * The rows the phone's terminal draws: the orb's own at least, so Claude Code's screen lands where it should, and more
   * when the room is taller, so the terminal fills it.
   * @param {{height?: number, rowPx?: number, rows?: number}} o height: the room in px; rowPx: one row's height
   * @returns {number}
   */
  function rowsFor(o) {
    const x = isObj(o) ? o : {};
    const rows = cell(x.rows) || GRID.rows;
    if (!(isNum(x.height) && x.height > 0 && isNum(x.rowPx) && x.rowPx > 0)) return rows;
    return Math.min(GRID.most, Math.max(rows, Math.floor(x.height / x.rowPx)));
  }

  /** The terminal stream of an orb, or of the main orb. */
  const termUrl = key => `/api/phone/orb/${encodeURIComponent(str(key))}/term`;

  // xterm and its styles, once a page, the first time a terminal opens.
  const loads = new WeakMap();
  function loadXterm(win, doc) {
    if (typeof win.Terminal === 'function') return Promise.resolve(true);
    if (loads.has(win)) return loads.get(win);
    const loading = new Promise(resolve => {
      const css = doc.createElement('link');
      css.rel = 'stylesheet'; css.href = XTERM.css;
      const script = doc.createElement('script');
      script.src = XTERM.js;
      script.onload = () => resolve(typeof win.Terminal === 'function');
      script.onerror = () => { loads.delete(win); resolve(false); };
      doc.head.append(css, script);
    });
    loads.set(win, loading);
    return loading;
  }

  // The width of a character of the terminal's font, for each px of its size.
  function ratioOf(doc) {
    const canvas = doc.createElement('canvas');
    const g = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!g) return RATIO.guess;
    g.font = `100px ${FONT}`;
    const r = g.measureText(RATIO.sample).width / (100 * RATIO.sample.length);
    return r > RATIO.low && r < RATIO.high ? r : RATIO.guess;
  }

  function parts(doc, main) {
    const el = doc.createElement('div'), box = doc.createElement('div'), screen = doc.createElement('div'), note = doc.createElement('p');
    el.className = 'term-view'; box.className = 'term-box'; screen.className = 'term-screen'; note.className = 'term-note';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', main ? WORDS.mainLabel : WORDS.label);
    box.tabIndex = 0;
    note.setAttribute('role', 'status');
    note.textContent = WORDS.opening;
    box.append(screen);
    el.append(box, note);
    return { el, box, screen, note };
  }

  // The hidden text box xterm keeps for typing never takes the keyboard: this terminal is read only.
  function readOnly(screen) {
    const box = screen.querySelector('textarea');
    if (!box) return;
    box.setAttribute('readonly', '');
    box.setAttribute('inputmode', 'none');
    box.setAttribute('aria-hidden', 'true');
    box.tabIndex = -1;
  }

  // The box's room inside its padding, in CSS px.
  function roomOf(win, box) {
    const cs = typeof win.getComputedStyle === 'function' ? win.getComputedStyle(box) : null;
    const px = k => (cs ? parseFloat(cs[k]) || 0 : 0);
    return { width: (Number(box.clientWidth) || 0) - px('paddingLeft') - px('paddingRight'), height: (Number(box.clientHeight) || 0) - px('paddingTop') - px('paddingBottom') };
  }

  // One row's height: xterm's screen over its rows once it is drawn, else a guess from the font size.
  function rowPxOf(screenEl, term, size) {
    const shown = screenEl && typeof screenEl.querySelector === 'function' ? screenEl.querySelector('.xterm-screen') : null;
    const h = shown && typeof shown.getBoundingClientRect === 'function' ? shown.getBoundingClientRect().height : 0;
    return h > 0 && cell(term.rows) ? h / term.rows : size * ROW_GUESS;
  }

  // Calls fit when the room may have changed: the phone turned, the keyboard opened (the visual viewport) or the box
  // changed size. Gives the function that stops listening.
  function watchRoom(win, box, fit) {
    const vv = isObj(win.visualViewport) && typeof win.visualViewport.addEventListener === 'function' ? win.visualViewport : null;
    const seen = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => fit()) : null;
    win.addEventListener('resize', fit);
    if (vv) vv.addEventListener('resize', fit);
    if (seen) seen.observe(box);
    return () => {
      win.removeEventListener('resize', fit);
      if (vv) vv.removeEventListener('resize', fit);
      if (seen) seen.disconnect();
    };
  }

  /**
   * A terminal view for one orb's sheet or the home: the element to put in its slot, fitted when it goes there.
   * @param {{win: Window, doc: Document, orb: string, main?: boolean}} o orb is the orb's id, or 'main'
   * @returns {{el: HTMLElement, mount: (slot: HTMLElement|null) => void, fit: () => boolean, stop: () => void}}
   */
  function createTermView(o) {
    if (!isObj(o) || !isObj(o.win) || !isObj(o.doc) || typeof o.doc.createElement !== 'function') throw new Error('The terminal view needs the page it is drawn in.');
    const { win, doc } = o;
    const main = o.main === true;
    const p = parts(doc, main);
    const v = { term: null, events: null, grid: { cols: GRID.cols, rows: GRID.rows }, shown: { cols: 0, rows: 0 }, follow: true, stopped: false, fails: 0, timer: 0, ratio: 0 };
    const say = text => { p.note.textContent = text; p.note.hidden = !text; };

    function size(rows) {
      if (v.shown.cols === v.grid.cols && v.shown.rows === rows) return;
      v.shown = { cols: v.grid.cols, rows };
      v.term.resize(v.grid.cols, rows);
    }

    // A room that holds fewer rows than the orb's scrolls: it follows the newest line unless the person scrolled up.
    const keepUp = () => { if (v.follow && p.box.scrollHeight > p.box.clientHeight) p.box.scrollTop = p.box.scrollHeight; };

    // The orb's columns fitted to the width by font size, and its rows or more to fill the room. False while the view is
    // not on the page. A new font size is measured again a frame later, once xterm has drawn it.
    function fit() {
      if (!v.term || v.stopped) return false;
      const room = roomOf(win, p.box);
      if (room.width <= 0) return false;
      v.ratio = v.ratio || ratioOf(doc);
      const f = fontFor({ width: room.width, cols: v.grid.cols, ratio: v.ratio });
      const changed = v.term.options.fontSize !== f.size;
      if (changed) v.term.options.fontSize = f.size;
      p.el.classList.toggle('scrolls', f.scroll);
      size(rowsFor({ height: room.height - (f.scroll ? BAR_PX : 0), rowPx: rowPxOf(p.screen, v.term, f.size), rows: v.grid.rows }));
      keepUp();
      if (changed && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => fit());
      return true;
    }

    function setGrid(cols, rows) {
      v.grid = cell(cols) && cell(rows) ? { cols, rows } : { cols: GRID.cols, rows: GRID.rows };
      if (!fit()) size(v.grid.rows);
    }

    const HANDLERS = {
      replay: x => {
        v.fails = 0; v.term.reset(); v.shown = { cols: 0, rows: 0 };
        setGrid(x.cols, x.rows);
        if (str(x.data)) v.term.write(x.data);
        keepUp();
        say(x.running === true ? '' : main ? WORDS.mainNotRunning : WORDS.notRunning);
      },
      data: x => { if (str(x.d)) { v.term.write(x.d); keepUp(); } },
      started: () => { v.term.reset(); say(''); },
      exit: () => say(main ? WORDS.mainEnded : WORDS.ended),
      resize: x => { if (cell(x.cols) && cell(x.rows)) setGrid(x.cols, x.rows); },
      gone: () => { say(WORDS.gone); if (v.events) v.events.close(); },
    };

    // A stream the browser gave up on (refused, or Covort away) is opened again later, a little later each time.
    function broke() {
      if (v.stopped || !v.events || v.events.readyState !== CLOSED) return;
      v.events.close();
      v.fails += 1;
      say(WORDS.cannot);
      v.timer = win.setTimeout(connect, Math.min(RETRY_MS * 2 ** (v.fails - 1), RETRY_MOST_MS));
    }

    function connect() {
      v.timer = 0;
      if (v.stopped) return;
      const events = new win.EventSource(termUrl(o.orb));
      v.events = events;
      Object.entries(HANDLERS).forEach(([name, fn]) => events.addEventListener(name, e => { const x = parse(e && e.data); if (x && !v.stopped && v.events === events) fn(x); }));
      events.addEventListener('error', broke);
    }

    function start(ok) {
      if (v.stopped) return;
      if (!ok) { say(WORDS.noXterm); return; }
      // A link in the output opens nothing here: it names a file or a page on the computer, and a tap is for scrolling.
      v.term = new win.Terminal({ fontFamily: 'Consolas, monospace', fontSize: SIZE.start, lineHeight: 1.12, cols: v.grid.cols, rows: v.grid.rows, scrollback: SCROLLBACK,
        disableStdin: true, cursorBlink: false, cursorInactiveStyle: 'none', allowTransparency: true, theme: { ...THEME },
        linkHandler: { activate: () => {}, allowNonHttpProtocols: false } });
      v.shown = { ...v.grid };
      v.term.open(p.screen);
      readOnly(p.screen);
      fit();
      connect();
    }

    if (typeof p.box.addEventListener === 'function') p.box.addEventListener('scroll', () => { v.follow = p.box.scrollTop + p.box.clientHeight >= p.box.scrollHeight - FOLLOW_PX; }, { passive: true });
    const unwatch = watchRoom(win, p.box, fit);
    loadXterm(win, doc).then(start, () => start(false));
    return {
      el: p.el,
      mount(slot) {
        if (v.stopped || !isObj(slot) || typeof slot.append !== 'function') return;
        if (p.el.parentNode !== slot) slot.append(p.el);
        fit();
      },
      fit,
      stop() {
        if (v.stopped) return;
        v.stopped = true;
        if (v.timer) win.clearTimeout(v.timer);
        if (v.events) v.events.close();
        if (v.term) v.term.dispose();
        p.el.remove();
        unwatch();
      },
    };
  }
  return Object.freeze({ fontFor, rowsFor, termUrl, createTermView, WORDS, SIZE });
}));
