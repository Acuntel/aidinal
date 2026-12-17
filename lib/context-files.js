'use strict';
// What every orb is told, found where it lives, for the Context section in Settings (parts/72-context.js). Four kinds:
//   Only you              your own CLAUDE.md in your Claude folder, the files it pulls in with @ lines (5 deep, as
//                         Claude Code does), This computer (words, not a file), your own Covort context files
//                         (lib/personal-pack.js), what you know about each workspace (its digest), your Covort
//                         preferences, Claude's memory for the folders orbs work in, and every rule file under rules/
//   Where your orbs work  CLAUDE.md, CLAUDE.local.md, .claude/CLAUDE.md, AGENTS.md and .claude/rules in the folders orbs
//                         work in and every folder above them (never the drive's root, never at or above the ceiling),
//                         then the projects right inside the work folder; each says whether the file is in a repo
//   Everyone in <space>   each workspace's shared rules, its context files (the repo's context/ folder, each person's
//                         workspace-context/ with "Added by <Name>", and yours kept on this computer until the repo is
//                         connected), workspace.json and every person's notes list, from Covort's copy of its repo
//   From Covort           the rules files Covort writes for a workspace's orbs, a personal orb and the main orb, the
//                         whole of each workspace's context, and the newest context block an orb was given
// A file shown twice is shown once, where it comes first. Only data comes out: an id, a label, what it is, who has it,
// where it lives, when it changed and how big it is. readView gives one part of one file with its keys hidden. Nothing
// here writes a file or starts a program.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const T = require('./context-text');
const workspace = require('./workspace');
const personalPack = require('./personal-pack');
const contextPack = require('./context-pack');
const { CAP: BLOCK_CAP } = require('./context-block');

const MAX_UP = 40;
const IMPORT_DEPTH = 5;
const IMPORT_BYTES = 256 * 1024;
const RULES_MAX = 120;
const RULES_DEPTH = 6;
// How many names one walk of a rules folder looks at, so a folder that leads into a huge tree stays quick.
const WALK_ENTRIES = 2000;
// A path that starts with two slashes is a share on another computer or a device; an @ line is never followed there.
const REMOTE = /^[\\/]{2}/;
// The kinds of file Open in editor hands to Windows: plain text only, never anything that could run as a program.
const TEXT_KINDS = Object.freeze(['.md', '.markdown', '.mdx', '.txt', '.text', '.json', '.jsonc', '.jsonl', '.json5', '.yaml', '.yml', '.toml',
  '.ini', '.cfg', '.conf', '.csv', '.tsv', '.log', '.rst', '.adoc', '.org']);
const SUBFOLDERS_MAX = 60;
const READ_MAX = 2 * 1024 * 1024;
const TAIL_BYTES = 256 * 1024;
const ID_CHARS = 12;
const HEX = /^#[0-9a-f]{6}$/i;           // an orb's own glass colour, or a person's
const WS_ID = /^[a-z0-9-]{1,40}$/;
const PROJECT_FILES = Object.freeze(['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md']);
const ONLY_YOU = 'Only you';
// A workspace context file (CTX decision 1): its name, and how many a workspace's orbs read.
const WS_FILE = /^[a-z0-9][a-z0-9-]{0,60}\.(?:md|txt)$/;
const WS_FILES_MAX = 40;
const TEXT_FILE = /\.(?:md|txt)$/i;
const LEFT_OUT = 'Left out';
const IN_REPO = 'Everyone with this repo';
const BLOCK_WORDS = BLOCK_CAP.toLocaleString('en-US');
const SAY = Object.freeze({
  personal: 'Your own instructions, rules and memory, which Claude Code reads in every orb, what Covort tells every orb about this computer, your own context files and your Covort preferences. Nobody else sees them.',
  projects: 'Claude Code reads these in the folders your orbs work in and in the folders above them. A file kept in a repo reaches everyone who has the repo.',
  noProjects: 'None of the folders your orbs work in has a CLAUDE.md or an AGENTS.md yet.',
  covort: 'What Covort itself adds for your orbs, written on this computer from your settings.',
  noSpace: 'You are not in a workspace, so nothing here is shared.',
  noSpaceSay: 'A workspace keeps shared files in its private repo for everyone in it.',
  instructions: 'Claude Code reads these in every orb, on every account.',
  noInstructions: 'You have not written any yet. Claude Code reads CLAUDE.md in the .claude folder in your home folder when there is one.',
  imported: 'Your instructions bring this file in with an @ line.',
  prefs: 'This computer\'s Covort settings, in words.',
  memory: 'What Claude Code keeps about this folder, read as each orb there starts.',
  'CLAUDE.md': 'Claude Code reads it in this folder and in every folder under it.',
  'CLAUDE.local.md': 'Your own notes for this folder, kept out of the repo.',
  '.claude/CLAUDE.md': 'Claude Code reads it in this folder and in every folder under it.',
  'AGENTS.md': 'The instructions other coding agents read in this folder.',
  projectRule: 'A rule Claude Code reads in this folder.',
  shared: 'Every orb in the workspace reads these.',
  noShared: 'The workspace has no shared rules yet.',
  wsFile: 'Who is in it, how its orbs ship and which checks count.',
  orbRules: 'Covort\'s rules, given to every orb as it starts.',
  hubRules: 'The main orb\'s rules, given to it as it starts.',
  spaceRules: 'Covort\'s rules, the workspace\'s context and your personal context, given to each of its orbs as it starts.',
  notWritten: 'Covort writes this when it starts.',
  noBlock: 'No orb has been told about others yet. When orbs work side by side, each one is given a short note about the rest with every message.',
  nothing: 'There is nothing to read here yet.',
  gone: 'This file is not there any more. It may have been moved or deleted.',
  unreadable: 'Covort could not read this file. Open it in your editor instead.',
  notText: 'This file is not text, so open it in your editor.',
  computer: 'What every orb on this computer is told about it.',
  personalFile: 'Every orb on this computer reads it, in every workspace.',
  personalRules: 'Covort\'s rules and your personal context, given to each orb outside a workspace as it starts.',
  leftOut: Object.freeze({
    secret: 'Covort leaves this file out because it looks like it holds a key, a password or an email address.',
    credential: 'Covort leaves this file out because a line in it looks like a key, a token or a password.',
    size: 'Covort leaves this file out because it is more than 256 KB.',
    text: 'Covort leaves this file out because it is not plain text.',
    many: 'Covort leaves this file out because there are more than 40 context files.',
    name: 'Covort leaves this file out because its name is not lower case letters, digits and dashes ending in .md or .txt.',
  }),
  digest: name => `A short digest of the ${name} context. Your orbs outside every workspace and the main orb are given it.`,
  repoFile: name => `In the repo's context folder. Every ${name} orb reads it.`,
  memberFile: name => `Every ${name} orb reads it.`,
  pending: name => `Only on this computer until ${name}'s private repo is connected.`,
  pack: name => `Every ${name} context file in one place. A ${name} orb is told to read it before work it covers.`,
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const isAbs = v => typeof v === 'string' && v !== '' && path.isAbsolute(v);
const keyOf = file => path.resolve(file).toLowerCase();
const samePath = (a, b) => keyOf(a).replace(/[\\/]+$/, '') === keyOf(b).replace(/[\\/]+$/, '');
const slashed = p => p.split(path.sep).join('/');
const titleOf = id => str(id).split(/[-_\s]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
const idOf = (group, key) => crypto.createHash('sha256').update(`${group}\n${key}`).digest('hex').slice(0, ID_CHARS);
const isInside = (child, parent) => { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

function statOf(fsx, file) {
  try {
    const st = fsx.statSync(file);
    return st.isFile() ? { changedAt: st.mtimeMs, size: st.size } : null;
  } catch { return null; }
}

function isDir(fsx, dir) {
  try { return fsx.statSync(dir).isDirectory(); } catch { return false; }
}

function exists(fsx, p) {
  try { fsx.statSync(p); return true; } catch { return false; }
}

/**
 * Where a file lives, short: under the home folder it starts with ~, elsewhere it is the full path.
 * @param {string} home
 * @param {string} file
 * @returns {string}
 */
function whereOf(home, file) {
  if (!isAbs(home) || !isAbs(file) || !isInside(file, home) || samePath(file, home)) return str(file);
  return `~${path.sep}${path.relative(path.resolve(home), path.resolve(file))}`;
}

/** An item for a file that is there; one that went between two looks keeps no time or size. */
function fileItem(w, group, file, st, fields) {
  const when = st ? { changed: T.changedText(st.changedAt, w.now), size: T.sizeText(st.size) } : { changed: '', size: '' };
  return { id: idOf(group, keyOf(file)), kind: 'file', ...fields, file, where: whereOf(w.home, file), ...when };
}

const missingItem = (group, label, note) => ({ id: idOf(group, `missing\n${label}`), kind: 'missing', label, note, file: '' });

// The folder's name as the page says it: your home folder, or its last part.
const folderName = (w, dir) => (isAbs(w.home) && samePath(dir, w.home) ? 'your home folder' : path.basename(dir) || dir);

// ---------- Only you ----------

/**
 * The files an @ line pulls in from a text: after a space or at a line's start, outside code, trailing punctuation cut.
 * @param {*} text
 * @returns {string[]}
 */
function importsOf(text) {
  const prose = str(text).replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
  return [...prose.matchAll(/(?:^|\s)@([^\s`]+)/g)].map(m => m[1].replace(/[.,;:!?)\]]+$/, '')).filter(ref => ref && !ref.includes('@'));
}

// Where an @ line points, or '' for a share on another computer or a device, which is never looked at.
function resolveImport(ref, from, home) {
  if (REMOTE.test(ref)) return '';
  if (/^~[\\/]/.test(ref)) return isAbs(home) ? path.join(home, ref.slice(2)) : '';
  const target = path.isAbsolute(ref) ? path.resolve(ref) : path.resolve(path.dirname(from), ref);
  return REMOTE.test(target) && !REMOTE.test(from) ? '' : target;
}

function readSmall(fsx, file) {
  const st = statOf(fsx, file);
  if (!st || st.size > IMPORT_BYTES) return '';
  try { return String(fsx.readFileSync(file, 'utf8')); } catch { return ''; }
}

// Every file the instructions pull in, depth first, each once. The visited set and the list are this call's own.
function importedFiles(w, first) {
  const visited = new Set([keyOf(first)]);
  const found = [];
  const walk = (file, depth) => {
    if (depth >= IMPORT_DEPTH) return;
    for (const ref of importsOf(readSmall(w.fsx, file))) {
      const target = resolveImport(ref, file, w.home);
      if (!target || visited.has(keyOf(target)) || !statOf(w.fsx, target)) continue;
      visited.add(keyOf(target));
      found.push(target);
      walk(target, depth + 1);
    }
  };
  walk(first, 0);
  return found;
}

// Every .md file under a folder, by name, depth first, through links once each, at most RULES_MAX, looking at no more
// than WALK_ENTRIES names in all.
function markdownUnder(w, top) {
  const found = [];
  const seenDirs = new Set();
  let looked = 0;
  const walk = (dir, depth) => {
    let real;
    try { real = w.fsx.realpathSync(dir).toLowerCase(); } catch { return; }
    if (depth > RULES_DEPTH || seenDirs.has(real) || looked >= WALK_ENTRIES) return;
    seenDirs.add(real);
    let entries;
    try { entries = w.fsx.readdirSync(dir).sort((a, b) => a.localeCompare(b)); } catch { return; }
    for (const name of entries) {
      if (found.length >= RULES_MAX || looked >= WALK_ENTRIES) return;
      looked += 1;
      const full = path.join(dir, name);
      if (isDir(w.fsx, full)) walk(full, depth + 1);
      else if (/\.md$/i.test(name) && statOf(w.fsx, full)) found.push(full);
    }
  };
  if (isAbs(top) && isDir(w.fsx, top)) walk(top, 0);
  return found;
}

function instructionItems(w, f) {
  const file = isAbs(f.claudeDir) ? path.join(f.claudeDir, 'CLAUDE.md') : '';
  const st = file ? statOf(w.fsx, file) : null;
  if (!st) return [missingItem('personal', 'Your instructions', SAY.noInstructions)];
  const pulled = importedFiles(w, file).map(p => fileItem(w, 'personal', p, statOf(w.fsx, p), { label: `Pulled in: ${path.basename(p)}`, say: SAY.imported }));
  return [fileItem(w, 'personal', file, st, { label: 'Your instructions', say: SAY.instructions }), ...pulled];
}

function prefsItem(w, f) {
  const file = isAbs(f.dataDir) ? path.join(f.dataDir, 'config.json') : '';
  const item = fileItem(w, 'personal', file || 'prefs', file ? statOf(w.fsx, file) : null, { label: 'Your Covort preferences', say: SAY.prefs });
  return { ...item, id: idOf('personal', 'prefs'), kind: 'prefs', file, where: whereOf(w.home, file) };
}

// The nearest folder at or above dir that holds a .git, below the ceiling; '' when there is none.
function repoRoot(w, dir) {
  return ancestors(w, dir).find(d => exists(w.fsx, path.join(d, '.git'))) || '';
}

function memoryItems(w, f) {
  if (!isAbs(f.claudeDir)) return [];
  const folders = w.folders.flatMap(dir => [dir, repoRoot(w, dir)]).filter(Boolean);
  return folders.map(dir => ({ dir, file: path.join(f.claudeDir, 'projects', memorySlug(dir), 'memory', 'MEMORY.md') }))
    .map(m => ({ ...m, st: statOf(w.fsx, m.file) })).filter(m => m.st)
    .map(m => fileItem(w, 'personal', m.file, m.st, { label: `Claude's memory for ${folderName(w, m.dir)}`, say: SAY.memory }));
}

function ruleItems(w, f) {
  if (!isAbs(f.claudeDir)) return [];
  const top = path.join(f.claudeDir, 'rules');
  return markdownUnder(w, top).map(file => fileItem(w, 'personal', file, statOf(w.fsx, file), { label: `Rule: ${slashed(path.relative(top, file))}` }));
}

// This computer: words the part gives as it is read (CTM's memory rule, else its memory and threads), never a file.
const computerItem = () => ({ id: idOf('personal', 'computer'), kind: 'computer', label: 'This computer', say: SAY.computer, file: '', where: '', changed: '', size: '' });

// A file left out says why, as its sentence on the computer and as its note on a paired device.
const leftOut = skip => { const say = SAY.leftOut[skip] || SAY.leftOut.text; return { tag: LEFT_OUT, say, note: say }; };

// Your own Covort context files (lib/personal-pack.js), each one yours to remove; one left out says why.
function personalFileItems(w, f) {
  if (!isAbs(f.dataDir)) return [];
  return personalPack.list(f.dataDir, { fsx: w.fsx }).map(p => fileItem(w, 'personal', p.file, { changedAt: p.changedAt, size: p.size },
    { label: p.title, ...(p.skip ? leftOut(p.skip) : { say: SAY.personalFile }), own: { scope: 'personal', name: p.name } }));
}

// What you know about each workspace: the digest Covort made of its context, when there is one.
function digestItems(w, f, spaces) {
  if (!isAbs(f.dataDir)) return [];
  return spaces.map(s => ({ s, file: path.join(f.dataDir, 'generated', `digest-${s.id}.md`) })).map(x => ({ ...x, st: statOf(w.fsx, x.file) })).filter(x => x.st)
    .map(x => fileItem(w, 'personal', x.file, x.st, { label: `What you know about ${x.s.name}`, say: SAY.digest(x.s.name) }));
}

function personalGroup(w, f, spaces) {
  const items = [...instructionItems(w, f), computerItem(), ...personalFileItems(w, f), ...digestItems(w, f, spaces), prefsItem(w, f), ...memoryItems(w, f), ...ruleItems(w, f)];
  const adds = isObj(f.adds) && f.adds.personal === true && isAbs(f.dataDir) ? { adds: { scope: 'personal' } } : {};
  return { id: 'personal', title: ONLY_YOU, say: SAY.personal, empty: SAY.noInstructions, ...adds, items };
}

// ---------- where your orbs work ----------

/**
 * The folder Claude Code keeps a folder's memory and chats under: every character but letters and digits becomes -.
 * @param {string} folder
 * @returns {string}
 */
function memorySlug(folder) {
  return str(folder).replace(/[^A-Za-z0-9]/g, '-');
}

function tailText(fsx, file) {
  const fd = fsx.openSync(file, 'r');
  try {
    const size = fsx.fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(length);
    fsx.readSync(fd, buf, 0, length, size - length);
    return buf.toString('utf8');
  } finally { fsx.closeSync(fd); }
}

const parsed = line => { try { return JSON.parse(line); } catch { return null; } };

/**
 * Where an orb works now: the folder of the last session or prompt line in its events file.
 * @param {string} file the orb's events.jsonl
 * @param {object} [fsx]
 * @returns {string} '' when it cannot be read or names none
 */
function lastCwd(file, fsx = fs) {
  if (!isAbs(file)) return '';
  let text;
  try { text = tailText(fsx, file); } catch { return ''; }
  const hit = text.split('\n').reverse().map(parsed).find(e => isObj(e) && (e.e === 'session' || e.e === 'prompt') && isAbs(e.cwd));
  return hit ? hit.cwd : '';
}

// The folder and every folder above it, never the drive's root and never at or above the ceiling.
function ancestors(w, dir) {
  const start = path.resolve(dir);
  if (w.ceiling && !isInside(start, w.ceiling)) return [start];
  const out = [];
  let at = start;
  for (let i = 0; i < MAX_UP; i += 1) {
    const parent = path.dirname(at);
    if (parent === at || (w.ceiling && samePath(at, w.ceiling))) break;
    out.push(at);
    at = parent;
  }
  return out;
}

// The folders right inside the work folder, by name, leaving out hidden ones and node_modules.
function subfolders(w, dir) {
  let names;
  try { names = w.fsx.readdirSync(dir).sort((a, b) => a.localeCompare(b)); } catch { return []; }
  return names.filter(n => !n.startsWith('.') && n !== 'node_modules').map(n => path.join(dir, n)).filter(p => isDir(w.fsx, p)).slice(0, SUBFOLDERS_MAX);
}

function uniqueDirs(dirs) {
  return dirs.filter((d, i) => dirs.findIndex(x => samePath(x, d)) === i);
}

// An orb as Context names it: its name and its own glass colour ('' when it has none), never more.
const orbOf = o => ({ name: str(o.name), color: HEX.test(str(o.color)) ? o.color.toLowerCase() : '' });
// The orbs working in this folder or below it: Claude Code reads its files for them.
const orbsIn = (w, dir) => w.orbs.filter(o => o.cwd && isInside(o.cwd, dir)).map(orbOf);

function projectFileItem(w, dir, name, repo) {
  const file = path.join(dir, ...name.split('/'));
  const st = statOf(w.fsx, file);
  if (!st) return null;
  const tag = name !== 'CLAUDE.local.md' && repo ? IN_REPO : ONLY_YOU;
  return fileItem(w, 'projects', file, st, { label: `${name} in ${folderName(w, dir)}`, say: SAY[name], tag, orbs: orbsIn(w, dir) });
}

function projectRuleItems(w, dir, repo) {
  const top = path.join(dir, '.claude', 'rules');
  return markdownUnder(w, top).map(file => fileItem(w, 'projects', file, statOf(w.fsx, file),
    { label: `Rule in ${folderName(w, dir)}: ${slashed(path.relative(top, file))}`, say: SAY.projectRule, tag: repo ? IN_REPO : ONLY_YOU, orbs: orbsIn(w, dir) }));
}

function projectsGroup(w, f) {
  const chains = uniqueDirs(w.folders.flatMap(dir => ancestors(w, dir)));
  const subs = isAbs(f.workdir) ? subfolders(w, f.workdir).filter(d => !chains.some(c => samePath(c, d))) : [];
  const fromChain = chains.flatMap(dir => {
    const repo = Boolean(repoRoot(w, dir));
    return [...PROJECT_FILES.map(name => projectFileItem(w, dir, name, repo)).filter(Boolean), ...projectRuleItems(w, dir, repo)];
  });
  const fromSubs = subs.flatMap(dir => {
    const repo = Boolean(repoRoot(w, dir));
    return PROJECT_FILES.map(name => projectFileItem(w, dir, name, repo)).filter(Boolean);
  });
  return { id: 'projects', title: 'Where your orbs work', say: SAY.projects, empty: SAY.noProjects, items: [...fromChain, ...fromSubs] };
}

// ---------- everyone in a workspace ----------

function spacesOf(f) {
  return list(f.spaces).filter(s => isObj(s) && WS_ID.test(str(s.id))).map(s => {
    const main = isAbs(f.dataDir) ? path.join(f.dataDir, 'workspaces', s.id, 'main') : '';
    const read = main ? workspace.readWorkspace(main) : { ok: false, workspace: null };
    const name = (read.ok && read.workspace.name) || str(s.name).trim() || titleOf(s.id);
    return { id: s.id, name, main, ws: read.ok ? read.workspace : null };
  });
}

const personOf = p => (isObj(p) && HEX.test(str(p.color)) ? { person: { name: str(p.name), color: p.color.toLowerCase() } } : {});

// The .md and .txt files right in a folder, by name, each a plain file (never a link to elsewhere).
function textFilesIn(w, dir) {
  let names;
  try { names = w.fsx.readdirSync(dir); } catch { return []; }
  return names.filter(n => TEXT_FILE.test(n) && !n.startsWith('.')).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
    .map(n => path.join(dir, n)).filter(file => { try { return w.fsx.lstatSync(file).isFile(); } catch { return false; } });
}

// One workspace context file as its orbs would get it: its title, and why it is left out ('' when it is used).
function lookAtWsFile(w, file) {
  const st = statOf(w.fsx, file);
  if (!st) return null;
  const name = path.basename(file);
  if (st.size > personalPack.LIMITS.FILE_BYTES) return { st, title: personalPack.titleOf('', name), skip: 'size' };
  let buf;
  try { buf = w.fsx.readFileSync(file); } catch { return { st, title: personalPack.titleOf('', name), skip: 'text' }; }
  if (!T.looksLikeText(buf)) return { st, title: personalPack.titleOf('', name), skip: 'text' };
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  const named = personalPack.titleOf(text, name);
  const title = contextPack.holdsCredential(named) ? personalPack.titleOf('', name) : named;
  if (!WS_FILE.test(name)) return { st, title, skip: 'name' };
  return { st, title, skip: contextPack.secretLine(text) ? 'credential' : '' };
}

// The fields every workspace context file shows: whose it is (Added by, their dot) and, for your own, what removes it,
// by the id the workspace part (CTW's ctx.workspaceContext) takes: context/x.md, people/<id>/workspace-context/x.md or
// pending/x.md.
function fileFields(s, me, kind, person, id) {
  const own = WS_ID.test(s.id) && kind !== 'repo' && (kind === 'pending' || str(person.id) === str(me.id)) ? { own: { scope: s.id, name: id, where: kind === 'pending' ? 'pending' : 'repo' } } : {};
  if (kind === 'repo') return { say: SAY.repoFile(s.name) };
  const who = kind === 'pending' ? me : person;
  const base = { tag: `Added by ${str(who.name) || 'you'}`, ...personOf(who), ...own };
  return kind === 'pending' ? { ...base, say: SAY.pending(s.name), note: SAY.pending(s.name) } : { ...base, say: SAY.memberFile(s.name) };
}

// The workspace part's own list, as its orbs get it: titles and why a file is left out come from it.
function partFileItems(w, s, f, entries) {
  const group = `workspace-${s.id}`;
  const me = isObj(f.me) ? f.me : {};
  return entries.filter(e => isObj(e) && isAbs(e.file) && typeof e.id === 'string' && e.id).map(e => {
    const kind = e.pending === true ? 'pending' : str(e.by) ? 'person' : 'repo';
    const fields = fileFields(s, me, kind, { id: str(e.by), name: str(e.byName), color: str(e.byColor) }, e.id);
    const label = str(e.title) || personalPack.titleOf('', path.basename(e.file));
    const skipped = str(e.skipped) ? { tag: LEFT_OUT, say: e.skipped, note: e.skipped } : {};
    return fileItem(w, group, e.file, statOf(w.fsx, e.file), { label, ...fields, ...skipped });
  });
}

// The workspace's context files in the order its orbs read them: the repo's own context/ folder, each person's in
// workspace.json order, then yours kept on this computer until the repo is connected. Past forty, a file is left out.
// When the workspace part gives its own list (facts.workspaceFiles), that is the list; else the files are found here.
function contextFileItems(w, s, f) {
  const given = isObj(f.workspaceFiles) && Array.isArray(f.workspaceFiles[s.id]) ? f.workspaceFiles[s.id] : null;
  if (given) return partFileItems(w, s, f, given);
  const group = `workspace-${s.id}`;
  const me = isObj(f.me) ? f.me : {};
  const rel = (...parts) => parts.join('/');
  const root = s.main ? textFilesIn(w, path.join(s.main, 'context')).map(file => ({ file, ...fileFields(s, me, 'repo', {}, rel('context', path.basename(file))) })) : [];
  const people = s.main ? workspace.membersOf(s.ws).flatMap(m => textFilesIn(w, path.join(s.main, 'people', m.id, 'workspace-context'))
    .map(file => ({ file, ...fileFields(s, me, 'person', m, rel('people', m.id, 'workspace-context', path.basename(file))) }))) : [];
  const pending = isAbs(f.dataDir) ? textFilesIn(w, path.join(f.dataDir, 'context', 'pending', s.id))
    .map(file => ({ file, ...fileFields(s, me, 'pending', me, rel('pending', path.basename(file))) })) : [];
  let kept = 0;
  return [...root, ...people, ...pending].map(x => ({ ...x, seen: lookAtWsFile(w, x.file) })).filter(x => x.seen).map(({ file, seen, ...fields }) => {
    const skip = seen.skip || (kept >= WS_FILES_MAX ? 'many' : '');
    if (!skip) kept += 1;
    return fileItem(w, group, file, seen.st, { label: seen.title, ...fields, ...(skip ? leftOut(skip) : {}) });
  });
}

function spaceItems(w, s, f) {
  const group = `workspace-${s.id}`;
  const shared = path.join(s.main, 'rules', 'shared.md');
  const sharedSt = statOf(w.fsx, shared);
  const settings = path.join(s.main, workspace.FILE);
  const notes = workspace.membersOf(s.ws).map(m => ({ m, file: path.join(s.main, 'people', m.id, 'notes', 'MEMORY.md') }))
    .map(n => ({ ...n, st: statOf(w.fsx, n.file) })).filter(n => n.st)
    .map(n => fileItem(w, group, n.file, n.st, { label: `${n.m.name}'s notes`, say: `The list of ${n.m.name}'s saved notes, one line each.`, ...personOf(n.m) }));
  return [
    sharedSt ? fileItem(w, group, shared, sharedSt, { label: 'Shared rules', say: SAY.shared }) : missingItem(group, 'Shared rules', SAY.noShared),
    ...contextFileItems(w, s, f),
    fileItem(w, group, settings, statOf(w.fsx, settings), { label: 'Workspace settings', say: SAY.wsFile }),
    ...notes,
  ];
}

function spaceGroup(w, s, f) {
  const connected = Boolean(s.main && statOf(w.fsx, path.join(s.main, workspace.FILE)));
  const base = { id: `workspace-${s.id}`, title: `Everyone in ${s.name}`, say: `Kept in ${s.name}'s private repo, so everyone in ${s.name} reads the same files.`,
    ...(isObj(f.adds) && f.adds.spaces === true ? { adds: { scope: s.id, name: s.name, connected } } : {}) };
  if (!connected) {
    return { ...base, say: `This computer is not connected to ${s.name}'s private repo yet. What you add here stays on this computer, and its ${s.name} orbs read it at once.`, empty: `This computer is not connected to ${s.name}'s private repo yet, so its orbs get no shared files. Connect it under Workspace.`, items: contextFileItems(w, s, f) };
  }
  return { ...base, empty: SAY.noShared, items: spaceItems(w, s, f) };
}

function workspaceGroups(w, spaces, f) {
  if (!spaces.length) return [{ id: 'workspace', title: 'Everyone in a workspace', say: SAY.noSpaceSay, empty: SAY.noSpace, items: [] }];
  return spaces.map(s => spaceGroup(w, s, f));
}

// ---------- from Covort ----------

function generatedItem(w, file, label, say) {
  const st = isAbs(file) ? statOf(w.fsx, file) : null;
  return st ? fileItem(w, 'covort', file, st, { label, say }) : missingItem('covort', label, SAY.notWritten);
}

function spaceRuleItems(w, f, spaces) {
  if (!isAbs(f.dataDir)) return [];
  return spaces.map(s => ({ s, file: path.join(f.dataDir, 'generated', `style-${s.id}.md`) })).map(x => ({ ...x, st: statOf(w.fsx, x.file) })).filter(x => x.st)
    .map(x => fileItem(w, 'covort', x.file, x.st, { label: `What a ${x.s.name} orb is told first`, say: SAY.spaceRules }));
}

// The newest context block an orb was given; an empty one means it was told nothing more.
function blockItem(w, f) {
  const label = 'What an orb hears about the others';
  const newest = list(f.orbs).filter(o => isObj(o) && isAbs(o.dir)).map(o => ({ o, file: path.join(o.dir, 'context.txt') }))
    .map(x => ({ ...x, st: statOf(w.fsx, x.file) })).filter(x => x.st && x.st.size > 0)
    .sort((a, b) => b.st.changedAt - a.st.changedAt)[0];
  if (!newest) return missingItem('covort', label, SAY.noBlock);
  const name = str(newest.o.name).replace(/"/g, '\'').trim();
  const who = name ? `The orb "${name}"` : 'An orb';
  return fileItem(w, 'covort', newest.file, newest.st,
    { label, say: `${who} was given this with its last message. Each orb gets its own, at most ${BLOCK_WORDS} characters.`, orbs: [orbOf(newest.o)] });
}

// The whole of each workspace's context, as its orbs are told to read it.
function packItems(w, f, spaces) {
  if (!isAbs(f.dataDir)) return [];
  return spaces.map(s => ({ s, file: path.join(f.dataDir, 'generated', `context-${s.id}.md`) })).map(x => ({ ...x, st: statOf(w.fsx, x.file) })).filter(x => x.st)
    .map(x => fileItem(w, 'covort', x.file, x.st, { label: `The whole ${x.s.name} context`, say: SAY.pack(x.s.name) }));
}

// A personal orb starts from style-personal.md, written at its start; before one has, style.md is what it would get.
function personalRulesFile(w, f, gen) {
  const own = isAbs(f.dataDir) ? path.join(f.dataDir, 'generated', 'style-personal.md') : '';
  return own && statOf(w.fsx, own) ? own : str(gen.rules);
}

function covortGroup(w, f, spaces) {
  const gen = isObj(f.generated) ? f.generated : {};
  const items = [
    ...spaceRuleItems(w, f, spaces),
    generatedItem(w, personalRulesFile(w, f, gen), 'What a personal orb is told first', SAY.personalRules),
    generatedItem(w, str(gen.hubRules), 'What the main orb is told first', SAY.hubRules),
    ...packItems(w, f, spaces),
    blockItem(w, f),
  ];
  return { id: 'covort', title: 'From Covort', say: SAY.covort, empty: SAY.notWritten, items };
}

// ---------- the whole list ----------

// A file in two places stays only where it comes first.
function onceEach(groups) {
  const seen = new Set();
  return groups.map(g => ({ ...g, items: g.items.filter(i => {
    const key = i.file ? keyOf(i.file) : i.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) }));
}

/**
 * Everything every orb is told, in four kinds of group, each item once.
 * @param {{home?: string, claudeDir?: string, workdir?: string, ceiling?: string, dataDir?: string, now?: number,
 *   orbs?: Array<{dir: string, name?: string, color?: string}>, spaces?: Array<{id: string, name?: string}>,
 *   generated?: {rules?: string, hubRules?: string}, me?: {id: string, name: string, color?: string},
 *   adds?: {personal?: boolean, spaces?: boolean}} facts orbs: each running orb's folder, name and own glass colour;
 *   an item that names orbs carries them as orbs [{name, color}], and a person's notes and context files carry person
 *   {name, color}; me is who you are here, for your own files; adds says which groups take Add a file, Paste text and
 *   Open your folder (group.adds {scope}), and a file you may remove carries own {scope, name, where?}
 * @param {{fsx?: object}} [deps] the file system, for tests
 * @returns {{v: 1, groups: Array<{id: string, title: string, say: string, empty: string, items: object[]}>}}
 */
function gather(facts, deps = {}) {
  const f = isObj(facts) ? facts : {};
  const fsx = isObj(deps) && deps.fsx ? deps.fsx : fs;
  const base = { fsx, home: str(f.home), ceiling: isAbs(f.ceiling) ? f.ceiling : '', now: Number.isFinite(f.now) ? f.now : Date.now() };
  const orbs = list(f.orbs).filter(o => isObj(o) && isAbs(o.dir)).map(o => ({ ...o, cwd: lastCwd(path.join(o.dir, 'events.jsonl'), fsx) }));
  const w = { ...base, orbs, folders: uniqueDirs([str(f.workdir), ...orbs.map(o => o.cwd)].filter(isAbs)) };
  const spaces = spacesOf(f);
  return { v: 1, groups: onceEach([personalGroup(w, f, spaces), projectsGroup(w, f), ...workspaceGroups(w, spaces, f), covortGroup(w, f, spaces)]) };
}

/**
 * The item with this id in a list gather gave, or null.
 * @param {object} listed
 * @param {string} id
 * @returns {object|null}
 */
function findItem(listed, id) {
  const groups = isObj(listed) ? list(listed.groups) : [];
  return groups.flatMap(g => list(g.items)).find(i => i.id === id) || null;
}

function readFileText(fsx, file) {
  let st;
  try { st = fsx.statSync(file); } catch { return { error: SAY.gone }; }
  if (!st.isFile()) return { error: SAY.gone };
  if (st.size > READ_MAX) return { error: `This file is ${T.sizeText(st.size)}, more than Covort shows here, so open it in your editor.` };
  let buf;
  try { buf = fsx.readFileSync(file); } catch { return { error: SAY.unreadable }; }
  return T.looksLikeText(buf) ? { text: buf.toString('utf8') } : { error: SAY.notText };
}

const lineCount = text => (text.match(/\n/g) || []).length + 1;

/**
 * Whether Open in editor may hand this file to Windows: only plain text kinds, since Windows runs a script or a
 * program it is asked to open.
 * @param {*} file
 * @returns {boolean}
 */
function opensAsText(file) {
  return isAbs(file) && TEXT_KINDS.includes(path.extname(file).toLowerCase());
}

/**
 * One part of one item to read: the file's text (or your preferences, or This computer, in words) with its keys hidden,
 * cut into parts.
 * @param {object} item an item gather gave
 * @param {number} part which part, from 0; past the end is the last
 * @param {{fsx?: object, prefsText?: () => string, computerText?: () => string}} [o]
 * @returns {{id: string, part: number, parts: number, lines: number, hidden: number, text: string}|{error: string}}
 */
function readView(item, part, o = {}) {
  const fsx = o.fsx || fs;
  const said = fn => (typeof fn === 'function' ? str(fn()) : '');
  if (isObj(item) && item.kind === 'computer' && !said(o.computerText)) return { error: SAY.nothing };
  if (!isObj(item) || item.kind === 'missing' || (!['prefs', 'computer'].includes(item.kind) && !isAbs(item.file))) return { error: SAY.nothing };
  const got = item.kind === 'prefs' ? { text: said(o.prefsText) } : item.kind === 'computer' ? { text: said(o.computerText) } : readFileText(fsx, item.file);
  if (got.error) return { error: got.error };
  const masked = T.maskText(got.text);
  const parts = T.splitParts(masked.text);
  const at = Math.min(Math.max(0, Number.isInteger(part) ? part : 0), parts.length - 1);
  return { id: str(item.id), part: at, parts: parts.length, lines: lineCount(masked.text), hidden: masked.hidden, text: parts[at] };
}

module.exports = { gather, findItem, readView, importsOf, memorySlug, lastCwd, whereOf, opensAsText, SAY };
