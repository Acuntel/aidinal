'use strict';
// What computer use never drives: Covort's own process and windows (the orbs, the main orb and its Approve lines, the
// home), and an Approve window the guard has open, whose marker the guard keeps at <data>/guard-open/<process id> while
// it is up (guard/drive.ps1). A marker counts while its process runs and the file is younger than any Approve window
// can be, as the guard counts it.
const fs = require('fs');
const path = require('path');
const { handleOf } = require('./word-feed');

const MARKER_MAX_AGE_MS = 900 * 1000;     // the guard's own MARKER_MAX_AGE_MS: its answer limit and a minute

/**
 * Whether a process is running: signal 0 reaches it (or reaches it but may not be sent, which is still running).
 * @param {number} pid
 * @returns {boolean}
 */
function isAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === 'EPERM'); }
}

/**
 * The process ids of the guard's Approve windows open now.
 * @param {string} dataDir the app's data folder (AIDINAL_DATA)
 * @param {{now?: () => number, alive?: (pid: number) => boolean}} [deps]
 * @returns {number[]}
 */
function guardPids(dataDir, { now = Date.now, alive = isAlive } = {}) {
  const dir = path.join(String(dataDir || ''), 'guard-open');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter(n => /^[0-9]{1,10}$/.test(n)).filter(n => {
    try { return now() - fs.statSync(path.join(dir, n)).mtimeMs <= MARKER_MAX_AGE_MS; } catch { return false; }
  }).map(Number).filter(pid => alive(pid));
}

/**
 * What is Covort's own on screen now.
 * @param {{pid: number, windows: object[], guardPids: number[]}} spec windows are Electron BrowserWindows
 * @returns {{pid: number, handles: number[], pids: number[]}}
 */
function ownOf({ pid, windows, guardPids: pids }) {
  const handles = (Array.isArray(windows) ? windows : []).map(handleOf).filter(h => h > 0);
  return { pid, handles, pids: Array.isArray(pids) ? [...pids] : [] };
}

module.exports = { guardPids, ownOf, isAlive, MARKER_MAX_AGE_MS };
