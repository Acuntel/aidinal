// The phone terminal's own keys (PT decision 3). The key bar under the terminal (Esc, Tab, Shift+Tab, the four arrows,
// Ctrl+C, Enter) sends the bytes a terminal sends, the arrows as the terminal asked for them (application cursor keys or
// not). The box takes the phone's keyboard and dictation, with no autocorrect, capitals or spelling marks, and grows with
// its words (TB decision 1, web/grow.js); its send sends the words, new lines kept inside, as one bracketed paste and
// Enter a moment later, as Covort types a message into Claude Code, so
// /model, /compact and custom commands run; an empty box sends Enter alone. The sender posts keys to the orb's keys
// route in the order they were pressed, one post at a time, what was typed meanwhile merged into the next, each post at
// most 8 KB, with the grid this phone holds, so typing takes the terminal's size for this phone. A busy route (429) is
// tried again a moment later; any other refusal is said in its own sentence and drops what waited behind it, as keys
// typed into a terminal that is gone go nowhere. isReport knows a terminal's own answers (focus, where the cursor is, its
// kind and colours) from keys a person typed: the computer's terminal answers Claude Code already, so the phone never
// sends them, and the computer's never count as its person using it (lib/term-size.js). In a page this is
// window.AidinalPhoneKeys; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneKeys = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const PASTE_START = '\x1b[200~', PASTE_END = '\x1b[201~';
  const ENTER_AFTER_MS = 600;               // as lib/main-term.js types a message: Claude Code takes the paste first
  const RETRY_MS = 250;                     // a busy route (429) is asked again this much later
  const RETRIES = 8;
  const POST_BYTES = 8 * 1024;              // a post's keys as JSON, well inside the listener's 16 KB body
  const FETCH_LIMIT_MS = 4000;              // as every request the phone makes (lib/phone-view.js)
  const PAGE_HEADERS = Object.freeze({ 'x-aidinal-page': 'reloads-itself' });   // lib/phone-view.js PAGE_HEADERS
  const LINE_MAX = 4000;
  const ARROW = d => `<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" `
    + 'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const KEYS = Object.freeze([
    { id: 'esc', label: 'Esc', say: 'Escape' },
    { id: 'tab', label: 'Tab', say: 'Tab' },
    { id: 'backtab', label: 'Shift Tab', say: 'Shift Tab' },
    { id: 'up', icon: ARROW('M10 15.5V4.8M5.2 9.4 10 4.6l4.8 4.8'), say: 'Up' },
    { id: 'down', icon: ARROW('M10 4.5v10.7M5.2 10.6l4.8 4.8 4.8-4.8'), say: 'Down' },
    { id: 'left', icon: ARROW('M15.5 10H4.8M9.4 5.2 4.6 10l4.8 4.8'), say: 'Left' },
    { id: 'right', icon: ARROW('M4.5 10h10.7M10.6 5.2l4.8 4.8-4.8 4.8'), say: 'Right' },
    { id: 'ctrlc', label: 'Ctrl C', say: 'Control C' },
    { id: 'enter', label: 'Enter', say: 'Enter' },
  ].map(k => Object.freeze(k)));
  const SEQ = Object.freeze({ esc: '\x1b', tab: '\t', backtab: '\x1b[Z', ctrlc: '\x03', enter: '\r' });
  const ARROWS = Object.freeze({ up: 'A', down: 'B', right: 'C', left: 'D' });
  const WORDS = Object.freeze({
    bar: 'Keys for the terminal', box: 'Type into the terminal', send: 'Send',
    notSent: 'The keys did not reach the computer, so type them again once it answers.',
  });
  const SEND_ICON = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.8M5.2 9.4L10 4.6l4.8 4.8" fill="none" stroke="currentColor" stroke-width="2.1" '
    + 'stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // A terminal's own answers: focus in and out, its kind (DA), where the cursor is, its state, a mode, a colour, a
  // capability, its keyboard flags and its size.
  const REPORT = /^(?:\x1b\[(?:[IO]|\?[\d;]*[cu]|>[\d;]*c|\d+(?:;\d+)?R|\d*n|\??[\d;]*\$y|\d+(?:;\d+)*t)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;
  // Every control character but the line feed, which stays a new line inside the paste (TB decision 2).
  const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;
  const PASTE_MARK = /\x1b\[20[01]~/g;
  const BREAK = /\r\n?/g;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');

  /**
   * Whether data is only a terminal's own answers, never keys a person typed.
   * @param {string} data
   * @returns {boolean}
   */
  const isReport = data => typeof data === 'string' && data.length > 0 && REPORT.test(data);

  /**
   * The bytes one key of the bar sends.
   * @param {string} id a KEYS id
   * @param {boolean} appCursor whether the terminal asked for application cursor keys
   * @returns {string}
   */
  function seqOf(id, appCursor) {
    if (Object.prototype.hasOwnProperty.call(ARROWS, id)) return `\x1b${appCursor ? 'O' : '['}${ARROWS[id]}`;
    return Object.prototype.hasOwnProperty.call(SEQ, id) ? SEQ[id] : '';
  }

  /**
   * What the box's send sends: its words as one bracketed paste, a moment, then Enter; Enter alone for an empty box. A
   * new line (a CR or CRLF counts as one) stays inside the paste, so it never acts as Enter early; a paste mark or any
   * other control character in the words is taken out, so nothing typed there acts as a key.
   * @param {string} words
   * @returns {Array<{data: string}|{wait: number}>}
   */
  function lineOf(words) {
    const clean = str(words).replace(BREAK, '\n').replace(PASTE_MARK, '').replace(CONTROL, '').replace(/^\n+|\n+$/g, '');   // no blank lines at its ends
    if (!clean.trim()) return [{ data: '\r' }];
    return [{ data: `${PASTE_START}${clean}${PASTE_END}` }, { wait: ENTER_AFTER_MS }, { data: '\r' }];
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

  /**
   * Posts keys to an orb's keys route in order, one post at a time.
   * @param {{win: Window, url: () => string, grid: () => ({cols: number, rows: number}|null), onError?: (sentence: string) => void,
   *   onSent?: () => void}} o grid: the grid this phone holds or asks for, sent with the keys
   * @returns {{send: (data: string) => void, line: (words: string) => Promise<boolean>, busy: () => boolean, stop: () => void}}
   */
  function createSender(o) {
    if (!isObj(o) || !isObj(o.win) || typeof o.win.fetch !== 'function' || typeof o.url !== 'function') throw new Error('The key sender needs a window to post from and a route.');
    const { win } = o;
    const onError = typeof o.onError === 'function' ? o.onError : () => {};
    const onSent = typeof o.onSent === 'function' ? o.onSent : () => {};
    let queue = [], sending = false, stopped = false;

    const settleGroup = (item, ok) => { if (item.group && item.last) item.group.done(ok); };
    function dropAll(ok) {
      const was = queue;
      queue = [];
      was.forEach(item => { if (item.group) item.group.done(ok); });
    }
    // The next item to post: keys typed one after another go as one post, as long as it fits.
    function take() {
      const [head, ...rest] = queue;
      if (head.wait || head.group) { queue = rest; return head; }
      let data = head.data, at = 0;
      while (at < rest.length && !rest[at].wait && !rest[at].group && sizeOf(data + rest[at].data) <= POST_BYTES) { data += rest[at].data; at += 1; }
      queue = rest.slice(at);
      return { data };
    }
    async function postItem(item, tries = 0) {
      const g = o.grid();
      const body = { d: item.data, ...(isObj(g) ? { cols: g.cols, rows: g.rows } : {}) };
      const r = await postTo(win, o.url(), body);
      if (stopped) return false;
      if (r.status === 429 && tries < RETRIES) {
        await new Promise(done => win.setTimeout(done, RETRY_MS));
        return stopped ? false : postItem(item, tries + 1);
      }
      if (r.status >= 200 && r.status < 300) { onSent(); return true; }
      onError(isObj(r.json) && str(r.json.error) ? r.json.error : WORDS.notSent);
      return false;
    }
    async function pump() {
      if (sending || stopped) return;
      sending = true;
      while (queue.length && !stopped) {
        const item = take();
        if (item.wait) { await new Promise(done => win.setTimeout(done, item.wait)); continue; }
        const ok = await postItem(item);
        if (!ok) { settleGroup(item, false); dropAll(false); break; }
        settleGroup(item, true);
      }
      sending = false;
    }
    const enqueue = items => { if (stopped) return; queue = [...queue, ...items]; pump(); };
    return {
      send(data) { chunksOf(data, POST_BYTES).forEach(piece => enqueue([{ data: piece }])); },
      line(words) {
        if (stopped) return Promise.resolve(false);
        return new Promise(resolve => {
          let open = true;
          const group = { done: ok => { if (open) { open = false; resolve(ok); } } };
          const items = lineOf(words).map((it, i, all) => ({ ...it, group, last: i === all.length - 1 }));
          enqueue(items);
        });
      },
      busy: () => sending || queue.length > 0,
      stop() { stopped = true; dropAll(false); },
    };
  }

  function button(doc, k) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `term-key term-key-${k.id}`;
    b.dataset.key = k.id;
    b.setAttribute('aria-label', k.say);
    b.innerHTML = k.icon || k.label;
    return b;
  }

  // The box's words set, and its height with them when the page grows its boxes (web/grow.js), so an emptied box is one
  // line high again; a box that grows tells the page by an input event.
  function setWords(input, text) {
    input.value = text;
    const win = input.ownerDocument && input.ownerDocument.defaultView;
    const grow = win && win.AidinalGrow;
    if (grow && typeof grow.fit === 'function') grow.fit(input, win);
  }

  // The one box: a textarea that grows with its words (TB decision 1), with the microphone's mark (data-voice) and the
  // send button's (data-send). On a phone Return makes a new line and the send button sends; with a keyboard Enter
  // sends (web/grow.js).
  function lineForm(doc, onLine) {
    const form = doc.createElement('form'), label = doc.createElement('label'), input = doc.createElement('textarea'), send = doc.createElement('button');
    const id = `term-line-${Math.random().toString(36).slice(2, 8)}`;
    form.className = 'term-line composer';
    form.setAttribute('novalidate', '');
    label.className = 'vh';
    label.setAttribute('for', id);
    label.textContent = WORDS.box;
    Object.entries({ id, name: 'line', rows: '1', 'data-grow': '', 'data-voice': '', placeholder: WORDS.box, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off',
      spellcheck: 'false', enterkeyhint: 'enter', maxlength: String(LINE_MAX) }).forEach(([k, v]) => input.setAttribute(k, v));
    input.id = id;
    send.type = 'submit';
    send.className = 'send';
    send.setAttribute('data-send', '');
    send.setAttribute('aria-label', WORDS.send);
    send.innerHTML = SEND_ICON;
    // The page around it would take the submit and close the keyboard; the box keeps it, and its words come back if
    // they did not go.
    form.addEventListener('submit', e => {
      e.preventDefault();
      e.stopPropagation();
      const words = str(input.value);
      setWords(input, '');
      const back = () => { if (!input.value) setWords(input, words); };
      Promise.resolve(onLine(words)).then(ok => { if (ok === false) back(); }, back);
    });
    form.append(label, input, send);
    return { form, input };
  }

  /**
   * The key bar and the box under the terminal. A press never takes the focus, so the phone's keyboard stays.
   * @param {{doc: Document, onKey: (id: string) => void, onLine: (words: string) => Promise<boolean>}} o
   * @returns {{el: HTMLElement, input: HTMLTextAreaElement}}
   */
  function createPad(o) {
    if (!isObj(o) || !isObj(o.doc) || typeof o.doc.createElement !== 'function' || typeof o.onKey !== 'function' || typeof o.onLine !== 'function') {
      throw new Error('The key pad needs a document to draw in, and what to do with a key and a line.');
    }
    const { doc } = o;
    const el = doc.createElement('div'), bar = doc.createElement('div');
    el.className = 'term-pad';
    bar.className = 'term-keys';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', WORDS.bar);
    KEYS.forEach(k => {
      const b = button(doc, k);
      b.addEventListener('pointerdown', e => e.preventDefault());
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => o.onKey(k.id));
      bar.append(b);
    });
    const line = lineForm(doc, o.onLine);
    el.append(bar, line.form);
    return { el, input: line.input };
  }

  return Object.freeze({ KEYS, WORDS, isReport, seqOf, lineOf, chunksOf, createSender, createPad, leave, postTo, ENTER_AFTER_MS, RETRY_MS, POST_BYTES, PASTE_START, PASTE_END });
}));
