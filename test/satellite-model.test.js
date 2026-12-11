'use strict';
// lib/satellite-model.js: every satellite as a water drop around its orb. Its Plain fields, the colour of its glass
// (its own model's colour from models.json, else the orb's), where every drop sits on rings of 10, 16, 22 and more
// around the glass (running first, children beside their parent, sizes shrinking ring by ring, no cap), which drop a
// point falls on, and how much room the window needs around the orb for them, never more than the work area has.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const copy = require('../lib/copy.js');
const M = require('../lib/satellite-model.js');
const MODELS = require('../models.json');

const FILE = path.join(__dirname, '..', 'lib', 'satellite-model.js');
// lib/place.js: the small orb's window is 230 by 204 with its glass (116) centred 15 px above the middle.
const SMALL = Object.freeze({ glass: 116, base: { width: 230, height: 204 }, center: { x: 115, y: 87 }, area: { width: 1920, height: 1040 } });
const OPEN = Object.freeze({ glass: 518, base: { width: 588, height: 618 }, center: { x: 294, y: 294 }, area: { width: 1920, height: 1040 } });

let n = 0;
const sat = (fields = {}) => ({ id: `s${++n}`, kind: 'agent', parent: '', monitor: false, state: 'running', bg: false, say: 'Look through the code', type: '',
  model: '', step: '', done: [], touching: { files: [] }, startedAt: 1000, endedAt: 0, ...fields });
const many = (count, fields) => Array.from({ length: count }, () => sat(fields));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const byId = drops => new Map(drops.map(d => [d.id, d]));

test('every satellite gets a drop, on rings of 10, 16, 22 and more, with shrinking sizes and no cap', () => {
  for (const count of [1, 9, 10, 11, 26, 48, 100, 500]) {
    const sats = many(count);
    const { drops } = M.layout(sats, SMALL);
    assert.equal(drops.length, count, `${count} satellites, ${count} drops`);
    assert.deepEqual(new Set(drops.map(d => d.id)), new Set(sats.map(s => s.id)));
  }
  const { drops } = M.layout(many(100), OPEN);
  const rings = drops.reduce((acc, d) => { acc[d.ring] = (acc[d.ring] || 0) + 1; return acc; }, []);
  assert.deepEqual(rings, [10, 16, 22, 28, 24]);
  assert.deepEqual([0, 1, 2, 3].map(M.ringHolds), [10, 16, 22, 28]);
  const size = ring => drops.find(d => d.ring === ring).r;
  const away = ring => Math.hypot(drops.find(d => d.ring === ring).x, drops.find(d => d.ring === ring).y);
  for (let k = 1; k < rings.length; k++) {
    assert.ok(size(k) < size(k - 1), `ring ${k} drops are smaller than ring ${k - 1}'s`);
    assert.ok(away(k) > away(k - 1), `ring ${k} is further out than ring ${k - 1}`);
  }
  assert.ok(drops.every(d => drops.filter(o => o.ring === d.ring).every(o => o.r === d.r)), 'one size on each ring');
  for (const geometry of [SMALL, OPEN]) {
    const placed = M.layout(many(60), geometry).drops;
    const glass = geometry.glass / 2;
    assert.ok(placed.every(d => Math.hypot(d.x, d.y) - d.r > glass), 'every drop is outside the glass');
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) assert.ok(dist(placed[i], placed[j]) >= placed[i].r + placed[j].r, `drops ${i} and ${j} do not overlap`);
    }
    // The orb's title sits under the glass: the side straight down stays clear of drops.
    assert.ok(placed.every(d => Math.PI - Math.abs(Math.atan2(d.x, -d.y)) >= M.CLEAR / 2), 'the title under the glass stays clear');
  }
});

test('running drops come first, from the top of the first ring', () => {
  const sats = [...many(4, { state: 'done', endedAt: 2000 }), ...many(3, { state: 'running' }), sat({ state: 'failed', endedAt: 2000 }), ...many(2, { state: 'running', kind: 'shell' })];
  const { drops } = M.layout(sats, SMALL);
  assert.deepEqual(drops.slice(0, 5).map(d => d.running), [true, true, true, true, true]);
  assert.ok(drops.slice(5).every(d => !d.running));
  assert.ok(drops.slice(0, 5).every(d => d.ring === 0));
  assert.deepEqual(drops.map(d => d.slot), drops.map((d, i) => i), 'drops come in slot order');
  // The running ones keep the order the status gave them.
  assert.deepEqual(drops.slice(0, 5).map(d => d.id), sats.filter(s => s.state === 'running').map(s => s.id));
});

test('children sit beside their parent drop: a workflow\'s agents follow it, and a sub-agent\'s shell follows the agent', () => {
  const flow = sat({ kind: 'workflow', say: 'Review the change' });
  const agents = many(30, { parent: flow.id, kind: 'agent' });
  const lone = sat({ kind: 'agent', say: 'Read the docs' });
  const agent = sat({ kind: 'agent', state: 'done', endedAt: 1500 });
  const shell = sat({ kind: 'shell', parent: agent.id, state: 'running' });
  const orphan = sat({ kind: 'shell', parent: 'gone' });
  const done = many(2, { state: 'done', endedAt: 1600 });
  const sats = [...done, agent, lone, flow, ...agents, shell, orphan];
  const { drops } = M.layout(sats, OPEN);
  assert.equal(drops.length, sats.length);
  const at = byId(drops), order = drops.map(d => d.id);
  const follows = (child, before) => order.indexOf(child.id) === order.indexOf(before.id) + 1;
  assert.ok(follows(agents[0], flow), 'the first agent is right after its workflow');
  agents.slice(1).forEach((a, i) => assert.ok(follows(a, agents[i]), `agent ${i + 1} is right after agent ${i}`));
  assert.ok(follows(shell, agent), 'the shell is right after its agent');
  assert.ok(at.get(agent.id).running === false && at.get(shell.id).running, 'a done agent with a running shell moves up with it');
  assert.ok(order.indexOf(agent.id) < order.indexOf(done[0].id), 'a group with anything running comes before the finished ones');
  assert.equal(at.get(orphan.id).parent, '', 'a child whose parent is gone stands alone');
  // Beside means next to each other on a ring, or the next ring over where a ring is full.
  const step = d => (2 * Math.PI - M.CLEAR) / M.ringHolds(d.ring);
  const angle = d => Math.atan2(d.x, -d.y);
  for (const [child, before] of [[agents[0], flow], [shell, agent], ...agents.slice(1).map((a, i) => [a, agents[i]])]) {
    const c = at.get(child.id), b = at.get(before.id);
    const near = c.ring === b.ring ? Math.abs(Math.abs(angle(c) - angle(b)) - step(c)) < 1e-6 : c.ring === b.ring + 1;
    assert.ok(near, `${child.id} is beside ${before.id}`);
  }
});

test('glassFor: the satellite\'s own model colour from models.json, else the orb\'s', () => {
  const color = id => MODELS.models.find(m => m.id === id).color;
  const fable = MODELS.models.find(m => m.id === 'fable');
  assert.equal(M.glassFor(sat({ model: 'claude-sonnet-5-5' }), fable, MODELS), color('sonnet'));
  assert.equal(M.glassFor(sat({ model: 'Opus' }), fable, MODELS), color('opus'));
  assert.equal(M.glassFor(sat({ model: 'opus' }), fable, MODELS.models), color('opus'), 'the list itself works too');
  assert.equal(M.glassFor(sat({ model: 'claude-sonnet-4-5-20250929' }), fable, MODELS), color('sonnet'), 'the same family of model');
  assert.equal(M.glassFor(sat({ model: 'qwen3-coder-next:latest' }), fable, MODELS), color('coder'));
  // /api/state lists models with their tag in place of model.
  assert.equal(M.glassFor(sat({ model: 'qwen3.8:27b-q8_0' }), fable, [{ id: 'qwen27', tag: 'qwen3.8:27b-q8_0', color: '#0E9E90' }]), '#0E9E90');
  for (const model of ['', 'gpt-9', 'inherit', undefined, 42]) assert.equal(M.glassFor(sat({ model }), fable, MODELS), fable.color, `${model} takes the orb's colour`);
  assert.equal(M.glassFor(sat({ model: 'gpt-9' }), '#123456', MODELS), '#123456');
  assert.equal(M.glassFor(sat({ model: 'gpt-9' }), { color: 'blue' }, MODELS), M.FALLBACK_COLOR);
  assert.equal(M.glassFor(null, null, null), M.FALLBACK_COLOR);
  assert.equal(M.glassFor(sat({ model: 'opus' }), fable, [{ id: 'opus', color: 'purple' }]), fable.color, 'a colour that is not #rrggbb is no colour');
});

test('hit finds the drop under a point, and nothing between drops', () => {
  const { drops } = M.layout(many(12), SMALL);
  for (const d of drops) {
    assert.equal(M.hit(drops, d.x, d.y).id, d.id);
    assert.equal(M.hit(drops, d.x + d.r * 0.9, d.y).id, d.id, 'inside its edge');
  }
  assert.equal(M.hit(drops, 0, 0), null, 'the glass is no drop');
  assert.equal(M.hit(drops, 5000, 5000), null);
  assert.equal(M.hit([], 1, 1), null);
  assert.equal(M.hit(null, 1, 1), null);
  assert.equal(M.hit(drops, 'x', 1), null);
  const [a] = drops;
  assert.equal(M.hit(drops, a.x + a.r + M.HIT_SLOP - 0.5, a.y).id, a.id, 'a little past the edge still counts');
});

test('the window pad grows with the rings, inside the work area', () => {
  assert.equal(M.layout([], SMALL).pad, 0, 'no satellites, no room needed');
  const pads = [1, 11, 27, 49, 77].map(count => M.layout(many(count), SMALL).pad);
  assert.equal(M.layout(many(10), SMALL).pad, pads[0], 'one ring needs the same room however full it is');
  pads.slice(1).forEach((p, i) => assert.ok(p > pads[i], `${JSON.stringify(pads)} grows with each ring`));
  for (const count of [1, 10, 26, 48, 76]) {
    const { drops, pad } = M.layout(many(count), SMALL);
    const edge = Math.min(SMALL.center.x, SMALL.base.width - SMALL.center.x, SMALL.center.y, SMALL.base.height - SMALL.center.y) + pad;
    assert.ok(drops.every(d => Math.hypot(d.x, d.y) + d.r <= edge), `${count}: every drop is inside the window`);
  }
  // A work area too small for the rings: the window grows only as far as it can, and the drops all still fit.
  const tight = { ...SMALL, area: { width: 320, height: 300 } };
  const { drops, pad } = M.layout(many(200), tight);
  assert.ok(SMALL.base.width + 2 * pad <= 320 && SMALL.base.height + 2 * pad <= 300, `pad ${pad}`);
  assert.equal(drops.length, 200);
  const edge = Math.min(SMALL.center.x, SMALL.center.y) + pad;
  assert.ok(drops.every(d => Math.hypot(d.x, d.y) + d.r <= edge + 1e-9), 'every drop is inside the window');
  assert.ok(drops.every(d => Math.hypot(d.x, d.y) - d.r > SMALL.glass / 2), 'and still outside the glass');
  assert.equal(M.layout(many(30), { ...SMALL, area: { width: 100, height: 100 } }).pad, 0, 'a work area smaller than the window gives no room');
  assert.ok(M.layout(many(30), { glass: 116 }).pad > 0, 'with no window given, the room is all the rings need');
});

// ---------- around an open square or rectangle (SQ): rounded-rectangle rings just outside the glass ----------

// The open 540 orb is a square glass of 518 with a 28 px corner; a corner dragged makes it 760 by 430.
const SQUARE = Object.freeze({ glass: 518, box: { w: 518, h: 518, round: 28 }, base: { width: 588, height: 618 }, center: { x: 294, y: 294 }, area: { width: 1920, height: 1040 } });
const RECT = Object.freeze({ glass: 430, box: { w: 760, h: 430, round: 28 }, base: { width: 830, height: 530 }, center: { x: 415, y: 250 }, area: { width: 1920, height: 1040 } });
// How far a point is outside a rounded rectangle centred on 0, 0 (below 0 inside).
function edgeOf(x, y, b) {
  const qx = Math.abs(x) - (b.w / 2 - b.round), qy = Math.abs(y) - (b.h / 2 - b.round);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - b.round;
}

test('around an open square or rectangle the drops sit on rounded-rectangle rings just outside the glass, with today\'s counts and sizes', () => {
  for (const geometry of [SQUARE, RECT]) {
    const { drops } = M.layout(many(100), geometry), round = M.layout(many(100), { ...geometry, box: undefined, glass: Math.min(geometry.box.w, geometry.box.h) }).drops;
    const rings = drops.reduce((acc, d) => { acc[d.ring] = (acc[d.ring] || 0) + 1; return acc; }, []);
    assert.deepEqual(rings, [10, 16, 22, 28, 24], 'the same rings as round the circle');
    assert.deepEqual(drops.map(d => d.r), round.map(d => d.r), 'the same sizes, ring by ring');
    const b = geometry.box, first = M.SIZE.most;
    for (const d of drops.filter(x => x.ring === 0)) assert.ok(Math.abs(edgeOf(d.x, d.y, b) - (M.GAP.glass + first)) < 1e-6, `ring 0 sits ${M.GAP.glass + first} px off the glass: ${edgeOf(d.x, d.y, b)}`);
    const off = k => edgeOf(drops.find(d => d.ring === k).x, drops.find(d => d.ring === k).y, b);
    for (let k = 1; k < rings.length; k++) assert.ok(off(k) > off(k - 1), `ring ${k} is further out than ring ${k - 1}`);
    const placed = M.layout(many(60), geometry).drops;
    assert.ok(placed.every(d => edgeOf(d.x, d.y, b) - d.r > 0), 'every drop is outside the glass');
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) assert.ok(dist(placed[i], placed[j]) >= placed[i].r + placed[j].r - 1e-9, `drops ${i} and ${j} do not overlap`);
    }
    assert.ok(placed.every(d => d.y < b.h / 2), 'the side under the glass, where the title is, stays clear');
    assert.deepEqual(placed.map(d => d.slot), placed.map((d, i) => i));
  }
  // On a rectangle the first ring follows the edge, not a circle: the top's drops are nearer the middle than the sides'.
  const wide = M.layout(many(10), RECT).drops, away = d => Math.hypot(d.x, d.y);
  assert.ok(Math.max(...wide.map(away)) - Math.min(...wide.map(away)) > 100, 'the ring is not round');
  assert.ok(wide.every(d => d.angle === Math.atan2(d.x, -d.y)), 'angle 0 is straight up, as round the circle');
});

test('around an open square the window pad grows with the rings, and a tight work area draws the drops closer and smaller', () => {
  assert.equal(M.layout([], SQUARE).pad, 0);
  const pads = [1, 11, 27, 49, 77].map(count => M.layout(many(count), SQUARE).pad);
  assert.ok(pads[0] > 0, 'even one ring reaches past the open window\'s 35 px of room');
  pads.slice(1).forEach((p, i) => assert.ok(p > pads[i], `${JSON.stringify(pads)} grows with each ring`));
  const inWindow = (g, pad) => d => g.center.x + d.x - d.r >= -pad - 1e-9 && g.center.x + d.x + d.r <= g.base.width + pad + 1e-9 &&
    g.center.y + d.y - d.r >= -pad - 1e-9 && g.center.y + d.y + d.r <= g.base.height + pad + 1e-9;
  for (const geometry of [SQUARE, RECT]) {
    for (const count of [1, 10, 26, 48, 76]) {
      const { drops, pad } = M.layout(many(count), geometry);
      assert.ok(drops.every(inWindow(geometry, pad)), `${count}: every drop is inside the window`);
    }
  }
  const tight = { ...SQUARE, area: { width: 700, height: 700 } }, { drops, pad } = M.layout(many(120), tight);
  assert.ok(SQUARE.base.width + 2 * pad <= 700 && SQUARE.base.height + 2 * pad <= 700, `pad ${pad}`);
  assert.equal(drops.length, 120);
  assert.ok(drops.every(inWindow(SQUARE, pad)), 'squeezed, every drop is inside the window');
  assert.ok(drops.every(d => edgeOf(d.x, d.y, SQUARE.box) - d.r > 0), 'and still outside the glass');
  for (let i = 0; i < drops.length; i++) {
    for (let j = i + 1; j < drops.length; j++) assert.ok(dist(drops[i], drops[j]) >= drops[i].r + drops[j].r - 1e-6, `squeezed drops ${i} and ${j} do not overlap`);
  }
  assert.ok(M.layout(many(30), { glass: 518, box: SQUARE.box }).pad > 0, 'with no window given, the room is all the rings need');
  const hits = M.layout(many(12), SQUARE).drops;
  for (const d of hits) assert.equal(M.hit(hits, d.x, d.y).id, d.id, 'hit finds a drop round a square too');
  // A box that is not one (no sides) is the circle of the glass.
  const five = many(5);
  assert.deepEqual(M.layout(five, { ...SQUARE, box: { w: 0, h: 'tall' } }), M.layout(five, { ...SQUARE, box: undefined }));
});

test('view: a satellite\'s Plain fields', () => {
  const now = 1000 + 3 * 60000 + 1000;
  const v = M.view(sat({ say: `Look through the code — all of it!`, startedAt: 1000 }), now);
  assert.equal(v.kind, 'agent');
  assert.equal(v.running, true);
  assert.equal(v.minutes, 3);
  assert.equal(v.say, 'Look through the code, all of it.');
  assert.ok(copy.isFullSentence(v.label), v.label);
  assert.match(v.label, /agent is running/i);
  assert.equal(M.view(sat({ state: 'done', startedAt: 1000, endedAt: 1000 + 120000 }), now).minutes, 2, 'a finished one counts to its end');
  assert.equal(M.view(sat({ kind: 'shell', monitor: true, state: 'stopped' }), now).kindWord, 'monitor');
  assert.match(M.view(sat({ kind: 'workflow', state: 'failed', say: '' }), now).label, /^A workflow failed\.$/);
  assert.equal(M.view(sat({ state: 'odd', kind: 'odd' }), now).state, 'done', 'anything else reads as done');
  assert.equal(M.view(null, now).id, '');
});

test('lib/satellite-model.js is page-safe and loads as window.AidinalSatelliteModel after copy.js', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.equal(src.split(/\r?\n/, 1)[0], '// page-safe');
  assert.doesNotMatch(src, /\(\?<[=!]/);
  const page = {};
  page.window = page;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lib', 'copy.js'), 'utf8'), page, { filename: 'copy.js' });
  vm.runInNewContext(src, page, { filename: 'satellite-model.js' });
  assert.equal(page.AidinalSatelliteModel.layout([sat()], SMALL).drops.length, 1);
});
