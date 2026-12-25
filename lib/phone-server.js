'use strict';
// The phone's own listener (formats.md "Phone"): one small HTTP server on 127.0.0.1 that tailscale serve publishes
// inside the person's tailnet at https://<MagicDNS name>:<httpsPort>/phone. It answers only its own short route list,
// only to this computer's Host with its port or the MagicDNS name with the HTTPS port, never through Tailscale Funnel,
// and every /api route but pairing only to a paired phone's cookie. Six bad tokens a minute and six refused pairing
// tries a minute, and the rest wait; a body over 16 KB is refused. A device is named by the kind its User-Agent says
// (lib/phone-auth.js deviceName), never by words it sends. Approving goes only through an ask's own route
// (lib/phone-remote.js), for a send, a spend, going live or the screen the guard waits on, shown whole. On a Needs you
// line the phone has the computer's own buttons but a picker's options, a key press and a first start: Yes on a new
// model and Go ahead anyway on an overlap only when the line's detail reaches the phone whole, words only for Answer and
// Reword, and each press through the main orb's own (ctx.hub.press), so its usage line's Switch account moves it; See
// his orb and Open orb open a sheet on the phone and never post. Words starting with ! or / are answered on the computer,
// as Claude Code would run them as a command. A message goes to the main orb, or as a prompt to one of your own orbs.
// The state holds no terminal text, path, account or line data; an ask's exact text is the one thing shown whole. A
// finished line's mock is served with CSP sandbox allow-scripts, so its scripts run in an opaque origin
// (lib/phone-mock.js). The state is made by lib/phone-state.js from the facts gathered here. Other routes come in route
// modules, each {ROUTES, match, create(deps)}: lib/phone-orbs.js (an orb's Plain feed, its terminal, and the keys and
// size a phone gives your own orbs' and the main orb's terminals) is the first, the microphone's (lib/phone-voice.js,
// which reads its own body as a route that says raw) the second, photos and files (lib/phone-uploads.js, raw too, whose
// compose and used the say route calls for a message with files: [id]) the third, and createPhoneServer({modules}) adds
// more. A module's route is matched after the listener's own, let in only by a paired phone's cookie whatever the
// module says, and gets every check above before its handler runs.
// broadcast(event, data) sends one event to every open event stream. Every module shares one budget a device: 240 reads
// and 60 writes a minute in all.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const auth = require('./auth');
const phoneAuth = require('./phone-auth');
const suggest = require('./suggest');
const { HIDDEN } = require('./needs');
const { PEOPLE } = require('./config');
const { readPhone, writePhone, cleanCode } = require('./phone-file');
const remote = require('./phone-remote');
const orbRoutes = require('./phone-orbs');
const voiceRoutes = require('./phone-voice');
const uploadRoutes = require('./phone-uploads');
const stateLib = require('./phone-state');
const { mockOf, createMocks } = require('./phone-mock');
const { safeText } = require('./redact');

const { phoneState, phoneButtons, noteFor, spacesOf, viewIn, ownStatuses, heldOf, memoryOf, NOTES, CHAT_SHOWN, COLOR } = stateLib;

const ROOT = path.join(__dirname, '..');
const LOCAL = '127.0.0.1';
const DEFAULT_HTTPS = 8443;
const STANDARD_HTTPS = 443;
const BODY_MAX = 16 * 1024;
const BAD_MAX = 6, BAD_WINDOW_MS = 60 * 1000;  // six wrong phone keys a minute, and six refused pairing tries
const PING_MS = 10 * 1000, WATCH_MS = 2000, POKE_MS = 100;
const CLIENTS_MAX = 8, DEVICES_MAX = 8;
const SEEN_EVERY_MS = 60 * 1000;
const SAY_MAX = 2000;
const VIEWS = Object.freeze(['everyone', 'mine']);
const PHONE_BUTTONS = Object.freeze(['answer', 'yes', 'no', 'reword', 'dismiss', 'switch-account', 'wait', 'suggest', 'go-ahead', 'start-again']);
const WORDS_BUTTONS = Object.freeze(['answer', 'reword']);   // the only buttons whose words go: typed into an orb with Enter
const BUDGET = Object.freeze({ reads: 240, writes: 60, windowMs: 60 * 1000, devices: 16 });   // a device's minute, for every route module
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const PATH_CHARS = /^\/[A-Za-z0-9._~%!$&'()*+,;=:@/-]*$/;
const EVENT_NAME = /^[a-z][a-z0-9-]{0,31}$/;   // a broadcast's event name: one plain word, so it can never break the stream
const VERSION_MARK = '__SHELL__';
const FALLBACK_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'";
const JS = 'text/javascript; charset=utf-8';
const SECURITY = Object.freeze({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });

const SAY = Object.freeze({
  ...stateLib.SAY, notHere: 'There is nothing here.', origin: 'The phone page answers only to itself.',
  host: 'The phone page answers only on this computer and at its Tailscale name.',
  funnel: 'The phone page answers only inside your tailnet, never through Tailscale Funnel.',
  unreadPhones: 'Covort could not read the list of paired phones just now, so try again in a moment.',
  command: 'Words that start with ! or / run as a command, so type them on the computer.',
  shell: 'Words that start with ! run as a shell command, so type them in the Terminal.',
  hidden: 'This message holds a control or hidden character, so it was not sent.',
  pair: 'Pair this device first: make a code in Covort on the computer and type it here.',
  wait: 'Too many tries with a wrong phone key, so wait a minute and try again.',
  empty: 'Type a message first.', long: 'A message holds at most 2,000 characters.',
  reused: 'That message id already went with other words, so these were not sent.',
  notTaken: 'The main orb did not take that message.', notPhone: 'That button is not one the phone has.',
  computer: 'That button works only on the computer.', gone: 'That line is no longer in the list.', noNeeds: 'The Needs you list is not ready yet.',
  noMock: 'There is no mock for this line.', mockClosed: 'This mock is closed, so open it again from Needs you.',
  bigMock: 'That file is larger than 5 MB, so it opens only on the computer.',
  full: 'Eight phones are paired already, so remove one in Covort on the computer first.',
  watching: 'Too many pages are open on your phones, so close one and try again.', failed: 'Something went wrong in Covort. Try again.',
});

// The shell: the page and the files it loads, none of which holds any data. The terminal's files come from
// node_modules at the paths server.js serves the computer's copy at, and its links addon beside them.
const SHELL = Object.freeze({
  '/phone': ['phone.html', 'text/html; charset=utf-8'], '/phone.js': ['web/phone.js', JS], '/phone-sw.js': ['web/phone-sw.js', JS],
  '/phone.webmanifest': ['web/phone.webmanifest', 'application/manifest+json; charset=utf-8'], '/phone-icon-180.png': ['web/phone-icon-180.png', 'image/png'],
  '/icon.svg': ['icon.svg', 'image/svg+xml; charset=utf-8'], '/x/water.js': ['lib/water.js', JS], '/x/plain-model.js': ['lib/plain-model.js', JS],
  '/x/phone-view.js': ['lib/phone-view.js', JS], '/x/copy.js': ['lib/copy.js', JS], '/web/plain.js': ['web/plain.js', JS], '/web/plain-feed.js': ['web/plain-feed.js', JS],
  '/web/phone-sheet.js': ['web/phone-sheet.js', JS], '/web/phone-term.js': ['web/phone-term.js', JS], '/web/phone-main.js': ['web/phone-main.js', JS],
  '/web/phone-update.js': ['web/phone-update.js', JS], '/web/phone-needs.js': ['web/phone-needs.js', JS], '/web/phone-drops.js': ['web/phone-drops.js', JS],
  '/web/phone-context.js': ['web/phone-context.js', JS], '/web/phone-settings.js': ['web/phone-settings.js', JS], '/web/phone-new.js': ['web/phone-new.js', JS],
  '/web/phone-orb-tools.js': ['web/phone-orb-tools.js', JS], '/web/phone-helpers.js': ['web/phone-helpers.js', JS], '/web/phone-nav-look.js': ['web/phone-nav-look.js', JS],
  '/web/phone-nav.js': ['web/phone-nav.js', JS], '/web/phone-settings-look.js': ['web/phone-settings-look.js', JS], '/web/phone-voice.js': ['web/phone-voice.js', JS],
  '/x/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', JS], '/x/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css; charset=utf-8'],
  '/web/phone-keys.js': ['web/phone-keys.js', JS], '/x/xterm-links.js': ['node_modules/@xterm/addon-web-links/lib/addon-web-links.js', JS],
  '/web/grow.js': ['web/grow.js', JS], '/web/phone-compose.js': ['web/phone-compose.js', JS], '/web/jump.js': ['web/jump.js', JS], '/web/phone-model-chip.js': ['web/phone-model-chip.js', JS],
  '/web/phone-viewport.js': ['web/phone-viewport.js', JS], '/web/phone-term-text.js': ['web/phone-term-text.js', JS],
  '/web/phone-term-pick.js': ['web/phone-term-pick.js', JS], '/web/phone-term-look.js': ['web/phone-term-look.js', JS], '/web/phone-attach.js': ['web/phone-attach.js', JS],
  '/web/phone-term-box.js': ['web/phone-term-box.js', JS], '/web/phone-term-field.js': ['web/phone-term-field.js', JS],
  '/web/phone-term-size.js': ['web/phone-term-size.js', JS], '/web/phone-term-crop.js': ['web/phone-term-crop.js', JS],
  '/web/phone-term-compose.js': ['web/phone-term-compose.js', JS], '/web/phone-term-status.js': ['web/phone-term-status.js', JS],
});

// How each /api route is let in: pairing by its code, a mock's own files by the key its page was opened with (its
// sandbox sends no cookie), and everything else by a paired phone's cookie.
const API = Object.freeze({
  'POST /api/phone/pair': { name: 'pair', by: 'code' },
  'GET /api/phone/state': { name: 'state', by: 'cookie' },
  'GET /api/phone/events': { name: 'events', by: 'cookie' },
  'POST /api/phone/say': { name: 'say', by: 'cookie' },
});
const NEEDS_ROUTE = /^\/api\/phone\/needs\/([A-Za-z0-9_-]{1,80})$/;
const ASK_ROUTE = /^\/api\/phone\/asks\/([0-9a-f]{16})$/;
const MOCK_ROUTE = /^\/api\/phone\/mock\/([A-Za-z0-9_-]{1,80})$/;
const MOCK_FILE_ROUTE = /^\/api\/phone\/mock\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{22})\/(.+)$/;

/** Every route the listener answers with its own route modules (the orb routes). Approving goes only through an ask's own route. */
const ROUTES = Object.freeze([
  ...Object.keys(SHELL).map(p => ({ method: 'GET', path: p })),
  ...Object.keys(API).map(k => ({ method: k.split(' ')[0], path: k.split(' ')[1] })),
  { method: 'POST', path: '/api/phone/needs/<id>' },
  { method: 'POST', path: '/api/phone/asks/<id>' },
  { method: 'GET', path: '/api/phone/mock/<lineId>' },
  { method: 'GET', path: '/api/phone/mock/<lineId>/<key>/<rel>' },
  ...orbRoutes.ROUTES,
].map(r => Object.freeze({ ...r })));

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const isPort = (v, min) => Number.isInteger(v) && v >= min && v <= 65535;

// ---------- gathering the facts from the shell context ----------

const hubOf = ctx => (isObj(ctx.hub) && ['say', 'chat', 'state'].every(k => typeof ctx.hub[k] === 'function') ? ctx.hub : null);
const needsOf = ctx => (isObj(ctx.needs) && typeof ctx.needs.list === 'function' && typeof ctx.needs.act === 'function' ? ctx.needs : null);
const workdirOf = ctx => str(ctx.workdir);

function peersIn(s, space) {
  const context = isObj(s.ctx.context) && typeof s.ctx.context.sources === 'function' ? s.ctx.context : null;
  if (space === 'personal' || !context) return [];
  return list(context.sources()).flatMap(fn => {
    try {
      const got = typeof fn === 'function' ? fn({ key: '', orb: { workspace: space } }) : null;
      return isObj(got) ? list(got.orbs).filter(isObj) : [];
    } catch (e) {
      s.reportOnce(`A part could not tell the phone about teammates' orbs (${why(e)}).`);
      return [];
    }
  });
}

function colorsIn(ctx, space) {
  const people = Object.fromEntries(PEOPLE.map(p => [p.id, p.color]));
  const mail = isObj(ctx.mail) && typeof ctx.mail.peers === 'function' ? ctx.mail : null;
  let peers = [];
  try { peers = mail && space !== 'personal' ? list(mail.peers(space)) : []; } catch { peers = []; }
  return peers.filter(p => isObj(p) && COLOR.test(str(p.color))).reduce((acc, p) => ({ ...acc, [str(p.person)]: p.color }), people);
}

// The main orb's turn, chat, and the space and view its header shows (formats.md 'Main orb chat'), or null without it.
function hubFacts(s) {
  const hub = hubOf(s.ctx);
  if (!hub) return null;
  try {
    const got = hub.state();
    const st = isObj(got) ? got : {};
    return { busy: st.busy === true, chat: list(hub.chat(CHAT_SHOWN)), space: str(st.space), view: VIEWS.includes(st.view) ? st.view : '', waiting: str(st.waiting) };
  } catch (e) {
    s.reportOnce(`The phone could not read the main orb's chat (${why(e)}).`);
    return { busy: false, chat: [], space: '', view: '' };
  }
}

function linesOf(s) {
  const needs = needsOf(s.ctx);
  try { return needs ? list(needs.list()).filter(l => isObj(l) && typeof l.id === 'string') : []; } catch (e) {
    s.reportOnce(`The phone could not read the Needs you list (${why(e)}).`);
    return [];
  }
}

// The space the phone shows: the one it picked, else the one the main orb shows, else the configured one. Its view is
// the main orb's while both show the same space, else that workspace's own setting.
function gather(s, wanted) {
  const config = isObj(s.ctx.config) ? s.ctx.config : {};
  const spaces = spacesOf(config);
  const has = id => spaces.some(x => x.id === id);
  const hub = hubFacts(s);
  const shown = hub && has(hub.space) ? hub.space : '';
  const space = has(wanted) ? wanted : shown || (has(config.space) ? config.space : 'personal');
  const view = hub && hub.view && hub.space === space ? hub.view : viewIn(config, space);
  const lines = linesOf(s);
  const workdir = workdirOf(s.ctx);
  return {
    now: s.now(), person: config.person, spaces, space, view, models: isObj(s.ctx.cfg) ? list(s.ctx.cfg.models) : [],
    own: ownStatuses(s.ctx), peers: peersIn(s, space), colors: colorsIn(s.ctx, space), lines,
    mockable: new Set(lines.filter(l => mockOf(l, workdir)).map(l => l.id)), hub, asks: remote.asksOf(s.ctx, s.reportOnce), held: heldOf(s.ctx),
    memory: memoryOf(s.ctx),   // the low memory line while new work waits on the computer, read-only here
  };
}

// A finished line's mock page in the work folder (lib/phone-mock.js), or ''.
function mockPageOf(s, id) {
  const line = linesOf(s).find(l => l.id === id);
  return line ? mockOf(line, workdirOf(s.ctx)) : '';
}

// ---------- answering ----------

function sendJson(res, status, value, extra = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body), ...SECURITY, ...extra });
  res.end(body);
}

function partsOf(raw) {
  const url = str(raw);
  if (!url.startsWith('/') || url.startsWith('//')) return null;
  const q = url.indexOf('?');
  const pathname = q < 0 ? url : url.slice(0, q);
  if (pathname.length > 2048 || !PATH_CHARS.test(pathname)) return null;
  return { pathname, query: new URLSearchParams(q < 0 ? '' : url.slice(q + 1)) };
}

function matchRoute(method, pathname) {
  if (method === 'GET' && Object.hasOwn(SHELL, pathname)) return { name: 'shell', by: 'none', path: pathname };
  const key = `${method} ${pathname}`;
  if (Object.hasOwn(API, key)) return { ...API[key] };
  const needs = method === 'POST' && NEEDS_ROUTE.exec(pathname);
  if (needs) return { name: 'needs', by: 'cookie', id: needs[1] };
  const asked = method === 'POST' && ASK_ROUTE.exec(pathname);
  if (asked) return { name: 'ask', by: 'cookie', id: asked[1] };
  const mock = method === 'GET' && MOCK_ROUTE.exec(pathname);
  if (mock) return { name: 'mockStart', by: 'cookie', id: mock[1] };
  const file = method === 'GET' && MOCK_FILE_ROUTE.exec(pathname);
  return file ? { name: 'mockFile', by: 'key', id: file[1], key: file[2], rel: file[3] } : null;
}

// A route module's route: the first module that names it with a handler it has, let in only by a paired phone's
// cookie whatever the module says. A module whose match fails names nothing.
function moduleRoute(s, method, pathname) {
  for (let i = 0; i < s.modules.length; i += 1) {
    const m = s.modules[i];
    let r = null;
    try { r = m.match(method, pathname); } catch (e) { s.reportOnce(`A phone route module could not read a request (${why(e)}).`); }
    if (isObj(r) && typeof r.name === 'string' && Object.hasOwn(m.handlers, r.name) && typeof m.handlers[r.name] === 'function') return { ...r, by: 'cookie', module: i };
  }
  return null;
}

const cleanDns = name => { const d = str(name).trim().toLowerCase().replace(/\.$/, ''); return HOST.test(d) ? d : ''; };

function hostsOf(s) {
  const dns = cleanDns(s.dnsName()), https = s.httpsPort();
  return [`${LOCAL}:${s.port}`, ...(dns ? [https === STANDARD_HTTPS ? dns : `${dns}:${https}`] : [])];
}

function originsOf(s) {
  const dns = cleanDns(s.dnsName()), https = s.httpsPort();
  return [`http://${LOCAL}:${s.port}`, ...(dns ? [`https://${dns}${https === STANDARD_HTTPS ? '' : `:${https}`}`] : [])];
}

function shellVersion(s) {
  const h = crypto.createHash('sha256');
  Object.entries(SHELL).filter(([at]) => at !== '/phone-sw.js').forEach(([at, [rel]]) => {
    h.update(at);
    try { h.update(fs.readFileSync(path.join(s.root, rel))); } catch { h.update('missing'); }
  });
  return h.digest('hex').slice(0, 16);
}

// The page's own policy from its meta tag, sent as a header too, where frame-ancestors also works.
function pageCsp(html) {
  const m = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(html);
  return `${m ? m[1].trim().replace(/;\s*$/, '') : FALLBACK_CSP}; frame-ancestors 'none'`;
}

function sendShell(s, res, at) {
  const [rel, type] = SHELL[at];
  let body;
  try { body = fs.readFileSync(path.join(s.root, rel)); } catch { return sendJson(res, 404, { error: SAY.notHere }); }
  const text = at === '/phone' || at === '/phone-sw.js' ? body.toString('utf8') : '';
  const out = at === '/phone-sw.js' ? Buffer.from(text.split(VERSION_MARK).join(shellVersion(s))) : body;
  const page = at === '/phone' ? { 'content-security-policy': pageCsp(text), 'x-frame-options': 'DENY' } : {};
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'content-length': out.length, ...SECURITY, ...page });
  return res.end(out);
}

function markSeen(s, id) {
  try {
    const data = readPhone(s.file, s.reportOnce);
    if (data.unreadable) return;
    writePhone(s.file, { ...data, devices: data.devices.map(d => (d.id === id ? { ...d, lastSeen: s.now() } : d)) });
  } catch (e) { s.reportOnce(`Covort could not note when a phone was last seen (${why(e)}).`); }
}

// The paired phone a request's cookie names, or null. While phone.json cannot be read the answer is unreadable, which
// is never taken for an unpaired phone.
function deviceOf(s, req) {
  const data = readPhone(s.file, s.reportOnce);
  if (data.unreadable) return { unreadable: true, device: null };
  const device = phoneAuth.check(req.headers.cookie, data.devices);
  if (device && s.now() - device.lastSeen > SEEN_EVERY_MS) markSeen(s, device.id);
  return { unreadable: false, device };
}

function refuse(s, res, why = SAY.pair) {
  return s.bad.take('bad') ? sendJson(res, 401, { error: why }) : sendJson(res, 429, { error: SAY.wait });
}

// Six refused pairing tries a minute, as with wrong phone keys; the rest wait before any code is tried or phone.json
// is read, so a device in the tailnet can neither stall Covort with writes nor spend a new code's tries at once.
function pairsLeft(s) {
  const t = s.now();
  s.pairTries = s.pairTries.filter(at => t - at < BAD_WINDOW_MS);
  return s.pairTries.length < BAD_MAX;
}

const sameCode = (a, b) => a.hash === b.hash && a.until === b.until && a.tries === b.tries;

// A refused try counts toward the minute's six, and phone.json is written only when the code's own state changed.
function refusePair(s, res, data, tried, t) {
  s.pairTries = [...s.pairTries, t];
  if (!sameCode(cleanCode(tried.state), data.code)) writePhone(s.file, { ...data, code: tried.state });
  return sendJson(res, phoneAuth.locked(tried.state, t) ? 429 : 400, { error: tried.say });
}

function pair(s, { req, res, body }) {
  if (!pairsLeft(s)) return sendJson(res, 429, { error: SAY.wait });
  const data = readPhone(s.file, s.reportOnce);
  if (data.unreadable) return sendJson(res, 503, { error: SAY.unreadPhones });
  const given = isObj(body) ? body : {};
  const t = s.now();
  const tried = phoneAuth.redeem(data.code, str(given.code), t);
  // A full list keeps the code as it was, so it still works once a phone is removed.
  if (tried.ok && data.devices.length >= DEVICES_MAX) return sendJson(res, 409, { error: SAY.full });
  if (!tried.ok) return refusePair(s, res, data, tried, t);
  const token = phoneAuth.newDeviceToken(s.rng);
  const device = phoneAuth.newDevice({ name: phoneAuth.deviceName(req.headers['user-agent'], { touch: given.touch === true }), token, now: t, rng: s.rng });
  writePhone(s.file, { ...data, devices: [...data.devices, device], code: tried.state });
  return sendJson(res, 200, { ok: true }, { 'set-cookie': phoneAuth.cookieFor(token) });
}

const stateRoute = (s, { res, query }) => sendJson(res, 200, s.stateFor(query.get('space')));

// Claude Code runs words that start with ! as a shell command and words that start with / as a slash command, and no
// Approve sees either, so an answer or a reword in Needs you holds neither (lib/suggest.js isTypable). Your own message
// box may run a slash command, as if typed in that orb's terminal, but never a shell command (PT decision 5).
const runsAsCommand = text => str(text).trim() !== '' && !suggest.isTypable(text);
// Words that can be seen, on one line or more (TB decision 2): a line feed is the only control character a message may
// hold, and an orb gets it inside one bracketed paste, so it never acts as Enter. A tab, a CR, ESC and every other
// control or hidden character are refused (lib/needs.js HIDDEN), so nothing can end that paste early.
const isPlainText = text => !HIDDEN.test(text) && !/\t/.test(text);
// A remote answer (lib/phone-remote.js) as it is sent; one that changed something tells the phones at once.
const answered = (s, res, r) => { if (r.status === 200) s.poke(); return sendJson(res, r.status, r.body); };
const askRoute = (s, { res, body, route }) => answered(s, res, remote.answer(s.ctx, route.id, body));

// A message the phone sends again with the id it went with (Try again after the phone gave up waiting) is answered as
// the first time and typed once (PT decision 4): the ids the say route took, by device and where each message went,
// with the words each went with, for keepMs, at most most of them. An id sent again with other words is refused and
// nothing is typed. An id that is missing or not a short safe token makes a new message.
const SAY_IDS = Object.freeze({ keepMs: 2 * 60 * 1000, most: 200 });
const SAY_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * The ids the say route took, with the answer each got.
 * @param {{now?: () => number}} [o]
 * @returns {{get: (scope: string, id: unknown) => object|null, add: (scope: string, id: unknown, body: object, text?: string) => void,
 *   sameWords: (scope: string, id: unknown, text: string) => boolean, size: () => number}}
 *   scope: the device and where the message went; get gives a copy of the answer kept, or null; sameWords says whether
 *   an id kept went with exactly these words
 */
function createSayMemory(o = {}) {
  const now = isObj(o) && typeof o.now === 'function' ? o.now : Date.now;
  let kept = new Map();
  const keyOf = (scope, id) => (typeof id === 'string' && SAY_ID.test(id) ? `${str(scope)}|${id}` : '');
  const fresh = () => { const t = now(); kept = new Map([...kept].filter(([, v]) => t - v.at <= SAY_IDS.keepMs)); };
  return {
    get(scope, id) {
      const k = keyOf(scope, id);
      if (!k) return null;
      fresh();
      return kept.has(k) ? { ...kept.get(k).body } : null;
    },
    sameWords(scope, id, text) {
      const k = keyOf(scope, id);
      if (!k) return false;
      fresh();
      return kept.has(k) && kept.get(k).text === str(text);
    },
    add(scope, id, body, text = '') {
      const k = keyOf(scope, id);
      if (!k || !isObj(body)) return;
      fresh();
      kept = new Map([...kept, [k, { at: now(), body: { ...body }, text: str(text) }]].slice(-SAY_IDS.most));
    },
    size: () => kept.size,
  };
}

// The files a message carries (PY decision 9): [] when it names none, null when what it names is not a list of ids.
const filesIn = b => (b.files === undefined ? [] : Array.isArray(b.files) && b.files.every(f => typeof f === 'string') ? [...new Set(b.files)] : null);

// Why the words of a message are refused, or ''. Words may be empty only when files go.
function wordsProblem(text, files) {
  if (!text && !files.length) return SAY.empty;
  if (text.length > SAY_MAX) return SAY.long;
  if (text && !suggest.isSayable(text)) return SAY.shell;
  if (text && !isPlainText(text)) return SAY.hidden;
  return '';
}
// A refusal of the message's files that no retry of the same message can mend says so with a code, so the phone gives
// its words back instead of keeping a line that can never go (lib/phone-uploads.js FILES_CODE).
const filesRefused = (res, status, error) => sendJson(res, status, { error, code: uploadRoutes.FILES_CODE });

async function sayRoute(s, { res, body, device }) {
  const b = isObj(body) ? body : {};
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  const files = filesIn(b);
  if (!files) return filesRefused(res, 400, uploadRoutes.SAY.notReady);
  const problem = wordsProblem(text, files);
  if (problem) return sendJson(res, 400, { error: problem });
  if (files.length && text.startsWith('/')) return filesRefused(res, 400, uploadRoutes.SAY.slash);
  const to = typeof b.to === 'string' && b.to !== 'main' ? b.to : '';
  const scope = `${isObj(device) ? str(device.id) : ''}|${to || 'main'}`, id = b.id;
  // The say memory keys a message with files by its words and its sorted file ids, so a retry with other files is refused.
  const said = files.length ? `${text}\u0001${[...files].sort().join(',')}` : text;
  const again = s.said.get(scope, id);
  if (again && !s.said.sameWords(scope, id, said)) return sendJson(res, 409, { error: SAY.reused });
  if (again) return sendJson(res, 200, again);
  const made = files.length ? s.files.compose(device, to || 'main', text, files) : { ok: true, text };
  if (made.ok !== true) return sendJson(res, made.status, { error: made.error, ...(made.code ? { code: made.code } : {}) });
  const took = () => { if (files.length) s.files.used(device, to || 'main', files); };
  if (to) {
    const told = remote.tell(s.ctx, to, made.text);
    if (told.status === 200) { s.said.add(scope, id, told.body, said); took(); }
    return answered(s, res, told);
  }
  const hub = hubOf(s.ctx);
  if (!hub) return sendJson(res, 503, { error: SAY.noMain });
  const r = await hub.say(made.text, { from: 'phone' });
  if (!isObj(r) || r.ok !== true) return sendJson(res, 400, { error: isObj(r) && str(r.error) ? r.error : SAY.notTaken });
  const out = { ok: true, id: r.id, queued: r.queued === true, ...(str(r.refused) ? { refused: safeText(r.refused, 200) } : {}) };
  s.said.add(scope, id, out, said);
  took();
  s.poke();
  return sendJson(res, 200, out);
}

async function needsRoute(s, { res, body, route }) {
  const button = isObj(body) && typeof body.button === 'string' ? body.button : '';
  if (!PHONE_BUTTONS.includes(button)) return sendJson(res, 400, { error: SAY.notPhone });
  const needs = needsOf(s.ctx);
  if (!needs) return sendJson(res, 503, { error: SAY.noNeeds });
  const line = linesOf(s).find(l => l.id === route.id);
  if (!line) return sendJson(res, 404, { error: SAY.gone });
  const allowed = phoneButtons(line);
  if (!allowed.includes(button)) return sendJson(res, 403, { error: noteFor(line, allowed) || SAY.computer });
  // Words go only with Answer and Reword; Suggest types the computer's own words and Go ahead anyway the held prompt.
  const words = WORDS_BUTTONS.includes(button) && isObj(body) && typeof body.text === 'string' ? body.text : '';
  if (WORDS_BUTTONS.includes(button) && runsAsCommand(words)) return sendJson(res, 400, { error: SAY.command });
  const r = await pressLine(s, needs, line.id, button, words);
  if (!isObj(r) || r.ok !== true) return sendJson(res, 400, { error: isObj(r) && str(r.why) ? r.why : SAY.failed });
  s.poke();
  return sendJson(res, 200, { ok: true });
}

// A press goes through the main orb's own (hub.js press, the hub.act door's function), which also moves the main orb on
// its usage line's Switch account; without the main orb, through the Needs you list as before.
function pressLine(s, needs, id, button, words) {
  const hub = s.ctx.hub;
  if (isObj(hub) && typeof hub.press === 'function') return hub.press({ id, button, words });
  return needs.act(id, button, words);
}

// ---------- the event stream: a ping every 10 s, and change whenever the state a phone shows changed ----------

function signature(s, space) {
  try { return crypto.createHash('sha256').update(JSON.stringify({ ...s.stateFor(space), at: 0 })).digest('hex'); } catch (e) {
    s.reportOnce(`The phone could not put its state together (${why(e)}).`);
    return '';
  }
}

function check(s) {
  if (!s.clients.size) return;
  const data = readPhone(s.file, s.reportOnce);
  if (data.unreadable) return;   // the next look decides: a passing error ends no phone's stream
  const paired = new Set(data.devices.map(d => d.id));
  const sigs = new Map();
  for (const c of [...s.clients]) {
    if (!paired.has(c.device)) { c.end(); continue; }
    if (!sigs.has(c.space)) sigs.set(c.space, signature(s, c.space));
    if (sigs.get(c.space) !== c.sig) { c.sig = sigs.get(c.space); c.send('change', { at: s.now() }); }
  }
}

function poke(s) {
  if (!s.clients.size || s.pokeTimer) return;
  s.pokeTimer = setTimeout(() => { s.pokeTimer = null; check(s); }, POKE_MS);
}

function stopWatch(s) {
  if (s.watch) clearInterval(s.watch);
  s.watch = null;
}

function events(s, { req, res, query, device }) {
  if (s.clients.size >= CLIENTS_MAX) return sendJson(res, 429, { error: SAY.watching });
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', ...SECURITY });
  res.write('retry: 5000\n\n');
  const space = str(query.get('space'));
  const ping = setInterval(() => res.write(': ping\n\n'), s.pingMs);
  const client = {
    space, device: device.id, sig: signature(s, space),
    send: (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    end: () => {
      clearInterval(ping);
      s.clients.delete(client);
      if (!res.writableEnded) res.end();
      if (!s.clients.size) stopWatch(s);
    },
  };
  s.clients.add(client);
  req.on('close', client.end);
  if (!s.watch) s.watch = setInterval(() => check(s), s.watchMs);
  return undefined;
}

// One event to every open event stream, for a route module (RM: settings changed). Only a plain one-word name, so no
// name can end the event early or add one of its own; the data is JSON. Answers how many streams it reached.
function broadcast(s, event, data) {
  if (!EVENT_NAME.test(str(event))) return 0;
  const clients = [...s.clients];
  clients.forEach(c => c.send(event, isObj(data) ? data : {}));
  return clients.length;
}

const HANDLERS = Object.freeze({
  pair, state: stateRoute, events, say: sayRoute, needs: needsRoute, ask: askRoute, mockStart: (s, a) => s.mocks.start(a.res, a.route.id),
  mockFile: (s, a) => s.mocks.file(a.res, a.route),
});

// tailscale serve marks each request that came through Funnel, from the open internet, with this header.
const viaFunnel = req => req.headers['tailscale-funnel-request'] !== undefined;

async function handle(s, req, res) {
  if (viaFunnel(req)) return sendJson(res, 403, { error: SAY.funnel });
  const url = partsOf(req.url);
  if (!url) return sendJson(res, 404, { error: SAY.notHere });
  if (!auth.hostAllowed(req.headers.host, hostsOf(s))) return sendJson(res, 403, { error: SAY.host });
  const route = matchRoute(req.method, url.pathname) || moduleRoute(s, req.method, url.pathname);
  if (!route) return sendJson(res, 404, { error: SAY.notHere });
  if (route.name === 'shell') return sendShell(s, res, route.path);
  if (req.method === 'POST' && !auth.originAllowed(req.headers.origin, originsOf(s))) return sendJson(res, 403, { error: SAY.origin });
  if (route.by === 'key' && !s.mocks.granted(route)) return refuse(s, res, SAY.mockClosed);
  const who = route.by === 'cookie' ? deviceOf(s, req) : { unreadable: false, device: null };
  if (who.unreadable) return sendJson(res, 503, { error: SAY.unreadPhones });
  if (route.by === 'cookie' && !who.device) return refuse(s, res);
  // The microphone's route (lib/phone-voice.js) reads its own body, with its own limit; any other module that says raw
  // still has its body read here, at most 16 KB.
  const raw = route.raw === true && route.module !== undefined && s.modules[route.module].raw === true;
  const body = req.method === 'POST' && !raw ? await auth.readBody(req, BODY_MAX) : null;
  const args = { req, res, query: url.query, body, device: who.device, route };
  return route.module === undefined ? HANDLERS[route.name](s, args) : s.modules[route.module].handlers[route.name](args);
}

function failed(s, res, e) {
  if (res.headersSent) { res.destroy(); return; }
  if (e && e.expose === true && Number.isInteger(e.status)) { sendJson(res, e.status, { error: e.message }); return; }
  s.report(`The phone page could not answer (${why(e)}).`);
  sendJson(res, 500, { error: SAY.failed });
}

// ---------- the listener ----------

function subscribe(s) {
  const stops = [];
  const needs = needsOf(s.ctx);
  try { if (needs && typeof needs.on === 'function') stops.push(needs.on(() => s.poke())); } catch (e) { s.reportOnce(`The phone could not follow the Needs you list (${why(e)}).`); }
  for (const event of ['status', 'orb-open', 'orb-closed', 'config', 'hub.chat']) {
    // A bus that refuses a dotted name ('hub.chat') leaves chat changes to the watch, which looks every 2 s.
    try { stops.push(s.ctx.bus.on(event, () => s.poke())); } catch { /* followed by the watch instead */ }
  }
  return stops.filter(f => typeof f === 'function');
}

function listen(s, given) {
  if (s.starting) return s.starting;
  const config = isObj(s.ctx.config) && isObj(s.ctx.config.phone) ? s.ctx.config.phone : {};
  const port = isObj(given) && isPort(given.port, 0) ? given.port : isPort(config.port, 1024) ? config.port : 0;
  s.starting = new Promise((resolve, reject) => {
    const server = http.createServer({ requireHostHeader: false }, (req, res) => { handle(s, req, res).catch(e => failed(s, res, e)); });
    server.once('error', e => { s.starting = null; reject(e); });
    server.listen(port, LOCAL, () => {
      server.on('error', e => s.reportOnce(`The phone listener had a problem (${why(e)}).`));
      s.server = server;
      s.port = server.address().port;
      s.stops = subscribe(s);
      resolve({ port: s.port });
    });
  });
  return s.starting;
}

function close(s) {
  const server = s.server;
  s.stops.forEach(stop => { try { stop(); } catch { /* already gone */ } });
  [...s.clients].forEach(c => c.end());
  s.modules.forEach(m => { try { m.close(); } catch (e) { s.reportOnce(`A phone route module could not close (${why(e)}).`); } });
  stopWatch(s);
  if (s.pokeTimer) clearTimeout(s.pokeTimer);
  Object.assign(s, { stops: [], clients: new Set(), pokeTimer: null, server: null, port: 0, starting: null });
  if (!server) return Promise.resolve();
  return new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
}

function httpsPortOf(o, ctx) {
  const given = typeof o.httpsPort === 'function' ? o.httpsPort() : o.httpsPort;
  const configured = isObj(ctx.config) && isObj(ctx.config.phone) ? ctx.config.phone.httpsPort : undefined;
  return isPort(given, 1) ? given : isPort(configured, 1) ? configured : DEFAULT_HTTPS;
}

// ---------- route modules ----------

const MODULE_SAY = 'A phone route module needs ROUTES, match and create, and create must give its handlers and close.';
const isRoute = r => isObj(r) && typeof r.method === 'string' && typeof r.path === 'string';

function checkedModule(m) {
  if (!isObj(m) || !Array.isArray(m.ROUTES) || !m.ROUTES.every(isRoute) || typeof m.match !== 'function' || typeof m.create !== 'function') throw new Error(MODULE_SAY);
  return m;
}

// The route modules that read their own body: the microphone's and the files'. Any other that says raw is read here.
const RAW = new Set([voiceRoutes, uploadRoutes]);

// A module made with the listener's deps: its routes, its match, the handlers and close its create gave, and its api.
function liveModule(m, deps) {
  const made = m.create(deps);
  if (!isObj(made) || !isObj(made.handlers) || typeof made.close !== 'function') throw new Error(MODULE_SAY);
  return Object.freeze({ ROUTES: m.ROUTES.map(r => Object.freeze({ method: r.method, path: r.path })), match: m.match, handlers: made.handlers, close: made.close,
    raw: RAW.has(m), api: isObj(made.api) ? made.api : null });
}

// The orb routes (lib/phone-orbs.js) as the first route module, with the listener's sub orb terminals and timings.
function orbModule(o, s) {
  return {
    ROUTES: orbRoutes.ROUTES, match: orbRoutes.match,
    create: deps => {
      const r = orbRoutes.createOrbRoutes({ ...deps, taps: o.taps, pingMs: s.pingMs, watchMs: s.watchMs });
      return { handlers: { orbFeed: r.feed, orbTerm: r.term, orbKeys: r.keys, orbSize: r.size }, close: r.close };
    },
  };
}

// The deps every route module is made with (the contract in briefs/RM.md, section 5), and budget: one device's reads
// and writes a minute, shared by every module, so a device has 60 writes a minute in all.
function depsOf(s) {
  const limit = max => auth.rateLimiter({ max, windowMs: BUDGET.windowMs, maxKeys: BUDGET.devices, now: s.now });
  return Object.freeze({ ctx: s.ctx, file: s.file, send: sendJson, security: SECURITY, origins: () => originsOf(s), stateFor: s.stateFor,
    broadcast: (event, data) => broadcast(s, event, data), reportOnce: s.reportOnce, now: s.now,
    budget: Object.freeze({ reads: limit(BUDGET.reads), writes: limit(BUDGET.writes) }) });
}

function modulesOf(o, s) {
  if (o.modules !== undefined && !Array.isArray(o.modules)) throw new Error('The phone listener\'s route modules come as a list.');
  const given = (o.modules || []).map(checkedModule);
  const deps = depsOf(s);
  return [orbModule(o, s), voiceRoutes, uploadRoutes, ...given].map(m => liveModule(m, deps));
}
const FILES_AT = 2;   // the files module's place in that list, whose compose and used the say route calls

/**
 * The phone listener. It reads ctx when it answers: hub (formats.md 'Main orb chat', with feed and termTap), needs,
 * orbs, feeds, cfg, config, context, mail and workdir.
 * @param {{ctx: object, file?: string, root?: string, httpsPort?: number|Function, dnsName?: string|Function,
 *   now?: Function, rng?: Function, report?: Function, pingMs?: number, watchMs?: number, taps?: object,
 *   modules?: Array<{ROUTES: object[], match: Function, create: Function}>}} opts file is phone.json (default
 *   <dataDir>/phone.json); dnsName gives this computer's MagicDNS name, '' while it is not known; taps are the sub orbs'
 *   terminals (lib/term-taps.js), read-only; modules are route modules after the orb routes
 * @returns {{listen: (o?: {port?: number}) => Promise<{port: number}>, close: () => Promise<void>,
 *   routes: () => object[], port: () => number, address: () => object|null, state: (space?: string) => object}}
 */
function createPhoneServer(opts = {}) {
  const o = isObj(opts) ? opts : {};
  if (!isObj(o.ctx)) throw new Error('The phone listener needs the shell context.');
  const file = str(o.file) || (path.isAbsolute(str(o.ctx.dataDir)) ? path.join(o.ctx.dataDir, 'phone.json') : '');
  if (!path.isAbsolute(file)) throw new Error('The phone listener needs the full path of phone.json.');
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const told = new Set();
  const report = typeof o.report === 'function' ? o.report : () => {};
  const positive = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);
  const s = {
    ctx: o.ctx, file, now, rng: typeof o.rng === 'function' ? o.rng : undefined, root: path.isAbsolute(str(o.root)) ? o.root : ROOT,
    dnsName: typeof o.dnsName === 'function' ? o.dnsName : () => str(o.dnsName), httpsPort: () => httpsPortOf(o, o.ctx),
    pingMs: positive(o.pingMs, PING_MS), watchMs: positive(o.watchMs, WATCH_MS),
    bad: auth.rateLimiter({ max: BAD_MAX, windowMs: BAD_WINDOW_MS, maxKeys: 4, now }),
    clients: new Set(), server: null, port: 0, starting: null, watch: null, pokeTimer: null, stops: [], pairTries: [],
  };
  s.report = line => { try { report(line); } catch { /* a broken log never stops the phone */ } };
  s.reportOnce = line => { if (!told.has(line)) { told.add(line); s.report(line); } };
  s.stateFor = space => phoneState(gather(s, space));
  s.poke = () => poke(s);
  s.mocks = createMocks({ now, pageFor: id => mockPageOf(s, id), send: sendJson, security: SECURITY, say: SAY });
  s.said = createSayMemory({ now });
  s.modules = modulesOf(o, s);
  s.files = s.modules[FILES_AT].api;
  const routes = [...ROUTES, ...s.modules.slice(1).flatMap(m => m.ROUTES)];
  return Object.freeze({
    listen: given => listen(s, given), close: () => close(s), routes: () => routes.map(r => ({ ...r })), port: () => s.port,
    address: () => (s.server ? s.server.address() : null), state: space => s.stateFor(space),
  });
}

module.exports = { createPhoneServer, phoneState, phoneButtons, readPhone, writePhone, createSayMemory, ROUTES, SAY, NOTES, SAY_IDS };
