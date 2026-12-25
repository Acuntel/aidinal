// Covort's typing in its own box at the foot of the phone terminal on a touch screen (PZ decisions 4 to 8, 12 and 14;
// TC decisions 6 to 10). The words go into Covort's box (web/phone-term-compose.js), never into Claude Code's line while
// drafting; the view reads Claude Code's screen and hands the field what it read (refresh: the box, its slash menu, the
// gap a draft needs after Claude Code's own words, whether the crop is on). Words Claude Code holds in its line that
// Covort did not put there (the + path, words typed on the computer, a queued main-orb message; its bash mode alone as
// "!") show in the box as a read-only grey line once there 150 ms and go 150 ms after they leave, never while the field
// sends, mirrors live, or in the quiet second after its Enter's answer or after any live key it sent. Return or the send arrow: one bracketed paste
// alone (the gap, then the draft, when Claude Code's own words are in the line), then Enter alone 600 ms after its
// answer, held while a key wait is up or nobody has said whether one is; with an empty draft, Enter alone; a refused
// paste puts the words back. A slash command (a command name, never a path) or bash mode is mirrored live as one line
// (never an Enter but Return), its command name lowercased and iOS's smart punctuation put back, and a tap on a menu row
// (or on the older shape's list above the box) picks a command. During a key wait the box freezes and dims, its draft set
// aside, and single keys go straight in after the wait's first 800 ms. Hardware Esc, Tab, Shift+Tab, Ctrl+C and the
// arrows pass through. A send outlives its view (finish) for up to 10 s; busy() counts every field's sends in the page,
// so a new shell never reloads under one; refused after its view stopped, its words wait in the page for the next
// field of that orb. keepDock and watchVoice keep a press from moving anything (decision 14a and 14b). Everything is
// set as properties, never markup. In a page this is window.AidinalPhoneTermField; web/phone-term.js makes one only
// on a touch screen with Covort's box.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const box = need('AidinalPhoneTermBox', './phone-term-box.js');
  if (!box) throw new Error('Covort\'s typing needs /web/phone-term-box.js, so load it first.');
  const api = build(box);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermField = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(B) {
  'use strict';

  const ENTER_GAP_MS = 600;      // a paste's Enter goes this long after its answer, and after a key wait ends
  const QUIET_MS = 1000;         // after its Enter's answer or a live key, words in Claude Code's line are still the field's own
  const FINISH_MS = 10000;       // a send outliving its view waits this long at most
  const WAIT_DROP_MS = 800;      // keys typed this soon after a key wait begins are dropped
  const OWN_MS = 150;            // Claude Code's own words show once there this long, and go once gone this long
  const KEYCODE_COMPOSING = 229;
  const DEL = '\x7f';
  const NAME = /^\/[A-Za-z][A-Za-z0-9_:-]{0,39}$/;   // a command a tap may type
  const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
  const WORDS = Object.freeze({
    back: 'The words did not reach the computer, so they are back in the box. Press Return to try again.',
    notSent: 'The words are in the terminal\'s line but were not sent. Press Return to send them.',
  });

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const str = v => (typeof v === 'string' ? v : '');
  const int = v => (Number.isInteger(v) ? v : -1);
  const plain = e => !e.ctrlKey && !e.metaKey && !e.altKey;
  const isChar = k => typeof k === 'string' && [...k].length === 1 && k >= ' ' && k !== DEL;
  const composing = e => e.isComposing === true || e.keyCode === KEYCODE_COMPOSING;
  const commandOf = name => { const s = str(name); const c = s.startsWith('/') ? s : `/${s}`; return NAME.test(c) ? c : ''; };
  const pending = new Set();     // fields with a send on its way, stopped views' included
  const kept = new Map();        // orb -> {words, line}: what a send refused after its view stopped gave back, for that orb's next field
  const open = new Map();        // orb -> the fields on the page for it, oldest first, as the functions that take its kept words

  /**
   * Any typing in the page with a send on its way (a stopped view's too, until it ends), or words a send refused after
   * its view stopped gave back, waiting for the next field of their orb.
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

  /**
   * Cancels every press inside an element, so the microphone, Stop, Copy all and anything put there later never move
   * the focus (the keyboard, the card and the grid stay as they are); their clicks still come.
   * @param {HTMLElement} el
   * @returns {() => void} stops it
   */
  function keepDock(el) {
    if (!has(el, 'addEventListener')) return () => {};
    const hold = e => { if (has(e, 'preventDefault')) e.preventDefault(); };
    ['pointerdown', 'mousedown'].forEach(n => el.addEventListener(n, hold));
    return () => { if (has(el, 'removeEventListener')) ['pointerdown', 'mousedown'].forEach(n => el.removeEventListener(n, hold)); };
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

  // Words put in at a place in a text: a space on either side only where there is none (web/phone-voice.js insertWords).
  function inserted(value, start, end, words) {
    const before = value.slice(0, start), after = value.slice(end);
    const lead = before && !/\s$/.test(before) ? ' ' : '', trail = after && !/^\s/.test(after) ? ' ' : '';
    const head = before + lead + words;
    return { value: head + trail + after, caret: head.length };
  }

  // What the view read from Claude Code's screen (TC contract C3), kept only in the shapes the field uses; terminal
  // output is shaped by outsiders, so anything else counts as nothing.
  function readOf(x) {
    if (!isObj(x)) return null;
    const box = isObj(x.box) ? { words: str(x.box.words).replace(CONTROL, ''), mark: str(x.box.mark) } : null;
    const m = isObj(x.menu) && Array.isArray(x.menu.items) && (x.menu.where === 'above' || x.menu.where === 'below') ? x.menu : null;
    const menu = m ? { where: m.where, items: m.items.filter(isObj).map(i => ({ name: commandOf(i.name), first: int(i.first), last: int(i.last), selected: i.selected === true,
      say: str(i.say) })) } : null;
    return { box, menu, gap: x.gap === ' ' ? ' ' : '', cropped: x.cropped === true };
  }

  /**
   * Covort's typing for one terminal view, in its own box.
   * @param {{win: Window, doc: Document, compose: object, term: object, text?: object|null, keys: object, sender: object,
   *   waits?: () => string, known?: () => boolean, onLine?: (sentence: string) => void, orb?: string}} o compose: Covort's box
   *   (web/phone-term-compose.js createTermCompose); text: the text layer (web/phone-term-text.js), or null, then row taps
   *   and the follow after a send do nothing; keys: web/phone-keys.js; sender: the view's key sender; waits: the key wait
   *   now; known: whether the computer has said what the terminal waits for (false while that is unknown: a delayed Enter
   *   waits for it, then for told()); onLine: a sentence to say under the terminal ('' takes it away); orb: whose terminal,
   *   so words a send refused after its view stopped come back in the next field of that orb
   * @returns {{el: HTMLElement, area: HTMLTextAreaElement, focus: (opts?: object) => void, focused: () => boolean,
   *   words: () => string, put: (words: string) => void, insert: (words: string) => void, setWait: (wait: string) => void,
   *   told: () => void, refresh: (read?: object|null) => void, tapRow: (row: number) => boolean, tapName: (name: string) => boolean,
   *   steady: () => boolean, busy: () => boolean, finish: () => Promise<void>, stop: () => void}}
   */
  function createTermField(o) {
    const c = isObj(o) ? o.compose : null;
    const ok = isObj(o) && isObj(o.win) && isObj(o.doc) && isObj(c) && isObj(c.area) && isObj(c.el) && has(c, 'relayout') && has(c, 'setOwn') && has(c, 'setMenu')
      && has(c, 'setWait') && isObj(o.term) && isObj(o.keys) && isObj(o.sender);
    if (!ok) throw new Error('Covort\'s typing needs its box in the terminal, the terminal, its keys, its sender and the page it is drawn in.');
    const { win, doc, compose, term, keys, sender } = o;
    const text = isObj(o.text) ? o.text : null;
    const onLine = typeof o.onLine === 'function' ? o.onLine : () => {};
    const known = typeof o.known === 'function' ? o.known : () => true;
    const orb = str(o.orb), area = compose.area;
    const f = { wait: '', waitAt: 0, saved: '', live: '', read: null, quietUntil: 0, jobs: [], running: false, held: false, sendTimer: 0, capTimer: 0, ownTimer: 0,
      quietTimer: 0, ownShown: '', ownSince: null, composing: false, mic: false, liveLater: false, said: false, detached: false, dead: false, finished: null, unhear: [] };
    const now = () => (isObj(win.performance) && has(win.performance, 'now') ? win.performance.now() : Date.now());
    const clear = k => { if (f[k]) { win.clearTimeout(f[k]); f[k] = 0; } };
    const focused = () => doc.activeElement === area;
    const sending = () => f.jobs.length > 0;
    const inflight = () => sending() || now() < f.quietUntil;
    const say = line => { f.said = Boolean(line); onLine(line); };
    const sendKey = data => { if (data) sender.send(data); };
    const follow = () => { if (text && has(text, 'scrollToBottom')) text.scrollToBottom(); };
    f.wait = B.KEY_WAITS.includes(typeof o.waits === 'function' ? o.waits() : '') ? o.waits() : '';
    // A wait already up: words typed into the box before the field was made are set aside as its mirror, as any draft is.
    if (f.wait) { f.saved = area.value; compose.setWait(true, f.saved); area.value = ''; }

    // ---------- Claude Code's own words and its menu, from the view's reads ----------

    // Claude Code's own words now: its line's words when the field is not live, not sending and not in its quiet second;
    // its bash mode with an empty line is "!", so a draft is never run as a shell command unseen.
    function ownNow() {
      const b = f.read && f.read.box;
      if (!b || !(b.words || b.mark === '!') || f.live || inflight()) return '';
      return b.mark !== '!' ? b.words : b.words ? `! ${b.words}` : '!';
    }
    const gapNow = () => (f.read && f.read.gap === ' ' ? ' ' : '');
    // Shown once there 150 ms and gone once gone 150 ms, so a repaint flicker never shows; frozen during a key wait.
    function lookOwn() {
      clear('ownTimer');
      if (f.wait || f.detached) return;
      const want = ownNow();
      if (Boolean(want) === Boolean(f.ownShown)) { f.ownSince = null; if (want !== f.ownShown) showOwn(want); return; }
      const t = now();
      if (f.ownSince === null) f.ownSince = t;
      const left = OWN_MS - (t - f.ownSince);
      if (left <= 0) { f.ownSince = null; showOwn(want); return; }
      f.ownTimer = win.setTimeout(() => { f.ownTimer = 0; lookOwn(); }, left);
    }
    function showOwn(words) { f.ownShown = words; compose.setOwn(words); }
    // The quiet second after the field's own Enter or live key; its end looks at Claude Code's words again.
    function quietFor() {
      f.quietUntil = now() + QUIET_MS;
      clear('quietTimer');
      f.quietTimer = win.setTimeout(() => { f.quietTimer = 0; lookOwn(); }, QUIET_MS);
    }
    // The older shape's commands (drawn under Claude Code's box, so hidden by the crop) as a list above Covort's box.
    function lookMenu() {
      const m = f.read && f.read.menu;
      const shown = f.live && !f.wait && !f.detached && m && m.where === 'below' && f.read.cropped;
      compose.setMenu(shown ? m.items.filter(i => i.name).map(i => ({ name: i.name, say: i.say, selected: i.selected })) : []);
    }
    function looked() { compose.relayout(); lookOwn(); lookMenu(); }

    // ---------- live mode: a slash command or bash mode mirrored as it is typed ----------

    const sendLive = data => { if (!data) return; sendKey(data); quietFor(); };
    function setValue(next) {
      const end = Number(area.selectionEnd) || 0, shift = next.length - area.value.length;
      area.value = next;
      if (focused() && has(area, 'setSelectionRange')) { const at = Math.max(0, Math.min(next.length, end + shift)); area.setSelectionRange(at, at); }
    }
    // Called only for the person's own edit: a slash command or bash mode goes into Claude Code's line unless the line
    // holds words of its own (the field's own sent words never count). Typed while the field's own send is going, it
    // waits for that send's Enter's answer (so it never merges with the paste), then goes in.
    function maybeLive() {
      const wants = B.modeOf({ text: area.value, wait: f.wait, ownWords: Boolean(ownNow()) }) === 'live';
      f.liveLater = wants && sending();
      if (!wants || sending()) return;
      const next = B.liveText(area.value);
      if (next !== area.value) setValue(next);
      f.live = next;
      sendLive(keys.editKeys('', next));
      if (!f.mic) follow();   // the person's own typing brings the terminal to its newest line; the mic's words never move it
    }
    // An edit that leaves no slash command or bash mode (the / or ! deleted, or the command turned into a path) empties
    // Claude Code's line and leaves the words as they are, a draft.
    function liveEdit() {
      const next = B.liveText(area.value);
      if (B.modeOf({ text: next }) !== 'live') { const was = f.live; f.live = ''; sendLive(keys.editKeys(was, '')); claim(); return; }
      if (next !== area.value) setValue(next);
      const k = keys.editKeys(f.live, next);
      f.live = next;
      sendLive(k);
    }
    // A command picked from the menu: the box says /<name> and Claude Code's line too; Return runs it.
    function pickCommand(command) {
      const next = `${command} `, k = keys.editKeys(f.live, next);
      f.live = next;
      setValue(next);
      sendLive(k);
      looked();
    }

    // ---------- sending: words stay on the phone until Return ----------

    function queue(job) {
      f.jobs = [...f.jobs, job];
      pending.add(api);
      run();
      follow();
    }
    // Return or the send arrow: the draft as one paste (after the gap Claude Code's own words need), or Enter alone.
    function sendNow() {
      if (f.live) { f.live = ''; area.value = ''; queue({ words: '', lead: '' }); claim(); looked(); return; }
      const draft = area.value, words = draft.trim() ? draft : '';
      const lead = words && ownNow() && !/^\s/.test(words) ? gapNow() : '';
      area.value = '';
      queue({ words, lead });
      looked();
    }
    function run() {
      if (f.running || !f.jobs.length || f.dead) return;
      f.running = true;
      const job = f.jobs[0], data = job.words ? keys.pasteOf(job.lead + job.words) : '';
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
      quietFor();
      if (f.said) say('');
      if (f.jobs.length) run(); else settle();
      if (!f.jobs.length && f.liveLater && !f.live && !f.detached) maybeLive();
      if (!f.detached) looked();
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
      else { if (back.length) putBack([...back, f.wait ? f.saved : area.value].filter(Boolean).join(' ')); say(line); }
      settle();
      if (!f.detached) looked();
    }
    // Words in the box, or in the words a key wait set aside (its mirror shows them).
    function putBack(words) {
      if (!f.wait) { area.value = words; return; }
      f.saved = words;
      compose.setWait(true, f.saved);
    }
    // Words a stopped view's refused send gave back for this orb: in front of the draft (or the draft a key wait set
    // aside), with their sentence. Never into live mode's mirrored line: they wait until it ends.
    function claim() {
      const lost = orb && !f.detached && !f.live ? kept.get(orb) : null;
      if (!lost) return;
      kept.delete(orb);
      putBack([lost.words, f.wait ? f.saved : area.value].filter(w => str(w).trim()).join(' '));
      if (lost.line) say(lost.line);
      compose.relayout();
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
    // During a key wait: single keys straight in (after its first 800 ms), and the box stays empty.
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
      const hard = hardKey(e);
      if (hard !== null) { grab(e); if (!(f.wait && early())) sendKey(hard); return; }
      if (f.wait) { waitKey(e); return; }
      if (e.key === 'Backspace' && !area.value && plain(e)) { grab(e); sendKey(DEL); return; }
      if (e.key !== 'Enter' || composing(e)) return;
      if (e.shiftKey) { if (f.live) grab(e); return; }
      grab(e);
      sendNow();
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
    // Any change of the words: set aside in a key wait, else mirrored in live mode (or into it), and the box refitted.
    function edited() {
      if (f.wait) { waitInput(); return; }
      if (f.live) liveEdit(); else maybeLive();
      looked();
    }
    function onInput(e) {
      if (f.detached || f.composing || (isObj(e) && e.isComposing === true)) return;
      edited();
    }
    // The send arrow (Return's twin, ignored during a key wait) and a tap on the older shape's commands list.
    const onSend = () => { if (!f.detached && !f.dead && !f.wait) sendNow(); };
    function onCommand(e) {
      const b = isObj(e) && has(e.target, 'closest') ? e.target.closest('button') : null;
      if (b && isObj(b.classList) && b.classList.contains('term-compose-cmd')) api.tapName(b.getAttribute('data-name'));
    }

    // ---------- the page's handles ----------

    const hear = (t, n, fn) => { if (!has(t, 'addEventListener')) return; t.addEventListener(n, fn); f.unhear.push(() => t.removeEventListener(n, fn)); };
    hear(area, 'keydown', onKeydown);
    hear(area, 'input', onInput);
    hear(area, 'compositionstart', () => { f.composing = true; });
    hear(area, 'compositionend', () => { f.composing = false; onInput(null); });
    hear(compose.send, 'click', onSend);
    hear(compose.el, 'click', onCommand);

    // Off the page and deaf to it; a send on its way goes on unless the field is dead.
    function detach() {
      if (f.detached) return;
      f.detached = true;
      const others = (open.get(orb) || []).filter(fn => fn !== claim);
      if (others.length) open.set(orb, others); else open.delete(orb);
      f.unhear.forEach(fn => fn());
      f.unhear = [];
      ['ownTimer', 'quietTimer'].forEach(clear);
      if (has(compose, 'stop')) compose.stop();
    }
    function end() {
      f.dead = true;
      f.jobs = [];
      ['sendTimer', 'capTimer', 'ownTimer', 'quietTimer'].forEach(clear);
      pending.delete(api);
      const done = f.finished;
      f.finished = null;
      if (done) done();
    }

    const api = {
      el: compose.el,
      area,
      focus(opts) { if (!f.detached && has(area, 'focus')) area.focus({ preventScroll: true, ...(isObj(opts) ? opts : {}) }); },
      focused,
      // Live words are in Claude Code's line already, so they are not kept for a later view (which would type them again).
      words: () => (f.live ? '' : f.wait ? f.saved : area.value),
      put(words) {
        const w = str(words).trim();
        if (!w || f.dead) return;
        const was = f.wait ? f.saved : area.value;
        putBack(was.trim() ? `${was} ${w}` : w);
        compose.relayout();
      },
      // Words from the microphone at the box's caret (the end when it is not focused), heard as typing; never focusing it
      // and never moving the terminal or the page.
      insert(words) {
        const w = str(words).trim();
        if (!w || f.dead) return;
        const v = area.value, on = focused(), fits = n => Number.isSafeInteger(n) && n >= 0 && n <= v.length;
        const [s, e] = on && fits(area.selectionStart) && fits(area.selectionEnd) && area.selectionStart <= area.selectionEnd ? [area.selectionStart, area.selectionEnd] : [v.length, v.length];
        const next = inserted(v, s, e, w);
        area.value = next.value;
        if (on && has(area, 'setSelectionRange')) area.setSelectionRange(next.caret, next.caret);
        f.mic = true;
        try {
          if (typeof win.Event === 'function' && has(area, 'dispatchEvent')) area.dispatchEvent(new win.Event('input', { bubbles: true }));
          else if (!f.composing) edited();
        } finally { f.mic = false; }
      },
      setWait(w) {
        const next = B.KEY_WAITS.includes(w) ? w : '';
        if (next === f.wait) return;
        const was = f.wait;
        f.wait = next;
        if (next) f.waitAt = now();
        if (next && !was) { f.saved = area.value; compose.setWait(true, f.saved); area.value = ''; }
        if (!next) {
          area.value = f.saved;
          f.saved = '';
          compose.setWait(false);
          if (focused() && has(area, 'setSelectionRange')) area.setSelectionRange(area.value.length, area.value.length);
        }
        if (!next && f.held && known()) enterSoon(ENTER_GAP_MS);
        lookOwn();
        lookMenu();
      },
      // The computer has said what the terminal waits for: a held Enter goes 600 ms later unless a key wait is up.
      told() { if (f.held && !f.wait && !f.dead && known()) enterSoon(ENTER_GAP_MS); },
      refresh(read) {
        if (f.detached) return;
        if (read !== undefined) f.read = readOf(read);
        lookOwn();
        lookMenu();
      },
      tapRow(row) {
        if (f.detached || !f.live || !text || !Number.isInteger(row) || row < 0) return false;
        const m = f.read && f.read.menu;
        const hit = m ? m.items.find(i => i.name && row >= i.first && row <= i.last) : null;
        if (!hit) return false;
        pickCommand(hit.name);
        return true;
      },
      tapName(name) {
        const m = f.read && f.read.menu, command = commandOf(name);
        if (f.detached || !f.live || !command || !m || m.where !== 'below' || !m.items.some(i => i.name === command)) return false;
        pickCommand(command);
        return true;
      },
      steady: () => !f.detached && !f.live && !f.wait && !sending() && now() >= f.quietUntil,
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
    compose.relayout();
    return api;
  }

  return Object.freeze({ createTermField, busy, keepDock, watchVoice, WORDS, ENTER_GAP_MS, FINISH_MS, WAIT_DROP_MS, QUIET_MS, OWN_MS });
}));
