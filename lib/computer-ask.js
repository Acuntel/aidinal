'use strict';
// Computer use's Approve: a send or a spend waits until the person answers, on the computer or on the phone. It is one
// ask in ctx.asks (lib/asks.js, the store the phone shows and answers), and on the computer one line in Needs you (kind
// approval, Approve and Deny) under the same id, which the main orb's page presses through ctx.needs.act, wrapped here
// where it stands. A press on that line answers the shared ask as the computer (ctx.asks.answer(id, ..., 'computer'));
// an answer from the phone takes the line away. So a decision made in one place resolves it and clears it everywhere.
// Deny, a dismiss, or the line leaving any other way is a no; Stop and the end of the wait take the line and the ask
// away. Without ctx.asks (or an ask it refuses) the line alone asks, on the computer only. Nothing is sent until Approve.
const crypto = require('crypto');

const WAIT_MS = 840 * 1000;           // as long as the guard's own Approve window waits
const DEFAULT_TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: t => clearTimeout(t) });
// What the shared ask's own end means for the action: a decision, its time, or taken away (Stop or a close).
const FROM_SHARED = Object.freeze({ approve: 'approve', deny: 'deny', timeout: 'timeout', withdrawn: 'stopped' });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const usable = n => isObj(n) && ['list', 'add', 'act'].every(k => typeof n[k] === 'function');
const sharedOk = s => isObj(s) && ['raise', 'answer', 'withdraw'].every(k => typeof s[k] === 'function');

/**
 * The ask id a Needs you line holds, or '' for a line that is not computer use's Approve.
 * @param {object} line
 * @returns {string}
 */
function askIdOf(line) {
  if (!isObj(line) || line.kind !== 'approval' || !isObj(line.data) || !isObj(line.data.computer)) return '';
  return typeof line.data.computer.ask === 'string' ? line.data.computer.ask : '';
}

/**
 * The Approves for one start of Covort.
 * @param {{needs: object|null, store?: object|null, waitMs?: number, newId?: () => string,
 *   timers?: {set: Function, clear: Function}, onChange?: (keys: Set<string>) => void}} deps store is ctx.asks (lib/asks.js
 *   createAsks); onChange hears the keys of the orbs with an Approve waiting, each time that changes
 * @returns {{ask: Function, pending: () => number, waiting: () => Set<string>, cancel: (key: string) => void, attach: () => void,
 *   sweep: () => void, close: () => void}}
 */
function createAsks({ needs, store = null, waitMs = WAIT_MS, newId = () => crypto.randomBytes(6).toString('hex'), timers = DEFAULT_TIMERS, onChange = null }) {
  const shared = sharedOk(store) ? store : null;
  let pending = new Map();                 // ask id -> {key, lineId, resolve, timer, off, shared}
  let decided = new Map();                 // ask id -> the button being pressed on its line right now
  let attached = false;
  const waiting = () => new Set([...pending.values()].map(p => p.key));
  const told = () => { if (typeof onChange === 'function') { try { onChange(waiting()); } catch { /* a listener's problem stays its own */ } } };

  function finish(id, outcome, { takeLine = false } = {}) {
    const p = pending.get(id);
    if (!p) return;
    pending = new Map([...pending].filter(([k]) => k !== id));
    told();
    timers.clear(p.timer);
    p.off();
    if (p.shared) { try { shared.withdraw(id); } catch { /* the next sweep takes it */ } }
    if (takeLine && usable(needs) && needs.list().some(l => l.id === p.lineId)) {
      try { needs.act(p.lineId, 'dismiss'); } catch { /* the line is left for the person to put away */ }
    }
    p.resolve(outcome);
  }

  const outcomeOf = button => (button === 'approve' ? 'approve' : 'deny');

  function settleFromList(list) {
    const ids = new Set(list.map(l => l.id));
    for (const [id, p] of pending) if (!ids.has(p.lineId)) finish(id, outcomeOf(decided.get(id)));
  }

  function afterPress(id, button, r) {
    decided = new Map([...decided].filter(([k]) => k !== id));
    if (isObj(r) && r.ok === true) finish(id, outcomeOf(button));
    return r;
  }

  // The shared ask answered as the computer: {ok: true}, the store's refusal (the phone already answered), or {ok: true}
  // when the answer could not be written, since the press decides here anyway and its end withdraws the phone's copy.
  function tellShared(id, button) {
    try {
      const told = shared.answer(id, outcomeOf(button), 'computer');
      return isObj(told) && told.ok === true ? told : { ok: false, why: isObj(told) && told.why ? told.why : 'That ask is no longer waiting.' };
    } catch { return { ok: true }; }
  }

  // A press on the computer answers the shared ask first. When the phone already answered, the press is refused with
  // the store's sentence and the phone's answer resolves it at the next look.
  function press(base, id, lineId, button, words) {
    if (pending.get(id).shared) {
      const told = tellShared(id, button);
      if (!told.ok) return told;
    }
    decided = new Map([...decided, [id, button]]);
    let r;
    try { r = base(lineId, button, words); } catch (e) { decided = new Map([...decided].filter(([k]) => k !== id)); throw e; }
    return r && typeof r.then === 'function' ? r.then(x => afterPress(id, button, x)) : afterPress(id, button, r);
  }

  function attach() {
    if (attached || !usable(needs)) return;
    attached = true;
    const base = needs.act;
    needs.act = (lineId, button, words) => {
      const id = askIdOf(needs.list().find(l => l.id === lineId));
      return id && pending.has(id) ? press(base, id, lineId, button, words) : base(lineId, button, words);
    };
    if (typeof needs.on === 'function') needs.on(list => settleFromList(Array.isArray(list) ? list : []));
  }

  // The shared ask for the phone, or null when there is no store or it refused the ask (the computer still asks).
  function raiseShared(fields) {
    if (!shared || !isObj(fields)) return null;
    try { const r = shared.raise(fields); return isObj(r) && typeof r.id === 'string' && r.id ? r : null; } catch { return null; }
  }

  function showLine(build, id, raised) {
    let added;
    try { added = needs.add(build(id)); } catch { added = null; }
    if (isObj(added) && added.ok === true && isObj(added.line)) return added.line;
    if (raised) { try { shared.withdraw(id); } catch { /* the next sweep takes it */ } }
    return null;
  }

  /**
   * Shows one Approve, on the computer and the phone, and waits for its answer.
   * @param {(id: string) => object} build gives the Needs you line for the ask's id
   * @param {{key: string, signal: AbortSignal, shared?: object}} spec key is the orb that asks; shared is the ask's
   *   fields for ctx.asks (lib/computer-rules.js sharedAsk)
   * @returns {Promise<'approve'|'deny'|'timeout'|'stopped'|'unavailable'>}
   */
  function ask(build, { key, signal, shared: fields }) {
    if (signal && signal.aborted) return Promise.resolve('stopped');
    if (!usable(needs)) return Promise.resolve('unavailable');
    attach();
    const raised = raiseShared(fields);
    const id = raised ? raised.id : newId();
    const line = showLine(build, id, raised);
    if (!line) return Promise.resolve('unavailable');
    return new Promise(resolve => {
      const onAbort = () => finish(id, 'stopped', { takeLine: true });
      const off = () => { if (signal) signal.removeEventListener('abort', onAbort); };
      const timer = timers.set(() => finish(id, 'timeout', { takeLine: true }), waitMs);
      pending = new Map([...pending, [id, { key: String(key || ''), lineId: line.id, resolve, timer, off, shared: Boolean(raised) }]]);
      told();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (raised) raised.decided.then(got => finish(id, FROM_SHARED[got] || 'deny', { takeLine: true }), () => finish(id, 'deny', { takeLine: true }));
    });
  }

  return {
    ask,
    pending: () => pending.size,
    waiting,
    cancel: key => { for (const [id, p] of pending) if (p.key === key) finish(id, 'stopped', { takeLine: true }); },
    attach,
    // Approve lines an earlier start left wait for nothing now (their shared asks went with that start's process).
    sweep() {
      if (!usable(needs)) return;
      for (const l of needs.list()) if (askIdOf(l) && !pending.has(askIdOf(l))) { try { needs.act(l.id, 'dismiss'); } catch { /* left as it is */ } }
    },
    close: () => { for (const id of [...pending.keys()]) finish(id, 'stopped', { takeLine: true }); },
  };
}

module.exports = { createAsks, askIdOf, WAIT_MS };
