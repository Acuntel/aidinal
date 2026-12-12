// Covort's loopback server. main.js starts it with start(ctx) and closes it when Covort quits. It serves the pages
// windows load (the picker, the orbs, the main orb and pages parts add), the page-safe modules and vendor files those
// pages use, the state and events they read, the routes parts add, the word feed dictation engines post to
// (docs/word-feed.md), and speech-to-text for holding an orb. It listens on 127.0.0.1 only: every request needs this
// computer's Host and no other site's Origin, every /api route and part route the page token, and /api/voice/* the voice
// token from voice.json. Requiring it does nothing, and it never writes into the app folder.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const auth = require('./lib/auth');
const routesLib = require('./lib/routes');
const wordFeed = require('./lib/word-feed');
const transcribe = require('./lib/transcribe');
const paths = require('./lib/paths');

const ROOT = __dirname;
const HOST = '127.0.0.1';
const POLL_MS = 5000;                      // how often local models, memory and the dictation program are looked at
const OLLAMA_WAIT_MS = 1500;
const TASKLIST_WAIT_MS = 4000;             // is Handy running: one look at the task list, never longer than a poll
const TIDY_WAIT_MS = 5000;
const TIDY_MIN_WORDS = 6;
const MAX_BODY = 2 * 1024 * 1024;          // a held orb's recording, as base64 text
const MAX_VOICE_BODY = 4096;               // a word feed body is a few dozen bytes
const MAX_PCM = 1440000;                   // 45 seconds of 16 kHz 16-bit mono
const MAX_PROBLEMS = 20;
const GB = 2 ** 30;
const TARGET_KINDS = new Set(['orb', 'hub', 'viewer']);
const VOICE_RATE = Object.freeze({ max: 40, windowMs: 1000 });
const SHORT = 'Record up to 45 seconds at a time.';
const FAILED = 'Something went wrong in Covort. Try again.';
const REFUSAL = Object.freeze({ min: 400, max: 499 });   // the statuses a request check's own refusal may carry
const XTERM = path.join(ROOT, 'node_modules', '@xterm');
// The terminal's files: allowed at /vendor/<name>, and at the /x paths orb.html loads them from today.
const TERMINAL_FILES = Object.freeze([
  ['@xterm/xterm', '/x/xterm.js', path.join(XTERM, 'xterm', 'lib', 'xterm.js')],
  ['@xterm/xterm.css', '/x/xterm.css', path.join(XTERM, 'xterm', 'css', 'xterm.css')],
  ['@xterm/addon-fit', '/x/fit.js', path.join(XTERM, 'addon-fit', 'lib', 'addon-fit.js')],
]);
const PAGE_HEADERS = Object.freeze({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
const TIDY_PROMPT = 'This is a spoken instruction to a coding assistant, written down by a speech-to-text program. Fix only words that were clearly misheard, and add punctuation. Keep every idea, the order and the tone. Do not answer it, shorten it, explain it or add anything.';

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const why = e => String((e && e.message) || e).split(/\r?\n/)[0].replace(/[.\s]+$/, '');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function json(res, code, obj) {
  if (res.headersSent || res.writableEnded) return;
  const text = JSON.stringify(obj);   // before the head, so a value JSON cannot hold fails while a 500 can still be sent
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}
const REFUSALS = Object.freeze({ 403: 'This request is not allowed.', 404: 'There is nothing here.', 405: 'This address does not take that kind of request.' });
const refuse = (res, code) => json(res, code, { error: REFUSALS[code] });
// A file's contents, or null when it is not there (a part's page or file removed since it was added).
const readOrNull = (file, encoding) => fs.promises.readFile(file, encoding).catch(e => {
  if (e.code === 'ENOENT' || e.code === 'EISDIR') return null;
  throw e;
});
// One line in ctx.problems, once, and never more than MAX_PROBLEMS from the server.
function addProblem(ctx, line) {
  if (Array.isArray(ctx.problems) && ctx.problems.length < MAX_PROBLEMS && !ctx.problems.includes(line)) ctx.problems.push(line);
}

// A request check's own refusal, such as a body past its cap: lib/auth.js marks those (expose) and gives them a 4xx.
// No other error is one, whatever status it carries: a program that failed puts its exit code there.
function refusalOf(e) {
  const own = e && e.expose === true && Number.isInteger(e.status) && e.status >= REFUSAL.min && e.status <= REFUSAL.max;
  return own ? { status: e.status, error: String(e.message) } : null;
}

// Answers a request whose handling threw: a refusal as it is, anything else 500 with a plain sentence and one line in
// the problems. When that answer cannot be given whole (its head already went out, or it cannot be sent), the
// connection is cut instead, so the page never waits for an answer that is not coming. It never throws.
function failed(ctx, res, e) {
  try {
    const refusal = refusalOf(e);
    if (!refusal) addProblem(ctx, `A request to the server failed (${why(e)}).`);
    json(res, refusal ? refusal.status : 500, { error: refusal ? refusal.error : FAILED });
  } catch { /* the connection is cut below */ }
  if (!res.writableEnded) res.destroy();
}

// What start takes; anything not given has the app's own value.
function settings(opts) {
  const o = isPlain(opts) ? opts : {};
  const env = isPlain(o.env) ? o.env : process.env;
  return {
    port: Number.isSafeInteger(o.port) && o.port >= 0 && o.port <= 65535 ? o.port : 0,
    token: typeof o.token === 'string' && o.token.length >= 16 ? o.token : crypto.randomBytes(18).toString('hex'),
    voiceToken: crypto.randomBytes(24).toString('hex'),
    voiceFile: typeof o.voiceFile === 'string' ? o.voiceFile : wordFeed.discoveryFile(env),
    windows: typeof o.windows === 'function' ? o.windows : () => [],
    focused: typeof o.focused === 'function' ? o.focused : () => null,
    poll: o.poll !== false,
    fetch: typeof o.fetch === 'function' ? o.fetch : (...a) => globalThis.fetch(...a),
    execFile: typeof o.execFile === 'function' ? o.execFile : childProcess.execFile,
    spawn: typeof o.spawn === 'function' ? o.spawn : childProcess.spawn,
    env, home: typeof o.home === 'string' ? o.home : os.homedir(),
    exists: typeof o.exists === 'function' ? o.exists : null,
    pid: Number.isSafeInteger(o.pid) && o.pid > 0 ? o.pid : process.pid,
    voiceRate: isPlain(o.voiceRate) ? o.voiceRate : VOICE_RATE,
  };
}

// ---------- local models, memory and the dictation program ----------

async function readOllama(base, fetchFn) {
  const get = async p => (await fetchFn(base + p, { signal: AbortSignal.timeout(OLLAMA_WAIT_MS) })).json();
  const sizes = list => Object.fromEntries((Array.isArray(list) ? list : []).filter(m => m && typeof m.name === 'string')
    .map(m => [m.name, Math.round((Number(m.size) || 0) / GB)]));
  try {
    const ps = await get('/api/ps'), tags = await get('/api/tags');
    return { up: true, live: sizes(ps && ps.models), disk: sizes(tags && tags.models) };
  } catch {
    return { up: false, live: {}, disk: {} };
  }
}

function handyRunning(execFileFn) {
  return new Promise(resolve => {
    try {
      execFileFn('tasklist', ['/FI', 'IMAGENAME eq handy.exe', '/NH'], { windowsHide: true, timeout: TASKLIST_WAIT_MS }, (e, out) => resolve(/handy\.exe/i.test(String(out || ''))));
    } catch {
      resolve(false);
    }
  });
}

const memoryNow = () => ({ total: Math.round(os.totalmem() / GB), used: Math.round((os.totalmem() - os.freemem()) / GB) });

function createStatus(ctx, o, emit, { engineNow, warmNow }) {
  let ollama = { up: false, live: {}, disk: {} }, voice = { installed: false, on: false, engine: '' }, pulls = {};
  const now = () => ({ ollama, voice, pulls, memory: memoryNow() });
  const tell = () => emit('status', now());
  const engineOrNone = () => { try { return engineNow(); } catch { return null; } };
  const warmOrNone = () => { try { return warmNow(); } catch { return null; } };
  // Never fails: Ollama that does not answer is down, and a dictation program that cannot be found is not there.
  async function poll() {
    ollama = await readOllama(ctx.cfg.ollama, o.fetch);
    const engine = warmOrNone() || engineOrNone();
    voice = !engine ? { installed: false, on: false, engine: '' }
      : { installed: true, on: engine.kind === 'handy' ? await handyRunning(o.execFile) : true, engine: engine.kind };
    tell();
  }
  const setPull = (id, pct) => { pulls = pct === null ? Object.fromEntries(Object.entries(pulls).filter(([k]) => k !== id)) : { ...pulls, [id]: pct }; tell(); };
  // Downloads a local model with Ollama, telling the pages how far along it is.
  function pull(m) {
    if (has(pulls, m.id)) return;
    setPull(m.id, 0);
    const pathVar = (ctx.tools && ctx.tools.pathVar) || paths.envGet(o.env, 'Path') || '';
    let child = null;
    try { child = o.spawn('ollama', ['pull', m.model], { env: paths.cleanPathEnv(o.env, pathVar), windowsHide: true }); } catch { setPull(m.id, null); return; }
    const progress = d => {
      const all = String(d).match(/(\d{1,3})%/g);
      const pct = all ? Math.min(100, Number(all[all.length - 1].slice(0, -1))) : null;
      if (pct !== null && pct !== pulls[m.id]) setPull(m.id, pct);
    };
    if (child.stdout) child.stdout.on('data', progress);
    if (child.stderr) child.stderr.on('data', progress);
    child.on('error', () => setPull(m.id, null));
    child.on('exit', () => { setPull(m.id, null); poll(); });
  }
  return { now, poll, pull, engineNow: engineOrNone, warmNow: warmOrNone, ollama: () => ollama };
}

// ---------- tidy up dictated words ----------
// First a plain word list (box/words.json: what was heard -> what was meant). Then, only if the small tidy-up model is
// on this computer, it fixes obvious mishearings. It has five seconds and may not change the length much; if it fails
// either test, the words go through as heard.
function readWords() {
  try {
    const words = JSON.parse(fs.readFileSync(path.join(ROOT, 'box', 'words.json'), 'utf8'));
    return isPlain(words) ? Object.fromEntries(Object.entries(words).filter(([k, v]) => k && typeof v === 'string')) : {};
  } catch {
    return {};
  }
}

/**
 * Dictated words, tidied: the word list, then the tidy-up model when it is on disk.
 * @param {string} text the words as heard
 * @param {{cfg: object, disk: object, fetchFn: Function}} deps cfg has ollama and cleaner; disk names the models on disk
 * @returns {Promise<string>}
 */
async function tidy(text, { cfg, disk, fetchFn }) {
  const words = readWords();
  const out = Object.entries(words).reduce((s, [heard, meant]) => s.replace(new RegExp('\\b' + escapeRe(heard) + '\\b', 'gi'), meant), String(text || '').trim());
  const cleaner = cfg.cleaner;
  if (!out || !cleaner || disk[cleaner] === undefined || out.split(/\s+/).length < TIDY_MIN_WORDS) return out;
  try {
    const names = [...new Set(Object.values(words))].join(', ');
    const prompt = TIDY_PROMPT + (names ? ' Names that may appear: ' + names + '.' : '') + ' Return only the corrected text.\n\n' + out;
    const r = await (await fetchFn(cfg.ollama + '/api/generate', { method: 'POST', signal: AbortSignal.timeout(TIDY_WAIT_MS),
      body: JSON.stringify({ model: cleaner, stream: false, think: false, keep_alive: '60m', options: { temperature: 0, num_predict: 400 }, prompt }) })).json();
    const fixed = String((r && r.response) || '').trim().replace(/^["“]|["”]$/g, '');
    if (fixed && fixed.length > out.length * 0.7 && fixed.length < out.length * 1.3) return fixed;
  } catch { /* the words go through as heard */ }
  return out;
}

// ---------- events to the pages ----------

function createEvents() {
  let clients = new Set();
  return {
    open(req, res) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1500\n\n');
      clients = new Set([...clients, res]);
      req.on('close', () => { clients = new Set([...clients].filter(c => c !== res)); });
    },
    emit(type, data) {
      const line = `data: ${JSON.stringify({ type, ...data })}\n\n`;
      clients.forEach(res => { try { res.write(line); } catch { /* a page that went away */ } });
    },
    end() { clients.forEach(res => { try { res.end(); } catch { /* already gone */ } }); clients = new Set(); },
  };
}

// ---------- the routes ----------

const configOf = ctx => (isPlain(ctx.config) ? ctx.config : {});

// Holding an orb: its recording becomes words with whatever this computer has. The running LocalFlow's warm door gets
// the WAV from memory; a program run for it gets a temp WAV file, removed after. A warm call that fails leaves the hold
// to the next engine at once. A door that is not the running LocalFlow's (lib/transcribe.js fallbackOf) is passed over
// for the rest of this run until serve.json names another, and says why once in the Needs you list (its kind and status
// only), so no later hold waits on it.
function transcribeRoute(ctx, o, status) {
  let dead = new Set();
  return async (req, res, { body }) => {
    const pcm = isPlain(body) && typeof body.pcm === 'string' ? Buffer.from(body.pcm, 'base64') : Buffer.alloc(0);
    if (!pcm.length || pcm.length % 2 || pcm.length > MAX_PCM) return json(res, 400, { error: SHORT });
    const wavBytes = Buffer.concat([transcribe.wavHeader(pcm.length), pcm]);
    const warm = status.warmNow();
    if (warm && !dead.has(transcribe.doorKey(warm))) {
      try {
        return json(res, 200, { text: await transcribe.runWarm(warm, wavBytes) });
      } catch (e) {
        const fell = transcribe.fallbackOf(e);   // the next engine takes this hold
        if (fell.dead) { dead = new Set([...dead, transcribe.doorKey(warm)]); addProblem(ctx, fell.line); }
      }
    }
    const engine = status.engineNow();
    if (!engine) return json(res, 503, { error: transcribe.NONE });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-voice-'));
    try {
      const wav = path.join(dir, 'hold.wav');
      fs.writeFileSync(wav, wavBytes);
      const text = await transcribe.run(engine, wav, o.execFile);
      return json(res, 200, { text: engine.tidy ? await tidy(text, { cfg: ctx.cfg, disk: status.ollama().disk, fetchFn: o.fetch }) : text });
    } catch {
      return json(res, 503, { error: transcribe.failed(engine) });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  };
}

function apiRoutes(ctx, o, { status, events, feed }) {
  const config = () => configOf(ctx);
  const models = () => (Array.isArray(ctx.cfg && ctx.cfg.models) ? ctx.cfg.models : []);
  const orbFor = id => (!id || !(ctx.orbs instanceof Map) ? null : ctx.orbs.get(id) || [...ctx.orbs.values()].find(r => r && r.orbId === id) || null);
  const extrasFor = rec => { try { const x = rec && typeof ctx.stateExtras === 'function' ? ctx.stateExtras(rec) : null; return isPlain(x) ? x : {}; } catch { return {}; } };
  return {
    // The picker, orbs and main orb read this. agents and notes stay empty for app.html until the main orb replaces it.
    state(req, res, { query }) {
      const base = { models: models().map(m => ({ id: m.id, name: m.name, full: m.full, kind: m.kind, color: m.color, note: m.note, size: m.size || 0, tag: m.model })),
        agents: [], notes: [], ...status.now(), look: config().look || null, person: config().person || null, engine: isPlain(ctx.engine) ? ctx.engine : feed.engine() };
      return { ...extrasFor(orbFor(query.get('orb'))), ...base };
    },
    events(req, res) { events.open(req, res); },
    // This week's use, from the part that keeps it (ctx.usage); nothing is run to find it out.
    async usage(req, res, { query }) {
      const source = ctx.usage;
      const read = typeof source === 'function' ? source : isPlain(source) && typeof source.read === 'function' ? q => source.read(q) : null;
      const answer = read ? await read(Object.fromEntries(query)) : null;
      return isPlain(answer) ? answer : { at: 0, week: null };
    },
    // The main orb steering the other orbs (hubctl.js).
    async hub(req, res, { url, body }) {
      const hub = ctx.hub;
      if (!hub || typeof hub.act !== 'function') return json(res, 404, { error: 'The main orb is not running.' });
      let cmd = '';
      try { cmd = decodeURIComponent(url.pathname.slice('/api/hub/'.length)); } catch { return json(res, 400, { error: 'The command name is not valid.' }); }
      const r = await hub.act(cmd, isPlain(body) ? body : {});
      return json(res, isPlain(r) && r.error ? 400 : 200, isPlain(r) ? r : {});
    },
    pull(req, res, { body }) {
      const m = isPlain(body) ? models().find(x => x.id === body.id) : null;
      if (!m || m.kind !== 'local') return { error: 'Only a local model can be downloaded.' };
      status.pull(m);
      return { ok: true };
    },
    transcribe: transcribeRoute(ctx, o, status),
    // A dictation engine's post (docs/word-feed.md): lengths only, checked against the format.
    words(req, res, { body }) {
      const checked = wordFeed.parse(body);
      return checked.ok ? json(res, 200, feed.handle(checked.value)) : json(res, 400, { ok: false, error: checked.error });
    },
  };
}

function buildTable(ctx, api) {
  const table = routesLib.createRoutes({ root: ROOT, pages: ctx.pages, http: ctx.http });
  table.pages({ '/': path.join(ROOT, 'app.html'), '/orb': path.join(ROOT, 'orb.html'), '/hub': () => (ctx.hub && typeof ctx.hub.page === 'function' ? ctx.hub.page() : '') });
  table.file('/icon.svg', path.join(ROOT, 'icon.svg'));
  TERMINAL_FILES.forEach(([name, legacy, file]) => { table.vendor(name, file); table.file(legacy, file); });
  table.add('GET', '/api/state', api.state);
  table.add('GET', '/api/events', api.events);
  table.add('GET', '/api/usage', api.usage);
  table.add('POST', '/api/hub/*', api.hub);
  table.add('POST', '/api/pull', api.pull);
  table.add('POST', '/api/orb-transcribe', api.transcribe);
  table.add('POST', '/api/voice/words', api.words, { auth: 'voice' });
  return table;
}

// ---------- the server ----------

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const failed = e => { server.removeListener('listening', ready); reject(e); };
    const ready = () => { server.removeListener('error', failed); resolve(server.address().port); };
    server.once('error', failed);
    server.once('listening', ready);
    server.listen(port, HOST);
  });
}

async function listenAny(server, port) {
  try {
    return await listen(server, port);
  } catch (e) {
    if (port && e.code === 'EADDRINUSE') return listen(server, 0);
    throw e;
  }
}

function createHandler(ctx, o, { table, voiceRate, getPort }) {
  const hosts = () => [`${HOST}:${getPort()}`, `localhost:${getPort()}`];
  const origins = () => hosts().map(h => `http://${h}`);
  const pageToken = (req, url) => auth.sameToken(String(req.headers['x-aidinal'] || url.searchParams.get('t') || ''), o.token);

  async function page(res, hit) {
    const text = hit.render ? await hit.render() : await readOrNull(hit.file, 'utf8');
    if (typeof text !== 'string' || !text) return refuse(res, 404);
    res.writeHead(200, PAGE_HEADERS);
    return res.end(text.split('__TOKEN__').join(o.token));
  }
  async function file(res, hit) {
    const data = await readOrNull(hit.file);
    if (!data) return refuse(res, 404);
    res.writeHead(200, { 'content-type': hit.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    return res.end(data);
  }
  async function voice(req, res, url, hit) {
    if (!auth.sameToken(String(req.headers['x-aidinal-voice'] || ''), o.voiceToken)) return refuse(res, 403);
    if (!hit || hit.auth !== 'voice') return refuse(res, url.pathname === '/api/voice/words' ? 405 : 404);
    if (!voiceRate.take('voice')) return json(res, 429, { ok: false, error: 'The word feed is getting more posts than it takes. Wait a moment.' });
    const body = await auth.readBody(req, MAX_VOICE_BODY);
    return hit.handler(req, res, { url, query: url.searchParams, body });
  }
  async function route(req, res, url, hit) {
    const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await auth.readBody(req, MAX_BODY) : null;
    const result = await hit.handler(req, res, { url, query: url.searchParams, body });
    if (!res.headersSent && !res.writableEnded) json(res, isPlain(result) && typeof result.error === 'string' ? 400 : 200, result === undefined ? {} : result);
  }
  async function handle(req, res) {
    const url = new URL(req.url || '/', `http://${HOST}`);
    if (!auth.hostAllowed(req.headers.host, hosts()) || !auth.originAllowed(req.headers.origin, origins())) return refuse(res, 403);
    const hit = table.match(req.method, url.pathname);
    if (url.pathname.startsWith('/api/voice/')) return voice(req, res, url, hit);
    if (!hit) return refuse(res, url.pathname.startsWith('/api/') && !pageToken(req, url) ? 403 : 404);
    if (hit.kind === 'page') return page(res, hit);
    if (hit.kind === 'file') return file(res, hit);
    if (hit.auth !== 'page' || !pageToken(req, url)) return refuse(res, 403);
    return route(req, res, url, hit);
  }
  return (req, res) => {
    handle(req, res).catch(e => failed(ctx, res, e));
  };
}

// The word feed for this server: a start is for the orb, main orb or viewer window whose handle the engine gave.
function feedFor(ctx, o) {
  const kindOf = w => { try { const k = typeof ctx.kindOf === 'function' ? ctx.kindOf(w) : null; return typeof k === 'string' ? k : null; } catch { return null; } };
  const windows = () => { try { return Array.from(o.windows() || []); } catch { return []; } };
  const focused = () => { try { return o.focused() || null; } catch { return null; } };
  const live = w => w && !(typeof w.isDestroyed === 'function' && w.isDestroyed()) && TARGET_KINDS.has(kindOf(w));
  return wordFeed.createFeed({
    deliver: (win, name, payload) => ctx.send(win, name, payload),
    pick: hwnd => wordFeed.pickTarget({ hwnd, focused: focused(), targets: windows().filter(live).map(w => ({ win: w, hwnd: wordFeed.handleOf(w) })) }),
    onHello: hello => { ctx.engine = hello; if (ctx.bus && typeof ctx.bus.emit === 'function') ctx.bus.emit('engine', hello); },
  });
}

/**
 * Starts the server on 127.0.0.1, writes voice.json for dictation engines, and begins looking at local models.
 * @param {object} ctx the shell context (cfg, config, pages, http, hub, orbs, kindOf, send, bus, usage, stateExtras)
 * @param {{port?: number, token?: string, voiceFile?: string, windows?: () => object[], focused?: () => object|null,
 *   poll?: boolean, fetch?: Function, execFile?: Function, spawn?: Function, env?: object, home?: string,
 *   exists?: Function, pid?: number, voiceRate?: {max: number, windowMs: number}}} [opts] port 0 takes a free one;
 *   a taken port does too. windows and focused are Electron's, for the window a dictation start is for. voiceFile ''
 *   writes no voice.json.
 * @returns {Promise<{port: number, token: string, voiceFile: string, url: (p: string) => string, close: () => Promise<void>,
 *   feed: object, poll: () => Promise<void>}>}
 */
async function start(ctx, opts) {
  if (!ctx || typeof ctx !== 'object' || !isPlain(ctx.cfg)) throw new Error('The server needs the shell context with its models list.');
  const o = settings(opts);
  let port = 0;
  const events = createEvents();
  const feed = feedFor(ctx, o);
  const engineNow = () => transcribe.engineFor(configOf(ctx), { env: o.env, home: o.home, ...(o.exists ? { exists: o.exists } : {}) });
  const warmNow = () => transcribe.warmFor(configOf(ctx), { env: o.env });
  const status = createStatus(ctx, o, events.emit, { engineNow, warmNow });
  const table = buildTable(ctx, apiRoutes(ctx, o, { status, events, feed }));
  const server = http.createServer(createHandler(ctx, o, { table, voiceRate: auth.rateLimiter(o.voiceRate), getPort: () => port }));
  port = await listenAny(server, o.port);
  try {
    if (o.voiceFile) wordFeed.writeDiscovery(o.voiceFile, { port, token: o.voiceToken, pid: o.pid });
  } catch (e) {
    addProblem(ctx, `Covort could not write voice.json, so dictation programs cannot move the orbs (${why(e)}).`);
  }
  const timer = o.poll ? setInterval(() => status.poll(), POLL_MS) : null;
  if (timer && typeof timer.unref === 'function') timer.unref();
  if (o.poll) status.poll();
  let closing = null;
  const close = () => {
    if (!closing) {
      closing = new Promise(resolve => {
        if (timer) clearInterval(timer);
        feed.close();
        if (o.voiceFile) wordFeed.removeDiscovery(o.voiceFile, o.voiceToken);
        events.end();
        server.close(() => resolve());
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    }
    return closing;
  };
  return Object.freeze({ port, token: o.token, voiceFile: o.voiceFile, url: p => `http://${HOST}:${port}${p}`, close, feed, poll: () => status.poll() });
}

module.exports = { start, tidy };
