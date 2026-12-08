// Files that never end half written: JSON read with a fallback, writes through a temp file and a rename, and an
// append of one whole JSON line to a log that stays capped.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOG_CAP_BYTES = 5 * 1024 * 1024;     // a log is moved to <file>.1 when the next line would take it past this
const RENAME_TRIES = 6;                     // Windows refuses a rename while another program holds the file for a moment
const RENAME_WAIT_MS = 30;
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Reads a JSON file. A missing, unreadable or broken file gives the fallback instead of an error.
 * @param {string} file
 * @param {*} fallback
 */
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch {
    return fallback;
  }
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function renameWithRetry(from, to) {
  for (let i = 1; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (i >= RENAME_TRIES || !BUSY_CODES.has(e.code)) throw e;
      pause(RENAME_WAIT_MS * i);
    }
  }
}

/**
 * Writes text whole: first to a temp file beside the target, then a rename over it.
 * @param {string} file
 * @param {string} text
 * @returns {string} the file
 */
function writeTextAtomic(file, text) {
  if (typeof text !== 'string') throw new TypeError('Only text can be written to ' + path.basename(file) + '.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* the temp file may never have been made */ }
    throw e;
  }
  return file;
}

/**
 * Writes a value as JSON, whole or not at all.
 * @param {string} file
 * @param {*} obj
 * @returns {string} the file
 */
function writeJsonAtomic(file, obj) {
  const text = JSON.stringify(obj, null, 2);
  if (typeof text !== 'string') throw new TypeError('Only JSON values can be saved to ' + path.basename(file) + '.');
  return writeTextAtomic(file, text + '\n');
}

function moveFullLog(file, adding, maxBytes) {
  let size;
  try { size = fs.statSync(file).size; } catch { return; }
  if (size + adding <= maxBytes) return;
  try { fs.renameSync(file, file + '.1'); } catch { /* another writer moved it first */ }
}

/**
 * Appends one JSON value as one line, in a single write so lines from many processes never mix.
 * maxBytes caps the FILE: when the next line would take it past the cap, the file is first moved to <file>.1.
 * Lines are not clipped here; keep them small where they are made (hook event lines stay under 8 KB).
 * @param {string} file
 * @param {*} obj
 * @param {number} [maxBytes]
 * @returns {number} the bytes written
 */
function appendLine(file, obj, maxBytes = LOG_CAP_BYTES) {
  const text = JSON.stringify(obj);
  if (typeof text !== 'string') throw new TypeError('Only JSON values can be written as a line.');
  const line = text + '\n';
  const bytes = Buffer.byteLength(line);
  if (bytes > maxBytes) throw new RangeError(`One line cannot be longer than ${maxBytes} bytes.`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  moveFullLog(file, bytes, maxBytes);
  fs.appendFileSync(file, line);
  return bytes;
}

module.exports = { readJson, writeJsonAtomic, writeTextAtomic, appendLine, LOG_CAP_BYTES };
