// The model chip and its menu (PX decision 3), one piece of code for an orb's sheet (web/phone-orb-tools.js) and the
// phone's home: the main orb's chip under its name, and each own orb's model under its name in the orbs row, which
// opens the same menu over the home without opening the sheet. The chip says Model, then the model's dot and short
// name, with a chevron; while a switch is on its way it says Switching to and the new model's name. A pick goes through
// the model route (/api/phone/orb/<id or main>/model), the computer's own switch (MS: /model typed while the orb is
// idle, held while a turn runs or a key waits, a restart with --resume across providers), and a switch on its way is
// asked again every 3 s. The home asks for the main orb's model when the state comes, at most every 15 s. Teammates'
// orbs get nothing. chipHtml, menuHtml, mainHtml, rowHtml, rowMenuHtml and homeMenuHtml (the menu over the home, which
// the page draws in a part of its own) are pure; act(page, el) answers the home's presses (data-act rm-model-*), which
// reach it through the orb tools module. The home's state lives in ui.rm.home, changed only through page.setUi. style(doc) brings the chip's and the menus' styles. In a page this is
// window.AidinalPhoneModelChip (it uses window.AidinalPhoneNew's request kit, so /web/phone-new.js loads first); Node
// loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const newPage = root && root.AidinalPhoneNew ? root.AidinalPhoneNew : hasModule && typeof require === 'function' ? require('./phone-new.js') : null;
  if (!newPage || !newPage.KIT) throw new Error('The model chip needs /web/phone-new.js, so load it first.');
  const api = build(newPage.KIT);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneModelChip = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(KIT) {
  'use strict';
  const { isObj, str, list, esc, enc, rmOf, ask, send, signedOut, CLOCK } = KIT;

  const MAIN = 'main', WATCH_MS = 3000, FRESH_MS = 15000;   // a switch on its way is asked again every 3 s; the main orb's model at most every 15 s
  const SAFE = /^[A-Za-z0-9._-]{1,80}$/, COLOR = /^#[0-9a-f]{6}$/i, NO_COLOR = '#9fb4ac';
  const WORDS = Object.freeze({
    model: 'Model', switching: 'Switching to', switchModel: 'Switch the model', claude: 'Claude', local: 'On this computer', dismiss: 'Close the menu',
    asking: 'Asking the computer.', mainOrb: 'Main orb', keeps: 'A switch keeps the same chat.',
    unreachable: 'Covort cannot be reached right now.', error: 'Something went wrong in Covort. Try again.',
    chip: name => `The model, ${name}. Press to switch it in the same chat.`, going: name => `Switching to ${name}.`,
    row: (name, orb) => `The model of ${orb}, ${name}. Press to switch it.`, switchOf: orb => `Switch the model of ${orb}`,
  });

  const colorOf = c => (COLOR.test(str(c)) ? c.toLowerCase() : NO_COLOR);
  /** The menu's models with an id it may send. @param {object|null} m the model route's answer @returns {object[]} */
  const modelItems = m => list(isObj(m) && m.items).filter(i => isObj(i) && SAFE.test(str(i.id)));
  /** The model a switch is on its way to, or null. @param {object|null} m @returns {object|null} */
  const goingOf = m => (isObj(m) ? modelItems(m).find(i => i.id === str(m.pending) && i.id !== m.current) || null : null);
  /** A model's short name. @param {object} i @returns {string} */
  const shortOf = i => str(i.short) || str(i.name) || i.id;
  const nowOf = m => (isObj(m) ? modelItems(m).find(i => i.id === m.current) || null : null);
  const heldOf = m => (goingOf(m) && str(m.held) && str(m.heldSay) ? m.heldSay : '');
  const goingSay = m => `${heldOf(m) || WORDS.going(shortOf(goingOf(m)))} Press to pick again.`;
  const CHEV = '<i class="rmt-chev" aria-hidden="true"></i>';
  const dot = color => `<i class="rmt-dot" style="--c:${colorOf(color)}" aria-hidden="true"></i>`;

  // ---------- the chip and the menu ----------
  /**
   * The chip: Model, the model's dot and short name, and a chevron; Switching to and the new model while a switch is on
   * its way (quiet while held). Pure.
   * @param {{m?: object|null, name?: string, color?: string, act: string, data?: string, expanded?: boolean}} o m: the model
   *   route's answer; name and color: what the state knows until it answers; data: more attributes, already escaped
   * @returns {string}
   */
  function chipHtml(o) {
    const x = isObj(o) ? o : {}, m = isObj(x.m) ? x.m : null, going = goingOf(m), pick = going || nowOf(m);
    const name = pick ? shortOf(pick) : str(x.name), color = pick ? pick.color : x.color;
    const label = going ? goingSay(m) : name ? WORDS.chip(name) : `${WORDS.switchModel}.`;
    const cls = going ? (str(m.held) ? ' held' : ' pending') : '';
    return `<button type="button" class="rmt-chip${cls}" data-act="${esc(x.act)}"${str(x.data)} aria-haspopup="menu" aria-expanded="${x.expanded === true}" aria-label="${esc(label)}">`
      + `<span class="rmt-clabel">${going ? WORDS.switching : WORDS.model}</span>${name ? `${dot(color)}<span class="rmt-cname">${esc(name)}</span>` : ''}${CHEV}</button>`;
  }

  // One model in the menu: its tick, its dot, its name, its full name, and the reason it cannot be picked or where it is going.
  function itemHtml(i, m, act, busy) {
    const on = i.id === m.current, going = i.id === str(m.pending) && !on, off = busy === true || (i.on === false && !on);
    const say = i.on === false && !on ? str(i.say) : going ? heldOf(m) || WORDS.going(shortOf(i)) : '';
    return `<button type="button" class="rmt-item${going ? ' going' : ''}" role="menuitemradio" aria-checked="${on}" data-act="${esc(act)}" data-model="${esc(i.id)}"${off ? ' disabled' : ''}>`
      + `<i class="rmt-tick" aria-hidden="true"></i>${dot(i.color)}<span class="rmt-iname">${esc(str(i.name) || i.id)}</span>`
      + `${str(i.full) ? `<span class="rmt-ifull">${esc(i.full)}</span>` : ''}${say ? `<span class="rmt-isay">${esc(say)}</span>` : ''}</button>`;
  }

  /**
   * The menu's models: Claude, then the models on this computer, the current one ticked, one that cannot be picked dimmed
   * with its reason. Pure.
   * @param {object} m the model route's answer
   * @param {string} act the data-act of a pick
   * @param {boolean} [busy] a pick is on its way, so nothing else is picked
   * @returns {string}
   */
  function menuHtml(m, act, busy = false) {
    const items = modelItems(m), kinds = items.some(i => str(i.kind));
    const group = (title, g) => (g.length ? `${kinds ? `<h4>${title}</h4>` : ''}${g.map(i => itemHtml(i, m, act, busy)).join('')}` : '');
    return group(WORDS.claude, items.filter(i => i.kind === 'claude')) + group(WORDS.local, items.filter(i => i.kind !== 'claude'));
  }

  // ---------- the home ----------
  const homeOf = ui => { const h = rmOf(ui).home; return isObj(h) ? h : {}; };
  const slotOf = (ui, key) => { const o = homeOf(ui).orbs; return isObj(o) && isObj(o[key]) ? o[key] : {}; };
  const stateOf = ui => (isObj(ui) && isObj(ui.state) ? ui.state : {});
  // Whose model a home press switches: the main orb while it runs, or one of your own orbs the state shows; never a teammate's.
  function targetOf(s, key) {
    const st = isObj(s) ? s : {};
    if (key === MAIN) return isObj(st.main) && st.main.running === true ? { key, name: WORDS.mainOrb } : null;
    const orb = SAFE.test(str(key)) ? list(st.orbs).find(o => isObj(o) && o.own === true && o.id === key) : null;
    return orb ? { key, name: str(orb.name) || key } : null;
  }

  // The menu over the home, its orb's name at its head; a refusal stays in it, so another model can be picked.
  function floatHtml(t, ui) {
    const sl = slotOf(ui, t.key), m = isObj(sl.model) ? sl.model : null;
    const bad = str(sl.error) ? `<p class="rmc-bad" role="alert">${esc(sl.error)}</p>` : '';
    const body = m ? menuHtml(m, 'rm-model-pick', sl.busy === true) : bad ? '' : `<p class="rmt-wait" role="status">${WORDS.asking}</p>`;
    return `<button type="button" class="rmt-scrim rmc-scrim" data-act="rm-model-dismiss" aria-label="${WORDS.dismiss}" tabindex="-1"></button>`
      + `<div class="rmt-pop rmt-float" role="menu" aria-label="${esc(WORDS.switchOf(t.name))}"><div class="rmt-for"><p class="rmt-forname">${esc(t.name)}</p>`
      + `<p class="rmt-forsay">${WORDS.keeps}</p></div>${bad}${body}</div>`;
  }

  /**
   * The main orb's chip on the home, under its name, with the held switch's line; '' while the main orb is not running.
   * Its menu, when open, is homeMenuHtml's. Pure.
   * @param {object|null} s the state @param {{rm?: object}} ui what the page holds @returns {string}
   */
  function mainHtml(s, ui) {
    const t = targetOf(s, MAIN);
    if (!t) return '';
    const m = isObj(slotOf(ui, MAIN).model) ? slotOf(ui, MAIN).model : null, open = homeOf(ui).open === MAIN, held = heldOf(m);
    return `<div class="main-model">${chipHtml({ m, act: 'rm-model-open', data: ' data-orb="main"', expanded: open })}`
      + `${held ? `<p class="rmt-held" role="status"><i class="rmt-wait-dot" aria-hidden="true"></i>${esc(held)}</p>` : ''}</div>`;
  }

  /**
   * An own orb's model under its title in the orbs row: its dot and short name, the new one while a switch is on its way;
   * '' for a teammate's orb. Pure.
   * @param {object} orb an orb from the state @param {{rm?: object}} ui @returns {string}
   */
  function rowHtml(orb, ui) {
    if (!isObj(orb) || orb.own !== true || !SAFE.test(str(orb.id))) return '';
    const model = isObj(orb.model) ? orb.model : {}, m = isObj(slotOf(ui, orb.id).model) ? slotOf(ui, orb.id).model : null, going = goingOf(m);
    const name = going ? shortOf(going) : str(model.short) || str(model.name);
    if (!name) return '';
    const label = going ? goingSay(m) : WORDS.row(name, str(orb.name) || orb.id);
    return `<button type="button" class="orb-model${going ? ' going' : ''}" data-act="rm-model-open" data-orb="${esc(orb.id)}" aria-haspopup="menu" aria-expanded="${homeOf(ui).open === orb.id}" `
      + `aria-label="${esc(label)}">${dot(going ? going.color : model.color)}<span class="orb-mname">${esc(name)}</span>${CHEV}</button>`;
  }

  /**
   * The menu an own orb's model in the row opened, over the home, or ''. Pure.
   * @param {object|null} s the state @param {{rm?: object}} ui @returns {string}
   */
  function rowMenuHtml(s, ui) {
    const key = str(homeOf(ui).open), t = key && key !== MAIN ? targetOf(s, key) : null;
    return t ? floatHtml(t, ui) : '';
  }

  /**
   * The menu open over the home, the main orb's or a row orb's, or ''. The page draws it in a part of its own, made only
   * from what is open and that orb's model, so the main orb's Plain feed or the orbs row changing never draws it again
   * (its slide and the dimming would replay, and a long list would lose its place). Pure.
   * @param {object|null} s the state @param {{rm?: object}} ui @returns {string}
   */
  function homeMenuHtml(s, ui) {
    const key = str(homeOf(ui).open), t = key ? targetOf(s, key) : null;
    return t ? floatHtml(t, ui) : '';
  }

  // ---------- in a page: the home's presses ----------
  const okOf = got => got.status === 200 && isObj(got.json) && got.json.ok === true;
  const whyOf = got => (isObj(got.json) && (str(got.json.error) || str(got.json.why))) || (got.status ? WORDS.error : WORDS.unreachable);
  const urlOf = key => `/api/phone/orb/${enc(key)}/model`;
  const owns = el => isObj(el) && isObj(el.dataset) && /^rm-model-[a-z]+$/.test(str(el.dataset.act));

  function create(o = {}) {
    const clock = isObj(o.clock) && typeof o.clock.set === 'function' ? o.clock : CLOCK;
    const now = typeof o.now === 'function' ? o.now : Date.now;
    let timers = {}, asking = {};
    const setHome = (page, patch) => page.setUi({ rm: { ...rmOf(page.ui), home: { ...homeOf(page.ui), ...patch } } });
    const setSlot = (page, key, patch) => { const orbs = isObj(homeOf(page.ui).orbs) ? homeOf(page.ui).orbs : {}; setHome(page, { orbs: { ...orbs, [key]: { ...slotOf(page.ui, key), ...patch } } }); };
    // One look at the model route, kept in the key's slot; one at a time for a key.
    async function load(page, key) {
      if (asking[key]) return false;
      asking = { ...asking, [key]: true };
      try {
        const got = await ask(page, urlOf(key));
        if (await signedOut(page, got)) return false;
        const ok = got.status === 200 && isObj(got.json);
        setSlot(page, key, ok ? { model: got.json, at: now(), error: '' } : { error: whyOf(got), at: now() });   // a refusal waits its 15 s too
        return ok;
      } finally { asking = { ...asking, [key]: false }; }
    }
    // While a switch is on its way and its orb is still there, its menu is asked again.
    function watch(page, key) {
      if (timers[key]) clock.clear(timers[key]);
      const tick = async () => { timers = { ...timers, [key]: 0 }; if (targetOf(stateOf(page.ui), key) && await load(page, key)) watch(page, key); };
      timers = { ...timers, [key]: goingOf(slotOf(page.ui, key).model) ? clock.set(tick, WATCH_MS) : 0 };
    }
    async function toggle(page, key) {
      if (!targetOf(stateOf(page.ui), key)) return;
      if (homeOf(page.ui).open === key) { setHome(page, { open: '' }); return; }
      setHome(page, { open: key });
      setSlot(page, key, { error: '', busy: false });
      if (await load(page, key)) watch(page, key);
    }
    async function pick(page, id) {
      const key = str(homeOf(page.ui).open), sl = slotOf(page.ui, key), m = isObj(sl.model) ? sl.model : null;
      if (!targetOf(stateOf(page.ui), key) || !SAFE.test(id) || sl.busy === true) return;
      if (m && !modelItems(m).some(i => i.id === id && (i.on !== false || i.id === m.current))) return;
      if (m && id === m.current && !goingOf(m)) { setHome(page, { open: '' }); return; }
      setSlot(page, key, { busy: true, error: '' });
      const got = await send(page, urlOf(key), { model: id });
      if (await signedOut(page, got)) return;
      setSlot(page, key, okOf(got) ? { busy: false } : { busy: false, error: whyOf(got) });
      if (!okOf(got)) return;
      setHome(page, { open: '' });
      if (await load(page, key)) watch(page, key);
    }
    const HANDLERS = Object.freeze({ 'rm-model-open': (p, el) => toggle(p, str(el.dataset.orb)), 'rm-model-pick': (p, el) => pick(p, str(el.dataset.model)),
      'rm-model-dismiss': p => setHome(p, { open: '' }) });
    /** Answers one of the home's model presses, resolving once done. @param {object} page @param {object} el @returns {Promise<boolean>} whether it was one */
    async function run(page, el) {
      if (!owns(el) || el.disabled === true || !isObj(page)) return false;
      const how = HANDLERS[el.dataset.act];
      if (how) await how(page, el);
      return true;
    }
    /** Takes a press when it is one of the home's model presses; the work goes on after. @param {object} page @param {object} el @returns {boolean} */
    function act(page, el) {
      if (!owns(el)) return false;
      run(page, el).catch(() => { const key = str(homeOf(page.ui).open); if (key) setSlot(page, key, { busy: false, error: WORDS.error }); });   // never silent
      return true;
    }
    /** Asks for the main orb's model for its chip on the home, unless it was asked in the last 15 s; call it when the state
     * comes. @param {object} page @returns {Promise<void>} */
    async function homeLoad(page) {
      if (!targetOf(stateOf(page.ui), MAIN) || now() - Number(slotOf(page.ui, MAIN).at) < FRESH_MS) return;
      if (await load(page, MAIN)) watch(page, MAIN);
    }
    /** Closes the home's open menu (Escape). @param {object} page @returns {boolean} whether one was open */
    function dismiss(page) {
      if (!isObj(page) || !str(homeOf(page.ui).open)) return false;
      setHome(page, { open: '' });
      return true;
    }
    return Object.freeze({ act, run, owns, homeLoad, dismiss, chipHtml, menuHtml, mainHtml, rowHtml, rowMenuHtml, homeMenuHtml, goingOf, modelItems, shortOf, style, create, WORDS, MAIN });
  }

  // ---------- its styles ----------
  const STYLE_ID = 'rmc-style';
  const EASE = 'cubic-bezier(.16,1,.3,1)', FONT = '"Segoe UI",system-ui,sans-serif', MUTE = 'var(--muted,#8fa59a)', TEXT = 'var(--text,#eef2ed)';
  const STYLE = [
    `.rmt-chip{display:inline-flex;align-items:center;gap:8px;flex:none;max-width:100%;height:44px;padding:0 14px 0 15px;border:1px solid var(--edge,#3b5346);border-radius:22px;`,
    `  background:rgba(255,255,255,.035);color:${TEXT};font:500 14px/1 ${FONT};white-space:nowrap;box-shadow:inset 0 1px 0 #ffffff0a;transition:border-color .2s ${EASE},background-color .2s ${EASE}}`,
    '.rmt-chip:active,.rmt-chip[aria-expanded="true"]{border-color:#6f8f80;background:rgba(255,255,255,.075)}',
    `.rmt-clabel{flex:none;font:500 13px/1 ${FONT};color:${MUTE}}.rmt-chip .rmt-dot{margin-left:1px}`,
    '.rmt-cname{min-width:0;overflow:hidden;text-overflow:ellipsis;font:normal 15.5px/1.1 Georgia,serif;letter-spacing:-.01em;font-variant-numeric:lining-nums}',
    '.rmt-chip.held .rmt-cname,.rmt-chip.pending .rmt-cname{color:#9fc7ae}.rmt-chip.held .rmt-clabel,.rmt-chip.pending .rmt-clabel{color:#9fc7ae}',
    '.rmt-chip.held{background:rgba(194,239,208,.05)}.rmt-chip.pending{border-style:dashed;border-color:#4f7a62}',
    '.rmt-chip.pending .rmt-cname{animation:rmt-breathe 1.6s cubic-bezier(.45,0,.55,1) infinite alternate}@keyframes rmt-breathe{to{opacity:.4}}',
    `.rmt-chev{flex:none;width:6px;height:6px;margin:-3px 1px 0 0;border:solid #9fb4ac;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);transition:transform .22s ${EASE}}[aria-expanded="true"]>.rmt-chev{transform:translateY(3px) rotate(225deg)}`,
    '.rmt-scrim{position:fixed;inset:0;z-index:1;padding:0;border:0;background:rgba(4,7,6,.46);cursor:default;animation:rmt-fade .2s ease}@keyframes rmt-fade{from{opacity:0}}',
    '.rmt-pop{max-height:min(62vh,500px);overflow-y:auto;overscroll-behavior:contain;padding:6px;border:1px solid #2f4239;border-radius:18px;',
    '  background:rgba(11,16,15,.93);-webkit-backdrop-filter:blur(18px) saturate(140%);backdrop-filter:blur(18px) saturate(140%);',
    `  box-shadow:0 26px 50px -14px rgba(0,0,0,.72),0 4px 12px rgba(0,0,0,.45),inset 0 1px 0 #ffffff0a;animation:rmt-in .22s ${EASE}}@keyframes rmt-in{from{opacity:0;transform:translateY(-6px) scale(.98)}}`,
    `.rmt-pop h4{margin:10px 12px 4px;font:600 11.5px/1.3 ${FONT};letter-spacing:.02em;color:${MUTE}}.rmt-pop h4:first-child{margin-top:6px}`,
    '.rmt-item{display:grid;grid-template-columns:12px 10px auto minmax(0,1fr);grid-template-rows:auto auto;align-items:center;column-gap:10px;row-gap:3px;width:100%;min-height:50px;',
    `  padding:9px 12px;border:0;border-radius:12px;background:none;color:${TEXT};text-align:left;font:inherit}`,
    '.rmt-item:active:not(:disabled),.rmt-item:focus-visible{background:rgba(255,255,255,.055)}.rmt-item[aria-checked="true"]{background:rgba(194,239,208,.07)}',
    '.rmt-tick{grid-column:1;justify-self:center;width:5px;height:10px;margin-top:-3px;border:solid transparent;border-width:0 1.7px 1.7px 0;transform:rotate(42deg)}.rmt-item[aria-checked="true"] .rmt-tick{border-color:var(--mint,#c2efd0)}',
    '.rmt-dot{flex:none;width:10px;height:10px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffffff8c 0 14%,transparent 40%),var(--c);box-shadow:inset 0 -1px 2px #00000066,0 0 0 1px #00000073}',
    '.rmt-iname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:normal 15.5px/1.25 Georgia,serif;letter-spacing:-.01em;font-variant-numeric:lining-nums}',
    '.rmt-ifull{justify-self:end;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:#8a9e95}',
    `.rmt-isay{grid-column:3 / -1;grid-row:2;font-size:12.5px;line-height:1.4;color:${MUTE};white-space:normal}.rmt-item.going .rmt-isay{color:var(--mint,#c2efd0)}`,
    `.rmt-item:disabled{cursor:default}.rmt-item:disabled>:not(.rmt-isay){opacity:.42}.rmt-wait{margin:12px;color:${MUTE};font-size:14px}`,
    '.rmt-held{display:flex;align-items:center;gap:9px;margin:11px 2px 0;font-size:13.5px;line-height:1.4;color:#9fc7ae}',
    '.rmt-wait-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--mint,#c2efd0);box-shadow:0 0 8px 1px #c2efd080}',
    // the menu over the home: a sheet from the bottom of the screen, above the page's box, its orb's name at its head
    '.rmc-scrim{z-index:30}',
    '.rmt-pop.rmt-float{position:fixed;z-index:31;top:auto;left:max(10px,env(safe-area-inset-left));right:max(10px,env(safe-area-inset-right));bottom:max(10px,env(safe-area-inset-bottom));',
    `  max-height:min(74vh,600px);padding:6px 6px 8px;border-radius:22px;transform-origin:50% 100%;animation:rmc-up .3s ${EASE}}@keyframes rmc-up{from{opacity:0;transform:translateY(18px)}}`,
    '.rmt-for{padding:10px 12px 6px}.rmt-forname{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:normal 19px/1.25 Georgia,serif;letter-spacing:-.015em}',
    `.rmt-forsay{margin:3px 0 0;font-size:13px;line-height:1.4;color:${MUTE}}.rmc-bad{margin:4px 12px 8px;font-size:13.5px;line-height:1.45;color:var(--bad,#ffa9a0)}`,
    '@media (prefers-reduced-motion: reduce){.rmt-pop,.rmt-scrim,.rmt-chip.pending .rmt-cname,.rmt-float{animation:none}.rmt-chev,.rmt-chip{transition:none}}',
  ].join('\n');
  /** Adds the chip's and the menus' styles to a document once. @param {Document} doc */
  function style(doc) {
    if (!doc || typeof doc.createElement !== 'function' || !doc.head || (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID))) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }
  return create({});
}));
