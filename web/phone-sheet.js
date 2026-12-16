// The phone's sheets, drawn over the page (web/phone.js): an orb's, the main orb's, and a finished line's mock. Your own
// orb and the main orb have two tabs, Plain and Terminal, as one segmented control. Plain is the same feed as the
// computer's Plain tab, newest at the bottom, from the feed route (the state's newest part until it answers); the main
// orb's starts with its Earlier messages, and its answers stay whole. While the orb works, the slot for the small
// jiggling drop (web/phone-main.js createDrop) sits at the foot of Plain beside the step it is on; no word says it
// works. Terminal is a slot the page puts the live terminal in (web/phone-term.js). Under either tab the message box
// texts that orb. A teammate's orb shows Plain only, its feed made from its public view, never their words, and has no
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
  const deps = { copy: need('AidinalCopy', '../lib/copy.js'), feedPage: need('AidinalPlainFeed', './plain-feed.js') };
  if (!deps.copy || !deps.feedPage) throw new Error('The phone\'s sheets need /x/copy.js and /web/plain-feed.js, so load them first.');
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneSheet = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { copy, feedPage } = deps;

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
    keysWait: 'This orb is waiting for a key on the computer, so press it there.', pickWait: 'This orb is waiting for a choice in a menu, so pick it on the computer.',
    mainKeys: 'The main orb is waiting for a key on the computer, so press it there.', mainPick: 'The main orb is waiting for a choice in a menu, so pick it on the computer.',
    mainAuth: 'The main orb needs you to sign in again on the computer.', keptMain: 'Your message goes in once the main orb starts.',
  });
  const SEND_ICON = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.8M5.2 9.4L10 4.6l4.8 4.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';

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

  /**
   * An orb's Plain: its feed and, while it works on an open turn, the drop's slot at its foot beside the step it is on
   * (that step is not drawn twice). The main orb's is drawn whole: its answers in full with their links, who sent each
   * message, and Earlier first.
   * @param {{key: string, items: object[], earlier?: object[], whole?: boolean, mine?: boolean, working?: boolean,
   *   turns?: boolean, color?: string, scope?: string, cls?: string, tabbed?: boolean}} o turns: false for a feed made
   *   from a public view, which has no turns; tabbed: false for a teammate's, which has no tabs
   * @returns {string}
   */
  function plainHtml(o) {
    const x = isObj(o) ? o : {};
    const items = list(x.items);
    const working = x.working === true && (x.turns === false || feedPage.turnOpen(items));
    const now = working ? feedPage.nowOf(items) : null;
    const feed = feedPage.render({ items, mine: x.mine !== false, empty: WORDS.feedEmpty, whole: x.whole === true, earlier: x.whole === true ? list(x.earlier) : [], skip: now ? now.id : '' });
    const said = str(x.key) === MAIN ? WORDS.mainWorking : WORDS.working;
    const foot = working ? dropRowHtml(str(x.key), x.color, now, said) : '';
    const at = scopeOf(x.scope), cls = `plain${x.cls ? ` ${esc(x.cls)}` : ''}`;
    if (x.tabbed === false) return `<div class="${cls}">${feed}${foot}</div>`;
    return `<div class="${cls}" id="${at}-panel" role="tabpanel" aria-labelledby="${at}-tab-plain" tabindex="0">${feed}${foot}</div>`;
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

  // A message box for your own orb or the main orb: what is typed goes in as its next prompt. An orb waiting for a key
  // or a choice in a menu says so instead.
  function tellHtml(id, name, waits, u, live) {
    if (waits) return `<div class="tell-bar"><p class="line-note">${waits}</p></div>`;
    const t = isObj(u.tell) && u.tell.orb === id ? u.tell : {};
    const off = !live || t.busy === true;
    const hint = esc(id === MAIN ? WORDS.tellMain : WORDS.tell(shortName(name)));
    const said = str(t.error) ? `<p class="say-error bad" role="alert">${esc(t.error)}</p>` : str(t.said) ? `<p class="say-error muted" role="status">${esc(t.said)}</p>` : '';
    return `<div class="tell-bar"><form class="composer" data-act="tell" data-orb="${esc(id)}"><label class="vh" for="tell-text">${hint}</label>`
      + `<input id="tell-text" name="text" type="text" placeholder="${hint}" enterkeyhint="send" autocomplete="off" autocapitalize="sentences" maxlength="2000"${disabled(off)}>`
      + `<button type="submit" class="send" aria-label="${WORDS.send}"${disabled(off)}>${SEND_ICON}</button></form>${said}</div>`;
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
    const panel = view.tab === 'term' ? termHtml(orb.id) : plainHtml({ key: orb.id, items: feed ? feed.items : list(orb.feed), working, color: glassOf(orb) });
    return meta + tabsHtml(view.tab) + panel + tellHtml(orb.id, orb.name, waitsOf(orb), u, live);
  }

  // The main orb waiting for a key, a menu or a sign-in can only be answered on the computer, so its box says so instead.
  const MAIN_WAITS = Object.freeze({ keys: WORDS.mainKeys, picker: WORDS.mainPick, auth: WORDS.mainAuth });

  /**
   * What the main orb waits for on the computer, as the sentence its box says instead, or ''.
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
      color: MAIN_COLOR, scope: o.scope, cls: o.cls });
  }

  function mainSheet(s, sh, u, live) {
    if (!mainRuns(s)) return `<p class="muted">${esc(str(isObj(s) && isObj(s.main) ? s.main.say : '') || WORDS.noMain)}</p>`;
    const view = viewOf(s, sh);
    const panel = view.tab === 'term' ? termHtml(MAIN) : mainPlainHtml(s, u);
    return tabsHtml(view.tab) + panel + tellHtml(MAIN, WORDS.mainTitle, mainWaits(s.main), u, live);
  }

  /**
   * A sheet's frame: its title and Close in its bar, then what goes under the bar and its body.
   * @param {{title?: string, cls?: string, head?: string, body?: string}} o title, head and body are HTML, already
   *   escaped; cls: more classes for the sheet (lower-case words)
   * @returns {string}
   */
  function frameHtml(o) {
    const x = isObj(o) ? o : {};
    const cls = CLASSES.test(str(x.cls)) ? ` ${x.cls}` : '';
    return `<div class="sheet${cls}" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">${str(x.title)}</h2>`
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
   * @returns {string}
   */
  function sheetHtml(s, u, live, glassOf, tools) {
    const ui = isObj(u) ? u : {};
    const sh = isObj(ui.sheet) ? ui.sheet : null;
    if (!sh) return '';
    const view = viewOf(s, sh);
    if (view.kind === 'remote') return frameHtml({ title: esc(plain(sh.title)), cls: 'is-remote' });
    const mock = sh.kind === 'mock', main = sh.kind === 'main';
    const title = main ? `<i class="main-ring" aria-hidden="true"></i>${WORDS.mainTitle}` : esc(plain(sh.title)) || WORDS.mockTitle;
    const body = mock ? `<iframe class="mock" sandbox="allow-scripts" referrerpolicy="no-referrer" title="${title}" src="/api/phone/mock/${encodeURIComponent(str(sh.id))}"></iframe>`
      : main ? mainSheet(s, sh, ui, live) : orbSheet(s, sh, ui, live, glassOf);
    const made = typeof tools === 'function' && TOOLED.includes(view.kind) ? tools(view) : '';
    return frameHtml({ title, cls: mock ? 'is-mock' : main ? 'is-main' : '', head: typeof made === 'string' ? made : '', body });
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

  return Object.freeze({ sheetHtml, frameHtml, viewOf, feedUrl, createFeedLoader, tabsHtml, termHtml, plainHtml, mainPlainHtml, chatItems, mainWaits, mainRuns, esc,
    WORDS, MAIN, MAIN_COLOR, FEED_MS, REMOTE_KINDS });
}));
