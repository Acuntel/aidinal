// The remote's navigation (briefs/RM.md D8, D9), the phone page's plug-in (web/phone.js): a round Settings button in
// the head, a New tile ending the orbs row (and a button when none is open), and the remote's own sheets. Each sheet
// has an address (#settings/<group>, #new, #orb/<id>, #orb/<owner>/<id>, #mock/<id>, #helpers/<id>): opening one
// pushes a history entry, so Back or an iPhone's edge swipe closes it, Close goes back that entry itself, a reload opens
// it again, and a Settings group replaces it. A sheet's views are asked for with an ETag, again on the settings event and
// every 15 s while Settings is open and seen. From 760 px the page is two panes: the head, the orbs as a list, Needs
// you and the main orb's card on the left; on the right the open sheet docked, or the main orb's Plain and Terminal.
// What a sheet holds is drawn by the Settings, Context, New orb, orb tools and helpers modules (window.AidinalPhoneSettings
// and the rest, {html, act, style}), each optional. In a page this is window.AidinalPhoneRemote; Node loads it too.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const deps = { sheetPage: need('AidinalPhoneSheet', './phone-sheet.js'), root };
  if (!deps.sheetPage) throw new Error('The remote\'s navigation needs /web/phone-sheet.js, so load it first.');
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneRemote = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { sheetPage, root } = deps;

  const WIDE_PX = 760;                 // two panes from this window width (D9)
  const TICK_MS = 5000;                // the open sheet's clock
  const SETTINGS_TICKS = 3;            // open Settings asks again every third tick: every 15 s (D2)
  const GROUPS = Object.freeze(['account', 'preferences', 'devices', 'workspace', 'context']);
  const ID = /^[A-Za-z0-9_-]{1,80}$/, OWNER = /^[a-z0-9_-]{1,40}$/;
  const OWN_ACTS = Object.freeze(['rm-settings', 'rm-new', 'rm-group', 'rm-retry']);
  // Which module draws and answers a sheet's parts, the open sheet's own asked first.
  const MODULES = Object.freeze({ settings: 'AidinalPhoneSettings', context: 'AidinalPhoneContext', new: 'AidinalPhoneNew', tools: 'AidinalPhoneOrbTools', helpers: 'AidinalPhoneHelpers' });
  const FIRST = Object.freeze({ settings: ['settings', 'context'], new: ['new'], helpers: ['helpers'], orb: ['tools'], main: ['tools'] });
  const WORDS = Object.freeze({
    settings: 'Settings', newOrb: 'New orb', start: 'Start a new orb', newTile: 'New', helpers: 'Helpers', mainOrb: 'Main orb', groups: 'Settings groups',
    asking: 'Asking your computer.', unreachable: 'Covort cannot be reached right now.', tryAgain: 'Try again', on: 'On', off: 'Off',
    readOnly: 'Change these on the computer for now.', newLater: 'Start an orb on the computer for now.', helpersLater: 'See this orb\'s helpers on the computer for now.',
    group: Object.freeze({ account: 'Account', preferences: 'Preferences', devices: 'Devices', workspace: 'Workspace', context: 'Context' }),
  });
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><circle cx="12" cy="12" r="3.1"/>'
    + '<path d="M12 2.8l1.6 2.3 2.7-.7.5 2.8 2.6 1-1.2 2.5 1.2 2.6-2.6 1-.5 2.8-2.7-.7L12 21.2l-1.6-2.3-2.7.7-.5-2.8-2.6-1 1.2-2.6-1.2-2.5 2.6-1 .5-2.8 2.7.7z"/></svg>';
  const PLUS = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.2v11.6M4.2 10h11.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const rmOf = ui => (isObj(ui) && isObj(ui.rm) ? ui.rm : {});
  const mod = key => { const m = root ? root[MODULES[key]] : null; return isObj(m) ? m : null; };
  // A module's part, called safely: a string, else nothing.
  function drawn(key, ...args) {
    const m = mod(key);
    if (!m || typeof m.html !== 'function') return '';
    try { const out = m.html(...args); return typeof out === 'string' ? out : ''; } catch { return ''; }
  }

  /** One column below 760 px, two panes at 760 px and wider.
   * @param {Window|null} win @returns {'narrow'|'wide'} */
  function layout(win) {
    const w = isObj(win) ? Number(win.innerWidth) : 0;
    return Number.isFinite(w) && w >= WIDE_PX ? 'wide' : 'narrow';
  }

  // ---------- what the page draws ----------

  /** The head's round Settings button. */
  const headHtml = () => `<button type="button" class="rm-gear" data-act="rm-settings" aria-label="${WORDS.settings}">${GEAR}</button>`;

  /** The New tile at the end of the orbs row: a hollow ring with a plus where a drop would be. */
  const orbsTailHtml = () => `<li class="orb rm-new-orb"><button type="button" class="drop rm-new" data-act="rm-new" aria-label="${WORDS.start}">`
    + `<span class="rm-ring" aria-hidden="true">${PLUS}</span></button><span class="name">${WORDS.newTile}</span></li>`;

  /** The button under the empty orbs line. */
  const emptyHtml = () => `<button type="button" class="btn rm-start" data-act="rm-new">${WORDS.start}</button>`;

  const waitHtml = ui => (str(rmOf(ui).error)
    ? `<p class="bad rm-said" role="alert">${esc(rmOf(ui).error)}</p><button type="button" class="btn" data-act="rm-retry">${WORDS.tryAgain}</button>`
    : `<p class="muted rm-said" role="status">${WORDS.asking}</p>`);

  function groupsHtml(view, open) {
    const titled = Object.fromEntries(list(isObj(view) ? view.groups : null).filter(g => isObj(g) && GROUPS.includes(g.id)).map(g => [g.id, str(g.title)]));
    const one = id => `<button type="button" role="tab" class="rm-group" data-act="rm-group" data-group="${id}" aria-selected="${id === open}">${esc(titled[id] || WORDS.group[id])}</button>`;
    return `<div class="rm-groups" role="tablist" aria-label="${WORDS.groups}">${GROUPS.map(one).join('')}</div>`;
  }

  function valueOf(row) {
    if (row.kind === 'toggle') return [row.value === true ? WORDS.on : WORDS.off, ''];
    if (row.kind === 'slider' || typeof row.value === 'number') return [String(row.value), ' class="num"'];
    const option = list(row.options).find(o => isObj(o) && o.value === row.value);
    return [option ? str(option.label) : str(row.value), ''];
  }

  // Settings without its page: the open group's rows as label and value, read only, each with its reason.
  function rowsHtml(view) {
    const rows = r => { const [v, cls] = valueOf(r); return `<div class="rm-row"><dt>${esc(r.label)}</dt><dd${cls}>${esc(v)}</dd>${str(r.why) ? `<p class="muted">${esc(r.why)}</p>` : ''}</div>`; };
    const section = x => `<section class="rm-section"><h3>${esc(x.title)}</h3>${str(x.say) ? `<p class="muted">${esc(x.say)}</p>` : ''}`
      + `<dl>${list(x.rows).filter(r => isObj(r) && r.kind !== 'button').map(rows).join('')}</dl></section>`;
    return `${list(view.sections).filter(isObj).map(section).join('')}<p class="muted rm-said">${WORDS.readOnly}</p>`;
  }

  function settingsBody(ui) {
    const sh = ui.sheet, rm = rmOf(ui);
    const view = isObj(rm.settings) && rm.settings.group === sh.group ? rm.settings : null;
    const ctx = sh.group === 'context' && isObj(rm.context) ? drawn('context', rm.context, ui) : '';
    if (!view) return (mod('settings') ? '' : groupsHtml(null, sh.group)) + waitHtml(ui);
    return mod('settings') ? drawn('settings', view, ui) + ctx : groupsHtml(view, sh.group) + rowsHtml(view);
  }

  function moduleBody(key, view, ui, later) {
    if (!isObj(view)) return waitHtml(ui);
    return mod(key) ? drawn(key, view, ui) : `<p class="muted rm-said">${later}</p>`;
  }

  /** The remote's own sheets, in the page's sheet frame: Settings, New orb, an orb's helpers; null for any other.
   * @param {object} s the state @param {object} ui what the page holds (sheet, rm) @returns {string|null} */
  function sheetHtml(s, ui) {
    const sh = isObj(ui) && isObj(ui.sheet) ? ui.sheet : {};
    const frame = (title, cls, body) => sheetPage.frameHtml({ title: esc(title), cls: `is-remote ${cls}`, body });
    if (sh.kind === 'settings') return frame(WORDS.settings, 'is-settings', settingsBody(ui));
    if (sh.kind === 'new') return frame(WORDS.newOrb, 'is-new', moduleBody('new', rmOf(ui).models, ui, WORDS.newLater));
    if (sh.kind === 'helpers') return frame(WORDS.helpers, 'is-helpers', moduleBody('helpers', rmOf(ui).helpers, ui, WORDS.helpersLater));
    return null;
  }

  /** The orb tools under an orb's name (the orb tools module), given the sheet's view (web/phone-sheet.js viewOf) and its orb.
   * @param {object} s the state @param {object} ui @param {{kind: string, key: string, tab: string}} view @returns {string} */
  function orbToolsHtml(s, ui, view) {
    if (!mod('tools') || !isObj(view)) return '';
    const sh = isObj(ui) && isObj(ui.sheet) ? ui.sheet : {};
    const orb = view.kind === 'main' ? { id: 'main', name: WORDS.mainOrb, main: true }
      : list(isObj(s) ? s.orbs : null).find(o => isObj(o) && o.id === sh.id && (!sh.owner || o.owner === sh.owner)) || null;
    return drawn('tools', { ...view, orb }, ui);
  }

  // ---------- addresses ----------

  const personOf = ui => (isObj(ui) && isObj(ui.state) && isObj(ui.state.person) ? str(ui.state.person.id) : '');

  /** A sheet's address, or '' for one that has none.
   * @param {object} sheet @param {object} ui what the page holds (its state names who you are) @returns {string} */
  function hashOf(sheet, ui) {
    const sh = isObj(sheet) ? sheet : {};
    const id = ID.test(str(sh.id)) ? sh.id : '';
    if (sh.kind === 'settings') return `#settings/${GROUPS.includes(sh.group) ? sh.group : GROUPS[0]}`;
    if (sh.kind === 'new') return '#new';
    if (sh.kind === 'main') return '#orb/main';
    if (!id) return '';
    if (sh.kind === 'orb') return OWNER.test(str(sh.owner)) && sh.owner !== personOf(ui) ? `#orb/${sh.owner}/${id}` : `#orb/${id}`;
    return sh.kind === 'mock' || sh.kind === 'helpers' ? `#${sh.kind}/${id}` : '';
  }

  function orbSheet(ui, owner, id) {
    const s = isObj(ui) ? ui.state : null;
    if (!isObj(s)) return { pending: true };
    const orb = list(s.orbs).find(o => isObj(o) && o.id === id && (owner ? o.owner === owner : o.own === true));
    return orb ? { kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name, tab: ui.tab === 'term' ? 'term' : 'plain' } : null;
  }

  function mockSheet(ui, id) {
    const s = isObj(ui) ? ui.state : null;
    if (!isObj(s)) return { pending: true };
    const line = list(s.needs).find(l => isObj(l) && l.id === id && l.mock === true);
    return line ? { kind: 'mock', id, title: str(line.title) } : null;
  }

  /** The sheet an address names, {pending: true} for one that waits for the state, or null for none.
   * @param {string} hash @param {object} ui what the page holds (state, tab) @returns {object|null} */
  function sheetOfHash(hash, ui) {
    const [head, ...rest] = str(hash).replace(/^#/, '').split('/');
    if (!str(hash).startsWith('#') || rest.some(p => !ID.test(p))) return null;
    if (head === 'settings' && rest.length <= 1) return GROUPS.includes(rest[0] || GROUPS[0]) ? { kind: 'settings', id: 'settings', title: WORDS.settings, group: rest[0] || GROUPS[0] } : null;
    if (head === 'new' && !rest.length) return { kind: 'new', id: 'new', title: WORDS.newOrb };
    if (head === 'helpers' && rest.length === 1) return { kind: 'helpers', id: rest[0], title: WORDS.helpers };
    if (head === 'mock' && rest.length === 1) return mockSheet(ui, rest[0]);
    if (head !== 'orb' || !rest.length || rest.length > 2) return null;
    if (rest.length === 1 && rest[0] === 'main') return { kind: 'main', id: 'main', title: WORDS.mainOrb, tab: isObj(ui) && ui.tab === 'term' ? 'term' : 'plain' };
    return rest.length === 2 ? (OWNER.test(rest[0]) ? orbSheet(ui, rest[0], rest[1]) : null) : orbSheet(ui, '', rest[0]);
  }

  // ---------- in a page: each page's own navigation ----------

  const pages = new WeakMap();
  function navOf(page) {
    if (!pages.has(page)) pages.set(page, { pending: '', fromPop: false, expectPop: false, cache: new Map(), timer: 0, ticks: 0, group: GROUPS[0] });
    return pages.get(page);
  }
  const historyOf = page => (isObj(page.win) && isObj(page.win.history) && typeof page.win.history.pushState === 'function' ? page.win.history : null);
  const baseOf = win => `${str(win.location && win.location.pathname)}${str(win.location && win.location.search)}`;

  // A sheet that opens pushes its address; one that takes another's place replaces it.
  function pushFor(page, sheet, was) {
    const h = historyOf(page), hash = hashOf(sheet, page.ui);
    if (!h || !hash) return;
    if (was) h.replaceState({ rm: true }, '', hash); else h.pushState({ rm: true }, '', hash);
  }

  // A sheet closed on the page goes back its own entry, and the Back that follows is not taken for another.
  function popFor(page) {
    const h = historyOf(page);
    if (!h) return;
    if (isObj(h.state) && h.state.rm === true) { navOf(page).expectPop = true; h.back(); } else h.replaceState(null, '', baseOf(page.win));
  }

  // ---------- in a page: the views the remote's sheets show ----------

  const URLS = Object.freeze({
    settings: sh => `/api/phone/settings?group=${encodeURIComponent(sh.group)}`, context: () => '/api/phone/context', models: () => '/api/phone/models',
    helpers: sh => `/api/phone/orb/${encodeURIComponent(sh.id)}/helpers`,
  });
  function viewsOf(sh) {
    if (!isObj(sh)) return [];
    if (sh.kind === 'settings') return sh.group === 'context' ? ['settings', 'context'] : ['settings'];
    return sh.kind === 'new' ? ['models'] : sh.kind === 'helpers' && ID.test(str(sh.id)) ? ['helpers'] : [];
  }

  // One view asked for: kept in ui.rm under its name, unless the sheet moved on before it came. An unchanged one (304)
  // is the one kept from before.
  async function ask(page, name) {
    const n = navOf(page), url = URLS[name](page.ui.sheet), had = n.cache.get(url);
    const got = await page.get(url, { etag: had ? had.etag : '' });
    if (!viewsOf(page.ui.sheet).includes(name) || URLS[name](page.ui.sheet) !== url || got.status === 401) return;
    const view = got.status === 304 && had ? had.view : got.status === 200 && isObj(got.json) ? got.json : null;
    if (view && got.status === 200) n.cache.set(url, { etag: str(got.etag), view });
    const error = view ? '' : str(isObj(got.json) ? got.json.error : '') || WORDS.unreachable;
    page.setUi({ rm: { ...rmOf(page.ui), ...(view ? { [name]: view } : {}), error } });
  }

  /** Asks again for every view the open sheet shows. @param {object} page web/phone.js pageOf @returns {Promise<void>} */
  const reload = page => Promise.all(viewsOf(page.ui.sheet).map(name => ask(page, name))).then(() => undefined);

  // While one of the remote's sheets is open: Settings again every 15 s, and New orb every 5 s while a model downloads.
  function tick(page) {
    const n = navOf(page), sh = page.ui.sheet;
    if (!isObj(sh) || (isObj(page.doc) && page.doc.hidden === true)) return;
    n.ticks += 1;
    const pulling = list(rmOf(page.ui).models && rmOf(page.ui).models.items).some(m => isObj(m) && m.pulling === true);
    if ((sh.kind === 'settings' && n.ticks % SETTINGS_TICKS === 0) || (sh.kind === 'new' && pulling)) reload(page);
  }

  function follow(page, sheet) {
    const n = navOf(page), win = page.win;
    if (n.timer) win.clearInterval(n.timer);
    n.timer = 0; n.ticks = 0;
    if (!viewsOf(sheet).length) return;
    if (str(rmOf(page.ui).error)) page.setUi({ rm: { ...rmOf(page.ui), error: '' } });
    reload(page);
    if (typeof win.setInterval === 'function') n.timer = win.setInterval(() => tick(page), TICK_MS);
  }

  /** Shows another Settings group: its address replaces the open one's, and its view is asked for.
   * @param {object} page @param {string} group @returns {boolean} whether it moved */
  function showGroup(page, group) {
    const sh = page.ui.sheet;
    if (!isObj(sh) || sh.kind !== 'settings' || !GROUPS.includes(group) || sh.group === group) return false;
    const next = { ...sh, group };
    navOf(page).group = group;
    page.setUi({ sheet: next });
    const h = historyOf(page);
    if (h) h.replaceState({ rm: true }, '', hashOf(next, page.ui));
    reload(page);
    return true;
  }

  // ---------- in a page: what the page tells the plug-in ----------

  function onBoot(page) {
    style(page.doc);
    Object.keys(MODULES).forEach(key => { const m = mod(key); try { if (m && typeof m.style === 'function') m.style(page.doc); } catch { /* the module draws unstyled */ } });
    const win = page.win, hash = str(win.location && win.location.hash), kept = page.ui.sheet, h = historyOf(page);
    if (!hash && !kept) return;
    if (h) h.replaceState(null, '', baseOf(win));
    if (kept) { pushFor(page, kept, null); follow(page, kept); return; }
    const want = sheetOfHash(hash, page.ui);
    if (want && want.pending) navOf(page).pending = hash;
    else if (want) page.openSheet(want);
  }

  function onPop(page, hash) {
    const n = navOf(page);
    if (n.expectPop) { n.expectPop = false; return; }
    const want = sheetOfHash(hash, page.ui), open = page.ui.sheet;
    n.fromPop = true;
    try {
      if (want && !want.pending && hashOf(want, page.ui) !== hashOf(open, page.ui)) page.openSheet(want);
      else if (!want && open) page.closeSheet();
    } finally { n.fromPop = false; }
  }

  function onSheet(page, data) {
    const n = navOf(page), sheet = isObj(data) ? data.sheet : null;
    if (!n.fromPop) { if (sheet) pushFor(page, sheet, isObj(data) ? data.was : null); else popFor(page); }
    if (isObj(sheet) && sheet.kind === 'settings') n.group = sheet.group;
    follow(page, sheet);
  }

  // The orb whose sheet is docked is marked in the list on the left, by its place in the state's orbs.
  function markOpen(page) {
    const app = isObj(page.doc) && typeof page.doc.getElementById === 'function' ? page.doc.getElementById('app') : null;
    if (!app || !isObj(app.dataset)) return;
    const sh = page.ui.sheet, orbs = list(isObj(page.ui.state) ? page.ui.state.orbs : null);
    const at = isObj(sh) && sh.kind === 'orb' ? orbs.findIndex(o => isObj(o) && o.id === sh.id && o.owner === sh.owner) : -1;
    if (at >= 0) app.dataset.rmOrb = String(at); else delete app.dataset.rmOrb;
  }

  /** The page's events (web/phone.js): boot, state, sheet, settings, popstate and resize.
   * @param {object} page @param {string} name @param {object} data */
  function onEvent(page, name, data) {
    if (!isObj(page)) return;
    const n = navOf(page);
    if (name === 'boot') onBoot(page);
    else if (name === 'popstate') onPop(page, isObj(data) ? str(data.hash) : '');
    else if (name === 'sheet') onSheet(page, data);
    else if (name === 'settings' && isObj(page.ui.sheet) && page.ui.sheet.kind === 'settings') reload(page);
    else if (name === 'state' && n.pending) {
      const want = sheetOfHash(n.pending, page.ui);
      n.pending = '';
      if (want && !want.pending) page.openSheet(want);
    }
    if (name === 'sheet' || name === 'state') markOpen(page);
  }

  // A tap, form or change of the modules': the open sheet's own modules first, then the rest; the first that owns it.
  function toModules(page, el) {
    const sh = isObj(page.ui.sheet) ? page.ui.sheet : {};
    const order = [...new Set([...(FIRST[sh.kind] || []), ...Object.keys(MODULES)])];
    return order.some(key => { const m = mod(key); try { return Boolean(m && typeof m.act === 'function' && m.act(page, el) === true); } catch { return false; } });
  }

  /** A tap on an rm- control: Settings, New orb, a Settings group and Try again here, the rest to the modules.
   * @param {object} page @param {HTMLElement} el @returns {boolean} whether something took it */
  function onClick(page, el) {
    const act = isObj(el) && isObj(el.dataset) ? str(el.dataset.act) : '';
    if (!OWN_ACTS.includes(act)) return toModules(page, el);
    if (act === 'rm-group') return showGroup(page, str(el.dataset.group));
    if (act === 'rm-retry') { page.setUi({ rm: { ...rmOf(page.ui), error: '' } }); reload(page); return true; }
    const sheet = act === 'rm-settings' ? { kind: 'settings', id: 'settings', title: WORDS.settings, group: navOf(page).group } : { kind: 'new', id: 'new', title: WORDS.newOrb };
    page.openSheet(sheet, `[data-act="${act}"]`);
    return true;
  }

  // ---------- the look: the phone's dark glass, Georgia names, the system face for words, Consolas for numbers ----------

  const W = '.app[data-layout="wide"]', OPEN = `body:not(.has-sheet) ${W}`, SHUT = `body.has-sheet ${W}`, EASE = 'cubic-bezier(.2,.9,.25,1)';
  const CSS = [
    `.top .space { margin-left:auto; } .orbs-wrap > .empty { margin:14px var(--side-r) 10px var(--side-l); } .orbs-wrap > .rm-start { margin:0 0 16px var(--side-l); }`,
    `.rm-gear { flex:none; display:grid; place-items:center; width:44px; height:44px; padding:0; border-radius:50%; border:1px solid var(--edge); color:var(--soft);
      background:radial-gradient(120% 120% at 30% 18%, #1c2a25, var(--panel) 62%); box-shadow:0 6px 14px -9px #000, inset 0 1px 0 #ffffff10; transition:color .2s ease, transform .25s ${EASE}; }`,
    `.rm-gear svg { width:21px; height:21px; } .rm-gear:active { transform:scale(.93); color:var(--text); } body.has-sheet .rm-gear { color:var(--mint); border-color:#4d6b5b; }`,
    `.drop.rm-new { display:grid; place-items:center; } .rm-ring { display:grid; place-items:center; width:56px; height:56px; border-radius:50%; border:1.5px solid #3e5a4b; color:var(--mint);
      background:radial-gradient(70% 70% at 34% 28%, #c2efd01c, #c2efd005 58%, transparent 72%); box-shadow:inset 0 1px 0 #ffffff14, inset 0 -6px 12px -8px #000, 0 7px 8px -6px #040e17cc;
      transition:border-color .2s ease, transform .25s ${EASE}; } .rm-ring svg { width:20px; height:20px; } .rm-new:active .rm-ring { transform:scale(.94); border-color:var(--mint); }`,
    `.rm-new-orb .name { color:var(--muted); } .is-remote .rm-said { margin:14px 2px 0; font-size:14px; } .is-remote .rm-said + .btn { margin-top:12px; align-self:flex-start; }`,
    `.rm-groups { position:sticky; top:0; z-index:2; display:flex; gap:4px; margin:0 -16px 14px; padding:3px 16px 10px; overflow-x:auto; scrollbar-width:none;
      background:linear-gradient(var(--bg) 80%, #0a0f0e00); } .rm-groups::-webkit-scrollbar { display:none; }`,
    `.rm-group { flex:none; min-height:40px; padding:0 15px; border:1px solid var(--line); border-radius:20px; background:var(--panel); color:var(--muted); font:600 14px/1 "Segoe UI", system-ui, sans-serif; }
      .rm-group[aria-selected="true"] { color:var(--text); background:#1b2923; border-color:#34493f; box-shadow:0 2px 6px -1px #00000099; }`,
    `.rm-section { margin:0 0 22px; } .rm-section h3 { margin:0 0 4px; font:normal 18px/1.3 Georgia, serif; letter-spacing:-.01em; } .rm-section > .muted { margin:0 0 8px; font-size:13.5px; }
      .rm-section dl { margin:0; } .rm-row { display:grid; grid-template-columns:1fr auto; gap:2px 14px; align-items:center; min-height:48px; padding:10px 0; border-bottom:1px solid var(--line); }
      .rm-row dt { color:var(--text); } .rm-row dd { margin:0; color:var(--soft); text-align:right; overflow-wrap:anywhere; } .rm-row .muted { grid-column:1 / -1; margin:0; font-size:13px; }`,
    // two panes: the column on the left; the open sheet, or with none the main orb, docked on the right (D9)
    `${W} { --rm-max:1280px; --rm-left:clamp(360px, 31vw, 420px); --rm-gut:24px; --rm-edge:max(0px, calc((100vw - var(--rm-max)) / 2));
      --rm-pane:calc(var(--rm-edge) + var(--rm-left) + 2 * var(--rm-gut)); width:calc(var(--rm-left) + 2 * var(--rm-gut)); margin-left:var(--rm-edge); padding:20px var(--rm-gut) 24px; }
      html:has(${W}) body.has-sheet { overflow:auto; }`,
    `${W} .sheet, ${OPEN} > [data-part="chat"] { position:fixed; z-index:20; top:16px; bottom:16px; left:var(--rm-pane); right:calc(var(--rm-edge) + 16px); border:1px solid var(--line);
      border-radius:22px; background:linear-gradient(180deg, #101a17, #0b1110 42%); box-shadow:0 28px 60px -34px #000, 0 10px 24px -18px #000c, inset 0 1px 0 #ffffff0c; }
      ${W} .sheet { padding:6px 24px 18px; overflow-y:auto; } ${W} .rm-groups { margin:0 -24px 14px; padding:3px 24px 10px; background:linear-gradient(#0f1816 80%, #0f181600); }`,
    `${OPEN} > [data-part="chat"] { display:flex; flex-direction:column; padding:6px 24px 96px; overflow:hidden; } ${OPEN} .main-card { flex:1 1 auto; min-height:0; }
      ${OPEN} .main-panel { flex:1 1 0; min-height:0; } ${OPEN} > [data-part="composer"] { position:fixed; z-index:21; left:calc(var(--rm-pane) + 1px); right:calc(var(--rm-edge) + 17px);
      bottom:17px; margin:0; padding:14px 24px 18px; border-radius:0 0 21px 21px; background:linear-gradient(to bottom, #0b111000, #0b1110 22px); }`,
    `${SHUT} > [data-part="composer"], ${SHUT} [data-part="chat"] :is(.tabs, .main-panel, .main-note) { display:none; } ${SHUT} > [data-part="chat"] { flex:none; }`,
    // the orbs as a list down the left: drop, name, count; the one docked on the right marked
    `${W} .orbs-wrap { --side-l:0px; --side-r:0px; margin:12px 0 0; } ${W} .orbs { flex-direction:column; gap:2px; padding:6px 0 12px; overflow:visible; scroll-snap-type:none; }
      ${W} .orb { position:relative; display:grid; grid-template-columns:56px minmax(0, 1fr) auto; align-items:center; column-gap:14px; padding:2px 10px 2px 6px; border-radius:16px;
      transition:background-color .2s ease; } ${W} .orb:hover { background:#ffffff07; } ${W} .orb .drop { margin:4px 0; } ${W} .orb .count { margin:0; } ${W} .owner { top:40px; left:34px; }
      ${W} .orb .name { max-width:none; padding:0; font-size:15.5px; text-align:left; color:var(--text); } ${W} .rm-new-orb .name { color:var(--muted); }`,
    `${Array.from({ length: 24 }, (_, i) => `${W}[data-rm-orb="${i}"] .orb:has(> .drop[data-orb="${i}"])`).join(', ')} { background:#c2efd00c; box-shadow:inset 0 0 0 1px #c2efd026; }`,
    `@media (prefers-reduced-motion: reduce) { .rm-gear, .rm-ring, ${W} .orb { transition:none; } }`,
  ].join('\n');

  /**
   * The navigation's styles, put in the page once.
   * @param {Document} doc
   */
  function style(doc) {
    if (!isObj(doc) || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById('aidinal-phone-nav')) return;
    const el = doc.createElement('style');
    el.id = 'aidinal-phone-nav';
    el.textContent = CSS;
    doc.head.append(el);
  }

  return Object.freeze({
    headHtml, orbsTailHtml, emptyHtml, sheetHtml, orbToolsHtml, onClick, onSubmit: toModules, onChange: toModules, onEvent, layout,
    showGroup, reload, hashOf, sheetOfHash, style, WORDS, GROUPS, WIDE_PX,
  });
}));
