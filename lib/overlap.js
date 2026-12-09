'use strict';
// Before an orb starts a job (atPrompt) or writes a file (atWrite), compare what it is about to touch
// with every other orb's touching: the same project and the same repo-relative path. Go ahead anyway
// silences that pair only; an orb idle or done for 30 minutes is not in the way. Pure. The hook keeps a
// copy in lib/hook-prewrite.js, as it cannot load this file, and the two give the same answers: a prompt
// is read word by word, a word over 1,024 characters is never read as a path, and no control or
// direction character gets into a sentence. Reading a prompt takes time in step with its length, even a
// 1 MB prompt made to be slow.
const { text } = require('./status.js');

const STALE_MS = 30 * 60 * 1000;
const QUIET_STATES = Object.freeze(['idle', 'done']);
const SAY_MAX = 600;
const FILES_SHOWN = 3;
const KEPT_DONE = 3;
// A prompt is read word by word (a path holds no space or quote), and a word longer than this is no path.
const WORD = /[^\s"'`]+/g;
const WORD_MAX = 1024;
// C0 and C1 controls, line and paragraph separators and direction marks: none gets into a sentence.
const CONTROLS = /[\u{0}-\u{1F}\u{7F}-\u{9F}\u{2028}\u{2029}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
// The pieces of the hook's PATH_TOKEN, /[\w@.~-]+(?:[\\/][\w@.~-]+)+[\\/]?|[\w-]+\.[A-Za-z]\w{0,7}/g: a path with
// folders (either slash), or a top-level file name with an extension. Used whole, it starts again at every character of
// a run where it finds nothing, so its time grows with the square of the run. Here each way is tried only where it can
// begin, with sticky expressions (y) read from a set place, so each character is read a few times at most.
const PART_START = /[\w@.~-]/g;                              // where a path can begin
const PART_RUN = /[\w@.~-]+/y;                               // a run of path characters
const FOLDER_PATH = /[\w@.~-]+(?:[\\/][\w@.~-]+)+[\\/]?/y;   // the first way, from the start of a run
const MARKS = /[@.~]*/y;                                     // path characters no name starts with
const NAME_RUN = /[\w-]+/y;                                  // a name
const EXTENSION = /\.[A-Za-z]\w{0,7}/y;                      // what the second way needs after its name
// A path up to its last character that is not a slash, dot, comma, semicolon, colon or bracket. The greedy start gives
// back one character at a time from the end, so a long run of those inside a path costs no more than its length.
const KEEP_TO_LAST = /^(?:.*[^/.,;:)])?/s;

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const projectOf = o => str(o.project || (isObj(o.touching) ? o.touching.project : '')).trim().toLowerCase();
const filesOf = o => (isObj(o.touching) ? list(o.touching.files).filter(f => typeof f === 'string' && f) : []);
// Another orb's step comes from its status (a teammate's from the mailbox): whole numbers n of m only.
const stepOk = step => isObj(step) && Number.isInteger(step.n) && Number.isInteger(step.of) && step.of > 0 && step.n >= 0 && step.n <= step.of;

// ---------- the paths a prompt names ----------
// Where the sticky re matches s from at to, or -1 when it does not match there.
function endAt(re, s, at) {
  re.lastIndex = at;
  return re.test(s) ? re.lastIndex : -1;
}

// Where the global re next matches s, from at on, or -1.
function nextFrom(re, s, at) {
  re.lastIndex = at;
  const found = re.exec(s);
  return found ? found.index : -1;
}

// The second way, in a run of path characters where the first found nothing, so finds nothing anywhere in the run: a
// name, a dot, a letter and up to seven more, tried where each name starts and right after each one found, as
// PATH_TOKEN itself would. Every other start in a name ends that name where its start did, and fails the same way.
function namesIn(s, from, runEnd) {
  const names = [];
  let at = from;
  while (at < runEnd) {
    const name = endAt(MARKS, s, at);
    if (name >= runEnd) break;
    const nameEnd = endAt(NAME_RUN, s, name);
    const end = endAt(EXTENSION, s, nameEnd);
    if (end > 0) names.push(s.slice(name, end));
    at = end > 0 ? end : nameEnd;
  }
  return names;
}

/**
 * What the hook's PATH_TOKEN finds in a text, left to right, in time that grows in step with the text's length, even for
 * a 1 MB run with no space. A path with folders can only begin where a run of path characters does: tried later in the
 * run, it would end the run in the same place and fail the same way.
 * @param {string} text anything else is read as no text
 * @returns {string[]}
 */
function pathTokens(text) {
  const s = str(text);
  const found = [];
  let at = nextFrom(PART_START, s, 0);
  while (at !== -1) {
    const path = endAt(FOLDER_PATH, s, at);
    const runEnd = path > 0 ? path : endAt(PART_RUN, s, at);
    if (path > 0) found.push(s.slice(at, path));
    else for (const name of namesIn(s, at, runEnd)) found.push(name);
    at = nextFrom(PART_START, s, runEnd);
  }
  return found;
}

// Lower case and forward slashes, without a leading ./ or /, or a trailing slash, dot, comma, semicolon, colon or bracket.
const norm = p => KEEP_TO_LAST.exec(str(p).toLowerCase().replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, ''))[0];

/**
 * The paths a prompt names, the way the hook reads them: word by word, a word over 1,024 characters skipped, each path
 * normalized, in order. The time it takes grows in step with the prompt's length.
 * @param {string} prompt
 * @returns {string[]}
 */
function pathsIn(prompt) {
  return (str(prompt).match(WORD) || []).filter(w => w.length <= WORD_MAX).flatMap(w => pathTokens(w)).map(p => norm(p));
}

// ---------- who else is touching them ----------
// A wanted path covers a file when it is the file or one of the folders the file is in.
function covered(wanted, file) {
  if (wanted.has(file)) return true;
  for (let at = file.indexOf('/'); at !== -1; at = file.indexOf('/', at + 1)) {
    if (wanted.has(file.slice(0, at))) return true;
  }
  return false;
}

function silenced(goAhead, id) {
  if (goAhead instanceof Set) return goAhead.has(id);
  return Array.isArray(goAhead) && goAhead.includes(id);
}

function inTheWay(o, mine, now, goAhead) {
  if (!isObj(o) || !o.id || o.id === mine.id || silenced(goAhead, o.id)) return false;
  return !(QUIET_STATES.includes(o.state) && now - (Number.isFinite(o.at) ? o.at : 0) >= STALE_MS);
}

function toMatch(o, files, mine, project) {
  return {
    orb: o.id, name: str(o.name), owner: str(o.owner), ownerName: str(o.ownerName), own: Boolean(o.owner) && o.owner === mine.owner,
    state: str(o.state), step: stepOk(o.step) ? { n: o.step.n, of: o.step.of } : null,
    done: list(o.done).filter(d => typeof d === 'string').slice(-KEPT_DONE), project, files, mine: str(mine.id),
  };
}

// The best match: the most files in common, then the orb that moved last.
function bestMatch(wanted, mine, others, goAhead, now) {
  const project = projectOf(mine);
  if (!project || !wanted.length) return null;
  const wantedSet = new Set(wanted);
  const matches = list(others)
    .filter(o => inTheWay(o, mine, now, goAhead) && projectOf(o) === project)
    .map(o => ({ o, files: filesOf(o).filter(f => covered(wantedSet, norm(f))) }))
    .filter(m => m.files.length);
  if (!matches.length) return null;
  const score = m => m.files.length * 1e15 + (Number.isFinite(m.o.at) ? m.o.at : 0);
  const best = matches.reduce((a, b) => (score(b) > score(a) ? b : a));
  return toMatch(best.o, best.files, mine, project);
}

/**
 * The paths named in the prompt and what the orb already touches are what it is about to touch.
 * @param {{prompt: string, mine: object, others: object[], goAhead?: string[]|Set<string>, now?: number}} o mine is
 *   {id, owner, project, touching}; others are statuses or public views
 * @returns {object|null} the match
 */
function atPrompt({ prompt, mine, others, goAhead, now = Date.now() } = {}) {
  if (!isObj(mine)) return null;
  const wanted = [...new Set([...pathsIn(prompt), ...filesOf(mine).map(f => norm(f))])].filter(Boolean);
  return bestMatch(wanted, mine, others, goAhead, now);
}

/**
 * One file against the other orbs.
 * @param {{file: object|string, mine: object, others: object[], goAhead?: string[]|Set<string>, now?: number}} o file is
 *   {project, rel} from lib/touching.js, or a relative path in mine's project
 * @returns {object|null} the match
 */
function atWrite({ file, mine, others, goAhead, now = Date.now() } = {}) {
  if (!isObj(mine)) return null;
  const rel = norm(isObj(file) ? file.rel : file);
  if (!rel) return null;
  const owner = isObj(file) && str(file.project) ? { ...mine, project: file.project } : mine;
  return bestMatch([rel], owner, others, goAhead, now);
}

// ---------- the sentence ----------
const clean = (s, n) => text.safeText(str(s).replace(CONTROLS, ' ').replace(/"/g, "'"), n);
const endMark = s => (/[.?]$/.test(s) ? s : `${s}.`);

function filesWords(files) {
  if (!files.length) return 'the same files';
  if (files.length === 1) return files[0];
  if (files.length <= FILES_SHOWN) return `${files.slice(0, -1).join(', ')} and ${files[files.length - 1]}`;
  const more = files.length - FILES_SHOWN;
  return `${files.slice(0, FILES_SHOWN).join(', ')} and ${more} more ${more === 1 ? 'file' : 'files'}`;
}

function progress(m, owner) {
  const whom = m.own ? 'you' : owner;
  if (m.state === 'working') return `It is working${stepOk(m.step) ? `, on step ${m.step.n} of ${m.step.of}` : ''}.`;
  if (m.state === 'question') return `It has a question for ${whom}.`;
  if (m.state === 'keys') return `It is waiting for ${whom} to press a key.`;
  if (m.state === 'failed') return 'It stopped with a problem.';
  if (m.state === 'done') return 'It has finished.';
  return m.state === 'idle' ? 'It is idle.' : '';
}

/**
 * Who, which orb, how far along and what changed so far, in plain sentences of 600 characters or fewer.
 * @param {object|null} match from atPrompt or atWrite
 * @returns {string}
 */
function sayFor(match) {
  if (!isObj(match)) return '';
  const owner = clean(match.ownerName || upperFirst(str(match.owner)), 30) || 'your teammate';
  const who = match.own ? 'Your orb' : `${upperFirst(owner)}'s orb`;
  const files = filesWords(list(match.files).map(f => clean(f, 120)).filter(Boolean));
  const done = list(match.done).map(d => clean(d, 100)).filter(Boolean).map(endMark);
  const sentences = [
    `${who} "${clean(match.name, 60) || 'without a name'}" is also touching ${files} in ${clean(match.project, 40) || 'this project'}.`,
    progress(match, owner),
    done.length ? `So far: ${done.join(' ')}` : '',
  ];
  return text.clip(sentences.filter(Boolean).join(' '), SAY_MAX);
}

module.exports = { atPrompt, atWrite, sayFor, pathsIn, pathTokens, STALE_MS };
