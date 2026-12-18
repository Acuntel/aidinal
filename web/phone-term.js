// The phone's Terminal tab: an orb's real terminal (MT.md MO7, PT decisions 1 to 3), for your own orbs and the main orb
// (a teammate's shows Plain only and never gets here). xterm is the computer's own copy, served at /x/xterm.js and
// /x/xterm.css with its links addon at /x/xterm-links.js, loaded only when a terminal first opens, since it is large.
// The view takes the orb's terminal stream (/api/phone/orb/<id or main>/term): the replay of its last output, then each
// piece, a start that empties it, an exit, a new size and an orb that closed.
// You see the whole terminal: while the view is on screen and Claude Code runs, the phone takes the terminal's size, the
// columns and rows that fit its box at 12 px (POST .../size, lib/term-size.js), so Claude Code draws at the phone's own
// width and its prompt and status line are always in view; the computer takes its size back when it is used again, and
// gets it back when the view stops (the tab changes, the page hides) or its stream closes. The computer's hold for a
// phone is a lease of a minute (lib/term-size.js), so while the phone holds the size its view asks for it again every
// 20 s. While the computer holds another size, that grid is drawn fitted to the width by font size, down to 9 px, with
// sideways scroll only past that, and as many rows as the room holds. It fits again when the phone turns, the keyboard opens (the visual viewport,
// whose height and top it also gives the page as --vvh and --vvtop) or its box changes size, and follows the newest line
// unless the person scrolled up; then Jump to the newest line (web/jump.js, TB decision 3) shows at the bottom right of
// its box, with a dot once new output comes, and a tap goes back to the newest line and follows it again.
// You type into it like a terminal: xterm takes keys (the phone's keyboard, or a real one in a desktop browser), and the
// pad under it (web/phone-keys.js) has the key bar and a box; each goes to POST .../keys in order, with the grid
// this phone asked for, so typing takes the size again. A terminal's own answers to Claude Code are never sent. A link
// in its output opens in a page of its own when tapped (web addresses only). A stream that cannot open says so in a
// sentence and is tried again, 5 s later, then longer. After a slash command sent from Plain (web/phone.js SLASH_EVENT
// on the document, with the orb), that orb's view comes into sight and fits, as a tap on Terminal brings it. Words left
// in its box can be read (words) and put back (line), so a reload for a new shell keeps them. In a page this
// is window.AidinalPhoneTerm.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const keys = need('AidinalPhoneKeys', './phone-keys.js');
  if (!keys) throw new Error('The phone\'s terminal needs /web/phone-keys.js, so load it first.');
  // Jump to the newest line (TB decision 3, web/jump.js): without it the terminal works as before.
  const api = build(keys, need('AidinalJump', './jump.js'));
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTerm = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(keys, jump) {
  'use strict';

  const XTERM = Object.freeze({ js: '/x/xterm.js', css: '/x/xterm.css', links: '/x/xterm-links.js' });
  const FONT = 'Consolas, monospace';
  // px; min is the smallest that still reads on a phone; room keeps a little off the edge; phone is the size the
  // terminal is drawn at while this phone holds its size
  const SIZE = Object.freeze({ min: 9, max: 13, start: 9, step: 0.25, room: 0.98, phone: 12 });
  const GRID = Object.freeze({ cols: 80, rows: 24, most: 1000 });
  const HOLD = Object.freeze({ minCols: 20, maxCols: 400, minRows: 6, maxRows: 200 });   // lib/term-size.js GRID
  const ROW_GUESS = 1.35;                  // a row's height for each px of font size, until xterm's screen can be measured (a
                                           // little over, so a first guess never asks for a row the room cannot hold)
  const BAR_PX = 6;                        // the sideways bar's room, when the terminal scrolls sideways
  const FOLLOW_PX = 12;                    // this close to the foot still follows the newest line
  const ASK_MS = 150;                      // a new room is asked for once it settles (the keyboard sliding up)
  const ASK_AGAIN = Object.freeze({ ms: 1000, most: 15000 });   // a size post not heard is asked again, later each time
  const RENEW_MS = 20000;                  // the size held is asked for again this often, well inside its 60 s lease
  const KEYBOARD = 0.8;                    // a visual viewport this much of the window or less: the keyboard is open
  const SCROLLBACK = 2000;
  const RETRY_MS = 5000, RETRY_MOST_MS = 30000;
  const CLOSED = 2;                        // EventSource.CLOSED: the browser will not try again by itself
  const RATIO = Object.freeze({ low: 0.3, high: 1, guess: 0.6, sample: 'MMMMMMMMMM' });
  const THEME = Object.freeze({ background: 'rgba(0,0,0,0)', foreground: '#e6ece8', cursor: 'rgba(0,0,0,0)', cursorAccent: 'rgba(0,0,0,0)', selectionBackground: '#3b5346' });
  const WEB = /^https?:\/\/[^\s<>"']+$/i;
  const SLASH_EVENT = 'aidinal-phone-slash';   // web/phone.js SLASH_EVENT
  const WORDS = Object.freeze({
    opening: 'Opening the terminal.', notRunning: 'Claude Code is not running in this orb.', mainNotRunning: 'The main orb\'s Claude Code has not started yet.',
    ended: 'Claude Code ended in this orb.', mainEnded: 'The main orb\'s Claude Code ended.', gone: 'This orb closed.',
    cannot: 'The terminal cannot be shown right now, so the page tries again by itself.', noXterm: 'The terminal could not load on this phone.',
    label: 'The orb\'s terminal', mainLabel: 'The main orb\'s terminal',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const cell = v => (Number.isInteger(v) && v > 0 && v <= GRID.most ? v : 0);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sameGrid = (a, b) => Boolean(a && b && a.cols === b.cols && a.rows === b.rows);
  const parse = text => { try { const v = JSON.parse(str(text)); return isObj(v) ? v : null; } catch { return null; } };
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  // The person asked for reduced motion: the jump to the newest line goes there at once.
  const stillOf = win => { try { return has(win, 'matchMedia') && win.matchMedia('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; } };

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
   * The grid a phone takes: the columns and rows its room holds at 12 px, within what a terminal may be; null while the
   * room is not known.
   * @param {{width?: number, height?: number, ratio?: number, rowPx?: number}} o
   * @returns {{cols: number, rows: number}|null}
   */
  function gridFor(o) {
    const x = isObj(o) ? o : {};
    if (![x.width, x.height, x.ratio, x.rowPx].every(v => isNum(v) && v > 0) || x.ratio <= RATIO.low || x.ratio >= RATIO.high) return null;
    const cols = Math.floor((x.width * SIZE.room) / (x.ratio * SIZE.phone)), rows = Math.floor(x.height / x.rowPx);
    return { cols: clamp(cols, HOLD.minCols, HOLD.maxCols), rows: clamp(rows, HOLD.minRows, HOLD.maxRows) };
  }

  /** An orb's terminal route, or the main orb's: term (its stream), keys or size. */
  const routeOf = (key, what) => `/api/phone/orb/${encodeURIComponent(str(key))}/${what}`;
  const termUrl = key => routeOf(key, 'term');

  // xterm and its styles once a page, the first time a terminal opens, then its links addon (a page without it still
  // opens a link Claude Code marks as one).
  const loads = new WeakMap();
  const script = (doc, src) => new Promise(resolve => { const el = doc.createElement('script'); el.src = src; el.onload = () => resolve(true); el.onerror = () => resolve(false); doc.head.append(el); });
  function loadXterm(win, doc) {
    if (typeof win.Terminal === 'function') return Promise.resolve(true);
    if (loads.has(win)) return loads.get(win);
    const css = doc.createElement('link');
    css.rel = 'stylesheet'; css.href = XTERM.css;
    doc.head.append(css);
    const loading = script(doc, XTERM.js).then(ok => {
      if (!ok || typeof win.Terminal !== 'function') { loads.delete(win); return false; }
      return script(doc, XTERM.links).then(() => true);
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

  // xterm's own text box takes the phone's keyboard as a terminal does: no autocorrect, capitals or spelling marks.
  function asTerminal(screen) {
    const box = has(screen, 'querySelector') ? screen.querySelector('textarea') : null;
    if (!box) return;
    Object.entries({ autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off' }).forEach(([k, v]) => box.setAttribute(k, v));
  }

  /**
   * Opens a web address from the terminal in a page of its own; nothing else opens, nor an address with a name or
   * password before its host, which would show one site and open another.
   * @param {Window} win
   * @param {string} uri
   * @returns {boolean} whether it opened
   */
  function openLink(win, uri) {
    let u = null;
    try { u = new URL(str(uri)); } catch { return false; }
    if (!WEB.test(str(uri)) || !/^https?:$/.test(u.protocol) || u.username || u.password || !has(win, 'open')) return false;
    win.open(uri, '_blank', 'noopener,noreferrer');
    return true;
  }

  // The box's room inside its padding, in CSS px.
  function roomOf(win, box) {
    const cs = typeof win.getComputedStyle === 'function' ? win.getComputedStyle(box) : null;
    const px = k => (cs ? parseFloat(cs[k]) || 0 : 0);
    return { width: (Number(box.clientWidth) || 0) - px('paddingLeft') - px('paddingRight'), height: (Number(box.clientHeight) || 0) - px('paddingTop') - px('paddingBottom') };
  }

  // One row's height as drawn: xterm's screen over its rows; 0 until it is drawn.
  function drawnRow(screenEl, term) {
    const shown = has(screenEl, 'querySelector') ? screenEl.querySelector('.xterm-screen') : null;
    const h = has(shown, 'getBoundingClientRect') ? shown.getBoundingClientRect().height : 0;
    return h > 0 && cell(term.rows) ? h / term.rows : 0;
  }

  // The visual viewport for the page's layout: its height and top as --vvh and --vvtop, and whether the keyboard is open.
  function viewportVars(win, doc) {
    const vv = isObj(win.visualViewport) ? win.visualViewport : null, root = isObj(doc.documentElement) ? doc.documentElement : null;
    if (!vv || !root || !has(root.style, 'setProperty') || !isNum(vv.height)) return;
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    root.style.setProperty('--vvtop', `${Math.round(Number(vv.offsetTop) || 0)}px`);
    if (isObj(root.dataset)) root.dataset.keyboard = isNum(win.innerHeight) && vv.height < win.innerHeight * KEYBOARD ? 'open' : '';
  }

  // Calls fit when the room may have changed: the phone turned, the keyboard opened (the visual viewport) or the box
  // changed size. Gives the function that stops listening.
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

  // Brought on screen by a tap (Terminal chosen on the home) or by a slash command sent from Plain (asked), the main
  // orb's card scrolls so the whole terminal shows.
  function reveal(win, slot, asked = false) {
    const tapped = asked || (isObj(win.navigator) && isObj(win.navigator.userActivation) && win.navigator.userActivation.isActive === true);
    const card = tapped && has(slot, 'closest') ? slot.closest('.main-card') : null;
    if (has(card, 'scrollIntoView')) card.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }

  /**
   * A terminal view for one orb's sheet or the home: the element to put in its slot, fitted when it goes there.
   * @param {{win: Window, doc: Document, orb: string, main?: boolean, line?: string}} o orb is the orb's id, or 'main';
   *   line: words to put back in its box
   * @returns {{el: HTMLElement, mount: (slot: HTMLElement|null) => void, fit: () => boolean, words: () => string,
   *   busy: () => boolean, stop: () => void}} words: what its box holds; busy: keys are still on their way
   */
  function createTermView(o) {
    if (!isObj(o) || !isObj(o.win) || !isObj(o.doc) || typeof o.doc.createElement !== 'function') throw new Error('The terminal view needs the page it is drawn in.');
    const { win, doc } = o;
    const main = o.main === true;
    const p = parts(doc, main);
    // claim: the grid this phone asked for; wants: Claude Code runs, so the phone takes the size; asked: a claim is on its way
    const v = { term: null, events: null, grid: { cols: GRID.cols, rows: GRID.rows }, shown: { cols: 0, rows: 0 }, follow: true, stopped: false, fails: 0, timer: 0, ratio: 0,
      claim: null, wants: false, asked: false, askTimer: 0, askFails: 0, rowPx: 0, keyError: false, mounted: false, slot: null, slashed: false, renewTimer: 0 };
    const say = text => { p.note.textContent = text; p.note.hidden = !text; };
    const holds = () => sameGrid(v.claim, v.grid);
    const canPost = has(win, 'fetch');
    const sender = canPost ? keys.createSender({ win, url: () => routeOf(o.orb, 'keys'), grid: () => (v.wants && v.claim ? { ...v.claim } : null),
      onError: text => { v.keyError = true; say(text); }, onSent: () => { if (v.keyError) { v.keyError = false; say(''); } } }) : null;
    const type = data => { if (sender && str(data) && !keys.isReport(data)) sender.send(data); };
    const appCursor = () => Boolean(v.term && isObj(v.term.modes) && v.term.modes.applicationCursorKeysMode);
    const pad = keys.createPad({ doc, onKey: id => type(keys.seqOf(id, appCursor())), onLine: words => (sender ? sender.line(words) : Promise.resolve(false)) });
    p.el.append(pad.el);
    if (str(o.line)) pad.input.value = o.line;

    function size(rows) {
      if (v.shown.cols === v.grid.cols && v.shown.rows === rows) return;
      v.shown = { cols: v.grid.cols, rows };
      v.term.resize(v.grid.cols, rows);
    }

    // A room that holds fewer rows than drawn scrolls: it follows the newest line unless the person scrolled up.
    const keepUp = () => { if (v.follow && p.box.scrollHeight > p.box.clientHeight) p.box.scrollTop = p.box.scrollHeight; };

    // The terminal's size for this phone, posted once the room settles; the stream's resize says when it took. A post
    // not heard (no answer, busy, or Covort's own failure) is asked again later; one refused waits for a new room.
    function ask() {
      v.askTimer = 0;
      if (v.stopped || !v.wants || !v.claim || !canPost) return;
      v.asked = true;
      keys.postTo(win, routeOf(o.orb, 'size'), { ...v.claim }).then(r => {
        v.asked = false;
        const unheard = r.status === 0 || r.status === 429 || r.status >= 500;
        v.askFails = unheard ? v.askFails + 1 : 0;
        if (r.status >= 200 && r.status < 300) renew();
        if (!unheard || v.stopped) return;
        v.claim = null;
        v.askTimer = win.setTimeout(() => { v.askTimer = 0; fit(); }, Math.min(ASK_AGAIN.ms * 2 ** (v.askFails - 1), ASK_AGAIN.most));
      });
    }
    // A size the computer took is asked for again RENEW_MS later while the phone still holds it, so its lease on the
    // computer never runs out; each answer that took it waits for the next.
    function renew() {
      if (v.renewTimer || v.stopped) return;
      v.renewTimer = win.setTimeout(() => {
        v.renewTimer = 0;
        if (!v.stopped && v.wants && holds() && !v.asked && !v.askTimer) ask();
      }, RENEW_MS);
    }
    // The grid the room holds now: asked for when the phone holds the size or is asking for it (or never asked yet);
    // while the computer holds it, kept to send with the next keys.
    function want(room) {
      if (!v.wants) return;
      const next = gridFor({ width: room.width, height: room.height, ratio: v.ratio, rowPx: v.rowPx || SIZE.phone * ROW_GUESS });
      if (!next || sameGrid(next, v.claim)) return;
      const post = !v.claim || holds() || v.asked;
      v.claim = next;
      if (post && !v.askTimer) v.askTimer = win.setTimeout(ask, ASK_MS);
    }

    // The phone's own grid at 12 px while it holds the size; else the computer's columns fitted to the width by font
    // size, and its rows or more to fill the room. False while the view is not on the page. A new font size is measured
    // again a frame later, once xterm has drawn it.
    function fit() {
      if (!v.term || v.stopped) return false;
      const room = roomOf(win, p.box);
      if (room.width <= 0) return false;
      v.ratio = v.ratio || ratioOf(doc);
      const was = drawnRow(p.screen, v.term);
      if (was && v.term.options.fontSize === SIZE.phone) v.rowPx = was;   // a row as drawn at 12 px: the room is asked for by it
      want(room);
      const mine = holds();
      const f = mine ? { size: SIZE.phone, scroll: false } : fontFor({ width: room.width, cols: v.grid.cols, ratio: v.ratio });
      const changed = v.term.options.fontSize !== f.size;
      if (changed) v.term.options.fontSize = f.size;
      p.el.classList.toggle('scrolls', f.scroll);
      const drawn = changed ? 0 : was;
      size(mine ? v.grid.rows : rowsFor({ height: room.height - (f.scroll ? BAR_PX : 0), rowPx: drawn || f.size * ROW_GUESS, rows: v.grid.rows }));
      keepUp();
      if (changed && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => fit());
      return true;
    }

    function setGrid(cols, rows) {
      v.grid = cell(cols) && cell(rows) ? { cols, rows } : { cols: GRID.cols, rows: GRID.rows };
      if (!fit()) size(v.grid.rows);
    }
    // Claude Code runs (or not) from now: running, the phone asks for the size afresh, as it does when it opens.
    const runs = on => { v.wants = on; v.claim = null; };

    const HANDLERS = {
      replay: x => {
        v.fails = 0; v.term.reset(); v.shown = { cols: 0, rows: 0 };
        runs(x.running === true);
        setGrid(x.cols, x.rows);
        if (str(x.data)) v.term.write(x.data);
        keepUp();
        say(x.running === true ? '' : main ? WORDS.mainNotRunning : WORDS.notRunning);
      },
      data: x => { if (str(x.d)) { v.term.write(x.d); keepUp(); } },
      started: () => { v.term.reset(); say(''); runs(true); fit(); },
      exit: () => { runs(false); say(main ? WORDS.mainEnded : WORDS.ended); },
      resize: x => { if (cell(x.cols) && cell(x.rows)) setGrid(x.cols, x.rows); },
      gone: () => { runs(false); say(WORDS.gone); if (v.events) v.events.close(); },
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
      v.term = new win.Terminal({ fontFamily: FONT, fontSize: SIZE.start, lineHeight: 1.12, cols: v.grid.cols, rows: v.grid.rows, scrollback: SCROLLBACK,
        cursorBlink: false, cursorInactiveStyle: 'none', allowTransparency: true, theme: { ...THEME },
        linkHandler: { activate: (e, uri) => openLink(win, uri), allowNonHttpProtocols: false } });
      v.shown = { ...v.grid };
      v.term.open(p.screen);
      // its Jump to the newest line, at the foot of the box that scrolls it; a tap follows the newest line again
      v.jump = jump ? jump.mountTermJump({ term: v.term, host: p.box, box: p.box, doc, win, where: 'in', still: () => stillOf(win), onJump: () => { v.follow = true; } }) : null;
      asTerminal(p.screen);
      if (has(v.term, 'onData')) v.term.onData(type);
      const links = isObj(win.WebLinksAddon) && typeof win.WebLinksAddon.WebLinksAddon === 'function' ? win.WebLinksAddon.WebLinksAddon : null;
      if (links && has(v.term, 'loadAddon')) v.term.loadAddon(new links((e, uri) => openLink(win, uri)));
      fit();
      connect();
    }

    if (has(p.box, 'addEventListener')) p.box.addEventListener('scroll', () => { v.follow = p.box.scrollTop + p.box.clientHeight >= p.box.scrollHeight - FOLLOW_PX; }, { passive: true });
    // Heard before the view is on the page (its part waited under a field being typed in), it comes into sight once it is.
    const onSlash = e => {
      if (v.stopped || !isObj(e) || !isObj(e.detail) || e.detail.orb !== o.orb) return;
      if (!v.slot) { v.slashed = true; return; }
      reveal(win, v.slot, true);
      fit();
    };
    if (has(doc, 'addEventListener')) doc.addEventListener(SLASH_EVENT, onSlash);
    const unwatch = watchRoom(win, doc, p.box, fit);
    loadXterm(win, doc).then(start, () => start(false));
    return {
      el: p.el,
      mount(slot) {
        if (v.stopped || !isObj(slot) || typeof slot.append !== 'function') return;
        // Moved to the new slot, the field typed in keeps the focus, so a phone's keyboard stays up.
        const had = has(p.el, 'contains') && isObj(doc.activeElement) && p.el.contains(doc.activeElement) ? doc.activeElement : null;
        if (p.el.parentNode !== slot) slot.append(p.el);
        v.slot = slot;
        if (had && has(had, 'focus') && doc.activeElement !== had) had.focus({ preventScroll: true });
        if (!v.mounted) { v.mounted = true; reveal(win, slot, v.slashed); }
        fit();
      },
      fit,
      words: () => str(pad.input && pad.input.value),
      busy: () => Boolean(sender && sender.busy()),
      stop() {
        if (v.stopped) return;
        v.stopped = true;
        if (v.timer) win.clearTimeout(v.timer);
        if (v.askTimer) win.clearTimeout(v.askTimer);
        if (v.renewTimer) win.clearTimeout(v.renewTimer);
        if (v.events) v.events.close();
        if (sender) sender.stop();
        if (v.jump) v.jump.stop();
        if (v.claim && canPost) keys.leave(win, routeOf(o.orb, 'size'));
        if (v.term) v.term.dispose();
        p.el.remove();
        unwatch();
        if (has(doc, 'removeEventListener')) doc.removeEventListener(SLASH_EVENT, onSlash);
      },
    };
  }
  return Object.freeze({ fontFor, rowsFor, gridFor, termUrl, routeOf, openLink, createTermView, WORDS, SIZE, SLASH_EVENT });
}));
