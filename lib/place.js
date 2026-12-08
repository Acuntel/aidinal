'use strict';
// Where an orb's window goes in each of its modes. The small orb and the open orb keep today's sizes, around the orb's
// own middle (rec.cx, rec.cy), so it stays put when it opens and folds; an open orb is pulled back inside the display's
// work area. A part can give any mode its own layout through ctx.layouts. Pure: nothing it is given is changed.

const SMALL = Object.freeze({ w: 230, h: 204 });   // the orb at rest
const PAD = 48;                                    // room around an open orb for its jiggle
const LABEL = 30;                                  // room under an open orb for its title
const OPEN_SIZE = 540;                             // the open orb's side when the rec has none
const GLASS_TRIM = 22;                             // the open glass is the orb's side less this
const SMALL_GLASS = 116;                           // the small orb's glass, in pixels

const isLength = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isPad = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const middle = n => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
const sizeOf = rec => (isLength(rec.size) ? rec.size : OPEN_SIZE);
const smallOf = rec => (rec.small && isLength(rec.small.w) && isLength(rec.small.h) ? rec.small : SMALL);
const padOf = rec => (isPad(rec.pad) ? rec.pad : PAD);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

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
  const side = sizeOf(rec), pad = padOf(rec);
  return inside(around(rec, side + pad, side + pad + LABEL), area);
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
 * The window bounds for an orb in its mode: small (230 by 204, or rec.small), open (its size plus rec.pad, 48 by
 * default, wide and that plus 30 high, pulled inside the work area), or the layout a part gave that mode.
 * @param {{mode?: string, cx: number, cy: number, size?: number, small?: {w: number, h: number}, pad?: number}} rec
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
 * The width of the orb's glass in pixels, as the mode door answers it: the open size less 22, or 116 when small.
 * @param {{mode?: string, size?: number}} rec
 * @returns {number}
 */
function glassWidth(rec) {
  return rec && rec.mode === 'open' ? sizeOf(rec) - GLASS_TRIM : SMALL_GLASS;
}

module.exports = { bounds, glassWidth, SMALL, PAD, LABEL };
