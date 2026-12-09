'use strict';
// parts/40-sync.js on a fake ctx (test-support/fake-ctx.js) with the real status part before it, as main.js starts
// them: each workspace orb gets its ship gate, checks and self-checking commands through ctx.orbEnv and its rules file
// through ctx.rulesFileFor, teammates' orbs reach its context, their pooled accounts go to peer-accounts.json, a
// suggestion becomes a Needs line typed only on Yes, notes go to the person's own folder, and the Workspace settings
// section saves through ctx.setConfig. Remotes are temp bare repos; git reads no settings of this computer's, nothing
// goes on the network and no window opens. The part's timer is replaced: each test runs its ticks itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const R = require('./fixtures/git-sync/repos.js');
const { fakeCtx } = require('../test-support/fake-ctx.js');
const configLib = require('../lib/config.js');
const gitSync = require('../lib/git-sync.js');
const launch = require('../lib/launch.js');
const hookChecks = require('../lib/hook-checks.js');
const mailbox = require('../lib/mailbox.js');
const statusPart = require('../parts/20-status.js');
const syncPart = require('../parts/40-sync.js');

const SLOW = { timeout: 300000 };
const PEOPLE = Object.freeze({ sam: { id: 'sam', name: 'Sam', color: '#8ccbff' }, brady: { id: 'brady', name: 'Brady', color: '#e3a6ff' } });
// The documented workspace.json (formats.md), with the checks gate.
const WS = Object.freeze(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workspace', 'workspace.json'), 'utf8')));
const SIGN_IN = 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n';

const stops = [];
test.after(() => { for (const stop of stops) stop(); });

function verbOf(args) {
  let i = 0;
  while (args[i] === '-c') i += 2;
  return args[i];
}

/** Both parts on a fake ctx for one person, with git recorded and able to fail as if signed out. */
function setup({ me = 'sam', remote = '', space = 'restomo', smoke = false } = {}) {
  const data = R.tempDir(`data-${me}`);
  const typed = [];
  const calls = [];
  const box = { env: { ...R.ENV }, fail: '' };
  let ctx = null;
  const setConfig = next => {
    const checked = configLib.validate(next);
    if (checked.problems.length) throw new Error(checked.problems[0]);
    ctx.config = checked.config;
    ctx.bus.emit('config', ctx.config);
    return ctx.config;
  };
  const config = { ...configLib.validate({}).config, person: { ...PEOPLE[me] }, computer: `${me}pc0a1b`, space, workspaces: [{ id: 'restomo', remote, branch: 'mailbox', show: 'everyone', sync: true }] };
  ctx = fakeCtx({
    dataDir: data, config, SMOKE: smoke, setConfig,
    typeWhenReady: (rec, words, o = {}) => { typed.push({ key: rec.key, words, enter: o.enter === true }); return 'typed'; },
  });
  statusPart.start(ctx);
  stops.push(() => ctx.bus.emit('quit'));
  const run = (file, args, o) => {
    calls.push(args);
    if (box.fail && ['ls-remote', 'fetch', 'push'].includes(verbOf(args))) return Promise.resolve({ code: 128, stdout: '', stderr: box.fail });
    return gitSync.runProcess(file, args, o);
  };
  const handle = syncPart.start(ctx, { env: () => box.env, setTimeout: () => null, clearTimeout: () => {}, tmpdir: () => os.tmpdir(), makeGit: opts => gitSync.makeGit({ ...opts, run }) });
  return { ctx, data, typed, calls, box, handle, me };
}

let seq = 0;
function fakeWin() {
  return { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {}, restore() {}, webContents: { send() {}, isDestroyed: () => false } };
}
/** A fake orb, opened the way main.js opens one: its folder, then orb-open on the bus. */
function openOrb(t, { orbId = '' } = {}) {
  seq += 1;
  const id = orbId || `${t.me}pc0a1b_mb2k1x${seq}_4c1a`;
  const dir = path.join(t.data, 'orbs', id);
  fs.mkdirSync(dir, { recursive: true });
  const rec = { key: `opus#${seq}`, id: 'opus', orbId: id, dir, boardName: 'Opus', mode: 'small', win: fakeWin(), term: { write() {} }, ready: true, name: '' };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}
const beat = (t, rec) => t.ctx.seams.shownState[t.ctx.seams.shownState.length - 1](rec, () => Promise.resolve(''));
const envOf = (t, rec) => launch.envFrom(t.ctx.seams.orbEnv, rec);
const rulesOf = (t, rec) => t.ctx.seams.rulesFileFor.map(fn => fn(rec)).find(f => typeof f === 'string' && f) || '';
const connect = t => t.ctx.settings.set('workspace.restomo.connect', true);
const statusNow = now => ({ v: 1, person: 'brady', computer: 'bradypc9f2e', seq: 1, at: now, beat: now, main: { doing: 'Reading the report' }, orbs: [R.publicOrb({ at: now })] });

// ---------- the ship gate and the rules file ----------

test('workspace orbs get the ship gate, the checks and the self-checking commands through ctx.orbEnv, and personal orbs ask', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  const early = openOrb(t);
  assert.deepEqual(envOf(t, early), { AIDINAL_SHIP_GATE: 'ask', AIDINAL_CHECKS: '[]', AIDINAL_SHIP_SELF_CHECKING: '[]' }, 'not connected yet, so it asks');
  await connect(t);
  const rec = openOrb(t);
  const env = envOf(t, rec);
  assert.deepEqual(env, { AIDINAL_SHIP_GATE: 'checks', AIDINAL_CHECKS: '["npm test"]', AIDINAL_SHIP_SELF_CHECKING: '["npm run land"]' });
  assert.equal(hookChecks.checkFor({ tool_name: 'Bash', tool_input: { command: 'npm  test' } }, env), 'npm test', 'hook.js reads the list as written');
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  const personal = openOrb(t);
  assert.deepEqual(envOf(t, personal), { AIDINAL_SHIP_GATE: 'ask' });
  assert.equal(envOf(t, rec).AIDINAL_SHIP_GATE, 'checks', 'an orb keeps the space it opened in');
  await t.ctx.settings.set('workspace.restomo.gate', 'owner');
  assert.equal(JSON.parse(R.showFile(origin, 'main', 'workspace.json')).shipping.gate, 'owner', 'the gate changed on the private repo');
  assert.equal(envOf(t, rec).AIDINAL_SHIP_GATE, 'checks', 'Sam\'s own rule is checks');
  await t.ctx.settings.set('workspace.restomo.mine', 'ask');
  assert.equal(envOf(t, rec).AIDINAL_SHIP_GATE, 'ask');
  assert.equal(JSON.parse(R.showFile(origin, 'main', 'workspace.json')).ownerRules.sam, 'ask');
});

test('the rules file of a workspace holds its shared rules, cut at 6,000 characters, and the gate\'s ship sentence', SLOW, async () => {
  const shared = `# Shared rules\n\n${Array.from({ length: 200 }, (_, i) => `- Rule ${i}: the owner says yes before anything ships.`).join('\n')}\n`;
  const origin = R.bareOrigin({ 'workspace.json': WS, 'rules/shared.md': shared });
  const t = setup({ remote: origin });
  await connect(t);
  const rec = openOrb(t);
  const file = rulesOf(t, rec);
  assert.equal(file, path.join(t.data, 'generated', 'style-restomo.md'));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /- In Restomo, a change may reach production without asking only after its checks pass on that exact commit: `npm test`\./);
  assert.doesNotMatch(text, /In the Restomo repos, land only with/, 'the personal ship rule is replaced');
  assert.match(text, /Sam's voice-first terminal/);
  assert.doesNotMatch(text, /\{\{/, 'every placeholder is filled');
  const sharedPart = text.slice(text.indexOf('## Shared rules\n\n') + '## Shared rules\n\n'.length);
  assert.match(sharedPart, /^# Shared rules\n\n- Rule 0: /);
  assert.doesNotMatch(sharedPart, /Rule 199:/, 'cut at the cap');
  assert.ok(sharedPart.trimEnd().length <= 6000, `${sharedPart.length} characters`);
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  assert.equal(rulesOf(t, openOrb(t)), '', 'a personal orb keeps the rules main.js writes');
});

// ---------- teammates ----------

test('teammates\' public orbs reach each workspace orb\'s context, never a personal one\'s, and their pooled accounts go to peer-accounts.json', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const now = Date.now();
  R.seed(origin, 'mailbox', {
    'mailbox/brady/status.json': statusNow(now),
    'mailbox/brady/accounts.json': { v: 1, pooled: [{ id: 'brady-max', label: 'Brady Max', provider: 'anthropic' }] },
  });
  const t = setup({ remote: origin });
  await connect(t);
  await t.handle.tick();
  const [source] = t.ctx.context.sources();
  const got = source({ key: 'opus#1', orb: { id: R.ORB.sam, workspace: 'restomo' } });
  assert.deepEqual(got.orbs.map(o => [o.id, o.owner, o.ownerName, o.workspace, o.state, o.name]), [[R.ORB.brady, 'brady', 'Brady', 'restomo', 'working', 'Romo: owner report']]);
  assert.deepEqual(source({ key: 'opus#1', orb: { id: R.ORB.sam, workspace: 'personal' } }), {});
  const rec = openOrb(t);
  beat(t, rec);
  assert.match(fs.readFileSync(path.join(rec.dir, 'context.txt'), 'utf8'), /- Brady, "Romo: owner report", working, step 3 of 5/);
  const peers = JSON.parse(fs.readFileSync(path.join(t.data, 'peer-accounts.json'), 'utf8'));
  assert.equal(peers.v, 1);
  assert.deepEqual(peers.pooled, [{ id: 'brady-max', label: 'Brady Max', provider: 'anthropic', owner: 'brady', ownerName: 'Brady', workspace: 'restomo' }]);
  const [brady] = t.ctx.mail.peers('restomo');
  assert.deepEqual([brady.person, brady.name, brady.color, brady.online, brady.main.doing], ['brady', 'Brady', '#e3a6ff', true, 'Reading the report']);
  await t.handle.tick();
  const mine = JSON.parse(R.showFile(origin, 'mailbox', 'mailbox/sam/status.json'));
  assert.deepEqual([mine.person, mine.computer, mine.orbs.map(o => o.id)], ['sam', 'sampc0a1b', [rec.orbId]], 'Sam\'s orb went out as its publicView');
  assert.ok(!('local' in mine.orbs[0]));
});

test('the part turns a teammate\'s suggestion into a Needs line, types it only on Yes, and tells the sender', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const sam = setup({ me: 'sam', remote: origin });
  const brady = setup({ me: 'brady', remote: origin });
  await connect(sam);
  await connect(brady);
  const target = openOrb(brady, { orbId: R.ORB.brady });
  const words = 'Lead with the money collected this week, then the open jobs.';
  const sent = sam.ctx.mail.send({ to: 'brady', orb: R.ORB.brady, orbName: 'Romo: owner report', text: words });
  assert.equal(sent.ok, true, sent.why);
  await sam.handle.tick();
  await brady.handle.tick();
  await brady.handle.tick();
  const lines = () => brady.ctx.needs.list().filter(l => l.kind === 'suggestion');
  assert.equal(lines().length, 1, 'the line is added once');
  const [line] = lines();
  assert.deepEqual([line.from, line.fromColor, line.buttons, line.orb, line.detail], ['Sam', '#8ccbff', ['yes', 'no', 'reword'], R.ORB.brady, words]);
  assert.deepEqual(brady.typed, [], 'nothing is typed before Yes');
  const yes = brady.ctx.needs.act(line.id, 'yes');
  assert.equal(yes.ok, true, yes.why);
  assert.deepEqual(brady.typed, [{ key: target.key, words, enter: true }], 'Yes tells the orb, as Brady\'s own instruction');
  await brady.handle.tick();
  await sam.handle.tick();
  const told = sam.ctx.needs.list().find(l => l.kind === 'notice' && /said yes/.test(l.text));
  assert.deepEqual([told.text, told.from, told.fromColor], ['Brady said yes to your suggestion for Romo: owner report.', 'Brady', '#e3a6ff']);
  await sam.handle.tick();
  assert.equal(R.showFile(origin, 'mailbox', `mailbox/sam/out/${sent.id}.json`), null, 'the sender deleted its file');

  const closedOrb = 'bradypc9f2e_mb2k1zzz_9a9a';
  assert.equal(sam.ctx.mail.send({ to: 'brady', orb: closedOrb, orbName: 'Closed orb', text: 'Try the other layout.' }).ok, true);
  await sam.handle.tick();
  await brady.handle.tick();
  const [closed] = lines();
  const refused = brady.ctx.needs.act(closed.id, 'yes');
  assert.equal(refused.ok, false);
  assert.match(refused.why, /closed, so nothing was typed/);
  assert.ok(lines().some(l => l.id === closed.id), 'the line stays');
  assert.equal(brady.ctx.needs.act(closed.id, 'no').ok, true, 'No needs no open orb');
  assert.equal(brady.typed.length, 1);
  assert.equal(sam.ctx.mail.send({ to: 'brady', orb: closedOrb, orbName: 'Closed orb', text: 'Run `npm test` first.' }).ok, false, 'no code leaves in a suggestion');
});

test('Reword types the owner\'s words and sends them back, and Start mine tells the orb\'s owner, each told once and to the right person', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const sam = setup({ me: 'sam', remote: origin });
  const brady = setup({ me: 'brady', remote: origin });
  await connect(sam);
  await connect(brady);
  const target = openOrb(brady, { orbId: R.ORB.brady });
  const sent = sam.ctx.mail.send({ to: 'brady', orb: R.ORB.brady, orbName: 'Romo: owner report', text: 'Lead with the money.' });
  await sam.handle.tick();
  await brady.handle.tick();
  const [line] = brady.ctx.needs.list().filter(l => l.kind === 'suggestion');
  assert.equal(brady.ctx.needs.act(line.id, 'reword', 'Lead with the money owed.').ok, true);
  assert.deepEqual(brady.typed, [{ key: target.key, words: 'Lead with the money owed.', enter: true }], 'Reword types the edited words');
  const started = brady.ctx.mail.send({ kind: 'started-from', to: 'sam', orb: R.ORB.sam, orbName: 'Estimates' });
  assert.equal(started.ok, true, started.why);
  for (const t of [brady, sam, brady, sam, brady, sam]) await t.handle.tick();
  const notices = t => t.ctx.needs.list().filter(l => l.kind === 'notice').map(l => [l.text, l.detail, l.from]);
  assert.deepEqual(notices(sam), [
    ['Brady reworded your suggestion for Romo: owner report.', 'Lead with the money owed.', 'Brady'],
    ['Brady started an orb from your Estimates.', '', 'Brady'],
  ]);
  assert.deepEqual(notices(brady), [], 'Brady made no suggestion, so he is told nothing');
  await brady.handle.tick();
  for (const id of [sent.id, started.id]) {
    const owner = id.split('-')[0];
    assert.equal(R.showFile(origin, 'mailbox', `mailbox/${owner}/out/${id}.json`), null, `${id} was answered and swept`);
  }
});

test('a suggestion line stays until it is answered: closing its orb hides it only until the next sync, and words that would run as a command are never shown', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const sam = setup({ me: 'sam', remote: origin });
  const brady = setup({ me: 'brady', remote: origin });
  await connect(sam);
  await connect(brady);
  const target = openOrb(brady, { orbId: R.ORB.brady });
  const lines = () => brady.ctx.needs.list().filter(l => l.kind === 'suggestion');
  const crafted = mailbox.writeOut(path.join(sam.data, 'workspaces', 'restomo', 'repo'), 'sam', { v: 1, id: 'sam-crafted01', from: 'sam', to: 'brady', kind: 'suggestion', orb: R.ORB.brady, orbName: 'Romo', text: '/clear the whole context now.', re: '', answer: '', at: Date.now() });
  assert.equal(sam.ctx.mail.send({ to: 'brady', orb: R.ORB.brady, orbName: 'Romo: owner report', text: 'Lead with the money.' }).ok, true);
  await sam.handle.tick();
  await brady.handle.tick();
  assert.deepEqual(lines().map(l => l.detail), ['Lead with the money.'], 'the words that would run as a command are not shown');
  brady.ctx.orbs.delete(target.key);
  brady.ctx.bus.emit('orb-closed', target);
  assert.deepEqual(lines(), [], 'closing the orb takes its lines away');
  await brady.handle.tick();
  assert.equal(lines().length, 1, 'the suggestion comes back, since nobody answered it');
  assert.match(brady.ctx.needs.act(lines()[0].id, 'yes').why, /closed, so nothing was typed/);
  await brady.handle.tick();
  await sam.handle.tick();
  await sam.handle.tick();
  assert.equal(R.showFile(origin, 'mailbox', `mailbox/sam/out/${crafted.id}.json`), null, 'the crafted message was answered No and swept');
});

test('ctx.mail.note writes the note in the person\'s own folder and the next sync pushes it', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await connect(t);
  const note = { type: 'project', slug: 'estimate-tab', title: 'Estimate tab', description: 'The estimate tab is being rebuilt as rooms with line items.', body: 'The estimate tab becomes rooms with line items.', why: 'estimators know that layout.', howToApply: 'keep the order of the work the same.' };
  const r = t.ctx.mail.note(note);
  assert.deepEqual(r, { ok: true, file: 'people/sam/notes/project-estimate-tab.md' });
  await t.handle.tick();
  assert.match(R.showFile(origin, 'main', 'people/sam/notes/project-estimate-tab.md'), /^---\nname: project-estimate-tab\n/);
  assert.match(R.showFile(origin, 'main', 'people/sam/notes/MEMORY.md'), /^- \[Estimate tab\]\(project-estimate-tab\.md\) - /);
  assert.equal(t.ctx.mail.note({ ...note, slug: '../x' }).ok, false);
});

// ---------- never stuck quietly, never in the self-check ----------

test('a missing sign-in stops the sync with one Needs notice line and no more git, until Connect works again', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await connect(t);
  t.box.fail = SIGN_IN;
  await t.handle.tick();
  const lines = () => t.ctx.needs.list().filter(l => l.kind === 'notice' && /could not sign in/.test(`${l.text} ${l.detail}`));
  assert.equal(lines().length, 1);
  assert.match(t.ctx.mail.stuck(), /could not sign in to the private repo for Restomo/);
  const made = t.calls.length;
  await t.handle.tick();
  await t.handle.tick();
  assert.equal(t.calls.length, made, 'no more git');
  assert.equal(lines().length, 1);
  t.box.fail = '';
  await connect(t);
  assert.equal(t.ctx.mail.stuck(), '');
  await t.handle.tick();
  assert.ok(t.calls.length > made, 'it syncs again');
});

test('in the self-check nothing runs unless AIDINAL_SYNC_TEST_REPO names a bare repo in the temp folder, read at each tick', SLOW, async () => {
  const t = setup({ smoke: true });
  await t.handle.tick();
  assert.equal(t.calls.length, 0, 'no variable, no git');
  const notBare = R.tempDir('not-bare');
  for (const value of [path.join(__dirname, '..'), notBare, path.join('relative', 'origin.git'), path.join(notBare, '..', '..')]) {
    t.box.env = { ...R.ENV, AIDINAL_SYNC_TEST_REPO: value };
    await t.handle.tick();
    assert.equal(t.calls.length, 0, `${value} runs no git`);
  }
  await assert.rejects(connect(t), /self-check/);
  const origin = R.bareOrigin();
  t.box.env = { ...R.ENV, AIDINAL_SYNC_TEST_REPO: origin };
  await t.handle.tick();
  assert.ok(t.calls.length > 0, 'a bare repo in the temp folder is used');
  assert.ok(R.showFile(origin, 'mailbox', 'mailbox/sam/status.json'), 'Sam\'s status reached it');
  assert.equal(t.ctx.mail.send({ to: 'brady', orb: R.ORB.brady, orbName: 'Romo', text: 'Lead with the money.' }).ok, true, 'and suggestions go through it');
  await t.handle.tick();
  assert.equal(R.gitRaw(origin, 'ls-tree', '-r', '--name-only', 'refs/heads/mailbox').split('\n').filter(f => f.startsWith('mailbox/sam/out/')).length, 1);
});

// ---------- the Workspace settings section ----------

test('the Workspace settings section: the repo, Connect, the sync state, the gate, whose orbs to show and the switch, saved through ctx.setConfig', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: '' });
  const rows = () => Object.fromEntries(t.ctx.settings.sections().find(s => s.id === 'workspace').rows.map(r => [r.key, r]));
  const keys = Object.keys(rows());
  assert.deepEqual(keys, ['workspace.restomo.remote', 'workspace.restomo.connect', 'workspace.restomo.state', 'workspace.restomo.gate', 'workspace.restomo.show', 'workspace.restomo.syncOn']);
  assert.equal(t.ctx.settings.sections().find(s => s.id === 'workspace').title, 'Workspace');
  assert.equal(rows()['workspace.restomo.connect'].disabled, true, 'nothing to connect to yet');
  assert.equal(rows()['workspace.restomo.gate'].disabled, true);
  await assert.rejects(connect(t), /Type the private repo first/);
  await assert.rejects(t.ctx.settings.set('workspace.restomo.remote', 'not a repo'), /github\.com\/owner\/repo/);
  await t.ctx.settings.set('workspace.restomo.remote', origin);
  assert.equal(t.ctx.config.workspaces[0].remote, origin);
  assert.equal(rows()['workspace.restomo.state'].value, 'Not connected on this computer.');
  await connect(t);
  assert.equal(rows()['workspace.restomo.connect'].value, 'Connect again');
  assert.equal(rows()['workspace.restomo.gate'].value, 'checks');
  await t.handle.tick();
  assert.match(rows()['workspace.restomo.state'].value, /^Synced at \d{1,2}:\d{2}\.$/);
  await t.ctx.settings.set('workspace.restomo.gate', 'owner');
  assert.ok(rows()['workspace.restomo.mine'], 'with each person\'s own rule, yours is shown');
  await t.ctx.settings.set('workspace.restomo.show', 'mine');
  assert.equal(t.ctx.config.workspaces[0].show, 'mine');
  await t.ctx.settings.set('workspace.restomo.syncOn', false);
  assert.equal(t.ctx.config.workspaces[0].sync, false);
  const made = t.calls.length;
  await t.handle.tick();
  assert.equal(t.calls.length, made, 'sync off runs no git');
  assert.deepEqual(t.ctx.problems.filter(p => /settings/i.test(p)), [], 'every row is valid');
});
