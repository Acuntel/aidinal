'use strict';
// New orb and an orb's controls on the remote (RM6), rendered hidden (see tools/render/harness.js) at an iPhone's 390 by
// 844. The page is a stand-in for the phone page with the RM7 plug-in: phone.html's own styles and the navigation's
// (web/phone-nav-look.js), web/phone-sheet.js drawing each sheet in the frame the plug-in gives it, web/phone-new.js and
// web/phone-orb-tools.js placed the way the plug-in places them, and the remote's routes answered here with made-up
// data, so every press below goes through the modules' own code:
//   new-top.png        New orb: the Claude models with their words and cost words, Opus dimmed with its reason
//   new-local.png      the models on this computer: the memory line, In memory, Downloading 42%, GPT OSS dimmed with its
//                      reason, and Download, 6 GB
//   new-download.png   Download pressed: it asks first with its size
//   new-joins.png      Fable picked, Joins switched to Restomo with what that does, a pooled account, a first message,
//                      and Start Fable with its cost in view
//   new-started.png    Start pressed: the new orb's sheet on Plain, saying it started
//   orb-row.png        your own orb at work: the model chip beside its name, the account pill with its week left, Stop
//                      and More
//   orb-model-menu.png the chip's menu: Claude, then the models on this computer, the current one ticked, one dimmed
//   orb-held.png       Opus picked mid-turn: the chip shows it quiet, with the switch's own line
//   orb-account.png    the account menu: Yours, then Pooled with its owner's dot, and the usage lines
//   orb-stop.png       Stop pressed: Stopped.
//   orb-close.png      More, then Close this orb: Cancel, then the action that ends it, under the row
//   orb-again.png      an orb on this computer whose Claude Code ended: Start again
//   orb-again-claude.png  a Claude orb whose Claude Code ended: its chip, its account pill, Start again folded to its icon
//                      and More, side by side with nothing drawn over another
//   main-chip.png      the main orb's sheet: its chip, its space and view, and Stop while it works
//   main-space.png     the main orb's space and view menu
//   theirs-suggest.png Brady's orb: Suggest open with words typed, Start my own, and nothing that acts on his orb
// Nothing listens on the phone port, no phone is paired and Tailscale never runs. Every name and number is made up.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390;
const HEIGHT = 844;
const SETTLE_MS = 600;
const FIELD_MIN_PX = 16;      // a smaller box makes an iPhone zoom the page in when it is tapped
const MODELS = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
// the one message box (web/phone-compose.js, after web/grow.js, which it needs) draws the sheets' Plain box, as on the
// real page
const SCRIPTS = ['/x/copy.js', '/x/water.js', '/x/plain-model.js', '/web/plain.js', '/web/plain-feed.js', '/web/grow.js', '/web/phone-compose.js', '/web/phone-sheet.js', '/web/phone-main.js',
  '/web/phone-new.js', '/web/phone-model-chip.js', '/web/phone-orb-tools.js', '/web/phone-nav-look.js', '/rm6-stand.js'];
const WHOLE = '.rmn-why, .rmn-good, .rmn-cost, .rmn-say, .rmn-note, .rmn-from, .rmn-costline, .rmn-ask p, .rmt-said, .rmt-held, .rmt-isay, .rmt-confirm p, .rmt-foot, '
  + '.rmt-use li, .rmt-btn, .btn, .rmt-sent li';
const NO_COPY = /\u2014|!/;   // the copy rules: no em dash, no exclamation mark

// ---------- made-up data ----------

const sats = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });
function state(how) {
  const s = phoneState({
    now: Date.now(), person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models: MODELS, colors: { brady: '#e3a6ff' }, lines: [], mockable: new Set(),
    own: [
      { id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: how.stopped ? 'idle' : 'working',
        step: { n: 3, of: 7 }, doing: 'Reading the room sizes', sats: sats(1, 0, 1, 1), at: Date.now(), feed: FEED.HISTORY },
      { id: 'o3', name: 'Price book: import', model: { id: 'qwen27', name: 'Qwen 27B' }, color: PALETTE[2], number: 1, workspace: 'restomo', state: 'idle', at: Date.now() },
      ...(how.started ? [{ id: 'pc1_fable_ab12', name: 'Fable 2', model: { id: 'fable', name: 'Fable' }, color: PALETTE[3], number: 2, workspace: 'restomo', state: 'working', at: Date.now() }] : []),
      { id: 'o4', name: 'Owner report draft', model: { id: 'sonnet', name: 'Sonnet' }, color: PALETTE[5], number: 1, workspace: 'restomo', state: 'idle', at: Date.now() },
    ],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' },
      color: PALETTE[4], step: { n: 2, of: 6 }, doing: 'Writing the owner report', done: ['Pulled last week\'s jobs and payments.'], at: Date.now() }],
    hub: { busy: true, chat: [{ id: 1, who: 'person', text: 'How far is the estimate?', at: Date.now() - 60000 }, { id: 2, who: 'main', text: 'It is on step 3 of 7.', at: Date.now() - 50000 }] },
  });
  // An orb whose Claude Code ended carries ended (the integrator adds it to the state's orb view from the record).
  return { ...s, orbs: s.orbs.map(o => (o.id === 'o3' || o.id === 'o4' ? { ...o, ended: true } : o)) };
}

const item = (m, over) => ({ id: m.id, name: m.name, short: m.name, color: m.color.toLowerCase(), kind: m.kind, goodAt: m.goodAt, cost: m.cost, size: m.size || 0,
  connected: true, why: '', download: false, pulling: false, ...over });
const byId = id => MODELS.find(m => m.id === id);
const SPACE_NAMES = Object.freeze({ personal: 'Personal', restomo: 'Restomo' });
const modelsAnswer = (space, view) => ({
  v: 1, space: { id: space, name: SPACE_NAMES[space], view }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], memory: { used: 18, total: 32 },
  items: MODELS.map(m => ({
    opus: item(m, { connected: false, why: 'No account on this computer has Opus left now.' }), qwen27: item(m, { inMemory: true }),
    coder: item(m, { connected: false, pulling: true, percent: 42, why: 'Qwen Coder is not on this computer yet.' }),
    oss120: item(m, { connected: false, why: 'GPT OSS needs 65 GB of memory, and this computer has 32 GB.' }),
    glm: item(m, { connected: false, download: true, why: 'GLM Flash is not on this computer yet.' }), qwen36: item(m, {}),
    gemma26: item(m, { connected: false, download: true, why: 'Gemma 26B is not on this computer yet.' }),
    gemma4: item(m, { connected: false, download: true, why: 'Gemma Small is not on this computer yet.' }),
  }[m.id] || item(m, {}))),
  accounts: [{ id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', ready: true, say: '' },
    { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', ready: true, say: '' }],
});
const menuItem = (id, on, say = '') => { const m = byId(id); return { id, name: m.name, short: m.name, full: m.full, kind: m.kind, color: m.color.toLowerCase(), on, say }; };
const modelMenu = (current, held) => ({ current, items: [menuItem('fable', true), menuItem('opus', true), menuItem('sonnet', false, 'No account on this computer has Sonnet left now.'),
  menuItem('qwen27', true), menuItem('coder', false, 'Qwen Coder is not on this computer yet.')],
  ...(held ? { pending: 'opus', held: 'turn', heldSay: 'Switches to Opus when this turn ends.' } : {}) });
const ACCOUNTS = Object.freeze({ current: 'sam-max', items: [
  { id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' },
  { id: 'sam-pro', label: 'Sam Pro', tag: 'Yours', group: 'yours', owner: 'sam', on: false, say: 'It needs one first start at the computer.' },
  { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', owner: 'brady', on: true, say: 'Brady pooled it for Restomo.' },
], usage: { account: { id: 'sam-max', label: 'Sam Max' }, week: { used: 0.38, resets: Date.UTC(2026, 11, 21, 15, 0) },
  windows: [{ say: 'This week: 38 percent used.' }, { say: 'These five hours: 12 percent used.' }],
  models: [{ model: 'fable', name: 'Fable', say: '210,400 tokens this week.' }, { model: 'opus', name: 'Opus', say: '1,200 tokens this week.' }],
  orb: { tokens: 48210, minutes: 6, model: 'fable' } } });

// ---------- the stand-in page ----------

// Runs in the page: the plug-in's part, as small as RM7's will be. The sheet's frame and body come from
// web/phone-sheet.js; New orb's body and the orb's controls from RM6's modules, the chip beside the name in the bar as
// the plug-in puts it (PZ decision 16); presses go to whichever owns them.
function stand() {
  const New = window.AidinalPhoneNew, Tools = window.AidinalPhoneOrbTools, Sheet = window.AidinalPhoneSheet, Main = window.AidinalPhoneMain;
  const part = document.querySelector('[data-part="sheet"]');
  const drop = Main.createDrop({ win: window, doc: document, water: window.AidinalWater, still: () => false });
  const glassOf = o => (o && /^#[0-9a-f]{6}$/i.test(o.glass) ? o.glass : '#64748b');
  let ui = { mode: 'online', state: null, sheet: null, rm: {}, tab: 'plain', feed: null, tell: null };
  const json = async (url, init) => { const r = await fetch(url, { cache: 'no-store', ...init }); return { status: r.status, json: await r.json().catch(() => null) }; };
  function paint() {
    const sh = ui.sheet;
    if (!sh) { part.innerHTML = ''; document.body.classList.remove('has-sheet'); return; }
    if (sh.kind === 'new') {
      part.innerHTML = Sheet.frameHtml({ title: New.WORDS.title, cls: 'is-remote is-new', body: New.html(null, ui) });   // the frame the plug-in gives it
    } else {
      part.innerHTML = Sheet.sheetHtml(ui.state, ui, true, glassOf, v => Tools.html(v, ui), v => Tools.barHtml(v, ui));
    }
    document.body.classList.add('has-sheet');
    drop.place(part.querySelector('[data-drop-slot]'), true);
  }
  const page = {
    get ui() { return ui; },
    setUi(patch) { ui = { ...ui, ...patch }; paint(); },
    get: url => json(url),
    post: (url, body) => json(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    async load() { const r = await json('/api/phone/state'); if (r.status === 200) { ui = { ...ui, state: r.json }; paint(); } },
    // As the plug-in does: an orb's or the main orb's sheet asks for what its controls show.
    openSheet(sheet) { ui = { ...ui, sheet }; paint(); if (sheet.kind !== 'new') Tools.load(page); },
    closeSheet() { ui = { ...ui, sheet: null }; paint(); },
    sending: run => run(),
  };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act === 'close') page.closeSheet();
    else if (!New.act(page, el)) Tools.act(page, el);
  });
  document.addEventListener('change', e => { if (e.target.dataset && /^rm-/.test(e.target.dataset.act || '') && !New.act(page, e.target)) Tools.act(page, e.target); });
  New.style(document); Tools.style(document); window.AidinalPlainFeed.style(document); window.AidinalPhoneNavLook.style(document); window.AidinalPhoneCompose.wire(window);
  window.__rm = { page, New, Tools, open: sheet => page.openSheet(sheet) };
  page.load();
}

function pageHtml() {
  const phone = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const head = phone.slice(0, phone.indexOf('</head>') + '</head>'.length);
  return `${head}<body><main id="app" class="app" data-mode="online"><div data-part="sheet"></div></main>${SCRIPTS.map(s => `<script src="${s}"></script>`).join('')}</body></html>`;
}

function routes(kit, how) {
  const ok = body => ({ status: 200, body });
  kit.route('GET /remote-orbs', () => pageHtml());
  kit.route('GET /rm6-stand.js', () => ({ type: 'text/javascript', body: `(${stand.toString()})();` }));
  kit.route('GET /api/phone/state', () => state(how));
  kit.route('GET /api/phone/models', () => modelsAnswer(how.space || 'personal', how.view || 'everyone'));
  kit.route('POST /api/phone/models/glm/pull', () => ok({ ok: true, say: 'GLM Flash is downloading. It is free on this computer once it is here.' }));
  kit.route('POST /api/phone/orbs', () => { how.started = true; how.space = 'restomo'; return ok({ ok: true, orb: { id: 'pc1_fable_ab12', name: 'Fable 2' }, say: 'Started Fable 2 on your computer.' }); });
  kit.route('GET /api/phone/orb/o1/model', () => modelMenu('fable', how.held === true));
  kit.route('POST /api/phone/orb/o1/model', () => { how.held = true; return ok({ ok: true, did: 'held', say: 'Switches to Opus when this turn ends.' }); });
  kit.route('GET /api/phone/orb/o1/account', () => ACCOUNTS);
  kit.route('POST /api/phone/orb/o1/stop', () => { how.stopped = true; return ok({ ok: true, said: 'Stopped.' }); });
  kit.route('GET /api/phone/orb/pc1_fable_ab12/model', () => modelMenu('fable', false));
  kit.route('GET /api/phone/orb/pc1_fable_ab12/account', () => ACCOUNTS);
  kit.route('GET /api/phone/orb/o3/model', () => ({ ...modelMenu('qwen27', false) }));
  kit.route('GET /api/phone/orb/o3/account', () => ({ current: '', items: [], usage: null }));
  kit.route('GET /api/phone/orb/o4/model', () => modelMenu('sonnet', false));
  kit.route('GET /api/phone/orb/o4/account', () => ACCOUNTS);
  kit.route('GET /api/phone/orb/main/model', () => modelMenu('opus', false));
  kit.route('POST /api/phone/main/space', () => ok({ ok: true, space: 'restomo', view: 'everyone' }));
  kit.route('POST /api/phone/peer/brady/b1/suggest', () => ok({ ok: true, said: 'Sent to Brady.' }));
}

// ---------- looking ----------

function measureScript() {
  return `(() => {
    const sheet = document.querySelector('.sheet'), text = sheet ? sheet.innerText : '', font = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : ''; };
    const clipped = [...document.querySelectorAll(${JSON.stringify(WHOLE)})].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
    const small = [...document.querySelectorAll('input')].filter(e => parseFloat(getComputedStyle(e).fontSize) < ${FIELD_MIN_PX}).map(e => e.id);
    const tight = [...document.querySelectorAll('.rmt-row button, .rmt-chip, .rmn-pick, .rmn-choice, .rmt-item, .rmn-chip')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.textContent.trim() || e.dataset.act);
    const wide = sheet ? sheet.scrollWidth > sheet.clientWidth + 1 : false;
    // the orb's control row: no control drawn over the next, and no pill whose own content runs past its edge
    const over = [...document.querySelectorAll('.rmt-row')].flatMap(row => { const k = [...row.children].filter(e => e.offsetParent);
      return k.slice(1).map((e, i) => [k[i], e]).filter(([a, b]) => a.getBoundingClientRect().right > b.getBoundingClientRect().left + 0.5).map(([a, b]) => a.dataset.act + ' over ' + b.dataset.act); })
      .concat([...document.querySelectorAll('.rmt-pill')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => 'the pill runs past its edge: ' + e.textContent));
    return { text, clipped, small, tight, wide, over, overflow: document.documentElement.scrollWidth > innerWidth,
      fonts: { name: font('.rmn-name') || font('.rmt-cname') || font('.rmt-label'), body: getComputedStyle(document.body).fontFamily } };
  })()`;
}

async function shoot(kit, page, file, words) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(measureScript());
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (seen.overflow || seen.wide) kit.fail(`${file}: the sheet is wider than the phone.`);
  if (seen.clipped.length) kit.fail(`${file}: words are cut off: ${seen.clipped.join(' | ')}.`);
  if (seen.small.length) kit.fail(`${file}: these boxes are under ${FIELD_MIN_PX} px: ${seen.small.join(', ')}.`);
  if (seen.tight.length) kit.fail(`${file}: these controls are under 44 px tall: ${seen.tight.join(' | ')}.`);
  if (seen.over.length) kit.fail(`${file}: the orb's controls overlap: ${seen.over.join(' | ')}.`);
  if (NO_COPY.test(seen.text)) kit.fail(`${file}: the copy has an em dash or an exclamation mark.`);
  if (!/Georgia/.test(seen.fonts.name) || !/Segoe UI/.test(seen.fonts.body)) kit.fail(`${file}: the fonts are ${JSON.stringify(seen.fonts)}.`);
  words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the sheet does not say ${JSON.stringify(w)}.`); });
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file, width: shot.width, height: shot.height, seen: { clipped: seen.clipped, tight: seen.tight, fonts: seen.fonts } };
}

const click = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`;
const scrollTo = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.scrollIntoView({ block: 'start' }); return Boolean(e); })()`;
const until = (page, code) => page.until(code, 15000);
async function press(page, sel, after) {
  if (!await page.js(click(sel))) throw new Error(`Nothing to press at ${sel}.`);
  if (after) await until(page, after);
}

async function newOrb(kit, page) {
  await page.js('window.__rm.New.open(window.__rm.page, {}); true');
  await until(page, "document.querySelectorAll('.rmn-pick').length === 10");
  const shots = [await shoot(kit, page, 'new-top.png', ['New orb', 'Claude', 'Fable', 'Uses the Claude plan', 'No account on this computer has Opus left now.', 'Pick a model to start it.'])];
  await page.js(scrollTo('.rmn-group + .rmn-group'));
  shots.push(await shoot(kit, page, 'new-local.png', ['On this computer', 'Memory 18 GB of 32 GB', 'In memory, 29 GB', 'Downloading 42%', 'Download, 32 GB', 'GPT OSS needs 65 GB']));
  await press(page, '[data-model="glm"]', "!!document.querySelector('.rmn-ask')");
  await page.js(scrollTo('.rmn-item:has(.rmn-ask)'));
  shots.push(await shoot(kit, page, 'new-download.png', ['Download GLM Flash? It is a 32 GB download, and free on this computer once it is here.', 'Download', 'Cancel']));
  await press(page, '[data-act="rm-new-pull"]', "(document.querySelector('.rmn-said') || {}).textContent === 'GLM Flash is downloading. It is free on this computer once it is here.'");
  await press(page, '[data-model="fable"]', "document.querySelector('[data-model=\"fable\"]').getAttribute('aria-checked') === 'true'");
  await page.js("document.querySelector('.sheet').scrollTo(0, 0); true");
  shots.push(await shoot(kit, page, 'new-picked.png', ['Fable', 'Start Fable', 'Uses the Claude plan\'s weekly limit.']));
  await press(page, '[data-act="rm-new-joins"]', "!!document.querySelector('[data-space=\"restomo\"]')");
  await press(page, '[data-space="restomo"]', "!!document.querySelector('.rmn-say')");
  await press(page, '[data-account="brady-max"]', "document.querySelector('[data-account=\"brady-max\"]').getAttribute('aria-checked') === 'true'");
  await page.js("(() => { const i = document.querySelector('#rmn-text'); i.value = 'Wire the room quantities to the scan, then check the tax table'; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await page.js("document.querySelector('.sheet').scrollTo(0, 1e6); true");
  shots.push(await shoot(kit, page, 'new-joins.png', ['Joins', 'Restomo', 'The main orb switches to Restomo too, as new orbs join the space it shows.', 'Brady Max', 'Pooled, from Brady',
    'First message', 'Start Fable', 'Uses the Claude plan']));
  await press(page, '[data-act="rm-new-start"]', "!!document.querySelector('.rmt-said') && document.querySelector('#sheet-h').textContent === 'Fable 2'");
  shots.push(await shoot(kit, page, 'new-started.png', ['Fable 2', 'Started Fable 2 on your computer.', 'Plain', 'Terminal']));
  return shots;
}

const OWN = { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates: room quantities', tab: 'plain' };
async function ownOrb(kit, page) {
  await page.js(`window.__rm.open(${JSON.stringify(OWN)}); true`);
  await until(page, "!!document.querySelector('.rmt-left')");
  const shots = [await shoot(kit, page, 'orb-row.png', ['Estimates: room quantities', 'Fable', 'Sam Max', 'Stop', FEED.NOW_WORDS])];
  // At phone width the pill leaves its week to its label and its menu, so the account's name is never cut to a letter.
  const pill = await page.js("(() => { const p = document.querySelector('[data-act=\"rm-tool-account\"]'); return { label: p.getAttribute('aria-label'), name: p.querySelector('.rmt-aname').getBoundingClientRect().width }; })()");
  if (!/62% of its week left/.test(pill.label) || pill.name < 50) kit.fail(`orb-row.png: the account pill is ${JSON.stringify(pill)}.`);
  await press(page, '[data-act="rm-tool-model"]', "!!document.querySelector('.rmt-pop .rmt-item')");
  shots.push(await shoot(kit, page, 'orb-model-menu.png', ['Claude', 'On this computer', 'Claude Fable 5.2', 'No account on this computer has Sonnet left now.']));
  await press(page, '[data-model="opus"]', "!!document.querySelector('.rmt-held')");
  shots.push(await shoot(kit, page, 'orb-held.png', ['Opus', 'Switches to Opus when this turn ends.']));
  await press(page, '[data-act="rm-tool-account"]', "!!document.querySelector('.rmt-use')");
  shots.push(await shoot(kit, page, 'orb-account.png', ['Yours', 'Pooled', 'Pooled, from Brady', 'This orb is on it.', 'This week: 38 percent used.', 'This orb has used 48,210 tokens in 6 minutes.']));
  await press(page, '[data-act="rm-tool-dismiss"]', "!document.querySelector('.rmt-pop')");
  await press(page, '[data-act="rm-tool-stop"]', "(document.querySelector('.rmt-said') || {}).textContent === 'Stopped.'");
  shots.push(await shoot(kit, page, 'orb-stop.png', ['Stopped.']));
  await press(page, '[data-act="rm-tool-more"]', "!!document.querySelector('[data-act=\"rm-tool-close\"]')");
  await press(page, '[data-act="rm-tool-close"]', "!!document.querySelector('.rmt-confirm')");
  shots.push(await shoot(kit, page, 'orb-close.png', ['Close Estimates? Its Claude Code ends, and anything still running in it stops.', 'Close', 'Cancel']));
  await press(page, '[data-act="rm-tool-keep"]', "!document.querySelector('.rmt-confirm')");
  await page.js(`window.__rm.open(${JSON.stringify({ kind: 'orb', id: 'o3', owner: 'sam', title: 'Price book: import', tab: 'plain' })}); true`);
  await until(page, "!!document.querySelector('[data-act=\"rm-tool-again\"]') && !document.querySelector('[data-act=\"rm-tool-account\"]')");
  shots.push(await shoot(kit, page, 'orb-again.png', ['Price book: import', 'Qwen 27B']));
  // A Claude orb that ended has its account pill too, so the row is at its fullest: Start again folds to its icon.
  await page.js(`window.__rm.open(${JSON.stringify({ kind: 'orb', id: 'o4', owner: 'sam', title: 'Owner report draft', tab: 'plain' })}); true`);
  await until(page, "!!document.querySelector('[data-act=\"rm-tool-again\"]') && !!document.querySelector('[data-act=\"rm-tool-account\"] .rmt-aname')");
  shots.push(await shoot(kit, page, 'orb-again-claude.png', ['Owner report draft', 'Sonnet', 'Sam Max']));
  const again = await page.js("(() => { const b = document.querySelector('[data-act=\"rm-tool-again\"]'); return { w: b.getBoundingClientRect().width, label: b.getAttribute('aria-label') }; })()");
  if (again.w > 45 || again.label !== 'Start again') kit.fail(`orb-again-claude.png: Start again is ${JSON.stringify(again)} in a tight row, not a 44 px button named Start again.`);
  return shots;
}

async function mainOrb(kit, page) {
  await page.js(`window.__rm.open(${JSON.stringify({ kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' })}); true`);
  await until(page, "/Restomo/.test((document.querySelector('[data-act=\"rm-tool-space\"]') || {}).textContent || '')");
  const shots = [await shoot(kit, page, 'main-chip.png', ['Main orb', 'Opus', 'Restomo · Everyone', 'Stop'])];
  await press(page, '[data-act="rm-tool-space"]', "!!document.querySelector('.rmt-seg')");
  shots.push(await shoot(kit, page, 'main-space.png', ['Space', 'Personal', 'Restomo', 'Show', 'Everyone', 'Only mine']));
  await press(page, '[data-act="rm-tool-dismiss"]', "!document.querySelector('.rmt-pop')");
  return shots;
}

async function theirs(kit, page) {
  await page.js(`window.__rm.open(${JSON.stringify({ kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report', tab: 'plain' })}); true`);
  await press(page, '[data-act="rm-tool-suggest"]', "!!document.querySelector('#rmt-words')");
  await page.js("(() => { const i = document.querySelector('#rmt-words'); i.value = 'Put the two jobs waiting on an adjuster at the top'; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  const shot = await shoot(kit, page, 'theirs-suggest.png', ['Owner report', 'Brady', 'Suggest', 'Start my own', 'What should change', 'Brady sees it as From Sam and says yes or no.']);
  const acts = await page.js("[...document.querySelectorAll('.sheet [data-act]')].map(e => e.dataset.act).join(' ')");
  if (/rm-tool-(model|stop|again|more|close|account)/.test(acts)) kit.fail(`theirs-suggest.png: a teammate's orb shows a control that acts on it: ${acts}.`);
  return [shot];
}

module.exports = async function remoteOrbs(kit) {
  const how = {};
  routes(kit, how);
  const page = await kit.open({ path: '/remote-orbs', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await until(page, 'Boolean(window.__rm && window.__rm.page.ui.state)');
  const shots = [...await newOrb(kit, page), ...await ownOrb(kit, page), ...await mainOrb(kit, page), ...await theirs(kit, page)];
  page.close();
  kit.write('remote-orbs.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale }, shots });
  return { shots: shots.map(s => s.file) };
};
