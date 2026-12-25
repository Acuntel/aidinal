// The phone terminal's own keys (PX decision 4). Typing goes straight into the terminal: xterm's own text box takes the
// phone's keyboard, and createTyping keeps that box as a mirror of the line being typed, so whatever the keyboard does
// to it (a letter, the predictive bar finishing or putting right a word, an IME committing its words, a Backspace) is
// sent as the keys that make the same change in Claude Code's input line, exactly once: xterm is never let send a
// letter, an input or a composition itself. A Backspace in an empty box still deletes; Return, the arrows, Tab, Esc and
// Control keys stay xterm's. createPicker is the small row of exactly the keys a picker needs (up, down, Enter, Esc),
// kept only for a key wait whose picker cannot be read from the screen (PY decision 3: a picker that can be read is
// answered by a tap in the terminal itself, web/phone-term-pick.js); seqOf gives the bytes of each, the arrows as the
// terminal asks for them. pasteOf is how the microphone's words go: one bracketed paste with no Enter,
// so they can be put right and sent with Return. The sender posts keys to the orb's keys route in the order they were
// typed, one post at a time, what was typed meanwhile merged into the next, each post at most 8 KB, with the grid this
// phone holds, so typing takes the terminal's size for this phone. A busy route (429) is tried again a moment later; any
// other refusal is said in its own sentence and drops what waited behind it, as keys typed into a terminal that is gone
// go nowhere. Covort's own typing line (PZ C4) posts its paste and its Enter with post: each alone, never merged with
// keys around it, answered with how it went; finish lets what is queued go on while new keys are refused. isReport knows a terminal's own answers (focus, where the cursor is, its kind and colours) from keys a
// person typed: the computer's terminal answers Claude Code already, so the phone never sends them, and the computer's
// never count as its person using it (lib/term-size.js). In a page this is window.AidinalPhoneKeys; Node loads it with
// require.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneKeys = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const PASTE_START = '\x1b[200~', PASTE_END = '\x1b[201~';
  const DEL = '\x7f';                       // what a terminal's Backspace sends
  const RETRY_MS = 250;                     // a busy route (429) is asked again this much later
  const RETRIES = 8;
  const POST_BYTES = 8 * 1024;              // a post's keys as JSON, well inside the listener's 16 KB body
  const FETCH_LIMIT_MS = 4000;              // as every request the phone makes (lib/phone-view.js)
  const PAGE_HEADERS = Object.freeze({ 'x-aidinal-page': 'reloads-itself' });   // lib/phone-view.js PAGE_HEADERS
  const MIRROR_MAX = 1000;                  // characters of one line the box mirrors; past that it starts afresh
  const ARROW = d => `<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" `
    + 'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const KEYS = Object.freeze([
    { id: 'up', icon: ARROW('M10 15.5V4.8M5.2 9.4 10 4.6l4.8 4.8'), say: 'Up' },
    { id: 'down', icon: ARROW('M10 4.5v10.7M5.2 10.6l4.8 4.8 4.8-4.8'), say: 'Down' },
    { id: 'enter', label: 'Enter', say: 'Enter' },
    { id: 'esc', label: 'Esc', say: 'Escape' },
  ].map(k => Object.freeze(k)));
  const SEQ = Object.freeze({ esc: '\x1b', enter: '\r' });
  const ARROWS = Object.freeze({ up: 'A', down: 'B' });
  const WORDS = Object.freeze({
    picker: 'Keys for the picker',
    notSent: 'The keys did not reach the computer, so type them again once it answers.',
  });
  // A terminal's own answers: focus in and out, its kind (DA), where the cursor is, its state, a mode, a colour, a
  // capability, its keyboard flags and its size.
  const REPORT = /^(?:\x1b\[(?:[IO]|\?[\d;]*[cu]|>[\d;]*c|\d+(?:;\d+)?R|\d*n|\??[\d;]*\$y|\d+(?:;\d+)*t)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;
  // Every control character but the line feed, which stays a new line inside a paste (TB decision 2).
  const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;
  const PASTE_MARK = /\x1b\[20[01]~/g;
  const BREAK = /\r\n?/g;
  // Keys an IME or a phone's keyboard composes with, whatever they type: left to it, never to xterm.
  const COMPOSING = new Set(['Process', 'Unidentified', 'Dead']);
  const KEYCODE_COMPOSING = 229;
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Fn', 'OS']);
  const HEARS = Object.freeze(['keydown', 'keypress', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'blur']);
  // What a person sees as one character (a letter with its accent, an emoji of several parts), as Claude Code's own input
  // deletes it with one Backspace; code points where the browser cannot tell.
  const GRAPHEMES = typeof Intl === 'object' && Intl !== null && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const charsOf = text => (GRAPHEMES ? Array.from(GRAPHEMES.segment(text), x => x.segment) : [...text]);

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';

  /**
   * Whether data is only a terminal's own answers, never keys a person typed.
   * @param {string} data
   * @returns {boolean}
   */
  const isReport = data => typeof data === 'string' && data.length > 0 && REPORT.test(data);

  /**
   * The bytes one picker key sends.
   * @param {string} id a KEYS id
   * @param {boolean} appCursor whether the terminal asked for application cursor keys
   * @returns {string}
   */
  function seqOf(id, appCursor) {
    if (Object.prototype.hasOwnProperty.call(ARROWS, id)) return `\x1b${appCursor ? 'O' : '['}${ARROWS[id]}`;
    return Object.prototype.hasOwnProperty.call(SEQ, id) ? SEQ[id] : '';
  }

  /**
   * The microphone's words as one bracketed paste, with no Enter, so they can be put right and then sent with Return. A
   * new line (a CR or CRLF counts as one) stays inside the paste; a paste mark or any other control character in the
   * words is taken out, so nothing in them acts as a key. No words: nothing.
   * @param {string} words
   * @returns {string}
   */
  function pasteOf(words) {
    const clean = str(words).replace(BREAK, '\n').replace(PASTE_MARK, '').replace(CONTROL, '').replace(/^\n+|\n+$/g, '');
    return clean.trim() ? `${PASTE_START}${clean}${PASTE_END}` : '';
  }

  /**
   * The keys that turn the line Claude Code has (before, what the box held when last sent) into the box's line now:
   * Backspace back to the first character that differs, then the rest of the new line, then Enter if a new line came.
   * No arrow keys, so a menu Claude Code shows under its input never takes them. Characters as a person sees them count:
   * an emoji of several parts is one Backspace.
   * @param {string} before
   * @param {string} after
   * @returns {string}
   */
  function editKeys(before, after) {
    const a = charsOf(str(before).replace(CONTROL, '').replace(/\n/g, ''));
    const now = str(after).replace(CONTROL, '');
    const b = charsOf(now.replace(/\n/g, ''));
    let same = 0;
    while (same < a.length && same < b.length && a[same] === b[same]) same += 1;
    return DEL.repeat(a.length - same) + b.slice(same).join('') + (now.includes('\n') ? '\r' : '');
  }

  // A character's size inside a JSON string, in bytes.
  function jsonBytes(c) {
    const n = c.codePointAt(0);
    if (n < 0x20) return 6;
    if (c === '"' || c === '\\') return 2;
    return n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
  }

  // What keys weigh as the JSON of a post ({"d":"..."}).
  const sizeOf = s => [...s].reduce((n, c) => n + jsonBytes(c), 8);

  /**
   * Keys in pieces whose JSON fits max bytes, split between whole characters.
   * @param {string} data
   * @param {number} max
   * @returns {string[]}
   */
  function chunksOf(data, max) {
    const out = [];
    let cur = '', size = 0;
    for (const c of str(data)) {
      const b = jsonBytes(c);
      if (cur && size + b > max - 8) { out.push(cur); cur = ''; size = 0; }
      cur += c; size += b;
    }
    if (cur) out.push(cur);
    return out;
  }

  /**
   * One post from the page to its own listener, with the page's mark; its answer's status and JSON, 0 when nothing came
   * back in time.
   * @param {Window} win
   * @param {string} url
   * @param {object} body
   * @param {object} [extra] more fetch options (keepalive)
   * @returns {Promise<{status: number, json: *}>}
   */
  async function postTo(win, url, body, extra = {}) {
    const ctrl = typeof win.AbortController === 'function' ? new win.AbortController() : null;
    const timer = ctrl ? win.setTimeout(() => ctrl.abort(), FETCH_LIMIT_MS) : 0;
    try {
      const res = await win.fetch(url, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { ...PAGE_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify(body), ...(ctrl ? { signal: ctrl.signal } : {}), ...extra });
      const json = await res.json().catch(() => null);
      return { status: Number(res.status) || 0, json };
    } catch { return { status: 0, json: null }; } finally { if (timer) win.clearTimeout(timer); }
  }

  /**
   * Tells the size route this phone no longer shows the terminal, kept alive so it goes as the page hides or closes.
   * @param {Window} win
   * @param {string} url the orb's size route
   */
  function leave(win, url) {
    if (!isObj(win) || typeof win.fetch !== 'function') return;
    postTo(win, url, { leave: true }, { keepalive: true }).catch(() => {});
  }

  // A post's answer, given once: the first one counts.
  function answerOnce(resolve) {
    let given = false;
    return r => { if (!given) { given = true; resolve(r); } };
  }
  const DROPPED = Object.freeze({ ok: false, status: 0 });

  /**
   * Posts keys to an orb's keys route in order, one post at a time. send merges keys typed meanwhile into the next
   * post; post (Covort's own typing line: a paste, an Enter) goes alone, never merged, and answers how it went, with
   * no sentence of the sender's own. After finish, send refuses new keys while what is queued goes on.
   * @param {{win: Window, url: () => string, grid: () => ({cols: number, rows: number}|null), onError?: (sentence: string) => void,
   *   onSent?: () => void}} o grid: the grid this phone holds or asks for, sent with the keys
   * @returns {{send: (data: string) => void, post: (data: string) => Promise<{ok: boolean, status: number}>, busy: () => boolean,
   *   finish: () => void, stop: () => void}}
   */
  function createSender(o) {
    if (!isObj(o) || !isObj(o.win) || typeof o.win.fetch !== 'function' || typeof o.url !== 'function') throw new Error('The key sender needs a window to post from and a route.');
    const { win } = o;
    const onError = typeof o.onError === 'function' ? o.onError : () => {};
    const onSent = typeof o.onSent === 'function' ? o.onSent : () => {};
    // queue: {data, group} items; a group is one post's pieces with its answer; keys sent have none
    let queue = [], sending = false, stopped = false, finished = false, current = null;

    // The next post: one of post's pieces alone; else keys typed one after another as one post, as long as it fits.
    function take() {
      const [head, ...rest] = queue;
      if (head.group) { queue = rest; return head; }
      let data = head.data, at = 0;
      while (at < rest.length && !rest[at].group && sizeOf(data + rest[at].data) <= POST_BYTES) { data += rest[at].data; at += 1; }
      queue = rest.slice(at);
      return { data, group: null };
    }
    async function postOnce(data, tries = 0) {
      const g = o.grid();
      const r = await postTo(win, o.url(), { d: data, ...(isObj(g) ? { cols: g.cols, rows: g.rows } : {}) });
      if (stopped) return { ...DROPPED, json: null };
      if (r.status === 429 && tries < RETRIES) {
        await new Promise(done => win.setTimeout(done, RETRY_MS));
        return stopped ? { ...DROPPED, json: null } : postOnce(data, tries + 1);
      }
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: r.json };
    }
    // Everything still queued goes nowhere; each post among it is answered as dropped.
    function drop() {
      queue.forEach(item => { if (item.group) item.group.answer(DROPPED); });
      queue = [];
    }
    // One item sent: true to go on with the next.
    function heard(item, r) {
      if (r.ok) {
        onSent();
        if (item.group && item.last) item.group.answer({ ok: true, status: r.status });
        return true;
      }
      if (item.group) item.group.answer({ ok: false, status: r.status });
      else onError(isObj(r.json) && str(r.json.error) ? r.json.error : WORDS.notSent);
      drop();
      return false;
    }
    async function pump() {
      if (sending || stopped) return;
      sending = true;
      while (queue.length && !stopped) {
        current = take();
        const r = await postOnce(current.data);
        if (stopped || !heard(current, r)) break;
      }
      if (stopped && current && current.group) current.group.answer(DROPPED);
      current = null;
      sending = false;
    }
    return {
      send(data) {
        if (stopped || finished) return;
        const pieces = chunksOf(data, POST_BYTES);
        if (!pieces.length) return;
        queue = [...queue, ...pieces.map(d => ({ data: d, group: null }))];
        pump();
      },
      post(data) {
        if (stopped) return Promise.resolve(DROPPED);
        const pieces = chunksOf(data, POST_BYTES);
        if (!pieces.length) return Promise.resolve({ ok: true, status: 0 });
        return new Promise(resolve => {
          const group = { answer: answerOnce(resolve) };
          queue = [...queue, ...pieces.map((d, i) => ({ data: d, group, last: i === pieces.length - 1 }))];
          pump();
        });
      },
      busy: () => !stopped && (sending || queue.length > 0),
      finish() { finished = true; },
      stop() { stopped = true; drop(); },
    };
  }

  function button(doc, k) {
    const b = doc.createElement('button');
    b.setAttribute('type', 'button');
    b.className = `term-key term-key-${k.id}`;
    b.dataset.key = k.id;
    b.setAttribute('aria-label', k.say);
    b.innerHTML = k.icon || k.label;
    return b;
  }

  /**
   * The keys a picker needs, up, down, Enter and Esc, in a row that shows only while the orb waits for one whose picker
   * cannot be read from the screen (the safety net of PY decision 3). A press never takes the focus, so the phone's
   * keyboard stays where it is.
   * @param {{doc: Document, onKey: (id: string) => void}} o
   * @returns {{el: HTMLElement, show: (on: boolean) => void, shown: () => boolean}}
   */
  function createPicker(o) {
    if (!isObj(o) || !isObj(o.doc) || typeof o.doc.createElement !== 'function' || typeof o.onKey !== 'function') {
      throw new Error('The picker row needs a document to draw in and what to do with a key.');
    }
    const el = o.doc.createElement('div');
    el.className = 'term-pick';
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', WORDS.picker);
    el.hidden = true;
    KEYS.forEach(k => {
      const b = button(o.doc, k);
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => o.onKey(k.id));
      el.append(b);
    });
    return { el, show(on) { el.hidden = on !== true; }, shown: () => el.hidden !== true };
  }

  // A key that types one character by itself: no Control, Alt or Meta with it.
  const plain = e => !e.ctrlKey && !e.metaKey && !e.altKey;
  const isChar = key => typeof key === 'string' && [...key].length === 1 && key >= ' ' && key !== '\x7f';
  const composingKey = e => e.isComposing === true || e.keyCode === KEYCODE_COMPOSING || COMPOSING.has(e.key);

  /**
   * Typing straight into the terminal through xterm's own text box (area), heard on an element that holds it (host) in
   * the capture phase, before xterm's own listeners: what the box gains or loses is sent (editKeys), and xterm never
   * sends a letter, an input or a composition itself, so nothing goes twice. While an IME composes, nothing goes until
   * it commits; onCompose is told the words being made, to show them, and '' when they are done. Return, the arrows,
   * Tab, Esc and Control keys are xterm's, after which the box starts afresh, as it does after a paste (xterm sends it)
   * and when the keyboard closes (xterm empties its box on blur).
   * @param {{host: HTMLElement, area: HTMLTextAreaElement, send: (keys: string) => void, onCompose?: (text: string) => void}} o
   * @returns {{reset: () => void, stop: () => void}} reset: Claude Code's line changed some other way, so the box starts afresh
   */
  function createTyping(o) {
    if (!isObj(o) || !has(o.host, 'addEventListener') || !isObj(o.area) || typeof o.send !== 'function') throw new Error('Typing needs the terminal and its text box.');
    const { host, area, send } = o;
    const onCompose = typeof o.onCompose === 'function' ? o.onCompose : () => {};
    let mirror = '', composing = false;
    const reset = () => { mirror = ''; if (area.value) area.value = ''; };
    const atStart = () => area.selectionStart === 0 && area.selectionEnd === 0;
    // Backspace with nothing before the cursor in the box: the character before the box's words goes, and they come back.
    const backAtStart = () => send(DEL.repeat(charsOf(mirror).length + 1) + mirror);
    function sync() {
      if (composing) return;
      const now = str(area.value);
      if (now === mirror) return;
      const keys = editKeys(mirror, now);
      mirror = now;
      if (keys) send(keys);
      if (now.includes('\n') || now.length > MIRROR_MAX) reset();
    }
    function keydown(e) {
      if (composing || composingKey(e)) { e.stopPropagation(); return; }
      if (plain(e) && isChar(e.key)) { e.stopPropagation(); return; }
      if (plain(e) && e.key === 'Backspace') {
        e.stopPropagation();
        if (atStart()) { e.preventDefault(); backAtStart(); }
        return;
      }
      if (!MODIFIERS.has(e.key)) reset();
    }
    const on = Object.freeze({
      keydown,
      keypress: e => { if (plain(e)) e.stopPropagation(); },
      beforeinput: e => { if (!composing && e.inputType === 'deleteContentBackward' && atStart()) { e.preventDefault(); backAtStart(); } },
      input: e => {
        e.stopPropagation();
        if (e.inputType === 'insertFromPaste') { reset(); return; }
        if (!composing && e.isComposing !== true) sync();
      },
      compositionstart: e => { e.stopPropagation(); composing = true; },
      compositionupdate: e => { e.stopPropagation(); onCompose(str(e.data)); },
      compositionend: e => { e.stopPropagation(); composing = false; onCompose(''); sync(); },
      // heard before xterm empties its box, so the mirror never holds a line the box no longer has
      blur: () => { composing = false; onCompose(''); reset(); },
    });
    const handlers = HEARS.map(type => [type, e => { if (isObj(e) && e.target === area) on[type](e); }]);
    handlers.forEach(([type, fn]) => host.addEventListener(type, fn, true));
    return {
      reset,
      stop() { if (has(host, 'removeEventListener')) handlers.forEach(([type, fn]) => host.removeEventListener(type, fn, true)); },
    };
  }

  return Object.freeze({ KEYS, WORDS, isReport, seqOf, pasteOf, editKeys, chunksOf, createSender, createPicker, createTyping, leave, postTo,
    RETRY_MS, POST_BYTES, PASTE_START, PASTE_END, MIRROR_MAX });
}));
