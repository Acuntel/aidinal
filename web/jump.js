// Jump to the newest line (TB decision 3), in every Plain feed and every terminal view, on the phone and the computer.
// The button (jumpHtml, showJump, its look in STYLE): round, with a down arrow, at the bottom right of the view, there only while
// the view is scrolled up more than about one screen line (LINE_PX, or one row of a terminal) from its newest line,
// with a mint dot once new output comes meanwhile. A tap goes to the newest line, smoothly (a terminal glides in whole
// lines, a feed scrolls smoothly) or at once with reduced motion, and the view follows new output again; a press never
// takes the focus, so a phone's keyboard stays up. web/plain-feed.js's createView keeps it for a feed on the computer;
// createTermJump for an xterm (the computer's main orb and orbs, and the phone's Terminal, whose own box also scrolls);
// a feed a page draws from HTML (the phone's Plain) draws the button with its lines and uses awayOf and toEnd. The rest is pure, so tests run it under Node. In a page this is
// window.AidinalJump.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build();
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalJump = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const LINE_PX = 20;          // about one screen line of a feed: closer to its foot than this, it follows the newest line
  const TERM_LINES = 1;        // a terminal one row up still shows its newest line
  const GLIDE_FRAMES = 16;     // a terminal's glide to its newest line: about a quarter of a second at 60 frames a second
  const SCROLL_EVENTS = Object.freeze(['wheel', 'touchend', 'keyup']);
  const WORDS = Object.freeze({ jump: 'Jump to the newest line' });
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const CLASS = /^[a-z][a-z0-9-]{0,30}$/;
  // A down arrow, in the stroke of the page's other icons.
  const DOWN = '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 4.5v10.7M5.2 10.6l4.8 4.8 4.8-4.8" fill="none" stroke="currentColor" '
    + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const STYLE_ID = 'jump-style';
  // In a feed its bar sticks to the foot of the view and takes no room; over a terminal it sits in the view's corner,
  // clear of its scroll bar. Hidden, it is unseen and out of the tab order; it comes and goes by its opacity and a small
  // rise, and a mint dot (new output, never the orange of needs you) says lines came while it was scrolled up.
  const STYLE = [
    '.jump-bar{position:sticky;bottom:0;height:0;z-index:3;pointer-events:none}',
    '.jump-bar.is-over{position:absolute;right:0;bottom:0;width:0}.jump-bar.is-over .jump{right:14px;bottom:12px}',
    '.jump{position:absolute;right:6px;bottom:10px;display:grid;place-items:center;width:30px;height:30px;padding:0;border-radius:50%;border:1px solid #3b5346;',
    'background:rgba(14,21,19,.94);color:#d5e0d9;cursor:pointer;pointer-events:auto;touch-action:manipulation;',
    'box-shadow:0 7px 16px -7px rgba(0,0,0,.8),inset 0 1px 0 rgba(255,255,255,.06);opacity:0;visibility:hidden;transform:translateY(6px) scale(.9);',
    'transition:opacity .2s cubic-bezier(.16,1,.3,1),transform .28s cubic-bezier(.16,1,.3,1),visibility 0s linear .28s,border-color .15s ease,background-color .15s ease}',
    '.jump::before{content:"";position:absolute;inset:-7px;border-radius:50%}',
    // shown, it is as visible as its view: a view hidden by its tab (visibility:hidden) hides it too
    '.jump.is-on{opacity:1;visibility:inherit;transform:none;transition-delay:0s}',
    '.jump:hover{border-color:#6f8f80;background:#142019;color:#eef2ed}.jump:active{transform:translateY(1px)}',
    '.jump:focus-visible{outline:2px solid #c2efd0;outline-offset:2px}',
    '.jump svg{width:15px;height:15px}',
    '.jump-dot{position:absolute;top:-1px;right:-1px;width:9px;height:9px;border-radius:50%;background:#c2efd0;box-shadow:0 0 0 2px #0a0f0e;',
    'transform:scale(0);transition:transform .22s cubic-bezier(.16,1,.3,1)}',
    '.jump.has-dot .jump-dot{transform:scale(1)}',
    '@media (prefers-reduced-motion:reduce){.jump,.jump-dot{transition:none}}',
  ].join('');

  const isObj = v => v !== null && typeof v === 'object';
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const esc = v => String(v).replace(/[&<>"']/g, c => ESC[c]);

  /**
   * The button, hidden until showJump shows it: in a bar that sticks to the foot of a view that scrolls, or ('over') in
   * the corner of a positioned view over a terminal. Its taps carry data-act="jump".
   * @param {string} [cls] one more class for the button
   * @param {''|'over'} [where]
   * @returns {string}
   */
  function jumpHtml(cls = '', where = '') {
    const more = CLASS.test(str(cls)) ? ` ${cls}` : '';
    return `<div class="jump-bar${where === 'over' ? ' is-over' : ''}"><button type="button" class="jump${more}" data-act="jump" aria-label="${esc(WORDS.jump)}" `
      + `title="${esc(WORDS.jump)}" tabindex="-1">${DOWN}<i class="jump-dot" aria-hidden="true"></i></button></div>`;
  }

  /**
   * Shows the button while its view is scrolled up (on), with its dot when new output came meanwhile; hidden it has no
   * dot and is out of the tab order.
   * @param {HTMLElement|null} button
   * @param {{on?: boolean, dot?: boolean}} o
   */
  function showJump(button, o) {
    if (!isObj(button) || !isObj(button.classList)) return;
    const on = isObj(o) && o.on === true;
    button.classList.toggle('is-on', on);
    button.classList.toggle('has-dot', on && o.dot === true);
    button.tabIndex = on ? 0 : -1;
  }

  /**
   * Adds the button's look to a document once (a page that cannot be asked whether it has it gets none).
   * @param {Document} doc
   */
  function style(doc) {
    if (!isObj(doc) || !has(doc, 'createElement') || !has(doc, 'getElementById') || !isObj(doc.head) || doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }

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
      showJump(button, { on, dot });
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
      if (stopped || frame) return;   // one glide at a time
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
    style(x.doc);
    wrap.innerHTML = jumpHtml('', x.where === 'in' ? '' : 'over');
    const bar = wrap.firstElementChild;
    const button = bar && has(bar, 'querySelector') ? bar.querySelector('.jump') : null;
    if (!button) return null;
    x.host.append(bar);
    const kept = createTermJump({ ...x, button });
    const hears = has(x.host, 'addEventListener');
    if (hears) SCROLL_EVENTS.forEach(name => x.host.addEventListener(name, kept.later, { passive: true }));
    const quiet = () => { if (hears && has(x.host, 'removeEventListener')) SCROLL_EVENTS.forEach(name => x.host.removeEventListener(name, kept.later)); };
    return { ...kept, stop() { kept.stop(); quiet(); } };
  }

  return Object.freeze({ jumpHtml, showJump, style, awayOf, linesAway, termAway, glidePlan, toEnd, createTermJump, mountTermJump, STYLE, WORDS, LINE_PX, TERM_LINES,
    GLIDE_FRAMES });
}));
