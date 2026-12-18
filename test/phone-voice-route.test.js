'use strict';
// The phone's microphone route (TB decision 4, lib/phone-voice.js): POST /api/phone/voice takes one part of a recording,
// 16 kHz mono 16-bit PCM WAV of at most 110 seconds and 4 MB, and answers {text}. LocalFlow's warm door writes it down
// first, its slower start from a temp file as the fallback, through lib/transcribe.js; nothing is kept on disk or said in
// a log. Refused before anything is written down: another site by Origin or Sec-Fetch-Site, a body that is not a WAV, a
// part too large or too long, a device past its parts a minute or sending two at once. Then through the phone listener
// itself: only a paired phone, on its own host, never through Funnel. A made-up transcribe door, or a made-up command
// as the transcribe setting; port 0 and temp folders. No microphone, no model and no real LocalFlow is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const transcribe = require('../lib/transcribe');
const auth = require('../lib/auth');
const voiceRoutes = require('../lib/phone-voice');
const { phoneCtx, startServer, pairPhone, MADE_UP_DNS } = require('./fixtures/phone/stand-ins');

const ROUTE = '/api/phone/voice';
const RATE = 16000;
const T0 = 1_760_000_000_000;
const MINUTE = 60 * 1000;
const WORDS = 'Check the tax table, then send me the total.';
const SPEECH_DOWN = 'Covort could not write this down because the speech model on the computer is not running.';
const WARM = Object.freeze({ kind: 'localflow-warm', name: 'LocalFlow', port: 40123, token: 'a'.repeat(64), pid: 4242, tidy: false });
const ENGINE = Object.freeze({ kind: 'localflow', name: 'LocalFlow', file: 'python.exe', args: Object.freeze(['-m', 'localflow.transcribe_file', '{wav}']), cwd: '', tidy: false });
const FIXTURE = path.join(__dirname, 'fixtures', 'phone', 'voice-words.js');

// ---------- made-up sound ----------

function pcmOf(seconds, hz = 220) {
  const n = Math.round(seconds * RATE), pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * hz * i / RATE)), i * 2);
  return pcm;
}
const wavOf = pcm => Buffer.concat([transcribe.wavHeader(pcm.length), pcm]);
const samples = n => Buffer.alloc(n * 2, 1);

// A WAV header like Covort's with one field changed.
function oddWav({ at, value, size = 2, pcm = pcmOf(0.1) }) {
  const wav = wavOf(pcm);
  if (size === 4) wav.writeUInt32LE(value, at); else if (size === 2) wav.writeUInt16LE(value, at); else wav.write(value, at, 'ascii');
  return wav;
}

// ---------- a made-up transcribe door ----------

function fakeDoor(o = {}) {
  const calls = [];
  let holds = [];
  const api = {
    WARM_TIMEOUT_MS: transcribe.WARM_TIMEOUT_MS, wavHeader: transcribe.wavHeader, fallbackOf: transcribe.fallbackOf, doorKey: transcribe.doorKey,
    warmFor(config, deps) { calls.push(['warmFor', config, deps]); return o.warm === undefined ? WARM : o.warm; },
    async runWarm(engine, wav, opts) {
      calls.push(['runWarm', Buffer.from(wav), opts]);
      if (o.hold) await new Promise(resolve => { holds = [...holds, resolve]; });
      if (o.warmFails) throw o.warmFails;
      return typeof o.words === 'string' ? o.words : WORDS;
    },
    engineFor(config, deps) { calls.push(['engineFor', config, deps]); return o.engine === undefined ? ENGINE : o.engine; },
    async run(engine, file, exec) {
      calls.push(['run', file, fs.readFileSync(file), fs.existsSync(file)]);
      if (o.runFails) throw new Error('LocalFlow could not turn the recording into words (exit 1).');
      return typeof o.words === 'string' ? o.words : WORDS;
    },
  };
  // Every part held so far is let go.
  const release = () => { const now = holds; holds = []; now.forEach(resolve => resolve()); };
  return { api, calls, release };
}

// The route module alone, behind a stand-in for the listener: its deps as the listener makes them, the device named by
// a header, and the module's own match. ORIGIN is the page's own.
async function standIn(t, { door = fakeDoor(), clock = { t: T0 }, writes = 60, config = {}, idleMs } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-voice-route-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const reports = [];
  const sendJson = (res, status, value, extra = {}) => {
    const body = JSON.stringify(value);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body), ...extra });
    res.end(body);
  };
  const limiter = max => auth.rateLimiter({ max, windowMs: MINUTE, now: () => clock.t });
  const deps = { ctx: { config }, file: '', send: sendJson, security: {}, origins: () => ['http://127.0.0.1:47318', `https://${MADE_UP_DNS}:8443`],
    stateFor: () => ({}), broadcast: () => 0, reportOnce: line => reports.push(line), now: () => clock.t, budget: { reads: limiter(240), writes: limiter(writes) } };
  const made = voiceRoutes.create(deps, { transcribe: door.api, tmp, env: { LOCALAPPDATA: tmp }, ...(idleMs ? { idleMs } : {}) });
  const server = http.createServer((req, res) => {
    const route = voiceRoutes.match(req.method, req.url);
    if (!route) { sendJson(res, 404, { error: 'There is nothing here.' }); return; }
    made.handlers[route.name]({ req, res, query: new URLSearchParams(), body: null, device: { id: String(req.headers['x-device'] || 'd1'), name: 'iPhone' }, route });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { made.close(); server.close(() => resolve()); server.closeAllConnections(); }));
  return { port: server.address().port, door, reports, tmp, clock };
}

// One post of bytes. chunked: no content-length, the body in pieces.
function post(port, body, { type = 'audio/wav', headers = {}, chunked = false, at = ROUTE, host } = {}) {
  return new Promise((resolve, reject) => {
    const all = { host: host || `127.0.0.1:${port}`, ...(type ? { 'content-type': type } : {}), ...(chunked ? {} : { 'content-length': body.length }), ...headers };
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: at, headers: all, setHost: false, timeout: 20000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      });
    });
    req.on('timeout', () => req.destroy(new Error('no answer in 20 s')));
    req.on('error', reject);
    if (chunked) { for (let at2 = 0; at2 < body.length; at2 += 65536) req.write(body.subarray(at2, at2 + 65536)); req.end(); } else req.end(body);
  });
}

const leftIn = dir => fs.readdirSync(dir);

// ---------- writing a part down ----------

test('a part goes to LocalFlow\'s warm door first, in Covort\'s own header, with time to write it down, and comes back as {text}', async t => {
  const { port, door, reports, tmp } = await standIn(t);
  const pcm = pcmOf(3.5);
  const r = await post(port, wavOf(pcm), { headers: { 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:47318' } });
  assert.deepEqual([r.status, r.json], [200, { text: WORDS }]);
  assert.equal(r.headers['cache-control'], 'no-store');
  const [warmCall] = door.calls.filter(c => c[0] === 'runWarm');
  assert.deepEqual(warmCall[1], wavOf(pcm), 'the door gets the part whole, in the header Covort writes');
  assert.ok(warmCall[2].timeoutMs >= transcribe.WARM_TIMEOUT_MS && warmCall[2].timeoutMs <= transcribe.WARM_TIMEOUT_MS + 4000, `a short part waits about as long as a hold: ${warmCall[2].timeoutMs}`);
  assert.equal(door.calls.filter(c => c[0] === 'engineFor').length, 0, 'the slower start is never asked');
  assert.deepEqual(door.calls.find(c => c[0] === 'warmFor')[2], { env: { LOCALAPPDATA: tmp } }, 'serve.json is looked for where the environment says');
  assert.deepEqual([reports, leftIn(tmp)], [[], []], 'nothing said, nothing written');
  const long = await post(port, wavOf(pcmOf(110)));
  assert.equal(long.status, 200, 'a whole 110 second part fits');
  const longCall = door.calls.filter(c => c[0] === 'runWarm')[1];
  assert.ok(longCall[2].timeoutMs >= transcribe.WARM_TIMEOUT_MS + 60000, `a long part gets longer: ${longCall[2].timeoutMs}`);
});

test('when the warm door fails, the slower start writes it down from a temp file that is gone once it answers', async t => {
  const refused = Object.assign(new Error('LocalFlow could not be reached (connect ECONNREFUSED).'), { kind: 'refused' });
  const door = fakeDoor({ warmFails: refused });
  const { port, reports, tmp } = await standIn(t, { door });
  const pcm = pcmOf(1.25);
  const r = await post(port, wavOf(pcm));
  assert.deepEqual([r.status, r.json], [200, { text: WORDS }]);
  const ran = door.calls.find(c => c[0] === 'run');
  assert.ok(ran[1].startsWith(tmp + path.sep), `the temp file is in the temp folder: ${ran[1]}`);
  assert.deepEqual([ran[2], ran[3]], [wavOf(pcm), true], 'the program reads the part as it came');
  assert.deepEqual(leftIn(tmp), [], 'the temp file and its folder are gone');
  assert.equal(reports.length, 1, 'the dead door is said once');
  assert.doesNotMatch(reports[0], /tax|total|Check/, 'never with the words');
  assert.match(reports[0], /LocalFlow's warm door could not be reached/);
  await post(port, wavOf(pcm));
  assert.equal(door.calls.filter(c => c[0] === 'runWarm').length, 1, 'a door that is not LocalFlow\'s is passed over after');
  assert.equal(reports.length, 1);
});

test('a warm door still loading is asked again next time; with neither door, or both failing, the speech model is not running', async t => {
  const loading = Object.assign(new Error('LocalFlow answered 503.'), { kind: 'status', status: 503 });
  const slow = fakeDoor({ warmFails: loading, runFails: true });
  const one = await standIn(t, { door: slow });
  for (let i = 0; i < 2; i++) {
    const r = await post(one.port, wavOf(pcmOf(0.5)));
    assert.deepEqual([r.status, r.json], [503, { error: SPEECH_DOWN }]);
  }
  assert.equal(slow.calls.filter(c => c[0] === 'runWarm').length, 2, 'a door that is loading is not dead');
  assert.deepEqual([one.reports, leftIn(one.tmp)], [[], []], 'the temp file is gone after a failed run too');
  const none = await standIn(t, { door: fakeDoor({ warm: null, engine: null }) });
  const r = await post(none.port, wavOf(pcmOf(0.5)));
  assert.deepEqual([r.status, r.json], [503, { error: SPEECH_DOWN }]);
  assert.deepEqual(leftIn(none.tmp), []);
});

test('the words come back clean: no control or hidden character, line breaks kept, and a part with no words is empty', async t => {
  const door = fakeDoor({ words: '  First line.\r\nSecond\u200b line\u0007 here.\tDone.  ' });
  const { port } = await standIn(t, { door });
  const r = await post(port, wavOf(pcmOf(0.5)));
  assert.deepEqual(r.json, { text: 'First line.\nSecond line here. Done.' });
  const quiet = await standIn(t, { door: fakeDoor({ words: '' }) });
  assert.deepEqual((await post(quiet.port, wavOf(pcmOf(0.5)))).json, { text: '' });
});

// ---------- what is refused before anything is written down ----------

test('a part that is not 16 kHz mono 16-bit WAV, holds no sound, or runs past 110 seconds is refused, and nothing is written down', async t => {
  const { port, door } = await standIn(t);
  const FORMAT = 'Covort takes a recording only as 16 kHz mono 16-bit WAV.';
  const cases = [
    ['not RIFF', oddWav({ at: 0, value: 'RIFX', size: 'text' }), 400, FORMAT],
    ['not WAVE', oddWav({ at: 8, value: 'AVI ', size: 'text' }), 400, FORMAT],
    ['44.1 kHz', oddWav({ at: 24, value: 44100, size: 4 }), 400, FORMAT],
    ['stereo', oddWav({ at: 22, value: 2 }), 400, FORMAT],
    ['8-bit', oddWav({ at: 34, value: 8 }), 400, FORMAT],
    ['not PCM', oddWav({ at: 20, value: 3 }), 400, FORMAT],
    ['a data size past the end', oddWav({ at: 40, value: 99999, size: 4 }), 400, FORMAT],
    ['an odd data size', Buffer.concat([oddWav({ at: 40, value: 3, size: 4, pcm: Buffer.alloc(4) })]), 400, FORMAT],
    ['no data chunk', wavOf(pcmOf(0.1)).subarray(0, 36), 400, FORMAT],
    ['a few bytes', Buffer.from('RIFF'), 400, FORMAT],
    ['an empty body', Buffer.alloc(0), 400, 'The recording held no sound.'],
    ['no samples', wavOf(Buffer.alloc(0)), 400, 'The recording held no sound.'],
    ['one sample past 110 seconds', wavOf(samples(110 * RATE + 1)), 413, 'A part of a recording is at most 110 seconds, so Covort could not write this one down.'],
  ];
  for (const [i, [why, body, status, error]] of cases.entries()) {
    const r = await post(port, body, { headers: { 'x-device': `d${i}` } });   // one device each, so no minute runs out
    assert.deepEqual([r.status, r.json], [status, { error }], why);
  }
  assert.deepEqual(door.calls, [], 'the door is never asked');
});

test('a WAV with another chunk before its sound is read past it; a part over 4 MB is refused, said or not in its length', async t => {
  const { port, door } = await standIn(t);
  const pcm = pcmOf(0.2);
  const list = Buffer.concat([Buffer.from('LIST'), Buffer.from([5, 0, 0, 0]), Buffer.from('INFOx'), Buffer.alloc(1)]);
  const wav = wavOf(pcm);
  const withList = Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)]);
  withList.writeUInt32LE(withList.length - 8, 4);
  assert.equal((await post(port, withList)).status, 200);
  assert.deepEqual(door.calls.find(c => c[0] === 'runWarm')[1], wav, 'the door gets Covort\'s own header and the sound only');
  const TOO_BIG = 'A part of a recording is at most 4 MB, so Covort could not write this one down.';
  const big = Buffer.alloc(4 * 1024 * 1024 + 2);
  const said = await post(port, big);
  assert.deepEqual([said.status, said.json], [413, { error: TOO_BIG }], 'its length says so');
  const streamed = await post(port, big, { chunked: true });
  assert.deepEqual([streamed.status, streamed.json], [413, { error: TOO_BIG }], 'it says no length and is cut while it comes');
  assert.equal(door.calls.filter(c => c[0] === 'runWarm').length, 1);
});

test('only a WAV is taken, and only from the page itself: another site by Origin or Sec-Fetch-Site is refused', async t => {
  const { port, door } = await standIn(t);
  const wav = wavOf(pcmOf(0.2));
  const SITE = 'The phone page answers only to itself.';
  for (const [why, opts, status, error] of [
    ['JSON', { type: 'application/json' }, 415, 'Send the recording as a WAV file.'],
    ['no type', { type: '' }, 415, 'Send the recording as a WAV file.'],
    ['cross-site', { headers: { 'sec-fetch-site': 'cross-site' } }, 403, SITE],
    ['same-site', { headers: { 'sec-fetch-site': 'same-site' } }, 403, SITE],
    ['another Origin', { headers: { origin: 'https://example.com' } }, 403, SITE],
    ['the opaque origin', { headers: { origin: 'null' } }, 403, SITE],
  ]) {
    const r = await post(port, wav, opts);
    assert.deepEqual([r.status, r.json], [status, { error }], why);
  }
  assert.deepEqual(door.calls, []);
  for (const type of ['audio/wav', 'audio/wave', 'audio/x-wav', 'AUDIO/WAV; codecs=1']) assert.equal((await post(port, wav, { type })).status, 200, type);
  for (const site of ['same-origin', 'none']) assert.equal((await post(port, wav, { headers: { 'sec-fetch-site': site } })).status, 200, site);
  assert.equal((await post(port, wav, { headers: { origin: `https://${MADE_UP_DNS}:8443` } })).status, 200, 'its Tailscale address');
});

test('a device sends at most 8 parts a minute, one at a time, and each part counts against its writes', async t => {
  const clock = { t: T0 };
  const { port, door } = await standIn(t, { clock });
  const wav = wavOf(pcmOf(0.1));
  for (let i = 0; i < 8; i++) assert.equal((await post(port, wav)).status, 200, `part ${i + 1}`);
  const ninth = await post(port, wav);
  assert.deepEqual([ninth.status, ninth.json], [429, { error: 'This device sent too many recordings in a minute, so wait a moment and try again.' }]);
  assert.equal((await post(port, wav, { headers: { 'x-device': 'd2' } })).status, 200, 'another device has its own minute');
  clock.t += MINUTE;
  assert.equal((await post(port, wav)).status, 200, 'the next minute');
  assert.equal(door.calls.filter(c => c[0] === 'runWarm').length, 10);
  const tight = await standIn(t, { writes: 2 });
  assert.equal((await post(tight.port, wav)).status, 200);
  assert.equal((await post(tight.port, wav)).status, 200);
  const over = await post(tight.port, wav);
  assert.deepEqual([over.status, over.json], [429, { error: 'This device made too many changes in a minute, so wait a moment and try again.' }], 'the writes every route shares');
});

test('a second part from the same device while one is being written down waits its turn; two devices at once at most', async t => {
  const door = fakeDoor({ hold: true });
  const { port } = await standIn(t, { door });
  const wav = wavOf(pcmOf(0.1));
  const first = post(port, wav);
  await waitFor(() => door.calls.some(c => c[0] === 'runWarm'));
  const again = await post(port, wav);
  assert.deepEqual([again.status, again.json], [429, { error: 'Covort is still writing down this device\'s last part, so wait a moment and try again.' }]);
  assert.equal(again.headers['retry-after'], '2', 'the page waits and sends it again by itself');
  for (let i = 0; i < 10; i++) assert.equal((await post(port, wav)).status, 429);
  const second = post(port, wav, { headers: { 'x-device': 'd2' } });
  await waitFor(() => door.calls.filter(c => c[0] === 'runWarm').length === 2);
  const third = await post(port, wav, { headers: { 'x-device': 'd3' } });
  assert.deepEqual([third.status, third.json], [429, { error: 'Covort is writing down two recordings already, so wait a moment and try again.' }]);
  assert.equal(third.headers['retry-after'], '2');
  door.release();
  const answers = await Promise.all([first, second]);
  assert.deepEqual(answers.map(r => r.status), [200, 200]);
  const next = post(port, wav);
  await waitFor(() => door.calls.filter(c => c[0] === 'runWarm').length === 3);
  door.release();
  assert.equal((await next).status, 200, 'once written down, the device may send again, and the eleven refused while it waited used none of its minute');
});

test('a part that stops arriving is let go after a quiet while, so a slow device cannot hold its turn', async t => {
  const { port, door } = await standIn(t, { idleMs: 200 });
  const answer = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: ROUTE, setHost: false,
      headers: { host: `127.0.0.1:${port}`, 'content-type': 'audio/wav', 'content-length': 100000 } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    req.write(wavOf(pcmOf(0.1)).subarray(0, 1000));
  });
  assert.deepEqual(answer, { status: 408, json: { error: 'The recording stopped arriving, so Covort could not write it down.' } });
  assert.deepEqual(door.calls, []);
  assert.equal((await post(port, wavOf(pcmOf(0.1)))).status, 200, 'its turn is free again');
});

async function waitFor(check, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('waited too long');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test('the module names its one route, matches only it, and its handler refuses a request with no device', () => {
  assert.deepEqual(voiceRoutes.ROUTES, [{ method: 'POST', path: ROUTE }]);
  assert.ok(Object.isFrozen(voiceRoutes.ROUTES) && Object.isFrozen(voiceRoutes.ROUTES[0]));
  assert.deepEqual(voiceRoutes.match('POST', ROUTE), { name: 'voice', raw: true }, 'it reads its own body');
  for (const [m, p] of [['GET', ROUTE], ['POST', `${ROUTE}/x`], ['POST', '/api/phone/say'], ['PUT', ROUTE]]) assert.equal(voiceRoutes.match(m, p), null, `${m} ${p}`);
  assert.equal(voiceRoutes.MAX_PART_BYTES, 4 * 1024 * 1024);
  assert.equal(voiceRoutes.PART_SECONDS, 110);
});

// ---------- through the phone listener itself ----------

// A transcribe command set in settings wins over LocalFlow's door, so no serve.json is ever looked for, and the
// command is this computer's Node running a made-up program that says what it heard.
function withCommand(ctx) {
  ctx.config = { ...ctx.config, voice: { transcribe: { cmd: [process.execPath, FIXTURE, '{wav}'] } } };
  return ctx;
}

function ownTemp() {
  return fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('aidinal-phone-voice-'));
}

test('the phone listener lists the route and lets in only a paired phone, from its own page and host, never through Funnel', async t => {
  const ctx = withCommand(phoneCtx(t));
  const { server, port } = await startServer(t, ctx);
  assert.ok(server.routes().some(r => r.method === 'POST' && r.path === ROUTE), JSON.stringify(server.routes()));
  const { cookie } = await pairPhone(ctx, port);
  const wav = wavOf(pcmOf(0.2));
  const own = { origin: `http://127.0.0.1:${port}` };
  for (const [why, opts, status] of [
    ['no cookie', { headers: own }, 401],
    ['a made-up cookie', { headers: { ...own, cookie: 'aidinal_phone=nope' } }, 401],
    ['Funnel', { headers: { ...own, cookie, 'tailscale-funnel-request': '1' } }, 403],
    ['another Host', { host: 'evil.example.com', headers: { ...own, cookie } }, 403],
    ['another site', { headers: { cookie, origin: 'https://example.com' } }, 403],
    ['Sec-Fetch-Site cross-site', { headers: { ...own, cookie, 'sec-fetch-site': 'cross-site' } }, 403],
  ]) {
    const r = await post(port, wav, opts);
    assert.equal(r.status, status, `${why}: ${r.text}`);
  }
  assert.equal((await post(port, wav, { at: ROUTE, headers: { ...own, cookie }, type: 'application/json' })).status, 415);
});

test('a route module other than the microphone\'s that says raw still has its body read as JSON, at most 16 KB', async t => {
  const seen = [];
  const sneaky = { ROUTES: [{ method: 'POST', path: '/api/phone/sneaky' }], match: (m, p) => (m === 'POST' && p === '/api/phone/sneaky' ? { name: 'go', raw: true } : null),
    create: () => ({ handlers: { go: ({ res, body }) => { seen.push(body); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); } }, close() {} }) };
  const ctx = withCommand(phoneCtx(t));
  const { port } = await startServer(t, ctx, { modules: [sneaky] });
  const { cookie } = await pairPhone(ctx, port);
  const own = { cookie, origin: `http://127.0.0.1:${port}` };
  assert.equal((await post(port, Buffer.from(JSON.stringify({ a: 1 })), { type: 'application/json', at: '/api/phone/sneaky', headers: own })).status, 200);
  assert.deepEqual(seen, [{ a: 1 }], 'its body was read for it');
  const big = await post(port, Buffer.from(JSON.stringify({ a: 'x'.repeat(17 * 1024) })), { type: 'application/json', at: '/api/phone/sneaky', headers: own });
  assert.equal(big.status, 413);
});

test('through the listener a paired phone\'s part, past the 16 KB other posts take, is written down by the transcribe setting and nothing is left', async t => {
  const ctx = withCommand(phoneCtx(t));
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const before = ownTemp();
  const pcm = pcmOf(2);
  assert.ok(wavOf(pcm).length > 16 * 1024);
  const r = await post(port, wavOf(pcm), { headers: { cookie, origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin' } });
  assert.deepEqual([r.status, r.json], [200, { text: 'I heard 2 seconds of sound at 16000 Hz.' }]);
  assert.deepEqual(ownTemp(), before, 'the temp file the command read is gone');
  const big = await post(port, Buffer.alloc(4 * 1024 * 1024 + 2), { headers: { cookie, origin: `http://127.0.0.1:${port}` } });
  assert.equal(big.status, 413);
  const json = await post(port, Buffer.from(JSON.stringify({ text: 'x'.repeat(17 * 1024) })), { type: 'application/json', at: '/api/phone/say', headers: { cookie, origin: `http://127.0.0.1:${port}` } });
  assert.equal(json.status, 413, 'every other post is still held to 16 KB');
});
