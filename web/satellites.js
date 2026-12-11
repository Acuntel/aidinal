// The satellite drops' buttons, drawn from data: lib/satellite-model.js layout() gives where each drop sits and view()
// its sentence, and render(state) gives one see-through button over each drop, so a drop can be pointed at, clicked
// and found by a screen reader. The water of the drops, always round, is drawn by createSprites on one canvas each in
// the orb's own frame loop; these buttons only lie on top of it. render reads neither the page nor the clock, and
// createSprites is given its canvases and its clock, so tests run both under Node; everything shown is escaped. State
// goes in data-state, never in a class name (state class names are the finish's colours). In a page this is
// window.AidinalSatellitesPage.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalSatellitesPage = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const SLOP = 3;                    // px of button past a drop's edge, as lib/satellite-model.js hit() counts them
  const STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
  const UNNAMED = 'A helper of this orb.';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const px = n => `${Math.round(n * 10) / 10}px`;

  function buttonOf(d, views, cx, cy) {
    const x = num(d.x), y = num(d.y), r = num(d.r);
    if (!(typeof d.id === 'string' && d.id) || [x, y, r].some(Number.isNaN) || r <= 0) return '';
    const view = isObj(views) && isObj(views[d.id]) ? views[d.id] : null;
    const label = view && typeof view.label === 'string' && view.label ? view.label : UNNAMED;
    const state = STATES.includes(d.state) ? d.state : 'done';
    const side = 2 * (r + SLOP);
    const style = `left:${px(cx + x - r - SLOP)};top:${px(cy + y - r - SLOP)};width:${px(side)};height:${px(side)}`;
    return `<button type="button" class="sat" data-sat="${esc(d.id)}" data-state="${state}" style="${style}" aria-label="${esc(label)}" title="${esc(label)}"></button>`;
  }

  /**
   * One button over each drop.
   * @param {{drops?: object[], views?: Object<string, {label: string}>, center?: {x: number, y: number}}} state drops
   *   from layout(), each satellite's view() by id, and the middle of the glass in the page
   * @returns {string}
   */
  function render(state) {
    const s = isObj(state) ? state : {};
    const center = isObj(s.center) ? s.center : {};
    const cx = Number.isFinite(center.x) ? center.x : 0, cy = Number.isFinite(center.y) ? center.y : 0;
    const list = Array.isArray(s.drops) ? s.drops.filter(isObj) : [];
    return list.map(d => buttonOf(d, s.views, cx, cy)).join('');
  }

  // ---------- the drops' water, in a page ----------

  const SPRITE = Object.freeze({ samples: 48, paints: 3, beat: 45, knock: 0.025, dprTop: 1.8, quiet: '.62' });

  // One drop: its own model's glass, a mint line while it runs and an orange one when it failed, sized to the drop.
  function paintOf(water, angles, now) {
    return sp => {
      const t = now(), r = sp.r, gap = Math.max(1, r * 0.18), blur = Math.max(2, Math.min(10, r * 0.7)), extent = 1 + (gap + 2.2 * blur) / r;
      const o = { diameter: 2 * r, dpr: Math.min(t.dpr || 1, SPRITE.dprTop), phase: t.phase + sp.seed, index: sp.seed, color: sp.color, paused: t.paused, angles, extent };
      const points = water.drawWater(sp.g, sp.body, o), glow = sp.state === 'running' ? 'working' : sp.state === 'failed' ? 'failed' : '';
      if (glow) water.drawGlow(sp.g, sp.body, glow, { ...o, points, gap, blur, width: Math.max(0.6, r * 0.09) });
      sp.extent = extent;
    };
  }

  /**
   * The satellites' water drops in a page, one canvas each, drawn in the orb's own frame loop (never run under Node by
   * the app). place(drops, center, colorOf) puts each drop's canvas where layout() put it, painting it again only when
   * its glass, state or size changed, and takes away the canvases of drops gone; step(dt) settles the drops still moving,
   * paints at most three of them again a frame and now and then knocks a running one; moving() says whether any moves.
   * @param {{water: object, rest: number, layer: {append: Function}, now: Function, make?: Function, random?: Function}} deps
   *   water: lib/water.js; rest: the energy under which a drop is still (lib/water-loop.js REST); layer: where the
   *   canvases go; now(): {phase, jiggle, paused, dpr} at this moment; make(): a new canvas; random(): 0 to 1
   * @returns {{place: Function, step: Function, moving: Function}}
   */
  function createSprites({ water, rest, layer, now, make, random } = {}) {
    if (!isObj(water) || !layer || typeof now !== 'function') throw new Error('Drawing the satellite drops needs the water and a layer to draw in.');
    const newCanvas = typeof make === 'function' ? make : () => document.createElement('canvas'), rnd = typeof random === 'function' ? random : Math.random;
    const paint = paintOf(water, water.makeAngles(SPRITE.samples), now), sprites = new Map();
    let drops = [], turn = 0, beat = 0, moving = false;
    function spriteOf(d) {
      if (sprites.has(d.id)) return sprites.get(d.id);
      const canvas = newCanvas(), body = water.disturb({ ...water.waterBody(), x: 0, y: 0 }, rnd() * water.TAU, SPRITE.knock, { paused: now().paused });
      layer.append(canvas); moving = true;
      const sp = { canvas, g: canvas.getContext('2d'), body, seed: rnd() * 9, key: '', extent: 1, r: d.r, state: d.state, color: '' };
      sprites.set(d.id, sp);
      return sp;
    }
    function place(list, center, colorOf) {
      drops = Array.isArray(list) ? list : [];
      const keep = new Set(drops.map(d => d.id));
      for (const [id, sp] of sprites) if (!keep.has(id)) { sp.canvas.remove(); sprites.delete(id); }
      for (const d of drops) {
        const sp = spriteOf(d), color = colorOf(d), key = color + d.state + d.r.toFixed(2);
        if (sp.key !== key) { Object.assign(sp, { key, color, state: d.state, r: d.r }); paint(sp); }
        const half = d.r * sp.extent;
        Object.assign(sp.canvas.style, { left: px(center.x + d.x - half), top: px(center.y + d.y - half), width: px(2 * half), height: px(2 * half),
          opacity: d.running || d.state === 'failed' ? '1' : SPRITE.quiet });
      }
    }
    function step(dt) {
      if (!drops.length) { moving = false; return; }
      const t = now();
      if (++beat % SPRITE.beat === 0 && !t.paused) {
        const live = drops.filter(d => d.running), d = live[Math.floor(beat / SPRITE.beat) % Math.max(1, live.length)], sp = d && sprites.get(d.id);
        if (sp) sp.body = water.disturb(sp.body, rnd() * water.TAU, SPRITE.knock, {});
      }
      const due = [];
      for (const sp of sprites.values()) {
        if (water.energy(sp.body) <= rest) { if (sp.live) { sp.live = false; paint(sp); } continue; }   // drawn once more at rest
        sp.live = true; sp.body = water.stepBody(sp.body, { x: 0, y: 0 }, Math.min(dt, 1), { jiggle: t.jiggle }); due.push(sp);
      }
      for (let k = 0; k < Math.min(SPRITE.paints, due.length); k++) paint(due[(turn + k) % due.length]);
      turn += SPRITE.paints; moving = due.length > 0;
    }
    return { place, step, moving: () => moving };
  }

  return Object.freeze({ render, esc, SLOP, createSprites });
}));
