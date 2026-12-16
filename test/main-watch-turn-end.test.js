'use strict';
// How the main orb's watch (lib/main-watch.js) ends a turn: a person's Esc runs no Stop hook, so the transcript's
// "[Request interrupted" record ends the turn; a turn still runs while it thinks for longer than the 90 s quiet rule;
// and a turn's answer is the main agent's words after its last tool, looked at again when they reach the transcript a
// beat after its Stop, and only then the words it wrote before its tools. Temp folders and a hand-moved clock only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fakeClock = require('./fixtures/main-term/clock.js');
const F = require('./fixtures/main-term/files.js');
const mainWatch = require('../lib/main-watch.js');

function rig() {
  const clock = fakeClock.create();
  const dir = F.orbDir('turn-end');
  const tr = F.transcript(dir);
  const watch = mainWatch.createMainWatch({ dir, clock });
  const answers = [];
  watch.on('answer', a => answers.push(a.text));
  const T = clock.now();
  F.lines(dir, { t: T, e: 'session', source: 'startup', session: F.SESSION, tp: tr.tp });
  return { watch, clock, dir, tr, answers, T, lines: (...evs) => F.lines(dir, ...evs) };
}

const interrupted = (tr, at, text = '[Request interrupted by user]') => tr.add({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'text', text }] }, timestamp: new Date(at).toISOString() });

test('a person\'s Esc with no tool in flight ends the turn from the transcript\'s interrupt record, written once as a line of its own', () => {
  const t = rig();
  t.lines({ t: t.T + 10, e: 'prompt', task: 'Write the long plan.' });
  t.tr.prompt('Write the long plan.', t.T + 11);
  t.watch.read(t.T + 20);
  assert.deepEqual([t.watch.facts(t.T + 20).busy, t.watch.facts(t.T + 20).running], [true, true]);
  interrupted(t.tr, t.T + 500);
  const r = t.watch.read(t.T + 600);
  assert.deepEqual(r.events.map(e => [e.e, e.intr]), [['fail', true]], 'the interrupt is folded as a stopped step of the turn');
  const f = t.watch.facts(t.T + 600);
  assert.deepEqual([f.busy, f.running, f.working], [false, false, false]);
  assert.equal(t.watch.status().local.turn, 'interrupted');
  assert.deepEqual(r.prompts, [], 'the interrupt record is never a prompt');
  assert.equal(F.readLines(t.dir).filter(l => l.e === 'fail' && l.intr === true).length, 1, 'written once to events.jsonl');
  assert.deepEqual(t.watch.read(t.T + 700).events, [], 'and folded once');
});

test('a tool interrupted for its use ends the turn the same way, and an interrupt in a sub-agent ends nothing', () => {
  const t = rig();
  t.lines({ t: t.T + 10, e: 'prompt', task: 'Go.' });
  t.watch.read(t.T + 20);
  t.tr.add({ type: 'user', isSidechain: true, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, timestamp: new Date(t.T + 30).toISOString() });
  t.watch.read(t.T + 40);
  assert.equal(t.watch.facts(t.T + 40).running, true, 'a sub-agent\'s record leaves the main turn running');
  interrupted(t.tr, t.T + 50, '[Request interrupted by user for tool use]');
  t.watch.read(t.T + 60);
  assert.equal(t.watch.facts(t.T + 60).running, false);
});

test('a turn that thinks for longer than 90 s with no line still runs, though it no longer reads as busy', () => {
  const t = rig();
  t.lines({ t: t.T + 10, e: 'prompt', task: 'Think hard.' });
  t.watch.read(t.T + 20);
  const later = t.T + 91000;
  const f = t.watch.facts(later);
  assert.deepEqual([f.busy, f.running], [false, true]);
});

test('words written after the turn\'s last tool are its answer, even when they reach the transcript a beat after its Stop', () => {
  const t = rig();
  t.lines({ t: t.T + 10, e: 'prompt', task: 'How are the orbs?' });
  t.tr.reply('Let me look at the orbs.', t.T + 20);
  t.lines({ t: t.T + 30, e: 'pre', id: 'b1', tool: 'Bash', say: 'Looked at the orbs' }, { t: t.T + 40, e: 'post', id: 'b1', tool: 'Bash', ok: true },
    { t: t.T + 60, e: 'stop' });
  t.watch.read(t.T + 70);
  assert.deepEqual(t.answers, [], 'the words before its tools are not taken at once');
  t.tr.reply('Sonnet 1 is working and Opus 2 is done.', t.T + 50);
  t.watch.read(t.T + 400);
  assert.deepEqual(t.answers, ['Sonnet 1 is working and Opus 2 is done.']);
  t.watch.read(t.T + 5000);
  assert.deepEqual(t.answers, ['Sonnet 1 is working and Opus 2 is done.'], 'and only once');
});

test('a turn that ends on a tool with no words after it gets the words it wrote before, once its wait is over', () => {
  const t = rig();
  t.lines({ t: t.T + 10, e: 'prompt', task: 'Start Sonnet.' });
  t.tr.reply('Starting Sonnet now.', t.T + 20);
  t.lines({ t: t.T + 30, e: 'pre', id: 'b1', tool: 'Bash' }, { t: t.T + 40, e: 'post', id: 'b1', tool: 'Bash', ok: true }, { t: t.T + 60, e: 'stop' });
  t.watch.read(t.T + 70);
  t.watch.read(t.T + 1000);
  assert.deepEqual(t.answers, []);
  t.watch.read(t.T + 70 + mainWatch.ANSWER_WAIT_MS + 1);
  assert.deepEqual(t.answers, ['Starting Sonnet now.']);
});

test('a sub-agent\'s tool lines do not move where the main agent\'s answer starts', () => {
  const t = rig();
  t.lines({ t: t.T + 10, e: 'prompt', task: 'Ask a helper.' }, { t: t.T + 20, e: 'pre', id: 'a1', tool: 'Agent' });
  t.tr.reply('The helper found two orbs.', t.T + 50);
  t.lines({ t: t.T + 40, e: 'post', id: 'a1', tool: 'Agent', ok: true }, { t: t.T + 60, e: 'pre', id: 's1', tool: 'Read', agent: 'ag1' }, { t: t.T + 70, e: 'stop' });
  t.watch.read(t.T + 80);
  assert.deepEqual(t.answers, ['The helper found two orbs.']);
});
