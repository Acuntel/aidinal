// The settings page (settings.html): the sections parts add, drawn from data, and the Commands list. The page reaches
// the shell only through window.aidinal.call and window.aidinal.on (preload.js). A change goes to the settings.set door
// and the page draws again from its answer, so it always shows the settings as they are saved. sectionsHtml and
// commandsHtml are plain functions of data, so tests run them under Node; everything they show is escaped.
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
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const slug = v => String(v || '').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 60);
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const decimals = step => (String(step).split('.')[1] || '').length;
  const fixed = (value, step) => (isNum(value) ? value.toFixed(Math.min(4, decimals(step))) : '');
  const fill = row => (isNum(row.value) && row.max > row.min ? Math.round(((row.value - row.min) / (row.max - row.min)) * 100) : 0);
  const off = row => (row.disabled === true ? ' disabled' : '');

  // ---------- drawing, from data ----------

  function toggleHtml(row, id) {
    return `<button type="button" class="switch" role="switch" aria-checked="${row.value === true}" aria-labelledby="${id}" data-key="${esc(row.key)}"${off(row)}><span class="knob"></span></button>`;
  }

  function sliderHtml(row, id) {
    return `<input type="range" class="slider" min="${esc(row.min)}" max="${esc(row.max)}" step="${esc(row.step)}" value="${esc(row.value)}" aria-labelledby="${id}" `
      + `data-key="${esc(row.key)}" style="--fill:${fill(row)}%"${off(row)}><output class="num" data-out="${esc(row.key)}">${esc(fixed(row.value, row.step))}</output>`;
  }

  function choiceHtml(row, id) {
    const options = (Array.isArray(row.options) ? row.options : []).filter(isPlain).map((o, i) => {
      const color = HEX.test(String(o.color)) ? o.color : '';
      return `<button type="button" class="opt" aria-pressed="${o.value === row.value}" data-key="${esc(row.key)}" data-choice="${esc(o.value)}" data-index="${i}"`
        + `${color ? ` style="--dot:${color}"` : ''}${off(row)}>${color ? '<span class="dot" aria-hidden="true"></span>' : ''}${esc(o.label)}</button>`;
    });
    return `<div class="choice" role="group" aria-labelledby="${id}">${options.join('')}</div>`;
  }

  function textHtml(row, id) {
    return `<input type="text" class="field" value="${esc(row.value)}" placeholder="${esc(row.placeholder)}" spellcheck="false" autocomplete="off" `
      + `aria-labelledby="${id}" data-key="${esc(row.key)}"${off(row)}>`;
  }

  function controlHtml(row, id) {
    if (row.kind === 'toggle') return toggleHtml(row, id);
    if (row.kind === 'slider') return sliderHtml(row, id);
    if (row.kind === 'choice') return choiceHtml(row, id);
    if (row.kind === 'text') return textHtml(row, id);
    if (row.kind === 'button') return `<button type="button" class="btn" data-key="${esc(row.key)}"${row.press ? ` data-press="${esc(row.press)}"` : ''}${off(row)}>${esc(row.value)}</button>`;
    return `<span class="shown">${esc(row.value)}</span>`;
  }

  function rowHtml(row) {
    const id = `r-${slug(row.key)}`;
    const words = `<div class="what"><span class="label" id="${id}">${esc(row.label)}</span>${row.say ? `<span class="say">${esc(row.say)}</span>` : ''}`
      + `${row.note ? `<span class="note">${esc(row.note)}</span>` : ''}</div>`;
    return `<li class="row kind-${slug(row.kind)}" data-row="${esc(row.key)}">${words}<div class="control">${controlHtml(row, id)}</div></li>`;
  }

  /**
   * The settings sections as HTML: a heading and rows for each, every row drawn by its kind.
   * @param {Array<{id: string, title: string, say?: string, rows: object[]}>} sections
   * @returns {string}
   */
  function sectionsHtml(sections) {
    const list = (Array.isArray(sections) ? sections : []).filter(s => isPlain(s) && Array.isArray(s.rows));
    if (!list.length) return `<p class="empty">${NO_SETTINGS}</p>`;
    return list.map(s => {
      const id = `s-${slug(s.id)}`;
      return `<section class="group" aria-labelledby="${id}"><h2 id="${id}">${esc(s.title)}</h2>${s.say ? `<p class="group-say">${esc(s.say)}</p>` : ''}`
        + `<ul class="rows">${s.rows.filter(isPlain).map(rowHtml).join('')}</ul></section>`;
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

  const errorOf = answer => (isPlain(answer) && typeof answer.error === 'string' && answer.error ? answer.error : NO_ANSWER);

  // Draws a pane again and gives the keyboard back to the control that had it.
  function redraw(doc, pane, html) {
    const active = doc.activeElement;
    const key = active && active.dataset ? active.dataset.key : '';
    const index = active && active.dataset ? active.dataset.index : '';
    pane.innerHTML = html;
    if (!key || !pane.contains || !pane.querySelector) return;
    const again = pane.querySelector(`[data-key="${key}"]${index ? `[data-index="${index}"]` : ''}`);
    if (again && typeof again.focus === 'function') again.focus();
  }

  function createPage(root, doc, shell) {
    const el = id => doc.getElementById(id);
    const panes = { settings: el('settings'), commands: el('commands') };
    const status = el('status'), title = el('title');
    const state = { view: 'settings', sections: [], commands: null, seq: 0 };
    const say = (text, tone) => { status.textContent = text; status.dataset.tone = tone || ''; };
    const call = async (name, payload) => { try { return await shell.call(name, payload); } catch { return { error: NO_ANSWER }; } };

    async function load(view) {
      if (view === 'commands') {
        const list = await call('settings.commands');
        if (isPlain(list) && Array.isArray(list.groups)) { state.commands = list; redraw(doc, panes.commands, commandsHtml(list)); } else say(errorOf(list), 'error');
        return;
      }
      const sections = await call('settings.sections');
      if (Array.isArray(sections)) { state.sections = sections; redraw(doc, panes.settings, sectionsHtml(sections)); } else say(errorOf(sections), 'error');
    }

    function show(next) {
      state.view = next === 'commands' ? 'commands' : 'settings';
      const [heading, tab] = TITLES[state.view];
      title.textContent = heading;
      doc.title = tab;
      doc.querySelectorAll('[data-view]').forEach(t => t.setAttribute('aria-pressed', String(t.dataset.view === state.view)));
      panes.settings.hidden = state.view !== 'settings';
      panes.commands.hidden = state.view !== 'commands';
      return load(state.view);
    }

    async function set(key, value, field) {
      const mine = ++state.seq;
      say('Saving.', 'busy');
      const answer = await call('settings.set', { key, value });
      if (isPlain(answer) && answer.ok === true) {
        if (Array.isArray(answer.sections)) state.sections = answer.sections;
        redraw(doc, panes.settings, sectionsHtml(state.sections));
        if (mine === state.seq) say('Saved.', 'ok');
        return;
      }
      say(errorOf(answer), 'error');
      // A refused path stays in its box to be fixed; any other control goes back to the setting as it is.
      if (field) field.setAttribute('aria-invalid', 'true'); else redraw(doc, panes.settings, sectionsHtml(state.sections));
    }

    const rowOf = key => state.sections.flatMap(s => (Array.isArray(s.rows) ? s.rows : [])).find(r => r.key === key);

    function onClick(e) {
      const target = e.target && e.target.closest ? e.target.closest('[data-key]') : null;
      if (!target || target.disabled) return;
      const key = target.dataset.key;
      if (target.classList.contains('switch')) { set(key, target.getAttribute('aria-checked') !== 'true'); return; }
      if (target.classList.contains('opt')) {
        const row = rowOf(key), option = row && Array.isArray(row.options) ? row.options[Number(target.dataset.index)] : null;
        if (option && option.value !== row.value) set(key, option.value);
        return;
      }
      if (target.dataset.press) { show(target.dataset.press); return; }
      if (target.classList.contains('btn')) set(key, true);
    }

    function onInput(e) {
      const t = e.target;
      if (!t || !t.classList || !t.classList.contains('slider')) return;
      const row = rowOf(t.dataset.key), value = Number(t.value);
      const out = panes.settings.querySelector(`[data-out="${t.dataset.key}"]`);
      if (out && row) out.textContent = fixed(value, row.step);
      if (row && row.max > row.min) t.style.setProperty('--fill', `${Math.round(((value - row.min) / (row.max - row.min)) * 100)}%`);
    }

    function onChange(e) {
      const t = e.target;
      if (!t || !t.dataset || !t.dataset.key || !t.classList) return;
      if (t.classList.contains('slider')) set(t.dataset.key, Number(t.value));
      else if (t.classList.contains('field')) { t.removeAttribute('aria-invalid'); set(t.dataset.key, t.value, t); }
    }

    function wire() {
      panes.settings.addEventListener('click', onClick);
      panes.settings.addEventListener('input', onInput);
      panes.settings.addEventListener('change', onChange);
      panes.settings.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('field')) e.target.blur(); });
      doc.querySelectorAll('[data-view]').forEach(t => t.addEventListener('click', () => show(t.dataset.view)));
      if (typeof shell.on === 'function') {
        shell.on('settings.view', p => show(isPlain(p) ? p.view : 'settings'));
        shell.on('settings.changed', () => load(state.view));
      }
      // The talk key and the key helper can change while the page is away, so it looks again when it comes back.
      if (typeof root.addEventListener === 'function') root.addEventListener('focus', () => load(state.view));
    }

    async function start() {
      wire();
      const answer = await call('settings.start');
      await show(isPlain(answer) ? answer.view : 'settings');
    }
    return { start, show, set, load };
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
