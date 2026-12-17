'use strict';
// The phone page (web/phone.js) with the main orb's Plain and Terminal (MT.md MO7, and MO5's phone words): the main
// orb's row leads its chat and opens its sheet; a sheet opens on the tab used last; Plain asks the feed route and
// Terminal opens the terminal stream, which takes keys, and each stops when the sheet closes or the tab changes; a message
// from the main orb's sheet says it goes in as soon as the main orb has started when Claude Code has not; nothing says
// it waits for its turn. Pure render under Node, then the page in a made-up browser; every word here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/phone.js');
const { madeUpState, onlineUi, deepFreeze } = require('./fixtures/phone/stand-ins');
const { bootPage } = require('./fixtures/phone/fake-page');

const all = out => Object.values(out).join('\n');

const visible = html => html.replace(/\saria-label="[^"]*"/g, '');   // screen-reader labels may still say the state

test('the home leads the main orb with Plain and Terminal right there, on the tab used last; with no main orb there is none', () => {
  const out = page.render(deepFreeze(onlineUi(madeUpState())));
  assert.match(out.chat, /^<section class="chat main-card" aria-label="The main orb"><button type="button" class="main-open" data-act="main"/);
  assert.match(out.chat, /role="tablist"[^>]*><button type="button" role="tab" id="home-tab-plain" class="tab" data-act="main-tab" data-tab="plain" aria-selected="true"/);
  assert.match(out.chat, /Is Brady on the room scan\?/, 'Plain shows what was said');
  assert.match(page.render(deepFreeze(onlineUi(madeUpState(), { tab: 'term' }))).chat, /<div class="term-slot" data-term="main"><\/div>/);
  const none = page.render(deepFreeze(onlineUi(madeUpState({ hub: null })))).chat;
  assert.doesNotMatch(none, /main-open|role="tablist"/);
  assert.match(none, /The main orb is not running\./);
});

test('MO5\'s words: a message before Claude Code started goes in as soon as it has; a busy main orb shows its drop, and no word says it works', () => {
  const s = madeUpState({ hub: { busy: true, chat: [{ id: 1, who: 'phone', text: 'Check the tax table.', at: 1, queued: true }] } });
  const out = page.render(deepFreeze(onlineUi(s)));
  assert.match(out.chat, /Check the tax table\./);
  assert.match(out.chat, /<p class="main-note" role="status">Goes in as soon as the main orb has started\.<\/p>/);
  assert.match(out.chat, /data-drop-slot="main"/);
  assert.doesNotMatch(visible(all(out)), /is working|It is done|Working\.|Finished/);
  assert.doesNotMatch(all(out), /waits? for its turn|waiting for its turn/i);
  assert.doesNotMatch(JSON.stringify(page.WORDS), /waits? for its turn|waiting for its turn/i);
});

test('the main orb waiting for a key says its Terminal answers it, in place of the home\'s box, and a refused start is said under it', () => {
  const s = madeUpState({ hub: { busy: false, chat: [], waiting: 'keys' } });
  const out = page.render(deepFreeze(onlineUi(s)));
  assert.match(out.composer, /The main orb is waiting for a key, so answer it in its Terminal\./);
  assert.doesNotMatch(out.composer, /id="say-text"/);
  const said = page.render(deepFreeze(onlineUi(madeUpState(), { say: { error: '', busy: false, said: 'It did not start. Your message goes in once the main orb starts.' } }))).composer;
  assert.match(said, /<p class="say-error muted" role="status">It did not start\. Your message goes in once the main orb starts\.<\/p>/);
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
    el.addEventListener = () => {};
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

const orbStreams = b => b.streams.filter(s => s.url.includes('/orb/'));

test('in a page: the main orb\'s sheet asks its feed on Plain, opens its terminal on Terminal, and stops both when it closes', async () => {
  const kit = termKit();
  const b = bootPage({ doc: kit.doc, win: kit.win });
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
  const feed = b.pending('/api/phone/orb/main/feed');
  assert.equal(feed.length, 1, 'the home\'s Plain asks the main orb\'s feed at once');
  b.tap({ act: 'main' });
  await flushAll(b);
  assert.deepEqual(b.p.ui.sheet, { kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' });
  assert.equal(b.pending('/api/phone/orb/main/feed').length, 1, 'the sheet\'s Plain shares that look');
  feed[0].answer(200, { v: 1, orb: 'main', items: [{ id: 'e1', t: 2, k: 'end', dot: 'ok', text: 'Tax now rounds half up.', meta: '' }],
    earlier: [{ who: 'you', text: 'What changed this morning?' }] });
  await flushAll(b);
  assert.match(b.parts.sheet.innerHTML, /What changed this morning\?/);
  assert.match(b.parts.sheet.innerHTML, /Tax now rounds half up\./);
  assert.match(b.parts.chat.innerHTML, /Tax now rounds half up\./, 'and the home under it has it too');
  b.tap({ act: 'tab', tab: 'term' });
  await flushAll(b);
  assert.equal(b.p.ui.sheet.tab, 'term');
  assert.deepEqual(orbStreams(b).map(s => s.url), ['/api/phone/orb/main/term'], 'Terminal opens the main orb\'s stream');
  assert.equal(kit.terms[0].opts.disableStdin, undefined, 'it takes keys like a terminal (PT decision 3)');
  b.advance(10000);
  await flushAll(b);
  assert.equal(b.pending('/api/phone/orb/main/feed').length, 0, 'on Terminal the feed is not asked again');
  b.tap({ act: 'close' });
  await flushAll(b);
  assert.equal(b.p.ui.tab, 'term', 'the home is on the tab used last');
  assert.deepEqual([orbStreams(b).length, orbStreams(b)[0].closed, kit.terms[0].disposed], [1, false, undefined], 'so the main orb\'s terminal stays, now in the home');
  b.tap({ act: 'orb', orb: '0' });
  await flushAll(b);
  assert.equal(b.p.ui.sheet.tab, 'term', 'the next sheet opens on the tab used last');
  assert.deepEqual(orbStreams(b).map(s => [s.url, s.closed]), [['/api/phone/orb/main/term', true], ['/api/phone/orb/o1/term', false]], 'one terminal at a time: the sheet\'s');
  b.tap({ act: 'close' });
  await flushAll(b);
  assert.deepEqual(orbStreams(b).slice(1).map(s => [s.url, s.closed]), [['/api/phone/orb/o1/term', true], ['/api/phone/orb/main/term', false]], 'closed, the home\'s comes back');
});

test('in a page: the home\'s own tabs switch the main orb between Plain and Terminal, remember the choice, and never touch a sheet', async () => {
  const kit = termKit();
  const kept = new Map();
  const b = bootPage({ doc: kit.doc, win: { ...kit.win, localStorage: { getItem: k => kept.get(k) || null, setItem: (k, v) => kept.set(k, v) } } });
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
  b.tap({ act: 'main-tab', tab: 'term' });
  await flushAll(b);
  assert.deepEqual([b.p.ui.tab, b.p.ui.sheet, kept.get('aidinal-phone-tab')], ['term', null, 'term']);
  assert.match(b.parts.chat.innerHTML, /data-tab="term" aria-selected="true"/);
  assert.deepEqual(orbStreams(b).map(s => s.url), ['/api/phone/orb/main/term'], 'the home\'s Terminal is the main orb\'s live terminal');
  b.hide();
  await flushAll(b);
  assert.equal(orbStreams(b)[0].closed, true, 'a hidden page streams nothing');
  b.show();
  await flushAll(b);
  b.pending('/api/phone/state').forEach(c => c.answer(200, madeUpState()));
  await flushAll(b);
  assert.deepEqual(orbStreams(b).map(s => s.closed), [true, false], 'seen again, it opens again');
  const asked = b.fetches.filter(c => c.url === '/api/phone/orb/main/feed').length;
  b.tap({ act: 'main-tab', tab: 'plain' });
  await flushAll(b);
  assert.equal(orbStreams(b)[1].closed, true);
  assert.equal(b.fetches.filter(c => c.url === '/api/phone/orb/main/feed').length, asked + 1, 'Plain asks the feed');
});

test('in a page: a web link in an answer opens in a page of its own; anything else opens nothing', async () => {
  const opened = [];
  const b = bootPage({ win: { open: (...args) => { opened.push(args); return null; } } });
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
  const link = href => ({ closest: sel => (sel === '[data-link]' ? { dataset: { link: href } } : null) });
  b.click(link('https://example.com/estimate'));
  b.click(link('javascript:alert(1)'));
  b.click(link('estimate.html'));
  assert.deepEqual(opened, [['https://example.com/estimate', '_blank', 'noopener,noreferrer']]);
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
  const { id, ...body } = JSON.parse(sent.init.body);
  assert.deepEqual(body, { text: 'Check the tax table.', to: 'main' });
  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/, 'with the id the computer types it once by');
  sent.answer(200, { ok: true, id: 3, queued: true });
  await flushAll(b);
  assert.deepEqual(b.p.ui.tell, { orb: 'main', busy: false, error: '', said: 'Goes in as soon as the main orb has started.' });
  b.tell('main', 'And the summary.');
  await flushAll(b);
  b.fetches.filter(c => c.url === '/api/phone/say' && !c.settled)[0].answer(200, { ok: true, id: 4, queued: false });
  await flushAll(b);
  assert.equal(b.p.ui.tell.said, '', 'taken at once: its line in Plain shows it, so no word under the box says so (PT decision 4)');
  b.tell('main', 'One more.');
  await flushAll(b);
  b.fetches.filter(c => c.url === '/api/phone/say' && !c.settled)[0].answer(200, { ok: true, id: 5, queued: true, refused: 'The start check found a problem, so no orb starts.' });
  await flushAll(b);
  assert.equal(b.p.ui.tell.said, 'The start check found a problem, so no orb starts. Your message goes in once the main orb starts.', 'a start that was refused is said, never "it waits"');
});
