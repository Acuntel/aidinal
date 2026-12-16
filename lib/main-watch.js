'use strict';
// What the main orb's Claude Code is doing, read from its own folder (its AIDINAL_ORB_DIR) as its hooks, its status line
// and Claude Code write it, the way the status part reads a sub orb: events.jsonl through lib/tail.js, folded by
// lib/status.js reduce and effectiveState; the session transcript (named by the hook lines) for each turn's answer (the
// main agent's words after its last tool, never a sub-agent's), the prompts (typed in its terminal or pasted for a
// message), task notes, which end background tasks as bgend lines written once to events.jsonl like a Stop's list does,
// and a person's Esc (no Stop hook runs for it), which ends the turn as a stopped step written the same way;
// session.json for the session; meter.json for the usage windows and tokens. It gives the state, what it waits for (a
// key, a picker, a question, a sign-in), whether it drives the screen (a computer tool's start until 2.5 s after its end,
// or the turn's stop), the session, the usage, the current task and prompt, and what is new since the last read. A
// resumed conversation's transcript is read from near its end, so its old words never come back as new. When the
// terminal ends, exit() writes the exit line. Nothing here starts a program or sends anything anywhere.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const statusLib = require('./status');
const { createTail } = require('./tail');
const taskNotes = require('./task-notes');
const satSources = require('./sat-sources');
const usageLib = require('./usage');
const livePanel = require('./live-panel');
const { TOOL_PATTERN } = require('./computer-tools');

const FILES = Object.freeze({ events: 'events.jsonl', session: 'session.json', meter: 'meter.json' });
const READS_PER_BEAT = 4;               // a read takes at most this many chunks of a file (lib/tail.js caps one at 1 MB)
const REPLIES_KEPT = 20;
const ANSWERED_KEPT = 20;
const STARTS_KEPT = 40;                 // when the latest turns began, by the hook's prompt lines
const ECHOES_KEPT = 200;                // lines this watch wrote, remembered until it reads them back
const DRIVE_LINGER_MS = 2500;
const ANSWER_WAIT_MS = 3000;            // a Stop whose words are not in the transcript yet is looked at again this long
const REPLY_SLACK_MS = 1000;
const RESUME_BACK_BYTES = 64 * 1024;    // a resumed transcript is read from this far before its end
const RESUME_SLACK_MS = 1000;
const PROMPT_MAX = 4000;
const MATCH_CHARS = 40;                 // a hook's clipped prompt and the transcript's whole one match on their start
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FROM_START = new Set(['startup', 'clear']);
const ENDS_TURN = new Set(['stop', 'stopfail', 'exit']);
const TOOL_LINES = new Set(['pre', 'post', 'fail', 'denied']);
const INTERRUPTED = /^\[Request interrupted/;
const NOT_PROMPT = /^(?:<command-(?:name|message|args)>|<local-command-|<bash-(?:input|stdout|stderr)>|<task-notification>|<user-memory-input>|\[Request interrupted)/;
const EVENTS = Object.freeze(['event', 'prompt', 'answer', 'stopfail']);
const NO_METER = Object.freeze({ stamp: '', at: 0, windows: [], tokens: null, costUsd: null, model: '' });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const parseJson = text => { try { return JSON.parse(text); } catch { return null; } };
const asEvent = v => (isObj(v) && typeof v.e === 'string' && isNum(v.t) ? v : null);
const textParts = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(p => isObj(p) && p.type === 'text').map(p => str(p.text)).join('\n') : '');
const squeeze = s => str(s).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MATCH_CHARS);
const sizeOf = file => { try { return fs.statSync(file).size; } catch { return 0; } };
const stampOf = file => { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } };

function timeOf(record) {
  const at = Date.parse(str(isObj(record.attachment) ? record.attachment.timestamp : '') || str(record.timestamp));
  return Number.isFinite(at) ? at : 0;
}

/**
 * The main agent's words in one transcript record, or null when it holds none.
 * @param {*} record one parsed line of a session transcript
 * @returns {{text: string, at: number}|null}
 */
function replyOf(record) {
  if (!isObj(record) || record.type !== 'assistant' || record.isSidechain === true || !isObj(record.message)) return null;
  const text = textParts(record.message.content);
  return text.trim() ? { text: text.trim(), at: timeOf(record) } : null;
}

// The words a person (or a message pasted for one) gave the main agent: a user record or a prompt queued while it
// worked. Tool results, slash commands and their output, notes, sub-agents' prompts and summaries are not prompts.
function promptText(record) {
  if (record.type === 'user' && isObj(record.message)) {
    const c = record.message.content;
    return Array.isArray(c) && c.some(p => isObj(p) && p.type === 'tool_result') ? '' : textParts(c);
  }
  const a = record.attachment;
  const queued = record.type === 'attachment' && isObj(a) && a.type === 'queued_command' && (str(a.commandMode) || 'prompt') === 'prompt';
  return queued ? textParts(a.prompt) : '';
}

/**
 * A prompt in one transcript record, or null when the record is not one.
 * @param {*} record
 * @returns {{text: string, at: number}|null}
 */
function promptOf(record) {
  if (!isObj(record) || record.isSidechain === true || record.isMeta === true || record.isCompactSummary === true) return null;
  const text = promptText(record).trim();
  return text && !NOT_PROMPT.test(text) ? { text: text.slice(0, PROMPT_MAX), at: timeOf(record) } : null;
}

/**
 * The line a person's Esc stands for: Claude Code runs no Stop hook when it is interrupted, so the main agent's
 * "[Request interrupted" record ends its turn as a stopped step (a fail with intr, as the hook writes one for a tool).
 * @param {*} record one parsed line of a session transcript
 * @returns {{t: number, e: 'fail', id: string, intr: true}|null}
 */
function interruptOf(record) {
  if (!isObj(record) || record.type !== 'user' || record.isSidechain === true || !isObj(record.message)) return null;
  const c = record.message.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter(p => isObj(p) && p.type === 'text').map(p => str(p.text)) : [];
  const at = timeOf(record);
  return at && parts.some(p => INTERRUPTED.test(p.trim())) ? { t: at, e: 'fail', id: `intr${at}`, intr: true } : null;
}

// Driving the screen after one line: a computer tool's start drives, its end lingers 2.5 s, the turn's end stops it.
function driveAfter(d, ev, patterns) {
  const says = livePanel.isDriving(ev, patterns);
  if (says === null) return d;
  const id = str(ev.id) || '*';
  if (says === true) return { ids: [...d.ids.filter(x => x !== id), id], until: 0 };
  if (ENDS_TURN.has(ev.e)) return { ids: [], until: 0 };
  const ids = d.ids.filter(x => x !== id);
  return { ids, until: ids.length ? d.until : ev.t + DRIVE_LINGER_MS };
}

function meterOf(m, stamp) {
  if (!isObj(m) || m.v !== 1 || !isNum(m.at)) return null;
  const t = isObj(m.tokens) && isNum(m.tokens.in) && isNum(m.tokens.out) ? { in: m.tokens.in, out: m.tokens.out } : null;
  return { stamp, at: m.at, windows: usageLib.parseStatusline(m.limits), tokens: t, costUsd: isNum(m.costUsd) ? m.costUsd : null, model: str(m.model) };
}

/**
 * The main orb's watch.
 * @param {{dir: string, clock?: {now: () => number}, patterns?: Array<string|RegExp>, write?: boolean, from?: 'start'|'end',
 *   model?: {id: string, name: string}, onProblem?: (line: string) => void}} opts dir is the main orb's folder; patterns name
 *   the tools that drive the screen (computer use by default); write: false writes no derived lines; from: 'start' reads
 *   events.jsonl from its start instead of its end
 * @returns {{read: Function, facts: Function, status: Function, exit: Function, on: Function}}
 */
function createMainWatch(opts = {}) {
  const o = isObj(opts) ? opts : {};
  if (!path.isAbsolute(str(o.dir))) throw new Error('The main orb\'s watch needs the full path of the main orb\'s folder.');
  const file = name => path.join(o.dir, FILES[name]);
  const clock = isObj(o.clock) && typeof o.clock.now === 'function' ? o.clock : { now: Date.now };
  const patterns = Array.isArray(o.patterns) ? o.patterns : [TOOL_PATTERN];
  const onProblem = typeof o.onProblem === 'function' ? o.onProblem : () => {};
  const model = isObj(o.model) ? { id: str(o.model.id), name: str(o.model.name) } : { id: '', name: '' };
  const events = createTail(file('events'), { from: o.from === 'start' ? 0 : 'end' });
  let listeners = Object.fromEntries(EVENTS.map(n => [n, []]));
  let status = statusLib.empty({ id: 'main', name: 'Main orb', model, workspace: 'personal' });
  let transcript = null, tp = '', notBefore = 0, echoes = [], replies = [], answered = [], waits = [], starts = [], said = new Set();
  let drive = { ids: [], until: 0 }, failed = null, lastPrompt = null, session = { session: '', source: '' }, meter = NO_METER, lastSig = '', toolAt = 0;

  function report(line) {
    if (said.has(line)) return;
    said = new Set([...said, line]);
    try { onProblem(line); } catch { /* the report itself never stops the watch */ }
  }
  function emit(name, ...args) {
    for (const fn of listeners[name]) {
      try { fn(...args); } catch (e) { report(`A part listening to the main orb's watch failed (${why(e)}).`); }
    }
  }
  const nowOf = v => (isNum(v) ? v : clock.now());

  function readTail(tail, take) {
    const out = [];
    for (let i = 0; i < READS_PER_BEAT; i += 1) {
      tail.read().forEach(text => { const v = take(text); if (v) out.push(v); });
      if (!tail.more) break;
    }
    return out;
  }
  // Hook lines, without the lines this watch wrote itself.
  const readEvents = () => readTail(events, text => {
    const at = echoes.indexOf(text);
    if (at < 0) return asEvent(parseJson(text));
    echoes = echoes.filter((_, i) => i !== at);
    return null;
  });
  function writeLine(line) {
    if (o.write === false) return;
    try {
      atomic.appendLine(file('events'), line);
      echoes = [...echoes, JSON.stringify(line)].slice(-ECHOES_KEPT);
    } catch (e) { report(`Covort could not add a line to what the main orb did (${why(e)}).`); }
  }

  // The session's transcript: from its start for a new conversation; from near its end for one that goes on, keeping only
  // what was written since its session began.
  function follow(ev) {
    const next = str(ev.tp);
    if (!next || next === tp || !path.isAbsolute(next)) return;
    const fresh = ev.e === 'session' && FROM_START.has(ev.source);
    tp = next;
    notBefore = fresh ? 0 : ev.t - RESUME_SLACK_MS;
    transcript = createTail(next, { from: fresh ? 0 : Math.max(0, sizeOf(next) - RESUME_BACK_BYTES) });
  }
  const readRecords = () => (transcript ? readTail(transcript, text => { const v = parseJson(text); return isObj(v) ? v : null; }) : [])
    .filter(r => timeOf(r) >= notBefore);

  // The main agent's last words in the turn a Stop ended, once only; null while there are none yet. Words written once
  // the next turn had begun (a message Claude Code held runs right after the Stop) belong to that turn, and words written
  // before the Stop win over those after it (a task note's turn, with no prompt of its own, can answer within the second).
  // Words after the turn's last tool (after) are its answer; the words it wrote before that ("Let me look.") are taken
  // only when the wait for later ones is over (last), as the transcript can reach its last words a beat after the Stop.
  function answerFor(w, last) {
    const { turnAt, t } = w;
    const next = starts.find(s => s > turnAt);
    const before = next === undefined ? t + REPLY_SLACK_MS : Math.min(next - 1, t + REPLY_SLACK_MS);
    const open = replies.filter(r => r.at >= turnAt && r.at <= before && !answered.includes(`${r.at}|${r.text}`));
    const late = open.filter(r => r.at > w.after);
    const pool = late.length || !last ? late : open;
    const inTime = pool.filter(r => r.at <= t);
    const fit = inTime.length ? inTime : pool;
    if (!fit.length) return null;
    const r = fit[fit.length - 1];
    answered = [...answered, `${r.at}|${r.text}`].slice(-ANSWERED_KEPT);
    return { text: r.text, at: r.at, turnAt };
  }
  function settleWaits(now) {
    const tried = waits.map(w => ({ w, a: answerFor(w, now > w.until) }));
    waits = tried.filter(x => !x.a && now <= x.w.until).map(x => x.w);
    return tried.filter(x => x.a).map(x => x.a);
  }

  // One line folded: the status, driving, the failure and prompt it names, and the answer a Stop ends with. A Stop's list
  // ends the background tasks it leaves out, as lines written and folded after it. Gives the lines folded and the answer.
  function foldOne(ev, now) {
    const turnAt = status.local.turnAt;
    status = statusLib.reduce(status, ev, {});
    drive = driveAfter(drive, ev, patterns);
    if (ev.e === 'prompt' || ev.e === 'session') failed = null;
    if (ev.e === 'prompt') lastPrompt = { text: str(ev.task), at: ev.t };
    if (TOOL_LINES.has(ev.e) && !str(ev.agent)) toolAt = Math.max(toolAt, ev.t);
    if (ev.e === 'stopfail') { failed = { err: str(ev.err) || 'other', at: ev.t }; emit('stopfail', { ...failed }); }
    emit('event', ev, status);
    if (ev.e !== 'stop') return { folded: [ev], answers: [] };
    const w = { turnAt, t: ev.t, after: toolAt >= turnAt ? Math.min(toolAt, ev.t) : 0, until: now + ANSWER_WAIT_MS };
    const a = answerFor(w, false);
    if (!a) waits = [...waits, w];
    const ends = satSources.bgListToEvents(status, ev.bgTasks, ev.t);
    ends.forEach(end => { writeLine(end); foldOne(end, now); });
    return { folded: [ev, ...ends], answers: a ? [a] : [] };
  }

  // A transcript prompt stands for the turn when it is the hook's prompt in whole, or newer than it.
  function heardPrompt(p) {
    if (!lastPrompt || p.at >= lastPrompt.at || squeeze(p.text).startsWith(squeeze(lastPrompt.text))) lastPrompt = { text: p.text, at: p.at };
  }

  function readFiles() {
    const s = atomic.readJson(file('session'), null);
    if (isObj(s) && s.v === 1) session = { session: SESSION.test(str(s.session)) ? s.session : '', source: str(s.source).slice(0, 20) };
    const stamp = stampOf(file('meter'));
    if (!stamp || stamp === meter.stamp) return;
    const m = meterOf(atomic.readJson(file('meter'), null), stamp);
    if (m) meter = m;
  }

  /**
   * Reads what was written since the last read and folds it.
   * @param {number} [nowArg]
   * @returns {{events: object[], prompts: Array<{text: string, at: number}>, answers: Array<{text: string, at: number, turnAt: number}>, changed: boolean}}
   */
  function read(nowArg) {
    const now = nowOf(nowArg);
    const lines = readEvents();
    lines.forEach(follow);
    starts = [...starts, ...lines.filter(ev => ev.e === 'prompt').map(ev => ev.t)].sort((a, b) => a - b).slice(-STARTS_KEPT);
    const records = readRecords();
    replies = [...replies, ...records.map(replyOf).filter(Boolean)].slice(-REPLIES_KEPT);
    const prompts = records.map(promptOf).filter(Boolean);
    const notes = [...satSources.notesToEvents(records.map(taskNotes.parse).filter(Boolean), now), ...records.map(interruptOf).filter(Boolean)];
    const derived = new Set(notes);
    const results = satSources.mergeByTime(lines, notes).map(ev => { if (derived.has(ev)) writeLine(ev); return foldOne(ev, now); });
    const folded = results.flatMap(r => r.folded);
    const answers = [...results.flatMap(r => r.answers), ...settleWaits(now)];
    prompts.forEach(heardPrompt);
    readFiles();
    [...prompts.map(p => ['prompt', p]), ...answers.map(a => ['answer', a])].sort((a, b) => a[1].at - b[1].at).forEach(([name, x]) => emit(name, { ...x }));
    const sig = JSON.stringify(facts(now));
    const changed = folded.length > 0 || prompts.length > 0 || answers.length > 0 || sig !== lastSig;
    lastSig = sig;
    return { events: folded, prompts, answers, changed };
  }

  function waitingOf(eff) {
    const L = status.local;
    if (eff.waiting === 'keys') return 'keys';
    if (eff.waiting === 'question') return L.ask && L.ask.kind === 'picker' ? 'picker' : 'question';
    return failed && failed.err === 'auth' ? 'auth' : '';
  }

  /**
   * What the main orb is doing now.
   * @param {number} [nowArg]
   * @returns {object} state, working, busy (its own turn runs and is heard from), running (its own turn is open, however
   *   long it has been quiet), waiting (''|'keys'|'picker'|'question'|'auth'), driving, session, source, usage {at,
   *   windows}, tokens, costUsd, model, prompt (the last one, while working), task, step, doing, failed ({err, at} until
   *   the next prompt or session), turnAt, endAt, exited
   */
  function facts(nowArg) {
    const now = nowOf(nowArg);
    const eff = statusLib.effectiveState(status, {}, now);
    const L = status.local;
    const working = eff.state === 'working', running = L.turn === 'running' && !L.exited;
    return {
      state: eff.state, working, busy: working && running, running, waiting: waitingOf(eff),
      driving: drive.ids.length > 0 || now < drive.until,
      session: session.session || (SESSION.test(str(L.session)) ? L.session : ''), source: session.source,
      usage: { at: meter.at, windows: meter.windows.map(w => ({ ...w })) }, tokens: meter.tokens ? { ...meter.tokens } : null, costUsd: meter.costUsd, model: meter.model,
      prompt: working && lastPrompt ? { ...lastPrompt } : null, task: L.task, step: isObj(status.step) ? { ...status.step } : null, doing: status.doing,
      failed: failed ? { ...failed } : null, turnAt: L.turnAt, endAt: L.endAt, exited: L.exited,
    };
  }

  /** The terminal ended: code null is a stop on purpose (written as 0, and nothing before any session), else its code. */
  function exit(code) {
    const now = clock.now();
    read(now);
    const stopped = !isNum(code);
    if (stopped && !status.local.sessionSeen) return;
    const line = { t: Math.max(now, status.at), e: 'exit', code: stopped ? 0 : code };
    writeLine(line);
    foldOne(line, now);
  }

  return {
    read, facts, exit,
    /** The folded status (lib/status.js), for the Plain feed. Read it; never change it. */
    status: () => status,
    /** Listens to event (ev, status), prompt, answer or stopfail; gives the function that stops listening. */
    on(name, fn) {
      if (!EVENTS.includes(name)) throw new Error(`The main orb's watch has no event called ${str(name).slice(0, 40)}.`);
      if (typeof fn !== 'function') throw new Error('A listener of the main orb\'s watch must be a function.');
      listeners = { ...listeners, [name]: [...listeners[name], fn] };
      return () => { listeners = { ...listeners, [name]: listeners[name].filter(f => f !== fn) }; };
    },
  };
}

module.exports = { createMainWatch, replyOf, promptOf, interruptOf, DRIVE_LINGER_MS, ANSWER_WAIT_MS };
