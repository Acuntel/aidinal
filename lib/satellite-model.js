// page-safe
// Every satellite as a water drop around its orb (formats.md "The status an orb publishes", satellites). view gives a
// satellite's Plain fields; glassFor the colour of its glass: its own model's colour from models.json, else the orb's;
// layout where each drop sits: on rings around the glass that hold 10, 16, 22 and six more each ring out, the drops a
// little smaller on each ring and no cap on how many, running drops first from the top of the first ring, and a
// satellite's children right after it. The rings are circles round a small orb's round glass and rounded rectangles
// just outside an open orb's square or rectangle; the drops stay round. The side straight down stays clear for the
// orb's title. layout also says how
// much room the window needs around the orb (pad, on each side), never more than the work area has; when the area is
// too small every drop still gets a place, drawn closer and smaller. hit finds the drop under a point. Coordinates are
// CSS px from the middle of the glass. Pure functions of data; in a page this is window.AidinalSatelliteModel (it
// uses window.AidinalCopy, so /x/copy.js loads first). Node loads it with require.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const fromPage = root && typeof root.AidinalCopy === 'object' ? root.AidinalCopy : null;
  const copy = fromPage || (hasModule && typeof require === 'function' ? require('./copy.js') : null);
  if (!copy) throw new Error('The satellite drops need /x/copy.js, so load it first.');
  const api = build(copy);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalSatelliteModel = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(copy) {
  'use strict';

  const RING = Object.freeze({ first: 10, more: 6 });                       // ring k holds 10 + 6k drops
  // A first-ring drop's radius is a fifth of the glass's, kept between 9 and 20 px; each ring out is 0.8 of the last,
  // never under 4 px.
  const SIZE = Object.freeze({ share: 0.2, least: 9, most: 20, shrink: 0.8, smallest: 4 });
  const GAP = Object.freeze({ glass: 14, ring: 6, edge: 4 });                // px: glass to the first ring, between rings, past the last
  const CLEAR = (2 * Math.PI) / 3;                                          // the 120 degrees straight down, for the title
  const HIT_SLOP = 3;                                                        // px past a drop's edge that still count as on it
  const LEAST_SQUEEZE = 0.1;
  const FALLBACK_COLOR = '#9fb4ac';                                          // the orb's colour before its model is known
  const HEX = /^#[0-9a-f]{6}$/i;
  const KINDS = Object.freeze(['agent', 'shell', 'workflow']);
  const STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
  const ARTICLE = Object.freeze({ agent: 'An agent', shell: 'A shell', workflow: 'A workflow', monitor: 'A monitor' });
  const STATE_WORDS = Object.freeze({ running: 'is running', done: 'is done', failed: 'failed', stopped: 'was stopped' });
  const MINUTE_MS = 60000;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const plainLine = v => copy.plain(str(v)).replace(/\s+/g, ' ').trim();

  /** How many drops ring k holds: 10, 16, 22 and six more each ring out. */
  function ringHolds(k) {
    return RING.first + RING.more * Math.max(0, Math.floor(num(k, 0)));
  }

  // ---------- view ----------

  /**
   * A satellite's Plain fields: its kind and state in words, what it says, how many whole minutes it ran (to now while
   * it runs) and a full sentence for its label.
   * @param {object} sat a satellite from the status
   * @param {number} now ms
   * @returns {{id: string, kind: string, kindWord: string, state: string, running: boolean, say: string, model: string,
   *   minutes: number, parent: string, label: string}}
   */
  function view(sat, now) {
    const s = isObj(sat) ? sat : {};
    const kind = KINDS.includes(s.kind) ? s.kind : 'agent';
    const kindWord = kind === 'shell' && s.monitor === true ? 'monitor' : kind;
    const state = STATES.includes(s.state) ? s.state : 'done';
    const start = num(s.startedAt, 0), end = state === 'running' ? num(now, start) : num(s.endedAt, 0) || num(now, start);
    const minutes = start > 0 ? Math.max(0, Math.round((end - start) / MINUTE_MS)) : 0;
    const say = plainLine(s.say);
    const told = say ? ` ${say.charAt(0).toUpperCase()}${say.slice(1)}${/[.?]$/.test(say) ? '' : '.'}` : '';
    return { id: str(s.id), kind, kindWord, state, running: state === 'running', say, model: plainLine(s.model), minutes, parent: str(s.parent),
      label: `${ARTICLE[kindWord]} ${STATE_WORDS[state]}.${told}` };
  }

  // ---------- glass colour ----------

  const modelList = models => (Array.isArray(models) ? models : isObj(models) && Array.isArray(models.models) ? models.models : []).filter(isObj);
  const namesOf = m => [m.id, m.model, m.tag, m.name, m.full].filter(x => typeof x === 'string' && x).map(x => x.toLowerCase());

  // The models.json entry a satellite's model names: by its id, model, tag, name or full name, else the one entry
  // whose id is a word of it (claude-sonnet-4-5 is a Sonnet).
  function modelFor(name, list) {
    const want = str(name).trim().toLowerCase();
    if (!want) return null;
    const exact = list.find(m => namesOf(m).includes(want));
    if (exact) return exact;
    const words = want.split(/[^a-z0-9]+/).filter(Boolean);
    const family = list.filter(m => typeof m.id === 'string' && words.includes(m.id.toLowerCase()));
    return family.length === 1 ? family[0] : null;
  }

  function orbColor(orb) {
    if (typeof orb === 'string') return HEX.test(orb) ? orb : FALLBACK_COLOR;
    return isObj(orb) && HEX.test(str(orb.color)) ? orb.color : FALLBACK_COLOR;
  }

  /**
   * The colour of a satellite's glass: its own model's colour from models.json, else the orb's.
   * @param {object} sat
   * @param {string|{color: string}} orb the orb's colour, or its models.json entry
   * @param {object|object[]} models models.json, or its models list (as /api/state gives it)
   * @returns {string} #rrggbb
   */
  function glassFor(sat, orb, models) {
    const own = modelFor(isObj(sat) ? sat.model : '', modelList(models));
    return own && HEX.test(str(own.color)) ? own.color : orbColor(orb);
  }

  // ---------- layout ----------

  // Top satellites (no parent, or a parent that is not there) in groups with their children after them. Groups with
  // anything running come first; otherwise the status's own order is kept.
  function ordered(sats) {
    const ids = new Set(sats.map(s => s.id));
    const kids = new Map();
    for (const s of sats) {
      const p = str(s.parent);
      if (p && p !== s.id && ids.has(p)) kids.set(p, [...(kids.get(p) || []), s]);
    }
    const seen = new Set();
    const walk = s => {
      if (seen.has(s.id)) return [];
      seen.add(s.id);
      const children = kids.get(s.id) || [];
      const first = [...children.filter(c => c.state === 'running'), ...children.filter(c => c.state !== 'running')];
      return [{ sat: s, parent: str(s.parent) && ids.has(s.parent) && s.parent !== s.id ? s.parent : '' }, ...first.flatMap(walk)];
    };
    const tops = sats.filter(s => !(str(s.parent) && s.parent !== s.id && ids.has(s.parent)));
    const groups = tops.map(walk).filter(g => g.length);
    const stray = sats.filter(s => !seen.has(s.id)).map(s => [{ sat: s, parent: '' }]);   // a loop of parents
    const all = [...groups, ...stray];
    const live = g => g.some(x => x.sat.state === 'running');
    return [...all.filter(live), ...all.filter(g => !live(g))].flat();
  }

  // The ring each place falls on, the drop size and the distance from the middle of each ring.
  function ringsFor(count, glassRadius) {
    const rings = [];
    let left = count, k = 0;
    const first = Math.min(SIZE.most, Math.max(SIZE.least, glassRadius * SIZE.share));
    while (left > 0) {
      const holds = ringHolds(k), r = Math.max(SIZE.smallest, first * SIZE.shrink ** k);
      const away = k === 0 ? glassRadius + GAP.glass + r : rings[k - 1].away + rings[k - 1].r + GAP.ring + r;
      rings.push({ holds, n: Math.min(holds, left), r, away });
      left -= holds;
      k += 1;
    }
    return rings;
  }

  // The drops on their rings, centred at the top: even rings left to right, odd rings back, so a group that runs
  // past a full ring goes on beside where it left off.
  function placeOnRings(list, rings) {
    const out = [];
    let i = 0;
    rings.forEach((ring, k) => {
      const step = (2 * Math.PI - CLEAR) / ring.holds;
      for (let j = 0; j < ring.n; j++, i++) {
        const at = (k % 2 === 0 ? j : ring.n - 1 - j) - (ring.n - 1) / 2;
        const angle = at * step;
        const { sat, parent } = list[i];
        out.push({ id: str(sat.id), x: ring.away * Math.sin(angle), y: -ring.away * Math.cos(angle), r: ring.r, ring: k, slot: i, angle,
          parent, kind: KINDS.includes(sat.kind) ? sat.kind : 'agent', state: STATES.includes(sat.state) ? sat.state : 'done', running: sat.state === 'running' });
      }
    });
    return out;
  }

  // The room from the middle of the glass to the window's nearest edge, and the most pad the work area allows.
  function roomOf(g, glassRadius) {
    const base = isObj(g.base) ? g.base : null, center = isObj(g.center) ? g.center : null, area = isObj(g.area) ? g.area : null;
    const width = base ? num(base.width, 0) : 0, height = base ? num(base.height, 0) : 0;
    const cx = center ? num(center.x, width / 2) : width / 2, cy = center ? num(center.y, height / 2) : height / 2;
    const near = base ? Math.max(0, Math.min(cx, width - cx, cy, height - cy)) : glassRadius;
    const most = base && area ? Math.max(0, Math.floor(Math.min(num(area.width, 0) - width, num(area.height, 0) - height) / 2)) : Infinity;
    return { near, most };
  }

  const squeezed = (drops, glassRadius, f) => drops.map(d => {
    const away = Math.hypot(d.x, d.y), to = glassRadius + (away - glassRadius) * f;
    return { ...d, x: d.x * (to / away), y: d.y * (to / away), r: d.r * f };
  });

  // Round a small orb: circles round the glass, the room from its middle to the window's nearest edge.
  function layoutRound(list, rings, glassRadius, g) {
    const placed = placeOnRings(list, rings);
    const reach = Math.max(...placed.map(d => Math.hypot(d.x, d.y) + d.r));
    const room = roomOf(g, glassRadius);
    const need = Math.max(0, Math.ceil(reach + GAP.edge - room.near));
    const pad = Math.min(need, room.most);
    if (pad >= need) return { drops: placed, pad };
    const f = Math.max(LEAST_SQUEEZE, (room.near + pad - GAP.edge - glassRadius) / (reach - glassRadius));
    return { drops: squeezed(placed, glassRadius, Math.min(1, f)), pad };
  }

  // ---------- round an open square or rectangle (SQ, 2026-12-11) ----------

  // The open glass as a rounded rectangle, or null when geometry.box has no sides (then the glass is a circle).
  function boxOf(g) {
    const b = isObj(g.box) ? g.box : null, w = b ? num(b.w, 0) : 0, h = b ? num(b.h, 0) : 0;
    if (!(w > 0 && h > 0)) return null;
    return { w, h, round: Math.max(0, Math.min(num(b.round, 0), w / 2, h / 2)) };
  }

  // The ring `out` px outside the box's edge: its straight halves and quarter arcs, and its whole length.
  function ringOf(box, out) {
    const hw = box.w / 2 - box.round, hh = box.h / 2 - box.round, rr = box.round + out, arc = Math.PI / 2 * rr;
    return { hw, hh, rr, arc, out, length: 4 * (hw + hh + arc) };
  }

  // The point s px along a ring from the top's middle, clockwise (a negative s goes the other way), with the outward
  // normal there: down the right half of the top, round the corner, down the side, round the corner, along the bottom.
  function ringPoint(ring, s) {
    let t = Math.abs(s), p;
    const { hw, hh, rr, arc } = ring;
    if (t <= hw) p = [t, -(hh + rr), 0, -1];
    else if ((t -= hw) <= arc) { const a = t / rr; p = [hw + rr * Math.sin(a), -hh - rr * Math.cos(a), Math.sin(a), -Math.cos(a)]; }
    else if ((t -= arc) <= 2 * hh) p = [hw + rr, -hh + t, 1, 0];
    else if ((t -= 2 * hh) <= arc) { const a = t / rr; p = [hw + rr * Math.cos(a), hh + rr * Math.sin(a), Math.cos(a), Math.sin(a)]; }
    else p = [Math.max(0, hw - (t - arc)), hh + rr, 0, 1];
    const sx = s < 0 ? -1 : 1;
    return { x: sx * p[0], y: p[1], nx: sx * p[2], ny: p[3] };
  }

  // The drops on rings round the box, centred at the top as round the circle: the same holds and steps, each step the
  // ring's length less its clear share under the glass, over what the ring holds. Each place keeps where it rests on the
  // glass's edge and its normal, so a squeeze can draw it in.
  function placeOnBox(list, rings, box, glassRadius) {
    const out = [];
    let i = 0;
    rings.forEach((ring, k) => {
      const path = ringOf(box, ring.away - glassRadius), step = path.length * (1 - CLEAR / (2 * Math.PI)) / ring.holds;
      for (let j = 0; j < ring.n; j++, i++) {
        const at = (k % 2 === 0 ? j : ring.n - 1 - j) - (ring.n - 1) / 2, p = ringPoint(path, at * step), { sat, parent } = list[i];
        out.push({ drop: { id: str(sat.id), x: p.x, y: p.y, r: ring.r, ring: k, slot: i, angle: Math.atan2(p.x, -p.y), parent,
          kind: KINDS.includes(sat.kind) ? sat.kind : 'agent', state: STATES.includes(sat.state) ? sat.state : 'done', running: sat.state === 'running' },
        rest: { x: p.x - p.nx * path.out, y: p.y - p.ny * path.out, nx: p.nx, ny: p.ny, out: path.out } });
      }
    });
    return out;
  }

  // How far the drops reach past the window round the box (its base, with the glass's middle at center), and the room
  // between the glass and the window's nearest edge. With no window, all the room the rings need past the glass.
  function boxRoom(placed, g, box) {
    const base = isObj(g.base) ? g.base : null, reach = Math.max(...placed.map(p => p.rest.out + p.drop.r));
    if (!base) return { need: Math.ceil(reach + GAP.edge), near: 0, reach, most: Infinity };
    const width = num(base.width, 0), height = num(base.height, 0), c = isObj(g.center) ? g.center : {};
    const cx = num(c.x, width / 2), cy = num(c.y, height / 2), e = GAP.edge;
    const over = ({ drop: d }) => Math.max(d.r + e - (cx + d.x), cx + d.x + d.r + e - width, d.r + e - (cy + d.y), cy + d.y + d.r + e - height);
    const near = Math.max(0, Math.min(cx - box.w / 2, width - cx - box.w / 2, cy - box.h / 2, height - cy - box.h / 2));
    return { need: Math.max(0, Math.ceil(Math.max(...placed.map(over)))), near, reach, most: roomOf(g, 0).most };
  }

  // Round an open orb: rounded-rectangle rings just outside the glass. A work area too small for them draws every drop
  // closer and smaller along its normal, as round the circle.
  function layoutBox(list, rings, box, glassRadius, g) {
    const placed = placeOnBox(list, rings, box, glassRadius), room = boxRoom(placed, g, box);
    const pad = Math.min(room.need, room.most);
    if (pad >= room.need) return { drops: placed.map(p => p.drop), pad };
    const f = Math.min(1, Math.max(LEAST_SQUEEZE, (room.near + pad - GAP.edge) / room.reach));
    const drops = placed.map(({ drop, rest }) => ({ ...drop, x: rest.x + rest.nx * rest.out * f, y: rest.y + rest.ny * rest.out * f, r: drop.r * f }));
    return { drops: drops.map(d => ({ ...d, angle: Math.atan2(d.x, -d.y) })), pad };
  }

  /**
   * Where every satellite's drop sits, and the room the window needs on each side for them. Round a small orb's glass
   * they sit on circles; round an open orb's square or rectangle (geometry.box) on rounded rectangles just outside it.
   * @param {object[]} sats the status's satellites
   * @param {{glass: number, box?: {w: number, h: number, round?: number}, base?: {width: number, height: number},
   *   center?: {x: number, y: number}, area?: {width: number, height: number}}} geometry glass: the glass's width; box:
   *   an open orb's glass in px with its corner radius; base: the window without any pad; center: the middle of the
   *   glass in that window; area: the work area of the display
   * @returns {{drops: object[], pad: number}} drops in slot order, {id, x, y, r, ring, slot, angle, parent, kind, state,
   *   running}; pad in whole px
   */
  function layout(sats, geometry) {
    const g = isObj(geometry) ? geometry : {}, box = boxOf(g);
    const glassRadius = box ? Math.min(box.w, box.h) / 2 : Math.max(1, num(g.glass, 116) / 2);
    const seen = new Set();
    const list = (Array.isArray(sats) ? sats : []).filter(s => isObj(s) && str(s.id) && !seen.has(s.id) && seen.add(s.id));
    if (!list.length) return { drops: [], pad: 0 };
    const rings = ringsFor(list.length, glassRadius);
    return box ? layoutBox(ordered(list), rings, box, glassRadius, g) : layoutRound(ordered(list), rings, glassRadius, g);
  }

  /**
   * The drop under a point, or null: the nearest whose edge, or a few px past it, holds the point.
   * @param {object[]} drops from layout
   * @param {number} x
   * @param {number} y
   * @returns {object|null}
   */
  function hit(drops, x, y) {
    if (!Array.isArray(drops) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    let best = null, bestAway = Infinity;
    for (const d of drops) {
      if (!isObj(d)) continue;
      const away = Math.hypot(x - d.x, y - d.y);
      if (away <= d.r + HIT_SLOP && away < bestAway) { best = d; bestAway = away; }
    }
    return best;
  }

  return Object.freeze({ view, glassFor, layout, hit, ringHolds, CLEAR, HIT_SLOP, FALLBACK_COLOR, SIZE, GAP });
}));
