'use strict';
// Artifacts reaching the phone (PT decision 6), rendered hidden (see tools/render/harness.js):
//   pta-phone-needs.png   the Needs you page on the phone at 390 by 844 (PX decision 2: the home shows the most relevant
//                         line and See more, which opens it): a page an orb's answer gave ("made a page for you to
//                         review") and one only seen in the main orb's terminal ("shared a claude.ai page"), each with
//                         Open (a link to a new tab) and Done, and a finished line whose mock is a picture
//                         (Open picture, a new tab, not the sandboxed viewer)
//   pta-phone-orb.png     one of your own orbs tapped: its Plain with its answer and that answer's links as buttons,
//                         the claude.ai page among them
//   pta-hub-needs.png     the same lines in the main orb's Needs you on the computer: where each opens, Open with its
//                         opens-in-its-own-page mark (through the link door), Done, and Open picture
// Each view checks its words and links in the page. The phone's state is lib/phone-server.js phoneState and the orb's
// feed lib/phone-orbs.js phoneFeed, from made-up orbs and lines; the computer's lines are lib/hub-chat.js lineView.
// Nothing listens on the phone port, nothing is opened, no link is followed.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { phoneFeed } = require('../../../lib/phone-orbs');
const { lineFor } = require('../../../lib/artifact-links');
const needsLib = require('../../../lib/needs');
const hubChat = require('../../../lib/hub-chat');
const HT = require('../../../web/hub-term.js');
const SAMPLE = require('../hub-sample.js');
const MODELS = require('../model-shots.js');
const { PALETTE } = require('../../../lib/orb-identity.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const HUB_SIDE = 580;
const SETTLE_MS = 700;
const MINUTE = 60 * 1000;
const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const SHORT = 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM';
const SHOT = ['D:', 'work', 'calendar', 'sync-states.png'].join('/');

function lines(now) {
  return [
    { ...lineFor({ orb: 'o2', orbName: 'Calendar: sync button', link: PUBLIC, from: 'answer' }), id: 'a1', at: now - MINUTE },
    { ...lineFor({ orb: 'main', orbName: 'Main orb', link: SHORT }), id: 'a2', at: now - 2 * MINUTE },
    { id: 'f1', kind: 'finished', orb: 'o2', orbName: 'Calendar: sync button', text: 'Calendar is done.', detail: '', options: [], buttons: ['open-mock'], data: { mock: SHOT }, at: now - 3 * MINUTE },
  ];
}

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  const orb = (id, name, slot, st) => ({ id, name, model: { id: 'fable', name: 'Fable' }, color: PALETTE[slot], number: 1, workspace: 'restomo', state: st, at: now - MINUTE });
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'mine',
    models, own: [orb('o1', 'Estimates: room quantities', 0, 'idle'), orb('o2', 'Calendar: sync button', 1, 'done')], peers: [], colors: {},
    lines: lines(now), mockable: new Set(['f1']), hub: { busy: false, chat: [] },
  });
}

// Your own orb's feed as its route gives it: the board's links for its answer joined to that turn's end.
const ORB_FEED = Object.freeze({ v: 1, orb: 'o1', earlier: [], items: phoneFeed([
  { id: 'y1', t: 1, k: 'you', text: 'Make a page that shows the room quantities for review.' },
  { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Read 4 files · Edited 2 files' },
  { id: 'e3', t: 3, k: 'end', dot: 'ok', text: 'Published the room quantities page for you to review on your phone.', meta: '2 min · 6.1k tokens',
    links: [PUBLIC, 'https://example.com/restomo/estimate-4471.pdf'] },
]) });

// Open picture in the page: the start answers as the listener does (sent on to the keyed address), window.open hands
// back a stand-in tab, and what the tab was sent to is read back. Nothing opens.
const KEYED_SHOT = /^http:\/\/127\.0\.0\.1:\d+\/api\/phone\/mock\/f1\/[A-Za-z0-9_-]{22}\/sync-states\.png$/;
const openPicture = page => page.js(`new Promise(resolve => {
  const tab = { opener: window, location: { replace: url => resolve({ url, opener: tab.opener, asked }) }, close: () => resolve({ url: '', closed: true, asked }) };
  let asked = '';
  window.open = () => tab;
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, init) => { if (String(url).startsWith('/api/phone/mock/')) { asked = String(url);
    return Promise.resolve({ ok: true, redirected: true, url: location.origin + '/api/phone/mock/f1/AbCdEfGhIjKlMnOpQrStUv/sync-states.png' }); } return realFetch(url, init); };
  document.querySelector('[data-act="mock-file"][data-id="f1"]').click();
})`);

function phoneRoutes(kit, now) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(now));
  kit.route('GET /api/phone/orb/o1/feed', () => ORB_FEED);
  kit.route('GET /api/phone/orb/main/feed', () => ({ v: 1, orb: 'main', items: [], earlier: [] }));
  // What an orb's controls ask for (the remote's routes): its model chip's menu and its account pill's.
  for (const orb of ['o1', 'o2', 'main']) {
    kit.route(`GET /api/phone/orb/${orb}/model`, () => ({ current: 'fable', items: [{ id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', on: true, say: '' }] }));
    kit.route(`GET /api/phone/orb/${orb}/account`, () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
      usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } }));
  }
  for (const orb of ['o1', 'o2', 'main']) kit.route(`GET /api/phone/orb/${orb}/term`, () => ({ status: 200, type: 'text/event-stream', body: 'retry: 600000\n\n' }));
}

const READ_NEEDS = `(() => {
  const needs = document.querySelector('.sheet.is-needs');
  const links = [...needs.querySelectorAll('a.btn')].map(a => ({ text: a.textContent, href: a.getAttribute('href'), target: a.target, rel: a.rel, h: Math.round(a.getBoundingClientRect().height),
    line: getComputedStyle(a).textDecorationLine, face: getComputedStyle(a).fontFamily }));
  const cut = [...needs.querySelectorAll('.line-text, .line-detail, .btn')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
  return { text: needs.innerText, links, cut, wide: document.documentElement.scrollWidth > innerWidth };
})()`;

function judgeNeeds(kit, file, seen) {
  const want = ['Calendar made a page for you to review.', 'The main orb shared a claude.ai page.', 'It opens on claude.ai.', 'The picture is ready to open.', 'Open picture', 'Done'];
  want.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: Needs you does not say ${JSON.stringify(w)}.`); });
  const hrefs = seen.links.map(l => l.href);
  if (JSON.stringify(hrefs) !== JSON.stringify([PUBLIC, SHORT])) kit.fail(`${file}: the links are ${JSON.stringify(hrefs)}.`);
  seen.links.forEach(l => {
    if (l.target !== '_blank' || l.rel !== 'noopener noreferrer') kit.fail(`${file}: ${l.text} opens with target ${l.target} and rel ${l.rel}.`);
    if (l.h < 44 || l.line !== 'none' || !/Segoe UI/.test(l.face)) kit.fail(`${file}: ${l.text} is ${l.h} px high, underline ${l.line}, in ${l.face}.`);
  });
  if (seen.cut.length || seen.wide) kit.fail(`${file}: words are cut or the page is too wide: ${JSON.stringify(seen.cut)}.`);
}

async function phoneViews(kit) {
  const page = await kit.open({ path: '/phone', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('.needs .line').length === 1 && !!document.querySelector('[data-act="needs-more"]')`);
  await page.js(`document.querySelector('[data-act="needs-more"]').click(); true`);
  await page.until(`document.querySelectorAll('.sheet.is-needs .line').length === 3`);
  await page.wait(SETTLE_MS);
  const needs = await page.js(READ_NEEDS);
  await page.wait(SETTLE_MS);
  const needsShot = await page.shot('pta-phone-needs.png');
  judgeNeeds(kit, 'pta-phone-needs.png', needs);
  const opened = await openPicture(page);
  if (!KEYED_SHOT.test(opened.url) || opened.opener !== null || opened.asked !== '/api/phone/mock/f1') kit.fail(`pta-phone-needs.png: Open picture opened ${JSON.stringify(opened)}.`);
  await page.js(`document.querySelector('.sheet.is-needs [data-act="close"]').click(); window.scrollTo(0, 0); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until(`!!document.querySelector('.sheet .plain .fd-end')`);
  await page.wait(SETTLE_MS);
  const orb = await page.js(`(() => { const p = document.querySelector('.sheet .plain'); p.scrollTop = p.scrollHeight;
    return { text: p.innerText, links: [...p.querySelectorAll('.fd-link')].map(b => ({ text: b.textContent, link: b.dataset.link })) }; })()`);
  await page.wait(SETTLE_MS);
  const orbShot = await page.shot('pta-phone-orb.png');
  if (!orb.text.includes('Published the room quantities page')) kit.fail(`pta-phone-orb.png: the answer is missing: ${orb.text}.`);
  const want = [PUBLIC, 'https://example.com/restomo/estimate-4471.pdf'];
  if (JSON.stringify(orb.links.map(l => l.link)) !== JSON.stringify(want)) kit.fail(`pta-phone-orb.png: the answer's links are ${JSON.stringify(orb.links)}, not ${JSON.stringify(want)}.`);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`The phone page logged errors: ${errors.join(' ')}`);
  page.close();
  return { needs: { shot: needsShot.file, ...needs }, orb: { shot: orbShot.file, ...orb } };
}

// The main orb's page: a stand-in window.aidinal that answers its doors and records each call (as screens/hub.js does).
function hubShell(hubState) {
  const doors = { 'hub.state': hubState, 'hub.feed': { v: 1, items: [], earlier: [] }, 'hub.term.replay': SAMPLE.REPLAY, 'hub.term.start': { ok: true },
    'hub.models': MODELS.menuFor({ main: true }), 'shortcuts.get': { timings: {}, shortcuts: HT.DEFAULT_KEYS.shortcuts, engine: { talkKey: 'LeftAlt', askKey: '' } } };
  const json = JSON.stringify(doors).replace(/</g, '\\u003c');
  return `(() => { const doors = ${json}; const calls = [];
    window.__hub = { calls };
    window.aidinal = { call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(Object.prototype.hasOwnProperty.call(doors, name) ? doors[name] : { ok: true }); },
      on: () => () => {}, copy: () => {}, clip: () => Promise.resolve({}) };
  })();`;
}

function hubState(now) {
  const colors = { o2: PALETTE[1] };
  const needs = lines(now).map(l => { const r = needsLib.validateLine(l); if (!r.ok) throw new Error(r.why); return hubChat.lineView(r.line, { colorOf: o => colors[o] || '', me: 'sam' }); });
  return { v: 2, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }], busy: false, driving: false, paused: false,
    needs, needsCount: needs.length, glow: 'needs', tab: 'needs', waiting: '', term: { running: true, ready: true, startedAt: now - 600000, ended: 0, pending: 0 }, feedAt: now,
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [], model: { id: 'fable', short: 'Fable', pending: '', pendingShort: '' } };
}

async function hubView(kit, now) {
  const page = await kit.open({ path: '/hub?test', width: HUB_SIDE, height: HUB_SIDE, transparent: true, inject: [hubShell(hubState(now))] });
  await page.until(`document.querySelectorAll('#needs .line').length === 3`);
  await page.wait(SETTLE_MS);
  const seen = await page.js(`(() => ({ text: document.querySelector('#needs').innerText, buttons: [...document.querySelectorAll('#needs .btn')].map(b => b.textContent) }))()`);
  const shot = await page.shot('pta-hub-needs.png');
  await page.js(`document.querySelector('#needs .line[data-id="a1"] button[data-b="open-link"]').click(); true`);
  await page.until(`window.__hub.calls.some(c => c[0] === 'link.open')`);
  const calls = await page.js('window.__hub.calls.filter(c => c[0] === "link.open" || c[0] === "hub.act")');
  ['Calendar made a page for you to review.', 'It opens on claude.ai.', 'The main orb shared a claude.ai page.'].forEach(w => { if (!seen.text.includes(w)) kit.fail(`pta-hub-needs.png: Needs you does not say ${w}.`); });
  if (JSON.stringify(seen.buttons) !== JSON.stringify(['Open', 'Done', 'Open', 'Done', 'Open picture'])) kit.fail(`pta-hub-needs.png: the buttons are ${JSON.stringify(seen.buttons)}.`);
  if (JSON.stringify(calls) !== JSON.stringify([['link.open', { uri: PUBLIC }]])) kit.fail(`pta-hub-needs.png: Open asked ${JSON.stringify(calls)}.`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`The main orb's page logged errors: ${errors.join(' ')}`);
  page.close();
  return { shot: shot.file, ...seen, calls };
}

module.exports = async function ptArtifacts(kit) {
  const now = Date.now();
  phoneRoutes(kit, now);
  const phone = await phoneViews(kit);
  const hub = await hubView(kit, now);
  kit.write('pta-summary.json', { phone, hub });
  return { phone, hub };
};
