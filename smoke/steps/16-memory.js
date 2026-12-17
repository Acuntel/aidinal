'use strict';
// The memory gate end to end, with made-up free memory (tools/smoke.js names it in AIDINAL_FAKE_MEMORY, inside the
// temp folder; lib/hook-ram.js reads it only with AIDINAL_SMOKE=1). With plenty free, a heavy command's precheck runs at
// once. With little free, a heavy one waits in its own hook.js process and the app counts it (ctx.memory.now().waiting,
// holding), a light one still runs at once, and an orb's fresh start is held with its sentence; once memory frees, the
// waiting hook runs and its place in the queue goes. The made-up memory is set back to plenty after, whatever happened.
// Nothing here starts Claude Code or a build: hook.js is given the hook input Claude Code would give.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HOOK_MS = 60000;
const QUICK_MS = 15000;
const SAMPLE_WAIT_MS = 10000;
const GATE_S = 120;                     // longer than every wait here, so a busy computer never lets the held one go early
const MB_PER_GB = 1024;
const HELD_ORB = 'smoke-memory-orb';
// Inherited settings that would point hook.js at the app's own orb, board or checks.
const DROP = /^(AIDINAL_\w*|CLAUDE_\w*|ELECTRON_RUN_AS_NODE)$/i;

const writeFake = (file, freeMb, totalMb) => fs.writeFileSync(file, JSON.stringify({ freeMb, totalMb }));

function startHook(node, root, env, input) {
  let err = '', timer = null;
  const child = spawn(node, [path.join(root, 'hook.js'), 'precheck', `gate=${GATE_S}`], { env, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  const done = new Promise(resolve => {
    const end = r => { clearTimeout(timer); resolve({ err, ...r }); };
    timer = setTimeout(() => { child.kill(); end({ code: null, timedOut: true }); }, HOOK_MS);
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => end({ code: null, err: e.message }));
    child.on('close', code => end({ code }));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(input));
  return { child, done };
}

const call = (id, tool, command, cwd) => ({ hook_event_name: 'PreToolUse', session_id: 'smoke-memory', tool_name: tool, tool_input: { command }, tool_use_id: id, cwd });

async function quick(h, hook, what) {
  const t0 = Date.now();
  const r = await hook.done;
  h.assert(r.code === 0, `${what} ended with ${r.timedOut ? 'no answer in time' : `code ${r.code}`}: ${String(r.err).trim()}`);
  h.assert(Date.now() - t0 < QUICK_MS, `${what} took ${Date.now() - t0} ms, so it waited.`);
  return Date.now() - t0;
}

async function run(h) {
  const { ctx } = h;
  const fake = process.env.AIDINAL_FAKE_MEMORY;
  h.assert(fake && fs.existsSync(fake), 'The self-check runs without made-up free memory (AIDINAL_FAKE_MEMORY), so the memory step cannot run.');
  const ram = require(path.join(ctx.ROOT, 'lib', 'hook-ram.js'));
  const plenty = JSON.parse(fs.readFileSync(fake, 'utf8'));
  const settings = ram.settingsOf(ctx.config, plenty.totalMb);
  h.assert(settings.hold === true, 'The self-check config has the memory hold off, so the gate is not proved.');
  h.assert(ctx.memory && typeof ctx.memory.now === 'function' && typeof ctx.memory.admitOrb === 'function', 'The app has no ctx.memory.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-memory-'));
  let held = null;
  try {
    const orb = path.join(dir, 'orb');
    fs.mkdirSync(orb);
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !DROP.test(k)));
    const env = { ...base, AIDINAL_SMOKE: '1', AIDINAL_FAKE_MEMORY: fake, AIDINAL_DATA: ctx.dataDir, AIDINAL_ORB_DIR: orb, AIDINAL_ORB_ID: 'smoke-memory' };
    const node = ctx.tools.node;
    const ms = await quick(h, startHook(node, ctx.ROOT, env, call('toolu_smk_plenty', 'Bash', 'npm test', dir)), 'A heavy command with memory to spare');
    h.note(`With ${ram.says.gb(plenty.freeMb)} GB free a heavy command's precheck ran in ${ms} ms.`);

    const lowMb = Math.max(0, settings.keepFreeMb - MB_PER_GB);
    writeFake(fake, lowMb, plenty.totalMb);
    held = startHook(node, ctx.ROOT, env, call('toolu_smk_low', 'Bash', 'npm run build', dir));
    await h.until(() => ram.waiting(ctx.dataDir, Date.now()).some(w => w.id === 'toolu_smk_low'), { timeout: QUICK_MS, what: 'the heavy command to take its place in the queue' });
    await quick(h, startHook(node, ctx.ROOT, env, call('toolu_smk_light', 'Bash', 'git status', dir)), 'A light command while memory is low');
    await quick(h, startHook(node, ctx.ROOT, env, call('toolu_smk_stop', 'PowerShell', 'Stop-Process -Name nothing-here', dir)), 'A command that frees memory');
    const seen = await h.until(() => { const now = ctx.memory.now(); return now.holding && now.waiting >= 1 ? now : null; }, { timeout: SAMPLE_WAIT_MS, what: 'the app to count the waiting command' });
    h.note(`With ${ram.says.gb(lowMb)} GB free and ${ram.says.gb(settings.keepFreeMb)} GB kept free the app holds, and ${seen.waiting} waits.`);
    const orbHeld = ctx.memory.admitOrb({ orbId: HELD_ORB, key: HELD_ORB });
    h.assert(orbHeld.ok === false && /Covort starts Claude Code here when memory frees up/.test(String(orbHeld.say)), `A fresh orb start was not held: ${JSON.stringify(orbHeld)}.`);
    h.assert(held.child.exitCode === null, 'The heavy command did not wait while memory was low.');

    writeFake(fake, plenty.freeMb, plenty.totalMb);
    const t0 = Date.now();
    const freed = await held.done;
    h.assert(freed.code === 0, `The heavy command ended with code ${freed.code} once memory freed: ${String(freed.err).trim()}`);
    h.assert(!ram.waiting(ctx.dataDir, Date.now()).some(w => w.id === 'toolu_smk_low'), 'The heavy command kept its place in the queue after it ran.');
    h.note(`Once memory freed the waiting command ran ${Date.now() - t0} ms later; a light command and a stop never waited.`);
  } finally {
    writeFake(fake, plenty.freeMb, plenty.totalMb);
    if (held && held.child.exitCode === null) held.child.kill();
    fs.rmSync(path.join(ctx.dataDir, 'memory', 'waiting', `orb-${HELD_ORB}.json`), { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { timeout: 120000, run };
