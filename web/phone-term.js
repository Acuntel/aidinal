// The phone's Terminal tab: an orb's real terminal (MT.md MO7, PT decisions 1 to 3, PX decision 4, PY decisions 2 to 7),
// for your own orbs and the main orb (a teammate's shows Plain only and never gets here). xterm is the computer's own copy,
// served at /x/xterm.js and /x/xterm.css with its links addon at /x/xterm-links.js, loaded only when a terminal first
// opens, since it is large. The view takes the orb's terminal stream (/api/phone/orb/<id or main>/term): the replay of its
// last output, then each piece, a start that empties it, an exit, a new size and an orb that closed.
// You see the whole terminal: while the view is on screen and Claude Code runs, the phone takes the terminal's size, the
// columns and rows that fit its box at 12 px (POST .../size, lib/term-size.js), so Claude Code draws at the phone's own
// width and its prompt and status line are always in view; the computer takes its size back when it is used again, and
// gets it back when the view stops (the tab changes, the page hides) or its stream closes. The computer's hold for a
// phone is a lease of a minute (lib/term-size.js), so while the phone holds the size its view asks for it again every
// 20 s. While the computer holds another size, that grid is drawn fitted to the width by font size, down to 9 px, with
// sideways scroll only past that, and as many rows as the room holds. It fits again when the phone turns, the keyboard
// opens (the visual viewport, whose height and top go to the page as --vvh and --vvtop, through web/phone-viewport.js
// when the page has it) or its box changes size.
// The Terminal tab is only the terminal (PY decision 2): nothing over or under it but its own frame; inside the frame, on
// its bottom line at the right, a + for photos and files (web/phone-attach.js owns its taps and tells the view what to
// say under the terminal with the aidinal-attach event) and the round microphone (web/phone-voice.js draws and records it
// on the hidden box marked data-voice; its words go in as one bracketed paste with no Enter). Over xterm's rows lies the
// terminal's own text (web/phone-term-text.js): highlighted and copied like normal, with Copy all in the dock while a
// selection is open, scrolled by finger with Jump to the newest line (web/jump.js) at the box's bottom right, its links
// opened in a page of their own (web addresses only). On a touch screen (PZ) a tap puts the focus in Covort's own typing
// line (web/phone-term-field.js), laid over Claude Code's input line with iOS's own caret and selection; its words stay
// on the phone until Return. A paired computer types straight into xterm's own text box (PX decision 4), mirrored into
// Claude Code's line by web/phone-keys.js createTyping, with a blinking mint caret and Paste offered on a second tap.
// While the orb waits for a key, a picker or a sign-in (the stream's wait event), the answer is a tap in the terminal
// itself (PY decision 3, web/phone-term-pick.js): a tap on a choice picks it, a tap on its Esc line or a swipe right
// closes it (one answer a picker: a second tap before Claude Code draws the next screen sends nothing), and the first
// three waits say so under the terminal; only a wait whose picker cannot be read from the screen shows the row of up,
// down, Enter and Esc at the terminal's foot, for that wait alone. Words said during a wait go in once it ends.
// Everything typed goes to POST .../keys in order, with the grid this phone asked for, so typing takes the size again
// and follows the newest line. A terminal's own answers to Claude Code are never sent. A stream that cannot open says
// so in a sentence and is tried again, 5 s later, then longer. After a slash command sent from Plain (web/phone.js
// SLASH_EVENT on the document, with the orb), that orb's view comes into sight and fits, as a tap on Terminal brings
// it. Words kept from an older page's terminal box (line) and the microphone's words go into Covort's own line on a
// touch screen; else into Claude Code's input line, as a paste with no Enter, once it runs and the computer has said
// no key wait is up. A press in the dock never moves the focus (PZ decision 14). Each PY and PZ module is optional:
// without one the terminal works as before. In a page this is window.AidinalPhoneTerm.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const keys = need('AidinalPhoneKeys', './phone-keys.js');
  if (!keys) throw new Error('The phone\'s terminal needs /web/phone-keys.js, so load it first.');
  // Jump to the newest line (TB decision 3, web/jump.js) and the PY modules (the text layer, the picker read from the
  // screen, the look): without one the terminal works as before.
  const api = build(keys, need('AidinalJump', './jump.js'), { text: need('AidinalPhoneTermText', './phone-term-text.js'),
    pick: need('AidinalPhoneTermPick', './phone-term-pick.js'), look: need('AidinalPhoneTermLook', './phone-term-look.js'),
    field: need('AidinalPhoneTermField', './phone-term-field.js') });
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTerm = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(keys, jump, py) {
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
  // A program that shows its cursor gets xterm's own blinking mint bar (PY decision 4); Claude Code hides it, and the
  // text layer draws the caret instead.
  const THEME = Object.freeze({ background: 'rgba(0,0,0,0)', foreground: '#e6ece8', cursor: '#c2efd0', cursorAccent: '#060a09', selectionBackground: '#3b5346' });
  const CURSOR = Object.freeze({ cursorStyle: 'bar', cursorWidth: 2, cursorBlink: true, cursorInactiveStyle: 'none' });
  const PICK_GRACE_MS = 300;               // a key wait whose picker is not on screen this long after it began shows the keys
  const WAIT_TOLD_MS = 300;                // after a replay or a start the computer says a key wait at once, and nothing
                                           // when none is up: held words go in this long after one with no wait said
  const ANSWERED_MS = 2000;                // a choice or Esc sent waits this long at most for its picker to change before
                                           // the next tap or swipe counts
  const COPIED_MS = 2000;                  // how long "Copied the whole terminal." stays
  const SELECT_LINGER_MS = 350;            // Copy all stays this long after a selection closes, so the tap that closed it lands
  const ATTACH_EVENT = 'aidinal-attach';   // web/phone-attach.js tells the view what to say under the terminal
  const PLUS = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" '
    + 'stroke-width="1.6" stroke-linecap="round"/></svg>';
  const WEB = /^https?:\/\/[^\s<>"']+$/i;
  const SLASH_EVENT = 'aidinal-phone-slash';   // web/phone.js SLASH_EVENT
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);   // what the stream says an orb waits for that only a key answers
  const CONTROLS = 'button, a, .jump-bar, .term-field';   // a tap on one of these in the terminal's box is its own, never the keyboard's
  const LINK_TAP_MS = 800;                   // a tap this soon after a link in the output opened was that link's
  // xterm's text box takes the phone's keyboard as a terminal does: no autocorrect, capitals or spelling marks; Return sends.
  const AS_TERMINAL = Object.freeze({ autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off', enterkeyhint: 'send' });
  const WORDS = Object.freeze({
    opening: 'Opening the terminal.', notRunning: 'Claude Code is not running in this orb.', mainNotRunning: 'The main orb\'s Claude Code has not started yet.',
    ended: 'Claude Code ended in this orb.', mainEnded: 'The main orb\'s Claude Code ended.', gone: 'This orb closed.',
    cannot: 'The terminal cannot be shown right now, so the page tries again by itself.', noXterm: 'The terminal could not load on this phone.',
    label: 'The orb\'s terminal', mainLabel: 'The main orb\'s terminal', voice: 'Words for the terminal',
    attach: 'Add a photo or file to the terminal', copyAll: 'Copy all', copied: 'Copied the whole terminal.', tapCopy: 'Tap Copy to copy the whole terminal.',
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
  // A touch screen (PZ decision 11): typing goes into Covort's own line; a paired computer's mouse keeps xterm's.
  const coarseOf = win => { try { return has(win, 'matchMedia') && win.matchMedia('(pointer: coarse)').matches === true; } catch { return false; } };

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

  // The dock's buttons: the + (web/phone-attach.js owns its taps) and Copy all, shown while a selection is open. A press
  // on either never takes the focus, so a phone's keyboard does not flicker.
  function dockButton(doc, cls, label) {
    const b = doc.createElement('button');
    b.setAttribute('type', 'button');
    b.className = cls;
    if (has(b, 'addEventListener')) ['pointerdown', 'mousedown'].forEach(n => b.addEventListener(n, e => { if (has(e, 'preventDefault')) e.preventDefault(); }));
    if (label) b.setAttribute('aria-label', label);
    return b;
  }

  // The view: the terminal's frame holding its box (which scrolls) and, in the room the box keeps clear at its foot, the
  // dock at its right: the +, Copy all and the microphone; the picker keys, kept for a wait whose picker cannot be read,
  // over the same line. Its note goes under the frame.
  function parts(doc, o, pick) {
    const el = doc.createElement('div'), frame = doc.createElement('div'), box = doc.createElement('div'), screen = doc.createElement('div');
    const dock = doc.createElement('div'), note = doc.createElement('p'), voice = voiceBox(doc, o.orb);
    const attach = dockButton(doc, 'term-attach', WORDS.attach), copy = dockButton(doc, 'term-copy', '');
    el.className = 'term-view'; frame.className = 'term-frame'; box.className = 'term-box'; screen.className = 'term-screen'; dock.className = 'term-dock'; note.className = 'term-note';
    Object.entries({ 'data-attach': '', 'data-attach-into': 'term', 'data-orb': str(o.orb) }).forEach(([k, v]) => attach.setAttribute(k, v));
    attach.innerHTML = PLUS;
    copy.textContent = WORDS.copyAll;
    copy.hidden = true;                    // shown only while a selection is open
    if (!py.look) attach.hidden = true;    // a page without the terminal's look keeps the + out of sight, unstyled
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', o.main === true ? WORDS.mainLabel : WORDS.label);
    box.tabIndex = 0;
    note.setAttribute('role', 'status');
    note.textContent = WORDS.opening;
    box.append(screen);
    dock.append(attach, copy, voice.wrap);
    frame.append(box, dock, pick.el);
    el.append(frame, note);
    return { el, frame, box, screen, dock, note, attach, copy, voice: voice.box };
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
  // web/phone-viewport.js is the page's one writer when it is there (PY decision 10); without it the view writes them.
  function viewportVars(win, doc) {
    const shared = isObj(win.AidinalPhoneViewport) && has(win.AidinalPhoneViewport, 'update') ? win.AidinalPhoneViewport : null;
    if (shared) { shared.update(); return; }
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

  // A selection open anywhere on the page, read when a touch starts (the tap that ends one must not open the keyboard).
  const pageSelected = win => { const sel = has(win, 'getSelection') ? win.getSelection() : null; return Boolean(sel && sel.rangeCount > 0 && !sel.isCollapsed); };
  const nowOf = win => (isObj(win.performance) && has(win.performance, 'now') ? win.performance.now() : Date.now());
  const later = (win, fn) => (has(win, 'requestAnimationFrame') ? win.requestAnimationFrame(fn) : (fn(), 0));
  const storageOf = win => { try { return isObj(win.localStorage) ? win.localStorage : null; } catch { return null; } };
  // A tap on a link or a button inside the box (Jump to the newest line) is that control's, never the keyboard's.
  const onControl = e => Boolean(isObj(e) && has(e.target, 'closest') && e.target.closest(CONTROLS));

  /**
   * A terminal view for one orb's sheet or the home: the element to put in its slot, fitted when it goes there.
   * @param {{win: Window, doc: Document, orb: string, main?: boolean, line?: string}} o orb is the orb's id, or 'main';
   *   line: words an older page's terminal box held, put into Claude Code's input line once it runs and no key wait is up
   * @returns {{el: HTMLElement, mount: (slot: HTMLElement|null) => void, fit: () => boolean, words: () => string,
   *   busy: () => boolean, waits: () => string, stop: () => void}} words: words held that have not gone in yet (said during
   *   a key wait, or kept from an older page; '' otherwise, as what is typed is in Claude Code's own line already); busy:
   *   keys are still on their way; waits: what the orb waits for that only a key answers, or ''
   */
  function createTermView(o) {
    if (!isObj(o) || !isObj(o.win) || !isObj(o.doc) || typeof o.doc.createElement !== 'function') throw new Error('The terminal view needs the page it is drawn in.');
    const { win, doc } = o;
    const main = o.main === true;
    // claim: the grid this phone asked for; wants: Claude Code runs, so the phone takes the size; asked: a claim is on its
    // way; wait: what the orb waits for that only a key answers; told: the computer has said what the terminal waits for
    // since it last emptied (a wait event, or WAIT_TOLD_MS with none); text: the text layer over xterm's rows; selecting: a
    // selection is open in it; graced: a key wait has had time to draw its picker; answered: the face of the picker a choice
    // or Esc was sent to, until it changes; held: words not yet in Claude Code's line (said during a key wait or before the
    // computer said, or kept from an older page's box); linkAt: when a link in the output last opened, so the tap that
    // opened it opens no keyboard
    const v = { term: null, events: null, grid: { cols: GRID.cols, rows: GRID.rows }, shown: { cols: 0, rows: 0 }, follow: true, stopped: false, fails: 0, timer: 0, ratio: 0,
      claim: null, wants: false, asked: false, askTimer: 0, askFails: 0, rowPx: 0, keyError: false, mounted: false, slot: null, slashed: false, renewTimer: 0,
      typing: null, wait: '', told: false, toldTimer: 0, text: null, selecting: false, graced: false, hinted: false, waitTimer: 0, judging: 0,
      unselect: 0, noteTimer: 0, downSelected: false, swipe: null, answered: null, answerTimer: 0, held: str(o.line), linkAt: 0, field: null, fieldLine: '', sent: null };
    const appCursor = () => Boolean(v.term && isObj(v.term.modes) && v.term.modes.applicationCursorKeysMode);
    const pick = keys.createPicker({ doc, onKey: id => press(keys.seqOf(id, appCursor())) });
    const p = parts(doc, o, pick);
    if (py.look) py.look.style(doc);
    const clear = k => { if (v[k]) { win.clearTimeout(v[k]); v[k] = 0; } };
    const say = text => { clear('noteTimer'); p.note.textContent = text; p.note.hidden = !text; };
    const unsay = text => { if (text && p.note.textContent === text) say(''); };
    const sayFor = (text, ms) => { say(text); v.noteTimer = win.setTimeout(() => { v.noteTimer = 0; unsay(text); }, ms); };
    const holds = () => sameGrid(v.claim, v.grid);
    const canPost = has(win, 'fetch');
    const sender = canPost ? keys.createSender({ win, url: () => routeOf(o.orb, 'keys'), grid: () => (v.wants && v.claim ? { ...v.claim } : null),
      onError: text => { v.keyError = true; say(text); if (v.typing) v.typing.reset(); }, onSent: () => { if (v.keyError) { v.keyError = false; say(''); } } }) : null;
    // Keys typed go to Claude Code, and the view follows the newest line again, so its input line is in sight; quiet
    // ones (the microphone's words, words kept) leave the view where it was (PZ decision 14d).
    function type(data, quiet = false) {
      if (!sender || !str(data) || keys.isReport(data)) return;
      sender.send(data);
      if (quiet) return;
      v.follow = true;
      if (v.text) { v.text.caret.key(); v.text.scrollToBottom(); }
      keepUp();
    }
    // Keys the view sends itself (a picked choice, Esc, the picker row): Claude Code's line changed some other way.
    const press = (data, quiet) => { if (v.typing) v.typing.reset(); type(data, quiet); };
    // The microphone's words, and a paste offered on a second tap: one paste with no Enter.
    const paste = (words, quiet) => { const d = keys.pasteOf(words); if (d) press(d, quiet); };
    // Held words go into Covort's own line once no key wait is up; without it, into Claude Code's line only while it
    // runs, nothing waits for a key and the computer has said so.
    function flush() {
      if (v.field ? v.wait : !v.told || !v.wants || v.wait) return;
      const words = v.held;
      v.held = '';
      if (!words) return;
      if (v.field) v.field.insert(words); else paste(words, true);
    }
    // Said during a key wait, or before the computer said whether one is up, they wait their turn behind any words held
    // already, so they never land in a picker.
    const onVoice = () => {
      const words = str(p.voice.value);
      p.voice.value = '';
      if (!words.trim()) return;
      if (!v.field && v.told && !v.wait && !v.held) { paste(words, true); return; }
      v.held = v.held ? `${v.held} ${words}` : words;
      flush();
    };
    const textArea = () => (has(p.screen, 'querySelector') ? p.screen.querySelector('textarea') : null);
    // xterm's text box has the focus (on a phone: its keyboard is up). Read from the page, as a page without the focus
    // of its window moves the focus without saying so.
    const focused = () => { if (v.field) return v.field.focused(); const a = textArea(); return Boolean(a) && doc.activeElement === a; };
    // The caret shows while you type in the terminal: its text box focused, no key wait up and no selection open. With
    // Covort's own line, iOS draws the only caret.
    const caret = () => { if (v.text) v.text.caret.show(!v.field && focused() && !v.wait && !v.selecting); };

    // The screen's visible rows, read through web/phone-term-pick.js with fn (pickerOf or faceOf); null with no module,
    // no terminal, or a read that failed.
    function readScreen(fn) {
      if (!py.pick || !has(py.pick, fn) || !v.term || !isObj(v.term.buffer) || !isObj(v.term.buffer.active)) return null;
      try {
        const b = v.term.buffer.active;
        return py.pick[fn](Array.from({ length: v.term.rows }, (_, r) => py.pick.rowOf(b.getLine(b.baseY + r))));
      } catch { return null; }
    }
    const readPicker = () => readScreen('pickerOf');
    // One answer a picker: once a choice or Esc is sent, further ones wait until the picker on screen is another (or gone),
    // the wait changes, or 2 s pass, so a double tap or a retry on a slow link never confirms a choice nobody picked.
    function answered() {
      clear('answerTimer');
      v.answered = { face: str(readScreen('faceOf')) };
      v.answerTimer = win.setTimeout(unanswered, ANSWERED_MS);
    }
    function unanswered() { clear('answerTimer'); v.answered = null; }
    // A key wait whose picker is read is answered in the terminal (the first three say how); one that cannot be read
    // shows the picker keys once it has had a moment to draw, for that wait alone.
    function judgeWait() {
      v.judging = 0;
      if (v.answered && str(readScreen('faceOf')) !== v.answered.face) unanswered();
      const read = Boolean(v.wait && readPicker());
      if (read && !v.hinted) { v.hinted = true; if (py.pick.hint(storageOf(win))) say(py.pick.WORDS.hint); }
      pick.show(Boolean(v.wait) && !read && v.graced);
    }
    function setWait(w) {
      const next = KEY_WAITS.includes(w) ? w : '';
      if (next === v.wait) return;
      v.wait = next;
      p.el.classList.toggle('waits', Boolean(next));
      clear('waitTimer');
      unanswered();
      v.graced = false;
      if (next) v.waitTimer = win.setTimeout(() => { v.waitTimer = 0; v.graced = true; judgeWait(); }, PICK_GRACE_MS);
      else { v.hinted = false; if (py.pick) unsay(py.pick.WORDS.hint); }
      if (v.field) { v.field.setWait(next); flush(); }
      judgeWait();
      caret();
    }
    // The computer said what the terminal waits for: words said during a wait go in once it ends, while Claude Code still
    // runs; else the view keeps them. Covort's own line hears it too, so an Enter it held goes once no wait is up; a view
    // stopped while that line sends tells only the line.
    function told(w) {
      clear('toldTimer');
      v.told = true;
      if (!v.stopped) { setWait(w); flush(); } else if (v.field) v.field.setWait(w);
      if (v.field) v.field.told();
    }
    // What the terminal waits for is unknown (a stream that broke, or one that emptied) until the computer says; after a
    // replay or a start (timed) a quiet of WAIT_TOLD_MS says none is up.
    function unknown(timed) {
      clear('toldTimer');
      v.told = false;
      if (timed) v.toldTimer = win.setTimeout(() => told(''), WAIT_TOLD_MS);
    }

    // A tap on the terminal: nothing when it ended a selection or landed on a link or a button; a choice or the Esc line while a key
    // wait is up (never opening the keyboard); Paste offered on a second tap on the caret's row; else the keyboard opens.
    function onTap(e) {
      if (!v.term || v.stopped) return;
      // a selection open when the touch began (the tap ends it) or open now (a mouse drag just made one)
      const ended = v.downSelected || pageSelected(win) || (has(v.term, 'hasSelection') && v.term.hasSelection());
      v.downSelected = false;
      if (ended || onControl(e) || linkTapped()) return;
      if (v.wait && answer(e)) return;
      // Covort's own line takes the focus in the same tap, so iOS keeps the keyboard; a tap on a slash menu row picks it.
      if (v.field) { if (v.text && isObj(e)) v.field.tapRow(v.text.lineAt(e.clientY) - v.term.buffer.active.baseY); v.field.focus({ preventScroll: true }); return; }
      if (secondTap(e)) { offerPaste(); return; }
      v.term.focus();
      caret();
    }
    // A tap on a choice or the Esc line: sent once (a tap meanwhile sends nothing), and never opening the keyboard.
    function answer(e) {
      const line = v.text && isObj(e) ? v.text.lineAt(e.clientY) : -1;
      const act = line >= 0 && py.pick ? py.pick.tapOf(readPicker(), line - v.term.buffer.active.baseY) : null;
      if (!act) return false;
      if (v.answered) return true;
      press(act.esc ? keys.seqOf('esc') : act.enter ? keys.seqOf('enter') : keys.seqOf(act.up ? 'up' : 'down', appCursor()).repeat(act.up || act.down) + keys.seqOf('enter'));
      answered();
      return true;
    }
    const secondTap = e => Boolean(v.text && focused() && isObj(e) && v.text.caretLine() >= 0 && v.text.lineAt(e.clientY) === v.text.caretLine());
    // iOS shows its own Paste bubble for the clipboard read; a tap on it pastes. A refusal says nothing.
    function offerPaste() {
      const clip = isObj(win.navigator) && isObj(win.navigator.clipboard) && has(win.navigator.clipboard, 'readText') ? win.navigator.clipboard : null;
      if (!clip) return;
      let read;
      try { read = clip.readText(); } catch { return; }
      Promise.resolve(read).then(words => paste(str(words)), () => {});
    }
    // A swipe right while a key wait is up is Esc (web/phone-term-pick.js swipeOf says what counts as one).
    function onTouchStart(e) {
      v.downSelected = pageSelected(win);
      const t = isObj(e) && e.touches ? e.touches[0] : null;
      v.swipe = t ? { x: t.clientX, y: t.clientY, fingers: e.touches.length, at: nowOf(win), selecting: v.selecting || v.downSelected, sideways: p.el.classList.contains('scrolls') } : null;
    }
    const onTouchMove = e => { if (v.swipe && isObj(e) && e.touches && e.touches.length > v.swipe.fingers) v.swipe = { ...v.swipe, fingers: e.touches.length }; };
    function onTouchEnd(e) {
      const s = v.swipe, t = isObj(e) && e.changedTouches ? e.changedTouches[0] : null;
      v.swipe = null;
      if (!v.wait || !s || !t || !py.pick) return;
      const edge = isObj(win.visualViewport) && isNum(win.visualViewport.offsetLeft) ? win.visualViewport.offsetLeft : 0;
      if (v.answered || !py.pick.swipeOf(s, { x: t.clientX, y: t.clientY }, nowOf(win) - s.at, edge)) return;
      press(keys.seqOf('esc'));
      answered();
    }

    // A selection opened in the text layer: Copy all takes the + and the microphone's place, the caret hides and the grid
    // waits. Closed (or a touch held still let go), Copy all stays a moment, so the tap that closed it lands, then a
    // waiting claim is asked.
    function onSelecting(open) {
      clear('unselect');
      const mark = on => { v.selecting = on; p.el.classList.toggle('selecting', on); p.copy.hidden = !on; caret(); };
      if (open) { mark(true); return; }
      v.unselect = win.setTimeout(() => { v.unselect = 0; mark(false); unsay(WORDS.tapCopy); fit(); }, SELECT_LINGER_MS);
    }
    function copyAll() {
      if (!v.text) return;
      v.text.copyAll().then(r => (r === 'copied' ? sayFor(WORDS.copied, COPIED_MS) : say(WORDS.tapCopy)));
    }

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
      const claim = { ...v.claim };
      keys.postTo(win, routeOf(o.orb, 'size'), claim).then(r => {
        v.asked = false;
        const unheard = r.status === 0 || r.status === 429 || r.status >= 500;
        v.askFails = unheard ? v.askFails + 1 : 0;
        if (r.status >= 200 && r.status < 300) { v.sent = claim; renew(); }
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
    // while the computer holds it, kept to send with the next keys. While a selection is open or a touch is held still,
    // no new grid is claimed (the keyboard closing as a selection starts must not make Claude Code draw again).
    function want(room) {
      if (!v.wants || (v.text && v.text.holds()) || p.voice.classList.contains('voice-away')) return;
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
      if (v.text) { v.text.update(); caret(); }
      if (changed && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => fit());
      return true;
    }

    // A grid the computer took that this phone asked for, while a newer room waited unsent (the keyboard opened between
    // the post's answer and this), lets that room be asked now.
    function setGrid(cols, rows) {
      v.grid = cell(cols) && cell(rows) ? { cols, rows } : { cols: GRID.cols, rows: GRID.rows };
      if (v.wants && sameGrid(v.sent, v.grid) && v.claim && !holds() && !v.asked && !v.askTimer) v.askTimer = win.setTimeout(ask, ASK_MS);
      if (!fit()) size(v.grid.rows);
    }
    // Claude Code runs (or not) from now: running, the phone asks for the size afresh, as it does when it opens.
    const runs = on => { v.wants = on; v.claim = null; };
    // The terminal emptied (a replay or a start): the typing mirror and the text layer start afresh, and its wait is
    // unknown, so nothing held goes in (words, or the line's Enter): the computer says a wait right after (held words
    // then wait for it to end), and nothing when none is up (they go in WAIT_TOLD_MS later).
    function fresh() {
      v.term.reset();
      if (v.text) v.text.reset();
      if (v.typing) v.typing.reset();
      unknown(true);
      setWait('');
    }

    const HANDLERS = {
      replay: x => {
        v.fails = 0; fresh(); v.shown = { cols: 0, rows: 0 };
        runs(x.running === true);
        setGrid(x.cols, x.rows);
        if (str(x.data)) v.term.write(x.data);
        keepUp();
        say(x.running === true ? v.fieldLine : main ? WORDS.mainNotRunning : WORDS.notRunning);
      },
      data: x => { if (str(x.d)) { v.term.write(x.d); keepUp(); } },
      started: () => { fresh(); say(''); runs(true); fit(); },
      exit: () => { runs(false); setWait(''); if (v.typing) v.typing.reset(); say(main ? WORDS.mainEnded : WORDS.ended); },
      resize: x => { if (cell(x.cols) && cell(x.rows)) setGrid(x.cols, x.rows); },
      gone: () => { runs(false); setWait(''); say(WORDS.gone); if (v.events) v.events.close(); },
      wait: x => told(str(x.wait)),
    };

    // A stream that broke: until its next replay what the terminal waits for is unknown, so words said meanwhile and the
    // line's Enter are held, a stopped view's too. One the browser gave up on (refused, or Covort away) is opened again
    // later, a little later each time.
    function broke() {
      if (!v.events) return;
      unknown(false);
      if (v.stopped || v.events.readyState !== CLOSED) return;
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
      // A view stopped while its line's send goes on hears only what the terminal waits for (PZ decision 5).
      Object.entries(HANDLERS).forEach(([name, fn]) => events.addEventListener(name, e => {
        const x = parse(e && e.data);
        if (!x || v.events !== events) return;
        if (!v.stopped) fn(x); else if (name === 'wait') told(str(x.wait)); else if (name === 'replay' || name === 'started') unknown(true);
      }));
      events.addEventListener('error', broke);
    }

    // A link in the output opens in a page of its own; the tap that opened it is noted, so it opens no keyboard.
    function follow(uri) { v.linkAt = Date.now(); return openLink(win, uri); }
    const linkTapped = () => Date.now() - v.linkAt < LINK_TAP_MS;

    // The text layer over xterm's rows (web/phone-term-text.js), when the page has it and xterm has a buffer to read.
    function textLayer() {
      if (!py.text || !isObj(v.term.buffer) || !isObj(v.term.buffer.active)) return null;
      return py.text.createTermText({ term: v.term, screen: p.screen, box: p.box, doc, win, font: FONT, openLink: follow, onSelecting });
    }
    // Jump to the newest line, at the foot of the box; with the text layer it watches and scrolls the layer, which xterm
    // follows, so its glide moves the words and the glyphs together. A tap follows the newest line again.
    function mountJump() {
      if (!jump) return null;
      const t = v.text ? Object.freeze({ get buffer() { return v.term.buffer; }, onScroll: fn => v.term.onScroll(fn), onWriteParsed: fn => v.term.onWriteParsed(fn),
        scrollToLine: n => v.text.scrollToLine(n), scrollToBottom: () => v.text.scrollToBottom() }) : v.term;
      return jump.mountTermJump({ term: t, host: p.box, box: v.text ? v.text.el : p.box, doc, win, where: 'in', still: () => stillOf(win), onJump: () => { v.follow = true; } });
    }

    // Covort's own typing line (web/phone-term-field.js) on a touch screen with the text layer; words kept from an older
    // page, or given back by a send refused after this orb's last view stopped, go into it, never into Claude Code.
    function makeField() {
      if (!coarse || !v.text || !sender) return null;
      const f = py.field.createTermField({ win, doc, frame: p.frame, box: p.box, dock: p.dock, term: v.term, text: v.text, keys, sender, waits: () => v.wait, orb: o.orb,
        known: () => v.told, onLine: line => { if (line) { v.fieldLine = line; say(line); } else { unsay(v.fieldLine); v.fieldLine = ''; } } });
      p.el.classList.add('has-field');
      if (v.held) { f.put(v.held); v.held = ''; }
      return f;
    }

    function start(ok) {
      if (v.stopped) return;
      if (!ok) { say(WORDS.noXterm); return; }
      v.term = new win.Terminal({ fontFamily: FONT, fontSize: SIZE.start, lineHeight: 1.12, cols: v.grid.cols, rows: v.grid.rows, scrollback: SCROLLBACK,
        ...CURSOR, allowTransparency: true, theme: { ...THEME }, linkHandler: { activate: (e, uri) => follow(uri), allowNonHttpProtocols: false } });
      v.shown = { ...v.grid };
      v.term.open(p.screen);
      v.text = textLayer();
      v.jump = mountJump();
      v.field = makeField();
      const area = textArea();
      asTerminal(area);
      // With Covort's own line on, xterm's text box never keeps the focus and types nothing.
      if (has(area, 'addEventListener')) ['focus', 'blur'].forEach(n => area.addEventListener(n, () => { if (v.field && n === 'focus') v.field.focus(); else caret(); }));
      if (v.field && has(area, 'setAttribute')) area.setAttribute('tabindex', '-1');
      if (!v.field && area && has(p.screen, 'addEventListener')) v.typing = keys.createTyping({ host: p.screen, area, send: type, onCompose: text => composeAt(p.screen, v.term, text) });
      if (has(v.term, 'onData')) v.term.onData(type);
      // Claude Code draws its picker after the stream says it waits: the screen is read again after each write meanwhile.
      // Each write looks at the caret again too, as a focus the page was not told of shows only in its active element.
      if (has(v.term, 'onWriteParsed')) v.term.onWriteParsed(() => { caret(); if (v.wait && !v.judging) v.judging = later(win, judgeWait); });
      const links = isObj(win.WebLinksAddon) && typeof win.WebLinksAddon.WebLinksAddon === 'function' ? win.WebLinksAddon.WebLinksAddon : null;
      if (links && has(v.term, 'loadAddon')) v.term.loadAddon(new links((e, uri) => follow(uri)));
      fit();
      connect();
    }

    const hear = (el, name, fn, opts) => { if (has(el, 'addEventListener')) el.addEventListener(name, fn, opts); };
    hear(p.box, 'scroll', () => { v.follow = p.box.scrollTop + p.box.clientHeight >= p.box.scrollHeight - FOLLOW_PX; }, { passive: true });
    hear(p.box, 'click', onTap);
    hear(p.box, 'touchstart', onTouchStart, { capture: true, passive: true });
    hear(p.box, 'touchmove', onTouchMove, { capture: true, passive: true });
    hear(p.box, 'touchend', onTouchEnd, { capture: true, passive: true });
    hear(p.box, 'mousedown', () => { v.downSelected = pageSelected(win); }, { capture: true, passive: true });
    hear(p.copy, 'click', copyAll);
    hear(p.el, ATTACH_EVENT, e => say(str(isObj(e) && isObj(e.detail) ? e.detail.text : '')));
    hear(p.voice, 'input', onVoice);
    // Heard before the view is on the page (its part waited under a field being typed in), it comes into sight once it is.
    const onSlash = e => {
      if (v.stopped || !isObj(e) || !isObj(e.detail) || e.detail.orb !== o.orb) return;
      if (!v.slot) { v.slashed = true; return; }
      reveal(win, v.slot, true);
      fit();
    };
    hear(doc, SLASH_EVENT, onSlash);
    const unwatch = watchRoom(win, doc, p.box, fit);
    // A press in the dock never moves the focus, and a recording's end lets the grid change again (PZ decision 14).
    const coarse = Boolean(py.field) && coarseOf(win);
    const undock = py.field ? py.field.keepDock(p.dock) : () => {};
    const unvoice = py.field ? py.field.watchVoice(p.voice, () => fit(), win) : () => {};
    loadXterm(win, doc).then(start, () => start(false));
    return {
      el: p.el,
      mount(slot) {
        if (v.stopped || !isObj(slot) || typeof slot.append !== 'function') return;
        // Moved to the new slot, the field typed in keeps the focus, so a phone's keyboard stays up.
        const had = has(p.el, 'contains') && isObj(doc.activeElement) && p.el.contains(doc.activeElement) ? doc.activeElement : null;
        const removed = p.el.isConnected === false;
        if (p.el.parentNode !== slot) slot.append(p.el);
        v.slot = slot;
        // Taken out of the page by a repaint, it goes back to the line it rested on before any frame (PZ decision 14c).
        if (removed && v.text) v.text.restore();
        if (had && has(had, 'focus') && doc.activeElement !== had) had.focus({ preventScroll: true });
        if (!v.mounted) { v.mounted = true; reveal(win, slot, v.slashed); }
        fit();
      },
      fit,
      words: () => (v.field ? [v.field.words(), v.held].filter(w => w.trim()).join(' ') : v.held),
      busy: () => Boolean((sender && sender.busy()) || (v.field && v.field.busy())),
      waits: () => v.wait,
      // Stopped while its line sends (PZ decision 5), the view keeps its stream's waits and its sender until the send ends
      // or 10 s pass; everything else stops now.
      stop() {
        if (v.stopped) return;
        v.stopped = true;
        ['timer', 'askTimer', 'renewTimer', 'waitTimer', 'unselect', 'noteTimer', 'answerTimer'].forEach(clear);
        if (v.judging && has(win, 'cancelAnimationFrame')) win.cancelAnimationFrame(v.judging);
        const close = () => { clear('toldTimer'); if (v.events) v.events.close(); if (sender) sender.stop(); };
        if (v.field && v.field.busy()) { if (sender) sender.finish(); v.field.finish().then(close); } else { if (v.field) v.field.stop(); close(); }
        undock();
        unvoice();
        if (v.typing) v.typing.stop();
        if (v.jump) v.jump.stop();
        if (v.text) v.text.stop();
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
