'use strict';
// The status part. On each orb's 300 ms beat (ctx.shownState) it reads what the orb's hooks wrote (events.jsonl), the
// task notes and replies in its session transcript, and the files its workflows and agents left, and folds them into the
// orb's status (lib/status.js). So every satellite ends by the first of its four signals: its own line, its task note,
// its absence from a later Stop list, the end of its workflow. It writes the bgend lines those notes and lists give, and
// the exit line when Claude Code ends. It is the one writer of board.json (it takes over ctx.board, so main.js's own
// writes come through it), status.json, context.txt, touching-others.json and go-ahead.json. Waits, ends, failures,
// prompts and writes the hooks held, ctx.problems and every ctx.notice become lines in the Needs you list (ctx.needs,
// lib/needs.js), and the list's buttons act here: Go ahead anyway types a held prompt back once.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atomic = require('../lib/atomic.js');
const statusLib = require('../lib/status.js');
const boardLib = require('../lib/board.js');
const { createTail } = require('../lib/tail.js');
const taskNotes = require('../lib/task-notes.js');
const satSources = require('../lib/sat-sources.js');
const touching = require('../lib/touching.js');
const contextBlock = require('../lib/context-block.js');
const needsLib = require('../lib/needs.js');
const gates = require('../lib/hook-prewrite.js');

const FILES = Object.freeze({ events: 'events.jsonl', status: 'status.json', context: 'context.txt', needs: 'needs.json', shells: 'shells' });
const SWEEP_MS = 1000;                  // problems and notices are looked at this often, even with no orb open
const READS_PER_BEAT = 4;               // a beat reads at most this many chunks of a file (lib/tail.js caps one at 1 MB)
const KEPT = 20;                        // replies and printed context blocks remembered per orb
const ECHOES_KEPT = 200;                // lines this part wrote, remembered until it reads them back
const RUN_LOOK_MS = 30 * 1000;          // a workflow's folder is looked at for this long after the workflow ended
const EVENT_MAX = 56 * 1024;            // evt:status stays under the 64 KB a page event may carry
const SATS_IN_EVENT = 40;
const PROMPT_DATA_MAX = 60 * 1024;      // a held prompt kept in a line's data, which holds at most 64 KB
const NAME_MAX = 40;
const TEXT_MAX = 140;
const DETAIL_MAX = 600;
const WORDS_MAX = 4000;
const NOTICE_TEXT = 'Aidinal has something to tell you.';
// The word main.js sends the orb's page and the hub reads: a question, keys or a failure all need the person.
const WORDS = Object.freeze({ working: 'working', question: 'waiting', keys: 'waiting', failed: 'waiting', done: 'done', idle: 'idle' });
const FROM_START = new Set(['startup', 'clear']);
const RESOLVES = new Set(['prompt', 'post', 'fail', 'denied']);
const ORB_LINES = Object.freeze(['question', 'keys', 'failed', 'finished']);
const GONE_WITH_WAIT = new Set(['question', 'keys']);
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
// Typed words keep tabs and line breaks (sent as a paste); any other control would act as a key press.
const TYPED_CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const REDUCE_OPTS = Object.freeze({ repoOf: file => touching.repoOf(file) });

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const why = e => String(e && e.message ? e.message : e).replace(/[.\s]+$/, '');
const plain = (s, n) => str(s).replace(CONTROLS, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const hashOf = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const without = (o, key) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const parseJson = text => { try { return JSON.parse(text); } catch { return null; } };
const asEvent = v => (isObj(v) && typeof v.e === 'string' && Number.isFinite(v.t) ? v : null);
const nameOf = t => str(t.status.name) || str(t.rec.boardName) || 'Orb';
const configOf = state => (isObj(state.ctx.config) ? state.ctx.config : {});
const personOf = state => (isObj(configOf(state).person) ? configOf(state).person : {});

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
    try { boardLib.save(file, board); } catch (e) { onError(`Aidinal could not save the team board (${why(e)}).`); }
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

// An orb's space is the one current when it opened, and stays.
function openTracker(state, rec) {
  if (!isObj(rec) || !str(rec.key) || !path.isAbsolute(str(rec.dir))) return null;
  if (state.trackers.has(rec.key)) return state.trackers.get(rec.key);
  const config = configOf(state);
  const status = statusLib.empty({ id: str(rec.orbId), owner: str(personOf(state).id), computer: str(config.computer), model: modelFor(state.ctx, rec.id),
    workspace: str(config.space) || 'personal' });
  const t = {
    rec, status, shown: status, events: createTail(path.join(rec.dir, FILES.events), { from: 'end' }), transcript: null, tp: '',
    echoes: [], replies: [], contexts: [], goAhead: [], word: '', since: 0, lines: {}, written: {},
  };
  state.trackers.set(rec.key, t);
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
    report(state, `Aidinal could not add a line to what ${nameOf(t)} did (${why(e)}).`);
  }
}

// ---------- folding ----------
function delivered(state, t, hash) {
  const hit = t.contexts.find(c => c.hash === hash);
  if (hit && hit.upTo) state.board.update(b => boardLib.dropDelivered(b, t.rec.key, hit.upTo));
}

function foldOne(state, t, ev) {
  t.status = statusLib.reduce(t.status, ev, REDUCE_OPTS);
  const forBoard = ev.e === 'stop' ? { ...ev, reply: replyFor(t, ev.t) } : ev;
  state.board.update(b => boardLib.apply(b, t.rec.key, { name: nameOf(t) }, forBoard));
  if (RESOLVES.has(ev.e)) state.store.resolveFor(str(t.rec.orbId), ev);
  if (ev.e === 'prompt') t.lines = {};
  if ((ev.e === 'prompt' || ev.e === 'session') && ev.ctx) delivered(state, t, str(ev.ctx));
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

// The agents a workflow's folder shows and the meta files that say an agent finished. These are never written.
function fileEvents(t, now) {
  if (!t.tp) return [];
  const runs = satSources.runsOf(t.status).filter(r => r.running || now - r.endedAt < RUN_LOOK_MS)
    .map(r => ({ runId: r.runId, agents: satSources.runAgents(t.tp, r.runId).map(a => ({ ...a, ...satSources.readMeta(a.meta) })) }));
  const metas = satSources.agentMetas(t.status).map(m => ({ agentId: m.agentId, ...satSources.readMeta(m.meta) }));
  return satSources.reconcile(t.status, { runs, metas }, now);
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
function trimmed(open) {
  if (JSON.stringify(open).length <= EVENT_MAX) return open;
  const sats = list(open.satellites);
  const running = sats.filter(x => x.state === 'running');
  return { ...open, satellites: [...running, ...sats.filter(x => x.state !== 'running').slice(-SATS_IN_EVENT)].slice(-SATS_IN_EVENT * 2) };
}

function publish(state, t, now) {
  const eff = statusLib.effectiveState(t.status, {}, now);
  t.shown = { ...t.status, state: eff.state, waiting: eff.waiting, minutes: eff.minutes };
  const text = JSON.stringify(t.shown);
  if (text !== t.written.status) {
    try {
      atomic.writeTextAtomic(path.join(t.rec.dir, FILES.status), text);
      t.written = { ...t.written, status: text };
    } catch (e) { report(state, `Aidinal could not save the status of ${nameOf(t)} (${why(e)}).`); }
  }
  const open = trimmed(without(t.shown, 'local'));
  const sent = JSON.stringify(open);
  if (sent !== t.written.sent) {
    t.written = { ...t.written, sent };
    state.ctx.send([t.rec, 'hub'], 'status', open);
  }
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
  const text = `${upperFirst(plain(name, NAME_MAX))} ${rest}`;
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
      detail: plain(s.question, DETAIL_MAX), options: s.options, data: askId ? { toolId: askId } : {} } : null,
    keys: s.waiting === 'keys' ? { sig: String(L.keysAt), text: sentence(name, 'is waiting for you to press a key.') } : null,
    failed: failed ? { sig: `${L.turnAt}|${L.exitAt}|${failed}`, text: needsLib.isFullSentence(failed) ? failed : sentence(name, 'stopped with a problem.') } : null,
    finished: s.state === 'done' ? { sig: String(L.turnAt), text: sentence(name, 'is done.'), detail: plain(s.done.join(' '), DETAIL_MAX), data: mock ? { mock } : {} } : null,
  };
}

function addOrbLine(state, t, kind, want) {
  const { sig, ...line } = want;
  const r = state.store.add({ ...line, kind, orb: str(t.rec.orbId), orbName: plain(nameOf(t), 80), dedupe: `${kind}|${t.rec.orbId}` });
  if (!r.ok) { report(state, `Aidinal could not add a line to the Needs you list (${why(r.why)}).`); return; }
  t.lines = { ...t.lines, [kind]: { sig, id: r.line.id } };
}

// A wait's line goes once the orb no longer waits; finished and failed lines stay until acted on or the next prompt.
function needLines(state, t) {
  const want = wanted(state, t);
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
    try { fs.rmSync(full, { force: true }); } catch (e) { report(state, `Aidinal could not clear a held ${kind} of ${nameOf(t)} (${why(e)}).`); }
    if (isObj(held) && held.v === 1 && isObj(held.match) && str(held.match.orb)) addOverlap(state, t, held, kind);
  }
}

function addOverlap(state, t, held, kind) {
  const m = held.match;
  const name = upperFirst(plain(nameOf(t), NAME_MAX)) || 'an orb';
  const words = kind === 'prompt' ? str(held.prompt) : '';
  const r = state.store.add({
    kind: 'overlap', orb: str(t.rec.orbId), orbName: plain(nameOf(t), 80), detail: plain(held.say, DETAIL_MAX),
    text: kind === 'prompt' ? `A prompt for ${name} was held so two orbs do not change the same files.` : `A write by ${name} was held so two orbs do not change the same file.`,
    data: { prompt: JSON.stringify(words).length <= PROMPT_DATA_MAX ? words : '', other: str(m.orb), otherName: str(m.name), own: m.own === true, owner: str(m.owner), file: str(held.file) },
    dedupe: `overlap|${t.rec.orbId}|${m.orb}`,
  });
  if (!r.ok) report(state, `Aidinal could not add a line to the Needs you list (${why(r.why)}).`);
}

// ---------- the context block and what the hooks compare ----------
function askSource(state, fn, t) {
  try { return fn({ key: t.rec.key, orb: t.shown }); } catch (e) {
    report(state, `A part could not add to the context an orb is given (${why(e)}).`);
    return null;
  }
}

// What parts add through ctx.context.addSource: {main, orbs, notes, inbox}, each optional.
function sourceFacts(state, t) {
  const all = state.ctx.context && typeof state.ctx.context.sources === 'function' ? list(state.ctx.context.sources()) : [];
  return all.reduce((acc, fn) => {
    const got = askSource(state, fn, t);
    if (!isObj(got)) return acc;
    const more = key => [...acc[key], ...list(got[key]).filter(isObj)];
    return { main: acc.main || plain(got.main, DETAIL_MAX), orbs: more('orbs'), notes: more('notes'), inbox: more('inbox') };
  }, { main: '', orbs: [], notes: [], inbox: [] });
}

const othersOf = (state, t) => [...state.trackers.values()].filter(o => o !== t && o.status.at);

function writeContext(state, t, facts, now) {
  const person = personOf(state);
  const me = { id: str(person.id), name: str(person.name) };
  const board = state.board.now();
  const inbox = [...boardLib.inboxFor(board, t.rec.key), ...facts.inbox];
  const orbs = [...othersOf(state, t).map(o => ({ ...o.shown, name: nameOf(o) })), ...facts.orbs];
  const block = contextBlock.build({ me, orb: { ...t.shown, name: nameOf(t) }, main: facts.main, orbs, notes: [...board.notes, ...facts.notes], inbox, now });
  const text = block === contextBlock.build({ me, orb: { ...t.shown, name: nameOf(t) }, now }) ? '' : block;
  if (text === t.written.context) return;
  try {
    atomic.writeTextAtomic(path.join(t.rec.dir, FILES.context), text);
    t.written = { ...t.written, context: text };
    const upTo = Math.max(0, ...inbox.map(m => Number(m.at) || 0));
    if (text) t.contexts = [...t.contexts, { hash: contextBlock.hashOf(text), upTo }].slice(-KEPT);
  } catch (e) { report(state, `Aidinal could not write the context for ${nameOf(t)} (${why(e)}).`); }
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
  } catch (e) { report(state, `Aidinal could not write what the other orbs touch for ${nameOf(t)} (${why(e)}).`); }
}

// ---------- the beat ----------
function beatOrb(state, rec) {
  const t = state.trackers.get(rec && rec.key) || openTracker(state, rec);
  if (!t) return '';
  const now = Date.now();
  try {
    foldNew(state, t, now);
    publish(state, t, now);
    const facts = sourceFacts(state, t);
    writeContext(state, t, facts, now);
    writeOthers(state, t, facts);
  } catch (e) {
    report(state, `Aidinal could not read what ${nameOf(t)} is doing (${why(e)}).`);
  }
  sweep(state);
  return wordOf(t, now);
}

// Opens the orb to its terminal by itself, as main.js's flipToTerminal does: the keyboard stays where it is.
function flip(t) {
  if (!t) return '';
  const rec = t.rec;
  rec.view = 'terminal';
  rec.autoOpen = rec.mode !== 'open';
  if (rec.win && !rec.win.isDestroyed()) rec.win.webContents.send('orb-open');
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
  if (t.shown.state === 'failed') flip(t);
}

function closeTracker(state, rec) {
  const t = state.trackers.get(rec && rec.key);
  if (!t) return;
  state.trackers.delete(rec.key);
  state.board.update(b => boardLib.remove(b, rec.key));
  try { fs.rmSync(path.join(rec.dir, FILES.shells), { recursive: true, force: true }); } catch (e) {
    report(state, `Aidinal could not remove the shell files of ${nameOf(t)} (${why(e)}).`);
  }
  state.store.resolveFor(str(rec.orbId), { t: Date.now(), e: 'prompt' });
  state.store.list().filter(l => l.orb === rec.orbId).forEach(l => state.store.act(l.id, 'dismiss'));
}

// ---------- notices ----------
function noticeLine(sentenceText) {
  const one = plain(sentenceText, WORDS_MAX);
  const fits = one.length <= TEXT_MAX && needsLib.isFullSentence(one);
  return { kind: 'notice', text: fits ? one : NOTICE_TEXT, detail: fits ? '' : one.slice(0, DETAIL_MAX), dedupe: `notice|${hashOf(one)}` };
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
function typeBack(state, t, prompt) {
  const text = prompt.replace(/\r\n?/g, '\n').replace(TYPED_CONTROLS, '');
  if (!text.trim()) return '';
  return state.ctx.typeWhenReady(t.rec, text.includes('\n') ? `${PASTE_START}${text}${PASTE_END}` : text, { enter: true });
}

// Go ahead anyway: the orb may now go on past the other one, and a held prompt is typed back once.
function goAhead(state, line) {
  const t = trackerByOrb(state, line.orb);
  const other = str(line.data.other);
  if (!t || !other) return '';
  t.goAhead = [...new Set([...t.goAhead, other])];
  atomic.writeJsonAtomic(path.join(t.rec.dir, gates.GO_AHEAD_FILE), { v: 1, ids: t.goAhead });
  return str(line.data.prompt) ? typeBack(state, t, str(line.data.prompt)) : 'recorded';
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
  const said = plain(words, WORDS_MAX) || `Another of my orbs, ${plain(line.orbName, NAME_MAX) || 'one of yours'}, needs the same files. Tell me when they are free.`;
  return state.ctx.typeWhenReady(t.rec, said, {});
}

const EFFECTS = Object.freeze({
  'go-ahead': goAhead,
  'see-orb': seeOrb,
  suggest,
  answer: (state, line, words) => { const t = trackerByOrb(state, line.orb); return t ? state.ctx.typeWhenReady(t.rec, words, { enter: true }) : ''; },
  'open-orb': (state, line) => flip(trackerByOrb(state, line.orb)),
  'open-mock': (state, line) => { const t = trackerByOrb(state, line.orb); return t ? str(state.ctx.openMock(t.rec)) || 'asked' : ''; },
});

function act(state, id, button, words) {
  const r = state.store.act(id, button, words);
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
