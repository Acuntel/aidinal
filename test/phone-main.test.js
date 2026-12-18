'use strict';
// The main orb on the phone's home (web/phone-main.js, PF3): its orange ring and name, which open it full screen, then
// its two tabs right there, Plain and Terminal, as the computer's main orb has them. Plain is its feed inline (what you
// said, its steps, its answers whole with their links, Earlier above), from the feed route, the state's chat until it
// answers; while it works the jiggling drop sits at the foot of its Plain and no word says it is working. Terminal is a
// slot for its live terminal. The drop is one canvas of water kept across repaints and put in the open Plain's slot.
// Pure render under Node, the drop on a made-up document and water; every word here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const main = require('../web/phone-main.js');
const { madeUpState, onlineUi, deepFreeze } = require('./fixtures/phone/stand-ins');

const STATUS = /\b(?:is working|It is done|Working\.|Finished\.?|is done)\b/i;
const visible = html => html.replace(/\saria-label="[^"]*"/g, '');   // screen-reader labels may still say the state

const FEED = Object.freeze({ key: 'main', items: [
  { id: 'y1', t: 1, k: 'you', text: 'How far is the estimate?' },
  { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Looked at the orbs' },
  { id: 'e1', t: 3, k: 'end', dot: 'ok', text: 'It is on step 4 of 7.\n\nI told it to check the tax table.', meta: '40 s', links: ['https://example.com/estimate'] },
  { id: 'y2', t: 4, k: 'you', who: 'phone', text: 'And the room scan?' },
  { id: 'p1', t: 5, k: 'plan', title: 'Room scan check', n: 4, of: 7 },
  { id: 's2', t: 6, k: 'step', dot: 'run', text: 'Asking Brady\'s orb' },
], earlier: [{ who: 'you', text: 'Start a Sonnet orb.' }, { who: 'main', text: 'Started Sonnet.' }] });

const home = (over = {}, ui = {}) => main.mainHtml(madeUpState(over), onlineUi(madeUpState(over), { tab: 'plain', ...ui }), true);

test('the home leads the main orb with its ring and name, which open it full screen, then Plain and Terminal right there', () => {
  const html = home();
  assert.match(html, /^<section class="chat main-card" aria-label="The main orb">/);
  assert.match(html, /<button type="button" class="main-open" data-act="main" aria-label="Open the main orb full screen"><i class="main-ring" aria-hidden="true"><\/i><span class="main-name">Main orb<\/span><span class="main-go">Open/);
  assert.match(html, /<div class="tabs" role="tablist" aria-label="Show" style="--at:0"><button type="button" role="tab" id="home-tab-plain" class="tab" data-act="main-tab" data-tab="plain" aria-selected="true" aria-controls="home-panel">Plain<\/button>/);
  assert.match(html, /id="home-tab-term" class="tab" data-act="main-tab" data-tab="term" aria-selected="false" aria-controls="home-panel" tabindex="-1">Terminal<\/button>/);
  assert.match(html, /<div class="plain main-panel" id="home-panel" role="tabpanel" aria-labelledby="home-tab-plain" tabindex="0">/);
  assert.doesNotMatch(html, /Plain and Terminal/, 'the old way in, a small link, is gone');
});

test('Plain shows the state\'s chat until the feed route answers: what you said and its answers, whole', () => {
  const html = home();
  assert.match(html, /<span class="fd-who">From your phone<\/span>Is Brady on the room scan\?/);
  assert.match(html, /<p class="fd-sum fd-whole">Yes\. He is on step 2 of 6\.<\/p>/);
  assert.doesNotMatch(html, /You: /, 'no chat transcript prefix: it reads as the computer\'s Plain');
});

test('mid-turn, Plain is the route\'s feed with Earlier above, the answers whole with their links, and the drop at its foot with no status word', () => {
  const html = home({ hub: { busy: true, chat: [] } }, { mainFeed: FEED });
  assert.ok(html.indexOf('Earlier') < html.indexOf('How far is the estimate?'), 'Earlier comes first');
  assert.match(html, /<p class="fd-sum fd-whole">It is on step 4 of 7\.\n\nI told it to check the tax table\.<\/p>/);
  assert.match(html, /<button type="button" class="fd-link" data-link="https:\/\/example\.com\/estimate"/);
  assert.match(html, /4 of 7/);
  assert.match(html, /<div class="fd-now"><span class="drop-slot" data-drop-slot="main" data-color="#ff8a1f" role="img" aria-label="The main orb is working\."><\/span><span class="fd-doing">Asking Brady&#39;s orb<\/span><\/div><div class="jump-bar">/, 'the drop, in the main orb\'s orange, beside the step it is on, last in Plain');
  assert.equal((html.match(/Asking Brady&#39;s orb/g) || []).length, 1, 'the step the drop stands for is not drawn twice');
  assert.doesNotMatch(visible(html), STATUS);
  const idle = home({ hub: { busy: false, chat: [] } }, { mainFeed: FEED });
  assert.doesNotMatch(idle, /drop-slot|fd-now/, 'not working: nothing at the foot');
  const ended = home({ hub: { busy: true, chat: [] } }, { mainFeed: { ...FEED, items: FEED.items.slice(0, 3) } });
  assert.doesNotMatch(ended, /drop-slot/, 'a turn that ended draws no drop, as the computer\'s Plain');
});

test('on the phone what you said shows whole: phone.html lifts the feed\'s two-line cut, since a phone cannot hover for the rest', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'phone.html'), 'utf8');
  const rule = /\.plain \.fd-you\s*\{([^}]*)\}/.exec(page);
  assert.ok(rule, 'phone.html styles .plain .fd-you, which outranks the feed\'s own .fd-you');
  assert.match(rule[1], /display:\s*block/);
  assert.match(rule[1], /-webkit-line-clamp:\s*unset/);
  assert.match(rule[1], /overflow:\s*visible/);
});

test('Terminal is a slot for the main orb\'s live terminal under the same tabs; a message waiting to go in says so', () => {
  const html = home({}, { tab: 'term' });
  assert.match(html, /style="--at:1"/);
  assert.match(html, /<div class="term-panel main-panel" id="home-panel" role="tabpanel" aria-labelledby="home-tab-term"><div class="term-slot" data-term="main"><\/div><\/div>/);
  assert.doesNotMatch(html, /class="plain/);
  const queued = home({ hub: { busy: false, chat: [{ id: 1, who: 'phone', text: 'Kept for later.', at: 1, queued: true }] } });
  assert.match(queued, /<p class="main-note" role="status">Goes in as soon as the main orb has started\.<\/p>/);
});

test('with no main orb the home says so in one sentence, with no tabs and no way in', () => {
  const html = main.mainHtml(madeUpState({ hub: null }), onlineUi(madeUpState({ hub: null })), true);
  assert.match(html, /The main orb is not running\./);
  assert.doesNotMatch(html, /role="tablist"|data-act="main"|term-slot/);
  assert.equal(main.mainHtml(null, {}, true), '');
});

test('every word is escaped, and the render is pure', () => {
  const s = madeUpState({ hub: { busy: false, chat: [{ id: 1, who: 'main', text: '<img src=x onerror=alert(1)>', at: 1, queued: false }] } });
  const ui = deepFreeze(onlineUi(s, { tab: 'plain' }));
  const html = main.mainHtml(s, ui, true);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(main.mainHtml(s, ui, true), html);
  assert.doesNotMatch(JSON.stringify(main.WORDS), /waits? for its turn|!/);
});

// ---------- the drop, on a made-up page ----------

function dropKit({ water = true, reduced = false } = {}) {
  const frames = new Map(), painted = [];
  let next = 1;
  const made = [];
  const element = tag => {
    const el = { tagName: tag.toUpperCase(), parentNode: null, children: [], attrs: {}, classList: { on: new Set(), toggle(c, v) { if (v) this.on.add(c); else this.on.delete(c); } } };
    el.append = kid => { if (kid.parentNode) kid.parentNode.children = kid.parentNode.children.filter(c => c !== kid); kid.parentNode = el; el.children.push(kid); };
    el.remove = () => { if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(c => c !== el); el.parentNode = null; };
    el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
    el.getContext = () => ({});
    made.push(el);
    return el;
  };
  const doc = { hidden: false, createElement: element };
  const W = water ? { TAU: Math.PI * 2, makeAngles: () => [], waterBody: () => ({}), disturb: b => b, stepBody: b => b, drawWater: (g, b, o) => { painted.push(o); return []; } } : null;
  const win = { devicePixelRatio: 2, requestAnimationFrame: fn => { const id = next++; frames.set(id, fn); return id; }, cancelAnimationFrame: id => frames.delete(id) };
  const slot = (color = '#ff8a1f') => { const s = element('span'); s.dataset = { dropSlot: 'main', color }; return s; };
  return { win, doc, W, frames, painted, slot, made, still: () => reduced };
}

test('the drop is one canvas, put in the open Plain\'s slot, jiggling on its own frames, and taken out when nothing works', () => {
  const k = dropKit();
  const drop = main.createDrop({ win: k.win, doc: k.doc, water: k.W, still: k.still });
  const first = k.slot();
  drop.place(first);
  assert.equal(drop.canvas.parentNode, first);
  assert.equal(drop.canvas.attrs['aria-hidden'], 'true');
  assert.equal(drop.running(), true, 'it asks for frames');
  [...k.frames.values()][0](16);
  assert.equal(k.painted.slice(-1)[0].color, '#ff8a1f', 'in the main orb\'s orange');
  const again = k.slot('#2563eb');
  drop.place(again);
  assert.equal(drop.canvas.parentNode, again, 'the same canvas moves to the slot drawn now');
  assert.equal(first.children.length, 0);
  [...k.frames.values()][0](32);
  assert.equal(k.painted.slice(-1)[0].color, '#2563eb', 'in the colour that slot names');
  drop.place(null);
  assert.equal(drop.canvas.parentNode, null);
  assert.equal(drop.running(), false, 'no slot, no frames');
  drop.place(again, false);
  assert.equal(drop.running(), false, 'a hidden page draws no frames');
});

// A page whose scroll the test moves: the home's panel and the box at its foot, each at a height on the screen.
function peekKit() {
  const frames = new Map(), listeners = {};
  let next = 1;
  const win = { requestAnimationFrame: fn => { const id = next++; frames.set(id, fn); return id; },
    addEventListener: (type, fn) => { listeners[type] = [...(listeners[type] || []), fn]; } };
  const at = top => ({ top, getBoundingClientRect() { return { top: this.top }; } });
  const panel = { ...at(600), classList: { on: new Set(), toggle(c, v) { if (v) this.on.add(c); else this.on.delete(c); } } };
  const box = at(630);
  const fire = type => (listeners[type] || []).forEach(fn => fn({ type }));
  const frame = () => { const due = [...frames.values()]; frames.clear(); due.forEach(fn => fn(0)); };
  return { win, panel, box, fire, frame, frames, peeks: () => panel.classList.on.has('main-peek') };
}

test('a sliver of the home\'s panel never shows above the box: under about two lines of room it is drawn clear, and it shows once the page scrolls to it', () => {
  const k = peekKit();
  const peek = main.createPeek({ win: k.win });
  peek.watch(k.panel, k.box);
  assert.equal(k.peeks(), true, '30 px above the box: a cut line, so none of it shows');
  k.panel.top = 400;
  k.fire('scroll');
  k.fire('scroll');
  assert.equal(k.frames.size, 1, 'one look a frame, however many scroll events');
  k.frame();
  assert.equal(k.peeks(), false, 'scrolled to it, it shows');
  k.panel.top = 700;
  k.fire('resize');
  k.frame();
  assert.equal(k.peeks(), false, 'all of it under the box: nothing to clear');
  k.panel.top = 630 - main.PEEK_PX;
  peek.watch(k.panel, k.box);
  assert.equal(k.peeks(), false, 'a whole line and more shows');
  peek.watch(null, k.box);
  k.fire('scroll');
  k.frame();
  assert.doesNotThrow(() => main.createPeek({ win: {} }).watch(k.panel, k.box), 'no window to watch: nothing happens');
  assert.equal(main.createPeek(null).watch(k.panel, k.box), undefined);
});

test('under reduced motion the drop is drawn still; with no water or no document it does nothing', () => {
  const k = dropKit({ reduced: true });
  const drop = main.createDrop({ win: k.win, doc: k.doc, water: k.W, still: k.still });
  drop.place(k.slot());
  assert.equal(drop.running(), false, 'no frames');
  assert.equal(k.painted.length, 1, 'drawn once, still');
  assert.equal(k.painted[0].paused, true);
  assert.equal(drop.canvas.classList.on.has('calm'), true, 'it only swells');
  const none = dropKit({ water: false });
  const quiet = main.createDrop({ win: none.win, doc: none.doc, water: null, still: none.still });
  quiet.place(none.slot());
  assert.equal(quiet.running(), false);
  assert.equal(main.createDrop({ win: {}, doc: {}, water: k.W }).running(), false);
});
