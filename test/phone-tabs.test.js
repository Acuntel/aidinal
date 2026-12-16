'use strict';
// The phone page (web/phone.js) with the main orb's Plain and Terminal (MT.md MO7, and MO5's phone words): the main
// orb's row leads its chat and opens its sheet; a sheet opens on the tab used last; Plain asks the feed route and
// Terminal opens the terminal stream, read-only, and each stops when the sheet closes or the tab changes; a message
// from the main orb's sheet says it goes in as soon as the main orb has started when Claude Code has not; nothing says
// it waits for its turn. Pure render under Node, then the page in a made-up browser; every word here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/phone.js');
const { madeUpState, onlineUi, deepFreeze } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const all = out => Object.values(out).join('\n');

test('the main orb\'s row leads its chat and opens its Plain and Terminal; with no main orb there is none', () => {
  const out = page.render(deepFreeze(onlineUi(madeUpState())));
  assert.match(out.chat, /^<section class="chat" aria-label="The main orb"><button type="button" class="main-open" data-act="main" aria-label="Open the main orb's Plain and Terminal">/);
  assert.match(out.chat, /<span class="main-name">Main orb<\/span><span class="main-go">Plain and Terminal/);
  assert.match(out.chat, /<div aria-live="polite"><p class="msg you">You: Is Brady on the room scan\?/, 'the messages are still read out as they come');
  const none = page.render(deepFreeze(onlineUi(madeUpState({ hub: null })))).chat;
  assert.doesNotMatch(none, /main-open/);
  assert.match(none, /The main orb is not running\./);
});

test('MO5\'s words: a message before Claude Code started goes in as soon as it has, and a busy main orb is working', () => {
  const s = madeUpState({ hub: { busy: true, chat: [{ id: 1, who: 'phone', text: 'Check the tax table.', at: 1, queued: true }] } });
  const out = page.render(deepFreeze(onlineUi(s)));
  assert.match(out.chat, /You: Check the tax table\. <small class="queued">Goes in as soon as the main orb has started\.<\/small>/);
  assert.match(out.chat, /The main orb is working\./);
  assert.doesNotMatch(all(out), /waits? for its turn|waiting for its turn/i);
  assert.doesNotMatch(JSON.stringify(page.WORDS), /waits? for its turn|waiting for its turn/i);
});

test('your own orb\'s sheet and the main orb\'s draw their tabs through the page; a teammate\'s has none', () => {
  const s = madeUpState();
  const own = page.render(deepFreeze(onlineUi(s, { sheet: { kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', tab: 'term' } }))).sheet;
  assert.match(own, /role="tablist"/);
  assert.match(own, /<div class="term-slot" data-term="o1"><\/div>/);
  const main = page.render(deepFreeze(onlineUi(s, { sheet: { kind: 'main', id: 'main', title: 'Main orb' } }))).sheet;
  assert.match(main, /<div class="sheet is-main"/);
  assert.match(main, /data-act="tell" data-orb="main"/);
  const theirs = page.render(deepFreeze(onlineUi(s, { sheet: { kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report', tab: 'term' } }))).sheet;
  assert.doesNotMatch(theirs, /role="tablist"|term-slot/);
});

// A document that makes elements, and xterm already on the window, so the Terminal tab can open in the made-up browser.
function termKit() {
  const made = [];
  const element = tag => {
    const el = { tagName: tag.toUpperCase(), children: [], attrs: {}, dataset: {}, hidden: false, textContent: '', clientWidth: 0, parentNode: null };
    el.append = (...kids) => kids.forEach(k => { k.parentNode = el; el.children.push(k); });
    el.remove = () => { el.parentNode = null; };
    el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
    el.classList = { toggle() {} };
    el.querySelector = () => null;
    made.push(el);
    return el;
  };
  const terms = [];
  class Terminal {
    constructor(o) { this.opts = o; this.options = {}; terms.push(this); }
    open() {} write() {} reset() {} resize() {} dispose() { this.disposed = true; }
  }
  return { doc: { createElement: element, head: element('head') }, win: { Terminal, getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0' }) }, terms };
}

const flushAll = async b => { for (let i = 0; i < 3; i++) await b.flush(); };

test('in a page: the main orb\'s sheet asks its feed on Plain, opens its terminal on Terminal, and stops both when it closes', async () => {
  const kit = termKit();
  const b = bootPage({ doc: kit.doc, win: kit.win });
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
  b.tap({ act: 'main' });
  await flushAll(b);
  assert.deepEqual(b.p.ui.sheet, { kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' });
  const feed = b.pending('/api/phone/orb/main/feed');
  assert.equal(feed.length, 1, 'Plain asks the main orb\'s feed');
  feed[0].answer(200, { v: 1, orb: 'main', items: [{ id: 'e1', t: 2, k: 'end', dot: 'ok', text: 'Tax now rounds half up.', meta: '' }],
    earlier: [{ who: 'you', text: 'What changed this morning?' }] });
  await flushAll(b);
  assert.match(b.parts.sheet.innerHTML, /What changed this morning\?/);
  assert.match(b.parts.sheet.innerHTML, /Tax now rounds half up\./);
  b.tap({ act: 'tab', tab: 'term' });
  await flushAll(b);
  assert.equal(b.p.ui.sheet.tab, 'term');
  assert.deepEqual(b.streams.filter(s => s.url.includes('/orb/')).map(s => s.url), ['/api/phone/orb/main/term'], 'Terminal opens the main orb\'s stream');
  assert.equal(kit.terms[0].opts.disableStdin, true);
  b.advance(10000);
  await flushAll(b);
  assert.equal(b.pending('/api/phone/orb/main/feed').length, 0, 'on Terminal the feed is not asked again');
  b.tap({ act: 'close' });
  await flushAll(b);
  const term = b.streams.find(s => s.url === '/api/phone/orb/main/term');
  assert.equal(term.closed, true, 'the terminal stream closes with the sheet');
  assert.equal(kit.terms[0].disposed, true);
  b.tap({ act: 'orb', orb: '0' });
  await flushAll(b);
  assert.equal(b.p.ui.sheet.tab, 'term', 'the next sheet opens on the tab used last');
  assert.deepEqual(b.streams.filter(s => s.url.includes('/orb/')).map(s => s.url).slice(-1), ['/api/phone/orb/o1/term']);
});

test('in a page: a message from the main orb\'s sheet before Claude Code started says it goes in as soon as it has', async () => {
  const b = bootPage();
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
  b.tap({ act: 'main' });
  b.tell('main', 'Check the tax table.');
  await flushAll(b);
  const sent = b.fetches.find(c => c.url === '/api/phone/say');
  assert.deepEqual(JSON.parse(sent.init.body), { text: 'Check the tax table.', to: 'main' });
  sent.answer(200, { ok: true, id: 3, queued: true });
  await flushAll(b);
  assert.deepEqual(b.p.ui.tell, { orb: 'main', busy: false, error: '', said: 'Goes in as soon as the main orb has started.' });
  b.tell('main', 'And the summary.');
  await flushAll(b);
  b.fetches.filter(c => c.url === '/api/phone/say' && !c.settled)[0].answer(200, { ok: true, id: 4, queued: false });
  await flushAll(b);
  assert.equal(b.p.ui.tell.said, 'Sent to the main orb.');
  b.tell('main', 'One more.');
  await flushAll(b);
  b.fetches.filter(c => c.url === '/api/phone/say' && !c.settled)[0].answer(200, { ok: true, id: 5, queued: true, refused: 'The start check found a problem, so no orb starts.' });
  await flushAll(b);
  assert.equal(b.p.ui.tell.said, 'The start check found a problem, so no orb starts. Your message goes in once the main orb starts.', 'a start that was refused is said, never "it waits"');
});
