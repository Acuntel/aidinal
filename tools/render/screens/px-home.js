'use strict';
// PX decisions 2 and 3 on the phone, rendered hidden (see tools/render/harness.js) in the real phone page with the
// remote, at an iPhone's 390 by 844, and once two panes wide:
//   pxa-home.png         the home: each own orb's model under its name in the orbs row (Brady's orb has none), Needs
//                        you with its most relevant line, Brady's suggestion, then See 2 more, and the main orb's chip
//                        right beside its name (PZ decision 17)
//   pxa-needs-page.png   See more pressed: the full Needs you page, every line with its buttons, in the sheet frame
//   pxa-main-menu.png    the main orb's chip pressed: its menu over the home, its name at its head, the local models
//                        dimmed with the computer's reason
//   pxa-main-switching.png  Fable picked mid-turn: the chip says Switching to Fable, with the held switch's line
//   pxa-row-menu.png     an orb's model in the row pressed: the same menu over the home, the sheet still closed
//   pxa-orb-sheet.png    that orb's sheet: the chip beside its name in the bar (PZ decision 16), then the account pill,
//                        Stop and More
//   pxa-home-wide.png    1024 by 768, two panes: the orbs as a list down the left, each own orb's model under its name
// Every press goes through the page's own code to routes answered here with made-up data. Nothing listens on the
// phone port, no phone is paired and no model is called. Every name and number is made up.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const WIDE = Object.freeze({ width: 1024, height: 768 });
const SETTLE_MS = 700;
const TAP_MIN_PX = 44;        // the least a control is tall to press, its touch area counted
const MINUTE = 60 * 1000;
const NO_COPY = /\u2014|!/;
const MODELS = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;

const sats = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });
function state(now) {
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models: MODELS, colors: { brady: '#e3a6ff' }, mockable: new Set(['l2']),
    own: [
      { id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
        doing: 'Reading the room sizes', sats: sats(1, 0, 1, 1), at: now - MINUTE, feed: FEED.HISTORY },
      { id: 'o2', name: 'Calendar: sync button', model: { id: 'opus', name: 'Opus 5.6' }, color: PALETTE[1], number: 1, workspace: 'restomo', state: 'done', at: now - 3 * MINUTE },
      { id: 'o3', name: 'Price book: import', model: { id: 'coder', name: 'Qwen Coder' }, color: PALETTE[2], number: 1, workspace: 'restomo', state: 'question', waiting: 'question', at: now - 2 * MINUTE },
    ],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' }, color: PALETTE[4], number: 1,
      step: { n: 2, of: 6 }, sats: sats(2, 1, 0, 0), at: now - MINUTE }],
    lines: [
      { id: 'l1', kind: 'question', orb: 'o3', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which price column is the list price?', options: [], buttons: ['answer'], data: {}, at: now - 2 * MINUTE },
      { id: 'l2', kind: 'finished', orb: 'o2', orbName: 'Calendar: sync button', text: 'Calendar is done.', detail: '', options: [], buttons: ['open-mock'], data: {}, at: now - 30000 },
      { id: 'l3', kind: 'suggestion', orb: 'o1', orbName: 'Estimates: room quantities', from: 'Brady', fromColor: '#e3a6ff', text: 'Put overhead and profit above tax.',
        detail: 'Put overhead and profit above tax.', options: [], buttons: ['yes', 'no', 'reword'], data: {}, at: now - MINUTE },
    ],
    hub: { busy: true, chat: [{ id: 1, who: 'person', text: 'How far is the estimate?', at: now - 5 * MINUTE }, { id: 2, who: 'main', text: 'It is on step 3 of 7.', at: now - 5 * MINUTE + 4000 }] },
  });
}

const byId = id => MODELS.find(m => m.id === id);
const item = (id, on, say = '') => { const m = byId(id); return { id, name: m.name, short: m.name, full: m.full, kind: m.kind, color: m.color.toLowerCase(), on, say }; };
const LOCAL_NO = 'The main orb runs on Claude models only.';
const menuFor = (current, main, held) => ({ current, items: [item('fable', true), item('opus', true), item('sonnet', false, 'No account on this computer has Sonnet left now.'),
  ...['qwen27', 'coder'].map(id => item(id, !main, main ? LOCAL_NO : ''))],
  ...(held ? { pending: 'fable', held: 'turn', heldSay: 'Switches to Fable when this turn ends.' } : {}) });

function routes(kit, how) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', items: [], earlier: [] }));
  for (const orb of ['o1', 'o2', 'o3']) kit.route(`GET /api/phone/orb/${orb}/feed`, () => ({ v: 1, orb, items: orb === 'o1' ? FEED.HISTORY : [], earlier: [] }));
  for (const orb of ['o1', 'o2', 'o3', 'main']) kit.route(`GET /api/phone/orb/${orb}/term`, () => ({ status: 200, type: 'text/event-stream', body: 'retry: 600000\n\n' }));
  kit.route('GET /api/phone/orb/main/model', () => menuFor('opus', true, how.mainHeld === true));
  kit.route('POST /api/phone/orb/main/model', () => { how.mainHeld = true; return { status: 200, body: { ok: true, did: 'held', say: 'Switches to Fable when this turn ends.' } }; });
  kit.route('GET /api/phone/orb/o1/model', () => menuFor('fable', false, false));
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: 'sam-max', items: [{ id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
    usage: { account: { id: 'sam-max' }, week: { used: 0.38 } } }));
  kit.route('GET /api/phone/models', () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    memory: { used: 0, total: 0 }, items: [], accounts: [] }));
}

// Runs in the page: what it says, words cut off, overflow, controls too small to press, the fonts in use.
const MEASURE = `(() => {
  const text = document.body.innerText, shown = e => e.offsetParent !== null;
  const cut = [...document.querySelectorAll('.line-text, .line-detail, .btn, .see-more, .rmt-clabel, .rmt-isay, .rmt-forsay, .rmc-bad, .rmt-held, .sheet-bar h2')].filter(shown)
    .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
  const reach = e => { const r = e.getBoundingClientRect(), b = getComputedStyle(e, '::before'); const pad = b.content !== 'none' ? -parseFloat(b.top) - parseFloat(b.bottom) : 0; return r.height + Math.max(0, pad); };
  const small = [...document.querySelectorAll('.rmt-chip, .orb-model, .see-more, .rmt-item, .rmt-pill, .rmt-btn')].filter(shown).filter(e => reach(e) < ${TAP_MIN_PX} - 0.5)
    .map(e => (e.textContent.trim() || e.dataset.act) + ' ' + Math.round(reach(e)));
  const font = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : ''; };
  return { text, cut, small, overflow: document.documentElement.scrollWidth > innerWidth,
    fonts: { chip: font('.rmt-cname'), row: font('.orb-model'), label: font('.rmt-clabel'), page: font('.sheet-bar h2'), body: getComputedStyle(document.body).fontFamily } };
})()`;

async function shoot(kit, page, file, words, never = []) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(MEASURE);
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (seen.overflow) kit.fail(`${file}: the page is wider than the window.`);
  if (seen.cut.length) kit.fail(`${file}: words are cut off: ${seen.cut.join(' | ')}.`);
  if (seen.small.length) kit.fail(`${file}: these controls are under ${TAP_MIN_PX} px to press: ${seen.small.join(' | ')}.`);
  if (NO_COPY.test(seen.text)) kit.fail(`${file}: the copy has an em dash or an exclamation mark.`);
  if (seen.fonts.chip && !/Georgia/.test(seen.fonts.chip)) kit.fail(`${file}: the chip's model name is in ${seen.fonts.chip}, not Georgia.`);
  if (seen.fonts.row && (/Consolas/.test(seen.fonts.row) || !/Segoe UI/.test(seen.fonts.row))) kit.fail(`${file}: the row's model is in ${seen.fonts.row}.`);
  words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the page does not say ${JSON.stringify(w)}.`); });
  never.forEach(w => { if (seen.text.includes(w)) kit.fail(`${file}: the page says ${JSON.stringify(w)}, which it should not here.`); });
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file, width: shot.width, height: shot.height, seen: { cut: seen.cut, small: seen.small, fonts: seen.fonts } };
}

const click = sel => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`;
async function press(page, sel, after) {
  if (!await page.js(click(sel))) throw new Error(`Nothing to press at ${sel}.`);
  if (after) await page.until(after, 15000);
}
const online = "document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('canvas[data-drop]').length === 4";
const ROW = "[...document.querySelectorAll('.orb-model')].map(b => b.dataset.orb).join(' ')";

async function home(kit, how) {
  const page = await kit.open({ path: '/phone', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until(`${online} && /Opus/.test((document.querySelector('.main-model .rmt-cname') || {}).textContent || '')`, 20000);
  const shots = [await shoot(kit, page, 'pxa-home.png', ['Needs you', 'From Brady', 'Put overhead and profit above tax.', 'See 2 more', 'Fable', 'Opus', 'Qwen Coder', 'Main orb', 'Model'],
    ['Which price column is the list price?', 'The mock is ready to open.'])];
  const row = await page.js(ROW);
  if (row !== 'o1 o2 o3') kit.fail(`pxa-home.png: the models in the row are for ${JSON.stringify(row)}, not your three orbs (never Brady's).`);
  await press(page, '[data-act="needs-more"]', "document.querySelectorAll('.sheet.is-needs .line').length === 3");
  shots.push(await shoot(kit, page, 'pxa-needs-page.png', ['Needs you', 'Close', 'From Brady', 'Calendar: sync button', 'The mock is ready to open.', 'Open mock', 'Price book: import',
    'Which price column is the list price?', 'Answer']));
  await press(page, '.sheet.is-needs [data-act="close"]', "!document.querySelector('.sheet')");
  await press(page, '.main-model [data-act="rm-model-open"]', "!!document.querySelector('[data-part=\"menu\"] .rmt-float .rmt-item')");
  shots.push(await shoot(kit, page, 'pxa-main-menu.png', ['Main orb', 'A switch keeps the same chat.', 'Claude', 'Claude Opus 5.6', 'On this computer', LOCAL_NO]));
  await press(page, '.rmt-float [data-model="fable"]', "/Switching to/.test((document.querySelector('.main-model .rmt-chip') || {}).textContent || '')");
  await page.js("window.scrollTo(0, document.querySelector('.main-head').getBoundingClientRect().top + scrollY - 260); true");
  shots.push(await shoot(kit, page, 'pxa-main-switching.png', ['Switching to', 'Fable', 'Switches to Fable when this turn ends.']));
  await page.js('window.scrollTo(0, 0); true');
  await press(page, '.orb-model[data-orb="o1"]', "!!document.querySelector('[data-part=\"menu\"] .rmt-float .rmt-item')");
  shots.push(await shoot(kit, page, 'pxa-row-menu.png', ['Estimates: room quantities', 'A switch keeps the same chat.', 'Claude Fable 5.2', 'On this computer']));
  if (await page.js("Boolean(document.querySelector('.sheet'))")) kit.fail('pxa-row-menu.png: the orb\'s sheet opened.');
  await press(page, '.rmc-scrim', "!document.querySelector('.rmt-float')");
  await press(page, '[data-act="orb"][data-orb="0"]', "!!document.querySelector('.sheet .sheet-title .rmt-cname') && !!document.querySelector('.sheet .rmt-row')");
  await page.until("/Sam Max/.test((document.querySelector('.sheet [data-act=\"rm-tool-account\"]') || {}).textContent || '')", 15000);
  shots.push(await shoot(kit, page, 'pxa-orb-sheet.png', ['Estimates: room quantities', 'Fable', 'Sam Max', 'Stop', 'Close']));
  const beside = await page.js("(() => { const h = document.querySelector('.sheet-title > h2'), chip = document.querySelector('.sheet .rmt-chip'), next = document.querySelector('.sheet-bar').nextElementSibling; return Boolean(h && chip && h.nextElementSibling === chip && next && next.matches('.rmt') && !next.querySelector('.rmt-chip')); })()");
  if (!beside) kit.fail('pxa-orb-sheet.png: the chip is not right beside the orb\'s name in the bar, with the row first under the bar.');
  page.close();
  return shots;
}

async function wide(kit) {
  const page = await kit.open({ path: '/phone', width: WIDE.width, height: WIDE.height, background: '#0a0f0e' });
  await page.until(`${online} && document.getElementById('app').dataset.layout === 'wide' && /Opus/.test((document.querySelector('.main-model .rmt-cname') || {}).textContent || '')`, 20000);
  const shot = await shoot(kit, page, 'pxa-home-wide.png', ['Fable', 'Opus', 'Qwen Coder', 'See 2 more', 'Main orb']);
  const under = await page.js("[...document.querySelectorAll('.orb')].filter(o => o.querySelector('.orb-model')).every(o => o.querySelector('.orb-model').getBoundingClientRect().top >= o.querySelector('.name').getBoundingClientRect().bottom - 1)");
  if (!under) kit.fail('pxa-home-wide.png: an orb\'s model is not under its name in the list.');
  page.close();
  return [shot];
}

module.exports = async function pxHome(kit) {
  const how = {};
  routes(kit, how);
  const shots = await home(kit, how);
  how.mainHeld = false;   // the wide home starts again from the main orb on Opus
  shots.push(...await wide(kit));
  kit.write('px-home.json', { phone: PHONE, wide: WIDE, scale: kit.scale, shots });
  return { shots: shots.map(s => s.file) };
};
