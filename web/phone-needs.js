// Needs you on the phone (web/phone.js draws it in its needs part): the asks waiting for Approve first, as the
// computer's Approve window shows them (who wants what, who it goes to, and exactly what will run, escaped and never
// changed, Deny then Approve, Approve asleep for a moment after it first shows and only where the phone may approve
// it), then the lines, each with what it is, its detail, a picker's options, a note when it is answered on the
// computer, and only the buttons the phone has. See his orb and Open orb open that orb's sheet here (on Terminal for a
// key wait) and send nothing. An open reply keeps its draft; a reword starts from the line's words. An artifact line
// (PT 6b) opens its claude.ai link in a new tab with no opener, which Safari hands to the Claude app when it is
// installed, even while the computer is away, and Done clears it; a picture or a PDF mock opens as its own page in a new
// tab (PT 6c), while a page mock opens in the sandboxed viewer as before. A new tab from the iPhone's home-screen app is
// Safari's and does not carry the app's pairing cookie, so openFile asks for the file with the app's own cookie, takes
// the keyed address it is sent on to (lib/phone-mock.js, which needs no cookie), and opens that in the tab it opened at
// the tap.
// The home shows ONE line, the most relevant (orderOf: what waits for the person before notices, artifacts and finished
// lines, newest first within each), with See 2 more under it when more wait; See more opens the full page (pageHtml, in
// the phone's sheet frame), which lists every line with the same buttons (PX decision 2).
// needsHtml and pageHtml are pure: the same state and page give the same HTML, every word escaped and the words a model
// wrote put through the copy rules. In a page this is window.AidinalPhoneNeeds; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const deps = { copy: need('AidinalCopy', '../lib/copy.js') };
  if (!deps.copy) throw new Error('Needs you on the phone needs /x/copy.js, so load it first.');
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneNeeds = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { copy } = deps;

  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const COLOR = /^#[0-9a-f]{6}$/i;
  const MUTED = '#8fa59a';
  const WORDS = Object.freeze({
    needs: 'Needs you', none: 'Nothing needs you right now.',
    answer: 'Answer', yes: 'Yes', no: 'No', reword: 'Reword', dismiss: 'Dismiss', openMock: 'Open mock', send: 'Send', cancel: 'Cancel',
    open: 'Open', done: 'Done', openPicture: 'Open picture', openPdf: 'Open PDF', fileClosed: 'This file could not be opened, so try again.',
    switchAccount: 'Switch account', wait: 'Wait', suggest: 'Suggest', goAhead: 'Go ahead anyway', openOrb: 'Open orb', seeFailed: 'See what failed',
    seeThat: 'See that orb', seeHis: 'See his orb', startAgain: 'Start again',
    answerHint: 'Type or dictate your answer', rewordHint: 'Change the words, then send them', yourAnswer: 'Your answer', yourWords: 'Your words',
    deny: 'Deny', approve: 'Approve', to: 'To', exact: 'Exactly what will run', exactScreen: 'Exactly what it will do on the screen',
    leaves: 'Nothing leaves this computer until you approve.',
    unreachable: 'Covort cannot be reached right now.', error: 'Something went wrong in Covort. Try again.',
    page: 'Needs you', seeMore: n => `See ${n} more`,
  });
  const CHECK = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 8.6l3 3 6.2-7.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // Opens in a page of its own: the arrow out of a box, as the computer's Needs you draws it.
  const OUT = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 3H3v10h10V9.5M9.5 3H13v3.5M13 3L7.5 8.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // See more opens a page: the chevron pointing on.
  const ON = '<svg class="see-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.6 2.8 7.8 6l-3.2 3.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // What waits for the person (an ask too) comes before notices, artifacts and finished lines.
  const WAITS = Object.freeze(['question', 'keys', 'failed', 'approval', 'model', 'account', 'suggestion', 'overlap']);
  const PAGE = 'needs';
  // An artifact link as the state gives it (lib/artifact-links.js): https on claude.ai or claude.site, letters only.
  const ARTIFACT = /^https:\/\/(claude\.ai|claude\.site)\/[A-Za-z0-9/_-]{1,200}$/;
  const FILE_WORDS = Object.freeze({ picture: 'openPicture', pdf: 'openPdf' });
  const NEW_TAB = 'target="_blank" rel="noopener noreferrer" style="text-decoration:none"';
  // The keyed address of a mock's file: its line, a key of 22 characters, the file's own name.
  const KEYED = /^\/api\/phone\/mock\/([A-Za-z0-9_%-]{1,240})\/[A-Za-z0-9_-]{22}\/[^/?#]+$/;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const plain = v => copy.plain(str(v));
  const colorOf = (c, fallback = MUTED) => (COLOR.test(str(c)) ? c : fallback);
  const disabled = on => (on ? ' disabled' : '');

  function button(act, line, which, words, primary, icon = '') {
    const kind = primary ? 'btn primary' : 'btn';
    return `<button type="button" class="${kind}" data-act="${act}" data-id="${esc(line.id)}" data-button="${which}">${icon}${words}</button>`;
  }

  // See his orb and Open orb: the orb's sheet on the phone, by its place in the state's orbs, on the tab the line names.
  function opensHtml(line, orbs) {
    return list(line.opens).filter(isObj).map(o => {
      const at = list(orbs).findIndex(x => isObj(x) && x.id === o.orb && x.owner === o.owner);
      if (at < 0) return '';
      const words = o.button === 'see-orb' ? (orbs[at].own === true ? WORDS.seeThat : WORDS.seeHis) : line.kind === 'failed' ? WORDS.seeFailed : WORDS.openOrb;
      return `<button type="button" class="btn" data-act="orb" data-orb="${at}" data-tab="${o.tab === 'term' ? 'term' : 'plain'}">${words}</button>`;
    }).join('');
  }

  const linkOf = line => (ARTIFACT.test(str(line.link)) ? line.link : '');

  // An artifact line's Open: its own link in a new tab, which needs no computer.
  function linkHtml(line) {
    const link = linkOf(line);
    return link ? `<a class="btn primary" href="${esc(link)}" ${NEW_TAB}>${WORDS.open}${OUT}</a>` : '';
  }

  // A mock: a page opens in the sandboxed viewer (a sheet); a picture or a PDF as its own page in a new tab (openFile),
  // which only a computer that answers can give, so while it is away the button waits.
  function mockHtml(line) {
    if (line.mock !== true) return '';
    const words = Object.hasOwn(FILE_WORDS, str(line.mockKind)) ? WORDS[FILE_WORDS[line.mockKind]] : '';
    if (!words) return button('mock', line, '', WORDS.openMock, false);
    return `<button type="button" class="btn" data-act="mock-file" data-id="${esc(line.id)}" data-button="">${words}${OUT}</button>`;
  }

  function buttonsHtml(line, off, orbs) {
    const b = list(line.buttons);
    const all = [
      linkHtml(line),
      opensHtml(line, orbs),
      b.includes('answer') ? button('open', line, 'answer', WORDS.answer, true) : '',
      b.includes('yes') ? button('send', line, 'yes', WORDS.yes, true, CHECK) : '',
      b.includes('start-again') ? button('send', line, 'start-again', WORDS.startAgain, true) : '',
      b.includes('switch-account') ? button('send', line, 'switch-account', WORDS.switchAccount, true) : '',
      b.includes('go-ahead') ? button('send', line, 'go-ahead', WORDS.goAhead, true) : '',
      b.includes('no') ? button('send', line, 'no', WORDS.no, false) : '',
      b.includes('suggest') ? button('send', line, 'suggest', WORDS.suggest, false) : '',
      b.includes('wait') ? button('send', line, 'wait', WORDS.wait, false) : '',
      b.includes('reword') ? button('open', line, 'reword', WORDS.reword, false) : '',
      mockHtml(line),
      b.includes('dismiss') ? button('send', line, 'dismiss', line.kind === 'artifact' ? WORDS.done : WORDS.dismiss, false) : '',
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

  /**
   * One Needs you line: what it is, its detail, a picker's options, its note, a refusal, and its buttons or open reply.
   * @param {object} line a line from the state's needs
   * @param {object} u what the page holds (open, drafts, busy, errors)
   * @param {boolean} live online: its buttons work
   * @param {object[]} [orbs] the state's orbs, which See his orb and Open orb open
   * @returns {string}
   */
  function lineHtml(line, u, live, orbs = []) {
    const tone = line.tone === 'needs' ? ' needs' : line.tone === 'person' ? ' person' : '';
    const errors = isObj(u.errors) ? u.errors : {};
    const open = live && isObj(u.open) && u.open.id === line.id;
    const busy = isObj(u.busy) && u.busy[line.id] === true;
    const options = list(line.options).filter(o => typeof o === 'string' && o);
    return `<li class="line" data-id="${esc(line.id)}"><p class="line-head${tone}" style="--c:${colorOf(line.color)}"><i class="dot" aria-hidden="true"></i>`
      + `<b>${esc(plain(line.title))}</b></p><p class="line-text">${esc(plain(line.text))}</p>`
      + (str(line.detail) ? `<p class="line-detail">${esc(plain(line.detail))}</p>` : '')
      + (linkOf(line) ? `<p class="line-detail">It opens on ${esc(linkOf(line).split('/')[2])}.</p>` : '')
      + (options.length ? `<ol class="opts">${options.map(o => `<li>${esc(plain(o))}</li>`).join('')}</ol>` : '')
      + (str(line.note) ? `<p class="line-note">${esc(line.note)}</p>` : '')
      + (str(errors[line.id]) ? `<p class="bad" role="alert">${esc(errors[line.id])}</p>` : '')
      + (open ? replyHtml(line, u) : buttonsHtml(line, !live || busy, list(orbs))) + '</li>';
  }

  const askButton = (a, answer, words, primary, off) => `<button type="button" class="${primary ? 'btn primary' : 'btn'}" data-act="ask" `
    + `data-id="${esc(a.id)}" data-answer="${answer}"${disabled(off)}>${primary ? CHECK : ''}${esc(words)}</button>`;

  /**
   * An ask as the Approve window shows it: who wants what, who it goes to, and the exact text, escaped and never changed.
   * @param {object} a an ask from the state's asks (lib/asks.js phoneView)
   * @param {object} u what the page holds (busy, errors, waking)
   * @param {boolean} live online: its buttons work
   * @returns {string}
   */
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

  const atOf = e => (typeof e.item.at === 'number' && Number.isFinite(e.item.at) ? e.item.at : 0);
  const tierOf = e => (e.ask || WAITS.includes(str(e.item.kind)) ? 0 : 1);

  /**
   * Every ask and line, the most relevant first: what waits for the person (an ask, a question, keys, a stopped orb, a
   * model or account choice, a suggestion, an overlap) before notices, artifacts and finished lines; within each the
   * newest first, and with the same time the one written last. Pure; the state is not changed.
   * @param {object|null} s the state from /api/phone/state
   * @returns {Array<{ask: boolean, item: object}>}
   */
  function orderOf(s) {
    if (!isObj(s)) return [];
    const asks = list(s.asks).filter(a => isObj(a) && str(a.id)).map(a => ({ ask: true, item: a }));
    const lines = list(s.needs).filter(l => isObj(l) && str(l.id)).map(l => ({ ask: false, item: l }));
    return [...asks, ...lines].map((e, i) => ({ ...e, i })).sort((a, b) => tierOf(a) - tierOf(b) || atOf(b) - atOf(a) || b.i - a.i)
      .map(({ ask, item }) => ({ ask, item }));
  }

  const itemHtml = (e, u, live, orbs) => (e.ask ? askHtml(e.item, u, live) : lineHtml(e.item, u, live, orbs));
  const pageOpen = u => isObj(u.sheet) && u.sheet.kind === PAGE;
  const badgeOf = n => (n ? ` <span class="badge num">${n}</span>` : '');

  /**
   * The needs part on the home: its heading with the count, the most relevant line, and See more when more wait; or one
   * sentence when nothing waits. While the full page shows, an open reply is drawn there only. Pure.
   * @param {object|null} s the state from /api/phone/state
   * @param {object} u what the page holds
   * @param {boolean} live online: buttons work
   * @returns {string}
   */
  function needsHtml(s, u, live) {
    if (!isObj(s)) return '';
    const ui = isObj(u) ? u : {};
    const all = orderOf(s);
    const more = all.length > 1 ? `<button type="button" class="see-more" data-act="needs-more" aria-haspopup="dialog">${WORDS.seeMore(all.length - 1)}${ON}</button>` : '';
    const body = all.length ? `<ul class="lines">${itemHtml(all[0], pageOpen(ui) ? { ...ui, open: null } : ui, live, list(s.orbs))}</ul>${more}` : `<p class="empty">${WORDS.none}</p>`;
    return `<section class="needs" aria-labelledby="needs-h"><h2 id="needs-h" class="label">${WORDS.needs}${badgeOf(all.length)}</h2>${body}</section>`;
  }

  /**
   * The full Needs you page's body: every ask and line, the most relevant first, each with its buttons; or one sentence
   * when nothing waits (the page then closes by itself). Pure.
   * @param {object|null} s the state from /api/phone/state
   * @param {object} u what the page holds
   * @param {boolean} live online: buttons work
   * @returns {string}
   */
  function pageHtml(s, u, live) {
    if (!isObj(s)) return '';
    const ui = isObj(u) ? u : {};
    const all = orderOf(s);
    return all.length ? `<ul class="lines needs-all">${all.map(e => itemHtml(e, ui, live, list(s.orbs))).join('')}</ul>` : `<p class="empty">${WORDS.none}</p>`;
  }

  /**
   * The page's title: Needs you with its count. Pure.
   * @param {object|null} s the state
   * @returns {string}
   */
  const pageTitle = s => `${WORDS.page}${badgeOf(orderOf(s).length)}`;

  // ---------- in a page: answering, through the page (web/phone.js pageOf: ui, setUi, post, load) ----------

  // A line's busy mark, refusal and draft, changed for one id: a value sets it, undefined takes it away.
  function withLine(ui, id, patch) {
    const pick = (o, v) => (v === undefined ? Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k]) => k !== id)) : { ...o, [id]: v });
    return { busy: pick(ui.busy, patch.busy), errors: pick(ui.errors, patch.error), drafts: patch.draft === null ? pick(ui.drafts) : ui.drafts };
  }

  const errorOf = (got, fallback) => (isObj(got.json) && str(got.json.error) ? got.json.error : got.status ? WORDS.error : fallback);
  const okOf = got => got.status === 200 && isObj(got.json) && got.json.ok === true;

  /**
   * A line's button pressed on the phone (with the words typed for Answer or Reword): busy until the answer comes, then
   * its draft and open reply go, or it says why it was refused. A page no longer paired stops (the page asks to pair).
   * @param {{ui: object, setUi: Function, post: Function, load: Function}} page
   * @param {string} id the line's id
   * @param {string} button
   * @param {string} [text]
   * @returns {Promise<void>}
   */
  async function press(page, id, button, text) {
    page.setUi(withLine(page.ui, id, { busy: true }));
    const got = await page.post(`/api/phone/needs/${encodeURIComponent(id)}`, { button, ...(text !== undefined ? { text } : {}) });
    if (got.status === 401) return;
    const ok = okOf(got), ui = page.ui;
    page.setUi({ ...withLine(ui, id, ok ? { draft: null } : { error: errorOf(got, WORDS.unreachable) }), ...(ok && isObj(ui.open) && ui.open.id === id ? { open: null } : {}) });
    if (ok) page.load();
  }

  /**
   * Approve or Deny on an ask. Answered, its buttons stay off until the computer takes it away; refused, it says why.
   * @param {{ui: object, setUi: Function, post: Function, load: Function}} page
   * @param {string} id the ask's id
   * @param {'approve'|'deny'} answer
   * @returns {Promise<void>}
   */
  async function answerAsk(page, id, answer) {
    page.setUi(withLine(page.ui, id, { busy: true }));
    const got = await page.post(`/api/phone/asks/${encodeURIComponent(id)}`, { answer });
    if (got.status === 401) return;
    page.setUi(withLine(page.ui, id, okOf(got) ? { busy: true } : { error: errorOf(got, WORDS.unreachable) }));
    page.load();
  }

  // The keyed address the mock's start sent the ask on to, on this page's own origin and for this line, or ''.
  function keyedOf(win, id, res) {
    let u = null;
    try { u = new URL(str(res && res.url)); } catch { return ''; }
    const m = KEYED.exec(u.pathname);
    return m && u.origin === str(win.location && win.location.origin) && m[1] === encodeURIComponent(id) ? u.href : '';
  }

  /**
   * Open picture or Open PDF: a tab opens at the tap (so no blocker stops it), the page asks for the file with its own
   * cookie and is sent on to its keyed address, which needs none, and the tab goes there with no way back to this page.
   * The file is not downloaded here. A start that sends nowhere keyed, or a failed ask, closes the tab and says so.
   * @param {{win: Window, ui: object, setUi: Function}} page
   * @param {string} id the line's id
   * @returns {Promise<void>}
   */
  async function openFile(page, id) {
    const win = page.win;
    const tab = win.open('about:blank', '_blank');
    const ctrl = typeof win.AbortController === 'function' ? new win.AbortController() : null;
    let res = null;
    try {
      res = await win.fetch(`/api/phone/mock/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store', redirect: 'follow', ...(ctrl ? { signal: ctrl.signal } : {}) });
    } catch { res = null; }
    if (ctrl) ctrl.abort();
    const keyed = res && res.ok ? keyedOf(win, id, res) : '';
    if (!keyed) {
      if (tab) tab.close();
      page.setUi(withLine(page.ui, id, { error: res ? WORDS.fileClosed : WORDS.unreachable }));
      return;
    }
    page.setUi(withLine(page.ui, id, {}));
    if (!tab) { win.open(keyed, '_blank', 'noopener,noreferrer'); return; }
    try { tab.opener = null; } catch { /* a tab that will not let go of its opener still opens the file */ }
    tab.location.replace(keyed);
  }

  return Object.freeze({ needsHtml, pageHtml, pageTitle, orderOf, lineHtml, askHtml, press, answerAsk, openFile, WORDS, CHECK, PAGE });
}));
