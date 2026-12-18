'use strict';
// lib/ws-grants.js: the repos Covort itself gave each GitHub login, kept on this computer only, as workspace.json can
// be edited by anyone in the workspace. A ledger read from disk is checked like any file: anything that does not read
// as a grant is left out. Logins and orgs are made up (pat-dev, example-org); files go in a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const grants = require('../lib/ws-grants.js');

const COVORT = 'example-org/restomo-covort';
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-grants-')); temps.push(d); return d; };

test('the ledger lives in the workspace\'s own folder under the data folder, and only for a workspace id', () => {
  const data = tempDir();
  assert.equal(grants.fileFor(data, 'restomo'), path.join(data, 'workspaces', 'restomo', 'grants.json'));
  assert.throws(() => grants.fileFor(data, '../x'), /workspace id/);
  assert.throws(() => grants.fileFor(data, '.seed-restomo'), /workspace id/);
  assert.throws(() => grants.fileFor('relative', 'restomo'), /data folder/);
});

test('withGrant adds the repos given to a login once each, keeps what was given before, and never changes the ledger given', () => {
  const empty = grants.empty();
  const one = grants.withGrant(empty, { github: 'sam-x', repos: [COVORT, 'example-org/restomo'], at: 5 });
  assert.deepEqual(grants.grantsOf(one, 'SAM-X'), [COVORT, 'example-org/restomo']);
  const two = grants.withGrant(one, { github: 'sam-x', repos: ['Example-Org/Restomo', 'example-org/restomo-ios'], at: 9 });
  assert.deepEqual(grants.grantsOf(two, 'sam-x'), [COVORT, 'example-org/restomo', 'example-org/restomo-ios']);
  assert.deepEqual(grants.grantsOf(one, 'sam-x'), [COVORT, 'example-org/restomo'], 'the ledger given is not changed');
  assert.deepEqual(grants.withGrant(one, { github: 'sam-x', repos: [], at: 10 }), one, 'nothing given, nothing kept');
  assert.throws(() => grants.withGrant(empty, { github: '-x', repos: [COVORT], at: 1 }), /not a GitHub username/);
  assert.deepEqual(grants.grantsOf(grants.withGrant(empty, { github: 'sam-x', repos: ['not a repo', COVORT], at: 1 }), 'sam-x'), [COVORT]);
});

test('without takes a login out, or keeps only the repos Remove could not take back', () => {
  const ledger = grants.withGrant(grants.withGrant(grants.empty(), { github: 'sam-x', repos: [COVORT, 'example-org/restomo'], at: 1 }), { github: 'lee-gh', repos: [COVORT], at: 2 });
  assert.deepEqual(grants.grantsOf(grants.without(ledger, 'Sam-X'), 'sam-x'), []);
  assert.deepEqual(grants.grantsOf(grants.without(ledger, 'sam-x'), 'lee-gh'), [COVORT], 'others stay');
  assert.deepEqual(grants.grantsOf(grants.without(ledger, 'sam-x', ['example-org/restomo']), 'sam-x'), ['example-org/restomo']);
});

test('save and read: a round trip, nothing for a missing file, and a forged or broken file reads only as grants', () => {
  const file = grants.fileFor(tempDir(), 'restomo');
  assert.deepEqual(grants.read(file), grants.empty(), 'no file yet');
  const ledger = grants.withGrant(grants.empty(), { github: 'sam-x', repos: [COVORT], at: 3 });
  grants.save(file, ledger);
  assert.deepEqual(grants.read(file), ledger);
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(grants.read(file), grants.empty());
  fs.writeFileSync(file, JSON.stringify({ v: 1, grants: [{ github: '../x', repos: [COVORT] }, { github: 'lee-gh', repos: ['a b', COVORT, 7] }, 'x', null] }));
  assert.deepEqual(grants.read(file).grants.map(g => [g.github, g.repos]), [['lee-gh', [COVORT]]]);
  fs.writeFileSync(file, JSON.stringify({ v: 2, grants: [{ github: 'lee-gh', repos: [COVORT] }] }));
  assert.deepEqual(grants.read(file), grants.empty(), 'another version is not read');
  fs.writeFileSync(file, `{"v":1,"grants":[],"pad":"${'x'.repeat(300 * 1024)}"}`);
  assert.deepEqual(grants.read(file), grants.empty(), 'a file over its size is not read');
});

test('at most 200 logins are kept, the oldest given dropped first', () => {
  let ledger = grants.empty();
  for (let i = 0; i < 205; i += 1) ledger = grants.withGrant(ledger, { github: `p${i}`, repos: [COVORT], at: i });
  assert.equal(ledger.grants.length, 200);
  assert.deepEqual(grants.grantsOf(ledger, 'p0'), []);
  assert.deepEqual(grants.grantsOf(ledger, 'p204'), [COVORT]);
});
