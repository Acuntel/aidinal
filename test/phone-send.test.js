'use strict';
// PT decisions 4 and 5 on the phone (web/phone.js, web/phone-sheet.js): a message shows the instant it is sent. Its
// "you" line goes in that orb's Plain at once, marked while it is on its way, with the drop's slot under it, and the box
// clears; once the computer takes it the mark goes; the real "you" item from the feed replaces it with no duplicate; a
// post that fails keeps the line and its words with "Not sent. Tap to try again.", and a tap sends it again. A slash
// command runs (the computer types it with Enter) and the view switches to that orb's Terminal, with an event the
// terminal code can listen to; a shell command (!) is refused before anything goes. Pure render under Node, then the
// page in a made-up browser; every word here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/phone.js');
const sheetPage = require('../web/phone-sheet.js');
const feedPage = require('../web/plain-feed.js');
const phoneView = require('../lib/phone-view.js');
const { madeUpState, onlineUi, deepFreeze } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const SHELL = 'Words that start with ! run as a shell command, so type them in the Terminal.';
const NOT_SENT = 'Not sent. Tap to try again.';
const STATUS = /\bworking\b|\bdone\b|\bsending\b|\bsent\b/i;
const visible = html => html.replace(/<[^>]+>/g, ' ');   // the words on screen, not those in titles and labels
const count = (html, words) => html.split(words).length - 1;
const flushAll = async b => { for (let i = 0; i < 3; i++) await b.flush(); };
const line = (over = {}) => ({ ...sheetPage.pendingLine({ id: 'p1', key: 'main', text: 'Check the tax table.', box: 'say', seen: [] }), ...over });

// ---------- pure ----------

test('a slash command and a shell command are told apart; words with a slash or ! inside are plain words', () => {
  assert.deepEqual(['/compact', '  /model opus', '!ls', ' \t!git status', 'Use a/b.', 'Now!', '', null].map(sheetPage.commandOf),
    ['slash', 'slash', 'shell', 'shell', '', '', '', '']);
  assert.equal(sheetPage.WORDS.shell, SHELL, 'the phone says what the computer says');
  assert.equal(sheetPage.WORDS.notSent, NOT_SENT);
});

test('a pending line is made, marked, dropped and capped without changing the list it came from', () => {
  const cid = '00000000-0000-4000-8000-000000000001';
  const one = sheetPage.pendingLine({ id: 'p1', key: 'o1', text: '  /compact  ', box: 'tell', seen: ['y1', 7, 'y2'], cid });
  assert.deepEqual(one, { id: 'p1', key: 'o1', text: '/compact', box: 'tell', slash: true, seen: ['y1', 'y2'], cid, files: [], state: 'sending' });
  for (const bad of ['short', '../../x', 'x'.repeat(65), 7]) assert.equal(sheetPage.pendingLine({ id: 'p1', text: 'Go.', cid: bad }).cid, '', String(bad));
  const held = deepFreeze([one]);
  const two = sheetPage.addPending(held, line({ id: 'p2' }));
  assert.deepEqual(two.map(l => l.id), ['p1', 'p2']);
  assert.deepEqual(sheetPage.markPending(two, 'p2', 'failed').map(l => l.state), ['sending', 'failed']);
  assert.deepEqual(sheetPage.markPending(two, 'p2', 'gone').map(l => l.state), ['sending', 'sending'], 'only a known state');
  assert.deepEqual(sheetPage.dropPending(two, 'p1').map(l => l.id), ['p2']);
  const many = Array.from({ length: sheetPage.PENDING_MOST + 5 }, (_, i) => line({ id: `p${i}` })).reduce((all, l) => sheetPage.addPending(all, l), []);
  assert.equal(many.length, sheetPage.PENDING_MOST);
  assert.equal(many[0].id, 'p5', 'the oldest go first');
});

test('Plain draws a pending line at once, marked while it goes, with the drop\'s slot under it and no status word', () => {
  const s = madeUpState();
  const out = page.render(deepFreeze(onlineUi(s, { pending: [line()] })));
  assert.match(out.chat, /<p class="fd-you fd-pending is-sending" data-pending="p1"><span class="fd-who">From your phone<\/span>Check the tax table\.<\/p>/);
  assert.match(out.chat, /fd-pending[^]*data-drop-slot="main"/, 'the drop jiggles under it, before the main orb is busy');
  assert.doesNotMatch(visible(out.chat), STATUS);
  const sent = page.render(deepFreeze(onlineUi(s, { pending: [line({ state: 'sent' })] }))).chat;
  assert.match(sent, /<p class="fd-you fd-pending" data-pending="p1">/, 'taken: the mark goes');
  assert.match(sent, /data-drop-slot="main"/, 'and the drop stays until its answer starts');
  const other = page.render(deepFreeze(onlineUi(s, { pending: [line({ key: 'o1' })] }))).chat;
  assert.doesNotMatch(other, /fd-pending|data-drop-slot/, 'a line for another orb is not drawn here');
});

test('a failed line keeps its words and says Not sent with a button that sends it again; the drop goes', () => {
  const out = page.render(deepFreeze(onlineUi(madeUpState(), { pending: [line({ state: 'failed' })] }))).chat;
  assert.match(out, /<div class="fd-pending is-failed" data-pending="p1"><p class="fd-you"><span class="fd-who">From your phone<\/span>Check the tax table\.<\/p>/);
  assert.match(out, /<button type="button" class="fd-retry" data-act="resend" data-pending="p1">Not sent\. Tap to try again\.<\/button>/);
  assert.doesNotMatch(out, /data-drop-slot/, 'nothing is on its way');
});

test('your own orb\'s sheet draws its pending line under its feed; an empty feed does not say Nothing to show yet above it', () => {
  const s = madeUpState({ own: [{ id: 'o1', name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'idle', at: 1 }] });
  const sheet = { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'plain' };
  const empty = page.render(deepFreeze(onlineUi(s, { sheet }))).sheet;
  assert.match(empty, /Nothing to show yet\./);
  const out = page.render(deepFreeze(onlineUi(s, { sheet, pending: [line({ key: 'o1', box: 'tell', text: 'Use the <second> column.' })] }))).sheet;
  assert.match(out, /<p class="fd-you fd-pending is-sending" data-pending="p1">Use the &lt;second&gt; column\.<\/p>/, 'escaped, with no From your phone on a sub orb');
  assert.doesNotMatch(out, /Nothing to show yet/);
  assert.match(out, /data-drop-slot="o1"/);
});

test('with no pending line every part renders exactly as before', () => {
  const s = madeUpState();
  for (const more of [{}, { tab: 'term' }, { sheet: { kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' } }, { sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates' } }]) {
    assert.deepEqual(page.render(deepFreeze(onlineUi(s, { ...more, pending: [] }))), page.render(deepFreeze(onlineUi(s, more))));
  }
});

test('the real you item from the feed replaces the pending line once, by its words, and an older one with the same words does not', () => {
  const feed = items => ({ key: 'main', items, earlier: [] });
  const old = { id: 'y1', t: 1, k: 'you', who: 'phone', text: 'Check the tax table.' };
  const pend = line({ seen: ['y1'], state: 'sent' });
  const before = onlineUi(madeUpState(), { mainFeed: feed([old]), pending: [pend] });
  assert.deepEqual(sheetPage.settlePending(before.state, before).map(l => l.id), ['p1'], 'the old item was there when it was sent');
  const now = onlineUi(madeUpState(), { mainFeed: feed([old, { id: 'y9', t: 9, k: 'you', who: 'phone', text: '  check the  TAX table. ' }]), pending: [pend, line({ id: 'p2', seen: ['y1'] })] });
  assert.deepEqual(sheetPage.settlePending(now.state, now).map(l => l.id), ['p2'], 'one new item replaces one line, the oldest');
  const cut = onlineUi(madeUpState(), { mainFeed: feed([{ id: 'y9', t: 9, k: 'you', text: `${'Match each payment to its job '.repeat(3).trim()}...` }]),
    pending: [line({ text: `${'Match each payment to its job '.repeat(12).trim()}.` })] });
  assert.deepEqual(sheetPage.settlePending(cut.state, cut), [], 'a long message the feed cut short still matches');
  const chat = onlineUi(madeUpState({ hub: { busy: false, chat: [{ id: 4, who: 'phone', text: 'Check the tax table.', at: 1, queued: false }] } }), { pending: [line()] });
  assert.deepEqual(sheetPage.settlePending(chat.state, chat), [], 'before the feed route answers, the state\'s chat is what Plain shows');
  const routed = onlineUi(madeUpState({ hub: { busy: false, chat: [{ id: 4, who: 'phone', text: 'Check the tax table.', at: 1, queued: false }] } }),
    { mainFeed: feed([]), pending: [line()] });
  assert.equal(sheetPage.settlePending(routed.state, routed).length, 1, 'once the feed answers, only what it shows counts: the chat alone never hides the line');
  const own = onlineUi(madeUpState(), { feed: { key: 'o1', items: [{ id: 'y3', t: 3, k: 'you', text: 'Go on.' }], earlier: [] }, pending: [line({ key: 'o1', text: 'Go on.' })] });
  assert.deepEqual(sheetPage.settlePending(own.state, own), [], 'an orb\'s own feed');
  assert.deepEqual(sheetPage.youIdsOf(own.state, own, 'o1'), ['y3']);
  const failed = onlineUi(madeUpState(), { mainFeed: feed([{ id: 'y5', t: 5, k: 'you', who: 'phone', text: 'Check the tax table.' }]), pending: [line({ state: 'failed' })] });
  assert.deepEqual(sheetPage.settlePending(failed.state, failed), [], 'a post that gave up after the computer took it: the real line shows, so Not sent goes');
});

test('a whole line that only starts the same is another message: only a line the feed cut short (an ellipsis) matches by its start', () => {
  const sent = `${'Match each payment to its job '.repeat(4).trim()}, then the adjuster list.`;
  const head = 'Match each payment to its job Match each payment';
  const ui = text => onlineUi(madeUpState(), { mainFeed: { key: 'main', items: [{ id: 'y9', t: 9, k: 'you', text }], earlier: [] }, pending: [line({ text: sent })] });
  for (const [text, left] of [[head, 1], [`${head}...`, 0], [`${head}\u2026`, 0], ['Match...', 1]]) {
    const u = ui(text);
    assert.equal(sheetPage.settlePending(u.state, u).length, left, JSON.stringify(text));
  }
});

test('a line the computer took goes once its real line is two minutes late, so no drop stays for one that never matches', () => {
  const at = 1000000;
  const lines = sheetPage.markPending([line(), line({ id: 'p2' }), line({ id: 'p3', state: 'failed' })], 'p1', 'sent', at);
  assert.deepEqual(lines.map(l => [l.id, l.state, l.sentAt]), [['p1', 'sent', at], ['p2', 'sending', undefined], ['p3', 'failed', undefined]]);
  const u = onlineUi(madeUpState(), { mainFeed: { key: 'main', items: [], earlier: [] }, pending: lines });
  assert.deepEqual(sheetPage.settlePending(u.state, u, at + sheetPage.SENT_KEEP_MS).map(l => l.id), ['p1', 'p2', 'p3'], 'not yet');
  assert.deepEqual(sheetPage.settlePending(u.state, u, at + sheetPage.SENT_KEEP_MS + 1).map(l => l.id), ['p2', 'p3'], 'a line on its way and one not sent stay');
  assert.deepEqual(sheetPage.settlePending(u.state, u).map(l => l.id), ['p1', 'p2', 'p3'], 'with no clock nothing expires');
});

test('the phone, the computer\'s main orb page and the server tell a slash command from a shell command the same way', () => {
  const HT = require('../web/hub-term.js');
  const suggest = require('../lib/suggest.js');
  const words = ['/compact', '  /model opus', '\t/plugin', '!ls', ' !git status', 'Use a/b.', 'Now!', '', '   ', null, 7];
  const server = words.map(suggest.commandOf);
  assert.deepEqual(words.map(sheetPage.commandOf), server);
  assert.deepEqual(words.map(HT.commandOf), server);
});

// ---------- in a page ----------

function sendKit() {
  const events = [];
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  const b = bootPage({ doc: { dispatchEvent: e => { events.push(e); return true; } }, win: { CustomEvent } });
  return { b, events };
}

async function online(b, state = madeUpState()) {
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, state);
  await flushAll(b);
  b.pending('/api/phone/orb/main/feed').forEach(c => c.answer(200, { v: 1, orb: 'main', items: [{ id: 'y1', t: 1, k: 'you', who: 'phone', text: 'Is Brady on the room scan?' }], earlier: [] }));
  await flushAll(b);
}

const says = b => b.fetches.filter(c => c.url === '/api/phone/say');
// A say post's fields without its id, which must be a short safe token (the computer types a repeat id once).
const TOKEN = /^[A-Za-z0-9_-]{8,64}$/;
const idOf = call => JSON.parse(call.init.body).id;
const bodyOf = call => { const { id, ...rest } = JSON.parse(call.init.body); assert.match(id, TOKEN); return rest; };

test('in a page: the line shows before the computer answers, the box clears, the mark goes once taken, and the feed\'s item replaces it with no duplicate', async () => {
  const { b } = sendKit();
  await online(b);
  b.say('Check the tax table.');
  assert.match(b.parts.chat.innerHTML, /fd-pending is-sending[^>]*>.*Check the tax table\./, 'drawn at once, before any answer');
  assert.match(b.parts.chat.innerHTML, /data-drop-slot="main"/);
  assert.equal(b.parts.composer.querySelector('#say-text').value, '', 'the box cleared');
  await flushAll(b);
  const sent = says(b);
  assert.equal(sent.length, 1);
  assert.deepEqual(bodyOf(sent[0]), { text: 'Check the tax table.' });
  sent[0].answer(200, { ok: true, id: 7, queued: false });
  await flushAll(b);
  assert.match(b.parts.chat.innerHTML, /<p class="fd-you fd-pending" data-pending="p1">/, 'taken: the mark goes');
  assert.equal(b.p.ui.say.said, '', 'no status words under the box');
  b.advance(sheetPage.FEED_MS);
  await flushAll(b);
  b.pending('/api/phone/orb/main/feed').forEach(c => c.answer(200, { v: 1, orb: 'main', earlier: [],
    items: [{ id: 'y1', t: 1, k: 'you', who: 'phone', text: 'Is Brady on the room scan?' }, { id: 'y8', t: 8, k: 'you', who: 'phone', text: 'Check the tax table.' }] }));
  await flushAll(b);
  assert.deepEqual(b.p.ui.pending, []);
  assert.equal(count(visible(b.parts.chat.innerHTML), 'Check the tax table.'), 1, 'the real line, once');
  assert.doesNotMatch(b.parts.chat.innerHTML, /fd-pending/);
});

test('in a page: a post that fails keeps the words with Not sent, and a tap sends the same words again', async () => {
  const { b } = sendKit();
  await online(b);
  b.say('Check the tax table.');
  await flushAll(b);
  says(b)[0].answer(409, { error: 'The main orb is waiting for a key, so answer it in its Terminal first.' });
  await flushAll(b);
  assert.deepEqual(b.p.ui.pending.map(l => [l.text, l.state]), [['Check the tax table.', 'failed']]);
  assert.match(b.parts.chat.innerHTML, /data-act="resend" data-pending="p1">Not sent\. Tap to try again\./);
  assert.equal(b.p.ui.say.error, 'The main orb is waiting for a key, so answer it in its Terminal first.', 'the computer\'s reason is said under the box');
  b.tap({ act: 'resend', pending: 'p1' });
  assert.match(b.parts.chat.innerHTML, /fd-pending is-sending/, 'on its way again at once');
  await flushAll(b);
  const again = says(b).filter(c => !c.settled);
  assert.equal(again.length, 1);
  assert.deepEqual(bodyOf(again[0]), { text: 'Check the tax table.' });
  assert.equal(idOf(again[0]), idOf(says(b)[0]), 'Try again sends the id it went with, so the computer types it once');
  again[0].answer(200, { ok: true, id: 8, queued: false });
  await flushAll(b);
  assert.deepEqual(b.p.ui.pending.map(l => l.state), ['sent']);
  assert.equal(b.p.ui.say.error, '');
  b.tap({ act: 'resend', pending: 'p1' });
  b.tap({ act: 'resend', pending: 'nope' });
  await flushAll(b);
  assert.equal(says(b).length, 2, 'only a failed line is sent again');
});

test('in a page: the computer unreachable fails the line, which stays; two quick messages go in the order sent, one at a time', async () => {
  const { b } = sendKit();
  await online(b);
  b.say('First.');
  b.say('Second.');
  await flushAll(b);
  assert.equal(says(b).length, 1, 'the second waits for the first');
  assert.equal(b.p.ui.pending.length, 2, 'both show at once');
  b.advance(phoneView.FETCH_LIMIT_MS);
  await flushAll(b);
  assert.equal(says(b).length, 2, 'the first gave up at the page\'s limit; then the second went');
  assert.deepEqual(bodyOf(says(b)[1]), { text: 'Second.' });
  assert.notEqual(idOf(says(b)[1]), idOf(says(b)[0]), 'each message has its own id');
  says(b)[1].answer(200, { ok: true, id: 9, queued: false });
  await flushAll(b);
  assert.deepEqual(b.p.ui.pending.map(l => [l.text, l.state]), [['First.', 'failed'], ['Second.', 'sent']]);
  assert.equal(b.p.ui.say.error, '', 'a fault with no reason says only Not sent on its line');
});

test('in a page: a phone no longer paired keeps the words on a failed line and turns to pairing', async () => {
  const { b } = sendKit();
  await online(b);
  b.say('Check the tax table.');
  await flushAll(b);
  says(b)[0].answer(401, { error: 'Pair this device first: make a code in Covort on the computer and type it here.' });
  await flushAll(b);
  assert.equal(b.p.ui.mode, 'pair');
  assert.deepEqual(b.p.ui.pending.map(l => [l.text, l.state]), [['Check the tax table.', 'failed']]);
});

test('in a page: a slash command that goes in while another orb shows leaves that view alone', async () => {
  const { b, events } = sendKit();
  await online(b);
  b.say('/compact');
  b.tap({ act: 'orb', orb: '0' });
  await flushAll(b);
  says(b)[0].answer(200, { ok: true, id: 11, queued: false });
  await flushAll(b);
  assert.deepEqual([b.p.ui.tab, b.p.ui.sheet.tab, b.p.ui.pending, events], ['plain', 'plain', [], []], 'Estimates still shows Plain; no event');
});

test('in a page: a shell command is refused before anything goes, and its words stay in the box', async () => {
  const { b } = sendKit();
  await online(b);
  b.say('!git status');
  await flushAll(b);
  assert.equal(says(b).length, 0);
  assert.deepEqual(b.p.ui.pending, []);
  assert.equal(b.p.ui.say.error, SHELL);
  assert.equal(b.parts.composer.querySelector('#say-text').value, '!git status');
});

test('in a page: a slash command from the home runs, its line goes, and the home switches to Terminal with an event the terminal can hear', async () => {
  const { b, events } = sendKit();
  await online(b);
  b.say('/compact');
  assert.match(b.parts.chat.innerHTML, /fd-pending is-sending[^>]*>.*\/compact/);
  await flushAll(b);
  assert.deepEqual(bodyOf(says(b)[0]), { text: '/compact' });
  says(b)[0].answer(200, { ok: true, id: 10, queued: false });
  await flushAll(b);
  assert.deepEqual(b.p.ui.pending, [], 'its answer is in the terminal, so Plain keeps no line for it');
  assert.equal(b.p.ui.tab, 'term');
  assert.match(b.parts.chat.innerHTML, /data-tab="term" aria-selected="true"/);
  assert.deepEqual(events.map(e => [e.type, e.detail]), [[page.SLASH_EVENT, { orb: 'main' }]]);
});

test('in a page: a slash command from your own orb\'s sheet switches that sheet to Terminal; one that fails stays in Plain', async () => {
  const { b, events } = sendKit();
  await online(b);
  b.tap({ act: 'orb', orb: '0' });
  await flushAll(b);
  b.tell('o1', '/model');
  await flushAll(b);
  assert.deepEqual(bodyOf(says(b)[0]), { text: '/model', to: 'o1' });
  says(b)[0].answer(500, { error: 'That did not work on the computer. Try again in a moment.' });
  await flushAll(b);
  assert.deepEqual([b.p.ui.sheet.tab, b.p.ui.pending.map(l => l.state)], ['plain', ['failed']]);
  assert.match(b.parts.sheet.innerHTML, /Not sent\. Tap to try again\./);
  b.tap({ act: 'resend', pending: 'p1' });
  await flushAll(b);
  says(b)[1].answer(200, { ok: true, queued: false });
  await flushAll(b);
  assert.deepEqual([b.p.ui.sheet.tab, b.p.ui.tab, b.p.ui.pending], ['term', 'term', []]);
  assert.deepEqual(events.map(e => e.detail), [{ orb: 'o1' }]);
});

test('in a page: a message to a sheet that waits for its orb says so; plain words sent from a sheet keep no status word', async () => {
  const { b } = sendKit();
  await online(b);
  b.tap({ act: 'main' });
  b.tell('main', 'Check the tax table.');
  await flushAll(b);
  says(b)[0].answer(200, { ok: true, id: 3, queued: true });
  await flushAll(b);
  assert.deepEqual(b.p.ui.tell, { orb: 'main', busy: false, error: '', said: 'Goes in as soon as the main orb has started.' });
  assert.match(b.parts.sheet.innerHTML, /fd-pending[^>]*>.*Check the tax table\./);
  b.tell('main', 'And the summary.');
  await flushAll(b);
  says(b)[1].answer(200, { ok: true, id: 4, queued: false });
  await flushAll(b);
  assert.equal(b.p.ui.tell.said, '', 'the line itself shows it went');
});

test('in a page: while keys are typed in the terminal\'s text box, its part is not written over; it is once the box lets go', async () => {
  const { b } = sendKit();
  await online(b);
  const xtermBox = { matches: sel => sel.split(',').map(x => x.trim()).includes('textarea') };
  b.parts.chat.contains = node => node === xtermBox;
  b.doc.activeElement = xtermBox;
  const before = b.parts.chat.innerHTML;
  b.say('Check the tax table.');
  assert.equal(b.parts.chat.innerHTML, before, 'the terminal stays where the keys go');
  assert.equal(b.p.deferred, true);
  b.doc.activeElement = null;
  b.p.app.fire('focusout', {});
  b.advance(0);
  assert.match(b.parts.chat.innerHTML, /fd-pending/, 'drawn once the box let go');
});

test('the feed\'s pending styles mark a line on its way by its look, and give Try again a full-size tap target', () => {
  assert.match(feedPage.STYLE, /\.fd-pending\.is-sending\{opacity:\.?\d+\}/);
  assert.match(feedPage.STYLE, /\.fd-retry\{[^}]*min-height:44px/);
  assert.match(feedPage.STYLE, /\.fd-retry:focus-visible\{outline:2px solid #c2efd0/);
});
