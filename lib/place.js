'use strict';
// Where an orb's window goes in each of its modes, and how big an open orb is. The small orb keeps today's round size
// around the orb's own middle (rec.cx, rec.cy), so it stays put when it opens and folds. An open orb is a square by
// default and a rectangle once a corner is dragged (SQ, 2026-12-11): its sides (rec.sides, its glass and 22 px each
// way) are remembered per model, and an old rec or record with only a size is a square of that side. An open orb is
// pulled back inside the display's work area, and opens smaller (its ratio kept) on a display it would not fit, while
// the size it was given is kept for a larger one. A part can give any mode its own layout through ctx.layouts. Corner
// drags, the menu's bigger, smaller and square, and the remembered size go through lib/resize.js, in glass px. Pure:
// nothing it is given is changed.
const resize = require('./resize');

const SMALL = Object.freeze({ w: 230, h: 204 });   // the orb at rest
const PAD = 48;                                    // room around an open orb for its jiggle
const LABEL = 30;                                  // room under an open orb for its title
const OPEN_SIZE = 540;                             // the open orb's side when the rec has none
const GLASS_TRIM = 22;                             // the open glass is each side less this
const SMALL_GLASS = 116;                           // the small orb's glass, in pixels
const CORNERS = Object.freeze(['nw', 'ne', 'sw', 'se']);
const PHASES = Object.freeze(['start', 'move', 'end']);
const MOVE_TOP = 20000;                            // px one drag may move, far past any display
const SAY = Object.freeze({
  drag: 'The orb could not be resized, because the drag it was sent could not be read.',
  corner: 'That corner is not one of the four, so the orb was left as it was.',
  move: 'The drag did not say how far it moved, so the orb was left as it was.',
});

const isLength = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isPad = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const middle = n => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
const smallOf = rec => (rec.small && isLength(rec.small.w) && isLength(rec.small.h) ? rec.small : SMALL);
const padOf = rec => (isPad(rec.pad) ? rec.pad : PAD);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const glassToSides = g => ({ w: g.w + GLASS_TRIM, h: g.h + GLASS_TRIM });
const room = pad => (pad + GLASS_TRIM) / 2;        // the window's edge to the glass's, on the sides and the top

/**
 * The open orb's sides (its glass and 22 px each way): rec.sides when both are lengths, else a square of rec.size,
 * else today's 540 square.
 * @param {{sides?: {w: number, h: number}, size?: number}} rec
 * @returns {{w: number, h: number}} a new object
 */
function sidesOf(rec) {
  const r = isObj(rec) ? rec : {};
  if (isObj(r.sides) && isLength(r.sides.w) && isLength(r.sides.h)) return { w: r.sides.w, h: r.sides.h };
  const side = isLength(r.size) ? r.size : OPEN_SIZE;
  return { w: side, h: side };
}

const sidesToGlass = s => ({ w: Math.max(1, s.w - GLASS_TRIM), h: Math.max(1, s.h - GLASS_TRIM) });
const isArea = a => isObj(a) && isLength(a.width) && isLength(a.height);

/**
 * The sides an open orb shows on a work area: the sides it was given (sidesOf), made smaller with the ratio kept when
 * the window would not fit the area, so a square stays a square and its buttons stay on the display. The sides it was
 * given are kept as they are, for a larger display.
 * @param {{sides?: {w: number, h: number}, size?: number, pad?: number}} rec
 * @param {{x: number, y: number, width: number, height: number}} [area] the work area; none means no fitting
 * @returns {{w: number, h: number}} a new object
 */
function shownSides(rec, area) {
  const r = isObj(rec) ? rec : {}, s = sidesOf(r);
  if (!isArea(area)) return s;
  const fit = resize.fitted(sidesToGlass(s), glassLimits(area, padOf(r)));
  return fit.error ? s : glassToSides(fit);
}

/**
 * The orb's glass in pixels: each open side less 22 (as shown on the work area when one is given), or the small
 * orb's round 116.
 * @param {{mode?: string, sides?: {w: number, h: number}, size?: number}} rec
 * @param {{x: number, y: number, width: number, height: number}} [area]
 * @returns {{w: number, h: number}}
 */
function glassOf(rec, area) {
  if (!(isObj(rec) && rec.mode === 'open')) return { w: SMALL_GLASS, h: SMALL_GLASS };
  return sidesToGlass(shownSides(rec, area));
}

function around(rec, width, height) {
  return { x: middle(rec.cx) - width / 2, y: middle(rec.cy) - height / 2, width, height };
}

function rounded(b) {
  return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
}

function inside(b, area) {
  if (!area) return b;
  const x = Math.max(area.x, Math.min(b.x, area.x + area.width - b.width));
  const y = Math.max(area.y, Math.min(b.y, area.y + area.height - b.height));
  return { ...b, x, y };
}

function builtIn(rec, area) {
  if (rec.mode !== 'open') {
    const small = smallOf(rec);
    return around(rec, small.w, small.h);
  }
  const s = shownSides(rec, area), pad = padOf(rec);
  return inside(around(rec, s.w + pad, s.h + pad + LABEL), area);
}

function layoutFor(layouts, mode) {
  if (!layouts || typeof mode !== 'string' || !Object.prototype.hasOwnProperty.call(layouts, mode)) return null;
  return typeof layouts[mode] === 'function' ? layouts[mode] : null;
}

// A part's layout gives full bounds, or only a size that is then put around the orb's middle.
function fromLayout(fn, rec, area) {
  let got;
  try {
    got = fn(rec, area);
  } catch (e) {
    throw new Error(`The layout for ${rec.mode} could not place the orb (${why(e)}).`);
  }
  if (!got || typeof got !== 'object' || !isLength(got.width) || !isLength(got.height)) throw new Error(`The layout for ${rec.mode} did not give a window size.`);
  const placed = Number.isFinite(got.x) && Number.isFinite(got.y);
  return placed ? { x: got.x, y: got.y, width: got.width, height: got.height } : around(rec, got.width, got.height);
}

/**
 * The window bounds for an orb in its mode: small (230 by 204, or rec.small), open (its sides plus rec.pad, 48 by
 * default, wide and that plus 30 high, pulled inside the work area), or the layout a part gave that mode.
 * @param {{mode?: string, cx: number, cy: number, sides?: {w: number, h: number}, size?: number, small?: {w: number, h: number}, pad?: number}} rec
 * @param {{x: number, y: number, width: number, height: number}} workArea the display's work area
 * @param {Object<string, Function>} [layouts] mode -> (rec, workArea) -> {x, y, width, height} or {width, height}
 * @returns {{x: number, y: number, width: number, height: number}} whole pixels
 * @throws {Error} a sentence when a part's layout throws or gives no window size
 */
function bounds(rec, workArea, layouts) {
  const fn = layoutFor(layouts, rec && rec.mode);
  return rounded(fn ? fromLayout(fn, rec, workArea) : builtIn(rec || {}, workArea));
}

/**
 * The width of the orb's glass in pixels, as the mode door answers it: the open width less 22 (as shown on the work
 * area when one is given), or 116 when small.
 * @param {{mode?: string, sides?: {w: number, h: number}, size?: number}} rec
 * @param {{x: number, y: number, width: number, height: number}} [area]
 * @returns {number}
 */
function glassWidth(rec, area) {
  return glassOf(rec, area).w;
}

// The limits an open glass is held in: the smallest sub orb glass, and the work area less the room round the glass.
function glassLimits(area, pad) {
  const m = room(isPad(pad) ? pad : PAD);
  const max = isArea(area) ? { w: Math.max(1, area.width - 2 * m), h: Math.max(1, area.height - 2 * m - LABEL) } : undefined;
  return { min: resize.LIMITS.orb.min, max };
}

/**
 * A remembered open size read back: {w, h}, else an old size as a square, else 540, held to the smallest glass and
 * to the display.
 * @param {*} saved the model's record from orbs.json
 * @param {{x: number, y: number, width: number, height: number}} [area] the work area
 * @returns {{w: number, h: number}} sides
 */
function sidesFrom(saved, area) {
  const s = resize.sizeFrom(saved, OPEN_SIZE) || { w: OPEN_SIZE, h: OPEN_SIZE };
  const held = resize.within({ w: Math.max(1, s.w - GLASS_TRIM), h: Math.max(1, s.h - GLASS_TRIM) }, glassLimits(area, PAD));
  return held.error ? { w: OPEN_SIZE, h: OPEN_SIZE } : glassToSides(held);
}

// The open glass a rec shows on the work area, made into new sides by fn (lib/resize.js), or the sides it shows when fn
// cannot.
function resized(rec, area, fn) {
  const r = isObj(rec) ? rec : {}, g = glassOf({ ...r, mode: 'open' }, area), got = fn(g, glassLimits(area, padOf(r)));
  return got.error ? shownSides(r, area) : glassToSides(got);
}

/**
 * The menu's bigger (+1) or smaller (-1): both sides by one step, the ratio kept, inside the limits.
 * @param {object} rec
 * @param {number} step
 * @param {{x: number, y: number, width: number, height: number}} [area] the work area
 * @returns {{w: number, h: number}} sides
 */
function scaledSides(rec, step, area) {
  return resized(rec, area, (g, limits) => resize.scaled(g, step, limits));
}

/**
 * The menu's square: both sides their average, inside the limits.
 * @param {object} rec
 * @param {{x: number, y: number, width: number, height: number}} [area]
 * @returns {{w: number, h: number}} sides
 */
function squaredSides(rec, area) {
  return resized(rec, area, (g, limits) => resize.squared(g, limits));
}

/**
 * Whether an open orb is a square (as shown on the work area when one is given).
 * @param {object} rec
 * @param {{x: number, y: number, width: number, height: number}} [area]
 * @returns {boolean}
 */
function isSquare(rec, area) {
  const s = shownSides(rec, area);
  return s.w === s.h;
}

const isMove = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MOVE_TOP;

/**
 * A corner drag from an orb's page, read: its phase (start, move or end), its corner (nw, ne, sw or se), how far the
 * pointer moved since the press in screen px, and whether Shift keeps it square.
 * @param {*} payload
 * @returns {{phase: string, corner: string, dx: number, dy: number, keepSquare: boolean}|{error: string}}
 */
function readDrag(payload) {
  if (!isObj(payload) || !PHASES.includes(payload.phase)) return { error: SAY.drag };
  if (!CORNERS.includes(payload.corner)) return { error: SAY.corner };
  const { phase, corner } = payload, keepSquare = payload.keepSquare === true;
  if (phase === 'start') return { phase, corner, dx: 0, dy: 0, keepSquare };
  if (!isMove(payload.dx) || !isMove(payload.dy)) return { error: SAY.move };
  return { phase, corner, dx: payload.dx, dy: payload.dy, keepSquare };
}

/**
 * The glass inside an open orb's window, in screen px: the room for the jiggle (pad and trim) in from each side and the
 * top, and the title's row more at the bottom.
 * @param {{x: number, y: number, width: number, height: number}} win the window's bounds
 * @param {number} [pad] the window's pad (rec.pad), 48 by default
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function glassIn(win, pad) {
  const m = room(isPad(pad) ? pad : PAD), b = isObj(win) ? win : {};
  return { x: middle(b.x) + m, y: middle(b.y) + m, width: middle(b.width) - 2 * m, height: middle(b.height) - 2 * m - LABEL };
}

/**
 * Where a corner drag takes an open orb: lib/resize.js fromCorner on its glass (the opposite corner stays put, at least
 * 340 by 260, snapped to square within 12 px, Shift keeping it square), with the dragged corner kept where the whole
 * window stays on the display. Answers the new sides, the window's middle and its bounds.
 * @param {{start: object, drag: {corner: string, dx: number, dy: number, keepSquare: boolean},
 *   area?: {x: number, y: number, width: number, height: number}, pad?: number}} input start: the glass when the press began
 * @returns {{sides: {w: number, h: number}, cx: number, cy: number, square: boolean, bounds: object}|{error: string}}
 */
function dragTo({ start, drag, area, pad } = {}) {
  const m = room(isPad(pad) ? pad : PAD), d = isObj(drag) ? drag : {};
  const max = isObj(area) && isLength(area.width) && isLength(area.height)
    ? { x: area.x + m, y: area.y + m, width: Math.max(1, area.width - 2 * m), height: Math.max(1, area.height - 2 * m - LABEL) } : undefined;
  const g = resize.fromCorner({ start, corner: d.corner, dx: d.dx, dy: d.dy, min: resize.LIMITS.orb.min, max, keepSquare: d.keepSquare === true });
  if (g.error) return { error: g.error };
  const win = { x: g.x - m, y: g.y - m, width: g.width + 2 * m, height: g.height + 2 * m + LABEL };
  return { sides: glassToSides({ w: g.width, h: g.height }), cx: win.x + win.width / 2, cy: win.y + win.height / 2, square: g.square, bounds: rounded(win) };
}

module.exports = { bounds, glassWidth, glassOf, sidesOf, shownSides, sidesFrom, scaledSides, squaredSides, isSquare, readDrag, glassIn, dragTo,
  SMALL, PAD, LABEL, OPEN_SIZE, GLASS_TRIM, CORNERS };
