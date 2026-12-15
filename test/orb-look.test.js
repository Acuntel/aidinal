'use strict';
// lib/orb-look.js: what an orb is called under its glass, and how its state looks on its outline. The title is what it
// works on: the task title its live status publishes, else the conversation's title, else the model's name. The glow is
// the state: mint and breathing slowly while it works, orange and steady when it needs you (a finished result waiting
// counts), nothing when it is idle. Opening the result puts the orange out until the next turn.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../lib/orb-look.js');

const FABLE = Object.freeze({ id: 'fable', name: 'Fable', full: 'Claude Fable', kind: 'claude' });
const QWEN = Object.freeze({ id: 'coder', name: 'Qwen Coder', full: 'Qwen 2.5 Coder', kind: 'local' });

test('the title is the task the status publishes, else the conversation, else the model', () => {
  assert.equal(L.titleOf({ status: { name: 'Estimates: room quantities' }, topic: 'Wire the quantities', model: FABLE }), 'Estimates: room quantities');
  assert.equal(L.titleOf({ status: { name: '' }, topic: 'Wire the quantities', model: FABLE }), 'Wire the quantities', 'no task title: the conversation\'s');
  assert.equal(L.titleOf({ status: { name: 'Fable' }, topic: 'Wire the quantities', model: FABLE }), 'Wire the quantities', 'a status named for its model has no task yet');
  assert.equal(L.titleOf({ status: { name: 'New orb' }, topic: '', model: FABLE }), 'Fable', 'the status part\'s own fallback is no title');
  assert.equal(L.titleOf({ status: null, topic: '', model: FABLE }), 'Fable');
  assert.equal(L.titleOf({ status: { name: 42 }, topic: { no: 1 }, model: QWEN }), 'Qwen Coder', 'what is not text is passed over');
  assert.equal(L.titleOf({ status: { name: '  Price   book:\n import ' }, model: FABLE }), 'Price book: import', 'spaces and line breaks fold to one space');
  assert.equal(L.titleOf({}), 'Orb', 'with nothing at all it is still called something');
});

test('a long title is kept whole: the page cuts it with an ellipsis and keeps it all for hover and screen readers', () => {
  const long = 'Estimates: room quantities from the scan, then the summary and tax for every room';
  const tag = L.tagOf({ status: { name: long, state: 'working', minutes: 6 }, model: FABLE, state: 'working' });
  assert.equal(tag.title, long);
  assert.equal(tag.full, long + '. Fable, working.', 'the hover and screen reader text says the whole title, the model and the state');
  const capped = L.titleOf({ status: { name: 'x'.repeat(400) }, model: FABLE });
  assert.equal(capped.length, L.TITLE_MAX, 'a title too long for any window is held to the cap');
});

test('the line under the title says the model and the state in words', () => {
  const named = { name: 'Calendar: sync button', state: 'done' };
  assert.deepEqual(L.tagOf({ status: named, model: FABLE, state: 'done' }), { title: 'Calendar: sync button', line: 'Fable · done', full: 'Calendar: sync button. Fable, done.',
    window: 'Calendar: sync button · Fable · done', word: 'done' });
  assert.equal(L.tagOf({ status: { name: 'Price book: import', state: 'question' }, model: QWEN, state: 'waiting' }).line, 'Qwen Coder · has a question');
  assert.equal(L.tagOf({ status: { name: 'Restomo: deploy', state: 'failed' }, model: FABLE, state: 'waiting' }).line, 'Fable · stopped');
  assert.equal(L.tagOf({ status: { name: 'Restomo: deploy', state: 'keys' }, model: FABLE, state: 'waiting' }).line, 'Fable · needs you');
  assert.equal(L.tagOf({ status: { name: 'Estimates', state: 'working', minutes: 6 }, model: FABLE, state: 'working' }).line, 'Fable · working · 6 min');
  assert.equal(L.tagOf({ status: { name: 'Estimates', state: 'working' }, model: FABLE, state: 'working', listening: true }).line, 'Fable · listening');
  const bare = L.tagOf({ status: null, model: FABLE, state: 'idle' });
  assert.deepEqual([bare.title, bare.line, bare.window, bare.full], ['Fable', 'Claude Code', 'Fable', 'Fable. Claude Code.'], 'an orb with no title names its program under the model');
  assert.equal(L.tagOf({ model: QWEN, state: 'idle' }).line, 'local');
  assert.equal(L.tagOf({ status: { name: 'Estimates', state: 'question' }, model: FABLE, state: 'working' }).word, 'working',
    'a status word the shown state has moved past gives way to the shown state');
});

test('an open orb showing Plain says no working or done under its glass: its feed says both', () => {
  const working = L.tagOf({ status: { name: 'Estimates', state: 'working', minutes: 6 }, model: FABLE, state: 'working', quiet: true });
  assert.equal(working.line, 'Fable');
  assert.equal(working.full, 'Estimates. Fable, working.', 'a screen reader still hears the state');
  assert.equal(working.window, 'Estimates · Fable · working', 'the taskbar keeps it');
  assert.equal(L.tagOf({ status: { name: 'Calendar', state: 'done' }, model: FABLE, state: 'done', quiet: true }).line, 'Fable');
  assert.equal(L.tagOf({ status: { name: 'Price book', state: 'question' }, model: FABLE, state: 'waiting', quiet: true }).line, 'Fable · has a question');
  assert.equal(L.tagOf({ status: { name: 'Estimates', state: 'working' }, model: FABLE, state: 'working', listening: true, quiet: true }).line, 'Fable · listening');
});

test('the look of each state: mint working, orange for needs you and a waiting result, nothing when idle', () => {
  assert.equal(L.lookOf('working'), 'working');
  assert.equal(L.lookOf('done'), 'needs', 'finished with a result waiting is needs you');
  assert.equal(L.lookOf('waiting'), 'needs', 'a question, keys or a failure');
  assert.equal(L.lookOf('idle'), '');
  assert.equal(L.lookOf('nonsense'), '');
  assert.equal(L.lookOf('done', true), 'listening', 'while it hears you the ring is white');
  assert.equal(L.shownOf('question'), 'waiting');
  assert.equal(L.shownOf('keys'), 'waiting');
  assert.equal(L.shownOf('failed'), 'waiting', 'a failure needs you too, in orange, and says stopped in words');
  assert.equal(L.shownOf('done'), 'done');
  assert.equal(L.shownOf('working'), 'working');
  assert.equal(L.shownOf(undefined), 'idle');
});

test('working breathes slowly between a soft and a full glow; needs you stays steady; idle has none', () => {
  const at = s => L.glowOf('working', s, false).halo;
  const samples = Array.from({ length: 81 }, (_, k) => at(k * L.BREATH_S / 80));
  assert.ok(Math.min(...samples) >= L.BREATH_LOW - 1e-9 && Math.min(...samples) < L.BREATH_LOW + 0.01, 'it sinks to the soft glow once a breath');
  assert.ok(Math.max(...samples) > 0.99 && Math.max(...samples) <= 1, 'and rises to the full one');
  assert.ok(L.BREATH_S >= 3 && L.BREATH_S <= 6, 'a slow breath, not a blink');
  assert.ok(Math.abs(at(0.01) - at(0)) < 0.01, 'from one frame to the next it barely moves');
  assert.deepEqual(L.glowOf('working', 1.3, true), { state: 'working', halo: 1 }, 'under reduced motion it holds still at full');
  for (const s of [0, 0.7, 1.9, 3.3]) assert.deepEqual(L.glowOf('needs', s, false), { state: 'needs', halo: 1 }, 'needs you is steady');
  assert.deepEqual(L.glowOf('listening', 2, false), { state: 'listening', halo: 1 });
  assert.deepEqual(L.glowOf('', 2, false), { state: 'idle', halo: 0 });
});

test('the state the page shows: a finished result glows until the person opens it, then waits for the next turn', () => {
  let v = L.FRESH;
  v = L.arrive(v, 'working');
  assert.equal(v.state, 'working');
  v = L.arrive(v, 'done');
  assert.equal(v.state, 'done', 'finished: orange');
  v = L.seen(v);
  assert.equal(v.state, 'idle', 'opened: the orange goes');
  v = L.arrive(v, 'done');
  assert.equal(v.state, 'idle', 'the same finished status coming again does not light it');
  v = L.arrive(v, 'working');
  assert.equal(v.state, 'working', 'the next turn works');
  v = L.arrive(v, 'done');
  assert.equal(v.state, 'done', 'and its end glows again');
  const asked = L.seen(L.arrive(L.FRESH, 'waiting'));
  assert.equal(asked.state, 'waiting', 'a question stays until it is answered; looking at it is not answering');
  assert.equal(L.arrive(L.FRESH, 'banana').state, 'idle');
  const frozen = Object.freeze({ ...L.FRESH });
  assert.doesNotThrow(() => L.seen(L.arrive(frozen, 'done')), 'nothing is changed in place');
});

test('orb.html takes its title and its look from lib/orb-look.js, and the tag keeps the whole title for hover', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'orb.html'), 'utf8');
  assert.ok(html.includes('<script src="/x/orb-look.js"></script>'));
  assert.match(html, /LOOKS\.tagOf\(/);
  assert.match(html, /LOOKS\.glowOf\(/);
  assert.match(html, /LOOKS\.arrive\(/);
  assert.match(html, /LOOKS\.seen\(/);
  assert.match(html, /halo: glow\.halo/, 'the breath reaches the water\'s glow');
  assert.match(html, /\.tag span \{[^}]*pointer-events:auto/, 'the title can be hovered');
  assert.match(html, /shell\.on\('seen'/, 'a result opened from the Needs list puts the orange out too');
  const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'orb-look.js'), 'utf8');
  assert.equal(lib.split(/\r?\n/, 1)[0], '// page-safe');
});
