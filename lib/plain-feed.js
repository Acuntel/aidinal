'use strict';
// The Plain face's feed: an orb's conversation as a short history, oldest first, folded from its own event lines
// (formats.md "Hook event line") with the status lib/status.js gives after each line. What you asked is one line; each
// main-agent step is a dot line in a few words (lib/feed-words.js), a run of one kind folded into one counted line;
// a plan is one line per turn that updates in place (n of m); a workflow or an agent is one line that updates in place
// and says how it ended there, with a dot line of its own at the end when its line has gone up the feed; a question
// shows open until it is answered; and each turn ends on its summary, which
// the status part adds as a sum line after the Stop ({t, e: 'sum', of: <the Stop's t>, text, tok}), with the time and
// tokens it took. At most 300 items are kept; rebuild() gives the same feed again from the saved lines after a restart.
// wire() is what pages draw (web/plain-feed.js): the items without the fold's own state. Pure: no files and no clock.
const words = require('./feed-words.js');
const statusLib = require('./status.js');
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
const RUNNING = 'running';
const FAILED_TEXT = 'Claude Code stopped this turn with an error.';
const KIND_WORD = Object.freeze({ workflow: 'Workflow', agent: 'Agent' });
const END_WORD = Object.freeze({ done: 'done', failed: 'failed', stopped: 'stopped' });
const DOTS = Object.freeze(['ok', 'bad', 'run']);
const KINDS = Object.freeze(['you', 'step', 'plan', 'bg', 'ask', 'end']);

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
 * A feed with nothing in it.
 * @returns {{v: number, items: object[], turnAt: number}}
 */
const empty = () => ({ v: 1, items: [], turnAt: 0 });

// ---------- items, changed only by copy ----------
const withItems = (f, items) => ({ ...f, items });
const push = (f, item) => withItems(f, [...f.items, item]);
const replace = (f, id, fn) => withItems(f, f.items.map(i => (i.id === id ? fn(i) : i)));
const uniqueId = (f, base) => (f.items.some(i => i.id === base) ? `${base}-${f.items.length}` : base);
const cap = f => (f.items.length > MAX_ITEMS ? withItems(f, f.items.slice(-MAX_ITEMS)) : f);
const lastOf = (f, k) => { for (let i = f.items.length - 1; i >= 0; i -= 1) if (f.items[i].k === k) return f.items[i]; return null; };
const withWords = i => ({ ...i, text: words.stepText(i.step, i.n, i.names), doing: words.doingText(i.step, i.n, i.names) });
const satRunning = (s, id) => Boolean(s) && s.satellites.some(x => x.id === id && x.state === RUNNING);

// ---------- steps ----------
function startStep(f, ev, step) {
  const id = str(ev.id), last = f.items[f.items.length - 1];
  if (last && last.k === 'step' && last.key === step.key && last.turn === f.turnAt && last.dot !== 'bad' && list(last.calls).length) {
    return replace(f, last.id, i => withWords({ ...i, calls: [...i.calls, id], run: [...i.run, id], names: [...i.names, step.name], n: i.n + 1, dot: 'run' }));
  }
  const item = withWords({ id: uniqueId(f, `s${id}`), t: ev.t, k: 'step', key: step.key, step, turn: f.turnAt, calls: [id], run: [id], names: [step.name], n: 1, dot: 'run' });
  return push(f, item);
}

const stepWith = (f, id) => f.items.find(i => i.k === 'step' && list(i.calls).includes(id)) || null;

// A call of a run that failed leaves the run and stands after it as an orange dot of its own.
function failStep(f, item, id, t) {
  if (item.n <= 1) return replace(f, item.id, i => ({ ...i, run: i.run.filter(x => x !== id), dot: 'bad' }));
  const at = item.calls.indexOf(id);
  const kept = withWords({ ...item, calls: item.calls.filter(x => x !== id), run: item.run.filter(x => x !== id), names: item.names.filter((_, k) => k !== at), n: item.n - 1 });
  const done = { ...kept, dot: kept.run.length ? 'run' : 'ok' };
  const alone = withWords({ ...item, id: uniqueId(f, `s${id}x`), t, calls: [id], run: [], names: [item.names[at] || ''], n: 1, dot: 'bad' });
  const where = f.items.findIndex(i => i.id === item.id);
  return withItems(f, [...f.items.slice(0, where), done, alone, ...f.items.slice(where + 1)]);
}

// A call that ended well leaves the run, unless it goes on in the background (a shell's satellite still running).
function endStep(f, ev, s, how) {
  const id = str(ev.id);
  if (!id || str(ev.agent)) return f;
  const known = stepWith(f, id), step = known ? null : words.stepOf(ev);
  if (!known && !step) return f;
  const started = known ? f : startStep(f, ev, step);
  const item = stepWith(started, id);
  if (how !== 'post' || ev.ok === false) return failStep(started, item, id, ev.t);
  if (satRunning(s, id)) return started;
  return replace(started, item.id, i => { const run = i.run.filter(x => x !== id); return { ...i, run, dot: run.length || i.dot === 'bad' ? i.dot : 'ok' }; });
}

function preStep(f, ev) {
  const id = str(ev.id), step = words.stepOf(ev);
  if (!id || !step || str(ev.agent) || ev.t < f.turnAt || stepWith(f, id)) return f;
  return startStep(f, ev, step);
}

// Calls still in the run that no running satellite holds: at a turn's end they are over, and finished well.
function endRuns(f, s) {
  if (!f.items.some(i => i.k === 'step' && list(i.run).length)) return f;
  return withItems(f, f.items.map(i => {
    if (i.k !== 'step' || !list(i.run).length) return i;
    const run = i.run.filter(id => satRunning(s, id));
    return run.length === i.run.length ? i : { ...i, run, dot: run.length || i.dot === 'bad' ? i.dot : 'ok' };
  }));
}

// A background call whose satellite ended leaves its run; a failed one turns the dot orange.
function syncRuns(f, s) {
  if (!f.items.some(i => i.k === 'step' && list(i.run).length)) return f;
  return withItems(f, f.items.map(i => {
    if (i.k !== 'step' || !list(i.run).length) return i;
    const ended = i.run.map(id => s.satellites.find(x => x.id === id)).filter(x => x && x.state !== RUNNING);
    if (!ended.length) return i;
    const gone = new Set(ended.map(x => x.id)), run = i.run.filter(id => !gone.has(id));
    const bad = i.dot === 'bad' || ended.some(x => x.state === 'failed');
    return { ...i, run, dot: bad ? 'bad' : run.length ? 'run' : 'ok' };
  }));
}

// ---------- the turn ----------
const closeAsks = f => (f.items.some(i => i.k === 'ask' && i.open) ? withItems(f, f.items.map(i => (i.k === 'ask' && i.open ? { ...i, open: false } : i))) : f);

function youText(task) {
  const text = clip(oneLine(task), YOU_MAX);
  return text && !isOwnLine(text) ? text : '';
}

function onPrompt(f, ev, s) {
  if (ev.t < f.turnAt) return f;
  const turn = { ...endRuns(closeAsks(f), s), turnAt: ev.t };
  const text = youText(ev.task);
  return text ? push(turn, { id: uniqueId(turn, `y${ev.t}`), t: ev.t, k: 'you', text }) : turn;
}

function endItem(f, ev, dot, text) {
  const ms = f.turnAt && ev.t >= f.turnAt ? ev.t - f.turnAt : 0;
  return push(f, { id: uniqueId(f, `e${ev.t}`), t: ev.t, k: 'end', dot, text, ms, tok: 0 });
}

function onStop(f, ev, s) {
  if (ev.t < f.turnAt) return f;
  return endItem(endRuns(f, s), ev, 'ok', '');
}

function onStopFail(f, ev, s) {
  if (ev.t < f.turnAt) return f;
  return endItem(endRuns(f, s), ev, 'bad', words.plainWords(s && s.mainFailed) ? `${words.plainWords(s.mainFailed)}.` : FAILED_TEXT);
}

function onExit(f, ev, s) {
  const ended = endRuns(f, s);
  const failed = s && s.local.turn === 'failed' && str(s.failed);
  return failed ? endItem(ended, ev, 'bad', clip(failed, SUM_MAX)) : ended;
}

// The summary the status part added after a Stop goes on that Stop's end line, with the tokens the turn took.
function onSum(f, ev) {
  const id = `e${num(ev.of)}`;
  if (!f.items.some(i => i.id === id)) return f;
  const said = clip(oneLine(ev.text), SUM_MAX);
  return replace(f, id, i => ({ ...i, text: said && !looksSecret(said) ? said : i.text, tok: num(ev.tok) || i.tok }));
}

const HANDLERS = Object.freeze({
  prompt: onPrompt, pre: (f, ev) => preStep(f, ev), post: (f, ev, s) => endStep(f, ev, s, 'post'), fail: (f, ev, s) => endStep(f, ev, s, 'fail'),
  denied: (f, ev, s) => endStep(f, ev, s, 'denied'), stop: onStop, stopfail: onStopFail, exit: onExit, sum: onSum,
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

// A running line whose satellite left the status (joined to another, or dropped) is over.
function orphans(f, s) {
  const ids = new Set(s.satellites.map(x => x.id));
  const lost = f.items.filter(i => i.k === 'bg' && i.state === RUNNING && !ids.has(i.sat));
  return lost.length ? withItems(f, f.items.map(i => (lost.includes(i) ? { ...i, state: 'done' } : i))) : f;
}

function syncWork(f, ev, s) {
  const counts = childCounts(s.satellites), byId = new Map(f.items.filter(i => i.k === 'bg').map(i => [i.id, i]));
  const work = s.satellites.filter(isWork).reduce((acc, sat) => syncOne(acc, sat, counts, ev.t, byId), f);
  return orphans(work, s);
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
  if (!s) return cap(handled);
  const synced = syncAsk(syncWork(syncPlan(syncRuns(handled, s), ev, s), ev, s), ev, s);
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
 * @returns {{add: (raw: object|string) => void, feed: () => object}}
 */
function rebuilder() {
  let s = statusLib.empty({});
  let f = empty();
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
 * @returns {object}
 */
function rebuild(lines) {
  if (!Array.isArray(lines)) return empty();
  const r = rebuilder();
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
  you: i => ({ text: i.text }),
  step: i => ({ dot: DOTS.includes(i.dot) ? i.dot : 'ok', text: i.dot === 'run' ? i.doing || i.text : i.text }),
  plan: i => ({ title: i.title, n: i.n, of: i.of }),
  bg: i => ({ kind: i.kind, label: i.label, state: i.state, n: i.n, of: i.of }),
  ask: i => ({ text: i.text, options: i.options, open: i.open }),
  end: i => ({ dot: i.dot, text: i.text, meta: words.metaOf(i.ms, i.tok) }),
});

/**
 * The feed as pages draw it (web/plain-feed.js), oldest first.
 * @param {object} feed
 * @returns {object[]}
 */
const wire = feed => (isFeed(feed) ? feed.items.map(i => ({ id: i.id, t: i.t, k: i.k, ...WIRE[i.k](i) })) : []);

/**
 * What the feed is on now: the newest step still running and its words, or null.
 * @param {object} feed
 * @returns {{id: string, words: string}|null}
 */
function now(feed) {
  const items = isFeed(feed) ? feed.items : [];
  for (let i = items.length - 1; i >= 0; i -= 1) if (items[i].k === 'step' && items[i].dot === 'run') return { id: items[i].id, words: items[i].doing || items[i].text };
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

// Words for the phone: no secret-looking text, and every absolute path cut to its last part.
function phoneSay(s, n) {
  const raw = str(s);
  if (!raw || looksSecret(raw)) return '';
  const text = clip(stripPaths(raw), n);
  return looksSecret(text) ? '' : text;
}

/**
 * The newest wire items of your own orb as your phone may show them.
 * @param {object[]} items wire items
 * @param {number} [n]
 * @returns {object[]}
 */
function phoneItems(items, n = PHONE_ITEMS) {
  return list(items).filter(i => isObj(i) && KINDS.includes(i.k) && str(i.id)).slice(-Math.max(1, Math.floor(num(n)) || PHONE_ITEMS)).map(i => ({
    ...i, ...(typeof i.text === 'string' ? { text: phoneSay(i.text, i.k === 'you' ? YOU_MAX : SUM_MAX) } : {}),
    ...(typeof i.title === 'string' ? { title: phoneSay(i.title, OPTION_MAX) } : {}), ...(typeof i.label === 'string' ? { label: phoneSay(i.label, OPTION_MAX) } : {}),
    ...(Array.isArray(i.options) ? { options: i.options.map(o => phoneSay(o, OPTION_MAX)).filter(Boolean) } : {}),
  }));
}

module.exports = { empty, fold, rebuild, rebuilder, sumLine, wire, now, tail, part, phoneItems, MAX_ITEMS, TAIL, PHONE_ITEMS };
