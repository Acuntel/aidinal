// The viewer window and the orb's account menu, drawn from data. render(state) gives the viewer's inside for a helper
// (its Plain words through web/plain.js, a read-only Terminal tab, how long it ran, what it touches and Stop), a
// teammate's orb at rest (its name and its owner's dot), and a teammate's orb card in Plain only, with Suggest and Start
// mine, or the Suggest box. accountPill, accountMenu and usageLines draw the orb's account from the orb.accounts and
// orb.usage answers and draw nothing when those doors are absent; livePanel draws the orb as the Live on screen panel.
// Nothing here reads the page or the clock, so tests run it under Node; everything shown is escaped, and only a #rrggbb
// colour reaches a style. In a page this is window.AidinalViewerPage (it uses window.AidinalPlainPage, so /web/plain.js
// loads first).
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const fromPage = root && typeof root.AidinalPlainPage === 'object' ? root.AidinalPlainPage : null;
  const plain = fromPage || (hasModule && typeof require === 'function' ? require('./plain.js') : null);
  if (!plain) throw new Error('The viewer needs /web/plain.js, so load it first.');
  const api = build(plain);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalViewerPage = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(plain) {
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
    yours: 'Yours', pooled: 'Pooled', onIt: 'This orb is on it.', switchTo: 'Switch account',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const DAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const colorOf = c => (HEX.test(str(c)) ? c : NO_COLOR);
  // A small dot is always a person, in their own colour.
  const dot = c => `<span class="dot" style="background:${colorOf(c)}" aria-hidden="true"></span>`;
  const colorFor = (people, id) => { const p = list(people).find(x => isObj(x) && x.id === id); return p ? colorOf(p.color) : NO_COLOR; };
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

  function touchLine(touching) {
    if (!touching.length) return '';
    const more = touching.length > 3 ? ` and ${touching.length - 3} more` : '';
    return `<p class="touch">Touching ${esc(touching.slice(0, 3).join(', '))}${more}.</p>`;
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
      `<header class="cap"><b class="name">${esc(kind)}</b><button type="button" class="rnd" data-act="close" aria-label="${esc(WORDS.close)}" title="${esc(WORDS.close)}">✕</button></header>`,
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
    const line = [str(person.name), model, stateWord(orb, person)].filter(Boolean).join(' · '), tone = toneOf(orb);
    return `<div class="tag"><span><b>${esc(str(orb.name) || model)}</b><small${tone ? ` class="${tone}"` : ''}>${dot(person.color)}${esc(line)}</small></span></div>`;
  }

  function nowLine(view) {
    const step = isObj(view.step) && str(view.step.label) ? `${view.step.label}. ` : '';
    const heading = sentence(view.heading);
    return step || heading ? `<p class="now">${esc(step + heading)}</p>` : '';
  }

  function cardHtml(s) {
    const person = isObj(s.person) ? s.person : {}, orb = isObj(s.orb) ? s.orb : {}, view = isObj(s.view) ? s.view : {};
    const model = isObj(orb.model) ? str(orb.model.name) : '', mins = count(orb.minutes), name = str(person.name) || 'Its owner';
    const done = list(view.done).filter(x => typeof x === 'string' && x).slice(-4);
    return [
      `<article class="card"><header class="who">${dot(person.color)}<span>${esc(name)}</span><span class="lock">${esc(WORDS.viewOnly)}</span>`,
      `<button type="button" class="rnd" data-act="close" aria-label="${esc(WORDS.close)}" title="${esc(WORDS.close)}">✕</button></header>`,
      `<h2 class="title">${esc(str(orb.name) || model)}</h2>`,
      `<p class="meta num">${esc([model, stateWord(orb, person), mins ? `${mins} min` : ''].filter(Boolean).join(' · '))}</p>`,
      nowLine(view), str(view.say) ? `<p class="said${view.tone === 'waiting' ? ' needs' : ''}">${esc(view.say)}</p>` : '',
      done.length ? `<ul class="did">${done.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : '',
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
  function suggestHtml(s) {
    const person = isObj(s.person) ? s.person : {}, orb = isObj(s.orb) ? s.orb : {}, box = s.suggest, name = str(person.name) || 'its owner';
    const model = isObj(orb.model) ? str(orb.model.name) : '', me = isObj(s.me) && str(s.me.name) ? s.me.name : 'you';
    const sent = list(s.sent).filter(x => isObj(x) && str(x.text)).slice(0, 5);
    return [
      `<article class="card suggest"><header class="top"><h2>${esc(`Suggest to ${name}`)}</h2>`,
      `<button type="button" class="rnd" data-act="suggest-close" aria-label="${esc(WORDS.close)}" title="${esc(WORDS.close)}">✕</button></header>`,
      `<p class="orbline"><canvas class="mini" id="miniGlass" aria-hidden="true"></canvas><b>${esc(str(orb.name))}</b>${esc([model, stateWord(orb, person)].filter(Boolean).map(x => ` · ${x}`).join(''))}</p>`,
      `<label class="lab" for="words">${esc(WORDS.what)}</label><textarea class="words" id="words" rows="3">${esc(str(box.text))}</textarea>`,
      `<div class="acts">${str(s.hint) ? `<span class="hint">${esc(s.hint)}</span>` : ''}${button('send', `Send to ${name}`, ' class="primary"')}</div>`,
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

  /**
   * The usage lines of an orb.usage answer: each limit window of the account, the orb's own model's line (every model's
   * when the answer names no orb), and what this orb used. Nothing when the answer is absent or has no account.
   * @param {object|null} usage
   * @returns {string}
   */
  function usageLines(usage) {
    if (!usageOk(usage)) return '';
    const own = isObj(usage.orb) ? str(usage.orb.model) : '';   // the orb's own model's line, when the answer names it
    const lines = [
      ...list(usage.windows).filter(isObj).map(w => str(w.say)),
      ...list(usage.models).filter(m => isObj(m) && (!own || m.model === own)).map(m => (str(m.say) ? `${str(m.name) || str(m.model)}: ${m.say}` : '')),
      isObj(usage.orb) && count(usage.orb.tokens) ? `This orb has used ${withCommas(count(usage.orb.tokens))} tokens.` : '',
    ].filter(Boolean);
    return lines.length ? `<ul class="uselines">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '';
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
   * The account menu: your accounts, then the pooled ones, the one in use ticked, then the usage lines.
   * @param {{accounts: object, usage?: object, people?: object[], said?: string}} state the orb.accounts, orb.usage and
   *   people.colors answers
   * @returns {string} '' when there is no account to show
   */
  function accountMenu(state) {
    const s = isObj(state) ? state : {}, items = itemsOf(s.accounts);
    if (!items.length) return '';
    const group = (key, title) => { const g = items.filter(i => (key === 'pooled' ? i.group === 'pooled' : i.group !== 'pooled')); return g.length ? `<h4>${esc(title)}</h4>${g.map(i => itemHtml(i, s)).join('')}` : ''; };
    const foot = usageLines(s.usage) + (str(s.said) ? `<p class="said">${esc(s.said)}</p>` : '');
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
   * The orb as the Live on screen panel: its name, Live on screen with its model, what it is doing, and Stop.
   * @param {{name?: string, model?: string, doing?: string}} state
   * @returns {string}
   */
  function livePanel(state) {
    const s = isObj(state) ? state : {};
    return `<canvas class="lglass" id="liveGlass" aria-hidden="true"></canvas><div class="ltext"><b class="lname">${esc(str(s.name) || str(s.model))}</b>`
      + `<span class="lmeta">${esc([WORDS.liveOn, str(s.model)].filter(Boolean).join(' · '))}</span><span class="ldoing">${esc(sentence(s.doing) || WORDS.liveDoing)}</span></div>`
      + `<button type="button" class="lstop" data-act="live-stop" title="Press Esc in this orb, which stops its turn">${esc(WORDS.stop)}</button>`;
  }

  return Object.freeze({ render, accountMenu, accountPill, usageLines, livePanel, esc, colorOf, WORDS });
}));
