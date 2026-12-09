'use strict';
// Part of test/hook-run.test.js, which runs these tests where it requires this file: a listed check's record
// (formats.md "Session and checks files"). The synchronous precheck takes head and tree before the check runs, into
// <orb>/check-starts/<tool_use_id>.json; the check's post hook writes checks.json from it, so nothing done during or
// after the check can enter its pass. Kept here so that no test file passes 800 lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const h = require('./helpers.js');

const { LONG, GUARD_TIMEOUT, ROOT } = h;
const CHECK_HASH = 'sha256:' + crypto.createHash('sha256').update('npm test').digest('hex').slice(0, 12);
const DAY_MS = 24 * 3600 * 1000;
const startsOf = dirs => path.join(dirs.orb, 'check-starts');
const startFiles = dirs => (fs.existsSync(startsOf(dirs)) ? fs.readdirSync(startsOf(dirs)) : []);
const checksOf = dirs => path.join(dirs.orb, 'checks.json');
const realLower = p => fs.realpathSync.native(p).toLowerCase();

// A check the way Claude Code runs it: its PreToolUse hooks (the precheck and pre), then its PostToolUse.
async function runCheck(dirs, call, response = { stdout: 'ok' }, env = dirs.env) {
  await h.run('precheck', h.base('PreToolUse', dirs, call), env);
  await h.run('pre', h.base('PreToolUse', dirs, call), env);
  return h.run('post', h.base('PostToolUse', dirs, { ...call, tool_response: response }), env);
}

const checkCall = (repo, id, extra = {}) => ({ tool_name: 'Bash', tool_use_id: id, cwd: repo.dir, tool_input: { command: 'npm test', description: 'Run the tests', ...extra } });

test('the precheck prints nothing, decides nothing, and keeps a start file only for a listed check in a repo', LONG, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: JSON.stringify(['npm test']) });
  const quiet = { code: 0, out: '', err: '' };
  for (const [name, call] of [['another command', { ...checkCall(repo, 'toolu_q1'), tool_input: { command: 'npm run build' } }],
    ['a background run', checkCall(repo, 'toolu_q2', { run_in_background: true })], ['a bad id', checkCall(repo, '..\\..\\x')],
    ['a Write', { tool_name: 'Write', tool_use_id: 'toolu_q3', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'a.txt') } }],
    ['no repo', { ...checkCall(repo, 'toolu_q4'), cwd: dirs.work }]]) {
    assert.deepEqual(await h.runProcess('precheck', h.base('PreToolUse', dirs, call), dirs.env), quiet, name);
    assert.deepEqual(startFiles(dirs), [], name);
  }
  assert.deepEqual(await h.run('precheck', 'not json', dirs.env), quiet);
  const before = Date.now();
  assert.deepEqual(await h.runProcess('precheck', h.base('PreToolUse', dirs, checkCall(repo, 'toolu_q5')), dirs.env), quiet, 'a listed check');
  const start = h.readJson(path.join(startsOf(dirs), 'toolu_q5.json'));
  assert.deepEqual(Object.keys(start).sort(), ['at', 'cmd', 'head', 'id', 'repo', 'tree', 'v']);
  assert.deepEqual([start.v, start.id, start.head, start.tree, start.cmd], [1, 'toolu_q5', repo.head(), h.treeOf(repo.dir), CHECK_HASH]);
  assert.equal(realLower(start.repo), realLower(repo.dir));
  assert.ok(start.at >= before && start.at <= Date.now());
  assert.deepEqual(h.lines(dirs), [], 'the precheck writes no event line');
  const outside = h.cleanEnv({ AIDINAL_CHECKS: '["npm test"]' });
  assert.deepEqual(await h.run('precheck', h.base('PreToolUse', dirs, checkCall(repo, 'toolu_q6')), outside), quiet, 'outside an orb');
});

test('a listed check records head, tree and ok from its precheck; its failure or a later write in the repo sets ok false', LONG, async () => {
  const repo = h.gitRepo();
  fs.writeFileSync(path.join(repo.dir, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(repo.dir, 'new.txt'), 'new\n');
  const dirs = h.orbSetup({ AIDINAL_CHECKS: JSON.stringify(['npm test', 'npm run lint']) });
  const check = { ...checkCall(repo, 'toolu_c1'), tool_input: { command: 'npm  test', description: 'Run the tests' } };
  await h.run('precheck', h.base('PreToolUse', dirs, check), dirs.env);
  const start = h.readJson(path.join(startsOf(dirs), 'toolu_c1.json'));
  await h.run('post', h.base('PostToolUse', dirs, { ...check, tool_response: { stdout: 'ok' } }), dirs.env);
  const checks = h.readJson(checksOf(dirs));
  assert.deepEqual(Object.keys(checks).sort(), ['at', 'cmd', 'head', 'ok', 'repo', 'tree', 'v']);
  assert.equal(realLower(checks.repo), realLower(repo.dir));
  assert.deepEqual([checks.v, checks.head, checks.tree, checks.cmd, checks.ok], [1, repo.head(), h.treeOf(repo.dir), CHECK_HASH, true]);
  assert.match(checks.tree, /^[0-9a-f]{40}:[0-9a-f]{40}:[0-9a-f]{40}$/);
  assert.equal(checks.at, start.at, 'a pass is dated from its precheck');
  assert.deepEqual(startFiles(dirs), [], 'the post hook deletes the start file');
  await h.run('fail', h.base('PostToolUseFailure', dirs, { ...check, error: 'Exit code 1', is_interrupt: false }), dirs.env);
  assert.equal(h.readJson(checksOf(dirs)).ok, false);
  await h.tick();
  await runCheck(dirs, checkCall(repo, 'toolu_c2'));
  assert.equal(h.readJson(checksOf(dirs)).ok, true);
  const outside = await h.run('prewrite', h.writeCall(dirs, path.join(dirs.work, 'x.md')), dirs.env);
  assert.equal(outside.code, 0);
  assert.equal(h.readJson(checksOf(dirs)).ok, true, 'a write outside the repo keeps the check');
  const inside = await h.run('prewrite', h.base('PreToolUse', dirs, { tool_name: 'Edit', tool_use_id: 'toolu_w1', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'sub', 'b.txt') } }), dirs.env);
  assert.equal(inside.code, 0);
  assert.equal(h.readJson(checksOf(dirs)).ok, false);
});

test('only a listed check command counts, exactly as listed', LONG, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: 'npm test\nnpm run lint' });
  for (const [i, command] of ['npm test || true', 'npm test -- --grep x', 'echo npm test', 'npm tests'].entries()) {
    await runCheck(dirs, { tool_name: 'Bash', tool_use_id: 'toolu_n1' + i, cwd: repo.dir, tool_input: { command } }, { stdout: '' });
    assert.equal(fs.existsSync(checksOf(dirs)), false, command);
  }
  await runCheck(dirs, { tool_name: 'PowerShell', tool_use_id: 'toolu_n2', cwd: repo.dir, tool_input: { command: 'NPM RUN LINT' } }, { stdout: '' });
  assert.equal(h.readJson(checksOf(dirs)).ok, true);
  const none = h.orbSetup({ AIDINAL_CHECKS: '[not json' });
  await runCheck(none, { tool_name: 'Bash', tool_use_id: 'toolu_n3', cwd: repo.dir, tool_input: { command: '[not json' } }, {});
  assert.equal(fs.existsSync(checksOf(none)), false);
});

test('a check outside a git repo records nothing, and one whose tree cannot be read records an empty tree', LONG, async () => {
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  await runCheck(dirs, { tool_name: 'Bash', tool_use_id: 'toolu_g1', cwd: dirs.work, tool_input: { command: 'npm test' } }, {});
  assert.equal(fs.existsSync(checksOf(dirs)), false, 'no repo, nothing to record');
  const repo = h.gitRepo();
  const noShell = { ...dirs.env, ComSpec: path.join(dirs.root, 'no-cmd.exe') };
  await runCheck(dirs, checkCall(repo, 'toolu_g2'), {}, noShell);
  const checks = h.readJson(checksOf(dirs));
  assert.deepEqual([checks.ok, checks.tree, checks.head], [true, '', repo.head()]);
});

test('a check that went to the background or was interrupted is not a pass, and leaves no start file', LONG, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  for (const [i, [extra, response]] of [[{ run_in_background: true }, { backgroundTaskId: 'b1' }], [{}, { backgroundTaskId: 'b2' }], [{}, { interrupted: true }]].entries()) {
    await runCheck(dirs, checkCall(repo, 'toolu_b1' + i, extra), { stdout: '', ...response });
    assert.equal(fs.existsSync(checksOf(dirs)), false, JSON.stringify(response));
    assert.deepEqual(startFiles(dirs), [], JSON.stringify(response));
  }
});

test('a pass with no start file, or a start file this hook did not write, does not count', LONG, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  const call = checkCall(repo, 'toolu_d1');
  assert.equal((await h.run('post', h.base('PostToolUse', dirs, { ...call, tool_response: { stdout: 'ok' } }), dirs.env)).code, 0);
  assert.equal(fs.existsSync(checksOf(dirs)), false, 'no start file');
  const odd = [{ v: 1, id: 'toolu_d2', repo: repo.dir, head: 'not a sha', tree: '', at: 1 }, { v: 1, id: 'someone-else', repo: repo.dir, head: repo.head(), tree: '', at: 1 }, 'not json'];
  for (const [i, content] of odd.entries()) {
    const id = 'toolu_d2' + i;
    fs.mkdirSync(startsOf(dirs), { recursive: true });
    fs.writeFileSync(path.join(startsOf(dirs), id + '.json'), typeof content === 'string' ? content : JSON.stringify({ ...content, id: content.id === 'someone-else' ? content.id : id }));
    await h.run('post', h.base('PostToolUse', dirs, { ...checkCall(repo, id), tool_response: { stdout: 'ok' } }), dirs.env);
    assert.equal(fs.existsSync(checksOf(dirs)), false, JSON.stringify(content));
    assert.deepEqual(startFiles(dirs), [], 'it is deleted all the same');
  }
});

test('start files older than 24 hours go at SessionStart; newer ones and other files stay', LONG, async () => {
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  fs.mkdirSync(startsOf(dirs), { recursive: true });
  const old = (Date.now() - DAY_MS - 60 * 1000) / 1000;
  for (const name of ['toolu_old.json', 'toolu_new.json', 'notes.txt']) fs.writeFileSync(path.join(startsOf(dirs), name), '{}');
  for (const name of ['toolu_old.json', 'notes.txt']) fs.utimesSync(path.join(startsOf(dirs), name), old, old);
  assert.equal((await h.run('session', h.base('SessionStart', dirs, { source: 'startup' }), dirs.env)).code, 0);
  assert.deepEqual(startFiles(dirs).sort(), ['notes.txt', 'toolu_new.json']);
});

// Post hooks run async, so a slow pass can finish after a later step's failure or write: the later result stays.
test('a pass that finishes after a later failure or write never brings the check back; a failure always lands', LONG, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  const file = checksOf(dirs);
  const later = Date.now() + 60 * 1000;
  const failed = { v: 1, repo: repo.dir, head: '', tree: '', cmd: 'sha256:000000000000', ok: false, at: later };
  fs.writeFileSync(file, JSON.stringify(failed));
  await runCheck(dirs, checkCall(repo, 'toolu_o1'));
  assert.deepEqual(h.readJson(file), failed, 'a pass from an earlier step does not replace a later failure');
  fs.rmSync(file);
  const started = Date.now();
  await h.run('fail', h.base('PostToolUseFailure', dirs, { ...checkCall(repo, 'toolu_o1'), error: 'Exit code 1', is_interrupt: false }), dirs.env);
  const first = h.readJson(file);
  assert.deepEqual({ ...first, at: 0 }, { v: 1, repo: '', head: '', tree: '', cmd: CHECK_HASH, ok: false, at: 0 });
  assert.ok(first.at >= started, 'a failure with no record before it still leaves one, so a slower pass cannot land over it');
  const passed = { ...failed, ok: true, at: later };
  fs.writeFileSync(file, JSON.stringify(passed));
  await h.run('fail', h.base('PostToolUseFailure', dirs, { ...checkCall(repo, 'toolu_o1'), error: 'Exit code 1', is_interrupt: false }), dirs.env);
  assert.deepEqual(h.readJson(file), { ...passed, cmd: first.cmd, ok: false }, 'a failure always lands, and never moves the time back');
  const earlier = Date.now() - 60 * 1000;
  for (const ok of [true, false]) {
    fs.writeFileSync(file, JSON.stringify({ ...passed, ok, at: earlier }));
    const before = Date.now();
    await h.run('prewrite', h.base('PreToolUse', dirs, { tool_name: 'Edit', tool_use_id: 'toolu_o2', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'a.txt') } }), dirs.env);
    const stale = h.readJson(file);
    assert.equal(stale.ok, false);
    assert.ok(stale.at >= before, `a write in the repo dates the check it makes stale (ok was ${ok}), so a pass from before the write cannot land over it`);
  }
  await h.tick();
  await runCheck(dirs, checkCall(repo, 'toolu_o3'));
  assert.equal(h.readJson(file).ok, true, 'a pass whose check started after the write counts');
});

// The edits a pass must never take in (formats.md, wave 3): each lands after the precheck took the snapshot and before
// the check's post hook wrote the pass, every step a real hook.js process.
const EDITS = {
  'a shell edit during the check': async (repo) => { fs.writeFileSync(path.join(repo.dir, 'a.txt'), 'changed by the check\n'); },
  'a sub-agent\'s Edit right after it': async (repo, dirs) => {
    const call = { tool_name: 'Edit', tool_use_id: 'toolu_s2', agent_id: 'a0000aaaabbbbcccc', agent_type: 'general-purpose', cwd: repo.dir,
      tool_input: { file_path: path.join(repo.dir, 'a.txt'), old_string: 'one', new_string: 'two' } };
    const r = await h.runProcess('prewrite', h.base('PreToolUse', dirs, call), dirs.env);
    assert.equal(r.code, 0, r.err);
    fs.writeFileSync(path.join(repo.dir, 'a.txt'), 'two\n');
  },
  'another orb\'s Edit right after it': async (repo, dirs) => {
    const other = h.secondOrb(dirs);
    const call = { tool_name: 'Write', tool_use_id: 'toolu_s3', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'src', 'new.md'), content: 'x' } };
    const r = await h.runProcess('prewrite', h.base('PreToolUse', other, call), other.env);
    assert.equal(r.code, 0, r.err);
    fs.writeFileSync(path.join(repo.dir, 'src', 'new.md'), 'x\n');
  },
};

test('an edit during or right after a passing check leaves a recorded tree that differs from the one now (real hook processes)', LONG, async () => {
  for (const [name, edit] of [...Object.entries(EDITS), ['nothing changed', null]]) {
    const repo = h.gitRepo();
    const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
    const call = checkCall(repo, 'toolu_s1');
    const before = h.treeOf(repo.dir);
    for (const word of ['precheck', 'pre']) assert.equal((await h.runProcess(word, h.base('PreToolUse', dirs, call), dirs.env)).code, 0, `${name}: ${word}`);
    if (edit) await edit(repo, dirs);
    const post = await h.runProcess('post', h.base('PostToolUse', dirs, { ...call, tool_response: { stdout: 'ok' } }), dirs.env);
    assert.equal(post.code, 0, post.err);
    const checks = h.readJson(checksOf(dirs));
    assert.deepEqual([checks.ok, checks.head, checks.tree], [true, repo.head(), before], `${name}: the pass holds the tree from before the check`);
    const now = h.treeOf(repo.dir);
    if (edit) assert.notEqual(checks.tree, now, `${name}: the guard sees the tree changed`);
    else assert.equal(checks.tree, now, 'with nothing changed the recorded tree is the current one');
  }
});

test('a write before the check started does not touch its pass, and a write the guard blocks leaves the check as it is', GUARD_TIMEOUT, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  const edit = h.base('PreToolUse', dirs, { tool_name: 'Edit', tool_use_id: 'toolu_p0', cwd: repo.dir, tool_input: { file_path: path.join(repo.dir, 'a.txt') } });
  assert.equal((await h.runProcess('prewrite', edit, dirs.env)).code, 0);
  fs.writeFileSync(path.join(repo.dir, 'a.txt'), 'two\n');
  await h.tick();
  const call = checkCall(repo, 'toolu_p1');
  await h.run('precheck', h.base('PreToolUse', dirs, call), dirs.env);
  const blocked = await h.run('prewrite', h.writeCall(dirs, path.join(ROOT, 'hook.js')), dirs.env);
  assert.equal(blocked.code, 2, blocked.err);
  await h.run('post', h.base('PostToolUse', dirs, { ...call, tool_response: { stdout: 'ok' } }), dirs.env);
  assert.deepEqual([h.readJson(checksOf(dirs)).ok, h.readJson(checksOf(dirs)).tree], [true, h.treeOf(repo.dir)]);
});

test('a write in the checked repo spelled through its volume, device or share still makes the check stale', { ...GUARD_TIMEOUT, skip: process.platform !== 'win32' && 'Windows paths' }, async () => {
  const repo = h.gitRepo();
  const dirs = h.orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  for (const [name, prefix] of Object.entries(h.driveSpellings(repo.dir))) {
    await h.tick();
    await runCheck(dirs, checkCall(repo, `toolu_s_${name}`));
    assert.equal(h.readJson(checksOf(dirs)).ok, true, `${name}: the check passed`);
    const target = h.spell(prefix, path.join(repo.dir, 'a.txt'));
    const r = await h.run('prewrite', h.writeCall(dirs, target, 'Edit'), dirs.env);
    assert.deepEqual([r.code, h.readJson(checksOf(dirs)).ok], [0, false], `${name}: ${target}: ${r.err}`);
  }
});

module.exports = { runCheck };
