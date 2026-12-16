'use strict';
// Live on screen (spec "Live on screen", config.live). While an orb's agent drives the screen through a tool
// config.live.tools names, the orb becomes a small panel in a corner (lib/live-panel.js), kept above other windows, so
// it never covers what the agent works on. The part reads each orb's own events.jsonl from where it was when the orb
// opened, on its own beat (the status part keeps the shell's one state beat). A driving tool starting makes the panel; a
// moment after that tool ends, or at once when the turn ends, Claude Code ends or the orb asks for the person, the orb
// gets back its mode, pin and place. The page draws the panel from the layout event; its Stop presses Esc in the orb's
// Claude Code. Nothing here is logged, and a line that is not JSON is skipped.
const path = require('path');
const live = require('../lib/live-panel.js');
const { createTail } = require('../lib/tail.js');
const settingsModel = require('../lib/settings-model');
const computer = require('../lib/computer-tools.js');

const TICK_MS = 250;
const LINGER_MS = 2500;            // a moment after a driving tool ends, so the panel stays between its steps
const EVENTS = 'events.jsonl';
const MODE = 'live';
const LEVEL = 'floating';
const ESC = '\x1b';
const SAY = Object.freeze({
  noOrb: 'This window has no orb.',
  stopped: 'Covort pressed Esc in this orb, so its turn stops and the orb comes back from the corner.',
  notRunning: 'Claude Code is not running in this orb, so there was nothing to stop.',
});
const CORNER_LABELS = Object.freeze({ 'top-right': 'Top right', 'top-left': 'Top left', 'bottom-right': 'Bottom right', 'bottom-left': 'Bottom left' });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const liveOf = config => (isObj(config) && isObj(config.live) ? config.live : {});
const enabled = state => liveOf(state.ctx.config).enabled === true;
// Covort's own computer tools always drive, even in a config saved before they were added to config.live.tools.
const toolsOf = state => [...(Array.isArray(liveOf(state.ctx.config).tools) ? liveOf(state.ctx.config).tools : []), computer.TOOL_PATTERN];
const cornerOf = state => (live.CORNERS.includes(liveOf(state.ctx.config).corner) ? liveOf(state.ctx.config).corner : live.CORNERS[0]);
const isOpenRec = rec => isObj(rec) && isObj(rec.win) && !(typeof rec.win.isDestroyed === 'function' && rec.win.isDestroyed());

function parse(line) {
  try { return JSON.parse(line); } catch { return null; }
}

// ---------- each orb's own reader ----------

function trackerOf(state, rec) {
  if (!state.trackers.has(rec.key)) {
    const tail = typeof rec.dir === 'string' && rec.dir ? createTail(path.join(rec.dir, EVENTS), { from: 'end' }) : null;
    state.trackers.set(rec.key, { rec, tail, saved: null, linger: null, waiting: false });
  }
  return state.trackers.get(rec.key);
}

function readLines(t) {
  try { return t.tail ? t.tail.read() : []; } catch { return []; }
}

// ---------- the panel and back ----------

function cancelLinger(state, t) {
  if (t.linger !== null) state.d.clearTimeout(t.linger);
  t.linger = null;
}

function goLive(state, t, tool) {
  cancelLinger(state, t);
  if (t.saved || !enabled(state) || !isOpenRec(t.rec)) return;
  const rec = t.rec;
  t.saved = live.snapshot(rec);
  rec.mode = MODE;
  state.ctx.place(rec);
  rec.win.setAlwaysOnTop(true, LEVEL);
  state.ctx.send(rec, 'layout', { mode: MODE, corner: cornerOf(state), tool, ...(t.waiting ? { waiting: true } : {}) });
  state.ctx.bus.emit('live', rec, { on: true, tool });
}

// Gives the orb back what it had. A pin the person changed while it was the panel is the one kept.
function back(state, t) {
  cancelLinger(state, t);
  if (!t.saved) return false;
  const was = live.restore(t.saved), rec = t.rec;
  const pin = typeof rec.pin === 'boolean' && rec.pin !== t.saved.pin ? rec.pin : was.pin;
  t.saved = null;
  if (!isOpenRec(rec)) return false;
  rec.mode = was.mode;
  if (was.cx !== null) rec.cx = was.cx;
  if (was.cy !== null) rec.cy = was.cy;
  state.ctx.place(rec);
  rec.win.setAlwaysOnTop(pin, LEVEL);
  state.ctx.send(rec, 'layout', { mode: was.mode, corner: cornerOf(state) });
  state.ctx.bus.emit('live', rec, { on: false });
  return true;
}

function backLater(state, t) {
  if (!t.saved || t.linger !== null) return;
  t.linger = state.d.setTimeout(() => { t.linger = null; back(state, t); }, LINGER_MS);
}

function onLine(state, t, ev) {
  const driving = live.isDriving(ev, toolsOf(state));
  if (driving === true) goLive(state, t, String(ev.tool));
  else if (driving === false && ['stop', 'stopfail', 'exit'].includes(ev.e)) back(state, t);
  else if (driving === false) backLater(state, t);
}

function tick(state) {
  if (state.stopped) return;
  for (const rec of state.ctx.orbs.values()) {
    if (!isOpenRec(rec) || typeof rec.key !== 'string') continue;
    const t = trackerOf(state, rec);
    for (const line of readLines(t)) {
      const ev = parse(line);
      if (isObj(ev)) onLine(state, t, ev);
    }
  }
}

// ---------- doors: Stop on the panel, and leaving the panel when the orb opens for the person ----------

function stopLive(state, rec) {
  if (!isObj(rec)) return { error: SAY.noOrb };
  state.ctx.bus.emit('live-stop', rec);    // computer use halts this orb's action in flight at once (parts/82-computer.js)
  const t = state.trackers.get(rec.key);
  if (t) back(state, t);
  if (!rec.term || typeof rec.term.write !== 'function') return { ok: false, why: SAY.notRunning };
  rec.term.write(ESC);
  return { ok: true, said: SAY.stopped };
}

// Computer use says when this orb's Approve begins or ends waiting (parts/82-computer.js): the panel says so at once,
// and a panel made while it waits starts out saying so.
function onWait(state, rec, info) {
  if (!isOpenRec(rec) || typeof rec.key !== 'string') return;
  const t = trackerOf(state, rec);
  t.waiting = isObj(info) && info.on === true;
  if (t.saved) state.ctx.send(rec, 'live-wait', { waiting: t.waiting });
}

function leave(state, rec) {
  if (!isObj(rec)) return { error: SAY.noOrb };
  const t = state.trackers.get(rec.key);
  return { ok: true, was: t ? back(state, t) : false };
}

function cornerRow(config) {
  return {
    key: 'live.corner', label: 'Corner', kind: 'choice', value: live.CORNERS.includes(liveOf(config).corner) ? liveOf(config).corner : live.CORNERS[0],
    options: live.CORNERS.map(value => ({ value, label: CORNER_LABELS[value] })), say: 'Where the panel waits while an orb drives the screen.',
  };
}

/**
 * Starts Live on screen.
 * @param {object} ctx the shell context
 * @param {{setInterval?: Function, clearInterval?: Function, setTimeout?: Function, clearTimeout?: Function}} [deps]
 * @returns {{tick: Function, stop: Function}}
 */
function start(ctx, deps) {
  const d = { setInterval, clearInterval, setTimeout, clearTimeout, ...(isObj(deps) ? deps : {}) };
  const state = { ctx, d, trackers: new Map(), stopped: false, timer: null };
  ctx.layouts[MODE] = (rec, area) => live.panelBounds(area, cornerOf(state));
  ctx.doors.handle('live.stop', ['orb'], (payload, caller) => stopLive(state, caller && caller.rec));
  ctx.live = Object.freeze({ stop: rec => stopLive(state, rec) });   // the panel's own Stop, for the remote's Stop (RM)
  ctx.doors.handle('live.leave', ['orb'], (payload, caller) => leave(state, caller && caller.rec));
  settingsModel.of(ctx).addSection({ id: 'live', title: 'Live on screen', order: 90, rows: () => [cornerRow(ctx.config)] });
  ctx.bus.on('orb-open', rec => { if (isOpenRec(rec) && typeof rec.key === 'string') trackerOf(state, rec); });
  ctx.bus.on('live-wait', (rec, info) => onWait(state, rec, info));
  ctx.bus.on('orb-closed', rec => { const t = isObj(rec) ? state.trackers.get(rec.key) : null; if (t) { cancelLinger(state, t); state.trackers.delete(rec.key); } });
  ctx.bus.on('term-exit', rec => { const t = isObj(rec) ? state.trackers.get(rec.key) : null; if (t) back(state, t); });
  ctx.bus.on('config', () => { if (!enabled(state)) for (const t of state.trackers.values()) back(state, t); });
  const stop = () => {
    state.stopped = true;
    if (state.timer !== null) d.clearInterval(state.timer);
    for (const t of state.trackers.values()) cancelLinger(state, t);
  };
  ctx.bus.on('quit', stop);
  state.timer = d.setInterval(() => tick(state), TICK_MS);
  return { tick: () => tick(state), stop };
}

module.exports = { start, TICK_MS, LINGER_MS };
