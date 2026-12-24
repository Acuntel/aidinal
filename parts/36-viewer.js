'use strict';
// The viewer window (spec "Sub-agents and shells on the map", "Working together"). One page, viewer.html, serves two
// read-only cases. A satellite's drop opens its viewer beside its orb, with the same two views as an orb: Plain (what it
// was asked, its step, what it has done, how long it ran, what it touches) and a read-only Terminal: a background shell's
// output file or an agent's transcript, tailed from an offset while it runs, a foreground shell's output once it ends,
// and a shell's exact command (shown nowhere else). Raw output reaches the page as text and colours only. Its Stop goes
// through the orb's own Claude Code by lib/sat-control.js's rules: a queued TaskStop message, or Esc with its sentence,
// or why it cannot and what can be stopped instead, and nothing while the orb waits on a menu or holds words unsent in
// its prompt (sat.prompt, and a paired phone's keys: phone-keys); stopping the whole orb asks first, ends Claude Code's
// whole process tree and offers to resume. ctx.sats gives the remote (lib/remote-helper-routes.js) the same helpers,
// Stop and newest output, by an open orb's record. Teammates' orbs (ctx.mail, P15) show as small windows in a column
// while the workspace shows Everyone, with no taskbar button, and open a card in Plain only with Suggest and Start
// mine; only their public view ever reaches a page, and Only mine opens none. Clicks on a viewer's see-through part go
// to what is behind it when its page says so (viewer.through). A helper's viewer is a square of water, resized from its
// corners (viewer.resize, lib/viewer-drag.js) to the size the next one opens at. people.colors gives an orb page each
// person's dot colour for its account menu. Every door answers only the window it opened, and nothing it sees is logged.
const fs = require('fs');
const path = require('path');
const viewerDrag = require('../lib/viewer-drag.js');
const control = require('../lib/sat-control.js');
const stopNow = require('../lib/stop-now.js');
const bgOutput = require('../lib/bg-output.js');
const transcript = require('../lib/transcript-text.js');
const satModel = require('../lib/satellite-model.js');
const plainModel = require('../lib/plain-model.js');
const mailbox = require('../lib/mailbox.js');
const suggest = require('../lib/suggest.js');
const paths = require('../lib/paths.js');
const { promptAfter } = require('../web/viewer.js');

const KIND = 'viewer';
const PAGE = 'viewer';
const SAT_ID = /^[A-Za-z0-9_][A-Za-z0-9_:.-]{0,127}$/;   // a satellite id as the status keeps it
const FILE_ID = /^[A-Za-z0-9_-]{1,128}$/;                // an id that names a file (lib/bg-output.js ID)
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;    // a model's id in models.json
const HEX = /^#[0-9a-f]{6}$/i;
const NO_COLOR = '#9fb4ac';
const SIZES = Object.freeze({ sat: { width: 500, height: 500 }, peer: { width: 230, height: 204 } });   // as viewer.html lays them out
const CARD = Object.freeze({ width: 380, height: 440 });
const FIT = Object.freeze({ least: 160, most: 720 });
const GAP = 8;                    // px between a viewer and the window it opened beside
const EDGE = 16;                  // px between the teammates' column and the screen's edge
const READ_MAX = 48 * 1024;       // bytes one Terminal read takes at most; the first read takes the newest
const ESC_TAIL = 512;             // bytes from the end within which an escape not finished yet waits for its next read
const STATUS_READS = 3;           // tries at status.json, at once, while the status part replaces it
const PEER_MS = 3000;             // how often the teammates' orbs on the screen are matched to the mailbox
const PEER_WINDOWS = 24;
const SENT_KEPT = 5;
const TEXT_MAX = suggest.WORDS_MAX;   // a suggestion's cap, the one the remote's Suggest shares (lib/suggest.js)
const SAY = Object.freeze({
  noOrb: 'This window has no orb.',
  gone: control.SAY.gone,
  noSat: 'This window shows no helper.',
  orbClosed: control.SAY.orbClosed,
  afterEnd: 'The output shows here when the command finishes.',
  noOutput: control.SAY.noOutput,
  workflow: 'A workflow has no terminal of its own. Each of its agents has one.',
  promptHow: 'Say whether words wait unsent in the orb\'s prompt: true or false.',
  noPeer: 'This window shows no teammate\'s orb.',
  onCard: 'Suggest and Start mine are on the orb\'s card.',
  onlyMine: 'Only mine is on for this workspace, so teammates\' orbs are not shown. Choose Everyone to see them.',
  personal: 'Teammates\' orbs show only in a workspace.',
  peerGone: 'That orb is not on the map now.',
  writeFirst: 'Write what should change first.',
  tooLong: `That is longer than ${TEXT_MAX} characters, so say it in fewer words.`,
  noMail: 'This computer is not connected to the workspace yet.',
  notSent: 'The suggestion could not be sent. Try again in a moment.',
  nothingToStart: 'That orb has nothing public to start from yet.',
  noModel: 'This computer has no model to start an orb with.',
  startMine: 'Your own orb is opening with its first words typed in. Press Enter in its Terminal to send them.',
  notViewer: 'This window is not a viewer.',
  howTall: 'Say how tall the window should be.',
  throughHow: 'Say whether clicks go through the window: true or false.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const fileId = v => (FILE_ID.test(str(v)) ? v : '');
const colorOr = c => (HEX.test(str(c)) ? c : NO_COLOR);
const possessive = name => `${name}'s`;

function readJson(file, read = fs.readFileSync) {
  try { return JSON.parse(read(file, 'utf8')); } catch { return null; }
}

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

const absFile = p => (typeof p === 'string' && p && path.isAbsolute(p) && isFile(p) ? p : '');

// ---------- windows: each viewer is registered with what it shows, and answered only about that ----------

function register(state, win, target) {
  state.wins.set(win, Object.freeze(target));
  win.on('closed', () => { state.wins.delete(win); state.drags.delete(win); });
}

function findWin(state, pick) {
  for (const [w, t] of state.wins) if (!w.isDestroyed() && pick(t)) return w;
  return null;
}

const targetOf = (state, caller) => (caller && caller.win && state.wins.has(caller.win) ? state.wins.get(caller.win) : null);

function bringUp(state, win) {
  if (state.ctx.SMOKE || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// A teammate's orb at rest adds no taskbar button (a column of them would add one each), so it cannot be minimized out
// of reach either; a helper's viewer and a card are windows the person opened, and keep theirs.
function viewerOpts(bounds, quiet) {
  return { ...bounds, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, maximizable: false,
    minimizable: !quiet, fullscreenable: false, skipTaskbar: quiet, title: 'Covort' };
}

function openViewer(state, as, bounds, target, show) {
  const win = state.ctx.openWindow({ kind: KIND, path: `/p/${PAGE}?as=${as}`, opts: viewerOpts(bounds, as === 'peer'), show });
  register(state, win, target);
  return win;
}

function workAreaAt(state, point) {
  const a = state.d.workArea(point);
  return isObj(a) && [a.x, a.y, a.width, a.height].every(Number.isFinite) ? a : { x: 0, y: 0, width: 1280, height: 720 };
}

const centreOf = rect => ({ x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) });

// Beside a window: to its right when there is room, else to its left, inside the work area.
function beside(state, rect, size) {
  const area = workAreaAt(state, centreOf(rect));
  const right = rect.x + rect.width + GAP;
  const x = right + size.width <= area.x + area.width ? right : rect.x - size.width - GAP;
  const y = rect.y + (rect.height - size.height) / 2;
  return { x: Math.round(clamp(x, area.x, area.x + area.width - size.width)), y: Math.round(clamp(y, area.y, area.y + area.height - size.height)), ...size };
}

// ---------- a satellite of one of this computer's orbs ----------

function liveRec(state, key) {
  const rec = state.ctx.orbs.get(key);
  return isObj(rec) && isObj(rec.win) && !rec.win.isDestroyed() ? rec : null;
}

// The orb's status.json. The status part replaces it whole, and Windows can refuse a read at that very moment, so a
// read that fails is tried again at once, and a helper never reads as gone for a moment.
function statusOf(state, rec) {
  if (typeof rec.dir !== 'string' || !rec.dir) return null;
  const file = path.join(rec.dir, 'status.json');
  for (let i = 0; i < STATUS_READS; i++) {
    const s = readJson(file, state.d.readFile);
    if (isObj(s) && Array.isArray(s.satellites)) return s;
  }
  return null;
}

// A helper the status part joined with another goes on under the id it kept (lib/sat-control.js satIn).
const satIn = control.satIn;

function satFor(state, caller) {
  const t = targetOf(state, caller);
  if (!t || t.type !== 'sat') return { error: SAY.noSat };
  const rec = liveRec(state, t.orbKey);
  if (!rec) return { error: SAY.orbClosed };
  const status = statusOf(state, rec), sat = satIn(status, t.satId);
  return sat ? { rec, status, sat } : { error: SAY.gone };
}

function openSat(state, payload, caller) {
  const rec = caller && isObj(caller.rec) ? caller.rec : null;
  if (!rec) return { error: SAY.noOrb };
  const id = isObj(payload) && typeof payload.id === 'string' && SAT_ID.test(payload.id) ? payload.id : '';
  const status = statusOf(state, rec), found = id ? satIn(status, id) : null;
  if (!found) return { error: SAY.gone };
  const have = findWin(state, t => t.type === 'sat' && t.orbKey === rec.key && (satIn(status, t.satId) || {}).id === found.id);
  if (have) { bringUp(state, have); return { ok: true }; }
  const orbRect = rec.win.getBounds(), size = viewerDrag.openSize(state.satSize, SIZES.sat, workAreaAt(state, centreOf(orbRect)));
  openViewer(state, 'sat', beside(state, orbRect, size), { type: 'sat', orbKey: rec.key, satId: found.id }, true);
  return { ok: true };
}

const relFiles = touching => list(isObj(touching) ? touching.files : []).filter(f => typeof f === 'string' && f && !path.isAbsolute(f) && !/^[a-z]:/i.test(f)).slice(0, 30);
const modelEntry = (state, id) => list(isObj(state.ctx.cfg) ? state.ctx.cfg.models : []).find(m => isObj(m) && m.id === id) || null;

function viewSat(state, caller) {
  const f = satFor(state, caller);
  if (f.error) return { error: f.error };
  const { rec, status, sat } = f;
  const v = satModel.view(sat, state.d.now());
  const orbModel = isObj(status.model) ? status.model : {}, own = HEX.test(str(status.color)) ? status.color.toLowerCase() : '';   // the orb's own glass
  return {
    as: 'sat', id: v.id, kind: v.kind, kindWord: v.kindWord, state: v.state, running: v.running, label: v.label,
    heading: control.sentence(v.say) || v.label, minutes: v.minutes, model: v.model, step: control.stepOf(sat.step),
    done: list(sat.done).filter(x => typeof x === 'string' && x).slice(-8), touching: relFiles(sat.touching),
    orb: { name: str(status.name) || str(rec.name) || str(orbModel.name), model: str(orbModel.name) },
    color: own || satModel.glassFor(sat, modelEntry(state, str(orbModel.id)), state.ctx.cfg), glow: v.running ? 'working' : v.state === 'failed' ? 'failed' : '',
    stop: stopNow.previewOf(stopNow.planFor(sat, status, holdsUnsent(state, rec))), terminal: control.terminalKind(sat),
  };
}

// ---------- the read-only Terminal ----------

const tmpRoot = state => bgOutput.tmpRootOf(state.d.env);
const bgFind = (state, session, taskId) => (fileId(session) && taskId ? bgOutput.find({ tmpRoot: tmpRoot(state), sessionId: session, taskId }) : '');

// Claude Code keeps a sub-agent's transcript beside its session's: <session>/subagents/agent-<id>.jsonl.
function besideSession(tp, id) {
  if (!id || typeof tp !== 'string' || !path.isAbsolute(tp) || !tp.endsWith('.jsonl')) return '';
  return absFile(path.join(path.dirname(tp), path.basename(tp, '.jsonl'), 'subagents', `agent-${id}.jsonl`));
}

function shellSource(state, rec, local, sat) {
  const id = fileId(sat.id), record = id ? readJson(path.join(rec.dir, 'shells', `${id}.json`)) : null, r = isObj(record) ? record : {};
  const cmd = str(r.cmd);
  if (sat.bg === true || r.bg === true) {
    const file = absFile(r.out) || bgFind(state, local.session, fileId(sat.taskId) || id);
    return { file, form: 'raw', cmd, live: sat.state === 'running', say: file ? '' : SAY.noOutput };
  }
  const out = id ? absFile(path.join(rec.dir, 'shells', `${id}.out`)) : '';
  return { file: out, form: 'raw', cmd, live: false, say: out ? '' : sat.state === 'running' ? SAY.afterEnd : SAY.noOutput };
}

function sourceOf(state, rec, status, sat) {
  const local = isObj(status.local) ? status.local : {};
  if (sat.kind === 'workflow') return { file: '', form: 'raw', cmd: '', live: false, say: SAY.workflow };
  if (sat.kind !== 'agent') return shellSource(state, rec, local, sat);
  const id = fileId(sat.taskId) || fileId(sat.id);
  const file = absFile(sat.atp) || besideSession(local.tp, id) || bgFind(state, local.session, id);
  return { file, form: 'auto', cmd: '', live: sat.state === 'running', say: file ? '' : SAY.noOutput };
}

function readRange(file, start, end) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.max(0, end - start));
    const got = buf.length ? fs.readSync(fd, buf, 0, buf.length, start) : 0;
    return buf.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}

// How many bytes at the end of buf start a character that is not all there yet.
function cutTail(buf) {
  for (let back = 1; back <= Math.min(3, buf.length); back++) {
    const b = buf[buf.length - back];
    if ((b & 0xc0) === 0x80) continue;
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    return need > back ? back : 0;
  }
  return 0;
}

// What raw output may tell the viewer's terminal: its text, tab, CR and LF, and SGR colours (ESC [ ... m). Dropped:
// OSC, DCS, SOS, PM and APC strings (a link that shows one address and opens another is one), every other CSI sequence
// (a cursor move could rewrite the command line above), every other escape, and every other C0 or C1 control, as
// lib/transcript-text.js drops them from transcripts. Command output and fetched pages decide these bytes.
const TERM_CODES = new RegExp([
  '(?:\\u001b[\\]PX^_]|[\\u0090\\u0098\\u009d-\\u009f])[^\\u0007\\u001b\\u009c]*(?:\\u0007|\\u001b\\\\|\\u009c)?',
  '(?:\\u001b\\[|\\u009b)[0-?]*[ -/]*[@-~]', '\\u001b[ -/]*[0-~]?', '[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]',
].join('|'), 'g');
const SGR = /^\u001b\[[0-9;:]*m$/;
const plainOutput = text => text.replace(TERM_CODES, code => (SGR.test(code) ? code : ''));
const STRING_KINDS = new Set([0x5d, 0x50, 0x58, 0x5e, 0x5f]);   // ] P X ^ _ after ESC: OSC, DCS, SOS, PM, APC

// Whether the escape at buf[at] is all there: a CSI to its final byte, a string to BEL or ST (an ESC \ would be a later
// escape), any other to its final byte.
function escapeEnds(buf, at) {
  const kind = buf[at + 1];
  if (kind === undefined) return false;
  const rest = buf.subarray(at + 2);
  if (kind === 0x5b) return rest.some(b => b >= 0x40 && b <= 0x7e);
  if (STRING_KINDS.has(kind)) return rest.some((b, i) => b === 0x07 || (b === 0x9c && (i > 0 ? rest[i - 1] : kind) === 0xc2));
  return buf.subarray(at + 1).some(b => b >= 0x30 && b <= 0x7e);
}

// Where an escape that is not finished starts near the end of buf, so it waits for its next bytes and reaches the page
// whole, or buf.length when there is none. One further back than ESC_TAIL is taken as it is, so no read waits for ever.
function openEscapeAt(buf, from) {
  const at = buf.lastIndexOf(0x1b);
  return at < from || buf.length - at > ESC_TAIL || escapeEnds(buf, at) ? buf.length : at;
}

function rawText(buf, jumped) {
  let from = 0;
  if (jumped) while (from < buf.length && (buf[from] & 0xc0) === 0x80) from += 1;
  const keep = Math.min(buf.length - cutTail(buf), openEscapeAt(buf, from));
  return { text: plainOutput(buf.subarray(from, keep).toString('utf8')), used: keep };
}

function jsonlText(buf, jumped, full) {
  const first = jumped ? buf.indexOf(0x0a) + 1 : 0, last = buf.lastIndexOf(0x0a);
  if (last < first) return { text: '', used: full && !jumped ? buf.length : jumped ? Math.max(0, first) : 0 };
  const lines = transcript.toLines(buf.subarray(first, last + 1));
  return { text: lines.length ? `${lines.join('\r\n')}\r\n` : '', used: last + 1 };
}

// A file in 'auto' form is a transcript by its name, or by its first byte: a read that starts later in the file reads
// that byte too, so every read of one file takes the same form.
function isJsonl(file, form, read, buf, start) {
  if (form !== 'auto') return form === 'jsonl';
  if (file.endsWith('.jsonl')) return true;
  if (!buf.length) return false;
  const head = start === 0 ? buf : read(file, 0, 1);
  return head.length > 0 && head[0] === 0x7b;
}

// Nothing could be read (the file is gone, or in use, or was replaced between looking and reading): the next read starts
// where this one would have.
const missingChunk = from => ({ text: '', offset: from, more: false, reset: false, missing: true });

/**
 * New bytes of a file from an offset, as text: raw output as text and colours only (a character cut in half, or an
 * escape not finished, waits), or a transcript's whole records as terminal lines (a record cut short waits). With no
 * offset, or one past the end of a file that got shorter, the newest READ_MAX bytes. more is true only when the read was
 * capped, so a held-back tail never hurries the page. start is where the read began, and jsonl whether it read records.
 * @param {string} file
 * @param {number|null} from
 * @param {'raw'|'jsonl'|'auto'} form
 * @param {Function} [read] readRange or a stand-in
 * @returns {{text: string, offset: number|null, more: boolean, reset: boolean, missing?: boolean, start?: number, jsonl?: boolean}}
 */
function readChunk(file, from, form, read = readRange) {
  let size;
  try { size = fs.statSync(file).size; } catch { return missingChunk(from); }
  const reset = from !== null && from > size;
  const jumped = from === null || reset;
  const start = jumped ? Math.max(0, size - READ_MAX) : from;
  const end = Math.min(size, start + READ_MAX);
  let buf, jsonl;
  try {
    buf = read(file, start, end);
    jsonl = isJsonl(file, form, read, buf, start);
  } catch {
    return missingChunk(from);
  }
  const got = jsonl ? jsonlText(buf, jumped && start > 0, buf.length === READ_MAX) : rawText(buf, jumped && start > 0);
  return { text: got.text, offset: start + got.used, more: end < size, reset, start, jsonl };
}

// The newest part of a helper's Terminal, for ctx.sats (lib/sat-control.js transcriptOf leaves its command out).
function newestOf(state, rec, status, sat) {
  const src = sourceOf(state, rec, status, sat);
  return src.file ? { ...readChunk(src.file, null, src.form, state.d.readRange), live: src.live } : { text: '', live: false, say: src.say };
}

function terminalOf(state, payload, caller) {
  const f = satFor(state, caller);
  if (f.error) return { error: f.error };
  const src = sourceOf(state, f.rec, f.status, f.sat);
  const given = isObj(payload) ? payload.from : undefined;
  const from = Number.isInteger(given) && given >= 0 ? given : null;
  if (!src.file) return { cmd: src.cmd, text: '', offset: 0, more: false, reset: false, live: false, say: src.say };
  const c = readChunk(src.file, from, src.form, state.d.readRange);
  return { cmd: src.cmd, text: c.text, offset: c.offset, more: c.more, reset: c.reset, live: src.live, say: c.missing ? SAY.noOutput : '' };
}

// ---------- words waiting unsent in an orb's prompt ----------

// Stop's message goes in with Enter, which would send whatever waits unsent in the orb's prompt with it. The orb's page
// tells what the person put there, and when it was sent or cleared (sat.prompt); words this app typed there with no
// Enter are known here: still queued, typed as a start's session began (orb-ready), or routed by voice from another orb.
const queuedUnsent = rec => { const q = list(rec.queued), last = q[q.length - 1]; return isObj(last) && last.enter !== true && Boolean(str(last.words)); };
const promptOf = (state, rec) => state.prompts.get(rec.key) || { own: false, app: false };
const holdsUnsent = (state, rec) => { const p = promptOf(state, rec); return p.own || p.app || queuedUnsent(rec) || phoneUnsent(state, rec); };

// Keys a paired phone typed into the orb (main.js hears them at its terminal's door, lib/term-size.js orbDoor) are
// counted here by the orb page's own rule (web/viewer.js promptAfter), for the start they went to, and kept apart from
// what the orb's page says, which counts only the computer's keys. While Claude Code waits on a menu, a picker or its
// keys, keys answer that and the prompt stays as it was. An Enter or a Ctrl+C on the computer sends or clears it all.
const startOf = rec => Number(rec.startedAt) || 0;
const waitsOnKeys = s => isObj(s) && (s.state === 'keys' || s.waiting === 'keys' || stopNow.waitsOnMenu(s));
const phonePrompt = (state, rec) => { const e = state.phone.get(rec.key); return e && e.startedAt === startOf(rec) ? e.p : null; };
const phoneUnsent = (state, rec) => { const p = phonePrompt(state, rec); return Boolean(p && p.unsent); };
function phoneKeys(state, rec, keys) {
  if (!isObj(rec) || typeof rec.key !== 'string' || !rec.key || typeof keys !== 'string' || !keys) return;
  const status = typeof rec.dir === 'string' && rec.dir ? readJson(path.join(rec.dir, 'status.json'), state.d.readFile) : null;
  const p = promptAfter(phonePrompt(state, rec), keys, waitsOnKeys(status) ? { waiting: 'keys' } : null);
  state.phone.set(rec.key, { startedAt: startOf(rec), p });
}
const setPrompt = (state, rec, change) => { if (isObj(rec) && typeof rec.key === 'string') state.prompts.set(rec.key, { ...promptOf(state, rec), ...change }); };

function promptSaid(state, payload, caller) {
  const rec = caller && isObj(caller.rec) ? caller.rec : null, p = isObj(payload) ? payload : {};
  if (!rec) return { error: SAY.noOrb };
  // main.js types routed words, with no Enter, into the first other orb of that model, opening one when there is none.
  if (MODEL_ID.test(str(p.routed))) setPrompt(state, [...state.ctx.orbs.values()].find(o => isObj(o) && o.id === p.routed && o !== rec), { app: true });
  else if (typeof p.unsent === 'boolean') {
    setPrompt(state, rec, p.sent === true ? { own: p.unsent, app: false } : { own: p.unsent });
    if (p.sent === true) state.phone.delete(rec.key);
  } else return { error: SAY.promptHow };
  return { ok: true };
}

// ---------- Stop (lib/sat-control.js) ----------

function stopSat(state, payload, caller) {
  const f = satFor(state, caller);
  if (f.error) return { error: f.error };
  const want = isObj(payload) ? payload.id : '';
  return control.stopSat({ ctx: state.ctx, rec: f.rec, status: f.status, sat: f.sat, unsent: holdsUnsent(state, f.rec), want });
}

function orbOfWindow(state, caller) {
  const t = targetOf(state, caller);
  if (!t || t.type !== 'sat') return { error: SAY.noSat };
  const rec = liveRec(state, t.orbKey);
  return rec ? { rec } : { error: SAY.orbClosed };
}

function stopOrb(state, payload, caller) {
  const f = orbOfWindow(state, caller);
  return f.error ? { error: f.error } : control.stopOrb({ ctx: state.ctx, rec: f.rec, confirm: isObj(payload) && payload.confirm === true, killTree: state.d.killTree });
}

function resume(state, caller) {
  const f = orbOfWindow(state, caller);
  return f.error ? { error: f.error } : control.resume({ ctx: state.ctx, rec: f.rec });
}

// ---------- teammates' orbs: only their public view ----------

const person = state => (isObj(state.ctx.config.person) ? state.ctx.config.person : {});

// The workspace whose teammates show now, or why none do.
function spaceView(state) {
  const config = state.ctx.config, space = str(config.space);
  const ws = space && space !== 'personal' ? list(config.workspaces).find(w => isObj(w) && w.id === space) : null;
  if (!ws) return { why: SAY.personal };
  return ws.show === 'mine' ? { why: SAY.onlyMine } : { space };
}

function peersIn(state, space) {
  const mail = state.ctx.mail;
  if (!isObj(mail) || typeof mail.peers !== 'function') return [];
  try {
    return list(mail.peers(space)).filter(p => isObj(p) && mailbox.PERSON.test(str(p.person)) && p.person !== str(person(state).id));
  } catch {
    return [];
  }
}

// A teammate's orb counts only in the workspace it says it is in, as the workspace part reads it.
const inSpace = (o, space) => isObj(o) && o.workspace === space;

function peerOrb(state, space, who, orbId) {
  const p = peersIn(state, space).find(x => x.person === who);
  if (!p || p.online !== true) return null;
  const raw = list(p.orbs).find(o => inSpace(o, space) && o.id === orbId);
  const orb = raw ? mailbox.cleanOrb(raw) : null;
  return orb ? { p, orb } : null;
}

const peerName = p => mailbox.plainText(str(p.name), 40) || p.person;
const keyOf = t => `${t.person}/${t.orb}`;

function wantedPeers(state) {
  const sv = spaceView(state);
  if (sv.why) return [];
  return peersIn(state, sv.space).filter(p => p.online === true).flatMap(p => list(p.orbs).filter(o => inSpace(o, sv.space)).map(o => mailbox.cleanOrb(o)).filter(Boolean)
    .map(o => ({ person: p.person, orb: o.id, space: sv.space, name: peerName(p) }))).slice(0, PEER_WINDOWS);
}

function peerSpot(state, index) {
  const area = workAreaAt(state, null), size = SIZES.peer;
  const rows = Math.max(1, Math.floor((area.height - 2 * EDGE) / size.height));
  const col = Math.floor(index / rows), row = index % rows;
  return { x: area.x + area.width - EDGE - size.width - col * (size.width + GAP), y: area.y + EDGE + row * size.height, ...size };
}

function openPeer(state, want, spot) {
  const win = openViewer(state, 'peer', peerSpot(state, spot), { type: 'peer', ...want, spot }, false);
  win.once('ready-to-show', () => { if (!state.ctx.SMOKE && !win.isDestroyed()) win.showInactive(); });
}

const firstFree = used => { let i = 0; while (used.has(i)) i += 1; return i; };

// Teammates' orbs on the screen match the mailbox: one small window an orb while the workspace shows Everyone, none
// with Only mine or in the personal space, where their cards close too. One that comes later takes the first place in
// the column no kept window holds, so two never sit on each other.
function syncPeers(state) {
  if (state.stopped) return;
  const want = wantedPeers(state), keys = new Set(want.map(keyOf)), off = Boolean(spaceView(state).why);
  const live = [...state.wins].filter(([w]) => !w.isDestroyed());
  live.filter(([, t]) => (t.type === 'peer' && !keys.has(keyOf(t))) || (t.type === 'card' && off)).forEach(([w]) => w.close());
  const kept = live.filter(([, t]) => t.type === 'peer' && keys.has(keyOf(t))).map(([, t]) => t);
  const used = new Set(kept.map(t => t.spot));
  for (const x of want.filter(x => !kept.some(t => keyOf(t) === keyOf(x)))) {
    const spot = firstFree(used);
    used.add(spot);
    openPeer(state, x, spot);
  }
}

function openCard(state, payload, caller) {
  const sv = spaceView(state);
  if (sv.why) return { error: sv.why };
  const who = isObj(payload) && mailbox.PERSON.test(str(payload.person)) ? payload.person : '';
  const orbId = isObj(payload) && paths.isOrbId(payload.orb) ? payload.orb : '';
  const found = who && orbId ? peerOrb(state, sv.space, who, orbId) : null;
  if (!found) return { error: SAY.peerGone };
  const have = findWin(state, t => t.type === 'card' && t.person === who && t.orb === orbId);
  if (have) { bringUp(state, have); return { ok: true }; }
  const near = findWin(state, t => t.type === 'peer' && t.person === who && t.orb === orbId) || (caller && caller.win && state.wins.has(caller.win) ? caller.win : null);
  const area = workAreaAt(state, null);
  const rect = near ? near.getBounds() : { x: area.x + area.width - EDGE, y: area.y + EDGE, width: 0, height: CARD.height };
  openViewer(state, 'card', beside(state, rect, CARD), { type: 'card', person: who, orb: orbId, space: sv.space, name: peerName(found.p) }, true);
  return { ok: true };
}

function peerTarget(state, caller) {
  const t = targetOf(state, caller);
  return t && (t.type === 'peer' || t.type === 'card') ? t : null;
}

function glassOf(state, orb) {   // the colour its own computer gave the orb, else its model's
  const m = modelEntry(state, orb.model.id);
  return colorOr(HEX.test(str(orb.color)) ? orb.color.toLowerCase() : m ? m.color : '');
}

function peerState(state, caller) {
  const t = peerTarget(state, caller);
  if (!t) return { error: SAY.noPeer };
  const found = peerOrb(state, t.space, t.person, t.orb);
  if (!found) return { as: t.type, gone: true, say: `${possessive(t.name)} orb is not on the map now.` };
  const { p, orb } = found;
  const me = person(state);
  return {
    as: t.type, person: { id: p.person, name: peerName(p), color: colorOr(p.color), online: p.online === true },
    orb, view: plainModel.view(orb, null), color: glassOf(state, orb), sent: state.sent.get(keyOf(t)) || [],
    me: { id: str(me.id), name: str(me.name) },
  };
}

// ---------- each person's dot colour, for the orb's account menu ----------

/**
 * The person, then every teammate of each workspace this computer lists (whatever space shows now, since an orb keeps
 * the space it opened in), each once, with a #rrggbb colour or the neutral one.
 * @returns {{people: Array<{id: string, name: string, color: string}>}}
 */
function peopleColors(state) {
  const me = person(state);
  const teammates = list(state.ctx.config.workspaces).filter(isObj).flatMap(w => peersIn(state, str(w.id)));   // never the person
  const once = teammates.filter((p, i) => teammates.findIndex(x => x.person === p.person) === i);
  return { people: [{ id: str(me.id), name: str(me.name), color: colorOr(me.color) }, ...once.map(p => ({ id: p.person, name: peerName(p), color: colorOr(p.color) }))] };
}

function cardFor(state, caller) {
  const t = peerTarget(state, caller);
  if (!t) return { error: SAY.noPeer };
  return t.type === 'card' ? { t } : { error: SAY.onCard };
}

async function mailSend(state, msg) {
  const mail = state.ctx.mail;
  if (!isObj(mail) || typeof mail.send !== 'function') return { ok: false, why: SAY.noMail };
  try {
    const r = await mail.send(msg);
    return isObj(r) && r.ok === true ? r : { ok: false, why: isObj(r) && str(r.why) ? r.why : SAY.notSent };
  } catch {
    return { ok: false, why: SAY.notSent };
  }
}

async function suggestTo(state, payload, caller) {
  const c = cardFor(state, caller);
  if (c.error) return { error: c.error };
  const text = isObj(payload) && typeof payload.text === 'string' ? payload.text.trim() : '';
  if (!text) return { ok: false, why: SAY.writeFirst };
  if (text.length > TEXT_MAX) return { ok: false, why: SAY.tooLong };
  const found = peerOrb(state, c.t.space, c.t.person, c.t.orb);
  if (!found) return { ok: false, why: SAY.peerGone };
  const r = await mailSend(state, { to: c.t.person, orb: c.t.orb, orbName: found.orb.name, text, space: c.t.space });
  if (!r.ok) return { ok: false, why: r.why };
  state.sent.set(keyOf(c.t), [{ text, at: state.d.now() }, ...(state.sent.get(keyOf(c.t)) || [])].slice(0, SENT_KEPT));
  const me = str(person(state).name) || 'you';
  return { ok: true, said: `${peerName(found.p)} sees it as From ${me} and says yes or no. Nothing changes in the orb until then.` };
}

// The teammate's model when this computer has it, else the first Claude model here.
function modelFor(state, id) {
  const models = list(isObj(state.ctx.cfg) ? state.ctx.cfg.models : []).filter(m => isObj(m) && str(m.id));
  return models.find(m => m.id === id) || models.find(m => m.kind === 'claude') || models[0] || null;
}

async function startMine(state, caller) {
  const c = cardFor(state, caller);
  if (c.error) return { error: c.error };
  const found = peerOrb(state, c.t.space, c.t.person, c.t.orb);
  if (!found) return { ok: false, why: SAY.peerGone };
  const words = suggest.startFrom(found.orb, peerName(found.p));
  if (!words) return { ok: false, why: SAY.nothingToStart };
  const model = modelFor(state, found.orb.model.id);
  if (!model) return { ok: false, why: SAY.noModel };
  const mine = state.ctx.openOrb(model.id, { pending: words });
  // The words wait in Claude Code's own prompt, which only the Terminal shows, so the new orb opens on it (its page reads
  // the view from views.state as it starts).
  if (isObj(mine)) mine.view = 'terminal';
  await mailSend(state, { kind: 'started-from', to: c.t.person, orb: c.t.orb, orbName: found.orb.name, space: c.t.space });
  return { ok: true, model: str(model.name) || model.id, said: SAY.startMine };
}

const viewerWin = (state, caller) => {
  const win = caller && caller.win;
  return win && state.wins.has(win) && !win.isDestroyed() ? win : null;
};

// A card as tall as what it shows, within limits and within the work area it is on: one that would grow past the
// bottom moves up, so its foot stays on the screen.
function fit(state, payload, caller) {
  const win = viewerWin(state, caller);
  if (!win) return { error: SAY.notViewer };
  const h = isObj(payload) ? payload.height : undefined;
  if (typeof h !== 'number' || !Number.isFinite(h)) return { error: SAY.howTall };
  const b = win.getBounds(), area = workAreaAt(state, { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  const height = Math.round(clamp(h, FIT.least, Math.min(FIT.most, area.height)));
  const y = Math.round(clamp(b.y, area.y, area.y + area.height - height));
  win.setBounds({ x: b.x, y, width: b.width, height });
  return { ok: true, height };
}

// A see-through viewer lets clicks go to whatever is behind it while the pointer is off its glass, its name and its
// card; the page says when. Its pointer moves still reach the page, so it can take clicks back.
function through(state, payload, caller) {
  const win = viewerWin(state, caller);
  if (!win) return { error: SAY.notViewer };
  const on = isObj(payload) ? payload.on : undefined;
  if (typeof on !== 'boolean') return { error: SAY.throughHow };
  win.setIgnoreMouseEvents(on, { forward: true });
  return { ok: true, on };
}

// A helper's viewer resized from a corner: the page sends a drag's start, at most one move a frame, then its end.
function resizeSat(state, payload, caller) {
  const win = viewerWin(state, caller);
  if (!win) return { error: SAY.notViewer };
  if (state.wins.get(win).type !== 'sat') return { error: viewerDrag.SAY.notResizable };
  const said = viewerDrag.readDrag(payload);
  if (said.error) return said;
  if (said.phase === 'start') {
    const b = win.getBounds();
    state.drags.set(win, viewerDrag.begin(b, said.corner, workAreaAt(state, centreOf(b))));
    return { ok: true, width: b.width, height: b.height };
  }
  const r = viewerDrag.boundsFor(state.drags.get(win), said);
  if (r.error) return r;
  win.setBounds({ x: r.x, y: r.y, width: r.width, height: r.height });
  if (said.phase === 'end') { state.drags.delete(win); state.satSize = Object.freeze({ width: r.width, height: r.height }); }
  return { ok: true, ...r };
}

// ---------- start ----------

function defaultWorkArea(point) {
  const { screen } = require('electron');
  return point ? screen.getDisplayNearestPoint(point).workArea : screen.getPrimaryDisplay().workArea;
}

function openDoors(state) {
  const doors = state.ctx.doors, V = [KIND];
  doors.handle('sat.open', ['orb'], (payload, caller) => openSat(state, payload, caller));
  doors.handle('sat.view', V, (payload, caller) => viewSat(state, caller));
  doors.handle('sat.terminal', V, (payload, caller) => terminalOf(state, payload, caller));
  doors.handle('sat.stop', V, (payload, caller) => stopSat(state, payload, caller));
  doors.handle('sat.stopOrb', V, (payload, caller) => stopOrb(state, payload, caller));
  doors.handle('sat.resume', V, (payload, caller) => resume(state, caller));
  doors.handle('sat.prompt', ['orb'], (payload, caller) => promptSaid(state, payload, caller));
  doors.handle('peer.open', ['hub', 'orb', KIND], (payload, caller) => openCard(state, payload, caller));
  doors.handle('peer.state', V, (payload, caller) => peerState(state, caller));
  doors.handle('peer.suggest', V, (payload, caller) => suggestTo(state, payload, caller));
  doors.handle('peer.startMine', V, (payload, caller) => startMine(state, caller));
  doors.handle('viewer.fit', V, (payload, caller) => fit(state, payload, caller));
  doors.handle('viewer.through', V, (payload, caller) => through(state, payload, caller));
  doors.handle('viewer.resize', V, (payload, caller) => resizeSat(state, payload, caller));
  doors.handle('people.colors', ['orb'], () => peopleColors(state));
}

/**
 * Starts the viewer part.
 * @param {object} ctx the shell context
 * @param {{workArea?: Function, killTree?: Function, env?: object, now?: Function, setInterval?: Function,
 *   clearInterval?: Function, readFile?: Function, readRange?: Function}} [deps]
 * @returns {{tick: Function, stop: Function}}
 */
function start(ctx, deps) {
  const given = isObj(deps) ? deps : {};
  const d = { workArea: defaultWorkArea, killTree: control.killTree, env: process.env, now: Date.now, setInterval, clearInterval, readFile: fs.readFileSync, readRange,
    ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined && v !== null)) };
  const state = { ctx, d, wins: new Map(), sent: new Map(), prompts: new Map(), phone: new Map(), drags: new Map(), satSize: null, stopped: false, timer: null };
  ctx.pages.add(PAGE, path.join(ctx.ROOT, 'viewer.html'));
  openDoors(state); ctx.unsentIn = rec => isObj(rec) && holdsUnsent(state, rec);   // the model part asks it before /model (MS)
  ctx.sats = control.createSats({ ctx, live: rec => liveRec(state, rec.key), statusOf: rec => statusOf(state, rec), unsent: rec => holdsUnsent(state, rec),
    killTree: pid => d.killTree(pid), now: () => d.now(), read: (rec, status, sat) => newestOf(state, rec, status, sat) });
  ctx.bus.on('config', () => syncPeers(state));
  ctx.bus.on('orb-ready', rec => setPrompt(state, rec, { app: isObj(rec) && queuedUnsent(rec) }));
  ctx.bus.on('phone-keys', (rec, keys) => phoneKeys(state, rec, keys));
  ctx.bus.on('term-exit', rec => { if (isObj(rec)) { state.prompts.delete(rec.key); state.phone.delete(rec.key); } });
  ctx.bus.on('orb-closed', rec => {
    if (isObj(rec)) { state.prompts.delete(rec.key); state.phone.delete(rec.key); }
    const mine = [...state.wins].filter(([w, t]) => t.type === 'sat' && isObj(rec) && t.orbKey === rec.key && !w.isDestroyed());
    for (const [w] of mine) w.close();
  });
  const stop = () => { state.stopped = true; if (state.timer !== null) d.clearInterval(state.timer); };
  ctx.bus.on('quit', stop);
  state.timer = d.setInterval(() => syncPeers(state), PEER_MS);
  return { tick: () => syncPeers(state), stop };
}

module.exports = { start, killTree: control.killTree, READ_MAX, GAP, EDGE, CARD, FIT, SIZES };
