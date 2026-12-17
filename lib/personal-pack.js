'use strict';
// Personal context (CTX decision 4): what only you and this computer have. Your own Covort context files live in
// <data>/context/personal (Add a file, Paste text, Open your folder and Remove in Settings, Context): on this computer
// only, never in a repo and never sent to a teammate. render() makes the "## Only <Owner>" section that ends every
// orb's rules file: This computer, your files whole up to the cap with the rest named by path, and, only for an orb
// outside every workspace (a personal orb and the main orb), "Your workspaces" with each workspace's digest. A text
// that holds a credential (a key, a token, a private key, a connection string with a password, a secret environment
// line: lib/context-pack.js, the same check a workspace's text takes) is refused on add and left out on read. An email
// address or the word password in a sentence is kept: your notes name your own accounts, and they never leave here.
// Your CLAUDE.md and rules are not copied here: Claude Code reads them itself. Reading takes an injected fs for tests.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atomic = require('./atomic');
const { secretLine, holdsCredential, headingOf } = require('./context-pack');
const { looksLikeText } = require('./context-text');

const LIMITS = Object.freeze({ TITLE: 80, FILE_BYTES: 256 * 1024, FILES: 40, CAP: 8000, DIGEST: 1500, COMPUTER: 1000 });
// A file in the personal folder: a visible .md or .txt file with a name Windows allows. A name made here is plainer.
const FILE_NAME = /^[^.~\\/:*?"<>|\u0000-\u001f][^\\/:*?"<>|\u0000-\u001f]{0,99}\.(?:md|txt)$/i;
const TEXT_KIND = /\.(?:md|txt)$/i;
const SLUG_MAX = 61;
const HEADING = /^(#{1,6})(?=\s)/;
const TITLE_LINE = /^#[ \t]+\S/;
const FENCE = /^\s*(?:```|~~~)/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const DEMOTE = 3;                       // a file's # becomes #### under "## Only <Owner>" and "### <Owner>'s context files"
const DIGEST_LEVEL = 4;                 // a digest's top heading, under "### Your workspaces"
const MB_PER_GB = 1024;
const SAY = Object.freeze({
  shape: 'Covort needs a title and the text as words.',
  noTitle: 'The text needs a title.',
  longTitle: `A title has at most ${LIMITS.TITLE} characters.`,
  oddTitle: 'A title is made of letters, digits, spaces and punctuation only.',
  empty: 'The text is empty.',
  notText: 'This is not plain text, so Covort did not keep it.',
  big: 'This is more than 256 KB, so Covort did not keep it. Split it into smaller files.',
  secretLine: n => `Line ${n} looks like a key, a token or a password, so Covort did not keep it. Take that line out and try again.`,
  secretTitle: 'The title looks like a key, a token or a password, so Covort did not keep it. Give it another title.',
  kind: 'Covort takes a .md or .txt file only.',
  unread: 'Covort could not read that file.',
  many: `You already have ${LIMITS.FILES} personal context files, so remove one first.`,
  noData: 'Covort has no folder for your context on this computer.',
  gone: 'That file is not in your context folder any more.',
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const no = sentence => ({ ok: false, why: sentence });
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const firstLine = text => str(text).split(/\r?\n/).find(l => l.trim()) || '';
const endLine = text => `${str(text).trimEnd()}\n`;    // trimEnd, never /\s+$/, which is quadratic on a run of spaces mid-text

/**
 * The folder your own context files live in: <data>/context/personal, or '' without a data folder.
 * @param {string} dataDir
 * @returns {string}
 */
function folderOf(dataDir) {
  return str(dataDir) ? path.join(dataDir, 'context', 'personal') : '';
}

function prettyName(name) {
  return upperFirst(str(name).replace(TEXT_KIND, '').replace(/[-_\s]+/g, ' ').trim().toLowerCase());
}

/**
 * A file's title: its first line when that is a heading, else its name in words; at most 80 characters.
 * @param {*} text
 * @param {*} name the file's name
 * @returns {string}
 */
function titleOf(text, name) {
  const head = headingOf(firstLine(text));                // read in linear time, never a backtracking pattern
  const words = head ? head.text.trim() : '';
  const raw = words && !CONTROL.test(words) ? words : prettyName(name);
  return raw.slice(0, LIMITS.TITLE);
}

// Letters NFKD does not take apart into a plain letter and a mark.
const PLAIN_LETTERS = Object.freeze({ 'ł': 'l', 'ß': 'ss', 'æ': 'ae', 'ø': 'o', 'œ': 'oe', 'đ': 'd', 'þ': 'th', 'ı': 'i' });
const NOT_WORD = /[^\p{L}\p{N}\p{M}]+/gu;              // marks that are part of a letter (Devanagari) stay with it

// Accents dropped and letters such as ł folded to plain ones (Spanish and Polish read as they are written); a letter
// with no plain form (Cyrillic, Japanese) is kept as it is.
function slugOf(text) {
  const plain = str(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[łßæøœđþı]/g, c => PLAIN_LETTERS[c]);
  const letters = [...plain.replace(NOT_WORD, '-').replace(/^-+/, '')];
  // At most 61 UTF-16 units, as FILE_NAME counts them, never half a letter.
  let slug = '';
  for (const c of letters) { if (slug.length + c.length > SLUG_MAX) break; slug += c; }
  return slug.replace(/-+$/, '');
}

/**
 * A file name made from a title: its letters and digits in lower case with dashes between, at most 61 of them, then the
 * extension. Accents are dropped and letters such as ł, ñ, ą and ę become plain ones; only a title with no letter or
 * digit at all gets note- and eight characters of its hash.
 * @param {*} title
 * @param {'md'|'txt'} [ext]
 * @returns {string} '' for a title that is empty
 */
function nameFor(title, ext = 'md') {
  const kind = ext === 'txt' ? 'txt' : 'md';
  const t = str(title).trim();
  if (!t) return '';
  const slug = slugOf(t) || `note-${crypto.createHash('sha256').update(t).digest('hex').slice(0, 8)}`;
  return `${slug}.${kind}`;
}

/**
 * Whether a title and a text may be kept: both text, a title of 1 to 80 characters with no control character, a text
 * that is not empty, holds no zero byte, is at most 256 KB and holds no credential (lib/context-pack.js: a key, a
 * token or a password; an email address or the word password in a sentence is fine).
 * @param {*} entry {title, text}
 * @param {{secrets?: boolean}} [o] secrets false leaves the secret check to whoever keeps the text (CTW's workspace
 *   part judges a workspace's text itself, more narrowly)
 * @returns {{ok: true, title: string, text: string}|{ok: false, why: string}}
 */
function checkEntry(entry, o = {}) {
  if (!isObj(entry) || typeof entry.title !== 'string' || typeof entry.text !== 'string') return no(SAY.shape);
  const title = entry.title.trim();
  if (!title) return no(SAY.noTitle);
  if (title.length > LIMITS.TITLE) return no(SAY.longTitle);
  if (CONTROL.test(title)) return no(SAY.oddTitle);
  const { text } = entry;
  if (!text.trim()) return no(SAY.empty);
  if (text.includes('\u0000')) return no(SAY.notText);
  if (Buffer.byteLength(text, 'utf8') > LIMITS.FILE_BYTES) return no(SAY.big);
  if (isObj(o) && o.secrets === false) return { ok: true, title, text };
  if (holdsCredential(title)) return no(SAY.secretTitle);
  const line = secretLine(text);
  return line ? no(SAY.secretLine(line)) : { ok: true, title, text };
}

/**
 * Whether a file picked to add may be read: a .md or .txt file of at most 256 KB.
 * @param {*} name
 * @param {*} size in bytes
 * @returns {{ok: true}|{ok: false, why: string}}
 */
function checkUpload(name, size) {
  if (!Number.isFinite(size) || size < 0) return no(SAY.unread);
  if (!TEXT_KIND.test(str(name))) return no(SAY.kind);
  if (size > LIMITS.FILE_BYTES) return no(SAY.big);
  return { ok: true };
}

// One file of the folder as the list gives it, or null when it is not a plain file. A secret file's text is never kept.
function lookAt(fsx, folder, name) {
  const file = path.join(folder, name);
  let st;
  try { st = fsx.lstatSync(file); } catch { return null; }
  if (!st.isFile()) return null;
  const base = { name, file, size: st.size, changedAt: st.mtimeMs, title: titleOf('', name), text: '', skip: '' };
  if (st.size > LIMITS.FILE_BYTES) return { ...base, skip: 'size' };
  let buf;
  try { buf = fsx.readFileSync(file); } catch { return { ...base, skip: 'text' }; }
  if (!looksLikeText(buf)) return { ...base, skip: 'text' };
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  const title = titleOf(text, name);
  if (secretLine(text)) return { ...base, title: holdsCredential(title) ? base.title : title, skip: 'secret' };
  return { ...base, title, text };
}

/**
 * Your own context files, by name: each with its title, size, time and text, and skip saying why one is left out
 * ('secret', 'size', 'text' or 'many' past the first forty good ones; '' when it is used).
 * @param {string} dataDir
 * @param {{fsx?: object}} [deps]
 * @returns {Array<{name: string, file: string, title: string, size: number, changedAt: number, text: string, skip: string}>}
 */
function list(dataDir, deps = {}) {
  const fsx = isObj(deps) && deps.fsx ? deps.fsx : fs;
  const folder = folderOf(dataDir);
  let names = [];
  try { names = folder ? fsx.readdirSync(folder) : []; } catch { return []; }
  const files = names.filter(n => FILE_NAME.test(n)).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)).map(n => lookAt(fsx, folder, n)).filter(Boolean);
  let kept = 0;
  return files.map(f => {
    if (f.skip) return f;
    if (kept >= LIMITS.FILES) return { ...f, text: '', skip: 'many' };
    kept += 1;
    return f;
  });
}

// The text a new file holds: a file added whole keeps its own; pasted text that does not start with its own title (a
// level-one heading) gets the title it was given on top.
function textToKeep(title, text, whole) {
  if (whole || TITLE_LINE.test(firstLine(text))) return endLine(text);
  return endLine(`# ${title}\n\n${text.replace(/^\s+/, '')}`);
}

/**
 * Keeps a file in your folder: named from its title (or from name, the file it was added from), replacing one of that
 * name; at most forty files.
 * @param {string} dataDir
 * @param {{title: string, text: string, name?: string}} entry
 * @param {{fsx?: object}} [deps]
 * @returns {{ok: true, name: string, file: string, title: string, replaced: boolean}|{ok: false, why: string}}
 */
function add(dataDir, entry, deps = {}) {
  const folder = folderOf(dataDir);
  if (!folder) return no(SAY.noData);
  const checked = checkEntry(entry);
  if (!checked.ok) return checked;
  const from = str(entry.name);
  const ext = /\.txt$/i.test(from) ? 'txt' : 'md';
  const name = (from && nameFor(from.replace(TEXT_KIND, ''), ext)) || nameFor(checked.title, ext);
  const all = list(dataDir, deps);
  const others = all.filter(f => f.name.toLowerCase() !== name);
  if (others.filter(f => !f.skip).length >= LIMITS.FILES) return no(SAY.many);
  const file = path.join(folder, name);
  const replaced = others.length < all.length;
  try {
    atomic.writeTextAtomic(file, textToKeep(checked.title, checked.text, Boolean(from)));
  } catch (e) { return no(`Covort could not keep that file (${why(e)}).`); }
  return { ok: true, name, file, title: checked.title, replaced };
}

/**
 * Removes one of your files, by the name the list gives it, and nothing else.
 * @param {string} dataDir
 * @param {*} name
 * @param {{fsx?: object}} [deps]
 * @returns {{ok: true}|{ok: false, why: string}}
 */
function remove(dataDir, name, deps = {}) {
  if (typeof name !== 'string' || !FILE_NAME.test(name)) return no(SAY.gone);
  const hit = list(dataDir, deps).find(f => f.name === name);
  if (!hit) return no(SAY.gone);
  const fsx = isObj(deps) && deps.fsx ? deps.fsx : fs;
  try { fsx.unlinkSync(hit.file); return { ok: true }; } catch (e) { return no(`Covort could not remove that file (${why(e)}).`); }
}

/**
 * This computer in one sentence, when nothing better says it (CTM's ctx.memory.ruleText): its memory and threads.
 * @param {{totalMb?: number, threads?: number}} [o]
 * @returns {string} '' without both numbers
 */
function computerText(o = {}) {
  const mb = Number(isObj(o) ? o.totalMb : NaN), n = Number(isObj(o) ? o.threads : NaN);
  if (!(mb > 0) || !(Number.isInteger(n) && n > 0)) return '';
  const gb = Math.round((mb / MB_PER_GB) * 10) / 10;
  return `This computer has ${gb} GB of memory and ${n} ${n === 1 ? 'thread' : 'threads'}.`;
}

// ---------- the pack ----------

// A text's headings moved down by levels (never past ######), outside code blocks, so they sit under its section.
function demote(text, levels = DEMOTE) {
  let inCode = false;
  const lines = text.split('\n').map(line => {
    if (FENCE.test(line)) { inCode = !inCode; return line; }
    return inCode ? line : line.replace(HEADING, h => '#'.repeat(Math.min(6, h.length + levels)));
  });
  // A fence left open is closed at the end, so nothing after the text is ever read as code (security review S3).
  return (inCode ? [...lines, '```'] : lines).join('\n');
}

// A digest's own top heading (CTW writes ### <Space>) moved to ####, under "### Your workspaces".
function underWorkspaces(text) {
  const top = HEADING.exec(firstLine(text));
  return top ? demote(text, Math.max(0, DIGEST_LEVEL - top[1].length)) : text;
}

// The text cut to at most max characters at a line's end (or at max for one long line).
function clipLines(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const nl = cut.lastIndexOf('\n');
  return (nl > 0 ? cut.slice(0, nl) : cut).trimEnd();
}

const fileBlock = f => `\n${HEADING.test(firstLine(f.text)) ? '' : `#### ${f.title}\n\n`}${demote(f.text.replace(/^\s*\n/, '').trimEnd())}\n`;
const fileLine = f => `- "${f.title}" is left out here to keep this short. Read it at ${str(f.file)} before work it covers.`;
const digestBlock = d => `\n${underWorkspaces(clipLines(d.text.trim(), LIMITS.DIGEST))}\n`;
const digestLine = d => (str(d.pack) ? `- ${d.name}: read its whole context at ${d.pack} before work on ${d.name}.` : `- ${d.name}: its context is too long to give here.`);
const linesLength = lines => lines.reduce((n, l) => n + l.length + 1, 0);

// Blocks whole while they fit beside a line for each one after them; the rest as one list of lines at the end, while
// they fit with room kept for one last line that counts the ones that do not.
function fitBlocks(items, blockOf, lineOf, room, moreOf) {
  const lines = items.map(lineOf);
  const keep = moreOf(items.length).length + 1;
  let left = room - 1;                                   // the list's own leading new line
  let dropped = 0;
  const out = [], rest = [];
  items.forEach((item, i) => {
    const after = linesLength(lines.slice(i + 1));
    // A block is never shorter than its text trimmed, so a text that cannot fit is not rendered at all.
    const block = str(item.text).trim().length + after <= left ? blockOf(item) : null;
    if (block !== null && block.length + after <= left) { out.push(block); left -= block.length; return; }
    const last = i === items.length - 1 && !dropped;          // nothing left to count after it
    if (lines[i].length + 1 + (last ? 0 : keep) > left) { dropped += 1; return; }
    rest.push(lines[i]);
    left -= lines[i].length + 1;
  });
  const tail = dropped ? [...rest, moreOf(dropped)] : rest;
  return out.join('') + (tail.length ? `\n${tail.join('\n')}\n` : '');
}

// least is the room the files need to stay named at all: their heading and the one line that counts them.
function filesPart(owner, files, room) {
  const good = arr(files).filter(f => isObj(f) && typeof f.text === 'string' && f.text.trim() && str(f.title));
  if (!good.length) return { text: '', least: 0 };
  const head = `\n### ${owner}'s context files\n\n${owner} wrote these for every orb on this computer, in every workspace.\n`;
  const dir = path.dirname(str(good[0].file)) || 'your context folder';
  const more = n => `- ${n} more of ${owner}'s context files are left out here. Read them in ${dir} before work they cover.`;
  const least = head.length + more(good.length).length + 2;
  if (room === undefined || room < least) return { least, text: '' };
  return { least, text: head + fitBlocks(good, fileBlock, fileLine, room - head.length, more) };
}

function workspacesPart(owner, digests, room) {
  const good = arr(digests).filter(d => isObj(d) && typeof d.text === 'string' && d.text.trim())
    .map(d => ({ ...d, name: str(d.name).trim() || upperFirst(str(d.space)) || 'A workspace' }));
  const head = `\n### Your workspaces\n\nYou are not working in a workspace now. ${owner} works in each of these, and each keeps its whole context in its own file. Read a workspace's whole context before work on it.\n`;
  const more = n => `- ${n} more ${n === 1 ? 'workspace keeps' : 'workspaces keep'} a context of ${n === 1 ? 'its' : 'their'} own.`;
  if (!good.length || room <= head.length + more(good.length).length + 1) return '';
  return head + fitBlocks(good, digestBlock, digestLine, room - head.length, more);
}

// The whole text at most cap characters, cut at a line's end: a last guard, as the parts above already fit.
function fit(text, cap) {
  return text.length <= cap ? text : `${clipLines(text, cap - 1)}\n`;
}

/**
 * The "## Only <Owner>" section: This computer, your files, and (outside every workspace) each workspace's digest. When
 * room runs short the digests win over the lines naming each of your files: those keep only their heading and a line
 * that counts them. It starts and ends with a new line, so it sits after the rules file's last line and before or after
 * another section.
 * @param {{owner?: string, computer?: string, files?: Array<{title: string, text: string, file: string}>,
 *   digests?: Array<{space?: string, name?: string, text: string, pack?: string}>, outside?: boolean, cap?: number}} o
 * @returns {string}
 */
function render(o = {}) {
  const x = isObj(o) ? o : {};
  const owner = str(x.owner).trim() || 'the owner';
  const cap = Number.isInteger(x.cap) && x.cap > 0 ? x.cap : LIMITS.CAP;
  const computer = clipLines(str(x.computer).trim(), LIMITS.COMPUTER);
  // Your files reach your own workspace orbs too, so the section says first that none of it goes where a teammate reads.
  const head = `\n## Only ${owner}\n\nOnly ${owner} and this computer have what follows. This part is private to ${owner}. Never copy it into the workspace repo, notes, the mailbox, commits or anything a teammate reads.\n`
    + (computer ? `\n### This computer\n\n${computer}\n` : '');
  const filesLeast = filesPart(owner, x.files).least;
  const spaces = x.outside === true ? workspacesPart(owner, x.digests, cap - head.length - filesLeast) : '';
  const files = filesPart(owner, x.files, cap - head.length - spaces.length).text;
  return fit(head + files + spaces, cap);
}

module.exports = { folderOf, titleOf, nameFor, checkEntry, checkUpload, list, add, remove, computerText, render, LIMITS, SAY };
