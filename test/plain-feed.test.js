'use strict';
// The Plain feed's model (lib/plain-feed.js): an orb's conversation folded from its own event lines, with the status
// lib/status.js gives after each line, into a short history: what you asked, its steps with their dots, its plan as
// blocks, its background work, its questions and each turn's summary. Rebuilt from the saved lines at a restart.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/plain-feed.js');
const statusLib = require('../lib/status.js');

const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
let clock = 0;
const at = (ms = 1000) => { clock += ms; return T0 + clock; };

// Each line folded into the status, then the feed, as the status part does.
function play(lines, start = {}) {
  let s = start.status || statusLib.empty({ id: 'patpc_orb1', name: 'Estimates' });
  let feed = start.feed || F.empty();
  for (const ev of lines) {
    s = statusLib.reduce(s, ev, {});
    feed = F.fold(feed, ev, s);
  }
  return { status: s, feed };
}
const kinds = feed => feed.items.map(i => i.k);
const wire = feed => F.wire(feed);
const steps = feed => wire(feed).filter(i => i.k === 'step').map(i => [i.dot, i.text]);

test('a turn: what you asked, a run of reads folded and counted, a command in the past, and the summary with its time', () => {
  clock = 0;
  const p = at();
  const lines = [
    { t: p, e: 'prompt', task: 'Wire the room quantities into the estimate lines' },
    ...[1, 2, 3].flatMap(i => [{ t: at(), e: 'pre', id: `r${i}`, tool: 'Read', say: 'Reading src/rooms.js' }, { t: at(), e: 'post', id: `r${i}`, tool: 'Read', ok: true }]),
    { t: at(), e: 'pre', id: 'e1', tool: 'Edit', say: 'Writing src/estimate-table.js', files: ['C:/work/src/estimate-table.js'] },
    { t: at(), e: 'post', id: 'e1', tool: 'Edit', ok: true, files: ['C:/work/src/estimate-table.js'] },
    { t: at(), e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' },
  ];
  const mid = play(lines);
  assert.deepEqual(kinds(mid.feed), ['you', 'step', 'step', 'step']);
  assert.deepEqual(steps(mid.feed), [['ok', 'Read 3 files'], ['ok', 'Edited the estimate table'], ['run', 'Running the tests']], 'the running step says what it does now');
  assert.deepEqual(F.now(mid.feed), { id: mid.feed.items[3].id, words: 'Running the tests' });
  const stop = { t: at(60000), e: 'stop', did: [] };
  const end = play([{ t: at(), e: 'post', id: 'b1', tool: 'Bash', ok: true }, stop], mid);
  assert.deepEqual(steps(end.feed), [['ok', 'Read 3 files · Edited the estimate table · Ran the tests']], 'a finished turn folds its steps into one counted line');
  const last = wire(end.feed).slice(-1)[0];
  assert.equal(last.k, 'end');
  assert.equal(last.text, '', 'no summary until its line comes');
  assert.equal(last.meta, '1 min');
  assert.equal(F.now(end.feed), null, 'nothing runs after the Stop');
  const sum = F.sumLine(stop, 'I wired the quantities into the lines. The tests pass.\n\n**Did**\n- Ran the tests', 18400);
  assert.deepEqual(sum, { t: stop.t, e: 'sum', of: stop.t, text: 'I wired the quantities into the lines. The tests pass.', tok: 18400 });
  const done = play([sum], end);
  const closing = wire(done.feed).slice(-1)[0];
  assert.equal(closing.text, 'I wired the quantities into the lines. The tests pass.');
  assert.equal(closing.meta, '1 min · 18.4k tokens');
  assert.equal(wire(done.feed)[0].text, 'Wire the room quantities into the estimate lines');
  for (const item of wire(done.feed)) assert.equal(JSON.stringify(item).includes('src/'), false, 'no path anywhere');
});

test('a step that failed is an orange dot of its own, and a run it was in keeps its other calls', () => {
  clock = 0;
  const lines = [
    { t: at(), e: 'prompt', task: 'Look at the rooms' },
    { t: at(), e: 'pre', id: 'r1', tool: 'Read' }, { t: at(), e: 'post', id: 'r1', tool: 'Read', ok: true },
    { t: at(), e: 'pre', id: 'r2', tool: 'Read' }, { t: at(), e: 'fail', id: 'r2', tool: 'Read', ok: false },
    { t: at(), e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' }, { t: at(), e: 'fail', id: 'b1', tool: 'Bash', ok: false },
  ];
  const { feed } = play(lines);
  assert.deepEqual(steps(feed), [['ok', 'Read a file'], ['bad', 'Could not read a file'], ['bad', 'Could not run the tests']]);
  const ended = play([{ t: at(), e: 'stop' }], { feed, status: play(lines).status });
  assert.deepEqual(steps(ended.feed), [['ok', 'Read a file'], ['bad', 'Could not read a file'], ['bad', 'Could not run the tests']], 'failed lines stay their own');
});

test('a step that was not allowed says so, and one the person stopped has a quiet dot, never words saying it happened', () => {
  clock = 0;
  const { feed } = play([
    { t: at(), e: 'prompt', task: 'Ship it' },
    { t: at(), e: 'pre', id: 'd1', tool: 'Bash', say: 'Deploy to prod' }, { t: at(), e: 'denied', id: 'd1', tool: 'Bash' },
    { t: at(), e: 'pre', id: 'r1', tool: 'Read' }, { t: at(), e: 'fail', id: 'r1', tool: 'Read', intr: true },
    { t: at(), e: 'pre', id: 'b2', tool: 'Bash', say: 'Push the branch' }, { t: at(), e: 'post', id: 'b2', tool: 'Bash', ok: false },
  ]);
  assert.deepEqual(steps(feed), [['bad', 'Not allowed to deploy to prod'], ['stop', 'Stopped reading a file'], ['bad', 'Could not push the branch']]);
});

test('a long turn stays short: three finished lines while it works, then one counted line when it ends', () => {
  clock = 0;
  const call = (id, tool, say, files) => [{ t: at(), e: 'pre', id, tool, say, files }, { t: at(), e: 'post', id, tool, ok: true, files }];
  const round = k => [
    ...call(`r${k}a`, 'Read'), ...call(`r${k}b`, 'Read'), ...call(`r${k}c`, 'Read'), ...call(`g${k}`, 'Grep'),
    ...call(`e${k}`, 'Edit', '', ['C:/w/tax-rounding.js']), ...call(`t${k}`, 'Bash', 'Run the tax tests'),
    ...call(`f${k}`, 'Edit', '', ['C:/w/tax-rounding.js']), ...call(`u${k}`, 'Bash', 'Run the tax tests'),
    ...call(`s${k}`, 'Bash', 'Show the git status'), ...call(`c${k}`, 'Bash', 'Commit the fix'),
  ];
  const lines = [{ t: at(), e: 'prompt', task: 'Fix the tax rounding' }, ...round(1), ...round(2), ...round(3)];
  const mid = play(lines);
  const working = steps(mid.feed);
  assert.ok(working.length <= 4, `while it works: ${JSON.stringify(working)}`);
  assert.match(working[0][1], /^Read 9 files · Searched the files 3 times · Edited the tax rounding · Ran \d+ commands$/);
  const done = play([{ t: at(), e: 'stop' }], mid);
  assert.deepEqual(steps(done.feed), [['ok', 'Read 9 files · Searched the files 3 times · Edited the tax rounding · Ran 12 commands']]);
  assert.deepEqual(kinds(done.feed), ['you', 'step', 'end']);
  assert.deepEqual(wire(F.rebuild([...lines, { t: done.feed.items[2].t, e: 'stop' }])), wire(done.feed), 'a rebuild folds the same way');
  const one = play([{ t: at(), e: 'prompt', task: 'Again' }, ...call('x1', 'Bash', 'Run the tax tests'), ...call('x2', 'Bash', 'Run the tax tests'), { t: at(), e: 'stop' }], done);
  assert.deepEqual(steps(one.feed).slice(-1), [['ok', 'Ran the tax tests 2 times']]);
});

test('a command left running in the background keeps a hollow dot in its own turn, and never speaks for the drop', () => {
  clock = 0;
  const started = play([
    { t: at(), e: 'prompt', task: 'Start the server and fix the header' },
    { t: at(), e: 'pre', id: 'sb1', tool: 'Bash', say: 'Start the dev server', bg: true },
    { t: at(), e: 'post', id: 'sb1', tool: 'Bash', ok: true, bg: true, bgId: 'shellX' },
    { t: at(), e: 'pre', id: 'e1', tool: 'Edit', files: ['C:/w/header.js'] }, { t: at(), e: 'post', id: 'e1', tool: 'Edit', ok: true, files: ['C:/w/header.js'] },
    { t: at(), e: 'stop' },
  ]);
  const server = wire(started.feed).find(i => i.k === 'step' && /server/.test(i.text));
  assert.deepEqual([server.dot, server.bg], ['run', true]);
  assert.equal(F.now(started.feed), null, 'after the Stop the drop has no step to stand for');
  const next = play([{ t: at(), e: 'prompt', task: 'Now the footer' }], started);
  assert.equal(F.now(next.feed), null, 'nor at the next turn, before it runs anything');
  const ended = play([{ t: at(), e: 'bgend', bgId: 'shellX', status: 'completed' }], next);
  const after = wire(ended.feed).find(i => i.id === server.id);
  assert.deepEqual([after.dot, after.bg], ['ok', undefined]);
});

test('a workflow its agents named first is one line, and work that vanished with a restart is stopped, never done', () => {
  clock = 0;
  const wf = { taskId: 'wt1', runId: 'run1' };
  const merged = play([
    { t: at(), e: 'prompt', task: 'Update Restomo' },
    { t: at(), e: 'pre', id: 'w1', tool: 'Workflow', say: 'Running a workflow' },
    { t: at(), e: 'substart', agent: 'a1', wf: { taskId: '', runId: 'run1' } },
    { t: at(), e: 'post', id: 'w1', tool: 'Workflow', say: 'Running a workflow: Restomo update', ok: true, bg: true, bgId: 'wt1', wf },
  ]);
  const bg = wire(merged.feed).filter(i => i.k === 'bg');
  assert.deepEqual(bg.map(i => [i.kind, i.label, i.state]), [['workflow', 'Restomo update', 'running']]);
  assert.equal(wire(merged.feed).some(i => i.k === 'step' && /done/.test(i.text)), false, 'no false Workflow done');
  const saved = [
    { t: at(), e: 'prompt', task: 'Review it' },
    { t: at(), e: 'pre', id: 'g1', tool: 'Agent', say: 'Asking a helper: Review the diff', bg: true },
    { t: at(), e: 'post', id: 'g1', tool: 'Agent', ok: true, bg: true, bgId: 'agentQ' },
    { t: at(), e: 'pre', id: 'r9', tool: 'Read' },
  ];
  const rebuilt = F.rebuild(saved);
  const carried = statusLib.empty({ id: 'patpc_orb1', name: 'Estimates' });
  const settled = F.settle(rebuilt, carried);
  assert.deepEqual(wire(settled).filter(i => i.k === 'bg').map(i => i.state), ['stopped']);
  assert.deepEqual(steps(settled), [['stop', 'Stopped reading a file']]);
  const live = F.fold(rebuilt, { t: at(), e: 'session', source: 'resume' }, statusLib.reduce(carried, { t: clock + T0, e: 'session', source: 'resume' }, {}));
  assert.deepEqual(wire(live).filter(i => i.k === 'bg').map(i => i.state), ['stopped'], 'the first live line says the same');
  assert.equal(F.settle(settled, carried), settled, 'settling twice changes nothing');
});

test('a step left running when Claude Code ends is stopped, not finished', () => {
  clock = 0;
  const { feed } = play([{ t: at(), e: 'session', source: 'startup' }, { t: at(), e: 'prompt', task: 'Fix it' },
    { t: at(), e: 'pre', id: 'e1', tool: 'Edit', files: ['C:/w/x1.js'] }, { t: at(), e: 'exit', code: 1 }]);
  assert.deepEqual(steps(feed), [['stop', 'Stopped editing a file']]);
  assert.equal(wire(feed).pop().dot, 'bad', 'the end line says it stopped unexpectedly');
});

test('a plan is one line per turn that updates in place: its title, n of m', () => {
  clock = 0;
  const todos = n => ({ op: 'todo', todos: Array.from({ length: 7 }, (_, i) => ({ s: i < n ? 'completed' : 'pending' })) });
  const lines = [
    { t: at(), e: 'prompt', task: 'Build the estimate' },
    { t: at(), e: 'pre', id: 'p1', tool: 'TodoWrite', plan: todos(0) }, { t: at(), e: 'post', id: 'p1', tool: 'TodoWrite', ok: true, plan: todos(0) },
    { t: at(), e: 'pre', id: 'p2', tool: 'TodoWrite', plan: todos(4) }, { t: at(), e: 'post', id: 'p2', tool: 'TodoWrite', ok: true, plan: todos(4) },
  ];
  const { feed, status } = play(lines);
  const plans = wire(feed).filter(i => i.k === 'plan');
  assert.equal(plans.length, 1);
  assert.deepEqual([plans[0].n, plans[0].of], [4, 7]);
  assert.equal(steps(feed).length, 0, 'updating the plan is not a step');
  const next = play([{ t: at(), e: 'stop' }, { t: at(), e: 'prompt', task: 'Go on' }, { t: at(), e: 'pre', id: 'r1', tool: 'Read' }], { feed, status });
  assert.equal(wire(next.feed).filter(i => i.k === 'plan').length, 1, 'an unchanged plan is not said again');
  const more = play([{ t: at(), e: 'post', id: 'p3', tool: 'TodoWrite', ok: true, plan: todos(5) }], next);
  const again = wire(more.feed).filter(i => i.k === 'plan');
  assert.deepEqual(again.map(i => [i.n, i.of]), [[4, 7], [5, 7]], 'the new turn has its own plan line');
});

test('a plan of tasks takes the step it is on as its title', () => {
  clock = 0;
  const lines = [
    { t: at(), e: 'prompt', task: 'Build it' },
    { t: at(), e: 'post', id: 'c1', tool: 'TaskCreate', ok: true, plan: { op: 'create', taskId: '1', subject: 'Add the line item table' } },
    { t: at(), e: 'post', id: 'c2', tool: 'TaskCreate', ok: true, plan: { op: 'create', taskId: '2', subject: 'Move tax to the summary row' } },
    { t: at(), e: 'post', id: 'u1', tool: 'TaskUpdate', ok: true, plan: { op: 'update', taskId: '1', status: 'completed' } },
  ];
  const plan = wire(play(lines).feed).find(i => i.k === 'plan');
  assert.deepEqual([plan.title, plan.n, plan.of], ['Move tax to the summary row', 1, 2]);
});

test('background work: a workflow counts its agents in place and says when it is done; an agent says it is done by its label', () => {
  clock = 0;
  const lines = [
    { t: at(), e: 'prompt', task: 'Update Restomo' },
    { t: at(), e: 'pre', id: 'w1', tool: 'Workflow', say: 'Running a workflow' },
    { t: at(), e: 'post', id: 'w1', tool: 'Workflow', ok: true, bg: true, bgId: 'wtask', wf: { taskId: 'wtask', runId: 'run1' } },
    ...['a1', 'a2', 'a3'].map(a => ({ t: at(), e: 'substart', agent: a, wf: { taskId: '', runId: 'run1' } })),
    { t: at(), e: 'substop', agent: 'a1', wf: { taskId: '', runId: 'run1' }, did: ['Read the rooms.'] },
    { t: at(), e: 'pre', id: 'g1', tool: 'Agent', say: 'Asking a helper: Review the diff', bg: true },
    { t: at(), e: 'post', id: 'g1', tool: 'Agent', ok: true, bg: true, bgId: 'agentX' },
  ];
  const mid = play(lines);
  const bg = wire(mid.feed).filter(i => i.k === 'bg');
  assert.deepEqual(bg.map(i => [i.kind, i.label, i.state, i.n, i.of]), [['workflow', '', 'running', 1, 3], ['agent', 'Review the diff', 'running', 0, 0]]);
  assert.ok(F.tail(mid.feed).items.some(i => i.k === 'bg'), 'the running work goes with the newest part');
  const near = play([{ t: at(), e: 'bgend', bgId: 'agentX', status: 'completed' }], mid);
  assert.deepEqual(wire(near.feed).filter(i => i.k === 'bg').map(i => i.state), ['running', 'done'], 'near the end the line says it ended in place');
  assert.equal(steps(near.feed).length, 0, 'with no second line');
  const reads = [1, 2, 3, 4, 5, 6, 7].flatMap(i => [{ t: at(), e: 'prompt', task: `Look again ${i}` }]);
  const far = play([...reads, { t: at(), e: 'bgend', bgId: 'wtask', status: 'failed' }], near);
  assert.deepEqual(steps(far.feed).slice(-1), [['bad', 'Workflow failed']], 'a line gone up the feed gets a dot line at the end');
  assert.deepEqual(wire(far.feed).filter(i => i.k === 'bg').map(i => i.state), ['failed', 'done'], 'the lines in place show how each ended');
  assert.equal(wire(far.feed).filter(i => i.k === 'step' && /Asking/.test(i.text)).length, 0, 'calling a helper is not a step');
  const agentFar = play([{ t: at(), e: 'pre', id: 'g2', tool: 'Agent', say: 'Asking a helper: Check the tax table', bg: true },
    { t: at(), e: 'post', id: 'g2', tool: 'Agent', ok: true, bg: true, bgId: 'agentZ' }, ...reads.map(r => ({ ...r, t: at() })), { t: at(), e: 'bgend', bgId: 'agentZ', status: 'completed' }], far);
  assert.deepEqual(steps(agentFar.feed).slice(-1), [['ok', 'Agent done: Check the tax table']]);
});

test('a workflow its post line names shows its name, and its end says it: "Workflow done: Restomo update"', () => {
  clock = 0;
  const wf = { taskId: 'wt9', runId: 'run9' };
  const mid = play([
    { t: at(), e: 'prompt', task: 'Update Restomo' },
    { t: at(), e: 'pre', id: 'w9', tool: 'Workflow', say: 'Running a workflow' },
    { t: at(), e: 'post', id: 'w9', tool: 'Workflow', say: 'Running a workflow: Restomo update', ok: true, bg: true, bgId: 'wt9', wf },
  ]);
  assert.deepEqual(wire(mid.feed).filter(i => i.k === 'bg').map(i => [i.kind, i.label, i.state]), [['workflow', 'Restomo update', 'running']]);
  const later = [1, 2, 3, 4, 5, 6, 7].map(i => ({ t: at(), e: 'prompt', task: `Look again ${i}` }));
  const far = play([...later, { t: at(), e: 'bgend', bgId: 'wt9', status: 'completed' }], mid);
  assert.deepEqual(steps(far.feed).slice(-1), [['ok', 'Workflow done: Restomo update']]);
});

test('a question asked at the end of a turn shows open, then answered at the next prompt; a picker keeps its choices', () => {
  clock = 0;
  const asked = play([{ t: at(), e: 'prompt', task: 'Set up the summary' }, { t: at(), e: 'stop', questions: ['Should overhead sit above tax?'] }]);
  const ask = wire(asked.feed).find(i => i.k === 'ask');
  assert.deepEqual([ask.text, ask.open, ask.options], ['Should overhead sit above tax?', true, []]);
  const answered = play([{ t: at(), e: 'prompt', task: 'Above it' }], asked);
  assert.equal(wire(answered.feed).find(i => i.k === 'ask').open, false);
  const picker = play([{ t: at(), e: 'pre', id: 'q1', tool: 'AskUserQuestion', ask: 'Which way?', options: ['Up', 'Down'] }], answered);
  const open = wire(picker.feed).filter(i => i.k === 'ask').pop();
  assert.deepEqual([open.text, open.options, open.open], ['Which way?', ['Up', 'Down'], true]);
});

test('a turn that failed ends on an orange dot with its sentence', () => {
  clock = 0;
  const { feed } = play([{ t: at(), e: 'prompt', task: 'Deploy' }, { t: at(), e: 'stopfail', err: 'limit' }]);
  const end = wire(feed).pop();
  assert.deepEqual([end.k, end.dot, end.text], ['end', 'bad', 'The usage limit for this account was reached.']);
});

test('what the feed leaves out: steps inside a helper (the helper is its own line), Covort\'s own typed lines, and lines from before the turn', () => {
  clock = 0;
  const { feed } = play([
    { t: at(), e: 'prompt', task: 'Plan the rooms' },
    { t: at(), e: 'pre', id: 's1', tool: 'Read', agent: 'agentY' }, { t: at(), e: 'post', id: 's1', tool: 'Read', ok: true, agent: 'agentY' },
    { t: at(), e: 'pre', id: 'x1', tool: 'ToolSearch' }, { t: at(), e: 'post', id: 'x1', tool: 'ToolSearch', ok: true },
    { t: T0, e: 'prompt', task: 'An old prompt read late' },
    { t: at(), e: 'prompt', task: 'Continue where you left off.' },
  ]);
  assert.deepEqual(kinds(feed), ['you', 'bg', 'you']);
  assert.deepEqual(wire(feed).map(i => i.text || i.kind || i.k), ['Plan the rooms', 'agent', 'you'], 'Covort\'s own line starts a turn with no words');
});

test('the feed keeps the newest 300 items', () => {
  clock = 0;
  const lines = Array.from({ length: 400 }, (_, i) => ({ t: at(), e: 'prompt', task: `Message ${i}` }));
  const { feed } = play(lines);
  assert.equal(feed.items.length, F.MAX_ITEMS);
  assert.equal(wire(feed)[0].text, 'Message 100');
});

test('rebuild gives from the saved lines, as JSON text, the same feed the live lines gave', () => {
  clock = 0;
  const lines = [
    { t: at(), e: 'session', source: 'startup' }, { t: at(), e: 'prompt', task: 'Fix the tax' },
    { t: at(), e: 'pre', id: 'r1', tool: 'Read' }, { t: at(), e: 'post', id: 'r1', tool: 'Read', ok: true },
    { t: at(), e: 'stop' },
  ];
  const sum = { t: lines[4].t, e: 'sum', of: lines[4].t, text: 'Fixed the tax.', tok: 900 };
  const live = play([...lines, sum]).feed;
  const text = [...lines, sum].map(l => JSON.stringify(l));
  assert.deepEqual(wire(F.rebuild([...text, 'not json', ''])), wire(live));
  assert.deepEqual(wire(F.rebuild('nothing')), []);
});

test('the wire form carries no fold state, and the tail is the newest part with the running work', () => {
  clock = 0;
  const lines = Array.from({ length: 80 }, (_, i) => ({ t: at(), e: 'prompt', task: `Message ${i}` }));
  const { feed } = play(lines);
  const tail = F.tail(feed);
  assert.equal(tail.v, 1);
  assert.equal(tail.items.length, F.TAIL);
  assert.equal(tail.from, tail.items[0].id);
  for (const item of wire(feed)) assert.deepEqual(Object.keys(item).sort(), ['id', 'k', 't', 'text']);
});

test('sumLine is null with nothing to say, and takes the Did lines when the reply holds no plain sentence', () => {
  const stop = { t: T0, e: 'stop', did: ['Moved tax to the summary row.'] };
  assert.equal(F.sumLine({ t: T0, e: 'stop' }, '', 0), null);
  assert.equal(F.sumLine({ e: 'stop' }, 'Hi there.', 0), null);
  assert.equal(F.sumLine(stop, '```\ncode\n```', 0).text, 'Moved tax to the summary row.');
  assert.deepEqual(F.sumLine({ t: T0, e: 'stop' }, '', 500), { t: T0, e: 'sum', of: T0, text: '', tok: 500 });
});

test('the phone gets the newest items, with any secret-looking words left out and paths cut', () => {
  const items = [
    // A key and a user folder made up at run time, so no file holds either.
    { id: 'p1', t: 1, k: 'you', text: 'Use the key ' + ['s' + 'k', 'ant', 'abcdefghijklmnopqrstuvwxyz0123'].join('-') + ' for this' },
    { id: 'p2', t: 2, k: 'you', text: 'Look at ' + ['C:', 'Us' + 'ers', 'pat', 'work', 'notes.txt'].join('\\') + ' please' },
    { id: 's1', t: 3, k: 'step', dot: 'ok', text: 'Read a file', doing: 'Reading a file' },
    { id: 'x', t: 4, k: 'nope', text: 'no' },
  ];
  const out = F.phoneItems(items, 30);
  assert.deepEqual(out.map(i => i.id), ['p1', 'p2', 's1']);
  assert.equal(out[0].text, '');
  assert.equal(out[1].text, 'Look at notes.txt please');
  assert.equal(F.phoneItems(items, 1).length, 1);
  assert.deepEqual(F.phoneItems(null), []);
});
