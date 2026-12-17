// Settings on the remote (RM5, D2, D9): the computer's five groups, read from the settings route (R1: the settings model's
// own sections, each row with the remote's decision) and changed through it (R2, the one write path). At phone width the
// groups are a sticky row of tabs that scrolls sideways; at 620 px of its own width (a window 1,100 px wide) and more, a
// list down the left. A row's control follows its kind (a switch, a slider sent once on release, a segmented choice of up
// to three or a list with a check, a text box with Save, a value, a button, a QR code). A row the remote may not change shows its value and
// reason and no control; a computer-only button shows disabled with its reason; a one-way row greys what it may not take
// with "Loosen it at the computer."; a row that asks first opens its confirm under itself. Context and the Commands list
// are drawn by web/phone-context.js. html() is pure; act(), change(), input(), submit(), load() and onEvent() take the
// remote's page ({ui, setUi, get, post, load, sending}); the state lives in ui.rm.settings. In a page this is
// window.AidinalPhoneSettings; load /web/phone-context.js first.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const context = root && root.AidinalPhoneContext ? root.AidinalPhoneContext : hasModule && typeof require === 'function' ? require('./phone-context.js') : null;
  if (!context) throw new Error('Settings on the phone needs /web/phone-context.js, so load it first.');
  const api = build(context);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneSettings = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(context) {
  'use strict';

  const SET_URL = '/api/phone/settings', DNS_KEY = 'phone.connect.dns';
  const DNS_PAGE = 'https://login.tailscale.com/admin/dns';   // lib/phone-connect.js DNS_PAGE, opened on the device
  const REFRESH_MS = 15000;     // D2: the open Settings asks again this often while seen, for usage lines
  const SEGMENTS_MOST = 3;      // more options than this are a list with a check
  const TEXT_MOST = 2000;
  const LONG_VALUE = 18;        // a shown value longer than this goes under its label
  const KEY = /^[a-z][a-zA-Z0-9]{0,40}(?:\.[A-Za-z][A-Za-z0-9_]{0,40}){0,4}$/, HEX = /^#[0-9a-f]{6}$/i;   // the settings model's key; a colour
  const { esc, shortPaths, numsHtml, ask, keysHtml, qrHtml } = context;
  const view = context.patcher('settings');
  const { of: stateOf, patch } = view;
  const WORDS = Object.freeze({
    title: 'Settings', groups: 'Settings groups', loading: 'Looking at the settings on the computer.', unreachable: 'Covort cannot be reached right now.',
    notChanged: 'Covort cannot be reached right now, so nothing changed.', tryAgain: 'Try again', on: 'On', off: 'Off', save: 'Save', cancel: 'Cancel',
    change: 'Change', turnOn: 'Turn on', turnOff: 'Turn off', thisDevice: 'This device', loosen: 'Loosen it at the computer.', saving: 'Saving on the computer.',
    notChosen: 'Not chosen yet', opensHere: 'Opens on this device.', hideKeys: 'Hide the keys', oneLine: 'Type it on one line of at most 2000 characters.',
  });
  // The five groups as web/settings.js lists them on the computer: a hint under each name, its sentence, its empty line.
  const GROUPS = Object.freeze([
    ['account', 'Account', 'You and your sign-ins', 'Who you are, the accounts orbs sign in with, and what each one has used.', 'There is nothing about your account to show yet.'],
    ['preferences', 'Preferences', 'Look, orbs and keys', 'How the orbs look and behave, the keys, and the work folder.', 'There are no preferences to show yet.'],
    ['devices', 'Devices', 'Computers and phones', "This computer, your phones, and your teammates' computers.", 'There are no devices to show yet.'],
    ['workspace', 'Workspace', 'The space and its repo', 'The space new orbs join, and the private repo a team shares.', 'No workspace is set up on this computer yet. Covort sets one up when you join a team.'],
    ['context', 'Context', 'What every orb is told', 'What every orb is told, read from where it lives. It is never sent anywhere except to your own paired devices, when you open it there.', ''],
  ].map(([id, title, hint, say, empty]) => Object.freeze({ id, title, hint, say, empty })));
  const GROUP_IDS = GROUPS.map(g => g.id);
  const COMPUTER_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.8" width="12" height="8.2" rx="1.4"/><path d="M6 13.6h4M8 11v2.6"/></svg>';
  const CHECK_ICON = '<svg class="rs-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 8.6l3 3 6.2-7.2"/></svg>';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const list = v => (Array.isArray(v) ? v : []);
  const str = v => (typeof v === 'string' ? v : '');
  const obj = v => (isObj(v) ? v : {});
  const has = (table, key) => isObj(table) && Object.prototype.hasOwnProperty.call(table, key);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const slug = v => str(v).replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 80);
  const known = g => (GROUP_IDS.includes(g) ? g : GROUP_IDS[0]);
  const groupOf = id => GROUPS.find(g => g.id === id) || GROUPS[0];
  const drop = (table, key) => Object.fromEntries(Object.entries(obj(table)).filter(([k]) => k !== key));
  const fixed = (value, step) => (isNum(value) ? value.toFixed(Math.min(4, (String(step).split('.')[1] || '').length)) : '');
  const fillOf = (row, value) => (isNum(value) && row.max > row.min ? Math.round(((value - row.min) / (row.max - row.min)) * 100) : 0);
  const allowed = (row, value) => !Array.isArray(row.only) || row.only.some(v => v === value);
  const rowOf = (v, key) => (isObj(v) ? list(v.sections).flatMap(s => (isObj(s) ? list(s.rows) : [])).find(r => isObj(r) && r.key === key) : null) || null;
  const said = (st, key, text, tone) => ({ ...obj(st.said), [key]: { tone, text } });
  // A one-way row the remote cannot move the way it would go: a switch it may not flip, or a choice with options it may not take.
  const blockedOf = row => row.remote === 'yes' && (row.kind === 'choice' ? list(row.options).some(o => isObj(o) && !allowed(row, o.value)) : row.kind === 'toggle' && !allowed(row, row.value !== true));

  // ---------- one row, by kind ----------
  const offAttr = (row, st) => (row.disabled === true || st.busy === row.key ? ' disabled' : '');
  const labelId = row => `rs-l-${slug(row.key)}`;

  function switchHtml(row, st) {
    return `<button type="button" class="rs-switch" role="switch" aria-checked="${row.value === true}" aria-labelledby="${labelId(row)}" data-act="rm-set-flip" `
      + `data-key="${esc(row.key)}"${blockedOf(row) ? ' disabled' : offAttr(row, st)}><span class="rs-knob"></span></button>`;
  }

  function sliderHtml(row, st) {
    return `<div class="rs-slide"><input type="range" class="rs-range" min="${esc(row.min)}" max="${esc(row.max)}" step="${esc(row.step)}" value="${esc(row.value)}" `
      + `aria-labelledby="${labelId(row)}" data-act="rm-set-slide" data-key="${esc(row.key)}" style="--fill:${fillOf(row, row.value)}%"${offAttr(row, st)}>`
      + `<output class="num rs-out" data-out="${esc(row.key)}">${esc(fixed(row.value, row.step))}</output></div>`;
  }

  function choiceHtml(row, st) {
    const options = list(row.options).filter(isObj), at = options.findIndex(o => o.value === row.value);
    const one = (o, i, cls, inner) => `<button type="button" role="radio" class="${cls}" aria-checked="${o.value === row.value}" data-act="rm-set-pick" `
      + `data-key="${esc(row.key)}" data-index="${i}"${allowed(row, o.value) ? offAttr(row, st) : ' disabled'}>${inner}</button>`;
    if (options.length <= SEGMENTS_MOST) {
      return `<div class="rs-segs${at < 0 ? ' rs-none' : ''}" role="radiogroup" aria-labelledby="${labelId(row)}" style="--n:${Math.max(1, options.length)};--at:${Math.max(0, at)}">`
        + `${options.map((o, i) => one(o, i, 'rs-opt', esc(o.label))).join('')}</div>`;
    }
    const dot = o => (HEX.test(str(o.color)) ? `<span class="rs-dot" style="--dot:${o.color}" aria-hidden="true"></span>` : '');
    return `<div class="rs-list" role="radiogroup" aria-labelledby="${labelId(row)}">${options.map((o, i) => one(o, i, 'rs-item', `${dot(o)}${esc(o.label)}${CHECK_ICON}`)).join('')}</div>`;
  }

  // A text box keeps what was typed through a refusal, marked, until it is saved.
  function textHtml(row, st) {
    const typed = has(st.typed, row.key) ? str(st.typed[row.key]) : str(row.value);
    const refused = obj(obj(st.said)[row.key]).tone === 'error';
    return `<form class="rs-text" data-act="rm-set-text" data-key="${esc(row.key)}" novalidate><input type="text" class="rs-field" name="value" value="${esc(typed)}" `
      + `placeholder="${esc(row.placeholder)}" aria-labelledby="${labelId(row)}"${refused ? ` aria-invalid="true" aria-describedby="rs-x-${slug(row.key)}"` : ''} `
      + `autocomplete="off" spellcheck="false" maxlength="${TEXT_MOST}" enterkeyhint="done"${offAttr(row, st)}><button type="submit" class="btn"${offAttr(row, st)}>${WORDS.save}</button></form>`;
  }

  // What a row the remote may not change shows instead of a control.
  function valueText(row) {
    if (row.kind === 'toggle') return row.value === true ? WORDS.on : WORDS.off;
    if (row.kind === 'slider') return fixed(row.value, row.step);
    if (row.kind === 'choice') { const o = list(row.options).find(x => isObj(x) && x.value === row.value); return o ? str(o.label) : WORDS.notChosen; }
    return str(row.value) || str(row.placeholder);
  }

  // A value too long to sit beside its label (a sign-in's state, a command line) goes under it instead.
  const underLabel = row => row.remote !== 'yes' && !['button', 'qr', 'text'].includes(row.kind) && row.press !== 'commands' && valueText(row).length > LONG_VALUE;

  function controlHtml(row, st) {
    if (row.kind === 'qr') return qrHtml(row.value, row.code);
    if (underLabel(row)) return '';
    if (row.key === DNS_KEY) return `<a class="btn rs-btn" href="${DNS_PAGE}" target="_blank" rel="noopener noreferrer">${esc(row.value)}</a>`;
    if (row.press === 'commands') return `<button type="button" class="btn rs-btn" data-act="rm-set-keys" aria-expanded="${st.keys === true}">${st.keys === true ? WORDS.hideKeys : esc(row.value)}</button>`;
    if (row.remote !== 'yes') {
      if (row.kind === 'button') return row.remote === 'computer' ? `<button type="button" class="btn rs-btn" disabled aria-describedby="rs-w-${slug(row.key)}">${esc(row.value)}</button>` : '';
      return `<span class="rs-value">${numsHtml(valueText(row))}</span>`;
    }
    if (row.kind === 'toggle') return switchHtml(row, st);
    if (row.kind === 'slider') return sliderHtml(row, st);
    if (row.kind === 'choice') return choiceHtml(row, st);
    if (row.kind === 'text') return textHtml(row, st);
    if (row.kind === 'button') return `<button type="button" class="btn rs-btn" data-act="rm-set-press" data-key="${esc(row.key)}"${offAttr(row, st)}>${esc(row.value)}</button>`;
    return `<span class="rs-value">${numsHtml(row.value)}</span>`;
  }

  function actionWord(row, value) {
    if (row.kind === 'button') return str(row.value) || WORDS.change;
    if (row.kind === 'toggle') return value === true ? WORDS.turnOn : WORDS.turnOff;
    const o = list(row.options).find(x => isObj(x) && x.value === value);
    return o ? str(o.label) : WORDS.change;
  }

  function confirmHtml(row, st) {
    const c = obj(st.confirm), id = `rs-c-${slug(row.key)}`;
    if (c.key !== row.key) return '';
    return `<div class="rs-confirm" role="group" aria-labelledby="${id}"><p id="${id}">${esc(c.say)}</p><div class="rs-acts">`
      + `<button type="button" class="btn" data-act="rm-set-no">${WORDS.cancel}</button><button type="button" class="btn rs-danger" data-act="rm-set-yes" `
      + `data-key="${esc(row.key)}">${esc(actionWord(row, c.value))}</button></div></div>`;
  }

  // A row's words: its label (a person's dot, This device), its say and note, and why the remote may not change it.
  function wordsHtml(row) {
    const dot = HEX.test(str(row.dot)) ? `<span class="rs-dot" style="--dot:${row.dot}" aria-hidden="true"></span>` : '';
    const fact = row.kind === 'shown' || row.kind === 'qr' || row.press === 'commands' || row.key === DNS_KEY;
    const why = row.remote !== 'yes' && str(row.why) && !fact ? `<span class="rs-why" id="rs-w-${slug(row.key)}">${COMPUTER_ICON}${esc(shortPaths(row.why))}</span>` : '';
    const sub = underLabel(row) ? `<span class="rs-value rs-sub">${numsHtml(valueText(row))}</span>` : '';
    return `<div class="rs-what"><span class="rs-label" id="${labelId(row)}">${dot}${esc(row.label)}${row.self === true ? `<span class="rs-tag">${WORDS.thisDevice}</span>` : ''}</span>`
      + `${sub}${str(row.say) ? `<span class="rs-say">${numsHtml(row.say)}</span>` : ''}${str(row.note) ? `<span class="rs-note">${esc(shortPaths(row.note))}</span>` : ''}`
      + `${why}${row.key === DNS_KEY ? `<span class="rs-say">${WORDS.opensHere}</span>` : ''}${blockedOf(row) ? `<span class="rs-loosen">${WORDS.loosen}</span>` : ''}</div>`;
  }

  const STACKED = Object.freeze(['choice', 'text', 'slider', 'qr']);
  function rowHtml(row, st) {
    if (row.remote === 'never' || !KEY.test(str(row.key))) return '';
    const s = obj(obj(st.said)[row.key]), bad = s.tone === 'error';
    const line = str(s.text) ? `<p class="rs-said" data-tone="${bad ? 'error' : 'busy'}" role="${bad ? 'alert' : 'status'}" id="rs-x-${slug(row.key)}">${esc(s.text)}</p>` : '';
    const stacked = (row.remote === 'yes' && STACKED.includes(row.kind)) || row.kind === 'qr' || (row.remote !== 'yes' && row.kind === 'text');
    const keys = row.press === 'commands' && st.keys === true ? keysHtml(st.commands, st.keysError) : '';
    return `<li class="rs-row rs-k-${slug(row.kind)}${stacked ? ' rs-stack' : ''}" data-row="${esc(row.key)}">${wordsHtml(row)}<div class="rs-ctl">${controlHtml(row, st)}</div>`
      + `${line}${confirmHtml(row, st)}${keys}</li>`;
  }

  // ---------- the view ----------
  function sectionsHtml(sections, st, g) {
    const shown = list(sections).filter(isObj).map(s => ({ s, rows: list(s.rows).filter(isObj).map(r => rowHtml(r, st)).filter(Boolean) })).filter(x => x.rows.length);
    if (!shown.length) return `<p class="rs-wait">${esc(g.empty)}</p>`;
    return shown.map(({ s, rows }) => `<section class="rs-sec" aria-labelledby="rs-s-${slug(s.id)}"><h4 class="rs-sec-h" id="rs-s-${slug(s.id)}">${esc(s.title)}</h4>`
      + `${str(s.say) ? `<p class="rs-sec-say">${numsHtml(s.say)}</p>` : ''}<ul class="rs-rows">${rows.join('')}</ul></section>`).join('');
  }

  function tabsHtml(current) {
    const tab = g => `<button type="button" role="tab" id="rs-tab-${g.id}" class="rs-tab" data-act="rm-set-group" data-group="${g.id}" aria-selected="${g.id === current}" `
      + `aria-controls="rs-pane" tabindex="${g.id === current ? 0 : -1}"><span class="rs-tab-name">${g.title}</span><span class="rs-tab-hint">${g.hint}</span></button>`;
    return `<nav class="rs-groups"><div class="rs-seg" role="tablist" aria-label="${WORDS.groups}">${GROUPS.map(tab).join('')}</div></nav>`;
  }

  function bodyHtml(v, st, g, ui) {
    if (g.id === 'context') return context.html(null, ui);
    if (isObj(v) && v.group === g.id) return sectionsHtml(v.sections, st, g);
    if (str(st.error)) return `<p class="rs-error" role="alert">${esc(st.error)}</p><button type="button" class="btn" data-act="rm-set-retry">${WORDS.tryAgain}</button>`;
    return `<p class="rs-wait">${WORDS.loading}</p>`;
  }

  /**
   * Settings as HTML, pure: the five groups and the open group's rows (or Context's files).
   * @param {{group: string, sections?: object[]}|null} answer R1's answer; without sections (a sheet) only its group, then the kept view
   * @param {{rm?: object}} ui ui.rm.settings: group, view, error, confirm {key, value, say}, said, typed, busy, keys, commands
   * @returns {string}
   */
  function html(answer, ui) {
    const st = stateOf(ui), given = isObj(answer) && Array.isArray(answer.sections), v = given ? answer : st.view;
    const g = groupOf(known(str(st.group) || (isObj(answer) ? str(answer.group) : '') || (isObj(v) ? v.group : '')));
    const say = (isObj(v) && g.id !== 'context' ? list(v.groups).find(x => isObj(x) && x.id === g.id && str(x.say)) : null) || g;
    return `<div class="rs" data-rm="settings"><div class="rs-in">${tabsHtml(g.id)}<div class="rs-pane" id="rs-pane" role="tabpanel" aria-labelledby="rs-tab-${g.id}">`
      + `<header class="rs-pane-head"><h3 class="rs-pane-title">${g.title}</h3><p class="rs-pane-say">${esc(say.say)}</p></header>${bodyHtml(v, st, g, ui)}</div></div></div>`;
  }

  // ---------- the remote's page ----------
  const backToPage = page => { if (typeof page.load === 'function') page.load(); };
  const sending = (page, run) => (typeof page.sending === 'function' ? page.sending(run) : run());
  const settled = table => Object.fromEntries(Object.entries(obj(table)).filter(([, s]) => !isObj(s) || s.tone !== 'busy'));
  const withRow = (v, row) => ({ ...v, sections: list(v.sections).map(s => (isObj(s) ? { ...s, rows: list(s.rows).map(r => (isObj(r) && r.key === row.key ? row : r)) } : s)) });

  /**
   * Asks for a group (R1), keeping only the newest answer: a 304 keeps the view, a 401 hands back to the page (which finds
   * it is not paired), a failure says why only when nothing of that group shows. Context also reads its list.
   * @param {object} page the remote's page
   * @param {string} [group] one of the five; the open one when left out
   * @returns {Promise<void>}
   */
  async function load(page, group) {
    const st = stateOf(page.ui), g = known(group || str(st.group)), seq = (Number.isInteger(st.seq) ? st.seq : 0) + 1;
    patch(page, { group: g, seq });
    if (g === 'context') context.load(page);
    const got = await ask(() => page.get(`${SET_URL}?group=${g}`, { etag: isObj(st.view) && st.view.group === g ? str(st.etag) : '' }));
    const now = stateOf(page.ui);
    if (now.seq !== seq || got.status === 304) return;
    if (got.status === 401) { backToPage(page); return; }
    if (got.status === 200 && isObj(got.json) && got.json.group === g && Array.isArray(got.json.sections)) { patch(page, { view: got.json, etag: str(got.etag), error: '', said: settled(now.said) }); return; }
    patch(page, { error: isObj(now.view) && now.view.group === g ? '' : str(obj(got.json).error) || WORDS.unreachable });
  }

  function answered(page, key, value, got) {
    const st = stateOf(page.ui), j = obj(got.json);
    if (got.status === 200 && j.ok === true) {
      const fresh = isObj(j.row) && j.row.key === key && isObj(st.view);
      patch(page, { busy: '', typed: drop(st.typed, key), ...(fresh ? { view: withRow(st.view, j.row) } : {}) });
      if (!fresh) load(page);
      return;
    }
    if (got.status === 202 || j.pending === true) { patch(page, { busy: '', said: said(st, key, str(j.say) || WORDS.saving, 'busy') }); return; }
    if (got.status === 409 && str(j.confirm)) { patch(page, { busy: '', confirm: { key, value, say: j.confirm } }); return; }
    if (got.status === 401) { patch(page, { busy: '' }); backToPage(page); return; }
    patch(page, { busy: '', said: said(st, key, (got.status && str(j.error)) || WORDS.notChanged, 'error') });
  }

  // Sends one change (R2) unless the remote may not make it: a value outside a one-way row's only is refused here, and a
  // row that asks first opens its confirm instead, until yes is pressed.
  async function save(page, key, value, how = {}) {
    const st = stateOf(page.ui), row = rowOf(st.view, key);
    if (!row || row.remote !== 'yes' || row.disabled === true || st.busy === key) return;
    if (!allowed(row, value)) { patch(page, { said: said(st, key, WORDS.loosen, 'error') }); return; }
    if (str(row.confirm) && how.confirmed !== true) { patch(page, { confirm: { key, value, say: row.confirm } }); return; }
    patch(page, { busy: key, confirm: null, said: drop(st.said, key), typed: how.typed ? { ...obj(st.typed), [key]: value } : obj(st.typed) });
    const body = { key, value, ...(how.confirmed === true ? { confirm: true } : {}) };
    await sending(page, async () => answered(page, key, value, await ask(() => page.post(SET_URL, body))));
  }

  /** Brings the open group's tab into view, and the group's top when the sheet was scrolled past it. @param {Document} doc */
  function reveal(doc) {
    const q = s => (doc && typeof doc.querySelector === 'function' ? doc.querySelector(s) : null), tab = q('.rs-tab[aria-selected="true"]'), top = q('.rs');
    if (tab && typeof tab.scrollIntoView === 'function') tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (top && typeof top.getBoundingClientRect === 'function' && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
  }

  const ACTS = Object.freeze({
    'rm-set-group': (page, t) => { const g = str(t.dataset.group); if (GROUP_IDS.includes(g)) { patch(page, { group: g, confirm: null, keys: false }); load(page, g); reveal(t.ownerDocument); } },
    'rm-set-flip': (page, t, row) => { if (row) save(page, row.key, row.value !== true); },
    // An option by its place in the row's own list, never by a value the page sends.
    'rm-set-pick': (page, t, row) => { const i = str(t.dataset.index), o = row && /^\d{1,2}$/.test(i) ? list(row.options)[Number(i)] : null; if (isObj(o) && o.value !== row.value) save(page, row.key, o.value); },
    'rm-set-press': (page, t, row) => { if (row && row.kind === 'button') save(page, row.key, true); },
    'rm-set-yes': page => { const c = obj(stateOf(page.ui).confirm); if (str(c.key)) save(page, c.key, c.value, { confirmed: true }); },
    'rm-set-no': page => patch(page, { confirm: null }),
    // Commands opens under its row and reads every key once (R3); pressed again it closes.
    'rm-set-keys': page => { const open = stateOf(page.ui).keys !== true; patch(page, { keys: open, keysError: '' }); if (open) context.loadKeys(page, view); },
    'rm-set-retry': page => { patch(page, { error: '' }); load(page); },
  });

  /**
   * A tap on one of this view's controls (data-act rm-set-*), or on the Context group's (rm-ctx-*, handed on).
   * @param {object} page the remote's page
   * @param {{dataset: object, disabled?: boolean, closest?: Function, ownerDocument?: Document}} el
   * @returns {boolean} true when the tap was this view's
   */
  function act(page, el) {
    const t = el && typeof el.closest === 'function' ? el.closest('[data-act]') : el;
    const what = t && isObj(t.dataset) ? str(t.dataset.act) : '';
    if (what.startsWith('rm-ctx-')) return context.act(page, t);
    if (!has(ACTS, what)) return false;
    if (t.disabled !== true) ACTS[what](page, t, rowOf(stateOf(page.ui).view, str(t.dataset.key)));
    return true;
  }

  const isSlider = el => Boolean(el && isObj(el.dataset) && el.dataset.act === 'rm-set-slide');
  /** A slider let go (its change event): the value is sent once, as a number. @returns {boolean} true when it was ours */
  function change(page, el) {
    if (isSlider(el) && isNum(Number(el.value))) save(page, str(el.dataset.key), Number(el.value));
    return isSlider(el);
  }

  /** A slider moving (its input event): only its number and fill change on the page; nothing is sent. @returns {boolean} */
  function input(page, el) {
    if (!isSlider(el)) return false;
    const row = rowOf(stateOf(page.ui).view, str(el.dataset.key)), value = Number(el.value);
    const out = el.parentNode && typeof el.parentNode.querySelector === 'function' ? el.parentNode.querySelector('output') : null;
    if (row && out) out.textContent = fixed(value, row.step);
    if (row && el.style && typeof el.style.setProperty === 'function') el.style.setProperty('--fill', `${fillOf(row, value)}%`);
    return true;
  }

  /** A text row's form sent, by Save or Enter: its words go as one line. @returns {boolean} true when it was ours */
  function submit(page, form) {
    if (!form || !isObj(form.dataset) || form.dataset.act !== 'rm-set-text') return false;
    const box = typeof form.querySelector === 'function' ? form.querySelector('input') : null;
    const value = box ? str(box.value) : '', key = str(form.dataset.key), st = stateOf(page.ui);
    if (value.length > TEXT_MOST || /[\u0000-\u001f\u007f]/.test(value)) patch(page, { typed: { ...obj(st.typed), [key]: value }, said: said(st, key, WORDS.oneLine, 'error') });
    else save(page, key, value, { typed: true });
    return true;
  }

  /** The stream's settings event (a setting was saved) looks again at the open group, while Settings is the open sheet. @returns {boolean} */
  function onEvent(page, name) {
    const open = name === 'settings' && isObj(page.ui) && isObj(page.ui.sheet) && page.ui.sheet.kind === 'settings';
    if (open) load(page);
    return open;
  }

  const STYLE_ID = 'rs-style', FACE = '"Segoe UI",system-ui,sans-serif', EASE = 'cubic-bezier(.2,.9,.25,1)';
  // The phone page's colours (phone.html :root): --bg, --panel, --line, --edge, --text, --muted, --soft, --mint, --bad.
  const STYLE = [
    '.rs{container:rs/inline-size}.rs .num{font-family:Consolas,ui-monospace,monospace;font-variant-numeric:tabular-nums}',
    // The groups: a sticky row of tabs that scrolls sideways at phone width
    '.rs-groups{position:sticky;top:-1px;z-index:4;margin:0 calc(-1 * var(--rs-bleed,16px)) 4px;padding:6px var(--rs-bleed,16px) 14px;overflow-x:auto;overscroll-behavior-x:contain;',
    'scrollbar-width:none;background:linear-gradient(to bottom,var(--bg) 74%,#0a0f0e00)}.rs-groups::-webkit-scrollbar{display:none}',
    // its far edge fades, so a group past the edge reads as more to the side
    '.rs-groups{-webkit-mask-image:linear-gradient(to right,transparent,#000 12px,#000 calc(100% - 36px),transparent);',
    'mask-image:linear-gradient(to right,transparent,#000 12px,#000 calc(100% - 36px),transparent)}',
    '.rs-seg{display:flex;gap:2px;width:max-content;min-width:100%;padding:3px;border:1px solid var(--line);border-radius:13px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff06}',
    `.rs-tab{flex:1 0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:40px;padding:0 14px;border:0;border-radius:10px;background:none;color:var(--muted);`,
    `font:600 14px/1 ${FACE};white-space:nowrap;transition:color .2s ease,background-color .28s ${EASE},box-shadow .28s ${EASE}}.rs-tab:focus-visible{outline-offset:-2px}.rs-tab-hint{display:none}`,
    '.rs-tab[aria-selected="true"]{color:var(--text);background:#1b2923;box-shadow:0 2px 6px -1px #00000099,inset 0 0 0 1px #34493f}',
    '.rs-pane-head{margin:2px 4px 20px}.rs-pane-title{display:none;margin:0 0 6px;font:normal 25px/1.2 Georgia,serif;letter-spacing:-.02em;color:var(--text)}',
    '.rs-pane-say,.rs-sec-say{margin:0;max-width:62ch;color:var(--muted);font-size:13.5px;line-height:1.45}.rs-sec-say{margin:0 4px 10px;font-size:13px}',
    // Sections: a Georgia heading over one panel of rows, each 48 px at least
    '.rs-sec{margin:0 0 28px}.rs-sec-h{margin:0 4px 3px;font:normal 17px/1.3 Georgia,serif;letter-spacing:-.01em;color:var(--soft)}',
    '.rs-rows{list-style:none;margin:0;padding:0 14px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(180deg,#111b18,#0c1312);box-shadow:0 14px 28px -22px #000,inset 0 1px 0 #ffffff0a}',
    '.rs-row{display:flex;flex-wrap:wrap;align-items:center;column-gap:14px;row-gap:10px;min-height:48px;padding:12px 0;border-bottom:1px solid #1d2925}.rs-row:last-child{border-bottom:0}',
    '.rs-what{flex:1 1 150px;min-width:0;display:flex;flex-direction:column;gap:3px}.rs-label{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;font-size:15px;line-height:1.3;color:var(--text)}',
    '.rs-say,.rs-note,.rs-why,.rs-loosen{font-size:13px;line-height:1.45;overflow-wrap:anywhere}.rs-say,.rs-why{color:var(--muted)}.rs-note{color:var(--soft)}.rs-loosen{color:#c9b089}',
    '.rs-why{display:flex;align-items:flex-start;gap:7px}.rs-why svg{flex:none;width:14px;height:14px;margin-top:2px;fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}',
    '.rs-ctl{flex:0 1 auto;display:flex;align-items:center;justify-content:flex-end;gap:10px;min-width:0;max-width:100%}.rs-stack .rs-ctl{flex:1 1 100%;justify-content:stretch}',
    '.rs-value{font-size:14.5px;line-height:1.35;color:var(--soft);text-align:right;overflow-wrap:anywhere}.rs-stack .rs-value,.rs-value.rs-sub{text-align:left}.rs-ctl:empty{display:none}',
    '.rs-btn{min-height:40px;text-decoration:none}.rs-btn:disabled{opacity:.45}',
    `.rs-tag{padding:2px 8px 3px;border:1px solid #3e6a53;border-radius:999px;color:var(--mint);font:600 11px/1.2 ${FACE}}.rs-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dot)}`,
    // An iOS switch, a slider with its number, a segmented choice whose thumb slides, a list with a check
    '.rs-switch{position:relative;flex:none;width:51px;height:31px;padding:0;border:0;border-radius:999px;background:#26332e;box-shadow:inset 0 0 0 1px #34463e;transition:background-color .25s ease}',
    `.rs-knob{position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#eef3f0;box-shadow:0 3px 8px #00000066,0 1px 1px #00000040;transition:transform .3s ${EASE}}`,
    '.rs-switch[aria-checked="true"]{background:var(--mint);box-shadow:none}.rs-switch[aria-checked="true"] .rs-knob{transform:translateX(20px);background:#fff}.rs-switch:disabled{opacity:.4;cursor:default}',
    '.rs-slide{display:flex;align-items:center;gap:14px;width:100%}.rs-range{flex:1;min-width:0;height:30px;margin:0;background:none;-webkit-appearance:none;appearance:none}',
    '.rs-range::-webkit-slider-runnable-track{height:4px;border-radius:999px;background:linear-gradient(to right,var(--mint) var(--fill,0%),#2a3833 var(--fill,0%))}',
    '.rs-range::-webkit-slider-thumb{-webkit-appearance:none;width:26px;height:26px;margin-top:-11px;border-radius:50%;background:#eef3f0;box-shadow:0 3px 8px #00000073,0 0 0 .5px #00000059}',
    '.rs-range::-moz-range-track{height:4px;border-radius:999px;background:#2a3833}.rs-range::-moz-range-progress{height:4px;border-radius:999px;background:var(--mint)}',
    '.rs-range::-moz-range-thumb{width:26px;height:26px;border:0;border-radius:50%;background:#eef3f0;box-shadow:0 3px 8px #00000073}.rs-range:focus-visible{outline-offset:4px}',
    '.rs-out{min-width:3.2ch;font-size:15px;color:var(--text);text-align:right}',
    '.rs-segs{position:relative;display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));width:100%;padding:3px;border:1px solid var(--line);border-radius:12px;background:#0a100f}',
    '.rs-segs::before{content:"";position:absolute;top:3px;bottom:3px;left:3px;width:calc((100% - 6px) / var(--n));border-radius:9px;background:#1d2c26;',
    `box-shadow:0 2px 6px -1px #000000a6,inset 0 0 0 1px #3a5246;transform:translateX(calc(var(--at) * 100%));transition:transform .32s ${EASE}}.rs-segs.rs-none::before{display:none}`,
    `.rs-opt{position:relative;z-index:1;min-height:42px;padding:6px 8px;border:0;border-radius:9px;background:none;color:var(--muted);font:600 13.5px/1.25 ${FACE};text-wrap:balance}`,
    '.rs-opt[aria-checked="true"]{color:var(--text)}.rs-opt:disabled,.rs-item:disabled{color:#5f7269;cursor:default}.rs-opt[aria-checked="true"]:disabled{color:#a3b5ac}',
    '.rs-list{display:flex;flex-direction:column;width:100%;border:1px solid var(--line);border-radius:12px;background:#0a100f;overflow:hidden}',
    '.rs-item{display:flex;align-items:center;gap:10px;min-height:46px;padding:0 14px;border:0;border-bottom:1px solid #1d2925;background:none;color:var(--text);font-size:15px;text-align:left}',
    '.rs-item:last-child{border-bottom:0}.rs-item:active{background:#16211d}.rs-item[aria-checked="true"] .rs-check{opacity:1}',
    '.rs-check{width:16px;height:16px;margin-left:auto;fill:none;stroke:var(--mint);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;opacity:0}',
    // A text box with Save, what was said under a row, and a confirm that opens in place
    '.rs-text{display:flex;gap:10px;width:100%}.rs-field{flex:1;min-width:0;height:44px;padding:0 14px;border:1px solid var(--edge);border-radius:11px;background:var(--panel);color:var(--text);font-size:16px}',
    '.rs-field:focus{outline:none;border-color:var(--mint);box-shadow:0 0 0 3px #c2efd02e}.rs-field[aria-invalid="true"]{border-color:var(--bad)}',
    '.rs-said{flex:1 1 100%;margin:-2px 0 0;font-size:13px;line-height:1.45}.rs-said[data-tone="error"]{color:var(--bad)}.rs-said[data-tone="busy"]{color:var(--soft)}',
    '.rs-confirm{flex:1 1 100%;padding:13px 14px 14px;border:1px solid #4d3a2c;border-radius:12px;background:linear-gradient(180deg,#1b1511,#120f0c);box-shadow:0 12px 24px -18px #000;',
    'animation:rs-in .28s cubic-bezier(.16,1,.3,1)}@keyframes rs-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}',
    '.rs-confirm p{margin:0 0 12px;font-size:14.5px;line-height:1.45;color:var(--text)}.rs-acts{display:flex;justify-content:flex-end;gap:9px}',
    '.rs-danger{border-color:#8a5140;background:#2a1713;color:#ffc4b6;font-weight:600}.rs-danger:active{background:#361d17}',
    '.rs-wait{margin:8px 4px 14px;color:var(--muted)}.rs-error{margin:8px 4px 12px;color:var(--bad)}',
    '@media (hover:hover){.rs-tab:hover{color:var(--text)}.rs-item:not(:disabled):hover,.rs-opt:not(:disabled):hover{color:var(--text);background:#ffffff08}}',
    // Wide (an iPad, another computer's browser): the groups as a list down the left, as the computer's Settings window has them
    '@container rs (min-width:620px){.rs-in{display:grid;grid-template-columns:180px minmax(0,1fr);gap:30px;align-items:start;max-width:980px;margin:0 auto}',
    '.rs-groups{top:12px;margin:0;padding:0;overflow:visible;background:none;-webkit-mask-image:none;mask-image:none}.rs-seg{flex-direction:column;gap:4px;width:auto;min-width:0;padding:0;border:0;background:none;box-shadow:none}',
    '.rs-tab{align-items:flex-start;gap:4px;min-height:54px;padding:10px 12px 11px;text-align:left;white-space:normal}.rs-tab-name{font:normal 16px/1.2 Georgia,serif;color:#c9d5cf}',
    `.rs-tab-hint{display:block;font:12px/1.3 ${FACE};color:var(--muted)}.rs-pane-title{display:block}.rs-stack .rs-what{flex-basis:100%}.rs-stack .rs-ctl{max-width:520px}`,
    '.rs-tab[aria-selected="true"]{background:linear-gradient(180deg,#16201e,#111917);box-shadow:inset 0 0 0 1px var(--line),0 6px 18px -10px #000000e6}.rs-tab[aria-selected="true"] .rs-tab-name{color:#f4f8f6}}',
    '@media (prefers-reduced-motion:reduce){.rs-switch,.rs-knob,.rs-segs::before,.rs-tab{transition:none}.rs-confirm{animation:none}}',
  ].join('');

  /** Adds the view's styles and the Context view's to a document once, and keeps its place through repaints. @param {Document} doc */
  function style(doc) {
    context.style(doc);
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
    context.keepPlace(doc, '.rs', '.rs-groups');
  }

  return Object.freeze({ html, act, change, input, submit, load, onEvent, reveal, style, WORDS, GROUPS, REFRESH_MS, STYLE });
}));
