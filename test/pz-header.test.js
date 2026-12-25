'use strict';
// PZ decisions 15, 16 and 17 (contracts C6, C7 and C8): the model chip sits beside the title on an orb's sheet, in the
// sheet's bar, and beside "Main orb" on the home, so nothing is pushed so far down; the model menu still opens from the
// orb's controls, right under the bar, and nothing draws over it; the phone page's viewport tag holds maximum-scale=1.
// Pure HTML and CSS text under Node, then the real navigation, orb tools and model chip in a made-up browser. Every
// name is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const page = require('../web/phone.js');
const sheetPage = require('../web/phone-sheet.js');
const mainPage = require('../web/phone-main.js');
const chip = require('../web/phone-model-chip.js');
const tools = require('../web/phone-orb-tools.js');
const nav = require('../web/phone-nav.js');
const navLook = require('../web/phone-nav-look.js');
const { madeUpState, onlineUi, deepFreeze } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const ROOT = path.join(__dirname, '..');
const PHONE_HTML = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
const OWN = Object.freeze({ kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' });
const MAIN = Object.freeze({ kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' });
const THEIRS = Object.freeze({ kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report', tab: 'plain' });
const MOCK = Object.freeze({ kind: 'mock', id: 'l2', title: 'Calendar' });
const MENU = deepFreeze({ current: 'opus', items: [
  { id: 'fable', name: 'Fable', short: 'Fable', full: 'Claude Fable 5.2', kind: 'claude', color: '#e2620e', on: true, say: '' },
  { id: 'opus', name: 'Opus', short: 'Opus', full: 'Claude Opus 5.6', kind: 'claude', color: '#7c3aed', on: true, say: '' },
] });
const STATE = madeUpState();
const keyOf = sh => (sh.kind === 'main' ? 'main' : sh.owner === 'sam' ? sh.id : `peer:${sh.owner}:${sh.id}`);
const uiFor = (sh, t = {}, state = STATE) => deepFreeze({ state, sheet: sh, rm: { tools: { key: keyOf(sh), ...t } } });
const barOf = (sh, t, state) => { const ui = uiFor(sh, t, state); return tools.barHtml(sheetPage.viewOf(ui.state, sh), ui); };
const htmlOf = (sh, t, state) => { const ui = uiFor(sh, t, state); return tools.html(sheetPage.viewOf(ui.state, sh), ui); };

// ---------- CSS as rules ----------

// Every rule's selector and declarations, the ones inside a media query marked with it. Enough for the short, flat CSS
// the phone's files carry.
function rulesOf(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const media = [...text.matchAll(/@media([^{]*)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map(m => ({ at: m.index, end: m.index + m[0].length, query: m[1].trim(), body: m[2] }));
  const rules = [];
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].replace(/^[\s\S]*@media[^{]*$/, '').trim(), inside = media.find(q => m.index >= q.at && m.index < q.end);
    if (selector && !selector.startsWith('@')) rules.push({ selector, body: m[2], media: inside ? inside.query : '' });
  }
  return rules;
}
const styleOf = html => [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const PAGE_RULES = rulesOf(styleOf(PHONE_HTML));
function cssOf(mod) {
  const added = [];
  const doc = { head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: id => added.find(e => e.id === id) || null };
  mod.style(doc);
  return added.map(e => e.textContent).join('\n');
}
const TOOL_RULES = rulesOf(cssOf(tools));
const ALL_RULES = [...PAGE_RULES, ...TOOL_RULES, ...rulesOf(navLook.CSS)];
const lastPart = sel => sel.split(/\s+|>|\+|~/).filter(Boolean).pop() || '';
// A rule that styles the element itself, not something inside it.
const rulesFor = (rules, name) => rules.filter(r => r.selector.split(',').some(s => lastPart(s.trim()).replace(/:[a-z-]+(\([^)]*\))?/g, '') === name));
const decl = (body, prop) => { const m = new RegExp(`(?:^|;|\\s)${prop.replace(/[-]/g, '\\-')}\\s*:\\s*([^;]+)`).exec(body); return m ? m[1].trim() : null; };

// ---------- the sheet's frame ----------

test('frameHtml without a piece beside the title draws byte for byte what it drew before', () => {
  const before = o => `<div class="sheet${o.cls ? ` ${o.cls}` : ''}" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">${o.title || ''}</h2>`
    + `<button type="button" class="btn" data-act="close">Close</button></div>${o.head || ''}${o.body || ''}</div>`;
  for (const o of [{ title: 'Settings', cls: 'is-remote is-settings', body: '<p>x</p>' }, { title: 'Estimates', head: '<div class="rmt"></div>', body: '<p>y</p>' }, {}]) {
    assert.equal(sheetPage.frameHtml(o), before(o));
    for (const aside of ['', undefined, null, 7, { html: 'x' }, ['x']]) assert.equal(sheetPage.frameHtml({ ...o, aside }), before(o), JSON.stringify(aside));
  }
});

test('frameHtml with a piece beside the title puts the title and the piece in one group, then Close', () => {
  const html = sheetPage.frameHtml({ title: 'Estimates', head: '<div class="rmt"></div>', body: '<p>b</p>', aside: '<b class="chip"></b>' });
  assert.equal(html, '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><div class="sheet-title"><h2 id="sheet-h">Estimates</h2>'
    + '<b class="chip"></b></div><button type="button" class="btn" data-act="close">Close</button></div><div class="rmt"></div><p>b</p></div>');
});

test('sheetHtml asks the bar callback for an orb\'s sheet and the main orb\'s, never for a mock, and takes only a string', () => {
  const seen = [];
  const bar = v => { seen.push(v.kind); return `<b class="chip" data-kind="${v.kind}"></b>`; };
  const draw = (sh, b) => sheetPage.sheetHtml(STATE, { sheet: sh }, true, () => '#2563eb', () => '<div class="rmt"></div>', b);
  assert.match(draw(OWN, bar), /<div class="sheet-bar"><div class="sheet-title"><h2 id="sheet-h">Estimates<\/h2><b class="chip" data-kind="own"><\/b><\/div><button type="button" class="btn" data-act="close">Close<\/button><\/div><div class="rmt"><\/div>/);
  assert.match(draw(MAIN, bar), /<div class="sheet-title"><h2 id="sheet-h"><i class="main-ring" aria-hidden="true"><\/i>Main orb<\/h2><b class="chip" data-kind="main"><\/b><\/div>/);
  assert.doesNotMatch(draw(MOCK, bar), /sheet-title|chip/);
  assert.deepEqual(seen, ['own', 'main']);
  assert.equal(draw(OWN, () => null), draw(OWN, undefined), 'no string, no group');
  assert.equal(draw(OWN, () => ''), sheetPage.sheetHtml(STATE, { sheet: OWN }, true, () => '#2563eb', () => '<div class="rmt"></div>'), 'an empty piece draws the sheet as before');
});

// ---------- the orb tools: the chip goes to the bar ----------

test('barHtml is your own orb\'s chip and the main orb\'s, and nothing for a teammate\'s orb or with no controls', () => {
  assert.equal(barOf(OWN), '<button type="button" class="rmt-chip" data-act="rm-tool-model" aria-haspopup="menu" aria-expanded="false" aria-label="The model, Fable. Press to switch it in the same chat.">'
    + '<span class="rmt-clabel">Model</span><i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"></i><span class="rmt-cname">Fable</span><i class="rmt-chev" aria-hidden="true"></i></button>');
  assert.match(barOf(OWN, { model: MENU, menu: 'model' }), /^<button type="button" class="rmt-chip" data-act="rm-tool-model" aria-haspopup="menu" aria-expanded="true" aria-label="The model, Opus\./);
  assert.match(barOf(MAIN, { model: MENU }), /^<button type="button" class="rmt-chip" data-act="rm-tool-model"[^>]*><span class="rmt-clabel">Model<\/span><i class="rmt-dot" style="--c:#7c3aed"/);
  assert.equal(barOf(THEIRS), '', 'a teammate\'s orb has no chip');
  assert.equal(barOf(MAIN, {}, madeUpState({ hub: null })), '', 'a main orb that is not running has none');
  assert.equal(barOf({ kind: 'orb', id: 'gone1', owner: 'sam', title: 'Gone' }), '', 'an orb that closed has none');
  assert.equal(tools.barHtml(null, {}), '');
  assert.equal(tools.barHtml(null, null), '');
});

test('the row no longer draws the chip, and the model menu stays in the controls', () => {
  for (const sh of [OWN, MAIN]) {
    const html = htmlOf(sh, { model: MENU });
    assert.match(html, /^<div class="rmt" data-rm="tools"><div class="rmt-row">/, sh.kind);
    assert.doesNotMatch(html, /rmt-chip|rmt-mrow|rm-tool-model/, sh.kind);
  }
  const open = htmlOf(OWN, { model: MENU, menu: 'model' });
  assert.match(open, /<button type="button" class="rmt-scrim" data-act="rm-tool-dismiss" aria-label="Close the menu" tabindex="-1"><\/button><div class="rmt-pop" role="menu" aria-label="Switch the model">/);
  assert.match(htmlOf(OWN, { menu: 'more' }), /<div class="rmt-pop rmt-low rmt-small" role="menu" aria-label="More">/);
});

test('the chip in the bar rises over the menu\'s dimming, the menus open under the bar and above the row, and the line under the name is gone', () => {
  // the row's own rules (the chip module's come first in the same document and style the menus' look)
  const one = sel => TOOL_RULES.find(r => r.selector === sel && !r.media && decl(r.body, sel === '.rmt-pop' ? 'position' : 'z-index') !== null) || TOOL_RULES.find(r => r.selector === sel && !r.media) || { body: '' };
  const placed = one('.sheet-title .rmt-chip');
  assert.equal(decl(placed.body, 'position'), 'relative');
  assert.equal(decl(placed.body, 'z-index'), '7', 'above .rmt (6) and its scrim, in the sheet\'s own stacking context');
  assert.equal(decl(placed.body, 'flex'), 'none');
  assert.equal(decl(placed.body, 'max-width'), 'min(56%,170px)');
  assert.equal(decl(one('.rmt').body, 'z-index'), '6');
  assert.equal(decl(one('.rmt-row').body, 'z-index'), '3');
  const pop = one('.rmt-pop');
  assert.equal(decl(pop.body, 'z-index'), '4', 'above the row (3), so the row never draws over the open menu');
  assert.equal(decl(pop.body, 'top'), '0', 'the model menu opens right under the bar, over the row');
  assert.equal(decl(one('.rmt-low').body, 'top'), '52px', 'the others under the row');
  assert.ok(!TOOL_RULES.some(r => /rmt-mrow/.test(r.selector)), 'the chip\'s own line and its CSS are gone');
});

// Found in PZ-INT's pass on the real page: the chip is held to 56 percent of the title group, so with its word the main
// orb's chip cut Sonnet to "Son..." at 375 and 390 px and Fable under 375 px; its word now goes as an own orb's does.
test('the chip\'s words hide in the bar on a phone by media queries, the main orb\'s as an own orb\'s, and only the dot and chevron below', () => {
  const css = cssOf(tools);
  assert.match(css, /@media \(max-width:511px\)\{\.sheet-title \.rmt-clabel\{display:none\}\}/);
  assert.doesNotMatch(css, /is-main/, 'no word rule of the main orb\'s own: its name never ends in an ellipsis for the word');
  assert.match(css, /@media \(max-width:339px\)\{\.sheet-title \.rmt-clabel,\.sheet-title \.rmt-cname\{display:none\}\}/);
  assert.doesNotMatch(css, /@container[^{]*\{[^}]*sheet-(title|bar)/, 'never a container query for the bar');
  // docked on the right of two panes, the pane is 474 px narrower than the window, so the same widths move by that much
  const wide = '.app[data-layout="wide"]';
  assert.ok(rulesOf(navLook.CSS).some(r => r.media === '(max-width:953px)' && r.selector === `${wide} .sheet-title .rmt-clabel` && decl(r.body, 'display') === 'none'),
    'docked, the main orb\'s chip drops its word where an own orb\'s does');
  assert.doesNotMatch(navLook.CSS, /is-main \.sheet-title/);
  assert.ok(rulesOf(navLook.CSS).some(r => r.media === '(max-width:781px)' && r.selector === `${wide} .sheet-title .rmt-clabel, ${wide} .sheet-title .rmt-cname` && decl(r.body, 'display') === 'none'));
  assert.doesNotMatch(navLook.CSS, /@container/);
});

test('the bar and the title group never become a stacking context or a container, and the title may take two lines', () => {
  const STACKING = ['z-index', 'transform', 'opacity', 'filter', 'contain', 'container', 'container-type', 'container-name', 'will-change', 'isolation', 'backdrop-filter', '-webkit-backdrop-filter'];
  for (const name of ['.sheet-bar', '.sheet-title']) {
    const own = rulesFor(ALL_RULES, name);
    assert.ok(own.length > 0, name);
    for (const r of own) for (const p of STACKING) assert.equal(decl(r.body, p), null, `${r.selector} sets ${p}`);
  }
  for (const r of rulesFor(ALL_RULES, '.main-head')) for (const p of ['container', 'container-type', 'container-name']) assert.equal(decl(r.body, p), null, `${r.selector} sets ${p}`);
  const group = PAGE_RULES.find(r => r.selector === '.sheet-title');
  assert.deepEqual(['display', 'align-items', 'gap', 'min-width', 'flex'].map(p => decl(group.body, p)), ['flex', 'center', '8px', '0', '1 1 auto']);
  const h2 = PAGE_RULES.find(r => r.selector === '.sheet-title h2');
  assert.deepEqual(['flex', 'display', '-webkit-box-orient', '-webkit-line-clamp', 'white-space', 'overflow-wrap'].map(p => decl(h2.body, p)),
    ['0 1 auto', '-webkit-box', 'vertical', '2', 'normal', 'anywhere']);
  const bar = PAGE_RULES.find(r => r.selector === '.sheet-bar');
  assert.equal(decl(bar.body, 'min-height'), '56px', 'two lines of 21 px at 1.2 fit the bar');
  assert.match(PAGE_RULES.find(r => r.selector === '.sheet-bar h2').body, /font:normal 21px\/1\.2 Georgia/);
});

// ---------- the home's head ----------

test('the home\'s main orb with a chip: the name button, the chip beside it, and Open as a second target; without one, as it was', () => {
  const html = mainPage.mainHtml(STATE, {}, { chip: '<div class="main-model">C</div>' });
  assert.match(html, /<div class="main-head"><button type="button" class="main-open" data-act="main" aria-label="Open the main orb full screen"><i class="main-ring" aria-hidden="true"><\/i><span class="main-name">Main orb<\/span><\/button><div class="main-model">C<\/div><span class="main-go" data-act="main" aria-hidden="true">Open<svg class="go"[^>]*>.*?<\/svg><\/span><\/div><div class="tabs"/);
  const bare = mainPage.mainHtml(STATE, {});
  assert.match(bare, /<button type="button" class="main-open" data-act="main" aria-label="Open the main orb full screen"><i class="main-ring" aria-hidden="true"><\/i><span class="main-name">Main orb<\/span><span class="main-go">Open<svg class="go"[^>]*>.*?<\/svg><\/span><\/button><div class="tabs"/);
  assert.doesNotMatch(bare, /main-head/);
  for (const chipHtml of ['', undefined, null, 3]) assert.equal(mainPage.mainHtml(STATE, {}, { chip: chipHtml }), bare, String(chipHtml));
  assert.doesNotMatch(mainPage.mainHtml(madeUpState({ hub: null }), {}, { chip: '<div class="main-model">C</div>' }), /main-head|main-model/);
  assert.equal((html.match(/<button /g) || []).length, (bare.match(/<button /g) || []).length, 'one named button: Open is not a second one');
});

test('the home\'s head is one row that wraps, its chip beside the name, Model hidden on a small phone, a held line under the row', () => {
  const one = sel => PAGE_RULES.find(r => r.selector === sel && !r.media);
  const head = one('.main-head');
  assert.deepEqual(['display', 'align-items', 'flex-wrap', 'gap'].map(p => decl(head.body, p)), ['flex', 'center', 'wrap', '8px']);
  assert.equal(decl(one('.main-head .main-model').body, 'display'), 'contents');
  const held = one('.main-head .rmt-held');
  assert.ok(Number(decl(held.body, 'order')) > 0, 'the held line comes last');
  assert.equal(decl(held.body, 'flex-basis'), '100%');
  assert.ok(PAGE_RULES.some(r => r.media === '(max-width:375px)' && r.selector === '.main-head .rmt-clabel' && decl(r.body, 'display') === 'none'), 'Model hides up to 375 px');
  assert.equal(decl(one('.main-head .main-go').body, 'cursor'), 'pointer');
});

// ---------- the viewport tag ----------

test('the phone page\'s viewport tag holds maximum-scale=1, so a 12 px field never zooms the page', () => {
  assert.match(PHONE_HTML, /<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">/);
  assert.equal((PHONE_HTML.match(/name="viewport"/g) || []).length, 1);
});

// ---------- the navigation and the page ----------

function withModules(t, more = {}) {
  globalThis.AidinalPhoneOrbTools = tools;
  globalThis.AidinalPhoneModelChip = chip;
  globalThis.AidinalPhoneRemote = nav;
  Object.assign(globalThis, more);
  t.after(() => { for (const k of ['AidinalPhoneOrbTools', 'AidinalPhoneModelChip', 'AidinalPhoneRemote', ...Object.keys(more)]) delete globalThis[k]; });
}

test('orbBarHtml hands the orb tools\' bar piece the view with its orb, and draws nothing without them', t => {
  const ui = onlineUi(STATE, { sheet: OWN });
  assert.equal(nav.orbBarHtml(STATE, ui, { kind: 'own', key: 'o1', tab: 'plain' }), '', 'no orb tools loaded');
  const seen = [];
  withModules(t, { AidinalPhoneOrbTools: { barHtml: (v, u) => { seen.push([v.kind, v.orb && v.orb.name, u.sheet.id]); return `<b>${v.kind}</b>`; }, html: () => '', act: () => false, style() {} } });
  assert.equal(nav.orbBarHtml(STATE, ui, { kind: 'own', key: 'o1', tab: 'plain' }), '<b>own</b>');
  assert.equal(nav.orbBarHtml(STATE, onlineUi(STATE, { sheet: MAIN }), { kind: 'main', key: 'main', tab: 'plain' }), '<b>main</b>');
  assert.deepEqual(seen, [['own', 'Estimates', 'o1'], ['main', 'Main orb', 'main']]);
  assert.equal(nav.orbBarHtml(STATE, ui, null), '');
  globalThis.AidinalPhoneOrbTools = { barHtml: () => { throw new Error('made up'); }, html: () => '' };
  assert.equal(nav.orbBarHtml(STATE, ui, { kind: 'own', key: 'o1', tab: 'plain' }), '', 'a part that throws draws nothing');
});

test('with the remote, an own orb\'s sheet and the main orb\'s carry the chip beside the title; a teammate\'s and Settings do not', t => {
  const before = sh => page.render(deepFreeze(onlineUi(STATE, { sheet: sh }))).sheet;
  const plain = { own: before(OWN), theirs: before(THEIRS) };
  withModules(t);
  const draw = (sh, rm = {}) => page.render(deepFreeze(onlineUi(STATE, { sheet: sh, rm }))).sheet;
  const own = draw(OWN, { tools: { key: 'o1', model: MENU } });
  assert.match(own, /<div class="sheet-bar"><div class="sheet-title"><h2 id="sheet-h">Estimates<\/h2><button type="button" class="rmt-chip" data-act="rm-tool-model"[^>]*>.*?<span class="rmt-cname">Opus<\/span>.*?<\/button><\/div><button type="button" class="btn" data-act="close">Close<\/button><\/div><div class="rmt" data-rm="tools"><div class="rmt-row">/);
  assert.equal((own.match(/class="rmt-chip/g) || []).length, 1, 'one chip, in the bar');
  assert.match(draw(MAIN, { tools: { key: 'main', model: MENU } }), /<div class="sheet-title"><h2 id="sheet-h"><i class="main-ring" aria-hidden="true"><\/i>Main orb<\/h2><button type="button" class="rmt-chip"/);
  const theirs = draw(THEIRS);
  assert.doesNotMatch(theirs, /sheet-title|rmt-chip/);
  assert.match(theirs, /<div class="sheet-bar"><h2 id="sheet-h">Owner report<\/h2><button type="button" class="btn" data-act="close">Close<\/button><\/div><div class="rmt" data-rm="tools">/);
  assert.doesNotMatch(draw({ kind: 'settings', id: 'settings', title: 'Settings', group: 'account' }), /sheet-title/);
  delete globalThis.AidinalPhoneRemote;
  assert.equal(before(OWN), plain.own, 'without the remote the sheet is drawn exactly as before');
  assert.equal(before(THEIRS), plain.theirs);
});

test('in a made-up browser, the chip in the bar opens the menu in the controls and a press on it again closes it', async t => {
  withModules(t);
  const b = bootPage({ win: { history: { pushState() {}, replaceState() {}, back() {}, state: null }, location: { pathname: '/phone', search: '', hash: '' }, innerWidth: 390 } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, STATE);
  await b.flush();
  b.tap({ act: 'orb', orb: '0' });
  await b.flush();
  b.pending('/api/phone/orb/o1/model')[0].answer(200, { ...MENU, current: 'fable' });
  await b.flush();
  assert.match(b.parts.sheet.innerHTML, /<div class="sheet-title"><h2 id="sheet-h">Estimates<\/h2><button type="button" class="rmt-chip" data-act="rm-tool-model" aria-haspopup="menu" aria-expanded="false"/);
  b.tap({ act: 'rm-tool-model' });
  await b.flush();
  const looks = b.pending('/api/phone/orb/o1/model');
  if (looks.length) { looks[0].answer(200, { ...MENU, current: 'fable' }); await b.flush(); }
  const open = b.parts.sheet.innerHTML;
  assert.match(open, /<div class="sheet-title"><h2 id="sheet-h">Estimates<\/h2><button type="button" class="rmt-chip" data-act="rm-tool-model" aria-haspopup="menu" aria-expanded="true"/);
  assert.match(open, /<div class="rmt" data-rm="tools"><div class="rmt-row">.*<button type="button" class="rmt-scrim" data-act="rm-tool-dismiss"[^>]*><\/button><div class="rmt-pop" role="menu" aria-label="Switch the model">/);
  b.tap({ act: 'rm-tool-model' });
  await b.flush();
  assert.doesNotMatch(b.parts.sheet.innerHTML, /rmt-pop/, 'the lit chip closes its own menu');
});
