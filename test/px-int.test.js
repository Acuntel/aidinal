'use strict';
// The joins of the PX build (PXA, PXT and PXR merged on build/PXX), each where two packages meet:
//   - an orb that could not resume after Restart all gets a real Start again button, on the computer and the phone, and
//     pressing it starts that orb again on its own chat;
//   - Restart all brings an opus orb back on the Opus models.json names now (claude-opus-5-6);
//   - the main orb's words waiting unsent in its prompt, or a message of its own going in, hold its restart;
//   - words a phone types into your own orb with no Enter hold its model switch and Restart all, and a phone's posts
//     of several keys (a predictive fix, Backspace at the start of its box) are counted key by key;
//   - a model switch is held whenever the phone's terminal shows its picker keys, so the two never fight;
//   - the Needs you page has its own address, so Back closes it like the phone's other full pages.
// Folders are temp ones with made-up people; nothing starts a program, and the servers listen on this computer only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { fakeCtx } = require('../test-support/fake-ctx.js');
const needsLib = require('../lib/needs.js');
const hubChat = require('../lib/hub-chat.js');
const phoneState = require('../lib/phone-state.js');
const launch = require('../lib/launch.js');
const ms = require('../lib/model-switch.js');
const { waitsOnMenu } = require('../lib/stop-now.js');
const { keyWaitOf } = require('../lib/phone-orbs.js');
const { createMainModel } = require('../lib/main-model.js');
const configLib = require('../lib/config.js');
const part = require('../parts/78-restart.js');
const viewerPart = require('../parts/36-viewer.js');
const modelPart = require('../parts/77-model.js');
const termSizes = require('../lib/term-size.js');
const { createDoors } = require('../lib/doors');
const phoneNeeds = require('../web/phone-needs.js');
const nav = require('../web/phone-nav.js');
const { phoneCtx, ask, startServer, pairPhone, madeUpState } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const SESSION = '00000000-0000-4000-8000-0000000000b2';
const MODELS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'models.json'), 'utf8'));
const OPUS_NOW = 'claude-opus-5-6';
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tempDir = prefix => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(d); return d; };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const statusFile = (rec, state, turn = 'none') => writeJson(path.join(rec.dir, 'status.json'), { v: 2, state, waiting: null, options: [], name: '', local: { turn, turnAt: 1, exited: false } });

// ---------- the Restart all part on a stand-in shell ----------

function setup({ restartOk = () => true, cfg = MODELS, mainState = {} } = {}) {
  const dataDir = tempDir('aidinal-pxx-restart-');
  const calls = { restart: [], typed: [], mainRestart: 0 };
  const main = { running: true, ready: true, startedAt: 1, pending: 0, busy: false, turn: false, unsent: false, ...mainState };
  const store = needsLib.createStore({ file: path.join(dataDir, 'needs.json') });
  const ctx = fakeCtx({
    dataDir, ROOT: path.join(__dirname, '..'), SMOKE: false, cfg: JSON.parse(JSON.stringify(cfg)), notices: [],
    memory: { admitOrb: () => ({ ok: true }) },
    restartTerm: rec => { calls.restart.push({ key: rec.key, session: rec.session, id: rec.id }); if (!restartOk(rec)) { rec.term = null; return false; } rec.term = { write() {} }; return true; },
    typeWhenReady: (rec, words, o = {}) => { calls.typed.push({ key: rec.key, words, enter: o.enter === true }); return 'queued'; },
    gate: { refusal: () => 'The start check found a problem, so no orb starts.' },
    needs: { list: () => store.list(), add: l => store.add(l), act: (id, b, w) => store.act(id, b, w), resolveFor: () => [], on: fn => store.on(fn), problem: '' },
    orbModels: { menu: rec => ({ current: rec.id, pending: '', items: MODELS.models.map(m => ({ id: m.id, short: m.name })) }) },
    hub: {
      restartTerm: () => { calls.mainRestart += 1; main.startedAt = clock.now; main.ready = false; return { ok: true, started: true }; },
      termState: () => ({ running: main.running, ready: main.ready, startedAt: main.startedAt, pending: main.pending }),
      facts: () => ({ busy: main.busy, running: main.turn, waiting: null, exited: false }),
      unsent: () => main.unsent,
      termTap: () => ({ on: () => () => {} }),
    },
    settingsApi: null,
  });
  ctx.notice = line => ctx.notices.push(line);
  const clock = { now: 1767000000000 };
  const api = part.start(ctx, { tickMs: 0, now: () => clock.now });
  return { ctx, api, calls, clock, main, dataDir };
}

let seq = 0;
function openOrb(t, { id = 'fable', session = SESSION } = {}) {
  seq += 1;
  const orbId = `desk1_mb2k1x9z_${String(seq).padStart(4, '0')}`, dir = path.join(t.dataDir, 'orbs', orbId);
  const rec = { key: `${id}#${seq}`, id, orbId, dir, number: 1, boardName: id === 'opus' ? 'Opus 1' : 'Fable 1', name: '', session, held: null,
    term: { write() {} }, ready: true, grid: { cols: 90, rows: 30 }, win: { isDestroyed: () => false } };
  statusFile(rec, 'idle');
  t.ctx.orbs.set(rec.key, rec);
  return rec;
}
const myLines = t => t.ctx.needs.list().filter(l => l.data && l.data.restartAll === true);

// The line PXR writes for an orb whose chat was not found after Restart all.
function lostLine(t) {
  t.main.running = false;
  const rec = openOrb(t);
  t.api.run();
  t.ctx.bus.emit('term-data', rec, `No conversation found with session ID: ${SESSION}`);
  rec.term = null;
  t.ctx.bus.emit('term-exit', rec, 1);
  return { rec, line: myLines(t)[0] };
}

// ---------- 8. Start again on an orb that could not resume ----------

test('an orb that could not resume is named with a real Start again button, and No', () => {
  const t = setup();
  const { line } = lostLine(t);
  assert.equal(line.text, 'Fable 1 could not resume its chat. Start it again?');
  assert.deepEqual(line.buttons, ['start-again', 'no']);
  assert.ok(needsLib.BUTTONS.includes('start-again'), 'a button the Needs you list knows');
  assert.equal(hubChat.BUTTONS['start-again'], 'Start again', 'its label on the main orb\'s page');
});

test('Start again starts that orb again: a new chat after a lost one, its own chat after a refused start; the line leaves', () => {
  const t = setup();
  const { line } = lostLine(t);
  const before = t.calls.restart.length;
  const pressed = t.ctx.needs.act(line.id, 'start-again');
  assert.equal(pressed.ok, true);
  assert.equal(t.calls.restart.length, before + 1, 'it starts again');
  assert.equal(t.calls.restart.at(-1).session, '', 'a new chat, as the old one was not found');
  assert.equal(myLines(t).length, 0, 'the line leaves');

  let ok = false;
  const r = setup({ restartOk: () => ok });
  r.main.running = false;
  openOrb(r);
  r.api.run();
  const [refused] = myLines(r);
  assert.deepEqual(refused.buttons, ['start-again', 'no']);
  ok = true;
  assert.equal(r.ctx.needs.act(refused.id, 'start-again').ok, true);
  assert.deepEqual(r.calls.restart.map(c => c.session), [SESSION, SESSION], 'Start again resumes its own chat');
  assert.equal(myLines(r).length, 0);
});

test('the phone offers Start again on that line and draws it as the line\'s first button', () => {
  const line = { id: 'l1', kind: 'model', orb: 'desk1-orb1', orbName: 'Fable 1', text: 'Fable 1 could not resume its chat. Start it again?',
    detail: 'Its chat was not found, so Start again begins a new chat from where it stood.', buttons: ['start-again', 'no'], data: { restartAll: true } };
  assert.deepEqual(phoneState.phoneButtons(line), ['start-again', 'no']);
  const html = phoneNeeds.lineHtml({ ...line, buttons: ['start-again', 'no'], title: 'Fable 1' }, {}, true, []);
  assert.match(html, /<button type="button" class="btn primary" data-act="send" data-id="l1" data-button="start-again">Start again<\/button><button type="button" class="btn" data-act="send" data-id="l1" data-button="no">No<\/button>/);
});

test('a paired phone may press Start again on its own computer\'s line, and that orb starts again on its own chat', async t => {
  const restarted = [];
  const ctx = phoneCtx(t, { cfg: JSON.parse(JSON.stringify(MODELS)), memory: { admitOrb: () => ({ ok: true }) }, typeWhenReady: () => 'queued',
    restartTerm: rec => { restarted.push({ key: rec.key, session: rec.session }); rec.term = { write() {} }; return true; } });
  const dir = path.join(ctx.dataDir, 'orbs', 'sampc1_mb2k1x9z_00e1');
  const rec = { key: 'fable#9', id: 'fable', orbId: 'sampc1_mb2k1x9z_00e1', dir, number: 1, boardName: 'Estimates', name: '', session: SESSION, held: null, term: null };
  statusFile(rec, 'idle');
  ctx.orbs.set(rec.key, rec);
  part.start(ctx, { tickMs: 0 });
  const added = ctx.needs.add({ kind: 'model', orb: rec.orbId, orbName: 'Estimates', text: 'Estimates could not start again. Start it again?',
    detail: 'Its Claude Code ended before its chat came back. Start again starts it with the same chat.', buttons: ['start-again', 'no'],
    dedupe: `restart-all|${rec.orbId}`, data: { restartAll: true, main: false, orb: rec.orbId, key: rec.key, how: 'resume' } });
  assert.ok(added.ok, added.why);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.deepEqual(s.needs.find(l => l.id === added.line.id).buttons, ['start-again', 'no']);
  const r = await ask(port, { method: 'POST', path: `/api/phone/needs/${added.line.id}`, body: { button: 'start-again' }, cookie });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.deepEqual(restarted, [{ key: rec.key, session: SESSION }], 'that orb started again on its own chat');
  assert.equal(ctx.needs.list().some(l => l.id === added.line.id), false, 'the line was acted on');
});

// ---------- 5. Restart all and the new Opus ----------

test('Restart all brings an opus orb back on the Opus models.json names now, with its own chat', () => {
  assert.equal(MODELS.models.find(m => m.id === 'opus').model, OPUS_NOW, 'models.json names Opus 5.6');
  const stale = { ...MODELS, models: MODELS.models.map(m => (m.id === 'opus' ? { ...m, model: 'claude-opus-5-5', full: 'Claude Opus 5.5' } : m)) };
  const t = setup({ cfg: stale });
  t.main.running = false;
  const rec = openOrb(t, { id: 'opus' });
  t.api.run();
  assert.deepEqual(t.calls.restart, [{ key: rec.key, session: SESSION, id: 'opus' }]);
  const data = tempDir('aidinal-pxx-launch-');
  const spec = launch.spawnSpec({ model: 'opus', cfg: t.ctx.cfg, config: { ...configLib.validate({}).config, person: { id: 'pat', name: 'Pat', color: '#8ccbff' } },
    tools: { claude: path.join(data, 'bin', 'claude.exe') }, rec, files: { settings: path.join(data, 'settings.json'), rules: path.join(data, 'rules.md'), data },
    workdir: data, baseEnv: {} });
  assert.equal(spec.error, undefined, spec.error);
  assert.equal(spec.args[spec.args.indexOf('--model') + 1], OPUS_NOW);
  assert.equal(spec.args[spec.args.indexOf('--resume') + 1], SESSION);
});

// ---------- 10. the main orb's unsent words hold its restart ----------

test('words waiting unsent in the main orb\'s prompt hold its restart, and a message of its own going in holds it as a turn', () => {
  const t = setup({ mainState: { unsent: true } });
  t.api.run();
  assert.equal(t.calls.mainRestart, 0, 'its words would be lost, so it waits');
  assert.match(t.api.view().say, /The main orb restarts once the words in its prompt are sent or cleared\./);
  t.main.unsent = false;
  t.main.pending = 1;
  t.api.tick();
  assert.equal(t.calls.mainRestart, 0, 'a message going in starts a turn');
  assert.match(t.api.view().say, /The main orb restarts when this turn ends\./);
  t.main.pending = 0;
  t.api.tick();
  assert.equal(t.calls.mainRestart, 1, 'then it restarts');
  const stuck = setup({ mainState: { ready: false, pending: 1 } });
  stuck.api.run();
  assert.equal(stuck.calls.mainRestart, 1, 'a message queued while its Claude Code is not ready is kept by the restart, so it holds nothing');
});

test('the main orb\'s model says when words wait unsent in its prompt, from the keys its Terminal took', t => {
  const dir = tempDir('aidinal-pxx-main-');
  const term = { running: true, ready: true, startedAt: 5 };
  const session = { own: () => ({ ok: true }), restart: () => ({ ok: true }), facts: () => ({ busy: false, waiting: '' }), termState: () => term, tap: () => ({ on: () => () => {} }) };
  const mm = createMainModel({ dir, models: () => MODELS.models, fallback: 'fable', session: () => session, facts: () => ({}), usage: () => null,
    account: { current: () => null, next: () => null, use: () => true }, send: () => {}, changed: () => {} });
  t.after(() => mm.stop());
  assert.equal(mm.unsent(), false);
  mm.keys('fix the tests');
  assert.equal(mm.unsent(), true);
  mm.keys('\r');
  assert.equal(mm.unsent(), false, 'Enter sent them');
});

test('the main orb\'s model counts a phone\'s posts of several keys one key at a time, so an erased prompt is empty again', t => {
  const dir = tempDir('aidinal-pxx-main-');
  const term = { running: true, ready: true, startedAt: 5 };
  const session = { own: () => ({ ok: true }), restart: () => ({ ok: true }), facts: () => ({ busy: false, waiting: '' }), termState: () => term, tap: () => ({ on: () => () => {} }) };
  const mm = createMainModel({ dir, models: () => MODELS.models, fallback: 'fable', session: () => session, facts: () => ({}), usage: () => null,
    account: { current: () => null, next: () => null, use: () => true }, send: () => {}, changed: () => {} });
  t.after(() => mm.stop());
  mm.keys('teh');
  mm.keys('\x7f\x7fhe ');
  assert.equal(mm.unsent(), true, 'a predictive fix leaves "the " in the prompt');
  for (let i = 0; i < 4; i++) mm.keys('\x7f');
  assert.equal(mm.unsent(), false, 'erased key by key, nothing waits');
  mm.keys('draft');
  mm.keys(`${'\x7f'.repeat(6)}draft`);
  mm.keys('\x7f'.repeat(5));
  assert.equal(mm.unsent(), false, 'Backspace at the start of the box, then the line erased');
});

// ---------- the phone's keys into your own orb hold its model switch and Restart all ----------

const READY = Object.freeze({ accounts: [{ id: 'pat-main', provider: 'claude', signedIn: true, ready: true }], ollama: { up: true, disk: {} }, tools: { claude: 'x' } });

// The viewer part, the model part and the Restart all part on one stand-in shell, with a terminal door for each orb
// attached as main.js attaches it: the keys a phone typed are heard as phone-keys.
function phoneShell() {
  const dataDir = tempDir('aidinal-pxx-phone-');
  const clock = { now: 1767000000000 };
  const calls = { typed: [], restart: [] };
  const ctx = fakeCtx({
    dataDir, ROOT: path.join(__dirname, '..'), SMOKE: false, cfg: JSON.parse(JSON.stringify(MODELS)), notices: [],
    doors: createDoors({ kindOf: s => (s && s.kind) || null, callerOf: s => ({ rec: s && s.rec, win: s && s.win }) }),
    models: { facts: () => READY }, memory: { admitOrb: () => ({ ok: true }) },
    accounts: { accountOf: () => ({ id: 'pat-main', label: 'Main', provider: 'claude', slot: '' }), next: () => ({ action: 'wait', account: null }), setAccount() {} },
    typeWhenReady: (rec, words, o = {}) => { calls.typed.push({ key: rec.key, words, enter: o.enter === true }); return 'typed'; },
    restartTerm: rec => { calls.restart.push({ key: rec.key, session: rec.session }); rec.startedAt = clock.now; return true; },
    hub: null, settingsApi: null, needs: null, mail: { peers: () => [] },
  });
  ctx.termSize = termSizes.createTermSize({ now: () => clock.now });
  viewerPart.start(ctx, { workArea: () => ({ x: 0, y: 0, width: 1920, height: 1040 }), setInterval: () => 0, clearInterval: () => {}, now: () => clock.now });
  modelPart.start(ctx, { tickMs: 0, now: () => clock.now, fetch: async () => ({ json: async () => ({ models: [] }) }) });
  const api = part.start(ctx, { tickMs: 0, now: () => clock.now });
  return { ctx, api, calls, clock, dataDir };
}

function phoneOrb(s) {
  const orbId = 'desk1_mb2k1x9z_0p01', dir = path.join(s.dataDir, 'orbs', orbId), writes = [];
  const rec = { key: 'fable#41', id: 'fable', orbId, dir, number: 1, slot: 1, color: '#ed4a78', boardName: 'Fable 1', name: '', mode: 'open', session: SESSION, held: null,
    term: { write: d => writes.push(d), resize() {} }, ready: true, startedAt: s.clock.now - 60000, grid: { cols: 90, rows: 30 },
    win: { isDestroyed: () => false, webContents: { send() {} } } };
  statusFile(rec, 'idle');
  s.ctx.orbs.set(rec.key, rec);
  s.ctx.bus.emit('orb-open', rec);
  s.ctx.termSize.attach(termSizes.keyOf(rec), termSizes.orbDoor(rec, (c, r) => ({ cols: c, rows: r }), keys => s.ctx.bus.emit('phone-keys', rec, keys)));
  return { rec, writes, type: keys => s.ctx.termSize.typed(termSizes.keyOf(rec), 'phone1', keys) };
}

test('words a phone types into your own orb with no Enter hold its model switch and Restart all, as the computer\'s do', async () => {
  const s = phoneShell();
  const o = phoneOrb(s);
  assert.deepEqual(o.type('fix the login page'), { ok: true });
  assert.deepEqual(o.writes, ['fix the login page'], 'typed straight into Claude Code\'s prompt, with no Enter');
  assert.equal(s.ctx.unsentIn(o.rec), true);

  const r = await s.ctx.doors.run('orb.switchModel', { model: 'opus' }, { kind: 'orb', rec: o.rec });
  assert.deepEqual(r, { ok: true, did: 'held', say: 'Switches to Opus once the words in its prompt are sent or cleared.' });
  assert.equal(s.ctx.orbModels.menu(o.rec).held, 'prompt');
  assert.deepEqual(s.calls.typed, [], '/model never goes in after the phone\'s words, which would send them as a prompt');

  s.api.run();
  assert.deepEqual(s.calls.restart, [], 'Restart all would lose them, so it waits');
  assert.match(s.api.view().say, /Fable 1 restarts once the words in its prompt are sent or cleared\./);

  o.type('\x7f'.repeat('fix the login page'.length));
  assert.equal(s.ctx.unsentIn(o.rec), false, 'erased on the phone, the prompt is empty');
  s.api.tick();
  assert.deepEqual(s.calls.restart.map(c => c.key), [o.rec.key], 'then it restarts, on its own chat');
});

// ---------- 4. the picker keys and the model chip never fight ----------

test('a model switch is held whenever the phone\'s terminal shows its picker keys', () => {
  const waits = [
    { state: 'idle', waiting: 'keys', options: [], local: { turn: 'none' } },
    { state: 'idle', waiting: 'question', options: ['Fable', 'Opus'], local: { turn: 'none' } },
    { state: 'idle', waiting: 'question', options: [], local: { turn: 'none', ask: { kind: 'picker' } } },
    { state: 'idle', waiting: null, options: [], local: { turn: 'none', turnAt: 1, keysAt: 5, inFlight: { a: { t: 3 } } } },
  ];
  for (const status of waits) {
    assert.notEqual(keyWaitOf(status), '', JSON.stringify(status));
    assert.equal(waitsOnMenu(status), true);
    assert.equal(ms.holdOf({ status, ready: true }), 'wait', `held while the picker keys show: ${JSON.stringify(status)}`);
  }
  const free = { state: 'idle', waiting: 'question', options: [], local: { turn: 'none' } };
  assert.equal(keyWaitOf(free), '', 'a question asked in words shows no keys');
  assert.equal(ms.holdOf({ status: free, ready: true }), '', 'and holds no switch');
});

// ---------- 13. the Needs you page's address ----------

const NEEDS_SHEET = Object.freeze({ kind: 'needs', id: 'needs', title: 'Needs you' });

test('the Needs you page has its own address, and the address names it again once lines wait', () => {
  assert.equal(nav.hashOf(NEEDS_SHEET, {}), '#needs');
  assert.deepEqual(nav.sheetOfHash('#needs', { state: madeUpState() }), NEEDS_SHEET);
  assert.deepEqual(nav.sheetOfHash('#needs', {}), { pending: true }, 'it waits for the state');
  assert.equal(nav.sheetOfHash('#needs', { state: { ...madeUpState(), needs: [], asks: [] } }), null, 'nothing waits: no page');
  assert.equal(nav.sheetOfHash('#needs/x', { state: madeUpState() }), null);
});

function madeUpHistory(startHash = '') {
  const h = { entries: [{ state: null, hash: startHash }], at: 0, pushes: 0, backs: 0 };
  const hashOf = url => { const s = String(url), i = s.indexOf('#'); return i < 0 ? '' : s.slice(i); };
  h.pushState = (state, title, url) => { h.entries = [...h.entries.slice(0, h.at + 1), { state, hash: hashOf(url) }]; h.at += 1; h.pushes += 1; };
  h.replaceState = (state, title, url) => { h.entries = h.entries.map((e, i) => (i === h.at ? { state, hash: hashOf(url) } : e)); };
  h.back = () => { h.backs += 1; if (h.at > 0) h.at -= 1; };
  h.go = n => { h.at = Math.max(0, Math.min(h.entries.length - 1, h.at + n)); };
  Object.defineProperty(h, 'state', { get: () => h.entries[h.at].state });
  const location = { pathname: '/phone', search: '' };
  Object.defineProperty(location, 'hash', { get: () => h.entries[h.at].hash });
  return { history: h, location };
}

async function navPage(t, hash = '') {
  globalThis.AidinalPhoneRemote = nav;
  t.after(() => { delete globalThis.AidinalPhoneRemote; });
  const { history, location } = madeUpHistory(hash);
  const b = bootPage({ win: { history, location, innerWidth: 390 } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await b.flush();
  return { ...b, history };
}

test('See more pushes the page\'s address, so Back closes it; Close goes back that entry itself', async t => {
  const b = await navPage(t);
  b.tap({ act: 'needs-more' });
  assert.deepEqual(b.p.ui.sheet, NEEDS_SHEET);
  assert.deepEqual([b.history.pushes, b.history.entries.map(e => e.hash)], [1, ['', '#needs']]);
  b.history.back();
  b.fire('popstate');
  assert.equal(b.p.ui.sheet, null, 'Back closed it');
  b.tap({ act: 'needs-more' });
  b.tap({ act: 'close' });
  assert.deepEqual([b.p.ui.sheet, b.history.at], [null, 0], 'Close went back its own entry');
});

test('a reload with #needs opens the page once the state has come', async t => {
  const b = await navPage(t, '#needs');
  assert.deepEqual(b.p.ui.sheet, NEEDS_SHEET);
  assert.deepEqual(b.history.entries.map(e => e.hash), ['', '#needs']);
});

test('Back from an orb or a mock opened on the Needs you page shows the page again, not the home', async t => {
  const b = await navPage(t);
  b.tap({ act: 'needs-more' });
  b.tap({ act: 'orb', orb: '0', tab: 'plain' });
  assert.equal(b.p.ui.sheet.kind, 'orb');
  assert.deepEqual(b.history.entries.map(e => e.hash).slice(0, 2), ['', '#needs'], 'the page\'s entry stays under the orb\'s');
  assert.equal(b.history.entries.length, 3);
  b.history.back();
  b.fire('popstate');
  assert.deepEqual(b.p.ui.sheet, NEEDS_SHEET, 'Back went to the Needs you list');
  b.tap({ act: 'mock', id: 'l2' });
  assert.equal(b.p.ui.sheet.kind, 'mock');
  b.history.back();
  b.fire('popstate');
  assert.deepEqual(b.p.ui.sheet, NEEDS_SHEET, 'and from a mock opened there');
  b.history.back();
  b.fire('popstate');
  assert.equal(b.p.ui.sheet, null, 'one more Back closes the page');
  b.tap({ act: 'orb', orb: '0', tab: 'plain' });
  b.tap({ act: 'main' });
  assert.equal(b.history.entries.filter(e => e.hash).length, 1, 'a sheet that takes another\'s place still replaces its entry');
});

// ---------- the Needs you page keeps its place while lines change ----------

test('the Needs you page keeps where it was scrolled to when a press marks its line, and a new sheet starts at the top', async t => {
  const b = await navPage(t);
  b.tap({ act: 'needs-more' });
  const frame = b.parts.sheet.querySelector('.sheet');
  assert.ok(frame, 'the page is the sheet\'s frame, which scrolls itself');
  frame.scrollTop = 420;
  const before = b.parts.sheet.innerHTML;
  b.tap({ act: 'send', id: 'l3', button: 'yes' });
  await b.flush();
  assert.notEqual(b.parts.sheet.innerHTML, before, 'the press marked its line, so the page was drawn again');
  const after = b.parts.sheet.querySelector('.sheet');
  assert.notEqual(after, frame, 'a new frame, as a browser makes one');
  assert.equal(after.scrollTop, 420, 'still where the person was, under the line they pressed');
  b.tap({ act: 'orb', orb: '0', tab: 'plain' });
  assert.equal(b.parts.sheet.querySelector('.sheet').scrollTop, 0, 'another sheet opens at its top');
});
