'use strict';
// New orb on the remote (web/phone-new.js, RM6): every model in models.json order with its drop, its words and its cost
// words, the picker's availability word or its reason, Download asked first with its size, the memory line above the
// models on this computer, Joins with what switching the space does, only ready accounts, the first message checked
// before anything is sent, and Start through POST /api/phone/orbs, after which the new orb's sheet opens on Plain.
// Pure HTML under Node, the presses through a made-up page; every name and number here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const newPage = require('../web/phone-new.js');
const { madeUpState, deepFreeze } = require('./fixtures/phone/stand-ins');
const { fakePage, fakeClock, quickClock, button, rootWith, ok, modelsAnswer } = require('./fixtures/phone/rm6-page');

const MODELS = deepFreeze(modelsAnswer());
const uiWith = (form = {}, more = {}) => deepFreeze({ state: madeUpState(), sheet: { kind: 'new', id: 'new', title: 'New orb' }, rm: { newOrb: { models: MODELS, ...form } }, ...more });
const draw = (form, more) => newPage.html(null, uiWith(form, more));
const items = html => [...html.matchAll(/data-act="rm-new-model" data-model="([^"]+)"/g)].map(m => m[1]);
const itemOf = (html, id) => {
  const at = html.indexOf(`data-model="${id}"`);
  const start = html.lastIndexOf('<div class="rmn-item', at);
  return html.slice(start, html.indexOf('<div class="rmn-item', at + 1) < 0 ? undefined : html.indexOf('<div class="rmn-item', at + 1));
};
const pageAt = (form = {}, answers = {}, o = {}) => fakePage({ ui: { state: madeUpState(), sheet: { kind: 'new', id: 'new', title: 'New orb' }, rm: { newOrb: { models: MODELS, ...form } }, ...o.ui }, answers, onLoad: o.onLoad });
const form = page => page.ui.rm.newOrb;
// New orb on its own clock, so a download's look again waits for the test, never for real time.
const quiet = () => newPage.create({ clock: fakeClock() });

test('every model shows in models.json order with its words, its cost words and its availability word', () => {
  const html = draw();
  assert.deepEqual(items(html), MODELS.items.map(i => i.id));
  assert.match(itemOf(html, 'fable'), /<span class="rmn-top"><span class="rmn-name">Fable<\/span><span class="rmn-word">Claude<\/span><\/span><span class="rmn-good">Planning a large change and careful work across many files\.<\/span><span class="rmn-cost">Uses the Claude plan&#39;s weekly limit\.<\/span>/);
  assert.match(itemOf(html, 'fable'), /<span class="rmn-word">Claude<\/span>/);
  assert.match(itemOf(html, 'glm'), /<span class="rmn-word">On this computer, <span class="num">32<\/span> GB<\/span>/);
  assert.match(itemOf(html, 'fable'), /style="--c:#e2620e"/, 'its drop is in the model\'s own colour');
  assert.match(html, /<i class="rmn-drop" aria-hidden="true"><\/i>/);
  assert.match(html, /<h3 class="rmn-head">Claude<\/h3>/);
  assert.match(html, /<h3 class="rmn-head">On this computer<\/h3>/);
});

test('a greyed model shows its one sentence why and cannot be picked', async () => {
  const html = draw();
  const opus = itemOf(html, 'opus');
  assert.match(opus, /class="rmn-item off"/);
  assert.match(opus, /data-model="opus" disabled/);
  assert.match(opus, /<span class="rmn-why">No account on this computer has Opus left now\.<\/span>/);
  assert.doesNotMatch(opus, /rmn-cost/, 'the reason stands where the cost would');
  const page = pageAt();
  assert.equal(await newPage.run(page, button('rm-new-model', { model: 'opus' })), true);
  assert.equal(form(page).model, undefined, 'a greyed model is never picked, even when a press reaches it');
  assert.equal(await newPage.run(page, button('rm-new-model', { model: 'opus' }, { disabled: true })), false);
});

test('a download shows its percent, and a local model in memory says so with its size', () => {
  const html = draw();
  assert.match(itemOf(html, 'coder'), /class="rmn-item off pulling"/);
  assert.match(itemOf(html, 'coder'), /<span class="rmn-word">Downloading <span class="num">42<\/span>%<\/span>/);
  assert.match(itemOf(html, 'qwen27'), /<span class="rmn-word">In memory, <span class="num">29<\/span> GB<\/span>/);
  assert.match(itemOf(html, 'gemma4'), /<span class="rmn-word">Download, <span class="num">6<\/span> GB<\/span>/);
  assert.equal(newPage.wordOf({ kind: 'local', pulling: true }), 'Downloading');
  assert.equal(newPage.wordOf({ kind: 'local', pulling: true, percent: 140 }), 'Downloading 100%');
  assert.equal(newPage.wordOf({ kind: 'local', connected: true, size: 0 }), 'On this computer');
  assert.equal(newPage.wordOf({ kind: 'local', connected: false }), '');
});

test('Download asks first with its size, then downloads through the pull route and reads the models again', async () => {
  const answers = { 'POST /api/phone/models/gemma4/pull': ok({ ok: true, say: 'Gemma Small is downloading.' }), 'GET /api/phone/models': ok(MODELS) };
  const page = pageAt({}, answers);
  await newPage.run(page, button('rm-new-model', { model: 'gemma4' }));
  assert.equal(form(page).confirm, 'gemma4');
  assert.equal(form(page).model, undefined, 'asked, not picked');
  const asked = newPage.html(null, page.ui);
  assert.match(asked, /<p>Download Gemma Small\? It is a <span class="num">6<\/span> GB download, and free on this computer once it is here\.<\/p>/);
  assert.match(asked, /data-act="rm-new-pull" data-model="gemma4">Download<\/button><button type="button" class="btn" data-act="rm-new-cancel">Cancel<\/button>/);
  assert.equal(page.calls.length, 0, 'nothing is sent before Download is pressed');
  await newPage.run(page, button('rm-new-cancel'));
  assert.equal(form(page).confirm, '');
  await newPage.run(page, button('rm-new-model', { model: 'gemma4' }));
  await newPage.run(page, button('rm-new-pull', { model: 'gemma4' }));
  assert.deepEqual(page.calls.map(c => [c.method, c.url, c.body]), [['POST', '/api/phone/models/gemma4/pull', {}], ['GET', '/api/phone/models', undefined]]);
  assert.equal(form(page).said, 'Gemma Small is downloading.');
  assert.equal(form(page).confirm, '');
  assert.equal(page.sent, 1, 'the post runs as one of the page\'s sends');
});

test('a refused download says why, and a model that cannot be downloaded is never asked for', async () => {
  const page = pageAt({}, { 'POST /api/phone/models/gemma4/pull': { status: 429, json: { error: 'Two downloads a minute is the most, so wait a moment.' } } });
  await newPage.run(page, button('rm-new-pull', { model: 'gemma4' }));
  assert.equal(form(page).error, 'Two downloads a minute is the most, so wait a moment.');
  await newPage.run(page, button('rm-new-pull', { model: 'fable' }));
  assert.equal(page.calls.length, 1);
});

test('the memory line sits above the models on this computer, its numbers in Consolas', () => {
  const html = draw();
  const memory = html.indexOf('<p class="rmn-mem">Memory <span class="num">18</span> GB of <span class="num">32</span> GB</p>');
  assert.ok(memory > 0);
  assert.ok(memory > html.indexOf('data-model="sonnet"') && memory < html.indexOf('data-model="qwen27"'));
  assert.doesNotMatch(newPage.html(modelsAnswer({ memory: { used: 0, total: 0 } }), uiWith()), /rmn-mem/, 'no memory known, no line');
});

test('Joins shows the space the computer\'s main orb shows, and another picked says what switching does', async () => {
  const html = draw();
  assert.match(html, /<span class="rmn-label">Joins<\/span><button type="button" class="rmn-chip" data-act="rm-new-joins" aria-expanded="false"><span>Personal<\/span>/);
  assert.doesNotMatch(html, /switches to/);
  const page = pageAt();
  await newPage.run(page, button('rm-new-joins'));
  const open = newPage.html(null, page.ui);
  assert.match(open, /role="radio" class="rmn-choice" aria-checked="true" data-act="rm-new-space" data-space="personal">/);
  await newPage.run(page, button('rm-new-space', { space: 'restomo' }));
  const picked = newPage.html(null, page.ui);
  assert.match(picked, /<span>Restomo<\/span>/);
  assert.match(picked, /<p class="rmn-say">The main orb switches to Restomo too, as new orbs join the space it shows\.<\/p>/);
  await newPage.run(page, button('rm-new-space', { space: 'nowhere' }));
  assert.equal(form(page).space, 'restomo', 'a space not in the list is never picked');
});

test('only ready accounts are offered for a Claude model, and a model on this computer needs none', async () => {
  const page = pageAt();
  assert.doesNotMatch(newPage.html(null, page.ui), /rmn-accts/, 'no model picked, no account');
  await newPage.run(page, button('rm-new-model', { model: 'fable' }));
  const html = newPage.html(null, page.ui);
  assert.match(html, /aria-checked="true" data-act="rm-new-account" data-account="">.*As the computer picks/);
  assert.match(html, /data-account="sam-max">.*Sam Max/);
  assert.match(html, /data-account="brady-max">.*Brady Max<\/span><span class="rmn-tag">Pooled, from Brady<\/span>/);
  assert.doesNotMatch(html, /sam-pro|Sam Pro/, 'an account that needs a first start is not offered');
  await newPage.run(page, button('rm-new-account', { account: 'sam-pro' }));
  assert.equal(form(page).account, undefined, 'an account the list does not offer is never picked');
  await newPage.run(page, button('rm-new-account', { account: 'brady-max' }));
  assert.equal(form(page).account, 'brady-max');
  await newPage.run(page, button('rm-new-model', { model: 'qwen27' }));
  const local = newPage.html(null, page.ui);
  assert.doesNotMatch(local, /rmn-accts/);
  assert.match(local, /A model on this computer needs no account\./);
  assert.equal(form(page).account, '', 'a local model drops the account');
});

test('the accounts offered are those the space it joins offers, when the computer names them per space', async () => {
  const withSpaces = { ...MODELS, accounts: [
    { id: 'sam-max', label: 'Sam Max', tag: 'Yours', group: 'yours', ready: true, spaces: ['personal', 'restomo'] },
    { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', ready: false, spaces: ['restomo'] },
  ] };
  const page = pageAt({ models: withSpaces, model: 'fable' });
  const shown = () => [...newPage.html(null, page.ui).matchAll(/data-account="([a-z-]+)"/g)].map(m => m[1]);
  assert.deepEqual(shown(), ['sam-max'], 'Personal, the space shown: no pooled account');
  await newPage.run(page, button('rm-new-account', { account: 'brady-max' }));
  assert.equal(form(page).account, undefined, 'one the space does not offer is never picked');
  await newPage.run(page, button('rm-new-space', { space: 'restomo' }));
  assert.deepEqual(shown(), ['sam-max', 'brady-max'], 'Restomo offers the pooled one');
  await newPage.run(page, button('rm-new-account', { account: 'brady-max' }));
  assert.equal(form(page).account, 'brady-max');
  const answers = { 'POST /api/phone/orbs': { status: 409, json: { error: 'x' } } };
  const sent = pageAt({ models: withSpaces, model: 'fable', space: 'restomo', account: 'brady-max' }, answers);
  await newPage.run(sent, button('rm-new-start'));
  assert.deepEqual(sent.calls[0].body, { model: 'fable', account: 'brady-max', space: 'restomo' });
});

test('Start is off until a model is picked, and names the model with its cost in view', async () => {
  assert.match(draw(), /<p class="rmn-costline muted">Pick a model to start it\.<\/p><button type="button" class="btn primary rmn-start" data-act="rm-new-start" disabled>Start<\/button>/);
  const html = draw({ model: 'sonnet' });
  assert.match(html, /<p class="rmn-costline"><i class="rmn-dot" style="--c:#2563eb" aria-hidden="true"><\/i>Uses the Claude plan&#39;s weekly limit and the weekly Sonnet limit\.<\/p><button type="button" class="btn primary rmn-start" data-act="rm-new-start">Start Sonnet<\/button>/);
  assert.match(draw({ model: 'sonnet', busy: true }), /data-act="rm-new-start" disabled>Starting<\/button>/);
  const page = pageAt();
  await newPage.run(page, button('rm-new-start'));
  assert.equal(page.calls.length, 0);
  assert.equal(form(page).error, 'Pick a model to start it.');
});

test('the first message refuses ! and /, hidden characters and more than 2,000 characters before sending', async () => {
  assert.deepEqual(newPage.checkWords('  Plan the\nprice book   import  '), { ok: true, text: 'Plan the price book import' });
  assert.deepEqual(newPage.checkWords(''), { ok: true, text: '' });
  assert.match(newPage.checkWords('/clear').why, /cannot start with an exclamation mark or a slash/);
  assert.match(newPage.checkWords('  !rm -r folder').why, /cannot start with an exclamation mark or a slash/);
  assert.match(newPage.checkWords(`Plan it${String.fromCharCode(0x200b)}`).why, /hidden character/);
  assert.match(newPage.checkWords(`Plan it${String.fromCharCode(7)}`).why, /hidden character/);
  assert.match(newPage.checkWords('a'.repeat(2001)).why, /at most 2,000 characters/);
  assert.equal(newPage.checkWords('a'.repeat(2000)).ok, true);
  const page = pageAt({ model: 'fable' });
  const sheet = rootWith('rmn-text', '/model opus');
  await newPage.run(page, button('rm-new-start', {}, { root: sheet }));
  assert.equal(page.calls.length, 0, 'nothing is sent');
  assert.equal(form(page).text, '/model opus', 'the words typed are kept');
  assert.match(newPage.html(null, page.ui), /<p class="rmn-error bad" role="alert">A first message cannot start with an exclamation mark or a slash, as Claude Code would run it as a command\.<\/p>/);
});

test('Start sends the model, the words, the account and a changed space, then opens the new orb on Plain', async () => {
  const clock = fakeClock();
  const api = newPage.create({ clock });
  const started = { id: 'pc1_fable_ab12', name: 'Fable 2' };
  const answers = { 'POST /api/phone/orbs': ok({ ok: true, orb: started, say: 'Started Fable 2 on your computer.' }) };
  const page = pageAt({ model: 'fable', account: 'brady-max', space: 'restomo' }, answers, {
    onLoad: p => p.setState({ ...p.ui.state, orbs: [...p.ui.state.orbs, { id: started.id, name: 'Fable 2', own: true, owner: 'sam', state: 'idle' }] }),
  });
  await api.run(page, button('rm-new-start', {}, { root: rootWith('rmn-text', ' Plan the price book import ') }));
  assert.deepEqual(page.calls, [{ method: 'POST', url: '/api/phone/orbs', body: { model: 'fable', text: 'Plan the price book import', account: 'brady-max', space: 'restomo' } }]);
  assert.equal(page.loads, 1, 'the state is read again until the new orb is in it');
  assert.deepEqual(page.opened.map(o => o.sheet), [{ kind: 'orb', id: started.id, owner: 'sam', title: 'Fable 2', tab: 'plain' }]);
  assert.deepEqual(page.ui.rm.tools, { key: started.id, said: 'Started Fable 2 on your computer.' });
  assert.deepEqual({ model: form(page).model, text: form(page).text, busy: form(page).busy }, { model: '', text: '', busy: false }, 'the sheet starts fresh next time');
});

test('Start leaves out what is the default: no words, no account and the space the computer shows already', async () => {
  const page = pageAt({ model: 'qwen27', account: 'sam-max', space: 'personal' }, { 'POST /api/phone/orbs': ok({ ok: true, orb: { id: 'pc1_qwen_cd34', name: 'Qwen 27B 1' } }) }, {
    onLoad: p => p.setState({ ...p.ui.state, orbs: [{ id: 'pc1_qwen_cd34', own: true, owner: 'sam', name: 'Qwen 27B 1' }] }),
  });
  await newPage.run(page, button('rm-new-start'));
  assert.deepEqual(page.calls[0].body, { model: 'qwen27' });
  assert.equal(page.ui.rm.tools.said, 'Started Qwen 27B 1 on your computer.', 'without a sentence from the computer, the page says it');
});

test('a start the computer refuses says the main orb\'s own sentence, and nothing opens', async () => {
  const page = pageAt({ model: 'fable' }, { 'POST /api/phone/orbs': { status: 409, json: { error: 'Twelve orbs are open on the computer, so close one first.' } } });
  await newPage.run(page, button('rm-new-start'));
  assert.equal(form(page).error, 'Twelve orbs are open on the computer, so close one first.');
  assert.equal(form(page).busy, false);
  assert.equal(page.opened.length, 0);
  const lost = pageAt({ model: 'fable' }, { 'POST /api/phone/orbs': { status: 0, json: null } });
  await newPage.run(lost, button('rm-new-start'));
  assert.equal(form(lost).error, 'Covort cannot be reached right now, so nothing started.');
  const signedOut = pageAt({ model: 'fable' }, { 'POST /api/phone/orbs': { status: 401, json: { error: 'Pair first.' } } });
  await newPage.run(signedOut, button('rm-new-start'));
  assert.equal(signedOut.loads, 1, 'a device that is not paired any more goes back to pairing');
});

test('a second Start while one is on its way sends nothing more', async () => {
  let release;
  const page = pageAt({ model: 'fable' }, { 'POST /api/phone/orbs': () => new Promise(r => { release = r; }) });
  const first = newPage.run(page, button('rm-new-start'));
  await newPage.run(page, button('rm-new-start'));
  assert.equal(page.calls.length, 1);
  release({ status: 409, json: { error: 'The main orb is not running.' } });
  await first;
});

test('an orb the state does not show yet is looked for a few times, then its sheet opens all the same', async () => {
  const api = newPage.create({ clock: quickClock });
  const page = pageAt({ model: 'fable' }, { 'POST /api/phone/orbs': ok({ ok: true, orb: { id: 'pc1_fable_ef56', name: 'Fable 3' }, say: 'Started Fable 3 on your computer.' }) });
  await api.run(page, button('rm-new-start'));
  assert.equal(page.loads, 6);
  assert.equal(page.opened[0].sheet.id, 'pc1_fable_ef56');
  const bad = pageAt({ model: 'fable' }, { 'POST /api/phone/orbs': ok({ ok: true, orb: { id: '../x', name: 'Fable 3' } }) });
  await api.run(bad, button('rm-new-start'));
  assert.equal(bad.opened.length, 0, 'an answer with an id of the wrong shape opens nothing');
  assert.equal(form(bad).error, 'Something went wrong in Covort. Try again.');
});

test('a teammate\'s words prefill the first message, with their model and where the words come from', async () => {
  const page = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/models': ok(MODELS) } });
  await quiet().open(page, { words: 'Start from Brady\'s owner report <draft>', model: 'sonnet', opener: '[data-act="rm-tool-mine"]',
    from: { owner: 'brady', orb: 'b1', space: 'restomo', ownerName: 'Brady', orbName: 'Owner report' } });
  assert.deepEqual(page.opened, [{ sheet: { kind: 'new', id: 'new', title: 'New orb' }, opener: '[data-act="rm-tool-mine"]' }]);
  const html = newPage.html(null, page.ui);
  assert.match(html, />Start from Brady&#39;s owner report &lt;draft&gt;<\/textarea>/);
  assert.match(html, /<p class="rmn-from">These words come from Brady&#39;s orb Owner report\. Change them as you like, then start it\.<\/p>/);
  assert.equal(form(page).model, 'sonnet');
  const sent = fakePage({ ui: page.ui, answers: { 'POST /api/phone/orbs': ok({ ok: true, orb: { id: 'pc1_sonnet_aa11', name: 'Sonnet 1' } }) },
    onLoad: p => p.setState({ ...p.ui.state, orbs: [{ id: 'pc1_sonnet_aa11', own: true, owner: 'sam' }] }) });
  await newPage.run(sent, button('rm-new-start', {}, { root: rootWith('rmn-text', 'Start from Brady\'s owner report') }));
  assert.deepEqual(sent.calls[0].body, { model: 'sonnet', text: 'Start from Brady\'s owner report', from: { owner: 'brady', orb: 'b1', space: 'restomo' } });
});

test('startFrom asks the start route for a teammate\'s orb, and refuses an orb of the wrong shape before asking', async () => {
  const from = { owner: 'brady', orb: 'b1', space: 'restomo', ownerName: 'Brady', orbName: 'Owner report' };
  const page = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/peer/brady/b1/start?space=restomo': ok({ words: 'Carry on.', model: 'sonnet' }),
    'GET /api/phone/models': ok(MODELS) } });
  assert.deepEqual(await quiet().startFrom(page, from), { ok: true });
  assert.equal(form(page).text, 'Carry on.');
  assert.equal(page.opened[0].opener, '[data-act="rm-tool-mine"]');
  const bad = fakePage({ ui: { state: madeUpState(), rm: {} } });
  assert.deepEqual(await quiet().startFrom(bad, { ...from, owner: '../x' }), { ok: false, why: 'Starting from that orb did not work. Try again in a moment.' });
  assert.equal(bad.calls.length, 0);
  const gone = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/peer/brady/b1/start?space=restomo': { status: 404, json: { error: 'That orb is not online now.' } } } });
  assert.deepEqual(await quiet().startFrom(gone, from), { ok: false, why: 'That orb is not online now.' });
  assert.equal(gone.opened.length, 0);
  const out = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/peer/brady/b1/start?space=restomo': { status: 401, json: {} } } });
  assert.deepEqual(await quiet().startFrom(out, from), { ok: false, why: '' });
  assert.equal(out.loads, 1);
});

test('a teammate\'s model this computer cannot start is left for the person to pick', async () => {
  const page = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/models': ok(MODELS) } });
  await quiet().open(page, { words: 'Carry on', model: 'opus', from: { owner: 'Brady!', orb: 'b1', space: 'restomo' } });
  assert.equal(form(page).model, '');
  assert.equal(form(page).from, null, 'a from with a wrong owner is dropped');
});

test('the sheet says it is asking, then why the models could not be read, with Try again', async () => {
  assert.match(newPage.html(null, { rm: { newOrb: { loading: true } } }), /Asking the computer for its models\./);
  const page = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/models': { status: 500, json: { error: 'The models could not be read.' } } } });
  await quiet().open(page, {});
  const html = newPage.html(null, page.ui);
  assert.match(html, /<p class="rmn-wait bad" role="alert">The models could not be read\.<\/p><button type="button" class="btn" data-act="rm-new-load">Try again<\/button>/);
  const out = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/models': { status: 401, json: {} } } });
  await quiet().open(out, {});
  assert.equal(out.loads, 1);
});

test('while a model downloads the sheet asks again every 5 s, and stops once it closes', async () => {
  const clock = fakeClock();
  const api = newPage.create({ clock });
  const page = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/models': ok(MODELS) } });
  await api.open(page, {});
  assert.deepEqual(clock.pending(), [5000]);
  await clock.fire();
  assert.equal(page.calls.filter(c => c.url === '/api/phone/models').length, 2);
  page.closeSheet();
  await clock.fire();
  assert.equal(page.calls.filter(c => c.url === '/api/phone/models').length, 2, 'a closed sheet asks nothing');
  assert.deepEqual(clock.pending(), []);
  const still = fakePage({ ui: { state: madeUpState(), rm: {} }, answers: { 'GET /api/phone/models': ok(modelsAnswer({ items: MODELS.items.filter(i => i.pulling !== true) })) } });
  await api.open(still, {});
  assert.deepEqual(clock.pending(), [], 'nothing downloading, nothing asked again');
});

test('the words typed are kept on any press in the sheet and on a change of the box', async () => {
  const page = pageAt();
  await newPage.run(page, button('rm-new-joins', {}, { root: rootWith('rmn-text', 'Half a thought') }));
  assert.equal(form(page).text, 'Half a thought');
  await newPage.run(page, { tagName: 'INPUT', dataset: { act: 'rm-new-text' }, value: 'A whole thought', closest: () => null });
  assert.equal(form(page).text, 'A whole thought');
  assert.match(newPage.html(null, page.ui), /id="rmn-text" name="text" rows="1" data-grow data-voice data-act="rm-new-text" data-keep [^>]*>A whole thought<\/textarea>/);
});

test('a press that throws says so on the sheet instead of going quiet', async () => {
  const page = pageAt({ model: 'fable' });
  page.post = () => { throw new Error('made up'); };
  page.sending = () => { throw new Error('made up'); };
  assert.equal(newPage.act(page, button('rm-new-start')), true);
  await new Promise(r => setImmediate(r));
  assert.equal(form(page).error, 'Something went wrong in Covort. Try again.');
  assert.equal(form(page).busy, false);
});

test('act takes only its own presses, and the New tile opens the sheet', () => {
  const page = pageAt({}, { 'GET /api/phone/models': ok(MODELS) });
  assert.equal(newPage.act(page, button('rm-tool-stop')), false);
  assert.equal(newPage.act(page, button('close')), false);
  assert.equal(newPage.act(page, null), false);
  assert.equal(newPage.act(page, button('rm-newer')), false);
  assert.equal(quiet().act(page, button('rm-new')), true);
  assert.equal(page.opened[0].sheet.kind, 'new');
});

test('every word from the computer is escaped, and no colour but #rrggbb reaches a style', () => {
  const hostile = modelsAnswer({ items: [{ id: 'fable', name: 'Fa<b>ble', short: 'F', color: 'red;background:url(x)', kind: 'claude', goodAt: '<script>x</script>',
    cost: '"quoted"', connected: true }], accounts: [{ id: 'sam-max', label: '<img src=x>', tag: 'Yours', group: 'yours', ready: true }],
  spaces: [{ id: 'personal', name: '<i>Personal</i>' }] });
  const html = newPage.html(hostile, uiWith({ model: 'fable' }));
  assert.doesNotMatch(html, /<b>ble|<script>|<img|<i>Personal/);
  assert.match(html, /Fa&lt;b&gt;ble/);
  assert.match(html, /style="--c:#8fa59a"/);
  assert.doesNotMatch(html, /url\(x\)/);
});

test('the copy is plain: no em dash, no exclamation mark', () => {
  const words = JSON.stringify(newPage.WORDS) + Object.values(newPage.WORDS).filter(w => typeof w === 'function').map(w => w('Fable', 'Restomo')).join(' ');
  assert.doesNotMatch(words, /\u2014|!/);
  const source = fs.readFileSync(path.join(__dirname, '..', 'web', 'phone-new.js'), 'utf8');
  assert.doesNotMatch(source, /\u2014/);
  assert.ok(source.split('\n').length <= 400, 'web/phone-new.js stays within 400 lines');
});

test('style adds its sheet once', () => {
  const added = [];
  const doc = { head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: id => added.find(e => e.id === id) || null };
  newPage.style(doc);
  newPage.style(doc);
  assert.equal(added.length, 1);
  assert.equal(added[0].id, 'rmn-style');
  assert.match(added[0].textContent, /\.rmn-pick/);
  newPage.style(null);
});
