// Covort's own box at the foot of the phone terminal on a touch screen (TC decisions 6 to 10), in place of Claude
// Code's own input box, which the crop hides. It is the one message box of web/phone-compose.js (TD decision 13): one
// rounded box inside the terminal's frame under the transcript, with the + inside it at the left and the microphone (and
// send, while there are words) inside it at the right. Empty, it is one row: + | words | mic. From the first non-space
// character typed, pasted or spoken (set in the box's own input handler, never a frame later), the words take their own
// full-width line at its top and the + and the mic sit in a row under them, still inside the box. The words grow to six
// lines, or what 40 percent of the terminal's frame leaves, then scroll inside; their caret, selection and handles are
// iOS's own blue, and the focus look is drawn on the box's own edge. Words Claude Code already holds in its line (a
// photo's path from the +, words typed on the computer) show as a read-only grey line above them; the older shape's
// commands list (drawn under Claude Code's box, so hidden by the crop) shows just above the box. During a key wait the
// box stays exactly where it is, dimmed, its set-aside words a half-strength mirror. web/phone-voice.js puts its mic,
// Stop and pill in the box's microphone part (the hidden voice box marked data-voice) and its note inside the box;
// web/phone-attach.js owns the +. Presses go through the shared rule: a press anywhere in the box but the words never
// moves the focus, and a first touch on the words focuses them without scrolling. Everything is made with createElement
// and set as properties, never markup, except the two constant icons. web/phone-term-field.js types into it. In a page
// this is window.AidinalPhoneTermCompose.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const compose = need('AidinalPhoneCompose', './phone-compose.js');
  if (!compose) throw new Error('Covort\'s box in the terminal needs /web/phone-compose.js, so load it first.');
  const api = build(compose);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermCompose = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(compose) {
  'use strict';

  const STYLE_ID = 'aidinal-phone-term-compose';
  const { LINE_PX, LEAST_PX, MOST_PX, shapeOf, capOf } = compose;   // the shared box's line, heights, shape and cap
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
  // Its look: the shared rules for its names (web/phone-compose.js TEMPLATE), then what only the terminal's box has.
  const STYLE = compose.cssFor(compose.TERM) + [
    // 2 px under the transcript (with the .term-box's 6 px bottom padding, 8 px under its last row)
    '.term-compose{margin:2px 0 0}',
    // Claude Code's own words: one read-only grey line above the words, two at most, the end near its caret in view; no
    // padding, so the clip edge is the text's own edge and a third line pushed out at the top never shows cut
    `.term-compose-own{grid-area:own;display:flex;flex-direction:column;justify-content:flex-end;max-height:${2 * LINE_PX}px;overflow:hidden;`,
    `margin:${OWN_INSET_PX}px 8px 0;padding:0;`,
    `color:var(--soft);font-family:${TEXT_FONT};font-size:16px;line-height:22px;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:none;user-select:none}`,
    // the words set aside in a key wait, at half strength in the words' own place
    `.term-compose-held{grid-area:words;align-self:stretch;margin:0;padding:7px 4px;overflow:hidden;color:var(--text);opacity:.5;font-family:${TEXT_FONT};`,
    'font-size:16px;line-height:22px;white-space:pre-wrap;overflow-wrap:anywhere;pointer-events:none;-webkit-user-select:none;user-select:none}',
    '.term-compose[data-shape="stack"] .term-compose-held{padding:7px 8px}',
    // what went wrong with a recording: a card above the box at its left, clear of Jump's corner. It and the commands list
    // lie over the transcript's bottom rows, so they rise above everything the frame stacks there; the box itself takes
    // no z-index (it would make its own stacking context and cover PY's pick row, z 8, that lies over it)
    `.term-compose>.voice-note{position:absolute;left:0;bottom:calc(100% + 8px);z-index:${ABOVE_Z};max-width:min(calc(100% - 52px),330px);margin:0;padding:8px 12px;`,
    'border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 8px 20px -10px #000}',
    // a key wait: the box stays where it is, dimmed (its dim edge wins over the focus look: the words keep the focus
    // unseen); the controls hide in place
    '.term-compose.is-waiting{border-color:var(--line)}',
    '.term-compose.is-waiting:has(> .term-compose-box:focus-visible){border-color:var(--line);box-shadow:inset 0 1px 0 #ffffff08}',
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
    // the reduced-motion rule stays the last word, as before, so it stills the commands list above too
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
      compose.fitWords(p.area, { frame: st.frameHeight, own: st.own ? heightOf(p.own) + OWN_INSET_PX : 0 });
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

    // The shared press rule (web/phone-compose.js pressGuard): a press anywhere but in the words never moves the focus
    // (clicks still come), a click that is not on a button puts the focus in the words without scrolling, and a first
    // touch on the words focuses them without scrolling, the caret at the end.
    const guard = compose.pressGuard({ doc, areaOf: () => p.area });
    const onSendPress = () => { if (typeof o.onSend === 'function') o.onSend(); };
    const onMenuPress = e => {
      const b = isObj(e) && has(e.target, 'closest') ? e.target.closest('button') : null;
      const name = b && p.menu.contains(b) ? commandOf(b.getAttribute('data-name')) : '';
      if (name && typeof o.onMenu === 'function') o.onMenu(name);
    };
    const hear = (t, n, fn) => { t.addEventListener(n, fn); st.unhear.push(() => t.removeEventListener(n, fn)); };
    hear(p.area, 'input', relayout);
    ['pointerdown', 'mousedown'].forEach(n => hear(p.el, n, guard.down));
    hear(p.el, 'click', guard.click);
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
