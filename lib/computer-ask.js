'use strict';
// Computer use's Approve: a send or a spend waits as a line in Needs you (kind approval, Approve and Deny) until the
// person answers. Approve resolves it wherever it is pressed: the main orb's page, or the phone, both of which press
// through ctx.needs.act, which this wraps where it stands. Deny, a dismiss, or the line leaving any other way is a no;
// Stop and the end of the wait take the line away. A decision made in one place clears the line everywhere, since
// there is only the one line. Nothing is sent until Approve.
const crypto = require('crypto');

const WAIT_MS = 840 * 1000;           // as long as the guard's own Approve window waits
const DEFAULT_TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: t => clearTimeout(t) });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const usable = n => isObj(n) && ['list', 'add', 'act'].every(k => typeof n[k] === 'function');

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
 * @param {{needs: object|null, waitMs?: number, newId?: () => string, timers?: {set: Function, clear: Function}}} deps
 * @returns {{ask: Function, pending: () => number, cancel: (key: string) => void, attach: () => void, sweep: () => void, close: () => void}}
 */
function createAsks({ needs, waitMs = WAIT_MS, newId = () => crypto.randomBytes(6).toString('hex'), timers = DEFAULT_TIMERS }) {
  let pending = new Map();                 // ask id -> {key, lineId, resolve, timer, off}
  let decided = new Map();                 // ask id -> the button being pressed on its line right now
  let attached = false;

  function finish(id, outcome, { takeLine = false } = {}) {
    const p = pending.get(id);
    if (!p) return;
    pending = new Map([...pending].filter(([k]) => k !== id));
    timers.clear(p.timer);
    p.off();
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

  function attach() {
    if (attached || !usable(needs)) return;
    attached = true;
    const base = needs.act;
    needs.act = (lineId, button, words) => {
      const line = needs.list().find(l => l.id === lineId);
      const id = askIdOf(line);
      if (!id || !pending.has(id)) return base(lineId, button, words);
      decided = new Map([...decided, [id, button]]);
      let r;
      try { r = base(lineId, button, words); } catch (e) { decided = new Map([...decided].filter(([k]) => k !== id)); throw e; }
      return r && typeof r.then === 'function' ? r.then(x => afterPress(id, button, x)) : afterPress(id, button, r);
    };
    if (typeof needs.on === 'function') needs.on(list => settleFromList(Array.isArray(list) ? list : []));
  }

  /**
   * Shows one Approve and waits for its answer.
   * @param {(id: string) => object} build gives the Needs you line for the ask's id
   * @param {{key: string, signal: AbortSignal}} spec key is the orb that asks
   * @returns {Promise<'approve'|'deny'|'timeout'|'stopped'|'unavailable'>}
   */
  function ask(build, { key, signal }) {
    if (signal && signal.aborted) return Promise.resolve('stopped');
    if (!usable(needs)) return Promise.resolve('unavailable');
    attach();
    const id = newId();
    let added;
    try { added = needs.add(build(id)); } catch { added = null; }
    if (!isObj(added) || added.ok !== true || !isObj(added.line)) return Promise.resolve('unavailable');
    return new Promise(resolve => {
      const onAbort = () => finish(id, 'stopped', { takeLine: true });
      const off = () => { if (signal) signal.removeEventListener('abort', onAbort); };
      const timer = timers.set(() => finish(id, 'timeout', { takeLine: true }), waitMs);
      pending = new Map([...pending, [id, { key: String(key || ''), lineId: added.line.id, resolve, timer, off }]]);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  return {
    ask,
    pending: () => pending.size,
    cancel: key => { for (const [id, p] of pending) if (p.key === key) finish(id, 'stopped', { takeLine: true }); },
    attach,
    // Approve lines an earlier start left wait for nothing now.
    sweep() {
      if (!usable(needs)) return;
      for (const l of needs.list()) if (askIdOf(l) && !pending.has(askIdOf(l))) { try { needs.act(l.id, 'dismiss'); } catch { /* left as it is */ } }
    },
    close: () => { for (const id of [...pending.keys()]) finish(id, 'stopped', { takeLine: true }); },
  };
}

module.exports = { createAsks, askIdOf, WAIT_MS };
