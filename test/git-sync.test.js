'use strict';
// lib/git-sync.js: the app's own clone of a workspace's private repo. Each cycle asks the remote for its head, fetches
// only when it moved, commits this person's own folder, puts it on top of what came in and pushes, never forcing and
// never prompting. Real git runs on temp bare repos (test/fixtures/git-sync/repos.js) with git's settings read from an
// empty temp file; the rest runs on a fake git. Nothing goes on the network and nothing is shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('./fixtures/git-sync/repos.js');
const gitSync = require('../lib/git-sync.js');
const mailbox = require('../lib/mailbox.js');

const SLOW = { timeout: 300000 };
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

// A small generator, so the interleaving is the same on every run.
function seeded(n) {
  let s = n;
  return () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) / (1 << 23); };
}

// Any form of force: --force, -f, --force-with-lease, a +refspec, or a hard reset.
const forced = args => args.some(a => a === '-f' || a.startsWith('--force') || a === '--hard' || /^\+/.test(a) || /:\+/.test(a));
// The git command in a call, after the -c settings in front of it.
function verbOf(args) {
  let i = 0;
  while (args[i] === '-c') i += 2;
  return args[i];
}

// ---------- the interleaved run, rejected pushes and the own folder ----------

test('two clones of a bare origin as Sam and Brady make 50 interleaved changes each and end equal, and git is never forced', SLOW, async () => {
  const origin = R.bareOrigin();
  const calls = [];
  const sam = await R.side(origin, 'sam', { calls });
  const brady = await R.side(origin, 'brady', { calls });
  const rand = seeded(42);
  const t0 = 1000000;
  let cycles = 0;
  for (let i = 0; i < 50; i++) {
    for (const s of rand() < 0.5 ? [sam, brady] : [brady, sam]) {
      const other = s === sam ? brady : sam;
      const at = t0 + i * 1000;
      assert.equal(R.status(s, at, { id: R.ORB[s.me], doing: `Step ${i} for ${s.me}` }), true, 'each change writes the status');
      if (i % 7 === 3) mailbox.writeOut(s.dir, s.me, { v: 1, id: `${s.me}-msg-${i}`, from: s.me, to: other.me, kind: 'suggestion', orb: R.ORB[other.me], orbName: 'Romo: owner report', text: `Change number ${i}.`, re: '', answer: '', at });
      if (i % 7 === 5) {
        for (const m of mailbox.readPeers(s.dir, s.me, at).flatMap(p => p.out)) mailbox.ack(s.dir, s.me, m.id, 'yes', '', at);
        mailbox.sweep(s.dir, s.me, mailbox.readPeers(s.dir, s.me, at));
      }
      if (rand() < 0.6) {
        const r = await s.sync.cycle();
        cycles += 1;
        assert.equal(r.ok, true, r.why || r.stuck);
      }
    }
  }
  for (let k = 0; k < 3; k++) {
    for (const s of [sam, brady]) assert.equal((await s.sync.cycle()).ok, true);
  }
  const head = R.headOf(origin, 'mailbox');
  assert.ok(head, 'the mailbox branch is on the origin');
  assert.equal(R.gitRaw(sam.dir, 'rev-parse', 'HEAD'), head);
  assert.equal(R.gitRaw(brady.dir, 'rev-parse', 'HEAD'), head);
  for (const who of ['sam', 'brady']) {
    const read = s => fs.readFileSync(path.join(s.dir, 'mailbox', who, 'status.json'), 'utf8');
    assert.equal(read(sam), read(brady), `both computers read the same status for ${who}`);
    assert.equal(JSON.parse(read(sam)).orbs[0].doing, `Step 49 for ${who}`);
  }
  assert.equal(R.gitRaw(sam.dir, 'status', '--porcelain'), '', 'nothing is left uncommitted');
  assert.equal(R.gitRaw(brady.dir, 'status', '--porcelain'), '');
  assert.ok(cycles > 40 && calls.length > 200, `${cycles} cycles made ${calls.length} git calls`);
  assert.deepEqual(calls.filter(c => forced(c.args)).map(c => c.args.join(' ')), [], 'git is never called with force');
});

test('a push the origin rejects because a teammate pushed first is fixed by the next cycle', SLOW, async () => {
  const origin = R.bareOrigin();
  const sam = await R.side(origin, 'sam');
  const brady = await R.side(origin, 'brady');
  R.status(sam, 1000, { id: R.ORB.sam });
  R.status(brady, 1000);
  let raced = false;
  const git = async (args, o) => {
    if (!raced && verbOf(args) === 'push') {
      raced = true;
      assert.equal((await sam.sync.cycle()).pushed, true, 'Sam pushes between Brady\'s look at the origin and his push');
    }
    return brady.git(args, o);
  };
  const sync = gitSync.createSync({ repoDir: brady.dir, me: 'brady', author: 'Brady', branch: 'mailbox', name: 'Restomo', git });
  const first = await sync.cycle();
  assert.deepEqual([first.ok, first.rejected, first.pushed, first.delay], [true, true, false, 5000], 'a rejected push is no failure');
  const second = await sync.cycle();
  assert.deepEqual([second.ok, second.fetched, second.pushed], [true, true, true]);
  await sam.sync.cycle();
  const head = R.headOf(origin, 'mailbox');
  assert.equal(R.gitRaw(sam.dir, 'rev-parse', 'HEAD'), head);
  assert.equal(R.gitRaw(brady.dir, 'rev-parse', 'HEAD'), head);
  assert.ok(R.showFile(origin, 'mailbox', 'mailbox/sam/status.json') && R.showFile(origin, 'mailbox', 'mailbox/brady/status.json'));
});

test('anything staged outside the own folder stops the cycle before it commits or pushes, with one sentence', SLOW, async () => {
  const origin = R.bareOrigin();
  const sam = await R.side(origin, 'sam');
  R.status(sam, 1000, { id: R.ORB.sam });
  R.writeFiles(sam.dir, { 'mailbox/brady/status.json': '{"v":1}\n' });
  R.gitRaw(sam.dir, 'add', '--', 'mailbox/brady/status.json');
  const r = await sam.sync.cycle();
  assert.equal(r.ok, false);
  assert.match(r.stuck, /outside your own folder/);
  assert.equal(r.delay, null);
  assert.equal(R.headOf(origin, 'mailbox'), '', 'nothing was pushed');
  assert.equal(R.gitRaw(sam.dir, 'rev-list', '--all', '--count'), '0', 'nothing was committed');
  const made = sam.calls.length;
  await sam.sync.cycle();
  assert.equal(sam.calls.length, made, 'a stuck sync runs no more git');
  assert.deepEqual(sam.told, [r.stuck], 'it says so once');
  sam.sync.reset();
  assert.equal(sam.sync.stuck(), '');
});

test('stagedOutside names every path outside mailbox/<me>/ and people/<me>/: another person, another case and ..', () => {
  const names = ['mailbox/sam/status.json', 'mailbox/sam/out/sam-abc123.json', 'people/sam/notes/feedback-short.md', 'mailbox/Sam/status.json',
    'mailbox/brady/status.json', 'mailbox/sam/../brady/status.json', 'mailbox/sam/./status.json', 'workspace.json', 'mailbox/sam', 'Mailbox/sam/x.json', 'mailbox//sam/x'];
  assert.deepEqual(gitSync.stagedOutside(names, 'sam'), names.slice(3));
  assert.deepEqual(gitSync.stagedOutside(names, 'sam', ['mailbox']), ['people/sam/notes/feedback-short.md', ...names.slice(3)], 'the mailbox copy takes only the mailbox');
  assert.deepEqual(gitSync.stagedOutside(['mailbox/sam/status.json'], 'Sam'), ['mailbox/sam/status.json'], 'a person id is lowercase');
});

// ---------- reading on a fake git: ls-remote every 5 s, fetch only on change, backoff ----------

function fakeWorld(over = {}) {
  const world = { remote: A, tracking: A, head: A, ahead: 0, behind: 0, dirty: false, staged: [], fail: '', calls: [], ...over };
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  const answers = {
    'ls-remote': () => (world.fail ? { code: 128, stdout: '', stderr: world.fail } : ok(world.remote ? `${world.remote}\trefs/heads/mailbox\n` : '')),
    'rev-parse': () => (world.tracking ? ok(`${world.tracking}\n`) : { code: 1, stdout: '', stderr: '' }),
    fetch: () => { world.tracking = world.remote; world.behind = world.remote === world.head ? 0 : 1; return ok(); },
    status: () => ok(`# branch.oid ${world.head}\0# branch.head mailbox\0# branch.upstream origin/mailbox\0# branch.ab +${world.ahead} -${world.behind}\0${world.dirty ? '? mailbox/sam/status.json\0' : ''}`),
    add: () => { world.staged = world.dirty ? ['mailbox/sam/status.json'] : []; return ok(); },
    diff: () => ok(world.staged.map(n => `${n}\0`).join('')),
    commit: () => { world.dirty = false; world.staged = []; world.ahead += 1; world.head = C; return ok(); },
    merge: () => { world.head = world.tracking; world.behind = 0; return ok(); },
    rebase: () => { world.behind = 0; return ok(); },
    push: () => { world.remote = world.head; world.tracking = world.head; world.ahead = 0; return ok(); },
  };
  world.git = async args => {
    world.calls.push(args);
    const answer = answers[verbOf(args)];
    return answer ? answer() : ok();
  };
  return world;
}

const fakeSync = (world, log = () => {}) => gitSync.createSync({ repoDir: path.join(R.tempDir('fake'), 'repo'), me: 'sam', author: 'Sam', branch: 'mailbox', name: 'Restomo', git: world.git, log });
const verbs = world => world.calls.map(verbOf);

test('reading: ls-remote in every cycle whatever the local state, every 5 s, and a fetch only when the head moved', async () => {
  const world = fakeWorld();
  const sync = fakeSync(world);
  const first = await sync.cycle();
  assert.equal(first.delay, 5000);
  assert.deepEqual(verbs(world), ['rev-parse', 'ls-remote', 'status'], 'a quiet cycle only looks');
  world.calls = [];
  world.dirty = true;
  const second = await sync.cycle();
  assert.deepEqual([second.committed, second.pushed, second.fetched, second.delay], [true, true, false, 5000], 'with its own change it still waits 5 s');
  assert.equal(verbs(world)[0], 'ls-remote');
  assert.ok(!verbs(world).includes('fetch'), 'its own push moved the head, so nothing is fetched');
  world.calls = [];
  await sync.cycle();
  assert.deepEqual(verbs(world), ['ls-remote', 'status']);
  world.calls = [];
  world.remote = B;
  const moved = await sync.cycle();
  assert.equal(moved.fetched, true);
  assert.deepEqual(verbs(world).slice(0, 2), ['ls-remote', 'fetch'], 'a teammate\'s push is fetched');
  assert.ok(verbs(world).includes('merge'), 'and brought in');
  world.calls = [];
  await sync.cycle();
  assert.equal(verbs(world).filter(v => v === 'fetch').length, 0, 'once only');
});

test('after failures the next cycle waits 10, 20, 40 then 60 s, says so once, and 5 s again once one works', async () => {
  const told = [];
  const world = fakeWorld({ fail: 'fatal: unable to access \'https://example.com/r.git/\': Could not resolve host: example.com\n' });
  const sync = fakeSync(world, line => told.push(line));
  const delays = [];
  for (let i = 0; i < 6; i++) delays.push((await sync.cycle()).delay);
  assert.deepEqual(delays, [10000, 20000, 40000, 60000, 60000, 60000]);
  assert.equal(told.length, 1, 'one sentence after a run of failures');
  assert.match(told[0], /cannot reach the private repo for Restomo/);
  world.fail = '';
  const back = await sync.cycle();
  assert.deepEqual([back.ok, back.delay], [true, 5000]);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(failures => gitSync.nextDelay({ failures })), [5000, 10000, 20000, 40000, 60000, 60000]);
  assert.equal(gitSync.nextDelay({ failures: 0, stuck: 'Stopped.' }), null, 'a stuck sync waits for the person');
});

// ---------- never prompting ----------

test('gitEnv turns every prompt off: GIT_TERMINAL_PROMPT=0, GCM_INTERACTIVE=never and ssh in BatchMode', () => {
  const env = gitSync.gitEnv({ PATH: 'C:\\bin', GIT_ASKPASS: 'askpass.exe', SSH_ASKPASS: 'askpass.exe', GIT_DIR: 'elsewhere', GIT_WORK_TREE: 'elsewhere', GIT_EDITOR: 'code --wait', GIT_CONFIG_PARAMETERS: "'core.askpass=x'", GIT_SSH_COMMAND: 'ssh -i key' });
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(env.GCM_INTERACTIVE, 'never');
  assert.equal(env.GIT_SSH_COMMAND, 'ssh -i key -o BatchMode=yes', 'the person\'s ssh command is kept, in batch mode');
  assert.equal(env.GIT_EDITOR, ':', 'no editor ever opens');
  assert.equal(env.PATH, 'C:\\bin');
  for (const name of ['GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG_PARAMETERS']) assert.ok(!(name in env), `${name} is dropped`);
  assert.equal(gitSync.gitEnv({}).GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');
  assert.equal(gitSync.gitEnv({ GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }).GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');
});

test('every git call has -c credential.interactive=false, no askpass and a time limit, longer for the network', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': '{"v":1}\n' });
  const calls = [];
  const sam = await R.side(origin, 'sam', { calls });
  R.status(sam, 1000, { id: R.ORB.sam });
  await sam.sync.cycle();
  R.seed(origin, 'mailbox', { 'mailbox/brady/status.json': '{"v":1}\n' });
  await sam.sync.cycle();
  const seen = new Set(calls.map(c => verbOf(c.args)));
  for (const verb of ['init', 'config', 'ls-remote', 'status', 'add', 'diff', 'commit', 'push', 'fetch']) assert.ok(seen.has(verb), `${verb} was run`);
  for (const c of calls) {
    assert.equal(c.file, 'git');
    assert.deepEqual(c.args.slice(0, 4), ['-c', 'credential.interactive=false', '-c', 'core.askPass='], c.args.join(' '));
    assert.ok(Number.isFinite(c.timeout) && c.timeout > 0, 'every call has a time limit');
    assert.equal(c.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(c.env.GCM_INTERACTIVE, 'never');
    assert.match(c.env.GIT_SSH_COMMAND, /BatchMode=yes/);
  }
  const limit = verb => calls.find(c => verbOf(c.args) === verb).timeout;
  assert.ok(limit('ls-remote') > limit('status') && limit('push') === limit('ls-remote') && limit('fetch') === limit('ls-remote'));
});

test('only the copy made with the person present lets the Credential Manager ask, and it still has a time limit', async () => {
  const seen = [];
  const run = (file, args, o) => { seen.push({ args, o }); return Promise.resolve({ code: 0, stdout: '', stderr: '' }); };
  await gitSync.makeGit({ present: true, env: {}, run })(['ls-remote', 'origin'], { cwd: R.tempDir('present'), network: true });
  await gitSync.makeGit({ env: {}, run })(['ls-remote', 'origin'], { cwd: R.tempDir('quiet'), network: true });
  const [present, quiet] = seen;
  assert.ok(!present.args.includes('credential.interactive=false') && !('GCM_INTERACTIVE' in present.o.env));
  assert.equal(present.o.env.GIT_TERMINAL_PROMPT, '0', 'there is no terminal to type in');
  assert.ok(present.o.timeout > quiet.o.timeout && Number.isFinite(present.o.timeout), 'the person gets longer to sign in, not forever');
  assert.ok(quiet.args.includes('credential.interactive=false'));
});

test('a missing credential ends as stuck, adds one notice line and runs no more git until the person connects again', async () => {
  const seen = [];
  const run = (file, args) => { seen.push(args); return Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n' }); };
  const git = gitSync.makeGit({ env: {}, run });
  const told = [];
  const sync = gitSync.createSync({ repoDir: path.join(R.tempDir('auth'), 'repo'), me: 'sam', author: 'Sam', branch: 'mailbox', name: 'Restomo', git, log: line => told.push(line) });
  const r = await sync.cycle();
  assert.deepEqual([r.ok, r.delay], [false, null]);
  assert.match(r.stuck, /could not sign in to the private repo for Restomo/);
  assert.equal(sync.stuck(), r.stuck);
  const made = seen.length;
  const again = await sync.cycle();
  assert.equal(again.stuck, r.stuck);
  assert.equal(seen.length, made, 'no more git');
  assert.deepEqual(told, [r.stuck], 'one notice line');
  const made2 = await gitSync.clone({ remote: 'github.com/example/private', dir: path.join(R.tempDir('auth-clone'), 'repo'), git, branch: 'mailbox' });
  assert.equal(made2.ok, false);
  assert.match(made2.why, /could not sign in/);
});

// ---------- the copy itself ----------

test('a remote is a repo address or a folder, never an option, a transport helper or a password', () => {
  const folder = R.tempDir('remote');
  assert.equal(gitSync.remoteUrl('github.com/Restomo/restomo'), 'https://github.com/Restomo/restomo.git');
  assert.equal(gitSync.remoteUrl('https://github.com/Restomo/restomo.git'), 'https://github.com/Restomo/restomo.git');
  assert.equal(gitSync.remoteUrl('git@github.com:Restomo/restomo.git'), 'git@github.com:Restomo/restomo.git');
  assert.equal(gitSync.remoteUrl(folder), folder);
  for (const bad of ['', '--upload-pack=touch x', 'ext::sh -c touch% x', 'https://pat:made-up@example.com/a/b', 'http://example.com/a/b', 'github.com/a b/c', 'restomo']) {
    assert.equal(gitSync.remoteUrl(bad), '', `${bad} is refused`);
  }
});

test('the copy follows a branch that is not there yet, and a teammate\'s first commit when it is', SLOW, async () => {
  const origin = R.bareOrigin();
  const calls = [];
  const first = await R.side(origin, 'sam', { calls });
  assert.equal(R.gitRaw(first.dir, 'symbolic-ref', 'HEAD'), 'refs/heads/mailbox');
  assert.equal(R.gitRaw(first.dir, 'config', 'remote.origin.fetch'), 'refs/heads/mailbox:refs/remotes/origin/mailbox', 'the fetch refspec has no +');
  assert.equal(R.gitRaw(first.dir, 'config', 'core.autocrlf'), 'false');
  R.status(first, 1000, { id: R.ORB.sam });
  assert.equal((await first.sync.cycle()).pushed, true);
  const second = await R.side(origin, 'brady');
  assert.ok(fs.existsSync(path.join(second.dir, 'mailbox', 'sam', 'status.json')), 'the second copy starts with what is there');
  const again = await gitSync.clone({ remote: origin, dir: first.dir, git: first.git, branch: 'mailbox' });
  assert.equal(again.ok, true, 'connecting again keeps the copy');
  const busy = R.tempDir('busy');
  fs.writeFileSync(path.join(busy, 'note.txt'), 'Someone else\'s file.\n');
  const refused = await gitSync.clone({ remote: origin, dir: busy, git: first.git, branch: 'mailbox' });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /not empty/);
  assert.deepEqual(calls.filter(c => forced(c.args)), []);
});
