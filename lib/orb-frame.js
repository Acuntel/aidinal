// page-safe
// An open orb's square or rectangle, laid out from its own window (SQ, 2026-12-11). The glass is the window less the
// room round it (lib/place.js: the trim and the pad on each side and the top, the title's row more at the bottom), the
// face the glass inset by the water band with the glass's corner less the band, and a 20 px grip sits on each corner,
// 6 px outside the glass and 14 px in. Pure helpers for orb.html: the frame, which grip or whether the glass is under a
// point (relative to the glass's middle), the satellites' geometry, a throttle for the terminal's refit, a corner drag
// sent at most once a frame, and the pad the window shows. A small orb keeps its round glass and none of this.
// In a page this is window.AidinalOrbFrame (load /x/water.js first); in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const hasModule = typeof module === 'object' && module && module.exports;
  const water = root && root.AidinalWater ? root.AidinalWater : hasModule && typeof require === 'function' ? require('./water.js') : null;
  if (!water) throw new Error('The orb frame needs /x/water.js, so load it first.');
  const api = factory(water);
  if (hasModule) module.exports = api;
  else root.AidinalOrbFrame = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (WATER) {
  const ROOM = Object.freeze({ trim: 22, pad: 48, label: 30 });   // lib/place.js: GLASS_TRIM, PAD and LABEL
  const GRIP = Object.freeze({ size: 20, out: 6 });               // the grip's hit area, and how far it reaches past the glass
  const SLOP = 10;                                                // px round the glass that still count as on it
  const REFIT_MS = 100;                                           // the terminal refits at most this often while it resizes
  const NARROW = 440;                                             // a face narrower than this takes the views switch on its own row
  const SIDE = 518;                                               // the glass the face's words are sized for (the 540 orb's)
  const K = Object.freeze([0.8, 1.2]);                            // the words' scale, smallest and largest
  const FACE_ROUND = 4;                                           // the face's corner is never sharper than this
  const CORNERS = Object.freeze(['nw', 'ne', 'sw', 'se']);

  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const isObj = v => v !== null && typeof v === 'object';
  const lengthOr = (v, fallback) => (isNum(v) && v >= 0 ? v : fallback);
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  function roomOf(r) {
    const o = isObj(r) ? r : {};
    return { trim: lengthOr(o.trim, ROOM.trim), pad: lengthOr(o.pad, ROOM.pad), label: lengthOr(o.label, ROOM.label) };
  }

  /**
   * The open orb's frame from its window: the glass (with its corner), the water band, the face, the glass's middle in
   * the window, the words' scale, and whether the face is narrow.
   * @param {{width: number, height: number, room?: {trim: number, pad: number, label: number}, pad?: number}} input the
   *   window's inner size, the room round the glass (views.state's open), and the pad the window has for drops
   * @returns {{glass: {w: number, h: number, round: number}, band: number, face: {w: number, h: number, round: number},
   *   center: {x: number, y: number}, k: number, narrow: boolean}} frozen
   */
  function openFrame(input) {
    const o = isObj(input) ? input : {}, room = roomOf(o.room), pad = lengthOr(o.pad, 0);
    const width = lengthOr(o.width, 0), height = lengthOr(o.height, 0), around = room.trim + room.pad + 2 * pad;
    const w = Math.max(1, Math.round(width - around)), h = Math.max(1, Math.round(height - around - room.label));
    const round = WATER.roundOf(w, h), band = WATER.bandOf(w, h);
    const face = { w: Math.max(1, w - 2 * band), h: Math.max(1, h - 2 * band), round: Math.max(FACE_ROUND, round - band) };
    return Object.freeze({ glass: Object.freeze({ w, h, round }), band, face: Object.freeze(face), center: Object.freeze({ x: width / 2, y: (height - room.label) / 2 }),
      k: clamp(Math.min(w, h) / SIDE, K[0], K[1]), narrow: face.w < NARROW });
  }

  /**
   * The corner grip under a point, relative to the glass's middle: nw, ne, sw, se, or '' for none.
   * @param {number} x
   * @param {number} y
   * @param {{w: number, h: number}} glass
   * @returns {string}
   */
  function gripAt(x, y, glass) {
    if (!isNum(x) || !isNum(y) || !isObj(glass) || !isNum(glass.w) || !isNum(glass.h)) return '';
    const near = (v, half) => Math.abs(v) <= half + GRIP.out && Math.abs(v) >= half - (GRIP.size - GRIP.out);
    if (!near(x, glass.w / 2) || !near(y, glass.h / 2)) return '';
    return (y < 0 ? 'n' : 's') + (x < 0 ? 'w' : 'e');
  }

  const GRIP_WORDS = Object.freeze({ nw: 'top left', ne: 'top right', sw: 'bottom left', se: 'bottom right' });

  /**
   * The four corner grips' buttons for the open glass, in the order of CORNERS. Fixed words only, nothing from outside.
   * @returns {string} HTML
   */
  function gripsHtml() {
    return CORNERS.map(c => `<button type="button" class="grip" data-corner="${c}" tabindex="-1" aria-label="Resize this orb from its ${GRIP_WORDS[c]} corner" ` +
      'title="Drag to resize this orb. Hold Shift to keep it square."></button>').join('');
  }

  /**
   * Whether a point, relative to the glass's middle, is on the open glass: inside its rounded rectangle grown by slop.
   * @param {number} x
   * @param {number} y
   * @param {{w: number, h: number, round?: number}} glass
   * @param {number} [slop] px, 10 by default
   * @returns {boolean}
   */
  function onGlass(x, y, glass, slop) {
    return WATER.inBox(x, y, glass, isNum(slop) ? slop : SLOP);
  }

  /**
   * What lib/satellite-model.js layout needs round an open orb: the glass as a box, the window without the drops' pad,
   * and the glass's middle in it.
   * @param {{glass: {w: number, h: number, round: number}}} frame from openFrame
   * @param {{trim: number, pad: number, label: number}} [room]
   * @param {{width: number, height: number}} area the display's work area
   * @returns {{glass: number, box: object, base: {width: number, height: number}, center: {x: number, y: number}, area: object}}
   */
  function satGeometry(frame, room, area) {
    const r = roomOf(room), g = frame.glass, base = { width: g.w + r.trim + r.pad, height: g.h + r.trim + r.pad + r.label };
    return { glass: Math.min(g.w, g.h), box: { w: g.w, h: g.h, round: g.round }, base, center: { x: base.width / 2, y: (base.height - r.label) / 2 }, area };
  }

  const TIMERS = Object.freeze({ now: () => Date.now(), set: (fn, ms) => setTimeout(fn, ms), clear: t => clearTimeout(t) });

  /**
   * fn run at once, then at most once every ms while it is asked for, and once more after the last ask.
   * @param {Function} fn
   * @param {number} ms
   * @param {{now: Function, set: Function, clear: Function}} [timers] stand-ins for tests
   * @returns {{run: Function, cancel: Function}}
   */
  function createThrottle(fn, ms, timers) {
    if (typeof fn !== 'function') throw new Error('A throttle needs a function to run.');
    const t = isObj(timers) ? timers : TIMERS, wait = lengthOr(ms, REFIT_MS);
    let last = -Infinity, kept = null;
    const go = () => { kept = null; last = t.now(); fn(); };
    return {
      run() { if (kept) return; const left = last + wait - t.now(); if (left <= 0) go(); else kept = t.set(go, left); },
      cancel() { if (kept) t.clear(kept); kept = null; },
    };
  }

  /**
   * A corner drag from the page to the shell's orb.resize door: start goes at once, moves go at most once an animation
   * frame with the latest place, and end goes at once. dx and dy are screen px since the press. An end with no place
   * (a cancelled pointer carries none it can trust) ends at the last move, sent or not, or where it was pressed.
   * @param {{send: Function, frame: Function}} deps send(payload) to the door; frame(cb), requestAnimationFrame
   * @returns {{start: Function, move: Function, end: Function, active: Function}}
   */
  function createCornerDrag({ send, frame } = {}) {
    if (typeof send !== 'function' || typeof frame !== 'function') throw new Error('A corner drag needs a way to send and a frame to send on.');
    let at = null, latest = null, last = null, asked = false;
    const place = (phase, x, y, shift) => ({ phase, corner: at.corner, dx: x - at.x, dy: y - at.y, keepSquare: shift === true });
    const flush = () => { asked = false; if (!at || !latest) return; const p = latest; latest = null; send(p); };
    return {
      start(corner, x, y) {
        if (!CORNERS.includes(corner) || !isNum(x) || !isNum(y)) return false;
        at = { corner, x, y }; latest = null; last = null; send({ phase: 'start', corner });
        return true;
      },
      move(x, y, shift) {
        if (!at || !isNum(x) || !isNum(y)) return false;
        latest = last = place('move', x, y, shift);
        if (!asked) { asked = true; frame(flush); }
        return true;
      },
      end(x, y, shift) {
        if (!at) return false;
        const p = isNum(x) && isNum(y) ? place('end', x, y, shift) : { ...(last || place('end', at.x, at.y, false)), phase: 'end' };
        at = null; latest = null; last = null; send(p);
        return true;
      },
      active: () => (at ? at.corner : ''),
    };
  }

  /**
   * A corner grip held by one pointer, round a corner drag (createCornerDrag). It follows only the pointer that pressed
   * it, and only while a button is held. A release it never hears (the window blurred, the grip lost its pointer, the
   * pointer was cancelled, or a move arrives with no button held) ends the drag at its last move, so a later hover or
   * click never resizes the orb.
   * @param {{start: Function, move: Function, end: Function}} drag from createCornerDrag
   * @returns {{press: Function, move: Function, release: Function, lose: Function, held: Function}} each answers whether
   *   it was this drag's
   */
  function createGripHold(drag) {
    if (!isObj(drag) || !['start', 'move', 'end'].every(k => typeof drag[k] === 'function')) throw new Error('A grip hold needs a corner drag to hold.');
    let id = null;
    const mine = e => id !== null && isObj(e) && e.pointerId === id;
    const stop = (x, y, shift) => { id = null; drag.end(x, y, shift); return true; };
    return {
      press(pointerId, corner, x, y) {
        if (id !== null || !drag.start(corner, x, y)) return false;
        id = pointerId;
        return true;
      },
      move(e) {
        if (!mine(e)) return false;
        if (e.buttons === 0) return stop();                 // the release was missed: end at the last move
        drag.move(e.screenX, e.screenY, e.shiftKey === true);
        return true;
      },
      release(e) { return mine(e) ? stop(e.screenX, e.screenY, e.shiftKey === true) : false; },
      lose(pointerId) { return id === null || (pointerId !== undefined && pointerId !== id) ? false : stop(); },
      held: () => id !== null,
    };
  }

  const TAG = Object.freeze({ least: 9, clear: 4 });   // the small orb's gap under its glass; px kept past the state line's reach

  /**
   * How far under an open glass its title sits: past the state line's whole reach (lib/water.js boxView reach) and 4 px
   * more, as far as the window below the glass leaves room for the title (its height) and a pixel, and never closer
   * than the small orb's 9 px.
   * @param {{reach: number, below: number, tag: number}} input in CSS px: reach past the glass, below the glass to the
   *   window's bottom, and the title's height
   * @returns {number} whole CSS px
   */
  function tagGap(input) {
    const o = isObj(input) ? input : {};
    if (!isNum(o.reach) || !isNum(o.below) || !isNum(o.tag)) return TAG.least;
    return Math.max(TAG.least, Math.min(Math.ceil(o.reach + TAG.clear), Math.floor(o.below - o.tag - 1)));
  }

  /**
   * The pad the window shows for its drops: the one asked for once the window grew (or shrank) by twice the change both
   * ways, else the one it showed. A corner drag never reads as a pad.
   * @param {{asked: number, shown: number, from: {w: number, h: number}, to: {w: number, h: number}}} input
   * @returns {number}
   */
  function padAfterResize(input) {
    const o = isObj(input) ? input : {}, shown = lengthOr(o.shown, 0), asked = lengthOr(o.asked, shown);
    if (asked === shown || !isObj(o.from) || !isObj(o.to)) return shown;
    const dw = o.to.w - o.from.w, dh = o.to.h - o.from.h;
    return dw === dh && dw === 2 * (asked - shown) ? asked : shown;
  }

  return Object.freeze({ ROOM, GRIP, SLOP, REFIT_MS, NARROW, CORNERS, openFrame, gripAt, gripsHtml, onGlass, satGeometry, createThrottle, createCornerDrag, createGripHold, tagGap, padAfterResize });
});
