'use strict';
// lib/launch.js: the program, args, folder and clean environment an orb or the main orb starts with.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const launch = require('../lib/launch');
const paths = require('../lib/paths');
const configLib = require('../lib/config');
const cfg = require('../models.json');
const hubFake = require('./launch.hub-fake');

const DATA = path.join('D:', 'data', 'aidinal');
const WORK = path.join('D:', 'work');
const TOOLS = { claude: path.join('D:', 'bin', 'claude.exe'), node: path.join('D:', 'node', 'node.exe'), nodeDir: path.join('D:', 'node'), powershell: path.join('D:', 'ps', 'powershell.exe'), pathVar: 'REG1;REG2' };
const SMOKE_CONFIG = path.join(os.tmpdir(), 'aidinal-p01-smoke-claude');
const base = configLib.validate({}).config;
const CONFIG = { ...base, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, computer: 'sampc7f3a' };
const ORB_ID = 'sampc7f3a_mb2k1x9z_4c1a';
const REC = { key: 'sonnet#1', orbId: ORB_ID, dir: path.join(DATA, 'orbs', ORB_ID), boardName: 'Sonnet', session: '', triedResume: false };
const FILES = { settings: path.join(DATA, 'generated', 'claude-settings.json'), rules: path.join(DATA, 'generated', 'style.md'), data: DATA };
const INHERITED = {
  Path: 'old', SystemRoot: 'C:\\Windows', KEEP_ME: 'yes',
  CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SSE_PORT: '1', CLAUDE_AGENT_SDK_VERSION: '1', CLAUDE_CONFIG_DIR: 'other',
  ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', CODEX_HOME: 'c',
  AIDINAL_PORT: '1', AIDINAL_TOKEN: 't', AIDINAL_NO_WINDOW: '1', AIDINAL_SMOKE: '0', AIDINAL_SMOKE_DIR: 'd', AIDINAL_STATE: 's', AIDINAL_ORB_KEY: 'old', AIDINAL_HUB: '1',
  ELECTRON_RUN_AS_NODE: '1', WT_SESSION: 'w', TERM_PROGRAM: 'vscode',
};
const DROPPED = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_AGENT_SDK_VERSION', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CODEX_HOME',
  'AIDINAL_PORT', 'AIDINAL_TOKEN', 'AIDINAL_NO_WINDOW', 'AIDINAL_SMOKE', 'AIDINAL_SMOKE_DIR', 'AIDINAL_STATE', 'AIDINAL_HUB', 'ELECTRON_RUN_AS_NODE', 'WT_SESSION', 'TERM_PROGRAM'];

const spec = (over = {}) => launch.spawnSpec({ model: 'sonnet', cfg, config: CONFIG, tools: TOOLS, rec: REC, files: FILES, workdir: WORK, extraEnv: {}, smoke: false, baseEnv: INHERITED, ...over });
const after = (args, flag) => args[args.indexOf(flag) + 1];

test('buildEnv drops inherited Claude Code, Codex, Anthropic, terminal and Aidinal variables', () => {
  const env = launch.buildEnv({ base: INHERITED, tools: TOOLS });
  for (const k of DROPPED) assert.equal(env[k], undefined, k);
  assert.equal(env.KEEP_ME, 'yes');
  assert.equal(env.SystemRoot, 'C:\\Windows');
});

test('buildEnv names the found Git Bash for Claude Code, and drops an inherited one when none was found', () => {
  const bash = path.join('D:', 'git', 'bin', 'bash.exe');
  const inherited = { ...INHERITED, CLAUDE_CODE_GIT_BASH_PATH: path.join('E:', 'old', 'bash.exe') };
  assert.equal(launch.buildEnv({ base: inherited, tools: { ...TOOLS, gitBash: bash } }).CLAUDE_CODE_GIT_BASH_PATH, bash);
  assert.equal(launch.buildEnv({ base: inherited, tools: TOOLS }).CLAUDE_CODE_GIT_BASH_PATH, undefined);
});

test('buildEnv keeps ANTHROPIC_ variables only with keepAnthropicEnv', () => {
  const env = launch.buildEnv({ base: INHERITED, tools: TOOLS, keepAnthropicEnv: true });
  assert.equal(env.ANTHROPIC_API_KEY, 'k');
  assert.equal(env.ANTHROPIC_BASE_URL, 'u');
  assert.equal(env.CLAUDECODE, undefined);
});

test('buildEnv sets one Path, the Node folder first, then the found Path, and adds extra variables', () => {
  const env = launch.buildEnv({ base: { ...INHERITED, PATH: 'dup' }, tools: TOOLS, extra: { AIDINAL_HUB: '1', SKIP: undefined, PATH: 'no' } });
  assert.equal(env.Path, TOOLS.nodeDir + ';REG1;REG2');
  assert.equal(Object.keys(env).filter(k => k.toLowerCase() === 'path').length, 1);
  assert.equal(env.AIDINAL_HUB, '1');
  assert.equal('SKIP' in env, false);
});

test('an orb gets its own variables, FORCE_HYPERLINK, config.orb.env and the ctx.orbEnv results', () => {
  const config = { ...CONFIG, orb: { ...CONFIG.orb, env: { CLAUDE_NOTIFY_DRY: '1' } } };
  const s = spec({ config, extraEnv: { AIDINAL_SHIP_GATE: 'checks', AIDINAL_ORB_DIR: 'a part cannot move this' } });
  const e = s.env;
  // hook.js reads none of these any more, so launch no longer passes them; the owner is the person's id.
  for (const k of ['AIDINAL_ORB_STATE', 'AIDINAL_ORB_KEY', 'AIDINAL_BOARD']) assert.equal(e[k], undefined, k);
  assert.equal(e.AIDINAL_ORB_MODEL, 'Claude Sonnet 5.5');
  assert.equal(e.AIDINAL_ORB_ID, ORB_ID);
  assert.equal(e.AIDINAL_ORB_DIR, REC.dir);
  assert.equal(e.AIDINAL_DATA, DATA);
  assert.equal(e.AIDINAL_OWNER, 'sam');
  assert.deepEqual([e.AIDINAL_OWNER_NAME, e.AIDINAL_ORB_NAME], ['Sam', 'Sonnet'], 'the guard\'s sentences and its Approve window name the person and the orb');
  assert.equal(e.AIDINAL_DRIVE_LEASE, 'turn');
  assert.equal(e.FORCE_HYPERLINK, '1');
  assert.equal(e.TERM, 'xterm-256color');
  assert.equal(e.CLAUDE_NOTIFY_DRY, '1');
  assert.equal(e.AIDINAL_SHIP_GATE, 'checks');
  for (const k of DROPPED) if (!['AIDINAL_SMOKE', 'AIDINAL_SMOKE_DIR'].includes(k)) assert.equal(e[k], undefined, k);
  assert.equal(e.AIDINAL_GUARD_HEADLESS, undefined);
  assert.equal(e.CLAUDE_CODE_ENABLE_TODO_TOOLS, undefined);
});

test('the orb runs the found Claude Code with the generated settings and rules, in the work folder', () => {
  const s = spec();
  assert.equal(s.file, TOOLS.claude);
  assert.equal(s.cwd, WORK);
  assert.deepEqual(s.args, ['--model', 'claude-sonnet-5-5', '--dangerously-skip-permissions', '--settings', FILES.settings, '--append-system-prompt-file', FILES.rules]);
});

test('CLAUDE_CODE_ENABLE_TODO_TOOLS is set only when todoTools is on', () => {
  const on = { ...CONFIG, orb: { ...CONFIG.orb, todoTools: true } };
  assert.equal(spec({ config: on }).env.CLAUDE_CODE_ENABLE_TODO_TOOLS, '1');
  assert.equal(spec({ extraEnv: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' } }).env.CLAUDE_CODE_ENABLE_TODO_TOOLS, undefined);
});

test('--setting-sources project,local when user settings are off, and always in the self-check', () => {
  assert.equal(spec().args.includes('--setting-sources'), false);
  const off = { ...CONFIG, orb: { ...CONFIG.orb, userSettings: false } };
  assert.equal(after(spec({ config: off }).args, '--setting-sources'), 'project,local');
  const smoke = spec({ smoke: true, baseEnv: { ...INHERITED, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG } });
  assert.equal(after(smoke.args, '--setting-sources'), 'project,local');
});

test('only the self-check sets AIDINAL_GUARD_HEADLESS=1 and the temp CLAUDE_CONFIG_DIR', () => {
  const s = spec({ smoke: true, baseEnv: { ...INHERITED, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG } });
  assert.equal(s.env.AIDINAL_GUARD_HEADLESS, '1');
  assert.equal(s.env.CLAUDE_CONFIG_DIR, SMOKE_CONFIG);
  assert.equal(s.env.DISABLE_AUTOUPDATER, '1');
  const normal = spec({ baseEnv: { ...INHERITED, AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG } });
  assert.equal(normal.env.AIDINAL_GUARD_HEADLESS, undefined);
  assert.equal(normal.env.CLAUDE_CONFIG_DIR, undefined);
});

test('the self-check refuses to start without a temp Claude Code folder, or with the real one', () => {
  const none = spec({ smoke: true, baseEnv: { ...INHERITED, AIDINAL_SMOKE: '1' } });
  assert.match(none.error, /temp Claude Code folder/);
  const real = spec({ smoke: true, baseEnv: { ...INHERITED, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: path.join(os.homedir(), '.claude') } });
  assert.match(real.error, /temp Claude Code folder/);
});

test('a local model gets the Ollama variables', () => {
  const s = spec({ model: 'gemma4' });
  assert.equal(s.env.ANTHROPIC_BASE_URL, cfg.ollama);
  assert.equal(s.env.ANTHROPIC_AUTH_TOKEN, 'ollama');
  assert.equal(s.env.ANTHROPIC_API_KEY, '');
  for (const k of ['ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL']) assert.equal(s.env[k], 'gemma4:e4b-it-qat');
  assert.equal(s.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, '1');
  assert.equal(after(s.args, '--model'), 'gemma4:e4b-it-qat');
  assert.equal(spec().env.ANTHROPIC_BASE_URL, undefined);
});

test('a missing Claude Code or an unknown model gives one sentence and never cmd.exe', () => {
  const noClaude = spec({ tools: { ...TOOLS, claude: '' } });
  assert.deepEqual(Object.keys(noClaude), ['error']);
  assert.match(noClaude.error, /^Claude Code was not found on this computer[^.]*\.$/);
  const unknown = spec({ model: 'nope' });
  assert.deepEqual(Object.keys(unknown), ['error']);
  assert.match(unknown.error, /^There is no model called nope[^.]*\.$/);
  assert.equal(JSON.stringify([noClaude, unknown]).toLowerCase().includes('cmd.exe'), false);
});

test('an orb without an id, a work folder or its files is refused with a sentence', () => {
  assert.match(spec({ rec: { ...REC, orbId: '' } }).error, /\.$/);
  assert.match(spec({ workdir: '' }).error, /work folder/);
  assert.match(spec({ files: { ...FILES, settings: '' } }).error, /\.$/);
});

test('AIDINAL_CLAUDE is honoured only with AIDINAL_SMOKE=1, and a .js runs through the found Node', () => {
  const fake = path.join(os.tmpdir(), 'fake-claude.js');
  const outside = spec({ baseEnv: { ...INHERITED, AIDINAL_CLAUDE: fake } });
  assert.equal(outside.file, TOOLS.claude);
  const smokeEnv = { ...INHERITED, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG, AIDINAL_CLAUDE: fake };
  const inside = spec({ smoke: true, baseEnv: smokeEnv });
  assert.equal(inside.file, TOOLS.node);
  assert.equal(inside.args[0], fake);
  assert.equal(inside.args[1], '--model');
  assert.equal(spec({ smoke: true, baseEnv: smokeEnv, tools: { ...TOOLS, node: '' } }).error !== undefined, true);
  const exe = path.join(os.tmpdir(), 'fake-claude.exe');
  assert.equal(spec({ smoke: true, baseEnv: { ...smokeEnv, AIDINAL_CLAUDE: exe } }).file, exe);
  assert.equal(launch.claudeProgram(TOOLS, { AIDINAL_CLAUDE: fake }, false).file, TOOLS.claude);
});

test('the saved conversation is resumed once', () => {
  assert.equal(after(spec({ rec: { ...REC, session: 'abc-123' } }).args, '--resume'), 'abc-123');
  assert.equal(spec({ rec: { ...REC, session: 'abc-123', triedResume: true } }).args.includes('--resume'), false);
  assert.equal(spec({ rec: { ...REC, session: 'x; del' } }).args.includes('--resume'), false);
});

test('AIDINAL_OWNER_NAME is the person\'s name and AIDINAL_ORB_NAME the orb\'s name at its start, as plain text that neither a part nor config.orb.env can change', () => {
  const env = over => spec(over).env;
  const named = { ...REC, boardName: 'Sonnet 2', name: 'Shop: prices \u00B7 Claude Sonnet 5.5 \u00B7 working' };
  assert.deepEqual([env({ rec: named }).AIDINAL_ORB_NAME, env({ rec: { ...REC, boardName: '' } }).AIDINAL_ORB_NAME], ['Sonnet 2', 'Sonnet'],
    'the name it starts under on the board, or its model\'s name, never the window title');
  const config = { ...CONFIG, person: { id: 'pat', name: '  Pat\u0007\n Lee ' }, orb: { ...CONFIG.orb, env: { AIDINAL_OWNER_NAME: 'Mallory', AIDINAL_ORB_NAME: 'x' } } };
  const e = env({ config, rec: { ...REC, boardName: `Sonnet\u202E\tnew ${'x'.repeat(200)}` }, extraEnv: { AIDINAL_OWNER_NAME: 'Mallory', AIDINAL_ORB_NAME: 'Fake' } });
  assert.deepEqual([e.AIDINAL_OWNER, e.AIDINAL_OWNER_NAME], ['pat', 'Pat Lee'], 'no control character, and one space between words');
  assert.ok(e.AIDINAL_ORB_NAME.startsWith('Sonnet new x') && e.AIDINAL_ORB_NAME.length <= 80, e.AIDINAL_ORB_NAME);
  const face = String.fromCodePoint(0x1F600);
  const cut = env({ rec: { ...REC, boardName: `Sonnet\u3164\u200B ${'x'.repeat(72)}${face}yy` } }).AIDINAL_ORB_NAME;
  assert.equal(cut, `Sonnet ${'x'.repeat(72)}${face}`, 'a filler and a zero-width space are no part of a name, and the cut keeps whole characters');
  assert.equal(env({ config: { ...CONFIG, person: { id: 'pat' } } }).AIDINAL_OWNER_NAME, '', 'no name yet: the guard falls back to the id');
});

test('spawnSpec never changes its inputs', () => {
  const rec = JSON.parse(JSON.stringify(REC));
  const config = JSON.parse(JSON.stringify(CONFIG));
  const envCopy = { ...INHERITED };
  spec({ rec, config, baseEnv: envCopy });
  assert.deepEqual(rec, REC);
  assert.deepEqual(config, CONFIG);
  assert.deepEqual(envCopy, INHERITED);
});

test('envFrom merges the ctx.orbEnv results, keeps only text values and reports a part that throws', () => {
  const problems = [];
  const env = launch.envFrom([() => ({ A: '1', B: 2 }), () => { throw new Error('broken'); }, () => null, rec => ({ C: rec.key })], REC, p => problems.push(p));
  assert.deepEqual(env, { A: '1', C: 'sonnet#1' });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /broken/);
});

test('the main orb runs claude -p with the generated settings and hub rules, in the work folder', () => {
  const s = launch.mainOrbSpec({ model: 'claude-fable-5-2', config: CONFIG, tools: TOOLS, workdir: WORK, files: { settings: FILES.settings, rules: path.join(DATA, 'generated', 'hub.md'), data: DATA },
    resume: 'abc-123', extraEnv: { AIDINAL_HUB: '1', AIDINAL_PORT: '4317' }, smoke: false, baseEnv: INHERITED });
  assert.equal(s.file, TOOLS.claude);
  assert.equal(s.cwd, WORK);
  assert.deepEqual(s.args.slice(0, 5), ['-p', '--model', 'claude-fable-5-2', '--output-format', 'json']);
  assert.equal(after(s.args, '--append-system-prompt-file'), path.join(DATA, 'generated', 'hub.md'));
  assert.equal(after(s.args, '--resume'), 'abc-123');
  assert.equal(s.env.AIDINAL_HUB, '1');
  assert.equal(s.env.AIDINAL_PORT, '4317');
  assert.equal(s.env.AIDINAL_OWNER, 'sam');
  assert.equal(s.env.AIDINAL_TOKEN, undefined);
  assert.equal(s.env.CLAUDECODE, undefined);
  assert.match(launch.mainOrbSpec({ model: 'm', config: CONFIG, tools: { ...TOOLS, claude: '' }, workdir: WORK, files: FILES }).error, /Claude Code was not found/);
});

// ---------- the self-check's main orb: never the person's own Claude Code folder ----------

const HUB_FILES = { settings: FILES.settings, rules: path.join(DATA, 'generated', 'hub.md'), data: DATA };
const mainSpec = (over = {}) => launch.mainOrbSpec({ model: 'claude-fable-5-2', config: CONFIG, tools: TOOLS, workdir: WORK, files: HUB_FILES, extraEnv: { AIDINAL_HUB: '1' }, smoke: false, baseEnv: INHERITED, ...over });
const SMOKE_ENV = { ...INHERITED, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG };

test('the main orb gets AIDINAL_OWNER_NAME and AIDINAL_ORB_NAME too, and keeps AIDINAL_OWNER the id', () => {
  const e = mainSpec({ extraEnv: { AIDINAL_HUB: '1', AIDINAL_ORB_NAME: 'Fake', AIDINAL_OWNER_NAME: 'Mallory' } }).env;
  assert.deepEqual([e.AIDINAL_OWNER, e.AIDINAL_OWNER_NAME, e.AIDINAL_ORB_NAME, e.AIDINAL_HUB], ['sam', 'Sam', 'Main orb', '1']);
});

test('in the self-check the main orb runs against the temp Claude Code folder, headless, with project and local settings only', () => {
  const s = mainSpec({ smoke: true, baseEnv: SMOKE_ENV });
  assert.equal(s.error, undefined);
  assert.equal(s.env.CLAUDE_CONFIG_DIR, SMOKE_CONFIG);
  assert.equal(s.env.AIDINAL_GUARD_HEADLESS, '1');
  assert.equal(s.env.ANTHROPIC_API_KEY, undefined);
  assert.equal(after(s.args, '--setting-sources'), 'project,local');
});

test('the self-check main orb refuses to start without a temp Claude Code folder, or with the real one', () => {
  assert.match(mainSpec({ smoke: true, baseEnv: { ...INHERITED, AIDINAL_SMOKE: '1' } }).error, /temp Claude Code folder/);
  for (const real of [path.join(os.homedir(), '.claude'), os.homedir(), 'relative-folder']) {
    const s = mainSpec({ smoke: true, baseEnv: { ...SMOKE_ENV, AIDINAL_SMOKE_CLAUDE_CONFIG: real } });
    assert.deepEqual(Object.keys(s), ['error'], real);
    assert.match(s.error, /temp Claude Code folder/);
  }
});

test('outside the self-check the main orb keeps the person\'s folder, and leaves out user settings only when they are off', () => {
  const normal = mainSpec({ baseEnv: { ...INHERITED, AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG } });
  assert.equal(normal.env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(normal.env.AIDINAL_GUARD_HEADLESS, undefined);
  assert.equal(normal.args.includes('--setting-sources'), false);
  const off = { ...CONFIG, orb: { ...CONFIG.orb, userSettings: false } };
  assert.equal(after(mainSpec({ config: off }).args, '--setting-sources'), 'project,local');
});

// ---------- the self-check's own process: what the server starts uses no sign-in from this computer ----------

test('smokeClaudeDir gives the temp folder, and nothing for a missing, relative or real folder', () => {
  assert.equal(launch.smokeClaudeDir({ AIDINAL_SMOKE_CLAUDE_CONFIG: SMOKE_CONFIG }), SMOKE_CONFIG);
  for (const bad of [undefined, '', 'relative-folder', os.homedir(), path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.claude') + path.sep]) {
    assert.equal(launch.smokeClaudeDir({ AIDINAL_SMOKE_CLAUDE_CONFIG: bad }), '', String(bad));
  }
  const fakeHome = path.join('C:', 'Users', 'pat');
  assert.equal(launch.smokeClaudeDir({ USERPROFILE: fakeHome, AIDINAL_SMOKE_CLAUDE_CONFIG: path.join(fakeHome, '.claude') }), '');
});

test('signInVars names every variable that signs Claude Code in or sends it to another provider, whatever its case', () => {
  const env = {
    KEEP_ME: '1', Path: 'p', CLAUDE_CODE_GIT_BASH_PATH: 'b', CLAUDE_CONFIG_DIR: 'c',
    ANTHROPIC_API_KEY: 'k', anthropic_auth_token: 't', ANTHROPIC_BASE_URL: 'u', CLAUDE_CODE_OAUTH_TOKEN: 'o',
    CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_USE_VERTEX: '1', CLAUDE_CODE_USE_FOUNDRY: '1',
  };
  assert.deepEqual(launch.signInVars(env).sort(), ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_VERTEX', 'anthropic_auth_token'].sort());
  assert.deepEqual(launch.signInVars({}), []);
});

// ---------- the main orb and its account probes (hub.js) ----------

// A claude.cmd stand-in: Node refuses to start a .cmd without a shell, by throwing before anything runs.
test('the main orb and the account probes survive a Claude Code that cannot be started, and stay usable', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-hub-'));
  try {
    const cmd = path.join(dir, 'claude.cmd');
    fs.writeFileSync(cmd, '@exit /b 0\r\n');
    fs.mkdirSync(path.join(dir, '.claude-accounts', 'account-1'), { recursive: true });
    const calls = [];
    const notices = [];
    const startHub = hubFake.loadHub({ cmd, calls });
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
    const S = hubFake.fakeCtx({ dir, tools: { ...TOOLS, claude: cmd }, config: CONFIG, notices });
    const hub = hubFake.startWithHome(startHub, S, dir);
    const win = hub.show();
    assert.equal(await hub.ask('Hello.'), '');
    assert.equal(await hub.ask('Hello again.'), '');
    const tries = () => calls.filter(([, file]) => file === cmd).length;
    assert.equal(tries(), 2, 'the main orb was left busy after the first failed start');
    const data = win.lastData();
    assert.equal(data.busy, false);
    assert.match(data.feed[data.feed.length - 1].text, /^I could not start Claude Code[^]*\.$/);
    // The account probes run 6 s after start and then every 5 minutes; neither may throw out of its timer.
    assert.doesNotThrow(() => t.mock.timers.tick(6000));
    assert.equal(tries(), 4);
    assert.doesNotThrow(() => t.mock.timers.tick(5 * 60 * 1000));
    assert.equal(tries(), 6, 'an account probe was left busy after a failed start');
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^Aidinal could not start Claude Code[^]*\.$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The gate said yes at start (ok), but a file went missing since: each message checks again, and nothing starts.
test('the main orb checks the start gate again for each message, and starts nothing while it refuses', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-hubgate-'));
  try {
    const cmd = path.join(dir, 'claude.cmd');
    fs.writeFileSync(cmd, '@exit /b 0\r\n');
    const calls = [];
    const startHub = hubFake.loadHub({ cmd, calls });
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
    const SAY = 'The guard file guard.ps1 is missing from the app folder, so orbs cannot start.';
    let open = false;
    let checks = 0;
    const gate = { ok: () => true, refusal: () => (open ? '' : SAY), results: () => [], recheck: () => { checks += 1; return open; } };
    const S = { ...hubFake.fakeCtx({ dir, tools: { ...TOOLS, claude: cmd }, config: CONFIG, notices: [] }), gate };
    const hub = hubFake.startWithHome(startHub, S, dir);
    const win = hub.show();
    assert.equal(await hub.ask('Hello.'), '');
    assert.equal(checks, 1);
    assert.deepEqual(calls, [], 'the main orb started Claude Code past a refused gate');
    const feed = win.lastData().feed;
    assert.equal(feed[feed.length - 1].text, SAY);
    open = true;
    await hub.ask('Hello again.');
    assert.equal(checks, 2);
    assert.equal(calls.filter(([, file]) => file === cmd).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The real program, through the real node-pty, in a resolved work folder. Only --version: nothing is spent.
// node-pty runs in its own process (launch.spawn-check.js), which exits when the program ends.
const found = paths.findTools();
test('real spawn: node-pty runs claude --version in the resolved work folder', { skip: found.claude ? false : 'Claude Code is not installed on this computer, so the real spawn is skipped.', timeout: 90000 }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-spawn-'));
  const claudeConfig = path.join(home, 'claude-config');
  fs.mkdirSync(claudeConfig);
  try {
    const wd = paths.workdir({ workdir: '' }, { home });
    assert.equal(wd.created, true);
    const s = spec({ tools: found, workdir: wd.dir, smoke: true, baseEnv: { ...process.env, AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: claudeConfig } });
    assert.equal(s.error, undefined);
    assert.equal(s.cwd, wd.dir);
    assert.equal(s.env.CLAUDE_CONFIG_DIR, claudeConfig);
    const run = spawnSync(process.execPath, [path.join(__dirname, 'launch.spawn-check.js')], {
      input: JSON.stringify({ file: s.file, args: ['--version'], cwd: s.cwd, env: s.env }), encoding: 'utf8', windowsHide: true, timeout: 80000,
    });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout);
    assert.equal(out.error, '');
    assert.equal(out.code, 0);
    assert.match(out.text, /\d+\.\d+\.\d+ \(Claude Code\)/);
    assert.deepEqual(fs.readdirSync(wd.dir), []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
