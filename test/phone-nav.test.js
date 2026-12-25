'use strict';
// The remote's navigation (RM7, web/phone-nav.js, window.AidinalPhoneRemote): the head's Settings button, the New tile
// and the empty row's button, the remote's own sheets with a history entry each (Back closes one without a second step,
// a reload with its hash opens it again), the settings event, the two panes at 760 px and wider, and the hand-off to the
// Settings, Context, New, orb tools and helpers modules, each optional. Pure parts in Node; the rest in the made-up
// browser of test/fixtures/phone/fake-page.js with a made-up history.
const test = require('node:test');
const assert = require('node:assert/strict');
const nav = require('../web/phone-nav.js');
const page = require('../web/phone.js');
const { onlineUi, madeUpState } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const MODULES = ['AidinalPhoneSettings', 'AidinalPhoneContext', 'AidinalPhoneNew', 'AidinalPhoneOrbTools', 'AidinalPhoneHelpers'];

// The plug-in and any made-up modules on the global object, as the page's scripts put them; taken away after.
function install(t, modules = {}) {
  globalThis.AidinalPhoneRemote = nav;
  Object.entries(modules).forEach(([name, m]) => { globalThis[name] = m; });
  t.after(() => { delete globalThis.AidinalPhoneRemote; MODULES.forEach(name => { delete globalThis[name]; }); });
}

// A history the test moves by hand: pushState, replaceState and back as a browser has them; back() fires no popstate,
// the test does.
function madeUpHistory(startHash = '') {
  const h = { entries: [{ state: null, hash: startHash }], at: 0, pushes: 0, backs: 0 };
  const hashOf = url => { const s = String(url), i = s.indexOf('#'); return i < 0 ? '' : s.slice(i); };
  h.pushState = (state, title, url) => { h.entries = [...h.entries.slice(0, h.at + 1), { state, hash: hashOf(url) }]; h.at += 1; h.pushes += 1; };
  h.replaceState = (state, title, url) => { h.entries = h.entries.map((e, i) => (i === h.at ? { state, hash: hashOf(url) } : e)); };
  h.back = () => { h.backs += 1; if (h.at > 0) h.at -= 1; };
  h.go = n => { h.gos = [...(h.gos || []), n]; h.at = Math.max(0, Math.min(h.entries.length - 1, h.at + n)); };
  Object.defineProperty(h, 'state', { get: () => h.entries[h.at].state });
  const location = { pathname: '/phone', search: '' };
  Object.defineProperty(location, 'hash', { get: () => h.entries[h.at].hash });
  return { history: h, location };
}

async function onlinePage(t, { hash = '', modules = {}, state = madeUpState(), width = 390 } = {}) {
  install(t, modules);
  const { history, location } = madeUpHistory(hash);
  const b = bootPage({ win: { history, location, innerWidth: width } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, state);
  await b.flush();
  return { ...b, history };
}

const looks = (b, what) => b.fetches.filter(c => c.url.startsWith(what));

// ---------- pure ----------

test('the layout: one column below 760 px, two panes at 760 px and wider', () => {
  assert.deepEqual([390, 759, 760, 1024, 1440].map(w => nav.layout({ innerWidth: w })), ['narrow', 'narrow', 'wide', 'wide', 'wide']);
  assert.equal(nav.layout(null), 'narrow');
  assert.equal(nav.layout({ innerWidth: 'x' }), 'narrow');
  assert.equal(nav.WIDE_PX, 760);
});

test('the head gets a round Settings button, the orbs row a New tile first, and an empty row a button to start one', () => {
  const s = madeUpState();
  assert.match(nav.headHtml(s, {}), /^<button type="button" class="rm-gear" data-act="rm-settings" aria-label="Settings"><svg/);
  // first in the row, so it shows however many orbs are open: four fill a phone's width
  assert.match(nav.orbsLeadHtml(s, {}), /^<li class="orb rm-new-orb"><button type="button" class="drop rm-new" data-act="rm-new" aria-label="Start a new orb">/);
  assert.match(nav.orbsLeadHtml(s, {}), /<span class="name">New<\/span><\/li>$/);
  assert.equal(nav.orbsTailHtml, undefined, 'nothing after the orbs');
  assert.equal(nav.emptyHtml(s, {}), '<button type="button" class="btn rm-start" data-act="rm-new">Start a new orb</button>');
  const all = Object.values(nav.WORDS).join(' ');
  assert.doesNotMatch(all, /—|!/, 'no em dash and no exclamation mark');
});

test('each sheet has its own address, and an address names its sheet again; anything else names none', () => {
  const ui = onlineUi(madeUpState(), { tab: 'plain' });
  const round = sheet => nav.sheetOfHash(nav.hashOf(sheet, ui), ui);
  for (const group of nav.GROUPS) assert.deepEqual(round({ kind: 'settings', id: 'settings', title: 'Settings', group }), { kind: 'settings', id: 'settings', title: 'Settings', group });
  assert.equal(nav.hashOf({ kind: 'settings', group: 'account' }, ui), '#settings/account');
  assert.equal(nav.hashOf({ kind: 'new' }, ui), '#new');
  assert.equal(nav.hashOf({ kind: 'main', id: 'main' }, ui), '#orb/main');
  assert.equal(nav.hashOf({ kind: 'orb', id: 'o1', owner: 'sam' }, ui), '#orb/o1');
  assert.equal(nav.hashOf({ kind: 'orb', id: 'b1', owner: 'brady' }, ui), '#orb/brady/b1');
  assert.equal(nav.hashOf({ kind: 'mock', id: 'l2' }, ui), '#mock/l2');
  assert.equal(nav.hashOf({ kind: 'helpers', id: 'o1' }, ui), '#helpers/o1');
  assert.deepEqual(nav.sheetOfHash('#orb/o1', ui), { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' });
  assert.deepEqual(nav.sheetOfHash('#orb/brady/b1', ui), { kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report', tab: 'plain' });
  assert.deepEqual(nav.sheetOfHash('#orb/main', ui), { kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' });
  assert.deepEqual(nav.sheetOfHash('#mock/l2', ui), { kind: 'mock', id: 'l2', title: 'Calendar: sync button' });
  assert.deepEqual(nav.sheetOfHash('#settings', ui).group, 'account', 'no group: the first');
  assert.deepEqual(nav.sheetOfHash('#orb/o1', onlineUi(null)), { pending: true }, 'an orb waits for the state');
  for (const bad of ['', '#', '#settings/other', '#orb/gone9', '#orb/<script>', '#orb/../../x', '#mock/nope', '#helpers/a b', 'javascript:alert(1)', '#new/x']) {
    assert.equal(nav.sheetOfHash(bad, ui), null, bad);
  }
});

test('Settings shows its groups and the open group\'s rows read only until the Settings page is loaded, then hands over', t => {
  const s = madeUpState();
  const view = { v: 1, group: 'preferences', groups: [{ id: 'account', title: 'Account' }, { id: 'preferences', title: 'Preferences' }],
    sections: [{ id: 'look', title: 'Look', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', value: 0.65, remote: 'yes' },
      { key: 'orb.todoTools', label: 'Todo tools', kind: 'toggle', value: true, remote: 'yes' }, { key: 'workdir', label: 'Work folder', kind: 'text', value: '~\\Claude', remote: 'read', why: 'Folders are picked at the computer.' }] }] };
  const sheet = { kind: 'settings', id: 'settings', title: 'Settings', group: 'preferences' };
  const waiting = nav.sheetHtml(s, onlineUi(s, { sheet }), true);
  assert.match(waiting, /<div class="sheet is-remote is-settings"/);
  assert.match(waiting, /<h2 id="sheet-h">Settings<\/h2>/);
  assert.match(waiting, /data-act="rm-group" data-group="preferences" aria-selected="true"/);
  assert.match(waiting, /Asking your computer\./);
  const shown = nav.sheetHtml(s, onlineUi(s, { sheet, rm: { settings: view } }), true);
  assert.match(shown, /<dt>Jiggle<\/dt><dd class="num">0\.65<\/dd>/);
  assert.match(shown, /<dt>Todo tools<\/dt><dd>On<\/dd>/);
  assert.match(shown, /<dt>Work folder<\/dt><dd>~\\Claude<\/dd>/);
  assert.match(shown, /Folders are picked at the computer\./);
  const old = nav.sheetHtml(s, onlineUi(s, { sheet: { ...sheet, group: 'account' }, rm: { settings: view } }), true);
  assert.match(old, /Asking your computer\./, 'a view of another group is never shown under this one');
  const failed = nav.sheetHtml(s, onlineUi(s, { sheet, rm: { error: 'Covort cannot be reached right now.' } }), true);
  assert.match(failed, /role="alert">Covort cannot be reached right now\.<\/p><button type="button" class="btn" data-act="rm-retry">Try again<\/button>/);
  install(t, { AidinalPhoneSettings: { html: (v, ui) => `<p>S ${v.group} ${ui.sheet.group}</p>`, act: () => false, style() {} },
    AidinalPhoneContext: { html: v => `<p>C ${v.groups.length}</p>`, act: () => false, style() {} } });
  assert.match(nav.sheetHtml(s, onlineUi(s, { sheet, rm: { settings: view } }), true), /<p>S preferences preferences<\/p><\/div>$/);
  const ctx = nav.sheetHtml(s, onlineUi(s, { sheet: { ...sheet, group: 'context' }, rm: { settings: { ...view, group: 'context' }, context: { v: 1, groups: [{}, {}] } } }), true);
  assert.match(ctx, /<p>S context context<\/p><p>C 2<\/p><\/div>$/, 'the context group: Settings, then the Context page');
});

test('New orb and helpers hand over to their modules, and say so plainly without them; an orb\'s tools come from the orb tools', t => {
  const s = madeUpState();
  const bare = nav.sheetHtml(s, onlineUi(s, { sheet: { kind: 'new', id: 'new', title: 'New orb' }, rm: { models: { v: 1, items: [] } } }), true);
  assert.match(bare, /<h2 id="sheet-h">New orb<\/h2>/);
  assert.match(bare, /Start an orb on the computer for now\./);
  assert.equal(nav.orbToolsHtml(s, onlineUi(s), { kind: 'own', key: 'o1', tab: 'plain' }), '');
  install(t, { AidinalPhoneNew: { html: v => `<p>N ${v.items.length}</p>`, act: () => false, style() {} },
    AidinalPhoneOrbTools: { html: (v, ui) => `<p>T ${v.kind} ${v.orb ? v.orb.name : ''} ${ui.sheet.id}</p>`, act: () => false, style() {} },
    AidinalPhoneHelpers: { html: v => `<p>H ${v.items.length}</p>`, act: () => false, style() {} } });
  assert.match(nav.sheetHtml(s, onlineUi(s, { sheet: { kind: 'new', id: 'new', title: 'New orb' }, rm: { models: { v: 1, items: [] } } }), true), /<p>N 0<\/p><\/div>$/);
  assert.match(nav.sheetHtml(s, onlineUi(s, { sheet: { kind: 'helpers', id: 'o1', title: 'Helpers' }, rm: { helpers: { v: 1, items: [{}] } } }), true), /<p>H 1<\/p><\/div>$/);
  assert.equal(nav.orbToolsHtml(s, onlineUi(s, { sheet: { kind: 'orb', id: 'o1', owner: 'sam' } }), { kind: 'own', key: 'o1', tab: 'plain' }), '<p>T own Estimates o1</p>');
  assert.equal(nav.orbToolsHtml(s, onlineUi(s, { sheet: { kind: 'main', id: 'main' } }), { kind: 'main', key: 'main', tab: 'plain' }), '<p>T main Main orb main</p>');
  assert.equal(nav.orbBarHtml(s, onlineUi(s, { sheet: { kind: 'orb', id: 'o1', owner: 'sam' } }), { kind: 'own', key: 'o1', tab: 'plain' }), '', 'orb tools with no bar piece put nothing beside the name');
  assert.equal(nav.sheetHtml(s, onlineUi(s, { sheet: { kind: 'orb', id: 'o1' } }), true), null, 'not one of the remote\'s own');
});

test('every word drawn is escaped', () => {
  const s = madeUpState();
  const view = { v: 1, group: 'account', groups: [{ id: 'account', title: '<b>Account</b>' }], sections: [{ id: 'x', title: '<img src=x>', say: '"quoted"',
    rows: [{ key: 'person', label: '<script>alert(1)</script>', kind: 'shown', value: '<i>Sam</i>', remote: 'read', why: '<u>why</u>' }] }] };
  const html = nav.sheetHtml(s, onlineUi(s, { sheet: { kind: 'settings', id: 'settings', title: 'Settings', group: 'account' }, rm: { settings: view } }), true);
  assert.doesNotMatch(html, /<script>|<img|<i>Sam|<u>|<b>Account/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

// ---------- in a made-up browser ----------

test('opening a sheet pushes one history entry, and Back closes it without a second step', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-settings' });
  assert.deepEqual(b.p.ui.sheet, { kind: 'settings', id: 'settings', title: 'Settings', group: 'account' });
  assert.deepEqual([b.history.pushes, b.history.entries.map(e => e.hash)], [1, ['', '#settings/account']]);
  assert.equal(looks(b, '/api/phone/settings?group=account').length, 1);
  b.history.back();
  b.fire('popstate');
  assert.equal(b.p.ui.sheet, null);
  assert.deepEqual([b.history.backs, b.history.pushes, b.history.at], [1, 1, 0], 'the test\'s Back only: the page took no second step');
});

test('Close on a sheet goes back one entry itself, and the Back that follows reopens nothing', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-new' });
  assert.equal(b.p.ui.sheet.kind, 'new');
  assert.equal(looks(b, '/api/phone/models').length, 1);
  b.tap({ act: 'close' });
  assert.deepEqual([b.p.ui.sheet, b.history.backs], [null, 1]);
  b.fire('popstate');
  assert.equal(b.p.ui.sheet, null);
  b.tap({ act: 'orb', orb: '0' });
  assert.equal(b.history.entries[b.history.at].hash, '#orb/o1', 'an orb\'s sheet has its entry too');
  assert.equal(b.p.app.dataset.rmOrb, '0', 'the docked orb is marked in the list');
  b.tap({ act: 'close' });
  assert.equal(b.history.backs, 2);
  assert.equal(b.p.app.dataset.rmOrb, undefined);
});

test('Helpers, opened from an orb\'s sheet, has its own entry: Back goes to that orb, and Close leaves both behind', async t => {
  const helpers = { html: () => '<p>H</p>', style() {},
    act: (pg, el) => { if (el.dataset.act !== 'rm-helpers') return false; pg.openSheet({ kind: 'helpers', id: 'o1', title: 'Helpers' }, ''); return true; } };
  const b = await onlinePage(t, { modules: { AidinalPhoneHelpers: helpers } });
  b.tap({ act: 'orb', orb: '0' });
  b.tap({ act: 'rm-helpers' });
  assert.deepEqual([b.p.ui.sheet.kind, b.history.entries.map(e => e.hash)], ['helpers', ['', '#orb/o1', '#helpers/o1']]);
  b.history.back();
  b.fire('popstate');
  assert.deepEqual([b.p.ui.sheet.kind, b.p.ui.sheet.id], ['orb', 'o1'], 'Back goes to the orb it came from');
  b.tap({ act: 'close' });
  assert.deepEqual([b.p.ui.sheet, b.history.at], [null, 0]);
  b.fire('popstate');
  b.tap({ act: 'orb', orb: '0' });
  b.tap({ act: 'rm-helpers' });
  b.tap({ act: 'close' });
  assert.deepEqual([b.p.ui.sheet, b.history.at, b.history.gos], [null, 0, [-2]], 'Close leaves the orb\'s entry behind too');
  b.fire('popstate');
  assert.equal(b.p.ui.sheet, null, 'and the Back that follows reopens nothing');
  b.tap({ act: 'rm-new' });
  b.tap({ act: 'orb', orb: '0' });
  assert.deepEqual(b.history.entries.slice(0, b.history.at + 1).map(e => e.hash), ['', '#orb/o1'], 'one sheet in place of another replaces its entry');
});

test('a reload with #settings/devices opens Devices, with one entry to go back from', async t => {
  const b = await onlinePage(t, { hash: '#settings/devices' });
  assert.deepEqual(b.p.ui.sheet, { kind: 'settings', id: 'settings', title: 'Settings', group: 'devices' });
  assert.deepEqual(b.history.entries.map(e => e.hash), ['', '#settings/devices']);
  assert.equal(looks(b, '/api/phone/settings?group=devices').length, 1);
});

test('a reload with an orb\'s address opens its sheet once the state has come', async t => {
  const b = await onlinePage(t, { hash: '#orb/o1' });
  assert.deepEqual(b.p.ui.sheet, { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' });
  assert.deepEqual(b.history.entries.map(e => e.hash), ['', '#orb/o1']);
});

test('a settings event asks for the open Settings again, and nothing when none is open', async t => {
  const b = await onlinePage(t);
  b.streams[0].fire('settings', { data: '{"at":1}' });
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings').length, 0, 'none open: nothing asked');
  b.tap({ act: 'rm-settings' });
  b.pending('/api/phone/settings')[0].answer(200, { v: 1, group: 'account', groups: [], sections: [] });
  await b.flush();
  assert.deepEqual(b.p.ui.rm.settings.group, 'account');
  b.streams[0].fire('settings', { data: '{"at":2}' });
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings?group=account').length, 2, 'asked again');
});

test('a group picked in Settings replaces the address, so Back still closes Settings, and asks for that group', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-settings' });
  b.tap({ act: 'rm-group', group: 'workspace' });
  assert.equal(b.p.ui.sheet.group, 'workspace');
  assert.deepEqual([b.history.pushes, b.history.entries.map(e => e.hash)], [1, ['', '#settings/workspace']]);
  assert.equal(looks(b, '/api/phone/settings?group=workspace').length, 1);
  b.tap({ act: 'rm-group', group: 'nowhere' });
  assert.equal(b.p.ui.sheet.group, 'workspace', 'a group that is not one changes nothing');
  b.tap({ act: 'close' });
  b.tap({ act: 'rm-settings' });
  assert.equal(b.p.ui.sheet.group, 'workspace', 'Settings opens again on the group used last');
});

test('open Settings asks again every 15 s while the page is seen', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-settings' });
  b.pending('/api/phone/settings')[0].answer(200, { v: 1, group: 'account', groups: [], sections: [] });
  await b.flush();
  b.advance(15000);
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings').length, 2);
  b.pending('/api/phone/settings')[0].answer(200, { v: 1, group: 'account', groups: [], sections: [] });
  await b.flush();
  b.hide();
  b.advance(30000);
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings').length, 2, 'not while hidden');
  b.show();
  b.tap({ act: 'close' });
  b.advance(30000);
  await b.flush();
  assert.equal(looks(b, '/api/phone/settings').length, 2, 'not once closed');
});

test('an rm- tap goes to the module that owns it, the open sheet\'s first; one no module owns does nothing', async t => {
  const seen = [];
  const mod = (name, prefix) => ({ html: () => `<p>${name}</p>`, style() {}, act: (pg, el) => { seen.push([name, el.dataset.act]); return el.dataset.act.startsWith(prefix); } });
  const b = await onlinePage(t, { modules: { AidinalPhoneSettings: mod('settings', 'rm-set-'), AidinalPhoneNew: mod('new', 'rm-pick-') } });
  b.tap({ act: 'rm-new' });
  b.tap({ act: 'rm-pick-fable' });
  assert.deepEqual(seen, [['new', 'rm-pick-fable']], 'the New sheet is open, so New is asked first and owns it');
  seen.length = 0;
  b.tap({ act: 'rm-set-row' });
  assert.deepEqual(seen, [['new', 'rm-set-row'], ['settings', 'rm-set-row']]);
  seen.length = 0;
  assert.doesNotThrow(() => b.tap({ act: 'rm-nobody' }));
  assert.equal(seen.length, 2);
  b.p.app.fire('submit', { target: { dataset: { act: 'rm-set-save' }, querySelector: () => null }, preventDefault() {} });
  b.p.app.fire('change', { target: { dataset: { act: 'rm-pick-size' }, matches: () => false } });
  assert.deepEqual(seen.slice(2), [['new', 'rm-set-save'], ['settings', 'rm-set-save'], ['new', 'rm-pick-size']]);
});

test('the Try again on a sheet that could not load asks again', async t => {
  const b = await onlinePage(t);
  b.tap({ act: 'rm-new' });
  b.pending('/api/phone/models')[0].answer(503, { error: 'Covort cannot be reached right now.' });
  await b.flush();
  assert.equal(b.p.ui.rm.error, 'Covort cannot be reached right now.');
  b.tap({ act: 'rm-retry' });
  assert.equal(looks(b, '/api/phone/models').length, 2);
});

test('a view that has not changed costs a 304 and is kept; an old answer for another group is dropped', async () => {
  const calls = [];
  const fake = { ui: onlineUi(madeUpState(), { sheet: { kind: 'settings', id: 'settings', title: 'Settings', group: 'account' } }), win: {}, doc: { hidden: false } };
  fake.setUi = patch => { fake.ui = { ...fake.ui, ...patch }; };
  fake.get = async (url, o) => { calls.push([url, o && o.etag]); return calls.length === 1 ? { status: 200, json: { v: 1, group: 'account', sections: [] }, etag: '"a1"' } : { status: 304, json: null, etag: '' }; };
  await nav.reload(fake);
  await nav.reload(fake);
  assert.deepEqual(calls, [['/api/phone/settings?group=account', ''], ['/api/phone/settings?group=account', '"a1"']]);
  assert.deepEqual(fake.ui.rm.settings, { v: 1, group: 'account', sections: [] });
  fake.get = async () => { fake.ui = { ...fake.ui, sheet: { ...fake.ui.sheet, group: 'devices' } }; return { status: 200, json: { v: 1, group: 'account', sections: [1] }, etag: '' }; };
  await nav.reload(fake);
  assert.deepEqual(fake.ui.rm.settings.sections, [], 'the answer came after the group changed, so it is not shown');
});

test('the page marks the two panes from the plug-in\'s layout', async t => {
  const b = await onlinePage(t, { width: 1024 });
  assert.equal(b.p.app.dataset.layout, 'wide');
  assert.equal(page.render(onlineUi(madeUpState())).head.includes('rm-settings'), true, 'the head carries the Settings button');
});
