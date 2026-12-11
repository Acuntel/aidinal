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

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const numberIn = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
  const jiggleOf = o => numberIn(o && o.jiggle, 0, JIGGLE_TOP, LOOK.jiggle);
  const depthOf = o => numberIn(o && o.depth, 0, 1, 1);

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

  // The outline in units of the drop's radius, its area kept (voice-orb-mock.html:125-133).
  // opts.depth below 1 calms the shape around the circle and opts.range holds it between two radii (see orbView).
  function skinPoints(body, angles, opts) {
    const o = opts || {}, list = angles || ANGLES, samples = list.length, phase = o.phase || 0, i = o.index || 0, depth = depthOf(o), voice = body.voice || [];
    const surface = list.map((a, j) => {
      let r = 1;
      for (let k = 0; k < body.modes.length; k++) { const m = body.modes[k], [c, s] = a.waves[k]; r += m.c * c + m.s * s; }
      for (let k = 0; k < voice.length; k++) { const m = voice[k], [c, s] = a.voice[k]; r += m.c * c + m.s * s; }
      if (!o.paused) r += .014 * Math.sin(3 * j * TAU / samples + phase * 1.15 + i) + .007 * Math.cos(2 * j * TAU / samples - phase * .7 + i);
      if (depth !== 1) r = 1 + (r - 1) * depth;
      return clamp(r, .54, 1.49);
    });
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
      const shine = g.createLinearGradient(-1, -.3, 1, .3);
      shine.addColorStop(0, 'transparent'); shine.addColorStop(.29, 'rgba(' + color + ',.62)'); shine.addColorStop(.58, 'rgba(228,255,254,' + (j === 0 ? .9 : .4) + ')'); shine.addColorStop(1, 'transparent');
      g.strokeStyle = shine; g.lineWidth = j === 0 ? .105 : .027; g.stroke(path);
    }
    g.restore();
  }

  function paintRim(g, skin, color) {
    const rim = g.createLinearGradient(-.8, -.95, 1, 1);
    rim.addColorStop(0, '#f0ffff'); rim.addColorStop(.27, 'rgba(188,226,231,.24)'); rim.addColorStop(.52, 'rgba(167,231,248,.07)'); rim.addColorStop(.84, 'rgba(' + color + ',.96)'); rim.addColorStop(1, '#d6fff4');
    g.strokeStyle = rim; g.lineWidth = .13; g.stroke(skin);
  }

  // Draws the drop into ctx2d, sizing its canvas the way the mock does (voice-orb-mock.html:120-154).
  // opts: diameter (CSS px), dpr, phase, index (the mock's per-model offset), color ([r,g,b] or #rrggbb), paused,
  // depth, extent (half the canvas side in drop radii; 1.65 is the mock's), angles, Path2D. Answers the skin points.
  function drawWater(g, body, opts) {
    const o = opts || {}, P2D = pathMaker(o), extent = o.extent > 0 ? o.extent : EXTENT, diameter = o.diameter > 0 ? o.diameter : 1;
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
  function drawGlow(g, body, state, opts) {
    const color = glowColor(state);
    if (!color) return false;
    const o = opts || {}, P2D = pathMaker(o), extent = o.extent > 0 ? o.extent : EXTENT, radius = (o.diameter > 0 ? o.diameter : 1) / 2;
    const alpha = numberIn(o.alpha, 0, 1, 1), halo = numberIn(o.halo, 0, 1, 1);
    const points = o.points || skinPoints(body, o.angles, o), unit = ((g.canvas && g.canvas.width) || 0) / (2 * extent), perPx = unit / radius;
    const gap = 1 + numberIn(o.gap, 0, radius, HALO.gap) / radius, listening = state === 'listening';
    const outline = skinPath(points.map(([x, y]) => [x * gap, y * gap]), P2D);
    const blur = perPx * numberIn(o.blur, 0, HALO.blurTop, listening ? HALO.listeningBlur : HALO.blur);   // canvas blurs in device px
    g.save();
    g.globalAlpha = alpha;
    g.shadowColor = listening ? HALO.listeningGlow : color;
    g.shadowBlur = blur;
    if (blur > 0 && halo > 0) paintHalo(g, P2D, outline, color, extent, unit, halo < 1 ? alpha * halo : null);   // no blur, no light to cast
    g.strokeStyle = color; g.lineWidth = numberIn(o.width, .5, HALO.widest, color === GLOW.needs ? HALO.needsWidth : HALO.width) / radius;
    g.stroke(outline);
    g.restore();
    return true;
  }

  // The light falls only outside the outline: the clip is the whole canvas with the outline cut out of it. The outline is
  // filled off the canvas and only its blurred shadow is brought back over it; the shadow's offset is in device px and the
  // transform leaves it alone. Uses the shadow colour and blur already set on g, and alpha when one is given.
  function paintHalo(g, P2D, outline, color, extent, unit, alpha) {
    const outside = new P2D(), away = HALO.away * extent;   // in drop radii; the canvas is 2 * extent across
    outside.rect(-extent, -extent, 2 * extent, 2 * extent); outside.addPath(outline);
    g.save();
    if (alpha !== null) g.globalAlpha = alpha;
    g.clip(outside, 'evenodd');
    g.translate(away, 0); g.shadowOffsetX = -away * unit;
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
    energy, readLook, clamp });
});
