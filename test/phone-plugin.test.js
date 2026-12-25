'use strict';
// The phone page's plug-in point (RM0): web/phone.js uses window.AidinalPhoneRemote when it is loaded (RM7 provides it)
// and is otherwise exactly the page it was. With no plug-in every part of every page it is checked over is byte for byte
// what it drew before RM0 (test/fixtures/phone/render-digests.json). With one, its head, its tile after the orbs, its
// empty-row button, its sheets (settings, new, helpers) and its tools under an orb's name land in place, and a plug-in
// that throws or lacks a part draws nothing there. In a made-up browser, a tap, a form or a change whose data-act starts
// rm- reaches the plug-in and nothing else does, and the plug-in hears the page's events: boot, state, sheet, settings,
// popstate and resize, through a page object with the contract's members.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const page = require('../web/phone.js');
const sheetPage = require('../web/phone-sheet.js');
const view = require('../lib/phone-view.js');
const { onlineUi, madeUpState } = require('./fixtures/phone/stand-ins');
const { renderCases } = require('./fixtures/phone/render-cases');
const DIGESTS = require('./fixtures/phone/render-digests.json');
const { bootPage } = require('./fixtures/phone/fake-page');

const digest = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);
const PAGE_KEYS = ['ui', 'setUi', 'get', 'post', 'load', 'openSheet', 'closeSheet', 'sending'];

function stubPlugin(over = {}) {
  const calls = [];
  const rm = {
    headHtml: () => '<button type="button" class="rm-gear" data-act="rm-settings">Settings</button>',
    orbsTailHtml: () => '<li class="orb rm-new">New</li>',
    emptyHtml: () => '<button type="button" class="btn" data-act="rm-new">Start a new orb</button>',
    sheetHtml: (s, ui) => (ui.sheet.kind === 'settings' ? `<div class="sheet rm-sheet">Settings ${ui.rm ? ui.rm.group : ''}</div>` : null),
    orbToolsHtml: (s, ui, v) => `<div class="rm-tools" data-view="${v.kind}"></div>`,
    onClick: (pg, el) => { calls.push(['click', el.dataset.act, pg]); return true; },
    onSubmit: (pg, form) => { calls.push(['submit', form.dataset.act]); return true; },
    onChange: (pg, el) => { calls.push(['change', el.dataset.act]); return true; },
    onEvent: (pg, name, data) => { calls.push(['event', name, data, pg]); },
    layout: win => (win && win.innerWidth >= 760 ? 'wide' : 'narrow'),
    ...over,
  };
  return { rm, calls };
}

// The plug-in is looked for on the global object, where phone-nav.js puts it in a page.
function withPlugin(t, rm) {
  globalThis.AidinalPhoneRemote = rm;
  t.after(() => { delete globalThis.AidinalPhoneRemote; });
}

test('with no plug-in, every part of every page renders byte for byte as before RM0', () => {
  assert.equal(globalThis.AidinalPhoneRemote, undefined);
  const now = Object.fromEntries(renderCases().map(c => [c.name, Object.fromEntries(Object.entries(page.render(c.ui)).map(([k, v]) => [k, digest(v)]))]));
  assert.deepEqual(Object.keys(now), Object.keys(DIGESTS), 'the same cases');
  for (const name of Object.keys(DIGESTS)) assert.deepEqual(now[name], DIGESTS[name], name);
});

test('a plug-in\'s head, tile after the orbs and empty-row button land in place', t => {
  const s = madeUpState();
  const before = page.render(onlineUi(s));
  const { rm } = stubPlugin();
  withPlugin(t, rm);
  const out = page.render(onlineUi(s));
  assert.equal(out.head, `${before.head}<button type="button" class="rm-gear" data-act="rm-settings">Settings</button>`, 'after the space switch');
  assert.equal(out.orbs, before.orbs.replace(/<\/ul>$/, '<li class="orb rm-new">New</li></ul>'), 'the last tile in the orbs row');
  assert.equal(out.needs, before.needs);
  assert.equal(out.chat, before.chat);
  const empty = page.render(onlineUi(madeUpState({ own: [], peers: [] }))).orbs;
  assert.equal(empty, '<p class="empty">No orbs are open in this space.</p><button type="button" class="btn" data-act="rm-new">Start a new orb</button>');
  assert.equal(page.render({ mode: 'pair', state: null }).orbs, '', 'no state, no tile');
});

test('a plug-in\'s first tile leads the orbs row, so it shows however many orbs are open', t => {
  const s = madeUpState();
  const before = page.render(onlineUi(s));
  withPlugin(t, { orbsLeadHtml: () => '<li class="orb rm-new">New</li>' });
  assert.equal(page.render(onlineUi(s)).orbs, before.orbs.replace(/^<ul class="orbs">/, '<ul class="orbs"><li class="orb rm-new">New</li>'));
  assert.equal(page.render(onlineUi(madeUpState({ own: [], peers: [] }))).orbs, '<p class="empty">No orbs are open in this space.</p>', 'no row, no tile');
});

test('a plug-in\'s sheet is drawn for its kinds; one it does not draw still has its title and Close', t => {
  const { rm } = stubPlugin();
  withPlugin(t, rm);
  const s = madeUpState();
  assert.equal(page.render(onlineUi(s, { sheet: { kind: 'settings', title: 'Settings' }, rm: { group: 'devices' } })).sheet, '<div class="sheet rm-sheet">Settings devices</div>');
  const plain = page.render(onlineUi(s, { sheet: { kind: 'new', title: 'New orb' } })).sheet;
  assert.match(plain, /^<div class="sheet is-remote" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">New orb<\/h2>/);
  assert.match(plain, /data-act="close">Close<\/button><\/div><\/div>$/);
  for (const kind of ['settings', 'new', 'helpers']) assert.deepEqual(sheetPage.viewOf(s, { kind }), { kind: 'remote', key: '', tab: 'plain' }, kind);
});

test('a plug-in\'s tools sit under the name of your own orb, the main orb and a teammate\'s orb, never a mock\'s or a closed one\'s', t => {
  const { rm } = stubPlugin();
  withPlugin(t, rm);
  const s = madeUpState();
  const sheet = sh => page.render(onlineUi(s, { sheet: sh })).sheet;
  assert.match(sheet({ kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates' }), /data-act="close">Close<\/button><\/div><div class="rm-tools" data-view="own"><\/div><p class="sheet-meta">/);
  assert.match(sheet({ kind: 'main', id: 'main', title: 'Main orb' }), /<\/div><div class="rm-tools" data-view="main"><\/div><div class="tabs"/);
  assert.match(sheet({ kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report' }), /<div class="rm-tools" data-view="theirs"><\/div>/);
  assert.doesNotMatch(sheet({ kind: 'mock', id: 'l2', title: 'Calendar' }), /rm-tools/);
  assert.doesNotMatch(sheet({ kind: 'orb', id: 'gone1', owner: 'sam', title: 'Gone' }), /rm-tools/);
});

test('a plug-in\'s piece beside an orb\'s name lands in the bar with the title; with none the bar is as it was', t => {
  const s = madeUpState();
  const sheet = sh => page.render(onlineUi(s, { sheet: sh })).sheet;
  const own = { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates' }, main = { kind: 'main', id: 'main', title: 'Main orb' };
  const { rm } = stubPlugin();
  withPlugin(t, rm);
  const before = { own: sheet(own), main: sheet(main) };
  globalThis.AidinalPhoneRemote = { ...rm, orbBarHtml: (st, ui, v) => (v.kind === 'theirs' ? '' : `<b class="rm-bar" data-view="${v.kind}"></b>`) };
  assert.equal(sheet(own), before.own.replace('<h2 id="sheet-h">Estimates</h2>', '<div class="sheet-title"><h2 id="sheet-h">Estimates</h2><b class="rm-bar" data-view="own"></b></div>'));
  assert.match(sheet(main), /<div class="sheet-bar"><div class="sheet-title"><h2 id="sheet-h"><i class="main-ring" aria-hidden="true"><\/i>Main orb<\/h2><b class="rm-bar" data-view="main"><\/b><\/div><button/);
  assert.doesNotMatch(sheet({ kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report' }), /sheet-title/, 'a piece that is empty leaves the bar as it was');
  assert.doesNotMatch(sheet({ kind: 'mock', id: 'l2', title: 'Calendar' }), /sheet-title|rm-bar/);
  globalThis.AidinalPhoneRemote = { ...rm, orbBarHtml: () => { throw new Error('made up'); } };
  assert.equal(sheet(own), before.own, 'one that throws draws nothing');
});

test('a plug-in that throws, or lacks a part, draws nothing there and the page is as it was', t => {
  const s = madeUpState();
  const before = page.render(onlineUi(s, { sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates' } }));
  const boom = () => { throw new Error('made-up fault'); };
  withPlugin(t, { headHtml: boom, orbsTailHtml: boom, orbToolsHtml: boom, sheetHtml: boom, emptyHtml: () => 42 });
  assert.deepEqual(page.render(onlineUi(s, { sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates' } })), before);
  assert.equal(page.render(onlineUi(madeUpState({ own: [], peers: [] }))).orbs, '<p class="empty">No orbs are open in this space.</p>', 'only a string is drawn');
});

// ---------- in a made-up browser ----------

async function onlinePage(t, plugin, opts = {}) {
  if (plugin) withPlugin(t, plugin);
  const b = bootPage(opts);
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await b.flush();
  assert.equal(b.p.ui.mode, 'online');
  return b;
}

const events = calls => calls.filter(c => c[0] === 'event').map(c => c[1]);

test('a tap, a form and a change whose data-act starts rm- reach the plug-in, with the page; nothing else does', async t => {
  const { rm, calls } = stubPlugin();
  const b = await onlinePage(t, rm);
  b.tap({ act: 'rm-settings' });
  const [, act, pg] = calls.find(c => c[0] === 'click');
  assert.equal(act, 'rm-settings');
  assert.deepEqual(PAGE_KEYS.filter(k => !(k in pg)), [], 'the page object has every member the contract names');
  assert.equal(pg.ui, b.p.ui, 'ui is the page\'s own, as it is now');
  b.tap({ act: 'cancel' });
  assert.equal(calls.filter(c => c[0] === 'click').length, 1, 'a tap of the page\'s own goes to the page');
  b.click({ closest: () => ({ tagName: 'FORM', dataset: { act: 'rm-x' } }) });
  assert.equal(calls.filter(c => c[0] === 'click').length, 1, 'a form is never tapped');
  b.p.app.fire('submit', { target: { dataset: { act: 'rm-save' }, querySelector: () => null }, preventDefault() {} });
  b.p.app.fire('change', { target: { dataset: { act: 'rm-jiggle' }, matches: () => false } });
  assert.deepEqual(calls.filter(c => c[0] !== 'click' && c[0] !== 'event'), [['submit', 'rm-save'], ['change', 'rm-jiggle']]);
});

test('with no plug-in, an rm- tap, form or change does nothing and throws nothing', async t => {
  const b = await onlinePage(t, null);
  assert.doesNotThrow(() => b.tap({ act: 'rm-settings' }));
  assert.doesNotThrow(() => b.p.app.fire('submit', { target: { dataset: { act: 'rm-save' }, querySelector: () => null }, preventDefault() {} }));
  assert.doesNotThrow(() => b.p.app.fire('change', { target: { dataset: { act: 'rm-jiggle' }, matches: () => false } }));
  assert.equal(b.p.app.dataset.layout, undefined, 'no plug-in, no layout mark');
});

test('the plug-in hears boot and each state, and a settings event from the stream', async t => {
  const { rm, calls } = stubPlugin();
  const b = await onlinePage(t, rm);
  assert.deepEqual(events(calls).slice(0, 2), ['boot', 'state']);
  const boot = calls.find(c => c[1] === 'boot');
  assert.equal(boot[3].win, b.p.win, 'the page carries its window for the plug-in');
  b.streams[0].fire('settings', { data: '{"at":5}' });
  assert.deepEqual(calls.filter(c => c[1] === 'settings').map(c => c[2]), [{ at: 5 }]);
  b.streams[0].fire('settings', { data: 'not json' });
  assert.deepEqual(calls.filter(c => c[1] === 'settings').map(c => c[2]), [{ at: 5 }, {}], 'words that are not JSON give nothing');
});

test('the plug-in opens and closes its own sheets through the page, and hears every sheet that opens or closes', async t => {
  const { rm, calls } = stubPlugin();
  const b = await onlinePage(t, rm);
  b.tap({ act: 'rm-settings' });
  const pg = calls.find(c => c[0] === 'click')[2];
  pg.setUi({ rm: { group: 'devices' } });
  assert.deepEqual(b.p.ui.rm, { group: 'devices' });
  pg.openSheet({ kind: 'settings', title: 'Settings' }, '[data-act="rm-settings"]');
  assert.deepEqual(b.p.ui.sheet, { kind: 'settings', title: 'Settings' });
  assert.equal(b.parts.sheet.innerHTML, '<div class="sheet rm-sheet">Settings devices</div>');
  pg.closeSheet();
  assert.equal(b.p.ui.sheet, null);
  b.tap({ act: 'main' });
  const sheets = calls.filter(c => c[1] === 'sheet').map(c => [c[2].sheet ? c[2].sheet.kind : null, c[2].was ? c[2].was.kind : null]);
  assert.deepEqual(sheets, [['settings', null], [null, 'settings'], ['main', null]]);
});

test('the plug-in asks the computer through the page: the page\'s mark goes with each look, and a 401 asks to pair', async t => {
  const { rm, calls } = stubPlugin();
  const b = await onlinePage(t, rm);
  b.tap({ act: 'rm-settings' });
  const pg = calls.find(c => c[0] === 'click')[2];
  const got = pg.get('/api/phone/settings?group=account', { etag: '"abc"' });
  await b.flush();
  const [look] = b.pending('/api/phone/settings');
  assert.equal(look.init.headers[Object.keys(view.PAGE_HEADERS)[0]], Object.values(view.PAGE_HEADERS)[0]);
  assert.equal(look.init.headers['if-none-match'], '"abc"');
  look.answer(200, { v: 1 });
  assert.deepEqual(await got, { status: 200, json: { v: 1 }, etag: '' });
  const sent = pg.post('/api/phone/settings', { key: 'look.jiggle', value: 0.5 });
  await b.flush();
  const [write] = b.pending('/api/phone/settings').filter(c => c.init.method === 'POST');
  assert.deepEqual(JSON.parse(write.init.body), { key: 'look.jiggle', value: 0.5 });
  write.answer(401, { error: 'Pair this phone first.' });
  assert.equal((await sent).status, 401);
  await b.flush();
  assert.equal(b.p.ui.mode, 'pair', 'a page no longer paired asks for the code');
});

test('the page marks the plug-in\'s layout, and tells it of Back and of a new window size', async t => {
  const { rm, calls } = stubPlugin();
  const b = await onlinePage(t, rm, { win: { innerWidth: 390, location: { hash: '#settings/devices' } } });
  assert.equal(b.p.app.dataset.layout, 'narrow');
  b.p.win.innerWidth = 1024;
  b.fire('resize');
  assert.equal(b.p.app.dataset.layout, 'wide');
  b.fire('popstate');
  assert.deepEqual(calls.filter(c => c[1] === 'popstate' || c[1] === 'resize').map(c => [c[1], c[2]]), [['resize', {}], ['popstate', { hash: '#settings/devices' }]]);
});
