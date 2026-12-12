'use strict';
// lib/touching.js (project and repo-relative paths that match across computers) and lib/orb-name.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const T = require('../lib/touching.js');
const { nameFor, shouldRename, isReply } = require('../lib/orb-name.js');
const { keep } = require('../lib/redact.js');

const DIR = Symbol('dir');
const DRIVE = path.parse(process.cwd()).root;
const SAM = path.join(DRIVE, 'Users', 'pat', 'restomo');
const BRADY = path.join(DRIVE, 'code', 'restomo-wt', 'lane');
const PLAIN = path.join(DRIVE, 'work', 'Notes-Repo');
const LINKED = path.join(DRIVE, 'work', 'restomo-wt', 'p1');
const COMMON = path.join(DRIVE, 'work', 'restomo-main', '.git');
const ORIGIN = '[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/other/fork.git\n[remote "origin"]\n\turl = https://github.com/Restomo/restomo.git\n';

function fakeFs(entries) {
  const norm = p => path.resolve(p).toLowerCase();
  const map = new Map(Object.entries(entries).map(([k, v]) => [norm(k), v]));
  return {
    exists: p => map.has(norm(p)),
    isDir: p => map.get(norm(p)) === DIR,
    readFile: p => { const v = map.get(norm(p)); if (typeof v !== 'string') throw new Error('not a file'); return v; },
  };
}
const deps = fakeFs({
  [path.join(SAM, '.git')]: DIR,
  [path.join(SAM, '.git', 'config')]: ORIGIN,
  [path.join(BRADY, '.git')]: DIR,
  [path.join(BRADY, '.git', 'config')]: '[remote "origin"]\n\turl = git' + '@example.com:Restomo/restomo.git\n',
  [path.join(PLAIN, '.git')]: DIR,
  [path.join(PLAIN, '.git', 'config')]: '[core]\n\tbare = false\n',
  [path.join(LINKED, '.git')]: 'gitdir: ' + path.join(COMMON, 'worktrees', 'p1') + '\n',
  [path.join(COMMON, 'worktrees', 'p1', 'commondir')]: '../..\n',
  [path.join(COMMON, 'config')]: '[remote "origin"]\n\turl = https://github.com/Restomo/restomo\n',
});

test('repoOf gives the project from the remote and the repo-relative path', () => {
  const r = T.repoOf(path.join(SAM, 'apps', 'web', 'pricebook', 'items.ts'), deps);
  assert.equal(r.project, 'restomo');
  assert.equal(r.rel, 'apps/web/pricebook/items.ts');
  assert.equal(r.root, SAM);
});

test('the same file on two computers matches', () => {
  const sam = T.repoOf(path.join(SAM, 'apps', 'web', 'a.ts'), deps);
  const brady = T.repoOf(path.join(BRADY, 'apps', 'web', 'a.ts'), deps);
  assert.deepEqual([sam.project, sam.rel], [brady.project, brady.rel]);
});

test('a linked worktree reads the shared config, a repo without a remote uses its folder name', () => {
  assert.equal(T.repoOf(path.join(LINKED, 'lib', 'x.js'), deps).project, 'restomo');
  const plain = T.repoOf(path.join(PLAIN, 'notes', 'a.md'), deps);
  assert.deepEqual([plain.project, plain.rel], ['notes-repo', 'notes/a.md']);
  assert.equal(T.repoOf(path.join(DRIVE, 'elsewhere', 'b.txt'), deps), null);
  const deep = path.join(SAM, ...Array.from({ length: 70 }, (_, i) => 'd' + i), 'f.txt');
  assert.equal(T.repoOf(deep, deps), null);
  assert.equal(T.repoOf('', deps), null);
  assert.equal(T.repoOf(path.join(SAM, 'x.ts'), { exists: () => true, isDir: () => true, readFile: () => { throw new Error('locked'); } }).project, 'restomo');
});

test('areaOf takes the first two folders of a relative path', () => {
  assert.equal(T.areaOf('apps/web/pricebook/items.ts'), 'apps/web');
  assert.equal(T.areaOf('lib/x.js'), 'lib');
  assert.equal(T.areaOf('README.md'), 'README.md');
  assert.equal(T.areaOf(''), '');
});

test('toTouch keeps the main project, its files and areas, capped', () => {
  const files = [path.join(SAM, 'apps', 'web', 'a.ts'), path.join(PLAIN, 'x.md'), path.join(SAM, 'apps', 'api', 'b.ts'), path.join(SAM, 'apps', 'web', 'a.ts'), path.join(DRIVE, 'tmp', 'z')];
  const t = T.toTouch(files, deps);
  assert.deepEqual(t, { project: 'restomo', areas: ['apps/api', 'apps/web'], files: ['apps/api/b.ts', 'apps/web/a.ts'] });
  const many = Array.from({ length: 50 }, (_, i) => path.join(SAM, 'src', 'f' + i + '.js'));
  assert.equal(T.toTouch(many, deps).files.length, 30);
  assert.equal(T.toTouch(many, deps).files[29], 'src/f49.js');
  assert.deepEqual(T.toTouch([], deps), { project: '', areas: [], files: [] });
  assert.deepEqual(T.toTouch(null, deps), { project: '', areas: [], files: [] });
});

test('mergeTouch adds new files last, keeps the cap and follows a change of project', () => {
  const a = { project: 'restomo', areas: ['apps/web'], files: ['apps/web/a.ts', 'apps/web/b.ts'] };
  const merged = T.mergeTouch(a, { project: 'restomo', areas: ['lib'], files: ['APPS/web/a.ts', 'lib/c.js'] }, 3);
  assert.deepEqual(merged.files, ['apps/web/b.ts', 'APPS/web/a.ts', 'lib/c.js']);
  assert.deepEqual(merged.areas, ['APPS/web', 'lib']);
  assert.deepEqual(a.files, ['apps/web/a.ts', 'apps/web/b.ts']);
  assert.deepEqual(T.mergeTouch(a, { project: 'aidinal', files: ['lib/x.js'] }), { project: 'aidinal', areas: ['lib'], files: ['lib/x.js'] });
  assert.deepEqual(T.mergeTouch(undefined, { files: ['x.md'] }), { project: '', areas: ['x.md'], files: ['x.md'] });
  assert.deepEqual(T.mergeTouch(a, null), a);
});

test('nameFor names the orb project then idea, idea from the title then the task', () => {
  assert.equal(nameFor({ project: 'restomo', title: 'Room quantities' }), 'Restomo: room quantities');
  assert.equal(nameFor({ project: 'restomo', title: 'Room quantities', task: 'Something else' }), 'Restomo: room quantities');
  assert.equal(nameFor({ project: 'restomo', task: 'Fix the tax row. Then run the tests.' }), 'Restomo: fix the tax row');
  assert.equal(nameFor({ project: 'restomo', title: 'API keys page' }), 'Restomo: API keys page');
  assert.equal(nameFor({ area: 'apps/price-book', task: 'Import the storm items' }), 'Price book: import the storm items');
  assert.equal(nameFor({ task: 'fix the login bug' }), 'Fix the login bug');
  assert.equal(nameFor({ project: 'restomo' }), 'Restomo');
  assert.equal(nameFor({ model: { name: 'Fable' } }), 'Fable');
  assert.equal(nameFor({ model: 'qwen-coder' }), 'Qwen coder');
  assert.equal(nameFor({}), 'New orb');
  assert.equal(nameFor(), 'New orb');
  assert.equal(nameFor({ project: 'restomo', task: '## Fix the *tax* row.\nAnd more' }), 'Restomo: fix the tax row');
  assert.equal(nameFor({ project: 'restomo', task: keep('## Fix the *tax* row\nand more', 160) }), 'Restomo: fix the tax row and more',
    'the hook gives a prompt on one line, so a line break ends no sentence');
});

test('an orb is named by what its prompt asks, without the reply words it starts with', () => {
  assert.equal(nameFor({ task: keep('Yes, add the storm items to the price book', 160) }), 'Add the storm items to the price book');
  assert.equal(nameFor({ task: keep('Sounds good\nNow add the storm items to the price book', 160) }), 'Add the storm items to the price book');
  assert.equal(nameFor({ project: 'restomo', task: keep('Thanks. Now add the storm items', 160) }), 'Restomo: add the storm items');
  assert.equal(nameFor({ title: 'Yes or no survey' }), 'Yes or no survey', 'a conversation title is named as it is');
});

test('a name is 48 characters or fewer and never ends on a small word', () => {
  const long = nameFor({ project: 'restomo', task: 'Wire the room quantities into the estimate and then update every report that reads them' });
  assert.ok(long.length <= 48, long);
  assert.equal(long, 'Restomo: wire the room quantities');
  assert.ok(!/ (the|a|an|and|of|to|into|for|with|on|in)$/.test(nameFor({ project: 'restomo', task: 'Move the summary of the totals to the top of the page' })));
  assert.ok(nameFor({ project: 'restomo', task: 'x'.repeat(200) }).length <= 48);
  assert.ok(nameFor({ task: 'word '.repeat(100) }).length <= 48);
});

test('shouldRename on a new prompt, a new title or a new project only', () => {
  const prev = { project: 'restomo', title: '', task: 'Fix the tax row' };
  assert.equal(shouldRename(prev, { ...prev, task: 'Add the storm items' }), true);
  assert.equal(shouldRename(prev, { ...prev, title: 'Tax row fixes' }), true);
  assert.equal(shouldRename(prev, { ...prev, project: 'aidinal' }), true);
  assert.equal(shouldRename(prev, { ...prev }), false);
  assert.equal(shouldRename(prev, { ...prev, area: 'apps/web' }), false);
  assert.equal(shouldRename({ ...prev, title: 'Same' }, { ...prev, title: 'Same', task: 'Other task' }), false);
  assert.equal(shouldRename(null, { task: 'Start here' }), true);
  assert.equal(shouldRename(null, {}), false);
});

test('a reply is a prompt whose first sentence proves no new request, has no letters, or is the line typed into an orb brought back', () => {
  for (const reply of ['yes', 'Yes.', '1', '2)', 'Ok, go', '  ', '', '42 / 7 = 6', 'Continue where you left off.', 'continue where you left off', 'Do it. Then run the tests.',
    'Continue the estimates tab layout']) {
    assert.equal(isReply(reply), true, reply);
  }
  for (const work of ['Fix the layout of the estimates tab', 'Add storm items', 'Fix the tax row. Then run the tests.']) {
    assert.equal(isReply(work), false, work);
  }
  assert.equal(isReply(null), true);
});

test('a reply never renames the orb', () => {
  const prev = { project: '', title: '', task: 'Fix the layout of the estimates tab so it matches' };
  for (const task of ['yes', '1', 'Continue where you left off.']) assert.equal(shouldRename(prev, { ...prev, task }), false, task);
  assert.equal(shouldRename(prev, { ...prev, task: 'Add the storm items to the price book' }), true);
  assert.equal(shouldRename({ ...prev, task: '' }, { ...prev, task: 'Room scan totals' }), true, 'an orb\'s first prompt names it, however short, when it says something');
  assert.equal(shouldRename({ ...prev, task: '' }, { ...prev, task: 'ji' }), false, 'one stray word is too vague to name it');
  assert.equal(shouldRename({ ...prev, task: '' }, { ...prev, task: 'Totals' }), false, 'nor is one bare word');
});

const FABLE = { id: 'fable', name: 'Fable' };

test('an orb with nothing to be named from is numbered after its model', () => {
  assert.equal(nameFor({ model: FABLE, number: 1 }), 'Fable 1');
  assert.equal(nameFor({ model: FABLE, number: 2, task: '' }), 'Fable 2');
  for (const task of ['ji', 'hi', 'yes', '/compact', 'Continue where you left off.', 'hey claude', 'fix it']) {
    assert.equal(nameFor({ model: FABLE, number: 3, task }), 'Fable 3', task);
  }
  assert.equal(nameFor({ model: { id: 'qwen27', name: 'Qwen 27B' }, number: 1 }), 'Qwen 27B 1');
  assert.equal(nameFor({ model: FABLE, number: 0 }), 'Fable', 'no number, the model alone as before');
  assert.equal(nameFor({ model: FABLE, number: 1, project: 'restomo', task: 'ji' }), 'Restomo', 'the project is context to name it by');
  assert.equal(nameFor({ model: FABLE, number: 1, title: 'Room quantities', task: 'ji' }), 'Room quantities');
  assert.equal(nameFor({ model: FABLE, number: 1, task: 'wheres the head model' }), 'Wheres the head model');
  assert.equal(nameFor({ model: FABLE, number: 1, task: 'Hi, add the storm items' }), 'Add the storm items', 'a greeting is no part of the name');
});

test('a task too vague to name the orb gives way to the first prompt that names it', () => {
  const base = { project: '', title: '', model: FABLE, number: 1 };
  assert.equal(shouldRename({ ...base, task: 'ji' }, { ...base, task: 'wheres the head model' }), true);
  assert.equal(shouldRename({ ...base, task: 'ji' }, { ...base, task: 'ok' }), false);
  assert.equal(shouldRename({ ...base, task: '' }, { ...base, task: 'ji' }), false, 'a stray word leaves it numbered');
});
