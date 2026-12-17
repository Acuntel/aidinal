'use strict';
// The computer's Needs you for artifacts (PT decision 6): lib/hub-chat.js lineView gives an artifact line its words
// (Open, Done) and its own whole link, and names a mock's Open by what it is; web/hub-needs.js opens the link through
// the existing link door (link.open, which checks it and hands it to shell.openExternal), never through hub.act, and
// Done goes through hub.act as Dismiss. A stand-in DOM that reads only what createNeeds draws; nothing opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const chat = require('../lib/hub-chat.js');
const NEEDS = require('../web/hub-needs.js');
const { lineFor } = require('../lib/artifact-links.js');

const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';

test('an artifact line on the computer: its orb, its sentence, where it opens below, Open and Done, and its own link', () => {
  const v = chat.lineView({ ...lineFor({ orb: 'o1', orbName: 'Calendar', link: PUBLIC }), id: 'a1', at: 5 });
  assert.equal(v.name, 'Calendar');
  assert.equal(v.say, 'Calendar made a page for you to review.');
  assert.equal(v.more, 'It opens on claude.ai.');
  assert.deepEqual(v.buttons, [{ id: 'open-link', label: 'Open', words: false }, { id: 'dismiss', label: 'Done', words: false }]);
  assert.equal(v.link, PUBLIC);
  const forged = chat.lineView({ id: 'a2', kind: 'artifact', orbName: 'Calendar', text: 'Calendar made a page for you to review.', buttons: ['open-link', 'dismiss'], data: { link: 'https://example.com/x' } });
  assert.equal(forged.link, undefined, 'only an artifact link');
  assert.equal(chat.lineView({ id: 'n', kind: 'notice', text: 'News.', buttons: ['dismiss'], data: { link: PUBLIC } }).link, undefined, 'only on an artifact line');
  assert.equal(chat.lineView({ id: 'n', kind: 'notice', text: 'News.', buttons: ['dismiss'] }).buttons[0].label, 'Dismiss', 'other lines keep Dismiss');
});

test('a mock\'s Open says what opens: a page, a picture or a PDF', () => {
  const label = mock => chat.lineView({ id: 'f', kind: 'finished', orbName: 'Calendar', text: 'Calendar is done.', buttons: ['open-mock'], data: { mock } }).buttons[0].label;
  assert.deepEqual([label('D:/w/page.html'), label('D:/w/shot.png'), label('D:/w/plan.pdf'), label(undefined)], ['Open mock', 'Open picture', 'Open PDF', 'Open mock']);
});

test('Open on the computer draws the opens-in-its-own-page mark', () => {
  const html = NEEDS.lineHtml(chat.lineView({ ...lineFor({ orb: 'o1', orbName: 'Calendar', link: PUBLIC }), id: 'a1' }), {});
  assert.ok(html.includes(`data-b="open-link" data-words="">Open${NEEDS.LINK_ICON}</button>`), html);
  assert.ok(html.includes('data-b="dismiss" data-words="">Done</button>'));
});

// ---------- the list in the page, on a stand-in DOM ----------
function stand() {
  const heard = {};
  const classes = () => ({ add() {}, remove() {}, toggle() {}, contains: () => false });
  const list = { classList: classes(), scrollHeight: 0, scrollTop: 0, clientHeight: 0, addEventListener: (n, fn) => { heard[n] = fn; }, querySelector: () => null, querySelectorAll: () => [] };
  Object.defineProperty(list, 'innerHTML', { set() {} });
  const calls = [], told = [];
  const answers = { 'link.open': { ok: true } };
  const call = (name, payload) => { calls.push([name, payload]); return Promise.resolve(answers[name] || { ok: true }); };
  const n = NEEDS.createNeeds({ doc: { activeElement: null }, list, count: { classList: classes(), textContent: '' }, call, tell: (w, bad) => told.push([w, Boolean(bad)]),
    go: new Set(), refresh: () => {}, still: () => true, hint: () => '' });
  const click = (id, b) => heard.click({ target: { closest: s => (s.startsWith('button') ? { dataset: { b, words: '' } } : { dataset: { id } }) } });
  return { n, calls, told, click, answers };
}
const tick = () => new Promise(r => setImmediate(r));

test('Open goes through the link door with the line\'s own link, never hub.act; Done goes through hub.act', async () => {
  const r = stand();
  const view = chat.lineView({ ...lineFor({ orb: 'o1', orbName: 'Calendar', link: PUBLIC }), id: 'a1' });
  r.n.render({ needs: [view], needsCount: 1 });
  r.click('a1', 'open-link');
  await tick();
  assert.deepEqual(r.calls, [['link.open', { uri: PUBLIC }]]);
  r.click('a1', 'dismiss');
  await tick();
  assert.deepEqual(r.calls[1], ['hub.act', { id: 'a1', button: 'dismiss' }]);
});

test('Open that the link door refuses says why; a line with no link of its own opens nothing', async () => {
  const r = stand();
  r.answers['link.open'] = { error: 'Covort could not open that link.' };
  r.n.render({ needs: [chat.lineView({ ...lineFor({ orb: 'o1', orbName: 'Calendar', link: PUBLIC }), id: 'a1' }), { id: 'n1', kind: 'notice', buttons: [] }], needsCount: 2 });
  r.click('a1', 'open-link');
  await tick();
  assert.deepEqual(r.told, [['Covort could not open that link.', true]]);
  r.click('n1', 'open-link');
  await tick();
  assert.equal(r.calls.length, 1, 'nothing more was asked');
});
