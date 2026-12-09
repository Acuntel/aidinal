// The settings page (settings.html): the sections parts add, drawn from data, and the Commands list. The page reaches
// the shell only through window.aidinal.call and window.aidinal.on (preload.js). A change goes to the settings.set door
// and the page draws again from its answer, so it always shows the settings as they are saved. A setting the shell
// refuses says why in its own row, tied to its control, and a refused path stays in its box through every redraw until
// it is saved or edited. sectionsHtml and commandsHtml are plain functions of data, so tests run them under Node;
// everything they show is escaped.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalSettingsPage = api;
  if (!hasModule && typeof document === 'object' && document) api.boot(root, document);
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const OUTSIDE = "This page opens from Aidinal's tray menu.";
  const NO_ANSWER = 'Aidinal did not answer, so try again.';
  const NO_SETTINGS = 'There are no settings to show yet.';
  const NO_KEYS = 'There are no keys to show yet.';
  const FOOT = 'This list comes from the same file that drives the keys, so it is always current.';
  const TITLES = Object.freeze({ settings: ['Settings', 'Aidinal settings'], commands: ['Commands', 'Aidinal commands'] });
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const HEX = /^#[0-9a-f]{6}$/i;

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

  function controlHtml(row, id, said) {
    const tie = said ? ` aria-describedby="${reasonId(row.key)}"` : '';
    if (row.kind === 'toggle') return toggleHtml(row, id, tie);
    if (row.kind === 'slider') return sliderHtml(row, id, tie);
    if (row.kind === 'choice') return choiceHtml(row, id, tie);
    if (row.kind === 'text') return textHtml(row, id, tie, said);
    if (row.kind === 'button') return `<button type="button" class="btn" data-key="${esc(row.key)}"${row.press ? ` data-press="${esc(row.press)}"` : ''}${tie}${off(row)}>${esc(row.value)}</button>`;
    return `<span class="shown">${esc(row.value)}</span>`;
  }

  // A refused setting's reason sits in its own row: under the words beside a switch, a slider or a choice, and under the
  // box in a text row, which runs down the page.
  function rowHtml(row, refused) {
    const id = `r-${slug(row.key)}`;
    const said = refusalOf(refused, row.key);
    const reason = said ? `<span class="refused" id="${reasonId(row.key)}">${esc(said.error)}</span>` : '';
    const under = row.kind === 'text';
    const words = `<div class="what"><span class="label" id="${id}">${esc(row.label)}</span>${row.say ? `<span class="say">${esc(row.say)}</span>` : ''}`
      + `${row.note ? `<span class="note">${esc(row.note)}</span>` : ''}${under ? '' : reason}</div>`;
    return `<li class="row kind-${slug(row.kind)}" data-row="${esc(row.key)}">${words}<div class="control">${controlHtml(row, id, said)}</div>${under ? reason : ''}</li>`;
  }

  /**
   * The settings sections as HTML: a heading and rows for each, every row drawn by its kind.
   * @param {Array<{id: string, title: string, say?: string, rows: object[]}>} sections
   * @param {Object<string, {error: string, value?: string}>} [refused] what the shell refused, by key: the reason, and
   *   for a text row the text that was typed
   * @returns {string}
   */
  function sectionsHtml(sections, refused) {
    const list = (Array.isArray(sections) ? sections : []).filter(s => isPlain(s) && Array.isArray(s.rows));
    if (!list.length) return `<p class="empty">${NO_SETTINGS}</p>`;
    return list.map(s => {
      const id = `s-${slug(s.id)}`;
      return `<section class="group" aria-labelledby="${id}"><h2 id="${id}">${esc(s.title)}</h2>${s.say ? `<p class="group-say">${esc(s.say)}</p>` : ''}`
        + `<ul class="rows">${s.rows.filter(isPlain).map(row => rowHtml(row, refused)).join('')}</ul></section>`;
    }).join('');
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
    if (!data.key || !pane.querySelector) return;
    const again = pane.querySelector(`[data-key="${data.key}"]${data.index ? `[data-index="${data.index}"]` : ''}`);
    if (!again) return;
    if (typing) again.value = typing.value;
    if (typeof again.focus === 'function') again.focus();
    if (typing && isNum(typing.start) && typeof again.setSelectionRange === 'function') again.setSelectionRange(typing.start, typing.end);
  }

  function newPage(root, doc, shell) {
    const el = id => doc.getElementById(id);
    return { root, doc, shell, panes: { settings: el('settings'), commands: el('commands') }, status: el('status'), title: el('title'),
      state: Object.freeze({ view: 'settings', sections: [], commands: null, seq: 0, refused: Object.freeze({}) }) };
  }

  const update = (page, change) => { page.state = Object.freeze({ ...page.state, ...change }); };
  const rowOf = (page, key) => page.state.sections.flatMap(s => (Array.isArray(s.rows) ? s.rows : [])).find(r => r.key === key);
  const drawSettings = page => redraw(page.doc, page.panes.settings, sectionsHtml(page.state.sections, page.state.refused));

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
  }

  function show(page, next) {
    const view = next === 'commands' ? 'commands' : 'settings';
    const [heading, tab] = TITLES[view];
    update(page, { view });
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
    panes.settings.addEventListener('keydown', e => { if (e.key === 'Enter' && isField(e.target)) e.target.blur(); });
    doc.querySelectorAll('[data-view]').forEach(t => t.addEventListener('click', () => show(page, t.dataset.view)));
    if (typeof shell.on === 'function') {
      shell.on('settings.view', p => show(page, isPlain(p) ? p.view : 'settings'));
      shell.on('settings.changed', () => load(page, page.state.view));
    }
    // The talk key and the key helper can change while the page is away, so it looks again when it comes back.
    if (typeof root.addEventListener === 'function') root.addEventListener('focus', () => load(page, page.state.view));
  }

  function createPage(root, doc, shell) {
    const page = newPage(root, doc, shell);
    async function start() {
      wire(page);
      const answer = await call(page, 'settings.start');
      await show(page, isPlain(answer) ? answer.view : 'settings');
    }
    return { start, show: next => show(page, next), set: (key, value, typed) => save(page, key, value, typed), load: view => load(page, view) };
  }

  /** Starts the page: outside Aidinal it only says where it opens from. */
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

  return Object.freeze({ sectionsHtml, commandsHtml, boot });
}));
