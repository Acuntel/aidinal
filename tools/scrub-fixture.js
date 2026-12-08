'use strict';
// Turns a real hook input or transcript record into a fixture. User paths, session and agent ids, emails and
// tokens are replaced by made-up values. The same real value always gets the same made-up value, so ids
// still line up across fields, records and files. Made-up UUIDs start with 00000000-0000-.
// Usage: node tools/scrub-fixture.js <in.json> <out.json>   (one JSON value, or JSON lines)
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const USAGE = 'Usage: node tools/scrub-fixture.js <in.json> <out.json>';
const PLACEHOLDER_USER = 'example';
const ALLOWED_NAMES = new Set(['example', 'public', 'default']);
const UUID_PREFIX = '00000000-0000-4000-8000-';
const MADE_UP_UUID = /^00000000-0000-/i;
const AGENT_PREFIX = 'a0000';
const SALT = 'aidinal-scrub:';
const SCRUBBED = '<scrubbed>';
const JSON_INDENT = 2;
const USAGE_EXIT = 2;
const FAIL_EXIT = 1;

// ---- where a user name sits in a path

const SEP = '[\\\\/]+';
const URL_SEP = '(?:[\\\\/]|%2F|%5C)+';
const NOT_AFTER_URL = '(?<![A-Za-z0-9._~%-])';
// A drive (C:\Users\, or c%3A%5CUsers%5C in a URL), Git Bash (/c/Users/), a WSL or Cygwin mount of a drive
// (/mnt/c/Users/, /cygdrive/c/Users/, also inside a WSL share), macOS and Linux homes, and WSL shares.
const PATH_PREFIX = `(?:[A-Za-z](?::|%3A)${URL_SEP}Users${URL_SEP}|${NOT_AFTER_URL}${SEP}[A-Za-z]${SEP}Users${SEP}|${SEP}(?:mnt|cygdrive)${SEP}[A-Za-z]${SEP}Users${SEP}|${NOT_AFTER_URL}${SEP}(?:Users|home)${SEP}|${SEP}wsl(?:\\.localhost|\\$)${SEP}[^\\\\/\\s"'<>]+${SEP}home${SEP})`;
const NAME_CHAR = '[^\\s\\\\/:*?"<>|]';
const SPACED_NAME = `${NAME_CHAR}+(?: ${NAME_CHAR}+)*`;
const NAME_BEFORE_SEPARATOR = new RegExp(`${PATH_PREFIX}(${SPACED_NAME})(?=[\\\\/])`, 'giu');
const NAME_IN_QUOTES = new RegExp(`(["'])${PATH_PREFIX}(${SPACED_NAME})\\1`, 'giu');
const NAME_IS_WHOLE = new RegExp(`^${PATH_PREFIX}(${SPACED_NAME})$`, 'iu');
// In a link the separators may be encoded too (c%3A%5CUsers%5C<first>%20<last>%5Cdev), so there a name ends at
// the first encoded separator.
const ENCODED_SEP = '(?:%2F|%5C)';
const LINK_NAME = `(?:(?!${ENCODED_SEP})${NAME_CHAR})+`;
const NAME_BEFORE_ENCODED_SEPARATOR = new RegExp(`${PATH_PREFIX}(${LINK_NAME}(?: ${LINK_NAME})*)(?=${ENCODED_SEP})`, 'giu');
const SIMPLE_NAME = '[\\p{L}\\p{N}._-]+';
const ANY_USER_PATH = new RegExp(`${PATH_PREFIX}(${SIMPLE_NAME})`, 'giu');
// Claude Code names a project folder after its path with every other character as a dash: C--Users-<name> on
// Windows, and after a separator -home-<name>, -Users-<name>, -mnt-c-Users-<name> or a WSL share's
// --wsl-localhost-<distro>-home-<name>.
const WIN_PROJECT = '(?<![A-Za-z0-9])[A-Za-z]--Users-';
const UNIX_PROJECT = '(?<=[\\\\/])(?:-(?:mnt|cygdrive)-[A-Za-z]-[Uu]sers|--wsl-[A-Za-z0-9-]*?-home|-home|-Users)-';
const ANY_PROJECT_DIRS = [
  new RegExp(`${WIN_PROJECT}([A-Za-z0-9]+)`, 'g'),
  new RegExp(`${UNIX_PROJECT}([A-Za-z0-9]+)(?=[-\\\\/])`, 'g'),
];

// ---- ids, emails and secrets

const UUID = /(?<![0-9A-Fa-f])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f])/g;
const AGENT_IN_TEXT = /(?<![0-9A-Za-z])agent-([0-9a-f]{6,64})(?![0-9A-Za-z])/gi;
const AGENT_ID = /^[0-9a-z]{6,64}$/i;
const AGENT_KEYS = new Set(['agent_id', 'agentid']);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const SECRET_SHAPES = [
  { kind: 'private key block', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g, to: '<private-key>' },
  { kind: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]+/g, to: '<anthropic-key>' },
  { kind: 'sk- key', re: /\bsk-[A-Za-z0-9_-]{20,}/g, to: '<api-key>' },
  { kind: 'Stripe key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, to: '<stripe-key>' },
  { kind: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g, to: '<github-token>' },
  { kind: 'GitHub token', re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, to: '<github-token>' },
  { kind: 'npm token', re: /\bnpm_[A-Za-z0-9]{36,}/g, to: '<npm-token>' },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}/g, to: '<google-key>' },
  { kind: 'Tailscale key', re: /\btskey-[A-Za-z0-9_-]{16,}/g, to: '<tailscale-key>' },
  { kind: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, to: '<slack-token>' },
  { kind: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, to: '<aws-key>' },
  // These two keep the name in front of the value: env, credentials file, aws configure set and JSON forms.
  { kind: 'AWS secret key', re: /((?:aws_secret_access_key|secretaccesskey)(?:\\*["'])?(?:[ \t]*[:=][ \t]*|[ \t]+)(?:\\*["'])?)[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/gi, to: '$1<aws-secret>' },
  { kind: 'Aidinal voice token', re: /(\bx-aidinal-voice(?:\\*["'])?[ \t]*[:=][ \t]*(?:\\*["'])?)(?!<)[^\s"',;\\]+/gi, to: '$1<token>' },
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, to: '<jwt>' },
];
// Quotes may be escaped any number of times (JSON tool output inside a transcript line, a shell-escaped command,
// or JSON inside that again), so every rule below takes backslashes before a quote.
const ESCAPED_QUOTE = String.raw`\\*["']`;
const JOINT = String.raw`(?:${ESCAPED_QUOTE})?\s*[=:]\s*`;
// A quoted value closes on its own quote with the same escaping: the backslashes before the closing quote are
// the opening run of n plus any whole escaped backslashes at that depth (2n + 2 each). A quote escaped inside
// the value has a run of another length, so it stays inside.
const QUOTED_VALUE = String.raw`(?<open>\\*)(?<quote>["'])(?<value>[^\n]*?)(?<!\\)(?:\k<open>\k<open>\\\\)*\k<open>\k<quote>`;
// A bare value stops at a space, a separator or a quote, escaped or not, and never opens an object or a list.
const BARE_VALUE = String.raw`(?<bare>(?!${ESCAPED_QUOTE})[^\s"',;<{\[](?:(?!\\+["'])[^\s"',;])*)`;
const SECRET_VALUE = `(?:${QUOTED_VALUE}|${BARE_VALUE})`;
// After an Authorization header any value is a credential; elsewhere a scheme word counts only before something
// that looks like one (16 or more characters with a digit or mixed case), so prose about tokens stays readable.
// A value that opens an object or a list is structure, not a credential.
const AUTH_HEADER = new RegExp(String.raw`\b(?<lead>authorization${JOINT}(?:${ESCAPED_QUOTE})?)(?:(?<scheme>[a-z]+)\s+)?(?!${ESCAPED_QUOTE})[^\s"',;{[](?:(?!\\+["'])[^\s"',;])*`, 'gi');
const CREDENTIAL = '(?=[A-Za-z0-9._~+/=-]{16,})(?=[A-Za-z0-9._~+/=-]*(?:\\d|[a-z][A-Za-z0-9._~+/=-]*[A-Z]|[A-Z][A-Za-z0-9._~+/=-]*[a-z]))[A-Za-z0-9._~+/=-]+';
const SCHEME_TOKEN = new RegExp(`\\b(Bearer|bearer|BEARER|Basic|basic|BASIC|Token|token|TOKEN)(\\s+)${CREDENTIAL}`, 'g');
const URL_LOGIN = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi;
const CURL_USER = new RegExp(String.raw`(?<lead>\bcurl\b[^\n]*?\s(?:-u|--user)(?:\s+|=)?(?:${ESCAPED_QUOTE})?)[^\s"'\\:]*:(?:(?!${ESCAPED_QUOTE})\S)+`, 'gi');
const KEY_CHAR = '[A-Za-z0-9_.-]';
// After a header whose name ends in cookie (Cookie, Set-Cookie) every name=value pair is a credential; a value
// with no pairs goes whole. This rule runs last and owns these headers, so scrubbing again changes nothing.
const COOKIE_HEADER = new RegExp(String.raw`(?<lead>(?<!${KEY_CHAR})${KEY_CHAR}*?cookie(?:${ESCAPED_QUOTE})?\s*:\s*(?:${ESCAPED_QUOTE})?)(?<pairs>(?:(?!${ESCAPED_QUOTE})[^\r\n])*)`, 'gi');
const COOKIE_PAIR = /([^\s=;,]+=)([^\s;,]*)/g;
// A name holds a secret when one of these words is anywhere in it (secret covers secret key and SecretAccessKey);
// token(?!s) leaves input_tokens and max_tokens alone.
const SECRET_WORD = '(?:token(?!s)|secret|password|passwd|passphrase|api[_-]?key|access[_-]?key|signing[_-]?key|account[_-]?key|cookie|credentials?|private[_-]?key)';
// The whole name is read once from the start of its run; the lookaheads keep a long run from being read again
// from every place a word could start.
const SECRET_NAME = String.raw`(?<!${KEY_CHAR})(?=${KEY_CHAR}*?${SECRET_WORD})(?=(?<key>${KEY_CHAR}+))\k<key>`;
const NOT_COOKIE_HEADER = String.raw`(?!(?<=cookie)(?:${ESCAPED_QUOTE})?\s*:)`;
const SECRET_PAIR = new RegExp(String.raw`(?<lead>${SECRET_NAME}${NOT_COOKIE_HEADER}${JOINT})${SECRET_VALUE}`, 'gi');
// A secret given after a flag (--password <value>, --client-secret "<value>") or set by name
// (aws configure set aws_secret_access_key <value>, npm config set _authToken <value>).
const SECRET_FLAG = new RegExp(String.raw`(?<lead>(?<![\w-])--[A-Za-z0-9-]*?(?:password|passwd|passphrase|secret|token|api[-_]?key|cookie)\s+)${SECRET_VALUE}`, 'gi');
const SECRET_SETTING = new RegExp(String.raw`(?<lead>\b(?:configure|config)\s+set\s+${SECRET_NAME}\s+)${SECRET_VALUE}`, 'gi');
const SECRET_KEY = new RegExp(`${SECRET_WORD}|authorization|aidinal-voice`, 'i');
const TOKEN_VALUE = /\b(?:access|refresh)_?token(?:\\*["'])?\s*[:=]\s*\\*["'][^"'\s<>${}\\]{12,}\\*["']/i;

const digest = text => crypto.createHash('sha256').update(SALT + text).digest('hex');
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isPlaceholder = text => text.startsWith('<') && text.endsWith('>');

function emailAllowed(address, nextChar) {
  const lower = address.toLowerCase();
  if (lower === 'noreply@anthropic.com') return true;
  const domain = lower.slice(lower.indexOf('@') + 1);
  if (domain === 'example.com' || domain.endsWith('.example.com')) return true;
  return lower.startsWith('git@') && nextChar === ':';
}

// ---- walking a record without changing it

function visitTexts(value, onText, onField, ancestors = new Set()) {
  if (typeof value === 'string') return onText(value);
  if (value === null || typeof value !== 'object') return undefined;
  if (ancestors.has(value)) throw new Error('The record refers to itself, so it cannot be turned into a fixture.');
  const inner = new Set(ancestors).add(value);
  if (Array.isArray(value)) return value.forEach(item => visitTexts(item, onText, onField, inner));
  return Object.entries(value).forEach(([key, item]) => {
    onText(key);
    onField(key, item);
    visitTexts(item, onText, onField, inner);
  });
}

// NTFS, APFS and ext4 all stop a folder name at 255 characters, so a longer run is not a user name. Keeping it
// out of the known names also keeps the pattern built from them small enough to compile.
const MAX_NAME_LENGTH = 255;

function usableName(name) {
  const trimmed = name.trim();
  if (trimmed.length > MAX_NAME_LENGTH) return null;
  if (!/[\p{L}\p{N}]/u.test(trimmed) || /^%[^%]+%$/.test(trimmed)) return null;
  return ALLOWED_NAMES.has(trimmed.toLowerCase()) ? null : trimmed;
}

function localNames() {
  const names = [path.basename(os.homedir() || '')];
  try {
    names.push(os.userInfo().username);
  } catch {
    // Some systems have no user entry; the home folder name is enough.
  }
  return names;
}

function namesIn(text) {
  const whole = NAME_IS_WHOLE.exec(text);
  return [
    ...Array.from(text.matchAll(NAME_BEFORE_SEPARATOR), m => m[1]),
    ...Array.from(text.matchAll(NAME_BEFORE_ENCODED_SEPARATOR), m => m[1]),
    ...Array.from(text.matchAll(NAME_IN_QUOTES), m => m[2]),
    ...(whole ? [whole[1]] : []),
  ];
}

// The user names a record shows where they are certain: before a separator, inside quotes, or as a whole path.
function collectNames(record) {
  const found = new Map();
  const add = name => {
    const usable = name ? usableName(name) : null;
    if (usable) found.set(usable.toLowerCase(), usable);
  };
  visitTexts(record, text => namesIn(text).forEach(add), () => {});
  localNames().forEach(add);
  return [...found.values()].sort((a, b) => b.length - a.length);
}

function collectAgentIds(record) {
  const found = new Set();
  const onText = text => { for (const m of text.matchAll(AGENT_IN_TEXT)) found.add(m[1].toLowerCase()); };
  const onField = (key, item) => {
    if (AGENT_KEYS.has(key.toLowerCase()) && typeof item === 'string' && AGENT_ID.test(item)) found.add(item.toLowerCase());
  };
  visitTexts(record, onText, onField);
  return [...found].sort((a, b) => b.length - a.length);
}

function madeUpAgentId(id) {
  const made = (AGENT_PREFIX + digest(`agent:${id}`).repeat(2)).slice(0, id.length);
  return made === id ? `b${made.slice(1)}` : made;
}

function madeUpUuid(id) {
  return MADE_UP_UUID.test(id) ? id : UUID_PREFIX + digest(id.toLowerCase()).slice(0, 12);
}

function madeUpEmail(address) {
  return `person-${digest(`email:${address.toLowerCase()}`).slice(0, 6)}@example.com`;
}

// ---- the replacements

function buildContext(names, agentIds) {
  const known = names.map(escapeRegExp).join('|');
  const dashed = names.map(name => escapeRegExp(name.replace(/[^A-Za-z0-9]/g, '-'))).join('|');
  const knownFirst = (list, tail) => (list ? `(?:${list})${tail}|` : '');
  const dashedName = knownFirst(dashed, '(?![A-Za-z0-9])');
  return {
    userPath: new RegExp(`(${PATH_PREFIX})(${knownFirst(known, '(?![\\p{L}\\p{N}._-])')}${SIMPLE_NAME})`, 'giu'),
    projectDirs: [
      new RegExp(`(${WIN_PROJECT})(${dashedName}[A-Za-z0-9]+)`, 'gi'),
      new RegExp(`(${UNIX_PROJECT})(${dashedName}[A-Za-z0-9]+(?=[-\\\\/]))`, 'g'),
    ],
    agents: agentIds.length ? new RegExp(`(?<![0-9A-Za-z])(?:${agentIds.map(escapeRegExp).join('|')})(?![0-9A-Za-z])`, 'gi') : null,
  };
}

// The named groups of a replace callback come last.
const groupsOf = args => args[args.length - 1];

// The value goes; the name, the joint and the quotes stay. An empty quoted value or a placeholder stays too.
function hideValue(whole, ...args) {
  const { lead, open, quote, value, bare } = groupsOf(args);
  if (bare !== undefined) return `${lead}${SCRUBBED}`;
  return value && !isPlaceholder(value) ? `${lead}${open}${quote}${SCRUBBED}${open}${quote}` : whole;
}

function hideCookies(whole, ...args) {
  const { lead, pairs } = groupsOf(args);
  const shown = pairs.trim();
  if (!shown || isPlaceholder(shown)) return whole;
  if (!shown.includes('=')) return `${lead}${SCRUBBED}`;
  return lead + pairs.replace(COOKIE_PAIR, (pair, name, value) => (value && !isPlaceholder(value) ? `${name}${SCRUBBED}` : pair));
}

function scrubSecrets(text) {
  const typed = SECRET_SHAPES.reduce((out, shape) => out.replace(shape.re, shape.to), text);
  return typed
    .replace(AUTH_HEADER, (whole, ...args) => {
      const { lead, scheme } = groupsOf(args);
      return `${lead}${scheme ? `${scheme} ` : ''}<token>`;
    })
    .replace(SCHEME_TOKEN, (whole, word, space) => `${word}${space}<token>`)
    .replace(URL_LOGIN, (whole, scheme) => `${scheme}<user>:<password>@`)
    .replace(CURL_USER, (whole, ...args) => `${groupsOf(args).lead}<user>:<password>`)
    .replace(SECRET_FLAG, hideValue)
    .replace(SECRET_SETTING, hideValue)
    .replace(SECRET_PAIR, hideValue)
    .replace(COOKIE_HEADER, hideCookies);
}

function scrubPaths(text, context) {
  const keepOrSwap = (whole, prefix, name) => (ALLOWED_NAMES.has(name.toLowerCase()) ? whole : prefix + PLACEHOLDER_USER);
  return context.projectDirs.reduce((out, re) => out.replace(re, keepOrSwap), text.replace(context.userPath, keepOrSwap));
}

function scrubText(text, context) {
  const withoutSecrets = scrubSecrets(text);
  const withoutEmails = withoutSecrets.replace(EMAIL, (address, offset, whole) => (
    emailAllowed(address, whole.charAt(offset + address.length)) ? address : madeUpEmail(address)));
  const withoutPaths = scrubPaths(withoutEmails, context);
  const withoutAgents = context.agents ? withoutPaths.replace(context.agents, id => madeUpAgentId(id.toLowerCase())) : withoutPaths;
  return withoutAgents.replace(UUID, madeUpUuid);
}

function copyWith(value, context, ancestors) {
  if (typeof value === 'string') return scrubText(value, context);
  if (value === null || typeof value !== 'object') return value;
  if (ancestors.has(value)) throw new Error('The record refers to itself, so it cannot be turned into a fixture.');
  const inner = new Set(ancestors).add(value);
  if (Array.isArray(value)) return value.map(item => copyWith(item, context, inner));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const secret = SECRET_KEY.test(key) && typeof item === 'string' && item !== '' && !isPlaceholder(item);
    return [scrubText(key, context), secret ? SCRUBBED : copyWith(item, context, inner)];
  }));
}

/**
 * A copy of a hook input or transcript record (or an array of them) with user paths, session and agent ids,
 * emails and tokens replaced by made-up values. The input is not changed.
 * @param {unknown} record parsed JSON
 * @returns {unknown}
 */
function scrub(record) {
  const context = buildContext(collectNames(record), collectAgentIds(record));
  return copyWith(record, context, new Set());
}

/**
 * What a fixture's text still holds that it must not: secrets, real emails, real UUIDs and user paths.
 * @param {string} text
 * @returns {string[]} one plain description per kind found, empty when the text is clean
 */
function findProblems(text) {
  const kinds = SECRET_SHAPES.filter(shape => new RegExp(shape.re.source, shape.re.flags.replace('g', '')).test(text)).map(shape => shape.kind);
  if (TOKEN_VALUE.test(text)) kinds.push('a token value');
  if (Array.from(text.matchAll(EMAIL)).some(m => !emailAllowed(m[0], text.charAt(m.index + m[0].length)))) kinds.push('an email address');
  if (Array.from(text.matchAll(UUID)).some(m => !MADE_UP_UUID.test(m[0]))) kinds.push('a real UUID');
  const names = [
    ...Array.from(text.matchAll(ANY_USER_PATH), m => m[1]),
    ...ANY_PROJECT_DIRS.flatMap(re => Array.from(text.matchAll(re), m => m[1])),
  ];
  if (names.some(name => !ALLOWED_NAMES.has(name.toLowerCase()))) kinds.push('a user path');
  return [...new Set(kinds)];
}

// ---- the command line

function parseRecords(text) {
  const body = text.replace(/^\u{FEFF}/u, '');
  try {
    return { records: [JSON.parse(body)], lines: false };
  } catch {
    // Not one JSON value; it may be JSON lines, one record per line.
  }
  const lines = body.split(/\r?\n/).filter(line => line.trim());
  if (!lines.length) return { error: 'the file is empty.' };
  try {
    return { records: lines.map(line => JSON.parse(line)), lines: true };
  } catch (error) {
    return { error: `${error.message}.` };
  }
}

function render(parsed, scrubbed) {
  if (parsed.lines) return `${scrubbed.map(record => JSON.stringify(record)).join('\n')}\n`;
  return `${JSON.stringify(scrubbed[0], null, JSON_INDENT)}\n`;
}

function scrubFile(input, io) {
  let text;
  try {
    text = io.read(input, 'utf8');
  } catch (error) {
    return { error: `The input file could not be read: ${input} (${error.code || error.message}).` };
  }
  const parsed = parseRecords(text);
  if (parsed.error) return { error: `The input is not JSON or JSON lines: ${parsed.error}` };
  try {
    const body = render(parsed, scrub(parsed.records));
    const problems = findProblems(body);
    if (problems.length) return { error: `The scrubbed output still holds ${problems.join(', ')}, so nothing was written. Remove it from the input by hand and run this again.` };
    return { body, count: parsed.records.length };
  } catch (error) {
    // A record that refers to itself, or one nested deeper than the stack allows.
    return { error: `The input could not be scrubbed: ${error.message.replace(/\.$/, '')}.` };
  }
}

/**
 * The command line: node tools/scrub-fixture.js <in.json> <out.json>
 * @param {string[]} argv the two paths
 * @param {{ read: Function, write: Function, out: { write: Function }, err: { write: Function } }} [io]
 * @returns {number} the exit code
 */
function main(argv, io = { read: fs.readFileSync, write: fs.writeFileSync, out: process.stdout, err: process.stderr }) {
  if (!Array.isArray(argv) || argv.length !== 2) {
    io.err.write(`${USAGE}\nIt reads a hook input or transcript record, as JSON or JSON lines, and writes a fixture with made-up values.\n`);
    return USAGE_EXIT;
  }
  const [input, output] = argv;
  const result = scrubFile(input, io);
  if (result.error) {
    io.err.write(`${result.error}\n`);
    return FAIL_EXIT;
  }
  try {
    io.write(output, result.body);
  } catch (error) {
    io.err.write(`The fixture could not be written to ${output} (${error.code || error.message}).\n`);
    return FAIL_EXIT;
  }
  io.out.write(`Wrote ${result.count} scrubbed record${result.count === 1 ? '' : 's'} to ${output}.\n`);
  return 0;
}

module.exports = { scrub, findProblems, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
