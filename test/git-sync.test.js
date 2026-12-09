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
  const world = { remote: A, tracking: A, fetched: '', head: A, ahead: 0, behind: 0, dirty: false, staged: [], fail: '', localFail: '', calls: [], ...over };
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  const answers = {
    'ls-remote': () => (world.fail ? { code: 128, stdout: '', stderr: world.fail } : ok(world.remote ? `${world.remote}\trefs/heads/mailbox\n` : '')),
    'rev-parse': args => {
      const value = args.some(a => a.startsWith('FETCH_HEAD')) ? world.fetched : world.tracking;
      return value ? ok(`${value}\n`) : { code: 1, stdout: '', stderr: '' };
    },
    fetch: () => { world.fetched = world.remote; return ok(); },
    'merge-base': () => ({ code: 0, stdout: '', stderr: '' }),
    'update-ref': args => { world.tracking = args[args.length - 2]; world.behind = world.tracking === world.head ? 0 : 1; return ok(); },
    status: () => (world.localFail ? { code: 128, stdout: '', stderr: world.localFail }
      : ok(`# branch.oid ${world.head}\0# branch.head mailbox\0# branch.upstream origin/mailbox\0# branch.ab +${world.ahead} -${world.behind}\0${world.dirty ? '? mailbox/sam/status.json\0' : ''}`)),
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
    return answer ? answer(args) : ok();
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

test('a failure on this computer (a held index.lock, a full disk) is told as its own sentence, never as a repo it cannot reach', async () => {
  const told = [];
  const world = fakeWorld({ localFail: 'fatal: Unable to create \'C:/x/.git/index.lock\': File exists.\n' });
  const sync = fakeSync(world, line => told.push(line));
  for (let i = 0; i < 6; i++) assert.equal((await sync.cycle()).ok, false);
  assert.equal(told.length, 1, 'one sentence after a run of failures');
  assert.doesNotMatch(told[0], /cannot reach/);
  assert.match(told[0], /^Git on this computer could not finish for Restomo \(Unable to create 'C:\/x\/\.git\/index\.lock': File exists\), and Aidinal keeps trying every minute\.$/);
  world.localFail = '';
  assert.equal((await sync.cycle()).ok, true, 'it works again once the lock is gone');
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
    assert.equal(c.file, R.GIT, 'git by its full path, never a bare name Windows would look for in the copy first');
    assert.deepEqual(c.args.slice(0, 4), ['-c', 'credential.interactive=false', '-c', 'core.askPass='], c.args.join(' '));
    assert.deepEqual(c.args.slice(4, 8), ['-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${R.HOOKS}`], 'no signing and no hook of the person\'s');
    assert.ok(Number.isFinite(c.timeout) && c.timeout > 0, 'every call has a time limit');
    assert.equal(c.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(c.env.GCM_INTERACTIVE, 'never');
    assert.match(c.env.GIT_SSH_COMMAND, /BatchMode=yes/);
  }
  const limit = verb => calls.find(c => verbOf(c.args) === verb).timeout;
  assert.ok(limit('ls-remote') > limit('status') && limit('push') === limit('ls-remote') && limit('fetch') === limit('ls-remote'));
});

// A git found by full path, for the runners below that never start a program.
const FAKE_GIT = path.join(R.tempDir('fake-git'), 'git.exe');

test('only the copy made with the person present lets the Credential Manager ask, and it still has a time limit', async () => {
  const seen = [];
  const run = (file, args, o) => { seen.push({ file, args, o }); return Promise.resolve({ code: 0, stdout: '', stderr: '' }); };
  await gitSync.makeGit({ present: true, env: {}, run, file: FAKE_GIT, hooksDir: R.HOOKS })(['ls-remote', 'origin'], { cwd: R.tempDir('present'), network: true });
  await gitSync.makeGit({ env: {}, run, file: FAKE_GIT, hooksDir: R.HOOKS })(['ls-remote', 'origin'], { cwd: R.tempDir('quiet'), network: true });
  const [present, quiet] = seen;
  assert.ok(!present.args.includes('credential.interactive=false') && !('GCM_INTERACTIVE' in present.o.env));
  assert.equal(present.o.env.GIT_TERMINAL_PROMPT, '0', 'there is no terminal to type in');
  assert.ok(present.o.timeout > quiet.o.timeout && Number.isFinite(present.o.timeout), 'the person gets longer to sign in, not forever');
  assert.ok(quiet.args.includes('credential.interactive=false'));
  for (const call of [present, quiet]) {
    assert.equal(call.file, FAKE_GIT);
    assert.ok(call.args.includes('commit.gpgsign=false') && call.args.includes(`core.hooksPath=${R.HOOKS}`), 'with the person there too, nothing signs and no hook runs');
  }
});

test('git is found by its full path on PATH, never as a bare name, and without it the sync stops with one sentence', async () => {
  const bin = R.tempDir('bin');
  fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'git.exe' : 'git'), '');
  assert.equal(gitSync.findGit({ Path: ['relative', bin].join(path.delimiter) }), path.join(bin, process.platform === 'win32' ? 'git.exe' : 'git'));
  assert.equal(gitSync.findGit({ PATH: `.${path.delimiter}relative` }), '', 'a folder that is not a full path is never searched');
  assert.equal(gitSync.findGit({}), '');
  const seen = [];
  const git = gitSync.makeGit({ env: { PATH: 'relative' }, hooksDir: R.HOOKS, run: (...a) => { seen.push(a); return Promise.resolve({ code: 0, stdout: '', stderr: '' }); } });
  const told = [];
  const sync = gitSync.createSync({ repoDir: path.join(R.tempDir('no-git'), 'repo'), me: 'sam', branch: 'mailbox', name: 'Restomo', git, log: line => told.push(line) });
  const r = await sync.cycle();
  assert.deepEqual([r.ok, r.delay], [false, null]);
  assert.equal(r.stuck, 'Aidinal could not find Git on this computer, so syncing Restomo stopped. Install Git for Windows, then press Connect in Settings.');
  assert.deepEqual([seen.length, told], [0, [r.stuck]], 'nothing is started without a full path');
  const made = await gitSync.clone({ remote: 'github.com/example/private', dir: path.join(R.tempDir('no-git-clone'), 'repo'), git, name: 'Restomo' });
  assert.deepEqual([made.ok, made.why], [false, r.stuck]);
});

test('a missing credential ends as stuck, adds one notice line and runs no more git until the person connects again', async () => {
  const seen = [];
  const run = (file, args) => { seen.push(args); return Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n' }); };
  const git = gitSync.makeGit({ env: {}, run, file: FAKE_GIT, hooksDir: R.HOOKS });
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

// ---------- what a teammate or the person's own settings could bring in ----------

test('a git.exe or git.com committed to the private repo never runs in place of git, even where Windows looks in the copy first', SLOW, async t => {
  const stand = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
  if (process.platform !== 'win32' || !fs.existsSync(stand)) { t.skip('only Windows looks for a program in the folder it starts in'); return; }
  const origin = R.bareOrigin();
  const calls = [];
  const sam = await R.side(origin, 'sam', { calls });
  R.status(sam, 1000, { id: R.ORB.sam });
  assert.equal((await sam.sync.cycle()).pushed, true);
  // A harmless stand-in for a program someone with push rights commits at the root of the branch.
  const planted = fs.readFileSync(stand);
  R.seed(origin, 'mailbox', { 'git.exe': planted, 'git.com': planted });
  const kept = process.env.NoDefaultCurrentDirectoryInExePath;
  delete process.env.NoDefaultCurrentDirectoryInExePath;
  try {
    const first = await sam.sync.cycle();
    assert.equal(first.ok, true, first.why || first.stuck);
    assert.ok(fs.existsSync(path.join(sam.dir, 'git.exe')) && fs.existsSync(path.join(sam.dir, 'git.com')), 'the planted programs reached the copy');
    R.status(sam, 2000, { id: R.ORB.sam, doing: 'The step after' });
    const second = await sam.sync.cycle();
    assert.deepEqual([second.ok, second.committed, second.pushed], [true, true, true], second.why || second.stuck);
  } finally {
    if (kept === undefined) delete process.env.NoDefaultCurrentDirectoryInExePath; else process.env.NoDefaultCurrentDirectoryInExePath = kept;
  }
  assert.equal(JSON.parse(R.showFile(origin, 'mailbox', 'mailbox/sam/status.json')).orbs[0].doing, 'The step after', 'real git ran');
  assert.deepEqual([...new Set(calls.map(c => c.file))], [R.GIT]);
});

test('the person\'s own git settings never sign a heartbeat or run a hook: commit.gpgsign and core.hooksPath are set for every call', SLOW, async () => {
  const home = R.tempDir('person-config');
  const hooks = path.join(home, 'hooks');
  const refuse = '#!/bin/sh\necho "The person\'s hook refused." >&2\nexit 1\n';
  R.writeFiles(hooks, { 'pre-commit': refuse, 'commit-msg': refuse, 'pre-push': refuse, 'post-checkout': refuse, 'pre-rebase': refuse });
  const config = path.join(home, 'gitconfig');
  const slash = p => p.replace(/\\/g, '/');
  fs.writeFileSync(config, `[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${slash(path.join(home, 'no-signer.exe'))}\n[core]\n\thooksPath = ${slash(hooks)}\n`);
  const env = { ...R.ENV, GIT_CONFIG_GLOBAL: config };
  const origin = R.bareOrigin();
  const calls = [];
  const sam = await R.side(origin, 'sam', { calls, env });
  const brady = await R.side(origin, 'brady', { env });
  R.status(brady, 1000);
  assert.equal((await brady.sync.cycle()).pushed, true);
  R.status(sam, 1000, { id: R.ORB.sam });
  const r = await sam.sync.cycle();
  assert.deepEqual([r.ok, r.committed, r.pushed], [true, true, true], r.why || r.stuck);
  R.status(brady, 2000, { doing: 'Again' });
  await brady.sync.cycle();
  R.status(sam, 2000, { id: R.ORB.sam, doing: 'Again' });
  const rebased = await sam.sync.cycle();
  assert.deepEqual([rebased.ok, rebased.pushed], [true, true], 'a rebase on top of a teammate\'s commit runs no hook either');
  assert.equal(R.gitRaw(sam.dir, 'log', '-1', '--format=%G?'), 'N', 'nothing was signed');
  for (const c of calls) assert.ok(c.args.includes('commit.gpgsign=false') && c.args.includes(`core.hooksPath=${R.HOOKS}`), c.args.join(' '));
});

test('a mailbox branch whose history was rewritten (a squash) stops the sync with one sentence, and Connect again starts a fresh copy that keeps this computer\'s own folder', SLOW, async () => {
  const origin = R.bareOrigin();
  const calls = [];
  const sam = await R.side(origin, 'sam', { calls });
  const brady = await R.side(origin, 'brady');
  R.status(sam, 1000, { id: R.ORB.sam });
  await sam.sync.cycle();
  R.status(brady, 1000);
  await brady.sync.cycle();
  await sam.sync.cycle();
  const squashed = R.squash(origin, 'mailbox');
  R.status(sam, 2000, { id: R.ORB.sam, doing: 'After the squash' });
  const r = await sam.sync.cycle();
  assert.deepEqual([r.ok, r.delay], [false, null]);
  assert.equal(r.stuck, 'Syncing Restomo stopped because the history of the private repo was rewritten.');
  assert.deepEqual(sam.told, [r.stuck], 'said once, never as a repo it cannot reach');
  assert.equal(R.headOf(origin, 'mailbox'), squashed, 'nothing was pushed on top of the old history');
  const again = await gitSync.clone({ remote: origin, dir: sam.dir, git: sam.git, branch: 'mailbox', me: 'sam', area: 'mailbox', name: 'Restomo' });
  assert.equal(again.ok, true, again.why);
  assert.equal(again.fresh, true, 'Connect again made a fresh copy');
  sam.sync.reset();
  const back = await sam.sync.cycle();
  assert.deepEqual([back.ok, back.pushed], [true, true], back.why || back.stuck);
  assert.equal(JSON.parse(R.showFile(origin, 'mailbox', 'mailbox/sam/status.json')).orbs[0].doing, 'After the squash', 'this computer\'s own folder was kept');
  assert.equal(R.gitRaw(sam.dir, 'merge-base', '--is-ancestor', squashed, 'HEAD'), '', 'on top of the squashed history');
  assert.ok(fs.existsSync(path.join(sam.dir, 'mailbox', 'brady', 'status.json')), 'Brady\'s folder came from the squashed history');
  assert.deepEqual(calls.filter(c => forced(c.args)).map(c => c.args.join(' ')), [], 'git is never called with force');
});

test('a fetch made outside the cycle, as a settings change pulls main, never turns the next cycle into a failure', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': '{"v":1}\n' });
  const sam = await R.side(origin, 'sam', { branch: 'main', area: 'people' });
  assert.equal((await sam.sync.cycle()).ok, true);
  R.seed(origin, 'main', { 'workspace.json': '{"v":1,"by":"brady"}\n' });
  R.gitRaw(sam.dir, 'fetch', '-q', '--no-tags', 'origin');
  R.gitRaw(sam.dir, 'merge', '-q', '--ff-only', 'refs/remotes/origin/main');
  const r = await sam.sync.cycle();
  assert.equal(r.ok, true, r.why || r.stuck);
  R.seed(origin, 'main', { 'workspace.json': '{"v":1,"by":"brady","again":true}\n' });
  R.gitRaw(sam.dir, 'fetch', '-q', '--no-tags', 'origin');
  R.seed(origin, 'main', { 'rules/shared.md': '# Shared\n' });
  const after = await sam.sync.cycle();
  assert.deepEqual([after.ok, after.fetched], [true, true], after.why || after.stuck);
  assert.equal(R.gitRaw(sam.dir, 'rev-parse', 'HEAD'), R.headOf(origin, 'main'));
});

test('a copy on another branch stops with one sentence and commits nothing there', SLOW, async () => {
  const origin = R.bareOrigin();
  const sam = await R.side(origin, 'sam');
  R.status(sam, 1000, { id: R.ORB.sam });
  await sam.sync.cycle();
  const before = R.headOf(origin, 'mailbox');
  R.gitRaw(sam.dir, 'checkout', '-q', '-b', 'elsewhere');
  R.status(sam, 2000, { id: R.ORB.sam, doing: 'Somewhere else' });
  const r = await sam.sync.cycle();
  assert.deepEqual([r.ok, r.stuck], [false, 'Syncing Restomo stopped because its copy is not on the mailbox branch.']);
  assert.equal(R.headOf(origin, 'mailbox'), before);
  assert.equal(R.gitRaw(sam.dir, 'rev-list', '--count', 'HEAD'), '1', 'nothing was committed on the other branch');
});

test('another computer writing this computer\'s own files stops the sync as a clash, with the rebase undone', SLOW, async () => {
  const origin = R.bareOrigin();
  const sam = await R.side(origin, 'sam');
  R.status(sam, 1000, { id: R.ORB.sam });
  await sam.sync.cycle();
  R.seed(origin, 'mailbox', { 'mailbox/sam/status.json': '{"v":1,"written":"by another computer"}\n' });
  const before = R.headOf(origin, 'mailbox');
  R.status(sam, 2000, { id: R.ORB.sam, doing: 'Mine' });
  const r = await sam.sync.cycle();
  assert.deepEqual([r.ok, r.stuck], [false, 'Syncing Restomo stopped because another computer wrote the same files as you.']);
  assert.equal(R.headOf(origin, 'mailbox'), before, 'nothing was pushed');
  assert.ok(!fs.existsSync(path.join(sam.dir, '.git', 'rebase-merge')) && !fs.existsSync(path.join(sam.dir, '.git', 'rebase-apply')), 'the rebase was undone');
  assert.equal(R.gitRaw(sam.dir, 'symbolic-ref', 'HEAD'), 'refs/heads/mailbox');
});

test('a main copy left on its own commit by a settings change that stopped mid-push goes back to main at the next cycle and at Connect again', SLOW, async () => {
  const origin = R.bareOrigin({ 'workspace.json': '{"v":1}\n' });
  const calls = [];
  const sam = await R.side(origin, 'sam', { calls, branch: 'main', area: 'people' });
  const halfChange = () => {
    R.gitRaw(sam.dir, 'checkout', '-q', '--detach');
    fs.writeFileSync(path.join(sam.dir, 'workspace.json'), '{"v":1,"half":true}\n');
    R.gitRaw(sam.dir, '-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', 'commit', '-q', '-am', 'Change the settings');
  };
  halfChange();
  R.writeFiles(sam.dir, { 'people/sam/notes/MEMORY.md': '- [Sam](user-sam.md) - who Sam is.\n' });
  const r = await sam.sync.cycle();
  assert.deepEqual([r.ok, r.committed, r.pushed], [true, true, true], r.why || r.stuck);
  assert.equal(R.gitRaw(sam.dir, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
  assert.equal(R.showFile(origin, 'main', 'workspace.json'), '{"v":1}\n', 'the change that never landed stays out');
  assert.ok(R.showFile(origin, 'main', 'people/sam/notes/MEMORY.md'), 'and the notes went on');
  halfChange();
  const again = await gitSync.clone({ remote: origin, dir: sam.dir, git: sam.git, branch: 'main', me: 'sam', area: 'people' });
  assert.equal(again.ok, true, again.why);
  sam.sync.reset();
  assert.equal((await sam.sync.cycle()).ok, true);
  assert.equal(R.gitRaw(sam.dir, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
  assert.deepEqual(calls.filter(c => forced(c.args)), []);
});

test('Connect again to another address never points the old copy there: a fresh copy holds nothing of the first repo', SLOW, async () => {
  const first = R.bareOrigin();
  const second = R.bareOrigin();
  const calls = [];
  const sam = await R.side(first, 'sam', { calls });
  R.status(sam, 1000, { id: R.ORB.sam });
  await sam.sync.cycle();
  const moved = await gitSync.clone({ remote: second, dir: sam.dir, git: sam.git, branch: 'mailbox', me: 'sam', area: 'mailbox' });
  assert.equal(moved.ok, true, moved.why);
  assert.deepEqual([moved.fresh, moved.aside], [true, `${sam.dir}.old`]);
  assert.equal(R.gitRaw(sam.dir, 'config', 'remote.origin.url'), second);
  assert.equal(R.gitRaw(sam.dir, 'for-each-ref', 'refs/remotes'), '', 'nothing of the first repo is tracked');
  assert.ok(!fs.existsSync(path.join(sam.dir, 'mailbox')), 'and nothing of it is carried over');
  sam.sync.reset();
  await sam.sync.cycle();
  assert.equal(R.gitRaw(second, 'for-each-ref'), '', 'nothing from the first repo reaches the second');
  assert.equal(R.gitRaw(`${sam.dir}.old`, 'config', 'remote.origin.url'), first, 'the old copy is kept aside, unchanged');
  gitSync.undoCopy({ dir: sam.dir, aside: moved.aside });
  assert.equal(R.gitRaw(sam.dir, 'config', 'remote.origin.url'), first, 'and can be put back');
  assert.ok(!fs.existsSync(`${sam.dir}.old`));
});
