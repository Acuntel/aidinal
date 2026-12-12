'use strict';
// Where computer use joins the rest of Covort: lib/launch.js passes each MCP config a part gives with --mcp-config,
// main.js asks the parts for them through ctx.mcpConfigFor for every orb (and gives the main orb ctx.mcpConfigs),
// hub.js passes them to the main orb's Claude Code, the Live part knows the computer tools and tells computer use when
// Stop is pressed, and the main orb's page labels an Approve line's buttons. Temp folders and stand-ins only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const launch = require('../lib/launch');
const configLib = require('../lib/config');
const hubChat = require('../lib/hub-chat');
const computer = require('../lib/computer-tools');
const cfg = require('../models.json');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');
const M = require('./fixtures/main-orb/stand-ins');

const DATA = path.join('D:', 'data', 'aidinal');
const MCP = path.join(DATA, 'generated', 'computer-pcone_mb2k1x9z_4c1a.json');
const TOOLS = { claude: path.join('D:', 'bin', 'claude.exe'), node: path.join('D:', 'node', 'node.exe'), nodeDir: path.join('D:', 'node') };
const CONFIG = { ...configLib.validate({}).config, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'pcone' };
const REC = { key: 'sonnet#1', orbId: 'pcone_mb2k1x9z_4c1a', dir: path.join(DATA, 'orbs', 'pcone_mb2k1x9z_4c1a'), boardName: 'Sonnet', session: '', triedResume: false };
const FILES = { settings: path.join(DATA, 'generated', 'claude-settings.json'), rules: path.join(DATA, 'generated', 'style.md'), data: DATA };

// ---------- lib/launch.js ----------

test('each MCP config a part gives goes after its own --mcp-config, right after the settings, so no option eats it', () => {
  const s = launch.spawnSpec({ model: 'sonnet', cfg, config: CONFIG, tools: TOOLS, rec: REC, files: { ...FILES, mcp: [MCP] }, workdir: path.join('D:', 'work'), baseEnv: {} });
  const at = s.args.indexOf('--mcp-config');
  assert.equal(s.args[at - 1], FILES.settings);
  assert.equal(s.args[at + 1], MCP);
  assert.equal(s.args[at + 2], '--append-system-prompt-file');
  const main = launch.mainOrbSpec({ model: 'claude-x', config: CONFIG, tools: TOOLS, workdir: path.join('D:', 'work'), files: { ...FILES, mcp: MCP }, baseEnv: {} });
  assert.deepEqual(main.args.slice(main.args.indexOf('--mcp-config'), main.args.indexOf('--mcp-config') + 2), ['--mcp-config', MCP]);
});

test('only full paths to .json files are passed, and none leaves the arguments as they were', () => {
  assert.deepEqual(launch.mcpArgs(['relative.json', path.join(DATA, 'x.txt'), 7, null, MCP]), ['--mcp-config', MCP]);
  assert.deepEqual(launch.mcpArgs(undefined), []);
  const without = launch.spawnSpec({ model: 'sonnet', cfg, config: CONFIG, tools: TOOLS, rec: REC, files: FILES, workdir: path.join('D:', 'work'), baseEnv: {} });
  assert.equal(without.args.includes('--mcp-config'), false);
});

// ---------- main.js ----------

test('main.js starts each orb with the MCP configs the parts give it, and names a part that fails', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    const file = path.join(app.dirs.userData, 'generated', 'computer-one.json');
    const asked = [];
    ctx.mcpConfigFor(who => { asked.push(who); return who.hub ? path.join(app.dirs.userData, 'generated', 'computer-main.json') : file; });
    ctx.mcpConfigFor(() => { throw new Error('no room'); });
    ctx.mcpConfigFor(() => '');
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 80, 24);
    const { args } = pty.spawned[0];
    assert.deepEqual(args.slice(args.indexOf('--mcp-config'), args.indexOf('--mcp-config') + 2), ['--mcp-config', file]);
    assert.equal(args.filter(a => a === '--mcp-config').length, 1);
    assert.equal(asked[0], rec, 'a part is asked with the orb itself');
    assert.ok(ctx.problems.includes('A part could not give an orb its MCP servers (no room).'), ctx.problems.join('\n'));
    assert.deepEqual(ctx.mcpConfigs({ hub: true }), [path.join(app.dirs.userData, 'generated', 'computer-main.json')]);
  });
});

// ---------- hub.js ----------

test('the main orb\'s Claude Code is started with the MCP configs ctx.mcpConfigs gives it', async t => {
  const file = path.join(os.tmpdir(), 'computer-main.json');
  const asked = [];
  const m = M.startMain(t, { ctx: { mcpConfigs: who => { asked.push(who); return [file]; } } }, M.answering('Done.'));
  await M.hubDoor(m.S, 'hub.say', { text: 'Take a screenshot.' });
  await M.until(() => m.children.length, 'the main orb to start a turn');
  const args = m.children[0].args;
  assert.deepEqual(args.slice(args.indexOf('--mcp-config'), args.indexOf('--mcp-config') + 2), ['--mcp-config', file]);
  assert.deepEqual(asked, [{ hub: true }]);
  m.S.bus.emit('quit');
});

test('a main orb without the seam, or one that throws, starts without MCP configs', async t => {
  const m = M.startMain(t, { ctx: { mcpConfigs: () => { throw new Error('broken'); } } }, M.answering('Done.'));
  await M.hubDoor(m.S, 'hub.say', { text: 'Hello.' });
  await M.until(() => m.children.length, 'the main orb to start a turn');
  assert.equal(m.children[0].args.includes('--mcp-config'), false);
  m.S.bus.emit('quit');
});

// ---------- the Live part and the main orb's page ----------

test('the Live part always knows the computer tools and tells computer use when Stop is pressed', t => {
  const { fakeCtx } = require('../test-support/fake-ctx');
  const { createDoors } = require('../lib/doors');
  const livePart = require('../parts/80-live.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-cu-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rec = { key: 'fable#1', orbId: 'pcone_mb2k1x9z_4c1a', dir, mode: 'open', pin: false, cx: 1, cy: 1,
    win: { setAlwaysOnTop() {}, isDestroyed: () => false }, term: { writes: [], write(d) { this.writes.push(d); } } };
  const old = { ...configLib.DEFAULTS, live: { enabled: true, tools: ['^mcp__computer-use__'], corner: 'top-right' } };
  const ctx = fakeCtx({ config: old, orbs: new Map([[rec.key, rec]]), doors: createDoors({ kindOf: s => s.kind, callerOf: s => ({ rec: s.rec }) }), place: () => ({}), send: () => 1 });
  const lives = [], stops = [];
  ctx.bus.on('live', (r, info) => lives.push(info.on));
  ctx.bus.on('live-stop', r => stops.push(r.key));
  const h = livePart.start(ctx, { setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {} });
  t.after(() => h.stop());
  h.tick();
  fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ t: 1, e: 'pre', tool: 'mcp__computer__click' }) + '\n');
  h.tick();
  assert.deepEqual(lives, [true], 'a config saved before the computer tools still shows the panel for them');
  ctx.doors.run('live.stop', null, { kind: 'orb', rec });
  assert.deepEqual(stops, ['fable#1']);
  assert.deepEqual(rec.term.writes, ['\x1b']);
});

test('the Live panel says when the orb\'s Approve waits: at once while it is the panel, and on its layout when it becomes one', t => {
  const { fakeCtx } = require('../test-support/fake-ctx');
  const { createDoors } = require('../lib/doors');
  const livePart = require('../parts/80-live.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-live-wait-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rec = { key: 'fable#1', orbId: 'pcone_mb2k1x9z_4c1a', dir, mode: 'open', pin: false, cx: 1, cy: 1,
    win: { setAlwaysOnTop() {}, isDestroyed: () => false }, term: { write() {} } };
  const sent = [];
  const ctx = fakeCtx({ config: { ...configLib.DEFAULTS, live: { enabled: true, tools: [], corner: 'top-right' } }, orbs: new Map([[rec.key, rec]]),
    doors: createDoors({ kindOf: s => s.kind, callerOf: s => ({ rec: s.rec }) }), place: () => ({}), send: (r, name, payload) => sent.push([name, payload]) });
  const h = livePart.start(ctx, { setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {} });
  t.after(() => h.stop());
  h.tick();
  ctx.bus.emit('live-wait', rec, { on: true });
  assert.deepEqual(sent, [], 'not the panel yet, so nothing is sent');
  fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ t: 1, e: 'pre', tool: 'mcp__computer__click' }) + '\n');
  h.tick();
  assert.deepEqual(sent.map(([n, p]) => [n, p.mode, p.waiting]), [['layout', 'live', true]], 'it becomes the panel already waiting');
  ctx.bus.emit('live-wait', rec, { on: false });
  assert.deepEqual(sent[1], ['live-wait', { waiting: false }]);
  const page = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8');
  assert.match(page, /shell\.on\('live-wait'/, 'the orb page hears it');
  assert.match(page, /glow: live && live\.waiting \? 'needs' : 'working'/, 'and its glass glows as needing the person');
});

test('an Approve line on the main orb\'s page holds the whole message from its shared ask, never the cut one', () => {
  const body = `Hi Pat, the drying is done. ${'The moisture readings are all in range now. '.repeat(10)}We will not start the rebuild until you sign the change order.`;
  const box = `It wants to press "Send" in Outlook.\nTo: pat@example.com\nMessage: ${body}\nButton: Send\nWindow: Drying - Message`;
  const line = { id: 'l1', kind: 'approval', orb: 'pcone', orbName: 'Fable 2', text: 'It wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: pat@example.com\nMessage: Hi Pat...\nThe message is longer than this. Read it whole in the app before you approve.\nNothing happens until you press Approve.',
    buttons: ['approve', 'deny'], data: { computer: { ask: '0123456789abcdef' } } };
  const view = hubChat.lineView(line, { boxOf: id => (id === '0123456789abcdef' ? box : '') });
  assert.equal(view.whole, true);
  assert.equal(view.more, `To: pat@example.com\nMessage: ${body}\nButton: Send\nWindow: Drying - Message\nNothing happens until you press Approve.`);
  assert.ok(view.more.includes('We will not start the rebuild until you sign the change order.'), 'the last sentence is there');
  assert.equal(hubChat.lineView(line, { boxOf: () => '' }).more, line.detail, 'without its shared ask, the line as it was written');
  assert.equal(Boolean(hubChat.lineView(line, { boxOf: () => `${box}‮` }).whole), false, 'a box holding a hidden character is not shown whole');
  assert.equal(Boolean(hubChat.lineView({ ...line, kind: 'question' }, { boxOf: () => box }).whole), false, 'only an Approve line');
  const page = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
  assert.match(page, /\.detail\.whole \{[^}]*max-height:[^}]*overflow-y:auto/, 'the whole message scrolls in its own box');
});

test('an Approve line shows Approve and Deny on the main orb\'s page', () => {
  const view = hubChat.lineView({ id: 'l1', kind: 'approval', orb: 'pcone', orbName: 'Fable 2', text: 'Fable 2 wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: Pat\nNothing happens until you press Approve.', buttons: ['approve', 'deny'], data: { computer: { ask: 'a1' } } });
  assert.deepEqual(view.buttons.map(b => b.label), ['Approve', 'Deny']);
  assert.equal(view.name, 'Fable 2');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8'), /const GO = new Set\(\[[^\]]*'approve'/, 'Approve is the button that goes');
  assert.ok(configLib.DEFAULTS.live.tools.includes(computer.TOOL_PATTERN));
});
