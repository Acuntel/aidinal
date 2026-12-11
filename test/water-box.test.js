'use strict';
// lib/water.js with a box: the open orb's square glass (SQ). Its corners and band, the view an open orb draws with, the
// hit test, a skin that rests on the rounded rectangle and moves along its normal within the limits, the glow 6 px
// outside it, and the paint stretched over the box. Small orbs keep the circle: without a box every function is today's
// (test/water-parity.test.js holds that against Brady's mock).
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../lib/water.js');
const { seededRandom, makeRecorder } = require('../test-support/mock-dom.js');

const LINES = 'put overhead and profit above tax in the summary then show me the estimate for the kitchen'.split(' ');
const OPEN_SIZES = [[518, 518], [760, 430], [340, 260], [430, 760], [1600, 900], [558, 558]];
const still = () => ({ ...W.waterBody(), x: 0, y: 0 });
const open = (w, h) => W.boxView({ look: W.readLook({}), w, h });

// Signed distance from (x, y) to a rounded rectangle centred on 0: negative inside, positive outside.
function edgeDistance(x, y, { w, h, round }) {
  const r = Math.min(round, w / 2, h / 2), qx = Math.abs(x) - (w / 2 - r), qy = Math.abs(y) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const area = pts => Math.abs(pts.reduce((a, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return a + x * v - u * y; }, 0)) / 2;
const boxArea = ({ w, h, round }) => w * h - (4 - Math.PI) * round * round;
const onCorner = ([x, y], { w, h, round }) => Math.abs(x) > w / 2 - round + 1e-9 && Math.abs(y) > h / 2 - round + 1e-9;

// The turn at each point between the segment before it and the one after it, in radians.
function turns(pts) {
  return pts.map((p, j) => {
    const a = pts[(j + pts.length - 1) % pts.length], b = pts[(j + 1) % pts.length];
    const u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]];
    return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
  });
}
const totalTurn = pts => turns(pts).reduce((a, t) => a + t, 0);

// An open orb dragged about in loops while words arrive, as the open orb test in water.test.js runs it.
function* run(seed, frames = 300) {
  const rng = seededRandom(seed);
  let body = still();
  for (let f = 0; f < frames; f++) {
    if (f % 18 === 0) body = W.wordPush(body, LINES[(f / 18) % LINES.length].length, {}, rng);
    const loop = f < 150 ? { x: 180 * Math.cos(f * .105), y: 140 * Math.sin(f * .13) } : { x: f < 230 ? (f - 150) * 14 : 1120, y: 0 };
    body = W.stepBody(body, { ...loop, dragging: f < 230 }, 1, { jiggle: W.LOOK.jiggle });
    yield { body, f };
  }
}

// A hard afternoon at Jiggle 1.2: shoves, presses and long words, to push the skin to its limits.
function hard(seed) {
  const rng = seededRandom(seed);
  let body = still();
  for (let f = 0; f < 120; f++) {
    if (f % 5 === 0) body = W.wordPush(body, 10, { strength: 4 }, rng);
    if (f % 11 === 0) body = W.press(body, rng() * W.TAU, { jiggle: 1.2 });
    body = W.stepBody(body, { x: 400 * Math.sin(f * .3), y: 300 * Math.cos(f * .21), dragging: true }, 1, { jiggle: 1.2 });
  }
  return body;
}

test('roundOf is 7.5 percent of the short side, held to 8 to 28 px and whole, and a bad size gets the smallest corner', () => {
  assert.equal(W.roundOf(518, 518), 28);
  assert.equal(W.roundOf(760, 430), 28);
  assert.equal(W.roundOf(340, 260), 20, '19.5 rounds up');
  assert.equal(W.roundOf(200, 150), 11);
  assert.equal(W.roundOf(60, 300), 8);
  for (const bad of [[NaN, 100], [-5, 100], ['116', 116], [undefined, undefined], [0, 0], [100, Infinity]]) assert.equal(W.roundOf(...bad), 8, String(bad));
});

test('bandOf is 4.5 percent of the short side, whole, and never under 12 px', () => {
  assert.equal(W.bandOf(518, 518), 23);
  assert.equal(W.bandOf(760, 430), 19);
  assert.equal(W.bandOf(1600, 900), 41);
  assert.equal(W.bandOf(340, 260), 12);
  assert.equal(W.bandOf(null, Infinity), 12);
});

test('boxView: an open square at the open depth, its edge between a dent short of its band and a swell inside its margin', () => {
  for (const [w, h] of OPEN_SIZES) {
    const v = open(w, h), short = Math.min(w, h), band = W.bandOf(w, h), at = `${w}x${h}`;
    assert.deepEqual(v.box, { w, h, round: W.roundOf(w, h) }, at);
    assert.equal(v.depth, 0.3);
    assert.ok(v.range[0] < 0 && -v.range[0] < band - 2, `${at}: dents stop well inside the band (${v.range[0]} of ${band})`);
    assert.ok(-v.range[0] <= 0.8 * v.box.round + 1e-12, `${at}: and short of the corner's own radius, so a corner never turns inside out`);
    assert.ok(Math.abs(-v.range[0] - Math.min(0.066 * short / 2, 0.8 * v.box.round)) < 1e-9, `${at}: as the round orb's 0.934`);
    assert.ok(Math.abs(v.range[1] - 0.084 * short / 2) < 1e-9, `${at}: swells reach the round orb's 1.084 of half the short side`);
    assert.equal(v.margin, Math.ceil(v.range[1] + 6 + 26), `${at}: room for the swell, the 6 px gap and the 26 px light`);
    assert.ok(Object.isFrozen(v) && Object.isFrozen(v.box) && Object.isFrozen(v.range));
  }
  assert.deepEqual(Object.keys(open(518, 518)).sort(), ['box', 'depth', 'margin', 'range', 'reach']);
  const v518 = open(518, 518);
  assert.ok(Math.abs(v518.reach - (v518.range[1] + 6 + 1.5)) < 1e-9, 'reach: the swell, the 6 px gap and half the widest state line');
  assert.equal(W.boxView({ look: { openDepth: 0.5 }, w: 518, h: 518 }).depth, 0.5, 'the look sets the open depth');
  assert.equal(W.boxView({ look: { openDepth: 'deep' } }).depth, 0.3);
  assert.deepEqual(W.boxView().box, { w: 518, h: 518, round: 28 }, 'no size is the open orb\'s own square');
  assert.deepEqual(W.boxView(null).box, { w: 518, h: 518, round: 28 });
  assert.deepEqual(W.boxView({ w: 'x', h: 90 }).box, { w: 90, h: 90, round: 8 }, 'one good side makes a square of it');
  assert.deepEqual(W.boxView({ w: 99999, h: 500 }).box.w, 8192, 'no side past 8192 px');
  assert.deepEqual(W.boxView({ w: 10, h: 10 }).box, { w: 10, h: 10, round: 5 }, 'a corner is never more than half a side');
});

test('boxView with the room the window has round the glass holds the swell so the edge and its state line stay inside it', () => {
  for (const [w, h, room] of [[1530, 900, 35], [1532, 932, 34], [721, 721, 35], [851, 851, 35], [1000, 700, 30]]) {
    const v = W.boxView({ look: W.readLook({}), w, h, room }), own = open(w, h), at = `${w}x${h} in ${room} px`;
    assert.ok(v.range[1] <= room - 6 - 1.5 - 1 + 1e-9, `${at}: the swell (${v.range[1]}) leaves the gap and the line inside the room`);
    assert.equal(v.range[1], Math.min(own.range[1], room - 8.5), `${at}: and no more is taken from it than that`);
    assert.equal(v.range[0], own.range[0], `${at}: the dent is the box's own`);
    assert.ok(v.reach <= room - 1 + 1e-9, `${at}: the line's outer edge (${v.reach}) stays a pixel inside the window`);
    assert.equal(v.margin, Math.ceil(v.range[1] + 6 + 26));
    // Shaken as hard as it goes, the skin never leaves that range.
    for (let seed = 1; seed <= 4; seed++) {
      const d = W.skinPoints(hard(seed), null, { ...v, phase: seed }).map(([x, y]) => edgeDistance(x, y, v.box));
      assert.ok(Math.max(...d) <= v.range[1] + 1e-9, `${at} seed ${seed}: ${Math.max(...d).toFixed(2)} px out`);
    }
  }
  const small = W.boxView({ w: 518, h: 518, room: 35 }), own = open(518, 518);
  assert.deepEqual([...small.range], [...own.range], 'today\'s 518 square already fits its 35 px and is unchanged');
  assert.equal(small.margin, own.margin);
  assert.ok(W.boxView({ w: 518, h: 518, room: 2 }).range[1] > 0, 'a room too small for a line still leaves the edge a little swell');
  for (const bad of [-5, NaN, 'wide', null]) assert.deepEqual([...W.boxView({ w: 900, h: 900, room: bad }).range], [...open(900, 900).range], String(bad));
});

test('a large open box draws on a canvas of at most 1.6 million device pixels, at any display scale', () => {
  for (const [w, h, margin, dpr] of [[1530, 900, 65, 1.5], [1532, 932, 34, 1.5], [2400, 1300, 65, 1.8], [1530, 900, 65, 1]]) {
    const rec = makeRecorder();
    W.drawWater(rec.ctx, still(), { box: { w, h }, margin, dpr, Path2D: rec.Path2D });
    const cw = w + 2 * margin, ch = h + 2 * margin;
    assert.ok(rec.canvas.width * rec.canvas.height <= 1.6e6 * 1.01, `${w}x${h} at ${dpr}: ${rec.canvas.width} by ${rec.canvas.height}`);
    assert.ok(Math.abs(rec.canvas.width / cw - rec.canvas.height / ch) < 0.01, 'the same scale both ways');
    const tf = rec.log.find(e => e[0] === 'setTransform');
    assert.deepEqual(tf.slice(1), [rec.canvas.width / cw, 0, 0, rec.canvas.height / ch, rec.canvas.width / 2, rec.canvas.height / 2], 'still drawn in CSS px');
  }
  const today = makeRecorder(), v = open(518, 518);
  W.drawWater(today.ctx, still(), { ...v, dpr: 1.8, Path2D: today.Path2D });
  assert.equal(today.canvas.width, Math.ceil((518 + 2 * v.margin) * 1.8), 'today\'s open orb keeps its full sharpness');
});

test('inBox is the rounded rectangle, grown by the slop, and answers false to anything it cannot read', () => {
  const box = { w: 400, h: 300, round: 28 };
  assert.equal(W.inBox(0, 0, box), true);
  assert.equal(W.inBox(199, 0, box), true);
  assert.equal(W.inBox(201, 0, box), false);
  assert.equal(W.inBox(201, 0, box, 10), true, '10 px of slop');
  assert.equal(W.inBox(-209, 0, box, 10), true);
  assert.equal(W.inBox(-211, 0, box, 10), false);
  assert.equal(W.inBox(0, -149.5, box), true);
  assert.equal(W.inBox(199, 149, box), false, 'the corner is cut round');
  assert.equal(W.inBox(206, 156, box, 10), false, 'grown round too: the slop follows the curve');
  assert.equal(W.inBox(172 + 19, 122 + 19, box), true, 'inside the corner\'s curve');
  assert.equal(W.inBox(-185, -135, box), true);
  assert.equal(W.inBox(0, 0, { w: 400, h: 300 }), true, 'a box without a round uses roundOf');
  assert.equal(W.inBox(199, 149, { w: 400, h: 300 }), false);
  assert.equal(W.inBox(198, 148, { w: 400, h: 300, round: 0 }), true, 'a square corner');
  for (const bad of [null, {}, { w: NaN, h: 3 }, { w: 10, h: -1 }, 'box', { w: '400', h: 300 }]) assert.equal(W.inBox(0, 0, bad), false);
  assert.equal(W.inBox(NaN, 0, box), false);
  assert.equal(W.inBox(0, Infinity, box, 1e9), false);
  assert.equal(W.inBox(210, 0, box, 'lots'), false, 'a slop that is not a number counts as none');
  assert.equal(W.inBox(200.5, 0, box, -50), false, 'a slop below none counts as none');
});

test('at rest every skin point lies on the rounded rectangle, from angle 0 around, in CSS px from the centre', () => {
  for (const [w, h, n] of [[518, 518, 128], [760, 430, 128], [340, 260, 96], [430, 760, 64], [1600, 900, 128]]) {
    const box = { w, h, round: W.roundOf(w, h) };
    const pts = W.skinPoints(still(), W.makeAngles(n), { box, paused: true });
    assert.equal(pts.length, n, 'the angles still say how many points');
    pts.forEach(([x, y], j) => assert.ok(Math.abs(edgeDistance(x, y, box)) < 1e-9, `${w}x${h} point ${j} is ${edgeDistance(x, y, box)} off`));
    assert.deepEqual(pts[0], [w / 2, 0], 'the first point is at angle 0, as on the circle');
    for (const k of [1, 2, 3]) {
      const [x, y] = pts[k * n / 4];
      assert.ok(Math.hypot(x - Math.round(Math.cos(k * Math.PI / 2)) * w / 2, y - Math.round(Math.sin(k * Math.PI / 2)) * h / 2) < 1e-9, `a quarter turn is the middle of the next side (${k})`);
    }
    const angles = pts.map(([x, y]) => Math.atan2(y, x)).map(a => (a < 0 ? a + W.TAU : a));
    angles.slice(1).forEach((a, j) => assert.ok(a > angles[j], 'the points go round in the circle\'s order'));
    assert.ok(Math.abs(area(pts) - boxArea(box)) / boxArea(box) < 0.004, `${w}x${h}: the points hold the box's area`);
  }
});

test('each corner gets at least a fifth of its quarter\'s points, so a corner stays a smooth corner', () => {
  for (const [w, h] of [[518, 518], [760, 430], [1600, 900]]) {
    const box = { w, h, round: W.roundOf(w, h) };
    for (const n of [128, 96, 64]) {
      const pts = W.skinPoints(still(), W.makeAngles(n), { box, paused: true });
      const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => pts.filter(p => onCorner(p, box) && Math.sign(p[0]) === sx && Math.sign(p[1]) === sy).length);
      corners.forEach(c => assert.ok(c >= Math.floor(0.2 * n / 4), `${w}x${h} at ${n}: ${corners.join(', ')} points on the corners`));
      if (n === 128) assert.ok(Math.max(...turns(pts).map(Math.abs)) < 0.3, `${w}x${h}: no turn between neighbours past 17 degrees`);
    }
  }
});

test('an open square keeps its edge out of its face and inside its margin through 300 frames of dragging and words', () => {
  for (const [w, h] of OPEN_SIZES) {
    const view = open(w, h), band = W.bandOf(w, h);
    for (let seed = 1; seed <= 8; seed++) {
      let lo = Infinity, hi = -Infinity;
      for (const { body, f } of run(seed)) {
        const pts = W.skinPoints(body, null, { ...view, phase: f / 60, index: 1 });
        for (const [x, y] of pts) { const d = edgeDistance(x, y, view.box); lo = Math.min(lo, d); hi = Math.max(hi, d); }
        if (f % 30 === 0) assert.ok(Math.abs(totalTurn(pts) - W.TAU) < 1e-6, `${w}x${h} seed ${seed} frame ${f}: one loop, no knots`);
      }
      const at = `${w}x${h} seed ${seed}`;
      assert.ok(lo > -band + 2 && lo >= view.range[0] - 1e-9, `${at}: never inward past the band (${lo.toFixed(2)} of ${band})`);
      assert.ok(hi <= view.range[1] + 1e-9 && hi + 6 + 3 < view.margin, `${at}: the edge and its line stay inside the margin (${hi.toFixed(2)})`);
      assert.ok(hi - lo > 0.025 * Math.min(w, h), `${at}: the open edge still moves (${(hi - lo).toFixed(2)} px)`);
    }
  }
});

test('shaken as hard as it goes, the open edge stays one smooth loop inside its limits and keeps its water', () => {
  for (const [w, h] of OPEN_SIZES) {
    const view = open(w, h);
    for (let seed = 1; seed <= 10; seed++) {
      for (const n of [128, 64]) {
        const pts = W.skinPoints(hard(seed), W.makeAngles(n), { ...view, phase: seed, index: 2 }), at = `${w}x${h} seed ${seed} at ${n}`;
        const d = pts.map(([x, y]) => edgeDistance(x, y, view.box));
        assert.ok(Math.min(...d) >= view.range[0] - 1e-9 && Math.max(...d) <= view.range[1] + 1e-9, `${at}: inside the range`);
        assert.ok(Math.abs(totalTurn(pts) - W.TAU) < 1e-6, `${at}: one loop round, no knots`);
        assert.ok(Math.max(...turns(pts).map(Math.abs)) < 0.9, `${at}: no spikes (${Math.max(...turns(pts).map(Math.abs)).toFixed(3)})`);
        assert.ok(Math.abs(area(pts) - boxArea(view.box)) / boxArea(view.box) < 0.03, `${at}: the water keeps about its area`);
      }
    }
  }
});

test('a press dents the side it is pressed on, a knock swells its side, and a word moves its side, as on the circle', () => {
  const box = { w: 300, h: 200, round: 22 }, o = { box, paused: true, depth: 1 };
  const side = (body, x, y) => { const pts = W.skinPoints(body, null, o); const p = pts.reduce((b, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(b[0] - x, b[1] - y) ? q : b)); return edgeDistance(p[0], p[1], box); };
  let right = W.press(still(), 0, { jiggle: 1 }), bottom = W.press(still(), Math.PI / 2, { jiggle: 1 });
  for (let f = 0; f < 6; f++) { right = W.stepBody(right, { x: 0, y: 0 }, 1, {}); bottom = W.stepBody(bottom, { x: 0, y: 0 }, 1, {}); }
  assert.ok(side(right, 150, 0) < -1 && side(right, 150, 0) < side(right, 0, 100), 'pressed on the right, the right side dents');
  assert.ok(side(bottom, 0, 100) < -1, 'pressed from below, the bottom dents');
  let pushed = W.disturb(still(), Math.PI, 0.05, {});
  for (let f = 0; f < 6; f++) pushed = W.stepBody(pushed, { x: 0, y: 0 }, 1, {});
  assert.ok(side(pushed, -150, 0) > 1, 'a knock from the left swells the left side');
  const voiced = W.integrateVoice(W.pushVoice(still(), -Math.PI / 2, 0.06), 3);
  assert.ok(side(voiced, 0, -100) > 0.5, 'a word pushed at the top moves the top');
});

test('a press dents the edge right where the hand is, at the angle Math.atan2 gives, and a corner moves as one piece', () => {
  const box = { w: 760, h: 430, round: 28 }, o = { box, paused: true, depth: 1 }, list = W.makeAngles(512), rest = W.skinPoints(still(), list, o);
  const turnOf = (x, y) => Math.atan2(y, x), apart = (a, b) => Math.abs(((a - b) % W.TAU + W.TAU + Math.PI) % W.TAU - Math.PI);
  for (const [px, py] of [[200, -215], [-380, 120], [-300, 215], [370, -205], [0, 215]]) {
    const body = W.stepBody(W.press(still(), turnOf(px, py), { jiggle: 1 }), { x: 0, y: 0 }, 1, {});
    const pts = W.skinPoints(body, list, o), d = pts.map(([x, y]) => edgeDistance(x, y, box)), deepest = rest[d.indexOf(Math.min(...d))];
    assert.ok(Math.min(...d) < -1, `pressed at ${px}, ${py}: a real dent`);
    assert.ok(apart(turnOf(...deepest), turnOf(px, py)) < 0.03, `pressed at ${px}, ${py}: deepest where the edge rests at ${deepest.map(v => v.toFixed(1))}`);
  }
  const view = open(518, 518), corner = p => p[0] > 259 - 28 && p[1] > 259 - 28;
  for (const { body, f } of run(3, 200)) {
    const pts = W.skinPoints(body, null, { ...view, phase: f / 60 }), d = pts.filter(corner).map(([x, y]) => edgeDistance(x, y, view.box));
    assert.ok(d.length >= 6 && Math.max(...d) - Math.min(...d) < 0.2 * (view.range[1] - view.range[0]), `frame ${f}: the corner keeps its shape (${(Math.max(...d) - Math.min(...d)).toFixed(2)} px)`);
  }
});
test('skinPoints with a box leaves its body, box and options alone and answers new arrays', () => {
  const body = hard(3), box = { w: 500, h: 340, round: 26 }, o = { box, range: [-8, 8], depth: 0.5, phase: 1 };
  const before = JSON.stringify([body, box, o]);
  const a = W.skinPoints(body, null, o), b = W.skinPoints(body, null, o);
  assert.equal(JSON.stringify([body, box, o]), before);
  assert.notEqual(a, b);
  assert.deepEqual(a, b, 'the same body draws the same skin');
  assert.ok(a.every(([x, y]) => Math.abs(edgeDistance(x, y, box)) <= 8 + 1e-9), 'a range given is held');
  const calm = W.skinPoints(body, null, { box, depth: 0.05, range: [-50, 50] }), wild = W.skinPoints(body, null, { box, depth: 1, range: [-50, 50] });
  const reach = pts => Math.max(...pts.map(([x, y]) => Math.abs(edgeDistance(x, y, box))));
  assert.ok(reach(calm) < reach(wild) / 4, 'a small depth calms it');
});

test('a range that is not a box range is the box\'s own, and a deeper one is held short of the face and the corners', () => {
  const box = { w: 500, h: 340, round: 26 }, own = W.boxView({ w: 500, h: 340 }).range, body = hard(5);
  const reach = pts => { const d = pts.map(([x, y]) => edgeDistance(x, y, box)); return [Math.min(...d), Math.max(...d)]; };
  for (const odd of [[0.934, 1.084], null, 'wide', [-3], [NaN, 4], [-Infinity, 5]]) {
    assert.deepEqual(W.skinPoints(body, null, { box, range: odd, depth: 1 }), W.skinPoints(body, null, { box, range: own, depth: 1 }), String(odd));
  }
  const [lo, hi] = reach(W.skinPoints(body, null, { box, range: [-500, 500], depth: 1 }));
  assert.ok(lo >= -0.8 * 26 - 1e-9 && lo > -W.bandOf(500, 340), `a dent never past the band or the corner's radius (${lo})`);
  assert.ok(hi <= 340 / 8 + 1e-9, `a swell never past an eighth of the short side (${hi})`);
  assert.ok(Math.abs(totalTurn(W.skinPoints(body, null, { box, range: [-500, 500], depth: 1 })) - W.TAU) < 1e-6, 'still one loop');
});

test('with no box, or a box of null, every function is exactly today\'s circle', () => {
  const body = hard(2), o = { phase: 1.3, index: 2 };
  assert.deepEqual(W.skinPoints(body, null, { ...o, box: undefined }), W.skinPoints(body, null, o));
  assert.deepEqual(W.skinPoints(body, null, { ...o, box: null }), W.skinPoints(body, null, o));
  assert.deepEqual(W.skinPoints(body, null, { ...o, box: 'square' }), W.skinPoints(body, null, o), 'a box that is not an object is no box');
  const a = makeRecorder(), b = makeRecorder();
  const pa = W.drawWater(a.ctx, body, { ...o, diameter: 116, Path2D: a.Path2D }), pb = W.drawWater(b.ctx, body, { ...o, diameter: 116, box: null, margin: 40, Path2D: b.Path2D });
  W.drawGlow(a.ctx, body, 'working', { ...o, diameter: 116, points: pa, Path2D: a.Path2D });
  W.drawGlow(b.ctx, body, 'working', { ...o, diameter: 116, box: null, margin: 40, points: pb, Path2D: b.Path2D });
  assert.deepEqual(b.log, a.log);
});

// The water and its glow drawn on one recorder, as an open orb draws them.
function drawn(view, state, extra = {}) {
  const rec = makeRecorder(), body = extra.body || hard(4), o = { ...view, dpr: 1.8, phase: 1, index: 1, color: '#E2620E', Path2D: rec.Path2D, ...extra };
  const points = W.drawWater(rec.ctx, body, o), from = rec.log.length;
  const drew = state ? W.drawGlow(rec.ctx, body, state, { ...o, points }) : null;
  return { rec, points, drew, water: rec.log.slice(0, from), glow: rec.log.slice(from), body };
}

test('drawWater sizes the canvas to the box and its margin, centres the glass and answers the skin in CSS px', () => {
  const view = open(760, 430), { rec, points, water } = drawn(view);
  const cw = 760 + 2 * view.margin, ch = 430 + 2 * view.margin;
  assert.equal(rec.canvas.width, Math.ceil(cw * 1.8));
  assert.equal(rec.canvas.height, Math.ceil(ch * 1.8));
  const tf = water.find(e => e[0] === 'setTransform');
  assert.deepEqual(tf, ['setTransform', rec.canvas.width / cw, 0, 0, rec.canvas.height / ch, rec.canvas.width / 2, rec.canvas.height / 2]);
  assert.deepEqual(water.find(e => e[0] === 'clearRect'), ['clearRect', -cw / 2, -ch / 2, cw, ch]);
  assert.equal(points.length, W.SAMPLES);
  assert.deepEqual(points, W.skinPoints(hard(4), null, { ...view, phase: 1, index: 1 }));
  const first = water.find(e => e[0] === 'path.quadraticCurveTo');
  assert.deepEqual(first.slice(2, 4), points[0], 'the skin is drawn where the points are');
  const three = makeRecorder(), box = { w: 300, h: 300 };
  W.drawWater(three.ctx, still(), { box, margin: 42, dpr: 3, Path2D: three.Path2D });
  assert.equal(three.canvas.width, Math.ceil(384 * 1.8), 'the device pixel ratio stops at 1.8');
  assert.equal(three.log.filter(e => e[0] === 'canvas.width').length, 1);
  W.drawWater(three.ctx, still(), { box, margin: 42, dpr: 3, Path2D: three.Path2D });
  assert.equal(three.log.filter(e => e[0] === 'canvas.width').length, 1, 'the canvas is sized only when its size changes');
  W.drawWater(three.ctx, still(), { box, margin: 42, dpr: -2, Path2D: three.Path2D });
  assert.equal(three.canvas.width, 384, 'a ratio it cannot read is 1');
  W.drawWater(three.ctx, still(), { box, Path2D: three.Path2D });
  assert.equal(three.canvas.width, 300 + 2 * W.boxView({ w: 300, h: 300 }).margin, 'no margin given is the box\'s own');
  const bare = new Proxy({}, { get: (t, k) => (k === 'canvas' ? undefined : k in t ? t[k] : () => ({ addColorStop() {} })) });
  const lean = W.drawWater(bare, still(), { box, Path2D: three.Path2D });
  assert.equal(lean.length, W.SAMPLES, 'a context without a canvas still draws');
});

test('the light, the ribbons and the rim are laid over the box, stretched to it, and the lines are as fine as the circle\'s', () => {
  const view = open(760, 430), { water } = drawn(view);
  const scale = water.find(e => e[0] === 'scale');
  assert.ok(scale, 'the fill is drawn in a space stretched to the box');
  assert.ok(Math.abs(scale[1] / scale[2] - 760 / 430) < 1e-12, 'stretched by the box\'s own ratio');
  assert.ok(scale[1] >= 380 && scale[1] < 380 * 1.3, 'the light reaches the corners');
  const radial = water.find(e => e[0] === 'createRadialGradient');
  assert.deepEqual(radial.slice(4, 8), [0.02, 0.08, 0.18, 1.36], 'Brady\'s own fill, in the stretched space');
  assert.ok(water.some(e => e[0] === 'addColorStop' && e[3] === 'rgba(226,98,14,.65)'), 'the glass is the model\'s colour');
  const band = W.bandOf(760, 430);
  assert.equal(water.filter(e => e[0] === 'path.bezierCurveTo').length, 0, 'the ribbons are traced point by point, not as the drop\'s curves');
  const ribbons = water.filter(e => e[0] === 'path.lineTo');
  assert.ok(ribbons.length >= 3 * 40, `three ribbons traced finely (${ribbons.length} points)`);
  assert.ok(!water.some(e => e[0] === 'rotate'), 'the ribbons are laid out on the box, not turned in a stretched space');
  assert.ok(ribbons.some(e => Math.abs(e[2]) > 300), 'and reach across it');
  const widths = water.filter(e => e[0] === 'set' && e[1] === 'lineWidth').map(e => e[2]);
  assert.deepEqual(widths, [0.105 * 2 * band, 0.027 * 2 * band, 0.027 * 2 * band, 0.13 * 215, 0.014 * 215], 'ribbons as wide as the band takes them; rim and outer line in CSS px of half the short side');
  const rim = water.filter(e => e[0] === 'createLinearGradient').pop();
  const k = Math.SQRT2, want = [-0.8 * 380 * k, -0.95 * 215 * k, 380 * k, 215 * k];
  rim.slice(2).forEach((v, n) => assert.ok(Math.abs(v - want[n]) < 1e-9, 'the rim\'s light runs corner to corner, its corners where the drop\'s edge is at 45 degrees'));
  assert.equal(water.filter(e => e[0] === 'save').length, water.filter(e => e[0] === 'restore').length);
  const clip = water.findIndex(e => e[0] === 'clip'), fill = water.findIndex(e => e[0] === 'fillRect');
  assert.ok(clip >= 0 && clip < fill, 'everything inside the skin');
  const square = drawn(open(518, 518)).water.find(e => e[0] === 'scale');
  assert.equal(square[1], square[2], 'a square is not stretched');
});

test('on a box the ribbons run in the band round the face, the main swoosh along its lower right, as it hugs the drop\'s rim', () => {
  for (const [w, h] of [[518, 518], [760, 430], [1530, 900]]) {
    const rec = makeRecorder(), box = { w, h, round: W.roundOf(w, h) }, band = W.bandOf(w, h);
    W.drawWater(rec.ctx, still(), { box, margin: 40, phase: 0, index: 0, Path2D: rec.Path2D, paused: true });
    // The ribbons are the three traced paths: a moveTo, then its points.
    const traced = [];
    rec.log.forEach(e => { if (e[0] === 'path.moveTo' && traced.length < 4) traced.push([]); if (e[0] === 'path.lineTo') traced[traced.length - 1].push([e[2], e[3]]); });
    const main = traced.find(p => p.length) || [], at = `${w}x${h}`;
    const seen = main.filter(([x, y]) => edgeDistance(x, y, box) > -band && edgeDistance(x, y, box) < 0);
    assert.ok(seen.length >= 8, `${at}: the main swoosh shows in the band (${seen.length} points)`);
    assert.ok(seen.every(([x, y]) => edgeDistance(x, y, box) >= -band), `${at}: what shows of it is in the band, never a sliver under the face`);
    const alongBottom = seen.filter(([x, y]) => x > 0 && y > h / 2 - band && x < w / 2 - box.round).length;
    assert.ok(alongBottom >= 3, `${at}: it runs along the bottom band toward the lower right corner (${alongBottom} points)`);
    // Deeper than the band is under the face: a point there is never within a few pixels of the face's edge only.
    const near = main.filter(([x, y]) => { const d = edgeDistance(x, y, box); return d < -band && d > -band - 2; }).length;
    assert.ok(near <= main.length * 0.2, `${at}: the swoosh crosses the face's edge, it does not run along under it`);
    // Round a corner it turns with the glass's rounded corner: no crease between neighbouring points in the band, where
    // the band is still round (a band wider than the corner's radius meets the face's own tight corner, as it should).
    const inBand = ([x, y]) => { const d = edgeDistance(x, y, box); return d > -Math.min(band, box.round - 4) && d < 0; };
    const bends = main.slice(1, -1).map((p, k) => [main[k], p, main[k + 2]]).filter(t => t.every(inBand))
      .map(([a, b, c]) => { const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]]; return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])); });
    assert.ok(bends.length > 4 && Math.max(...bends) < 0.45, `${at}: its sharpest bend in the band is ${Math.max(...bends).toFixed(2)} rad`);
  }
});

test('a box that cannot be read still draws a square: from the diameter, or a one pixel one', () => {
  const rec = makeRecorder(), pts = W.drawWater(rec.ctx, still(), { box: { w: 'wide' }, diameter: 90, margin: 0, Path2D: rec.Path2D, paused: true });
  assert.equal(rec.canvas.width, 90);
  pts.forEach(([x, y]) => assert.ok(Math.abs(edgeDistance(x, y, { w: 90, h: 90, round: 8 })) < 1e-9));
  const tiny = makeRecorder();
  W.drawWater(tiny.ctx, still(), { box: {}, Path2D: tiny.Path2D });
  assert.ok(tiny.canvas.width > 0, 'a box of nothing is a one pixel square with its margin');
  assert.throws(() => W.drawWater(tiny.ctx, still(), { box: { w: 10, h: 10 } }), /Path2D/);
});

test('drawGlow on a box: the line 6 px outside the skin along its normal, 2 px (3 when it needs you) and glowing outward only', () => {
  for (const [state, color, width, blur] of [['working', '#c2efd0', 2, 26], ['waiting', '#ff8a1f', 3, 26], ['listening', '#ffffff', 2, 34]]) {
    for (const view of [open(518, 518), open(760, 430)]) {
      const { rec, points, drew, glow } = drawn(view, state), at = `${state} ${view.box.w}x${view.box.h}`;
      assert.equal(drew, true);
      const curves = glow.filter(e => e[0] === 'path.quadraticCurveTo');
      assert.equal(curves.length, points.length, `${at}: the line follows every point`);
      curves.forEach((e, j) => {
        assert.ok(Math.abs(Math.hypot(e[2] - points[j][0], e[3] - points[j][1]) - 6) < 1e-9, `${at}: point ${j} is 6 px out`);
        assert.ok(edgeDistance(e[2], e[3], view.box) > edgeDistance(...points[j], view.box), `${at}: outward`);
      });
      const sets = Object.fromEntries(glow.filter(e => e[0] === 'set').map(e => [e[1], e[2]]));
      assert.equal(sets.strokeStyle, color);
      assert.equal(sets.lineWidth, width, `${at}: ${sets.lineWidth} px wide`);
      const perPx = rec.canvas.width / (view.box.w + 2 * view.margin);
      assert.ok(Math.abs(sets.shadowBlur - blur * perPx) < 1e-6, `${at}: it glows ${blur} px`);
      const cw = view.box.w + 2 * view.margin, ch = view.box.h + 2 * view.margin;
      assert.deepEqual(glow.find(e => e[0] === 'path.rect').slice(2), [-cw / 2, -ch / 2, cw, ch], `${at}: the clip is the whole canvas`);
      assert.ok(glow.some(e => e[0] === 'clip' && e[2] === 'evenodd'), `${at}: with the outline cut out, so the light falls outside`);
      const shift = glow.find(e => e[0] === 'translate'), offset = glow.find(e => e[0] === 'set' && e[1] === 'shadowOffsetX');
      assert.ok(Math.abs(offset[2] + shift[1] * perPx) < 1e-9 && shift[1] * perPx > rec.canvas.width, `${at}: the outline is filled off the canvas`);
    }
  }
  const idle = drawn(open(518, 518), 'idle');
  assert.equal(idle.drew, false);
  assert.equal(idle.glow.length, 0, 'idle draws nothing');
});

test('drawGlow on a box finds its own points, holds its widths and gap, and casts no light on a context without a canvas', () => {
  const view = open(518, 518), rec = makeRecorder(), body = hard(6);
  W.drawWater(rec.ctx, body, { ...view, Path2D: rec.Path2D });
  const from = rec.log.length;
  W.drawGlow(rec.ctx, body, 'done', { ...view, gap: 5000, width: 50, blur: -3, Path2D: rec.Path2D });
  const sets = Object.fromEntries(rec.log.slice(from).filter(e => e[0] === 'set').map(e => [e[1], e[2]]));
  assert.ok(sets.lineWidth === 8 && sets.shadowBlur === 0, 'widths and blurs stay in range');
  const pts = W.skinPoints(body, null, view), curve = rec.log.slice(from).find(e => e[0] === 'path.quadraticCurveTo');
  assert.ok(Math.abs(Math.hypot(curve[2] - pts[0][0], curve[3] - pts[0][1]) - 259) < 1e-9, 'the gap is held to half the short side');
  const bare = { save() {}, restore() {}, stroke() {} };
  assert.equal(W.drawGlow(bare, body, 'working', { ...view, Path2D: rec.Path2D }), true);
  assert.equal(bare.shadowBlur, 0);
  const halo = h => { const r = makeRecorder(); const p = W.drawWater(r.ctx, body, { ...view, Path2D: r.Path2D }); const at = r.log.length;
    W.drawGlow(r.ctx, body, 'working', { ...view, points: p, alpha: 0.8, halo: h, Path2D: r.Path2D }); return r.log.slice(at); };
  assert.equal(halo(0).filter(e => e[0] === 'fill').length, 0, 'a halo of 0 casts no light');
  assert.ok(halo(0.5).some(e => e[0] === 'set' && e[1] === 'globalAlpha' && Math.abs(e[2] - 0.4) < 1e-12), 'half a halo at 0.8 is 0.4');
});

test('the glow\'s normals are well behaved: repeated points still draw a line, and a skin given backwards still glows outward', () => {
  const rec = makeRecorder(), pts = [[10, 0], [10, 0], [10, 0], [0, 10], [-10, 0], [0, -10], [0, 0], [0, 0]];
  W.drawGlow(rec.ctx, still(), 'working', { box: { w: 20, h: 20 }, margin: 10, points: pts, halo: 0, Path2D: rec.Path2D });
  const curves = rec.log.filter(e => e[0] === 'path.quadraticCurveTo');
  assert.equal(curves.length, pts.length);
  assert.ok(curves.every(e => Number.isFinite(e[2]) && Number.isFinite(e[3])), 'no point is lost to a zero length normal');
  const box = { w: 300, h: 200, round: 22 }, ahead = W.skinPoints(still(), null, { box, paused: true }), back = [...ahead].reverse();
  const out = makeRecorder();
  W.drawGlow(out.ctx, still(), 'working', { box, points: back, halo: 0, Path2D: out.Path2D });
  out.log.filter(e => e[0] === 'path.quadraticCurveTo').forEach(e => assert.ok(Math.abs(edgeDistance(e[2], e[3], box) - 6) < 0.05, 'outward, 6 px'));
});
