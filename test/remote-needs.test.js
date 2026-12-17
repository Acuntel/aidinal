'use strict';
// Needs you on the remote (briefs/RM.md 4.2 "changed", S8, S9, S10, D11) through the real phone listener: Yes on a new
// model and Go ahead anyway on an overlap only when the line's detail reaches the device whole, words only with Answer
// and Reword, each press through the main orb's own press, See his orb and Open orb as sheets that never post, a first
// start answered on the computer, and a device named by the kind its User-Agent says. Port 0 and temp folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const phoneAuth = require('../lib/phone-auth');
const { readPhone, writePhone } = require('../lib/phone-server');
const { standInHub, addOrb, addTeammates, phoneCtx, phoneFile, ask, startServer, pairPhone, sats } = require('./fixtures/phone/stand-ins');

const WHOLE = 'Decide this on the computer, where it shows whole.';
// Secret-looking words are made at run time, so this file holds none for the repo's secret scan.
const MADE_UP_KEY = ['s', 'k-ant-', 'api03-', 'Q7'.repeat(24)].join('');

function restomoOrbs(ctx) {
  addOrb(ctx, { model: 'fable', orbId: 'sampc1_estimates', status: { name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo',
    state: 'working', step: { n: 3, of: 7 }, doing: 'Reading the room sizes', done: ['Added the rooms'], sats: sats(2, 1, 1, 3), at: 2000 } });
  addOrb(ctx, { model: 'qwen27', orbId: 'sampc1_price_book', status: { name: 'Price book: import', model: { id: 'qwen27', name: 'Qwen Coder' }, workspace: 'restomo',
    state: 'question', waiting: 'question', question: 'Which price column is the list price?', options: [], sats: sats(0, 0, 0, 0), at: 2100 } });
}
// The Needs you list, each act kept: [id, button, words].
function keptActs(ctx) {
  const store = ctx.needs, acted = [];
  ctx.needs = { list: () => store.list(), on: fn => store.on(fn), add: l => store.add(l), act: (...a) => { acted.push(a); return store.act(...a); } };
  return acted;
}

test('Yes on a new model and Go ahead anyway on an overlap only when the line\'s detail reaches the device whole', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const acted = keptActs(ctx);
  const add = line => { const r = ctx.needs.add(line); assert.ok(r.ok, r.why); return r.line.id; };
  const elsewhere = path.join(ctx.workdir, 'notes', 'plan.md');
  const ids = {
    whole: add({ kind: 'model', text: 'Start a Fable orb for this job? It uses your plan.', detail: 'Write the estimate notes. It uses your plan, about 2 dollars.', buttons: ['yes', 'no'], data: { model: 'fable' } }),
    path: add({ kind: 'model', text: 'Start an Opus orb for this job? It uses your plan.', detail: `Read ${elsewhere} and sum it. It uses your plan.`, buttons: ['yes', 'no'], data: { model: 'opus' } }),
    secret: add({ kind: 'model', text: 'Start a Sonnet orb for this job? It uses your plan.', detail: `Use the key ${MADE_UP_KEY} for it.`, buttons: ['yes', 'no'], data: { model: 'sonnet' } }),
    held: add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A prompt for Estimates was held so two orbs do not change the same files.',
      detail: 'Add the tax line under the totals.', buttons: ['see-orb', 'suggest', 'go-ahead'], data: { other: 'sampc1_price_book', own: true, prompt: 'Add the tax line under the totals.' } }),
    hidden: add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A prompt for Estimates was held so two orbs do not change the same files.',
      detail: `Read ${elsewhere} first.`, buttons: ['see-orb', 'go-ahead'], data: { other: 'bradypc1_room_scan', own: false, owner: 'brady' }, dedupe: 'overlap|second' }),
  };
  addTeammates(ctx);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const byId = Object.fromEntries((await ask(port, { path: '/api/phone/state', cookie })).json.needs.map(l => [l.id, l]));
  assert.deepEqual([byId[ids.whole].buttons, byId[ids.whole].detail, byId[ids.whole].note], [['yes', 'no'], 'Write the estimate notes. It uses your plan, about 2 dollars.', '']);
  for (const id of [ids.path, ids.secret]) assert.deepEqual([byId[id].buttons, byId[id].note], [['no'], WHOLE], 'a path shortened or a key left out is not whole');
  assert.deepEqual([byId[ids.held].buttons, byId[ids.held].opens], [['suggest', 'go-ahead'], [{ button: 'see-orb', orb: 'sampc1_price_book', owner: 'sam', tab: 'plain' }]]);
  assert.deepEqual([byId[ids.hidden].buttons, byId[ids.hidden].note, byId[ids.hidden].opens],
    [[], WHOLE, [{ button: 'see-orb', orb: 'bradypc1_room_scan', owner: 'brady', tab: 'plain' }]], 'See his orb opens a teammate\'s orb on the phone');
  const post = (id, body) => ask(port, { method: 'POST', path: `/api/phone/needs/${id}`, body, cookie });
  for (const id of [ids.path, ids.secret]) assert.deepEqual([(await post(id, { button: 'yes' })).status, (await post(id, { button: 'yes' })).json.error], [403, WHOLE]);
  assert.deepEqual([(await post(ids.hidden, { button: 'go-ahead' })).status, (await post(ids.hidden, { button: 'see-orb' })).status], [403, 400]);
  assert.deepEqual(acted, [], 'nothing reached the Needs you list');
  assert.equal((await post(ids.whole, { button: 'yes' })).status, 200);
  assert.deepEqual(acted, [[ids.whole, 'yes', '']]);
});

test('words go only with Answer and Reword: a text sent with Suggest or Go ahead anyway never reaches the Needs you list', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const acted = keptActs(ctx);
  const overlap = () => ctx.needs.add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A prompt for Estimates was held so two orbs do not change the same files.',
    detail: 'Add the tax line.', buttons: ['see-orb', 'suggest', 'go-ahead'], data: { other: 'sampc1_price_book', own: true, prompt: 'Add the tax line.' }, dedupe: `o${acted.length}` }).line.id;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  for (const [button, text] of [['suggest', '!git push --force'], ['go-ahead', 'Delete every file.']]) {
    const r = await ask(port, { method: 'POST', path: `/api/phone/needs/${overlap()}`, body: { button, text }, cookie });
    assert.equal(r.status, 200, r.text);
  }
  assert.deepEqual(acted.map(a => a.slice(1)), [['suggest', ''], ['go-ahead', '']]);
});

test('a press goes through the main orb\'s own, so Switch account on its usage-limit line reaches ctx.hub.press', async t => {
  const ctx = phoneCtx(t);
  const acted = keptActs(ctx);
  const pressed = [];
  ctx.hub = { ...standInHub(ctx.bus), press: async p => { pressed.push(p); return ctx.needs.act(p.id, p.button, p.words); } };
  const line = ctx.needs.add({ kind: 'account', orb: '', orbName: 'Main orb', text: 'The main orb reached its usage limit on Main.', buttons: ['switch-account', 'wait'],
    data: { main: true, account: 'pooled-brady' } }).line;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { method: 'POST', path: `/api/phone/needs/${line.id}`, body: { button: 'switch-account', text: 'ignored' }, cookie });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(pressed, [{ id: line.id, button: 'switch-account', words: '' }]);
  assert.deepEqual(acted, [[line.id, 'switch-account', '']], 'through the main orb\'s press, which acts on the list once');
});

test('a first-start account line is answered on the computer, and its Open orb opens nothing on the phone', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const id = ctx.needs.add({ kind: 'account', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'Pooled needs one first start in Terminal before this orb can use it.',
    buttons: ['open-orb'], data: { account: 'pooled-brady', firstStart: true } }).line.id;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const line = (await ask(port, { path: '/api/phone/state', cookie })).json.needs.find(l => l.id === id);
  assert.deepEqual([line.buttons, line.opens, line.note], [[], [], 'This account starts the first time in its Terminal on the computer.']);
});

test('a device is named by the kind its User-Agent says, never by the name it sends', async t => {
  const cases = [['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148', 'iPhone'], ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 'iPad'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile', 'Android phone'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Safari/605.1.15', 'Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0', 'Windows computer'], ['Mozilla/5.0 (X11; Linux x86_64)', 'Browser'], ['', 'Browser'], [undefined, 'Browser'], [42, 'Browser']];
  for (const [ua, name] of cases) assert.equal(phoneAuth.deviceName(ua), name, String(ua));
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const made = phoneAuth.newCode(Date.now());
  writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: made.state });
  const r = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: made.code, name: 'Brady <b>phone</b>' }, headers: { 'user-agent': cases[4][0] } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(readPhone(phoneFile(ctx)).devices.map(d => d.name), ['Windows computer']);
});

// Since iPadOS 13 an iPad's Safari, and a Home Screen app on it, says it is a Mac; only its touch screen tells them apart.
test('an iPad that says it is a Mac is named iPad by its touch screen, and an Android tablet is not named a phone', async t => {
  const IPADOS = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
  assert.equal(phoneAuth.deviceName(IPADOS, { touch: true }), 'iPad');
  assert.equal(phoneAuth.deviceName(IPADOS, { touch: false }), 'Mac');
  assert.equal(phoneAuth.deviceName(IPADOS, { touch: 'yes' }), 'Mac', 'only a true touch counts');
  assert.equal(phoneAuth.deviceName(IPADOS), 'Mac');
  assert.equal(phoneAuth.deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0', { touch: true }), 'Windows computer', 'a touch laptop stays a computer');
  assert.equal(phoneAuth.deviceName('Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'), 'Android tablet');
  assert.equal(phoneAuth.deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36'), 'Android phone');
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  for (const [touch, name] of [[true, 'iPad'], ['true', 'Mac']]) {
    const made = phoneAuth.newCode(Date.now());
    writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: made.state });
    const r = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: made.code, touch }, headers: { 'user-agent': IPADOS } });
    assert.equal(r.status, 200, r.text);
    assert.equal(readPhone(phoneFile(ctx)).devices.slice(-1)[0].name, name, String(touch));
  }
});
