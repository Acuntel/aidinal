'use strict';
// Part of test/hook-run.test.js, which runs these tests where it requires this file: the prompt gate and the write
// gate in the hook (lib/hook-prewrite.js), read from the touching-others.json and go-ahead.json the status part writes.
// A prompt naming, or a write to, a file another orb is touching is blocked with a sentence and kept for Go ahead
// anyway; an overlap gate that cannot read its files never blocks. The hook's copies of lib/overlap.js and
// lib/touching.js must give what the originals give. Kept here so that no test file passes 800 lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers.js');
const gates = require('../../../lib/hook-prewrite.js');
const overlap = require('../../../lib/overlap.js');
const touching = require('../../../lib/touching.js');

const { LONG } = h;
const NOW = Date.UTC(2026, 0, 5, 9, 0, 0);
const MIN = 60 * 1000;
const ORIGIN = 'https://example.com/pat/shop.git';
const mine = (extra = {}) => ({ id: 'pc1_orb1', owner: 'pat', project: 'shop', touching: { project: 'shop', areas: [], files: [] }, ...extra });
const other = (id, extra = {}) => ({ id, name: 'Shop: prices', owner: 'pat', ownerName: 'Pat', state: 'working', step: { n: 2, of: 5 }, done: ['Read the price list.'],
  touching: { project: 'shop', areas: ['src'], files: ['src/prices.md'] }, at: NOW - MIN, ...extra });

// ---------- the hook's copies give what lib/overlap.js and lib/touching.js give ----------
const CASES = [
  { prompt: 'Update src/prices.md with the storm items.', mine: mine(), others: [other('o2')] },
  { prompt: 'Look at SRC\\Prices.md and README.md', mine: mine(), others: [other('o2', { touching: { project: 'Shop', files: ['src/prices.md', 'README.md'] } })] },
  { prompt: 'Change src/', mine: mine(), others: [other('o2'), other('o3', { touching: { project: 'shop', files: ['src/a.md', 'src/b.md', 'src/c.md', 'src/d.md', 'src/e.md'] }, at: NOW - 2 * MIN })] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('o2', { owner: 'brady', ownerName: 'Brady', state: 'question', done: ['One', 'Two.', 'Three', 'Four?'] })] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('o2', { state: 'idle', at: NOW - 31 * MIN }), other('o3', { state: 'done', at: NOW - 29 * MIN })] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('o2')], goAhead: ['o2'] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('o2')], goAhead: new Set(['o2']) },
  { prompt: 'Fix src/prices.md', mine: mine({ project: '', touching: {} }), others: [other('o2')] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('o2', { touching: { project: 'books', files: ['src/prices.md'] } })] },
  { prompt: 'Nothing named here', mine: mine({ touching: { project: 'shop', files: ['src/prices.md'] } }), others: [other('o2', { state: 'keys', step: { n: 9, of: 3 } })] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('o2', { name: 'say "hi" ' + h.MADE_UP_KEY, ownerName: '', owner: 'sam', state: 'failed' })] },
  { prompt: 'Fix src/prices.md', mine: mine(), others: [other('pc1_orb1'), null, 'odd', other('o4', { state: 'done', at: NOW })] },
];
const WRITES = [
  { file: { project: 'shop', rel: 'src/prices.md' } }, { file: 'src/prices.md' }, { file: { project: 'books', rel: 'src/prices.md' } }, { file: { project: '', rel: 'SRC/Prices.md' } },
  { file: '' }, { file: { project: 'shop', rel: 'src' } },
];

test('the hook\'s atPrompt, atWrite and sayFor give exactly what lib/overlap.js gives', () => {
  for (const [i, c] of CASES.entries()) {
    const args = { ...c, now: NOW };
    const hook = gates.atPrompt(args);
    assert.deepEqual(hook, overlap.atPrompt(args), `prompt case ${i}`);
    assert.equal(gates.sayFor(hook), overlap.sayFor(hook), `say case ${i}`);
    for (const [j, w] of WRITES.entries()) {
      const writeArgs = { ...args, file: w.file };
      assert.deepEqual(gates.atWrite(writeArgs), overlap.atWrite(writeArgs), `write case ${i}.${j}`);
    }
  }
  assert.equal(gates.atPrompt({ prompt: 'x' }), null);
  assert.equal(gates.atWrite({ file: 'x' }), null);
  assert.equal(gates.sayFor(null), overlap.sayFor(null));
  assert.ok(CASES.filter(c => gates.atPrompt({ ...c, now: NOW })).length >= 6, 'most cases match, so the comparison means something');
});

test('the hook\'s repoOf gives exactly what lib/touching.js gives', () => {
  const plain = h.gitRepo(ORIGIN);
  const bare = h.gitRepo();
  const worktree = h.tempDir('worktree');
  plain.git('worktree', 'add', '-q', path.join(worktree, 'lane'));
  const files = [path.join(plain.dir, 'src', 'prices.md'), path.join(plain.dir, 'a.txt'), path.join(bare.dir, 'src', 'new', 'x.md'), path.join(worktree, 'lane', 'src', 'prices.md'),
    path.join(h.tempDir('none'), 'x.md'), plain.dir, '', 42];
  for (const f of files) assert.deepEqual(gates.repoOf(f), touching.repoOf(f), String(f));
  assert.equal(gates.repoOf(files[0]).project, 'shop');
  assert.equal(gates.repoOf(files[3]).project, 'shop', 'a worktree reads its origin through commondir');
  assert.equal(gates.repoOf(files[2]).project, path.basename(bare.dir).toLowerCase(), 'no remote: the folder name');
});

// ---------- the gates in the hook ----------
function gateSetup(others = [other('pc1_orb2', { at: Date.now() - MIN })], extra = {}) {
  const repo = h.gitRepo(ORIGIN);
  const dirs = h.orbSetup();
  const facts = { v: 1, mine: mine(), others, at: Date.now(), ...extra };
  fs.writeFileSync(path.join(dirs.orb, gates.OTHERS_FILE), JSON.stringify(facts));
  return { repo, dirs, prompt: text => h.base('UserPromptSubmit', { ...dirs, work: repo.dir }, { prompt: text }) };
}

test('a prompt naming a file another orb is touching is blocked with the sentence, and kept for Go ahead anyway', LONG, async () => {
  const { dirs, prompt } = gateSetup();
  fs.writeFileSync(path.join(dirs.orb, 'context.txt'), '<aidinal>\nYou are "Shop", one of Pat\'s orbs.\n</aidinal>');
  const text = 'Add the storm items to src/prices.md please.';
  const r = await h.runProcess('prompt', prompt(text), dirs.env);
  assert.equal(r.code, 2, r.err);
  assert.equal(r.out, '', 'nothing goes into the turn');
  assert.match(r.err, /^Your orb "Shop: prices" is also touching src\/prices\.md in shop\. It is working, on step 2 of 5\. So far: Read the price list\. /);
  assert.match(r.err, /Go ahead anyway in the Needs you list sends it as it is\.\n$/);
  assert.deepEqual(h.lines(dirs), [], 'no prompt line: no turn started');
  const kept = h.readJson(path.join(dirs.orb, gates.BLOCKED_PROMPT_FILE));
  assert.deepEqual([kept.v, kept.prompt, kept.match.orb, kept.match.files, kept.match.mine], [1, text, 'pc1_orb2', ['src/prices.md'], 'pc1_orb1']);
  assert.equal(kept.say, r.err.split(' The prompt was not sent.')[0]);
  assert.equal(fs.existsSync(path.join(dirs.orb, 'context-seen.json')), false, 'the context waits for the prompt that runs');
  fs.writeFileSync(path.join(dirs.orb, gates.GO_AHEAD_FILE), JSON.stringify({ v: 1, ids: ['pc1_orb2'] }));
  const again = await h.run('prompt', prompt(text), dirs.env);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /You are "Shop"/);
  assert.deepEqual(h.lines(dirs).map(l => [l.e, l.task]), [['prompt', text]], 'after Go ahead anyway the same prompt runs');
});

test('a prompt goes on when nothing overlaps, the other orb went quiet, or the gate cannot read its files', LONG, async () => {
  const quiet = other('pc1_orb2', { state: 'done', at: Date.now() - 31 * MIN });
  const cases = [
    ['a prompt that names other files', gateSetup(), 'Tidy README.md'], ['an orb done for half an hour', gateSetup([quiet]), 'Fix src/prices.md'],
    ['another project', gateSetup([other('pc1_orb2', { touching: { project: 'books', files: ['src/prices.md'] } })]), 'Fix src/prices.md'],
    ['a file of another shape', gateSetup(undefined, { v: 2 }), 'Fix src/prices.md'],
  ];
  const broken = gateSetup();
  fs.writeFileSync(path.join(broken.dirs.orb, gates.OTHERS_FILE), '{not json');
  cases.push(['a broken file', broken, 'Fix src/prices.md']);
  for (const [name, setup, text] of cases) {
    const r = await h.run('prompt', setup.prompt(text), setup.dirs.env);
    assert.deepEqual([r.code, r.err], [0, ''], name);
    assert.deepEqual(h.lines(setup.dirs).map(l => l.e), ['prompt'], name);
  }
  const stuck = gateSetup();
  fs.mkdirSync(path.join(stuck.dirs.orb, gates.BLOCKED_PROMPT_FILE), { recursive: true });
  const r = await h.run('prompt', stuck.prompt('Fix src/prices.md'), stuck.dirs.env);
  assert.equal(r.code, 0, 'a gate that cannot keep the prompt never blocks it');
  assert.match(r.err, /could not be compared with what the other orbs are touching/);
  assert.deepEqual(h.lines(stuck.dirs).map(l => l.e), ['prompt']);
});

test('an orb with no project of its own yet takes the project of the folder it works in', LONG, async () => {
  const { dirs, prompt } = gateSetup();
  const facts = h.readJson(path.join(dirs.orb, gates.OTHERS_FILE));
  fs.writeFileSync(path.join(dirs.orb, gates.OTHERS_FILE), JSON.stringify({ ...facts, mine: mine({ project: '', touching: { files: [] } }) }));
  assert.equal((await h.run('prompt', prompt('Fix src/prices.md'), dirs.env)).code, 2, 'the work folder is the shop repo');
  const elsewhere = { ...prompt('Fix src/prices.md'), cwd: dirs.work };
  assert.equal((await h.run('prompt', elsewhere, dirs.env)).code, 0, 'a folder in no repo has no project to share');
});

test('a write to a file another orb is touching is blocked, kept and denied; Go ahead anyway lets it through', LONG, async () => {
  const { repo, dirs } = gateSetup();
  const file = path.join(repo.dir, 'src', 'prices.md');
  const call = h.writeCall({ ...dirs, work: repo.dir }, file, 'Edit', { tool_use_id: 'toolu_ow1', tool_input: { file_path: file, old_string: 'Prices.', new_string: 'New prices.' } });
  const r = await h.runProcess('prewrite', call, dirs.env);
  assert.equal(r.code, 2, r.err);
  assert.match(r.err, /^Your orb "Shop: prices" is also touching src\/prices\.md in shop\./);
  assert.match(r.err, /The write was blocked so two orbs do not change the same file\./);
  const kept = h.readJson(path.join(dirs.orb, gates.BLOCKED_WRITE_FILE));
  assert.deepEqual([kept.v, kept.prompt, kept.tool, kept.file, kept.match.orb], [1, '', 'Edit', 'src/prices.md', 'pc1_orb2']);
  assert.deepEqual(h.lines(dirs).map(l => [l.e, l.id, l.tool]), [['denied', 'toolu_ow1', 'Edit']]);
  for (const [name, target] of [['a file no other orb touches', path.join(repo.dir, 'a.txt')], ['a file in no repo', path.join(dirs.work, 'notes.md')]]) {
    assert.deepEqual(await h.run('prewrite', h.writeCall(dirs, target), dirs.env), { code: 0, out: '', err: '' }, name);
  }
  fs.writeFileSync(path.join(dirs.orb, gates.GO_AHEAD_FILE), JSON.stringify({ v: 1, ids: ['pc1_orb2'] }));
  assert.deepEqual(await h.run('prewrite', call, dirs.env), { code: 0, out: '', err: '' }, 'after Go ahead anyway');
});

test('the write gate\'s own errors let the write go, while a protected path still blocks', LONG, async () => {
  const { repo, dirs } = gateSetup();
  fs.mkdirSync(path.join(dirs.orb, gates.BLOCKED_WRITE_FILE), { recursive: true });
  const r = await h.run('prewrite', h.writeCall(dirs, path.join(repo.dir, 'src', 'prices.md')), dirs.env);
  assert.equal(r.code, 0, 'a gate that cannot keep the write never blocks it');
  assert.match(r.err, /could not compare this write with what the other orbs are touching .*so the write went ahead\./);
  fs.writeFileSync(path.join(dirs.orb, gates.OTHERS_FILE), '{not json');
  assert.deepEqual(await h.run('prewrite', h.writeCall(dirs, path.join(repo.dir, 'src', 'prices.md')), dirs.env), { code: 0, out: '', err: '' });
  const outside = h.cleanEnv();
  assert.deepEqual(await h.run('prewrite', h.writeCall(dirs, path.join(repo.dir, 'src', 'prices.md')), outside), { code: 0, out: '', err: '' }, 'outside an orb there is no gate');
});
