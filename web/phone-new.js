// New orb on the remote (RM6; Sam, 2026-12-16: "start a new orb ... on your connector site"). html(view, ui) is pure:
// every model this computer knows, in models.json order, each with its drop of glass in its own colour, what it is good
// at, what it costs, and the word the computer's picker gives it (Claude, On this computer, In memory, Downloading,
// Download), or dimmed with its one sentence why; the memory line above the models on this computer; then Joins (the
// space the computer's main orb shows, and what switching it does), the account it starts on (only ready ones), the
// first message, and Start with the picked model's cost in view. act(page, el) answers the sheet's own presses (data-act
// rm-new and rm-new-*): it picks, asks before a download, checks the first message before anything is sent, starts the
// orb through POST /api/phone/orbs, and opens the new orb's sheet on Plain. open(page, prefill) opens the sheet from the
// New tile; startFrom(page, from) from a teammate's orb, with its words. The sheet's state lives in ui.rm.newOrb and
// changes only through page.setUi. KIT is the remote's small request kit, which web/phone-orb-tools.js uses too.
// style(doc) brings its own styles. In a page this is window.AidinalPhoneNew; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build(root);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneNew = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(root) {
  'use strict';
  const MAX_WORDS = 2000;       // the first message, as the say route takes it
  const PULL_MS = 5000;         // a download's percent is asked again this often while the sheet shows
  const FOUND_TRIES = 6;        // after a start the state is read again until the new orb is in it
  const FOUND_MS = 500;
  const ID = /^[A-Za-z0-9._-]{1,40}$/, ORB = /^[A-Za-z0-9_-]{1,80}$/, SPACE = /^[a-z0-9-]{1,40}$/, PERSON = /^[a-z][a-z0-9-]{0,31}$/;
  const COLOR = /^#[0-9a-f]{6}$/i, MUTED = '#8fa59a', NUMBERS = /(\d+(?:\.\d+)?)(?=\s?(?:GB|MB|%))/g;
  const HIDDEN = new RegExp(`[${[[0x0, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], [0xfeff, 0xfeff]]
    .map(([a, b]) => `\\u${a.toString(16).padStart(4, '0')}-\\u${b.toString(16).padStart(4, '0')}`).join('')}]`);   // control, format and direction marks
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const WORDS = Object.freeze({
    title: 'New orb', loading: 'Asking the computer for its models.', failed: 'The models could not be read from the computer.', tryAgain: 'Try again',
    claude: 'Claude', local: 'On this computer', joins: 'Joins', account: 'Account', anyAccount: 'As the computer picks', noAccount: 'A model on this computer needs no account.',
    first: 'First message', firstHint: 'What should it do first?', firstSay: 'You can leave it empty and message it from its sheet.', start: 'Start', starting: 'Starting',
    pickFirst: 'Pick a model to start it.', download: 'Download', cancel: 'Cancel', error: 'Something went wrong in Covort. Try again.',
    unreachable: 'Covort cannot be reached right now, so nothing started.', notMine: 'Starting from that orb did not work. Try again in a moment.',
    tooLong: 'A first message holds at most 2,000 characters.', command: 'A first message cannot start with an exclamation mark or a slash, as Claude Code would run it as a command.',
    hidden: 'The first message holds a hidden character, so type it again in plain words.',
    memory: (used, total) => `Memory ${used} GB of ${total} GB`, startNamed: name => `Start ${name}`, started: name => `Started ${name} on your computer.`,
    joinsSay: space => `The main orb switches to ${space} too, as new orbs join the space it shows.`,
    ask: (name, gb) => `Download ${name}? It is a ${gb} GB download, and free on this computer once it is here.`,
    pulling: name => `${name} is downloading. Pick it once it says On this computer.`,
    from: (who, orb) => `These words come from ${who}'s orb ${orb}. Change them as you like, then start it.`,
  });
  const FRESH = Object.freeze({ model: '', account: '', space: '', text: '', from: null, confirm: '', joins: false, busy: false, error: '', said: '' });
  const NONE = Object.freeze({ status: 0, json: null });

  // A page's own timers; under Node a timer never keeps the process alive.
  const CLOCK = Object.freeze({ set: (fn, ms) => { const t = root.setTimeout(fn, ms); if (t && typeof t.unref === 'function') t.unref(); return t; }, clear: id => root.clearTimeout(id) });
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const list = v => (Array.isArray(v) ? v : []);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 10) / 10 : 0);
  const colorOf = c => (COLOR.test(str(c)) ? c.toLowerCase() : MUTED);
  const numbers = text => esc(text).replace(NUMBERS, '<span class="num">$1</span>');
  const enc = encodeURIComponent;
  const rmOf = ui => (isObj(ui) && isObj(ui.rm) ? ui.rm : {});
  const formOf = ui => (isObj(rmOf(ui).newOrb) ? rmOf(ui).newOrb : {});
  const setForm = (page, patch) => page.setUi({ rm: { ...rmOf(page.ui), newOrb: { ...formOf(page.ui), ...patch } } });
  const modelsOf = (view, ui) => (isObj(view) && Array.isArray(view.items) ? view : isObj(formOf(ui).models) ? formOf(ui).models : null);
  const itemsOf = m => list(m && m.items).filter(i => isObj(i) && ID.test(str(i.id)));
  const spacesOf = m => list(m && m.spaces).filter(s => isObj(s) && SPACE.test(str(s.id)));
  const nowSpace = m => (isObj(m) && isObj(m.space) && SPACE.test(str(m.space.id)) ? m.space.id : '');
  const joinsOf = (m, f) => (spacesOf(m).some(s => s.id === f.space) ? f.space : nowSpace(m));
  // The accounts a new orb may start on in the space it joins: as the computer names them per space, else the ready ones.
  const readyOf = (m, f) => list(m && m.accounts).filter(a => isObj(a) && ID.test(str(a.id)) && a.on !== false
    && (Array.isArray(a.spaces) ? a.spaces.includes(joinsOf(m, f)) : a.ready === true));
  const canPick = i => i.connected === true && i.pulling !== true;
  const canPull = i => i.download === true && i.connected !== true && i.pulling !== true;
  const isNew = ui => isObj(ui) && isObj(ui.sheet) && ui.sheet.kind === 'new';

  // ---------- the request kit, shared with web/phone-orb-tools.js ----------
  const answerOf = r => (isObj(r) && Number.isInteger(r.status) ? { status: r.status, json: isObj(r.json) ? r.json : null } : NONE);

  async function ask(page, url) { try { return answerOf(await page.get(url)); } catch { return NONE; } }

  // A post runs as one of the page's sends, so a new shell waits for its answer.
  function send(page, url, body) {
    const go = async () => { try { return answerOf(await page.post(url, body)); } catch { return NONE; } };
    return typeof page.sending !== 'function' ? go() : new Promise(resolve => { page.sending(() => go().then(got => { resolve(got); return got; })); });
  }

  // A device that is not paired any more goes back to pairing, which the page's own look decides.
  async function signedOut(page, got) { if (got.status !== 401) return false; await page.load(); return true; }
  const errorOf = (got, fallback = WORDS.unreachable) => (isObj(got.json) && str(got.json.error) ? got.json.error : got.status ? WORDS.error : fallback);
  const KIT = Object.freeze({ isObj, str, list, esc, enc, rmOf, ask, send, signedOut, CLOCK });

  /**
   * The word the computer's picker gives a model: Claude, On this computer or In memory with its size, Downloading
   * with its percent, or Download with its size; '' for one that cannot start here.
   * @param {{kind?: string, connected?: boolean, pulling?: boolean, percent?: number, download?: boolean, inMemory?: boolean, size?: number}} i
   * @returns {string}
   */
  function wordOf(i) {
    const gb = num(i.size) ? `, ${num(i.size)} GB` : '';
    if (i.pulling === true) return Number.isFinite(i.percent) ? `Downloading ${Math.max(0, Math.min(100, Math.round(i.percent)))}%` : 'Downloading';
    if (i.connected === true) return i.kind === 'claude' ? WORDS.claude : `${i.inMemory === true ? 'In memory' : WORDS.local}${gb}`;
    return i.download === true ? `${WORDS.download}${gb}` : '';
  }

  /**
   * Words as they would be typed into an orb: one plain line, spaces folded, at most max characters, no hidden
   * character, and nothing Claude Code would run as a command.
   * @param {string} text
   * @param {number} [max]
   * @param {{hidden: string, tooLong: string, command: string, empty?: string}} [say] the sentences (the first message's by default)
   * @returns {{ok: true, text: string}|{ok: false, why: string}}
   */
  function checkWords(text, max = MAX_WORDS, say = WORDS) {
    const t = str(text).replace(/\s+/g, ' ').trim();
    if (!t && str(say.empty)) return { ok: false, why: say.empty };
    if (HIDDEN.test(t)) return { ok: false, why: say.hidden };
    if (t.length > max) return { ok: false, why: say.tooLong };
    return /^[!/]/.test(t) ? { ok: false, why: say.command } : { ok: true, text: t };
  }

  // ---------- the sheet ----------
  function itemHtml(i, f) {
    const picked = f.model === i.id && canPick(i), off = !canPick(i) && !canPull(i), word = wordOf(i), why = off && i.pulling !== true ? str(i.why) : '';
    const ask_ = f.confirm === i.id && canPull(i) ? `<div class="rmn-ask" role="group" aria-label="${WORDS.download}"><p>${numbers(WORDS.ask(str(i.name) || i.id, num(i.size)))}</p>`
      + `<div class="rmn-acts"><button type="button" class="btn primary" data-act="rm-new-pull" data-model="${esc(i.id)}">${WORDS.download}</button>`
      + `<button type="button" class="btn" data-act="rm-new-cancel">${WORDS.cancel}</button></div></div>` : '';
    return `<div class="rmn-item${picked ? ' on' : ''}${off ? ' off' : ''}${i.pulling === true ? ' pulling' : ''}" style="--c:${colorOf(i.color)}"><button type="button" class="rmn-pick" `
      + `role="radio" aria-checked="${picked}" data-act="rm-new-model" data-model="${esc(i.id)}"${off ? ' disabled' : ''}><i class="rmn-drop" aria-hidden="true"></i>`
      + `<span class="rmn-text"><span class="rmn-top"><span class="rmn-name">${esc(i.name || i.id)}</span>${word ? `<span class="rmn-word">${numbers(word)}</span>` : ''}</span>`
      + `${str(i.goodAt) ? `<span class="rmn-good">${esc(i.goodAt)}</span>` : ''}${why ? `<span class="rmn-why">${esc(why)}</span>` : str(i.cost) ? `<span class="rmn-cost">${esc(i.cost)}</span>` : ''}`
      + `</span></button>${ask_}</div>`;
  }

  // Claude first, then the models on this computer with the memory line above them, as models.json lists them.
  function listHtml(m, f) {
    const items = itemsOf(m), mem = isObj(m.memory) ? m.memory : {};
    const memory = num(mem.total) ? `<p class="rmn-mem">${numbers(WORDS.memory(num(mem.used), num(mem.total)))}</p>` : '';
    const group = (title, g, lead) => (g.length ? `<section class="rmn-group"><h3 class="rmn-head">${title}</h3>${lead}`
      + `<div class="rmn-list" role="radiogroup" aria-label="${esc(title)}">${g.map(i => itemHtml(i, f)).join('')}</div></section>` : '');
    return group(WORDS.claude, items.filter(i => i.kind === 'claude'), '') + group(WORDS.local, items.filter(i => i.kind !== 'claude'), memory);
  }
  const choice = (act, attr, id, on, inner) => `<button type="button" role="radio" class="rmn-choice" aria-checked="${on}" data-act="${act}" data-${attr}="${esc(id)}">`
    + `<i class="rmn-tick" aria-hidden="true"></i>${inner}</button>`;

  function joinsHtml(m, f) {
    const spaces = spacesOf(m), now = nowSpace(m), pick = joinsOf(m, f);
    if (!pick) return '';
    const name = id => str((spaces.find(s => s.id === id) || {}).name) || id;
    const open = f.joins === true ? `<div class="rmn-choices" role="radiogroup" aria-label="${WORDS.joins}">`
      + `${spaces.map(s => choice('rm-new-space', 'space', s.id, s.id === pick, `<span class="rmn-aname">${esc(name(s.id))}</span>`)).join('')}</div>` : '';
    return `<div class="rmn-block"><div class="rmn-field"><span class="rmn-label">${WORDS.joins}</span><button type="button" class="rmn-chip" data-act="rm-new-joins" `
      + `aria-expanded="${f.joins === true}"${spaces.length < 2 ? ' disabled' : ''}><span>${esc(name(pick))}</span><i class="rmn-chev" aria-hidden="true"></i></button></div>`
      + `${open}${pick !== now ? `<p class="rmn-say">${esc(WORDS.joinsSay(name(pick)))}</p>` : ''}</div>`;
  }

  function accountHtml(m, f, item) {
    if (!item) return '';
    if (item.kind !== 'claude') return `<div class="rmn-block"><span class="rmn-label">${WORDS.account}</span><p class="rmn-note">${WORDS.noAccount}</p></div>`;
    const ready = readyOf(m, f), pick = ready.some(a => a.id === f.account) ? f.account : '';
    const one = a => choice('rm-new-account', 'account', a.id, a.id === pick, `<span class="rmn-aname">${esc(a.label || a.id)}</span>${str(a.tag) ? `<span class="rmn-tag">${esc(a.tag)}</span>` : ''}`);
    return `<div class="rmn-block"><span class="rmn-label">${WORDS.account}</span><div class="rmn-choices rmn-accts" role="radiogroup" aria-label="${WORDS.account}">`
      + `${choice('rm-new-account', 'account', '', pick === '', `<span class="rmn-aname">${WORDS.anyAccount}</span>`)}${ready.map(one).join('')}</div></div>`;
  }

  function firstHtml(f) {
    const from = isObj(f.from) && str(f.from.ownerName) ? `<p class="rmn-from">${esc(WORDS.from(f.from.ownerName, str(f.from.orbName) || WORDS.title))}</p>` : '';
    // A box that grows with its words (TB decision 1), in a row of its own where the microphone can sit (data-voice).
    return `<div class="rmn-block">${from}<label class="rmn-label" for="rmn-text">${WORDS.first}</label><div class="composer rmn-row"><textarea id="rmn-text" name="text" rows="1" `
      + `data-grow data-voice data-act="rm-new-text" data-keep placeholder="${WORDS.firstHint}" maxlength="${MAX_WORDS}" enterkeyhint="enter" autocomplete="off" `
      + `autocapitalize="sentences"${f.busy === true ? ' disabled' : ''}>${esc(f.text)}</textarea></div><p class="rmn-note">${WORDS.firstSay}</p></div>`;
  }

  function footHtml(item, f) {
    const busy = f.busy === true, label = busy ? WORDS.starting : item ? WORDS.startNamed(str(item.name) || item.id) : WORDS.start;
    const cost = item ? `<p class="rmn-costline"><i class="rmn-dot" style="--c:${colorOf(item.color)}" aria-hidden="true"></i>${esc(item.cost)}</p>` : `<p class="rmn-costline muted">${WORDS.pickFirst}</p>`;
    const told = str(f.error) ? `<p class="rmn-error bad" role="alert">${esc(f.error)}</p>` : str(f.said) ? `<p class="rmn-said" role="status">${esc(f.said)}</p>` : '';
    return `<div class="rmn-foot">${cost}<button type="button" class="btn primary rmn-start" data-act="rm-new-start"${item && !busy ? '' : ' disabled'}>${esc(label)}</button>${told}</div>`;
  }

  /**
   * The New orb sheet's body (the sheet's frame, with its title and Close, is the page's). Pure.
   * @param {object|null} view the models route's answer (R6), or null for the one the sheet keeps in ui.rm.newOrb.models
   * @param {{rm?: {newOrb?: object}}} ui the page's state
   * @returns {string}
   */
  function html(view, ui) {
    const f = formOf(ui), m = modelsOf(view, ui);
    if (!m) {
      return `<div class="rmn" data-rm="new">${str(f.failed) ? `<p class="rmn-wait bad" role="alert">${esc(f.failed)}</p><button type="button" class="btn" data-act="rm-new-load">`
        + `${WORDS.tryAgain}</button>` : `<p class="rmn-wait muted" role="status">${WORDS.loading}</p>`}</div>`;
    }
    const item = itemsOf(m).find(i => i.id === f.model && canPick(i)) || null;
    return `<div class="rmn" data-rm="new"><div class="rmn-body">${listHtml(m, f)}${joinsHtml(m, f)}${accountHtml(m, f, item)}${firstHtml(f)}</div>${footHtml(item, f)}</div>`;
  }

  // ---------- in a page: the sheet's presses ----------
  // The words in the box are kept on every press in the sheet, so a redraw never loses them.
  function keepText(page, el) {
    const sheet = typeof el.closest === 'function' ? el.closest('[data-rm="new"]') : null;
    const box = sheet && typeof sheet.querySelector === 'function' ? sheet.querySelector('#rmn-text') : null;
    const typed = el.dataset.act === 'rm-new-text' ? el.value : box ? box.value : undefined;
    if (typeof typed === 'string' && typed !== formOf(page.ui).text) setForm(page, { text: typed });
  }
  const fromOf = x => (isObj(x) && PERSON.test(str(x.owner)) && ORB.test(str(x.orb)) && SPACE.test(str(x.space))
    ? { owner: x.owner, orb: x.orb, space: x.space, ownerName: str(x.ownerName).slice(0, 40), orbName: str(x.orbName).slice(0, 80) } : null);

  function bodyOf(f, item, text) {
    const m = f.models, space = spacesOf(m).some(s => s.id === f.space) && f.space !== nowSpace(m) ? f.space : '';
    const account = item.kind === 'claude' && readyOf(m, f).some(a => a.id === f.account) ? f.account : '';
    const from = isObj(f.from) ? { owner: f.from.owner, orb: f.from.orb, space: f.from.space } : null;
    return { model: item.id, ...(text ? { text } : {}), ...(account ? { account } : {}), ...(space ? { space } : {}), ...(from ? { from } : {}) };
  }

  function create(o = {}) {
    const clock = isObj(o.clock) && typeof o.clock.set === 'function' ? o.clock : CLOCK;
    const wait = ms => new Promise(resolve => { clock.set(resolve, ms); });
    let pullTimer = 0;

    // While a model downloads and the sheet shows, its percent is asked again.
    function watchPulls(page) {
      if (pullTimer) clock.clear(pullTimer);
      const pulling = isNew(page.ui) && itemsOf(formOf(page.ui).models).some(i => i.pulling === true);
      pullTimer = pulling ? clock.set(() => { pullTimer = 0; return isNew(page.ui) ? load(page) : undefined; }, PULL_MS) : 0;
    }

    async function load(page) {
      setForm(page, { loading: true });
      const got = await ask(page, '/api/phone/models');
      if (got.status === 401) setForm(page, { loading: false });
      if (await signedOut(page, got)) return;
      const ok = got.status === 200 && isObj(got.json) && got.json.v === 1 && Array.isArray(got.json.items);
      setForm(page, ok ? { models: got.json, loading: false, failed: '' } : { loading: false, failed: errorOf(got, WORDS.failed) });
      watchPulls(page);
    }

    async function open(page, prefill = {}) {
      const x = isObj(prefill) ? prefill : {};
      const fresh = { ...FRESH, models: formOf(page.ui).models || null, text: str(x.words).slice(0, MAX_WORDS), model: ID.test(str(x.model)) ? x.model : '', from: fromOf(x.from) };
      page.setUi({ rm: { ...rmOf(page.ui), newOrb: fresh } });
      page.openSheet({ kind: 'new', id: 'new', title: WORDS.title }, str(x.opener));
      await load(page);
      const f = formOf(page.ui), item = itemsOf(f.models).find(i => i.id === f.model);
      if (f.model && !(item && canPick(item))) setForm(page, { model: '' });
    }

    /**
     * Opens New orb from a teammate's orb: the words the computer makes from its public view, and its model when this
     * computer has it; the started-from mail goes once the orb starts.
     * @param {object} page
     * @param {{owner: string, orb: string, space: string, ownerName?: string, orbName?: string}} from
     * @returns {Promise<{ok: boolean, why?: string}>}
     */
    async function startFrom(page, from) {
      const x = fromOf(from);
      if (!x) return { ok: false, why: WORDS.notMine };
      const got = await ask(page, `/api/phone/peer/${enc(x.owner)}/${enc(x.orb)}/start?space=${enc(x.space)}`);
      if (await signedOut(page, got)) return { ok: false, why: '' };
      if (got.status !== 200 || !isObj(got.json) || !str(got.json.words)) return { ok: false, why: errorOf(got, WORDS.notMine) };
      await open(page, { words: got.json.words, model: str(got.json.model), from: x, opener: '[data-act="rm-tool-mine"]' });
      return { ok: true };
    }

    function pickModel(page, id) {
      const f = formOf(page.ui), item = itemsOf(f.models).find(i => i.id === id);
      if (item && canPull(item)) setForm(page, { confirm: f.confirm === id ? '' : id, error: '', said: '' });
      else if (item && canPick(item)) setForm(page, { model: id, confirm: '', error: '', said: '', ...(item.kind === 'claude' ? {} : { account: '' }) });
    }

    async function pull(page, id) {
      const item = itemsOf(formOf(page.ui).models).find(i => i.id === id);
      if (!item || !canPull(item)) return;
      setForm(page, { confirm: '', error: '', said: '' });
      const got = await send(page, `/api/phone/models/${enc(id)}/pull`, {});
      if (await signedOut(page, got)) return;
      const ok = got.status === 200 && isObj(got.json) && got.json.ok === true;
      setForm(page, ok ? { said: str(got.json.say) || WORDS.pulling(str(item.name) || id) } : { error: errorOf(got) });
      if (ok) await load(page);
    }

    // The state is read again until it shows the new orb, a few times at most, so its sheet opens on its Plain.
    async function found(page, id) {
      for (let i = 0; i < FOUND_TRIES; i += 1) {
        await page.load();
        if (list(page.ui.state && page.ui.state.orbs).some(x => isObj(x) && x.id === id)) return;
        if (i < FOUND_TRIES - 1) await wait(FOUND_MS);
      }
    }

    async function start(page) {
      const f = formOf(page.ui), item = itemsOf(f.models).find(i => i.id === f.model && canPick(i)), words = checkWords(f.text);
      if (f.busy === true) return;
      if (!item || !words.ok) { setForm(page, { error: item ? words.why : WORDS.pickFirst, said: '' }); return; }
      setForm(page, { busy: true, error: '', said: '' });
      const got = await send(page, '/api/phone/orbs', bodyOf(f, item, words.text));
      if (got.status === 401) setForm(page, { busy: false });
      if (await signedOut(page, got)) return;
      const orb = got.status === 200 && isObj(got.json) && got.json.ok === true && isObj(got.json.orb) && ORB.test(str(got.json.orb.id)) ? got.json.orb : null;
      if (!orb) { setForm(page, { busy: false, error: errorOf(got) }); return; }
      await found(page, orb.id);
      const name = str(orb.name) || str(item.name) || item.id, me = isObj(page.ui.state) && isObj(page.ui.state.person) ? str(page.ui.state.person.id) : '';
      page.setUi({ rm: { ...rmOf(page.ui), newOrb: { ...FRESH, models: f.models }, tools: { key: orb.id, said: str(got.json.say) || WORDS.started(name) } } });
      page.openSheet({ kind: 'orb', id: orb.id, owner: me, title: name, tab: 'plain' }, '');
    }
    const HANDLERS = Object.freeze({
      'rm-new': page => open(page, {}), 'rm-new-load': page => load(page), 'rm-new-text': () => undefined, 'rm-new-start': page => start(page),
      'rm-new-model': (page, d) => pickModel(page, str(d.model)), 'rm-new-pull': (page, d) => pull(page, str(d.model)),
      'rm-new-cancel': page => setForm(page, { confirm: '' }), 'rm-new-joins': page => setForm(page, { joins: formOf(page.ui).joins !== true }),
      'rm-new-space': (page, d) => (spacesOf(formOf(page.ui).models).some(s => s.id === d.space) ? setForm(page, { space: d.space, joins: false, account: '' }) : undefined),
      'rm-new-account': (page, d) => (str(d.account) === '' || readyOf(formOf(page.ui).models, formOf(page.ui)).some(a => a.id === d.account) ? setForm(page, { account: str(d.account) }) : undefined),
    });
    const owns = el => isObj(el) && isObj(el.dataset) && Object.hasOwn(HANDLERS, str(el.dataset.act));

    /**
     * Answers one of the sheet's presses, and resolves once it is done.
     * @param {object} page the page (RM.md section 5)
     * @param {object} el the element pressed or changed, with its data-act
     * @returns {Promise<boolean>} whether it was this sheet's
     */
    async function run(page, el) {
      if (!owns(el) || el.disabled === true || !isObj(page)) return false;
      keepText(page, el);
      await HANDLERS[el.dataset.act](page, el.dataset);
      return true;
    }

    /**
     * Takes a press when it is this sheet's (data-act rm-new or rm-new-*); the work goes on after it answers.
     * @param {object} page
     * @param {object} el
     * @returns {boolean} whether it was this sheet's
     */
    function act(page, el) {
      if (!owns(el)) return false;
      run(page, el).catch(() => setForm(page, { busy: false, error: WORDS.error }));   // never silent: the sheet says it went wrong
      return true;
    }
    return Object.freeze({ html, act, run, open, startFrom, load, style, wordOf, checkWords, create, WORDS, KIT, MAX_WORDS });
  }

  // ---------- its styles ----------
  const STYLE_ID = 'rmn-style';
  const EASE = 'cubic-bezier(.16,1,.3,1)';
  const STYLE = [
    '.rmn{display:flex;flex-direction:column;flex:1 0 auto;min-height:0}.rmn-body{display:flex;flex-direction:column;gap:26px;padding:4px 0 20px}.rmn-wait{margin:18px 2px 12px;font-size:15px}',
    '.rmn-head,.rmn-label{display:block;margin:0 0 10px 2px;font:normal 16px/1.3 Georgia,serif;letter-spacing:-.01em;color:var(--soft,#b4c9bc)}',
    '.rmn-mem{margin:-4px 0 12px 2px;font-size:12.5px;color:var(--muted,#8fa59a)}',
    '.rmn-list{display:flex;flex-direction:column;border:1px solid var(--line,#24322c);border-radius:18px;background:var(--panel,#0d1413);overflow:hidden;',
    '  box-shadow:0 14px 30px -22px #000000d9,inset 0 1px 0 #ffffff08}.rmn-item+.rmn-item{border-top:1px solid var(--line,#24322c)}',
    '.rmn-pick{display:grid;grid-template-columns:32px minmax(0,1fr);column-gap:14px;align-items:start;width:100%;min-height:64px;padding:14px 14px 14px 12px;border:0;',
    `  background:transparent;color:var(--text,#eef2ed);text-align:left;transition:background-color .22s ${EASE},box-shadow .22s ${EASE}}`,
    '.rmn-pick:active:not(:disabled){background:#121d19}.rmn-item.off .rmn-pick{cursor:default}.rmn-top{display:flex;align-items:center;justify-content:space-between;gap:10px}',
    '.rmn-item.on .rmn-pick{background:color-mix(in srgb,var(--c) 12%,#0d1413);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 55%,transparent)}',
    '.rmn-drop{display:block;width:30px;height:30px;margin-top:1px;border-radius:50%;background:radial-gradient(circle at 34% 27%,#ffffffe6 0 7%,#ffffff40 13%,transparent 24%),',
    '  radial-gradient(circle at 62% 78%,color-mix(in srgb,var(--c) 40%,#fff 60%) 0 6%,transparent 26%),radial-gradient(circle at 46% 44%,color-mix(in srgb,var(--c) 88%,#fff 12%) 0 38%,color-mix(in srgb,var(--c) 64%,#000 36%) 100%);',
    '  box-shadow:inset 0 -4px 7px #00000059,inset 0 2px 3px #ffffff30,0 6px 10px -4px color-mix(in srgb,var(--c) 60%,transparent),0 2px 4px #0000008c}',
    '.rmn-item.on .rmn-drop{box-shadow:inset 0 -4px 7px #00000059,inset 0 2px 3px #ffffff30,0 0 0 3px #0a0f0e,0 0 0 5px color-mix(in srgb,var(--c) 75%,#fff 10%),0 0 16px 2px color-mix(in srgb,var(--c) 45%,transparent)}',
    '.rmn-text{display:flex;flex-direction:column;gap:3px;min-width:0}.rmn-name{font:normal 17px/1.25 Georgia,serif;letter-spacing:-.01em;font-variant-numeric:lining-nums}',
    '.rmn-good{font-size:13.5px;line-height:1.4;color:var(--soft,#b4c9bc)}.rmn-cost{font-size:12.5px;line-height:1.4;color:var(--muted,#8fa59a)}.rmn-why{font-size:13px;line-height:1.4;color:var(--soft,#b4c9bc)}',
    '.rmn-word{flex:none;padding:3px 9px 4px;border:1px solid var(--line,#24322c);border-radius:10px;font-size:12px;line-height:1.25;color:var(--soft,#b4c9bc);white-space:nowrap}',
    '.rmn-item.on .rmn-word{border-color:color-mix(in srgb,var(--c) 45%,transparent);color:var(--text,#eef2ed)}.rmn-item.pulling .rmn-word{border-color:#2f5240;color:var(--mint,#c2efd0)}',
    '.rmn-item.off .rmn-drop,.rmn-item.off .rmn-name,.rmn-item.off .rmn-good{opacity:.45}',
    `.rmn-ask{margin:0 14px 14px 58px;padding:13px 14px 14px;border:1px solid var(--edge,#3b5346);border-radius:14px;background:#0f1a16;animation:rmn-in .24s ${EASE}}`,
    '.rmn-ask p{margin:0 0 12px;font-size:14.5px;line-height:1.45}.rmn-acts{display:flex;flex-wrap:wrap;gap:9px}@keyframes rmn-in{from{opacity:0;transform:translateY(-4px)}}',
    '.rmn-field{display:flex;align-items:center;justify-content:space-between;gap:12px}.rmn-field .rmn-label{margin:0 0 0 2px}',
    '.rmn-chip{display:inline-flex;align-items:center;gap:9px;min-height:44px;max-width:62%;padding:0 15px 0 16px;border:1px solid var(--edge,#3b5346);border-radius:22px;',
    '  background:var(--panel,#0d1413);color:var(--text,#eef2ed);font:500 15px/1 "Segoe UI",system-ui,sans-serif}.rmn-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.rmn-chip:disabled{opacity:1;cursor:default}.rmn-chip:disabled .rmn-chev{display:none}',
    `.rmn-chev{flex:none;width:6px;height:6px;margin:-3px 1px 0;border:solid var(--soft,#b4c9bc);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);transition:transform .22s ${EASE}}`,
    '.rmn-chip[aria-expanded="true"] .rmn-chev{transform:translateY(3px) rotate(225deg)}',
    '.rmn-choices{display:flex;flex-direction:column;margin-top:10px;border:1px solid var(--line,#24322c);border-radius:14px;background:var(--panel,#0d1413);overflow:hidden}.rmn-accts{margin-top:0}',
    '.rmn-choice{display:flex;align-items:center;gap:12px;min-height:50px;padding:0 14px;border:0;border-top:1px solid var(--line,#24322c);background:none;color:var(--text,#eef2ed);text-align:left;font-size:15px}',
    '.rmn-choice:first-child{border-top:0}.rmn-choice:active{background:#121d19}.rmn-choice[aria-checked="true"] .rmn-tick{border-color:var(--mint,#c2efd0)}',
    '.rmn-tick{flex:none;width:5px;height:10px;margin:-3px 3px 0 4px;border:solid transparent;border-width:0 1.8px 1.8px 0;transform:rotate(42deg)}',
    '.rmn-aname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rmn-tag{flex:none;margin-left:auto;font-size:12.5px;color:var(--muted,#8fa59a)}',
    '.rmn-say{margin:10px 2px 0;font-size:13.5px;line-height:1.45;color:var(--soft,#b4c9bc)}.rmn-note{margin:8px 2px 0;font-size:13px;line-height:1.45;color:var(--muted,#8fa59a)}',
    '.rmn-from{margin:0 0 16px;padding:12px 14px;border:1px solid var(--line,#24322c);border-radius:14px;background:var(--panel,#0d1413);font-size:14px;line-height:1.45;color:var(--soft,#b4c9bc)}',
    '.rmn input{width:100%;height:50px;padding:0 16px;border:1px solid var(--edge,#3b5346);border-radius:14px;background:var(--panel,#0d1413);color:var(--text,#eef2ed);font-size:16px}.rmn input:disabled{opacity:.6}',
    // the first message grows from one line (web/grow.js), in the field look of every phone box (PY decision 8), the mic inside at its right
    '.rmn .rmn-row{display:flex;flex-direction:row;align-items:flex-end;gap:4px;min-height:48px;padding:5px 5px 5px 14px;border:1px solid var(--edge,#3b5346);border-radius:24px;background:var(--panel,#0d1413);box-shadow:inset 0 1px 0 #ffffff08;cursor:text}.rmn .rmn-row:has(textarea:focus-visible){outline:none;border-color:var(--focus,#b9f4cf);box-shadow:inset 0 0 0 1px var(--focus,#b9f4cf),inset 0 1px 0 #ffffff08}.rmn textarea:disabled{opacity:.6}.rmn textarea::placeholder{color:var(--muted,#8fa59a);opacity:1}',
    '.rmn textarea{flex:1;min-width:0;width:100%;min-height:36px;margin:0;padding:7px 4px 7px 0;border:0;border-radius:0;background:transparent;color:var(--text,#eef2ed);font:16px/22px "Segoe UI",system-ui,sans-serif;resize:none;overflow-y:hidden;caret-color:var(--mint,#c2efd0)}.rmn textarea:focus-visible{outline:none}',
    // Start's bar sits on the sheet's very bottom edge, so nothing scrolls under it there (the sheet's own padding moves into it)
    '.rmn-foot{position:sticky;bottom:0;z-index:2;margin:auto -4px 0;padding:22px 4px max(14px,env(safe-area-inset-bottom));background:linear-gradient(to bottom,#0a0f0e00,var(--bg,#0a0f0e) 26px)}.app .sheet.is-remote.is-new{padding-bottom:0}',
    '.rmn-costline{display:flex;align-items:center;gap:9px;margin:0 0 10px 2px;font-size:13px;line-height:1.4;color:var(--soft,#b4c9bc)}.rmn-costline.muted{color:var(--muted,#8fa59a)}',
    '.rmn-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--c);box-shadow:0 1px 5px -1px var(--c)}.rmn-start{width:100%;min-height:52px;border-radius:15px;font-size:16px}',
    '.rmn-start:disabled{opacity:1;background:transparent;border-color:var(--edge,#3b5346);color:var(--muted,#8fa59a)}',
    // the sheet New orb fills scrolls with the phone's own thin bar, as its feeds do, never the browser's bar with arrows
    '.sheet:has(.rmn){scrollbar-color:auto}.sheet:has(.rmn)::-webkit-scrollbar{width:5px}.sheet:has(.rmn)::-webkit-scrollbar-button{display:none;height:0}',
    '.sheet:has(.rmn)::-webkit-scrollbar-thumb{border-radius:3px;background:#2f4239}',
    '.rmn-error,.rmn-said{margin:10px 2px 0;font-size:13.5px;line-height:1.45}.rmn-said{color:var(--soft,#b4c9bc)}',
    '@media (prefers-reduced-motion: reduce){.rmn-pick,.rmn-chev{transition:none}.rmn-ask{animation:none}}',
  ].join('\n');

  /**
   * Adds the sheet's styles to a document once.
   * @param {Document} doc
   */
  function style(doc) {
    if (!doc || typeof doc.createElement !== 'function' || !doc.head || (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID))) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
  }
  return create({});
}));
