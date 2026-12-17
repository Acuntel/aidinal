// Needs you on the phone (web/phone.js draws it in its needs part): the asks waiting for Approve first, as the
// computer's Approve window shows them (who wants what, who it goes to, and exactly what will run, escaped and never
// changed, Deny then Approve, Approve asleep for a moment after it first shows and only where the phone may approve
// it), then the lines, each with what it is, its detail, a picker's options, a note when it is answered on the
// computer, and only the buttons the phone has. See his orb and Open orb open that orb's sheet here (on Terminal for a
// key wait) and send nothing. An open reply keeps its draft; a reword starts from the line's words.
// needsHtml is pure: the same state and page give the same HTML, every word escaped and the words a model wrote put
// through the copy rules. In a page this is window.AidinalPhoneNeeds; Node loads it with require, for tests.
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
    switchAccount: 'Switch account', wait: 'Wait', suggest: 'Suggest', goAhead: 'Go ahead anyway', openOrb: 'Open orb', seeFailed: 'See what failed',
    seeThat: 'See that orb', seeHis: 'See his orb',
    answerHint: 'Type or dictate your answer', rewordHint: 'Change the words, then send them', yourAnswer: 'Your answer', yourWords: 'Your words',
    deny: 'Deny', approve: 'Approve', to: 'To', exact: 'Exactly what will run', exactScreen: 'Exactly what it will do on the screen',
    leaves: 'Nothing leaves this computer until you approve.',
    unreachable: 'Covort cannot be reached right now.', error: 'Something went wrong in Covort. Try again.',
  });
  const CHECK = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 8.6l3 3 6.2-7.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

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

  function buttonsHtml(line, off, orbs) {
    const b = list(line.buttons);
    const all = [
      opensHtml(line, orbs),
      b.includes('answer') ? button('open', line, 'answer', WORDS.answer, true) : '',
      b.includes('yes') ? button('send', line, 'yes', WORDS.yes, true, CHECK) : '',
      b.includes('switch-account') ? button('send', line, 'switch-account', WORDS.switchAccount, true) : '',
      b.includes('go-ahead') ? button('send', line, 'go-ahead', WORDS.goAhead, true) : '',
      b.includes('no') ? button('send', line, 'no', WORDS.no, false) : '',
      b.includes('suggest') ? button('send', line, 'suggest', WORDS.suggest, false) : '',
      b.includes('wait') ? button('send', line, 'wait', WORDS.wait, false) : '',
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

  /**
   * The needs part: its heading with the count, the asks, then the lines; or one sentence when nothing waits. Pure.
   * @param {object|null} s the state from /api/phone/state
   * @param {object} u what the page holds
   * @param {boolean} live online: buttons work
   * @returns {string}
   */
  function needsHtml(s, u, live) {
    if (!isObj(s)) return '';
    const ui = isObj(u) ? u : {};
    const lines = list(s.needs).filter(l => isObj(l) && str(l.id));
    const asks = list(s.asks).filter(a => isObj(a) && str(a.id));
    const total = lines.length + asks.length;
    const count = total ? ` <span class="badge num">${total}</span>` : '';
    const items = [...asks.map(a => askHtml(a, ui, live)), ...lines.map(l => lineHtml(l, ui, live, list(s.orbs)))];
    const body = total ? `<ul class="lines">${items.join('')}</ul>` : `<p class="empty">${WORDS.none}</p>`;
    return `<section class="needs" aria-labelledby="needs-h"><h2 id="needs-h" class="label">${WORDS.needs}${count}</h2>${body}</section>`;
  }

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

  return Object.freeze({ needsHtml, lineHtml, askHtml, press, answerAsk, WORDS, CHECK });
}));
