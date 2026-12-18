// A message box that grows with its words (TB decisions 1 and 2), on the phone, a paired device and the computer. A
// box is a textarea with data-grow and rows="1": it starts one line high and grows line by line as its words wrap or
// new lines are added, so the whole prompt shows, up to 40 percent of the visible height (the visual viewport on a
// phone, so it stays above the keyboard); past that it scrolls inside. Emptied (set), it is one line high again. Its
// look is the page's own: this sets only its height and whether it scrolls. Keys: on a touch device Return makes a new
// line and the send button sends; with a keyboard Enter sends the box's form and Shift with Enter makes a new line; a
// word being composed with an input method is never sent. The computer's orb pages keep their own keys (lib/orb-keys.js)
// and use fit alone. wire(win) runs in a page: it fits a box as it is typed in, every box when the visible height
// changes, and each box a page draws again (its words put back). The rest is pure, so tests run it under Node. In a
// page this is window.AidinalGrow.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalGrow = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const SHARE = 0.4;                                     // the most of the visible height a box takes
  const SELECTOR = 'textarea[data-grow]';
  const TOUCH = '(hover: none) and (pointer: coarse)';   // a phone or a tablet with no mouse
  const COMPOSING = 229;                                 // the keyCode of a key an input method is still composing with
  const ELEMENT = 1;
  const ROUNDING = 2;                                    // px a whole-pixel scrollHeight may read over one line's height

  const isObj = v => v !== null && typeof v === 'object';
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const px = v => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const wired = typeof WeakSet === 'function' ? new WeakSet() : null;

  /**
   * A box's height: its words' height, one line at least, the room at most, past which it scrolls inside.
   * @param {{content?: number, least?: number, most?: number}} o content: the height its words need with its padding and
   *   borders; least: one line's; most: the room (0 when not known)
   * @returns {{height: number, scrolls: boolean}}
   */
  function heightFor(o) {
    const x = isObj(o) ? o : {};
    const content = num(x.content), least = num(x.least), most = num(x.most) || Infinity;
    const cap = Math.max(least, most);
    return { height: Math.ceil(Math.max(least, Math.min(content, cap))), scrolls: content > cap + 0.5 };
  }

  /**
   * The room a box may grow into: 40 percent of the visible height, the visual viewport where there is one (on a phone,
   * the part above the keyboard), else the window; 0 when not known.
   * @param {Window} win
   * @returns {number}
   */
  function mostFor(win) {
    if (!isObj(win)) return 0;
    const seen = isObj(win.visualViewport) ? num(win.visualViewport.height) : 0;
    return Math.floor((seen || num(win.innerHeight)) * SHARE);
  }

  /**
   * What Enter does in a box: 'send' (with a keyboard), 'line' (a new line: Shift with Enter, or Return on a touch
   * device) or '' (not Enter, a word being composed, or Enter with Ctrl, Alt or the Windows or Command key).
   * @param {{key: string, shiftKey?: boolean, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, isComposing?: boolean,
   *   keyCode?: number}|null} e a keydown
   * @param {boolean} touch whether the device has no mouse and a coarse pointer
   * @returns {''|'send'|'line'}
   */
  function keyAction(e, touch) {
    if (!isObj(e) || e.key !== 'Enter' || e.isComposing === true || e.keyCode === COMPOSING) return '';
    if (e.ctrlKey || e.metaKey || e.altKey) return '';
    return touch === true || e.shiftKey ? 'line' : 'send';
  }

  /**
   * Whether the page runs on a touch device: no hover and a coarse pointer.
   * @param {Window} win
   * @returns {boolean}
   */
  function isTouch(win) {
    if (!has(win, 'matchMedia')) return false;
    try { return win.matchMedia(TOUCH).matches === true; } catch { return false; }
  }

  // One line's height with the box's padding and borders, and the borders alone, from its own style.
  function metricsOf(win, el) {
    const cs = has(win, 'getComputedStyle') ? win.getComputedStyle(el) : null;
    if (!isObj(cs)) return { least: 0, border: 0 };
    const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
    const line = px(cs.lineHeight);
    return { least: line ? line + px(cs.paddingTop) + px(cs.paddingBottom) + border : 0, border };
  }

  /**
   * Sizes one box to its words: one line at least, the room at most, scrolling inside only past it.
   * @param {HTMLTextAreaElement} el
   * @param {Window} win
   * @returns {boolean} whether it was sized
   */
  function fit(el, win) {
    if (!isObj(el) || !isObj(el.style) || !isObj(win)) return false;
    // A box that is not laid out (hidden, or on a tab not shown) has no height to read: it is fitted when it shows.
    if (has(el, 'getClientRects') && el.getClientRects().length === 0) return false;
    const m = metricsOf(win, el);
    el.style.height = 'auto';
    // scrollHeight is a whole pixel: words less than ROUNDING over one line are one line, so an empty box never grows a pixel
    const content = num(el.scrollHeight) + m.border, oneLine = m.least > 0 && content - m.least < ROUNDING;
    const size = heightFor({ content: oneLine ? m.least : content, least: m.least, most: mostFor(win) });
    el.style.height = `${size.height}px`;
    el.style.overflowY = size.scrolls ? 'auto' : 'hidden';
    return true;
  }

  /**
   * Puts words in a box and fits it at once: a box emptied after its words were sent is one line high again.
   * @param {HTMLTextAreaElement} el
   * @param {string} text
   * @param {Window} win
   */
  function set(el, text, win) {
    if (!isObj(el)) return;
    el.value = typeof text === 'string' ? text : '';
    fit(el, win);
  }

  const grows = el => has(el, 'matches') && el.matches(SELECTOR);

  /**
   * Fits every box under a part of the page (or the page itself).
   * @param {ParentNode} root
   * @param {Window} win
   */
  function fitAll(root, win) {
    const found = has(root, 'querySelectorAll') ? [...root.querySelectorAll(SELECTOR)] : [];
    (grows(root) ? [root, ...found] : found).forEach(el => fit(el, win));
  }

  // Enter in a box with a form: with a keyboard it sends the form and adds no line. A box with no form of its own (a
  // page that sends it by its own keys, or one for a whole text such as Paste text) keeps Enter as a new line.
  function onKey(win, e) {
    if (!isObj(e) || !grows(e.target)) return;
    const form = e.target.form;
    if (!has(form, 'requestSubmit') || keyAction(e, isTouch(win)) !== 'send') return;
    if (has(e, 'preventDefault')) e.preventDefault();
    form.requestSubmit();
  }

  // Each box a page draws again (its part written anew, its words put back) is fitted before it is painted.
  function watchDrawn(win, doc) {
    if (typeof win.MutationObserver !== 'function' || !isObj(doc.body)) return;
    const seen = new win.MutationObserver(records => {
      for (const r of records) [...(isObj(r) && r.addedNodes ? r.addedNodes : [])].filter(n => isObj(n) && n.nodeType === ELEMENT).forEach(n => fitAll(n, win));
    });
    seen.observe(doc.body, { childList: true, subtree: true });
  }

  /**
   * Wires a page once: a box is fitted as it is typed in, every box when the visible height changes (a phone turned,
   * its keyboard opened), and every box drawn again; with a keyboard Enter sends a box's form.
   * @param {Window} win
   * @returns {boolean} false when the page was wired already, or cannot be
   */
  function wire(win) {
    const doc = isObj(win) ? win.document : null;
    if (!has(doc, 'addEventListener') || (wired && wired.has(win))) return false;
    if (wired) wired.add(win);
    doc.addEventListener('input', e => { if (isObj(e) && grows(e.target)) fit(e.target, win); });
    doc.addEventListener('keydown', e => onKey(win, e));
    const again = () => fitAll(doc, win);
    if (has(win.visualViewport, 'addEventListener')) win.visualViewport.addEventListener('resize', again);
    if (has(win, 'addEventListener')) win.addEventListener('resize', again);
    watchDrawn(win, doc);
    return true;
  }

  return Object.freeze({ heightFor, mostFor, keyAction, isTouch, fit, set, fitAll, wire, SHARE, SELECTOR, TOUCH });
}));
