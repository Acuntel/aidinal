'use strict';
// The status part. On each orb's 300 ms beat (ctx.shownState) it reads what the orb's hooks wrote (events.jsonl), the
// task notes and replies in its session transcript, and the files its workflows and agents left, and folds them into the
// orb's status (lib/status.js). So every satellite ends by the first of its four signals: its own line, its task note,
// its absence from a later Stop list, the end of its workflow. It writes the bgend lines those notes and lists give, and
// the exit line when Claude Code ends. It is the one writer of board.json (it takes over ctx.board, so main.js's own
// writes come through it), status.json, context.txt, touching-others.json and go-ahead.json. Waits, ends, failures,
// prompts and writes the hooks held, ctx.problems and every ctx.notice become lines in the Needs you list (ctx.needs,
// lib/needs.js), and the list's buttons act here. What Go ahead anyway does for a held prompt comes from the rule the
// hook's words come from (lib/hook-prewrite.js heldFate): it types back exactly the prompt its line shows, once, as one
// paste; for a prompt too long to show, or one Claude Code would run as a command, it types nothing and gives the orb a
// pass to send that prompt once (go-ahead.json once, spent at the orb's next prompt, whose turn may then write past the
// other orb until it ends: go-ahead.json turn); a prompt holding a character no one can see gets Open orb in its place.
// Suggest types only into your own other open orbs. A usage limit an account line already tells of gets no failed line.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atomic = require('../lib/atomic.js');
const statusLib = require('../lib/status.js');
const boardLib = require('../lib/board.js');
const { createTail, lastLines } = require('../lib/tail.js');
const taskNotes = require('../lib/task-notes.js');
const satSources = require('../lib/sat-sources.js');
const touching = require('../lib/touching.js');
const contextBlock = require('../lib/context-block.js');
const needsLib = require('../lib/needs.js');
const gates = require('../lib/hook-prewrite.js');
const doors = require('../lib/doors.js');
const orbName = require('../lib/orb-name.js'), { followStatus } = require('../lib/model-switch.js');
const feedKeeper = require('../lib/feed-keeper.js');   // each orb's Plain feed, folded with every line this part folds

const FILES = Object.freeze({ events: 'events.jsonl', status: 'status.json', context: 'context.txt', needs: 'needs.json', shells: 'shells' });
const SWEEP_MS = 1000;                  // problems and notices are looked at this often, even with no orb open
const READS_PER_BEAT = 4;               // a beat reads at most this many chunks of a file (lib/tail.js caps one at 1 MB)
const KEPT = 20;                        // replies and printed context blocks remembered per orb
const ECHOES_KEPT = 200;                // lines this part wrote, remembered until it reads them back
const RUN_LOOK_MS = 30 * 1000;          // a workflow's folder is looked at for this long after the workflow ended
const EVENT_MAX = 56 * 1024;            // evt:status stays under the 64 KB a page event may carry
const REPLAY_BYTES = 256 * 1024;        // the end of a restored orb's saved lines read to name it again
const SATS_IN_EVENT = 40;
const SLIM = Object.freeze(['touching', 'done', 'atp']);   // what a satellite in a cut-down evt:status leaves out
const NAME_MAX = orbName.MAX;           // lib/orb-name.js never names an orb longer, so such a name shows whole
const INBOX_HEAD = 'Messages to you:';  // lib/context-block.js heads the messages it shows with this line
const INBOX_SHOWN = 10;                 // and shows at most this many
const TEXT_MAX = 140, DETAIL_MAX = 600, WORDS_MAX = 4000;
const NOTICE_TEXT = 'Covort has something to tell you.';
const HELD_COMMAND = 'The held prompt starts with an exclamation mark, which Claude Code would run as a command, so it was not typed back.';
const HELD_UNSHOWN = 'This line does not show the held prompt it would type, so nothing was typed.';
const HELD_HIDDEN = 'This prompt holds characters that cannot be shown, so nothing was typed.';
const HELD_LONG = 'This prompt is too long to show here, so nothing was typed.';
// What an overlap line says in place of a held prompt it does not type: one too long to show, and one Claude Code would
// run as a command, which Go ahead anyway gives a pass; one too long whose fingerprint is not known (a held file from
// before passes), which it cannot; and one holding a character no one can see.
const UNSHOWN_SAY = Object.freeze({
  long: 'The held prompt is too long to show here. Go ahead anyway lets this orb send it once and types nothing for you, so send it again yourself in the orb.',
  command: 'The held prompt starts with an exclamation mark, which Claude Code would run as a command, so it is not typed for you. Go ahead anyway lets this orb send it once, so send it again yourself in the orb.',
  lost: 'The held prompt is too long to show here, so it will not be typed back.',
  hidden: 'The held prompt holds characters that cannot be shown, so it will not be typed back.',
});
const PASS_KINDS = new Set(['long', 'command']);   // the held prompts Go ahead anyway gives a pass, typing nothing
// The lines that end the turn a pass let through. A turn the person interrupts runs no Stop: the next prompt ends it.
const TURN_ENDS = new Set(['stop', 'stopfail', 'exit']);
const PASSES_KEPT = 50;                 // passes go-ahead.json keeps at most, the newest
const LIMIT_TEXT = 'The usage limit for this account was reached.';   // lib/status.js says a usage limit so
// The word main.js sends the orb's page and the hub reads: a question, keys or a failure all need the person.
const WORDS = Object.freeze({ working: 'working', question: 'waiting', keys: 'waiting', failed: 'waiting', done: 'done', idle: 'idle' });
const FROM_START = new Set(['startup', 'clear']);
const RESOLVES = new Set(['prompt', 'post', 'fail', 'denied']);
const ORB_LINES = Object.freeze(['question', 'keys', 'failed', 'finished']);
const GONE_WITH_WAIT = new Set(['question', 'keys']);
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const REDUCE_OPTS = Object.freeze({ repoOf: file => touching.repoOf(file) });

const str = v => (typeof v === 'string' ? v : ''), list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const why = e => String(e && e.message ? e.message : e).replace(/[.\s]+$/, '');
// Words a line only shows lose the characters no one can see (lib/needs.js refuses a line that holds them), as the hook
// measures them.
const plain = (s, n) => needsLib.cutText(gates.shownText(s), n);
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const hashOf = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const without = (o, key) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const parseJson = text => { try { return JSON.parse(text); } catch { return null; } };
const asEvent = v => (isObj(v) && typeof v.e === 'string' && Number.isFinite(v.t) ? v : null);
const nameOf = t => str(t.status.name) || str(t.rec.boardName) || 'Orb';
const isRunning = x => x.state === 'running';

// A name whole when it fits n characters, or cut after the last whole word that fits.
function shortName(s, n = NAME_MAX) {
  const whole = plain(s, Infinity);
  if (whole.length <= n) return whole;
  const cut = whole.slice(0, n + 1);
  const end = cut.lastIndexOf(' ');
  return (end > 0 ? cut.slice(0, end) : needsLib.cutText(whole, n)).replace(/[\s.,:;]+$/, '');
}
const configOf = state => (isObj(state.ctx.config) ? state.ctx.config : {}), personOf = state => (isObj(configOf(state).person) ? configOf(state).person : {});

// A problem goes into ctx.problems once, as main.js's own do; the sweep then makes it a notice line.
function report(state, sentence) {
  const problems = state.ctx.problems;
  if (Array.isArray(problems) && !problems.includes(sentence)) problems.push(sentence);
}

// ---------- board.json, with this part as its one writer ----------
function boardStore(given, onError) {
  const file = path.isAbsolute(str(given.file)) ? given.file : '';
  const readGiven = () => { try { return typeof given.read === 'function' ? given.read() : {}; } catch { return {}; } };
  let board = file ? boardLib.load(file) : boardLib.whole(readGiven());
  const keep = next => {
    if (next === board) return;
    board = boardLib.whole(next);
    if (!file) return;
    try { boardLib.save(file, board); } catch (e) { onError(`Covort could not save the team board (${why(e)}).`); }
  };
  const copy = () => JSON.parse(JSON.stringify(board));
  return {
    // ctx.board as main.js and the hub use it: write(change) lets change edit a copy.
    api: { file: str(given.file), read: copy, write: change => { const draft = copy(); change(draft); keep(draft); } },
    now: () => board,
    update: fn => keep(fn(board)),
  };
}

// ---------- each orb's tracker ----------
function modelFor(ctx, id) {
  const m = list(ctx.cfg && ctx.cfg.models).find(x => isObj(x) && x.id === id);
  return { id: str(id), name: m ? str(m.name) : str(id) };
}

// An orb brought back after a restart keeps its project, task and title from its own status.json (lib/status.js carry),
// and is named once by today's rules from the end of the lines it saved and their .1 (renameFrom), numbered while nothing
// names it. Only REPLAY_BYTES are read, so a restart with busy orbs never stalls the main process.
const renamedIf = (fresh, carried, dir) => (carried === fresh ? fresh : statusLib.renameFrom(carried, lastLines(path.join(dir, FILES.events), REPLAY_BYTES)));
const restored = (status, rec) => renamedIf(status, statusLib.carry(status, atomic.readJson(path.join(rec.dir, FILES.status), null), NAME_MAX), rec.dir);

// An orb's space is the one current when it opened, and stays. A new orb starts with the numbered name, colour and
// number main.js gave it.
function openTracker(state, rec) {
  if (!isObj(rec) || !str(rec.key) || !path.isAbsolute(str(rec.dir))) return null;
  if (state.trackers.has(rec.key)) return state.trackers.get(rec.key);
  const config = configOf(state);
  const status = restored(statusLib.empty({ id: str(rec.orbId), name: str(rec.boardName), owner: str(personOf(state).id), computer: str(config.computer),
    model: modelFor(state.ctx, rec.id), workspace: str(config.space) || 'personal', color: rec.color, number: rec.number }), rec);
  const t = {
    rec, status, shown: status, events: createTail(path.join(rec.dir, FILES.events), { from: 'end' }), transcript: null, tp: '',
    echoes: [], replies: [], contexts: [], word: '', since: 0, lines: {}, written: {}, seen: {}, metas: new Map(),
  };
  state.trackers.set(rec.key, t);
  state.feeds.open(t);
  return t;
}

const trackerByOrb = (state, orbId) => [...state.trackers.values()].find(t => orbId && t.rec.orbId === orbId) || null;

// ---------- reading what was written ----------
function readTail(tail, take) {
  const out = [];
  for (let i = 0; i < READS_PER_BEAT; i += 1) {
    tail.read().forEach(text => { const v = take(text); if (v) out.push(v); });
    if (!tail.more) break;
  }
  return out;
}

// Hook lines, without the lines this part wrote itself.
function readEvents(t) {
  return readTail(t.events, text => {
    const echo = t.echoes.indexOf(text);
    if (echo < 0) return asEvent(parseJson(text));
    t.echoes = t.echoes.filter((_, i) => i !== echo);
    return null;
  });
}

// The session's transcript: from its start for a new conversation, from its end for one that goes on.
function followTranscript(t, ev) {
  const tp = str(ev.tp);
  if (!tp || tp === t.tp || !path.isAbsolute(tp)) return;
  t.tp = tp;
  t.transcript = createTail(tp, { from: ev.e === 'session' && FROM_START.has(ev.source) ? 0 : 'end' });
}

// The main agent's text in an assistant record, with when it was written.
function replyOf(record) {
  if (record.type !== 'assistant' || record.isSidechain === true || !isObj(record.message)) return null;
  const content = record.message.content;
  const text = typeof content === 'string' ? content : list(content).filter(p => isObj(p) && p.type === 'text').map(p => str(p.text)).join('\n');
  const at = Date.parse(str(record.timestamp));
  return text.trim() ? { text, at: Number.isFinite(at) ? at : 0 } : null;
}

// The reply a Stop ended its turn with: the last one written in that turn, no later than the Stop.
function replyFor(t, at) {
  const fit = t.replies.filter(r => r.at >= t.status.local.turnAt && r.at <= at);
  return fit.length ? fit[fit.length - 1].text : '';
}

function writeLine(state, t, line) {
  try {
    atomic.appendLine(path.join(t.rec.dir, FILES.events), line);
    t.echoes = [...t.echoes, JSON.stringify(line)].slice(-ECHOES_KEPT);
  } catch (e) {
    report(state, `Covort could not add a line to what ${nameOf(t)} did (${why(e)}).`);
  }
}

// ---------- folding ----------
// The block the orb was given takes out of its inbox exactly the messages it showed.
function delivered(state, t, hash) {
  const hit = t.contexts.find(c => c.hash === hash);
  if (hit && hit.shown.length) state.board.update(b => boardLib.dropDelivered(b, t.rec.key, hit.shown));
}

// The agents of a workflow run the status has known, by run id: their files never start them again.
function withSeen(seen, runId, ids) {
  const had = Object.hasOwn(seen, runId) ? seen[runId] : [];
  const more = [...new Set(ids)].filter(id => id && !had.includes(id));
  return more.length ? { ...seen, [runId]: [...had, ...more] } : seen;
}

function foldOne(state, t, ev) {
  t.status = statusLib.reduce(t.status, ev, REDUCE_OPTS);
  state.feeds.fold(t, ev);
  const forBoard = ev.e === 'stop' ? { ...ev, reply: replyFor(t, ev.t) } : ev;
  state.board.update(b => boardLib.apply(b, t.rec.key, { name: nameOf(t), task: str(t.status.local.task), color: t.status.color, number: t.status.number }, forBoard));
  if (RESOLVES.has(ev.e)) state.store.resolveFor(str(t.rec.orbId), ev);
  if (ev.e === 'prompt') {
    t.lines = {};
    spendPasses(state, t, ev.t);
  }
  if (TURN_ENDS.has(ev.e)) endTurn(state, t, ev.t);
  if ((ev.e === 'prompt' || ev.e === 'session') && ev.ctx) delivered(state, t, str(ev.ctx));
  const runId = isObj(ev.wf) ? str(ev.wf.runId) : '';
  if ((ev.e === 'substart' || ev.e === 'substop') && runId) t.seen = withSeen(t.seen, runId, [str(ev.agent)]);
}

// A derived line is written before it is folded; a Stop's list then ends the running tasks it leaves out.
function foldEvent(state, t, ev, derived) {
  if (derived) writeLine(state, t, ev);
  foldOne(state, t, ev);
  if (ev.e !== 'stop' || !Array.isArray(ev.bgTasks)) return;
  for (const end of satSources.bgListToEvents(t.status, ev.bgTasks, ev.t)) {
    writeLine(state, t, end);
    foldOne(state, t, end);
  }
}

// A run's agents the status never knew, with their meta files. The ones it knows now are marked seen first, so no meta
// file of a known agent is read here.
function newAgents(t, runId, metaOf) {
  const listed = satSources.runAgents(t.tp, runId);
  const ids = new Set(t.status.satellites.map(x => x.id));
  t.seen = withSeen(t.seen, runId, listed.filter(a => ids.has(a.agentId)).map(a => a.agentId));
  const before = satSources.seenIn(t.seen, runId);
  return listed.filter(a => !before.has(a.agentId)).map(a => { const m = metaOf(a.meta); return { ...a, meta: m.meta, at: m.at }; });
}

// The agents a workflow's folder shows and the meta files that say an agent finished. These are never written. A meta
// file is read again only when its time or size changed since the last beat.
function fileEvents(t, now) {
  if (!t.tp) return [];
  const read = new Map();
  const metaOf = file => {
    if (!read.has(file)) read.set(file, satSources.freshMeta(file, t.metas.get(file) || null));
    return read.get(file);
  };
  const known = satSources.runsOf(t.status);
  const live = new Set(known.map(r => r.runId));
  t.seen = Object.fromEntries(Object.entries(t.seen).filter(([runId]) => live.has(runId)));
  const runs = known.filter(r => r.running || now - r.endedAt < RUN_LOOK_MS).map(r => ({ runId: r.runId, agents: newAgents(t, r.runId, metaOf) }));
  const metas = satSources.agentMetas(t.status).map(m => { const r = metaOf(m.meta); return { agentId: m.agentId, meta: r.meta, at: r.at }; });
  t.metas = read;
  return satSources.reconcile(t.status, { runs, metas, seen: t.seen }, now);
}

// Hook lines first, then the transcript: a note written before a hook line is then always read with it.
function foldNew(state, t, now) {
  const lines = readEvents(t);
  lines.forEach(ev => followTranscript(t, ev));
  const records = t.transcript ? readTail(t.transcript, text => { const v = parseJson(text); return isObj(v) ? v : null; }) : [];
  t.replies = [...t.replies, ...records.map(replyOf).filter(Boolean)].slice(-KEPT);
  const fromNotes = satSources.notesToEvents(records.map(taskNotes.parse).filter(Boolean), now);
  const derived = new Set(fromNotes);
  satSources.mergeByTime(lines, fromNotes).forEach(ev => foldEvent(state, t, ev, derived.has(ev)));
  fileEvents(t, now).forEach(ev => foldOne(state, t, ev));
  takeHeld(state, t);
}

// ---------- what the orb publishes ----------
// evt:status is measured as the sender measures it (lib/doors.js), and cut down one step at a time until it fits: the
// finished satellites without their files, done and transcript, then only the last 40 of them, then none, then the newest
// 40 running ones, then those without their files, done and transcript. The counts in sats stay those of every one.
const slim = x => Object.fromEntries(Object.entries(x).filter(([k]) => !SLIM.includes(k)));
const lastFinished = sats => new Set(sats.filter(x => !isRunning(x)).slice(-SATS_IN_EVENT));
const TRIMS = Object.freeze([
  sats => sats.map(x => (isRunning(x) ? x : slim(x))),
  sats => { const kept = lastFinished(sats); return sats.filter(x => isRunning(x) || kept.has(x)).map(x => (isRunning(x) ? x : slim(x))); },
  sats => sats.filter(isRunning),
  sats => sats.filter(isRunning).slice(-SATS_IN_EVENT),
  sats => sats.filter(isRunning).slice(-SATS_IN_EVENT).map(slim),
]);

const fitsEvent = v => { const size = doors.sizeOf(v); return size !== null && size <= EVENT_MAX; };

function trimmed(open) {
  if (fitsEvent(open)) return open;
  const sats = list(open.satellites);
  for (const step of TRIMS) {
    const next = { ...open, satellites: step(sats) };
    if (fitsEvent(next)) return next;
  }
  return { ...open, satellites: [] };
}

function publish(state, t, now) {
  const eff = statusLib.effectiveState(t.status, {}, now);
  t.shown = { ...t.status, state: eff.state, waiting: eff.waiting, minutes: eff.minutes };
  const text = JSON.stringify(t.shown);
  if (text !== t.written.status) {
    try {
      atomic.writeTextAtomic(path.join(t.rec.dir, FILES.status), text);
      t.written = { ...t.written, status: text };
    } catch (e) { report(state, `Covort could not save the status of ${nameOf(t)} (${why(e)}).`); }
  }
  const open = trimmed(without(t.shown, 'local'));
  const sent = JSON.stringify(open);
  // An event the sender refused (it answers 0) goes again on the next beat.
  if (sent !== t.written.sent && state.ctx.send([t.rec, 'hub'], 'status', open) !== 0) t.written = { ...t.written, sent };
  state.feeds.publish(t);
  needLines(state, t);
}

function wordOf(t, now) {
  if (!t.status.at) return '';
  const word = WORDS[t.shown.state] || 'idle';
  if (word !== t.word) { t.word = word; t.since = now; }
  return `${word} ${t.since}`;
}

// ---------- lines in the Needs you list for an orb's waits and ends ----------
function sentence(name, rest) {
  const text = `${upperFirst(shortName(name))} ${rest}`;
  return needsLib.isFullSentence(text) ? text : `An orb ${rest}`;
}

function wanted(state, t) {
  const s = t.shown;
  const L = s.local;
  const name = nameOf(t);
  const askId = L.ask ? str(L.ask.id) : '';
  const failed = plain(s.failed || s.mainFailed, TEXT_MAX);
  const mock = str((state.board.now().orbs[t.rec.key] || {}).mock);
  return {
    question: s.waiting === 'question' && s.question ? { sig: `${L.turnAt}|${askId}|${s.question}`, text: sentence(name, 'has a question for you.'),
      detail: plain(s.question, DETAIL_MAX), options: list(s.options).map(o => plain(o, Infinity)), data: askId ? { toolId: askId } : {} } : null,
    keys: s.waiting === 'keys' ? { sig: String(L.keysAt), text: sentence(name, 'is waiting for you to press a key.') } : null,
    failed: failed ? { sig: `${L.turnAt}|${L.exitAt}|${failed}`, text: needsLib.isFullSentence(failed) ? failed : sentence(name, 'stopped with a problem.') } : null,
    finished: s.state === 'done' ? { sig: String(L.turnAt), text: sentence(name, 'is done.'), detail: plain(s.done.join(' '), DETAIL_MAX), data: mock ? { mock } : {} } : null,
  };
}

function addOrbLine(state, t, kind, want) {
  const { sig, ...line } = want;
  const r = state.store.add({ ...line, kind, orb: str(t.rec.orbId), orbName: plain(nameOf(t), 80), dedupe: `${kind}|${t.rec.orbId}` });
  if (!r.ok) { report(state, `Covort could not add a line to the Needs you list (${why(r.why)}).`); return; }
  t.lines = { ...t.lines, [kind]: { sig, id: r.line.id } };
}

// P13's account part tells of a usage limit in its own line (one it moved the orb for, or one offering another
// account), added for this orb since its turn began. The failed line would say the same thing again.
function accountTells(state, t, failed) {
  if (!failed || failed.text !== LIMIT_TEXT) return false;
  const since = t.status.local.turnAt;
  return state.store.list().some(l => l.kind === 'account' && l.orb === str(t.rec.orbId) && (l.data.limit === true || l.data.moved === true) && l.at >= since);
}

// The failed line goes, or is never added, and does not come back for this failure once the account line leaves.
function leaveToAccount(state, t, sig) {
  const had = t.lines.failed;
  if (had && had.id) state.store.act(had.id, 'dismiss');
  t.lines = { ...t.lines, failed: { sig, id: '' } };
}

// A wait's line goes once the orb no longer waits; finished and failed lines stay until acted on or the next prompt.
function needLines(state, t) {
  const want = wanted(state, t);
  if (accountTells(state, t, want.failed)) leaveToAccount(state, t, want.failed.sig);
  for (const kind of ORB_LINES) {
    const had = t.lines[kind];
    if (want[kind] && (!had || had.sig !== want[kind].sig)) addOrbLine(state, t, kind, want[kind]);
    else if (!want[kind] && had) {
      if (GONE_WITH_WAIT.has(kind)) state.store.act(had.id, 'dismiss');
      t.lines = without(t.lines, kind);
    }
  }
}

// ---------- prompts and writes the hooks held ----------
function takeHeld(state, t) {
  for (const [file, kind] of [[gates.BLOCKED_PROMPT_FILE, 'prompt'], [gates.BLOCKED_WRITE_FILE, 'write']]) {
    const full = path.join(t.rec.dir, file);
    if (!fs.existsSync(full)) continue;
    const held = atomic.readJson(full, null);
    try { fs.rmSync(full, { force: true }); } catch (e) { report(state, `Covort could not clear a held ${kind} of ${nameOf(t)} (${why(e)}).`); }
    if (isObj(held) && held.v === 1 && isObj(held.match) && str(held.match.orb)) addOverlap(state, t, held, kind);
  }
}

// A held prompt as Go ahead anyway would type it, and as its line shows it: CRLF as LF, nothing else changed.
const typedText = gates.heldWords;
const heldPart = words => `${gates.HELD_LABEL}${words}"`;

// The first sentences of say that fit in room, whole, or '' when not even the first one does.
function sentencesIn(say, room) {
  if (say.length <= room) return say;
  const ends = [...say.slice(0, room + 1).matchAll(/[.?](?= )/g)];
  return ends.length ? say.slice(0, ends[ends.length - 1].index + 1) : '';
}

// The hook's sentences, as many whole ones as fit, then part, or '' when part does not fit beside the first one.
function besideSay(say, part) {
  const shown = plain(say, Infinity);
  if (!shown) return part.length <= DETAIL_MAX ? part : '';
  const room = DETAIL_MAX - part.length - 1;
  const kept = room > 0 ? sentencesIn(shown, room) : '';
  return kept ? `${kept} ${part}` : '';
}

// A prompt the hook could not keep has the fate the hook gave it, hidden or command, or else it is too long.
const unkeptFate = fate => (fate === 'hidden' || fate === 'command' ? fate : 'long');

// What a line says for a held prompt it does not type: hidden; lost when the fingerprint a pass needs is not known; or
// the fate that gets a pass, command or long.
function unshownKey(fate, hash) {
  if (fate === 'hidden') return 'hidden';
  if (!gates.HASH.test(hash)) return 'lost';
  return fate === 'command' ? 'command' : 'long';
}

// What an overlap line shows of a held prompt, by the rule the hook's words came from (gates.heldFate): all of it,
// exactly as Go ahead anyway would type it, beside the hook's sentences; for one too long to show or one Claude Code
// would run as a command, what Go ahead anyway does for it, with the fingerprint its pass names the prompt by; or why
// it is not shown. The prompt in the held file is measured here again, so its words decide; with none kept, the hook's
// fate does (a prompt it could not keep).
function heldView(held) {
  const kept = str(held.prompt);
  const fate = kept ? gates.heldFate(held.say, kept) : unkeptFate(held.fate);
  const words = typedText(kept);
  const detail = fate === 'typable' ? besideSay(held.say, heldPart(words)) : '';
  if (detail) return { detail, data: { prompt: words }, last: 'go-ahead' };
  const hash = kept ? gates.promptHash(kept) : str(held.hash);
  const key = unshownKey(fate, hash);
  const pass = PASS_KINDS.has(key);
  const data = pass ? { prompt: '', unshown: key, hash } : { prompt: '', unshown: key === 'hidden' ? 'hidden' : 'long' };
  return { detail: besideSay(held.say, UNSHOWN_SAY[key]) || UNSHOWN_SAY[key], data, last: pass ? 'go-ahead' : 'open-orb' };
}

// Suggest types into another of the person's own orbs, so a line about a teammate's orb has no Suggest. The last button
// is Go ahead anyway, or Open orb for a held prompt Go ahead anyway can neither type nor give a pass.
const overlapButtons = (own, last) => [...(own ? ['see-orb', 'suggest'] : ['see-orb']), last];

function addOverlap(state, t, held, kind) {
  const m = held.match;
  const own = m.own === true;
  const name = upperFirst(shortName(nameOf(t))) || 'an orb';
  const view = kind === 'prompt' ? heldView(held) : { detail: plain(held.say, DETAIL_MAX), data: { prompt: '' }, last: 'go-ahead' };
  const r = state.store.add({
    kind: 'overlap', orb: str(t.rec.orbId), orbName: plain(nameOf(t), 80), detail: view.detail,
    text: kind === 'prompt' ? `A prompt for ${name} was held so two orbs do not change the same files.` : `A write by ${name} was held so two orbs do not change the same file.`,
    data: { ...view.data, other: str(m.orb), otherName: str(m.name), own, owner: str(m.owner), file: str(held.file) },
    dedupe: `overlap|${t.rec.orbId}|${m.orb}`, buttons: overlapButtons(own, view.last),
  });
  if (!r.ok) report(state, `Covort could not add a line to the Needs you list (${why(r.why)}).`);
}

// ---------- the context block and what the hooks compare ----------
function askSource(state, fn, t) {
  try { return fn({ key: t.rec.key, orb: t.shown }); } catch (e) {
    report(state, `A part could not add to the context an orb is given (${why(e)}).`);
    return null;
  }
}

// What parts add through ctx.context.addSource: {main, changed (the workspace context changed line), orbs, notes, inbox}.
function sourceFacts(state, t) {
  const all = state.ctx.context && typeof state.ctx.context.sources === 'function' ? list(state.ctx.context.sources()) : [];
  return all.reduce((acc, fn) => {
    const got = askSource(state, fn, t);
    if (!isObj(got)) return acc;
    const more = key => [...acc[key], ...list(got[key]).filter(isObj)];
    return { main: acc.main || plain(got.main, DETAIL_MAX), changed: acc.changed || plain(got.changed, DETAIL_MAX), orbs: more('orbs'), notes: more('notes'), inbox: more('inbox') };
  }, { main: '', changed: '', orbs: [], notes: [], inbox: [] });
}

const othersOf = (state, t) => [...state.trackers.values()].filter(o => o !== t && o.status.at);

// The inbox messages a block shows: as many as it has lines under 'Messages to you:', the last of those that make a
// line at all (the block shows the newest ten and cuts the oldest to fit). Each is tried alone in a block of its own.
function shownMessages(block, inbox, alone) {
  const lines = block.split('\n');
  const at = lines.indexOf(INBOX_HEAD);
  if (at < 0) return [];
  const after = lines.slice(at + 1);
  const end = after.findIndex(l => !l.startsWith('- '));
  const count = end < 0 ? after.length : end;
  const lined = inbox.filter(isObj).slice(-INBOX_SHOWN).filter(m => contextBlock.build({ ...alone, inbox: [m] }).split('\n').includes(INBOX_HEAD));
  return count > 0 ? lined.slice(-count).map(m => ({ from: m.from, text: m.text, at: m.at })) : [];
}

function writeContext(state, t, facts, now) {
  const person = personOf(state);
  const alone = { me: { id: str(person.id), name: str(person.name) }, orb: { ...t.shown, name: nameOf(t) }, now };
  const board = state.board.now();
  const inbox = [...boardLib.inboxFor(board, t.rec.key), ...facts.inbox];
  const orbs = [...othersOf(state, t).map(o => ({ ...o.shown, name: nameOf(o) })), ...facts.orbs];
  const block = contextBlock.build({ ...alone, main: facts.main, changed: facts.changed, orbs, notes: [...board.notes, ...facts.notes], inbox });
  const text = block === contextBlock.build(alone) ? '' : block;
  if (text === t.written.context) return;
  try {
    atomic.writeTextAtomic(path.join(t.rec.dir, FILES.context), text);
    t.written = { ...t.written, context: text };
    if (text) t.contexts = [...t.contexts, { hash: contextBlock.hashOf(text), shown: shownMessages(text, inbox, alone) }].slice(-KEPT);
  } catch (e) { report(state, `Covort could not write the context for ${nameOf(t)} (${why(e)}).`); }
}

// touching-others.json: this orb and the others, as the prompt and write gates in lib/hook-prewrite.js read them.
function writeOthers(state, t, facts) {
  const ownerName = str(personOf(state).name);
  const view = o => ({ id: o.shown.id, name: nameOf(o), owner: o.shown.owner, ownerName, state: o.shown.state, at: o.shown.at, step: o.shown.step,
    done: o.shown.done, touching: o.shown.touching });
  const mine = { id: t.shown.id, owner: t.shown.owner, project: t.shown.touching.project, touching: t.shown.touching };
  const body = { v: 1, mine, others: [...othersOf(state, t).map(view), ...facts.orbs] };
  const text = JSON.stringify(body);
  if (text === t.written.others) return;
  try {
    atomic.writeJsonAtomic(path.join(t.rec.dir, gates.OTHERS_FILE), { ...body, at: Date.now() });
    t.written = { ...t.written, others: text };
  } catch (e) { report(state, `Covort could not write what the other orbs touch for ${nameOf(t)} (${why(e)}).`); }
}

// ---------- the beat ----------
function beatOrb(state, rec) {
  const t = state.trackers.get(rec && rec.key) || openTracker(state, rec);
  if (!t) return '';
  t.status = followStatus(t.status, rec, list(state.ctx.cfg && state.ctx.cfg.models));   // a model switched from its chip (parts/77-model.js)
  const now = Date.now();
  try {
    foldNew(state, t, now);
    publish(state, t, now);
    const facts = sourceFacts(state, t);
    writeContext(state, t, facts, now);
    writeOthers(state, t, facts);
  } catch (e) {
    report(state, `Covort could not read what ${nameOf(t)} is doing (${why(e)}).`);
  }
  sweep(state);
  return wordOf(t, now);
}

// Opens the orb to its terminal by itself, through the shell's own flip (ctx.flipToTerminal), which sets autoOpen as it
// does for every flip: the keyboard stays where it is.
function flip(state, t) {
  if (!t || typeof state.ctx.flipToTerminal !== 'function') return '';
  state.ctx.flipToTerminal(t.rec);
  return 'opened';
}

// Claude Code ended. A code is an exit (unexpected unless 0 after its session began); no code is a stop on purpose,
// which ends what ran like a clean exit and is never a failure.
function onExit(state, rec, code) {
  const t = state.trackers.get(rec && rec.key);
  if (!t) return;
  const now = Date.now();
  foldNew(state, t, now);
  const stopped = !Number.isFinite(code);
  if (stopped && !t.status.local.sessionSeen) return;
  const line = { t: Math.max(now, t.status.at), e: 'exit', code: stopped ? 0 : code };
  writeLine(state, t, line);
  foldOne(state, t, line);
  publish(state, t, now);
  if (t.shown.state === 'failed') flip(state, t);
}

function closeTracker(state, rec) {
  const t = state.trackers.get(rec && rec.key);
  if (!t) return;
  state.trackers.delete(rec.key);
  state.board.update(b => boardLib.remove(b, rec.key));
  try { fs.rmSync(path.join(rec.dir, FILES.shells), { recursive: true, force: true }); } catch (e) {
    report(state, `Covort could not remove the shell files of ${nameOf(t)} (${why(e)}).`);
  }
  state.store.resolveFor(str(rec.orbId), { t: Date.now(), e: 'prompt' });
  state.store.list().filter(l => l.orb === rec.orbId).forEach(l => state.store.act(l.id, 'dismiss'));
}

// ---------- notices ----------
function noticeLine(sentenceText) {
  const one = plain(sentenceText, WORDS_MAX);
  const fits = one.length <= TEXT_MAX && needsLib.isFullSentence(one);
  return { kind: 'notice', text: fits ? one : NOTICE_TEXT, detail: fits ? '' : needsLib.cutText(one, DETAIL_MAX), dedupe: `notice|${hashOf(one)}` };
}

function noticeOnce(state, line) {
  const text = str(line).trim();
  if (!text || state.said.has(text)) return;
  state.said = new Set([...state.said, text]);
  state.store.add(noticeLine(text));
}

function sweep(state) {
  [...list(state.ctx.problems), ...list(state.ctx.notices)].forEach(line => noticeOnce(state, line));
}

// ---------- the Needs you list's buttons ----------
// Why Go ahead anyway does nothing for this line, or '' when it can: give the pass a line for a prompt too long to show
// or one Claude Code would run as a command offers (it types nothing), or type exactly the prompt the line shows,
// compared character for character as it is pressed. A line read back from needs.json, which nothing protects, may
// hold a prompt its detail leaves out or changes, one with characters no one can see, or a command.
function heldRefusal(line) {
  const unshown = str(line.data.unshown);
  if (PASS_KINDS.has(unshown)) {
    if (gates.HASH.test(str(line.data.hash))) return '';
    return unshown === 'command' ? HELD_COMMAND : HELD_LONG;
  }
  if (unshown === 'hidden') return HELD_HIDDEN;
  const words = typedText(line.data.prompt);
  if (gates.HIDDEN.test(words)) return HELD_HIDDEN;
  if (gates.runsAsCommand(words)) return HELD_COMMAND;
  return words && !str(line.detail).endsWith(heldPart(words)) ? HELD_UNSHOWN : '';
}

// A held prompt goes back as one paste, so no word in it acts as a key or opens a menu.
function typeBack(state, t, prompt) {
  const text = typedText(prompt);
  if (!text.trim() || gates.runsAsCommand(text) || gates.HIDDEN.test(text)) return '';
  return state.ctx.typeWhenReady(t.rec, `${PASTE_START}${text}${PASTE_END}`, { enter: true });
}

// go-ahead.json as it is on disk, what an earlier start left in it included, with only the entries the gates read.
const goAheadPath = t => path.join(t.rec.dir, gates.GO_AHEAD_FILE);
const readGoAhead = t => gates.goAheadOf(atomic.readJson(goAheadPath(t), null));

function writeGoAhead(t, g) {
  const more = { ...(g.once.length ? { once: g.once } : {}), ...(g.turn.length ? { turn: g.turn } : {}) };
  atomic.writeJsonAtomic(goAheadPath(t), { v: 1, ids: g.ids, ...more });
}

// go-ahead.json as the beat leaves it; a file that cannot be written is told once as a problem.
function keepGoAhead(state, t, g, failed) {
  try {
    writeGoAhead(t, g);
  } catch (e) {
    report(state, `${failed} (${why(e)}).`);
  }
}

// A pass is for the orb's next prompt: that prompt spends every pass given before it, the one it went through on or
// not, and the turn it starts may write past the orbs those passes named until it ends (go-ahead.json turn). A turn
// from before this prompt ends here, as a turn the person interrupts runs no Stop.
function spendPasses(state, t, at) {
  if (!fs.existsSync(goAheadPath(t))) return;
  const had = readGoAhead(t);
  const spent = had.once.filter(o => o.at <= at);
  if (!spent.length && !had.turn.some(o => o.at < at)) return;
  const passed = [...new Set(spent.map(o => o.other))].map(other => ({ other, at }));
  const turn = [...had.turn.filter(o => o.at >= at), ...passed];
  keepGoAhead(state, t, { ...had, once: had.once.filter(o => o.at > at), turn }, `Covort could not spend the pass Go ahead anyway gave ${nameOf(t)}`);
}

// The turn a pass let through ends at its Stop, a failed Stop or the exit; a line from before that turn leaves it.
function endTurn(state, t, at) {
  if (!fs.existsSync(goAheadPath(t))) return;
  const had = readGoAhead(t);
  const turn = had.turn.filter(o => o.at > at);
  if (turn.length === had.turn.length) return;
  keepGoAhead(state, t, { ...had, turn }, `Covort could not close the pass that let the last turn of ${nameOf(t)} write past another orb`);
}

// What Go ahead anyway records: the pair for good, so the orb may go on past the other one; or, for a held prompt it
// does not type (too long to show, or a command), a pass for that prompt alone, given anew when pressed again.
function goAheadAfter(had, line, other) {
  if (!PASS_KINDS.has(str(line.data.unshown))) return { ...had, ids: [...new Set([...had.ids, other])] };
  const hash = str(line.data.hash);
  const kept = had.once.filter(o => o.other !== other || o.hash !== hash);
  return { ...had, once: [...kept, { other, hash, at: Date.now() }].slice(-PASSES_KEPT) };
}

// Go ahead anyway: the pair or the pass is recorded, then a held prompt the line shows is typed back once; for a pass
// nothing is typed, and the person sends the prompt again. When go-ahead.json cannot be written, the line comes back
// as it was, to be pressed again.
function goAhead(state, line) {
  const t = trackerByOrb(state, line.orb);
  const other = str(line.data.other);
  if (!t || !other) return '';
  try {
    writeGoAhead(t, goAheadAfter(readGoAhead(t), line, other));
  } catch (e) {
    state.store.add(line);
    throw e;
  }
  const pass = PASS_KINDS.has(str(line.data.unshown));
  return !pass && str(line.data.prompt) ? typeBack(state, t, str(line.data.prompt)) : 'recorded';
}

// See his orb: an own orb comes to the front. The hidden self-check never shows a window.
function seeOrb(state, line) {
  const t = line.data.own === true ? trackerByOrb(state, str(line.data.other)) : null;
  const win = t && t.rec.win;
  if (!win || win.isDestroyed() || state.ctx.SMOKE) return '';
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return 'focused';
}

function suggest(state, line, words) {
  const t = line.data.own === true ? trackerByOrb(state, str(line.data.other)) : null;
  if (!t) return '';
  const said = plain(words, WORDS_MAX) || needsLib.suggestWords(shortName(line.orbName));
  return state.ctx.typeWhenReady(t.rec, said, {});
}

const EFFECTS = Object.freeze({
  'go-ahead': goAhead,
  'see-orb': seeOrb,
  suggest,
  answer: (state, line, words) => { const t = trackerByOrb(state, line.orb); return t ? state.ctx.typeWhenReady(t.rec, words, { enter: true }) : ''; },
  'open-orb': (state, line) => flip(state, trackerByOrb(state, line.orb)),
  'open-mock': (state, line) => { const t = trackerByOrb(state, line.orb); return t ? str(state.ctx.openMock(t.rec)) || 'asked' : ''; },
});

// Why a button cannot do what it says, or '' when it can. Its line then stays where it is. Go ahead anyway is asked
// first, so a line that offers Open orb in its place still says why it types nothing.
function refusal(state, id, button) {
  const line = state.store.list().find(l => l.id === id);
  if (!line) return '';
  const held = button === 'go-ahead' ? heldRefusal(line) : '';
  if (held || !line.buttons.includes(button)) return held;
  if (button !== 'suggest') return '';
  if (line.data.own !== true) return 'Suggest types only into your own orbs, so nothing was typed.';
  if (trackerByOrb(state, str(line.data.other))) return '';
  return `${upperFirst(shortName(line.data.otherName)) || 'That orb'} is closed, so nothing was typed into it.`;
}

// A finished line acted on (its result opened, or put away) tells its orb, whose orange glow goes out (lib/orb-look.js).
function seenFinished(state, line) {
  const t = isObj(line) && line.kind === 'finished' ? trackerByOrb(state, line.orb) : null;
  if (t) state.ctx.send(t.rec, 'seen', {});
}

function act(state, id, button, words) {
  const no = refusal(state, id, button);
  if (no) return { ok: false, why: no };
  const r = state.store.act(id, button, words);
  if (r.ok) seenFinished(state, r.line);
  if (!r.ok || !Object.hasOwn(EFFECTS, button)) return r;
  try {
    return { ...r, did: EFFECTS[button](state, r.line, r.text) };
  } catch (e) {
    report(state, `The ${button} button could not finish (${why(e)}).`);
    return { ...r, did: '' };
  }
}

// ctx.needs: lib/needs.js's store, whose act also does what the button says.
function needsApi(state) {
  const s = state.store;
  return { list: () => s.list(), add: line => s.add(line), act: (id, button, words) => act(state, id, button, words), resolveFor: (orb, ev) => s.resolveFor(orb, ev),
    on: fn => s.on(fn), get problem() { return s.problem; } };
}

/**
 * Starts the status part: it takes over ctx.board, ctx.needs and ctx.notice, listens for orb-open, orb-ready,
 * term-exit, orb-closed and quit, and gives the state each orb shows.
 * @param {object} ctx the shell context
 */
function start(ctx) {
  if (!isObj(ctx) || !path.isAbsolute(str(ctx.dataDir))) throw new Error('The status part needs the app\'s data folder.');
  const state = { ctx, trackers: new Map(), said: new Set(), timer: null, store: needsLib.createStore({ file: path.join(ctx.dataDir, FILES.needs) }) };
  state.board = boardStore(isObj(ctx.board) ? ctx.board : {}, line => report(state, line));
  ctx.board = state.board.api;
  ctx.needs = needsApi(state);
  state.feeds = feedKeeper.createFeeds(ctx, { write: (t, line) => { writeLine(state, t, line); t.status = statusLib.reduce(t.status, line, REDUCE_OPTS); }, reply: replyFor, tracker: key => state.trackers.get(key) });
  const notice = typeof ctx.notice === 'function' ? ctx.notice : null;
  ctx.notice = line => { if (notice) notice(line); noticeOnce(state, line); };
  ctx.bus.on('orb-open', rec => { openTracker(state, rec); });
  ctx.bus.on('orb-ready', rec => { beatOrb(state, rec); });
  ctx.bus.on('term-exit', (rec, code) => onExit(state, rec, code));
  ctx.bus.on('orb-closed', rec => closeTracker(state, rec));
  ctx.bus.on('quit', () => clearInterval(state.timer));
  ctx.shownState(rec => beatOrb(state, rec));
  if (state.store.problem) noticeOnce(state, state.store.problem);
  sweep(state);
  state.timer = setInterval(() => sweep(state), SWEEP_MS);
  if (typeof state.timer.unref === 'function') state.timer.unref();
}

module.exports = { start };
