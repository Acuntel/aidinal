'use strict';
// The model chip and its menu (web/orb-model.js, MS 2026-12-16), wired to a made-up page as the open orb and the main
// orb wire it: the chip right after the name with the model's short name, its colour and a chevron; the menu under it
// with every model in its own colour, the current one ticked, one that cannot be picked dimmed with its sentence; a pick
// asks the switch door and says what it did in the page's own line; the model event moves the chip (dimmed while a
// switch is on its way) and tells the page; Escape, a press outside it or a pick closes the menu. All under Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../web/orb-model.js');
const { isFullSentence } = require('../lib/copy.js');

const ITEMS = [
  { id: 'fable', name: 'Fable', short: 'Fable', full: 'Claude Fable 5.2', kind: 'claude', color: '#e2620e', on: true, say: '' },
  { id: 'opus', name: 'Opus', short: 'Opus', full: 'Claude Opus 5.5', kind: 'claude', color: '#7c3aed', on: true, say: '' },
  { id: 'coder', name: 'Qwen Coder', short: 'Qwen Coder', full: 'Qwen 3 Coder Next', kind: 'local', color: '#15803d', on: false, say: 'Qwen Coder is not on this computer yet. It is a 51 GB download.' },
  { id: 'evil', name: '<b>x</b>', short: '<b>x</b>', full: '"><img>', kind: 'local', color: 'red;background:url(x)', on: true, say: '' },
];
const MENU = { current: 'fable', pending: '', items: ITEMS };

function element(tag) {
  const listeners = {}, classes = new Set();
  const el = {
    tag, id: '', type: '', hidden: false, innerHTML: '', attrs: {}, focused: 0, dataset: {}, disabled: false, rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
    style: { props: {}, setProperty(k, v) { this.props[k] = v; } }, children: [], placedAfter: null,
    get className() { return [...classes].join(' '); }, set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
    classList: { contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    focus() { this.focused += 1; }, getBoundingClientRect() { return this.rect; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    async fire(type, e) { for (const fn of listeners[type] || []) await fn(e); },
    after(other) { other.placedAfter = el; }, append(other) { el.children.push(other); },
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, contains: () => false,
  };
  return el;
}

function page() {
  const made = [], docListeners = {}, styles = [];
  const head = { append: s => styles.push(s) };
  const doc = {
    head, activeElement: null, getElementById: id => styles.find(s => s.id === id) || null,
    createElement: tag => { const el = element(tag); made.push(el); return el; },
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
    async fire(type, e) { for (const fn of docListeners[type] || []) await fn(e); },
  };
  const name = element('b'), host = element('div');
  name.rect = { left: 40, top: 10, right: 90, bottom: 30, width: 50, height: 20 };
  host.rect = { left: 0, top: 0, right: 340, bottom: 260, width: 340, height: 260 };
  return { doc, made, styles, name, host };
}

function harness(opts = {}) {
  const p = page(), calls = [], told = [], changed = [], opened = [], painted = { n: 0 };
  const answers = { 'orb.models': MENU, 'orb.switchModel': { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' }, ...opts.answers };
  const call = async (name, payload) => { calls.push([name, payload]); return Object.hasOwn(answers, name) ? answers[name] : null; };
  const chipCtl = M.createModelChip({ doc: p.doc, call, after: p.name, host: p.host, tell: (t, c) => told.push([t, c]), changed: x => changed.push(x),
    unsent: () => opts.unsent === true, beforeOpen: () => opened.push(true), named: opts.named === true, squeezes: opts.squeezes, painted: () => { painted.n += 1; } });
  const [chip, wrap] = p.made;
  chip.rect = { left: 96, top: 9, right: 160, bottom: 31, width: 64, height: 22 };
  return { ...p, calls, told, changed, opened, painted, chipCtl, chip, wrap, answers };
}
const target = (inside, el = {}) => ({ ...el, closest: sel => (sel.split(',').some(s => inside.includes(s.trim())) ? el : null) });

test('the chip sits right after the name, a button that opens a menu, and its look is added once', async () => {
  const h = harness();
  assert.equal(h.chip.placedAfter, h.name);
  assert.deepEqual([h.chip.tag, h.chip.type, h.chip.className, h.chip.getAttribute('aria-haspopup'), h.chip.getAttribute('aria-expanded')], ['button', 'button', 'mchip', 'menu', 'false']);
  assert.ok(h.host.children.includes(h.wrap));
  assert.equal(h.wrap.hidden, true);
  assert.equal(h.chip.hidden, true, 'no model known yet: no empty chip shows');
  await h.chip.fire('click', {});
  assert.equal(h.chipCtl.menuOpen(), false, 'and with no models there is no menu to open');
  assert.equal(h.styles.length, 1);
  M.createModelChip({ doc: h.doc, call: async () => null, after: h.name, host: h.host });
  assert.equal(h.styles.length, 1, 'a second chip on the page adds no second style');
  assert.match(M.STYLE, /\.mchip/);
  assert.match(M.STYLE, /prefers-reduced-motion/);
});

test('load asks the models door; at rest an open orb\'s chip is the chevron alone, as its name already says the model', async () => {
  const h = harness();
  await h.chipCtl.load();
  assert.deepEqual(h.calls, [['orb.models', undefined]]);
  assert.equal(h.chip.hidden, false);
  assert.equal(h.chip.innerHTML, '<i class="mchev" aria-hidden="true"></i>');
  assert.equal(h.chip.className, 'mchip bare');
  assert.equal(h.chip.getAttribute('aria-label'), 'The model, Fable. Press to switch it in the same chat.');
  assert.equal(h.chip.title, 'The model, Fable. Press to switch it in the same chat.');
  assert.ok(h.painted.n > 0, 'the page hears each drawing, so its head row fits again');
});

test('the main orb\'s chip names its model, as "Main orb" does not, and no chip carries a colour dot', async () => {
  const h = harness({ named: true });
  await h.chipCtl.load();
  assert.equal(h.chip.className, 'mchip');
  assert.match(h.chip.innerHTML, /<span class="mname">Fable<\/span><i class="mchev"/);
  assert.doesNotMatch(h.chip.innerHTML, /mdot|#e2620e/, 'a model\'s colour shows only in the menu, where a model is picked');
});

test('a head row with no room left for the main orb\'s model name drops the word and keeps the chevron', async () => {
  const where = { scrollWidth: 180, clientWidth: 130 };
  const h = harness({ named: true, squeezes: where });
  await h.chipCtl.load();
  assert.ok(h.chip.classList.contains('tight'));
  assert.match(h.chip.innerHTML, />Fable</, 'the name stays for a screen reader and the tooltip');
  where.scrollWidth = 120;
  h.chipCtl.fit();
  assert.equal(h.chip.classList.contains('tight'), false);
  const plain = harness({ named: true });
  await plain.chipCtl.load();
  plain.chipCtl.fit();
  assert.equal(plain.chip.classList.contains('tight'), false, 'with nothing to squeeze it stays whole');
  assert.match(M.STYLE, /\.mchip\.tight \.mname \{ display:none; \}/);
});

test('the menu lists the models by kind, ticks the current one, dims one that cannot be picked with its sentence, and escapes every word', () => {
  const html = M.menuHtml({ ...MENU, pending: 'opus' });
  assert.match(html, /role="menu"/);
  assert.ok(html.indexOf('<h4>Claude</h4>') < html.indexOf('data-model="fable"'));
  assert.ok(html.indexOf('<h4>On this computer</h4>') < html.indexOf('data-model="coder"'));
  assert.match(html, /aria-checked="true" data-model="fable"/);
  assert.match(html, /class="mitem pending"[^>]*aria-checked="false" data-model="opus"/);
  assert.match(html, /data-model="coder"[^>]*disabled/);
  assert.match(html, /Qwen Coder is not on this computer yet\./);
  assert.match(html, /The switch to it is on its way\./);
  assert.doesNotMatch(html, /<b>x<\/b>|<img>|url\(x\)/, 'names are escaped, and only a #rrggbb colour reaches a style');
  assert.match(html, /It is a 51 GB download\./, 'a number keeps its unit on its line');
  assert.equal(M.menuHtml(null), '');
});

test('a held switch\'s row says why it waits, and the menu\'s own sentence keeps its units too', () => {
  const html = M.menuHtml({ ...MENU, pending: 'opus', held: 'turn', heldSay: 'Switches to Opus when this turn ends.' });
  assert.match(html, /class="mitem pending held"[^>]*data-model="opus"/);
  assert.match(html, /Switches to Opus when this turn ends\./);
  assert.doesNotMatch(html, /on its way/);
  const local = ITEMS.filter(i => i.kind === 'local').map(i => ({ ...i, on: false, say: 'Each is a 20 GB download.' }));
  assert.match(M.menuHtml({ current: 'fable', items: [ITEMS[0], ...local] }), /<p class="mnote">Each is a 20 GB download\.<\/p>/);
});

test('a group whose models are all dimmed for one reason says it once under its heading', () => {
  const why = 'The main orb runs only Claude models.';
  const local = ITEMS.filter(i => i.kind === 'local').map(i => ({ ...i, on: false, say: why }));
  const html = M.menuHtml({ current: 'fable', items: [ITEMS[0], ...local] });
  assert.equal(html.split(why).length - 1, 1);
  assert.match(html, /<h4>On this computer<\/h4><p class="mnote">The main orb runs only Claude models\.<\/p>/);
  const one = M.menuHtml({ current: 'fable', items: [ITEMS[0], { ...local[0] }] });
  assert.match(one, /<span class="msay">The main orb runs only Claude models\.<\/span>/, 'one model alone keeps its own line');
});

test('the chip opens the menu under it, inside the glass, with the keyboard on the ticked model; Escape and a press outside close it', async () => {
  const h = harness();
  await h.chipCtl.load();
  const ticked = { focus() { ticked.focused = true; } };
  h.wrap.querySelector = sel => (/aria-checked="true"/.test(sel) ? ticked : null);
  await h.chip.fire('click', {});
  assert.equal(h.chipCtl.menuOpen(), true);
  assert.deepEqual(h.opened, [true], 'the page closes its other menu first');
  assert.equal(h.chip.getAttribute('aria-expanded'), 'true');
  assert.match(h.wrap.innerHTML, /data-model="opus"/);
  assert.ok(ticked.focused);
  assert.deepEqual(h.wrap.style.props, { left: '10px', top: '37px', width: '320px', 'max-height': '211px' });
  let stopped = false;
  await h.wrap.fire('keydown', { key: 'Escape', stopPropagation: () => { stopped = true; }, preventDefault() {} });
  assert.ok(stopped && !h.chipCtl.menuOpen());
  assert.ok(h.chip.focused > 0, 'the keyboard goes back to the chip');
  await h.chip.fire('click', {});
  await h.doc.fire('pointerdown', { target: target(['#mwrap']) });
  assert.equal(h.chipCtl.menuOpen(), true, 'a press in the menu keeps it');
  await h.doc.fire('pointerdown', { target: target([]) });
  assert.equal(h.chipCtl.menuOpen(), false);
});

test('placeOf keeps the menu inside the glass: under the chip, as wide as fits, as tall as is left', () => {
  assert.deepEqual(M.placeOf({ chip: { left: 96, bottom: 31 }, host: { left: 0, top: 0, width: 340, height: 260 } }), { left: 10, top: 37, width: 320, maxHeight: 211 });
  assert.deepEqual(M.placeOf({ chip: { left: 300, bottom: 60 }, host: { left: 100, top: 40, width: 700, height: 500 } }), { left: 194, top: 26, width: 320, maxHeight: 462 });
  assert.deepEqual(M.placeOf({ chip: { left: 0, bottom: 0 }, host: { left: 0, top: 0, width: 200, height: 100 } }), { left: 10, top: 6, width: 180, maxHeight: 82 });
});

test('a pick asks the switch door, closes the menu, says what it did, and draws the chip again; words unsent in the prompt go with it', async () => {
  const h = harness({ unsent: true, answers: { 'orb.switchModel': { ok: true, did: 'held', say: 'Switches to Opus once the words in its prompt are sent or cleared.' } } });
  await h.chipCtl.load();
  await h.chip.fire('click', {});
  await h.wrap.fire('click', { target: target(['[data-model]'], { dataset: { model: 'opus' }, disabled: false }) });
  assert.deepEqual(h.calls.find(c => c[0] === 'orb.switchModel'), ['orb.switchModel', { model: 'opus', unsent: true }]);
  assert.equal(h.chipCtl.menuOpen(), false);
  assert.deepEqual(h.told, [['Switches to Opus once the words in its prompt are sent or cleared.', 'on']]);
  h.chipCtl.prompt(false);
  assert.equal(h.calls.filter(c => c[0] === 'orb.switchModel').length, 1, 'with no switch held there is nothing to tell');
  const heldSay = 'Switches to Opus once the words in its prompt are sent or cleared.';
  h.chipCtl.model({ id: 'fable', short: 'Fable', number: 1, pending: 'opus', pendingShort: 'Opus', held: 'prompt', heldSay });
  h.chipCtl.prompt(false);
  assert.deepEqual(h.calls.filter(c => c[0] === 'orb.switchModel').at(-1), ['orb.switchModel', { model: 'opus', unsent: false }], 'once they went, the held switch is told');
  h.chipCtl.prompt(true);
  assert.deepEqual(h.calls.filter(c => c[0] === 'orb.switchModel').at(-1), ['orb.switchModel', { model: 'opus', unsent: true }], 'and so are words typed while it waits');
});

test('a held switch looks and reads as waiting, not on its way, and its sentence is said when it changes and kept for the page', async () => {
  const h = harness();
  await h.chipCtl.load();
  const heldSay = 'Switches to Opus when this turn ends.';
  h.chipCtl.model({ id: 'fable', short: 'Fable', number: 1, pending: 'opus', pendingShort: 'Opus', held: 'turn', heldSay });
  assert.equal(h.chip.className, 'mchip held');
  assert.match(h.chip.innerHTML, /<span class="mname">Opus<\/span>/, 'the model it waits to switch to');
  assert.equal(h.chip.getAttribute('aria-label'), 'Switches to Opus when this turn ends. Press to pick again.');
  assert.equal(h.chipCtl.waits(), heldSay);
  assert.deepEqual(h.told.at(-1), [heldSay, 'on']);
  const n = h.told.length;
  h.chipCtl.model({ id: 'fable', short: 'Fable', number: 1, pending: 'opus', pendingShort: 'Opus', held: 'turn', heldSay });
  assert.equal(h.told.length, n, 'the same hold is not said twice');
  h.chipCtl.model({ id: 'fable', short: 'Fable', number: 1, pending: 'opus', pendingShort: 'Opus' });
  assert.equal(h.chip.className, 'mchip pending');
  assert.equal(h.chip.getAttribute('aria-label'), 'Switching to Opus. Press to pick again.');
  assert.equal(h.chipCtl.waits(), '');
  assert.match(M.STYLE, /\.mchip\.held/);
});

test('the menu keeps the keyboard when the models door answers after it opened, and Escape closes it wherever the focus fell', async () => {
  const h = harness();
  await h.chipCtl.load();
  let items = [], html = '';
  const made = () => ['fable', 'opus'].map(id => ({ dataset: { model: id }, disabled: false, focus() { h.doc.activeElement = this; } }));
  Object.defineProperty(h.wrap, 'innerHTML', { get: () => html, set: v => { html = v; items = made(); h.doc.activeElement = null; } });
  h.wrap.querySelectorAll = () => items;
  h.wrap.querySelector = sel => (/aria-checked="true"|not\(:disabled\)/.test(sel) ? items[0] : null);
  h.wrap.contains = el => items.includes(el);
  await h.chip.fire('click', {});
  assert.equal(h.chipCtl.menuOpen(), true);
  assert.equal(h.doc.activeElement, items[0], 'drawn again with the door\'s answer, the menu still has the keyboard');
  items[1].focus();
  h.chipCtl.model({ id: 'fable', short: 'Fable', number: 1, pending: '', pendingShort: '' });
  assert.equal(h.doc.activeElement && h.doc.activeElement.dataset.model, 'opus', 'on the same model as before');
  h.doc.activeElement = null;
  let stopped = false;
  await h.doc.fire('keydown', { key: 'Escape', target: null, stopPropagation() { stopped = true; } });
  assert.ok(stopped);
  assert.equal(h.chipCtl.menuOpen(), false);
  assert.ok(h.chip.focused > 0, 'the keyboard goes back to the chip');
  await h.doc.fire('keydown', { key: 'Escape', target: null, stopPropagation() { throw new Error('a closed menu takes no key'); } });
});

test('a refused pick is said as bad; a dimmed model, the ticked one and a click on nothing switch nothing', async () => {
  const h = harness({ answers: { 'orb.switchModel': { ok: false, error: 'No account on this computer has Opus left now, so nothing changed.' } } });
  await h.chipCtl.load();
  await h.chip.fire('click', {});
  await h.wrap.fire('click', { target: target(['[data-model]'], { dataset: { model: 'opus' }, disabled: false }) });
  assert.deepEqual(h.told, [['No account on this computer has Opus left now, so nothing changed.', 'bad']]);
  await h.chip.fire('click', {});
  await h.wrap.fire('click', { target: target(['[data-model]'], { dataset: { model: 'coder' }, disabled: true }) });
  await h.wrap.fire('click', { target: target(['[data-model]'], { dataset: { model: 'fable' }, disabled: false }) });
  assert.equal(h.chipCtl.menuOpen(), false, 'the ticked one only closes the menu');
  await h.wrap.fire('click', { target: target([]) });
  assert.equal(h.calls.filter(c => c[0] === 'orb.switchModel').length, 1);
});

test('the model event dims the chip on the model a switch is on its way to, then moves it and tells the page', async () => {
  const h = harness();
  await h.chipCtl.load();
  h.chipCtl.model({ id: 'fable', short: 'Fable', number: 1, pending: 'opus', pendingShort: 'Opus' });
  assert.equal(h.chip.className, 'mchip pending');
  assert.match(h.chip.innerHTML, />Opus</, 'while a switch is on its way the chip names the model it goes to');
  assert.equal(h.chip.getAttribute('aria-label'), 'Switching to Opus. Press to pick again.');
  h.chipCtl.model({ id: 'opus', short: 'Opus', number: 2, pending: '', pendingShort: '', say: 'Now on Opus, in the same chat.', tone: 'on' });
  assert.equal(h.chip.className, 'mchip bare');
  assert.deepEqual(h.told.at(-1), ['Now on Opus, in the same chat.', 'on']);
  assert.deepEqual(h.changed.at(-1), { id: 'opus', short: 'Opus', number: 2, pending: '', pendingShort: '', say: 'Now on Opus, in the same chat.', tone: 'on' });
  const missed = 'The switch to Sonnet did not take. Try again from the model menu beside its name.';
  h.chipCtl.model({ id: 'opus', short: 'Opus', number: 2, pending: '', say: missed, tone: 'bad' });
  assert.deepEqual(h.told.at(-1), [missed, 'bad']);
  for (const bad of [null, 'opus', {}, { id: 7 }]) h.chipCtl.model(bad);
  assert.match(h.chip.getAttribute('aria-label'), /The model, Opus\./, 'an event it cannot read changes nothing');
});

test('a page that shows another model than the one its orb runs (loaded again after a switch) is told, so it follows', async () => {
  const h = harness();
  h.chipCtl.show({ id: 'sonnet', short: 'Sonnet', color: '#2563eb' });
  await h.chipCtl.load();
  assert.deepEqual(h.changed, [{ id: 'fable', short: 'Fable', pending: '', pendingShort: '' }]);
  await h.chipCtl.load();
  assert.equal(h.changed.length, 1, 'the same model again tells nothing');
});

test('with no door to ask, the chip shows the model the page gives it', async () => {
  const h = harness({ answers: { 'orb.models': null }, named: true });
  h.chipCtl.show({ id: 'sonnet', short: 'Sonnet', color: '#2563eb' });
  await h.chipCtl.load();
  assert.match(h.chip.innerHTML, />Sonnet</);
  assert.equal(h.chip.getAttribute('aria-label'), 'The model, Sonnet. Press to switch it in the same chat.');
});

test('Up and Down move the keyboard between the models that can be picked, round and round', async () => {
  const h = harness();
  await h.chipCtl.load();
  await h.chip.fire('click', {});
  const items = [0, 1, 2].map(i => ({ i, focus() { h.doc.activeElement = this; } }));
  h.wrap.querySelectorAll = () => items;
  h.doc.activeElement = items[2];
  let prevented = 0;
  const key = k => h.wrap.fire('keydown', { key: k, preventDefault() { prevented += 1; }, stopPropagation() {} });
  await key('ArrowDown');
  assert.equal(h.doc.activeElement, items[0]);
  await key('ArrowUp');
  assert.equal(h.doc.activeElement, items[2]);
  await key('Home');
  assert.equal(h.doc.activeElement, items[0]);
  await key('End');
  assert.equal(h.doc.activeElement, items[2]);
  assert.equal(prevented, 4);
  await key('Tab');
  assert.equal(h.chipCtl.menuOpen(), false, 'Tab leaves the menu and closes it');
});

test('createModelChip refuses a page it cannot wire, and every word it says is a full sentence', () => {
  assert.throws(() => M.createModelChip({}), /needs its page/);
  assert.throws(() => M.createModelChip(null), /needs its page/);
  for (const s of Object.values(M.WORDS)) assert.ok(isFullSentence(s) || /^[A-Z][a-z ]+$/.test(s), s);
});
