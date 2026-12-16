'use strict';
// A helper's Stop and the whole orb's (lib/sat-control.js), moved out of the viewer part (parts/36-viewer.js) so the
// viewer window and the remote (ctx.sats, lib/remote-helper-routes.js) follow the same rules. These are the viewer's
// Stop cases (test/viewer-part.test.js runs them through its doors, unchanged), here on the module itself with a
// made-up orb: a queued TaskStop message, Esc with its sentence, or why not and what can be stopped instead; nothing
// typed while the orb waits on a menu or holds unsent words; the whole orb asked first, then its process tree ended.
// Then what the remote adds: each helper as it lists them, and ctx.sats over the viewer's own lookups.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const control = require('../lib/sat-control.js');

const ORB_ID = 'patpc0a1b_mb2k1x9z_4c1a';
const NOW = 1800000000000;
const MIN = 60000;
const ESC = '\x1b';

function sat(over = {}) {
  return { id: 'toolu_bg1', kind: 'shell', parent: '', monitor: false, state: 'running', bg: true, say: 'Run the build in the background', type: '', model: '',
    step: '', done: [], touching: { files: [] }, startedAt: NOW - 3 * MIN, endedAt: 0, taskId: 'bsmoke1', atp: '', inferred: false, ...over };
}

function statusWith(satellites, over = {}) {
  return { v: 2, id: ORB_ID, name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, state: 'working', waiting: null, question: '', options: [],
    ...over, satellites, local: { session: 'sess-1', ...(over.local || {}) } };
}

// An orb's record with a terminal that only records, and the shell's functions the rules call.
function rig(over = {}) {
  const typed = [], stops = [], restarts = [];
  const rec = { key: 'fable#1', id: 'fable', orbId: ORB_ID, term: { pid: 0, writes: [], write(d) { this.writes.push(d); } }, queued: [] };
  const ctx = {
    typeWhenReady: (r, words, opts) => { typed.push({ key: r.key, words, opts }); return over.typed || 'queued'; },
    stopTerm: r => { stops.push({ key: r.key, term: r.term }); r.term = null; return true; },
    restartTerm: r => { restarts.push(r.key); return over.restart !== false; },
  };
  return { rec, ctx, typed, stops, restarts };
}

const stopOne = (r, status, s, more = {}) => control.stopSat({ ctx: r.ctx, rec: r.rec, status, sat: s, unsent: false, ...more });
const ASKED = 'The orb was asked to stop it. Claude Code reads the message as soon as it can.';
const NOT_RUNNING = 'Claude Code is not running in this orb, so there was nothing to stop.';

// ---------- one helper's Stop ----------

test('Stop on a background shell types the TaskStop instruction into the orb as a queued message', () => {
  const r = rig();
  const s = sat();
  assert.deepEqual(stopOne(r, statusWith([s]), s), { ok: true, how: 'ask-orb', did: 'queued', said: ASKED });
  assert.deepEqual(r.typed, [{ key: 'fable#1', words: 'Please use TaskStop to stop the background task bsmoke1 now, and leave every other task running.', opts: { enter: true } }]);
  assert.deepEqual(r.rec.term.writes, []);
  r.rec.term = null;
  assert.deepEqual(stopOne(r, statusWith([s]), s), { ok: false, why: NOT_RUNNING }, 'with no Claude Code running there is no one to ask');
  assert.equal(r.typed.length, 1);
});

test('Stop on an orb that closed as it was asked says so', () => {
  const r = rig({ typed: 'closed' });
  const s = sat();
  assert.deepEqual(stopOne(r, statusWith([s]), s), { ok: false, why: 'Its orb has closed, so there is nothing more to show.' });
});

test('Stop on a foreground shell presses Esc in the orb, and says it also stops the orb\'s turn', () => {
  const r = rig();
  const s = sat({ id: 'toolu_fg1', bg: false, taskId: '' });
  assert.deepEqual(stopOne(r, statusWith([s]), s), { ok: true, how: 'interrupt', said: 'Stopping this shell also stops the orb\'s current turn.' });
  assert.deepEqual(r.rec.term.writes, [ESC]);
  r.rec.term = null;
  assert.deepEqual(stopOne(r, statusWith([s]), s), { ok: false, why: NOT_RUNNING });
});

test('a helper that cannot be stopped alone says so and offers its workflow or the whole orb, and only those', () => {
  const r = rig();
  const wf = sat({ id: 'wf1', kind: 'workflow', taskId: 'wf1', say: 'Review the changes' }), inner = sat({ id: 'toolu_in', bg: false, taskId: '', parent: 'wf1' });
  const status = statusWith([wf, inner]);
  const a = stopOne(r, status, inner);
  assert.deepEqual(a, { ok: false, how: 'cannot', why: 'This shell is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.',
    offer: [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: ORB_ID }] });
  assert.deepEqual(stopOne(r, status, inner, { want: 'toolu_bg9' }), { ok: false, why: 'That is not something this helper can stop.' });
  assert.deepEqual(stopOne(r, status, inner, { want: ORB_ID }), { ok: false, why: 'That is not something this helper can stop.' }, 'the whole orb has its own Stop');
  const w = stopOne(r, status, inner, { want: 'wf1' });
  assert.deepEqual([w.ok, w.how], [true, 'ask-orb']);
  assert.match(r.typed[0].words, /TaskStop to stop the background task wf1 now/);
  assert.equal(stopOne(r, status, inner, { want: 'toolu_in' }).how, 'cannot', 'its own id is its own Stop');
});

const WAITING = 'The orb is waiting for an answer, so Stop cannot ask it now. Answer it in the orb, or stop the whole orb.';

test('Stop types nothing into an orb that waits on a menu or a picker, and offers the whole orb instead', () => {
  const r = rig();
  const whole = [{ kind: 'orb', id: ORB_ID }];
  const s = sat(), fg = sat({ id: 'toolu_fg1', bg: false, taskId: '' });
  assert.deepEqual(stopOne(r, statusWith([s], { waiting: 'keys' }), s), { ok: false, how: 'waiting', why: WAITING, offer: whole });
  assert.deepEqual(stopOne(r, statusWith([s], { waiting: 'question', options: ['Yes', 'No'] }), s), { ok: false, how: 'waiting', why: WAITING, offer: whole });
  assert.deepEqual(stopOne(r, statusWith([fg], { waiting: 'keys' }), fg), { ok: false, how: 'waiting', offer: whole,
    why: 'The orb is waiting for an answer, so Stop cannot press Esc there now. Answer it in the orb, or stop the whole orb.' });
  const wf = sat({ id: 'wf1', kind: 'workflow', taskId: 'wf1' }), inner = sat({ id: 'toolu_in', bg: false, taskId: '', parent: 'wf1' });
  assert.equal(stopOne(r, statusWith([wf, inner], { waiting: 'keys' }), inner, { want: 'wf1' }).how, 'waiting', 'nor what its own Stop offered');
  assert.deepEqual(r.typed, []);
  assert.deepEqual(r.rec.term.writes, []);
});

test('a question asked in words, with no picker, leaves Stop free to ask the orb', () => {
  const r = rig();
  const s = sat();
  const status = statusWith([s], { waiting: 'question', question: 'Should I update the tests too?', local: { ask: { id: '', kind: 'text' } } });
  assert.equal(stopOne(r, status, s).how, 'ask-orb');
  assert.equal(r.typed.length, 1);
});

test('Stop types nothing while words wait unsent in the orb\'s prompt: its Enter would send them too, and its Esc could go to them', () => {
  const r = rig();
  const whole = [{ kind: 'orb', id: ORB_ID }];
  const s = sat(), fg = sat({ id: 'toolu_fg1', bg: false, taskId: '' });
  assert.deepEqual(stopOne(r, statusWith([s]), s, { unsent: true }), { ok: false, how: 'unsent', offer: whole,
    why: 'Words wait unsent in the orb\'s prompt, and Stop would send them with its own. Send or clear them in the orb, or stop the whole orb.' });
  assert.deepEqual(stopOne(r, statusWith([fg]), fg, { unsent: true }), { ok: false, how: 'unsent', offer: whole,
    why: 'Words wait unsent in the orb\'s prompt, and Stop\'s Esc could go to them instead of the turn. Send or clear them in the orb, or stop the whole orb.' });
  assert.deepEqual(r.typed, []);
  assert.deepEqual(r.rec.term.writes, []);
});

// ---------- the whole orb ----------

const ASK = 'Stop the whole orb? Claude Code ends, with every agent and shell it started. You can resume the chat after.';

test('stopping the whole orb asks first, then takes the terminal from the orb, ends its tree by its pid and lets the terminal go', async () => {
  const r = rig();
  const order = [];
  const real = { pid: 4242, write() {}, kill() { order.push('released'); } };
  r.rec.term = real;
  const killTree = async pid => { order.push(`tree ${pid}`); return { ok: true }; };
  assert.deepEqual(await control.stopOrb({ ctx: r.ctx, rec: r.rec, confirm: false, killTree }), { ok: false, ask: ASK });
  assert.deepEqual([order, r.stops], [[], []], 'nothing ends before the person says so');
  const a = await control.stopOrb({ ctx: r.ctx, rec: r.rec, confirm: true, killTree });
  assert.deepEqual(a, { ok: true, stopped: true, said: 'The orb stopped, with everything it started. Resume starts it again on the same chat.', offer: [{ kind: 'resume' }] });
  assert.deepEqual(order, ['tree 4242', 'released'], 'the tree ends while it can still be followed, and the real terminal is let go after');
  assert.equal(r.stops.length, 1);
  assert.notEqual(r.stops[0].term, real, 'the shell stops a stand-in, so the end reads as a stop and its own kill touches nothing');
  assert.equal(r.stops[0].term.pid, 0);
});

test('stopping the whole orb with nothing running, or a tree that would not end, says so', async () => {
  const r = rig();
  r.rec.term = null;
  assert.deepEqual(await control.stopOrb({ ctx: r.ctx, rec: r.rec, confirm: true, killTree: async () => ({ ok: true }) }), { ok: false, why: NOT_RUNNING });
  let released = 0;
  r.rec.term = { pid: 4242, write() {}, kill() { released += 1; } };
  const a = await control.stopOrb({ ctx: r.ctx, rec: r.rec, confirm: true, killTree: async () => ({ ok: false }) });
  assert.equal(a.said, 'The orb stopped, but Covort could not end every process it started, so some may still be running.');
  assert.equal(released, 1, 'its own kill still ends what is on its console');
  r.rec.term = { pid: 4243, write() {}, kill() { throw new Error('already gone'); } };
  assert.equal((await control.stopOrb({ ctx: r.ctx, rec: r.rec, confirm: true, killTree: async () => { throw new Error('no taskkill'); } })).stopped, true);
  r.rec.term = { pid: 0, write() {}, kill() {} };
  let asked = 0;
  assert.equal((await control.stopOrb({ ctx: r.ctx, rec: r.rec, confirm: true, killTree: async () => { asked += 1; return { ok: true }; } })).said,
    'The orb stopped, but Covort could not end every process it started, so some may still be running.', 'a terminal with no pid has no tree to follow');
  assert.equal(asked, 0);
});

test('resume starts Claude Code again on the same chat, once it has stopped', () => {
  const r = rig();
  assert.deepEqual(control.resume({ ctx: r.ctx, rec: r.rec }), { ok: true, said: 'Claude Code is already running in this orb.' });
  r.rec.term = null;
  assert.deepEqual(control.resume({ ctx: r.ctx, rec: r.rec }), { ok: true, said: 'Claude Code is starting again on the same chat.' });
  assert.deepEqual(r.restarts, ['fable#1']);
  const no = rig({ restart: false });
  no.rec.term = null;
  assert.deepEqual(control.resume({ ctx: no.ctx, rec: no.rec }), { ok: false, why: 'Claude Code could not start again in this orb.' });
});

test('killTree ends a process this test started, by its tree, and answers whether it did', { timeout: 60000 }, async t => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise(resolve => child.once('exit', () => resolve(true)));
  t.after(() => { try { child.kill(); } catch { /* already gone */ } });
  await new Promise(resolve => child.once('spawn', resolve));
  assert.deepEqual(await control.killTree(child.pid), { ok: true });
  assert.equal(await exited, true);
});

// ---------- what the remote adds ----------

test('satIn finds a helper by its id, or by the id it went on under after the status part joined it with another', () => {
  const status = statusWith([sat(), sat({ id: 'toolu_fg1' })], { local: { alias: { toolu_old: 'toolu_fg1' } } });
  assert.equal(control.satIn(status, 'toolu_bg1').id, 'toolu_bg1');
  assert.equal(control.satIn(status, 'toolu_old').id, 'toolu_fg1');
  assert.equal(control.satIn(status, 'toString'), null, 'nothing the alias map inherits');
  assert.equal(control.satIn(status, ''), null);
  assert.equal(control.satIn(null, 'toolu_bg1'), null);
});

test('listOf gives each helper as the remote lists it: running groups first, a child after its parent, and Stop\'s own words', () => {
  const status = statusWith([
    sat({ id: 'toolu_done', kind: 'agent', bg: true, state: 'done', say: 'check the tax table', startedAt: NOW - 9 * MIN, endedAt: NOW - 5 * MIN, taskId: 'a1' }),
    sat({ id: 'wf1', kind: 'workflow', taskId: 'wf1', say: 'Restomo update', step: '12 of 30' }),
    sat({ id: 'toolu_a2', kind: 'agent', bg: false, parent: 'wf1', taskId: '', say: 'Read the room sizes', model: 'claude-sonnet-4-5' }),
    sat({ id: 'toolu_bg1' }), 'not a helper', { id: '' },
  ]);
  const items = control.listOf({ status, unsent: false, now: NOW });
  assert.deepEqual(items.map(i => i.id), ['wf1', 'toolu_a2', 'toolu_bg1', 'toolu_done']);
  assert.deepEqual(items[0], { id: 'wf1', kind: 'workflow', kindWord: 'workflow', parent: '', state: 'running', running: true, minutes: 3, model: '',
    label: 'A workflow is running. Restomo update.', doing: 'Restomo update.', step: 'Step 12 of 30', terminal: 'none',
    stop: { how: 'ask-orb', say: 'Stop asks the orb to end this background task and leave the rest running.', offer: [] } });
  assert.deepEqual([items[1].parent, items[1].terminal, items[1].model, items[1].stop.how], ['wf1', 'transcript', 'claude-sonnet-4-5', 'cannot']);
  assert.deepEqual(items[1].stop.offer, [{ kind: 'workflow', id: 'wf1' }, { kind: 'orb', id: ORB_ID }]);
  assert.deepEqual([items[2].kind, items[2].terminal, items[2].doing], ['shell', 'live', 'Run the build in the background.']);
  assert.deepEqual([items[3].state, items[3].running, items[3].minutes, items[3].doing, items[3].terminal], ['done', false, 4, 'Check the tax table.', 'transcript']);
  assert.deepEqual(items[3].stop, { how: 'cannot', say: 'This agent has already finished.', offer: [] });
  assert.equal(control.listOf({ status, unsent: true, now: NOW })[2].stop.how, 'unsent', 'words unsent in its prompt show before Stop is pressed');
  assert.deepEqual(control.listOf({ status: null, unsent: false, now: NOW }), []);
});

// ctx.sats as the viewer part builds it: its own lookups, made up here.
function satsRig(over = {}) {
  const r = rig();
  const status = statusWith([sat(), sat({ id: 'toolu_fg1', bg: false, taskId: '' })]);
  let open = true;
  const reads = [];
  const sats = control.createSats({
    ctx: r.ctx, live: rec => (open && rec === r.rec ? rec : null), statusOf: () => status, unsent: () => over.unsent === true,
    killTree: async () => ({ ok: true }), now: () => NOW,
    read: (rec, st, s) => { reads.push(s.id); return over.read ? over.read(s) : { text: 'line one\nline two\n', live: true, start: 0 }; },
  });
  return { ...r, status, sats, reads, close: () => { open = false; } };
}

test('ctx.sats lists an open orb\'s helpers, stops one or the whole orb, and resumes it, through the same rules', async () => {
  const x = satsRig();
  const listed = x.sats.list(x.rec);
  assert.deepEqual(listed.items.map(i => i.id), ['toolu_bg1', 'toolu_fg1']);
  assert.deepEqual(x.sats.stop(x.rec, 'toolu_bg1'), { ok: true, how: 'ask-orb', did: 'queued', said: ASKED });
  assert.deepEqual(x.sats.stop(x.rec, 'toolu_gone'), { error: 'That helper is no longer on the map.' });
  assert.deepEqual(await x.sats.stopOrb(x.rec), { ok: false, ask: ASK }, 'only a confirm that is exactly true stops it');
  assert.deepEqual(await x.sats.stopOrb(x.rec, 'yes'), { ok: false, ask: ASK });
  assert.equal((await x.sats.stopOrb(x.rec, true)).stopped, true);
  assert.deepEqual(x.sats.resume(x.rec), { ok: true, said: 'Claude Code is starting again on the same chat.' });
  const held = satsRig({ unsent: true });
  assert.equal(held.sats.stop(held.rec, 'toolu_bg1').how, 'unsent', 'words unsent in its prompt, as the viewer part knows them');
  assert.deepEqual(held.typed, []);
});

test('ctx.sats answers nothing about an orb that closed, or a record that is not one of the open orbs', async () => {
  const x = satsRig();
  const other = { ...x.rec };
  const CLOSED = { error: 'Its orb has closed, so there is nothing more to show.' };
  assert.deepEqual(x.sats.list(other), CLOSED);
  x.close();
  assert.deepEqual(x.sats.list(x.rec), CLOSED);
  assert.deepEqual(x.sats.stop(x.rec, 'toolu_bg1'), CLOSED);
  assert.deepEqual(await x.sats.stopOrb(x.rec, true), CLOSED);
  assert.deepEqual(x.sats.resume(x.rec), CLOSED);
  assert.deepEqual(x.sats.transcript(x.rec, 'toolu_bg1'), CLOSED);
  assert.deepEqual(x.typed, []);
  assert.deepEqual(x.reads, []);
});

test('ctx.sats gives a helper\'s newest output without its command, its first line whole, and says when there is none', () => {
  const x = satsRig();
  assert.deepEqual(x.sats.transcript(x.rec, 'toolu_bg1'), { id: 'toolu_bg1', kind: 'live', live: true, cut: false, text: 'line one\nline two\n', say: '' });
  const cut = satsRig({ read: () => ({ text: 'ne one\nline two\n', live: false, start: 100, cmd: 'npm run build -- --token-file x' }) });
  const c = cut.sats.transcript(cut.rec, 'toolu_bg1');
  assert.deepEqual([c.text, c.cut], ['line two\n', true], 'a read that started inside a line starts at the next one');
  assert.doesNotMatch(JSON.stringify(c), /token-file/, 'a shell\'s exact command never leaves the viewer');
  const records = satsRig({ read: () => ({ text: 'whole record\n', live: true, start: 100, jsonl: true }) });
  assert.equal(records.sats.transcript(records.rec, 'toolu_bg1').text, 'whole record\n', 'a transcript\'s records start whole already');
  const none = satsRig({ read: () => ({ text: '', live: false, say: 'The output shows here when the command finishes.' }) });
  assert.equal(none.sats.transcript(none.rec, 'toolu_fg1').say, 'The output shows here when the command finishes.');
  const gone = satsRig({ read: () => ({ text: '', missing: true, start: 0 }) });
  assert.equal(gone.sats.transcript(gone.rec, 'toolu_bg1').say, 'This helper has not written anything to show yet.');
  assert.deepEqual(x.sats.transcript(x.rec, 'toolu_gone'), { error: 'That helper is no longer on the map.' });
});

// ---------- ctx.sats through the viewer part itself (test/fixtures/viewer-part/rig.js) ----------

const fs = require('fs');
const viewerRig = require('./fixtures/viewer-part/rig');

test('the viewer part gives ctx.sats: the helpers its status lists, their Stop through the same rules, and what it knows of the prompt', async t => {
  const r = viewerRig.rig(t);
  viewerRig.writeStatus(r, [viewerRig.sat(), viewerRig.sat({ id: 'toolu_ag1', kind: 'agent', bg: true, taskId: 'a7', say: 'check the tax table' })]);
  const listed = r.ctx.sats.list(r.rec);
  assert.deepEqual(listed.items.map(i => [i.id, i.kind, i.minutes, i.stop.how]), [['toolu_bg1', 'shell', 3, 'ask-orb'], ['toolu_ag1', 'agent', 3, 'ask-orb']]);
  assert.deepEqual(r.ctx.sats.stop(r.rec, 'toolu_ag1'), { ok: true, how: 'ask-orb', did: 'queued', said: ASKED });
  assert.match(r.typed[0].words, /TaskStop to stop the background task a7 now/);
  await r.orbCall('sat.prompt', { unsent: true });
  assert.equal(r.ctx.sats.list(r.rec).items[0].stop.how, 'unsent', 'words the person left in the orb\'s prompt count here too');
  assert.equal(r.ctx.sats.stop(r.rec, 'toolu_bg1').how, 'unsent');
  assert.equal(r.typed.length, 1);
  assert.deepEqual(await r.ctx.sats.stopOrb(r.rec, false), { ok: false, ask: ASK });
});

test('ctx.sats reads a helper\'s newest output from the viewer\'s own sources, never its command, and a large one from a whole line', async t => {
  const r = viewerRig.rig(t);
  viewerRig.writeStatus(r, [viewerRig.sat()]);
  const out = path.join(r.root, 'out.output');
  viewerRig.shellRecord(r, 'toolu_bg1', { out });
  fs.writeFileSync(out, 'compiling\nbuilt in 4 s\n');
  const a = r.ctx.sats.transcript(r.rec, 'toolu_bg1');
  assert.deepEqual(a, { id: 'toolu_bg1', kind: 'live', live: true, cut: false, text: 'compiling\nbuilt in 4 s\n', say: '' });
  assert.doesNotMatch(JSON.stringify(a), /token-file|npm run build/, 'its exact command stays in the viewer');
  fs.writeFileSync(out, `${'x'.repeat(60 * 1024)}\nthe newest line\n`);
  const big = r.ctx.sats.transcript(r.rec, 'toolu_bg1');
  assert.deepEqual([big.cut, big.text], [true, 'the newest line\n'], 'the newest 48 KB, from the first whole line in them');
  fs.rmSync(out);
  assert.equal(r.ctx.sats.transcript(r.rec, 'toolu_bg1').say, 'This helper has not written anything to show yet.');
  viewerRig.writeStatus(r, [viewerRig.sat({ id: 'toolu_fg1', bg: false, taskId: '' })]);
  assert.equal(r.ctx.sats.transcript(r.rec, 'toolu_fg1').say, 'The output shows here when the command finishes.');
});

test('ctx.sats answers nothing about an orb whose window closed, or a record the viewer part does not hold', async t => {
  const r = viewerRig.rig(t);
  viewerRig.writeStatus(r, [viewerRig.sat()]);
  const CLOSED = { error: 'Its orb has closed, so there is nothing more to show.' };
  assert.deepEqual(r.ctx.sats.list({ ...r.rec }), CLOSED, 'a copy of a record is not the open orb');
  assert.deepEqual(r.ctx.sats.list(null), CLOSED);
  r.rec.win.close();
  assert.deepEqual(r.ctx.sats.list(r.rec), CLOSED);
  assert.deepEqual(r.ctx.sats.stop(r.rec, 'toolu_bg1'), CLOSED);
  assert.deepEqual(r.typed, []);
});

test('createSats needs the viewer part\'s lookups', () => {
  assert.throws(() => control.createSats({}), /needs/);
  assert.throws(() => control.createSats(null), /needs/);
});

test('the moved helpers keep their shapes: a step in words, a sentence, and which terminal a helper has', () => {
  assert.deepEqual(control.stepOf('3 of 5'), { n: 3, of: 5, label: 'Step 3 of 5' });
  assert.deepEqual(control.stepOf('9 of 5'), { n: 5, of: 5, label: 'Step 5 of 5' });
  assert.equal(control.stepOf('0 of 0'), null);
  assert.equal(control.stepOf(''), null);
  assert.equal(control.sentence('  check   the table '), 'Check the table.');
  assert.equal(control.sentence('Done?'), 'Done?');
  assert.equal(control.sentence(7), '');
  assert.deepEqual(['workflow', 'agent'].map(kind => control.terminalKind(sat({ kind }))), ['none', 'transcript']);
  assert.deepEqual([control.terminalKind(sat()), control.terminalKind(sat({ state: 'done' }))], ['live', 'output']);
  assert.deepEqual([control.terminalKind(sat({ bg: false })), control.terminalKind(sat({ bg: false, state: 'failed' }))], ['after', 'output']);
  assert.ok(path.isAbsolute(require.resolve('../lib/sat-control.js')));
});
