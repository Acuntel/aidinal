// page-safe
// Brady's water drop, ported from voice-orb-mock.html (which took the drop from water-terminal-mock.html): a skin of
// standing waves, a slosh of light inside it, and a finer set of waves that each spoken word pushes on once.
// The arithmetic is his, expression for expression, so test/water-parity.test.js can compare the two exactly.
// Every function returns a new body and leaves the one it was given alone. Nothing here spreads outward from a drop.
// In a page this is window.AidinalWater; in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalWater = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const TAU = Math.PI * 2, SAMPLES = 128;
  const MODES = Object.freeze([2, 3, 4, 5]), VOICE = Object.freeze([3, 4, 5, 6, 7, 8, 9]);
  // How a word moves the skin (voice-orb-mock.html:160).
  const TALK = Object.freeze({ word: .06, letter: .004, top: .07, reach: .12, slosh: .06, big: .15 });
  // Jiggle 1 is the water mock's own strength; 0.4 is the default the spec asks for. An open orb moves 0.3 as much.
  const LOOK = Object.freeze({ jiggle: .4, openDepth: .3 });
  const JIGGLE_TOP = 1.2, KICK_TOP = .075, SHAPE_TOP = .34, SLOSH_TOP = .6, SPEED_TOP = 28;
  const EXTENT = 1.65, DPR_TOP = 1.8, VELOCITY_WEIGHT = 1e-4;
  // The glow is the state: mint while working, orange when it needs you, white while it listens.
  const GLOW = Object.freeze({ working: '#c2efd0', needs: '#ff8a1f', listening: '#ffffff' });
  const NEEDS = new Set(['needs', 'done', 'waiting', 'question', 'keys', 'failed']);
  // Its line in CSS px, as the halo the orb had before: 6 px outside the glass, 2 px wide (3 px when it needs you),
  // glowing 26 px (34 px, pale mint, while it listens). The same on a small orb and an open one. The light is cast by a
  // copy of the outline filled `away` half-canvases to the right (two whole canvas widths), so the copy is never seen.
  const HALO = Object.freeze({ gap: 6, width: 2, needsWidth: 3, blur: 26, listeningBlur: 34, listeningGlow: '#bff4ce', widest: 8, blurTop: 80, away: 4 });
  // An open orb keeps its skin between these radii, so the face never shows outside the water and the water never
  // leaves the window. Shapes inside KNEE of either edge are drawn exactly; past it they ease in, never past the edge.
  const OPEN_RANGE = Object.freeze([.934, 1.084]), KNEE = .6, FACE = .91;
  const FALLBACK_RGB = '159,180,172';
  const NO_BOUNDS = Object.freeze([-Infinity, Infinity, -Infinity, Infinity]);
  // An open orb's glass is a rounded rectangle (SQ, 2026-12-11); small orbs keep the circle. Its corner is 7.5 percent of
  // the short side (8 to 28 px) and its water band 4.5 percent (12 px at least). The skin rests on the rectangle and
  // moves along its outward normal by the circle's own wave times half the short side, between OPEN_RANGE's dent (or
  // KEEP of the corner's radius, so a corner never turns inside out) and its swell. Each corner takes at least CORNER of
  // its quarter's samples, so it stays a smooth curve at 64 samples. The fill's light and ribbons are stretched to the
  // box and REACH past it, so the band takes the tones the drop's edge has; the rim's light is laid RIM_REACH past it, so
  // the box's corners sit where the drop's edge sits at 45 degrees. A box past TOP px a side is held to TOP; the canvas's
  // margin is held to MARGIN_TOP px, and a swell given in opts.range to SWELL_TOP of the short side. Given the room the
  // window has round the glass, the swell leaves ROOM_PAD of it for the state line's gap, half its widest line and a
  // pixel, but never less than SWELL_LEAST px. A box's canvas holds at most PIXELS device pixels: a large rectangle is
  // drawn at a lower ratio, so its glow stays as cheap as today's open orb's.
  const BOX = Object.freeze({ round: .075, roundLo: 8, roundHi: 28, band: .045, bandLo: 12, corner: .2, keep: .8, reach: 1.25, rimReach: Math.SQRT2, top: 8192, side: 518, swellTop: .125, marginTop: 1000,
    roomPad: HALO.gap + HALO.needsWidth / 2 + 1, swellLeast: 1, pixels: 1.6e6, ribbonBand: .75, ribbonSteps: 16, ribbonSplits: 5, ribbonFlat: .35, ribbonShows: .2, ribbonRound: 4 });

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const numberIn = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
  const jiggleOf = o => numberIn(o && o.jiggle, 0, JIGGLE_TOP, LOOK.jiggle);
  const depthOf = o => numberIn(o && o.depth, 0, 1, 1);
  const isSide = v => typeof v === 'number' && Number.isFinite(v) && v > 0;

  function makeAngles(samples) {
    const n = Number.isInteger(samples) && samples >= 8 ? samples : SAMPLES;
    return Object.freeze(Array.from({ length: n }, (_, i) => {
      const a = i * TAU / n;
      return Object.freeze({ x: Math.cos(a), y: Math.sin(a), waves: MODES.map(k => [Math.cos(k * a), Math.sin(k * a)]), voice: VOICE.map(k => [Math.cos(k * a), Math.sin(k * a)]) });
    }));
  }
  const ANGLES = makeAngles(SAMPLES);

  function waterBody() {
    return { x: NaN, y: NaN, vx: 0, vy: 0, sloshX: 0, sloshY: 0, flowX: 0, flowY: 0,
      modes: MODES.map(n => ({ n, c: 0, s: 0, vc: 0, vs: 0 })), voice: VOICE.map(n => ({ n, c: 0, s: 0, vc: 0, vs: 0 })) };
  }

  // A knock on the skin from one side (voice-orb-mock.html:100-107). Held to 0.075 and inert while paused.
  function disturb(body, angle, power, opts) {
    if (opts && opts.paused) return body;
    return { ...body, modes: body.modes.map(m => {
      const gain = power / (m.n - 1) ** 1.5;
      return { ...m, vc: clamp(m.vc + gain * Math.cos(m.n * angle), -KICK_TOP, KICK_TOP), vs: clamp(m.vs + gain * Math.sin(m.n * angle), -KICK_TOP, KICK_TOP) };
    }) };
  }

  // Speeding up and slowing down shake the skin and slosh the light (voice-orb-mock.html:108-119).
  function integrateSkin(body, ax, ay, dt, opts) {
    const jiggle = jiggleOf(opts), magnitude = Math.hypot(ax, ay), heading = Math.atan2(ay, ax);
    const kicked = disturb(body, heading, Math.min(.012, magnitude * .00135) * dt * jiggle, opts);
    const modes = kicked.modes.map(m => {
      const k = .022 * m.n ** 1.6, loss = Math.exp(-(.029 + m.n * .003) * dt * (2 - Math.min(1, jiggle)));
      const vc = (m.vc - k * m.c * dt) * loss, vs = (m.vs - k * m.s * dt) * loss;
      return { ...m, vc, vs, c: clamp(m.c + vc * dt, -SHAPE_TOP, SHAPE_TOP), s: clamp(m.s + vs * dt, -SHAPE_TOP, SHAPE_TOP) };
    });
    const flowX = (body.flowX + (-.07 * body.sloshX - .032 * ax * jiggle) * dt) * Math.pow(.94, dt);
    const flowY = (body.flowY + (-.07 * body.sloshY - .032 * ay * jiggle) * dt) * Math.pow(.94, dt);
    return { ...kicked, modes, flowX, flowY, sloshX: clamp(body.sloshX + flowX * dt, -SLOSH_TOP, SLOSH_TOP), sloshY: clamp(body.sloshY + flowY * dt, -SLOSH_TOP, SLOSH_TOP) };
  }

  // The voice's finer waves (voice-orb-mock.html:162-175).
  function pushVoice(body, angle, power, talk) {
    const t = talk || TALK;
    return { ...body, voice: body.voice.map(m => {
      const gain = power / (m.n - 1) ** 1.3;
      return { ...m, vc: clamp(m.vc + gain * Math.cos(m.n * angle), -t.top, t.top), vs: clamp(m.vs + gain * Math.sin(m.n * angle), -t.top, t.top) };
    }) };
  }

  function integrateVoice(body, dt, talk) {
    const t = talk || TALK;
    return { ...body, voice: body.voice.map(m => {
      const k = .03 * m.n ** 1.5, loss = Math.exp(-(.075 + m.n * .014) * dt);
      const vc = (m.vc - k * m.c * dt) * loss, vs = (m.vs - k * m.s * dt) * loss;
      return { ...m, vc, vs, c: clamp(m.c + vc * dt, -t.reach, t.reach), s: clamp(m.s + vs * dt, -t.reach, t.reach) };
    }) };
  }

  // One word, one push at a random side; a longer word pushes a little harder (voice-orb-mock.html:176-178).
  // Only the word's length is used. rng is called exactly once, as the mock calls Math.random once.
  function wordPush(body, len, opts, rng) {
    const o = opts || {}, talk = o.talk || TALK, strength = numberIn(o.strength, 0, 4, 1);
    const letters = typeof len === 'number' && Number.isFinite(len) ? Math.max(0, len) : 0;
    const a = (typeof rng === 'function' ? rng : Math.random)() * TAU, power = (talk.word + Math.min(letters, 10) * talk.letter) * strength;
    const pushed = disturb(pushVoice(body, a, power, talk), a, power * talk.big, o);
    return { ...pushed, flowX: pushed.flowX + Math.cos(a) * talk.slosh * strength, flowY: pushed.flowY + Math.sin(a) * talk.slosh * strength };
  }

  // The drop is pulled toward where it is held and its speeding up and slowing down shake the skin
  // (voice-orb-mock.html:234-242). hold is {x, y, dragging}; opts.bounds is [xmin, xmax, ymin, ymax] or nothing.
  function stepBody(body, hold, dt, opts) {
    if (!(dt > 0)) return body;
    const o = opts || {}, h = hold || {}, dragging = !!h.dragging, [xmin, xmax, ymin, ymax] = o.bounds || NO_BOUNDS;
    const bx = Number.isFinite(body.x) ? body.x : Number.isFinite(h.x) ? h.x : 0, by = Number.isFinite(body.y) ? body.y : Number.isFinite(h.y) ? h.y : 0;
    const hx = Number.isFinite(h.x) ? h.x : bx, hy = Number.isFinite(h.y) ? h.y : by;
    const stiffness = dragging ? .21 : .073, fx = (hx - bx) * stiffness, fy = (hy - by) * stiffness, damping = Math.pow(dragging ? .76 : .875, dt);
    let vx = clamp((body.vx + fx * dt) * damping, -SPEED_TOP, SPEED_TOP), vy = clamp((body.vy + fy * dt) * damping, -SPEED_TOP, SPEED_TOP);
    const x0 = bx + vx * dt, y0 = by + vy * dt, x = clamp(x0, xmin, xmax), y = clamp(y0, ymin, ymax);
    if (x0 !== x) vx *= -.43;
    if (y0 !== y) vy *= -.43;
    const moved = { ...body, x, y, vx, vy };
    return integrateVoice(integrateSkin(moved, (vx - body.vx) / dt, (vy - body.vy) / dt, dt, o), dt, o.talk);
  }

  // Pressing dents the drop where it is touched; letting go flicks it (voice-orb-mock.html:263 and 266).
  function press(body, angle, opts) {
    return disturb(body, angle, -.052 * jiggleOf(opts), opts);
  }
  function release(body, opts) {
    return disturb(body, Math.atan2(body.vy, body.vx), (.031 + Math.min(.055, Math.hypot(body.vx, body.vy) * .0028)) * jiggleOf(opts), opts);
  }

  // The skin's radius at one sample, in drop radii: the standing waves, the voice, and the small idle ripple, calmed by
  // the depth (voice-orb-mock.html:125-131).
  function surfaceAt(body, a, j, samples, o, depth) {
    const phase = o.phase || 0, i = o.index || 0, voice = body.voice || [];
    let r = 1;
    for (let k = 0; k < body.modes.length; k++) { const m = body.modes[k], [c, s] = a.waves[k]; r += m.c * c + m.s * s; }
    for (let k = 0; k < voice.length; k++) { const m = voice[k], [c, s] = a.voice[k]; r += m.c * c + m.s * s; }
    if (!o.paused) r += .014 * Math.sin(3 * j * TAU / samples + phase * 1.15 + i) + .007 * Math.cos(2 * j * TAU / samples - phase * .7 + i);
    if (depth !== 1) r = 1 + (r - 1) * depth;
    return clamp(r, .54, 1.49);
  }

  // The outline in units of the drop's radius, its area kept (voice-orb-mock.html:125-133).
  // opts.depth below 1 calms the shape around the circle and opts.range holds it between two radii (see orbView).
  // With opts.box (an open orb) the outline rests on that rounded rectangle instead, in CSS px from its centre (boxSkin).
  function skinPoints(body, angles, opts) {
    const o = opts || {}, list = angles || ANGLES, box = boxOf(o.box, o.diameter);
    if (box) return boxSkin(body, list, o, box);
    const samples = list.length, depth = depthOf(o);
    const surface = list.map((a, j) => surfaceAt(body, a, j, samples, o, depth));
    const volume = Math.sqrt(samples / surface.reduce((v, r) => v + r * r, 0)), range = rangeOf(o);
    if (!range) return list.map((a, j) => [a.x * surface[j] * volume, a.y * surface[j] * volume]);
    return list.map((a, j) => { const r = ease(surface[j] * volume, range); return [a.x * r, a.y * r]; });
  }

  function rangeOf(o) {
    const r = o.range;
    return Array.isArray(r) && r.length === 2 && r[0] > 0 && r[0] < 1 && r[1] > 1 ? r : null;
  }

  // Leaves a radius alone near the circle and eases it toward the edge of the range, smoothly and never past it.
  function ease(r, [lo, hi]) {
    const dev = r - 1, room = dev >= 0 ? hi - 1 : 1 - lo, size = Math.abs(dev), knee = room * KNEE;
    if (size <= knee) return r;
    return 1 + Math.sign(dev) * (knee + (room - knee) * Math.tanh((size - knee) / (room - knee)));
  }

  // How an orb draws its water: small, the mock's own drop; open, calmer by the open depth, held in OPEN_RANGE, and on
  // a canvas no wider than the window. diameter is the glass in CSS px, side the window's width.
  function orbView({ open, look, diameter, side } = {}) {
    const l = look || LOOK;
    if (!open) return { depth: 1, range: null, extent: EXTENT };
    const extent = diameter > 0 && side > 0 ? clamp(side / diameter, 1, EXTENT) : EXTENT;
    return { depth: numberIn(l.openDepth, 0, 1, LOOK.openDepth), range: OPEN_RANGE, extent };
  }

  /* ---------- the open orb's box: a rounded rectangle of water (SQ) ---------- */

  // An open glass's corner radius in CSS px: 7.5 percent of its short side, held to 8 to 28 px and whole.
  function roundOf(w, h) {
    if (!isSide(w) || !isSide(h)) return BOX.roundLo;
    return Math.round(clamp(BOX.round * Math.min(w, h), BOX.roundLo, BOX.roundHi));
  }

  // An open glass's water band in CSS px: the face is the glass inset by this.
  function bandOf(w, h) {
    if (!isSide(w) || !isSide(h)) return BOX.bandLo;
    return Math.max(BOX.bandLo, Math.round(BOX.band * Math.min(w, h)));
  }

  // The box from opts.box: its sides (one good side makes a square of it, none falls back to fallback, then 1 px), and
  // its corner, never more than half a side. Not an object means no box: the circle.
  function boxOf(b, fallback) {
    if (!b || typeof b !== 'object') return null;
    const side = v => (isSide(v) ? Math.min(v, BOX.top) : 0), f = side(fallback) || 1;
    const w = side(b.w) || side(b.h) || f, h = side(b.h) || side(b.w) || f;
    const round = typeof b.round === 'number' && Number.isFinite(b.round) && b.round >= 0 ? b.round : roundOf(w, h);
    return { w, h, round: Math.min(round, w / 2, h / 2) };
  }

  // The open box's own range in CSS px from its edge: the circle's OPEN_RANGE of half the short side, the dent also held
  // to KEEP of the corner's radius.
  function boxRange(box) {
    const half = Math.min(box.w, box.h) / 2;
    return [-Math.min((1 - OPEN_RANGE[0]) * half, BOX.keep * box.round), (OPEN_RANGE[1] - 1) * half];
  }

  // A range given in opts, held short of the face and the corners and to an eighth of the short side; anything else is
  // the box's own.
  function boxRangeOf(o, box) {
    const r = o.range;
    if (!Array.isArray(r) || r.length !== 2 || !Number.isFinite(r[0]) || !Number.isFinite(r[1]) || !(r[0] < 0) || !(r[1] > 0)) return boxRange(box);
    const deepest = Math.min(bandOf(box.w, box.h) - 1, BOX.keep * box.round);
    return [Math.max(r[0], -deepest), Math.min(r[1], BOX.swellTop * Math.min(box.w, box.h))];
  }

  // The room the canvas needs past the glass on each side: the swell, the state line's gap and its light.
  const marginOfSwell = swell => Math.ceil(swell + HALO.gap + HALO.blur);
  const marginFor = box => marginOfSwell(boxRange(box)[1]);
  const marginOf = (o, box) => numberIn(o.margin, 0, BOX.marginTop, marginFor(box));

  // The box's own range, its swell held so the edge, the state line's gap and its line stay inside the room the window
  // has past the glass (no room given, or one it cannot read, is no limit).
  function roomedRange(box, room) {
    const own = boxRange(box);
    if (typeof room !== 'number' || !Number.isFinite(room) || room < 0) return own;
    return [own[0], Math.min(own[1], Math.max(BOX.swellLeast, room - BOX.roomPad))];
  }

  /**
   * How an open orb draws its water on its box: the glass in CSS px with its corner, the open depth, the range its edge
   * moves in (CSS px from the edge, out is positive), the margin the canvas needs past the glass on each side, and how
   * far past the glass the state line's outer edge can reach (reach). Given the room the window has past the glass, the
   * swell is held so the edge and its line never leave the window. Small orbs keep orbView({ open: false }) and the circle.
   * @param {{look?: {openDepth?: number}, w?: number, h?: number, room?: number}} [opts] w and h the glass in CSS px (518
   *   square if none); room the CSS px between the glass and the window's nearest edge
   * @returns {{box: {w: number, h: number, round: number}, depth: number, range: number[], margin: number, reach: number}} frozen
   */
  function boxView(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}, l = o.look && typeof o.look === 'object' ? o.look : LOOK;
    const box = boxOf({ w: o.w, h: o.h }, BOX.side), range = roomedRange(box, o.room);
    return Object.freeze({ box: Object.freeze(box), depth: numberIn(l.openDepth, 0, 1, LOOK.openDepth), range: Object.freeze(range), margin: marginOfSwell(range[1]),
      reach: range[1] + HALO.gap + HALO.needsWidth / 2 });
  }

  // Signed distance from (x, y) to the box's edge: below 0 inside.
  function edgeOf(x, y, b) {
    const qx = Math.abs(x) - (b.w / 2 - b.round), qy = Math.abs(y) - (b.h / 2 - b.round);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - b.round;
  }

  /**
   * Whether a point, in CSS px from the glass's centre, is on the rounded rectangle grown by slop px.
   * @param {number} x
   * @param {number} y
   * @param {{w: number, h: number, round?: number}} box
   * @param {number} [slop] px, 0 if none
   * @returns {boolean} false for anything it cannot read
   */
  function inBox(x, y, box, slop) {
    if (!box || typeof box !== 'object' || !isSide(box.w) || !isSide(box.h) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const grow = typeof slop === 'number' && Number.isFinite(slop) ? Math.max(0, slop) : 0;
    return edgeOf(x, y, boxOf(box, 0)) <= grow;
  }

  // A quarter turn of samples runs from the middle of the right side (a), round the corner (c), to the middle of the
  // bottom (b). The shares say how much of the quarter's samples each takes: the corner at least BOX.corner, the sides
  // the rest by their lengths.
  function quarterOf(box) {
    const a = box.h / 2 - box.round, b = box.w / 2 - box.round, c = Math.PI * box.round / 2, sides = a + b;
    if (!(sides > 0)) return { a, b, c, sa: 0, sc: 1, sb: 0 };
    const sc = Math.max(BOX.corner, c / (sides + c)), sa = (1 - sc) * a / sides;
    return { a, b, c, sa, sc, sb: 1 - sc - sa };
  }

  // The resting point at t (0 to 1) of the first quarter: [x, y, normal x, normal y, edge length per unit of t].
  function quarterPoint(t, box, q) {
    const cx = box.w / 2 - box.round, cy = box.h / 2 - box.round;
    if (t < q.sa) return [box.w / 2, t / q.sa * q.a, 1, 0, q.a / q.sa];
    if (t < q.sa + q.sc || !(q.sb > 0)) {
      const turn = Math.min(1, (t - q.sa) / q.sc) * Math.PI / 2, nx = Math.cos(turn), ny = Math.sin(turn);
      return [cx + box.round * nx, cy + box.round * ny, nx, ny, q.c / q.sc];
    }
    return [cx * (1 - Math.min(1, (t - q.sa - q.sc) / q.sb)), box.h / 2, 0, 1, q.b / q.sb];
  }

  // The resting point for a sample at angle a: the first quarter's, mirrored into the quarter the angle is in.
  function restAt(angle, box, q) {
    const u = ((angle / TAU) % 1 + 1) % 1, k = Math.min(3, Math.floor(u * 4)), t = u * 4 - k;
    const [x, y, nx, ny, ds] = quarterPoint(k % 2 ? 1 - t : t, box, q), sx = k === 1 || k === 2 ? -1 : 1, sy = k >= 2 ? -1 : 1;
    return [sx * x, sy * y, sx * nx, sy * ny, ds];
  }

  // Leaves a shift alone near the edge and eases it toward the end of the range, smoothly and never past it.
  function easeBy(d, [lo, hi]) {
    const room = d >= 0 ? hi : -lo, size = Math.abs(d), knee = room * KNEE;
    if (!(room > 0)) return 0;
    if (size <= knee) return d;
    return Math.sign(d) * (knee + (room - knee) * Math.tanh((size - knee) / (room - knee)));
  }

  // The circle's wave in the direction theta from the centre, in drop radii past 1: surfaceAt's sum, taken at any angle
  // rather than at a sample's own (surfaceAt keeps its tables so the drop stays expression for expression the mock's).
  function liftAt(body, theta, o, depth) {
    const phase = o.phase || 0, i = o.index || 0, voice = body.voice || [];
    let r = 1;
    for (const m of body.modes) r += m.c * Math.cos(m.n * theta) + m.s * Math.sin(m.n * theta);
    for (const m of voice) r += m.c * Math.cos(m.n * theta) + m.s * Math.sin(m.n * theta);
    if (!o.paused) r += .014 * Math.sin(3 * theta + phase * 1.15 + i) + .007 * Math.cos(2 * theta - phase * .7 + i);
    if (depth !== 1) r = 1 + (r - 1) * depth;
    return clamp(r, .54, 1.49) - 1;
  }

  // The skin on a box, in CSS px from its centre. Each sample rests on the rounded rectangle (spaced by restAt, so the
  // corners keep enough points) and moves along the normal there by the circle's own wave in that point's direction
  // from the centre, times half the short side: a push at angle a moves the edge at angle a, and a corner moves as one
  // piece. The mean shift along the edge is taken out, as the drop keeps its area, and the shift is eased into the range.
  function boxSkin(body, list, o, box) {
    const q = quarterOf(box), half = Math.min(box.w, box.h) / 2, range = boxRangeOf(o, box), depth = depthOf(o);
    const rest = list.map(a => restAt(Math.atan2(a.y, a.x), box, q));
    const lift = rest.map(([x, y]) => liftAt(body, Math.atan2(y, x), o, depth));
    const weight = rest.reduce((s, p) => s + p[4], 0), mean = weight > 0 ? rest.reduce((s, p, j) => s + p[4] * lift[j], 0) / weight : 0;
    return rest.map(([x, y, nx, ny], j) => { const d = easeBy((lift[j] - mean) * half, range); return [x + nx * d, y + ny * d]; });
  }

  function skinPath(points, P2D) {
    const path = new P2D(), last = points[points.length - 1];
    path.moveTo((last[0] + points[0][0]) / 2, (last[1] + points[0][1]) / 2);
    points.forEach(([x, y], j) => { const q = points[(j + 1) % points.length]; path.quadraticCurveTo(x, y, (x + q[0]) / 2, (y + q[1]) / 2); });
    path.closePath();
    return path;
  }

  function rgbOf(color) {
    if (Array.isArray(color) && color.length === 3 && color.every(n => typeof n === 'number' && Number.isFinite(n))) return color.join(',');
    if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) return [1, 3, 5].map(n => parseInt(color.slice(n, n + 2), 16)).join(',');
    if (typeof color === 'string' && /^\d{1,3},\d{1,3},\d{1,3}$/.test(color)) return color;
    return FALLBACK_RGB;
  }

  function pathMaker(o) {
    const P2D = (o && o.Path2D) || root.Path2D;
    if (typeof P2D !== 'function') throw new Error('Drawing the water needs Path2D, which this page does not have.');
    return P2D;
  }

  // The body of the drop: a lit fill, then the ribbons, then the rim, all inside the skin (voice-orb-mock.html:137-152).
  function paintFill(g, color, sx, sy) {
    const fill = g.createRadialGradient(-.33 + sx * .18, -.48 + sy * .16, .02, .08, .18, 1.36);
    fill.addColorStop(0, 'rgba(198,235,236,.82)'); fill.addColorStop(.21, 'rgba(' + color + ',.65)'); fill.addColorStop(.48, '#183339'); fill.addColorStop(.65, '#0c2027'); fill.addColorStop(.84, 'rgba(' + color + ',.85)'); fill.addColorStop(1, '#c7faff');
    g.fillStyle = fill; g.fillRect(-1.7, -1.7, 3.4, 3.4);
  }

  // Refracted ribbons lag behind the outline, then wash back through the drop.
  function paintRibbons(g, P2D, color, sx, sy, phase, i) {
    g.save(); g.translate(sx * .26, sy * .27); g.rotate(-.52 + sx * .5 + .09 * Math.sin(phase * .8 + i));
    for (let j = 0; j < 3; j++) {
      const t = j * .18 + .05 * Math.sin(phase * 1.3 + i + j), path = new P2D();
      path.moveTo(-1.5, -.76 + t); path.bezierCurveTo(-.65, -1.18 + t + sy * .65, -.49, .57 + t + sx * .4, .11, .46 + t);
      path.bezierCurveTo(.68, .38 + t, 1.04, -.49 + t + sy * .45, 1.53, -.14 + t);
      g.strokeStyle = shineStops(g.createLinearGradient(-1, -.3, 1, .3), color, j); g.lineWidth = j === 0 ? .105 : .027; g.stroke(path);
    }
    g.restore();
  }

  function shineStops(shine, color, j) {
    shine.addColorStop(0, 'transparent'); shine.addColorStop(.29, 'rgba(' + color + ',.62)'); shine.addColorStop(.58, 'rgba(228,255,254,' + (j === 0 ? .9 : .4) + ')'); shine.addColorStop(1, 'transparent');
    return shine;
  }

  function rimStops(rim, color) {
    rim.addColorStop(0, '#f0ffff'); rim.addColorStop(.27, 'rgba(188,226,231,.24)'); rim.addColorStop(.52, 'rgba(167,231,248,.07)'); rim.addColorStop(.84, 'rgba(' + color + ',.96)'); rim.addColorStop(1, '#d6fff4');
    return rim;
  }

  function paintRim(g, skin, color) {
    const rim = rimStops(g.createLinearGradient(-.8, -.95, 1, 1), color);
    g.strokeStyle = rim; g.lineWidth = .13; g.stroke(skin);
  }

  // A point of the drop (in drop radii from its centre) carried into the box's band: its direction from the centre is
  // kept, and its distance in from the drop's rim becomes its distance in from the box's edge, the drop's outer
  // ribbonBand of a radius spanning the band. The point is where its direction meets the box inset by that distance (a
  // rounded rectangle whose corner is the box's less it). Deeper than the band is under the face; past the rim is outside
  // the skin, and the skin's clip hides it.
  function intoBand(u, v, box, band) {
    const r = Math.hypot(u, v), depth = (1 - r) * band / BOX.ribbonBand;
    const inset = { w: box.w - 2 * depth, h: box.h - 2 * depth, round: Math.max(BOX.ribbonRound, box.round - depth) };
    if (!(r > 1e-9) || !(inset.w > 0) || !(inset.h > 0)) return [0, 0];
    const dx = u / r, dy = v / r, at = edgeAlong(Math.abs(dx), Math.abs(dy), inset);
    return [dx * at, dy * at];
  }

  // How far from the centre the rounded rectangle's edge is along a direction (ax, ay, both 0 or more, of length 1):
  // on a straight side, or on the corner's arc, so a ribbon carried round a corner turns with it, without a crease.
  function edgeAlong(ax, ay, box) {
    const hw = box.w / 2, hh = box.h / 2, round = box.round, t = Math.min(hw / ax, hh / ay);
    if (ax * t <= hw - round || ay * t <= hh - round) return t;
    const cx = hw - round, cy = hh - round, b = ax * cx + ay * cy;
    return b + Math.sqrt(Math.max(0, b * b - cx * cx - cy * cy + round * round));
  }

  // One cubic of the drop's ribbon, traced into the box (toBox) after its first point: ribbonSteps spans, each halved
  // again (up to ribbonSplits times) where it can show (from ribbonShows of a radius out) while the traced curve's middle
  // strays more than ribbonFlat px from the line drawn for it, so a ribbon carried round a corner follows it closely and
  // a straight run, or one under the face, costs a few points.
  function traceCubic(path, toBox, p0, p1, p2, p3) {
    const at = t => { const a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, c = 3 * (1 - t) * t * t, d = t ** 3;
      return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]; };
    const span = (t0, from, t1, splits) => {
      const q = at(t1), to = toBox(...q), shows = Math.max(Math.hypot(...from.drop), Math.hypot(...q)) >= BOX.ribbonShows;
      if (splits > 0 && shows) {
        const tm = (t0 + t1) / 2, m = toBox(...at(tm));
        if (Math.hypot(m[0] - (from.box[0] + to[0]) / 2, m[1] - (from.box[1] + to[1]) / 2) > BOX.ribbonFlat) return span(tm, span(t0, from, tm, splits - 1), t1, splits - 1);
      }
      path.lineTo(...to);
      return { drop: q, box: to };
    };
    let last = { drop: p0, box: toBox(...p0) };
    for (let s = 1; s <= BOX.ribbonSteps; s++) last = span((s - 1) / BOX.ribbonSteps, last, s / BOX.ribbonSteps, BOX.ribbonSplits);
  }

  // On a box the ribbons are laid out as on the drop (the same turn, slosh and wash), then carried into the band round the
  // face (intoBand), so the swoosh that hugs the drop's lower right rim runs along the box's lower right band, crossing
  // the face's edge rather than peeking out from under it. Stroked in CSS px, the drop's widths as the band takes them.
  function paintBoxRibbons(g, P2D, color, sx, sy, phase, i, box) {
    const band = bandOf(box.w, box.h), kx = box.w / 2 * BOX.reach, ky = box.h / 2 * BOX.reach, unit = 2 * band;   // widths: the drop's, a radius as twice the band
    const turn = -.52 + sx * .5 + .09 * Math.sin(phase * .8 + i), cos = Math.cos(turn), sin = Math.sin(turn), ox = sx * .26, oy = sy * .27;
    const drop = (x, y) => [ox + cos * x - sin * y, oy + sin * x + cos * y];
    const toBox = (u, v) => intoBand(u, v, box, band), at = (x, y) => { const [u, v] = drop(x, y); return [kx * u, ky * v]; };
    for (let j = 0; j < 3; j++) {
      const t = j * .18 + .05 * Math.sin(phase * 1.3 + i + j), path = new P2D(), start = drop(-1.5, -.76 + t), mid = drop(.11, .46 + t);
      path.moveTo(...toBox(...start));
      traceCubic(path, toBox, start, drop(-.65, -1.18 + t + sy * .65), drop(-.49, .57 + t + sx * .4), mid);
      traceCubic(path, toBox, mid, drop(.68, .38 + t), drop(1.04, -.49 + t + sy * .45), drop(1.53, -.14 + t));
      g.strokeStyle = shineStops(g.createLinearGradient(...at(-1, -.3), ...at(1, .3)), color, j); g.lineWidth = (j === 0 ? .105 : .027) * unit; g.stroke(path);
    }
  }

  // The rim's light runs corner to corner of the box, as it runs across the drop.
  function paintBoxRim(g, skin, color, box) {
    const hw = box.w / 2, hh = box.h / 2, rx = hw * BOX.rimReach, ry = hh * BOX.rimReach;
    g.strokeStyle = rimStops(g.createLinearGradient(-.8 * rx, -.95 * ry, rx, ry), color); g.lineWidth = .13 * Math.min(hw, hh); g.stroke(skin);
  }

  // The canvas for a box: the glass and its margin on each side, centred, in CSS px, at the page's ratio held to
  // DPR_TOP and to the box's pixel budget. Sized only when its size changes.
  function boxCanvas(g, o, box) {
    const margin = marginOf(o, box), cw = box.w + 2 * margin, ch = box.h + 2 * margin;
    const dpr = Math.min(o.dpr > 0 ? Math.min(o.dpr, DPR_TOP) : 1, Math.sqrt(BOX.pixels / (cw * ch)));
    const pw = Math.ceil(cw * dpr), ph = Math.ceil(ch * dpr), canvas = g.canvas;
    if (canvas && (canvas.width !== pw || canvas.height !== ph)) { canvas.height = ph; canvas.width = pw; }
    return { cw, ch, pw, ph };
  }

  // The open orb's water on its box: the same fill, ribbons and rim as the drop, laid over the rectangle.
  function drawBox(g, body, o, P2D, box) {
    const { cw, ch, pw, ph } = boxCanvas(g, o, box), half = Math.min(box.w, box.h) / 2;
    g.setTransform(pw / cw, 0, 0, ph / ch, pw / 2, ph / 2); g.clearRect(-cw / 2, -ch / 2, cw, ch);
    const color = rgbOf(o.color), sx = body.sloshX, sy = body.sloshY, phase = o.phase || 0, i = o.index || 0;
    const points = boxSkin(body, o.angles || ANGLES, o, box), skin = skinPath(points, P2D);
    g.save(); g.clip(skin);
    g.save(); g.scale(box.w / 2 * BOX.reach, box.h / 2 * BOX.reach); paintFill(g, color, sx, sy); g.restore();
    paintBoxRibbons(g, P2D, color, sx, sy, phase, i, box);
    paintBoxRim(g, skin, color, box);
    g.restore(); g.strokeStyle = 'rgba(218,253,249,.58)'; g.lineWidth = .014 * half; g.stroke(skin);
    return points;
  }

  // Draws the drop into ctx2d, sizing its canvas the way the mock does (voice-orb-mock.html:120-154).
  // opts: diameter (CSS px), dpr, phase, index (the mock's per-model offset), color ([r,g,b] or #rrggbb), paused,
  // depth, extent (half the canvas side in drop radii; 1.65 is the mock's), angles, Path2D. Answers the skin points.
  // With opts.box (from boxView, with its margin, depth and range) it draws an open orb's rounded rectangle of water on a
  // canvas of the box and its margin, and answers the skin in CSS px from the glass's centre.
  function drawWater(g, body, opts) {
    const o = opts || {}, P2D = pathMaker(o), box = boxOf(o.box, o.diameter);
    if (box) return drawBox(g, body, o, P2D, box);
    const extent = o.extent > 0 ? o.extent : EXTENT, diameter = o.diameter > 0 ? o.diameter : 1;
    const px = Math.ceil(diameter * extent * Math.min(o.dpr || 1, DPR_TOP)), canvas = g.canvas;
    if (canvas && canvas.width !== px) { canvas.height = px; canvas.width = px; }
    g.setTransform(px / (2 * extent), 0, 0, px / (2 * extent), px / 2, px / 2); g.clearRect(-extent, -extent, 2 * extent, 2 * extent);
    const color = rgbOf(o.color), sx = body.sloshX, sy = body.sloshY, phase = o.phase || 0, i = o.index || 0;
    const points = skinPoints(body, o.angles, o), skin = skinPath(points, P2D);
    g.save(); g.clip(skin);
    paintFill(g, color, sx, sy);
    paintRibbons(g, P2D, color, sx, sy, phase, i);
    paintRim(g, skin, color);
    g.restore(); g.strokeStyle = 'rgba(218,253,249,.58)'; g.lineWidth = .014; g.stroke(skin);
    return points;
  }

  function glowColor(state) {
    if (state === 'working' || state === 'listening') return GLOW[state];
    return NEEDS.has(state) ? GLOW.needs : '';
  }

  // The state, drawn from the skin: its own outline a little outside the drop, stroked in the state's colour, and the
  // soft light the whole outline casts outward, as the old CSS halo's box cast its box-shadow. Call it after drawWater on
  // the same context, with the same diameter and extent. opts: points (from drawWater), diameter, extent, alpha, and gap,
  // width and blur in CSS px; halo (0 to 1, default 1) scales only the cast light, so a working orb's light can breathe
  // while its line holds. Answers whether it drew (idle draws nothing).
  // With opts.box (and its margin, as drawWater had them) the line is gap px outside the skin along its outward normal.
  function drawGlow(g, body, state, opts) {
    const color = glowColor(state);
    if (!color) return false;
    const o = opts || {}, P2D = pathMaker(o), box = boxOf(o.box, o.diameter);
    if (box) return glowBox(g, body, state, color, o, P2D, box);
    const extent = o.extent > 0 ? o.extent : EXTENT, radius = (o.diameter > 0 ? o.diameter : 1) / 2;
    const points = o.points || skinPoints(body, o.angles, o), unit = ((g.canvas && g.canvas.width) || 0) / (2 * extent), perPx = unit / radius;
    const gap = 1 + numberIn(o.gap, 0, radius, HALO.gap) / radius;
    const outline = skinPath(points.map(([x, y]) => [x * gap, y * gap]), P2D);
    const width = numberIn(o.width, .5, HALO.widest, color === GLOW.needs ? HALO.needsWidth : HALO.width) / radius;
    strokeGlow(g, P2D, outline, state, color, o, { halfW: extent, halfH: extent, unit, perPx, width });
    return true;
  }

  // The glow on a box: the canvas is in CSS px, so its widths and gap are too.
  function glowBox(g, body, state, color, o, P2D, box) {
    const margin = marginOf(o, box), cw = box.w + 2 * margin, ch = box.h + 2 * margin, half = Math.min(box.w, box.h) / 2;
    const points = o.points || boxSkin(body, o.angles || ANGLES, o, box), unit = ((g.canvas && g.canvas.width) || 0) / cw;
    const outline = skinPath(outward(points, numberIn(o.gap, 0, half, HALO.gap)), P2D);
    const width = numberIn(o.width, .5, HALO.widest, color === GLOW.needs ? HALO.needsWidth : HALO.width);
    strokeGlow(g, P2D, outline, state, color, o, { halfW: cw / 2, halfH: ch / 2, unit, perPx: unit, width });
    return true;
  }

  // The outline's light, then its line over it. at: halfW and halfH (half the canvas in its own units), unit (device px
  // per unit), perPx (device px per CSS px) and the line's width in canvas units.
  function strokeGlow(g, P2D, outline, state, color, o, at) {
    const alpha = numberIn(o.alpha, 0, 1, 1), halo = numberIn(o.halo, 0, 1, 1), listening = state === 'listening';
    const blur = at.perPx * numberIn(o.blur, 0, HALO.blurTop, listening ? HALO.listeningBlur : HALO.blur);   // canvas blurs in device px
    g.save();
    g.globalAlpha = alpha;
    g.shadowColor = listening ? HALO.listeningGlow : color;
    g.shadowBlur = blur;
    if (blur > 0 && halo > 0) paintHalo(g, P2D, outline, color, at, halo < 1 ? alpha * halo : null);   // no blur, no light to cast
    g.strokeStyle = color; g.lineWidth = at.width;
    g.stroke(outline);
    g.restore();
  }

  // Each point moved gap px along the skin's outward normal, found from its neighbours (from the centre where they meet).
  function outward(points, gap) {
    const n = points.length, turn = points.reduce((s, [x, y], j) => { const [u, v] = points[(j + 1) % n]; return s + x * v - u * y; }, 0) < 0 ? -1 : 1;
    return points.map(([x, y], j) => {
      const [px, py] = points[(j + n - 1) % n], [qx, qy] = points[(j + 1) % n], tx = qx - px, ty = qy - py, len = Math.hypot(tx, ty);
      if (len > 1e-9) return [x + turn * gap * ty / len, y - turn * gap * tx / len];
      const r = Math.hypot(x, y);
      return r > 0 ? [x + gap * x / r, y + gap * y / r] : [x + gap, y];
    });
  }

  // The light falls only outside the outline: the clip is the whole canvas with the outline cut out of it. The outline is
  // filled off the canvas and only its blurred shadow is brought back over it; the shadow's offset is in device px and the
  // transform leaves it alone. Uses the shadow colour and blur already set on g, and alpha when one is given.
  function paintHalo(g, P2D, outline, color, at, alpha) {
    const outside = new P2D(), away = HALO.away * Math.max(at.halfW, at.halfH);   // two whole canvases to the right
    outside.rect(-at.halfW, -at.halfH, 2 * at.halfW, 2 * at.halfH); outside.addPath(outline);
    g.save();
    if (alpha !== null) g.globalAlpha = alpha;
    g.clip(outside, 'evenodd');
    g.translate(away, 0); g.shadowOffsetX = -away * at.unit;
    g.fillStyle = color; g.fill(outline);
    g.restore();
  }

  // How much is still moving: shape, voice, slosh and the drop's own speed. Near zero means the drop is at rest.
  function energy(body) {
    const sum = list => (list || []).reduce((e, m) => e + m.c * m.c + m.s * m.s + m.vc * m.vc + m.vs * m.vs, 0);
    return sum(body.modes) + sum(body.voice) + body.sloshX * body.sloshX + body.sloshY * body.sloshY + body.flowX * body.flowX + body.flowY * body.flowY +
      (body.vx * body.vx + body.vy * body.vy) * VELOCITY_WEIGHT;
  }

  // The look from /api/state (config look): Jiggle 0.4 and open depth 0.3 unless the state says otherwise.
  function readLook(state) {
    const look = state && typeof state === 'object' && state.look && typeof state.look === 'object' ? state.look : {};
    return { jiggle: numberIn(look.jiggle, 0, JIGGLE_TOP, LOOK.jiggle), openDepth: numberIn(look.openDepth, 0, 1, LOOK.openDepth) };
  }

  return Object.freeze({ TAU, SAMPLES, MODES, VOICE, TALK, LOOK, GLOW, EXTENT, ANGLES, OPEN_RANGE, FACE, makeAngles, waterBody, disturb,
    integrateSkin, pushVoice, integrateVoice, wordPush, stepBody, press, release, skinPoints, orbView, drawWater, drawGlow, glowColor,
    energy, readLook, clamp, roundOf, bandOf, boxView, inBox });
});
