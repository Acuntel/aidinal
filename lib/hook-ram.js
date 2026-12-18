'use strict';
// The memory gate (CTX decisions 7 to 10, WS decision 13): new agents, builds and orbs wait while starting one would
// leave too little of this computer's available physical memory free, so agents never run it out of memory. Two lines:
// a build (or test run) goes while "keep free" stays free, or alone while half of it stays free when no other build
// started in the last 90 s or waits ahead of it; a new agent or orb goes while half of "keep free" stays free. Free
// memory is os.freemem() (Windows' Available, the same on x64 and Arm), less every reservation younger than 90 s, since
// a start takes a while to show in measured memory. Shared files under <data>/memory/: tickets/<id>.json {v, kind, mb, orb, at}
// (one reservation per start) and waiting/<id>.json {v, kind, orb, since, beat} (a step that waits, oldest first; a
// heartbeat older than 10 s is ignored), both written under lock/ (a mkdir lock, stale after 5 s), and override.json
// {v, until} (everything runs until then). hook.js precheck runs gate() in step: a light command costs a regex and no
// file read; a heavy one reads config.json and takes its reservation. A gate that fails lets the step run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const checks = require('./hook-checks.js');
const { envGet } = require('./paths.js');

const MB = 1024 * 1024;
const GB_MB = 1024;
const KEEP_STEP_MB = 512;           // the default keep line is rounded to half a gigabyte
const KEEP_SHARE = 8;               // an eighth of the memory
const KEEP_MIN_MB = 1536;
const KEEP_MAX_MB = 6144;
const RELEASE_MIN_MB = 512;
const RELEASE_SHARE = 0.1;
const MINUTE_MS = 60 * 1000;
const RESERVE_MS = 90 * 1000;        // a reservation counts until the start shows in measured memory
const BEAT_STALE_MS = 10 * 1000;     // a waiter that has not beaten for this long holds nobody back
const WAITER_GONE_MS = 60 * 1000;    // and its file goes after this long
const LOCK_STALE_MS = 5 * 1000;
const LOCK_WAIT_MS = 150;            // the app's own call: past this it goes on without the lock, so no window stalls
const HOOK_LOCK_WAIT_MS = 1000;      // a hook process may wait longer for it
const LOCK_PAUSE_MS = 5;
const LOOK_MISSES = 3;               // a waiting step that fails this many looks in a row runs
const POLL_MS = 1000;
const FAKE_LOOK_MS = 100;            // one reading of the made-up memory serves one look
const GATE_MAX_S = 30 * 60;
const GATE_SLACK_S = 60;             // Claude Code's own hook timeout sits this far past the gate's longest wait
const SEGMENTS_MAX = 400;
const SEGMENT_CHARS = 4096;          // a pattern sees at most this much of one command
const ORB_MAX = 128;
const WRAP_ROUNDS = 6;
const RENAME_TRIES = 4;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const KINDS = Object.freeze(['agent', 'build', 'orb']);
const AGENT_TOOLS = Object.freeze(['Agent', 'Task', 'Workflow']);
const SHELL_TOOLS = Object.freeze(['Bash', 'PowerShell']);
const BUSY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

const LIMITS = Object.freeze({ keepFreeGb: [1, 32], maxWaitMin: [1, 30], costMb: [64, 32768], heavy: 50, pattern: 200 });
// The heavy commands, each matched case aside against every command in the line once env words and wrappers (bash -c,
// cmd /c, powershell -c, wsl --) are taken off: npm, pnpm, yarn or bun running a build step; npx with a build tool;
// node --test; a build tool itself; docker unless it stops, removes or lists; python -m pytest.
const DEFAULT_HEAVY = Object.freeze([
  String.raw`^(?:\S*[\\/])?(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe|\.ps1)?\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*(?:run(?:-script)?\s+)?(?:test|build|dev|start|ci|install|e2e|lint|typecheck)\b`,
  String.raw`^(?:\S*[\\/])?npx(?:\.cmd|\.exe|\.ps1)?\s+(?:-\S+\s+)*(?:playwright|vitest|jest|tsc|electron|vite|webpack|next|turbo|eslint)\b`,
  String.raw`^(?:\S*[\\/])?node(?:\.exe)?\s+(?:-\S+\s+)*--test(?=\s|$)`,
  String.raw`^(?:\S*[\\/])?(?:playwright|vitest|jest|tsc|electron|webpack|cargo|gradlew?|mvnw?|dotnet|msbuild|pytest)(?:\.cmd|\.exe|\.bat|\.ps1)?(?=\s|$)`,
  String.raw`^(?:\S*[\\/])?docker(?:-compose)?(?:\.exe)?\s+(?!(?:compose\s+)?(?:stop|kill|rm|rmi|down|ps|logs|images|system|pause|version|info)\b)\w`,
  String.raw`^(?:\S*[\\/])?(?:python[0-9.]*|py)(?:\.exe)?\s+(?:-\S+\s+)*-m\s+pytest\b`,
]);
const MEMORY_DEFAULTS = Object.freeze({ hold: true, keepFreeGb: 0, maxWaitMin: 10, agentMb: 512, buildMb: 1536, orbMb: 819, heavy: DEFAULT_HEAVY });

const SEPARATOR = /&&|\|\||\$\(|[;|&`{}\r\n]/;
const LEAD = /^(?:[\s()@$!]+|\.\s+)/;
const WRAPPERS = Object.freeze([
  /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+/,
  /^(?:do|then|else|elif|if|while|until|sudo|time|nohup|exec|command|env|call)\s+/i,
  /^nice(?:\s+-n\s*-?\d+)?\s+/i,
  /^timeout\s+(?:-\S+\s+)*\d+[smhd]?\s+/i,
  /^xargs(?:\s+-\S+)*\s+/i,
  /^(?:\S*[\\/])?(?:npx(?:\.cmd)?\s+)?cross-env(?:\.cmd)?\s+/i,
  /^start(?:\s+\/\w+)*\s+/i,
  /^(?:\S*[\\/])?(?:ba|z|da)?sh(?:\.exe)?\s+(?:-\w+\s+)*-\w*c\s+["']?/i,
  /^(?:\S*[\\/])?cmd(?:\.exe)?\s+(?:\/\w+\s+)*\/[ck]\s+["']?/i,
  /^(?:\S*[\\/])?(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-c(?:ommand)?\s+["']?/i,
  /^(?:\S*[\\/])?wsl(?:\.exe)?(?:\s+(?:-[du]|--distribution|--user|--cd)\s+\S+)*\s+(?:(?:--exec|-e|--)\s+)?["']?/i,
]);

const QUOTE_OPEN = /(?:^|\s)["']/g;
const FLAG_LOOK = 24;                // how far before a quote a message flag is looked for
const QUOTES_MAX = 32;               // quotes looked at in one command, whatever they hold
const CLOSING_QUOTES = /["']+$/;     // what a wrapper's opening quote left at the end (bash -c "node --test")
const PRINTS = /^(?:echo|printf|Write-\w+|Out-\w+|grep|egrep|fgrep|rg|ag|ack|findstr|Select-String|sls)(?:\.exe)?(?=\s|$)/i;
const MESSAGE_FLAG = /(?:^|\s)(?:--message|--title|--body|--subject|--grep|--pattern|-e|-Pattern|-Message)(?:\s*=)?\s*$/i;
const VCS = /^(?:git|hg|svn|jj|gh)(?:\.exe)?\s/i;            // where -m (and -am) gives a message
const VCS_MESSAGE = /(?:^|\s)-[A-Za-z]*m\s*$/;

const RUN = Object.freeze({ run: true });

// ---------- small helpers ----------
const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objOf = v => (isObj(v) ? v : {});
const idOf = v => (ID.test(str(v)) ? v : '');
const sum = xs => xs.reduce((a, b) => a + b, 0);
const intIn = (v, [min, max], fallback) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback);
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const newId = () => 'h' + crypto.randomBytes(8).toString('hex');
const codeOf = e => str(e && e.code) || 'no reading';

function compile(pattern) {
  if (pattern instanceof RegExp) return pattern;
  if (typeof pattern !== 'string' || !pattern || pattern.length > LIMITS.pattern) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

// A list of patterns as config.json may hold it, compiled; null when the list or any pattern in it is not valid.
function compileList(list) {
  if (!Array.isArray(list) || list.length > LIMITS.heavy) return null;
  const out = list.map(compile);
  return out.includes(null) ? null : out;
}
const DEFAULT_HEAVY_RX = Object.freeze(compileList(DEFAULT_HEAVY));

// ---------- the settings ----------
/**
 * The keep line for this computer's size: an eighth of its memory, rounded to half a gigabyte, from 1.5 to 6 GB.
 * @param {number} totalMb
 * @returns {number}
 */
function defaultKeepMb(totalMb) {
  const eighth = Number.isFinite(totalMb) && totalMb > 0 ? totalMb / KEEP_SHARE : 0;
  return Math.min(KEEP_MAX_MB, Math.max(KEEP_MIN_MB, Math.round(eighth / KEEP_STEP_MB) * KEEP_STEP_MB));
}

function keepFreeMbOf(keepFreeGb, totalMb) {
  const [min, max] = LIMITS.keepFreeGb;
  const given = typeof keepFreeGb === 'number' && Number.isFinite(keepFreeGb) && keepFreeGb >= min && keepFreeGb <= max;
  return given ? Math.round(keepFreeGb * GB_MB) : defaultKeepMb(totalMb);
}

/**
 * The gate's settings from config.json's memory group (raw from disk is fine: each value that is not valid gives its
 * default) and this computer's total memory.
 * @param {object|null} config
 * @param {number} totalMb
 * @returns {{hold: boolean, keepFreeMb: number, releaseMb: number, maxWaitMs: number, agentMb: number, buildMb: number, orbMb: number, heavy: RegExp[]}}
 */
function settingsOf(config, totalMb) {
  const mem = objOf(objOf(config).memory);
  const keepFreeMb = keepFreeMbOf(mem.keepFreeGb, totalMb);
  return Object.freeze({
    hold: mem.hold !== false,
    keepFreeMb,
    releaseMb: keepFreeMb + Math.max(RELEASE_MIN_MB, Math.round(keepFreeMb * RELEASE_SHARE)),
    maxWaitMs: intIn(mem.maxWaitMin, LIMITS.maxWaitMin, MEMORY_DEFAULTS.maxWaitMin) * MINUTE_MS,
    agentMb: intIn(mem.agentMb, LIMITS.costMb, MEMORY_DEFAULTS.agentMb),
    buildMb: intIn(mem.buildMb, LIMITS.costMb, MEMORY_DEFAULTS.buildMb),
    orbMb: intIn(mem.orbMb, LIMITS.costMb, MEMORY_DEFAULTS.orbMb),
    heavy: Object.freeze(compileList(mem.heavy) || DEFAULT_HEAVY_RX),
  });
}

const costOf = (kind, settings) => ({ agent: settings.agentMb, build: settings.buildMb, orb: settings.orbMb })[kind];
const isBuild = x => x.kind === 'build';
const costsOf = (list, settings) => sum(list.map(x => costOf(x.kind, settings)));

/**
 * Half the keep line, in whole megabytes: what a new agent or orb, or a build going alone, leaves free at least.
 * @param {number} keepFreeMb
 * @returns {number}
 */
const halfLine = keepFreeMb => Math.floor(keepFreeMb / 2);

// The line a start of this kind is held against when nothing else decides it: the keep line for a build, half for the rest.
const lineOf = (kind, settings) => (kind === 'build' ? settings.keepFreeMb : halfLine(settings.keepFreeMb));

// ---------- which steps wait ----------
// One command with what only starts it taken off: leading brackets, env words, and wrappers such as bash -c.
function bare(segment) {
  let s = segment;
  for (let i = 0; i < WRAP_ROUNDS; i++) {
    const next = WRAPPERS.reduce((t, rx) => t.replace(rx, ''), s.replace(LEAD, ''));
    if (next === s) break;
    s = next;
  }
  return s.trim().replace(CLOSING_QUOTES, '');
}

// The commands a wrapper the list does not know runs from quotes (rw "npm test", ssh box 'npm ci'): the text after each
// opening quote, read as a command too. Not a line that only prints or searches (echo "npm test", rg "npm run build"),
// and not a quote given to a message or pattern flag (git commit -m "fix npm test", --title, --grep, -e).
function isMessage(before, vcs) {
  return MESSAGE_FLAG.test(before) || (vcs && VCS_MESSAGE.test(before));
}

function quotedIn(command) {
  if (PRINTS.test(command)) return [];
  const vcs = VCS.test(command);
  const out = [];
  let seen = 0;
  for (const m of command.matchAll(QUOTE_OPEN)) {
    if (seen++ >= QUOTES_MAX) break;
    const at = m.index + m[0].length;
    if (at <= 1 || isMessage(command.slice(Math.max(0, at - 1 - FLAG_LOOK), at - 1), vcs)) continue;
    const rest = command.slice(at);
    const end = rest.indexOf(m[0].trim());
    const inner = bare(end < 0 ? rest : rest.slice(0, end));
    if (inner) out.push(inner);
  }
  return out;
}

/**
 * Every command in a shell line, split at && || ; | & and line ends, each without its env words and wrappers, then the
 * commands quoted inside each one (see quotedIn).
 * @param {string} line
 * @returns {string[]}
 */
function commandsIn(line) {
  return str(line).split(SEPARATOR).slice(0, SEGMENTS_MAX).map(s => bare(s.slice(0, SEGMENT_CHARS))).filter(Boolean)
    .flatMap(c => [c, ...quotedIn(c)]);
}

/**
 * What a tool call costs to start: 'agent' (Agent, Task or Workflow), 'build' (a workspace's listed check, or a command
 * a heavy pattern matches) or 'light' (everything else, which never waits).
 * @param {object} input the hook input
 * @param {object} env
 * @param {{heavy?: Array<RegExp|string>}} settings
 * @returns {'agent'|'build'|'light'}
 */
function classify(input, env, settings) {
  const tool = str(objOf(input).tool_name);
  if (AGENT_TOOLS.includes(tool)) return 'agent';
  if (!SHELL_TOOLS.includes(tool)) return 'light';
  const line = str(objOf(input.tool_input).command);
  if (!line.trim()) return 'light';
  const heavy = (Array.isArray(objOf(settings).heavy) ? settings.heavy : []).map(compile).filter(Boolean);
  const hasChecks = Boolean(str(envGet(env, 'AIDINAL_CHECKS')).trim());
  const listed = command => hasChecks && Boolean(checks.checkFor({ tool_name: tool, tool_input: { command } }, env));
  if (listed(line)) return 'build';
  return commandsIn(line).some(c => listed(c) || heavy.some(rx => rx.test(c))) ? 'build' : 'light';
}

// ---------- memory, files and the lock ----------
/**
 * Where free memory is read: os, or with AIDINAL_SMOKE=1 the made-up {freeMb, totalMb} in the file AIDINAL_FAKE_MEMORY
 * names inside the temp folder, read at each look (multi-process tests only; the last good reading stands in for a
 * half-written file).
 * @param {object} env
 * @returns {{freemem: () => number, totalmem: () => number}}
 */
function memorySource(env) {
  const file = str(envGet(env, 'AIDINAL_FAKE_MEMORY'));
  const temp = path.resolve(os.tmpdir()).toLowerCase() + path.sep;
  const usable = file && path.isAbsolute(file) && path.resolve(file).toLowerCase().startsWith(temp);
  if (envGet(env, 'AIDINAL_SMOKE') !== '1' || !usable) return os;
  let last = null;
  let lookedAt = -Infinity;
  const look = () => {
    if (Date.now() - lookedAt < FAKE_LOOK_MS) return last;
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Number.isFinite(v.freeMb) && Number.isFinite(v.totalMb)) { last = v; lookedAt = Date.now(); }
    } catch { /* a file being replaced: the last reading stands */ }
    return last;
  };
  return { freemem: () => (look() ? last.freeMb * MB : os.freemem()), totalmem: () => (look() ? last.totalMb * MB : os.totalmem()) };
}

// now dates the shared files; clock measures a wait, and never steps back with the computer's clock.
function depsOf(deps = {}) {
  const given = typeof deps.now === 'function';
  return {
    osx: deps.osx || os,
    fsx: deps.fsx || fs,
    now: given ? deps.now : Date.now,
    clock: typeof deps.clock === 'function' ? deps.clock : given ? deps.now : () => performance.now(),
    sleep: typeof deps.sleep === 'function' ? deps.sleep : ms => new Promise(resolve => setTimeout(resolve, ms)),
    lockWaitMs: Number.isFinite(deps.lockWaitMs) ? deps.lockWaitMs : LOCK_WAIT_MS,
    settings: deps.settings,
  };
}

function megabytes(bytes) {
  const mb = Math.floor(Number(bytes) / MB);
  if (!Number.isFinite(mb) || mb < 0) throw Object.assign(new Error('Free memory could not be read.'), { code: 'no reading' });
  return mb;
}

const memoryDir = dataDir => path.join(dataDir, 'memory');
const ticketFile = (dir, id) => path.join(dir, 'tickets', `${id}.json`);
const waitFile = (dir, id) => path.join(dir, 'waiting', `${id}.json`);
const overrideFile = dataDir => path.join(memoryDir(dataDir), 'override.json');

function readJson(file, fsx) {
  try {
    return JSON.parse(fsx.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function renameWithRetry(from, to, fsx) {
  for (let i = 1; ; i++) {
    try {
      fsx.renameSync(from, to);
      return;
    } catch (e) {
      if (i >= RENAME_TRIES || !BUSY_CODES.has(e.code)) throw e;
      pause(LOCK_PAUSE_MS * i);
    }
  }
}

// Writes once, making the folder when it is not there yet (the folders are made once, not checked at every write).
function writeMakingFolder(file, write, fsx) {
  try {
    write();
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    fsx.mkdirSync(path.dirname(file), { recursive: true });
    write();
  }
}

// Whole or not at all: a temp file beside the target, then a rename over it. For files read without the lock.
function writeJson(file, value, fsx) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    writeMakingFolder(tmp, () => fsx.writeFileSync(tmp, JSON.stringify(value) + '\n'), fsx);
    renameWithRetry(tmp, file, fsx);
  } catch (e) {
    try { fsx.unlinkSync(tmp); } catch { /* never made */ }
    throw e;
  }
}

// A reservation is written and read only under the lock, so one plain write is whole to every reader.
function writeUnderLock(file, value, fsx) {
  writeMakingFolder(file, () => fsx.writeFileSync(file, JSON.stringify(value) + '\n'), fsx);
}

function removeQuietly(file, fsx) {
  try { fsx.rmSync(file, { force: true }); } catch { /* gone already, or held: it goes stale */ }
}

// Every whole <id>.json in a folder, as [id, value]; a folder that is not there has none.
function jsonFiles(dir, fsx) {
  let names;
  try {
    names = fsx.readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return names.filter(n => n.endsWith('.json')).map(n => [n.slice(0, -'.json'.length), path.join(dir, n)])
    .filter(([id]) => ID.test(id)).map(([id, file]) => [id, file, readJson(file, fsx)]);
}

function lockIsStale(lockDir, fsx) {
  try {
    return Date.now() - fsx.statSync(lockDir).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

// A stale lock is moved aside first, which only one process can do, and removed only when the moved folder is still
// stale; a fresh lock moved aside by a process that looked too early is given back.
function breakStaleLock(lockDir, fsx) {
  const aside = `${lockDir}.stale.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    fsx.renameSync(lockDir, aside);
  } catch {
    return;
  }
  if (!lockIsStale(aside, fsx)) {
    try { fsx.renameSync(aside, lockDir); return; } catch { /* a new lock is there: this one's holder finds it gone */ }
  }
  try { fsx.rmdirSync(aside); } catch { /* left aside, it holds nobody */ }
}

// The lock is a folder: whoever makes it holds it. A lock older than 5 s was left by a stopped process and is taken;
// one held past lockWaitMs is gone around, so a slow holder slows nobody for long. A folder Windows holds for a moment
// (EPERM, EACCES, EBUSY while another process removes it) is tried again. Gives the function that frees it.
function takeLock(dir, d) {
  const lockDir = path.join(dir, 'lock');
  const free = () => { try { d.fsx.rmdirSync(lockDir); } catch { /* another process took it over, or it goes stale */ } };
  const end = Date.now() + d.lockWaitMs;
  for (;;) {
    try {
      d.fsx.mkdirSync(lockDir);
      return free;
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'EEXIST' && !BUSY_CODES.has(e.code)) throw e;
      if (Date.now() >= end) {
        if (BUSY_CODES.has(e.code)) throw e;
        return () => {};
      }
      if (e.code === 'ENOENT') d.fsx.mkdirSync(dir, { recursive: true });
      else if (e.code === 'EEXIST' && lockIsStale(lockDir, d.fsx)) breakStaleLock(lockDir, d.fsx);
      else pause(LOCK_PAUSE_MS);
    }
  }
}

// ---------- reservations, waiters and the override ----------
const isTicket = t => isObj(t) && t.v === 1 && KINDS.includes(t.kind) && Number.isFinite(t.mb) && t.mb > 0 && t.mb <= LIMITS.costMb[1]
  && Number.isFinite(t.at);
const isWaiter = w => isObj(w) && w.v === 1 && KINDS.includes(w.kind) && typeof w.orb === 'string' && Number.isFinite(w.since) && Number.isFinite(w.beat);

// The reservations younger than 90 s; older or broken ones are removed.
function freshTickets(dir, now, fsx) {
  return jsonFiles(path.join(dir, 'tickets'), fsx).filter(([, file, t]) => {
    const fresh = isTicket(t) && Math.abs(now - t.at) < RESERVE_MS;
    if (!fresh) removeQuietly(file, fsx);
    return fresh;
  }).map(([, , t]) => t);
}

// A heartbeat is live within 10 s either way (another process's clock may run a little ahead); one further in the
// future was never a real beat (security review S5).
const liveBeat = (w, now) => Math.abs(now - w.beat) <= BEAT_STALE_MS;

// The live waiters before this request (older, or as old with a smaller id); files a minute past their beat go, and so
// does a file whose beat is in the future past the stale line, which would otherwise hold every start back for ever.
function waitersAhead(dir, r, fsx) {
  return jsonFiles(path.join(dir, 'waiting'), fsx).filter(([id, file, w]) => {
    if (!isWaiter(w) || r.now - w.beat > WAITER_GONE_MS || w.beat - r.now > BEAT_STALE_MS) { removeQuietly(file, fsx); return false; }
    const before = w.since < r.since || (w.since === r.since && id < r.id);
    return id !== r.id && liveBeat(w, r.now) && before;
  }).map(([, , w]) => w);
}

/**
 * When the override ends (ms), or 0 when there is none.
 * @param {string} dataDir
 * @param {object} [deps]
 * @returns {number}
 */
function overrideUntil(dataDir, deps = {}) {
  const o = readJson(overrideFile(dataDir), depsOf(deps).fsx);
  return isObj(o) && o.v === 1 && Number.isFinite(o.until) && o.until > 0 ? o.until : 0;
}

/**
 * Lets every start run until a time (Let them run now writes five minutes from now).
 * @param {string} dataDir
 * @param {number} until ms
 * @param {object} [deps]
 * @returns {number} until
 */
function setOverride(dataDir, until, deps = {}) {
  if (!Number.isFinite(until) || until < 0) throw new Error('The override needs a time in milliseconds.');
  writeJson(overrideFile(dataDir), { v: 1, until }, depsOf(deps).fsx);
  return until;
}

/**
 * The live waiters, oldest first.
 * @param {string} dataDir
 * @param {number} now
 * @param {object} [deps]
 * @returns {Array<{id: string, kind: string, orb: string, since: number}>}
 */
function waiting(dataDir, now, deps = {}) {
  const fsx = depsOf(deps).fsx;
  return jsonFiles(path.join(memoryDir(dataDir), 'waiting'), fsx)
    .filter(([, , w]) => isWaiter(w) && liveBeat(w, now))
    .map(([id, , w]) => ({ id, kind: w.kind, orb: w.orb.slice(0, ORB_MAX), since: w.since }))
    .sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1));
}

function requestOf(req, d, settings) {
  const r = objOf(req);
  if (!KINDS.includes(r.kind)) throw new Error('The memory gate needs a kind: agent, build or orb.');
  const now = Number.isFinite(r.now) ? r.now : d.now();
  const id = idOf(r.id);
  const mb = Number.isFinite(r.mb) && r.mb > 0 ? Math.min(Math.ceil(r.mb), LIMITS.costMb[1]) : costOf(r.kind, settings);
  const since = Number.isFinite(r.since) ? r.since : now;
  // A first look (since is now) has no waiter file to remove when it fits.
  return { kind: r.kind, mb, orb: str(r.orb).slice(0, ORB_MAX), now, waiter: Boolean(id), queued: since < now, id: id || newId(), since };
}

// Whether a start fits (WS decision 13), from free memory, the fresh reservations and the live waiters ahead of it. An
// agent or an orb counts only the agents and orbs ahead (a waiting build has its own line) and keeps half the keep line
// free. A build counts everyone ahead and keeps the whole keep line free; failing that it may go alone, when no build
// reservation is fresh and no build waits ahead, while the agents and orbs ahead and it leave half the keep line free.
function fits(r, room, settings) {
  const half = halfLine(settings.keepFreeMb);
  const lightAhead = room.ahead.filter(w => !isBuild(w));
  const leftBeside = room.freeMb - room.reservedMb - costsOf(lightAhead, settings) - r.mb;
  if (r.kind !== 'build') return { ok: leftBeside >= half, lineMb: half };
  if (room.freeMb - room.reservedMb - costsOf(room.ahead, settings) - r.mb >= settings.keepFreeMb) return { ok: true, lineMb: settings.keepFreeMb };
  const heavyRuns = room.tickets.some(isBuild) || room.ahead.some(isBuild);
  return !heavyRuns && leftBeside >= half ? { ok: true, lineMb: half, alone: true } : { ok: false, lineMb: settings.keepFreeMb };
}

function decide(dataDir, r, settings, base, d) {
  const dir = memoryDir(dataDir);
  const tickets = freshTickets(dir, r.now, d.fsx);
  const reservedMb = sum(tickets.map(t => t.mb));
  const fit = fits(r, { freeMb: base.freeMb, reservedMb, tickets, ahead: waitersAhead(dir, r, d.fsx) }, settings);
  const override = overrideUntil(dataDir, d) > r.now;
  const ok = override || fit.ok;
  if (ok) writeUnderLock(ticketFile(dir, r.id), { v: 1, kind: r.kind, mb: r.mb, orb: r.orb, at: r.now }, d.fsx);
  if (ok && r.waiter && r.queued) removeQuietly(waitFile(dir, r.id), d.fsx);
  if (!ok && r.waiter) writeJson(waitFile(dir, r.id), { v: 1, kind: r.kind, orb: r.orb, since: r.since, beat: r.now }, d.fsx);
  return { ok, freeMb: base.freeMb, reservedMb, keepFreeMb: settings.keepFreeMb, lineMb: fit.lineMb, ...(fit.alone ? { alone: true } : {}),
    ...(override ? { override: true } : {}) };
}

const readConfig = (dataDir, fsx) => readJson(path.join(dataDir, 'config.json'), fsx);

/**
 * One look: whether a start fits now (see fits: a build against the keep line or alone against half of it, an agent or
 * an orb against half). When it does, its reservation is written. A request with an id joins the queue: while it does
 * not fit, waiting/<id>.json holds its place (since stays its first look, beat is now), and older live waiters go first.
 * Without an id it never queues, and a newcomer still lets every live waiter go first. lineMb is the line it was held
 * against; alone is set when a build went alone.
 * @param {string} dataDir
 * @param {{kind: 'agent'|'build'|'orb', mb?: number, orb?: string, now?: number, id?: string, since?: number}} req
 * @param {{osx?: object, fsx?: object, now?: Function, sleep?: Function, lockWaitMs?: number, settings?: object}} [deps]
 * @returns {{ok: boolean, freeMb: number, reservedMb: number, keepFreeMb: number, lineMb: number, alone?: boolean, override?: boolean}}
 */
function admit(dataDir, req, deps = {}) {
  const d = depsOf(deps);
  const settings = d.settings || settingsOf(readConfig(dataDir, d.fsx), megabytes(d.osx.totalmem()));
  const r = requestOf(req, d, settings);
  const freeMb = megabytes(d.osx.freemem());
  if (!settings.hold) return { ok: true, freeMb, reservedMb: 0, keepFreeMb: settings.keepFreeMb, lineMb: lineOf(r.kind, settings) };
  const unlock = takeLock(memoryDir(dataDir), d);
  try {
    return decide(dataDir, r, settings, { freeMb }, d);
  } finally {
    unlock();
  }
}

// ---------- the sentences ----------
const gb = mb => String(Math.round((mb / GB_MB) * 10) / 10);
const says = Object.freeze({
  gb,
  // lineMb: the line the step was held against (the keep line for a build, half of it for an agent or an orb).
  refused: (waitedMs, freeMb, lineMb) => {
    const n = Math.max(1, Math.round(waitedMs / MINUTE_MS));
    return `Covort held this for ${n} ${n === 1 ? 'minute' : 'minutes'} because this computer has ${gb(freeMb)} GB of memory free and keeps ${gb(lineMb)} GB free, `
      + 'so it did not run. Wait a few minutes before you try again, and start fewer agents and builds at once.';
  },
  failed: e => `Covort could not check free memory (${codeOf(e)}), so this step ran without waiting.`,
  thisComputer: (totalMb, threads, keepMb) => `This computer has ${gb(totalMb)} GB of memory and ${threads} threads. `
    + `Covort keeps ${gb(keepMb)} GB free for builds and test runs and ${gb(halfLine(keepMb))} GB for new agents and orbs: below that they wait, `
    + 'and when nothing heavy runs, one build or test run may still go alone. Start agents a few at a time, and do not start several builds at once.',
});

// ---------- the gate in hook.js ----------
/**
 * The precheck's words after "precheck" for config.json: gate=<longest wait in s> when memory.hold is on, and
 * heavy=<base64url JSON> when memory.heavy is not the default list. None when hold is off.
 * @param {object} config
 * @returns {string[]}
 */
function gateArgs(config) {
  const s = settingsOf(config, 0);
  if (!s.hold) return [];
  const heavy = objOf(objOf(config).memory).heavy;
  const own = compileList(heavy) && JSON.stringify(heavy) !== JSON.stringify(DEFAULT_HEAVY);
  return [`gate=${s.maxWaitMs / 1000}`, ...(own ? [`heavy=${Buffer.from(JSON.stringify(heavy)).toString('base64url')}`] : [])];
}

/**
 * Claude Code's timeout for the precheck when it gates: the longest wait plus a minute, so the gate's own limit ends
 * the wait first.
 * @param {object} config
 * @returns {number} seconds
 */
const gateTimeoutS = config => settingsOf(config, 0).maxWaitMs / 1000 + GATE_SLACK_S;

function decodeHeavy(text) {
  try {
    return compileList(JSON.parse(Buffer.from(text, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
}

/**
 * The precheck's gate words read back: waitS 0 means no gate.
 * @param {string[]} args
 * @returns {{waitS: number, heavy: RegExp[]}}
 */
function gateOptions(args) {
  let waitS = 0;
  let heavy = null;
  for (const a of Array.isArray(args) ? args : []) {
    const m = /^(gate|heavy)=(.*)$/s.exec(str(a));
    if (m && m[1] === 'gate') waitS = /^\d{1,5}$/.test(m[2]) && Number(m[2]) >= 1 && Number(m[2]) <= GATE_MAX_S ? Number(m[2]) : 0;
    if (m && m[1] === 'heavy') heavy = decodeHeavy(m[2]);
  }
  return { waitS, heavy: heavy || DEFAULT_HEAVY_RX };
}

const dataDirOf = env => {
  const dir = str(envGet(env, 'AIDINAL_DATA')).trim();
  return dir && path.isAbsolute(dir) ? path.resolve(dir) : '';
};
const orbOf = env => idOf(envGet(env, 'AIDINAL_ORB_ID')) || idOf(path.basename(str(envGet(env, 'AIDINAL_ORB_DIR'))));

// A look that fails after the step has its place is tried again next second (the last answer stands meanwhile); the
// first look failing, or three in a row, throws, and the gate lets the step run.
function lookAgain(dataDir, req, last, misses, d) {
  try {
    return { got: admit(dataDir, req, d), misses: 0 };
  } catch (e) {
    if (!last || misses + 1 >= LOOK_MISSES) throw e;
    return { got: last, misses: misses + 1 };
  }
}

// Looks once a second until the start fits or the longest wait is over; once it has waited, its waiter file goes
// either way. The first look is dated since itself, so a start that fits at once touches no waiter file.
async function holdUntilFree(dataDir, req, maxWaitMs, d) {
  const since = d.now();
  const started = d.clock();
  let look = { got: null, misses: 0 };
  let queued = false;
  try {
    for (let now = since; ; now = d.now()) {
      look = lookAgain(dataDir, { ...req, since, now }, look.got, look.misses, d);
      if (look.got.ok) return RUN;
      queued = true;
      const waited = d.clock() - started;
      if (waited >= maxWaitMs) return { run: false, say: says.refused(waited, look.got.freeMb, look.got.lineMb) };
      await d.sleep(Math.min(POLL_MS, maxWaitMs - waited));
    }
  } finally {
    if (queued) removeQuietly(waitFile(memoryDir(dataDir), req.id), d.fsx);
  }
}

/**
 * The gate hook.js precheck runs before the check snapshot. A light step, a precheck without gate=, no data folder or
 * memory.hold off runs at once; an agent or a build waits while it does not fit its line (see fits), and after the
 * longest wait is refused with one sentence. Any failure of the gate itself lets the step run, with a sentence why.
 * @param {object} input the hook input
 * @param {object} env
 * @param {string[]} args the precheck's words after "precheck"
 * @param {{osx?: object, fsx?: object, now?: Function, sleep?: Function}} [deps]
 * @returns {Promise<{run: true, problem?: string} | {run: false, say: string}>}
 */
async function gate(input, env, args, deps = {}) {
  const opts = gateOptions(args);
  if (!opts.waitS) return RUN;
  const kind = classify(input, env, opts);
  const dataDir = kind === 'light' ? '' : dataDirOf(env);
  if (!dataDir) return RUN;
  try {
    const d = depsOf({ osx: memorySource(env), lockWaitMs: HOOK_LOCK_WAIT_MS, ...deps });
    const settings = settingsOf(readConfig(dataDir, d.fsx), megabytes(d.osx.totalmem()));
    if (!settings.hold) return RUN;
    const req = { kind, mb: costOf(kind, settings), orb: orbOf(env), id: idOf(objOf(input).tool_use_id) || newId() };
    return await holdUntilFree(dataDir, req, Math.min(settings.maxWaitMs, opts.waitS * 1000), { ...d, settings });
  } catch (e) {
    return { run: true, problem: says.failed(e) };
  }
}

module.exports = {
  settingsOf, defaultKeepMb, halfLine, classify, commandsIn, admit, waiting, overrideUntil, setOverride, memorySource, gate, gateArgs, gateTimeoutS, gateOptions,
  says, DEFAULT_HEAVY, MEMORY_DEFAULTS, LIMITS, KINDS, RESERVE_MS, BEAT_STALE_MS, POLL_MS,
};
