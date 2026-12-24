'use strict';
// PX decision 3: a model dropdown on every own orb on the phone (web/phone-model-chip.js). The chip and its menu are
// one piece of code for an orb's sheet (web/phone-orb-tools.js) and the home: the main orb's chip under its name, and
// each own orb's model under its name in the orbs row, which opens the same menu without opening the sheet. A pick goes
// through the model route, the computer's own switch (MS); the chip says Switching to <name> until done, and a switch
// on its way is asked again every 3 s. Teammates' orbs get nothing. Pure HTML under Node, presses through a made-up
// page (test/fixtures/phone/rm6-page.js); every name and number is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const chip = require('../web/phone-model-chip.js');
const { madeUpState, deepFreeze } = require('./fixtures/phone/stand-ins');
const { fakePage, fakeClock, button, ok } = require('./fixtures/phone/rm6-page');

const MENU = deepFreeze({ current: 'fable', items: [
  { id: 'fable', name: 'Fable', short: 'Fable', full: 'Claude Fable 5.2', kind: 'claude', color: '#e2620e', on: true, say: '' },
  { id: 'opus', name: 'Opus', short: 'Opus', full: 'Claude Opus 5.6', kind: 'claude', color: '#7c3aed', on: true, say: '' },
  { id: 'sonnet', name: 'Sonnet', short: 'Sonnet', full: 'Claude Sonnet 5.5', kind: 'claude', color: '#2563eb', on: false, say: 'No account on this computer has Sonnet left now.' },
  { id: 'qwen27', name: 'Qwen 27B', short: 'Qwen 27B', full: 'Qwen 3.8 27B', kind: 'local', color: '#0e9e90', on: true, say: '' },
] });
const MAIN_MENU = deepFreeze({ ...MENU, current: 'opus', items: MENU.items.map(i => (i.kind === 'local' ? { ...i, on: false, say: 'The main orb runs on Claude models only.' } : i)) });
const PENDING = deepFreeze({ ...MENU, pending: 'opus' });
const HELD = deepFreeze({ ...MENU, pending: 'opus', held: 'turn', heldSay: 'Switches to Opus when this turn ends.' });

const STATE = madeUpState();
const own = id => STATE.orbs.find(o => o.id === id);
const uiWith = (home = {}, state = STATE) => deepFreeze({ state, sheet: null, rm: { home } });
const pageWith = (home = {}, answers = {}, state = STATE) => fakePage({ ui: { state, sheet: null, rm: { home } }, answers });
const H = page => page.ui.rm.home;
const slot = (page, key) => H(page).orbs[key];

// ---------- the chip and the menu ----------

test('the chip says Model, the model\'s dot and short name, and is plainly a dropdown', () => {
  const html = chip.chipHtml({ m: MENU, act: 'rm-tool-model', expanded: false });
  assert.equal(html, '<button type="button" class="rmt-chip" data-act="rm-tool-model" aria-haspopup="menu" aria-expanded="false" aria-label="The model, Fable. Press to switch it in the same chat.">'
    + '<span class="rmt-clabel">Model</span><i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"></i><span class="rmt-cname">Fable</span><i class="rmt-chev" aria-hidden="true"></i></button>');
  assert.match(chip.chipHtml({ m: null, name: 'Qwen 27B', color: '#0E9E90', act: 'rm-model-open', data: ' data-orb="o2"', expanded: true }),
    /data-act="rm-model-open" data-orb="o2" aria-haspopup="menu" aria-expanded="true" aria-label="The model, Qwen 27B\.[^"]*"><span class="rmt-clabel">Model<\/span><i class="rmt-dot" style="--c:#0e9e90"/,
    'before the menu answers, the name and colour the state knows');
  assert.match(chip.chipHtml({ m: null, act: 'rm-model-open' }), /aria-label="Switch the model\."><span class="rmt-clabel">Model<\/span><i class="rmt-chev"/, 'with no name known yet, Model alone');
});

test('a switch on its way says Switching to its name, quiet while held, until it is done', () => {
  const pending = chip.chipHtml({ m: PENDING, act: 'rm-tool-model' });
  assert.match(pending, /class="rmt-chip pending"[^>]*aria-label="Switching to Opus\. Press to pick again\."><span class="rmt-clabel">Switching to<\/span><i class="rmt-dot" style="--c:#7c3aed" aria-hidden="true"><\/i><span class="rmt-cname">Opus<\/span>/);
  assert.match(chip.chipHtml({ m: HELD, act: 'rm-tool-model' }), /class="rmt-chip held"[^>]*aria-label="Switches to Opus when this turn ends\. Press to pick again\."><span class="rmt-clabel">Switching to<\/span>/);
  assert.match(chip.chipHtml({ m: { ...MENU, pending: 'fable' }, act: 'x' }), /class="rmt-chip"[^>]*><span class="rmt-clabel">Model<\/span>/, 'a switch to the model it runs is no switch');
});

test('the menu groups the models, ticks the current one, and dims one that cannot be picked with its reason', () => {
  const html = chip.menuHtml(MENU, 'rm-model-pick');
  assert.ok(html.startsWith('<h4>Claude</h4>'));
  assert.match(html, /role="menuitemradio" aria-checked="true" data-act="rm-model-pick" data-model="fable"><i class="rmt-tick" aria-hidden="true"><\/i><i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"><\/i><span class="rmt-iname">Fable<\/span><span class="rmt-ifull">Claude Fable 5\.2<\/span><\/button>/);
  assert.match(html, /data-model="sonnet" disabled>.*<span class="rmt-isay">No account on this computer has Sonnet left now\.<\/span>/);
  assert.ok(html.indexOf('<h4>On this computer</h4>') > html.indexOf('data-model="sonnet"'));
  assert.match(chip.menuHtml(PENDING, 'x'), /class="rmt-item going"[^>]*data-model="opus">.*<span class="rmt-isay">Switching to Opus\.<\/span>/);
  assert.match(chip.menuHtml(MENU, 'x', true), /data-model="opus" disabled>/, 'while a pick is on its way nothing else is picked');
});

// ---------- the home: the main orb's chip and each own orb's model ----------

test('the main orb\'s chip sits on the home while it runs, with the name its route gave; none while it is not running', () => {
  assert.match(chip.mainHtml(STATE, uiWith()), /^<div class="main-model"><button type="button" class="rmt-chip" data-act="rm-model-open" data-orb="main" aria-haspopup="menu" aria-expanded="false" aria-label="Switch the model\.">/);
  const named = chip.mainHtml(STATE, uiWith({ orbs: { main: { model: MAIN_MENU } } }));
  assert.match(named, /<span class="rmt-clabel">Model<\/span><i class="rmt-dot" style="--c:#7c3aed" aria-hidden="true"><\/i><span class="rmt-cname">Opus<\/span>/);
  assert.doesNotMatch(named, /rmt-pop/, 'its menu is closed');
  assert.equal(chip.mainHtml(madeUpState({ hub: null }), uiWith()), '');
  const held = chip.mainHtml(STATE, uiWith({ orbs: { main: { model: { ...MAIN_MENU, current: 'fable', pending: 'opus', held: 'turn', heldSay: 'Switches to Opus when this turn ends.' } } } }));
  assert.match(held, /<p class="rmt-held" role="status"><i class="rmt-wait-dot" aria-hidden="true"><\/i>Switches to Opus when this turn ends\.<\/p>/);
});

test('the main orb\'s menu opens over the home with its name, and local models dimmed with the computer\'s reason; its chip says it is open', () => {
  const ui = uiWith({ open: 'main', orbs: { main: { model: MAIN_MENU } } }), html = chip.homeMenuHtml(STATE, ui);
  assert.match(chip.mainHtml(STATE, ui), /aria-expanded="true"/);
  assert.doesNotMatch(chip.mainHtml(STATE, ui), /rmt-float/, 'the menu is drawn in its own part, never with the chip');
  assert.match(html, /<button type="button" class="rmt-scrim rmc-scrim" data-act="rm-model-dismiss" aria-label="Close the menu" tabindex="-1"><\/button><div class="rmt-pop rmt-float" role="menu" aria-label="Switch the model of Main orb">/);
  assert.match(html, /<div class="rmt-for"><p class="rmt-forname">Main orb<\/p><p class="rmt-forsay">A switch keeps the same chat\.<\/p><\/div>/);
  assert.match(html, /data-act="rm-model-pick" data-model="qwen27" disabled>.*The main orb runs on Claude models only\./);
  assert.match(chip.homeMenuHtml(STATE, uiWith({ open: 'main' })), /<p class="rmt-wait" role="status">Asking the computer\.<\/p>/, 'before the route answers');
  assert.match(chip.homeMenuHtml(STATE, uiWith({ open: 'main', orbs: { main: { error: 'Covort cannot be reached right now.' } } })), /<p class="rmc-bad" role="alert">Covort cannot be reached right now\.<\/p>(?!<p class="rmt-wait")/);
});

test('each own orb shows its model\'s short name under its title, its dot, a press away from the menu; a teammate\'s none', () => {
  const html = chip.rowHtml(own('o1'), uiWith());
  assert.equal(html, '<button type="button" class="orb-model" data-act="rm-model-open" data-orb="o1" aria-haspopup="menu" aria-expanded="false" aria-label="The model of Estimates, Fable. Press to switch it.">'
    + '<i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"></i><span class="orb-mname">Fable</span><i class="rmt-chev" aria-hidden="true"></i></button>');
  assert.match(chip.rowHtml(own('o2'), uiWith()), /<span class="orb-mname">Qwen 27B<\/span>/, 'the model\'s own short name, not the words its status gave');
  assert.equal(chip.rowHtml(STATE.orbs.find(o => o.own !== true), uiWith()), '', 'a teammate\'s orb has no switch');
  const going = chip.rowHtml(own('o1'), uiWith({ open: 'o1', orbs: { o1: { model: PENDING } } }));
  assert.match(going, /class="orb-model going"[^>]*aria-expanded="true" aria-label="Switching to Opus\. Press to pick again\."><i class="rmt-dot" style="--c:#7c3aed"/);
  assert.equal(chip.rowHtml({ ...own('o1'), id: '../x' }, uiWith()), '');
});

test('the row\'s menu opens over the home with the orb\'s name; the main orb\'s and a teammate\'s are never drawn there', () => {
  const html = chip.rowMenuHtml(STATE, uiWith({ open: 'o1', orbs: { o1: { model: MENU } } }));
  assert.match(html, /<div class="rmt-pop rmt-float" role="menu" aria-label="Switch the model of Estimates"><div class="rmt-for"><p class="rmt-forname">Estimates<\/p>/);
  assert.match(html, /data-act="rm-model-pick" data-model="opus">/);
  assert.equal(chip.rowMenuHtml(STATE, uiWith({ open: 'main', orbs: { main: { model: MENU } } })), '');
  assert.equal(chip.rowMenuHtml(STATE, uiWith({ open: 'b1' })), '');
  assert.equal(chip.rowMenuHtml(STATE, uiWith()), '');
});

// ---------- the presses ----------

test('the row\'s model opens its menu and asks that orb\'s model route; a second press closes it', async () => {
  const page = pageWith({}, { 'GET /api/phone/orb/o1/model': ok(MENU) });
  await chip.run(page, button('rm-model-open', { orb: 'o1' }));
  assert.equal(H(page).open, 'o1');
  assert.deepEqual(slot(page, 'o1').model, MENU);
  assert.deepEqual(page.calls.map(c => [c.method, c.url]), [['GET', '/api/phone/orb/o1/model']]);
  assert.equal(page.opened.length, 0, 'the sheet does not open');
  await chip.run(page, button('rm-model-open', { orb: 'o1' }));
  assert.equal(H(page).open, '');
  await chip.run(page, button('rm-model-dismiss'));
  assert.equal(H(page).open, '');
});

test('a teammate\'s orb, an orb that is not there and a main orb that is not running take no press', async () => {
  const page = pageWith({}, {});
  for (const orb of ['b1', 'nope', '../x', '']) await chip.run(page, button('rm-model-open', { orb }));
  await chip.run(pageWith({}, {}, madeUpState({ hub: null })), button('rm-model-open', { orb: 'main' }));
  assert.equal(page.calls.length, 0);
  assert.equal(H(page).open, undefined);
});

test('a pick goes through the model route, closes the menu, and a switch on its way is asked again every 3 s until done', async () => {
  const clock = fakeClock();
  const api = chip.create({ clock });
  let menu = MAIN_MENU;
  const page = pageWith({ open: 'main', orbs: { main: { model: MAIN_MENU } } }, {
    'POST /api/phone/orb/main/model': () => { menu = { ...MAIN_MENU, pending: 'fable' }; return ok({ ok: true, did: 'typed', say: 'Switching to Fable in the same chat.' }); },
    'GET /api/phone/orb/main/model': () => ok(menu),
  });
  await api.run(page, button('rm-model-pick', { model: 'fable' }));
  assert.deepEqual(page.calls.slice(0, 2).map(c => [c.method, c.url, c.body]), [['POST', '/api/phone/orb/main/model', { model: 'fable' }], ['GET', '/api/phone/orb/main/model', undefined]]);
  assert.equal(H(page).open, '');
  assert.match(chip.mainHtml(STATE, page.ui), /class="rmt-chip pending"[^>]*><span class="rmt-clabel">Switching to<\/span><i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"><\/i><span class="rmt-cname">Fable<\/span>/);
  assert.deepEqual(clock.pending(), [3000]);
  menu = { ...MAIN_MENU, current: 'fable' };
  await clock.fire();
  assert.equal(slot(page, 'main').model.current, 'fable');
  assert.deepEqual(clock.pending(), [], 'done, nothing asked again');
  assert.match(chip.mainHtml(STATE, page.ui), /class="rmt-chip"[^>]*><span class="rmt-clabel">Model<\/span>.*<span class="rmt-cname">Fable<\/span>/);
});

test('the watch stops when the orb is gone', async () => {
  const clock = fakeClock();
  const api = chip.create({ clock });
  const page = pageWith({ open: 'o1', orbs: { o1: { model: MENU } } }, { 'POST /api/phone/orb/o1/model': ok({ ok: true, did: 'held' }), 'GET /api/phone/orb/o1/model': ok(HELD) });
  await api.run(page, button('rm-model-pick', { model: 'opus' }));
  assert.deepEqual(clock.pending(), [3000]);
  page.setState(madeUpState({ own: [] }));
  await clock.fire();
  assert.equal(page.calls.filter(c => c.method === 'GET').length, 1, 'an orb that closed is not asked again');
});

test('a refused pick keeps the menu open and says why; the model it runs only closes it; a dimmed or made-up one is never sent', async () => {
  const page = pageWith({ open: 'o1', orbs: { o1: { model: MENU } } }, { 'POST /api/phone/orb/o1/model': { status: 409, json: { ok: false, error: 'The orb is starting, so pick again in a moment.' } } });
  await chip.run(page, button('rm-model-pick', { model: 'opus' }));
  assert.equal(H(page).open, 'o1');
  assert.equal(slot(page, 'o1').error, 'The orb is starting, so pick again in a moment.');
  assert.equal(slot(page, 'o1').busy, false);
  assert.match(chip.rowMenuHtml(STATE, page.ui), /<p class="rmc-bad" role="alert">The orb is starting, so pick again in a moment\.<\/p>/);
  const calls = page.calls.length;
  for (const model of ['sonnet', 'nope', '../x']) await chip.run(page, button('rm-model-pick', { model }));
  assert.equal(page.calls.length, calls);
  await chip.run(page, button('rm-model-pick', { model: 'fable' }));
  assert.equal(page.calls.length, calls);
  assert.equal(H(page).open, '');
  const lost = pageWith({ open: 'o1', orbs: { o1: { model: MENU } } }, { 'POST /api/phone/orb/o1/model': { status: 0, json: null } });
  await chip.run(lost, button('rm-model-pick', { model: 'opus' }));
  assert.equal(slot(lost, 'o1').error, 'Covort cannot be reached right now.');
  const none = pageWith({}, {});
  await chip.run(none, button('rm-model-pick', { model: 'opus' }));
  assert.equal(none.calls.length, 0, 'no menu open, nothing picked');
});

test('a device no longer paired stops at once, and the page asks to pair', async () => {
  const page = pageWith({}, { 'GET /api/phone/orb/o1/model': { status: 401, json: null } });
  await chip.run(page, button('rm-model-open', { orb: 'o1' }));
  assert.equal(page.loads, 1);
  assert.equal(slot(page, 'o1').model, undefined);
});

test('the home asks for the main orb\'s model once, then again only after 15 s, and never while it is not running', async () => {
  let at = 1000;
  const api = chip.create({ clock: fakeClock(), now: () => at });
  const page = pageWith({}, { 'GET /api/phone/orb/main/model': ok(MAIN_MENU) });
  await api.homeLoad(page);
  await api.homeLoad(page);
  assert.equal(page.calls.length, 1);
  assert.equal(slot(page, 'main').model.current, 'opus');
  at += 15001;
  await api.homeLoad(page);
  assert.equal(page.calls.length, 2);
  const off = pageWith({}, {}, madeUpState({ hub: null }));
  await api.homeLoad(off);
  assert.equal(off.calls.length, 0);
  const twice = pageWith({}, { 'GET /api/phone/orb/main/model': () => ok(MAIN_MENU) });
  await Promise.all([api.homeLoad(twice), api.homeLoad(twice)]);
  assert.equal(twice.calls.length, 1, 'one look at a time');
  const refused = pageWith({}, { 'GET /api/phone/orb/main/model': { status: 503, json: { error: 'The main orb is not running.' } } });
  await api.homeLoad(refused);
  await api.homeLoad(refused);
  assert.equal(refused.calls.length, 1, 'a refusal is not asked again on every state');
  assert.match(chip.mainHtml(STATE, refused.ui), /<span class="rmt-clabel">Model<\/span><i class="rmt-chev"/, 'the chip says Model until it answers');
});

test('Escape closes the home\'s open menu, and says whether one was open', () => {
  const page = pageWith({ open: 'o1', orbs: { o1: { model: MENU } } }, {});
  assert.equal(chip.dismiss(page), true);
  assert.equal(H(page).open, '');
  assert.equal(chip.dismiss(page), false);
  assert.equal(chip.dismiss(null), false);
});

test('act takes only its own presses and never goes quiet when one throws', async () => {
  const page = pageWith({ open: 'o1', orbs: { o1: { model: MENU } } }, {});
  assert.equal(chip.act(page, button('rm-tool-model')), false);
  assert.equal(chip.act(page, button('tab')), false);
  assert.equal(chip.act(page, undefined), false);
  assert.equal(await chip.run(page, button('rm-model-pick', { model: 'opus' }, { disabled: true })), false);
  assert.equal(page.calls.length, 0, 'a disabled item sends nothing');
  page.post = () => { throw new Error('made up'); };
  page.sending = run => run();
  assert.equal(chip.act(page, button('rm-model-pick', { model: 'opus' })), true);
  await new Promise(r => setImmediate(r));
  assert.equal(slot(page, 'o1').error, 'Covort cannot be reached right now.');
});

test('every word is escaped and ids reach the routes encoded and checked', () => {
  const hostile = { current: 'x', items: [{ id: 'x', name: '<img src=x>', short: '<b>', full: '"', kind: 'claude', color: 'red', on: true, say: '' }] };
  const html = chip.chipHtml({ m: hostile, act: 'a' }) + chip.menuHtml(hostile, 'a');
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /style="--c:#9fb4ac"/);
  const named = chip.rowHtml({ ...own('o1'), name: '<i>x</i>', model: { id: 'fable', short: '<s>', name: '', color: '#e2620e' } }, uiWith());
  assert.doesNotMatch(named, /<i>x|<s>/);
});

test('the copy is plain and the file stays within 400 lines', () => {
  const said = JSON.stringify(chip.WORDS) + Object.values(chip.WORDS).filter(w => typeof w === 'function').map(w => w('Fable', 'Estimates')).join(' ');
  assert.doesNotMatch(said, /\u2014|!/);
  const source = fs.readFileSync(path.join(__dirname, '..', 'web', 'phone-model-chip.js'), 'utf8');
  assert.doesNotMatch(source, /\u2014/);
  assert.ok(source.split('\n').length <= 400);
});

test('style adds its sheet once: the chip, the menus, and the menu over the home', () => {
  const added = [];
  const doc = { head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: id => added.find(e => e.id === id) || null };
  chip.style(doc);
  chip.style(doc);
  assert.equal(added.length, 1);
  const css = added[0].textContent;
  for (const sel of ['.rmt-chip{', '.rmt-clabel{', '.rmt-pop{', '.rmt-item{', '.rmt-float{', '.rmc-scrim{', '.rmt-held{']) assert.ok(css.includes(sel), sel);
  assert.match(css, /\.rmt-float\{[^}]*position:fixed/);
  assert.match(css, /prefers-reduced-motion/);
});
