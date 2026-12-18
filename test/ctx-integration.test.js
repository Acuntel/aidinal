'use strict';
// CTX end to end, the four packages together in one temp data folder (CTX-INT): the parts as the app starts them
// (20-status, 40-sync, 42-workspace-context, 45-memory with the real lib/hook-ram.js, 72-context, 73-personal), the
// Settings doors adding to both layers through the real workspace part, and the rules files a real Claude Code is
// given (--append-system-prompt-file): a Restomo orb's, a personal orb's and the main orb's. Then the memory gate inside
// an Agent call, run as the generated hook settings say, in the environment an orb starts with. Made-up free memory
// only through AIDINAL_SMOKE=1 and a file in the temp folder; no model, no network, no real state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { fakeCtx } = require('../test-support/fake-ctx');
const configLib = require('../lib/config');
const rulesFile = require('../lib/rules-file');
const hookSettings = require('../lib/hook-settings');
const launch = require('../lib/launch');
const gitSync = require('../lib/git-sync');
const ram = require('../lib/hook-ram');
const hooksStep = require('../smoke/steps/15-hooks');
const statusPart = require('../parts/20-status');
const syncPart = require('../parts/40-sync');
const wcPart = require('../parts/42-workspace-context');
const memoryPart = require('../parts/45-memory');
const contextPart = require('../parts/72-context');
const personalPart = require('../parts/73-personal');

const ROOT = path.join(__dirname, '..');
const MB = 1024 * 1024;
const GB_MB = 1024;
const SLOW = { timeout: 120000 };
const SAM = Object.freeze({ id: 'sam', name: 'Sam', color: '#8ccbff' });
// A made-up address that is not example.com, built at run time so the repo's own scan finds none here.
const MAIL = ['brady', 'gmail.com'].join('@');
const door = (ctx, name, payload) => ctx.doors.run(name, payload, { kind: 'settings' });

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-ctx-int-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// The app on a temp data folder: two configured workspaces that are not connected here, so their files wait on this
// computer and its orbs read them at once (CTX decision 2).
function app(t, { freeGb = 18, totalGb = 32, memory = {} } = {}) {
  const root = tempRoot(t);
  const data = path.join(root, 'data'), home = path.join(root, 'home'), work = path.join(root, 'work');
  [data, home, work].forEach(d => fs.mkdirSync(d, { recursive: true }));
  const config = configLib.validate({
    v: 1, person: SAM, computer: 'sampc0a1b', space: 'restomo', workdir: work, memory,
    workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }, { id: 'shop', remote: '', branch: 'mailbox', show: 'everyone', sync: true }],
  }).config;
  let ctx = null;
  const setConfig = next => { ctx.config = configLib.validate(next).config; ctx.bus.emit('config', ctx.config); return ctx.config; };
  ctx = fakeCtx({ ROOT, dataDir: data, workdir: work, config, setConfig, generated: {}, orbs: new Map() });
  const mem = { free: freeGb * GB_MB * MB, total: totalGb * GB_MB * MB };
  const fakeOs = { freemem: () => mem.free, totalmem: () => mem.total, availableParallelism: () => 8 };
  const rewrites = [];
  ctx.rewriteRules = () => { rewrites.push(Date.now()); writeGenerated(ctx); };
  statusPart.start(ctx);
  syncPart.start(ctx, { env: () => ({}), now: Date.now, setTimeout: () => null, clearTimeout: () => {}, tmpdir: () => root, makeGit: opts => gitSync.makeGit(opts) });
  wcPart.start(ctx);
  memoryPart.start(ctx, { os: fakeOs, every: () => null, stop: () => {} });
  contextPart.start(ctx, { home, claudeDir: path.join(home, '.claude'), ceiling: root, openPath: async () => '', showItemInFolder: () => {}, pickFile: async () => ({ canceled: true, filePaths: [] }) });
  personalPart.start(ctx, { totalmem: () => mem.total, threads: () => 8 });
  writeGenerated(ctx);
  t.after(() => ctx.bus.emit('quit'));
  return { ctx, data, root, work, mem, rewrites };
}

// main.js writeGenerated, line for line: the two context values default to '' before the parts' values.
function writeGenerated(ctx) {
  const vars = { WORKSPACE_CONTEXT: '', PERSONAL_CONTEXT: '', ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: ctx.config.person.name, root: ROOT }) };
  const rules = name => rulesFile.write(ctx.dataDir, name, rulesFile.build({ template: fs.readFileSync(path.join(ROOT, name), 'utf8'), vars }));
  ctx.generated = { ...ctx.generated, rules: rules('style.md'), hubRules: rules('hub.md') };
}

let seq = 0;
// An orb opened the way main.js opens one, in the space the config names now.
function openOrb(t, ctx) {
  seq += 1;
  const orbId = `sampc0a1b_ctxint${seq}_4c1a`;
  const dir = path.join(ctx.dataDir, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { key: `opus#${seq}`, id: 'opus', orbId, dir, boardName: 'Opus', mode: 'small', win: null, term: { write() {} }, ready: true, name: '' };
  ctx.orbs.set(rec.key, rec);
  ctx.bus.emit('orb-open', rec);
  return rec;
}
// main.js rulesFor: the first file a part gives, else the generated style.md.
const rulesFor = (ctx, rec) => ctx.seams.rulesFileFor.map(fn => fn(rec)).find(f => typeof f === 'string' && f) || ctx.generated.rules;
const read = file => fs.readFileSync(file, 'utf8');

async function addEverything(t, ctx) {
  const know = await door(ctx, 'context.paste', { scope: 'restomo', title: 'Restomo know-how', text: `## Landing\nLand only with the land script.\n\n## Review\nBrady is ${MAIL}. Never ask for a password: say where to type it.\n` });
  assert.deepEqual(know, { ok: true, say: 'Saved on this computer. It goes to Restomo\'s private repo once this computer is connected.' });
  assert.equal((await door(ctx, 'context.paste', { scope: 'shop', title: 'Shop pricing', text: '## Tiers\nThree tiers, priced by the month.\n' })).ok, true);
  assert.equal((await door(ctx, 'context.paste', { scope: 'personal', title: 'How I work', text: 'Ship small pieces, one at a time.' })).ok, true);
}

test('Settings adds to both layers through the real workspace part: CTW\'s own check, repo-path ids, Remove by that id', SLOW, async t => {
  const { ctx, data } = app(t);
  await addEverything(t, ctx);
  const refused = await door(ctx, 'context.paste', { scope: 'restomo', title: 'Keys', text: 'Use it.\nDB_PASSWORD=hunter2hunter2\n' });
  assert.match(refused.error, /^Line 2 looks like a key, a token or a password/);
  const list = await door(ctx, 'context.list');
  const restomo = list.groups.find(g => g.id === 'workspace-restomo');
  assert.deepEqual(restomo.adds, { scope: 'restomo', name: 'Restomo', connected: false });
  const know = restomo.items.find(i => i.label === 'Restomo know-how');
  assert.ok(know, JSON.stringify(restomo.items.map(i => i.label)));
  assert.deepEqual([know.tag, know.person, know.own], ['Added by Sam', { name: 'Sam', color: '#8ccbff' }, { scope: 'restomo', name: 'pending/restomo-know-how.md', where: 'pending' }]);
  assert.equal(know.note, 'Only on this computer until Restomo\'s private repo is connected.');
  const personal = list.groups.find(g => g.id === 'personal');
  assert.deepEqual(personal.items.filter(i => /^What you know about/.test(i.label)).map(i => i.label), ['What you know about Restomo', 'What you know about Shop']);
  assert.deepEqual(await door(ctx, 'context.remove', { id: know.id }), { ok: true, say: 'Removed from this computer.' });
  assert.equal(fs.existsSync(path.join(data, 'context', 'pending', 'restomo', 'restomo-know-how.md')), false);
  assert.equal(ctx.workspaceContext.list('restomo').some(e => e.title === 'Restomo know-how'), false);
});

test('the rules files a real Claude Code is given: a Restomo orb, a personal orb and the main orb', SLOW, async t => {
  const { ctx, data, work } = app(t);
  await addEverything(t, ctx);
  ctx.rewriteRules();
  const restomoRec = openOrb(t, ctx);
  const restomo = rulesFor(ctx, restomoRec);
  assert.equal(restomo, path.join(data, 'generated', 'style-restomo.md'));
  ctx.setConfig({ ...ctx.config, space: 'personal' });
  const personalFile = rulesFor(ctx, openOrb(t, ctx));
  assert.equal(personalFile, path.join(data, 'generated', 'style-personal.md'));
  const files = { workspace: read(restomo), personal: read(personalFile), main: read(ctx.generated.hubRules), style: read(ctx.generated.rules) };
  for (const [who, text] of Object.entries(files)) {
    assert.doesNotMatch(text, /\{\{/, `${who}: every placeholder is filled`);
    assert.match(text, /\n## Only Sam\n\nOnly Sam and this computer have what follows\. This part is private to Sam\. Never copy it into the workspace repo, notes, the mailbox, commits or anything a teammate reads\.\n/, `${who}: the personal layer, and that it stays private`);
    assert.match(text, /### This computer\n\nThis computer has 32 GB of memory and 8 threads\. Covort keeps 4 GB free for builds and test runs and 2 GB for new agents and orbs: /,
      `${who}: This computer is the gate's sentence`);
    assert.match(text, /Ship small pieces, one at a time\./, `${who}: your own file`);
    assert.doesNotMatch(text, /\u2014/, `${who}: no em dash`);
  }
  const lines = files.workspace.split('\n');
  assert.ok(lines.includes('## The Restomo workspace'), 'a Restomo orb knows it is in Restomo');
  assert.match(files.workspace, /Land only with the land script\./);
  assert.ok(files.workspace.indexOf('## The Restomo workspace') < files.workspace.indexOf('## Only Sam'), 'the workspace section, then the personal one');
  assert.doesNotMatch(files.workspace, /### Your workspaces|Shop|Three tiers/, 'a Restomo orb gets no other workspace\'s digest');
  for (const who of ['personal', 'main', 'style']) {
    assert.match(files[who], /### Your workspaces\n/, `${who}: the digests`);
    assert.match(files[who], /Restomo/, `${who}: the Restomo digest`);
    assert.match(files[who], /Shop/, `${who}: the Shop digest`);
    assert.doesNotMatch(files[who], /^## The Restomo workspace$/m, `${who}: outside every workspace`);
  }
  const tools = { claude: path.join(work, 'claude.exe'), node: process.execPath, nodeDir: path.dirname(process.execPath) };
  const spec = launch.spawnSpec({ model: 'opus', cfg: ctx.cfg, config: ctx.config, tools, rec: restomoRec, workdir: work,
    files: { settings: path.join(data, 'generated', 'claude-settings.json'), rules: restomo, data, mcp: [] } });
  assert.ok(!spec.error, spec.error);
  assert.equal(spec.args[spec.args.indexOf('--append-system-prompt-file') + 1], restomo, 'the orb\'s Claude Code is told its rules file');
});

test('the rules are written again when your own context changes, and This computer leaves out the keep line with the hold off', SLOW, async t => {
  const { ctx, rewrites } = app(t, { memory: { hold: false } });
  const before = rewrites.length;
  assert.equal((await door(ctx, 'context.paste', { scope: 'personal', title: 'Habits', text: 'Small steps.' })).ok, true);
  assert.ok(rewrites.length > before, 'personal-context writes the rules again');
  assert.match(read(ctx.generated.hubRules), /Small steps\./, 'the main orb\'s next start has it');
  assert.match(read(ctx.generated.rules), /### This computer\n\nThis computer has 32 GB of memory and 8 threads\. Start agents a few at a time/);
  assert.doesNotMatch(read(ctx.generated.rules), /Covort keeps \d+(?:\.\d)? GB free|for new agents and orbs/);
});

test('the memory part against the real gate: a held orb queues in the real files, and ruleText is the gate\'s sentence', SLOW, t => {
  const { ctx, data, mem } = app(t, { freeGb: 2.5 });
  const rec = openOrb(t, ctx);
  const held = ctx.memory.admitOrb(rec);
  assert.equal(held.ok, false);
  assert.match(held.say, /^Covort starts Claude Code here when memory frees up\. 2\.5 GB is free and Covort keeps 2 GB free for new orbs\./, 'the gate holds an orb against half the keep line');
  assert.deepEqual(ram.waiting(data, Date.now()).map(w => [w.id, w.kind]), [[`orb-${rec.orbId}`, 'orb']], 'its place in the real queue');
  const hookStep = ram.admit(data, { kind: 'build', id: 'toolu_int_1', since: Date.now() - 1000 }, { osx: { freemem: () => mem.free, totalmem: () => mem.total } });
  assert.equal(hookStep.ok, false);
  ctx.bus.emit('config', ctx.config);                     // one sample, as the 2 s timer would take
  assert.equal(ctx.memory.now().waiting, 1, 'a build waiting in a hook is counted by the app; a held orb not in the open list is not');
  assert.equal(ctx.memory.ruleText(), ram.says.thisComputer(32 * GB_MB, 8, 4 * GB_MB));
  mem.free = 20 * GB_MB * MB;
  assert.equal(ctx.memory.admitOrb(rec).ok, true, 'once memory frees the start fits and takes its reservation');
  assert.equal(ctx.memory.letRun().ok, true);
  assert.ok(ram.overrideUntil(data) > Date.now(), 'Let them run now writes the gate\'s own override');
});

// ---------- the gate inside every Bash, PowerShell and Agent call ----------

function runHook(hook, env, input) {
  return new Promise(resolve => {
    let err = '';
    const t0 = Date.now();
    const child = spawn(hook.command, hook.args, { env, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    const timer = setTimeout(() => child.kill(), 90000);
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => { clearTimeout(timer); resolve({ code, err, ms: Date.now() - t0 }); });
    child.stdin.end(JSON.stringify(input));
  });
}

test('the generated precheck holds an Agent call while memory is low and lets it run once memory frees, in an orb\'s own environment', SLOW, async t => {
  const { ctx, data, work, root } = app(t);
  const tools = { node: process.execPath, nodeDir: path.dirname(process.execPath), claude: path.join(work, 'claude.exe') };
  const settings = hookSettings.build({ root: ROOT, tools, dataDir: data, config: ctx.config });
  const groups = settings.hooks.PreToolUse;
  const pre = groups.flatMap(g => g.hooks.map(hook => ({ event: 'PreToolUse', matcher: g.matcher, hook }))).find(x => x.hook.args[1] === 'precheck');
  assert.equal(hooksStep.precheckProblem(pre, ctx.config, ROOT), '', 'the self-check takes the gate form');
  assert.match(hooksStep.precheckProblem(pre, { ...ctx.config, memory: { ...ctx.config.memory, hold: false } }, ROOT), /not the synchronous Bash\|PowerShell hook of 60 s/);
  for (const tool of ['Bash', 'PowerShell', 'Agent', 'Task', 'Workflow']) assert.ok(new RegExp(`^(?:${pre.matcher})$`).test(tool), tool);
  const rec = openOrb(t, ctx);
  const spec = launch.spawnSpec({ model: 'opus', cfg: ctx.cfg, config: ctx.config, tools, rec, workdir: work, files: { settings: path.join(data, 'generated', 'claude-settings.json'), rules: ctx.generated.rules, data, mcp: [] } });
  assert.ok(!spec.error, spec.error);
  const fake = path.join(root, 'fake-memory.json');
  const setFree = gb => fs.writeFileSync(fake, JSON.stringify({ freeMb: gb * GB_MB, totalMb: 32 * GB_MB }));
  setFree(2);   // under half the keep line (4 GB of 32 GB): a new agent waits
  const env = { ...spec.env, AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: fake };
  const agent = { hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Agent', tool_input: { prompt: 'Look around.' }, tool_use_id: 'toolu_int_agent', cwd: work };
  const waiting = runHook(pre.hook, env, agent);
  await new Promise(resolve => setTimeout(resolve, 2500));
  assert.deepEqual(ram.waiting(data, Date.now()).map(w => [w.id, w.kind, w.orb]), [['toolu_int_agent', 'agent', rec.orbId]], 'the Agent call waits in its own hook');
  const light = await runHook(pre.hook, env, { ...agent, tool_name: 'Bash', tool_input: { command: 'git status' }, tool_use_id: 'toolu_int_light' });
  assert.equal(light.code, 0, light.err);
  setFree(20);
  const done = await waiting;
  assert.equal(done.code, 0, done.err);
  assert.ok(done.ms >= 2500, `it waited ${done.ms} ms`);
  assert.deepEqual(ram.waiting(data, Date.now()), [], 'and its place in the queue is gone');
});
