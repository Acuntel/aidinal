// The visible part of the screen, for the whole phone page (PY decision 10, TD decisions 5 to 7). On an iPhone the
// keyboard covers the bottom of the page and the visual viewport is what is left. This module is the one writer of
// --vvh and --vvtop (the visual viewport's height and top), --kb (the page under the keyboard: innerHeight - vvtop - vvh,
// never below 0), html[data-keyboard="open"] (under 80 percent of the window) and html[data-room="short"] (open on a
// visible part under 360 px). It looks on each visual viewport resize or scroll, window resize and focus move, every
// frame for a second after each (a top iOS moves with no event is followed within a frame) and once more at its end, and
// 300 ms after a focusout, and writes only what changed. A stale offsetTop iOS 26 leaves (the visual viewport at 95
// percent or more) counts as 0; a page 40 px short or less with no field focused is the page at rest. The keyboard's
// height is kept per orientation, also across launches (localStorage, checked on read), only once it reads steady under
// a field being typed in (never a step of its slide, never one closing after a blur): a focus in a message box, Plain's
// or the terminal's, places the page at once at that height (the home bar glides there, html[data-glide]) and holds it
// until the keyboard reaches it, rests at another height, or a second passes (none came while the field kept the focus:
// that height goes). keyboard() tells the terminal whether the keyboard is up. A zoomed page is read unzoomed, keeps no
// keyboard height and places nothing. A Plain feed at its newest line stays at it; --bar-h is the home bar's height; a
// sheet that must never scroll is put back to its top before paint. While the home's main orb card is fixed to the
// visible part, the window's scroll seen at the focusin is put back the moment the card stops being fixed and 300 ms
// later (PZ 14e). In a page this is window.AidinalPhoneViewport and boots itself; Node requires it.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneViewport = api;
  if (!hasModule && typeof document === 'object' && document && document.documentElement) api.boot(root);
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const KEYBOARD = 0.8;         // a visual viewport under this much of the window: the keyboard is open (as web/phone-term.js)
  const OFFSET_BUG = 0.95;      // a visual viewport this much of the window or more has no real top (iOS 26 leaves a stale one)
  const ZOOM_MIN = 1.01;        // a visual viewport scaled past this is pinch zoomed: its height and top are the zoom's, not a keyboard's
  const GLIDE_MS = 250;         // the home bar's glide to the keyboard's last height (phone.html's transition is this long)
  const GLIDE_END_MS = 120;     // the glide's mark stays this much longer: its two first frames, and its last is never cut
  const HOLD_MS = 1000;         // a placement at the last height waits this long for the keyboard to say where it is
  const REFOCUS_MS = 300;       // after a focusout, looked at again this much later: the keyboard has gone, or another box has the focus
  const END_PX = 2;             // a feed scrolled within this of its foot is at its newest line
  const KB_HOLD_PX = 40;        // short of the window by this or less with no field focused: the page at rest; more: a keyboard (a hardware one's bar is about 55)
  const SHORT_PX = 360;         // a visible part under this with the keyboard open is short (a phone turned sideways)
  const SETTLE_MS = 1000;       // after each focus or viewport event, the page is looked at every frame this long
  const ARRIVE_PX = 4;          // a keyboard measured this close to the height the page was placed at, or taller, has reached it
  const STEADY_MS = 100;        // one height read this long is a keyboard at rest, never a step of its slide (an engine may step every 40 ms)
  const GUESS_KEY = 'aidinal-phone-kb';                // the keyboard's heights, {"portrait": n, "landscape": n}, kept across launches
  const GUESS = Object.freeze({ least: 120, share: 0.7 });   // a kept height is used only as a whole number from least px to share of its window
  const BOX = 'form.composer textarea, .term-compose-box';   // a message box: the home's, an orb sheet's, or Covort's box in the terminal
  const GLIDES = 'form.composer textarea';             // only Plain has a bar to glide; the terminal has none
  const STILL = '.sheet:has(> .term-panel), html[data-keyboard="open"] .sheet:has(> .tell-bar .composer:focus-within)';
  const EDIT = 'textarea, input, [contenteditable]:not([contenteditable="false"])';
  const HOME_TERM = '.main-card .term-view';           // the home's terminal, whose card is fixed while it has the focus and the keyboard is up
  const BAR = '#app > [data-part="composer"]', FEEDS = '.plain';   // the home bar, and Plain's feeds
  const SIDES = Object.freeze(['portrait', 'landscape']), SEEN = Object.freeze(['vvh', 'vvtop', 'kb', 'open']);

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  // An engine that does not know a selector (:has before iOS 15.4) throws from matches: that is no match.
  const is = (el, sel) => { try { return has(el, 'matches') && el.matches(sel); } catch { return false; } };

  /**
   * The visible part of the screen now, read from the window and its visual viewport. Pinch zoomed, the visual viewport
   * is read at its unzoomed height (height times scale, at most the window's) and its top, a pan, counts as 0.
   * @param {Window} win
   * @returns {{vvh: number, vvtop: number, kb: number, open: boolean, orientation: 'portrait'|'landscape', inner: number, zoomed: boolean}}
   *   vvh and vvtop: the visual viewport's height and top (whole px); kb: the page's height under the keyboard; open:
   *   whether the keyboard is open; inner: the window's height; zoomed: whether the page is pinch zoomed
   */
  function measure(win) {
    const w = isObj(win) ? win : {};
    const inner = Math.max(0, num(w.innerHeight)), vv = isObj(w.visualViewport) ? w.visualViewport : null;
    const scale = vv && num(vv.scale) > 0 ? num(vv.scale) : 1, zoomed = scale > ZOOM_MIN;
    const seen = vv && num(vv.height) > 0 ? num(vv.height) : inner;
    const vvh = zoomed ? Math.min(inner, seen * scale) : seen;
    const vvtop = zoomed || (inner > 0 && vvh >= inner * OFFSET_BUG) ? 0 : Math.max(0, vv ? num(vv.offsetTop) : 0);
    return { vvh: Math.round(vvh), vvtop: Math.round(vvtop), kb: Math.round(Math.max(0, inner - vvtop - vvh)), open: inner > 0 && vvh < inner * KEYBOARD,
      orientation: num(w.innerWidth) > inner ? 'landscape' : 'portrait', inner: Math.round(inner), zoomed };
  }

  /** Whether a text field (a textarea, an input or an editable element) has the focus. @param {Document} doc @returns {boolean} */
  const editing = doc => isObj(doc) && is(doc.activeElement, EDIT);

  /** Puts a sheet that must never scroll (Terminal, or Plain typed in) back to its top; a capture listener, run before paint (TD 6b). @param {Event} e */
  function keepStill(e) {
    const t = isObj(e) ? e.target : null;
    if (is(t, STILL) && num(t.scrollTop) !== 0) t.scrollTop = 0;
  }

  // ---- the keyboard's heights, kept across launches (TD 5b): each held to the height of its own window ----
  const heightOf = (win, side) => (side === measure(win).orientation ? num(win.innerHeight) : num(win.innerWidth));
  const fits = (win, side, n) => Number.isInteger(n) && n >= GUESS.least && n <= GUESS.share * heightOf(win, side);
  function readGuesses(win) {
    try {
      const raw = win.localStorage.getItem(GUESS_KEY), o = raw ? JSON.parse(raw) : null;
      return new Map(isObj(o) ? SIDES.filter(side => fits(win, side, o[side])).map(side => [side, o[side]]) : []);
    } catch { return new Map(); }   // no storage, storage refused, or not JSON: no guess, and nothing is invented
  }
  function saveGuesses(win, guesses) {
    try { win.localStorage.setItem(GUESS_KEY, JSON.stringify(Object.fromEntries([...guesses].filter(([side, n]) => fits(win, side, n))))); } catch { /* kept for this launch */ }
  }

  // A feed at its newest line, so it can be kept there once the visible part has changed.
  const atEnd = el => isObj(el) && num(el.scrollTop) + num(el.clientHeight) >= num(el.scrollHeight) - END_PX;
  const feedsAtEnd = doc => (has(doc, 'querySelectorAll') ? [...doc.querySelectorAll(FEEDS)].filter(atEnd) : []);
  const isBox = el => is(el, BOX) && !is(el, '[tabindex="-1"]');   // the hidden voice boxes never take the focus
  const inHomeTerm = el => has(el, 'closest') && Boolean(el.closest(HOME_TERM));
  const same = (a, b) => isObj(a) && SEEN.every(k => a[k] === b[k]);

  /**
   * Follows the visible part of the screen for one page. Listening starts at once; nothing is written until update().
   * @param {{win: Window, doc?: Document}} o
   * @returns {{update: () => object|null, keyboard: () => {up: boolean, kb: number, orientation: string}, keyboardGuess: () => number,
   *   heldScroll: () => number|null, stop: () => void}} update: measures and writes, and gives what it measured (null once
   *   stopped); keyboard: whether the keyboard is up; keyboardGuess: the keyboard's last height in this orientation, 0 when
   *   none was seen; heldScroll: the home's scroll kept while its terminal is typed in
   */
  function createViewport(o) {
    const win = isObj(o) ? o.win : null;
    if (!isObj(win)) throw new Error('The visible part of the screen needs a window to follow.');
    const doc = isObj(o.doc) ? o.doc : isObj(win.document) ? win.document : {};
    const root = isObj(doc.documentElement) ? doc.documentElement : null;
    const st = { guesses: readGuesses(win), held: false, last: null, read: null, short: false, bar: null, barH: '', seen: null, keep: null, settling: false, frame: 0,
      timers: { hold: 0, glide: 0, refocus: 0, keep: 0, settle: 0 }, stopped: false, off: [] };
    const set = (k, v) => { if (root && has(root.style, 'setProperty')) root.style.setProperty(k, v); };
    const mark = (k, v) => { if (root && isObj(root.dataset)) { if (v === undefined) delete root.dataset[k]; else root.dataset[k] = v; } };
    const later = (k, fn, ms) => { if (has(win, 'clearTimeout')) win.clearTimeout(st.timers[k]); st.timers[k] = has(win, 'setTimeout') ? win.setTimeout(fn, ms) : 0; };
    const frame = fn => (has(win, 'requestAnimationFrame') ? win.requestAnimationFrame(fn) : fn());

    function barHeight() {
      if (!has(st.bar, 'getBoundingClientRect')) return;
      const h = `${Math.round(num(st.bar.getBoundingClientRect().height))}px`;
      if (h !== st.barH) { st.barH = h; set('--bar-h', h); }
    }
    // The home bar is in the page's markup, so it is found once the page has it, and followed from then on.
    function watchBar() {
      if (!st.bar && has(doc, 'querySelector')) st.bar = doc.querySelector(BAR);
      if (!st.bar || st.seen) return;
      if (typeof win.ResizeObserver === 'function') { st.seen = new win.ResizeObserver(barHeight); st.seen.observe(st.bar); }
      barHeight();   // at once, and on each look where there is no ResizeObserver
    }

    // ---- the home's scroll, while its main orb card is fixed (st.keep: {y, fixed, out}) ----
    const scrollNow = () => num(win.scrollY) || num(win.pageYOffset);
    const scrollBack = y => { if (has(win, 'scrollTo')) win.scrollTo(0, y); };
    const stopTimer = k => { if (has(win, 'clearTimeout')) win.clearTimeout(st.timers[k]); st.timers[k] = 0; };
    // The focus went into the home's terminal: the scroll it saw is kept (or the one just put back, within its 300 ms).
    function hold(fixed) {
      stopTimer('keep');
      const k = st.keep;
      st.keep = k && !k.out ? { ...k, fixed: k.fixed || fixed } : { y: k ? k.y : scrollNow(), fixed, out: false };
    }
    // The card stopped being fixed: the home goes back at once and again 300 ms later, if the card ever was fixed.
    function release() {
      const k = st.keep;
      if (!k || k.out) return;
      if (!k.fixed) { st.keep = null; return; }
      st.keep = { ...k, out: true };
      scrollBack(k.y);
      later('keep', () => { st.keep = null; scrollBack(k.y); }, REFOCUS_MS);
    }
    function keepScroll(was, open) {
      if (open && inHomeTerm(doc.activeElement)) hold(true);
      else if (was && !open) release();
    }

    // Writes only what changed; the kept scroll is looked at either way (a focus can move into the home's terminal with
    // nothing measured changing), and after the page's marks when they change, so the card is let go before the page
    // is scrolled back under it.
    function write(v) {
      const was = Boolean(st.last && st.last.open), short = v.open && v.vvh < SHORT_PX;
      if (same(st.last, v) && st.short === short) { keepScroll(was, v.open); return; }
      const ends = st.last && st.last.vvh !== v.vvh ? feedsAtEnd(doc) : [];
      set('--vvh', `${v.vvh}px`); set('--vvtop', `${v.vvtop}px`); set('--kb', `${v.kb}px`);
      mark('keyboard', v.open ? 'open' : ''); mark('room', short ? 'short' : undefined);
      st.last = v; st.short = short;
      keepScroll(was, v.open);
      if (ends.length) frame(() => ends.forEach(el => { el.scrollTop = num(el.scrollHeight); }));
    }

    // Zoomed, the page keeps no keyboard height: with the keyboard up the last state stays (the keyboard as last seen
    // unzoomed); with it down, or with nothing seen yet, the page rests at the window's height with nothing under it.
    function zoomedLook(v) {
      if ((v.open || st.held) && st.last) return st.last;
      const rest = { ...v, vvh: v.inner, vvtop: 0, kb: 0, open: false };
      write(rest); return rest;
    }

    // An open keyboard's height, kept for its orientation (never one taller than 0.7 of its window) and saved on a change.
    function remember(side, px) {
      const was = st.guesses.get(side);
      if (!fits(win, side, px)) return;
      st.guesses = new Map([...st.guesses, [side, px]]);
      if (was === undefined || Math.abs(was - px) >= 1) saveGuesses(win, st.guesses);
    }
    function forget(side) { st.guesses = new Map([...st.guesses].filter(([s]) => s !== side)); saveGuesses(win, st.guesses); }

    // How long the visible part has read this same height: a keyboard at rest reads one; a slide changes it step by step.
    const clock = () => (has(win.performance, 'now') ? win.performance.now() : Date.now());
    function steadyFor(v) {
      const r = st.read, at = clock();
      if (r && r.vvh === v.vvh && r.inner === v.inner) return at - r.at;
      st.read = { vvh: v.vvh, inner: v.inner, at };
      return 0;
    }
    // A placement holds until the keyboard reaches it (or a taller one passes it), or one other height reads steady.
    const arrived = (v, steady) => v.open && (steady || v.inner - v.vvh >= (st.guesses.get(v.orientation) || 0) - ARRIVE_PX);

    function update() {
      if (st.stopped) return null;
      watchBar();
      const v = measure(win);
      if (v.zoomed) return zoomedLook(v);
      const steady = steadyFor(v) >= STEADY_MS;
      if (st.held && !arrived(v, steady)) return st.last;   // placed at the last height: the keyboard has not reached it yet
      st.held = false;
      // only a keyboard at rest under a field being typed in is kept: never a step of its slide, nor one going after a blur
      if (v.open && steady && editing(doc)) remember(v.orientation, v.inner - v.vvh);
      // a page a little short with no field focused is the page at rest (a height iOS may leave behind after a close)
      const short = v.inner - v.vvh, seen = !v.open && short > 0 && short <= KB_HOLD_PX && !editing(doc) ? { ...v, vvh: v.inner, vvtop: 0, kb: 0, open: false } : v;
      write(seen); return seen;
    }

    // The home bar glides to its place: drawn one frame where it was (start), then let go (on).
    function glide() {
      mark('glide', 'start');
      frame(() => frame(() => { if (root && isObj(root.dataset) && root.dataset.glide === 'start') mark('glide', 'on'); }));
      later('glide', () => mark('glide', undefined), GLIDE_MS + GLIDE_END_MS);
    }

    // A focus in a message box with the keyboard closed: the page goes at once to the keyboard's last height in this
    // orientation, before iOS decides anything, and holds there until the keyboard reaches it (update) or HOLD_MS passes;
    // with none come while the field kept the focus (a hardware keyboard), that height goes, so no later focus is placed wrong.
    function placeAhead(target) {
      if (!isBox(target) || (st.last && st.last.open)) return false;
      const now = measure(win), guess = st.guesses.get(now.orientation) || 0;
      if (now.open || now.zoomed || guess <= 0) return false;
      const vvh = Math.max(0, now.inner - guess);
      st.held = true;
      if (is(target, GLIDES)) glide();
      later('hold', () => { const late = st.held; st.held = false; const v = update(); if (late && v && !v.open && editing(doc)) forget(now.orientation); }, HOLD_MS);
      write({ ...now, vvh, kb: Math.max(0, now.inner - now.vvtop - vvh), open: true });
      return true;
    }

    // ---- followed every frame while it settles (TD 5c) ----
    const dropFrame = () => { if (st.frame && has(win, 'cancelAnimationFrame')) win.cancelAnimationFrame(st.frame); st.frame = 0; };
    function nextFrame() {
      if (st.frame || !st.settling || st.stopped || !has(win, 'requestAnimationFrame')) return;
      let now = true;   // a callback run at once is no frame: the look just made stands
      const id = win.requestAnimationFrame(() => { if (now) return; st.frame = 0; if (!st.settling || st.stopped) return; update(); nextFrame(); });
      now = false;
      st.frame = id || 0;
    }
    // A second after the last event the loop ends with one more look (with or without frames): the keyboard at rest.
    function settle() {
      later('settle', () => { st.settling = false; dropFrame(); update(); }, SETTLE_MS);
      if (!has(win, 'requestAnimationFrame')) return;
      st.settling = true;
      nextFrame();
    }

    function keyboard() {
      const l = st.stopped ? null : st.last, orientation = measure(win).orientation;
      const up = !st.stopped && (st.held || Boolean(l && (l.open || l.kb > KB_HOLD_PX || (l.kb > 0 && editing(doc)))));
      return { up, kb: l ? l.kb : 0, orientation };
    }

    const listen = (on, type, fn, opts) => { if (!has(on, 'addEventListener')) return; on.addEventListener(type, fn, opts); st.off = [...st.off, () => on.removeEventListener(type, fn, opts)]; };
    const once = () => { update(); }, look = () => { update(); settle(); };
    const vv = isObj(win.visualViewport) ? win.visualViewport : null;
    listen(vv, 'resize', look); listen(vv, 'scroll', look);
    listen(win, 'resize', look);
    listen(doc, 'focusin', e => {
      const t = isObj(e) ? e.target : null;
      if (inHomeTerm(t)) hold(false);
      if (!placeAhead(t)) update();
      settle();
    });
    listen(doc, 'focusout', e => {
      st.held = false;
      update();
      if (!inHomeTerm(isObj(e) ? e.relatedTarget : null)) release();   // the focus left the home's terminal
      later('refocus', once, REFOCUS_MS);
      settle();
    });
    listen(doc, 'scroll', keepStill, { capture: true, passive: true });
    if (doc.readyState === 'loading') listen(doc, 'DOMContentLoaded', once);

    return {
      update, keyboard,
      keyboardGuess: () => st.guesses.get(measure(win).orientation) || 0,
      heldScroll: () => (st.keep ? st.keep.y : null),
      stop() {
        st.stopped = true; st.settling = false; dropFrame();
        st.off.forEach(fn => fn()); st.off = [];
        Object.values(st.timers).forEach(id => { if (has(win, 'clearTimeout')) win.clearTimeout(id); });
        if (st.seen && has(st.seen, 'disconnect')) st.seen.disconnect();
      },
    };
  }

  let current = null;

  /**
   * Follows the visible part of the screen for a page and writes it at once; this page's update(), keyboard() and
   * keyboardGuess() answer from it until it stops. @param {Window} win @param {Document} [doc] @returns {() => void} stops following
   */
  function watch(win, doc) {
    const vp = createViewport({ win, doc });
    current = vp;
    vp.update();
    return () => { vp.stop(); if (current === vp) current = null; };
  }

  /** Measures and writes now (the terminal asks when its room changes). @returns {object|null} what it measured, or null with nothing watched */
  const update = () => (current ? current.update() : null);
  /** Whether the keyboard is up on the page watched (down with none). @returns {{up: boolean, kb: number, orientation: string}} */
  const keyboard = () => (current ? current.keyboard() : { up: false, kb: 0, orientation: measure(typeof window === 'object' ? window : null).orientation });
  /** The keyboard's last height in this orientation, in px, or 0. @returns {number} */
  const keyboardGuess = () => (current ? current.keyboardGuess() : 0);
  /** The home's scroll kept while its terminal is typed in, or null (for tests). @returns {number|null} */
  const heldScroll = () => (current ? current.heldScroll() : null);

  let booted = false;
  /** Starts following a page, once. @param {Window} win */
  function boot(win) {
    if (booted || !isObj(win)) return;
    booted = true;
    try { watch(win, win.document); } catch { booted = false; }
  }

  return Object.freeze({ update, watch, keyboard, keyboardGuess, heldScroll, measure, editing, keepStill, createViewport, boot, KEYBOARD, OFFSET_BUG, GLIDE_MS, GLIDE_END_MS,
    HOLD_MS, REFOCUS_MS, KB_HOLD_PX, SHORT_PX, SETTLE_MS, ARRIVE_PX, STEADY_MS, GUESS_KEY, GUESS, BOX, STILL, EDIT });
}));
