'use strict';
// Live on screen: when an orb becomes a small panel in a corner while its agent drives the screen (spec "Live on screen",
// config.live). isDriving reads one hook event line (formats.md "Hook event line"): a tool named by config.live.tools
// starting (pre) means the agent drives the screen now; that tool ending (post, fail or denied) or the turn ending
// (stop, stopfail, exit) means it stopped; anything else says nothing. panelBounds gives the panel's place, 300 by 96 px
// in the chosen corner of a work area. snapshot keeps what an orb was before it became the panel, and restore gives back
// its mode, pin and place. Pure functions of data; parts/80-live.js applies them.

const PANEL = Object.freeze({ width: 300, height: 96 });
const MARGIN = 16;                                   // px between the panel and the work area's edges
const CORNERS = Object.freeze(['top-right', 'top-left', 'bottom-right', 'bottom-left']);
const MODES = Object.freeze(['open', 'small']);
const STARTS = Object.freeze(['pre']);
const ENDS_TOOL = Object.freeze(['post', 'fail', 'denied']);
const ENDS_TURN = Object.freeze(['stop', 'stopfail', 'exit']);
const PATTERN_MAX = 200;
const TOOL_MAX = 200;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = v => typeof v === 'number' && Number.isFinite(v);

// Each pattern as a RegExp; one that is not a short, valid regular expression is left out.
const compiled = new Map();
function regexOf(p) {
  if (p instanceof RegExp) return p;
  if (typeof p !== 'string' || !p || p.length > PATTERN_MAX) return null;
  if (!compiled.has(p)) {
    let re = null;
    try { re = new RegExp(p); } catch { re = null; }
    compiled.set(p, re);
  }
  return compiled.get(p);
}

/**
 * Whether a tool name is one that drives the screen.
 * @param {string} tool
 * @param {Array<string|RegExp>} patterns config.live.tools
 * @returns {boolean}
 */
function drives(tool, patterns) {
  if (typeof tool !== 'string' || !tool || tool.length > TOOL_MAX || !Array.isArray(patterns)) return false;
  return patterns.some(p => { const re = regexOf(p); return Boolean(re) && re.test(tool); });
}

/**
 * What one hook event line says about driving the screen: true when a driving tool starts, false when it ends or the
 * turn ends, null when the line says nothing about it.
 * @param {object} event a line of events.jsonl
 * @param {Array<string|RegExp>} patterns config.live.tools
 * @returns {boolean|null}
 */
function isDriving(event, patterns) {
  if (!isObj(event) || typeof event.e !== 'string') return null;
  if (ENDS_TURN.includes(event.e)) return false;
  if (!drives(event.tool, patterns)) return null;
  if (STARTS.includes(event.e)) return true;
  return ENDS_TOOL.includes(event.e) ? false : null;
}

/**
 * Where the panel goes: 300 by 96 px in the chosen corner of the work area, MARGIN px in from its edges, and never past
 * them when the area is smaller than the panel. An unknown corner is top-right.
 * @param {{x: number, y: number, width: number, height: number}} workArea
 * @param {string} corner top-right, top-left, bottom-right or bottom-left
 * @returns {{x: number, y: number, width: number, height: number}}
 * @throws {Error} a sentence when the work area is not one
 */
function panelBounds(workArea, corner) {
  const a = isObj(workArea) ? workArea : {};
  if (![a.x, a.y, a.width, a.height].every(finite) || a.width <= 0 || a.height <= 0) throw new Error('The Live panel needs the screen\'s work area to find its corner.');
  const at = CORNERS.includes(corner) ? corner : CORNERS[0];
  const width = Math.min(PANEL.width, a.width), height = Math.min(PANEL.height, a.height);
  const room = (size, panel) => Math.max(0, Math.min(MARGIN, (size - panel) / 2));
  const left = a.x + room(a.width, width), right = a.x + a.width - width - room(a.width, width);
  const top = a.y + room(a.height, height), bottom = a.y + a.height - height - room(a.height, height);
  return { x: Math.round(at.endsWith('left') ? left : right), y: Math.round(at.startsWith('top') ? top : bottom), width, height };
}

/**
 * What an orb is before it becomes the panel: its mode, pin and place.
 * @param {{mode?: string, pin?: boolean, cx?: number, cy?: number}} rec
 * @returns {{mode: string, pin: boolean, cx: number|null, cy: number|null}}
 */
function snapshot(rec) {
  return restore(rec);
}

/**
 * What an orb goes back to after the panel: the mode it had (open or small; anything else, the panel itself included, is
 * small), whether it was pinned, and its place (null when it had none). A new object; saved is left as it was.
 * @param {{mode?: string, pin?: boolean, cx?: number, cy?: number}} saved
 * @returns {{mode: string, pin: boolean, cx: number|null, cy: number|null}}
 */
function restore(saved) {
  const s = isObj(saved) ? saved : {};
  return Object.freeze({ mode: MODES.includes(s.mode) ? s.mode : 'small', pin: s.pin === true, cx: finite(s.cx) ? s.cx : null, cy: finite(s.cy) ? s.cy : null });
}

module.exports = { isDriving, drives, panelBounds, snapshot, restore, PANEL, MARGIN, CORNERS };
