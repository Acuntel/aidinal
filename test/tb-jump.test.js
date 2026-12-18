'use strict';
// TB decision 3: jump to the bottom. In every Plain feed and every terminal view, on the phone and the computer, a small
// round button with a down arrow shows at the bottom right of the view while it is scrolled up more than about one
// screen line from the newest line, and hides at the bottom. Tapping it scrolls smoothly to the newest line (at once
// with reduced motion) and the view follows new output again. Its accessible name is "Jump to the newest line", and
// new output that arrives while it is scrolled up puts a small dot on it. The button and its look are web/jump.js's; it
// keeps it for a terminal (xterm) and a feed a phone draws from HTML, and web/plain-feed.js's createView for a feed on
// the computer. Everything runs on made-up pages, terminals and frame clocks under Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const FEED = require('../web/plain-feed.js');
const JUMP = require('../web/jump.js');
const WATER = require('../lib/water.js');

const LABEL = 'Jump to the newest line';

test('the button is one round button with a down arrow, named for what it does, its dot hidden from screen readers', () => {
  assert.equal(JUMP.WORDS.jump, LABEL);
  const html = JUMP.jumpHtml();
  assert.match(html, /^<div class="jump-bar"><button type="button" class="jump" data-act="jump" aria-label="Jump to the newest line" title="Jump to the newest line" tabindex="-1">/);
  assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*><path d="M10 4\.5v10\.7M5\.2 10\.6l4\.8 4\.8 4\.8-4\.8"/, 'a down arrow');
  assert.match(html, /<i class="jump-dot" aria-hidden="true"><\/i><\/button><\/div>$/);
  assert.match(JUMP.jumpHtml('fd-latest', 'over'), /^<div class="jump-bar is-over"><button type="button" class="jump fd-latest"/);
  assert.match(JUMP.jumpHtml('<x>', 'nope'), /^<div class="jump-bar"><button type="button" class="jump"/, 'only a plain class name goes in');
});

test('its look: round, at the bottom right, a ring for the keyboard, shown and hidden without layout, still under reduced motion', () => {
  const css = JUMP.STYLE;
  assert.match(css, /\.jump-bar\{position:sticky;bottom:0;height:0;/, 'in a feed it takes no room and stays at the foot of the view');
  assert.match(css, /\.jump-bar\.is-over\{position:absolute;/, 'over a terminal it sits in a corner of the view');
  assert.match(css, /\.jump\{[^}]*position:absolute;right:[^;]+;bottom:[^;]+;[^}]*border-radius:50%/);
  assert.match(css, /\.jump\{[^}]*visibility:hidden/, 'hidden, it is out of the tab order and unseen by screen readers');
  assert.match(css, /\.jump\.is-on\{[^}]*visibility:inherit/, 'shown, it is only as visible as its view, so a tab hidden by visibility hides it too');
  assert.match(css, /\.jump:focus-visible[^}]*outline:2px solid #c2efd0/);
  assert.match(css, /\.jump\.has-dot \.jump-dot\{[^}]*transform:scale\(1\)/);
  assert.match(css, /\.jump-dot\{[^}]*background:#c2efd0/, 'mint: new output, never the orange of needs you');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.jump,\.jump-dot\{transition:none\}\}/);
  assert.match(FEED.STYLE, /\.fd-latest:focus-visible[^}]*outline:2px solid #c2efd0/, 'the feed\'s button keeps its old hook');
});

test('its look goes into a page once, and only into a page that can say whether it has it', () => {
  const added = [];
  const doc = { head: { append: el => added.push(el) }, createElement: () => ({}), getElementById: id => added.find(el => el.id === id) || null };
  JUMP.style(doc);
  JUMP.style(doc);
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].id, added[0].textContent], ['jump-style', JUMP.STYLE]);
  assert.doesNotThrow(() => JUMP.style({ head: {}, createElement: () => ({}) }));
});

test('showJump shows or hides the button, its dot only while it shows, and takes it out of the tab order when hidden', () => {
  const classes = new Set();
  const b = { tabIndex: -1, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  JUMP.showJump(b, { on: true, dot: false });
  assert.deepEqual([[...classes], b.tabIndex], [['is-on'], 0]);
  JUMP.showJump(b, { on: true, dot: true });
  assert.deepEqual([...classes].sort(), ['has-dot', 'is-on']);
  JUMP.showJump(b, { on: false, dot: true });
  assert.deepEqual([[...classes], b.tabIndex], [[], -1], 'hidden, it has no dot either');
  assert.doesNotThrow(() => JUMP.showJump(null, { on: true }));
});

test('a view is away from its newest line past about one screen line, and a terminal past one row', () => {
  assert.equal(JUMP.LINE_PX, 20);
  assert.equal(JUMP.awayOf({ scrollTop: 480, clientHeight: 200, scrollHeight: 700 }), false, '20 px up still follows');
  assert.equal(JUMP.awayOf({ scrollTop: 470, clientHeight: 200, scrollHeight: 700 }), true);
  assert.equal(JUMP.awayOf(null), false);
  assert.equal(FEED.atEnd({ scrollTop: 480, clientHeight: 200, scrollHeight: 700 }), true, 'the feed follows exactly while the button hides');
  assert.equal(FEED.atEnd({ scrollTop: 470, clientHeight: 200, scrollHeight: 700 }), false);
  const term = (viewportY, baseY) => ({ buffer: { active: { viewportY, baseY } } });
  assert.equal(JUMP.linesAway(term(90, 100)), 10);
  assert.equal(JUMP.linesAway(term(100, 100)), 0);
  assert.equal(JUMP.linesAway({}), 0);
  assert.equal(JUMP.termAway(term(99, 100)), false, 'one row up is still the newest line');
  assert.equal(JUMP.termAway(term(98, 100)), true);
});

test('the glide eases out to the newest line in whole lines, ending exactly there', () => {
  const plan = JUMP.glidePlan(0, 300, 12);
  assert.equal(plan.length, 12);
  assert.equal(plan.at(-1), 300);
  assert.ok(plan.every((v, i) => Number.isInteger(v) && (i === 0 || v >= plan[i - 1])), JSON.stringify(plan));
  assert.ok(plan[0] > 300 / 12, 'it starts fast and slows down');
  assert.deepEqual(JUMP.glidePlan(40, 40, 12), [40]);
  assert.deepEqual(JUMP.glidePlan(5, 9, 0), [9]);
});

// A made-up xterm: its scroll position, what it was told, and the events it fires.
function fakeTerm(viewportY = 100, baseY = 100) {
  const on = {};
  const t = {
    buffer: { active: { viewportY, baseY } }, lines: [],
    onScroll: fn => { on.scroll = fn; return { dispose: () => { on.scroll = null; } }; },
    onWriteParsed: fn => { on.parsed = fn; return { dispose: () => { on.parsed = null; } }; },
    scrollToLine(n) { t.lines.push(n); t.buffer.active.viewportY = n; if (on.scroll) on.scroll(n); },
    scrollToBottom() { t.lines.push('bottom'); t.buffer.active.viewportY = t.buffer.active.baseY; if (on.scroll) on.scroll(t.buffer.active.viewportY); },
  };
  return { t, on, scrollUp: n => { t.buffer.active.viewportY -= n; if (on.scroll) on.scroll(t.buffer.active.viewportY); },
    output: n => { t.buffer.active.baseY += n; if (t.buffer.active.viewportY === t.buffer.active.baseY - n) t.buffer.active.viewportY += n; if (on.parsed) on.parsed(); } };
}
function fakeButton() {
  const classes = new Set(), heard = {};
  return { classes, heard, tabIndex: -1, classList: { toggle: (c, o) => (o ? classes.add(c) : classes.delete(c)), contains: c => classes.has(c) },
    addEventListener: (n, fn) => { heard[n] = fn; } };
}
function frames() {
  const queue = [];
  return { queue, raf: fn => { queue.push(fn); return queue.length; }, caf: () => {}, run() { while (queue.length) queue.shift()(0); } };
}

test('a terminal\'s button shows once it is scrolled up, gets a dot when new output comes, and hides at the bottom', () => {
  const ft = fakeTerm(), b = fakeButton(), clock = frames();
  const j = JUMP.createTermJump({ term: ft.t, button: b, win: { requestAnimationFrame: clock.raf, cancelAnimationFrame: clock.caf }, still: () => false });
  assert.equal(b.classes.has('is-on'), false, 'at the newest line it hides');
  ft.output(5);
  assert.equal(b.classes.has('is-on'), false, 'following, new output brings no button');
  ft.scrollUp(30);
  assert.deepEqual([b.classes.has('is-on'), b.classes.has('has-dot')], [true, false]);
  ft.output(3);
  assert.deepEqual([b.classes.has('is-on'), b.classes.has('has-dot')], [true, true], 'new output while scrolled up: a dot');
  ft.t.scrollToBottom();
  assert.deepEqual([b.classes.has('is-on'), b.classes.has('has-dot')], [false, false], 'back at the bottom it hides, its dot gone');
  j.stop();
  assert.equal(ft.on.scroll, null, 'stopped, it hears nothing more');
});

test('tapped, a terminal glides to its newest line in frames, or goes at once with reduced motion, and follows again', () => {
  const ft = fakeTerm(400, 400), b = fakeButton(), clock = frames();
  let jumped = 0;
  JUMP.createTermJump({ term: ft.t, button: b, win: { requestAnimationFrame: clock.raf, cancelAnimationFrame: clock.caf }, still: () => false, onJump: () => { jumped += 1; } });
  ft.scrollUp(300);
  const pressed = { prevented: false, preventDefault() { pressed.prevented = true; } };
  b.heard.pointerdown(pressed);
  assert.equal(pressed.prevented, true, 'a press keeps the focus where it was, so a phone\'s keyboard stays up');
  b.heard.click();
  clock.run();
  assert.ok(ft.t.lines.length > 3, `it moved in steps: ${ft.t.lines.join(',')}`);
  assert.equal(ft.t.lines.at(-1), 'bottom');
  assert.deepEqual([ft.t.buffer.active.viewportY, b.classes.has('is-on'), jumped], [400, false, 1]);
  const still = fakeTerm(400, 400), sb = fakeButton();
  JUMP.createTermJump({ term: still.t, button: sb, win: { requestAnimationFrame: clock.raf }, still: () => true });
  still.scrollUp(200);
  sb.heard.click();
  assert.deepEqual(still.t.lines, ['bottom'], 'reduced motion: straight there');
});

test('a phone terminal\'s own box scrolls to its foot too, and counts as away while scrolled up', () => {
  const ft = fakeTerm(), b = fakeButton();
  const box = { scrollTop: 0, clientHeight: 300, scrollHeight: 600, addEventListener: (n, fn) => { box.on = fn; } };
  JUMP.createTermJump({ term: ft.t, button: b, box, win: {}, still: () => true });
  box.on();
  assert.equal(b.classes.has('is-on'), true, 'the box is scrolled up though the terminal is at its newest line');
  b.heard.click();
  assert.equal(box.scrollTop, 600);
});

test('mountTermJump puts the button in the view\'s corner, over the terminal', () => {
  const made = [];
  const bar = { querySelector: () => fakeButton() };
  const doc = { createElement: () => { const w = { set innerHTML(h) { made.push(h); }, get firstElementChild() { return bar; } }; return w; } };
  const host = { kids: [], append(x) { host.kids.push(x); } };
  const j = JUMP.mountTermJump({ term: fakeTerm().t, host, doc, win: {}, still: () => true });
  assert.match(made[0], /^<div class="jump-bar is-over">/);
  assert.deepEqual(host.kids, [bar]);
  assert.equal(typeof j.jump, 'function');
  assert.equal(JUMP.mountTermJump({ term: null, host, doc }), null, 'no terminal, no button');
  JUMP.mountTermJump({ term: fakeTerm().t, host, doc, win: {}, where: 'in' });
  assert.match(made[1], /^<div class="jump-bar"><button/, 'in a box that scrolls, at its foot as in a feed');
  const bare = { createElement: () => ({ innerHTML: '', firstElementChild: null }) };
  assert.equal(JUMP.mountTermJump({ term: fakeTerm().t, host, doc: bare, win: {} }), null, 'a page that made no button gets none');
});

test('toEnd scrolls a feed to its newest line, smoothly or at once with reduced motion', () => {
  const asked = [];
  const box = { scrollHeight: 900, scrollTo: o => asked.push(o) };
  JUMP.toEnd(box, false);
  JUMP.toEnd(box, true);
  assert.deepEqual(asked, [{ top: 900, behavior: 'smooth' }, { top: 900, behavior: 'auto' }]);
  const old = { scrollHeight: 50, scrollTop: 0 };
  JUMP.toEnd(old, false);
  assert.equal(old.scrollTop, 50, 'without scrollTo it is set');
});

// The computer's feed (createView): the button replaces the Latest pill, with its dot.
function feedPage() {
  const classes = new Set(), heard = {};
  const make = () => ({ hidden: false, textContent: '', innerHTML: '', classList: { toggle() {}, contains: () => false }, addEventListener() {},
    getContext: () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } }) });
  const pill = { ...make(), tabIndex: -1, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) }, addEventListener: (n, fn) => { heard[`pill:${n}`] = fn; } };
  const parts = { '.fd': make(), '.fd-now': make(), '.fd-doing': make(), '.fd-latest': pill, '.fd-drop': make() };
  const el = { ...make(), scrollTop: 0, scrollHeight: 1000, clientHeight: 300, querySelector: s => parts[s], scrolled: [],
    scrollTo(o) { el.scrolled.push(o); }, addEventListener: (n, fn) => { heard[`el:${n}`] = fn; } };
  const doc = { getElementById: () => ({}), createElement: () => ({}), head: { append() {} },
    defaultView: { requestAnimationFrame: () => 1, cancelAnimationFrame() {}, devicePixelRatio: 1 } };
  return { el, doc, classes, heard };
}

test('the computer\'s feed shows the button scrolled up, dots it for new lines, and jumps back to follow', () => {
  const p = feedPage();
  let still = false;
  const view = FEED.createView({ el: p.el, doc: p.doc, water: WATER, still: () => still, color: () => [159, 180, 172], jiggle: () => 0.4 });
  assert.match(p.el.innerHTML, /<div class="jump-bar"><button type="button" class="jump fd-latest" data-act="jump" aria-label="Jump to the newest line"/);
  view.set([{ id: 'y1', t: 1, k: 'you', text: 'Run the tests.' }]);
  view.draw({ visible: true });
  assert.equal(p.el.scrollTop, 1000, 'it follows the newest line');
  p.el.scrollTop = 200;
  p.heard['el:scroll']();
  assert.deepEqual([...p.classes], ['is-on']);
  view.take([{ id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Read the test plan' }]);
  view.draw({ visible: true });
  assert.equal(p.el.scrollTop, 200, 'scrolled up, it stays where the person is');
  assert.deepEqual([...p.classes].sort(), ['has-dot', 'is-on'], 'and the button has a dot');
  p.heard['pill:click']();
  assert.deepEqual(p.el.scrolled.at(-1), { top: 1000, behavior: 'smooth' });
  p.el.scrollTop = 700;
  p.heard['el:scroll']();
  assert.deepEqual([...p.classes], [], 'at the bottom it hides');
  view.take([{ id: 's2', t: 3, k: 'step', dot: 'ok', text: 'Ran the tests' }]);
  view.draw({ visible: true });
  assert.equal(p.el.scrollTop, 1000, 'following again');
  still = true;
  p.el.scrollTop = 0;
  p.heard['el:scroll']();
  p.heard['pill:click']();
  assert.deepEqual(p.el.scrolled.at(-1), { top: 1000, behavior: 'auto' }, 'at once with reduced motion');
});

// A part of a phone page drawn from HTML: its feed (.plain), the bar after it with the button, and the box under it.
function phonePart(feed = {}) {
  const b = fakeButton();
  const props = {};
  const bar = { classList: { contains: c => c === 'jump-bar' }, querySelector: () => b, style: { setProperty: (k, v) => { props[k] = v; } } };
  const lines = feed.lines || ['<p>One</p>'];
  const box = { scrollTop: 0, clientHeight: 300, scrollHeight: 1000, nextElementSibling: bar, classList: { contains: c => c === 'plain' },
    getBoundingClientRect: () => ({ top: 100, bottom: 600, height: 500 }), scrolled: [], scrollTo(o) { box.scrolled.push(o); },
    get children() { return lines.map(t => ({ matches: () => false, textContent: t })); } };
  bar.previousElementSibling = box;
  const part = { querySelector: () => box, contains: el => el === box || el === bar };
  return { b, bar, box, part, props, lines };
}

test('a phone feed\'s button: shown scrolled up, a dot for a new line in the same orb\'s feed only, kept above the box, and a tap goes down', () => {
  const chat = phonePart(), clock = frames();
  let key = 'main';
  const under = { getBoundingClientRect: () => ({ top: 540, height: 80 }) };
  const j = JUMP.createFeedJumps({ win: { requestAnimationFrame: clock.raf }, parts: ['chat', 'sheet'], partOf: k => (k === 'chat' ? chat.part : null),
    keyOf: () => key, underOf: () => under, reduced: false });
  const seen = j.linesOf(chat.box);
  j.drawn('chat', null);
  assert.deepEqual([chat.b.classes.has('is-on'), chat.b.classes.has('has-dot'), chat.props['--jump-lift']], [true, false, '60px'], 'scrolled up: shown, 60 px above the box over its foot');
  chat.lines.push('<p>Two</p>');
  j.drawn('chat', seen);
  assert.equal(chat.b.classes.has('has-dot'), true, 'a new line came while it was scrolled up');
  key = 'pc1_other';
  j.drawn('chat', j.linesOf(chat.box));
  assert.equal(chat.b.classes.has('has-dot'), false, 'another orb\'s feed starts without the dot');
  const step = j.linesOf(chat.box);
  j.drawn('chat', step);
  assert.equal(chat.b.classes.has('has-dot'), false, 'the same lines drawn again bring no dot');
  assert.equal(j.tap({ closest: () => chat.bar }), true);
  assert.deepEqual(chat.box.scrolled.at(-1), { top: 1000, behavior: 'smooth' });
  assert.equal(j.gliding('chat'), true, 'a repaint while it glides down keeps following');
  chat.box.scrollTop = 700;
  j.scrolled(chat.box);
  assert.deepEqual([chat.b.classes.has('is-on'), j.gliding('chat')], [false, false], 'at its newest line it hides');
  j.place();
  j.place();
  assert.equal(clock.queue.length, 1, 'placed again once a frame');
  clock.run();
  assert.equal(j.tap({ closest: () => null }), false);
  assert.doesNotThrow(() => j.drawn('sheet', null), 'a part with no feed is left alone');
  j.scrolled({});
});

test('the drop\'s row is never a new line, and reduced motion goes down at once', () => {
  const box = { children: [{ matches: () => false, textContent: 'You asked' }, { matches: s => s === '.fd-now', textContent: 'Reading a file' }] };
  assert.equal(JUMP.linesOf(box), '1|You asked');
  assert.equal(JUMP.linesOf(null), '0|');
  const chat = phonePart();
  const j = JUMP.createFeedJumps({ win: {}, parts: ['chat'], partOf: () => chat.part, keyOf: () => 'main', underOf: () => null, reduced: true });
  j.tap({ closest: () => chat.bar });
  assert.deepEqual(chat.box.scrolled.at(-1), { top: 1000, behavior: 'auto' });
  assert.equal(j.gliding('chat'), false);
  j.place();
});
