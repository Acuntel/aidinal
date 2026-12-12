'use strict';
// The open orb's account pill and menu, wired to its page (web/orb-account.js, moved out of orb.html): what it asks the
// account doors, the pill and the menu it draws through web/viewer.js, a switch asked for and said in the orb's own line,
// and the menu closed by Escape, a press outside it or a pick. A small made-up page stands in for the DOM, so all of it
// runs under Node.
const test = require('node:test');
const assert = require('node:assert/strict');
const VIEW = require('../web/viewer.js');
const { createAccount, ACCOUNT_MS } = require('../web/orb-account.js');

const ACCOUNTS = { current: 'pat-1', items: [
  { id: 'pat-1', label: 'Pat Max 1', owner: 'pat', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: '' },
  { id: 'pat-2', label: 'Pat Max 2', owner: 'pat', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: '' }] };
const ME = { id: 'pat', name: 'Pat', color: '#8ccbff' };

// A made-up element: its words, whether it is hidden, its attributes, its listeners and where it sits.
function element(name) {
  const listeners = {};
  return {
    name, hidden: false, innerHTML: '', attrs: {}, focused: 0, top: 0, bottom: 0, dataset: {}, disabled: false,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; },
    focus() { this.focused += 1; }, getBoundingClientRect() { return { top: this.top, bottom: this.bottom }; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    async fire(type, e) { for (const fn of listeners[type] || []) await fn(e); },
    querySelector: () => null, querySelectorAll: () => [], closest: () => null,
  };
}

function page() {
  const classes = new Set(), els = { '#acct': element('pill'), '#acwrap': element('menu'), '.views': element('views') };
  els['#acwrap'].hidden = true;
  const docListeners = {};
  const doc = {
    body: { classList: { contains: c => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
    querySelector: sel => els[sel] || null, activeElement: null,
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
    async fire(type, e) { for (const fn of docListeners[type] || []) await fn(e); },
  };
  return { doc, els, classes };
}

// A target inside the page: closest answers for the selectors it is inside.
const target = (inside, el = {}) => ({ ...el, closest: sel => (sel.split(',').some(s => inside.includes(s.trim())) ? el : null) });

function harness(opts = {}) {
  const p = page(), calls = [], told = [], timers = [], changed = [];
  const answers = { 'orb.accounts': ACCOUNTS, 'orb.usage': null, 'people.colors': { people: [ME] }, 'orb.switchAccount': { ok: true, did: 'resumed' }, ...opts.answers };
  const call = async (name, payload) => { calls.push([name, payload]); return Object.hasOwn(answers, name) ? answers[name] : null; };
  const account = createAccount({
    doc: p.doc, call, view: VIEW, local: () => opts.local === true, open: () => opts.open !== false, me: () => ME, tell: (t, c) => told.push([t, c]),
    changed: () => changed.push(p.classes.has('has-account')), timers: { set: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clear: () => {} },
  });
  return { ...p, calls, told, timers, changed, account };
}

test('a Claude orb asks the account doors, draws its pill, says the foot changed, and asks again every minute while open', async () => {
  const h = harness();
  await h.account.load();
  assert.deepEqual(h.calls.map(c => c[0]).sort(), ['orb.accounts', 'orb.usage', 'people.colors']);
  assert.match(h.els['#acct'].innerHTML, /Pat Max 1/);
  assert.equal(h.els['#acct'].hidden, false);
  assert.ok(h.classes.has('has-account'));
  assert.deepEqual(h.changed, [true], 'the meter and Plain are told once the pill comes');
  assert.equal(h.timers.at(-1).ms, ACCOUNT_MS);
  await h.timers.at(-1).fn();
  assert.equal(h.calls.filter(c => c[0] === 'orb.accounts').length, 2, 'asked again while open');
});

test('a local model has no account: no door is asked, no pill shows, and its menu stays shut', async () => {
  const h = harness({ local: true });
  await h.account.load();
  assert.deepEqual(h.calls, []);
  assert.equal(h.els['#acct'].hidden, true);
  assert.equal(h.classes.has('has-account'), false);
  assert.deepEqual(h.changed, [], 'nothing changed at the foot');
  assert.equal(h.account.menuOpen(), false);
});

test('a folded orb is not asked again when the minute is up', async () => {
  const h = harness({ open: false });
  await h.account.load();
  const asked = h.calls.length;
  await h.timers.at(-1).fn();
  assert.equal(h.calls.length, asked);
});

test('the pill opens the menu with the accounts, and pressing it again or outside the menu closes it', async () => {
  const h = harness();
  await h.account.load();
  h.els['#acwrap'].top = 40; h.els['.views'].bottom = 60;
  await h.els['#acct'].fire('click', {});
  assert.equal(h.account.menuOpen(), true);
  assert.match(h.els['#acwrap'].innerHTML, /data-account="pat-2"/);
  assert.equal(h.els['#acct'].getAttribute('aria-expanded'), 'true');
  assert.ok(h.classes.has('menu-open') && h.classes.has('menu-over'), 'a tall menu covers Plain and Terminal, which step aside');
  await h.els['#acct'].fire('click', {});
  assert.equal(h.account.menuOpen(), false);
  assert.equal(h.classes.has('menu-open'), false);
  await h.els['#acct'].fire('click', {});
  await h.doc.fire('pointerdown', { target: target(['#acwrap']) });
  assert.equal(h.account.menuOpen(), true, 'a press in the menu keeps it');
  await h.doc.fire('pointerdown', { target: target([]) });
  assert.equal(h.account.menuOpen(), false, 'a press outside closes it');
});

test('picking another account asks for the switch, closes the menu, says what it did in the orb\'s line, and reads the doors again', async () => {
  const h = harness();
  await h.account.load();
  await h.els['#acct'].fire('click', {});
  const item = { dataset: { account: 'pat-2' }, disabled: false, getAttribute: () => 'false' };
  await h.els['#acwrap'].fire('click', { target: target(['[data-account]'], item) });
  assert.deepEqual(h.calls.find(c => c[0] === 'orb.switchAccount'), ['orb.switchAccount', { account: 'pat-2' }]);
  assert.equal(h.account.menuOpen(), false);
  assert.deepEqual(h.told, [['The orb is starting again on that account, on the same chat.', 'on']]);
  assert.ok(h.els['#acct'].focused > 0, 'the keyboard goes back to the pill');
  assert.equal(h.calls.filter(c => c[0] === 'orb.accounts').length, 3, 'at the start, when the menu opened, and after the switch');
});

test('a refused switch is said as bad; the ticked account, a dimmed one and a click on nothing switch nothing', async () => {
  const h = harness({ answers: { 'orb.switchAccount': { error: 'That account is busy.' } } });
  await h.account.load();
  await h.els['#acct'].fire('click', {});
  await h.els['#acwrap'].fire('click', { target: target(['[data-account]'], { dataset: { account: 'pat-2' }, disabled: false, getAttribute: () => 'false' }) });
  assert.deepEqual(h.told, [['That account is busy.', 'bad']]);
  await h.els['#acct'].fire('click', {});
  await h.els['#acwrap'].fire('click', { target: target(['[data-account]'], { dataset: { account: 'pat-1' }, disabled: false, getAttribute: () => 'true' }) });
  assert.equal(h.account.menuOpen(), false, 'the ticked one only closes the menu');
  await h.els['#acwrap'].fire('click', { target: target(['[data-account]'], { dataset: { account: 'pat-2' }, disabled: true, getAttribute: () => 'false' }) });
  await h.els['#acwrap'].fire('click', { target: target([]) });
  assert.equal(h.calls.filter(c => c[0] === 'orb.switchAccount').length, 1);
});

test('Limits opens and closes the limit lines in place; Escape closes the menu and gives the keyboard to the pill', async () => {
  const h = harness();
  await h.account.load();
  await h.els['#acct'].fire('click', {});
  const limits = element('limits');
  h.els['#acwrap'].querySelector = sel => (sel === '#acwrap [data-act="limits"]' || sel === '[data-act="limits"]' ? limits : null);
  h.doc.querySelector = (orig => sel => (sel === '#acwrap [data-act="limits"]' ? limits : orig(sel)))(h.doc.querySelector);
  await h.els['#acwrap'].fire('click', { target: target(['[data-act="limits"]']) });
  assert.equal(h.account.menuOpen(), true);
  assert.equal(limits.focused, 1, 'the keyboard stays on Limits');
  let stopped = false;
  await h.els['#acwrap'].fire('keydown', { key: 'Escape', stopPropagation: () => { stopped = true; }, preventDefault() {} });
  assert.ok(stopped);
  assert.equal(h.account.menuOpen(), false);
  h.account.close();
  assert.equal(h.account.menuOpen(), false, 'closing a shut menu is fine');
});

test('createAccount refuses a page it cannot wire', () => {
  assert.throws(() => createAccount({}), /needs its page/);
  assert.throws(() => createAccount(null), /needs its page/);
});
