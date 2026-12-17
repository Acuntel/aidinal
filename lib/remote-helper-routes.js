'use strict';
// An orb's helpers on the remote (briefs/RM.md R17 and R18): its agents, shells and workflows, each Stop with its own
// words before it is pressed, and a helper's newest output, read-only, all through the viewer part's own functions
// (ctx.sats, lib/sat-control.js), so a Stop pressed on a device does exactly what the viewer's does. A route module for
// the phone listener (lib/phone-server.js), which has already checked Funnel, the Host, a POST's Origin and a paired
// device's cookie. Here a request a browser marks as sent from another site is refused, a POST must be JSON, each
// device makes at most 240 reads and 60 writes a minute, and every id is checked by its shape before anything is looked
// up. Only this computer's own open orbs are reachable: never a teammate's, and the main orb's helpers stay on the
// computer. No read changes anything.
//   GET  /api/phone/orb/<id>/helpers  {v: 1, items: [{id, kind, kindWord, parent, state, running, minutes, model, label,
//        doing, step, terminal, stop: {how, say, offer}}], more}: the first 80, more saying how many others there are
//   POST /api/phone/orb/<id>/helpers/<sat>/stop  {} for that helper's Stop, as the viewer's sat.stop answers (200 when it
//        went, 409 with why and what can be stopped instead); {whole: true} asks to stop the whole orb (409 with ask),
//        {whole: true, confirm: true} stops it, as sat.stopOrb answers, with offer [{kind: 'resume'}] after
//   GET  /api/phone/orb/<id>/helpers/<sat>/transcript  {v: 1, id, kind, live, cut, text, say}: its newest output, at most
//        48 KB from a whole line, never a shell's command, keys masked as the phone's terminal masks them
// Every word of the list is judged as the phone's state judges it (no secret-looking text, paths cut to their last
// part); GET answers carry an ETag, and an unchanged one is answered 304.
const crypto = require('crypto');
const auth = require('./auth');
const { clip, looksSecret, stripPaths } = require('./redact');
const { maskSecrets, DOT } = require('./term-mask');

const ORB_ID = /^[A-Za-z0-9_-]{1,80}$/;
const SAT_ID = /^[A-Za-z0-9_][A-Za-z0-9_:.-]{0,127}$/;          // a helper's id as the status keeps it (parts/36-viewer.js)
const ROUTE = /^\/api\/phone\/orb\/([^/]{1,200})\/helpers(?:\/([^/]{1,400})\/(stop|transcript))?$/;
const MINUTE_MS = 60 * 1000;
const READS_MAX = 240, WRITES_MAX = 60, DEVICES_KEPT = 16;
const ITEMS_MAX = 80;
const TEXT_MAX = 48 * 1024;
const LONE_MIN = 12;                    // a run of key characters this long at the end may be a key still being written
const KINDS = Object.freeze(['agent', 'shell', 'workflow']);
const KIND_WORDS = Object.freeze(['agent', 'shell', 'workflow', 'monitor']);
const STATES = Object.freeze(['running', 'done', 'failed', 'stopped']);
const TERMINALS = Object.freeze(['none', 'transcript', 'live', 'after', 'output']);
const HOWS = Object.freeze(['ask-orb', 'interrupt', 'cannot', 'waiting', 'unsent']);
const OFFERS = Object.freeze(['workflow', 'agent']);
const SIZE = Object.freeze({ label: 240, doing: 240, step: 40, model: 60, say: 300, why: 300 });
const STOP_KEYS = Object.freeze(['whole', 'confirm']);
const SAY = Object.freeze({
  site: 'The phone page answers only to itself.',
  json: 'Send this as JSON.',
  reads: 'This device asked for too much in a minute, so wait a moment and try again.',
  writes: 'This device pressed too much in a minute, so wait a moment and try again.',
  badOrb: 'That orb\'s name is not one Covort gives.',
  badSat: 'That helper\'s name is not one Covort gives.',
  badBody: 'A Stop takes only whole and confirm, each true, and confirm goes only with whole.',
  noSats: 'This orb\'s helpers cannot be reached just now.',
  notOpen: 'That orb is not open on your computer.',
  main: 'The main orb\'s helpers show on the computer.',
  failed: 'Something went wrong in Covort. Try again.',
  report: 'The phone could not reach an orb\'s helpers.',
});

/** The three routes, as the listener lists its routes. */
const ROUTES = Object.freeze([
  { method: 'GET', path: '/api/phone/orb/<id>/helpers' },
  { method: 'POST', path: '/api/phone/orb/<id>/helpers/<sat>/stop' },
  { method: 'GET', path: '/api/phone/orb/<id>/helpers/<sat>/transcript' },
].map(r => Object.freeze(r)));

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const oneOf = (v, all, fallback) => (all.includes(v) ? v : fallback);

/**
 * The helper route a request names, or null. The orb and helper ids come as sent; the handler checks their shape.
 * @param {string} method
 * @param {string} pathname
 * @returns {{name: 'helpers'|'helperStop'|'helperTranscript', by: 'cookie', orb: string, sat: string}|null}
 */
function match(method, pathname) {
  const m = ROUTE.exec(str(pathname));
  if (!m) return null;
  const name = !m[3] ? 'helpers' : m[3] === 'stop' ? 'helperStop' : 'helperTranscript';
  const wants = name === 'helperStop' ? 'POST' : 'GET';
  return method === wants ? { name, by: 'cookie', orb: m[1], sat: m[2] || '' } : null;
}

// ---------- words for the device ----------

// One line, or '' when it looks secret; paths cut to their last part (as lib/phone-orbs.js words).
function words(s, n) {
  const raw = str(s);
  if (!raw || looksSecret(raw)) return '';
  const text = clip(stripPaths(raw), n);
  return looksSecret(text) ? '' : text;
}

function stopView(s) {
  const x = isObj(s) ? s : {};
  const offer = list(x.offer).filter(o => isObj(o) && (o.kind === 'orb' || (OFFERS.includes(o.kind) && SAT_ID.test(str(o.id)))))
    .map(o => (o.kind === 'orb' ? { kind: 'orb' } : { kind: o.kind, id: o.id }));
  return { how: oneOf(x.how, HOWS, 'cannot'), say: words(x.say, SIZE.say), offer };
}

function itemView(i) {
  const state = oneOf(i.state, STATES, 'done');
  return {
    id: i.id, kind: oneOf(i.kind, KINDS, 'agent'), kindWord: oneOf(i.kindWord, KIND_WORDS, oneOf(i.kind, KINDS, 'agent')), parent: SAT_ID.test(str(i.parent)) ? i.parent : '',
    state, running: state === 'running', minutes: count(i.minutes), model: words(i.model, SIZE.model), label: words(i.label, SIZE.label), doing: words(i.doing, SIZE.doing),
    step: words(i.step, SIZE.step), terminal: oneOf(i.terminal, TERMINALS, 'none'), stop: stopView(i.stop),
  };
}

const keyRun = /[A-Za-z0-9_+/=-]+$/;
const mixed = t => /[a-z]/.test(t) && /[A-Z]/.test(t) && /\d/.test(t);

// A helper's output with keys masked in place (lib/term-mask.js); a run of key characters it ends on may be a key still
// being written, so that is masked too.
function maskedText(text) {
  const masked = maskSecrets(text);
  const run = keyRun.exec(masked);
  return run && run[0].length >= LONE_MIN && mixed(run[0]) ? masked.slice(0, run.index) + DOT.repeat(run[0].length) : masked;
}

// The newest TEXT_MAX bytes, from the first whole line in them.
function newest(text) {
  if (Buffer.byteLength(text) <= TEXT_MAX) return { text, cut: false };
  const tail = Buffer.from(text).subarray(-TEXT_MAX).toString('utf8').replace(/^�+/, '');
  const at = tail.indexOf('\n');
  return { text: at >= 0 ? tail.slice(at + 1) : tail, cut: true };
}

function transcriptView(t) {
  const x = isObj(t) ? t : {};
  const last = newest(str(x.text));
  return { v: 1, id: str(x.id), kind: oneOf(x.kind, TERMINALS, 'none'), live: x.live === true, cut: x.cut === true || last.cut, text: maskedText(last.text), say: words(x.say, SIZE.say) };
}

// A Stop's answer with the fields the viewer's sat.stop and sat.stopOrb give, and nothing else.
function stopBody(a) {
  const out = { ok: a.ok === true };
  if (typeof a.how === 'string') out.how = oneOf(a.how, HOWS, 'cannot');
  if (typeof a.did === 'string') out.did = clip(a.did, 20);
  for (const k of ['said', 'why', 'ask']) if (str(a[k])) out[k] = words(a[k], SIZE.why);
  if (a.stopped === true) out.stopped = true;
  if (Array.isArray(a.offer)) out.offer = a.offer.some(o => isObj(o) && o.kind === 'resume') ? [{ kind: 'resume' }] : stopView(a).offer;
  return out;
}

// ---------- answering ----------

const fromElsewhere = (d, req) => !auth.originAllowed(req.headers.origin, d.origins()) || ['cross-site', 'same-site'].includes(str(req.headers['sec-fetch-site']));
const isJson = req => str(req.headers['content-type']).split(';')[0].trim().toLowerCase() === 'application/json';

function sendTagged(d, req, res, body) {
  const text = JSON.stringify(body);
  const etag = `"${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, 'cache-control': 'no-store', ...d.security });
    return res.end();
  }
  return d.send(res, 200, body, { etag });
}

function decoded(raw) {
  try { return decodeURIComponent(raw); } catch { return ''; }
}

// What every route checks first: the site, JSON for a POST, the device's minute, then the ids by their shape, then the
// orb among this computer's own open ones. Answers {rec, sat} or {status, error}.
function admit(d, { req, device, route }) {
  if (fromElsewhere(d, req)) return { status: 403, error: SAY.site };
  const write = req.method === 'POST';
  if (write && !isJson(req)) return { status: 415, error: SAY.json };
  if (!(write ? d.writes : d.reads).take(str(device && device.id))) return { status: 429, error: write ? SAY.writes : SAY.reads };
  if (!ORB_ID.test(route.orb)) return { status: 400, error: SAY.badOrb };
  const sat = route.sat ? decoded(route.sat) : '';
  if (route.sat && !SAT_ID.test(sat)) return { status: 400, error: SAY.badSat };
  const sats = d.ctx.sats;
  if (!isObj(sats) || !['list', 'stop', 'stopOrb', 'transcript'].every(k => typeof sats[k] === 'function')) return { status: 503, error: SAY.noSats };
  if (route.orb === 'main') return { status: 404, error: SAY.main };
  const recs = d.ctx.orbs instanceof Map ? [...d.ctx.orbs.values()] : [];
  const rec = recs.find(r => isObj(r) && r.orbId === route.orb) || null;
  return rec ? { rec, sat, sats } : { status: 404, error: SAY.notOpen };
}

// Runs one of ctx.sats's functions; one that throws is told to the computer once, never sent.
async function safely(d, fn) {
  try { return { got: await fn() }; } catch {
    d.reportOnce(SAY.report);
    return { failed: true };
  }
}

async function helpers(d, args) {
  const a = admit(d, args);
  if (a.error) return d.send(args.res, a.status, { error: a.error });
  const r = await safely(d, () => a.sats.list(a.rec));
  if (r.failed) return d.send(args.res, 500, { error: SAY.failed });
  if (!isObj(r.got) || str(r.got.error)) return d.send(args.res, 404, { error: isObj(r.got) ? words(r.got.error, SIZE.why) : SAY.notOpen });
  const items = list(r.got.items).filter(i => isObj(i) && SAT_ID.test(str(i.id)));
  return sendTagged(d, args.req, args.res, { v: 1, items: items.slice(0, ITEMS_MAX).map(itemView), more: Math.max(0, items.length - ITEMS_MAX) });
}

const stopAsks = body => isObj(body) && Object.keys(body).every(k => STOP_KEYS.includes(k)) && Object.values(body).every(v => v === true) && (body.confirm !== true || body.whole === true);

async function helperStop(d, args) {
  const a = admit(d, args);
  if (a.error) return d.send(args.res, a.status, { error: a.error });
  if (!stopAsks(args.body)) return d.send(args.res, 400, { error: SAY.badBody });
  const whole = args.body.whole === true;
  const r = await safely(d, () => (whole ? a.sats.stopOrb(a.rec, args.body.confirm === true) : a.sats.stop(a.rec, a.sat)));
  if (r.failed || !isObj(r.got)) return d.send(args.res, 500, { error: SAY.failed });
  if (str(r.got.error)) return d.send(args.res, 404, { error: words(r.got.error, SIZE.why) });
  return d.send(args.res, r.got.ok === true ? 200 : 409, stopBody(r.got));
}

async function helperTranscript(d, args) {
  const a = admit(d, args);
  if (a.error) return d.send(args.res, a.status, { error: a.error });
  const r = await safely(d, () => a.sats.transcript(a.rec, a.sat));
  if (r.failed || !isObj(r.got)) return d.send(args.res, 500, { error: SAY.failed });
  if (str(r.got.error)) return d.send(args.res, 404, { error: words(r.got.error, SIZE.why) });
  return sendTagged(d, args.req, args.res, transcriptView(r.got));
}

/**
 * The helper routes for one phone listener (the route module contract in briefs/RM.md section 5).
 * @param {{ctx: object, send: Function, origins: () => string[], security?: object, reportOnce?: (line: string) => void,
 *   now?: () => number}} deps ctx gives orbs and sats (the viewer part); send is the listener's JSON answer
 * @returns {{handlers: {helpers: Function, helperStop: Function, helperTranscript: Function}, close: () => void}}
 */
function create(deps) {
  const x = isObj(deps) ? deps : {};
  if (!isObj(x.ctx) || typeof x.send !== 'function' || typeof x.origins !== 'function') {
    throw new Error('The helper routes need the shell, a way to answer and the page\'s own origins.');
  }
  const now = typeof x.now === 'function' ? x.now : Date.now;
  // The listener's budget a device (shared with its other route modules) when it gives one, else this module's own.
  const limit = (max, key) => (isObj(x.budget) && isObj(x.budget[key]) && typeof x.budget[key].take === 'function' ? x.budget[key]
    : auth.rateLimiter({ max, windowMs: MINUTE_MS, maxKeys: DEVICES_KEPT, now }));
  const d = { ...x, security: isObj(x.security) ? x.security : {}, reportOnce: typeof x.reportOnce === 'function' ? x.reportOnce : () => {},
    reads: limit(READS_MAX, 'reads'), writes: limit(WRITES_MAX, 'writes') };
  return {
    handlers: Object.freeze({ helpers: args => helpers(d, args), helperStop: args => helperStop(d, args), helperTranscript: args => helperTranscript(d, args) }),
    close() { d.reads.reset(); d.writes.reset(); },
  };
}

module.exports = { ROUTES, match, create, SAY, ITEMS_MAX, TEXT_MAX };
