'use strict';
// An open orb's glass resized by hand: dragged from one of its four corners (the opposite corner stays put), made
// bigger, smaller or square from its menu, and its remembered size read back. Square by default; within SNAP px of
// square it snaps to square, and Shift keeps it square. Every size here is in one unit, whatever the caller gives
// (screen px of the glass for an orb), and the display always wins: a work area smaller than the smallest size holds
// the size inside the work area. Pure: every answer is a new object and nothing it is given is changed.

const LIMITS = Object.freeze({
  orb: Object.freeze({ min: Object.freeze({ w: 340, h: 260 }) }),   // a sub orb's smallest glass
  hub: Object.freeze({ min: Object.freeze({ w: 420, h: 380 }) })    // the main orb's smallest glass
});
const SNAP = 12;      // px from square that snap to square
const STEP = 1.18;    // one menu step, about the step between today's sides (460, 540, 640)
const TOP = 16384;    // no side is ever larger, whatever a file or a caller says
const NONE = Object.freeze({ w: 1, h: 1 });
const CORNERS = Object.freeze({ nw: [-1, -1], ne: [1, -1], sw: [-1, 1], se: [1, 1] });
const SAY = Object.freeze({
  start: 'The window\'s size could not be read, so it was left as it was.',
  corner: 'That corner is not one of the four, so the window was left as it was.',
  size: 'The orb\'s size could not be read.'
});

const isLength = n => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= TOP;
const isNumber = n => typeof n === 'number' && Number.isFinite(n);
const moveOf = n => (isNumber(n) ? n : 0);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const sizeOf = s => (s && typeof s === 'object' && isLength(s.w) && isLength(s.h) ? { w: s.w, h: s.h } : null);

function boundsOf(b) {
  if (!b || typeof b !== 'object' || !isNumber(b.x) || !isNumber(b.y) || !isLength(b.width) || !isLength(b.height)) return null;
  return { x: b.x, y: b.y, width: b.width, height: b.height };
}

// A work area is { x, y, width, height }; a plain size is { w, h }. Either side it cannot read is no limit.
function areaOf(max) {
  return boundsOf(max);
}
function sideLimit(v, fallback) {
  return isLength(v) ? v : fallback;
}

/**
 * The limits a size is held in, the display winning: the smallest size never exceeds the largest.
 * @param {{w?: number, h?: number}} [min]
 * @param {{w?: number, h?: number}|{x: number, y: number, width: number, height: number}} [max] a size or a work area
 * @returns {{min: {w: number, h: number}, max: {w: number, h: number}}}
 */
function limitsOf(min, max) {
  const area = areaOf(max), m = max && typeof max === 'object' ? max : {}, lo = min && typeof min === 'object' ? min : {};
  const top = area ? { w: area.width, h: area.height } : { w: sideLimit(m.w, TOP), h: sideLimit(m.h, TOP) };
  const floor = { w: sideLimit(lo.w, NONE.w), h: sideLimit(lo.h, NONE.h) };
  return { min: { w: Math.min(floor.w, top.w), h: Math.min(floor.h, top.h) }, max: top };
}

// The sides a square may take inside the limits, or null when no square fits.
function squareRange(lim) {
  const lo = Math.max(lim.min.w, lim.min.h), hi = Math.min(lim.max.w, lim.max.h);
  return lo <= hi ? { lo, hi } : null;
}

// How far the dragged corner may go before it leaves the work area, never below the smallest size. A side already
// running past the work area keeps the length it had (it only stops growing further off), so the first pixel of a drag
// never makes the glass jump smaller.
function roomOf(start, dir, lim, area) {
  if (!area) return lim;
  const w = dir[0] > 0 ? area.x + area.width - start.x : start.x + start.width - area.x;
  const h = dir[1] > 0 ? area.y + area.height - start.y : start.y + start.height - area.y;
  const side = (room, had, lo, hi) => Math.max(lo, Math.min(hi, Math.max(room, had)));
  return { min: lim.min, max: { w: side(w, start.width, lim.min.w, lim.max.w), h: side(h, start.height, lim.min.h, lim.max.h) } };
}

// The new size from the proposed sides: kept square (following the side the hand moved most), or held and snapped.
function sizedFrom(w, h, lim, keepSquare, widthLeads) {
  const range = squareRange(lim);
  if (keepSquare && range) { const side = clamp(Math.round(widthLeads ? w : h), range.lo, range.hi); return { w: side, h: side }; }
  const held = { w: clamp(Math.round(w), lim.min.w, lim.max.w), h: clamp(Math.round(h), lim.min.h, lim.max.h) };
  if (!range || Math.abs(held.w - held.h) > SNAP) return held;
  const side = clamp(Math.round((held.w + held.h) / 2), range.lo, range.hi);
  return { w: side, h: side };
}

/**
 * A glass resized from one of its corners: the opposite corner stays put, the sides stay inside min and max, within
 * SNAP px of square it snaps to square, and keepSquare (Shift) keeps it square.
 * @param {{start: {x: number, y: number, width: number, height: number}, corner: 'nw'|'ne'|'sw'|'se', dx: number, dy: number,
 *   min?: {w: number, h: number}, max?: {w: number, h: number}|{x: number, y: number, width: number, height: number},
 *   keepSquare?: boolean}} input start is the bounds when the press began, dx and dy the px moved since; max may be the
 *   display's work area, and then the dragged corner also stays on the display
 * @returns {{x: number, y: number, width: number, height: number, square: boolean}|{error: string}} whole px, or a sentence
 */
function fromCorner(input) {
  const o = input && typeof input === 'object' ? input : {};
  const start = boundsOf(o.start);
  if (!start) return { error: SAY.start };
  const dir = Object.prototype.hasOwnProperty.call(CORNERS, o.corner) ? CORNERS[o.corner] : null;
  if (!dir) return { error: SAY.corner };
  const dx = moveOf(o.dx), dy = moveOf(o.dy), lim = roomOf(start, dir, limitsOf(o.min, o.max), areaOf(o.max));
  const size = sizedFrom(start.width + dir[0] * dx, start.height + dir[1] * dy, lim, o.keepSquare === true, Math.abs(dx) >= Math.abs(dy));
  const x = dir[0] < 0 ? start.x + start.width - size.w : start.x, y = dir[1] < 0 ? start.y + start.height - size.h : start.y;
  return { x: Math.round(x), y: Math.round(y), width: size.w, height: size.h, square: size.w === size.h };
}

const stepsOf = n => (isNumber(n) ? n : 0);

/**
 * A size made bigger or smaller by whole menu steps (STEP each), the ratio kept, inside the limits.
 * @param {{w: number, h: number}} size
 * @param {number} step +1 bigger, -1 smaller (any number counts as that many steps; one it cannot read as none)
 * @param {{min?: {w: number, h: number}, max?: {w: number, h: number}}} [limits] LIMITS.orb or LIMITS.hub with a max
 * @returns {{w: number, h: number}|{error: string}}
 */
function scaled(size, step, limits) {
  const s = sizeOf(size);
  if (!s) return { error: SAY.size };
  const l = limits && typeof limits === 'object' ? limits : {}, lim = limitsOf(l.min, l.max);
  const floor = Math.max(lim.min.w / s.w, lim.min.h / s.h), cap = Math.min(lim.max.w / s.w, lim.max.h / s.h);
  const f = Math.min(Math.max(Math.pow(STEP, stepsOf(step)), floor), cap);   // the display wins
  return { w: Math.round(s.w * f), h: Math.round(s.h * f) };
}

/**
 * A size made square: both sides their average, inside the limits.
 * @param {{w: number, h: number}} size
 * @param {{min?: {w: number, h: number}, max?: {w: number, h: number}}} [limits]
 * @returns {{w: number, h: number}|{error: string}}
 */
function squared(size, limits) {
  const s = sizeOf(size);
  if (!s) return { error: SAY.size };
  const l = limits && typeof limits === 'object' ? limits : {}, lim = limitsOf(l.min, l.max);
  const lo = Math.max(lim.min.w, lim.min.h), hi = Math.min(lim.max.w, lim.max.h);
  const side = Math.min(Math.max(Math.round((s.w + s.h) / 2), lo), hi);   // the display wins
  return { w: side, h: side };
}

/**
 * A size with each side held inside the limits on its own, as for a size read back from a file.
 * @param {{w: number, h: number}} size
 * @param {{min?: {w: number, h: number}, max?: {w: number, h: number}}} [limits]
 * @returns {{w: number, h: number}|{error: string}}
 */
function within(size, limits) {
  const s = sizeOf(size);
  if (!s) return { error: SAY.size };
  const l = limits && typeof limits === 'object' ? limits : {}, lim = limitsOf(l.min, l.max);
  return { w: clamp(Math.round(s.w), lim.min.w, lim.max.w), h: clamp(Math.round(s.h), lim.min.h, lim.max.h) };
}

/**
 * A size made to fit the limits with its ratio kept (a square stays a square), as for a remembered size opened on a
 * smaller display: made smaller only when it does not fit, larger only to reach the smallest size, then each side held
 * on its own, so the display still wins.
 * @param {{w: number, h: number}} size
 * @param {{min?: {w: number, h: number}, max?: {w: number, h: number}}} [limits]
 * @returns {{w: number, h: number}|{error: string}}
 */
function fitted(size, limits) {
  const kept = scaled(size, 0, limits);
  return kept.error ? kept : within(kept, limits);
}

/**
 * A remembered size: { w, h } when both are there, else an old record's size as a square, else the fallback.
 * @param {*} saved the record from disk, such as { cx, cy, size, w, h }
 * @param {{w: number, h: number}|number} [fallback] a size, or a side for a square
 * @returns {{w: number, h: number}|null} whole px; null only when the fallback cannot be read either
 */
function sizeFrom(saved, fallback) {
  const r = saved && typeof saved === 'object' ? saved : {};
  const whole = s => ({ w: Math.round(s.w), h: Math.round(s.h) });
  if (isLength(r.w) && isLength(r.h)) return whole(r);
  if (isLength(r.size)) return whole({ w: r.size, h: r.size });
  if (isLength(fallback)) return whole({ w: fallback, h: fallback });
  const f = sizeOf(fallback);
  return f ? whole(f) : null;
}

module.exports = { LIMITS, SNAP, STEP, fromCorner, scaled, squared, within, fitted, sizeFrom };
