// Context on the remote (RM5, D5): what every orb is told, in the same groups as the computer's Settings (Only you,
// Where your orbs work, Everyone in a workspace, From Covort), from the context route (R4), and a file opened in a reader
// from R5: its part of the text with anything that looks like a key hidden, and Previous and Next for a long file. It is
// read only on both sides: Open in editor and Show in folder stay on the computer. A file is shown as escaped plain text,
// never as Markdown or HTML, and no link in it is made live, since a project's CLAUDE.md or a teammate's notes are other
// people's words (S14). The remote never shows a full path: a path that starts with a drive letter or two slashes is
// cut to its last two parts here too. Both layers of context show (CTX decision 6): This computer, your own context files
// and what you know about each workspace under Only you; each workspace's context files with "Added by <Name>" and
// that person's dot, yours kept on this computer with its note, and a file Covort leaves out tagged so. Adding,
// removing and opening a folder stay on the computer: nothing here offers them. html() is pure; act() and load() take the remote's page ({ui, setUi, get, load}),
// and this view's state lives in ui.rm.context. It also draws the other read-only list, every key (the Commands list from
// R3, keysHtml and loadKeys), and lends web/phone-settings.js the remote's small kit: escaping, short paths, numbers in
// Consolas, a QR code, a look that never throws (ask), a state patch under ui.rm (patcher), and a view's place kept
// through a repaint (keepPlace). In a page this is window.AidinalPhoneContext.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneContext = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const LIST_URL = '/api/phone/context';
  const KEYS_URL = '/api/phone/commands';
  const QR_PATH = /^(?:M\d{1,3} \d{1,3}h\d{1,3}v1h-\d{1,3}z){0,4000}$/;
  const QR_BOX_MOST = 120;
  const MASK = '•'.repeat(8);
  const ID = /^[a-f0-9]{12}$/;
  const PART = /^\d{1,4}$/;
  const HEX = /^#[0-9a-f]{6}$/i;
  // The tag lib/context-files.js gives a file its orbs do not get.
  const LEFT_OUT = 'Left out';
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const WORDS = Object.freeze({
    looking: 'Looking at what your orbs are told.', reading: 'Reading the file.', empty: 'This file is empty.',
    unreachable: 'Covort cannot be reached right now.', tryAgain: 'Try again', back: 'Context',
    masked: 'Hidden, as it looks like a key', edit: 'Open it in your editor on the computer to change it.',
    previous: 'Previous', next: 'Next', keysLoading: 'Looking at the keys.', noKeys: 'There are no keys to show yet.',
  });
  // A full path: a drive letter, or two slashes that do not follow a scheme's colon. Taken up to a space or a quote.
  const FULL_PATH = /(^|[\s"'(=,;<>[])((?:[A-Za-z]:[\\/]|\\\\|\/\/)[^\s"'<>|]*)/g;
  const ICONS = Object.freeze({
    personal: '<circle cx="8" cy="5.6" r="2.6"/><path d="M2.8 14c.6-2.7 2.7-4.3 5.2-4.3s4.6 1.6 5.2 4.3"/>',
    projects: '<path d="M1.8 4.3c0-.6.4-1 1-1h3.3l1.4 1.6h5.7c.6 0 1 .4 1 1v6.3c0 .6-.4 1-1 1H2.8c-.6 0-1-.4-1-1z"/>',
    workspace: '<circle cx="5.6" cy="5.8" r="2.1"/><circle cx="11" cy="6.6" r="1.7"/><path d="M1.8 13.4c.5-2.3 2-3.6 3.8-3.6s3.3 1.3 3.8 3.6M10 9.9c1.9-.2 3.6.9 4.2 3.1"/>',
    covort: '<path d="M8 1.8c2.5 3 4.2 5.2 4.2 7.6a4.2 4.2 0 0 1-8.4 0C3.8 7 5.5 4.8 8 1.8z"/>',
  });
  const CHEVRON = '<svg class="rc-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>';
  const BACK = '<svg class="rc-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5"/></svg>';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const list = v => (Array.isArray(v) ? v : []);
  const str = v => (typeof v === 'string' ? v : '');
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const slug = v => str(v).replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 60);
  const scopeOf = id => (str(id).startsWith('workspace') ? 'workspace' : slug(id));
  const errorOf = (json, fallback) => (isObj(json) && str(json.error) ? json.error : fallback);
  // A number in a sentence, never one inside a word or a file name.
  const NUMBER = /(^|[^\w.\\])(\d(?:[\d,:]*\d)?(?:\.\d+)?)(?![\w])/g;

  // ---------- the remote's kit, shared with web/phone-settings.js ----------

  /**
   * Text with every full path cut to its last two parts; a web address and a path from the home folder stay whole.
   * @param {*} text
   * @returns {string}
   */
  function shortPaths(text) {
    return str(text).replace(FULL_PATH, (whole, lead, p) => {
      const sep = p.includes('\\') ? '\\' : '/';
      return lead + p.split(/[\\/]+/).filter(Boolean).filter(s => !/^[A-Za-z]:$/.test(s)).slice(-2).join(sep);
    });
  }

  /**
   * Text escaped, its full paths cut short and its numbers in Consolas (span.num).
   * @param {*} text
   * @returns {string}
   */
  function numsHtml(text) {
    const s = shortPaths(text);
    let out = '', last = 0;
    for (const m of s.matchAll(NUMBER)) {
      const at = m.index + m[1].length;
      out += `${esc(s.slice(last, at))}<span class="num">${esc(m[2])}</span>`;
      last = at + m[2].length;
    }
    return out + esc(s.slice(last));
  }

  /**
   * One look or post through the page, as {status, json, etag}; a throw or an answer of another shape is {status: 0}.
   * @param {() => Promise<{status: number, json: *, etag?: string}>} run
   * @returns {Promise<{status: number, json: object|null, etag: string}>}
   */
  async function ask(run) {
    const none = { status: 0, json: null, etag: '' };
    try {
      const got = await run();
      return isObj(got) && Number.isInteger(got.status) ? { status: got.status, json: isObj(got.json) ? got.json : null, etag: typeof got.etag === 'string' ? got.etag : '' } : none;
    } catch { return none; }
  }

  /**
   * A view's state in ui.rm, and how to change it: always a new object through page.setUi, never edited in place.
   * @param {string} name the view's name under ui.rm
   * @returns {{of: (ui: object) => object, patch: (page: object, change: object) => void}}
   */
  function patcher(name) {
    const of = ui => (isObj(ui) && isObj(ui.rm) && isObj(ui.rm[name]) ? ui.rm[name] : {});
    const patch = (page, change) => page.setUi({ rm: { ...(isObj(page.ui) && isObj(page.ui.rm) ? page.ui.rm : {}), [name]: { ...of(page.ui), ...change } } });
    return Object.freeze({ of, patch });
  }

  const { of: stateOf, patch } = patcher('context');

  /**
   * Keeps a view's place through a repaint. The phone page writes a part's HTML again on every change, so a new copy of
   * the view would start at its top with its row of tabs scrolled to the left: the box it scrolls in and its row keep
   * where they were. A view that closes forgets its place, so it opens at its top next time.
   * @param {Document} doc
   * @param {string} view the view's root, such as .rs
   * @param {string} row its row that scrolls sideways, such as .rs-groups
   */
  function keepPlace(doc, view, row) {
    const win = doc && doc.defaultView;
    if (!win || typeof win.MutationObserver !== 'function' || !doc.body) return;
    let place = { left: 0, top: 0 }, seen = null;
    const scrolls = p => p.scrollHeight > p.clientHeight && /auto|scroll/.test(win.getComputedStyle(p).overflowY);
    const boxOf = el => { let p = el.parentElement; while (p && p !== doc.body && !scrolls(p)) p = p.parentElement; return p === doc.body ? null : p; };
    doc.addEventListener('scroll', e => {
      const t = e.target;
      if (t && typeof t.matches === 'function' && t.matches(row)) place = { ...place, left: t.scrollLeft };
      else if (t && typeof t.scrollTop === 'number' && typeof t.querySelector === 'function' && t.querySelector(view)) place = { ...place, top: t.scrollTop };
    }, true);
    new win.MutationObserver(() => {
      const el = doc.querySelector(view);
      if (!el) { seen = null; place = { left: 0, top: 0 }; return; }
      if (el === seen) return;
      seen = el;
      // Only a fresh copy, still at its start: one the view already scrolled itself (a new group's top) keeps that.
      const r = el.querySelector(row), box = boxOf(el);
      if (r && r.scrollLeft === 0) r.scrollLeft = place.left;
      if (box && box.scrollTop === 0) box.scrollTop = place.top;
    }).observe(doc.body, { childList: true, subtree: true });
  }

  /**
   * An address as a QR code from the path lib/settings-model.js drew, with the address under it. A code that is not
   * plainly a path and a box is left out; the address still shows.
   * @param {string} value the address
   * @param {{box: number, d: string}} [code]
   * @returns {string}
   */
  function qrHtml(value, code) {
    const c = isObj(code) ? code : {};
    const good = Number.isInteger(c.box) && c.box > 0 && c.box <= QR_BOX_MOST && typeof c.d === 'string' && QR_PATH.test(c.d);
    const svg = good ? `<svg class="rc-qr-code" viewBox="0 0 ${c.box} ${c.box}" role="img" aria-label="A QR code of the address below" shape-rendering="crispEdges">`
      + `<rect width="${c.box}" height="${c.box}" fill="#f2f6f3"/><path d="${c.d}" fill="#0b120f"/></svg>` : '';
    return `<div class="rc-qr">${svg}<span>${esc(value).replace(/[./]/g, '$&<wbr>')}</span></div>`;
  }

  /**
   * Reads every key (the Commands list, R3) once into a view's state: commands, or keysError when it could not.
   * @param {object} page the remote's page
   * @param {{of: Function, patch: Function}} view the view's patcher
   * @returns {Promise<void>}
   */
  async function loadKeys(page, view) {
    if (isObj(view.of(page.ui).commands)) return;
    const got = await ask(() => page.get(KEYS_URL));
    const ok = got.status === 200 && isObj(got.json) && Array.isArray(got.json.groups);
    view.patch(page, ok ? { commands: got.json } : { keysError: errorOf(got.json, WORDS.unreachable) });
  }

  /**
   * The Commands list (R3) as HTML, read only: each group's keys as keycaps.
   * @param {{groups: Array<{title: string, items: Array<{keys: string|string[], say: string}>}>}|null} got the route's answer
   * @param {string} [error] why it could not be read
   * @returns {string}
   */
  function keysHtml(got, error) {
    if (!isObj(got)) return `<p class="rc-wait rc-keys">${esc(error) || WORDS.keysLoading}</p>`;
    const groups = list(got.groups).filter(g => isObj(g) && list(g.items).length);
    if (!groups.length) return `<p class="rc-wait rc-keys">${WORDS.noKeys}</p>`;
    const caps = keys => (Array.isArray(keys) ? keys : [keys]).filter(k => typeof k === 'string' && k).map(k => `<kbd class="rc-cap">${esc(k)}</kbd>`).join('');
    const item = i => `<div class="rc-key"><span>${esc(i.say)}</span><span class="rc-caps">${caps(i.keys)}</span></div>`;
    return `<div class="rc-keys">${groups.map(g => `<h5>${esc(g.title)}</h5>${list(g.items).filter(isObj).map(item).join('')}`).join('')}</div>`;
  }

  // ---------- drawing, from data ----------

  const pathHtml = p => esc(shortPaths(p)).replace(/[\\/]/g, sep => `${sep}<wbr>`);
  const filesWord = n => `${n} ${n === 1 ? 'file' : 'files'}`;
  const orbHtml = o => `<span class="rc-orb"${HEX.test(str(o.color)) ? ` style="--orb:${o.color}"` : ''}><i aria-hidden="true"></i>${esc(o.name)}</span>`;
  const whoDot = p => (isObj(p) && HEX.test(str(p.color)) ? `<i class="rc-who" style="--who:${p.color}" aria-hidden="true"></i>` : '');

  function itemHtml(item) {
    const label = `<span class="rc-label">${whoDot(item.person)}${esc(item.label)}${str(item.who) ? `<span class="rc-tag${item.who === LEFT_OUT ? ' is-out' : ''}">${esc(item.who)}</span>` : ''}</span>`;
    const note = str(item.note) ? `<span class="rc-note">${esc(shortPaths(item.note))}</span>` : '';
    if (item.kind === 'missing' || !ID.test(str(item.id))) {
      return `<li class="rc-item rc-missing"><div class="rc-doc"><span class="rc-main">${label}${note}</span></div></li>`;
    }
    const orbs = list(item.orbs).filter(o => isObj(o) && str(o.name));
    const main = `<span class="rc-main">${label}${note}${orbs.length ? `<span class="rc-orbs">${orbs.map(orbHtml).join('')}</span>` : ''}`
      + `${str(item.where) ? `<span class="rc-where">${pathHtml(item.where)}</span>` : ''}</span>`;
    const meta = `<span class="rc-meta"><span>${esc(item.changed)}</span><span class="num">${esc(item.size)}</span></span>`;
    return `<li class="rc-item"><button type="button" class="rc-doc" data-act="rm-ctx-read" data-id="${esc(item.id)}">${main}${meta}${CHEVRON}</button></li>`;
  }

  function groupHtml(g) {
    const id = `rc-g-${slug(g.id)}`, items = list(g.items).filter(isObj), scope = scopeOf(g.id);
    const found = items.filter(i => i.kind !== 'missing').length;
    const icon = ICONS[scope] ? `<svg class="rc-icon" viewBox="0 0 16 16" aria-hidden="true">${ICONS[scope]}</svg>` : '';
    const body = items.length ? `<ul class="rc-list">${items.map(itemHtml).join('')}</ul>` : `<p class="rc-empty">${esc(g.empty)}</p>`;
    return `<section class="rc-group" aria-labelledby="${id}"><h4 class="rc-h">${icon}<span id="${id}">${esc(g.title)}</span><span class="num rc-count">${filesWord(found)}</span></h4>`
      + `${str(g.say) ? `<p class="rc-say">${esc(g.say)}</p>` : ''}${body}</section>`;
  }

  // A line of the file, escaped: a Markdown heading set apart with its # kept, and each hidden key said in words.
  function lineHtml(line) {
    const body = esc(line).split(MASK).join(`<span class="rc-masked">${WORDS.masked}</span>`);
    return /^#{1,6}\s/.test(line) ? `<span class="rc-md">${body}</span>` : body;
  }

  function hiddenNote(n) {
    if (!(Number.isInteger(n) && n > 0)) return '';
    return `<p class="rc-hidden">${n === 1 ? '1 line that looks like a key is' : `${n} lines that look like keys are`} hidden in this file.</p>`;
  }

  function pagerHtml(id, part, parts) {
    if (!(Number.isInteger(parts) && parts > 1)) return '';
    const step = (to, words, off) => `<button type="button" class="btn" data-act="rm-ctx-part" data-id="${esc(id)}" data-part="${to}"${off ? ' disabled' : ''}>${words}</button>`;
    return `<div class="rc-pager">${step(part - 1, WORDS.previous, part <= 0)}<span class="num rc-part">Part ${part + 1} of ${parts}</span>`
      + `${step(part + 1, WORDS.next, part >= parts - 1)}</div>`;
  }

  function textHtml(item, r) {
    if (!isObj(r) || r.loading) return `<p class="rc-wait">${WORDS.reading}</p>`;
    if (str(r.error)) return `<p class="rc-error" role="alert">${esc(r.error)}</p>`;
    const text = str(r.text), part = Number.isInteger(r.part) ? r.part : 0, parts = Number.isInteger(r.parts) ? r.parts : 1;
    if (!text && parts <= 1) return `<p class="rc-wait">${WORDS.empty}</p>`;
    return `${hiddenNote(r.hidden)}<pre class="rc-text" tabindex="0" aria-label="${esc(item.label)}, part ${part + 1} of ${parts}">${text.split('\n').map(lineHtml).join('\n')}</pre>`
      + pagerHtml(item.id, part, parts);
  }

  function readerHtml(item, reading) {
    const r = isObj(reading) && reading.id === item.id ? reading : null;
    const where = [shortPaths(item.where), str(item.changed)].filter(Boolean).map(esc).join(' · ');
    return `<div class="rc-reader" role="region" aria-labelledby="rc-title"><button type="button" class="rc-back" data-act="rm-ctx-back">${BACK}${WORDS.back}</button>`
      + `<h4 class="rc-title" id="rc-title">${esc(item.label)}</h4><p class="rc-where">${where}${str(item.size) ? ` · <span class="num">${esc(item.size)}</span>` : ''}</p>`
      + `<p class="rc-edit">${WORDS.edit}</p>${textHtml(item, r)}</div>`;
  }

  const itemIn = (listed, id) => (isObj(listed) ? list(listed.groups).flatMap(g => (isObj(g) ? list(g.items) : [])).find(i => isObj(i) && i.id === id) : null) || null;

  /**
   * Context as HTML: the open file's reader, or each group with its files.
   * @param {{groups: object[]}|null} view the context route's answer (R4); anything else means the one this page holds
   * @param {{rm?: {context?: {list?: object, error?: string, open?: string, reading?: object}}}} ui
   * @returns {string}
   */
  function html(view, ui) {
    const st = stateOf(ui), listed = isObj(view) && Array.isArray(view.groups) ? view : st.list;
    if (!isObj(listed)) {
      return str(st.error) ? `<p class="rc-error" role="alert">${esc(st.error)}</p><button type="button" class="btn" data-act="rm-ctx-retry">${WORDS.tryAgain}</button>`
        : `<p class="rc-wait">${WORDS.looking}</p>`;
    }
    const open = str(st.open) ? itemIn(listed, st.open) : null;
    if (open && open.kind !== 'missing') return readerHtml(open, st.reading);
    return `<div class="rc">${list(listed.groups).filter(isObj).map(groupHtml).join('')}</div>`;
  }

  // ---------- the remote's page: asking and tapping ----------

  const backToPage = page => { if (typeof page.load === 'function') page.load(); };

  /**
   * Reads the list again (R4). The open file stays open while it is still listed.
   * @param {{ui: object, setUi: Function, get: Function, load?: Function}} page
   * @returns {Promise<void>}
   */
  async function load(page) {
    const got = await ask(() => page.get(LIST_URL));
    if (got.status === 401) { backToPage(page); return; }
    if (got.status !== 200 || !isObj(got.json) || !Array.isArray(got.json.groups)) { patch(page, { error: errorOf(got.json, WORDS.unreachable) }); return; }
    const st = stateOf(page.ui), keep = str(st.open) && itemIn(got.json, st.open);
    patch(page, { list: got.json, error: '', ...(keep ? {} : { open: '', reading: null }) });
  }

  async function read(page, id, part) {
    const seq = (Number.isInteger(stateOf(page.ui).seq) ? stateOf(page.ui).seq : 0) + 1;
    patch(page, { seq, open: id, reading: { id, part, loading: true } });
    const got = await ask(() => page.get(`${LIST_URL}/${id}?part=${part}`));
    if (stateOf(page.ui).seq !== seq) return;
    if (got.status === 401) { backToPage(page); return; }
    const ok = got.status === 200 && isObj(got.json) && typeof got.json.text === 'string';
    patch(page, { reading: ok ? { ...got.json, id } : { id, error: errorOf(got.json, WORDS.unreachable) } });
  }

  /**
   * A tap on one of this view's own controls (data-act rm-ctx-*): open a file, its next or previous part, back to the
   * list, or try again. An id or a part that is not plainly one asks nothing.
   * @param {object} page the remote's page
   * @param {{dataset: object, disabled?: boolean, closest?: Function}} el
   * @returns {boolean} true when the tap was this view's
   */
  function act(page, el) {
    const t = el && typeof el.closest === 'function' ? el.closest('[data-act]') : el;
    const data = t && isObj(t.dataset) ? t.dataset : {};
    const what = str(data.act);
    if (!what.startsWith('rm-ctx-')) return false;
    if (t.disabled === true) return true;
    if (what === 'rm-ctx-back') { patch(page, { open: '', reading: null, seq: (stateOf(page.ui).seq || 0) + 1 }); return true; }
    if (what === 'rm-ctx-retry') { load(page); return true; }
    const id = str(data.id), part = what === 'rm-ctx-read' ? '0' : str(data.part);
    if (!ID.test(id) || !PART.test(part)) return true;
    read(page, id, Number(part));
    return true;
  }

  const STYLE_ID = 'rc-style';
  const STYLE = [
    '.rc-group{margin:0 0 28px}',
    '.rc-h{display:flex;align-items:center;gap:9px;margin:0 4px 3px;font:normal 17px/1.3 Georgia,serif;letter-spacing:-.01em;color:var(--text,#eef2ed)}',
    '.rc-icon{width:17px;height:17px;flex:none;fill:none;stroke:#8fb09e;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round}',
    '.rc-count{margin-left:auto;font-size:12px;color:var(--muted,#8fa59a);font-variant-numeric:tabular-nums}',
    '.rc-say{margin:0 4px 10px 30px;color:var(--muted,#8fa59a);font-size:13px;line-height:1.45}',
    '.rc-empty{margin:0 4px 0 30px;color:var(--muted,#8fa59a);font-size:13.5px}',
    '.rc-list{list-style:none;margin:0;padding:0 4px;border:1px solid var(--line,#24322c);border-radius:14px;background:linear-gradient(180deg,#111b18,#0c1312);',
    'box-shadow:0 14px 28px -22px #000,inset 0 1px 0 #ffffff0a}',
    '.rc-item+.rc-item{border-top:1px solid #1d2925}',
    '.rc-doc{display:grid;grid-template-columns:minmax(0,1fr) auto 12px;align-items:center;column-gap:12px;width:100%;min-height:56px;padding:11px 10px 12px;border:0;',
    'border-radius:12px;background:none;color:inherit;font:inherit;text-align:left;transition:background-color .2s ease}',
    'button.rc-doc:active{background:#16211d}',
    '@media (hover:hover){button.rc-doc:hover{background:#121b18}}',
    '.rc-missing .rc-doc{grid-template-columns:minmax(0,1fr)}',
    '.rc-main{display:flex;flex-direction:column;gap:2px;min-width:0}',
    '.rc-label{display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px;font-size:15px;line-height:1.3;color:var(--text,#eef2ed)}',
    '.rc-missing .rc-label{color:var(--soft,#b4c9bc)}',
    '.rc-note{font-size:13px;line-height:1.4;color:var(--muted,#8fa59a)}',
    '.rc-where{font-size:12.5px;line-height:1.4;color:#859a90;overflow-wrap:anywhere}',
    '.rc-meta{display:flex;flex-direction:column;align-items:flex-end;gap:3px;font-size:12px;color:var(--muted,#8fa59a);text-align:right;white-space:nowrap}',
    '.rc-meta .num{font-size:12px;color:#a9bbb2;font-variant-numeric:tabular-nums}',
    '.rc-chev{width:12px;height:12px;flex:none;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;color:#6f847a}',
    '.rc-tag{padding:2px 8px 3px;border:1px solid var(--edge,#3b5346);border-radius:999px;color:var(--soft,#b4c9bc);font:600 11px/1.2 "Segoe UI",system-ui,sans-serif}',
    '.rc-tag.is-out{border-color:#6b4a40;color:var(--bad,#ffa9a0)}',
    '.rc-who{width:8px;height:8px;flex:none;border-radius:50%;background:var(--who)}',
    '.rc-orbs{display:flex;flex-wrap:wrap;gap:2px 12px;margin-top:2px;font-size:12.5px;color:#c9d7d0}',
    '.rc-orb{display:inline-flex;align-items:center;gap:6px}',
    '.rc-orb i{width:8px;height:8px;border-radius:50%;background:var(--orb,#8fa59a);box-shadow:0 1px 4px -1px var(--orb,#8fa59a)}',
    '.rc-wait{margin:8px 4px;color:var(--muted,#8fa59a)}',
    '.rc-error{margin:8px 4px 12px;color:var(--bad,#ffa9a0)}',
    '.rc-reader{animation:rc-in .28s cubic-bezier(.16,1,.3,1)}',
    '@keyframes rc-in{from{opacity:0;transform:translateX(10px)}to{opacity:1;transform:none}}',
    '.rc-back{display:inline-flex;align-items:center;gap:6px;min-height:44px;margin:-6px 0 2px -6px;padding:0 10px 0 6px;border:0;border-radius:10px;background:none;',
    'color:var(--mint,#c2efd0);font:600 15px/1 "Segoe UI",system-ui,sans-serif}',
    '.rc-back .rc-chev{width:14px;height:14px;color:var(--mint,#c2efd0)}',
    '.rc-title{margin:4px 2px 4px;font:normal 23px/1.2 Georgia,serif;letter-spacing:-.02em;color:var(--text,#eef2ed);overflow-wrap:anywhere}',
    '.rc-reader>.rc-where{margin:0 2px 10px}',
    '.rc-edit{display:flex;margin:0 2px 12px;color:var(--soft,#b4c9bc);font-size:13.5px}',
    '.rc-hidden{margin:0 2px 10px;color:#c8d7cf;font-size:13px}',
    '.rc-text{margin:0;padding:14px 15px 16px;border:1px solid #1b2622;border-radius:13px;background:#070b0a;box-shadow:inset 0 1px 0 #ffffff06;',
    'color:#d7e1dc;font:14px/1.62 "Segoe UI",system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4;user-select:text}',
    '.rc-text:focus-visible{outline-offset:2px}',
    '.rc-md{font:normal 16px/1.6 Georgia,serif;color:#f1f5f3}',
    '.rc-masked{display:inline-block;padding:0 7px 1px;border:1px solid #2c3a35;border-radius:6px;background:#141d1a;color:#9fb4ac;font-size:12px;line-height:1.5;white-space:nowrap}',
    '.rc-pager{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:12px 0 4px}',
    '.rc-part{font-size:13px;color:var(--soft,#b4c9bc);font-variant-numeric:tabular-nums}',
    // Every key, under the Commands row in Settings: each one's words and its keycaps.
    '.rc-keys{flex:1 1 100%;margin:0}.rc-keys h5{margin:10px 0 4px;font:600 12.5px/1.3 "Segoe UI",system-ui,sans-serif;color:#8fb09e}',
    '.rc-key{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid #1d2925;font-size:13.5px;color:var(--soft,#b4c9bc)}',
    '.rc-caps{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px}',
    '.rc-cap{padding:4px 8px;border:1px solid #364540;border-radius:6px;background:#111817;box-shadow:0 1px 1px #00000080;color:#e3ebe6;',
    'font:600 12px/1 "Segoe UI",system-ui,sans-serif;white-space:nowrap}',
    // An address as a QR code, light so a camera reads it at a glance, with the address under it.
    '.rc-qr{display:flex;flex-direction:column;align-items:center;gap:9px;width:100%;padding:4px 0 2px}',
    '.rc-qr-code{display:block;width:168px;height:168px;border-radius:10px;box-shadow:0 12px 30px -16px #000}',
    '.rc-qr span{max-width:300px;font-size:12.5px;line-height:1.35;color:var(--soft,#b4c9bc);text-align:center;overflow-wrap:anywhere}',
    '@media (prefers-reduced-motion:reduce){.rc-reader{animation:none}.rc-doc{transition:none}}',
  ].join('');

  /**
   * Adds the view's styles to a document once.
   * @param {Document} doc
   */
  function style(doc) {
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }

  return Object.freeze({ html, act, load, style, keysHtml, loadKeys, qrHtml, keepPlace, shortPaths, numsHtml, esc, ask, patcher, WORDS, STYLE });
}));
