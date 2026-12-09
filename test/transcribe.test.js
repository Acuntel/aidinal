'use strict';
// Holding an orb with the mouse: the recording becomes words with the mouse-hold command set in settings, else Handy
// when it is installed (only its words get the tidy-up), else LocalFlow's python -m localflow.transcribe_file when its
// folder is found, else a 503 with a sentence. No program is ever run here: every run goes to a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const transcribe = require('../lib/transcribe');
const configLib = require('../lib/config');
const { tempDir, startServer } = require('./fixtures/server/http');

const config = (transcribeCfg = {}) => ({ ...configLib.validate({}).config, voice: { transcribe: { cmd: [], cwd: '', tidy: false, ...transcribeCfg } } });

// A temp LOCALAPPDATA and home: Handy and LocalFlow are there only when the test puts them there.
function machine(t, { handy = false, localflow = false, venv = true } = {}) {
  const root = tempDir(t, 'aidinal-p10-voice-');
  const local = path.join(root, 'local'), home = path.join(root, 'home');
  const handyExe = path.join(local, 'Handy', 'handy.exe');
  const lfDir = path.join(home, 'localflow');
  const python = path.join(lfDir, '.venv', 'Scripts', 'python.exe');
  if (handy) { fs.mkdirSync(path.dirname(handyExe), { recursive: true }); fs.writeFileSync(handyExe, ''); }
  if (localflow) {
    fs.mkdirSync(path.join(lfDir, 'localflow'), { recursive: true });
    fs.writeFileSync(path.join(lfDir, 'localflow', 'transcribe_file.py'), '');
    if (venv) { fs.mkdirSync(path.dirname(python), { recursive: true }); fs.writeFileSync(python, ''); }
  }
  return { env: { LOCALAPPDATA: local }, home, handyExe, lfDir, python };
}

test('engineFor: Handy when it is installed, with the tidy-up', t => {
  const m = machine(t, { handy: true, localflow: true });
  const e = transcribe.engineFor(config(), { env: m.env, home: m.home });
  assert.deepEqual({ ...e, args: [...e.args] }, { kind: 'handy', name: 'Handy', file: m.handyExe, args: ['--transcribe-file', '{wav}', '--json'], cwd: '', tidy: true });
});

test('engineFor: without Handy, LocalFlow\'s own full pass from its folder, without the tidy-up', t => {
  const m = machine(t, { localflow: true });
  const e = transcribe.engineFor(config(), { env: m.env, home: m.home });
  assert.deepEqual({ ...e, args: [...e.args] }, { kind: 'localflow', name: 'LocalFlow', file: m.python, args: ['-m', 'localflow.transcribe_file', '{wav}'], cwd: m.lfDir, tidy: false });
});

test('engineFor: nothing when neither is there, or LocalFlow has no Python of its own', t => {
  const none = machine(t);
  assert.equal(transcribe.engineFor(config(), { env: none.env, home: none.home }), null);
  const half = machine(t, { localflow: true, venv: false });
  assert.equal(transcribe.engineFor(config(), { env: half.env, home: half.home }), null);
  assert.equal(transcribe.engineFor(config(), { env: {}, home: '' }), null, 'no LOCALAPPDATA and no home folder');
  assert.equal(transcribe.engineFor(null, { env: {}, home: '' }), null);
});

test('engineFor: the mouse-hold command from settings comes first, tidied only when asked', t => {
  const m = machine(t, { handy: true });
  const cwd = path.join(os.tmpdir(), 'engine');
  const e = transcribe.engineFor(config({ cmd: ['C:\\Tools\\stt.exe', '--in', '{wav}', '--json'], cwd, tidy: true }), { env: m.env, home: m.home });
  assert.deepEqual({ ...e, args: [...e.args] }, { kind: 'command', name: 'The mouse-hold command', file: 'C:\\Tools\\stt.exe', args: ['--in', '{wav}', '--json'], cwd, tidy: true });
  const appended = transcribe.engineFor(config({ cmd: ['stt.exe'] }), { env: m.env, home: m.home });
  assert.deepEqual([...appended.args], ['{wav}'], 'the recording goes last when the command does not say where');
  assert.equal(appended.tidy, false);
});

test('wavHeader describes 16 kHz mono 16-bit PCM of the given length', () => {
  const h = transcribe.wavHeader(32000);
  assert.equal(h.length, 44);
  assert.equal(h.toString('ascii', 0, 4), 'RIFF');
  assert.equal(h.readUInt32LE(4), 32036);
  assert.equal(h.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.deepEqual([h.readUInt32LE(16), h.readUInt16LE(20), h.readUInt16LE(22), h.readUInt32LE(24), h.readUInt32LE(28), h.readUInt16LE(32), h.readUInt16LE(34)], [16, 1, 1, 16000, 32000, 2, 16]);
  assert.equal(h.toString('ascii', 36, 40), 'data');
  assert.equal(h.readUInt32LE(40), 32000);
  for (const bad of [-2, 3, 1.5, NaN, '4']) assert.throws(() => transcribe.wavHeader(bad), /16-bit samples/, String(bad));
});

test('run puts the recording in place, runs in the engine\'s folder, and reads {"text"} from its output', async () => {
  const calls = [];
  const exec = out => (file, args, opts, cb) => { calls.push({ file, args, opts }); cb(null, out); };
  const lf = { kind: 'localflow', name: 'LocalFlow', file: 'py.exe', args: ['-m', 'localflow.transcribe_file', '{wav}'], cwd: 'C:\\lf', tidy: false };
  assert.equal(await transcribe.run(lf, 'C:\\tmp\\hold.wav', exec('{"text": " fix the tests "}\n')), 'fix the tests');
  assert.deepEqual(calls[0].args, ['-m', 'localflow.transcribe_file', 'C:\\tmp\\hold.wav']);
  assert.equal(calls[0].opts.cwd, 'C:\\lf');
  assert.equal(calls[0].opts.windowsHide, true);
  assert.ok(calls[0].opts.timeout >= 60000, 'a cold start has time');
  assert.equal(await transcribe.run(lf, 'w.wav', exec('loading model\n{"text":"ok"}\n')), 'ok', 'a log line before the answer');
  assert.equal(await transcribe.run({ ...lf, cwd: '' }, 'w.wav', exec('{\n  "text": "pretty"\n}')), 'pretty', 'JSON over several lines');
  assert.equal(calls.at(-1).opts.cwd, undefined);
  await assert.rejects(transcribe.run(lf, 'w.wav', exec('nothing useful')), /LocalFlow gave no words/);
  await assert.rejects(transcribe.run(lf, 'w.wav', exec('{"text": 5}')), /gave no words/);
  await assert.rejects(transcribe.run(lf, 'w.wav', (f, a, o, cb) => cb(new Error('spawn py.exe ENOENT\nmore'))), /^Error: LocalFlow could not turn the recording into words \(spawn py\.exe ENOENT\)\.$/);
  await assert.rejects(transcribe.run(null, 'w.wav', exec('{}')), /No dictation program/);
  assert.match(transcribe.failed(lf), /^LocalFlow could not turn the recording into words\. Try again, or type your message\.$/);
  assert.match(transcribe.failed(null), /^Dictation could not/);
});

// ---------- through the server ----------

const PCM = Buffer.alloc(3200).toString('base64');        // a tenth of a second of silence

async function serverWith(t, m, exec, extra = {}) {
  const ran = [];
  const execFile = (file, args, opts, cb) => {
    ran.push({ file, args, opts, wav: args.find(a => a.endsWith('hold.wav')) });
    const wav = ran.at(-1).wav;
    ran.at(-1).header = wav && fs.existsSync(wav) ? fs.readFileSync(wav).subarray(0, 4).toString('ascii') : '';
    if (typeof cb === 'function') exec(file, args, opts, cb);
  };
  const rig = await startServer(t, { ctx: { config: extra.config || config() }, opts: { env: m.env, home: m.home, execFile, ...extra.opts } });
  return { ...rig, ran };
}

test('holding an orb with Handy: its words are tidied with the word list', async t => {
  const m = machine(t, { handy: true });
  const rig = await serverWith(t, m, (f, a, o, cb) => cb(null, JSON.stringify({ text: 'open ristemo please' })));
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM });
  assert.deepEqual([r.status, r.json], [200, { text: 'open Restomo please' }]);
  assert.equal(rig.ran[0].file, m.handyExe);
  assert.equal(rig.ran[0].header, 'RIFF', 'the recording was a WAV file while the engine ran');
  assert.equal(fs.existsSync(path.dirname(rig.ran[0].wav)), false, 'the temp recording is gone after');
});

test('holding an orb with LocalFlow: its own text comes back as it is', async t => {
  const m = machine(t, { localflow: true });
  const rig = await serverWith(t, m, (f, a, o, cb) => cb(null, '{"text": "open ristemo please"}'));
  const r = await rig.post('/api/orb-transcribe', { pcm: PCM });
  assert.deepEqual([r.status, r.json], [200, { text: 'open ristemo please' }]);
  assert.deepEqual([rig.ran[0].file, rig.ran[0].opts.cwd], [m.python, m.lfDir]);
});

test('holding an orb with nothing to transcribe, or a failing engine, gives a 503 with a sentence', async t => {
  const none = await serverWith(t, machine(t), () => assert.fail('nothing should run'));
  const r = await none.post('/api/orb-transcribe', { pcm: PCM });
  assert.deepEqual([r.status, r.json], [503, { error: transcribe.NONE }]);
  const broken = await serverWith(t, machine(t, { localflow: true }), (f, a, o, cb) => cb(new Error('exit 1')));
  const b = await broken.post('/api/orb-transcribe', { pcm: PCM });
  assert.deepEqual([b.status, b.json], [503, { error: 'LocalFlow could not turn the recording into words. Try again, or type your message.' }]);
  assert.equal(fs.existsSync(path.dirname(broken.ran[0].wav)), false, 'the temp recording is gone after a failure too');
});

test('a recording that is empty, odd or longer than 45 seconds is refused before anything runs', async t => {
  const rig = await serverWith(t, machine(t, { handy: true }), () => assert.fail('nothing should run'));
  for (const pcm of ['', Buffer.alloc(3).toString('base64'), Buffer.alloc(1440002).toString('base64'), undefined]) {
    const r = await rig.post('/api/orb-transcribe', pcm === undefined ? {} : { pcm });
    assert.deepEqual([r.status, r.json], [400, { error: 'Record up to 45 seconds at a time.' }]);
  }
  assert.equal(rig.ran.length, 0);
});

test('the state says whether a hold can be transcribed, and with what', async t => {
  const lf = await serverWith(t, machine(t, { localflow: true }), () => {});
  await lf.s.poll();
  assert.deepEqual((await lf.get('/api/state')).json.voice, { installed: true, on: true, engine: 'localflow' });
  const handy = await serverWith(t, machine(t, { handy: true }), (f, a, o, cb) => cb(null, 'handy.exe   4242 Console   1   80,000 K\n'));
  await handy.s.poll();
  assert.deepEqual((await handy.get('/api/state')).json.voice, { installed: true, on: true, engine: 'handy' });
  assert.deepEqual(handy.ran.map(r => r.file), ['tasklist'], 'is Handy running: one look at the task list');
  const none = await serverWith(t, machine(t), () => assert.fail('nothing should run'));
  await none.s.poll();
  assert.deepEqual((await none.get('/api/state')).json.voice, { installed: false, on: false, engine: '' });
});
