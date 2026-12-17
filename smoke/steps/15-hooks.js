'use strict';
// The hook settings orbs start with (formats.md, Generated hook settings): the file on disk is the one the app builds
// now, every hook is in exec form with a program that is there, hook.js runs on every step word, the precheck that
// takes a check's snapshot first is synchronous with no onFailure (with memory.hold on it is the memory gate too: it
// runs on Agent, Task and Workflow as well, with gate=<longest wait> and a timeout a minute past it, lib/hook-ram.js), and the status line's node is the hooks' own. Then
// hook.js runs once, as Claude Code's SessionStart would run it, in a temp orb folder: it writes session.json and its
// event line, and never the board or a state word, which belong to the main process. Nothing here starts Claude Code,
// so the step runs the same with the real one.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const HOOK_MS = 30000;
const STEP_WORDS = Object.freeze(['pre', 'precheck', 'prewrite', 'post', 'fail', 'stopfail', 'notify', 'session', 'substart', 'substop', 'task', 'prompt', 'stop']);
const PRECHECK = Object.freeze({ event: 'PreToolUse', matcher: 'Bash|PowerShell', timeout: 60 });
const GATE_MATCHER = 'Bash|PowerShell|Agent|Task|Workflow';
// Inherited settings that would point hook.js at the app's own orb, board or checks.
const DROP = /^(AIDINAL_\w*|CLAUDE_\w*|ELECTRON_RUN_AS_NODE)$/i;

/**
 * The precheck the settings must hold for this config: the plain one with memory.hold off, else the memory gate's.
 * @param {object} config
 * @param {string} root the app folder
 * @returns {{event: string, matcher: string, timeout: number, words: string[]}}
 */
function precheckWanted(config, root) {
  const ram = require(path.join(root, 'lib', 'hook-ram.js'));
  const words = ram.gateArgs(config);
  if (!words.length) return { ...PRECHECK, words: [] };
  return { event: PRECHECK.event, matcher: GATE_MATCHER, timeout: ram.gateTimeoutS(config), words };
}

/**
 * Why a precheck hook is not the one this config wants, or '' when it is.
 * @param {{event: string, matcher: string, hook: object}} pre
 * @param {object} config
 * @param {string} root
 * @returns {string}
 */
function precheckProblem(pre, config, root) {
  const want = precheckWanted(config, root);
  if (!pre) return 'There is no precheck hook.';
  const sync = pre.hook.async !== true && pre.hook.onFailure === undefined;
  const words = JSON.stringify(pre.hook.args.slice(2)) === JSON.stringify(want.words);
  if (pre.event === want.event && pre.matcher === want.matcher && pre.hook.timeout === want.timeout && sync && words) return '';
  return `The precheck is ${pre.event} ${pre.matcher} ${pre.hook.timeout} s ${JSON.stringify(pre.hook.args.slice(2))}, not the synchronous ${want.matcher} hook of ${want.timeout} s ${JSON.stringify(want.words)} the settings name.`;
}

const everyHook = settings => Object.entries(settings.hooks || {})
  .flatMap(([event, groups]) => groups.flatMap(g => g.hooks.map(hook => ({ event, matcher: g.matcher, hook }))));

function checkSettings(h) {
  const { ctx } = h;
  const file = ctx.generated.settings;
  h.assert(file && fs.existsSync(file), 'The hook settings were not written.');
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hookSettings = require(path.join(ctx.ROOT, 'lib', 'hook-settings.js'));
  const now = hookSettings.build({ root: ctx.ROOT, tools: ctx.tools, dataDir: ctx.dataDir, config: ctx.config, smoke: true });
  h.assert(JSON.stringify(settings) === JSON.stringify(now), 'The hook settings on disk are not the ones the app builds now.');
  const all = everyHook(settings);
  for (const { event, hook } of all) {
    h.assert(hook.type === 'command' && path.isAbsolute(hook.command) && fs.existsSync(hook.command), `A ${event} hook runs a program that is not there: ${hook.command}.`);
    h.assert(Array.isArray(hook.args) && hook.args.length > 0 && typeof hook.timeout === 'number', `A ${event} hook is not in exec form.`);
  }
  const hookJs = path.join(ctx.ROOT, 'hook.js');
  const nodeHooks = all.filter(x => x.hook.command === ctx.tools.node);
  h.assert(nodeHooks.every(x => x.hook.args[0] === hookJs), 'A hook that runs Node does not run hook.js.');
  const words = new Set(nodeHooks.map(x => x.hook.args[1]));
  const missing = STEP_WORDS.filter(w => !words.has(w));
  h.assert(!missing.length, `hook.js does not run on ${missing.join(', ')}.`);
  const pre = all.find(x => x.hook.args[1] === 'precheck');
  const problem = precheckProblem(pre, ctx.config, ctx.ROOT);
  h.assert(!problem, problem);
  return { settings, all, words };
}

// The status line is node "<root>/lib/statusline.js", which cmd, PowerShell and Bash read alike, and the node an orb
// finds first is the hooks' own: lib/launch.js puts its folder first on every orb's Path.
function checkStatusLine(h, settings) {
  const { ctx } = h;
  const want = `node "${path.join(ctx.ROOT, 'lib', 'statusline.js').split(path.sep).join('/')}"`;
  if (ctx.config.orb.statusLine === false) {
    h.assert(!settings.statusLine, 'The status line is on although the settings turn it off.');
    return 'The status line is off in the settings.';
  }
  h.assert(settings.statusLine && settings.statusLine.type === 'command' && settings.statusLine.command === want, `The status line runs ${JSON.stringify(settings.statusLine)}, not ${want}.`);
  const launch = require(path.join(ctx.ROOT, 'lib', 'launch.js'));
  const first = launch.buildEnv({ base: process.env, tools: ctx.tools }).Path.split(';')[0];
  const found = first ? path.join(first, 'node.exe') : '';
  h.assert(found && found.toLowerCase() === path.resolve(ctx.tools.node).toLowerCase(), `An orb finds ${found || 'no folder'} first on its Path, not the hooks' own Node ${ctx.tools.node}.`);
  return `The status line runs ${want}, and the first node on an orb's Path is the hooks' own.`;
}

function runHook(node, args, env, input) {
  return new Promise(resolve => {
    let out = '', err = '', timer = null;
    const child = spawn(node, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const end = r => { clearTimeout(timer); resolve({ out, err, ...r }); };
    timer = setTimeout(() => { child.kill(); end({ code: null, timedOut: true }); }, HOOK_MS);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => end({ code: null, err: e.message }));
    child.on('close', code => end({ code }));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

// hook.js session in a temp orb folder, with a board and a state file named, to show it writes neither.
async function sessionHook(h) {
  const { ctx } = h;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p11-hooks-'));
  try {
    const orb = path.join(dir, 'orb');
    fs.mkdirSync(orb);
    const named = { board: path.join(dir, 'board.json'), state: path.join(dir, 'orb.state') };
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !DROP.test(k)));
    const env = { ...base, AIDINAL_ORB_DIR: orb, AIDINAL_BOARD: named.board, AIDINAL_ORB_STATE: named.state, AIDINAL_ORB_KEY: 'sonnet#1' };
    const input = { hook_event_name: 'SessionStart', session_id: 'smoke-session-1', transcript_path: path.join(dir, 'smoke-session-1.jsonl'), cwd: dir, source: 'startup' };
    const r = await runHook(ctx.tools.node, [path.join(ctx.ROOT, 'hook.js'), 'session'], env, input);
    h.assert(r.code === 0, `hook.js session ended with ${r.timedOut ? 'no answer in time' : `code ${r.code}`}: ${r.err.trim()}`);
    const session = JSON.parse(fs.readFileSync(path.join(orb, 'session.json'), 'utf8'));
    h.assert(session.v === 1 && session.session === 'smoke-session-1' && session.source === 'startup' && Number.isFinite(session.at), `session.json holds ${JSON.stringify(session)}.`);
    const lines = fs.readFileSync(path.join(orb, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    h.assert(lines.length === 1 && lines[0].e === 'session' && lines[0].session === 'smoke-session-1' && lines[0].tp === input.transcript_path, `The session hook wrote ${JSON.stringify(lines)}.`);
    h.assert(!fs.existsSync(named.board) && !fs.existsSync(named.state), 'hook.js wrote the board or a state word, which only the main process writes now.');
    return 'hook.js session wrote session.json and one session line, and no board or state word.';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = {
  precheckWanted, precheckProblem,
  timeout: 60000,
  async run(h) {
    const { settings, all, words } = checkSettings(h);
    h.note(`The hook settings hold ${all.length} hooks in exec form, and hook.js runs on ${words.size} step words.`);
    h.note(checkStatusLine(h, settings));
    h.note(await sessionHook(h));
  },
};
