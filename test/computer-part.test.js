'use strict';
// parts/82-computer.js on a fake ctx: every orb's Claude Code (and the main orb's) is given the computer MCP server
// through ctx.mcpConfigFor, with its own token; a call through the door reaches the runner as that orb; a send waits
// in Needs you; Stop on the Live panel, the orb's end and its closing stop what it was doing; the self-check never
// looks at the screen. Stand-ins for the input helper and the screen; nothing touches the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { fakeCtx } = require('../test-support/fake-ctx');
const needsLib = require('../lib/needs');
const screen = require('../lib/computer-screen');
const tools = require('../lib/computer-tools');
const part = require('../parts/82-computer.js');

const ROOT = path.join(__dirname, '..');
const DISPLAYS = screen.displays([{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }], { primaryId: 1 });
const NOTEPAD = { hwnd: 50, pid: 300, process: 'notepad', cls: 'Notepad', title: 'notes.txt - Notepad', element: { name: 'Text', type: 'document', label: 'Text', value: '' } };

function post(port, token, name, args) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/call', method: 'POST', headers: { 'content-type': 'application/json', 'x-aidinal-computer': token } }, res => {
      let out = '';
      res.on('data', d => { out += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out) }));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ name, arguments: args }));
  });
}

async function rig(t, over = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-cu-part-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const store = needsLib.createStore({ file: path.join(data, 'needs.json') });
  const needs = { list: () => store.list(), add: l => store.add(l), act: (id, b, w) => store.act(id, b, w), on: fn => store.on(fn) };
  const rec = { key: 'fable#1', orbId: 'pcone_mb2k1x9z_4c1a', name: 'Estimates: room quantities', boardName: 'Fable 1', dir: path.join(data, 'orbs', 'one'), ...(over.rec || {}) };
  const seams = [];
  const sent = [];
  const place = { current: over.place || NOTEPAD };
  const ctx = fakeCtx({
    ROOT, dataDir: data, SMOKE: Boolean(over.smoke), tools: { node: process.execPath, powershell: 'powershell.exe' }, orbs: new Map([[rec.key, rec]]), needs,
    mcpConfigFor: fn => seams.push(fn), ...(over.asks ? { asks: over.asks } : {}),
  });
  const handle = part.start(ctx, {
    request: async (op, args) => { sent.push([op, args]); return { ok: true, ...(op === 'at' || op === 'focus' ? place.current : {}) }; },
    displays: () => DISPLAYS, capture: async () => 'QUJD', own: () => ({ pid: 999, handles: [], pids: [] }), guardPids: () => [],
  });
  await handle.ready;
  t.after(() => ctx.bus.emit('quit'));
  const configFor = who => seams.map(fn => fn(who)).find(Boolean) || '';
  return { ctx, rec, data, configFor, sent, needs, place, handle };
}
const readConfig = file => JSON.parse(fs.readFileSync(file, 'utf8'));

test('an orb\'s Claude Code is given the computer server: the found Node runs computer-mcp.js with the port and the orb\'s own token', async t => {
  const r = await rig(t);
  const file = r.configFor(r.rec);
  assert.equal(file, path.join(r.data, 'generated', `computer-${r.rec.orbId}.json`));
  const cfg = readConfig(file);
  const server = cfg.mcpServers.computer;
  assert.equal(server.type, 'stdio');
  assert.equal(server.command, process.execPath);
  assert.deepEqual(server.args, [path.join(ROOT, 'computer-mcp.js')]);
  assert.equal(server.env.AIDINAL_COMPUTER_PORT, String(r.handle.port()));
  assert.match(server.env.AIDINAL_COMPUTER_TOKEN, /^[0-9a-f]{48}$/);
  const main = readConfig(r.configFor({ hub: true }));
  assert.notEqual(main.mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN, server.env.AIDINAL_COMPUTER_TOKEN, 'the main orb has its own token');
  assert.ok(r.configFor({ hub: true }).endsWith('computer-main.json'));
});

test('a call with the orb\'s token runs as that orb, and its screenshot comes back as a picture', async t => {
  const r = await rig(t);
  const token = readConfig(r.configFor(r.rec)).mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN;
  const shot = await post(r.handle.port(), token, 'screenshot', {});
  assert.equal(shot.status, 200);
  assert.equal(shot.body.content[0].type, 'image');
  const click = await post(r.handle.port(), token, 'click', { x: 10, y: 10 });
  assert.deepEqual(click.body, tools.text('Clicked left at 10,10.'));
  assert.deepEqual(r.sent.find(([op]) => op === 'move')[1], { x: 15, y: 15 });
});

test('a send waits in Needs you named for the orb, and Approve lets it act', async t => {
  const r = await rig(t, { place: { ...NOTEPAD, process: 'olk', title: 'Lunch', element: { name: 'Send', type: 'button', label: 'Send', value: '' } } });
  const token = readConfig(r.configFor(r.rec)).mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN;
  const pending = post(r.handle.port(), token, 'click', { x: 1, y: 1 });
  let line;
  for (let i = 0; i < 100 && !line; i++) { await new Promise(res => setTimeout(res, 10)); line = r.needs.list()[0]; }
  assert.equal(line.orb, r.rec.orbId);
  assert.equal(line.text, 'It wants to press "Send" in Outlook, which may send something to a person.');
  assert.equal(line.orbName, 'Estimates: room quantities');
  r.ctx.needs.act(line.id, 'approve');
  assert.deepEqual((await pending).body, tools.text('Clicked left at 1,1.'));
});

test('with ctx.asks a send is one Approve for the computer and the phone: the orb\'s name, model and own colour, and the phone\'s Approve acts', async t => {
  const asksLib = require('../lib/asks');
  const r0 = { place: { ...NOTEPAD, process: 'olk', title: 'Lunch', element: { name: 'Send', type: 'button', label: 'Send', value: '' } } };
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-cu-shared-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const shared = asksLib.createAsks({ dir: path.join(data, asksLib.ASK_DIR), pollMs: 5, setInterval: (fn, ms) => ({ t: setInterval(fn, ms) }), clearInterval: h => clearInterval(h.t) });
  const r = await rig(t, { ...r0, asks: shared, rec: { id: 'fable', color: '#2f7fe0' } });
  const token = readConfig(r.configFor(r.rec)).mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN;
  const pending = post(r.handle.port(), token, 'click', { x: 1, y: 1 });
  for (let i = 0; i < 200 && !shared.list().length; i++) await new Promise(res => setTimeout(res, 10));
  const [ask] = shared.list();
  assert.ok(ask, 'the phone sees it');
  assert.deepEqual([ask.orb, ask.color, ask.header, ask.why], [r.rec.orbId, '#2f7fe0', `Estimates: room quantities ${String.fromCharCode(0xb7)} Fable`, 'send']);
  assert.equal(r.needs.list().length, 1, 'one line on the computer');
  shared.answer(ask.id, 'approve', 'phone');
  assert.deepEqual((await pending).body, tools.text('Clicked left at 1,1.'));
  assert.deepEqual([r.needs.list(), shared.list()], [[], []], 'cleared on both');
});

test('while an orb\'s Approve waits, its Live panel is told, and told again once it is answered', async t => {
  const r = await rig(t, { place: { ...NOTEPAD, process: 'olk', title: 'Lunch', element: { name: 'Send', type: 'button', label: 'Send', value: '' } } });
  const waits = [];
  r.ctx.bus.on('live-wait', (rec, info) => waits.push([rec.key, info.on]));
  const token = readConfig(r.configFor(r.rec)).mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN;
  const pending = post(r.handle.port(), token, 'click', { x: 1, y: 1 });
  for (let i = 0; i < 100 && !r.needs.list().length; i++) await new Promise(res => setTimeout(res, 10));
  assert.deepEqual(waits, [['fable#1', true]]);
  r.ctx.needs.act(r.needs.list()[0].id, 'approve');
  await pending;
  assert.deepEqual(waits, [['fable#1', true], ['fable#1', false]]);
});

test('Stop on the Live panel ends the orb\'s Approve, and closing the orb drops its token and its file', async t => {
  const r = await rig(t, { place: { ...NOTEPAD, element: { name: 'Pay now', type: 'button', label: 'Pay now', value: '' } } });
  const file = r.configFor(r.rec);
  const token = readConfig(file).mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN;
  const pending = post(r.handle.port(), token, 'click', { x: 1, y: 1 });
  for (let i = 0; i < 100 && !r.needs.list().length; i++) await new Promise(res => setTimeout(res, 10));
  r.ctx.bus.emit('live-stop', r.rec);
  assert.deepEqual((await pending).body, tools.error('The person pressed Stop. Nothing was done.'));
  assert.deepEqual(r.needs.list(), []);
  r.ctx.bus.emit('orb-closed', r.rec);
  assert.equal(fs.existsSync(file), false);
  assert.equal((await post(r.handle.port(), token, 'screenshot', {})).status, 403);
});

test('ctx.computer stops an orb and counts the Approves that wait; an old start\'s Approve lines are swept', async t => {
  const r = await rig(t);
  assert.equal(typeof r.ctx.computer.stop, 'function');
  assert.equal(r.ctx.computer.pending(), 0);
  assert.equal(r.ctx.computer.port(), r.handle.port());
});

test('the self-check never looks at or drives the screen', async t => {
  const r = await rig(t, { smoke: true });
  const token = readConfig(r.configFor(r.rec)).mcpServers.computer.env.AIDINAL_COMPUTER_TOKEN;
  for (const [name, args] of [['screenshot', {}], ['click', { x: 1, y: 1 }], ['list_windows', {}]]) {
    const got = await post(r.handle.port(), token, name, args);
    assert.deepEqual(got.body, tools.error('The self-check never looks at or drives the screen.'), name);
  }
  assert.deepEqual(r.sent, []);
});

test('without Node found, no server is given, and the orb still starts', async t => {
  const r = await rig(t);
  const saved = r.ctx.tools;
  assert.ok(saved.node);
  const bare = fakeCtx({ ROOT, dataDir: r.data, tools: {}, needs: r.needs, mcpConfigFor: fn => { assert.equal(fn(r.rec), ''); } });
  const h = part.start(bare, { request: async () => ({}), displays: () => DISPLAYS, capture: async () => '', own: () => ({}), guardPids: () => [] });
  await h.ready;
  bare.bus.emit('quit');
});

test('an Approve line an earlier start left is taken away when the part starts', async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-cu-sweep-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const store = needsLib.createStore({ file: path.join(data, 'needs.json') });
  store.add({ kind: 'approval', orb: 'x', text: 'Fable 1 wants to press "Send", which may send something to a person.', data: { computer: { ask: 'old' } }, dedupe: 'approval|computer|old' });
  const needs = { list: () => store.list(), add: l => store.add(l), act: (id, b, w) => store.act(id, b, w), on: fn => store.on(fn) };
  const ctx = fakeCtx({ ROOT, dataDir: data, tools: {}, needs });
  const h = part.start(ctx, { request: async () => ({}), displays: () => DISPLAYS, capture: async () => '', own: () => ({}), guardPids: () => [] });
  await h.ready;
  assert.deepEqual(store.list(), []);
  ctx.bus.emit('quit');
});
