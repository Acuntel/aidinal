'use strict';
// The phone's orb routes (MT.md MO7), registered by the phone listener (lib/phone-server.js), which has already checked
// Funnel, the Host and a paired phone's cookie. Both answer only the page itself: another site's Origin, or a request a
// browser marks as sent from another site, is refused.
//   GET /api/phone/orb/<id or main>/feed  the same Plain feed the computer shows: your own orb's (ctx.feeds), the main
//     orb's with its Earlier messages (ctx.hub.feed()), or with ?owner= a teammate's public feed (web/plain-feed.js
//     fromStatus of the view the phone already has), never the words they typed. Answers keep their web links, for the
//     phone's buttons: the main orb's from its feed, your own orbs' from the links the board keeps for each answer
//     (lib/board.js answers); a link to a file stays on the computer. Every word is judged as the phone's
//     state judges it (no secret-looking text, paths cut to their last part), at most 56 KB, newest kept, with an ETag
//     so a phone that looks again often is answered 304 while nothing changed.
//   GET /api/phone/orb/<id or main>/term  an event stream of that orb's terminal, read-only: replay (its last 48 KB),
//     then data pieces, started, exit, resize and gone. Your own orbs and the main orb only, never a teammate's. Secret
//     looking text is masked in place (lib/term-mask.js). Four streams at most, two from one phone; a phone removed in
//     Covort loses its stream within a watch; a phone too slow to read is not queued without end: past 256 KB waiting
//     its pieces are dropped, and once it catches up it gets a fresh replay.
// Sub orbs' terminals come from lib/term-taps.js; the main orb's from ctx.hub.termTap(), which gives null before it has
// a terminal: then the stream says it is not running and ends, and the page asks again in 5 s.
const crypto = require('crypto');
const auth = require('./auth');
const { readPhone } = require('./phone-file');
const { clip, stripPaths } = require('./redact');
const { createMasker, maskSecrets } = require('./term-mask');
const { artifactLink, looksSecretBut } = require('./artifact-links');
const { fromStatus } = require('../web/plain-feed.js');

const MAIN = 'main';
const ORB_ROUTE = /^\/api\/phone\/orb\/([A-Za-z0-9_-]{1,80})\/(feed|term)$/;
const FEED_BYTES = 56 * 1024;
const EARLIER_MAX = 40;
const EARLIER_BYTES = 16 * 1024;           // the main orb's older messages take at most this much of the answer
const STREAMS_MAX = 4;
const PER_PHONE = 2;
const HIGH_WATER = 256 * 1024;
const RETRY_MS = 3000;
const NONE_RETRY_MS = 5000;
const PING_MS = 10 * 1000;
const WATCH_MS = 2000;
const GRID_MAX = 1000;
const SIZE = Object.freeze({ you: 300, step: 160, title: 60, label: 60, ask: 300, option: 60, options: 10, end: 400, meta: 60, whole: 4000, earlier: 1200, link: 400, links: 8 });
const WEB = /^https?:\/\/[^\s<>"']+$/i;
const KINDS = Object.freeze(['you', 'step', 'plan', 'bg', 'ask', 'end']);
const DOTS = Object.freeze(['ok', 'bad', 'run', 'stop']);
const BG_STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
const WHO = /^[a-z]{1,12}$/;
const JSON_TYPE = 'application/json; charset=utf-8';
const SAY = Object.freeze({
  gone: 'That orb is not open any more.', noMain: 'The main orb is not running.', theirs: 'A teammate\'s terminal stays on their computer.',
  noTaps: 'The phone cannot show this orb\'s terminal just now.', site: 'The phone page answers only to itself.',
  here: 'Two terminals are open on this phone already, so close one first.',      // PER_PHONE
  many: 'Four terminals are open on your phones already, so close one first.',     // STREAMS_MAX
  privateText: 'This message holds something private, so it shows only on the computer.',
});

/** The two routes, as the listener lists its routes. Neither takes a body: the phone types only through its say box. */
const ROUTES = Object.freeze([{ method: 'GET', path: '/api/phone/orb/<id>/feed' }, { method: 'GET', path: '/api/phone/orb/<id>/term' }].map(r => Object.freeze(r)));

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const count = v => Math.floor(num(v));
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

/**
 * The orb route a request names, or null.
 * @param {string} method
 * @param {string} pathname
 * @returns {{name: 'orbFeed'|'orbTerm', by: 'cookie', orb: string}|null}
 */
function match(method, pathname) {
  const m = method === 'GET' ? ORB_ROUTE.exec(str(pathname)) : null;
  return m ? { name: m[2] === 'feed' ? 'orbFeed' : 'orbTerm', by: 'cookie', orb: m[1] } : null;
}

// ---------- words for the phone ----------

// One line, or '' when it looks secret; paths cut to their last part. A whole claude.ai artifact link is not a secret
// (its UUID reads as a key to looksSecret), so the secret checks spare it (lib/artifact-links.js).
function words(s, n) {
  const raw = str(s);
  if (!raw || looksSecretBut(raw)) return '';
  const text = clip(stripPaths(raw), n);
  return looksSecretBut(text) ? '' : text;
}

// Whole words with their paragraphs, or a sentence in their place when they look secret.
function whole(s, n) {
  const raw = str(s).replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';
  if (looksSecretBut(raw)) return SAY.privateText;
  const text = stripPaths(raw).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (looksSecretBut(text)) return SAY.privateText;
  return text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text;
}

const dotOf = d => (DOTS.includes(d) ? d : 'ok');
const parses = s => { try { return Boolean(new URL(s).host); } catch { return false; } };

/**
 * The web addresses among an answer's links, for the phone's buttons, each once: an artifact link written one way, a
 * file stays on the computer, and an address that looks secret, is too long or is not one stays out.
 * @param {string[]} links
 * @returns {string[]}
 */
function webLinks(links) {
  const web = list(links).map(l => (typeof l === 'string' ? artifactLink(l) || l : ''))
    .filter(l => l.length <= SIZE.link && WEB.test(l) && parses(l) && !looksSecretBut(l));
  return [...new Set(web)].slice(0, SIZE.links);
}
const withLinks = links => { const web = webLinks(links); return web.length ? { links: web } : {}; };
const ITEM = Object.freeze({
  you: (i, w) => ({ text: w ? whole(i.text, SIZE.whole) : words(i.text, SIZE.you), ...(WHO.test(str(i.who)) ? { who: i.who } : {}) }),
  step: i => ({ dot: dotOf(i.dot), text: words(i.text, SIZE.step), ...(i.bg === true ? { bg: true } : {}) }),
  plan: i => ({ title: words(i.title, SIZE.title), n: Math.min(count(i.n), count(i.of)), of: count(i.of) }),
  bg: i => ({ kind: i.kind === 'workflow' ? 'workflow' : 'agent', label: words(i.label, SIZE.label), state: BG_STATES.includes(i.state) ? i.state : 'done', n: count(i.n), of: count(i.of) }),
  ask: i => ({ text: words(i.text, SIZE.ask), options: list(i.options).map(o => words(o, SIZE.option)).filter(Boolean).slice(0, SIZE.options), open: i.open === true }),
  end: (i, w) => ({ dot: dotOf(i.dot), text: w ? whole(i.text, SIZE.whole) : words(i.text, SIZE.end), meta: words(i.meta, SIZE.meta), ...withLinks(i.links) }),
});

/**
 * Feed items as the phone may show them: known kinds and fields only, every word judged. The main orb's answers and
 * messages stay whole, with their paragraphs.
 * @param {object[]} items wire items (lib/plain-feed.js wire)
 * @param {boolean} [wholeAnswers]
 * @returns {object[]}
 */
function phoneFeed(items, wholeAnswers = false) {
  return list(items).filter(i => isObj(i) && KINDS.includes(i.k) && str(i.id))
    .map(i => ({ id: clip(i.id, 80), t: num(i.t), k: i.k, ...ITEM[i.k](i, wholeAnswers) }));
}

// The newest items that fit FEED_BYTES of JSON with the rest of the answer.
function fit(body) {
  const base = Buffer.byteLength(JSON.stringify({ ...body, items: [] }));
  const sizes = body.items.map(i => Buffer.byteLength(JSON.stringify(i)) + 1);
  let total = base, from = body.items.length;
  while (from > 0 && total + sizes[from - 1] <= FEED_BYTES) { total += sizes[from - 1]; from -= 1; }
  return { ...body, items: body.items.slice(from) };
}

// ---------- whose orb ----------

const personOf = ctx => (isObj(ctx.config) && isObj(ctx.config.person) ? str(ctx.config.person.id) : '');
const hubOf = ctx => (isObj(ctx.hub) && typeof ctx.hub.say === 'function' ? ctx.hub : null);
const ownRec = (ctx, id) => (ctx.orbs instanceof Map ? [...ctx.orbs.values()].find(r => isObj(r) && r.orbId === id) || null : null);
// Sent by another site, by its Origin or by what the browser says of it.
const fromElsewhere = (d, req) => !auth.originAllowed(req.headers.origin, d.origins()) || ['cross-site', 'same-site'].includes(str(req.headers['sec-fetch-site']));

// The web links the board keeps for each of an orb's answers (lib/board.js answers), by its Stop's time.
function answerLinks(d, rec) {
  let b = null;
  try { b = isObj(d.ctx.board) && typeof d.ctx.board.read === 'function' ? d.ctx.board.read() : null; } catch (e) { d.reportOnce(`The phone could not read the board's answer links (${why(e)}).`); }
  const entry = isObj(b) && isObj(b.orbs) && isObj(b.orbs[str(rec.key)]) ? b.orbs[str(rec.key)] : {};
  return new Map(list(entry.answers).filter(a => isObj(a) && Number.isFinite(a.at)).map(a => [a.at, list(a.links)]));
}
const withAnswerLinks = (items, byAt) => items.map(i => (isObj(i) && i.k === 'end' && byAt.has(i.t) ? { ...i, links: byAt.get(i.t) } : i));

function ownBody(d, id) {
  const rec = ownRec(d.ctx, id);
  if (!rec) return { status: 404, error: SAY.gone };
  let items = [];
  try { items = isObj(d.ctx.feeds) && typeof d.ctx.feeds.of === 'function' ? list(d.ctx.feeds.of(rec)) : []; } catch (e) { d.reportOnce(`The phone could not read an orb's Plain feed (${why(e)}).`); }
  return { v: 1, orb: id, items: phoneFeed(withAnswerLinks(items, answerLinks(d, rec))), earlier: [] };
}

function mainBody(d) {
  const hub = hubOf(d.ctx);
  if (!hub || typeof hub.feed !== 'function') return { status: 503, error: SAY.noMain };
  let got = null;
  try { got = hub.feed(); } catch (e) { d.reportOnce(`The phone could not read the main orb's Plain feed (${why(e)}).`); }
  const x = isObj(got) ? got : {};
  const earlier = list(x.earlier).filter(isObj).slice(-EARLIER_MAX).map(e => ({ who: e.who === 'main' ? 'main' : 'you', text: whole(e.text, SIZE.earlier), ...withLinks(e.links) }))
    .filter(e => e.text);
  return { v: 1, orb: MAIN, items: phoneFeed(x.items, true), earlier: newestWithin(earlier, EARLIER_BYTES) };
}

// The newest entries whose JSON fits max bytes, so older messages never crowd out the feed itself.
function newestWithin(entries, max) {
  let total = 0, from = entries.length;
  while (from > 0) {
    const size = Buffer.byteLength(JSON.stringify(entries[from - 1])) + 1;
    if (total + size > max) break;
    total += size; from -= 1;
  }
  return entries.slice(from);
}

// A teammate's orb as the phone's own state shows it (its public view), made into a feed with none of their words.
function theirBody(d, id, owner, space) {
  let orb = null;
  try { orb = list(d.stateFor(str(space)).orbs).find(o => isObj(o) && o.own !== true && o.id === id && o.owner === owner) || null; } catch (e) {
    d.reportOnce(`The phone could not read a teammate's orb (${why(e)}).`);
  }
  return orb ? { v: 1, orb: id, owner, items: phoneFeed(fromStatus(orb)), earlier: [] } : { status: 404, error: SAY.gone };
}

function sendTagged(d, req, res, body) {
  const text = JSON.stringify(body);
  const etag = `"${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, 'cache-control': 'no-store', ...d.security });
    return res.end();
  }
  res.writeHead(200, { 'content-type': JSON_TYPE, 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), etag, ...d.security });
  return res.end(text);
}

function feed(d, { req, res, query, route }) {
  if (fromElsewhere(d, req)) return d.send(res, 403, { error: SAY.site });
  const owner = str(query.get('owner'));
  const body = route.orb === MAIN ? mainBody(d) : owner && owner !== personOf(d.ctx) ? theirBody(d, route.orb, owner, query.get('space')) : ownBody(d, route.orb);
  return body.error ? d.send(res, body.status, { error: body.error }) : sendTagged(d, req, res, fit(body));
}

// ---------- the terminal stream ----------

/**
 * Writes an event stream without letting a slow reader's queue grow: past highWater waiting, nothing more is written
 * until the response drains, and then resync() sends what the reader needs to catch up.
 * @param {object} res the response
 * @param {{highWater?: number, resync?: () => void}} [opts]
 * @returns {{send: (event: string, data: *) => void, comment: (text: string) => void, behind: () => boolean}}
 */
function streamWriter(res, opts = {}) {
  const highWater = Number.isFinite(opts.highWater) && opts.highWater > 0 ? opts.highWater : HIGH_WATER;
  const resync = typeof opts.resync === 'function' ? opts.resync : () => {};
  let behind = false;
  function fallBehind() {
    behind = true;
    res.once('drain', () => { behind = false; if (!res.writableEnded) resync(); });
  }
  function put(text) {
    if (res.writableEnded || behind) return;
    if (res.writableLength > highWater) { fallBehind(); return; }
    res.write(text);
  }
  return { send: (event, data) => put(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`), comment: text => put(`: ${text}\n\n`), behind: () => behind };
}

const validTap = t => isObj(t) && typeof t.replay === 'function' && typeof t.on === 'function';
const size = v => (Number.isInteger(v) && v > 0 && v <= GRID_MAX ? v : 0);
const gridOf = g => (isObj(g) && size(g.cols) && size(g.rows) ? { cols: g.cols, rows: g.rows } : { cols: 0, rows: 0 });

function tapFor(d, id) {
  if (id === MAIN) {
    const hub = hubOf(d.ctx);
    if (!hub) return { status: 503, error: SAY.noMain };
    let tap = null;
    try { tap = typeof hub.termTap === 'function' ? hub.termTap() : null; } catch (e) { d.reportOnce(`The phone could not reach the main orb's terminal (${why(e)}).`); }
    return { tap: validTap(tap) ? tap : null };
  }
  const rec = ownRec(d.ctx, id);
  if (!rec) return { status: 404, error: SAY.gone };
  let tap = null;
  try { tap = d.taps && typeof d.taps.tap === 'function' ? d.taps.tap(rec) : null; } catch (e) { d.reportOnce(`The phone could not reach an orb's terminal (${why(e)}).`); }
  return validTap(tap) ? { tap } : { status: 503, error: SAY.noTaps };
}

function replayOf(tap) {
  let r = null;
  try { r = tap.replay(); } catch { r = null; }
  const x = isObj(r) ? r : {};
  return { data: maskSecrets(str(x.data)), running: x.running === true, startedAt: num(x.startedAt), ended: num(x.ended), ...gridOf(x.grid) };
}

const SSE = Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });

// No terminal yet (the main orb before its Claude Code starts): one replay that says so, and the page asks again soon.
function noTerminal(d, res) {
  res.writeHead(200, { ...SSE, ...d.security });
  res.write(`retry: ${NONE_RETRY_MS}\n\n`);
  res.write(`event: replay\ndata: ${JSON.stringify({ data: '', running: false, startedAt: 0, ended: 0, cols: 0, rows: 0 })}\n\n`);
  res.end();
}

// Each event the tap has; one it does not have (the main orb's has no resize or gone) is left out.
function listenTap(tap, handlers) {
  return Object.entries(handlers).flatMap(([name, fn]) => {
    try { const off = tap.on(name, fn); return typeof off === 'function' ? [off] : []; } catch { return []; }
  });
}

function openStream(d, { req, res, tap, device }) {
  res.writeHead(200, { ...SSE, ...d.security });
  res.write(`retry: ${RETRY_MS}\n\n`);
  const client = { device: device.id, ended: false };
  let masker = null;
  const writer = streamWriter(res, { highWater: d.highWater, resync: () => { masker.drop(); writer.send('replay', replayOf(tap)); } });
  masker = createMasker({ onOut: text => writer.send('data', { d: text }), setTimeout: d.setTimeout, clearTimeout: d.clearTimeout });
  const told = (event, data) => { masker.flush(); writer.send(event, data); };
  const offs = listenTap(tap, {
    data: piece => masker.push(str(piece)),
    started: e => told('started', { startedAt: num(isObj(e) ? e.startedAt : 0) }),
    exit: e => told('exit', { code: isObj(e) && Number.isFinite(e.code) ? e.code : null }),
    resize: g => told('resize', gridOf(g)),
    gone: () => { told('gone', {}); client.end(); },
  });
  client.ping = () => writer.comment('ping');
  client.end = () => {
    if (client.ended) return;
    client.ended = true;
    offs.forEach(off => { try { off(); } catch { /* already gone */ } });
    masker.close();
    d.streams.delete(client);
    if (!res.writableEnded) res.end();
    if (!d.streams.size) stopTimers(d);
  };
  d.streams.add(client);
  req.on('close', client.end);
  startTimers(d);
  writer.send('replay', replayOf(tap));
}

function term(d, { req, res, query, route, device }) {
  if (fromElsewhere(d, req)) return d.send(res, 403, { error: SAY.site });
  const owner = str(query.get('owner'));
  if (owner && owner !== personOf(d.ctx)) return d.send(res, 403, { error: SAY.theirs });
  const found = tapFor(d, route.orb);
  if (found.error) return d.send(res, found.status, { error: found.error });
  if ([...d.streams].filter(c => c.device === device.id).length >= PER_PHONE) return d.send(res, 429, { error: SAY.here });
  if (d.streams.size >= STREAMS_MAX) return d.send(res, 429, { error: SAY.many });
  if (!found.tap) return noTerminal(d, res);
  return openStream(d, { req, res, tap: found.tap, device });
}

// One ping for every stream now and then, and a look at the paired phones: a phone removed in Covort loses its streams.
function watch(d) {
  const data = readPhone(d.file, d.reportOnce);
  if (data.unreadable) return;   // the next look decides: a passing error ends no phone's stream
  const paired = new Set(data.devices.map(x => x.id));
  [...d.streams].filter(c => !paired.has(c.device)).forEach(c => c.end());
}

function startTimers(d) {
  if (d.timers) return;
  d.timers = { ping: d.setInterval(() => [...d.streams].forEach(c => c.ping()), d.pingMs), watch: d.setInterval(() => watch(d), d.watchMs) };
}

function stopTimers(d) {
  if (!d.timers) return;
  d.clearInterval(d.timers.ping);
  d.clearInterval(d.timers.watch);
  d.timers = null;
}

/**
 * The phone's orb routes, for one phone listener.
 * @param {{ctx: object, file: string, send: Function, origins: () => string[], stateFor: (space: string) => object,
 *   taps?: {tap: Function}|null, security?: object, reportOnce?: (line: string) => void, pingMs?: number, watchMs?: number,
 *   highWater?: number, setInterval?: Function, clearInterval?: Function, setTimeout?: Function, clearTimeout?: Function}} deps
 *   send is the listener's JSON answer; origins its own origins; stateFor the state a phone sees; taps the sub orbs'
 *   terminals (lib/term-taps.js)
 * @returns {{feed: Function, term: Function, close: () => void, streams: () => number}}
 */
function createOrbRoutes(deps = {}) {
  const x = isObj(deps) ? deps : {};
  if (!isObj(x.ctx) || typeof x.send !== 'function' || typeof x.origins !== 'function' || typeof x.stateFor !== 'function') {
    throw new Error('The phone\'s orb routes need the shell, a way to answer, the page\'s own origins and the phone\'s state.');
  }
  const positive = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);
  const d = {
    ...x, taps: isObj(x.taps) ? x.taps : null, security: isObj(x.security) ? x.security : {}, reportOnce: typeof x.reportOnce === 'function' ? x.reportOnce : () => {},
    pingMs: positive(x.pingMs, PING_MS), watchMs: positive(x.watchMs, WATCH_MS), highWater: positive(x.highWater, HIGH_WATER),
    setInterval: x.setInterval || setInterval, clearInterval: x.clearInterval || clearInterval, setTimeout: x.setTimeout || setTimeout, clearTimeout: x.clearTimeout || clearTimeout,
    streams: new Set(), timers: null,
  };
  return {
    feed: args => feed(d, args),
    term: args => term(d, args),
    close() { [...d.streams].forEach(c => c.end()); stopTimers(d); },
    streams: () => d.streams.size,
  };
}

module.exports = { createOrbRoutes, match, phoneFeed, webLinks, streamWriter, ROUTES, SAY, MAIN, STREAMS_MAX, PER_PHONE, FEED_BYTES };
