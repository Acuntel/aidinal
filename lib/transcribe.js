// Holding an orb with the mouse records speech; this turns the recording into words with whatever this computer has:
// the mouse-hold command set in settings (voice.transcribe), else Handy when it is installed, else LocalFlow's own
// full pass (python -m localflow.transcribe_file) when its folder is found, else nothing, and the page gets a sentence.
// Only Handy's words get Aidinal's tidy-up, unless the person turned it on for their own command.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { envGet } = require('./paths');

const WAV = '{wav}';                          // where the recording's path goes in a command; added at the end when absent
const RATE = 16000;                           // samples a second
const HEADER_BYTES = 44;
const RUN_TIMEOUT_MS = 120000;                // LocalFlow loads its recognizer first: a cold start takes a while
const MAX_OUTPUT = 4 * 1024 * 1024;
const NONE = 'No dictation program was found on this computer. Install Handy or LocalFlow, or set a mouse-hold command in settings, or type your message.';

const exists = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const why = e => String((e && e.message) || e).split(/\r?\n/)[0].replace(/[.\s]+$/, '').slice(0, 200);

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

module.exports = { engineFor, wavHeader, run, failed, NONE, WAV, RATE };
