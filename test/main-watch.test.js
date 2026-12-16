'use strict';
// What the main orb is doing (lib/main-watch.js), read from its own folder as its hooks, its status line and Claude Code
// write it: events.jsonl through lib/tail.js folded by lib/status.js, the session transcript for answers, prompts and
// task notes, session.json and meter.json. It gives the state, what it waits for, whether it drives the screen, the
// session, the usage windows, the current task and what is new since the last read. Temp folders only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fakeClock = require('./fixtures/main-term/clock.js');
const F = require('./fixtures/main-term/files.js');
const mainWatch = require('../lib/main-watch.js');

/** A watch on a fresh main orb folder, with what it said recorded. */
function rig(opts = {}) {
  const clock = fakeClock.create();
  const dir = F.orbDir('watch');
  const tr = F.transcript(dir);
  const problems = [], heard = [];
  const watch = mainWatch.createMainWatch({ dir, clock, onProblem: line => problems.push(line), ...opts });
  watch.on('event', (ev, status) => heard.push(['event', ev, status]));
  for (const name of ['prompt', 'answer', 'stopfail']) watch.on(name, p => heard.push([name, p]));
  const of = name => heard.filter(h => h[0] === name).map(h => h[1]);
  const T = clock.now();
  return { watch, clock, dir, tr, problems, heard, of, T, lines: (...evs) => F.lines(dir, ...evs) };
}

test('a turn: the prompt, its steps and its answer, and the state as it goes', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', session: F.SESSION, tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'Plan the week for the estimate work', tp: tr.tp });
  tr.prompt('Plan the week for the estimate work, and tell Sonnet to start on the tax table.', T + 11);
  t.lines({ t: T + 20, e: 'pre', id: 'r1', tool: 'Read', say: 'Reading the board' });
  const first = t.watch.read(T + 30);
  assert.deepEqual(first.events.map(e => e.e), ['session', 'prompt', 'pre']);
  assert.deepEqual(first.prompts, [{ text: 'Plan the week for the estimate work, and tell Sonnet to start on the tax table.', at: T + 11 }]);
  assert.deepEqual(first.answers, []);
  assert.equal(first.changed, true);
  const working = t.watch.facts(T + 30);
  assert.equal(working.state, 'working');
  assert.equal(working.working, true);
  assert.equal(working.busy, true);
  assert.deepEqual(working.prompt, { text: 'Plan the week for the estimate work, and tell Sonnet to start on the tax table.', at: T + 11 });
  assert.equal(working.task, 'Plan the week for the estimate work');
  assert.equal(working.doing, 'Reading the board');
  assert.equal(working.waiting, '');
  tr.reply('Let me look at the board first.', T + 25);
  t.lines({ t: T + 40, e: 'post', id: 'r1', tool: 'Read', ok: true });
  tr.reply('Done. Sonnet has the tax table, and the plan is at https://example.com/plan for you to read.', T + 50);
  t.lines({ t: T + 60, e: 'stop', did: [], questions: [] });
  const second = t.watch.read(T + 70);
  assert.deepEqual(second.events.map(e => e.e), ['post', 'stop']);
  assert.deepEqual(second.answers, [{ text: 'Done. Sonnet has the tax table, and the plan is at https://example.com/plan for you to read.', at: T + 50, turnAt: T + 10 }]);
  const done = t.watch.facts(T + 70);
  assert.deepEqual([done.state, done.working, done.busy, done.prompt], ['done', false, false, null]);
  assert.deepEqual(t.of('event').map(e => e.e), ['session', 'prompt', 'pre', 'post', 'stop']);
  assert.equal(t.heard.find(h => h[0] === 'event' && h[1].e === 'pre')[2].doing, 'Reading the board', 'each event comes with the status after it');
  assert.equal(t.of('answer').length, 1);
  assert.equal(t.watch.status().local.turn, 'ended');
  assert.deepEqual(t.watch.read(T + 80), { events: [], prompts: [], answers: [], changed: false }, 'nothing new is nothing new');
});

test('prompts typed in its terminal come from the transcript whole; tool results, commands and the like do not', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp });
  tr.prompt('First, a plain prompt.', T + 1);
  tr.toolResult(T + 2);
  tr.prompt('<command-name>/model</command-name>\n<command-message>model</command-message>', T + 3);
  tr.prompt('<local-command-stdout>Set model to Fable</local-command-stdout>', T + 4);
  tr.prompt('[Request interrupted by user]', T + 5);
  tr.prompt('Caveat: the messages below were made by local commands.', T + 6, { isMeta: true });
  tr.prompt('A sub-agent\'s own prompt.', T + 7, { isSidechain: true });
  tr.prompt('The compacted summary.', T + 8, { isCompactSummary: true });
  tr.add({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Second, in parts' }, { type: 'image', source: {} }, { type: 'text', text: 'with a picture.' }] }, timestamp: new Date(T + 9).toISOString() });
  tr.add({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'Third, typed while it worked.', timestamp: new Date(T + 10).toISOString() } });
  tr.add({ type: 'user', message: { role: 'user', content: '   ' }, timestamp: new Date(T + 11).toISOString() });
  tr.prompt('x'.repeat(5000), T + 12);
  const r = t.watch.read(T + 20);
  assert.deepEqual(r.prompts.map(p => p.text.slice(0, 40)), ['First, a plain prompt.', 'Second, in parts\nwith a picture.', 'Third, typed while it worked.', 'x'.repeat(40)]);
  assert.equal(r.prompts[3].text.length, 4000, 'a prompt is kept to 4,000 characters');
  assert.deepEqual(t.of('prompt').map(p => p.at), [T + 1, T + 9, T + 10, T + 12]);
});

test('the answer is the main agent\'s last words of the turn, never a sub-agent\'s, and one a beat late is still found', () => {
  const t = rig();
  const { T, tr } = t;
  tr.reply('From the turn before.', T - 50);
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'Check the tax' });
  tr.reply('A sub-agent\'s words.', T + 20, { isSidechain: true });
  t.lines({ t: T + 40, e: 'stop' });
  const early = t.watch.read(T + 45);
  assert.deepEqual(early.answers, [], 'no main-agent words in this turn yet');
  tr.reply('The tax is right.', T + 30);
  const late = t.watch.read(T + 345);
  assert.deepEqual(late.answers, [{ text: 'The tax is right.', at: T + 30, turnAt: T + 10 }]);
  t.lines({ t: T + 400, e: 'prompt', task: 'And again?' }, { t: T + 500, e: 'stop' });
  assert.deepEqual(t.watch.read(T + 510).answers, [], 'the same words never answer twice');
  assert.deepEqual(t.watch.read(T + 4000).answers, [], 'after 3 s it stops looking');
  tr.reply('Too late to count.', T + 450);
  assert.deepEqual(t.watch.read(T + 4300).answers, []);
});

test('a turn that starts right after a Stop and answers within a second keeps its own answer, and so does the turn before', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'Plan the week.' });
  tr.prompt('Plan the week.', T + 11);
  tr.reply('The week is planned.', T + 20);
  t.lines({ t: T + 30, e: 'stop' }, { t: T + 40, e: 'prompt', task: 'Then start the tests.' });
  tr.prompt('Then start the tests.', T + 41);
  tr.reply('The tests are started.', T + 50);
  t.lines({ t: T + 60, e: 'stop' });
  assert.deepEqual(t.watch.read(T + 70).answers, [{ text: 'The week is planned.', at: T + 20, turnAt: T + 10 }, { text: 'The tests are started.', at: T + 50, turnAt: T + 40 }]);
});

test('a Stop read a beat before the next turn still takes only words from before that turn began', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'One' }, { t: T + 30, e: 'stop' });
  assert.deepEqual(t.watch.read(T + 35).answers, [], 'its words are not in the transcript yet');
  t.lines({ t: T + 40, e: 'prompt', task: 'Two' });
  tr.reply('Words of the second turn.', T + 50);
  assert.deepEqual(t.watch.read(T + 60).answers, [], 'the second turn\'s words never answer the first');
  t.lines({ t: T + 70, e: 'stop' });
  assert.deepEqual(t.watch.read(T + 80).answers, [{ text: 'Words of the second turn.', at: T + 50, turnAt: T + 40 }]);
});

test('a Stop takes the words written before it, not those of a task note\'s turn that follows within the second', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'Then start the tests.' });
  tr.reply('The tests are started.', T + 20);
  t.lines({ t: T + 30, e: 'stop' });
  tr.reply('The build in the background is done.', T + 40);
  assert.deepEqual(t.watch.read(T + 45).answers, [{ text: 'The tests are started.', at: T + 20, turnAt: T + 10 }]);
  t.lines({ t: T + 50, e: 'stop' });
  assert.deepEqual(t.watch.read(T + 60).answers, [{ text: 'The build in the background is done.', at: T + 40, turnAt: T + 10 }]);
});

test('answers and prompts that come in one read are given in the order they were written', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'One' });
  tr.prompt('One', T + 11);
  tr.reply('First answer.', T + 20);
  t.lines({ t: T + 30, e: 'stop' }, { t: T + 40, e: 'prompt', task: 'Two' });
  tr.prompt('Two', T + 41);
  const order = [];
  t.watch.on('prompt', p => order.push(`prompt ${p.text}`));
  t.watch.on('answer', a => order.push(`answer ${a.text}`));
  t.watch.read(T + 50);
  assert.deepEqual(order, ['prompt One', 'answer First answer.', 'prompt Two']);
});

test('what it waits for: a key, a picker, a question, or a sign-in after a failed turn', () => {
  const t = rig();
  const { T } = t;
  t.lines({ t: T, e: 'session', source: 'startup' }, { t: T + 10, e: 'prompt', task: 'Go' }, { t: T + 20, e: 'notify', kind: 'permission_prompt' });
  t.watch.read(T + 30);
  assert.equal(t.watch.facts(T + 30).waiting, 'keys');
  t.lines({ t: T + 40, e: 'post', id: 'x', tool: 'Read', ok: true }, { t: T + 50, e: 'pre', id: 'q1', tool: 'AskUserQuestion', ask: 'Which week?', options: ['This week', 'Next week'] });
  t.watch.read(T + 60);
  assert.equal(t.watch.facts(T + 60).waiting, 'picker');
  t.lines({ t: T + 70, e: 'post', id: 'q1', tool: 'AskUserQuestion', ok: true }, { t: T + 80, e: 'stop', questions: ['Shall I tell Sonnet now?'] });
  t.watch.read(T + 90);
  assert.equal(t.watch.facts(T + 90).waiting, 'question');
  t.lines({ t: T + 100, e: 'prompt', task: 'Yes' }, { t: T + 110, e: 'stopfail', err: 'auth' });
  t.watch.read(T + 120);
  assert.deepEqual([t.watch.facts(T + 120).waiting, t.watch.facts(T + 120).failed], ['auth', { err: 'auth', at: T + 110 }]);
  t.lines({ t: T + 130, e: 'prompt', task: 'Try again' }, { t: T + 140, e: 'stopfail', err: 'limit' });
  t.watch.read(T + 150);
  assert.equal(t.watch.facts(T + 150).waiting, '', 'a usage limit is no wait');
  assert.deepEqual(t.of('stopfail'), [{ err: 'auth', at: T + 110 }, { err: 'limit', at: T + 140 }]);
  t.lines({ t: T + 160, e: 'session', source: 'clear' });
  t.watch.read(T + 170);
  assert.equal(t.watch.facts(T + 170).failed, null, 'a new session clears the failure');
});

test('driving: from a computer tool\'s start until 2.5 s after it ends, or at once when the turn stops', () => {
  const t = rig();
  const { T } = t;
  t.lines({ t: T, e: 'session', source: 'startup' }, { t: T + 10, e: 'prompt', task: 'Open the estimate' }, { t: T + 20, e: 'pre', id: 'c1', tool: 'mcp__computer__click', say: 'Clicking' });
  t.watch.read(T + 30);
  assert.equal(t.watch.facts(T + 30).driving, true);
  t.lines({ t: T + 1000, e: 'post', id: 'c1', tool: 'mcp__computer__click', ok: true }, { t: T + 1100, e: 'pre', id: 'r1', tool: 'Read' });
  t.watch.read(T + 1200);
  assert.equal(t.watch.facts(T + 3499).driving, true, 'it lingers 2.5 s after the post');
  assert.equal(t.watch.facts(T + 3500).driving, false);
  assert.equal(t.watch.read(T + 3600).changed, true, 'the end of the linger is a change');
  t.lines({ t: T + 4000, e: 'pre', id: 'c2', tool: 'mcp__computer__type' }, { t: T + 4100, e: 'stop' });
  t.watch.read(T + 4200);
  assert.equal(t.watch.facts(T + 4200).driving, false, 'the turn\'s stop ends it at once');
  t.lines({ t: T + 5000, e: 'prompt', task: 'Read it' }, { t: T + 5100, e: 'pre', id: 'b1', tool: 'Bash', say: 'Listing' });
  t.watch.read(T + 5200);
  assert.equal(t.watch.facts(T + 5200).driving, false, 'other tools never drive');
});

test('the session from session.json, and usage, tokens and model from meter.json', () => {
  const t = rig();
  const { T } = t;
  assert.equal(t.watch.facts(T).session, '');
  assert.deepEqual(t.watch.facts(T).usage, { at: 0, windows: [] });
  F.session(t.dir, T, { id: F.OTHER, source: 'resume' });
  F.meter(t.dir, T + 5, { tokens: 5000, limits: { five_hour: { used_percentage: 42, resets_at: 1767003600 }, seven_day: { used_percentage: 10 } } });
  t.watch.read(T + 10);
  const f = t.watch.facts(T + 10);
  assert.deepEqual([f.session, f.source], [F.OTHER, 'resume']);
  assert.deepEqual(f.usage, { at: T + 5, windows: [{ key: 'five_hour', used: 0.42, resetsAt: 1767003600000 }, { key: 'seven_day', used: 0.1, resetsAt: 0 }] });
  assert.deepEqual([f.tokens, f.costUsd, f.model], [{ in: 4800, out: 200 }, 0.25, 'Fable']);
  fs.writeFileSync(path.join(t.dir, 'meter.json'), '{ not json');
  fs.writeFileSync(path.join(t.dir, 'session.json'), JSON.stringify({ v: 1, session: 'not-a-session', at: T }));
  t.watch.read(T + 20);
  const kept = t.watch.facts(T + 20);
  assert.equal(kept.usage.at, T + 5, 'a meter that cannot be read keeps the last one');
  assert.equal(kept.session, '', 'a session that is not one is not kept');
  fs.writeFileSync(path.join(t.dir, 'meter.json'), JSON.stringify({ v: 2, at: T + 30, tokens: { in: 1, out: 1 } }) + '\n'.repeat(3));
  t.watch.read(T + 40);
  assert.equal(t.watch.facts(T + 40).usage.at, T + 5, 'a meter of another shape is passed over');
});

test('task notes and a Stop\'s list end background tasks, written once to events.jsonl and folded', () => {
  const t = rig();
  const { T, tr } = t;
  t.lines({ t: T, e: 'session', source: 'startup', tp: tr.tp }, { t: T + 10, e: 'prompt', task: 'Start the servers' },
    { t: T + 20, e: 'pre', id: 'b1', tool: 'Bash', bg: true, say: 'Running the server' }, { t: T + 30, e: 'post', id: 'b1', tool: 'Bash', ok: true, bg: true, bgId: 'task1' },
    { t: T + 40, e: 'pre', id: 'b2', tool: 'Bash', bg: true, say: 'Running the watcher' }, { t: T + 50, e: 'post', id: 'b2', tool: 'Bash', ok: true, bg: true, bgId: 'task2' },
    { t: T + 60, e: 'stop', bgTasks: [{ id: 'task1', type: 'shell', status: 'running' }, { id: 'task2', type: 'shell', status: 'running' }] });
  t.watch.read(T + 70);
  assert.equal(t.watch.facts(T + 70).state, 'working', 'background tasks still run');
  tr.note({ taskId: 'task1', toolUseId: 'b1', status: 'completed', at: T + 80 });
  t.lines({ t: T + 90, e: 'prompt', task: 'And now?' }, { t: T + 100, e: 'stop', bgTasks: [] });
  const r = t.watch.read(T + 110);
  assert.deepEqual(r.events.map(e => [e.e, e.bgId || '']), [['bgend', 'task1'], ['prompt', ''], ['stop', ''], ['bgend', 'task2']]);
  const written = F.readLines(t.dir).filter(l => l.e === 'bgend').map(l => l.bgId);
  assert.deepEqual(written, ['task1', 'task2'], 'each derived line is written once');
  assert.deepEqual(t.watch.read(T + 120).events, [], 'its own lines are not folded again when read back');
  assert.ok(t.watch.status().satellites.every(x => x.state !== 'running'));
});

test('the terminal ending writes the exit line: a stop on purpose ends the turn, a crash is a failure', () => {
  const t = rig();
  const { T } = t;
  t.watch.exit(null);
  assert.equal(fs.existsSync(path.join(t.dir, 'events.jsonl')), false, 'a stop before any session writes nothing');
  t.lines({ t: T, e: 'session', source: 'startup' }, { t: T + 10, e: 'prompt', task: 'Go' });
  t.clock.tick(100);
  t.watch.exit(null);
  assert.deepEqual(F.readLines(t.dir).slice(-1), [{ t: T + 100, e: 'exit', code: 0 }]);
  const f = t.watch.facts(T + 100);
  assert.deepEqual([f.working, f.exited], [false, true]);
  assert.deepEqual(t.of('event').map(e => e.e), ['session', 'prompt', 'exit']);
  t.lines({ t: T + 200, e: 'session', source: 'resume' });
  t.clock.tick(200);
  t.watch.exit(3);
  assert.equal(t.watch.facts(T + 300).state, 'failed');
});

test('a resumed conversation is read from near the transcript\'s end: old words stay old, words since its start count', () => {
  const t = rig();
  const { T, tr } = t;
  tr.prompt('An old prompt.', T - 60000);
  tr.reply('An old answer.', T - 59000);
  tr.prompt('Typed just after the resume.', T + 5);
  t.lines({ t: T, e: 'session', source: 'resume', tp: tr.tp });
  const r = t.watch.read(T + 10);
  assert.deepEqual(r.prompts.map(p => p.text), ['Typed just after the resume.']);
  tr.prompt('And later.', T + 20);
  assert.deepEqual(t.watch.read(T + 30).prompts.map(p => p.text), ['And later.']);
  const other = F.transcript(t.dir, F.OTHER);
  t.lines({ t: T + 40, e: 'session', source: 'clear', tp: other.tp });
  other.prompt('A new conversation, read from its start.', T + 41);
  assert.deepEqual(t.watch.read(T + 50).prompts.map(p => p.text), ['A new conversation, read from its start.']);
});

test('lines it cannot use are passed over, and a relative transcript path is never followed', () => {
  const t = rig();
  const { T } = t;
  fs.appendFileSync(path.join(t.dir, 'events.jsonl'), 'not json\n{"e":"prompt"}\n[1,2]\n');
  t.lines({ t: T, e: 'session', source: 'startup', tp: 'projects/x.jsonl' }, { t: T + 1, e: 'prompt', task: 'Hello' });
  const r = t.watch.read(T + 10);
  assert.deepEqual(r.events.map(e => e.e), ['session', 'prompt']);
  assert.deepEqual(t.watch.facts(T + 10).prompt, { text: 'Hello', at: T + 1 }, 'with no transcript the hook\'s words stand');
});

test('a watch made after lines were written starts at their end, unless told to read from the start', () => {
  const dir = F.orbDir('late');
  F.lines(dir, { t: 1, e: 'session', source: 'startup' }, { t: 2, e: 'prompt', task: 'Old' });
  const late = mainWatch.createMainWatch({ dir });
  assert.deepEqual(late.read().events, []);
  const whole = mainWatch.createMainWatch({ dir, from: 'start', write: false });
  assert.deepEqual(whole.read().events.map(e => e.e), ['session', 'prompt']);
  whole.exit(0);
  assert.equal(F.readLines(dir).length, 2, 'write: false writes nothing');
});

test('a listener that throws is reported once; it needs a folder; unknown events are refused', () => {
  const t = rig();
  t.watch.on('event', () => { throw new Error('boom'); });
  t.lines({ t: t.T, e: 'session', source: 'startup' }, { t: t.T + 1, e: 'prompt', task: 'Hi' });
  t.watch.read(t.T + 5);
  assert.deepEqual(t.problems, ['A part listening to the main orb\'s watch failed (boom).']);
  assert.throws(() => t.watch.on('nope', () => {}), /no event called nope/);
  assert.throws(() => t.watch.on('event', null), /a function/);
  assert.throws(() => mainWatch.createMainWatch({ dir: 'main-orb' }), /full path of the main orb's folder/);
  const off = t.watch.on('prompt', () => {});
  off();
});
