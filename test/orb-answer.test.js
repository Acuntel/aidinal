'use strict';
// An answer never names an orb, with every line built the way the real hooks build it (lib/hook-run.js toEvent), folded
// by lib/status.js and carried to the team board (lib/board.js): a stop that asks in plain words, with no **Questions**
// section, is asking too; a new request after a stop that asked something still moves the orb and its board line on; and
// small talk never names it. Made-up sessions only: nothing here reads a real orb.
const test = require('node:test');
const assert = require('node:assert/strict');
const { toEvent } = require('../lib/hook-run.js');
const S = require('../lib/status.js');
const B = require('../lib/board.js');

const T0 = 1_800_000_000_000;
const FABLE = { id: 'o1', name: 'Fable 1', model: { id: 'fable', name: 'Fable' }, number: 1, color: '#1364b0' };

// Each step as [hook word, its input]; the lines it makes, folded into the orb's status and its board line.
function run(steps) {
  const events = steps.map(([word, input], i) => toEvent(word, { session_id: 's1', transcript_path: '', ...input }, T0 + (i + 1) * 10, {}));
  return events.reduce(({ s, b }, e) => {
    const next = S.reduce(s, e, {});
    return { s: next, b: B.apply(b, 'k', { name: next.name, task: next.local.task, color: next.color, number: next.number }, e) };
  }, { s: S.empty(FABLE), b: {} });
}
const said = prompt => ['prompt', { prompt }];
const replied = text => ['stop', { last_assistant_message: text }];
const START = ['session', { source: 'startup' }];
const named = ({ s, b }) => [s.name, b.orbs.k.name];

test('the hook records a plain question a reply ends on, and only when there is no Questions section', () => {
  const plain = toEvent('stop', { session_id: 's1', last_assistant_message: 'That looks like a typo. Did you mean the estimates, or something new?' }, 1);
  assert.equal(plain.asks, 'Did you mean the estimates, or something new?');
  assert.equal(plain.questions, undefined);
  const listed = toEvent('stop', { session_id: 's1', last_assistant_message: 'Done.\n\n**Questions**\n- Should tax show per room?\n' }, 1);
  assert.deepEqual([listed.questions, listed.asks], [['Should tax show per room?'], undefined]);
  for (const text of ['Moved the tax row.', 'Is it fixed? Yes, it is fixed.', '', 'What next?\n```\nnpm test\n```']) {
    assert.equal(toEvent('stop', { session_id: 's1', last_assistant_message: text }, 1).asks, undefined, text);
  }
  assert.equal(toEvent('stop', { session_id: 's1', last_assistant_message: 'All set.\n\n- **Should the totals move too?**' }, 1).asks, 'Should the totals move too?');
});

test('Sam\'s orb, its stop built from Claude Code\'s plain reply: "ji", a question, then "lead agent" stays numbered', () => {
  const end = run([START, said('ji'), replied('Do you mean the lead agent, or a file?'), said('lead agent'), replied('The lead agent is the main orb.')]);
  assert.deepEqual(named(end), ['Fable 1', 'Fable 1']);
  const then = run([START, said('ji'), replied('That looks like a typo. Did you mean to carry on with the estimates, or start something new?'),
    said('something new')]);
  assert.deepEqual(named(then), ['Fable 1', 'Fable 1']);
  const head = run([START, said('ji'), replied('What did you mean?'), said('wheres the head model'), replied('Do you mean the lead agent, or a file?'),
    said('lead agent')]);
  assert.deepEqual(named(head), ['Fable 1', 'Fable 1'], 'both prompts answer what the orb asked');
});

test('a new request after a reply with a Questions section renames the orb and moves its board task on', () => {
  const asked = '**Did**\n- Fixed the login bug.\n\n**Questions**\n- Should the session last longer than a day?\n';
  const end = run([START, said('Fix the login bug on the estimates page'), replied(asked), said('Now add the storm items to the price book')]);
  assert.deepEqual(named(end), ['Add the storm items to the price book', 'Add the storm items to the price book']);
  assert.equal(end.b.orbs.k.task, 'Now add the storm items to the price book');
  const answered = run([START, said('Fix the login bug on the estimates page'), replied(asked), said('Yes, make it last a week')]);
  assert.deepEqual(named(answered), ['Fix the login bug on the estimates page', 'Fix the login bug on the estimates page']);
});

test('small talk said first never names the orb, and the next prompt that says more does', () => {
  for (const first of ['testing', 'can you hear me', 'hey how are you']) {
    const end = run([START, said(first), replied('I can hear you. What should I work on?'), said('wheres the head model')]);
    assert.equal(end.s.name, 'Fable 1', `${first}: a short question back answers what the orb asked`);
    const free = run([START, said(first), replied('Ready.'), said('wheres the head model')]);
    assert.deepEqual(named(free), ['Wheres the head model', 'Wheres the head model'], first);
  }
});
