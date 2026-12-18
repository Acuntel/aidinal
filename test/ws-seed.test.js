'use strict';
// lib/ws-seed.js: the files a new Covort repo starts with, the code repos as workspace.json projects, and the seed that
// puts only the missing files on main with the person's own git, never forced. Remotes are temp bare repos
// (test/fixtures/git-sync/repos.js) and git reads no settings of this computer's: nothing goes on the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('./fixtures/git-sync/repos.js');
const seedLib = require('../lib/ws-seed.js');
const guide = require('../lib/join-guide.js');
const workspace = require('../lib/workspace.js');

const SLOW = { timeout: 300000 };
const ME = Object.freeze({ id: 'pat', name: 'Pat', color: '#8ccbff', login: 'pat-dev' });
const BASE = Object.freeze({
  id: 'restomo', name: 'Restomo', me: ME, repos: ['example-org/restomo', 'example-org/restomo-ios'],
  covort: { repo: 'example-org/restomo-covort', branch: 'main', commit: 'bc231e9' }, inviter: 'Pat', at: 1765000000000,
});

const README = `# Restomo in Covort

This private repo is how Covort shares Restomo between the people in it. It holds no code: the code repos are listed in workspace.json under projects.

- workspace.json: who is in the workspace, its code repos and its ship gate. Change it from Covort's Settings.
- context/: how Restomo builds, read by every Restomo orb. Add .md or .txt files with git.
- rules/shared.md: the rules every Restomo orb reads.
- people/<id>/: each person's notes and own context files, written only by their own Covort.
- claude/: the team's Claude Code agents, skills and rules, which Covort's join guide offers a new person, adding only those they say yes to.
- JOIN.md: how a new person joins, for people to read. Their Claude Code follows Covort's own join guide, never this file.
- The mailbox branch: each computer's status and messages, written by Covort.
`;
const CLAUDE_README = `# The team's Claude Code files

Put what everyone in Restomo should have here: agents in agents/<name>.md, skills in skills/<name>/, rules in rules/<name>.md. Covort's join guide lists them for a new person, marks any that run code, and copies only those they say yes to, never over a file they already have. Hooks and settings are never copied. Rules only for Restomo work belong in context/ instead, where only Restomo orbs read them.
`;

// Any form of force: --force, -f, --force-with-lease, a +refspec, or a hard reset.
const forced = args => args.some(a => a === '-f' || a.startsWith('--force') || a === '--hard' || /^\+/.test(a) || /:\+/.test(a));
function verbOf(args) {
  let i = 0;
  while (args[i] === '-c') i += 2;
  return args[i];
}
const seedDir = id => path.join(R.tempDir('data'), 'workspaces', `.seed-${id}`);

/** Covort's git runner on the test environment, recording calls, with before(args) run ahead of each call. */
function gitWith(calls, before = null) {
  const git = R.recordingGit(calls, { present: true });
  return async (args, o) => {
    if (before) await before(args, o);
    return git(args, o);
  };
}

// ---------- the files ----------

test('filesFor gives workspace.json, README.md, JOIN.md and claude/README.md, word for word', () => {
  const files = seedLib.filesFor(BASE);
  assert.deepEqual(Object.keys(files).sort(), ['JOIN.md', 'README.md', 'claude/README.md', 'workspace.json']);
  assert.equal(files['README.md'], README);
  assert.equal(files['claude/README.md'], CLAUDE_README);
  assert.equal(files['JOIN.md'], guide.renderJoin({ name: 'Restomo', repo: 'example-org/restomo-covort', inviter: 'Pat', branch: 'main', commit: 'bc231e9' }));
  const ws = JSON.parse(files['workspace.json']);
  assert.deepEqual(ws, {
    v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'pat', name: 'Pat', color: '#8ccbff', github: 'pat-dev' }], shipping: { gate: 'checks' },
    projects: [
      { id: 'restomo', remotes: ['github.com/example-org/restomo'], checks: [], selfChecking: [] },
      { id: 'restomo-ios', remotes: ['github.com/example-org/restomo-ios'], checks: [], selfChecking: [] },
    ],
    sync: { branch: 'mailbox' }, inject: { maxChars: 1500 }, invites: [], updatedBy: 'pat', updatedAt: 1765000000000,
  });
  assert.equal(workspace.validate(ws).ok, true);
  assert.ok(files['workspace.json'].endsWith('}\n'));
  for (const text of Object.values(files)) assert.doesNotMatch(text.split('\n').slice(1).join('\n'), /[\u2014!]/);
  assert.ok(Object.isFrozen(files));
});

test('filesFor writes ordinary names in their plain words, and never stops on them', () => {
  const files = seedLib.filesFor({ ...BASE, name: 'R&D #1', me: { ...ME, name: 'Sam!' }, inviter: undefined });
  assert.equal(JSON.parse(files['workspace.json']).name, 'R&D #1', 'workspace.json keeps the name as typed');
  assert.equal(JSON.parse(files['workspace.json']).members[0].name, 'Sam!');
  assert.match(files['JOIN.md'], /^Sam invited you to R&D 1\./m);
  assert.match(files['README.md'], /^# R&D 1 in Covort$/m);
  const bare = seedLib.filesFor({ ...BASE, name: '!!!', me: { ...ME, name: '!!!' }, inviter: undefined });
  assert.match(bare['JOIN.md'], /^pat-dev invited you to restomo\./m, 'with no plain words left, the login and the id');
});

test('filesFor takes the inviter from me when none is named, and refuses fields that are not checked ones', () => {
  const files = seedLib.filesFor({ ...BASE, inviter: undefined, covort: { repo: 'example-org/restomo-covort' } });
  assert.match(files['JOIN.md'], /^Pat invited you to Restomo\./m);
  assert.match(files['JOIN.md'], /to the newest main\./);
  const bad = [
    { id: 'Restomo' }, { id: '.seed' }, { name: '' }, { name: 'a\nb' }, { me: { ...ME, id: 'Pat' } }, { me: { ...ME, color: 'blue' } }, { me: { ...ME, login: '-x' } },
    { me: { ...ME, name: '' } }, { me: null }, { covort: { repo: 'example-org/restomo' } }, { covort: null }, { repos: Array.from({ length: 11 }, (_, i) => `example-org/r${i}`) },
  ];
  for (const over of bad) assert.throws(() => seedLib.filesFor({ ...BASE, ...over }), Error, JSON.stringify(over));
  assert.throws(() => seedLib.filesFor(null), Error);
});

// ---------- projects ----------

test('projectsFor makes one project per code repo, keeps the checks of one still listed, drops GitHub ones no longer listed', () => {
  const current = [
    { id: 'restomo', remotes: ['github.com/Example-Org/Restomo'], checks: ['npm test'], selfChecking: ['npm run land'], note: 'kept' },
    { id: 'old', remotes: ['https://github.com/example-org/old.git'], checks: ['make'], selfChecking: [] },
    { id: 'local', remotes: ['C:\\code\\local'], checks: ['npm test'], selfChecking: [] },
    { id: 'plain', remotes: [], checks: [], selfChecking: [] },
  ];
  const got = seedLib.projectsFor(['example-org/restomo', 'github.com/example-org/Restomo_Site', 'https://github.com/example-org/restomo-data.git', 'nonsense', 'example-org/restomo'], current);
  assert.deepEqual(got, [
    { id: 'restomo', remotes: ['github.com/Example-Org/Restomo'], checks: ['npm test'], selfChecking: ['npm run land'], note: 'kept' },
    { id: 'restomo-site', remotes: ['github.com/example-org/Restomo_Site'], checks: [], selfChecking: [] },
    { id: 'restomo-data', remotes: ['github.com/example-org/restomo-data'], checks: [], selfChecking: [] },
    { id: 'local', remotes: ['C:\\code\\local'], checks: ['npm test'], selfChecking: [] },
    { id: 'plain', remotes: [], checks: [], selfChecking: [] },
  ]);
  assert.notEqual(got[0], current[0], 'a kept project is a copy');
  assert.notEqual(got[0].checks, current[0].checks, 'with its lists copied too');
  assert.equal(current.length, 4, 'the current list is not changed');
});

test('projectsFor gives each project an id of its own, and at most 10 code repos', () => {
  const clash = seedLib.projectsFor(['example-org/restomo', 'other-org/restomo', 'third-org/Restomo'], [{ id: 'restomo', remotes: ['C:\\x'], checks: [], selfChecking: [] }]);
  assert.deepEqual(clash.map(p => p.id), ['restomo-2', 'restomo-3', 'restomo-4', 'restomo']);
  const long = seedLib.projectsFor([`example-org/${'a'.repeat(60)}`], []);
  assert.equal(long[0].id, 'a'.repeat(40));
  const dots = seedLib.projectsFor(['example-org/..x..', 'example-org/.github'], []);
  assert.deepEqual(dots.map(p => p.id), ['x', 'github']);
  const many = seedLib.projectsFor(Array.from({ length: 14 }, (_, i) => `example-org/r${i}`), []);
  assert.equal(many.length, seedLib.MAX_REPOS);
  assert.deepEqual(seedLib.projectsFor(null, null), []);
  assert.deepEqual(seedLib.projectsFor([], [{ id: 'gone', remotes: ['github.com/a/b'] }]), []);
});

// ---------- the seed on temp bare repos ----------

test('an empty remote gets all four files in one commit by the person, pushed to main, and the folder is removed', SLOW, async () => {
  const origin = R.bareOrigin();
  const calls = [];
  const dir = seedDir('restomo');
  const files = seedLib.filesFor(BASE);
  const r = await seedLib.seed({ remote: origin, dir, git: gitWith(calls), files, author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.deepEqual([...r.added].sort(), ['JOIN.md', 'README.md', 'claude/README.md', 'workspace.json']);
  for (const [rel, text] of Object.entries(files)) assert.equal(R.showFile(origin, 'main', rel), text, rel);
  assert.equal(R.gitRaw(origin, 'log', '-1', '--format=%an <%ae>|%s', 'refs/heads/main'), 'Pat <aidinal@example.com>|Set up Restomo for Covort');
  assert.equal(R.gitRaw(origin, 'rev-list', '--count', 'refs/heads/main'), '1');
  assert.equal(fs.existsSync(dir), false, 'the seed folder is gone');
  assert.ok(calls.every(c => !forced(c.args)), 'nothing is forced');
  assert.ok(calls.some(c => verbOf(c.args) === 'push' && c.args.includes('HEAD:refs/heads/main')));
  const added = calls.find(c => verbOf(c.args) === 'add');
  assert.deepEqual(added.args.slice(added.args.indexOf('--') + 1).sort(), [...r.added].sort(), 'staged by name, never -A');
  const again = await seedLib.seed({ remote: origin, dir, git: gitWith([]), files, author: 'Pat', name: 'Restomo' });
  assert.deepEqual(again, { ok: true, added: [] }, 'pressed again, nothing changes');
  assert.equal(R.gitRaw(origin, 'rev-list', '--count', 'refs/heads/main'), '1');
});

test('a remote with files keeps every one of them and gets only the missing ones', SLOW, async () => {
  const mine = '# Our own readme\n';
  const origin = R.bareOrigin({ 'README.md': mine, 'context/build.md': 'How we build.\n' });
  const before = R.headOf(origin, 'main');
  const dir = seedDir('restomo');
  const r = await seedLib.seed({ remote: origin, dir, git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.deepEqual([...r.added].sort(), ['JOIN.md', 'claude/README.md', 'workspace.json']);
  assert.equal(R.showFile(origin, 'main', 'README.md'), mine, 'nothing is overwritten');
  assert.equal(R.showFile(origin, 'main', 'context/build.md'), 'How we build.\n');
  assert.equal(R.gitRaw(origin, 'rev-parse', 'refs/heads/main^'), before, 'one commit on top of what was there');
  assert.equal(fs.existsSync(dir), false);
});

test('a workspace.json of the same id is kept as it is, and one of another id refuses before anything is pushed', SLOW, async () => {
  const same = { v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }], projects: [], updatedBy: 'sam', updatedAt: 5 };
  const origin = R.bareOrigin({ 'workspace.json': same });
  const kept = R.showFile(origin, 'main', 'workspace.json');
  const r = await seedLib.seed({ remote: origin, dir: seedDir('restomo'), git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.ok(!r.added.includes('workspace.json'));
  assert.equal(R.showFile(origin, 'main', 'workspace.json'), kept);

  const other = R.bareOrigin({ 'workspace.json': { ...same, id: 'field', name: 'Field Ops' } });
  const head = R.headOf(other, 'main');
  const dir = seedDir('restomo');
  const refused = await seedLib.seed({ remote: other, dir, git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(refused.ok, false);
  assert.equal(refused.why, 'That private repo already holds the Field Ops workspace.');
  assert.equal(R.headOf(other, 'main'), head, 'nothing pushed');
  assert.equal(fs.existsSync(dir), false);

  const named = await seedLib.seed({ remote: other, dir, git: gitWith([]), files: { 'README.md': 'x\n' }, id: 'restomo', author: 'Pat', name: 'Restomo', repo: 'example-org/restomo-covort' });
  assert.equal(named.why, 'example-org/restomo-covort already holds the Field Ops workspace.', 'with only README.md the id given is checked, and the repo named');

  const huge = R.bareOrigin({ 'workspace.json': { ...same, pad: 'x'.repeat(300 * 1024) } });
  const tooBig = await seedLib.seed({ remote: huge, dir, git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(tooBig.why, 'That private repo has a workspace.json Covort cannot read, so Covort left it alone.', 'a workspace.json too big to read is not read');
  const broken = R.bareOrigin({ 'workspace.json': '{ not json' });
  const unread = await seedLib.seed({ remote: broken, dir, git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(unread.ok, false);
  assert.equal(unread.why, 'That private repo has a workspace.json Covort cannot read, so Covort left it alone.');
});

test('a push behind once fetches, puts the seed on top and pushes again; behind twice stops with a sentence', SLOW, async () => {
  const origin = R.bareOrigin();
  let pushes = 0;
  const once = async args => {
    if (verbOf(args) === 'push' && pushes++ === 0) R.seed(origin, 'main', { 'people/sam/notes/MEMORY.md': '# Notes\n' });
  };
  const calls = [];
  const r = await seedLib.seed({ remote: origin, dir: seedDir('restomo'), git: gitWith(calls, once), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.equal(R.showFile(origin, 'main', 'people/sam/notes/MEMORY.md'), '# Notes\n', 'the teammate\'s commit stays');
  assert.equal(R.showFile(origin, 'main', 'README.md'), README);
  assert.equal(calls.filter(c => verbOf(c.args) === 'push').length, 2);
  assert.ok(calls.every(c => !forced(c.args)));

  const busy = R.bareOrigin();
  let n = 0;
  const always = async args => {
    if (verbOf(args) === 'push') { n += 1; R.seed(busy, 'main', { [`people/sam/n${n}.md`]: `${n}\n` }); }
  };
  const dir = seedDir('restomo');
  const stopped = await seedLib.seed({ remote: busy, dir, git: gitWith([], always), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(stopped.ok, false);
  assert.equal(stopped.why, 'Someone else changed the private repo of Restomo at the same time, so Covort did not finish setting it up. Try again in a moment.');
  assert.equal(R.showFile(busy, 'main', 'README.md'), null, 'nothing of the seed landed');
  assert.equal(fs.existsSync(dir), false);
});

test('a seed that crosses a teammate adding the same file stops without overwriting theirs', SLOW, async () => {
  const origin = R.bareOrigin();
  let pushes = 0;
  const theirs = '# Their readme\n';
  const once = async args => {
    if (verbOf(args) === 'push' && pushes++ === 0) R.seed(origin, 'main', { 'README.md': theirs });
  };
  const r = await seedLib.seed({ remote: origin, dir: seedDir('restomo'), git: gitWith([], once), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, false);
  assert.match(r.why, /^Someone else changed the private repo of Restomo at the same time/);
  assert.equal(R.showFile(origin, 'main', 'README.md'), theirs);
});

test('JOIN.md of an older Covort version is replaced, one of this version or of the people\'s own is kept', SLOW, async () => {
  const files = seedLib.filesFor(BASE);
  const old = '<!-- covort-join v0 -->\n# Join\n\nOld steps.\n';
  const origin = R.bareOrigin({ 'JOIN.md': old });
  const r = await seedLib.seed({ remote: origin, dir: seedDir('restomo'), git: gitWith([]), files, author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.ok(r.added.includes('JOIN.md'));
  assert.equal(R.showFile(origin, 'main', 'JOIN.md'), files['JOIN.md']);

  const current = guide.renderJoin({ name: 'Restomo', repo: 'example-org/restomo-covort', inviter: 'Sam' });
  const v1 = R.bareOrigin({ 'JOIN.md': current });
  const r1 = await seedLib.seed({ remote: v1, dir: seedDir('restomo'), git: gitWith([]), files, author: 'Pat', name: 'Restomo' });
  assert.ok(!r1.added.includes('JOIN.md'));
  assert.equal(R.showFile(v1, 'main', 'JOIN.md'), current, 'the same version is kept, whoever wrote it');

  const own = R.bareOrigin({ 'JOIN.md': '# How to join us\n' });
  const r2 = await seedLib.seed({ remote: own, dir: seedDir('restomo'), git: gitWith([]), files, author: 'Pat', name: 'Restomo' });
  assert.ok(!r2.added.includes('JOIN.md'));
  assert.equal(R.showFile(own, 'main', 'JOIN.md'), '# How to join us\n');

  const off = R.bareOrigin({ 'JOIN.md': old });
  const r3 = await seedLib.seed({ remote: off, dir: seedDir('restomo'), git: gitWith([]), files, author: 'Pat', name: 'Restomo', replaceJoin: false });
  assert.ok(!r3.added.includes('JOIN.md'));
  assert.equal(R.showFile(off, 'main', 'JOIN.md'), old, 'replaceJoin false keeps it');
});

test('a file where a folder of the seed goes is left alone, and only README.md and JOIN.md may be given', SLOW, async () => {
  const origin = R.bareOrigin({ claude: 'a file, not a folder\n' });
  const r = await seedLib.seed({ remote: origin, dir: seedDir('restomo'), git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.ok(!r.added.includes('claude/README.md'));
  assert.equal(R.showFile(origin, 'main', 'claude'), 'a file, not a folder\n');
  const two = R.bareOrigin();
  const files = seedLib.filesFor(BASE);
  const only = await seedLib.seed({ remote: two, dir: seedDir('restomo'), git: gitWith([]), files: { 'README.md': files['README.md'], 'JOIN.md': files['JOIN.md'] }, id: 'restomo', author: 'Pat', name: 'Restomo' });
  assert.deepEqual([...only.added].sort(), ['JOIN.md', 'README.md']);
  assert.equal(R.showFile(two, 'main', 'workspace.json'), null);
});

test('seed refuses a bad remote, a folder that is not a .seed- folder, file paths outside the repo and a workspace.json that does not check', async () => {
  const origin = R.bareOrigin();
  const git = gitWith([]);
  const files = seedLib.filesFor(BASE);
  const elsewhere = path.join(R.tempDir('data'), 'workspaces', 'restomo');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.writeFileSync(path.join(elsewhere, 'keep.txt'), 'keep');
  const cases = [
    { remote: '--upload-pack=x', dir: seedDir('restomo') }, { remote: `https://user:pass${'@'}github.com/a/b.git`, dir: seedDir('restomo') }, { remote: origin, dir: elsewhere },
    { remote: origin, dir: 'relative/.seed-restomo' }, { remote: origin, dir: seedDir('restomo'), files: { '../escape.md': 'x' } },
    { remote: origin, dir: seedDir('restomo'), files: { '.git/config': 'x' } }, { remote: origin, dir: seedDir('restomo'), files: { 'a/../b.md': 'x' } },
    { remote: origin, dir: seedDir('restomo'), files: { 'C:/x.md': 'x' } }, { remote: origin, dir: seedDir('restomo'), files: { 'README.md': 5 } },
    { remote: origin, dir: seedDir('restomo'), files: {} }, { remote: origin, dir: seedDir('restomo'), files: null },
    { remote: origin, dir: seedDir('restomo'), files: { ...files, 'workspace.json': '{"v":2}' } }, { remote: origin, dir: seedDir('restomo'), git: null },
    { remote: 'https://github.com/example-org/restomo.git', dir: seedDir('restomo') }, { remote: 'github.com/example-org/restomo', repo: 'example-org/restomo-covort', dir: seedDir('restomo') }, { remote: 'github.com/example-org/restomo', dir: seedDir('restomo') },
    { remote: 'https://gitlab.example.com/example-org/ops-covort.git', dir: seedDir('restomo') }, { remote: origin, dir: path.join(R.tempDir('data'), '.seed-restomo') },
    { remote: origin, dir: seedDir('restomo'), files: { 'docs/con.md': 'x' } }, { remote: origin, dir: seedDir('restomo'), files: { NUL: 'x' } },
  ];
  for (const c of cases) {
    const r = await seedLib.seed({ git, files, author: 'Pat', name: 'Restomo', ...c });
    assert.equal(r.ok, false, JSON.stringify(c));
    assert.ok(r.why.length > 10);
  }
  assert.equal(fs.readFileSync(path.join(elsewhere, 'keep.txt'), 'utf8'), 'keep', 'a folder that is not a .seed- folder is never removed');
  assert.equal(R.headOf(origin, 'main'), '', 'nothing pushed');
  assert.deepEqual(await seedLib.seed(), { ok: false, why: 'The seed needs the private repo, a .seed- folder, a git runner and the files.' });
});

test('seed never throws: a git that throws or a remote that cannot be reached is a sentence, and the folder is removed', SLOW, async () => {
  const dir = seedDir('restomo');
  const throwing = async () => { throw new Error('boom'); };
  const r = await seedLib.seed({ remote: R.bareOrigin(), dir, git: throwing, files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r.ok, false);
  assert.match(r.why, /boom|Restomo/);
  assert.equal(fs.existsSync(dir), false);
  const missing = path.join(R.tempDir('nowhere'), 'gone.git');
  const r2 = await seedLib.seed({ remote: missing, dir, git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat', name: 'Restomo' });
  assert.equal(r2.ok, false);
  assert.equal(fs.existsSync(dir), false);
});

test('a leftover .seed- folder from a stopped run is cleared before the seed starts', SLOW, async () => {
  const dir = seedDir('restomo');
  fs.mkdirSync(path.join(dir, 'junk'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'junk', 'x.txt'), 'x');
  const origin = R.bareOrigin();
  const r = await seedLib.seed({ remote: origin, dir, git: gitWith([]), files: seedLib.filesFor(BASE), author: 'Pat <evil>\u0007', name: 'Restomo' });
  assert.equal(r.ok, true, r.why);
  assert.equal(R.gitRaw(origin, 'log', '-1', '--format=%an', 'refs/heads/main'), 'Pat evil', 'the author is cleaned');
  assert.equal(R.showFile(origin, 'main', 'junk/x.txt'), null);
  assert.equal(fs.existsSync(dir), false);
});
