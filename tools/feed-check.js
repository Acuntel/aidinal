#!/usr/bin/env node
'use strict';
// Checks a dictation engine against Aidinal's word feed (docs/word-feed.md) without Aidinal running. It listens on
// 127.0.0.1 with a fresh token, writes the voice.json given with --listen, and records every post the engine makes while
// a person talks into it (or a script plays). Then it writes what it found to --out: ok only when every body is in the
// format, none holds text, nothing is posted for an utterance after its end, the engine said hello, every utterance it
// started ended, and it counted exactly --expect words. Nothing it hears is kept beyond the word counts.
// node tools/feed-check.js --listen <voice.json> --expect <words> --out <result.json> [--timeout <ms>] [--quiet <ms>]
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const auth = require('../lib/auth');
const atomic = require('../lib/atomic');
const wordFeed = require('../lib/word-feed');

const ROUTE = '/api/voice/words';
const HEADER = 'x-aidinal-voice';
const DEFAULT_TIMEOUT_MS = 60000;            // the whole run: a person may take a while to start talking
const DEFAULT_QUIET_MS = 1500;               // after the last end, posts are still watched this long
const MAX_BODY = 4096;
const MAX_POSTS = 2000;
const USAGE = 'Use: node tools/feed-check.js --listen <voice.json> --expect <words> --out <result.json> [--timeout <ms>] [--quiet <ms>].';
const FLAGS = Object.freeze({ '--listen': 'listen', '--expect': 'expect', '--out': 'out', '--timeout': 'timeout', '--quiet': 'quiet' });

const whole = (text, min) => (/^\d{1,9}$/.test(String(text)) && Number(text) >= min ? Number(text) : null);

function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = FLAGS[argv[i]];
    if (!key) return { error: `feed-check does not know the option ${String(argv[i]).slice(0, 40)}. ${USAGE}` };
    if (argv[i + 1] === undefined || String(argv[i + 1]).startsWith('--')) return { error: `The option ${argv[i]} needs a value. ${USAGE}` };
    raw[key] = argv[i + 1];
  }
  if (!raw.listen || raw.expect === undefined || !raw.out) return { error: `feed-check needs --listen, --expect and --out. ${USAGE}` };
  const expect = whole(raw.expect, 0), timeout = raw.timeout === undefined ? DEFAULT_TIMEOUT_MS : whole(raw.timeout, 1);
  const quiet = raw.quiet === undefined ? DEFAULT_QUIET_MS : whole(raw.quiet, 0);
  if (expect === null) return { error: 'The --expect value must be a whole number of words.' };
  if (timeout === null || quiet === null) return { error: 'The --timeout and --quiet values must be whole numbers of milliseconds.' };
  return { opts: { listen: path.resolve(raw.listen), out: path.resolve(raw.out), expect, timeout, quiet } };
}

// ---------- the check ----------

function step(state, v, n) {
  const u = state.utterances.get(v.utterance);
  if (v.type === 'start') {
    if (u && !u.ended) state.problems.push(`Post ${n} started ${v.utterance} again before it ended.`);
    state.utterances.set(v.utterance, { utterance: v.utterance, engine: v.engine, hwnd: v.hwnd, words: 0, reason: '', ended: false });
    return;
  }
  if (!u) { state.problems.push(`Post ${n} (${v.type}) for ${v.utterance} came before its start.`); return; }
  if (u.ended) { state.problems.push(`Post ${n} (${v.type}) came after its utterance ended.`); return; }
  if (v.type === 'words') state.utterances.set(v.utterance, { ...u, words: u.words + v.lens.length });
  if (v.type === 'end') state.utterances.set(v.utterance, { ...u, reason: v.reason, ended: true });
}

/**
 * Checks a recorded run.
 * @param {Array<object>} records each post's body as sent, or {bad: true, error} for one that could not be read
 * @param {number} expect the words the engine should have reported
 * @returns {{ok: boolean, expect: number, words: number, posts: number, hello: object|null, utterances: object[], problems: string[]}}
 */
function check(records, expect) {
  const state = { hello: null, utterances: new Map(), problems: [] };
  (Array.isArray(records) ? records : []).forEach((r, i) => {
    if (r && r.bad) { state.problems.push(`Post ${i + 1} was refused: ${r.error}`); return; }
    const parsed = wordFeed.parse(r);
    if (!parsed.ok) { state.problems.push(`Post ${i + 1} was refused: ${parsed.error}`); return; }
    const v = parsed.value;
    if (v.type === 'hello') state.hello = { engine: v.engine, talkKey: v.talkKey || '', askKey: v.askKey || '' };
    else step(state, v, i + 1);
  });
  const all = [...state.utterances.values()];
  const words = all.reduce((n, u) => n + u.words, 0);
  const problems = [...state.problems,
    ...(state.hello ? [] : ['The engine never sent a hello, so Aidinal could not show its talk key.']),
    ...(all.length ? [] : ['The engine never started an utterance.']),
    ...all.filter(u => !u.ended).map(u => `The utterance ${u.utterance} never ended.`),
    ...(words === expect ? [] : [`The engine sent ${words} words; ${expect} were expected.`])];
  return { ok: problems.length === 0, expect, words, posts: Array.isArray(records) ? records.length : 0, hello: state.hello,
    utterances: all.map(({ utterance, engine, hwnd, words: n, reason }) => ({ utterance, engine, hwnd, words: n, reason })), problems };
}

// ---------- the listener ----------

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Answers like Aidinal: every start has a target, so the engine keeps sending live words.
function answerFor(v) {
  return ['start', 'listen', 'words'].includes(v.type) ? { ok: true, target: true } : { ok: true };
}

function createRecorder(token, getPort, onPost) {
  const records = [], wrong = [];
  const reply = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  async function take(req, res) {
    const hosts = [`127.0.0.1:${getPort()}`, `localhost:${getPort()}`];
    if (!auth.hostAllowed(req.headers.host, hosts)) { wrong.push('A post did not name 127.0.0.1 and the port in its Host header.'); return reply(res, 403, { ok: false }); }
    if (req.method !== 'POST' || req.url !== ROUTE) { wrong.push(`A post went to ${req.method} ${String(req.url).slice(0, 60)}; the word feed is POST ${ROUTE}.`); return reply(res, 404, { ok: false }); }
    if (!auth.sameToken(String(req.headers[HEADER] || ''), token)) { wrong.push(`A post did not carry the token from voice.json in ${HEADER}.`); return reply(res, 403, { ok: false }); }
    if (records.length >= MAX_POSTS) { wrong.push(`The engine posted more than ${MAX_POSTS} times.`); return reply(res, 429, { ok: false }); }
    let b;
    try { b = await auth.readBody(req, MAX_BODY); } catch (e) { records.push({ bad: true, error: e.message }); onPost(); return reply(res, e.status || 400, { ok: false, error: e.message }); }
    records.push(b);
    onPost();
    const parsed = wordFeed.parse(b);
    return parsed.ok ? reply(res, 200, answerFor(parsed.value)) : reply(res, 400, { ok: false, error: parsed.error });
  }
  return { records, wrong, handler: (req, res) => { take(req, res).catch(() => reply(res, 500, { ok: false })); } };
}

// Resolves when every utterance the engine started has ended and it stayed quiet, or when the time is up.
function waitForRun(recorder, opts, setDone) {
  return new Promise(resolve => {
    let quietTimer = null;
    const finish = timedOut => { clearTimeout(quietTimer); clearTimeout(limit); resolve({ timedOut }); };
    const limit = setTimeout(() => finish(true), opts.timeout);
    setDone(() => {
      const run = check(recorder.records, opts.expect);
      const settled = run.utterances.length > 0 && run.problems.every(p => !/never ended|never started/.test(p));
      clearTimeout(quietTimer);
      if (settled) quietTimer = setTimeout(() => finish(false), opts.quiet);
    });
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

/**
 * Runs the check. deps can replace stdout, stderr and pid.
 * @returns {Promise<number>} 0 when the engine passed, 1 otherwise
 */
async function main(argv, deps = {}) {
  const d = { stdout: process.stdout, stderr: process.stderr, pid: process.pid, ...deps };
  const parsed = parseArgs(argv);
  if (parsed.error) { d.stderr.write(parsed.error + '\n'); return 1; }
  const opts = parsed.opts;
  const owner = atomic.readJson(opts.listen, null);
  if (owner && Number.isSafeInteger(owner.pid) && owner.pid > 0 && pidAlive(owner.pid)) {
    d.stderr.write(`Aidinal is running and owns ${opts.listen}. Close it first, or point the engine at another file with AIDINAL_VOICE_FILE.\n`);
    return 1;
  }
  const token = crypto.randomBytes(24).toString('hex');
  let port = 0, onPost = () => {};
  const recorder = createRecorder(token, () => port, () => onPost());
  const server = http.createServer(recorder.handler);
  port = await listen(server);
  try {
    wordFeed.writeDiscovery(opts.listen, { port, token, pid: d.pid });
    d.stdout.write(`The word feed check listens on 127.0.0.1:${port} and wrote ${opts.listen}. Point the engine at it and talk.\n`);
    const { timedOut } = await waitForRun(recorder, opts, fn => { onPost = fn; });
    const run = check(recorder.records, opts.expect);
    const problems = [...recorder.wrong, ...(timedOut ? [`The engine did not finish its run within ${Math.round(opts.timeout / 1000)} s.`] : []), ...run.problems];
    const result = { ...run, ok: problems.length === 0, problems, at: Date.now() };
    atomic.writeJsonAtomic(opts.out, result);
    d.stdout.write(result.ok ? `The engine passed: ${run.words} words in ${run.posts} posts. The result is in ${opts.out}.\n`
      : `The engine did not pass: ${problems.join(' ')} The result is in ${opts.out}.\n`);
    return result.ok ? 0 : 1;
  } finally {
    wordFeed.removeDiscovery(opts.listen, token);
    server.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { process.stderr.write(`The word feed check could not run: ${e.message}\n`); process.exitCode = 1; });
}

module.exports = { main, check, parseArgs };
