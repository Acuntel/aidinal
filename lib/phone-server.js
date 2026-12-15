'use strict';
// The phone's own listener (formats.md "Phone"): one small HTTP server on 127.0.0.1 that tailscale serve publishes
// inside the person's tailnet at https://<MagicDNS name>:<httpsPort>/phone. It answers only its own short route list,
// only to this computer's Host with its port or the MagicDNS name with the HTTPS port, never through Tailscale Funnel,
// and every /api route but pairing only to a paired phone's cookie. Six bad tokens a minute and six refused pairing
// tries a minute, and the rest wait; a body over 16 KB is refused. Approving goes only through an ask's own route
// (lib/phone-remote.js), for a send, a spend, going live or the screen the guard waits on, shown whole; a picker
// question, a key press, a new model and the rest are answered on the computer, and so are words starting with ! or /,
// which Claude Code would run as a command. A message goes to the main orb, or as a prompt to one of your own orbs.
// The state holds no terminal text, path, account or line data; an ask's exact text is the one thing shown whole. A
// finished line's mock is served with CSP sandbox allow-scripts, so its scripts run in an opaque origin.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const auth = require('./auth');
const atomic = require('./atomic');
const phoneAuth = require('./phone-auth');
const suggest = require('./suggest');
const { HIDDEN } = require('./needs');
const { PEOPLE } = require('./config');
const { readPhone, writePhone, cleanCode } = require('./phone-file');
const remote = require('./phone-remote');
const { phoneItems } = require('./plain-feed');
const { clip, safeText, stripPaths, looksSecret } = require('./redact');

const ROOT = path.join(__dirname, '..');
const LOCAL = '127.0.0.1';
const DEFAULT_HTTPS = 8443;
const STANDARD_HTTPS = 443;
const BODY_MAX = 16 * 1024;
const BAD_MAX = 6, BAD_WINDOW_MS = 60 * 1000;  // six wrong phone keys a minute, and six refused pairing tries
const MOCK_MAX = 5 * 1024 * 1024;
const MOCK_DEPTH = 4;
const GRANT_MS = 10 * 60 * 1000;            // how long an opened mock's key lets its files load, from its last use
const GRANTS_MAX = 20;
const GRANT_BYTES = 16;                     // 22 base64url characters
const PING_MS = 10 * 1000, WATCH_MS = 2000, POKE_MS = 100;
const CLIENTS_MAX = 8, DEVICES_MAX = 8;
const SEEN_EVERY_MS = 60 * 1000;
const SAY_MAX = 2000, CHAT_TEXT_MAX = 4000;
const CHAT_SHOWN = 30, NEEDS_SHOWN = 30, ORBS_SHOWN = 12;
const STATES = Object.freeze(['idle', 'working', 'done', 'question', 'keys', 'failed']);
const VIEWS = Object.freeze(['everyone', 'mine']);
const PHONE_BUTTONS = Object.freeze(['answer', 'yes', 'no', 'reword', 'dismiss']);
const WORDS_BUTTONS = Object.freeze(['answer', 'reword']);   // the buttons whose words are typed into an orb with Enter
const COLOR = /^#[0-9a-f]{6}$/i;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const PATH_CHARS = /^\/[A-Za-z0-9._~%!$&'()*+,;=:@/-]*$/;
const SPACE_ID = /^[a-z0-9-]{1,40}$/;
const PAGE = /\.html?$/i;
const FALLBACK_COLOR = '#8fa59a';
const MODEL_COLOR = '#64748B';
const PERSON_COLOR = '#8ccbff';
const VERSION_MARK = '__SHELL__';
const MOCK_CSP = 'sandbox allow-scripts';
const FALLBACK_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'";
const JS = 'text/javascript; charset=utf-8';
const SECURITY = Object.freeze({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });

const SAY = Object.freeze({
  notHere: 'There is nothing here.', origin: 'The phone page answers only to itself.',
  host: 'The phone page answers only on this computer and at its Tailscale name.',
  funnel: 'The phone page answers only inside your tailnet, never through Tailscale Funnel.',
  unreadPhones: 'Covort could not read the list of paired phones just now, so try again in a moment.',
  command: 'Words that start with ! or / run as a command, so type them on the computer.',
  hidden: 'This message holds a control or hidden character, so it was not sent.',
  pair: 'Pair this phone first: make a code in Covort on the computer and type it here.',
  wait: 'Too many tries with a wrong phone key, so wait a minute and try again.',
  noMain: 'The main orb is not running.', empty: 'Type a message first.', long: 'A message holds at most 2,000 characters.',
  notTaken: 'The main orb did not take that message.', notPhone: 'That button is not one the phone has.',
  computer: 'That button works only on the computer.', gone: 'That line is no longer in the list.', noNeeds: 'The Needs you list is not ready yet.',
  noMock: 'There is no mock for this line.', mockClosed: 'This mock is closed, so open it again from Needs you.',
  bigMock: 'That file is larger than 5 MB, so it opens only on the computer.',
  full: 'Eight phones are paired already, so remove one in Covort on the computer first.',
  watching: 'Too many pages are open on your phones, so close one and try again.', failed: 'Something went wrong in Covort. Try again.',
  privateText: 'This message holds something private, so it shows only on the computer.', unreadable: 'This shows only on the computer.',
});

// What a line the phone cannot act on says instead.
const NOTES = Object.freeze({
  picker: 'Answer this question on the computer.', question: 'Answer this question on the computer.', keys: 'Press the key on the computer.',
  failed: 'Look at it on the computer.', overlap: 'Decide this on the computer.', model: 'Approving a new model stays on the computer.',
  account: 'Switch accounts on the computer.', other: 'This one is answered on the computer.',
});

// The shell: the page and the files it loads, none of which holds any data.
const SHELL = Object.freeze({
  '/phone': ['phone.html', 'text/html; charset=utf-8'], '/phone.js': ['web/phone.js', JS], '/phone-sw.js': ['web/phone-sw.js', JS],
  '/phone.webmanifest': ['web/phone.webmanifest', 'application/manifest+json; charset=utf-8'], '/phone-icon-180.png': ['web/phone-icon-180.png', 'image/png'],
  '/icon.svg': ['icon.svg', 'image/svg+xml; charset=utf-8'], '/x/water.js': ['lib/water.js', JS], '/x/plain-model.js': ['lib/plain-model.js', JS],
  '/x/phone-view.js': ['lib/phone-view.js', JS], '/x/copy.js': ['lib/copy.js', JS], '/web/plain.js': ['web/plain.js', JS], '/web/plain-feed.js': ['web/plain-feed.js', JS],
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

/** Every route the listener answers. Approving goes only through an ask's own route. */
const ROUTES = Object.freeze([
  ...Object.keys(SHELL).map(p => ({ method: 'GET', path: p })),
  ...Object.keys(API).map(k => ({ method: k.split(' ')[0], path: k.split(' ')[1] })),
  { method: 'POST', path: '/api/phone/needs/<id>' },
  { method: 'POST', path: '/api/phone/asks/<id>' },
  { method: 'GET', path: '/api/phone/mock/<lineId>' },
  { method: 'GET', path: '/api/phone/mock/<lineId>/<key>/<rel>' },
].map(r => Object.freeze(r)));

// The files a mock may load beside its page.
const ASSETS = Object.freeze({
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': JS, '.mjs': JS,
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const isPort = (v, min) => Number.isInteger(v) && v >= min && v <= 65535;
const assetType = file => (Object.hasOwn(ASSETS, path.extname(file).toLowerCase()) ? ASSETS[path.extname(file).toLowerCase()] : '');

// ---------- the state ----------

// Words that may reach the phone: no secret-looking text, and every absolute path cut to its last part.
function phoneText(s, n) {
  const raw = typeof s === 'string' ? s.replace(/\r\n?/g, '\n').trim() : '';
  if (!raw || looksSecret(raw)) return '';
  const text = stripPaths(raw).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!text || looksSecret(text)) return '';
  return text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text;
}

const spaceOf = st => str(st.workspace) || 'personal';

function personOf(p) {
  const x = isObj(p) ? p : {};
  return { id: str(x.id), name: clip(str(x.name), 40) || 'You', color: COLOR.test(str(x.color)) ? x.color : PERSON_COLOR };
}

function modelView(m, models) {
  const given = isObj(m) ? m : { id: str(m) };
  const id = /^[A-Za-z0-9._-]{1,40}$/.test(str(given.id)) ? given.id : '';
  const known = models.find(x => x.id === id) || {};
  return { id, name: safeText(given.name, 60) || safeText(known.name, 60), color: COLOR.test(str(known.color)) ? known.color : MODEL_COLOR };
}
const glassOf = (st, model) => (COLOR.test(str(st.color)) ? st.color.toLowerCase() : model.color);   // the orb's own glass, else its model's

function satsOf(c) {
  const group = k => (isObj(c) && isObj(c[k]) ? { running: count(c[k].running), done: count(c[k].done) } : { running: 0, done: 0 });
  return { agents: group('agents'), shells: group('shells') };
}

function stepOf(step) {
  if (!isObj(step) || count(step.of) < 1) return null;
  const of = count(step.of);
  return { n: Math.min(count(step.n), of), of };
}

// One orb as the phone shows it: the public fields only, each judged as publicView judges them. Its time, tokens and
// minutes are left out: the phone shows none of them, and they move on every hook event, so each phone would be told
// of a change and fetch the whole state every 2 s while any orb works. Your own orb also carries the newest part of its
// Plain feed (lib/plain-feed.js phoneItems); a teammate's orb never does, so the phone draws theirs from this view.
function orbView(st, owner, mine, models) {
  const model = modelView(st.model, models);
  return {
    ...(mine && list(st.feed).length ? { feed: phoneItems(st.feed) } : {}),
    id: clip(str(st.id), 80), name: safeText(st.name, 80) || model.name || 'Orb', own: mine, owner: owner.id, ownerName: owner.name, color: owner.color, model,
    glass: glassOf(st, model), number: Number.isInteger(st.number) && st.number > 0 ? st.number : 0, state: STATES.includes(st.state) ? st.state : 'idle',
    step: stepOf(st.step), doing: safeText(st.doing, 120), done: list(st.done).map(d => safeText(d, 100)).filter(Boolean).slice(-8),
    question: safeText(st.question, 300), options: list(st.options).map(o => safeText(o, 60)).filter(Boolean).slice(0, 10),
    failed: safeText(st.failed, 200), mainFailed: safeText(st.mainFailed, 200), sats: satsOf(st.sats), waiting: st.waiting === 'question' || st.waiting === 'keys' ? st.waiting : null,
  };
}

function ownerOf(p, colors) {
  const id = str(p.owner);
  return { id, name: safeText(p.ownerName, 40) || id, color: COLOR.test(str(colors[id])) ? colors[id] : FALLBACK_COLOR };
}

/** The buttons the phone offers on a line: never one that approves, picks for a picker or acts on the computer. */
function phoneButtons(line) {
  const buttons = list(line.buttons);
  if (line.kind === 'question') return list(line.options).length === 0 && buttons.includes('answer') ? ['answer'] : [];
  if (line.kind === 'suggestion') return ['yes', 'no', 'reword'].filter(b => buttons.includes(b));
  if (line.kind === 'model') return [];   // a new model costs money, so it is approved only on the computer
  return buttons.includes('dismiss') ? ['dismiss'] : [];
}

function noteFor(line, buttons) {
  if (line.kind === 'question' && list(line.options).length) return NOTES.picker;
  if (buttons.length || ['finished', 'notice', 'suggestion'].includes(line.kind)) return '';
  return Object.hasOwn(NOTES, line.kind) ? NOTES[line.kind] : NOTES.other;
}

function titleOf(line) {
  const from = phoneText(line.from, 40);
  if (line.kind === 'suggestion' && from) return `From ${from}`;
  return phoneText(line.orbName, 80) || (from ? `From ${from}` : 'Covort');
}

function textOf(line, mockOk) {
  if (line.kind === 'finished') return mockOk ? 'Finished. The mock is ready.' : 'Finished.';
  if (line.kind === 'question' || line.kind === 'suggestion') return phoneText(line.detail, 600) || phoneText(line.text, 140) || SAY.unreadable;
  return phoneText(line.text, 140) || SAY.unreadable;
}

const toneOf = line => (['question', 'keys', 'failed'].includes(line.kind) ? 'needs' : line.kind === 'suggestion' ? 'person' : '');

function lineView(line, mockOk, orbColors) {
  const buttons = phoneButtons(line);
  const color = line.kind === 'suggestion' ? (COLOR.test(str(line.fromColor)) ? line.fromColor : FALLBACK_COLOR) : orbColors.get(str(line.orb)) || FALLBACK_COLOR;
  return {
    id: str(line.id), kind: str(line.kind), title: titleOf(line), tone: toneOf(line), color, text: textOf(line, mockOk),
    detail: line.kind === 'notice' || line.kind === 'failed' ? phoneText(line.detail, 600) : '',
    options: line.kind === 'question' ? list(line.options).map(o => phoneText(o, 60)).filter(Boolean) : [],
    buttons, mock: mockOk === true, note: noteFor(line, buttons), at: num(line.at),
  };
}

function chatOf(messages) {
  return list(messages).filter(m => isObj(m) && str(m.text).trim()).slice(-CHAT_SHOWN).map(m => ({
    id: typeof m.id === 'number' || typeof m.id === 'string' ? String(m.id).slice(0, 40) : '', who: m.who === 'main' ? 'main' : 'you', phone: m.who === 'phone',
    text: phoneText(m.text, CHAT_TEXT_MAX) || SAY.privateText, at: num(m.at), queued: m.queued === true,
  }));
}

const spacesView = spaces => list(spaces).filter(x => isObj(x) && SPACE_ID.test(str(x.id))).map(x => ({ id: x.id, name: clip(str(x.name), 40) || x.id }));

/**
 * The state the phone draws, from facts already gathered: no terminal text, path, account or line data. Pure. asks are
 * the asks waiting for Approve as lib/asks.js phoneView gives them.
 * @param {{now: number, person: object, spaces: object[], space: string, view: string, models: object[], own: object[],
 *   peers: object[], colors: object, lines: object[], mockable: Set<string>, hub: ({busy: boolean, chat: object[]}|null),
 *   asks?: object[], held?: Set<string>}} o held: the ids of asks whose files are still in their folder (lib/asks.js heldIds)
 * @returns {{v: 1, at: number, person: object, spaces: object[], space: string, busy: boolean, queued: number,
 *   main: {running: boolean, say: string}, orbs: object[], asks: object[], needs: object[], chat: object[]}}
 */
function phoneState(o) {
  const x = isObj(o) ? o : {};
  const person = personOf(x.person);
  const models = list(x.models).filter(isObj);
  const space = SPACE_ID.test(str(x.space)) ? x.space : 'personal';
  const own = list(x.own).filter(isObj);
  const colors = isObj(x.colors) ? x.colors : {};
  const mine = own.filter(st => spaceOf(st) === space).slice(0, ORBS_SHOWN).map(st => orbView(st, person, true, models));
  const theirs = space === 'personal' || x.view === 'mine' ? [] : list(x.peers)
    .filter(p => isObj(p) && str(p.owner) && p.owner !== person.id && spaceOf(p) === space).slice(0, ORBS_SHOWN)
    .map(p => orbView(p, ownerOf(p, colors), false, models));
  const hub = isObj(x.hub) ? x.hub : null;
  const chat = hub ? chatOf(hub.chat) : [];
  const mockable = x.mockable instanceof Set ? x.mockable : new Set(list(x.mockable));
  const orbColors = new Map(own.map(st => [str(st.id), glassOf(st, modelView(st.model, models))]));
  // An ask is drawn in its orb's own colour; computer use's Approve line for an ask shown here is that ask, not a second
  // item, and so is one for an ask just answered whose asker has not yet taken the answer (held: its files are still there).
  const asks = list(x.asks).filter(isObj).map(a => ({ ...a, color: orbColors.get(str(a.orb)) || a.color }));
  const asked = new Set([...asks.map(a => str(a.id)), ...(x.held instanceof Set ? x.held : [])]);
  const mirrors = l => l.kind === 'approval' && isObj(l.data) && isObj(l.data.computer) && asked.has(str(l.data.computer.ask));
  return {
    v: 1, at: num(x.now), person, spaces: spacesView(x.spaces), space, busy: Boolean(hub && hub.busy === true), queued: chat.filter(m => m.queued).length,
    main: hub ? { running: true, say: '' } : { running: false, say: SAY.noMain }, orbs: [...mine, ...theirs], asks,
    needs: list(x.lines).filter(l => isObj(l) && str(l.id) && !mirrors(l)).slice(-NEEDS_SHOWN).map(l => lineView(l, mockable.has(l.id), orbColors)), chat,
  };
}

// ---------- gathering the facts from the shell context ----------

const hubOf = ctx => (isObj(ctx.hub) && ['say', 'chat', 'state'].every(k => typeof ctx.hub[k] === 'function') ? ctx.hub : null);
const needsOf = ctx => (isObj(ctx.needs) && typeof ctx.needs.list === 'function' && typeof ctx.needs.act === 'function' ? ctx.needs : null);
const workdirOf = ctx => str(ctx.workdir);

function spacesOf(config) {
  const ids = list(config.workspaces).filter(w => isObj(w) && SPACE_ID.test(str(w.id)) && w.id !== 'personal').map(w => w.id);
  const titled = id => id.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  return [{ id: 'personal', name: 'Personal' }, ...[...new Set(ids)].map(id => ({ id, name: titled(id) }))];
}

function viewOf(config, space) {
  const w = list(config.workspaces).find(x => isObj(x) && x.id === space);
  return w && w.show === 'mine' ? 'mine' : 'everyone';
}

// An open orb's Plain feed as the status part keeps it (ctx.feeds), or none.
function feedOf(ctx, rec) {
  try { return isObj(ctx.feeds) && typeof ctx.feeds.of === 'function' ? list(ctx.feeds.of(rec)) : []; } catch { return []; }
}

function ownStatuses(ctx) {
  const recs = ctx.orbs instanceof Map ? [...ctx.orbs.values()].filter(isObj) : [];
  return recs.map(rec => {
    const read = path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, 'status.json'), null) : null;
    const st = isObj(read) ? read : {};
    return { ...st, id: str(st.id) || str(rec.orbId), name: str(st.name) || str(rec.boardName), model: isObj(st.model) ? st.model : { id: str(rec.id), name: '' },
      feed: feedOf(ctx, rec) };
  });
}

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
    return { busy: st.busy === true, chat: list(hub.chat(CHAT_SHOWN)), space: str(st.space), view: VIEWS.includes(st.view) ? st.view : '' };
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

// The ids of the asks with a file still in their folder (lib/asks.js held), or none without ctx.asks.
function heldOf(ctx) {
  const asks = isObj(ctx.asks) && typeof ctx.asks.held === 'function' ? ctx.asks : null;
  try { return asks ? asks.held() : new Set(); } catch { return new Set(); }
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
  const view = hub && hub.view && hub.space === space ? hub.view : viewOf(config, space);
  const lines = linesOf(s);
  const workdir = workdirOf(s.ctx);
  return {
    now: s.now(), person: config.person, spaces, space, view, models: isObj(s.ctx.cfg) ? list(s.ctx.cfg.models) : [],
    own: ownStatuses(s.ctx), peers: peersIn(s, space), colors: colorsIn(s.ctx, space), lines,
    mockable: new Set(lines.filter(l => mockOf(l, workdir)).map(l => l.id)), hub, asks: remote.asksOf(s.ctx, s.reportOnce), held: heldOf(s.ctx),
  };
}

// ---------- the mock: a finished line's page in the work folder, and the files beside it ----------

const realOf = p => { try { return fs.realpathSync.native(p); } catch { return ''; } };
const within = (dir, file) => { const rel = path.relative(dir, file); return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
const okName = n => n.length > 0 && n.length <= 160 && !n.startsWith('.') && !/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(n) && !/[. ]$/.test(n);

function pageUnder(file, workdir) {
  if (!path.isAbsolute(file) || !PAGE.test(file) || !path.isAbsolute(workdir)) return '';
  const real = realOf(file), home = realOf(workdir);
  return real && home && PAGE.test(real) && within(home, real) ? real : '';
}

function mockOf(line, workdir) {
  return line.kind === 'finished' && isObj(line.data) ? pageUnder(str(line.data.mock), workdir) : '';
}

function mockPageOf(s, id) {
  const line = linesOf(s).find(l => l.id === id);
  return line ? mockOf(line, workdirOf(s.ctx)) : '';
}

// A file beside the page or in a folder under it, by its own name only: no dot names, no way up, no other drive.
function besidePage(page, rel) {
  const parts = String(rel).split('/');
  if (parts.length > MOCK_DEPTH) return '';
  let names;
  try { names = parts.map(p => decodeURIComponent(p)); } catch { return ''; }
  if (!names.every(okName) || !assetType(names[names.length - 1])) return '';
  const dir = path.dirname(page);
  const real = realOf(path.join(dir, ...names));
  // A short name (8.3, such as CLAUDE~1) can name a dot folder or a dot file, so the names the file really has are
  // judged too, not only the names asked for.
  const ok = real && within(dir, real) && assetType(real) && path.relative(dir, real).split(path.sep).every(okName);
  return ok ? real : '';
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

// A mock's key: made when a paired phone opens the mock, good for its line only and for 10 minutes from its last use.
function liveGrants(s) {
  const t = s.now();
  return [...s.grants].filter(([, g]) => g.until > t);
}

function newGrant(s, id) {
  const key = crypto.randomBytes(GRANT_BYTES).toString('base64url');
  s.grants = new Map([...liveGrants(s), [key, { id, until: s.now() + GRANT_MS }]].slice(-GRANTS_MAX));
  return key;
}

function grantFor(s, route) {
  const g = s.grants.get(route.key);
  if (!g || g.id !== route.id || g.until <= s.now()) return false;
  s.grants = new Map([...liveGrants(s).filter(([k]) => k !== route.key), [route.key, { ...g, until: s.now() + GRANT_MS }]]);
  return true;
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

function pair(s, { res, body }) {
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
  const device = phoneAuth.newDevice({ name: str(given.name), token, now: t, rng: s.rng });
  writePhone(s.file, { ...data, devices: [...data.devices, device], code: tried.state });
  return sendJson(res, 200, { ok: true }, { 'set-cookie': phoneAuth.cookieFor(token) });
}

const stateRoute = (s, { res, query }) => sendJson(res, 200, s.stateFor(query.get('space')));

// Claude Code runs words that start with ! as a shell command and words that start with / as a slash command, and no
// Approve sees either, so such words go only from the computer (lib/suggest.js isTypable).
const runsAsCommand = text => str(text).trim() !== '' && !suggest.isTypable(text);
// One line of words that can be seen: no tab, line break, control or hidden character (lib/needs.js HIDDEN).
const isPlainLine = text => !HIDDEN.test(text) && !/[\t\n]/.test(text);
// A remote answer (lib/phone-remote.js) as it is sent; one that changed something tells the phones at once.
const answered = (s, res, r) => { if (r.status === 200) s.poke(); return sendJson(res, r.status, r.body); };
const askRoute = (s, { res, body, route }) => answered(s, res, remote.answer(s.ctx, route.id, body));

async function sayRoute(s, { res, body }) {
  const text = isObj(body) && typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return sendJson(res, 400, { error: SAY.empty });
  if (text.length > SAY_MAX) return sendJson(res, 400, { error: SAY.long });
  if (runsAsCommand(text)) return sendJson(res, 400, { error: SAY.command });
  if (!isPlainLine(text)) return sendJson(res, 400, { error: SAY.hidden });
  const to = isObj(body) && typeof body.to === 'string' && body.to !== 'main' ? body.to : '';
  if (to) return answered(s, res, remote.tell(s.ctx, to, text));
  const hub = hubOf(s.ctx);
  if (!hub) return sendJson(res, 503, { error: SAY.noMain });
  const r = await hub.say(text, { from: 'phone' });
  if (!isObj(r) || r.ok !== true) return sendJson(res, 400, { error: isObj(r) && str(r.error) ? r.error : SAY.notTaken });
  s.poke();
  return sendJson(res, 200, { ok: true, id: r.id, queued: r.queued === true });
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
  const words = isObj(body) && typeof body.text === 'string' ? body.text : '';
  if (WORDS_BUTTONS.includes(button) && runsAsCommand(words)) return sendJson(res, 400, { error: SAY.command });
  const r = await needs.act(line.id, button, words);
  if (!isObj(r) || r.ok !== true) return sendJson(res, 400, { error: isObj(r) && str(r.why) ? r.why : SAY.failed });
  s.poke();
  return sendJson(res, 200, { ok: true });
}

// The page goes by its own name under its key, so the files it names beside itself are found the same way.
function mockStart(s, { res, route }) {
  const page = mockPageOf(s, route.id);
  if (!page) return sendJson(res, 404, { error: SAY.noMock });
  const key = newGrant(s, route.id);
  res.writeHead(302, { location: `/api/phone/mock/${route.id}/${key}/${encodeURIComponent(path.basename(page))}`, 'cache-control': 'no-store', ...SECURITY });
  return res.end();
}

function mockFile(s, { res, route }) {
  const page = mockPageOf(s, route.id);
  if (!page) return sendJson(res, 404, { error: SAY.noMock });
  const file = besidePage(page, route.rel);
  let stat = null;
  try { stat = file ? fs.statSync(file) : null; } catch { stat = null; }
  if (!stat || !stat.isFile()) return sendJson(res, 404, { error: SAY.notHere });
  if (stat.size > MOCK_MAX) return sendJson(res, 413, { error: SAY.bigMock });
  const body = fs.readFileSync(file);
  res.writeHead(200, { 'content-type': assetType(file), 'content-length': body.length, 'content-security-policy': MOCK_CSP, 'cache-control': 'no-store', ...SECURITY });
  return res.end(body);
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
    send: (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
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

const HANDLERS = Object.freeze({ pair, state: stateRoute, events, say: sayRoute, needs: needsRoute, ask: askRoute, mockStart, mockFile });

// tailscale serve marks each request that came through Funnel, from the open internet, with this header.
const viaFunnel = req => req.headers['tailscale-funnel-request'] !== undefined;

async function handle(s, req, res) {
  if (viaFunnel(req)) return sendJson(res, 403, { error: SAY.funnel });
  const url = partsOf(req.url);
  if (!url) return sendJson(res, 404, { error: SAY.notHere });
  if (!auth.hostAllowed(req.headers.host, hostsOf(s))) return sendJson(res, 403, { error: SAY.host });
  const route = matchRoute(req.method, url.pathname);
  if (!route) return sendJson(res, 404, { error: SAY.notHere });
  if (route.name === 'shell') return sendShell(s, res, route.path);
  if (req.method === 'POST' && !auth.originAllowed(req.headers.origin, originsOf(s))) return sendJson(res, 403, { error: SAY.origin });
  if (route.by === 'key' && !grantFor(s, route)) return refuse(s, res, SAY.mockClosed);
  const who = route.by === 'cookie' ? deviceOf(s, req) : { unreadable: false, device: null };
  if (who.unreadable) return sendJson(res, 503, { error: SAY.unreadPhones });
  if (route.by === 'cookie' && !who.device) return refuse(s, res);
  const body = req.method === 'POST' ? await auth.readBody(req, BODY_MAX) : null;
  return HANDLERS[route.name](s, { req, res, query: url.query, body, device: who.device, route });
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

/**
 * The phone listener. It reads ctx when it answers: hub (formats.md 'Main orb chat'), needs, orbs, cfg, config,
 * context, mail and workdir.
 * @param {{ctx: object, file?: string, root?: string, httpsPort?: number|Function, dnsName?: string|Function,
 *   now?: Function, rng?: Function, report?: Function, pingMs?: number, watchMs?: number}} opts file is phone.json
 *   (default <dataDir>/phone.json); dnsName gives this computer's MagicDNS name, '' while it is not known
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
    grants: new Map(), clients: new Set(), server: null, port: 0, starting: null, watch: null, pokeTimer: null, stops: [], pairTries: [],
  };
  s.report = line => { try { report(line); } catch { /* a broken log never stops the phone */ } };
  s.reportOnce = line => { if (!told.has(line)) { told.add(line); s.report(line); } };
  s.stateFor = space => phoneState(gather(s, space));
  s.poke = () => poke(s);
  return Object.freeze({
    listen: given => listen(s, given), close: () => close(s), routes: () => ROUTES.map(r => ({ ...r })), port: () => s.port,
    address: () => (s.server ? s.server.address() : null), state: space => s.stateFor(space),
  });
}

module.exports = { createPhoneServer, phoneState, phoneButtons, readPhone, writePhone, ROUTES, SAY, NOTES };
