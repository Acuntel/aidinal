'use strict';
// The Restart all terminals part (PXR, Sam 2026-12-24): "restart all your terminals and resume them where they were to
// update Claude Code. If a new model came out ... it literally just accesses them and resumes them in every terminal
// where they were before." Every own orb's Claude Code and the main orb's start again with --resume of their own chats
// (the shell's restartTerm, as an account or model switch restarts an orb, and the main orb's own restart), so a Claude
// Code update and a model change in models.json, read again before each run, take effect everywhere. Each orb keeps its
// name, colour, model, account, folder and tabs: only its Claude Code starts again. The steps are lib/restart-all.js's:
// idle and waiting terminals one after another through the memory gate (ctx.memory.admitOrb), a working one when its
// turn ends (its chip's line says so), and one that could not resume named in Needs you, where Start again starts it.
// One whose chat was never saved (opened but never prompted, or just /clear'ed: ctx.accounts.hasChat) starts fresh
// instead of failing its resume, and counts as restarted. A teammate's orb is never one of them: only ctx.orbs (this
// computer's) and the main orb are.
//
// It gives the main orb's window the doors restart.plan, restart.run and restart.state and the event restart (the view),
// ctx.restartAll {plan, run, view, again, tick}, and a paired device its row terminals.restartAll in Settings >
// Preferences > Terminals, through ctx.settingsApi only (lib/remote-policy.js asks first, with the count the row words);
// the computer's own Settings window has the main orb's button instead. It starts no program of its own.
const path = require('path');
const atomic = require('../lib/atomic');
const mailbox = require('../lib/mailbox');
const identity = require('../lib/orb-identity');
const ms = require('../lib/model-switch');
const switcher = require('../lib/account-switch');
const settingsModel = require('../lib/settings-model');
const ra = require('../lib/restart-all');

const KEY = 'terminals.restartAll';
const MAIN = 'main';
const MAIN_GATE = Object.freeze({ key: MAIN, orbId: 'main-orb' });   // the main orb's place in the memory gate's queue
const TICK_MS = 1000;
const SHOWN_AFTER_MS = 10 * 60 * 1000;                                // a finished run's words stay on its row this long
const NAME_MAX = 60, NOTE_MAX = 400, DETAIL_MAX = 600;
const DEDUPE = 'restart-all|';
const START = 'start-again';                                          // Start again, its line's own button (lib/needs.js)
const SECTION = Object.freeze({ id: 'terminals', title: 'Terminals', group: 'preferences' });
const MODEL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MODEL_TEXT = /^[A-Za-z0-9][\w.:[\]/-]{0,119}$/;                // as lib/launch.js takes --model
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const SAY = Object.freeze({
  label: 'Restart all terminals', button: 'Restart all', busy: 'Restarting', mainName: 'The main orb',
  say: 'Your orbs and the main orb start Claude Code again and resume their chats, so a Claude Code update or a new model takes effect. Teammates\' orbs are never touched.',
  pressTrue: 'Restart all terminals is a button, so send true.',
  lostText: n => `${n} could not resume its chat. Start it again?`,
  againText: n => `${n} could not start again. Start it again?`,
  lostDetail: 'Its chat was not found, so Start again begins a new chat from where it stood.',
  endedDetail: 'Its Claude Code ended before its chat came back. Start again starts it with the same chat.',
  refusedDetail: 'Claude Code could not start again here. Start again tries once more with the same chat.',
  mainLost: 'The main orb could not resume its chat, so it started a new one.',
  modelsBad: 'Covort could not read models.json, so the terminals restart on the models it started with.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const can = (o, k) => isObj(o) && typeof o[k] === 'function';
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 3).trimEnd()}...` : s);
const plainLine = s => clip(str(s).replace(CONTROLS, ' ').replace(/\s+/g, ' ').trim(), DETAIL_MAX);

// ---------- the terminals: this computer's orbs and the main orb ----------

const statusOf = rec => (path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, 'status.json'), null) : null);
// Its own turn open, however quiet, working, or a message of this app's going in (its Enter not yet typed, which a
// restart would lose): the model switch's own rule (lib/model-switch.js holdOf).
const midTurn = (status, typing = false) => ms.holdOf({ status, ready: true, typing }) === 'turn';
// The main orb's watch facts as an orb's status reads (lib/main-model.js statusOf).
const mainStatus = f => ({ state: f.busy ? 'working' : 'idle', local: { turn: f.running ? 'running' : 'none', exited: f.exited === true } });
const MAIN_COLOR = '#ff8a1f';                                        // the main orb's own orange (hub.html)
// An orb's own glass colour (lib/orb-identity.js), else its model's.
const colorOf = (state, rec) => identity.cleanColor(rec.color) || str(((isObj(state.ctx.cfg) && Array.isArray(state.ctx.cfg.models) ? state.ctx.cfg.models : []).find(m => isObj(m) && m.id === rec.id) || {}).color);
const nameOf = (rec, st) => upperFirst(mailbox.plainText(str(isObj(st) ? st.name : ''), NAME_MAX) || mailbox.plainText(str(rec.boardName), NAME_MAX) || 'An orb');

// Words waiting unsent in its prompt: typed on the computer's orb page or on a phone, or put there by this app with no
// Enter yet (the viewer part's count, as the model switch reads it).
const unsentIn = (ctx, rec) => typeof ctx.unsentIn === 'function' && safe(() => ctx.unsentIn(rec), false) === true;

// Whether a chat is saved for --resume to find (lib/slots.js hasSession, in the Claude Code folder of the account it
// runs on: ctx.accounts.hasChat, rec null for the main orb). An orb opened but never prompted, or just /clear'ed, has a
// session id from its SessionStart and no saved chat, so its resume would end Claude Code with "No conversation found".
// With no session id, or no accounts part to ask, there is nothing to check.
function chatSaved(ctx, rec, session) {
  if (!str(session) || !can(ctx.accounts, 'hasChat')) return true;
  return safe(() => ctx.accounts.hasChat(rec, session), true) === true;
}

function orbTarget(state, rec) {
  const st = statusOf(rec);
  return { key: rec.key, name: nameOf(rec, st), main: false, color: colorOf(state, rec), running: Boolean(rec.term) && !isObj(rec.held),
    midTurn: midTurn(st, rec.typing === true), unsent: unsentIn(state.ctx, rec), rec };
}

// The main orb as a terminal: its turn open, or a message of its own going in (its terminal's pending keys while it is
// ready; one queued before it is ready waits through a restart, which keeps it), holds it as a turn; words the person
// typed in its Terminal, on the computer or a phone, that wait unsent in its prompt hold it as an orb's do
// (lib/main-model.js unsent). Its Plain box keeps its own draft in the page, which a restart never touches.
function mainTarget(ctx) {
  const hub = ctx.hub;
  if (!can(hub, 'restartTerm') || !can(hub, 'termState')) return null;
  const ts = safe(() => hub.termState(), null) || {}, f = (can(hub, 'facts') ? safe(() => hub.facts(), null) : null) || {};
  const unsent = can(hub, 'unsent') && safe(() => hub.unsent(), false) === true;
  return { key: MAIN, name: SAY.mainName, main: true, color: MAIN_COLOR, running: ts.running === true, midTurn: midTurn(mainStatus(f), ts.ready === true && Number(ts.pending) > 0), unsent };
}

function targetsOf(state) {
  const recs = state.ctx.orbs instanceof Map ? [...state.ctx.orbs.values()].filter(r => isObj(r) && str(r.key)) : [];
  const main = mainTarget(state.ctx);
  return [...recs.map(rec => orbTarget(state, rec)), ...(main ? [main] : [])];
}
const recByKey = (state, key) => (state.ctx.orbs instanceof Map ? [...state.ctx.orbs.values()].find(r => isObj(r) && r.key === key) || null : null);

// ---------- admit, restart and the chat back ----------

// The gate's own orb start, asked with when this terminal first asked (as a held orb asks), so it keeps its place in
// the gate's line however long it waits.
function admit(state, t, item) {
  const memory = state.ctx.memory;
  if (!can(memory, 'admitOrb')) return { ok: true };
  const who = t.main ? MAIN_GATE : { key: t.rec.key, orbId: t.rec.orbId };
  const r = memory.admitOrb({ ...who, held: { at: Number(item && item.askedAt) || state.d.now() } });
  return isObj(r) && r.ok === false ? { ok: false, say: str(r.say) } : { ok: true };
}

// The main orb's own terminal is heard once: a second start after its restart (it began a new chat by itself, as its
// own chat was gone), and its end before its chat came back.
function hearMain(state) {
  if (state.mainHeard || !can(state.ctx.hub, 'termTap')) return;
  const tap = safe(() => state.ctx.hub.termTap(), null);
  if (!can(tap, 'on')) return;
  state.mainHeard = true;
  safe(() => { tap.on('started', () => state.engine.lostChat(MAIN)); tap.on('exit', () => state.engine.exited(MAIN)); }, null);
}

const refusal = ctx => plainLine(can(ctx.gate, 'refusal') ? safe(() => ctx.gate.refusal(), '') : '');

// An orb starts again on its own chat (restartTerm keeps its session, so launch adds --resume once), or in a new chat
// with its plain-words summary (the model switch's own fresh start) for a Start again after a lost chat, and for one
// whose chat was never saved, which then counts as restarted like any other.
function restartOrb(state, rec, item) {
  const fresh = item.how === 'fresh' || !chatSaved(state.ctx, rec, rec.session);
  if (fresh) rec.session = '';                                        // the shell's own record, as the model part clears it
  const ran = safe(() => state.ctx.restartTerm(rec), false) === true && Boolean(rec.term);
  if (!ran) return { ok: false, error: refusal(state.ctx) };
  const words = fresh ? switcher.plan({ canResume: false, status: statusOf(rec) }).words : '';
  if (words) safe(() => state.ctx.typeWhenReady(rec, words, { enter: true }), null);
  return { ok: true };
}

// The main orb resumes its own chat, or starts a new one when that chat was never saved, so it is told of no lost chat.
function restart(state, t, item) {
  if (!t.main) return restartOrb(state, t.rec, item);
  hearMain(state);
  const hub = state.ctx.hub, chat = can(hub, 'chatId') ? str(safe(() => hub.chatId(), '')) : '';
  const r = safe(() => hub.restartTerm({ fresh: !chatSaved(state.ctx, null, chat) }), null);
  return isObj(r) && r.ok === true ? { ok: true } : { ok: false, error: plainLine(isObj(r) ? r.error : '') };
}

function mainReady(state, since) {
  const ts = safe(() => state.ctx.hub.termState(), null) || {};
  return ts.ready === true && Number(ts.startedAt) >= since;
}

// ---------- what the person sees ----------

// A working orb's own line says it restarts when this turn ends: its model chip's event, with the chip as it is.
function tellWaiting(state, t) {
  const models = state.ctx.orbModels;
  if (t.main || !can(models, 'menu')) return;
  const menu = safe(() => models.menu(t.rec), null);
  if (!isObj(menu) || str(menu.error)) return;
  const shortOf = id => { const i = (Array.isArray(menu.items) ? menu.items : []).find(x => isObj(x) && x.id === id); return i ? str(i.short) || id : id; };
  const pending = str(menu.pending);
  safe(() => state.ctx.send(t.rec, 'model', { id: str(menu.current) || str(t.rec.id), short: shortOf(str(menu.current) || str(t.rec.id)), number: Number(t.rec.number) || 0,
    pending, pendingShort: pending ? shortOf(pending) : '', ...(str(menu.held) ? { held: menu.held, heldSay: str(menu.heldSay) } : {}),
    say: ra.STEP_SAY.turn, tone: 'on' }), null);
}

// One that could not resume is named in Needs you. Start again (its own button, lib/needs.js) starts it again; the main
// orb that started a new chat on its own is only told.
function lineFor(state, t, f) {
  if (t.main && f.why === 'lost') return { kind: 'notice', text: SAY.mainLost, buttons: ['dismiss'], dedupe: `${DEDUPE}${MAIN}`, data: { restartAll: true, main: true } };
  const rec = t.main ? null : recByKey(state, t.key), orb = rec ? str(rec.orbId) : '';
  const lost = f.why === 'lost', detail = lost ? SAY.lostDetail : f.why === 'ended' ? SAY.endedDetail : plainLine(f.error) || SAY.refusedDetail;
  return { kind: 'model', orb, orbName: t.name, text: (lost ? SAY.lostText : SAY.againText)(t.name), detail, buttons: ['start-again', 'no'],
    dedupe: `${DEDUPE}${t.main ? MAIN : orb || t.key}`, data: { restartAll: true, main: t.main === true, orb, key: t.key, how: lost && !t.main ? 'fresh' : 'resume' } };
}

function tellFailed(state, t, f) {
  const line = lineFor(state, t, f), needs = state.ctx.needs;
  const added = can(needs, 'add') ? safe(() => needs.add(line), null) : null;
  if (!isObj(added) || added.ok !== true) safe(() => state.ctx.notice(line.text), null);
}

// The main orb's window hears each step, and a paired device's open Settings looks again (bus settings).
function tellView(state, view) {
  safe(() => state.ctx.send('hub', 'restart', view), null);
  safe(() => state.ctx.bus.emit('settings', { key: KEY, from: '' }), null);
}

// ---------- models.json, read again before a run ----------

const goodModel = m => isObj(m) && MODEL_ID.test(str(m.id)) && MODEL_TEXT.test(str(m.model)) && ['claude', 'local'].includes(m.kind) && str(m.name) !== '';

// The models the file names now: an entry it names again takes the file's words, a new one joins, and one it no longer
// names stays, as an orb may run on it. The shell's own cfg keeps its place, so every reader (lib/launch.js, the main
// orb, the menus) reads the new list: its models list is replaced, never changed in place.
function readModels(state) {
  const cfg = state.ctx.cfg;
  if (!isObj(cfg) || !Array.isArray(cfg.models)) return;
  const file = state.d.modelsFile || path.join(str(state.ctx.ROOT), 'models.json');
  const doc = atomic.readJson(file, null), fresh = isObj(doc) && Array.isArray(doc.models) ? doc.models : null;
  if (!fresh || !fresh.length || !fresh.every(goodModel)) { safe(() => state.ctx.notice(SAY.modelsBad), null); return; }
  const byId = new Map(fresh.map(m => [m.id, m]));
  const merged = [...cfg.models.map(m => (isObj(m) && byId.has(m.id) ? { ...byId.get(m.id) } : m)), ...fresh.filter(m => !cfg.models.some(c => isObj(c) && c.id === m.id)).map(m => ({ ...m }))];
  if (JSON.stringify(merged) !== JSON.stringify(cfg.models)) cfg.models = merged;
}

function runAll(state) {
  if (!state.engine.active()) readModels(state);
  return state.engine.run();
}

// ---------- a paired device's Settings row ----------

function rowNow(state) {
  const p = state.engine.plan(), v = state.engine.view(), going = v.running;
  const recent = v.finished && state.d.now() - state.finishedAt < SHOWN_AFTER_MS;
  const note = going || recent ? clip(v.say, NOTE_MAX) : p.total ? '' : ra.SAY.none;
  return { key: KEY, label: SAY.label, kind: 'button', value: going ? SAY.busy : SAY.button, say: SAY.say, ...(note ? { note } : {}),
    ...(going || !p.total ? { disabled: true } : { confirm: p.say }) };
}

function sectionNow(state) {
  const row = rowNow(state), problem = settingsModel.validateRow(row);
  return { ...SECTION, rows: problem ? [] : [row] };
}

// Its section goes first in Preferences, in what a paired device reads; nothing else in the sections changes.
function withSection(state, got) {
  const add = list => {
    const sections = Array.isArray(list) ? list : [];
    const mine = sectionNow(state), at = sections.findIndex(s => isObj(s) && s.group === SECTION.group);
    return at < 0 ? [...sections, mine] : [...sections.slice(0, at), mine, ...sections.slice(at)];
  };
  return got && typeof got.then === 'function' ? got.then(add) : add(got);
}

async function pressRow(state, value) {
  if (value !== true) throw new Error(SAY.pressTrue);
  const r = runAll(state);
  if (!isObj(r) || r.ok !== true) throw new Error(str(isObj(r) ? r.error : '') || ra.SAY.none);
  return rowNow(state);
}

function wrapSettings(state) {
  const base = state.ctx.settingsApi;
  if (!can(base, 'sections') || !can(base, 'set')) return;
  state.ctx.settingsApi = Object.freeze({ ...base, sections: () => withSection(state, base.sections()),
    set: (key, value, opts) => (key === KEY ? pressRow(state, value) : base.set(key, value, opts)) });
}

// ---------- Needs you: Start again on its own line starts that terminal again, No puts it away ----------

const isMine = line => isObj(line) && isObj(line.data) && line.data.restartAll === true && str(line.dedupe).startsWith(DEDUPE);

function act(state, base, id, button, words) {
  const line = button === START || button === 'no' ? (safe(() => base.list(), []) || []).find(l => isObj(l) && l.id === id) : null;
  if (!isMine(line)) return base.act(id, button, words);
  if (button === START) {
    const key = line.data.main === true ? MAIN : (state.ctx.orbs instanceof Map ? [...state.ctx.orbs.values()].find(r => isObj(r) && r.orbId === line.data.orb) || {} : {}).key;
    const a = state.engine.again(str(key), str(line.data.how));
    if (!a.ok) return { ok: false, why: a.error };
  }
  const r = base.act(id, 'dismiss');                                  // never a model line's own button, which the models part would take
  return isObj(r) && r.ok === true ? { ...r, button, did: button === START ? 'restarting' : '' } : r;
}

function wrapNeeds(state) {
  const base = state.ctx.needs;
  if (!can(base, 'act') || !can(base, 'list') || !can(base, 'add')) return;
  state.ctx.needs = {
    list: () => base.list(), add: line => base.add(line), act: (id, button, words) => act(state, base, id, button, words),
    resolveFor: (orb, ev) => base.resolveFor(orb, ev), on: fn => base.on(fn), get problem() { return base.problem; },
  };
}

// ---------- start ----------

function listen(state) {
  const { bus } = state.ctx, e = state.engine;
  bus.on('orb-ready', rec => { if (isObj(rec)) e.ready(rec.key); });
  bus.on('term-data', (rec, data) => { if (isObj(rec)) e.output(rec.key, data); });
  bus.on('term-exit', rec => { if (isObj(rec)) e.exited(rec.key); });
  bus.on('orb-closed', rec => { if (isObj(rec)) e.closed(rec.key); });
  bus.on('status', () => e.tick());
  bus.on('main-orb', () => e.tick());
}

function openDoors(state) {
  const api = state.api, doors = state.ctx.doors;
  if (!can(doors, 'handle')) return;
  doors.handle('restart.plan', ['hub'], () => api.plan());
  doors.handle('restart.run', ['hub'], () => api.run());
  doors.handle('restart.state', ['hub'], () => api.view());
}

/**
 * Starts the Restart all part. deps (for tests): tickMs (0 starts no timer; tick is then called by hand), now, every
 * and stop for the timer, and modelsFile, the models.json read again before a run.
 * @param {object} ctx the shell context
 * @param {{tickMs?: number, now?: () => number, every?: Function, stop?: Function, modelsFile?: string}} [deps]
 * @returns {{plan: Function, run: Function, view: Function, again: Function, tick: Function}}
 */
function start(ctx, deps = {}) {
  const given = isObj(deps) ? deps : {};
  const d = { now: typeof given.now === 'function' ? given.now : Date.now, every: given.every || ((fn, ms2) => setInterval(fn, ms2)), stop: given.stop || (h => clearInterval(h)),
    modelsFile: str(given.modelsFile) };
  const state = { ctx, d, engine: null, mainHeard: false, finishedAt: 0 };
  state.engine = ra.createRestartAll({
    targets: () => targetsOf(state), admit: (t, item) => admit(state, t, item), restart: (t, item) => restart(state, t, item),
    ready: (t, since) => t.main === true && mainReady(state, since), onFailed: (t, f) => tellFailed(state, t, f), onWaiting: t => tellWaiting(state, t),
    onView: v => { if (v.finished && !state.finishedAt) state.finishedAt = d.now(); if (v.running) state.finishedAt = 0; tellView(state, v); }, now: () => d.now(),
  });
  state.api = Object.freeze({ plan: () => state.engine.plan(), run: () => runAll(state), view: () => state.engine.view(), again: (key, how) => state.engine.again(key, how),
    tick: () => state.engine.tick() });
  ctx.restartAll = state.api;
  openDoors(state);
  wrapSettings(state);
  wrapNeeds(state);
  listen(state);
  const every = given.tickMs === undefined ? TICK_MS : given.tickMs;
  if (every > 0) {
    const timer = d.every(() => state.engine.tick(), every);
    if (timer && typeof timer.unref === 'function') timer.unref();
    ctx.bus.on('quit', () => d.stop(timer));
  }
  return state.api;
}

module.exports = { start, KEY, SAY };
