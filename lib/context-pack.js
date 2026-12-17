'use strict';
// A workspace's context: how the company builds, written by the people in it. It is every .md or .txt file in the
// private repo's context/ folder (written with git from anywhere), then each member's own
// people/<id>/workspace-context/ folder (written only from that person's Covort), then the files this computer keeps
// in its pending folder until the workspace is connected. Here they are found and checked (names, sizes, secrets,
// characters no one can see, at most 40), and rendered three ways: the whole pack on disk, the capped section a
// workspace orb's rules file ends with, and the short digest an orb outside every workspace gets. Code only, no model.
// Reads go through the fs it is given; it writes nothing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SECRET_SHAPES } = require('./redact.js');
const { HIDDEN } = require('./hook-prewrite.js');
const { PERSON } = require('./mailbox.js');

const NAME = /^[a-z0-9][a-z0-9-]{0,60}\.(md|txt)$/;
const CANDIDATE = /\.(md|txt)$/i;
const ROOT_FOLDER = 'context';
const OWN_FOLDER = 'workspace-context';
const LIMITS = Object.freeze({ fileBytes: 256 * 1024, files: 40, title: 80, section: 24000, digest: 1500, packChars: 1024 * 1024, checkBytes: 1024 * 1024 });
const NAMES_MAX = 200;                                     // names looked at in one folder, so a flood of files costs little
const SLUG_MAX = 61;
const HEADINGS_SHOWN = 8;
const HEADING_MAX = 40;
const SENTENCE_MAX = 160;
const SENTENCE_SHORT = 80;
// A heading is read with a plain loop, never a backtracking pattern: a teammate's file is read on the main process at
// every sync, so no line of it may cost more than linear time (security review S2).
const HEADING_START = /^(#{1,6})[ \t]+/;
const HEADING_LINE_MAX = 1000;                             // a longer line is text, never a heading
const HEADING_TAIL = ' \t#';
const HASH = 35;                                           // '#'
const SPACE = 32;
const KEY_RUN_LONG = 256;
const CREDENTIAL_MIN = 9;                                  // the shortest text that can hold one (x://a:b@c)                                  // a run this long with small and capital letters and digits is a key
const LINE_SLICE = 4096;                                   // a long line is checked for credentials in slices this long
const SPLIT_LINES = 3;                                     // a credential may be split over this many lines
const SLICE_OVERLAP = 512;                                 // that overlap, so a credential across an edge is still found
const FENCE = /^\s*(```|~~~)/;
const TITLE_LINE = /^#[ \t]+\S/;                        // a text that starts with its own title (a level-one heading)
const SENTENCE_END = /[.?](?=\s|$)/;
// The credential check for context files, narrower than lib/redact.js looksSecret: a know-how file names accounts and
// emails and says "password" in plain sentences, and must still be read. Only real credential shapes count: the known
// key and token prefixes and private key blocks (redact's own table), a long run that reads as a random key, a
// connection string carrying a password, and an environment line giving a secret name a value. Placeholders never do.
const KNOWN_SHAPES = SECRET_SHAPES.map(shape => new RegExp(shape.re.source, shape.re.flags.replace('g', '')));
const KEY_RUN = /[A-Za-z0-9+/=_-]{32,}/g;
const KEY_PIECE = 4;                                       // a random key's pieces (case and digit runs) average this or less
const CONNECTION = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@]+:([^\s@/]+)@[^\s/]+/gi;
const ENV_SECRET = /\b(?:[A-Z0-9]+_)*(?:PASSWORD|PASSWD|SECRET(?:_KEY)?|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)(?:_[A-Z0-9]+)*\s*[:=]\s*["']?([^\s"'`]{8,})/g;
const PLACEHOLDER = /^(?:<[^>]*>|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|%[A-Za-z_]+%|x{3,}|\*{3,}|\.{3,}|password|passwd|pass|pwd|secret|changeme|your\w*|example\w*)$/i;
// Letters NFKD does not take apart, so a Polish or Nordic title still names its file.
const LETTERS = Object.freeze({ ł: 'l', Ł: 'l', đ: 'd', Đ: 'd', ø: 'o', Ø: 'o', æ: 'ae', Æ: 'ae', œ: 'oe', Œ: 'oe', ß: 'ss', þ: 'th', Þ: 'th' });

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const oneLine = s => str(s).replace(/\s+/g, ' ').trim();
// The first n characters, ending after the last whole word.
const cut = (s, n) => {
  if (s.length <= n) return s;
  return /\s/.test(s[n]) ? s.slice(0, n).trimEnd() : s.slice(0, n).replace(/\s+\S*$/, '');
};
const joined = items => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '');
const plainText = text => str(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/**
 * A short fingerprint of a text.
 * @param {string} text
 * @returns {string} 16 hex characters
 */
function hashOf(text) {
  return crypto.createHash('sha256').update(str(text)).digest('hex').slice(0, 16);
}

// The lines of a text with whether each sits inside a fenced code block.
function linesOf(text) {
  let fenced = false;
  let at = 0;
  return plainText(text).split('\n').map(line => {
    const row = { line, at, fenced: fenced || FENCE.test(line) };
    if (FENCE.test(line)) fenced = !fenced;
    at += line.length + 1;
    return row;
  });
}

/**
 * A Markdown heading line's level and words, closing hashes and spaces dropped; null for any other line, and for a line
 * over 1,000 characters. Linear in the line's length.
 * @param {string} line
 * @returns {{level: number, text: string}|null}
 */
function headingOf(line) {
  const s = str(line);
  if (s.length > HEADING_LINE_MAX) return null;
  const m = HEADING_START.exec(s);
  if (!m || m[0].length >= s.length) return null;
  let end = s.length;
  while (end > m[0].length && HEADING_TAIL.includes(s[end - 1])) end -= 1;
  return { level: m[1].length, text: s.slice(m[0].length, Math.max(end, m[0].length + 1)) };
}

const isHeading = line => headingOf(line) !== null;

// Every heading outside fenced code with where its line starts, in one pass (a line that does not start with # costs
// one character's look).
function allHeadings(text) {
  const out = [];
  let fenced = false;
  let at = 0;
  for (const line of plainText(text).split('\n')) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced && line.charCodeAt(0) === HASH) {
      const h = headingOf(line);
      if (h) out.push({ level: h.level, text: oneLine(h.text), at });
    }
    at += line.length + 1;
  }
  return out;
}

const titleIn = all => all.find(h => h.level === 1) || null;

function titleFrom(h, name) {
  if (h && h.text) return cut(h.text, LIMITS.title);
  const words = str(name).replace(CANDIDATE, '').replace(/[-_]+/g, ' ').trim();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}` : 'Untitled';
}

/**
 * A file's title: its first level-one heading, else its name in words.
 * @param {string} text
 * @param {string} name the file name, such as how-we-ship.md
 * @returns {string}
 */
function titleOf(text, name) {
  return titleFrom(titleIn(allHeadings(text)), name);
}

const withoutTitle = all => { const title = titleIn(all); return all.filter(h => !title || h.at !== title.at); };

/**
 * A file's headings outside fenced code, without its title heading, each with where its line starts.
 * @param {string} text
 * @returns {{level: number, text: string, at: number}[]}
 */
function headingsOf(text) {
  return withoutTitle(allHeadings(text));
}

// One part of a path read as words: capitals, then small letters, then words that each start with one capital, then
// capitals and digits (Estimates, roomScan, HTTPServer2). Read run by run, in linear time.
function wordsPart(p) {
  const letters = p.replace(/\d+$/, '');
  if (/[^A-Za-z]/.test(letters)) return false;
  const runs = letters.match(/[A-Z]+|[a-z]+/g) || [];
  let i = 0;
  if (i < runs.length && /^[A-Z]/.test(runs[i])) i += 1;
  if (i < runs.length && /^[a-z]/.test(runs[i])) i += 1;
  while (i + 1 < runs.length && runs[i].length === 1) i += 2;  // a capital and the small letters after it
  return i >= runs.length || (i === runs.length - 1 && /^[A-Z]/.test(runs[i]));
}

// A path whose parts all read as words, and words joined by _ or -, are names, never keys.
const plainPath = t => { const parts = t.split('/').filter(Boolean); return parts.length > 1 && parts.every(wordsPart); };
const joinedWords = t => /[_-]/.test(t) && t.split(/[_-]+/).every(p => /^(?:\d*|[A-Za-z]*)$/.test(p));

// A run that reads as a random key: small and capital letters and digits, in short pieces, and not a name.
function keyRun(t) {
  if (!/[a-z]/.test(t) || !/[A-Z]/.test(t) || !/\d/.test(t)) return false;
  if (t.length > KEY_RUN_LONG) return true;                // never a name, and plainPath would cost too much on it
  if (plainPath(t) || joinedWords(t)) return false;
  const pieces = t.match(/[A-Z]?[a-z]+|[A-Z]+|\d+|[^A-Za-z0-9]+/g) || [];
  return pieces.length * KEY_PIECE > t.length;
}

const valuesOf = (text, re) => [...text.matchAll(re)].map(m => m[1]);
const realValue = v => !PLACEHOLDER.test(v);

/**
 * True when the text holds a real credential: a known key or token shape, a private key block, a random-looking key,
 * a connection string with a password, or a secret name given a value. Emails and words never count.
 * @param {string} text
 * @returns {boolean}
 */
function holdsCredential(text) {
  const t = str(text);
  if (t.length < CREDENTIAL_MIN) return false;
  if (KNOWN_SHAPES.some(re => re.test(t))) return true;
  if ((t.match(KEY_RUN) || []).some(keyRun)) return true;
  if (valuesOf(t, CONNECTION).some(realValue)) return true;
  return valuesOf(t, ENV_SECRET).some(v => realValue(v) && (/\d/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v))));
}

// A line checked for credentials: whole when short, else in overlapping slices, so a very long line costs linear time.
function lineHolds(line) {
  if (line.length <= LINE_SLICE) return holdsCredential(line);
  for (let at = 0; at < line.length; at += LINE_SLICE - SLICE_OVERLAP) {
    if (holdsCredential(line.slice(at, at + LINE_SLICE))) return true;
  }
  return false;
}

// Whether a credential starts on line i: on the line itself, or split over it and the lines after it (DB_PASSWORD=
// then the value on the next line), when the lines after it do not hold it alone.
// Only a name and its value split at their : or = can be (the shapes on one line need no line break), so only a line
// that ends with one, or whose next line starts with one, is read with the lines after it.
const SPLIT_BEFORE = /[:=]\s*$/;
const SPLIT_AFTER = /^\s*[:=]/;

function startsAt(lines, i) {
  if (lineHolds(lines[i])) return true;
  const rest = lines.slice(i + 1, i + SPLIT_LINES);
  if (!rest.length || !lines[i].trim() || !(SPLIT_BEFORE.test(lines[i]) || SPLIT_AFTER.test(rest[0]))) return false;
  const joined = [lines[i], ...rest].join('\n');
  return joined.length <= LINE_SLICE && holdsCredential(joined) && !holdsCredential(rest.join('\n'));
}

/** The line number (from 1) of the first line a credential starts on, or 0. */
function secretLine(text) {
  const lines = plainText(text).split('\n');
  for (let i = 0; i < lines.length; i += 1) if (startsAt(lines, i)) return i + 1;
  return 0;
}

// ---------- finding the files ----------

function namesIn(dir, fsx) {
  if (!path.isAbsolute(str(dir))) return [];
  try {
    return fsx.readdirSync(dir, { withFileTypes: true }).filter(d => d.isFile() && CANDIDATE.test(d.name)).map(d => d.name).sort();
  } catch {
    return [];
  }
}

/**
 * True when no folder on the way from root down to rel is a link (a symlink or a junction), so nothing a teammate
 * commits as a link leads a read or a write out of the copy. A folder not there yet is no link.
 * @param {string} root
 * @param {string} rel
 * @param {object} [fsx]
 * @returns {boolean}
 */
function linkFree(root, rel, fsx = fs) {
  if (typeof fsx.lstatSync !== 'function') return true;
  const steps = str(rel).split(/[\\/]+/).filter(Boolean);
  for (let i = 1; i <= steps.length; i += 1) {
    let st;
    try { st = fsx.lstatSync(path.join(root, ...steps.slice(0, i))); } catch { return true; }
    if (st.isSymbolicLink()) return false;
  }
  return true;
}

function sourcesOf({ main, members, pending, me }) {
  const person = isObj(me) ? me : {};
  const root = path.isAbsolute(str(main)) ? [{ dir: path.join(main, ROOT_FOLDER), rel: ROOT_FOLDER, under: ROOT_FOLDER, origin: 'workspace', who: null }] : [];
  const folderOf = m => ({ dir: path.join(main, 'people', m.id, OWN_FOLDER), rel: `people/${m.id}/${OWN_FOLDER}`, under: path.join('people', m.id, OWN_FOLDER), origin: 'person', who: m });
  const people = root.length ? list(members).filter(m => isObj(m) && PERSON.test(str(m.id))).map(folderOf) : [];
  const waiting = path.isAbsolute(str(pending)) ? [{ dir: pending, rel: 'pending', origin: 'pending', who: person }] : [];
  return [...root, ...people, ...waiting];
}

function baseOf(src, name) {
  const who = src.who || {};
  return { id: `${src.rel}/${name}`, rel: `${src.rel}/${name}`, name, file: path.join(src.dir, name), origin: src.origin, by: str(who.id), byName: str(who.name), byColor: str(who.color) };
}

// One candidate file read and checked: {file} when it may be used, {skip} when it may not.
function readOne(src, name, fsx) {
  const base = baseOf(src, name);
  const { file } = base;
  if (!NAME.test(name)) return { skip: { ...base, why: 'name' } };
  let text;
  try {
    const st = fsx.statSync(file);
    if (st.size > LIMITS.fileBytes) return { skip: { ...base, why: 'big' } };
    text = plainText(fsx.readFileSync(file, 'utf8'));
  } catch (e) {
    return { skip: { ...base, why: 'unreadable', error: String((e && e.code) || (e && e.message) || e) } };
  }
  const hash = hashOf(text);
  if (HIDDEN.test(text)) return { skip: { ...base, why: 'hidden', hash } };
  const line = secretLine(text);
  if (line) return { skip: { ...base, why: 'secret', hash, line } };
  const all = allHeadings(text);
  return { file: { ...base, text, title: titleFrom(titleIn(all), name), headings: withoutTitle(all), hash, size: text.length } };
}

/**
 * Every context file of a workspace in pack order, and those left out with why ('link' for a folder, 'name', 'big',
 * 'unreadable', 'hidden', 'secret' or 'many', past the 40th, which is never read). At most 200 names a folder.
 * @param {{main: string, members: {id: string, name: string, color: string}[], pending: string, me: object}} where
 *   main is the copy of the main branch ('' when not connected); pending is this computer's pending folder
 * @param {object} [fsx] the fs to read through
 * @returns {{files: object[], skipped: object[]}}
 */
function find(where, fsx = fs) {
  const w = isObj(where) ? where : {};
  const sources = sourcesOf(w);
  const linked = sources.filter(src => src.under && !linkFree(w.main, src.under, fsx));
  const linkSkips = linked.map(src => ({ ...baseOf(src, ''), why: 'link' }));
  const candidates = sources.filter(src => !linked.includes(src)).flatMap(src => namesIn(src.dir, fsx).slice(0, NAMES_MAX).map(name => ({ src, name })));
  return candidates.reduce((acc, { src, name }) => {
    if (acc.files.length >= LIMITS.files && NAME.test(name)) return { ...acc, skipped: [...acc.skipped, { ...baseOf(src, name), why: 'many' }] };
    const r = readOne(src, name, fsx);
    return r.skip ? { ...acc, skipped: [...acc.skipped, r.skip] } : { ...acc, files: [...acc.files, r.file] };
  }, { files: [], skipped: linkSkips });
}

/**
 * The context files in a folder the credential check refuses, by name, and any too big to check (over 1 MB), so the
 * people sync can keep them on this computer. Every .md or .txt file counts, whatever its name.
 * @param {string} dir a full folder path
 * @param {object} [fsx]
 * @returns {string[]}
 */
function refused(dir, fsx = fs) {
  return namesIn(dir, fsx).filter(name => {
    const file = path.join(dir, name);
    try {
      if (fsx.statSync(file).size > LIMITS.checkBytes) return true;
      return secretLine(fsx.readFileSync(file, 'utf8')) > 0;
    } catch {
      return false;
    }
  });
}

// A file of the person's own folder as a line of the copy's .git/info/exclude (security review S7): a plain name
// (NAME) as it is; any other name with the characters git reads as a pattern escaped, so the line names that one file
// and no other; '' for a name a line cannot hold (a line break or another control character, a folder) or a path
// outside a person's own context folder.
const OWN_FILE = /^people\/[a-z][a-z0-9-]{0,31}\/workspace-context\/([^/]+)$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * @param {string} rel the file's path in the copy, such as people/sam/workspace-context/keys.md
 * @returns {string}
 */
function excludeLine(rel) {
  const m = OWN_FILE.exec(str(rel));
  if (!m || CONTROL.test(m[1]) || m[1] === '.' || m[1] === '..') return '';
  if (NAME.test(m[1])) return `/${rel}`;
  const escaped = m[1].replace(/[\\*?[\]]/g, c => `\\${c}`).replace(/ +$/, spaces => '\\ '.repeat(spaces.length));
  return `/${rel.slice(0, rel.length - m[1].length)}${escaped}`;
}

// ---------- adding ----------

function slugOf(title) {
  const ascii = [...title].map(c => LETTERS[c] || c).join('').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const slug = ascii.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
  return slug || `context-${hashOf(title).slice(0, 6)}`;
}

/**
 * Checks a title and text a person adds, and gives the file name and the text to save: the title on top as a heading
 * unless the text starts with one.
 * @param {{title: string, text: string}} input
 * @returns {{ok: true, name: string, title: string, body: string}|{ok: false, why: string}}
 */
function checkAdd(input) {
  const o = isObj(input) ? input : {};
  const title = oneLine(o.title);
  const text = plainText(o.text).trimEnd();              // never /\s+$/: quadratic on a long run of spaces mid-text
  if (!title || title.length > LIMITS.title) return { ok: false, why: 'Give it a title of at most 80 characters.' };
  if (!text.trim()) return { ok: false, why: 'Paste the text to add first.' };
  if (Buffer.byteLength(text, 'utf8') > LIMITS.fileBytes - LIMITS.title - 4) return { ok: false, why: 'That text is longer than 256 KB, so it was not added. Split it into smaller files.' };
  if (HIDDEN.test(title) || HIDDEN.test(text)) return { ok: false, why: 'That text holds characters no one can see, so it was not added. Paste it again as plain text.' };
  if (holdsCredential(title)) return { ok: false, why: 'The title looks like a key, a token or a password, so it was not added.' };
  const line = secretLine(text);
  if (line) return { ok: false, why: `Line ${line} looks like a key, a token or a password, so it was not added. Take it out, then add it again.` };
  const first = text.split('\n').find(l => l.trim()) || '';
  const body = TITLE_LINE.test(first.trim()) ? `${text.trim()}\n` : `# ${title}\n\n${text.trim()}\n`;
  return { ok: true, name: `${slugOf(title)}.md`, title, body };
}

// ---------- rendering ----------

function sourceLine(f) {
  if (f.origin === 'person') return `File: ${f.rel}, added by ${f.byName || f.by}.`;
  if (f.origin === 'pending') return `File: ${f.name}, added by ${f.byName || 'you'}, only on this computer so far.`;
  return `File: ${f.rel}, written into the private repo.`;
}

// A context file's text as orbs are given it (security review S3): it cannot pass for the rules file's own structure.
// Every heading moves down by levels (never past ######): # headings, indented ones too, and in code as well; an
// underline that would make the line above it a heading is escaped; a line that starts with File: is quoted; and a
// code fence left open is closed by a fence of its own kind and length. Each line is read once, in linear time.
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const SOURCE_LIKE = /^(\s*)(File:)/i;

function deeper(line, levels) {
  if (line.charCodeAt(0) !== HASH && line.charCodeAt(0) !== SPACE) return line;
  const m = ATX.exec(line);
  return m ? '#'.repeat(Math.min(6, m[1].length + levels)) + line.slice(m[0].length) : line;
}
const quoted = line => (/^\s*f/i.test(line) ? line.replace(SOURCE_LIKE, '$1> $2') : line);
const opensFence = (m, line) => Boolean(m) && !(m[1][0] === '`' && line.slice(m[0].length).includes('`'));
const closesFence = (m, line, fence) => Boolean(m) && m[1][0] === fence.ch && m[1].length >= fence.len && !line.slice(m[0].length).trim();

/**
 * A Markdown text made safe to sit inside a rules file below its own headings (see above).
 * @param {string} text
 * @param {{levels: number, codeToo?: boolean, quoteSource?: boolean}} o codeToo moves headings down inside code too
 * @returns {string}
 */
function nested(text, { levels, codeToo = false, quoteSource = false }) {
  const out = [];
  let fence = null;
  let afterWords = false;                                  // the line before is words, so an underline would head it
  for (const line of str(text).split('\n')) {
    const m = FENCE_OPEN.exec(line);
    if (fence) {
      if (closesFence(m, line, fence)) fence = null;
      out.push(fence && codeToo ? deeper(line, levels) : line);
      afterWords = false;
      continue;
    }
    if (opensFence(m, line)) { fence = { ch: m[1][0], len: m[1].length }; out.push(line); afterWords = false; continue; }
    const safe = afterWords && SETEXT.test(line) ? `\\${line.trimStart()}` : deeper(line, levels);
    out.push(quoteSource ? quoted(safe) : safe);
    afterWords = Boolean(line.trim()) && !ATX.test(line);
  }
  return [...out, ...(fence ? [fence.ch.repeat(fence.len)] : [])].join('\n');
}

const contained = (text, levels) => nested(text, { levels, codeToo: true, quoteSource: true });

const SECTION_LEVELS = 3;                                  // under ## The <Space> workspace and ### Shared rules
const PACK_LEVELS = 2;                                     // under # The <Space> context and ## <title>
const block = (f, text = f.text, levels = SECTION_LEVELS) => `${sourceLine(f)}\n\n${contained(text.trim(), levels)}\n`;

/**
 * The whole context of a workspace, as orbs read it from disk: the shared rules, then each file whole after its path
 * line, in order. Files past 1 MB are named by their own file instead.
 * @param {{name: string, sharedRules: string, files: object[]}} o
 * @returns {string}
 */
function renderPack({ name, sharedRules, files }) {
  const head = `# The ${name} context\n\nEverything the people of ${name} wrote about how ${name} builds, whole: the shared rules, then each context file in order.\n`;
  const shared = str(sharedRules).trim() ? `\n## Shared rules\n\n${contained(str(sharedRules).trim(), PACK_LEVELS)}\n` : '';
  const all = list(files);
  const tooLong = f => `- ${f.title} is too long to keep here. Read it in ${f.file}.\n`;
  const wholes = all.map(f => `\n## ${f.title}\n\n${block(f, f.text, PACK_LEVELS)}`);
  const sum = items => items.reduce((n, t) => n + t.length, 0);
  const start = head + shared;
  // The first file that, with every file before it whole and a line for it and each after it, would pass 1 MB.
  const stop = all.findIndex((f, i) => start.length + sum(wholes.slice(0, i + 1)) + 1 + sum(all.slice(i + 1).map(tooLong)) > LIMITS.packChars);
  if (stop < 0) return start + wholes.join('');
  return `${start}${wholes.slice(0, stop).join('')}\n${all.slice(stop).map(tooLong).join('')}`;
}

function leftLine(f, packFile, rest = false, headings = f.headings) {
  const shown = headings.slice(0, HEADINGS_SHOWN).map(h => cut(h.text, HEADING_MAX)).filter(Boolean);
  const more = headings.length > HEADINGS_SHOWN ? [`${headings.length - HEADINGS_SHOWN} more`] : [];
  const what = `${rest ? 'The rest of ' : ''}${f.title}${shown.length ? `, with ${joined([...shown, ...more])}` : ''}`;
  return `- ${what}. Read the whole text in ${packFile} before work it covers.`;
}

// The whitespace just before a place in a text (it runs back at most to the heading before it, so all places cost
// linear time together).
function spaceBefore(text, at) {
  let i = at;
  while (i > 0 && /\s/.test(text[i - 1])) i -= 1;
  return at - i;
}

// The part of a file before the last heading at which it fits n characters, or null when no useful part does. A
// block is never shorter than its trimmed text, so only places that could fit are rendered, the last first.
function partBefore(f, n) {
  const fixed = sourceLine(f).length + 3;
  const lead = f.text.length - f.text.trimStart().length;
  const could = f.headings.map(h => h.at).filter(at => at > 0 && fixed + at - lead - spaceBefore(f.text, at) + 1 <= n).sort((a, b) => a - b);
  // A longer part is never a shorter block, so the last place that fits is found by halving.
  let lo = 0, hi = could.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const text = block(f, f.text.slice(0, could[mid]));
    if (text.length + 1 <= n) { best = { at: could[mid], text }; lo = mid + 1; } else hi = mid - 1;
  }
  if (!best || f.text.slice(0, best.at).trim().split('\n').filter(l => l.trim()).length < 2) return null;
  return { text: best.text, rest: f.headings.filter(h => h.at >= best.at) };
}

// Lines for files left out that fit n characters, the last folded into one.
function foldLines(lines, n, packFile) {
  const total = ls => ls.reduce((sum, l) => sum + l.length + 1, 0);
  if (total(lines) <= n) return lines;
  const fold = k => `- And ${k} more files. Read the whole text in ${packFile} before work it covers.`;
  for (let keep = lines.length - 1; keep >= 0; keep -= 1) {
    const kept = [...lines.slice(0, keep), fold(lines.length - keep)];
    if (total(kept) <= n) return kept;
  }
  return [];
}

function intro({ name, owner, others }) {
  const who = list(others).filter(Boolean);
  const shares = who.length ? `a workspace ${owner} shares with ${joined(who)}` : `a workspace only ${owner} is in`;
  return `## The ${name} workspace\n\nYou are working in ${name}, ${shares}. This is how ${name} builds, written by the people in it. Follow each repo's own CLAUDE.md or AGENTS.md over it.\n`;
}

// Whole files in order while they and a line for every file after them fit; then the first that does not, cut at a
// heading when a useful part fits, and a line for each file after it.
function fitFiles(files, room, packFile) {
  const lineLen = some => some.reduce((n, f) => n + leftLine(f, packFile).length + 1, 0);
  const kept = [];
  let used = 0;
  for (let i = 0; i < files.length; i += 1) {
    const after = lineLen(files.slice(i + 1));
    // A block is never shorter than its trimmed text, so a file that cannot fit is never rendered whole.
    const whole = used + files[i].text.trim().length + after > room ? null : `\n${block(files[i])}`;
    if (whole === null || used + whole.length + after > room) return fitRest(files, i, { kept, used, room, packFile, lineLen });
    kept.push(whole);
    used += whole.length;
  }
  return { kept, lines: [] };
}

// The first file that does not fit, cut at a heading when a useful part does, and a line for each file after it.
function fitRest(files, stop, { kept, used, room, packFile, lineLen }) {
  const after = files.slice(stop + 1).map(f => leftLine(f, packFile));
  const restRoom = room - used - lineLen(files.slice(stop + 1));
  const part = partBefore(files[stop], restRoom - leftLine(files[stop], packFile, true).length - 2);
  if (part) return { kept: [...kept, `\n${part.text}`], lines: [leftLine(files[stop], packFile, true, part.rest), ...after] };
  return { kept, lines: [leftLine(files[stop], packFile), ...after] };
}

/**
 * The section a workspace orb's rules file ends with: which workspace it is in and who shares it, the shared rules,
 * then the files whole in order, cut at a file or heading boundary to stay within the cap, each file left out a line
 * naming its title, its headings and the pack.
 * @param {{name: string, owner: string, others: string[], sharedRules: string, files: object[], packFile: string, cap?: number}} o
 * @returns {string}
 */
function renderSection({ name, owner, others, sharedRules, files, packFile, cap = LIMITS.section }) {
  const shared = str(sharedRules).trim() ? `\n### Shared rules\n\n${contained(str(sharedRules).trim(), SECTION_LEVELS)}\n` : '';
  const head = intro({ name, owner, others }) + shared;
  const LEFT_HEAD = '\nThese are left out here to keep this short:\n';
  const room = cap - head.length - LEFT_HEAD.length;
  const fit = fitFiles(list(files), room, packFile);
  const body = head + fit.kept.join('');
  if (!fit.lines.length) return body;
  const lines = foldLines(fit.lines, cap - body.length - LEFT_HEAD.length, packFile);
  return `${body}${LEFT_HEAD}${lines.join('\n')}\n`;
}

// The first sentence of a stretch of text: list marks and quotes taken off, cut at n characters.
function firstSentence(text, n) {
  const words = linesOf(text).filter(r => !r.fenced && !isHeading(r.line) && r.line.trim())
    .map(r => r.line.trim().replace(/^(?:[-*+>]|\d+[.)])\s+/, '')).join(' ');
  const m = SENTENCE_END.exec(words);
  const sentence = oneLine(m ? words.slice(0, m.index + 1) : words);
  if (!sentence) return '';
  return sentence.length <= n ? sentence : `${cut(sentence, n - 1).replace(/[\s,;:.]+$/, '')}.`;
}

// The text under a heading, up to the next one.
function under(f, h, next) {
  const nl = f.text.indexOf('\n', h.at);
  return f.text.slice(nl < 0 ? f.text.length : nl + 1, next ? next.at : f.text.length);
}

function digestLine(f, level, n, cap = LIMITS.digest) {
  const title = f.title;
  const heads = f.headings;
  const firstAt = heads.length ? heads[0].at : f.text.length;
  const introText = f.text.slice(0, firstAt).split('\n').filter(l => !isHeading(l.trim())).join('\n');
  if (level >= 3) return `- ${title}.`;
  if (level === 2) return heads.length ? `- ${title}: ${joined(heads.map(h => cut(h.text, HEADING_MAX)))}.` : `- ${title}.`;
  const lead = firstSentence(introText, n);
  // Parts are added only while the line still fits the digest: past that the level fails whatever follows.
  const line = [`- ${title}${lead ? `: ${lead}` : '.'}`];
  let size = line[0].length;
  for (let i = 0; i < heads.length && size <= cap; i += 1) {
    const s = firstSentence(under(f, heads[i], heads[i + 1]), n);
    const part = s ? `${heads[i].text}: ${s}` : `${heads[i].text}.`;
    line.push(part);
    size += part.length + 1;
  }
  return line.join(' ');
}

/**
 * The digest an orb outside every workspace gets: the workspace's name, each file's title, its headings and the first
 * sentence under each, then where the whole text is; at most 1,500 characters. '' when there is nothing to tell.
 * @param {{name: string, sharedRules: string, files: object[], packFile: string, cap?: number}} o
 * @returns {string}
 */
function renderDigest({ name, sharedRules, files, packFile, cap = LIMITS.digest }) {
  const shared = str(sharedRules).trim();
  if (!shared && !list(files).length) return '';
  const head = `### ${name}\n`;
  const tail = `Read the whole ${name} context at ${packFile} before work on ${name}.`;
  const sharedLine = level => {
    const s = level < 2 ? firstSentence(shared, level === 0 ? SENTENCE_MAX : SENTENCE_SHORT) : '';
    return shared ? [`- Shared rules${s ? `: ${s}` : '.'}`] : [];
  };
  const render = lines => [head, ...lines, tail].join('\n');
  for (let level = 0; level <= 3; level += 1) {
    const n = level === 0 ? SENTENCE_MAX : SENTENCE_SHORT;
    const text = render([...sharedLine(level), ...list(files).map(f => digestLine(f, level, n, cap))]);
    if (text.length <= cap) return text;
  }
  const lines = [...sharedLine(3), ...list(files).map(f => digestLine(f, 3))];
  const room = cap - head.length - tail.length - 2;
  return render(foldDigest(lines, room));
}

function foldDigest(lines, n) {
  const total = ls => ls.reduce((sum, l) => sum + l.length + 1, 0);
  for (let keep = lines.length - 1; keep >= 0; keep -= 1) {
    const kept = [...lines.slice(0, keep), `- And ${lines.length - keep} more files.`];
    if (total(kept) <= n) return kept;
  }
  return [];
}

module.exports = {
  find, checkAdd, renderPack, renderSection, renderDigest, titleOf, headingsOf, headingOf, hashOf, secretLine, holdsCredential, refused, linkFree, excludeLine, nested,
  NAME, LIMITS, ROOT_FOLDER, OWN_FOLDER,
};
