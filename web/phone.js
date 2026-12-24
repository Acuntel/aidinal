// The phone page (phone.html): your orbs with their counts, the space switch, Needs you, and the main orb.
// render(ui) is pure: it turns the state from /api/phone/state and what the person has open into HTML strings, one per
// part of the page, every word escaped. Needs you, the asks waiting for Approve first, is drawn by web/phone-needs.js
// and the orbs row's water drops by web/phone-drops.js. The main orb leads with its Plain and Terminal tabs right on the
// home (web/phone-main.js), its box at the foot of the page; tapping its name opens it full screen. Your own orb's sheet
// and the main orb's have the same tabs (web/phone-sheet.js; web/phone-term.js is the live terminal) and a box that
// texts it: what is sent shows in that orb's Plain at once and goes to the computer in order; a slash command runs
// there and its Terminal shows (PT decisions 4 and 5). Nothing says an orb is working: its drop jiggles at the foot of
// its Plain. A plug-in
// (window.AidinalPhoneRemote, web/phone-nav.js) may add to the head, the orbs row and an orb's sheet, draw its own
// sheets, and take taps, forms, changes and inputs whose data-act starts rm-; without one the page is as it was. boot()
// runs only in a page: it registers the service worker and reloads for a new shell when no words would be lost
// (web/phone-update.js), keeps the state fresh through the event stream, keeps the Plain or terminal that shows live,
// answers taps, draws the water and says Offline, with when Covort was last seen, whenever the computer cannot be
// reached. In a page this is window.AidinalPhone; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const deps = {
    copy: need('AidinalCopy', '../lib/copy.js'), view: need('AidinalPhoneView', '../lib/phone-view.js'), feedPage: need('AidinalPlainFeed', './plain-feed.js'),
    sheetPage: need('AidinalPhoneSheet', './phone-sheet.js'), termPage: need('AidinalPhoneTerm', './phone-term.js'),
    mainPage: need('AidinalPhoneMain', './phone-main.js'), updatePage: need('AidinalPhoneUpdate', './phone-update.js'),
    needsPage: need('AidinalPhoneNeeds', './phone-needs.js'), dropsPage: need('AidinalPhoneDrops', './phone-drops.js'),
    // the boxes that grow and the Jump to the newest line (TB): without them the page works as before
    growPage: need('AidinalGrow', './grow.js'), jumpPage: need('AidinalJump', './jump.js'),
    // looked for each time, so the plug-in may load before or after this file
    remote: () => (root && root.AidinalPhoneRemote && typeof root.AidinalPhoneRemote === 'object' ? root.AidinalPhoneRemote : null),
    // the remote's model chip (web/phone-model-chip.js), for the home's chips (PX decision 3)
    modelChip: () => (root && root.AidinalPhoneModelChip && typeof root.AidinalPhoneModelChip === 'object' ? root.AidinalPhoneModelChip : null),
  };
  if (!deps.copy || !deps.view || !deps.sheetPage || !deps.mainPage || !deps.needsPage || !deps.dropsPage) {
    throw new Error('The phone page needs /x/copy.js, /x/phone-view.js and /web/phone-sheet.js, phone-main.js, phone-needs.js and phone-drops.js, so load them first.');
  }
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhone = api;
  if (!hasModule && typeof document === 'object' && document.getElementById('app')) api.boot(root);
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { view: phoneView, feedPage, sheetPage, termPage, mainPage, updatePage, needsPage, dropsPage, growPage, jumpPage, remote, modelChip } = deps;
  const SHEET = sheetPage.WORDS;

  const MODES = Object.freeze(['loading', 'online', 'offline', 'pair', 'wait', 'error']);
  const PARTS = Object.freeze(['head', 'net', 'pair', 'orbs', 'needs', 'chat', 'composer', 'sheet', 'menu']);
  const LAYOUTS = Object.freeze(['narrow', 'wide']);
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const WORDS = Object.freeze({
    ...needsPage.WORDS, ...dropsPage.WORDS, title: 'Updates', space: 'Space', close: 'Close', composer: 'Message the main orb',
    offline: 'Offline', cold: 'Covort cannot be reached right now. The page tries again by itself.', tryAgain: 'Try again',
    notSent: 'Covort cannot be reached right now, so the message was not sent.', fault: 'Something went wrong in Covort.',
    loading: 'Looking for Covort.', wait: 'Too many tries with a wrong phone key, so wait a minute and try again.', pairTitle: 'Pair this device',
    pairSay: 'On the computer, open Covort settings, then Devices, and choose Make a code. Type its six digits here.',
    pairCode: 'Pairing code', pair: 'Pair', sixDigits: 'Type the six digits of the code.',
  });
  const ICON = Object.freeze({
    send: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.8M5.2 9.4L10 4.6l4.8 4.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevron: '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.6l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const disabled = on => (on ? ' disabled' : '');
  const { dropColor } = dropsPage;

  // The plug-in's part, called safely: its answer, or undefined when none is loaded, it has no such part, or it fails
  // (the page then goes on as it would without it). What it draws is a string, else nothing.
  function call(name, ...args) {
    const rm = remote();
    if (!rm || typeof rm[name] !== 'function') return undefined;
    try { return rm[name](...args); } catch { return undefined; }
  }
  const plug = (name, ...args) => { const out = call(name, ...args); return typeof out === 'string' ? out : ''; };
  // The home's model chips come with the remote, whose navigation hands their presses on: its plug-in and the chip module.
  const chips = () => (remote() ? modelChip() : null);
  const drawn = fn => { try { const out = fn(); return typeof out === 'string' ? out : ''; } catch { return ''; } };
  const orbsOf = (s, u) => {
    const c = chips(), model = c ? o => drawn(() => c.rowHtml(o, u)) : undefined;
    return dropsPage.orbsHtml(s, { lead: plug('orbsLeadHtml', s, u), tail: plug('orbsTailHtml', s, u), empty: plug('emptyHtml', s, u), model });
  };
  const chatOf = (s, u) => { const c = chips(); return mainPage.mainHtml(s, u, c ? { chip: drawn(() => c.mainHtml(s, u)) } : {}); };
  // The model menu open over the home, in its own part: written again only when the menu itself changes, never with
  // the main orb's feed or the orbs row.
  const menuOf = (s, u) => { const c = chips(); return c ? drawn(() => c.homeMenuHtml(s, u)) : ''; };

  // ---------- the parts of the page ----------

  function headHtml(s) {
    const spaces = s ? list(s.spaces).filter(x => isObj(x) && str(x.id)) : [];
    const pick = spaces.length ? `<label class="space"><span class="vh">${WORDS.space}</span><select name="space" data-act="space"${disabled(spaces.length < 2)}>`
      + spaces.map(x => `<option value="${esc(x.id)}"${x.id === s.space ? ' selected' : ''}>${esc(x.name)}</option>`).join('') + `</select>${ICON.chevron}</label>` : '';
    return `<h1 class="title">${WORDS.title}</h1>${pick}`;
  }

  function coldHtml(lastSeen) {
    return `<div class="cold" role="status"><canvas class="cold-drop" data-cold="1" aria-hidden="true"></canvas><h2>${WORDS.offline}</h2>`
      + `<p class="seen">${esc(lastSeen)}</p><p class="muted">${WORDS.cold}</p><button type="button" class="btn" data-act="retry">${WORDS.tryAgain}</button></div>`;
  }

  // A line across the page: a still dot, what happened and what follows, and Try again.
  function bannerHtml(kind, head, said) {
    return `<div class="net ${kind}" role="status"><i class="dot" aria-hidden="true"></i><span class="net-words"><b>${head}</b>`
      + (said ? `<span>${esc(said)}</span>` : '') + `</span><button type="button" class="link" data-act="retry">${WORDS.tryAgain}</button></div>`;
  }

  function netHtml(mode, u, s) {
    if (mode === 'loading') return `<p class="net quiet" role="status">${WORDS.loading}</p>`;
    if (mode === 'wait') return `<p class="net bad" role="status">${WORDS.wait}</p>`;
    if (mode === 'error') return bannerHtml('bad', WORDS.fault, '');
    if (mode !== 'offline') return '';
    return s ? bannerHtml('offline', WORDS.offline, u.lastSeen) : coldHtml(u.lastSeen);
  }

  function pairHtml(p) {
    const x = isObj(p) ? p : {};
    return `<form class="pair" data-act="pair" novalidate><h2>${WORDS.pairTitle}</h2><p class="muted">${WORDS.pairSay}</p>`
      + `<label class="field-label" for="pair-code">${WORDS.pairCode}</label><input id="pair-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" `
      + `pattern="[0-9 ]*" maxlength="7" aria-describedby="pair-say"${disabled(x.busy)}>`
      + `<p id="pair-say" class="bad" role="alert">${esc(x.error)}</p><button type="submit" class="btn primary"${disabled(x.busy)}>${WORDS.pair}</button></form>`;
  }

  // The box at the foot of the page texts the main orb; while the main orb waits for a key, a menu or a sign-in on the
  // computer it says so instead, and a start that was refused is said under it.
  function composerHtml(s, u, live) {
    const say = isObj(u.say) ? u.say : {};
    const waits = s && sheetPage.mainRuns(s) ? sheetPage.mainWaits(s.main) : '';
    if (waits) return `<p class="line-note say-wait">${waits}</p>`;
    const off = !live || !s || !isObj(s.main) || s.main.running !== true || say.busy === true;
    const told = str(say.error) ? `<p class="say-error bad" role="alert">${esc(say.error)}</p>` : str(say.said) ? `<p class="say-error muted" role="status">${esc(say.said)}</p>` : '';
    return `<form class="composer" data-act="say"><label class="vh" for="say-text">${WORDS.composer}</label>`
      + `<textarea id="say-text" name="text" rows="1" data-grow data-voice placeholder="${WORDS.composer}" enterkeyhint="enter" autocomplete="off" autocapitalize="sentences" `
      + `maxlength="2000"${disabled(off)}></textarea><button type="submit" class="send" data-send aria-label="${WORDS.send}"${disabled(off)}>${ICON.send}</button></form>${told}`;
  }

  /**
   * The page as HTML strings, one per part, from the state and what is open. Pure: the same ui gives the same strings.
   * @param {{mode: string, state: object|null, lastSeen?: string, open?: {id: string, button: string}|null,
   *   drafts?: object, busy?: object, errors?: object, pair?: {error: string, busy: boolean},
   *   say?: {error: string, busy: boolean, said?: string}, sheet?: object|null, waking?: object,
   *   tell?: {orb: string, busy: boolean, error: string, said: string}|null, feed?: object|null, mainFeed?: object|null,
   *   tab?: 'plain'|'term'}} ui waking: the asks whose Approve is still asleep, by id; tell: the message last sent from a
   *   sheet; sheet: {kind: 'orb'|'main'|'mock'|'settings'|'new'|'helpers', id, owner?, title, tab?: 'plain'|'term'};
   *   feed: the open feed from its route (web/phone-sheet.js); mainFeed: the main orb's, kept for the home; tab: the tab
   *   used last, the home's; rm: the plug-in's own
   * @returns {{head: string, net: string, pair: string, orbs: string, needs: string, chat: string, composer: string,
   *   sheet: string, menu: string}} menu: the model menu open over the home, which comes with the remote
   */
  function render(ui) {
    const u = isObj(ui) ? ui : {};
    const mode = MODES.includes(u.mode) ? u.mode : 'loading';
    const s = isObj(u.state) && mode !== 'pair' ? u.state : null;
    const live = mode === 'online';
    return {
      head: headHtml(s) + (s ? plug('headHtml', s, u) : ''), net: netHtml(mode, u, s), pair: mode === 'pair' ? pairHtml(u.pair) : '',
      orbs: s ? orbsOf(s, u) : '', needs: s ? needsPage.needsHtml(s, u, live) : '', chat: s ? chatOf(s, u) : '',
      composer: s ? composerHtml(s, u, live) : '', sheet: s ? sheetOf(s, u, live) : '', menu: s ? menuOf(s, u) : '',
    };
  }

  // The open sheet: one of the remote's own as the plug-in draws it, else the page's, with the plug-in's tools under an
  // orb's name.
  function sheetOf(s, u, live) {
    if (isObj(u.sheet) && u.sheet.kind === needsPage.PAGE) return sheetPage.frameHtml({ title: needsPage.pageTitle(s), cls: 'is-needs', body: needsPage.pageHtml(s, u, live) });
    const own = sheetPage.viewOf(s, u.sheet).kind === 'remote' ? plug('sheetHtml', s, u, live) : '';
    return own || sheetPage.sheetHtml(s, u, live, dropColor, remote() ? v => plug('orbToolsHtml', s, u, v) : undefined);
  }

  /**
   * Starts the page in a browser: the service worker, the state and its event stream, the taps and the water drops.
   * @param {Window} win
   * @returns {object} the page's own running parts, for checks
   */
  const boot = win => browserPart(win);

  // ---------- the browser part: everything below runs only in a page ----------

  const DB = Object.freeze({ name: 'aidinal-phone', store: 'seen', key: 'lastOkAt' });
  const SPACE_KEY = 'aidinal-phone-space';
  const TAB_KEY = 'aidinal-phone-tab';     // Plain or Terminal, the tab used last: the home's and the one a sheet opens on
  const POLL_MS = 60000;          // a fresh state now and then, besides the event stream
  const SEEN_TICK_MS = 30000;     // how often 'Last seen' is said again while offline
  const STREAM_RETRY_MS = 1000;   // after the event stream breaks, the page looks again this soon
  const STREAM_CLOSED = 2;        // EventSource.CLOSED: the browser gave up on the stream and will not try again
  const ASK_WAKE_MS = 700;       // a new ask's Approve wakes this long after it first shows, as the computer's window does
  // On the document after a slash command sent from Plain went in and its orb's Terminal tab shows, with {orb}: the
  // terminal code may listen for it (web/phone-term.js is the phone terminal's own).
  const SLASH_EVENT = 'aidinal-phone-slash';

  function seenStore(win, mode, fn) {
    return new Promise(resolve => {
      try {
        const open = win.indexedDB.open(DB.name, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(DB.store);
        open.onerror = () => resolve(0);
        open.onsuccess = () => {
          const db = open.result, tx = db.transaction(DB.store, mode), req = fn(tx.objectStore(DB.store));
          tx.oncomplete = () => { db.close(); resolve(req && typeof req.result === 'number' ? req.result : 0); };
          tx.onerror = () => { db.close(); resolve(0); };
        };
      } catch { resolve(0); }
    });
  }
  const readSeen = win => seenStore(win, 'readonly', store => store.get(DB.key));
  const saveSeen = (win, at) => seenStore(win, 'readwrite', store => store.put(at, DB.key));

  // Every look carries the mark of a page that reloads itself for a new shell (lib/phone-view.js PAGE_HEADERS).
  async function within(win, url, init, ms) {
    const ctrl = new win.AbortController();
    const timer = win.setTimeout(() => ctrl.abort(), ms);
    try {
      const headers = { ...phoneView.PAGE_HEADERS, ...(isObj(init.headers) ? init.headers : {}) };
      const res = await win.fetch(url, { cache: 'no-store', credentials: 'same-origin', ...init, headers, signal: ctrl.signal });
      const json = await res.json().catch(() => null);
      return { status: res.status, json, etag: str(res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : '') };
    } catch { return { status: 0, json: null, etag: '' }; } finally { win.clearTimeout(timer); }
  }

  function post(win, url, body) {
    return within(win, url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, phoneView.FETCH_LIMIT_MS);
  }

  const stored = (win, key, fallback) => { try { return win.localStorage.getItem(key) || fallback; } catch { return fallback; } };

  function browserPart(win) {
    const doc = win.document, app = doc.getElementById('app');
    const el = Object.fromEntries(PARTS.map(k => [k, app.querySelector(`[data-part="${k}"]`)]));
    const reduced = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)').matches : false;
    const kept = updatePage ? updatePage.takeKept(win, Date.now()) : null;
    const tab = stored(win, TAB_KEY, '') === 'term' ? 'term' : 'plain';
    const p = {
      win, doc, app, el, reduced, shown: {}, deferred: false, failures: 0, lastOkAt: 0, looks: 0, shownLook: 0, events: null, streamFails: 0, broke: 0,
      timer: 0, ticker: 0, opener: '', seenAsks: new Set(), keptSay: kept ? kept.say : '', keptLines: kept && isObj(kept.lines) ? kept.lines : {},
      ui: { mode: 'loading', state: null, lastSeen: '', open: null, drafts: kept ? kept.drafts : {}, busy: {}, errors: {}, pair: { error: '', busy: false },
        say: { error: '', busy: false, said: '' }, sheet: kept ? kept.sheet : null, waking: {}, tell: null, feed: null, mainFeed: null, tab, pending: [] },
      space: stored(win, SPACE_KEY, ''), tab, term: null, updater: null, posting: 0, pendingSeq: 0, chain: Promise.resolve(),
    };
    if (growPage) growPage.wire(win);
    p.jumps = feedJumps(p);
    p.feeds = sheetPage.createFeedLoader({ win, onFeed: feed => setUi(p, feed.key === sheetPage.MAIN ? { feed, mainFeed: feed } : { feed }),
      onPair: () => settle(p, phoneView.decide({ httpStatus: 401 }), null), limitMs: phoneView.FETCH_LIMIT_MS, headers: phoneView.PAGE_HEADERS });
    p.drop = mainPage.createDrop({ win, doc, water: win.AidinalWater, still: () => reduced });
    p.drops = dropsPage.createDrops({ win, doc, reduced, parts: () => p.el, orbs: () => list(p.ui.state && p.ui.state.orbs), live: () => p.ui.mode === 'online' });
    p.peek = mainPage.createPeek({ win });
    p.page = pageOf(p);
    wire(p);
    if (feedPage) feedPage.style(doc);
    if (jumpPage) jumpPage.style(doc);
    if (chips()) chips().style(doc);
    p.updater = updatePage ? updatePage.createUpdater({ win, held: () => heldWords(p), keep: () => keptOf(p) }) : null;
    const registered = registerWorker(win);
    if (p.updater && registered) p.updater.watch(registered);
    paint(p);
    emit(p, 'boot');
    readSeen(win).then(at => { p.lastOkAt = Math.max(p.lastOkAt, at); return load(p); });
    return p;
  }

  // ---------- the plug-in: what it may do through the page, and what it is told ----------

  // A 401 from a look the plug-in made turns the page to pairing, as the page's own looks do.
  function pageOf(p) {
    const paired = got => { if (got.status === 401) settle(p, phoneView.decide({ httpStatus: 401 }), null); return got; };
    const etagOf = o => (isObj(o) && str(o.etag) ? { headers: { 'if-none-match': o.etag } } : {});
    return Object.freeze({
      get ui() { return p.ui; }, win: p.win, doc: p.doc,
      setUi: patch => setUi(p, isObj(patch) ? patch : {}),
      get: (url, o) => within(p.win, url, etagOf(o), phoneView.FETCH_LIMIT_MS).then(paired),
      post: (url, body) => post(p.win, url, body).then(paired),
      load: () => load(p), openSheet: (sheet, opener) => openSheet(p, sheet, opener), closeSheet: () => closeSheet(p), sending: run => sending(p, run),
    });
  }

  // The plug-in hears of boot, state, sheet, settings, popstate and resize. A tap, a form, a change or an input whose
  // data-act starts rm- goes to its onClick, onSubmit, onChange or onInput, and to nothing else.
  const emit = (p, name, data = {}) => { call('onEvent', p.page, name, data); };
  const ownsIt = el => Boolean(el && el.dataset && str(el.dataset.act).startsWith('rm-'));

  // The plug-in's layout for this window's width, marked on the page for its styles.
  function markLayout(p) {
    if (!remote()) return;
    const at = call('layout', p.win);
    p.app.dataset.layout = LAYOUTS.includes(at) ? at : 'narrow';
  }

  function registerWorker(win) {
    const sw = win.navigator && win.navigator.serviceWorker;
    if (!sw || typeof sw.register !== 'function') return null;
    const registered = Promise.resolve(sw.register('/phone-sw.js', { scope: '/phone', updateViaCache: 'none' }));
    registered.catch(() => { /* the page still works, only not offline */ });
    return registered;
  }

  // What a reload for a new shell would lose: a message, a code, a tap or a terminal's keys still on its way (its
  // answer would never be read, and the main orb's words, kept for after the reload, would go twice), a message that was
  // not sent and cannot be kept, a box being typed in, or an open reply's or a sheet's box holding words (the plug-in
  // marks its own with data-keep), or the microphone recording or writing down (web/phone-voice.js). One message from
  // the home's box that was not sent is kept in that box when it is empty (keptOf), and so are a terminal box's words.
  function heldWords(p) {
    const unsent = list(p.ui.pending).filter(l => l.state === 'failed');
    const kept = unsent.length === 1 && unsent[0].box === 'say' && !draftIn(p, BOXES.composer).trim();
    const mic = p.win.AidinalPhoneVoice, hearing = Boolean(isObj(mic) && typeof mic.busy === 'function' && mic.busy());
    if (p.posting > 0 || (unsent.length > 0 && !kept) || (p.term && p.term.view.busy()) || hearing) return true;
    const at = p.doc.activeElement;
    const typing = Boolean(at && typeof at.matches === 'function' && at.matches('input:not([readonly]), textarea:not([readonly]), select'));
    const holds = box => Boolean(box && typeof box.value === 'string' && box.value.trim());
    const keeps = p.el.sheet && typeof p.el.sheet.querySelectorAll === 'function' ? [...p.el.sheet.querySelectorAll('[data-keep]')] : [];
    const replies = [p.el.needs, p.el.sheet].map(part => (part ? part.querySelector('form.reply input') : null));
    return typing || replies.some(holds) || holds(boxOf(p, BOXES.sheet)) || keeps.some(holds);
  }

  // Runs one of the page's posts, counted from before its first paint until its answer is read and drawn; then a new
  // shell that waited on it may come in.
  async function sending(p, run) {
    p.posting += 1;
    try { await run(); } finally {
      p.posting -= 1;
      if (p.updater) p.updater.check();
    }
  }

  // What comes back after that reload: the main orb's box (or, when it is empty, the words of the one message from it
  // that was not sent, which heldWords lets the reload keep), reply drafts, the open sheet, and the words left in a
  // terminal's box, by orb (those put back already, and the terminal that shows now).
  const unsentSay = p => list(p.ui.pending).filter(l => l.state === 'failed' && l.box === 'say').map(l => l.text).pop() || '';
  const termLine = p => (p.term && p.term.view.words().trim() ? { [p.term.key]: p.term.view.words() } : {});
  const keptOf = p => ({ say: draftIn(p, BOXES.composer) || unsentSay(p), drafts: p.ui.drafts, sheet: p.ui.sheet, lines: { ...p.keptLines, ...termLine(p) } });

  // A line on its way is let go once its real "you" item shows in its orb's Plain (web/phone-sheet.js settlePending).
  function setUi(p, patch) {
    const next = { ...p.ui, ...patch };
    p.ui = list(next.pending).length ? { ...next, pending: sheetPage.settlePending(next.state, next, Date.now()) } : next;
    paint(p);
  }

  // Each part is written again only when its HTML changed, and never under a field the person is typing in. The main
  // orb's words kept across a reload go back in its box the first time it is drawn.
  function paint(p) {
    const out = render(p.ui);
    // A textarea is the terminal's own text box (xterm's) while keys are typed into it: its part waits, so the terminal
    // is never pulled out from under the keys.
    const typingIn = p.doc.activeElement && p.doc.activeElement.matches && p.doc.activeElement.matches('input, select, textarea') ? p.doc.activeElement : null;
    p.deferred = false;
    for (const k of PARTS) {
      if (!p.el[k] || out[k] === p.shown[k]) continue;
      if (typingIn && p.el[k].contains(typingIn)) { p.deferred = true; continue; }
      const box = BOXES[k];
      const said = box ? draftIn(p, box) || (k === 'composer' ? p.keptSay : '') : null;
      // gliding: a tap on Jump to the newest line is still scrolling it down, so it follows
      const feedBox = p.el[k].querySelector('.plain'), gliding = Boolean(p.jumps && p.jumps.gliding(k));
      const follow = !feedBox || !feedPage || gliding || feedPage.atEnd(feedBox), lines = feedBox && p.jumps ? p.jumps.linesOf(feedBox) : null;
      const top = k === 'sheet' ? frameTop(p) : 0;
      p.el[k].innerHTML = out[k];
      p.shown = { ...p.shown, [k]: out[k] };
      if (k === 'sheet') keepFrameTop(p, top);
      if (said !== null) restoreDraft(p, box, said);
      if (k === 'composer' && boxOf(p, BOXES.composer)) p.keptSay = '';
      followFeed(p.el[k], follow, feedBox ? feedBox.scrollTop : 0, p.win);
      if (p.jumps) p.jumps.drawn(k, follow ? null : lines);
      if (k === 'orbs' || k === 'net') p.drops.drawAll();
    }
    p.app.dataset.mode = p.ui.mode;
    markLayout(p);
    p.doc.body.classList.toggle('has-sheet', Boolean(p.ui.sheet));
    p.drops.loop();
    sync(p);
    p.peek.watch(p.el.chat ? p.el.chat.querySelector('.main-panel') : null, footOf(p));
    if (p.updater) p.updater.check();
  }

  // A sheet's frame scrolls itself (the Needs you page is one), and writing its part again makes a new frame at the top.
  // While the same sheet stays open, the new frame is put back where the person was, so a press that marks a line, an
  // answer or a new line never jumps the page to its top; a sheet that opens starts at its own top.
  const sheetKey = sh => (isObj(sh) ? `${str(sh.kind)}|${str(sh.owner)}|${str(sh.id)}` : '');
  function frameTop(p) {
    const frame = p.drawnSheet && p.drawnSheet === sheetKey(p.ui.sheet) ? p.el.sheet.querySelector('.sheet') : null;
    return frame ? Number(frame.scrollTop) || 0 : 0;
  }
  function keepFrameTop(p, top) {
    p.drawnSheet = sheetKey(p.ui.sheet);
    const frame = top > 0 ? p.el.sheet.querySelector('.sheet') : null;
    if (frame) frame.scrollTop = top;
  }

  // The box at the foot of the page that the home's panel must not peek out above as a sliver: its form, or the line
  // said in its place.
  const footOf = p => (p.el.composer ? p.el.composer.querySelector('.composer, .say-wait') || p.el.composer : null);

  // What shows of an orb now: the open sheet's (your own orb's or the main orb's), or with no sheet the home's main orb,
  // on the tab used last. A teammate's sheet and a mock show neither feed nor terminal.
  function shownView(p) {
    if (p.ui.sheet) {
      const view = sheetPage.viewOf(p.ui.state, p.ui.sheet);
      return view.kind === 'main' || view.kind === 'own' ? view : null;
    }
    return sheetPage.mainRuns(p.ui.state) ? { kind: 'main', key: sheetPage.MAIN, tab: p.ui.tab === 'term' ? 'term' : 'plain' } : null;
  }

  // The Plain that shows has its feed kept fresh, and the terminal that shows is live, only while the page is seen and
  // online: one of each at most. The terminal's view outlives the HTML, so it goes back in its slot each time the part
  // is written again; it stops when the tab changes, its sheet opens or closes on another orb, or the page is hidden.
  // The drop goes in the slot of the Plain that shows.
  function sync(p) {
    const live = p.ui.mode === 'online' && !p.doc.hidden;
    const view = live ? shownView(p) : null;
    p.feeds.follow(view && view.tab === 'plain' ? view.key : '');
    const key = view && view.tab === 'term' && termPage && typeof p.doc.createElement === 'function' ? view.key : '';
    if (p.term && p.term.key !== key) {
      // Words left in its box wait for the next time that orb's terminal opens, or a reload.
      const left = p.term.view.words();
      if (left.trim()) p.keptLines = { ...p.keptLines, [p.term.key]: left };
      p.term.view.stop();
      p.term = null;
    }
    if (key && !p.term) {
      // Words kept in its box across a reload go back the first time its terminal opens.
      const { [key]: line, ...rest } = p.keptLines;
      p.keptLines = rest;
      p.term = { key, view: termPage.createTermView({ win: p.win, doc: p.doc, orb: key, main: key === sheetPage.MAIN, line: str(line) }) };
    }
    const part = p.ui.sheet ? p.el.sheet : p.el.chat;
    if (p.term && part) p.term.view.mount(part.querySelector('.term-slot'));
    p.drop.place(part ? part.querySelector('[data-drop-slot]') : null, live);
  }

  // An orb's feed follows the newest line, unless the person had scrolled up in it before it was written again.
  // A feed that follows looks once more a frame later, after its box below may have grown with its words.
  function followFeed(part, follow, top, win) {
    const feedBox = part.querySelector('.plain');
    if (!feedBox) return;
    feedBox.scrollTop = follow ? feedBox.scrollHeight : top;
    fadeTop(feedBox);
    // (not when the person scrolled up in that frame)
    const at = feedBox.scrollTop;
    if (follow && win && typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => { if (feedBox.scrollTop >= at - 1) feedBox.scrollTop = feedBox.scrollHeight; });
  }

  // Scrolled at all, a feed's top edge fades (web/plain-feed.js fd-faded), so a line cut there reads as more above.
  const fadeTop = box => { if (box && box.classList) box.classList.toggle('fd-faded', box.scrollTop > 2); };

  // ---------- Jump to the newest line (TB decision 3, web/jump.js createFeedJumps) ----------

  // The orb whose Plain shows in a part (the sheet's own, or the home's main orb), and the message box floating under it.
  const feedKeyOf = (p, k) => (k === 'sheet' ? sheetPage.viewOf(p.ui.state, p.ui.sheet).key || str(isObj(p.ui.sheet) ? p.ui.sheet.id : '') : sheetPage.MAIN);
  const boxUnder = (p, k) => (k === 'chat' ? footOf(p) : p.el.sheet && typeof p.el.sheet.querySelector === 'function' ? p.el.sheet.querySelector('.tell-bar') : null);
  const feedJumps = p => (jumpPage ? jumpPage.createFeedJumps({ win: p.win, parts: ['chat', 'sheet'], partOf: k => p.el[k], keyOf: k => feedKeyOf(p, k),
    underOf: k => boxUnder(p, k), reduced: p.reduced }) : null);

  // A message box is written again with its part, so it is always found afresh: the one on the page now. The main
  // orb's is in the composer part, an orb's in its sheet.
  const BOXES = Object.freeze({ composer: ['composer', '#say-text'], sheet: ['sheet', '#tell-text'] });
  const boxOf = (p, [part, sel]) => (p.el[part] ? p.el[part].querySelector(sel) : null);
  const draftIn = (p, box) => { const input = boxOf(p, box); return input ? input.value : ''; };
  function restoreDraft(p, box, text) {
    const input = boxOf(p, box);
    if (input && text) input.value = text;
  }

  // ---------- the state ----------

  // Looks at the state overlap (a change, the slow look, Try again, a sent message), so each is numbered. An answer
  // older than one already shown is dropped, and so is an older look's failure while a newer look is on its way: a
  // slow look never puts an old state back, and one that stalls never turns a live page Offline.
  async function load(p) {
    p.win.clearTimeout(p.timer);
    p.looks += 1;
    const look = p.looks;
    const q = p.space ? `?space=${encodeURIComponent(p.space)}` : '';
    const got = await within(p.win, `/api/phone/state${q}`, {}, phoneView.FETCH_LIMIT_MS);
    const ok = got.status >= 200 && got.status < 300 && isObj(got.json) && got.json.v === 1;
    if (look < p.shownLook || (!ok && look < p.looks)) return;
    p.shownLook = look;
    const now = Date.now();
    if (ok) { p.failures = 0; p.lastOkAt = now; saveSeen(p.win, now); } else p.failures += 1;
    const d = phoneView.decide({ lastOkAt: p.lastOkAt, now, failures: p.failures, httpStatus: ok ? 200 : got.status >= 200 && got.status < 300 ? 500 : got.status });
    settle(p, d, ok ? got.json : null);
  }

  // p.space is only ever the space the person picked here, so until then the phone follows the main orb's.
  function settle(p, d, state) {
    const keep = d.state === 'pair' ? null : state || p.ui.state;
    setUi(p, { mode: d.state, state: keep, lastSeen: d.lastSeen, ...wake(p, state), ...(d.state === 'pair' ? { sheet: null, open: null } : {}) });
    follow(p, d);
    if (state) { p.feeds.refresh(); emit(p, 'state', { state }); homeModel(p); }
    if (state && isObj(p.ui.sheet) && p.ui.sheet.kind === needsPage.PAGE && !needsPage.orderOf(state).length) closeSheet(p);   // nothing left on it
  }

  // The main orb's chip on the home names the model its route gives, asked for as the state comes (at most every 15 s).
  function homeModel(p) {
    const c = chips();
    if (c && typeof c.homeLoad === 'function') Promise.resolve().then(() => c.homeLoad(p.page)).catch(() => { /* the chip says Model until it answers */ });
  }

  // An ask seen here for the first time keeps its Approve asleep for a moment, then wakes it.
  function wake(p, state) {
    const fresh = list(state && state.asks).map(a => (isObj(a) ? a.id : '')).filter(id => typeof id === 'string' && id && !p.seenAsks.has(id));
    if (!fresh.length) return {};
    p.seenAsks = new Set([...p.seenAsks, ...fresh]);
    p.win.setTimeout(() => setUi(p, { waking: Object.fromEntries(Object.entries(p.ui.waking).filter(([id]) => !fresh.includes(id))) }), ASK_WAKE_MS);
    return { waking: { ...p.ui.waking, ...Object.fromEntries(fresh.map(id => [id, true])) } };
  }

  // Online: the event stream says when to look again, with a slow look besides. Offline: look again later, a little
  // later each time. Pair: nothing until the code is typed, so an unpaired page never spends the bad-token minute.
  function follow(p, d) {
    p.win.clearTimeout(p.timer);
    p.win.clearInterval(p.ticker);
    if (d.state === 'online') { listen(p); p.timer = p.win.setTimeout(() => load(p), POLL_MS); return; }
    unlisten(p);
    if (d.state === 'pair') return;
    p.timer = p.win.setTimeout(() => load(p), d.retryMs || POLL_MS);
    if (d.state === 'offline') p.ticker = p.win.setInterval(() => setUi(p, { lastSeen: phoneView.lastSeenText(p.lastOkAt, Date.now()) }), SEEN_TICK_MS);
  }

  // A stream that breaks makes the page look at once, so a computer that went away shows Offline within seconds. One the
  // browser gave up on for good (an answer that was not 200 closes it) is replaced at that look; one that is trying
  // again by itself is kept. Each stream in a row that closes doubles the wait before the look, up to a minute, so a
  // refused stream is never asked for again every second; a stream that opens starts the count again.
  function listen(p) {
    if (p.events && p.events.readyState !== STREAM_CLOSED) return;
    unlisten(p);
    if (typeof p.win.EventSource !== 'function') return;
    const q = p.space ? `?space=${encodeURIComponent(p.space)}` : '';
    const events = new p.win.EventSource(`/api/phone/events${q}`);
    p.events = events;
    events.addEventListener('open', () => { p.streamFails = 0; });
    events.addEventListener('change', () => load(p));
    events.addEventListener('settings', e => emit(p, 'settings', parsed(e && e.data)));
    events.addEventListener('error', () => {
      if (p.broke) return;
      const closed = events.readyState === STREAM_CLOSED;
      const wait = closed ? Math.min(STREAM_RETRY_MS * 2 ** p.streamFails, POLL_MS) : STREAM_RETRY_MS;
      if (closed) p.streamFails += 1;
      p.broke = p.win.setTimeout(() => { p.broke = 0; load(p); }, wait);
    });
  }

  function unlisten(p) {
    if (p.events) p.events.close();
    p.events = null;
  }

  // An event's data as an object, or {} for anything else.
  const parsed = data => { try { const v = JSON.parse(str(data)); return isObj(v) ? v : {}; } catch { return {}; } };

  // ---------- what the person does ----------

  // A message shows the instant it is sent (PT decision 4): its line goes in its orb's Plain at once, marked while it is
  // on its way, with the drop under it, and the box clears. The home's box texts the main orb (say), a sheet's box its
  // orb (tell). A shell command (!) is refused here with the computer's own sentence, its words left in the box.
  const say = (p, input) => send(p, sheetPage.MAIN, 'say', input);
  const tell = (p, orb, input) => send(p, str(orb), 'tell', input);

  // The line under a box: the computer's reason a message did not go, or what a message that went says.
  const toldPatch = (line, patch) => (line.box === 'say' ? { say: { error: '', busy: false, said: '', ...patch } }
    : { tell: { orb: line.key, busy: false, error: '', said: '', ...patch } });

  function send(p, key, box, input) {
    const text = input.value.trim();
    if (!text) return Promise.resolve();
    if (sheetPage.commandOf(text) === 'shell') { setUi(p, toldPatch({ key, box }, { error: SHEET.shell })); return Promise.resolve(); }
    p.pendingSeq += 1;
    const line = sheetPage.pendingLine({ id: `p${p.pendingSeq}`, key, text, box, seen: sheetPage.youIdsOf(p.ui.state, p.ui, key), cid: messageId(p.win) });
    // The box empties and is one line high again (web/grow.js).
    [input, boxOf(p, box === 'say' ? BOXES.composer : BOXES.sheet)].forEach(el => { if (el && growPage) growPage.set(el, '', p.win); else if (el) el.value = ''; });
    setUi(p, { pending: sheetPage.addPending(p.ui.pending, line), ...toldPatch(line, {}) });
    return inTurn(p, () => deliver(p, line));
  }

  // A message's own id (crypto.randomUUID where the page has it), sent with it and again on Try again, so a message the
  // computer took just as the phone gave up waiting is typed once (lib/phone-server.js createSayMemory).
  const MESSAGE_ID_BYTES = 16;
  function messageId(win) {
    const c = isObj(win) ? win.crypto : null;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = c && typeof c.getRandomValues === 'function' ? c.getRandomValues(new Uint8Array(MESSAGE_ID_BYTES))
      : Array.from({ length: MESSAGE_ID_BYTES }, () => Math.floor(Math.random() * 256));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  // A failed line tapped: the same words go again, from the same box, to the same orb, with the same id.
  function resend(p, id) {
    const line = list(p.ui.pending).find(l => l.id === id && l.state === 'failed');
    if (!line) return;
    setUi(p, { pending: sheetPage.markPending(p.ui.pending, id, 'sending') });
    sending(p, () => inTurn(p, () => deliver(p, line)));
  }

  // Messages go to the computer one at a time, in the order they were sent, so two quick ones never cross.
  function inTurn(p, run) {
    const turn = p.chain.then(run);
    p.chain = turn.catch(() => {});
    return turn;
  }

  // What a sent message says: a message kept because the main orb's Claude Code did not start says why, and one that
  // waits for its orb to be ready says so. A message that went says nothing: its line in Plain shows it.
  function saidOf(line, json) {
    const refused = line.key === sheetPage.MAIN ? str(json.refused) : '';
    if (refused) return `${refused} ${SHEET.keptMain}`;
    if (line.box === 'say' || json.queued !== true) return '';
    return line.key === sheetPage.MAIN ? SHEET.queued : SHEET.toldLater;
  }

  // One line to the computer. Taken: its mark goes, or for a slash command its line goes and its orb's Terminal shows.
  // Not taken: the line stays with its words and Not sent, and the computer's reason, when it gave one, is said.
  async function deliver(p, line) {
    const got = await post(p.win, '/api/phone/say', { text: line.text, ...(line.box === 'say' ? {} : { to: line.key }), ...(line.cid ? { id: line.cid } : {}) });
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    if (!ok) {
      const error = isObj(got.json) && str(got.json.error) ? got.json.error : '';
      setUi(p, { pending: sheetPage.markPending(p.ui.pending, line.id, 'failed'), ...toldPatch(line, { error }) });
      if (got.status === 401) settle(p, phoneView.decide({ httpStatus: 401 }), null);
      return;
    }
    const pending = line.slash ? sheetPage.dropPending(p.ui.pending, line.id) : sheetPage.markPending(p.ui.pending, line.id, 'sent', Date.now());
    setUi(p, { pending, ...toldPatch(line, { said: saidOf(line, got.json) }) });
    if (line.slash) toTerminal(p, line.key);
    load(p);
    p.feeds.refresh();
  }

  // A slash command's picker or panel answers in the terminal, so the orb's Terminal tab shows, when that orb still
  // shows. The terminal code hears it as SLASH_EVENT on the document, with the orb, and the plug-in as 'slash'.
  function toTerminal(p, key) {
    const view = shownView(p);
    if (!view || view.key !== key) return;
    setTab(p, 'term', p.ui.sheet ? 'sheet' : 'home', false);
    emit(p, 'slash', { orb: key });
    if (typeof p.doc.dispatchEvent !== 'function' || typeof p.win.CustomEvent !== 'function') return;
    try { p.doc.dispatchEvent(new p.win.CustomEvent(SLASH_EVENT, { detail: { orb: key } })); } catch { /* the tab switched all the same */ }
  }

  const errorOf = (got, fallback) => (isObj(got.json) && str(got.json.error) ? got.json.error : got.status ? WORDS.error : fallback);

  async function pairWith(p, input) {
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) { setUi(p, { pair: { error: WORDS.sixDigits, busy: false } }); return; }
    setUi(p, { pair: { error: '', busy: true } });
    // the computer names this device by its browser's kind; an iPad says it is a Mac, and only its touch screen tells
    const got = await post(p.win, '/api/phone/pair', { code, touch: Number(isObj(p.win.navigator) ? p.win.navigator.maxTouchPoints : 0) > 1 });
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    setUi(p, { pair: { error: ok ? '' : errorOf(got, WORDS.unreachable), busy: false }, ...(ok ? { mode: 'loading' } : {}) });
    if (ok) load(p);
  }

  const safeId = id => String(id || '').replace(/[^A-Za-z0-9_-]/g, '');

  // A sheet takes the focus to its Close button, and gives it back to what opened it when it closes. An orb's sheet and
  // the main orb's open on the tab used last. The plug-in hears each one that opens or closes.
  function openSheet(p, sheet, opener) {
    const was = p.ui.sheet;
    p.opener = str(opener);
    setUi(p, { sheet, tell: null, feed: null });
    const close = p.el.sheet.querySelector('[data-act="close"]');
    if (close) close.focus();
    emit(p, 'sheet', { sheet, was });
  }

  function closeSheet(p) {
    const was = p.ui.sheet;
    const back = p.opener ? p.app.querySelector(p.opener) : null;
    p.opener = '';
    setUi(p, { sheet: null, feed: null });
    if (back) back.focus();
    emit(p, 'sheet', { sheet: null, was });
  }

  // Plain or Terminal, on a sheet or the home's main orb: one choice, kept, that the home and the next sheet open on.
  // The tab chosen takes the focus, as a tab list's does, unless the page switched it by itself (focus false).
  function setTab(p, tab, scope = 'sheet', focus = true) {
    if (scope === 'sheet' && !isObj(p.ui.sheet)) return;
    p.tab = tab === 'term' ? 'term' : 'plain';
    try { p.win.localStorage.setItem(TAB_KEY, p.tab); } catch { /* the tab is only not kept */ }
    setUi(p, { tab: p.tab, ...(isObj(p.ui.sheet) ? { sheet: { ...p.ui.sheet, tab: p.tab } } : {}) });
    if (!focus) return;
    const part = scope === 'sheet' ? p.el.sheet : p.el.chat;
    const chosen = part.querySelector(`#${scope}-tab-${p.tab}`);
    if (chosen) chosen.focus();
  }

  function onKey(p, e) {
    if (e.key === 'Escape' && chips() && chips().dismiss(p.page)) return;   // the home's model menu first
    if (e.key === 'Escape' && p.ui.sheet) { closeSheet(p); return; }
    const tab = e.target && e.target.matches && e.target.matches('[role="tab"]');
    if (!tab || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    setTab(p, e.target.dataset.tab === 'term' ? 'plain' : 'term', String(e.target.id).startsWith('home-') ? 'home' : 'sheet');
  }

  // A link under one of the main orb's answers: a web address opens in a page of its own; nothing else opens here.
  function openLink(p, link) {
    const url = str(link);
    if (!/^https?:\/\/\S+$/i.test(url) || typeof p.win.open !== 'function') return;
    p.win.open(url, '_blank', 'noopener,noreferrer');
  }

  function onClick(p, e) {
    const link = e.target.closest ? e.target.closest('[data-link]') : null;
    if (link && link.dataset && typeof link.dataset.link === 'string') { openLink(p, link.dataset.link); return; }
    const t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t || t.tagName === 'FORM' || t.tagName === 'SELECT' || t.disabled) return;
    if (ownsIt(t)) { call('onClick', p.page, t, e); return; }
    const { act: what, id, button } = t.dataset;
    if (what === 'retry') { setUi(p, { mode: p.ui.state ? p.ui.mode : 'loading' }); load(p); return; }
    if (what === 'jump') { if (p.jumps) p.jumps.tap(t); return; }
    if (what === 'resend') { resend(p, str(t.dataset.pending)); return; }
    if (what === 'open') { setUi(p, { open: { id, button } }); focusReply(p, id); return; }
    if (what === 'cancel') { setUi(p, { open: null }); return; }
    if (what === 'send') { sending(p, () => needsPage.press(p.page, id, button)); return; }
    if (what === 'ask') { sending(p, () => needsPage.answerAsk(p.page, id, t.dataset.answer === 'approve' ? 'approve' : 'deny')); return; }
    if (what === 'close') { closeSheet(p); return; }
    if (what === 'tab') { setTab(p, t.dataset.tab); return; }
    if (what === 'main-tab') { setTab(p, t.dataset.tab, 'home'); return; }
    if (what === 'needs-more') { openSheet(p, { kind: needsPage.PAGE, id: needsPage.PAGE, title: WORDS.page }, '[data-act="needs-more"]'); return; }
    if (what === 'main') { openSheet(p, { kind: 'main', id: sheetPage.MAIN, title: SHEET.mainTitle, tab: p.tab }, '[data-act="main"]'); return; }
    if (what === 'mock-file') { needsPage.openFile(p.page, id); return; }   // a picture or a PDF: its keyed address in a new tab
    if (what === 'mock') {
      const line = list(p.ui.state && p.ui.state.needs).find(l => l.id === id);
      openSheet(p, { kind: 'mock', id, title: line ? line.title : '' }, `[data-act="mock"][data-id="${safeId(id)}"]`);
      return;
    }
    if (what === 'orb') {
      // An orb in the row, or a Needs you line's See his orb or Open orb, which may name its tab (Terminal for a key wait).
      const at = Number(t.dataset.orb), orb = list(p.ui.state && p.ui.state.orbs)[at], tab = ['plain', 'term'].includes(t.dataset.tab) ? t.dataset.tab : p.tab;
      if (orb) openSheet(p, { kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name, tab }, `[data-act="orb"][data-orb="${at}"]`);
    }
  }

  // On the Needs you page while it shows, else on the home.
  function focusReply(p, id) {
    const part = isObj(p.ui.sheet) && p.ui.sheet.kind === needsPage.PAGE ? p.el.sheet : p.el.needs;
    const input = part.querySelector(`form.reply[data-id="${safeId(id)}"] input`);
    if (!input) return;
    input.focus();
    const end = input.value.length;
    try { input.setSelectionRange(end, end); } catch { /* not every input takes a selection */ }
  }

  function onSubmit(p, e) {
    const form = e.target;
    if (!form || !form.dataset) return;
    e.preventDefault();
    const input = form.querySelector('textarea, input');
    if (input) input.blur();
    if (ownsIt(form)) call('onSubmit', p.page, form, e);
    else if (form.dataset.act === 'reply') sending(p, () => needsPage.press(p.page, form.dataset.id, form.dataset.button, input ? input.value : ''));
    else if (form.dataset.act === 'say' && input) sending(p, () => say(p, input));
    else if (form.dataset.act === 'tell' && input) sending(p, () => tell(p, form.dataset.orb, input));
    else if (form.dataset.act === 'pair' && input) sending(p, () => pairWith(p, input));
  }

  function onInput(p, e) {
    if (ownsIt(e.target)) call('onInput', p.page, e.target, e);   // a slider moving shows its number, and sends nothing
    const form = e.target.form;
    if (form && form.dataset.act === 'reply') p.ui = { ...p.ui, drafts: { ...p.ui.drafts, [form.dataset.id]: e.target.value } };
    if (p.updater) p.updater.check();   // a box emptied lets a new shell that waits come in
    if (p.jumps) p.jumps.place();   // a box that grew may cover more of the Plain above it
  }

  function onChange(p, e) {
    if (ownsIt(e.target)) { call('onChange', p.page, e.target, e); return; }
    if (!e.target.matches('select[data-act="space"]')) return;
    p.space = e.target.value;
    try { p.win.localStorage.setItem(SPACE_KEY, p.space); } catch { /* the space is only not kept */ }
    unlisten(p);
    load(p);
  }

  function wire(p) {
    p.app.addEventListener('click', e => onClick(p, e));
    p.app.addEventListener('submit', e => onSubmit(p, e));
    p.app.addEventListener('input', e => onInput(p, e));
    p.app.addEventListener('change', e => onChange(p, e));
    p.app.addEventListener('focusout', () => p.win.setTimeout(() => { if (p.deferred) paint(p); else if (p.updater) p.updater.check(); }, 0));
    p.app.addEventListener('scroll', e => {
      if (!e.target || !e.target.classList || !e.target.classList.contains('plain')) return;
      fadeTop(e.target);
      if (p.jumps) p.jumps.scrolled(e.target);
    }, { capture: true, passive: true });
    p.doc.addEventListener('keydown', e => onKey(p, e));
    p.doc.addEventListener('visibilitychange', () => { if (!p.doc.hidden) load(p); else { p.drops.loop(); sync(p); } });
    p.win.addEventListener('online', () => load(p));
    // Back (or an iPhone's edge swipe) and a new window size, for the plug-in's sheets and its layout.
    p.win.addEventListener('popstate', () => emit(p, 'popstate', { hash: str(p.win.location && p.win.location.hash) }));
    p.win.addEventListener('resize', () => { if (p.jumps) p.jumps.place(); if (!remote()) return; markLayout(p); emit(p, 'resize'); });
    p.win.addEventListener('scroll', () => { if (p.jumps) p.jumps.place(); }, { passive: true });
  }

  return Object.freeze({ render, boot, esc, dropColor, WORDS, MODES, PARTS, SLASH_EVENT });
}));
