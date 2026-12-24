'use strict';
// Needs you on the phone (web/phone-needs.js, moved out of web/phone.js by RM0 with no change): an ask leads with who
// wants what, To, exactly what will run, then Deny and Approve; a line says what it is and offers only the phone's
// buttons; an open reply keeps its draft. The cases are the ones web/phone.js was checked with, run on the module itself,
// and web/phone.js still draws exactly what the module draws.
const test = require('node:test');
const assert = require('node:assert/strict');
const needsPage = require('../web/phone-needs.js');
const page = require('../web/phone.js');
const { onlineUi, deepFreeze, madeUpState } = require('./fixtures/phone/stand-ins');
const { renderCases, ASK, GUARDED } = require('./fixtures/phone/render-cases');

const LIVE = true;
const needsOf = (s, more = {}, live = LIVE) => needsPage.needsHtml(s, deepFreeze(onlineUi(s, more)), live);
// Every line, on the Needs you page (PX decision 2: the home shows the most relevant one, then See more).
const pageOf = (s, more = {}, live = LIVE) => needsPage.pageHtml(s, deepFreeze(onlineUi(s, more)), live);

test('web/phone.js draws Needs you exactly as web/phone-needs.js does, for every page it is checked over', () => {
  for (const c of renderCases()) {
    const ui = c.ui || {};
    const s = ui.state && ui.mode !== 'pair' ? ui.state : null;
    const want = s ? needsPage.needsHtml(s, ui, ui.mode === 'online') : '';
    assert.equal(page.render(c.ui).needs, want, c.name);
  }
});

test('an ask leads Needs you: who wants what, To, exactly what will run, then Deny and Approve; asleep at first; off while offline', () => {
  const s = madeUpState({ asks: [ASK], lines: [] });
  const html = needsOf(s);
  assert.match(html, /<span class="badge num">1<\/span>/);
  assert.match(html, /Fable 2 wants to press &quot;Send&quot; in Outlook\./);
  assert.match(html, /<span class="ask-key">To<\/span><span>pat@example.com<\/span>/);
  assert.ok(html.includes(`<pre class="exact" tabindex="0">${page.esc(ASK.text)}</pre>`), 'the exact text, escaped and whole');
  assert.match(html, /Nothing leaves this computer until you approve\./);
  assert.ok(html.indexOf('data-answer="deny"') < html.indexOf('data-answer="approve"'), 'Deny first, as on the computer');
  assert.match(html, /data-answer="approve">.*Approve and send<\/button>/);
  const asleep = needsOf(s, { waking: { [ASK.id]: true } });
  assert.match(asleep, /data-answer="approve" disabled>/, 'a new ask\'s Approve sleeps for a moment');
  assert.doesNotMatch(asleep, /data-answer="deny" disabled>/);
  assert.match(needsOf(s, {}, false), /data-answer="deny" disabled>/);
});

test('a computer-use ask labels its box as what it will do on the screen; the guard\'s keeps what will run', () => {
  assert.match(needsOf(madeUpState({ asks: [ASK], lines: [] })), /<p class="ask-label"><span>Exactly what it will do on the screen<\/span>/);
  assert.match(needsOf(madeUpState({ asks: [{ ...ASK, screen: false }], lines: [] })), /<p class="ask-label"><span>Exactly what will run<\/span>/);
});

test('an ask the phone may not approve says why and offers Deny only; markup in it is never drawn', () => {
  const html = needsOf(madeUpState({ asks: [GUARDED], lines: [] }));
  assert.doesNotMatch(html, /data-answer="approve"/);
  assert.match(html, /data-answer="deny"/);
  assert.match(html, /approved only on the computer/);
  assert.doesNotMatch(html, /<img/);
});

test('an ask is drawn in its orb\'s own colour', () => {
  const s = madeUpState({ own: [{ id: 'o2', name: 'Fable 2', model: { id: 'fable', name: 'Fable' }, color: '#ED4A78', number: 2, workspace: 'restomo', state: 'working', at: 1 }],
    asks: [ASK], lines: [] });
  assert.match(needsOf(s), /<li class="line ask" data-ask="0123456789abcdef"><p class="line-head needs" style="--c:#ed4a78">/);
});

test('each line offers only the phone\'s buttons and says the rest is answered on the computer; words are escaped', () => {
  assert.match(needsOf(madeUpState()), /<span class="badge num">4<\/span>/);
  const html = pageOf(madeUpState());
  assert.match(html, /data-act="open" data-id="l1" data-button="answer">Answer<\/button>/);
  assert.match(html, /data-act="mock" data-id="l2" data-button="">Open mock<\/button>/);
  assert.match(html, /data-act="send" data-id="l3" data-button="yes">.*Yes<\/button>/);
  assert.match(html, /data-act="send" data-id="l3" data-button="no">No<\/button>/);
  assert.match(html, /data-act="open" data-id="l3" data-button="reword">Reword<\/button>/);
  assert.match(html, /<ol class="opts"><li>Keep it<\/li><li>Change it<\/li><\/ol>/);
  assert.match(html, /<p class="line-note">Answer this question on the computer\.<\/p>/);
  assert.ok(html.includes('Which way &lt;b&gt;should&lt;/b&gt; I go?'));
  assert.doesNotMatch(html, /<b>should<\/b>/);
  assert.match(needsOf(madeUpState({ lines: [] })), /<p class="empty">Nothing needs you right now\.<\/p>/);
});

test('an open reply keeps its draft, escaped; a reword starts from the line\'s words; a busy line\'s buttons are off; a refusal is said', () => {
  const s = madeUpState();
  assert.match(pageOf(s, { open: { id: 'l1', button: 'answer' }, drafts: { l1: 'The <second> one' } }), /value="The &lt;second&gt; one"/);
  const reword = pageOf(s, { open: { id: 'l3', button: 'reword' } });
  assert.match(reword, /data-button="reword"><label class="vh" for="r-l3">Your words<\/label>/);
  assert.match(reword, /value="Put overhead and profit above tax\."/);
  assert.match(pageOf(s, { busy: { l3: true } }), /<button disabled type="button" class="btn primary" data-act="send" data-id="l3" data-button="yes">/);
  assert.match(pageOf(s, { errors: { l1: 'That line is no longer in the list.' } }), /<p class="bad" role="alert">That line is no longer in the list\.<\/p>/);
  assert.match(pageOf(s, {}, false), /<button disabled type="button" class="btn primary" data-act="open" data-id="l1"/, 'offline: nothing can be pressed');
});

// A made-up page (web/phone.js pageOf): its ui changes through setUi only, posts answer as the test says.
function madeUpPage(ui, answer) {
  const page = { ui: { busy: {}, errors: {}, drafts: {}, open: null, ...ui }, posts: [], loads: 0 };
  page.setUi = patch => { page.ui = { ...page.ui, ...patch }; };
  page.post = async (url, body) => { page.posts.push([url, body, { ...page.ui.busy }]); return answer; };
  page.load = () => { page.loads += 1; };
  return page;
}

test('a line\'s button: busy while it goes, then its draft and open reply go and the page looks again; refused, it says why', async () => {
  const done = madeUpPage({ drafts: { l1: 'Second', l2: 'x' }, open: { id: 'l1', button: 'answer' } }, { status: 200, json: { ok: true } });
  await needsPage.press(done, 'l1', 'answer', 'Second');
  assert.deepEqual(done.posts, [['/api/phone/needs/l1', { button: 'answer', text: 'Second' }, { l1: true }]]);
  assert.deepEqual([done.ui.busy, done.ui.drafts, done.ui.open, done.loads], [{}, { l2: 'x' }, null, 1]);
  const plainButton = madeUpPage({}, { status: 200, json: { ok: true } });
  await needsPage.press(plainButton, 'l 2', 'dismiss');
  assert.deepEqual(plainButton.posts[0].slice(0, 2), ['/api/phone/needs/l%202', { button: 'dismiss' }], 'no words for a button without them');
  const refused = madeUpPage({}, { status: 403, json: { error: 'That button works only on the computer.' } });
  await needsPage.press(refused, 'l1', 'yes');
  assert.deepEqual([refused.ui.busy, refused.ui.errors, refused.loads], [{}, { l1: 'That button works only on the computer.' }, 0]);
  const away = madeUpPage({}, { status: 0, json: null });
  await needsPage.press(away, 'l1', 'yes');
  assert.deepEqual(away.ui.errors, { l1: 'Covort cannot be reached right now.' });
  const fault = madeUpPage({}, { status: 500, json: null });
  await needsPage.press(fault, 'l1', 'yes');
  assert.deepEqual(fault.ui.errors, { l1: 'Something went wrong in Covort. Try again.' });
  const unpaired = madeUpPage({}, { status: 401, json: { error: 'Pair first.' } });
  await needsPage.press(unpaired, 'l1', 'yes');
  assert.deepEqual([unpaired.ui.busy, unpaired.ui.errors, unpaired.loads], [{ l1: true }, {}, 0], 'a page no longer paired stops: the page asks to pair');
});

test('Approve or Deny: its buttons stay off once answered until the computer takes it away; refused, it says why', async () => {
  const ok = madeUpPage({}, { status: 200, json: { ok: true } });
  await needsPage.answerAsk(ok, '0123456789abcdef', 'approve');
  assert.deepEqual(ok.posts[0].slice(0, 2), ['/api/phone/asks/0123456789abcdef', { answer: 'approve' }]);
  assert.deepEqual([ok.ui.busy, ok.loads], [{ '0123456789abcdef': true }, 1]);
  const no = madeUpPage({}, { status: 409, json: { error: 'That ask was answered on the computer.' } });
  await needsPage.answerAsk(no, '0123456789abcdef', 'deny');
  assert.deepEqual([no.ui.busy, no.ui.errors, no.loads], [{}, { '0123456789abcdef': 'That ask was answered on the computer.' }, 1]);
  const unpaired = madeUpPage({}, { status: 401, json: null });
  await needsPage.answerAsk(unpaired, '0123456789abcdef', 'deny');
  assert.equal(unpaired.loads, 0);
});

test('a line on the remote (RM9): Switch account and Wait, Suggest and Go ahead anyway post; See and Open orb open a sheet by the orb\'s place', () => {
  const orbs = [{ id: 'o1', owner: 'sam', own: true }, { id: 'b1', owner: 'brady', own: false }];
  const line = (kind, buttons, opens = []) => ({ id: 'x1', kind, title: 'Estimates', tone: '', color: '#8fa59a', text: 'Words.', detail: '', options: [], buttons, opens, mock: false, note: '' });
  const account = needsPage.lineHtml(line('account', ['switch-account', 'wait']), {}, LIVE, orbs);
  assert.match(account, /data-act="send" data-id="x1" data-button="switch-account">Switch account<\/button><button type="button" class="btn" data-act="send" data-id="x1" data-button="wait">Wait</);
  const overlap = needsPage.lineHtml(line('overlap', ['suggest', 'go-ahead'], [{ button: 'see-orb', orb: 'b1', owner: 'brady', tab: 'plain' }]), {}, LIVE, orbs);
  assert.match(overlap, /<div class="acts"><button type="button" class="btn" data-act="orb" data-orb="1" data-tab="plain">See his orb<\/button><button type="button" class="btn primary" data-act="send" data-id="x1" data-button="go-ahead">Go ahead anyway<\/button>.*data-button="suggest">Suggest</);
  const own = needsPage.lineHtml(line('overlap', [], [{ button: 'see-orb', orb: 'o1', owner: 'sam', tab: 'plain' }]), {}, LIVE, orbs);
  assert.match(own, />See that orb<\/button>/);
  const keys = needsPage.lineHtml(line('keys', [], [{ button: 'open-orb', orb: 'o1', owner: 'sam', tab: 'term' }]), {}, LIVE, orbs);
  assert.match(keys, /data-act="orb" data-orb="0" data-tab="term">Open orb<\/button>/);
  assert.match(needsPage.lineHtml(line('failed', [], [{ button: 'open-orb', orb: 'o1', owner: 'sam', tab: 'plain' }]), {}, LIVE, orbs), />See what failed<\/button>/);
  const gone = needsPage.lineHtml(line('keys', [], [{ button: 'open-orb', orb: 'o9', owner: 'sam', tab: 'term' }]), {}, LIVE, orbs);
  assert.doesNotMatch(gone, /data-act="orb"/, 'an orb the phone does not show opens nothing');
  assert.match(needsPage.lineHtml(line('keys', [], [{ button: 'open-orb', orb: 'o1', owner: 'sam', tab: 'term' }]), {}, false, orbs), /<button disabled type="button" class="btn" data-act="orb"/, 'off while offline');
  assert.equal(needsPage.lineHtml(line('keys', [], [{ button: 'open-orb', orb: 'o1', owner: 'sam', tab: 'term' }]), {}, LIVE).includes('data-act="orb"'), false, 'no orbs given: nothing to open');
});

test('the module\'s words are plain full sentences with no em dash, and it is frozen', () => {
  assert.ok(Object.isFrozen(needsPage) && Object.isFrozen(needsPage.WORDS));
  for (const w of Object.values(needsPage.WORDS)) assert.doesNotMatch(String(w), /—|!/);
  assert.equal(needsPage.needsHtml(null, {}, true), '', 'no state, nothing drawn');
});
