'use strict';
// The words and text of the Context section in Settings (parts/72-context.js). A file is shown as it is written,
// except what looks like a key or a token: that part of the line is hidden, and a private key block is hidden whole.
// Plain words, emails and paths in a file stay, since the view goes only to this computer's Settings and to the
// person's own paired devices, when they open it there (RM, D5). A long file is cut into parts on line boundaries.
// When a file changed and how big it is read as plain words, and Covort's own settings are written out in words,
// without the rows marked private (the live pairing code). Pure: nothing here reads a file.
const { SECRET_SHAPES } = require('./redact');

const MASK = '\u2022'.repeat(8);
const PART_LINES = 400;
const PART_CHARS = 40000;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_DAYS = 7;
const KB = 1024;
const MB = KB * KB;
const SNIFF_BYTES = 8000;
const VALUE_MIN = 6;
const MIXED_MIN = 12;
const MONTHS = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
// A secret's name (password, api_key, DB_TOKEN, "secret"), then : or =, then its value, maybe in quotes.
const NAMED = /(?<![A-Za-z0-9_])([A-Za-z0-9_]*?(?:pass(?:word|wd)|pwd|secret(?:[_-]?key)?|token|(?:api|access|private)[_-]?key)[\\"'\])]*\s*[:=]\s*)(\\*["']?)([^\s"'\\]+)/gi;
// A long run of letters and digits; it hides unless it is words and numbers joined by _, - or / (a path).
const LONG_RUN = /[A-Za-z0-9+/=_-]{32,}/g;
const BLOCK_BEGIN = /-{5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-{5}/;
const BLOCK_END = /-{5}END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-{5}/;
// The password in a link: scheme://name:password@host. Only the password goes. Each part is bounded, so a long line
// of dotted words that never reaches :// stays linear.
const LINK_PASSWORD = /(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/]{0,200}:)([^\s@/]{1,500})(?=@)/gi;
// A token sent as a header's value: Bearer or Basic, then the token.
const HEADER_TOKEN = /(\b(?:Bearer|Basic)\s+)([A-Za-z0-9._~+/=-]{12,})/g;
// Values that name a secret instead of holding one: a variable, a placeholder, a template, a call, the environment.
const NAMES_ONE = /^(?:[$%<{[]|(?:process\.env|os\.environ|import\.meta\.env)\b)|\(/;
// A name and its value alone on a line (an .env line, YAML, a JSON field) hide even plain letters, from this length,
// unless the value is one of these words.
const ALONE_MIN = 8;
const ALONE_WORDS = /^(?:required|optional|undefined|redacted|disabled|enabled)$/i;
const ALONE_BEFORE = /^\s*(?:[-*]\s+)?(?:export\s+|set\s+|\$env:)?["']?$/i;
// What may follow a value alone on its line: a closing quote, then a comma or a semicolon, with spaces around. Read with
// trim, never a pattern with two runs of spaces, which costs quadratic time on a long run of spaces (security review S2).
const aloneAfter = rest => ['', ',', ';'].includes(rest.replace(/^["']/, '').trim());

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);

const plainPart = p => /^[A-Za-z]*\d*$/.test(p);
const joinedWords = t => /[_/-]/.test(t) && t.split(/[_/-]+/).every(plainPart);
const keyLikeRun = t => /\d/.test(t) && /[A-Za-z]/.test(t) && !joinedWords(t);
const namesOne = v => NAMES_ONE.test(v) || v.includes(MASK);
const keyLikeValue = v => !namesOne(v) && ((v.length >= VALUE_MIN && /\d/.test(v)) || (v.length >= MIXED_MIN && /[a-z]/.test(v) && /[A-Z]/.test(v)));
const aloneValue = v => !namesOne(v) && v.length >= ALONE_MIN && !ALONE_WORDS.test(v);
const shapeTo = shape => (typeof shape.to === 'string' && shape.to.startsWith('$1') ? `$1${MASK}` : MASK);

// The value after a secret's name hides when it looks like a key, or when the name and the value are alone on the line.
function hideNamed(line) {
  return line.replace(NAMED, (whole, name, quote, value, at) => {
    const alone = ALONE_BEFORE.test(line.slice(0, at)) && aloneAfter(line.slice(at + whole.length));
    return keyLikeValue(value) || (alone && aloneValue(value)) ? `${name}${quote}${MASK}` : whole;
  });
}

/**
 * One line with what looks like a key or a token hidden: the known key shapes, the password in a link, a Bearer or
 * Basic token, the value after a name such as password or api_key, and long runs of letters and digits.
 * @param {*} line
 * @returns {{text: string, hidden: boolean}}
 */
function maskLine(line) {
  const raw = str(line);
  if (!raw) return { text: '', hidden: false };
  const shaped = SECRET_SHAPES.filter(s => s.to).reduce((t, s) => t.replace(s.re, shapeTo(s)), raw);
  const linked = shaped.replace(LINK_PASSWORD, (whole, lead, value) => (namesOne(value) ? whole : `${lead}${MASK}`));
  const headed = linked.replace(HEADER_TOKEN, (whole, lead, value) => (keyLikeValue(value) ? `${lead}${MASK}` : whole));
  const text = hideNamed(headed).replace(LONG_RUN, run => (keyLikeRun(run) ? MASK : run));
  return { text, hidden: text !== raw };
}

// Which lines sit in a private key block, from its BEGIN line to its END line. One pass, so a large file stays fast.
function blockLines(lines) {
  let open = false;
  return lines.map(line => {
    const inside = open || BLOCK_BEGIN.test(line);
    open = inside && !BLOCK_END.test(line);
    return inside;
  });
}

/**
 * A whole text with its keys hidden line by line, and a private key block hidden from its first line to its last.
 * @param {*} text
 * @returns {{text: string, hidden: number}} hidden: how many lines had something hidden
 */
function maskText(text) {
  const lines = str(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const inBlock = blockLines(lines);
  const said = lines.map((line, i) => (inBlock[i] ? { text: MASK, hidden: true } : maskLine(line)));
  return { text: said.map(s => s.text).join('\n'), hidden: said.filter(s => s.hidden).length };
}

// A line longer than a whole part, cut into pieces of at most chars characters.
const piecesOf = (line, chars) => (line.length <= chars ? [line] : Array.from({ length: Math.ceil(line.length / chars) }, (_, i) => line.slice(i * chars, (i + 1) * chars)));

// Where each part starts: a new part when the last one is full by lines or would pass the characters. One pass.
function partStarts(pieces, lines, chars) {
  let count = 0;
  let size = 0;
  return pieces.map((piece, i) => {
    const starts = i === 0 || count >= lines || size + 1 + piece.length > chars;
    count = starts ? 1 : count + 1;
    size = starts ? piece.length : size + 1 + piece.length;
    return starts;
  });
}

/**
 * A text cut into parts of at most so many lines and characters, on line boundaries; a single line longer than a part
 * is cut by characters. There is always at least one part.
 * @param {string} text
 * @param {{lines?: number, chars?: number}} [o]
 * @returns {string[]}
 */
function splitParts(text, { lines = PART_LINES, chars = PART_CHARS } = {}) {
  const pieces = str(text).split('\n').flatMap(line => piecesOf(line, chars));
  const starts = partStarts(pieces, lines, chars);
  const firsts = starts.map((s, i) => (s ? i : -1)).filter(i => i >= 0);
  return firsts.map((from, k) => pieces.slice(from, k + 1 < firsts.length ? firsts[k + 1] : pieces.length).join('\n'));
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * When a file changed, in words: just now, minutes, hours, yesterday, days, or the date.
 * @param {number} ms the time it changed
 * @param {number} [now]
 * @returns {string} '' when the time is not known
 */
function changedText(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return '';
  const ago = now - ms;
  if (ago < MINUTE_MS) return 'Changed just now';
  if (ago < HOUR_MS) return `Changed ${plural(Math.floor(ago / MINUTE_MS), 'minute')} ago`;
  if (ago < DAY_MS) return `Changed ${plural(Math.floor(ago / HOUR_MS), 'hour')} ago`;
  if (ago < 2 * DAY_MS) return 'Changed yesterday';
  if (ago < WEEK_DAYS * DAY_MS) return `Changed ${Math.floor(ago / DAY_MS)} days ago`;
  const d = new Date(ms);
  return `Changed on ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * How big a file is, in words.
 * @param {number} bytes
 * @returns {string} '' when the size is not known
 */
function sizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < KB) return plural(Math.round(bytes), 'byte');
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / KB))} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/**
 * Whether a file's bytes read as text: no zero byte in its first part.
 * @param {Buffer} buf
 * @returns {boolean}
 */
function looksLikeText(buf) {
  return !(Buffer.isBuffer(buf) && buf.subarray(0, SNIFF_BYTES).includes(0));
}

const lowerFirst = s => (s ? s[0].toLowerCase() + s.slice(1) : s);

// One setting as a line of words: on or off, a number, the option chosen, the text, or what is shown.
function rowWords(row) {
  if (row.kind === 'toggle') return row.value === true ? 'On' : 'Off';
  if (row.kind === 'slider') return Number.isFinite(row.value) ? String(row.value) : '';
  if (row.kind === 'choice') {
    const chosen = list(row.options).find(o => isObj(o) && o.value === row.value);
    return chosen ? str(chosen.label) : 'Not chosen yet';
  }
  if (row.kind === 'text') return str(row.value) || (str(row.placeholder) ? `Not set, so ${lowerFirst(str(row.placeholder))}` : 'Not set');
  return str(row.value);
}

// A row the preferences text shows: not a button, and not a row only this computer's own page may show.
const told = r => isObj(r) && r.kind !== 'button' && r.private !== true;
const sectionLines = s => [`## ${str(s.title)}`, ...list(s.rows).filter(told).map(r => `${str(r.label)}: ${rowWords(r)}`), ''];

/**
 * Covort's settings in words, group by group and section by section, as Markdown headings and one line per setting.
 * Buttons, private rows (the live pairing code) and the Context group are left out.
 * @param {Array<{title: string, group: string, rows: object[]}>} sections what the settings model gives
 * @param {Array<{id: string, title: string}>} groups the groups, in order
 * @returns {string}
 */
function prefsText(sections, groups) {
  const all = list(sections).filter(s => isObj(s) && Array.isArray(s.rows));
  const lines = list(groups).filter(g => isObj(g) && g.id !== 'context').flatMap(g => {
    const mine = all.filter(s => s.group === g.id);
    return mine.length ? [`# ${str(g.title)}`, '', ...mine.flatMap(sectionLines)] : [];
  });
  return lines.join('\n');
}

module.exports = { MASK, PART_LINES, PART_CHARS, maskLine, maskText, splitParts, changedText, sizeText, looksLikeText, prefsText };
