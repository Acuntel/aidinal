'use strict';
// A helper's Stop and the whole orb's (spec "Sub-agents and shells on the map"): the rules the viewer window
// (parts/36-viewer.js) and the remote (lib/remote-helper-routes.js, through ctx.sats) both follow, so a Stop pressed on
// a phone does exactly what the viewer's does. A helper is stopped through its orb's own Claude Code (lib/stop-plan.js):
// a queued TaskStop message, or Esc with its sentence, or why it cannot and what can be stopped instead. Nothing is typed
// while the orb waits on a menu or a picker, since the keys would answer it, or while words wait unsent in its prompt,
// since a message's Enter would send them too and an Esc could go to them (lib/stop-now.js). Stopping the whole orb asks
// first, then ends Claude Code's whole process tree (taskkill /T) and offers to resume. listOf gives each helper as the
// remote lists it, with Stop's own words before it is pressed; createSats makes ctx.sats from the viewer part's own
// lookups. The rules are functions of {ctx, rec, status, sat, unsent, killTree}: ctx the shell context (typeWhenReady,
// stopTerm, restartTerm), rec an orb's record, status its status.json, sat one of its helpers, unsent whether words wait
// unsent in its prompt, killTree what ends a process tree.
const path = require('path');
const { spawn } = require('child_process');
const stopPlan = require('./stop-plan.js');
const stopNow = require('./stop-now.js');
const satModel = require('./satellite-model.js');
const paths = require('./paths.js');

const KILL_WAIT_MS = 10000;
const ESC = '\x1b';
const SAY = Object.freeze({
  gone: 'That helper is no longer on the map.',
  orbClosed: 'Its orb has closed, so there is nothing more to show.',
  noOutput: 'This helper has not written anything to show yet.',
  asked: 'The orb was asked to stop it. Claude Code reads the message as soon as it can.',
  notRunning: 'Claude Code is not running in this orb, so there was nothing to stop.',
  stopOrbAsk: 'Stop the whole orb? Claude Code ends, with every agent and shell it started. You can resume the chat after.',
  stopped: 'The orb stopped, with everything it started. Resume starts it again on the same chat.',
  stoppedPartly: 'The orb stopped, but Covort could not end every process it started, so some may still be running.',
  resumed: 'Claude Code is starting again on the same chat.',
  alreadyRunning: 'Claude Code is already running in this orb.',
  notResumed: 'Claude Code could not start again in this orb.',
  notOffered: 'That is not something this helper can stop.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const termOf = rec => (isObj(rec) && isObj(rec.term) && typeof rec.term.write === 'function' ? rec.term : null);
const upperFirst = s => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * One line of words as a sentence: spaces folded, a capital first and a full stop last unless it ends in one.
 * @param {*} text
 * @returns {string} '' for anything that is not words
 */
function sentence(text) {
  const s = str(text).replace(/\s+/g, ' ').trim();
  return s ? upperFirst(/[.?]$/.test(s) ? s : `${s}.`) : '';
}

/**
 * A helper by its id, or by the id it went on under after the status part joined it with another (status.local.alias,
 * lib/status.js satId).
 * @param {object|null} status the orb's status.json
 * @param {string} id
 * @returns {object|null}
 */
function satIn(status, id) {
  if (!isObj(status) || !Array.isArray(status.satellites) || !id) return null;
  const find = want => status.satellites.find(x => isObj(x) && x.id === want) || null;
  const aliases = isObj(status.local) && isObj(status.local.alias) ? status.local.alias : {};
  const to = Object.prototype.hasOwnProperty.call(aliases, id) ? aliases[id] : '';
  return find(id) || (typeof to === 'string' && to ? find(to) : null);
}

/**
 * The step a helper says it is on ("2 of 5"), in words, or null.
 * @param {*} step
 * @returns {{n: number, of: number, label: string}|null}
 */
function stepOf(step) {
  const m = /(\d+)\s*of\s*(\d+)/i.exec(str(step));
  if (!m) return null;
  const of = Number(m[2]), n = Math.min(Number(m[1]), of);
  return of > 0 ? { n, of, label: `Step ${n} of ${of}` } : null;
}

/**
 * What a helper's read-only Terminal shows: none for a workflow, an agent's transcript, a background shell's output
 * live while it runs, a foreground shell's after it ends, else its output.
 * @param {object} sat
 * @returns {'none'|'transcript'|'live'|'after'|'output'}
 */
function terminalKind(sat) {
  if (sat.kind === 'workflow') return 'none';
  if (sat.kind === 'agent') return 'transcript';
  if (sat.bg === true) return sat.state === 'running' ? 'live' : 'output';
  return sat.state === 'running' ? 'after' : 'output';
}

// ---------- one helper's Stop ----------

// The helper a Stop is for: its own, or one its own Stop offered instead (its workflow or agent), never the whole orb,
// which has its own Stop.
function stopTarget(status, sat, want) {
  const id = typeof want === 'string' ? want : '';
  if (!id || id === sat.id) return sat;
  const plan = stopPlan.planStop(sat, status);
  const offered = plan.how === 'cannot' && plan.offer.some(o => o.kind !== 'orb' && o.id === id);
  return offered ? satIn(status, id) : null;
}

// With no Claude Code running there is no one to ask, and the words must not wait for its next start.
function askOrb(ctx, rec, plan) {
  if (!termOf(rec)) return { ok: false, why: SAY.notRunning };
  const did = ctx.typeWhenReady(rec, plan.text, { enter: true });
  return did === 'closed' ? { ok: false, why: SAY.orbClosed } : { ok: true, how: plan.how, did, said: SAY.asked };
}

function interrupt(rec, plan) {
  const term = termOf(rec);
  if (!term) return { ok: false, why: SAY.notRunning };
  term.write(ESC);
  return { ok: true, how: plan.how, said: plan.text };
}

/**
 * Stops one helper through its orb's own Claude Code, or says why not and what can be stopped instead.
 * @param {{ctx: object, rec: object, status: object, sat: object, unsent: boolean, want?: string}} o want: the id of
 *   one its own Stop offered instead (its workflow or agent), else the helper itself
 * @returns {{ok: boolean, how?: string, did?: string, said?: string, why?: string, offer?: object[]}}
 */
function stopSat({ ctx, rec, status, sat, unsent, want }) {
  const target = stopTarget(status, sat, want);
  if (!target) return { ok: false, why: SAY.notOffered };
  const plan = stopNow.planFor(target, status, unsent === true);
  if (plan.how === 'ask-orb') return askOrb(ctx, rec, plan);
  if (plan.how === 'interrupt') return interrupt(rec, plan);
  return { ok: false, how: plan.how, why: plan.text, offer: plan.offer };
}

// ---------- the whole orb ----------

/**
 * Ends a process and every process it started, by its tree (taskkill /T /F).
 * @param {number} pid
 * @returns {Promise<{ok: boolean}>}
 */
function killTree(pid) {
  return new Promise(resolve => {
    const root = paths.envGet(process.env, 'SYSTEMROOT');
    const exe = root ? path.join(root, 'System32', 'taskkill.exe') : 'taskkill';
    let child = null;
    const timer = setTimeout(() => { try { if (child) child.kill(); } catch { /* already gone */ } resolve({ ok: false }); }, KILL_WAIT_MS);
    const done = ok => { clearTimeout(timer); resolve({ ok }); };
    try {
      child = spawn(exe, ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      done(false);
      return;
    }
    child.on('error', () => done(false));
    child.on('exit', code => done(code === 0));
  });
}

// The shell's stopTerm takes the terminal from the orb, so the end reads as a stop and never as a failed exit, drops
// the words waiting for it and tells the page. Its own kill would end only the processes on Claude Code's console, and
// could end Claude Code before taskkill follows its tree to background shells and agents, so it is handed a stand-in
// to kill; the real terminal is ended by its tree afterwards (release).
function detach(ctx, rec) {
  rec.term = Object.freeze({ pid: 0, kill() {}, write() {}, resize() {} });
  ctx.stopTerm(rec);
}

// Lets go of the real terminal once its tree has ended; it also ends whatever is still on its console.
function release(term) {
  try { if (typeof term.kill === 'function') term.kill(); } catch { /* it had already ended */ }
}

/**
 * The whole orb: asked first; then the terminal is taken from the orb, Claude Code's whole process tree ends by its pid
 * while that tree can still be followed, and the terminal is let go.
 * @param {{ctx: object, rec: object, confirm: boolean, killTree: (pid: number) => Promise<{ok: boolean}>}} o
 * @returns {Promise<{ok: boolean, why?: string, ask?: string, stopped?: true, said?: string, offer?: object[]}>}
 */
async function stopOrb({ ctx, rec, confirm, killTree: kill }) {
  const term = termOf(rec);
  if (!term) return { ok: false, why: SAY.notRunning };
  if (confirm !== true) return { ok: false, ask: SAY.stopOrbAsk };
  const pid = Number.isInteger(term.pid) && term.pid > 0 ? term.pid : 0;
  detach(ctx, rec);
  let killed = { ok: false };
  try { killed = pid ? await kill(pid) : killed; } catch { killed = { ok: false }; }
  release(term);
  return { ok: true, stopped: true, said: isObj(killed) && killed.ok === true ? SAY.stopped : SAY.stoppedPartly, offer: [{ kind: 'resume' }] };
}

/**
 * Starts Claude Code again in a stopped orb, on the same chat.
 * @param {{ctx: object, rec: object}} o
 * @returns {{ok: boolean, said?: string, why?: string}}
 */
function resume({ ctx, rec }) {
  if (termOf(rec)) return { ok: true, said: SAY.alreadyRunning };
  return ctx.restartTerm(rec) ? { ok: true, said: SAY.resumed } : { ok: false, why: SAY.notResumed };
}

// ---------- each helper as the remote lists it ----------

function itemOf(sat, status, unsent, now) {
  const v = satModel.view(sat, now), step = stepOf(sat.step);
  return {
    id: v.id, kind: v.kind, kindWord: v.kindWord, parent: v.parent, state: v.state, running: v.running, minutes: v.minutes, model: v.model,
    label: v.label, doing: sentence(v.say), step: step ? step.label : '', terminal: terminalKind(sat),
    stop: stopNow.previewOf(stopNow.planFor(sat, status, unsent)),
  };
}

/**
 * An orb's helpers in the order its drops sit (lib/satellite-model.js layout: groups with anything running first, a
 * child right after its parent), each with its Plain fields and what its Stop would do now.
 * @param {{status: object|null, unsent: boolean, now: number}} o
 * @returns {Array<{id: string, kind: string, kindWord: string, parent: string, state: string, running: boolean,
 *   minutes: number, model: string, label: string, doing: string, step: string, terminal: string,
 *   stop: {how: string, say: string, offer: object[]}}>}
 */
function listOf({ status, unsent, now }) {
  const sats = isObj(status) ? list(status.satellites).filter(s => isObj(s) && str(s.id)) : [];
  const byId = new Map(sats.map(s => [s.id, s]));
  return satModel.layout(sats, {}).drops.map(d => itemOf(byId.get(d.id), status, unsent === true, now));
}

// A helper's newest output as its Terminal reads it, without a shell's command (shown in the viewer only). A read that
// began inside a line starts at the next one, so no part of a line reaches the remote cut.
function transcriptOf(sat, got) {
  const g = isObj(got) ? got : {};
  const raw = str(g.text), cut = Number.isFinite(g.start) && g.start > 0;
  const text = cut && g.jsonl !== true ? raw.slice(raw.indexOf('\n') + 1) : raw;
  return { id: sat.id, kind: terminalKind(sat), live: g.live === true, cut, text, say: g.missing === true ? SAY.noOutput : str(g.say) };
}

const LOOKUPS = ['live', 'statusOf', 'unsent', 'killTree', 'now', 'read'];

/**
 * ctx.sats: an open orb's helpers and their Stop for the remote, through the same rules as the viewer's doors.
 * @param {{ctx: object, live: (rec: object) => object|null, statusOf: (rec: object) => object|null,
 *   unsent: (rec: object) => boolean, killTree: Function, now: () => number,
 *   read: (rec: object, status: object, sat: object) => {text: string, live?: boolean, start?: number, jsonl?: boolean,
 *   missing?: boolean, say?: string}}} o live: the record when it is one of the open orbs, else null; read: the newest
 *   part of a helper's Terminal (the viewer part's readChunk)
 * @returns {{list: Function, stop: Function, stopOrb: Function, resume: Function, transcript: Function}}
 */
function createSats(o) {
  if (!isObj(o) || !isObj(o.ctx) || !LOOKUPS.every(k => typeof o[k] === 'function')) throw new Error('ctx.sats needs the shell and the viewer part\'s lookups.');
  const closed = Object.freeze({ error: SAY.orbClosed });
  const orbOf = rec => (isObj(rec) && o.live(rec) === rec ? rec : null);
  function find(rec, id) {
    const r = orbOf(rec);
    if (!r) return closed;
    const status = o.statusOf(r), sat = satIn(status, str(id));
    return sat ? { rec: r, status, sat } : { error: SAY.gone };
  }
  return Object.freeze({
    list: rec => { const r = orbOf(rec); return r ? { items: listOf({ status: o.statusOf(r), unsent: o.unsent(r) === true, now: o.now() }) } : { ...closed }; },
    stop: (rec, id) => { const f = find(rec, id); return f.error ? { error: f.error } : stopSat({ ctx: o.ctx, rec: f.rec, status: f.status, sat: f.sat, unsent: o.unsent(f.rec) === true }); },
    stopOrb: async (rec, confirm) => { const r = orbOf(rec); return r ? stopOrb({ ctx: o.ctx, rec: r, confirm: confirm === true, killTree: o.killTree }) : { ...closed }; },
    resume: rec => { const r = orbOf(rec); return r ? resume({ ctx: o.ctx, rec: r }) : { ...closed }; },
    transcript: (rec, id) => { const f = find(rec, id); return f.error ? { error: f.error } : transcriptOf(f.sat, o.read(f.rec, f.status, f.sat)); },
  });
}

module.exports = { stopSat, stopOrb, resume, killTree, listOf, createSats, satIn, stepOf, sentence, terminalKind, SAY };
