'use strict';
// The launchers find their own folder, and the watchdog's -Plan mode only looks.
// aidinal.vbs, aidinal-quiet.vbs and watchdog.vbs build every path from WScript.ScriptFullName; with /plan they
// print what they would run and stop. watchdog.ps1 -Plan prints JSON and starts, writes and calls nothing; it
// finds Node in the portable folder, then on PATH, and counts an electron.exe under this repo's node_modules as
// running. Every file is checked for that shape before it is run, so a launcher without the switch never runs here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const WINDOWS = process.platform === 'win32';
const SYSTEM_ROOT = process.env.SystemRoot || process.env.SYSTEMROOT || '';
const SYSTEM32 = path.join(SYSTEM_ROOT, 'System32');
const CSCRIPT = path.join(SYSTEM32, 'cscript.exe');
const POWERSHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const LAUNCHERS = ['aidinal.vbs', 'aidinal-quiet.vbs', 'watchdog.vbs'];
const ELECTRON = ['node_modules', 'electron', 'dist', 'electron.exe'];
const SIDE_EFFECTS = ['started.marker', path.join('box', 'heartbeat.txt'), path.join('box', 'watchdog.log'), path.join('box', 'runner.log')];
const RUN_TIMEOUT_MS = 60000;
const TEST_TIMEOUT_MS = 300000;
const MARKER_WAIT_MS = 1500;
const CAN_RUN = WINDOWS && Boolean(SYSTEM_ROOT) && fs.existsSync(CSCRIPT) && fs.existsSync(POWERSHELL);

const PLAN_SWITCH = /WScript\.Arguments\.Named\.Exists\("plan"\)/i;
const VBS_ACTION = /\.Run\b|\bMsgBox\b/i;
const PS_PLAN_BLOCK = /if\s*\(\s*\$Plan\s*\)/i;
const PS_SIDE_EFFECT = /\b(Start-Process|Invoke-RestMethod|Invoke-WebRequest|Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Copy-Item|Move-Item)\b/i;

// A stand-in for aidinal-quiet.vbs: if anything runs it, it leaves started.marker next to itself.
const FAKE_QUIET_LAUNCHER = [
  'Set fso = CreateObject("Scripting.FileSystemObject")',
  'fso.CreateTextFile(fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "started.marker"), True).Close',
  '',
].join('\r\n');

const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function assertPlanFirst(file, src) {
  const plan = src.search(PLAN_SWITCH);
  assert.notEqual(plan, -1, `${file} needs a /plan switch that only prints`);
  const action = src.search(VBS_ACTION);
  assert.ok(action > plan, `${file} must answer /plan before it runs or shows anything`);
}

function assertWatchdogAnswersFirst(src) {
  assert.match(src, /param\s*\(\s*\[switch\]\s*\$Plan\s*\)/i, 'watchdog.ps1 needs a -Plan switch');
  const code = src.split(/\r?\n/).filter(line => !/^\s*#/.test(line)).join('\n');
  const block = code.search(PS_PLAN_BLOCK);
  assert.notEqual(block, -1, 'watchdog.ps1 needs an if ($Plan) block');
  const exit = code.slice(block).search(/\bexit\b/i);
  assert.notEqual(exit, -1, 'the plan block must exit');
  const effect = code.search(PS_SIDE_EFFECT);
  assert.ok(effect === -1 || effect > block + exit, 'the plan must exit before the script starts, writes or calls anything');
}

function tempDir(t, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal ${label} `));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  return dir;
}

// ---- the launchers

test('each launcher builds its paths from WScript.ScriptFullName and names no folder', () => {
  for (const file of LAUNCHERS) {
    const src = read(file);
    assert.match(src, /GetParentFolderName\(\s*WScript\.ScriptFullName\s*\)/i, `${file} must find its own folder`);
    assert.doesNotMatch(src, /[A-Za-z]:\\/, `${file} must not hold an absolute path`);
    // Built at run time, so this file does not read as a user path itself.
    assert.ok(!src.toLowerCase().includes(['', 'users', ''].join('\\')), `${file} must not name a user folder`);
    assertPlanFirst(file, src);
  }
});

function runVbsPlan(file) {
  const r = spawnSync(CSCRIPT, ['//nologo', file, '/plan'], { encoding: 'utf8', windowsHide: true, timeout: RUN_TIMEOUT_MS });
  assert.equal(r.status, 0, `${path.basename(file)} /plan failed: ${r.stderr || r.error}`);
  const lines = r.stdout.split(/\r?\n/).filter(Boolean);
  const value = prefix => (lines.find(line => line.startsWith(prefix)) || '').slice(prefix.length);
  return { cwd: value('cwd '), run: value('run '), lines };
}

test('with /plan each launcher prints its own folder and what it would run, wherever it is', { skip: !CAN_RUN, timeout: TEST_TIMEOUT_MS }, t => {
  const app = path.join(tempDir(t, 'launch'), 'Aidinal Copy');
  fs.mkdirSync(app);
  for (const file of LAUNCHERS) {
    assertPlanFirst(file, read(file));
    fs.copyFileSync(path.join(ROOT, file), path.join(app, file));
  }
  const electron = path.join(app, ...ELECTRON);
  const expected = {
    'aidinal.vbs': `"${electron}" "${app}"`,
    'aidinal-quiet.vbs': `"${electron}" "${app}" --background`,
    'watchdog.vbs': `"${POWERSHELL}" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${path.join(app, 'watchdog.ps1')}"`,
  };
  for (const file of LAUNCHERS) {
    const plan = runVbsPlan(path.join(app, file));
    assert.ok(samePath(plan.cwd, app), `${file} said cwd ${plan.cwd}`);
    assert.equal(plan.run.toLowerCase(), expected[file].toLowerCase(), `${file} would run the wrong thing`);
  }
  assert.deepEqual(fs.readdirSync(app).sort(), [...LAUNCHERS].sort(), 'a plan run leaves nothing behind');
});

// ---- watchdog.ps1 -Plan

test('watchdog.ps1 has a -Plan switch that answers before it starts, writes or calls anything', () => {
  assertWatchdogAnswersFirst(read('watchdog.ps1'));
});

function makeRoot(base, name) {
  const root = path.join(base, name);
  fs.mkdirSync(path.join(root, 'box'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'watchdog.ps1'), path.join(root, 'watchdog.ps1'));
  fs.writeFileSync(path.join(root, 'aidinal-quiet.vbs'), FAKE_QUIET_LAUNCHER);
  return root;
}

// The child sees only the folders the test gives it: a made-up LOCALAPPDATA, and Windows' own folders on PATH.
function planEnv(localAppData, pathDirs) {
  const kept = Object.entries(process.env).filter(([key]) => !/^(path|localappdata|psmodulepath)$/i.test(key));
  const system = [SYSTEM32, SYSTEM_ROOT, path.dirname(POWERSHELL)];
  return { ...Object.fromEntries(kept), LOCALAPPDATA: localAppData, Path: [...pathDirs, ...system].join(';') };
}

function runPlan(root, { localAppData, pathDirs = [] }) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'watchdog.ps1'), '-Plan'];
  const r = spawnSync(POWERSHELL, args, { encoding: 'utf8', windowsHide: true, timeout: RUN_TIMEOUT_MS, env: planEnv(localAppData, pathDirs) });
  assert.equal(r.status, 0, `watchdog -Plan failed: ${r.stderr || r.error}`);
  try {
    return JSON.parse(r.stdout);
  } catch {
    return assert.fail(`watchdog -Plan did not print JSON: ${r.stdout}`);
  }
}

async function assertNothingStarted(root) {
  await sleep(MARKER_WAIT_MS);
  for (const file of SIDE_EFFECTS) assert.equal(fs.existsSync(path.join(root, file)), false, `the plan left ${file}`);
}

test('the stand-in launcher really leaves a marker when it runs, so its absence means something', { skip: !CAN_RUN, timeout: TEST_TIMEOUT_MS }, t => {
  const root = makeRoot(tempDir(t, 'marker'), 'repo');
  const r = spawnSync(CSCRIPT, ['//nologo', path.join(root, 'aidinal-quiet.vbs')], { encoding: 'utf8', windowsHide: true, timeout: RUN_TIMEOUT_MS });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(root, 'started.marker')), true);
});

test('watchdog -Plan finds Node in the portable folder first, then on PATH, and says when there is none', { skip: !CAN_RUN, timeout: TEST_TIMEOUT_MS }, async t => {
  assertWatchdogAnswersFirst(read('watchdog.ps1'));
  const base = tempDir(t, 'watchdog');
  const root = makeRoot(base, 'repo');
  const local = path.join(base, 'local');
  const portable = path.join(local, 'Programs', 'node', 'node.exe');
  const bin = path.join(base, 'bin');
  fs.mkdirSync(path.dirname(portable), { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(portable, 'a made-up node for the plan to find');
  fs.writeFileSync(path.join(bin, 'node.exe'), 'a made-up node for the plan to find');

  const both = runPlan(root, { localAppData: local, pathDirs: [bin] });
  assert.equal(both.plan, true);
  assert.ok(samePath(both.root, root), `root was ${both.root}`);
  assert.equal(both.node.from, 'portable');
  assert.ok(samePath(both.node.path, portable), `node was ${both.node.path}`);

  fs.rmSync(portable);
  const onPath = runPlan(root, { localAppData: local, pathDirs: [bin] });
  assert.equal(onPath.node.from, 'path');
  assert.ok(samePath(onPath.node.path, path.join(bin, 'node.exe')), `node was ${onPath.node.path}`);

  const none = runPlan(root, { localAppData: local });
  assert.deepEqual(none.node, { path: null, from: 'none' });
  await assertNothingStarted(root);
});

async function whileRunning(exe, work) {
  const child = spawn(exe, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });
  const exited = new Promise(resolve => child.once('exit', resolve));
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  try {
    return work();
  } finally {
    child.kill();
    await exited;
  }
}

test("watchdog -Plan counts an electron.exe under this repo's node_modules as running, and one next door as not", { skip: !CAN_RUN, timeout: TEST_TIMEOUT_MS }, async t => {
  assertWatchdogAnswersFirst(read('watchdog.ps1'));
  const base = tempDir(t, 'watchdog');
  const root = makeRoot(base, 'repo');
  const local = path.join(base, 'local');
  fs.mkdirSync(local);
  const nextDoor = path.join(base, 'repo-wt', ...ELECTRON);
  const mine = path.join(root, ...ELECTRON);
  fs.mkdirSync(path.dirname(nextDoor), { recursive: true });
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.copyFileSync(process.execPath, nextDoor);   // a real program named electron.exe, started hidden by this test only

  const idle = runPlan(root, { localAppData: local });
  assert.deepEqual(idle.app, { running: false, stopped: false, action: 'start' });

  const beside = await whileRunning(nextDoor, () => runPlan(root, { localAppData: local }));
  assert.equal(beside.app.running, false, 'repo-wt is not repo, even though its name starts the same');

  fs.renameSync(nextDoor, mine);
  const running = await whileRunning(mine, () => runPlan(root, { localAppData: local }));
  assert.deepEqual(running.app, { running: true, stopped: false, action: 'none' });
  await assertNothingStarted(root);
});

test('watchdog -Plan prints plain ASCII JSON even when the folder name is not ASCII', { skip: !CAN_RUN, timeout: TEST_TIMEOUT_MS }, async t => {
  assertWatchdogAnswersFirst(read('watchdog.ps1'));
  const base = tempDir(t, 'watchdog');
  const root = makeRoot(base, 'Aidinal Caf\u{E9} \u{17B}\u{F3}\u{142}w');
  const local = path.join(base, 'local');
  fs.mkdirSync(local);
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'watchdog.ps1'), '-Plan'];
  const r = spawnSync(POWERSHELL, args, { encoding: 'utf8', windowsHide: true, timeout: RUN_TIMEOUT_MS, env: planEnv(local, []) });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^[\x20-\x7E]+$/, 'the plan is one line of plain ASCII');
  assert.ok(samePath(JSON.parse(r.stdout).root, root), `root was ${JSON.parse(r.stdout).root}`);
  await assertNothingStarted(root);
});

test('watchdog -Plan leaves a stopped app alone and reports waiting tickets without working them', { skip: !CAN_RUN, timeout: TEST_TIMEOUT_MS }, async t => {
  assertWatchdogAnswersFirst(read('watchdog.ps1'));
  const base = tempDir(t, 'watchdog');
  const root = makeRoot(base, 'repo');
  const local = path.join(base, 'local');
  const portable = path.join(local, 'Programs', 'node', 'node.exe');
  fs.mkdirSync(path.dirname(portable), { recursive: true });
  fs.writeFileSync(portable, 'a made-up node for the plan to find');
  fs.mkdirSync(path.join(root, 'box', 'tickets'));
  fs.writeFileSync(path.join(root, 'box', 'tickets', 'ticket-1.json'), '{}');
  fs.writeFileSync(path.join(root, 'stopped.flag'), '');

  const stopped = runPlan(root, { localAppData: local });
  assert.deepEqual(stopped.app, { running: false, stopped: true, action: 'none' });
  assert.equal(stopped.students.tickets, 1);
  assert.equal(stopped.students.paused, false);
  assert.equal(stopped.students.action, 'start');

  fs.writeFileSync(path.join(root, 'box', 'paused.flag'), '');
  const paused = runPlan(root, { localAppData: local });
  assert.equal(paused.students.paused, true);
  assert.equal(paused.students.action, 'none');
  await assertNothingStarted(root);
});
