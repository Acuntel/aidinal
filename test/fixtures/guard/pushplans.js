'use strict';
// Scratch repositories and the pushes run in them, for the tests of where a push goes (R8). Each repo is made by
// harness.makeRepo: main and fix, with fix checked out. Each plan row is [repo, command, expected verdict].
const path = require('node:path');
const h = require('./harness');

const ORIGIN = 'https://example.com/site.git';

function configured(dir, name, pairs) {
  const repo = h.makeRepo(path.join(dir, name));
  for (const [k, v] of pairs) h.git(repo, ['config', k, v]);
  return repo;
}

/**
 * Pushes that git config or an alias chain sends to main, and pushes of the branch to its own name.
 * @param {string} dir a temp folder the repos are made in
 * @returns {Array<[string, string, string]>}
 */
function configPlan(dir) {
  // git checkout -b fix origin/main sets the first up: under push.default=upstream, fix goes to main.
  const upstream = configured(dir, 'upstream', [['remote.origin.url', ORIGIN], ['branch.fix.remote', 'origin'],
    ['branch.fix.merge', 'refs/heads/main'], ['push.default', 'upstream']]);
  // A stored push refspec maps fix to main for a push with no refspec and for git push origin fix alike.
  const stored = configured(dir, 'stored', [['remote.origin.url', ORIGIN], ['remote.origin.push', 'refs/heads/fix:refs/heads/main']]);
  // git expands an alias that names another alias: a runs b, which pushes; s runs t, which runs status.
  const chain = configured(dir, 'chain', [['remote.origin.url', ORIGIN], ['alias.a', 'b'], ['alias.b', 'push origin main'], ['alias.s', 't'],
    ['alias.t', 'status'], ['alias.loop', 'loop']]);
  return [[upstream, 'git push', 'ask'], [upstream, 'git push origin', 'ask'], [upstream, 'git push origin fix', 'ask'],
    [upstream, 'git push origin HEAD', 'allow'], [upstream, 'git push origin fix:fix', 'allow'],
    [stored, 'git push', 'ask'], [stored, 'git push origin', 'ask'], [stored, 'git push origin fix', 'ask'],
    [stored, 'git push origin fix:fix', 'allow'], [stored, 'git push origin HEAD:refs/heads/fix', 'allow'],
    [chain, 'git a', 'ask'], [chain, 'git loop', 'ask'], [chain, 'git s', 'allow']];
}

/**
 * C6: a branch made to track another (a start point, --track, a copy) earlier in the same command, which
 * push.default=upstream pushes to the branch it tracks; and a push of HEAD after a checkout in the same command.
 * @param {string} dir a temp folder the repos are made in
 * @returns {Array<[string, string, string]>}
 */
function trackingPlan(dir) {
  const upstream = configured(dir, 'upstream', [['remote.origin.url', ORIGIN], ['push.default', 'upstream']]);
  const simple = configured(dir, 'simple', [['remote.origin.url', ORIGIN]]);
  return [
    [upstream, 'git checkout -b feature origin/main && git push origin feature', 'ask'],
    [upstream, 'git branch --track feature origin/main; git push origin feature', 'ask'],
    [upstream, 'git switch -c feature --track origin/main && git push origin feature', 'ask'],
    [upstream, 'git branch feature origin/main; git push origin feature', 'ask'],
    [upstream, 'git worktree add -b feature ../wt origin/main; git push origin feature', 'ask'],
    [upstream, 'git branch -c main feature; git push origin feature', 'ask'],
    [upstream, 'git switch -c feature origin/main && git push origin feature', 'ask'],
    [upstream, 'git checkout -b feature origin/main && git push', 'ask'],
    [upstream, "bash -c 'git checkout -b feature origin/main' && git push origin feature", 'ask'],
    [upstream, 'git checkout -b feature && git push -u origin feature', 'allow'],
    [upstream, 'git branch spare; git push origin fix', 'allow'],
    [upstream, 'git push origin fix', 'allow'],
    [simple, 'git checkout -b feature origin/main && git push origin feature', 'allow'],
    [simple, 'git checkout main && git push origin HEAD', 'ask'],
    [simple, 'git checkout fix && git push origin HEAD', 'allow'],
  ];
}

/**
 * Runs a plan through -Check under the ask gate. Returns one line per row whose verdict is not the expected one.
 * @param {string} dir the temp folder the cases file is written in
 * @param {Array<[string, string, string]>} plan
 * @returns {string[]}
 */
function wrongRows(dir, plan) {
  const got = h.checkCases(dir, plan.map(([cwd, command]) => ({ tool_name: 'Bash', tool_input: { command }, cwd, env: { AIDINAL_SHIP_GATE: 'ask' } })));
  return plan.map((p, i) => [p, got[i]]).filter(([p, g]) => g.verdict !== p[2])
    .map(([[cwd, command, want], g]) => `${path.basename(cwd)}: ${command} should ${want}, got ${g.verdict}`);
}

module.exports = { configPlan, trackingPlan, wrongRows };
