'use strict';
// The phone's microphone route (TB decision 4): a route module for the phone listener (lib/phone-server.js), which has
// already refused Funnel, checked the Host, let in only a paired device's cookie and checked Origin on every POST. It
// reads its own body (match gives raw), as a recording is larger than the 16 KB the listener reads for every other post.
//   POST /api/phone/voice   one part of a recording: 16 kHz mono 16-bit PCM WAV of at most 110 seconds and 4 MB,
//                           answered {text}, the words as heard, never sent anywhere
// Before anything is read: another site by Origin or Sec-Fetch-Site cross-site or same-site (403), a body that is not a
// WAV (415), a length past 4 MB (413), a second part from the same device while one is being written down, or a third
// recording at once (429 with Retry-After, counted against nothing, so the page sends it again by itself), a device past
// its 8 parts a minute or its writes every route shares (429). A body that stops arriving for 20 s is cut (408). Then
// the WAV is checked by its header (400, or 413 past 110 seconds). The part goes to lib/transcribe.js as the computer's own hold
// does: LocalFlow's warm door first, which runs Sam's own speech model and cleanup on this computer, then its slower
// start (or whatever transcribe setting or program this computer has), which reads the part from a temp file removed
// as soon as it answers. Nothing is kept: no sound or words are written to disk or said in a log, and a warm door that is
// not LocalFlow's is said once by its kind and status only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const auth = require('./auth');
const transcribeLib = require('./transcribe');
const { HIDDEN } = require('./needs');

const PATH = '/api/phone/voice';
const ROUTES = Object.freeze([Object.freeze({ method: 'POST', path: PATH })]);
const RATE = 16000;
const PART_SECONDS = 110;
const MAX_PART_SAMPLES = PART_SECONDS * RATE;
const MAX_PART_BYTES = 4 * 1024 * 1024;          // LocalFlow's door takes at most 4 MB; a whole part is 3.5 MB
const DRAIN_BYTES = 2 * MAX_PART_BYTES;          // a refused body is read and dropped up to this, then cut
const PARTS_A_MINUTE = 8, MINUTE_MS = 60 * 1000, DEVICES_KEPT = 16;
const MOST_AT_ONCE = 2;
const WAIT_S = 2;                                 // the Retry-After of a part that waits its turn
const IDLE_MS = 20 * 1000;                       // a body that stops arriving this long is cut
const TOTAL_MS = 30 * 1000;                      // a body still arriving after this long in all is cut
const WARM_MS_A_SECOND = 600;                    // the warm door's wait grows with the part: Parakeet on a laptop CPU
const MAX_WORDS = 20000;                          // 110 seconds of speech is a few thousand characters
const WAV_TYPES = /^audio\/(?:wav|wave|x-wav|vnd\.wave)\s*(?:;|$)/i;
const HIDDEN_ALL = new RegExp(HIDDEN.source, 'gu');

const SAY = Object.freeze({
  site: 'The phone page answers only to itself.',
  type: 'Send the recording as a WAV file.',
  format: 'Covort takes a recording only as 16 kHz mono 16-bit WAV.',
  empty: 'The recording held no sound.',
  tooBig: 'A part of a recording is at most 4 MB, so Covort could not write this one down.',
  tooLong: 'A part of a recording is at most 110 seconds, so Covort could not write this one down.',
  often: 'This device sent too many recordings in a minute, so wait a moment and try again.',
  writes: 'This device made too many changes in a minute, so wait a moment and try again.',
  busy: 'Covort is still writing down this device\'s last part, so wait a moment and try again.',
  full: 'Covort is writing down two recordings already, so wait a moment and try again.',
  cut: 'The recording ended before all of it arrived.',
  slow: 'The recording stopped arriving, so Covort could not write it down.',
  speechDown: 'Covort could not write this down because the speech model on the computer is not running.',
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const refusal = (status, error) => Object.freeze({ status, error });

/**
 * The route this module answers, or null. raw: the listener leaves the body for the module to read.
 * @param {string} method
 * @param {string} pathname
 * @returns {{name: 'voice', raw: true}|null}
 */
function match(method, pathname) {
  return method === 'POST' && pathname === PATH ? { name: 'voice', raw: true } : null;
}

// ---------- the body and the WAV ----------

// Reads the rest of a refused request and drops it, so the answer reaches the phone; past DRAIN_BYTES it is cut.
function drain(req) {
  let got = 0;
  req.on('data', c => { got += c.length; if (got > DRAIN_BYTES) req.destroy(); });
  req.on('error', () => {});
  req.resume();
}

/**
 * A request's body as bytes, at most max: past it, the promise settles with 413 at once and the rest is drained; a body
 * that stops arriving for idleMs, or is still arriving after totalMs in all, settles with 408 and close, so the answer
 * goes and the connection is then closed. Each piece is kept once, so a body sent a byte at a time costs time linear in
 * its length.
 * @param {import('http').IncomingMessage} req
 * @param {number} max
 * @param {number} idleMs
 * @param {number} [totalMs]
 * @returns {Promise<{bytes: Buffer}|{status: number, error: string, close?: boolean}>}
 */
function readBytes(req, max, idleMs, totalMs = TOTAL_MS) {
  return new Promise(resolve => {
    const chunks = [];   // the pieces as they come: added in place, never copied, for linear time
    let size = 0, settled = false, idle = null;
    const slow = () => settle({ ...refusal(408, SAY.slow), close: true });
    const total = setTimeout(slow, totalMs);
    function settle(v) {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      clearTimeout(total);
      chunks.length = 0;   // the body is let go at once, whatever the answer
      resolve(v);
    }
    const wait = () => { clearTimeout(idle); idle = setTimeout(slow, idleMs); };
    wait();
    req.on('data', chunk => {
      if (settled) return;
      wait();
      size += chunk.length;
      if (size > max) { req.removeAllListeners('data'); drain(req); settle(refusal(413, SAY.tooBig)); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!settled) settle({ bytes: Buffer.concat(chunks, size) }); });
    req.on('aborted', () => settle(refusal(400, SAY.cut)));
    req.on('error', () => settle(refusal(400, SAY.cut)));
    req.on('close', () => { if (!req.complete) settle(refusal(400, SAY.cut)); });
  });
}

const ascii = (b, at) => b.toString('latin1', at, at + 4);

// The 'fmt ' chunk is 16 kHz mono 16-bit PCM, exactly.
function isOwnFormat(b, at, size) {
  if (size < 16 || at + 16 > b.length) return false;
  return b.readUInt16LE(at) === 1 && b.readUInt16LE(at + 2) === 1 && b.readUInt32LE(at + 4) === RATE
    && b.readUInt32LE(at + 8) === RATE * 2 && b.readUInt16LE(at + 12) === 2 && b.readUInt16LE(at + 14) === 16;
}

/**
 * The sound in a WAV part, or why it is refused: RIFF/WAVE, a 'fmt ' chunk of 16 kHz mono 16-bit PCM before a 'data'
 * chunk that fits in the file, a whole number of samples, any other chunk passed over.
 * @param {Buffer} bytes
 * @returns {{pcm: Buffer}|{status: number, error: string}}
 */
function soundOf(bytes) {
  if (!bytes.length) return refusal(400, SAY.empty);
  if (bytes.length < 12 || ascii(bytes, 0) !== 'RIFF' || ascii(bytes, 8) !== 'WAVE') return refusal(400, SAY.format);
  let at = 12, format = false;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at), size = bytes.readUInt32LE(at + 4), body = at + 8;
    if (id === 'fmt ') format = isOwnFormat(bytes, body, size);
    if (id === 'data') {
      if (!format || size % 2 || body + size > bytes.length) return refusal(400, SAY.format);
      if (!size) return refusal(400, SAY.empty);
      return size / 2 > MAX_PART_SAMPLES ? refusal(413, SAY.tooLong) : { pcm: bytes.subarray(body, body + size) };
    }
    at = body + size + (size % 2);
  }
  return refusal(400, SAY.format);
}

/**
 * The words as the page may show them: line breaks kept, tabs as spaces, every other control or hidden character gone.
 * @param {*} text
 * @returns {string}
 */
function cleanWords(text) {
  const lines = str(text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n');
  return lines.map(line => line.replace(HIDDEN_ALL, '')).join('\n').trim().slice(0, MAX_WORDS);
}

// ---------- writing it down ----------

const configOf = ctx => (isObj(ctx) && isObj(ctx.config) ? ctx.config : {});

// LocalFlow's warm door, unless it failed as a door that is not the running LocalFlow's; then the next way.
async function viaWarm(st, wav, seconds) {
  const T = st.T;
  const warm = T.warmFor(configOf(st.d.ctx), { env: st.env });
  if (!warm || st.dead.has(T.doorKey(warm))) return null;
  try {
    return { text: await T.runWarm(warm, wav, { timeoutMs: T.WARM_TIMEOUT_MS + Math.ceil(seconds * WARM_MS_A_SECOND) }) };
  } catch (e) {
    const fell = T.fallbackOf(e);
    if (fell.dead) { st.dead = new Set([...st.dead, T.doorKey(warm)]); st.d.reportOnce(fell.line); }
    return null;
  }
}

// The slower start, or the transcribe setting, from a temp file that is removed as soon as it answered.
async function viaProgram(st, wav) {
  const T = st.T;
  const engine = T.engineFor(configOf(st.d.ctx), { env: st.env, ...(st.home ? { home: st.home } : {}) });
  if (!engine) return null;
  let dir = '';
  try {
    dir = fs.mkdtempSync(path.join(st.tmp, 'aidinal-phone-voice-'));
    const file = path.join(dir, 'part.wav');
    fs.writeFileSync(file, wav, { mode: 0o600 });
    return { text: await T.run(engine, file, st.exec) };
  } catch {
    return null;
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}

async function writeDown(st, pcm) {
  const wav = Buffer.concat([st.T.wavHeader(pcm.length), pcm]);
  const seconds = pcm.length / 2 / RATE;
  return (await viaWarm(st, wav, seconds)) || viaProgram(st, wav);
}

// ---------- the route ----------

const fromElsewhere = (d, req) => !auth.originAllowed(req.headers.origin, d.origins()) || ['cross-site', 'same-site'].includes(str(req.headers['sec-fetch-site']));

// Why a request is refused before its body is read, or null; a request past a limit still counts against it.
function before(st, req, id) {
  if (fromElsewhere(st.d, req)) return refusal(403, SAY.site);
  if (!WAV_TYPES.test(str(req.headers['content-type']).trim())) return refusal(415, SAY.type);
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_PART_BYTES) return refusal(413, SAY.tooBig);
  if (st.busy.has(id)) return { ...refusal(429, SAY.busy), wait: true };
  if (st.busy.size >= MOST_AT_ONCE) return { ...refusal(429, SAY.full), wait: true };
  if (!st.parts.take(id)) return refusal(429, SAY.often);
  return st.writes.take(id) ? null : refusal(429, SAY.writes);
}

async function voice(st, { req, res, device }) {
  const id = isObj(device) ? str(device.id) : '';
  const early = before(st, req, id);
  if (early) {
    drain(req);
    return st.d.send(res, early.status, { error: early.error }, early.wait ? { 'retry-after': String(WAIT_S) } : {});
  }
  st.busy = new Set([...st.busy, id]);
  try {
    const got = await readBytes(req, MAX_PART_BYTES, st.idleMs, st.totalMs);
    if (got.close) { res.on('finish', () => req.destroy()); return st.d.send(res, got.status, { error: got.error }, { connection: 'close' }); }
    const sound = got.bytes ? soundOf(got.bytes) : got;
    if (!sound.pcm) return st.d.send(res, sound.status, { error: sound.error });
    const said = await writeDown(st, sound.pcm);
    return said ? st.d.send(res, 200, { text: cleanWords(said.text) }) : st.d.send(res, 503, { error: SAY.speechDown });
  } finally {
    st.busy = new Set([...st.busy].filter(x => x !== id));
  }
}

/**
 * The route module's handlers, made with the listener's deps (briefs/RM.md section 5).
 * @param {{ctx: object, send: Function, origins: () => string[], reportOnce: (line: string) => void, now?: () => number,
 *   budget?: {writes?: {take: Function}}}} deps
 * @param {{transcribe?: object, env?: object, home?: string, tmp?: string, exec?: Function, idleMs?: number, totalMs?: number}} [opts]
 *   stand-ins for lib/transcribe.js, the environment serve.json is looked for in, the home folder, the temp folder and
 *   execFile, how long a body may stop arriving (20 s), and how long it may take in all (30 s)
 * @returns {{handlers: {voice: (args: object) => Promise<void>}, close: () => void}}
 */
function create(deps, opts = {}) {
  if (!isObj(deps) || typeof deps.send !== 'function' || typeof deps.origins !== 'function') throw new Error('The microphone route needs the listener\'s send and origins.');
  const o = isObj(opts) ? opts : {};
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const own = max => auth.rateLimiter({ max, windowMs: MINUTE_MS, maxKeys: DEVICES_KEPT, now });
  const shared = isObj(deps.budget) && isObj(deps.budget.writes) && typeof deps.budget.writes.take === 'function' ? deps.budget.writes : own(60);
  const st = {
    d: { ...deps, reportOnce: typeof deps.reportOnce === 'function' ? deps.reportOnce : () => {} },
    T: isObj(o.transcribe) ? o.transcribe : transcribeLib, env: isObj(o.env) ? o.env : process.env, home: str(o.home),
    tmp: path.isAbsolute(str(o.tmp)) ? o.tmp : os.tmpdir(), exec: typeof o.exec === 'function' ? o.exec : undefined,
    parts: own(PARTS_A_MINUTE), writes: shared, busy: new Set(), dead: new Set(),
    idleMs: Number.isSafeInteger(o.idleMs) && o.idleMs > 0 ? o.idleMs : IDLE_MS,
    totalMs: Number.isSafeInteger(o.totalMs) && o.totalMs > 0 ? o.totalMs : TOTAL_MS,
  };
  return { handlers: { voice: args => voice(st, args) }, close: () => { st.busy = new Set(); } };
}

module.exports = { ROUTES, match, create, readBytes, soundOf, cleanWords, SAY, PATH, PART_SECONDS, MAX_PART_BYTES, PARTS_A_MINUTE, TOTAL_MS };
