// The phone's sheets, drawn over the page (web/phone.js): an orb's, the main orb's, and a finished line's mock. Your own
// orb and the main orb have two tabs, Plain and Terminal, as one segmented control. Plain is the same feed as the
// computer's Plain tab, newest at the bottom, from the feed route (the state's newest part until it answers); the main
// orb's starts with its Earlier messages, and its answers stay whole. While the orb works, the slot for the small
// jiggling drop (web/phone-main.js createDrop) sits at the foot of Plain beside the step it is on; no word says it
// works. Terminal is a slot the page puts the live terminal in (web/phone-term.js). Under Plain the message box texts
// that orb: one field (boxHtml, PY decision 8) with the + for photos and files at its left and send at its right, which
// the home's box shares. What is sent shows in its Plain at once, marked while it is on its way, with the drop under
// it, until its real line comes in the feed; one that failed keeps its words and offers to go again (PT decision 4:
// pendingLine, settlePending); one with files says how many. createSender sends them, in order, waiting first for any
// file still going up (web/phone-attach.js, PY decision 9). A teammate's orb shows Plain only, its feed made from its
// public view, never their words, and has no
// box. The tabs and panels take a scope, so the home's main orb (web/phone-main.js) draws the same ones. sheetHtml is
// pure; createFeedLoader runs in a page: it asks the feed route for the open feed, then every 3 s while the page is
// seen, with the ETag it got, so an unchanged feed costs a 304. The remote's own sheets (settings, new, helpers) have
// neither feed nor terminal: the page's plug-in draws them (web/phone.js), in the same frame (frameHtml); without one
// such a sheet keeps its title and Close. The plug-in's tools for an orb sit under the name of your own orb's sheet,
// the main orb's and a teammate's. In a page this is window.AidinalPhoneSheet; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  // The attach module's LEAD, looked for each time: it loads after this file (web/phone-attach.js)
  const lead = () => { const a = root ? root.AidinalPhoneAttach : null; return a && typeof a === 'object' && typeof a.LEAD === 'string' ? a.LEAD : ''; };
  const deps = { copy: need('AidinalCopy', '../lib/copy.js'), feedPage: need('AidinalPlainFeed', './plain-feed.js'), jump: need('AidinalJump', './jump.js'), lead };
  if (!deps.copy || !deps.feedPage) throw new Error('The phone\'s sheets need /x/copy.js and /web/plain-feed.js, so load them first.');
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneSheet = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { copy, feedPage, jump } = deps;
  const leadOf = () => deps.lead() || LEAD;

  const MAIN = 'main';
  const MAIN_COLOR = '#ff8a1f';     // the main orb is the one orange orb
  const TABS = Object.freeze(['plain', 'term']);
  const REMOTE_KINDS = Object.freeze(['settings', 'new', 'helpers']);   // the remote's own sheets, drawn by the page's plug-in
  const TOOLED = Object.freeze(['own', 'main', 'theirs']);             // the sheets the plug-in's tools for an orb sit in
  const CLASSES = /^[a-z][a-z0-9 -]{0,60}$/;
  const FEED_MS = 3000;            // an open Plain tab looks again this often while the page is seen
  const FETCH_LIMIT_MS = 4000;     // as every request the phone makes (lib/phone-view.js)
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const COLOR = /^#[0-9a-f]{6}$/i;
  const MUTED = '#8fa59a';
  const WORDS = Object.freeze({
    close: 'Close', mockTitle: 'Mock', orbGone: 'This orb is not open any more.', teammate: 'A teammate', send: 'Send', feedEmpty: 'Nothing to show yet.',
    views: 'Show', plain: 'Plain', terminal: 'Terminal', mainTitle: 'Main orb', noMain: 'The main orb is not running.',
    tell: name => `Message ${name}`, tellMain: 'Message the main orb',
    told: 'Sent. It reaches the orb as its next prompt.', toldLater: 'Sent. It goes in as soon as the orb is ready.',
    toldMain: 'Sent to the main orb.', queued: 'Goes in as soon as the main orb has started.',
    // read out only, never shown: the drop says it on screen
    working: 'It is working.', mainWorking: 'The main orb is working.',
    keysWait: 'This orb is waiting for a key, so answer it in its Terminal.', pickWait: 'This orb is waiting for a choice in a menu, so pick it in its Terminal.',
    mainKeys: 'The main orb is waiting for a key, so answer it in its Terminal.', mainPick: 'The main orb is waiting for a choice in a menu, so pick it in its Terminal.',
    mainAuth: 'The main orb needs you to sign in again on the computer.', keptMain: 'Your message goes in once the main orb starts.',
    notSent: 'Not sent. Tap to try again.', shell: 'Words that start with ! run as a shell command, so type them in the Terminal.',
    attach: 'Add a photo or file', voice: 'Words for the message', filesFirst: 'Sending the files first.', fileFailed: 'A file did not reach the computer, so try it again or remove it.',
    slashFiles: 'A slash command cannot carry files, so send the files in a message of their own.',
    attached: n => (n === 1 ? '1 file is attached.' : `${n} files are attached.`),
  });
  // How a message the phone sent with files starts in its orb's feed when it has no words of its own (lib/phone-uploads.js
  // composes it; web/phone-attach.js says the same LEAD)
  const LEAD = 'I attached';
  const FILE_ID = /^[A-Za-z0-9_-]{8,64}$/;   // an upload's id, as the upload route gives it (16 random bytes in base64url)
  const FILES_MOST = 5;                       // files a message carries at most
  const PENDING_MOST = 20;          // lines on their way a page holds at most
  const PENDING_STATES = Object.freeze(['sending', 'sent', 'failed']);
  const MATCH_MIN = 24;             // a feed's line cut short matches what was sent by its start, from this many characters
  const SENT_KEEP_MS = 2 * 60 * 1000;   // a line the computer took shows this long at most while its real line has not come
  const SHELL_LINE = /^\s*!/, SLASH_LINE = /^\s*\//;
  const CID = /^[A-Za-z0-9_-]{8,64}$/;   // a message's id, as the say route takes it (lib/phone-server.js SAY_ID)
  const SEND_ICON = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.8M5.2 9.4L10 4.6l4.8 4.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const PLUS_ICON = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.25v11.5M4.25 10h11.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const plain = v => copy.plain(str(v));
  const colorOf = (c, fallback = MUTED) => (COLOR.test(str(c)) ? c : fallback);
  const shortName = name => { const p = plain(name); const head = p.split(':')[0].trim(); return head || p; };
  const disabled = on => (on ? ' disabled' : '');
  const tabOf = sh => (isObj(sh) && TABS.includes(sh.tab) ? sh.tab : 'plain');
  const orbOf = (s, sh) => (isObj(s) ? list(s.orbs).find(o => isObj(o) && o.id === sh.id && o.owner === sh.owner) || null : null);
  const mainRuns = s => isObj(s) && isObj(s.main) && s.main.running === true;

  /**
   * What a sheet shows: the main orb, your own orb, a teammate's, a mock, one of the remote's own (settings, new,
   * helpers), one that closed, or none; the key its feed and terminal go by; and its tab (always plain for a teammate's
   * orb, a mock, the remote's own or one that closed).
   * @param {object|null} s the state from /api/phone/state
   * @param {object|null} sh the open sheet
   * @returns {{kind: 'main'|'own'|'theirs'|'mock'|'remote'|'gone'|'none', key: string, tab: 'plain'|'term'}}
   */
  function viewOf(s, sh) {
    const none = kind => ({ kind, key: '', tab: 'plain' });
    if (!isObj(sh)) return none('none');
    if (sh.kind === 'mock') return none('mock');
    if (REMOTE_KINDS.includes(sh.kind)) return none('remote');
    if (sh.kind === 'main') return mainRuns(s) ? { kind: 'main', key: MAIN, tab: tabOf(sh) } : none('gone');
    const orb = orbOf(s, sh);
    if (!orb) return none('gone');
    return orb.own === true ? { kind: 'own', key: orb.id, tab: tabOf(sh) } : { kind: 'theirs', key: orb.id, tab: 'plain' };
  }

  /** The feed route of an orb, or of the main orb. */
  const feedUrl = key => `/api/phone/orb/${encodeURIComponent(str(key))}/feed`;

  // ---------- the parts of a sheet ----------

  const SCOPE = /^[a-z]{1,12}$/, ACT = /^[a-z]{1,12}(?:-[a-z]{1,12})?$/;
  const scopeOf = v => (SCOPE.test(str(v)) ? v : 'sheet');

  /**
   * Plain and Terminal as one segmented control, the open tab raised.
   * @param {'plain'|'term'} tab
   * @param {string} [scope] the ids' prefix: sheet, or home for the home's main orb
   * @param {string} [act] what a tap on a tab does: tab, or main-tab for the home's
   * @returns {string}
   */
  function tabsHtml(tab, scope = 'sheet', act = 'tab') {
    const at = scopeOf(scope), does = ACT.test(str(act)) ? act : 'tab';
    const one = (id, words) => `<button type="button" role="tab" id="${at}-tab-${id}" class="tab" data-act="${does}" data-tab="${id}" aria-selected="${tab === id}" `
      + `aria-controls="${at}-panel"${tab === id ? '' : ' tabindex="-1"'}>${words}</button>`;
    return `<div class="tabs" role="tablist" aria-label="${WORDS.views}" style="--at:${tab === 'term' ? 1 : 0}">${one('plain', WORDS.plain)}${one('term', WORDS.terminal)}</div>`;
  }

  /**
   * The Terminal panel: a slot the page puts the orb's live terminal in.
   * @param {string} key the orb's id, or main
   * @param {string} [scope]
   * @param {string} [cls] another class for the panel
   * @returns {string}
   */
  const termHtml = (key, scope = 'sheet', cls = '') => `<div class="term-panel${cls ? ` ${esc(cls)}` : ''}" id="${scopeOf(scope)}-panel" role="tabpanel" `
    + `aria-labelledby="${scopeOf(scope)}-tab-term"><div class="term-slot" data-term="${esc(key)}"></div></div>`;

  // The drop's slot at the foot of Plain, in the orb's own colour, beside the step it is on now. The drop is drawn in it
  // by the page (web/phone-main.js createDrop); its label is for screen readers only.
  const dropRowHtml = (key, color, now, said) => `<div class="fd-now"><span class="drop-slot" data-drop-slot="${esc(key)}" data-color="${colorOf(color)}" role="img" `
    + `aria-label="${esc(said)}"></span><span class="fd-doing">${esc(now ? now.words : '')}</span></div>`;

  // ---------- a message on its way (PT decision 4) ----------

  /**
   * Which of Claude Code's own commands words are: 'shell' (!, never sent from a phone's box), 'slash' (it runs, and
   * Terminal shows its answer) or '' for words for the model.
   * @param {unknown} text
   * @returns {''|'shell'|'slash'}
   */
  const commandOf = text => (SHELL_LINE.test(str(text)) ? 'shell' : SLASH_LINE.test(str(text)) ? 'slash' : '');

  /**
   * A message's line, the moment it is sent: its words, the orb it goes to, the box it came from, the ids of the "you"
   * lines its Plain showed then, so an older line with the same words is never taken for it, and the id it goes to the
   * computer with (cid, a short safe token or ''), the same on Try again, so the computer types it once, and the ids of
   * the files that go with it (safe tokens, each once, at most FILES_MOST); with files its words may be empty.
   * @param {{id: string, key: string, text: string, box: 'say'|'tell', seen?: string[], cid?: string, files?: string[]}} o
   * @returns {{id: string, key: string, text: string, box: string, slash: boolean, seen: string[], cid: string, files: string[], state: 'sending'}}
   */
  function pendingLine(o) {
    const x = isObj(o) ? o : {};
    const text = str(x.text).trim();
    const files = [...new Set(list(x.files).filter(id => FILE_ID.test(str(id))))].slice(0, FILES_MOST);
    return { id: str(x.id), key: str(x.key), text, box: x.box === 'tell' ? 'tell' : 'say', slash: commandOf(text) === 'slash',
      seen: list(x.seen).filter(id => typeof id === 'string'), cid: CID.test(str(x.cid)) ? x.cid : '', files, state: 'sending' };
  }
  const filesOf = l => list(isObj(l) ? l.files : []);
  const isPending = l => isObj(l) && str(l.id) !== '' && (str(l.text) !== '' || filesOf(l).length > 0) && PENDING_STATES.includes(l.state);

  /** The lines with one more at the end, the oldest let go past PENDING_MOST. @param {object[]} lines @param {object} one @returns {object[]} */
  const addPending = (lines, one) => [...list(lines).filter(isPending), one].slice(-PENDING_MOST);
  /**
   * The lines with one in another state ('sending', 'sent' or 'failed'); a line marked sent keeps when (at, ms).
   * @param {object[]} lines @param {string} id @param {string} state @param {number} [at] @returns {object[]}
   */
  const markPending = (lines, id, state, at) => list(lines).map(l => (isObj(l) && l.id === id && PENDING_STATES.includes(state)
    ? { ...l, state, ...(state === 'sent' && Number.isFinite(at) ? { sentAt: at } : {}) } : l));
  /** The lines without one. @param {object[]} lines @param {string} id @returns {object[]} */
  const dropPending = (lines, id) => list(lines).filter(l => !(isObj(l) && l.id === id));

  // Words as a feed's line and a sent message are compared: one line, lower case. A feed's line cut short (it ends in an
  // ellipsis) matches by its start.
  const CUT = /(?:\.\.\.|\u2026)$/;
  const wordsKey = t => str(t).replace(/\s+/g, ' ').trim().toLowerCase();
  function sameWords(shown, sent) {
    const a = wordsKey(shown), b = wordsKey(sent);
    if (a === '' || a === b) return a !== '';
    const head = a.replace(CUT, '').trimEnd();
    return CUT.test(a) && head.length >= MATCH_MIN && b.startsWith(head);
  }
  // A message with files reaches its feed with the file lines after its words and a blank line (lib/phone-uploads.js
  // compose), so its feed line is its words followed at once by LEAD, or with no words starts with LEAD; a feed's line
  // cut short matches by its start, its words and LEAD together. A line that only starts with its words is another
  // message ("fix it" is not "fix it now please").
  function sameStart(shown, sent) {
    const a = wordsKey(shown), b = wordsKey(sent), lead = wordsKey(leadOf());
    if (b === '') return a.startsWith(lead);
    return a === b || a.startsWith(`${b} ${lead}`) || sameWords(shown, `${b} ${lead}`);
  }
  // A failed line that holds files is never taken by a feed line: Try again sends it with the same id (the computer
  // types it once), so a newer message with the same words, or with no words, never clears it or takes its place.
  const matches = (shown, l) => {
    if (!filesOf(l).length) return sameWords(shown, l.text);
    return l.state !== 'failed' && sameStart(shown, l.text);
  };

  /**
   * The items an orb's Plain shows now: the main orb's feed from its route (the state's chat until it answers), or
   * your own orb's from its route (the state's newest part until it answers).
   * @param {object|null} s the state
   * @param {object} u what the page holds
   * @param {string} key the orb's id, or main
   * @returns {object[]}
   */
  function shownItems(s, u, key) {
    const ui = isObj(u) ? u : {};
    if (key === MAIN) {
      const feed = isObj(ui.mainFeed) && ui.mainFeed.key === MAIN ? ui.mainFeed : routed(ui, MAIN);
      return feed ? list(feed.items) : chatItems(isObj(s) ? s.chat : []);
    }
    const feed = routed(ui, key);
    if (feed) return list(feed.items);
    const orb = isObj(s) ? list(s.orbs).find(x => isObj(x) && x.id === key && x.own === true) : null;
    return orb ? list(orb.feed) : [];
  }

  /** The ids of the "you" lines an orb's Plain shows now. @param {object|null} s @param {object} u @param {string} key @returns {string[]} */
  const youIdsOf = (s, u, key) => shownItems(s, u, key).filter(i => isObj(i) && i.k === 'you' && typeof i.id === 'string').map(i => i.id);

  /**
   * The lines still on their way: each one whose real "you" item now shows in its orb's Plain (a new one, with its
   * words) is gone, one item for one line, the oldest first, so nothing shows twice. A line the computer took more than
   * SENT_KEEP_MS before now is gone too, so a line whose feed item never matches does not stay with its drop.
   * @param {object|null} s the state
   * @param {{pending?: object[]}} u what the page holds
   * @param {number} [now] ms, on the clock sentAt was taken on; without it nothing expires
   * @returns {object[]}
   */
  function settlePending(s, u, now) {
    const expired = l => l.state === 'sent' && Number.isFinite(now) && Number.isFinite(l.sentAt) && now - l.sentAt > SENT_KEEP_MS;
    const lines = list(isObj(u) ? u.pending : []).filter(l => isPending(l) && !expired(l));
    const used = new Set();
    return lines.filter(l => {
      const real = shownItems(s, u, l.key).find(i => isObj(i) && i.k === 'you' && !l.seen.includes(i.id) && !used.has(`${l.key}|${i.id}`) && matches(i.text, l));
      if (real) used.add(`${l.key}|${real.id}`);
      return !real;
    });
  }

  // A line on its way, marked while it goes; one that failed keeps its words and offers to go again. A line with files
  // says how many under its words, muted.
  function pendingHtml(lines, whole) {
    const who = whole ? `<span class="fd-who">${esc(feedPage.WORDS.phone)}</span>` : '';
    const files = l => (filesOf(l).length ? `<span class="fd-attached">${WORDS.attached(filesOf(l).length)}</span>` : '');
    return list(lines).filter(isPending).map(l => (l.state === 'failed'
      ? `<div class="fd-pending is-failed" data-pending="${esc(l.id)}"><p class="fd-you">${who}${esc(l.text)}${files(l)}</p>`
        + `<button type="button" class="fd-retry" data-act="resend" data-pending="${esc(l.id)}">${WORDS.notSent}</button></div>`
      : `<p class="fd-you fd-pending${l.state === 'sending' ? ' is-sending' : ''}" data-pending="${esc(l.id)}">${who}${esc(l.text)}${files(l)}</p>`)).join('');
  }
  const pendingFor = (u, key) => list(isObj(u) ? u.pending : []).filter(l => isPending(l) && l.key === key);

  /**
   * An orb's Plain: its feed, then the lines on their way to it, and, while it works on an open turn or a line is on
   * its way, the drop's slot at its foot beside the step it is on (that step is not drawn twice), then the Jump to the
   * newest line button (TB decision 3), hidden until the page shows it. The main orb's is drawn whole: its answers in
   * full with their links, who sent each message, and Earlier first.
   * @param {{key: string, items: object[], earlier?: object[], whole?: boolean, mine?: boolean, working?: boolean,
   *   turns?: boolean, color?: string, scope?: string, cls?: string, tabbed?: boolean, pending?: object[]}} o turns:
   *   false for a feed made from a public view, which has no turns; tabbed: false for a teammate's, which has no tabs;
   *   pending: the lines on their way to this orb
   * @returns {string}
   */
  function plainHtml(o) {
    const x = isObj(o) ? o : {};
    const items = list(x.items), lines = list(x.pending).filter(isPending);
    const going = lines.some(l => l.state !== 'failed');
    const working = x.working === true && (x.turns === false || feedPage.turnOpen(items));
    const now = working && !going ? feedPage.nowOf(items) : null;
    const feed = feedPage.render({ items, mine: x.mine !== false, empty: lines.length ? '' : WORDS.feedEmpty, whole: x.whole === true,
      earlier: x.whole === true ? list(x.earlier) : [], skip: now ? now.id : '' });
    const said = str(x.key) === MAIN ? WORDS.mainWorking : WORDS.working;
    const body = feed + pendingHtml(lines, x.whole === true) + (working || going ? dropRowHtml(str(x.key), x.color, now, said) : '');
    // Jump to the newest line follows the feed, outside what scrolls, at its foot; the page shows it while it is scrolled up.
    const at = scopeOf(x.scope), cls = `plain${x.cls ? ` ${esc(x.cls)}` : ''}`, after = jump ? jump.jumpHtml('', 'after') : '';
    if (x.tabbed === false) return `<div class="${cls}">${body}</div>${after}`;
    return `<div class="${cls}" id="${at}-panel" role="tabpanel" aria-labelledby="${at}-tab-plain" tabindex="0">${body}</div>${after}`;
  }

  /**
   * The main orb's chat from the state, as feed items until its feed route answers: what was said and its answers.
   * @param {object[]} chat the state's chat ({id, who: 'you'|'main', phone, text})
   * @returns {object[]}
   */
  function chatItems(chat) {
    return list(chat).filter(m => isObj(m) && str(m.text)).map((m, i) => (m.who === 'main'
      ? { id: `c${esc(m.id)}`, t: i, k: 'end', dot: 'ok', text: m.text, meta: '' }
      : { id: `c${esc(m.id)}`, t: i, k: 'you', who: m.phone === true ? 'phone' : 'you', text: m.text }));
  }

  const routed = (u, key) => (isObj(u.feed) && u.feed.key === key ? u.feed : null);

  /**
   * A message box (TD contract C8): the terminal's box exactly (web/phone-compose.js gives its look, shape, growth and
   * presses), the words first, then the + for photos and files (web/phone-attach.js owns its taps), then the voice part
   * holding the hidden box the microphone writes into (web/phone-voice.js puts its mic before send there) and send. One
   * row when empty (data-shape="row"; web/phone-compose.js stacks it from the first letter). A box whose files are still
   * going up holds send (data-hold).
   * @param {{act: 'say'|'tell', orb?: string, id: string, hint: string, off?: boolean, hold?: boolean}} o hint: plain
   *   words, escaped here; orb: the tell form's orb; id: the words' id ('say-text' or 'tell-text')
   * @returns {string}
   */
  function boxHtml(o) {
    const x = isObj(o) ? o : {}, hint = esc(x.hint), id = esc(x.id), off = disabled(x.off === true), act = x.act === 'tell' ? 'tell' : 'say';
    const form = act === 'tell' ? `<form class="composer" data-act="tell" data-orb="${esc(x.orb)}">` : '<form class="composer" data-act="say">';
    return `${form}<label class="vh" for="${id}">${hint}</label><div class="msg-box" data-shape="row">`
      + `<textarea class="msg-words" id="${id}" name="text" rows="1" placeholder="${hint}" enterkeyhint="enter" autocomplete="off" autocapitalize="sentences" maxlength="2000"${off}></textarea>`
      + `<button type="button" class="attach" data-attach aria-label="${WORDS.attach}"${off}>${PLUS_ICON}</button><div class="msg-voice">`
      + `<textarea class="msg-voice-box vh" id="${act}-voice" data-voice="plain" tabindex="-1" aria-hidden="true" rows="1" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="${WORDS.voice}"${off}></textarea>`
      + `<button type="submit" class="send" data-send aria-label="${WORDS.send}"${x.hold === true ? ' data-hold aria-disabled="true"' : ''}${off}>${SEND_ICON}</button></div></div></form>`;
  }

  /**
   * The line under a box: the computer's reason a message did not go, or what a message that went says.
   * @param {{error?: string, said?: string}} t
   * @returns {string}
   */
  const toldHtml = t => (str(t.error) ? `<p class="say-error bad" role="alert">${esc(t.error)}</p>` : str(t.said) ? `<p class="say-error muted" role="status">${esc(t.said)}</p>` : '');

  // The bar at the foot of your own orb's sheet or the main orb's: what is typed goes in as its next prompt. An orb
  // waiting for a key or a choice in a menu says so instead, and that its Terminal answers it.
  function tellHtml(id, name, waits, u, live) {
    if (waits) return `<div class="tell-bar"><p class="line-note">${waits}</p></div>`;
    const t = isObj(u.tell) && u.tell.orb === id ? u.tell : {};
    const hint = id === MAIN ? WORDS.tellMain : WORDS.tell(shortName(name));
    return `<div class="tell-bar">${boxHtml({ act: 'tell', orb: id, id: 'tell-text', hint, off: !live || t.busy === true, hold: t.hold === true })}${toldHtml(t)}</div>`;
  }

  function waitsOf(orb) {
    const asking = orb.state === 'question' || orb.waiting === 'question';
    if (orb.state === 'keys' || orb.waiting === 'keys') return WORDS.keysWait;
    return asking && list(orb.options).length ? WORDS.pickWait : '';
  }

  function orbSheet(s, sh, u, live, glassOf) {
    const orb = orbOf(s, sh);
    if (!orb) return `<p class="muted">${WORDS.orbGone}</p>`;
    // A teammate's orb names its owner in their colour here too, as its drop does; the words read "Brady's orb".
    const who = orb.own ? '' : `<span class="owner" style="--who:${colorOf(orb.color)}">${esc(plain(orb.ownerName) || WORDS.teammate)}</span>`;
    // A dot of the orb's own glass, as its drop is drawn, so the sheet you text it from is plainly that orb.
    const meta = `<p class="sheet-meta"><i class="glass-dot" style="--glass:${glassOf(orb)}" aria-hidden="true"></i>${who}${esc(plain(isObj(orb.model) ? orb.model.name : ''))}</p>`;
    const working = orb.state === 'working';
    if (orb.own !== true) {
      return meta + plainHtml({ key: orb.id, items: feedPage.fromStatus(orb), mine: false, working, turns: false, color: glassOf(orb), tabbed: false });
    }
    const view = viewOf(s, sh), feed = routed(u, orb.id);
    const panel = view.tab === 'term' ? termHtml(orb.id) : plainHtml({ key: orb.id, items: feed ? feed.items : list(orb.feed), working, color: glassOf(orb), pending: pendingFor(u, orb.id) });
    return meta + tabsHtml(view.tab) + panel + tellHtml(orb.id, orb.name, waitsOf(orb), u, live);
  }

  // The main orb waiting for a key or a menu is answered in its Terminal, and a sign-in on the computer, so its box says
  // so instead.
  const MAIN_WAITS = Object.freeze({ keys: WORDS.mainKeys, picker: WORDS.mainPick, auth: WORDS.mainAuth });

  /**
   * What the main orb waits for, as the sentence its box says instead, or ''.
   * @param {object} main the state's main
   * @returns {string}
   */
  const mainWaits = main => (isObj(main) && Object.prototype.hasOwnProperty.call(MAIN_WAITS, str(main.waiting)) ? MAIN_WAITS[main.waiting] : '');

  /**
   * The main orb's Plain, on its sheet or the home: the route's feed with Earlier, or the state's chat until it answers.
   * @param {object} s the state
   * @param {object} u what the page holds (mainFeed, or feed when it is the main orb's)
   * @param {{scope?: string, cls?: string}} [o]
   * @returns {string}
   */
  function mainPlainHtml(s, u, o = {}) {
    const feed = isObj(u.mainFeed) && u.mainFeed.key === MAIN ? u.mainFeed : routed(u, MAIN);
    return plainHtml({ key: MAIN, items: feed ? feed.items : chatItems(s.chat), earlier: feed ? feed.earlier : [], whole: true, working: s.busy === true,
      color: MAIN_COLOR, scope: o.scope, cls: o.cls, pending: pendingFor(u, MAIN) });
  }

  function mainSheet(s, sh, u, live) {
    if (!mainRuns(s)) return `<p class="muted">${esc(str(isObj(s) && isObj(s.main) ? s.main.say : '') || WORDS.noMain)}</p>`;
    const view = viewOf(s, sh);
    const panel = view.tab === 'term' ? termHtml(MAIN) : mainPlainHtml(s, u);
    return tabsHtml(view.tab) + panel + tellHtml(MAIN, WORDS.mainTitle, mainWaits(s.main), u, live);
  }

  /**
   * A sheet's frame: its title and Close in its bar, then what goes under the bar and its body. With a piece beside the
   * title (an orb's model chip, PZ decision 16) the title and that piece sit together in a group of their own; without
   * one the frame is exactly as it always was.
   * @param {{title?: string, cls?: string, head?: string, body?: string, aside?: string}} o title, head, body and aside are
   *   HTML, already escaped; aside: drawn right after the title, only when a non-empty string; cls: more classes for the
   *   sheet (lower-case words)
   * @returns {string}
   */
  function frameHtml(o) {
    const x = isObj(o) ? o : {};
    const cls = CLASSES.test(str(x.cls)) ? ` ${x.cls}` : '';
    const title = `<h2 id="sheet-h">${str(x.title)}</h2>`, aside = str(x.aside);
    return `<div class="sheet${cls}" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar">${aside ? `<div class="sheet-title">${title}${aside}</div>` : title}`
      + `<button type="button" class="btn" data-act="close">${WORDS.close}</button></div>${str(x.head)}${str(x.body)}</div>`;
  }

  /**
   * The sheet part's HTML: an orb's sheet, the main orb's, a mock, or the frame of one of the remote's own, from the
   * state and what is open. Pure.
   * @param {object|null} s the state
   * @param {{sheet?: object|null, feed?: {key: string, items: object[], earlier: object[]}|null, tell?: object|null}} u
   *   what the page holds: the open sheet ({kind: 'orb'|'main'|'mock'|'settings'|'new'|'helpers', id, owner?, title,
   *   tab?}), the feed the route gave and the message last sent from a sheet
   * @param {boolean} live online: boxes and buttons work
   * @param {(orb: object) => string} glassOf the colour of an orb's drop
   * @param {(view: object) => string} [tools] the plug-in's tools for an orb (viewOf's answer), under the name
   * @param {(view: object) => string} [bar] the plug-in's piece for an orb beside its name, in the bar (its model chip)
   * @returns {string}
   */
  function sheetHtml(s, u, live, glassOf, tools, bar) {
    const ui = isObj(u) ? u : {};
    const sh = isObj(ui.sheet) ? ui.sheet : null;
    if (!sh) return '';
    const view = viewOf(s, sh);
    if (view.kind === 'remote') return frameHtml({ title: esc(plain(sh.title)), cls: 'is-remote' });
    const mock = sh.kind === 'mock', main = sh.kind === 'main';
    const title = main ? `<i class="main-ring" aria-hidden="true"></i>${WORDS.mainTitle}` : esc(plain(sh.title)) || WORDS.mockTitle;
    const body = mock ? `<iframe class="mock" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${title}" src="/api/phone/mock/${encodeURIComponent(str(sh.id))}"></iframe>`
      : main ? mainSheet(s, sh, ui, live) : orbSheet(s, sh, ui, live, glassOf);
    const plugged = fn => { const out = typeof fn === 'function' && TOOLED.includes(view.kind) ? fn(view) : ''; return typeof out === 'string' ? out : ''; };
    return frameHtml({ title, cls: mock ? 'is-mock' : main ? 'is-main' : '', head: plugged(tools), aside: plugged(bar), body });
  }

  // ---------- in a page: the open sheet's feed ----------

  async function ask(win, key, etag, o) {
    const ctrl = new win.AbortController();
    const timer = win.setTimeout(() => ctrl.abort(), o.limitMs);
    try {
      const headers = { ...o.headers, ...(etag ? { 'if-none-match': etag } : {}) };
      const res = await win.fetch(feedUrl(key), { cache: 'no-store', credentials: 'same-origin', headers, signal: ctrl.signal });
      const json = res.status === 200 ? await res.json().catch(() => null) : null;
      return { status: res.status, json, etag: str(res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : '') };
    } catch { return { status: 0, json: null, etag: '' }; } finally { win.clearTimeout(timer); }
  }

  /**
   * Keeps the open sheet's feed fresh: follow(key) asks at once for a new sheet ('' stops), refresh() asks again now
   * unless a look is on its way.
   * @param {{win: Window, onFeed: (feed: {key: string, items: object[], earlier: object[]}) => void, onPair: () => void, limitMs?: number,
   *   headers?: object}} o headers: sent with every look (lib/phone-view.js PAGE_HEADERS)
   * @returns {{follow: (key: string) => void, refresh: () => void}}
   */
  function createFeedLoader(o) {
    if (!isObj(o) || !isObj(o.win) || typeof o.win.fetch !== 'function') throw new Error('The feed loader needs a window to ask from.');
    const win = o.win;
    const how = { limitMs: Number.isFinite(o.limitMs) && o.limitMs > 0 ? o.limitMs : FETCH_LIMIT_MS, headers: isObj(o.headers) ? { ...o.headers } : {} };
    let key = '', etag = '', timer = 0, looks = 0, asking = false;
    const stop = () => { if (timer) win.clearTimeout(timer); timer = 0; };
    const seen = () => !(isObj(win.document) && win.document.hidden === true);
    async function look() {
      if (!key) return;
      stop();
      looks += 1;
      asking = true;
      const k = key, n = looks, got = await ask(win, k, etag, how);
      if (n === looks) asking = false;
      if (k !== key || n !== looks) return;   // a newer look, or another sheet, has it now
      if (got.status === 401) { key = ''; o.onPair(); return; }
      if (got.status === 200 && isObj(got.json)) { etag = got.etag; o.onFeed({ key: k, items: list(got.json.items), earlier: list(got.json.earlier) }); }
      if (seen()) timer = win.setTimeout(look, FEED_MS);
    }
    return {
      follow(next) {
        const k = str(next);
        if (k === key) return;
        stop();
        key = k; etag = '';
        if (key) look();
      },
      refresh() { if (key && !asking) look(); },
    };
  }

  // ---------- in a page: sending a message (PT decision 4, PY contract C4) ----------

  const SETTLE_MS = 120000;         // a message waits this long at most for its files to finish going up (the uploads' own limit)
  const FILES_CODE = 'files';       // the computer's code for a refusal of a message's files no retry can mend (lib/phone-uploads.js)
  const MESSAGE_ID_BYTES = 16;
  const SAY_URL = '/api/phone/say';

  // A message's own id (crypto.randomUUID where the page has it), sent with it and again on Try again, so a message the
  // computer took just as the phone gave up waiting is typed once (lib/phone-server.js createSayMemory).
  function messageId(win) {
    const c = isObj(win) ? win.crypto : null;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = c && typeof c.getRandomValues === 'function' ? c.getRandomValues(new Uint8Array(MESSAGE_ID_BYTES))
      : Array.from({ length: MESSAGE_ID_BYTES }, () => Math.floor(Math.random() * 256));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  // The line under a box, by the box it came from: the home's (say) or an orb sheet's (tell).
  const toldPatch = (line, patch) => (line.box === 'say' ? { say: { error: '', busy: false, said: '', ...patch } }
    : { tell: { orb: line.key, busy: false, error: '', said: '', ...patch } });

  // What a sent message says: a message kept because the main orb's Claude Code did not start says why, and one that
  // waits for its orb to be ready says so. A message that went says nothing: its line in Plain shows it.
  function saidOf(line, json) {
    const refused = line.key === MAIN ? str(json.refused) : '';
    if (refused) return `${refused} ${WORDS.keptMain}`;
    if (line.box === 'say' || json.queued !== true) return '';
    return line.key === MAIN ? WORDS.queued : WORDS.toldLater;
  }

  // Why words (and files) cannot go from a phone's box, or ''.
  const refusalOf = (text, files) => (commandOf(text) === 'shell' ? WORDS.shell : files > 0 && commandOf(text) === 'slash' ? WORDS.slashFiles : '');

  /**
   * Sends the phone's messages. A message shows the instant it is sent: its line goes in its orb's Plain at once,
   * marked while it is on its way, and the box empties; messages go to the computer one at a time, in order. With the
   * attach module (window.AidinalPhoneAttach) holding files for the box, the message first waits for any still going up
   * (send held, "Sending the files first."), is not sent if one failed, and otherwise carries their ids; without it, or
   * with none attached, it goes as before. A shell command (!), and a slash command with files, are refused here.
   * @param {{win: Window, post: (url: string, body: object) => Promise<{status: number, json: object|null}>, ui: () => object,
   *   setUi: (patch: object) => void, boxOf: (box: 'say'|'tell') => HTMLTextAreaElement|null, grow?: object|null,
   *   onPair?: () => void, onSlash?: (key: string) => void, onSent?: () => void}} o boxOf: the box on the page now;
   *   onSlash: a slash command went in; onSent: a message went in
   * @returns {{send: (key: string, box: 'say'|'tell', input: {value: string}) => Promise<void>, resend: (id: string) => Promise<void>}}
   */
  function createSender(o) {
    if (!isObj(o) || !isObj(o.win) || typeof o.post !== 'function' || typeof o.ui !== 'function' || typeof o.setUi !== 'function' || typeof o.boxOf !== 'function') {
      throw new Error('The sender needs a window, a way to post, the page\'s state and its boxes.');
    }
    const win = o.win, holding = new Set();
    let seq = 0, chain = Promise.resolve();
    const call = (fn, ...a) => { if (typeof fn === 'function') fn(...a); };
    const attach = () => { const a = win.AidinalPhoneAttach; return isObj(a) && ['count', 'sending', 'failed', 'settle', 'ready', 'clear'].every(k => typeof a[k] === 'function') ? a : null; };
    const many = (a, k, key) => { try { return Number(a[k](key)) || 0; } catch { return 0; } };
    const inTurn = run => { const turn = chain.then(run); chain = turn.catch(() => {}); return turn; };
    const fill = (el, text) => { if (!el) return; if (o.grow && typeof o.grow.set === 'function') o.grow.set(el, text, win); else el.value = text; };
    const empty = el => fill(el, '');
    // The box on the page now, only when it is this message's own: the home's box is the main orb's, a sheet's box is
    // its form's orb's (data-orb). Another orb's box, open since, is never read and never emptied.
    const orbOf = el => { const form = el && typeof el.closest === 'function' ? el.closest('[data-orb]') : null; return form && typeof form.getAttribute === 'function' ? str(form.getAttribute('data-orb')) : ''; };
    const ownBox = (box, key) => { const now = o.boxOf(box); return now && (box === 'say' || orbOf(now) === key) ? now : null; };

    // Files still going up: the box holds its send and says so, then waits; true when every file is ready.
    async function filesReady(a, key, at) {
      if (holding.has(key)) return false;   // a second press while it waits
      if (many(a, 'sending', key) > 0) {
        holding.add(key);
        o.setUi(toldPatch(at, { said: WORDS.filesFirst, hold: true }));
        try { await a.settle(key, SETTLE_MS); } catch { /* what is left going or failed is counted below */ } finally { holding.delete(key); }
      }
      if (many(a, 'failed', key) > 0 || many(a, 'sending', key) > 0) { o.setUi(toldPatch(at, { error: WORDS.fileFailed })); return false; }
      return true;
    }

    async function send(key, box, input) {
      const at = { key, box }, akey = box === 'say' ? 'say' : `tell:${key}`, a = attach();
      const files = a ? many(a, 'count', akey) : 0;
      if (!str(input.value).trim() && !files) return;
      const refused = refusalOf(str(input.value).trim(), files);
      if (refused) { o.setUi(toldPatch(at, { error: refused })); return; }
      const waited = files > 0 && many(a, 'sending', akey) > 0;
      if (files > 0 && !(await filesReady(a, akey, at))) return;
      // After a wait, the words in its own box on the page now (drawn again since, its words put back), checked again;
      // with that box gone (its sheet closed, another orb's open), the words it was sent with
      const own = ownBox(box, key);
      const text = str(((waited && own) || input).value).trim();
      const ids = files > 0 ? list(a.ready(akey)) : [];
      const late = waited ? refusalOf(text, ids.length) : '';
      if (late || (!text && !ids.length)) { o.setUi(toldPatch(at, late ? { error: late } : {})); return; }
      seq += 1;
      const ui = o.ui();
      const line = pendingLine({ id: `p${seq}`, key, text, box, seen: youIdsOf(ui.state, ui, key), cid: messageId(win), files: ids });
      [input, own].forEach(empty);
      if (ids.length) a.clear(akey);
      o.setUi({ pending: addPending(o.ui().pending, line), ...toldPatch(line, {}) });
      return inTurn(() => deliver(line));
    }

    // A message whose files the computer can never take (gone after their 30 minutes or a restart, or the words too long
    // with the file lines): Try again would send the same dead ids, and no chip is left to remove, so its line goes, its
    // words go back in its own box when that box is empty, and the computer's reason is said.
    function giveBack(line, error) {
      o.setUi({ pending: dropPending(o.ui().pending, line.id), ...toldPatch(line, { error }) });
      const own = ownBox(line.box, line.key);
      if (own && line.text && !str(own.value).trim()) fill(own, line.text);
    }

    // One line to the computer. Taken: its mark goes, or for a slash command its line goes and its orb's Terminal shows.
    // Not taken: the line stays with its words and Not sent, and the computer's reason, when it gave one, is said; one
    // whose files no retry can send gives its words back instead.
    async function deliver(line) {
      const files = filesOf(line);
      const got = await o.post(SAY_URL, { text: line.text, ...(line.box === 'say' ? {} : { to: line.key }), ...(line.cid ? { id: line.cid } : {}), ...(files.length ? { files } : {}) });
      const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
      if (!ok) {
        const error = isObj(got.json) && str(got.json.error) ? got.json.error : '';
        if (files.length && isObj(got.json) && got.json.code === FILES_CODE) { giveBack(line, error); return; }
        o.setUi({ pending: markPending(o.ui().pending, line.id, 'failed'), ...toldPatch(line, { error }) });
        if (got.status === 401) call(o.onPair);
        return;
      }
      const pending = line.slash ? dropPending(o.ui().pending, line.id) : markPending(o.ui().pending, line.id, 'sent', Date.now());
      o.setUi({ pending, ...toldPatch(line, { said: saidOf(line, got.json) }) });
      if (line.slash) call(o.onSlash, line.key);
      call(o.onSent);
    }

    // A failed line tapped: the same words go again, from the same box, to the same orb, with the same id and files.
    function resend(id) {
      const line = list(o.ui().pending).find(l => isObj(l) && l.id === id && l.state === 'failed');
      if (!line) return Promise.resolve();
      o.setUi({ pending: markPending(o.ui().pending, id, 'sending') });
      return inTurn(() => deliver(line));
    }

    return { send, resend };
  }

  return Object.freeze({ sheetHtml, frameHtml, viewOf, feedUrl, createFeedLoader, tabsHtml, termHtml, plainHtml, mainPlainHtml, chatItems, mainWaits, mainRuns, esc,
    commandOf, pendingLine, addPending, markPending, dropPending, settlePending, youIdsOf, boxHtml, toldHtml, createSender, WORDS, MAIN, MAIN_COLOR, FEED_MS,
    REMOTE_KINDS, PENDING_MOST, SENT_KEEP_MS, LEAD, FILES_MOST, SETTLE_MS });
}));
