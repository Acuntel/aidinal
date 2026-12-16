'use strict';
// The main orb's model, switched from the chip beside "Main orb" in its head row (MS, 2026-12-16), as an open orb's is
// (parts/77-model.js, with the rules of lib/model-switch.js). The main orb runs Claude models only. When its account
// has the new model, /model and the model go into its running Claude Code through its own typing path (lib/main-term.js:
// one paste, then Enter, never while it waits for a key), and the switch is held while it works or waits for a key, a
// picker or a sign-in; its meter or Claude Code's "Set model to" confirms it, and with neither in 15 s the chip goes
// back. Otherwise it moves to the next account that has the model and starts again with --resume of its chat (a lost
// conversation is main-term's to start fresh). Its model is kept in model.json in its folder, so it starts on it next
// time; a /model the person types in its terminal is followed. hub.js gives it the session, its account and its page.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const ms = require('./model-switch');
const pick = require('./model-pick');

const FILE = 'model.json';
const METER = 'meter.json';
const VERSION = 1;
const POLL_MS = 500;                    // a switch on its way is looked at this often
const READY_WAIT_MS = 60000;            // a restart's chip stops showing it on its way after this
const OUT_KEEP = 4000;
const HOLDS_KEYS = new Set(['keys', 'picker', 'auth']);

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

/**
 * The main orb's model.
 * @param {{dir: string, models: () => object[], fallback: string, session: () => object, facts?: () => object,
 *   usage?: () => object|null, account?: {current: () => object|null, next: (id: string) => object|null, use: (id: string) => boolean},
 *   send?: (name: string, payload: object) => void, changed?: () => void, onProblem?: (line: string) => void}} o dir is the
 *   main orb's folder; session gives lib/main-session.js's own, start and restart included; account is hub.js's
 * @returns {{id: () => string, model: () => object, view: () => object, menu: () => object, pick: (p: *) => object,
 *   look: () => void, stop: () => void}}
 */
function createMainModel(o) {
  if (!isObj(o) || !path.isAbsolute(str(o.dir)) || typeof o.models !== 'function' || typeof o.session !== 'function') {
    throw new Error('The main orb\'s model needs its folder, the models and its session.');
  }
  const fn = (f, fallback) => (typeof f === 'function' ? f : fallback);
  const tellPage = fn(o.send, () => {}), changed = fn(o.changed, () => {}), problem = fn(o.onProblem, () => {});
  const acc = isObj(o.account) ? o.account : {};
  const models = () => { const m = safe(o.models, []); return Array.isArray(m) ? m : []; };
  const session = () => o.session();
  const claude = id => { const m = ms.modelOf(models(), id); return m && m.kind === 'claude' ? m : null; };
  const fallback = () => claude(o.fallback) || models().find(m => isObj(m) && m.kind === 'claude') || { id: str(o.fallback), name: str(o.fallback), model: '', kind: 'claude' };
  let current = loadId(), entry = null, timer = null, out = '', heard = false;

  function loadId() {
    const kept = atomic.readJson(path.join(o.dir, FILE), null);
    const m = isObj(kept) && kept.v === VERSION ? claude(kept.id) : null;
    return (m || fallback()).id;
  }
  function save(id) {
    current = id;
    try { fs.mkdirSync(o.dir, { recursive: true }); atomic.writeJsonAtomic(path.join(o.dir, FILE), { v: VERSION, id }); } catch (e) {
      problem(`Covort could not keep the main orb's model (${why(e)}), so it starts on its default next time.`);
    }
  }
  const model = () => claude(current) || fallback();
  const nameOf = id => ms.shortOf(ms.modelOf(models(), id)) || str(id);
  const view = () => { const pending = entry ? entry.to : ''; return { id: current, short: nameOf(current), pending, pendingShort: pending ? nameOf(pending) : '' }; };
  const tell = (extra = {}) => { safe(() => tellPage('model', { ...view(), ...extra }), null); safe(changed, null); };
  const term = () => safe(() => session().termState(), {}) || {};
  const facts = () => safe(() => session().facts(), {}) || {};
  const readMeter = () => atomic.readJson(path.join(o.dir, METER), null);
  const now = () => Date.now();

  // ---------- which account has which model ----------
  const has = m => ms.accountHas({ usage: safe(() => fn(o.usage, () => null)(), null), account: safe(() => acc.current(), null), model: m, models: models(), now: now() });
  const nextFor = m => (typeof acc.next === 'function' ? safe(() => acc.next(m.id), null) : null);
  function planFor(m) {
    if (has(m)) return { how: ms.routeOf(model(), m, true), account: '' };
    const next = nextFor(m);
    return next && str(next.id) ? { how: 'restart', account: next.id } : { error: ms.SAY.noAccount(ms.shortOf(m)) };
  }
  function menu() {
    const offer = m => (has(m) || nextFor(m) ? '' : ms.SAY.noneLeft(ms.shortOf(m)));
    const all = ms.menuOf({ models: models(), current, pending: entry ? entry.to : '', facts: safe(() => fn(o.facts, () => ({}))(), {}), offer });
    return { ...all, items: all.items.map(i => (i.kind === 'claude' ? i : { ...i, on: false, say: ms.SAY.mainLocal })) };
  }

  // ---------- a switch: held, typed, or a restart, then confirmed ----------
  const schedule = () => { if (!timer && entry) timer = setTimeout(() => { timer = null; look(); schedule(); }, POLL_MS); };
  const holdNow = () => { const f = facts(); return ms.holdOf({ status: { state: f.busy ? 'working' : 'idle', waiting: HOLDS_KEYS.has(f.waiting) ? 'keys' : null }, ready: term().ready === true }); };
  function end(extra) { entry = null; tell(extra); }
  // Claude Code's own words, heard through the terminal's tap, which is asked for once.
  function hear() {
    if (heard) return;
    const tap = safe(() => session().tap(), null);
    if (!tap) return;
    heard = Boolean(safe(() => tap.on('data', onData), null));
  }
  function onData(d) {
    if (!entry || entry.step !== 'typed') return;
    out = (out + str(d)).slice(-OUT_KEEP);
    const said = ms.saidModel(out, models());
    if (said && said.id === entry.to) confirm();
  }
  function typeNow(e, announce) {
    const n = nameOf(e.to), r = safe(() => session().own(ms.slashOf(claude(e.to))), null);
    if (!r || r.ok !== true) { end(); return { ok: false, error: ms.SAY.missed(n) }; }
    hear();
    out = '';
    entry = { ...e, step: 'typed', at: now() };
    tell(announce ? { say: ms.SAY.typed(n), tone: 'on' } : {});
    schedule();
    return { ok: true, did: 'typed', say: ms.SAY.typed(n) };
  }
  function restartNow(e, announce) {
    const n = nameOf(e.to);
    if (e.account && typeof acc.use === 'function') safe(() => acc.use(e.account), false);
    save(e.to);
    entry = { ...e, step: 'restart', at: now() };
    const r = safe(() => session().restart(), null);
    if (!r || r.ok !== true) { end(); return { ok: false, error: ms.SAY.refused(n) }; }
    tell(announce ? { say: ms.SAY.restarted(n), tone: 'on' } : {});
    schedule();
    return { ok: true, did: 'restarted', say: ms.SAY.restarted(n) };
  }
  function go(e, announce) {
    const hold = holdNow();
    if (!hold) return e.how === 'type' ? typeNow(e, announce) : restartNow(e, announce);
    entry = { ...e, step: 'held', hold };
    tell();
    schedule();
    return { ok: true, did: 'held', say: ms.heldSay(hold, nameOf(e.to)) };
  }
  function setNext(m, plan) {
    if (plan.account && typeof acc.use === 'function') safe(() => acc.use(plan.account), false);
    entry = null;
    save(m.id);
    tell();
    return { ok: true, did: 'set', say: ms.SAY.set(ms.shortOf(m)) };
  }
  function confirm() { const to = entry.to; entry = null; if (to !== current) save(to); tell({ say: ms.SAY.done(nameOf(to)), tone: 'on' }); }

  /** The hub.switchModel door: {model}, a Claude model this computer knows. */
  function choose(payload) {
    const m = ms.modelOf(models(), isObj(payload) ? payload.model : undefined);
    if (!m) return { ok: false, error: ms.SAY.unknown };
    if (m.kind !== 'claude') return { ok: false, error: ms.SAY.mainLocal };
    if (m.id === current) { const had = Boolean(entry); if (had) end(); return { ok: true, did: 'same', say: (had ? ms.SAY.kept : ms.SAY.same)(nameOf(current)) }; }
    if (entry && entry.to === m.id && entry.step !== 'held') return { ok: true, did: entry.step === 'typed' ? 'typed' : 'restarted', say: (entry.step === 'typed' ? ms.SAY.typed : ms.SAY.restarted)(m.name) };
    const s = pick.status(m, safe(() => fn(o.facts, () => ({}))(), {}));
    if (!s.connected) return { ok: false, error: s.why };
    const plan = planFor(m);
    if (plan.error) return { ok: false, error: plan.error };
    if (term().running !== true) return setNext(m, plan);
    return go({ to: m.id, how: plan.how, account: plan.account }, false);
  }

  // A /model the person typed: its meter names a Claude model Covort knows, written since this start.
  function follow() {
    const t = term();
    if (t.running !== true) return;
    const m = ms.fromMeter(readMeter(), models(), Number(t.startedAt) || 0);
    if (!m || m.kind !== 'claude' || m.id === current) return;
    save(m.id);
    tell({ say: ms.SAY.done(ms.shortOf(m)), tone: 'on' });
  }

  /** Looks again: a held switch let go, one on its way confirmed or given up, or a /model the person typed followed. */
  function look() {
    if (!entry) { follow(); return; }
    if (entry.step === 'held') {
      if (term().running !== true) { setNext(claude(entry.to), entry); return; }
      if (!holdNow()) go(entry, true);
      return;
    }
    if (entry.step === 'typed') {
      const m = ms.fromMeter(readMeter(), models(), entry.at);
      if (m && m.id === entry.to) confirm();
      else if (now() - entry.at >= ms.CONFIRM_MS) end({ say: ms.SAY.missed(nameOf(entry.to)), tone: 'bad' });
      return;
    }
    const t = term();
    if (t.ready === true && Number(t.startedAt) >= entry.at) confirm();
    else if (now() - entry.at >= READY_WAIT_MS) end();
  }

  return {
    id: () => current, model, view, menu, pick: choose, look,
    stop: () => { if (timer) clearTimeout(timer); timer = null; },
  };
}

module.exports = { createMainModel, FILE };
