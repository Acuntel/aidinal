'use strict';
// Computer use (spec "Computer use"): every orb, the main orb included, can see and drive this computer, ported from
// the "command" tools of LocalFlow for Mac. Each one's Claude Code is given the computer MCP server through
// ctx.mcpConfigFor: the found Node runs computer-mcp.js, with this start's port and the orb's own token, so a call
// reaches this process (lib/computer-listener.js) as that orb. lib/computer-run.js does the call: screenshots through
// Electron's desktopCapturer, the mouse and keys through one hidden PowerShell input helper (lib/computer-helper.js),
// never Covort's own windows, and a send or a spend waiting for one Approve (lib/computer-ask.js): a line in the main
// orb's Needs you and the same ask in ctx.asks for the phone, so either side decides it. It never asks otherwise (Sam,
// 2026-12-11). The Live panel shows while it drives (lib/computer-tools.js TOOL_PATTERN), and its
// Stop (the bus's live-stop) halts what that orb is doing at once, as the orb's end and its closing do. The hidden
// self-check never looks at or drives the screen. Nothing an orb sees, types or clicks is logged.
const fs = require('fs');
const path = require('path');
const atomic = require('../lib/atomic');
const paths = require('../lib/paths');
const tools = require('../lib/computer-tools');
const screen = require('../lib/computer-screen');
const { createHelper } = require('../lib/computer-helper');
const { createRunner } = require('../lib/computer-run');
const { createAsks } = require('../lib/computer-ask');
const { createListener } = require('../lib/computer-listener');
const { createCapture } = require('../lib/computer-capture');
const own = require('../lib/computer-own');

const HUB_KEY = 'hub';
const MAIN_NAME = 'Main orb';
const SCRIPT = 'computer-mcp.js';
const HELPER = ['lib', 'computer-input.ps1'];
const MAIN_FILE = 'computer-main.json';
const SAY = Object.freeze({ smoke: 'The self-check never looks at or drives the screen.' });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

// ---------- what runs a call: stand-ins in tests, Electron and the input helper in the app ----------

function electronOf(d) {
  return d.electron || require('electron');                // only in the running app, never under plain Node
}

function appDeps(state) {
  const { ctx, d } = state;
  const refuse = () => Promise.reject(new Error(SAY.smoke));
  if (ctx.SMOKE) return { request: refuse, capture: refuse, displays: () => [], own: () => ({ pid: process.pid, handles: [], pids: [] }), guardPids: () => [] };
  const helperNow = () => {
    if (!state.helper) state.helper = createHelper({ powershell: str(ctx.tools.powershell), script: path.join(ctx.ROOT, ...HELPER), env: process.env });
    return state.helper;
  };
  const e = () => electronOf(d);
  return {
    request: d.request || ((op, args, o) => helperNow().request(op, args, o)),
    capture: d.capture || (shot => createCapture({ desktopCapturer: e().desktopCapturer })(shot)),
    displays: d.displays || (() => {
      const s = e().screen;
      return screen.displays(s.getAllDisplays(), { primaryId: s.getPrimaryDisplay().id, physical: x => s.dipToScreenRect(null, x.bounds) });
    }),
    guardPids: d.guardPids || (() => own.guardPids(ctx.dataDir)),
    own: d.own || (() => own.ownOf({ pid: process.pid, windows: e().BrowserWindow.getAllWindows(), guardPids: own.guardPids(ctx.dataDir) })),
  };
}

// ---------- who drives, and the server each Claude Code is given ----------

// The name the orb shows (its status.json, as the phone and the home show it), else its own title or numbered name.
function shownName(rec) {
  const st = path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, 'status.json'), null) : null;
  return (isObj(st) && str(st.name)) || str(rec.name) || str(rec.boardName);
}

// Who drives: the orb's key, its name, id, model and own glass colour (lib/orb-identity.js), for its Approve lines.
function whoOf(state, key) {
  if (key === HUB_KEY) return { key, name: MAIN_NAME, orbId: '', model: '', color: '' };
  const rec = state.ctx.orbs && typeof state.ctx.orbs.get === 'function' ? state.ctx.orbs.get(key) : null;
  if (!isObj(rec)) return { key, name: '', orbId: '', model: '', color: '' };
  const models = isObj(state.ctx.cfg) && Array.isArray(state.ctx.cfg.models) ? state.ctx.cfg.models : [];
  const model = models.find(m => isObj(m) && m.id === rec.id);
  return { key, name: shownName(rec), orbId: str(rec.orbId), model: model ? str(model.name) : '', color: str(rec.color) };
}

const fileFor = (state, key, orbId) => path.join(state.ctx.dataDir, 'generated', key === HUB_KEY ? MAIN_FILE : `computer-${orbId}.json`);

// The MCP config an orb's (or the main orb's) Claude Code starts with: '' when it cannot be given one now.
function configFor(state, who) {
  const node = str(state.ctx.tools && state.ctx.tools.node);
  const port = state.listener.port();
  const hub = isObj(who) && who.hub === true;
  const key = hub ? HUB_KEY : isObj(who) ? str(who.key) : '';
  if (!node || !port || !key || state.closed || (!hub && !paths.isOrbId(who.orbId))) return '';
  const file = fileFor(state, key, hub ? '' : who.orbId);
  const token = state.listener.add(key);
  const env = { AIDINAL_COMPUTER_PORT: String(port), AIDINAL_COMPUTER_TOKEN: token };
  try {
    atomic.writeJsonAtomic(file, { mcpServers: { [tools.SERVER_NAME]: { type: 'stdio', command: node, args: [path.join(state.ctx.ROOT, SCRIPT)], env } } });
  } catch (e) {
    state.listener.drop(key);
    state.ctx.notice(`Covort could not give an orb computer use this start (${why(e)}).`);
    return '';
  }
  state.files = new Map([...state.files, [key, file]]);
  return file;
}

function removeFile(state, key) {
  const file = state.files.get(key);
  state.files = new Map([...state.files].filter(([k]) => k !== key));
  if (file) { try { fs.rmSync(file, { force: true }); } catch { /* a file left behind holds a token this start no longer knows */ } }
}

// ---------- the bus ----------

function forget(state, rec) {
  if (!isObj(rec) || typeof rec.key !== 'string') return;
  state.runner.forget(rec.key);
  state.listener.drop(rec.key);
  removeFile(state, rec.key);
}

function quit(state) {
  if (state.closed) return;
  state.closed = true;
  state.asks.close();
  if (state.helper) state.helper.close();
  for (const key of [...state.files.keys()]) removeFile(state, key);
  state.listener.close();
}

// Each orb whose Approve began or ended waiting hears it on the bus ('live-wait'), so its Live panel says so.
function tellWaits(state, keys) {
  const was = state.waits;
  state.waits = keys;
  const orbs = state.ctx.orbs && typeof state.ctx.orbs.get === 'function' ? state.ctx.orbs : null;
  const changed = [...new Set([...was, ...keys])].filter(k => was.has(k) !== keys.has(k));
  for (const key of changed) {
    const rec = orbs ? orbs.get(key) : null;
    if (isObj(rec)) state.ctx.bus.emit('live-wait', rec, { on: keys.has(key) });
  }
}

function listen(state) {
  const { ctx } = state;
  const stop = rec => { if (isObj(rec) && typeof rec.key === 'string') state.runner.stop(rec.key); };
  ctx.bus.on('live-stop', stop);
  ctx.bus.on('term-exit', stop);
  ctx.bus.on('orb-closed', rec => forget(state, rec));
  ctx.bus.on('quit', () => quit(state));
}

/**
 * Starts computer use: the door, the MCP config every Claude Code is given, the Approves, and ctx.computer
 * {stop(key), pending(), port()}.
 * @param {object} ctx the shell context
 * @param {{electron?: object, request?: Function, capture?: Function, displays?: Function, own?: Function, guardPids?: Function}} [deps]
 *   stand-ins for tests
 * @returns {{ready: Promise<void>, port: () => number}}
 */
function start(ctx, deps = {}) {
  const d = isObj(deps) ? deps : {};
  const state = { ctx, d, helper: null, files: new Map(), closed: false, waits: new Set() };
  // One Approve for the computer and the phone: ctx.asks (parts/60-phone.js, lib/asks.js) holds it for the phone, and
  // the main orb's Needs you shows it on the computer. The orb's Live panel says while it waits.
  state.asks = createAsks({ needs: isObj(ctx.needs) ? ctx.needs : null, store: isObj(ctx.asks) ? ctx.asks : null, onChange: keys => tellWaits(state, keys) });
  const run = appDeps(state);
  state.runner = createRunner({ request: run.request, capture: run.capture, displays: run.displays, own: run.own, guardOpen: () => run.guardPids().length > 0, asks: state.asks });
  const call = (key, name, args) => (ctx.SMOKE ? Promise.resolve(tools.error(SAY.smoke)) : state.runner.call(whoOf(state, key), name, args));
  state.listener = createListener({ onCall: call, onGone: key => state.runner.stop(key) });
  state.asks.attach();
  state.asks.sweep();
  if (typeof ctx.mcpConfigFor === 'function') ctx.mcpConfigFor(who => configFor(state, who));
  ctx.computer = Object.freeze({ stop: key => state.runner.stop(String(key)), pending: () => state.asks.pending(), port: () => state.listener.port() });
  listen(state);
  const ready = state.listener.start().then(() => {}, e => { ctx.notice(`Covort could not start computer use (${why(e)}).`); });
  return { ready, port: () => state.listener.port() };
}

module.exports = { start, HUB_KEY, SAY };
