'use strict';
// The main process's side of computer use's input helper (lib/computer-input.ps1): one long-lived Windows PowerShell
// process, started hidden on the first request and again after it ends, that sends the mouse and keys, reads the
// control under a point and lists windows. One JSON request per line goes in, one answer per line comes back, matched
// by id. A request with no answer in time is refused; the helper that never says it is ready is stopped. Nothing asked
// or answered is logged. A helper that stops answering is stopped and the next request starts a new one, so nothing it
// still holds runs late. With dry, the helper sends nothing (AIDINAL_COMPUTER_DRY=1), which is how tests run it.
const childProcess = require('child_process');

const START_MS = 30000;              // Add-Type compiles the helper's C# on its first start, slow on a busy PC
const ANSWER_MS = 8000;
const STDERR_KEEP = 2000;
const ARGS = Object.freeze(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

/**
 * Text as its UTF-16 code units, the way the helper types it, so no encoding stands between Covort and the keyboard.
 * @param {string} text
 * @returns {number[]}
 */
function units(text) {
  const s = String(text || '');
  return Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));
}

/**
 * The input helper for one start of Covort.
 * @param {{powershell: string, script: string, spawn?: Function, env?: object, dry?: boolean, startMs?: number, timeoutMs?: number}} opts
 * @returns {{request: (op: string, args?: object, o?: {timeoutMs?: number}) => Promise<object>, info: () => object, close: () => void}}
 */
function createHelper(opts) {
  const o = isObj(opts) ? opts : {};
  if (typeof o.powershell !== 'string' || !o.powershell) throw new Error('Computer use needs Windows PowerShell to send the mouse and keys.');
  const spawn = typeof o.spawn === 'function' ? o.spawn : childProcess.spawn;
  const startMs = Number.isFinite(o.startMs) ? o.startMs : START_MS;
  const answerMs = Number.isFinite(o.timeoutMs) ? o.timeoutMs : ANSWER_MS;
  const state = { child: null, ready: null, info: {}, pending: new Map(), seq: 0, closed: false, stderr: '' };

  function settleAll(error) {
    const waiting = [...state.pending.values()];
    state.pending = new Map();
    waiting.forEach(p => { clearTimeout(p.timer); p.reject(error); });
  }

  function onLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (!isObj(msg)) return;
    if (msg.id === 0 && msg.ready === true) { state.info = { dpi: String(msg.dpi || ''), dry: msg.dry === true }; if (state.onReady) state.onReady(); return; }
    const p = state.pending.get(msg.id);
    if (!p) return;
    state.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.ok === true) p.resolve(msg);
    else p.reject(new Error(String(msg.error || 'The input helper could not do that.')));
  }

  function ended(child) {
    if (state.child !== child) return;
    state.child = null; state.ready = null;
    settleAll(new Error('The input helper stopped, so that was not done. Try again.'));
  }

  function listen(child) {
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let at;
      while ((at = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, at).trim(); buf = buf.slice(at + 1); if (line) onLine(line); }
    });
    if (child.stderr) child.stderr.on('data', d => { state.stderr = (state.stderr + d.toString('utf8')).slice(-STDERR_KEEP); });
    child.on('exit', () => ended(child));
    child.on('error', () => ended(child));
    if (child.stdin) child.stdin.on('error', () => {});
  }

  function start() {
    const env = { ...(isObj(o.env) ? o.env : process.env), AIDINAL_COMPUTER_DRY: o.dry === true ? '1' : '' };
    const child = spawn(o.powershell, [...ARGS, o.script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env });
    state.child = child;
    listen(child);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        state.onReady = null;
        try { child.kill(); } catch { /* it may have ended already */ }
        reject(new Error('The input helper could not start in time.'));
      }, startMs);
      state.onReady = () => { clearTimeout(timer); state.onReady = null; resolve(); };
      child.once('exit', () => { clearTimeout(timer); const line = state.stderr.trim().split(/\r?\n/)[0] || 'it ended'; reject(new Error(`The input helper could not start (${line.slice(0, 160)}).`)); });
    });
  }

  function ensure() {
    if (state.closed) return Promise.reject(new Error('Computer use is closed, so nothing was done.'));
    if (!state.ready) {
      try { state.ready = start(); } catch (e) { state.child = null; state.ready = null; return Promise.reject(new Error(`The input helper could not start (${why(e)}).`)); }
      state.ready.catch(() => { state.ready = null; });
    }
    return state.ready;
  }

  // A helper that did not answer in time is stopped: what it still holds (a click, a key) must never run late, after
  // the call already said it failed. The next request starts a new one.
  function giveUp(child) {
    if (!child || state.child !== child) return;
    try { child.kill(); } catch { /* it may have ended already */ }
    ended(child);
  }

  function send(op, args, timeoutMs) {
    return new Promise((resolve, reject) => {
      state.seq += 1;
      const id = state.seq;
      const child = state.child;
      const timer = setTimeout(() => {
        state.pending.delete(id);
        reject(new Error('The input helper did not answer in time, so that may not have been done.'));
        giveUp(child);
      }, timeoutMs);
      state.pending.set(id, { resolve, reject, timer });
      try { state.child.stdin.write(JSON.stringify({ ...args, id, op }) + '\n'); } catch (e) { state.pending.delete(id); clearTimeout(timer); reject(new Error(`The input helper could not be reached (${why(e)}).`)); }
    });
  }

  return {
    request(op, args = {}, { timeoutMs } = {}) {
      return ensure().then(() => send(String(op), isObj(args) ? args : {}, Number.isFinite(timeoutMs) ? timeoutMs : answerMs));
    },
    info: () => ({ ...state.info }),
    close() {
      state.closed = true;
      settleAll(new Error('Computer use is closed, so nothing was done.'));
      if (state.child) { try { state.child.kill(); } catch { /* already gone */ } }
      state.child = null; state.ready = null;
    },
  };
}

module.exports = { createHelper, units, START_MS, ANSWER_MS };
