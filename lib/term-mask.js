'use strict';
// Secret-looking text kept off the phone's Terminal tab: every shape in lib/redact.js SECRET_SHAPES (keys and tokens), a
// value written after a secret's name ("password: ..."), a bare run of 32 or more key characters that mixes capitals,
// small letters and digits (a key, or the rest of one wrapped at the terminal's width), and the server's own token, each
// masked in place with dots of the same length, so the terminal's lines keep their layout. Shapes are looked for in the
// words as they show, with the terminal's colours and cursor moves left out, so a name and its value coloured apart (a
// highlighted diff) are still seen together; the dots go where those characters stand among the escape sequences. The
// phone's feed drops a whole line that looks secret (lib/plain-feed.js phoneItems); a terminal cannot drop a line, so it
// masks the secret itself. Output comes in pieces, so the masker holds back the end of the last line (at most 256
// characters, else the run of key characters a piece ends on) until the next piece or a moment later, so a key split
// between two pieces is still seen whole; an end that goes out alone masks a run of letters and digits that may start a
// key. Counts, hashes, ids, paths and emails are not secrets here: they are the person's own terminal, shown on their own
// phone. A whole claude.ai artifact link (lib/artifact-links.js, by its exact host and path shapes) is never masked, so a
// tap opens the real page: only a secret span that lies wholly inside one is spared.
const { SECRET_SHAPES } = require('./redact');
const { artifactSpans } = require('./artifact-links');

const DOT = '•';
const HOLD_MAX = 256;
const HOLD_MS = 120;                     // a moment under load: pieces of one write can come this far apart
const TOKEN_MIN = 16;
const LONE_MIN = 12;                     // a held end flushed alone, this long and of letters and digits, may be a key
const SECRET_NAME = String.raw`(?:pass(?:word|wd)|pwd|secret(?:[_-]?key)?|token|(?:api|access|private)[_-]?key)`;
// A secret's name where a word starts (alone or fused, as DB_PASSWORD), then : or =, then its value.
const NAMED = new RegExp(String.raw`((?<![A-Za-z0-9_])[A-Za-z0-9_]*?${SECRET_NAME}[\\"'\])]*[ \t]*[:=][ \t]*["']?)([^\s"'\x00-\x1f]{4,})`, 'gi');
const LONG_RUN = /[A-Za-z0-9+/_-]{32,}={0,2}/g;       // = only at its end, as base64 pads, so NAME= stays a name
const KEY_RUN = /[A-Za-z0-9_+/=.~-]+$/;
const LINE_END = /[\r\n]/g;
// An escape sequence: a CSI (its final character kept, as C moves the cursor along the line), an OSC, or a short one.
const SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[()*+][ -~]|[@-Z\\-_])?/g;

const str = v => (typeof v === 'string' ? v : '');
const mixed = t => /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t);
// A path whose parts all read as words (src/components/UserProfile) is a path, as lib/redact.js reads one.
const plainPath = t => { const parts = t.split('/').filter(Boolean); return parts.length > 1 && parts.every(p => /^[A-Z]*[a-z]*(?:[A-Z][a-z]+)*[A-Z]*\d*$/.test(p)); };
// Every character that shows becomes a dot; spaces, line breaks, control characters and halves of a pair stay.
const maskable = c => !/[\s\x00-\x1f\uD800-\uDFFF]/.test(c);
const dots = s => [...s].map(c => (maskable(c) ? DOT : c)).join('');
const ownTokens = () => [process.env.AIDINAL_TOKEN].filter(v => typeof v === 'string' && v.length >= TOKEN_MIN);

// The words as they show, and where each of their characters stands in the text (-1 for a space a cursor move made).
function visibleOf(s) {
  const parts = [], at = [];
  let last = 0;
  const take = (from, to) => { parts.push(s.slice(from, to)); for (let i = from; i < to; i += 1) at.push(i); };
  for (const m of s.matchAll(SEQUENCE)) {
    take(last, m.index);
    if (m[1] === 'C') { parts.push(' '); at.push(-1); }
    last = m.index + m[0].length;
  }
  take(last, s.length);
  return { text: parts.join(''), at };
}

// The stretches [from, to) of the visible words to mask.
function secretSpans(text) {
  const spans = [];
  for (const shape of SECRET_SHAPES) {
    for (const m of text.matchAll(shape.re)) {
      const name = typeof m[1] === 'string' && m[0].startsWith(m[1]) ? m[1].length : 0;
      spans.push([m.index + name, m.index + m[0].length]);
    }
  }
  for (const m of text.matchAll(NAMED)) spans.push([m.index + m[1].length, m.index + m[0].length]);
  for (const m of text.matchAll(LONG_RUN)) if (mixed(m[0]) && !plainPath(m[0])) spans.push([m.index, m.index + m[0].length]);
  for (const token of ownTokens()) {
    for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i + token.length)) spans.push([i, i + token.length]);
  }
  const links = spans.length ? artifactSpans(text) : [];
  return links.length ? spans.filter(([from, to]) => !links.some(([f, t]) => from >= f && to <= t)) : spans;
}

/**
 * The text with every secret-looking part masked in place by dots of the same length; escape sequences are kept.
 * @param {*} text
 * @returns {string} '' for anything that is not a string
 */
function maskSecrets(text) {
  const s = str(text);
  if (!s) return '';
  const seen = visibleOf(s);
  const spans = secretSpans(seen.text);
  if (!spans.length) return s;
  const out = s.split('');
  for (const [from, to] of spans) {
    for (let i = from; i < to; i += 1) {
      const at = seen.at[i];
      if (at >= 0 && maskable(out[at])) out[at] = DOT;
    }
  }
  return out.join('');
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

// A held end going out alone: a run of capitals, small letters and digits it ends on, long enough to start a key, is
// masked too (a model's name such as claude-opus-5 is not one).
function loneEnd(text) {
  const run = /[A-Za-z0-9_+/=-]+$/.exec(text);
  if (!run || run[0].length < LONE_MIN || !mixed(run[0])) return text;
  // The end of a whole artifact link is the link, not a key's start.
  if (artifactSpans(text).some(([from, to]) => to === text.length && from <= run.index)) return text;
  return text.slice(0, run.index) + dots(run[0]);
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
  const out = (text, alone = false) => { if (text && !closed) opts.onOut(alone ? loneEnd(maskSecrets(text)) : maskSecrets(text)); };
  function release(alone) {
    stop();
    const held = carry;
    carry = '';
    out(held, alone);
  }
  function push(piece) {
    if (closed) return;
    stop();
    const text = carry + str(piece), cut = cutOf(text);
    carry = text.slice(cut);
    out(text.slice(0, cut));
    if (carry) timer = later(() => release(true), holdMs);
  }
  return { push, flush: () => release(false), drop() { stop(); carry = ''; }, close() { stop(); carry = ''; closed = true; } };
}

module.exports = { maskSecrets, createMasker, DOT, HOLD_MAX, HOLD_MS };
