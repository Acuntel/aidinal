'use strict';
// The server shell: start(ctx) listens on a free port of 127.0.0.1 without running any program, requiring it does
// nothing, the old agent routes are gone, /api/state and /api/usage answer from ctx, the events stream carries the
// status, the main orb's commands and model downloads go where they should, close takes voice.json and the port with
// it, and main.js starts it with its port and token and closes it at quit and on a signal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const server = require('../server');
const auth = require('../lib/auth');
const { fakeCtx } = require('../test-support/fake-ctx');
const { request, tempDir, startServer } = require('./fixtures/server/http');
const { bootMain, SERVED_PORT } = require('./fixtures/server/boot-main');
const { until, TIMEOUT } = require('./fixtures/seams/boot');

const ROOT = path.join(__dirname, '..');
const CHILD_WAIT_MS = 30000;
const ANSWER_WAIT_MS = 10000;
const GB = 2 ** 30;
const RUNNERS = Object.freeze(['spawn', 'execFile', 'exec', 'execSync', 'execFileSync', 'spawnSync', 'fork']);
const FAILED = 'Something went wrong in Aidinal. Try again.';

// Every way to run a program, replaced by one that records the call and runs nothing.
function recordRuns(t) {
  const ran = [];
  RUNNERS.forEach(name => t.mock.method(childProcess, name, (...args) => { ran.push(`${name} ${String(args[0])}`); throw new Error('Nothing is run in this test.'); }));
  return ran;
}

// The app's own modules: everything in the app folder but node_modules and the tests.
const NOT_APP = new Set(['node_modules', 'test', 'test-support']);
const isAppModule = file => {
  const rel = path.relative(ROOT, file);
  const top = rel.split(path.sep)[0];
  return rel !== '' && top !== '..' && !path.isAbsolute(rel) && !NOT_APP.has(top);
};

// file loaded again for one test, with new copies of every app module it needs, so a runner a module takes from
// child_process as it loads (lib/paths.js and lib/transcribe.js do) is whatever the test put there. The copies the rest
// of this file uses come back after the test.
function loadFresh(t, file) {
  const kept = Object.keys(require.cache).filter(isAppModule).map(key => [key, require.cache[key]]);
  kept.forEach(([key]) => { delete require.cache[key]; });
  t.after(() => {
    Object.keys(require.cache).filter(isAppModule).forEach(key => { delete require.cache[key]; });
    kept.forEach(([key, mod]) => { require.cache[key] = mod; });
  });
  return require(file);
}

// Every run recorded, and a server.js loaded after that, so a program run through any app module is seen too.
function serverRecordingRuns(t) {
  const ran = recordRuns(t);
  return { ran, fresh: loadFresh(t, path.join(ROOT, 'server.js')) };
}

// A server from the given copy of server.js on a fake ctx, offline and not polling, closed after the test. Its runners
// are its own defaults, so recordRuns sees any program it runs.
async function startFrom(t, mod, members) {
  const dir = tempDir(t);
  const offline = () => Promise.reject(new Error('Ollama is not reached in tests.'));
  const s = await mod.start(fakeCtx(members), { port: 0, voiceFile: path.join(dir, 'voice.json'), poll: false, fetch: offline, env: {}, home: dir });
  t.after(() => s.close());
  return { s, get: route => request(s.port, { route, headers: { 'x-aidinal': s.token } }) };
}

// Ollama as a test sets it: the models loaded now and those on disk.
const ollamaWith = ({ live = [], disk = [] }) => async u => ({
  json: async () => ({ models: (u.endsWith('/api/ps') ? live : disk).map(([name, gb]) => ({ name, size: gb * GB })) }),
});

// The events stream, read as it comes.
function openEvents(port, token) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { host: `127.0.0.1:${port}`, 'x-aidinal': token } }, res => {
      const stream = { res, raw: '', events: [], ended: false };
      res.setEncoding('utf8');
      res.on('data', d => {
        stream.raw += d;
        stream.events = stream.raw.split('\n\n').filter(b => b.startsWith('data: ')).map(b => JSON.parse(b.slice(6)));
      });
      res.on('end', () => { stream.ended = true; });
      resolve(stream);
    });
    req.on('error', reject);
  });
}

// How a GET with the token ends: answered (status and text), cut (the connection closed before the answer ended), or
// no answer within ANSWER_WAIT_MS.
function outcome(port, route, token) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: route, headers: { host: `127.0.0.1:${port}`, 'x-aidinal': token } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', d => { text += d; });
      res.on('end', () => resolve({ how: 'answered', status: res.statusCode, text }));
      res.on('error', () => resolve({ how: 'cut', text }));
      res.on('close', () => { if (!res.complete) resolve({ how: 'cut', text }); });
    });
    req.setTimeout(ANSWER_WAIT_MS, () => { resolve({ how: 'no answer' }); req.destroy(); });
    req.on('error', () => resolve({ how: 'cut', text: '' }));
  });
}

// ---------- start ----------

test('requiring server.js starts nothing: no server, timer, signal listener or program, in plain Node', async () => {
  const code = `require(${JSON.stringify(path.join(ROOT, 'server.js'))});
setImmediate(() => process.stdout.write(JSON.stringify({ sigint: process.listenerCount('SIGINT'), sigterm: process.listenerCount('SIGTERM'),
  held: process.getActiveResourcesInfo().filter(r => /TCP|Timeout|Process|FSEvent|UDP/i.test(r)) })));`;
  const out = await new Promise((resolve, reject) => {
    childProcess.execFile(process.execPath, ['-e', code], { cwd: ROOT, timeout: CHILD_WAIT_MS, windowsHide: true }, (e, stdout) => (e ? reject(e) : resolve(stdout)));
  });
  assert.deepEqual(JSON.parse(out), { sigint: 0, sigterm: 0, held: [] }, 'and the process ends by itself');
});

test('the run recorder sees a program run through an app module that took its runner as it loaded', async t => {
  const { ran } = serverRecordingRuns(t);
  const paths = require(path.join(ROOT, 'lib', 'paths.js'));
  const transcribe = require(path.join(ROOT, 'lib', 'transcribe.js'));
  assert.equal(paths.which('node', ''), null);
  assert.equal(paths.registryPath(), null);
  await assert.rejects(transcribe.run({ name: 'A test engine', file: 'engine.exe', args: [], cwd: '' }, 'hold.wav'));
  assert.equal(ran.length, 3, ran.join('\n'));
  assert.match(ran[0], /^execFileSync .*where\.exe$/i);
  assert.match(ran[1], /^execFileSync .*powershell\.exe$/i);
  assert.equal(ran[2], 'execFile engine.exe');
});

test('start listens on a free port of 127.0.0.1 and runs no program to do it: no PowerShell, no where.exe', async t => {
  const { ran, fresh } = serverRecordingRuns(t);
  const dir = tempDir(t);
  const s = await fresh.start(fakeCtx(), { voiceFile: path.join(dir, 'voice.json'), env: { LOCALAPPDATA: path.join(dir, 'local') }, home: dir, fetch: ollamaWith({}) });
  t.after(() => s.close());
  await s.poll();
  assert.ok(Number.isSafeInteger(s.port) && s.port > 0);
  assert.equal(s.url('/orb'), `http://127.0.0.1:${s.port}/orb`);
  assert.match(s.token, /^[0-9a-f]{36}$/, 'a token of its own when none is given');
  assert.equal((await request(s.port, { route: '/' })).status, 200);
  assert.deepEqual(ran, []);
  assert.ok(Object.isFrozen(s));
});

test('start takes the port and token it is given, and a free port when that one is taken', async t => {
  const busy = net.createServer();
  await new Promise(resolve => busy.listen(0, '127.0.0.1', resolve));
  t.after(() => busy.close());
  const token = 'b'.repeat(36);
  const { s } = await startServer(t, { opts: { port: busy.address().port, token } });
  assert.notEqual(s.port, busy.address().port);
  assert.equal(s.token, token);
  assert.equal((await request(s.port, { route: '/api/state', headers: { 'x-aidinal': token } })).status, 200);
});

test('start needs the shell context with its models list', async () => {
  for (const ctx of [null, 'ctx', {}, { cfg: [] }]) {
    await assert.rejects(server.start(ctx, { port: 0, voiceFile: '' }), /shell context with its models list/);
  }
});

test('a voice.json that cannot be written is named in the problems, and the server still answers', async t => {
  const blocker = path.join(tempDir(t), 'a-file');
  fs.writeFileSync(blocker, '');
  const { s, ctx } = await startServer(t, { opts: { voiceFile: path.join(blocker, 'voice.json') } });
  assert.equal(ctx.problems.length, 1);
  assert.match(ctx.problems[0], /^Aidinal could not write voice\.json, so dictation programs cannot move the orbs \(.+\)\.$/);
  assert.equal((await request(s.port, { route: '/' })).status, 200);
});

test('close takes voice.json and the port with it, ends the events stream, and closes once', async t => {
  const { s, voiceFile } = await startServer(t);
  assert.ok(fs.existsSync(voiceFile));
  const stream = await openEvents(s.port, s.token);
  const first = s.close();
  assert.equal(s.close(), first, 'a second close is the same close');
  await first;
  assert.equal(fs.existsSync(voiceFile), false);
  await until(() => stream.ended, 'the events stream to end');
  await assert.rejects(request(s.port, { route: '/' }), e => e.code === 'ECONNREFUSED');
});

// ---------- what is gone ----------

test('the old agent routes and pages are gone: they answer 404', async t => {
  const { s, get, post } = await startServer(t);
  for (const route of ['/api/send', '/api/stop', '/api/clear', '/api/voice']) assert.equal((await post(route, {})).status, 404, route);
  for (const route of ['/orbs', '/build', '/api/agents']) assert.equal((await get(route)).status, 404, route);
  assert.equal((await request(s.port, { method: 'POST', route: '/api/send', payload: {} })).status, 403, 'without the token an /api route learns nothing');
});

test('server.js keeps none of the old agent server', () => {
  const text = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  for (const gone of [/openWindow/, /newAgent/, /\/api\/send/, /STATE_FILE/, /readUsage/, /function describe\b/, /describe\(/, /powershell/i, /where\.exe/i, /process\.exit/, /process\.on\(/, /claude -p/, /msedge/i]) {
    assert.doesNotMatch(text, gone);
  }
});

// ---------- /api/state ----------

test('/api/state keeps agents and notes empty and adds the look, the person and the engine', async t => {
  const config = { look: { glow: 'soft' }, person: { name: 'Pat' } };
  const { get, post, ctx } = await startServer(t, { ctx: { config, engine: undefined } });
  const st = (await get('/api/state')).json;
  assert.deepEqual([st.agents, st.notes, st.look, st.person, st.engine], [[], [], { glow: 'soft' }, { name: 'Pat' }, null]);
  assert.deepEqual(Object.keys(st).sort(), ['agents', 'engine', 'look', 'memory', 'models', 'notes', 'ollama', 'person', 'pulls', 'voice']);
  const shown = ({ id, name, full, kind, color, note, size, model }) => JSON.parse(JSON.stringify({ id, name, full, kind, color, note, size: size || 0, tag: model }));
  assert.deepEqual(st.models, ctx.cfg.models.map(shown), 'each model as the picker shows it');
  assert.equal(st.models[3].size, 29);
  assert.ok(st.memory.total >= st.memory.used);
  ctx.engine = { v: 1, engine: 'localflow', talkKey: 'LeftAlt', askKey: 'RightAlt' };
  assert.equal((await get('/api/state')).json.engine.talkKey, 'LeftAlt', 'the hello an engine sent');
  const plain = await startServer(t, { ctx: { config: {}, engine: undefined } });
  const none = (await plain.get('/api/state')).json;
  assert.deepEqual([none.look, none.person], [null, null]);
  assert.equal((await post('/api/state')).status, 404, 'the state is read with GET');
});

test('/api/state?orb= adds the fields parts give for that orb, by key or orb id; its own fields win', async t => {
  const rec = { key: 'opus-2', orbId: 'orb-7', id: 'opus' };
  const seen = [];
  const stateExtras = r => { seen.push(r); return { budget: { left: 3 }, agents: ['not', 'these'] }; };
  const { get } = await startServer(t, { ctx: { orbs: new Map([['opus-2', rec]]), stateExtras } });
  const byKey = (await get('/api/state?orb=opus-2')).json;
  assert.deepEqual([byKey.budget, byKey.agents], [{ left: 3 }, []]);
  assert.deepEqual((await get('/api/state?orb=orb-7')).json.budget, { left: 3 });
  assert.equal((await get('/api/state?orb=nobody')).json.budget, undefined);
  assert.equal((await get('/api/state')).json.budget, undefined);
  assert.deepEqual(seen, [rec, rec]);
  const broken = await startServer(t, { ctx: { orbs: new Map([['a', rec]]), stateExtras: () => { throw new Error('part broke'); } } });
  assert.equal((await broken.get('/api/state?orb=a')).status, 200, 'a part that fails leaves the state as it is');
});

// ---------- /api/usage ----------

test('/api/usage answers from ctx.usage, a function or an object with read, and runs nothing', async t => {
  const { ran, fresh } = serverRecordingRuns(t);
  const asked = [];
  const fn = await startFrom(t, fresh, { usage: async q => { asked.push(q); return { at: 5, week: { used: 0.4 } }; } });
  assert.deepEqual((await fn.get('/api/usage?orb=opus-2')).json, { at: 5, week: { used: 0.4 } });
  assert.deepEqual(asked, [{ orb: 'opus-2' }]);
  const reader = await startFrom(t, fresh, { usage: { read: () => ({ at: 9, week: null }) } });
  assert.deepEqual((await reader.get('/api/usage')).json, { at: 9, week: null });
  const none = await startFrom(t, fresh, { usage: undefined });
  assert.deepEqual((await none.get('/api/usage')).json, { at: 0, week: null });
  const odd = await startFrom(t, fresh, { usage: () => 'lots' });
  assert.deepEqual((await odd.get('/api/usage')).json, { at: 0, week: null }, 'an answer that is not an object is not passed on');
  assert.deepEqual(ran, [], 'no claude -p, nor anything else');
});

// ---------- events and status ----------

test('the events stream starts with a retry time and carries the status after each look', async t => {
  const fetch = ollamaWith({ live: [['qwen3.6:35b-a3b', 23]], disk: [['qwen3.6:35b-a3b', 23], ['gemma4:e4b-it-qat', 6]] });
  const { s, get } = await startServer(t, { opts: { fetch } });
  const stream = await openEvents(s.port, s.token);
  assert.equal(stream.res.headers['content-type'], 'text/event-stream');
  await until(() => stream.raw.startsWith('retry: 1500\n\n'), 'the retry line');
  await s.poll();
  const status = await until(() => stream.events.find(e => e.type === 'status'), 'a status event');
  assert.deepEqual(status.ollama, { up: true, live: { 'qwen3.6:35b-a3b': 23 }, disk: { 'qwen3.6:35b-a3b': 23, 'gemma4:e4b-it-qat': 6 } });
  assert.deepEqual(status.voice, { installed: false, on: false, engine: '' });
  assert.deepEqual((await get('/api/state')).json.ollama, status.ollama);
  assert.equal((await request(s.port, { route: '/api/events' })).status, 403, 'the stream needs the token');
});

test('the status says Ollama is down when it does not answer', async t => {
  const { s, get } = await startServer(t);
  await s.poll();
  assert.deepEqual((await get('/api/state')).json.ollama, { up: false, live: {}, disk: {} });
});

// ---------- the main orb and model downloads ----------

test('/api/hub/<command> goes to the main orb, and answers 404 when it is not running', async t => {
  const acts = [];
  const hub = { page: () => '', act: async (cmd, body) => { acts.push([cmd, body]); return cmd === 'bad' ? { error: 'That command is not known.' } : { ok: true }; } };
  const { post } = await startServer(t, { ctx: { hub } });
  assert.deepEqual((await post('/api/hub/open%20orb', { id: 'opus' })).json, { ok: true });
  const bad = await post('/api/hub/bad', []);
  assert.deepEqual([bad.status, bad.json], [400, { error: 'That command is not known.' }]);
  assert.equal((await post('/api/hub/%E0%A4%A')).status, 400, 'a command name that is not valid');
  assert.deepEqual(acts, [['open orb', { id: 'opus' }], ['bad', {}]]);
  const none = await startServer(t, { ctx: { hub: null } });
  assert.deepEqual((await none.post('/api/hub/list')).json, { error: 'The main orb is not running.' });
  assert.equal((await none.get('/hub')).status, 404, 'and it has no page');
});

test('/api/pull downloads a local model with Ollama and tells the pages how far along it is', async t => {
  const children = [];
  const spawn = (file, args, opts) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    children.push({ file, args, opts, child });
    return child;
  };
  const { s, get, post } = await startServer(t, { opts: { spawn, env: { Path: path.join(path.sep, 'tools') } } });
  const pulls = async () => (await get('/api/state')).json.pulls;
  assert.deepEqual((await post('/api/pull', { id: 'gemma4' })).json, { ok: true });
  assert.deepEqual([children[0].file, children[0].args, children[0].opts.windowsHide], ['ollama', ['pull', 'gemma4:e4b-it-qat'], true]);
  assert.deepEqual(await pulls(), { gemma4: 0 });
  children[0].child.stdout.emit('data', 'pulling manifest\npulling 3f2a  12% ▕█   ▏ 45% ');
  assert.deepEqual(await pulls(), { gemma4: 45 });
  children[0].child.stderr.emit('data', 'pulling 3f2a 140%');
  assert.deepEqual(await pulls(), { gemma4: 100 });
  await post('/api/pull', { id: 'gemma4' });
  assert.equal(children.length, 1, 'one download of a model at a time');
  children[0].child.emit('exit', 0);
  assert.deepEqual(await pulls(), {});
  const refused = await post('/api/pull', { id: 'opus' });
  assert.deepEqual([refused.status, refused.json], [400, { error: 'Only a local model can be downloaded.' }]);
  assert.equal((await post('/api/pull', 'not json')).status, 400);
  await s.poll();
});

test('a download that cannot start or fails clears its progress', async t => {
  const failing = await startServer(t, { opts: { spawn: () => { throw new Error('no ollama'); } } });
  assert.deepEqual((await failing.post('/api/pull', { id: 'glm' })).json, { ok: true });
  assert.deepEqual((await failing.get('/api/state')).json.pulls, {});
  let child = null;
  const erring = await startServer(t, { opts: { spawn: () => { child = new EventEmitter(); return child; } } });
  await erring.post('/api/pull', { id: 'glm' });
  assert.deepEqual((await erring.get('/api/state')).json.pulls, { glm: 0 });
  child.emit('error', new Error('spawn ollama ENOENT'));
  assert.deepEqual((await erring.get('/api/state')).json.pulls, {});
});

// ---------- the tidy-up of dictated words ----------

test('tidy: the word list first, then the tidy-up model only when it is on this computer and keeps the length', async () => {
  const cfg = { ollama: 'http://127.0.0.1:1', cleaner: 'tidy-model' };
  const asked = [];
  const answer = response => async (u, init) => { asked.push([u, JSON.parse(init.body)]); return { json: async () => ({ response }) }; };
  const long = 'please open ristemo and run the tests again';
  assert.equal(await server.tidy('open ristemo', { cfg, disk: { 'tidy-model': 6 }, fetchFn: answer('x') }), 'open Restomo', 'short words skip the model');
  assert.equal(asked.length, 0);
  assert.equal(await server.tidy(long, { cfg, disk: {}, fetchFn: answer('x') }), 'please open Restomo and run the tests again', 'no model on disk');
  assert.equal(await server.tidy(long, { cfg, disk: { 'tidy-model': 6 }, fetchFn: answer('"Please open Restomo and run the tests again."') }), 'Please open Restomo and run the tests again.');
  assert.equal(asked[0][0], 'http://127.0.0.1:1/api/generate');
  assert.equal(asked[0][1].model, 'tidy-model');
  assert.match(asked[0][1].prompt, /Names that may appear: .*Restomo/);
  assert.equal(await server.tidy(long, { cfg, disk: { 'tidy-model': 6 }, fetchFn: answer('Sure.') }), 'please open Restomo and run the tests again', 'an answer of another length is not used');
  assert.equal(await server.tidy(long, { cfg, disk: { 'tidy-model': 6 }, fetchFn: async () => { throw new Error('down'); } }), 'please open Restomo and run the tests again');
  assert.equal(await server.tidy('', { cfg, disk: {}, fetchFn: answer('x') }), '');
});

// ---------- a part's route that fails ----------

test('a route that fails answers with a sentence and is named in the problems, once', async t => {
  const { ctx, get } = await startServer(t);
  ctx.http.add('GET', '/api/part/boom', () => { throw new Error('the part broke'); });
  for (let i = 0; i < 2; i++) {
    const r = await get('/api/part/boom');
    assert.deepEqual([r.status, r.json], [500, { error: 'Something went wrong in Aidinal. Try again.' }]);
  }
  assert.deepEqual(ctx.problems, ['A request to the server failed (the part broke).']);
});

test('a route whose error carries a program\'s exit code, or any status the server did not set, answers 500 and is named', async t => {
  const { s, ctx } = await startServer(t);
  const exited = code => Object.assign(new Error(`Command failed: git status (exit ${code})`), { status: code });
  ctx.http.add('GET', '/api/part/exit-1', () => { throw exited(1); });
  ctx.http.add('GET', '/api/part/exit-128', () => { throw exited(128); });
  ctx.http.add('GET', '/api/part/real-exit', () => childProcess.execFileSync(process.execPath, ['-e', 'process.exit(128)'], { stdio: 'ignore', windowsHide: true }));
  ctx.http.add('GET', '/api/part/own-404', () => { throw Object.assign(new Error('That orb is not here'), { status: 404 }); });
  for (const route of ['/api/part/exit-1', '/api/part/exit-128', '/api/part/real-exit', '/api/part/own-404']) {
    const r = await outcome(s.port, route, s.token);
    assert.deepEqual([r.how, r.status, r.text && JSON.parse(r.text)], ['answered', 500, { error: FAILED }], route);
  }
  assert.deepEqual(ctx.problems.slice(0, 2), ['A request to the server failed (Command failed: git status (exit 1)).', 'A request to the server failed (Command failed: git status (exit 128)).']);
  assert.match(ctx.problems[2], /^A request to the server failed \(Command failed: .+\)\.$/);
  assert.equal(ctx.problems[3], 'A request to the server failed (That orb is not here).');
  assert.equal(ctx.problems.length, 4);
});

test('a request check\'s own refusal keeps its status and words; nothing else picks the status', async t => {
  const { s, ctx } = await startServer(t);
  ctx.http.add('GET', '/api/part/refused', () => { throw auth.httpError(409, 'That orb is already busy.'); });
  ctx.http.add('GET', '/api/part/odd', () => { throw auth.httpError(302, 'Look elsewhere.'); });
  const refused = await outcome(s.port, '/api/part/refused', s.token);
  assert.deepEqual([refused.status, JSON.parse(refused.text)], [409, { error: 'That orb is already busy.' }]);
  const odd = await outcome(s.port, '/api/part/odd', s.token);
  assert.deepEqual([odd.status, JSON.parse(odd.text)], [500, { error: FAILED }], 'only 400 to 499 is a refusal');
  assert.deepEqual(ctx.problems, ['A request to the server failed (Look elsewhere).']);
});

test('a route that fails after its answer began has its connection cut, so the page does not wait for the rest', async t => {
  const { s, ctx } = await startServer(t);
  ctx.http.add('GET', '/api/part/head-only', (req, res) => { res.writeHead(200); throw new Error('the part broke after the head'); });
  ctx.http.add('GET', '/api/part/half', (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.write('{"rows":');
    throw new Error('the part broke half way');
  });
  assert.equal((await outcome(s.port, '/api/part/head-only', s.token)).how, 'cut');
  assert.equal((await outcome(s.port, '/api/part/half', s.token)).how, 'cut');
  assert.deepEqual(ctx.problems, ['A request to the server failed (the part broke after the head).', 'A request to the server failed (the part broke half way).']);
  assert.equal((await outcome(s.port, '/api/state', s.token)).status, 200, 'and the server keeps answering');
});

test('a route that throws a value with no words is cut rather than left waiting, and nothing goes unhandled', async t => {
  const unhandled = [];
  const heard = e => unhandled.push(e);
  process.on('unhandledRejection', heard);
  t.after(() => process.removeListener('unhandledRejection', heard));
  const { s, ctx } = await startServer(t);
  ctx.http.add('GET', '/api/part/words', () => { throw 'the part broke'; });
  ctx.http.add('GET', '/api/part/bare', () => { throw Object.create(null); });
  const words = await outcome(s.port, '/api/part/words', s.token);
  assert.deepEqual([words.how, words.status, JSON.parse(words.text)], ['answered', 500, { error: FAILED }]);
  assert.equal((await outcome(s.port, '/api/part/bare', s.token)).how, 'cut');
  assert.equal((await outcome(s.port, '/api/state', s.token)).status, 200, 'and the server keeps answering');
  assert.deepEqual(ctx.problems, ['A request to the server failed (the part broke).']);
  assert.deepEqual(unhandled, []);
});

// ---------- main.js ----------

test('main.js starts the server with its port and token and the windows, and closes it at quit and on a signal', TIMEOUT, async t => {
  const app = await bootMain(t);
  try {
    assert.equal(app.state.started.length, 1);
    const [{ ctx, opts }] = app.state.started;
    assert.ok(Number.isSafeInteger(opts.port) && opts.port > 0, 'a free port');
    assert.match(opts.token, /^[0-9a-f]{36}$/);
    assert.equal(opts.voiceFile, path.join(app.root, 'voice.json'), 'the self-check writes voice.json only where it is told to');
    assert.equal(typeof ctx.send, 'function');
    assert.ok(ctx.pages && ctx.http && ctx.cfg && Array.isArray(ctx.problems));
    const win = new app.electron.BrowserWindow({ show: false });
    assert.ok(opts.windows().includes(win));
    app.electron.BrowserWindow.getFocusedWindow = () => win;
    assert.equal(opts.focused(), win);
    assert.equal(ctx.url('/orb'), `http://127.0.0.1:${SERVED_PORT}/orb`, 'the port the server took');
    assert.deepEqual([process.env.AIDINAL_PORT, process.env.AIDINAL_TOKEN, process.env.AIDINAL_NO_WINDOW], [String(SERVED_PORT), opts.token, undefined]);
    assert.equal(global.aidinalHub, undefined);
    assert.deepEqual(ctx.problems.filter(p => /server/.test(p)), []);
    const { SIGINT, SIGTERM } = app.added();
    assert.deepEqual([SIGINT.length, SIGTERM.length], [1, 1]);
    app.state.finishRun();
    await until(() => app.state.signals.length, 'main.js to quit');
    assert.deepEqual(app.state.signals, ['SIGINT']);
    assert.equal(app.state.closed, 1, 'quit closes the server');
    SIGINT[0]();
    await until(() => app.electron.log.includes('app.exit 0'), 'SIGINT to end the app');
    assert.equal(app.state.closed, 1, 'closed once');
  } finally {
    app.cleanup();
  }
});

test('main.js names a server that cannot start, and a signal or quit still ends the app', TIMEOUT, async t => {
  const app = await bootMain(t, { startError: new Error('the port is taken') });
  try {
    const [{ ctx }] = app.state.started;
    assert.ok(ctx.problems.includes('Aidinal could not start the server its pages load from (the port is taken).'), ctx.problems.join('\n'));
    assert.deepEqual(app.added(), { SIGINT: [], SIGTERM: [] }, 'the process keeps its own way of ending');
    app.state.finishRun();
    await until(() => app.state.signals.length, 'main.js to quit');
    app.tick(2500);
    assert.ok(app.electron.log.includes('app.exit 0'));
    assert.equal(app.state.closed, 0);
  } finally {
    app.cleanup();
  }
});
