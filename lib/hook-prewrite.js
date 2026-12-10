'use strict';
// The gates before a write and before a prompt, for lib/hook-run.js. prewrite (formats.md "Generated hook settings"): a
// write to one of Aidinal's own files waits for guard.ps1, and anything that goes wrong there blocks the write (exit 2).
// A write that goes ahead then meets the overlap gate, and makes a check of its repo stale (lib/hook-checks.js). The
// overlap gates read what the status part writes in the orb's folder: touching-others.json (what this orb and every
// other orb is touching) and go-ahead.json (the orbs the person said Go ahead anyway for). A prompt that names, or a write
// to, a file another orb is touching in the same project is blocked with a sentence, and the blocked prompt or write is
// kept in blocked-prompt.json or blocked-write.json for the status part's Needs line. An overlap gate that cannot read
// its files lets the work go on: only a protected path blocks on an error. atPrompt, atWrite and sayFor are ported from
// lib/overlap.js, and repoOf from lib/touching.js, which the hook cannot load; test/hook-run.test.js keeps them in step.
// Two things go further here, as what the hook prints reaches a terminal and a model: a word over 1,024 characters is
// never read as a path, and no control or direction character gets into a sentence.
// What the hook says after holding a prompt and the buttons of the status part's line for it come from one rule,
// heldFate: a prompt the line can show whole is typed back by Go ahead anyway; one too long to show, or one Claude Code
// would run as a command, gets a pass that lets the orb send it once (go-ahead.json once), and the person sends it
// again; one holding a character no one can see gets neither. The turn that prompt starts may write past the other
// orb until it ends (go-ahead.json turn, kept by the status part); no prompt goes through on it. A write of a settings
// file in a Claude Code config folder (guard-rules.json protected.config, formats.md "Claude Code config folders")
// goes to the guard like a write of Aidinal's own files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const atomic = require('./atomic.js');
const words = require('./step-words.js');
const { envGet } = require('./paths.js');
const { clip, safeText } = require('./redact.js');
const { staleCheck } = require('./hook-checks.js');

const ROOT = path.join(__dirname, '..');
const RULES_FILE = path.join(ROOT, 'guard-rules.json');
const GUARD_FILE = path.join(ROOT, 'guard.ps1');
const GUARD_WAIT_MS = 880 * 1000;          // the hook may run 900 s; the guard answers by 840 s
const GUARD_OUTPUT_MAX = 4 * 1024 * 1024;
const REAL_DEPTH_MAX = 64;
const TOOL_MAX = 120;
const PROMPT_KEEP_MAX = 60 * 1024;         // a held prompt is kept as long as its JSON fits this, all a Needs line holds for it
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const WRITE_TOOLS = Object.freeze(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const OTHERS_FILE = 'touching-others.json';
const GO_AHEAD_FILE = 'go-ahead.json';
const BLOCKED_PROMPT_FILE = 'blocked-prompt.json';
const BLOCKED_WRITE_FILE = 'blocked-write.json';
const DETAIL_MAX = 600;                    // a Needs line's detail (lib/needs.js), where a held prompt is shown
const HELD_LABEL = 'The held prompt: "';
const HASH = /^[0-9a-f]{64}$/;             // a held prompt's fingerprint, which a pass in go-ahead.json names it by
const CREDENTIALS_FILE = '.credentials.json';
const SLOTS_FOLDER = '.claude-accounts';
// What the hook says after the sentence about the other orb, by what Go ahead anyway can do for the held prompt.
const HINTS = Object.freeze({
  typable: 'The prompt was not sent. Go ahead anyway in the Needs you list sends it as it is.',
  long: 'The prompt was not sent. Press Go ahead anyway in the Needs you list, then send it again in this orb.',
  command: 'The prompt was not sent. A prompt that starts with an exclamation mark is never typed for you, so press Go ahead anyway in the Needs you list, then send it again in this orb.',
  hidden: 'The prompt was not sent because it holds characters that cannot be shown. Remove them and send it again.',
});
const WRITE_HINT = 'The write was blocked so two orbs do not change the same file. Tell the person: Go ahead anyway in Aidinal\'s Needs you list lets this orb write there.';
// lib/overlap.js
const STALE_MS = 30 * 60 * 1000;
const QUIET_STATES = Object.freeze(['idle', 'done']);
const SAY_MAX = 600;
const FILES_SHOWN = 3;
const KEPT_DONE = 3;
// A path with folders (either slash), or a top-level file name with an extension.
const PATH_TOKEN = /[\w@.~-]+(?:[\\/][\w@.~-]+)+[\\/]?|[\w-]+\.[A-Za-z]\w{0,7}/g;
// A prompt is read word by word (a path holds no space or quote), and a word longer than this is no path: the time to
// read a word grows with the square of its length.
const WORD = /[^\s"'`]+/g;
const WORD_MAX = 1024;
// C0 and C1 controls, line and paragraph separators and direction marks: none reaches a terminal or the model.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
// Characters no one can see, or that act on a terminal: C0 and C1 controls, line and paragraph separators, format
// characters (direction marks, zero-width characters, tags), private-use characters, lone surrogates, noncharacters,
// and every other character drawn as nothing (Default_Ignorable_Code_Point: variation selectors, fillers, the unassigned
// rest of the tag block). A run of variation selectors spells words as surely as tags do. One U+FE0E or U+FE0F right
// after a pictograph is seen, as it picks how the pictograph is drawn (a red heart); any other is not. HIDDEN leaves out
// tab and line feed, which a held prompt may hold. lib/needs.js takes this set from here (the hook cannot load it), so
// the Needs list refuses exactly what the hook calls hidden.
const LONE_SELECTOR = /(?<!\p{Extended_Pictographic})[\u{FE0E}\u{FE0F}]/u;
const IGNORABLE = /(?![\u{FE0E}\u{FE0F}])\p{Default_Ignorable_Code_Point}/u;
const UNSEEN = /[\u{7F}-\u{9F}\u{2028}\u{2029}\p{Cf}\p{Co}\p{Cs}\p{Noncharacter_Code_Point}]/u;
const anyOf = (...res) => new RegExp(res.map(re => re.source).join('|'), 'u');
const HIDDEN = anyOf(LONE_SELECTOR, IGNORABLE, UNSEEN, /[\u{0}-\u{8}\u{B}-\u{1F}]/u);
const HIDDEN_ALL = new RegExp(HIDDEN.source, 'gu');

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objOf = v => (isObj(v) ? v : {});
const list = v => (Array.isArray(v) ? v : []);
const idOf = v => (ID.test(str(v)) ? v : '');
const why = e => String(e && e.message ? e.message : e).replace(/\.$/, '');

/**
 * The hook input as an object, or null when it is not one.
 * @param {string} raw
 * @returns {object|null}
 */
function parseInput(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const v = JSON.parse(raw.replace(/^\uFEFF/, ''));
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * The orb's folder (AIDINAL_ORB_DIR) as a full path, or '' outside an orb.
 * @param {object} env
 * @returns {string}
 */
function orbDirOf(env) {
  const dir = str(envGet(env, 'AIDINAL_ORB_DIR')).trim();
  return dir && path.isAbsolute(dir) ? path.resolve(dir) : '';
}

// ---------- which repo a file is in (lib/touching.js) ----------
function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// The config file shared by every worktree of the repo whose .git entry sits in root.
function configFile(root) {
  const dotGit = path.join(root, '.git');
  if (isDir(dotGit)) return path.join(dotGit, 'config');
  const m = /^gitdir:\s*(.+)$/m.exec(readText(dotGit));
  if (!m) return '';
  const gitDir = path.resolve(root, m[1].trim());
  const common = readText(path.join(gitDir, 'commondir')).trim();
  return path.join(common ? path.resolve(gitDir, common) : gitDir, 'config');
}

function remoteName(configText) {
  const sections = configText.split(/^\s*\[/m);
  const urlOf = s => { const m = /^\s*url\s*=\s*(\S+)/m.exec(s); return m ? m[1] : ''; };
  const origin = sections.find(s => /^remote\s+"origin"\]/.test(s));
  const any = sections.find(s => /^remote\s+"/.test(s) && urlOf(s));
  const url = urlOf(origin || '') || urlOf(any || '');
  const last = url.replace(/[\\/]+$/, '').split(/[\\/:]/).pop() || '';
  return last.replace(/\.git$/i, '').toLowerCase();
}

function findRoot(start) {
  let dir = start;
  for (let i = 0; i < REAL_DEPTH_MAX; i += 1) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return '';
    dir = up;
  }
  return '';
}

const projectOfRoot = root => {
  const cfg = configFile(root);
  return (cfg && remoteName(readText(cfg))) || path.basename(root).toLowerCase();
};

/**
 * The repo a file is in, as lib/touching.js repoOf gives it: {root, project, rel}, or null outside a repo.
 * @param {string} file an absolute path
 * @returns {{root: string, project: string, rel: string}|null}
 */
function repoOf(file) {
  if (typeof file !== 'string' || !file) return null;
  const abs = path.resolve(file);
  const root = findRoot(path.dirname(abs));
  if (!root) return null;
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (!rel || rel.startsWith('..')) return null;
  return { root, project: projectOfRoot(root), rel };
}

const projectAt = dir => {
  const root = dir && path.isAbsolute(dir) ? findRoot(path.resolve(dir)) : '';
  return root ? projectOfRoot(root) : '';
};

// ---------- overlap (lib/overlap.js) ----------
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const norm = p => str(p).toLowerCase().replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').replace(/[/.,;:)]+$/, '');
const projectOf = o => str(o.project || (isObj(o.touching) ? o.touching.project : '')).trim().toLowerCase();
const filesOf = o => (isObj(o.touching) ? list(o.touching.files).filter(f => typeof f === 'string' && f) : []);
const covers = (wanted, file) => file === wanted || file.startsWith(`${wanted}/`);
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

/**
 * lib/overlap.js atPrompt: the paths a prompt names, and what the orb already touches, against the other orbs.
 * @param {{prompt: string, mine: object, others: object[], goAhead?: string[]|Set<string>, now?: number}} o
 * @returns {object|null} the match
 */
function atPrompt({ prompt, mine, others, goAhead, now = Date.now() } = {}) {
  if (!isObj(mine)) return null;
  const named = (str(prompt).match(WORD) || []).filter(w => w.length <= WORD_MAX).flatMap(w => w.match(PATH_TOKEN) || []).map(norm);
  const wanted = [...new Set([...named, ...filesOf(mine).map(norm)])].filter(Boolean);
  return bestMatch(wanted, mine, others, goAhead, now);
}

/**
 * lib/overlap.js atWrite: one file, {project, rel} or a path relative to mine's project, against the other orbs.
 * @param {{file: object|string, mine: object, others: object[], goAhead?: string[]|Set<string>, now?: number}} o
 * @returns {object|null} the match
 */
function atWrite({ file, mine, others, goAhead, now = Date.now() } = {}) {
  if (!isObj(mine)) return null;
  const rel = norm(isObj(file) ? file.rel : file);
  if (!rel) return null;
  const owner = isObj(file) && str(file.project) ? { ...mine, project: file.project } : mine;
  return bestMatch([rel], owner, others, goAhead, now);
}

const clean = (s, n) => safeText(str(s).replace(CONTROLS, ' ').replace(/"/g, "'"), n);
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
 * lib/overlap.js sayFor: who, which orb, how far along and what changed so far, in at most 600 characters.
 * @param {object} match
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
  return clip(sentences.filter(Boolean).join(' '), SAY_MAX);
}

// ---------- what Go ahead anyway can do for a held prompt ----------
/**
 * A held prompt as Go ahead anyway would type it and its line shows it: CRLF as LF, nothing else changed.
 * @param {string} prompt
 * @returns {string}
 */
const heldWords = prompt => str(prompt).replace(/\r\n/g, '\n');

/**
 * Words as a Needs line shows them: controls and direction marks as spaces, characters no one can see left out,
 * every run of spaces as one.
 * @param {string} s
 * @returns {string}
 */
const shownText = s => str(s).replace(CONTROLS, ' ').replace(HIDDEN_ALL, '').replace(/\s+/g, ' ').trim();

// The first sentence of shown words: up to the first period or question mark a space follows, or all of them.
function firstSentence(shown) {
  const end = /[.?](?= )/.exec(shown);
  return end ? shown.slice(0, end.index + 1) : shown;
}

/**
 * Whether Claude Code would run these words as a shell command: the first character that is not a space is an
 * exclamation mark. Go ahead anyway never types such words.
 * @param {string} words
 * @returns {boolean}
 */
const runsAsCommand = words => str(words).trimStart().startsWith('!');

/**
 * What Go ahead anyway can do for a held prompt. The hook's words and the status part's line both come from this:
 * 'typable' when the line shows it whole (the hook's first sentence and 'The held prompt: "<prompt>"' fit in a 600
 * character detail, and its JSON in the 60 KB a line keeps for it), so Go ahead anyway types it back; 'hidden' when
 * it holds a character no one can see, so Go ahead anyway is not offered; 'command' when Claude Code would run it as a
 * command, and 'long' for the rest, the prompt the hook could not keep among them: for these two Go ahead anyway lets
 * the orb send it once and types nothing.
 * @param {string} say the hook's sentences about the other orb
 * @param {string} prompt the held prompt, '' when the hook could not keep it
 * @returns {'typable'|'long'|'command'|'hidden'}
 */
function heldFate(say, prompt) {
  const words = heldWords(prompt);
  if (HIDDEN.test(words)) return 'hidden';
  if (runsAsCommand(words)) return 'command';
  if (!words || JSON.stringify(str(prompt)).length > PROMPT_KEEP_MAX) return 'long';
  const first = firstSentence(shownText(say));
  return (first ? first.length + 1 : 0) + `${HELD_LABEL}${words}"`.length <= DETAIL_MAX ? 'typable' : 'long';
}

/**
 * The fingerprint a pass in go-ahead.json names a held prompt by: SHA-256 of its words, CRLF as LF, ends trimmed.
 * @param {string} prompt
 * @returns {string} 64 hex characters
 */
const promptHash = prompt => crypto.createHash('sha256').update(heldWords(prompt).trim()).digest('hex');

/**
 * go-ahead.json as the gates read it: ids, the orbs Go ahead anyway was pressed for, which no gate stops this orb for
 * again; once, the passes it gave a held prompt it does not type, each {other, hash, at} letting the prompt with that
 * fingerprint past that orb until the status part spends it at the orb's next prompt; and turn, each {other, at}, the
 * orbs the turn that prompt started may write past, until the status part ends it with that turn. Only the write gate
 * reads turn. Entries not so shaped are left out.
 * @param {*} raw the file's JSON
 * @returns {{ids: string[], once: {other: string, hash: string, at: number}[], turn: {other: string, at: number}[]}}
 */
function goAheadOf(raw) {
  const g = objOf(raw);
  const timeOf = o => (Number.isFinite(o.at) ? o.at : 0);
  const once = list(g.once).filter(o => isObj(o) && idOf(o.other) && HASH.test(str(o.hash)))
    .map(o => ({ other: o.other, hash: o.hash, at: timeOf(o) }));
  const turn = list(g.turn).filter(o => isObj(o) && idOf(o.other)).map(o => ({ other: o.other, at: timeOf(o) }));
  return { ids: list(g.ids).filter(x => typeof x === 'string'), once, turn };
}

// ---------- the overlap gates ----------
// What the status part last wrote for this orb, or null when there is nothing to compare with.
function overlapFacts(orbDir) {
  const t = atomic.readJson(path.join(orbDir, OTHERS_FILE), null);
  if (!isObj(t) || t.v !== 1 || !isObj(t.mine) || !Array.isArray(t.others)) return null;
  const g = goAheadOf(atomic.readJson(path.join(orbDir, GO_AHEAD_FILE), null));
  return { mine: t.mine, others: t.others, goAhead: g.ids, once: g.once, turn: g.turn.map(o => o.other) };
}

/**
 * The prompt gate. A pass Go ahead anyway gave this prompt lets it past that orb; the turn a pass let through lets no
 * prompt past. On a match the prompt is kept in <orb>/blocked-prompt.json, with its fingerprint and what Go ahead
 * anyway can do for it (heldFate), for the status part's overlap line, and the hook prints the sentence and the hint
 * for that fate.
 * @param {object} input the UserPromptSubmit input
 * @param {string} orbDir
 * @param {number} now
 * @returns {{say: string, match: object, fate: string, text: string}|null} text is what the hook prints on stderr
 */
function promptGate(input, orbDir, now) {
  const facts = overlapFacts(orbDir);
  if (!facts) return null;
  const prompt = str(input.prompt);
  const hash = promptHash(prompt);
  const passed = facts.once.filter(o => o.hash === hash).map(o => o.other);
  const mine = projectOf(facts.mine) ? facts.mine : { ...facts.mine, project: projectAt(str(input.cwd)) };
  const match = atPrompt({ prompt, mine, others: facts.others, goAhead: [...facts.goAhead, ...passed], now });
  if (!match) return null;
  const say = sayFor(match);
  const fate = heldFate(say, prompt);
  const kept = JSON.stringify(prompt).length <= PROMPT_KEEP_MAX;
  atomic.writeJsonAtomic(path.join(orbDir, BLOCKED_PROMPT_FILE), { v: 1, prompt: kept ? prompt : '', hash, fate, match, say, at: now });
  return { say, match, fate, text: `${say} ${HINTS[fate]}` };
}

// The other orb a write runs into. The orbs Go ahead anyway was pressed for, and those the turn a pass let through may
// write past, are not in the way.
function writeMatch(paths, orbDir, now) {
  const facts = overlapFacts(orbDir);
  if (!facts) return null;
  const goAhead = [...facts.goAhead, ...facts.turn];
  for (const p of paths) {
    const file = repoOf(p);
    const match = file ? atWrite({ file, mine: facts.mine, others: facts.others, goAhead, now }) : null;
    if (match) return { file, match, say: sayFor(match) };
  }
  return null;
}

const deniedLine = (input, now) => {
  const tool = clip(input.tool_name, TOOL_MAX);
  return { t: now, e: 'denied', id: idOf(input.tool_use_id), tool, say: words.say(tool, objOf(input.tool_input)) };
};

// The write gate, after the guard let the write go: true when it blocked the write. Its own errors let the write go.
// The model reads who is in the way and how far along, never the other orb's own words (its done items); the person
// sees them in the Needs line.
function writeGate(input, paths, orbDir, stderr) {
  try {
    const now = Date.now();
    const hit = writeMatch(paths, orbDir, now);
    if (!hit) return false;
    atomic.writeJsonAtomic(path.join(orbDir, BLOCKED_WRITE_FILE), { v: 1, prompt: '', tool: clip(input.tool_name, TOOL_MAX), file: hit.file.rel, match: hit.match, say: hit.say, at: now });
    atomic.appendLine(path.join(orbDir, 'events.jsonl'), deniedLine(input, now));
    stderr.write(`${sayFor({ ...hit.match, done: [] })} ${WRITE_HINT}\n`);
    return true;
  } catch (e) {
    stderr.write(`Aidinal could not compare this write with what the other orbs are touching (${why(e)}), so the write went ahead.\n`);
    return false;
  }
}

// ---------- the guard's part of prewrite ----------
const systemRoot = env => str(envGet(env, 'SystemRoot')) || str(envGet(env, 'windir')) || path.join('C:', path.sep, 'Windows');
// \\?\ before a drive letter only lifts the length limit, so it goes, as guard.ps1 drops it. Before a volume, a device
// or a share (UNC) it stays: dropping it there would turn the path into a harmless-looking relative one. Any other
// spelling (//?/ among them) is left to the identity of the file it names.
const LONG_DRIVE = /^\\\\\?\\(?=[A-Za-z]:)/;
// A share, a volume, a device or a long path: two slashes first.
const TWO_SLASHES = /^[\\/]{2}/;

// A path read the way guard.ps1's Resolve-PathFrom reads it: quotes trimmed, \\?\ dropped before a drive, ~ and /c/
// expanded.
function resolveFrom(base, p, env) {
  let q = str(p).trim().replace(/^["']+|["']+$/g, '').replace(LONG_DRIVE, '');
  if (!q) return '';
  if (q === '~' || q.startsWith('~/') || q.startsWith('~\\')) q = str(envGet(env, 'USERPROFILE')) + q.slice(1);
  const drive = /^\/([a-zA-Z])(\/|$)/.exec(q);
  if (drive) q = `${drive[1]}:/${q.slice(3)}`;
  return path.resolve(base, q).replace(/[\\/]+$/, '');
}

// A path only the guard should judge: a stream or drive-relative colon, a wildcard, a device or share, a trailing dot.
function unusual(p) {
  const q = str(p).trim().replace(/^["']+|["']+$/g, '').replace(LONG_DRIVE, '');
  if (/[*?"<>|\u0000-\u001f]/.test(q) || TWO_SLASHES.test(q)) return true;
  if (q.indexOf(':') >= 0 && !(q.indexOf(':') === 1 && /^[A-Za-z]:[\\/]/.test(q) && q.indexOf(':', 2) < 0)) return true;
  return /[. ]$/.test(q.split(/[\\/]/).pop());
}

// Windows drops trailing dots and spaces from a new file's name, so they go from the last part of a path too.
const trimmedName = parts => (parts.length ? [...parts.slice(0, -1), parts[parts.length - 1].replace(/[. ]+$/, '')] : []);

/**
 * The path with every link, short name, device prefix and stream name resolved, through the nearest folder that exists.
 * @param {string} full
 * @returns {string} '' when nothing on the way exists
 */
function realOf(full) {
  let dir = full;
  let rest = [];
  for (let i = 0; i < REAL_DEPTH_MAX; i += 1) {
    try {
      return path.join(fs.realpathSync.native(dir), ...trimmedName(rest));
    } catch {
      const up = path.dirname(dir);
      if (up === dir) return '';
      rest = [path.basename(dir), ...rest];
      dir = up;
    }
  }
  return '';
}

// A file's identity here (its volume and file number), the same through every spelling of its path, links followed;
// '' when it cannot be read or its drive gives no file numbers.
function identityOf(p) {
  try {
    const s = fs.statSync(p, { bigint: true });
    return s.ino ? `${s.dev}:${s.ino}` : '';
  } catch {
    return '';
  }
}

// The folders that hold the files guard-rules.json protects, and every folder above them, by identity.
function knownFolders(bases) {
  const known = new Map();
  for (const base of bases.filter(Boolean)) {
    let dir = base;
    for (let i = 0; i < REAL_DEPTH_MAX; i += 1) {
      const id = identityOf(dir);
      if (id && !known.has(id)) known.set(id, dir);
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return known;
}

// A path spelled through a share, a volume or a device, spelled again from the nearest folder above it that is a known
// folder. seen says whether any folder on the way could be read at all.
function localSpelling(full, known) {
  let dir = full;
  let rest = [];
  let seen = false;
  for (let i = 0; i < REAL_DEPTH_MAX; i += 1) {
    const id = identityOf(dir);
    if (known.has(id)) return { local: path.join(known.get(id), ...trimmedName(rest)), seen: true };
    seen = seen || Boolean(id);
    const up = path.dirname(dir);
    if (up === dir) break;
    rest = [path.basename(dir), ...rest];
    dir = up;
  }
  return { local: '', seen };
}

function likeRegex(glob) {
  const body = str(glob).split('').map(ch => (ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${body}$`, 'i');
}

function relativeTo(base, full) {
  if (!base || !full.toLowerCase().startsWith(base.toLowerCase() + path.sep)) return '';
  return full.slice(base.length + 1).split(path.sep).join('/');
}

// The folders guard-rules.json's root, data and orb lists are read from, as full paths ('' when not set).
function ruleFolders(env, cwd) {
  const dirs = { root: ROOT, data: str(envGet(env, 'AIDINAL_DATA')), orb: str(envGet(env, 'AIDINAL_ORB_DIR')) };
  return Object.fromEntries(Object.entries(dirs).map(([k, dir]) => [k, dir ? resolveFrom(cwd, dir, env) : '']));
}

// ---------- Claude Code config folders (formats.md "Claude Code config folders") ----------
function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// Whether two spellings name one folder: the same path (case aside), the same real path or the same identity, so a
// junction, a short name or a device prefix is the folder it leads to.
function sameFolder(a, b) {
  if (!a || !b) return false;
  if (path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()) return true;
  const [realA, realB] = [realOf(a), realOf(b)];
  if (realA && realA.toLowerCase() === realB.toLowerCase()) return true;
  const id = identityOf(a);
  return Boolean(id) && id === identityOf(b);
}

// The account slots root: accounts.slotsDir in <AIDINAL_DATA>/config.json, or <home>/.claude-accounts when that is
// empty or cannot be read. A setting that is not a full path is not one config.json can hold, so it is not read.
function slotsRoot(data, home) {
  const config = data ? atomic.readJson(path.join(data, 'config.json'), null) : null;
  const given = isObj(config) && isObj(config.accounts) ? str(config.accounts.slotsDir).trim() : '';
  if (given && path.isAbsolute(given)) return path.resolve(given);
  return home ? path.join(home, SLOTS_FOLDER) : '';
}

// Where a call's Claude Code config folders are: <home>/.claude and the folder its CLAUDE_CONFIG_DIR names, and the
// slots root, each folder directly under which is one. <home> is USERPROFILE, else HOME, from the call's environment.
function configPlaces(env, cwd) {
  const homeGiven = str(envGet(env, 'USERPROFILE')).trim() || str(envGet(env, 'HOME')).trim();
  const home = homeGiven ? resolveFrom(cwd, homeGiven, env) : '';
  const named = str(envGet(env, 'CLAUDE_CONFIG_DIR')).trim();
  const folders = [home && path.join(home, '.claude'), named && resolveFrom(cwd, named, env)].filter(Boolean);
  return { folders, slots: slotsRoot(ruleFolders(env, cwd).data, home) };
}

// The file names protected.config lists, case aside. A missing list, or one that is not a list, counts as empty, and
// then no config folder is looked for.
const configNames = given => list(given).filter(n => typeof n === 'string' && n.trim()).map(n => n.trim().toLowerCase());
const NO_PLACES = Object.freeze({ folders: Object.freeze([]), slots: '' });

// Whether full is a listed file in a Claude Code config folder: <home>/.claude, the folder CLAUDE_CONFIG_DIR names, a
// folder directly under the slots root, or any folder that holds .credentials.json (a moved slot).
function inConfigFolder(full, names, places) {
  if (!names.includes(path.basename(full).toLowerCase())) return false;
  const folder = path.dirname(full);
  if (places.folders.some(f => sameFolder(folder, f))) return true;
  const up = path.dirname(folder);
  if (up !== folder && places.slots && sameFolder(up, places.slots)) return true;
  return isFile(path.join(folder, CREDENTIALS_FILE));
}

// Whether a full path is one guard-rules.json protects: under the app, AIDINAL_DATA or AIDINAL_ORB_DIR, anywhere, or a
// settings file in a Claude Code config folder.
function isProtected(full, rules, env, cwd, places) {
  const prot = objOf(rules.protected);
  const dirs = ruleFolders(env, cwd);
  const sets = [[dirs.root, prot.root], [dirs.data, prot.data], [dirs.orb, prot.orb]];
  for (const [lexical, globs] of sets) {
    for (const base of new Set([lexical, lexical && realOf(lexical)])) {
      const rel = relativeTo(base, full);
      if (rel && list(globs).some(g => likeRegex(g).test(rel))) return true;
    }
  }
  const slashed = full.split(path.sep).join('/').toLowerCase();
  if (list(prot.anywhere).some(end => slashed.endsWith('/' + str(end).toLowerCase()))) return true;
  return inConfigFolder(full, configNames(prot.config), places);
}

function readRules() {
  const rules = atomic.readJson(RULES_FILE, null);
  if (!isObj(rules) || !isObj(rules.protected)) throw new Error('guard-rules.json could not be read');
  return rules;
}

// A path with two slashes first always goes to the guard, spelled from this computer's own folders (bases, and every
// folder above them) when its identity says where it is, so the guard judges the file it names. A protected spelling
// goes first. A path nothing on the way to could be read is unknown, and its write is blocked.
function farCall(full, real, judged, ask, bases) {
  const named = localSpelling(full, knownFolders(bases));
  if (!named.local && !named.seen && !real) return { unknown: true, paths: [] };
  const paths = [named.local, named.local && realOf(named.local), real, full].filter(Boolean);
  const file = paths.find(judged) || named.local || full;
  return { send: true, paths, call: file === full ? undefined : ask(file) };
}

/**
 * What goes to the guard: nothing for a plain path; the call itself; or, when the hook found a protected file by
 * another spelling (a relative path, a link, a short name, a device prefix, a share or a stream name), the call with
 * the path the hook found, so the guard judges that file whatever way it would read the spelling.
 * @param {object} input the PreToolUse input
 * @param {object} env the call's environment
 * @param {object} [rules] guard-rules.json as read; read from the app's folder when not given
 * @returns {{send?: boolean, unknown?: boolean, paths: string[], call?: object}}
 */
function guardCall(input, env, rules) {
  const toolInput = objOf(input.tool_input);
  const key = str(toolInput.file_path) ? 'file_path' : 'notebook_path';
  const given = str(toolInput[key]);
  const cwd = resolveFrom(process.cwd(), str(input.cwd), env) || process.cwd();
  const full = given ? resolveFrom(cwd, given, env) : '';
  if (!full) return { send: true, paths: [] };
  const judging = rules || readRules();
  const places = configNames(objOf(judging.protected).config).length ? configPlaces(env, cwd) : NO_PLACES;
  const real = realOf(full);
  const judged = file => isProtected(file, judging, env, cwd, places);
  const ask = file => ({ ...input, tool_input: { ...toolInput, [key]: file } });
  const bases = [...Object.values(ruleFolders(env, cwd)), ...places.folders, places.slots];
  if (TWO_SLASHES.test(full)) return farCall(full, real, judged, ask, bases);
  const paths = [full, real].filter(Boolean);
  if (judged(full)) return { send: true, paths, call: full === given ? undefined : ask(full) };
  if (real && real.toLowerCase() !== full.toLowerCase() && judged(real)) return { send: true, paths, call: ask(real) };
  return { send: unusual(given), paths };
}

const block = (stderr, sentence) => { stderr.write(sentence + '\n'); return 2; };

function runGuard(raw, input, env, io) {
  const given = str(list(io.args)[0]);
  const powershell = given && path.isAbsolute(given) ? given : path.join(systemRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = childProcess.spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', GUARD_FILE],
    { input: raw, env, encoding: 'utf8', windowsHide: true, timeout: GUARD_WAIT_MS, maxBuffer: GUARD_OUTPUT_MAX });
  if (r.error) return block(io.stderr, `Aidinal could not start its guard for this write, so the write was blocked. The error was: ${r.error.message}.`);
  if (r.stdout) io.stdout.write(r.stdout);
  if (r.stderr) io.stderr.write(r.stderr);
  if (r.status === 0) return 0;
  if (io.orbDir) atomic.appendLine(path.join(io.orbDir, 'events.jsonl'), deniedLine(input, Date.now()));
  return 2;
}

/**
 * The synchronous PreToolUse gate for Write, Edit, MultiEdit and NotebookEdit. A write to one of Aidinal's own files
 * waits for the guard, and anything that goes wrong there blocks the write. A write that goes ahead meets the overlap
 * gate, then makes a check of its repo stale.
 * @param {string} raw the hook input
 * @param {object} env
 * @param {{stdout: {write: Function}, stderr: {write: Function}, args?: string[]}} io args[0] is the guard's PowerShell
 * @returns {number} 0 to let the write go, 2 to block it
 */
function prewrite(raw, env, io) {
  try {
    const input = parseInput(raw);
    if (!input) return block(io.stderr, 'Aidinal could not read this write, so the write was blocked.');
    if (!WRITE_TOOLS.includes(str(input.tool_name))) return 0;
    const call = guardCall(input, env);
    if (call.unknown) return block(io.stderr, 'Aidinal could not tell which file this write changes, so the write was blocked.');
    const orbDir = orbDirOf(env);
    const code = call.send ? runGuard(call.call ? JSON.stringify(call.call) : raw, input, env, { ...io, orbDir }) : 0;
    if (code !== 0 || !orbDir) return code;
    if (writeGate(input, call.paths, orbDir, io.stderr)) return 2;
    staleCheck(orbDir, call.paths, Date.now(), realOf);
    return 0;
  } catch (e) {
    return block(io.stderr, `Aidinal's write check hit an error, so the write was blocked. The error was: ${why(e)}.`);
  }
}

module.exports = {
  prewrite, promptGate, guardCall, atPrompt, atWrite, sayFor, repoOf, realOf, parseInput, orbDirOf,
  heldFate, heldWords, shownText, promptHash, goAheadOf, runsAsCommand,
  OTHERS_FILE, GO_AHEAD_FILE, BLOCKED_PROMPT_FILE, BLOCKED_WRITE_FILE, STALE_MS, PROMPT_KEEP_MAX, HELD_LABEL, HINTS, HASH, HIDDEN,
};
