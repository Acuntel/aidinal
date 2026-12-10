'use strict';
// The tree, cross-checked (formats.md, "Session and checks files"). The check hooks (lib/hook-checks.js, run here as
// real hook.js precheck and post processes) record a listed check's tree before it runs, and guard.ps1 computes the
// tree again when a ship asks. Both must give the same text for the same folder, and one changed byte must make a
// deploy of that folder an unchecked ship while a push of the checked head still passes. No window can open: every
// guard run here is -Check or a harness, and none starts before the guard harness's preflight passed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('./fixtures/guard/harness.js');
const { TREE_HARNESS } = require('./fixtures/guard/scripts.js');
const checks = require('../lib/hook-checks.js');

const HOOK = path.join(h.ROOT, 'hook.js');
const CHECK = 'npm test';
const TEST_TIMEOUT_MS = 300000;
const TREE = /^[0-9a-f]{40}:[0-9a-f]{40}:[0-9a-f]{40}$/;
const SHIPS = ['vercel --prod', 'npm run land', 'git push origin HEAD:main'];
const ALL_PASS = { 'vercel --prod': 'allow/', 'npm run land': 'allow/', 'git push origin HEAD:main': 'allow/' };

test.before(h.preflight);

function hookEnv(orb) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC|AIDINAL|FAKE_)/i.test(k)));
  return { ...env, AIDINAL_ORB_DIR: orb, AIDINAL_CHECKS: JSON.stringify([CHECK]) };
}

function hookRun(word, input, orb) {
  const r = spawnSync(process.execPath, [HOOK, word], { input: JSON.stringify(input), env: hookEnv(orb), encoding: 'utf8', windowsHide: true, timeout: h.RUN_TIMEOUT_MS });
  assert.equal(r.status, 0, `hook ${word} exited ${r.status}: ${r.stderr}`);
  assert.equal(r.stderr, '', `hook ${word} wrote to stderr`);
  return r.stdout;
}

// One listed check as Claude Code runs it: the synchronous precheck, then the passing PostToolUse of the same id.
function checkRun(repo, orb, id) {
  const base = { session_id: 's-tree-cross', transcript_path: '', cwd: repo, permission_mode: 'bypassPermissions', tool_name: 'Bash',
    tool_input: { command: CHECK, description: 'Run the tests' }, tool_use_id: id };
  assert.equal(hookRun('precheck', { ...base, hook_event_name: 'PreToolUse' }, orb), '', 'the precheck prints nothing');
  assert.ok(fs.existsSync(checks.startFile(orb, id)), 'the precheck wrote the start file');
  hookRun('post', { ...base, hook_event_name: 'PostToolUse', tool_response: { stdout: 'all passed', stderr: '', interrupted: false, isImage: false } }, orb);
  assert.ok(!fs.existsSync(checks.startFile(orb, id)), 'the post hook took the start file');
  return JSON.parse(fs.readFileSync(checks.checksFile(orb), 'utf8'));
}

function guardTree(repo) {
  const r = h.runHarness(TREE_HARNESS, ['-Repo', repo]);
  assert.equal(r.code, 0, r.err);
  return r.out.trim().split(/\r?\n/).pop();
}

// What the guard says, under the checks gate, to each ship run in repo with this checks.json.
function guardSays(dir, repo, record) {
  const got = h.checkCases(dir, SHIPS.map(command => ({ name: command, tool_name: 'Bash', tool_input: { command, description: 'x' },
    env: { AIDINAL_SHIP_GATE: 'checks' }, files: { 'checks.json': record }, cwd: repo })));
  return Object.fromEntries(SHIPS.map((command, i) => [command, `${got[i].verdict}/${got[i].why}`]));
}

test('the tree the check hooks record is the tree guard.ps1 computes, and one changed byte makes a deploy unchecked', { timeout: TEST_TIMEOUT_MS }, () => {
  const root = h.tempDir('tree-cross');
  const [repo, orb, cases] = ['repo', 'orb', 'cases'].map(name => path.join(root, name));
  try {
    for (const dir of [repo, orb, cases]) fs.mkdirSync(dir);
    h.git(repo, ['init', '-q']);
    // The guard asks for a push to a remote the repo does not name, so the repo names its origin.
    h.git(repo, ['remote', 'add', 'origin', 'https://example.com/pat/rooms.git']);
    fs.writeFileSync(path.join(repo, 'rooms.txt'), 'kitchen\n');
    h.git(repo, ['add', 'rooms.txt']);
    h.git(repo, [...h.COMMIT_ARGS, 'commit', '-q', '-m', 'rooms']);
    fs.writeFileSync(path.join(repo, 'rooms.txt'), 'kitchen\nbath\n');
    fs.writeFileSync(path.join(repo, 'notes.txt'), 'draft one\n');
    const head = h.git(repo, ['rev-parse', 'HEAD']);

    const first = checkRun(repo, orb, 'toolu_tree_cross_1');
    assert.deepEqual([first.ok, first.head], [true, head]);
    assert.match(first.tree, TREE);
    assert.equal(guardTree(repo), first.tree, 'guard.ps1 computes the tree the hooks recorded');
    assert.equal(checks.treeOf(repo, hookEnv(orb)), first.tree, 'lib/hook-checks.js gives the same text in this process');
    assert.deepEqual(guardSays(cases, repo, first), ALL_PASS);

    fs.writeFileSync(path.join(repo, 'notes.txt'), 'draft onf\n');
    const changed = guardTree(repo);
    assert.match(changed, TREE);
    assert.notEqual(changed, first.tree, 'one changed byte of the untracked file changes the guard\'s tree');
    assert.equal(checks.treeOf(repo, hookEnv(orb)), changed, 'and the hooks\' tree the same way');
    assert.deepEqual(guardSays(cases, repo, first), { 'vercel --prod': 'ask/ship-unchecked', 'npm run land': 'ask/ship-unchecked', 'git push origin HEAD:main': 'allow/' });

    const second = checkRun(repo, orb, 'toolu_tree_cross_2');
    assert.equal(second.tree, changed, 'a new check records the changed tree');
    assert.deepEqual(guardSays(cases, repo, second), ALL_PASS);
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
