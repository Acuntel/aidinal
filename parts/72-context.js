'use strict';
// The Context section in Settings: what every orb is told, read where it lives (lib/context-files.js), and the two
// layers you can add to (CTX decision 2): Only you (your own Covort context files, lib/personal-pack.js) and Everyone in
// <space> (the workspace's context, kept by CTW's ctx.workspaceContext). Eight doors, each open only to the settings
// page on this computer, never to the phone, an orb, the main orb or the home:
//   context.list    the groups: Only you, where your orbs work, everyone in each workspace, and what Covort adds
//   context.read    {id, part?} one part of one file with what looks like a key hidden (lib/context-text.js)
//   context.open    {id} the file in its own editor, only when it is a plain text kind (Windows runs a script it is
//                   asked to open); your preferences open as config.json
//   context.show    {id} the file in its folder
//   context.add     {scope} a dialog for one .md or .txt file of at most 256 KB, kept whole
//   context.paste   {scope, title, text, piece?} a title of at most 80 characters and the text, at most 256 KB, sent in
//                   pieces of at most 24,000 characters ({id, at, of}) since a door carries at most 64 KB
//   context.remove  {id} one of your own files, and nothing else
//   context.folder  {scope} your own folder in Explorer, made when missing
// scope is 'personal' or one of your workspaces. Your own files refuse anything that looks like a key or an email
// address; a workspace's take what its own check takes (lib/context-pack.js: a key, a token or a password is refused,
// an email address or the word password in a sentence is not), and Remove names a workspace file by its repo path. The same look and read are ctx.contextView {list(), read({id, part})}, for the remote's own routes (RM,
// D5), which give them only to the person's own paired devices, read-only: nothing a paired device sends reaches the
// doors that add, remove or open. Nothing read goes into a notice, a problem, a log or any message but the answer to
// the settings page or to that route. Your own files are in the .claude folder of your home folder, or where
// CLAUDE_CONFIG_DIR says; the self-check reads only the folder it names, walks no folder above its temp folder, and
// never opens a file, a folder or a dialog.
const fs = require('fs');
const os = require('os');
const path = require('path');
const atomic = require('../lib/atomic');
const files = require('../lib/context-files');
const contextText = require('../lib/context-text');
const personalPack = require('../lib/personal-pack');
const settingsModel = require('../lib/settings-model');
const workspace = require('../lib/workspace');

const KINDS = Object.freeze(['settings']);
const ID = /^[a-f0-9]{12}$/;
const PART_MAX = 9999;
const PERSONAL = 'personal';
const WS_ID = /^[a-z0-9-]{1,40}$/;
const PIECE_ID = /^[a-z0-9]{8,32}$/;
const PIECE_CHARS = 24000;
const PIECES_MAX = 12;                     // 12 pieces of 24,000 characters hold any text of 256 KB
const DRAFT_MS = 2 * 60 * 1000;
const BYTES_PER_MB = 1024 * 1024;
const SAY = Object.freeze({
  needsId: 'The context door needs the id of a file from the list.',
  gone: 'That file is no longer in the list, so look again.',
  noFile: 'There is no file here yet to open.',
  smoke: 'The self-check never opens files.',
  smokeDialog: 'The self-check never opens a dialog.',
  smokeFolder: 'The self-check never opens a folder.',
  mayRun: 'This file could run as a program, so Covort does not open it. Show it in its folder instead.',
  needsScope: 'The context door needs personal or one of your workspaces.',
  pieces: 'The text came in pieces that do not fit together, so paste it again.',
  notOwn: 'Only your own files can be removed here. To change a teammate\'s, add your own or suggest a change to them.',
  notOurs: 'Covort did not open that folder, as it is not one of Covort\'s own.',
  savedHere: 'Saved. Every orb on this computer reads it from its next start.',
  replacedHere: 'Saved over the file with the same title. Every orb on this computer reads it from its next start.',
  removed: 'Removed.',
  removedHere: 'Removed from this computer.',
  folderHere: 'Opened your folder. A file you put there reaches every orb on this computer at its next start.',
  noPart: name => `Covort cannot add to the ${name} context on this computer yet.`,
  saved: name => `Saved. Everyone in ${name} has it after the next sync, within about a minute.`,
  savedPending: name => `Saved on this computer. It goes to ${name}'s private repo once this computer is connected.`,
  removedRepo: name => `Removed. It leaves everyone's ${name} context at the next sync.`,
  folder: name => `Opened your folder. A file you put there reaches everyone in ${name} at the next sync.`,
  noFolder: name => `Covort could not find your folder for ${name}, so nothing was opened.`,
  folderPending: name => `Opened your folder. A file you put there stays on this computer until ${name}'s private repo is connected.`,
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isAbs = v => typeof v === 'string' && v !== '' && path.isAbsolute(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const isInside = (child, parent) => { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); };

const DEFAULTS = Object.freeze({
  home: os.homedir(),
  env: process.env,
  now: Date.now,
  tmpdir: os.tmpdir,
  openPath: file => require('electron').shell.openPath(file),
  showItemInFolder: file => require('electron').shell.showItemInFolder(file),
  pickFile: win => require('electron').dialog.showOpenDialog(win || undefined, { title: 'Add a context file', properties: ['openFile'],
    filters: [{ name: 'Markdown or text', extensions: ['md', 'txt'] }] }),
});

// Your own Claude folder: the one a test names, else CLAUDE_CONFIG_DIR, else .claude in the home folder. The self-check
// reads only one it names, so it never reads the person's own.
function claudeDirOf(ctx, d) {
  if (isAbs(d.claudeDir)) return d.claudeDir;
  const env = isObj(d.env) ? d.env : {};
  if (isAbs(env.CLAUDE_CONFIG_DIR)) return env.CLAUDE_CONFIG_DIR;
  return ctx.SMOKE ? '' : path.join(str(d.home), '.claude');
}

// Each running orb's folder, the name it shows (its status.json, as the home and the phone show it) and its own glass
// colour (lib/orb-identity.js), so Context names it as every other surface does.
function orbsOf(ctx) {
  const recs = ctx.orbs instanceof Map ? [...ctx.orbs.values()] : [];
  return recs.filter(r => isObj(r) && isAbs(r.dir)).map(r => {
    const st = atomic.readJson(path.join(r.dir, 'status.json'), null);
    return { dir: r.dir, name: (isObj(st) && str(st.name)) || str(r.name) || str(r.boardName), color: str(r.color) };
  });
}

function generatedOf(ctx) {
  const g = ctx.generated;
  return isObj(g) ? { rules: str(g.rules), hubRules: str(g.hubRules) } : {};
}

const configOf = ctx => (isObj(ctx.config) ? ctx.config : {});
const spaceIds = ctx => (Array.isArray(configOf(ctx).workspaces) ? configOf(ctx).workspaces : []).filter(isObj).map(w => str(w.id)).filter(id => WS_ID.test(id));

// CTW's workspace part, when it is there and can do this.
function workspacePart(ctx, fn) {
  const wc = ctx.workspaceContext;
  return isObj(wc) && typeof wc[fn] === 'function' ? wc : null;
}

function meOf(ctx) {
  const p = isObj(configOf(ctx).person) ? configOf(ctx).person : {};
  return { id: str(p.id), name: str(p.name).trim(), color: str(p.color) };
}

// The workspace part's own list of each workspace's context files, when it gives one; a list it cannot give is left to
// lib/context-files.js to find on disk.
function workspaceFilesOf(ctx) {
  const wc = workspacePart(ctx, 'list');
  if (!wc) return undefined;
  return Object.fromEntries(spaceIds(ctx).flatMap(id => {
    try { const got = wc.list(id); return Array.isArray(got) ? [[id, got]] : []; } catch { return []; }
  }));
}

function factsOf(ctx, d) {
  return {
    home: str(d.home), claudeDir: claudeDirOf(ctx, d), workdir: str(ctx.workdir), dataDir: str(ctx.dataDir), now: d.now(),
    ceiling: isAbs(d.ceiling) ? d.ceiling : ctx.SMOKE ? d.tmpdir() : '', orbs: orbsOf(ctx), spaces: spaceIds(ctx).map(id => ({ id })), generated: generatedOf(ctx),
    me: meOf(ctx), adds: { personal: true, spaces: Boolean(workspacePart(ctx, 'add')) }, workspaceFiles: workspaceFilesOf(ctx),
  };
}

// The list as it is now, kept as the part's last look so read, open and show find an id without looking again.
function look(state) {
  const listed = files.gather(factsOf(state.ctx, state.d));
  state.last = listed;
  return listed;
}

// The item an id names: in the last look, else in a new look, since a file may have come since.
function itemFor(state, payload) {
  if (!isObj(payload) || typeof payload.id !== 'string' || !ID.test(payload.id)) return { error: SAY.needsId };
  const part = payload.part === undefined ? 0 : payload.part;
  if (!Number.isInteger(part) || part < 0 || part > PART_MAX) return { error: SAY.needsId };
  const item = files.findItem(state.last, payload.id) || files.findItem(look(state), payload.id);
  return item ? { item, part } : { error: SAY.gone };
}

function prefsText(ctx) {
  return contextText.prefsText(settingsModel.of(ctx).sections(), settingsModel.GROUPS);
}

// This computer in words: the personal part's (parts/73-personal.js), else the memory and threads os counts.
function computerText(state) {
  const personal = state.ctx.personal;
  if (isObj(personal) && typeof personal.computer === 'function') return str(personal.computer());
  return personalPack.computerText({ totalMb: os.totalmem() / BYTES_PER_MB, threads: os.cpus().length });
}

function read(state, payload) {
  const found = itemFor(state, payload);
  return found.error ? { error: found.error }
    : files.readView(found.item, found.part, { prefsText: () => prefsText(state.ctx), computerText: () => computerText(state) });
}

// The file an open or a show acts on, or the sentence that says why there is none.
function fileFor(state, payload) {
  const found = itemFor(state, payload);
  if (found.error) return found;
  if (!isAbs(found.item.file) || found.item.kind === 'missing') return { error: SAY.noFile };
  if (state.ctx.SMOKE) return { error: SAY.smoke };
  return { file: found.item.file };
}

// Windows runs a script or a program it is asked to open, so only a plain text file is opened.
async function open(state, payload) {
  const target = fileFor(state, payload);
  if (target.error) return { error: target.error };
  if (!files.opensAsText(target.file)) return { error: SAY.mayRun };
  try {
    const failed = str(await state.d.openPath(target.file));
    return failed ? { error: `Your editor could not open it (${why(failed)}).` } : { ok: true };
  } catch (e) { return { error: `Your editor could not open it (${why(e)}).` }; }
}

function show(state, payload) {
  const target = fileFor(state, payload);
  if (target.error) return { error: target.error };
  try { state.d.showItemInFolder(target.file); return { ok: true }; } catch (e) { return { error: `The folder could not open (${why(e)}).` }; }
}

// ---------- adding and removing ----------

// A workspace as the person reads it: its name from workspace.json, and whether this computer has its copy.
function spaceOf(state, id) {
  const main = path.join(str(state.ctx.dataDir), 'workspaces', id, 'main');
  const read = str(state.ctx.dataDir) ? workspace.readWorkspace(main) : { ok: false };
  return { id, name: (read.ok && str(read.workspace.name)) || upperFirst(id), connected: Boolean(read.ok) };
}

// The layer a door acts on: personal, or a workspace in this computer's settings.
function scopeOf(state, payload) {
  const scope = isObj(payload) ? payload.scope : undefined;
  if (scope === PERSONAL) return { personal: true };
  if (typeof scope !== 'string' || !WS_ID.test(scope) || !spaceIds(state.ctx).includes(scope)) return { error: SAY.needsScope };
  return { space: spaceOf(state, scope) };
}

const tellChanged = state => { state.ctx.bus.emit('personal-context'); };

// What a workspace part answered, as the page reads it: {ok: true, pending?} or {error}.
function partAnswer(r, fallback) {
  if (isObj(r) && (r.ok === false || typeof r.error === 'string')) return { error: str(r.why) || str(r.error) || fallback };
  return { ok: true, ...(isObj(r) && typeof r.pending === 'boolean' ? { pending: r.pending } : {}) };
}

async function keep(state, scope, entry) {
  if (scope.personal) {
    const r = personalPack.add(state.ctx.dataDir, entry);
    if (!r.ok) return { error: r.why };
    tellChanged(state);
    return { ok: true, say: r.replaced ? SAY.replacedHere : SAY.savedHere };
  }
  const { name } = scope.space;
  // The workspace part judges secrets in a workspace's text itself (more narrowly: an email address is fine there).
  const checked = personalPack.checkEntry(entry, { secrets: false });
  if (!checked.ok) return { error: checked.why };
  const wc = workspacePart(state.ctx, 'add');
  if (!wc) return { error: `${SAY.noPart(name)} Connect it under Workspace first.` };
  try {
    const r = partAnswer(await wc.add(scope.space.id, { title: checked.title, text: checked.text }), `Covort could not keep it in the ${name} context.`);
    const pending = typeof r.pending === 'boolean' ? r.pending : !scope.space.connected;
    return r.error ? r : { ok: true, say: pending ? SAY.savedPending(name) : SAY.saved(name) };
  } catch (e) { return { error: `Covort could not keep it in the ${name} context (${why(e)}).` }; }
}

// One piece of a long paste: {more: true} until the last, then the whole text. Pieces come in order, of one draft.
function takePiece(state, p, scopeKey) {
  if (p.piece === undefined) return typeof p.text === 'string' && p.text.length > PIECE_CHARS ? { error: SAY.pieces } : { whole: p.text };
  const pc = p.piece;
  const fits = isObj(pc) && typeof pc.id === 'string' && PIECE_ID.test(pc.id) && Number.isInteger(pc.of) && pc.of >= 1 && pc.of <= PIECES_MAX
    && Number.isInteger(pc.at) && pc.at >= 0 && pc.at < pc.of && typeof p.text === 'string' && p.text.length <= PIECE_CHARS && typeof p.title === 'string';
  if (!fits) { state.draft = null; return { error: SAY.pieces }; }
  const now = state.d.now();
  const was = pc.at === 0 ? { id: pc.id, of: pc.of, scope: scopeKey, title: p.title, parts: [], at: now } : state.draft;
  const same = was && was.id === pc.id && was.of === pc.of && was.scope === scopeKey && was.title === p.title && was.parts.length === pc.at && now - was.at <= DRAFT_MS;
  if (!same) { state.draft = null; return { error: SAY.pieces }; }
  const draft = { ...was, parts: [...was.parts, p.text], at: now };
  state.draft = draft.parts.length < draft.of ? draft : null;
  return state.draft ? { more: true } : { whole: draft.parts.join('') };
}

async function paste(state, payload) {
  const scope = scopeOf(state, payload);
  if (scope.error) return { error: scope.error };
  const got = takePiece(state, payload, scope.personal ? PERSONAL : scope.space.id);
  if (got.error || got.more) return got.error ? { error: got.error } : { ok: true, more: true };
  return keep(state, scope, { title: payload.title, text: got.whole });
}

// The file the dialog gave, read whole when it is a .md or .txt file of at most 256 KB and plain text.
function readPicked(file) {
  if (!isAbs(file)) return { error: personalPack.SAY.unread };
  let st, buf;
  try { st = fs.statSync(file); } catch { return { error: personalPack.SAY.unread }; }
  const fit = personalPack.checkUpload(path.basename(file), st.isFile() ? st.size : NaN);
  if (!fit.ok) return { error: fit.why };
  try { buf = fs.readFileSync(file); } catch { return { error: personalPack.SAY.unread }; }
  if (!contextText.looksLikeText(buf)) return { error: personalPack.SAY.notText };
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  return { entry: { title: personalPack.titleOf(text, path.basename(file)), text, name: path.basename(file) } };
}

async function addFile(state, payload, caller) {
  const scope = scopeOf(state, payload);
  if (scope.error) return { error: scope.error };
  if (state.ctx.SMOKE) return { error: SAY.smokeDialog };
  let picked;
  try { picked = await state.d.pickFile(isObj(caller) ? caller.win : undefined); } catch (e) { return { error: `The file dialog could not open (${why(e)}).` }; }
  if (!isObj(picked) || picked.canceled === true || !Array.isArray(picked.filePaths) || !picked.filePaths.length) return { canceled: true };
  const got = readPicked(picked.filePaths[0]);
  if (got.error) return { error: got.error };
  return keep(state, scope, scope.personal ? got.entry : { title: got.entry.title, text: got.entry.text });
}

async function remove(state, payload) {
  const found = itemFor(state, payload);
  if (found.error) return { error: found.error };
  const own = found.item.own;
  if (!isObj(own) || typeof own.name !== 'string' || !own.name) return { error: SAY.notOwn };
  if (own.scope === PERSONAL) {
    const r = personalPack.remove(state.ctx.dataDir, own.name);
    if (!r.ok) return { error: r.why };
    tellChanged(state);
    return { ok: true, say: SAY.removed };
  }
  const scope = scopeOf(state, { scope: own.scope });
  if (scope.error) return { error: SAY.notOwn };
  const wc = workspacePart(state.ctx, 'remove');
  if (!wc) return { error: SAY.noPart(scope.space.name) };
  try {
    const r = partAnswer(await wc.remove(scope.space.id, own.name), `Covort could not remove it from the ${scope.space.name} context.`);
    return r.error ? r : { ok: true, say: own.where === 'pending' ? SAY.removedHere : SAY.removedRepo(scope.space.name) };
  } catch (e) { return { error: `Covort could not remove it from the ${scope.space.name} context (${why(e)}).` }; }
}

async function folderOf(state, scope) {
  if (scope.personal) return personalPack.folderOf(state.ctx.dataDir);
  const wc = workspacePart(state.ctx, 'folder');
  return wc ? str(await wc.folder(scope.space.id)) : '';
}

async function openFolder(state, payload) {
  const scope = scopeOf(state, payload);
  if (scope.error) return { error: scope.error };
  if (state.ctx.SMOKE) return { error: SAY.smokeFolder };
  let dir;
  try { dir = await folderOf(state, scope); } catch (e) { return { error: `Covort could not find your folder (${why(e)}).` }; }
  if (!dir && scope.space) return { error: SAY.noFolder(scope.space.name) };
  if (!isAbs(dir) || !isAbs(state.ctx.dataDir) || !isInside(dir, state.ctx.dataDir)) return { error: SAY.notOurs };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const failed = str(await state.d.openPath(dir));
    if (failed) return { error: `The folder could not open (${why(failed)}).` };
  } catch (e) { return { error: `The folder could not open (${why(e)}).` }; }
  const name = scope.space ? scope.space.name : '';
  return { ok: true, say: scope.personal ? SAY.folderHere : scope.space.connected ? SAY.folder(name) : SAY.folderPending(name) };
}

/**
 * Starts the context part: the eight context doors for the settings page, and ctx.contextView {list, read}.
 * @param {object} ctx the shell context
 * @param {{home?: string, claudeDir?: string, ceiling?: string, env?: object, now?: Function, tmpdir?: Function,
 *   openPath?: Function, showItemInFolder?: Function, pickFile?: Function}} [deps] stand-ins for tests
 * @returns {void}
 */
function start(ctx, deps = {}) {
  const state = { ctx, d: { ...DEFAULTS, ...(isObj(deps) ? deps : {}) }, last: null, draft: null };
  ctx.contextView = Object.freeze({ list: () => look(state), read: payload => read(state, payload) });
  ctx.doors.handle('context.list', KINDS, () => look(state));
  ctx.doors.handle('context.read', KINDS, payload => read(state, payload));
  ctx.doors.handle('context.open', KINDS, payload => open(state, payload));
  ctx.doors.handle('context.show', KINDS, payload => show(state, payload));
  ctx.doors.handle('context.add', KINDS, (payload, caller) => addFile(state, payload, caller));
  ctx.doors.handle('context.paste', KINDS, payload => paste(state, payload));
  ctx.doors.handle('context.remove', KINDS, payload => remove(state, payload));
  ctx.doors.handle('context.folder', KINDS, payload => openFolder(state, payload));
}

module.exports = { start, SAY };
