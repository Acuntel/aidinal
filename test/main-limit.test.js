'use strict';
// The main orb's usage limit (lib/main-limit.js), lifted out of hub.js with the same words: what a Claude Code stop with
// err limit does (the account marked out, a switch now or one offered in Needs you, or a wait), the one Needs you line
// deduped account|main|limit, what Switch account on that line moves to, and the line leaving once a turn stops. Pure:
// plain data in, plain data out.
const test = require('node:test');
const assert = require('node:assert/strict');
const limit = require('../lib/main-limit.js');

const OWN = Object.freeze({ id: 'fable', name: 'Fable' });
const MAIN = Object.freeze({ id: 'pat-main', label: 'Main', slot: '' });
const SECOND = Object.freeze({ id: 'pat-second', label: 'Second' });
const ACCOUNTS = Object.freeze([MAIN, SECOND]);

test('switching by itself moves the main orb at once, marks the account out and adds no line', () => {
  const plan = limit.limited({ from: MAIN, own: OWN, choice: { action: 'switch', account: SECOND }, accounts: ACCOUNTS });
  assert.deepEqual(plan.markOut, { account: 'pat-main', model: 'fable' });
  assert.deepEqual(plan.switchTo, { id: 'pat-second', label: 'Second' });
  assert.equal(plan.line, null);
  assert.equal(plan.answer, 'The Main account ran out of Fable, so I moved to Second with the same model.');
});

test('an offered account gets the Needs you line with Switch account and Wait, and today\'s answer', () => {
  const plan = limit.limited({ from: MAIN, own: OWN, choice: { action: 'offer', account: SECOND }, accounts: ACCOUNTS });
  assert.equal(plan.switchTo, null);
  assert.equal(plan.answer, 'The Main account ran out of Fable. Press Switch account in Needs you to go on with Second, or Wait.');
  assert.deepEqual(plan.line, {
    kind: 'account', orb: '', orbName: 'Main orb', text: 'The Main account ran out of Fable for the main orb, and Second still has it.',
    buttons: ['switch-account', 'wait'], dedupe: 'account|main|limit', data: { main: true, from: 'pat-main', account: 'pat-second', model: 'fable', limit: true },
  });
});

test('with no account left it waits, and the line and the answer say the same thing', () => {
  for (const choice of [{ action: 'wait', account: null }, { action: 'wait', account: SECOND }, null, 'nonsense', { action: 'offer' }]) {
    const plan = limit.limited({ from: MAIN, own: OWN, choice, accounts: ACCOUNTS });
    assert.equal(plan.switchTo, null, JSON.stringify(choice));
    assert.equal(plan.answer, 'No other account has Fable left, so I wait for the Main account to reset. Your message goes again with your next one.');
    assert.equal(plan.line.text, 'No other account has Fable left for the main orb, so it waits for its own to reset.');
    assert.deepEqual(plan.line.buttons, ['wait']);
    assert.equal(plan.line.data.account, '');
  }
});

test('a switch to an account the accounts part does not list is offered instead, never taken', () => {
  const plan = limit.limited({ from: MAIN, own: OWN, choice: { action: 'switch', account: { id: 'gone' } }, accounts: ACCOUNTS });
  assert.equal(plan.switchTo, null);
  assert.deepEqual(plan.line.buttons, ['switch-account', 'wait']);
  assert.match(plan.answer, /go on with gone, or Wait\.$/, 'an account with no label is named by its id');
});

test('an account with no id is never marked out, and long labels are clipped to 30 characters', () => {
  const long = { id: '', label: 'The account of the whole shop floor team' };
  const plan = limit.limited({ from: long, own: OWN, choice: { action: 'wait' }, accounts: [] });
  assert.equal(plan.markOut, null);
  assert.equal(limit.clipLabel(long.label), 'The account of the whole sh...');
  assert.match(plan.answer, /the The account of the whole sh\.\.\. account to reset/);
  assert.equal(limit.clipLabel('Main'), 'Main');
  assert.equal(limit.clipLabel(42), '');
});

test('bad input never throws: a missing account reads as Main and a missing model as Fable', () => {
  const plan = limit.limited();
  assert.equal(plan.markOut, null);
  assert.match(plan.answer, /^No other account has Fable left, so I wait for the Main account to reset\./);
  assert.equal(limit.limitLine().text, 'No other account has Fable left for the main orb, so it waits for its own to reset.');
});

test('Switch account on the main orb\'s own line moves it; any other button or line moves nothing', () => {
  const line = limit.limited({ from: MAIN, own: OWN, choice: { action: 'offer', account: SECOND }, accounts: ACCOUNTS }).line;
  assert.equal(limit.accountButton(line, 'switch-account'), 'pat-second');
  assert.equal(limit.accountButton(line, 'wait'), '');
  assert.equal(limit.accountButton({ ...line, data: { ...line.data, main: false } }, 'switch-account'), '', 'a sub orb\'s account line');
  assert.equal(limit.accountButton({ ...line, kind: 'notice' }, 'switch-account'), '');
  assert.equal(limit.accountButton(null, 'switch-account'), '');
  assert.equal(limit.accountButton({ kind: 'account', data: 'x' }, 'switch-account'), '');
});

test('the words after a switch, and the words the new account\'s Claude Code is given once it is ready', () => {
  assert.equal(limit.movedWords('Second', false), 'I moved to Second.');
  assert.equal(limit.movedWords('Second', true), 'I moved to Second. Your last message goes again now.');
  assert.equal(limit.SAY.continue, 'Continue where you left off.');
});

test('a stop clears the line: only the main orb\'s own limit lines are named to go', () => {
  const lines = [
    { id: 'a', kind: 'account', data: { main: true, limit: true } },
    { id: 'b', kind: 'account', data: { main: false, limit: true } },
    { id: 'c', kind: 'notice', data: {} },
    { id: 'd', kind: 'account', data: { main: true, limit: true } },
    null, 'x', { id: 'e' },
  ];
  assert.deepEqual(limit.limitOver(lines), ['a', 'd']);
  assert.deepEqual(limit.limitOver(undefined), []);
  assert.equal(limit.isMainLimit(lines[0]), true);
  assert.equal(limit.isMainLimit(lines[1]), false);
});

test('the result is new data: the inputs are never changed', () => {
  const from = { ...MAIN }, choice = { action: 'switch', account: { ...SECOND } }, accounts = ACCOUNTS.map(a => ({ ...a }));
  const before = JSON.stringify([from, choice, accounts]);
  const plan = limit.limited({ from, own: OWN, choice, accounts });
  assert.equal(JSON.stringify([from, choice, accounts]), before);
  assert.notEqual(plan.switchTo, choice.account);
});
