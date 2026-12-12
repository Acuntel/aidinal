'use strict';
// The main orb's chat (formats.md "Main orb file" and "Main orb chat"): its messages and the queue that waits for its
// turn, kept in hub.json; the claude -p arguments that stream and what the stream says (streamArgs, streamReader,
// readStream); one turn run with the program the caller gives (runTurn); how a failed turn is read (classifyFailure);
// the old hub.json carried over (migrateOld); the brief each message starts with (briefText and its lines); and a Needs
// you line as the main orb's page shows it (lineView). On disk a message is from you, hub or phone and a queued one
// from desk or phone; outside, as the page and the phone read them, from person, main or phone.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');
const usage = require('./usage');
const copy = require('./copy');
// Characters that hide or reorder text (HIDDEN allows a tab and a line break): an Approve's box holding one shows cut.
const { HIDDEN } = require('./needs');

const VERSION = 2;
const KEEP = 60;                 // messages kept on disk
const QUEUE_MAX = 100;           // new messages that may wait for one turn
const QUEUE_KEPT = QUEUE_MAX + 1;   // and the one a usage limit or a quit put back at the head
const TEXT_MAX = 4000;
const LIMIT_DEFAULT = 50;
const LIMIT_MAX = 200;
const LINKS_MAX = 4;
const LINK_MAX = 500;
const BRIEF_CAP = 3000;
const TURN_MS = 15 * 60 * 1000;  // a turn that runs longer is stopped
const LINE_KEEP = 4 * 1024 * 1024;   // one stream line longer than this is dropped unread
const STDERR_KEEP = 64 * 1024;
const BRIEF_LINE = 240;          // one orb's line in the brief
const ASKED_MAX = 90;
const LAST_MAX = 110;
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCOUNT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SPACE = /^[a-z0-9-]{1,40}$/;
const SHOWS = Object.freeze(['everyone', 'mine']);
const WHO_DISK = Object.freeze({ person: 'you', main: 'hub', phone: 'phone' });
const WHO_SHOWN = Object.freeze({ you: 'person', hub: 'main', phone: 'phone' });
const FROM_DISK = Object.freeze({ person: 'desk', phone: 'phone' });
const FROM_SHOWN = Object.freeze({ desk: 'person', phone: 'phone' });
const SAY = Object.freeze({
  empty: 'Type a message first.',
  long: 'A message holds at most 4,000 characters.',
  full: 'The main orb already has 100 messages waiting, so wait for it to answer them.',
});
// A link to a web page, or the path of a page, picture or PDF on this computer: it becomes a button.
const LINK = /(?:[A-Za-z]:[\\/][^\s"'`<>|*?]+\.(?:html?|png|pdf))|(?:https?:\/\/[^\s"'`<>]+)/g;
const LIMIT_WORDS = /usage limit|rate[ _]limit|\b429\b|limit reached|out of extra usage/i;
const RESUME_WORDS = /no conversation found|(?:session|conversation)[^.\n]{0,40}not found|could not (?:find|resume) (?:the |this )?(?:session|conversation)/i;
const AUTH_WORDS = /not logged in|please run \/login|invalid api key|authentication_error|\b401\b|oauth token (?:has )?expired/i;
// What each button says on the main orb's page. See his orb names a teammate's orb; one of your own is that orb.
const BUTTONS = Object.freeze({
  'open-mock': 'Open mock', 'open-orb': 'Open orb', answer: 'Answer', yes: 'Yes', no: 'No', reword: 'Reword', 'see-orb': 'See his orb',
  suggest: 'Suggest', 'go-ahead': 'Go ahead anyway', 'switch-account': 'Switch account', wait: 'Wait', dismiss: 'Dismiss', approve: 'Approve', deny: 'Deny',
});
const KIND_NAMES = Object.freeze({ notice: 'Covort', account: 'Accounts', model: 'A new orb', suggestion: 'A teammate', approval: 'Approve' });
// Words an orb's model wrote: the copy rules apply as they are shown. A held prompt, a teammate's words and a job a
// line would type are shown exactly as they would be typed.
const MODEL_WORDS = new Set(['question', 'finished', 'failed']);
const WITH_WORDS = new Set(['answer', 'reword']);
// The line's own words under its name: a question and a suggestion say their detail, as the Needs you boards do, and
// a finished orb says what it did; every other kind says its sentence, with its detail in full below.
const SAYS_DETAIL = new Set(['question', 'suggestion']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const why = e => String((e && (e.code || e.message)) || e).replace(/[.\s]+$/, '');
const copyOf = v => JSON.parse(JSON.stringify(v));
const oneLine = v => str(v).replace(/\s+/g, ' ').trim();

/** Text on one line, cut at a word to at most n characters, with an ellipsis of three periods when cut. */
function clip(text, n) {
  const t = oneLine(text);
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 3);
  const at = cut.lastIndexOf(' ');
  return `${(at > n / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, '')}...`;
}

// ---------- the file ----------

/** An empty main orb file. */
const empty = () => ({ v: VERSION, session: '', account: '', pos: null, space: '', show: '', chat: [], queue: [] });

const cleanLinks = links => (Array.isArray(links) ? links : []).filter(l => typeof l === 'string' && l && l.length <= LINK_MAX).slice(0, LINKS_MAX);
function cleanMessage(m) {
  if (!isObj(m) || !Number.isInteger(m.id) || m.id < 1 || !WHO_SHOWN[m.who] || typeof m.text !== 'string') return null;
  return { id: m.id, who: m.who, text: m.text, links: cleanLinks(m.links), at: isNum(m.at) ? m.at : 0 };
}
function cleanQueued(q) {
  if (!isObj(q) || !Number.isInteger(q.id) || q.id < 1 || !FROM_SHOWN[q.from] || typeof q.text !== 'string' || !q.text.trim()) return null;
  return { id: q.id, from: q.from, text: q.text, at: isNum(q.at) ? q.at : 0 };
}
// The main orb's place: its middle, and its window's size when both sides were kept (an old place has none).
const isSide = v => isNum(v) && v > 0;
const sizeOf = p => (isSide(p.w) && isSide(p.h) ? { w: p.w, h: p.h } : {});
const cleanPos = p => (isObj(p) && isNum(p.cx) && isNum(p.cy) ? { cx: p.cx, cy: p.cy, ...sizeOf(p) } : null);

/**
 * The main orb file from the old one in the app folder, {session, feed: [{kind: 'you' | 'hub' | 'needs', text, links,
 * at}]}: the conversation and its messages come along, numbered again from 1; the old Needs lines do not.
 * @param {object} old
 * @returns {object} a version 2 main orb file
 */
function migrateOld(old) {
  if (!isObj(old)) return empty();
  const feed = (Array.isArray(old.feed) ? old.feed : []).filter(m => isObj(m) && (m.kind === 'you' || m.kind === 'hub') && typeof m.text === 'string' && m.text.trim());
  const chat = feed.slice(-KEEP).map((m, i) => ({ id: i + 1, who: m.kind, text: m.text, links: cleanLinks(m.links), at: isNum(m.at) ? m.at : 0 }));
  return { ...empty(), session: SESSION.test(str(old.session)) ? old.session : '', chat };
}

/**
 * A main orb file in its saved shape: anything not understood is left out, and an old file is carried over.
 * @param {object} raw
 * @returns {object}
 */
function normalize(raw) {
  if (!isObj(raw)) return empty();
  if (raw.v !== VERSION) return migrateOld(raw);
  const chat = (Array.isArray(raw.chat) ? raw.chat : []).map(cleanMessage).filter(Boolean).slice(-KEEP);
  const taken = new Set(chat.map(m => m.id));
  const queue = (Array.isArray(raw.queue) ? raw.queue : []).map(cleanQueued).filter(q => q && !taken.has(q.id)).slice(0, QUEUE_KEPT);
  return {
    v: VERSION, session: SESSION.test(str(raw.session)) ? raw.session : '', account: ACCOUNT.test(str(raw.account)) ? raw.account : '',
    pos: cleanPos(raw.pos), space: SPACE.test(str(raw.space)) ? raw.space : '', show: SHOWS.includes(raw.show) ? raw.show : '', chat, queue,
  };
}

// A message whose turn a stop with no warning cut (Windows ending the app first, the power going) is the last in the
// chat, with no answer after it: it waits again at the head of the queue, as a quit leaves it, so it goes at the next
// start. The main orb's own words never go to it.
function requeueCut(doc) {
  const last = doc.chat[doc.chat.length - 1];
  if (!last || last.who === 'hub' || !last.text.trim()) return doc;
  const q = { id: last.id, from: last.who === 'phone' ? 'phone' : 'desk', text: last.text, at: last.at };
  return { ...doc, chat: doc.chat.slice(0, -1), queue: [q, ...doc.queue] };
}

// The file as a start reads it; an old file's messages are history and stay as they are.
const fromDisk = raw => (isObj(raw) && raw.v === VERSION ? requeueCut(normalize(raw)) : normalize(raw));

function load(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return { doc: empty(), problem: e && e.code === 'ENOENT' ? '' : `The main orb could not read its chat (${why(e)}), so it starts with none.` };
  }
  try { return { doc: fromDisk(JSON.parse(text.replace(/^﻿/, ''))), problem: '' }; } catch {
    return { doc: empty(), problem: 'The main orb\'s chat file could not be read, so it starts with none.' };
  }
}

/**
 * Whether a message can be sent: plain text of 1 to 4,000 characters after trimming. Never throws.
 * @param {*} text
 * @returns {{ok: true, text: string} | {ok: false, error: string}}
 */
function checkText(text) {
  const t = str(text).trim();
  if (!t) return { ok: false, error: SAY.empty };
  if (t.length > TEXT_MAX) return { ok: false, error: SAY.long };
  return { ok: true, text: t };
}

// The main orb's own words follow the copy rules where they are shown, here and on the phone alike.
const shownText = m => (m.who === 'hub' ? copy.plain(m.text) : m.text);
const shown = (m, links) => ({ id: m.id, who: WHO_SHOWN[m.who], text: shownText(m), at: m.at, queued: false, ...(links ? { links: [...m.links] } : {}) });
const shownQueued = (q, links) => ({ id: q.id, who: FROM_SHOWN[q.from], text: q.text, at: q.at, queued: true, ...(links ? { links: [] } : {}) });
const limitOf = n => (Number.isInteger(n) && n >= 1 ? Math.min(LIMIT_MAX, n) : LIMIT_DEFAULT);
const nextId = doc => 1 + Math.max(0, ...doc.chat.map(m => m.id), ...doc.queue.map(q => q.id));

/**
 * The main orb's chat in one file. Every change is saved at once; a save that fails is said through onProblem and
 * the chat goes on in memory.
 * @param {{file: string, now?: Function, onProblem?: Function}} opts
 * @returns {{problem: string, list: Function, add: Function, enqueue: Function, take: Function, putBack: Function,
 *   set: Function, next: Function, queued: Function, doc: Function, meta: Function, has: Function}}
 */
function createChat({ file, now = () => Date.now(), onProblem = () => {} } = {}) {
  if (!path.isAbsolute(str(file))) throw new Error('The main orb chat needs the full path of its file.');
  const loaded = load(file);
  let doc = loaded.doc;
  const keep = next => {
    doc = next;
    try { atomic.writeJsonAtomic(file, doc); } catch (e) { onProblem(`The main orb could not save its chat (${why(e)}).`); }
  };
  const add = (who, text, extra = {}) => {
    const m = { id: nextId(doc), who: WHO_DISK[who] || 'hub', text: str(text), links: cleanLinks(extra.links), at: isNum(extra.at) ? extra.at : now() };
    keep({ ...doc, chat: [...doc.chat, m].slice(-KEEP) });
    return shown(m, true);
  };
  const enqueue = (from, text) => {
    if (doc.queue.length >= QUEUE_MAX) return null;
    const q = { id: nextId(doc), from: FROM_DISK[from] || 'desk', text: str(text), at: now() };
    keep({ ...doc, queue: [...doc.queue, q] });
    return shownQueued(q, true);
  };
  // A queued message goes to the main orb: it joins the chat with its own id, at the time it went.
  const take = id => {
    const q = doc.queue.find(x => x.id === id);
    if (!q) return null;
    const m = { id: q.id, who: q.from === 'phone' ? 'phone' : 'you', text: q.text, links: [], at: now() };
    keep({ ...doc, queue: doc.queue.filter(x => x.id !== id), chat: [...doc.chat, m].slice(-KEEP) });
    return shown(m, true);
  };
  // A message that went and got no answer (a usage limit met it, or a quit cut its turn) waits again at the head of the
  // queue with its own id, out of the chat until it goes, so it goes again after a restart too. The main orb's own
  // words are never put back.
  const putBack = id => {
    const m = doc.chat.find(x => x.id === id && x.who !== 'hub');
    if (!m) return null;
    const q = { id: m.id, from: m.who === 'phone' ? 'phone' : 'desk', text: m.text, at: m.at };
    keep({ ...doc, chat: doc.chat.filter(x => x.id !== id), queue: [q, ...doc.queue] });
    return shownQueued(q, true);
  };
  const set = fields => {
    const f = isObj(fields) ? fields : {};
    keep(normalize({ ...doc, ...Object.fromEntries(['session', 'account', 'pos', 'space', 'show'].filter(k => k in f).map(k => [k, f[k]])) }));
    return copyOf(doc);
  };
  // Oldest first: the chat in the order the main orb took each message, then the ones still waiting; the last limit
  // of them, with links only for the main orb's own page.
  const list = (limit, opts = {}) => [...doc.chat.map(m => shown(m, opts.links)), ...doc.queue.map(q => shownQueued(q, opts.links))].slice(-limitOf(limit));
  return {
    problem: loaded.problem, list, add, enqueue, take, putBack, set,
    next: () => (doc.queue.length ? shownQueued(doc.queue[0], false) : null),
    queued: () => doc.queue.length,
    doc: () => copyOf(doc),
    // The file's own fields without its messages, for the many small reads.
    meta: () => ({ session: doc.session, account: doc.account, pos: doc.pos ? { ...doc.pos } : null, space: doc.space, show: doc.show }),
    has: link => doc.chat.some(m => m.links.includes(link)),
  };
}

// ---------- claude -p, streamed ----------

/**
 * The main orb's claude -p arguments with the answer streamed as JSON lines, which carry the usage limits as they
 * stand (rate_limit_event) at no extra cost. Claude Code needs --verbose for that.
 * @param {string[]} args
 * @returns {string[]}
 */
function streamArgs(args) {
  const list = Array.isArray(args) ? [...args] : [];
  const at = list.indexOf('--output-format');
  const withFormat = at >= 0 && at + 1 < list.length ? list.map((a, i) => (i === at + 1 ? 'stream-json' : a)) : [...list, '--output-format', 'stream-json'];
  return withFormat.includes('--verbose') ? withFormat : [...withFormat, '--verbose'];
}

const parseLine = line => { try { const j = JSON.parse(line); return isObj(j) ? j : null; } catch { return null; } };
const NOTHING_SEEN = Object.freeze({ results: [], session: '', windows: [], rejected: false, last: null });

// What one stream line adds to what was seen: its conversation, its usage windows and a refusal, or its result.
function foldLine(seen, j) {
  const session = SESSION.test(str(j.session_id)) ? j.session_id : seen.session;
  if (j.type === 'rate_limit_event') {
    const found = usage.parseRateEvent(j);
    const refused = isObj(j.rate_limit_info) && j.rate_limit_info.status === 'rejected';
    return { ...seen, session, windows: found.length ? found : seen.windows, rejected: seen.rejected || refused };
  }
  if (j.type === 'result') return { ...seen, session, results: [...seen.results, { text: str(j.result), isError: j.is_error === true }], last: j };
  return { ...seen, session };
}

/**
 * A reader for a stream as it comes in pieces: push(text) gives the JSON lines that piece completed, end() the last
 * one, and seen what they said so far ({results, session, windows, rejected, last}).
 * @returns {{push: (text: string) => object[], end: () => object[], seen: object}}
 */
function streamReader() {
  let buf = '';
  let seen = NOTHING_SEEN;
  const take = line => { const j = parseLine(line.trim()); if (j) seen = foldLine(seen, j); return j; };
  return {
    push(text) {
      const lines = (buf + str(text)).split(/\r?\n/);
      buf = lines.pop();
      if (buf.length > LINE_KEEP) buf = '';
      return lines.map(take).filter(Boolean);
    },
    end() { const rest = buf; buf = ''; return rest.trim() ? [take(rest)].filter(Boolean) : []; },
    get seen() { return seen; },
  };
}

/**
 * What a streamed claude -p said: each result in order, the conversation's id, the usage windows from its
 * rate_limit_event lines, and whether a limit refused it.
 * @param {string} text the output, one JSON object per line
 * @returns {{results: Array<{text: string, isError: boolean}>, session: string, windows: object[], rejected: boolean, last: object|null}}
 */
function readStream(text) {
  const reader = streamReader();
  reader.push(str(text));
  reader.end();
  return reader.seen;
}

/**
 * Runs one turn: starts spec.file with spec.args through start (child_process.spawn or a stand-in), gives it input,
 * reads its stream line by line as it comes (onLine hears each one), and settles once the program has ended, or was
 * stopped after timeoutMs. It never throws: a program that cannot start settles at once with error.
 * @param {{start: Function, spec: {file: string, args: string[], cwd: string, env: object}, input: string,
 *   timeoutMs?: number, onLine?: (line: object) => void}} o
 * @returns {{child: object|null, done: Promise<{code: number|null, seen: object, stderr: string, error: string}>}}
 */
function runTurn({ start, spec, input, timeoutMs = TURN_MS, onLine = () => {} }) {
  let child;
  try { child = start(spec.file, spec.args, { cwd: spec.cwd, env: spec.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) {
    return { child: null, done: Promise.resolve({ code: null, seen: NOTHING_SEEN, stderr: '', error: why(e) }) };
  }
  const reader = streamReader();
  let stderr = '';
  const hear = lines => lines.forEach(line => { try { onLine(line); } catch { /* a listener never stops the turn */ } });
  const done = new Promise(resolve => {
    let over = false;
    const finish = (code, error = '') => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      hear(reader.end());
      resolve({ code, seen: reader.seen, stderr, error });
    };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } finish(null, 'timeout'); }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    // Decoded as a stream, so a letter whose bytes are split between two reads of the pipe is read whole.
    [child.stdout, child.stderr].forEach(s => { if (s && typeof s.setEncoding === 'function') s.setEncoding('utf8'); });
    if (child.stdout) child.stdout.on('data', d => hear(reader.push(String(d))));
    if (child.stderr) child.stderr.on('data', d => { stderr = (stderr + String(d)).slice(-STDERR_KEEP); });
    child.on('error', e => finish(null, why(e)));
    child.on('close', code => finish(Number.isInteger(code) ? code : null));
  });
  try { child.stdin.end(str(input)); } catch { /* a program that ended at once reads nothing */ }
  return { child, done };
}

/**
 * Why a turn did not give an answer, and whether the conversation is kept: a usage limit keeps it and offers the next
 * account, a sign-in keeps it, a conversation Claude Code no longer has is started fresh, and anything else keeps it.
 * @param {object|null} json the turn's last result line
 * @param {string} text what else it said (its output and errors)
 * @returns {{kind: 'none'|'limit'|'auth'|'resume'|'other', keepSession: boolean}}
 */
function classifyFailure(json, text) {
  const j = isObj(json) ? json : null;
  if (j && j.is_error !== true && str(j.result).trim()) return { kind: 'none', keepSession: true };
  const said = `${j ? str(j.result) : ''}\n${str(text)}`;
  if (LIMIT_WORDS.test(said)) return { kind: 'limit', keepSession: true };
  if (RESUME_WORDS.test(said)) return { kind: 'resume', keepSession: false };
  if (AUTH_WORDS.test(said)) return { kind: 'auth', keepSession: true };
  return { kind: 'other', keepSession: true };
}

/**
 * The links in an answer that become buttons: web pages, and pages, pictures and PDFs that are on this computer. A
 * line that holds only links leaves the text, so the chat shows the button in its place.
 * @param {string} text
 * @param {(file: string) => boolean} exists
 * @returns {{text: string, links: string[]}}
 */
function splitLinks(text, exists) {
  const has = typeof exists === 'function' ? exists : () => false;
  const found = [];
  for (const m of str(text).matchAll(LINK)) {
    const t = m[0].replace(/[.,;:]+$/, '');
    if (!found.includes(t) && (/^https?:/.test(t) || has(t))) found.push(t);
  }
  const links = found.slice(0, LINKS_MAX);
  const only = line => { const rest = links.reduce((s, l) => s.split(l).join(''), line).replace(/[\s.,;:()<>-]/g, ''); return line.trim() && !rest; };
  const kept = str(text).split('\n').filter(line => !(links.length && only(line))).join('\n').trim();
  return { text: kept || str(text).trim(), links };
}

// ---------- the brief ----------

// A section's own lines up to its own most, then a line that says how many were left out.
function fitSection(s, room) {
  const head = `## ${s.title}\n`;
  if (head.length > room) return '';
  let text = head;
  for (let i = 0; i < s.lines.length; i++) {
    const line = `${s.lines[i]}\n`;
    const more = `- and ${s.lines.length - i} more.\n`;
    if (text.length + line.length + (i + 1 < s.lines.length ? more.length : 0) <= room) { text += line; continue; }
    return text.length + more.length <= room ? text + more : text;
  }
  return text;
}

// Words in the brief carry no < or >, so nothing an orb or a page wrote can close the <orbs> block and read as the
// person's own message after it.
const inBrief = v => oneLine(str(v).replace(/[<>]/g, ' '));

/**
 * The brief at the top of each message: sections in order, each held to its own most (max) and the whole to cap
 * characters, with "and N more" where lines were left out. No < or > is kept inside the block but its own two tags.
 * @param {Array<{title: string, lines: string[], max?: number}>} sections
 * @param {number} [cap]
 * @returns {string}
 */
function briefText(sections, cap = BRIEF_CAP) {
  const whole = isNum(cap) && cap > 0 ? cap : BRIEF_CAP;
  const open = '<orbs>\n', close = '</orbs>\n\n';
  let left = whole - open.length - close.length;
  const parts = [];
  for (const s of (Array.isArray(sections) ? sections : []).filter(isObj)) {
    const lines = (Array.isArray(s.lines) ? s.lines : []).map(inBrief).filter(Boolean);
    const title = inBrief(s.title);
    if (!title || !lines.length || left <= 0) continue;
    const text = fitSection({ title, lines }, Math.min(left, isNum(s.max) && s.max > 0 ? s.max : left));
    if (!text) continue;
    parts.push(text);
    left -= text.length;
  }
  return open + parts.join('') + close;
}

const STATE_WORDS = Object.freeze({ working: 'working', waiting: 'waiting on {owner}', done: 'finished its turn', idle: 'idle', off: 'not started' });
const COUNT_WORDS = Object.freeze([['working', 'working'], ['waiting', 'waiting on {owner}'], ['done', 'finished'], ['idle', 'idle'], ['off', 'not started']]);
const stateWords = (state, owner) => (STATE_WORDS[state] || STATE_WORDS.idle).replace('{owner}', owner);

/**
 * One orb on this computer as the brief and the list command say it: its name and model, its state, what it was
 * asked, its last result and its last mock.
 * @param {{name: string, model: string, state: string, task?: string, last?: string, mock?: string}} o
 * @param {string} owner the person's name
 * @returns {string}
 */
function orbLine(o, owner) {
  const parts = [`- ${oneLine(o.name)} (${oneLine(o.model)}): ${stateWords(o.state, owner)}.`];
  if (str(o.task)) parts.push(`Asked: "${clip(o.task, ASKED_MAX)}".`);
  if (str(o.last)) parts.push(`Last result: ${clip(o.last, LAST_MAX)}`);
  if (str(o.mock)) parts.push(`Last mock: ${o.mock}`);
  return clip(parts.join(' '), BRIEF_LINE);
}

/**
 * The owner's line: how many orbs are open on this computer and how many of each state, zeros left out.
 * @param {string} owner
 * @param {Array<{state: string}>} orbs
 * @returns {string}
 */
function countsLine(owner, orbs) {
  const list = Array.isArray(orbs) ? orbs : [];
  if (!list.length) return `${owner} has no orbs open on this computer.`;
  const counts = COUNT_WORDS.map(([state, words]) => [list.filter(o => (STATE_WORDS[o.state] ? o.state : 'idle') === state).length, words.replace('{owner}', owner)]);
  const said = counts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`);
  return `${owner} has ${list.length} orb${list.length === 1 ? '' : 's'} open on this computer: ${said.join(', ')}.`;
}

/**
 * A teammate's orbs as the brief says them, from ctx.mail.peers: what their main orb is on, then each online orb with
 * its state and step. A teammate who is offline gets one line saying so.
 * @param {object[]} peers
 * @returns {string[]}
 */
function peerLines(peers) {
  return (Array.isArray(peers) ? peers : []).filter(isObj).flatMap(p => {
    const name = oneLine(p.name) || oneLine(p.person) || 'A teammate';
    if (p.online === false) return [`- ${name} is offline.`];
    const doing = isObj(p.main) && str(p.main.doing) ? [`- ${name}'s main orb is on: ${clip(p.main.doing, ASKED_MAX)}`] : [];
    const orbs = (Array.isArray(p.orbs) ? p.orbs : []).filter(isObj).map(o => {
      const step = isObj(o.step) && isNum(o.step.n) && isNum(o.step.of) ? `, step ${o.step.n} of ${o.step.of}` : str(o.step) ? `, ${oneLine(o.step)}` : '';
      return clip(`- ${name}'s "${oneLine(o.name) || 'orb'}": ${oneLine(o.state) || 'idle'}${step}.`, BRIEF_LINE);
    });
    return [...doing, ...orbs];
  });
}

// ---------- a Needs you line on the main orb's page ----------

function lineName(line) {
  if (line.kind === 'suggestion' && str(line.from)) return `From ${line.from}`;
  return str(line.orbName) || (str(line.from) ? `From ${line.from}` : '') || KIND_NAMES[line.kind] || 'Covort';
}

function buttonLabel(button, line, me) {
  if (button === 'see-orb') return line.data.own === true || (str(line.data.owner) && line.data.owner === me) ? 'See that orb' : BUTTONS[button];
  if (button === 'open-orb' && line.kind === 'failed') return 'See what failed';
  return BUTTONS[button] || button;
}

const APPROVE_END = 'Nothing happens until you press Approve.';

// Computer use's Approve: the whole text of its shared ask (lookups.boxOf, from ctx.asks), under the sentence the line
// already says, so the computer shows the same words as the phone. '' when it has none to show.
function wholeOf(line, boxOf) {
  const id = line.kind === 'approval' && isObj(line.data.computer) ? str(line.data.computer.ask) : '';
  const box = id && typeof boxOf === 'function' ? str(boxOf(id)) : '';
  if (!box || HIDDEN.test(box)) return '';
  return [...box.split('\n').slice(1), APPROVE_END].join('\n');
}

function saysOf(kind, text, detail) {
  if (SAYS_DETAIL.has(kind) && detail) return { say: detail, more: '' };
  if (kind === 'finished' && detail) return { say: `Finished. ${detail}`, more: '' };
  return { say: text, more: detail };
}

/**
 * A Needs you line as the main orb's page shows it: its name, its full sentence (text, which the page also gives as
 * the line's title), the words it shows under the name (say) and below them in full (more), the options of a picker
 * question, and each button with its words. The line's data stays here; only what the page shows leaves. Computer
 * use's Approve shows its whole text (whole: true) when its shared ask is still there.
 * @param {object} line a line from ctx.needs.list()
 * @param {{colorOf?: (orbId: string) => string, me?: string, boxOf?: (askId: string) => string}} [lookups] colorOf gives an
 *   own orb's model colour; boxOf a shared ask's exact text
 * @returns {object}
 */
function lineView(line, lookups = {}) {
  const l = isObj(line) ? line : {};
  const data = isObj(l.data) ? l.data : {};
  const fixed = { ...l, data };
  const words = MODEL_WORDS.has(l.kind) ? copy.plain : v => v;
  const colorOf = typeof lookups.colorOf === 'function' ? lookups.colorOf : () => '';
  const buttons = (Array.isArray(l.buttons) ? l.buttons : []).map(b => ({ id: b, label: buttonLabel(b, fixed, str(lookups.me)), words: WITH_WORDS.has(b) }));
  const text = words(str(l.text)), detail = words(str(l.detail));
  const whole = wholeOf(fixed, lookups.boxOf);
  return {
    id: str(l.id), kind: str(l.kind), name: lineName(fixed), text, detail, ...saysOf(str(l.kind), text, detail), ...(whole ? { more: whole, whole: true } : {}),
    options: (Array.isArray(l.options) ? l.options : []).map(o => words(str(o))), buttons,
    color: str(l.fromColor) || colorOf(str(l.orb)) || '', from: str(l.from), unshown: Boolean(data.unshown), at: isNum(l.at) ? l.at : 0,
  };
}

module.exports = {
  createChat, checkText, normalize, migrateOld, classifyFailure, readStream, streamReader, streamArgs, runTurn, splitLinks, briefText,
  orbLine, countsLine, peerLines, lineView, clip, empty,
  KEEP, QUEUE_MAX, TEXT_MAX, LIMIT_DEFAULT, LIMIT_MAX, BRIEF_CAP, TURN_MS, SAY, BUTTONS,
};
