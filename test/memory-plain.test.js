'use strict';
// An orb with a step waiting for free memory (CTX decision 12): its Plain feed's foot says "Waiting for free memory."
// beside the jiggling drop, and nothing else: the running step it stands for is not drawn as well, and no other status
// words are added. Once the step runs, the foot names it again. web/plain-feed.js footOf, the page's drop included.
const test = require('node:test');
const assert = require('node:assert/strict');
const FEED = require('../web/plain-feed.js');
const WATER = require('../lib/water.js');

const items = [
  { id: 'y1', t: 1, k: 'you', text: 'Run the tests.' },
  { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Read the test plan' },
  { id: 's2', t: 3, k: 'step', dot: 'run', text: 'Running the tests' },
];

test('the foot while a step waits for memory: the one sentence, the drop, and the step it stands for left out', () => {
  assert.equal(FEED.WORDS.memoryWait, 'Waiting for free memory.');
  assert.deepEqual(FEED.footOf(items, { working: true, memoryWait: true }), { shown: true, words: 'Waiting for free memory.', skip: 's2' });
  assert.deepEqual(FEED.footOf(items, { working: false, memoryWait: true }), { shown: true, words: 'Waiting for free memory.', skip: 's2' }, 'a wait shows even before a status says working');
  assert.deepEqual(FEED.footOf([], { memoryWait: true }), { shown: true, words: 'Waiting for free memory.', skip: '' });
});

test('the foot without a memory wait is as before: the running step while it works, nothing when it is done', () => {
  assert.deepEqual(FEED.footOf(items, { working: true }), { shown: true, words: 'Running the tests', skip: 's2' });
  assert.deepEqual(FEED.footOf(items, { working: false }), { shown: false, words: '', skip: '' });
  assert.deepEqual(FEED.footOf([...items, { id: 'e', t: 4, k: 'end', dot: 'ok', text: 'Done.' }], { working: true }), { shown: false, words: '', skip: '' });
  assert.deepEqual(FEED.footOf(items, null), { shown: false, words: '', skip: '' });
});

// A page just big enough for createView: the elements it reads, a frame clock that records, and no drawing.
function fakePage() {
  const frames = [];
  const make = () => ({ hidden: false, textContent: '', innerHTML: '', classList: { toggle() {}, contains: () => false }, addEventListener() {},
    getContext: () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } }) });
  const parts = { '.fd': make(), '.fd-now': make(), '.fd-doing': make(), '.fd-latest': make(), '.fd-drop': make() };
  const el = { ...make(), scrollTop: 0, scrollHeight: 0, clientHeight: 0, querySelector: s => parts[s], scrollTo() {} };
  const doc = { getElementById: () => ({}), createElement: () => ({}), head: { append() {} },
    defaultView: { requestAnimationFrame: fn => { frames.push(fn); return frames.length; }, cancelAnimationFrame() {}, devicePixelRatio: 1 } };
  return { el, doc, parts, frames };
}

test('in the page the drop jiggles beside the memory sentence while the orb shows Plain', () => {
  const page = fakePage();
  const view = FEED.createView({ el: page.el, doc: page.doc, water: WATER, still: () => false, color: () => [159, 180, 172], jiggle: () => 0.4 });
  view.set(items);
  view.draw({ working: true, memoryWait: true, visible: true });
  assert.equal(page.parts['.fd-now'].hidden, false);
  assert.equal(page.parts['.fd-doing'].textContent, 'Waiting for free memory.');
  assert.doesNotMatch(page.parts['.fd'].innerHTML, /Running the tests/, 'the waiting step is not drawn twice');
  assert.equal(page.frames.length, 1, 'the drop runs its frames');
  view.draw({ working: true, memoryWait: false, visible: true });
  assert.equal(page.parts['.fd-doing'].textContent, 'Running the tests');
});
