'use strict';
// lib/status.js: the main agent, plan steps, the rule of spec line 82, the counts line and the public view.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const S = require('../lib/status.js');

const ORB = { id: 'pc1_orb1', name: 'Estimates: room quantities', owner: 'sam', computer: 'pc1', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo' };
let clock = 1000;
const ev = (e, f = {}) => ({ e, ...f, t: f.t || (clock += 10) });
// Made-up paths, keys and addresses are built from parts so the repo scanners never see a literal one.
const winPath = (...p) => ['C:', 'Users', 'pat', ...p].join('\\');
const homePath = (...p) => ['', 'home', 'pat', ...p].join('/');
const fakeKey = (prefix, n) => prefix + 'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(2).slice(0, n);
const ANT = ['s', 'k', '-', 'ant'].join('');
const PEM = ['-'.repeat(5), 'BEGIN PRIVATE', ' KEY', '-'.repeat(5)].join('');
const fold = (events, start = S.empty(ORB)) => events.reduce((s, x) => S.reduce(s, x), start);
const stateOf = (s, facts = {}, now = s.at) => S.effectiveState(s, facts, now);
function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
}

test('empty gives an idle status with the orb fields and no plan', () => {
  const s = S.empty(ORB);
  assert.equal(s.v, 2);
  assert.equal(s.id, 'pc1_orb1');
  assert.deepEqual(s.model, { id: 'fable', name: 'Fable' });
  assert.equal(s.state, 'idle');
  assert.equal(s.waiting, null);
  assert.equal(s.step, null);
  assert.deepEqual(s.satellites, []);
  assert.equal(S.empty().workspace, 'personal');
  assert.deepEqual(S.empty({ model: 'fable' }).model, { id: 'fable', name: '' });
});

test('a short reply keeps the orb\'s task and name, and a new piece of work renames it', () => {
  const work = 'Fix the layout of the estimates tab so it matches the scan';
  const s1 = fold([ev('session', { session: 's1', source: 'startup' }), ev('prompt', { task: work }), ev('stop', {})], S.empty({ ...ORB, name: '' }));
  assert.equal(s1.name, 'Fix the layout of the estimates tab so it');
  for (const reply of ['yes', '1', 'Continue where you left off.', 'yes do it', 'ok, go ahead please', '/compact', 'Option B', 'Ship it.',
    'Did the tests pass?', 'Why did that fail?', 'Is it done yet?', 'Go with option 2', 'Let\'s go with B', 'Yes, go with option 2',
    'Go with the second one']) {
    const s2 = fold([ev('prompt', { task: reply }), ev('stop', {})], s1);
    assert.deepEqual([s2.name, s2.local.task], [s1.name, work], reply);
  }
  const s3 = fold([ev('prompt', { task: 'Add the storm items to the price book' })], s1);
  assert.equal(s3.name, 'Add the storm items to the price book');
});

test('a new request that opens with reply words, on the next line or after a full stop, is named without them', () => {
  const { keep } = require('../lib/redact.js');
  const work = 'Fix the layout of the estimates tab so it matches the scan';
  const s1 = fold([ev('prompt', { task: work }), ev('stop', {})], S.empty({ ...ORB, name: '' }));
  const cases = [
    ['yes\nalso make sure the totals include tax', 'Make sure the totals include tax'],
    ['Sounds good\nNow add the storm items to the price book', 'Add the storm items to the price book'],
    ['Thanks. Now add the storm items to the price book', 'Add the storm items to the price book'],
    ['Yes, add the storm items to the price book', 'Add the storm items to the price book'],
  ];
  for (const [prompt, name] of cases) {
    const s2 = fold([ev('prompt', { task: keep(prompt, 160) }), ev('stop', {})], s1);
    assert.deepEqual([s2.name, s2.local.task !== work], [name, true], prompt);
  }
  const kept = fold([ev('prompt', { task: keep('Do it\nThen run the tests', 160) }), ev('stop', {})], s1);
  assert.deepEqual([kept.name, kept.local.task], [s1.name, work], 'a reply on two lines keeps the task, as it would after a full stop');
});

test('Covort\'s own typed lines keep the orb\'s task and name: Stop, a fresh-start account switch and Suggest', () => {
  const { keep } = require('../lib/redact.js');
  const work = 'Fix the layout of the estimates tab so it matches the scan';
  const s1 = fold([ev('prompt', { task: work }), ev('stop', {})], S.empty({ ...ORB, name: '' }));
  const stop = require('../lib/stop-plan.js').planStop({ id: 's1', kind: 'shell', state: 'running', bg: true, taskId: 'bash_7' }, { id: 'o1', satellites: [] });
  const moved = require('../lib/account-switch.js').plan({ canResume: false, status: { name: s1.name, done: ['Moved the tax row.'] } });
  const suggest = require('../lib/needs.js').suggestWords('Shop');
  for (const line of [stop.text, moved.words, suggest]) {
    const s2 = fold([ev('prompt', { task: keep(line, 160) }), ev('stop', {})], s1);
    assert.deepEqual([s2.name, s2.local.task], ['Fix the layout of the estimates tab so it', work], line);
  }
});

test('main agent: pre gives doing and post counts a step', () => {
  const s1 = fold([ev('session', { session: 's1', source: 'startup' }), ev('prompt', { task: 'Wire quantities' }), ev('pre', { id: 't1', tool: 'Read', say: 'Reading the room scan' })]);
  assert.equal(s1.doing, 'Reading the room scan');
  assert.equal(s1.state, 'working');
  assert.equal(s1.local.steps, 0);
  const s2 = S.reduce(s1, ev('post', { id: 't1', tool: 'Read', ok: true }));
  assert.equal(s2.local.steps, 1);
  assert.equal(Object.keys(s2.local.inFlight).length, 0);
});

test('a tool failure is a done-list sentence and never the orb state', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 't1', tool: 'Edit', say: 'Editing the price list' }), ev('fail', { id: 't1', tool: 'Edit' })]);
  assert.equal(s.state, 'working');
  assert.deepEqual(s.done, ['Editing the price list did not work.']);
  const given = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 't2', tool: 'Bash', say: 'Running the tests' }), ev('fail', { id: 't2', tool: 'Bash', say: 'The tests failed.' })]);
  assert.deepEqual(given.done, ['The tests failed.']);
  const after = S.reduce(s, ev('stop', {}));
  assert.equal(after.state, 'done');
  assert.equal(after.failed, '');
});

test('ask gives question with its options, and its answer clears it', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'q1', tool: 'AskUserQuestion', ask: 'Which column is the list price?', options: ['Column A', 'Column B'] })]);
  assert.equal(s.state, 'question');
  assert.equal(s.waiting, 'question');
  assert.equal(s.question, 'Which column is the list price?');
  assert.deepEqual(s.options, ['Column A', 'Column B']);
  assert.equal(s.local.ask.kind, 'picker');
  const answered = S.reduce(s, ev('post', { id: 'q1', tool: 'AskUserQuestion', ok: true }));
  assert.equal(answered.state, 'working');
  assert.equal(answered.question, '');
  assert.deepEqual(answered.options, []);
});

test('a free-text question at the end of a turn waits for the person', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('stop', { questions: ['Should I also change the tax row?'], did: ['Moved tax to the summary row.'] })]);
  assert.equal(s.state, 'question');
  assert.equal(s.local.ask.kind, 'text');
  assert.deepEqual(s.options, []);
  assert.deepEqual(s.done, ['Moved tax to the summary row.']);
});

test('keys ends at the next post, fail or denied line, from the main agent or a sub-agent', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'm1', tool: 'mcp__docs__fetch', say: 'Fetching the doc' }), ev('notify', { kind: 'elicitation_dialog' }), ev('post', { id: 'm1', tool: 'mcp__docs__fetch' })]);
  assert.deepEqual([s.state, s.waiting], ['working', null]);
  const sub = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'tA', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'a1', id: 'tA' }), ev('pre', { agent: 'a1', id: 'r1', tool: 'mcp__docs__fetch', say: 'Fetching' }), ev('notify', { kind: 'permission_prompt' })]);
  assert.equal(sub.waiting, 'keys');
  assert.equal(S.reduce(sub, ev('post', { agent: 'a1', id: 'r1', tool: 'mcp__docs__fetch' })).waiting, null);
  assert.equal(S.reduce(sub, ev('denied', { agent: 'a1', id: 'r1', tool: 'mcp__docs__fetch' })).waiting, null);
  const older = S.reduce(sub, ev('post', { agent: 'a1', id: 'r0', tool: 'Read', t: sub.local.keysAt - 1 }));
  assert.equal(older.waiting, 'keys');
});

test('a new Claude Code process clears what the old one left behind', () => {
  const resumed = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }), ev('exit', { code: 1 }), ev('session', { session: 's', source: 'resume' }), ev('prompt', { task: 'y' }), ev('pre', { id: 't1', tool: 'Bash', say: 'Running the tests' })]);
  assert.equal(resumed.state, 'working');
  assert.deepEqual([resumed.local.exited, resumed.local.exitCode], [false, null]);
  const fresh = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }), ev('exit', { code: 1 }), ev('session', { session: 's', source: 'resume' })]);
  assert.deepEqual([fresh.state, fresh.failed, fresh.mainFailed], ['idle', '', '']);
  const crashed = fold([
    ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }),
    ev('pre', { id: 'b1', tool: 'Bash', say: 'Serving the app', bg: true }), ev('post', { id: 'b1', tool: 'Bash', bg: true, bgId: 'bg1' }),
    ev('pre', { id: 't2', tool: 'Bash', say: 'Running the tests' }), ev('notify', { kind: 'permission_prompt' }),
    ev('session', { session: 's2', source: 'startup' }),
  ]);
  assert.deepEqual(crashed.local.inFlight, {});
  assert.deepEqual([crashed.state, crashed.waiting, crashed.doing], ['idle', null, '']);
  assert.ok(crashed.satellites.every(x => x.state === 'stopped'));
  assert.equal(stateOf(crashed, {}, crashed.at + 24 * 3600 * 1000).state, 'idle');
  const cleared = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }), ev('pre', { id: 'b1', tool: 'Bash', say: 'Serving', bg: true }), ev('session', { session: 's', source: 'clear' })]);
  assert.equal(cleared.satellites[0].state, 'running');
});

test('lines whose names match what every object has are ignored', () => {
  const s = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' })]);
  for (const odd of [ev('toString'), ev('valueOf'), ev('hasOwnProperty'), ev('task', { plan: { op: 'valueOf' } }), ev('task', { plan: { op: 'constructor', taskId: '1' } })]) assert.equal(S.reduce(s, odd), s, odd.e);
  const failed = S.reduce(s, ev('stopfail', { err: 'constructor' }));
  assert.equal(typeof failed.mainFailed, 'string');
  assert.match(failed.mainFailed, /error/);
  const bg = fold([ev('pre', { id: 'b1', tool: 'Bash', say: 'Serving', bg: true }), ev('post', { id: 'b1', tool: 'Bash', bg: true, bgId: 'bg1' }), ev('bgend', { bgId: 'bg1', status: 'constructor' })], s);
  assert.equal(bg.satellites[0].state, 'done');
  assert.equal(S.reduce(s, ev('fail', { id: 'constructor', tool: 'Bash' })).done[0], 'A step did not work.');
});

test('keys gives keys until the main agent moves on', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('notify', { kind: 'permission_prompt' })]);
  assert.equal(s.state, 'keys');
  assert.equal(s.waiting, 'keys');
  const moved = S.reduce(s, ev('pre', { id: 't1', tool: 'Read', say: 'Reading a file' }));
  assert.equal(moved.state, 'working');
  assert.equal(moved.waiting, null);
  assert.equal(S.reduce(s, ev('notify', { kind: 'idle_prompt' })).state, 'keys');
  assert.equal(fold([ev('prompt', { task: 'x' }), ev('notify', { kind: 'elicitation_dialog' })]).waiting, 'keys');
});

test('stopfail gives mainFailed and the failed state', () => {
  const s = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }), ev('stopfail', { err: 'limit' })]);
  assert.equal(s.state, 'failed');
  assert.match(s.mainFailed, /^[A-Z].*\.$/);
  assert.match(s.mainFailed, /limit/i);
  assert.equal(s.failed, s.mainFailed);
  assert.match(fold([ev('prompt', { task: 'x' }), ev('stopfail', { err: 'auth' })]).mainFailed, /sign in/i);
  assert.match(fold([ev('prompt', { task: 'x' }), ev('stopfail', { err: 'other' })]).mainFailed, /error/i);
  assert.equal(S.reduce(s, ev('prompt', { task: 'again' })).mainFailed, '');
});

test('exit with a non-zero code or before any session gives failed', () => {
  const crashed = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }), ev('exit', { code: 3 })]);
  assert.equal(crashed.state, 'failed');
  assert.match(crashed.failed, /stopped unexpectedly/);
  assert.match(crashed.failed, /3/);
  const early = fold([ev('exit', { code: 0 })]);
  assert.equal(early.state, 'failed');
  const clean = fold([ev('session', { session: 's', source: 'startup' }), ev('exit', { code: 0 })]);
  assert.equal(clean.state, 'idle');
  assert.equal(clean.failed, '');
});

test('out-of-order lines fold correctly', () => {
  const late = fold([ev('prompt', { task: 'x', t: 100000 }), ev('post', { id: 'r1', tool: 'Read', ok: true, t: 130000 }), ev('pre', { id: 'r1', tool: 'Read', say: 'Reading the price list', t: 120000 })]);
  assert.deepEqual(late.local.inFlight, {});
  assert.equal(late.doing, '');
  assert.equal(stateOf(late, {}, 130000 + 10 * 60 * 1000).state, 'idle');
  const afterStop = fold([ev('prompt', { task: 'x', t: 100 }), ev('stop', { t: 200 }), ev('pre', { id: 'r2', tool: 'Read', say: 'Reading a file', t: 150 })]);
  assert.deepEqual(afterStop.local.inFlight, {});
  assert.equal(afterStop.doing, '');
  assert.equal(afterStop.state, 'done');
  const s = fold([
    ev('prompt', { task: 'x', t: 100 }),
    ev('post', { id: 't1', tool: 'Read', ok: true, t: 130 }),
    ev('pre', { id: 't1', tool: 'Read', say: 'Reading a file', t: 120 }),
    ev('stop', { t: 200 }),
    ev('post', { id: 't2', tool: 'Grep', ok: true, t: 150 }),
    ev('pre', { id: 't2', tool: 'Grep', say: 'Searching the code', t: 140 }),
    ev('substop', { agent: 'a1', t: 190 }),
    ev('substart', { agent: 'a1', atype: 'Explore', t: 160 }),
  ]);
  assert.equal(Object.keys(s.local.inFlight).length, 0);
  assert.equal(s.satellites.find(x => x.id === 'a1').state, 'done');
  assert.equal(s.state, 'done');
  assert.equal(s.doing, '');
  assert.equal(s.at, 200);
});

test('reduce never changes its input and ignores lines it cannot use', () => {
  const start = deepFreeze(fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'b1', tool: 'Bash', say: 'Building', bg: true })]));
  const next = S.reduce(start, ev('post', { id: 'b1', tool: 'Bash', bg: true, bgId: 'bg1' }));
  assert.notEqual(next, start);
  assert.equal(start.satellites[0].state, 'running');
  for (const bad of [null, 'text', {}, { e: 'nope', t: 5 }, { e: 'pre' }, { e: 'pre', t: 'soon' }]) assert.equal(S.reduce(start, bad), start);
});

test('plan: TaskCreate, TaskCreated, TaskUpdate and deletions give n of m', () => {
  const s = fold([
    ev('prompt', { task: 'x' }),
    ev('pre', { id: 'c1', tool: 'TaskCreate', say: 'Planning', plan: { op: 'create', subject: 'Add the line item table' } }),
    ev('task', { plan: { op: 'create', taskId: '1', subject: 'Add the line item table' } }),
    ev('task', { plan: { op: 'create', taskId: '2', subject: 'Move tax to the summary' } }),
    ev('task', { plan: { op: 'create', taskId: '3', subject: 'Run the tests' } }),
  ]);
  assert.deepEqual(s.step, { n: 0, of: 3 });
  const done1 = S.reduce(s, ev('post', { id: 'u1', tool: 'TaskUpdate', plan: { op: 'update', taskId: '1', status: 'completed' } }));
  assert.deepEqual(done1.step, { n: 1, of: 3 });
  assert.ok(done1.done.includes('Add the line item table.'));
  const again = S.reduce(done1, ev('task', { plan: { op: 'complete', taskId: '1', subject: 'Add the line item table' } }));
  assert.deepEqual(again.step, { n: 1, of: 3 });
  assert.equal(again.done.filter(d => d.startsWith('Add the line')).length, 1);
  const deleted = S.reduce(again, ev('post', { id: 'u2', tool: 'TaskUpdate', plan: { op: 'update', taskId: '3', status: 'deleted' } }));
  assert.deepEqual(deleted.step, { n: 1, of: 2 });
  const removed = S.reduce(deleted, ev('task', { plan: { op: 'delete', taskId: '2' } }));
  assert.deepEqual(removed.step, { n: 1, of: 1 });
  const completedOnly = fold([ev('task', { plan: { op: 'complete', taskId: '9', subject: 'Ship it' } })]);
  assert.deepEqual(completedOnly.step, { n: 1, of: 1 });
});

test('plan: TodoWrite replaces the list and a clear session drops the plan', () => {
  const todo = (...states) => ev('pre', { id: 'w' + clock, tool: 'TodoWrite', say: 'Updating the plan', plan: { op: 'todo', todos: states.map(x => ({ s: x })) } });
  const s = fold([ev('prompt', { task: 'x' }), todo('completed', 'in_progress', 'pending')]);
  assert.deepEqual(s.step, { n: 1, of: 3 });
  const s2 = S.reduce(s, todo('completed', 'completed', 'pending', 'pending'));
  assert.deepEqual(s2.step, { n: 2, of: 4 });
  assert.equal(S.reduce(s2, todo()).step, null);
  assert.equal(S.reduce(s2, ev('session', { session: 's2', source: 'clear' })).step, null);
  assert.equal(fold([ev('prompt', { task: 'x' })]).step, null);
});

test('spec line 82: running shells keep the orb working while a question still shows', () => {
  const s = fold([
    ev('prompt', { task: 'x' }),
    ev('pre', { id: 's1', tool: 'Bash', say: 'Building the app', bg: true }),
    ev('post', { id: 's1', tool: 'Bash', bg: true, bgId: 'b1' }),
    ev('pre', { id: 's2', tool: 'PowerShell', say: 'Watching the server', bg: true }),
    ev('post', { id: 's2', tool: 'PowerShell', bg: true, bgId: 'b2' }),
    ev('stop', { questions: ['Should I also update the tax table?'] }),
  ]);
  const st = stateOf(s, {}, s.at + 5 * 60 * 1000);
  assert.equal(st.state, 'working');
  assert.equal(st.waiting, 'question');
  assert.equal(st.question, 'Should I also update the tax table?');
  assert.equal(S.countsLine(S.counts(s)), '2 shells running');
  const ended = fold([ev('bgend', { bgId: 'b1', status: 'completed' }), ev('bgend', { bgId: 'b2', status: 'completed' })], s);
  assert.equal(ended.state, 'question');
});

test('spec line 82: with nothing running, failed > keys > question > done > idle', () => {
  const asked = fold([ev('session', { session: 's', source: 'startup' }), ev('prompt', { task: 'x' }), ev('pre', { id: 'q', tool: 'AskUserQuestion', ask: 'Which one?', options: ['A', 'B'] })]);
  const keys = S.reduce(asked, ev('notify', { kind: 'permission_prompt' }));
  const failed = S.reduce(keys, ev('stopfail', { err: 'other' }));
  assert.equal(S.empty(ORB).state, 'idle');
  assert.equal(fold([ev('prompt', { task: 'x' }), ev('stop', {})]).state, 'done');
  assert.equal(asked.state, 'question');
  assert.equal(keys.state, 'keys');
  assert.equal(failed.state, 'failed');
  const both = S.reduce(failed, ev('notify', { kind: 'permission_prompt' }));
  assert.deepEqual([both.state, both.waiting], ['failed', 'keys']);
});

test('spec line 82: done only when the main agent and every satellite are done', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('substart', { agent: 'a1', atype: 'general-purpose' }), ev('pre', { id: 'b', tool: 'Bash', say: 'Building', bg: true }), ev('post', { id: 'b', tool: 'Bash', bg: true, bgId: 'bb' }), ev('stop', {})]);
  assert.equal(s.state, 'working');
  const agentDone = S.reduce(s, ev('substop', { agent: 'a1' }));
  assert.equal(agentDone.state, 'working');
  const allDone = S.reduce(agentDone, ev('bgend', { bgId: 'bb', status: 'completed' }));
  assert.equal(allDone.state, 'done');
});

test('90 quiet seconds with nothing in flight is idle, and an ended terminal is never working', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 't1', tool: 'Read', say: 'Reading' }), ev('post', { id: 't1', tool: 'Read' })]);
  assert.equal(stateOf(s, {}, s.at + 89 * 1000).state, 'working');
  assert.equal(stateOf(s, {}, s.at + 90 * 1000).state, 'idle');
  const inFlight = S.reduce(s, ev('pre', { id: 't2', tool: 'Bash', say: 'Running the tests' }));
  assert.equal(stateOf(inFlight, {}, inFlight.at + 600 * 1000).state, 'working');
  assert.notEqual(stateOf(inFlight, { ended: true }, inFlight.at).state, 'working');
  const exited = S.reduce(inFlight, ev('exit', { code: 0 }));
  assert.notEqual(exited.state, 'working');
  assert.ok(exited.satellites.every(x => x.state !== 'running'));
});

test('an interrupted tool ends the turn without a done or failed state', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 't1', tool: 'Bash', say: 'Running the tests' }), ev('fail', { id: 't1', tool: 'Bash', intr: true })]);
  assert.equal(s.state, 'idle');
  assert.equal(s.satellites[0].state, 'stopped');
});

test('minutes count the working time of every turn', () => {
  const s = fold([ev('prompt', { task: 'x', t: 10000 }), ev('stop', { t: 10000 + 120000 }), ev('prompt', { task: 'y', t: 500000 })]);
  assert.equal(stateOf(s, {}, 500000 + 60000).minutes, 3);
});

test('countsLine says shells, agents and mixed counts in plain words', () => {
  const c = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });
  assert.equal(S.countsLine(c(0, 0, 1, 0)), '1 shell running');
  assert.equal(S.countsLine(c(0, 0, 2, 0)), '2 shells running');
  assert.equal(S.countsLine(c(3, 2, 0, 0)), '3 running, 2 done');
  assert.equal(S.countsLine(c(2, 0, 1, 0)), '2 agents and 1 shell running');
  assert.equal(S.countsLine(c(1, 2, 1, 1)), '1 agent and 1 shell running, 3 done');
  assert.equal(S.countsLine(c(0, 2, 0, 0)), '2 done');
  assert.equal(S.countsLine(c(0, 0, 0, 4)), '4 shells done');
  assert.equal(S.countsLine(c(0, 1, 0, 1)), '1 agent and 1 shell done');
  assert.equal(S.countsLine(c(0, 0, 0, 0)), '');
  assert.equal(S.countsLine(undefined), '');
});

test('publicView keeps only public keys, caps satellites and drops code, secrets and paths', () => {
  let s = fold([ev('prompt', { task: 'x' })]);
  for (let i = 0; i < 45; i++) s = S.reduce(s, i % 3 ? ev('substart', { agent: 'a' + i, atype: 'Explore' }) : ev('pre', { id: 'sh' + i, tool: 'Bash', say: 'Running step ' + i + ' of the long build that has a very long description here', bg: true }));
  s = { ...s, doing: 'const x = require("fs");', done: ['Moved tax to the summary row.', 'Saved the key ' + fakeKey(ANT + '-api03-', 40) + '.', 'Wrote ' + winPath('work', 'notes.txt') + ' for later.'], question: 'Is ' + homePath('data', 'file.csv') + ' the right file?', touching: { project: 'restomo', areas: ['apps/web'], files: ['apps/web/a.ts', winPath('x.ts').replace(/\\/g, '/'), '../up.ts'] }, tokens: 48210 };
  const v = S.publicView(s);
  for (const k of Object.keys(v)) assert.ok(S.PUBLIC_KEYS.includes(k) || k === 'satellites' || k === 'more', 'unexpected key ' + k);
  assert.equal(v.local, undefined);
  assert.equal(v.satellites.length, 40);
  assert.equal(v.more.agents + v.more.shells, 5);
  for (const sat of v.satellites) {
    assert.deepEqual(Object.keys(sat).sort(), ['kind', 'minutes', 'model', 'say', 'state']);
    assert.ok(sat.say.length <= 60);
  }
  assert.equal(v.doing, '');
  assert.deepEqual(v.done[0], 'Moved tax to the summary row.');
  const json = JSON.stringify(v);
  assert.ok(!json.includes(ANT));
  assert.ok(!json.includes('Users') && !json.includes(['home', 'pat'].join('/')));
  assert.deepEqual(v.touching.files, ['apps/web/a.ts']);
  assert.equal(v.tokens, 48210);
  assert.deepEqual(v.sats, S.counts(s));
});

test('a turn\'s summary (the sum line after its Stop) is kept until the next prompt, and its public view carries it plain', () => {
  let s = fold([ev('prompt', { task: 'Fix the tax' }), ev('stop')]);
  s = S.reduce(s, ev('sum', { of: s.at, text: 'Tax now rounds half up on the summary row.', tok: 900 }));
  assert.equal(s.summary, 'Tax now rounds half up on the summary row.');
  assert.equal(S.publicView(s).summary, 'Tax now rounds half up on the summary row.');
  assert.ok(S.PUBLIC_KEYS.includes('summary'));
  const secret = S.reduce(s, ev('sum', { of: s.at, text: 'Saved the key ' + fakeKey(ANT + '-api03-', 40) + '.' }));
  assert.equal(secret.summary, '', 'a summary with a key is not kept');
  const path = S.reduce(s, ev('sum', { of: s.at, text: 'Wrote ' + winPath('work', 'notes.txt') + ' for later.' }));
  assert.ok(!JSON.stringify(S.publicView(path)).includes('Users'), 'no user folder leaves the computer');
  assert.equal(S.reduce(s, ev('prompt', { task: 'Next' })).summary, '', 'a new turn has none yet');
  assert.equal(S.empty(ORB).summary, '');
});

test('publicView gives null for personal orbs and anything that is not a status', () => {
  assert.equal(S.publicView(S.empty({ ...ORB, workspace: 'personal' })), null);
  assert.equal(S.publicView(null), null);
  assert.ok(S.publicView(S.empty(ORB)));
});

test('the text helpers spot code and secrets but keep plain sentences', () => {
  const { looksLikeCode, looksSecret, stripPaths, safeText } = S.text;
  for (const code of ['const a = 1;', 'npm test && git push', 'foo(bar)', '`ls`', '<div>', 'x => x', '$ rm -rf build', 'git push --force']) assert.ok(looksLikeCode(code), code);
  for (const plain of ['Running the tests (unit and e2e).', 'Moved tax to the summary row.', 'Step 3 of 7: wiring the totals.']) assert.ok(!looksLikeCode(plain), plain);
  const secrets = [fakeKey('gh' + 'p_', 36), 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP', ['ey' + 'JhbGciOiJIUzI1NiJ9', 'ey' + 'JzdWIiOiIxIn0', 'abc'].join('.'), 'mail pat' + '@' + 'restomo.com', 'pass' + 'word: hunter22', PEM, 'a'.repeat(10) + '0123456789abcdef'.repeat(2) + '01'];
  for (const secret of secrets) assert.ok(looksSecret(secret), secret);
  assert.ok(!looksSecret('Write to noreply' + '@anthropic.com or team' + '@example.com.'));
  assert.ok(!looksSecret('Moved tax to the summary row.'));
  assert.equal(stripPaths('Saved ' + winPath('notes.txt') + ' and ' + homePath('a', 'b.md') + ' now.'), 'Saved notes.txt and b.md now.');
  assert.equal(safeText('a  b\n c', 120), 'a b c');
  assert.equal(safeText('word '.repeat(40), 20).length <= 20, true);
  assert.equal(safeText(null, 10), '');
});

test('secret detection catches labelled values, AWS secret keys and dotted tokens', () => {
  const { looksSecret, safeText } = S.text;
  // AWS's documented example secret key, and a made-up dotted bot token, built from parts.
  const awsKey = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
  const dotted = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GhIjKl', 'MnOpQrStUvWxYz0123AbCdEfGhI'].join('.');
  const label = (...p) => p.join('');
  const said = [
    label('Set DB_', 'PASSWORD=Winter2026 in the staging env file.'), label('Saved STRIPE_', 'SECRET=rk_test_51HxYz in the vault.'),
    label('Exported AWS_SECRET_', 'ACCESS_KEY ', awsKey, ' for the deploy.'), 'Used ' + awsKey + ' for the deploy.', 'The bot runs on ' + dotted + ' now.',
    label('Set GITHUB_', 'TOKEN: ', 'abc123'), label('my_api_', 'key = x9'),
  ];
  for (const text of said) {
    assert.ok(looksSecret(text), text);
    assert.equal(safeText(text, 120), '', text);
  }
  for (const plain of ['Refreshed the token cache for the session.', 'Rotated the secret afterwards successfully.', 'Editing apps/web/pricebook/items.ts now.', 'Moved tax to the summary row.', 'Checked the password reset page.']) {
    assert.ok(!looksSecret(plain), plain);
  }
  assert.ok(looksSecret(label('__', 'PASSWORD=x9')));
  assert.ok(looksSecret(label('build_', 'TOKEN: x9')));
  assert.ok(!looksSecret('a_'.repeat(300) + 'x'));
});

test('secret detection catches keys that end a sentence or follow a name, and keeps plain relative paths', () => {
  const { looksSecret, safeText } = S.text;
  const awsKey = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
  const dotted = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GhIjKl', 'MnOpQrStUvWxYz0123AbCdEfGhI'].join('.');
  const label = (...p) => p.join('');
  const said = [
    'Used ' + awsKey + '.', 'The bot runs on ' + dotted + '.', 'Set aws_key=' + awsKey + ' in the env.', 'Set aws_key=' + awsKey + '.',
    label('Set SECRET_', 'KEY=abc123 in the env.'), label('Saved STRIPE_SECRET_', 'KEY=rk_test_51Hx in the vault.'),
    label('Set dbPass', 'word=Winter2026 in the env.'), label('Saved client', 'Secret: rk_test_51HxYz in the vault.'),
    label('Saved stripe', 'SecretKey=rk_test_51Hx in the vault.'), label('Set aws', 'SecretAccessKey=abc123 now.'),
  ];
  for (const text of said) {
    assert.ok(looksSecret(text), text);
    assert.equal(safeText(text, 120), '', text);
  }
  // A 40-character relative path of plain words is a path at a sentence end too, and so is a file name.
  const path40 = 'packages/ui/src/Button2/variants/primary';
  assert.equal(path40.length, 40);
  const plain = ['Edited ' + path40 + ' today.', 'Edited ' + path40 + '.', 'Edited ' + path40 + '.ts now.', 'Raised maxTokens: 4000 for the run.', 'Raised max_tokens: 4000 for the run.'];
  for (const text of plain) {
    assert.ok(!looksSecret(text), text);
    assert.equal(safeText(text, 120), text);
  }
  // Keys made from hashes (base64, so '/' and '+' appear) are all still caught: none passes for a plain path.
  const keys = Array.from({ length: 4000 }, (_, i) => crypto.createHash('sha256').update('made-up key ' + i).digest('base64').slice(0, 40))
    .filter(k => k.includes('/') && /[a-z]/.test(k) && /[A-Z]/.test(k) && /\d/.test(k));
  assert.ok(keys.length > 1500, String(keys.length));
  for (const k of keys) assert.ok(looksSecret('Used ' + k + ' today.') && looksSecret('Used ' + k + '.'), k);
});

test('the reducer blanks a text before it clips it, so no field holds a piece of a key', () => {
  const awsKey = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
  const dotted = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GhIjKl', 'MnOpQrStUvWxYz0123AbCdEfGhI'].join('.');
  const long = 'Checked the staging deploy settings and the release notes for the team, then stored the new key ' + awsKey + ' in the vault.';
  const pieces = [awsKey.slice(0, 8), dotted.slice(0, 12)];
  const s = fold([
    ev('prompt', { task: long }), ev('pre', { id: 't1', tool: 'Bash', say: long }), ev('pre', { id: 'sh1', tool: 'Bash', say: long, bg: true }),
    ev('pre', { id: 'q1', tool: 'AskUserQuestion', ask: long, options: ['The bot runs on ' + dotted + ' for now', 'Keep it'] }),
    ev('substart', { agent: 'a1', atype: 'Explore', model: long }), ev('stop', { did: [long, 'Moved tax to the summary row.'], questions: [long] }),
  ]);
  const json = JSON.stringify(s);
  for (const piece of pieces) assert.ok(!json.includes(piece), `a piece of a key is kept: ${piece}`);
  assert.deepEqual(s.done, ['Moved tax to the summary row.']);
  assert.equal(s.local.task, '');
  assert.equal(s.satellites.find(x => x.id === 'sh1').say, '');
  assert.ok(!JSON.stringify(S.publicView(s)).includes(pieces[0]));
});

test('fused and quoted secret names and keys that look like paths never reach the public view', () => {
  const label = (...p) => p.join('');
  const slashKey = ['', 'wJalrXUtnFEMI', 'K7MDENGbPxRfiCYEXAMPLEKEY'].join('/');
  const texts = [label('Set PGPASS', 'WORD=Winter2026 for the run.'), label('Wrote {"pass', 'word": "Winter2026"} to the file.'), 'Used ' + slashKey + ' for the deploy.'];
  for (const text of texts) {
    const v = S.publicView({ ...S.empty(ORB), doing: text, done: [text] });
    assert.equal(v.doing, '', text);
    assert.deepEqual(v.done, [], text);
  }
});

test('stripPaths keeps spaced, OneDrive and bare home folders on the computer', () => {
  const { stripPaths, safeText } = S.text;
  const spaced = ['C:', 'Users', 'Pat Lee', 'code', 'restomo', 'apps', 'x.ts'].join('\\');
  assert.equal(stripPaths('Editing ' + spaced + ' now.'), 'Editing x.ts now.');
  assert.equal(stripPaths('Editing ' + ['', 'Users', 'Pat Lee', 'code', 'x.ts'].join('/') + ' now.'), 'Editing x.ts now.');
  const drive = ['C:', 'Users', 'pat', 'OneDrive - Contoso Ltd', 'Documents', 'plan.docx'].join('\\');
  assert.equal(stripPaths('Read ' + drive + ' first.'), 'Read plan.docx first.');
  assert.equal(safeText('Cleaned up ' + ['C:', 'Users', 'patlee'].join('\\') + ' after the run.', 120), 'Cleaned up after the run.');
  assert.equal(safeText('Cleaned up ' + ['', 'home', 'patlee'].join('/') + ' after the run.', 120), 'Cleaned up after the run.');
  assert.equal(safeText('Cleaned up ' + ['C:', 'Users', 'patlee', ''].join('\\') + ' after the run.', 120), 'Cleaned up after the run.');
  assert.equal(stripPaths('Copied ' + ['C:', 'temp', 'a.txt'].join('\\') + ' and then ' + ['D:', 'b', 'c.txt'].join('\\') + ' later.'), 'Copied a.txt and then c.txt later.');
  const json = JSON.stringify(S.publicView({ ...S.empty(ORB), doing: 'Editing ' + spaced + ' now.', done: ['Cleaned up ' + ['C:', 'Users', 'patlee'].join('\\') + ' after the run.'] }));
  assert.ok(!json.includes('Pat') && !json.includes('patlee') && !json.includes('Users'), json);
});

test('publicView keeps timestamped migration files in touching and drops token-named ones', () => {
  const files = ['supabase/migrations/20241201123456_add_estimates_table.sql', 'db/migrate/20241201123456_add_estimates_to_jobs.rb', 'keys/' + 'a'.repeat(10) + '0123456789abcdef'.repeat(2) + '.txt', 'apps/web/a.ts'];
  const v = S.publicView({ ...S.empty(ORB), touching: { project: 'restomo', areas: ['supabase/migrations', 'db/migrate'], files } });
  assert.deepEqual(v.touching.files, [files[0], files[1], files[3]]);
  assert.deepEqual(v.touching.areas, ['supabase/migrations', 'db/migrate']);
  assert.ok(S.text.isRelPath('supabase/migrations/20241201123456_add_estimates_table.sql'));
});

// An orb brought back after a restart keeps what names it (parts/20-status.js reads its old status.json for this).
test('carry keeps the name, project, task and title of the same orb from a v2 status', () => {
  const fresh = S.empty(ORB);
  const had = { v: 2, id: ORB.id, name: 'Wire the room quantities', touching: { project: 'restomo' }, local: { task: 'Estimate lines', title: 'Room quantities' }, state: 'done' };
  const back = S.carry(fresh, had, 40);
  assert.equal(back.name, 'Wire the room quantities');
  assert.equal(back.touching.project, 'restomo');
  assert.equal(back.local.task, 'Estimate lines');
  assert.equal(back.local.title, 'Room quantities');
  assert.equal(back.state, fresh.state);
  assert.equal(fresh.name, S.empty(ORB).name, 'the fresh status is not changed');
});

test('carry ignores another orb, an older version, a broken file and a secret-looking name', () => {
  const fresh = S.empty(ORB);
  assert.equal(S.carry(fresh, { v: 2, id: 'pc1_other', name: 'Other' }, 40), fresh);
  assert.equal(S.carry(fresh, { v: 1, id: ORB.id, name: 'Old' }, 40), fresh);
  assert.equal(S.carry(fresh, null, 40), fresh);
  assert.equal(S.carry({ ...fresh, id: '' }, { v: 2, id: '', name: 'No id' }, 40).name, fresh.name);
  assert.equal(S.carry(fresh, { v: 2, id: ORB.id, name: fakeKey(ANT + '-api03-', 60) }, 40).name, '');
});

// ---------- each orb's own colour and number, its numbered name, and answers that never rename it ----------
const NUMBERED = { ...ORB, name: '', color: '#1364B0', number: 1 };

test('empty holds the orb\'s own colour and number, checked, and publicView carries them', () => {
  const s = S.empty(NUMBERED);
  assert.deepEqual([s.color, s.number], ['#1364b0', 1]);
  assert.deepEqual([S.empty({ ...ORB, color: 'blue', number: 1.5 }).color, S.empty({ ...ORB, color: 'blue', number: 1.5 }).number], ['', 0]);
  const v = S.publicView(s);
  assert.deepEqual([v.color, v.number], ['#1364b0', 1]);
  assert.ok(S.PUBLIC_KEYS.includes('color') && S.PUBLIC_KEYS.includes('number'));
  const bad = S.publicView({ ...s, color: 'url(x)', number: -3 });
  assert.deepEqual([bad.color, bad.number], ['', 0]);
});

test('an orb with nothing to be named from is numbered, and its first prompt that says enough names it', () => {
  const started = fold([ev('session', { session: 's1', source: 'startup' })], S.empty(NUMBERED));
  assert.equal(started.name, 'Fable 1');
  for (const vague of ['hi', 'ji', 'yes', '/compact', 'hey claude']) {
    assert.equal(fold([ev('prompt', { task: vague }), ev('stop', {})], started).name, 'Fable 1', vague);
  }
  assert.equal(fold([ev('prompt', { task: 'Add the storm items to the price book' })], started).name, 'Add the storm items to the price book');
  assert.equal(fold([ev('session', { source: 'startup' })], S.empty({ ...NUMBERED, number: 2 })).name, 'Fable 2');
});

test('Sam\'s orb: "ji", "wheres the head model", a question, then "lead agent" never names it Lead agent', () => {
  const asked = () => ev('stop', { questions: ['Do you mean the lead agent, or a file?'] });
  const steps = [ev('session', { session: 's1', source: 'startup' }), ev('prompt', { task: 'ji' }), ev('stop', {})];
  const afterJi = fold(steps, S.empty(NUMBERED));
  assert.equal(afterJi.name, 'Fable 1', 'a stray word is too vague to name it');
  const named = fold([ev('prompt', { task: 'wheres the head model' }), asked()], afterJi);
  assert.equal(named.name, 'Wheres the head model', 'a vague task gives way to the first prompt that names it');
  assert.equal(named.waiting, 'question');
  const answered = fold([ev('prompt', { task: 'lead agent' }), ev('stop', {})], named);
  assert.deepEqual([answered.name, answered.local.task], ['Wheres the head model', 'wheres the head model']);
  // The same with "ji" answered by a question first: the answer names nothing, so it stays numbered.
  const askedFirst = fold([ev('session', { source: 'startup' }), ev('prompt', { task: 'ji' }), ev('stop', { questions: ['What did you mean?'] }),
    ev('prompt', { task: 'wheres the head model' }), asked(), ev('prompt', { task: 'lead agent' })], S.empty(NUMBERED));
  assert.equal(askedFirst.name, 'Fable 1');
});

test('a prompt that answers the orb\'s question or picker never renames it or changes its task, however it reads', () => {
  const work = 'Fix the layout of the estimates tab so it matches the scan';
  const s1 = fold([ev('prompt', { task: work }), ev('stop', { questions: ['Should the totals move too?'] })], S.empty(NUMBERED));
  const s2 = fold([ev('prompt', { task: 'Add the storm items to the price book and wire the totals into the report' })], s1);
  assert.deepEqual([s2.name, s2.local.task], [s1.name, work], 'it takes up the question\'s own words, so it answers it');
  const picker = fold([ev('prompt', { task: 'Build the export page for estimates' }), ev('pre', { id: 'ask1', tool: 'AskUserQuestion', ask: 'Which format?', options: ['CSV', 'PDF'] })], S.empty(NUMBERED));
  const s3 = fold([ev('prompt', { task: 'Use the PDF one, and print the summary page on one sheet' })], picker);
  assert.deepEqual([s3.name, s3.local.task], ['Build the export page for estimates', 'Build the export page for estimates']);
  const free = fold([ev('stop', {}), ev('prompt', { task: 'Make the summary page print on one sheet' })], s3);
  assert.equal(free.name, 'Make the summary page print on one sheet', 'once nothing is asked, a new request renames it');
});

// A reviewer's sequence: style.md has every orb end finished work with a Questions section when it has open questions,
// so a new request after one must still move the orb on.
test('a new request after a stop that asked something moves the orb on, and an answer does not', () => {
  const asked = fold([ev('session', { source: 'startup' }), ev('prompt', { task: 'Fix the login bug on the estimates page' }),
    ev('stop', { questions: ['Should the session last longer than a day?'] })], S.empty(NUMBERED));
  const moved = fold([ev('prompt', { task: 'Now add the storm items to the price book' })], asked);
  assert.deepEqual([moved.name, moved.local.task], ['Add the storm items to the price book', 'Now add the storm items to the price book']);
  for (const answer of ['Yes, make it last a week', 'no', 'a week', 'Keep the session as it is and log it out at midnight']) {
    const kept = fold([ev('prompt', { task: answer })], asked);
    assert.deepEqual([kept.name, kept.local.task], ['Fix the login bug on the estimates page', 'Fix the login bug on the estimates page'], answer);
  }
  const picked = fold([ev('pre', { id: 'ask2', tool: 'AskUserQuestion', ask: 'Which page?', options: ['Estimates', 'Summary'] }),
    ev('prompt', { task: 'Summary' })], asked);
  assert.equal(picked.name, 'Fix the login bug on the estimates page');
});

test('a stop that ends on a plain question, with no Questions section, is asking too, and its answer never names the orb', () => {
  const plain = q => ev('stop', { asks: q });
  const lead = fold([ev('session', { source: 'startup' }), ev('prompt', { task: 'ji' }), plain('Do you mean the lead agent, or a file?'),
    ev('prompt', { task: 'lead agent' }), ev('stop', {})], S.empty(NUMBERED));
  assert.deepEqual([lead.name, lead.local.task], ['Fable 1', 'ji']);
  const stopped = fold([ev('prompt', { task: 'ji' }), plain('Did you mean to carry on with the estimates, or start something new?')], S.empty(NUMBERED));
  assert.deepEqual([stopped.state, stopped.waiting, stopped.question], ['done', null, ''], 'a plain question changes nothing the orb shows');
  assert.equal(fold([ev('prompt', { task: 'something new' })], stopped).name, 'Fable 1');
  const work = fold([ev('prompt', { task: 'ji' }), plain('What should I work on?'), ev('prompt', { task: 'Add the storm items to the price book' })],
    S.empty(NUMBERED));
  assert.equal(work.name, 'Add the storm items to the price book', 'work asked for in answer to "what should I work on" names it');
  const after = fold([ev('stop', {}), ev('prompt', { task: 'lead agent' })], lead);
  assert.equal(after.local.asked, '', 'the next prompt ends the plain question');
  assert.equal(fold([plain(42)], S.empty(NUMBERED)).local.asked, '');
});

test('small talk names nothing, and gives way to the next prompt that says more', () => {
  for (const first of ['testing', 'can you hear me', 'hey how are you', 'one two three']) {
    const s = fold([ev('session', { source: 'startup' }), ev('prompt', { task: first }), ev('stop', {})], S.empty(NUMBERED));
    assert.equal(s.name, 'Fable 1', first);
    assert.equal(fold([ev('prompt', { task: 'wheres the head model' })], s).name, 'Wheres the head model', first);
  }
});

test('renameFrom keeps the name an orb carried when its saved lines are missing or start partway through', () => {
  const work = 'Add the storm items to the price book';
  const carried = deepFreeze({ ...S.empty(NUMBERED), name: work, local: { ...S.empty(NUMBERED).local, task: work } });
  assert.equal(S.renameFrom(carried, []).name, work, 'no saved lines');
  const rotated = [ev('prompt', { task: 'yes go ahead' }), ev('stop', {})];
  assert.equal(S.renameFrom(carried, rotated).name, work, 'a log moved to .1 whose oldest kept prompt is a reply');
  assert.equal(S.renameFrom(carried, [...rotated, ev('prompt', { task: 'Fix the tax rounding on the summary' })]).name, 'Fix the tax rounding on the summary');
  const titled = { ...S.empty(NUMBERED), name: 'Room quantities', local: { ...S.empty(NUMBERED).local, task: 'x', title: 'Room quantities' } };
  assert.equal(S.renameFrom(titled, []).name, 'Room quantities', 'a titled orb with no saved lines');
  const fresh = [ev('session', { source: 'startup' }), ev('prompt', { task: 'yes go ahead' })];
  assert.equal(S.renameFrom(carried, fresh).name, 'Fable 1', 'a log that starts at its first session is replayed from nothing');
});

test('renameFrom names a restored orb again from its saved events by today\'s rules, once', () => {
  const carried = { ...S.empty(NUMBERED), name: 'Lead agent', local: { ...S.empty(NUMBERED).local, task: 'lead agent' } };
  const log = [ev('session', { source: 'startup' }), ev('prompt', { task: 'ji' }), ev('stop', {}), ev('prompt', { task: 'wheres the head model' }),
    ev('pre', { id: 't1', tool: 'Bash', say: 'Looking' }), ev('stop', { questions: ['Do you mean the lead agent, or a file?'] }),
    ev('prompt', { task: 'lead agent' }), ev('stop', {}), null, 'not an event', { e: 'prompt' }];
  deepFreeze(carried);
  const back = S.renameFrom(carried, log);
  assert.deepEqual([back.name, back.local.task], ['Wheres the head model', 'wheres the head model']);
  assert.deepEqual([back.color, back.number, back.id], [carried.color, carried.number, carried.id], 'its colour, number and id stay');
  assert.deepEqual(back.satellites, [], 'only the name, task and title come from the replay');
  const asText = S.renameFrom(carried, [...log.filter(Boolean).map(e => JSON.stringify(e)), '{not json', '']);
  assert.deepEqual([asText.name, asText.local.task], [back.name, back.local.task], 'events.jsonl\'s lines as text name it the same');
  assert.equal(S.renameFrom(carried, []).name, 'Fable 1', 'with nothing saved to name it from, it is numbered');
  assert.equal(S.renameFrom(carried, [ev('prompt', { task: 'ji' })]).name, 'Fable 1');
  const project = { ...carried, touching: { ...carried.touching, project: 'restomo' } };
  assert.equal(S.renameFrom(project, [ev('prompt', { task: 'hi' })]).name, 'Restomo', 'its project still names it');
  assert.equal(S.renameFrom(null, log), null);
});