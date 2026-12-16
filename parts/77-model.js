'use strict';
// The model part (MS, 2026-12-16): an open orb's model switched from the chip in its head row (web/orb-model.js),
// "as if you're switching the model inside the terminal when Claude Code is already running". The orb keeps its colour,
// its key and id, its window, its helpers, its Needs you lines and its chat. Two Claude models on an account that has
// the new one: /model and the model are typed into the running Claude Code as one paste and Enter, as a person would;
// nothing restarts. While its turn is open (however quiet), while a message goes in, while it waits for a key, a picker
// or a sign-in, or while words wait unsent in its prompt (the page's word, and ctx.unsentIn, the viewer part's count of
// words this app typed there), the switch is held, decided again each time it might go (words sent start a turn, which
// it waits out), and a second pick replaces it. The status line's meter or
// Claude Code's own "Set model to" confirms it; with neither in 15 s the chip goes back. Anything else (a local model
// and a Claude model, or an account without the new model): a restart on the new model with --resume of its chat, on
// an account that has it, and a fresh start from its summary when no conversation is found. Once switched, the orb's
// records follow the model: rec.id (so orbs.json, the window title, the board, the home, the phone and usage do),
// its number among the orbs of that model and its numbered name. A /model the person types is followed too. Ollama
// keeps only the local models still running. The rules are lib/model-switch.js's.
//
// It gives the doors orb.models and orb.switchModel, ctx.orbModels {menu(rec), pick(rec, payload)} with the same
// functions for the remote (RM), and the event model {id, short, number, pending, pendingShort, say?, tone?} to the
// orb's page. It starts no program of its own: the shell's restartTerm and startTerm do.
const path = require('path');
const atomic = require('../lib/atomic');
const switcher = require('../lib/account-switch');
const ms = require('../lib/model-switch');
const pick = require('../lib/model-pick');
const { nameFor } = require('../lib/orb-name');

const TICK_MS = 1000;
const READY_WAIT_MS = 60000;            // a restart's chip stops showing it on its way after this, ready or not
const OUT_KEEP = 4000;                  // characters of Claude Code's output kept while a switch waits for its word
const OLLAMA_WAIT_MS = 2000;
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/;
const FILES = Object.freeze({ status: 'status.json', meter: 'meter.json', usage: 'usage.json' });
const PASTE_START = '\x1b[200~', PASTE_END = '\x1b[201~';
const DEFAULT_GRID = Object.freeze({ cols: 100, rows: 30 });

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

// ---------- what the shell knows now ----------

const modelsOf = state => (isObj(state.ctx.cfg) && Array.isArray(state.ctx.cfg.models) ? state.ctx.cfg.models : []);
const modelOf = (state, id) => ms.modelOf(modelsOf(state), id);
const nameOfModel = (state, id) => ms.shortOf(modelOf(state, id)) || str(id);
const readIn = (rec, file) => (isObj(rec) && path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, file), null) : null);
const factsNow = state => (isObj(state.ctx.models) && typeof state.ctx.models.facts === 'function' ? safe(() => state.ctx.models.facts(), {}) : {});
const usageNow = state => atomic.readJson(path.join(str(state.ctx.dataDir), FILES.usage), null);
const accountOf = (state, rec) => (isObj(state.ctx.accounts) && typeof state.ctx.accounts.accountOf === 'function' ? safe(() => state.ctx.accounts.accountOf(rec), null) : null);

// The next account that has the model (the accounts part's own order: yours, then pooled), or null.
function nextAccount(state, rec, m) {
  const a = state.ctx.accounts, current = accountOf(state, rec);
  if (!isObj(a) || typeof a.next !== 'function') return null;
  const choice = safe(() => a.next({ model: m.id, current: current ? current.id : '' }), null);
  return isObj(choice) && choice.action !== 'wait' && isObj(choice.account) && str(choice.account.id) ? choice.account : null;
}

const accountHas = (state, rec, m, usage = usageNow(state)) => ms.accountHas({ usage, account: accountOf(state, rec), model: m, models: modelsOf(state), now: state.d.now() });

// How a switch to m goes from this orb: typed, or a restart (on another account when its own does not have m).
function planFor(state, rec, m) {
  if (m.kind !== 'claude') return { how: 'restart', account: '' };
  if (accountHas(state, rec, m)) return { how: ms.routeOf(modelOf(state, rec.id), m, true), account: '' };
  const next = nextAccount(state, rec, m);
  return next ? { how: 'restart', account: next.id } : { error: ms.SAY.noAccount(ms.shortOf(m)) };
}

// The menu's word for a Claude model no account here has left (usage.json read once a menu); a local model asks no account.
function offerFor(state, rec) {
  const usage = usageNow(state);
  return m => (m.kind !== 'claude' || accountHas(state, rec, m, usage) || nextAccount(state, rec, m) ? '' : ms.SAY.noneLeft(ms.shortOf(m)));
}

// A switch held: why it waits, and the orb's own line for it ({} when nothing is held).
function heldOf(state, entry) {
  const hold = entry && entry.step === 'held' ? str(entry.hold) : '';
  return hold ? { held: hold, heldSay: ms.heldSay(hold, nameOfModel(state, entry.to)) } : {};
}

function menuFor(state, rec) {
  const entry = state.entries.get(rec.key);
  const menu = ms.menuOf({ models: modelsOf(state), current: str(rec.id), pending: entry ? entry.to : '', facts: factsNow(state), offer: offerFor(state, rec) });
  return { ...menu, ...heldOf(state, entry) };
}

// ---------- the page, the records and Ollama ----------

// The orb's page hears its model, the one a switch is held for or on its way to, and a sentence for its own line.
function tell(state, rec, extra = {}) {
  const entry = state.entries.get(rec.key), pending = entry ? entry.to : '';
  const payload = { id: str(rec.id), short: nameOfModel(state, rec.id), number: Number(rec.number) || 0, pending, pendingShort: pending ? nameOfModel(state, pending) : '',
    ...heldOf(state, entry), ...extra };
  safe(() => state.ctx.send(rec, 'model', payload), 0);
}

// The records follow the model: its id, its number among the orbs of that model, and its numbered name. Its colour,
// key, id, window and chat stay. The home, the main orb and the phone read again on the bus's status. A meter written
// before this moment names the model it left, so a /model the person types is followed only from here (follow).
function applyModel(state, rec, m) {
  if (rec.id === m.id) return;
  const number = ms.numberIn(state.ctx.orbs.values(), rec, m.id), was = modelOf(state, rec.id);
  state.since.set(rec.key, state.d.now());
  Object.assign(rec, { id: m.id, number, boardName: nameFor({ model: m, number }) });
  safe(() => state.ctx.bus.emit('status', rec, str(rec.stateSeen).split(' ')[0]), null);
  if ((was && was.kind === 'local') || m.kind === 'local') unloadIdle(state);
}

// Only the local models still running stay in Ollama's memory, and the small speech tidy-up model.
async function unloadIdle(state) {
  const cfg = isObj(state.ctx.cfg) ? state.ctx.cfg : {}, base = str(cfg.ollama).replace(/\/+$/, '');
  if (state.ctx.SMOKE || !LOOPBACK.test(base) || typeof state.d.fetch !== 'function') return;
  const running = [...state.ctx.orbs.values()].filter(o => isObj(o) && o.term).map(o => modelOf(state, o.id)).filter(m => m && m.kind === 'local');
  const keep = new Set([...running.map(m => m.model), str(cfg.cleaner)].filter(Boolean));
  try {
    const ps = await (await state.d.fetch(`${base}/api/ps`, { signal: AbortSignal.timeout(OLLAMA_WAIT_MS) })).json();
    const loaded = isObj(ps) && Array.isArray(ps.models) ? ps.models : [];
    loaded.filter(l => isObj(l) && str(l.name) && !keep.has(l.name)).forEach(l => {
      Promise.resolve(state.d.fetch(`${base}/api/generate`, { method: 'POST', body: JSON.stringify({ model: l.name, keep_alive: 0 }) })).catch(() => {});
    });
  } catch { /* Ollama is not running: nothing is loaded */ }
}

// ---------- a switch: held, typed, or a restart ----------

// A switch ends: the chip shows the model the orb runs, and its line says how it went.
function finish(state, rec, say, tone) {
  state.entries.delete(rec.key);
  tell(state, rec, say ? { say, tone } : {});
}

function typeNow(state, rec, entry, announce) {
  const to = modelOf(state, entry.to), words = ms.slashOf(to), n = ms.shortOf(to);
  const did = words ? state.ctx.typeWhenReady(rec, `${PASTE_START}${words}${PASTE_END}`, { enter: true }) : 'closed';
  if (did === 'closed') { finish(state, rec); return { ok: false, error: ms.SAY.missed(n) }; }
  state.entries.set(rec.key, { ...entry, step: 'typed', at: state.d.now(), out: '' });
  tell(state, rec, announce ? { say: ms.SAY.typed(n), tone: 'on' } : {});
  return { ok: true, did: 'typed', say: ms.SAY.typed(n) };
}

// The records move first, so the new start runs on the new model (and on the account that has it).
function restartNow(state, rec, entry, announce) {
  const to = modelOf(state, entry.to), n = ms.shortOf(to);
  if (entry.account) safe(() => state.ctx.accounts.setAccount(rec, entry.account), null);
  state.entries.set(rec.key, { ...entry, step: 'restart', at: state.d.now(), out: '' });
  applyModel(state, rec, to);
  const ran = safe(() => state.ctx.restartTerm(rec), false) !== false && Boolean(rec.term);
  if (!ran) { finish(state, rec); return { ok: false, error: ms.SAY.refused(n) }; }
  tell(state, rec, announce ? { say: ms.SAY.restarted(n), tone: 'on' } : {});
  return { ok: true, did: 'restarted', say: ms.SAY.restarted(n) };
}

// What could go into its prompt ahead of /model: words the page says wait there, words this app put there with no
// Enter (the viewer part's count, ctx.unsentIn), or a message this app is typing in or has queued, which starts a turn.
function flightOf(state, rec, entry) {
  const told = typeof state.ctx.unsentIn === 'function' && safe(() => state.ctx.unsentIn(rec), false) === true;
  return { words: entry.unsent === true || told, typing: rec.typing === true || (Array.isArray(rec.queued) && rec.queued.length > 0) };
}

// The orb looked at now: the entry with what is on its way into the prompt, and why the switch waits ('' when it may
// go). Words that just left the prompt (sent, or cleared) may have started a turn status.json does not show yet, so
// the switch waits for the status to move past the turn it showed then (lib/model-switch.js holdOf).
function lookAt(state, rec, entry) {
  const status = readIn(rec, FILES.status), now = state.d.now(), f = flightOf(state, rec, entry), busy = f.words || f.typing;
  const left = entry.busy === true && !busy;
  const next = { ...entry, busy, ...(left ? { sent: { at: now, turnAt: ms.turnAtOf(status) } } : {}) };
  return { entry: next, hold: ms.holdOf({ status, ready: rec.ready === true, unsent: f.words, typing: f.typing, sent: next.sent || null, now }) };
}

// A switch goes now, or waits for what holds it; the page hears a hold only when it is new or its reason changed.
function go(state, rec, entry, announce = false) {
  const seen = lookAt(state, rec, entry);
  if (!seen.hold) return entry.how === 'type' ? typeNow(state, rec, seen.entry, announce) : restartNow(state, rec, seen.entry, announce);
  const was = state.entries.get(rec.key);
  state.entries.set(rec.key, { ...seen.entry, step: 'held', hold: seen.hold });
  if (!was || was.step !== 'held' || was.hold !== seen.hold || was.to !== entry.to) tell(state, rec);
  return { ok: true, did: 'held', say: ms.heldSay(seen.hold, nameOfModel(state, entry.to)) };
}

// An orb whose Claude Code is not running takes the model (and the account that has it) for its next start.
function setForNext(state, rec, to, plan) {
  if (plan.account) safe(() => state.ctx.accounts.setAccount(rec, plan.account), null);
  state.entries.delete(rec.key);
  applyModel(state, rec, to);
  tell(state, rec);
  return { ok: true, did: 'set', say: ms.SAY.set(ms.shortOf(to)) };
}

// The model it runs: a switch held or on its way is let go.
function stay(state, rec) {
  const had = state.entries.has(rec.key), n = nameOfModel(state, rec.id);
  if (had) finish(state, rec);
  return { ok: true, did: 'same', say: had ? ms.SAY.kept(n) : ms.SAY.same(n) };
}

// A pick: the model a switch is on its way to again changes nothing; the model one is held for hears whether words
// still wait in the prompt (the page tells each change); anything else replaces what was held, keeping what was seen
// of the prompt.
function pickModel(state, rec, to, unsent) {
  if (to.id === rec.id) return stay(state, rec);
  const had = state.entries.get(rec.key), n = ms.shortOf(to);
  if (had && had.to === to.id && had.step !== 'held') return { ok: true, did: had.step === 'typed' ? 'typed' : 'restarted', say: had.step === 'typed' ? ms.SAY.typed(n) : ms.SAY.restarted(n) };
  if (had && had.to === to.id && rec.term) return go(state, rec, { ...had, unsent });
  const s = pick.status(to, factsNow(state));
  if (!s.connected) return { ok: false, error: s.why };
  const plan = planFor(state, rec, to);
  if (plan.error) return { ok: false, error: plan.error };
  if (!rec.term) return setForNext(state, rec, to, plan);
  const seen = had ? { busy: had.busy, sent: had.sent } : {};
  return go(state, rec, { to: to.id, from: str(rec.id), how: plan.how, account: plan.account, unsent, step: 'held', at: 0, out: '', ...seen });
}

/** The orb.switchModel door: {model, unsent?}, checked against the models this computer knows. */
function switchDoor(state, payload, caller) {
  const rec = isObj(caller) && isObj(caller.rec) ? caller.rec : null;
  if (!rec) return { ok: false, error: ms.SAY.noOrb };
  const p = isObj(payload) ? payload : {};
  const to = modelOf(state, p.model);
  if (!to) return { ok: false, error: ms.SAY.unknown };
  if (p.unsent !== undefined && typeof p.unsent !== 'boolean') return { ok: false, error: ms.SAY.unsent };
  return pickModel(state, rec, to, p.unsent === true);
}

// ---------- what confirms a switch, and what ends one ----------

function confirmed(state, rec, entry, fresh) {
  const to = modelOf(state, entry.to);
  state.entries.delete(rec.key);
  if (to) applyModel(state, rec, to);
  tell(state, rec, { say: (fresh ? ms.SAY.fresh : ms.SAY.done)(nameOfModel(state, rec.id)), tone: 'on' });
}

// A /model the person typed: the status line names a model Covort knows, written since this start and since the orb
// last moved to a model (a meter from before then names the model it left).
function follow(state, rec) {
  if (!rec.term) return;
  const since = Math.max(Number(rec.startedAt) || 0, state.since.get(rec.key) || 0);
  const m = ms.fromMeter(readIn(rec, FILES.meter), modelsOf(state), since);
  if (!m || m.id === rec.id) return;
  applyModel(state, rec, m);
  tell(state, rec, { say: ms.SAY.done(ms.shortOf(m)), tone: 'on' });
}

function tickOrb(state, rec) {
  const entry = state.entries.get(rec.key), now = state.d.now();
  if (!entry) { follow(state, rec); return; }
  if (entry.step === 'held') { release(state, rec); return; }
  if (entry.step === 'typed') {
    const m = ms.fromMeter(readIn(rec, FILES.meter), modelsOf(state), entry.at);
    if (m && m.id === entry.to) confirmed(state, rec, entry, false);
    else if (now - entry.at >= ms.CONFIRM_MS) finish(state, rec, ms.SAY.missed(nameOfModel(state, entry.to)), 'bad');
    return;
  }
  if (now - entry.at >= READY_WAIT_MS) finish(state, rec);
}

// A held switch goes once nothing holds it; one whose Claude Code ended is kept for its next start.
function release(state, rec) {
  const entry = state.entries.get(rec.key);
  if (!entry || entry.step !== 'held') return;
  if (!rec.term) { setForNext(state, rec, modelOf(state, entry.to), entry); return; }
  const r = go(state, rec, entry, true);
  if (r.ok === false) tell(state, rec, { say: r.error, tone: 'bad' });
}

function onTermData(state, rec, data) {
  const entry = isObj(rec) ? state.entries.get(rec.key) : null;
  if (!entry || entry.step === 'held') return;
  const out = (entry.out + str(data)).slice(-OUT_KEEP);
  state.entries.set(rec.key, { ...entry, out });
  if (entry.step !== 'typed') return;
  const said = ms.saidModel(out, modelsOf(state));
  if (said && said.id === entry.to) confirmed(state, rec, entry, false);
}

// A resume that found no conversation ends Claude Code: it starts fresh on the new model from the orb's summary.
function startFresh(state, rec, entry) {
  const grid = isObj(rec.grid) ? rec.grid : DEFAULT_GRID, words = switcher.plan({ canResume: false, status: readIn(rec, FILES.status) }).words;
  safe(() => state.ctx.stopTerm(rec, { quiet: true }), false);
  rec.session = '';
  state.entries.set(rec.key, { ...entry, step: 'restart', fresh: true, at: state.d.now(), out: '' });
  const refused = safe(() => state.ctx.startTerm(rec, grid.cols, grid.rows), 'refused');
  if (refused || !rec.term) { finish(state, rec, ms.SAY.refused(nameOfModel(state, rec.id)), 'bad'); return; }
  if (words) state.ctx.typeWhenReady(rec, words, { enter: true });
}

function onTermExit(state, rec) {
  const entry = isObj(rec) ? state.entries.get(rec.key) : null;
  if (!entry) return;
  if (entry.step === 'restart' && !entry.fresh && switcher.resumeFailed(entry.out)) { startFresh(state, rec, entry); return; }
  if (entry.step === 'held') { release(state, rec); return; }
  finish(state, rec, entry.step === 'typed' ? ms.SAY.missed(nameOfModel(state, entry.to)) : '', 'bad');
}

function onReady(state, rec) {
  const entry = isObj(rec) ? state.entries.get(rec.key) : null;
  if (entry && entry.step === 'restart') confirmed(state, rec, entry, entry.fresh === true);
}

/** One beat: each open orb's switch let go, confirmed or given up, and a /model the person typed followed. */
function tick(state) {
  for (const rec of [...state.ctx.orbs.values()]) {
    if (!isObj(rec) || !str(rec.key)) continue;
    try { tickOrb(state, rec); } catch (e) { safe(() => state.ctx.notice(`Covort could not follow the model of an orb (${String((e && e.message) || e).replace(/[.\s]+$/, '')}).`), null); }
  }
}

function listen(state) {
  const bus = state.ctx.bus;
  bus.on('status', rec => { if (isObj(rec) && state.ctx.orbs.get(rec.key) === rec) release(state, rec); });
  bus.on('term-data', (rec, data) => onTermData(state, rec, data));
  bus.on('term-exit', rec => onTermExit(state, rec));
  bus.on('orb-ready', rec => onReady(state, rec));
  bus.on('orb-closed', rec => { if (isObj(rec)) { state.entries.delete(rec.key); state.since.delete(rec.key); } });
  bus.on('quit', () => { if (state.timer) clearInterval(state.timer); state.timer = null; });
}

/**
 * Starts the model part. deps (for tests): tickMs (0 starts no timer; tick is then called by hand), now, and fetch
 * for Ollama.
 * @param {object} ctx the shell context
 * @param {{tickMs?: number, now?: () => number, fetch?: Function}} [deps]
 * @returns {{tick: () => void}}
 */
function start(ctx, deps = {}) {
  const given = isObj(deps) ? deps : {};
  const d = { now: typeof given.now === 'function' ? given.now : Date.now, fetch: typeof given.fetch === 'function' ? given.fetch : globalThis.fetch };
  const state = { ctx, d, entries: new Map(), since: new Map(), timer: null };
  const menu = rec => (isObj(rec) ? menuFor(state, rec) : { error: ms.SAY.noOrb });
  ctx.doors.handle('orb.models', ['orb'], (payload, caller) => menu(isObj(caller) ? caller.rec : null));
  ctx.doors.handle('orb.switchModel', ['orb'], (payload, caller) => switchDoor(state, payload, caller));
  // The same two for a paired device's routes (RM), which find the rec in ctx.orbs by its id.
  ctx.orbModels = Object.freeze({ menu, pick: (rec, payload) => switchDoor(state, payload, { rec }) });
  listen(state);
  const every = given.tickMs === undefined ? TICK_MS : given.tickMs;
  if (every > 0) {
    state.timer = setInterval(() => tick(state), every);
    if (typeof state.timer.unref === 'function') state.timer.unref();
  }
  return { tick: () => tick(state) };
}

module.exports = { start };
