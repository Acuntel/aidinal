'use strict';
// Satellites in lib/status.js, sub-agent transcripts as terminal text, and how a satellite is stopped.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/status.js');
const { toLines } = require('../lib/transcript-text.js');
const { planStop } = require('../lib/stop-plan.js');

const ORB = { id: 'pc1_orb1', name: 'Estimates: room quantities', owner: 'sam', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo' };
let clock = 5000;
const ev = (e, f = {}) => ({ e, ...f, t: f.t || (clock += 10) });
const fold = (events, start = S.empty(ORB)) => events.reduce((s, x) => S.reduce(s, x), start);
const sat = (s, id) => s.satellites.find(x => x.id === id);
const bgShell = (id, bgId, tool = 'Bash', extra = {}) => [ev('pre', { id, tool, say: 'Building the app', bg: true, ...extra }), ev('post', { id, tool, bg: true, bgId, ...extra })];

test('a sub-agent starts at substart', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('substart', { agent: 'a1', atype: 'Explore', model: 'claude-haiku' })]);
  const a = sat(s, 'a1');
  assert.equal(a.kind, 'agent');
  assert.equal(a.state, 'running');
  assert.equal(a.type, 'Explore');
  assert.equal(a.model, 'claude-haiku');
  assert.equal(S.countsLine(S.counts(s)), '1 running');
});

test('a sub-agent also starts at its first line with that agent id', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { agent: 'a2', id: 't9', tool: 'Read', say: 'Reading the price list' })]);
  const a = sat(s, 'a2');
  assert.equal(a.kind, 'agent');
  assert.equal(a.step, 'Reading the price list');
  assert.equal(s.doing, '');
  const failed = S.reduce(s, ev('fail', { agent: 'a2', id: 't9', tool: 'Read' }));
  assert.deepEqual(sat(failed, 'a2').done, ['Reading the price list did not work.']);
  assert.deepEqual(failed.done, []);
});

test('the Agent call gives the sub-agent what it was asked, and a background agent its task id', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'tA', tool: 'Agent', say: 'Find the tax code', bg: true }), ev('substart', { agent: 'a3', atype: 'general-purpose' }), ev('post', { id: 'tA', tool: 'Agent', bg: true, bgId: 'a3' })]);
  const a = sat(s, 'a3');
  assert.equal(a.say, 'Find the tax code');
  assert.equal(a.bg, true);
  assert.equal(a.taskId, 'a3');
  const linked = fold([ev('pre', { id: 'tB', tool: 'Agent', say: 'Check the totals' }), ev('pre', { id: 'tC', tool: 'Agent', say: 'Check the dates' }), ev('substart', { agent: 'a9', id: 'tC' })]);
  assert.equal(sat(linked, 'a9').say, 'Check the dates');
  assert.equal(sat(linked, 'a9').bg, false);
});

test('workflow agents are children of their workflow, in either order', () => {
  const wf = { taskId: 'wt1', runId: 'run1' };
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'w1', tool: 'Workflow', say: 'Reviewing the estimate code', bg: true }), ev('post', { id: 'w1', tool: 'Workflow', bg: true, bgId: 'wt1', wf }), ev('substart', { agent: 'a4', wf }), ev('substart', { agent: 'a5', wf: { runId: 'run1' } })]);
  assert.equal(sat(s, 'a4').parent, 'w1');
  assert.equal(sat(s, 'a5').parent, 'w1');
  assert.equal(sat(s, 'w1').kind, 'workflow');
  assert.deepEqual(S.counts(s).agents, { running: 2, done: 0 });
  const early = fold([ev('substart', { agent: 'a6', wf }), ev('pre', { id: 'w2', tool: 'Workflow', say: 'Reviewing', bg: true }), ev('post', { id: 'w2', tool: 'Workflow', bg: true, bgId: 'wt1', wf })]);
  assert.equal(early.satellites.filter(x => x.kind === 'workflow').length, 1);
  assert.equal(sat(early, 'a6').parent, early.satellites.find(x => x.kind === 'workflow').id);
  const alone = fold([ev('pre', { id: 'w3', tool: 'Workflow', say: 'Reviewing', bg: true })]);
  assert.equal(S.countsLine(S.counts(alone)), '1 running');
});

test('the end of a workflow ends its agents', () => {
  const wf = { taskId: 'wt1', runId: 'run1' };
  const s = fold([ev('pre', { id: 'w1', tool: 'Workflow', say: 'Reviewing', bg: true }), ev('post', { id: 'w1', tool: 'Workflow', bg: true, bgId: 'wt1', wf }), ev('substart', { agent: 'a4', wf }), ev('bgend', { bgId: 'wt1', status: 'completed' })]);
  assert.equal(sat(s, 'w1').state, 'done');
  assert.equal(sat(s, 'a4').state, 'done');
  const killed = fold([ev('pre', { id: 'w1', tool: 'Workflow', say: 'Reviewing', bg: true }), ev('post', { id: 'w1', tool: 'Workflow', bg: true, bgId: 'wt1', wf }), ev('substart', { agent: 'a4', wf }), ev('bgend', { id: 'wt1', status: 'killed' })]);
  assert.equal(sat(killed, 'a4').state, 'stopped');
});

test('a shell inside a sub-agent is a child of that agent and counts in shells', () => {
  const s = fold([ev('substart', { agent: 'a5' }), ev('pre', { agent: 'a5', id: 's5', tool: 'Bash', say: 'Running the build' })]);
  assert.equal(sat(s, 's5').kind, 'shell');
  assert.equal(sat(s, 's5').parent, 'a5');
  assert.equal(S.countsLine(S.counts(s)), '1 agent and 1 shell running');
  const stopped = S.reduce(s, ev('substop', { agent: 'a5', did: ['Built the app.'] }));
  assert.equal(sat(stopped, 's5').state, 'done');
  assert.deepEqual(sat(stopped, 'a5').done, ['Built the app.']);
});

test('a Monitor is a shell with monitor true', () => {
  const s = fold(bgShell('m1', 'mb1', 'Monitor'));
  assert.equal(sat(s, 'm1').kind, 'shell');
  assert.equal(sat(s, 'm1').monitor, true);
  assert.equal(sat(s, 'm1').taskId, 'mb1');
  assert.equal(S.countsLine(S.counts(s)), '1 shell running');
  assert.equal(sat(fold([ev('pre', { id: 'm2', tool: 'Bash', say: 'Watching', monitor: true })]), 'm2').monitor, true);
});

test('a shell ends at post, at fail, at its bgend, or at the main Stop if foreground', () => {
  const fg = fold([ev('pre', { id: 'f1', tool: 'Bash', say: 'Running the tests' }), ev('post', { id: 'f1', tool: 'Bash', ok: true })]);
  assert.equal(sat(fg, 'f1').state, 'done');
  assert.ok(sat(fg, 'f1').endedAt >= sat(fg, 'f1').startedAt);
  const failed = fold([ev('pre', { id: 'f2', tool: 'PowerShell', say: 'Running the tests' }), ev('fail', { id: 'f2', tool: 'PowerShell' })]);
  assert.equal(sat(failed, 'f2').state, 'failed');
  const bg = fold([...bgShell('b1', 'bg1'), ev('bgend', { bgId: 'bg1', status: 'completed' })]);
  assert.equal(sat(bg, 'b1').state, 'done');
  assert.equal(sat(fold([...bgShell('b2', 'bg2'), ev('bgend', { bgId: 'bg2', status: 'failed' })]), 'b2').state, 'failed');
  const lost = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'f3', tool: 'Bash', say: 'Building' }), ev('stop', {})]);
  assert.equal(sat(lost, 'f3').state, 'done');
  const bgAtStop = fold([ev('prompt', { task: 'x' }), ...bgShell('b3', 'bg3'), ev('stop', {})]);
  assert.equal(sat(bgAtStop, 'b3').state, 'running');
});

test('foreground agents and their shells end with the main turn unless a background agent holds them', () => {
  const s = fold([
    ev('prompt', { task: 'x' }),
    ev('pre', { id: 'tA', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'fg1' }),
    ev('pre', { agent: 'fg1', id: 'sh1', tool: 'Bash', say: 'Listing files' }),
    ev('pre', { id: 'tB', tool: 'Agent', say: 'Watch the build', bg: true }), ev('substart', { agent: 'bg1' }), ev('post', { id: 'tB', tool: 'Agent', bg: true, bgId: 'bg1' }),
    ev('pre', { agent: 'bg1', id: 'sh2', tool: 'Bash', say: 'Building' }),
    ev('stop', {}),
  ]);
  assert.deepEqual(['fg1', 'sh1', 'bg1', 'sh2'].map(id => sat(s, id).state), ['done', 'done', 'running', 'running']);
  assert.equal(s.state, 'working');
  assert.equal(sat(S.reduce(s, ev('stopfail', { err: 'other' })), 'sh2').state, 'running');
});

test('a bgend line in the event format ends its task: ok false is failed, intr true is stopped, else done', () => {
  const base = fold(bgShell('b1', 'bg1'));
  assert.equal(sat(S.reduce(base, ev('bgend', { bgId: 'bg1', ok: false })), 'b1').state, 'failed');
  assert.equal(sat(S.reduce(base, ev('bgend', { bgId: 'bg1', intr: true })), 'b1').state, 'stopped');
  assert.equal(sat(S.reduce(base, ev('bgend', { bgId: 'bg1', ok: true })), 'b1').state, 'done');
  assert.equal(sat(S.reduce(base, ev('bgend', { bgId: 'not-seen', id: 'b1' })), 'b1').state, 'done');
  const fgFail = fold([ev('pre', { id: 'f9', tool: 'Bash', say: 'Running the tests' }), ev('post', { id: 'f9', tool: 'Bash', ok: false })]);
  assert.equal(sat(fgFail, 'f9').state, 'failed');
  const agentFail = fold([ev('pre', { id: 'tA', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'a1' }), ev('post', { id: 'tA', tool: 'Agent', ok: false })]);
  assert.equal(sat(agentFail, 'a1').state, 'failed');
});

test('a moved command keeps running in the background', () => {
  const s = fold([ev('pre', { id: 'mv', tool: 'Bash', say: 'Running the long build' }), ev('post', { id: 'mv', tool: 'Bash', moved: true, bgId: 'bmv' })]);
  assert.equal(sat(s, 'mv').state, 'running');
  assert.equal(sat(s, 'mv').bg, true);
  assert.equal(sat(s, 'mv').taskId, 'bmv');
});

test('a background shell reopens if its id notifies running again, and a Stop list can add one', () => {
  const s = fold([...bgShell('b1', 'bg1'), ev('bgend', { bgId: 'bg1', status: 'completed' })]);
  const reopened = S.reduce(s, ev('bgend', { bgId: 'bg1', status: 'running' }));
  assert.equal(sat(reopened, 'b1').state, 'running');
  assert.equal(sat(reopened, 'b1').endedAt, 0);
  const listed = fold([ev('stop', { bgTasks: [{ id: 'bg1', type: 'shell', status: 'running' }, { id: 'mon7', type: 'monitor', status: 'running' }, { id: 'wf7', type: 'workflow', status: 'running' }, { id: 'ag7', type: 'agent', status: 'running' }, { id: 'old', type: 'shell', status: 'completed' }] })], s);
  assert.equal(sat(listed, 'b1').state, 'running');
  assert.equal(sat(listed, 'mon7').monitor, true);
  assert.equal(sat(listed, 'wf7').kind, 'workflow');
  assert.equal(sat(listed, 'ag7').kind, 'agent');
  assert.equal(sat(listed, 'old'), undefined);
  assert.equal(S.reduce(s, ev('bgend', { bgId: 'nobody', status: 'completed' })), s);
  assert.equal(sat(S.reduce(S.empty(ORB), ev('bgend', { bgId: 'new1', status: 'running', tool: 'Agent' })), 'new1').kind, 'agent');
});

test('a task the Stop lists as still running is kept as a background task', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'tA', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'a1' }), ev('stop', { bgTasks: [{ id: 'a1', type: 'agent', status: 'running' }] })]);
  assert.equal(sat(s, 'a1').state, 'running');
  assert.equal(sat(s, 'a1').bg, true);
  assert.equal(sat(s, 'a1').taskId, 'a1');
  assert.equal(sat(S.reduce(s, ev('stopfail', { err: 'other' })), 'a1').state, 'running');
  assert.equal(planStop(sat(s, 'a1'), s).how, 'ask-orb');
});

test('done satellites leave at the next prompt and running ones stay', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'f1', tool: 'Bash', say: 'Testing' }), ev('post', { id: 'f1', tool: 'Bash' }), ...bgShell('b1', 'bg1'), ev('stop', {}), ev('prompt', { task: 'y' })]);
  assert.deepEqual(s.satellites.map(x => x.id), ['b1']);
});

test('satellite files become repo-relative touching when a repoOf is given', () => {
  const repoOf = f => (f.startsWith('/work/restomo/') ? { project: 'restomo', rel: f.slice('/work/restomo/'.length) } : null);
  const s = [ev('substart', { agent: 'a1' }), ev('pre', { agent: 'a1', id: 'e1', tool: 'Edit', say: 'Editing', files: ['/work/restomo/apps/web/a.ts', '/tmp/x'] }), ev('pre', { id: 'e2', tool: 'Write', say: 'Writing', files: ['/work/restomo/apps/api/b.ts'] })].reduce((st, x) => S.reduce(st, x, { repoOf }), S.empty(ORB));
  assert.deepEqual(sat(s, 'a1').touching.files, ['apps/web/a.ts']);
  assert.equal(s.touching.project, 'restomo');
  assert.deepEqual(s.touching.files, ['apps/web/a.ts', 'apps/api/b.ts']);
  assert.deepEqual(s.local.files, ['/work/restomo/apps/web/a.ts', '/tmp/x', '/work/restomo/apps/api/b.ts']);
});

test('a background agent launched before its SubagentStart is one satellite that keeps what it was asked', () => {
  const s = fold([ev('pre', { id: 'tA', tool: 'Agent', say: 'Scan the price list', bg: true }), ev('post', { id: 'tA', tool: 'Agent', bg: true, bgId: 'a7' }), ev('pre', { id: 'tB', tool: 'Agent', say: 'Check the dates' }), ev('substart', { agent: 'a7', atype: 'Explore', atp: 'agent-a7.jsonl' })]);
  assert.deepEqual(s.satellites.map(x => x.id), ['a7']);
  assert.equal(sat(s, 'a7').say, 'Scan the price list');
  assert.equal(sat(s, 'a7').type, 'Explore');
  assert.equal(sat(s, 'a7').atp, 'agent-a7.jsonl');
  assert.deepEqual(s.local.calls.map(c => c.id), ['tB']);
  const noTask = fold([ev('pre', { id: 'tC', tool: 'Agent', say: 'Dig', bg: true }), ev('post', { id: 'tC', tool: 'Agent', bg: true })]);
  assert.deepEqual(noTask.satellites, []);
});

test('a foreground agent ends at its Agent call even without SubagentStop', () => {
  const s = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'tA', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'a8' })]);
  assert.equal(sat(S.reduce(s, ev('post', { id: 'tA', tool: 'Agent' })), 'a8').state, 'done');
  assert.equal(sat(S.reduce(s, ev('fail', { id: 'tA', tool: 'Agent' })), 'a8').state, 'failed');
  assert.equal(sat(S.reduce(s, ev('denied', { id: 'tA', tool: 'Agent' })), 'a8').state, 'stopped');
  const unlinked = S.reduce(fold([ev('pre', { id: 'tZ', tool: 'Agent', say: 'Nothing started' })]), ev('post', { id: 'tZ', tool: 'Agent' }));
  assert.deepEqual(unlinked.local.calls, []);
});

test('a Workflow that fails to start is failed, and a denied shell is stopped', () => {
  const wf = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'w1', tool: 'Workflow', say: 'Reviewing', bg: true }), ev('fail', { id: 'w1', tool: 'Workflow' })]);
  assert.equal(sat(wf, 'w1').state, 'failed');
  assert.deepEqual(wf.done, ['Reviewing did not work.']);
  const denied = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'd1', tool: 'Bash', say: 'Sending the email' }), ev('denied', { id: 'd1', tool: 'Bash' })]);
  assert.equal(sat(denied, 'd1').state, 'stopped');
  assert.deepEqual(denied.done, ['Sending the email was not approved.']);
});

test('at most 400 satellites are kept and running ones stay', () => {
  let s = S.empty(ORB);
  for (let i = 0; i < 300; i++) s = S.reduce(s, ev('substop', { agent: 'old' + i }));
  for (let i = 0; i < 150; i++) s = S.reduce(s, ev('substart', { agent: 'live' + i }));
  assert.equal(s.satellites.length, 400);
  assert.equal(s.satellites.filter(x => x.state === 'running').length, 150);
  assert.equal(sat(s, 'old0'), undefined);
  assert.ok(sat(s, 'old299'));
});

test('a repoOf that throws never breaks the fold, and transcript paths stay local', () => {
  const repoOf = () => { throw new Error('locked'); };
  const s = [ev('session', { session: 's', source: 'startup', tp: 'session.jsonl' }), ev('pre', { id: 'e1', tool: 'Edit', say: 'Editing', files: ['/work/x.ts'] })].reduce((st, x) => S.reduce(st, x, { repoOf }), S.empty(ORB));
  assert.deepEqual(s.touching, { project: '', areas: [], files: [] });
  assert.equal(s.local.tp, 'session.jsonl');
  const odd = S.reduce(s, ev('pre', { id: 'e2', tool: 'Edit', say: 'Editing', files: ['/work/y.ts'] }), { repoOf: () => ({ project: '', rel: 'y.ts' }) });
  assert.deepEqual(odd.touching.files, []);
  assert.ok(!JSON.stringify(S.publicView(s)).includes('session.jsonl'));
});

test('transcript-text renders records as read-only terminal lines', () => {
  const rec = o => JSON.stringify(o);
  const chunk = [
    rec({ type: 'user', message: { role: 'user', content: 'Find the tax code.' } }),
    rec({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'I will search.' }, { type: 'tool_use', id: 'u1', name: 'Grep', input: { pattern: 'taxRate' } }] } }),
    rec({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u1', content: [{ type: 'text', text: 'lib/tax.js:3' }] }] } }),
    rec({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'u2', name: 'Bash', input: { command: 'npm test' } }] } }),
    rec({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'u2', is_error: true, content: 'exit 1' }] } }),
  ].join('\n') + '\n';
  const lines = toLines(chunk);
  assert.deepEqual(lines, ['> Find the tax code.', '⏺ I will search.', '⏺ Grep(taxRate)', '  ⎿  lib/tax.js:3', '⏺ Bash(npm test)', '  ⎿  Error: exit 1']);
});

test('transcript-text shows 40 lines of a result and tolerates unknown records', () => {
  const big = Array.from({ length: 100 }, (_, i) => 'line ' + i).join('\n');
  const chunk = ['not json', JSON.stringify({ type: 'summary', summary: 'x' }), JSON.stringify({ type: 'assistant', message: null }), JSON.stringify({ type: 'progress' }), JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: big }, { type: 'image' }] } }), JSON.stringify(null), '{"type":"user","message":{"content":"half'].join('\n');
  const lines = toLines(chunk);
  assert.equal(lines.length, 41);
  assert.equal(lines[0], '  ⎿  line 0');
  assert.equal(lines[39], '     line 39');
  assert.equal(lines[40], '     … +60 lines');
  assert.deepEqual(toLines(chunk, { resultLines: 2 }).slice(-1), ['     … +98 lines']);
  assert.deepEqual(toLines(''), []);
  assert.deepEqual(toLines(null), []);
});

test('transcript-text reads at most the last 256 KB and accepts a Buffer', () => {
  const pad = 'x'.repeat(1000);
  const recs = Array.from({ length: 600 }, (_, i) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'note ' + i + ' ' + pad }] } }));
  const chunk = recs.join('\n');
  const lines = toLines(Buffer.from(chunk));
  assert.ok(Buffer.byteLength(lines.join('\n')) <= 256 * 1024);
  assert.ok(lines.length < 600);
  assert.match(lines[lines.length - 1], /^⏺ note 599 /);
  assert.ok(lines.every(l => l.startsWith('⏺ note ')));
  assert.equal(toLines(chunk, { maxLines: 3 }).length, 3);
});

test('planStop: background shell, Monitor or agent asks the orb and names the task id', () => {
  const orb = fold([...bgShell('b1', 'bg1'), ...bgShell('m1', 'mon1', 'Monitor'), ev('pre', { id: 'tA', tool: 'Agent', say: 'Find it', bg: true }), ev('substart', { agent: 'ag1' }), ev('post', { id: 'tA', tool: 'Agent', bg: true, bgId: 'ag1' })]);
  for (const [id, task] of [['b1', 'bg1'], ['m1', 'mon1'], ['ag1', 'ag1']]) {
    const p = planStop(sat(orb, id), orb);
    assert.equal(p.how, 'ask-orb', id);
    assert.ok(p.text.includes(task), p.text);
    assert.match(p.text, /TaskStop/);
    assert.match(p.text, /^[A-Z][^!—]*\.$/);
  }
});

test('planStop: a foreground shell or agent interrupts and says it also stops the turn', () => {
  const orb = fold([ev('prompt', { task: 'x' }), ev('pre', { id: 'f1', tool: 'Bash', say: 'Running the tests' }), ev('pre', { id: 'tA', tool: 'Agent', say: 'Look around' }), ev('substart', { agent: 'ag2' })]);
  for (const id of ['f1', 'ag2']) {
    const p = planStop(sat(orb, id), orb);
    assert.equal(p.how, 'interrupt', id);
    assert.match(p.text, /also stops the orb's current turn/);
  }
});

test('planStop: a workflow agent cannot be stopped alone and offers its workflow or the orb', () => {
  const wf = { taskId: 'wt1', runId: 'run1' };
  const orb = fold([ev('pre', { id: 'w1', tool: 'Workflow', say: 'Reviewing', bg: true }), ev('post', { id: 'w1', tool: 'Workflow', bg: true, bgId: 'wt1', wf }), ev('substart', { agent: 'a4', wf })]);
  const p = planStop(sat(orb, 'a4'), orb);
  assert.equal(p.how, 'cannot');
  assert.match(p.text, /workflow/);
  assert.deepEqual(p.offer, [{ kind: 'workflow', id: 'w1' }, { kind: 'orb', id: 'pc1_orb1' }]);
  assert.equal(planStop(sat(orb, 'w1'), orb).how, 'ask-orb');
});

test('planStop: finished, unknown and nested satellites get a plain answer', () => {
  const orb = fold([ev('pre', { id: 'f1', tool: 'Bash', say: 'Testing' }), ev('post', { id: 'f1', tool: 'Bash' }), ev('pre', { id: 'tA', tool: 'Agent', say: 'Dig', bg: true }), ev('substart', { agent: 'ag3' }), ev('post', { id: 'tA', tool: 'Agent', bg: true, bgId: 'ag3' }), ev('pre', { agent: 'ag3', id: 'in1', tool: 'Bash', say: 'Inner build' }), ev('pre', { id: 'b9', tool: 'Bash', say: 'Serving', bg: true })]);
  assert.equal(planStop(sat(orb, 'f1'), orb).how, 'cannot');
  assert.match(planStop(sat(orb, 'f1'), orb).text, /already/);
  const nested = planStop(sat(orb, 'in1'), orb);
  assert.equal(nested.how, 'cannot');
  assert.deepEqual(nested.offer, [{ kind: 'agent', id: 'ag3' }, { kind: 'orb', id: 'pc1_orb1' }]);
  const noTask = planStop(sat(orb, 'b9'), orb);
  assert.equal(noTask.how, 'cannot');
  assert.deepEqual(noTask.offer, [{ kind: 'orb', id: 'pc1_orb1' }]);
  assert.equal(planStop(null, orb).how, 'cannot');
});
