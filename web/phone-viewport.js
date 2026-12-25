// The visible part of the screen, for the whole phone page (PY decision 10). On an iPhone the keyboard does not make the
// page smaller: it covers the bottom of it, and the visual viewport is what is left. This module is the one writer of
// what the page's styles follow: --vvh and --vvtop (the visual viewport's height and top), --kb (how much of the page is
// under the keyboard: innerHeight - vvtop - vvh, never below 0) and html[data-keyboard="open"] (the visual viewport is
// under 80 percent of the window), each time the visual viewport resizes or scrolls, the window resizes, the focus
// moves, and again 300 ms after a focusout. iOS 26 can leave a stale offsetTop behind once the keyboard has gone, so
// with the visual viewport at 95 percent of the window or more its top counts as 0. The keyboard's height is kept for
// each orientation: iOS says where the keyboard is only once it has finished sliding up, so a focus in a message box
// places the page at once at the last height seen (html[data-glide] lets the bar glide there with the keyboard) and
// holds that until the keyboard answers, or a second has passed with none (a hardware keyboard). Pinch zoom shrinks the
// visual viewport as a keyboard does, so a zoomed page is read at its unzoomed height (height times scale), keeps no
// keyboard height and places nothing ahead: with the keyboard down it rests, with it up the last state stays. A Plain
// feed at its newest line stays at it when the visible part changes. --bar-h is the home bar's height, followed with a
// ResizeObserver, for the wide layout's reserve. The terminal (web/phone-term.js) asks update() whenever its own room
// changes. In a page this is window.AidinalPhoneViewport and boots itself; Node loads it with require, for tests.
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
  const GLIDE_MS = 250;         // the bar's glide to the keyboard's last height (phone.html's transition is this long)
  const GLIDE_END_MS = 120;     // the glide's mark stays this much longer: its two first frames, and its last is never cut
  const HOLD_MS = 1000;         // a placement at the last height waits this long for the keyboard to say where it is
  const REFOCUS_MS = 300;       // after a focusout, looked at again this much later: the keyboard has gone, or another box has the focus
  const END_PX = 2;             // a feed scrolled within this of its foot is at its newest line
  const BOX = 'form.composer textarea';                // a message box: the home's, or an orb sheet's
  const BAR = '#app > [data-part="composer"]';         // the home bar
  const FEEDS = '.plain';

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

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

  // A feed at its newest line, so it can be kept there once the visible part has changed.
  const atEnd = el => isObj(el) && num(el.scrollTop) + num(el.clientHeight) >= num(el.scrollHeight) - END_PX;
  const feedsAtEnd = doc => (has(doc, 'querySelectorAll') ? [...doc.querySelectorAll(FEEDS)].filter(atEnd) : []);
  const isBox = el => has(el, 'matches') && el.matches(BOX);

  /**
   * Follows the visible part of the screen for one page. Listening starts at once; nothing is written until update().
   * @param {{win: Window, doc?: Document}} o
   * @returns {{update: () => object|null, keyboardGuess: () => number, stop: () => void}} update: measures and writes,
   *   and gives what it measured (null once stopped); keyboardGuess: the keyboard's last height in this orientation, 0
   *   when none was seen
   */
  function createViewport(o) {
    const win = isObj(o) ? o.win : null;
    if (!isObj(win)) throw new Error('The visible part of the screen needs a window to follow.');
    const doc = isObj(o.doc) ? o.doc : isObj(win.document) ? win.document : {};
    const root = isObj(doc.documentElement) ? doc.documentElement : null;
    const st = { guesses: new Map(), held: false, last: null, bar: null, seen: null, timers: { hold: 0, glide: 0, refocus: 0 }, stopped: false, off: [] };
    const set = (k, v) => { if (root && has(root.style, 'setProperty')) root.style.setProperty(k, v); };
    const mark = (k, v) => { if (root && isObj(root.dataset)) { if (v === undefined) delete root.dataset[k]; else root.dataset[k] = v; } };
    const later = (k, fn, ms) => { if (has(win, 'clearTimeout')) win.clearTimeout(st.timers[k]); st.timers[k] = has(win, 'setTimeout') ? win.setTimeout(fn, ms) : 0; };
    const frame = fn => (has(win, 'requestAnimationFrame') ? win.requestAnimationFrame(fn) : fn());

    function barHeight() {
      if (!has(st.bar, 'getBoundingClientRect')) return;
      set('--bar-h', `${Math.round(num(st.bar.getBoundingClientRect().height))}px`);
    }
    // The home bar is in the page's markup, so it is found once the page has it, and followed from then on.
    function watchBar() {
      if (!st.bar && has(doc, 'querySelector')) st.bar = doc.querySelector(BAR);
      if (!st.bar || st.seen) return;
      if (typeof win.ResizeObserver === 'function') { st.seen = new win.ResizeObserver(barHeight); st.seen.observe(st.bar); }
      barHeight();   // at once, and on each look where there is no ResizeObserver
    }

    function write(v) {
      const ends = st.last && st.last.vvh !== v.vvh ? feedsAtEnd(doc) : [];
      set('--vvh', `${v.vvh}px`);
      set('--vvtop', `${v.vvtop}px`);
      set('--kb', `${v.kb}px`);
      mark('keyboard', v.open ? 'open' : '');
      st.last = v;
      if (ends.length) frame(() => ends.forEach(el => { el.scrollTop = num(el.scrollHeight); }));
    }

    // Zoomed, the page keeps no keyboard height: with the keyboard up the last state stays (the keyboard as last seen
    // unzoomed); with it down, or with nothing seen yet, the page rests at the window's height with nothing under it.
    function zoomedLook(v) {
      if ((v.open || st.held) && st.last) return st.last;
      const rest = { ...v, vvh: v.inner, vvtop: 0, kb: 0, open: false };
      write(rest);
      return rest;
    }

    function update() {
      if (st.stopped) return null;
      watchBar();
      const v = measure(win);
      if (v.zoomed) return zoomedLook(v);
      if (v.open) {
        st.guesses = new Map([...st.guesses, [v.orientation, v.inner - v.vvh]]);
        st.held = false;
      } else if (st.held) return st.last;   // placed at the last height: the keyboard has not said where it is yet
      write(v);
      return v;
    }

    // A focus in a message box with the keyboard closed: the page goes at once to the keyboard's last height in this
    // orientation, gliding, and holds there until the keyboard answers or HOLD_MS passes.
    function placeAhead(target) {
      if (!isBox(target) || (st.last && st.last.open)) return false;
      const now = measure(win), guess = st.guesses.get(now.orientation) || 0;
      if (now.open || now.zoomed || guess <= 0) return false;
      const vvh = Math.max(0, now.inner - guess);
      st.held = true;
      // start: an orb sheet's bar is drawn one frame where it was; on: let go, it glides (the home bar glides from the first)
      mark('glide', 'start');
      frame(() => frame(() => { if (root && isObj(root.dataset) && root.dataset.glide === 'start') mark('glide', 'on'); }));
      later('glide', () => mark('glide', undefined), GLIDE_MS + GLIDE_END_MS);
      later('hold', () => { st.held = false; update(); }, HOLD_MS);
      write({ ...now, vvh, kb: Math.max(0, now.inner - now.vvtop - vvh), open: true });
      return true;
    }

    const listen = (on, type, fn) => { if (!has(on, 'addEventListener')) return; on.addEventListener(type, fn); st.off = [...st.off, () => on.removeEventListener(type, fn)]; };
    const look = () => { update(); };
    const vv = isObj(win.visualViewport) ? win.visualViewport : null;
    listen(vv, 'resize', look);
    listen(vv, 'scroll', look);
    listen(win, 'resize', look);
    listen(doc, 'focusin', e => { if (!placeAhead(isObj(e) ? e.target : null)) update(); });
    listen(doc, 'focusout', () => { st.held = false; update(); later('refocus', look, REFOCUS_MS); });
    if (doc.readyState === 'loading') listen(doc, 'DOMContentLoaded', look);

    return {
      update,
      keyboardGuess: () => st.guesses.get(measure(win).orientation) || 0,
      stop() {
        st.stopped = true;
        st.off.forEach(fn => fn());
        st.off = [];
        Object.values(st.timers).forEach(id => { if (has(win, 'clearTimeout')) win.clearTimeout(id); });
        if (st.seen && has(st.seen, 'disconnect')) st.seen.disconnect();
      },
    };
  }

  let current = null;

  /**
   * Follows the visible part of the screen for a page and writes it at once; this page's update() and keyboardGuess()
   * answer from it until it stops.
   * @param {Window} win
   * @param {Document} [doc]
   * @returns {() => void} stops following
   */
  function watch(win, doc) {
    const vp = createViewport({ win, doc });
    current = vp;
    vp.update();
    return () => { vp.stop(); if (current === vp) current = null; };
  }

  /** Measures and writes now (the terminal asks when its room changes). @returns {object|null} what it measured, or null with nothing watched */
  const update = () => (current ? current.update() : null);
  /** The keyboard's last height in this orientation, in px, or 0. @returns {number} */
  const keyboardGuess = () => (current ? current.keyboardGuess() : 0);

  let booted = false;
  /**
   * Starts following a page, once.
   * @param {Window} win
   */
  function boot(win) {
    if (booted || !isObj(win)) return;
    booted = true;
    try { watch(win, win.document); } catch { booted = false; }
  }

  return Object.freeze({ update, watch, keyboardGuess, measure, createViewport, boot, KEYBOARD, OFFSET_BUG, GLIDE_MS, GLIDE_END_MS, HOLD_MS, REFOCUS_MS });
}));
