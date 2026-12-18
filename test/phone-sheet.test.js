'use strict';
// The phone's sheets (web/phone-sheet.js): your own orb and the main orb open with two tabs, Plain and Terminal, as one
// segmented control; Plain is the computer's Plain feed from the feed route (the state's newest part until it answers),
// the main orb's with its Earlier messages first; Terminal is a slot for the live terminal (web/phone-term.js); the
// message box sits under either. A teammate's orb shows Plain only, from its public view, with no box. The feed loader
// asks the route for the open sheet's feed, again every 3 s while it stays open, with the ETag it got. Pure render under
// Node, the loader on a made-up window; every orb, word and answer here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const sheet = require('../web/phone-sheet.js');
const FEED = require('../tools/render/feed-sample');

const sats = () => ({ agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } });
const OWN = { id: 'pc1_estimates', name: 'Estimates: room quantities', own: true, owner: 'sam', ownerName: 'Sam', model: { id: 'fable', name: 'Fable' }, glass: '#2563eb',
  state: 'working', sats: sats(), done: [], options: [], feed: [{ id: 'y1', t: 1, k: 'you', text: 'From the state' }] };
const THEIRS = { id: 'bradypc1_scan', name: 'Room scan', own: false, owner: 'brady', ownerName: 'Brady', color: '#e3a6ff', model: { id: 'opus', name: 'Opus' },
  state: 'working', doing: 'Changing how walls snap', step: { n: 2, of: 6 }, sats: sats(), done: ['Read the scan files'], options: [] };
const state = (over = {}) => ({ v: 1, busy: false, main: { running: true, say: '' }, chat: [], orbs: [OWN, THEIRS], ...over });
const glassOf = o => o.glass || '#64748B';
const draw = (sh, ui = {}, s = state(), live = true) => sheet.sheetHtml(s, { sheet: sh, ...ui }, live, glassOf);

test('the main orb waiting for a key or a choice says its Terminal answers it, and a sign-in the computer, in place of its box', () => {
  const sh = { kind: 'main', id: 'main', title: 'Main orb' };
  const keys = draw(sh, {}, state({ main: { running: true, say: '', waiting: 'keys' } }));
  assert.match(keys, /<p class="line-note">The main orb is waiting for a key, so answer it in its Terminal\.<\/p>/);
  assert.doesNotMatch(keys, /data-act="tell"/, 'no box to send into a dialog it cannot answer');
  assert.match(keys, /role="tablist"/, 'Plain and Terminal still show');
  assert.match(draw(sh, {}, state({ main: { running: true, say: '', waiting: 'picker' } })), /The main orb is waiting for a choice in a menu, so pick it in its Terminal\./);
  assert.match(draw(sh, {}, state({ main: { running: true, say: '', waiting: 'auth' } })), /The main orb needs you to sign in again on the computer\./);
  assert.match(draw(sh, {}, state({ main: { running: true, say: '', waiting: 'question' } })), /data-act="tell" data-orb="main"/, 'a question in words is answered from the box');
  for (const w of [sheet.WORDS.mainKeys, sheet.WORDS.mainPick, sheet.WORDS.mainAuth]) assert.doesNotMatch(w, /waits for its turn|waiting for its turn|!/);
});

test('your own orb opens on Plain with both tabs, the state\'s feed until the route answers, and its message box', () => {
  const html = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name });
  assert.match(html, /<div class="tabs" role="tablist" aria-label="Show" style="--at:0">/);
  assert.match(html, /role="tab" id="sheet-tab-plain"[^>]*aria-selected="true"[^>]*>Plain<\/button>/);
  assert.match(html, /role="tab" id="sheet-tab-term"[^>]*aria-selected="false"[^>]*>Terminal<\/button>/);
  assert.match(html, /<div class="plain" id="sheet-panel" role="tabpanel" aria-labelledby="sheet-tab-plain" tabindex="0">/);
  assert.match(html, /From the state/);
  assert.match(html, /<form class="composer" data-act="tell" data-orb="pc1_estimates">/);
  assert.match(html, /<p class="sheet-meta"><i class="glass-dot" style="--glass:#2563eb" aria-hidden="true"><\/i>Fable<\/p>/);
  const routed = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name }, { feed: { key: OWN.id, items: FEED.HISTORY, earlier: [] } });
  assert.match(routed, /Wire quantities to the room size/);
  assert.doesNotMatch(routed, /From the state/, 'the route\'s whole feed replaces the newest part');
  const other = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name }, { feed: { key: 'main', items: FEED.HISTORY, earlier: [] } });
  assert.match(other, /From the state/, 'a feed for another sheet is not drawn here');
});

test('the Terminal tab is a slot for the live terminal, under the same tabs and over the same message box', () => {
  const html = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name, tab: 'term' });
  assert.match(html, /style="--at:1"/);
  assert.match(html, /id="sheet-tab-term"[^>]*aria-selected="true"/);
  assert.match(html, /<div class="term-panel" id="sheet-panel" role="tabpanel" aria-labelledby="sheet-tab-term"><div class="term-slot" data-term="pc1_estimates"><\/div><\/div>/);
  assert.doesNotMatch(html, /class="plain"/);
  assert.match(html, /data-act="tell" data-orb="pc1_estimates"/);
});

test('a teammate\'s orb shows Plain only, from its public view, with no tabs, no terminal and no box', () => {
  const html = draw({ kind: 'orb', id: THEIRS.id, owner: 'brady', title: THEIRS.name, tab: 'term' });
  assert.doesNotMatch(html, /role="tablist"|term-slot|data-act="tell"|tell-bar/);
  assert.match(html, /Changing how walls snap/);
  assert.match(html, /2 of 6/);
  assert.match(html, /<span class="owner" style="--who:#e3a6ff">Brady<\/span>Opus/);
  assert.match(html, /<span class="drop-slot" data-drop-slot="bradypc1_scan" data-color="#64748B" role="img" aria-label="It is working\."><\/span>/, 'working, its drop jiggles too');
});

test('your own orb at work has the drop of its own glass at the foot of Plain, beside the step it is on; a finished turn has none', () => {
  const html = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name }, { feed: { key: OWN.id, items: FEED.HISTORY, earlier: [] } });
  assert.match(html, new RegExp(`<div class="fd-now"><span class="drop-slot" data-drop-slot="pc1_estimates" data-color="#2563eb" role="img" aria-label="It is working\\."></span><span class="fd-doing">${FEED.NOW_WORDS}</span></div><div class="jump-bar">`));
  assert.equal(html.split(FEED.NOW_WORDS).length - 1, 1, 'the step the drop stands for is drawn once, beside it');
  assert.doesNotMatch(html.replace(/\saria-label="[^"]*"/g, ''), /It is working|It is done|Working\./);
  const idle = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name }, { feed: { key: OWN.id, items: FEED.HISTORY, earlier: [] } },
    state({ orbs: [{ ...OWN, state: 'done' }, THEIRS] }));
  assert.doesNotMatch(idle, /drop-slot/);
  assert.doesNotMatch(draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name, tab: 'term' }), /drop-slot/, 'Terminal has no drop');
});

test('tabsHtml and the panels take a scope, so the home\'s tabs never answer for a sheet\'s', () => {
  const home = sheet.tabsHtml('term', 'home', 'main-tab');
  assert.match(home, /id="home-tab-plain" class="tab" data-act="main-tab" data-tab="plain" aria-selected="false" aria-controls="home-panel" tabindex="-1"/);
  assert.match(sheet.tabsHtml('plain'), /id="sheet-tab-plain" class="tab" data-act="tab"/);
  assert.equal(sheet.termHtml('main', 'home', 'main-panel'), '<div class="term-panel main-panel" id="home-panel" role="tabpanel" aria-labelledby="home-tab-term"><div class="term-slot" data-term="main"></div></div>');
  assert.deepEqual(sheet.chatItems([{ id: 1, who: 'you', phone: true, text: 'Hi' }, { id: 2, who: 'main', text: 'Hello.' }, { id: 3, who: 'main', text: '' }, 'junk']),
    [{ id: 'c1', t: 0, k: 'you', who: 'phone', text: 'Hi' }, { id: 'c2', t: 1, k: 'end', dot: 'ok', text: 'Hello.', meta: '' }]);
});

test('the main orb\'s sheet: its orange ring, both tabs, Earlier before its feed, whole answers, and its own box', () => {
  const feed = { key: 'main', items: [{ id: 'y1', t: 1, k: 'you', text: 'What changed?' }, { id: 'e1', t: 2, k: 'end', dot: 'ok', text: 'Tax moved.\n\nIt rounds half up.', meta: '' }],
    earlier: [{ who: 'you', text: 'Is Brady on the scan?' }, { who: 'main', text: 'Yes. He is on step 2 of 6.' }] };
  const html = draw({ kind: 'main', id: 'main', title: 'Main orb' }, { feed });
  assert.match(html, /<div class="sheet is-main"/);
  assert.match(html, /<h2 id="sheet-h"><i class="main-ring" aria-hidden="true"><\/i>Main orb<\/h2>/);
  assert.match(html, /role="tablist"/);
  assert.ok(html.indexOf('Earlier') < html.indexOf('What changed?'), 'Earlier comes first');
  assert.match(html, /<section class="fd-earlier" aria-label="Earlier">/, 'Earlier drawn as the main orb\'s own page draws it');
  assert.match(html, /<p class="fd-you"[^>]*>Is Brady on the scan\?<\/p>/);
  assert.match(html, /<p class="fd-sum fd-whole">Tax moved\.\n\nIt rounds half up\.<\/p>/, 'its answers whole, line breaks kept');
  const fromPhone = draw({ kind: 'main', id: 'main', title: 'Main orb' }, { feed: { key: 'main', items: [{ id: 'y2', t: 1, k: 'you', who: 'phone', text: 'Sent from here.' }], earlier: [] } });
  assert.match(fromPhone, /<span class="fd-who">From your phone<\/span>Sent from here\./, 'a message from the phone says so');
  const own = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name }, { feed: { key: OWN.id, items: [{ id: 'e1', t: 2, k: 'end', dot: 'ok', text: 'Done.', meta: '' }], earlier: [] } });
  assert.doesNotMatch(own, /fd-whole|fd-earlier/, 'an orb\'s own sheet keeps its summaries');
  assert.match(html, /<form class="composer" data-act="tell" data-orb="main">/);
  assert.match(html, /placeholder="Message the main orb"/);
  const busy = draw({ kind: 'main', id: 'main', title: 'Main orb' }, { feed: { key: 'main', items: [{ id: 'y3', t: 5, k: 'you', text: 'Check the scan.' },
    { id: 's3', t: 6, k: 'step', dot: 'run', text: 'Looking at the orbs' }], earlier: [] } }, state({ busy: true }));
  assert.match(busy, /<div class="fd-now"><span class="drop-slot" data-drop-slot="main" data-color="#ff8a1f" role="img" aria-label="The main orb is working\."><\/span><span class="fd-doing">Looking at the orbs<\/span><\/div><div class="jump-bar">/,
    'working, the drop sits at the foot of its Plain, beside the step it is on');
  assert.doesNotMatch(busy.replace(/\saria-label="[^"]*"/g, ''), /is working|Working\./, 'and no word says so');
  const stopped = draw({ kind: 'main', id: 'main', title: 'Main orb' }, {}, state({ main: { running: false, say: 'The main orb is not running.' } }));
  assert.match(stopped, /The main orb is not running\./);
  assert.doesNotMatch(stopped, /role="tablist"|data-act="tell"/);
  const sent = draw({ kind: 'main', id: 'main', title: 'Main orb' }, { tell: { orb: 'main', busy: false, error: '', said: sheet.WORDS.queued } });
  assert.match(sent, /role="status">Goes in as soon as the main orb has started\./);
});

test('a sheet for an orb that closed says so; a mock is its sandboxed page; nothing open draws nothing', () => {
  assert.match(draw({ kind: 'orb', id: 'pc1_gone', owner: 'sam', title: 'Gone' }), /This orb is not open any more\./);
  assert.match(draw({ kind: 'mock', id: 'l2', title: 'Calendar' }), /<iframe class="mock" sandbox="allow-scripts" referrerpolicy="no-referrer" title="Calendar" src="\/api\/phone\/mock\/l2">/);
  assert.equal(sheet.sheetHtml(state(), {}, true, glassOf), '');
  const offline = draw({ kind: 'orb', id: OWN.id, owner: 'sam', title: OWN.name }, {}, state(), false);
  assert.match(offline, /maxlength="2000" disabled>/);
});

test('every word is escaped and none says it waits for its turn', () => {
  const html = draw({ kind: 'main', id: 'main', title: 'Main orb' }, { feed: { key: 'main', items: [{ id: 'y1', t: 1, k: 'you', text: '<b>bold</b>' }], earlier: [{ who: 'main', text: '<img src=x>' }] } });
  assert.doesNotMatch(html, /<b>bold|<img/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(JSON.stringify(sheet.WORDS), /waits? for its turn|waiting for its turn/i);
});

test('viewOf names what a sheet shows: the main orb, your orb, a teammate\'s, a mock, or one that closed, and its tab', () => {
  const s = state();
  assert.deepEqual(sheet.viewOf(s, { kind: 'main', id: 'main', tab: 'term' }), { kind: 'main', key: 'main', tab: 'term' });
  assert.deepEqual(sheet.viewOf(s, { kind: 'orb', id: OWN.id, owner: 'sam' }), { kind: 'own', key: OWN.id, tab: 'plain' });
  assert.deepEqual(sheet.viewOf(s, { kind: 'orb', id: THEIRS.id, owner: 'brady', tab: 'term' }), { kind: 'theirs', key: THEIRS.id, tab: 'plain' });
  assert.deepEqual(sheet.viewOf(s, { kind: 'orb', id: 'pc1_gone', owner: 'sam' }), { kind: 'gone', key: '', tab: 'plain' });
  assert.deepEqual(sheet.viewOf(s, { kind: 'mock', id: 'l2' }), { kind: 'mock', key: '', tab: 'plain' });
  assert.deepEqual(sheet.viewOf(s, null), { kind: 'none', key: '', tab: 'plain' });
  assert.deepEqual(sheet.viewOf(state({ main: { running: false, say: '' } }), { kind: 'main', id: 'main', tab: 'term' }), { kind: 'gone', key: '', tab: 'plain' });
  assert.equal(sheet.feedUrl('main'), '/api/phone/orb/main/feed');
  assert.equal(sheet.feedUrl('pc1 x'), '/api/phone/orb/pc1%20x/feed');
});

// ---------- the feed loader, on a made-up window ----------

function fakeWin() {
  const calls = [], timers = new Map();
  let next = 1;
  const doc = { hidden: false };
  const win = {
    document: doc, AbortController,
    setTimeout: (fn, ms) => { const id = next++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => { timers.delete(id); },
    fetch: (url, init) => new Promise(resolve => { calls.push({ url, init, answer: (status, json, etag) => resolve({ status, headers: { get: n => (n === 'etag' ? etag || null : null) }, json: () => Promise.resolve(json) }) }); }),
  };
  const tick = () => { const due = [...timers.values()]; timers.clear(); due.forEach(t => t.fn()); };
  return { win, doc, calls, timers, tick };
}
const settle = () => new Promise(r => setImmediate(r));

test('the loader asks the route for the open sheet\'s feed, then every 3 s with its ETag, and stops when the sheet does', async () => {
  const w = fakeWin(), got = [];
  let paired = 0;
  const loader = sheet.createFeedLoader({ win: w.win, onFeed: f => got.push(f), onPair: () => { paired += 1; } });
  loader.follow('pc1_estimates');
  loader.refresh();
  assert.equal(w.calls.length, 1, 'a refresh while a look is on its way asks nothing more');
  assert.equal(w.calls[0].url, '/api/phone/orb/pc1_estimates/feed');
  assert.equal(w.calls[0].init.credentials, 'same-origin');
  w.calls[0].answer(200, { v: 1, orb: 'pc1_estimates', items: [{ id: 'y1', t: 1, k: 'you', text: 'Hello' }], earlier: [] }, '"aaaa"');
  await settle();
  assert.deepEqual(got, [{ key: 'pc1_estimates', items: [{ id: 'y1', t: 1, k: 'you', text: 'Hello' }], earlier: [] }]);
  assert.equal([...w.timers.values()][0].ms, sheet.FEED_MS);
  w.tick();
  assert.equal(w.calls[1].init.headers['if-none-match'], '"aaaa"');
  w.calls[1].answer(304);
  await settle();
  assert.equal(got.length, 1, 'unchanged, nothing is drawn again');
  loader.follow('pc1_estimates');
  assert.equal(w.calls.length, 2, 'following the same sheet asks nothing more');
  loader.follow('main');
  w.calls[2].answer(401);
  await settle();
  assert.equal(paired, 1, 'an unpaired phone goes to pairing');
  loader.follow('');
  assert.equal(w.timers.size, 0, 'no sheet, no looks');
});

test('an answer for a sheet no longer open is dropped, a hidden page does not look again, and refresh looks at once', async () => {
  const w = fakeWin(), got = [];
  const loader = sheet.createFeedLoader({ win: w.win, onFeed: f => got.push(f), onPair: () => {} });
  loader.follow('a1');
  loader.follow('b2');
  w.calls[0].answer(200, { v: 1, items: [{ id: 'x', t: 1, k: 'you', text: 'old' }], earlier: [] }, '"1"');
  await settle();
  assert.deepEqual(got, [], 'the first sheet\'s answer came late');
  w.doc.hidden = true;
  w.calls[1].answer(200, { v: 1, items: [], earlier: [] }, '"2"');
  await settle();
  assert.equal(got.length, 1);
  assert.equal(w.timers.size, 0, 'a hidden page waits until it is seen');
  w.doc.hidden = false;
  loader.refresh();
  assert.equal(w.calls.length, 3);
  w.calls[2].answer(500, { error: 'no' });
  await settle();
  assert.equal(got.length, 1, 'a fault draws nothing new');
  assert.equal(w.timers.size, 1, 'and it looks again later');
  loader.follow('');
  loader.refresh();
  assert.equal(w.calls.length, 3, 'with no sheet, refresh asks nothing');
  assert.throws(() => sheet.createFeedLoader({}), /needs a window/);
});
