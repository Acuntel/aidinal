'use strict';
// Before an orb starts a job (atPrompt) or writes a file (atWrite), compare what it is about to touch
// with every other orb's touching: the same project and the same repo-relative path. Go ahead anyway
// silences that pair only; an orb idle or done for 30 minutes is not in the way. Pure.
const { text } = require('./status.js');

const STALE_MS = 30 * 60 * 1000;
const QUIET_STATES = ['idle', 'done'];
const SAY_MAX = 600;
const FILES_SHOWN = 3;
const KEPT_DONE = 3;
// A path with folders (either slash), or a top-level file name with an extension.
const PATH_TOKEN = /[\w@.~-]+(?:[\\/][\w@.~-]+)+[\\/]?|[\w-]+\.[A-Za-z]\w{0,7}/g;

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const norm = p => str(p).toLowerCase().replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').replace(/[/.,;:)]+$/, '');
const projectOf = o => str(o.project || (isObj(o.touching) ? o.touching.project : '')).trim().toLowerCase();
const filesOf = o => (isObj(o.touching) ? list(o.touching.files).filter(f => typeof f === 'string' && f) : []);
const covers = (wanted, file) => file === wanted || file.startsWith(`${wanted}/`);
// Another orb's step comes from its status (a teammate's from the mailbox): whole numbers n of m only.
const stepOk = step => isObj(step) && Number.isInteger(step.n) && Number.isInteger(step.of) && step.of > 0 && step.n >= 0 && step.n <= step.of;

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
  const matches = list(others)
    .filter(o => inTheWay(o, mine, now, goAhead) && projectOf(o) === project)
    .map(o => ({ o, files: filesOf(o).filter(f => wanted.some(w => covers(w, norm(f)))) }))
    .filter(m => m.files.length);
  if (!matches.length) return null;
  const score = m => m.files.length * 1e15 + (Number.isFinite(m.o.at) ? m.o.at : 0);
  const best = matches.reduce((a, b) => (score(b) > score(a) ? b : a));
  return toMatch(best.o, best.files, mine, project);
}

// mine: {id, owner, project, touching}; others: statuses or public views. The paths named in the
// prompt and what the orb already touches are what it is about to touch.
function atPrompt({ prompt, mine, others, goAhead, now = Date.now() } = {}) {
  if (!isObj(mine)) return null;
  const named = (str(prompt).match(PATH_TOKEN) || []).map(norm);
  const wanted = [...new Set([...named, ...filesOf(mine).map(norm)])].filter(Boolean);
  return bestMatch(wanted, mine, others, goAhead, now);
}

// file: {project, rel} from lib/touching.js, or a relative path in mine's project.
function atWrite({ file, mine, others, goAhead, now = Date.now() } = {}) {
  if (!isObj(mine)) return null;
  const rel = norm(isObj(file) ? file.rel : file);
  if (!rel) return null;
  const owner = isObj(file) && str(file.project) ? { ...mine, project: file.project } : mine;
  return bestMatch([rel], owner, others, goAhead, now);
}

const clean = (s, n) => text.safeText(str(s).replace(/"/g, "'"), n);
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

// Who, which orb, how far along and what changed so far, in plain sentences of 600 characters or fewer.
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

module.exports = { atPrompt, atWrite, sayFor, STALE_MS };
