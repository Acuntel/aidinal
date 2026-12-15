'use strict';
// lib/step-words.js: the main orb's hubctl.js calls in plain words ("Told Fable 2", "Started Sonnet"), from the command
// word and the orb or model it names only, never the message, and only for a command that is one hubctl.js call.
const test = require('node:test');
const assert = require('node:assert/strict');
const words = require('../lib/step-words.js');
const feed = require('../lib/feed-words.js');
const plainFeed = require('../lib/plain-feed.js');
const statusLib = require('../lib/status.js');

const HUBCTL = 'node "D:/apps/aidinal/hubctl.js"';
const bash = (command, description = 'Run the main orb\'s command') => ({ command, description });
const say = (command, description) => words.say('Bash', bash(command, description));
// Made-up keys are built from parts so the repo scanners never see a literal one.
const label = (...p) => p.join('');
const MADE_UP_KEY = label('s', 'k-ant-api03-', 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0Fe');

const SAID = [
  ['list', 'Looked at the orbs', 'Could not look at the orbs.'],
  ['tell "Fable 2" "Fix the totals on the estimate page."', 'Told Fable 2', 'Could not tell Fable 2.'],
  ['open sonnet "Fix the totals on the estimate page."', 'Started Sonnet', 'Could not start Sonnet.'],
  ['open qwen27', 'Started Qwen27', 'Could not start Qwen27.'],
  ['propose opus "Plan the price book import."', 'Proposed Opus', 'Could not propose Opus.'],
  ['need "Fable 2" "Fable 2 needs your eyes on the login page."', 'Added Fable 2 to Needs you', 'Could not add Fable 2 to Needs you.'],
  ['note feedback "Short answers" "Keep answers short."', 'Wrote a note', 'Could not write a note.'],
  ['stop "Fable 2"', 'Stopped Fable 2', 'Could not stop Fable 2.'],
  ['close "Fable 2"', 'Closed Fable 2', 'Could not close Fable 2.'],
  ['mock "Fable 2"', 'Opened the mock of Fable 2', 'Could not open the mock of Fable 2.'],
];

test('each hubctl.js command is said in a few plain words, and its failure in one sentence', () => {
  for (const [args, said, failed] of SAID) {
    assert.equal(say(`${HUBCTL} ${args}`), said, args);
    assert.equal(words.failed('Bash', bash(`${HUBCTL} ${args}`)), failed, args);
    assert.ok(said.split(' ').length <= 6, `${said} is at most six words`);
  }
});

test('a hubctl.js call without the orb or model it needs names an orb', () => {
  for (const [args, said] of [['tell', 'Told an orb'], ['open', 'Started an orb'], ['stop ""', 'Stopped an orb'], ['open "a b"', 'Started an orb'], ['propose --x', 'Proposed an orb']]) {
    assert.equal(say(`${HUBCTL} ${args}`), said, args);
  }
});

test('the PowerShell spellings of a call are read too: single quotes, a full path to node.exe and the call operator', () => {
  assert.equal(words.say('PowerShell', bash("node 'D:\\apps\\aidinal\\hubctl.js' tell 'Shop: prices' 'Fix it.'")), 'Told Shop: prices');
  assert.equal(words.say('PowerShell', bash('& "D:\\node\\node.exe" "D:\\apps\\aidinal\\hubctl.js" open sonnet "Fix it."')), 'Started Sonnet');
  assert.equal(say('node hubctl.js tell Shop "Fix it."'), 'Told Shop', 'a bare name and a bare path');
  assert.equal(say(`  ${HUBCTL}   tell   "Fable 2"   "x"  `), 'Told Fable 2');
});

test('the message, the description and the path never show, only the orb or model', () => {
  const secret = `${HUBCTL} tell "Fable 2" "The key is ${MADE_UP_KEY}, use it."`;
  const said = say(secret, `Tell Fable 2 the key ${MADE_UP_KEY}`);
  assert.equal(said, 'Told Fable 2');
  assert.equal(words.failed('Bash', bash(secret)), 'Could not tell Fable 2.');
  for (const [, full] of SAID.map(([args]) => [args, say(`${HUBCTL} ${args}`)])) assert.doesNotMatch(full, /apps|hubctl|node|totals|eyes|Keep/);
});

test('an orb\'s name is plain, on one line and short, and a name that looks like a key is left out', () => {
  assert.equal(say(`${HUBCTL} tell "${MADE_UP_KEY}" "x"`), 'Told an orb');
  assert.equal(say(`${HUBCTL} tell "Shop\u0007\u202E\tprices" "x"`), 'Told Shop prices');
  const long = say(`${HUBCTL} tell "${'Price book '.repeat(10)}" "x"`);
  assert.ok(long.startsWith('Told Price book') && long.length <= 'Told '.length + 40, long);
});

test('a command that is not one hubctl.js call keeps its description, or the shell\'s own words', () => {
  const others = [
    'cat "D:/apps/aidinal/hubctl.js"', 'node other.js tell "Fable 2" "x"', 'echo node hubctl.js tell "Fable 2"',
    `${HUBCTL} tell "Fable 2" "x" && ${HUBCTL} tell "Shop" "y"`, `${HUBCTL} tell "Fable 2" "x"; rm -rf build`, `${HUBCTL} tell "Fable 2" "x" | more`,
    `${HUBCTL} tell "Fable 2" "x"\nnode other.js`, `${HUBCTL} frobnicate "Fable 2"`, `${HUBCTL}`, 'node hubctl.json tell "Fable 2"',
  ];
  for (const command of others) {
    assert.equal(say(command, 'Look at the main orb'), 'Look at the main orb', command);
    assert.equal(say(command, ''), 'Running a command', command);
  }
  assert.equal(say(`${HUBCTL} tell "Fable 2" "x; then && also | this"`), 'Told Fable 2', 'separators inside the message are words');
  assert.equal(say(`${HUBCTL} tell "Fable 2" 'Don"t "stop" now'`), 'Told Fable 2', 'quotes inside the other kind of quotes');
  assert.equal(say(`${HUBCTL} tell "Fable 2" "x && rm -rf build`, 'Look'), 'Look', 'a quote never closed');
  assert.equal(say(`${HUBCTL} tell "Fable 2" "${'x'.repeat(64 * 1024)}"`, 'Look'), 'Look', 'a command over 64 KB is not read');
  assert.equal(words.say('Monitor', bash(`${HUBCTL} list`, '')), 'Watching a command', 'only Bash and PowerShell run it');
  assert.equal(words.say('Read', { file_path: 'D:/apps/aidinal/hubctl.js' }), 'Reading aidinal/hubctl.js');
});

// The hook says every step, so a long or odd command must cost about its length: many unclosed quotes, escapes and
// almost-matches are read in one pass.
test('a long command made to be slow to read is said at once', () => {
  const odd = [
    `${HUBCTL} tell "A" ${'"\\'.repeat(30000)}`, `${HUBCTL} tell ${'\'"'.repeat(30000)}`, `"${'node'.repeat(15000)}`,
    `${'node '.repeat(12000)}hubctl.js tell "A"`, `node "${'hubctl.js'.repeat(7000)}" tell "A" "x"`, `${HUBCTL} tell "${'\\"'.repeat(30000)}"`,
  ];
  for (const command of odd) {
    const started = process.hrtime.bigint();
    words.say('Bash', bash(command, 'Look'));
    words.failed('PowerShell', bash(command, 'Look'));
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 250, `${command.slice(0, 40)} took ${ms.toFixed(1)} ms`);
  }
});

test('the Plain feed shows a hubctl.js step in the same words, finished and failed', () => {
  const told = { e: 'post', tool: 'Bash', say: say(`${HUBCTL} tell "Fable 2" "x"`), ok: true };
  assert.equal(feed.stepText(feed.stepOf(told), 1, []), 'Told Fable 2');
  const started = { e: 'post', tool: 'Bash', say: say(`${HUBCTL} open sonnet "x"`), ok: true };
  assert.equal(feed.stepText(feed.stepOf(started), 1, []), 'Started Sonnet');
  const failed = { e: 'fail', tool: 'Bash', say: words.failed('Bash', bash(`${HUBCTL} tell "Fable 2" "x"`)), ok: false };
  assert.equal(feed.stepText(feed.stepOf(failed), 1, []), 'Could not tell Fable 2');
  assert.deepEqual(words.filesOf('Bash', bash(`${HUBCTL} tell "Fable 2" "x"`)), []);
});

// The live feed (lib/plain-feed.js) says a running step in the present and one that did not finish from the words its
// start gave, so a hubctl.js call said in the past must still read right there: never "Could not told Fable 2".
test('in the Plain feed a hubctl.js step reads right while it runs, and when it fails, is refused or is stopped', () => {
  const T = Date.UTC(2026, 11, 15, 9, 0, 0);
  const play = lines => lines.reduce((acc, ev) => { const s = statusLib.reduce(acc.s, ev, {}); return { s, feed: plainFeed.fold(acc.feed, ev, s) }; },
    { s: statusLib.empty({ id: 'main', name: 'Main orb' }), feed: plainFeed.empty() });
  const turn = (args, end) => {
    const input = bash(`${HUBCTL} ${args}`);
    const pre = { t: T + 2, e: 'pre', id: 'h1', tool: 'Bash', say: words.say('Bash', input) };
    const ended = end && { t: T + 3, id: 'h1', tool: 'Bash', ...end, ...(end.e === 'fail' ? { say: words.failed('Bash', input), ok: false } : {}) };
    return play([{ t: T + 1, e: 'prompt', task: 'Ask Fable 2 to fix the totals' }, pre, ...(ended ? [ended] : [])]).feed;
  };
  const stepsOf = feed => plainFeed.wire(feed).filter(i => i.k === 'step').map(i => [i.dot, i.text]);
  assert.equal(plainFeed.now(turn('tell "Fable 2" "x"')).words, 'Telling Fable 2', 'while it runs, in the present');
  for (const [args, , failed] of SAID) {
    assert.deepEqual(stepsOf(turn(args, { e: 'fail' })), [['bad', failed.replace(/\.$/, '')]], args);
  }
  assert.deepEqual(stepsOf(turn('open sonnet "x"', { e: 'denied' })), [['bad', 'Not allowed to start Sonnet']]);
  assert.deepEqual(stepsOf(turn('tell "Fable 2" "x"', { e: 'fail', intr: true })), [['stop', 'Stopped telling Fable 2']]);
  assert.deepEqual(stepsOf(turn('tell "Fable 2" "x"', { e: 'post', ok: true })), [['ok', 'Told Fable 2']], 'a finished one stays in the past');
});
