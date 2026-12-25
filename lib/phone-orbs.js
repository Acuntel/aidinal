'use strict';
// The phone's orb routes (MT.md MO7, PT), registered by the phone listener (lib/phone-server.js), which has already
// checked Funnel, the Host, a POST's Origin and a paired phone's cookie. Every one answers only the page itself: another
// site's Origin, or a request a browser marks as sent from another site, is refused.
//   GET /api/phone/orb/<id or main>/feed  the same Plain feed the computer shows: your own orb's (ctx.feeds), the main
//     orb's with its Earlier messages (ctx.hub.feed()), or with ?owner= a teammate's public feed (web/plain-feed.js
//     fromStatus of the view the phone already has), never the words they typed. Answers keep their web links, for the
//     phone's buttons: the main orb's from its feed, your own orbs' from the links the board keeps for each answer
//     (lib/board.js answers); a link to a file stays on the computer. Every word is judged as the phone's
//     state judges it (no secret-looking text, paths cut to their last part), at most 56 KB, newest kept, with an ETag
//     so a phone that looks again often is answered 304 while nothing changed.
//   GET /api/phone/orb/<id or main>/term  an event stream of that orb's terminal: replay (its last 48 KB), then data
//     pieces, started, exit, resize and gone, and wait whenever what it waits for that only a key answers changes (PX
//     decision 4: 'keys', 'picker' or the main orb's 'auth', and '' once it ends; nothing while nothing waits, and said
//     again after a fresh replay), looked at when the bus says an orb's status or the main orb changed and at every
//     watch. With ?meter=1 (a touch screen's Terminal tab; no other stream hears it) also meter: the four facts of the
//     phone's status line or why there are none (lib/phone-meter.js, from the orb's meter.json, never a path from the
//     request), sent only when they changed: after each replay (after its wait), on started and exit, when the bus names
//     the orb, at every watch and at most once every 300 ms of terminal data (one timer a stream, cleared when it ends,
//     so an ended stream reads and writes nothing more). Your own orbs and the main orb only, never a teammate's. Secret looking
//     text is masked in place (lib/term-mask.js). Four streams at most, two from one phone; a phone removed in Covort
//     loses its stream within a watch; a phone too slow to read is not queued without end: past 256 KB waiting its
//     pieces are dropped, and once it catches up it gets a fresh replay. When the last stream a phone has of a terminal
//     closes, that phone lets go of the terminal's size.
//   POST /api/phone/orb/<id or main>/keys {d, cols?, rows?}  a paired phone's keys typed into that orb's real terminal,
//     as it typed them (PT decision 3); with a grid, typing takes the terminal's size for this phone (lib/term-size.js).
//   POST /api/phone/orb/<id or main>/size {cols, rows} or {leave: true}  the phone's Terminal tab is on screen and takes
//     the terminal's size at the grid that fits it, or no longer shows it and gives the size back (PT decision 2).
//   Keys and sizes: JSON from the page's own Origin, your own orbs and the main orb only, never a teammate's and never an
//   orb whose Claude Code is not running; a size only from a phone whose stream of that terminal is open; at most 16 KB
//   a post (the listener's body limit), 50 posts and 64 KB of keys a second a phone, a budget of their own so typing never
//   spends the remote's 60 writes a minute; a phone saying it leaves is heard apart, at most 5 times a second. The doors to the terminals are ctx.termSize (lib/term-size.js),
//   which main.js and hub.js attach.
// Sub orbs' terminals come from lib/term-taps.js; the main orb's from ctx.hub.termTap(), which gives null before it has
// a terminal: then the stream says it is not running and ends, and the page asks again in 5 s.
const crypto = require('crypto');
const path = require('path');
const auth = require('./auth');
const atomic = require('./atomic');
const { waitsOnMenu } = require('./stop-now');
const { readPhone } = require('./phone-file');
const { clip, stripPaths } = require('./redact');
const { createMasker, maskSecrets } = require('./term-mask');
const { artifactLink, looksSecretBut } = require('./artifact-links');
const { fromStatus } = require('../web/plain-feed.js');
const { clipLines } = require('./plain-feed');
const termSize = require('./term-size');
const { createMeterReader } = require('./phone-meter');

const MAIN = 'main';
const ORB_ROUTE = /^\/api\/phone\/orb\/([A-Za-z0-9_-]{1,80})\/(feed|term|keys|size)$/;
const NAMES = Object.freeze({ GET: { feed: 'orbFeed', term: 'orbTerm' }, POST: { keys: 'orbKeys', size: 'orbSize' } });
const POSTS = Object.freeze({ max: 50, windowMs: 1000, phones: 16 });   // keys and sizes a phone may post a second
const KEY_BYTES = 64 * 1024;               // bytes of keys a phone may post a second, whatever the count
const LEAVES = 5;                          // posts a second a phone may say it leaves (kept apart, so leaving is heard)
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
const METER_MS = 300;                      // terminal data looks at the meter at most this often (TC decision 12)
const GRID_MAX = 1000;
const SIZE = Object.freeze({ you: 300, step: 160, title: 60, label: 60, ask: 300, option: 60, options: 10, end: 400, meta: 60, whole: 4000, earlier: 1200, link: 400, links: 8 });
const WEB = /^https?:\/\/[^\s<>"']+$/i;
const KINDS = Object.freeze(['you', 'step', 'plan', 'bg', 'ask', 'end']);
const DOTS = Object.freeze(['ok', 'bad', 'run', 'stop']);
const BG_STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
const WHO = /^[a-z]{1,12}$/;
const MAIN_KEY_WAITS = Object.freeze(['keys', 'picker', 'auth']);   // what the main orb waits for that only a key answers (lib/home.js)
const WAIT_EVENTS = Object.freeze({ status: 'own', 'main-orb': 'main' });   // the bus events that may change a wait, by whose
const JSON_TYPE = 'application/json; charset=utf-8';
const SAY = Object.freeze({
  gone: 'That orb is not open any more.', noMain: 'The main orb is not running.', theirs: 'A teammate\'s terminal stays on their computer.',
  noTaps: 'The phone cannot show this orb\'s terminal just now.', site: 'The phone page answers only to itself.',
  here: 'Two terminals are open on this phone already, so close one first.',      // PER_PHONE
  many: 'Four terminals are open on your phones already, so close one first.',     // STREAMS_MAX
  privateText: 'This message holds something private, so it shows only on the computer.',
  keys: 'Keys for the terminal come as text of at most 16 KB.', grid: 'A terminal size is two whole numbers that fit a screen.',
  fast: 'Keys are coming too fast, so the phone waits a moment.', noDoor: 'The phone cannot type into this orb\'s terminal just now.',
  off: 'Claude Code is not running in this orb, so nothing was typed.', mainOff: 'The main orb\'s Claude Code is not running, so nothing was typed.',
  notShown: 'The terminal is not open on this phone, so its size stays as it is.', json: 'Keys and sizes come as JSON.',
});

/** The four routes, as the listener lists its routes: the feed and the terminal's stream to read, its keys and size to post. */
const ROUTES = Object.freeze([{ method: 'GET', path: '/api/phone/orb/<id>/feed' }, { method: 'GET', path: '/api/phone/orb/<id>/term' },
  { method: 'POST', path: '/api/phone/orb/<id>/keys' }, { method: 'POST', path: '/api/phone/orb/<id>/size' }].map(r => Object.freeze(r)));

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
 * @returns {{name: 'orbFeed'|'orbTerm'|'orbKeys'|'orbSize', by: 'cookie', orb: string}|null}
 */
function match(method, pathname) {
  const m = Object.hasOwn(NAMES, method) ? ORB_ROUTE.exec(str(pathname)) : null;
  const name = m ? NAMES[method][m[2]] : '';
  return name ? { name, by: 'cookie', orb: m[1] } : null;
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

// A "you" line's words with its line breaks (TB decision 2; lib/plain-feed.js clipLines), or '' when it looks secret, judged
// with its line breaks and as one line, so a line break never hides a key; paths cut on every line.
const oneLine = s => str(s).replace(/\s+/g, ' ').trim();
function lineWords(s, n) {
  const raw = str(s);
  if (!raw || looksSecretBut(raw) || looksSecretBut(oneLine(raw))) return '';
  const text = clipLines(stripPaths(raw), n);
  return looksSecretBut(text) || looksSecretBut(oneLine(text)) ? '' : text;
}

// Whole words with their paragraphs (the main orb's answers, "you" lines and Earlier), or a sentence in their place when
// they look secret, judged with their line breaks and as one line, so a line break never hides a key.
const secretWhole = t => looksSecretBut(t) || looksSecretBut(oneLine(t));
function whole(s, n) {
  const raw = str(s).replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';
  if (secretWhole(raw)) return SAY.privateText;
  const text = stripPaths(raw).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (secretWhole(text)) return SAY.privateText;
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
  you: (i, w) => ({ text: w ? whole(i.text, SIZE.whole) : lineWords(i.text, SIZE.you), ...(WHO.test(str(i.who)) ? { who: i.who } : {}) }),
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
 * until the response drains, and then resync() sends what the reader needs to catch up. A write that fails (the phone
 * went away without closing) calls onError, once.
 * @param {object} res the response
 * @param {{highWater?: number, resync?: () => void, onError?: () => void}} [opts]
 * @returns {{send: (event: string, data: *) => void, comment: (text: string) => void, behind: () => boolean}}
 */
function streamWriter(res, opts = {}) {
  const highWater = Number.isFinite(opts.highWater) && opts.highWater > 0 ? opts.highWater : HIGH_WATER;
  const resync = typeof opts.resync === 'function' ? opts.resync : () => {};
  const onError = typeof opts.onError === 'function' ? opts.onError : () => {};
  let behind = false;
  function fallBehind() {
    behind = true;
    res.once('drain', () => { behind = false; if (!res.writableEnded) resync(); });
  }
  function put(text) {
    if (res.writableEnded || behind) return;
    if (res.writableLength > highWater) { fallBehind(); return; }
    try { res.write(text, err => { if (err) onError(); }); } catch { onError(); }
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

// ---------- what a terminal waits for (PX decision 4) ----------

/**
 * What an orb's terminal waits for that only a key answers, from its status: 'keys' (a menu, a permission or a dialog
 * that may still be up), 'picker' (a picker, such as the one /model opens) or '' (a question asked in words takes words).
 * @param {object} status the orb's status.json
 * @returns {''|'keys'|'picker'}
 */
function keyWaitOf(status) {
  if (!isObj(status)) return '';
  if (status.state === 'keys' || status.waiting === 'keys') return 'keys';
  if (!waitsOnMenu(status)) return '';
  return status.waiting === 'question' ? 'picker' : 'keys';
}

// What the orb's terminal waits for now: the main orb's from its own state, your own orb's from its status file; a
// Claude Code that is not running waits for nothing, whatever its last status said.
function waitFor(d, orb) {
  if (orb === MAIN) {
    const hub = hubOf(d.ctx);
    let st = null;
    try { st = hub && typeof hub.state === 'function' ? hub.state() : null; } catch (e) { d.reportOnce(`The phone could not read what the main orb waits for (${why(e)}).`); }
    const waiting = isObj(st) && st.running !== false ? str(st.waiting) : '';
    return MAIN_KEY_WAITS.includes(waiting) ? waiting : '';
  }
  const rec = ownRec(d.ctx, orb);
  const dir = rec && rec.term ? str(rec.dir) : '';
  return path.isAbsolute(dir) ? keyWaitOf(atomic.readJson(path.join(dir, 'status.json'), null)) : '';
}

// Each stream whose orb a bus event names looks again: a status names your own orb, main-orb the main orb.
function heard(d, whose, rec) {
  const named = c => (whose === 'main' ? c.orb === MAIN : c.orb !== MAIN && isObj(rec) && rec.orbId === c.orb);
  [...d.streams].filter(named).forEach(c => { c.tellWait(); c.tellMeter(); });
}

function hearWaits(d) {
  const bus = isObj(d.ctx.bus) && typeof d.ctx.bus.on === 'function' ? d.ctx.bus : null;
  if (!bus) return [];
  return Object.entries(WAIT_EVENTS).flatMap(([event, whose]) => {
    try { const off = bus.on(event, rec => heard(d, whose, rec)); return typeof off === 'function' ? [off] : []; } catch { return []; }
  });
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

// The phone lets go of a terminal's size when its last stream of that terminal closes.
function letGo(d, client) {
  const sizes = sizesOf(d.ctx);
  const another = [...d.streams].some(c => c !== client && c.device === client.device && c.key === client.key);
  if (sizes && client.key && !another) { try { sizes.left(client.key, client.device); } catch (e) { d.reportOnce(`The phone could not give a terminal its size back (${why(e)}).`); } }
}

function openStream(d, { req, res, tap, device, key, orb, meter }) {
  res.writeHead(200, { ...SSE, ...d.security });
  res.write(`retry: ${RETRY_MS}\n\n`);
  // wait: what the phone was last told the terminal waits for ('' until told, and again after each replay); run: this
  // start of Claude Code as the tap said it; meter: the meter's JSON last sent ('' after each replay, so it is resent)
  const client = { device: device.id, key, orb, wait: '', ended: false, run: { running: false, startedAt: 0 }, meter: '', soon: null };
  let masker = null;
  const replay = () => {
    const r = replayOf(tap);
    client.run = { running: r.running, startedAt: r.startedAt };
    writer.send('replay', r);
    client.wait = '';
    client.tellWait();
    client.meter = '';
    client.tellMeter();
  };
  // A ping or a piece that cannot be written ends the stream, so its phone lets go of the terminal's size at once.
  const writer = streamWriter(res, { highWater: d.highWater, resync: () => { masker.drop(); replay(); }, onError: () => { if (typeof client.end === 'function') client.end(); } });
  masker = createMasker({ onOut: text => writer.send('data', { d: text }), setTimeout: d.setTimeout, clearTimeout: d.clearTimeout });
  const told = (event, data) => { masker.flush(); writer.send(event, data); };
  const offs = listenTap(tap, {
    data: piece => { masker.push(str(piece)); client.meterSoon(); },
    // a start or an exit clears the phone's wait (web/phone-term.js), so after a start it is said afresh
    started: e => {
      const startedAt = num(isObj(e) ? e.startedAt : 0);
      client.run = { running: true, startedAt };
      told('started', { startedAt });
      client.wait = '';
      client.tellWait();
      client.tellMeter();
    },
    exit: e => {
      client.run = { ...client.run, running: false };
      told('exit', { code: isObj(e) && Number.isFinite(e.code) ? e.code : null });
      client.wait = '';
      client.tellMeter();
    },
    resize: g => told('resize', gridOf(g)),
    gone: () => { told('gone', {}); client.end(); },
  });
  client.ping = () => writer.comment('ping');
  client.tellWait = () => {
    if (client.ended) return;
    const now = waitFor(d, orb);
    if (now === client.wait) return;
    client.wait = now;
    writer.send('wait', { wait: now });
  };
  // The status line's facts, only on a stream that asked, and only when they changed.
  client.tellMeter = () => {
    if (client.ended || !meter) return;
    const now = d.meters.look(d.ctx, orb, client.run);
    const text = JSON.stringify(now);
    if (text === client.meter) return;
    client.meter = text;
    writer.send('meter', now);
  };
  client.meterSoon = () => {
    if (client.ended || !meter || client.soon !== null) return;
    client.soon = d.setTimeout(() => { client.soon = null; client.tellMeter(); }, METER_MS);
  };
  client.end = () => {
    if (client.ended) return;
    client.ended = true;
    if (client.soon !== null) d.clearTimeout(client.soon);
    client.soon = null;
    offs.forEach(off => { try { off(); } catch { /* already gone */ } });
    masker.close();
    d.streams.delete(client);
    letGo(d, client);
    if (!res.writableEnded) res.end();
    if (!d.streams.size) stopTimers(d);
  };
  d.streams.add(client);
  req.on('close', client.end);
  res.on('error', () => client.end());
  startTimers(d);
  replay();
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
  return openStream(d, { req, res, tap: found.tap, device, key: sizeKey(d, route.orb), orb: route.orb, meter: query.get('meter') === '1' });
}

// ---------- keys and size (PT decisions 2 and 3) ----------

const sizesOf = ctx => (isObj(ctx.termSize) && ['typed', 'phone', 'left'].every(k => typeof ctx.termSize[k] === 'function') ? ctx.termSize : null);
// The key an orb's terminal goes by in lib/term-size.js: the main orb's, or your own orb's; '' for any other.
function sizeKey(d, id) {
  if (id === MAIN) return termSize.MAIN;
  return termSize.keyOf(ownRec(d.ctx, id));
}
const WHY_STATUS = Object.freeze({ none: 404, off: 409, grid: 400, keys: 400 });

// What a refusal from lib/term-size.js says to the phone.
function refusal(d, res, why, main) {
  const words = { none: SAY.gone, off: main ? SAY.mainOff : SAY.off, grid: SAY.grid, keys: SAY.keys }[why] || SAY.noDoor;
  return d.send(res, WHY_STATUS[why] || 503, { error: words });
}

// The checks every key and size post passes: JSON from the page itself (its own Origin, which a browser always sends
// with a post), your own orb or the main orb, the phone's own budget: its posts, and its keys' bytes (a phone that
// leaves has a loose limit of its own, so it is heard even when its keys spent the budget). A post refused here is
// answered, and the handler stops (done).
const answered = () => ({ done: true });
const isJson = req => /^application\/json\b/i.test(str(req.headers['content-type']));
const leaving = (route, body) => route.name === 'orbSize' && isObj(body) && body.leave === true;
const keyBytes = (route, body) => (route.name === 'orbKeys' && isObj(body) && typeof body.d === 'string' ? Buffer.byteLength(body.d, 'utf8') : 0);
// Whether the phone's budget lets this post through.
function withinBudget(d, route, body, device) {
  if (leaving(route, body)) return d.leaves.take(device.id);
  if (!d.posts.take(device.id)) return false;
  const bytes = keyBytes(route, body);
  return bytes === 0 || d.bytes.take(device.id, bytes);
}
function doorFor(d, { req, res, query, route, device, body }) {
  if (!str(req.headers.origin) || fromElsewhere(d, req)) return answered(d.send(res, 403, { error: SAY.site }));
  if (!isJson(req)) return answered(d.send(res, 415, { error: SAY.json }));
  const owner = str(query.get('owner'));
  if (owner && owner !== personOf(d.ctx)) return answered(d.send(res, 403, { error: SAY.theirs }));
  if (!withinBudget(d, route, body, device)) return answered(d.send(res, 429, { error: SAY.fast }));
  const main = route.orb === MAIN;
  if (main && !hubOf(d.ctx)) return answered(d.send(res, 503, { error: SAY.noMain }));
  const key = sizeKey(d, route.orb);
  if (!key) return answered(d.send(res, 404, { error: SAY.gone }));
  const sizes = sizesOf(d.ctx);
  if (!sizes) return answered(d.send(res, 503, { error: SAY.noDoor }));
  if (!isObj(body)) return answered(d.send(res, 400, { error: route.name === 'orbKeys' ? SAY.keys : SAY.grid }));
  return { sizes, key, main };
}

const gridIn = b => (b.cols === undefined && b.rows === undefined ? null : { cols: b.cols, rows: b.rows });
// Whether this phone shows that terminal now: only then may it take the size (its stream closing gives it back).
const shows = (d, device, key) => [...d.streams].some(c => c.device === device.id && c.key === key);

function keysRoute(d, args) {
  const at = doorFor(d, args);
  if (at.done) return undefined;
  const { body, res, device } = args;
  if (typeof body.d !== 'string' || !body.d) return d.send(res, 400, { error: SAY.keys });
  const grid = gridIn(body);
  if (grid && !termSize.phoneGrid(grid)) return d.send(res, 400, { error: SAY.grid });
  const r = at.sizes.typed(at.key, device.id, body.d, shows(d, device, at.key) ? grid : null);
  return r.ok ? d.send(res, 200, { ok: true }) : refusal(d, res, r.why, at.main);
}

function sizeRoute(d, args) {
  const at = doorFor(d, args);
  if (at.done) return undefined;
  const { body, res, device } = args;
  if (body.leave === true) { at.sizes.left(at.key, device.id); return d.send(res, 200, { ok: true }); }
  const grid = termSize.phoneGrid(gridIn(body));
  if (!grid) return d.send(res, 400, { error: SAY.grid });
  if (!shows(d, device, at.key)) return d.send(res, 409, { error: SAY.notShown });
  const r = at.sizes.phone(at.key, device.id, grid);
  return r.ok ? d.send(res, 200, { ok: true, cols: r.cols, rows: r.rows }) : refusal(d, res, r.why, at.main);
}

// One ping for every stream now and then (each also ends the leases of phones that posted nothing for a minute,
// lib/term-size.js expire), and a look at the paired phones: a phone removed in Covort loses its streams.
function watch(d) {
  const data = readPhone(d.file, d.reportOnce);
  if (data.unreadable) return;   // the next look decides: a passing error ends no phone's stream
  const paired = new Set(data.devices.map(x => x.id));
  [...d.streams].filter(c => !paired.has(c.device)).forEach(c => c.end());
  [...d.streams].forEach(c => { c.tellWait(); c.tellMeter(); });
}

// The phones whose size lease ran out let go; the computer gets its own size back.
function expireHolds(d) {
  const sizes = sizesOf(d.ctx);
  if (!sizes || typeof sizes.expire !== 'function') return;
  try { sizes.expire(); } catch (e) { d.reportOnce(`The phone could not give a terminal its size back (${why(e)}).`); }
}

function startTimers(d) {
  if (d.timers) return;
  d.timers = { ping: d.setInterval(() => { [...d.streams].forEach(c => c.ping()); expireHolds(d); }, d.pingMs), watch: d.setInterval(() => watch(d), d.watchMs),
    offs: hearWaits(d) };
}

function stopTimers(d) {
  if (!d.timers) return;
  d.clearInterval(d.timers.ping);
  d.clearInterval(d.timers.watch);
  d.timers.offs.forEach(off => { try { off(); } catch { /* already gone */ } });
  d.timers = null;
}

/**
 * The phone's orb routes, for one phone listener.
 * @param {{ctx: object, file: string, send: Function, origins: () => string[], stateFor: (space: string) => object,
 *   taps?: {tap: Function}|null, security?: object, reportOnce?: (line: string) => void, pingMs?: number, watchMs?: number,
 *   highWater?: number, now?: () => number, setInterval?: Function, clearInterval?: Function, setTimeout?: Function,
 *   clearTimeout?: Function}} deps send is the listener's JSON answer; origins its own origins; stateFor the state a
 *   phone sees; taps the sub orbs' terminals (lib/term-taps.js); now the clock of the keys' budget
 * @returns {{feed: Function, term: Function, keys: Function, size: Function, close: () => void, streams: () => number}}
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
    streams: new Set(), timers: null, meters: createMeterReader(),
  };
  const clock = typeof x.now === 'function' ? x.now : Date.now;
  const limit = max => auth.rateLimiter({ max, windowMs: POSTS.windowMs, maxKeys: POSTS.phones, now: clock });
  d.posts = limit(POSTS.max);
  d.bytes = limit(KEY_BYTES);
  d.leaves = limit(LEAVES);
  return {
    feed: args => feed(d, args),
    term: args => term(d, args),
    keys: args => keysRoute(d, args),
    size: args => sizeRoute(d, args),
    close() { [...d.streams].forEach(c => c.end()); stopTimers(d); },
    streams: () => d.streams.size,
  };
}

module.exports = { createOrbRoutes, match, phoneFeed, webLinks, streamWriter, keyWaitOf, waitFor, sizeKey, ROUTES, SAY, MAIN, STREAMS_MAX, PER_PHONE, FEED_BYTES };
