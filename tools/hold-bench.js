'use strict';
// The hold bench: how long a held orb takes from letting go to its words, timed the way a page does it, in a hidden
// window, against Covort's own server.js and a warm LocalFlow door started for the bench (never the running ones).
//
//   npx electron tools/hold-bench.js --wavs <folder> --localflow <LocalFlow folder> --python <its python.exe>
//     [--runs 12] [--cold 3] [--out <result.json>]
//
// Each WAV (16 kHz mono 16-bit, such as LocalFlow's tools/make_tts_wavs.ps1 -Short writes) plays in real time, without
// a sound, into a MediaRecorder in a hidden offscreen page, as a microphone would. Letting go is rec.stop(): the bench
// times the recording's end, lib/voice-meter.js's pcmOf and the POST to /api/orb-transcribe, which goes through
// server.js and lib/transcribe.js to the warm door (python -m localflow.servebench --serve-only, with a serve.json of its
// own in a temp folder). Then --cold holds go the old way, python -m localflow.transcribe_file for each hold, run as a
// mouse-hold command with settings of their own (cleanup rules only). Nothing is shown, played or spent, no microphone
// is opened, no request leaves 127.0.0.1, and the real serve.json, voice.json and settings are never read. stdout gets
// one JSON line: for warm and cold, the runs, the median and worst from letting go to the words, and the median of each
// step. Exit code 0 when every hold got words and the warm median is under 2 seconds, 3 when it is not, 2 when the
// bench could not run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { app, BrowserWindow, session } = require('electron');
const server = require('../server');
const configLib = require('../lib/config');
const { fakeCtx } = require('../test-support/fake-ctx');

const TARGET_MS = 2000;                 // letting go to the words in the box
const READY_WAIT_MS = 240000;           // the bench's LocalFlow loads Parakeet first
const DOOR_SECONDS = 1800;
const TAIL_MS = 150;                    // a person lets go a moment after the last word
const CANNOT_RUN = 2, TOO_SLOW = 3;

const say = text => { try { fs.writeSync(2, text + '\n'); } catch { /* nowhere to say it */ } };
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

function parseArgs(argv) {
  const at = argv.findIndex(a => /(^|[\\/])hold-bench\.js$/.test(a));
  const rest = argv.slice(at < 0 ? 1 : at + 1), o = { runs: 12, cold: 3, out: '' };
  for (let i = 0; i < rest.length; i += 2) {
    const [k, v] = [rest[i], rest[i + 1]];
    if (!/^--(wavs|localflow|python|runs|cold|out)$/.test(k) || v === undefined) throw new Error(`Unknown or empty option ${k}.`);
    o[k.slice(2)] = /^--(runs|cold)$/.test(k) ? Number(v) : v;
  }
  if (!o.wavs || !o.localflow || !o.python) throw new Error('Give --wavs, --localflow and --python.');
  if (!Number.isInteger(o.runs) || o.runs < 10 || o.runs > 100) throw new Error('--runs must be 10 to 100.');
  if (!Number.isInteger(o.cold) || o.cold < 0 || o.cold > 10) throw new Error('--cold must be 0 to 10.');
  return o;
}

function recordings(folder) {
  const files = fs.readdirSync(folder).filter(f => /\.wav$/i.test(f)).sort();
  if (!files.length) throw new Error(`No WAV files in ${folder}.`);
  return files.map(f => fs.readFileSync(path.join(folder, f)).toString('base64'));
}

// The bench's own warm door: LocalFlow's servebench with Parakeet loaded, its serve.json in the bench's temp folder.
function startDoor(o, serveFile) {
  const child = childProcess.spawn(o.python, ['-m', 'localflow.servebench', '--serve-only', serveFile, '--seconds', String(DOOR_SECONDS)],
    { cwd: o.localflow, env: { ...process.env, LOCALFLOW_REAL_MODEL: '1', HF_HUB_OFFLINE: '1' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let out = '', err = '';
    const timer = setTimeout(() => reject(new Error('The bench\'s LocalFlow did not get ready in time.')), READY_WAIT_MS);
    child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    child.stdout.on('data', d => { out += d; if (/"ready":\s*true/.test(out)) { clearTimeout(timer); resolve(child); } });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`The bench's LocalFlow stopped (exit ${code}): ${err.trim().split(/\r?\n/).pop() || ''}`)); });
  });
}

// Settings for the cold path's own runs: cleanup rules only, so no model is called.
function coldExec(appData) {
  fs.mkdirSync(path.join(appData, 'LocalFlow'), { recursive: true });
  fs.writeFileSync(path.join(appData, 'LocalFlow', 'settings.json'), JSON.stringify({ cleanup_enabled: false }));
  const env = { ...process.env, APPDATA: appData, HF_HUB_OFFLINE: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  return (file, args, opts, cb) => childProcess.execFile(file, args, { ...opts, env }, cb);
}

const PAGE = `<!doctype html><meta charset="utf-8"><title>Hold bench</title>
<script src="/x/voice-level.js"></script><script src="/x/voice-meter.js"></script>
<script>
const TOKEN = '__TOKEN__';
// A WAV's 16-bit samples, from its data chunk.
function samplesOf(bytes) {
  const v = new DataView(bytes.buffer);
  let at = 12;
  while (at + 8 <= bytes.length && String.fromCharCode(...bytes.subarray(at, at + 4)) !== 'data') at += 8 + v.getUint32(at + 4, true);
  const n = Math.floor(v.getUint32(at + 4, true) / 2), f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = v.getInt16(at + 8 + 2 * i, true) / 32768;
  return f;
}
// One hold: the recording plays into a MediaRecorder as a microphone would; then letting go, as orb.html does it.
window.hold = async b64 => {
  const f = samplesOf(Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
  const ac = new AudioContext(), buf = ac.createBuffer(1, f.length, 16000);
  buf.copyToChannel(f, 0);
  const src = ac.createBufferSource(), dest = ac.createMediaStreamDestination();
  src.buffer = buf; src.connect(dest);
  const rec = new MediaRecorder(dest.stream), chunks = [];
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise(r => { rec.onstop = r; }), ended = new Promise(r => { src.onended = r; });
  await ac.resume();
  rec.start(); src.start();
  await ended;
  await new Promise(r => setTimeout(r, ${TAIL_MS}));
  const t0 = performance.now();
  rec.stop(); ac.close();
  await stopped;
  const t1 = performance.now();
  const pcm = await window.AidinalVoiceMeter.pcmOf(new Blob(chunks, { type: rec.mimeType }));
  const t2 = performance.now();
  const r = await fetch('/api/orb-transcribe', { method: 'POST', headers: { 'x-aidinal': TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ pcm }) });
  const a = await r.json();
  const t3 = performance.now();
  return { ok: r.ok && typeof a.text === 'string' && a.text.length > 0, text: a.text || '', seconds: pcm.length * 3 / 4 / 32000,
    stopMs: t1 - t0, pcmMs: t2 - t1, postMs: t3 - t2, totalMs: t3 - t0 };
};
</script>`;

// Covort's server for the bench, with a page of its own that holds.
async function benchServer(dir, name, { config, env, execFile }) {
  const file = path.join(dir, name + '.html');
  fs.writeFileSync(file, PAGE);
  const ctx = fakeCtx({ config });
  ctx.pages.add(name, file);
  const offline = () => Promise.reject(new Error('Ollama is not reached in the bench.'));
  const s = await server.start(ctx, { port: 0, voiceFile: '', poll: false, fetch: offline, execFile, env, home: dir });
  const win = new BrowserWindow({ width: 320, height: 200, show: false, webPreferences: { offscreen: true, backgroundThrottling: false,
    contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required' } });
  await win.loadURL(s.url('/p/' + name));
  return { s, win };
}

async function holds(page, wavs, runs) {
  const out = [];
  for (let i = 0; i < runs; i++) out.push(await page.win.webContents.executeJavaScript(`hold(${JSON.stringify(wavs[i % wavs.length])})`, true));
  return out;
}

function summary(rows) {
  const got = rows.filter(r => r.ok), round = x => Math.round(x);
  return { runs: rows.length, withWords: got.length, wordsMedian: median(rows.map(r => r.text.split(/\s+/).filter(Boolean).length)),
    audioMedianS: Math.round(median(rows.map(r => r.seconds)) * 100) / 100,
    medianMs: round(median(rows.map(r => r.totalMs))), worstMs: round(Math.max(...rows.map(r => r.totalMs))),
    stopMedianMs: round(median(rows.map(r => r.stopMs))), pcmMedianMs: round(median(rows.map(r => r.pcmMs))), postMedianMs: round(median(rows.map(r => r.postMs))) };
}

function lockDown() {
  const allowed = url => url.startsWith('http://127.0.0.1:') || url.startsWith('blob:') || url.startsWith('data:');
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !allowed(d.url) }));
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(false));
  app.on('browser-window-created', (e, win) => win.on('show', () => { win.destroy(); say('A window tried to show itself.'); app.exit(CANNOT_RUN); }));
}

// Electron holds its profile until it exits, so a small hidden helper removes the bench's temp folder once it is gone.
function removeLater(dir) {
  const script = 'const fs=require("fs");const [d,pid]=process.argv.slice(1);const gone=()=>{try{process.kill(+pid,0);return false}catch{return true}};' +
    'const t=setInterval(()=>{if(!gone())return;try{fs.rmSync(d,{recursive:true,force:true});clearInterval(t);process.exit(0)}catch{}},250);setTimeout(()=>process.exit(0),60000);';
  childProcess.spawn(process.execPath, ['-e', script, dir, String(process.pid)], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).unref();
}

async function bench(o, dir) {
  const wavs = recordings(o.wavs), serveFile = path.join(dir, 'lf', 'serve.json');
  fs.mkdirSync(path.dirname(serveFile), { recursive: true });
  const noRun = (f, a, x, cb) => cb(new Error('The warm holds run no program.'));
  const door = await startDoor(o, serveFile);
  try {
    const warm = await benchServer(dir, 'warmbench', { config: configLib.validate({}).config, env: { LOCALFLOW_SERVE_FILE: serveFile }, execFile: noRun });
    say('Warm holds.');
    const warmRows = await holds(warm, wavs, o.runs);
    let coldRows = [];
    if (o.cold) {
      const cmd = [o.python, '-m', 'localflow.transcribe_file', '{wav}'];
      const base = configLib.validate({}).config;
      const cold = await benchServer(dir, 'coldbench', { config: { ...base, voice: { ...base.voice, transcribe: { cmd, cwd: o.localflow, tidy: false } } }, env: {}, execFile: coldExec(path.join(dir, 'appdata')) });
      say('Cold holds.');
      coldRows = await holds(cold, wavs, o.cold);
      const same = coldRows.every((r, i) => r.text === warmRows[i].text);
      return { warm: summary(warmRows), cold: summary(coldRows), sameWords: same };
    }
    return { warm: summary(warmRows), cold: null, sameWords: null };
  } finally {
    door.stdin.end();
    setTimeout(() => { try { door.kill(); } catch { /* gone */ } }, 3000).unref();
  }
}

async function main() {
  let o;
  try { o = parseArgs(process.argv); } catch (e) { say(e.message); app.exit(CANNOT_RUN); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-hold-bench-'));
  const exit = code => { removeLater(dir); app.exit(code); };   // the helper waits a minute at most, so it starts at the end
  app.setPath('userData', path.join(dir, 'profile'));
  app.commandLine.appendSwitch('mute-audio');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.on('window-all-closed', () => {});
  await app.whenReady();
  lockDown();
  try {
    const result = await bench(o, dir);
    const line = JSON.stringify(result);
    fs.writeSync(1, line + '\n');
    if (o.out) fs.writeFileSync(o.out, line + '\n');
    const ok = result.warm.withWords === result.warm.runs && result.warm.medianMs < TARGET_MS;
    exit(ok ? 0 : TOO_SLOW);
  } catch (e) {
    say(`The hold bench could not run (${String(e && e.message || e).split(/\r?\n/)[0]}).`);
    exit(CANNOT_RUN);
  }
}

main();
