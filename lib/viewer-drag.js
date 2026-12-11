'use strict';
// A helper's viewer resized from its corners (parts/36-viewer.js, the viewer.resize door). A helper's viewer is an open
// orb, so it is a square of water by default; viewer.html draws a grip at each corner of its glass and reports a drag:
// its start, at most one move a frame, then its end, each move in screen px since the press. The window is resized from
// the opposite corner by lib/resize.js, a rectangle unless it is near square or Shift is held, and the size it was left
// at is the size the next one opens at this session. The window is its glass and PAD px of see-through room on each
// side, as viewer.html lays it out, so its smallest size is the smallest open orb's glass and that room. Pure: every
// answer is a new object, and nothing it is given is changed.
const resize = require('./resize.js');

const PAD = 30;
const LEAST = Object.freeze({ w: resize.LIMITS.orb.min.w + 2 * PAD, h: resize.LIMITS.orb.min.h + 2 * PAD });
const CORNERS = Object.freeze(['nw', 'ne', 'sw', 'se']);
const PHASES = Object.freeze(['start', 'move', 'end']);
const MOVE_TOP = 20000;   // px a drag may report in either direction
const SAY = Object.freeze({
  how: 'Say which corner is dragged (nw, ne, sw or se), how far in px (dx and dy), and whether the drag starts, moves or ends.',
  notResizable: 'Only a helper\'s viewer is resized from its corners.',
  noDrag: 'That corner drag had not started, so the window was left as it was.',
  otherCorner: 'That is not the corner the drag started from, so the window was left as it was.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isMove = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MOVE_TOP;

/**
 * What the page says of a drag, checked: a phase, one of the four corners, and for a move or an end how far the
 * pointer went since the press and whether Shift is held.
 * @param {*} payload { phase: 'start'|'move'|'end', corner: 'nw'|'ne'|'sw'|'se', dx?: number, dy?: number, shift?: boolean }
 * @returns {{phase: string, corner: string, dx?: number, dy?: number, shift?: boolean}|{error: string}}
 */
function readDrag(payload) {
  if (!isObj(payload) || !PHASES.includes(payload.phase) || !CORNERS.includes(payload.corner)) return { error: SAY.how };
  if (payload.shift !== undefined && typeof payload.shift !== 'boolean') return { error: SAY.how };
  if (payload.phase === 'start') return { phase: 'start', corner: payload.corner };
  if (!isMove(payload.dx) || !isMove(payload.dy)) return { error: SAY.how };
  return { phase: payload.phase, corner: payload.corner, dx: payload.dx, dy: payload.dy, shift: payload.shift === true };
}

/**
 * A drag begun: the window's bounds at the press, the corner held, and the work area it began on.
 * @param {{x: number, y: number, width: number, height: number}} bounds
 * @param {string} corner
 * @param {{x: number, y: number, width: number, height: number}} area
 * @returns {{start: object, corner: string, area: object}} frozen
 */
function begin(bounds, corner, area) {
  return Object.freeze({ start: Object.freeze({ ...bounds }), corner, area: Object.freeze({ ...area }) });
}

/**
 * The window's bounds for a move or the end of a drag that began: the opposite corner stays put, the glass is no smaller
 * than the smallest open orb's, the dragged corner stays on the display the drag began on, near square snaps to square
 * and Shift keeps it square.
 * @param {{start: object, corner: string, area: object}|null|undefined} drag from begin, or none
 * @param {{corner: string, dx: number, dy: number, shift: boolean}} said from readDrag
 * @returns {{x: number, y: number, width: number, height: number, square: boolean}|{error: string}}
 */
function boundsFor(drag, said) {
  if (!isObj(drag)) return { error: SAY.noDrag };
  if (drag.corner !== said.corner) return { error: SAY.otherCorner };
  return resize.fromCorner({ start: drag.start, corner: drag.corner, dx: said.dx, dy: said.dy, min: LEAST, max: drag.area, keepSquare: said.shift === true });
}

/**
 * The size a helper's viewer opens at: the size one was left at this session, else the fallback, held inside the work
 * area it opens on (and never under the smallest, unless the display is smaller still).
 * @param {{width: number, height: number}|null} saved
 * @param {{width: number, height: number}} fallback today's square
 * @param {{width: number, height: number}} area
 * @returns {{width: number, height: number}}
 */
function openSize(saved, fallback, area) {
  const want = isObj(saved) ? saved : fallback;
  const held = resize.within({ w: want.width, h: want.height }, { min: LEAST, max: { w: area.width, h: area.height } });
  return held.error ? { width: fallback.width, height: fallback.height } : { width: held.w, height: held.h };
}

module.exports = { PAD, LEAST, SAY, readDrag, begin, boundsFor, openSize };
