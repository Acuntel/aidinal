'use strict';
// PX decision 2: Needs you on the phone shows the most relevant line, then See more. The home's Needs you draws ONE
// line (what waits for the person, an ask, a question, keys, a stopped orb, a model or account choice, a suggestion or
// an overlap, before notices, artifacts and finished lines; newest first within each) with its buttons as before, and
// under it "See 2 more" when more wait. That opens a full page, "Needs you", in the phone's sheet frame (title, Close),
// listing every line with its buttons; acting there works as on the home; the page closes by itself once the list is
// empty. The count badge stays. Pure HTML under Node and a made-up browser for the page; every name is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const needsPage = require('../web/phone-needs.js');
const page = require('../web/phone.js');
const { onlineUi, deepFreeze, madeUpState } = require('./fixtures/phone/stand-ins');
const { ASK } = require('./fixtures/phone/render-cases');
const { bootPage } = require('./fixtures/phone/fake-page');

const LIVE = true;
const line = (id, kind, at, more = {}) => ({ id, kind, title: `Orb ${id}`, tone: '', color: '#8fa59a', text: `Words of ${id}.`, detail: '', options: [], buttons: ['dismiss'], opens: [],
  mock: false, note: '', at, ...more });
const withNeeds = (needs, asks = []) => deepFreeze({ ...madeUpState({ lines: [] }), needs, asks });
const idsOf = s => needsPage.orderOf(s).map(e => e.item.id);
const homeOf = (s, more = {}) => needsPage.needsHtml(s, deepFreeze(onlineUi(s, more)), LIVE);
const shownIds = html => [...html.matchAll(/<li class="line[^"]*" data-(?:id|ask)="([^"]+)"/g)].map(m => m[1]);

test('the most relevant first: what waits for the person before notices and finished lines, newest first within each', () => {
  const s = withNeeds([line('done1', 'finished', 50), line('q1', 'question', 10), line('note1', 'notice', 90), line('k1', 'keys', 30), line('art1', 'artifact', 70),
    line('m1', 'model', 20), line('f1', 'failed', 40), line('acc1', 'account', 5), line('sug1', 'suggestion', 15), line('ov1', 'overlap', 1)]);
  assert.deepEqual(idsOf(s), ['f1', 'k1', 'm1', 'sug1', 'q1', 'acc1', 'ov1', 'note1', 'art1', 'done1']);
});

test('an ask waiting for Approve counts as a wait, placed by its time among the other waits', () => {
  const s = withNeeds([line('q1', 'question', 10), line('done1', 'finished', 99)], [{ ...ASK, at: 20 }]);
  assert.deepEqual(idsOf(s), [ASK.id, 'q1', 'done1']);
  const older = withNeeds([line('q1', 'question', 10)], [{ ...ASK, at: 2 }]);
  assert.deepEqual(idsOf(older), ['q1', ASK.id]);
});

test('lines with the same time keep the newest, the last one written, first', () => {
  assert.deepEqual(idsOf(withNeeds([line('a', 'question', 0), line('b', 'question', 0), line('c', 'notice', 0)])), ['b', 'a', 'c']);
  assert.deepEqual(idsOf(withNeeds([])), []);
  assert.deepEqual(needsPage.orderOf(null), []);
});

test('the home draws one line with its buttons, the count badge, and See 2 more under it', () => {
  const s = withNeeds([line('done1', 'finished', 50, { buttons: ['dismiss'] }), line('q1', 'question', 10, { buttons: ['answer'] }), line('n1', 'notice', 60)]);
  const html = homeOf(s);
  assert.match(html, /<h2 id="needs-h" class="label">Needs you <span class="badge num">3<\/span><\/h2>/, 'the badge counts every line');
  assert.deepEqual(shownIds(html), ['q1'], 'only the most relevant line shows');
  assert.match(html, /data-act="open" data-id="q1" data-button="answer">Answer<\/button>/, 'with its buttons as today');
  assert.match(html, /<button type="button" class="needs-more" data-act="needs-more" aria-haspopup="dialog">See 2 more<svg class="needs-chev"[^>]*>.*<\/svg><\/button>/);
  assert.ok(html.indexOf('needs-more') > html.indexOf('data-id="q1"'), 'See more sits under the line');
});

test('one line has no See more; none says nothing needs you', () => {
  const one = homeOf(withNeeds([line('q1', 'question', 10)]));
  assert.deepEqual(shownIds(one), ['q1']);
  assert.doesNotMatch(one, /needs-more/);
  assert.match(homeOf(withNeeds([line('q1', 'question', 10), line('n1', 'notice', 1)])), />See 1 more</);
  assert.match(homeOf(withNeeds([])), /<p class="empty">Nothing needs you right now\.<\/p>/);
});

test('an ask leads the home when it is the most relevant, drawn as the Approve window draws it', () => {
  const html = homeOf(withNeeds([line('n1', 'notice', 1)], [ASK]));
  assert.deepEqual(shownIds(html), [ASK.id]);
  assert.match(html, /data-answer="approve">.*Approve and send<\/button>/);
  assert.match(html, />See 1 more</);
});

test('the full page lists every line, most relevant first, each with its buttons', () => {
  const s = withNeeds([line('done1', 'finished', 50, { buttons: ['dismiss'] }), line('q1', 'question', 10, { buttons: ['answer'] }), line('n1', 'notice', 60)], [{ ...ASK, at: 20 }]);
  const html = needsPage.pageHtml(s, deepFreeze(onlineUi(s)), LIVE);
  assert.deepEqual(shownIds(html), [ASK.id, 'q1', 'n1', 'done1']);
  assert.match(html, /^<ul class="lines needs-all">/);
  assert.match(html, /data-act="send" data-id="n1" data-button="dismiss">Dismiss<\/button>/);
  assert.match(html, /data-act="open" data-id="q1" data-button="answer">Answer<\/button>/);
  assert.match(needsPage.pageHtml(withNeeds([]), {}, LIVE), /<p class="empty">Nothing needs you right now\.<\/p>/);
  assert.equal(needsPage.pageHtml(null, {}, LIVE), '');
  assert.match(needsPage.pageHtml(s, deepFreeze(onlineUi(s)), false), /<button disabled type="button" class="btn primary" data-act="open" data-id="q1"/, 'offline: nothing can be pressed');
});

test('an open reply shows on the page while it is open, never twice: the home\'s copy of that line keeps its buttons', () => {
  const s = withNeeds([line('q1', 'question', 10, { buttons: ['answer'] }), line('n1', 'notice', 1)]);
  const ui = deepFreeze(onlineUi(s, { open: { id: 'q1', button: 'answer' }, sheet: { kind: 'needs', id: 'needs', title: 'Needs you' } }));
  assert.match(needsPage.pageHtml(s, ui, LIVE), /<form class="reply" data-act="reply" data-id="q1"/);
  assert.doesNotMatch(needsPage.needsHtml(s, ui, LIVE), /<form class="reply"/);
  assert.match(needsPage.needsHtml(s, ui, LIVE), /data-act="open" data-id="q1" data-button="answer">Answer</);
  assert.match(homeOf(s, { open: { id: 'q1', button: 'answer' } }), /<form class="reply" data-act="reply" data-id="q1"/, 'with no page open, the reply opens on the home');
});

test('web/phone.js draws the page in the phone\'s sheet frame: Needs you with its count, Close, and every line', () => {
  const s = withNeeds([line('q1', 'question', 10, { buttons: ['answer'] }), line('n1', 'notice', 60), line('d1', 'finished', 1)]);
  const out = page.render(onlineUi(s, { sheet: { kind: 'needs', id: 'needs', title: 'Needs you' } }));
  assert.match(out.sheet, /^<div class="sheet is-needs" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-bar"><h2 id="sheet-h">Needs you <span class="badge num">3<\/span><\/h2><button type="button" class="btn" data-act="close">Close<\/button><\/div>/);
  assert.deepEqual(shownIds(out.sheet), ['q1', 'n1', 'd1']);
  assert.deepEqual(shownIds(out.needs), ['q1'], 'the home still shows its one line');
  const empty = page.render(onlineUi(withNeeds([]), { sheet: { kind: 'needs', id: 'needs', title: 'Needs you' } }));
  assert.match(empty.sheet, /Nothing needs you right now\./, 'an empty list says so for the moment before it closes');
});

test('the words are plain: See more counts what else waits, with no em dash and no exclamation mark', () => {
  assert.equal(needsPage.WORDS.seeMore(2), 'See 2 more');
  assert.equal(needsPage.WORDS.page, 'Needs you');
  assert.doesNotMatch(needsPage.WORDS.seeMore(5), /\u2014|!/);
});

// ---------- in a made-up browser ----------

async function online(b, state) {
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, state);
  await b.flush();
}
const sheetOf = b => b.p.ui.sheet;

test('See more opens the Needs you page; Close and Escape close it', async () => {
  const b = bootPage();
  const s = withNeeds([line('q1', 'question', 10), line('n1', 'notice', 1)]);
  await online(b, s);
  b.tap({ act: 'needs-more' });
  assert.deepEqual(sheetOf(b), { kind: 'needs', id: 'needs', title: 'Needs you' });
  assert.match(b.parts.sheet.innerHTML, /class="sheet is-needs"/);
  b.tap({ act: 'close' });
  assert.equal(sheetOf(b), null);
});

test('the page closes by itself once the list is empty, and stays while lines wait', async () => {
  const b = bootPage();
  await online(b, withNeeds([line('q1', 'question', 10), line('n1', 'notice', 1)]));
  b.tap({ act: 'needs-more' });
  b.p.page.load();
  await online(b, withNeeds([line('n1', 'notice', 1)]));
  assert.equal(sheetOf(b).kind, 'needs', 'one line left: the page stays');
  b.p.page.load();
  await online(b, withNeeds([]));
  assert.equal(sheetOf(b), null, 'nothing left: it closed');
});

test('a line answered on the page goes through the same route as on the home', async () => {
  const b = bootPage();
  await online(b, withNeeds([line('q1', 'question', 10), line('n1', 'notice', 1)]));
  b.tap({ act: 'needs-more' });
  b.tap({ act: 'send', id: 'n1', button: 'dismiss' });
  await b.flush();
  const post = b.pending('/api/phone/needs/n1')[0];
  assert.ok(post, 'Dismiss on the page posts the line\'s button');
  assert.deepEqual(JSON.parse(post.init.body), { button: 'dismiss' });
});
