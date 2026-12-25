'use strict';
// An orb's controls on the remote (web/phone-orb-tools.js, RM6): your own orb's model chip (beside its name in the
// sheet's bar, PZ decision 16) and its menu, the account pill and its menu with usage, Stop while it works, Start again
// once its Claude Code ended, and Close behind More with its confirm; the main orb's chip, Stop and space and view
// picker; a teammate's orb's Suggest and Start my own, and nothing that acts on it. Pure HTML under Node, the presses through a made-up page; every name and number is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tools = require('../web/phone-orb-tools.js');
const { viewOf } = require('../web/phone-sheet.js');
const { madeUpState, deepFreeze } = require('./fixtures/phone/stand-ins');
const { fakePage, fakeClock, button, rootWith, ok, modelsAnswer } = require('./fixtures/phone/rm6-page');

const OWN = Object.freeze({ kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' });
const IDLE = Object.freeze({ kind: 'orb', id: 'o3', owner: 'sam', title: 'Calendar: sync button', tab: 'plain' });
const MAIN = Object.freeze({ kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' });
const THEIRS = Object.freeze({ kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report', tab: 'plain' });

const MODEL_MENU = deepFreeze({ current: 'fable', items: [
  { id: 'fable', name: 'Fable', short: 'Fable', full: 'Claude Fable 5.2', kind: 'claude', color: '#e2620e', on: true, say: '' },
  { id: 'opus', name: 'Opus', short: 'Opus', full: 'Claude Opus 5.6', kind: 'claude', color: '#7c3aed', on: true, say: '' },
  { id: 'sonnet', name: 'Sonnet', short: 'Sonnet', full: 'Claude Sonnet 5.5', kind: 'claude', color: '#2563eb', on: false, say: 'No account on this computer has Sonnet left now.' },
  { id: 'qwen27', name: 'Qwen 27B', short: 'Qwen 27B', full: 'Qwen 3.8 27B', kind: 'local', color: '#0e9e90', on: true, say: '' },
] });
const HELD = deepFreeze({ ...MODEL_MENU, pending: 'opus', held: 'turn', heldSay: 'Switches to Opus when this turn ends.' });
const WEEK = Object.freeze({ used: 0.38, resets: Date.UTC(2026, 11, 21, 9, 0) });
const ACCOUNTS = deepFreeze({ current: 'sam-max', items: [
  { id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' },
  { id: 'sam-pro', label: 'Sam Pro', tag: 'Yours', group: 'yours', owner: 'sam', on: false, say: 'It needs one first start at the computer.' },
  { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', owner: 'brady', on: true, say: 'Brady pooled it for Restomo.' },
], usage: { account: { id: 'sam-max', label: 'Sam Max' }, week: WEEK, windows: [{ say: '38% of this week is used.' }, { say: '12% of these five hours is used.' }],
  models: [{ model: 'fable', name: 'Fable', say: '210,400 tokens this week.' }, { model: 'opus', name: 'Opus', say: '1,200 tokens this week.' }],
  orb: { tokens: 48210, minutes: 6, model: 'fable' } } });

const stateWith = (over = {}, orbs = o => o) => { const s = madeUpState(over); return deepFreeze({ ...s, orbs: s.orbs.map(orbs) }); };
const uiFor = (sheet, tools_ = {}, state = stateWith()) => deepFreeze({ state, sheet, rm: { tools: tools_ } });
const draw = (sheet, t = {}, state = stateWith()) => { const ui = uiFor(sheet, t.key ? t : { key: keyOf(sheet), ...t }, state); return tools.html(viewOf(ui.state, sheet), ui); };
// the chip beside the orb's name, in the sheet's bar
const bar = (sheet, t = {}, state = stateWith()) => { const ui = uiFor(sheet, t.key ? t : { key: keyOf(sheet), ...t }, state); return tools.barHtml(viewOf(ui.state, sheet), ui); };
const keyOf = sheet => (sheet.kind === 'main' ? 'main' : sheet.owner === 'sam' ? sheet.id : `peer:${sheet.owner}:${sheet.id}`);
const pageFor = (sheet, t = {}, answers = {}, state = stateWith()) => fakePage({ ui: { state, sheet, rm: { tools: { key: keyOf(sheet), ...t } } }, answers });
const T = page => page.ui.rm.tools;

test('your own orb gets the model chip beside its name, then the account pill, Stop while it works and More in a row', () => {
  const html = draw(OWN);
  // PX decision 3, PZ decision 16: the chip sits beside the name in the bar, plainly a dropdown: Model, the model's dot, its name
  assert.equal(bar(OWN), '<button type="button" class="rmt-chip" data-act="rm-tool-model" aria-haspopup="menu" aria-expanded="false" aria-label="The model, Fable. Press to switch it in the same chat."><span class="rmt-clabel">Model</span><i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"></i><span class="rmt-cname">Fable</span><i class="rmt-chev" aria-hidden="true"></i></button>');
  assert.match(html, /^<div class="rmt" data-rm="tools"><div class="rmt-row">/, 'the row comes first under the name');
  assert.doesNotMatch(html, /rmt-chip|rmt-mrow/);
  assert.match(html, /data-act="rm-tool-account"[^>]*><span class="rmt-aname">Account<\/span>/, 'before its doors answer, the pill says Account');
  assert.match(html, /data-act="rm-tool-stop"[^>]*>.*Stop<\/button>/);
  assert.match(html, /data-act="rm-tool-more" aria-haspopup="menu" aria-expanded="false" aria-label="More"/);
  assert.doesNotMatch(html, /rm-tool-again|rm-tool-suggest|rm-tool-mine|rm-tool-space/);
});

test('the chip\'s menu groups the models, ticks the current one, and dims one that cannot be picked with its reason', () => {
  const html = draw(OWN, { model: MODEL_MENU, menu: 'model' });
  assert.match(bar(OWN, { model: MODEL_MENU, menu: 'model' }), /aria-expanded="true" aria-label="The model, Fable/);
  assert.match(html, /<button type="button" class="rmt-scrim" data-act="rm-tool-dismiss" aria-label="Close the menu" tabindex="-1"><\/button><div class="rmt-pop" role="menu" aria-label="Switch the model"><h4>Claude<\/h4>/);
  assert.match(html, /role="menuitemradio" aria-checked="true" data-act="rm-tool-pick" data-model="fable"><i class="rmt-tick" aria-hidden="true"><\/i><i class="rmt-dot" style="--c:#e2620e" aria-hidden="true"><\/i><span class="rmt-iname">Fable<\/span><span class="rmt-ifull">Claude Fable 5.2<\/span>/);
  assert.match(html, /aria-checked="false" data-act="rm-tool-pick" data-model="sonnet" disabled>.*<span class="rmt-isay">No account on this computer has Sonnet left now\.<\/span>/);
  assert.ok(html.indexOf('<h4>On this computer</h4>') > html.indexOf('data-model="sonnet"'));
  assert.match(draw(OWN, { menu: 'model', loading: 'model' }), /<p class="rmt-wait" role="status">Asking the computer\.<\/p>/);
});

test('a held switch shows the model it waits for, quiet, and MS\'s own line', () => {
  const html = draw(OWN, { model: HELD });
  assert.match(bar(OWN, { model: HELD }), /<button type="button" class="rmt-chip held"[^>]*aria-label="Switches to Opus when this turn ends\. Press to pick again\."><span class="rmt-clabel">Switching to<\/span><i class="rmt-dot" style="--c:#7c3aed" aria-hidden="true"><\/i><span class="rmt-cname">Opus<\/span>/);
  assert.match(html, /<p class="rmt-held" role="status"><i class="rmt-wait-dot" aria-hidden="true"><\/i>Switches to Opus when this turn ends\.<\/p>/);
  const menu = draw(OWN, { model: HELD, menu: 'model' });
  assert.match(menu, /class="rmt-item going" role="menuitemradio" aria-checked="false" data-act="rm-tool-pick" data-model="opus">.*<span class="rmt-isay">Switches to Opus when this turn ends\.<\/span>/);
  const pending = bar(OWN, { model: { ...MODEL_MENU, pending: 'opus' } });
  assert.match(pending, /class="rmt-chip pending"[^>]*aria-label="Switching to Opus\. Press to pick again\."/);
});

test('a pick goes through the model route, says what it did, and a held switch is asked again every 3 s while shown', async () => {
  const clock = fakeClock();
  const api = tools.create({ clock });
  let menu = MODEL_MENU;
  const page = pageFor(OWN, { menu: 'model', model: MODEL_MENU }, {
    'POST /api/phone/orb/o1/model': body => { menu = HELD; return ok({ ok: true, did: 'held', say: `Switches to Opus when this turn ends.${body.unsent ? ' unsent' : ''}` }); },
    'GET /api/phone/orb/o1/model': () => ok(menu),
  });
  await api.run(page, button('rm-tool-pick', { model: 'opus' }));
  assert.deepEqual(page.calls.slice(0, 2).map(c => [c.method, c.url, c.body]), [['POST', '/api/phone/orb/o1/model', { model: 'opus' }], ['GET', '/api/phone/orb/o1/model', undefined]]);
  assert.equal(T(page).menu, '');
  assert.equal(T(page).said, 'Switches to Opus when this turn ends.');
  assert.deepEqual(clock.pending(), [3000]);
  menu = { ...MODEL_MENU, current: 'opus' };
  await clock.fire();
  assert.equal(T(page).model.current, 'opus');
  assert.deepEqual(clock.pending(), [], 'done, nothing asked again');
  menu = HELD;
  await api.run(page, button('rm-tool-pick', { model: 'qwen27' }));
  assert.deepEqual(clock.pending(), [3000]);
  page.closeSheet();
  await clock.fire();
  assert.equal(page.calls.filter(c => c.method === 'GET').length, 3, 'a closed sheet asks nothing');
});

test('picking the model it runs only closes the menu, and a refused pick says why', async () => {
  const page = pageFor(OWN, { menu: 'model', model: MODEL_MENU }, { 'POST /api/phone/orb/o1/model': ok({ ok: false, error: 'Pick one of the models in the menu.' }), 'GET /api/phone/orb/o1/model': ok(MODEL_MENU) });
  await tools.run(page, button('rm-tool-pick', { model: 'fable' }));
  assert.equal(page.calls.length, 0);
  assert.equal(T(page).menu, '');
  await tools.run(page, button('rm-tool-pick', { model: 'opus' }));
  assert.equal(T(page).error, 'Pick one of the models in the menu.');
  assert.match(tools.html(viewOf(page.ui.state, OWN), page.ui), /<p class="rmt-said bad" role="alert">Pick one of the models in the menu\.<\/p>/);
});

test('the chip opens its menu and asks the model route, and a second press closes it', async () => {
  const page = pageFor(OWN, {}, { 'GET /api/phone/orb/o1/model': ok(MODEL_MENU) });
  await tools.run(page, button('rm-tool-model'));
  assert.equal(T(page).menu, 'model');
  assert.deepEqual(T(page).model, MODEL_MENU);
  await tools.run(page, button('rm-tool-model'));
  assert.equal(T(page).menu, '');
  const lost = pageFor(OWN, {}, { 'GET /api/phone/orb/o1/model': { status: 0, json: null } });
  await tools.run(lost, button('rm-tool-model'));
  assert.equal(T(lost).menu, '');
  assert.equal(T(lost).error, 'Covort cannot be reached right now.');
});

test('the account pill shows the account in use, and its menu has Yours then Pooled with tags and the usage lines', () => {
  const html = draw(OWN, { account: ACCOUNTS });
  assert.match(html, /data-act="rm-tool-account" aria-haspopup="menu" aria-expanded="false" aria-label="The account, Sam Max, 62% of its week left\. Press to switch it\."><i class="rmt-who" style="--c:#8ccbff" aria-hidden="true"><\/i><span class="rmt-aname">Sam Max<\/span><span class="rmt-left num">62% left<\/span>/);
  const menu = draw(OWN, { account: ACCOUNTS, menu: 'account' });
  assert.ok(menu.indexOf('<h4>Yours</h4>') < menu.indexOf('<h4>Pooled</h4>'));
  assert.match(menu, /aria-checked="true" data-act="rm-tool-switch" data-account="sam-max">.*<span class="rmt-iname">Sam Max<\/span><span class="rmt-tag">Yours<\/span><span class="rmt-left num">62% left<\/span><span class="rmt-isay">This orb is on it\. Resets /);
  assert.match(menu, /data-account="sam-pro" disabled>.*It needs one first start at the computer\./);
  assert.match(menu, /data-account="brady-max"><i class="rmt-tick" aria-hidden="true"><\/i><i class="rmt-who" style="--c:#e3a6ff" aria-hidden="true"><\/i><span class="rmt-iname">Brady Max<\/span><span class="rmt-tag">Pooled, from Brady<\/span>/);
  assert.match(menu, /<ul class="rmt-use"><li>38% of this week is used\.<\/li><li>12% of these five hours is used\.<\/li><li>Fable: 210,400 tokens this week\.<\/li><li>Opus: 1,200 tokens this week\.<\/li><li>This orb has used <span class="num">48,210<\/span> tokens in <span class="num">6<\/span> minutes\.<\/li><\/ul>/);
});

test('an orb with no account (a model on this computer) shows no pill once its doors answer', () => {
  assert.doesNotMatch(draw(OWN, { account: { current: '', items: [], usage: null } }), /rm-tool-account/);
});

test('an account switch goes through the account route and says it starts again with the same chat', async () => {
  const page = pageFor(OWN, { account: ACCOUNTS, menu: 'account' }, {
    'POST /api/phone/orb/o1/account': ok({ ok: true, did: 'resumed', account: 'brady-max' }), 'GET /api/phone/orb/o1/account': ok({ ...ACCOUNTS, current: 'brady-max' }),
  });
  await tools.run(page, button('rm-tool-switch', { account: 'brady-max' }));
  assert.deepEqual(page.calls[0], { method: 'POST', url: '/api/phone/orb/o1/account', body: { account: 'brady-max' } });
  assert.equal(T(page).said, 'Starting again on Pooled, from Brady, with the same chat.');
  assert.equal(T(page).account.current, 'brady-max');
  assert.equal(T(page).menu, '');
  const first = pageFor(OWN, { account: ACCOUNTS }, { 'POST /api/phone/orb/o1/account': ok({ ok: false, say: 'Sam Pro needs one first start at the computer.' }), 'GET /api/phone/orb/o1/account': ok(ACCOUNTS) });
  await tools.run(first, button('rm-tool-switch', { account: 'sam-pro' }));
  assert.equal(T(first).error, 'Sam Pro needs one first start at the computer.');
  assert.equal(tools.switchSaid({ ok: true, did: 'resumed' }, { label: 'Sam Max', group: 'yours' }), 'Starting again on Sam Max, with the same chat.');
  assert.equal(tools.switchSaid({ ok: true, did: 'set' }, null), 'This orb uses that account the next time Claude Code starts.');
  assert.equal(tools.switchSaid({ ok: true, did: 'fresh' }, { label: 'Sam Max' }), 'Starting again on Sam Max, on a new chat.');
});

test('Stop shows only while the orb works, and says Stopped or why not', async () => {
  assert.doesNotMatch(draw(IDLE), /rm-tool-stop/);
  const page = pageFor(OWN, {}, { 'POST /api/phone/orb/o1/stop': ok({ ok: true, said: 'Stopped.' }) });
  await tools.run(page, button('rm-tool-stop'));
  assert.deepEqual(page.calls, [{ method: 'POST', url: '/api/phone/orb/o1/stop', body: {} }]);
  assert.equal(T(page).said, 'Stopped.');
  assert.equal(page.loads, 1);
  const menu = pageFor(OWN, {}, { 'POST /api/phone/orb/o1/stop': { status: 409, json: { ok: false, why: 'Estimates is waiting for a choice on the computer, so Stop would answer it. Answer it there.' } } });
  await tools.run(menu, button('rm-tool-stop'));
  assert.equal(T(menu).error, 'Estimates is waiting for a choice on the computer, so Stop would answer it. Answer it there.');
  const idle = pageFor(IDLE, {}, {});
  await tools.run(idle, button('rm-tool-stop'));
  assert.equal(idle.calls.length, 0, 'an orb that is not working is not stopped from a stale press');
});

test('Start again shows only once the orb\'s Claude Code ended, and goes through the start route', async () => {
  assert.doesNotMatch(draw(IDLE), /rm-tool-again/);
  const ended = stateWith({}, o => (o.id === 'o3' ? { ...o, ended: true } : o));
  // its words may fold away in a tight row, so the button keeps its name
  assert.match(draw(IDLE, {}, ended), /class="rmt-btn rmt-push rmt-again" data-act="rm-tool-again" aria-label="Start again"><svg[^>]*>.*<\/svg><span class="rmt-word">Start again<\/span><\/button>/);
  assert.match(draw(IDLE, { ended: true }), /data-act="rm-tool-again"/, 'a whole stop from here offers it too');
  const page = pageFor(IDLE, {}, { 'POST /api/phone/orb/o3/start': ok({ ok: true, said: 'Started again with the same chat.' }) }, ended);
  await tools.run(page, button('rm-tool-again'));
  assert.deepEqual(page.calls, [{ method: 'POST', url: '/api/phone/orb/o3/start', body: {} }]);
  assert.equal(T(page).said, 'Started again with the same chat.');
  const running = pageFor(IDLE, {}, { 'POST /api/phone/orb/o3/start': { status: 409, json: { error: 'Claude Code is running in this orb already.' } } }, ended);
  await tools.run(running, button('rm-tool-again'));
  assert.equal(T(running).error, 'Claude Code is running in this orb already.');
});

test('Close is behind More and asks first, then closes the orb and its sheet', async () => {
  const more = draw(OWN, { menu: 'more' });
  assert.match(more, /<div class="rmt-pop rmt-low rmt-small" role="menu" aria-label="More"><button type="button" class="rmt-item rmt-plain" role="menuitem" data-act="rm-tool-close">Close this orb<\/button><\/div>/);
  const page = pageFor(OWN, { menu: 'more' }, { 'POST /api/phone/orb/o1/close': ok({ ok: true }) });
  await tools.run(page, button('rm-tool-close'));
  assert.equal(page.calls.length, 0, 'nothing closes before the confirm');
  const asked = tools.html(viewOf(page.ui.state, OWN), page.ui);
  // as every confirm on the remote: the safe choice first, the action that ends something last, in the one danger style
  assert.match(asked, /<div class="rmt-confirm" role="group" aria-label="Close this orb"><p>Close Estimates\? Its Claude Code ends, and anything still running in it stops\.<\/p><div class="rmt-acts"><button type="button" class="btn" data-act="rm-tool-keep">Cancel<\/button><button type="button" class="btn rmt-danger" data-act="rm-tool-closeyes">Close the orb<\/button><\/div><\/div>/);
  await tools.run(page, button('rm-tool-keep'));
  assert.equal(T(page).confirm, '');
  await tools.run(page, button('rm-tool-close'));
  await tools.run(page, button('rm-tool-closeyes'));
  assert.deepEqual(page.calls, [{ method: 'POST', url: '/api/phone/orb/o1/close', body: { confirm: true } }]);
  assert.equal(page.closed, 1);
  assert.equal(page.loads, 1);
  const again = pageFor(OWN, { confirm: 'close' }, { 'POST /api/phone/orb/o1/close': { status: 409, json: { confirm: 'Close Estimates? Its Claude Code ends.' } } });
  await tools.run(again, button('rm-tool-closeyes'));
  assert.equal(T(again).confirm, 'close');
  assert.equal(T(again).ask, 'Close Estimates? Its Claude Code ends.');
  assert.equal(again.closed, 0);
});

test('the main orb gets its chip, Stop while it works, and its space and view picker, and never Close', async () => {
  const busy = stateWith({ hub: { busy: true, chat: [] } });
  const html = draw(MAIN, { model: { ...MODEL_MENU, current: 'opus' }, space: { id: 'restomo', view: 'everyone' } }, busy);
  assert.match(bar(MAIN, { model: { ...MODEL_MENU, current: 'opus' } }, busy), /^<button type="button" class="rmt-chip"[^>]*><span class="rmt-clabel">Model<\/span><i class="rmt-dot"[^>]*><\/i><span class="rmt-cname">Opus<\/span>/);
  assert.match(html, /^<div class="rmt" data-rm="tools"><div class="rmt-row"><button type="button" class="rmt-pill" data-act="rm-tool-space"/);
  assert.match(html, /data-act="rm-tool-space" aria-haspopup="menu" aria-expanded="false" aria-label="The main orb shows Restomo, with everyone&#39;s orbs\. Press to change it\."><span class="rmt-aname">Restomo · Everyone<\/span>/);
  assert.match(html, /data-act="rm-tool-stop"/);
  assert.doesNotMatch(html, /rm-tool-more|rm-tool-close|rm-tool-again|rm-tool-account|rm-tool-suggest/);
  assert.doesNotMatch(draw(MAIN), /rm-tool-stop/, 'an idle main orb has no Stop');
  assert.match(draw(MAIN), /<span class="rmt-aname">Space<\/span>/, 'before the computer answers, the pill says Space');
  assert.equal(draw(MAIN, {}, stateWith({ hub: null })), '', 'a main orb that is not running has no controls');
  const menu = draw(MAIN, { space: { id: 'restomo', view: 'everyone' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }], menu: 'space' });
  assert.match(menu, /<h4>Space<\/h4><button type="button" class="rmt-item rmt-plain" role="menuitemradio" aria-checked="false" data-act="rm-tool-setspace" data-space="personal">/);
  assert.match(menu, /aria-checked="true" data-act="rm-tool-setspace" data-space="restomo">/);
  assert.match(menu, /<h4>Show<\/h4><div class="rmt-seg" role="radiogroup" aria-label="Show"><button type="button" role="radio" aria-checked="true" data-act="rm-tool-view" data-view="everyone">Everyone<\/button><button type="button" role="radio" aria-checked="false" data-act="rm-tool-view" data-view="mine">Only mine<\/button><\/div>/);
  assert.doesNotMatch(draw(MAIN, { space: { id: 'personal', view: 'mine' }, menu: 'space' }), /rm-tool-view/, 'the personal space has only your own orbs');
});

test('the main orb\'s model, Stop and space go through their main routes', async () => {
  const busy = stateWith({ hub: { busy: true, chat: [] } });
  const answers = {
    'GET /api/phone/orb/main/model': ok({ ...MODEL_MENU, current: 'opus' }), 'POST /api/phone/orb/main/model': ok({ ok: true, did: 'typed', say: 'Switching to Fable in the same chat.' }),
    'POST /api/phone/orb/main/stop': ok({ ok: true, said: 'Stopped.' }), 'GET /api/phone/models': ok(modelsAnswer({ space: { id: 'restomo', name: 'Restomo', view: 'mine' } })),
    'POST /api/phone/main/space': body => ok({ ok: true, space: body.space, view: body.view || 'everyone' }),
  };
  const page = pageFor(MAIN, {}, answers, busy);
  await tools.load(page);
  assert.deepEqual(T(page).space, { id: 'restomo', view: 'mine' });
  assert.equal(T(page).model.current, 'opus');
  await tools.run(page, button('rm-tool-pick', { model: 'fable' }));
  await tools.run(page, button('rm-tool-stop'));
  await tools.run(page, button('rm-tool-view', { view: 'everyone' }));
  await tools.run(page, button('rm-tool-setspace', { space: 'personal' }));
  await tools.run(page, button('rm-tool-setspace', { space: 'Bad Space' }));
  const posts = page.calls.filter(c => c.method === 'POST').map(c => [c.url, c.body]);
  assert.deepEqual(posts, [['/api/phone/orb/main/model', { model: 'fable' }], ['/api/phone/orb/main/stop', {}],
    ['/api/phone/main/space', { space: 'restomo', view: 'everyone' }], ['/api/phone/main/space', { space: 'personal' }]]);
  assert.equal(T(page).said, 'The main orb is in the personal space now, with only your own orbs.');
  const refused = pageFor(MAIN, { space: { id: 'restomo', view: 'everyone' } }, { 'POST /api/phone/main/space': { status: 400, json: { error: 'There is no space called that. Pick one from the list.' } } });
  await tools.run(refused, button('rm-tool-view', { view: 'mine' }));
  assert.equal(T(refused).error, 'There is no space called that. Pick one from the list.');
  await tools.run(refused, button('rm-tool-view', { view: 'nobody' }));
  assert.equal(refused.calls.length, 1, 'a view other than everyone or mine is never sent');
});

test('a teammate\'s orb gets Suggest and Start my own, never a chip, Stop, Start again or Close', () => {
  const html = draw(THEIRS, {}, stateWith({}, o => (o.id === 'b1' ? { ...o, ended: true } : o)));
  assert.match(html, /data-act="rm-tool-suggest" aria-expanded="false">Suggest<\/button>/);
  assert.match(html, /data-act="rm-tool-mine">.*Start my own<\/button>/);
  assert.doesNotMatch(html, /rm-tool-model|rm-tool-stop|rm-tool-again|rm-tool-more|rm-tool-close|rm-tool-account|rm-tool-space/);
  const open = draw(THEIRS, { suggest: true, words: 'Put tax <last>' });
  assert.match(open, /<label class="rmt-label" for="rmt-words">What should change<\/label><input id="rmt-words" name="words" type="text" data-keep data-act="rm-tool-words" value="Put tax &lt;last&gt;"/);
  assert.match(open, /maxlength="600"/);
  assert.match(open, /<p class="rmt-foot">Brady sees it as From Sam and says yes or no\. Nothing changes in the orb until then\.<\/p>/);
});

test('a teammate\'s orb takes no press that would act on it', async () => {
  const page = pageFor(THEIRS, {}, {});
  for (const act of ['rm-tool-stop', 'rm-tool-again', 'rm-tool-closeyes', 'rm-tool-pick', 'rm-tool-switch', 'rm-tool-model', 'rm-tool-account', 'rm-tool-setspace']) {
    assert.equal(await tools.run(page, button(act, { model: 'opus', account: 'sam-max', space: 'personal' })), true);
  }
  assert.equal(page.calls.length, 0);
  const own = pageFor(OWN, {}, {});
  await tools.run(own, button('rm-tool-send'));
  await tools.run(own, button('rm-tool-mine'));
  await tools.run(own, button('rm-tool-setspace', { space: 'personal' }));
  assert.equal(own.calls.length, 0, 'and your own orb takes none of a teammate\'s or the main orb\'s');
});

test('Suggest sends one plain line to the teammate\'s orb in its space, and keeps what this device sent', async () => {
  const page = pageFor(THEIRS, { suggest: true }, { 'POST /api/phone/peer/brady/b1/suggest': ok({ ok: true, said: 'Sent to Brady.' }) });
  const box = rootWith('rmt-words', '  Put overhead and profit\nabove tax ');
  await tools.run(page, button('rm-tool-send', {}, { root: box }));
  assert.deepEqual(page.calls, [{ method: 'POST', url: '/api/phone/peer/brady/b1/suggest', body: { text: 'Put overhead and profit above tax', space: 'restomo' } }]);
  assert.equal(T(page).suggest, false);
  assert.equal(T(page).said, 'Sent to Brady.');
  assert.equal(T(page).sent[0].text, 'Put overhead and profit above tax');
  assert.match(tools.html(viewOf(page.ui.state, THEIRS), page.ui), /<section class="rmt-sent"><h4>Sent from here<\/h4><ul><li>Put overhead and profit above tax<\/li><\/ul><\/section>/);
  const refused = pageFor(THEIRS, { suggest: true }, { 'POST /api/phone/peer/brady/b1/suggest': { status: 429, json: { ok: false, why: 'Six suggestions a minute is the most, so wait a moment.' } } });
  await tools.run(refused, button('rm-tool-send', {}, { root: rootWith('rmt-words', 'Again') }));
  assert.equal(T(refused).error, 'Six suggestions a minute is the most, so wait a moment.');
  assert.equal(T(refused).words, 'Again', 'the words stay in the box');
  const checked = pageFor(THEIRS, { suggest: true }, {});
  await tools.run(checked, button('rm-tool-send', {}, { root: rootWith('rmt-words', '/clear') }));
  await tools.run(checked, button('rm-tool-send', {}, { root: rootWith('rmt-words', 'x'.repeat(601)) }));
  await tools.run(checked, button('rm-tool-send', {}, { root: rootWith('rmt-words', '   ') }));
  assert.equal(checked.calls.length, 0, 'a command, too many words or none are never sent');
  assert.match(T(checked).error, /Type what should change/);
});

test('Start my own hands the teammate\'s orb to New orb, and says why when it cannot', async () => {
  const asked = [];
  const fakeNew = { startFrom: (page, from) => { asked.push(from); return Promise.resolve(asked.length === 1 ? { ok: true } : { ok: false, why: 'That orb is not online now.' }); } };
  const api = tools.create({ newPage: fakeNew });
  const page = pageFor(THEIRS, {}, {});
  await api.run(page, button('rm-tool-mine'));
  assert.deepEqual(asked, [{ owner: 'brady', orb: 'b1', space: 'restomo', ownerName: 'Brady', orbName: 'Owner report' }]);
  assert.equal(T(page).error, undefined);
  await api.run(page, button('rm-tool-mine'));
  assert.equal(T(page).error, 'That orb is not online now.');
});

test('Start my own through the real New orb asks the start route and opens New orb with the words', async () => {
  const page = pageFor(THEIRS, {}, { 'GET /api/phone/peer/brady/b1/start?space=restomo': ok({ words: 'Carry on with the owner report.', model: 'sonnet' }),
    'GET /api/phone/models': ok(modelsAnswer()) });
  await tools.create({ clock: fakeClock(), newPage: require('../web/phone-new.js').create({ clock: fakeClock() }) }).run(page, button('rm-tool-mine'));
  assert.equal(page.opened[0].sheet.kind, 'new');
  assert.equal(page.ui.rm.newOrb.text, 'Carry on with the owner report.');
  assert.deepEqual(page.ui.rm.newOrb.from, { owner: 'brady', orb: 'b1', space: 'restomo', ownerName: 'Brady', orbName: 'Owner report' });
});

test('load asks for your own orb\'s model and account at once, and for the main orb\'s model and space', async () => {
  const page = pageFor(OWN, {}, { 'GET /api/phone/orb/o1/model': ok(MODEL_MENU), 'GET /api/phone/orb/o1/account': ok(ACCOUNTS) });
  await tools.load(page);
  assert.deepEqual(page.calls.map(c => c.url).sort(), ['/api/phone/orb/o1/account', '/api/phone/orb/o1/model']);
  assert.equal(T(page).account.current, 'sam-max');
  const theirs = pageFor(THEIRS, {}, {});
  await tools.load(theirs);
  assert.equal(theirs.calls.length, 0, 'a teammate\'s orb has nothing to load');
});

test('what one orb\'s controls held never shows on another orb\'s sheet', () => {
  const html = tools.html(viewOf(stateWith(), IDLE), uiFor(IDLE, { key: 'o1', said: 'Stopped.', menu: 'model', model: MODEL_MENU }));
  assert.doesNotMatch(html, /Stopped\.|rmt-pop/);
  assert.match(tools.barHtml(viewOf(stateWith(), IDLE), uiFor(IDLE, { key: 'o1', said: 'Stopped.', menu: 'model', model: MODEL_MENU })), /<span class="rmt-cname">Opus<\/span>/,
    'its chip names its own model from the state');
});

test('a press that throws says so under the row instead of going quiet', async () => {
  const page = pageFor(OWN, {}, {});
  page.get = () => { throw new Error('made up'); };
  page.setUi = (orig => patch => { if (patch.rm && patch.rm.tools && patch.rm.tools.menu === 'model') throw new Error('made up'); orig(patch); })(page.setUi.bind(page));
  assert.equal(tools.act(page, button('rm-tool-model')), true);
  await new Promise(r => setImmediate(r));
  assert.equal(T(page).error, 'Something went wrong in Covort. Try again.');
});

test('the home\'s model presses (PX decision 3) reach the chip module through this module\'s act and run', async () => {
  const page = fakePage({ ui: { state: stateWith(), sheet: null, rm: {} }, answers: { 'GET /api/phone/orb/o1/model': ok(MODEL_MENU) } });
  assert.equal(await tools.run(page, button('rm-model-open', { orb: 'o1' })), true);
  assert.equal(page.ui.rm.home.open, 'o1');
  assert.deepEqual(page.ui.rm.home.orbs.o1.model, MODEL_MENU);
  assert.equal(tools.act(page, button('rm-model-dismiss')), true);
  await new Promise(r => setImmediate(r));
  assert.equal(page.ui.rm.home.open, '');
  const asked = [];
  const own = tools.create({ chip: { owns: () => true, run: () => { asked.push('run'); return Promise.resolve(true); }, act: () => { asked.push('act'); return true; } } });
  await own.run(page, button('rm-model-open', { orb: 'o1' }));
  own.act(page, button('rm-model-open', { orb: 'o1' }));
  assert.deepEqual(asked, ['run', 'act']);
});

test('act takes only its own presses', () => {
  const page = pageFor(OWN, {}, {});
  assert.equal(tools.act(page, button('rm-new-start')), false);
  assert.equal(tools.act(page, button('tab')), false);
  assert.equal(tools.act(page, undefined), false);
  assert.equal(tools.act(page, button('rm-tool-dismiss')), true);
  assert.equal(tools.act(page, button('rm-tool-unknown')), true);
  assert.equal(tools.html(null, { state: stateWith(), sheet: null, rm: {} }), '', 'no sheet, no controls');
});

test('every word is escaped and ids reach the routes encoded and checked', async () => {
  const hostile = { current: 'x', items: [{ id: 'x', name: '<img src=x>', short: '<b>', full: '"', kind: 'claude', color: 'red', on: true, say: '' }] };
  const html = draw(OWN, { model: hostile, menu: 'model' });
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /style="--c:#9fb4ac"/);
  const page = pageFor(OWN, {}, {});
  await tools.run(page, button('rm-tool-pick', { model: '../../x' }));
  await tools.run(page, button('rm-tool-switch', { account: 'a/b' }));
  assert.equal(page.calls.length, 0);
});

test('the copy is plain: no em dash, no exclamation mark, and the file stays within 400 lines', () => {
  const said = JSON.stringify(tools.WORDS) + Object.values(tools.WORDS).filter(w => typeof w === 'function').map(w => w('Fable', 'Restomo')).join(' ');
  assert.doesNotMatch(said, /\u2014|!/);
  const source = fs.readFileSync(path.join(__dirname, '..', 'web', 'phone-orb-tools.js'), 'utf8');
  assert.doesNotMatch(source, /\u2014/);
  assert.ok(source.split('\n').length <= 400);
});

test('style adds its sheet and the chip\'s once', () => {
  const added = [];
  const doc = { head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: id => added.find(e => e.id === id) || null };
  tools.style(doc);
  tools.style(doc);
  assert.deepEqual(added.map(e => e.id), ['rmc-style', 'rmt-style'], 'the chip\'s and the menus\' look first (web/phone-model-chip.js), then the row\'s');
  const css = added[1].textContent;
  assert.doesNotMatch(css, /\.rmt-mrow\{/, 'the chip has no line of its own: it is in the bar');
  assert.match(css, /\.rmt-low\{top:52px\}/, 'a menu of the row drops from under that row');
  assert.match(css, /\.rmt-pop/);
  // The row is measured by its own width, never the window's, so a pane docked on an iPad upright is tight too: what is
  // left of the week folds away, then Start again's words; the pill clips and cuts its name with an ellipsis.
  assert.match(css, /\.rmt-row\{[^}]*container:rmt\/inline-size/);
  assert.match(css, /@container rmt \(max-width:460px\)\{\.rmt-pill \.rmt-left\{display:none\}\}/);
  assert.match(css, /@container rmt \(max-width:400px\)\{\.rmt-again\{width:44px;padding:0\}\.rmt-again \.rmt-word\{display:none\}\}/);
  assert.match(css, /\.rmt-pill\{[^}]*overflow:hidden/);
  assert.match(css, /\.rmt-aname\{[^}]*text-overflow:ellipsis/);
  assert.doesNotMatch(css, /max-width: 759px|min-width:4\.5em/);
  assert.match(css, /\.rmt-danger\{border-color:#8a5140;background:#2a1713;color:#ffc4b6;font-weight:600\}/, 'the danger style Settings uses');
});
