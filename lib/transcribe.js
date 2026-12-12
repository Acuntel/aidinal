// Holding an orb with the mouse records speech; this turns the recording into words with whatever this computer has:
// the mouse-hold command set in settings (voice.transcribe), else the running LocalFlow's warm door when its serve.json
// is good (the recognizer it already has loaded, asked over loopback, so no program starts), else Handy when it is
// installed, else LocalFlow's own full pass from cold (python -m localflow.transcribe_file) when its folder is found,
// else nothing, and the page gets a sentence. A warm call that fails leaves the same hold to the next of those at once.
// Only Handy's words get Covort's tidy-up, unless the person turned it on for their own command.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const { envGet } = require('./paths');

const WAV = '{wav}';                          // where the recording's path goes in a command; added at the end when absent
const RATE = 16000;                           // samples a second
const HEADER_BYTES = 44;
const RUN_TIMEOUT_MS = 120000;                // LocalFlow loads its recognizer first: a cold start takes a while
const MAX_OUTPUT = 4 * 1024 * 1024;
const NONE = 'No dictation program was found on this computer. Install Handy or LocalFlow, or set a mouse-hold command in settings, or type your message.';
// LocalFlow's warm door (its README, "Covort's warm door"): serve.json names the port, token and pid.
const SERVE_ENV = 'LOCALFLOW_SERVE_FILE';
const MAX_SERVE_BYTES = 4096;                 // serve.json is a few dozen bytes; anything bigger is not it
const WARM_HOST = '127.0.0.1';
const WARM_ROUTE = '/transcribe';
const WARM_TIMEOUT_MS = 20000;                // past this the next engine takes the hold
const MAX_ANSWER = 256 * 1024;                // 45 seconds of words is a few kilobytes
const TOKEN = /^[0-9a-f]{32,128}$/i;
const MAX_PORT = 65535;

const exists = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const why = e => String((e && e.message) || e).split(/\r?\n/)[0].replace(/[.\s]+$/, '').slice(0, 200);
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi;

// A process with this id is running (EPERM: it is, and belongs to someone else).
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === 'EPERM'); }
}

// At most MAX_SERVE_BYTES + 1 bytes of a file, or null when it cannot be read.
function readCapped(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(MAX_SERVE_BYTES + 1);
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0));
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* already closed */ }
  }
}

/**
 * Where the running LocalFlow writes serve.json: LOCALFLOW_SERVE_FILE, else %LOCALAPPDATA%\LocalFlow\serve.json.
 * @param {object} env
 * @returns {string} '' when there is no such folder
 */
function serveFile(env) {
  const own = String(envGet(env, SERVE_ENV) || '').trim();
  if (own) return own;
  const local = String(envGet(env, 'LOCALAPPDATA') || '').trim();
  return local ? path.join(local, 'LocalFlow', 'serve.json') : '';
}

/**
 * The warm door serve.json names, read fresh: null when it is missing, past 4096 bytes, not in the format
 * ({"v":1,"port","token","pid"}) or its LocalFlow is no longer running.
 * @param {string} file
 * @param {{alive?: (pid: number) => boolean}} [deps]
 * @returns {{port: number, token: string, pid: number}|null}
 */
function readServe(file, deps = {}) {
  const raw = file ? readCapped(file) : null;
  if (!raw || raw.length > MAX_SERVE_BYTES) return null;
  let info = null;
  try { info = JSON.parse(raw.toString('utf8').replace(/^﻿/, '')); } catch { return null; }
  if (!isPlain(info) || info.v !== 1 || !whole(info.port, 1, MAX_PORT) || !whole(info.pid, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (typeof info.token !== 'string' || !TOKEN.test(info.token)) return null;
  const alive = typeof deps.alive === 'function' ? deps.alive : pidAlive;
  return alive(info.pid) ? Object.freeze({ port: info.port, token: info.token, pid: info.pid }) : null;
}

/**
 * The running LocalFlow's warm door for a held orb, or null: none when a mouse-hold command is set (an explicit
 * choice wins) or serve.json is not good. Read again at every hold.
 * @param {object} config ctx.config
 * @param {{env?: object, alive?: Function}} [deps]
 * @returns {{kind: 'localflow-warm', name: string, port: number, token: string, tidy: false}|null}
 */
function warmFor(config, deps = {}) {
  if (commandFrom(config)) return null;
  const serve = readServe(serveFile(deps.env || process.env), deps);
  return serve ? Object.freeze({ kind: 'localflow-warm', name: 'LocalFlow', port: serve.port, token: serve.token, pid: serve.pid, tidy: false }) : null;
}

// An Error that says what kind of failure a warm call was: refused, timeout, status (with the status) or answer.
const warmError = (message, kind, status) => Object.assign(new Error(message), status === undefined ? { kind } : { kind, status });

// The words in a warm answer, or an Error.
function warmText(status, body, name) {
  if (status < 200 || status > 299) return warmError(`${name} answered ${status}.`, 'status', status);
  let r = null;
  try { r = JSON.parse(body.toString('utf8')); } catch { r = null; }
  return isPlain(r) && typeof r.text === 'string' ? r.text.trim() : warmError(`${name} gave no words for the recording.`, 'answer');
}

// A door that answers these is not the running LocalFlow's (a token from a start that ended, or another program on a
// port Windows gave again); every other status may pass (503 while the recognizer loads, 400 for one odd recording).
const DEAD_STATUS = new Set([403, 404, 405]);
const DEAD_SAYS = Object.freeze({ refused: 'could not be reached', timeout: `did not answer in ${WARM_TIMEOUT_MS / 1000} seconds`,
  answer: 'gave an answer Covort could not read', status: 'refused the recording' });

/**
 * What a failed warm call means for the holds after it: dead when the door is not the running LocalFlow's (it cannot be
 * reached, never answers, answers what is not words, or refuses the token), so it is passed over until serve.json names
 * another; and the one sentence that says so, with the failure's kind and status only. A door still loading is not dead.
 * @param {*} err what runWarm rejected with
 * @returns {{kind: string, status: number, dead: boolean, line: string}}
 */
function fallbackOf(err) {
  const kind = err && typeof err.kind === 'string' && Object.hasOwn(DEAD_SAYS, err.kind) ? err.kind : '';
  const status = err && Number.isInteger(err.status) ? err.status : 0;
  const dead = Boolean(kind) && (kind !== 'status' || DEAD_STATUS.has(status));
  const says = kind === 'status' ? `${DEAD_SAYS.status} (${status})` : DEAD_SAYS[kind];
  return { kind, status, dead, line: dead ? `LocalFlow's warm door ${says}, so held orbs use the slower way until LocalFlow starts again.` : '' };
}

/**
 * The door a serve.json named, as one key: its LocalFlow's pid, port and token. A new start of LocalFlow is a new key.
 * @param {{pid?: number, port?: number, token?: string}} warm from warmFor
 * @returns {string}
 */
const doorKey = warm => (isPlain(warm) ? `${warm.pid}:${warm.port}:${warm.token}` : '');

/**
 * Asks the warm door for a recording's words: one POST of the WAV bytes to 127.0.0.1 with its token.
 * @param {{name: string, port: number, token: string}} engine from warmFor
 * @param {Buffer} wav the whole WAV file, header and all
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<string>} rejects on a refusal, an odd answer, a closed port or no answer in time
 */
function runWarm(engine, wav, { timeoutMs = WARM_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    if (!engine || !whole(engine.port, 1, MAX_PORT) || typeof engine.token !== 'string') { reject(new Error(NONE)); return; }
    if (!Buffer.isBuffer(wav) || !wav.length) { reject(new Error('The recording must be a WAV file in memory.')); return; }
    const name = engine.name || 'LocalFlow';
    const req = http.request({ host: WARM_HOST, port: engine.port, method: 'POST', path: WARM_ROUTE, agent: false,
      headers: { host: `${WARM_HOST}:${engine.port}`, 'x-localflow-token': engine.token, 'content-type': 'audio/wav', 'content-length': wav.length } });
    const fail = e => { clearTimeout(timer); req.destroy(); reject(e); };
    const timer = setTimeout(() => fail(warmError(`${name} did not answer in ${Math.round(timeoutMs / 1000)} seconds.`, 'timeout')), timeoutMs);
    req.on('error', e => fail(warmError(`${name} could not be reached (${why(e)}).`, 'refused')));
    req.on('response', res => {
      const chunks = [];
      let size = 0;
      res.on('data', c => { size += c.length; if (size > MAX_ANSWER) fail(warmError(`${name}'s answer was too long.`, 'answer')); else chunks.push(c); });
      res.on('error', e => fail(warmError(`${name} could not be reached (${why(e)}).`, 'refused')));
      res.on('end', () => {
        if (size > MAX_ANSWER) return;
        clearTimeout(timer);
        const out = warmText(res.statusCode, Buffer.concat(chunks), name);
        if (out instanceof Error) reject(out); else resolve(out);
      });
    });
    req.end(wav);
  });
}

function handyAt(deps) {
  const local = String(envGet(deps.env, 'LOCALAPPDATA') || '').trim();
  const file = local ? path.join(local, 'Handy', 'handy.exe') : '';
  return file && deps.exists(file) ? file : '';
}

// LocalFlow's folder in the home folder, with its own Python and the transcribe_file module in it.
function localFlowAt(deps) {
  const dir = deps.home ? path.join(deps.home, 'localflow') : '';
  if (!dir) return null;
  const python = path.join(dir, '.venv', 'Scripts', 'python.exe');
  return deps.exists(python) && deps.exists(path.join(dir, 'localflow', 'transcribe_file.py')) ? { dir, python } : null;
}

function commandFrom(config) {
  const t = config && config.voice && config.voice.transcribe;
  const cmd = t && Array.isArray(t.cmd) ? t.cmd.filter(s => typeof s === 'string' && s) : [];
  if (!cmd.length) return null;
  const args = cmd.slice(1).includes(WAV) ? cmd.slice(1) : [...cmd.slice(1), WAV];
  return Object.freeze({ kind: 'command', name: 'The mouse-hold command', file: cmd[0], args: Object.freeze(args), cwd: typeof t.cwd === 'string' ? t.cwd : '', tidy: t.tidy === true });
}

/**
 * The program that turns a held orb's recording into words on this computer, or null.
 * @param {object} config ctx.config (voice.transcribe.cmd, cwd and tidy)
 * @param {{env?: object, home?: string, exists?: (file: string) => boolean}} [deps]
 * @returns {{kind: 'command'|'handy'|'localflow', name: string, file: string, args: string[], cwd: string, tidy: boolean}|null}
 *   args hold {wav} where the recording's path goes
 */
function engineFor(config, deps = {}) {
  const d = { env: process.env, home: os.homedir(), exists, ...deps };
  const command = commandFrom(config);
  if (command) return command;
  const handy = handyAt(d);
  if (handy) return Object.freeze({ kind: 'handy', name: 'Handy', file: handy, args: Object.freeze(['--transcribe-file', WAV, '--json']), cwd: '', tidy: true });
  const lf = localFlowAt(d);
  if (lf) return Object.freeze({ kind: 'localflow', name: 'LocalFlow', file: lf.python, args: Object.freeze(['-m', 'localflow.transcribe_file', WAV]), cwd: lf.dir, tidy: false });
  return null;
}

/**
 * The 44-byte WAV header for this many bytes of 16 kHz mono 16-bit PCM.
 * @param {number} bytes
 * @returns {Buffer}
 */
function wavHeader(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes % 2) throw new Error('A recording must be a whole number of 16-bit samples.');
  const h = Buffer.alloc(HEADER_BYTES);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(bytes + HEADER_BYTES - 8, 4); h.write('WAVEfmt ', 8, 'ascii');
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36, 'ascii'); h.writeUInt32LE(bytes, 40);
  return h;
}

// The text in a program's output: all of it as JSON, else its last line that is.
function textOf(stdout) {
  const out = String(stdout || '').trim();
  const lines = [out, ...out.split(/\r?\n/).reverse()];
  for (const line of lines) {
    try {
      const r = JSON.parse(line);
      if (r && typeof r.text === 'string') return r.text;
    } catch { /* a log line before the answer */ }
  }
  return null;
}

/**
 * Runs the engine on a WAV file and gives its words.
 * @param {object} engine from engineFor
 * @param {string} wavPath
 * @param {Function} [exec] execFile's shape: (file, args, opts, callback)
 * @returns {Promise<string>}
 */
function run(engine, wavPath, exec = execFile) {
  return new Promise((resolve, reject) => {
    if (!engine || typeof engine.file !== 'string' || !Array.isArray(engine.args)) { reject(new Error(NONE)); return; }
    const args = engine.args.map(a => (a === WAV ? wavPath : a));
    const opts = { windowsHide: true, timeout: RUN_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: 'utf8', ...(engine.cwd ? { cwd: engine.cwd } : {}) };
    exec(engine.file, args, opts, (err, stdout) => {
      if (err) { reject(new Error(`${engine.name} could not turn the recording into words (${why(err)}).`)); return; }
      const text = textOf(stdout);
      if (text === null) { reject(new Error(`${engine.name} gave no words for the recording.`)); return; }
      resolve(text.trim());
    });
  });
}

/** The sentence a page shows when the engine failed. */
const failed = engine => `${engine ? engine.name : 'Dictation'} could not turn the recording into words. Try again, or type your message.`;

module.exports = { engineFor, warmFor, serveFile, readServe, runWarm, fallbackOf, doorKey, wavHeader, run, failed, NONE, WAV, RATE, WARM_TIMEOUT_MS, MAX_ANSWER };
