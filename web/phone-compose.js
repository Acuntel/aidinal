// One message box for the phone, Plain's and the terminal's alike (TD decisions 3, 4 and 13 to 15): one rounded box,
// the + inside it at the left and the microphone inside it at the right. Empty, it is one row; from the first non-space
// character typed, pasted or spoken the words take their own full-width line at its top and the +, the microphone and
// send sit in a row under them, still inside the box. The words grow to six lines, or what 40 percent of the frame
// leaves, then scroll inside; an empty box is one line and never measured. Its focus look is drawn on its own edge, so
// nothing around it can cover it. Both boxes' look comes from one rule list (TEMPLATE) filled with each box's names, so
// they cannot drift. One press rule: a press anywhere in the box but the words never moves the focus, and a first touch
// on words not focused yet focuses them with preventScroll (so iOS pans nothing), turned off for the page's life if iOS
// ever refuses that focus. wire(win) runs Plain's boxes in a page: the shape before any bubble listener hears an input,
// dictated words moved from the hidden voice box into the words at the caret, hardware Enter sends, and a resize or a
// box shown again refits. web/phone-term-compose.js builds the terminal's box on it. Nothing here sends anything; it only
// sets a shape, a height, a caret and the focus. In a page this is window.AidinalPhoneCompose.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const grow = need('AidinalGrow', './grow.js');
  if (!grow) throw new Error('Covort\'s message box needs /web/grow.js, so load it first.');
  const api = build(root, grow);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneCompose = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(root, grow) {
  'use strict';

  const STYLE_ID = 'aidinal-phone-compose';
  const LINE_PX = 22;                 // the words' line
  const LEAST_PX = 36;                // one line with its padding: the words' least height
  const ROWS_MOST = 6;                // the words grow to six lines, then scroll inside
  const MOST_PX = ROWS_MOST * LINE_PX + (LEAST_PX - LINE_PX);
  const SHARE = 0.4;                  // the box at most 40 percent of its frame
  const CHROME_PX = 48;               // the box's own parts around the words: its controls row, padding and edge
  const ROUNDING = 2;                 // px a whole-pixel scrollHeight may read over one line's height
  const WORDS = Object.freeze({ voice: 'Words for the message' });
  const TERM = Object.freeze({ scope: '', box: '.term-compose', words: '.term-compose-box', voice: '.term-compose-voice', voiceBox: '.term-voice-box' });
  const PLAIN = Object.freeze({ scope: 'form.composer ', box: '.msg-box', words: '.msg-words', voice: '.msg-voice', voiceBox: '.msg-voice-box' });
  const TEXT_FONT = '"Segoe UI",system-ui,sans-serif';
  const REC = ':has(.voice-pill:not([hidden]))';   // the microphone records or writes it down (web/phone-voice.js)
  const HOLE = /\{(scope|box|words|voice|voiceBox)\}/g;
  // The shared rules, written only with the five placeholders: {scope} before every complex selector (inside :is too),
  // then {box}, {words}, {voice} and {voiceBox}. No class of either box is named here.
  const TEMPLATE = [
    // the box: the PY composer's family as a grid, 48 px at rest
    '{scope}{box}{position:relative;display:grid;grid-template-columns:36px minmax(0,1fr) auto;grid-template-areas:"plus words voice";column-gap:4px;row-gap:0;',
    'align-items:end;min-height:48px;padding:5px;border:1px solid var(--edge);border-radius:24px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff08;cursor:text;',
    'transition:border-color .15s ease,box-shadow .15s ease}',
    '{scope}{box}[data-shape="stack"]{grid-template-areas:"own own own" "words words words" "plus . voice"}',
    // the focus look on the box's own edge (2 px of the focus colour: its border and a line inside it), never outside it
    '{scope}{box}:has(> {words}:focus-visible){outline:none;border-color:var(--focus);box-shadow:inset 0 0 0 1px var(--focus),inset 0 1px 0 #ffffff08}',
    // the words: 16 px on 22 px lines in the page's text font, iOS's own caret and selection
    '{scope}{words}{grid-area:words;display:block;width:100%;min-width:0;min-height:36px;height:36px;margin:0;padding:7px 4px;border:0;border-radius:0;background:transparent;',
    `color:var(--text);font-family:${TEXT_FONT};font-size:16px;line-height:22px;caret-color:auto;resize:none;overflow-y:hidden;outline:none;box-shadow:none;`,
    '-webkit-appearance:none;appearance:none;scrollbar-width:none;cursor:text}',
    '{scope}{words}::-webkit-scrollbar{display:none;width:0;height:0}',
    '{scope}{words}:focus-visible{outline:none}',
    '{scope}{words}::placeholder{color:var(--muted);opacity:1;white-space:nowrap;overflow:hidden}',
    '{scope}{words}::selection{background-color:Highlight}',
    '{scope}{box}[data-shape="stack"] {words}{padding:7px 8px}',
    // the + at the left and the microphone's part (the mic, Stop, send) at the right; their 44 px hit areas come from phone.html
    '{scope}{box}>.attach{grid-area:plus}',
    '{scope}{voice}{grid-area:voice;display:flex;align-items:center;justify-content:flex-end;gap:4px;min-width:0}',
    // the voice controls, quiet inside the box
    '{scope}{box} .voice-mic{position:relative;width:36px;height:36px;border:0;background:transparent;box-shadow:none;color:var(--soft)}',
    '{scope}{box} .voice-mic:active{background:#1b2923;color:var(--text)}',
    '{scope}{box} .voice-stop{position:relative;width:36px;height:36px;box-shadow:0 0 0 3px #c2efd01f}',
    '{scope}{box} .voice-stop .icon{width:16px;height:16px}',
    '{scope}{box} .voice-pill{height:36px;gap:10px;padding:0 8px 0 0;border:0;border-radius:18px;background:none;box-shadow:none}',
    '{scope}{box} .voice-cancel{position:relative;width:36px;height:36px}',
    ':is({scope}{box} .voice-mic,{scope}{box} .voice-stop,{scope}{box} .voice-cancel)::before{content:"";position:absolute;inset:-4px;border-radius:50%}',
    '{scope}{box} .voice-mic:active,{scope}{box} .voice-stop:active{transform:none}',
    // recording: the pill spans the row over the words (row shape) or takes the controls row (stack shape); the + hides in place
    `{scope}{box}${REC} {voice}{grid-column:1/-1}`,
    `{scope}{box}${REC} .attach{visibility:hidden}`,
    `{scope}{box}[data-shape="row"]${REC} {words}{opacity:0}`,
    // send only beside the mic in the stack shape; the hidden voice box a 16 px field, so an iPhone never zooms
    '{scope}{box}[data-shape="row"] .send{display:none}',
    '{scope}{voiceBox}{font-size:16px}',
    '@media (prefers-reduced-motion:reduce){{scope}{box},{scope}{box} *{transition:none}}',
  ].join('');

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const quietly = fn => { try { fn(); } catch { /* a field that takes no selection: the words are in all the same */ } };

  /**
   * The shared look for one box's names: TEMPLATE with each placeholder replaced.
   * @param {{scope: string, box: string, words: string, voice: string, voiceBox: string}} sel
   * @returns {string}
   */
  const cssFor = sel => TEMPLATE.replace(HOLE, (m, name) => str(isObj(sel) ? sel[name] : ''));

  // Plain's look: the shared rules for its names, send shown with a chip in the row shape, and dimmed words while off.
  const STYLE = cssFor(PLAIN) + 'form.composer:has(.attach-chip) .msg-box[data-shape="row"] .send{display:grid}form.composer .msg-words:disabled{opacity:.6}';

  /**
   * Adds Plain's look to a document once, after the page's own rules.
   * @param {Document} doc
   * @returns {boolean} whether the look is in the page
   */
  function style(doc) {
    if (!isObj(doc) || !has(doc, 'createElement') || !has(doc, 'getElementById') || !isObj(doc.head)) return false;
    if (doc.getElementById(STYLE_ID)) return true;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE;
    doc.head.append(el);
    return true;
  }

  /**
   * The box's shape: one row while the draft holds no non-space character and Claude Code's own words do not show,
   * else the words on their own line at the top; frozen (a key wait), what it was.
   * @param {{draft?: string, own?: string, frozen?: boolean, was?: string}} o
   * @returns {'row'|'stack'}
   */
  function shapeOf(o) {
    const x = isObj(o) ? o : {};
    if (x.frozen === true && (x.was === 'row' || x.was === 'stack')) return x.was;
    return /\S/.test(str(x.draft)) || Boolean(str(x.own)) ? 'stack' : 'row';
  }

  /**
   * The words' most height: six lines, or what 40 percent of the frame leaves after the box's own parts and Claude
   * Code's own line, never under one line; six lines while the frame is not known.
   * @param {{frame?: number, own?: number}} o frame: the frame's height in px; own: Claude Code's own line's height
   * @returns {number}
   */
  function capOf(o) {
    const x = isObj(o) ? o : {};
    const frame = num(x.frame);
    if (!frame) return MOST_PX;
    return Math.max(LEAST_PX, Math.min(MOST_PX, Math.floor(SHARE * frame) - CHROME_PX - num(x.own)));
  }

  /**
   * Sizes the words to their lines, between one line and capOf, scrolling inside past it. An empty box is one line and
   * never measured (a long placeholder cannot grow it); a box that is not laid out is never measured and keeps its height.
   * @param {HTMLTextAreaElement} area
   * @param {{frame?: number, own?: number}} o as capOf
   * @returns {{height: number, scrolls: boolean}|null} null when it was not sized
   */
  function fitWords(area, o) {
    if (!isObj(area) || !isObj(area.style)) return null;
    const put = size => { area.style.height = `${size.height}px`; area.style.overflowY = size.scrolls ? 'auto' : 'hidden'; return size; };
    if (str(area.value) === '') return put({ height: LEAST_PX, scrolls: false });
    if (has(area, 'getClientRects') && area.getClientRects().length === 0) return null;
    area.style.height = 'auto';
    const content = Number(area.scrollHeight) || 0;
    return put(grow.heightFor({ content: content - LEAST_PX < ROUNDING ? LEAST_PX : content, least: LEAST_PX, most: capOf(o) }));
  }

  // ---------- the press rule (decision 4) ----------

  // Per document: the words a first touch armed, and the off switch once iOS refused a focus. Shared by every guard.
  const guards = new WeakMap();
  function guardOf(doc) {
    if (guards.has(doc)) return guards.get(doc);
    const st = { armed: null, off: false };
    guards.set(doc, st);
    if (has(doc, 'addEventListener')) {
      doc.addEventListener('pointerdown', e => { if (!isObj(e) || e.target !== st.armed) st.armed = null; }, true);
      doc.addEventListener('pointercancel', () => { st.armed = null; }, true);   // the touch became a scroll
    }
    return st;
  }
  const inside = (area, t) => t === area || (has(area, 'contains') && Boolean(t) && area.contains(t));
  const onButton = t => Boolean(has(t, 'closest') && t.closest('button'));
  const cancel = e => { if (has(e, 'preventDefault')) e.preventDefault(); };
  function focusEnd(area) {
    area.focus({ preventScroll: true });
    const n = str(area.value).length;
    quietly(() => area.setSelectionRange(n, n));
  }

  /**
   * One box's press rule. down takes pointerdown and mousedown, click takes click; areaOf(e) gives the words of the box
   * the event belongs to, or null for an event that is not this guard's.
   * @param {{doc: Document, areaOf: (e: Event) => HTMLTextAreaElement|null}} o
   * @returns {{down: (e: Event) => void, click: (e: Event) => void}}
   */
  function pressGuard(o) {
    const doc = isObj(o) ? o.doc : null, areaOf = isObj(o) && typeof o.areaOf === 'function' ? o.areaOf : () => null;
    const st = isObj(doc) ? guardOf(doc) : { armed: null, off: true };
    const wordsOf = e => (isObj(e) ? areaOf(e) : null);
    return {
      down(e) {
        const area = wordsOf(e);
        if (!area) return;
        if (!inside(area, e.target)) { cancel(e); return; }   // the +, the mic, send, the padding: the focus stays
        // a mouse or a pen: the caret goes where pressed, and a touch's arm left on these words (a long press) goes with it
        if (e.type === 'pointerdown' && e.pointerType !== 'touch') { if (st.armed === area) st.armed = null; return; }
        if (st.off || doc.activeElement === area || area.disabled) return;
        if (e.type === 'pointerdown') {
          cancel(e);
          st.armed = area;
        } else if (st.armed === area) cancel(e);   // the mousedown after an armed touch
      },
      click(e) {
        const area = wordsOf(e);
        if (!area) return;
        if (inside(area, e.target)) {
          if (st.armed !== area) return;
          st.armed = null;
          focusEnd(area);
          if (doc.activeElement !== area) st.off = true;   // iOS refused: every later first tap is native
          // (a known gap, on the real-test list: a native first tap on the home bar, which glides from where it was, may be panned)
          return;
        }
        if (!onButton(e.target) && has(area, 'focus')) area.focus({ preventScroll: true });
      },
    };
  }

  // ---------- Plain's boxes in a page ----------

  const wired = new WeakSet(), seen = new WeakSet(), widths = new WeakMap(), observers = new WeakMap();
  const plainBox = el => {
    const box = has(el, 'closest') ? el.closest('.msg-box') : null;
    return box && has(box, 'closest') && box.closest('form.composer') && !box.closest('.term-compose') ? box : null;
  };
  const isPart = (el, cls) => has(el, 'matches') && el.matches(cls) && Boolean(plainBox(el));
  const wordsIn = box => (box && has(box, 'querySelector') ? box.querySelector('.msg-words') : null);
  const frameOf = win => (isObj(win) ? num(isObj(win.visualViewport) ? win.visualViewport.height : 0) || num(win.innerHeight) : 0);
  const laidOut = el => !has(el, 'getClientRects') || el.getClientRects().length > 0;

  // One ResizeObserver a window: a box whose width goes from 0 to more was shown, so its words are fitted at once.
  function watchShown(box, win) {
    if (seen.has(box) || !isObj(win) || typeof win.ResizeObserver !== 'function') return;
    seen.add(box);
    widths.set(box, laidOut(box) ? 1 : 0);
    if (!observers.has(win)) {
      observers.set(win, new win.ResizeObserver((entries, observer) => (entries || []).forEach(en => {
        const target = en.target;
        if (!target.isConnected) { observer.unobserve(target); return; }
        const was = widths.get(target) || 0, now = num(en.contentRect && en.contentRect.width);
        widths.set(target, now);
        if (!was && now) sync(wordsIn(target), win);
      })));
    }
    observers.get(win).observe(box);
  }

  /**
   * Sets a Plain box's shape from its words, then fits them to the visible height; a box seen for the first time is
   * watched, so one fitted while hidden is fitted again the moment it shows.
   * @param {HTMLTextAreaElement} area
   * @param {Window} win
   */
  function sync(area, win) {
    if (!isObj(area)) return;
    const box = plainBox(area);
    if (box) {
      const shape = shapeOf({ draft: area.value });
      if (box.getAttribute('data-shape') !== shape) box.setAttribute('data-shape', shape);
      watchShown(box, win);
    }
    fitWords(area, { frame: frameOf(win) });
  }

  /**
   * Puts words in a Plain box and syncs it (grow.set's signature, so the sender takes this module as its grow).
   * @param {HTMLTextAreaElement} area
   * @param {string} text
   * @param {Window} win
   */
  function set(area, text, win) {
    if (!isObj(area)) return;
    area.value = str(text);
    sync(area, win);
  }

  // Words phone-voice wrote into the hidden voice box go into the box's words at their caret (with phone-voice's own
  // insertWords, else at the end after one space), the words hear an input, and the hidden box is emptied.
  const atEnd = (value, said) => { const v = value && !/\s$/.test(value) ? `${value} ${said}` : value + said; return { value: v, caret: v.length }; };
  function moveDictated(voiceBox, win) {
    const area = wordsIn(plainBox(voiceBox)), said = str(voiceBox.value).trim();
    if (area && said) {
      const v = (isObj(win) && win.AidinalPhoneVoice) || root.AidinalPhoneVoice;
      const next = has(v, 'insertWords') ? v.insertWords(str(area.value), area.selectionStart, area.selectionEnd, said) : atEnd(str(area.value), said);
      area.value = next.value;
      quietly(() => area.setSelectionRange(next.caret, next.caret));
      const Ev = (isObj(win) && win.Event) || root.Event;
      if (typeof Ev === 'function') area.dispatchEvent(new Ev('input', { bubbles: true }));
    }
    voiceBox.value = '';
    quietly(() => voiceBox.setSelectionRange(0, 0));
  }

  function onInput(win, e) {
    const t = isObj(e) ? e.target : null;
    if (isPart(t, '.msg-words')) sync(t, win);
    else if (isPart(t, '.msg-voice-box')) moveDictated(t, win);
  }
  function onKey(win, e) {
    const t = isObj(e) ? e.target : null;
    if (!isPart(t, '.msg-words') || grow.keyAction(e, grow.isTouch(win)) !== 'send') return;
    const form = t.closest('form.composer');
    if (!has(form, 'requestSubmit')) return;
    cancel(e);
    form.requestSubmit();
  }
  function refitAll(win, doc) {
    if (has(doc, 'querySelectorAll')) [...doc.querySelectorAll('form.composer .msg-words')].forEach(a => sync(a, win));
  }

  /**
   * Runs Plain's boxes in a page, once a window: its look, the shape and fit on every input (before any bubble listener),
   * dictated words, hardware Enter, the press rule, and a refit on every resize. The terminal's box is never touched.
   * @param {Window} win
   * @returns {boolean} false when the window was wired already, or cannot be
   */
  function wire(win) {
    const doc = isObj(win) ? win.document : null;
    if (!has(doc, 'addEventListener') || wired.has(win)) return false;
    wired.add(win);
    style(doc);
    doc.addEventListener('input', e => onInput(win, e), true);
    doc.addEventListener('keydown', e => onKey(win, e));
    const guard = pressGuard({ doc, areaOf: e => wordsIn(plainBox(e.target)) });
    ['pointerdown', 'mousedown'].forEach(type => doc.addEventListener(type, guard.down, true));
    doc.addEventListener('click', guard.click, true);
    const again = () => refitAll(win, doc);
    if (has(win.visualViewport, 'addEventListener')) win.visualViewport.addEventListener('resize', again);
    if (has(win, 'addEventListener')) win.addEventListener('resize', again);
    return true;
  }

  return Object.freeze({
    LINE_PX, LEAST_PX, ROWS_MOST, MOST_PX, SHARE, CHROME_PX, ROUNDING, STYLE_ID, WORDS, TERM, PLAIN, TEMPLATE, STYLE,
    cssFor, style, shapeOf, capOf, fitWords, pressGuard, wire, sync, set,
  });
}));
