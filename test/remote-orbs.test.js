'use strict';
// lib/remote-orbs.js: what a paired device may do with the computer's orbs (RM, sections 2.1, D1, D3, D4, D6, D7, R6
// to R20). Every call goes to a made-up ctx: orbs with a fake terminal and window, a main orb, the models, accounts,
// mail, live and model parts as small recorders. Folders are temp folders; names, ids and tokens are made up, and the
// token is built at run time. Nothing starts Claude Code, opens a window or reaches the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const orbs = require('../lib/remote-orbs');
const suggest = require('../lib/suggest');

const TOKEN = ['made', 'up', String(process.pid)].join('-');
const MODELS = Object.freeze([
  { id: 'fable', name: 'Fable', full: 'Claude Fable 5.2', kind: 'claude', model: 'claude-fable-5-2', color: '#E2620E', goodAt: 'Planning a large change.', cost: 'Uses the Claude plan\'s weekly limit.' },
  { id: 'opus', name: 'Opus', full: 'Claude Opus 5.6', kind: 'claude', model: 'claude-opus-5-6', color: '#7C3AED', goodAt: 'Hard reasoning.', cost: 'Uses the weekly Opus limit.' },
  { id: 'gemma', name: 'Gemma', full: 'Gemma 3', kind: 'local', model: 'gemma3:4b', size: 4, color: '#2E8B57', goodAt: 'Quick local work.', cost: 'Free on this computer.' },
  { id: 'qwen', name: 'Qwen', full: 'Qwen 3', kind: 'local', model: 'qwen3:8b', size: 5, color: '#336699', goodAt: 'Local coding.', cost: 'Free on this computer.' },
]);
const MENU = Object.freeze([
  { id: 'main', label: 'Main', provider: 'claude', slot: '', owner: 'sam', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: '' },
  { id: 'account-3', label: 'Second sign-in', provider: 'claude', slot: 'account-3', owner: 'sam', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: '' },
  { id: 'brady-max', label: 'Brady Max', provider: 'claude', slot: 'account-4', owner: 'brady', group: 'pooled', tag: 'Pooled, from Brady', on: true, signedIn: true, say: '' },
  { id: 'brady-old', label: 'Brady Old', provider: 'claude', slot: '', owner: 'brady', group: 'pooled', tag: 'Pooled, from Brady', on: false, signedIn: false,
    say: 'Brady signs in to this account once on this computer, and then it works here.' },
]);
const BRADY_ORB = 'bradypc_scan_a1b2';
const PEERS = Object.freeze([
  { person: 'brady', name: 'Brady', color: '#e3a6ff', online: true, orbs: [
    { id: BRADY_ORB, name: 'Room scan: wall fitting', workspace: 'restomo', state: 'working', model: { id: 'opus', name: 'Opus' }, step: { n: 2, of: 6 },
      doing: 'Changing how walls snap to corners', done: ['Read the scan files'], touching: { project: 'Restomo' } },
    { id: 'bradypc_side_c3d4', name: 'Side job', workspace: 'side-work', state: 'idle', model: { id: 'fable', name: 'Fable' } },
    { id: 'bradypc_local_e5f6', name: 'Local notes', workspace: 'restomo', state: 'idle', model: { id: 'llama', name: 'Llama' } },
  ] },
  { person: 'lee', name: 'Lee', online: false, orbs: [{ id: 'leepc_notes_a0b0', name: 'Notes', workspace: 'restomo', model: { id: 'fable', name: 'Fable' } }] },
  { person: 'sam', name: 'Sam', online: true, orbs: [{ id: 'sampc_self_f0f0', name: 'Mine', workspace: 'restomo', model: { id: 'fable', name: 'Fable' } }] },
]);

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-remote-orbs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

const fakeWin = () => ({ closed: 0, close() { this.closed += 1; }, isDestroyed() { return this.closed > 0; } });
const fakeTerm = () => ({ written: [], write(d) { this.written.push(d); } });

/** One of the person's orbs: its folder with a status.json, a fake window, and a fake terminal unless term is false. */
function addOrb(ctx, { orbId, model = 'fable', name = '', status = {}, term = true, stateSeen = '' }) {
  const dir = path.join(ctx.root, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ v: 2, id: orbId, name, ...status }));
  const rec = { id: model, key: `${model}#${ctx.orbs.size + 1}`, orbId, dir, boardName: `${MODELS.find(m => m.id === model).name} ${ctx.orbs.size + 1}`, win: fakeWin(), term: term ? fakeTerm() : null, stateSeen };
  ctx.orbs.set(rec.key, rec);
  return rec;
}

function modelList(ctx) {
  return MODELS.map(m => ({
    id: m.id, name: m.name, full: m.full, kind: m.kind, color: m.color, tag: m.model, size: m.size || 0, goodAt: m.goodAt, cost: m.cost,
    connected: ctx.connected.includes(m.id), why: ctx.connected.includes(m.id) ? '' : `${m.name} is not ready on this computer.`,
    download: m.kind === 'local' && !ctx.connected.includes(m.id), pulling: ctx.pulling.includes(m.id),
  }));
}

/** A made-up shell context. Every seam records its calls in ctx.calls. */
function madeUp(t, over = {}) {
  const calls = [], sent = [], emitted = [];
  const ctx = {
    root: tempRoot(t), calls, sent, emitted, orbs: new Map(), connected: ['fable', 'gemma'], pulling: [], unsent: new Set(), mailOk: true, opened: 0,
    cfg: { models: MODELS.map(m => ({ ...m })) },
    config: { person: { id: 'sam', name: 'Sam' }, space: 'restomo', workspaces: [{ id: 'restomo', show: 'everyone' }, { id: 'side-work', show: 'mine' }] },
    url: p => `http://127.0.0.1:9${p}`,
    bus: { emit: (name, ...a) => emitted.push([name, ...a]), on: () => {} },
    gate: { refusal: () => 'Claude Code is not on this computer, so orbs cannot start.' },
    unsentIn: rec => ctx.unsent.has(rec.orbId),
    restartTerm: rec => { calls.push(['restartTerm', rec.orbId]); if (ctx.gateShut) return false; rec.term = fakeTerm(); return true; },
  };
  ctx.hub = {
    state: () => ({ space: ctx.config.space, view: 'everyone' }),
    open: p => {
      calls.push(['open', p]);
      if (ctx.openAnswer) return ctx.openAnswer(p);
      ctx.opened += 1;
      const rec = addOrb(ctx, { orbId: `pc1_orb_new${ctx.opened}`, model: p.model });
      return { say: `Started ${rec.boardName} and gave it the job.`, orb: rec.orbId };
    },
    setSpace: p => {
      calls.push(['setSpace', p]);
      if (ctx.spaceRefusal) return { error: ctx.spaceRefusal };
      ctx.config = { ...ctx.config, space: p.space };
      return { ok: true, space: p.space, view: p.view || 'everyone' };
    },
    act: (...a) => { calls.push(['act', ...a]); return { say: 'Started.' }; },
    stop: () => { calls.push(['hub.stop']); return ctx.mainBusy === false ? { ok: false, why: 'The main orb is not working on anything.' } : { ok: true, said: 'Stopping the main orb.' }; },
    models: () => { calls.push(['hub.models']); return { current: 'fable', items: [] }; },
    switchModel: p => { calls.push(['hub.switchModel', p]); return { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' }; },
  };
  ctx.models = {
    list: () => modelList(ctx),
    connected: () => ctx.connected,
    pull: async id => { calls.push(['pull', id]); return ctx.pullAnswer || { ok: true }; },
  };
  ctx.accounts = {
    menu: () => { calls.push(['menu']); return MENU.map(a => ({ ...a })); },
    menuFor: rec => { calls.push(['menuFor', rec.orbId]); return MENU.map(a => ({ ...a })); },
    accountOf: rec => { calls.push(['accountOf', rec.orbId]); return { id: 'main', label: 'Main' }; },
    ready: id => id !== 'account-3',
    switchOrb: (rec, id) => { calls.push(['switchOrb', rec.orbId, id]); return ctx.switchAnswer || { did: 'resumed' }; },
  };
  ctx.usage = { read: q => { calls.push(['usage', q]); return { at: 1, account: { id: 'main', label: 'Main', tag: 'Yours' }, windows: [], models: [], orb: q.orb ? { tokens: 10 } : null }; } };
  ctx.mail = {
    peers: space => { calls.push(['peers', space]); return space === 'restomo' ? PEERS.map(p => ({ ...p, orbs: p.orbs.map(o => ({ ...o })) })) : []; },
    send: async msg => { sent.push(msg); return ctx.mailOk ? { ok: true, id: 'sam-made-up1' } : { ok: false, why: 'This computer is not connected to the workspace yet.' }; },
  };
  // The Live panel's own words, about its corner; the device is told Stopped. (D12).
  ctx.live = { stop: rec => { calls.push(['live.stop', rec.orbId]); rec.term.write('\x1b'); return { ok: true, said: 'Covort pressed Esc in this orb, so its turn stops and the orb comes back from the corner.' }; } };
  ctx.orbModels = {
    menu: rec => { calls.push(['orbModels.menu', rec.orbId]); return { current: rec.id, items: [] }; },
    pick: (rec, p) => { calls.push(['orbModels.pick', rec.orbId, p]); return { ok: true, did: 'held', say: 'Switches to Opus when this turn ends.' }; },
  };
  return Object.assign(ctx, over);
}

const named = (ctx, name) => ctx.calls.filter(c => c[0] === name);

// ---------- R7: a new orb ----------

test('start refuses an unknown model, a command, hidden characters, too many words and a bad space, before anything moves', async t => {
  const ctx = madeUp(t);
  const refused = async (body, error) => {
    const r = await orbs.start(ctx, body);
    assert.deepEqual([r.status, r.body.error], [400, error], JSON.stringify(body));
  };
  await refused({ model: 'gpt' }, orbs.SAY.noModel);
  await refused({ model: '../fable' }, orbs.SAY.noModel);
  await refused({}, orbs.SAY.noModel);
  await refused({ model: 'fable', text: '!rm -rf build' }, orbs.SAY.command);
  await refused({ model: 'fable', text: '  /clear' }, orbs.SAY.command);
  await refused({ model: 'fable', text: `two${String.fromCharCode(27)}[201~ lines` }, orbs.SAY.hidden);
  await refused({ model: 'fable', text: `zero${String.fromCharCode(0x200b)}width` }, orbs.SAY.hidden);
  await refused({ model: 'fable', text: 'one\nand two' }, orbs.SAY.hidden);
  await refused({ model: 'fable', text: 'a'.repeat(2001) }, orbs.SAY.long);
  await refused({ model: 'fable', text: 42 }, orbs.SAY.words);
  await refused({ model: 'fable', space: 'nowhere' }, orbs.SAY.space);
  await refused({ model: 'fable', space: '../restomo' }, orbs.SAY.space);
  await refused({ model: 'fable', account: 'Not An Id' }, orbs.SAY.accountId);
  await refused({ model: 'fable', from: { owner: 'brady', orb: '../x', space: 'restomo' } }, orbs.SAY.from);
  await refused({ model: 'fable', from: { owner: 'brady', orb: BRADY_ORB, space: 'personal' } }, orbs.SAY.from);
  assert.deepEqual(ctx.calls.filter(c => ['open', 'setSpace', 'act'].includes(c[0])), [], 'nothing opened and no space switched');
  assert.equal((await orbs.start(ctx, { model: 'fable', text: 'a'.repeat(2000) })).status, 200, '2,000 characters are fine');
});

test('start opens through the main orb\'s own open with the account, never through act, and answers the new orb', async t => {
  const ctx = madeUp(t);
  const r = await orbs.start(ctx, { model: 'fable', text: '  Plan the price book import.  ', account: 'brady-max' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, orb: { id: 'pc1_orb_new1', name: 'Fable 1' }, say: 'Started Fable 1 on your computer.' });
  assert.deepEqual(named(ctx, 'open'), [['open', { model: 'fable', text: 'Plan the price book import.', account: 'brady-max' }]]);
  assert.deepEqual(named(ctx, 'act'), [], 'act is never called');
  const plain = await orbs.start(ctx, { model: 'gemma' });
  assert.deepEqual(named(ctx, 'open')[1], ['open', { model: 'gemma', text: '', account: '' }], 'no words and the computer picks the account');
  assert.equal(plain.body.orb.id, 'pc1_orb_new2');
});

test('start refuses an account the menu does not offer on and ready for the space, and opens nothing', async t => {
  const ctx = madeUp(t);
  for (const account of ['account-3', 'brady-old', 'nobody-here']) {
    const r = await orbs.start(ctx, { model: 'fable', account });
    assert.deepEqual([r.status, r.body.error], [400, orbs.SAY.account], account);
  }
  assert.deepEqual(named(ctx, 'open'), []);
  const noReady = madeUp(t);
  delete noReady.accounts.ready;
  assert.equal((await orbs.start(noReady, { model: 'fable', account: 'main' })).status, 400, 'without the ready check no account is taken');
});

test('start switches the main orb\'s space first when another is asked, and a refused switch opens nothing', async t => {
  const ctx = madeUp(t);
  const r = await orbs.start(ctx, { model: 'fable', space: 'side-work' });
  assert.equal(r.status, 200);
  assert.deepEqual(ctx.calls.filter(c => ['setSpace', 'open'].includes(c[0])).map(c => c[0]), ['setSpace', 'open']);
  assert.deepEqual(named(ctx, 'setSpace')[0][1], { space: 'side-work' });
  await orbs.start(ctx, { model: 'fable', space: 'side-work' });
  assert.equal(named(ctx, 'setSpace').length, 1, 'the space it shows already is not set again');
  const refused = madeUp(t, { spaceRefusal: 'Covort could not save the change.' });
  const no = await orbs.start(refused, { model: 'fable', space: 'side-work' });
  assert.deepEqual([no.status, no.body.error], [400, 'Covort could not save the change.']);
  assert.deepEqual(named(refused, 'open'), []);
});

test('start answers the main orb\'s own sentence for a model that is not connected, and a gate refusal keeps its orb', async t => {
  const why = 'Opus is not connected on this computer, so it cannot start. Connected now: Fable, Gemma.';
  const ctx = madeUp(t, { openAnswer: () => ({ error: why }) });
  const r = await orbs.start(ctx, { model: 'opus' });
  assert.deepEqual([r.status, r.body], [409, { error: why }]);
  const gated = madeUp(t);
  gated.openAnswer = () => { const rec = addOrb(gated, { orbId: 'pc1_orb_gated', term: false }); return { error: 'Fable 1 could not start Claude Code. The start gate said no.', orb: rec.orbId }; };
  const g = await orbs.start(gated, { model: 'fable' });
  assert.deepEqual([g.status, g.body.orb], [409, { id: 'pc1_orb_gated', name: 'Fable 1' }]);
  const pathy = madeUp(t, { openAnswer: () => ({ error: `Claude Code was not found at ${path.join(os.tmpdir(), 'pat', 'claude.exe')}.` }) });
  assert.doesNotMatch((await orbs.start(pathy, { model: 'fable' })).body.error, /[\\/]/, 'a full path never reaches the device');
  const thrown = madeUp(t, { openAnswer: () => { throw new Error('boom'); } });
  assert.equal((await orbs.start(thrown, { model: 'fable' })).status, 409);
});

// A pooled account offered only in restomo, the space the main orb shows; side-work's menu has it off.
const onlyIn = (ctx, space) => {
  ctx.accounts.menuIn = s => { ctx.calls.push(['menuIn', s]); return MENU.map(a => ({ ...a, on: a.id === 'brady-max' ? s === space : a.on })); };
};

test('start checks the model and the account in the space it joins before the main orb moves, so a refused start moves nothing', async t => {
  const ctx = madeUp(t);
  onlyIn(ctx, 'restomo');
  const account = await orbs.start(ctx, { model: 'fable', account: 'brady-max', space: 'side-work' });
  assert.deepEqual([account.status, account.body.error], [400, orbs.SAY.account]);
  assert.deepEqual(named(ctx, 'menuIn'), [['menuIn', 'side-work']], 'the menu of the space it would join');
  const model = await orbs.start(ctx, { model: 'opus', space: 'side-work' });
  assert.deepEqual([model.status, model.body.error], [409, 'Opus is not connected on this computer, so it cannot start. Connected now: Fable, Gemma.']);
  assert.deepEqual(ctx.calls.filter(c => ['setSpace', 'open'].includes(c[0])), [], 'the main orb never moved and nothing opened');
  assert.equal(ctx.config.space, 'restomo');
  const ok = await orbs.start(ctx, { model: 'fable', account: 'brady-max' });
  assert.equal(ok.status, 200, 'in the space it shows, the account is offered');
  assert.deepEqual(named(ctx, 'menuIn').slice(-1), [['menuIn', 'restomo']]);
});

test('a start the main orb refuses with nothing opened puts its space back; one that opened an orb keeps it there', async t => {
  const ctx = madeUp(t, { openAnswer: () => ({ error: 'Fable could not open.' }) });
  const r = await orbs.start(ctx, { model: 'fable', space: 'side-work' });
  assert.deepEqual([r.status, r.body.error], [409, 'Fable could not open.']);
  assert.deepEqual(named(ctx, 'setSpace').map(c => c[1]), [{ space: 'side-work' }, { space: 'restomo' }]);
  assert.equal(ctx.config.space, 'restomo', 'the computer shows the space it showed');
  const gated = madeUp(t);
  gated.openAnswer = () => { const rec = addOrb(gated, { orbId: 'pc1_orb_gated', term: false }); return { error: 'The start gate said no.', orb: rec.orbId }; };
  assert.equal((await orbs.start(gated, { model: 'fable', space: 'side-work' })).status, 409);
  assert.deepEqual(named(gated, 'setSpace').map(c => c[1]), [{ space: 'side-work' }], 'the small orb stays in the space it joined, showing why');
  const same = madeUp(t, { openAnswer: () => ({ error: 'Fable could not open.' }) });
  await orbs.start(same, { model: 'fable' });
  assert.deepEqual(named(same, 'setSpace'), [], 'no space moved, so none goes back');
});

test('start is refused while twelve orbs are open, and without the main orb', async t => {
  const ctx = madeUp(t);
  for (let i = 0; i < 12; i += 1) addOrb(ctx, { orbId: `pc1_orb_full${i}` });
  const r = await orbs.start(ctx, { model: 'fable', space: 'side-work' });
  assert.deepEqual([r.status, r.body.error], [409, 'Twelve orbs are open on the computer, so close one first.']);
  assert.deepEqual(ctx.calls.filter(c => ['open', 'setSpace'].includes(c[0])), []);
  const noHub = madeUp(t, { hub: null });
  assert.deepEqual((await orbs.start(noHub, { model: 'fable' })).status, 503);
});

test('the started-from mail goes only after a start that worked, to a teammate\'s online orb, built from its record', async t => {
  const ctx = madeUp(t);
  const from = { owner: 'brady', orb: BRADY_ORB, space: 'restomo' };
  assert.equal((await orbs.start(ctx, { model: 'fable', text: 'Start like Brady.', from })).status, 200);
  assert.deepEqual(ctx.sent, [{ kind: 'started-from', to: 'brady', orb: BRADY_ORB, orbName: 'Room scan: wall fitting', space: 'restomo' }]);
  const quiet = async (f, label) => {
    const before = ctx.sent.length;
    assert.equal((await orbs.start(ctx, { model: 'fable', from: f })).status, 200, label);
    assert.equal(ctx.sent.length, before, label);
  };
  await quiet({ owner: 'casey', orb: BRADY_ORB, space: 'restomo' }, 'a made-up owner sends nothing');
  await quiet({ owner: 'lee', orb: 'leepc_notes_a0b0', space: 'restomo' }, 'an offline teammate gets nothing');
  await quiet({ owner: 'sam', orb: 'sampc_self_f0f0', space: 'restomo' }, 'never to the person');
  await quiet({ owner: 'brady', orb: 'bradypc_side_c3d4', space: 'restomo' }, 'an orb in another workspace');
  await quiet({ owner: 'brady', orb: BRADY_ORB, space: 'side-work' }, 'the orb is not in that space');
  const failed = madeUp(t, { openAnswer: () => ({ error: 'Fable is not connected on this computer, so it cannot start.' }) });
  await orbs.start(failed, { model: 'fable', from });
  assert.deepEqual(failed.sent, [], 'a start that did not work sends nothing');
  const broken = madeUp(t);
  broken.mail.send = () => { throw new Error('offline'); };
  assert.equal((await orbs.start(broken, { model: 'fable', from })).status, 200, 'a mail that fails never undoes the start');
});

// ---------- R6 and R8: the models ----------

test('the models view lists every model in order with its words, cost, state, memory and the accounts ready', async t => {
  const ctx = madeUp(t, { pulling: ['qwen'] });
  let fetched = 0;
  const fetch = async (url, opts) => {
    fetched += 1;
    assert.equal(url, 'http://127.0.0.1:9/api/state');
    assert.equal(opts.headers['x-aidinal'], TOKEN);
    return { ok: true, json: async () => ({ memory: { used: 18, total: 32 }, pulls: { qwen: 42 }, ollama: { up: true, live: { 'gemma3:4b': 4 }, disk: { 'gemma3:4b': 3 } } }) };
  };
  let now = 1000;
  const deps = { fetch, env: () => ({ AIDINAL_TOKEN: TOKEN }), now: () => now };
  const r = await orbs.modelsView(ctx, deps);
  assert.equal(r.status, 200);
  const v = r.body;
  assert.deepEqual([v.v, v.space, v.memory], [1, { id: 'restomo', name: 'Restomo', view: 'everyone' }, { used: 18, total: 32 }], 'the space with whose orbs it shows');
  assert.deepEqual(v.spaces, [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }, { id: 'side-work', name: 'Side Work' }]);
  assert.deepEqual(v.items.map(i => i.id), ['fable', 'opus', 'gemma', 'qwen']);
  assert.deepEqual(v.items[0], { id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', goodAt: 'Planning a large change.',
    cost: 'Uses the Claude plan\'s weekly limit.', size: 0, connected: true, why: '', download: false, pulling: false });
  assert.deepEqual([v.items[1].connected, v.items[1].why], [false, 'Opus is not ready on this computer.']);
  assert.deepEqual([v.items[2].inMemory, v.items[2].size], [true, 3], 'a loaded local model, at its size on disk');
  assert.deepEqual([v.items[3].pulling, v.items[3].percent, v.items[3].inMemory, v.items[3].download], [true, 42, false, true]);
  assert.deepEqual(v.accounts, [
    { id: 'main', label: 'Main', tag: 'Yours', group: 'yours', ready: true, say: '' },
    { id: 'account-3', label: 'Second sign-in', tag: 'Yours', group: 'yours', ready: false, say: '' },
    { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', ready: true, say: '' },
    { id: 'brady-old', label: 'Brady Old', tag: 'Pooled, from Brady', group: 'pooled', ready: false, say: MENU[3].say },
  ]);
  await orbs.modelsView(ctx, deps);
  assert.equal(fetched, 1, 'the app server is asked at most every 5 s');
  now += 5000;
  await orbs.modelsView(ctx, deps);
  assert.equal(fetched, 2);
});

test('the models view names the spaces each account can start an orb in, so New orb offers only those for the space it joins', async t => {
  const ctx = madeUp(t);
  ctx.accounts.menuIn = space => MENU.filter(a => a.group !== 'pooled' || space === 'side-work').map(a => ({ ...a }));
  ctx.accounts.menu = () => ctx.accounts.menuIn(ctx.config.space);
  const r = await orbs.modelsView(ctx, { env: () => ({}) });
  assert.deepEqual(r.body.accounts, [
    { id: 'main', label: 'Main', tag: 'Yours', group: 'yours', ready: true, say: '', spaces: ['personal', 'restomo', 'side-work'] },
    { id: 'account-3', label: 'Second sign-in', tag: 'Yours', group: 'yours', ready: false, say: '', spaces: [] },
    { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', ready: false, say: '', spaces: ['side-work'] },
    { id: 'brady-old', label: 'Brady Old', tag: 'Pooled, from Brady', group: 'pooled', ready: false, say: MENU[3].say, spaces: [] },
  ], 'the space shown first, then what another space adds; ready is for the space shown');
});

test('the models view without the server\'s state shows no memory, and without the models part it says so', async t => {
  const ctx = madeUp(t);
  const none = await orbs.modelsView(ctx, { fetch: async () => { throw new Error('no fetch expected'); }, env: () => ({}), now: () => 1 });
  assert.deepEqual(none.body.memory, { used: 0, total: 0 });
  assert.equal(none.body.items[2].inMemory, false);
  const bad = madeUp(t);
  const r = await orbs.modelsView(bad, { fetch: async () => ({ ok: false, json: async () => ({}) }), env: () => ({ AIDINAL_TOKEN: TOKEN }), now: () => 1 });
  assert.deepEqual(r.body.memory, { used: 0, total: 0 });
  const thrown = madeUp(t);
  const th = await orbs.modelsView(thrown, { fetch: async () => { throw new Error('refused'); }, env: () => ({ AIDINAL_TOKEN: TOKEN }), now: () => 1 });
  assert.equal(th.status, 200);
  const noParts = madeUp(t, { models: null });
  assert.equal((await orbs.modelsView(noParts, { env: () => ({}) })).status, 503);
  const noAccounts = madeUp(t, { accounts: null });
  assert.deepEqual((await orbs.modelsView(noAccounts, { env: () => ({}), now: () => 1 })).body.accounts, []);
});

test('a download is asked only for a local model this computer knows, and says it is on its way', async t => {
  const ctx = madeUp(t);
  assert.deepEqual(await orbs.pull(ctx, 'qwen'), { status: 200, body: { ok: true, say: 'Qwen is downloading on your computer. Start it once it says On this computer.' } });
  assert.deepEqual(named(ctx, 'pull'), [['pull', 'qwen']]);
  assert.deepEqual((await orbs.pull(ctx, 'fable')).status, 400, 'a Claude model is never downloaded');
  assert.deepEqual((await orbs.pull(ctx, 'nothing')).status, 400);
  assert.deepEqual(await orbs.pull(ctx, 'gemma'), { status: 409, body: { error: 'Gemma is on this computer already.' } });
  ctx.pulling = ['qwen'];
  assert.equal((await orbs.pull(ctx, 'qwen')).status, 200);
  assert.equal(named(ctx, 'pull').length, 1, 'a download on its way is not asked again');
  const off = madeUp(t, { pullAnswer: { error: 'Ollama is not running, so nothing can be downloaded.' } });
  assert.deepEqual(await orbs.pull(off, 'qwen'), { status: 409, body: { error: 'Ollama is not running, so nothing can be downloaded.' } });
  assert.equal((await orbs.pull(madeUp(t, { models: null }), 'qwen')).status, 503);
});

// ---------- R9 and R10: the model chip ----------

test('the model menu and a switch reach the rec found by id, never a teammate\'s, and never pass unsent', async t => {
  const ctx = madeUp(t);
  addOrb(ctx, { orbId: 'pc1_orb_estimates' });
  assert.deepEqual(await orbs.modelMenu(ctx, 'pc1_orb_estimates'), { status: 200, body: { current: 'fable', items: [] } });
  const r = await orbs.switchModel(ctx, 'pc1_orb_estimates', { model: 'opus', unsent: true });
  assert.deepEqual(r, { status: 200, body: { ok: true, did: 'held', say: 'Switches to Opus when this turn ends.' } });
  assert.deepEqual(named(ctx, 'orbModels.pick'), [['orbModels.pick', 'pc1_orb_estimates', { model: 'opus' }]]);
  assert.equal((await orbs.modelMenu(ctx, BRADY_ORB)).status, 404);
  assert.equal((await orbs.switchModel(ctx, BRADY_ORB, { model: 'opus' })).status, 404);
  assert.equal((await orbs.modelMenu(ctx, '../config')).status, 400);
  assert.equal((await orbs.switchModel(ctx, 'pc1_orb_estimates', { model: 'gpt' })).status, 400);
  assert.equal(named(ctx, 'orbModels.pick').length, 1, 'only the first reached the model part');
  ctx.orbModels.pick = () => ({ ok: false, error: 'No account on this computer has Opus left now, so nothing changed.' });
  assert.deepEqual(await orbs.switchModel(ctx, 'pc1_orb_estimates', { model: 'opus' }), { status: 409, body: { ok: false, error: 'No account on this computer has Opus left now, so nothing changed.' } });
});

test('the main orb\'s chip goes through the main orb\'s own menu and switch', async t => {
  const ctx = madeUp(t);
  assert.equal((await orbs.modelMenu(ctx, 'main')).status, 200);
  assert.deepEqual(await orbs.switchModel(ctx, 'main', { model: 'opus' }), { status: 200, body: { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' } });
  assert.deepEqual(named(ctx, 'hub.switchModel'), [['hub.switchModel', { model: 'opus' }]]);
  assert.equal((await orbs.modelMenu(madeUp(t, { hub: null }), 'main')).status, 503);
  assert.equal((await orbs.modelMenu(madeUp(t, { orbModels: null, orbs: new Map([['k', { orbId: 'pc1_orb_x' }]]) }), 'pc1_orb_x')).status, 503);
});

// ---------- R11 and R12: the account ----------

test('an orb\'s account menu is its own space\'s menu with its usage; the main orb\'s is the menu in use', async t => {
  const ctx = madeUp(t);
  addOrb(ctx, { orbId: 'pc1_orb_estimates' });
  const r = await orbs.accountMenu(ctx, 'pc1_orb_estimates');
  assert.equal(r.status, 200);
  assert.equal(r.body.current, 'main');
  assert.deepEqual(r.body.items[2], { id: 'brady-max', label: 'Brady Max', tag: 'Pooled, from Brady', group: 'pooled', owner: 'brady', on: true, say: '' });
  assert.ok(r.body.items.every(i => !('slot' in i)), 'no slot folder');
  assert.deepEqual(r.body.items.map(i => i.owner), ['sam', 'sam', 'brady', 'brady'], 'whose each is, for the person\'s dot (a person id the phone\'s state already carries)');
  assert.deepEqual(r.body.usage.orb, { tokens: 10 });
  assert.deepEqual(ctx.calls.filter(c => ['menuFor', 'accountOf', 'usage', 'menu'].includes(c[0])), [['menuFor', 'pc1_orb_estimates'], ['accountOf', 'pc1_orb_estimates'], ['usage', { orb: 'pc1_orb_estimates' }]]);
  const main = await orbs.accountMenu(ctx, 'main');
  assert.deepEqual([main.status, main.body.current, main.body.items.length], [200, 'main', 4]);
  assert.deepEqual(ctx.calls.slice(-2), [['menu'], ['usage', {}]]);
  assert.equal((await orbs.accountMenu(ctx, BRADY_ORB)).status, 404);
  const noMenuFor = madeUp(t);
  delete noMenuFor.accounts.menuFor;
  addOrb(noMenuFor, { orbId: 'pc1_orb_estimates' });
  assert.equal((await orbs.accountMenu(noMenuFor, 'pc1_orb_estimates')).status, 503);
});

test('an account switch goes through the accounts part\'s switch for that rec and says what it did', async t => {
  const ctx = madeUp(t);
  addOrb(ctx, { orbId: 'pc1_orb_estimates' });
  const r = await orbs.switchAccount(ctx, 'pc1_orb_estimates', { account: 'brady-max' });
  assert.deepEqual(r, { status: 200, body: { ok: true, did: 'resumed', account: 'brady-max', say: 'Starting again on Pooled, from Brady, with the same chat.' } });
  assert.deepEqual(named(ctx, 'switchOrb'), [['switchOrb', 'pc1_orb_estimates', 'brady-max']]);
  ctx.switchAnswer = { did: 'set' };
  assert.equal((await orbs.switchAccount(ctx, 'pc1_orb_estimates', { account: 'main' })).body.say, 'It starts on Main the next time Claude Code starts here.');
  ctx.switchAnswer = { firstStart: true, say: 'Second sign-in needs one first start in Terminal, so a line in Needs you opens it with you.' };
  assert.deepEqual(await orbs.switchAccount(ctx, 'pc1_orb_estimates', { account: 'account-3' }), { status: 409, body: { ok: false, say: ctx.switchAnswer.say } });
  ctx.switchAnswer = { error: 'Brady Old cannot be used on this computer yet.' };
  assert.deepEqual(await orbs.switchAccount(ctx, 'pc1_orb_estimates', { account: 'brady-old' }), { status: 400, body: { error: 'Brady Old cannot be used on this computer yet.' } });
  const main = await orbs.switchAccount(ctx, 'main', { account: 'brady-max' });
  assert.deepEqual(main, { status: 403, body: { error: 'The main orb moves to another account from its usage line in Needs you.' } });
  assert.equal((await orbs.switchAccount(ctx, 'pc1_orb_estimates', { account: 'Bad Id' })).status, 400);
  assert.equal((await orbs.switchAccount(ctx, BRADY_ORB, { account: 'main' })).status, 404);
  assert.equal(named(ctx, 'switchOrb').length, 4, 'refused ids never reach the switch');
});

// ---------- R13 and R14: Stop and Close ----------

test('Stop refuses a menu wait and unsent words, and computer use still halts in both', async t => {
  const ctx = madeUp(t);
  const keys = addOrb(ctx, { orbId: 'pc1_orb_keys', status: { name: 'Sign in', state: 'keys', waiting: 'keys' } });
  const picker = addOrb(ctx, { orbId: 'pc1_orb_picker', status: { name: 'Price book', state: 'question', waiting: 'question', options: ['Keep it', 'Change it'] } });
  const words = addOrb(ctx, { orbId: 'pc1_orb_words', status: { name: 'Calendar', state: 'working' } });
  ctx.unsent.add('pc1_orb_words');
  const menu = await orbs.stop(ctx, 'pc1_orb_keys');
  assert.deepEqual(menu, { status: 409, body: { ok: false, why: 'Sign in is waiting for a choice on the computer, so Stop would answer it. Answer it there. Anything it was doing on the screen has stopped.' } });
  assert.equal((await orbs.stop(ctx, 'pc1_orb_picker')).status, 409);
  const unsent = await orbs.stop(ctx, 'pc1_orb_words');
  assert.deepEqual(unsent.body, { ok: false, why: 'Words wait unsent in Calendar\'s prompt on the computer, so Stop could send them. Clear them there. Anything it was doing on the screen has stopped.' });
  assert.deepEqual(ctx.emitted, [['live-stop', keys], ['live-stop', picker], ['live-stop', words]]);
  assert.deepEqual(named(ctx, 'live.stop'), []);
  assert.deepEqual([keys, picker, words].map(r => r.term.written), [[], [], []], 'nothing typed');
});

test('Stop on a working orb is the Live panel\'s own Stop once; an idle orb says so; the main orb uses its own stop', async t => {
  const ctx = madeUp(t);
  const busy = addOrb(ctx, { orbId: 'pc1_orb_busy', status: { name: 'Estimates', state: 'working' } });
  addOrb(ctx, { orbId: 'pc1_orb_idle', status: { name: 'Notes', state: 'idle' } });
  addOrb(ctx, { orbId: 'pc1_orb_off', status: { name: 'Ended', state: 'working' }, term: false });
  const seen = addOrb(ctx, { orbId: 'pc1_orb_seen', status: {}, stateSeen: 'working on it' });
  assert.deepEqual(await orbs.stop(ctx, 'pc1_orb_busy'), { status: 200, body: { ok: true, said: 'Stopped.' } });
  assert.deepEqual(named(ctx, 'live.stop'), [['live.stop', 'pc1_orb_busy']]);
  assert.deepEqual(busy.term.written, ['\x1b']);
  // never a status word, and never a sentence built on the orb's name, which often comes from its first message
  assert.deepEqual(await orbs.stop(ctx, 'pc1_orb_idle'), { status: 409, body: { ok: false, why: 'Nothing is running in this orb right now, so there is nothing to stop.' } });
  assert.equal((await orbs.stop(ctx, 'pc1_orb_off')).body.why, 'Nothing is running in this orb right now, so there is nothing to stop.');
  assert.equal((await orbs.stop(ctx, 'pc1_orb_seen')).status, 200, 'the state the orb shows counts too');
  assert.deepEqual(seen.term.written, ['\x1b']);
  assert.deepEqual(await orbs.stop(ctx, 'main'), { status: 200, body: { ok: true, said: 'Stopping the main orb.' } });
  ctx.mainBusy = false;
  assert.deepEqual(await orbs.stop(ctx, 'main'), { status: 409, body: { ok: false, why: 'The main orb is not working on anything.' } });
  assert.equal(named(ctx, 'hub.stop').length, 2);
  ctx.live.stop = () => ({ ok: false, why: 'Claude Code is not running in this orb, so there was nothing to stop.' });
  assert.equal((await orbs.stop(ctx, 'pc1_orb_busy')).status, 409);
  assert.equal((await orbs.stop(madeUp(t, { live: null, orbs: ctx.orbs }), 'pc1_orb_busy')).status, 503);
  assert.equal((await orbs.stop(ctx, BRADY_ORB)).status, 404);
});

test('Close asks first, then closes that orb\'s window only; the main orb never closes', async t => {
  const ctx = madeUp(t);
  const one = addOrb(ctx, { orbId: 'pc1_orb_one', status: { name: 'Fable 1' } });
  const two = addOrb(ctx, { orbId: 'pc1_orb_two', status: { name: 'Opus 1' } });
  assert.deepEqual(await orbs.close(ctx, 'pc1_orb_one', {}), { status: 409, body: { confirm: 'Close Fable 1? Its Claude Code ends, and anything still running in it stops.' } });
  assert.equal(one.win.closed, 0);
  assert.equal((await orbs.close(ctx, 'pc1_orb_one', { confirm: 'yes' })).status, 400);
  assert.deepEqual(await orbs.close(ctx, 'pc1_orb_one', { confirm: true }), { status: 200, body: { ok: true } });
  assert.deepEqual([one.win.closed, two.win.closed], [1, 0]);
  assert.equal((await orbs.close(ctx, 'pc1_orb_one', { confirm: true })).status, 404, 'a closed window is not closed again');
  assert.deepEqual(await orbs.close(ctx, 'main', { confirm: true }), { status: 403, body: { error: 'The main orb never closes.' } });
  assert.equal((await orbs.close(ctx, BRADY_ORB, { confirm: true })).status, 404);
  two.win.close = () => { throw new Error('the window is busy'); };
  assert.deepEqual(await orbs.close(ctx, 'pc1_orb_two', { confirm: true }), { status: 409, body: { error: orbs.SAY.failed } });
});

// ---------- R19 and R20: the main orb's space, and starting again ----------

test('the main orb\'s space is set once through its own function, with a space from the list and a known view', async t => {
  const ctx = madeUp(t);
  assert.deepEqual(await orbs.mainSpace(ctx, { space: 'side-work', view: 'mine' }), { status: 200, body: { ok: true, space: 'side-work', view: 'mine' } });
  assert.deepEqual(named(ctx, 'setSpace'), [['setSpace', { space: 'side-work', view: 'mine' }]]);
  assert.deepEqual((await orbs.mainSpace(ctx, { space: 'nowhere' })).body, { error: orbs.SAY.space });
  assert.deepEqual((await orbs.mainSpace(ctx, { space: 'restomo', view: 'others' })).body, { error: orbs.SAY.view });
  assert.equal((await orbs.mainSpace(ctx, null)).status, 400);
  assert.equal(named(ctx, 'setSpace').length, 1);
  await orbs.mainSpace(ctx, { space: 'restomo' });
  assert.deepEqual(named(ctx, 'setSpace')[1][1], { space: 'restomo' }, 'no view keeps the view');
  ctx.spaceRefusal = 'Covort could not save the change.';
  assert.deepEqual(await orbs.mainSpace(ctx, { space: 'personal' }), { status: 400, body: { error: 'Covort could not save the change.' } });
  assert.equal((await orbs.mainSpace(madeUp(t, { hub: null }), { space: 'personal' })).status, 503);
});

test('an orb whose first start the gate refused is ended too, so the remote offers Start again; one still opening is not', t => {
  const { ownStatuses } = require('../lib/phone-state');
  const ctx = madeUp(t);
  addOrb(ctx, { orbId: 'pc1_orb_ran', term: false }).startedAt = 1;
  addOrb(ctx, { orbId: 'pc1_orb_never', term: false });
  addOrb(ctx, { orbId: 'pc1_orb_live' }).startedAt = 1;
  const ended = () => Object.fromEntries(ownStatuses(ctx).map(o => [o.id, o.ended]));
  ctx.gate.ok = () => true;
  assert.deepEqual(ended(), { pc1_orb_ran: true, pc1_orb_never: false, pc1_orb_live: false }, 'with the gate open, an orb with no terminal yet is still opening');
  ctx.gate.ok = () => false;
  assert.deepEqual(ended(), { pc1_orb_ran: true, pc1_orb_never: true, pc1_orb_live: false }, 'with the gate shut, its start was refused');
  ctx.gate.ok = () => { throw new Error('made-up fault'); };
  assert.equal(ended().pc1_orb_never, false);
});

test('Start again runs only in an orb whose Claude Code ended, once, through the start gate', async t => {
  const ctx = madeUp(t);
  addOrb(ctx, { orbId: 'pc1_orb_running' });
  const ended = addOrb(ctx, { orbId: 'pc1_orb_ended', term: false });
  assert.deepEqual(await orbs.startAgain(ctx, 'pc1_orb_running'), { status: 409, body: { error: 'Claude Code is running in this orb already.' } });
  assert.deepEqual(named(ctx, 'restartTerm'), []);
  assert.deepEqual(await orbs.startAgain(ctx, 'pc1_orb_ended'), { status: 200, body: { ok: true, said: 'Started again with the same chat.' } });
  assert.deepEqual(named(ctx, 'restartTerm'), [['restartTerm', 'pc1_orb_ended']]);
  assert.ok(ended.term);
  const gated = madeUp(t, { gateShut: true });
  addOrb(gated, { orbId: 'pc1_orb_ended', term: false });
  assert.deepEqual(await orbs.startAgain(gated, 'pc1_orb_ended'), { status: 409, body: { error: 'Claude Code is not on this computer, so orbs cannot start.' } });
  gated.gate = null;
  assert.equal((await orbs.startAgain(gated, 'pc1_orb_ended')).body.error, 'Claude Code could not start again in this orb.');
  assert.equal((await orbs.startAgain(ctx, 'main')).status, 403);
  assert.equal((await orbs.startAgain(madeUp(t, { restartTerm: null, orbs: new Map([['k', { orbId: 'pc1_orb_x', term: null }]]) }), 'pc1_orb_x')).status, 503);
});

// ---------- R15 and R16: a teammate's orb ----------

test('Start my own gives the words from the teammate\'s public orb and their model when this computer has it', async t => {
  const ctx = madeUp(t);
  const r = await orbs.peerStart(ctx, 'brady', BRADY_ORB, 'restomo');
  assert.equal(r.status, 200);
  assert.equal(r.body.model, 'opus');
  assert.match(r.body.words, /^Start my own work like Brady's orb "Room scan: wall fitting"\. It works in Restomo\. It is at step 2 of 6\./);
  assert.equal((await orbs.peerStart(ctx, 'brady', 'bradypc_local_e5f6', 'restomo')).body.model, 'fable', 'a model this computer lacks becomes its first Claude model');
  assert.equal((await orbs.peerStart(ctx, 'lee', 'leepc_notes_a0b0', 'restomo')).status, 404);
  assert.equal((await orbs.peerStart(ctx, 'brady', 'bradypc_side_c3d4', 'restomo')).status, 404);
  assert.equal((await orbs.peerStart(ctx, 'Brady', BRADY_ORB, 'restomo')).status, 400);
  assert.equal((await orbs.peerStart(ctx, 'brady', BRADY_ORB, 'personal')).status, 400);
  const bare = madeUp(t, { cfg: { models: [] } });
  assert.equal((await orbs.peerStart(bare, 'brady', BRADY_ORB, 'restomo')).status, 409);
});

test('a suggestion goes only to a teammate\'s orb in that space, with the viewer\'s checks and its cap', async t => {
  const ctx = madeUp(t);
  const r = await orbs.suggest(ctx, 'brady', BRADY_ORB, { text: '  Snap the walls to the nearest corner.  ', space: 'restomo' });
  assert.deepEqual(r, { status: 200, body: { ok: true, said: 'Brady sees it as From Sam and says yes or no. Nothing changes in the orb until then.' } });
  assert.deepEqual(ctx.sent, [{ to: 'brady', orb: BRADY_ORB, orbName: 'Room scan: wall fitting', text: 'Snap the walls to the nearest corner.', space: 'restomo' }]);
  const refused = async (owner, orb, body, status, why) => {
    const x = await orbs.suggest(ctx, owner, orb, body);
    assert.deepEqual([x.status, x.body], [status, { ok: false, why }], JSON.stringify([owner, orb, body]));
  };
  await refused('brady', BRADY_ORB, { text: '', space: 'restomo' }, 400, orbs.SAY.writeFirst);
  await refused('brady', BRADY_ORB, { text: 'a'.repeat(suggest.WORDS_MAX + 1), space: 'restomo' }, 400, `That is longer than ${suggest.WORDS_MAX} characters, so say it in fewer words.`);
  await refused('brady', BRADY_ORB, { text: '!git push', space: 'restomo' }, 400, orbs.SAY.command);
  await refused('brady', BRADY_ORB, { text: `hidden${String.fromCharCode(0x202e)}words`, space: 'restomo' }, 400, orbs.SAY.hidden);
  await refused('brady', 'bradypc_side_c3d4', { text: 'Hello.', space: 'restomo' }, 404, orbs.SAY.peerGone);
  await refused('lee', 'leepc_notes_a0b0', { text: 'Hello.', space: 'restomo' }, 404, orbs.SAY.peerGone);
  await refused('sam', 'sampc_self_f0f0', { text: 'Hello.', space: 'restomo' }, 404, orbs.SAY.peerGone);
  await refused('brady', BRADY_ORB, { text: 'Hello.', space: 'side-work' }, 404, orbs.SAY.peerGone);
  await refused('brady', BRADY_ORB, { text: 'Hello.', space: 'nowhere' }, 400, orbs.SAY.peerId);
  await refused('brady', 'pc1_orb_estimates', { text: 'Hello.', space: 'restomo' }, 400, orbs.SAY.peerId);
  assert.equal(ctx.sent.length, 1, 'nothing else was sent');
  assert.equal((await orbs.suggest(ctx, 'brady', BRADY_ORB, { text: 'a'.repeat(suggest.WORDS_MAX), space: 'restomo' })).status, 200, 'the cap itself is fine');
  ctx.mailOk = false;
  await refused('brady', BRADY_ORB, { text: 'Hello.', space: 'restomo' }, 409, 'This computer is not connected to the workspace yet.');
  await refused('brady', BRADY_ORB, null, 400, orbs.SAY.peerId);
  const noMail = madeUp(t, { mail: { peers: ctx.mail.peers } });
  const nm = await orbs.suggest(noMail, 'brady', BRADY_ORB, { text: 'Hello.', space: 'restomo' });
  assert.deepEqual([nm.status, nm.body.why], [503, orbs.SAY.noMail]);
});

test('the suggestion cap is lib/suggest.js\'s one constant, the mailbox\'s 600', () => {
  assert.equal(suggest.WORDS_MAX, 600);
  const base = { from: 'sam', to: 'brady', orb: BRADY_ORB, now: 1 };
  assert.equal(suggest.makeSuggestion({ ...base, text: 'a'.repeat(suggest.WORDS_MAX) }).ok, true);
  assert.equal(suggest.makeSuggestion({ ...base, text: 'a'.repeat(suggest.WORDS_MAX + 1) }).ok, false);
  assert.equal(orbs.LIMITS.suggestion, suggest.WORDS_MAX);
});

test('every sentence follows the copy rules: no em dash, no exclamation mark', () => {
  const sentences = Object.values(orbs.SAY).map(s => (typeof s === 'function' ? s('Fable 1', 'Sam') : s));
  for (const s of sentences) {
    assert.doesNotMatch(s, /—|!(?! or \/)/, s);   // a ! only where it names the character a command starts with
    assert.match(s, /[.?]$/, s);
  }
});
