// The model chip in an open orb's head row and in the main orb's (MS, 2026-12-16): a small dropdown right after the
// name. An open orb's name already says its model ("Fable 2"), so at rest its chip is the chevron alone; the main orb's
// ("Main orb") names the model, and drops the word only when its head row has no room for it (fit). Pressed (or Enter,
// Space or Down on it), a small menu opens under it with every model this computer knows, by kind, each with its own
// colour dot, the current one ticked, and one that cannot be picked here dimmed with its one sentence why, which keeps
// its full colour. A pick asks the page's switch door (orb.switchModel, or hub.switchModel), closes the menu as a menu
// does, and says what it did in the page's own line. The shell's model event moves the chip: a switch held (a turn, a
// key, words in the prompt) shows the model it waits for, quiet, with the reason in its label, its menu row and the
// page's line (waits); one on its way shows it dashed and breathing (still under reduced motion); once done the page is
// told, so its name and title follow. Escape (wherever the keyboard is), Tab, a press outside or a pick closes the
// menu, and a menu drawn again keeps the keyboard on its model; Up, Down, Home and End move between the models that can
// be picked. It follows the account menu's look (web/orb-account.js): dark glass, Georgia names, Segoe UI words, a thin
// dark thumb, and brings its own styles, so the pages only place it. In a page this is window.AidinalOrbModel; Node
// loads it with require, and the tests give it a made-up page.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build();
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalOrbModel = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const HEX = /^#[0-9a-f]{6}$/i;
  const UNIT = /(\d) (?=[KMGT]B\b)/g;       // "65 GB" never breaks between the number and its unit
  const STYLE_ID = 'mchip-style';
  const PLACE = Object.freeze({ most: 320, edge: 10, gap: 6, below: 12, nudge: 6 });
  const DOORS = Object.freeze({ models: 'orb.models', pick: 'orb.switchModel' });
  const WORDS = Object.freeze({
    menu: 'Switch the model', claude: 'Claude', local: 'On this computer', onItsWay: 'The switch to it is on its way.',
  });
  const MOVES = Object.freeze({ ArrowDown: 1, ArrowUp: -1 });
  const ease = 'cubic-bezier(.16, 1, .3, 1)';
  const STYLE = [
    `.mchip { flex:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; height:21px; padding:0 8px 0 9px; border-radius:11px; border:1px solid #2f4239;`,
    `  background:rgba(255,255,255,.035); color:#d5e0d9; font:500 11.5px/1 "Segoe UI",sans-serif; white-space:nowrap; cursor:pointer;`,
    `  transition:border-color .16s ${ease}, background-color .16s ${ease}, color .16s ${ease}; }`,
    '.mchip:hover, .mchip[aria-expanded="true"] { border-color:#6f8f80; background:rgba(255,255,255,.065); color:#eef2ed; }',
    '.mchip:active { background:rgba(255,255,255,.09); }',
    '.mchip:focus-visible { outline:2px solid #b9f4cf; outline-offset:1px; }',
    `.mchip .mchev { flex:none; width:5px; height:5px; margin:0 1px 3px 1px; border:solid #9fb4ac; border-width:0 1.3px 1.3px 0; transform:rotate(45deg); transition:transform .2s ${ease}; }`,
    '.mchip[aria-expanded="true"] .mchev { transform:translateY(2.5px) rotate(225deg); }',
    '.mchip.bare, .mchip.tight { width:21px; padding:0; } .mchip.bare .mchev, .mchip.tight .mchev { margin:0 0 3px; }',
    '.mchip.tight .mname { display:none; }',
    '.mchip.held { border-color:#3b5346; background:rgba(194,239,208,.05); } .mchip.held .mname { color:#9fc7ae; }',
    '.mchip.pending { border-style:dashed; border-color:#4f7a62; }',
    '.mchip.pending .mname { animation:mchip-wait 1.6s cubic-bezier(.45, 0, .55, 1) infinite alternate; }',
    '@keyframes mchip-wait { from { opacity:.85; } to { opacity:.35; } }',
    '.mwrap { position:absolute; z-index:5; display:flex; cursor:default; }',
    '.mmenu { flex:1; min-height:0; overflow-y:auto; padding:6px; border-radius:14px; border:1px solid #2f4239; background:#0b100f;',
    `  box-shadow:0 18px 36px -8px rgba(0,0,0,.66), 0 3px 8px rgba(0,0,0,.42); transform-origin:16px 0; animation:mmenu-in .18s ${ease}; }`,
    '@keyframes mmenu-in { from { opacity:0; transform:translateY(-5px) scale(.985); } }',
    '.mmenu::-webkit-scrollbar { width:6px; } .mmenu::-webkit-scrollbar-track { background:transparent; } .mmenu::-webkit-scrollbar-button { display:none; height:0; }',
    '.mmenu::-webkit-scrollbar-thumb { border-radius:3px; background:#2f4239; } .mmenu::-webkit-scrollbar-thumb:hover { background:#4f7a62; }',
    '.mmenu h4 { margin:3px 10px 4px; font:600 11px/1.3 "Segoe UI",sans-serif; letter-spacing:.01em; color:#8fa59a; }',
    '.mmenu .mitem + h4 { margin-top:9px; }',
    '.mmenu .mnote { margin:0 10px 4px; font:11.5px/1.35 "Segoe UI",sans-serif; color:#8fa59a; }',
    '.mitem { display:grid; grid-template-columns:10px 8px auto minmax(0, 1fr); grid-template-rows:auto auto; align-items:center; column-gap:8px; row-gap:2px;',
    '  width:100%; padding:6px 10px 7px; border:0; border-radius:10px; background:none; color:#eef2ed; text-align:left; cursor:pointer; font:inherit; }',
    '.mitem:hover:not(:disabled), .mitem:focus-visible { background:rgba(255,255,255,.05); }',
    '.mitem:focus-visible { outline:2px solid #b9f4cf; outline-offset:-2px; }',
    '.mitem[aria-checked="true"] { background:rgba(194,239,208,.07); }',
    '.mitem .mtick { grid-column:1; justify-self:center; width:4.5px; height:9px; margin-top:-3px; border:solid transparent; border-width:0 1.6px 1.6px 0; transform:rotate(42deg); }',
    '.mitem[aria-checked="true"] .mtick { border-color:#c2efd0; }',
    '.mitem .mdot { grid-column:2; width:8px; height:8px; border-radius:50%; box-shadow:0 0 0 1px rgba(0,0,0,.45); }',
    '.mitem .mname { grid-column:3; font:normal 13.5px/1.2 Georgia,serif; font-variant-numeric:lining-nums; letter-spacing:-.01em; white-space:nowrap; }',
    '.mitem .mfull { grid-column:4; justify-self:end; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:11px; color:#7d9188; }',
    '.mitem[aria-checked="true"] .mfull { color:#9fc7ae; }',
    '.mitem .msay { grid-column:3 / -1; grid-row:2; font-size:11.5px; line-height:1.35; color:#8fa59a; white-space:normal; }',
    '.mitem.pending .msay { color:#c2efd0; } .mitem.pending .mdot { box-shadow:0 0 0 2px #0b100f, 0 0 0 3px #4f7a62; }',
    '.mitem:disabled { cursor:default; } .mitem:disabled > :not(.msay) { opacity:.42; }',
    '@media (prefers-reduced-motion: reduce) { .mmenu { animation:none; } .mchip.pending .mname { animation:none; opacity:.5; } .mchip .mchev { transition:none; } }',
    'body.still .mmenu { animation:none; } body.still .mchip.pending .mname { animation:none; opacity:.5; }',
  ].join('\n');

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const esc = s => str(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const words = s => esc(str(s).replace(UNIT, '$1 '));
  const colorOf = c => (HEX.test(str(c)) ? c.toLowerCase() : '#9fb4ac');
  const itemsOf = menu => (isObj(menu) && Array.isArray(menu.items) ? menu.items.filter(i => isObj(i) && str(i.id)) : []);
  const dot = (cls, color) => `<i class="${cls}" style="background:${colorOf(color)}" aria-hidden="true"></i>`;

  /**
   * The chip's inside: the chevron, after the name of the model a switch is held for or on its way to, or (named, for
   * the main orb) the model it runs. A model's colour shows only in the menu, where a model is picked.
   * @param {{id: string, short: string, pending?: string, pendingShort?: string}} view
   * @param {boolean} [named]
   * @returns {string}
   */
  function chipHtml(view, named = false) {
    const v = isObj(view) ? view : {}, going = str(v.pending);
    const name = going ? str(v.pendingShort) || going : named === true ? str(v.short) || str(v.id) : '';
    return `${name ? `<span class="mname">${esc(name)}</span>` : ''}<i class="mchev" aria-hidden="true"></i>`;
  }
  const chipClass = (v, named) => `mchip${v.pending ? (v.held ? ' held' : ' pending') : named ? '' : ' bare'}`;
  const chipLabel = v => (v.pending ? `${v.held ? v.heldSay : `Switching to ${v.pendingShort || v.pending}.`} Press to pick again.`
    : `The model, ${v.short}. Press to switch it in the same chat.`);

  function itemHtml(i, menu, shared = '') {
    const checked = i.id === str(menu.current), pending = i.id === str(menu.pending) && !checked, held = pending && Boolean(str(menu.held));
    const say = i.on === false ? (str(i.say) === shared ? '' : str(i.say)) : pending ? (held && str(menu.heldSay)) || WORDS.onItsWay : '';
    return `<button type="button" class="mitem${pending ? ' pending' : ''}${held ? ' held' : ''}" role="menuitemradio" aria-checked="${checked}" data-model="${esc(i.id)}" tabindex="-1"${i.on === false ? ' disabled' : ''}>`
      + `<i class="mtick" aria-hidden="true"></i>${dot('mdot', i.color)}<span class="mname">${esc(str(i.name) || i.id)}</span>`
      + `<span class="mfull">${esc(str(i.full))}</span>${say ? `<span class="msay">${words(say)}</span>` : ''}</button>`;
  }

  // The one reason every model of a group is dimmed for, when there are two or more and they share it; else ''.
  function sharedSay(list) {
    const says = new Set(list.map(i => (i.on === false ? str(i.say) : '')));
    const [say] = [...says];
    return list.length > 1 && says.size === 1 && say ? say : '';
  }

  /**
   * The menu: the models by kind (Claude, then the ones on this computer), each in its own colour. A group whose models
   * are all dimmed for one reason says it once under its heading. A held switch's row says why it waits.
   * @param {{current: string, pending?: string, held?: string, heldSay?: string, items: object[]}|null} menu the models door's answer
   * @returns {string} '' with no models
   */
  function menuHtml(menu) {
    const items = itemsOf(menu);
    if (!items.length) return '';
    const group = (title, list) => {
      if (!list.length) return '';
      const shared = sharedSay(list);
      return `<h4>${esc(title)}</h4>${shared ? `<p class="mnote">${words(shared)}</p>` : ''}${list.map(i => itemHtml(i, menu, shared)).join('')}`;
    };
    return `<div class="mmenu" role="menu" aria-label="${esc(WORDS.menu)}">${group(WORDS.claude, items.filter(i => i.kind === 'claude'))}`
      + `${group(WORDS.local, items.filter(i => i.kind !== 'claude'))}</div>`;
  }

  /**
   * Where the menu goes, in px from its host's top left: under the chip, as wide as fits inside the host (at most 320
   * px), its left near the chip's, and as tall as the host leaves under it.
   * @param {{chip: {left: number, bottom: number}, host: {left: number, top: number, width: number, height: number}}} r
   * @returns {{left: number, top: number, width: number, maxHeight: number}}
   */
  function placeOf(r) {
    const chip = r.chip, host = r.host, width = Math.max(0, Math.min(PLACE.most, host.width - 2 * PLACE.edge));
    const left = Math.max(PLACE.edge, Math.min(chip.left - host.left - PLACE.nudge, host.width - width - PLACE.edge));
    const top = chip.bottom - host.top + PLACE.gap;
    return { left: Math.round(left), top: Math.round(top), width: Math.round(width), maxHeight: Math.max(0, Math.round(host.height - top - PLACE.below)) };
  }

  function addStyle(doc) {
    if (!doc.head || typeof doc.createElement !== 'function' || (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID))) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }

  const canWire = o => isObj(o) && isObj(o.doc) && typeof o.doc.createElement === 'function' && isObj(o.after) && typeof o.after.after === 'function'
    && isObj(o.host) && typeof o.host.append === 'function' && typeof o.call === 'function';
  const viewOf = p => ({ id: str(p.id), short: str(p.short) || str(p.id), pending: str(p.pending), pendingShort: str(p.pendingShort), color: str(p.color),
    held: str(p.pending) ? str(p.held) : '', heldSay: str(p.pending) && str(p.held) ? str(p.heldSay) : '' });
  const shownOf = v => ({ id: v.id, short: v.short, pending: v.pending, pendingShort: v.pendingShort, ...(v.held ? { held: v.held, heldSay: v.heldSay } : {}) });
  const overflows = el => isObj(el) && Number(el.scrollWidth) > Number(el.clientWidth) + 1;

  /**
   * Puts the chip right after the page's name element and its menu in the host, and wires both.
   * @param {{doc: object, call: Function, after: object, host: object, doors?: {models: string, pick: string},
   *   tell?: (text: string, cls: string) => void, changed?: (payload: object) => void, unsent?: () => boolean,
   *   beforeOpen?: () => void, named?: boolean, squeezes?: object, painted?: () => void}} o after is the name; host holds
   *   the menu (the glass); changed hears each model event; unsent says words wait unsent in the prompt; beforeOpen
   *   closes the page's other menu; named shows the model's name at rest (the main orb); squeezes is the element the
   *   chip's word takes room from, which may not overflow (fit); painted hears each drawing of the chip
   * @returns {{load: () => Promise<void>, show: (view: object) => void, model: (payload: *) => void, prompt: (unsent: boolean) => void,
   *   close: () => void, menuOpen: () => boolean, fit: () => void, waits: () => string}}
   * @throws {Error} when there is no page to wire
   */
  function createModelChip(o) {
    if (!canWire(o)) throw new Error('The model chip needs its page, the name it follows, the glass it opens in and its doors.');
    const d = o.doc, doors = isObj(o.doors) ? o.doors : DOORS, ask = (f, ...a) => (typeof f === 'function' ? f(...a) : undefined), named = o.named === true;
    const chip = d.createElement('button'), wrap = d.createElement('div');
    chip.type = 'button'; chip.id = 'mchip'; chip.className = 'mchip';
    chip.setAttribute('aria-haspopup', 'menu'); chip.setAttribute('aria-expanded', 'false');
    wrap.id = 'mwrap'; wrap.className = 'mwrap'; wrap.hidden = true; chip.hidden = true;   // no model known yet: no empty chip
    o.after.after(chip); o.host.append(wrap); addStyle(d);
    let menu = null, view = viewOf({});
    const menuOpen = () => !wrap.hidden;
    const inMenu = el => Boolean(el) && typeof wrap.contains === 'function' && wrap.contains(el);
    const enabled = () => [...wrap.querySelectorAll('.mitem:not(:disabled)')];
    const menuNow = () => menuHtml({ ...menu, current: view.id, pending: view.pending, held: view.held, heldSay: view.heldSay });

    // The keyboard on the model id when it can be picked, else on the ticked one, else on the first that can.
    function focusOn(id) {
      const on = (id && enabled().find(b => b.dataset && b.dataset.model === id)) || wrap.querySelector('.mitem[aria-checked="true"]') || wrap.querySelector('.mitem:not(:disabled)');
      if (on) on.focus();
    }
    // The main orb's word goes when the row it shares has no room left; it stays in the label and the tooltip.
    function fit() {
      chip.classList.toggle('tight', false);
      if (named && view.id && overflows(o.squeezes)) chip.classList.toggle('tight', true);
    }
    function paint() {
      chip.hidden = !view.id;
      chip.innerHTML = chipHtml(view, named);
      chip.className = chipClass(view, named);
      const label = chipLabel(view);
      chip.setAttribute('aria-label', label); chip.title = label;
      if (menuOpen()) {
        const was = inMenu(d.activeElement) && d.activeElement.dataset ? str(d.activeElement.dataset.model) : '';
        wrap.innerHTML = menuNow();
        focusOn(was);
      }
      fit();
      ask(o.painted);
    }
    // The models door's answer; a page that shows another model than the one the orb runs (loaded again after a switch)
    // is told, so it follows.
    async function load() {
      const a = await o.call(doors.models), was = view.id;
      if (isObj(a) && Array.isArray(a.items) && str(a.current)) {
        const item = itemsOf(a).find(i => i.id === a.current), next = itemsOf(a).find(i => i.id === a.pending);
        menu = a; view = viewOf({ ...a, id: a.current, short: item ? item.short : a.current, pendingShort: next ? next.short : '' });
      }
      paint();
      if (was && was !== view.id) ask(o.changed, shownOf(view));
    }
    function place() {
      const p = placeOf({ chip: chip.getBoundingClientRect(), host: o.host.getBoundingClientRect() });
      [['left', p.left], ['top', p.top], ['width', p.width], ['max-height', p.maxHeight]].forEach(([k, v]) => wrap.style.setProperty(k, `${v}px`));
    }
    function open() {
      const html = menuNow();
      if (!html) return;
      ask(o.beforeOpen);
      wrap.innerHTML = html; wrap.hidden = false; chip.setAttribute('aria-expanded', 'true'); place();
      focusOn('');
    }
    function close() { if (!menuOpen()) return; wrap.hidden = true; wrap.innerHTML = ''; chip.setAttribute('aria-expanded', 'false'); }
    const back = () => { close(); chip.focus(); };
    const say = (text, ok) => { if (text) ask(o.tell, text, ok ? 'on' : 'bad'); };

    async function choose(e) {
      const b = e && e.target && typeof e.target.closest === 'function' ? e.target.closest('[data-model]') : null;
      if (!b || b.disabled) return;
      const id = str(b.dataset && b.dataset.model);
      if (id === view.id && !view.pending) { back(); return; }
      const a = await o.call(doors.pick, ask(o.unsent) === true ? { model: id, unsent: true } : { model: id });
      back();
      say(isObj(a) ? str(a.say) || str(a.error) : WORDS.onItsWay, isObj(a) && a.ok === true);
      await load();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); back(); return; }
      if (e.key === 'Tab') { close(); return; }
      const items = enabled();
      if (!items.length) return;
      const at = items.indexOf(d.activeElement);
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Object.hasOwn(MOVES, e.key) ? (at + MOVES[e.key] + items.length) % items.length : -1;
      if (to < 0) return;
      e.preventDefault();
      items[at < 0 && MOVES[e.key] === 1 ? 0 : to].focus();
    }

    /** The shell's model event: {id, short, number, pending, pendingShort, held?, heldSay?, say?, tone?}. */
    function model(p) {
      if (!isObj(p) || !str(p.id)) return;
      const before = view.heldSay;
      view = viewOf(p);
      paint();
      if (str(p.say)) say(p.say, p.tone !== 'bad');
      else if (view.heldSay && view.heldSay !== before) say(view.heldSay, true);
      ask(o.changed, p);
    }
    // While a switch is held, the shell hears each change of what waits unsent in the prompt, words typed included.
    function prompt(unsent) {
      if (!view.pending || !view.held) return;
      Promise.resolve(o.call(doors.pick, { model: view.pending, unsent: unsent === true })).then(a => { if (isObj(a) && a.ok === false) say(str(a.error), false); });
    }

    chip.addEventListener('click', () => { if (menuOpen()) { close(); return undefined; } open(); return load().then(() => { if (menuOpen()) place(); }); });
    chip.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && !menuOpen()) { e.preventDefault(); open(); } });
    wrap.addEventListener('click', choose);
    wrap.addEventListener('keydown', onKey);
    // Escape closes the menu wherever the keyboard fell; inside the menu its own keys answer first.
    d.addEventListener('keydown', e => { if (e.key === 'Escape' && menuOpen() && !inMenu(e.target)) { e.stopPropagation(); back(); } });
    d.addEventListener('pointerdown', e => { if (menuOpen() && !(e.target && typeof e.target.closest === 'function' && e.target.closest('#mwrap, #mchip'))) close(); }, true);
    return {
      load, model, prompt, close, menuOpen, fit,
      show: v => { if (isObj(v) && str(v.id)) { view = viewOf(v); paint(); } },
      waits: () => view.heldSay,
    };
  }

  return Object.freeze({ STYLE, WORDS, DOORS, chipHtml, menuHtml, placeOf, createModelChip });
}));
