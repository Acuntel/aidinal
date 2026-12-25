'use strict';
// The remote put together on the phone page (RM9): web/phone.js with the navigation (web/phone-nav.js) and the real
// Settings, Context, New orb, orb tools and helpers modules, as phone.html loads them, in the made-up browser of
// test/fixtures/phone/fake-page.js. Settings asks for its own view once and its tabs move the address; a slider shows its
// number while it moves and sends once when let go; New orb asks for its models once; an own orb's sheet asks for its
// chip and account and shows the way to its helpers, whose sheet asks again every 5 s; a Needs you line's Open orb
// opens its orb on Terminal. Nothing listens on a port, opens a window or types into a terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const nav = require('../web/phone-nav.js');
const settings = require('../web/phone-settings.js');
const context = require('../web/phone-context.js');
const newOrb = require('../web/phone-new.js');
const tools = require('../web/phone-orb-tools.js');
const helpers = require('../web/phone-helpers.js');
const { onlineUi, madeUpState } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');
const page = require('../web/phone.js');
const { phoneState } = require('../lib/phone-state');

const GLOBALS = Object.freeze({ AidinalPhoneRemote: nav, AidinalPhoneSettings: settings, AidinalPhoneContext: context, AidinalPhoneNew: newOrb,
  AidinalPhoneOrbTools: tools, AidinalPhoneHelpers: helpers });

// Every module on the global object, as the page's scripts put them; taken away after.
function install(t) {
  Object.entries(GLOBALS).forEach(([name, m]) => { globalThis[name] = m; });
  t.after(() => Object.keys(GLOBALS).forEach(name => { delete globalThis[name]; }));
}

function madeUpHistory(startHash = '') {
  const h = { entries: [{ state: null, hash: startHash }], at: 0 };
  const hashOf = url => { const s = String(url), i = s.indexOf('#'); return i < 0 ? '' : s.slice(i); };
  h.pushState = (state, title, url) => { h.entries = [...h.entries.slice(0, h.at + 1), { state, hash: hashOf(url) }]; h.at += 1; };
  h.replaceState = (state, title, url) => { h.entries = h.entries.map((e, i) => (i === h.at ? { state, hash: hashOf(url) } : e)); };
  h.back = () => { if (h.at > 0) h.at -= 1; };
  Object.defineProperty(h, 'state', { get: () => h.entries[h.at].state });
  const location = { pathname: '/phone', search: '' };
  Object.defineProperty(location, 'hash', { get: () => h.entries[h.at].hash });
  return { history: h, location };
}

async function onlinePage(t, { hash = '', state = madeUpState() } = {}) {
  install(t);
  const { history, location } = madeUpHistory(hash);
  const b = bootPage({ win: { history, location, innerWidth: 390 } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, state);
  await b.flush();
  return { ...b, history, here: () => history.entries[history.at].hash };
}

const looks = (b, what) => b.fetches.filter(c => c.url.startsWith(what) && (c.init.method || 'GET') === 'GET');
const posts = (b, what) => b.fetches.filter(c => c.url.startsWith(what) && c.init.method === 'POST');
const JIGGLE = Object.freeze({ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: 0.4, remote: 'yes' });
const groupView = (group, rows = []) => ({ v: 1, group, groups: [{ id: group, title: 'Group', say: '' }], sections: [{ id: 'look', title: 'Look', rows }], at: 1 });
const MODELS = Object.freeze({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
  memory: { used: 0, total: 0 }, accounts: [], items: [{ id: 'fable', name: 'Fable', short: 'Fable', color: '#e2620e', kind: 'claude', goodAt: 'Most jobs.', cost: 'Uses your plan.',
    size: 0, connected: true, why: '', download: false, pulling: false }] });

test('Settings asks for its own view once, its tabs move the address, and a settings event and 15 s ask again', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-settings' });
  assert.equal(looks(b, '/api/phone/settings?group=account').length, 1, 'asked once, by the Settings page itself');
  assert.match(b.parts.sheet.innerHTML, /data-rm="settings"/);
  b.pending('/api/phone/settings?group=account')[0].answer(200, groupView('account'));
  await b.flush();
  b.tap({ act: 'rm-set-group', group: 'preferences' });
  assert.deepEqual([b.p.ui.sheet.group, b.here()], ['preferences', '#settings/preferences'], 'a tab replaces the address, so Back still closes Settings');
  assert.equal(looks(b, '/api/phone/settings?group=preferences').length, 1);
  b.pending('/api/phone/settings?group=preferences')[0].answer(200, groupView('preferences', [JIGGLE]));
  await b.flush();
  assert.match(b.parts.sheet.innerHTML, /data-act="rm-set-slide" data-key="look.jiggle"/);
  b.streams[0].fire('settings', { data: '{"at":2}' });
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings?group=preferences').length, 2, 'the settings event asks again');
  b.pending('/api/phone/settings?group=preferences')[0].answer(200, groupView('preferences', [JIGGLE]));
  await b.flush();
  b.advance(15000);
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings?group=preferences').length, 3, 'and so does every 15 s while it shows');
  b.tap({ act: 'close' });
  b.tap({ act: 'rm-settings' });
  assert.equal(b.p.ui.sheet.group, 'preferences', 'Settings opens again on the group used last');
});

test('a slider shows its number while it moves and sends once, as a number, when it is let go', async t => {
  const b = await onlinePage(t, { hash: '#settings/preferences' });
  b.pending('/api/phone/settings?group=preferences')[0].answer(200, groupView('preferences', [JIGGLE]));
  await b.flush();
  const out = { textContent: '' }, fill = [];
  const slider = value => ({ dataset: { act: 'rm-set-slide', key: 'look.jiggle' }, value, parentNode: { querySelector: () => out }, style: { setProperty: (k, v) => fill.push(v) },
    form: null, matches: () => false });
  b.input(slider('0.7'));
  assert.deepEqual([out.textContent, fill], ['0.70', ['58%']]);
  assert.equal(posts(b, '/api/phone/settings').length, 0, 'nothing sent while it moves');
  b.p.app.fire('change', { target: slider('0.7') });
  const sent = posts(b, '/api/phone/settings');
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].init.body), { key: 'look.jiggle', value: 0.7 });
});

test('New orb asks for its models once, fresh, and draws them; a reload with #new asks once too', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-new' });
  assert.deepEqual([b.p.ui.sheet.kind, b.here()], ['new', '#new']);
  assert.equal(looks(b, '/api/phone/models').length, 1, 'New orb asks itself, and the navigation does not ask again');
  b.pending('/api/phone/models')[0].answer(200, MODELS);
  await b.flush();
  assert.match(b.parts.sheet.innerHTML, /data-rm="new"[\s\S]*data-act="rm-new-model" data-model="fable"/);
  const again = await onlinePage(t, { hash: '#new' });
  assert.equal(again.p.ui.sheet.kind, 'new');
  assert.equal(looks(again, '/api/phone/models').length, 1);
});

test('an own orb\'s sheet asks for its chip and account and shows its helpers; the helpers sheet asks again every 5 s', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'orb', orb: '0' });
  await b.flush();
  assert.deepEqual([looks(b, '/api/phone/orb/o1/model').length, looks(b, '/api/phone/orb/o1/account').length], [1, 1]);
  const sheet = b.parts.sheet.innerHTML;
  assert.match(sheet, /<div class="rmt" data-rm="tools">/);
  assert.match(sheet, /<div class="sheet-bar"><div class="sheet-title"><h2 id="sheet-h">[^<]*<\/h2><button type="button" class="rmt-chip" data-act="rm-tool-model"/, 'its chip beside its name, in the bar');
  assert.match(sheet, /data-act="rm-helpers" data-orb="o1"[^>]*aria-label="Helpers: 2 agents and 1 shell running\."/, 'the way to its helpers, under its controls');
  b.tap({ act: 'rm-helpers', orb: 'o1' });
  await b.flush();
  assert.deepEqual([b.p.ui.sheet.kind, b.here()], ['helpers', '#helpers/o1']);
  assert.equal(looks(b, '/api/phone/orb/o1/helpers').length, 1);
  b.pending('/api/phone/orb/o1/helpers')[0].answer(200, { v: 1, items: [], more: 0 });
  await b.flush();
  b.advance(5000);
  await b.flush();
  assert.equal(looks(b, '/api/phone/orb/o1/helpers').length, 2);
});

test('a teammate\'s orb asks for nothing of its own, and its sheet has Suggest and Start my own', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'orb', orb: '3' });
  await b.flush();
  assert.equal(b.p.ui.sheet.owner, 'brady');
  assert.equal(looks(b, '/api/phone/orb/b1').length, 0);
  assert.match(b.parts.sheet.innerHTML, /data-act="rm-tool-suggest"[\s\S]*data-act="rm-tool-mine"/);
  assert.doesNotMatch(b.parts.sheet.innerHTML, /rm-helpers|rm-tool-model|rm-tool-stop/);
});

test('a key wait\'s Open orb opens that orb on Terminal, and See his orb a teammate\'s orb; neither posts', async t => {
  const base = madeUpState();
  const state = phoneState({
    now: 5000, person: base.person, spaces: base.spaces, space: 'restomo', view: 'everyone', models: require('../models.json').models,
    own: [{ id: 'o1', name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'keys', waiting: 'keys', at: 1 }],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' }, at: 1 }],
    colors: { brady: '#e3a6ff' }, mockable: new Set(), hub: { busy: false, chat: [] },
    lines: [{ id: 'k1', kind: 'keys', orb: 'o1', orbName: 'Estimates', text: 'Estimates is waiting for you to press a key.', buttons: ['open-orb'], data: {} },
      { id: 'v1', kind: 'overlap', orb: 'o1', orbName: 'Estimates', text: 'A write by Estimates was held so two orbs do not change the same file.', detail: '',
        buttons: ['see-orb', 'go-ahead'], data: { other: 'b1', own: false, owner: 'brady' } }],
  });
  const needs = page.render(onlineUi(state, { sheet: { kind: 'needs', id: 'needs', title: 'Needs you' } })).sheet;   // both lines, on the Needs you page (PX decision 2)
  assert.match(needs, /<button type="button" class="btn" data-act="orb" data-orb="0" data-tab="term">Open orb<\/button>/);
  assert.match(needs, /<button type="button" class="btn" data-act="orb" data-orb="1" data-tab="plain">See his orb<\/button>/);
  const b = await onlinePage(t, { state });
  b.tap({ act: 'orb', orb: '0', tab: 'term' });
  assert.deepEqual([b.p.ui.sheet.id, b.p.ui.sheet.tab], ['o1', 'term']);
  b.tap({ act: 'close' });
  b.tap({ act: 'orb', orb: '1', tab: 'plain' });
  assert.deepEqual([b.p.ui.sheet.id, b.p.ui.sheet.owner], ['b1', 'brady']);
  assert.equal(posts(b, '/api/phone/needs').length, 0);
});
