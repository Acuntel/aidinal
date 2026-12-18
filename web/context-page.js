// The Context section of the settings page (settings.html): what every orb is told, drawn from the list the
// context.list door gives (parts/72-context.js). Each group keeps who reads it apart: Only you, the folders your orbs
// work in, everyone in a workspace, and what Covort adds. A file is a row that opens in place to read: its part of the
// text with anything that looks like a key hidden, Open in editor, Show in folder, and Previous and Next part for a
// long file. A group the list marks with adds (Only you, and each workspace once its part is there) has three buttons:
// Add a file, Paste text (a box with a title and the text, sent in pieces of at most 24,000 characters, as a door
// carries at most 64 KB) and Open your folder; your own files have Remove, asked once more. What is typed in the box is
// kept in the view's state from the page's input events, so no redraw takes it away. web/settings.js lists Context
// beside the other groups and hands this view its pane. paneHtml is a plain function of data, so tests run it under
// Node; everything it shows is escaped.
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
    noTitle: 'The text needs a title.',
    noText: 'The text is empty.',
    tooBig: 'This is more than 256 KB, so Covort did not keep it. Split it into smaller files.',
    saving: 'Saving.',
    working: 'One moment.',
    saved: 'Saved.',
    removed: 'Removed.',
    secretNote: 'Covort does not keep text that holds a key, a token or a password.',
    personalNote: 'Only you have it, in every orb on this computer and in every workspace.',
    sharedNote: name => `Everyone in ${name} gets it at the next sync.`,
    pendingNote: name => `It stays on this computer until ${name}'s private repo is connected.`,
    askPersonal: 'This deletes the file from this computer.',
    askRepo: name => `This takes it out of the ${name} context for everyone.`,
    askPending: 'This deletes it from this computer.',
  });
  const SCOPE = /^(?:personal|[a-z0-9-]{1,40})$/;
  // The tag lib/context-files.js gives a file its orbs do not get.
  const LEFT_OUT = 'Left out';
  const PIECE_CHARS = 24000;
  const TEXT_BYTES = 256 * 1024;
  const TITLE_MAX = 80;
  const SCOPE_ACTS = Object.freeze(['add', 'paste', 'folder', 'pasteSave', 'pasteCancel']);
  const FIELD_KEYS = Object.freeze({ pasteTitle: 'title', pasteText: 'text' });
  // The three buttons' drawn icons, in the stroke the group headings use: a page with a plus, a page on a clipboard and
  // an open folder.
  const ADD_ICONS = Object.freeze({
    add: '<path d="M4 1.8h5.2L12.2 5v9.2H4z"/><path d="M9 1.8V5h3.2M8.1 7.6v4.2M6 9.7h4.2"/>',
    paste: '<path d="M5.4 2.8H4c-.6 0-1 .4-1 1v9.6c0 .6.4 1 1 1h8c.6 0 1-.4 1-1V3.8c0-.6-.4-1-1-1h-1.4"/><path d="M5.6 1.8h4.8v2.2H5.6zM5.6 7.6h4.8M5.6 10.4h3.2"/>',
    folder: '<path d="M1.8 4.3c0-.6.4-1 1-1h3.3l1.4 1.6h5.7c.6 0 1 .4 1 1v6.3c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z"/><path d="M1.8 7h12.4"/>',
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

  /**
   * The id a scope's buttons and fields carry: 12 hex characters, the same every time, so a redraw gives the keyboard
   * back to the same control (web/settings.js finds a control again by its data-ctx and a 12 hex data-id).
   * @param {string} scope
   * @returns {string}
   */
  function scopeId(scope) {
    const run = seed => { let h = seed >>> 0; for (const ch of String(scope)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(16).padStart(8, '0'); };
    return (run(2166136261) + run(5381)).slice(0, 12);
  }

  // How many bytes a text takes as UTF-8, as the shell counts it.
  function bytesOf(text) {
    let n = 0;
    for (const ch of String(text)) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; }
    return n;
  }
  const sizeWords = text => { const b = bytesOf(text); return `${b ? Math.ceil(b / 1024) : 0} KB of 256 KB`; };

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

  // Remove for one of your own files, and the one more question before it goes.
  function removeHtml(item, state) {
    const own = isPlain(item.own) ? item.own : null;
    if (!own) return '';
    const id = esc(item.id);
    if (state.confirm !== item.id) return `<button type="button" class="btn quiet danger" data-ctx="remove" data-id="${id}">Remove</button>`;
    const name = str(own.name) && isPlain(state.list) ? spaceName(state.list, own.scope) : '';
    const ask = own.scope === 'personal' ? SAY.askPersonal : own.where === 'pending' ? SAY.askPending : SAY.askRepo(name || 'workspace');
    return `<span class="reader-confirm" role="group" aria-label="Remove ${esc(item.label)}"><span class="reader-ask">${esc(ask)}</span>`
      + `<button type="button" class="btn danger" data-ctx="removeYes" data-id="${id}">Remove it</button>`
      + `<button type="button" class="btn quiet" data-ctx="removeNo" data-id="${id}">Keep it</button></span>`;
  }

  function readerHtml(item, state) {
    const said = isPlain(state.said) && state.said.id === item.id ? state.said : null;
    const tell = said ? `<span class="reader-said" role="status" data-tone="${said.tone === 'ok' ? 'ok' : 'error'}">${esc(said.text)}</span>` : '';
    const reading = isPlain(state.reading) && state.reading.id === item.id ? state.reading : null;
    const editor = item.kind === 'computer' ? '' : `<button type="button" class="btn" data-ctx="open" data-id="${esc(item.id)}">Open in editor</button>`
      + `<button type="button" class="btn quiet" data-ctx="show" data-id="${esc(item.id)}">Show in folder</button>`;
    return `<div class="reader" id="cr-${esc(item.id)}" role="region" aria-label="${esc(item.label)}"><div class="reader-bar">`
      + `${editor}${removeHtml(item, state)}${tell}</div>${readingHtml(item, reading)}</div>`;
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
    const tag = item.tag ? `<span class="tag${item.tag === LEFT_OUT ? ' out' : ''}">${esc(item.tag)}</span>` : '';
    const where = str(item.where) || str(item.file);
    const main = `<span class="doc-main"><span class="doc-label">${whoDot(item.person)}${esc(item.label)}${tag}</span>${item.say ? `<span class="doc-say">${esc(item.say)}</span>` : ''}`
      + `${orbsHtml(item.orbs)}${where ? `<span class="doc-where" title="${esc(item.file)}">${pathHtml(where)}</span>` : ''}</span>`;
    const meta = `<span class="doc-meta"><span class="doc-when">${esc(item.changed)}</span><span class="num">${esc(item.size)}</span></span>`;
    const controls = open ? ` aria-controls="cr-${esc(item.id)}"` : '';
    return `<li class="ctx-item${open ? ' open' : ''}"><button type="button" class="doc" data-ctx="read" data-id="${esc(item.id)}" aria-expanded="${open}"${controls}>`
      + `${CHEVRON}${main}${meta}</button>${open ? readerHtml(item, state) : ''}</li>`;
  }

  const filesWord = n => `${n} ${n === 1 ? 'file' : 'files'}`;

  // The scope a group takes additions for, with the workspace's name and whether this computer has its repo.
  function addsOf(g) {
    const a = isPlain(g.adds) ? g.adds : null;
    return a && typeof a.scope === 'string' && SCOPE.test(a.scope) ? { scope: a.scope, name: str(a.name), connected: a.connected !== false } : null;
  }
  // A workspace's name, from the group that takes its additions.
  const spaceName = (listed, scope) => {
    const g = list(listed.groups).find(x => isPlain(x) && addsOf(x) && addsOf(x).scope === scope);
    return g ? addsOf(g).name : '';
  };

  /**
   * Paste text's box: one line high at first, it grows with its words (TB decision 1, web/grow.js), so the whole text
   * shows up to 40 percent of the window, then it scrolls inside.
   * @param {string} id the box's scope id
   * @param {string} text
   * @returns {string}
   */
  const pasteBoxHtml = (id, text) => `<textarea id="cpx-${id}" class="ctx-field ctx-paste-text" data-ctx="pasteText" data-id="${id}" rows="1" data-grow `
    + `style="min-height:0;resize:none" spellcheck="true">${esc(text)}</textarea>`;

  // This file's own address, read as it loads, so web/grow.js can be loaded from beside it.
  const SELF = typeof document === 'object' && document && document.currentScript ? str(document.currentScript.src) : '';
  const loadingGrow = typeof WeakSet === 'function' ? new WeakSet() : null;

  /**
   * Wires the page's growing boxes (web/grow.js). settings.html loads only this file, so web/grow.js is loaded once
   * from beside it when the page lacks it, and wired when it comes.
   * @param {Window} win
   * @param {Document} doc
   * @param {string} [self] this file's address
   * @returns {'wired'|'loading'|'none'}
   */
  function growPaste(win, doc, self = SELF) {
    const wire = () => { const g = win.AidinalGrow; g.wire(win); if (typeof g.fitAll === 'function') g.fitAll(doc, win); };
    if (!isPlain(win)) return 'none';
    if (isPlain(win.AidinalGrow) && typeof win.AidinalGrow.wire === 'function') { wire(); return 'wired'; }
    if (loadingGrow && loadingGrow.has(win)) return 'loading';
    if (!str(self) || !isPlain(doc) || typeof doc.createElement !== 'function' || !doc.head) return 'none';
    let src = '';
    try { src = new URL('grow.js', self).href; } catch { return 'none'; }
    const tag = doc.createElement('script');
    tag.src = src;
    tag.onload = () => { if (isPlain(win.AidinalGrow) && typeof win.AidinalGrow.wire === 'function') wire(); };
    if (loadingGrow) loadingGrow.add(win);
    doc.head.append(tag);
    return 'loading';
  }

  function pasteHtml(g, adds, paste) {
    const id = scopeId(adds.scope);
    const note = adds.scope === 'personal' ? SAY.personalNote : adds.connected ? SAY.sharedNote(adds.name) : SAY.pendingNote(adds.name);
    const data = `data-id="${id}" data-scope="${esc(adds.scope)}"`;
    return `<div class="ctx-paste" id="cp-${id}" role="region" aria-label="Paste text into ${esc(g.title)}">`
      + `<label for="cpt-${id}">Title</label><input id="cpt-${id}" class="ctx-field" type="text" maxlength="${TITLE_MAX}" data-ctx="pasteTitle" data-id="${id}" value="${esc(paste.title)}" autocomplete="off" spellcheck="true">`
      + `<label for="cpx-${id}">Text</label>${pasteBoxHtml(id, paste.text)}`
      + `<div class="ctx-paste-bar"><button type="button" class="btn primary" data-ctx="pasteSave" ${data}>Save</button>`
      + `<button type="button" class="btn quiet" data-ctx="pasteCancel" ${data}>Cancel</button><span class="num ctx-size" data-id="${id}">${sizeWords(paste.text)}</span></div>`
      + `<p class="ctx-paste-note">${esc(note)} ${SAY.secretNote}</p></div>`;
  }

  // Add a file, Paste text and Open your folder, what the last one said, and the box when it is open.
  function addsHtml(g, state) {
    const adds = addsOf(g);
    if (!adds) return '';
    const id = scopeId(adds.scope);
    const paste = isPlain(state.paste) && state.paste.scope === adds.scope ? state.paste : null;
    const busy = state.busy === adds.scope ? ' disabled' : '';
    const btn = (act, words, cls, extra = '') => `<button type="button" class="btn${cls}" data-ctx="${act}" data-id="${id}" data-scope="${esc(adds.scope)}"${extra}${busy}>`
      + `<svg viewBox="0 0 16 16" aria-hidden="true">${ADD_ICONS[act]}</svg>${words}</button>`;
    const said = isPlain(state.groupSaid) && state.groupSaid.scope === adds.scope ? state.groupSaid : null;
    const tone = said ? (said.tone === 'ok' ? 'ok' : said.tone === 'busy' ? 'busy' : 'error') : '';
    const tell = said ? `<span class="ctx-said" role="status" data-tone="${tone}">${esc(said.text)}</span>` : '';
    return `<div class="ctx-adds" role="group" aria-label="Add to ${esc(g.title)}">${btn('add', 'Add a file', '')}`
      + `${btn('paste', 'Paste text', '', ` aria-expanded="${Boolean(paste)}" aria-controls="cp-${id}"`)}${btn('folder', 'Open your folder', ' quiet')}${tell}</div>`
      + `${paste ? pasteHtml(g, adds, paste) : ''}`;
  }

  function groupHtml(g, state) {
    const id = `cx-${slug(g.id)}`;
    const scope = scopeOf(g.id);
    const items = list(g.items).filter(isPlain);
    const found = items.filter(i => i.kind !== 'missing').length;
    const icon = ICONS[scope] ? `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">${ICONS[scope]}</svg>` : '';
    const body = items.length ? `<ul class="ctx-list">${items.map(i => itemHtml(i, state)).join('')}</ul>` : `<p class="empty">${esc(g.empty)}</p>`;
    return `<section class="group ctx-group" aria-labelledby="${id}" data-scope="${scope}"><h3>${icon}<span id="${id}">${esc(g.title)}</span>`
      + `<span class="count">${filesWord(found)}</span></h3>${g.say ? `<p class="group-say">${esc(g.say)}</p>` : ''}${addsHtml(g, state)}${body}</section>`;
  }

  /**
   * The Context pane as HTML: each group with its files, the open one with its text.
   * @param {{list?: {groups: object[]}, error?: string, open?: string, reading?: object, said?: {id: string, text: string, tone: string},
   *   paste?: {scope: string, title: string, text: string}, confirm?: string, groupSaid?: {scope: string, text: string, tone: string},
   *   busy?: string}} state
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
  const pieceId = () => Array.from({ length: 16 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');

  // The text in pieces of at most PIECE_CHARS characters, never splitting a character made of two.
  function piecesOf(text) {
    const out = [];
    for (let at = 0; at < text.length;) {
      let end = Math.min(text.length, at + PIECE_CHARS);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
      out.push(text.slice(at, end));
      at = end;
    }
    return out.length ? out : [''];
  }

  // What the box would send, or the sentence that says why it cannot: the same limits the door holds.
  function checkPaste(p) {
    if (!str(p.title).trim()) return SAY.noTitle;
    if (!str(p.text).trim()) return SAY.noText;
    return bytesOf(p.text) > TEXT_BYTES ? SAY.tooBig : '';
  }

  // The box's two fields, from the page's own input events: the text is kept here as it is typed, and a field a redraw
  // made again gets its caret back once.
  function listen(doc, view) {
    if (!doc || typeof doc.addEventListener !== 'function') return;
    const seen = typeof WeakSet === 'function' ? new WeakSet() : null;
    const fieldOf = t => {
      const d = t && t.dataset ? t.dataset : {};
      const p = view.state().paste;
      return FIELD_KEYS[d.ctx] && isPlain(p) && d.id === scopeId(p.scope) ? FIELD_KEYS[d.ctx] : '';
    };
    const caret = t => ({ ctx: t.dataset.ctx, start: Number(t.selectionStart) || 0, end: Number(t.selectionEnd) || 0 });
    doc.addEventListener('input', e => {
      const key = fieldOf(e.target);
      if (!key) return;
      view.typed(key, String(e.target.value), caret(e.target));
      if (key === 'text' && typeof doc.querySelector === 'function') {
        const out = doc.querySelector(`.ctx-size[data-id="${e.target.dataset.id}"]`);
        if (out) out.textContent = sizeWords(e.target.value);
      }
    }, true);
    doc.addEventListener('focusin', e => {
      const t = e.target;
      if (!fieldOf(t) || (seen && seen.has(t))) return;
      if (seen) seen.add(t);
      const c = view.state().caret;
      if (isPlain(c) && c.ctx === t.dataset.ctx && typeof t.setSelectionRange === 'function') t.setSelectionRange(c.start, c.end);
    }, true);
    for (const name of ['keyup', 'mouseup', 'focusout']) {
      doc.addEventListener(name, e => { if (fieldOf(e.target) && seen) { seen.add(e.target); view.typed('', '', caret(e.target)); } }, true);
    }
  }

  /**
   * The Context view of one page.
   * @param {{call: (name: string, payload?: object) => Promise<*>, draw: () => void, doc?: Document}} shell call reaches
   *   the doors; draw draws the settings pane again; doc is the page, whose input events fill the Paste box
   * @returns {{html: () => string, load: () => Promise<void>, onClick: (target: *) => boolean}}
   */
  function createView({ call, draw, doc }) {
    let state = Object.freeze({ list: null, error: '', open: '', reading: null, said: null, seq: 0, paste: null, caret: null, confirm: '', groupSaid: null, busy: '' });
    const update = change => { state = Object.freeze({ ...state, ...change }); };
    const ask = async (name, payload) => { try { return await call(name, payload); } catch { return { error: SAY.noAnswer }; } };
    const redraw = () => { try { draw(); } catch { /* a page that has gone draws nothing */ } };
    const tellGroup = (scope, text, tone) => update({ groupSaid: { scope, text, tone } });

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
      if (state.open === id) { update({ open: '', reading: null, said: null, confirm: '', seq: state.seq + 1 }); redraw(); return; }
      update({ open: id, said: null, confirm: '' });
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
      update({ list: answer, error: '', ...(keep ? {} : { open: '', reading: null, said: null, confirm: '' }) });
      if (keep) { redraw(); read(state.open, isPlain(state.reading) && Number.isInteger(state.reading.part) ? state.reading.part : 0, true); return; }
      redraw();
    }

    // A door that adds or opens for a group: what it answered goes in the group's own line, and a change reads the list.
    async function groupDoor(scope, door, payload, busyWords) {
      update({ busy: scope, groupSaid: { scope, text: busyWords, tone: 'busy' } });
      redraw();
      const answer = await ask(door, payload);
      const ok = isPlain(answer) && answer.ok === true && !answer.more;
      if (isPlain(answer) && answer.canceled === true) update({ busy: '', groupSaid: null });
      else update({ busy: '', groupSaid: { scope, text: ok ? str(answer.say) || SAY.saved : errorOf(answer), tone: ok ? 'ok' : 'error' } });
      redraw();
      return ok;
    }

    async function sendPieces(scope, title, text) {
      const pieces = piecesOf(text), id = pieceId();
      let answer = null;
      for (let at = 0; at < pieces.length; at += 1) {
        const payload = pieces.length === 1 ? { scope, title, text } : { scope, title, text: pieces[at], piece: { id, at, of: pieces.length } };
        answer = await ask('context.paste', payload);
        if (!isPlain(answer) || answer.error || (at < pieces.length - 1 && answer.more !== true)) return isPlain(answer) && answer.error ? answer : { error: errorOf(answer) };
      }
      return answer;
    }

    async function savePaste(scope) {
      const p = state.paste;
      if (!isPlain(p) || p.scope !== scope || state.busy) return;
      const wrong = checkPaste(p);
      if (wrong) { tellGroup(scope, wrong, 'error'); redraw(); return; }
      update({ busy: scope, groupSaid: { scope, text: SAY.saving, tone: 'busy' } });
      redraw();
      const answer = await sendPieces(scope, p.title.trim(), p.text);
      const ok = isPlain(answer) && answer.ok === true && !answer.more;
      update({ busy: '', ...(ok ? { paste: null, caret: null } : {}), groupSaid: { scope, text: ok ? str(answer.say) || SAY.saved : errorOf(answer), tone: ok ? 'ok' : 'error' } });
      redraw();
      if (ok) load();
    }

    async function removeNow(id) {
      const item = itemIn(state.list, id);
      const scope = item && isPlain(item.own) ? str(item.own.scope) : '';
      const answer = await ask('context.remove', { id });
      const ok = isPlain(answer) && answer.ok === true;
      if (!ok) { update({ confirm: '', said: { id, text: errorOf(answer), tone: 'error' } }); redraw(); return; }
      update({ open: '', reading: null, said: null, confirm: '', seq: state.seq + 1, groupSaid: { scope, text: str(answer.say) || SAY.removed, tone: 'ok' } });
      redraw();
      load();
    }

    function onScope(act, scope) {
      if (act === 'paste') {
        const open = isPlain(state.paste) && state.paste.scope === scope;
        update({ paste: open ? null : { scope, title: '', text: '' }, caret: null, groupSaid: null });
        redraw();
      } else if (act === 'pasteCancel') { update({ paste: null, caret: null }); redraw(); }
      else if (act === 'pasteSave') savePaste(scope);
      else if (act === 'add') groupDoor(scope, 'context.add', { scope }, SAY.working).then(ok => { if (ok) load(); });
      else if (act === 'folder') groupDoor(scope, 'context.folder', { scope }, SAY.working);
    }

    // A click the view takes: true when it was on one of its own buttons.
    function onClick(target) {
      const el = target && typeof target.closest === 'function' ? target.closest('[data-ctx]') : null;
      const data = el && el.dataset ? el.dataset : {};
      if (!data.ctx || !ID.test(str(data.id)) || el.disabled) return false;
      if (SCOPE_ACTS.includes(data.ctx)) {
        if (!SCOPE.test(str(data.scope)) || scopeId(data.scope) !== data.id) return false;
        onScope(data.ctx, data.scope);
        return true;
      }
      if (data.ctx === 'read') toggle(data.id);
      else if (data.ctx === 'part') read(data.id, Math.max(0, Number(data.part) || 0));
      else if (data.ctx === 'open') act('context.open', data.id, SAY.opened);
      else if (data.ctx === 'show') act('context.show', data.id, SAY.shown);
      else if (data.ctx === 'remove') { update({ confirm: data.id, said: null }); redraw(); }
      else if (data.ctx === 'removeNo') { update({ confirm: '' }); redraw(); }
      else if (data.ctx === 'removeYes') removeNow(data.id);
      else return false;
      return true;
    }

    const view = Object.freeze({
      html: () => paneHtml(state), load, onClick,
      state: () => state,
      // A field of the box changed (key 'title' or 'text'), or only where its caret is (key '').
      typed: (key, value, caret) => {
        if (!isPlain(state.paste)) return;
        update({ ...(key ? { paste: { ...state.paste, [key]: value } } : {}), caret });
      },
    });
    const page = doc === undefined && typeof document === 'object' ? document : doc;
    listen(page, view);
    if (isPlain(page) && isPlain(page.defaultView)) growPaste(page.defaultView, page);
    return Object.freeze({ html: view.html, load, onClick });
  }

  return Object.freeze({ paneHtml, createView, scopeId, pasteBoxHtml, growPaste, SAY });
}));
