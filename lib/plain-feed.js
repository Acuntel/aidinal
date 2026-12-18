'use strict';
// The Plain face's feed: an orb's conversation as a short history, oldest first, folded from its own event lines
// (formats.md "Hook event line") with the status lib/status.js gives after each line. What you asked is one line (every
// turn starts on one, with no words when Covort typed it); each main-agent step is a dot line in a few words
// (lib/feed-words.js), a run of one kind folded into one counted line, and a turn keeps only its newest three finished
// lines while it works: the rest, and all of them once it ends, fold into one counted line ("Read 9 files · Edited 2
// files · Ran 6 commands"), a step that did not finish keeping a dot of its own that says how it ended;
// a plan is one line per turn that updates in place (n of m); a workflow or an agent is one line that updates in place
// and says how it ended there, with a dot line of its own at the end when its line has gone up the feed; a question
// shows open until it is answered; and each turn ends on its summary, which
// the status part adds as a sum line after the Stop ({t, e: 'sum', of: <the Stop's t>, text, tok}), with the time and
// tokens it took. At most 300 items are kept; rebuild() gives the same feed again from the saved lines after a restart.
// wire() is what pages draw (web/plain-feed.js): the items without the fold's own state. Pure: no files and no clock.
// The main orb's feed (empty({main: true})) also reads the lines hub.js adds: who sent each message ({e: 'who', of: the
// prompt's t, who, name, text}) and its whole answer ({e: 'answer', of: the Stop's t, text, links, tok}), which its
// turn ends on in place of a summary; its hubctl.js steps keep their own words when a turn folds; and view() gives its
// Plain tab the newest items within a size, with the chat older than them as Earlier.
const words = require('./feed-words.js');
const statusLib = require('./status.js');
const copy = require('./copy.js');
const { isOwnLine } = require('./short-reply.js');
const { clip, looksSecret, stripPaths } = require('./redact.js');

const MAX_ITEMS = 300;
const TAIL = 60;
const PHONE_ITEMS = 30;
const YOU_MAX = 300;
const ASK_MAX = 300;
const OPTION_MAX = 60;
const OPTIONS_MAX = 10;
const SUM_MAX = 400;
const NEAR = 6;                // a work line this close to the feed's end says its own end in place
const LIVE_STEPS = 3;          // a turn's newest finished lines that stay their own while it works; the rest fold
const FOLD_SEP = ' · ';
const RUNNING = 'running';
const NEW_PROCESS = Object.freeze(['startup', 'resume']);
const FAILED_TEXT = 'Claude Code stopped this turn with an error.';
const KIND_WORD = Object.freeze({ workflow: 'Workflow', agent: 'Agent' });
const END_WORD = Object.freeze({ done: 'done', failed: 'failed', stopped: 'stopped' });
const DOTS = Object.freeze(['ok', 'bad', 'run', 'stop']);
const KINDS = Object.freeze(['you', 'step', 'plan', 'bg', 'ask', 'end']);
// The main orb's feed: who sent a message ('' when Covort typed it), its whole words, and its Earlier chat.
const SENDERS = Object.freeze(['you', 'phone', 'teammate', '']);
const WHOLE_MAX = 4000;
const NAME_MAX = 40;
const LINKS_MAX = 4;
const LINK_MAX = 500;
const VIEW = Object.freeze({ items: 56 * 1024, total: 62 * 1024, earlier: 40, text: 1000 });
const MATCH_CHARS = 40;          // a chat message and the feed line that shows it match on their start
const EARLIER_WHO = Object.freeze({ main: 'main', phone: 'phone' });

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isFeed = f => isObj(f) && Array.isArray(f.items);
const isEvent = e => isObj(e) && typeof e.e === 'string' && Number.isFinite(e.t);
const isStatus = s => isObj(s) && Array.isArray(s.satellites) && isObj(s.local);
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const pick = (o, k) => (typeof k === 'string' && Object.hasOwn(o, k) ? o[k] : undefined);
const oneLine = s => str(s).replace(/\s+/g, ' ').trim();

/**
 * Words on their own lines, cut as clip (lib/redact.js) cuts one line (TB decision 2): each line's runs of spaces become
 * one space and it is trimmed, at most one blank line in a row, and a longer text ends in an ellipsis at max characters,
 * a line break counted as one.
 * @param {*} s
 * @param {number} max
 * @returns {string}
 */
function clipLines(s, max) {
  const text = str(s).replace(/\r\n?/g, '\n').split('\n').map(oneLine).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

/**
 * A feed with nothing in it; with main: true, the main orb's.
 * @param {{main?: boolean}} [opts]
 * @returns {{v: number, items: object[], turnAt: number, main?: true}}
 */
const empty = opts => ({ v: 1, items: [], turnAt: 0, ...(isObj(opts) && opts.main === true ? { main: true } : {}) });
// Words kept whole on their own lines, cut at max characters with an ellipsis of three periods.
const wholeText = (s, max) => { const t = str(s).replace(/\r\n?/g, '\n').trim(); return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t; };
const cleanLinks = v => list(v).filter(l => typeof l === 'string' && l && l.length <= LINK_MAX).slice(0, LINKS_MAX);

// ---------- items, changed only by copy ----------
const withItems = (f, items) => ({ ...f, items });
const push = (f, item) => withItems(f, [...f.items, item]);
const replace = (f, id, fn) => withItems(f, f.items.map(i => (i.id === id ? fn(i) : i)));
const uniqueId = (f, base) => (f.items.some(i => i.id === base) ? `${base}-${f.items.length}` : base);
const cap = f => (f.items.length > MAX_ITEMS ? withItems(f, f.items.slice(-MAX_ITEMS)) : f);
const lastOf = (f, k) => { for (let i = f.items.length - 1; i >= 0; i -= 1) if (f.items[i].k === k) return f.items[i]; return null; };
// A line's words: how it ended when it did not finish (lib/feed-words.js failText), else its run in the past.
const withWords = i => ({ ...i, text: i.how ? words.failText(i.step, i.how, i.n, i.names) : words.stepText(i.step, i.n, i.names), doing: words.doingText(i.step, i.n, i.names) });
const satRunning = (s, id) => Boolean(s) && s.satellites.some(x => x.id === id && x.state === RUNNING);
// A list's items changed by fn, or the same feed when fn changed none.
function mapItems(f, fn) {
  let changed = false;
  const items = f.items.map(i => { const next = fn(i); changed = changed || next !== i; return next; });
  return changed ? withItems(f, items) : f;
}

// ---------- steps ----------
const foldsInto = (last, step, f) => last && last.k === 'step' && last.key === step.key && last.turn === f.turnAt && last.dot !== 'bad' && !last.how && !last.bg
  && !last.fold && list(last.calls).length;

function startStep(f, ev, step) {
  const id = str(ev.id), last = f.items[f.items.length - 1];
  if (foldsInto(last, step, f)) {
    return replace(f, last.id, i => withWords({ ...i, calls: [...i.calls, id], run: [...i.run, id], names: [...i.names, step.name], n: i.n + 1, dot: 'run' }));
  }
  const item = withWords({ id: uniqueId(f, `s${id}`), t: ev.t, k: 'step', key: step.key, step, turn: f.turnAt, calls: [id], run: [id], names: [step.name], n: 1, dot: 'run' });
  return push(f, item);
}

const stepWith = (f, id) => f.items.find(i => i.k === 'step' && list(i.calls).includes(id)) || null;

// A call of a run that did not finish leaves the run and stands after it on a dot of its own: orange when it failed or
// was not allowed, quiet when the person stopped it; its words say which (how: fail, denied or intr).
function failStep(f, item, id, t, how) {
  const dot = how === 'intr' ? 'stop' : 'bad';
  if (item.n <= 1) return replace(f, item.id, i => withWords({ ...i, run: i.run.filter(x => x !== id), dot, how, bg: false }));
  const at = item.calls.indexOf(id);
  const kept = withWords({ ...item, calls: item.calls.filter(x => x !== id), run: item.run.filter(x => x !== id), names: item.names.filter((_, k) => k !== at), n: item.n - 1 });
  const done = { ...kept, dot: kept.run.length ? 'run' : 'ok' };
  const alone = withWords({ ...item, id: uniqueId(f, `s${id}x`), t, calls: [id], run: [], names: [item.names[at] || ''], n: 1, dot, how, bg: false });
  const where = f.items.findIndex(i => i.id === item.id);
  return withItems(f, [...f.items.slice(0, where), done, alone, ...f.items.slice(where + 1)]);
}

// How a call ended: '' when it finished well, else fail, denied, or intr (the person stopped it).
const endedHow = (ev, how) => (how === 'post' ? (ev.ok === false ? 'fail' : '') : how === 'fail' && ev.intr === true ? 'intr' : how);

// A call that ended well leaves the run, unless it goes on in the background (a shell's satellite still running): then
// its line keeps its hollow dot, marked bg, and never stands for the drop at the foot.
function endStep(f, ev, s, how) {
  const id = str(ev.id);
  if (!id || str(ev.agent)) return f;
  const known = stepWith(f, id);
  if (known && known.fold) return f;
  const step = known ? null : words.stepOf(ev);
  if (!known && !step) return f;
  const started = known ? f : startStep(f, ev, step);
  const item = stepWith(started, id), ended = endedHow(ev, how);
  if (ended) return failStep(started, item, id, ev.t, ended);
  if (satRunning(s, id)) return item.bg ? started : replace(started, item.id, i => ({ ...i, bg: true }));
  return replace(started, item.id, i => { const run = i.run.filter(x => x !== id); return { ...i, run, dot: run.length || i.dot === 'bad' ? i.dot : 'ok' }; });
}

function preStep(f, ev) {
  const id = str(ev.id), step = words.stepOf(ev);
  if (!id || !step || str(ev.agent) || ev.t < f.turnAt || stepWith(f, id)) return f;
  return startStep(f, ev, step);
}

// Calls still in the run that no running satellite holds: at a turn's end they are over, and finished well; when
// Claude Code ended or started again (how 'intr') they were stopped.
function endRuns(f, s, how = '') {
  if (!f.items.some(i => i.k === 'step' && list(i.run).length)) return f;
  return mapItems(f, i => {
    if (i.k !== 'step' || !list(i.run).length) return i;
    const run = i.run.filter(id => satRunning(s, id));
    if (run.length === i.run.length) return i;
    if (run.length || i.dot === 'bad') return { ...i, run };
    return how === 'intr' ? withWords({ ...i, run, dot: 'stop', how, bg: false }) : { ...i, run, dot: 'ok', bg: false };
  });
}

// A background call whose satellite ended leaves its run; a failed one turns the dot orange.
function syncRuns(f, s) {
  if (!f.items.some(i => i.k === 'step' && list(i.run).length)) return f;
  return mapItems(f, i => {
    if (i.k !== 'step' || !list(i.run).length) return i;
    const ended = i.run.map(id => s.satellites.find(x => x.id === id)).filter(x => x && x.state !== RUNNING);
    if (!ended.length) return i;
    const gone = new Set(ended.map(x => x.id)), run = i.run.filter(id => !gone.has(id));
    const bad = i.dot === 'bad' || ended.some(x => x.state === 'failed');
    return { ...i, run, dot: bad ? 'bad' : run.length ? 'run' : 'ok', bg: run.length ? i.bg : false };
  });
}

// ---------- a turn's finished lines, folded: "Read 9 files · Edited 2 files · Ran 6 commands" ----------
const isFolding = (i, turn) => i.k === 'step' && i.turn === turn && i.dot === 'ok' && !i.fold && !i.how && isObj(i.step) && !list(i.run).length;
// The main orb's commands are its hubctl.js calls ("Told Fable 2"), each kept in its own words.
const groupOf = (step, main) => (step.kind === 'mcp' || (main && step.kind === 'shell') ? step.key : step.kind);

function addTally(tally, i, main) {
  const g = groupOf(i.step, main), at = tally.findIndex(x => x.g === g);
  if (at < 0) return [...tally, { g, step: i.step, keys: [i.step.key], n: i.n, names: list(i.names).slice(0, MAX_ITEMS) }];
  const was = tally[at];
  const next = { ...was, keys: was.keys.includes(i.step.key) ? was.keys : [...was.keys, i.step.key], n: was.n + i.n, names: [...was.names, ...list(i.names)].slice(0, MAX_ITEMS) };
  return tally.map((x, k) => (k === at ? next : x));
}

// Commands of several kinds are counted; one kind of command, or any other step, is said as its run.
const foldText = tally => tally.map(x => (x.step.kind === 'shell' && x.keys.length > 1 ? `Ran ${x.n} commands` : words.stepText(x.step, x.n, x.names)))
  .filter(Boolean).join(FOLD_SEP);

// The turn's finished lines but its newest keep fold into one counted line where the first of them stood.
function collapse(f, keep) {
  const done = f.items.filter(i => isFolding(i, f.turnAt));
  const out = done.slice(0, Math.max(0, done.length - keep));
  if (!out.length) return f;
  const gone = new Set(out.map(i => i.id)), had = f.items.find(i => i.fold && i.turn === f.turnAt) || null;
  const tally = out.reduce((acc, i) => addTally(acc, i, f.main === true), had ? had.tally : []);
  const base = had || { id: uniqueId(f, `c${out[0].id}`), t: out[0].t, k: 'step', turn: f.turnAt, fold: true, run: [], dot: 'ok', doing: '' };
  const line = { ...base, tally, calls: [...list(base.calls), ...out.flatMap(i => i.calls)], text: foldText(tally) };
  const at = had ? had.id : out[0].id;
  return withItems(f, f.items.flatMap(i => (i.id === at ? [line] : gone.has(i.id) ? [] : [i])));
}

// A turn ends: its calls end (well, or stopped), and its finished lines fold into one.
const endTurn = (f, s, how) => collapse(endRuns(f, s, how), 0);

// ---------- the turn ----------
const closeAsks = f => (f.items.some(i => i.k === 'ask' && i.open) ? withItems(f, f.items.map(i => (i.k === 'ask' && i.open ? { ...i, open: false } : i))) : f);

// A message's words keep their line breaks (clipLines); whether Covort typed it is judged on one line, as before.
function youText(task, max = YOU_MAX) {
  const text = clipLines(task, max);
  return text && !isOwnLine(oneLine(text)) ? text : '';
}

// Every turn starts on a you line, with no words when Covort typed it, so pages can tell a turn that is open. The main
// orb's says who sent it: you, until a who line says otherwise.
function onPrompt(f, ev, s) {
  if (ev.t < f.turnAt) return f;
  const turn = { ...endTurn(closeAsks(f), s, ''), turnAt: ev.t };
  const text = youText(ev.task, f.main ? WHOLE_MAX : YOU_MAX);
  return push(turn, { id: uniqueId(turn, `y${ev.t}`), t: ev.t, k: 'you', text, ...(f.main ? { who: text ? 'you' : '' } : {}) });
}

function endItem(f, ev, dot, text) {
  const ms = f.turnAt && ev.t >= f.turnAt ? ev.t - f.turnAt : 0;
  return push(f, { id: uniqueId(f, `e${ev.t}`), t: ev.t, k: 'end', dot, text, ms, tok: 0 });
}

// The main orb's message as hub.js saw it typed: who sent it ('' for Covort's own words, which then show none) and,
// when the hook kept only its start, its whole words.
function onWho(f, ev) {
  const item = f.main && SENDERS.includes(ev.who) ? f.items.find(i => i.id === `y${num(ev.of)}` && i.k === 'you') : null;
  if (!item) return f;
  const name = ev.who === 'teammate' ? clip(oneLine(ev.name), NAME_MAX) : '';
  const text = ev.who === '' ? '' : str(ev.text).trim() ? clipLines(ev.text, WHOLE_MAX) : item.text;
  const { name: was, ...rest } = item;
  const next = { ...rest, who: ev.who, text, ...(name ? { name } : {}) };
  return next.who === item.who && next.text === item.text && name === (was || '') ? f : replace(f, item.id, () => next);
}

// The main orb's turn ends on its whole answer, line breaks kept, with its links and the tokens it took.
function onAnswer(f, ev) {
  const item = f.main ? f.items.find(i => i.id === `e${num(ev.of)}` && i.k === 'end') : null;
  const text = item ? wholeText(copy.plain(str(ev.text)), WHOLE_MAX) : '';
  if (!text) return f;
  return replace(f, item.id, i => ({ ...i, text, whole: true, links: cleanLinks(ev.links), tok: num(ev.tok) || i.tok }));
}

function onStop(f, ev, s) {
  if (ev.t < f.turnAt) return f;
  return endItem(endTurn(f, s, ''), ev, 'ok', '');
}

function onStopFail(f, ev, s) {
  if (ev.t < f.turnAt) return f;
  return endItem(endTurn(f, s, ''), ev, 'bad', words.plainWords(s && s.mainFailed) ? `${words.plainWords(s.mainFailed)}.` : FAILED_TEXT);
}

// Claude Code ended: what still ran was stopped, never finished.
function onExit(f, ev, s) {
  const ended = endTurn(f, s, 'intr');
  const failed = s && s.local.turn === 'failed' && str(s.failed);
  return failed ? endItem(ended, ev, 'bad', clip(failed, SUM_MAX)) : ended;
}

// A new Claude Code process (a start or a resume) holds nothing the old one ran.
const onSession = (f, ev, s) => (NEW_PROCESS.includes(str(ev.source)) && ev.t >= f.turnAt ? endTurn(f, s, 'intr') : f);

// The summary the status part added after a Stop goes on that Stop's end line, with the tokens the turn took.
function onSum(f, ev) {
  const id = `e${num(ev.of)}`;
  if (!f.items.some(i => i.id === id)) return f;
  const said = clip(oneLine(ev.text), SUM_MAX);
  return replace(f, id, i => ({ ...i, text: said && !looksSecret(said) ? said : i.text, tok: num(ev.tok) || i.tok }));
}

const HANDLERS = Object.freeze({
  prompt: onPrompt, pre: (f, ev) => preStep(f, ev), post: (f, ev, s) => endStep(f, ev, s, 'post'), fail: (f, ev, s) => endStep(f, ev, s, 'fail'),
  denied: (f, ev, s) => endStep(f, ev, s, 'denied'), stop: onStop, stopfail: onStopFail, exit: onExit, sum: onSum, session: onSession,
  who: onWho, answer: onAnswer,
});

// ---------- what the status says: the plan, the background work, a question ----------
// The subject of the step the plan is on (the first not done), else its last.
function planSubject(tasks) {
  const named = list(tasks).filter(t => isObj(t) && str(t.subject));
  const on = named.find(t => !t.done) || named[named.length - 1];
  return on ? on.subject : '';
}

function syncPlan(f, ev, s) {
  const step = isObj(s.step) && Number.isFinite(s.step.of) && s.step.of >= 1 ? s.step : null;
  if (!step) return f;
  const last = lastOf(f, 'plan'), subject = planSubject(s.local.plan);
  // The title's words are judged once for each subject (lib/redact.js is not cheap on every line).
  const title = last && last.subject === subject ? last.title : words.fewWords(words.plainWords(subject));
  const next = { n: Math.min(num(step.n), step.of), of: step.of, title, subject };
  const same = last && last.n === next.n && last.of === next.of && last.title === next.title;
  if (same) return f;
  if (last && last.turn === f.turnAt) return replace(f, last.id, i => ({ ...i, ...next }));
  return push(f, { id: uniqueId(f, `p${ev.t}`), t: ev.t, k: 'plan', turn: f.turnAt, ...next });
}

// Each workflow's agents: how many it has, and how many of them ended.
function childCounts(sats) {
  const out = new Map();
  for (const x of sats) {
    if (x.kind !== 'agent' || !x.parent) continue;
    const c = out.get(x.parent) || { n: 0, of: 0 };
    out.set(x.parent, { n: c.n + (x.state === RUNNING ? 0 : 1), of: c.of + 1 });
  }
  return out;
}

const isWork = x => x.kind === 'workflow' || (x.kind === 'agent' && !x.parent);
const endLine = (f, sat, label, t) => ({ id: uniqueId(f, `b${sat.id}`), t, k: 'step', calls: [], run: [], dot: sat.state === 'done' ? 'ok' : 'bad',
  text: `${KIND_WORD[sat.kind]} ${END_WORD[sat.state] || 'done'}${label ? `: ${label}` : ''}`, doing: '' });

// byId: the work lines as the feed held them before this line; each satellite's line changes only through its own call.
function syncOne(f, sat, counts, t, byId) {
  const id = `g${sat.id}`, item = byId.get(id);
  const c = sat.kind === 'workflow' ? counts.get(sat.id) || { n: 0, of: 0 } : { n: 0, of: 0 };
  const say = str(sat.say);
  // A label is judged once for each thing it was asked (lib/redact.js is not cheap on every line).
  const label = item && (item.label || item.say === say) ? item.label : words.labelOf(say);
  if (!item) return sat.state === RUNNING ? push(f, { id, t: num(sat.startedAt) || t, k: 'bg', sat: sat.id, kind: sat.kind, say, label, state: RUNNING, n: c.n, of: c.of }) : f;
  const next = { ...item, say, label, state: sat.state, n: c.n, of: c.of };
  if (['label', 'state', 'n', 'of'].every(k => next[k] === item[k])) return f;
  const changed = replace(f, id, () => next);
  // Its end is a dot line of its own only when its line has gone up the feed; near the end its line says it in place.
  const far = f.items.length - f.items.findIndex(i => i.id === id) > NEAR;
  return item.state === RUNNING && sat.state !== RUNNING && far ? push(changed, endLine(changed, sat, next.label, t)) : changed;
}

// A running line whose satellite joined another (lib/status.js keeps the old id as an alias) follows it there, or goes
// when that one has a line of its own.
function follow(f, s) {
  const ids = new Set(s.satellites.map(x => x.id)), alias = isObj(s.local.alias) ? s.local.alias : {};
  const moved = f.items.filter(i => i.k === 'bg' && i.state === RUNNING && !ids.has(i.sat) && ids.has(str(pick(alias, i.sat))));
  return moved.reduce((acc, i) => {
    const to = alias[i.sat], id = `g${to}`;
    return acc.items.some(x => x.id === id) ? withItems(acc, acc.items.filter(x => x.id !== i.id)) : replace(acc, i.id, x => ({ ...x, id, sat: to }));
  }, f);
}

// A running line whose satellite is gone from the status (Covort or Claude Code started again) was stopped, never done.
function orphans(f, s) {
  const ids = new Set(s.satellites.map(x => x.id));
  const lost = f.items.filter(i => i.k === 'bg' && i.state === RUNNING && !ids.has(i.sat));
  return lost.length ? withItems(f, f.items.map(i => (lost.includes(i) ? { ...i, state: 'stopped' } : i))) : f;
}

function syncWork(f, ev, s) {
  const followed = follow(f, s);
  const counts = childCounts(s.satellites), byId = new Map(followed.items.filter(i => i.k === 'bg').map(i => [i.id, i]));
  const work = s.satellites.filter(isWork).reduce((acc, sat) => syncOne(acc, sat, counts, ev.t, byId), followed);
  return orphans(work, s);
}

/**
 * A rebuilt feed made true to the live status an orb opened with: a turn that no longer runs ends (its running steps
 * stopped, its finished ones folded) and work the status no longer knows was stopped.
 * @param {object} feed
 * @param {object} status the orb's live status (lib/status.js)
 * @returns {object} a new feed, or the same one when nothing changed
 */
function settle(feed, status) {
  const f = isFeed(feed) ? feed : empty();
  if (!isStatus(status)) return f;
  const ended = status.local.turn === 'running' ? f : endTurn(f, status, 'intr');
  return orphans(follow(ended, status), status);
}

function syncAsk(f, ev, s) {
  const asked = s.waiting === 'question' ? clip(oneLine(s.question), ASK_MAX) : '';
  if (!asked) return closeAsks(f);
  const options = list(s.options).map(o => clip(oneLine(o), OPTION_MAX)).filter(Boolean).slice(0, OPTIONS_MAX);
  const open = f.items.find(i => i.k === 'ask' && i.open);
  if (open && open.text === asked) return JSON.stringify(open.options) === JSON.stringify(options) ? f : replace(f, open.id, i => ({ ...i, options }));
  return push(closeAsks(f), { id: uniqueId(f, `q${ev.t}`), t: ev.t, k: 'ask', text: asked, options, open: true });
}

/**
 * One event line folded into the feed, with the status as lib/status.js gives it after that line.
 * @param {object} feed what empty(), fold() or rebuild() gave
 * @param {object} ev one event line
 * @param {object} [status] the orb's status after ev
 * @returns {object} a new feed, or the same one when the line changes nothing
 */
function fold(feed, ev, status) {
  const f = isFeed(feed) ? feed : empty();
  if (!isEvent(ev)) return f;
  const s = isStatus(status) ? status : null;
  const on = pick(HANDLERS, ev.e);
  const handled = on ? on(f, ev, s) : f;
  if (!s) return cap(collapse(handled, LIVE_STEPS));
  const synced = collapse(syncAsk(syncWork(syncPlan(syncRuns(handled, s), ev, s), ev, s), ev, s), LIVE_STEPS);
  return synced === f ? f : cap(synced);
}

const parsed = raw => {
  if (typeof raw !== 'string') return isEvent(raw) ? raw : null;
  try { const v = JSON.parse(raw); return isEvent(v) ? v : null; } catch { return null; }
};

/**
 * A feed built again one saved line at a time (as an event or as the JSON text of an events.jsonl line, oldest first),
 * each folded with the status the lines give from nothing, so a long log can be read in parts. add() passes over
 * anything that is not a line; feed() gives the feed so far.
 * @param {{main?: boolean}} [opts] main: the main orb's feed
 * @returns {{add: (raw: object|string) => void, feed: () => object}}
 */
function rebuilder(opts) {
  let s = statusLib.empty({});
  let f = empty(opts);
  return {
    add(raw) {
      const ev = parsed(raw);
      if (!ev) return;
      s = statusLib.reduce(s, ev, {});
      f = fold(f, ev, s);
    },
    feed: () => f,
  };
}

/**
 * The feed again from an orb's saved event lines, all at once (rebuilder() in one go).
 * @param {Array<object|string>} lines
 * @param {{main?: boolean}} [opts] main: the main orb's feed
 * @returns {object}
 */
function rebuild(lines, opts) {
  if (!Array.isArray(lines)) return empty(opts);
  const r = rebuilder(opts);
  lines.forEach(r.add);
  return r.feed();
}

/**
 * The sum line the status part adds after a Stop: the turn's summary from Claude Code's last message (else its Did
 * lines), and the tokens the turn took when known. Null when there is nothing to add.
 * @param {object} stop the Stop's event line
 * @param {unknown} reply the main agent's last message of the turn
 * @param {unknown} tokens
 * @returns {{t: number, e: 'sum', of: number, text: string, tok: number}|null}
 */
function sumLine(stop, reply, tokens) {
  if (!isEvent(stop) || stop.e !== 'stop') return null;
  const text = words.summarize(reply) || words.summarize(list(stop.did).filter(d => typeof d === 'string').join(' '));
  const tok = Math.floor(num(tokens));
  return text || tok ? { t: stop.t, e: 'sum', of: stop.t, text, tok } : null;
}

// ---------- what pages draw ----------
const WIRE = Object.freeze({
  you: i => ({ text: i.text, ...(typeof i.who === 'string' ? { who: i.who } : {}), ...(i.name ? { name: i.name } : {}) }),
  step: i => ({ dot: DOTS.includes(i.dot) ? i.dot : 'ok', text: i.dot === 'run' ? i.doing || i.text : i.text, ...(i.bg && i.dot === 'run' ? { bg: true } : {}) }),
  plan: i => ({ title: i.title, n: i.n, of: i.of }),
  bg: i => ({ kind: i.kind, label: i.label, state: i.state, n: i.n, of: i.of }),
  ask: i => ({ text: i.text, options: i.options, open: i.open }),
  end: i => ({ dot: i.dot, text: i.text, meta: words.metaOf(i.ms, i.tok), ...(i.whole ? { whole: true, links: [...i.links] } : {}) }),
});

/**
 * The feed as pages draw it (web/plain-feed.js), oldest first.
 * @param {object} feed
 * @returns {object[]}
 */
const wire = feed => (isFeed(feed) ? feed.items.map(i => ({ id: i.id, t: i.t, k: i.k, ...WIRE[i.k](i) })) : []);

/**
 * What the feed is on now: the newest step of the current turn still running in the foreground, and its words, or null.
 * @param {object} feed
 * @returns {{id: string, words: string}|null}
 */
function now(feed) {
  const items = isFeed(feed) ? feed.items : [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const x = items[i];
    if (x.k === 'end') return null;
    if (x.k === 'step' && x.dot === 'run' && !x.bg && x.turn === feed.turnAt) return { id: x.id, words: x.doing || x.text };
  }
  return null;
}

/**
 * The newest part an orb's page is sent when the feed changes (evt 'feed'), small enough for any page event: the last
 * 60 items, the running work lines older than those, and the id the part starts at.
 * @param {object} feed
 * @returns {{v: number, from: string, items: object[], live: object[]}}
 */
function tail(feed) {
  const all = wire(feed), items = all.slice(-TAIL), inTail = new Set(items.map(i => i.id));
  return { v: 1, from: items.length ? items[0].id : '', items, live: all.filter(i => i.k === 'bg' && i.state === RUNNING && !inTail.has(i.id)) };
}

/**
 * What an orb's page is sent when its feed changes: the whole feed when it fits in maxBytes of JSON, else tail().
 * @param {object} feed
 * @param {number} maxBytes
 * @returns {{v: number, from: string, items: object[], live: object[]}}
 */
function part(feed, maxBytes) {
  const all = wire(feed), whole = { v: 1, from: all.length ? all[0].id : '', items: all, live: [] };
  return Buffer.byteLength(JSON.stringify(whole)) <= maxBytes ? whole : tail(feed);
}

const bytesOf = v => Buffer.byteLength(JSON.stringify(v));

// The newest items whose JSON fits max bytes, oldest first.
function newestWithin(items, max) {
  let used = 2, at = items.length;
  while (at > 0 && used + bytesOf(items[at - 1]) + 1 <= max) { used += bytesOf(items[at - 1]) + 1; at -= 1; }
  return items.slice(at);
}

const earlierOf = m => ({ who: EARLIER_WHO[m.who] || 'you', text: wholeText(m.text, VIEW.text), links: cleanLinks(m.links) });
const keyOf = (who, text) => `${who === 'main' ? 'main' : 'you'}|${oneLine(text).toLowerCase().slice(0, MATCH_CHARS)}`;

// The chat messages older than the shown items, but for those the items show themselves (a message the chat has from
// before its prompt line, an answer from before its end line), newest of each kept out first.
function notShown(older, items) {
  const shown = new Map();
  items.filter(i => (i.k === 'you' || i.k === 'end') && str(i.text)).forEach(i => { const k = keyOf(i.k === 'end' ? 'main' : 'you', i.text); shown.set(k, (shown.get(k) || 0) + 1); });
  const kept = [];
  for (let at = older.length - 1; at >= 0; at -= 1) {
    const k = keyOf(older[at].who, older[at].text), n = shown.get(k) || 0;
    if (n) shown.set(k, n - 1); else kept.unshift(older[at]);
  }
  return kept;
}

/**
 * The main orb's Plain tab (the hub.feed door): its feed's newest wire items whose JSON fits maxBytes, newest last, and
 * its chat (lib/hub-chat.js list with links) older than the first of them as Earlier, at most 40 messages of at most
 * 1,000 characters, the oldest left out until the whole fits totalBytes. Messages still waiting to be typed, and those
 * the items show themselves, are not Earlier.
 * @param {object} feed
 * @param {Array<{who: string, text: string, links?: string[], at: number, queued?: boolean}>} chat
 * @param {{maxBytes?: number, totalBytes?: number}} [opts]
 * @returns {{v: 1, items: object[], earlier: Array<{who: 'you'|'phone'|'main', text: string, links: string[]}>}}
 */
function view(feed, chat, opts = {}) {
  const o = isObj(opts) ? opts : {};
  const items = newestWithin(wire(feed), num(o.maxBytes) || VIEW.items);
  const from = items.length ? items[0].t : Infinity;
  const before = list(chat).filter(m => isObj(m) && str(m.text).trim() && m.queued !== true && num(m.at) < from);
  const older = notShown(before, items).slice(-VIEW.earlier).map(earlierOf);
  const total = num(o.totalBytes) || VIEW.total;
  let earlier = older;
  while (earlier.length && bytesOf({ v: 1, items, earlier }) > total) earlier = earlier.slice(1);
  return { v: 1, items, earlier };
}

// Words for the phone: no secret-looking text, and every absolute path cut to its last part. A "you" line keeps its
// line breaks (lines), and is judged on one line as well, so a break never lets through what one line would hide.
function phoneSay(s, n, lines = false) {
  const raw = str(s);
  if (!raw || looksSecret(raw)) return '';
  const text = clip(stripPaths(raw), n);
  if (looksSecret(text)) return '';
  const kept = lines ? clipLines(stripPaths(raw), n) : text;
  return looksSecret(kept) ? '' : kept;
}

/**
 * The newest wire items of your own orb as your phone may show them.
 * @param {object[]} items wire items
 * @param {number} [n]
 * @returns {object[]}
 */
function phoneItems(items, n = PHONE_ITEMS) {
  return list(items).filter(i => isObj(i) && KINDS.includes(i.k) && str(i.id)).slice(-Math.max(1, Math.floor(num(n)) || PHONE_ITEMS)).map(i => ({
    ...i, ...(typeof i.text === 'string' ? { text: i.k === 'you' ? phoneSay(i.text, YOU_MAX, true) : phoneSay(i.text, SUM_MAX) } : {}),
    ...(typeof i.title === 'string' ? { title: phoneSay(i.title, OPTION_MAX) } : {}), ...(typeof i.label === 'string' ? { label: phoneSay(i.label, OPTION_MAX) } : {}),
    ...(Array.isArray(i.options) ? { options: i.options.map(o => phoneSay(o, OPTION_MAX)).filter(Boolean) } : {}),
  }));
}

module.exports = { empty, fold, settle, rebuild, rebuilder, sumLine, wire, now, tail, part, view, phoneItems, clipLines, MAX_ITEMS, TAIL, PHONE_ITEMS, LIVE_STEPS, WHOLE_MAX };
