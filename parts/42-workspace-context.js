'use strict';
// The workspace context part: how the company builds, shared by everyone in a workspace through its private repo
// (lib/context-pack.js finds, checks and renders it). ctx.workspaceContext lists each workspace's files, adds and
// removes the person's own (through the sync queue, ctx.mail.ownWrite, so they reach a teammate's computer within
// about a minute), gives the section a workspace orb's rules file ends with, and the digest an orb outside every
// workspace gets. A workspace not connected here keeps the person's files in <data>/context/pending/<space>/, read at
// once by this computer's orbs, and Connect moves them into the person's own folder, never into a repo joined from
// Needs you (config's joined names it while it is the remote; security review M3). After each main sync it reads the
// files again: the pack and the digest are written to <data>/generated/ when their hash changes, the bus hears
// workspace-context {space, hash}, every change this app did not write itself (a teammate's, or a push into your own
// folder) makes one Needs notice naming the git author and the lines changed, and an orb already running gets one
// line in its next context block. A file left out (a credential, too big, a bad name, past 40) is told once, and one of
// the person's own that holds a credential is kept out of the private repo too (beforeCommit, before each main sync's
// commit: .git/info/exclude for a new file, skip-worktree for one already pushed). No model.
const fs = require('fs');
const path = require('path');
const atomic = require('../lib/atomic');
const pack = require('../lib/context-pack');
const github = require('../lib/github');
const rulesFile = require('../lib/rules-file');
const workspace = require('../lib/workspace');

const HASHES_FILE = 'context-hashes.json';
const TOLD_ONE_BY_ONE = 3;                                 // more files left out at once than this are told in one line
const EXCLUDE_BEGIN = '# Covort: context files kept on this computer';
const EXCLUDE_END = '# Covort: end of context files kept on this computer';
const TEXT_MAX = 140;                                      // a Needs line's words (lib/needs.js)
const AUTHOR_MAX = 40;
const NOT_A_NAME = /[^\p{L}\p{M}\p{N} .'_()-]/gu;          // a git author's name keeps letters, digits and plain marks only
const SHARED_ID = 'rules/shared.md';
const OWNER_OF = /^people\/([a-z][a-z0-9-]{0,31})\//;
const WS_ID = /^[a-z0-9-]{1,40}$/;
const SAY = Object.freeze({
  unknown: 'Covort does not know that workspace.',
  many: 'A workspace uses at most 40 context files, so it was not added. Remove one first.',
  notYours: 'You can remove only your own context files. To change a teammate\'s, add your own or suggest a change.',
  gone: 'That context file is not there anymore.',
  pending: space => `Only on this computer until ${space}'s private repo is connected.`,
  held: 'Only on this computer: Covort never moves your files into a workspace you joined.',
  changed: (space, time) => `The ${space} context changed at ${time}. Read it again from the file your rules name before work it covers.`,
  teammate: (name, space, title) => `${name} changed the ${space} context: ${title}.`,
  removedBy: (name, space, file) => `${name} removed ${file} from the ${space} context.`,
  signed: name => `A commit signed ${name}`,
  ownChanged: (who, space, title) => `${who} changed your own ${space} context file: ${title}.`,
  ownRepo: (space, title) => `Your own ${space} context file changed in its private repo: ${title}.`,
  removedRepo: (space, file) => `${file} was removed from the ${space} context in its private repo.`,
  lines: n => ` ${n} ${n === 1 ? 'line' : 'lines'} changed.`,
  repo: (space, title) => `The ${space} context changed in its private repo: ${title}.`,
  plain: space => `A teammate changed the ${space} context.`,
  moveFailed: (space, why) => `Covort could not move your ${space} context files into the private repo (${why}). It tries again at the next sync.`,
  linked: 'Your folder in the copy of the private repo is a link to another folder, so Covort did not write into it.',
  unsafeName: 'a file in your own context folder has a name with a line break or another control character, so rename it',
  leftMany: (n, space, first) => `Covort left ${n} files out of the ${space} context, such as ${first}. Check their names, sizes and what they hold.`,
  noCopy: (space, why) => `Covort could not read the copy of the ${space} private repo (${why}), so its orbs get only the files on this computer.`,
  writeFailed: (space, why) => `Covort could not write the ${space} context for orbs (${why}).`,
});
const LEFT_OUT = Object.freeze({
  link: 'because it is a link to another folder.',
  name: 'because its name is not lowercase letters, digits and dashes ending in .md or .txt. Rename it to use it.',
  big: 'because it is larger than 256 KB. Split it into smaller files.',
  hidden: 'because it holds characters no one can see.',
  secret: 'because line {line} looks like a key, a token or a password.',
  many: 'because a workspace uses at most 40 context files.',
  unreadable: 'because it could not be read ({error}).',
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const upperFirst = t => (t ? `${t[0].toUpperCase()}${t.slice(1)}` : t);
const clock = ms => {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// ---------- config, folders and the copy of main ----------

const cfg = state => (isObj(state.ctx.config) ? state.ctx.config : {});
const person = state => (isObj(cfg(state).person) ? cfg(state).person : {});
const configured = state => list(cfg(state).workspaces).filter(w => isObj(w) && WS_ID.test(str(w.id))).map(w => w.id);
const knows = (state, id) => configured(state).includes(str(id));
// The workspace is set to the repo Join set it to, in any spelling: someone else's, so files waiting here stay here.
const repoKey = text => {
  const r = github.parseRepo(str(text).trim());
  return (r ? `${r.owner}/${r.name}` : str(text).trim().replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/i, '')).toLowerCase();
};
const joinedHere = (state, id) => list(cfg(state).workspaces).some(w => isObj(w) && w.id === id && repoKey(w.joined) !== '' && repoKey(w.joined) === repoKey(w.remote));
const generated = (state, name) => path.join(state.ctx.dataDir, 'generated', name);
const pendingDir = (state, id) => path.join(state.ctx.dataDir, 'context', 'pending', id);
const packFile = (state, id) => generated(state, `context-${id}.md`);
const digestFile = (state, id) => generated(state, `digest-${id}.md`);

function report(state, line) {
  try { state.ctx.notice(line); } catch { /* a notice that cannot be shown never stops the context */ }
}

function reportOnce(state, key, line) {
  if (state.toldNow.has(key)) return;
  state.toldNow = new Set([...state.toldNow, key]);
  report(state, line);
}

// The copy of main from the workspace part, or null when it is not connected here or the part is not there.
function copyOf(state, id) {
  const mail = state.ctx.mail;
  if (!isObj(mail) || typeof mail.mainCopy !== 'function') return null;
  try {
    const c = mail.mainCopy(id);
    return isObj(c) && path.isAbsolute(str(c.dir)) && isObj(c.workspace) ? c : null;
  } catch (e) {
    reportOnce(state, `copy|${id}`, SAY.noCopy(upperFirst(id), why(e)));
    return null;
  }
}

// The person's own context folder under people/<me> in the copy of main, refused when a folder on the way is a link.
function ownFolder(own) {
  const main = path.dirname(path.dirname(own));
  const rel = path.join('people', path.basename(own), pack.OWN_FOLDER);
  if (!pack.linkFree(main, rel)) throw new Error(SAY.linked);
  return path.join(own, pack.OWN_FOLDER);
}

// This person as the workspace knows them: its name and color when they are a member, else config's.
function meIn(state, members) {
  const p = person(state);
  const m = members.find(x => x.id === str(p.id));
  return { id: str(p.id), name: str(m ? m.name : p.name) || upperFirst(str(p.id)), color: str(m ? m.color : p.color) };
}

// ---------- the store of hashes ----------

function readStore(state) {
  const raw = atomic.readJson(generated(state, HASHES_FILE), null);
  const ok = isObj(raw) && raw.v === 1;
  return { v: 1, spaces: ok && isObj(raw.spaces) ? raw.spaces : {} };
}

function saveStore(state, store) {
  state.store = store;
  try { atomic.writeJsonAtomic(generated(state, HASHES_FILE), store); } catch (e) { report(state, SAY.writeFailed('workspace', why(e))); }
}

const storedOf = (state, id) => (isObj(state.store.spaces[id]) ? state.store.spaces[id] : {});
const withSpace = (store, id, changes) => ({ ...store, spaces: { ...store.spaces, [id]: { ...(isObj(store.spaces[id]) ? store.spaces[id] : {}), ...changes } } });

// ---------- telling ----------

// Why a file is left out. One of the person's own that holds a credential is also kept out of the private repo.
function leftOutLine(skip, name, me) {
  const words = (LEFT_OUT[skip.why] || LEFT_OUT.unreadable).replace('{line}', String(skip.line || 1)).replace('{error}', str(skip.error) || 'unknown');
  const shown = skip.origin === 'pending' ? skip.name : skip.rel;
  if (skip.why === 'secret' && skip.origin === 'person' && skip.by && skip.by === me) return `Covort kept ${shown} on this computer, out of the private repo and the ${name} context, ${words}`;
  return `Covort left ${shown} out of the ${name} context ${words}`;
}

// Each file left out is told once, across restarts, for as long as it stays left out and the same; many at once are
// told in one line. The store keeps the keys of the files left out now, so it never outgrows them.
function tellSkipped(state, id, name, skipped) {
  const keyOf = s => `${s.id}|${s.why}|${str(s.hash)}`;
  const had = list(storedOf(state, id).told);
  const now = skipped.map(keyOf);
  const fresh = skipped.filter(s => !had.includes(keyOf(s)));
  const me = str(person(state).id);
  if (fresh.length > TOLD_ONE_BY_ONE) report(state, SAY.leftMany(fresh.length, name, fresh[0].origin === 'pending' ? fresh[0].name : fresh[0].rel));
  else fresh.forEach(s => report(state, leftOutLine(s, name, me)));
  if (JSON.stringify(now) !== JSON.stringify(had)) saveStore(state, withSpace(state.store, id, { told: now }));
}

const cutTitle = (title, room) => (title.length <= room ? title : `${title.slice(0, Math.max(0, room - 3)).trimEnd()}...`);

// A git author's name as a notice shows it: letters, digits and plain marks only, one line, at most 40 characters.
const authorName = v => [...str(v).replace(NOT_A_NAME, '').replace(/\s+/g, ' ').trim()].slice(0, AUTHOR_MAX).join('').trim();

// Who a notice names. A git author is only what the commit says, so it is named as a person (with their dot) only when
// it is the member whose folder the file is in; anywhere else, your own folder included, it is "A commit signed <name>".
function actorOf(change, sp, me, last) {
  const author = authorName(last && last.author);
  const owner = (OWNER_OF.exec(change.id) || [])[1] || '';
  const member = owner && owner !== me ? sp.members.find(m => m.id === owner && str(m.name) === author) : null;
  if (!author) return { who: '', own: owner === me, member: null };
  return { who: member ? author : SAY.signed(author), own: owner === me, member };
}

// The notice for one change: who made it, what changed, and how many lines the last commit changed.
function noticeFor(change, sp, me, last) {
  const f = change.file;
  const { who, own, member } = actorOf(change, sp, me, last);
  const tail = last && Number.isInteger(last.lines) && last.lines > 0 ? SAY.lines(last.lines) : '';
  const fit = (say, item) => `${say(cutTitle(item, TEXT_MAX - say('').length - tail.length))}${tail}`;
  const changed = own ? (who ? t => SAY.ownChanged(who, sp.name, t) : t => SAY.ownRepo(sp.name, t)) : who ? t => SAY.teammate(who, sp.name, t) : t => SAY.repo(sp.name, t);
  const removed = who ? t => SAY.removedBy(who, sp.name, t) : t => SAY.removedRepo(sp.name, t);
  const text = f ? fit(changed, f.title) : fit(removed, change.id);
  return { kind: 'notice', text, detail: '', from: member ? str(member.name) : authorName(last && last.author), fromColor: member ? str(member.color) : '', dedupe: `context|${change.id}|${f ? f.hash : 'gone'}` };
}

function addNotice(state, line, name) {
  const needs = state.ctx.needs;
  if (!isObj(needs) || typeof needs.add !== 'function') return;
  const r = needs.add(line);
  if (r && r.ok) return;
  const plain = needs.add({ ...line, text: SAY.plain(name) });
  if (!plain || !plain.ok) report(state, SAY.plain(name));
}

// One change told once git has named who made it; a git that cannot tell still lets the notice through.
function tellOne(state, id, sp, change) {
  const mail = state.ctx.mail;
  const ask = isObj(mail) && typeof mail.lastChange === 'function' ? Promise.resolve().then(() => mail.lastChange(id, change.id)) : Promise.resolve(null);
  return ask.catch(() => null).then(last => addNotice(state, noticeFor(change, sp, str(person(state).id), last), sp.name))
    .catch(e => report(state, SAY.writeFailed(sp.name, why(e))));
}

/**
 * Records a write this app made itself into a workspace's copy of main (Add, Remove, the move of pending files), so
 * the read after it tells nothing about it. hash null is a removal.
 */
function markOwn(state, id, fileId, hash) {
  const own = new Map(state.own.get(id) || []);
  own.set(fileId, hash);
  state.own = new Map([...state.own, [id, own]]);
}

// Every change to the files orbs are given is told (security review S1): new, changed or removed, whoever's folder it
// is in, your own included, except what this app wrote itself. The first read after Connect only sets the mark.
function tellChanges(state, id, sp, first) {
  const stored = storedOf(state, id).seen;
  const seen = first || !isObj(stored) ? null : stored;
  const own = state.own.get(id) || new Map();
  const mine = (fileId, hash) => own.has(fileId) && own.get(fileId) === hash;
  const shared = str(sp.shared).trim() ? [{ id: SHARED_ID, title: 'Shared rules', hash: pack.hashOf(sp.shared), origin: 'workspace' }] : [];
  const files = [...shared, ...sp.files.filter(f => f.origin !== 'pending')];
  if (seen) {
    const present = new Set([...files, ...sp.skipped].map(f => f.id));
    files.filter(f => seen[f.id] !== f.hash && !mine(f.id, f.hash)).forEach(f => tellOne(state, id, sp, { id: f.id, file: f }));
    Object.keys(seen).filter(fileId => !present.has(fileId) && !mine(fileId, null)).forEach(fileId => tellOne(state, id, sp, { id: fileId, file: null }));
  }
  state.own = new Map([...state.own].filter(([space]) => space !== id));
  const next = Object.fromEntries(files.map(f => [f.id, f.hash]));
  if (JSON.stringify(next) !== JSON.stringify(stored)) saveStore(state, withSpace(state.store, id, { seen: next }));
}

// ---------- reading a workspace again ----------

function readSpace(state, id) {
  const copy = copyOf(state, id);
  const members = workspace.membersOf(copy ? copy.workspace : null);
  const me = meIn(state, members);
  const found = pack.find({ main: copy ? copy.dir : '', members, pending: pendingDir(state, id), me });
  const name = copy ? copy.workspace.name : upperFirst(id);
  const shared = copy ? workspace.rules(copy.dir, rulesFile.SHARED_CAP) : '';
  const text = pack.renderPack({ name, sharedRules: shared, files: found.files });
  const digest = pack.renderDigest({ name, sharedRules: shared, files: found.files, packFile: packFile(state, id) });
  return { id, name, connected: Boolean(copy), members, me, files: found.files, skipped: found.skipped, shared, text, hash: pack.hashOf(text), digest };
}

function writeOut(state, sp) {
  const stale = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  try {
    if (stale(packFile(state, sp.id)) !== sp.text) atomic.writeTextAtomic(packFile(state, sp.id), sp.text);
    if (stale(digestFile(state, sp.id)) !== sp.digest) atomic.writeTextAtomic(digestFile(state, sp.id), sp.digest);
  } catch (e) {
    report(state, SAY.writeFailed(sp.name, why(e)));
  }
}

/**
 * Reads a workspace's context again, writes the pack and the digest when they changed and tells what is new.
 * opts.first marks the first read after Connect (no notices); opts.quiet hears no bus event (the app's start).
 */
function rebuild(state, id, opts = {}) {
  const before = state.spaces.get(id);
  const sp = readSpace(state, id);
  const stored = storedOf(state, id);
  const changed = stored.pack !== sp.hash;
  const changedAt = changed || !Number.isFinite(stored.at) ? state.d.now() : stored.at;
  const next = { ...sp, changedAt };
  state.spaces.set(id, next);
  writeOut(state, next);
  tellSkipped(state, id, sp.name, sp.skipped);
  if (sp.connected) tellChanges(state, id, sp, opts.first === true || Boolean(before && !before.connected));
  if (changed || stored.at !== changedAt) saveStore(state, withSpace(state.store, id, { pack: sp.hash, at: changedAt }));
  if (changed && !opts.quiet) state.ctx.bus.emit('workspace-context', { space: id, hash: sp.hash });
  return next;
}

// What was read last. A workspace is read at the app's start and then only in the sync's turn (workspace-main, an
// ownWrite); the one read here is one configured since the start, which is not connected yet, so only pending is read.
function spaceNow(state, id) {
  if (!knows(state, id)) return null;
  return state.spaces.get(id) || rebuild(state, id, { quiet: true });
}

// fn in the sync's turn when the workspace is connected here, so it may read the copy of main; else at once.
function inTurn(state, id, fn) {
  const mail = state.ctx.mail;
  const sp = spaceNow(state, id);
  if (!sp || !sp.connected || !isObj(mail) || typeof mail.ownWrite !== 'function') return Promise.resolve(fn(''));
  return mail.ownWrite(id, own => fn(own)).then(r => (isObj(r) && r.notConnected ? fn('') : r));
}

// ---------- adding, removing and moving ----------

function writeFile(dir, name, body) {
  fs.mkdirSync(dir, { recursive: true });
  atomic.writeTextAtomic(path.join(dir, name), body);
}

function addResult(state, id, checked, idOf) {
  rebuild(state, id);
  return { ok: true, id: idOf, title: checked.title, pending: idOf.startsWith('pending/') };
}

async function add(state, id, input) {
  if (!knows(state, id)) return { ok: false, why: SAY.unknown };
  const checked = pack.checkAdd(input);
  if (!checked.ok) return checked;
  const sp = spaceNow(state, id);
  const me = str(person(state).id);
  const mine = [`people/${me}/${pack.OWN_FOLDER}/${checked.name}`, `pending/${checked.name}`];
  if (sp.files.filter(f => !mine.includes(f.id)).length >= pack.LIMITS.files) return { ok: false, why: SAY.many };
  const mail = state.ctx.mail;
  if (sp.connected && isObj(mail) && typeof mail.ownWrite === 'function') {
    const r = await mail.ownWrite(id, own => {
      writeFile(ownFolder(own), checked.name, checked.body);
      markOwn(state, id, mine[0], pack.hashOf(checked.body));
      return addResult(state, id, checked, mine[0]);
    });
    if (!(isObj(r) && r.notConnected)) return isObj(r) ? r : { ok: false, why: SAY.unknown };
  }
  writeFile(pendingDir(state, id), checked.name, checked.body);
  return addResult(state, id, checked, mine[1]);
}

function unlinkIn(dir, name) {
  try { fs.unlinkSync(path.join(dir, name)); return true; } catch (e) { if (e && e.code === 'ENOENT') return false; throw e; }
}

async function remove(state, id, fileId) {
  if (!knows(state, id)) return { ok: false, why: SAY.unknown };
  const me = str(person(state).id);
  const m = /^(?:pending|people\/([a-z0-9-]+)\/workspace-context)\/([^/\\]+)$/.exec(str(fileId));
  if (!m || !pack.NAME.test(m[2]) || (m[1] !== undefined && m[1] !== me)) return { ok: false, why: SAY.notYours };
  const name = m[2];
  const pendingOne = m[1] === undefined;
  const r = await inTurn(state, id, own => {
    if (!pendingOne && !own) return { ok: false, why: SAY.gone };
    const gone = unlinkIn(pendingOne ? pendingDir(state, id) : ownFolder(own), name);
    if (gone && !pendingOne) markOwn(state, id, fileId, null);
    rebuild(state, id);
    return gone ? { ok: true } : { ok: false, why: SAY.gone };
  });
  return isObj(r) ? r : { ok: false, why: SAY.gone };
}

const pendingNames = dir => { try { return fs.readdirSync(dir).filter(n => pack.NAME.test(n)); } catch { return []; } };
const readOrNull = file => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return null; throw e; } };

// Pending files go into the person's own folder in the copy of main, in the sync's turn; a file there of the same name
// is replaced, as the pending one is newer. The folder is listed again in that turn, so a move asked for twice moves
// each file once, and each leaves the pending folder only once it is written.
function movePending(state, id) {
  const dir = pendingDir(state, id);
  const mail = state.ctx.mail;
  if (joinedHere(state, id) || !pendingNames(dir).length || !isObj(mail) || typeof mail.ownWrite !== 'function') return Promise.resolve({ ok: true, moved: 0 });
  return mail.ownWrite(id, own => {
    const target = ownFolder(own);
    const moved = pendingNames(dir).filter(n => {
      const body = readOrNull(path.join(dir, n));
      if (body === null) return false;
      writeFile(target, n, body);
      markOwn(state, id, `people/${path.basename(own)}/${pack.OWN_FOLDER}/${n}`, pack.hashOf(body.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')));
      return unlinkIn(dir, n);
    });
    rebuild(state, id);
    return { ok: true, moved: moved.length };
  }).then(r => {
    if (isObj(r) && !r.ok && !r.notConnected) report(state, SAY.moveFailed(upperFirst(id), why(r.why)));
    return r;
  });
}

function onMain(state, e) {
  const id = isObj(e) ? str(e.space) : '';
  if (!knows(state, id)) return;
  try {
    const sp = rebuild(state, id, { first: e.connected === true });
    if (sp.connected && !joinedHere(state, id) && sp.files.some(f => f.origin === 'pending')) movePending(state, id);
  } catch (err) {
    report(state, SAY.writeFailed(upperFirst(id), why(err)));
  }
}

// A workspace that stops being connected here keeps only its pending files; one no longer configured is forgotten.
function onConfig(state) {
  const ids = configured(state);
  [...state.spaces.keys()].filter(id => !ids.includes(id)).forEach(id => state.spaces.delete(id));
  ids.filter(id => state.spaces.has(id) && state.spaces.get(id).connected && !copyOf(state, id)).forEach(id => rebuild(state, id));
}

// ---------- keeping the person's own refused files out of the private repo ----------

const escaped = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EXCLUDE_BLOCK = new RegExp(`${escaped(EXCLUDE_BEGIN)}\\n[\\s\\S]*?${escaped(EXCLUDE_END)}\\n?`, 'g');

// The copy's .git/info/exclude with Covort's block naming the files kept here, and every other line as it was.
function writeExclude(main, paths) {
  const file = path.join(main, '.git', 'info', 'exclude');
  const old = readOrNull(file) || '';
  const rest = old.replace(EXCLUDE_BLOCK, '').replace(/\n*$/, '');
  const lines = paths.map(pack.excludeLine).filter(Boolean);       // one file each, never a glob or an extra line (S7)
  const block = lines.length ? `${EXCLUDE_BEGIN}\n${lines.join('\n')}\n${EXCLUDE_END}\n` : '';
  const next = [rest, block].filter(Boolean).join('\n') + (block || !rest ? '' : '\n');
  if (next !== old) writeFile(path.dirname(file), path.basename(file), next);
}

async function must(git, args) {
  const r = await git(args);
  if (!isObj(r) || r.code !== 0) throw new Error(`git ${args[0]} failed${isObj(r) && str(r.stderr).trim() ? `: ${str(r.stderr).trim().split('\n')[0]}` : ''}`);
  return r;
}

/**
 * Before each main sync commits people/<me>, the person's own context files the credential check refuses are kept out
 * of it: a new one through .git/info/exclude, one already pushed through skip-worktree (its last good version stays in
 * the private repo); a file fixed since goes out again. Runs in the sync's turn; a failure throws, and the workspace
 * part then syncs nothing that round.
 * @param {object} state
 * @param {string} id
 * @param {(args: string[]) => Promise<{code: number, stdout: string, stderr: string}>} git runs in the copy of main
 */
async function beforeCommit(state, id, git) {
  const copy = copyOf(state, id);
  if (!copy || !str(copy.me) || typeof git !== 'function') return { held: [] };
  const rel = `people/${copy.me}/${pack.OWN_FOLDER}`;
  const held = pack.refused(path.join(copy.dir, 'people', copy.me, pack.OWN_FOLDER)).map(n => `${rel}/${n}`);
  // A name no exclude line can hold would be pushed: the round stops instead (it fails closed, S7).
  if (held.some(p => !pack.excludeLine(p))) throw new Error(SAY.unsafeName);
  writeExclude(copy.dir, held);
  const tracked = new Set(str((await must(git, ['ls-files', '-z', '--', rel])).stdout).split('\0').filter(Boolean));
  const was = list(storedOf(state, id).held);
  const on = held.filter(p => tracked.has(p));
  const off = was.filter(p => !held.includes(p) && tracked.has(p));
  if (on.length) await must(git, ['update-index', '--skip-worktree', '--', ...on]);
  if (off.length) await must(git, ['update-index', '--no-skip-worktree', '--', ...off]);
  if (JSON.stringify(held) !== JSON.stringify(was)) saveStore(state, withSpace(state.store, id, { held }));
  return { held };
}

// ---------- what orbs and the settings get ----------

function others(sp, owner) {
  return sp.members.filter(m => m.id !== sp.me.id).map(m => str(m.name)).filter(n => n && n !== owner);
}

function section(state, id, rec) {
  const sp = spaceNow(state, id);
  if (!sp) return '';
  if (isObj(rec) && rec.key !== undefined) state.started.set(rec.key, { space: id, hash: sp.hash });
  const owner = str(person(state).name).trim() || sp.me.name;
  return pack.renderSection({ name: sp.name, owner, others: others(sp, owner), sharedRules: sp.shared, files: sp.files, packFile: packFile(state, id) });
}

function entryOf(state, sp, f) {
  const me = str(person(state).id);
  const pending = f.origin === 'pending';
  return {
    id: f.id, title: str(f.title) || f.name, headings: list(f.headings).map(h => h.text), rel: f.rel, file: f.file, by: f.by, byName: f.byName, byColor: f.byColor,
    mine: pending || (f.origin === 'person' && f.by === me), pending, note: pending ? (joinedHere(state, sp.id) ? SAY.held : SAY.pending(sp.name)) : '', size: Number(f.size) || 0, hash: str(f.hash),
    skipped: f.why ? leftOutLine(f, sp.name, me) : '',
  };
}

function listOf(state, id) {
  const sp = spaceNow(state, id);
  return sp ? [...sp.files, ...sp.skipped].map(f => entryOf(state, sp, f)) : [];
}

function folderOf(state, id) {
  if (!knows(state, id)) return '';
  const copy = copyOf(state, id);
  const me = copy ? str(copy.me) : '';
  try {
    const dir = me ? ownFolder(path.join(copy.dir, 'people', me)) : pendingDir(state, id);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch (e) {
    report(state, e && e.message === SAY.linked ? SAY.linked : SAY.writeFailed(upperFirst(id), why(e)));
    return '';
  }
}

function digestOf(state, id) {
  const sp = spaceNow(state, id);
  return sp ? { text: sp.digest, file: digestFile(state, id), hash: sp.hash } : { text: '', file: '', hash: '' };
}

// The line an orb already running gets once its workspace's context changed after its rules were written.
function changedFor(state, q) {
  const started = isObj(q) ? state.started.get(q.key) : null;
  const sp = started ? state.spaces.get(started.space) : null;
  return sp && sp.hash !== started.hash ? { changed: SAY.changed(sp.name, clock(sp.changedAt)) } : {};
}

/**
 * Starts the workspace context part: ctx.workspaceContext, a context source for the changed line, and the listeners
 * for workspace-main (after a main sync or Connect), config and closed orbs. Each configured workspace is read at once.
 * @param {object} ctx the shell context
 * @param {{now?: Function}} [deps] the clock, for tests
 * @returns {{rebuild: (id: string) => object|null}}
 */
function start(ctx, deps = {}) {
  if (!isObj(ctx) || !path.isAbsolute(str(ctx.dataDir))) throw new Error('The workspace context part needs the app\'s data folder.');
  const state = { ctx, d: { now: Date.now, ...(isObj(deps) ? deps : {}) }, spaces: new Map(), started: new Map(), store: null, toldNow: new Set(), own: new Map() };
  state.store = readStore(state);
  ctx.workspaceContext = Object.freeze({
    spaces: () => configured(state).map(id => ({ id, name: (spaceNow(state, id) || {}).name || upperFirst(id), connected: Boolean(copyOf(state, id)) })),
    list: id => listOf(state, id), add: (id, input) => add(state, id, input), remove: (id, fileId) => remove(state, id, fileId),
    folder: id => folderOf(state, id), section: (id, rec) => section(state, id, rec), digest: id => digestOf(state, id),
    packFile: id => (knows(state, id) ? packFile(state, id) : ''),
    beforeCommit: (id, git) => (knows(state, id) ? beforeCommit(state, id, git) : Promise.resolve({ held: [] })),
  });
  ctx.context.addSource(q => changedFor(state, q));
  ctx.bus.on('workspace-main', e => onMain(state, e));
  ctx.bus.on('config', () => onConfig(state));
  ctx.bus.on('orb-closed', rec => { if (isObj(rec)) state.started.delete(rec.key); });
  configured(state).forEach(id => {
    try { rebuild(state, id, { quiet: true }); } catch (e) { report(state, SAY.writeFailed(upperFirst(id), why(e))); }
  });
  return { rebuild: id => (knows(state, id) ? rebuild(state, id) : null) };
}

module.exports = { start };
