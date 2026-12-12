'use strict';
// The orb face's part. It serves @xterm/addon-web-links at /vendor for orb pages, and opens their doors:
//   link.open    a link clicked in a terminal (an orb's, the main orb's or a viewer's) opens in the default browser when
//                lib/plain-model.js linkOk allows it: http and https, and a file on this computer that is there and is
//                not a program, a script or a shortcut. Anything else answers why in a sentence.
//   views.state  the orb's view, whether its Claude Code runs and since when, the room its window has for satellite
//                drops, and where the link addon is served.
//   views.meter  the tokens Claude Code's status line saved in meter.json, without money or limits.
//   views.set    the view the face shows now (rec.view), so the rest of the shell can read it.
//   views.pad    room around the orb for its drops: the small window grows by twice the pad, the open one too, and the
//                window is placed again around the orb's own middle.
// It also tells an orb's page each start of Claude Code it sees output from (the event views.started, {startedAt}), a
// restart by the shell included, which the page hears no exit for. Only real Claude Code output comes on the bus's
// term-data; the shell's own lines to a page (asking for Enter, or saying words were dropped) never do, so they never
// pass for a start.
// /api/state?orb=<key> also carries the orb's meter, its status without the local part, and its view. sat.open, which
// a click on a drop calls, belongs to the viewer part; until it is there the door answers with a sentence.
const fs = require('fs');
const path = require('path');
const atomic = require('../lib/atomic');
const placeLib = require('../lib/place');
const plainModel = require('../lib/plain-model');
const identity = require('../lib/orb-identity');

const VENDOR = '@xterm/addon-web-links';
const VENDOR_FILE = Object.freeze(['node_modules', '@xterm', 'addon-web-links', 'lib', 'addon-web-links.js']);
const LINK_KINDS = Object.freeze(['orb', 'hub', 'viewer']);
const ORB_KINDS = Object.freeze(['orb']);
const VIEWS = Object.freeze(['plain', 'terminal']);
const FILES = Object.freeze({ status: 'status.json', meter: 'meter.json' });
const STATUS_VERSION = 2;
const PAD_MOST = 600;                  // px of room on each side at most, far more than any work area gives
const SAMPLE_SIZE = 540;               // any open size: the glass is that size less the trim lib/place.js uses
const NO_ORB = "This door answers only an orb's own window.";
const NEEDS_VIEW = 'The views.set door needs a view: plain or terminal.';
const NEEDS_PAD = 'The views.pad door needs the room around the orb in whole pixels.';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const count = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;

const DEFAULT_DEPS = Object.freeze({
  // Looked up at each call, so the self-check's trap (or a step's own stand-in) is the one that answers.
  openExternal: url => require('electron').shell.openExternal(url),
  isFile: file => { try { return fs.statSync(file).isFile(); } catch { return false; } },
  realPath: file => fs.realpathSync.native(file),
});

// ---------- what an orb's folder holds ----------

/** meter.json as lib/statusline.js writes it, cut to what the face shows: never its money or its limits. */
function meterOf(rec) {
  const m = rec && rec.dir ? atomic.readJson(path.join(rec.dir, FILES.meter), null) : null;
  if (!isObj(m) || m.v !== 1 || !isObj(m.tokens) || !count(m.tokens.in) || !count(m.tokens.out)) return null;
  return { v: 1, at: count(m.at) ? m.at : 0, model: typeof m.model === 'string' ? m.model : '', tokens: { in: m.tokens.in, out: m.tokens.out } };
}

/** status.json as the status part saves it, without its local part, or null. */
function statusOf(rec) {
  const s = rec && rec.dir ? atomic.readJson(path.join(rec.dir, FILES.status), null) : null;
  if (!isObj(s) || s.v !== STATUS_VERSION) return null;
  const { local, ...open } = s;
  return open;
}

// The view an orb shows: its own, else the one the settings give every orb (look.view), else Plain.
const viewOf = (ctx, rec) => {
  if (rec && VIEWS.includes(rec.view)) return rec.view;
  const look = ctx.config && isObj(ctx.config.look) ? ctx.config.look : {};
  return VIEWS.includes(look.view) ? look.view : 'plain';
};
const glassTrim = () => SAMPLE_SIZE - placeLib.glassWidth({ mode: 'open', size: SAMPLE_SIZE });

// ---------- the doors ----------

function linkDoor(deps) {
  const facts = { exists: deps.isFile, realPath: deps.realPath };
  return async payload => {
    const verdict = plainModel.linkOk(isObj(payload) ? payload.uri : undefined, facts);
    if (!verdict.ok) return { error: verdict.why };
    try {
      await deps.openExternal(verdict.target);
      return { ok: true, kind: verdict.kind };
    } catch (e) {
      return { error: `Covort could not open that link (${why(e)}).` };
    }
  };
}

// The orb's own rec, or a refusal: every views door is for an orb's own window.
const forOrb = fn => (payload, caller) => (caller && isObj(caller.rec) ? fn(caller.rec, payload) : { error: NO_ORB });

function stateDoor(ctx, links) {
  return rec => ({
    key: String(rec.key || ''), orbId: String(rec.orbId || ''), view: viewOf(ctx, rec), running: Boolean(rec.term),
    startedAt: count(rec.startedAt) ? rec.startedAt : 0, pad: count(rec.viewsPad) ? rec.viewsPad : 0, links: links(),
    color: identity.cleanColor(rec.color), number: identity.cleanNumber(rec.number),   // the orb's own glass colour and number (main.js)
    small: { width: placeLib.SMALL.w, height: placeLib.SMALL.h }, open: { trim: glassTrim(), pad: placeLib.PAD, label: placeLib.LABEL },
  });
}

function setDoor(rec, payload) {
  const view = isObj(payload) ? payload.view : '';
  if (!VIEWS.includes(view)) return { error: NEEDS_VIEW };
  rec.view = view;
  return { ok: true, view };
}

// The start each orb's page was last told of, by the time main.js startTerm gave it; a closed orb's entry goes with it.
function startTeller(ctx) {
  const told = new WeakMap();
  return rec => {
    const at = isObj(rec) && count(rec.startedAt) ? rec.startedAt : 0;
    if (!at || told.get(rec) === at) return;
    told.set(rec, at);
    ctx.send(rec, 'views.started', { startedAt: at });
  };
}

function padDoor(ctx) {
  return (rec, payload) => {
    const asked = isObj(payload) ? payload.pad : NaN;
    if (!count(asked)) return { error: NEEDS_PAD };
    const pad = Math.min(PAD_MOST, Math.ceil(asked));
    if (rec.viewsPad === pad) return { pad };
    rec.viewsPad = pad;
    rec.small = pad ? { w: placeLib.SMALL.w + 2 * pad, h: placeLib.SMALL.h + 2 * pad } : undefined;
    rec.pad = placeLib.PAD + 2 * pad;
    if (typeof ctx.place === 'function') ctx.place(rec);
    return { pad };
  };
}

/**
 * Starts the views part: its doors, the /vendor entry, the orb's extras in /api/state, and the starts it tells pages of.
 * @param {object} ctx the shell context
 * @param {{openExternal?: Function, isFile?: Function, realPath?: Function}} [deps] stand-ins for tests
 */
function start(ctx, deps = {}) {
  const use = { ...DEFAULT_DEPS, ...deps };
  const addon = path.join(ctx.ROOT, ...VENDOR_FILE);
  ctx.http.vendor(VENDOR, addon);
  const links = () => (use.isFile(addon) ? `/vendor/${VENDOR}` : '');
  ctx.doors.handle('link.open', [...LINK_KINDS], linkDoor(use));
  ctx.doors.handle('views.state', [...ORB_KINDS], forOrb(stateDoor(ctx, links)));
  ctx.doors.handle('views.meter', [...ORB_KINDS], forOrb(rec => ({ meter: meterOf(rec) })));
  ctx.doors.handle('views.set', [...ORB_KINDS], forOrb(setDoor));
  ctx.doors.handle('views.pad', [...ORB_KINDS], forOrb(padDoor(ctx)));
  ctx.extendState(rec => (isObj(rec) ? { meter: meterOf(rec), status: statusOf(rec), view: viewOf(ctx, rec) } : {}));
  ctx.bus.on('term-data', startTeller(ctx));
}

module.exports = { start, PAD_MOST };
