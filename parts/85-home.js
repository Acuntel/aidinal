'use strict';
// The home part: the doors behind the Covort home (app.html, the window kind 'picker') and the main orb's Home button.
//   home.state     what the home shows (lib/home.js): the main orb first (with what its terminal waits for), the orbs
//                  now running as sub orbs, the entries
//   home.main      brings the main orb forward, or opens it when it was hidden
//   home.orb       brings one running orb forward: {key}
//   home.settings  opens Settings at a section, {section}, through the settings.open door, or at its top meanwhile
//   home.show      brings the home back, from the main orb's Home button
//   home.letRun    Let them run now, while memory is low: what waits for memory goes on (ctx.memory.letRun)
// Each change the shell hears (an orb's state, an orb opened or closed, the settings, the models, Needs you) tells an
// open home to read home.state again, once per turn, as the event home.changed. It starts after the parts it reads
// (Needs you, the accounts, the phone, the settings), and looks each one up when it is used.
const home = require('../lib/home');
const memoryWatch = require('../lib/memory-watch');

const HOME_KINDS = Object.freeze(['picker']);
const HUB_KINDS = Object.freeze(['hub']);
const SETTINGS_KINDS = Object.freeze(['picker', 'hub']);
// main-orb: hub.js says the main orb started or stopped working, waiting for a key or running. memory: what the memory
// guard shows changed (parts/45-memory.js).
const CHANGES = Object.freeze(['status', 'orb-open', 'orb-closed', 'config', 'models', 'main-orb', 'memory']);
const SAY = Object.freeze({
  noMain: 'The main orb is not running, so it cannot open.',
  noOrb: 'That orb is no longer open.',
  noMemory: 'The memory guard is not running, so there is nothing to let run.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, fn) => isObj(o) && typeof o[fn] === 'function';
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
const alive = win => isObj(win) && !(typeof win.isDestroyed === 'function' && win.isDestroyed());

// ---------- what the shell knows now ----------

// The main orb's facts: its Needs you count, whether it works, what its terminal waits for and whether that terminal
// runs (ctx.hub.state()'s waiting and running; lib/home.js keeps only a wait a key answers, and only while it runs), and
// whether its window is shown.
function mainFacts(ctx) {
  const hub = isObj(ctx.hub) ? ctx.hub : null;
  const lines = has(ctx.needs, 'list') ? safe(() => ctx.needs.list(), []) : [];
  const win = has(hub, 'window') ? safe(() => hub.window(), null) : null;
  const got = has(hub, 'state') ? safe(() => hub.state(), {}) : {};
  const state = isObj(got) ? got : {};
  return {
    needsCount: Array.isArray(lines) ? lines.filter(isObj).length : 0,
    busy: state.busy === true,
    waiting: typeof state.waiting === 'string' ? state.waiting : '',
    running: state.running !== false,
    open: alive(win) && safe(() => win.isVisible() === true, false),
  };
}

const lengthOf = (o, fn) => { const list = has(o, fn) ? safe(() => o[fn](), []) : []; return Array.isArray(list) ? list.length : 0; };

function factsOf(ctx) {
  const config = isObj(ctx.config) ? ctx.config : {};
  const workspaces = (Array.isArray(config.workspaces) ? config.workspaces : []).filter(w => isObj(w) && typeof w.id === 'string').map(w => w.id);
  return {
    main: mainFacts(ctx),
    orbs: has(ctx.hub, 'look') ? safe(() => ctx.hub.look(), []) : [],
    person: isObj(config.person) ? config.person : {},
    accounts: lengthOf(ctx.accounts, 'menu'),                  // the accounts an orb may use here, Yours and Pooled
    phones: lengthOf(ctx.phone, 'devices'),
    workspaces,
    memory: has(ctx.memory, 'now') ? safe(() => memoryWatch.homeLine(ctx.memory.now()), null) : null,
  };
}

// ---------- what the doors do ----------

function showMain(ctx) {
  if (!has(ctx.hub, 'show')) return { error: SAY.noMain };
  try { ctx.hub.show(); } catch (e) { return { error: `The main orb could not open (${why(e)}).` }; }
  return { ok: true };
}

// A running orb comes forward the way the tray brings one up; in the self-check nothing is shown.
function showOrb(ctx, payload) {
  const key = isObj(payload) && typeof payload.key === 'string' ? payload.key : '';
  const rec = key && ctx.orbs instanceof Map ? ctx.orbs.get(key) : null;
  if (!isObj(rec) || !alive(rec.win)) return { error: SAY.noOrb };
  if (ctx.SMOKE) return { ok: true };
  try {
    if (rec.win.isMinimized()) rec.win.restore();
    rec.win.show();
    rec.win.focus();
  } catch (e) { return { error: `That orb could not come forward (${why(e)}).` }; }
  return { ok: true };
}

function showHome(ctx) {
  if (typeof ctx.showPicker !== 'function') return { error: 'The Covort home is not running.' };
  try { ctx.showPicker(); } catch (e) { return { error: `The Covort home could not open (${why(e)}).` }; }
  return { ok: true };
}

// Let them run now: only the computer's own home offers it, since a paired device may never loosen a gate.
function letRun(ctx) {
  if (!has(ctx.memory, 'letRun')) return { error: SAY.noMemory };
  try {
    const got = ctx.memory.letRun();
    return isObj(got) && typeof got.error === 'string' ? { error: got.error } : { ok: true };
  } catch (e) { return { error: `Covort could not let the waiting work run (${why(e)}).` }; }
}

function openDoors(ctx) {
  ctx.doors.handle('home.state', HOME_KINDS, () => home.homeState(factsOf(ctx)));
  ctx.doors.handle('home.main', HOME_KINDS, () => showMain(ctx));
  ctx.doors.handle('home.orb', HOME_KINDS, payload => showOrb(ctx, payload));
  ctx.doors.handle('home.settings', SETTINGS_KINDS, (payload, caller) =>
    home.openSettings({ doors: ctx.doors, menus: ctx.menus, section: home.sectionOf(payload), sender: isObj(caller) ? caller.sender : undefined }));
  ctx.doors.handle('home.show', HUB_KINDS, () => showHome(ctx));
  ctx.doors.handle('home.letRun', HOME_KINDS, () => letRun(ctx));
}

// One home.changed per turn, however many changes came in it, and none after quit.
function listen(ctx) {
  const state = { soon: false, done: false };
  const changed = () => {
    if (state.soon || state.done) return;
    state.soon = true;
    setImmediate(() => { state.soon = false; if (!state.done && typeof ctx.send === 'function') safe(() => ctx.send('picker', 'home.changed', {}), 0); });
  };
  CHANGES.forEach(event => ctx.bus.on(event, changed));
  if (has(ctx.needs, 'on')) safe(() => ctx.needs.on(changed), null);
  ctx.bus.on('quit', () => { state.done = true; });
}

/**
 * Starts the home part.
 * @param {object} ctx the shell context
 * @returns {void}
 */
function start(ctx) {
  openDoors(ctx);
  listen(ctx);
}

module.exports = { start, SAY };
