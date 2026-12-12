// The Context section of the settings page (settings.html): what every orb is told, drawn from the list the
// context.list door gives (parts/72-context.js). Each group keeps who reads it apart: Only you, the folders your orbs
// work in, everyone in a workspace, and what Covort adds. A file is a row that opens in place to read: its part of the
// text with anything that looks like a key hidden, Open in editor, Show in folder, and Previous and Next part for a
// long file. web/settings.js lists Context beside the other groups and hands this view its pane. paneHtml is a plain
// function of data, so tests run it under Node; everything it shows is escaped.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalContextPage = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const MASK = '•'.repeat(8);
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const SAY = Object.freeze({
    looking: 'Looking at what your orbs are told.',
    noAnswer: 'Covort did not answer, so try again.',
    reading: 'Reading the file.',
    empty: 'This file is empty.',
    opened: 'Opened in your editor.',
    shown: 'Shown in its folder.',
    masked: 'Hidden, as it looks like a key',
  });
  const ID = /^[a-f0-9]{12}$/;
  // One drawn icon per kind of group, in the stroke the Covort home's Settings entries use: a person for Only you, a
  // folder for where orbs work, two people for a workspace, a drop for Covort.
  const ICONS = Object.freeze({
    personal: '<circle cx="8" cy="5.6" r="2.6"/><path d="M2.8 14c.6-2.7 2.7-4.3 5.2-4.3s4.6 1.6 5.2 4.3"/>',
    projects: '<path d="M1.8 4.3c0-.6.4-1 1-1h3.3l1.4 1.6h5.7c.6 0 1 .4 1 1v6.3c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z"/>',
    workspace: '<circle cx="5.6" cy="5.8" r="2.1"/><circle cx="11" cy="6.6" r="1.7"/><path d="M1.8 13.4c.5-2.3 2-3.6 3.8-3.6s3.3 1.3 3.8 3.6M10 9.9c1.9-.2 3.6.9 4.2 3.1"/>',
    covort: '<path d="M8 1.8c2.5 3 4.2 5.2 4.2 7.6a4.2 4.2 0 0 1-8.4 0C3.8 7 5.5 4.8 8 1.8z"/>',
  });
  const CHEVRON = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>';
  const NOT_YET = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="2.2"/></svg>';

  const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const list = v => (Array.isArray(v) ? v : []);
  const str = v => (typeof v === 'string' ? v : '');
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const slug = v => String(v || '').replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 60);
  const scopeOf = id => (str(id).startsWith('workspace') ? 'workspace' : slug(id));
  const errorOf = answer => (isPlain(answer) && typeof answer.error === 'string' && answer.error ? answer.error : SAY.noAnswer);

  // ---------- drawing, from data ----------

  // A line of the file: a Markdown heading set apart, and each hidden key drawn as one quiet mark.
  function lineHtml(line) {
    const body = esc(line).split(MASK).join(`<span class="masked" title="${SAY.masked}">${MASK}</span>`);
    return /^#{1,6}\s/.test(line) ? `<span class="md-h">${body}</span>` : body;
  }

  function hiddenNote(n) {
    if (!(Number.isInteger(n) && n > 0)) return '';
    return `<p class="reader-note">${n === 1 ? '1 line that looks like a key is' : `${n} lines that look like keys are`} hidden in this file.</p>`;
  }

  function pagerHtml(id, part, parts) {
    if (!(Number.isInteger(parts) && parts > 1)) return '';
    const step = (to, dir, label, off) => `<button type="button" class="btn quiet" data-ctx="part" data-id="${esc(id)}" data-part="${to}" data-dir="${dir}"${off ? ' disabled' : ''}>${label}</button>`;
    return `<div class="pager">${step(part - 1, 'prev', 'Previous part', part <= 0)}<span class="num">Part ${part + 1} of ${parts}</span>`
      + `${step(part + 1, 'next', 'Next part', part >= parts - 1)}</div>`;
  }

  function readingHtml(item, reading) {
    if (!isPlain(reading) || reading.loading) return `<p class="reader-wait">${SAY.reading}</p>`;
    if (reading.error) return `<p class="refused">${esc(reading.error)}</p>`;
    const text = str(reading.text);
    if (!text && reading.parts <= 1) return `<p class="reader-wait">${SAY.empty}</p>`;
    const part = Number.isInteger(reading.part) ? reading.part : 0;
    const label = `${esc(item.label)}, part ${part + 1} of ${Number.isInteger(reading.parts) ? reading.parts : 1}`;
    return `${hiddenNote(reading.hidden)}<pre class="text" tabindex="0" aria-label="${label}">${text.split('\n').map(lineHtml).join('\n')}</pre>${pagerHtml(item.id, part, reading.parts)}`;
  }

  function readerHtml(item, state) {
    const said = isPlain(state.said) && state.said.id === item.id ? state.said : null;
    const tell = said ? `<span class="reader-said" role="status" data-tone="${said.tone === 'ok' ? 'ok' : 'error'}">${esc(said.text)}</span>` : '';
    const reading = isPlain(state.reading) && state.reading.id === item.id ? state.reading : null;
    return `<div class="reader" id="cr-${esc(item.id)}" role="region" aria-label="${esc(item.label)}"><div class="reader-bar">`
      + `<button type="button" class="btn" data-ctx="open" data-id="${esc(item.id)}">Open in editor</button>`
      + `<button type="button" class="btn quiet" data-ctx="show" data-id="${esc(item.id)}">Show in folder</button>${tell}</div>${readingHtml(item, reading)}</div>`;
  }

  // A path that wraps after a folder's separator, not in the middle of a name.
  const pathHtml = p => esc(p).replace(/[\\/]/g, sep => `${sep}<wbr>`);
  const HEX = /^#[0-9a-f]{6}$/i;

  // The orbs a file reaches, each named in its own glass colour as every surface draws it (a colour that is not one is
  // never put in a style).
  function orbsHtml(orbs) {
    const shown = list(orbs).filter(o => isPlain(o) && str(o.name));
    if (!shown.length) return '';
    const chip = o => `<span class="orb-chip"${HEX.test(str(o.color)) ? ` style="--orb:${o.color}"` : ''}><i aria-hidden="true"></i>${esc(o.name)}</span>`;
    return `<span class="doc-orbs">${shown.map(chip).join('')}</span>`;
  }

  // A person's notes start with a small dot in their colour.
  const whoDot = p => (isPlain(p) && HEX.test(str(p.color)) ? `<i class="who-dot" style="--who:${p.color}" aria-hidden="true"></i>` : '');

  function itemHtml(item, state) {
    if (item.kind === 'missing' || !ID.test(str(item.id))) {
      return `<li class="ctx-item missing"><div class="doc">${NOT_YET}<span class="doc-main"><span class="doc-label">${esc(item.label)}</span>`
        + `<span class="doc-say">${esc(item.note || item.say)}</span></span></div></li>`;
    }
    const open = state.open === item.id;
    const tag = item.tag ? `<span class="tag">${esc(item.tag)}</span>` : '';
    const where = str(item.where) || str(item.file);
    const main = `<span class="doc-main"><span class="doc-label">${whoDot(item.person)}${esc(item.label)}${tag}</span>${item.say ? `<span class="doc-say">${esc(item.say)}</span>` : ''}`
      + `${orbsHtml(item.orbs)}${where ? `<span class="doc-where" title="${esc(item.file)}">${pathHtml(where)}</span>` : ''}</span>`;
    const meta = `<span class="doc-meta"><span class="doc-when">${esc(item.changed)}</span><span class="num">${esc(item.size)}</span></span>`;
    const controls = open ? ` aria-controls="cr-${esc(item.id)}"` : '';
    return `<li class="ctx-item${open ? ' open' : ''}"><button type="button" class="doc" data-ctx="read" data-id="${esc(item.id)}" aria-expanded="${open}"${controls}>`
      + `${CHEVRON}${main}${meta}</button>${open ? readerHtml(item, state) : ''}</li>`;
  }

  const filesWord = n => `${n} ${n === 1 ? 'file' : 'files'}`;

  function groupHtml(g, state) {
    const id = `cx-${slug(g.id)}`;
    const scope = scopeOf(g.id);
    const items = list(g.items).filter(isPlain);
    const found = items.filter(i => i.kind !== 'missing').length;
    const icon = ICONS[scope] ? `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">${ICONS[scope]}</svg>` : '';
    const body = items.length ? `<ul class="ctx-list">${items.map(i => itemHtml(i, state)).join('')}</ul>` : `<p class="empty">${esc(g.empty)}</p>`;
    return `<section class="group ctx-group" aria-labelledby="${id}" data-scope="${scope}"><h3>${icon}<span id="${id}">${esc(g.title)}</span>`
      + `<span class="count">${filesWord(found)}</span></h3>${g.say ? `<p class="group-say">${esc(g.say)}</p>` : ''}${body}</section>`;
  }

  /**
   * The Context pane as HTML: each group with its files, the open one with its text.
   * @param {{list?: {groups: object[]}, error?: string, open?: string, reading?: object, said?: {id: string, text: string, tone: string}}} state
   * @returns {string}
   */
  function paneHtml(state) {
    const s = isPlain(state) ? state : {};
    if (s.error) return `<p class="refused">${esc(s.error)}</p>`;
    if (!isPlain(s.list)) return `<p class="empty">${SAY.looking}</p>`;
    return `<div class="ctx">${list(s.list.groups).filter(isPlain).map(g => groupHtml(g, s)).join('')}</div>`;
  }

  // ---------- the view: its state, its doors and its clicks ----------
  // The state is replaced on every change, never edited in place. seq tells a late answer from the one asked last.

  const itemIn = (listed, id) => (isPlain(listed) ? list(listed.groups).flatMap(g => list(g.items)).find(i => isPlain(i) && i.id === id) : null);

  /**
   * The Context view of one page.
   * @param {{call: (name: string, payload?: object) => Promise<*>, draw: () => void}} shell call reaches the doors;
   *   draw draws the settings pane again
   * @returns {{html: () => string, load: () => Promise<void>, onClick: (target: *) => boolean}}
   */
  function createView({ call, draw }) {
    let state = Object.freeze({ list: null, error: '', open: '', reading: null, said: null, seq: 0 });
    const update = change => { state = Object.freeze({ ...state, ...change }); };
    const ask = async (name, payload) => { try { return await call(name, payload); } catch { return { error: SAY.noAnswer }; } };
    const redraw = () => { try { draw(); } catch { /* a page that has gone draws nothing */ } };

    // quiet: the text on screen stays until the new one comes, so looking again never makes the page jump.
    async function read(id, part, quiet = false) {
      const seq = state.seq + 1;
      update(quiet ? { seq } : { seq, reading: { id, part, loading: true } });
      if (!quiet) redraw();
      const answer = await ask('context.read', { id, part });
      if (seq !== state.seq || state.open !== id) return;
      update({ reading: isPlain(answer) && !answer.error && typeof answer.text === 'string' ? { ...answer, id } : { id, error: errorOf(answer) } });
      redraw();
    }

    function toggle(id) {
      if (state.open === id) { update({ open: '', reading: null, said: null, seq: state.seq + 1 }); redraw(); return; }
      update({ open: id, said: null });
      read(id, 0);
    }

    async function act(door, id, done) {
      const answer = await ask(door, { id });
      const ok = isPlain(answer) && answer.ok === true;
      update({ said: { id, text: ok ? done : errorOf(answer), tone: ok ? 'ok' : 'error' } });
      redraw();
    }

    // Reads the list again; the open file stays open and its part is read again, unless the file has gone.
    async function load() {
      const answer = await ask('context.list');
      if (!isPlain(answer) || !Array.isArray(answer.groups)) { update({ error: errorOf(answer) }); redraw(); return; }
      const keep = state.open && itemIn(answer, state.open);
      update({ list: answer, error: '', ...(keep ? {} : { open: '', reading: null, said: null }) });
      if (keep) { redraw(); read(state.open, isPlain(state.reading) && Number.isInteger(state.reading.part) ? state.reading.part : 0, true); return; }
      redraw();
    }

    // A click the view takes: true when it was on one of its own buttons.
    function onClick(target) {
      const el = target && typeof target.closest === 'function' ? target.closest('[data-ctx]') : null;
      const data = el && el.dataset ? el.dataset : {};
      if (!data.ctx || !ID.test(str(data.id)) || el.disabled) return false;
      if (data.ctx === 'read') toggle(data.id);
      else if (data.ctx === 'part') read(data.id, Math.max(0, Number(data.part) || 0));
      else if (data.ctx === 'open') act('context.open', data.id, SAY.opened);
      else if (data.ctx === 'show') act('context.show', data.id, SAY.shown);
      else return false;
      return true;
    }

    return Object.freeze({ html: () => paneHtml(state), load, onClick });
  }

  return Object.freeze({ paneHtml, createView, SAY });
}));
