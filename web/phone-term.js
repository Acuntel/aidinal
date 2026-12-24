// The phone's Terminal tab: an orb's real terminal (MT.md MO7, PT decisions 1 to 3, PX decision 4), for your own orbs and the main orb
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
// You type straight into it, as into a terminal (PX decision 4): a tap opens the phone's keyboard on xterm's own text
// box (no capitals, autocorrect or spelling marks, its Return marked send) and each key goes into Claude Code's own
// input line, slash commands and Return included; web/phone-keys.js createTyping keeps the box a mirror of the line, so
// the predictive bar and an IME commit their words once (shown at the cursor while they are being made) and a
// Backspace in an empty box still deletes. A round microphone floats at the terminal's bottom right, in room the
// terminal keeps clear at its foot (web/phone-voice.js draws and records it on the hidden box marked data-voice): its
// words go in as one bracketed paste with no Enter, to be put right and sent with Return. While the orb waits for a key
// or a picker (the stream's wait event) exactly the keys a picker needs, up, down, Enter and Esc, show at the left of
// that same room; nothing else ever shows a key bar. Everything typed goes to POST .../keys in order, with the grid
// this phone asked for, so typing takes the size again and follows the newest line. A terminal's own answers to Claude
// Code are never sent. A link in its output opens in a page of its own when tapped (web addresses only). A stream that
// cannot open says so in a sentence and is tried again, 5 s later, then longer. After a slash command sent from Plain
// (web/phone.js SLASH_EVENT on the document, with the orb), that orb's view comes into sight and fits, as a tap on
// Terminal brings it. Words kept from an older page's terminal box (line) go back into Claude Code's input line, as a
// paste with no Enter, once it runs. In a page this is window.AidinalPhoneTerm.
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
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);   // what the stream says an orb waits for that only a key answers
  const CONTROLS = 'button, a, .jump-bar';   // a tap on one of these in the terminal's box is its own, never the keyboard's
  const LINK_TAP_MS = 800;                   // a tap this soon after a link in the output opened was that link's
  // xterm's text box takes the phone's keyboard as a terminal does: no autocorrect, capitals or spelling marks; Return sends.
  const AS_TERMINAL = Object.freeze({ autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'send' });
  const WORDS = Object.freeze({
    opening: 'Opening the terminal.', notRunning: 'Claude Code is not running in this orb.', mainNotRunning: 'The main orb\'s Claude Code has not started yet.',
    ended: 'Claude Code ended in this orb.', mainEnded: 'The main orb\'s Claude Code ended.', gone: 'This orb closed.',
    cannot: 'The terminal cannot be shown right now, so the page tries again by itself.', noXterm: 'The terminal could not load on this phone.',
    label: 'The orb\'s terminal', mainLabel: 'The main orb\'s terminal', voice: 'Words for the terminal',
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

  // The microphone's box: hidden, never focused, marked data-voice, so web/phone-voice.js puts its mic, Stop and
  // recording pill beside it and its words into it; the view sends them on as a paste.
  function voiceBox(doc, orb) {
    const wrap = doc.createElement('div'), box = doc.createElement('textarea');
    wrap.className = 'term-voice';
    box.className = 'term-voice-box vh';
    box.id = `term-voice-${str(orb).replace(/[^A-Za-z0-9_-]/g, '')}`;
    Object.entries({ 'data-voice': 'term', tabindex: '-1', 'aria-hidden': 'true', rows: '1', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off',
      spellcheck: 'false', 'aria-label': WORDS.voice }).forEach(([k, v]) => box.setAttribute(k, v));
    wrap.append(box);
    return { wrap, box };
  }

  // The view: the terminal's frame holding its box (which scrolls) and, in the room the box keeps clear at its foot, the
  // dock: the picker keys at its left, the microphone at its right. Its note goes under the frame.
  function parts(doc, o, pick) {
    const el = doc.createElement('div'), frame = doc.createElement('div'), box = doc.createElement('div'), screen = doc.createElement('div');
    const dock = doc.createElement('div'), note = doc.createElement('p'), voice = voiceBox(doc, o.orb);
    el.className = 'term-view'; frame.className = 'term-frame'; box.className = 'term-box'; screen.className = 'term-screen'; dock.className = 'term-dock'; note.className = 'term-note';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', o.main === true ? WORDS.mainLabel : WORDS.label);
    box.tabIndex = 0;
    note.setAttribute('role', 'status');
    note.textContent = WORDS.opening;
    box.append(screen);
    dock.append(pick.el, voice.wrap);
    frame.append(box, dock);
    el.append(frame, note);
    return { el, frame, box, screen, dock, note, voice: voice.box };
  }

  function asTerminal(area) {
    if (has(area, 'setAttribute')) Object.entries(AS_TERMINAL).forEach(([k, v]) => area.setAttribute(k, v));
  }

  // An IME's words while they are being made, at the cursor where xterm keeps its text box, in xterm's own composition
  // view; '' hides it.
  function composeAt(screenEl, term, text) {
    const view = has(screenEl, 'querySelector') ? screenEl.querySelector('.composition-view') : null;
    const area = has(screenEl, 'querySelector') ? screenEl.querySelector('textarea') : null;
    if (!view || !isObj(view.style)) return;
    view.textContent = text;
    view.classList.toggle('active', Boolean(text));
    if (!text || !area || !isObj(area.style)) return;
    const row = drawnRow(screenEl, term);
    Object.assign(view.style, { left: area.style.left, top: area.style.top, fontFamily: FONT, fontSize: `${term.options.fontSize}px`,
      ...(row ? { height: `${row}px`, lineHeight: `${row}px` } : {}) });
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
   *   line: words an older page's terminal box held, put into Claude Code's input line once it runs
   * @returns {{el: HTMLElement, mount: (slot: HTMLElement|null) => void, fit: () => boolean, words: () => string,
   *   busy: () => boolean, waits: () => string, stop: () => void}} words: always '', as what is typed is in Claude Code's own
   *   line already; busy: keys are still on their way; waits: what the orb waits for that only a key answers, or ''
   */
  function createTermView(o) {
    if (!isObj(o) || !isObj(o.win) || !isObj(o.doc) || typeof o.doc.createElement !== 'function') throw new Error('The terminal view needs the page it is drawn in.');
    const { win, doc } = o;
    const main = o.main === true;
    // claim: the grid this phone asked for; wants: Claude Code runs, so the phone takes the size; asked: a claim is on its
    // way; wait: what the orb waits for that only a key answers; line: words to put back once Claude Code runs
    const v = { term: null, events: null, grid: { cols: GRID.cols, rows: GRID.rows }, shown: { cols: 0, rows: 0 }, follow: true, stopped: false, fails: 0, timer: 0, ratio: 0,
      claim: null, wants: false, asked: false, askTimer: 0, askFails: 0, rowPx: 0, keyError: false, mounted: false, slot: null, slashed: false, renewTimer: 0,
      typing: null, wait: '', line: str(o.line), linkAt: 0 };
    const appCursor = () => Boolean(v.term && isObj(v.term.modes) && v.term.modes.applicationCursorKeysMode);
    const pick = keys.createPicker({ doc, onKey: id => { if (v.typing) v.typing.reset(); type(keys.seqOf(id, appCursor())); } });
    const p = parts(doc, o, pick);
    const say = text => { p.note.textContent = text; p.note.hidden = !text; };
    const holds = () => sameGrid(v.claim, v.grid);
    const canPost = has(win, 'fetch');
    const sender = canPost ? keys.createSender({ win, url: () => routeOf(o.orb, 'keys'), grid: () => (v.wants && v.claim ? { ...v.claim } : null),
      onError: text => { v.keyError = true; say(text); if (v.typing) v.typing.reset(); }, onSent: () => { if (v.keyError) { v.keyError = false; say(''); } } }) : null;
    // Keys typed go to Claude Code, and the view follows the newest line again, so its input line is in sight.
    function type(data) {
      if (!sender || !str(data) || keys.isReport(data)) return;
      sender.send(data);
      v.follow = true;
      keepUp();
    }
    // The microphone's words: one paste with no Enter, the box emptied for the next recording.
    const paste = words => { const d = keys.pasteOf(words); if (d) { if (v.typing) v.typing.reset(); type(d); } };
    const onVoice = () => { const words = str(p.voice.value); p.voice.value = ''; paste(words); };
    // Only a key answers what the orb waits for: the picker keys show; anything else hides them.
    const setWait = w => { v.wait = KEY_WAITS.includes(w) ? w : ''; pick.show(Boolean(v.wait)); p.el.classList.toggle('waits', Boolean(v.wait)); };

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
        setWait('');
        if (v.typing) v.typing.reset();
        setGrid(x.cols, x.rows);
        if (str(x.data)) v.term.write(x.data);
        keepUp();
        say(x.running === true ? '' : main ? WORDS.mainNotRunning : WORDS.notRunning);
        if (x.running === true && v.line) { paste(v.line); v.line = ''; }
      },
      data: x => { if (str(x.d)) { v.term.write(x.d); keepUp(); } },
      started: () => { v.term.reset(); say(''); runs(true); setWait(''); if (v.typing) v.typing.reset(); fit(); },
      exit: () => { runs(false); setWait(''); if (v.typing) v.typing.reset(); say(main ? WORDS.mainEnded : WORDS.ended); },
      resize: x => { if (cell(x.cols) && cell(x.rows)) setGrid(x.cols, x.rows); },
      gone: () => { runs(false); setWait(''); say(WORDS.gone); if (v.events) v.events.close(); },
      wait: x => setWait(str(x.wait)),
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

    // A link in the output opens in a page of its own; the tap that opened it is noted, so it opens no keyboard.
    function follow(uri) { v.linkAt = Date.now(); return openLink(win, uri); }
    function ownTap(e) {
      const t = isObj(e) ? e.target : null;
      return Boolean(t && has(t, 'closest') && t.closest(CONTROLS)) || Date.now() - v.linkAt < LINK_TAP_MS;
    }

    function start(ok) {
      if (v.stopped) return;
      if (!ok) { say(WORDS.noXterm); return; }
      v.term = new win.Terminal({ fontFamily: FONT, fontSize: SIZE.start, lineHeight: 1.12, cols: v.grid.cols, rows: v.grid.rows, scrollback: SCROLLBACK,
        cursorBlink: false, cursorInactiveStyle: 'none', allowTransparency: true, theme: { ...THEME },
        linkHandler: { activate: (e, uri) => follow(uri), allowNonHttpProtocols: false } });
      v.shown = { ...v.grid };
      v.term.open(p.screen);
      // its Jump to the newest line, at the foot of the box that scrolls it; a tap follows the newest line again
      v.jump = jump ? jump.mountTermJump({ term: v.term, host: p.box, box: p.box, doc, win, where: 'in', still: () => stillOf(win), onJump: () => { v.follow = true; } }) : null;
      const area = has(p.screen, 'querySelector') ? p.screen.querySelector('textarea') : null;
      asTerminal(area);
      if (area && has(p.screen, 'addEventListener')) v.typing = keys.createTyping({ host: p.screen, area, send: type, onCompose: text => composeAt(p.screen, v.term, text) });
      if (has(v.term, 'onData')) v.term.onData(type);
      const links = isObj(win.WebLinksAddon) && typeof win.WebLinksAddon.WebLinksAddon === 'function' ? win.WebLinksAddon.WebLinksAddon : null;
      if (links && has(v.term, 'loadAddon')) v.term.loadAddon(new links((e, uri) => follow(uri)));
      fit();
      connect();
    }

    if (has(p.box, 'addEventListener')) p.box.addEventListener('scroll', () => { v.follow = p.box.scrollTop + p.box.clientHeight >= p.box.scrollHeight - FOLLOW_PX; }, { passive: true });
    // A tap on the terminal opens the phone's keyboard on it, unless the tap ended a selection, pressed Jump to the newest
    // line (in the same box) or opened a link: the person is reading, and the keyboard would cover half of it.
    if (has(p.box, 'addEventListener')) p.box.addEventListener('click', e => { if (!ownTap(e) && v.term && !v.stopped && !(has(v.term, 'hasSelection') && v.term.hasSelection())) v.term.focus(); });
    if (has(p.voice, 'addEventListener')) p.voice.addEventListener('input', onVoice);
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
      words: () => '',
      busy: () => Boolean(sender && sender.busy()),
      waits: () => v.wait,
      stop() {
        if (v.stopped) return;
        v.stopped = true;
        if (v.timer) win.clearTimeout(v.timer);
        if (v.askTimer) win.clearTimeout(v.askTimer);
        if (v.renewTimer) win.clearTimeout(v.renewTimer);
        if (v.events) v.events.close();
        if (sender) sender.stop();
        if (v.typing) v.typing.stop();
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
