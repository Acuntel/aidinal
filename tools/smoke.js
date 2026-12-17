#!/usr/bin/env node
'use strict';
// Starts the hidden self-check. It makes temp folders for everything the app would touch (userData, board, hub, voice
// file, LocalFlow's serve file, work folder, Claude Code's config and temp folders), points the app at the fake Claude Code, or with --real at
// the claude.exe found on this computer with no prompt, runs Electron hidden, and prints what the check found.
// Flags: --real, --no-prompt, --only <step prefixes, comma separated>, --out <folder for smoke.json and pictures>.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { summary, passed } = require('../smoke');

const ROOT = path.join(__dirname, '..');
const FAKE = path.join(__dirname, 'fake-claude.js');
const RUN_TIMEOUT_MS = 15 * 60 * 1000;
const KILL_WAIT_MS = 5000;
const LOG_KEEP_CHARS = 4000;
const LOG_TAIL_LINES = 5;
// Made-up free memory for the app and the memory step (lib/hook-ram.js reads it only with AIDINAL_SMOKE=1, inside the
// temp folder): plenty, so a computer low on memory never holds the main orb's start or a tell during the check.
const FAKE_MEMORY = Object.freeze({ freeMb: 24 * 1024, totalMb: 32 * 1024 });
// Inherited settings that would point the app at real state, at a key that can spend money, or make Electron act as
// plain Node. Git Bash's path stays, since Claude Code on Windows needs it.
const DROP = /^(ELECTRON_RUN_AS_NODE|CLAUDECODE|CLAUDE_CODE_\w*|CLAUDE_CONFIG_DIR|ANTHROPIC_\w*|AIDINAL_\w*|TEMP|TMP)$/i;
const KEEP = /^CLAUDE_CODE_GIT_BASH_PATH$/i;

const envGet = (env, name) => env[Object.keys(env).find(k => k.toUpperCase() === name) || name];

function parseArgs(argv) {
  const opts = { real: false, noPrompt: false, only: '', out: '' };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--real') opts.real = true;
    else if (flag === '--no-prompt') opts.noPrompt = true;
    else if (flag === '--only' || flag === '--out') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return { error: `error: option '${flag} <value>' argument missing` };
      opts[flag.slice(2)] = value;
      i += 1;
    } else return { error: `error: unknown option '${flag}'` };
  }
  return { opts };
}

/** The claude.exe on PATH, else the one in the usual install folder of the profile in env, else ''. */
function findClaude(env) {
  const names = process.platform === 'win32' ? ['claude.exe'] : ['claude', 'claude.exe'];
  const dirs = String(envGet(env, 'PATH') || '').split(path.delimiter).filter(Boolean);
  const home = envGet(env, 'USERPROFILE') || envGet(env, 'HOME');
  const candidates = [...dirs, ...(home ? [path.join(home, '.local', 'bin')] : [])].flatMap(d => names.map(n => path.join(d, n)));
  return candidates.find(f => fs.existsSync(f)) || '';
}

/** Makes the temp folders and the environment Electron runs with. */
function plan(opts, env, claude) {
  const out = opts.out ? path.resolve(opts.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-out-'));
  fs.mkdirSync(out, { recursive: true });
  // An old result in a reused folder must never stand in for this run's.
  ['smoke.json', 'smoke.txt'].forEach(name => fs.rmSync(path.join(out, name), { force: true }));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-run-'));
  const at = name => path.join(root, name);
  const dirs = { userData: at('userData'), work: at('work'), config: at('claude-config'), claudeTmp: at('claude-tmp'), tmp: at('tmp') };
  Object.values(dirs).forEach(d => fs.mkdirSync(d, { recursive: true }));
  fs.writeFileSync(path.join(dirs.userData, 'config.json'), JSON.stringify({ v: 1, workdir: dirs.work }));
  const fakeMemory = path.join(dirs.tmp, 'fake-memory.json');
  fs.writeFileSync(fakeMemory, JSON.stringify(FAKE_MEMORY));
  const base = Object.fromEntries(Object.entries(env).filter(([key]) => KEEP.test(key) || !DROP.test(key)));
  const smoke = {
    AIDINAL_SMOKE: '1', AIDINAL_SMOKE_DIR: out, AIDINAL_USERDATA: dirs.userData, AIDINAL_BOARD_FILE: at('board.json'), AIDINAL_HUB_KEEP: at('hub.json'),
    AIDINAL_VOICE_FILE: at('voice.json'), AIDINAL_SMOKE_CLAUDE_CONFIG: dirs.config, CLAUDE_CONFIG_DIR: dirs.config, CLAUDE_CODE_TMPDIR: dirs.claudeTmp,
    TEMP: dirs.tmp, TMP: dirs.tmp, AIDINAL_CLAUDE: claude, AIDINAL_FAKE_MEMORY: fakeMemory,
    // The running LocalFlow's warm door is real state too: the check's status poll reads this file instead, which never exists.
    LOCALFLOW_SERVE_FILE: at('serve.json'),
  };
  const choices = { ...(opts.only ? { AIDINAL_SMOKE_ONLY: opts.only } : {}), ...(opts.noPrompt || opts.real ? { AIDINAL_SMOKE_NO_PROMPT: '1' } : {}), ...(opts.real ? { AIDINAL_SMOKE_REAL: '1' } : {}) };
  return { root, out, env: { ...base, ...smoke, ...choices } };
}

/** Stops the Electron this script started and every process under it, and nothing else. */
function killTree(child) {
  if (process.platform !== 'win32') { child.kill('SIGKILL'); return; }
  const root = envGet(process.env, 'SYSTEMROOT');
  const taskkill = root ? path.join(root, 'System32', 'taskkill.exe') : 'taskkill';
  spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
}

/** Starts Electron hidden on the app and resolves when it exits, fails to start, or runs out of time. */
function launch(d, p) {
  return new Promise(resolve => {
    let child = null, log = '', timedOut = false, finished = false;
    const timers = [];
    const done = r => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      resolve({ log, ...r, ...(timedOut ? { timedOut } : {}) });
    };
    try {
      child = d.spawn(d.electronPath(), [ROOT], { cwd: ROOT, env: p.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      done({ error: e.message });
      return;
    }
    const keep = s => { log = (log + s).slice(-LOG_KEEP_CHARS); };
    if (child.stdout) child.stdout.on('data', keep);
    if (child.stderr) child.stderr.on('data', keep);
    // On a hang, stop the tree and wait a little for it to go, so the temp folders are free to remove.
    timers.push(setTimeout(() => {
      timedOut = true;
      d.kill(child);
      if (!finished) timers.push(setTimeout(() => done({}), d.killWaitMs));
    }, d.timeoutMs));
    child.on('error', e => done({ error: e.message }));
    child.on('exit', code => done({ code }));
  });
}

/** The run's smoke.json when it is there and has the expected shape, else null. */
function readResult(out) {
  let r = null;
  try { r = JSON.parse(fs.readFileSync(path.join(out, 'smoke.json'), 'utf8')); } catch { return null; }
  const shaped = r && typeof r === 'object' && Array.isArray(r.steps) && Array.isArray(r.shown) && Array.isArray(r.strayWindows) && typeof r.visibleAtEnd === 'number';
  return shaped ? r : null;
}
const logTail = log => String(log || '').trim().split('\n').slice(-LOG_TAIL_LINES).filter(Boolean);
function failure(exit, opts, timeoutMs) {
  const why = exit.error ? `Electron could not start: ${exit.error}.` : exit.timedOut ? `Electron did not finish in ${timeoutMs} ms and was stopped.`
    : `Electron exited with code ${exit.code} without a readable smoke.json.`;
  return { ok: false, real: opts.real, steps: [{ name: 'electron', ok: false, ms: 0, notes: [why, ...logTail(exit.log)] }], shown: [], strayWindows: [], visibleAtEnd: 0, bench: {} };
}
/** This run's result: its smoke.json, failed by an electron step when Electron did not then exit with code 0; else a failure. */
function resultOf(exit, out, opts, timeoutMs) {
  const found = !exit.timedOut && !exit.error ? readResult(out) : null;
  if (!found) return failure(exit, opts, timeoutMs);
  if (exit.code === 0) return found;
  const how = exit.code === null || exit.code === undefined ? 'without an exit code' : `with code ${exit.code}`;
  const crashed = { name: 'electron', ok: false, ms: 0, notes: [`Electron exited ${how} after it wrote smoke.json.`, ...logTail(exit.log)] };
  return { ...found, ok: false, steps: [...found.steps, crashed] };
}

/**
 * Runs the self-check. deps can replace spawn, env, stdout, stderr, electronPath, findClaude, kill, timeoutMs and killWaitMs.
 * @returns {Promise<number>} 0 when the check passed, 1 otherwise
 */
async function main(argv, deps = {}) {
  const d = { spawn, env: process.env, stdout: process.stdout, stderr: process.stderr, electronPath: () => require('electron'), findClaude, kill: killTree, timeoutMs: RUN_TIMEOUT_MS, killWaitMs: KILL_WAIT_MS, ...deps };
  const parsed = parseArgs(argv);
  if (parsed.error) { d.stderr.write(parsed.error + '\n'); return 1; }
  const opts = parsed.opts;
  const claude = opts.real ? d.findClaude(d.env) : FAKE;
  if (!claude) { d.stderr.write('Claude Code was not found on this computer, so the check with --real cannot run. Run it without --real to use the fake.\n'); return 1; }
  let p = null;
  try { p = plan(opts, d.env, claude); } catch (e) { d.stderr.write(`The temp folders for the check could not be made: ${e.message}.
`); return 1; }
  try {
    const exit = await launch(d, p);
    const result = resultOf(exit, p.out, opts, d.timeoutMs);
    if (exit.error) d.stderr.write(result.steps[0].notes[0] + '\n');
    fs.writeFileSync(path.join(p.out, 'smoke.json'), JSON.stringify(result, null, 2));
    fs.writeFileSync(path.join(p.out, 'smoke.txt'), summary(result));
    d.stdout.write(summary(result) + `The results are in ${p.out}.\n`);
    return result.ok === true && passed(result) ? 0 : 1;
  } finally {
    try { fs.rmSync(p.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { d.stderr.write(`The temp folder ${p.root} could not be removed: ${e.message}.\n`); }
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { process.stderr.write(`The self-check could not run: ${e.message}
`); process.exitCode = 1; });
}

module.exports = { main, parseArgs, findClaude, plan };
