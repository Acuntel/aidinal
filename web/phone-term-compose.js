// Covort's own box at the foot of the phone terminal on a touch screen (TC decisions 6 to 10), in place of Claude
// Code's own input box, which the crop hides: one rounded box in the PY composer's family, inside the terminal's frame
// under the transcript, with the + inside it at the left and the microphone (and send, while there are words) inside it
// at the right. Empty, it is one row: + | words | mic. From the first non-space character typed, pasted or spoken (set
// in the box's own input handler, never a frame later), the words take their own full-width line at its top and the +
// and the mic sit in a row under them, still inside the box. The words grow with web/grow.js heightFor to six lines, or
// what 40 percent of the frame leaves, then scroll inside; their caret, selection and handles are iOS's own blue. Words
// Claude Code already holds in its line (a photo's path from the +, words typed on the computer) show as a read-only
// grey line above them; the older shape's commands list (drawn under Claude Code's box, so hidden by the crop) shows
// just above the box. During a key wait the box stays exactly where it is, dimmed, its set-aside words a half-strength
// mirror. web/phone-voice.js puts its mic, Stop and pill in the box's microphone part (the hidden voice box marked
// data-voice) and its note inside the box; web/phone-attach.js owns the +. A press anywhere in the box but the words
// never moves the focus. Everything is made with createElement and set as properties, never markup, except the two
// constant icons. web/phone-term-field.js types into it. In a page this is window.AidinalPhoneTermCompose.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const grow = need('AidinalGrow', './grow.js');
  if (!grow) throw new Error('Covort\'s box in the terminal needs /web/grow.js, so load it first.');
  const api = build(grow);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermCompose = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(grow) {
  'use strict';

  const STYLE_ID = 'aidinal-phone-term-compose';
  const LINE_PX = 22;                 // the words' line
  const LEAST_PX = 36;                // one line with its padding: the words' least height
  const ROWS_MOST = 6;                // the words grow to six lines, then scroll inside
  const MOST_PX = ROWS_MOST * LINE_PX + (LEAST_PX - LINE_PX);
  const SHARE = 0.4;                  // the box at most 40 percent of the terminal's frame
  const CHROME_PX = 48;               // the box's own parts around the words: its controls row, padding and edge
  const ROUNDING = 2;                 // px a whole-pixel scrollHeight may read over one line's height
  const OWN_INSET_PX = 7;             // Claude Code's own line sits this far under the box's top padding (a margin, outside its clip)
  const ABOVE_Z = 10;                 // the list and the note: over the text layer (6), xterm's helpers (7), the crop (8), Jump and the corner (9)
  const MENU_MOST = 6;                // commands shown at once
  const OWN_MOST = 2000;              // characters of Claude Code's own words kept, from their end
  const NAME = /^\/[A-Za-z][A-Za-z0-9_:-]{0,39}$/;
  const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
  const WORDS = Object.freeze({
    placeholder: 'Message Claude Code',
    label: 'Your message to Claude Code. Return sends it.',
    own: 'These words are in Claude Code\'s line already, and Return sends them with yours.',
    menu: 'Commands that match what you typed',
    send: 'Send',
    attach: 'Add a photo or file to the terminal',
    voice: 'Words for the terminal',
  });
  // Fixed for the box's whole life: iOS reads a field's keyboard traits only when it takes the focus.
  const TRAITS = Object.freeze({ rows: '1', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true', autocomplete: 'off', enterkeyhint: 'send',
    placeholder: WORDS.placeholder, 'aria-label': WORDS.label });
  // The microphone's hidden box, exactly as the view made it before (web/phone-voice.js finds it by data-voice).
  const VOICE_TRAITS = Object.freeze({ 'data-voice': 'term', tabindex: '-1', 'aria-hidden': 'true', rows: '1', autocomplete: 'off', autocorrect: 'off',
    autocapitalize: 'off', spellcheck: 'false', 'aria-label': WORDS.voice });
  // The PY box's own icons (web/phone-sheet.js PLUS_ICON and SEND_ICON): constant markup, the only markup here.
  const ICONS = Object.freeze({
    plus: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.25v11.5M4.25 10h11.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    send: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.8M5.2 9.4L10 4.6l4.8 4.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  });
  const TEXT_FONT = '"Segoe UI",system-ui,sans-serif';
  const REC = ':has(.voice-pill:not([hidden]))';   // the microphone records or writes it down (web/phone-voice.js)
  const STYLE = [
    // the box: the PY composer's field (phone.html .composer-field) as a grid, 48 px at rest, 2 px under the transcript
    '.term-compose{position:relative;display:grid;grid-template-columns:36px minmax(0,1fr) auto;grid-template-areas:"plus words voice";column-gap:4px;row-gap:0;',
    'align-items:end;min-height:48px;margin:2px 0 0;padding:5px;border:1px solid var(--edge);border-radius:24px;background:var(--panel);',
    'box-shadow:inset 0 1px 0 #ffffff08;cursor:text;transition:border-color .15s ease}',
    '.term-compose[data-shape="stack"]{grid-template-areas:"own own own" "words words words" "plus . voice"}',
    '.term-compose:has(> .term-compose-box:focus-visible){outline:2px solid var(--focus);outline-offset:2px}',
    // the words: 16 px on 22 px lines in the page's text font, iOS's own caret and selection
    `.term-compose-box{grid-area:words;display:block;width:100%;min-width:0;min-height:36px;height:36px;margin:0;padding:7px 4px;border:0;border-radius:0;background:transparent;`,
    `color:var(--text);font-family:${TEXT_FONT};font-size:16px;line-height:22px;caret-color:auto;resize:none;overflow-y:hidden;outline:none;box-shadow:none;`,
    '-webkit-appearance:none;appearance:none;scrollbar-width:none;cursor:text}',
    '.term-compose-box::-webkit-scrollbar{display:none;width:0;height:0}',
    '.term-compose-box:focus-visible{outline:none}',
    '.term-compose-box::placeholder{color:var(--muted);opacity:1}',
    '.term-compose-box::selection{background-color:Highlight}',
    '.term-compose[data-shape="stack"] .term-compose-box{padding:7px 8px}',
    // Claude Code's own words: one read-only grey line above the words, two at most, the end near its caret in view; no
    // padding, so the clip edge is the text's own edge and a third line pushed out at the top never shows cut
    `.term-compose-own{grid-area:own;display:flex;flex-direction:column;justify-content:flex-end;max-height:${2 * LINE_PX}px;overflow:hidden;`,
    `margin:${OWN_INSET_PX}px 8px 0;padding:0;`,
    `color:var(--soft);font-family:${TEXT_FONT};font-size:16px;line-height:22px;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:none;user-select:none}`,
    // the words set aside in a key wait, at half strength in the words' own place
    `.term-compose-held{grid-area:words;align-self:stretch;margin:0;padding:7px 4px;overflow:hidden;color:var(--text);opacity:.5;font-family:${TEXT_FONT};`,
    'font-size:16px;line-height:22px;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;-webkit-user-select:none;user-select:none}',
    '.term-compose[data-shape="stack"] .term-compose-held{padding:7px 8px}',
    // the + at the left and the microphone's part (the mic, Stop, send) at the right; their 44 px hit areas come from phone.html
    '.term-compose>.attach{grid-area:plus}',
    '.term-compose-voice{grid-area:voice;display:flex;align-items:center;justify-content:flex-end;gap:4px;min-width:0}',
    // phone.html makes the voice controls quiet only in .composer-field and .rmn-row: re-declared here
    '.term-compose .voice-mic{position:relative;width:36px;height:36px;border:0;background:transparent;box-shadow:none;color:var(--soft)}',
    '.term-compose .voice-mic:active{background:#1b2923;color:var(--text)}',
    '.term-compose .voice-stop{position:relative;width:36px;height:36px;box-shadow:0 0 0 3px #c2efd01f}',
    '.term-compose .voice-stop .icon{width:16px;height:16px}',
    '.term-compose .voice-pill{height:36px;gap:10px;padding:0 8px 0 0;border:0;border-radius:18px;background:none;box-shadow:none}',
    '.term-compose .voice-cancel{position:relative;width:36px;height:36px}',
    ':is(.term-compose .voice-mic,.term-compose .voice-stop,.term-compose .voice-cancel)::before{content:"";position:absolute;inset:-4px;border-radius:50%}',
    '.term-compose .voice-mic:active,.term-compose .voice-stop:active{transform:none}',
    // recording: the pill spans the row over the words (row shape) or takes the controls row (stack shape); the + hides in place
    `.term-compose${REC} .term-compose-voice{grid-column:1/-1}`,
    `.term-compose${REC} .attach{visibility:hidden}`,
    `.term-compose[data-shape="row"]${REC} .term-compose-box{opacity:0}`,
    // what went wrong with a recording: a card above the box at its left, clear of Jump's corner. It and the commands list
    // lie over the transcript's bottom rows, so they rise above everything the frame stacks there; the box itself takes
    // no z-index (it would make its own stacking context and cover PY's pick row, z 8, that lies over it)
    `.term-compose>.voice-note{position:absolute;left:0;bottom:calc(100% + 8px);z-index:${ABOVE_Z};max-width:min(calc(100% - 52px),330px);margin:0;padding:8px 12px;`,
    'border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 8px 20px -10px #000}',
    // a key wait: the box stays where it is, dimmed; the words keep the focus unseen; the controls hide in place
    '.term-compose.is-waiting{border-color:var(--line)}',
    '.term-compose.is-waiting .term-compose-box{opacity:0}',
    '.term-compose.is-waiting :is(.attach,.send,.voice-mic){visibility:hidden}',
    // the older shape's commands list, just above the box
    `.term-compose-menu{position:absolute;left:0;right:0;bottom:calc(100% + 6px);z-index:${ABOVE_Z};display:flex;flex-direction:column;gap:2px;padding:4px;`,
    'border:1px solid var(--edge);border-radius:16px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff08,0 8px 20px -10px #000}',
    '.term-compose-cmd{display:flex;align-items:center;gap:10px;min-width:0;min-height:44px;margin:0;padding:0 12px;border:0;border-radius:12px;background:none;',
    'color:var(--text);text-align:left;cursor:pointer;touch-action:manipulation;transition:background-color .15s ease}',
    '.term-compose-cmd[aria-current="true"]{background:#1b2923}',
    '.term-compose-cmd:active{background:#1b2923}',
    '.term-compose-cmd-name{flex:none;min-width:9ch;font:14px/1.2 Consolas,monospace;color:var(--text)}',
    '.term-compose-cmd-say{flex:1;min-width:0;color:var(--muted);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '@media (prefers-reduced-motion:reduce){.term-compose,.term-compose *{transition:none}}',
  ].join('');

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const idOf = orb => str(orb).replace(/[^A-Za-z0-9_-]/g, '');
  const heightOf = el => (has(el, 'getBoundingClientRect') ? num(el.getBoundingClientRect().height) : 0);

  /**
   * Adds the box's look to a document once, after the page's own rules.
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
   * The words' most height: six lines, or what 40 percent of the terminal's frame leaves after the box's own parts and
   * Claude Code's own line, never under one line; six lines while the frame is not known.
   * @param {{frame?: number, own?: number}} o frame: the frame's height in px; own: Claude Code's own line's height
   * @returns {number}
   */
  function capOf(o) {
    const x = isObj(o) ? o : {};
    const frame = num(x.frame);
    if (!frame) return MOST_PX;
    return Math.max(LEAST_PX, Math.min(MOST_PX, Math.floor(SHARE * frame) - CHROME_PX - num(x.own)));
  }

  // A command a tap may type: a slash, a letter, then letters, digits, -, _ and : (40 at most after the slash); else ''.
  const commandOf = name => { const s = str(name); const c = s.startsWith('/') ? s : `/${s}`; return NAME.test(c) ? c : ''; };

  // At most six commands, the selected one among them.
  function windowOf(items) {
    const from = Math.max(0, items.findIndex(i => i.selected) - MENU_MOST + 1);
    return items.slice(from, from + MENU_MOST);
  }
  // An element's children made these nodes.
  function fill(el, nodes) {
    if (has(el, 'replaceChildren')) { el.replaceChildren(...nodes); return; }
    [...el.children].forEach(c => c.remove());
    el.append(...nodes);
  }

  function make(doc, tag, cls, attrs = {}) {
    const el = doc.createElement(tag);
    el.className = cls;
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
  }

  // The box's elements, in their order.
  function parts(doc, orb) {
    const id = idOf(orb);
    const el = make(doc, 'div', 'term-compose', { 'data-shape': 'row' });
    const menu = make(doc, 'div', 'term-compose-menu', { role: 'group', 'aria-label': WORDS.menu });
    const own = make(doc, 'div', 'term-compose-own'), ownSay = make(doc, 'span', 'vh'), ownWords = make(doc, 'span', 'term-compose-own-words');
    const held = make(doc, 'div', 'term-compose-held', { 'aria-hidden': 'true' });
    const area = make(doc, 'textarea', 'term-compose-box', TRAITS);
    const attach = make(doc, 'button', 'attach', { type: 'button', 'data-attach': '', 'data-attach-into': 'term', 'data-orb': str(orb), 'aria-label': WORDS.attach });
    const voiceWrap = make(doc, 'div', 'term-compose-voice'), voice = make(doc, 'textarea', 'term-voice-box vh', VOICE_TRAITS);
    const send = make(doc, 'button', 'send', { type: 'button', 'data-send': '', 'aria-label': WORDS.send });
    area.id = `term-compose-${id}`;
    voice.id = `term-voice-${id}`;
    ownSay.id = `term-own-${id}`;
    ownSay.textContent = WORDS.own;
    attach.innerHTML = ICONS.plus;
    send.innerHTML = ICONS.send;
    [menu, own, held, send].forEach(x => { x.hidden = true; });
    own.append(ownSay, ownWords);
    voiceWrap.append(voice, send);
    el.append(menu, own, held, area, attach, voiceWrap);
    return { el, menu, own, ownSay, ownWords, held, area, attach, voiceWrap, voice, send };
  }

  // One command's button: its name and what it does, as text.
  function commandButton(doc, item) {
    const b = make(doc, 'button', 'term-compose-cmd', { type: 'button', 'data-name': item.name });
    const name = make(doc, 'span', 'term-compose-cmd-name'), say = make(doc, 'span', 'term-compose-cmd-say');
    name.textContent = item.name;
    say.textContent = item.say;
    if (item.selected) b.setAttribute('aria-current', 'true');
    b.append(name, say);
    return b;
  }

  /**
   * Covort's box for one terminal view.
   * @param {{win: Window, doc: Document, orb?: string, onSend?: () => void, onMenu?: (name: string) => void}} o orb: whose
   *   terminal (the + and the ids carry it); onSend: send was pressed; onMenu: a command in the list was tapped
   * @returns {{el: HTMLElement, area: HTMLTextAreaElement, attach: HTMLButtonElement, voice: HTMLTextAreaElement,
   *   send: HTMLButtonElement, setOwn: (text: string) => void, setMenu: (items: object[]) => void,
   *   setWait: (on: boolean, saved?: string) => void, relayout: () => void, stop: () => void}}
   */
  function createTermCompose(o) {
    if (!isObj(o) || !isObj(o.win) || !has(o.doc, 'createElement')) throw new Error('Covort\'s box in the terminal needs the page it is drawn in.');
    const { win, doc } = o;
    const p = parts(doc, o.orb);
    const st = { shape: 'row', own: '', menu: '', waiting: false, frame: null, frameHeight: 0, seen: null, stopped: false, unhear: [] };
    style(doc);

    const frameOf = () => (has(p.el, 'closest') ? p.el.closest('.term-frame') : null) || p.el.parentElement || null;
    // A ResizeObserver on the terminal's frame once the box is in one: a frame that changes height refits the words.
    function watchFrame(frame) {
      if (st.frame === frame || !frame || typeof win.ResizeObserver !== 'function') return;
      if (st.seen) st.seen.disconnect();
      st.frame = frame;
      st.seen = new win.ResizeObserver(() => { const h = heightOf(frame); if (h !== st.frameHeight) relayout(); });
      st.seen.observe(frame);
    }
    function fitWords() {
      const frame = frameOf();
      watchFrame(frame);
      st.frameHeight = heightOf(frame);
      const most = capOf({ frame: st.frameHeight, own: st.own ? heightOf(p.own) + OWN_INSET_PX : 0 });
      p.area.style.height = 'auto';
      const content = Number(p.area.scrollHeight) || 0;
      const size = grow.heightFor({ content: content - LEAST_PX < ROUNDING ? LEAST_PX : content, least: LEAST_PX, most });
      p.area.style.height = `${size.height}px`;
      p.area.style.overflowY = size.scrolls ? 'auto' : 'hidden';
    }
    // The shape, send and the words' height for the words now; nothing moves during a key wait.
    function relayout() {
      if (st.stopped) return;
      const shape = shapeOf({ draft: p.area.value, own: st.own, frozen: st.waiting, was: st.shape });
      if (shape !== st.shape) { st.shape = shape; p.el.setAttribute('data-shape', shape); }
      if (st.waiting) return;
      const hide = !(/\S/.test(str(p.area.value)) || Boolean(st.own));
      if (p.send.hidden !== hide) p.send.hidden = hide;
      fitWords();
    }

    function setOwn(text) {
      const next = str(text).replace(CONTROL, '').slice(-OWN_MOST);
      if (next === st.own || st.stopped) return;
      st.own = next;
      if (p.ownWords.textContent !== next) p.ownWords.textContent = next;
      p.own.hidden = !next;
      if (next) p.area.setAttribute('aria-describedby', p.ownSay.id); else p.area.removeAttribute('aria-describedby');
      relayout();
    }
    function setMenu(items) {
      const list = (Array.isArray(items) ? items : []).filter(isObj).map(i => ({ name: commandOf(i.name), say: str(i.say).replace(CONTROL, ''), selected: i.selected === true }))
        .filter(i => i.name);
      const shown = windowOf(list), key = JSON.stringify(shown);
      if (key === st.menu || st.stopped) return;
      st.menu = key;
      fill(p.menu, shown.map(i => commandButton(doc, i)));
      p.menu.hidden = !shown.length;
    }
    // The set-aside copy as tall as the words were, so the grid row never grows past them (nothing shifts), showing the
    // part the words showed (their end, for words put back during the wait); thawed, it has no height of its own.
    function freezeHeld(words) {
      if (!words) { p.held.style.height = ''; return; }
      const tall = heightOf(p.area);
      p.held.style.height = str(p.area.style.height) || (tall ? `${tall}px` : '');
      p.held.scrollTop = p.area.value === words ? Number(p.area.scrollTop) || 0 : Number(p.held.scrollHeight) || 0;
    }
    function setWait(on, saved) {
      if (st.stopped) return;
      const next = on === true, words = next ? str(saved) : '';
      st.waiting = next;
      p.el.classList.toggle('is-waiting', next);
      p.attach.disabled = next;
      if (p.held.textContent !== words) p.held.textContent = words;
      p.held.hidden = !/\S/.test(words);
      freezeHeld(p.held.hidden ? '' : words);
      if (!next) relayout();
    }

    // A press anywhere but in the words never moves the focus (clicks still come); a click that is not on a button puts
    // the focus in the words without scrolling.
    const inWords = t => t === p.area || (has(p.area, 'contains') && p.area.contains(t));
    const onButton = t => Boolean(has(t, 'closest') && t.closest('button'));
    const hold = e => { if (isObj(e) && !inWords(e.target) && has(e, 'preventDefault')) e.preventDefault(); };
    const onClick = e => { if (isObj(e) && !inWords(e.target) && !onButton(e.target) && has(p.area, 'focus')) p.area.focus({ preventScroll: true }); };
    const onSendPress = () => { if (typeof o.onSend === 'function') o.onSend(); };
    const onMenuPress = e => {
      const b = isObj(e) && has(e.target, 'closest') ? e.target.closest('button') : null;
      const name = b && p.menu.contains(b) ? commandOf(b.getAttribute('data-name')) : '';
      if (name && typeof o.onMenu === 'function') o.onMenu(name);
    };
    const hear = (t, n, fn) => { t.addEventListener(n, fn); st.unhear.push(() => t.removeEventListener(n, fn)); };
    hear(p.area, 'input', relayout);
    ['pointerdown', 'mousedown'].forEach(n => hear(p.el, n, hold));
    hear(p.el, 'click', onClick);
    hear(p.send, 'click', onSendPress);
    hear(p.menu, 'click', onMenuPress);

    return {
      el: p.el, area: p.area, attach: p.attach, voice: p.voice, send: p.send,
      setOwn, setMenu, setWait, relayout,
      stop() {
        if (st.stopped) return;
        st.stopped = true;
        st.unhear.forEach(fn => fn());
        st.unhear = [];
        if (st.seen) st.seen.disconnect();
        p.el.remove();
      },
    };
  }

  return Object.freeze({ createTermCompose, shapeOf, capOf, style, STYLE, STYLE_ID, WORDS, TRAITS, ICONS, OWN_MOST, LEAST_PX, MOST_PX });
}));
