// The settings page (settings.html): the sections parts add, drawn from data, and the Commands list. The page reaches
// the shell only through window.aidinal.call and window.aidinal.on (preload.js). A change goes to the settings.set door
// and the page draws again from its answer, so it always shows the settings as they are saved. A setting the shell
// refuses says why in its own row, tied to its control, and a refused path stays in its box through every redraw until
// it is saved or edited. A change made from a paired device (settings.changed with its key and from) shows "Changed
// from iPhone." under its row for 8 seconds (RM, D2). sectionsHtml and commandsHtml are plain functions of data, so
// tests run them under Node; everything they show is escaped.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalSettingsPage = api;
  if (!hasModule && typeof document === 'object' && document) api.boot(root, document);
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const OUTSIDE = "This page opens from Covort's tray menu.";
  const NO_ANSWER = 'Covort did not answer, so try again.';
  const NO_SETTINGS = 'There are no settings to show yet.';
  const NO_KEYS = 'There are no keys to show yet.';
  const FOOT = 'This list comes from the same file that drives the keys, so it is always current.';
  const TITLES = Object.freeze({ settings: ['Settings', 'Covort settings'], commands: ['Commands', 'Covort commands'] });
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const HEX = /^#[0-9a-f]{6}$/i;
  const CONTEXT_SAY = 'What every orb is told, read from where it lives. It is never sent anywhere except to your own paired devices, when you open it there.';
  // How long "Changed from iPhone." stays under a row, and the longest device name the page shows.
  const CHANGED_MS = 8000;
  const FROM_MAX = 60;
  const STYLE_ID = 'settings-changed-style';
  // The line's own look: mint, as the page's ok status is, with a small dot; it rises into place once, unless the
  // person asked for less motion.
  const CHANGED_CSS = '.changed { display: inline-flex; align-items: center; gap: 7px; margin-top: 3px; font-size: 12.75px; color: var(--mint, #c2efd0);'
    + ' animation: changed-in .34s cubic-bezier(.16, 1, .3, 1); }'
    + ' .changed-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; box-shadow: 0 1px 4px -1px rgba(194, 239, 208, .7); }'
    + ' @keyframes changed-in { from { opacity: .35; transform: translateY(2px); } to { opacity: 1; transform: none; } }'
    + ' @media (prefers-reduced-motion: reduce) { .changed { animation: none; } }';
  // The five groups the list on the left shows, as lib/settings-model.js GROUPS has them (a test holds the two equal):
  // a line under each name to scan by, the sentence at the top of its pane, and what an empty one says.
  const GROUPS = Object.freeze([
    { id: 'account', title: 'Account', hint: 'You and your sign-ins', say: 'Who you are, the accounts orbs sign in with, and what each one has used.',
      empty: 'There is nothing about your account to show yet.' },
    { id: 'preferences', title: 'Preferences', hint: 'Look, orbs and keys', say: 'How the orbs look and behave, the keys, and the work folder.',
      empty: 'There are no preferences to show yet.' },
    { id: 'devices', title: 'Devices', hint: 'Computers and phones', say: "This computer, your phones, and your teammates' computers.",
      empty: 'There are no devices to show yet.' },
    { id: 'workspace', title: 'Workspace', hint: 'The space and its repo', say: 'The space new orbs join, and the private repo a team shares.',
      empty: 'No workspace is set up on this computer yet. Covort sets one up when you join a team.' },
    { id: 'context', title: 'Context', hint: 'What every orb is told', say: CONTEXT_SAY, empty: 'There is nothing to show yet.' },
  ].map(g => Object.freeze(g)));
  // The Context group's pane is drawn by web/context-page.js from its own doors, not from settings rows.
  const CONTEXT = 'context';
  const GROUP_IDS = GROUPS.map(g => g.id);
  const FALLBACK_GROUP = 'preferences';
  const STEPS = Object.freeze({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 });
  const QR_PATH = /^(?:M\d{1,3} \d{1,3}h\d{1,3}v1h-\d{1,3}z){0,4000}$/;
  const QR_BOX_MAX = 120;
  // A shown value longer than this (the line to send, for one) runs under its words, left-aligned and selectable.
  const LONG_SHOWN = 60;
  const isLong = row => row.kind === 'shown' && String(row.value).length > LONG_SHOWN;

  const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const has = (table, key) => isPlain(table) && Object.prototype.hasOwnProperty.call(table, key);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const slug = v => String(v || '').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 60);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const decimals = step => (String(step).split('.')[1] || '').length;
  const fixed = (value, step) => (isNum(value) ? value.toFixed(Math.min(4, decimals(step))) : '');
  const fill = row => (isNum(row.value) && row.max > row.min ? Math.round(((row.value - row.min) / (row.max - row.min)) * 100) : 0);
  const off = row => (row.disabled === true ? ' disabled' : '');
  // Where the sentence about a refused setting is, so its control can point at it.
  const reasonId = key => `x-${slug(key)}`;
  const refusalOf = (refused, key) => (has(refused, key) && isPlain(refused[key]) ? refused[key] : null);

  // ---------- drawing, from data ----------

  // tie is the aria-describedby that points a refused control at its reason, or ''.
  function toggleHtml(row, id, tie) {
    return `<button type="button" class="switch" role="switch" aria-checked="${row.value === true}" aria-labelledby="${id}"${tie} data-key="${esc(row.key)}"${off(row)}><span class="knob"></span></button>`;
  }

  function sliderHtml(row, id, tie) {
    return `<input type="range" class="slider" min="${esc(row.min)}" max="${esc(row.max)}" step="${esc(row.step)}" value="${esc(row.value)}" aria-labelledby="${id}"${tie} `
      + `data-key="${esc(row.key)}" style="--fill:${fill(row)}%"${off(row)}><output class="num" data-out="${esc(row.key)}">${esc(fixed(row.value, row.step))}</output>`;
  }

  function choiceHtml(row, id, tie) {
    const options = (Array.isArray(row.options) ? row.options : []).filter(isPlain).map((o, i) => {
      const color = HEX.test(String(o.color)) ? o.color : '';
      return `<button type="button" class="opt" aria-pressed="${o.value === row.value}" data-key="${esc(row.key)}" data-choice="${esc(o.value)}" data-index="${i}"`
        + `${color ? ` style="--dot:${color}"` : ''}${off(row)}>${color ? '<span class="dot" aria-hidden="true"></span>' : ''}${esc(o.label)}</button>`;
    });
    return `<div class="choice" role="group" aria-labelledby="${id}"${tie}>${options.join('')}</div>`;
  }

  // A refused path stays in its box, as it was typed, marked as refused.
  function textHtml(row, id, tie, said) {
    const value = said && typeof said.value === 'string' ? said.value : row.value;
    return `<input type="text" class="field" value="${esc(value)}" placeholder="${esc(row.placeholder)}" spellcheck="false" autocomplete="off" `
      + `aria-labelledby="${id}"${tie}${said ? ' aria-invalid="true"' : ''} data-key="${esc(row.key)}"${off(row)}>`;
  }

  // An address as a QR code, drawn from the path the model made (lib/settings-model.js), with the address under it.
  // A code that is not plainly a path and a box is left out; the address still shows.
  function qrHtml(row) {
    const c = isPlain(row.code) ? row.code : null;
    const good = c && Number.isInteger(c.box) && c.box > 0 && c.box <= QR_BOX_MAX && typeof c.d === 'string' && QR_PATH.test(c.d);
    const svg = good ? `<svg class="qr" viewBox="0 0 ${c.box} ${c.box}" role="img" aria-label="A QR code of ${esc(row.value)}" shape-rendering="crispEdges">`
      + `<rect width="${c.box}" height="${c.box}" fill="#f2f6f3"/><path d="${c.d}" fill="#0b120f"/></svg>` : '';
    // The address breaks only after a dot or a slash, so a line never ends inside a word or leaves one letter alone.
    return `<div class="qr-wrap">${svg}<span class="qr-address">${esc(row.value).replace(/[./]/g, '$&<wbr>')}</span></div>`;
  }

  function controlHtml(row, id, said) {
    const tie = said ? ` aria-describedby="${reasonId(row.key)}"` : '';
    if (row.kind === 'qr') return qrHtml(row);
    if (row.kind === 'toggle') return toggleHtml(row, id, tie);
    if (row.kind === 'slider') return sliderHtml(row, id, tie);
    if (row.kind === 'choice') return choiceHtml(row, id, tie);
    if (row.kind === 'text') return textHtml(row, id, tie, said);
    if (row.kind === 'button') return `<button type="button" class="btn" data-key="${esc(row.key)}"${row.press ? ` data-press="${esc(row.press)}"` : ''}${tie}${off(row)}>${esc(row.value)}</button>`;
    return isLong(row) ? `<span class="shown long" tabindex="0" aria-labelledby="${id}">${esc(row.value)}</span>` : `<span class="shown">${esc(row.value)}</span>`;
  }

  // "Changed from iPhone." under a row a paired device changed a moment ago, or ''.
  function changedHtml(changed, key) {
    const from = has(changed, key) && typeof changed[key] === 'string' ? changed[key] : '';
    return from ? `<span class="changed"><span class="changed-dot" aria-hidden="true"></span>Changed from ${esc(from)}.</span>` : '';
  }

  // A refused setting's reason sits in its own row: under the words beside a switch, a slider or a choice, and under the
  // box in a text row, which runs down the page.
  function rowHtml(row, refused, changed) {
    const id = `r-${slug(row.key)}`;
    const said = refusalOf(refused, row.key);
    const reason = said ? `<span class="refused" id="${reasonId(row.key)}">${esc(said.error)}</span>` : '';
    const under = row.kind === 'text';
    const dot = HEX.test(String(row.dot)) ? `<span class="dot" aria-hidden="true" style="--dot:${row.dot}"></span>` : '';
    const label = dot ? `<span class="label with-dot" id="${id}">${dot}${esc(row.label)}</span>` : `<span class="label" id="${id}">${esc(row.label)}</span>`;
    const words = `<div class="what">${label}${row.say ? `<span class="say">${esc(row.say)}</span>` : ''}`
      + `${row.note ? `<span class="note">${esc(row.note)}</span>` : ''}${changedHtml(changed, row.key)}${under ? '' : reason}</div>`;
    return `<li class="row kind-${slug(row.kind)}${isLong(row) ? ' long' : ''}" data-row="${esc(row.key)}">${words}<div class="control">${controlHtml(row, id, said)}</div>${under ? reason : ''}</li>`;
  }

  /**
   * The settings sections as HTML: a heading and rows for each, every row drawn by its kind.
   * @param {Array<{id: string, title: string, say?: string, rows: object[]}>} sections
   * @param {Object<string, {error: string, value?: string}>} [refused] what the shell refused, by key: the reason, and
   *   for a text row the text that was typed
   * @param {{level?: 2|3, empty?: string, changed?: Object<string, string>}} [o] the level of each section's heading,
   *   what an empty list says, and the rows a paired device changed a moment ago: the device's name, by key
   * @returns {string}
   */
  function sectionsHtml(sections, refused, o = {}) {
    const h = o.level === 3 ? 'h3' : 'h2';
    const list = (Array.isArray(sections) ? sections : []).filter(s => isPlain(s) && Array.isArray(s.rows));
    if (!list.length) return `<p class="empty">${esc(o.empty || NO_SETTINGS)}</p>`;
    return list.map(s => {
      const id = `s-${slug(s.id)}`;
      return `<section class="group" aria-labelledby="${id}"><${h} id="${id}">${esc(s.title)}</${h}>${s.say ? `<p class="group-say">${esc(s.say)}</p>` : ''}`
        + `<ul class="rows">${s.rows.filter(isPlain).map(row => rowHtml(row, refused, o.changed)).join('')}</ul></section>`;
    }).join('');
  }

  const groupOf = s => (GROUP_IDS.includes(s.group) ? s.group : FALLBACK_GROUP);
  const knownGroup = id => (GROUP_IDS.includes(id) ? id : GROUP_IDS[0]);

  function sideHtml(current) {
    const items = GROUPS.map(g => {
      const on = g.id === current;
      return `<button type="button" class="side-item" role="tab" id="t-${g.id}" aria-selected="${on}" aria-controls="g-${g.id}" tabindex="${on ? 0 : -1}" data-section="${g.id}">`
        + `<span class="side-name">${esc(g.title)}</span><span class="side-hint">${esc(g.hint)}</span></button>`;
    });
    return `<nav class="side" role="tablist" aria-orientation="vertical" aria-label="Settings sections">${items.join('')}</nav>`;
  }

  /**
   * The settings view: the list of the five groups, and each group's pane with its sections, only the current one in
   * view. A section whose group the page does not know is shown in Preferences.
   * @param {Array<{id: string, title: string, group?: string, say?: string, rows: object[]}>} sections
   * @param {object} [refused] as sectionsHtml takes it
   * @param {string} [current] the group in view; Account when it is not one of the five
   * @param {Object<string, string>} [bodies] a group's pane drawn by its own view instead of from rows, by group id
   * @param {Object<string, string>} [changed] the rows a paired device changed a moment ago: the device, by key
   * @returns {string}
   */
  function groupsHtml(sections, refused, current, bodies = {}, changed = {}) {
    const now = knownGroup(current);
    const list = (Array.isArray(sections) ? sections : []).filter(s => isPlain(s) && Array.isArray(s.rows));
    const panes = GROUPS.map(g => {
      const mine = list.filter(s => groupOf(s) === g.id);
      const body = has(bodies, g.id) && typeof bodies[g.id] === 'string' ? bodies[g.id] : sectionsHtml(mine, refused, { level: 3, empty: g.empty, changed });
      return `<section class="pane" role="tabpanel" id="g-${g.id}" aria-labelledby="t-${g.id}"${g.id === now ? '' : ' hidden'}>`
        + `<header class="pane-head"><h2 class="pane-title" id="h-${g.id}">${esc(g.title)}</h2><p class="pane-say">${esc(g.say)}</p></header>`
        + `${body}</section><!--/g-${g.id}-->`;
    });
    return `<div class="split">${sideHtml(now)}<div class="panes">${panes.join('')}</div></div>`;
  }

  function commandRow(r) {
    const caps = (Array.isArray(r.keys) ? r.keys : []).map(k => `<kbd class="cap">${esc(k)}</kbd>`).join('');
    return `<li class="row"><div class="what"><span class="label">${esc(r.label)}</span>${r.note ? `<span class="say">${esc(r.note)}</span>` : ''}</div>`
      + `<div class="keys">${caps}${r.after ? `<span class="after">${esc(r.after)}</span>` : ''}</div></li>`;
  }

  /**
   * The Commands list as HTML: each group's rows with their keys as keycaps.
   * @param {{groups: Array<{id: string, title: string, note?: string, rows: object[]}>}} list
   * @returns {string}
   */
  function commandsHtml(list) {
    const groups = (isPlain(list) && Array.isArray(list.groups) ? list.groups : []).filter(g => isPlain(g) && Array.isArray(g.rows) && g.rows.length);
    if (!groups.length) return `<p class="empty">${NO_KEYS}</p>`;
    return groups.map(g => {
      const id = `c-${slug(g.id)}`;
      return `<section class="group" aria-labelledby="${id}"><h2 id="${id}">${esc(g.title)}</h2>${g.note ? `<p class="group-say">${esc(g.note)}</p>` : ''}`
        + `<ul class="rows">${g.rows.filter(isPlain).map(commandRow).join('')}</ul></section>`;
    }).join('') + `<p class="foot">${FOOT}</p>`;
  }

  // ---------- the live page ----------
  // One page is one record: its elements, the shell, and its state. The state is replaced on every change, never edited
  // in place; refused holds, by key, what the shell refused: the sentence that says why, and for a path the text typed.

  const errorOf = answer => (isPlain(answer) && typeof answer.error === 'string' && answer.error ? answer.error : NO_ANSWER);
  const without = (table, key) => Object.freeze(Object.fromEntries(Object.entries(table).filter(([k]) => k !== key)));
  const isField = el => Boolean(el && el.classList && el.classList.contains('field'));

  // Draws a pane again and gives the keyboard back to the control that had it, with what was being typed in a box and
  // where its caret was, so a redraw never takes text from under the person's fingers.
  function redraw(doc, pane, html) {
    const active = doc.activeElement;
    const data = active && active.dataset ? active.dataset : {};
    const typing = isField(active) ? { value: active.value, start: active.selectionStart, end: active.selectionEnd } : null;
    pane.innerHTML = html;
    if (data.section && !data.key && pane.querySelector) { focusOn(pane, `[data-section="${data.section}"]`); return; }
    if (data.ctx && /^[a-f0-9]{12}$/.test(data.id || '') && /^\w+$/.test(data.ctx) && pane.querySelector) {
      focusOn(pane, `[data-ctx="${data.ctx}"][data-id="${data.id}"]${/^(prev|next)$/.test(data.dir || '') ? `[data-dir="${data.dir}"]` : ''}`);
      return;
    }
    if (!data.key || !pane.querySelector) return;
    const again = pane.querySelector(`[data-key="${data.key}"]${data.index ? `[data-index="${data.index}"]` : ''}`);
    if (!again) return;
    if (typing) again.value = typing.value;
    if (typeof again.focus === 'function') again.focus();
    if (typing && isNum(typing.start) && typeof again.setSelectionRange === 'function') again.setSelectionRange(typing.start, typing.end);
  }

  function focusOn(pane, selector) {
    const el = pane.querySelector(selector);
    if (el && typeof el.focus === 'function') el.focus();
  }

  // section is the group in view; anchor is a section a deep link asked to bring into view once it is drawn; changed
  // holds, by key, the device that changed a row a moment ago, and timers the clock that takes each line away.
  function newPage(root, doc, shell) {
    const el = id => doc.getElementById(id);
    return { root, doc, shell, panes: { settings: el('settings'), commands: el('commands') }, status: el('status'), title: el('title'), context: null, timers: new Map(),
      state: Object.freeze({ view: 'settings', section: GROUP_IDS[0], anchor: '', sections: [], commands: null, seq: 0, refused: Object.freeze({}), changed: Object.freeze({}) }) };
  }

  // The line's style, added to the page once.
  function addStyle(doc) {
    if (!doc || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CHANGED_CSS;
    doc.head.appendChild(style);
  }

  // web/context-page.js: required under Node, and loaded before this script in settings.html.
  function contextApi() {
    if (typeof require === 'function') { try { return require('./context-page'); } catch { return null; } }
    const api = typeof globalThis === 'object' ? globalThis.AidinalContextPage : null;
    return api && typeof api.createView === 'function' ? api : null;
  }

  // The Context group's list is read only while that group is in view: when it is chosen, opened at, or looked at again.
  function loadContext(page) {
    if (page.context && page.state.view === 'settings' && page.state.section === CONTEXT) page.context.load();
  }

  const update = (page, change) => { page.state = Object.freeze({ ...page.state, ...change }); };
  const rowOf = (page, key) => page.state.sections.flatMap(s => (Array.isArray(s.rows) ? s.rows : [])).find(r => r.key === key);

  // A file open in Context keeps where its text was scrolled to through a redraw of the same part.
  function keepReadingPlace(pane, draw) {
    const find = () => (pane && typeof pane.querySelector === 'function' ? pane.querySelector('pre.text') : null);
    const was = find();
    const kept = was && was.scrollTop > 0 ? { label: was.getAttribute('aria-label'), top: was.scrollTop } : null;
    draw();
    const now = kept ? find() : null;
    if (now && now.getAttribute('aria-label') === kept.label) now.scrollTop = kept.top;
  }

  // Draws the settings view, then brings a deep link's section into view, once.
  function drawSettings(page) {
    const bodies = page.context ? { [CONTEXT]: page.context.html() } : {};
    const html = groupsHtml(page.state.sections, page.state.refused, page.state.section, bodies, page.state.changed);
    keepReadingPlace(page.panes.settings, () => redraw(page.doc, page.panes.settings, html));
    const anchor = page.state.anchor;
    if (!anchor) return;
    update(page, { anchor: '' });
    const target = page.doc.getElementById(`s-${slug(anchor)}`);
    if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
  }

  // Shows another group, from the top of the page, and gives it the keyboard when the list had it.
  function select(page, id, keyboard) {
    if (!GROUP_IDS.includes(id) || page.state.view !== 'settings') return;
    update(page, { section: id, anchor: '' });
    drawSettings(page);
    if (typeof page.root.scrollTo === 'function') page.root.scrollTo(0, 0);
    if (keyboard) focusOn(page.panes.settings, `[data-section="${id}"]`);
    loadContext(page);
  }

  // Up and Left go to the group before, Down and Right to the next, round the ends; Home and End to the first and last.
  function onSideKey(page, e) {
    const tab = e.target && e.target.closest ? e.target.closest('[data-section]') : null;
    if (!tab) return false;
    const at = GROUP_IDS.indexOf(tab.dataset && tab.dataset.section);
    if (at < 0) return false;
    const n = GROUP_IDS.length;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : has(STEPS, e.key) ? (at + STEPS[e.key] + n) % n : -1;
    if (to < 0) return false;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    select(page, GROUP_IDS[to], true);
    return true;
  }

  // inRow: the sentence is in the row it is about, so the status line keeps it for screen readers only.
  function say(page, text, tone, inRow) {
    page.status.textContent = text;
    page.status.dataset.tone = tone || '';
    page.status.dataset.shown = inRow ? 'row' : '';
  }

  async function call(page, name, payload) {
    try { return await page.shell.call(name, payload); } catch { return { error: NO_ANSWER }; }
  }

  async function load(page, view) {
    if (view === 'commands') {
      const list = await call(page, 'settings.commands');
      if (isPlain(list) && Array.isArray(list.groups)) { update(page, { commands: list }); redraw(page.doc, page.panes.commands, commandsHtml(list)); } else say(page, errorOf(list), 'error');
      return;
    }
    const sections = await call(page, 'settings.sections');
    if (Array.isArray(sections)) { update(page, { sections }); drawSettings(page); } else say(page, errorOf(sections), 'error');
    loadContext(page);
  }

  // A place names a group (section) and maybe a section in it (anchor); without one the page stays at its group.
  function show(page, next, place) {
    const view = next === 'commands' ? 'commands' : 'settings';
    const [heading, tab] = TITLES[view];
    const at = isPlain(place) && GROUP_IDS.includes(place.section) ? { section: place.section, anchor: typeof place.anchor === 'string' ? place.anchor : '' } : {};
    update(page, { view, ...at });
    page.title.textContent = heading;
    page.doc.title = tab;
    page.doc.querySelectorAll('[data-view]').forEach(t => t.setAttribute('aria-pressed', String(t.dataset.view === view)));
    page.panes.settings.hidden = view !== 'settings';
    page.panes.commands.hidden = view !== 'commands';
    return load(page, view);
  }

  // Saves one setting. Saved, any refusal of it goes. Refused, the reason goes into its row, and a path typed in a box
  // (typed true) stays there to be fixed, while every other control goes back to the setting as it is saved.
  async function save(page, key, value, typed) {
    const mine = page.state.seq + 1;
    update(page, { seq: mine });
    say(page, 'Saving.', 'busy');
    const answer = await call(page, 'settings.set', { key, value });
    if (isPlain(answer) && answer.ok === true) {
      update(page, { sections: Array.isArray(answer.sections) ? answer.sections : page.state.sections, refused: without(page.state.refused, key) });
      drawSettings(page);
      if (mine === page.state.seq) say(page, 'Saved.', 'ok');
      return;
    }
    const error = errorOf(answer);
    update(page, { refused: Object.freeze({ ...page.state.refused, [key]: Object.freeze(typed ? { value, error } : { error }) }) });
    say(page, error, 'error', Boolean(rowOf(page, key)));
    drawSettings(page);
  }

  // The page's own clock (the window's), so a test can move it.
  const later = (root, fn, ms) => (typeof root.setTimeout === 'function' ? root.setTimeout(fn, ms) : setTimeout(fn, ms));
  const stopTimer = (root, timer) => (typeof root.clearTimeout === 'function' ? root.clearTimeout(timer) : clearTimeout(timer));

  // A row's "Changed from" line goes: its clock stops, and the row is drawn again when draw says so.
  function forgetChange(page, key, draw) {
    if (page.timers.has(key)) { stopTimer(page.root, page.timers.get(key)); page.timers.delete(key); }
    if (!has(page.state.changed, key)) return;
    update(page, { changed: without(page.state.changed, key) });
    if (draw && page.state.view === 'settings') drawSettings(page);
  }

  // settings.changed {key, from}: a change from a paired device names its row for 8 seconds, counted again from each
  // change; a change made here (from '') ends the line at once. No key, or a name that is not short text, changes nothing.
  function noteChange(page, p) {
    if (!isPlain(p) || typeof p.key !== 'string' || !p.key || typeof p.from !== 'string') return;
    const from = p.from.trim(), key = p.key;
    if (from.length > FROM_MAX) return;
    forgetChange(page, key, false);
    if (!from) return;
    update(page, { changed: Object.freeze({ ...page.state.changed, [key]: from }) });
    page.timers.set(key, later(page.root, () => { page.timers.delete(key); forgetChange(page, key, true); }, CHANGED_MS));
  }

  // The person is fixing a refused path: the box is theirs again, so its mark and the sentence about it go at once.
  function forget(page, field) {
    const key = field.dataset.key;
    if (!has(page.state.refused, key)) return;
    update(page, { refused: without(page.state.refused, key) });
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
    const reason = page.doc.getElementById(reasonId(key));
    if (reason && typeof reason.remove === 'function') reason.remove();
  }

  function onClick(page, e) {
    const tab = e.target && e.target.closest ? e.target.closest('[data-section]') : null;
    if (tab && tab.dataset && tab.dataset.section) { select(page, tab.dataset.section, false); return; }
    if (page.context && page.context.onClick(e.target)) return;
    const target = e.target && e.target.closest ? e.target.closest('[data-key]') : null;
    if (!target || target.disabled) return;
    const key = target.dataset.key;
    if (target.classList.contains('switch')) { save(page, key, target.getAttribute('aria-checked') !== 'true'); return; }
    if (target.classList.contains('opt')) {
      const row = rowOf(page, key), option = row && Array.isArray(row.options) ? row.options[Number(target.dataset.index)] : null;
      if (option && option.value !== row.value) save(page, key, option.value);
      return;
    }
    if (target.dataset.press) { show(page, target.dataset.press); return; }
    if (target.classList.contains('btn')) save(page, key, true);
  }

  function onInput(page, e) {
    const t = e.target;
    if (isField(t)) { forget(page, t); return; }
    if (!t || !t.classList || !t.classList.contains('slider')) return;
    const row = rowOf(page, t.dataset.key), value = Number(t.value);
    const out = page.panes.settings.querySelector(`[data-out="${t.dataset.key}"]`);
    if (out && row) out.textContent = fixed(value, row.step);
    if (row && row.max > row.min) t.style.setProperty('--fill', `${Math.round(((value - row.min) / (row.max - row.min)) * 100)}%`);
  }

  function onChange(page, e) {
    const t = e.target;
    if (!t || !t.dataset || !t.dataset.key || !t.classList) return;
    if (t.classList.contains('slider')) save(page, t.dataset.key, Number(t.value));
    else if (isField(t)) save(page, t.dataset.key, t.value, true);
  }

  function wire(page) {
    const { panes, shell, root, doc } = page;
    panes.settings.addEventListener('click', e => onClick(page, e));
    panes.settings.addEventListener('input', e => onInput(page, e));
    panes.settings.addEventListener('change', e => onChange(page, e));
    panes.settings.addEventListener('keydown', e => {
      if (onSideKey(page, e)) return;
      if (e.key === 'Enter' && isField(e.target)) e.target.blur();
    });
    doc.querySelectorAll('[data-view]').forEach(t => t.addEventListener('click', () => show(page, t.dataset.view)));
    if (typeof shell.on === 'function') {
      shell.on('settings.view', p => show(page, isPlain(p) ? p.view : 'settings', p));
      shell.on('settings.changed', p => { noteChange(page, p); load(page, page.state.view); });
    }
    // The talk key and the key helper can change while the page is away, so it looks again when it comes back.
    if (typeof root.addEventListener === 'function') root.addEventListener('focus', () => load(page, page.state.view));
  }

  function createPage(root, doc, shell) {
    const page = newPage(root, doc, shell);
    addStyle(doc);
    const views = contextApi();
    if (views) page.context = views.createView({ call: (name, payload) => call(page, name, payload), draw: () => drawSettings(page) });
    async function start() {
      wire(page);
      const answer = await call(page, 'settings.start');
      await show(page, isPlain(answer) ? answer.view : 'settings', answer);
    }
    return { start, show: next => show(page, next), set: (key, value, typed) => save(page, key, value, typed), load: view => load(page, view) };
  }

  /** Starts the page: outside Covort it only says where it opens from. */
  function boot(root, doc) {
    const shell = root.aidinal;
    if (!shell || typeof shell.call !== 'function') {
      const status = doc.getElementById('status');
      if (status) status.textContent = OUTSIDE;
      return null;
    }
    const page = createPage(root, doc, shell);
    const go = () => { page.start(); };
    if (doc.readyState === 'loading' && typeof doc.addEventListener === 'function') doc.addEventListener('DOMContentLoaded', go);
    else go();
    return page;
  }

  return Object.freeze({ sectionsHtml, groupsHtml, commandsHtml, boot, GROUPS });
}));
