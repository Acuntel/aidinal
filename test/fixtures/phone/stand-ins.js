'use strict';
// Stand-ins for the phone's tests: a shell context with made-up orbs, a real Needs you list in a temp folder, a main
// orb that takes turns as formats.md 'Main orb chat' says, teammates through a context source, the phone listener on
// port 0 with a phone paired through its route, and requests to it with any Host, cookie and headers. Every name, path
// and number here is made up.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert/strict');
const { fakeCtx } = require('../../../test-support/fake-ctx');
const needsLib = require('../../../lib/needs');
const configLib = require('../../../lib/config');
const phoneAuth = require('../../../lib/phone-auth');
const { createPhoneServer, readPhone, writePhone, phoneState } = require('../../../lib/phone-server');

const MADE_UP_DNS = 'pc-7.tail0000.ts.net';
const ASK_TIMEOUT_MS = 10000;

const phoneFile = ctx => path.join(ctx.dataDir, 'phone.json');

/** A temp folder that is removed when the test ends. */
function tempDir(t, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-${name}-`));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/**
 * A main orb as formats.md 'Main orb chat' has it: say queues while a turn runs, the queue goes in order when the turn
 * ends, each message gets its answer, and 'hub.chat' goes out on the bus when a message is added or answered.
 */
function standInHub(bus) {
  let busy = false, next = 1, messages = [];
  const calls = [];
  const emit = id => { try { bus.emit('hub.chat', { id }); } catch { /* a bus without the event is fine */ } };
  const add = m => { messages = [...messages, m]; emit(m.id); return m; };
  const reply = m => add({ id: next++, who: 'main', text: `Yes. I read: ${m.text}`, at: Date.now(), queued: false });
  return {
    calls,
    state: () => ({ busy, space: 'restomo', view: 'everyone' }),
    say(text, meta) {
      calls.push([text, meta]);
      const words = typeof text === 'string' ? text.trim() : '';
      if (!words || words.length > 4000) return { ok: false, error: 'Type a message of 1 to 4,000 characters.' };
      const m = add({ id: next++, who: meta && meta.from === 'phone' ? 'phone' : 'person', text: words, at: Date.now(), queued: busy });
      if (!busy) reply(m);
      return { ok: true, id: m.id, queued: m.queued };
    },
    chat(limit = 50) {
      const n = Math.min(Math.max(1, Number(limit) || 50), 200);
      return messages.slice(-n).map(m => ({ ...m }));
    },
    startTurn() { busy = true; },
    // The turn's own answer comes first; then each waiting message leaves the queue, in order, and is answered.
    endTurn(answer) {
      add({ id: next++, who: 'main', text: answer, at: Date.now(), queued: false });
      const waiting = messages.filter(m => m.queued);
      busy = false;
      for (const m of waiting) {
        messages = [...messages.filter(x => x !== m), { ...m, queued: false }];
        reply(m);
      }
    },
  };
}

/**
 * A main orb whose turns take time, as the fake Claude Code's do in the self-check: a message to an idle main orb starts
 * a turn of turnMs that ends with its answer; a message sent during a turn waits, and when the turn ends the first one
 * waiting leaves the queue and starts the next turn. eager: a main orb that lets every message in at once instead.
 * early: one that says a message sent during a turn waits, then lets it out of the queue before the turn has answered.
 */
function turnHub(bus, turnMs, { eager = false, early = false } = {}) {
  let busy = false, next = 1, messages = [];
  const emit = id => { try { bus.emit('hub.chat', { id }); } catch { /* a bus without the event is fine */ } };
  const add = m => { messages = [...messages, m]; emit(m.id); return m; };
  const letOut = id => { messages = messages.map(x => (x.id === id ? { ...x, queued: false } : x)); emit(id); };
  const run = m => {
    busy = true;
    setTimeout(() => {
      add({ id: next++, who: 'main', text: `Done with: ${m.text}`, at: Date.now(), queued: false });
      busy = false;
      const waiting = messages.find(x => x.queued);
      if (!waiting) return;
      letOut(waiting.id);
      run(waiting);
    }, turnMs);
  };
  return {
    state: () => ({ busy, space: 'restomo', view: 'everyone' }),
    say(text, meta) {
      const words = typeof text === 'string' ? text.trim() : '';
      if (!words || words.length > 4000) return { ok: false, error: 'Type a message of 1 to 4,000 characters.' };
      const queued = busy && !eager;
      const m = add({ id: next++, who: meta && meta.from === 'phone' ? 'phone' : 'person', text: words, at: Date.now(), queued });
      if (!busy) run(m);
      else if (early) setTimeout(() => letOut(m.id), 0);
      return { ok: true, id: m.id, queued };
    },
    chat: (limit = 50) => messages.slice(-Math.min(Math.max(1, Number(limit) || 50), 200)).map(m => ({ ...m })),
  };
}

/** One of the person's orbs: its folder in dataDir with a status.json, and its record in ctx.orbs. */
function addOrb(ctx, { model = 'fable', orbId, key, status }) {
  const dir = path.join(ctx.dataDir, 'orbs', orbId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ v: 2, id: orbId, owner: 'sam', ...status }));
  const rec = { id: model, key: key || `${model}#${ctx.orbs.size + 1}`, orbId, dir, boardName: status.name || model, win: null };
  ctx.orbs.set(rec.key, rec);
  return rec;
}

const sats = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });

/**
 * A shell context for the phone: dataDir and workdir in temp folders, Sam's config with the restomo workspace, a real
 * Needs you list, no main orb (hub: null) unless one is given, and Brady's orbs through a context source.
 */
function phoneCtx(t, overrides = {}) {
  const dataDir = tempDir(t, 'phone-data');
  const workdir = tempDir(t, 'phone-work');
  const config = configLib.validate({
    person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'restomo',
    workspaces: [{ id: 'restomo', remote: '', branch: 'mailbox', show: 'everyone', sync: true }],
  }).config;
  const store = needsLib.createStore({ file: path.join(dataDir, 'needs.json') });
  const ctx = fakeCtx({ dataDir, workdir, config, hub: null, mail: null, orbs: new Map(), needs: store, SMOKE: false, ...overrides });
  return ctx;
}

/** Brady's two orbs in the restomo workspace, as P15's context source gives them. */
function addTeammates(ctx) {
  ctx.context.addSource(q => (q && q.orb && q.orb.workspace === 'restomo' ? {
    orbs: [
      { id: 'bradypc1_room_scan', owner: 'brady', ownerName: 'Brady', name: 'Room scan: wall fitting', workspace: 'restomo', state: 'working', at: 1000,
        step: { n: 2, of: 6 }, doing: 'Changing how walls snap to corners', done: ['Read the scan files'], sats: sats(1, 0, 0, 2), model: { id: 'opus', name: 'Opus' } },
      { id: 'bradypc1_owner_report', owner: 'brady', ownerName: 'Brady', name: 'Romo: owner report', workspace: 'restomo', state: 'idle', at: 900,
        step: null, doing: '', done: [], sats: sats(0, 0, 0, 0), model: { id: 'opus', name: 'Opus' } },
    ],
  } : {}));
}

/**
 * One request to the phone listener. host: the Host header ('' sends none); cookie: the Cookie header; body: JSON;
 * headers: any other headers.
 * @returns {Promise<{status: number, headers: object, text: string, json: *}>}
 */
function ask(port, { method = 'GET', path: at = '/', host, cookie, body, raw, origin, headers: more = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw !== undefined ? raw : body === undefined ? '' : JSON.stringify(body);
    const headers = {
      ...more, ...(host === '' ? {} : { host: host === undefined ? `127.0.0.1:${port}` : host }),
      ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}),
      ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}),
    };
    const req = http.request({ host: '127.0.0.1', port, method, path: at, headers, setHost: false, timeout: ASK_TIMEOUT_MS }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json, bytes: buf.length });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`no answer in ${ASK_TIMEOUT_MS} ms`)));
    req.on('error', reject);
    req.end(data || undefined);
  });
}

/** The phone listener on port 0, at the made-up MagicDNS name and HTTPS port 8443, closed when the test ends. */
async function startServer(t, ctx, opts = {}) {
  const server = createPhoneServer({ ctx, file: phoneFile(ctx), dnsName: () => MADE_UP_DNS, httpsPort: 8443, ...opts });
  const { port } = await server.listen({ port: 0 });
  t.after(() => server.close());
  return { server, port };
}

/** An iPhone's Safari, as it names itself; the listener names a device by its kind from this (lib/phone-auth.js deviceName). */
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

/** Pairs a phone through the route, as the phone app does from an iPhone, and gives its Cookie header. */
async function pairPhone(ctx, port, now = Date.now()) {
  const made = phoneAuth.newCode(now);
  writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: made.state });
  const r = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: made.code, name: 'Pocket' }, headers: { 'user-agent': IPHONE_UA } });
  assert.equal(r.status, 200, r.text);
  return { cookie: r.headers['set-cookie'][0].split(';')[0], setCookie: r.headers['set-cookie'][0], code: made.code };
}

/** The first lines of an event stream, until want(text) is true; the stream is then closed. */
function listenEvents(port, cookie, want, ms = ASK_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let text = '';
    const req = http.request({ host: '127.0.0.1', port, path: '/api/phone/events', headers: { host: `127.0.0.1:${port}`, cookie }, setHost: false }, res => {
      res.setEncoding('utf8');
      res.on('data', c => { text += c; if (want(text)) { clearTimeout(timer); req.destroy(); resolve({ status: res.statusCode, headers: res.headers, text }); } });
    });
    const timer = setTimeout(() => { req.destroy(); reject(new Error(`The event stream said only: ${JSON.stringify(text)}`)); }, ms);
    req.on('error', e => { if (!text) { clearTimeout(timer); reject(e); } });
    req.end();
  });
}

// ---------- the page's own state, for render(ui) ----------

/** What the page holds while online, around a state. */
function onlineUi(state, more = {}) {
  return { mode: 'online', state, lastSeen: '', open: null, drafts: {}, pair: { error: '', busy: false }, say: { error: '', busy: false }, note: '', ...more };
}

const deepFreeze = o => { Object.values(o).forEach(v => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };

/** A phone state from made-up facts: three of Sam's orbs, Brady's, four Needs you lines and the chat. */
function madeUpState(overrides = {}) {
  const linesIn = [
    { id: 'l1', kind: 'question', orb: 'o2', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which price column is the list price?', options: [], buttons: ['answer'], data: {} },
    { id: 'l2', kind: 'finished', orb: 'o3', orbName: 'Calendar: sync button', text: 'Calendar is done.', detail: '', options: [], buttons: ['open-mock'], data: {} },
    { id: 'l3', kind: 'suggestion', orb: 'o2', orbName: 'Price book: import', from: 'Brady', fromColor: '#e3a6ff', text: 'Put overhead and profit above tax.', detail: 'Put overhead and profit above tax.', options: [], buttons: ['yes', 'no', 'reword'], data: {} },
    { id: 'l4', kind: 'question', orb: 'o1', orbName: 'Estimates', text: 'Estimates has a question for you.', detail: 'Which way <b>should</b> I go?', options: ['Keep it', 'Change it'], buttons: ['open-orb'], data: {} },
  ];
  return phoneState({
    now: 5000, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models: require('../../../models.json').models,
    own: [
      { id: 'o1', name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working', sats: sats(2, 0, 1, 0), at: 1 },
      { id: 'o2', name: 'Price book: import', model: { id: 'qwen27', name: 'Qwen' }, workspace: 'restomo', state: 'question', waiting: 'question', at: 1 },
      { id: 'o3', name: 'Calendar: sync button', model: { id: 'opus', name: 'Opus' }, workspace: 'restomo', state: 'done', at: 1 },
    ],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' }, at: 1 }],
    colors: { brady: '#e3a6ff' }, lines: linesIn, mockable: new Set(['l2']),
    hub: { busy: false, chat: [{ id: 1, who: 'phone', text: 'Is Brady on the room scan?', at: 1, queued: false }, { id: 2, who: 'main', text: 'Yes. He is on step 2 of 6.', at: 2, queued: false }] },
    ...overrides,
  });
}

module.exports = {
  tempDir, standInHub, turnHub, addOrb, addTeammates, phoneCtx, phoneFile, ask, startServer, pairPhone, listenEvents, sats, MADE_UP_DNS, IPHONE_UA,
  onlineUi, deepFreeze, madeUpState,
};
