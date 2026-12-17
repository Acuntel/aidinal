// An orb's controls on the remote (RM6), a row under the name in an orb's sheet. Your own orb: the model chip and its
// menu (the computer's own switch, MS), the account pill and its menu with usage per model, Stop while it works, Start
// again once its Claude Code ended, and More with Close, which asks first. The main orb: its chip, Stop while it works,
// and the space and view it shows. A teammate's orb: Suggest and Start my own, and nothing that acts on it. html(view,
// ui) is pure; act(page, el) answers the row's presses (data-act rm-tool-*) through the remote's routes and says what
// each did, or why not, under the row. A held or pending model switch is asked again every 3 s while its sheet shows.
// The row's state lives in ui.rm.tools, kept for one orb (key) at a time and changed only through page.setUi.
// style(doc) brings its own styles. In a page this is window.AidinalPhoneOrbTools (it uses window.AidinalPhoneNew's
// request kit and opens New orb through it, so /web/phone-new.js loads first); Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const newPage = root && root.AidinalPhoneNew ? root.AidinalPhoneNew : hasModule && typeof require === 'function' ? require('./phone-new.js') : null;
  if (!newPage || !newPage.KIT) throw new Error('An orb\'s controls need /web/phone-new.js, so load it first.');
  const api = build(newPage);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneOrbTools = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(defaultNew) {
  'use strict';
  const { isObj, str, list, esc, enc, rmOf, ask, send, signedOut, CLOCK } = defaultNew.KIT;

  const MAIN = 'main', MODEL_MS = 3000, SUGGEST_MAX = 600, SENT_KEPT = 5;   // a held switch is asked again every 3 s; lib/suggest.js caps a suggestion at 600
  const SAFE = /^[A-Za-z0-9._-]{1,80}$/, SPACE = /^[a-z0-9-]{1,40}$/, COLOR = /^#[0-9a-f]{6}$/i, NO_COLOR = '#9fb4ac', VIEWS = Object.freeze(['everyone', 'mine']);
  const DAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const svg = inner => `<svg class="rmt-icon" viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`, ROUND = 'fill="none" stroke="currentColor" stroke-linecap="round"';
  const ICON = Object.freeze({ stop: svg('<rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor"/>'), plus: svg(`<path d="M8 3.2v9.6M3.2 8h9.6" ${ROUND} stroke-width="1.8"/>`),
    again: svg(`<path d="M12.6 8.4A4.7 4.7 0 1 1 11 4.6M11.4 2.2v2.7H8.7" ${ROUND} stroke-width="1.6" stroke-linejoin="round"/>`),
    more: svg('<circle cx="3.4" cy="8" r="1.4" fill="currentColor"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="12.6" cy="8" r="1.4" fill="currentColor"/>') });
  const WORDS = Object.freeze({
    model: 'Model', switchModel: 'Switch the model', claude: 'Claude', local: 'On this computer', account: 'Account', switchAccount: 'Switch account', yours: 'Yours', pooled: 'Pooled',
    onIt: 'This orb is on it.', space: 'Space', show: 'Show', everyone: 'Everyone', mine: 'Only mine', stop: 'Stop', stopped: 'Stopped.', again: 'Start again', more: 'More', close: 'Close the orb',
    closeOrb: 'Close this orb', cancel: 'Cancel', dismiss: 'Close the menu', suggest: 'Suggest', startMine: 'Start my own', what: 'What should change', send: 'Send',
    sentHere: 'Sent from here', asking: 'Asking the computer.', unreachable: 'Covort cannot be reached right now.', error: 'Something went wrong in Covort. Try again.',
    personal: 'The main orb is in the personal space now, with only your own orbs.', empty: 'Type what should change in a few plain words.',
    hidden: 'Type what should change in a few plain words, with no hidden characters.', tooLong: 'A suggestion holds at most 600 characters.',
    command: 'A suggestion cannot start with an exclamation mark or a slash, as an orb would run it as a command.',
    chip: name => `The model, ${name}. Press to switch it in the same chat.`, going: name => `Switching to ${name}.`,
    pill: (name, left) => `The account, ${name}${left ? `, ${left.replace(' left', '')} of its week left` : ''}. Press to switch it.`,
    shows: (space, view) => `The main orb shows ${space}${view ? `, with ${view === 'mine' ? 'only your own' : 'everyone\'s'} orbs` : ''}.`,
    confirm: name => `Close ${name}? Its Claude Code ends, and anything still running in it stops.`,
    foot: (who, me) => `${who} sees it as From ${me} and says yes or no. Nothing changes in the orb until then.`,
  });
  const SWITCHED = Object.freeze({ same: 'This orb is already on that account.', set: 'This orb uses that account the next time Claude Code starts.',
    refused: 'The orb could not start again on that account. Try again in a moment.', failed: 'The account could not be switched. Try again in a moment.' });
  const colorOf = c => (COLOR.test(str(c)) ? c.toLowerCase() : NO_COLOR), commas = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const shortName = name => { const p = str(name).trim(); return p.split(':')[0].trim() || p; };
  const toolsOf = (ui, key) => { const t = rmOf(ui).tools; return isObj(t) && t.key === key ? t : { key }; };
  const setTools = (page, key, patch) => page.setUi({ rm: { ...rmOf(page.ui), tools: { ...toolsOf(page.ui, key), ...patch, key } } });
  const expanded = (t, menu) => `aria-haspopup="menu" aria-expanded="${t.menu === menu}"`;
  /** Whose controls the open sheet shows (the main orb's, your own or a teammate's) and their key. @param {object|null} view viewOf's answer, or null
   * @param {object} ui @returns {{kind: 'main'|'own'|'theirs', key: string, id: string, owner?: string, orb?: object, busy?: boolean}|null} */
  function currentOf(view, ui) {
    const u = isObj(ui) ? ui : {}, sh = isObj(u.sheet) ? u.sheet : null, s = isObj(u.state) ? u.state : {};
    if (!sh) return null;
    if (sh.kind === MAIN) return isObj(s.main) && s.main.running === true ? { kind: MAIN, key: MAIN, id: MAIN, busy: s.busy === true } : null;
    const id = isObj(view) && str(view.key) && sh.kind === 'orb' ? view.key : str(sh.id);
    const orb = sh.kind === 'orb' ? list(s.orbs).find(o => isObj(o) && o.id === id && (!str(sh.owner) || o.owner === sh.owner)) : null;
    if (!orb || !SAFE.test(id)) return null;
    return orb.own === true ? { kind: 'own', key: id, id, orb } : { kind: 'theirs', key: `peer:${orb.owner}:${id}`, id, owner: str(orb.owner), orb };
  }

  // ---------- the row ----------
  const modelItems = m => list(isObj(m) && m.items).filter(i => isObj(i) && SAFE.test(str(i.id)));
  const goingOf = m => (isObj(m) ? modelItems(m).find(i => i.id === str(m.pending) && i.id !== m.current) || null : null);
  const shortOf = i => str(i.short) || str(i.name) || i.id;
  const accountItems = a => list(isObj(a) && a.items).filter(i => isObj(i) && SAFE.test(str(i.id)) && str(i.label));
  const who = color => `<i class="rmt-who" style="--c:${color}" aria-hidden="true"></i>`;
  const spacesFor = (t, ui) => (list(t.spaces).length ? list(t.spaces) : list(isObj(ui.state) && ui.state.spaces)).filter(s => isObj(s) && SPACE.test(str(s.id)));
  const spaceName = (t, ui, id) => str((spacesFor(t, ui).find(s => s.id === id) || {}).name) || id;
  const button = (act, words, cls = '', icon = '', extra = '') => `<button type="button" class="rmt-btn${cls}" data-act="${act}"${extra}>${icon}${esc(words)}</button>`;
  const chev = '<i class="rmt-chev" aria-hidden="true"></i>';
  const pill = (act, t, menu, label, inner) => `<button type="button" class="rmt-pill" data-act="${act}" ${expanded(t, menu)} aria-label="${esc(label)}">${inner}${chev}</button>`;
  const endedOf = (c, t) => Boolean(c.orb && (c.orb.ended === true || c.orb.term === false)) || t.ended === true;
  function chipHtml(c, t) {
    const m = isObj(t.model) ? t.model : null, cur = m ? modelItems(m).find(i => i.id === m.current) : null, going = goingOf(m);
    const name = going ? shortOf(going) : cur ? shortOf(cur) : (c.orb && isObj(c.orb.model) && str(c.orb.model.name)) || WORDS.model;
    const label = going ? `${str(m.held) && str(m.heldSay) ? m.heldSay : WORDS.going(name)} Press to pick again.` : WORDS.chip(name);
    return `<button type="button" class="rmt-chip${going ? (str(m.held) ? ' held' : ' pending') : ''}" data-act="rm-tool-model" ${expanded(t, 'model')} aria-label="${esc(label)}">`
      + `<span class="rmt-cname">${esc(name)}</span>${chev}</button>`;
  }
  function leftOf(item, usage) {
    const week = isObj(usage) && isObj(usage.week) && isObj(usage.account) && usage.account.id === item.id ? usage.week : null, used = week ? Number(week.used) : NaN;
    return Number.isFinite(used) ? `${Math.max(0, Math.min(100, Math.round(100 - used * 100)))}% left` : '';
  }
  // Each person's dot in their own colour: this person's, and each teammate's as their orbs carry it.
  function colorFor(ui, owner) {
    const s = isObj(ui.state) ? ui.state : {}, me = isObj(s.person) ? s.person : {};
    const hit = me.id === owner ? me : list(s.orbs).find(o => isObj(o) && o.own !== true && o.owner === owner);
    return colorOf(hit ? hit.color : '');
  }
  function accountPill(t, ui) {
    const a = isObj(t.account) ? t.account : null, item = a ? accountItems(a).find(i => i.id === str(a.current)) : null;
    if (a && !item) return '';
    const left = item ? leftOf(item, a.usage) : '';
    return pill('rm-tool-account', t, 'account', WORDS.pill(item ? item.label : WORDS.account, left), item ? `${who(colorFor(ui, item.owner))}<span class="rmt-aname">${esc(item.label)}</span>`
      + `${left ? `<span class="rmt-left num">${esc(left)}</span>` : ''}` : `<span class="rmt-aname">${WORDS.account}</span>`);
  }
  function spacePill(t, ui) {
    const sp = isObj(t.space) && SPACE.test(str(t.space.id)) ? t.space : null, view = sp && sp.id !== 'personal' && VIEWS.includes(sp.view) ? sp.view : '';
    const words = sp ? `${spaceName(t, ui, sp.id)}${view ? ` · ${view === 'mine' ? WORDS.mine : WORDS.everyone}` : ''}` : WORDS.space;
    const said = sp ? (sp.id === 'personal' ? WORDS.personal.replace(' now', '') : WORDS.shows(spaceName(t, ui, sp.id), view)) : `${WORDS.space}.`;
    return pill('rm-tool-space', t, 'space', `${said} Press to change it.`, `<span class="rmt-aname">${esc(words)}</span>`);
  }
  function rowHtml(c, t, ui) {
    if (c.kind === 'theirs') return `<div class="rmt-row">${button('rm-tool-suggest', WORDS.suggest, '', '', ` aria-expanded="${t.suggest === true}"`)}${button('rm-tool-mine', WORDS.startMine, ' rmt-mine', ICON.plus)}</div>`;
    const working = c.kind === MAIN ? c.busy === true : c.orb.state === 'working', stop = working ? button('rm-tool-stop', WORDS.stop, ' rmt-stop rmt-push', ICON.stop) : '';
    if (c.kind === MAIN) return `<div class="rmt-row">${chipHtml(c, t)}${spacePill(t, ui)}${stop}</div>`;
    const again = !working && endedOf(c, t) ? button('rm-tool-again', '', ' rmt-push rmt-again', `${ICON.again}<span class="rmt-word">${WORDS.again}</span>`, ` aria-label="${WORDS.again}"`) : '';
    const more = `<button type="button" class="rmt-btn rmt-more${stop || again ? '' : ' rmt-push'}" data-act="rm-tool-more" ${expanded(t, 'more')} aria-label="${WORDS.more}">${ICON.more}</button>`;
    return `<div class="rmt-row">${chipHtml(c, t)}${accountPill(t, ui)}${stop}${again}${more}</div>`;
  }

  // ---------- the menus ----------
  // One choice in a menu: its tick, a dot (a model's colour or a person's), its name, what follows it, and a line under it.
  const itemHtml = o => `<button type="button" class="rmt-item${o.cls || ''}" role="menuitemradio" aria-checked="${o.on === true}" data-act="${o.act}" ${o.data}${o.off ? ' disabled' : ''}>`
    + `<i class="rmt-tick" aria-hidden="true"></i>${o.dot || ''}<span class="rmt-iname">${esc(o.name)}</span>${o.end || ''}${o.say ? `<span class="rmt-isay">${esc(o.say)}</span>` : ''}</button>`;
  function modelItem(i, m) {
    const on = i.id === m.current, going = i.id === str(m.pending) && !on, off = i.on === false && !on;
    return itemHtml({ cls: going ? ' going' : '', on, off, act: 'rm-tool-pick', data: `data-model="${esc(i.id)}"`, name: str(i.name) || i.id,
      dot: `<i class="rmt-dot" style="--c:${colorOf(i.color)}" aria-hidden="true"></i>`, end: str(i.full) ? `<span class="rmt-ifull">${esc(i.full)}</span>` : '',
      say: off ? str(i.say) : going ? (str(m.held) ? str(m.heldSay) : WORDS.going(shortOf(i))) : '' });
  }
  function modelMenu(t) {
    const m = t.model, items = modelItems(m), kinds = items.some(i => str(i.kind));
    const group = (title, g) => (g.length ? `${kinds ? `<h4>${title}</h4>` : ''}${g.map(i => modelItem(i, m)).join('')}` : '');
    return group(WORDS.claude, items.filter(i => i.kind === 'claude')) + group(WORDS.local, items.filter(i => i.kind !== 'claude'));
  }
  function resetsOf(usage) {
    const at = isObj(usage) && isObj(usage.week) ? Number(usage.week.resets) : 0, d = new Date(at), two = n => String(n).padStart(2, '0');
    return Number.isFinite(at) && at > 0 ? `Resets ${DAYS[d.getDay()]} ${two(d.getHours())}:${two(d.getMinutes())}.` : '';
  }
  function accountItem(i, a, ui) {
    const on = i.id === str(a.current), left = on ? leftOf(i, a.usage) : '';
    return itemHtml({ cls: ' rmt-acct', on, off: i.on === false && !on, act: 'rm-tool-switch', data: `data-account="${esc(i.id)}"`, name: i.label, dot: who(colorFor(ui, i.owner)),
      end: `${str(i.tag) ? `<span class="rmt-tag">${esc(i.tag)}</span>` : ''}${left ? `<span class="rmt-left num">${esc(left)}</span>` : ''}`,
      say: on ? [WORDS.onIt, resetsOf(a.usage)].filter(Boolean).join(' ') : str(i.say) });
  }
  // The account's limit windows, each model's line and this orb's own numbers, as the computer's account menu has them.
  function usageHtml(usage) {
    if (!isObj(usage) || usage.error) return '';
    const orb = isObj(usage.orb) ? usage.orb : {}, tokens = count(orb.tokens), minutes = count(orb.minutes);
    const own = tokens ? `This orb has used <span class="num">${commas(tokens)}</span> tokens${minutes ? ` in <span class="num">${minutes}</span> ${minutes === 1 ? 'minute' : 'minutes'}` : ''}.` : '';
    const lines = [...list(usage.windows).filter(isObj).map(w => esc(str(w.say))), ...list(usage.models).filter(m => isObj(m) && str(m.say)).map(m => esc(`${str(m.name) || str(m.model)}: ${m.say}`)), own];
    return lines.some(Boolean) ? `<ul class="rmt-use">${lines.filter(Boolean).map(l => `<li>${l}</li>`).join('')}</ul>` : '';
  }
  function accountMenu(t, ui) {
    const a = t.account, items = accountItems(a), group = (title, g) => (g.length ? `<h4>${title}</h4>${g.map(i => accountItem(i, a, ui)).join('')}` : '');
    return group(WORDS.yours, items.filter(i => i.group !== 'pooled')) + group(WORDS.pooled, items.filter(i => i.group === 'pooled')) + usageHtml(a.usage);
  }
  function spaceMenu(t, ui) {
    const sp = isObj(t.space) ? t.space : {};
    const view = v => `<button type="button" role="radio" aria-checked="${sp.view === v}" data-act="rm-tool-view" data-view="${v}">${v === 'mine' ? WORDS.mine : WORDS.everyone}</button>`;
    const show = SPACE.test(str(sp.id)) && sp.id !== 'personal' ? `<h4>${WORDS.show}</h4><div class="rmt-seg" role="radiogroup" aria-label="${WORDS.show}">${VIEWS.map(view).join('')}</div>` : '';
    return `<h4>${WORDS.space}</h4>${spacesFor(t, ui).map(s => itemHtml({ cls: ' rmt-plain', on: s.id === sp.id, act: 'rm-tool-setspace', data: `data-space="${esc(s.id)}"`, name: str(s.name) || s.id })).join('')}${show}`;
  }
  const MENUS = Object.freeze({
    model: { label: WORDS.switchModel, ready: t => isObj(t.model), draw: t => modelMenu(t) },
    account: { label: WORDS.switchAccount, ready: t => isObj(t.account), draw: (t, ui) => accountMenu(t, ui) },
    space: { label: WORDS.space, ready: t => isObj(t.space), draw: (t, ui) => spaceMenu(t, ui) },
    more: { label: WORDS.more, ready: () => true, draw: () => `<button type="button" class="rmt-item rmt-plain" role="menuitem" data-act="rm-tool-close">${WORDS.closeOrb}</button>` },
  });
  // An open menu over the sheet, with a dimmed layer behind it that closes it when pressed.
  function popHtml(t, ui) {
    const menu = Object.hasOwn(MENUS, str(t.menu)) ? MENUS[t.menu] : null;
    return menu ? `<button type="button" class="rmt-scrim" data-act="rm-tool-dismiss" aria-label="${WORDS.dismiss}" tabindex="-1"></button><div class="rmt-pop${t.menu === 'more' ? ' rmt-small' : ''}" `
      + `role="menu" aria-label="${menu.label}">${menu.ready(t) ? menu.draw(t, ui) : `<p class="rmt-wait" role="status">${WORDS.asking}</p>`}</div>` : '';
  }

  // ---------- under the row ----------
  function confirmHtml(c, t) {
    if (c.kind !== 'own' || t.confirm !== 'close') return '';
    return `<div class="rmt-confirm" role="group" aria-label="${WORDS.closeOrb}"><p>${esc(str(t.ask) || WORDS.confirm(shortName(c.orb.name) || WORDS.closeOrb))}</p><div class="rmt-acts">`
      + `<button type="button" class="btn" data-act="rm-tool-keep">${WORDS.cancel}</button><button type="button" class="btn rmt-danger" data-act="rm-tool-closeyes">${WORDS.close}</button></div></div>`;
  }
  function suggestHtml(c, t, ui) {
    if (c.kind !== 'theirs') return '';
    const me = (isObj(ui.state) && isObj(ui.state.person) && str(ui.state.person.name)) || 'you', off = t.busy === true ? ' disabled' : '';
    const sent = list(t.sent).filter(x => isObj(x) && str(x.text)).slice(0, SENT_KEPT);
    const box = t.suggest === true ? `<div class="rmt-suggest"><label class="rmt-label" for="rmt-words">${WORDS.what}</label><input id="rmt-words" name="words" type="text" data-keep `
      + `data-act="rm-tool-words" value="${esc(t.words)}" maxlength="${SUGGEST_MAX}" enterkeyhint="send" autocomplete="off" autocapitalize="sentences"${off}>`
      + `<div class="rmt-acts">${button('rm-tool-send', WORDS.send, ' rmt-send', '', off)}</div><p class="rmt-foot">${esc(WORDS.foot(str(c.orb.ownerName) || 'Its owner', me))}</p></div>` : '';
    return box + (sent.length ? `<section class="rmt-sent"><h4>${WORDS.sentHere}</h4><ul>${sent.map(x => `<li>${esc(x.text)}</li>`).join('')}</ul></section>` : '');
  }
  function toldHtml(t) {
    const m = isObj(t.model) ? t.model : null, held = goingOf(m) && str(m.held) && str(m.heldSay) ? m.heldSay : '';
    const line = held ? `<p class="rmt-held" role="status"><i class="rmt-wait-dot" aria-hidden="true"></i>${esc(held)}</p>` : '';
    if (str(t.error)) return `${line}<p class="rmt-said bad" role="alert">${esc(t.error)}</p>`;
    return `${line}${str(t.said) && t.said !== held ? `<p class="rmt-said" role="status">${esc(t.said)}</p>` : ''}`;
  }
  /** The open sheet's orb's controls, or '' with none to show (no sheet, a mock, an orb that closed, a main orb not running). Pure.
   * @param {object|null} view web/phone-sheet.js viewOf's answer, or null @param {{state?: object, sheet?: object, rm?: object}} ui @returns {string} */
  function html(view, ui) {
    const c = currentOf(view, ui), t = c ? toolsOf(ui, c.key) : null;
    return c ? `<div class="rmt" data-rm="tools">${rowHtml(c, t, ui)}${popHtml(t, ui)}${toldHtml(t)}${confirmHtml(c, t)}${suggestHtml(c, t, ui)}</div>` : '';
  }
  /** What an account switch said, as the orb's own line says it. @param {object|null} a the account route's answer
   * @param {{label?: string, tag?: string, group?: string}|null} item the account switched to @returns {string} */
  function switchSaid(a, item) {
    if (!isObj(a)) return SWITCHED.failed;
    if (str(a.error)) return a.error;
    if (a.ok !== true) return str(a.say) || SWITCHED.failed;
    const name = isObj(item) ? (item.group === 'pooled' && str(item.tag) ? item.tag : str(item.label)) : '';
    if (name && (a.did === 'resumed' || a.did === 'fresh')) return `Starting again on ${name}, ${a.did === 'fresh' ? 'on a new chat' : 'with the same chat'}.`;
    return SWITCHED[a.did] || str(a.say) || '';
  }

  // ---------- in a page: the row's presses ----------
  const okOf = got => got.status === 200 && isObj(got.json) && got.json.ok === true;
  const sayOf = got => (isObj(got.json) ? str(got.json.said) || str(got.json.say) : '');
  const whyOf = got => (isObj(got.json) && (str(got.json.why) || str(got.json.error))) || (got.status ? WORDS.error : WORDS.unreachable);
  const orbUrl = (c, tail) => `/api/phone/orb/${enc(c.id)}/${tail}`;
  const spaceOfState = page => str(isObj(page.ui.state) ? page.ui.state.space : '');
  const boxIn = (el, sel) => { const at = el && typeof el.closest === 'function' ? el.closest('[data-rm="tools"]') : null; return at && typeof at.querySelector === 'function' ? at.querySelector(sel) : null; };
  function create(o = {}) {
    const clock = isObj(o.clock) && typeof o.clock.set === 'function' ? o.clock : CLOCK;
    const newPage = isObj(o.newPage) && typeof o.newPage.startFrom === 'function' ? o.newPage : defaultNew;
    let modelTimer = 0;
    // A route's answer kept in the row's state; a refusal closes the menu that waited for it and says why.
    async function fetchInto(page, c, menu, url, patchOf) {
      const got = await ask(page, url);
      if (await signedOut(page, got)) return false;
      const ok = got.status === 200 && isObj(got.json);
      setTools(page, c.key, ok ? patchOf(got.json) : { error: whyOf(got), ...(toolsOf(page.ui, c.key).menu === menu ? { menu: '' } : {}) });
      return ok;
    }
    const LOADERS = Object.freeze({
      model: (page, c) => fetchInto(page, c, 'model', orbUrl(c, 'model'), j => ({ model: j })),
      account: (page, c) => fetchInto(page, c, 'account', orbUrl(c, 'account'), j => ({ account: j })),
      space: (page, c) => fetchInto(page, c, 'space', '/api/phone/models', j => ({ spaces: list(j.spaces),
        space: isObj(j.space) && SPACE.test(str(j.space.id)) ? { id: j.space.id, view: VIEWS.includes(j.space.view) ? j.space.view : '' } : null })),
    });
    // While a switch is held or on its way and its sheet shows, the menu is asked again.
    function watchModel(page, key) {
      if (modelTimer) clock.clear(modelTimer);
      modelTimer = goingOf(toolsOf(page.ui, key).model) ? clock.set(async () => {
        modelTimer = 0;
        const c = currentOf(null, page.ui);
        if (c && c.key === key && await LOADERS.model(page, c)) watchModel(page, key);
      }, MODEL_MS) : 0;
    }
    async function toggle(page, c, menu) {
      if (toolsOf(page.ui, c.key).menu === menu) { setTools(page, c.key, { menu: '' }); return; }
      setTools(page, c.key, { menu, error: '', said: '', confirm: '' });
      if (Object.hasOwn(LOADERS, menu)) await LOADERS[menu](page, c);
    }
    // One post from the row: the menu closes, the answer's sentence goes under the row, and what follows a yes runs.
    async function post(page, c, url, body, then = {}) {
      setTools(page, c.key, { menu: '', error: '', said: '' });
      const got = await send(page, url, body);
      if (await signedOut(page, got)) return null;
      setTools(page, c.key, okOf(got) ? { said: sayOf(got), ...(then.ok ? then.ok(got) : {}) } : then.fail ? then.fail(got) : { error: whyOf(got) });
      if (okOf(got) && then.after) await then.after(got);
      return got;
    }
    function pickModel(page, c, id) {
      const m = toolsOf(page.ui, c.key).model;
      if (!SAFE.test(id) || (isObj(m) && !modelItems(m).some(i => i.id === id && (i.on !== false || i.id === m.current)))) return undefined;
      if (isObj(m) && id === m.current && !goingOf(m)) return setTools(page, c.key, { menu: '' });
      return post(page, c, orbUrl(c, 'model'), { model: id }, { after: async () => { if (await LOADERS.model(page, c)) watchModel(page, c.key); } });
    }
    function switchAccount(page, c, id) {
      const a = toolsOf(page.ui, c.key).account, item = accountItems(a).find(i => i.id === id) || null, said = got => (got.status ? switchSaid(got.json, item) : WORDS.unreachable);
      if (!SAFE.test(id)) return undefined;
      if (item && id === str(a.current)) return setTools(page, c.key, { menu: '' });
      return post(page, c, orbUrl(c, 'account'), { account: id }, { ok: got => ({ said: said(got) }), fail: got => ({ error: said(got) }), after: () => LOADERS.account(page, c) });
    }
    const stop = (page, c) => ((c.kind === MAIN ? c.busy : c.orb.state === 'working')
      ? post(page, c, orbUrl(c, 'stop'), {}, { ok: got => ({ said: sayOf(got) || WORDS.stopped }), after: () => page.load() }) : undefined);
    const again = (page, c) => (endedOf(c, toolsOf(page.ui, c.key)) ? post(page, c, orbUrl(c, 'start'), {}, { ok: () => ({ ended: false }), after: () => page.load() }) : undefined);
    function close(page, c) {
      if (toolsOf(page.ui, c.key).confirm !== 'close') return undefined;
      return post(page, c, orbUrl(c, 'close'), { confirm: true }, {
        fail: got => (got.status === 409 && isObj(got.json) && str(got.json.confirm) ? { ask: got.json.confirm } : { error: whyOf(got) }),
        after: () => { page.setUi({ rm: { ...rmOf(page.ui), tools: { key: '' } } }); page.closeSheet(); return page.load(); },
      });
    }
    function setSpace(page, c, pick) {
      const t = toolsOf(page.ui, c.key), sp = isObj(t.space) ? t.space : {};
      const space = pick.space !== undefined ? pick.space : str(sp.id), view = pick.view !== undefined ? pick.view : '';
      if (!SPACE.test(space) || (pick.view !== undefined && !VIEWS.includes(view)) || !spacesFor(t, page.ui).some(s => s.id === space)) return undefined;
      const next = got => ({ id: SPACE.test(str(got.json.space)) ? got.json.space : space, view: VIEWS.includes(got.json.view) ? got.json.view : view || str(sp.view) });
      const said = n => (n.id === 'personal' ? WORDS.personal : WORDS.shows(spaceName(t, page.ui, n.id), n.view));
      return post(page, c, '/api/phone/main/space', { space, ...(view ? { view } : {}) }, { ok: got => ({ space: next(got), said: said(next(got)) }), after: () => page.load() });
    }
    async function suggest(page, c, el) {
      const t = toolsOf(page.ui, c.key), box = boxIn(el, '#rmt-words'), typed = box ? str(box.value) : str(t.words), w = defaultNew.checkWords(typed, SUGGEST_MAX, WORDS);
      if (t.busy === true) return;
      if (!w.ok) { setTools(page, c.key, { words: typed, error: w.why, said: '' }); return; }
      setTools(page, c.key, { words: typed, busy: true });
      const got = await post(page, c, `/api/phone/peer/${enc(c.owner)}/${enc(c.id)}/suggest`, { text: w.text, space: spaceOfState(page) }, {
        ok: () => ({ busy: false, suggest: false, words: '', sent: [{ text: w.text, at: Date.now() }, ...list(t.sent)].slice(0, SENT_KEPT) }), fail: no => ({ busy: false, error: whyOf(no) }) });
      if (!got) setTools(page, c.key, { busy: false });
    }
    // Start my own: New orb opens with the words the computer makes from the teammate's orb.
    async function startMine(page, c) {
      const r = await newPage.startFrom(page, { owner: c.owner, orb: c.id, space: spaceOfState(page), ownerName: str(c.orb.ownerName), orbName: str(c.orb.name) });
      if (isObj(r) && r.ok !== true && str(r.why)) setTools(page, c.key, { error: r.why });
    }
    const OWN = ['own'], MINE = ['own', MAIN], THEIRS = ['theirs'], HUB = [MAIN], ANY = ['own', MAIN, 'theirs'];
    const HANDLERS = Object.freeze({
      'rm-tool-model': [MINE, (p, c) => toggle(p, c, 'model')], 'rm-tool-account': [OWN, (p, c) => toggle(p, c, 'account')],
      'rm-tool-space': [HUB, (p, c) => toggle(p, c, 'space')], 'rm-tool-more': [OWN, (p, c) => toggle(p, c, 'more')], 'rm-tool-dismiss': [ANY, (p, c) => setTools(p, c.key, { menu: '' })],
      'rm-tool-pick': [MINE, (p, c, d) => pickModel(p, c, str(d.model))], 'rm-tool-switch': [OWN, (p, c, d) => switchAccount(p, c, str(d.account))],
      'rm-tool-stop': [MINE, stop], 'rm-tool-again': [OWN, again], 'rm-tool-closeyes': [OWN, close], 'rm-tool-keep': [OWN, (p, c) => setTools(p, c.key, { confirm: '' })],
      'rm-tool-close': [OWN, (p, c) => setTools(p, c.key, { menu: '', confirm: 'close', ask: '', error: '', said: '' })],
      'rm-tool-setspace': [HUB, (p, c, d) => setSpace(p, c, { space: str(d.space) })], 'rm-tool-view': [HUB, (p, c, d) => setSpace(p, c, { view: str(d.view) })],
      'rm-tool-suggest': [THEIRS, (p, c) => setTools(p, c.key, { suggest: toolsOf(p.ui, c.key).suggest !== true, error: '', said: '' })],
      'rm-tool-words': [THEIRS, (p, c, d, el) => setTools(p, c.key, { words: str(el.value) })], 'rm-tool-send': [THEIRS, (p, c, d, el) => suggest(p, c, el)],
      'rm-tool-mine': [THEIRS, startMine],
    });
    const owns = el => isObj(el) && isObj(el.dataset) && /^rm-tool-[a-z]+$/.test(str(el.dataset.act));
    /** Answers one of the row's presses for the open sheet's orb, resolving once done; a press not for this kind of orb does
     * nothing. @param {object} page the page (RM.md section 5) @param {object} el its data-act @returns {Promise<boolean>} whether it was this row's */
    async function run(page, el) {
      if (!owns(el) || el.disabled === true || !isObj(page)) return false;
      const how = HANDLERS[el.dataset.act], c = currentOf(null, page.ui);
      if (how && c && how[0].includes(c.kind)) await how[1](page, c, el.dataset, el);
      return true;
    }
    /** Takes a press when it is this row's (rm-tool-*); the work goes on after. @param {object} page @param {object} el @returns {boolean} */
    function act(page, el) {
      if (!owns(el)) return false;
      run(page, el).catch(() => { const c = currentOf(null, page.ui); if (c) setTools(page, c.key, { busy: false, error: WORDS.error }); });   // never silent
      return true;
    }
    /** Asks the computer for what the row shows (your own orb's model and account, or the main orb's model and space); call it
     * when an orb's sheet opens. @param {object} page @returns {Promise<void>} */
    async function load(page) {
      const c = currentOf(null, page.ui);
      if (!c || c.kind === 'theirs') return;
      await Promise.all([LOADERS.model(page, c), c.kind === MAIN ? LOADERS.space(page, c) : LOADERS.account(page, c)]);
      watchModel(page, c.key);
    }
    return Object.freeze({ html, act, run, load, style, switchSaid, currentOf, create, WORDS });
  }

  // ---------- its styles ----------
  const STYLE_ID = 'rmt-style';
  const EASE = 'cubic-bezier(.16,1,.3,1)', FONT = '"Segoe UI",system-ui,sans-serif', SOFT = 'var(--soft,#b4c9bc)', MUTE = 'var(--muted,#8fa59a)', TEXT = 'var(--text,#eef2ed)';
  const STYLE = [
    '.rmt{position:relative;z-index:6;margin:-2px 0 14px}.rmt-row{position:relative;z-index:3;display:flex;align-items:center;gap:7px;min-width:0;container:rmt/inline-size}',
    `.rmt-chip,.rmt-pill,.rmt-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;flex:none;height:44px;padding:0 14px;border:1px solid var(--edge,#3b5346);border-radius:22px;background:rgba(255,255,255,.035);`,
    `  color:${TEXT};font:500 14px/1 ${FONT};white-space:nowrap;transition:border-color .2s ${EASE},background-color .2s ${EASE}}`,
    '.rmt-chip:active,.rmt-pill:active,.rmt-btn:active,.rmt-chip[aria-expanded="true"],.rmt-pill[aria-expanded="true"],.rmt-btn[aria-expanded="true"]{border-color:#6f8f80;background:rgba(255,255,255,.075)}',
    '.rmt-cname{font:normal 15.5px/1 Georgia,serif;letter-spacing:-.01em;font-variant-numeric:lining-nums}.rmt-chip.held .rmt-cname,.rmt-chip.pending .rmt-cname{color:#9fc7ae}',
    '.rmt-chip.held{background:rgba(194,239,208,.05)}.rmt-chip.pending{border-style:dashed;border-color:#4f7a62}',
    '.rmt-chip.pending .rmt-cname{animation:rmt-breathe 1.6s cubic-bezier(.45,0,.55,1) infinite alternate}@keyframes rmt-breathe{to{opacity:.4}}',
    '.rmt-pill{flex:0 1 auto;min-width:0;max-width:210px;justify-content:flex-start;overflow:hidden}.rmt-aname{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    `.rmt-left{flex:none;font:12px/1 Consolas,monospace;color:${SOFT}}.rmt-who{flex:none;width:8px;height:8px;border-radius:50%;background:var(--c);box-shadow:0 0 0 1px #00000073}`,
    `.rmt-chev{flex:none;width:6px;height:6px;margin:-3px 1px 0 0;border:solid #9fb4ac;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);transition:transform .22s ${EASE}}[aria-expanded="true"]>.rmt-chev{transform:translateY(3px) rotate(225deg)}`,
    '.rmt-push{margin-left:auto}.rmt-icon{flex:none;width:15px;height:15px}.rmt-more{width:44px;padding:0}.rmt-more .rmt-icon{width:17px;height:17px}',
    '.rmt-stop{border-color:var(--mint,#c2efd0)}.rmt-stop .rmt-icon{color:var(--mint,#c2efd0)}.rmt-stop:active{background:rgba(194,239,208,.12)}',
    // by the row's own width (a phone, or a pane docked on an iPad upright): what is left of the week goes to the pill's
    // menu and label, then Start again keeps only its icon and name, as More does, so nothing is drawn over its neighbour
    '@container rmt (max-width:460px){.rmt-pill .rmt-left{display:none}}@container rmt (max-width:400px){.rmt-again{width:44px;padding:0}.rmt-again .rmt-word{display:none}}',
    '.rmt-mine,.rmt-send{background:var(--mint,#c2efd0);border-color:var(--mint,#c2efd0);color:var(--ink,#13221a);font-weight:600}.rmt-send{padding:0 22px}',
    '.rmt-scrim{position:fixed;inset:0;z-index:1;padding:0;border:0;background:rgba(4,7,6,.46);cursor:default;animation:rmt-fade .2s ease}@keyframes rmt-fade{from{opacity:0}}',
    '.rmt-pop{position:absolute;z-index:2;left:0;right:0;top:52px;max-height:min(62vh,500px);overflow-y:auto;overscroll-behavior:contain;padding:6px;border:1px solid #2f4239;border-radius:18px;',
    '  background:rgba(11,16,15,.93);-webkit-backdrop-filter:blur(18px) saturate(140%);backdrop-filter:blur(18px) saturate(140%);',
    `  box-shadow:0 26px 50px -14px rgba(0,0,0,.72),0 4px 12px rgba(0,0,0,.45),inset 0 1px 0 #ffffff0a;transform-origin:30px 0;animation:rmt-in .22s ${EASE}}`,
    '.rmt-small{left:auto;right:0;min-width:210px}@keyframes rmt-in{from{opacity:0;transform:translateY(-6px) scale(.98)}}',
    `.rmt-pop h4{margin:10px 12px 4px;font:600 11.5px/1.3 ${FONT};letter-spacing:.02em;color:${MUTE}}.rmt-pop h4:first-child{margin-top:6px}`,
    '.rmt-item{display:grid;grid-template-columns:12px 10px auto minmax(0,1fr);grid-template-rows:auto auto;align-items:center;column-gap:10px;row-gap:3px;width:100%;min-height:50px;',
    `  padding:9px 12px;border:0;border-radius:12px;background:none;color:${TEXT};text-align:left;font:inherit}`,
    '.rmt-item:active:not(:disabled),.rmt-item:focus-visible{background:rgba(255,255,255,.055)}.rmt-item[aria-checked="true"]{background:rgba(194,239,208,.07)}',
    '.rmt-plain{grid-template-columns:12px minmax(0,1fr);font-size:15px}.rmt-small .rmt-plain{grid-template-columns:1fr}',
    '.rmt-tick{grid-column:1;justify-self:center;width:5px;height:10px;margin-top:-3px;border:solid transparent;border-width:0 1.7px 1.7px 0;transform:rotate(42deg)}.rmt-item[aria-checked="true"] .rmt-tick{border-color:var(--mint,#c2efd0)}',
    '.rmt-dot{width:10px;height:10px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffffff8c 0 14%,transparent 40%),var(--c);box-shadow:inset 0 -1px 2px #00000066,0 0 0 1px #00000073}',
    '.rmt-iname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:normal 15.5px/1.25 Georgia,serif;letter-spacing:-.01em;font-variant-numeric:lining-nums}',
    '.rmt-ifull,.rmt-tag{justify-self:end;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:#8a9e95}',
    '.rmt-acct{grid-template-columns:12px 10px auto minmax(0,1fr) auto}.rmt-acct .rmt-left{grid-column:5;margin-left:8px}',
    `.rmt-isay{grid-column:3 / -1;grid-row:2;font-size:12.5px;line-height:1.4;color:${MUTE};white-space:normal}.rmt-item.going .rmt-isay{color:var(--mint,#c2efd0)}`,
    `.rmt-item:disabled{cursor:default}.rmt-item:disabled>:not(.rmt-isay){opacity:.42}.rmt-wait{margin:12px;color:${MUTE};font-size:14px}`,
    `.rmt-use{margin:6px 6px 4px;padding:10px 6px 2px;border-top:1px solid var(--line,#24322c);list-style:none;font-size:12.5px;line-height:1.5;color:${SOFT}}.rmt-use li+li{margin-top:3px}`,
    '.rmt-seg{display:grid;grid-template-columns:1fr 1fr;margin:2px 6px 6px;padding:3px;border:1px solid var(--line,#24322c);border-radius:13px;background:var(--panel,#0d1413)}',
    `.rmt-seg button{min-height:40px;border:0;border-radius:10px;background:none;color:${MUTE};font:600 14px/1 ${FONT}}`,
    `.rmt-seg [aria-checked="true"]{background:#1b2923;color:${TEXT};box-shadow:0 2px 6px -1px #00000099,inset 0 0 0 1px #34493f}`,
    '.rmt-held{display:flex;align-items:center;gap:9px;margin:11px 2px 0;font-size:13.5px;line-height:1.4;color:#9fc7ae}',
    '.rmt-wait-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--mint,#c2efd0);box-shadow:0 0 8px 1px #c2efd080}',
    `.rmt-said{margin:10px 2px 0;font-size:13.5px;line-height:1.45;color:${SOFT}}.rmt-said.bad{color:var(--bad,#ffa9a0)}`,
    `.rmt-confirm{margin:12px 0 0;padding:14px;border:1px solid var(--edge,#3b5346);border-radius:16px;background:#0f1a16;animation:rmt-in .22s ${EASE}}`,
    '.rmt-confirm p{margin:0 0 12px;font-size:15px;line-height:1.45}.rmt-acts{display:flex;flex-wrap:wrap;gap:9px}.rmt-confirm .rmt-acts{justify-content:flex-end}',
    '.rmt-danger{border-color:#8a5140;background:#2a1713;color:#ffc4b6;font-weight:600}.rmt-danger:active{background:#361d17}',
    `.rmt-suggest{display:flex;flex-direction:column;gap:10px;margin:14px 0 0}.rmt-label{font:normal 15px/1.3 Georgia,serif;color:${SOFT}}`,
    `.rmt-suggest input{width:100%;height:48px;padding:0 15px;border:1px solid var(--edge,#3b5346);border-radius:14px;background:var(--panel,#0d1413);color:${TEXT};font-size:16px}`,
    `.rmt-foot{margin:0 2px;font-size:13px;line-height:1.45;color:${MUTE}}.rmt-sent{margin:14px 0 0}.rmt-sent h4{margin:0 0 6px 2px;font:600 11.5px/1.3 ${FONT};color:${MUTE}}`,
    `.rmt-sent ul{margin:0;padding:0 0 0 2px;list-style:none;font-size:13.5px;line-height:1.45;color:${SOFT}}.rmt-sent li+li{margin-top:4px}`,
    '@media (prefers-reduced-motion: reduce){.rmt-pop,.rmt-scrim,.rmt-confirm,.rmt-chip.pending .rmt-cname{animation:none}.rmt-chev{transition:none}}',
  ].join('\n');
  /** Adds the row's styles to a document once. @param {Document} doc */
  function style(doc) {
    if (!doc || typeof doc.createElement !== 'function' || !doc.head || (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID))) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }
  return create({});
}));
