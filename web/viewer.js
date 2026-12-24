// The viewer window and the orb's account menu, drawn from data. render(state) gives the viewer's inside for a helper
// (its Plain words through web/plain.js, a read-only Terminal tab, its state chip, how long it ran, what it touches and
// Stop), a teammate's orb at rest (its name, and its owner's name in their colour), and a teammate's orb card in Plain
// only, with its owner's name, Suggest and Start mine, or the Suggest box. accountPill, accountMenu and usageLines draw
// the orb's account from the orb.accounts and orb.usage answers and draw nothing when those doors are absent (orb.html
// wires them through web/orb-account.js); livePanel draws the orb as the Live on screen panel.
// The pages' own small pieces live here too, so the pages keep only their wiring: when the read-only Terminal reads
// again (termNext), which control takes the keyboard back after a redraw (focusSelector), the account doors' answers
// (accountAnswers), the account menu shown and hidden and its keys (menuShow, menuKey, menuMove), what a switch of
// account says (switchSaid), the Live panel's words changed in place (liveText, liveWords), what waits unsent in Claude
// Code's prompt (promptAfter, promptTold), and a small drop of glass on its own canvas (smallGlass, given lib/water.js).
// These act only on what they are given and never reach for the page or the clock, so tests run all of it under Node;
// everything shown is escaped, and only a #rrggbb colour reaches a style.
// In a page this is window.AidinalViewerPage (it uses window.AidinalPlainPage and window.AidinalPlainFeed, so
// /web/plain.js and /web/plain-feed.js load first). A teammate's card shows the Plain feed made from the orb's public
// view (web/plain-feed.js fromStatus): its steps, plan, helpers and question, never the words its owner typed.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const fromPage = (name, file) => (root && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const plain = fromPage('AidinalPlainPage', './plain.js'), feed = fromPage('AidinalPlainFeed', './plain-feed.js');
  if (!plain || !feed) throw new Error('The viewer needs /web/plain.js and /web/plain-feed.js, so load them first.');
  const api = build(plain, feed);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalViewerPage = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(plain, feed) {
  'use strict';

  const { esc } = plain;
  const HEX = /^#[0-9a-f]{6}$/i;
  const NO_COLOR = '#9fb4ac';
  const DONE_SHOWN = 8;
  const KIND_TITLE = Object.freeze({ agent: 'Agent', shell: 'Shell', workflow: 'Workflow', monitor: 'Monitor' });
  const STATE_WORD = Object.freeze({ running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' });
  const ORB_WORD = Object.freeze({ working: 'working', done: 'done', question: 'has a question', keys: 'needs', failed: 'stopped', idle: 'idle' });
  const OFFER = Object.freeze({ workflow: 'Stop its workflow', agent: 'Stop its agent' });
  const WORDS = Object.freeze({
    close: 'Close this window', readOnly: 'Read only. Nothing typed here reaches it.', stop: 'Stop', done: 'Done',
    stopOrb: 'Stop the whole orb', stopOrbYes: 'Stop the orb', keep: 'Keep it running', resume: 'Resume', viewOnly: 'View only',
    suggest: 'Suggest a change', startMine: 'Start my own from this', what: 'What should change', sentHere: 'Sent from here',
    finished: 'It has finished, so there is nothing to stop.', liveOn: 'Live on screen', liveDoing: 'It is working on the screen.',
    liveWaiting: 'Waiting for your Approve in Needs you.',             // two lines at most: the main orb's and the phone's
    yours: 'Yours', pooled: 'Pooled', onIt: 'This orb is on it.', switchTo: 'Switch account', limits: 'Limits', sending: 'Sending…',
    nothingYet: 'Nothing to show yet.',
  });
  const SWITCHED = Object.freeze({ same: 'This orb is already on that account.', set: 'This orb uses that account the next time Claude Code starts.',
    resumed: 'The orb is starting again on that account, on the same chat.', fresh: 'The orb is starting again on that account, on a new chat.',
    refused: 'The orb could not start again on that account. Try again in a moment.', failed: 'The account could not be switched. Try again in a moment.' });
  // The read-only Terminal's pace: its beat, a read capped at once, a failed read tried again later each time up to a
  // cap, and the few reads after a helper ends, since its output can land just after its status says done.
  const TERM = Object.freeze({ beatMs: 1000, moreMs: 50, retryMs: 1000, retryMostMs: 16000, lastReads: 3 });
  const SAFE_NAME = /^[A-Za-z0-9_:.-]{1,128}$/;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const DAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const colorOf = c => (HEX.test(str(c)) ? c : NO_COLOR);
  // A small dot is always a person, in their own colour.
  const dot = c => `<span class="dot" style="background:${colorOf(c)}" aria-hidden="true"></span>`;
  const colorFor = (people, id) => { const p = list(people).find(x => isObj(x) && x.id === id); return p ? colorOf(p.color) : NO_COLOR; };
  // A teammate's orb carries its owner's name in their own colour, a small chip beside its title (Sam, 2026-12-11).
  const owner = (name, c) => `<span class="owner" style="--who:${colorOf(c)}">${esc(name)}</span>`;
  // An orb's name, else its model's with the number its own computer gave it ("Opus 2"), else its model's.
  const nameOf = (orb, model) => str(orb.name) || (model && Number.isInteger(orb.number) && orb.number > 0 ? `${model} ${orb.number}` : model);
  // The state chip a page gives a helper's head row (lib/open-glass.js), drawn only for a tone it knows.
  const CHIP_TONES = new Set(['working', 'needs', 'failed']);
  const chipHtml = c => (isObj(c) && str(c.word) && CHIP_TONES.has(c.tone) ? `<span class="state-chip ${c.tone}">${esc(c.word)}</span>` : '');
  const count = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const withCommas = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const minutesWord = n => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
  const sentence = t => { const s = str(t).trim(); return !s ? '' : /[.?]$/.test(s) ? s : `${s}.`; };
  const button = (act, label, extra = '') => `<button type="button" data-act="${act}"${extra}>${esc(label)}</button>`;

  // ---------- a helper ----------

  function tabs(tab) {
    const on = tab === 'terminal' ? 'terminal' : 'plain';
    const one = (id, label, title) => `<button type="button" role="tab" id="${id}" aria-selected="${String(on === label.toLowerCase())}" title="${esc(title)}">${label}</button>`;
    return `<div class="views" role="tablist" aria-label="What the viewer shows">${one('vPlain', 'Plain', 'What it is doing, in plain words')}${one('vTerm', 'Terminal', 'What it wrote, read only')}</div>`;
  }

  function satMeta(v) {
    const kind = KIND_TITLE[v.kindWord] || KIND_TITLE.agent;
    const parts = [kind, STATE_WORD[v.state] || 'done', count(v.minutes) ? minutesWord(count(v.minutes)) : 'under a minute'];
    return parts.join(' · ');
  }

  function stopOffers(offer) {
    return list(offer).filter(isObj).map(o => {
      if (o.kind === 'orb') return button('stop-orb', WORDS.stopOrb);
      if (o.kind === 'resume') return button('resume', WORDS.resume, ' class="primary"');
      return OFFER[o.kind] ? button('stop-other', OFFER[o.kind], ` data-id="${esc(o.id)}"`) : '';
    }).join('');
  }

  // What Stop answered, in a sheet over Plain: the whole orb's question, why it cannot and what can be stopped instead,
  // or what it did, with Resume after the whole orb stopped.
  function stopSheet(s) {
    const sheet = (cls, text, acts) => `<div class="sheet" role="alertdialog" aria-label="${esc(WORDS.stop)}"><p class="${cls}">${esc(text)}</p><div class="acts">${acts}</div></div>`;
    if (str(s.ask)) return sheet('ask', s.ask, button('stop-orb-yes', WORDS.stopOrbYes, ' class="danger"') + button('stop-cancel', WORDS.keep));
    const offers = stopOffers(s.offer);
    if (str(s.why)) return sheet('why needs', s.why, offers + button('stop-cancel', offers ? WORDS.keep : WORDS.done));
    return sheet('why', s.said, offers + button('stop-cancel', WORDS.done));
  }

  // Stop as it stands under the face: the button and what it will do, or that there is nothing left to stop.
  function stopHtml(v, stop) {
    const s = isObj(stop) && (str(stop.ask) || str(stop.why) || str(stop.said)) ? stop : null;
    if (!v.running) return `${s ? stopSheet(s) : ''}<p class="stopsay">${esc(WORDS.finished)}</p>`;
    const preview = isObj(v.stop) ? str(v.stop.say) : '';
    return `${s ? stopSheet(s) : ''}<div class="stoprow">${button('stop', WORDS.stop, ' class="danger"')}</div>${preview ? `<p class="stopsay">${esc(preview)}</p>` : ''}`;
  }

  // A file by the words of its name ("estimates/price-book.ts" is "price book"), or '' when its name is not plain words:
  // a helper's Plain shows no path and no code.
  function fileWords(file) {
    const stem = String(file).split(/[\\/]+/).filter(Boolean).pop() || '';
    const words = stem.replace(/\.[A-Za-z0-9]{1,8}$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s._-]+/).filter(Boolean).map(w => w.toLowerCase());
    return words.length && words.length <= 4 && words.every(w => /^[a-z]+$/.test(w)) ? words.join(' ') : '';
  }

  const listed = parts => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

  function touchLine(touching) {
    if (!touching.length) return '';
    const names = [...new Set(touching.map(fileWords).filter(Boolean))].slice(0, 3), more = touching.length - names.length;
    const parts = names.length ? [...names, ...(more ? [`${more} more`] : [])] : [`${touching.length} file${touching.length === 1 ? '' : 's'}`];
    return `<p class="touch">Touching ${esc(listed(parts))}.</p>`;
  }

  // A helper's Plain face, as web/plain.js draws an orb's: the step, what it was asked as the heading, what it has done.
  function satPlain(v, doneShown) {
    const view = { step: v.step, heading: str(v.heading) || str(v.label), say: '', tone: v.running ? 'working' : 'idle', options: [], counts: '', done: list(v.done) };
    return plain.render({ view, doneShown: Number.isFinite(doneShown) ? doneShown : DONE_SHOWN });
  }

  function satHtml(s) {
    const v = isObj(s.sat) ? s.sat : {};
    if (str(v.error)) return `<div class="gone"><p class="why">${esc(v.error)}</p>${button('close', WORDS.close)}</div>`;
    const kind = KIND_TITLE[v.kindWord] || KIND_TITLE.agent, orb = isObj(v.orb) ? v.orb : {}, touching = list(v.touching).filter(x => typeof x === 'string' && x);
    const terminal = s.tab === 'terminal';
    return [
      `<header class="cap"><b class="name">${esc(kind)}</b><span class="end">${chipHtml(s.chip)}`,
      `<button type="button" class="rnd" data-act="close" aria-label="${esc(WORDS.close)}" title="${esc(WORDS.close)}">✕</button></span></header>`,
      tabs(s.tab),
      terminal ? `<p class="ro">${esc(WORDS.readOnly)}</p>` : `<div class="plain" id="plain">${satPlain(v, s.doneShown)}${touchLine(touching)}</div>`,
      `<p class="meta num${v.running ? ' run' : ''}">${esc(satMeta(v))}</p>`,
      `<p class="from">${esc([str(orb.name), str(orb.model)].filter(Boolean).join(' · '))}</p>`,
      stopHtml(v, s.stop),
    ].join('');
  }

  // ---------- a teammate's orb ----------

  function stateWord(orb, person) {
    const st = str(orb.state);
    if (st === 'keys' || st === 'question') return `needs ${str(person.name) || 'its owner'}`;
    return ORB_WORD[st] || 'idle';
  }

  // The light of a teammate's orb's line, as on your own orbs: mint while it works, orange when it needs its owner.
  const toneOf = orb => (orb.state === 'working' ? 'working' : ['question', 'keys', 'failed'].includes(orb.state) ? 'needs' : '');

  function peerTag(s) {
    const person = isObj(s.person) ? s.person : {}, orb = isObj(s.orb) ? s.orb : {}, model = isObj(orb.model) ? str(orb.model.name) : '';
    const line = [model, stateWord(orb, person)].filter(Boolean).join(' · '), tone = toneOf(orb), who = str(person.name);
    const name = nameOf(orb, model), whose = who ? `${who}'s orb` : 'A teammate\'s orb';
    const full = [name, whose, line].filter(Boolean).map(x => x.replace(/[.\s]+$/, '') + '.').join(' ');
    return `<div class="tag"><span title="${esc(full)}"><span class="tline"><b>${esc(name)}</b>${owner(who || 'Its owner', person.color)}</span>`
      + `<small${tone ? ` class="${tone}"` : ''}>${esc(line)}</small></span></div>`;
  }

  // The card's Plain: the feed made from the orb's public view, its owner's words never in it.
  const cardFeed = orb => `<div class="fd-card" id="cardFeed">${feed.render({ items: feed.fromStatus(orb), mine: false, empty: WORDS.nothingYet })}</div>`;

  function cardHtml(s) {
    const person = isObj(s.person) ? s.person : {}, orb = isObj(s.orb) ? s.orb : {};
    const model = isObj(orb.model) ? str(orb.model.name) : '', mins = count(orb.minutes), name = str(person.name) || 'Its owner';
    return [
      `<article class="card"><header class="who">${owner(name, person.color)}<span class="lock">${esc(WORDS.viewOnly)}</span>`,
      `<button type="button" class="rnd" data-act="close" aria-label="${esc(WORDS.close)}" title="${esc(WORDS.close)}">✕</button></header>`,
      `<h2 class="title">${esc(nameOf(orb, model))}</h2>`,
      `<p class="meta num">${esc([model, stateWord(orb, person), mins ? `${mins} min` : ''].filter(Boolean).join(' · '))}</p>`,
      cardFeed(orb),
      `<div class="acts">${button('suggest', WORDS.suggest, ' class="primary"')}${button('start-mine', WORDS.startMine)}</div>`,
      str(s.said) ? `<p class="said">${esc(s.said)}</p>` : '', str(s.why) ? `<p class="said needs">${esc(s.why)}</p>` : '',
      `<p class="foot">You can look and suggest. Only ${esc(name)} types into this orb.</p></article>`,
    ].join('');
  }

  // A moment in the words the windows use: 7:50 AM, or with short, 6 AM on the hour.
  function clock(at, short = false) {
    const d = new Date(count(at));
    const h = d.getHours(), m = d.getMinutes();
    return `${h % 12 || 12}${short && !m ? '' : `:${String(m).padStart(2, '0')}`} ${h < 12 ? 'AM' : 'PM'}`;
  }

  // The orb in the Suggest box is a small drop of its own glass (the page draws #miniGlass); a dot would be a person.
  // While a suggestion is on its way the box holds its words and Send waits, so nothing is sent twice or lost.
  function suggestHtml(s) {
    const person = isObj(s.person) ? s.person : {}, orb = isObj(s.orb) ? s.orb : {}, box = s.suggest, name = str(person.name) || 'its owner';
    const model = isObj(orb.model) ? str(orb.model.name) : '', me = isObj(s.me) && str(s.me.name) ? s.me.name : 'you';
    const sent = list(s.sent).filter(x => isObj(x) && str(x.text)).slice(0, 5), sending = box.sending === true;
    return [
      `<article class="card suggest"><header class="top"><h2>${esc(`Suggest to ${name}`)}</h2>`,
      `<button type="button" class="rnd" data-act="suggest-close" aria-label="${esc(WORDS.close)}" title="${esc(WORDS.close)}">✕</button></header>`,
      `<p class="orbline"><canvas class="mini" id="miniGlass" aria-hidden="true"></canvas><b>${esc(nameOf(orb, model))}</b>${esc([model, stateWord(orb, person)].filter(Boolean).map(x => ` · ${x}`).join(''))}</p>`,
      `<label class="lab" for="words">${esc(WORDS.what)}</label><textarea class="words" id="words" rows="3"${sending ? ' readonly' : ''}>${esc(str(box.text))}</textarea>`,
      `<div class="acts">${str(s.hint) ? `<span class="hint">${esc(s.hint)}</span>` : ''}${button('send', sending ? WORDS.sending : `Send to ${name}`, sending ? ' class="primary" disabled' : ' class="primary"')}</div>`,
      str(box.why) ? `<p class="said needs">${esc(box.why)}</p>` : '', str(box.said) ? `<p class="said">${esc(box.said)}</p>` : '',
      `<p class="foot">${esc(`${name} sees it as From ${me} and says yes or no. Nothing changes in the orb until then.`)}</p>`,
      sent.length ? `<section class="sent"><h3>${esc(WORDS.sentHere)}</h3><ul>${sent.map(x => `<li><span>${esc(x.text)}</span><span class="num">${esc(clock(x.at))}</span></li>`).join('')}</ul></section>` : '',
      '</article>',
    ].join('');
  }

  /**
   * The viewer's inside.
   * @param {{as: 'sat'|'peer'|'card', sat?: object, tab?: string, stop?: object, doneShown?: number, person?: object,
   *   orb?: object, view?: object, sent?: object[], suggest?: {open: boolean, text: string, why: string, said: string},
   *   gone?: boolean, say?: string, said?: string, why?: string, hint?: string, color?: string}} state sat is the sat.view
   *   answer; person, orb, view and sent the peer.state answer
   * @returns {string}
   */
  function render(state) {
    const s = isObj(state) ? state : {};
    if (s.gone === true) return `<div class="gone"><p class="why">${esc(str(s.say))}</p>${button('close', WORDS.close)}</div>`;
    if (s.as === 'sat') return satHtml(s);
    if (s.as === 'peer') return peerTag(s);
    if (s.as === 'card') return isObj(s.suggest) && s.suggest.open === true ? suggestHtml(s) : cardHtml(s);
    return '';
  }

  // ---------- the orb's account ----------

  const itemsOf = accounts => (isObj(accounts) && !accounts.error && Array.isArray(accounts.items) ? accounts.items.filter(i => isObj(i) && str(i.id) && str(i.label)) : []);
  const usageOk = usage => isObj(usage) && !usage.error;
  // The week of the account the usage is for, and only that account's.
  const weekOf = (item, usage) => (usageOk(usage) && isObj(usage.week) && isObj(usage.account) && usage.account.id === item.id ? usage.week : null);
  function leftFor(item, usage) {
    const week = weekOf(item, usage), used = week ? Number(week.used) : NaN;
    return Number.isFinite(used) ? `${Math.max(0, Math.min(100, Math.round(100 - used * 100)))}% left` : '';
  }
  function resetsFor(item, usage) {
    const week = weekOf(item, usage), at = week ? Number(week.resets) : 0;
    return Number.isFinite(at) && at > 0 ? `Resets ${DAYS[new Date(at).getDay()]} ${clock(at, true)}.` : '';
  }

  const orbUsed = usage => (isObj(usage.orb) && count(usage.orb.tokens) ? `This orb has used ${withCommas(count(usage.orb.tokens))} tokens.` : '');

  // Each line of an orb.usage answer: each limit window of the account, the orb's own model's line (every model's when
  // the answer names no orb), and what this orb used.
  function usageList(usage) {
    if (!usageOk(usage)) return [];
    const own = isObj(usage.orb) ? str(usage.orb.model) : '';   // the orb's own model's line, when the answer names it
    return [
      ...list(usage.windows).filter(isObj).map(w => str(w.say)),
      ...list(usage.models).filter(m => isObj(m) && (!own || m.model === own)).map(m => (str(m.say) ? `${str(m.name) || str(m.model)}: ${m.say}` : '')),
      orbUsed(usage),
    ].filter(Boolean);
  }

  /**
   * The usage lines of an orb.usage answer: each limit window of the account, the orb's own model's line (every model's
   * when the answer names no orb), and what this orb used. Nothing when the answer is absent or has no account.
   * @param {object|null} usage
   * @returns {string}
   */
  function usageLines(usage) {
    const lines = usageList(usage);
    return lines.length ? `<ul class="uselines">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '';
  }

  // The menu's foot: one line, what this orb used (or the first limit when that is not known), with every other line
  // behind Limits, each window on its own line, so the accounts above always have their room.
  function usageFoot(usage, open) {
    const lines = usageList(usage);
    if (!lines.length) return '';
    const sum = orbUsed(usage) || lines[0], rest = lines.filter(l => l !== sum), shown = open === true;
    const more = `<button type="button" class="usemore" data-act="limits" aria-expanded="${String(shown)}" aria-controls="uselines">${esc(WORDS.limits)}</button>`;
    const listed = `<ul class="uselines" id="uselines"${shown ? '' : ' hidden'}>${rest.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`;
    return `<div class="usehead"><p class="usesum num">${esc(sum)}</p>${rest.length ? more : ''}</div>${rest.length ? listed : ''}`;
  }

  // One account: its name, its tag (a teammate's pooled one with its owner's dot), what is left of its week, and a line
  // under it: that this orb is on it and when its week starts again, or what it needs before it works here.
  function itemHtml(item, s) {
    const on = item.id === str(s.accounts.current), left = leftFor(item, s.usage);
    const say = on ? [WORDS.onIt, resetsFor(item, s.usage)].filter(Boolean).join(' ') : str(item.say);
    const chip = `${item.group === 'pooled' ? dot(colorFor(s.people, item.owner)) : ''}${esc(str(item.tag))}`;
    return `<button type="button" class="acitem" role="menuitemradio" data-account="${esc(item.id)}" aria-checked="${String(on)}"${item.on === false && !on ? ' disabled' : ''}>`
      + `<span class="tick" aria-hidden="true"></span><span class="aname">${esc(item.label)}</span><span class="chip">${chip}</span>`
      + `${left ? `<span class="left num">${esc(left)}</span>` : ''}${say ? `<span class="asay">${esc(say)}</span>` : ''}</button>`;
  }

  /**
   * The account menu: your accounts, then the pooled ones, the one in use ticked, then a usage line with the limits
   * behind Limits (open when limits is true). What a switch said goes in the orb's own line, never here, so the
   * accounts always keep their room.
   * @param {{accounts: object, usage?: object, people?: object[], limits?: boolean}} state the orb.accounts, orb.usage
   *   and people.colors answers
   * @returns {string} '' when there is no account to show
   */
  function accountMenu(state) {
    const s = isObj(state) ? state : {}, items = itemsOf(s.accounts);
    if (!items.length) return '';
    const group = (key, title) => { const g = items.filter(i => (key === 'pooled' ? i.group === 'pooled' : i.group !== 'pooled')); return g.length ? `<h4>${esc(title)}</h4>${g.map(i => itemHtml(i, s)).join('')}` : ''; };
    const foot = usageFoot(s.usage, s.limits);
    return `<div class="acmenu" role="menu" aria-label="${esc(WORDS.switchTo)}"><div class="aclist">${group('yours', WORDS.yours)}${group('pooled', WORDS.pooled)}</div>`
      + `${foot ? `<div class="acfoot">${foot}</div>` : ''}</div>`;
  }

  /**
   * The pill under the orb's meter: its owner's dot, the account it is on, its tag, and how much of its week is left.
   * @param {{accounts: object, usage?: object, people?: object[]}} state
   * @returns {string} '' when there is no account to show
   */
  function accountPill(state) {
    const s = isObj(state) ? state : {}, items = itemsOf(s.accounts);
    const item = items.find(i => i.id === str(s.accounts && s.accounts.current));
    if (!item) return '';
    const left = leftFor(item, s.usage);
    return `${dot(colorFor(s.people, item.owner))}<span class="aname">${esc(item.label)}</span><span class="chip">${esc(str(item.tag))}</span>`
      + `${left ? `<span class="left num">${esc(left)}</span>` : ''}<span class="chev" aria-hidden="true"></span>`;
  }

  /**
   * The Live panel's changing words as text, for the page to set without drawing the panel again: its name and what it
   * is doing, or that its Approve waits for the person.
   * @param {{name?: string, model?: string, doing?: string, waiting?: boolean}} state
   * @returns {{name: string, doing: string}}
   */
  function liveText(state) {
    const s = isObj(state) ? state : {};
    return { name: str(s.name) || str(s.model), doing: s.waiting === true ? WORDS.liveWaiting : sentence(s.doing) || WORDS.liveDoing };
  }

  /**
   * Changes the Live panel's name and what it is doing in place, only where they changed, so the panel and its Stop stay
   * as they are under a press.
   * @param {{querySelector: Function}} panel the panel's element
   * @param {{name?: string, model?: string, doing?: string}} state
   * @returns {void}
   */
  function liveWords(panel, state) {
    const t = liveText(state);
    for (const [sel, text] of [['.lname', t.name], ['.ldoing', t.doing]]) {
      const el = panel.querySelector(sel);
      if (el && el.textContent !== text) el.textContent = text;
    }
  }

  /**
   * The orb as the Live on screen panel: its name, Live on screen with its model, what it is doing, and Stop.
   * @param {{name?: string, model?: string, doing?: string}} state
   * @returns {string}
   */
  function livePanel(state) {
    const s = isObj(state) ? state : {}, t = liveText(s);
    return `<canvas class="lglass" id="liveGlass" aria-hidden="true"></canvas><div class="ltext"><b class="lname">${esc(t.name)}</b>`
      + `<span class="lmeta num">${esc([WORDS.liveOn, str(s.model)].filter(Boolean).join(' · '))}</span><span class="ldoing">${esc(t.doing)}</span></div>`
      + `<button type="button" class="lstop" data-act="live-stop" title="Press Esc in this orb, which stops its turn">${esc(WORDS.stop)}</button>`;
  }

  // ---------- the pages' own small answers ----------

  /**
   * When the read-only Terminal reads again: at once after a read that was capped, on its beat while the helper is live
   * or running and for a few reads after it ends, and after a read that failed, later each time, while the helper runs
   * or for a few tries when its last answer was live.
   * @param {{failed?: boolean, more?: boolean, live?: boolean, running?: boolean, fails?: number, quiet?: number}} r
   *   quiet counts the reads since the helper stopped running that brought nothing
   * @returns {number} ms until the next read, or -1 for none
   */
  function termNext(r) {
    const s = isObj(r) ? r : {}, fails = count(s.fails);
    if (s.failed === true) {
      const again = s.running === true || (s.live === true && fails <= TERM.lastReads);
      return again ? Math.min(TERM.retryMostMs, TERM.retryMs * 2 ** Math.max(0, fails - 1)) : -1;
    }
    if (s.more === true) return TERM.moreMs;
    return s.live === true || s.running === true || count(s.quiet) <= TERM.lastReads ? TERM.beatMs : -1;
  }

  /**
   * The control to give the keyboard back to once a face is drawn again: by its id, else by its data-act (and data-id).
   * A name a selector cannot hold safely gives ''.
   * @param {{id?: string, act?: string, dataId?: string}} el
   * @returns {string} a CSS selector, or ''
   */
  function focusSelector(el) {
    const e = isObj(el) ? el : {}, id = str(e.id), act = str(e.act), dataId = str(e.dataId);
    if (id) return SAFE_NAME.test(id) ? `[id="${id}"]` : '';
    if (!act || !SAFE_NAME.test(act) || (dataId && !SAFE_NAME.test(dataId))) return '';
    return `[data-act="${act}"]${dataId ? `[data-id="${dataId}"]` : ''}`;
  }

  /**
   * Where Up or Down goes in a menu of size items from the one at index at (-1 for none), round and round.
   * @param {string} key
   * @param {number} size
   * @param {number} at
   * @returns {number} the index to go to, or -1 for a key a menu does not move on
   */
  function menuMove(key, size, at) {
    if ((key !== 'ArrowDown' && key !== 'ArrowUp') || !(size > 0)) return -1;
    const down = key === 'ArrowDown';
    if (!(at >= 0 && at < size)) return down ? 0 : size - 1;
    return (at + (down ? 1 : size - 1)) % size;
  }

  /**
   * What an orb.switchAccount answer says to the person.
   * @param {object|null} a the answer
   * @returns {string}
   */
  function switchSaid(a) {
    if (!isObj(a)) return SWITCHED.failed;
    if (str(a.error)) return a.error;
    return a.ok === true ? SWITCHED[a.did] || '' : str(a.say) || SWITCHED.failed;
  }

  /**
   * The account doors' answers for the orb's pill and menu: orb.accounts and orb.usage (null for a door that refused or
   * is not there), and each person's dot colour from people.colors (without it, at least this person's own).
   * @param {Function} call the page's door call, name => a promise of the answer or null
   * @param {{id: string, name: string, color: string}|null} me
   * @returns {Promise<{accounts: object|null, usage: object|null, people: object[]}>}
   */
  async function accountAnswers(call, me) {
    const [accounts, usage, people] = await Promise.all(['orb.accounts', 'orb.usage', 'people.colors'].map(name => call(name)));
    const ok = a => (isObj(a) && !a.error ? a : null), known = ok(people);
    return { accounts: ok(accounts), usage: ok(usage), people: known && Array.isArray(known.people) ? known.people : me ? [me] : [] };
  }

  /**
   * Shows the account menu in its box with the keyboard on the ticked account (or the first), or hides the box when html
   * is ''; the pill that opens it says which.
   * @param {{innerHTML: string, hidden: boolean, querySelector: Function}} wrap the menu's box
   * @param {{setAttribute: Function}} pill
   * @param {string} html accountMenu's answer, or '' to close it
   * @returns {boolean} whether it is open
   */
  function menuShow(wrap, pill, html) {
    const open = Boolean(html);
    if (open) wrap.innerHTML = html;
    wrap.hidden = !open;
    pill.setAttribute('aria-expanded', String(open));
    const on = open ? wrap.querySelector('[aria-checked="true"]') || wrap.querySelector('.acitem') : null;
    if (on) on.focus();
    return open;
  }

  /**
   * A key in the open account menu: Escape is 'close', for the page to close it (and it goes no further, so the orb's
   * own keys never see it); Up and Down move the keyboard between the accounts that can be picked, round and round.
   * @param {{key: string, preventDefault: Function, stopPropagation: Function}} e
   * @param {{querySelectorAll: Function}} wrap the menu's box
   * @param {object} active what has the keyboard now
   * @returns {''|'close'|'moved'}
   */
  function menuKey(e, wrap, active) {
    if (e.key === 'Escape') { e.stopPropagation(); return 'close'; }
    const items = [...wrap.querySelectorAll('.acitem:not(:disabled)')], to = menuMove(e.key, items.length, items.indexOf(active));
    if (to < 0) return '';
    e.preventDefault();
    items[to].focus();
    return 'moved';
  }

  // ---------- what waits unsent in Claude Code's prompt, as the orb's page can tell ----------

  // An escape sequence leaves the prompt as it is (a cursor move, a mode switched, or the terminal answering a query)
  // unless it can put words in or take them out; so does a single control key not named here.
  const PROMPT_ADDS = /^(?:\x1b\[200~|\x1b(?:\[[\d;]*|O)[AB]$|\x1bv$|[\x07\x0e\x10\x12\x16\x19\x1f]$)/;   // paste; Up, Down; Alt+V; Ctrl+G N P R V Y _
  const PROMPT_TAKES = /^(?:\x1b\[3(?:;\d+)?~|\x1b[\x7f\x08d]|[\x04\x09\x0b\x13\x15\x17])$/;          // Delete; Alt+Backspace, D; Ctrl+D, Tab, K S U W
  const PROMPT_KEYS = /^[^\x00-\x07\x09\x0b\x0c\x0e-\x1f]+$/;                                            // words, Enter (CR), LF and Backspace (DEL, BS)
  const EMPTY_PROMPT = Object.freeze({ n: 0, exact: true, last: '' });
  const onMenu = s => isObj(s) && (s.waiting === 'keys' || (s.waiting === 'question' && list(s.options).length > 0));
  const promptOf = (p, sent) => Object.freeze({ n: p.n, exact: p.exact, last: p.last, unsent: p.n > 0 || !p.exact, sent });

  // Typed words counted one key at a time, as a phone typed straight into sends several in one post (a predictive fix
  // goes as Backspaces, then letters). Backspace takes one off while the count is known. Enter sends the prompt, unless
  // the line ends in a backslash, which makes it a new line.
  function typedInto(p, text) {
    let next = p, sent = false;
    for (const ch of text) {
      if (ch === '\x7f' || ch === '\x08') next = next.exact ? { ...next, n: Math.max(0, next.n - 1), last: '' } : next;
      else if (ch !== '\r') next = { ...next, n: next.n + 1, last: ch };
      else if (next.exact && next.last === '\\') next = { ...next, last: '\n' };
      else { next = EMPTY_PROMPT; sent = true; }
    }
    return promptOf(next, sent);
  }

  /**
   * What waits unsent in Claude Code's prompt, as far as the orb's page can tell, after one more thing goes there: the
   * bytes of a key, a paste or dictated words, or {clear: true} when the page cleared it (two quick slashes). Typed
   * words are counted, so erasing them all empties it again (letters, Backspaces and Enter that come in one post are
   * counted key by key); a paste, a picture, an earlier prompt or a post that mixes in another control key are not, so
   * only sending or clearing empties it. Enter sends it and Ctrl+C clears it. While Claude Code waits on a menu or a picker,
   * keys answer that, and the prompt stays as it was.
   * @param {{n: number, exact: boolean, last: string}|null} was the last answer, or null for an empty prompt
   * @param {string|{clear: true}} input
   * @param {{waiting?: string, options?: string[]}|null} status the orb's status
   * @returns {{n: number, exact: boolean, last: string, unsent: boolean, sent: boolean}} sent: this sent or cleared it
   */
  function promptAfter(was, input, status) {
    const w = isObj(was) ? was : {}, p = { n: count(w.n), exact: w.exact !== false, last: str(w.last) };
    const d = isObj(input) && input.clear === true ? input : str(input);
    if (!d || onMenu(status)) return promptOf(p, false);
    if (isObj(d) || d === '\x03') return promptOf(EMPTY_PROMPT, true);
    if (d === '\x1b\r') return promptOf({ ...p, n: p.n + 1, last: '\n' }, false);   // Alt+Enter: a new line
    if (PROMPT_KEYS.test(d)) return typedInto(p, d);
    const empty = p.n === 0 && p.exact, mixed = d.length > 1 && d[0] !== '\x1b';
    return promptOf(mixed || PROMPT_ADDS.test(d) || (!empty && PROMPT_TAKES.test(d)) ? { ...p, exact: false, last: '' } : p, false);
  }

  /**
   * promptAfter's next answer, told through tell({unsent, sent}) when the viewer part should hear it: whether words wait
   * there changed, or they were sent or cleared. input null is a start or an end of Claude Code, which empties it.
   * @param {object|null} was
   * @param {string|{clear: true}|null} input
   * @param {object|null} status
   * @param {Function} tell
   * @returns {object} the new answer
   */
  function promptTold(was, input, status, tell) {
    const before = promptAfter(was, '', null), next = input === null ? promptAfter(null, '', null) : promptAfter(was, input, status);
    if ((next.unsent !== before.unsent || next.sent) && typeof tell === 'function') tell({ unsent: next.unsent, sent: next.sent });
    return next;
  }

  /**
   * A small drop of glass on its own canvas, as the Live panel and the Suggest box draw one: the canvas sized to hold the
   * drop and its light, the water, then the state's light. water is lib/water.js (window.AidinalWater).
   * @param {object} water
   * @param {{style: object, getContext: Function}|null} canvas
   * @param {object} body the drop's water body
   * @param {{diameter: number, gap: number, blur: number, width?: number, glow?: string, color?: string|number[], phase?: number,
   *   index?: number, paused?: boolean, angles?: object[], dpr?: number}} o
   * @returns {boolean} whether it drew
   */
  function smallGlass(water, canvas, body, o) {
    if (!isObj(water) || !canvas || typeof canvas.getContext !== 'function') return false;
    const extent = 1 + (o.gap + 2.2 * o.blur) / (o.diameter / 2), g = canvas.getContext('2d'), opts = { ...o, extent };
    const size = `${(o.diameter * extent).toFixed(1)}px`;
    if (canvas.style.width !== size) canvas.style.width = canvas.style.height = size;   // drawn every frame; the box changes only with its size
    const points = water.drawWater(g, body, opts);
    if (str(o.glow)) water.drawGlow(g, body, o.glow, { ...opts, points });
    return true;
  }

  return Object.freeze({ render, accountMenu, accountPill, usageLines, livePanel, liveText, liveWords, termNext, focusSelector, menuMove, menuShow, menuKey,
    switchSaid, accountAnswers, promptAfter, promptTold, smallGlass, esc, colorOf, WORDS });
}));
