'use strict';
// Saved notes in the private repo (docs/notes-format.md): one Markdown file per note under people/<person>/notes/,
// named <type>-<slug>.md, with front matter, the body and, for feedback and project notes, a Why and a How to apply
// line; MEMORY.md is that person's index, one line per note. Each person's computer writes only that person's notes.
// Brady's notes that came from the public repo's context folder sit under people/brady/context/ and are read too.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const mailbox = require('./mailbox');
const { looksSecret } = require('./redact');

const TYPES = Object.freeze(['user', 'feedback', 'project', 'reference']);
const NEEDS_WHY = Object.freeze(['feedback', 'project']);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME = /^[a-z0-9][a-z0-9_-]{0,100}$/;
const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,100}\.md$/;
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LIMITS = Object.freeze({ slug: 60, title: 80, description: 200, hook: 140, line: 400, body: 20000, related: 20, bytes: 256 * 1024, perPerson: 500 });
const FOLDERS = Object.freeze(['notes', 'context']);
const INDEX = 'MEMORY.md';
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;
const BODY_CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const oneLine = (v, max) => typeof v === 'string' && v.trim() !== '' && v.trim().length <= max && !CONTROL.test(v.trim());
const noBom = text => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const quoted = text => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function checkMe(me) {
  if (!mailbox.PERSON.test(str(me))) throw new Error(`${str(me).replace(CONTROL, '').slice(0, 40) || 'That name'} is not a person id of lowercase letters, digits and dashes.`);
}

function checkWords(n) {
  if (!TYPES.includes(n.type)) throw new Error('A note type is user, feedback, project or reference.');
  if (!SLUG.test(str(n.slug)) || n.slug.length > LIMITS.slug) throw new Error('A note slug is lowercase words joined by dashes, at most 60 characters.');
  if (n.title !== undefined && !oneLine(n.title, LIMITS.title)) throw new Error('A note title is one line of at most 80 characters.');
  if (!oneLine(n.description, LIMITS.description)) throw new Error('A note needs a description of one line, at most 200 characters.');
  if (!str(n.body).trim() || n.body.length > LIMITS.body || BODY_CONTROL.test(n.body)) throw new Error('A note needs its body, as plain text of at most 20,000 characters.');
  const why = str(n.why).trim();
  const how = str(n.howToApply).trim();
  if (NEEDS_WHY.includes(n.type) && (!why || !how)) throw new Error('Feedback and project notes need a Why and How to apply line.');
  if ((why && !oneLine(why, LIMITS.line)) || (how && !oneLine(how, LIMITS.line))) throw new Error('The Why and How to apply lines are one line each.');
  if (n.hook !== undefined && n.hook !== '' && !oneLine(n.hook, LIMITS.hook)) throw new Error('The index hook is one line of at most 140 characters.');
  if (n.session !== undefined && n.session !== '' && !SESSION.test(str(n.session))) throw new Error('The session id must look like a conversation id.');
  const words = [n.title, n.description, n.body, why, how, n.hook, ...(Array.isArray(n.related) ? n.related : [])].map(str);
  if (words.some(looksSecret)) throw new Error('A note never holds a key or password, so it was not written.');
}

function titleOf(n) {
  if (oneLine(n.title, LIMITS.title)) return n.title.trim();
  const words = n.slug.replace(/-/g, ' ');
  return `${words[0].toUpperCase()}${words.slice(1)}`;
}

/**
 * A note as its file holds it (docs/notes-format.md).
 * @param {object} n a checked note
 * @param {number} now
 * @returns {string}
 */
function render(n, now) {
  const related = (Array.isArray(n.related) ? n.related : []).filter(r => NAME.test(str(r))).slice(0, LIMITS.related);
  const lines = ['---', `name: ${n.type}-${n.slug}`, `description: ${quoted(n.description.trim())}`, 'metadata:', '  node_type: memory', `  type: ${n.type}`,
    ...(n.session ? [`  originSessionId: ${n.session}`] : []), `  modified: ${new Date(now).toISOString()}`, '---', '', n.body.replace(/\r\n/g, '\n').trim()];
  if (str(n.why).trim() || str(n.howToApply).trim()) lines.push('', `**Why:** ${str(n.why).trim()}`, `**How to apply:** ${str(n.howToApply).trim()}`);
  if (related.length) lines.push('', `Related: ${related.map(r => `[[${r}]]`).join(' ')}`);
  return `${lines.join('\n')}\n`;
}

// MEMORY.md with this note's one line replaced, or added at the end.
function indexWith(text, name, line) {
  const kept = noBom(text).replace(/\r\n/g, '\n').split('\n').filter((l, i, all) => l !== '' || i < all.length - 1);
  const at = kept.findIndex(l => l.includes(`](${name}.md)`));
  const next = at >= 0 ? kept.map((l, i) => (i === at ? line : l)) : [...kept, line];
  return `${next.filter(l => l !== '').join('\n')}\n`;
}

/**
 * Writes one of my notes as people/<me>/notes/<type>-<slug>.md and puts its line in my MEMORY.md.
 * @param {string} repoDir the copy of the private repo's main branch
 * @param {string} me
 * @param {{type: string, slug: string, title?: string, description: string, body: string, why?: string,
 *   howToApply?: string, related?: string[], session?: string, hook?: string}} note
 * @param {number} [now]
 * @returns {{file: string, name: string}} the repo path and the note's name
 * @throws a sentence for another person, a path out of the folder, a note that is not valid, or a key in it
 */
function write(repoDir, me, note, now = Date.now()) {
  checkMe(me);
  if (!isObj(note)) throw new Error('A note must be a group of fields.');
  checkWords(note);
  const name = `${note.type}-${note.slug}`;
  const rel = `people/${me}/notes/${name}.md`;
  const file = mailbox.ownFile(repoDir, me, rel);
  const indexFile = mailbox.ownFile(repoDir, me, `people/${me}/notes/${INDEX}`);
  atomic.writeTextAtomic(file, render(note, now));
  const hook = str(note.hook).trim() || note.description.trim();
  let index = '';
  try { index = fs.readFileSync(indexFile, 'utf8'); } catch { index = ''; }
  atomic.writeTextAtomic(indexFile, indexWith(index, name, `- [${titleOf(note)}](${name}.md) - ${hook}`));
  return { file: rel, name };
}

function frontMatter(text) {
  const t = noBom(str(text)).replace(/\r\n/g, '\n');
  if (!t.startsWith('---\n')) return null;
  const end = t.indexOf('\n---\n', 3);
  if (end < 0) return null;
  const fields = {};
  let inMeta = false;
  for (const line of t.slice(4, end).split('\n')) {
    const m = /^(\s*)([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    if (!m[1]) inMeta = m[2] === 'metadata' && m[3] === '';
    const value = m[3].trim();
    const plain = /^"(.*)"$/.test(value) ? value.slice(1, -1).replace(/\\(["\\])/g, '$1') : value;
    if (!m[1] && !inMeta) fields[m[2]] = plain;
    else if (m[1] && inMeta) fields[`metadata.${m[2]}`] = plain;
  }
  return { fields, body: t.slice(end + 5).trim() };
}

/**
 * Checks a note file's text and gives what it says.
 * @param {string} text
 * @returns {{ok: boolean, note: object|null, problems: string[]}}
 */
function validate(text) {
  const fm = frontMatter(text);
  if (!fm) return { ok: false, note: null, problems: ['A note starts with front matter between two --- lines.'] };
  const f = fm.fields;
  const problems = [];
  if (!NAME.test(str(f.name))) problems.push('A note needs its name.');
  if (!str(f.description)) problems.push('A note needs its description.');
  if (f['metadata.node_type'] !== 'memory') problems.push('A note\'s node_type is memory.');
  if (!TYPES.includes(f['metadata.type'])) problems.push('A note type is user, feedback, project or reference.');
  if (!fm.body) problems.push('A note needs its body.');
  if (problems.length) return { ok: false, note: null, problems };
  const note = { name: f.name, description: f.description, type: f['metadata.type'], modified: str(f['metadata.modified']), session: str(f['metadata.originSessionId']), body: fm.body };
  return { ok: true, note, problems: [] };
}

function readNoteFile(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > LIMITS.bytes) return null;
    return validate(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * One person's note, by file name, from their notes folder or their moved context folder.
 * @param {string} repoDir
 * @param {string} person
 * @param {string} name the file name, such as feedback-short-replies.md
 * @returns {{ok: boolean, note: object|null, why: string}}
 */
function read(repoDir, person, name) {
  if (!path.isAbsolute(str(repoDir)) || !mailbox.PERSON.test(str(person)) || !FILE_NAME.test(str(name)) || name === INDEX) {
    return { ok: false, note: null, why: 'That is not one of a person\'s notes.' };
  }
  for (const folder of FOLDERS) {
    const r = readNoteFile(path.join(repoDir, 'people', person, folder, name));
    if (r && r.ok) return { ok: true, note: r.note, why: '' };
  }
  return { ok: false, note: null, why: 'That note is not there or is not in the notes format.' };
}

function namesIn(folder) {
  try {
    return fs.readdirSync(folder).filter(n => FILE_NAME.test(n) && n !== INDEX).sort().slice(0, LIMITS.perPerson);
  } catch {
    return [];
  }
}

/**
 * Everyone's notes in the copy, each checked: person, name, type, description, modified and the repo path.
 * @param {string} repoDir
 * @returns {{person: string, name: string, type: string, description: string, modified: string, file: string}[]}
 */
function list(repoDir) {
  if (!path.isAbsolute(str(repoDir))) return [];
  let people = [];
  try { people = fs.readdirSync(path.join(repoDir, 'people'), { withFileTypes: true }).filter(e => e.isDirectory() && mailbox.PERSON.test(e.name)).map(e => e.name).sort(); } catch { return []; }
  return people.flatMap(person => FOLDERS.flatMap(folder => namesIn(path.join(repoDir, 'people', person, folder)).flatMap(n => {
    const r = readNoteFile(path.join(repoDir, 'people', person, folder, n));
    if (!r || !r.ok) return [];
    return [{ person, name: r.note.name, type: r.note.type, description: r.note.description, modified: r.note.modified, file: `people/${person}/${folder}/${n}` }];
  })));
}

module.exports = { write, read, list, validate, render, TYPES };
