'use strict';
// Your orbs as water drops on the phone (web/phone-drops.js, moved out of web/phone.js by RM0 with no change): the row's
// HTML (each orb's name, its count and its whole sentence for a screen reader, a teammate's name in their colour), each
// drop's colour, and drawing them: the working ones on every frame, only while the page is seen and online and motion
// is welcome. The cases are the ones web/phone.js was checked with, run on the module itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const drops = require('../web/phone-drops.js');
const page = require('../web/phone.js');
const { onlineUi, deepFreeze, madeUpState, sats } = require('./fixtures/phone/stand-ins');
const { renderCases } = require('./fixtures/phone/render-cases');

const FRAME_MS = 1000 / 60;

test('web/phone.js draws the orbs row exactly as web/phone-drops.js does, for every page it is checked over', () => {
  for (const c of renderCases()) {
    const ui = c.ui || {};
    const s = ui.state && ui.mode !== 'pair' ? ui.state : null;
    assert.equal(page.render(c.ui).orbs, s ? drops.orbsHtml(s) : '', c.name);
  }
  assert.equal(page.dropColor, drops.dropColor, 'web/phone.js still gives the same dropColor');
});

test('each orb shows its count under its name, and its label says the whole sentence', () => {
  const out = drops.orbsHtml(deepFreeze(madeUpState()));
  assert.match(out, /<span class="count" aria-hidden="true">3 running<\/span>/, '2 agents and 1 shell running');
  assert.equal((out.match(/class="count"/g) || []).length, 1, 'an orb with no agents or shells shows no count');
  assert.match(out, /aria-label="Estimates\. Working\. 2 agents and 1 shell running\."/);
  const doneOnly = madeUpState({ own: [{ id: 'o9', name: 'Notes', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'done', sats: sats(0, 2, 0, 1), at: 1 }], peers: [] });
  const quiet = drops.orbsHtml(deepFreeze(doneOnly));
  assert.match(quiet, /<span class="count" aria-hidden="true">3 done<\/span>/, 'nothing runs: how many are done');
  assert.match(quiet, /aria-label="Notes\. Done\. 2 agents and 1 shell done\."/);
  assert.equal(drops.orbsHtml(madeUpState({ own: [], peers: [] })), '<p class="empty">No orbs are open in this space.</p>');
});

test('a teammate\'s orb carries its owner\'s name in their colour; your own carry none', () => {
  const out = drops.orbsHtml(deepFreeze(madeUpState()));
  assert.match(out, /<li class="orb is-working theirs">[^]*?<\/button><span class="name">Owner report<\/span><span class="owner" style="--who:#e3a6ff" aria-hidden="true">Brady<\/span>/);
  assert.equal((out.match(/class="owner"/g) || []).length, 1);
  assert.match(out, /aria-label="Owner report\. Brady&#39;s orb\. Working\."/);
  const odd = drops.orbsHtml(madeUpState({ peers: [{ id: 'b1', owner: 'brady', ownerName: '', name: 'Owner report', workspace: 'restomo', state: 'idle', model: { id: 'sonnet', name: 'Sonnet' }, at: 1 }], colors: {} }));
  assert.match(odd, /<span class="owner" style="--who:#8fa59a" aria-hidden="true">brady<\/span>/, 'no name or colour known: their id, in the plain colour');
});

test('an orb\'s drop is its own glass, else its model\'s colour, else the plain one', () => {
  assert.equal(drops.dropColor({ glass: '#7cc61d', model: { color: '#D97757' } }), '#7cc61d');
  assert.equal(drops.dropColor({ glass: 'url(x)', model: { color: '#D97757' } }), '#D97757');
  for (const bad of [null, {}, { glass: 7, model: 'x' }]) assert.equal(drops.dropColor(bad), '#64748B', JSON.stringify(bad));
});

// A made-up page for the drops: canvases that answer getContext, a water that counts what it draws, frames by hand.
function madeUp({ orbs, online = true, reduced = false } = {}) {
  const frames = new Map();
  let frameId = 0, draws = 0, glows = 0;
  const win = { devicePixelRatio: 1, requestAnimationFrame: fn => { frameId += 1; frames.set(frameId, fn); return frameId; }, cancelAnimationFrame: id => frames.delete(id),
    AidinalWater: { ANGLES: [], waterBody: () => ({}), drawWater: () => { draws += 1; return []; }, drawGlow: () => { glows += 1; } } };
  const doc = { hidden: false };
  const canvas = i => ({ dataset: { drop: String(i) }, getContext: () => ({}) });
  const parts = { orbs: { querySelectorAll: () => orbs.map((o, i) => canvas(i)) }, net: { querySelectorAll: sel => (sel === 'canvas[data-cold]' ? [{ dataset: {}, getContext: () => ({}) }] : []) } };
  const d = drops.createDrops({ win, doc, reduced, parts: () => parts, orbs: () => orbs, live: () => online });
  return { d, doc, frame: at => { const due = [...frames.values()]; frames.clear(); due.forEach(fn => fn(at)); }, frames, count: () => ({ draws, glows }) };
}

test('a working orb\'s water is drawn on every animation frame, as smooth as the screen allows', () => {
  const m = madeUp({ orbs: [{ id: 'o1', owner: 'sam', state: 'working' }, { id: 'o2', owner: 'sam', state: 'done' }] });
  m.d.drawAll();
  assert.deepEqual(m.count(), { draws: 3, glows: 2 }, 'both orbs and the cold drop, each orb with its glow');
  m.d.loop();
  for (let i = 1; i <= 12; i++) m.frame(1000 + i * FRAME_MS);
  assert.equal(m.count().draws, 3 + 12, 'one working orb, drawn on each of 12 frames');
});

test('no frames run while no orb works, the page is hidden or offline, or motion is not welcome', () => {
  for (const [why, o, hide] of [['none works', { orbs: [{ id: 'o1', state: 'done' }] }], ['offline', { orbs: [{ id: 'o1', state: 'working' }], online: false }],
    ['reduced motion', { orbs: [{ id: 'o1', state: 'working' }], reduced: true }], ['hidden', { orbs: [{ id: 'o1', state: 'working' }] }, true]]) {
    const m = madeUp(o);
    if (hide) m.doc.hidden = true;
    m.d.loop();
    assert.equal(m.frames.size, 0, why);
  }
  const m = madeUp({ orbs: [{ id: 'o1', state: 'working' }] });
  m.d.loop();
  assert.equal(m.frames.size, 1);
  m.doc.hidden = true;
  m.d.loop();
  assert.equal(m.frames.size, 0, 'a hidden page stops the frame it asked for');
});

test('without the water or a canvas that draws, nothing is drawn and nothing throws', () => {
  const d = drops.createDrops({ win: { devicePixelRatio: 1 }, doc: { hidden: false }, reduced: false, parts: () => ({ orbs: { querySelectorAll: () => [{ dataset: { drop: '0' }, getContext: () => null }] }, net: { querySelectorAll: () => [] } }),
    orbs: () => [{ id: 'o1', state: 'working' }], live: () => true });
  assert.doesNotThrow(() => d.drawAll());
  assert.ok(Object.isFrozen(drops));
  assert.equal(page.render(onlineUi(madeUpState())).orbs, drops.orbsHtml(madeUpState()));
});
