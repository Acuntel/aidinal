'use strict';
// Removes a folder and everything in it, read-only files included. Git keeps its object files read-only, and Windows
// refuses to delete a read-only file, so a folder holding a git copy would stay ("EPERM, Permission denied"). When the
// plain removal is refused, every file in the folder is made writable and the removal is tried again. A link inside is
// removed as a link: what it points at is never touched.
const fs = require('fs');
const path = require('path');

const RM = Object.freeze({ recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
const REFUSED = new Set(['EPERM', 'EACCES']);

// Every plain file under dir made writable, never following a link.
function makeWritable(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) { makeWritable(p); continue; }
    try { fs.chmodSync(p, 0o666); } catch { /* the removal below says what still refuses */ }
  }
}

/**
 * Removes dir whole; nothing happens when it is not there.
 * @param {string} dir a full path
 */
function removeTree(dir) {
  try {
    fs.rmSync(dir, RM);
  } catch (e) {
    if (!REFUSED.has(e && e.code) || !fs.existsSync(dir)) throw e;
    makeWritable(dir);
    fs.rmSync(dir, RM);
  }
}

module.exports = { removeTree };
