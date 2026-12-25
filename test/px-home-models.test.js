'use strict';
// PX decision 3 on the phone's home: the main orb's model chip right beside its name (PZ decision 17; the same chip and
// menu as an orb's sheet), and each own orb's model's short name under its title in the orbs row, a press away from the same menu over
// the home, never opening the sheet. They come with the remote (its plug-in and the model chip module); without them
// the home is exactly as it was. Pure HTML under Node, then a made-up browser with the real navigation, orb tools and
// model chip modules; every name is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/phone.js');
const dropsPage = require('../web/phone-drops.js');
const mainPage = require('../web/phone-main.js');
const chip = require('../web/phone-model-chip.js');
const tools = require('../web/phone-orb-tools.js');
const nav = require('../web/phone-nav.js');
const { onlineUi, deepFreeze, madeUpState } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const MENU = deepFreeze({ current: 'opus', items: [
  { id: 'fable', name: 'Fable', short: 'Fable', full: 'Claude Fable 5.2', kind: 'claude', color: '#e2620e', on: true, say: '' },
  { id: 'opus', name: 'Opus', short: 'Opus', full: 'Claude Opus 5.6', kind: 'claude', color: '#7c3aed', on: true, say: '' },
] });
const STATE = madeUpState();
const modelLines = html => [...html.matchAll(/class="orb-model[^"]*" data-act="rm-model-open" data-orb="([^"]+)"/g)].map(m => m[1]);

// The remote's plug-in and the model chip module on the global object, as the page's scripts put them; taken away after.
function withRemote(t, rm = { headHtml: () => '' }) {
  globalThis.AidinalPhoneRemote = rm;
  globalThis.AidinalPhoneModelChip = chip;
  t.after(() => { delete globalThis.AidinalPhoneRemote; delete globalThis.AidinalPhoneModelChip; delete globalThis.AidinalPhoneOrbTools; });
}

test('the orbs row puts an own orb\'s model under its title, before its count; a teammate\'s orb gets none', () => {
  const html = dropsPage.orbsHtml(STATE, { model: o => (o.own ? `<b data-m="${o.id}"></b>` : 'never') });
  assert.match(html, /<span class="name">Estimates<\/span><b data-m="o1"><\/b><span class="count" aria-hidden="true">3 running<\/span>/);
  assert.match(html, /<span class="name">Owner report<\/span><span class="owner"/);
  assert.doesNotMatch(html, /never/);
  assert.equal(dropsPage.orbsHtml(STATE, {}), dropsPage.orbsHtml(STATE), 'with no model drawn the row is as it was');
});

test('the main orb\'s card puts the chip beside its name, in its head before its tabs; none while it is not running', () => {
  const html = mainPage.mainHtml(STATE, {}, { chip: '<div class="main-model">C</div>' });
  assert.ok(html.indexOf('<div class="main-model">C</div>') > html.indexOf('class="main-open"'));
  assert.ok(html.indexOf('<div class="main-model">C</div>') < html.indexOf('class="tabs"'));
  assert.match(html, /<div class="main-head"><button type="button" class="main-open" data-act="main"[^>]*>.*?<\/button><div class="main-model">C<\/div><span class="main-go" data-act="main" aria-hidden="true">/);
  assert.equal(mainPage.mainHtml(STATE, {}, {}), mainPage.mainHtml(STATE, {}), 'with no chip the card is as it was');
  assert.doesNotMatch(mainPage.mainHtml(madeUpState({ hub: null }), {}, { chip: '<div class="main-model">C</div>' }), /main-model/);
});

test('without the remote the home has no chips at all', () => {
  const out = page.render(onlineUi(STATE));
  assert.doesNotMatch(out.orbs + out.chat, /orb-model|rmt-chip/);
});

test('with the remote, the home has the main orb\'s chip and each own orb\'s model, and nothing for a teammate\'s orb', t => {
  withRemote(t);
  const out = page.render(deepFreeze(onlineUi(STATE, { rm: { home: { orbs: { main: { model: MENU } } } } })));
  assert.deepEqual(modelLines(out.orbs), ['o1', 'o2', 'o3']);
  assert.match(out.orbs, /data-orb="o2"[^>]*aria-label="The model of Price book: import, Qwen 27B\. Press to switch it\."><i class="rmt-dot" style="--c:#0e9e90"/);
  assert.match(out.chat, /<div class="main-head"><button type="button" class="main-open"[^>]*><i class="main-ring" aria-hidden="true"><\/i><span class="main-name">Main orb<\/span><\/button><div class="main-model"><button type="button" class="rmt-chip" data-act="rm-model-open" data-orb="main"[^>]*><span class="rmt-clabel">Model<\/span><i class="rmt-dot" style="--c:#7c3aed" aria-hidden="true"><\/i><span class="rmt-cname">Opus<\/span>/);
  assert.doesNotMatch(out.orbs + out.chat, /rmt-pop/, 'no menu is open');
});

test('an open menu is drawn over the home in a part of its own, the row\'s and the main orb\'s alike', t => {
  withRemote(t);
  const row = page.render(deepFreeze(onlineUi(STATE, { rm: { home: { open: 'o1', orbs: { o1: { model: { ...MENU, current: 'fable' } } } } } })));
  assert.match(row.menu, /^<button type="button" class="rmt-scrim rmc-scrim"[^>]*><\/button><div class="rmt-pop rmt-float" role="menu" aria-label="Switch the model of Estimates">/);
  assert.doesNotMatch(row.orbs + row.chat, /rmt-float|rmc-scrim/);
  assert.match(row.orbs, /data-orb="o1"[^>]*aria-expanded="true"/, 'its model in the row says the menu is open');
  const main = page.render(deepFreeze(onlineUi(STATE, { rm: { home: { open: 'main', orbs: { main: { model: MENU } } } } })));
  assert.match(main.menu, /<div class="rmt-pop rmt-float" role="menu" aria-label="Switch the model of Main orb">/);
  assert.doesNotMatch(main.orbs + main.chat, /rmt-float|rmc-scrim/);
  assert.match(main.chat, /data-orb="main" aria-haspopup="menu" aria-expanded="true"/);
  assert.equal(page.render(deepFreeze(onlineUi(STATE, { rm: { home: { open: 'b1' } } }))).menu, '', 'never for a teammate\'s orb');
  assert.equal(page.render(deepFreeze(onlineUi(STATE))).menu, '', 'nothing open, nothing drawn');
});

test('an open menu is never drawn again while the main orb\'s feed or the orbs row changes, so it does not slide in again', async t => {
  const b = await onlineHome(t);
  b.pending('/api/phone/orb/main/model')[0].answer(200, MENU);
  await b.flush();
  b.tap({ act: 'rm-model-open', orb: 'main' });
  await b.flush();
  b.pending('/api/phone/orb/main/model')[0].answer(200, MENU);
  await b.flush();
  assert.match(b.parts.menu.innerHTML, /aria-label="Switch the model of Main orb"/);
  let writes = 0;
  const html = b.parts.menu.innerHTML;
  Object.defineProperty(b.parts.menu, 'innerHTML', { get: () => html, set: () => { writes += 1; }, configurable: true });
  const chatBefore = b.parts.chat.innerHTML, orbsBefore = b.parts.orbs.innerHTML;
  b.p.page.load();
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState({ hub: { busy: true, chat: [] }, own: [{ id: 'o1', name: 'Estimates: rooms', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working', at: 2 }] }));
  await b.flush();
  assert.notEqual(b.parts.chat.innerHTML, chatBefore, 'the main orb\'s card was drawn again');
  assert.notEqual(b.parts.orbs.innerHTML, orbsBefore, 'and the orbs row');
  assert.equal(writes, 0, 'the open menu was left as it was');
  assert.equal(b.p.ui.rm.home.open, 'main');
});

// ---------- in a made-up browser, with the real navigation, orb tools and model chip ----------

async function onlineHome(t, state = STATE) {
  globalThis.AidinalPhoneOrbTools = tools;
  withRemote(t, nav);
  const heard = {};
  const doc = { addEventListener(type, fn) { heard[type] = [...(heard[type] || []), fn]; } };
  const b = bootPage({ doc, win: { history: { pushState() {}, replaceState() {}, back() {}, state: null }, location: { pathname: '/phone', search: '', hash: '' }, innerWidth: 390 } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, state);
  await b.flush();
  return { ...b, key: k => (heard.keydown || []).forEach(fn => fn({ key: k, target: {}, preventDefault() {} })) };
}

test('the home asks for the main orb\'s model when the state comes, and its chip names it', async t => {
  const b = await onlineHome(t);
  const look = b.pending('/api/phone/orb/main/model');
  assert.equal(look.length, 1);
  look[0].answer(200, MENU);
  await b.flush();
  assert.match(b.parts.chat.innerHTML, /<span class="rmt-cname">Opus<\/span>/);
  b.p.page.load();
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, STATE);
  await b.flush();
  assert.equal(b.fetches.filter(c => c.url === '/api/phone/orb/main/model').length, 1, 'a new state within 15 s asks nothing more');
});

test('pressing an orb\'s model in the row opens its menu over the home without its sheet, and a pick goes to its model route', async t => {
  const b = await onlineHome(t);
  b.pending('/api/phone/orb/main/model')[0].answer(200, MENU);
  await b.flush();
  b.tap({ act: 'rm-model-open', orb: 'o1' });
  await b.flush();
  b.pending('/api/phone/orb/o1/model')[0].answer(200, { ...MENU, current: 'fable' });
  await b.flush();
  assert.equal(b.p.ui.sheet, null, 'the sheet stays closed');
  assert.match(b.parts.menu.innerHTML, /role="menu" aria-label="Switch the model of Estimates"/);
  b.tap({ act: 'rm-model-pick', model: 'opus' });
  await b.flush();
  const post = b.pending('/api/phone/orb/o1/model').find(c => c.init.method === 'POST');
  assert.ok(post, 'the pick posts to the orb\'s model route');
  assert.deepEqual(JSON.parse(post.init.body), { model: 'opus' });
});

test('Escape closes the home\'s model menu before anything else', async t => {
  const b = await onlineHome(t);
  b.tap({ act: 'rm-model-open', orb: 'o1' });
  await b.flush();
  assert.equal(b.p.ui.rm.home.open, 'o1');
  b.key('Escape');
  assert.equal(b.p.ui.rm.home.open, '', 'the menu closed');
  b.tap({ act: 'needs-more' });
  b.key('Escape');
  assert.equal(b.p.ui.sheet, null, 'with no menu open, Escape closes the sheet as before');
});

test('a teammate\'s orb is never switched from the home', async t => {
  const b = await onlineHome(t);
  b.tap({ act: 'rm-model-open', orb: 'b1' });
  await b.flush();
  assert.equal(b.fetches.filter(c => c.url.includes('/orb/b1/')).length, 0);
});
