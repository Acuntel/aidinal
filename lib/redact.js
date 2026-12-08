'use strict';
// Keeps private text and code out of anything that leaves the computer. A text is judged whole before it is clipped,
// so a clipped piece of a key never passes for plain words; absolute paths become their last part; text that reads
// as code is dropped. Every rule is linear in the length of its input: a run is tried only from where it starts, and
// open-ended scans are bounded, so a long unbroken run (a minified file, a base64 blob) cannot stall a hook.

// One letter of each key prefix sits in brackets so this file never holds a literal the repo's secret scan looks for.
// The one table of secret shapes: looksSecret, the fixture scrubber (tools/scrub-fixture.js) and the repo's secret
// scan (test/no-secrets.test.js) all read it, so no two checks drift apart. `to` is what the scrubber writes in a
// shape's place ($1 keeps the name before the value); a shape without one is only looked for. Every shape starts at
// a fixed word or where its run starts.
const SECRET_SHAPES = Object.freeze([
  { kind: 'private key block', re: /-{5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-{5}[\s\S]*?(?:-{5}END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-{5}|$)/g, to: '<private-key>' },
  { kind: 'Anthropic key', re: /\bs[k]-ant-[A-Za-z0-9_-]{8,}/g, to: '<anthropic-key>' },
  { kind: 'sk- key', re: /\bs[k]-[A-Za-z0-9_-]{20,}/g, to: '<api-key>' },
  { kind: 'Stripe key', re: /\b[rs][k]_(?:live|test)_[A-Za-z0-9]{16,}/g, to: '<stripe-key>' },
  { kind: 'GitHub token', re: /\bg[h][pousr]_[A-Za-z0-9]{20,}/g, to: '<github-token>' },
  { kind: 'GitHub token', re: /\bgithu[b]_pat_[A-Za-z0-9_]{20,}/g, to: '<github-token>' },
  { kind: 'npm token', re: /\bnp[m]_[A-Za-z0-9]{36,}/g, to: '<npm-token>' },
  { kind: 'Google API key', re: /\bAI[z]a[0-9A-Za-z_-]{35}/g, to: '<google-key>' },
  { kind: 'Tailscale key', re: /\btske[y]-[A-Za-z0-9_-]{16,}/g, to: '<tailscale-key>' },
  { kind: 'Slack token', re: /\bxo[x][abprs]-[A-Za-z0-9-]{10,}/g, to: '<slack-token>' },
  { kind: 'AWS access key', re: /\bA[KS]IA[0-9A-Z]{16}\b/g, to: '<aws-key>' },
  { kind: 'AWS secret key', re: /((?:aws_secret_access_key|secretaccesskey)(?:\\*["'])?(?:[ \t]*[:=][ \t]*|[ \t]+)(?:\\*["'])?)[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/gi, to: '$1<aws-secret>' },
  { kind: 'Aidinal voice token', re: /(\bx-aidinal-voice(?:\\*["'])?[ \t]*[:=][ \t]*(?:\\*["'])?)(?!<)[^\s"',;\\]+/gi, to: '$1<token>' },
  { kind: 'JWT', re: /(?<![A-Za-z0-9_-])e[y]J[A-Za-z0-9_-]{4,}\.e[y]J[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, to: '<jwt>' },
  // Quotes may be escaped any number of times: JSON tool output inside a transcript line, or inside that again.
  { kind: 'token value', re: /\b(?:access|refresh)_?token(?:\\*["'])?\s*[:=]\s*\\*["'][^"'\s<>${}\\]{12,}\\*["']/gi },
].map(shape => Object.freeze(shape)));
// A test of a global regex moves its lastIndex, so looksSecret tests copies without the g.
const SHAPE_TESTS = SECRET_SHAPES.map(shape => new RegExp(shape.re.source, shape.re.flags.replace('g', '')));
// A secret's name, alone or fused to other words (PGPASSWORD, ADMIN_TOKEN, dbPassword, "password", env['DB_PASSWORD']),
// then its value, or a long value with a digit after a space. Names are tried only where a word starts.
const SECRET_WORD = String.raw`(?:pass(?:word|wd)|pwd|secret(?:[_-]?key)?|token|(?:api|access|private)[_-]?key)`;
const NAME_CLOSE = String.raw`[\\"'\])]*`;
const SECRET_VALUE = String.raw`(?:\s*[:=]\s*\S|\s+(?=\S{16})\S*\d)`;
const SECRET_PATTERNS = [
  ...SHAPE_TESTS,
  new RegExp(String.raw`(?<![A-Za-z0-9_])[A-Za-z0-9_]*?` + SECRET_WORD + NAME_CLOSE + SECRET_VALUE, 'i'),
];
const LONG_TOKEN = /[A-Za-z0-9+=_-]{32,}/g;
// A standalone 40-character run (an AWS secret access key, also after '=' or starting with '/') or three dot-joined
// runs (a bot token), even at a sentence's end; a dot before an extension makes a file name, and a path whose parts
// all read as words is a path.
const KEY_SHAPES = [/(?<![A-Za-z0-9/+._-])[A-Za-z0-9/+]{40}(?!\.?[A-Za-z0-9/+=_-])/g,
  /(?<![A-Za-z0-9._-])[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{20,}(?!\.?[A-Za-z0-9_-])/g];
const plainPath = t => { const parts = t.split('/').filter(Boolean); return parts.length > 1 && parts.every(p => /^[A-Z]*[a-z]*(?:[A-Z][a-z]+)*[A-Z]*\d*$/.test(p)); };
// An email address, tried only where its name starts (the scrubber and the repo scan use it too).
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ALLOWED_EMAIL = /^(?:noreply@anthropic\.com|[^@]+@example\.com)$/i;
const CODE_PATTERNS = [
  /`/, /[{}]/, /=>/, /\b\w+\((?!s\))/, /;\s*$/m, /<\/?[a-z][\w-]*(?:\s[^<>]*)?>/i, /\$\(/, /&&|\|\|/, /^\s*[$>#]\s+\S/,
  /(?:^|\s)--?[a-z][\w-]*/, /\b(?:const|let|var)\s+\w+\s*=/, /\bfunction\s*\w*\s*\(/, /\bimport\s+[\w{*][^\n]{0,200}\bfrom\b/,
  /\bexport\s+(?:default|const|function|class)\b/, /\bdef\s+\w+\s*\(/, /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n]{0,200}\b(?:FROM|INTO|SET|WHERE)\b/,
  /\bgit\s+(?:push|pull|commit|checkout|reset|rebase|merge|clone|add|rm|stash|log|diff|status|fetch|branch|tag|revert|switch|restore|clean|cherry-pick)\b/,
  /\bnpm\s+(?:run|test|install|i|ci|publish|start|exec|update|uninstall)\b/, /\b(?:npx|yarn|pnpm|docker|kubectl|curl|wget|sudo|winget|choco)\s+\S/,
  /\bpip3?\s+install\b/, /\bpython3?\s+(?:-m\s+\w|[\w./\\-]+\.py\b)/, /\bnode\s+[\w./\\-]+\.[cm]?js\b/,
];
// A start, folders that may hold single spaces but no colon (so a later drive stays out), the last part.
const WIN_PATH = /(?:(?<![A-Za-z])[A-Za-z]:|\\\\[^\\\s]+|(?<!\S)~|%[A-Za-z_]+%)[\\/]+(?:[^\s"'<>|\\/:]+(?: [^\s"'<>|\\/:]+)*[\\/]+)*[^\s"'<>|\\/]*/g;
const POSIX_PATH = /(^|[\s("'=])\/+(?:[^\s/"'<>]+(?: [^\s/"'<>]+)*\/+)+[^\s/"'<>]*/g;
const HOME_PARENT = /^(?:users|home)$/i;
// keep() judges this much past the cut, so a key that starts before the cut is seen whole.
const KEEP_MARGIN = 400;
// safeText() judges this much of a text: four times what it shows, and a little more.
const SAFE_FACTOR = 4;
const SAFE_EXTRA = 200;

// The last part of an absolute path; nothing when it ends at a home folder (right under Users or home).
function lastPart(p) {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length >= 2 && HOME_PARENT.test(parts[parts.length - 2]) ? '' : parts.pop() || '';
}

/**
 * One line of at most n characters: whitespace runs become one space, and a longer text ends in an ellipsis.
 * @param {*} s text or a number; anything else gives ''
 * @param {number} n
 * @returns {string}
 */
function clip(s, n) {
  const text = (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/\s+/g, ' ').trim();
  return text.length > n ? text.slice(0, Math.max(0, n - 1)).trimEnd() + '…' : text;
}

// A long run of letters and digits looks like a key, unless it is words and numbers joined by '_' or '-'
// (a migration such as 20241201123456_add_estimates_table).
const joinedWords = t => /[_-]/.test(t) && t.split(/[_-]+/).every(p => /^(?:\d*|[A-Za-z]*)$/.test(p));
const keyLike = t => /\d/.test(t) && /[A-Za-z]/.test(t) && !joinedWords(t);
const mixedCase = t => /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t);

/**
 * True when the text holds something that looks like a key, token, password, private key or real email address.
 * @param {*} s
 * @returns {boolean}
 */
function looksSecret(s) {
  const text = String(s || '');
  if (SECRET_PATTERNS.some(p => p.test(text))) return true;
  if ((text.match(LONG_TOKEN) || []).some(keyLike)) return true;
  if (KEY_SHAPES.some(p => (text.match(p) || []).some(t => mixedCase(t) && !plainPath(t)))) return true;
  return (text.match(EMAIL) || []).some(e => !ALLOWED_EMAIL.test(e));
}

/**
 * True when the text reads as code or a command rather than plain words.
 * @param {*} s
 * @returns {boolean}
 */
function looksLikeCode(s) {
  const text = String(s || '');
  return CODE_PATTERNS.some(p => p.test(text));
}

/**
 * The text with every absolute path turned into its last part, so no user folder leaves the computer.
 * @param {*} s
 * @returns {string}
 */
function stripPaths(s) {
  return String(s || '')
    .replace(WIN_PATH, m => lastPart(m))
    .replace(POSIX_PATH, (m, lead) => lead + lastPart(m.slice(lead.length)));
}

/**
 * The text clipped to n characters, or '' when it holds anything secret-looking. The text is judged before it is
 * clipped, so a key cut in two is still caught.
 * @param {*} s
 * @param {number} n
 * @returns {string}
 */
function keep(s, n) {
  const whole = clip(s, n + KEEP_MARGIN);
  return !whole || looksSecret(whole) ? '' : clip(whole, n);
}

/**
 * One line of plain words for anything that may be published: no path, code or secret. The text is judged before
 * and after its paths are cut, so a key that looks like a path is caught too.
 * @param {*} s
 * @param {number} n
 * @returns {string}
 */
function safeText(s, n) {
  const raw = clip(s, SAFE_FACTOR * n + SAFE_EXTRA);
  if (!raw || looksSecret(raw)) return '';
  const text = stripPaths(raw);
  if (!text || looksSecret(text) || looksLikeCode(text)) return '';
  return clip(text, n);
}

module.exports = { clip, keep, safeText, stripPaths, looksSecret, looksLikeCode, SECRET_SHAPES, EMAIL };
