'use strict';
// The main orb's session as hub.js runs it: one long-running Claude Code in a terminal (lib/main-term.js) and what it
// is doing (lib/main-watch.js, driven by the terminal's own 300 ms beat, so nothing here polls), joined to its chat log
// (lib/hub-chat.js, hub.json), its brief and its Plain feed (lib/plain-feed.js with its main orb option). A message is
// pasted into Claude Code's prompt at once; while Claude Code works, Claude Code itself holds it. Before Claude Code is
// ready a message waits in hub.json's queue and is typed once its session starts, through a restart too. Nothing is
// typed while it waits for a key, a picker or a sign-in. Prompts typed straight into its terminal and each turn's
// answer, with its links split out, join the chat log; who sent each message and each whole answer are added to
// events.jsonl as lines of Covort's own ({e: 'who'} and {e: 'answer'}), so the feed rebuilds the same after a restart.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const hubChat = require('./hub-chat');
const feedLib = require('./plain-feed');
const suggest = require('./suggest');
const { looksSecret } = require('./redact');
const { lastLines } = require('./tail');
const { createMainTerm, CONTROL, lineFeeds } = require('./main-term');
const { createMainWatch } = require('./main-watch');

const FILES = Object.freeze({ brief: 'brief.txt', events: 'events.jsonl', lease: 'drive-lease.json' });
const REPLAY_BYTES = 256 * 1024;        // the end of events.jsonl the feed is rebuilt from, as the status part reads
const SENT_KEPT = 50;
const MATCH_CHARS = 40;                 // a hook's clipped prompt and the words typed match on their start
const WHO_TEXT_MAX = 2000;
const LINE_BYTES = 7 * 1024;            // a line Covort adds stays under the 8 KB a hook line keeps to
const TAPS_MAX = 16;
const TAP_EVENTS = Object.freeze(['data', 'started', 'exit', 'resize']);
const HOLDS_KEYS = new Set(['keys', 'picker', 'auth']);
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SENDER = Object.freeze({ person: 'you', phone: 'phone', own: '' });
const SAY = Object.freeze({
  waitKey: 'The main orb is waiting for a key in Terminal, so answer it there first.',
  waitKeyPhone: 'The main orb is waiting for a key, so answer it in its Terminal first.',
  hidden: 'The words hold a control or hidden character, so nothing was sent.',
  command: 'Words that start with an exclamation mark run as a shell command in Claude Code, so type them in its Terminal.',
  notBusy: 'The main orb is not working on anything, so there was nothing to stop.',
  stopping: 'Stopping the main orb.',
  already: 'The main orb is already stopping.',
  closing: 'Covort is closing, so the main orb\'s Claude Code does not start now.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const refuse = error => ({ ok: false, error });
const keyOf = s => str(s).replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MATCH_CHARS);
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 3).trimEnd()}...` : s);
const tokensOf = t => (isObj(t) ? (Number(t.in) || 0) + (Number(t.out) || 0) : 0);

/**
 * Words the old claude -p main orb left waiting, said once.
 * @param {number} n
 * @returns {string}
 */
function oldQueueWords(n) {
  return n === 1 ? 'The main orb now runs in a terminal, so the message that was waiting for it was not typed. It shows under Earlier in its Plain tab.'
    : `The main orb now runs in a terminal, so the ${n} messages that were waiting for it were not typed. They show under Earlier in its Plain tab.`;
}

/**
 * The main orb's session.
 * @param {{dir: string, chat: object, spec: Function, pty?: object|Function, clock?: object, model?: object, space?: () => string,
 *   onProblem?: Function, send?: (name: string, payload: object) => void, changed?: (id?: number) => void, told?: Function,
 *   feedChanged?: Function, onLimit?: Function, onStop?: Function, onDriving?: Function, beforeSay?: Function, exists?: Function}} o
 *   dir: <userData>/main-orb; chat: lib/hub-chat.js createChat; spec: ({resume}) => Claude Code's start (lib/launch.js
 *   mainOrbTermSpec); pty: node-pty or a getter for it; the rest are what the session tells hub.js
 * @returns {object} start, say, own, stop, quit, write, resize, replay, termState, facts, current, feed, feedAt, tap,
 *   writeBrief, restart
 */
function createMainSession(o) {
  if (!isObj(o) || !path.isAbsolute(str(o.dir)) || !isObj(o.chat) || typeof o.spec !== 'function') {
    throw new Error('The main orb\'s session needs its folder, its chat and a way to start its Claude Code.');
  }
  const fn = (f, fallback = () => {}) => (typeof f === 'function' ? f : fallback);
  const tell = { problem: fn(o.onProblem), send: fn(o.send), changed: fn(o.changed), told: fn(o.told), feedChanged: fn(o.feedChanged),
    limit: fn(o.onLimit), stop: fn(o.onStop), driving: fn(o.onDriving), beforeSay: fn(o.beforeSay), space: fn(o.space, () => 'personal'), exists: fn(o.exists, () => false) };
  const { chat, dir } = o;
  const clock = isObj(o.clock) ? o.clock : { now: () => Date.now() };
  const ptyNow = () => { try { return typeof o.pty === 'function' ? o.pty() : o.pty; } catch { return null; } };
  const watch = createMainWatch({ dir, clock, model: o.model, onProblem: tell.problem });
  // Nothing is pasted and no Enter goes while Claude Code waits for a key: what it wrote is read right before each look.
  const held = () => { read(); return HOLDS_KEYS.has(watch.facts().waiting); };
  const term = createMainTerm({ dir, spec: o.spec, pty: ptyNow, clock: isObj(o.clock) ? o.clock : undefined, onProblem: tell.problem, held });
  let feed = feedLib.settle(feedLib.rebuild(lastLines(path.join(dir, FILES.events), REPLAY_BYTES), { main: true }), watch.status());
  let sent = [], stops = [], taps = 0, seq = 0;
  // stoppedTurn: the turn its one Esc went to, so a second Stop for that turn sends none (two open the rewind menu).
  let quitting = false, refused = '', turnSpace = 'personal', turnKey = '', tokensAt = 0, wasDriving = false, feedAt = 0, briefText = '', stoppedTurn = -1;

  // ---------- what was typed, and what Claude Code says it was given ----------
  const remember = item => { sent = [...sent, { ...item, line: false, heard: false }].slice(-SENT_KEPT); };
  const mark = (item, field) => { sent = sent.map(s => (s === item ? { ...s, [field]: true } : s)); };
  const matchSent = (text, field) => { const k = keyOf(text); return k ? sent.find(s => !s[field] && keyOf(s.words) === k) || null : null; };
  const queuedIds = () => new Set(chat.doc().queue.map(q => q.id));

  function writeLine(line) {
    let next = line;
    while (typeof next.text === 'string' && next.text.length > 1 && Buffer.byteLength(JSON.stringify(next)) > LINE_BYTES) next = { ...next, text: cut(next.text, Math.floor(next.text.length * 0.8)) };
    try { atomic.appendLine(path.join(dir, FILES.events), next); } catch (e) { tell.problem(`Covort could not add a line to what the main orb did (${why(e)}).`); }
  }

  // The hook's prompt line: the space the message was written in, the tokens before the turn, and who sent it when
  // that is not you (or its whole words, when the hook kept only their start or put its lines on one).
  function heardLine(ev) {
    const s = matchSent(ev.task, 'line');
    turnSpace = s ? s.space : tell.space();
    turnKey = keyOf(ev.task);
    tokensAt = tokensOf(watch.facts().tokens);
    if (!s) return;
    mark(s, 'line');
    const fuller = s.words.length > str(ev.task).length || (/\n\s*\S/.test(s.words.trim()) && !str(ev.task).includes('\n'));
    const secret = looksSecret(s.words) || looksSecret(s.words.replace(/\s+/g, ' '));
    const longer = str(ev.task) && fuller && !secret ? cut(s.words, WHO_TEXT_MAX) : '';
    if (s.from !== 'person' || longer) writeLine({ t: clock.now(), e: 'who', of: ev.t, who: SENDER[s.from], ...(longer ? { text: longer } : {}) });
  }

  function onEvent(ev, status) {
    if (ev.e === 'prompt') heardLine(ev);
    if (ev.e === 'stop') stops = [...stops, { turnAt: status.local.turnAt, t: ev.t }].slice(-SENT_KEPT);
    const next = feedLib.fold(feed, ev, status);
    if (next !== feed) { feed = next; feedAt = clock.now(); tell.feedChanged(feedAt); }
    if (ev.e === 'stop') tell.stop();
  }

  // The space a prompt was written in: its message's, else the space shown at its hook line when it is that line's
  // prompt, else personal, so words typed mid-turn are never told to a workspace they were not written in.
  function spaceOf(text) {
    const k = keyOf(text);
    const s = k ? [...sent].reverse().find(x => keyOf(x.words) === k) : null;
    if (s) return s.space;
    return k && k === turnKey ? turnSpace : 'personal';
  }

  // A prompt in the transcript that Covort did not type was typed straight into the terminal: it joins the chat.
  function onPrompt(p) {
    const s = matchSent(p.text, 'heard');
    if (s) { mark(s, 'heard'); return; }
    const m = chat.add('person', p.text, { at: p.at });
    tell.changed(m.id);
  }

  // The Stop an answer ends: its turn's first Stop after its words, as a turn with no prompt of its own (a task note
  // that follows at once) shares the turn before's start; else its turn's last, else the last.
  function stopOf(a) {
    const mine = stops.filter(s => s.turnAt === a.turnAt);
    const after = mine.find(s => s.t >= a.at) || mine[mine.length - 1] || stops[stops.length - 1];
    return after ? after.t : 0;
  }

  function onAnswer(a) {
    const split = hubChat.splitLinks(a.text, tell.exists);
    const of = stopOf(a);
    const tok = Math.max(0, tokensOf(watch.facts().tokens) - tokensAt);
    writeLine({ t: clock.now(), e: 'answer', of, text: cut(split.text, feedLib.WHOLE_MAX), links: split.links, ...(tok ? { tok } : {}) });
    const m = chat.add('main', split.text, { links: split.links, at: a.at });
    tell.changed(m.id);
  }

  function read() {
    const r = watch.read();
    const f = watch.facts();
    if (f.driving && !wasDriving) tell.driving();
    wasDriving = f.driving;
    if (r.changed) tell.told();
  }

  // ---------- the terminal's events ----------
  const keepSession = s => { if (SESSION.test(str(s)) && s !== chat.meta().session) chat.set({ session: s }); };
  function onTyped(e) {
    const s = sent.find(x => x.id === e.id);
    if (s && s.from === 'own') return;
    if (typeof e.id === 'number' && queuedIds().has(e.id)) { chat.take(e.id); tell.changed(e.id); }
  }
  // Claude Code ended: its last lines are read and the exit written; a message still waiting for its Enter waits again
  // in hub.json's queue, so it is typed at the next start.
  function onExit(e) {
    watch.exit(e.stopped ? null : e.code);
    read();
    const waiting = queuedIds();
    [...e.left].reverse().filter(l => typeof l.id === 'number' && !waiting.has(l.id)).forEach(l => { if (chat.putBack(l.id)) tell.changed(l.id); });
    if (str(e.refused)) noted(refuse(e.refused));
    tell.send('hub.term.exit', { code: e.code });
    tell.told();
  }
  // A resume Claude Code no longer had started fresh: the last message with no answer is typed again, ahead of the
  // newer ones waiting, unless a Stop settled it or it came from the old claude -p main orb (settled at the move).
  function onFresh() {
    chat.set({ session: '' });
    const msgs = chat.list(hubChat.LIMIT_MAX).filter(m => !m.queued);
    const lastMain = msgs.map(m => m.who).lastIndexOf('main');
    const m = msgs.slice(lastMain + 1).filter(x => x.who !== 'main').pop();
    if (!m || m.id <= chat.meta().settled || term.left().some(l => l.id === m.id)) return;
    remember({ id: m.id, words: m.text, from: m.who === 'phone' ? 'phone' : 'person', space: 'personal' });
    term.type(m.text, { enter: true, id: m.id, first: true });
  }
  term.on('data', d => tell.send('hub.term', { d }));
  term.on('started', e => { tell.send('hub.term.started', { startedAt: e.startedAt }); tell.told(); });
  term.on('ready', e => { keepSession(e.session); tell.told(); });
  term.on('session', e => keepSession(e.session));
  term.on('typed', onTyped);
  term.on('exit', onExit);
  term.on('fresh', onFresh);
  term.on('stuck', () => tell.told());
  term.on('beat', read);
  watch.on('event', onEvent);
  watch.on('prompt', onPrompt);
  watch.on('answer', onAnswer);
  watch.on('stopfail', f => { if (f.err === 'limit') tell.limit(f); });

  // ---------- what hub.js asks for ----------
  // A start's answer kept: refused is the sentence the last start was refused with, said once, '' once one starts.
  function noted(r) {
    if (r.ok) { refused = ''; return r; }
    if (r.error !== refused) { refused = r.error; tell.problem(r.error); }
    return r;
  }
  function start(p = {}) {
    if (quitting) return refuse(SAY.closing);
    const q = isObj(p) ? p : {};
    return noted(term.start({ cols: q.cols, rows: q.rows, resume: chat.meta().session }));
  }

  /**
   * A message for Claude Code's prompt from you or your phone: typed at once, or waiting in hub.json until it is ready;
   * refused names why when its Claude Code could not start. A slash command goes the same way and runs as if typed in
   * its terminal; a shell command (!) is typed only in the Terminal.
   */
  function say(text, from) {
    const checked = hubChat.checkText(lineFeeds(text));   // a CRLF from a box is a new line; CR, U+2028 and U+2029 are refused
    if (!checked.ok) return refuse(checked.error);
    if (CONTROL.test(checked.text)) return refuse(SAY.hidden);
    if (!suggest.isSayable(checked.text)) return refuse(SAY.command);
    const who = from === 'phone' ? 'phone' : 'person';
    if (!quitting && HOLDS_KEYS.has(watch.facts().waiting)) return refuse(who === 'phone' ? SAY.waitKeyPhone : SAY.waitKey);
    tell.beforeSay();
    const ready = term.state().ready && !quitting;
    const m = ready ? chat.add(who, checked.text) : chat.enqueue(who, checked.text);
    if (!m) return refuse(hubChat.SAY.full);
    tell.changed(m.id);
    if (quitting) return { ok: true, id: m.id, queued: true };
    remember({ id: m.id, words: checked.text, from: who, space: tell.space() });
    term.type(checked.text, { enter: true, id: m.id });
    if (!term.state().running) start();
    const out = { ok: true, id: m.id, queued: !ready };
    return refused && !term.state().running ? { ...out, refused } : out;
  }

  /** Covort's own words for Claude Code (they never join the chat), such as "Continue where you left off.". */
  function own(words) {
    seq += 1;
    const id = `own${seq}`;
    remember({ id, words, from: 'own', space: 'personal' });
    return term.type(words, { enter: true, id });
  }

  // The main orb's Approve lease ends with a Stop, so what it does on the screen next asks again.
  function endLease() {
    try { fs.rmSync(path.join(dir, FILES.lease), { force: true }); } catch (e) { tell.problem(`Covort could not end the main orb's Approve on Stop (${why(e)}).`); }
  }

  /**
   * Stop: exactly one Esc for a turn, and only while its own turn is open (two would open Claude Code's rewind menu),
   * however long it has been quiet; never while it waits for a key. What it stopped never goes in again by itself.
   */
  function stop() {
    endLease();
    const f = watch.facts();
    if (f.running && stoppedTurn === f.turnAt) return { ok: true, said: SAY.already };
    if (f.running && HOLDS_KEYS.has(f.waiting)) return { ok: false, why: SAY.waitKey };
    if (!f.running) return { ok: false, why: SAY.notBusy };
    const r = term.write('\x1b');
    if (!r.ok) return { ok: false, why: r.error };
    stoppedTurn = f.turnAt;
    chat.set({ settled: chat.lastId() });
    return { ok: true, said: SAY.stopping };
  }

  function quit() {
    quitting = true;
    term.stop();
  }

  /** The brief its hook gives Claude Code, written whole (a temp file, then a rename) when it changed. */
  function writeBrief(text) {
    if (typeof text !== 'string' || text === briefText) return false;
    try { atomic.writeTextAtomic(path.join(dir, FILES.brief), text); briefText = text; return true; } catch (e) {
      tell.problem(`Covort could not write the main orb's brief (${why(e)}).`);
      return false;
    }
  }

  /** Read-only: the terminal's replay with its size, and its data, started, exit and resize; null with no terminal here. */
  function tap() {
    const p = ptyNow();
    if (!isObj(p) || typeof p.spawn !== 'function') return null;
    return {
      replay: () => ({ ...term.replay(), grid: { ...term.state().grid } }),
      on(name, listener) {
        if (!TAP_EVENTS.includes(name) || typeof listener !== 'function') throw new Error('A tap of the main orb\'s terminal hears data, started, exit or resize, with a function.');
        if (taps >= TAPS_MAX) throw new Error(`The main orb's terminal already has ${TAPS_MAX} listeners.`);
        const shape = { data: d => d, started: e => ({ startedAt: e.startedAt }), exit: e => ({ code: e.code }), resize: g => ({ cols: g.cols, rows: g.rows }) }[name];
        const off = term.on(name, v => listener(shape(v)));
        taps += 1;
        let on = true;
        return () => { if (on) { on = false; taps -= 1; off(); } };
      },
    };
  }

  // A file the old claude -p main orb left: its waiting messages are history; this file's are typed once ready.
  function carryQueue() {
    if (!chat.meta().term) {
      const n = chat.historyFromQueue();
      chat.set({ term: true, settled: chat.lastId() });
      return n ? oldQueueWords(n) : '';
    }
    chat.doc().queue.forEach(q => { remember({ id: q.id, words: q.text, from: q.from === 'phone' ? 'phone' : 'person', space: 'personal' }); term.type(q.text, { enter: true, id: q.id }); });
    return '';
  }
  const carried = carryQueue();

  return {
    start, say, own, stop, quit, writeBrief, tap, carried,
    /** Starts its Claude Code again: on its chat, or with {fresh: true} in a new one (Restart all, when it was never saved). */
    restart: p => (quitting ? refuse(SAY.closing) : noted(term.restart({ fresh: isObj(p) && p.fresh === true }))),
    write: data => term.write(data),
    resize: (cols, rows) => term.resize(cols, rows),
    replay: () => term.replay(),
    /** The terminal as the page reads it; refused is the sentence its last start was refused with, '' once one starts. */
    termState: () => { const s = term.state(); return { running: s.running, ready: s.ready, startedAt: s.startedAt, ended: s.ended, pending: s.pending, stuck: s.stuck, refused }; },
    facts: () => watch.facts(),
    /** What it works on now, and the space shown when that message was sent; null between turns. */
    current: () => { const f = watch.facts(); return f.working && f.prompt ? { text: f.prompt.text, space: spaceOf(f.prompt.text) } : null; },
    feed: () => feedLib.view(feed, chat.list(hubChat.LIMIT_MAX, { links: true })),
    feedAt: () => feedAt,
  };
}

module.exports = { createMainSession, oldQueueWords, SAY };
