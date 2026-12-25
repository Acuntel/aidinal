'use strict';
// The remote's navigation (web/phone-nav.js) on the phone page, rendered hidden (see tools/render/harness.js):
//   remote-home.png        390 by 844 with four orbs: the head's round Settings button beside the space switch, and the
//                          New tile, a hollow ring with a plus, leading the orbs row, so it is on screen however many
//                          orbs are open
//   remote-empty.png       390 by 844 with no orb open: the empty line and its Start a new orb button
//   remote-settings-narrow.png  390 by 844: Settings open full screen on Devices, its groups in a row
//   remote-wide-home.png   1024 by 768: two panes, the orbs as a list, Needs you, and the main orb's Plain docked right,
//                          its message bar spanning the right pane at its foot (PY decision 8)
//   remote-wide-orb.png    1024 by 768: an orb's sheet docked on the right, the main orb a card on the left
//   remote-wide-settings.png  1440 by 900: Settings open on the right pane at Preferences
//   remote-wide-new.png    1024 by 768: New orb docked on the right, its models in their colours
//   remote-ipad-orb.png    810 by 1000 (an iPad upright): an orb docked in the narrow right pane, its chip, account
//                          pill, Stop and More side by side with nothing drawn over another
// The page is phone.html as it ships (with web/phone-compose.js added through tools/render/phone-with-compose.js until
// phone.html carries it, TD), with the navigation, Settings, Context, New orb, the orb tools and helpers. Every
// fact here is made up: the state is lib/phone-state.js phoneState of made-up orbs, and the views are made-up answers of
// the remote's routes.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-state');
const { PALETTE } = require('../../../lib/orb-identity.js');
const FEED = require('../feed-sample');
const TERM = require('../term-sample');
const { openWithCompose } = require('../phone-with-compose');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const TABLET = Object.freeze({ width: 1024, height: 768 });
const DESK = Object.freeze({ width: 1440, height: 900 });
const IPAD = Object.freeze({ width: 810, height: 1000 });   // an iPad held upright (its width; this PC's screen caps the height)
const SETTLE_MS = 700;
const MINUTE = 60 * 1000;
const WIDE = Object.freeze({ min: 360, max: 420 });     // the left pane (D9)
const NEVER = /\bis working\b|\bis not working\b|\bIt is done\b|\bWorking\.|\bFinished\b|—/;

const sats = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });
const models = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;

function boardState(now, how) {
  const own = [
    { id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
      doing: 'Reading the room sizes', sats: sats(1, 0, 1, 1), at: now - MINUTE, feed: FEED.HISTORY },
    { id: 'o2', name: 'Calendar: sync button', model: { id: 'opus', name: 'Opus' }, color: PALETTE[1], number: 1, workspace: 'restomo', state: 'done', at: now - 3 * MINUTE },
    { id: 'o3', name: 'Price book: import', model: { id: 'qwen27', name: 'Qwen Coder' }, color: PALETTE[2], number: 1, workspace: 'restomo', state: 'question', waiting: 'question',
      question: 'Which price column is the list price?', at: now - 2 * MINUTE },
  ];
  const brady = { id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' },
    color: PALETTE[4], number: 1, step: { n: 2, of: 6 }, sats: sats(2, 1, 0, 0), at: now - MINUTE, doing: 'Writing the owner report' };
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models: models(), own: how.empty ? [] : own, peers: how.empty || how.mineOnly ? [] : [brady], colors: { brady: '#e3a6ff' },
    lines: [
      { id: 'l1', kind: 'question', orb: 'o3', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which price column is the list price?',
        options: [], buttons: ['answer'], data: {}, at: now - 2 * MINUTE },
      { id: 'l3', kind: 'suggestion', orb: 'o1', orbName: 'Estimates: room quantities', from: 'Brady', fromColor: '#e3a6ff', text: 'Put overhead and profit above tax.',
        detail: 'Put overhead and profit above tax.', options: [], buttons: ['yes', 'no', 'reword'], data: {}, at: now - MINUTE },
    ],
    mockable: new Set(), hub: { busy: true, chat: [{ id: 1, who: 'person', text: 'Is Brady on the room scan?', at: now - 5 * MINUTE, queued: false }] },
  });
}

const GROUPS = [['account', 'Account'], ['preferences', 'Preferences'], ['devices', 'Devices'], ['workspace', 'Workspace'], ['context', 'Context']]
  .map(([id, title]) => ({ id, title, say: '' }));
const row = (key, label, kind, value, more = {}) => ({ key, label, kind, value, remote: 'yes', ...more });
const SECTIONS = Object.freeze({
  account: [
    { id: 'who', title: 'Who you are', rows: [row('person', 'You are', 'choice', 'sam', { remote: 'read', options: [{ value: 'sam', label: 'Sam' }, { value: 'brady', label: 'Brady' }],
      why: 'Who you are changes at the computer.' }), row('accounts.switchAutomatically', 'Switch accounts by itself', 'toggle', false, { only: [false] })] },
    { id: 'signins', title: 'Sign-ins', rows: [row('accounts.slot.a_1', 'Max plan, yours', 'shown', 'Opus 41 percent, Fable 12 percent this week', { remote: 'read' }),
      row('accounts.slot.a_2', 'Pro plan, from Brady', 'shown', 'Opus 8 percent this week', { remote: 'read' })] },
  ],
  preferences: [
    { id: 'look', title: 'Look', rows: [row('look.jiggle', 'Jiggle', 'slider', 0.65, { min: 0, max: 1, step: 0.05 })] },
    { id: 'orbs', title: 'New orbs', say: 'These take effect the next time an orb starts.', rows: [row('workdir', 'Work folder', 'text', '~\\Claude', { remote: 'read', why: 'Folders are picked at the computer.' }),
      row('orb.userSettings', 'Use your own Claude Code settings', 'toggle', true), row('orb.hookNotices', 'Show hook notices', 'toggle', false), row('orb.todoTools', 'Todo tools', 'toggle', true)] },
    { id: 'live', title: 'Computer use', rows: [row('live.enabled', 'Show the Live panel while an orb drives the screen', 'toggle', true, { only: [true] }),
      row('live.corner', 'Corner', 'choice', 'bottom-right', { options: [{ value: 'bottom-right', label: 'Bottom right' }, { value: 'top-right', label: 'Top right' }] })] },
  ],
  devices: [
    { id: 'computer', title: 'This computer', rows: [row('devices.computer.name', 'Name', 'shown', 'Sam\'s desk', { remote: 'read' }), row('devices.computer.dictation', 'Dictation', 'shown', 'LocalFlow', { remote: 'read' })] },
    { id: 'phone', title: 'Your devices', rows: [row('phone.enabled', 'Phone access', 'toggle', true, { only: [false] }), row('phone.remove.d1', 'iPhone', 'shown', 'This device', { remote: 'read' }),
      row('phone.remove.d2', 'iPad', 'shown', 'Last seen 2 hours ago', { remote: 'read' }), row('phone.pair', 'Pair this device', 'button', 'Make a code', { remote: 'computer', why: 'Pairing a new device happens at the computer.' })] },
  ],
});
const settingsView = group => ({ v: 1, groups: GROUPS, group, sections: SECTIONS[group] || [], at: 1 });
const spaces = [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }];
const item = (m, word) => ({ id: m.id, name: m.name, short: m.name, color: m.color, kind: m.kind, goodAt: m.goodAt || '', cost: m.cost || '', size: m.size || 0,
  connected: word !== 'download', why: '', download: word === 'download', pulling: false, ...(m.kind === 'local' ? { inMemory: false } : {}) });
const modelsView = () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces, memory: { used: 18, total: 32 },
  items: models().slice(0, 5).map((m, i) => item(m, i === 4 ? 'download' : '')), accounts: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', ready: true, say: '' }] });
const menu = current => ({ current, items: models().filter(m => m.kind === 'claude').slice(0, 4).map(m => ({ id: m.id, name: m.name, short: m.name, color: m.color, kind: m.kind, on: true, say: '' })) });
const accounts = () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }], usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } });

function routes(kit, how) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const page = file('phone.html');
  kit.route('GET /phone', () => page);
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => boardState(Date.now(), how));
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: FEED.HISTORY, earlier: [] }));
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', items: FEED.HISTORY.slice(-6), earlier: [{ who: 'you', text: 'Is Brady on the room scan?' }] }));
  kit.route('GET /api/phone/orb/o1/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.SUB) }));
  kit.route('GET /api/phone/orb/main/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.MAIN_BUSY) }));
  kit.route('GET /api/phone/settings', url => settingsView(new URL(url, 'http://x').searchParams.get('group') || 'account'));
  kit.route('GET /api/phone/models', () => modelsView());
  kit.route('GET /api/phone/orb/o1/model', () => menu('fable'));
  kit.route('GET /api/phone/orb/main/model', () => menu('opus'));
  kit.route('GET /api/phone/orb/o1/account', () => accounts());
}

const modeIs = "document.getElementById('app').dataset.mode === 'online'";

// Runs in the page: overflow, what it says, the panes' boxes, the Settings button's size and the fonts.
const MEASURE = `(() => {
  const box = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const shown = sel => { const e = document.querySelector(sel); return Boolean(e) && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; };
  const over = [...document.querySelectorAll('.rmt-row')].flatMap(row => { const k = [...row.children].filter(e => e.offsetParent);
    return k.slice(1).map((e, i) => [k[i], e]).filter(([a, b]) => a.getBoundingClientRect().right > b.getBoundingClientRect().left + 0.5).map(([a, b]) => a.dataset.act + ' over ' + b.dataset.act); })
    .concat([...document.querySelectorAll('.rmt-pill')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => 'the pill runs past its edge: ' + e.textContent));
  return { overflow: document.documentElement.scrollWidth > innerWidth, text: document.body.innerText, layout: document.getElementById('app').dataset.layout || '', over,
    gear: box('.rm-gear'), tile: box('.rm-new .rm-ring'), app: box('#app'), sheet: box('.sheet'), chat: box('[data-part="chat"]'), panel: shown('[data-part="chat"] .main-panel'),
    composer: shown('[data-part="composer"] .composer'), fonts: { title: getComputedStyle(document.querySelector('.title')).fontFamily, body: getComputedStyle(document.body).fontFamily } };
})()`;

async function shoot(kit, page, file, words) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(MEASURE);
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (seen.overflow) kit.fail(`${file}: the page is wider than the window.`);
  if (seen.over.length) kit.fail(`${file}: the orb's controls overlap: ${seen.over.join(' | ')}.`);
  if (NEVER.test(seen.text)) kit.fail(`${file}: the page says ${JSON.stringify((NEVER.exec(seen.text) || [''])[0])}.`);
  words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: the page does not say ${JSON.stringify(w)}.`); });
  if (!/Georgia/.test(seen.fonts.title) || !/Segoe UI/.test(seen.fonts.body)) kit.fail(`${file}: the fonts are ${JSON.stringify(seen.fonts)}.`);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  return { file, shot, seen };
}

async function open(kit, size, how) {
  const page = await openWithCompose(kit, { width: size.width, height: size.height, background: '#0a0f0e' });
  await page.until(`${modeIs} && ${how.empty ? "!!document.querySelector('.rm-start')" : "!!document.querySelector('.rm-new-orb')"}`);
  return page;
}

async function phoneShots(kit, how) {
  how.empty = false; how.mineOnly = false;   // four orbs: as many as a phone's width shows
  const page = await open(kit, PHONE, how);
  const home = await shoot(kit, page, 'remote-home.png', ['Updates', 'Restomo', 'New', 'Owner report', 'Needs you', 'Main orb']);
  if (!home.seen.gear || home.seen.gear.w !== 44 || home.seen.gear.h !== 44) kit.fail(`remote-home.png: the Settings button is ${JSON.stringify(home.seen.gear)}, not 44 by 44.`);
  if (!home.seen.tile || home.seen.tile.x < 0 || home.seen.tile.x + home.seen.tile.w > PHONE.width) kit.fail(`remote-home.png: the New tile is not on screen: ${JSON.stringify(home.seen.tile)}.`);
  if (home.seen.layout !== 'narrow') kit.fail(`remote-home.png: the layout is ${home.seen.layout}.`);
  await page.js(`document.querySelector('[data-act="rm-settings"]').click(); true`);
  await page.until("!!document.querySelector('.sheet .rs-row')");
  await page.js(`document.querySelector('[data-act="rm-set-group"][data-group="devices"]').click(); true`);
  await page.until("location.hash === '#settings/devices' && document.body.innerText.includes('Your devices')");
  const settings = await shoot(kit, page, 'remote-settings-narrow.png', ['Settings', 'Close', 'Account', 'Devices', 'Your devices', 'Phone access', 'Pairing a new device happens at the computer.']);
  page.close();
  how.empty = true;
  const bare = await open(kit, PHONE, how);
  const empty = await shoot(kit, bare, 'remote-empty.png', ['No orbs are open in this space.', 'Start a new orb']);
  bare.close();
  return [home, settings, empty];
}

// The panes do not overlap: the left one is 360 to 420 px of content, and the right one starts after it.
function judgePanes(kit, r, right) {
  const left = r.seen.app, pane = r.seen[right];
  if (r.seen.layout !== 'wide') kit.fail(`${r.file}: the layout is ${r.seen.layout}, not wide.`);
  if (!left || !pane) { kit.fail(`${r.file}: a pane is missing: ${JSON.stringify({ left, pane })}.`); return; }
  const content = left.w - 48;
  if (content < WIDE.min || content > WIDE.max) kit.fail(`${r.file}: the left pane's content is ${content} px wide.`);
  if (pane.x < left.x + left.w) kit.fail(`${r.file}: the right pane starts at ${pane.x}, inside the left one, which ends at ${left.x + left.w}.`);
}

// Runs in the page: the main orb's bar and its field against the right pane they sit in.
const BAR = `(() => { const at = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.top), Math.round(r.bottom)]; };
  return { pane: at('[data-part="chat"]'), bar: at('[data-part="composer"]'), field: at('[data-part="composer"] .msg-box'), panel: at('[data-part="chat"] .main-panel') }; })()`;

// The bar spans the pane inside its 1 px edge, at its foot, its field 8 px in, and the main orb's panel ends above it.
function judgeBar(kit, file, b) {
  const ok = b.pane && b.bar && b.field && b.panel && Math.abs(b.bar[0] - b.pane[0] - 1) <= 1 && Math.abs(b.pane[1] - b.bar[1] - 1) <= 1 && Math.abs(b.pane[3] - b.bar[3] - 1) <= 1
    && Math.abs(b.field[0] - b.bar[0] - 8) <= 1 && Math.abs(b.bar[1] - b.field[1] - 8) <= 1 && b.panel[3] <= b.bar[2] + 1;
  if (!ok) kit.fail(`${file}: the main orb's bar does not span the right pane at its foot, its field 8 px in: ${JSON.stringify(b)}.`);
}

async function wideShots(kit, how) {
  how.empty = false; how.mineOnly = false;
  const page = await open(kit, TABLET, how);
  await page.until("(() => { const p = document.querySelector('[data-part=\"chat\"] .plain'); return Boolean(p && p.textContent.trim()); })()");
  const home = await shoot(kit, page, 'remote-wide-home.png', ['Updates', 'Estimates', 'Owner report', 'Needs you', 'Main orb', 'Plain', 'Terminal', 'Message the main orb']);
  judgePanes(kit, home, 'chat');
  judgeBar(kit, home.file, await page.js(BAR));
  await page.js(`document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("(() => { const p = document.querySelector('.sheet .plain'); return location.hash === '#orb/o1' && Boolean(p && p.textContent.trim()); })()", 20000);
  const orb = await shoot(kit, page, 'remote-wide-orb.png', ['Estimates: room quantities', 'Close', 'Plain', 'Terminal', 'Message Estimates', 'Main orb']);
  judgePanes(kit, orb, 'sheet');
  if (orb.seen.panel || orb.seen.composer) kit.fail('remote-wide-orb.png: with a sheet docked, the main orb should be its card on the left, without its panel or box.');
  await page.js(`document.querySelector('[data-act="close"]').click(); true`);
  await page.js(`document.querySelector('[data-act="rm-new"]').click(); true`);
  await page.until("location.hash === '#new' && document.querySelectorAll('.sheet .rmn-item').length > 0");
  const fresh = await shoot(kit, page, 'remote-wide-new.png', ['New orb', 'Close', 'Claude', 'Joins', 'First message', 'Start']);
  judgePanes(kit, fresh, 'sheet');
  page.close();
  const desk = await open(kit, DESK, how);
  await desk.js(`document.querySelector('[data-act="rm-settings"]').click(); true`);
  await desk.until("!!document.querySelector('.sheet .rs-row')");
  await desk.js(`document.querySelector('[data-act="rm-set-group"][data-group="preferences"]').click(); true`);
  await desk.until("location.hash === '#settings/preferences' && document.body.innerText.includes('Jiggle')");
  const settings = await shoot(kit, desk, 'remote-wide-settings.png', ['Settings', 'Preferences', 'Jiggle', '0.65', 'Folders are picked at the computer.', 'Main orb']);
  judgePanes(kit, settings, 'sheet');
  desk.close();
  return [home, orb, fresh, settings, await ipadShot(kit, how)];
}

// An iPad held upright is two panes with a narrow right one: the orb's controls are measured by their own row's width.
async function ipadShot(kit, how) {
  const page = await open(kit, IPAD, how);
  await page.js(`document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("location.hash === '#orb/o1' && !!document.querySelector('.sheet [data-act=\"rm-tool-account\"] .rmt-aname') && !!document.querySelector('.sheet [data-act=\"rm-tool-stop\"]')", 20000);
  const r = await shoot(kit, page, 'remote-ipad-orb.png', ['Estimates: room quantities', 'Fable', 'Main', 'Stop', 'Close']);
  judgePanes(kit, r, 'sheet');
  page.close();
  return r;
}

module.exports = async function remoteWideScreen(kit) {
  const how = { empty: false, mineOnly: true };
  routes(kit, how);
  const shots = [...await phoneShots(kit, how), ...await wideShots(kit, how)];
  const summary = shots.map(r => ({ file: r.file, width: r.shot.width, height: r.shot.height, layout: r.seen.layout, gear: r.seen.gear, app: r.seen.app, sheet: r.seen.sheet, chat: r.seen.chat }));
  kit.write('remote-wide.json', { shots: summary });
  return { shots: summary };
};
