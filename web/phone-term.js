// The phone's Terminal tab: an orb's real terminal (MT.md MO7, PT decisions 1 to 3, PX decision 4, PY, PZ, TC) for your
// own orbs and the main orb (a teammate's shows Plain only). xterm is the computer's own copy (/x/xterm.js, /x/xterm.css,
// its links addon /x/xterm-links.js), loaded when a terminal first opens. The view takes the orb's terminal stream
// (/api/phone/orb/<id or main>/term): a replay, each piece, a start, an exit, a new size, an orb closed, what it waits for
// and, on a touch screen, the status line's facts (?meter=1, the meter event).
// The room: while the view is on screen and Claude Code runs, the phone takes the terminal's size (the columns and rows
// its box holds at 12 px, POST .../size, a lease of a minute asked again every 20 s); while the computer holds another
// size, that grid is fitted to the width by font size (web/phone-term-size.js). On a touch screen (TC) the terminal shows
// Claude Code's transcript down to its last line and hides Claude Code's own box and all under it (web/phone-term-crop.js
// reads the screen with web/phone-term-box.js): the phone claims the room's rows plus those hidden rows (the reserve,
// following the foot Claude Code draws), the room measured as if Covort's box were at rest and no note showed and kept
// while it moves by 2 px or less, so the box growing never makes Claude Code draw again, nor the keyboard (TD): while
// it is up the room and the columns from before it are kept and the terminal simply shows fewer lines, a part row at
// the top counts and fades, and a claim on its way changes nothing on screen until Claude Code redraws. In their place,
// inside the same dark frame, sit Covort's own box (web/phone-term-compose.js, the + and the mic inside it;
// web/phone-term-field.js types into it, words staying on the phone until Return or send) and one line of the status
// line's true facts (web/phone-term-status.js). During a key wait, or a picker on screen nobody reported, the whole terminal shows (a dialog
// at the foot whole, one from the top from its first row) and Covort's box stays where it is, dimmed. A paired computer
// keeps the dock (the +, Copy all, the round mic) and types straight into xterm (web/phone-keys.js createTyping) with a
// mint caret and Paste on a second tap, as before.
// Over xterm's rows lies the terminal's own text (web/phone-term-text.js): selected and copied like normal (Copy all in
// the dock, or at the box's bottom left on a touch screen, never the rows Covort's box hides), scrolled by finger with
// Jump to the newest line (web/jump.js) at its bottom right, links opened in a page of their own. During a key wait a tap
// on a choice picks it, on its Esc line or a swipe right closes it (web/phone-term-pick.js); only a picker that cannot be
// read shows the keys row. Words said during a wait go in after it. Keys go to POST .../keys in order with the grid this
// phone asked for. A stream that cannot open is tried again, later each time. A slash command sent from Plain brings its
// orb's view into sight. A press on the dock, the corner or the status line never moves the focus. web/phone-keys.js and
// web/phone-term-size.js are needed; every other module is optional (optional()). In a page this is window.AidinalPhoneTerm.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const req = hasModule && typeof require === 'function' ? require : null;
  /**
   * A module the view can do without: the page's global when it is there; else, with require, the file, giving null
   * only when that file itself is missing (one that is there but broken, or misses one of its own, throws).
   * @param {string} name @param {string} file @param {{root?: object, req?: Function|null}} o @returns {object|null}
   */
  function optional(name, file, o) {
    const x = o && typeof o === 'object' ? o : {};
    if (x.root && x.root[name] && typeof x.root[name] === 'object') return x.root[name];
    if (typeof x.req !== 'function') return null;
    try { return x.req(file); } catch (err) {
      const first = String(err && err.message).split('\n')[0], base = String(file).split('/').pop();
      if (err && err.code === 'MODULE_NOT_FOUND' && base && first.includes(base)) return null;
      throw err;
    }
  }
  const need = (name, file) => optional(name, file, { root, req });
  const keys = need('AidinalPhoneKeys', './phone-keys.js');
  if (!keys) throw new Error('The phone\'s terminal needs /web/phone-keys.js, so load it first.');
  const size = need('AidinalPhoneTermSize', './phone-term-size.js');
  if (!size) throw new Error('The phone\'s terminal needs /web/phone-term-size.js, so load it first.');
  // Jump to the newest line (TB decision 3) and the PY, PZ and TC modules: without one the terminal works as before.
  const api = build(keys, size, need('AidinalJump', './jump.js'), { text: need('AidinalPhoneTermText', './phone-term-text.js'),
    pick: need('AidinalPhoneTermPick', './phone-term-pick.js'), look: need('AidinalPhoneTermLook', './phone-term-look.js'), box: need('AidinalPhoneTermBox', './phone-term-box.js'),
    crop: need('AidinalPhoneTermCrop', './phone-term-crop.js'), compose: need('AidinalPhoneTermCompose', './phone-term-compose.js'),
    status: need('AidinalPhoneTermStatus', './phone-term-status.js'), field: need('AidinalPhoneTermField', './phone-term-field.js') }, optional);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTerm = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(keys, size, jump, py, optional) {
  'use strict';

  const XTERM = Object.freeze({ js: '/x/xterm.js', css: '/x/xterm.css', links: '/x/xterm-links.js' });
  const { FONT, SIZE, GRID, ROW_GUESS } = size;
  const BAR_PX = 6;                        // the sideways bar's room, when the terminal scrolls sideways
  const FOLLOW_PX = 12, ROW_DRIFT_PX = 0.1;   // this close to the foot still follows; a row measured from xterm's whole-px screen drifts less
  const ASK_MS = 150;                      // a new room is asked for once it settles (the keyboard sliding up)
  const ASK_AGAIN = Object.freeze({ ms: 1000, most: 15000 });   // a size post not heard is asked again, later each time
  const RENEW_MS = 20000;                  // the size held is asked for again this often, well inside its 60 s lease
  const SCROLLBACK = 2000;
  const RETRY_MS = 5000, RETRY_MOST_MS = 30000;
  const CLOSED = 2;                        // EventSource.CLOSED: the browser will not try again by itself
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
  const NOTE_GAP_PX = 8, NOTE_GUESS_PX = 40; // the note's card under a dialog drawn from the top: its gap, its height unmeasured
  const ATTACH_EVENT = 'aidinal-attach';   // web/phone-attach.js tells the view what to say under the terminal
  const PLUS = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" '
    + 'stroke-width="1.6" stroke-linecap="round"/></svg>';
  const WEB = /^https?:\/\/[^\s<>"']+$/i;
  const SLASH_EVENT = 'aidinal-phone-slash';   // web/phone.js SLASH_EVENT
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);   // what the stream says an orb waits for that only a key answers
  const CONTROLS = 'button, a, .jump-bar, .term-corner';   // a tap on one of these in the terminal's box is its own, never the keyboard's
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
  // A touch screen (PZ decision 11, TC decision 2): typing goes into Covort's own box; a paired computer's mouse keeps xterm's.
  const coarseOf = win => { try { return has(win, 'matchMedia') && win.matchMedia('(pointer: coarse)').matches === true; } catch { return false; } };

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

  // The view's own parts: its frame holding its box (which scrolls, the screen in it), Copy all (shown only while a
  // selection is open), and its note under the frame.
  function shell(doc, o) {
    const el = doc.createElement('div'), frame = doc.createElement('div'), box = doc.createElement('div'), screen = doc.createElement('div');
    const note = doc.createElement('p'), copy = dockButton(doc, 'term-copy', '');
    el.className = 'term-view'; frame.className = 'term-frame'; box.className = 'term-box'; screen.className = 'term-screen'; note.className = 'term-note';
    copy.textContent = WORDS.copyAll;
    copy.hidden = true;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', o.main === true ? WORDS.mainLabel : WORDS.label);
    box.tabIndex = 0;
    note.setAttribute('role', 'status');
    note.textContent = WORDS.opening;
    box.append(screen);
    el.append(frame, note);
    return { el, frame, box, screen, note, copy };
  }

  // A paired computer's view: in the room the box keeps clear at its foot, the dock at its right: the +, Copy all and the
  // microphone; the picker keys, kept for a wait whose picker cannot be read, over the same line.
  function parts(doc, o, pick) {
    const s = shell(doc, o), dock = doc.createElement('div'), voice = voiceBox(doc, o.orb), attach = dockButton(doc, 'term-attach', WORDS.attach);
    dock.className = 'term-dock';
    Object.entries({ 'data-attach': '', 'data-attach-into': 'term', 'data-orb': str(o.orb) }).forEach(([k, v]) => attach.setAttribute(k, v));
    attach.innerHTML = PLUS;
    if (!py.look) attach.hidden = true;    // a page without the terminal's look keeps the + out of sight, unstyled
    dock.append(attach, s.copy, voice.wrap);
    s.frame.append(s.box, dock, pick.el);
    return { ...s, dock, attach, voice: voice.box };
  }

  // A touch screen's view (TC decision 6): the box holds the screen, then the corner bar with Copy all at its bottom
  // left; under the box, inside the frame, Covort's own box, the status line when there is one, then the picker keys; no
  // dock. It carries has-compose from the start, so web/phone-voice.js's first look already sees the final markup.
  function touchParts(doc, o, pick, compose, status) {
    const s = shell(doc, o), corner = doc.createElement('div');
    corner.className = 'term-corner';
    s.el.classList.add('has-compose');
    corner.append(s.copy);
    s.box.append(corner);
    s.frame.append(s.box, compose.el, ...(status ? [status.el] : []), pick.el);
    return { ...s, dock: null, corner, compose, status, attach: compose.attach, voice: compose.voice };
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
    const row = size.drawnRow(screenEl, term);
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
    // opened it opens no keyboard; streamWait and screenWait: the stream's key wait and the one read from the screen,
    // which together are wait; crop: what hides Claude Code's own box on a touch screen; steady: the room the touch
    // screen's rows were last claimed from (web/phone-term-size.js heldClaim); sent: the last claim the computer answered,
    // and sentSeen whether its redraw (the stream's resize to it) has come
    const v = { streamWait: '', screenWait: '', crop: null, steady: null, term: null, events: null, grid: { cols: GRID.cols, rows: GRID.rows }, shown: { cols: 0, rows: 0 }, follow: true, stopped: false, fails: 0, timer: 0, ratio: 0,
      claim: null, wants: false, asked: false, askTimer: 0, askFails: 0, rowPx: 0, keyError: false, mounted: false, slot: null, slashed: false, renewTimer: 0,
      typing: null, wait: '', told: false, toldTimer: 0, text: null, selecting: false, graced: false, hinted: false, waitTimer: 0, judging: 0,
      unselect: 0, noteTimer: 0, downSelected: false, swipe: null, answered: null, answerTimer: 0, held: str(o.line), linkAt: 0, field: null, fieldLine: '', sent: null, sentSeen: false };
    const appCursor = () => Boolean(v.term && isObj(v.term.modes) && v.term.modes.applicationCursorKeysMode);
    const pick = keys.createPicker({ doc, onKey: id => press(keys.seqOf(id, appCursor())) });
    const canPost = has(win, 'fetch');
    // A touch screen with Covort's box, its typing line, the crop and the reader there, and keys that can go (TC C9).
    const coarse = coarseOf(win) && Boolean(py.compose && py.field && py.crop && py.box) && canPost;
    // The typing line hears Covort's box's send arrow and commands list itself, so the box gets no callbacks of the view's.
    const p = coarse ? touchParts(doc, o, pick, py.compose.createTermCompose({ win, doc, orb: o.orb }), py.status ? py.status.createTermStatus({ doc }) : null) : parts(doc, o, pick);
    if (py.look) py.look.style(doc);
    const clear = k => { if (v[k]) { win.clearTimeout(v[k]); v[k] = 0; } };
    const say = text => { clear('noteTimer'); p.note.textContent = text; p.note.hidden = !text; placeNote(); };
    const unsay = text => { if (text && p.note.textContent === text) say(''); };
    const sayFor = (text, ms) => { say(text); v.noteTimer = win.setTimeout(() => { v.noteTimer = 0; unsay(text); }, ms); };
    const holds = () => sameGrid(v.claim, v.grid);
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

    // The screen's visible rows, read through web/phone-term-pick.js with fn (pickerOf or faceOf) for what a tap answers:
    // only the lowest pointer row, and on a touch screen never a row whose mark is at column 0 nor, while Claude Code's box
    // is read, the transcript above it (web/phone-term-crop.js pickLines); null with no module, no terminal, or a read
    // that failed.
    function readScreen(fn) {
      if (!py.pick || !has(py.pick, fn) || !v.term || !isObj(v.term.buffer) || !isObj(v.term.buffer.active)) return null;
      try {
        const b = v.term.buffer.active, lines = Array.from({ length: v.term.rows }, (_, r) => py.pick.rowOf(b.getLine(b.baseY + r)));
        return py.pick[fn](coarse ? py.crop.pickLines(lines, py.box.inputBoxOf(lines.map(text => ({ text })))) : lines, { lowest: true });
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
    // The stream's key wait and one read from the screen are one wait; the stream's takes the crop off in the same call.
    function setWait(w) { v.streamWait = KEY_WAITS.includes(w) ? w : ''; applyWait(false); }
    function applyWait(fromCrop) {
      const next = v.streamWait || v.screenWait;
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
      if (v.crop && !fromCrop) v.crop.refresh();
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
      if (v.field) {
        const covered = isObj(e) && has(e.target, 'closest') && e.target.closest('.term-crop');
        if (v.text && isObj(e) && !covered) v.field.tapRow(v.text.lineAt(e.clientY) - v.term.buffer.active.baseY);
        v.field.focus({ preventScroll: true });
        return;
      }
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

    function drawRows(rows) {
      if (v.shown.cols === v.grid.cols && v.shown.rows === rows) return;
      v.shown = { cols: v.grid.cols, rows };
      v.term.resize(v.grid.cols, rows);
    }

    // A room that holds fewer rows than drawn scrolls: it follows the newest line unless the person scrolled up; on a
    // touch screen the crop says where the box rests (its hidden rows under the room, or the last row with words).
    function keepUp() {
      placeNote();
      if (!v.follow) return;
      if (v.crop) v.crop.align(); else if (p.box.scrollHeight > p.box.clientHeight) p.box.scrollTop = p.box.scrollHeight;
    }
    // The box scrolled: on a touch screen never down into the rows the crop hides; it follows again near its rest.
    function onBoxScroll() {
      if (!v.crop) { v.follow = p.box.scrollTop + p.box.clientHeight >= p.box.scrollHeight - FOLLOW_PX; return; }
      const t = v.crop.target();
      if (v.crop.on() && p.box.scrollTop > t) p.box.scrollTop = t;
      v.follow = p.box.scrollTop >= t - FOLLOW_PX;
    }
    // The note's card lies over the terminal's top; on a touch screen, while the box rests at its top with the crop off (a
    // dialog drawn from the top, the trust prompt, with blank rows under its last row) it lies just under that row instead,
    // so the dialog shows whole, when it fits above Covort's box.
    function placeNote() {
      if (!coarse || !isObj(p.note.style)) return;
      const low = !p.note.hidden && v.crop && !v.crop.on() && v.crop.target() === 0 ? noteUnder(v.crop.edge()) : '';
      if (p.note.style.top !== low) p.note.style.top = low;
    }
    function noteUnder(row) {
      const cs = el => (has(win, 'getComputedStyle') ? win.getComputedStyle(el) : null), px = (st, k) => (st ? parseFloat(st[k]) || 0 : 0);
      const fs = cs(p.frame), bs = cs(p.box), boxTop = px(fs, 'borderTopWidth') + px(fs, 'paddingTop');
      const top = boxTop + px(bs, 'paddingTop') + row * (Number(v.text.pitch()) || 0) + NOTE_GAP_PX;
      const room = boxTop + (Number(p.box.clientHeight) || 0) - px(bs, 'paddingBottom');
      return top + (Number(p.note.offsetHeight) || NOTE_GUESS_PX) + NOTE_GAP_PX <= room ? `${Math.round(top)}px` : '';
    }
    // On a touch screen the rows are claimed from the room as if Covort's box were at rest and no note showed (TC 5),
    // and while the keyboard is up from the room and the columns kept from before it (TD 9): the keyboard never makes
    // Claude Code draw again.
    const resting = () => (coarse ? size.restingOf(win, { view: p.el, frame: p.frame, box: p.box, compose: p.compose.el, status: p.status ? p.status.el : null }) : 0);
    const keyboardUp = () => size.keyboardOf(win).up;
    function claimRoom(room, rowPx) {
      if (!coarse) return room;
      const height = resting();
      const held = size.heldClaim({ kb: size.keyboardOf(win), steady: v.steady, room: { width: room.width, height: height > 0 ? height : room.height }, rowPx });
      v.steady = held.steady;
      return held;
    }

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
        if (r.status >= 200 && r.status < 300) { v.sent = claim; v.sentSeen = sameGrid(claim, v.grid); renew(); }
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
    // no new grid is claimed (the keyboard closing as a selection starts must not make Claude Code draw again). A touch
    // screen asks only by a row measured at 12 px, so opening the view is one claim and one redraw (TC decision 5), and
    // counts a part row, so its last line rests right above Covort's box with the keyboard up and down (TD 11).
    function want(room) {
      if (!v.wants || (v.text && v.text.holds()) || p.voice.classList.contains('voice-away') || (coarse && !v.rowPx)) return;
      const rowPx = v.rowPx || SIZE.phone * ROW_GUESS, from = claimRoom(room, rowPx);
      const next = size.gridFor({ width: from.width, height: from.height, ratio: v.ratio, rowPx, reserve: v.crop ? v.crop.reserve() : 0, fill: coarse });
      if (!next || sameGrid(next, v.claim)) return;
      const post = !v.claim || holds() || v.asked;
      v.claim = next;
      if (post && !v.askTimer) v.askTimer = win.setTimeout(ask, ASK_MS);
    }

    // The phone's own grid at 12 px while it holds the size; else the computer's columns fitted to the width by font
    // size, and its rows or more to fill the room. False while the view is not on the page. A new font size is measured
    // again a frame later, once xterm has drawn it. On a touch screen a re-claim on its way (asked, or answered before
    // the computer's redraw) keeps the grid held and 12 px, so the screen changes once, when Claude Code redraws (TD 10).
    // Answered counts only until that redraw (sentSeen): once seen, the computer taking its own size back is fitted by
    // font as before; the sent grid alone would keep 12 px over the computer's grid for good.
    function fit() {
      if (!v.term || v.stopped) return false;
      const room = size.roomOf(win, p.box);
      if (room.width <= 0) return false;
      v.ratio = v.ratio || size.ratioOf(doc);
      const was = size.drawnRow(p.screen, v.term);
      // a row as drawn at 12 px: the room is asked for by it; on a touch screen kept through the drift of xterm's whole-px
      // screen (one claim), on a paired computer taken each time as before
      if (was && v.term.options.fontSize === SIZE.phone && !(coarse && Math.abs(was - v.rowPx) <= ROW_DRIFT_PX)) v.rowPx = was;
      want(room);
      const mine = holds(), measuring = coarse && v.wants && !v.rowPx;   // drawn at 12 px for a frame, to measure its row
      const pending = coarse && Boolean(v.claim && v.sent) && !mine && v.term.options.fontSize === SIZE.phone && (v.asked || Boolean(v.askTimer) || (sameGrid(v.sent, v.claim) && !v.sentSeen));
      const f = mine || measuring || pending ? { size: SIZE.phone, scroll: false } : size.fontFor({ width: room.width, cols: v.grid.cols, ratio: v.ratio });
      const changed = v.term.options.fontSize !== f.size;
      if (changed) v.term.options.fontSize = f.size;
      p.el.classList.toggle('scrolls', f.scroll);
      const drawn = changed ? 0 : was;
      drawRows(mine || pending ? v.grid.rows : size.rowsFor({ height: (resting() || room.height) - (f.scroll ? BAR_PX : 0), rowPx: drawn || f.size * ROW_GUESS, rows: v.grid.rows }));
      if (v.crop) v.crop.refresh();
      keepUp();
      if (v.text) { v.text.update(); caret(); }
      if (changed && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => fit());
      return true;
    }

    // A grid the computer took that this phone asked for, while a newer room waited unsent (the keyboard opened between
    // the post's answer and this), lets that room be asked now.
    function setGrid(cols, rows) {
      v.grid = cell(cols) && cell(rows) ? { cols, rows } : { cols: GRID.cols, rows: GRID.rows };
      if (sameGrid(v.sent, v.grid)) v.sentSeen = true;
      if (v.wants && sameGrid(v.sent, v.grid) && v.claim && !holds() && !v.asked && !v.askTimer) v.askTimer = win.setTimeout(ask, ASK_MS);
      if (!fit()) drawRows(v.grid.rows);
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
        if (p.status) p.status.stale(false);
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
      if (p.status) p.status.stale(true);
      if (v.stopped || v.events.readyState !== CLOSED) return;
      v.events.close();
      v.fails += 1;
      say(WORDS.cannot);
      v.timer = win.setTimeout(connect, Math.min(RETRY_MS * 2 ** (v.fails - 1), RETRY_MOST_MS));
    }

    function connect() {
      v.timer = 0;
      if (v.stopped) return;
      // On a touch screen with a status line the stream also says the status line's facts (TC decision 12).
      const events = new win.EventSource(termUrl(o.orb) + (p.status ? '?meter=1' : ''));
      v.events = events;
      if (p.status) events.addEventListener('meter', e => { const x = parse(e && e.data); if (x && v.events === events && !v.stopped) p.status.set(x); });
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

    // Covort's typing line (web/phone-term-field.js) types into Covort's own box on a touch screen, with or without the
    // text layer; words kept from an older page, or given back by a send refused after this orb's last view stopped, go
    // into it, never into Claude Code.
    function makeField() {
      if (!coarse || !sender) return null;
      const f = py.field.createTermField({ win, doc, compose: p.compose, term: v.term, text: v.text, keys, sender, waits: () => v.wait, orb: o.orb,
        known: () => v.told, onLine: line => { if (line) { v.fieldLine = line; say(line); } else { unsay(v.fieldLine); v.fieldLine = ''; } } });
      if (v.held) { f.put(v.held); v.held = ''; }
      return f;
    }
    // The crop (web/phone-term-crop.js), only with the text layer: what it reads goes to the typing line, a screen wait
    // joins the stream's, and a new reserve claims the grid once, never while the keyboard is up (TD 9).
    function makeCrop() {
      if (!coarse || !v.text) return null;
      return py.crop.createCrop({ win, doc, term: v.term, text: v.text, boxEl: p.box, screen: p.screen, view: p.el, orb: o.orb, reader: py.box, picker: py.pick,
        wait: () => v.streamWait, steady: () => (v.field ? v.field.steady() : true), holds: () => holds() && !keyboardUp(), recording: () => p.voice.classList.contains('voice-away'),
        onRead: read => { if (v.field) v.field.refresh(read); keepUp(); }, onTarget: keepUp, onScreenWait: w => { v.screenWait = w; applyWait(true); }, onReserve: () => fit() });
    }

    function start(ok) {
      if (v.stopped) return;
      if (!ok) { say(WORDS.noXterm); return; }
      v.term = new win.Terminal({ fontFamily: FONT, fontSize: SIZE.start, lineHeight: 1.12, cols: v.grid.cols, rows: v.grid.rows, scrollback: SCROLLBACK,
        ...CURSOR, allowTransparency: true, theme: { ...THEME }, linkHandler: { activate: (e, uri) => follow(uri), allowNonHttpProtocols: false } });
      v.shown = { ...v.grid };
      v.term.open(p.screen);
      v.text = textLayer();
      v.field = makeField();
      v.crop = makeCrop();
      v.jump = mountJump();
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
    hear(p.box, 'scroll', onBoxScroll, { passive: true });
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
    const unwatch = size.watchRoom(win, doc, p.box, fit);
    // A press in the dock (or on a touch screen the corner and the status line) never moves the focus, and a recording's
    // end lets the grid change again (PZ decision 14).
    const kept = (p.dock ? [p.dock] : [p.corner, p.status && p.status.el]).filter(Boolean).map(el => (py.field ? py.field.keepDock(el) : () => {}));
    const undock = () => kept.forEach(stop => stop());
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
        if (v.crop) v.crop.stop();
        if (p.compose) p.compose.stop();
        if (p.status) p.status.stop();
        if (v.text) v.text.stop();
        if (v.claim && canPost) keys.leave(win, routeOf(o.orb, 'size'));
        if (v.term) v.term.dispose();
        p.el.remove();
        unwatch();
        if (has(doc, 'removeEventListener')) doc.removeEventListener(SLASH_EVENT, onSlash);
      },
    };
  }
  return Object.freeze({ fontFor: size.fontFor, rowsFor: size.rowsFor, gridFor: size.gridFor, termUrl, routeOf, openLink, createTermView, optional, WORDS, SIZE, SLASH_EVENT });
}));
