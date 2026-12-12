'use strict';
// Holding an orb with the mouse through LocalFlow's warm door: the recognizer the running LocalFlow already has
// loaded, found through its serve.json and asked over loopback. It comes after a mouse-hold command set in settings
// and before Handy and the cold python -m localflow.transcribe_file; a warm call that fails falls through to the next
// engine for that same hold. Every LocalFlow here is a stand-in HTTP server on port 0 with a serve.json in a temp
// folder: the real serve.json and the running LocalFlow are never read or reached.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const transcribe = require('../lib/transcribe');
const configLib = require('../lib/config');
const { tempDir, startServer } = require('./fixtures/server/http');

const TOKEN = 'ab'.repeat(32);
const PCM = Buffer.alloc(3200, 7);                          // a tenth of a second, as the page sends it
const config = (cmd = []) => ({ ...configLib.validate({}).config, voice: { transcribe: { cmd, cwd: '', tidy: false } } });

// A process id that was alive a moment ago and is not now.
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8', windowsHide: true });
  return Number(r.stdout);
}

// A stand-in LocalFlow door: records each request, answers with answer(req, body) -> { status, body } or nothing at all.
async function fakeDoor(t, answer = () => ({ status: 200, body: { text: ' fix the tests ' } })) {
  const got = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      got.push({ method: req.method, url: req.url, headers: req.headers, body });
      const a = answer(req, body);
      if (!a) return;                                      // never answers
      res.writeHead(a.status, { 'content-type': 'application/json' });
      res.end(typeof a.body === 'string' ? a.body : JSON.stringify(a.body));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { port: server.address().port, got };
}

// A temp machine: LOCALAPPDATA, a home folder, serve.json where LOCALFLOW_SERVE_FILE says, and LocalFlow's folder or
// Handy only when asked for.
function machine(t, { serve = null, localflow = false, handy = false } = {}) {
  const root = tempDir(t, 'aidinal-fast-');
  const local = path.join(root, 'local'), home = path.join(root, 'home'), file = path.join(root, 'lf', 'serve.json');
  const lfDir = path.join(home, 'localflow'), python = path.join(lfDir, '.venv', 'Scripts', 'python.exe');
  const handyExe = path.join(local, 'Handy', 'handy.exe');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (serve) fs.writeFileSync(file, typeof serve === 'string' ? serve : JSON.stringify(serve));
  if (localflow) {
    fs.mkdirSync(path.join(lfDir, 'localflow'), { recursive: true });
    fs.writeFileSync(path.join(lfDir, 'localflow', 'transcribe_file.py'), '');
    fs.mkdirSync(path.dirname(python), { recursive: true });
    fs.writeFileSync(python, '');
  }
  if (handy) { fs.mkdirSync(path.dirname(handyExe), { recursive: true }); fs.writeFileSync(handyExe, ''); }
  return { env: { LOCALAPPDATA: local, LOCALFLOW_SERVE_FILE: file }, home, file, python, handyExe };
}
const serveFor = (port, extra = {}) => ({ v: 1, port, token: TOKEN, pid: process.pid, ...extra });

// ---------- where serve.json is and what it must hold ----------

test('serveFile: LOCALFLOW_SERVE_FILE names it, else LocalFlow\'s folder in LOCALAPPDATA, else none', () => {
  assert.equal(transcribe.serveFile({ LOCALFLOW_SERVE_FILE: ' C:\\x\\serve.json ', LOCALAPPDATA: 'C:\\L' }), 'C:\\x\\serve.json');
  assert.equal(transcribe.serveFile({ LOCALAPPDATA: 'C:\\L' }), path.join('C:\\L', 'LocalFlow', 'serve.json'));
  assert.equal(transcribe.serveFile({ localappdata: 'C:\\L' }), path.join('C:\\L', 'LocalFlow', 'serve.json'), 'Windows names in any case');
  assert.equal(transcribe.serveFile({}), '');
});

test('readServe: the port, token and pid of a LocalFlow that is running', t => {
  const m = machine(t, { serve: serveFor(4321) });
  assert.deepEqual(transcribe.readServe(m.file), { port: 4321, token: TOKEN, pid: process.pid });
  fs.writeFileSync(m.file, '\ufeff' + JSON.stringify(serveFor(4321)));
  assert.deepEqual(transcribe.readServe(m.file), { port: 4321, token: TOKEN, pid: process.pid }, 'a byte order mark is fine');
});

test('readServe: nothing for a file that is missing, too big, not JSON or not in the format', t => {
  const m = machine(t);
  assert.equal(transcribe.readServe(m.file), null, 'missing');
  assert.equal(transcribe.readServe(''), null, 'no file named');
  const bad = [
    JSON.stringify({ ...serveFor(4321), pad: 'x'.repeat(4100) }), 'not json', '[1,2]', 'null', '{"v":1',
    serveFor(4321, { v: 2 }), serveFor(0), serveFor(65536), serveFor(80.5), serveFor('4321'),
    serveFor(4321, { token: 'short' }), serveFor(4321, { token: 'zz'.repeat(32) }), serveFor(4321, { token: 7 }),
    serveFor(4321, { pid: 0 }), serveFor(4321, { pid: -4 }), serveFor(4321, { pid: '42' }), serveFor(4321, { pid: true }),
  ];
  for (const b of bad) {
    fs.writeFileSync(m.file, typeof b === 'string' ? b : JSON.stringify(b));
    assert.equal(transcribe.readServe(m.file), null, String(typeof b === 'string' ? b.slice(0, 30) : JSON.stringify(b).slice(0, 60)));
  }
});

test('readServe: nothing when the LocalFlow that wrote it is gone', t => {
  const m = machine(t, { serve: serveFor(4321, { pid: deadPid() }) });
  assert.equal(transcribe.readServe(m.file), null);
  assert.equal(transcribe.readServe(m.file, { alive: () => true }) !== null, true, 'the check can be swapped in tests');
});

test('warmFor: the warm LocalFlow when serve.json is good, but never over a mouse-hold command', t => {
  const m = machine(t, { serve: serveFor(4321) });
  const w = transcribe.warmFor(config(), { env: m.env });
  assert.deepEqual({ ...w }, { kind: 'localflow-warm', name: 'LocalFlow', port: 4321, token: TOKEN, pid: process.pid, tidy: false });
  assert.ok(Object.isFrozen(w));
  assert.equal(transcribe.warmFor(config(['stt.exe']), { env: m.env }), null, 'an explicit choice wins');
  assert.equal(transcribe.warmFor(config(), { env: machine(t).env }), null, 'no serve.json');
  assert.equal(transcribe.warmFor(null, { env: {} }), null);
});

// ---------- the warm call ----------

test('runWarm posts the WAV with the token to 127.0.0.1 and gives the text', async t => {
  const door = await fakeDoor(t);
  const wav = Buffer.concat([transcribe.wavHeader(PCM.length), PCM]);
  const text = await transcribe.runWarm({ name: 'LocalFlow', port: door.port, token: TOKEN }, wav);
  assert.equal(text, 'fix the tests');
  const r = door.got[0];
  assert.deepEqual([r.method, r.url, r.headers.host, r.headers['x-localflow-token'], r.headers['content-type']],
    ['POST', '/transcribe', `127.0.0.1:${door.port}`, TOKEN, 'audio/wav']);
  assert.equal(r.headers.origin, undefined);
  assert.ok(r.body.equals(wav), 'the very bytes, header and all');
});

test('runWarm fails on a refusal, an odd answer, a closed port or a door that never answers', async t => {
  const wav = Buffer.concat([transcribe.wavHeader(PCM.length), PCM]);
  const cases = [
    [() => ({ status: 503, body: { error: 'loading' } }), /503/],
    [() => ({ status: 200, body: 'not json' }), /no words/],
    [() => ({ status: 200, body: { text: 5 } }), /no words/],
    [() => ({ status: 200, body: [1] }), /no words/],
    [() => ({ status: 200, body: { text: 'x'.repeat(transcribe.MAX_ANSWER) } }), /too long/],
  ];
  for (const [answer, why] of cases) {
    const door = await fakeDoor(t, answer);
    await assert.rejects(transcribe.runWarm({ name: 'LocalFlow', port: door.port, token: TOKEN }, wav), why);
  }
  const gone = http.createServer();
  await new Promise(resolve => gone.listen(0, '127.0.0.1', resolve));
  const freePort = gone.address().port;
  await new Promise(resolve => gone.close(resolve));
  await assert.rejects(transcribe.runWarm({ name: 'LocalFlow', port: freePort, token: TOKEN }, wav), /LocalFlow/);
  const silent = await fakeDoor(t, () => null);
  const t0 = Date.now();
  await assert.rejects(transcribe.runWarm({ name: 'LocalFlow', port: silent.port, token: TOKEN }, wav, { timeoutMs: 150 }), /did not answer/);
  assert.ok(Date.now() - t0 < 5000);
  await assert.rejects(transcribe.runWarm(null, wav), /No dictation program/);
  await assert.rejects(transcribe.runWarm({ name: 'LocalFlow', port: 4321, token: TOKEN }, 'not bytes'), /recording/);
});

test('runWarm says what kind of failure it was, and fallbackOf says whether the door is dead for this run, in a sentence', async t => {
  const wav = Buffer.concat([transcribe.wavHeader(PCM.length), PCM]);
  const kindOf = async (answer, opts) => {
    const door = await fakeDoor(t, answer);
    try { await transcribe.runWarm({ name: 'LocalFlow', port: door.port, token: TOKEN }, wav, opts); } catch (e) { return [e.kind, e.status]; }
    return null;
  };
  assert.deepEqual(await kindOf(() => ({ status: 403, body: {} })), ['status', 403]);
  assert.deepEqual(await kindOf(() => ({ status: 200, body: 'x' })), ['answer', undefined]);
  assert.deepEqual(await kindOf(() => null, { timeoutMs: 150 }), ['timeout', undefined]);
  const of = (kind, status) => transcribe.fallbackOf(Object.assign(new Error('x'), { kind, status }));
  for (const [kind, status] of [['refused'], ['timeout'], ['answer'], ['status', 403], ['status', 404], ['status', 405]]) {
    const f = of(kind, status);
    assert.equal(f.dead, true, `${kind} ${status || ''}`);
    assert.match(f.line, /^LocalFlow's warm door [^.]+, so held orbs use the slower way until LocalFlow starts again\.$/);
    assert.doesNotMatch(f.line, new RegExp(TOKEN));
  }
  for (const status of [400, 413, 500, 503]) assert.deepEqual([of('status', status).dead, of('status', status).line], [false, ''], `${status} may pass`);
  assert.equal(transcribe.fallbackOf(new Error('plain')).dead, false);
  assert.equal(transcribe.fallbackOf(null).dead, false);
  assert.equal(transcribe.doorKey({ pid: 7, port: 4321, token: TOKEN }), `7:4321:${TOKEN}`);
});

test('a warm door that is dead is skipped for this run until serve.json names another, and says why once', async t => {
  const door = await fakeDoor(t, () => ({ status: 403, body: { error: 'token' } }));
  const m = machine(t, { serve: serveFor(door.port), localflow: true });
  const rig = await serverWith(t, m);
  const hold = () => rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual((await hold()).json, { text: 'cold words' });
  assert.deepEqual((await hold()).json, { text: 'cold words' });
  assert.equal(door.got.length, 1, 'the second hold did not wait on the dead door');
  assert.deepEqual(rig.ctx.problems.filter(p => /warm door/.test(p)).length, 1);
  fs.writeFileSync(m.file, JSON.stringify(serveFor(door.port, { token: 'cd'.repeat(32) })));
  await hold();
  assert.equal(door.got.length, 2, 'a new start of LocalFlow is tried again');
});

test('a warm door that is still loading is asked again at the next hold, and puts no line in Needs you', async t => {
  const door = await fakeDoor(t, () => ({ status: 503, body: { error: 'loading' } }));
  const rig = await serverWith(t, machine(t, { serve: serveFor(door.port), localflow: true }));
  for (let i = 0; i < 2; i += 1) await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.equal(door.got.length, 2);
  assert.deepEqual(rig.ctx.problems.filter(p => /warm door/.test(p)), []);
});

test('a warm call waits at most 20 seconds before the next engine takes the hold', () => {
  assert.equal(transcribe.WARM_TIMEOUT_MS, 20000);
});

// ---------- through the server ----------

async function serverWith(t, m, extra = {}) {
  const ran = [];
  const execFile = (file, args, opts, cb) => {
    ran.push({ file, args, opts });
    if (typeof cb === 'function') (extra.exec || ((f, a, o, done) => done(null, '{"text": "cold words"}')))(file, args, opts, cb);
  };
  const rig = await startServer(t, { ctx: { config: extra.config || config() }, opts: { env: m.env, home: m.home, execFile } });
  return { ...rig, ran };
}

test('holding an orb with LocalFlow running: its warm door answers, and no program is started', async t => {
  const door = await fakeDoor(t, () => ({ status: 200, body: { text: 'open ristemo please' } }));
  const m = machine(t, { serve: serveFor(door.port), localflow: true });
  const rig = await serverWith(t, m);
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([r.status, r.json], [200, { text: 'open ristemo please' }], 'no tidy-up on LocalFlow\'s words');
  assert.equal(rig.ran.length, 0);
  const sent = door.got[0].body;
  assert.equal(sent.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.ok(sent.subarray(44).equals(PCM), 'the recording itself, from memory');
});

test('a warm door that fails hands the same hold to the next engine at once', async t => {
  const door = await fakeDoor(t, () => ({ status: 500, body: { error: 'x' } }));
  const m = machine(t, { serve: serveFor(door.port), localflow: true });
  const rig = await serverWith(t, m);
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([r.status, r.json], [200, { text: 'cold words' }]);
  assert.equal(door.got.length, 1);
  assert.deepEqual([rig.ran.length, rig.ran[0].file], [1, m.python]);
});

test('a warm door that fails goes to Handy when Handy is there, with its tidy-up', async t => {
  const m = machine(t, { serve: serveFor(1), handy: true });
  const rig = await serverWith(t, m, { exec: (f, a, o, cb) => cb(null, JSON.stringify({ text: 'open ristemo please' })) });
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([r.status, r.json], [200, { text: 'open Restomo please' }]);
  assert.equal(rig.ran[0].file, m.handyExe);
});

test('a warm door that fails with nothing after it gives the 503 sentence', async t => {
  const door = await fakeDoor(t, () => ({ status: 503, body: { error: 'loading' } }));
  const rig = await serverWith(t, machine(t, { serve: serveFor(door.port) }));
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([r.status, r.json], [503, { error: transcribe.NONE }]);
});

test('a mouse-hold command in settings wins: the warm door is never asked', async t => {
  const door = await fakeDoor(t);
  const m = machine(t, { serve: serveFor(door.port) });
  const rig = await serverWith(t, m, { config: config(['stt.exe']), exec: (f, a, o, cb) => cb(null, '{"text":"mine"}') });
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([r.status, r.json, door.got.length, rig.ran[0].file], [200, { text: 'mine' }, 0, 'stt.exe']);
});

test('serve.json is read again at every hold, and one whose LocalFlow is gone is passed over', async t => {
  const door = await fakeDoor(t);
  const m = machine(t, { localflow: true, serve: serveFor(door.port, { pid: deadPid() }) });
  const rig = await serverWith(t, m);
  const first = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([first.json, door.got.length, rig.ran.length], [{ text: 'cold words' }, 0, 1]);
  fs.writeFileSync(m.file, JSON.stringify(serveFor(door.port)));
  const second = await rig.post('/api/orb-transcribe', { pcm: PCM.toString('base64') });
  assert.deepEqual([second.json, door.got.length, rig.ran.length], [{ text: 'fix the tests' }, 1, 1]);
});

test('the state counts a warm LocalFlow as a way to talk, even with nothing else on this computer', async t => {
  const door = await fakeDoor(t);
  const rig = await serverWith(t, machine(t, { serve: serveFor(door.port) }));
  await rig.s.poll();
  assert.deepEqual((await rig.get('/api/state')).json.voice, { installed: true, on: true, engine: 'localflow-warm' });
  assert.equal(door.got.length, 0, 'looking is not asking');
});
