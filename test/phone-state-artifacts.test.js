'use strict';
// The phone's state (lib/phone-state.js) for artifacts (PT decision 6): an artifact line gives the phone its link to open
// and Done (the computer's Dismiss) as its one button, a mock that is a picture or a PDF says so, and the main orb's
// chat keeps a message that holds a real artifact link instead of hiding it as private. Pure: no files, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/phone-state');
const { lineFor } = require('../lib/artifact-links');

const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const SHORT = 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM';
const own = [{ id: 'o1', name: 'Calendar', model: { id: 'fable', name: 'Fable' }, color: '#5ad1c8', state: 'idle' }];

function stateWith(lines, more = {}) {
  return S.phoneState({ now: 1, person: { id: 'sam', name: 'Sam' }, spaces: [], space: 'personal', own, peers: [], colors: {}, lines, mockable: new Set(), hub: null, ...more });
}

test('an artifact line reaches the phone with its link, Done as its one button and no note', () => {
  const line = { ...lineFor({ orb: 'o1', orbName: 'Calendar', link: PUBLIC }), id: 'a1', at: 5 };
  const [view] = stateWith([line]).needs;
  assert.equal(view.kind, 'artifact');
  assert.equal(view.title, 'Calendar');
  assert.equal(view.text, 'Calendar made a page for you to review.');
  assert.equal(view.link, PUBLIC, 'the UUID link survives the secret check');
  assert.deepEqual(view.buttons, ['dismiss']);
  assert.deepEqual(view.opens, []);
  assert.equal(view.note, '');
  assert.equal(view.color, '#5ad1c8', 'in its orb\'s own glass');
  assert.equal(view.mock, false);
});

test('only an artifact line\'s own whole link reaches the phone, never another line\'s data', () => {
  const forged = { id: 'a2', kind: 'artifact', orb: 'o1', orbName: 'Calendar', text: 'Calendar made a page for you to review.', detail: '', buttons: ['open-link', 'dismiss'], data: { link: 'https://example.com/steal' } };
  const notice = { id: 'n1', kind: 'notice', orb: '', orbName: '', text: 'Covort has news.', detail: '', buttons: ['dismiss'], data: { link: SHORT } };
  const views = stateWith([forged, notice]).needs;
  assert.deepEqual(views.map(v => v.link), [undefined, undefined]);
  assert.ok(!JSON.stringify(views).includes('example.com/steal'));
});

test('a finished line\'s mock says whether it is a page, a picture or a PDF', () => {
  const finished = (id, mock) => ({ id, kind: 'finished', orb: 'o1', orbName: 'Calendar', text: 'Calendar is done.', detail: '', buttons: ['open-mock'], data: { mock } });
  const lines = [finished('f1', 'D:/work/page.html'), finished('f2', 'D:/work/shot.png'), finished('f3', 'D:/work/plan.pdf'), finished('f4', 'D:/work/page.html')];
  const views = stateWith(lines, { mockable: new Set(['f1', 'f2', 'f3']) }).needs;
  assert.deepEqual(views.map(v => [v.mock, v.mockKind, v.text]), [
    [true, 'page', 'The mock is ready to open.'], [true, 'picture', 'The picture is ready to open.'], [true, 'pdf', 'The PDF is ready to open.'],
    [false, undefined, 'Open it on the computer to see what it did.']]);
  assert.ok(!JSON.stringify(views).includes('D:/work'), 'the path stays on the computer');
});

test('the main orb\'s chat keeps a message that holds a real artifact link', () => {
  const chat = [{ id: 1, who: 'main', text: `Your page: ${PUBLIC}`, at: 1 }, { id: 2, who: 'main', text: `Key ${['s', 'k-ant-', 'Z9'.repeat(20)].join('')}`, at: 2 }];
  const s = stateWith([], { hub: { busy: false, chat } });
  assert.equal(s.chat[0].text, `Your page: ${PUBLIC}`);
  assert.equal(s.chat[1].text, S.SAY.privateText);
  assert.equal(S.phoneText(`See ${SHORT}.`, 200), `See ${SHORT}.`);
});
