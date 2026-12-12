'use strict';
// Computer use's screen geometry: every display numbered as the model sees it, a screenshot's size (the long side at
// most 1280 px, never scaled up), a region of a display, and a pixel in the latest screenshot mapped back to a real
// pixel on the screen. Ported from the Mac version's ScreenMapping.swift for Windows, where every display has its own
// scaling: a display's rectangle is in physical pixels (Electron's screen.dipToScreenRect), the same pixels the input
// helper moves the mouse in once it is per-monitor DPI aware. Pure functions of data.

const MAX_LONG_EDGE = 1280;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const whole = v => Number.isSafeInteger(v);

/**
 * A screenshot's size: the long side at most max pixels, the shape kept, never scaled up, never 0.
 * @param {number} width
 * @param {number} height
 * @param {number} [max]
 * @returns {{width: number, height: number}}
 */
function fit(width, height, max = MAX_LONG_EDGE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const rectOk = r => isObj(r) && [r.x, r.y, r.width, r.height].every(finite) && r.width > 0 && r.height > 0;
const roundRect = r => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });

// A display's physical rectangle: from physical(d) when it gives one, else its bounds times its scale.
function physOf(d, physical) {
  let got = null;
  try { got = typeof physical === 'function' ? physical(d) : null; } catch { got = null; }
  if (rectOk(got)) return roundRect(got);
  const s = finite(d.scaleFactor) && d.scaleFactor > 0 ? d.scaleFactor : 1;
  return roundRect({ x: d.bounds.x * s, y: d.bounds.y * s, width: d.bounds.width * s, height: d.bounds.height * s });
}

/**
 * Every display as the tools number it: the primary first, then left to right and top to bottom, from 1.
 * @param {Array<{id: number, bounds: object, scaleFactor?: number}>} list Electron's screen.getAllDisplays()
 * @param {{primaryId?: number, physical?: (d: object) => object}} [opts] physical gives a display's rectangle in
 *   physical pixels (screen.dipToScreenRect(null, d.bounds) on Windows)
 * @returns {Array<{n: number, id: number, primary: boolean, scale: number, phys: object}>} frozen
 */
function displays(list, { primaryId, physical } = {}) {
  const good = (Array.isArray(list) ? list : []).filter(d => isObj(d) && rectOk(d.bounds));
  const rows = good.map(d => ({ id: d.id, primary: d.id === primaryId, scale: finite(d.scaleFactor) && d.scaleFactor > 0 ? d.scaleFactor : 1, phys: physOf(d, physical) }));
  const order = [...rows].sort((a, b) => (Number(b.primary) - Number(a.primary)) || (a.phys.x - b.phys.x) || (a.phys.y - b.phys.y));
  return order.map((r, i) => Object.freeze({ ...r, n: i + 1, phys: Object.freeze(r.phys) }));
}

/**
 * The display a screenshot is of: the one numbered n, else the primary (or the first) when n is not given.
 * @param {object[]} list from displays()
 * @param {number} [n]
 * @returns {{display: object} | {error: string}}
 */
function pick(list, n) {
  if (!Array.isArray(list) || !list.length) return { error: 'No display can be seen just now.' };
  if (n === undefined || n === null) return { display: list.find(d => d.primary) || list[0] };
  const hit = list.find(d => d.n === n);
  return hit ? { display: hit } : { error: `There is no display ${n}. Displays: ${list.map(d => d.n).join(', ')}.` };
}

/**
 * How a whole display's screenshot maps to the screen.
 * @param {object} display from displays()
 * @returns {{n: number, id: number, region: boolean, phys: object, image: object}} frozen
 */
function mapping(display) {
  return Object.freeze({ n: display.n, id: display.id, region: false, phys: display.phys, image: Object.freeze(fit(display.phys.width, display.phys.height)) });
}

/**
 * How a region of a display maps to the screen. The region is in the pixels of that display's whole screenshot.
 * @param {object} display from displays()
 * @param {{x: number, y: number, width: number, height: number}} region
 * @returns {{ok: true, mapping: object} | {ok: false, error: string}}
 */
function regionMapping(display, region) {
  const full = fit(display.phys.width, display.phys.height);
  const r = isObj(region) ? region : {};
  const okNums = [r.x, r.y, r.width, r.height].every(whole) && r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0;
  if (!okNums || r.x + r.width > full.width || r.y + r.height > full.height) {
    return { ok: false, error: `The region must be whole pixels inside display ${display.n}'s screenshot (${full.width}x${full.height}), with a width and height above 0.` };
  }
  const sx = display.phys.width / full.width, sy = display.phys.height / full.height;
  const phys = Object.freeze(roundRect({ x: display.phys.x + r.x * sx, y: display.phys.y + r.y * sy, width: r.width * sx, height: r.height * sy }));
  return { ok: true, mapping: Object.freeze({ n: display.n, id: display.id, region: true, phys, image: Object.freeze(fit(phys.width, phys.height)) }) };
}

/**
 * The real screen pixel for a pixel in the screenshot a mapping describes: the middle of that pixel.
 * @param {object} m a mapping
 * @param {number} x pixels from the screenshot's left edge
 * @param {number} y pixels from its top edge
 * @returns {{ok: true, x: number, y: number} | {ok: false, error: string}}
 */
function toPhysical(m, x, y) {
  const inside = whole(x) && whole(y) && x >= 0 && y >= 0 && x < m.image.width && y < m.image.height;
  if (!inside) return { ok: false, error: `${x},${y} is outside the screenshot (${m.image.width}x${m.image.height}). Take a new screenshot and use its pixels.` };
  const px = Math.floor((x + 0.5) * m.phys.width / m.image.width);
  const py = Math.floor((y + 0.5) * m.phys.height / m.image.height);
  return { ok: true, x: m.phys.x + Math.min(px, m.phys.width - 1), y: m.phys.y + Math.min(py, m.phys.height - 1) };
}

/**
 * What a screenshot's note says: which display or region it is, its size, that the other tools use its pixels, and
 * how to see the other displays.
 * @param {object} m the mapping the screenshot was taken with
 * @param {object[]} list from displays()
 * @returns {string}
 */
function describe(m, list) {
  const all = Array.isArray(list) ? list : [];
  const shown = all.find(d => d.n === m.n);
  const head = m.region
    ? `A region of display ${m.n}, ${m.image.width} by ${m.image.height}.`
    : `Display ${m.n} of ${all.length}${shown && shown.primary ? ' (primary)' : ''}, ${m.image.width} by ${m.image.height}.`;
  const others = all.filter(d => d.n !== m.n).map(d => `Display ${d.n} is ${d.phys.width} by ${d.phys.height} pixels; pass display ${d.n} to see it.`);
  return [head, 'Coordinates for the other tools are pixels in this image.', ...others].join(' ');
}

module.exports = { fit, displays, pick, mapping, regionMapping, toPhysical, describe, MAX_LONG_EDGE };
