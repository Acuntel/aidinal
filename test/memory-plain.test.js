'use strict';
// An orb with a step waiting for free memory (CTX decision 12): its Plain feed's foot says "Waiting for free memory."
// beside the jiggling drop, and nothing else: the running step it stands for is not drawn as well, and no other status
// words are added. Once the step runs, the foot names it again. web/plain-feed.js createView's draw, on a fake page.
const test = require('node:test');
const assert = require('node:assert/strict');
const FEED = require('../web/plain-feed.js');
const WATER = require('../lib/water.js');

const items = [
  { id: 'y1', t: 1, k: 'you', text: 'Run the tests.' },
  { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Read the test plan' },
  { id: 's2', t: 3, k: 'step', dot: 'run', text: 'Running the tests' },
];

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

const viewOn = page => FEED.createView({ el: page.el, doc: page.doc, water: WATER, still: () => false, color: () => [159, 180, 172], jiggle: () => 0.4 });

test('while a step waits for memory the foot says only that, beside the jiggling drop, and the waiting step is not drawn twice', () => {
  const page = fakePage();
  const view = viewOn(page);
  view.set(items);
  view.draw({ working: true, memoryWait: true, visible: true });
  assert.equal(FEED.WORDS.memoryWait, 'Waiting for free memory.');
  assert.equal(page.parts['.fd-now'].hidden, false);
  assert.equal(page.parts['.fd-doing'].textContent, 'Waiting for free memory.');
  assert.doesNotMatch(page.parts['.fd'].innerHTML, /Running the tests/);
  assert.match(page.parts['.fd'].innerHTML, /Read the test plan/);
  assert.equal(page.frames.length, 1, 'the drop runs its frames');
});

test('a wait shows even before a status says working, and with nothing in the feed', () => {
  const page = fakePage();
  const view = viewOn(page);
  view.draw({ working: false, memoryWait: true, visible: true });
  assert.equal(page.parts['.fd-now'].hidden, false);
  assert.equal(page.parts['.fd-doing'].textContent, 'Waiting for free memory.');
});

test('without a memory wait the foot is as before: the running step while it works, nothing once it is done', () => {
  const page = fakePage();
  const view = viewOn(page);
  view.set(items);
  view.draw({ working: true, memoryWait: false, visible: true });
  assert.equal(page.parts['.fd-doing'].textContent, 'Running the tests');
  view.draw({ working: false, visible: true });
  assert.equal(page.parts['.fd-now'].hidden, true);
  assert.equal(page.parts['.fd-doing'].textContent, '');
});
