// Covort's own typing line in the phone terminal (PZ decisions 2 to 14). On a touch screen the terminal's typing goes
// into one native text box Covort owns, laid over Claude Code's own input line (read from the screen by
// web/phone-term-box.js) in the terminal's live font, size, row and colours on the box's ground, so iOS draws its own
// blinking caret, its blue selection and handles, the loupe and Paste, and only one caret shows. Docked in the dock's
// strip at the terminal's foot (an edge, the box's corner and a mint mark) when Claude Code's line cannot be read for
// 500 ms or holds words of its own for 1500 ms; veiled (never hidden, the focus kept) during a key wait, while its row
// is scrolled out of view, and docked while the microphone records. Words stay on the phone until Return: then one
// bracketed paste goes alone and Enter alone 600 ms after its answer, held while a key wait is up or nobody has said
// whether one is (the stream broke, or the terminal just emptied); an empty Return sends Enter; a refused paste puts the
// words back. A slash command (a command name, never a path) or bash mode is mirrored live as one line (never an
// Enter but Return), its command name lowercased and iOS's smart punctuation put back, and a tap on the slash menu's
// row picks it. During a key wait single keys go straight in after its first 800 ms. Hardware Esc, Tab, Shift+Tab, Ctrl+C
// and the arrows pass through. A send outlives its view (finish) for up to 10 s; busy() counts every field's sends in
// the page, so a new shell never reloads under one; refused after its view stopped, its words wait in the page for the
// next field of that orb (one open already takes them at once), and busy() counts them meanwhile. The mic's words
// never move the terminal, and only the person's own typing makes a slash command or bash mode live. keepDock and
// watchVoice keep the microphone's press from moving anything (decision 14a and 14b), with the field on or off.
// Everything is made with createElement and set as properties, never markup. In a page this is window.AidinalPhoneTermField; web/phone-term.js makes one only when this
// module is present and the pointer is coarse.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const box = need('AidinalPhoneTermBox', './phone-term-box.js');
  if (!box) throw new Error('Covort\'s typing line needs /web/phone-term-box.js, so load it first.');
  const api = build(box, need('AidinalPhoneTermPick', './phone-term-pick.js'));
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermField = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(B, pick) {
  'use strict';

  const ENTER_GAP_MS = 600;      // a paste's Enter goes this long after its answer, and after a key wait ends
  const QUIET_MS = 1000;         // after its Enter's answer, words in Claude Code's line are still the field's own
  const FINISH_MS = 10000;       // a send outliving its view waits this long at most
  const WAIT_DROP_MS = 800;      // keys typed this soon after a key wait begins are dropped
  const DOCK = Object.freeze({ inset: 8, gap: 8, height: 44, edge: 1 });
  const GROW = Object.freeze({ rows: 6, share: 0.4 });
  const KEYCODE_COMPOSING = 229;
  const SLACK_PX = 0.5;          // a row this close to the box's edge is still in view; widths get it so a full row never wraps
  const LOOK_ROWS = 22;          // the line's bottom edge is in the screen's last 12 rows and its top at most 10 above
  const DEL = '\x7f';
  const MARK = '\u276f';
  const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
  const WORDS = Object.freeze({
    label: 'Your message to Claude Code. Return sends it.',
    back: 'The words did not reach the computer, so they are back in the box. Press Return to try again.',
    notSent: 'The words are in the terminal\'s line but were not sent. Press Return to send them.',
  });
  // Fixed for the field's whole life: iOS reads a field's keyboard traits only when it takes the focus.
  const TRAITS = Object.freeze({ rows: '1', 'data-zoom-held': '', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true', autocomplete: 'off',
    enterkeyhint: 'send', 'aria-label': WORDS.label });

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const round = v => Math.round(v * 1000) / 1000;
  const px = v => `${round(v)}px`;
  const plain = e => !e.ctrlKey && !e.metaKey && !e.altKey;
  const isChar = k => typeof k === 'string' && [...k].length === 1 && k >= ' ' && k !== DEL;
  const composing = e => e.isComposing === true || e.keyCode === KEYCODE_COMPOSING;
  const pending = new Set();     // fields with a send on its way, stopped views' included
  const kept = new Map();        // orb -> {words, line}: what a send refused after its view stopped gave back, for that orb's next field
  const open = new Map();        // orb -> the fields on the page for it, oldest first, as the functions that take its kept words

  /**
   * Any typing line in the page with a send on its way (a stopped view's too, until it ends), or words a send refused
   * after its view stopped gave back, waiting for the next field of their orb.
   * @returns {boolean}
   */
  const busy = () => pending.size > 0 || [...kept.values()].some(k => Boolean(k.words));

  // A stopped view's refused send: its words (after any kept already) and its sentence wait for that orb's next field,
  // and a field of that orb on the page takes them now.
  function handOff(orb, words, line) {
    if (!orb) return;
    const was = kept.get(orb);
    kept.set(orb, { words: [was && was.words, words].filter(Boolean).join(' '), line });
    const take = (open.get(orb) || []).at(-1);
    if (take) take();
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  // A place {left, top, width, height} moved and cut to lie inside the visible part {left, top, right, bottom}.
  function parked(at, vis) {
    const width = clamp(at.width, 0, Math.max(0, vis.right - vis.left)), height = clamp(at.height, 0, Math.max(0, vis.bottom - vis.top));
    return { left: clamp(at.left, vis.left, vis.right - width), top: clamp(at.top, vis.top, vis.bottom - height), width, height };
  }

  /**
   * Cancels every press inside the dock, so the microphone, Stop, the +, Copy all and anything put there later never
   * move the focus (the keyboard, the card and the grid stay as they are); their clicks still come.
   * @param {HTMLElement} dock
   * @returns {() => void} stops it
   */
  function keepDock(dock) {
    if (!has(dock, 'addEventListener')) return () => {};
    const hold = e => { if (has(e, 'preventDefault')) e.preventDefault(); };
    ['pointerdown', 'mousedown'].forEach(n => dock.addEventListener(n, hold));
    return () => { if (has(dock, 'removeEventListener')) ['pointerdown', 'mousedown'].forEach(n => dock.removeEventListener(n, hold)); };
  }

  /**
   * Calls onEnd when the microphone's box stops being away (its recording ended or was cancelled), heard on its class.
   * @param {HTMLElement} voice the box web/phone-voice.js marks voice-away while it records
   * @param {() => void} onEnd
   * @param {Window} [win] where MutationObserver comes from
   * @returns {() => void} stops it
   */
  function watchVoice(voice, onEnd, win = typeof window === 'object' ? window : globalThis) {
    const MO = isObj(win) && typeof win.MutationObserver === 'function' ? win.MutationObserver : null;
    if (!MO || !isObj(voice) || !isObj(voice.classList) || typeof onEnd !== 'function') return () => {};
    let away = voice.classList.contains('voice-away');
    const seen = new MO(() => { const now = voice.classList.contains('voice-away'); if (away && !now) onEnd(); away = now; });
    seen.observe(voice, { attributes: true, attributeFilter: ['class'] });
    return () => seen.disconnect();
  }

  // A buffer line as its text (one character a column), its dim cells and its inverse ones.
  function screenRow(line) {
    if (!isObj(line) || typeof line.getCell !== 'function') return { text: '', dim: [] };
    const cells = Array.from({ length: Number(line.length) || 0 }, (_, x) => line.getCell(x));
    const text = pick && has(pick, 'rowOf') ? pick.rowOf(line) : cells.map(c => (c && c.getWidth() !== 0 && str(c.getChars())) || ' ').join('');
    const is = k => cells.map(c => Boolean(c && typeof c[k] === 'function' && c[k]()));
    return { text, dim: is('isDim'), inverse: is('isInverse') };
  }

  // The field's elements: its wrapper, the mint mark shown docked, and the text box.
  function parts(doc) {
    const el = doc.createElement('div'), mark = doc.createElement('span'), area = doc.createElement('textarea');
    el.className = 'term-field';
    el.setAttribute('data-place', 'over');
    mark.className = 'term-field-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = MARK;
    area.className = 'term-field-box';
    Object.entries(TRAITS).forEach(([k, v]) => area.setAttribute(k, v));
    el.append(mark, area);
    return { el, mark, area };
  }

  // A character's advance in a font, measured with a canvas, kept per font.
  function measurer(doc) {
    const canvas = has(doc, 'createElement') ? doc.createElement('canvas') : null;
    const g = canvas && has(canvas, 'getContext') ? canvas.getContext('2d') : null;
    const seen = new Map();
    return font => {
      if (!seen.has(font)) { if (g) g.font = font; seen.set(font, g ? g.measureText('M').width : 0); }
      return seen.get(font);
    };
  }

  // Words put in at a place in a text: a space on either side only where there is none (web/phone-voice.js insertWords).
  function inserted(value, start, end, words) {
    const before = value.slice(0, start), after = value.slice(end);
    const lead = before && !/\s$/.test(before) ? ' ' : '', trail = after && !/^\s/.test(after) ? ' ' : '';
    const head = before + lead + words;
    return { value: head + trail + after, caret: head.length };
  }

  /**
   * Covort's own typing line for one terminal view.
   * @param {{win: Window, doc: Document, frame: HTMLElement, box: HTMLElement, dock: HTMLElement, term: object,
   *   text: object, keys: object, sender: object, waits?: () => string, known?: () => boolean, onLine?: (sentence: string) => void,
   *   orb?: string}} o frame: the terminal's frame (the field goes in it, before the dock); box: the box that scrolls; text:
   *   the text layer (web/phone-term-text.js); keys: web/phone-keys.js; sender: the view's key sender; waits: the key wait
   *   now; known: whether the computer has said what the terminal waits for (false while that is unknown: a delayed Enter
   *   waits for it, then for told()); onLine: a sentence to say under the terminal ('' takes it away); orb: whose terminal,
   *   so words a send refused after its view stopped come back in the next field of that orb
   * @returns {{el: HTMLElement, area: HTMLTextAreaElement, focus: (opts?: object) => void, focused: () => boolean,
   *   words: () => string, put: (words: string) => void, insert: (words: string) => void, setWait: (wait: string) => void,
   *   told: () => void, refresh: () => void, tapRow: (row: number) => boolean, busy: () => boolean, finish: () => Promise<void>, stop: () => void}}
   */
  function createTermField(o) {
    const ok = isObj(o) && isObj(o.win) && has(o.doc, 'createElement') && has(o.frame, 'append') && isObj(o.box) && isObj(o.term) && isObj(o.text) && isObj(o.keys) && isObj(o.sender);
    if (!ok) throw new Error('Covort\'s typing line needs the terminal, its text layer, its sender and the page it is drawn in.');
    const { win, doc, frame, box: boxEl, dock, term, text, keys, sender } = o;
    const onLine = typeof o.onLine === 'function' ? o.onLine : () => {};
    const known = typeof o.known === 'function' ? o.known : () => true;
    const orb = str(o.orb);
    const p = parts(doc), area = p.area, advance = measurer(doc);
    const f = { wait: '', waitAt: 0, saved: '', live: '', read: null, lostSince: null, ownSince: null, quietUntil: 0, place: null, outOfView: false,
      jobs: [], running: false, held: false, sendTimer: 0, frame: 0, recheck: 0, capTimer: 0, composing: false, quiet: false, liveLater: false, said: false, detached: false, dead: false,
      finished: null, unhear: [], measured: { key: '', words: 1 } };
    const now = () => (isObj(win.performance) && has(win.performance, 'now') ? win.performance.now() : Date.now());
    const clear = k => { if (f[k]) { win.clearTimeout(f[k]); f[k] = 0; } };
    const focused = () => doc.activeElement === area;
    const inflight = () => f.jobs.length > 0 || now() < f.quietUntil;
    const say = line => { f.said = Boolean(line); onLine(line); };
    const sendKey = data => { if (data) sender.send(data); };
    if (has(frame, 'insertBefore') && dock && dock.parentNode === frame) frame.insertBefore(p.el, dock); else frame.append(p.el);
    f.wait = B.KEY_WAITS.includes(typeof o.waits === 'function' ? o.waits() : '') ? o.waits() : '';

    // ---------- reading Claude Code's line and placing the field ----------

    // Claude Code's line, read from the rows it can be in (each frame while Claude Code draws), in screen rows.
    function readBox() {
      try {
        const b = term.buffer.active, from = Math.max(0, term.rows - LOOK_ROWS);
        const read = B.inputBoxOf(Array.from({ length: term.rows - from }, (_, r) => screenRow(b.getLine(b.baseY + from + r))));
        return read && { ...read, top: read.top + from, bottom: read.bottom + from, prompt: read.prompt + from, contentRows: read.contentRows.map(r => r + from) };
      } catch { return null; }
    }
    function schedule() {
      if (f.frame || f.detached) return;
      f.frame = has(win, 'requestAnimationFrame') ? win.requestAnimationFrame(refresh) : (refresh(), 0);
    }
    function track(read, t) {
      f.lostSince = read ? null : f.lostSince === null ? t : f.lostSince;
      const own = Boolean(read && read.words) && !f.live && !inflight();
      f.ownSince = own ? (f.ownSince === null ? t : f.ownSince) : null;
      f.read = read;
    }
    // Looks again when a count of 500 ms, 1500 ms or the quiet after a send comes due, as nothing may draw meanwhile.
    function arm(t) {
      clear('recheck');
      const due = [f.lostSince === null ? 0 : B.LOST_MS - (t - f.lostSince), f.ownSince === null ? 0 : B.OWN_MS - (t - f.ownSince), f.quietUntil - t].filter(ms => ms > 0);
      if (due.length) f.recheck = win.setTimeout(() => { f.recheck = 0; schedule(); }, Math.min(...due));
    }
    const modeNow = () => (f.wait ? 'wait' : f.live ? 'live' : 'draft');
    const recording = () => { const v = has(dock, 'querySelector') ? dock.querySelector('.term-voice-box') : null; return Boolean(v && v.classList.contains('voice-away')); };

    function refresh() {
      f.frame = 0;
      if (f.detached) return;
      const g = text.geometry(), t = now();
      if (!g) { p.el.classList.add('is-veiled'); return; }
      const read = readBox();
      track(read, t);
      const mode = modeNow();
      const place = B.placeOf({ box: read, mode, lostMs: f.lostSince === null ? 0 : t - f.lostSince, ownMs: f.ownSince === null ? 0 : t - f.ownSince,
        inflight: inflight(), prev: f.place, screen: term.rows });
      // Bash mode: Claude Code takes the ! as its mark, so the field's own ! lies over it and the words stay in line.
      const bash = read && place.at === 'over' && mode === 'live' && read.mark === '!' && f.live.startsWith('!');
      f.place = bash ? { ...place, col: read.textCol - 2, width: place.width + 2 } : place;
      const inView = layout(f.place, g, mode);
      f.outOfView = f.place.at === 'over' && !inView;
      const veiled = B.veilOf({ mode, at: f.place.at, recording: recording(), inView }) === 'veiled';
      p.el.classList.toggle('is-veiled', veiled);
      text.caret.patch(f.place.at === 'dock' && focused() && !veiled);
      arm(t);
    }

    function fontOf(g) {
      const spacing = px(g.cell - advance(`${g.size}px ${g.family}`));
      [area, p.mark].forEach(x => Object.assign(x.style, { fontSize: `${g.size}px`, fontFamily: g.family, lineHeight: px(g.row), letterSpacing: spacing }));
      p.mark.style.width = px(2 * g.cell);
    }
    // The rows the field's words take, as whole terminal rows: up to 6 or 40 percent of the box's visible height, then
    // it scrolls inside; in live mode at least Claude Code's content rows.
    function rowsOf(g, place, mode) {
      const key = `${area.value}\u0001${place.at}\u0001${place.width}\u0001${g.size}\u0001${g.row}\u0001${g.cell}`;
      if (key !== f.measured.key) {
        area.style.height = px(g.row);
        f.measured = { key, words: Math.max(1, Math.ceil(Number(area.scrollHeight) / g.row - 0.01) || 1) };
      }
      const words = f.measured.words;
      const most = Math.max(1, Math.min(GROW.rows, Math.floor((GROW.share * (Number(boxEl.clientHeight) || 0)) / g.row)));
      const rows = mode === 'live' ? Math.max(Math.min(words, most), place.rows || 1) : Math.min(words, most);
      area.style.height = px(rows * g.row);
      area.style.overflowY = words > rows ? 'auto' : 'hidden';
      return rows;
    }
    function layout(place, g, mode) {
      p.el.setAttribute('data-place', place.at);
      fontOf(g);
      const rows = rowsOf(g, place, mode);
      return place.at === 'over' ? overAt(place, g, rows, mode) : dockAt(g, rows);
    }
    const rectOf = el => (has(el, 'getBoundingClientRect') ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 });
    // Over: the cell position xterm draws from the frame, the draft growing upward from the prompt row (live mode never
    // grows upward), clipped to the box's visible part; false when its row is out of view. xterm shows its line shifted
    // up only by what the layer rests past it (web/phone-term-text.js shift), so a layer resting a device pixel above that
    // line leaves xterm, and the field with it, on whole rows: no edge of Claude Code's caret cell shows above the field.
    function overAt(place, g, rows, mode) {
      const fr = rectOf(frame), lr = rectOf(text.el), br = rectOf(boxEl), b = term.buffer.active, pitch = text.pitch();
      const left = lr.left - fr.left + place.col * g.cell;
      const rest = text.scrollTop() - b.viewportY * pitch;
      const rowTop = lr.top - fr.top + (b.baseY + place.row - b.viewportY) * pitch - Math.max(0, rest);
      const visTop = br.top - fr.top + (Number(boxEl.clientTop) || 0), visBottom = visTop + (Number(boxEl.clientHeight) || 0);
      const visLeft = br.left - fr.left + (Number(boxEl.clientLeft) || 0), visRight = visLeft + (Number(boxEl.clientWidth) || br.width);
      const inView = rowTop >= visTop - SLACK_PX && rowTop + g.row <= visBottom + SLACK_PX && left >= visLeft - SLACK_PX;
      const real = { left, top: mode === 'live' ? rowTop : rowTop - (rows - 1) * g.row, width: Math.min(place.width * g.cell + SLACK_PX, visRight - left), height: rows * g.row };
      // Out of view it is veiled and parked inside the box's visible part, so it never lies past the frame or lengthens the page.
      const at = inView ? real : parked(real, { left: visLeft, top: visTop, right: visRight, bottom: visBottom });
      if (at.height < real.height) area.style.height = px(at.height);
      Object.assign(p.el.style, { left: px(at.left), top: px(at.top), bottom: '', width: px(at.width), height: px(at.height), paddingTop: '', paddingBottom: '' });
      // A draft grown upward covers the rows above its line from their first column, so no edge of Claude Code's box shows
      // beside it; the prompt row keeps its mark.
      if (has(p.el.style, 'setProperty')) { p.el.style.setProperty('--lead', px(mode !== 'live' && rows > 1 ? place.col * g.cell : 0)); p.el.style.setProperty('--row', px(g.row)); }
      return inView;
    }
    // Docked: from 8 px inside the frame's left to 8 px before the first dock button that shows, 44 px tall at one line.
    function dockAt(g, rows) {
      const fr = rectOf(frame);
      const first = Array.from((dock && dock.children) || []).map(rectOf).find(r => r.width > 0);
      const right = first ? first.left - fr.left - DOCK.gap : fr.width - DOCK.inset;
      const pad = Math.max(0, (DOCK.height - 2 * DOCK.edge - g.row) / 2);
      Object.assign(p.el.style, { left: px(DOCK.inset), top: 'auto', bottom: px(DOCK.inset), width: px(Math.max(0, right - DOCK.inset)),
        height: px(DOCK.height + (rows - 1) * g.row), paddingTop: px(pad), paddingBottom: px(pad) });
      return true;
    }
    // A key while the field's row is out of view brings the terminal back to the newest line.
    function bringBack() { if (f.outOfView && has(text, 'scrollToBottom')) text.scrollToBottom(); }

    // ---------- live mode: a slash command or bash mode mirrored as it is typed ----------

    function setValue(next) {
      const end = Number(area.selectionEnd) || 0, shift = next.length - area.value.length;
      area.value = next;
      if (focused() && has(area, 'setSelectionRange')) { const at = Math.max(0, Math.min(next.length, end + shift)); area.setSelectionRange(at, at); }
    }
    // Called only for the person's own edit: a slash command or bash mode goes into Claude Code's line unless the line
    // holds words of its own (the field's own sent words never count, as for docking). Typed while the field's own send
    // is going, it waits for that send's Enter's answer (so it never merges with the paste), then goes in.
    function maybeLive() {
      const wants = B.modeOf({ text: area.value, wait: f.wait, ownWords: Boolean(f.read && f.read.words) && !inflight() }) === 'live';
      f.liveLater = wants && f.jobs.length > 0;
      if (!wants || f.jobs.length) return;
      const next = B.liveText(area.value);
      if (next !== area.value) setValue(next);
      f.live = next;
      sendKey(keys.editKeys('', next));
    }
    // An edit that leaves no slash command or bash mode (the / or ! deleted, or the command turned into a path) empties
    // Claude Code's line and leaves the words as they are, a draft.
    function liveEdit() {
      const next = B.liveText(area.value);
      if (B.modeOf({ text: next }) !== 'live') { const was = f.live; f.live = ''; sendKey(keys.editKeys(was, '')); claim(); return; }
      if (next !== area.value) setValue(next);
      const k = keys.editKeys(f.live, next);
      f.live = next;
      sendKey(k);
    }

    // ---------- sending: words stay on the phone until Return ----------

    function submit() {
      const words = area.value;
      area.value = '';
      f.jobs = [...f.jobs, { words: words.trim() ? words : '' }];
      pending.add(api);
      run();
      schedule();
    }
    function run() {
      if (f.running || !f.jobs.length || f.dead) return;
      f.running = true;
      const data = f.jobs[0].words ? keys.pasteOf(f.jobs[0].words) : '';
      if (!data) { enterSoon(0); return; }
      sender.post(data).then(r => { if (f.dead) return; if (r.ok) enterSoon(ENTER_GAP_MS); else refused(true); });
    }
    function enterSoon(ms) {
      f.held = false;
      clear('sendTimer');
      if (ms <= 0) { tryEnter(); return; }
      f.sendTimer = win.setTimeout(() => { f.sendTimer = 0; tryEnter(); }, ms);
    }
    // Held while a key wait is up, or while nobody has said whether one is, so a delayed Enter never answers a dialog the
    // phone did not hear of; it goes 600 ms after the wait ends or the computer says.
    function tryEnter() {
      if (f.dead) return;
      if (f.wait || !known()) { f.held = true; return; }
      sender.post('\r').then(r => { if (f.dead) return; if (r.ok) sentOne(); else refused(false); });
    }
    function sentOne() {
      f.jobs = f.jobs.slice(1);
      f.running = false;
      f.quietUntil = now() + QUIET_MS;
      if (f.said) say('');
      if (f.jobs.length) run(); else settle();
      if (!f.jobs.length && f.liveLater && !f.live && !f.detached) maybeLive();
      schedule();
    }
    // A refused paste puts its words (and any queued behind them) back in front of what was typed since; a refused
    // Enter leaves the words in Claude Code's line and gives queued words back. Refused after the view stopped, the
    // words and the sentence go to that orb's next field instead.
    function refused(paste) {
      const back = (paste ? f.jobs : f.jobs.slice(1)).map(j => j.words).filter(Boolean), line = paste ? WORDS.back : WORDS.notSent;
      f.jobs = [];
      f.running = false;
      f.liveLater = false;
      if (f.detached) handOff(orb, back.join(' '), line);
      else { if (back.length) area.value = [...back, area.value].filter(Boolean).join(' '); say(line); }
      settle();
      schedule();
    }
    // Words a stopped view's refused send gave back for this orb: in front of the draft (or the draft a key wait set
    // aside), with their sentence. Never into live mode's mirrored line: they wait until it ends.
    function claim() {
      const lost = orb && !f.detached && !f.live ? kept.get(orb) : null;
      if (!lost) return;
      kept.delete(orb);
      const front = rest => [lost.words, rest].filter(w => str(w).trim()).join(' ');
      if (f.wait) f.saved = front(f.saved); else area.value = front(area.value);
      if (lost.line) say(lost.line);
      schedule();
    }
    function settle() {
      pending.delete(api);
      if (f.finished) end();
    }

    // ---------- keys ----------

    // A hardware key passed through to Claude Code, or null.
    function hardKey(e) {
      if (e.key === 'Escape') return '\x1b';
      if (e.key === 'Tab') return e.shiftKey ? '\x1b[Z' : '\t';
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'c' || e.key === 'C')) return '\x03';
      const appCursor = Boolean(isObj(term.modes) && term.modes.applicationCursorKeysMode);
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !area.value) return keys.seqOf(e.key === 'ArrowUp' ? 'up' : 'down', appCursor);
      return null;
    }
    const grab = e => { if (has(e, 'preventDefault')) e.preventDefault(); if (has(e, 'stopPropagation')) e.stopPropagation(); };
    const early = () => now() - f.waitAt < WAIT_DROP_MS;
    // During a key wait: single keys straight in (after its first 800 ms), and the field stays empty.
    function waitKey(e) {
      if (composing(e)) return;
      const data = e.key === 'Enter' ? '\r' : e.key === 'Backspace' ? DEL : plain(e) && isChar(e.key) ? e.key : null;
      if (data === null) return;
      grab(e);
      if (!early()) sendKey(data);
      area.value = '';
    }
    function onKeydown(e) {
      if (f.detached || !isObj(e)) return;
      bringBack();
      const hard = hardKey(e);
      if (hard !== null) { grab(e); if (!(f.wait && early())) sendKey(hard); return; }
      if (f.wait) { waitKey(e); return; }
      if (e.key === 'Backspace' && !area.value && plain(e)) { grab(e); sendKey(DEL); return; }
      if (e.key !== 'Enter' || composing(e)) return;
      if (e.shiftKey) { if (f.live) grab(e); return; }
      grab(e);
      if (!f.live) { submit(); return; }
      f.live = '';
      area.value = '';
      f.jobs = [...f.jobs, { words: '' }];
      pending.add(api);
      run();
      claim();
    }
    // Input with no key during a wait: dropped in a menu or a picker (one character is a key), sent clean at a sign-in.
    // A new line with no Return (dictation saying "new line") is cleaned away, so only Sam's Return answers a dialog.
    function waitInput() {
      const got = area.value;
      area.value = '';
      if (!got || early()) return;
      const clean = got.replace(CONTROL, '');
      if (f.wait === 'auth' || [...clean].length === 1) sendKey(clean);
    }
    // Any change of the words: set aside in a key wait, else mirrored in live mode (or into it), and looked at again.
    function edited() {
      if (f.wait) { waitInput(); return; }
      if (f.live) liveEdit(); else maybeLive();
      schedule();
    }
    // The person's own typing also brings the terminal back to the newest line; the mic's words (quiet) never do.
    function onInput(e) {
      if (f.detached || f.composing || (isObj(e) && e.isComposing === true)) return;
      if (!f.quiet) bringBack();
      edited();
    }

    // ---------- the page's handles ----------

    const hear = (t, n, fn, opts) => { if (!has(t, 'addEventListener')) return; t.addEventListener(n, fn, opts); f.unhear.push(() => t.removeEventListener(n, fn, opts)); };
    hear(area, 'keydown', onKeydown);
    hear(area, 'input', onInput);
    hear(area, 'compositionstart', () => { f.composing = true; });
    hear(area, 'compositionend', () => { f.composing = false; onInput(null); });
    hear(area, 'focus', schedule);
    hear(area, 'blur', schedule);
    hear(text.el, 'scroll', schedule, { passive: true });
    hear(boxEl, 'scroll', schedule, { passive: true });
    if (has(text, 'onPlace')) f.unhear.push(text.onPlace(refresh));
    [has(term, 'onResize') ? term.onResize(schedule) : null, isObj(term.buffer) && has(term.buffer, 'onBufferChange') ? term.buffer.onBufferChange(schedule) : null]
      .forEach(d => { if (has(d, 'dispose')) f.unhear.push(() => d.dispose()); });
    const voice = has(dock, 'querySelector') ? dock.querySelector('.term-voice-box') : null;
    const MO = typeof win.MutationObserver === 'function' ? win.MutationObserver : null;
    if (MO && voice) { const seen = new MO(schedule); seen.observe(voice, { attributes: true, attributeFilter: ['class'] }); f.unhear.push(() => seen.disconnect()); }

    // Off the page and deaf to it; a send on its way goes on unless the field is dead.
    function detach() {
      if (f.detached) return;
      f.detached = true;
      const others = (open.get(orb) || []).filter(fn => fn !== claim);
      if (others.length) open.set(orb, others); else open.delete(orb);
      f.unhear.forEach(fn => fn());
      f.unhear = [];
      if (f.frame && has(win, 'cancelAnimationFrame')) win.cancelAnimationFrame(f.frame);
      f.frame = 0;
      clear('recheck');
      if (has(text.caret, 'patch')) text.caret.patch(false);
      p.el.remove();
    }
    function end() {
      f.dead = true;
      f.jobs = [];
      ['sendTimer', 'capTimer', 'recheck'].forEach(clear);
      pending.delete(api);
      const done = f.finished;
      f.finished = null;
      if (done) done();
    }

    const api = {
      el: p.el,
      area,
      focus(opts) { if (!f.detached && has(area, 'focus')) area.focus({ preventScroll: true, ...(isObj(opts) ? opts : {}) }); },
      focused,
      // Live words are in Claude Code's line already, so they are not kept for a later view (which would type them again).
      words: () => (f.live ? '' : f.wait ? f.saved : area.value),
      put(words) {
        const w = str(words).trim();
        if (!w || f.dead) return;
        area.value = area.value.trim() ? `${area.value} ${w}` : w;
        schedule();
      },
      // Words from the microphone at the field's caret (the end when it is not focused), heard as typing; never focusing
      // it and never moving the terminal or the page.
      insert(words) {
        const w = str(words).trim();
        if (!w || f.dead) return;
        const v = area.value, on = focused(), ok = n => Number.isSafeInteger(n) && n >= 0 && n <= v.length;
        const [s, e] = on && ok(area.selectionStart) && ok(area.selectionEnd) && area.selectionStart <= area.selectionEnd ? [area.selectionStart, area.selectionEnd] : [v.length, v.length];
        const next = inserted(v, s, e, w);
        area.value = next.value;
        if (on && has(area, 'setSelectionRange')) area.setSelectionRange(next.caret, next.caret);
        if (!(typeof win.Event === 'function' && has(area, 'dispatchEvent'))) { if (!f.composing) edited(); return; }
        f.quiet = true;
        try { area.dispatchEvent(new win.Event('input', { bubbles: true })); } finally { f.quiet = false; }
      },
      setWait(w) {
        const next = B.KEY_WAITS.includes(w) ? w : '';
        if (next === f.wait) return;
        const was = f.wait;
        f.wait = next;
        if (next) f.waitAt = now();
        if (next && !was) { f.saved = area.value; area.value = ''; }
        if (!next) { area.value = f.saved; f.saved = ''; if (focused() && has(area, 'setSelectionRange')) area.setSelectionRange(area.value.length, area.value.length); }
        if (!next && f.held && known()) enterSoon(ENTER_GAP_MS);
        schedule();
      },
      // The computer has said what the terminal waits for: a held Enter goes 600 ms later unless a key wait is up.
      told() { if (f.held && !f.wait && !f.dead && known()) enterSoon(ENTER_GAP_MS); },
      refresh: schedule,
      tapRow(row) {
        if (f.detached || !f.live || !f.read) return false;
        const b = term.buffer.active;
        const hit = B.slashRowsOf(Array.from({ length: term.rows }, (_, r) => screenRow(b.getLine(b.baseY + r))), f.read).find(x => x.row === row);
        if (!hit) return false;
        const next = `${hit.name} `, k = keys.editKeys(f.live, next);
        f.live = next;
        area.value = next;
        sendKey(k);
        schedule();
        return true;
      },
      busy: () => f.jobs.length > 0,
      finish() {
        detach();
        if (!f.jobs.length) { end(); return Promise.resolve(); }
        f.capTimer = win.setTimeout(() => { f.capTimer = 0; end(); }, FINISH_MS);
        return new Promise(resolve => { f.finished = resolve; });
      },
      stop() { detach(); end(); },
    };
    if (orb) { open.set(orb, [...(open.get(orb) || []), claim]); claim(); }
    schedule();
    return api;
  }

  return Object.freeze({ createTermField, busy, keepDock, watchVoice, WORDS, ENTER_GAP_MS, FINISH_MS, WAIT_DROP_MS });
}));
