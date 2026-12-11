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
  for (const work of ['Add storm items', 'Fix the tax row', 'run the tests', 'Deploy restomo', 'yes, add storm items']) {
    assert.equal(isReply(work), false, work);
  }
});

test('four words or more after the reply words read as a new request', () => {
  for (const work of [WORK, 'Continue the estimates tab layout', 'Yes, add the storm items to the price book',
    'No, the totals belong under the summary', 'Fix the tax row. Then run the tests.']) {
    assert.equal(isReply(work), false, work);
  }
});

test('only the first sentence of the first line decides, as the orb name reads it', () => {
  assert.equal(isReply('Do it. Then run the tests.'), true);
  assert.equal(isReply('Yes.\nAlso wire the totals into the summary row'), true);
  assert.equal(isReply('\n\n  go ahead\nwith care'), true);
  assert.equal(isReply('**Add the storm items** to the price book'), false, 'markdown marks do not hide the words');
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

test('the orb name and the board use this one rule', () => {
  assert.equal(require('../lib/orb-name.js').isReply, isReply);
});

test('taskAfter never gives anything but text', () => {
  assert.equal(taskAfter(7, { x: 1 }), '');
  assert.equal(taskAfter(WORK, 7), WORK);
});
