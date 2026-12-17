'use strict';
// The phone page with its terminal (web/phone.js around web/phone-term.js, here a stand-in that counts what the page
// asks of it). A slash command sent from Plain switches that orb to its Terminal, on the home's main orb and on your own
// orb's sheet: the terminal view for that orb is made and put in the slot that shows, and only then is the slash event
// sent, so the view can come into sight and fit (web/phone-term.js hears it). Words left in a terminal's one-line box are
// kept by orb, when its tab changes and for a reload for a new shell, and go back in that orb's box when its terminal
// opens again, and a reload waits while the terminal's keys are on their way. Every word and id here is made up; nothing is drawn or sent.
const test = require('node:test');
const assert = require('node:assert/strict');

// web/phone.js finds the terminal on the page's global before it is loaded, as in a browser.
const log = [], views = [];
globalThis.AidinalPhoneTerm = Object.freeze({
  createTermView(o) {
    const v = { orb: o.orb, main: o.main === true, line: o.line, slots: [], stopped: false, words: o.line || '', busy: false };
    views.push(v);
    return {
      el: {},
      mount: slot => { if (slot) { v.slots.push(slot); log.push(`mount ${o.orb} in ${slot.part}`); } },
      fit: () => true, words: () => v.words, busy: () => v.busy,
      stop: () => { v.stopped = true; log.push(`stop ${o.orb}`); },
    };
  },
});
const page = require('../web/phone.js');
const update = require('../web/phone-update.js');
const { bootPage } = require('./fixtures/phone/fake-page');
const { madeUpState } = require('./fixtures/phone/stand-ins');

const flushAll = async b => { for (let i = 0; i < 3; i++) await b.flush(); };
const says = b => b.fetches.filter(c => c.url === '/api/phone/say');

// The made-up page's parts find their terminal slot when their HTML holds one, as a browser's would.
function withSlots(b) {
  for (const k of ['chat', 'sheet']) {
    const part = b.parts[k], own = part.querySelector, slot = { part: k };
    part.querySelector = sel => (sel === '.term-slot' ? (/class="term-slot"/.test(part.innerHTML) ? slot : null) : own(sel));
  }
  return b;
}

function kit({ stored = {}, tab = 'plain' } = {}) {
  log.length = 0;
  views.length = 0;
  const store = new Map(Object.entries(stored)), listeners = [];
  let reloads = 0;
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  const sw = { controller: { state: 'activated' }, addEventListener: (type, fn) => { if (type === 'controllerchange') listeners.push(fn); }, register: () => Promise.resolve({ update: () => Promise.resolve() }) };
  const b = withSlots(bootPage({
    doc: { createElement: () => ({}), dispatchEvent: e => { log.push(`${e.type} ${e.detail.orb}`); return true; } },
    win: { CustomEvent, navigator: { serviceWorker: sw }, location: { reload: () => { reloads += 1; } },
      localStorage: { getItem: k => (k === 'aidinal-phone-tab' ? tab : null), setItem() {} },
      sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } },
  }));
  return { b, store, change: () => listeners.forEach(fn => fn({})), reloads: () => reloads };
}

async function online(b) {
  await flushAll(b);
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await flushAll(b);
}

test('a slash command from the home\'s box opens the main orb\'s terminal in the home\'s slot, then tells the terminal', async () => {
  const { b } = kit();
  await online(b);
  assert.deepEqual(views, [], 'Plain shows: no terminal yet');
  b.say('/model');
  await flushAll(b);
  says(b)[0].answer(200, { ok: true, id: 5, queued: false });
  await flushAll(b);
  assert.deepEqual(views.map(v => [v.orb, v.main, v.stopped]), [['main', true, false]]);
  assert.deepEqual(log, ['mount main in chat', `${page.SLASH_EVENT} main`], 'the view is on the page before it hears the slash command');
  assert.match(b.parts.chat.innerHTML, /class="term-slot" data-term="main"/);
});

test('a slash command from your own orb\'s sheet opens that orb\'s terminal in the sheet; one that fails opens nothing', async () => {
  const { b } = kit();
  await online(b);
  b.tap({ act: 'orb', orb: '0' });
  await flushAll(b);
  b.tell('o1', '/compact');
  await flushAll(b);
  says(b)[0].answer(500, { error: 'That did not work on the computer. Try again in a moment.' });
  await flushAll(b);
  assert.deepEqual(views, [], 'not sent: the sheet stays on Plain');
  b.tap({ act: 'resend', pending: 'p1' });
  await flushAll(b);
  says(b)[1].answer(200, { ok: true, queued: false });
  await flushAll(b);
  assert.deepEqual(views.map(v => [v.orb, v.main]), [['o1', false]]);
  assert.deepEqual(log, ['mount o1 in sheet', `${page.SLASH_EVENT} o1`]);
  assert.match(b.parts.sheet.innerHTML, /class="term-slot" data-term="o1"/);
});

test('words left in a terminal\'s one-line box are kept by orb for a reload for a new shell, and a reload waits for keys on their way', async () => {
  const k = kit({ tab: 'term' });
  await online(k.b);
  assert.deepEqual(views.map(v => [v.orb, v.line]), [['main', '']], 'the home opens on Terminal with an empty box');
  views[0].busy = true;
  k.change();
  assert.equal(k.reloads(), 0, 'keys are on their way to the terminal');
  views[0].busy = false;
  views[0].words = 'git log --oneline';
  k.b.p.updater.check();
  assert.equal(k.reloads(), 1, 'sent: the new shell comes in');
  assert.deepEqual(JSON.parse(k.store.get(update.KEYS.kept)).lines, { main: 'git log --oneline' });
});

test('after the reload the words go back in their orb\'s box the first time its terminal opens, and are kept again until then', async () => {
  const kept = JSON.stringify({ at: Date.now(), say: '', drafts: {}, sheet: null, lines: { main: 'git log --oneline', o1: '/model' } });
  const k = kit({ tab: 'term', stored: { [update.KEYS.kept]: kept } });
  await online(k.b);
  assert.deepEqual(views.map(v => [v.orb, v.line]), [['main', 'git log --oneline']]);
  views[0].words = '';   // sent from its box
  k.b.tap({ act: 'main-tab', tab: 'plain' });
  k.b.tap({ act: 'main-tab', tab: 'term' });
  assert.deepEqual(views.map(v => [v.orb, v.line]), [['main', 'git log --oneline'], ['main', '']], 'put back once');
  k.change();
  assert.deepEqual(JSON.parse(k.store.get(update.KEYS.kept)).lines, { o1: '/model' }, 'the orb not opened yet keeps its words; the main orb\'s box is empty now');
});

test('words left in a terminal\'s box when its tab changes go back the next time that orb\'s terminal opens', async () => {
  const { b } = kit({ tab: 'term' });
  await online(b);
  views[0].words = 'git status';
  b.tap({ act: 'main-tab', tab: 'plain' });
  assert.equal(views[0].stopped, true);
  b.tap({ act: 'main-tab', tab: 'term' });
  assert.deepEqual(views.map(v => [v.orb, v.line]), [['main', ''], ['main', 'git status']]);
  views[1].words = '   ';
  b.tap({ act: 'main-tab', tab: 'plain' });
  b.tap({ act: 'main-tab', tab: 'term' });
  assert.equal(views[2].line, '', 'an empty box keeps nothing');
});
