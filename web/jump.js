// Jump to the newest line (TB decision 3) for a terminal and for a feed a page draws from HTML. The button is
// web/plain-feed.js's (jumpHtml, showJump): round, with a down arrow, at the bottom right of the view, there only while
// the view is scrolled up more than about one screen line (LINE_PX, or one row of a terminal) from its newest line,
// with a mint dot once new output comes meanwhile. A tap goes to the newest line, smoothly (a terminal glides in whole
// lines, a feed scrolls smoothly) or at once with reduced motion, and the view follows new output again; a press never
// takes the focus, so a phone's keyboard stays up. createTermJump keeps it for an xterm (the computer's main orb and
// orbs, and the phone's Terminal, whose own box also scrolls); a feed a page draws from HTML (the phone's Plain) uses
// awayOf and toEnd and draws the button with its lines. The rest is pure, so tests run it under Node. In a page this is
// window.AidinalJump.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const feed = need('AidinalPlainFeed', './plain-feed.js');
  if (!feed) throw new Error('The jump button needs /web/plain-feed.js, so load it first.');
  const api = build(feed);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalJump = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(feed) {
  'use strict';

  const LINE_PX = 20;          // about one screen line of a feed: closer to its foot than this, it follows the newest line
  const TERM_LINES = 1;        // a terminal one row up still shows its newest line
  const GLIDE_FRAMES = 16;     // a terminal's glide to its newest line: about a quarter of a second at 60 frames a second
  const SCROLL_EVENTS = Object.freeze(['wheel', 'touchend', 'keyup']);

  const isObj = v => v !== null && typeof v === 'object';
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';

  /**
   * Whether a scrolled box is away from its newest line by more than about one screen line.
   * @param {{scrollTop: number, clientHeight: number, scrollHeight: number}|null} box
   * @param {number} [px]
   * @returns {boolean}
   */
  function awayOf(box, px = LINE_PX) {
    if (!isObj(box)) return false;
    return num(box.scrollHeight) - num(box.clientHeight) - num(box.scrollTop) > px;
  }

  /**
   * How many rows a terminal is scrolled up from its newest line.
   * @param {{buffer: {active: {viewportY: number, baseY: number}}}} term an xterm
   * @returns {number}
   */
  function linesAway(term) {
    const b = isObj(term) && isObj(term.buffer) && isObj(term.buffer.active) ? term.buffer.active : null;
    return b ? Math.max(0, num(b.baseY) - num(b.viewportY)) : 0;
  }

  /** Whether a terminal is scrolled up past its newest line. @param {object} term @returns {boolean} */
  const termAway = term => linesAway(term) > TERM_LINES;

  /**
   * The rows a terminal's glide passes through, one a frame: fast at first, slowing to the newest line, which it ends
   * on exactly.
   * @param {number} from the row it shows now
   * @param {number} to the newest line's row
   * @param {number} frames
   * @returns {number[]}
   */
  function glidePlan(from, to, frames) {
    const a = Math.round(num(from)), b = Math.round(num(to)), n = Math.floor(num(frames));
    if (a === b || n < 1) return [b];
    const ease = t => 1 - (1 - t) ** 3;
    return Array.from({ length: n }, (_, i) => (i === n - 1 ? b : Math.round(a + (b - a) * ease((i + 1) / n))));
  }

  /**
   * Scrolls a feed to its newest line: smoothly, or at once with reduced motion.
   * @param {{scrollHeight: number, scrollTo?: Function, scrollTop?: number}} box
   * @param {boolean} still reduced motion
   */
  function toEnd(box, still) {
    if (!isObj(box)) return;
    if (has(box, 'scrollTo')) box.scrollTo({ top: num(box.scrollHeight), behavior: still ? 'auto' : 'smooth' });
    else box.scrollTop = num(box.scrollHeight);
  }

  // A press on the button never takes the focus from the box or the terminal being typed in.
  const keepFocus = e => { if (has(e, 'preventDefault')) e.preventDefault(); };

  /**
   * Keeps a terminal's button: shown while the terminal (or its own scrolled box, on the phone) is away from its newest
   * line, with a dot once new output comes meanwhile; tapped, it glides there.
   * @param {{term: object, button: HTMLElement, win: Window, still?: () => boolean, box?: HTMLElement|null, onJump?: () => void}} o
   *   term: an xterm (onScroll, onWriteParsed, scrollToLine, scrollToBottom); box: a box around it that scrolls too
   * @returns {{button: HTMLElement, update: () => boolean, jump: () => void, stop: () => void}}
   */
  function createTermJump(o) {
    const { term, button, box = null } = o;
    const win = isObj(o.win) ? o.win : {};
    const still = typeof o.still === 'function' ? o.still : () => false;
    let dot = false, frame = 0, stopped = false;
    const away = () => termAway(term) || awayOf(box);
    function update() {
      if (stopped) return false;
      const on = away();
      if (!on) dot = false;
      feed.showJump(button, { on, dot });
      return on;
    }
    const later = () => { if (has(win, 'requestAnimationFrame')) win.requestAnimationFrame(update); else update(); };
    const heard = [has(term, 'onScroll') ? term.onScroll(update) : null, has(term, 'onWriteParsed') ? term.onWriteParsed(() => { if (away()) dot = true; update(); }) : null];
    if (has(box, 'addEventListener')) box.addEventListener('scroll', update, { passive: true });
    function finish() {
      frame = 0;
      if (has(term, 'scrollToBottom')) term.scrollToBottom();
      dot = false;
      update();
      if (typeof o.onJump === 'function') o.onJump();
    }
    function jump() {
      if (stopped) return;
      if (box) box.scrollTop = num(box.scrollHeight);
      const b = isObj(term) && isObj(term.buffer) ? term.buffer.active : null;
      if (still() || !b || !has(win, 'requestAnimationFrame') || !has(term, 'scrollToLine')) { finish(); return; }
      const plan = glidePlan(b.viewportY, b.baseY, GLIDE_FRAMES);
      const step = i => { if (stopped) return; if (i >= plan.length) { finish(); return; } term.scrollToLine(plan[i]); frame = win.requestAnimationFrame(() => step(i + 1)); };
      step(0);
    }
    if (has(button, 'addEventListener')) {
      button.addEventListener('pointerdown', keepFocus);
      button.addEventListener('mousedown', keepFocus);
      button.addEventListener('click', jump);
    }
    update();
    return {
      button, update, jump, later,
      stop() {
        stopped = true;
        heard.forEach(d => { if (has(d, 'dispose')) d.dispose(); });
        if (frame && has(win, 'cancelAnimationFrame')) win.cancelAnimationFrame(frame);
      },
    };
  }

  /**
   * Puts a terminal's button in the corner of its view and keeps it: over the terminal in a positioned host, or (where
   * 'in') at the foot of a host that scrolls, as in a feed. A wheel, a touch or a key there looks again a frame later,
   * as xterm scrolls by itself.
   * @param {{term: object, host: HTMLElement, doc: Document, win: Window, still?: () => boolean, box?: HTMLElement|null,
   *   onJump?: () => void, where?: 'over'|'in'}} o
   * @returns {ReturnType<typeof createTermJump>|null} null with no terminal or no place for it
   */
  function mountTermJump(o) {
    const x = isObj(o) ? o : {};
    if (!isObj(x.term) || !has(x.host, 'append') || !has(x.doc, 'createElement')) return null;
    const wrap = x.doc.createElement('div');
    wrap.innerHTML = feed.jumpHtml('', x.where === 'in' ? '' : 'over');
    const bar = wrap.firstElementChild;
    const button = bar && has(bar, 'querySelector') ? bar.querySelector('.jump') : null;
    if (!button) return null;
    x.host.append(bar);
    const kept = createTermJump({ ...x, button });
    if (has(x.host, 'addEventListener')) SCROLL_EVENTS.forEach(name => x.host.addEventListener(name, kept.later, { passive: true }));
    return kept;
  }

  return Object.freeze({ awayOf, linesAway, termAway, glidePlan, toEnd, createTermJump, mountTermJump, LINE_PX, TERM_LINES, GLIDE_FRAMES, WORDS: { jump: feed.WORDS.jump } });
}));
