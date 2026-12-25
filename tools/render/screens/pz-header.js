'use strict';
// PZ decisions 16 and 17 on the phone, rendered hidden (see tools/render/harness.js) in the real phone page with the
// remote, at an iPhone's 390 by 844, then at 320 and 430 wide. At each width (pzh-<width>-<name>.png):
//   home          the home: the main orb's chip right beside "Main orb", Open at the row's end
//   home-held     Fable picked mid-turn from the home's chip: the chip says Switching to (under the name when the row
//                 cannot hold it beside, Open staying on the name's row), its held line under the row
//   sheet-short   an own orb with a short title: the chip right after the title in the bar, Close at the end
//   sheet-long    "Estimates: room quantities": the title on two lines in the same bar, nothing cut, the chip beside it
//   menu          that orb's chip pressed: the menu right under the bar over the row, nothing drawn over it, the chip lit
//                 and the title and Close dimmed under it
//   main          the main orb's sheet: its chip beside the title, its name whole (its word goes on a phone as an own
//                 orb's does), its space and view, and Stop
//   theirs        Brady's orb: no chip, the bar as it always was
// And two panes wide, an iPad upright (810 by 1000) and a small laptop (1024 by 768), the sheet docked on the right
// (pzh-<width>-docked-long.png and -docked-main.png): the chip drops its word as on a phone of the pane's width.
// Every press goes through the page's own code to routes answered here with made-up data. Nothing listens on the
// phone port, no phone is paired and no model is called. Every name and number is made up.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTHS = Object.freeze([390, 320, 430, 375]);
const DOCKED = Object.freeze([{ width: 810, height: 1000 }, { width: 1024, height: 768 }]);   // an iPad upright (this PC's screen caps its height)
const PANE_PX = 474;          // a docked sheet's content is this much narrower than the window (web/phone-nav-look.js)
const HEIGHT = 844;
const SETTLE_MS = 600;
const TAP_MIN_PX = 44;        // the least a control is tall to press, its touch area counted
const BAR_PX = 56;            // the sheet's bar: two lines of a 21 px title at 1.2 fit in it
const WORD_PX = 511;          // up to this window width the chip in an orb's bar drops its word (the main orb's too: kept,
                              // the 56 percent cap cut Sonnet at 375 and 390 px)
const NAME_PX = 339;          // up to this width only its dot and chevron show
const HOME_WORD_PX = 375;     // the home's chip drops its word up to this width
const MINUTE = 60 * 1000;
const NO_COPY = /\u2014|!/;
const MODELS = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;

const sats = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });
function state(now) {
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models: MODELS, colors: { brady: '#e3a6ff' }, mockable: new Set(), lines: [],
    own: [
      { id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
        doing: 'Reading the room sizes', sats: sats(1, 0, 1, 1), at: now - MINUTE, feed: FEED.HISTORY },
      { id: 'o2', name: 'Calendar', model: { id: 'opus', name: 'Opus 5.6' }, color: PALETTE[1], number: 1, workspace: 'restomo', state: 'done', at: now - 3 * MINUTE },
    ],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' }, color: PALETTE[4], number: 1,
      step: { n: 2, of: 6 }, sats: sats(2, 1, 0, 0), at: now - MINUTE }],
    hub: { busy: true, chat: [{ id: 1, who: 'person', text: 'How far is the estimate?', at: now - 5 * MINUTE }, { id: 2, who: 'main', text: 'It is on step 3 of 7.', at: now - 5 * MINUTE + 4000 }] },
  });
}

const byId = id => MODELS.find(m => m.id === id);
const item = (id, on, say = '') => { const m = byId(id); return { id, name: m.name, short: m.name, full: m.full, kind: m.kind, color: m.color.toLowerCase(), on, say }; };
const menuFor = (current, main, held) => ({ current, items: [item('fable', true), item('opus', true), item('sonnet', false, 'No account on this computer has Sonnet left now.'),
  ...['qwen27', 'coder'].map(id => item(id, !main, main ? 'The main orb runs on Claude models only.' : ''))],
  ...(held ? { pending: 'fable', held: 'turn', heldSay: 'Switches to Fable when this turn ends.' } : {}) });
const ACCOUNT = Object.freeze({ current: 'sam-max', items: [{ id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
  usage: { account: { id: 'sam-max' }, week: { used: 0.38 } } });

function routes(kit, how) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  for (const orb of ['main', 'o1', 'o2']) kit.route(`GET /api/phone/orb/${orb}/feed`, () => ({ v: 1, orb, items: orb === 'o1' ? FEED.HISTORY : [], earlier: [] }));
  kit.route('GET /api/phone/orb/b1/feed', () => ({ v: 1, orb: 'b1', items: [], earlier: [] }));
  for (const orb of ['main', 'o1', 'o2']) kit.route(`GET /api/phone/orb/${orb}/term`, () => ({ status: 200, type: 'text/event-stream', body: 'retry: 600000\n\n' }));
  kit.route('GET /api/phone/orb/main/model', () => menuFor('opus', true, how.mainHeld === true));
  kit.route('POST /api/phone/orb/main/model', () => { how.mainHeld = true; return { status: 200, body: { ok: true, did: 'held', say: 'Switches to Fable when this turn ends.' } }; });
  kit.route('GET /api/phone/orb/o1/model', () => menuFor('fable', false, false));
  kit.route('GET /api/phone/orb/o2/model', () => menuFor('opus', false, false));
  for (const orb of ['o1', 'o2']) kit.route(`GET /api/phone/orb/${orb}/account`, () => ACCOUNT);
  kit.route('GET /api/phone/models', () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    memory: { used: 0, total: 0 }, items: [], accounts: [] }));
}

// ---------- looking, in the page ----------

// What the page says, words cut off, overflow, the fonts, and where the bar's and the home head's parts are.
const MEASURE = `(() => {
  const q = s => document.querySelector(s), box = e => (e ? e.getBoundingClientRect().toJSON() : null), shown = e => Boolean(e) && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
  const reach = e => { const r = e.getBoundingClientRect(), b = getComputedStyle(e, '::before'); const pad = b.content !== 'none' && b.position === 'absolute' ? -parseFloat(b.top) - parseFloat(b.bottom) : 0; return r.height + Math.max(0, pad); };
  const h2 = q('.sheet-bar h2'), chip = q('.sheet .rmt-chip'), close = q('.sheet-bar [data-act="close"]');
  const cut = [...document.querySelectorAll('.sheet-bar h2, .rmt-clabel, .rmt-cname, .btn, .main-name, .rmt-held, .rmt-aname')].filter(shown)
    .filter(e => e.scrollWidth > e.clientWidth + 1 || (e.tagName === 'H2' && e.scrollHeight > e.clientHeight + 1)).map(e => e.textContent.trim());
  const line = h2 ? parseFloat(getComputedStyle(h2).lineHeight) : 0;
  const head = q('.main-head'), name = q('.main-head .main-open'), homeChip = q('.main-head .rmt-chip'), go = q('.main-head .main-go'), held = q('.main-head .rmt-held');
  const at = e => { if (!e) return ''; const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit ? (hit.closest('.rmt-pop') ? 'menu' : hit.closest('.rmt-chip') ? 'chip' : hit.className || hit.tagName) : ''; };
  return {
    text: document.body.innerText, cut, overflow: document.documentElement.scrollWidth > innerWidth,
    sheet: h2 ? { bar: box(q('.sheet-bar')), h2: box(h2), lines: Math.round(h2.getBoundingClientRect().height / line), chip: box(chip), close: box(close),
      beside: Boolean(chip && h2.nextElementSibling === chip && chip.parentElement.matches('.sheet-title')), label: shown(q('.sheet .rmt-clabel')), cname: shown(q('.sheet .rmt-cname')),
      reach: chip ? reach(chip) : 0, title: h2.textContent, groups: document.querySelectorAll('.sheet-title').length, chips: document.querySelectorAll('.sheet .rmt-chip').length,
      atChip: at(chip), atTitle: at(h2), atItem: at(q('.rmt-pop .rmt-item')), atRow: at(q('.rmt-row .rmt-pill')), font: getComputedStyle(h2).fontFamily } : null,
    home: head ? { head: box(head), name: box(name), chip: box(homeChip), go: box(go), held: box(held), label: shown(q('.main-head .rmt-clabel')), goReach: go ? reach(go) : 0,
      chipReach: homeChip ? reach(homeChip) : 0, nameReach: name ? reach(name) : 0 } : null,
    fonts: { chip: (q('.rmt-chip .rmt-cname') && getComputedStyle(q('.rmt-chip .rmt-cname')).fontFamily) || '', body: getComputedStyle(document.body).fontFamily },
  };
})()`;

const near = (a, b, px) => Math.abs(a - b) <= px;
const mid = r => r.top + r.height / 2;

// The bar on an orb's sheet: the title on at most two lines, the chip right beside it and inside the bar, Close clear of it.
function checkSheet(kit, file, s, o) {
  if (!s) return kit.fail(`${file}: no sheet is open.`);
  if (!near(s.bar.height, BAR_PX, 0.5)) kit.fail(`${file}: the bar is ${s.bar.height} px tall, not ${BAR_PX}.`);
  if (s.lines > 2) kit.fail(`${file}: the title takes ${s.lines} lines.`);
  if (o.lines && s.lines !== o.lines) kit.fail(`${file}: the title takes ${s.lines} lines, not ${o.lines}.`);
  if (!o.chip) {
    if (s.groups || s.chips) kit.fail(`${file}: a teammate's sheet has a title group or a chip.`);
    return undefined;
  }
  if (!s.beside || s.chips !== 1) return kit.fail(`${file}: the chip is not right after the title in the bar (${s.chips} chips).`);
  if (s.chip.top < s.bar.top - 0.5 || s.chip.bottom > s.bar.bottom + 0.5) kit.fail(`${file}: the chip runs outside the bar.`);
  if (s.chip.left < s.h2.right + 7.5) kit.fail(`${file}: the chip is drawn over the title.`);
  if (s.chip.right > s.close.left - 11.5) kit.fail(`${file}: the chip is drawn over Close.`);
  if (s.reach < TAP_MIN_PX - 0.5) kit.fail(`${file}: the chip is ${Math.round(s.reach)} px to press.`);
  if (s.label !== o.label) kit.fail(`${file}: the chip's word ${s.label ? 'shows' : 'is hidden'} at this width.`);
  if (s.cname !== o.cname) kit.fail(`${file}: the chip's model name ${s.cname ? 'shows' : 'is hidden'} at this width.`);
  if (!/Georgia/.test(s.font)) kit.fail(`${file}: the title is in ${s.font}.`);
  return undefined;
}

// The home's head: the chip beside the name (or under it when the row cannot hold both), Open on the name's row, no overlap.
function checkHome(kit, file, h, o) {
  if (!h || !h.chip) return kit.fail(`${file}: the home has no head with the chip.`);
  const sameRow = near(mid(h.chip), mid(h.name), 4);
  if (o.sameRow && !sameRow) kit.fail(`${file}: the chip is not on the name's row.`);
  if (!sameRow && h.chip.top < h.name.bottom - 1) kit.fail(`${file}: the chip is neither beside the name nor under it.`);
  if (!near(mid(h.go), mid(h.name), 3)) kit.fail(`${file}: Open is not on the name's row.`);
  if (sameRow && h.chip.left < h.name.right + 7.5) kit.fail(`${file}: the chip is drawn over the name.`);
  if (sameRow && h.chip.right > h.go.left - 3.5) kit.fail(`${file}: the chip is drawn over Open.`);
  if (h.go.right > h.head.right + 0.5 || h.chip.right > h.head.right + 0.5) kit.fail(`${file}: the head runs past the card.`);
  if (h.label !== o.label) kit.fail(`${file}: the word Model ${h.label ? 'shows' : 'is hidden'} at this width.`);
  [['Open', h.goReach], ['the chip', h.chipReach], ['the name', h.nameReach]].forEach(([what, px]) => { if (px < TAP_MIN_PX - 0.5) kit.fail(`${file}: ${what} is ${Math.round(px)} px to press.`); });
  if (o.held) {
    if (!h.held) return kit.fail(`${file}: the held switch's line is missing.`);
    if (h.held.top < Math.max(h.chip.bottom, h.name.bottom) - 0.5) kit.fail(`${file}: the held line is not under the row.`);
    if (!near(h.held.left, h.head.left, 4)) kit.fail(`${file}: the held line does not start at the card's edge.`);
  } else if (h.held) kit.fail(`${file}: a held line shows with nothing held.`);
  return undefined;
}

async function shoot(kit, page, file, words, check) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(MEASURE);
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (seen.overflow) kit.fail(`${file}: the page is wider than the window.`);
  if (seen.cut.length) kit.fail(`${file}: words are cut off: ${seen.cut.join(' | ')}.`);
  if (NO_COPY.test(seen.text)) kit.fail(`${file}: the copy has an em dash or an exclamation mark.`);
  if (seen.fonts.chip && !/Georgia/.test(seen.fonts.chip)) kit.fail(`${file}: the chip's model name is in ${seen.fonts.chip}, not Georgia.`);
  words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the page does not say ${JSON.stringify(w)}.`); });
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  if (check) check(seen);
  return { file, width: shot.width, height: shot.height, seen: { cut: seen.cut, sheet: seen.sheet, home: seen.home } };
}

const click = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`;
async function press(page, sel, after) {
  if (!await page.js(click(sel))) throw new Error(`Nothing to press at ${sel}.`);
  if (after) await page.until(after, 15000);
}
// An orb's tile by the title its sheet opens with.
const openOrb = name => `(() => { const s = window.__pzOrbs || []; const i = s.indexOf(${JSON.stringify(name)}); const e = document.querySelector('[data-act="orb"][data-orb="' + i + '"]'); if (!e) return false; e.click(); return true; })()`;
const online = "document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('canvas[data-drop]').length === 3";
const titled = name => `(document.querySelector('#sheet-h') || {}).textContent === ${JSON.stringify(name)}`;
const shut = "!document.querySelector('.sheet')";

async function sheets(kit, page, w) {
  const own = { label: w > WORD_PX, cname: w > NAME_PX, chip: true };
  const shots = [];
  await page.js(`window.__pzOrbs = ${JSON.stringify(state(Date.now()).orbs.map(o => o.name))}; true`);
  for (const [name, file, lines, words] of [['Calendar', 'sheet-short', 1, ['Calendar', 'Opus', 'Sam Max', 'Close']], ['Estimates: room quantities', 'sheet-long', 2, ['Estimates: room quantities', 'Fable', 'Sam Max', 'Stop']]]) {
    if (!await page.js(openOrb(name))) throw new Error(`No tile opens ${name}.`);
    await page.until(`${titled(name)} && /Sam Max/.test((document.querySelector('[data-act="rm-tool-account"]') || {}).textContent || '')`, 15000);
    shots.push(await shoot(kit, page, `pzh-${w}-${file}.png`, w > NAME_PX ? words : words.filter(x => !/^(Opus|Fable)$/.test(x)), s => checkSheet(kit, `pzh-${w}-${file}.png`, s.sheet, { ...own, lines })));
    if (file === 'sheet-long') {
      await press(page, '.sheet .rmt-chip', "!!document.querySelector('.rmt-pop .rmt-item')");
      shots.push(await shoot(kit, page, `pzh-${w}-menu.png`, ['Claude', 'Claude Fable 5.2', 'On this computer'], s => {
        const f = `pzh-${w}-menu.png`, at = s.sheet || {};
        checkSheet(kit, f, s.sheet, { ...own, lines });
        if (at.atChip !== 'chip') kit.fail(`${f}: the chip is not lit over the dimming (${at.atChip} is on top of it).`);
        if (at.atItem !== 'menu') kit.fail(`${f}: something is drawn over the menu (${at.atItem}).`);
        if (at.atRow !== 'menu') kit.fail(`${f}: the menu does not open over the row (${at.atRow} shows there).`);
        if (!/rmt-scrim/.test(at.atTitle)) kit.fail(`${f}: the title is not under the dimming (${at.atTitle}).`);
      }));
      await press(page, '.sheet .rmt-chip', "!document.querySelector('.rmt-pop')");
    }
    await press(page, '.sheet-bar [data-act="close"]', shut);
  }
  await press(page, '.main-head .main-open', `${titled('Main orb')} && /Restomo/.test((document.querySelector('[data-act="rm-tool-space"]') || {}).textContent || '')`);
  shots.push(await shoot(kit, page, `pzh-${w}-main.png`, ['Main orb', 'Restomo', 'Stop', ...(w > NAME_PX ? ['Opus'] : []), ...(w > WORD_PX ? ['Model'] : [])],
    s => checkSheet(kit, `pzh-${w}-main.png`, s.sheet, { label: w > WORD_PX, cname: w > NAME_PX, chip: true, lines: 1 })));
  await press(page, '.sheet-bar [data-act="close"]', shut);
  if (!await page.js(openOrb('Owner report'))) throw new Error('No tile opens Owner report.');
  await page.until(`${titled('Owner report')} && !!document.querySelector('[data-act="rm-tool-suggest"]')`, 15000);
  shots.push(await shoot(kit, page, `pzh-${w}-theirs.png`, ['Owner report', 'Suggest', 'Start my own', 'Close'], s => checkSheet(kit, `pzh-${w}-theirs.png`, s.sheet, { chip: false, lines: 1 })));
  await press(page, '.sheet-bar [data-act="close"]', shut);
  return shots;
}

async function width(kit, how, w) {
  how.mainHeld = false;
  const page = await kit.open({ path: '/phone', width: w, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`${online} && /Opus/.test((document.querySelector('.main-head .rmt-cname') || {}).textContent || '')`, 20000);
  const home = { label: w > HOME_WORD_PX, sameRow: w >= 390 };   // Model and a short name fit beside the name from 390 px
  const shots = [await shoot(kit, page, `pzh-${w}-home.png`, ['Main orb', 'Opus', 'Open', ...(home.label ? ['Model'] : [])], s => checkHome(kit, `pzh-${w}-home.png`, s.home, home))];
  shots.push(...await sheets(kit, page, w));
  await page.js('window.scrollTo(0, 0); true');
  await press(page, '.main-head [data-act="rm-model-open"]', "!!document.querySelector('[data-part=\"menu\"] .rmt-float .rmt-item')");
  await press(page, '.rmt-float [data-model="fable"]', "/Switching to|Fable/.test((document.querySelector('.main-head .rmt-chip') || {}).textContent || '') && !!document.querySelector('.main-head .rmt-held')");
  await page.js("window.scrollTo(0, document.querySelector('.main-head').getBoundingClientRect().top + scrollY - 260); true");
  shots.push(await shoot(kit, page, `pzh-${w}-home-held.png`, ['Main orb', 'Fable', 'Switches to Fable when this turn ends.'], s => checkHome(kit, `pzh-${w}-home-held.png`, s.home, { ...home, sameRow: false, held: true })));
  page.close();
  return shots;
}

// Two panes: the sheet docked on the right, its chip's words as on a phone as wide as the pane.
async function docked(kit, how, size) {
  how.mainHeld = false;
  const w = size.width, phone = w - PANE_PX + 32;
  const page = await kit.open({ path: '/phone', width: w, height: size.height, background: '#0a0f0e' });
  await page.until(`${online} && document.getElementById('app').dataset.layout === 'wide' && /Opus/.test((document.querySelector('.main-head .rmt-cname') || {}).textContent || '')`, 20000);
  await page.js(`window.__pzOrbs = ${JSON.stringify(state(Date.now()).orbs.map(o => o.name))}; true`);
  const name = 'Estimates: room quantities', shots = [];
  if (!await page.js(openOrb(name))) throw new Error(`No tile opens ${name}.`);
  await page.until(`${titled(name)} && /Sam Max/.test((document.querySelector('[data-act="rm-tool-account"]') || {}).textContent || '')`, 15000);
  shots.push(await shoot(kit, page, `pzh-${w}-docked-long.png`, [name, 'Fable', 'Sam Max', 'Stop'],
    s => checkSheet(kit, `pzh-${w}-docked-long.png`, s.sheet, { label: phone > WORD_PX, cname: phone > NAME_PX, chip: true })));
  await press(page, '.sheet-bar [data-act="close"]', shut);
  await press(page, '.main-head .main-open', `${titled('Main orb')} && /Restomo/.test((document.querySelector('[data-act="rm-tool-space"]') || {}).textContent || '')`);
  shots.push(await shoot(kit, page, `pzh-${w}-docked-main.png`, ['Main orb', 'Opus', 'Restomo', 'Stop', ...(phone > WORD_PX ? ['Model'] : [])],
    s => checkSheet(kit, `pzh-${w}-docked-main.png`, s.sheet, { label: phone > WORD_PX, cname: phone > NAME_PX, chip: true, lines: 1 })));
  page.close();
  return shots;
}

module.exports = async function pzHeader(kit) {
  const how = {};
  routes(kit, how);
  const shots = [];
  for (const w of WIDTHS) shots.push(...await width(kit, how, w));
  for (const size of DOCKED) shots.push(...await docked(kit, how, size));
  kit.write('pz-header.json', { widths: WIDTHS, docked: DOCKED, height: HEIGHT, scale: kit.scale, shots });
  return { shots: shots.map(s => s.file) };
};
