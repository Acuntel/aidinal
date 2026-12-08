'use strict';
// lib/status.js: the main agent, plan steps, the rule of spec line 82, the counts line and the public view.
const test = require('node:test');
const assert = require('node:assert/strict');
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
