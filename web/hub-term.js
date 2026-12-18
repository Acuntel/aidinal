// The main orb's Terminal tab (MT, MO4): the one long-running Claude Code the main orb is, drawn with xterm over the
// hub doors, and the rules for which of its page's tabs shows. The page asks for the replay (the last 48 KB) and then
// hears live pieces (the event hub.term); keys go back through hub.term.write in pieces well under its 16 KB, its size
// through hub.term.resize, and a start (when it never ran, or Enter after it ended) through hub.term.start. Links open
// through link.open, a paste loses the controls that would act as keys (lib/plain-model.js pasteText), and every key
// passes lib/orb-keys.js first, which keeps the talk key from Claude Code. The tab rules are pure: the tab at open, why
// Terminal shows by itself, and the person's choice held unless Terminal is wanted, never Needs you by itself. Nothing
// here reads the page or the clock but through what it is given, so tests run it under Node. In a page this is
// window.AidinalHubTerm.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalHubTerm = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const TABS = Object.freeze(['needs', 'plain', 'terminal']);
  const VIEWS = Object.freeze(['plain', 'terminal']);
  const KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);
  const STUCK_MS = 20000;                 // a start with no session after this long shows Terminal (a sign-in, a trust question)
  const PIECE = 4096;                     // characters per hub.term.write: under its 16 KB however a character is counted
  const PIECE_MOST = 65536;               // a live piece larger than a door or an event may carry is not one
  const WORDS = Object.freeze({
    notYet: 'It goes in as soon as the main orb\'s Claude Code has started.',
    keys: 'The main orb is waiting for a key in Terminal, so answer it there first.',
    auth: 'The main orb needs you to sign in again in Terminal, so do that there first.',
    ended: 'Claude Code has ended. Press Enter to start it again.',
    again: 'Press Enter to try again.',
    kept: 'Your message is kept, and it goes in once Claude Code starts.',
    notRunning: 'The main orb\'s Claude Code is not running, so start it in Terminal first.',
  });
  const SLASH = /^\s*\//;
  const SHELL = /^\s*!/;
  const SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|.)/g;
  const ENDED = `\r\n\x1b[2m${WORDS.ended}\x1b[0m\r\n`;
  // The orb's terminal colours, and its scroll thumb the page's own thin dark one, never xterm's grey.
  const THEME = Object.freeze({ background: 'rgba(0,0,0,0)', foreground: '#e6ece8', cursor: '#c2efd0', selectionBackground: '#3b5346',
    scrollbarSliderBackground: '#2c3d35', scrollbarSliderHoverBackground: '#4f7a62', scrollbarSliderActiveBackground: '#4f7a62' });
  // The page's own keys until the shortcuts file answers, the same as an orb's.
  const DEFAULT_KEYS = Object.freeze({ shortcuts: Object.freeze([['orb.send', 'press', 'Enter'], ['orb.copy', 'press', 'Ctrl+C'], ['orb.paste', 'press', 'Ctrl+V'],
    ['orb.copyOrPaste', 'press', 'Ctrl+Insert'], ['orb.clearBox', 'double', '/'], ['orb.toggleView', 'press', 'Ctrl+Shift+T']]
    .map(([action, type, key]) => Object.freeze({ owner: 'app', action, gesture: Object.freeze({ type, key }) }))) });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const count = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

  // ---------- which tab shows ----------

  /**
   * The tab the page opens on: the one last used (hub.json tab), else the view the settings give, else Plain.
   * @param {object|null} state hub.state's answer
   * @returns {'needs'|'plain'|'terminal'}
   */
  function firstTab(state) {
    const s = isObj(state) ? state : {};
    if (TABS.includes(s.tab)) return s.tab;
    const look = isObj(s.look) ? s.look : {};
    return VIEWS.includes(look.view) ? look.view : 'plain';
  }

  /**
   * Why Terminal should show by itself now, or '' when Plain and Needs you can say everything: 'keys', 'picker' or
   * 'auth' (Claude Code waits for a key, a picker or a sign-in), 'exit' (it ended), or 'starting' (it started STUCK_MS
   * ago and still has no session). A question asked in words is answered in Plain.
   * @param {object|null} state hub.state's answer, its term as the terminal knows it
   * @param {number} now ms
   * @returns {string}
   */
  function wantsTerminal(state, now) {
    const s = isObj(state) ? state : {}, t = isObj(s.term) ? s.term : {};
    if (KEY_WAITS.includes(s.waiting)) return s.waiting;
    if (t.running !== true && count(t.ended) > 0) return 'exit';
    const at = count(t.startedAt);
    return t.running === true && t.ready !== true && at > 0 && count(now) - at >= STUCK_MS ? 'starting' : '';
  }

  /**
   * Which tab shows. The person's choice holds unless Terminal is wanted for a reason they have not turned away from;
   * picking another tab while it is wanted turns away from that reason until a new one comes. While a reply box is
   * focused (held) the tab shown stays. It never goes to Needs you by itself.
   * @param {{chosen?: string, dismissed?: string, shown?: string}|null} choice what the last answer gave
   * @param {string} reason wantsTerminal's answer
   * @param {{toggle?: boolean, set?: string}|null} input the person picked a tab, or pressed Ctrl+Shift+T
   * @param {boolean} [held]
   * @returns {{chosen: string, dismissed: string, shown: string}}
   */
  function chooseTab(choice, reason, input, held) {
    const c = isObj(choice) ? choice : {};
    const chosen = TABS.includes(c.chosen) ? c.chosen : 'plain';
    const was = TABS.includes(c.shown) ? c.shown : chosen;
    const r = str(reason), dismissed = r && c.dismissed === r ? r : '';
    const forced = Boolean(r) && r !== dismissed;
    const i = isObj(input) ? input : {};
    const picked = i.toggle === true ? (was === 'terminal' ? 'plain' : 'terminal') : TABS.includes(i.set) ? i.set : '';
    if (!picked) return { chosen, dismissed, shown: held === true ? was : forced ? 'terminal' : chosen };
    return { chosen: picked, dismissed: forced && picked !== 'terminal' ? r : dismissed, shown: picked };
  }

  /**
   * What the page says instead of sending words while Claude Code waits for a key, a picker or a sign-in, or ''.
   * @param {object|null} state hub.state's answer
   * @returns {string}
   */
  function holdWords(state) {
    const w = isObj(state) ? state.waiting : '';
    return w === 'keys' || w === 'picker' ? WORDS.keys : w === 'auth' ? WORDS.auth : '';
  }

  /**
   * Which of Claude Code's own commands words are: 'slash' (it runs from Plain, then Terminal shows its answer),
   * 'shell' (words that start with !, typed into Terminal for you to run there), or '' for words for the model.
   * @param {unknown} text
   * @returns {''|'slash'|'shell'}
   */
  const commandOf = text => (SHELL.test(str(text)) ? 'shell' : SLASH.test(str(text)) ? 'slash' : '');

  /**
   * Words cut into pieces of at most PIECE characters, never between the two halves of one character.
   * @param {unknown} data
   * @param {number} [size]
   * @returns {string[]}
   */
  function pieces(data, size = PIECE) {
    const text = str(data), out = [];
    for (let at = 0; at < text.length;) {
      let end = Math.min(text.length, at + size);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
      out.push(text.slice(at, end));
      at = end;
    }
    return out;
  }

  // ---------- the terminal ----------

  /**
   * The Terminal tab's xterm, over the hub doors. boot() asks for the replay and gives the terminal its size, starting
   * Claude Code only when it never ran; after it ended, Enter in the terminal (or start()) starts it again.
   * @param {{el: object, Terminal: Function, FitAddon?: Function, call: Function, on: Function, plain: object,
   *   tell?: Function, onChange?: Function, now?: Function, jump?: object, jumpHost?: HTMLElement, still?: Function}} d plain is
   *   lib/plain-model.js (pasteText); tell(words, bad) says a sentence; onChange(facts) hears a start or an end; jump is
   *   web/jump.js, whose button goes in jumpHost's corner, at once under reduced motion (still)
   * @returns {{term: object, fitAddon: object|null, boot: Function, fit: Function, focus: Function, start: Function,
   *   paste: Function, type: Function, facts: Function, openLink: Function, jump: object|null}}
   */
  function createTerm(d) {
    if (!isObj(d) || !d.el || typeof d.Terminal !== 'function' || typeof d.call !== 'function' || typeof d.on !== 'function') {
      throw new Error('The main orb\'s terminal needs its element, xterm and the shell\'s doors.');
    }
    const tell = typeof d.tell === 'function' ? d.tell : () => {};
    const now = typeof d.now === 'function' ? d.now : Date.now;
    const changed = () => { if (typeof d.onChange === 'function') d.onChange(facts()); };
    let state = { running: false, startedAt: 0, ended: 0 }, early = [], asked = false, why = '';
    const facts = () => ({ ...state });
    const openLink = uri => d.call('link.open', { uri }).then(a => { if (a && a.error) tell(a.error, true); });
    const term = new d.Terminal({ fontFamily: 'Consolas, monospace', fontSize: 11.5, lineHeight: 1.12, cursorBlink: true, scrollback: 8000, allowTransparency: true,
      linkHandler: { activate: (e, uri) => openLink(uri), allowNonHttpProtocols: true }, theme: { ...THEME } });
    const fitAddon = typeof d.FitAddon === 'function' ? new d.FitAddon() : null;
    if (fitAddon) term.loadAddon(fitAddon);
    term.open(d.el);
    // Scrolled up, Jump to the newest line shows in the corner of its pane (web/jump.js, TB decision 3).
    const page = isObj(d.jumpHost) && isObj(d.jumpHost.ownerDocument) ? d.jumpHost.ownerDocument : null;
    const jump = page && isObj(d.jump) && typeof d.jump.mountTermJump === 'function'
      ? d.jump.mountTermJump({ term, host: d.jumpHost, doc: page, win: page.defaultView, still: typeof d.still === 'function' ? d.still : () => false }) : null;
    const size = () => ({ cols: term.cols, rows: term.rows });
    const send = data => pieces(data).forEach(piece => d.call('hub.term.write', { data: piece }).then(a => { if (a && a.error) tell(a.error, true); }));
    function fit() { if (!fitAddon) return; try { fitAddon.fit(); } catch { /* not laid out yet; the next resize fits it */ } }
    function start() {
      if (state.running || asked) return;
      asked = true; fit();
      d.call('hub.term.start', size()).then(a => { asked = false; if (a && a.error) { tell(a.error, true); refused(a.error); } });
    }
    // Why its Claude Code could not start, said in the terminal itself once (no control of it reaches xterm), while
    // nothing runs; Enter then tries again.
    function refused(words) {
      const w = str(words).replace(SEQUENCE, '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
      if (!w || state.running || w === why) return;
      why = w;
      term.write(`\r\n\x1b[2m${w} ${WORDS.again}\x1b[0m\r\n`);
    }
    term.onData(data => { if (state.running) send(data); });
    term.onResize(({ cols, rows }) => { if (state.running) d.call('hub.term.resize', { cols, rows }); });
    // After Claude Code ended, or its start was refused, Enter in the terminal starts it again, and goes nowhere else.
    term.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown' || e.key !== 'Enter' || e.shiftKey || state.running || !(state.ended || why)) return true;
      start();
      return false;
    });
    const take = data => {
      if (typeof data !== 'string' || !data || data.length > PIECE_MOST) return;
      if (early) early.push(data); else term.write(data);
    };
    d.on('hub.term', p => take(isObj(p) ? p.d : null));
    d.on('hub.term.started', p => {
      const at = isObj(p) ? count(p.startedAt) : 0;
      if (!at) return;
      state = { running: true, startedAt: at, ended: 0 }; asked = false; why = ''; changed();
    });
    d.on('hub.term.exit', () => {
      if (!state.running && state.ended) return;
      state = { ...state, running: false, ended: now() };
      term.write(ENDED); changed();
    });
    // The replay holds every piece sent before it was answered (the shell answers in order), so those are dropped.
    async function boot() {
      const r = await d.call('hub.term.replay');
      const a = isObj(r) ? r : {};
      early = null;
      if (typeof a.data === 'string' && a.data) term.write(a.data);
      state = { running: a.running === true, startedAt: count(a.startedAt), ended: a.running === true ? 0 : count(a.ended) };
      fit();
      if (state.running) d.call('hub.term.resize', size());
      else if (state.ended) term.write(ENDED);
      else start();
      changed();
    }
    // Words held to talk go into Claude Code's own prompt with no Enter.
    function type(words) {
      const text = d.plain.pasteText(words).trim();
      if (!text || !state.running) return false;
      send(`${text} `); term.focus();
      return true;
    }
    return { term, fitAddon, boot, fit, start, facts, openLink, refused, jump, focus: () => term.focus(), paste: text => term.paste(d.plain.pasteText(text)), type };
  }

  // ---------- keys ----------

  /**
   * Every key on the page, decided by lib/orb-keys.js: the talk key and its masking key never reach Claude Code, and
   * the page does what each answer says (act). A double tap waits, then asks again with a settle.
   * @param {{decide: Function, view: Function, selected: Function, shortcuts: Function, talkKeys: Function, act: Function,
   *   later?: Function, clock?: Function}} d view() is 'plain' while a box takes Enter and 'terminal' while Claude Code
   *   does; clock() is on the key events' own timeline (performance.now in a page)
   * @returns {{onKey: Function, clear: Function}}
   */
  function createKeys(d) {
    const later = typeof d.later === 'function' ? d.later : (fn, ms) => setTimeout(fn, ms);
    const clock = typeof d.clock === 'function' ? d.clock : () => performance.now();
    const down = new Set();
    let state = null, timer = 0;
    const held = e => e.code || e.key;
    function decideKey(ev) { const a = d.decide(ev, d.view(), state, d.shortcuts(), d.talkKeys()); state = a.state; return a; }
    function onKey(e) {
      if (e.type === 'keydown') down.add(held(e)); else down.delete(held(e));
      const a = decideKey({ type: e.type, key: e.key, code: e.code, keyCode: e.keyCode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
        repeat: e.repeat, t: e.timeStamp, selected: Boolean(d.selected()) });
      if (!a.pass) e.stopPropagation();
      if (a.prevent) e.preventDefault();
      if (a.wait) { clearTimeout(timer); timer = later(() => d.act(decideKey({ type: 'settle', t: clock(), held: down.size > 0 }).action, null), a.wait); }
      d.act(a.action, e);
    }
    return { onKey, clear: () => down.clear() };
  }

  return Object.freeze({ firstTab, wantsTerminal, chooseTab, holdWords, commandOf, pieces, createTerm, createKeys, TABS, WORDS, STUCK_MS, PIECE, DEFAULT_KEYS, ENDED });
}));
