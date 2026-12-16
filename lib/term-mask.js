'use strict';
// Secret-looking text kept off the phone's Terminal tab: every shape in lib/redact.js SECRET_SHAPES (keys and tokens),
// and a value written after a secret's name ("password: ..."), masked in place with dots of the same length, so the
// terminal's lines keep their layout. The phone's feed drops a whole line that looks secret (lib/plain-feed.js
// phoneItems); a terminal cannot drop a line, so it masks the secret itself. Output comes in pieces, so the masker holds
// back the end of the last line (at most 256 characters, else the run of key characters a piece ends on) until the next
// piece or 30 ms, so a key split between two pieces is still seen whole. Counts, hashes, paths and emails are not
// secrets here: they are the person's own terminal, shown on their own phone.
const { SECRET_SHAPES } = require('./redact');

const DOT = '•';
const HOLD_MAX = 256;
const HOLD_MS = 30;
const SECRET_NAME = String.raw`(?:pass(?:word|wd)|pwd|secret(?:[_-]?key)?|token|(?:api|access|private)[_-]?key)`;
// A secret's name where a word starts (alone or fused, as DB_PASSWORD), then : or =, then its value.
const NAMED = new RegExp(String.raw`((?<![A-Za-z0-9_])[A-Za-z0-9_]*?${SECRET_NAME}[\\"'\])]*[ \t]*[:=][ \t]*["']?)([^\s"'\x00-\x1f]{4,})`, 'gi');
const KEY_RUN = /[A-Za-z0-9_+/=.~-]+$/;
const LINE_END = /[\r\n]/g;

const str = v => (typeof v === 'string' ? v : '');
// Every character that shows becomes a dot; spaces, line breaks and control characters stay where they are.
const dots = s => s.replace(/[^\s\x00-\x1f]/g, DOT);

// A shape with a capture group keeps the name it starts with (lib/redact.js writes $1 back too).
function maskShape(text, shape) {
  return text.replace(shape.re, (m, ...rest) => {
    const name = typeof rest[0] === 'string' && m.startsWith(rest[0]) ? rest[0] : '';
    return name + dots(m.slice(name.length));
  });
}

/**
 * The text with every secret-looking part masked in place by dots of the same length.
 * @param {*} text
 * @returns {string} '' for anything that is not a string
 */
function maskSecrets(text) {
  const s = str(text);
  if (!s) return '';
  return SECRET_SHAPES.reduce(maskShape, s).replace(NAMED, (m, name, value) => name + dots(value));
}

// Where a piece is cut: after its last line break, else before the run of key characters it ends on, when what is left
// is short enough to hold.
function cutOf(text) {
  let last = -1;
  for (const m of text.matchAll(LINE_END)) last = m.index;
  if (text.length - (last + 1) <= HOLD_MAX) return last + 1;
  const run = KEY_RUN.exec(text);
  return run && run[0].length <= HOLD_MAX ? run.index : text.length;
}

/**
 * Masks a terminal's output piece by piece, holding back the end of each piece until the next one or a moment later.
 * @param {{onOut: (text: string) => void, holdMs?: number, setTimeout?: Function, clearTimeout?: Function}} opts
 * @returns {{push: (piece: string) => void, flush: () => void, drop: () => void, close: () => void}} drop forgets what
 *   is held (a fresh replay holds it already); close also stops everything after
 */
function createMasker(opts = {}) {
  if (!opts || typeof opts.onOut !== 'function') throw new Error('The masker needs where its words go.');
  const later = typeof opts.setTimeout === 'function' ? opts.setTimeout : setTimeout;
  const cancel = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : clearTimeout;
  const holdMs = Number.isFinite(opts.holdMs) && opts.holdMs >= 0 ? opts.holdMs : HOLD_MS;
  let carry = '', timer = null, closed = false;
  const stop = () => { if (timer !== null) cancel(timer); timer = null; };
  const out = text => { if (text && !closed) opts.onOut(maskSecrets(text)); };
  function flush() {
    stop();
    const held = carry;
    carry = '';
    out(held);
  }
  function push(piece) {
    if (closed) return;
    stop();
    const text = carry + str(piece), cut = cutOf(text);
    carry = text.slice(cut);
    out(text.slice(0, cut));
    if (carry) timer = later(flush, holdMs);
  }
  return { push, flush, drop() { stop(); carry = ''; }, close() { stop(); carry = ''; closed = true; } };
}

module.exports = { maskSecrets, createMasker, DOT, HOLD_MAX, HOLD_MS };
