// The phone page (phone.html): your orbs with their counts, the space switch, Needs you, and the main orb.
// render(ui) is pure: it turns the state from /api/phone/state and what the person has open into HTML strings, one per
// part of the page, with every word escaped and the words a model wrote put through the copy rules. An ask waiting for
// Approve leads Needs you with exactly what will run, never changed, and Approve only where the phone may approve it;
// its Approve wakes a moment after it first shows, so a tap meant for the line above never lands on it. An orb of your
// own takes a message from its sheet as its next prompt. A line the phone cannot answer says to answer it on the
// computer. The main orb leads with its own Plain and Terminal tabs right on the home (web/phone-main.js), its box at the
// foot of the page; tapping its name opens it full screen. Your own orb's sheet and the main orb's have the same two
// tabs (web/phone-sheet.js draws the sheets; web/phone-term.js is the live, read-only terminal). Nothing says an orb is
// working: its drop of water jiggles at the foot of its Plain. boot() runs only in a page: it registers the service
// worker and reloads for a new shell when no words would be lost (web/phone-update.js), keeps the state fresh through
// the event stream, keeps the Plain or terminal that shows live, answers taps, draws the water and says Offline, with
// when Covort was last seen, whenever the computer cannot be reached. In a page this is window.AidinalPhone; Node loads
// it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const deps = {
    copy: need('AidinalCopy', '../lib/copy.js'), view: need('AidinalPhoneView', '../lib/phone-view.js'),
    plainModel: need('AidinalPlainModel', '../lib/plain-model.js'), feedPage: need('AidinalPlainFeed', './plain-feed.js'),
    sheetPage: need('AidinalPhoneSheet', './phone-sheet.js'), termPage: need('AidinalPhoneTerm', './phone-term.js'),
    mainPage: need('AidinalPhoneMain', './phone-main.js'), updatePage: need('AidinalPhoneUpdate', './phone-update.js'),
  };
  if (!deps.copy || !deps.view || !deps.sheetPage || !deps.mainPage) {
    throw new Error('The phone page needs /x/copy.js, /x/phone-view.js, /web/phone-sheet.js and /web/phone-main.js, so load them first.');
  }
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhone = api;
  if (!hasModule && typeof document === 'object' && document.getElementById('app')) api.boot(root);
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { copy, view: phoneView, plainModel, feedPage, sheetPage, termPage, mainPage, updatePage } = deps;
  const SHEET = sheetPage.WORDS;

  const MODES = Object.freeze(['loading', 'online', 'offline', 'pair', 'wait', 'error']);
  const PARTS = Object.freeze(['head', 'net', 'pair', 'orbs', 'needs', 'chat', 'composer', 'sheet']);
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const COLOR = /^#[0-9a-f]{6}$/i;
  const MUTED = '#8fa59a';
  const WORDS = Object.freeze({
    title: 'Updates', space: 'Space', needs: 'Needs you', none: 'Nothing needs you right now.', noOrbs: 'No orbs are open in this space.',
    answer: 'Answer', yes: 'Yes', no: 'No', reword: 'Reword', dismiss: 'Dismiss', openMock: 'Open mock', send: 'Send', cancel: 'Cancel', close: 'Close',
    answerHint: 'Type or dictate your answer', rewordHint: 'Change the words, then send them', yourAnswer: 'Your answer', yourWords: 'Your words',
    composer: 'Message the main orb',
    offline: 'Offline', cold: 'Covort cannot be reached right now. The page tries again by itself.', tryAgain: 'Try again',
    unreachable: 'Covort cannot be reached right now.', notSent: 'Covort cannot be reached right now, so the message was not sent.',
    fault: 'Something went wrong in Covort.',
    sixDigits: 'Type the six digits of the code.',
    loading: 'Looking for Covort.', wait: 'Too many tries with a wrong phone key, so wait a minute and try again.',
    error: 'Something went wrong in Covort. Try again.', pairTitle: 'Pair this phone',
    pairSay: 'On the computer, open Covort settings, then Devices, and under Pair your phone choose Make a code. Type its six digits here.',
    pairCode: 'Pairing code', pair: 'Pair', theirs: 'orb', teammate: 'A teammate',
    deny: 'Deny', approve: 'Approve', to: 'To', exact: 'Exactly what will run', exactScreen: 'Exactly what it will do on the screen', leaves: 'Nothing leaves this computer until you approve.',
  });
  const STATE_WORDS = Object.freeze({ working: 'Working.', question: 'It has a question for you.', keys: 'It waits for a key on the computer.',
    failed: 'It stopped.', done: 'Done.', idle: 'Ready.' });
  const ICON = Object.freeze({
    check: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 8.6l3 3 6.2-7.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    send: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.8M5.2 9.4L10 4.6l4.8 4.8" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    chevron: '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.6l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const plain = v => copy.plain(str(v));
  const colorOf = (c, fallback = MUTED) => (COLOR.test(str(c)) ? c : fallback);
  const shortName = name => { const p = plain(name); const head = p.split(':')[0].trim(); return head || p; };
  const disabled = on => (on ? ' disabled' : '');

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

  // The count under an orb, short enough for a quarter of a phone's width: how many of its agents and shells run, or,
  // when none runs, how many are done. The whole sentence ('1 agent and 1 shell running, 1 done') is in its label.
  function countOf(sats) {
    const n = (g, k) => (isObj(sats) && isObj(sats[g]) && Number.isFinite(sats[g][k]) && sats[g][k] > 0 ? Math.floor(sats[g][k]) : 0);
    const running = n('agents', 'running') + n('shells', 'running'), done = n('agents', 'done') + n('shells', 'done');
    if (running) return `${running} running`;
    return done ? `${done} done` : '';
  }

  function orbLabel(o) {
    const whose = o.own ? '' : ` ${plain(o.ownerName)}'s ${WORDS.theirs}.`;
    const counts = plainModel ? plainModel.countsLine(o.sats) : countOf(o.sats);
    const said = `${plain(o.name)}.${whose} ${Object.hasOwn(STATE_WORDS, o.state) ? STATE_WORDS[o.state] : STATE_WORDS.idle}`;
    return counts ? `${said} ${counts[0].toUpperCase()}${counts.slice(1)}.` : said;
  }

  // A teammate's orb carries its owner's name in their own colour on its drop's glass, inside its state ring (Sam,
  // 2026-12-11); yours carry none.
  // The drop's label already says whose it is, so the name is not read twice.
  const ownerHtml = o => (o.own ? '' : `<span class="owner" style="--who:${colorOf(o.color)}" aria-hidden="true">${esc(plain(o.ownerName) || WORDS.teammate)}</span>`);

  function orbHtml(o, i) {
    const count = countOf(o.sats);
    return `<li class="orb is-${esc(o.state)}${o.own ? '' : ' theirs'}">`
      + `<button type="button" class="drop" data-act="orb" data-orb="${i}" aria-label="${esc(orbLabel(o))}"><canvas data-drop="${i}" aria-hidden="true"></canvas></button>`
      + `<span class="name">${esc(shortName(o.name))}</span>${ownerHtml(o)}`
      + (count ? `<span class="count" aria-hidden="true">${esc(count)}</span>` : '') + '</li>';
  }

  function orbsHtml(s) {
    const orbs = list(s.orbs).filter(isObj);
    if (!orbs.length) return `<p class="empty">${WORDS.noOrbs}</p>`;
    return `<ul class="orbs">${orbs.map(orbHtml).join('')}</ul>`;
  }

  function button(act, line, which, words, primary, icon = '') {
    const kind = primary ? 'btn primary' : 'btn';
    return `<button type="button" class="${kind}" data-act="${act}" data-id="${esc(line.id)}" data-button="${which}">${icon}${words}</button>`;
  }

  function buttonsHtml(line, off) {
    const b = list(line.buttons);
    const all = [
      b.includes('answer') ? button('open', line, 'answer', WORDS.answer, true) : '',
      b.includes('yes') ? button('send', line, 'yes', WORDS.yes, true, ICON.check) : '',
      b.includes('no') ? button('send', line, 'no', WORDS.no, false) : '',
      b.includes('reword') ? button('open', line, 'reword', WORDS.reword, false) : '',
      line.mock === true ? button('mock', line, '', WORDS.openMock, false) : '',
      b.includes('dismiss') ? button('send', line, 'dismiss', WORDS.dismiss, false) : '',
    ].filter(Boolean);
    if (!all.length) return '';
    const html = all.join('');
    return `<div class="acts">${off ? html.replace(/<button /g, '<button disabled ') : html}</div>`;
  }

  function replyHtml(line, u) {
    const which = u.open.button === 'reword' ? 'reword' : 'answer';
    const drafts = isObj(u.drafts) ? u.drafts : {};
    const draft = typeof drafts[line.id] === 'string' ? drafts[line.id] : which === 'reword' ? plain(line.text) : '';
    const hint = which === 'reword' ? WORDS.rewordHint : WORDS.answerHint;
    const busy = isObj(u.busy) && u.busy[line.id] === true;
    return `<form class="reply" data-act="reply" data-id="${esc(line.id)}" data-button="${which}"><label class="vh" for="r-${esc(line.id)}">`
      + `${which === 'reword' ? WORDS.yourWords : WORDS.yourAnswer}</label><input id="r-${esc(line.id)}" type="text" name="words" value="${esc(draft)}" `
      + `placeholder="${hint}" enterkeyhint="send" autocomplete="off" autocapitalize="sentences" maxlength="4000"${disabled(busy)}>`
      + `<div class="acts"><button type="submit" class="btn primary"${disabled(busy)}>${WORDS.send}</button>`
      + `<button type="button" class="btn" data-act="cancel">${WORDS.cancel}</button></div></form>`;
  }

  function lineHtml(line, u, live) {
    const tone = line.tone === 'needs' ? ' needs' : line.tone === 'person' ? ' person' : '';
    const errors = isObj(u.errors) ? u.errors : {};
    const open = live && isObj(u.open) && u.open.id === line.id;
    const busy = isObj(u.busy) && u.busy[line.id] === true;
    const options = list(line.options).filter(o => typeof o === 'string' && o);
    return `<li class="line" data-id="${esc(line.id)}"><p class="line-head${tone}" style="--c:${colorOf(line.color)}"><i class="dot" aria-hidden="true"></i>`
      + `<b>${esc(plain(line.title))}</b></p><p class="line-text">${esc(plain(line.text))}</p>`
      + (str(line.detail) ? `<p class="line-detail">${esc(plain(line.detail))}</p>` : '')
      + (options.length ? `<ol class="opts">${options.map(o => `<li>${esc(plain(o))}</li>`).join('')}</ol>` : '')
      + (str(line.note) ? `<p class="line-note">${esc(line.note)}</p>` : '')
      + (str(errors[line.id]) ? `<p class="bad" role="alert">${esc(errors[line.id])}</p>` : '')
      + (open ? replyHtml(line, u) : buttonsHtml(line, !live || busy)) + '</li>';
  }

  const askButton = (a, answer, words, primary, off) => `<button type="button" class="${primary ? 'btn primary' : 'btn'}" data-act="ask" `
    + `data-id="${esc(a.id)}" data-answer="${answer}"${disabled(off)}>${primary ? ICON.check : ''}${esc(words)}</button>`;

  // An ask as the Approve window shows it: who wants what, who it goes to, and the exact text, escaped and never changed.
  function askHtml(a, u, live) {
    const errors = isObj(u.errors) ? u.errors : {};
    const busy = (isObj(u.busy) && u.busy[a.id] === true) || !live;
    const waking = isObj(u.waking) && u.waking[a.id] === true;
    const to = str(a.to) ? `<p class="ask-to"><span class="ask-key">${WORDS.to}</span><span>${esc(a.to)}</span></p>` : '';
    const label = a.screen === true ? WORDS.exactScreen : WORDS.exact;     // computer use presses and types; the guard's commands run
    const box = str(a.text) ? `<div class="ask-box"><p class="ask-label"><span>${label}</span><span class="num">${esc(a.lines)}</span></p>`
      + `<pre class="exact" tabindex="0">${esc(a.text)}</pre></div>` : '';
    const said = `${str(a.said).replace(/[.\s]+$/, '')}.`;
    return `<li class="line ask" data-ask="${esc(a.id)}"><p class="line-head needs" style="--c:${colorOf(a.color)}"><i class="dot" aria-hidden="true"></i>`
      + `<b>${esc(plain(a.title))}</b></p><p class="ask-said">${esc(said)}</p><p class="line-detail">${esc(a.reason)}</p>${to}${box}`
      + `<p class="line-note">${esc(a.can === true ? WORDS.leaves : a.note)}</p>`
      + (str(errors[a.id]) ? `<p class="bad" role="alert">${esc(errors[a.id])}</p>` : '')
      + `<div class="acts">${askButton(a, 'deny', WORDS.deny, false, busy)}${a.can === true ? askButton(a, 'approve', str(a.approve) || WORDS.approve, true, busy || waking) : ''}</div></li>`;
  }

  function needsHtml(s, u, live) {
    const lines = list(s.needs).filter(l => isObj(l) && str(l.id));
    const asks = list(s.asks).filter(a => isObj(a) && str(a.id));
    const total = lines.length + asks.length;
    const count = total ? ` <span class="badge num">${total}</span>` : '';
    const items = [...asks.map(a => askHtml(a, u, live)), ...lines.map(l => lineHtml(l, u, live))];
    const body = total ? `<ul class="lines">${items.join('')}</ul>` : `<p class="empty">${WORDS.none}</p>`;
    return `<section class="needs" aria-labelledby="needs-h"><h2 id="needs-h" class="label">${WORDS.needs}${count}</h2>${body}</section>`;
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
      + `<input id="say-text" name="text" type="text" placeholder="${WORDS.composer}" enterkeyhint="send" autocomplete="off" autocapitalize="sentences" maxlength="2000"${disabled(off)}>`
      + `<button type="submit" class="send" aria-label="${WORDS.send}"${disabled(off)}>${ICON.send}</button></form>${told}`;
  }

  /**
   * The page as HTML strings, one per part, from the state and what is open. Pure: the same ui gives the same strings.
   * @param {{mode: string, state: object|null, lastSeen?: string, open?: {id: string, button: string}|null,
   *   drafts?: object, busy?: object, errors?: object, pair?: {error: string, busy: boolean},
   *   say?: {error: string, busy: boolean, said?: string}, sheet?: object|null, waking?: object,
   *   tell?: {orb: string, busy: boolean, error: string, said: string}|null, feed?: object|null, mainFeed?: object|null,
   *   tab?: 'plain'|'term'}} ui waking: the asks whose Approve is still asleep, by id; tell: the message last sent from a
   *   sheet; sheet: {kind: 'orb'|'main'|'mock', id, owner?, title, tab?: 'plain'|'term'}; feed: the open feed from its
   *   route (web/phone-sheet.js); mainFeed: the main orb's, kept for the home; tab: the tab used last, the home's
   * @returns {{head: string, net: string, pair: string, orbs: string, needs: string, chat: string, composer: string, sheet: string}}
   */
  function render(ui) {
    const u = isObj(ui) ? ui : {};
    const mode = MODES.includes(u.mode) ? u.mode : 'loading';
    const s = isObj(u.state) && mode !== 'pair' ? u.state : null;
    const live = mode === 'online';
    return {
      head: headHtml(s), net: netHtml(mode, u, s), pair: mode === 'pair' ? pairHtml(u.pair) : '',
      orbs: s ? orbsHtml(s) : '', needs: s ? needsHtml(s, u, live) : '', chat: s ? mainPage.mainHtml(s, u) : '',
      composer: s ? composerHtml(s, u, live) : '', sheet: s ? sheetPage.sheetHtml(s, u, live, dropColor) : '',
    };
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
  const DIAMETER = 64;            // drawn at 64 for a drop 56 px across on screen, a little sharper than the screen
  const EXTENT = 2;               // the canvas reaches a whole drop's width past the skin, so the glow fades out inside it
  const HALO = Object.freeze({ gap: 5, blur: 18 });   // the state's ring and light, close to the drop as on the board
  const ASK_WAKE_MS = 700;        // a new ask's Approve wakes this long after it first shows, as the computer's window does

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
      return { status: res.status, json };
    } catch { return { status: 0, json: null }; } finally { win.clearTimeout(timer); }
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
      timer: 0, ticker: 0, frame: 0, phase: 0, stamp: 0, bodies: new Map(), opener: '', seenAsks: new Set(), keptSay: kept ? kept.say : '',
      ui: { mode: 'loading', state: null, lastSeen: '', open: null, drafts: kept ? kept.drafts : {}, busy: {}, errors: {}, pair: { error: '', busy: false },
        say: { error: '', busy: false, said: '' }, sheet: kept ? kept.sheet : null, waking: {}, tell: null, feed: null, mainFeed: null, tab },
      space: stored(win, SPACE_KEY, ''), tab, term: null, updater: null, posting: 0,
    };
    p.feeds = sheetPage.createFeedLoader({ win, onFeed: feed => setUi(p, feed.key === sheetPage.MAIN ? { feed, mainFeed: feed } : { feed }),
      onPair: () => settle(p, phoneView.decide({ httpStatus: 401 }), null), limitMs: phoneView.FETCH_LIMIT_MS, headers: phoneView.PAGE_HEADERS });
    p.drop = mainPage.createDrop({ win, doc, water: win.AidinalWater, still: () => reduced });
    p.peek = mainPage.createPeek({ win });
    wire(p);
    if (feedPage) feedPage.style(doc);
    p.updater = updatePage ? updatePage.createUpdater({ win, held: () => heldWords(p), keep: () => keptOf(p) }) : null;
    const registered = registerWorker(win);
    if (p.updater && registered) p.updater.watch(registered);
    paint(p);
    readSeen(win).then(at => { p.lastOkAt = Math.max(p.lastOkAt, at); return load(p); });
    return p;
  }

  function registerWorker(win) {
    const sw = win.navigator && win.navigator.serviceWorker;
    if (!sw || typeof sw.register !== 'function') return null;
    const registered = Promise.resolve(sw.register('/phone-sw.js', { scope: '/phone', updateViaCache: 'none' }));
    registered.catch(() => { /* the page still works, only not offline */ });
    return registered;
  }

  // What a reload for a new shell would lose: a message, a code or a tap still on its way (its answer would never be
  // read, and the main orb's words, kept for after the reload, would go twice), a box being typed in, or an open
  // reply's or a sheet's box holding words.
  function heldWords(p) {
    if (p.posting > 0) return true;
    const at = p.doc.activeElement;
    const typing = Boolean(at && typeof at.matches === 'function' && at.matches('input:not([readonly]), textarea:not([readonly]), select'));
    const holds = box => Boolean(box && typeof box.value === 'string' && box.value.trim());
    return typing || holds(p.el.needs.querySelector('form.reply input')) || holds(boxOf(p, BOXES.sheet));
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

  // What comes back after that reload: the main orb's box, reply drafts and the open sheet.
  const keptOf = p => ({ say: draftIn(p, BOXES.composer), drafts: p.ui.drafts, sheet: p.ui.sheet });

  function setUi(p, patch) {
    p.ui = { ...p.ui, ...patch };
    paint(p);
  }

  // Each part is written again only when its HTML changed, and never under a field the person is typing in. The main
  // orb's words kept across a reload go back in its box the first time it is drawn.
  function paint(p) {
    const out = render(p.ui);
    const typingIn = p.doc.activeElement && p.doc.activeElement.matches && p.doc.activeElement.matches('input, select') ? p.doc.activeElement : null;
    p.deferred = false;
    for (const k of PARTS) {
      if (!p.el[k] || out[k] === p.shown[k]) continue;
      if (typingIn && p.el[k].contains(typingIn)) { p.deferred = true; continue; }
      const box = BOXES[k];
      const said = box ? draftIn(p, box) || (k === 'composer' ? p.keptSay : '') : null;
      const feedBox = p.el[k].querySelector('.plain'), follow = !feedBox || !feedPage || feedPage.atEnd(feedBox);
      p.el[k].innerHTML = out[k];
      p.shown = { ...p.shown, [k]: out[k] };
      if (said !== null) restoreDraft(p, box, said);
      if (k === 'composer' && boxOf(p, BOXES.composer)) p.keptSay = '';
      followFeed(p.el[k], follow, feedBox ? feedBox.scrollTop : 0);
      if (k === 'orbs' || k === 'net') drawAll(p);
    }
    p.app.dataset.mode = p.ui.mode;
    p.doc.body.classList.toggle('has-sheet', Boolean(p.ui.sheet));
    loop(p);
    sync(p);
    p.peek.watch(p.el.chat ? p.el.chat.querySelector('.main-panel') : null, footOf(p));
    if (p.updater) p.updater.check();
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
    if (p.term && p.term.key !== key) { p.term.view.stop(); p.term = null; }
    if (key && !p.term) p.term = { key, view: termPage.createTermView({ win: p.win, doc: p.doc, orb: key, main: key === sheetPage.MAIN }) };
    const part = p.ui.sheet ? p.el.sheet : p.el.chat;
    if (p.term && part) p.term.view.mount(part.querySelector('.term-slot'));
    p.drop.place(part ? part.querySelector('[data-drop-slot]') : null, live);
  }

  // An orb's feed follows the newest line, unless the person had scrolled up in it before it was written again.
  function followFeed(part, follow, top) {
    const feedBox = part.querySelector('.plain');
    if (!feedBox) return;
    feedBox.scrollTop = follow ? feedBox.scrollHeight : top;
    fadeTop(feedBox);
  }

  // Scrolled at all, a feed's top edge fades (web/plain-feed.js fd-faded), so a line cut there reads as more above.
  const fadeTop = box => { if (box && box.classList) box.classList.toggle('fd-faded', box.scrollTop > 2); };

  // A message box is written again with its part, so it is always found afresh: the one on the page now. The main
  // orb's is in the composer part, an orb's in its sheet.
  const BOXES = Object.freeze({ composer: ['composer', '#say-text'], sheet: ['sheet', '#tell-text'] });
  const boxOf = (p, [part, sel]) => (p.el[part] ? p.el[part].querySelector(sel) : null);
  const sayBox = p => boxOf(p, BOXES.composer);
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
    if (state) p.feeds.refresh();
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

  // ---------- what the person does ----------

  function withLine(p, id, patch) {
    const pick = (o, v) => (v === undefined ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== id)) : { ...o, [id]: v });
    return { busy: pick(p.ui.busy, patch.busy), errors: pick(p.ui.errors, patch.error), drafts: patch.draft === null ? pick(p.ui.drafts) : p.ui.drafts };
  }

  async function act(p, id, button, text) {
    setUi(p, withLine(p, id, { busy: true }));
    const got = await post(p.win, `/api/phone/needs/${encodeURIComponent(id)}`, { button, ...(text !== undefined ? { text } : {}) });
    if (got.status === 401) { settle(p, phoneView.decide({ httpStatus: 401 }), null); return; }
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    const why = errorOf(got, WORDS.unreachable);
    setUi(p, { ...withLine(p, id, ok ? { draft: null } : { error: why }), ...(ok && isObj(p.ui.open) && p.ui.open.id === id ? { open: null } : {}) });
    if (ok) load(p);
  }

  async function say(p, input) {
    const text = input.value.trim();
    if (!text) return;
    setUi(p, { say: { error: '', busy: true, said: '' } });
    const got = await post(p.win, '/api/phone/say', { text });
    if (got.status === 401) { settle(p, phoneView.decide({ httpStatus: 401 }), null); return; }
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    // The box Send was tapped in was written over while the message went; the one on the page now holds its words.
    const box = ok ? sayBox(p) : null;
    if (box) box.value = '';
    // A message kept because the main orb's Claude Code did not start says why; one waiting for it, the home says.
    const said = ok && str(got.json.refused) ? `${got.json.refused} ${SHEET.keptMain}` : '';
    setUi(p, { say: { error: ok ? '' : errorOf(got, WORDS.notSent), busy: false, said } });
    if (ok) load(p);
  }

  // Approve or Deny on an ask. Answered, its buttons stay off until the computer takes it away; refused, it says why.
  async function answerAsk(p, id, answer) {
    setUi(p, withLine(p, id, { busy: true }));
    const got = await post(p.win, `/api/phone/asks/${encodeURIComponent(id)}`, { answer });
    if (got.status === 401) { settle(p, phoneView.decide({ httpStatus: 401 }), null); return; }
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    setUi(p, withLine(p, id, ok ? { busy: true } : { error: errorOf(got, WORDS.unreachable) }));
    load(p);
  }

  // What a sent message says: the main orb takes it at once unless its Claude Code has not started; an orb once it is ready.
  const toldOf = (orb, queued) => (orb === sheetPage.MAIN ? (queued ? SHEET.queued : SHEET.toldMain) : queued ? SHEET.toldLater : SHEET.told);

  // A message from an orb's sheet, or the main orb's, typed into it as its next prompt.
  async function tell(p, orb, input) {
    const text = input.value.trim();
    if (!text) return;
    setUi(p, { tell: { orb, busy: true, error: '', said: '' } });
    const got = await post(p.win, '/api/phone/say', { text, to: orb });
    if (got.status === 401) { settle(p, phoneView.decide({ httpStatus: 401 }), null); return; }
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    const box = ok ? boxOf(p, BOXES.sheet) : null;
    if (box) box.value = '';
    const refused = ok && orb === sheetPage.MAIN ? str(got.json.refused) : '';
    const said = refused ? `${refused} ${SHEET.keptMain}` : ok ? toldOf(orb, got.json.queued === true) : '';
    setUi(p, { tell: { orb, busy: false, error: ok ? '' : errorOf(got, WORDS.notSent), said } });
    if (ok) load(p);
  }

  const errorOf = (got, fallback) => (isObj(got.json) && str(got.json.error) ? got.json.error : got.status ? WORDS.error : fallback);

  async function pairWith(p, input) {
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) { setUi(p, { pair: { error: WORDS.sixDigits, busy: false } }); return; }
    setUi(p, { pair: { error: '', busy: true } });
    const ua = str(p.win.navigator && p.win.navigator.userAgent);
    const name = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : 'Phone';
    const got = await post(p.win, '/api/phone/pair', { code, name });
    const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
    setUi(p, { pair: { error: ok ? '' : errorOf(got, WORDS.unreachable), busy: false }, ...(ok ? { mode: 'loading' } : {}) });
    if (ok) load(p);
  }

  const safeId = id => String(id || '').replace(/[^A-Za-z0-9_-]/g, '');

  // A sheet takes the focus to its Close button, and gives it back to what opened it when it closes. An orb's sheet and
  // the main orb's open on the tab used last.
  function openSheet(p, sheet, opener) {
    p.opener = opener;
    setUi(p, { sheet, tell: null, feed: null });
    const close = p.el.sheet.querySelector('[data-act="close"]');
    if (close) close.focus();
  }

  function closeSheet(p) {
    const back = p.opener ? p.app.querySelector(p.opener) : null;
    p.opener = '';
    setUi(p, { sheet: null, feed: null });
    if (back) back.focus();
  }

  // Plain or Terminal, on a sheet or the home's main orb: one choice, kept, that the home and the next sheet open on.
  // The tab chosen takes the focus, as a tab list's does.
  function setTab(p, tab, scope = 'sheet') {
    if (scope === 'sheet' && !isObj(p.ui.sheet)) return;
    p.tab = tab === 'term' ? 'term' : 'plain';
    try { p.win.localStorage.setItem(TAB_KEY, p.tab); } catch { /* the tab is only not kept */ }
    setUi(p, { tab: p.tab, ...(isObj(p.ui.sheet) ? { sheet: { ...p.ui.sheet, tab: p.tab } } : {}) });
    const part = scope === 'sheet' ? p.el.sheet : p.el.chat;
    const chosen = part.querySelector(`#${scope}-tab-${p.tab}`);
    if (chosen) chosen.focus();
  }

  function onKey(p, e) {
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
    const { act: what, id, button } = t.dataset;
    if (what === 'retry') { setUi(p, { mode: p.ui.state ? p.ui.mode : 'loading' }); load(p); return; }
    if (what === 'open') { setUi(p, { open: { id, button } }); focusReply(p, id); return; }
    if (what === 'cancel') { setUi(p, { open: null }); return; }
    if (what === 'send') { sending(p, () => act(p, id, button)); return; }
    if (what === 'ask') { sending(p, () => answerAsk(p, id, t.dataset.answer === 'approve' ? 'approve' : 'deny')); return; }
    if (what === 'close') { closeSheet(p); return; }
    if (what === 'tab') { setTab(p, t.dataset.tab); return; }
    if (what === 'main-tab') { setTab(p, t.dataset.tab, 'home'); return; }
    if (what === 'main') { openSheet(p, { kind: 'main', id: sheetPage.MAIN, title: SHEET.mainTitle, tab: p.tab }, '[data-act="main"]'); return; }
    if (what === 'mock') {
      const line = list(p.ui.state && p.ui.state.needs).find(l => l.id === id);
      openSheet(p, { kind: 'mock', id, title: line ? line.title : '' }, `[data-act="mock"][data-id="${safeId(id)}"]`);
      return;
    }
    if (what === 'orb') {
      const at = Number(t.dataset.orb), orb = list(p.ui.state && p.ui.state.orbs)[at];
      if (orb) openSheet(p, { kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name, tab: p.tab }, `[data-act="orb"][data-orb="${at}"]`);
    }
  }

  function focusReply(p, id) {
    const input = p.el.needs.querySelector(`form.reply[data-id="${safeId(id)}"] input`);
    if (!input) return;
    input.focus();
    const end = input.value.length;
    try { input.setSelectionRange(end, end); } catch { /* not every input takes a selection */ }
  }

  function onSubmit(p, e) {
    const form = e.target;
    if (!form || !form.dataset) return;
    e.preventDefault();
    const input = form.querySelector('input');
    if (input) input.blur();
    if (form.dataset.act === 'reply') sending(p, () => act(p, form.dataset.id, form.dataset.button, input ? input.value : ''));
    else if (form.dataset.act === 'say' && input) sending(p, () => say(p, input));
    else if (form.dataset.act === 'tell' && input) sending(p, () => tell(p, form.dataset.orb, input));
    else if (form.dataset.act === 'pair' && input) sending(p, () => pairWith(p, input));
  }

  function onInput(p, e) {
    const form = e.target.form;
    if (form && form.dataset.act === 'reply') p.ui = { ...p.ui, drafts: { ...p.ui.drafts, [form.dataset.id]: e.target.value } };
    if (p.updater) p.updater.check();   // a box emptied lets a new shell that waits come in
  }

  function onChange(p, e) {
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
    p.app.addEventListener('scroll', e => { if (e.target && e.target.classList && e.target.classList.contains('plain')) fadeTop(e.target); }, { capture: true, passive: true });
    p.doc.addEventListener('keydown', e => onKey(p, e));
    p.doc.addEventListener('visibilitychange', () => { if (!p.doc.hidden) load(p); else { loop(p); sync(p); } });
    p.win.addEventListener('online', () => load(p));
  }

  // ---------- the water drops ----------

  const DROP_COLOR = '#64748B';                 // a drop with no colour known, and the offline drop

  /**
   * The colour of an orb's drop: its own glass (the colour its computer gave it), else its model's.
   * @param {object|null} orb an orb from /api/phone/state
   * @returns {string} #rrggbb
   */
  function dropColor(orb) {
    if (!isObj(orb)) return DROP_COLOR;
    return colorOf(orb.glass, '') || colorOf(isObj(orb.model) ? orb.model.color : '', DROP_COLOR);
  }

  function drawOne(p, canvas, orb, i) {
    const W = p.win.AidinalWater;
    if (!W || !canvas || typeof canvas.getContext !== 'function') return;
    const g = canvas.getContext('2d');
    if (!g) return;
    const key = orb ? `${orb.owner}:${orb.id}` : 'cold';
    if (!p.bodies.has(key)) p.bodies.set(key, W.waterBody());
    const color = orb ? dropColor(orb) : DROP_COLOR;
    const o = { diameter: DIAMETER, extent: EXTENT, dpr: Math.min(p.win.devicePixelRatio || 1, 2), phase: p.phase, index: i, color, paused: p.reduced || !orb, angles: W.ANGLES };
    const points = W.drawWater(g, p.bodies.get(key), o);
    if (orb) W.drawGlow(g, p.bodies.get(key), orb.state, { ...o, ...HALO, points });
  }

  function drawAll(p, onlyWorking = false) {
    const orbs = list(p.ui.state && p.ui.state.orbs);
    p.el.orbs.querySelectorAll('canvas[data-drop]').forEach(c => {
      const i = Number(c.dataset.drop), orb = orbs[i];
      if (orb && (!onlyWorking || orb.state === 'working')) drawOne(p, c, orb, i);
    });
    if (!onlyWorking) p.el.net.querySelectorAll('canvas[data-cold]').forEach(c => drawOne(p, c, null, 0));
  }

  // Frames run only while an orb works, the page is seen and motion is welcome. The working drops are drawn on every
  // frame the screen shows, as smooth as the board's 60 frames a second, and the water moves by the time that passed.
  function loop(p) {
    const working = list(p.ui.state && p.ui.state.orbs).some(o => isObj(o) && o.state === 'working') && p.ui.mode === 'online';
    const run = working && !p.doc.hidden && !p.reduced;
    if (!run) { if (p.frame) p.win.cancelAnimationFrame(p.frame); p.frame = 0; p.stamp = 0; return; }
    if (p.frame) return;
    const step = now => {
      p.frame = 0;
      p.phase += (p.stamp ? Math.min(now - p.stamp, 100) / 16.667 : 1) / 60;
      p.stamp = now;
      drawAll(p, true);
      loop(p);
    };
    p.frame = p.win.requestAnimationFrame(step);
  }

  return Object.freeze({ render, boot, esc, dropColor, WORDS, MODES, PARTS });
}));
