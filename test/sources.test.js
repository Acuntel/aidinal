'use strict';
// lib/tail.js, lib/task-notes.js and lib/sat-sources.js: reading only new bytes, the task notes Claude Code writes in a
// session's transcript, sub-agent files beside the session, and the background tasks a Stop lists, turned into satellite
// events, and the order of the four signals that end a satellite.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createTail, lastLines } = require('../lib/tail.js');
const notes = require('../lib/task-notes.js');
const sources = require('../lib/sat-sources.js');
const status = require('../lib/status.js');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p11-sources-'));
  temps.push(dir);
  return dir;
}

// ---------- tail ----------

test('a tail gives only whole new lines and keeps an unfinished last line for the next read', () => {
  const file = path.join(tempDir(), 'events.jsonl');
  const tail = createTail(file);
  assert.deepEqual(tail.read(), [], 'a missing file gives nothing');
  fs.writeFileSync(file, '{"a":1}\n{"b":');
  assert.deepEqual(tail.read(), ['{"a":1}']);
  assert.equal(tail.offset, Buffer.byteLength('{"a":1}\n{"b":'));
  assert.deepEqual(tail.read(), [], 'nothing new, and the half line waits');
  fs.appendFileSync(file, '2}\r\n\n{"c":"é"}\n');
  assert.deepEqual(tail.read(), ['{"b":2}', '{"c":"é"}']);
});

test('a tail keeps a character split across reads whole', () => {
  const file = path.join(tempDir(), 'split.jsonl');
  const bytes = Buffer.from('{"w":"ééé"}\n');
  fs.writeFileSync(file, bytes.subarray(0, 8));
  const tail = createTail(file, { maxChunk: 3 });
  const got = [];
  for (let i = 0; i < 6; i++) got.push(...tail.read());
  fs.appendFileSync(file, bytes.subarray(8));
  for (let i = 0; i < 6; i++) got.push(...tail.read());
  assert.deepEqual(got, ['{"w":"ééé"}']);
});

test('a tail reads at most maxChunk bytes a time and says when more is waiting', () => {
  const file = path.join(tempDir(), 'big.jsonl');
  fs.writeFileSync(file, Array.from({ length: 10 }, (_, i) => `{"i":${i}}`).join('\n') + '\n');
  const tail = createTail(file, { maxChunk: 20 });
  const first = tail.read();
  assert.ok(first.length < 10);
  assert.equal(tail.more, true);
  const rest = [];
  while (tail.more) rest.push(...tail.read());
  assert.deepEqual([...first, ...rest].map(l => JSON.parse(l).i), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('a tail can start at the end, and follows a log moved to .1 without losing a line', () => {
  const dir = tempDir();
  const file = path.join(dir, 'events.jsonl');
  fs.writeFileSync(file, '{"old":1}\n');
  const tail = createTail(file, { from: 'end' });
  assert.deepEqual(tail.read(), []);
  fs.appendFileSync(file, '{"n":1}\n');
  fs.renameSync(file, file + '.1');
  fs.writeFileSync(file, '{"n":2}\n');
  assert.deepEqual(tail.read(), ['{"n":1}', '{"n":2}']);
  fs.writeFileSync(file, '');
  assert.deepEqual(tail.read(), []);
  fs.appendFileSync(file, '{"n":3}\n');
  assert.deepEqual(tail.read(), ['{"n":3}'], 'a file cut short is read again from its start');
});

test('a tail drops a line longer than maxLine and goes on with the next one', () => {
  const file = path.join(tempDir(), 'long.jsonl');
  fs.writeFileSync(file, 'x'.repeat(100) + '\n{"ok":1}\n');
  const tail = createTail(file, { maxChunk: 30, maxLine: 50 });
  const got = [];
  for (let i = 0; i < 10; i++) got.push(...tail.read());
  assert.deepEqual(got, ['{"ok":1}']);
  assert.throws(() => createTail(''), /file/);
});

test('lastLines reads the end of a log and the end of its .1 before it, at most the bytes asked, never a cut line', () => {
  const dir = tempDir();
  const file = path.join(dir, 'events.jsonl');
  assert.deepEqual(lastLines(file, 1000), [], 'no log gives nothing');
  fs.writeFileSync(file + '.1', '{"n":1}\n{"n":2}\n');
  fs.writeFileSync(file, '{"n":3}\r\n\n{"n":4}\n');
  assert.deepEqual(lastLines(file, 1000), ['{"n":1}', '{"n":2}', '{"n":3}', '{"n":4}'], 'the older file first');
  assert.deepEqual(lastLines(file, 15), ['{"n":4}'], 'the newer file fills the room, and its cut first line is passed over');
  assert.deepEqual(lastLines(file, 24), ['{"n":3}', '{"n":4}'], 'too little room for a whole line of the older one');
  assert.deepEqual(lastLines(file, 26), ['{"n":2}', '{"n":3}', '{"n":4}'], 'a room that starts on a line keeps that line');
  assert.deepEqual(lastLines(file, 0), []);
  assert.deepEqual(lastLines('', 10), []);
  fs.writeFileSync(file, '{"w":"é"}\n');
  assert.deepEqual(lastLines(file, 9), [], 'a character cut at the start of the room is never half read');
});

// ---------- task notes ----------

// The four shapes the fake Claude Code writes, as Claude Code does: a shell, a Monitor event, an agent and a workflow.
const NOTE = (prompt, at = '2026-12-08T10:00:00.000Z') => ({
  type: 'attachment', uuid: '00000000-0000-4000-8000-0000000000aa', timestamp: at,
  attachment: { type: 'queued_command', prompt, commandMode: 'task-notification', timestamp: at },
});
const SHELL_OUT = path.join('D:', 'tmp', 'claude', '0f1e2d3c4b5a6978', 'session', 'tasks', 'b1a2c3d4e.output');
const SHAPES = {
  shell: `<task-notification>\n<task-id>b1a2c3d4e</task-id>\n<tool-use-id>toolu_01ShellShellShellShell01</tool-use-id>\n<output-file>${SHELL_OUT}</output-file>\n<status>completed</status>\n<summary>Background command "Run the build" completed (exit code 0)</summary>\n</task-notification>`,
  monitor: '<task-notification>\n<task-id>b9f8e7d6c</task-id>\n<summary>Monitor event: "Watch the build log"</summary>\n<event>line 1 of 2</event>\n</task-notification>',
  agent: `<task-notification>\n<task-id>a0000aaaabbbbcccc</task-id>\n<tool-use-id>toolu_01AgentAgentAgentAgent1</tool-use-id>\n<output-file>${SHELL_OUT}</output-file>\n<status>completed</status>\n<summary>Agent "Research" finished</summary>\n<note>The agent transcript holds the full work.</note>\n<result>Finished in the background: Research.</result>\n<usage>total_tokens: 1260</usage>\n</task-notification>`,
  workflow: `<task-notification>\n<task-id>w1a2b3c4d</task-id>\n<tool-use-id>toolu_01WorkflowWorkflowWorkf</tool-use-id>\n<output-file>${SHELL_OUT}</output-file>\n<status>failed</status>\n<summary>Dynamic workflow "review" completed</summary>\n<result>3 agents finished.</result>\n<usage>agents: 3</usage>\n</task-notification>`,
};

test('task-notes parses the shell, Monitor event, agent and workflow shapes', () => {
  const at = Date.parse('2026-12-08T10:00:00.000Z');
  assert.deepEqual(notes.parse(NOTE(SHAPES.shell)), {
    taskId: 'b1a2c3d4e', toolUseId: 'toolu_01ShellShellShellShell01', outputFile: SHELL_OUT, status: 'completed', event: '',
    summary: 'Background command "Run the build" completed (exit code 0)', at,
  });
  const monitor = notes.parse(NOTE(SHAPES.monitor));
  assert.deepEqual([monitor.taskId, monitor.status, monitor.event, monitor.toolUseId, monitor.outputFile], ['b9f8e7d6c', '', 'line 1 of 2', '', '']);
  const agent = notes.parse(NOTE(SHAPES.agent));
  assert.deepEqual([agent.taskId, agent.status, agent.summary], ['a0000aaaabbbbcccc', 'completed', 'Agent "Research" finished']);
  const wf = notes.parse(NOTE(SHAPES.workflow));
  assert.deepEqual([wf.taskId, wf.toolUseId, wf.status], ['w1a2b3c4d', 'toolu_01WorkflowWorkflowWorkf', 'failed']);
});

test('task-notes reads only task notifications, and never a bad id or a relative output file', () => {
  for (const other of [null, 42, {}, { type: 'user', message: { content: SHAPES.shell } }, { type: 'attachment', attachment: { type: 'queued_command', prompt: SHAPES.shell, commandMode: 'prompt' } },
    { type: 'attachment', attachment: { type: 'hook_additional_context', content: [SHAPES.shell] } }, NOTE('<task-notification>\n<status>completed</status>\n</task-notification>')]) {
    assert.equal(notes.parse(other), null, JSON.stringify(other));
  }
  const odd = notes.parse(NOTE(SHAPES.shell.replace('b1a2c3d4e</task-id>', '../x</task-id>')));
  assert.equal(odd, null, 'a task id that is not an id gives nothing');
  const relative = notes.parse(NOTE(SHAPES.shell.replace(SHELL_OUT, 'tasks/b1.output').replace('toolu_01ShellShellShellShell01', 'bad id')));
  assert.deepEqual([relative.outputFile, relative.toolUseId], ['', '']);
  const parts = notes.parse(NOTE([{ type: 'text', text: SHAPES.shell }], 'not a time'));
  assert.deepEqual([parts.taskId, parts.at], ['b1a2c3d4e', 0], 'a prompt given as text parts is read too');
});

// ---------- sub-agent files ----------

test('sat-sources finds plain and workflow agent files beside the session', () => {
  const tp = path.join('D:', 'cfg', 'projects', 'p', 'session-1.jsonl');
  const folder = path.join('D:', 'cfg', 'projects', 'p', 'session-1', 'subagents');
  assert.deepEqual(sources.agentFiles(tp, 'a0000aaaabbbbcccc'), { transcript: path.join(folder, 'agent-a0000aaaabbbbcccc.jsonl'), meta: path.join(folder, 'agent-a0000aaaabbbbcccc.meta.json') });
  assert.deepEqual(sources.agentFiles(tp, 'a1', 'wf_0a1b2c3d-4e5'), { transcript: path.join(folder, 'workflows', 'wf_0a1b2c3d-4e5', 'agent-a1.jsonl'), meta: path.join(folder, 'workflows', 'wf_0a1b2c3d-4e5', 'agent-a1.meta.json') });
  for (const bad of [['relative.jsonl', 'a1'], [tp, '../a1'], [tp, 'a1', '../run'], [path.join('D:', 'x.txt'), 'a1'], [tp, '']]) assert.equal(sources.agentFiles(...bad), null, bad.join(' '));
});

test('sat-sources lists a workflow run\'s agents, and reads meta model and finished when they are there', () => {
  const root = tempDir();
  const tp = path.join(root, 'session-1.jsonl');
  const run = path.join(root, 'session-1', 'subagents', 'workflows', 'wf_0a1b2c3d-4e5');
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'workflow-subagent', model: 'claude-fable-5-2', inWorkflowRun: true }));
  fs.writeFileSync(path.join(run, 'agent-a1.jsonl'), '');
  fs.writeFileSync(path.join(run, 'agent-a2.jsonl'), '');
  fs.writeFileSync(path.join(run, 'notes.txt'), '');
  const agents = sources.runAgents(tp, 'wf_0a1b2c3d-4e5');
  assert.deepEqual(agents.map(a => a.agentId), ['a1', 'a2']);
  const one = sources.readMeta(agents[0].meta);
  assert.equal(one.meta.model, 'claude-fable-5-2');
  assert.ok(one.at > 0);
  assert.deepEqual(sources.readMeta(agents[1].meta), { meta: null, at: 0 }, 'a missing meta file is never required');
  assert.deepEqual(sources.runAgents(tp, 'wf_missing'), []);
  assert.deepEqual(sources.runAgents('relative.jsonl', 'wf_0a1b2c3d-4e5'), []);
  assert.equal(sources.modelOf({ model: 'claude-fable-5-2', finished: true }), 'claude-fable-5-2');
  const records = [{ type: 'user', message: { content: 'x' } }, { type: 'assistant', message: { model: 'claude-opus-5-5', content: [] } }];
  assert.equal(sources.modelOf(records), 'claude-opus-5-5');
  assert.equal(sources.modelOf(records.map(r => JSON.stringify(r)).join('\n') + '\n{bad'), 'claude-opus-5-5');
  for (const none of [null, {}, [], 'not json', { model: 42 }]) assert.equal(sources.modelOf(none), '', JSON.stringify(none));
});

// ---------- events from what Claude Code wrote ----------

const T0 = 1765000000000;
const fold = (events, s = status.empty({ id: 'pc1_orb1', name: 'Shop' })) => events.reduce((acc, ev) => status.reduce(acc, ev), s);
const sat = (s, id) => s.satellites.find(x => x.id === id || x.taskId === id);
const bgShell = (id, task, t, tool = 'Bash', extra = {}) => [
  { t, e: 'pre', id, tool, say: 'Run the build', bg: true, ...extra },
  { t: t + 1, e: 'post', id, tool, ok: true, bg: true, bgId: task, ...extra },
];

test('bgListToEvents ends the running background shells, monitors and workflows a later Stop list leaves out', () => {
  const s = fold([
    { t: T0, e: 'prompt', task: 'Build it' },
    ...bgShell('toolu_s1', 'bshell001', T0 + 10),
    ...bgShell('toolu_m1', 'bmonit001', T0 + 20, 'Monitor', { monitor: true }),
    { t: T0 + 30, e: 'pre', id: 'toolu_w1', tool: 'Workflow', say: 'Review' },
    { t: T0 + 31, e: 'post', id: 'toolu_w1', tool: 'Workflow', ok: true, bg: true, bgId: 'wtask0001', wf: { taskId: 'wtask0001', runId: 'wf_0a1b2c3d-4e5' } },
  ]);
  const list = [{ id: 'bshell001', type: 'shell', status: 'running' }];
  const events = sources.bgListToEvents(s, list, T0 + 100);
  assert.deepEqual(events.map(e => [e.e, e.bgId, e.status, e.t]).sort(), [['bgend', 'bmonit001', 'completed', T0 + 100], ['bgend', 'wtask0001', 'completed', T0 + 100]]);
  const after = fold(events, s);
  assert.equal(sat(after, 'bshell001').state, 'running');
  assert.equal(sat(after, 'bmonit001').state, 'done');
  assert.equal(sat(after, 'wtask0001').state, 'done');
  assert.deepEqual(sources.bgListToEvents(s, undefined, T0 + 100), [], 'no list: the version sent none, so nothing ends');
  assert.equal(sources.bgListToEvents(s, [], T0 + 100).length, 3, 'an empty list: every task ended');
  assert.deepEqual(sources.bgListToEvents(s, [], T0 + 15).map(e => e.bgId), ['bshell001'], 'a task started after the Stop is not in its list');
  const full = Array.from({ length: sources.LIST_MAX }, (_, i) => ({ id: 'b' + String(i).padStart(8, '0'), type: 'shell', status: 'running' }));
  assert.deepEqual(sources.bgListToEvents(s, full, T0 + 100), [], 'a list at its cap may be cut short, so absence proves nothing');
  assert.deepEqual(sources.bgListToEvents(null, [], T0), []);
});

test('notesToEvents ends a task by its note at the note\'s time, and a Monitor event never ends anything', () => {
  const parsed = [notes.parse(NOTE(SHAPES.monitor)), notes.parse(NOTE(SHAPES.shell)), notes.parse(NOTE(SHAPES.workflow, 'bad'))];
  const events = sources.notesToEvents(parsed, T0 + 500);
  assert.deepEqual(events, [
    { t: Date.parse('2026-12-08T10:00:00.000Z'), e: 'bgend', bgId: 'b1a2c3d4e', id: 'toolu_01ShellShellShellShell01', status: 'completed', out: SHELL_OUT },
    { t: T0 + 500, e: 'bgend', bgId: 'w1a2b3c4d', id: 'toolu_01WorkflowWorkflowWorkf', status: 'failed', out: SHELL_OUT },
  ]);
});

test('workflow agents that run no hooks come from their files; once the workflow ended they start and end together', () => {
  const tp = path.join('D:', 'cfg', 'projects', 'p', 'session-1.jsonl');
  const base = fold([
    { t: T0, e: 'prompt', task: 'Review' },
    { t: T0 + 1, e: 'pre', id: 'toolu_w1', tool: 'Workflow', say: 'Review' },
    { t: T0 + 2, e: 'post', id: 'toolu_w1', tool: 'Workflow', ok: true, bg: true, bgId: 'wtask0001', wf: { taskId: 'wtask0001', runId: 'wf_0a1b2c3d-4e5' } },
  ]);
  assert.deepEqual(sources.runsOf(base).map(r => [r.runId, r.running]), [['wf_0a1b2c3d-4e5', true]]);
  const agents = [1, 2].map(i => ({ agentId: `a${i}`, transcript: path.join('D:', `agent-a${i}.jsonl`), meta: { agentType: 'workflow-subagent', model: 'claude-fable-5-2' }, at: T0 + 10 * i }));
  const runs = [{ runId: 'wf_0a1b2c3d-4e5', agents }];
  const started = sources.reconcile(base, { runs }, T0 + 50);
  assert.deepEqual(started.map(e => [e.e, e.agent, e.t]), [['substart', 'a1', T0 + 10], ['substart', 'a2', T0 + 20]]);
  assert.deepEqual(started[0].wf, { taskId: '', runId: 'wf_0a1b2c3d-4e5' });
  const live = fold(started, base);
  assert.deepEqual(status.counts(live).agents, { running: 2, done: 0 }, 'the workflow counts as its two agents');
  assert.deepEqual(sources.reconcile(live, { runs }, T0 + 60), [], 'an agent already known is not started twice');
  const ended = fold([{ t: T0 + 100, e: 'bgend', bgId: 'wtask0001', status: 'completed' }], base);
  const late = sources.reconcile(ended, { runs: [{ runId: 'wf_0a1b2c3d-4e5', agents: [agents[0]] }] }, T0 + 200);
  assert.deepEqual(late.map(e => [e.e, e.agent]), [['substart', 'a1'], ['substop', 'a1']], 'an agent seen after its workflow ended is ended with it');
  assert.deepEqual(status.counts(fold(late, ended)).agents, { running: 0, done: 1 });
  assert.ok(sources.agentFiles(tp, 'a1', 'wf_0a1b2c3d-4e5'));
});

test('a workflow agent the status once knew is never started again from its files, even after a prompt dropped it', () => {
  const runId = 'wf_0a1b2c3d-4e5';
  const base = fold([
    { t: T0, e: 'prompt', task: 'Review' },
    { t: T0 + 1, e: 'pre', id: 'toolu_w1', tool: 'Workflow', say: 'Review' },
    { t: T0 + 2, e: 'post', id: 'toolu_w1', tool: 'Workflow', ok: true, bg: true, bgId: 'wtask0001', wf: { taskId: 'wtask0001', runId } },
  ]);
  const agents = [1, 2].map(i => ({ agentId: `a${i}`, transcript: path.join('D:', `agent-a${i}.jsonl`), meta: {}, at: T0 + 10 * i }));
  const runs = [{ runId, agents }];
  const live = fold(sources.reconcile(base, { runs }, T0 + 50), base);
  const ended = fold([{ t: T0 + 60, e: 'substop', agent: 'a1', atype: 'workflow-subagent', wf: { taskId: '', runId } }, { t: T0 + 70, e: 'prompt', task: 'Next' }], live);
  assert.equal(sat(ended, 'a1'), undefined, 'the prompt dropped the agent that ended');
  assert.deepEqual(status.counts(ended).agents, { running: 1, done: 0 });
  for (const seen of [{ [runId]: ['a1', 'a2'] }, { [runId]: new Set(['a1']) }]) {
    const again = sources.reconcile(ended, { runs, seen }, T0 + 80);
    assert.deepEqual(again, [], 'an agent seen before is left alone');
    assert.deepEqual(status.counts(fold(again, ended)).agents, { running: 1, done: 0 });
  }
  const fresh = { agentId: 'a3', transcript: path.join('D:', 'agent-a3.jsonl'), meta: {}, at: T0 + 90 };
  const more = sources.reconcile(ended, { runs: [{ runId, agents: [...agents, fresh] }], seen: { [runId]: ['a1', 'a2'], other: ['a3'] } }, T0 + 95);
  assert.deepEqual(more.map(e => [e.e, e.agent]), [['substart', 'a3']], 'a new agent still starts, and another run\'s list counts only for that run');
  assert.deepEqual(sources.reconcile(ended, { runs, seen: { constructor: ['a1'] } }, T0 + 80).map(e => e.agent), ['a1'], 'only a run\'s own list counts');
});

test('a running agent\'s meta file is read again only when its time or size changed', () => {
  let reads = 0;
  let stamp = { mtimeMs: 1, size: 14 };
  let text = '{"model":"m1"}';
  const fake = { statSync: () => stamp, readFileSync: () => { reads += 1; return text; } };
  const first = sources.freshMeta('agent-a1.meta.json', null, fake);
  assert.deepEqual([first.meta, first.at, reads], [{ model: 'm1' }, 1, 1]);
  assert.equal(sources.freshMeta('agent-a1.meta.json', first, fake), first, 'nothing changed: the same answer, read once');
  assert.equal(reads, 1);
  stamp = { mtimeMs: 2, size: 30 };
  text = '{"model":"m1","finished":true}';
  const next = sources.freshMeta('agent-a1.meta.json', first, fake);
  assert.deepEqual([next.meta.finished, next.at, reads], [true, 2, 2]);
  const gone = { statSync: () => { throw new Error('missing'); }, readFileSync: () => { reads += 1; return text; } };
  assert.deepEqual(sources.freshMeta('agent-a1.meta.json', next, gone), { stamp: '', meta: null, at: 0 });
  assert.equal(reads, 2, 'a missing file is never read');
  let busy = true;
  const locked = { statSync: () => stamp, readFileSync: () => { reads += 1; if (busy) throw new Error('EBUSY'); return text; } };
  const failed = sources.freshMeta('agent-a1.meta.json', null, locked);
  assert.equal(failed.meta, null);
  busy = false;
  assert.equal(sources.freshMeta('agent-a1.meta.json', failed, locked).meta.finished, true, 'a read that failed is tried again, though the file did not change');
  assert.equal(reads, 4);
});

test('a plain agent whose meta file says finished ends when its SubagentStop never came, and a meta without it is fine', () => {
  const s = fold([{ t: T0, e: 'prompt', task: 'Look' }, { t: T0 + 1, e: 'substart', agent: 'a0000aaaabbbbcccc', atype: 'Explore', atp: path.join('D:', 'agent-a0000aaaabbbbcccc.jsonl') }]);
  assert.deepEqual(sources.reconcile(s, { metas: [{ agentId: 'a0000aaaabbbbcccc', meta: { model: 'claude-fable-5-2' }, at: T0 + 5 }] }, T0 + 9), []);
  const events = sources.reconcile(s, { metas: [{ agentId: 'a0000aaaabbbbcccc', meta: { finished: true, model: 'claude-fable-5-2' }, at: T0 + 5 }] }, T0 + 9);
  assert.deepEqual(events, [{ t: T0 + 5, e: 'substop', agent: 'a0000aaaabbbbcccc', model: 'claude-fable-5-2' }]);
  assert.equal(sat(fold(events, s), 'a0000aaaabbbbcccc').state, 'done');
  assert.deepEqual(sources.agentMetas(s).map(m => m.agentId), ['a0000aaaabbbbcccc'], 'the running agents whose meta files can be read');
});

test('mergeByTime keeps the hook lines in file order and puts each derived event before the first later line', () => {
  const lines = [{ t: 10, e: 'pre' }, { t: 30, e: 'post' }, { t: 20, e: 'stop' }];
  const derived = [{ t: 5, e: 'bgend', bgId: 'a' }, { t: 25, e: 'bgend', bgId: 'b' }, { t: 40, e: 'bgend', bgId: 'c' }];
  assert.deepEqual(sources.mergeByTime(lines, derived).map(e => e.bgId || e.e), ['a', 'pre', 'b', 'post', 'stop', 'c']);
});

// ---------- the four signals, in order ----------

// Each list holds the lines in the order they are read; the first signal in the brief's order decides the end.
test('signals end a satellite in order: its own line, then its task note, then a later Stop list, then its workflow', () => {
  const start = [{ t: T0, e: 'prompt', task: 'Build' }, ...bgShell('toolu_s1', 'bshell001', T0 + 10)];
  const own = { t: T0 + 50, e: 'fail', id: 'toolu_s1', tool: 'Bash', ok: false };
  const note = { t: T0 + 60, e: 'bgend', bgId: 'bshell001', status: 'killed' };
  const stopped = s => sources.bgListToEvents(s, [], T0 + 70);
  const first = fold([...start, own]);
  const ownThenRest = fold([note, ...stopped(first)], first);
  assert.deepEqual([sat(ownThenRest, 'bshell001').state, sat(ownThenRest, 'bshell001').endedAt], ['failed', T0 + 50], 'its own fail wins over the note and the list');
  const byNote = fold([...start, note]);
  const noteThenList = fold(stopped(byNote), byNote);
  assert.deepEqual([sat(noteThenList, 'bshell001').state, sat(noteThenList, 'bshell001').endedAt], ['stopped', T0 + 60], 'the note wins over a later Stop list');
  const byList = fold(stopped(fold(start)), fold(start));
  assert.deepEqual([sat(byList, 'bshell001').state, sat(byList, 'bshell001').endedAt], ['done', T0 + 70], 'with no note, the Stop list ends it');

  const wfStart = [{ t: T0, e: 'prompt', task: 'Review' }, { t: T0 + 1, e: 'pre', id: 'toolu_w1', tool: 'Workflow', say: 'Review' },
    { t: T0 + 2, e: 'post', id: 'toolu_w1', tool: 'Workflow', ok: true, bg: true, bgId: 'wtask0001', wf: { taskId: 'wtask0001', runId: 'wf_0a1b2c3d-4e5' } },
    { t: T0 + 3, e: 'substart', agent: 'a1', atype: 'workflow-subagent', wf: { taskId: '', runId: 'wf_0a1b2c3d-4e5' } },
    { t: T0 + 4, e: 'substart', agent: 'a2', atype: 'workflow-subagent', wf: { taskId: '', runId: 'wf_0a1b2c3d-4e5' } }];
  const wfEnd = { t: T0 + 90, e: 'bgend', bgId: 'wtask0001', status: 'completed' };
  const ownStop = { t: T0 + 40, e: 'substop', agent: 'a1', atype: 'workflow-subagent', did: ['Read the code.'] };
  const after = fold([...wfStart, ownStop, wfEnd]);
  assert.deepEqual([sat(after, 'a1').endedAt, sat(after, 'a2').endedAt], [T0 + 40, T0 + 90], 'an agent with no line of its own ends with its workflow');
  assert.equal(sat(after, 'a2').inferred, true);
  const overruled = fold([{ ...ownStop, agent: 'a2', t: T0 + 95 }], after);
  assert.deepEqual([sat(overruled, 'a2').endedAt, sat(overruled, 'a2').inferred], [T0 + 95, false], 'its own late line still overrules the end it took from the workflow');
});
