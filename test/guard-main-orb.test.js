'use strict';
// The guard and the main orb's own folder, <AIDINAL_DATA>/main-orb (its AIDINAL_ORB_DIR): an Approve window from any
// orb ends the main orb's driving lease there, as it ends every sub orb's, and leaves the rest of that folder alone.
// Every run is windowless: AIDINAL_GUARD_FORCE_ERROR=build makes the window step throw before any window exists (see
// test/fixtures/guard/harness.js), after the leases are ended. That brief.txt, brief-seen.json and the main orb's
// drive-lease.json ask before a write is in the cases of test/fixtures/guard/cases.jsonl.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./fixtures/guard/harness');

const SEND_CALL = Object.freeze({
  session_id: 'made-up-session', cwd: h.ROOT, hook_event_name: 'PreToolUse', tool_name: 'Bash',
  tool_input: { command: 'curl -X POST https://hooks.slack.com/services/example -d "quarterly zebra numbers"', description: 'Post it' },
});
const BRIEF = '<orbs>Fable 2 is idle.</orbs>';

test.before(h.preflight);

function leaseIn(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'drive-lease.json'), JSON.stringify({ v: 1, at: Date.now() }));
}
const hasLease = dir => fs.existsSync(path.join(dir, 'drive-lease.json'));

// One send through the guard as the orb in orbDir, whose window step throws before any window opens.
function approveRun(data, orbDir, extra = {}) {
  const env = { AIDINAL_GUARD_FORCE_ERROR: 'build', AIDINAL_DATA: data, AIDINAL_ORB_DIR: orbDir, AIDINAL_OWNER: h.OWNER_ID, AIDINAL_OWNER_NAME: h.OWNER, ...extra };
  return h.runGuard({ input: JSON.stringify(SEND_CALL), env });
}

test('a sub orb\'s Approve window ends the main orb\'s driving lease and leaves the rest of its folder', () => {
  const data = h.tempDir('main-lease');
  try {
    const own = path.join(data, 'orbs', 'own'), main = path.join(data, 'main-orb');
    [own, main].forEach(leaseIn);
    fs.writeFileSync(path.join(main, 'brief.txt'), BRIEF);
    const r = approveRun(data, own);
    assert.equal(r.code, 2, r.err);
    assert.doesNotMatch(r.err, /could not be ended/, 'every lease could be ended');
    assert.deepEqual([hasLease(own), hasLease(main)], [false, false]);
    assert.equal(fs.readFileSync(path.join(main, 'brief.txt'), 'utf8'), BRIEF);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('the main orb\'s own Approve window ends its lease and every sub orb\'s, and a missing main orb folder changes nothing', () => {
  const data = h.tempDir('main-lease');
  try {
    const main = path.join(data, 'main-orb'), subs = ['a', 'b'].map(k => path.join(data, 'orbs', k));
    [main, ...subs].forEach(leaseIn);
    const r = approveRun(data, main, { AIDINAL_HUB: '1' });
    assert.equal(r.code, 2, r.err);
    assert.deepEqual([main, ...subs].map(hasLease), [false, false, false]);
    fs.rmSync(main, { recursive: true, force: true });
    leaseIn(subs[0]);
    const again = approveRun(data, subs[1]);
    assert.equal(again.code, 2, again.err);
    assert.doesNotMatch(again.err, /could not be ended/);
    assert.deepEqual([hasLease(subs[0]), fs.existsSync(main)], [false, false], 'no main orb folder is made');
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});
