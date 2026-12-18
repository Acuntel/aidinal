'use strict';
// lib/hook-ram.js, the memory gate (CTX decisions 7 to 10 and 13, WS decision 13): the defaults from this computer's
// size, which steps wait, the two lines (a build against the keep line, or alone against half of it when no other build
// is fresh or waiting ahead; an agent or an orb against half), the shared reservations, waiters and override under
// <data>/memory, the refusal after the longest wait, the gate inside hook.js precheck (eight agents against a made-up
// 4 GB free, four builds against 10 GB with Sam's numbers), and the bench against the precheck the gate was built on.
// Free memory is made up: deps in this process, AIDINAL_FAKE_MEMORY with AIDINAL_SMOKE=1 in hook.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const ram = require('../lib/hook-ram.js');
const atomic = require('../lib/atomic.js');
const gates = require('../lib/hook-prewrite.js');
const configLib = require('../lib/config.js');
const h = require('./fixtures/hooks/helpers.js');

const { ROOT, HOOK, LONG, orbSetup, run, runProcess, base, tempDir } = h;
const MB = 1024 * 1024;
const GATE = Object.freeze(['gate=600']);
const SAY_TEN = 'Covort held this for 10 minutes because this computer has 1.9 GB of memory free and keeps 2 GB free, so it did not run. '
  + 'Wait a few minutes before you try again, and start fewer agents and builds at once.';
// On a 32 GB computer the default keep line is 4 GB, so a new agent or orb is held against 2 GB.
const KEEP = 4096;
const HALF = 2048;
// Sam's own numbers (WS decision 14, personal-review.md section 4), verbatim: they go into his config.json, never the defaults.
const SAM_JSON = String.raw`{
  "keepFreeGb": 8,
  "buildMb": 4096,
  "agentMb": 512,
  "orbMb": 819,
  "maxWaitMin": 20,
  "heavy": [
    "^(?:\\S*[\\\\/])?(?:npm|pnpm|yarn|bun)(?:\\.cmd|\\.exe|\\.ps1)?\\s+(?:-\\S+\\s+(?:[^-\\s]\\S*\\s+)?)*(?:run(?:-script)?\\s+)?(?:test|build|dev|start|e2e|typecheck)\\b",
    "^(?:\\S*[\\\\/])?npx(?:\\.cmd|\\.exe|\\.ps1)?\\s+(?:-\\S+\\s+)*(?:playwright|vitest|jest|tsc|electron|vite|webpack|next|turbo)\\b",
    "^(?:\\S*[\\\\/])?node(?:\\.exe)?\\s+(?:-\\S+\\s+)*--test(?=\\s|$)",
    "^(?:\\S*[\\\\/])?(?:playwright|vitest|jest|tsc|electron|webpack|cargo|gradlew?|mvnw?|dotnet|msbuild|pytest)(?:\\.cmd|\\.exe|\\.bat|\\.ps1)?(?=\\s|$)",
    "^(?:\\S*[\\\\/])?docker(?:-compose)?(?:\\.exe)?\\s+(?!(?:compose\\s+)?(?:stop|kill|rm|rmi|down|ps|logs|images|system|pause|version|info)\\b)\\w",
    "^(?:\\S*[\\\\/])?(?:python[0-9.]*|py)(?:\\.exe)?\\s+(?:-\\S+\\s+)*-m\\s+pytest\\b"
  ]
}`;
const SAM = Object.freeze(JSON.parse(SAM_JSON));

// ---------- made-up memory, clocks and calls ----------
function fakeDeps({ free, total = 32768, clock = 1e6, onSleep } = {}) {
  const d = { free, clock, sleeps: 0 };
  d.osx = { freemem: () => d.free * MB, totalmem: () => total * MB };
  d.now = () => d.clock;
  d.sleep = async ms => { d.sleeps += 1; if (onSleep) onSleep(d); d.clock += ms; };
  return d;
}
const shell = (command, id = 'toolu_s1', tool = 'Bash') => ({ tool_name: tool, tool_use_id: id, tool_input: { command } });
const agentCall = (id, tool = 'Agent') => ({ tool_name: tool, tool_use_id: id, tool_input: { description: 'x', prompt: 'y' } });
const writeConfig = (data, memory) => atomic.writeJsonAtomic(path.join(data, 'config.json'), { ...configLib.validate({}).config, memory: { ...configLib.DEFAULTS.memory, ...memory } });
const setFake = (file, freeMb, totalMb = 32768) => atomic.writeJsonAtomic(file, { freeMb, totalMb });
const memFiles = (data, sub) => { try { return fs.readdirSync(path.join(data, 'memory', sub)).filter(n => n.endsWith('.json')); } catch { return []; } };
const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleepMs(50);
  }
  return fn();
}

function dataDir() {
  const data = path.join(tempDir('ram'), 'data');
  fs.mkdirSync(data, { recursive: true });
  return data;
}
const envOf = (data, extra = {}) => ({ AIDINAL_DATA: data, AIDINAL_ORB_ID: 'pc1_orb1', ...extra });

// ---------- the defaults from this computer's size ----------
test('the keep line is an eighth of the memory, rounded to half a gigabyte, between 1.5 and 6 GB', () => {
  const table = [[32768, 4096], [32441, 4096], [16384, 2048], [16100, 2048], [24576, 3072], [8192, 1536], [4096, 1536], [65536, 6144], [0, 1536]];
  for (const [total, keep] of table) assert.equal(ram.settingsOf({}, total).keepFreeMb, keep, `${total} MB`);
});

test('memory frees up again at keep plus the larger of 0.5 GB or a tenth of keep', () => {
  assert.equal(ram.settingsOf({}, 32768).releaseMb, 4096 + 512);
  assert.equal(ram.settingsOf({ memory: { keepFreeGb: 8 } }, 32768).releaseMb, 8192 + 819);
  assert.equal(ram.settingsOf({ memory: { keepFreeGb: 32 } }, 32768).releaseMb, 32768 + 3277);
});

test('the settings default to holding, a 10 minute wait and the costs per start, and take valid config values', () => {
  const s = ram.settingsOf(null, 32768);
  assert.deepEqual({ ...s, heavy: s.heavy.length }, { hold: true, keepFreeMb: 4096, releaseMb: 4608, maxWaitMs: 600000, agentMb: 512, buildMb: 1536, orbMb: 819, heavy: ram.DEFAULT_HEAVY.length });
  assert.ok(s.heavy.every(rx => rx instanceof RegExp && rx.flags.includes('i')));
  const given = ram.settingsOf({ memory: { hold: false, keepFreeGb: 2.5, maxWaitMin: 3, agentMb: 300, buildMb: 2000, orbMb: 900, heavy: ['^make\\b'] } }, 32768);
  assert.deepEqual({ ...given, heavy: given.heavy.map(String) }, { hold: false, keepFreeMb: 2560, releaseMb: 3072, maxWaitMs: 180000, agentMb: 300, buildMb: 2000, orbMb: 900, heavy: ['/^make\\b/i'] });
});

test('a config value that is not valid gives the default, and settingsOf never changes its input', () => {
  const raw = { memory: { hold: 'no', keepFreeGb: 0.5, maxWaitMin: 31, agentMb: -1, buildMb: 'big', orbMb: 1e9, heavy: ['(', 'x'] } };
  const copy = JSON.parse(JSON.stringify(raw));
  const s = ram.settingsOf(raw, 16384);
  assert.deepEqual(raw, copy);
  assert.deepEqual([s.hold, s.keepFreeMb, s.maxWaitMs, s.agentMb, s.buildMb, s.orbMb, s.heavy.length], [true, 2048, 600000, 512, 1536, 819, ram.DEFAULT_HEAVY.length]);
  for (const keepFreeGb of [0, 40, -2, '4']) assert.equal(ram.settingsOf({ memory: { keepFreeGb } }, 16384).keepFreeMb, 2048, String(keepFreeGb));
});

test('config.json has the memory defaults the gate uses', () => {
  assert.deepEqual(configLib.DEFAULTS.memory, { hold: true, keepFreeGb: 0, maxWaitMin: 10, agentMb: 512, buildMb: 1536, orbMb: 819, heavy: [...ram.DEFAULT_HEAVY] });
  for (const p of ram.DEFAULT_HEAVY) assert.ok(p.length <= 200, p);
  assert.deepEqual(configLib.validate({}).problems, []);
});

// ---------- which steps wait ----------
const HEAVY = [
  'npm test', 'npm run build', 'cd app && npm run test:unit 2>&1 | tail -20', 'pnpm install', 'yarn lint', 'bun run typecheck', 'npm ci', 'npm.cmd test', 'NPM TEST',
  'npm run dev', 'npm start', 'npm run e2e', 'npx playwright test', 'npx --yes vitest run', 'npx tsc --noEmit', 'npx next build', 'npx turbo run build', 'npx eslint .',
  'node --test test/x.test.js', 'node --test', 'node --experimental-vm-modules --test', 'tsc --noEmit', '.\\node_modules\\.bin\\tsc.cmd -p .', 'jest', 'vitest run',
  'playwright test', 'electron .', 'webpack --mode production', 'cargo build --release', './gradlew assemble', 'gradle build', 'mvn package', 'dotnet build',
  'msbuild app.sln', 'docker build -t app .', 'docker compose up', 'docker-compose up -d', 'docker run app', 'pytest -q', 'python -m pytest -q',
  '.venv\\Scripts\\python.exe -m pytest -q tests', '& .venv\\Scripts\\python.exe -m pytest', 'CI=1 npm test', 'env CI=1 npm test', 'bash -c "npm test"',
  "bash -lc 'cd web && npm run build'", 'cmd /d /c npm run build', 'powershell -NoProfile -Command "npm test"', 'wsl -d Ubuntu -- npm test', 'wsl npm run build',
  'Set-Location web; npm run dev', 'time npm test', '(cd web && npm test)', 'git status && npm test',
  'for d in a b; do npm test; done', 'if true; then npm run build; fi', 'nice -n 10 npm test', 'timeout 600 npm test', 'xargs -n1 npm test', 'npx cross-env CI=1 npm test',
  'cross-env NODE_ENV=test jest', 'npm run-script build', 'npm --prefix web test', 'npm -w pkg run build', 'pnpm -r test', 'echo $(npm test)', 'echo `npm test`',
  'foreach ($d in $dirs) { npm test }', '! npm test',
];
const LIGHT = [
  'git status', 'npm run land:status', 'npm view react version', 'npm --version', 'npm run devtools', 'ls -la', 'Get-ChildItem -Force', 'git commit -m "fix: npm test runs green"',
  'echo jest', 'cat docker-compose.yml', 'grep -r tsc src', 'docker stop web', 'docker ps', 'docker compose down', 'docker-compose logs', 'Stop-Process -Name node',
  'taskkill /im node.exe /f', 'node script.js', 'node --test-reporter=dot x.js', 'npx prettier --write .', 'python script.py', 'pytest-watch', 'wsl --shutdown',
  'wsl -l -v', 'bash script.sh', 'Start-Process notepad', 'timeout /t 5', 'npm --silent view x', 'echo "$(git status)"', '', '   ',
];

test('an Agent, Task or Workflow call is an agent; every other tool is light', () => {
  const s = ram.settingsOf({}, 32768);
  for (const tool of ['Agent', 'Task', 'Workflow']) assert.equal(ram.classify(agentCall('toolu_a', tool), {}, s), 'agent', tool);
  for (const tool of ['TaskCreate', 'TaskUpdate', 'Monitor', 'Read', 'Write', 'mcp__x__y', '']) assert.equal(ram.classify(agentCall('toolu_a', tool), {}, s), 'light', tool);
  for (const odd of [null, 'x', [], { tool_name: 'Bash' }, { tool_name: 'Bash', tool_input: { command: 5 } }]) assert.equal(ram.classify(odd, {}, s), 'light');
});

test('a heavy Bash or PowerShell command is a build, read through separators, env words and shell wrappers', () => {
  const s = ram.settingsOf({}, 32768);
  const wrong = [];
  for (const command of HEAVY) for (const tool of ['Bash', 'PowerShell']) if (ram.classify(shell(command, 'toolu_h', tool), {}, s) !== 'build') wrong.push(`${tool}: ${command}`);
  for (const command of LIGHT) if (ram.classify(shell(command), {}, s) !== 'light') wrong.push(`light: ${command}`);
  assert.deepEqual(wrong, []);
});

test('a heavy command behind a wrapper or inside quotes is a build, while a quoted message or a printed line stays light', () => {
  const s = ram.settingsOf({}, 32768);
  const heavy = ['rw "npm test"', "~/bin/rw 'npm run build'", 'RW_DIR=~/x rw "npm ci"', 'wsl.exe -d Ubuntu -- npm run build', 'cmd /c npm test',
    'bash -lc "npx playwright test"', 'ssh box "cd app && npm test"', 'runner --quiet "node --test"', 'bash -c "node --test"',
    `bash -lc "rw 'npm test'"`];
  const light = ['git commit -m "fix npm test"', 'git commit -am "npm test is green now"', 'git commit --message="npm run build passes"',
    'echo npm test', 'echo "npm test"', "printf 'npm run build\\n'", 'Write-Host "npm test"', 'gh pr create --title "npm test" --body "npm ci"',
    'git log --grep "npm test"', 'rg "npm run build" docs'];
  const wrong = [
    ...heavy.filter(c => ram.classify(shell(c), {}, s) !== 'build').map(c => `heavy: ${c}`),
    ...light.filter(c => ram.classify(shell(c), {}, s) !== 'light').map(c => `light: ${c}`),
  ];
  assert.deepEqual(wrong, []);
  const env = { AIDINAL_CHECKS: JSON.stringify(['npm run land']) };
  assert.equal(ram.classify(shell('rw "npm run land"'), env, s), 'build', "a workspace's listed check inside quotes is a build too");
  assert.equal(ram.classify(shell('rw "a" "b" "c" "d" "e" "f" "g" "h" "npm test"'), {}, s), 'build', 'many quotes before it');
  assert.equal(ram.classify(shell('rw -m "npm test"'), {}, s), 'build', 'a -m flag is a message only for git and its kind');
  assert.equal(ram.classify(shell('hg commit -m "npm test"'), {}, s), 'light');
});

test('a line of many quotes is read quickly: what a pattern sees is cut before the quotes are looked at', () => {
  const s = ram.settingsOf({}, 32768);
  const t0 = performance.now();
  assert.equal(ram.classify(shell('" '.repeat(50000)), {}, s), 'light');
  assert.equal(ram.classify(shell(`git commit ${'-m "x" '.repeat(20000)}`), {}, s), 'light');
  assert.ok(performance.now() - t0 < 500, `${Math.round(performance.now() - t0)} ms`);
});

test("a workspace's listed check is a build, alone or inside a longer line; memory.heavy replaces the default list", () => {
  const s = ram.settingsOf({}, 32768);
  const env = { AIDINAL_CHECKS: JSON.stringify(['npm run land', 'make all']) };
  assert.equal(ram.classify(shell('npm run land'), env, s), 'build');
  assert.equal(ram.classify(shell('cd ~/r && make   all'), env, s), 'build');
  assert.equal(ram.classify(shell('make all'), {}, s), 'light');
  const own = ram.settingsOf({ memory: { heavy: ['^make\\b', 'rw\\s+"?npm'] } }, 32768);
  assert.equal(ram.classify(shell('make docs'), {}, own), 'build');
  assert.equal(ram.classify(shell('~/bin/rw "npm test"'), {}, own), 'build');
  assert.equal(ram.classify(shell('npm test'), {}, own), 'light');
  assert.equal(ram.classify(shell('npm test'), {}, { heavy: ['^NPM test'] }), 'build', 'a pattern given as text is matched case aside');
  for (const checks of ['not json', '[1, 2]', '{"a": 1}']) assert.equal(ram.classify(shell('git status'), { AIDINAL_CHECKS: checks }, s), 'light', checks);
  assert.equal(ram.classify(shell('a'.repeat(4000) + 'x'), {}, { heavy: ['x$'] }), 'build');
  assert.equal(ram.classify(shell('a'.repeat(5000) + 'x'), {}, { heavy: ['x$'] }), 'light', 'a pattern sees each command cut to 4,096 characters');
});

// ---------- admission, reservations, waiters and the override ----------
test('an agent is admitted while free minus fresh reservations minus its cost stays at or above half the keep line, and reserves its cost', () => {
  const data = dataDir();
  const d = fakeDeps({ free: 3100 });
  const first = ram.admit(data, { kind: 'agent', mb: 512, orb: 'pc1_orb1', now: d.now() }, d);
  assert.deepEqual(first, { ok: true, freeMb: 3100, reservedMb: 0, keepFreeMb: KEEP, lineMb: HALF });
  const second = ram.admit(data, { kind: 'agent', mb: 512, orb: 'pc1_orb2', now: d.now() }, d);
  assert.deepEqual(second, { ok: true, freeMb: 3100, reservedMb: 512, keepFreeMb: KEEP, lineMb: HALF });
  assert.deepEqual(ram.admit(data, { kind: 'agent', orb: 'pc1_orb3', now: d.now() }, d), { ok: false, freeMb: 3100, reservedMb: 1024, keepFreeMb: KEEP, lineMb: HALF },
    '3100 - 1024 - 512 < 2048');
  assert.deepEqual(ram.admit(data, { kind: 'build', orb: 'pc1_orb3', now: d.now() }, d), { ok: false, freeMb: 3100, reservedMb: 1024, keepFreeMb: KEEP, lineMb: KEEP },
    'a build costs 1.5 GB: short of the keep line, and alone it would leave less than half of it');
  const tickets = memFiles(data, 'tickets').map(n => atomic.readJson(path.join(data, 'memory', 'tickets', n)));
  assert.equal(tickets.length, 2);
  for (const t of tickets) assert.deepEqual(Object.keys(t).sort(), ['at', 'kind', 'mb', 'orb', 'v']);
  assert.throws(() => ram.admit(data, { kind: 'game', now: d.now() }, d), /agent, build or orb/);
});

test('an orb is held against half the keep line too, and a build with room under the keep line takes the full line', () => {
  const data = dataDir();
  const d = fakeDeps({ free: 2900 });
  assert.deepEqual(ram.admit(data, { kind: 'orb', now: d.now() }, d), { ok: true, freeMb: 2900, reservedMb: 0, keepFreeMb: KEEP, lineMb: HALF }, '2900 - 819 >= 2048');
  assert.equal(ram.admit(dataDir(), { kind: 'orb', now: d.now() }, fakeDeps({ free: 2800 })).ok, false, '2800 - 819 < 2048');
  assert.deepEqual(ram.admit(dataDir(), { kind: 'build', now: d.now() }, fakeDeps({ free: 6000 })), { ok: true, freeMb: 6000, reservedMb: 0, keepFreeMb: KEEP, lineMb: KEEP },
    '6000 - 1536 >= 4096: no need to go alone');
});

test('a reservation counts for 90 seconds, and is then dropped', () => {
  const data = dataDir();
  const d = fakeDeps({ free: 2600 });
  assert.equal(ram.admit(data, { kind: 'agent', now: d.now() }, d).ok, true);
  assert.equal(ram.admit(data, { kind: 'agent', now: d.now() + 89000 }, d).ok, false);
  const later = ram.admit(data, { kind: 'agent', now: d.now() + 90000 }, d);
  assert.deepEqual([later.ok, later.reservedMb], [true, 0]);
  assert.equal(memFiles(data, 'tickets').length, 1, 'the old ticket was removed');
});

test('waiters go oldest first; a waiter whose heartbeat is older than 10 seconds is ignored', () => {
  const data = dataDir();
  const d = fakeDeps({ free: 2200 });
  const t0 = d.now();
  assert.equal(ram.admit(data, { kind: 'orb', orb: 'o1', id: 'toolu_old', since: t0, now: t0 }, d).ok, false);
  assert.equal(ram.admit(data, { kind: 'agent', orb: 'o2', id: 'toolu_young', since: t0 + 1000, now: t0 + 1000 }, d).ok, false);
  assert.deepEqual(ram.waiting(data, t0 + 1000), [{ id: 'toolu_old', kind: 'orb', orb: 'o1', since: t0 }, { id: 'toolu_young', kind: 'agent', orb: 'o2', since: t0 + 1000 }]);
  d.free = 2700;   // room for the agent, not for the older orb as well: the agent still waits
  assert.equal(ram.admit(data, { kind: 'agent', orb: 'o2', id: 'toolu_young', since: t0 + 1000, now: t0 + 2000 }, d).ok, false);
  d.free = 2900;   // room for the orb alone: it goes, and the agent waits behind it
  assert.equal(ram.admit(data, { kind: 'agent', orb: 'o2', id: 'toolu_young', since: t0 + 1000, now: t0 + 3000 }, d).ok, false, 'the orb is still ahead');
  assert.equal(ram.admit(data, { kind: 'orb', orb: 'o1', id: 'toolu_old', since: t0, now: t0 + 3000 }, d).ok, true);
  assert.equal(ram.admit(data, { kind: 'agent', orb: 'o2', id: 'toolu_young', since: t0 + 1000, now: t0 + 3000 }, d).ok, false, 'the orb took the room');
  d.free = 3400;   // room for the agent beside the orb's reservation
  assert.equal(ram.admit(data, { kind: 'agent', orb: 'o2', id: 'toolu_young', since: t0 + 1000, now: t0 + 4000 }, d).ok, true);
  // A younger step may go first only when there is room for every older waiter as well.
  const both = dataDir();
  ram.admit(both, { kind: 'orb', id: 'toolu_b', since: t0, now: t0 }, fakeDeps({ free: 2200 }));
  assert.equal(ram.admit(both, { kind: 'agent', id: 'toolu_a', since: t0 + 1, now: t0 + 1 }, fakeDeps({ free: 3400 })).ok, true);
  assert.equal(ram.admit(both, { kind: 'orb', id: 'toolu_b', since: t0, now: t0 + 2 }, fakeDeps({ free: 3400 })).ok, true);
  assert.deepEqual(ram.waiting(data, t0 + 3000), []);
  // A waiter that stopped beating (its hook was stopped) no longer holds anyone back, and goes after a minute.
  const d2 = fakeDeps({ free: 2200, clock: t0 + 200000 });
  const data2 = dataDir();
  ram.admit(data2, { kind: 'orb', id: 'toolu_gone', since: d2.now(), now: d2.now() }, d2);
  d2.free = 2600;
  assert.equal(ram.admit(data2, { kind: 'agent', id: 'toolu_new', since: d2.now() + 11000, now: d2.now() + 11000 }, d2).ok, true);
  assert.deepEqual(ram.waiting(data2, d2.now() + 11000), []);
  ram.admit(data2, { kind: 'agent', now: d2.now() + 61000 }, d2);
  assert.deepEqual(memFiles(data2, 'waiting'), []);
});

// ---------- Sam's rule: the lone-step floor and the half line (WS decision 13) ----------
// The same object fakeDeps made, so a test that sets d.free changes what the made-up os reads.
const samDeps = (free, clock) => Object.assign(fakeDeps({ free, clock }), { settings: ram.settingsOf({ memory: SAM }, 32768) });
const GBS = gb => Math.round(gb * 1024);

test('with 8 GB kept and 4 GB builds, a lone build goes alone at 10 GB or 9 GB free, and a second at the same time waits', () => {
  for (const freeGb of [10, 9]) {
    const data = dataDir();
    const d = samDeps(GBS(freeGb));
    const first = ram.admit(data, { kind: 'build', orb: 'o1', now: d.now() }, d);
    assert.deepEqual(first, { ok: true, freeMb: GBS(freeGb), reservedMb: 0, keepFreeMb: 8192, lineMb: 4096, alone: true }, `${freeGb} GB`);
    const second = ram.admit(data, { kind: 'build', orb: 'o2', now: d.now() }, d);
    assert.deepEqual(second, { ok: false, freeMb: GBS(freeGb), reservedMb: 4096, keepFreeMb: 8192, lineMb: 8192 }, `${freeGb} GB: the first build is still fresh`);
  }
});

test('a second build waits for 90 seconds after the first, and then goes alone when half the keep line stays free', () => {
  const data = dataDir();
  const d = samDeps(GBS(10));
  const t0 = d.now();
  assert.equal(ram.admit(data, { kind: 'build', now: t0 }, d).alone, true);
  assert.equal(ram.admit(data, { kind: 'build', now: t0 + 89999 }, d).ok, false, 'a build reservation younger than 90 s means something heavy runs');
  const later = ram.admit(data, { kind: 'build', now: t0 + 90000 }, d);
  assert.deepEqual([later.ok, later.alone, later.reservedMb], [true, true, 0]);
});

test('7.5 GB free holds a build, and the keep line lets builds go side by side once there is room for each', () => {
  assert.deepEqual(ram.admit(dataDir(), { kind: 'build', now: 1e6 }, samDeps(GBS(7.5))), { ok: false, freeMb: 7680, reservedMb: 0, keepFreeMb: 8192, lineMb: 8192 },
    '7680 - 4096 < 4096');
  const roomy = dataDir();
  const d = samDeps(GBS(16));
  assert.deepEqual(ram.admit(roomy, { kind: 'build', now: d.now() }, d), { ok: true, freeMb: 16384, reservedMb: 0, keepFreeMb: 8192, lineMb: 8192 });
  assert.deepEqual(ram.admit(roomy, { kind: 'build', now: d.now() }, d), { ok: true, freeMb: 16384, reservedMb: 4096, keepFreeMb: 8192, lineMb: 8192 },
    '16384 - 4096 - 4096 >= 8192: a second build beside a fresh one on the keep line');
  assert.equal(ram.admit(roomy, { kind: 'build', now: d.now() }, d).ok, false, 'a third is short of the keep line and may not go alone beside the other two');
  const twelve = dataDir();
  const d12 = samDeps(GBS(12));
  assert.deepEqual(ram.admit(twelve, { kind: 'build', now: d12.now() }, d12).lineMb, 8192, 'at 12 GB free a build fits the keep line');
  assert.equal(ram.admit(twelve, { kind: 'build', now: d12.now() }, d12).ok, false, 'above 12 GB a build waits only while another started in the last 90 s');
});

test('with 8 GB kept an agent goes at 5 GB and 4.6 GB free, and waits at 4.4 GB and 3.5 GB', () => {
  for (const [freeGb, ok] of [[5, true], [4.6, true], [4.4, false], [3.5, false]]) {
    const got = ram.admit(dataDir(), { kind: 'agent', now: 1e6 }, samDeps(GBS(freeGb)));
    assert.deepEqual([got.ok, got.lineMb, got.alone], [ok, 4096, undefined], `${freeGb} GB`);
  }
  assert.equal(ram.admit(dataDir(), { kind: 'orb', now: 1e6 }, samDeps(GBS(4.9))).ok, true, 'an orb: 5018 - 819 >= 4096');
  assert.equal(ram.admit(dataDir(), { kind: 'orb', now: 1e6 }, samDeps(GBS(4.7))).ok, false, 'an orb: 4813 - 819 < 4096');
});

test('an agent behind a waiting build goes when it fits its own line, and a waiting build holds no orb back', () => {
  const data = dataDir();
  const d = samDeps(GBS(6));
  const t0 = d.now();
  assert.equal(ram.admit(data, { kind: 'build', id: 'toolu_build', since: t0, now: t0 }, d).ok, false, '6144 - 4096 < 4096');
  assert.deepEqual(ram.waiting(data, t0).map(w => w.kind), ['build']);
  const agent = ram.admit(data, { kind: 'agent', id: 'toolu_agent', since: t0 + 1, now: t0 + 1 }, d);
  assert.deepEqual([agent.ok, agent.lineMb], [true, 4096], '6144 - 512 >= 4096: the build waiting ahead is not counted');
  assert.equal(ram.admit(data, { kind: 'orb', id: 'orb-x', since: t0 + 2, now: t0 + 2 }, d).ok, true, '6144 - 512 - 819 >= 4096');
  assert.equal(ram.admit(data, { kind: 'agent', id: 'toolu_agent2', since: t0 + 3, now: t0 + 3 }, d).ok, true, '6144 - 1331 - 512 >= 4096');
  assert.equal(ram.admit(data, { kind: 'agent', id: 'toolu_agent3', since: t0 + 4, now: t0 + 4 }, d).ok, false, '6144 - 1843 - 512 < 4096');
  assert.equal(ram.admit(data, { kind: 'build', id: 'toolu_build', since: t0, now: t0 + 5 }, d).ok, false, 'the build still waits: 6144 - 1843 - 4096 < 4096');
});

test('a build counts the agents and orbs waiting ahead of it, and waits behind an older waiting build', () => {
  const data = dataDir();
  const d = samDeps(GBS(4.4));
  const t0 = d.now();
  assert.equal(ram.admit(data, { kind: 'agent', id: 'toolu_agent', since: t0, now: t0 }, d).ok, false);
  d.free = 8600;
  const short = ram.admit(data, { kind: 'build', id: 'toolu_build', since: t0 + 1, now: t0 + 1 }, d);
  assert.deepEqual([short.ok, short.lineMb], [false, 8192], '8600 - 512 - 4096 < 4096, though 8600 - 4096 alone would fit');
  d.free = 8800;
  const alone = ram.admit(data, { kind: 'build', id: 'toolu_build', since: t0 + 1, now: t0 + 2 }, d);
  assert.deepEqual([alone.ok, alone.alone, alone.lineMb], [true, true, 4096], '8800 - 512 - 4096 >= 4096');
  // Two builds waiting: the younger one never goes alone ahead of the older one.
  const two = dataDir();
  const d2 = samDeps(GBS(7.5));
  assert.equal(ram.admit(two, { kind: 'build', id: 'toolu_old', since: t0, now: t0 }, d2).ok, false);
  d2.free = GBS(9);
  assert.equal(ram.admit(two, { kind: 'build', id: 'toolu_young', since: t0 + 5, now: t0 + 5 }, d2).ok, false, 'an older build waits ahead');
  assert.equal(ram.admit(two, { kind: 'build', id: 'toolu_old', since: t0, now: t0 + 6 }, d2).alone, true);
  assert.equal(ram.admit(two, { kind: 'build', id: 'toolu_young', since: t0 + 5, now: t0 + 7 }, d2).ok, false, 'and now the old one is fresh');
});

test('the floor never lets free memory drop under half the keep line, whatever starts are asked for', () => {
  const kinds = ['build', 'agent', 'orb', 'build', 'agent', 'agent', 'orb', 'build', 'agent', 'orb', 'build', 'agent'];
  const settings = ram.settingsOf({ memory: SAM }, 32768);
  const cost = { agent: 512, build: 4096, orb: 819 };
  for (let free = 0; free <= GBS(20); free += 384) {
    const data = dataDir();
    const d = { ...fakeDeps({ free }), settings };
    const admitted = kinds.filter((kind, i) => ram.admit(data, { kind, now: d.now() + i }, d).ok);
    const left = free - admitted.reduce((n, k) => n + cost[k], 0);
    assert.ok(left >= 4096 || admitted.length === 0, `${free} MB free: ${admitted.join(', ')} leaves ${left} MB`);
    const alone = admitted.filter(k => k === 'build').length;
    if (free < 8192 + 4096) assert.ok(alone <= 1, `${free} MB free: ${alone} builds went at once below 12 GB`);
  }
});

test('with the override every start runs, and the answer still names the line it was held against', () => {
  const data = dataDir();
  const d = samDeps(GBS(2));
  ram.setOverride(data, d.now() + 1000);
  assert.deepEqual(ram.admit(data, { kind: 'agent', now: d.now() }, d), { ok: true, freeMb: 2048, reservedMb: 0, keepFreeMb: 8192, lineMb: 4096, override: true });
  assert.deepEqual(ram.admit(data, { kind: 'build', now: d.now() }, d), { ok: true, freeMb: 2048, reservedMb: 512, keepFreeMb: 8192, lineMb: 8192, override: true });
});

test("Sam's JSON through settingsOf, classify and config.json: 8 GB kept, 4 GB builds, 20 minutes, and ci, install, lint and eslint light", () => {
  const s = ram.settingsOf({ memory: SAM }, 32441);
  assert.deepEqual([s.hold, s.keepFreeMb, s.buildMb, s.agentMb, s.orbMb, s.maxWaitMs, s.heavy.length], [true, 8192, 4096, 512, 819, 1200000, 6]);
  const light = ['npm ci', 'npm install', 'npm run lint', 'npx eslint .', 'npm run land'];
  const build = ['npm run build', 'npm test', 'npx playwright test', 'npx tsc --noEmit'];
  assert.deepEqual(light.map(c => ram.classify(shell(c), {}, s)), light.map(() => 'light'));
  assert.deepEqual(build.map(c => ram.classify(shell(c), {}, s)), build.map(() => 'build'));
  const checked = configLib.validate({ ...configLib.validate({}).config, memory: { ...configLib.DEFAULTS.memory, ...SAM } });
  assert.deepEqual(checked.problems, []);
  assert.deepEqual(checked.config.memory, { ...configLib.DEFAULTS.memory, ...SAM }, 'config.json keeps every number and pattern');
  assert.deepEqual(ram.gateArgs(checked.config)[0], 'gate=1200');
  assert.deepEqual(ram.gateOptions(ram.gateArgs(checked.config)).heavy.map(String), s.heavy.map(String));
  assert.deepEqual(ram.settingsOf({}, 32441).keepFreeMb, 4096, 'the defaults do not change: an eighth of the memory');
});

test('waiting lists only whole, live waiter files, oldest first', () => {
  const data = dataDir();
  const dir = path.join(data, 'memory', 'waiting');
  fs.mkdirSync(dir, { recursive: true });
  const now = 5e6;
  atomic.writeJsonAtomic(path.join(dir, 'b.json'), { v: 1, kind: 'agent', orb: 'o2', since: now - 3000, beat: now - 500 });
  atomic.writeJsonAtomic(path.join(dir, 'a.json'), { v: 1, kind: 'orb', orb: 'o1', since: now - 9000, beat: now });
  atomic.writeJsonAtomic(path.join(dir, 'c.json'), { v: 1, kind: 'agent', orb: 'o3', since: now - 9000, beat: now - 20000 });
  fs.writeFileSync(path.join(dir, 'd.json'), '{ broken');
  atomic.writeJsonAtomic(path.join(dir, 'e.json'), { v: 1, kind: 'nap', orb: 'o4', since: now, beat: now });
  assert.deepEqual(ram.waiting(data, now), [{ id: 'a', kind: 'orb', orb: 'o1', since: now - 9000 }, { id: 'b', kind: 'agent', orb: 'o2', since: now - 3000 }]);
  assert.deepEqual(ram.waiting(dataDir(), now), []);
});

// S5 (security review): a waiter file dated in the future would hold every start back for ever and never go stale.
test('a waiter whose heartbeat is in the future holds nobody back, is not listed, and is removed', () => {
  const data = dataDir();
  const dir = path.join(data, 'memory', 'waiting');
  fs.mkdirSync(dir, { recursive: true });
  const d = fakeDeps({ free: 2800 });
  const now = d.now();
  atomic.writeJsonAtomic(path.join(dir, 'planted.json'), { v: 1, kind: 'orb', orb: 'o9', since: 0, beat: now + 3600 * 1000 });
  atomic.writeJsonAtomic(path.join(dir, 'soon.json'), { v: 1, kind: 'agent', orb: 'o8', since: now - 1000, beat: now + 2000 });
  assert.deepEqual(ram.waiting(data, now).map(w => w.id), ['soon'], 'a beat a little ahead (another clock) still counts; an hour ahead does not');
  assert.equal(ram.admit(data, { kind: 'agent', id: 'toolu_next', since: now, now }, d).ok, false, 'the live waiter ahead still goes first');
  assert.equal(fs.existsSync(path.join(dir, 'planted.json')), false, 'the planted file is removed');
  fs.rmSync(path.join(dir, 'soon.json'));
  assert.equal(ram.admit(data, { kind: 'agent', id: 'toolu_after', since: now, now }, d).ok, true, 'with only the planted one gone, the start fits');
});

test('the override lets every start run until it ends; with hold off nothing waits and nothing is reserved', () => {
  const data = dataDir();
  const d = fakeDeps({ free: 1000 });
  assert.equal(ram.overrideUntil(data), 0);
  assert.equal(ram.setOverride(data, d.now() + 300000), d.now() + 300000);
  assert.equal(ram.overrideUntil(data), d.now() + 300000);
  assert.deepEqual(ram.admit(data, { kind: 'build', now: d.now() }, d), { ok: true, freeMb: 1000, reservedMb: 0, keepFreeMb: KEEP, lineMb: KEEP, override: true });
  assert.equal(ram.admit(data, { kind: 'agent', now: d.now() + 300000 }, d).ok, false, 'the override ended');
  assert.throws(() => ram.setOverride(data, 'soon'), /time/);
  fs.writeFileSync(path.join(data, 'memory', 'override.json'), '{"v":1,"until":"x"}');
  assert.equal(ram.overrideUntil(data), 0);
  const off = dataDir();
  writeConfig(off, { hold: false });
  assert.deepEqual(ram.admit(off, { kind: 'build', now: d.now() }, d), { ok: true, freeMb: 1000, reservedMb: 0, keepFreeMb: KEEP, lineMb: KEEP });
  assert.deepEqual(ram.admit(off, { kind: 'orb', now: d.now() }, d), { ok: true, freeMb: 1000, reservedMb: 0, keepFreeMb: KEEP, lineMb: HALF });
  assert.deepEqual(memFiles(off, 'tickets'), []);
});

test('a lock left by a stopped process is taken once it is 5 seconds old; a fresh one held too long is gone around', () => {
  const data = dataDir();
  const lock = path.join(data, 'memory', 'lock');
  fs.mkdirSync(lock, { recursive: true });
  const old = new Date(Date.now() - 6000);
  fs.utimesSync(lock, old, old);
  const d = fakeDeps({ free: 9000 });
  const t = performance.now();
  assert.equal(ram.admit(data, { kind: 'agent', now: d.now() }, d).ok, true);
  assert.ok(performance.now() - t < 500, 'a stale lock is taken at once');
  assert.equal(fs.existsSync(lock), false, 'the lock is given back');
  assert.deepEqual(fs.readdirSync(path.join(data, 'memory')).filter(n => n.startsWith('lock')), [], 'the stale lock moved aside is gone too');
  fs.mkdirSync(lock);
  const t2 = performance.now();
  assert.equal(ram.admit(data, { kind: 'agent', now: d.now() }, { ...d, lockWaitMs: 100 }).ok, true);
  const took = performance.now() - t2;
  assert.ok(took >= 90 && took < 2000, `waited ${took} ms for a live lock`);
  const t3 = performance.now();
  ram.admit(data, { kind: 'agent', now: d.now() }, d);
  assert.ok(performance.now() - t3 < 1000, 'the app\'s own call waits at most a moment, so its window never stalls');
  assert.equal(fs.existsSync(lock), true, 'a lock it did not take is never removed');
});

test('a look that fails while a step waits is tried again next second; three in a row let the step run', async () => {
  const data = dataDir();
  let failing = new Set([2, 3]);
  let look = 0;
  const flaky = { ...fs, readdirSync(dir, ...rest) {
    if (dir.endsWith('tickets')) look += 1;
    if (dir.endsWith('tickets') && failing.has(look)) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; }
    return fs.readdirSync(dir, ...rest);
  } };
  const d = Object.assign(fakeDeps({ free: 2300, onSleep: f => { if (f.sleeps === 4) f.free = 6000; } }), { fsx: flaky });
  assert.deepEqual(await ram.gate(agentCall('toolu_e1'), envOf(data), GATE, d), { run: true });
  assert.equal(d.sleeps, 4, 'it kept its place through two failed looks');
  assert.equal(memFiles(data, 'tickets').length, 1);
  failing = new Set([2, 3, 4]);
  look = 0;
  const d2 = Object.assign(fakeDeps({ free: 2300 }), { fsx: flaky });
  const r = await ram.gate(agentCall('toolu_e2'), envOf(data), GATE, d2);
  assert.deepEqual([r.run, r.problem], [true, 'Covort could not check free memory (EBUSY), so this step ran without waiting.']);
  assert.deepEqual(memFiles(data, 'waiting'), []);
});

test('a reservation past the largest cost is not believed, and made-up memory counts only from a file in the temp folder', () => {
  const data = dataDir();
  const tickets = path.join(data, 'memory', 'tickets');
  fs.mkdirSync(tickets, { recursive: true });
  const d = fakeDeps({ free: 4700 });
  atomic.writeJsonAtomic(path.join(tickets, 'forged.json'), { v: 1, kind: 'build', mb: 1e9, orb: 'x', at: d.now() });
  assert.deepEqual(ram.admit(data, { kind: 'agent', now: d.now() }, d).reservedMb, 0);
  assert.equal(fs.existsSync(path.join(tickets, 'forged.json')), false);
  const outside = path.join(ROOT, 'fake-memory.json');
  assert.equal(ram.memorySource({ AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: outside }), os);
  const inside = path.join(tempDir('fake'), 'fake.json');
  setFake(inside, 1234, 4321);
  const fake = ram.memorySource({ AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: inside });
  assert.deepEqual([fake.freemem() / MB, fake.totalmem() / MB], [1234, 4321]);
  assert.equal(ram.memorySource({ AIDINAL_SMOKE: '0', AIDINAL_FAKE_MEMORY: inside }), os);
});

// ---------- the gate ----------
test('a light command reads no file and no memory, and a gate without its argument does nothing', async () => {
  const counts = { files: 0, memory: 0 };
  const spied = ['readFileSync', 'openSync', 'readdirSync', 'statSync', 'existsSync', 'mkdirSync', 'writeFileSync'];
  const saved = spied.map(name => [name, fs[name]]);
  const savedFree = os.freemem;
  const dirs = orbSetup({ AIDINAL_CHECKS: '["npm run land"]' });
  try {
    for (const name of spied) fs[name] = function counted(...args) { counts.files += 1; return saved.find(([n]) => n === name)[1].apply(this, args); };
    os.freemem = () => { counts.memory += 1; return savedFree(); };
    for (const command of ['git status', 'ls -la', 'Get-ChildItem', 'git commit -m "x"']) {
      const r = await run('precheck', base('PreToolUse', dirs, shell(command)), dirs.env, GATE);
      assert.deepEqual(r, { code: 0, out: '', err: '' }, command);
    }
    assert.deepEqual(await ram.gate(agentCall('toolu_n'), dirs.env, []), { run: true }, 'no gate argument');
    assert.deepEqual(await ram.gate(shell('npm test'), dirs.env, ['gate=nope']), { run: true });
  } finally {
    for (const [name, fn] of saved) fs[name] = fn;
    os.freemem = savedFree;
  }
  assert.deepEqual(counts, { files: 0, memory: 0 });
});

test('after the longest wait the step is refused with the sentence, and the waiter file is gone', async () => {
  const data = dataDir();
  const seen = [];
  const d = fakeDeps({ free: 1950, onSleep: f => seen.push(ram.waiting(data, f.clock).length) });
  const r = await ram.gate(agentCall('toolu_r1'), envOf(data), GATE, d);
  assert.deepEqual(r, { run: false, say: SAY_TEN }, 'an agent is told the line it was held against: half the keep line');
  assert.equal(d.sleeps, 600, 'one look a second for ten minutes');
  assert.ok(seen.every(n => n === 1), 'it waited in the queue the whole time');
  assert.deepEqual(memFiles(data, 'waiting'), []);
  assert.deepEqual(memFiles(data, 'tickets'), []);
  writeConfig(data, { maxWaitMin: 1 });
  const one = await ram.gate(shell('npm run build', 'toolu_r2'), envOf(data), GATE, fakeDeps({ free: 3000 }));
  assert.match(one.say, /^Covort held this for 1 minute because this computer has 2\.9 GB of memory free and keeps 4 GB free, so it did not run\./,
    'a build is told the keep line');
  const capped = fakeDeps({ free: 2000 });
  await ram.gate(agentCall('toolu_r3'), envOf(data), ['gate=5'], capped);
  assert.equal(capped.sleeps, 5, 'the hook\'s own limit ends the wait first');
});

test('a held step goes on by itself once memory frees up, and leaves its reservation', async () => {
  const data = dataDir();
  const d = fakeDeps({ free: 3000, onSleep: f => { if (f.sleeps === 3) f.free = 6000; } });
  assert.deepEqual(await ram.gate(shell('npx playwright test', 'toolu_w1'), envOf(data), GATE, d), { run: true });
  assert.equal(d.sleeps, 3);
  const [ticket] = memFiles(data, 'tickets');
  assert.equal(ticket, 'toolu_w1.json');
  assert.deepEqual(atomic.readJson(path.join(data, 'memory', 'tickets', ticket)), { v: 1, kind: 'build', mb: 1536, orb: 'pc1_orb1', at: d.clock });
  assert.deepEqual(memFiles(data, 'waiting'), []);
});

test('hold off in config.json lets heavy steps run at once; with no data folder the gate does nothing', async () => {
  const data = dataDir();
  writeConfig(data, { hold: false });
  const d = fakeDeps({ free: 100 });
  assert.deepEqual(await ram.gate(agentCall('toolu_o1'), envOf(data), GATE, d), { run: true });
  assert.deepEqual(await ram.gate(agentCall('toolu_o2'), { AIDINAL_DATA: 'relative' }, GATE, d), { run: true });
  assert.equal(d.sleeps, 0);
});

test('a gate that fails lets the step run and says why in one sentence', async () => {
  const data = dataDir();
  const broken = { ...fs, mkdirSync() { const e = new Error('no'); e.code = 'EACCES'; throw e; } };
  const r = await ram.gate(agentCall('toolu_f1'), envOf(data), GATE, { ...fakeDeps({ free: 100 }), fsx: broken });
  assert.deepEqual(r, { run: true, problem: 'Covort could not check free memory (EACCES), so this step ran without waiting.' });
  const noMemory = await ram.gate(agentCall('toolu_f2'), envOf(data), GATE, { osx: { freemem: () => NaN, totalmem: () => NaN } });
  assert.equal(noMemory.run, true);
  assert.match(noMemory.problem, /^Covort could not check free memory \(.+\), so this step ran without waiting\.$/);
});

test('the gate arguments come from config.json and read back the same', () => {
  const on = configLib.validate({}).config;
  assert.deepEqual(ram.gateArgs(on), ['gate=600']);
  assert.equal(ram.gateTimeoutS(on), 660);
  assert.deepEqual(ram.gateArgs({ ...on, memory: { ...on.memory, hold: false } }), []);
  const own = { ...on, memory: { ...on.memory, maxWaitMin: 3, heavy: ['^make\\b', 'rw\\s+"?npm'] } };
  const args = ram.gateArgs(own);
  assert.equal(args[0], 'gate=180');
  assert.match(args[1], /^heavy=[A-Za-z0-9_-]+$/);
  assert.equal(ram.gateTimeoutS(own), 240);
  const back = ram.gateOptions(args);
  assert.deepEqual([back.waitS, back.heavy.map(String)], [180, ['/^make\\b/i', '/rw\\s+"?npm/i']]);
  assert.deepEqual(ram.gateOptions(['gate=0', 'heavy=%%%']).waitS, 0);
  assert.equal(ram.gateOptions(['heavy=%%%']).heavy.length, ram.DEFAULT_HEAVY.length);
  assert.equal(ram.gateOptions(['gate=1801']).waitS, 0);
});

test('the sentences: this computer with both lines, gigabytes with one decimal at most', () => {
  assert.equal(ram.says.gb(4096), '4');
  assert.equal(ram.says.gb(4300), '4.2');
  assert.equal(ram.says.gb(32441), '31.7');
  assert.equal(ram.says.thisComputer(32768, 8, 4096), 'This computer has 32 GB of memory and 8 threads. Covort keeps 4 GB free for builds and test runs '
    + 'and 2 GB for new agents and orbs: below that they wait, and when nothing heavy runs, one build or test run may still go alone. '
    + 'Start agents a few at a time, and do not start several builds at once.');
  assert.match(ram.says.thisComputer(32441, 8, 8192), /^This computer has 31\.7 GB of memory and 8 threads\. Covort keeps 8 GB free for builds and test runs and 4 GB for new agents and orbs:/);
  assert.match(ram.says.thisComputer(8192, 4, 1536), /keeps 1\.5 GB free for builds and test runs and 0\.8 GB for new agents and orbs:/, 'half of 1536 MB is 768 MB');
  for (const s of [SAY_TEN, ram.says.thisComputer(1, 1, 1), ram.says.failed({ code: 'EPERM' })]) assert.doesNotMatch(s, /[\u2014\u2013!]/);
});

// ---------- the guard protects the shared files (decision 13) ----------
test('an orb writing the memory files, your context or the workspace context is sent to the guard; a file beside them is not', () => {
  const dirs = orbSetup();
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'guard-rules.json'), 'utf8'));
  const sent = file => gates.guardCall(h.writeCall(dirs, file), dirs.env, rules).send === true;
  const ws = path.join(dirs.data, 'workspaces', 'restomo', 'main');
  for (const file of [path.join(dirs.data, 'memory', 'override.json'), path.join(dirs.data, 'memory', 'tickets', 't.json'), path.join(dirs.data, 'memory'),
    path.join(dirs.data, 'context', 'personal', 'how-i-work.md'), path.join(dirs.data, 'context', 'pending', 'restomo', 'x.md'),
    path.join(ws, 'context', 'restomo-know-how.md'), path.join(ws, 'rules', 'shared.md'), path.join(ws, 'people', 'sam', 'workspace-context', 'designs.md'),
    path.join(ws, 'people', 'sam', 'workspace-context'), path.join(ws, 'workspace.json'), path.join(ws, '.git', 'config'), path.join(ws, '.git', 'info', 'exclude')]) {
    assert.equal(sent(file), true, file);
  }
  for (const file of [path.join(dirs.data, 'memoryx.md'), path.join(ws, 'people', 'sam', 'notes', 'idea.md'), path.join(dirs.work, 'context', 'a.md')]) assert.equal(sent(file), false, file);
});

// ---------- inside hook.js ----------
test('through hook.js precheck: a refused step exits 2 with the sentence and takes no check snapshot', LONG, async () => {
  const dirs = orbSetup({ AIDINAL_CHECKS: '["npm test"]' });
  const fake = path.join(dirs.root, 'fake-memory.json');
  setFake(fake, 3000);
  const env = { ...dirs.env, AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: fake };
  const repo = h.gitRepo();
  const call = base('PreToolUse', dirs, { ...shell('npm test', 'toolu_q1'), cwd: repo.dir });
  const r = await run('precheck', call, env, ['gate=2']);
  assert.equal(r.code, 2);
  assert.match(r.err, /^Covort held this for 1 minute because this computer has 2\.9 GB of memory free and keeps 4 GB free, so it did not run\. Wait a few minutes/);
  assert.equal(fs.existsSync(path.join(dirs.orb, 'check-starts', 'toolu_q1.json')), false);
  writeConfig(dirs.data, { keepFreeGb: 1 });   // this computer's real memory has 2.5 GB free for a build
  assert.deepEqual(await run('precheck', call, { ...env, AIDINAL_SMOKE: '0' }, ['gate=2']), { code: 0, out: '', err: '' }, 'the made-up memory needs the self-check');
  setFake(fake, 9000);
  const t0 = Date.now();
  const ok = await run('precheck', base('PreToolUse', dirs, { ...shell('npm test', 'toolu_q2'), cwd: repo.dir }), env, ['gate=2']);
  assert.deepEqual(ok, { code: 0, out: '', err: '' });
  assert.ok(atomic.readJson(path.join(dirs.orb, 'check-starts', 'toolu_q2.json')).at >= t0, 'the snapshot is taken after the gate');
});

test('eight agents in hook processes at once against 4 GB free admit exactly the ones that fit half the keep line, oldest first', LONG, async () => {
  const dirs = orbSetup({ AIDINAL_ORB_ID: 'pc1_orb1' });
  writeConfig(dirs.data, { keepFreeGb: 4, maxWaitMin: 5 });
  const fake = path.join(dirs.root, 'fake-memory.json');
  setFake(fake, 4096);
  const env = { ...dirs.env, AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: fake };
  const ids = Array.from({ length: 8 }, (_, i) => `toolu_m${i}`);
  const exits = new Map();
  const runs = ids.map(id => runProcess('precheck', base('PreToolUse', dirs, agentCall(id)), env, ['gate=300']).then(r => exits.set(id, r)));
  const queued = () => ram.waiting(dirs.data, Date.now());
  assert.ok(await until(() => exits.size === 4 && queued().length === 4), `${exits.size} ran and ${queued().length} wait`);
  await sleepMs(2500);
  assert.equal(exits.size, 4, 'no fifth one runs while 4 GB is free and agents keep 2 GB free');
  assert.equal(memFiles(dirs.data, 'tickets').length, 4);
  const order = queued().map(w => w.id);
  assert.ok(queued().every(w => w.kind === 'agent' && w.orb === 'pc1_orb1'));
  setFake(fake, 5120);   // room for two more: the two oldest go
  assert.ok(await until(() => exits.size === 6));
  await sleepMs(2500);
  assert.deepEqual([exits.size, exits.has(order[0]), exits.has(order[1]), exits.has(order[2]), exits.has(order[3])], [6, true, true, false, false]);
  setFake(fake, 6144);
  await Promise.all(runs);
  for (const [id, r] of exits) assert.deepEqual(r, { code: 0, out: '', err: '' }, id);
  assert.deepEqual([memFiles(dirs.data, 'tickets').length, memFiles(dirs.data, 'waiting').length], [8, 0]);
});

test("four builds in hook processes at once with Sam's numbers at 10 GB free: exactly one goes alone, the rest wait their turn", LONG, async () => {
  const dirs = orbSetup({ AIDINAL_ORB_ID: 'pc1_orb1' });
  writeConfig(dirs.data, { ...SAM, maxWaitMin: 5 });
  const fake = path.join(dirs.root, 'fake-memory.json');
  setFake(fake, 10240);
  const env = { ...dirs.env, AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: fake };
  const ids = Array.from({ length: 4 }, (_, i) => `toolu_b${i}`);
  const exits = new Map();
  const runs = ids.map(id => runProcess('precheck', base('PreToolUse', dirs, shell('npm run build', id)), env, ['gate=300']).then(r => exits.set(id, r)));
  const queued = () => ram.waiting(dirs.data, Date.now());
  assert.ok(await until(() => exits.size === 1 && queued().length === 3), `${exits.size} ran and ${queued().length} wait`);
  await sleepMs(2500);
  assert.equal(exits.size, 1, 'one build alone while 10 GB is free and 8 GB is kept: the others wait for it');
  assert.deepEqual(memFiles(dirs.data, 'tickets').map(n => atomic.readJson(path.join(dirs.data, 'memory', 'tickets', n)).mb), [4096]);
  assert.ok(queued().every(w => w.kind === 'build'));
  setFake(fake, 24576);   // room for every one on the keep line: 24576 - 4 x 4096 = 8192
  await Promise.all(runs);
  for (const [id, r] of exits) assert.deepEqual(r, { code: 0, out: '', err: '' }, id);
  assert.deepEqual([memFiles(dirs.data, 'tickets').length, memFiles(dirs.data, 'waiting').length], [4, 0]);
});

// ---------- the bench ----------
// The precheck as it was before the gate (the commit CTG was built from), against the gate's light path and its heavy
// path with memory to spare, run in turn 20 times each so a busy computer slows all of them alike.
const BEFORE = 'b82323b';
const BEFORE_FILES = ['hook.js', 'lib/atomic.js', 'lib/bg-output.js', 'lib/hook-checks.js', 'lib/hook-prewrite.js', 'lib/hook-run.js', 'lib/paths.js', 'lib/redact.js', 'lib/step-words.js'];

function beforeHook() {
  const dir = tempDir('before');
  for (const f of BEFORE_FILES) {
    const r = spawnSync('git', ['-C', ROOT, 'show', `${BEFORE}:${f}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * MB });
    if (r.status !== 0) return null;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), r.stdout);
  }
  return { hook: path.join(dir, 'hook.js'), args: [] };
}

const median = xs => { const s = [...xs].sort((a, b) => a - b); const mid = s.length / 2; return Math.round(((s[Math.floor(mid - 0.5)] + s[Math.ceil(mid - 0.5)]) / 2) * 10) / 10; };
const BENCH_NOISE_MS = 5;
const BENCH_BUSY_MS = 460;   // twice the 230 ms one precheck took on this computer when the brief was written
const clearTickets = data => { for (const n of memFiles(data, 'tickets')) fs.rmSync(path.join(data, 'memory', 'tickets', n)); };

// Each new run is compared with the old run just before it, so a busy computer slows both alike; the median of those
// differences is the cost the gate adds.
test('the bench: a light command within 10 ms of the old precheck, a heavy one with memory to spare within 20 ms', { timeout: 300000 }, t => {
  const dirs = orbSetup();
  writeConfig(dirs.data, {});
  const fake = path.join(dirs.root, 'fake-memory.json');
  setFake(fake, 20000);
  const env = { ...dirs.env, AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: fake };
  const before = beforeHook();
  if (!before) { t.skip(`${BEFORE} is not in this repo, so there is no old precheck to compare with`); return; }
  const light = JSON.stringify(base('PreToolUse', dirs, shell('git status', 'toolu_b1')));
  const heavy = JSON.stringify(base('PreToolUse', dirs, shell('npm test', 'toolu_b2')));
  const time = (hook, args, input) => {
    const t0 = performance.now();
    const r = spawnSync(process.execPath, [hook, 'precheck', ...args], { input, env, windowsHide: true });
    const ms = performance.now() - t0;
    assert.equal(r.status, 0, String(r.stderr));
    return ms;
  };
  time(HOOK, GATE, heavy);   // the memory folders exist from here on, as they do after the first heavy step
  const runs = { oldLight: [], newLight: [], oldHeavy: [], newHeavy: [] };
  for (let i = 0; i < 20; i++) {
    runs.oldLight.push(time(before.hook, before.args, light));
    runs.newLight.push(time(HOOK, GATE, light));
    clearTickets(dirs.data);
    runs.oldHeavy.push(time(before.hook, before.args, heavy));
    runs.newHeavy.push(time(HOOK, GATE, heavy));
  }
  const m = Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, median(v)]));
  const added = {
    light: median(runs.newLight.map((ms, i) => ms - runs.oldLight[i])),
    heavy: median(runs.newHeavy.map((ms, i) => ms - runs.oldHeavy[i])),
  };
  // The old precheck does the same work for both inputs, so the same median for its two runs side by side should be
  // about 0: when it is not, the computer is too busy for the bench to tell a few milliseconds apart.
  const noise = Math.abs(median(runs.oldHeavy.map((ms, i) => ms - runs.oldLight[i])));
  t.diagnostic(`medians in ms: ${JSON.stringify(m)}; added by the gate, median of paired runs: ${JSON.stringify(added)}; noise ${noise} ms`);
  assert.equal(memFiles(dirs.data, 'tickets').length, 1, 'the heavy runs went through the gate');
  if (noise > BENCH_NOISE_MS) { t.skip(`this computer is too busy for a fair bench: the same old precheck measured ${noise} ms apart from itself`); return; }
  if (m.oldLight > BENCH_BUSY_MS) { t.skip(`this computer is too busy for a fair bench: the old precheck took ${m.oldLight} ms, and file work slows with it`); return; }
  assert.ok(added.light <= 10, `a light command added ${added.light} ms (${m.newLight} ms against ${m.oldLight} ms)`);
  assert.ok(added.heavy <= 20, `a heavy one added ${added.heavy} ms (${m.newHeavy} ms against ${m.oldHeavy} ms)`);
});
