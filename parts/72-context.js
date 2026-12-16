'use strict';
// The Context section in Settings: what every orb is told, read where it lives (lib/context-files.js). Four doors, each
// open only to the settings page, never to the phone, an orb, the main orb or the home:
//   context.list  the groups: Only you, where your orbs work, everyone in each workspace, and what Covort adds
//   context.read  {id, part?} one part of one file with what looks like a key hidden (lib/context-text.js)
//   context.open  {id} the file in its own editor, only when it is a plain text kind (Windows runs a script it is asked
//                 to open); your preferences open as config.json
//   context.show  {id} the file in its folder
// The same look and read are ctx.contextView {list(), read({id, part})}, for the remote's own routes (RM, D5), which
// give them only to the person's own paired devices, read-only; open and show stay on this computer.
// Reading is all it does: nothing it reads goes into a notice, a problem, a log or any message but the answer to the
// settings page or to that route. Your own files are in the .claude folder of your home folder, or where
// CLAUDE_CONFIG_DIR says; the self-check reads only the folder it names, walks no folder above its temp folder, and
// never opens anything.
const os = require('os');
const path = require('path');
const atomic = require('../lib/atomic');
const files = require('../lib/context-files');
const contextText = require('../lib/context-text');
const settingsModel = require('../lib/settings-model');

const KINDS = Object.freeze(['settings']);
const ID = /^[a-f0-9]{12}$/;
const PART_MAX = 9999;
const SAY = Object.freeze({
  needsId: 'The context door needs the id of a file from the list.',
  gone: 'That file is no longer in the list, so look again.',
  noFile: 'There is no file here yet to open.',
  smoke: 'The self-check never opens files.',
  mayRun: 'This file could run as a program, so Covort does not open it. Show it in its folder instead.',
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isAbs = v => typeof v === 'string' && v !== '' && path.isAbsolute(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

const DEFAULTS = Object.freeze({
  home: os.homedir(),
  env: process.env,
  now: Date.now,
  tmpdir: os.tmpdir,
  openPath: file => require('electron').shell.openPath(file),
  showItemInFolder: file => require('electron').shell.showItemInFolder(file),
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

function factsOf(ctx, d) {
  const config = isObj(ctx.config) ? ctx.config : {};
  const spaces = (Array.isArray(config.workspaces) ? config.workspaces : []).filter(isObj).map(w => ({ id: str(w.id) }));
  return {
    home: str(d.home), claudeDir: claudeDirOf(ctx, d), workdir: str(ctx.workdir), dataDir: str(ctx.dataDir), now: d.now(),
    ceiling: isAbs(d.ceiling) ? d.ceiling : ctx.SMOKE ? d.tmpdir() : '', orbs: orbsOf(ctx), spaces, generated: generatedOf(ctx),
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

function read(state, payload) {
  const found = itemFor(state, payload);
  return found.error ? { error: found.error } : files.readView(found.item, found.part, { prefsText: () => prefsText(state.ctx) });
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

/**
 * Starts the context part: the four context doors for the settings page, and ctx.contextView {list, read}.
 * @param {object} ctx the shell context
 * @param {{home?: string, claudeDir?: string, ceiling?: string, env?: object, now?: Function, tmpdir?: Function,
 *   openPath?: Function, showItemInFolder?: Function}} [deps] stand-ins for tests
 * @returns {void}
 */
function start(ctx, deps = {}) {
  const state = { ctx, d: { ...DEFAULTS, ...(isObj(deps) ? deps : {}) }, last: null };
  ctx.contextView = Object.freeze({ list: () => look(state), read: payload => read(state, payload) });
  ctx.doors.handle('context.list', KINDS, () => look(state));
  ctx.doors.handle('context.read', KINDS, payload => read(state, payload));
  ctx.doors.handle('context.open', KINDS, payload => open(state, payload));
  ctx.doors.handle('context.show', KINDS, payload => show(state, payload));
}

module.exports = { start, SAY };
