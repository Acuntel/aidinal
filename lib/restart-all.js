'use strict';
// Restart all terminals (PXR, Sam 2026-12-24): every own orb's Claude Code and the main orb's start again, each with
// --resume of its own chat, so a Claude Code update or a new model in models.json takes effect everywhere. This is the
// run's plan and its steps, with no ctx: the part (parts/78-restart.js) gives it the terminals and the ways to admit
// and restart one, and tells it what each terminal did. Idle and waiting terminals go at once, one after another: the
// next goes once the last one's chat is back, or SPACING_MS after it started, and each only when the memory gate admits
// it, oldest first, so a terminal the gate holds keeps the ones behind it waiting. A terminal in the middle of a turn
// waits for that turn to end. One that could not resume is named once, so the person can start it again. A teammate's
// orb is never a terminal here: the part gives only this computer's own. The words are plain full sentences.
const { resumeFailed } = require('./account-switch');

const SPACING_MS = 10000;               // the next restart waits at most this long for the last one's chat to come back
const READY_WAIT_MS = 60000;            // a restart whose chat is not back by then counts: its Claude Code runs, asking something
const OUT_KEEP = 4000;                  // characters of a restarting terminal's output kept, to read a lost chat in
const WAITS = new Set(['queued', 'turn', 'memory']);
const OPEN = new Set([...WAITS, 'restarting']);

const SAY = Object.freeze({
  none: 'No terminal of yours is running, so there is nothing to restart.',
  already: 'The terminals are already restarting.',
  gone: 'That terminal is no longer open.',
  runsAgain: 'It is running again already.',
  confirm: n => (n === 1 ? 'Restart 1 terminal? It resumes where it was.' : `Restart all ${n} terminals? Each one resumes where it was.`),
  working: w => (w === 1 ? '1 is working and restarts when its turn ends.' : `${w} are working and restart when their turn ends.`),
  progress: (done, total) => `Restarted ${done} of ${total}.`,
  waitsTurn: name => `${name} restarts when this turn ends.`,
  waitsPrompt: name => `${name} restarts once the words in its prompt are sent or cleared.`,
  inNeeds: names => `${joinNames(names)} ${names.length === 1 ? 'is' : 'are'} in Needs you.`,
});
// What each terminal's own line says, by its step; a failure by why it failed.
const STEP_SAY = Object.freeze({
  queued: 'Restarts in a moment.', turn: 'Restarts when this turn ends.', memory: 'Restarts once there is free memory.',
  restarting: 'Restarting.', done: 'Restarted.', prompt: 'Restarts once the words in its prompt are sent or cleared.',
});
const FAIL_SAY = Object.freeze({
  lost: 'Could not resume its chat.', lostMain: 'Could not resume its chat, so it started a new one.',
  refused: 'Could not start again.', ended: 'Its Claude Code ended before its chat came back.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
const fnOr = (f, fallback) => (typeof f === 'function' ? f : fallback);

/**
 * Names joined as a sentence reads them: "A", "A and B", "A, B and C".
 * @param {string[]} names
 * @returns {string}
 */
function joinNames(names) {
  const list = (Array.isArray(names) ? names : []).map(str).filter(Boolean);
  return list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

const sayOf = i => {
  if (i.step === 'failed') return i.failure === 'lost' && i.main ? FAIL_SAY.lostMain : FAIL_SAY[i.failure] || FAIL_SAY.refused;
  if (i.step === 'memory' && i.error) return i.error;
  if (i.step === 'turn' && i.hold === 'prompt') return STEP_SAY.prompt;
  return STEP_SAY[i.step] || '';
};
const HEX = /^#[0-9a-f]{6}$/i;
const colorOf = t => (HEX.test(str(t.color)) ? t.color.toLowerCase() : '');
const itemFor = (t, extra = {}) => ({ key: t.key, name: t.name, main: t.main === true, color: colorOf(t), step: 'queued', at: 0, out: '', lost: false, failure: '', error: '', again: false, how: 'resume', hold: '', askedAt: 0, ...extra });
// What holds a terminal before its restart: its own turn, else words waiting unsent in its prompt, which a restart would lose.
const holdOf = t => (t.midTurn === true ? 'turn' : t.unsent === true ? 'prompt' : '');

/**
 * The run's engine.
 * @param {{targets: () => Array<{key: string, name: string, main?: boolean, color?: string, running: boolean, midTurn: boolean, unsent?: boolean}>,
 *   admit: (t: object, item: object) => ({ok: boolean, say?: string}), restart: (t: object, item: object) => ({ok: boolean, error?: string}),
 *   ready?: (t: object, since: number) => boolean, onFailed?: (t: object, f: {why: string, error: string}) => void,
 *   onWaiting?: (t: object) => void, onView?: (view: object) => void, now?: () => number}} o targets are the terminals now
 *   (this computer's own orbs and the main orb); ready is asked for a terminal whose chat no event tells (the main orb's);
 *   restart gets the item, whose how is 'fresh' for a Start again after a lost chat, and admit its askedAt, when it first
 *   asked the gate
 * @returns {{plan: Function, run: Function, again: Function, view: Function, tick: Function, ready: Function,
 *   output: Function, lostChat: Function, exited: Function, closed: Function, active: () => boolean}}
 */
function createRestartAll(o) {
  if (!isObj(o) || ![o.targets, o.admit, o.restart].every(f => typeof f === 'function')) {
    throw new Error('Restart all needs the terminals, a way to admit one and a way to restart one.');
  }
  const now = fnOr(o.now, Date.now), readyNow = fnOr(o.ready, () => false);
  const tellFailed = fnOr(o.onFailed, () => {}), tellWaiting = fnOr(o.onWaiting, () => {}), tellView = fnOr(o.onView, () => {});
  let run = null, seq = 0, lastSig = '', ticking = false, tickAgain = false;

  const targetsNow = () => { const l = safe(o.targets, []); return Array.isArray(l) ? l.filter(t => isObj(t) && str(t.key) && str(t.name)) : []; };
  const active = () => Boolean(run) && !run.finished;
  const itemOf = key => (run ? run.items.find(i => i.key === key) || null : null);
  const put = (key, fields) => { run = { ...run, items: run.items.map(i => (i.key === key ? { ...i, ...fields } : i)) }; };
  const busy = () => run.items.some(i => i.step === 'restarting' && now() - i.at < SPACING_MS);

  /** The terminals running now, how many are mid-turn, and the confirm that names both. */
  function plan() {
    const running = targetsNow().filter(t => t.running === true);
    const working = running.filter(t => t.midTurn === true).length, total = running.length;
    const say = total ? [SAY.confirm(total), working ? SAY.working(working) : ''].filter(Boolean).join(' ') : SAY.none;
    return { total, working, say, items: running.map(t => ({ key: t.key, name: t.name, main: t.main === true, color: colorOf(t), working: t.midTurn === true })) };
  }

  function fail(i, why, error) {
    put(i.key, { step: 'failed', failure: why, error: str(error) });
    safe(() => tellFailed({ key: i.key, name: i.name, main: i.main }, { why, error: str(error) }), null);
  }
  function toTurn(i, t, hold) {
    put(i.key, { step: 'turn', hold });
    safe(() => tellWaiting(t), null);
  }

  // One item looked at again: gone when its terminal went (a Start again needs only its orb open), in a turn when one
  // began, back in line when its turn ended, and for a restart, its chat back (asked for the main orb) or its wait over.
  function settle(i, t) {
    if (WAITS.has(i.step) && (!t || (!i.again && t.running !== true))) { put(i.key, { step: 'gone' }); return; }
    const hold = i.again ? '' : holdOf(t);
    if (i.step === 'queued' && hold) { toTurn(i, t, hold); return; }
    if (i.step === 'turn' && hold !== i.hold) { if (hold) put(i.key, { hold }); else put(i.key, { step: 'queued', hold: '' }); return; }
    if (i.step !== 'restarting') return;
    if (t && safe(() => readyNow(t, i.at), false) === true) { back(i); return; }
    if (now() - i.at >= READY_WAIT_MS) put(i.key, { step: 'done', slow: true });
  }

  // The first in line that may go now goes; one the memory gate holds keeps every one behind it waiting.
  function goNext(live) {
    if (busy()) return;
    for (const i of run.items.filter(x => x.step === 'queued' || x.step === 'memory')) {
      const t = live.get(i.key);
      if (!t) continue;
      const hold = i.again ? '' : holdOf(t);
      if (hold) { toTurn(i, t, hold); continue; }
      const asked = i.askedAt || now();
      const gate = safe(() => o.admit(t, { ...i, askedAt: asked }), { ok: true });
      if (isObj(gate) && gate.ok === false) { put(i.key, { step: 'memory', error: str(gate.say), askedAt: asked }); return; }
      const at = now();
      const r = safe(() => o.restart(t, i), { ok: false, error: '' });
      if (isObj(r) && r.ok === true) { put(i.key, { step: 'restarting', at, out: '', lost: false }); return; }
      fail(i, 'refused', isObj(r) ? r.error : '');
    }
  }

  function view() {
    if (!run) return { id: 0, running: false, finished: false, total: 0, done: 0, failed: 0, waiting: 0, items: [], say: '' };
    const counted = run.items.filter(i => i.step !== 'gone');
    const done = counted.filter(i => i.step === 'done').length, turns = counted.filter(i => i.step === 'turn'), failed = counted.filter(i => i.step === 'failed');
    const say = [SAY.progress(done, counted.length), ...turns.map(i => (i.hold === 'prompt' ? SAY.waitsPrompt : SAY.waitsTurn)(i.name)), failed.length ? SAY.inNeeds(failed.map(i => i.name)) : ''].filter(Boolean).join(' ');
    return { id: run.id, running: !run.finished, finished: run.finished, total: counted.length, done, failed: failed.length, waiting: turns.length,
      items: counted.map(i => ({ key: i.key, name: i.name, main: i.main, color: i.color, step: i.step, say: sayOf(i) })), say };
  }
  function publish() {
    const v = view(), sig = JSON.stringify(v);
    if (sig === lastSig) return;
    lastSig = sig;
    safe(() => tellView(v), null);
  }

  /**
   * One look: every terminal settled, the next one gone if it may, and the run finished once nothing waits. A look asked
   * for during one (a restart's own events reach the bus at once) runs after it, never inside it.
   */
  function tick() {
    if (ticking) { tickAgain = true; return; }
    ticking = true;
    try { look(); } finally { ticking = false; }
    if (tickAgain) { tickAgain = false; tick(); }
  }
  function look() {
    if (!active()) return;
    const live = new Map(targetsNow().map(t => [t.key, t]));
    run.items.forEach(i => { const cur = itemOf(i.key); if (cur) settle(cur, live.get(i.key)); });
    goNext(live);
    if (!run.items.some(i => OPEN.has(i.step))) run = { ...run, finished: true, endAt: now() };
    publish();
  }

  /** Starts a run over every terminal running now, unless one is going. */
  function start() {
    if (active()) return { ok: true, already: true, say: SAY.already, view: view() };
    const p = plan();
    if (!p.total) return { ok: false, error: SAY.none };
    seq += 1;
    run = { id: seq, at: now(), finished: false, items: p.items.map(t => itemFor(t)) };
    tick();
    return { ok: true, view: view() };
  }

  /** Start again: one terminal back in line, in the run going or a run of its own; how 'fresh' after a lost chat. */
  function again(key, how) {
    const t = targetsNow().find(x => x.key === key);
    if (!t) return { ok: false, error: SAY.gone };
    if (t.running === true) return { ok: true, say: SAY.runsAgain };
    if (!active()) { seq += 1; run = { id: seq, at: now(), finished: false, items: [] }; }
    run = { ...run, items: [...run.items.filter(i => i.key !== key), itemFor(t, { again: true, how: how === 'fresh' ? 'fresh' : 'resume' })] };
    tick();
    return { ok: true, view: view() };
  }

  const restarting = key => { const i = itemOf(key); return active() && i && i.step === 'restarting' ? i : null; };
  // Its chat is back. Only the main orb, which starts a new chat by itself when its own is gone, is told of a lost chat
  // here; an orb's history may mention one, and its Claude Code ends when its chat is truly gone (exited).
  function back(i) { if (i.lost && i.main) fail(i, 'lost', ''); else put(i.key, { step: 'done' }); }
  return {
    plan, run: start, again, view, tick, active,
    /** A terminal's chat came back after its restart (an orb's orb-ready). */
    ready(key) { const i = restarting(key); if (!i) return; back(i); tick(); },
    /** Output from a restarting terminal, read for Claude Code's own words that the chat was not found. */
    output(key, text) { const i = restarting(key); if (!i) return; const out = (i.out + str(text)).slice(-OUT_KEEP); put(key, { out, lost: i.lost || resumeFailed(out) }); },
    /** The main orb started a second time after its restart: its chat was gone, and it began a new one by itself. */
    lostChat(key) { const i = restarting(key); if (i) put(key, { lost: true }); },
    /** A restarting terminal's Claude Code ended before its chat came back. */
    exited(key) { const i = restarting(key); if (!i) return; fail(i, i.lost ? 'lost' : 'ended', ''); tick(); },
    /** An orb closed during the run leaves it. */
    closed(key) { const i = itemOf(key); if (!active() || !i || !OPEN.has(i.step)) return; put(key, { step: 'gone' }); tick(); },
  };
}

module.exports = { createRestartAll, joinNames, SAY, STEP_SAY, FAIL_SAY, SPACING_MS, READY_WAIT_MS };
