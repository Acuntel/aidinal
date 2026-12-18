'use strict';
// The memory guard inside Covort (CTX decisions 8, 11 and 12; the hooks' gate is lib/hook-ram.js, CTG). Every 2 seconds
// it reads this computer's free memory (os.freemem, Windows' Available, the same on x64 and on Arm) and gives:
//   ctx.memory.now()       {freeMb, totalMb, keepFreeMb, holding, waiting, letRunUntil}: holding while the hold is on,
//                          nobody let it run, and memory is low (lib/memory-watch.js levelOf) or something waits;
//                          waiting counts the hooks' waiters and the held orbs
//   ctx.memory.ruleText()  this computer's line for the rules every orb is told (Only you, This computer)
//   ctx.memory.admitOrb(rec)  for a fresh start main.js may hold ({mayHold}): {ok: true}, the gate's orb reservation
//                          taken, or {ok: false, say} while starting it would leave less than the gate's line for orbs
//                          free (half the keep line, WS decision 13) or an orb already held is ahead of it
//   ctx.memory.letRun()    Let them run now: the hooks' waiters go for 5 minutes, and every held orb starts at once
// Held orbs (rec.held, set by main.js startTerm) start by themselves one by one, oldest first, one a sample, as memory
// allows. An orb with a step waiting in its hooks, or held itself, hears it (event memory.orb {held, waiting}, and the
// same in its /api/state extras), so its Plain says "Waiting for free memory." Needs you hears once a spell. The bus
// hears 'memory' with the snapshot whenever what the home shows changes. Settings > Preferences > Memory is its section.
// Nothing here waits: a gate that fails lets the start run, and a part with no lib/hook-ram.js holds nothing.
const fs = require('fs');
const os = require('os');
const mw = require('../lib/memory-watch');
const settingsModel = require('../lib/settings-model');

const BYTES_PER_MB = 1024 * 1024;
const LOCK_WAIT_MS = 200;               // the app's own wait for the gate's lock: this runs on the main process
const QUEUE_ID_MAX = 120;               // the gate takes ids of 1 to 128 letters, digits, _ and -
const SECTION = Object.freeze({ id: 'memory', title: 'Memory', group: 'preferences', order: 35 });
// Until lib/hook-ram.js is here, the part runs with nothing held: no keep line, no tickets, no waiters, no override.
const PASSIVE = Object.freeze({
  settingsOf: () => ({ hold: false, keepFreeMb: 0, releaseMb: 0, maxWaitMs: 0, agentMb: 0, buildMb: 0, orbMb: 0, heavy: [] }),
  admit: () => ({ ok: true }), waiting: () => [], overrideUntil: () => 0, setOverride: () => {},
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

function loadRam(problem) {
  try { return require('../lib/hook-ram'); } catch (e) {
    if (e && e.code !== 'MODULE_NOT_FOUND') problem(`Covort could not load its memory gate (${why(e)}).`);
    return PASSIVE;
  }
}

const DEFAULT_DEPS = Object.freeze({ fsx: fs, now: () => Date.now(), every: (fn, ms) => setInterval(fn, ms), stop: h => clearInterval(h) });

// ---------- what the gate says ----------

function call(state, fn, fallback) {
  try { return fn(); } catch (e) { state.once(`Covort could not check free memory (${why(e)}).`); return fallback; }
}
const settingsNow = state => call(state, () => state.ram.settingsOf(state.ctx.config, state.reading.totalMb), PASSIVE.settingsOf());
// The agents and builds waiting in hooks; a held orb's own place in the gate's queue (kind orb) is counted as held.
const hookWaiters = state => {
  const list = call(state, () => state.ram.waiting(state.ctx.dataDir, state.deps.now()), []);
  return Array.isArray(list) ? list.filter(w => isObj(w) && w.kind !== 'orb') : [];
};
const overrideNow = state => { const u = call(state, () => state.ram.overrideUntil(state.ctx.dataDir), 0); return Number.isFinite(u) ? u : 0; };
const letRunNow = state => overrideNow(state) > state.deps.now();

// The held orbs, oldest first.
function heldOrbs(ctx) {
  const recs = ctx.orbs instanceof Map ? [...ctx.orbs.values()] : [];
  return recs.filter(r => isObj(r) && isObj(r.held)).sort((a, b) => (Number(a.held.at) || 0) - (Number(b.held.at) || 0));
}

// A held orb's place in the gate's queue: a stable id, and since fixed at when it was first held, so it goes in turn
// with the hooks' waiters; each sample that asks again is its heartbeat.
const queueOf = (rec, now) => {
  const id = String(rec.orbId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, QUEUE_ID_MAX);
  return id ? { id: `orb-${id}`, since: isObj(rec.held) && Number.isFinite(rec.held.at) ? rec.held.at : now } : {};
};

// The gate's own answer for one orb's start: its reservation taken, or why not.
function gateFor(state, rec, settings) {
  const now = state.deps.now();
  const ask = { kind: 'orb', mb: settings.orbMb, orb: String(rec.orbId || ''), now, ...queueOf(rec, now) };
  const got = state.ram.admit(state.ctx.dataDir, ask, { ...state.gateDeps, settings });   // the same settings the app holds by
  if (!isObj(got) || got.ok !== false) return { ok: true };
  const reading = { freeMb: Number.isFinite(got.freeMb) ? got.freeMb : state.reading.freeMb, keepFreeMb: Number.isFinite(got.keepFreeMb) ? got.keepFreeMb : settings.keepFreeMb,
    ...(Number.isFinite(got.lineMb) ? { lineMb: got.lineMb } : {}) };   // the line the gate held it against; else half the keep line
  return { ok: false, say: mw.heldSay(reading) };
}

function admitOrb(state, rec) {
  if (!isObj(rec)) return { ok: true };
  try {
    const settings = settingsNow(state);
    if (settings.hold !== true || letRunNow(state)) return { ok: true };
    const ahead = heldOrbs(state.ctx).some(r => r !== rec);
    if (ahead) return { ok: false, say: mw.heldSay({ freeMb: state.reading.freeMb, keepFreeMb: settings.keepFreeMb }) };
    return gateFor(state, rec, settings);
  } catch (e) {
    state.once(`Covort could not check free memory before an orb started (${why(e)}).`);
    return { ok: true };
  }
}

// ---------- the sample ----------

function read(state) {
  try {
    const free = state.deps.os.freemem(), total = state.deps.os.totalmem();
    if (!(free >= 0) || !(total > 0)) throw new Error('the reading is not a number');
    state.reading = { freeMb: free / BYTES_PER_MB, totalMb: total / BYTES_PER_MB };
  } catch (e) { state.once(`Covort could not read free memory (${why(e)}).`); }
}

function snapshot(state) {
  const settings = settingsNow(state), waiters = state.waiters.length + heldOrbs(state.ctx).length;
  return mw.snapshotOf({ settings, freeMb: state.reading.freeMb, totalMb: state.reading.totalMb, level: state.level, waiting: waiters,
    overrideUntil: overrideNow(state), now: state.deps.now() });
}

// One held orb starts a sample when the gate admits it; with the hold off or let run, every one starts now.
function startHeld(state, settings) {
  const line = heldOrbs(state.ctx);
  if (!line.length) return;
  const all = settings.hold !== true || letRunNow(state);
  const go = all ? line : gateFor(state, line[0], settings).ok ? [line[0]] : [];
  for (const rec of go) {
    const held = rec.held;
    call(state, () => state.ctx.startTerm(rec, held.cols, held.rows), '');
  }
}

function sample(state) {
  try { sampleNow(state); } catch (e) { state.once(`Covort could not check free memory (${why(e)}).`); }
}

function sampleNow(state) {
  read(state);
  const settings = settingsNow(state);
  state.level = settings.hold === true ? mw.levelOf(state.level, { ...state.reading, keepFreeMb: settings.keepFreeMb, releaseMb: settings.releaseMb }) : 'ok';
  state.waiters = hookWaiters(state);
  startHeld(state, settings);
  const now = snapshot(state);
  spell(state, now);
  tellOrbs(state);
  tellHome(state, now);
}

// ---------- who hears it ----------

function spell(state, now) {
  if (!now.holding) { state.spell = null; return; }
  if (!state.spell) state.spell = { at: state.deps.now(), told: false };
  const text = mw.needsDue(state.spell, now, state.waiters.length, state.deps.now());
  if (!text) return;
  state.spell = { ...state.spell, told: true };
  const needs = state.ctx.needs;
  if (!isObj(needs) || typeof needs.add !== 'function') return;
  call(state, () => needs.add({ kind: 'notice', text, buttons: ['dismiss'], dedupe: `memory-low|${state.spell.at}` }), null);
}

// What an orb's page is told: its held sentence, and whether a step of its own waits in its hooks.
function orbFacts(state, rec) {
  const held = isObj(rec.held) && typeof rec.held.say === 'string' ? rec.held.say : '';
  return { held, waiting: state.waiters.some(w => w.orb === rec.orbId) };
}

function tellOrb(state, rec) {
  const facts = orbFacts(state, rec), sig = JSON.stringify(facts), was = state.told.get(rec.key);
  if (was === sig || (was === undefined && !facts.held && !facts.waiting)) return;
  state.told.set(rec.key, sig);
  call(state, () => state.ctx.send(rec, 'memory.orb', facts), 0);
}

function tellOrbs(state) {
  const recs = state.ctx.orbs instanceof Map ? [...state.ctx.orbs.values()].filter(isObj) : [];
  recs.forEach(rec => tellOrb(state, rec));
  const open = new Set(recs.map(r => r.key));
  [...state.told.keys()].filter(k => !open.has(k)).forEach(k => state.told.delete(k));
}

function tellHome(state, now) {
  const sig = JSON.stringify(mw.homeLine(now));
  if (sig === state.homeSig) return;
  state.homeSig = sig;
  state.ctx.bus.emit('memory', now);
}

function letRun(state) {
  const until = state.deps.now() + mw.OVERRIDE_MS;
  try { state.ram.setOverride(state.ctx.dataDir, until); } catch (e) { return { error: `Covort could not let the waiting work run (${why(e)}).` }; }
  startHeld(state, settingsNow(state));
  const now = snapshot(state);
  tellOrbs(state);
  tellHome(state, now);
  return { ok: true };
}

// ---------- Settings > Preferences > Memory ----------

function rows(state) {
  const settings = settingsNow(state), config = isObj(state.ctx.config) ? state.ctx.config : {};
  const plain = mw.withMemory(config, 'keepFreeGb', 0);
  const defaultKeepMb = call(state, () => state.ram.settingsOf(plain, state.reading.totalMb).keepFreeMb, 0);
  return mw.memoryRows({ config, settings, defaultKeepMb, freeMb: state.reading.freeMb, totalMb: state.reading.totalMb });
}

function addSection(state) {
  settingsModel.of(state.ctx).addSection({ ...SECTION, say: mw.SAY.section, rows: () => rows(state) });
}

/**
 * Starts the memory part: ctx.memory, the 2 second sample, the orbs' extras and Settings > Preferences > Memory.
 * @param {object} ctx the shell context
 * @param {{os?: object, ram?: object|null, fsx?: object, now?: () => number, every?: Function, stop?: Function}} [deps]
 *   stand-ins for tests; ram null runs with nothing held, as without lib/hook-ram.js
 * @returns {object} ctx.memory
 */
function start(ctx, deps = {}) {
  const said = new Set();
  const once = line => { if (said.has(line)) return; said.add(line); if (Array.isArray(ctx.problems) && !ctx.problems.includes(line)) ctx.problems.push(line); };
  const ram = deps.ram === undefined ? loadRam(once) : deps.ram || PASSIVE;
  const use = { ...DEFAULT_DEPS, ...deps, os: deps.os || sourceOf(ram) };
  const state = { ctx, deps: use, ram, once, gateDeps: { osx: use.os, fsx: use.fsx, now: use.now, lockWaitMs: LOCK_WAIT_MS }, reading: { freeMb: NaN, totalMb: NaN },   // NaN until a reading works: nothing is held on no reading
    level: 'ok', waiters: [], spell: null, told: new Map(), homeSig: 'null' };
  read(state);
  const memory = Object.freeze({
    now: () => snapshot(state),
    ruleText: () => ruleText(state),
    admitOrb: rec => admitOrb(state, rec),
    letRun: () => letRun(state),
  });
  ctx.memory = memory;
  if (typeof ctx.extendState === 'function') ctx.extendState(rec => (isObj(rec) && (isObj(rec.held) || orbFacts(state, rec).waiting) ? { memory: orbFacts(state, rec) } : {}));
  ctx.bus.on('orb-held', rec => { if (isObj(rec)) tellOrb(state, rec); tellHome(state, snapshot(state)); });
  ctx.bus.on('config', () => sample(state));
  addSection(state);
  const timer = use.every(() => sample(state), mw.SAMPLE_MS);
  ctx.bus.on('quit', () => use.stop(timer));
  return memory;
}

// This computer's threads: from the os given when it has them (a test's), else from the os module, never the processor's kind.
function threadsOf(osx) {
  const src = isObj(osx) && (typeof osx.availableParallelism === 'function' || typeof osx.cpus === 'function') ? osx : os;
  try { return typeof src.availableParallelism === 'function' ? src.availableParallelism() : src.cpus().length; } catch { return 0; }
}

// The gate's own sentence for This computer while the hold is on (lib/hook-ram.js says.thisComputer), else ours.
function ruleText(state) {
  const s = settingsNow(state), threads = threadsOf(state.deps.os), says = isObj(state.ram.says) ? state.ram.says : {};
  const own = () => mw.ruleText({ totalMb: state.reading.totalMb, threads, keepFreeMb: s.keepFreeMb, hold: s.hold === true });
  if (s.hold !== true || typeof says.thisComputer !== 'function') return own();
  return call(state, () => says.thisComputer(state.reading.totalMb, threads, s.keepFreeMb), '') || own();
}

// Free memory from the gate's own source (made-up memory only in the self-check), else the os module.
function sourceOf(ram) {
  try { return typeof ram.memorySource === 'function' ? ram.memorySource(process.env) || os : os; } catch { return os; }
}

module.exports = { start, SECTION };
