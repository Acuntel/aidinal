'use strict';
// The remote's routes (RM.md 4.2): a route module for the phone listener (lib/phone-server.js), which has already
// refused Funnel, checked the Host, let in only a paired device's cookie, checked Origin on every POST and capped the
// body at 16 KB. Every route here adds, before anything is looked up: another site refused by its Origin or by
// Sec-Fetch-Site cross-site or same-site (403), a POST only as JSON (415) with a group of fields (400), limits per
// device (429: 60 writes and 240 reads a minute in all, 4 new orbs, 2 downloads, 6 suggestions and 30 Context reads a
// minute, one Check again every 10 s), and every id and word checked by its shape (400). Answers are no-store with
// nosniff and no referrer, and an unchanged GET answers 304 to its ETag. No GET changes anything.
//   R1, R2   Settings: one group's rows, and a change through ctx.settingsApi (lib/remote-settings.js)
//   R3       the Commands list            R4, R5   the Context list and one part of a file, read-only
//   R6       the models for New orb       R7       a new orb              R8   a local model's download
//   R9, R10  an orb's model and a switch  R11, R12 its account and a switch (not the main orb's)
//   R13      Stop                         R14      Close, asked first (never the main orb)
//   R15, R16 a teammate's orb: Start my own, and Suggest
//   R19      the main orb's space and view                       R20  start an orb's Claude Code again
// Orbs go through the orbs module (RM2's lib/remote-orbs.js, deps.orbs in tests). Bus 'config' and 'settings' become
// one event-stream event 'settings' {at}, a moment later, through the listener's broadcast.
const os = require('os');
const crypto = require('crypto');
const auth = require('./auth');
const mailbox = require('./mailbox');
const paths = require('./paths');
const { HIDDEN } = require('./needs');
const { GROUPS } = require('./settings-model');
const remoteSettings = require('./remote-settings');
const remoteLate = require('./remote-late');

const MAIN = 'main';
const ORB = /^[A-Za-z0-9_-]{1,80}$/;
const MODEL = /^[A-Za-z0-9._-]{1,40}$/;
const SPACE = /^[a-z0-9-]{1,40}$/;
const CONTEXT_ID = /^[a-f0-9]{12}$/;
const PART = /^\d{1,4}$/;
const ACCOUNT = /^[a-z0-9][a-z0-9-]{0,40}$/;          // lib/accounts.js ID
const PERSONAL = 'personal';
const VIEWS = Object.freeze(['everyone', 'mine']);
const GROUP_IDS = Object.freeze(GROUPS.map(g => g.id));
const WORDS_MAX = 2000;
const SUGGEST_MAX = Number.isInteger(mailbox.LIMITS && mailbox.LIMITS.text) ? mailbox.LIMITS.text : 600;
const RUNS_AS_COMMAND = /^[!/]/;
const LINE_BREAKS = /[\u0000-\u001f\u007f]/;
const COALESCE_MS = 100;
const MINUTE_MS = 60 * 1000;
const CHECK_MS = 10 * 1000;
const LIMITS = Object.freeze({ writes: [60, MINUTE_MS], reads: [240, MINUTE_MS], context: [30, MINUTE_MS], orbs: [4, MINUTE_MS], pulls: [2, MINUTE_MS], suggests: [6, MINUTE_MS], check: [1, CHECK_MS] });
const HEADERS = Object.freeze({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
const SENT = Symbol('sent');

const SAY = Object.freeze({
  site: 'The phone page answers only to itself.', json: 'Send it as JSON.', body: 'The request needs a group of fields.',
  writes: 'This device made too many changes in a minute, so wait a moment and try again.',
  reads: 'This device asked too often in a minute, so wait a moment and try again.',
  context: 'Context was read too often from this device in a minute, so wait a moment and try again.',
  orbs: 'Four new orbs a minute is the most from one device, so wait a moment and try again.',
  pulls: 'Two downloads a minute is the most from one device, so wait a moment and try again.',
  suggests: 'Six suggestions a minute is the most from one device, so wait a moment and try again.',
  check: 'Tailscale was asked a moment ago, so wait ten seconds before Check again.',
  orb: 'That is not an orb id.', model: 'That model is not one Covort has.', space: 'That space is not on this computer.',
  view: 'The view is Everyone or Only mine.', group: 'Settings has five groups: account, preferences, devices, workspace and context.',
  contextId: 'That is not a file from the Context list.', part: 'A part is a whole number from 0 to 9999.',
  person: 'That is not a teammate.', peerOrb: 'That is not a teammate\'s orb.', account: 'That is not an account.',
  confirm: 'Confirm is either sent as true or left out.', from: 'Start my own needs the teammate, the orb and the space it came from.',
  empty: 'Type a message first.', long: 'A message holds at most 2,000 characters.', longSuggest: `A suggestion holds at most ${SUGGEST_MAX} characters.`,
  command: 'Words that start with ! or / run as a command, so type them on the computer.',
  hidden: 'This message holds a control or hidden character, so it was not sent.',
  mainAccount: 'The main orb moves to another account from its usage-limit line in Needs you.',
  mainClose: 'The main orb never closes.', mainStart: 'The main orb starts its Claude Code again on the computer.',
  noSettings: 'Settings are not ready on the computer yet, so try again in a moment.',
  noContext: 'Context is not ready on the computer yet, so try again in a moment.',
  noOrbs: 'Orbs cannot be reached from here just now, so try again in a moment.',
  failed: 'Something went wrong in Covort. Try again.',
});

/** Every route this module answers, as the listener lists its routes. */
const ROUTES = Object.freeze([
  ['GET', '/api/phone/settings'], ['POST', '/api/phone/settings'], ['GET', '/api/phone/commands'], ['GET', '/api/phone/context'],
  ['GET', '/api/phone/context/<id>'], ['GET', '/api/phone/models'], ['POST', '/api/phone/orbs'], ['POST', '/api/phone/models/<id>/pull'],
  ['GET', '/api/phone/orb/<id>/model'], ['POST', '/api/phone/orb/<id>/model'], ['GET', '/api/phone/orb/<id>/account'], ['POST', '/api/phone/orb/<id>/account'],
  ['POST', '/api/phone/orb/<id>/stop'], ['POST', '/api/phone/orb/<id>/close'], ['POST', '/api/phone/orb/<id>/start'],
  ['GET', '/api/phone/peer/<owner>/<orb>/start'], ['POST', '/api/phone/peer/<owner>/<orb>/suggest'], ['POST', '/api/phone/main/space'],
].map(([method, path]) => Object.freeze({ method, path })));

const EXACT = Object.freeze({
  'GET /api/phone/settings': 'rmSettings', 'POST /api/phone/settings': 'rmSettingsSet', 'GET /api/phone/commands': 'rmCommands',
  'GET /api/phone/context': 'rmContext', 'GET /api/phone/models': 'rmModels', 'POST /api/phone/orbs': 'rmOrbStart', 'POST /api/phone/main/space': 'rmMainSpace',
});
const ORB_GET = Object.freeze({ model: 'rmOrbModel', account: 'rmOrbAccount' });
const ORB_POST = Object.freeze({ model: 'rmOrbModelSet', account: 'rmOrbAccountSet', stop: 'rmOrbStop', close: 'rmOrbClose', start: 'rmOrbStartAgain' });
// A segment is matched loosely and checked by its handler, so a bad id is 400 rather than 404.
const PATTERNS = Object.freeze([
  ['GET', /^\/api\/phone\/context\/([^/]{1,120})$/, m => ({ name: 'rmContextRead', id: m[1] })],
  ['POST', /^\/api\/phone\/models\/([^/]{1,120})\/pull$/, m => ({ name: 'rmModelPull', id: m[1] })],
  ['GET', /^\/api\/phone\/orb\/([^/]{1,120})\/(model|account)$/, m => ({ name: ORB_GET[m[2]], id: m[1] })],
  ['POST', /^\/api\/phone\/orb\/([^/]{1,120})\/(model|account|stop|close|start)$/, m => ({ name: ORB_POST[m[2]], id: m[1] })],
  ['GET', /^\/api\/phone\/peer\/([^/]{1,80})\/([^/]{1,120})\/start$/, m => ({ name: 'rmPeerStart', owner: m[1], orb: m[2] })],
  ['POST', /^\/api\/phone\/peer\/([^/]{1,80})\/([^/]{1,120})\/suggest$/, m => ({ name: 'rmPeerSuggest', owner: m[1], orb: m[2] })],
]);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : ''), list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const refuse = (status, error) => ({ status, body: { error } }), ok = body => ({ status: 200, body });
const keysIn = view => list(isObj(view) ? view.sections : null).flatMap(s => list(isObj(s) ? s.rows : null)).map(r => (isObj(r) ? str(r.key) : ''));

/**
 * The route a request names, or null.
 * @param {string} method
 * @param {string} pathname
 * @returns {{name: string, by: 'cookie', id?: string, owner?: string, orb?: string}|null}
 */
function match(method, pathname) {
  if (typeof pathname !== 'string') return null;
  const key = `${method} ${pathname}`;
  if (Object.hasOwn(EXACT, key)) return { name: EXACT[key], by: 'cookie' };
  for (const [m, re, make] of PATTERNS) {
    const got = m === method ? re.exec(pathname) : null;
    if (got) return { ...make(got), by: 'cookie' };
  }
  return null;
}

// ---------- checks by shape ----------

const knownModel = (ctx, id) => MODEL.test(str(id)) && list(isObj(ctx.cfg) ? ctx.cfg.models : []).some(m => isObj(m) && m.id === id);
const spacesOf = ctx => [PERSONAL, ...list(isObj(ctx.config) ? ctx.config.workspaces : []).filter(w => isObj(w) && SPACE.test(str(w.id))).map(w => w.id)];
const knownSpace = (ctx, id) => SPACE.test(str(id)) && spacesOf(ctx).includes(id);

// Why words cannot be typed, or '': one plain line of 1 to max characters, not a command (the say route's checks).
function wordsProblem(raw, max, longSay) {
  const text = str(raw).trim();
  if (!text) return SAY.empty;
  if (text.length > max) return longSay;
  if (RUNS_AS_COMMAND.test(text)) return SAY.command;
  return LINE_BREAKS.test(text) || HIDDEN.test(text) ? SAY.hidden : '';
}

function fromOf(ctx, f) {
  if (!isObj(f) || !mailbox.PERSON.test(str(f.owner)) || !paths.isOrbId(f.orb) || !knownSpace(ctx, f.space)) return { error: SAY.from };
  return { owner: f.owner, orb: f.orb, space: f.space };
}

// R7's body, only its checked fields; a blank first message or account is none.
function startBody(ctx, b) {
  if (!knownModel(ctx, b.model)) return { error: SAY.model };
  const text = typeof b.text === 'string' && !b.text.trim() ? '' : b.text;
  const problem = text === undefined || text === '' ? '' : wordsProblem(text, WORDS_MAX, SAY.long);
  if (problem) return { error: problem };
  if (b.account !== undefined && b.account !== '' && !ACCOUNT.test(str(b.account))) return { error: SAY.account };
  if (b.space !== undefined && !knownSpace(ctx, b.space)) return { error: SAY.space };
  const from = b.from === undefined ? null : fromOf(ctx, b.from);
  if (from && from.error) return from;
  return { body: { model: b.model, ...(text ? { text: text.trim() } : {}), ...(b.account ? { account: b.account } : {}),
    ...(b.space !== undefined ? { space: b.space } : {}), ...(from ? { from } : {}) } };
}

// An orb's id from the path: your own orb by its shape, or the main orb where the route takes it.
function withOrb(route, mainSay, go) {
  if (route.id === MAIN) return mainSay ? refuse(403, mainSay) : go(MAIN);
  return ORB.test(str(route.id)) ? go(route.id) : refuse(400, SAY.orb);
}

function withPeer(route, go) {
  if (!mailbox.PERSON.test(str(route.owner))) return refuse(400, SAY.person);
  return paths.isOrbId(route.orb) ? go(route.owner, route.orb) : refuse(400, SAY.peerOrb);
}

// ---------- what each route does ----------

const settingsApi = d => (isObj(d.ctx.settingsApi) ? d.ctx.settingsApi : null);
const contextOf = d => (isObj(d.ctx.contextView) && typeof d.ctx.contextView.list === 'function' && typeof d.ctx.contextView.read === 'function' ? d.ctx.contextView : null);

// An orbs module answer as it is sent, or 500 when it is not one.
function answerOf(d, name, r) {
  if (isObj(r) && Number.isInteger(r.status) && r.status >= 200 && r.status <= 599 && isObj(r.body)) return r;
  d.reportOnce(`The remote's ${name} gave an answer it cannot send.`);
  return refuse(500, SAY.failed);
}

async function viaOrbs(d, name, ...args) {
  const fn = isObj(d.orbs) && typeof d.orbs[name] === 'function' ? d.orbs[name] : null;
  return fn ? answerOf(d, name, await fn(d.ctx, ...args)) : refuse(503, SAY.noOrbs);
}

// One group's rows, with the sentence of any change this device made there that went on past its answer and did not take.
async function settingsGet(d, { query, device }) {
  const group = query.get('group') === null ? GROUP_IDS[0] : query.get('group');
  if (!GROUP_IDS.includes(group)) return refuse(400, SAY.group);
  const api = settingsApi(d);
  if (!api || typeof api.sections !== 'function') return refuse(503, SAY.noSettings);
  const view = d.settingsView.view(await api.sections(), { group, deviceId: device.id, home: d.home, now: d.now });
  const failed = d.late.failed(device.id, keysIn(view));
  return ok(Object.keys(failed).length ? { ...view, failed } : view);
}

// Phone access off closes the listener this answer travels on, so the answer goes first and the save follows it, once
// the answer is sent (or the device went away first: the change was confirmed either way).
async function phoneOff(d, res, o) {
  const allowed = await d.settingsView.check(o);
  if (!allowed.ok) return allowed;
  let saved = false;
  const save = () => {
    if (saved) return;
    saved = true;
    Promise.resolve(d.settingsView.set({ ...o, confirm: true })).then(o.onLate, e => o.onLate(refuse(500, why(e))));
  };
  res.once('finish', save);
  res.once('close', save);
  d.send(res, 200, { ok: true, row: null, at: d.now() }, d.headers);
  return SENT;
}

function settingsSet(d, { res, body, device }) {
  const { key, value, confirm } = body;
  if (key === 'phone.connect.check' && !d.limits.check.take(device.id)) return refuse(429, SAY.check);
  d.late.begin(device.id, key);
  const o = { api: settingsApi(d), key, value, confirm, from: device.name, deviceId: device.id, home: d.home, now: d.now,
    setTimeout: d.setTimeout, clearTimeout: d.clearTimeout, onLate: r => d.late.settle(device.id, key, r) };
  return key === 'phone.enabled' && value === false ? phoneOff(d, res, o) : d.settingsView.set(o);
}

async function commands(d) {
  const api = settingsApi(d);
  if (!api || typeof api.commands !== 'function') return refuse(503, SAY.noSettings);
  return ok(d.settingsView.commandsView(await api.commands(), { home: d.home }));
}

async function contextList(d) {
  const view = contextOf(d);
  return view ? ok(d.settingsView.contextList(await view.list(), { home: d.home })) : refuse(503, SAY.noContext);
}

async function contextRead(d, { query, route }) {
  if (!CONTEXT_ID.test(route.id)) return refuse(400, SAY.contextId);
  const raw = query.get('part');
  if (raw !== null && !PART.test(raw)) return refuse(400, SAY.part);
  const view = contextOf(d);
  if (!view) return refuse(503, SAY.noContext);
  const r = d.settingsView.contextRead(await view.read({ id: route.id, part: raw === null ? 0 : Number(raw) }), { home: d.home });
  return r.error ? refuse(404, r.error) : ok(r);
}

function orbStart(d, { body }) {
  const clean = startBody(d.ctx, body);
  return clean.error ? refuse(400, clean.error) : viaOrbs(d, 'start', clean.body);
}

const modelPull = (d, { route }) => (knownModel(d.ctx, route.id) ? viaOrbs(d, 'pull', route.id) : refuse(400, SAY.model));
const orbModelSet = (d, { route, body }) => withOrb(route, '', id => (knownModel(d.ctx, body.model) ? viaOrbs(d, 'switchModel', id, { model: body.model }) : refuse(400, SAY.model)));
const orbAccountSet = (d, { route, body }) => withOrb(route, SAY.mainAccount, id => (ACCOUNT.test(str(body.account)) ? viaOrbs(d, 'switchAccount', id, { account: body.account }) : refuse(400, SAY.account)));

function orbClose(d, { route, body }) {
  return withOrb(route, SAY.mainClose, id => {
    if (body.confirm !== undefined && body.confirm !== true) return refuse(400, SAY.confirm);
    return viaOrbs(d, 'close', id, body.confirm === true ? { confirm: true } : {});
  });
}

function peerStart(d, { route, query }) {
  const space = query.get('space');
  return withPeer(route, (owner, orb) => (knownSpace(d.ctx, space) ? viaOrbs(d, 'peerStart', owner, orb, space) : refuse(400, SAY.space)));
}

function peerSuggest(d, { route, body }) {
  return withPeer(route, (owner, orb) => {
    const problem = wordsProblem(body.text, SUGGEST_MAX, SAY.longSuggest);
    if (problem) return refuse(400, problem);
    return knownSpace(d.ctx, body.space) ? viaOrbs(d, 'suggest', owner, orb, { text: body.text.trim(), space: body.space }) : refuse(400, SAY.space);
  });
}

function mainSpace(d, { body }) {
  if (!knownSpace(d.ctx, body.space)) return refuse(400, SAY.space);
  if (body.view !== undefined && !VIEWS.includes(body.view)) return refuse(400, SAY.view);
  return viaOrbs(d, 'mainSpace', { space: body.space, ...(body.view !== undefined ? { view: body.view } : {}) });
}

const H = (write, go, limit = '') => Object.freeze({ write, go, limit });
const HANDLERS = Object.freeze({
  rmSettings: H(false, settingsGet), rmSettingsSet: H(true, settingsSet), rmCommands: H(false, commands),
  rmContext: H(false, contextList, 'context'), rmContextRead: H(false, contextRead, 'context'), rmModels: H(false, d => viaOrbs(d, 'modelsView')),
  rmOrbStart: H(true, orbStart, 'orbs'), rmModelPull: H(true, modelPull, 'pulls'),
  rmOrbModel: H(false, (d, { route }) => withOrb(route, '', id => viaOrbs(d, 'modelMenu', id))), rmOrbModelSet: H(true, orbModelSet),
  rmOrbAccount: H(false, (d, { route }) => withOrb(route, '', id => viaOrbs(d, 'accountMenu', id))), rmOrbAccountSet: H(true, orbAccountSet),
  rmOrbStop: H(true, (d, { route }) => withOrb(route, '', id => viaOrbs(d, 'stop', id))), rmOrbClose: H(true, orbClose),
  rmOrbStartAgain: H(true, (d, { route }) => withOrb(route, SAY.mainStart, id => viaOrbs(d, 'startAgain', id))),
  rmPeerStart: H(false, peerStart), rmPeerSuggest: H(true, peerSuggest, 'suggests'), rmMainSpace: H(true, mainSpace),
});

// ---------- the checks every route sits behind, and the answer ----------

const fromElsewhere = (d, req) => !auth.originAllowed(req.headers.origin, d.origins()) || ['cross-site', 'same-site'].includes(str(req.headers['sec-fetch-site']));
const isJson = req => /^application\/json\s*(?:;|$)/i.test(str(req.headers['content-type']).trim());

// The sentence for the first limit this request passes, or ''. A refused request still counts.
function overLimit(d, device, write, extra) {
  const key = isObj(device) && typeof device.id === 'string' ? device.id : '';
  const base = write ? 'writes' : 'reads';
  if (!d.limits[base].take(key)) return SAY[base];
  return extra && !d.limits[extra].take(key) ? SAY[extra] : '';
}

// A GET's answer with its ETag, or 304 when the device has it already. The time it was made is not part of the tag.
function tagged(d, req, res, body) {
  const same = Object.hasOwn(body, 'at') ? { ...body, at: 0 } : body;
  const etag = `"${crypto.createHash('sha256').update(JSON.stringify(same)).digest('hex').slice(0, 16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, ...d.headers });
    return res.end();
  }
  return d.send(res, 200, body, { ...d.headers, etag });
}

function refusal(d, h, args) {
  if (fromElsewhere(d, args.req)) return refuse(403, SAY.site);
  if (h.write && !isJson(args.req)) return refuse(415, SAY.json);
  if (h.write && !isObj(args.body)) return refuse(400, SAY.body);
  const over = overLimit(d, args.device, h.write, h.limit);
  return over ? refuse(429, over) : null;
}

async function run(d, name, h, args) {
  subscribe(d);
  const device = isObj(args.device) ? args.device : { id: '', name: '' };
  const a = { ...args, device, query: args.query instanceof URLSearchParams ? args.query : new URLSearchParams(), route: isObj(args.route) ? args.route : {} };
  let r = refusal(d, h, a);
  if (!r) {
    try { r = await h.go(d, a); } catch (e) {
      d.reportOnce(name.startsWith('rmContext') ? `The remote could not read Context (${name}).` : `The remote's ${name} route failed (${remoteSettings.cleanText(why(e), d.home)}).`);
      r = refuse(500, SAY.failed);
    }
  }
  if (r === SENT) return undefined;
  if (!isObj(r) || !Number.isInteger(r.status) || !isObj(r.body)) r = refuse(500, SAY.failed);
  return !h.write && r.status === 200 ? tagged(d, a.req, a.res, r.body) : d.send(a.res, r.status, r.body, d.headers);
}

// ---------- the settings event ----------

function subscribe(d) {
  if (d.offs) return;
  const bus = isObj(d.ctx.bus) && typeof d.ctx.bus.on === 'function' ? d.ctx.bus : null;
  const on = event => { try { const off = bus.on(event, () => soon(d)); return typeof off === 'function' ? [off] : []; } catch { return []; } };
  d.offs = bus ? [...on('config'), ...on('settings')] : [];
}

// A burst of changes (a write emits config, then settings) is one event a moment later. It carries only the time.
function soon(d) {
  if (d.timer !== null) return;
  d.timer = d.setTimeout(() => { d.timer = null; d.broadcast('settings', { at: d.now() }); }, COALESCE_MS);
}

function unsubscribe(d) {
  (d.offs || []).forEach(off => { try { off(); } catch { /* already gone */ } });
  if (d.timer !== null) d.clearTimeout(d.timer);
  d.offs = null;
  d.timer = null;
}

// The listener's reads and writes a minute for a device, shared with its other route modules, in place of this one's own.
const shared = b => Object.fromEntries(['reads', 'writes'].filter(k => isObj(b) && isObj(b[k]) && typeof b[k].take === 'function').map(k => [k, b[k]]));
// RM2's module, when it is there; without it the orb routes answer 503.
function loadOrbs() {
  try { return require('./remote-orbs'); } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND' && String(e.message).includes('remote-orbs')) return null;
    throw e;
  }
}

/**
 * The remote's routes for one phone listener.
 * @param {{ctx: object, send: (res: object, status: number, body: object, extra?: object) => void, origins: () => string[],
 *   security?: object, broadcast?: (event: string, data: object) => void, reportOnce?: (line: string) => void,
 *   now?: () => number, settingsView?: object, orbs?: object|null, home?: string, setTimeout?: Function,
 *   clearTimeout?: Function}} deps the listener's (RM.md 5) and, for tests, settingsView (lib/remote-settings.js), orbs
 *   (lib/remote-orbs.js), the home folder and the timers
 * @returns {{handlers: Object<string, (args: object) => Promise<void>>, close: () => void}} close stops following the
 *   bus; a request after it follows the bus again, so a listener that opens again keeps its event
 */
function create(deps = {}) {
  const x = isObj(deps) ? deps : {};
  if (!isObj(x.ctx) || typeof x.send !== 'function' || typeof x.origins !== 'function') {
    throw new Error('The remote\'s routes need the shell, a way to answer and the page\'s own origins.');
  }
  const now = typeof x.now === 'function' ? x.now : Date.now;
  const d = {
    ctx: x.ctx, send: x.send, origins: x.origins, now, headers: { ...HEADERS, ...(isObj(x.security) ? x.security : {}) },
    broadcast: typeof x.broadcast === 'function' ? x.broadcast : () => {}, reportOnce: typeof x.reportOnce === 'function' ? x.reportOnce : () => {},
    settingsView: isObj(x.settingsView) ? x.settingsView : remoteSettings, orbs: 'orbs' in x ? x.orbs : loadOrbs(),
    home: typeof x.home === 'string' ? x.home : os.homedir(),
    setTimeout: typeof x.setTimeout === 'function' ? x.setTimeout : setTimeout, clearTimeout: typeof x.clearTimeout === 'function' ? x.clearTimeout : clearTimeout,
    limits: { ...Object.fromEntries(Object.entries(LIMITS).map(([k, [max, windowMs]]) => [k, auth.rateLimiter({ max, windowMs, maxKeys: 64, now })])), ...shared(x.budget) },
    offs: null, timer: null,
  };
  d.late = remoteLate.create({ now, reportOnce: line => d.reportOnce(line), changed: () => soon(d) });
  subscribe(d);
  const handlers = Object.fromEntries(Object.entries(HANDLERS).map(([name, h]) => [name, args => run(d, name, h, args)]));
  return { handlers, close: () => unsubscribe(d) };
}

module.exports = { ROUTES, match, create, SAY, LIMITS };
