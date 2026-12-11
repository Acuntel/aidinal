'use strict';
// An open sub orb's size as the shell changes it (SQ, 2026-12-11): square by default, a rectangle once a corner of its
// glass is dragged. The orb.resize door's drag (start, then moves at most once a frame, then end, each with the screen
// px moved since the press) sets the window's bounds and keeps rec.cx and rec.cy its middle; the size is remembered at
// the end. The menu's bigger and smaller scale both sides with the ratio kept, and "Make this orb square" shows only
// when it is not square. The sizes themselves come from lib/place.js and lib/resize.js; main.js gives the window.
const placeLib = require('./place');

const SAY = Object.freeze({
  notOpen: 'Only an open orb can be resized, so it was left as it was.',
  notSizing: 'The orb was not being resized from that corner, so it was left as it was.',
  noOrb: 'This door answers only an orb\'s own window.',
  deps: 'The orb size needs place, remember and areaAt functions from the shell.',
});

const sameSides = (a, b) => a.w === b.w && a.h === b.h;
const isFn = f => typeof f === 'function';
const middleOf = b => ({ cx: b.x + b.width / 2, cy: b.y + b.height / 2 });

/**
 * The shell's handling of an open orb's size. The rec is the shell's own record of an orb (main.js), which it keeps
 * up to date in place: sides ({w, h}: the glass and 22 px each way), size (the width, for older readers), cx, cy and,
 * during a drag, sizing.
 * @param {{place: (rec: object) => void, remember: (rec: object) => void, areaAt: (rec: object) => object}} shell
 *   place sets an open orb's window from its rec, remember writes its size to orbs.json, areaAt gives its work area
 * @returns {{cornerDrag: (rec: object, payload: *) => object, sizeItems: (rec: object) => object[]}}
 * @throws {Error} when a function is missing
 */
function createOrbSize(shell) {
  const { place, remember, areaAt } = shell || {};
  if (![place, remember, areaAt].every(isFn)) throw new Error(SAY.deps);

  // New sides for an orb: an open one takes them at once; both remember them.
  function setSides(rec, sides) {
    if (sameSides(sides, placeLib.sidesOf(rec))) return;
    Object.assign(rec, { sides, size: sides.w });
    if (rec.mode === 'open') place(rec);
    remember(rec);
  }
  const scale = (rec, step) => setSides(rec, placeLib.scaledSides(rec, step, areaAt(rec)));
  const squareUp = rec => setSides(rec, placeLib.squaredSides(rec, areaAt(rec)));

  // The press: the glass from the window's actual bounds, its middle as rec.cx and rec.cy, and the display it is on.
  function startDrag(rec, drag) {
    const b = rec.win.getBounds(), glass = placeLib.glassIn(b, rec.pad);
    Object.assign(rec, { ...middleOf(b), sizing: { corner: drag.corner, start: glass, area: areaAt(rec) } });
    return { ok: true, w: glass.width, h: glass.height, square: glass.width === glass.height };
  }

  /**
   * The orb.resize door. Answers the glass's new size, or a sentence.
   * @param {object|null} rec the caller's orb
   * @param {*} payload {phase: 'start'|'move'|'end', corner: 'nw'|'ne'|'sw'|'se', dx, dy, keepSquare}
   * @returns {{ok: true, w: number, h: number, square: boolean}|{error: string}}
   */
  function cornerDrag(rec, payload) {
    if (!rec || !rec.win || rec.win.isDestroyed()) return { error: SAY.noOrb };
    if (rec.mode !== 'open') return { error: SAY.notOpen };
    const drag = placeLib.readDrag(payload);
    if (drag.error) return drag;
    if (drag.phase === 'start') return startDrag(rec, drag);
    const s = rec.sizing;
    if (!s || s.corner !== drag.corner) return { error: SAY.notSizing };
    const got = placeLib.dragTo({ start: s.start, drag, area: s.area, pad: rec.pad });
    if (got.error) return got;
    Object.assign(rec, { sides: got.sides, size: got.sides.w, cx: got.cx, cy: got.cy });
    rec.win.setBounds(got.bounds);
    if (drag.phase === 'end') { rec.sizing = null; remember(rec); }
    return { ok: true, ...placeLib.glassOf(rec), square: got.square };
  }

  /**
   * The menu's size items: bigger and smaller (disabled at a limit), and square only when it is not square, each from
   * the size the orb shows on its display.
   * @param {object} rec
   * @returns {{label: string, enabled?: boolean, click: Function}[]}
   */
  function sizeItems(rec) {
    const area = areaAt(rec), now = placeLib.shownSides(rec, area), can = step => !sameSides(placeLib.scaledSides(rec, step, area), now);
    return [
      { label: 'Make this orb bigger', enabled: can(1), click: () => scale(rec, 1) },
      { label: 'Make this orb smaller', enabled: can(-1), click: () => scale(rec, -1) },
      ...(placeLib.isSquare(rec, area) ? [] : [{ label: 'Make this orb square', click: () => squareUp(rec) }]),
    ];
  }

  return { cornerDrag, sizeItems };
}

module.exports = { createOrbSize, SAY };
