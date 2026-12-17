'use strict';
// lib/board.js: board.json with one writer (the status part), keeping today's fields: what each orb was asked, its last
// result, its mock, team notes, and @Name messages in the right orb's inbox, as hook.js did before the status part.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const board = require('../lib/board.js');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempFile(name = 'board.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p11-board-'));
  temps.push(dir);
  return path.join(dir, name);
}

const T = 1765000000000;
const status = name => ({ name });
const twoOrbs = () => ({ orbs: { k1: { name: 'Shop', status: 'working', at: T }, k2: { name: 'Prices', status: 'idle', at: T } }, inbox: {}, notes: [] });
const REPLY = '**Did**\n- Wired the totals.\n\n**For the team**\n- @Prices: the tax row moved.\n- Totals are live.\n- @Nobody: are you there?\n';

test('load gives the board with orbs, inbox and notes, whatever the file holds', () => {
  const file = tempFile();
  assert.deepEqual(board.load(file), { orbs: {}, inbox: {}, notes: [] }, 'no file yet');
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(board.load(file), { orbs: {}, inbox: {}, notes: [] });
  fs.writeFileSync(file, JSON.stringify({ orbs: { k1: { name: 'Shop' }, k2: 'odd', k3: [] }, inbox: { k1: [{ from: 'Prices', text: 'Hi', at: T }, 'odd'], k2: 'odd' }, notes: [{ from: 'Shop', text: 'x', at: T }, 7], extra: 1 }));
  assert.deepEqual(board.load(file), { orbs: { k1: { name: 'Shop' } }, inbox: { k1: [{ from: 'Prices', text: 'Hi', at: T }] }, notes: [{ from: 'Shop', text: 'x', at: T }], extra: 1 });
  assert.deepEqual(board.load(''), { orbs: {}, inbox: {}, notes: [] });
  assert.deepEqual(board.whole(JSON.parse(fs.readFileSync(file, 'utf8'))), board.load(file), 'a board read elsewhere takes the same shape');
  for (const odd of [null, 'text', [1], 7]) assert.deepEqual(board.whole(odd), { orbs: {}, inbox: {}, notes: [] });
});

test('a prompt says what the orb was asked, that it is working, and its session', () => {
  const before = twoOrbs();
  const after = board.apply(before, 'k1', status('Shop: totals'), { t: T + 5, e: 'prompt', task: 'Wire the totals '.repeat(20), session: 's1' });
  assert.deepEqual(before, twoOrbs(), 'the board given is never changed');
  const o = after.orbs.k1;
  assert.deepEqual([o.name, o.status, o.session, o.at], ['Shop: totals', 'working', 's1', T + 5]);
  assert.ok(o.task.length <= 160 && o.task.startsWith('Wire the totals'));
  const again = board.apply(after, 'k1', status('Shop: totals'), { t: T + 9, e: 'prompt', task: 'Next' });
  assert.equal(again.orbs.k1.session, 's1', 'a prompt without a session keeps the one before');
});

test('the board keeps each orb\'s own colour and number beside its name, from any line, and only when they change', () => {
  const own = { name: 'Fable 1', color: '#1364B0', number: 1 };
  const prompted = board.apply(twoOrbs(), 'k1', own, { t: T + 5, e: 'prompt', task: 'ji' });
  assert.deepEqual([prompted.orbs.k1.name, prompted.orbs.k1.color, prompted.orbs.k1.number], ['Fable 1', '#1364b0', 1]);
  const stopped = board.apply(twoOrbs(), 'k2', { ...own, color: '#7cc61d', number: 2 }, { t: T + 5, e: 'stop', did: ['Wired it.'] });
  assert.deepEqual([stopped.orbs.k2.color, stopped.orbs.k2.number, stopped.orbs.k2.last], ['#7cc61d', 2, 'Wired it.']);
  const seen = board.apply(twoOrbs(), 'k1', own, { t: T + 5, e: 'pre', tool: 'Read' });
  assert.deepEqual([seen.orbs.k1.color, seen.orbs.k1.number], ['#1364b0', 1], 'any line brings them');
  assert.equal(board.apply(seen, 'k1', own, { t: T + 6, e: 'pre', tool: 'Read' }), seen, 'nothing new: the same board');
  const plain = board.apply(twoOrbs(), 'k1', { name: 'Shop', color: 'red', number: -1 }, { t: T + 5, e: 'prompt', task: 'Next' });
  assert.ok(!('color' in plain.orbs.k1) && !('number' in plain.orbs.k1), 'what is not a colour or number is left out');
});

test('a short reply to an orb that has a task keeps the task, and a new request replaces it', () => {
  const work = 'Fix the layout of the estimates tab so it matches the scan';
  const first = board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 1, e: 'prompt', task: 'yes' });
  assert.equal(first.orbs.k1.task, 'yes', 'an orb with no task yet takes its first prompt, however short');
  const asked = board.apply(first, 'k1', status('Shop'), { t: T + 2, e: 'prompt', task: work });
  assert.equal(asked.orbs.k1.task, work);
  for (const reply of ['yes', 'ok', 'go ahead', '2', 'continue', 'do it', '/compact', 'Continue where you left off.']) {
    const after = board.apply(asked, 'k1', status('Shop'), { t: T + 3, e: 'prompt', task: reply });
    assert.deepEqual([after.orbs.k1.task, after.orbs.k1.status, after.orbs.k1.at], [work, 'working', T + 3], reply);
  }
  const next = board.apply(asked, 'k1', status('Shop'), { t: T + 4, e: 'prompt', task: 'Add the storm items to the price book' });
  assert.equal(next.orbs.k1.task, 'Add the storm items to the price book');
});

test('after a restart the board takes the status\'s task, never the restore line or a first reply', () => {
  const work = 'Fix the layout of the estimates tab so it matches the scan';
  const empty = { orbs: {}, inbox: {}, notes: [] };
  const restored = board.apply(empty, 'k1', { name: 'Shop', task: work }, { t: T + 1, e: 'prompt', task: 'Continue where you left off.' });
  assert.deepEqual([restored.orbs.k1.task, restored.orbs.k1.status], [work, 'working']);
  const yes = board.apply(empty, 'k1', { name: 'Shop', task: work }, { t: T + 2, e: 'prompt', task: 'yes' });
  assert.equal(yes.orbs.k1.task, work);
  const fresh = board.apply(empty, 'k1', { name: 'Shop', task: '' }, { t: T + 3, e: 'prompt', task: 'yes' });
  assert.equal(fresh.orbs.k1.task, 'yes', 'with no status task the board works it out as before');
  const long = board.apply(empty, 'k1', { name: 'Shop', task: 'x'.repeat(400) }, { t: T + 4, e: 'prompt', task: 'yes' });
  assert.ok(long.orbs.k1.task.length <= 200, 'the status task is capped as the board caps any task');
});

test('a Stop gives the last result from Did, or from the reply, and the orb goes idle', () => {
  const did = board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'stop', did: ['Wired the totals.', 'Moved the tax row.'], reply: REPLY });
  assert.deepEqual([did.orbs.k1.last, did.orbs.k1.status, did.orbs.k1.at], ['Wired the totals.; Moved the tax row.', 'idle', T + 5]);
  const plain = board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'stop', reply: 'All **done** here.\n- One thing.\n**For the team**\n- Note.' });
  assert.equal(plain.orbs.k1.last, 'All done here. One thing.');
  const none = board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'stop' });
  assert.deepEqual([none.orbs.k1.last, none.orbs.k1.status], ['', 'idle']);
});

test('For the team lines from the Stop\'s reply reach the right orb\'s inbox, and the rest become notes', () => {
  const after = board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'stop', did: ['Wired the totals.'], reply: REPLY });
  assert.deepEqual(after.inbox, { k2: [{ from: 'Shop', text: 'the tax row moved.', at: T + 5 }] });
  assert.deepEqual(after.notes, [
    { from: 'Shop', to: 'Prices', text: 'the tax row moved.', at: T + 5 },
    { from: 'Shop', text: 'Totals are live.', at: T + 5 },
    { from: 'Shop', text: '@Nobody: are you there?', at: T + 5 },
  ]);
});

test('notesFromStop finds an orb by the start of its name, never the orb itself, and caps each text', () => {
  const orbs = { k1: { name: 'Shop' }, k2: { name: 'Prices: storm items' }, k3: 'odd' };
  const reply = `**For the team**\n- @prices: ${'x'.repeat(500)}\n- @Shop: to myself\n`;
  const r = board.notesFromStop(reply, { key: 'k1', name: 'Shop' }, orbs, T);
  assert.equal(r.inbox.k2[0].text.length, 400);
  assert.deepEqual(Object.keys(r.inbox), ['k2']);
  assert.equal(r.notes[0].text.length, 300);
  assert.deepEqual(r.notes[1], { from: 'Shop', text: '@Shop: to myself', at: T }, 'a message to itself is only a note');
  assert.deepEqual(board.notesFromStop('No section here.', { key: 'k1', name: 'Shop' }, orbs, T), { notes: [], inbox: {} });
  assert.deepEqual(board.notesFromStop(42, null, null), { notes: [], inbox: {} });
});

test('notesFromStop takes the longest whole orb name, so each orb of one project gets its own messages', () => {
  const orbs = { k1: { name: 'Shop: prices' }, k2: { name: 'Shop: build' }, k3: { name: 'Shop: totals' }, k4: { name: 'Shop: build two' } };
  const reply = ['**For the team**', '- @Shop: build: Please rebuild after my change.', '- @shop: totals The tax row moved.', '- @Shop: build two: Use the new rows.',
    '- @Shop: prices: A note to myself.', '- @Shop: anyone there?'].join('\n');
  const r = board.notesFromStop(reply, { key: 'k1', name: 'Shop: prices' }, orbs, T);
  assert.deepEqual(r.inbox.k2, [{ from: 'Shop: prices', text: 'Please rebuild after my change.', at: T }, { from: 'Shop: prices', text: 'anyone there?', at: T }],
    'a name given whole wins; a name cut at its first colon still finds the first orb it starts');
  assert.deepEqual(r.inbox.k3, [{ from: 'Shop: prices', text: 'The tax row moved.', at: T }], 'a space after the name works as well as a colon');
  assert.deepEqual(r.inbox.k4, [{ from: 'Shop: prices', text: 'Use the new rows.', at: T }]);
  assert.deepEqual(r.notes.map(n => [n.to || '', n.text]), [['Shop: build', 'Please rebuild after my change.'], ['Shop: totals', 'The tax row moved.'],
    ['Shop: build two', 'Use the new rows.'], ['', '@Shop: prices: A note to myself.'], ['Shop: build', 'anyone there?']], 'its own whole name makes only a note');
});

test('a written page becomes the orb\'s mock; other steps only keep its name current', () => {
  const page = path.join('D:', 'work', 'shop', 'mock.html');
  const mock = board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'post', tool: 'Write', files: [page] });
  assert.deepEqual([mock.orbs.k1.mock, mock.orbs.k1.mockAt], [page, T + 5]);
  for (const ev of [{ t: T + 6, e: 'post', tool: 'Write', files: [path.join('D:', 'notes.md')] }, { t: T + 6, e: 'post', tool: 'Read', files: [page] }, { t: T + 6, e: 'pre', tool: 'Edit', files: [page] }]) {
    assert.equal(board.apply(mock, 'k1', status('Shop'), ev).orbs.k1.mockAt, T + 5, JSON.stringify(ev));
  }
  const renamed = board.apply(mock, 'k1', status('Shop: prices'), { t: T + 7, e: 'pre', tool: 'Read' });
  assert.deepEqual([renamed.orbs.k1.name, renamed.orbs.k1.at], ['Shop: prices', T], 'a new name only');
  assert.equal(board.apply(mock, 'k1', status('Shop'), { t: T + 7, e: 'pre', tool: 'Read' }), mock, 'nothing new: the same board');
  assert.equal(board.apply(mock, 'k1', status('Shop'), null), mock);
  assert.equal(board.apply(mock, '', status('Shop'), { t: T, e: 'prompt' }), mock);
});

test('delivered messages leave the inbox; remove and fresh clear an orb or every orb', () => {
  const b = { ...twoOrbs(), inbox: { k2: [{ from: 'Shop', text: 'one', at: T }, { from: 'Shop', text: 'two', at: T + 10 }] }, notes: Array.from({ length: 15 }, (_, i) => ({ from: 'Shop', text: `n${i}`, at: T + i })) };
  assert.deepEqual(board.inboxFor(b, 'k2').map(m => m.text), ['one', 'two']);
  assert.deepEqual(board.inboxFor(b, 'k9'), []);
  const delivered = board.dropDelivered(b, 'k2', [{ from: 'Shop', text: 'one', at: T }]);
  assert.deepEqual(delivered.inbox.k2.map(m => m.text), ['two']);
  assert.deepEqual(board.dropDelivered(delivered, 'k2', [{ from: 'Shop', text: 'two', at: T + 10 }]).inbox, {});
  assert.equal(board.dropDelivered(b, 'k9', [{ from: 'Shop', text: 'one', at: T }]), b);
  const removed = board.remove(b, 'k2');
  assert.deepEqual([Object.keys(removed.orbs), removed.inbox], [['k1'], {}]);
  const fresh = board.fresh(b);
  assert.deepEqual([fresh.orbs, fresh.inbox, fresh.notes.length, fresh.notes[0].text], [{}, {}, 10, 'n5']);
});

test('dropDelivered takes out exactly the messages given, never another one sent at the same time or earlier', () => {
  const m = (text, at) => ({ from: 'Shop', text, at });
  const b = { ...twoOrbs(), inbox: { k2: [m('early', T - 5), m('one', T), m('two', T), m('two', T)], k1: [m('kept', T)] } };
  const once = board.dropDelivered(b, 'k2', [m('two', T)]);
  assert.deepEqual(once.inbox.k2.map(x => x.text), ['early', 'one', 'two'], 'one copy given, one copy gone');
  assert.deepEqual(once.inbox.k1, b.inbox.k1, 'another orb\'s inbox stays');
  assert.deepEqual(board.dropDelivered(b, 'k2', [m('one', T), m('never sent', T)]).inbox.k2.map(x => x.text), ['early', 'two', 'two']);
  assert.deepEqual(board.dropDelivered(b, 'k2', [{ ...m('one', T), from: 'Prices' }]), b, 'the sender counts');
  for (const nothing of [[], null, T + 100, [null, 'odd']]) assert.equal(board.dropDelivered(b, 'k2', nothing), b, JSON.stringify(nothing));
  assert.deepEqual(b.inbox.k2.length, 4, 'the board given is never changed');
});

test('save writes the board whole, as one line of JSON, with the last 40 notes', () => {
  const file = tempFile();
  const b = { ...twoOrbs(), notes: Array.from({ length: 50 }, (_, i) => ({ from: 'Shop', text: `n${i}`, at: T + i })) };
  assert.equal(board.save(file, b), file);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('\n'));
  const back = board.load(file);
  assert.equal(back.notes.length, 40);
  assert.equal(back.notes[0].text, 'n10');
  assert.deepEqual(back.orbs, twoOrbs().orbs);
  assert.throws(() => board.save('', b), /file/);
});

test('a written picture or PDF becomes the orb\'s mock too, so the phone can open it', () => {
  for (const name of ['shot.png', 'photo.jpg', 'photo.jpeg', 'art.webp', 'icon.svg', 'plan.pdf']) {
    const file = path.join('D:', 'work', 'shop', name);
    assert.equal(board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'post', tool: 'Write', files: [file] }).orbs.k1.mock, file, name);
  }
  const notes = path.join('D:', 'work', 'shop', 'notes.txt');
  assert.equal(board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 5, e: 'post', tool: 'Write', files: [notes] }).orbs.k1.mock, undefined);
});

test('a Stop keeps the web links of its answer with the Stop\'s time, for the phone, newest 10 answers', () => {
  const artifact = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
  const before = twoOrbs();
  const one = board.apply(before, 'k1', status('Shop'), { t: T + 5, e: 'stop', reply: `Here: http://www.claude.ai/public/artifacts/00000000-0000-4E8A-9B1C-2D3E4F5A6B7C, and https://example.com/a.\n\n**For the team**\n- Note.` });
  assert.deepEqual(one.orbs.k1.answers, [{ at: T + 5, links: [artifact, 'https://example.com/a'] }]);
  assert.equal(before.orbs.k1.answers, undefined, 'the board given is not changed');
  const none = board.apply(one, 'k1', status('Shop'), { t: T + 6, e: 'stop', reply: 'No links this time.' });
  assert.deepEqual(none.orbs.k1.answers, one.orbs.k1.answers, 'an answer without links keeps the ones before');
  assert.equal(board.apply(twoOrbs(), 'k1', status('Shop'), { t: T + 6, e: 'stop', reply: 'None.' }).orbs.k1.answers, undefined, 'no field until there is a link');
  let b = twoOrbs();
  for (let i = 0; i < 12; i += 1) b = board.apply(b, 'k1', status('Shop'), { t: T + 10 + i, e: 'stop', reply: `See https://example.com/${i}` });
  assert.equal(b.orbs.k1.answers.length, 10);
  assert.equal(b.orbs.k1.answers[0].at, T + 12, 'the oldest go first');
  const prompted = board.apply(b, 'k1', status('Shop'), { t: T + 30, e: 'prompt', task: 'More.' });
  assert.equal(prompted.orbs.k1.answers.length, 10, 'a prompt keeps them');
});
