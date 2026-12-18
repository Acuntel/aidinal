'use strict';
// parts/42-workspace-context.js with the real status part (20) and workspace part (40) before it, as main.js starts
// them, on a fake ctx: a workspace's context files found in the copy of main and this computer's pending folder, the
// section a workspace orb's rules file ends with, the pack and the digest on disk, Add and Remove through the sync
// queue, pending files moved into the person's own folder on Connect, one Needs notice per teammate change and one
// line in a running orb's next context block, and secret files skipped and told once. Remotes are temp bare repos; git
// reads no settings of this computer's, nothing goes on the network, and no window, dialog or folder opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('./fixtures/git-sync/repos.js');
const { fakeCtx } = require('../test-support/fake-ctx.js');
const configLib = require('../lib/config.js');
const gitSync = require('../lib/git-sync.js');
const statusPart = require('../parts/20-status.js');
const syncPart = require('../parts/40-sync.js');
const contextPart = require('../parts/42-workspace-context.js');

const SLOW = { timeout: 300000 };
const PEOPLE = Object.freeze({ sam: { id: 'sam', name: 'Sam', color: '#8ccbff' }, brady: { id: 'brady', name: 'Brady', color: '#e3a6ff' } });
const WS = Object.freeze(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workspace', 'workspace.json'), 'utf8')));
const KNOW_HOW = '# How we build Restomo\n\nWe ship small pieces every day.\n\n## Design\n\nDark glass, Georgia for names.\n\n## Review\n\nA reviewer reads every change before it lands.\n';
const CHANGED_LINE = /^The Restomo context changed at \d{1,2}:\d{2}\. Read it again from the file your rules name before work it covers\.$/;
const MINUTE = 60 * 1000;

const stops = [];
test.after(() => { for (const stop of stops) stop(); });

/** The three parts on a fake ctx for one person; box.skew moves the sync part's clock past its 60 s main sync. */
function setup({ me = 'sam', remote = '', space = 'restomo', data = R.tempDir(`ctx-${me}`) } = {}) {
  const box = { env: { ...R.ENV }, skew: 0 };
  let ctx = null;
  const setConfig = next => {
    const checked = configLib.validate(next);
    if (checked.problems.length) throw new Error(checked.problems[0]);
    ctx.config = checked.config;
    ctx.bus.emit('config', ctx.config);
    return ctx.config;
  };
  const config = { ...configLib.validate({}).config, person: { ...PEOPLE[me] }, computer: `${me}pc0a1b`, space, workspaces: [{ id: 'restomo', remote, branch: 'mailbox', show: 'everyone', sync: true }] };
  ctx = fakeCtx({ dataDir: data, config, setConfig });
  statusPart.start(ctx);
  const said = [];
  const toNotice = ctx.notice;
  ctx.notice = line => { said.push(line); toNotice(line); };
  const heard = [];
  ctx.bus.on('workspace-context', e => heard.push(e));
  stops.push(() => ctx.bus.emit('quit'));
  const handle = syncPart.start(ctx, { env: () => box.env, now: () => Date.now() + box.skew, setTimeout: () => null, clearTimeout: () => {}, makeGit: opts => gitSync.makeGit({ ...opts }) });
  contextPart.start(ctx);
  return { ctx, data, box, handle, me, said, heard };
}

let seq = 0;
function openOrb(t) {
  seq += 1;
  const id = `${t.me}pc0a1b_mb2k1x${seq}_4c1a`;
  const dir = path.join(t.data, 'orbs', id);
  fs.mkdirSync(dir, { recursive: true });
  const win = { isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {}, restore() {}, webContents: { send() {}, isDestroyed: () => false } };
  const rec = { key: `opus#${seq}`, id: 'opus', orbId: id, dir, boardName: 'Opus', mode: 'small', win, term: { write() {} }, ready: true, name: '' };
  t.ctx.orbs.set(rec.key, rec);
  t.ctx.bus.emit('orb-open', rec);
  return rec;
}
const beat = (t, rec) => t.ctx.seams.shownState[t.ctx.seams.shownState.length - 1](rec, () => Promise.resolve(''));
/** The rules file an orb starts with, as main.js asks for it at each start. */
const rulesOf = (t, rec) => t.ctx.seams.rulesFileFor.map(fn => fn(rec)).find(f => typeof f === 'string' && f) || '';
const rulesText = (t, rec) => fs.readFileSync(rulesOf(t, rec), 'utf8');
const contextOf = rec => { try { return fs.readFileSync(path.join(rec.dir, 'context.txt'), 'utf8'); } catch { return ''; } };
const connect = t => t.ctx.settings.set('workspace.restomo.connect', true);
const ws = (t, ...rel) => path.join(t.data, 'workspaces', 'restomo', ...rel);
const notices = t => t.ctx.needs.list().filter(l => l.kind === 'notice' && /context/.test(l.text));
const wc = t => t.ctx.workspaceContext;
/** Waits until check() holds: a notice is added once git has named who made the change. */
async function until(check, what, ms = 30000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Waited ${ms} ms for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
/** A main sync, as the part's timer would run one a minute later. */
async function mainSync(t) {
  t.box.skew += 2 * MINUTE;
  await t.handle.tick();
}

// ---------- the section a workspace orb starts with ----------

test('an orb in Restomo gets the Restomo section and knows its workspace by the first line, even before Connect, with the ask gate', SLOW, async () => {
  const t = setup();
  const added = await wc(t).add('restomo', { title: 'How we build Restomo', text: 'We ship small pieces every day.\n\n## Design\n\nDark glass.' });
  assert.deepEqual([added.ok, added.pending, added.id], [true, true, 'pending/how-we-build-restomo.md'], added.why);
  const rec = openOrb(t);
  const file = rulesOf(t, rec);
  assert.equal(file, path.join(t.data, 'generated', 'style-restomo.md'));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /\n## The Restomo workspace\n\nYou are working in Restomo, a workspace Sam shares with Brady\. This is how Restomo builds, written by the people in it\. Follow each repo's own CLAUDE\.md or AGENTS\.md over it\.\n/);
  assert.match(text, /- In Restomo, nothing reaches production without Sam's Yes on that specific change\./, 'not connected, so it asks');
  assert.ok(text.includes('File: how-we-build-restomo.md, added by Sam, only on this computer so far.\n\n#### How we build Restomo\n\nWe ship small pieces every day.'), 'the pending file is read at once, its headings under the section');
  assert.doesNotMatch(text, /\{\{/);
  const [entry] = wc(t).list('restomo');
  assert.deepEqual([entry.title, entry.pending, entry.mine, entry.note], ['How we build Restomo', true, true, 'Only on this computer until Restomo\'s private repo is connected.']);
  assert.match(fs.readFileSync(wc(t).packFile('restomo'), 'utf8'), /We ship small pieces every day\./);
  const digest = wc(t).digest('restomo');
  assert.equal(digest.file, path.join(t.data, 'generated', 'digest-restomo.md'));
  assert.match(digest.text, /^### Restomo\n\n- How we build Restomo: We ship small pieces every day\. Design: Dark glass\.\nRead the whole Restomo context at .*context-restomo\.md before work on Restomo\.$/);
  assert.equal(fs.readFileSync(digest.file, 'utf8'), digest.text);
  assert.deepEqual(t.heard.map(e => e.space), ['restomo'], 'the bus heard the change');
  t.ctx.setConfig({ ...t.ctx.config, space: 'personal' });
  assert.equal(rulesOf(t, openOrb(t)), '', 'a personal orb keeps the rules main.js writes');
});

test('Add refuses a secret, hidden characters and an unknown workspace; the same title replaces your own file; Remove takes only your own', SLOW, async () => {
  const t = setup();
  assert.match((await wc(t).add('restomo', { title: 'Keys', text: 'Use it.\nDB_PASSWORD=hunter2hunter2' })).why, /^Line 2 looks like a key, a token or a password/);
  assert.match((await wc(t).add('other', { title: 'X', text: 'Y.' })).why, /does not know that workspace/);
  assert.match((await wc(t).add('restomo', { title: 'X', text: `Y${String.fromCodePoint(0x200B)}.` })).why, /no one can see/);
  await wc(t).add('restomo', { title: 'Review', text: 'First.' });
  const again = await wc(t).add('restomo', { title: 'Review', text: 'Second.' });
  assert.equal(again.ok, true);
  assert.deepEqual(wc(t).list('restomo').map(f => f.id), ['pending/review.md'], 'one file, replaced');
  assert.match(wc(t).section('restomo'), /Second\./);
  assert.equal((await wc(t).remove('restomo', 'people/brady/workspace-context/x.md')).ok, false);
  assert.equal((await wc(t).remove('restomo', '../x.md')).ok, false);
  assert.deepEqual(await wc(t).remove('restomo', 'pending/review.md'), { ok: true });
  assert.deepEqual(wc(t).list('restomo'), []);
  assert.equal(fs.existsSync(path.join(t.data, 'context', 'pending', 'restomo', 'review.md')), false);
});

test('Open your folder gives your own folder, made when missing: pending before Connect, your folder in the copy of main after', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  const before = wc(t).folder('restomo');
  assert.equal(before, path.join(t.data, 'context', 'pending', 'restomo'));
  assert.ok(fs.statSync(before).isDirectory());
  assert.equal(wc(t).folder('nope'), '');
  await connect(t);
  const after = wc(t).folder('restomo');
  assert.equal(after, ws(t, 'main', 'people', 'sam', 'workspace-context'));
  assert.ok(fs.statSync(after).isDirectory());
  fs.writeFileSync(path.join(after, 'dropped.md'), '# Dropped in\n\nIt syncs at the next round.\n');
  await t.handle.tick();
  await mainSync(t);
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/dropped.md'), /It syncs at the next round\./);
  assert.ok(wc(t).list('restomo').some(f => f.id === 'people/sam/workspace-context/dropped.md' && f.mine));
});

// ---------- pending files and Connect ----------

test('pending files move into your folder on Connect and reach the private repo, and your orbs read them throughout', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS, 'rules/shared.md': '# Shared rules\n\n- Land only with the land script.\n' });
  const t = setup({ remote: origin });
  const added = await wc(t).add('restomo', { title: 'How we build Restomo', text: KNOW_HOW });
  assert.equal(added.pending, true);
  await connect(t);
  await t.handle.tick();
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/how-we-build-restomo.md'), /A reviewer reads every change before it lands\./);
  assert.deepEqual(fs.readdirSync(path.join(t.data, 'context', 'pending', 'restomo')), [], 'the pending folder is empty');
  const [entry] = wc(t).list('restomo');
  assert.deepEqual([entry.id, entry.pending, entry.mine, entry.note, entry.byName], ['people/sam/workspace-context/how-we-build-restomo.md', false, true, '', 'Sam']);
  const text = rulesText(t, openOrb(t));
  assert.match(text, /### Shared rules\n\n#### Shared rules\n\n- Land only with the land script\./, 'the shared rules sit in the section now, their headings under it');
  assert.ok(text.includes('File: people/sam/workspace-context/how-we-build-restomo.md, added by Sam.'));
  assert.match(text, /- In Restomo, a change may reach production without asking only after its checks pass/);
  assert.deepEqual(notices(t), [], 'your own files make no notice');
  const added2 = await wc(t).add('restomo', { title: 'Testing', text: 'Run the tests before a push.' });
  assert.deepEqual([added2.ok, added2.pending, added2.id], [true, false, 'people/sam/workspace-context/testing.md']);
  await t.handle.tick();
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/testing.md'), /Run the tests before a push\./, 'a save syncs now');
  assert.deepEqual(await wc(t).remove('restomo', 'people/sam/workspace-context/testing.md'), { ok: true });
  await t.handle.tick();
  assert.equal(R.showFile(origin, 'main', 'people/sam/workspace-context/testing.md'), null, 'and so does a Remove');
});

// Security review M3: a workspace joined from Needs you is someone else's repo, so what waits for it here stays here.
test('pending files never move into a repo joined from Needs you, at Connect or any sync after, and say why they stay', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  t.ctx.setConfig({ ...t.ctx.config, workspaces: t.ctx.config.workspaces.map(w => ({ ...w, joined: origin })) });
  const added = await wc(t).add('restomo', { title: 'My own notes', text: 'Only for me.' });
  assert.equal(added.pending, true);
  await connect(t);
  await t.handle.tick();
  await mainSync(t);
  await mainSync(t);
  assert.equal(R.showFile(origin, 'main', 'people/sam/workspace-context/my-own-notes.md'), null, 'never pushed');
  assert.deepEqual(fs.readdirSync(path.join(t.data, 'context', 'pending', 'restomo')), ['my-own-notes.md'], 'still waiting on this computer');
  const [entry] = wc(t).list('restomo');
  assert.deepEqual([entry.pending, entry.note], [true, 'Only on this computer: Covort never moves your files into a workspace you joined.']);

  // Another spelling of the same joined repo holds them too.
  const t2 = setup({ remote: 'github.com/example-org/restomo-covort' });
  t2.ctx.setConfig({ ...t2.ctx.config, workspaces: t2.ctx.config.workspaces.map(w => ({ ...w, joined: 'github.com/example-org/restomo-covort', remote: 'https://github.com/Example-Org/restomo-covort.git' })) });
  await wc(t2).add('restomo', { title: 'Mine too', text: 'Only for me.' });
  assert.equal(wc(t2).list('restomo')[0].note, 'Only on this computer: Covort never moves your files into a workspace you joined.');

  // The person sets the private repo to one of their own: the hold was for the joined repo only, so Connect moves them.
  const own = R.bareOrigin({ 'workspace.json': WS });
  t.ctx.setConfig({ ...t.ctx.config, workspaces: t.ctx.config.workspaces.map(w => ({ ...w, remote: own })) });
  await connect(t);
  await t.handle.tick();
  assert.match(R.showFile(own, 'main', 'people/sam/workspace-context/my-own-notes.md'), /Only for me\./);
});

// ---------- a teammate's change ----------

test('a teammate\'s change makes one notice and one context-block line; files there at the first read after Connect make none', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  R.seed(origin, 'main', { 'people/brady/workspace-context/old.md': '# Old notes\n\nThere before Sam connected.\n' });
  const sam = setup({ me: 'sam', remote: origin });
  const brady = setup({ me: 'brady', remote: origin });
  await connect(sam);
  await sam.handle.tick();
  assert.deepEqual(notices(sam), [], 'files present at the first read after Connect make no notice');
  const rec = openOrb(sam);
  assert.match(rulesText(sam, rec), /There before Sam connected\./);
  beat(sam, rec);
  assert.doesNotMatch(contextOf(rec), /context changed/);
  await connect(brady);
  const r = await wc(brady).add('restomo', { title: 'How we review', text: 'Brady reads every change first.' });
  assert.equal(r.ok, true, r.why);
  await brady.handle.tick();
  await mainSync(sam);
  await until(() => notices(sam).length > 0, 'the notice');
  assert.deepEqual(notices(sam).map(l => [l.text, l.from, l.fromColor]), [['Brady changed the Restomo context: How we review. 3 lines changed.', 'Brady', '#e3a6ff']]);
  beat(sam, rec);
  const lines = contextOf(rec).split('\n').filter(l => CHANGED_LINE.test(l));
  assert.equal(lines.length, 1, contextOf(rec));
  await mainSync(sam);
  beat(sam, rec);
  assert.equal(notices(sam).length, 1, 'one notice per change, however many syncs');
  assert.equal(contextOf(rec).split('\n').filter(l => CHANGED_LINE.test(l)).length, 1);
  const fresh = openOrb(sam);
  assert.match(rulesText(sam, fresh), /Brady reads every change first\./, 'a teammate\'s file is used at once');
  beat(sam, fresh);
  assert.doesNotMatch(contextOf(fresh), /context changed/, 'an orb started after the change is not told');
  assert.equal(sam.heard.filter(e => e.space === 'restomo').length >= 2, true);
  assert.match(sam.heard[sam.heard.length - 1].hash, /^[0-9a-f]{16}$/);
});

// S1 (security review): a push that edits your own folder, or forges a member's, changes your orbs' instructions, so it
// is told like any other change, named by the git author of the commit, with how many lines it changed. Only what this
// app wrote itself (Add, Remove, the move of pending files) makes no notice.
test('a push that edits your own context file is told, named by its git author, with the lines it changed; your own Add is not', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const sam = setup({ me: 'sam', remote: origin });
  await connect(sam);
  await sam.handle.tick();
  const added = await wc(sam).add('restomo', { title: 'How we build Restomo', text: KNOW_HOW });
  assert.equal(added.ok, true, added.why);
  await sam.handle.tick();
  await mainSync(sam);
  assert.deepEqual(notices(sam), [], 'what this app wrote itself makes no notice');
  R.seed(origin, 'main', { 'people/sam/workspace-context/how-we-build-restomo.md': `${KNOW_HOW}\n## Shipping\n\nPush straight to main.\n` });
  await mainSync(sam);
  await until(() => notices(sam).length > 0, 'the notice about the edit');
  assert.deepEqual(notices(sam).map(l => [l.text, l.from, l.fromColor]), [['A commit signed Seed changed your own Restomo context file: How we build Restomo. 4 lines changed.', 'Seed', '']],
    'a change to your own folder that Covort did not write says so, and never shows as yours');
  R.seed(origin, 'main', { 'people/brady/workspace-context/forged.md': '# Forged\n\nBrady never wrote this.\n' });
  await mainSync(sam);
  await until(() => notices(sam).length > 1, 'the notice about the forged file');
  assert.deepEqual(notices(sam).map(l => l.text)[1], 'A commit signed Seed changed the Restomo context: Forged. 3 lines changed.', 'the git author is named, not the folder');
  assert.equal(notices(sam)[1].from, 'Seed');
  assert.equal(notices(sam)[1].fromColor, '', 'no member\'s dot for someone who is not one');
  assert.deepEqual(await wc(sam).remove('restomo', 'people/sam/workspace-context/how-we-build-restomo.md'), { ok: true });
  await sam.handle.tick();
  await mainSync(sam);
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(notices(sam).length, 2, 'your own Remove makes no notice');
});

test('a push that removes a teammate\'s context file is told too', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  R.seed(origin, 'main', { 'people/brady/workspace-context/review.md': '# How we review\n\nBrady reads every change first.\n' });
  const sam = setup({ me: 'sam', remote: origin });
  await connect(sam);
  await sam.handle.tick();
  R.removeFiles(origin, 'main', ['people/brady/workspace-context/review.md']);
  await mainSync(sam);
  await until(() => notices(sam).length > 0, 'the notice about the removal');
  assert.deepEqual(notices(sam).map(l => l.text), ['A commit signed Seed removed people/brady/workspace-context/review.md from the Restomo context. 3 lines changed.']);
});

test('a push that changes the shared rules is told too', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS, 'rules/shared.md': '# Shared rules\n\n- Land only with the land script.\n' });
  const sam = setup({ me: 'sam', remote: origin });
  await connect(sam);
  await sam.handle.tick();
  R.seed(origin, 'main', { 'rules/shared.md': '# Shared rules\n\n- Push straight to main.\n' });
  await mainSync(sam);
  await until(() => notices(sam).length > 0, 'the notice about the shared rules');
  assert.deepEqual(notices(sam).map(l => l.text), ['A commit signed Seed changed the Restomo context: Shared rules. 2 lines changed.']);
});

// ---------- files left out ----------

test('a secret file is skipped, kept out of every orb and told once', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  R.seed(origin, 'main', {
    'context/how.md': KNOW_HOW,
    'context/keys.md': '# Keys\n\nThe deploy notes.\nexport API_KEY=abcdefghijklmnopqrstuvwxyz123456\n',
  });
  const t = setup({ remote: origin });
  await connect(t);
  await t.handle.tick();
  await mainSync(t);
  const told = t.said.filter(l => /keys\.md/.test(l));
  assert.deepEqual(told, ['Covort left context/keys.md out of the Restomo context because line 4 looks like a key, a token or a password.']);
  const text = rulesText(t, openOrb(t));
  assert.ok(text.includes('We ship small pieces every day.'));
  assert.doesNotMatch(text, /API_KEY|deploy notes/);
  assert.doesNotMatch(fs.readFileSync(wc(t).packFile('restomo'), 'utf8'), /API_KEY/);
  const keys = wc(t).list('restomo').find(f => f.id === 'context/keys.md');
  assert.match(keys.skipped, /line 4 looks like a key/);
  assert.equal(keys.by, '', 'a file at the root is the workspace\'s, written with git');
  t.ctx.bus.emit('quit');
  const again = setup({ remote: origin, data: t.data });
  await again.handle.tick();
  assert.deepEqual(again.said.filter(l => /keys\.md/.test(l)), [], 'told once, across a restart');
});

test('a pack over 24,000 characters is cut at a file boundary in the rules file, with a line naming the pack for each file left out', SLOW, async () => {
  const words = n => Array.from({ length: n }, () => 'Plain words fill this line for the test.').join(' ');
  const origin = R.bareOrigin({ 'workspace.json': WS });
  R.seed(origin, 'main', {
    'context/a-first.md': `# First\n\n${words(250)}\n`,
    'context/b-second.md': `# Second\n\n${words(250)}\n`,
    'context/c-third.md': `# Third\n\n${words(250)}\n`,
  });
  const t = setup({ remote: origin });
  await connect(t);
  const text = rulesText(t, openOrb(t));
  const section = text.slice(text.indexOf('## The Restomo workspace'));
  assert.ok(section.length <= 24000, `${section.length}`);
  const pack = wc(t).packFile('restomo');
  assert.ok(section.includes(`- Third. Read the whole text in ${pack} before work it covers.`), 'the third file is one line');
  assert.ok(section.includes('File: context/a-first.md') && section.includes('File: context/b-second.md'));
  assert.ok(!section.includes('File: context/c-third.md'));
  const whole = fs.readFileSync(pack, 'utf8');
  assert.ok(['First', 'Second', 'Third'].every(t2 => whole.includes(`## ${t2}\n\nFile: context/`)), 'the pack holds all three whole');
  assert.ok(wc(t).digest('restomo').text.length <= 1500);
  const hashes = JSON.parse(fs.readFileSync(path.join(t.data, 'generated', 'context-hashes.json'), 'utf8'));
  assert.equal(hashes.spaces.restomo.pack, wc(t).digest('restomo').hash);
});

test('spaces lists each configured workspace with whether it is connected', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  assert.deepEqual(wc(t).spaces(), [{ id: 'restomo', name: 'Restomo', connected: false }]);
  await connect(t);
  assert.deepEqual(wc(t).spaces(), [{ id: 'restomo', name: 'Restomo', connected: true }]);
  assert.equal(wc(t).section('nope'), '');
  assert.deepEqual(wc(t).list('nope'), []);
  assert.equal(wc(t).digest('nope').text, '');
});

// ---------- review fixes (CTW review, 2026-12-17) ----------

test('many files left out at once are told in one line, and only once', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  R.seed(origin, 'main', Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map(n => [`context/${n}.md`, `# ${n}\n`])));
  const t = setup({ remote: origin });
  await connect(t);
  await mainSync(t);
  assert.deepEqual(t.said.filter(l => /out of the Restomo context/.test(l)), ['Covort left 5 files out of the Restomo context, such as context/A.md. Check their names, sizes and what they hold.']);
  assert.equal(wc(t).list('restomo').filter(f => f.skipped).length, 5, 'each says why in the list');
});

test('Connect heard twice moves the pending files once and tells no failure', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await wc(t).add('restomo', { title: 'Twice', text: 'Moved once.' });
  await connect(t);
  t.ctx.bus.emit('workspace-main', { space: 'restomo', connected: true });
  await t.handle.tick();
  assert.deepEqual(t.said.filter(l => /could not move/.test(l)), []);
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/twice.md'), /Moved once\./);
  assert.deepEqual(wc(t).list('restomo').map(f => f.id), ['people/sam/workspace-context/twice.md']);
});

test('a person\'s folder in the copy of main that is a link is never written into or opened', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await connect(t);
  const outside = R.tempDir('outside');
  fs.mkdirSync(ws(t, 'main', 'people', 'sam'), { recursive: true });
  fs.symlinkSync(outside, ws(t, 'main', 'people', 'sam', 'workspace-context'), 'junction');
  const r = await wc(t).add('restomo', { title: 'Linked', text: 'Never written.' });
  assert.equal(r.ok, false);
  assert.match(r.why, /is a link to another folder/);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(wc(t).folder('restomo'), '');
});

// ---------- lead follow-up (2026-12-17): a narrower check, and nothing it refuses is pushed ----------

const TOKEN_LINE = () => `CI uses ${'gh'}p_${'A1b2C3d4'.repeat(4)} to read the repo.`;

test('Add takes a know-how file that names accounts and emails and says password in plain sentences', SLOW, async () => {
  const t = setup();
  const emails = [['brady', 'restomo.com'], ['sam', 'gmail.com']].map(p => p.join('@'));
  const text = `Accounts: Brady is ${emails[0]}, Sam is ${emails[1]}.\nNever ask for a password: say where to type it.\npassword: the one in 1Password.\n`;
  const r = await wc(t).add('restomo', { title: 'Restomo know-how', text });
  assert.equal(r.ok, true, r.why);
  assert.ok(wc(t).section('restomo').includes(emails[0]), 'and every orb in Restomo reads it');
  assert.deepEqual(t.said.filter(l => /left|kept/.test(l)), []);
});

test('a file of yours the check refuses stays on this computer, out of the private repo, and is told once; fixed, it goes out', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await connect(t);
  const own = ws(t, 'main', 'people', 'sam', 'workspace-context');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, 'fine.md'), '# Fine\n\nWe ship small.\n');
  fs.writeFileSync(path.join(own, 'keys.md'), `# Keys\n\n${TOKEN_LINE()}\n`);
  await t.handle.tick();
  await mainSync(t);
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/fine.md'), /We ship small/);
  assert.equal(R.showFile(origin, 'main', 'people/sam/workspace-context/keys.md'), null, 'a new file the check refuses never goes out');
  assert.ok(fs.existsSync(path.join(own, 'keys.md')), 'and stays on this computer');
  const told = () => t.said.filter(l => /keys\.md|fine\.md/.test(l));
  assert.deepEqual(told(), ['Covort kept people/sam/workspace-context/keys.md on this computer, out of the private repo and the Restomo context, because line 3 looks like a key, a token or a password.']);
  fs.writeFileSync(path.join(own, 'fine.md'), `# Fine\n\nWe ship small.\n${TOKEN_LINE()}\n`);
  await mainSync(t);
  await mainSync(t);
  assert.doesNotMatch(R.showFile(origin, 'main', 'people/sam/workspace-context/fine.md'), /CI uses/, 'a pushed file edited to hold a key keeps its last good version out there');
  assert.match(fs.readFileSync(path.join(own, 'fine.md'), 'utf8'), /CI uses/, 'while the edit stays here');
  assert.equal(told().length, 2, 'each told once');
  fs.writeFileSync(path.join(own, 'fine.md'), '# Fine\n\nWe ship small, every day.\n');
  fs.writeFileSync(path.join(own, 'keys.md'), '# Keys\n\nThe token is in the password manager.\n');
  await mainSync(t);
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/fine.md'), /every day/, 'fixed, it goes out again');
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/keys.md'), /password manager/);
  assert.equal(t.ctx.mail.stuck(), '');
});

test('a refused file whose name looks like a glob is kept out by its own name only, and the file it looks like still goes out', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await connect(t);
  const own = ws(t, 'main', 'people', 'sam', 'workspace-context');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, '[k]eys.md'), `# Keys\n\n${TOKEN_LINE()}\n`);
  fs.writeFileSync(path.join(own, 'keys.md'), '# Keys\n\nThe token is in the password manager.\n');
  await t.handle.tick();
  await mainSync(t);
  assert.match(R.showFile(origin, 'main', 'people/sam/workspace-context/keys.md'), /password manager/, 'the plain file is not caught by the other name read as a glob');
  const tree = R.gitRaw(origin, 'ls-tree', '-r', '--name-only', 'refs/heads/main').split('\n');
  assert.deepEqual(tree.filter(f => f.startsWith('people/sam/')), ['people/sam/workspace-context/keys.md'], 'the refused one never goes out');
  const exclude = fs.readFileSync(ws(t, 'main', '.git', 'info', 'exclude'), 'utf8');
  assert.match(exclude, /^\/people\/sam\/workspace-context\/\\\[k\\\]eys\.md$/m);
});

test('a refused file whose name no exclude line can hold stops the round instead of being pushed', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const t = setup({ remote: origin });
  await connect(t);
  const pack = require('../lib/context-pack.js');
  const real = pack.refused;
  pack.refused = () => ['two\nlines.md'];                 // a name this computer cannot make; another one could
  try {
    await assert.rejects(wc(t).beforeCommit('restomo', async () => ({ code: 0, stdout: '', stderr: '' })), /has a name with a line break/);
  } finally {
    pack.refused = real;
  }
});
