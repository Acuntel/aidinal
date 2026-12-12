'use strict';
// Reads only the new bytes of a growing file, one whole line at a time. An unfinished last line waits as bytes for the
// next read, so a character split across two reads stays whole. A log moved to <file>.1 (lib/atomic.js appendLine) is
// read to its end first, then the new file from its start; a file cut short is read again from its start. lastLines
// reads only the end of a log and its .1, for a look back that must stay quick however long the log grew.
const fs = require('fs');

const MAX_CHUNK = 1024 * 1024;
const MAX_LINE = 4 * 1024 * 1024;
const NEWLINE = 0x0a;
const EMPTY = Buffer.alloc(0);

function statOf(file) {
  try {
    return fs.statSync(file, { bigint: true });
  } catch {
    return null;
  }
}

// A file's identity on its drive, the same through a rename; '' where the drive gives no file numbers.
const identity = s => (s && s.ino ? `${s.dev}:${s.ino}` : '');

function readRange(file, from, to) {
  if (to <= from) return EMPTY;
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(to - from);
    const got = fs.readSync(fd, buf, 0, buf.length, from);
    return buf.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}

const positive = (v, fallback) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback);

/**
 * A reader for the new lines of a file.
 * @param {string} file
 * @param {{maxChunk?: number, maxLine?: number, from?: 'start'|'end'|number}} [opts] maxChunk caps the bytes one read
 *   takes; a line longer than maxLine is skipped whole; from says where to begin
 * @returns {{read: () => string[], offset: number, more: boolean, file: string}}
 */
function createTail(file, opts = {}) {
  if (typeof file !== 'string' || !file) throw new Error('A tail needs the file to read.');
  const maxChunk = positive(opts.maxChunk, MAX_CHUNK);
  const maxLine = positive(opts.maxLine, MAX_LINE);
  const first = statOf(file);
  let offset = opts.from === 'end' && first ? Number(first.size) : Number.isFinite(opts.from) && opts.from > 0 ? Math.floor(opts.from) : 0;
  let id = identity(first);
  let partial = EMPTY;
  let skipping = false;
  let more = false;

  // Whole lines out of the bytes read so far; the rest waits. A line past maxLine is dropped up to its newline.
  function take(bytes) {
    const lines = [];
    let buf = partial.length ? Buffer.concat([partial, bytes]) : bytes;
    for (let at = buf.indexOf(NEWLINE); at >= 0; at = buf.indexOf(NEWLINE)) {
      const line = at <= maxLine ? buf.subarray(0, at).toString('utf8').replace(/\r$/, '') : '';
      if (!skipping && line.trim()) lines.push(line);
      skipping = false;
      buf = buf.subarray(at + 1);
    }
    if (buf.length > maxLine) { skipping = true; buf = EMPTY; }
    partial = skipping ? EMPTY : Buffer.from(buf);
    return lines;
  }

  function restart(nowId) {
    offset = 0;
    partial = EMPTY;
    skipping = false;
    id = nowId;
  }

  // The rest of the moved log, when the file now there is a new one and the old one is <file>.1.
  function finishMoved() {
    const old = statOf(file + '.1');
    if (!old || identity(old) !== id) return [];
    const lines = take(readRange(file + '.1', offset, Number(old.size)));
    partial = EMPTY;
    return lines;
  }

  function read() {
    const s = statOf(file);
    if (!s) { more = false; return []; }
    const nowId = identity(s);
    const lines = [];
    if (id && nowId && nowId !== id) {
      lines.push(...finishMoved());
      restart(nowId);
    } else if (Number(s.size) < offset) {
      restart(nowId);
    }
    id = id || nowId;
    const size = Number(s.size);
    const end = Math.min(size, offset + maxChunk);
    if (end > offset) {
      lines.push(...take(readRange(file, offset, end)));
      offset = end;
    }
    more = end < size;
    return lines;
  }

  return { read, get offset() { return offset; }, get more() { return more; }, file };
}

// The whole lines in the last max bytes of a file, and how many bytes that took. A line cut by the start of the room is
// passed over: the byte before the room is read too, so a room that starts on a line keeps it.
function endOf(file, max) {
  const s = statOf(file);
  if (!s || max <= 0) return { lines: [], bytes: 0 };
  const size = Number(s.size), start = Math.max(0, size - max);
  const text = readRange(file, Math.max(0, start - 1), size).toString('utf8').split('\n');
  return { lines: (start > 0 ? text.slice(1) : text).map(l => l.replace(/\r$/, '')).filter(l => l.trim()), bytes: size - start };
}

/**
 * The last whole lines of a log, at most max bytes of them read from its end, with the end of the log moved to <file>.1
 * (lib/atomic.js appendLine) first when the log itself leaves room. Nothing is read past the room, so a long log costs
 * no more than a short one.
 * @param {string} file
 * @param {number} max bytes
 * @returns {string[]} oldest first; none for a missing file
 */
function lastLines(file, max) {
  if (typeof file !== 'string' || !file) return [];
  const room = positive(max, 0);
  try {
    const newer = endOf(file, room);
    return [...endOf(file + '.1', room - newer.bytes).lines, ...newer.lines];
  } catch {
    return [];
  }
}

module.exports = { createTail, lastLines, MAX_CHUNK, MAX_LINE };
