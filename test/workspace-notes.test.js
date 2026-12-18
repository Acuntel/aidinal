'use strict';
// lib/workspace.js and lib/notes.js: workspace.json on the private repo's main branch is changed only through a pull,
// an edit, a commit and a push, and a change that crosses a teammate's stops with a notice; the gate a person's orbs
// ship by and the commands that count as checks come from it; each person writes only their own notes, one file per
// note in the documented format, with MEMORY.md as the index. Real git runs on temp bare repos
// (test/fixtures/git-sync/repos.js); nothing goes on the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('./fixtures/git-sync/repos.js');
const gitSync = require('../lib/git-sync.js');
const workspace = require('../lib/workspace.js');
const notes = require('../lib/notes.js');

const SLOW = { timeout: 300000 };
const MEMBERS = [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'brady', name: 'Brady', color: '#e3a6ff' }];
const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'workspace', 'workspace.json'), 'utf8');
// The documented workspace.json (formats.md), with the checks gate.
const WS = Object.freeze(JSON.parse(FIXTURE));
const WHEN = Date.parse('2026-12-08T09:00:00.000Z');

async function mainClone(originDir, me, calls = []) {
  const dir = path.join(R.tempDir(`main-${me}`), 'main');
  const git = R.recordingGit(calls);
  const made = await gitSync.clone({ remote: originDir, dir, git, branch: 'main' });
  assert.equal(made.ok, true, made.why);
  return { dir, git, me, calls };
}
const onOrigin = originDir => JSON.parse(R.showFile(originDir, 'main', 'workspace.json'));
const local = c => JSON.parse(fs.readFileSync(path.join(c.dir, 'workspace.json'), 'utf8'));

// ---------- workspace.json ----------

test('validate takes the documented workspace.json, keeps keys it does not know, and names what is wrong', () => {
  assert.deepEqual(WS.members, MEMBERS);
  assert.equal(`${JSON.stringify(workspace.validate(WS).workspace, null, 2)}\n`, FIXTURE.replace(/\r\n/g, '\n'), 'the fixture is the file exactly as Covort writes it');
  const good = workspace.validate({ ...WS, later: { kept: true } });
  assert.equal(good.ok, true, good.problems.join(' '));
  assert.deepEqual(good.workspace.later, { kept: true });
  const cases = [
    [{ ...WS, v: 2 }, /version 1/],
    [{ ...WS, id: 'Restomo!' }, /id/],
    [{ ...WS, members: [] }, /members/],
    [{ ...WS, members: [...MEMBERS, { id: 'pat', name: 'Pat', color: 'blue' }] }, /color/],
    [{ ...WS, shipping: { gate: 'yolo' } }, /checks, ask or owner/],
    [{ ...WS, ownerRules: { sam: 'never' } }, /own rule/],
    [{ ...WS, projects: [{ id: 'restomo', remotes: [], checks: ['npm test\nrm -rf /'], selfChecking: [] }] }, /command/],
    [{ ...WS, sync: { branch: '-x' } }, /branch/],
  ];
  for (const [raw, why] of cases) {
    const r = workspace.validate(raw);
    assert.equal(r.ok, false);
    assert.match(r.problems.join(' '), why);
  }
  assert.equal(workspace.validate(null).ok, false);
});

test('gateFor resolves the owner rule, and checksFor lists the check and self-checking commands', () => {
  assert.equal(workspace.gateFor(WS, 'sam'), 'checks');
  assert.equal(workspace.gateFor({ ...WS, shipping: { gate: 'ask' } }, 'sam'), 'ask');
  const owner = { ...WS, shipping: { gate: 'owner' } };
  assert.deepEqual(['sam', 'brady', 'pat'].map(p => workspace.gateFor(owner, p)), ['checks', 'ask', 'ask'], 'no rule of your own asks');
  assert.equal(workspace.gateFor(null, 'sam'), 'ask');
  assert.equal(workspace.gateFor({ ...WS, shipping: { gate: 'yolo' } }, 'sam'), 'ask');
  assert.equal(workspace.gateFor({ ...WS, ownerRules: { sam: 'ask' } }, 'sam'), 'ask', 'your own ask wins over the checks gate');
  assert.equal(workspace.gateFor({ ...WS, shipping: { gate: 'ask' }, ownerRules: { sam: 'checks' } }, 'sam'), 'ask', 'your own checks never loosens an ask gate');
  assert.equal(workspace.gateFor({ ...WS, ownerRules: { sam: 'checks' } }, 'sam', 'ask'), 'ask', 'the rule kept on this computer holds whatever workspace.json says');
  assert.equal(workspace.gateFor({ ...WS, shipping: { gate: 'owner' }, ownerRules: { sam: 'ask' } }, 'sam', 'checks'), 'ask', 'any ask of your own wins');
  assert.deepEqual(workspace.checksFor(WS, 'restomo'), { checks: ['npm test'], selfChecking: ['npm run land'] });
  const two = { ...WS, projects: [...WS.projects, { id: 'stolenmule', remotes: ['github.com/example/stolen-mule'], checks: ['npm test', 'npm run lint'], selfChecking: [] }] };
  assert.deepEqual(workspace.checksFor(two, 'stolen-mule'), { checks: ['npm test', 'npm run lint'], selfChecking: [] }, 'a project is found by its remote too');
  assert.deepEqual(workspace.checksFor(null), { checks: [], selfChecking: [] });
});

test('with no project found, one project gives its lists and two give none, so one project\'s commands never count in another\'s repo', () => {
  assert.deepEqual(workspace.checksFor(WS, ''), { checks: ['npm test'], selfChecking: ['npm run land'] }, 'the only project');
  const two = { ...WS, projects: [...WS.projects, { id: 'stolenmule', remotes: ['github.com/example/stolen-mule'], checks: ['npm run lint'], selfChecking: ['npm run ship'] }] };
  assert.deepEqual(workspace.checksFor(two, ''), { checks: [], selfChecking: [] }, 'which of two is not known, so the orb asks');
  assert.deepEqual(workspace.checksFor(two, 'another-repo'), { checks: [], selfChecking: [] }, 'a repo that is no project of the workspace');
  assert.deepEqual(workspace.checksFor(two, 'restomo'), { checks: ['npm test'], selfChecking: ['npm run land'] });
});

test('the ship gate is checks when workspace.json names none, as the spec says, and a shipping group without a gate is not refused', () => {
  const { shipping, ...none } = WS;
  assert.equal(shipping.gate, 'checks');
  for (const raw of [none, { ...WS, shipping: {} }, { ...WS, shipping: { note: 'kept' } }]) {
    const r = workspace.validate(raw);
    assert.equal(r.ok, true, r.problems.join(' '));
    assert.equal(r.workspace.shipping.gate, 'checks');
    assert.equal(workspace.gateFor(r.workspace, 'pat'), 'checks');
    assert.equal(workspace.gateFor(r.workspace, 'brady'), 'ask', 'Brady\'s own rule is ask, which any gate keeps (security review M4)');
  }
  assert.equal(workspace.validate({ ...WS, shipping: { note: 'kept' } }).workspace.shipping.note, 'kept');
  assert.equal(workspace.validate({ ...WS, shipping: { gate: '' } }).ok, false, 'a gate that is there must be one of the three');
});

test('the ship sentence says what each gate means, in plain words with the commands', () => {
  const checks = workspace.shipRule({ gate: 'checks', owner: 'Sam', name: 'Restomo', checks: ['npm test'], selfChecking: ['npm run land'] });
  assert.match(checks, /^In Restomo, a change may reach production without asking only after its checks pass on that exact commit: `npm test`\./);
  assert.match(checks, /`npm run land` checks itself\./);
  assert.match(checks, /Anything else waits for Sam's Yes\./);
  const ask = workspace.shipRule({ gate: 'ask', owner: 'Sam', name: 'Restomo', checks: ['npm test'], selfChecking: [] });
  assert.match(ask, /^In Restomo, nothing reaches production without Sam's Yes on that specific change\./);
  assert.doesNotMatch(`${checks} ${ask}`, /—|!/, 'no em dash and no exclamation mark');
});

test('rules gives the shared rules cut at the cap on a line boundary, and nothing when there are none', () => {
  const dir = R.tempDir('rules');
  assert.equal(workspace.rules(dir), '');
  const lines = Array.from({ length: 300 }, (_, i) => `- Rule ${i}: ask the owner before anything ships.`);
  R.writeFiles(dir, { 'rules/shared.md': `﻿# Shared rules\n\n${lines.join('\n')}\n` });
  const text = workspace.rules(dir, 6000);
  assert.ok(text.length <= 6000 && text.length > 5900, `${text.length} characters`);
  assert.ok(text.startsWith('# Shared rules') && text.endsWith('ships.'), 'whole lines only');
  assert.equal(workspace.readWorkspace(dir).ok, false, 'no workspace.json yet');
});

test('workspace.change pulls, edits, commits and pushes, after a teammate\'s change it had not seen', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS, 'rules/shared.md': '# Shared rules\n' });
  const sam = await mainClone(origin, 'sam');
  const brady = await mainClone(origin, 'brady');
  const b = await workspace.change(brady.dir, ws => ({ ...ws, ownerRules: { ...ws.ownerRules, brady: 'checks' } }), 'brady', brady.git, { now: () => WHEN });
  assert.equal(b.ok, true, b.why);
  const notices = [];
  const s = await workspace.change(sam.dir, ws => ({ ...ws, shipping: { gate: 'owner' } }), 'sam', sam.git, { now: () => WHEN + 1000, notice: line => notices.push(line) });
  assert.equal(s.ok, true, s.why);
  const now = onOrigin(origin);
  assert.deepEqual([now.shipping.gate, now.ownerRules.brady, now.updatedBy, now.updatedAt], ['owner', 'checks', 'sam', WHEN + 1000], 'Brady\'s change was pulled before Sam\'s edit');
  assert.deepEqual(local(sam), now);
  assert.deepEqual(notices, []);
  assert.equal(workspace.readWorkspace(sam.dir).workspace.shipping.gate, 'owner');
  const same = await workspace.change(sam.dir, ws => ws, 'sam', sam.git, { now: () => WHEN + 2000 });
  assert.deepEqual([same.ok, same.unchanged], [true, true], 'no change, no commit');
  const refused = await workspace.change(sam.dir, ws => ({ ...ws, shipping: { gate: 'yolo' } }), 'sam', sam.git);
  assert.equal(refused.ok, false);
  assert.match(refused.why, /checks, ask or owner/);
  assert.equal(onOrigin(origin).shipping.gate, 'owner', 'nothing that is not valid is pushed');
  assert.ok(sam.calls.every(c => !c.args.some(a => a.startsWith('--force') || a === '--hard' || /^\+/.test(a))));
});

test('a change that crosses a teammate\'s leaves the file as the teammate left it and adds a notice', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const sam = await mainClone(origin, 'sam');
  const brady = await mainClone(origin, 'brady');
  let raced = false;
  const racing = async (args, o) => {
    const verb = args[args.findIndex((a, i) => a !== '-c' && args[i - 1] !== '-c')];
    if (!raced && verb === 'push') {
      raced = true;
      const r = await workspace.change(brady.dir, ws => ({ ...ws, shipping: { gate: 'ask' } }), 'brady', brady.git, { now: () => WHEN });
      assert.equal(r.ok, true);
    }
    return sam.git(args, o);
  };
  const notices = [];
  const r = await workspace.change(sam.dir, ws => ({ ...ws, shipping: { gate: 'owner' } }), 'sam', racing, { now: () => WHEN + 5, notice: line => notices.push(line) });
  assert.deepEqual([r.ok, r.conflict], [false, true]);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^Someone else changed the Restomo settings at the same time, so your change was not saved\./);
  assert.equal(onOrigin(origin).shipping.gate, 'ask', 'Brady\'s change stands');
  assert.equal(local(sam).shipping.gate, 'ask', 'the file is as Brady left it, untouched by Sam\'s change');
  assert.equal(R.gitRaw(sam.dir, 'status', '--porcelain'), '');
  assert.equal(R.gitRaw(sam.dir, 'rev-list', '--count', 'refs/remotes/origin/main..HEAD'), '0', 'Sam\'s commit is gone');
});

test('a change that crosses a teammate\'s note is put on top of it and pushed', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': WS });
  const sam = await mainClone(origin, 'sam');
  let raced = false;
  const racing = async (args, o) => {
    if (!raced && args.includes('push')) {
      raced = true;
      R.seed(origin, 'main', { 'people/brady/notes/MEMORY.md': '- [Brady](user-brady.md) - who Brady is.\n' });
    }
    return sam.git(args, o);
  };
  const r = await workspace.change(sam.dir, ws => ({ ...ws, inject: { maxChars: 1200 } }), 'sam', racing, { now: () => WHEN });
  assert.equal(r.ok, true, r.why);
  assert.equal(onOrigin(origin).inject.maxChars, 1200);
  assert.ok(R.showFile(origin, 'main', 'people/brady/notes/MEMORY.md'), 'Brady\'s note stays');
});

// ---------- notes ----------

const NOTE = Object.freeze({
  type: 'feedback', slug: 'short-replies', title: 'Short replies', description: 'Replies stay short and plain; the reason and the rule are in the body.',
  body: 'Keep replies to a few plain sentences unless the person asks for more.', why: 'a long reply hides the one line that matters.',
  howToApply: 'lead with the answer, then stop.', related: ['user-pat'], session: '00000000-0000-4000-8000-000000000001', hook: 'keep replies to a few plain sentences.',
});
const DOCUMENTED = [
  '---', 'name: feedback-short-replies', 'description: "Replies stay short and plain; the reason and the rule are in the body."', 'metadata:', '  node_type: memory',
  '  type: feedback', '  originSessionId: 00000000-0000-4000-8000-000000000001', '  modified: 2026-12-08T09:00:00.000Z', '---', '',
  'Keep replies to a few plain sentences unless the person asks for more.', '', '**Why:** a long reply hides the one line that matters.',
  '**How to apply:** lead with the answer, then stop.', '', 'Related: [[user-pat]]', '',
].join('\n');

test('notes.write makes people/<me>/notes/<type>-<slug>.md in the documented format and updates MEMORY.md', () => {
  const dir = R.tempDir('notes');
  const r = notes.write(dir, 'sam', NOTE, WHEN);
  assert.deepEqual(r, { file: 'people/sam/notes/feedback-short-replies.md', name: 'feedback-short-replies' });
  const file = path.join(dir, 'people', 'sam', 'notes', 'feedback-short-replies.md');
  assert.equal(fs.readFileSync(file, 'utf8'), DOCUMENTED, 'exactly the example in docs/notes-format.md');
  const index = () => fs.readFileSync(path.join(dir, 'people', 'sam', 'notes', 'MEMORY.md'), 'utf8');
  assert.equal(index(), '- [Short replies](feedback-short-replies.md) - keep replies to a few plain sentences.\n');
  notes.write(dir, 'sam', { type: 'user', slug: 'sam', title: 'Sam', description: 'Who Sam is and what he works on.', body: 'Sam builds Restomo with Brady.' }, WHEN);
  notes.write(dir, 'sam', { ...NOTE, hook: 'a few plain sentences, the answer first.' }, WHEN + 1000);
  assert.equal(index(), '- [Short replies](feedback-short-replies.md) - a few plain sentences, the answer first.\n- [Sam](user-sam.md) - Who Sam is and what he works on.\n', 'a note written again keeps its one line');
  const checked = notes.validate(fs.readFileSync(file, 'utf8'));
  assert.equal(checked.ok, true, checked.problems.join(' '));
  assert.deepEqual([checked.note.name, checked.note.type, checked.note.modified], ['feedback-short-replies', 'feedback', '2026-12-08T09:00:01.000Z']);
  const read = notes.read(dir, 'sam', 'feedback-short-replies.md');
  assert.equal(read.ok, true);
  assert.match(read.note.body, /^Keep replies/);
});

test('notes.write refuses another person\'s folder, a path out of the folder, an unknown type and a key', () => {
  const dir = R.tempDir('notes-refused');
  const key = `s${'k'}-ant-${'a1B2'.repeat(10)}`;
  const refused = [
    ['Sam', NOTE, /person id/], ['../brady', NOTE, /person id/], ['sam', { ...NOTE, slug: '../../mailbox/brady/status' }, /slug/],
    ['sam', { ...NOTE, slug: 'Short-Replies' }, /slug/], ['sam', { ...NOTE, type: 'secret' }, /user, feedback, project or reference/],
    ['sam', { ...NOTE, body: `Use ${key} for the shop.` }, /key or password/], ['sam', { ...NOTE, description: 'Two\nlines.' }, /description/],
    ['sam', { ...NOTE, why: '', body: 'Keep replies short.' }, /Why and How to apply/], ['sam', { ...NOTE, body: '' }, /body/],
  ];
  for (const [me, note, why] of refused) assert.throws(() => notes.write(dir, me, note, WHEN), why, JSON.stringify(note).slice(0, 80));
  assert.equal(fs.existsSync(path.join(dir, 'people')), false, 'nothing was written');
  assert.equal(notes.read(dir, 'brady', '../sam/notes/x.md').ok, false);
  assert.equal(notes.read(dir, 'Brady', 'user-brady.md').ok, false);
});

test('notes.list reads everyone\'s notes, Brady\'s moved context folder too, and leaves out what is not a note', () => {
  const dir = R.tempDir('notes-list');
  notes.write(dir, 'sam', NOTE, WHEN);
  R.writeFiles(dir, {
    'people/brady/context/user-brady.md': '---\nname: user-brady\ndescription: "Founder of Restomo; repos, people, hardware"\nmetadata:\n  node_type: memory\n  type: user\n  modified: 2026-11-30T23:26:40.826Z\n---\n\nBrady runs Restomo.\n',
    'people/brady/context/MEMORY.md': '- [Brady](user-brady.md) — founder of Restomo\n',
    'people/brady/notes/feedback-broken.md': 'no front matter\n',
  });
  const all = notes.list(dir);
  assert.deepEqual(all.map(n => [n.person, n.name, n.type]), [['brady', 'user-brady', 'user'], ['sam', 'feedback-short-replies', 'feedback']]);
  assert.equal(all[0].file, 'people/brady/context/user-brady.md');
  assert.equal(all[0].description, 'Founder of Restomo; repos, people, hardware');
});
