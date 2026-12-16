'use strict';
// The Plain feed's main orb option (lib/plain-feed.js empty({main: true})): every message says who sent it (you, your
// phone, a teammate, or nobody when Covort typed it), each turn ends on the main orb's whole answer with its links and
// the tokens it took, the main orb's hubctl.js steps keep their own words when a turn folds, and view() gives the Plain
// tab its newest items within a size with the chat older than them as Earlier. A sub orb's feed is unchanged by it.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/plain-feed.js');
const statusLib = require('../lib/status.js');

const T0 = Date.UTC(2026, 11, 15, 9, 0, 0);

function play(lines, start = {}) {
  let s = start.status || statusLib.empty({ id: 'main', name: 'Main orb' });
  let feed = start.feed || F.empty({ main: true });
  for (const ev of lines) {
    s = statusLib.reduce(s, ev, {});
    feed = F.fold(feed, ev, s);
  }
  return { status: s, feed };
}
const last = (feed, k) => F.wire(feed).filter(i => i.k === k).pop();

test('a main orb feed is marked main, and a sub orb feed is as it was', () => {
  assert.deepEqual(F.empty({ main: true }), { v: 1, items: [], turnAt: 0, main: true });
  assert.deepEqual(F.empty(), { v: 1, items: [], turnAt: 0 });
  assert.deepEqual(F.empty({ main: 'yes' }), { v: 1, items: [], turnAt: 0 });
  const sub = play([{ t: T0, e: 'prompt', task: 'Plan the week' }], { feed: F.empty() });
  assert.deepEqual(F.wire(sub.feed)[0], { id: `y${T0}`, t: T0, k: 'you', text: 'Plan the week' }, 'no sender on a sub orb');
});

test('each message says who sent it: you by default, the phone, a teammate by name, or nobody for Covort\'s own line', () => {
  const { feed } = play([
    { t: T0, e: 'prompt', task: 'Plan the week' },
    { t: T0 + 10, e: 'stop' },
    { t: T0 + 20, e: 'prompt', task: 'And the calendar?' },
    { t: T0 + 21, e: 'who', of: T0 + 20, who: 'phone' },
    { t: T0 + 30, e: 'stop' },
    { t: T0 + 40, e: 'prompt', task: 'Continue where you left off.' },
    { t: T0 + 41, e: 'who', of: T0 + 40, who: '' },
    { t: T0 + 50, e: 'stop' },
    { t: T0 + 60, e: 'prompt', task: 'Bo asks about the scan' },
    { t: T0 + 61, e: 'who', of: T0 + 60, who: 'teammate', name: 'Bo\nBrady with a very long name that goes on and on past forty' },
  ]);
  const you = F.wire(feed).filter(i => i.k === 'you');
  assert.deepEqual(you.map(i => [i.who, i.text]), [['you', 'Plan the week'], ['phone', 'And the calendar?'], ['', ''], ['teammate', 'Bo asks about the scan']]);
  assert.ok(you[3].name.startsWith('Bo Brady with a very long name') && you[3].name.length <= 40, you[3].name);
  assert.equal('name' in you[0], false);
});

test('a who line can give the whole message when the hook kept only its start, and a line for nothing changes nothing', () => {
  const whole = `Plan the week. ${'Then the tax table and the summary. '.repeat(20)}`.trim();
  const start = play([{ t: T0, e: 'prompt', task: whole.slice(0, 160) }]);
  const { feed } = play([{ t: T0 + 1, e: 'who', of: T0, who: 'phone', text: whole }], start);
  assert.equal(last(feed, 'you').text, whole, 'the whole message, on one line');
  assert.equal(F.fold(feed, { t: T0 + 2, e: 'who', of: T0 + 999, who: 'phone' }, start.status), feed, 'no message there');
  assert.equal(F.fold(feed, { t: T0 + 3, e: 'who', of: T0, who: 'phone', text: whole }, start.status), feed, 'the same again');
  const odd = F.fold(feed, { t: T0 + 4, e: 'who', of: T0, who: 'robot' }, start.status);
  assert.equal(last(odd, 'you').who, 'phone', 'an unknown sender is passed over');
  const sub = play([{ t: T0, e: 'prompt', task: 'x' }, { t: T0 + 1, e: 'who', of: T0, who: 'phone' }], { feed: F.empty() });
  assert.equal('who' in F.wire(sub.feed)[0], false, 'a sub orb feed takes no who line');
});

test('a turn ends on the main orb\'s whole answer, line breaks kept, with its links and tokens, in the copy rules', () => {
  const stopT = T0 + 60000;
  const answer = 'Done — Sonnet has the tax table!\nThe plan is ready to read.';
  const { feed } = play([
    { t: T0, e: 'prompt', task: 'Plan the week' },
    { t: stopT, e: 'stop' },
    { t: stopT + 300, e: 'answer', of: stopT, text: answer, links: ['https://example.com/plan', 7, 'x'.repeat(501)], tok: 18400 },
  ]);
  const end = last(feed, 'end');
  assert.deepEqual(end, { id: `e${stopT}`, t: stopT, k: 'end', dot: 'ok', text: 'Done, Sonnet has the tax table.\nThe plan is ready to read.', meta: '1 min · 18.4k tokens', whole: true, links: ['https://example.com/plan'] });
  const long = play([{ t: stopT + 400, e: 'answer', of: stopT, text: 'y '.repeat(3000) }], { feed, status: statusLib.empty({}) });
  assert.ok(last(long.feed, 'end').text.length <= 4000 && last(long.feed, 'end').text.endsWith('...'), 'a long answer is cut at 4,000 characters');
  assert.equal(F.fold(feed, { t: stopT + 500, e: 'answer', of: 1, text: 'Lost.' }, statusLib.empty({})), feed, 'no turn ended then');
  const sub = play([{ t: T0, e: 'prompt', task: 'x' }, { t: stopT, e: 'stop' }, { t: stopT + 1, e: 'answer', of: stopT, text: 'Whole.' }], { feed: F.empty() });
  assert.equal(last(sub.feed, 'end').text, '', 'a sub orb ends on its summary line, never an answer line');
});

test('the main orb\'s hubctl.js steps keep their own words when its turn folds, where a sub orb counts its commands', () => {
  const lines = [
    { t: T0, e: 'prompt', task: 'Get the team going' },
    { t: T0 + 1, e: 'pre', id: 'b1', tool: 'Bash', say: 'Looked at the orbs' }, { t: T0 + 2, e: 'post', id: 'b1', tool: 'Bash', ok: true },
    { t: T0 + 3, e: 'pre', id: 'b2', tool: 'Bash', say: 'Told Fable 2' }, { t: T0 + 4, e: 'post', id: 'b2', tool: 'Bash', ok: true },
    { t: T0 + 5, e: 'pre', id: 'b3', tool: 'Bash', say: 'Told Sonnet' }, { t: T0 + 6, e: 'post', id: 'b3', tool: 'Bash', ok: true },
    { t: T0 + 7, e: 'stop' },
  ];
  const main = play(lines);
  assert.deepEqual(F.wire(main.feed).filter(i => i.k === 'step').map(i => i.text), ['Looked at the orbs · Told Fable 2 · Told Sonnet']);
  const sub = play(lines, { feed: F.empty() });
  assert.deepEqual(F.wire(sub.feed).filter(i => i.k === 'step').map(i => i.text), ['Ran 3 commands']);
});

test('a main orb feed is rebuilt the same from its saved lines, who and answer lines included, and settles as a sub orb\'s does', () => {
  const lines = [
    { t: T0, e: 'session', source: 'startup' },
    { t: T0 + 10, e: 'prompt', task: 'Plan the week' }, { t: T0 + 11, e: 'who', of: T0 + 10, who: 'phone' },
    { t: T0 + 20, e: 'stop' }, { t: T0 + 21, e: 'answer', of: T0 + 20, text: 'Planned.' },
    { t: T0 + 30, e: 'prompt', task: 'Run it' }, { t: T0 + 31, e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' },
  ];
  const live = play(lines);
  const again = F.rebuild(lines.map(l => JSON.stringify(l)), { main: true });
  assert.deepEqual(F.wire(again), F.wire(live.feed));
  assert.equal(again.main, true);
  const r = F.rebuilder({ main: true });
  lines.forEach(r.add);
  assert.deepEqual(F.wire(r.feed()), F.wire(live.feed));
  const settled = F.settle(again, statusLib.empty({}));
  assert.equal(settled.main, true, 'settling keeps it a main orb feed');
  assert.deepEqual(F.wire(settled).filter(i => i.k === 'step').map(i => i.dot), ['stop'], 'what ran when Covort stopped was stopped');
});

test('view gives the newest items within a size, and the chat older than them as Earlier, at most 40', () => {
  const lines = [];
  for (let i = 0; i < 30; i += 1) {
    lines.push({ t: T0 + i * 100, e: 'prompt', task: `Message ${i}` }, { t: T0 + i * 100 + 50, e: 'stop' }, { t: T0 + i * 100 + 51, e: 'answer', of: T0 + i * 100 + 50, text: `Answer ${i}. ${'w'.repeat(900)}` });
  }
  const { feed } = play(lines);
  const chat = [
    ...Array.from({ length: 50 }, (_, i) => ({ id: i + 1, who: i % 3 === 0 ? 'main' : i % 3 === 1 ? 'person' : 'phone', text: `Old ${i}.`, at: T0 - 100000 + i, queued: false, links: i === 0 ? ['https://example.com/a'] : [] })),
    { id: 99, who: 'person', text: 'Message 29', at: T0 + 2900, queued: false, links: [] },
    { id: 100, who: 'phone', text: 'Not typed yet.', at: T0 - 5, queued: true, links: [] },
    { id: 101, who: 'main', text: '   ', at: T0 - 4, queued: false },
  ];
  const v = F.view(feed, chat, { maxBytes: 8 * 1024 });
  assert.equal(v.v, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(v.items)) <= 8 * 1024, 'the items fit their room');
  assert.equal(v.items[v.items.length - 1].k, 'end', 'newest last');
  assert.ok(v.items.length < F.wire(feed).length, 'the older items were left out');
  assert.equal(v.earlier.length, 40, 'at most 40 earlier messages');
  assert.deepEqual(v.earlier[v.earlier.length - 1], { who: 'you', text: 'Old 49.', links: [] }, 'the newest of them last; queued and empty ones never');
  assert.deepEqual(v.earlier.slice(-3).map(m => m.who), ['phone', 'main', 'you'], 'a person\'s message is yours');
  assert.deepEqual(Object.keys(v.earlier[0]).sort(), ['links', 'text', 'who']);
  assert.ok(v.earlier.every(m => ['you', 'phone', 'main'].includes(m.who)));
  assert.ok(v.earlier.every(m => !/Message 29/.test(m.text)), 'a message the feed already shows is not Earlier');
  const empty = F.view(F.empty({ main: true }), chat);
  assert.deepEqual([empty.items, empty.earlier.length], [[], 40], 'with no feed yet, the chat is all Earlier');
  const huge = F.view(F.empty({ main: true }), Array.from({ length: 40 }, (_, i) => ({ who: 'main', text: 'z'.repeat(4000), at: i, links: [] })));
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) <= 62 * 1024, 'the whole view stays under a page event\'s room');
  assert.ok(huge.earlier.every(m => m.text.length <= 1000));
  assert.deepEqual(F.view(null, null), { v: 1, items: [], earlier: [] });
});

test('a message or answer the feed shows is never Earlier too, though the chat has it from before its prompt line', () => {
  const { feed } = play([
    { t: T0 + 1000, e: 'prompt', task: 'Yes.' }, { t: T0 + 2000, e: 'stop' }, { t: T0 + 2001, e: 'answer', of: T0 + 2000, text: 'Done — really!' },
  ]);
  const chat = [
    { who: 'person', text: 'Yes.', at: T0 - 50000, links: [] },
    { who: 'main', text: 'Old answer.', at: T0 - 40000, links: [] },
    { who: 'person', text: 'Yes.', at: T0 + 400, links: [] },
    { who: 'main', text: 'Done, really.', at: T0 + 1900, links: [] },
  ];
  assert.deepEqual(F.view(feed, chat).earlier, [{ who: 'you', text: 'Yes.', links: [] }, { who: 'main', text: 'Old answer.', links: [] }],
    'the older Yes stays; the one the feed shows goes');
});
