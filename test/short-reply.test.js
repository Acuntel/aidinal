'use strict';
// lib/short-reply.js: a short reply to an orb ("yes", "go ahead", "2", "/compact") never becomes what the orb works on;
// a prompt replaces the task only when the orb has none yet or the prompt reads as a new request.
const test = require('node:test');
const assert = require('node:assert/strict');

const { isReply, taskAfter } = require('../lib/short-reply.js');

const WORK = 'Fix the layout of the estimates tab so it matches the scan';

test('yes and no words, thanks and go-ahead phrases are replies, at any length', () => {
  for (const reply of ['yes', 'Yes.', 'no', 'Nope', 'yeah', 'ok', 'OK!', 'okay', 'sure', 'Sure thing', 'thanks', 'Thank you',
    'go ahead', 'Go ahead.', 'continue', 'Continue.', 'do it', 'Do it!', 'yes do it', 'Yes, go ahead, thanks.',
    'ok sounds good, go ahead please', 'Sure, keep going', 'lgtm', 'Looks good', 'Perfect, thank you so much', 'proceed']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('a number or letter choice is a reply', () => {
  for (const reply of ['1', '2)', '(3)', '42 / 7 = 6', 'b', 'B.', 'option 2', 'Option B', 'the second one', '#4']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('a slash command is a reply, however long', () => {
  for (const reply of ['/compact', '/model opus', '/clear', ' /review the whole estimates tab and every report that reads it']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('three words or fewer without a request verb are a reply', () => {
  for (const reply of ['the left one', 'Not yet', 'Totals', 'why', 'what about tax', 'Same as before']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('a request verb aimed only at "it" or "that" names nothing new, so it is a reply', () => {
  for (const reply of ['fix it', 'Ship it.', 'Run that again', 'yes, fix it please', 'ok push it']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('a short request with a verb and its own object is new work', () => {
  for (const work of ['Add storm items', 'Fix the tax row', 'Deploy restomo', 'yes, add storm items', 'Use the Postgres pool']) {
    assert.equal(isReply(work), false, work);
  }
});

test('a request verb with its own object reads as a new request, at any length', () => {
  for (const work of [WORK, 'Yes, add the storm items to the price book', 'Fix the tax row. Then run the tests.',
    'Let\'s add the storm items', 'ok so now rewrite the summary']) {
    assert.equal(isReply(work), false, work);
  }
});

test('a sentence of more than eight words that is not a question reads as a new request without a request verb', () => {
  assert.equal(isReply('The totals should sit under the summary with tax on its own row'), false);
  assert.equal(isReply('No, the totals belong under the summary'), true, 'eight words or fewer stay a reply');
  assert.equal(isReply('Continue the estimates tab layout'), true, 'continue names no new work of its own');
});

test('questions and choices in natural words are replies, however many words they have', () => {
  for (const reply of ['Did the tests pass?', 'Why did that fail?', 'Is it done yet?', 'Did you run the tests?',
    'Go with option 2', 'Let\'s go with B', 'Yes, go with option 2', 'Go with the second one', 'I\'ll take option B.',
    'Use option 2', 'Pick the first one', 'Why does the summary show a different total than the estimate tab does?',
    'What happens to the tax row when the carrier rules change the overhead and profit?']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('a question that asks for work politely, with a verb and its own object, is a new request', () => {
  for (const work of ['Can you add the storm items to the price book?', 'Could you fix the tax row?', 'ok, can you rewrite the summary?']) {
    assert.equal(isReply(work), false, work);
  }
  assert.equal(isReply('Can you check?'), true, 'a polite ask with nothing of its own names no new work');
});

test('a routine step such as running the tests or the build names no new work', () => {
  for (const reply of ['run the tests', 'Run the build', 'Do it. Then run the tests.', 'check the tests again']) {
    assert.equal(isReply(reply), true, reply);
  }
});

test('the line typed into an orb brought back, empty text and anything not text are replies', () => {
  for (const reply of ['Continue where you left off.', 'continue where you left off', '', '   ', null, undefined, 7, {}, ['yes']]) {
    assert.equal(isReply(reply), true, String(reply));
  }
});

test('taskAfter: the first prompt is the task, however short', () => {
  assert.equal(taskAfter('', 'yes'), 'yes');
  assert.equal(taskAfter(undefined, 'Totals'), 'Totals');
  assert.equal(taskAfter(null, WORK), WORK);
});

test('taskAfter: a short reply keeps the task the orb already has', () => {
  for (const reply of ['yes', 'ok', 'go ahead', '2', 'continue', 'do it', '/compact', 'thanks', 'Continue where you left off.', '', null]) {
    assert.equal(taskAfter(WORK, reply), WORK, String(reply));
  }
});

test('taskAfter: a new request replaces the task', () => {
  assert.equal(taskAfter(WORK, 'Add the storm items to the price book'), 'Add the storm items to the price book');
  assert.equal(taskAfter(WORK, 'Add storm items'), 'Add storm items');
});

test('taskAfter: a question or a choice in natural words keeps the task', () => {
  for (const reply of ['Did the tests pass?', 'Why did that fail?', 'Is it done yet?', 'Go with option 2', 'Let\'s go with B',
    'Yes, go with option 2', 'Go with the second one']) {
    assert.equal(taskAfter(WORK, reply), WORK, reply);
  }
});

// Covort's own lines, made by the modules that type them, so the openings this rule knows cannot drift from them.
function covortLines() {
  const { planStop } = require('../lib/stop-plan.js');
  const accountSwitch = require('../lib/account-switch.js');
  const needs = require('../lib/needs.js');
  const stop = planStop({ id: 's1', kind: 'shell', state: 'running', bg: true, taskId: 'bash_7' }, { id: 'o1', satellites: [] });
  assert.equal(stop.how, 'ask-orb');
  const summary = accountSwitch.plan({ canResume: false, status: { name: 'Shop: prices', done: ['Wired the totals.'], doing: 'Moving the tax row' } });
  const generic = accountSwitch.plan({ canResume: true, status: {} });
  return [stop.text, summary.words, generic.words, needs.suggestWords('Shop'), needs.suggestWords(''), 'Continue where you left off.'];
}

test('Covort\'s own typed lines are replies: the Stop text, the moved-chat summary, the Suggest words and the restore line', () => {
  const lines = covortLines();
  assert.ok(lines.every(l => typeof l === 'string' && l.length > 20), 'each module gives its real text');
  for (const line of lines) {
    assert.equal(isReply(line), true, line);
    assert.equal(taskAfter(WORK, line), WORK, line);
  }
});

test('the openings come from the modules that write them', () => {
  const { STOP_OPENING } = require('../lib/stop-plan.js');
  const { MOVED } = require('../lib/account-switch.js');
  const { SUGGEST_OPENING, suggestWords } = require('../lib/needs.js');
  assert.ok(covortLines()[0].startsWith(STOP_OPENING));
  assert.ok(covortLines()[1].startsWith(MOVED));
  assert.ok(suggestWords('Shop').startsWith(SUGGEST_OPENING));
  assert.equal(suggestWords('Shop'), 'Another of my orbs, Shop, needs the same files. Tell me when they are free.');
  assert.equal(suggestWords(''), 'Another of my orbs, one of yours, needs the same files. Tell me when they are free.');
});

test('the orb name and the board use this one rule', () => {
  assert.equal(require('../lib/orb-name.js').isReply, isReply);
});

test('taskAfter never gives anything but text', () => {
  assert.equal(taskAfter(7, { x: 1 }), '');
  assert.equal(taskAfter(WORK, 7), WORK);
});
