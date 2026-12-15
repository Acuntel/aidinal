// The program, args, folder and clean environment an orb or the main orb starts with, on the account slot the parts
// give through ctx.orbEnv (CLAUDE_CONFIG_DIR). Nothing here starts a program:
// main.js and hub.js take the spec and start it. A refusal is one sentence, and never a fall back to another shell.
'use strict';
const os = require('os');
const path = require('path');
const paths = require('./paths');

// Inherited variables that belong to another Claude Code session, another tool, a terminal or Covort's own process.
const DROP = /^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_|CLAUDE_CONFIG_DIR$|CODEX_HOME$|AIDINAL_|ELECTRON_RUN_AS_NODE$|WT_SESSION$|TERM_PROGRAM)/i;
const ANTHROPIC = /^ANTHROPIC_/i;
// Variables that sign Claude Code in, or send it to another provider whose sign-in sits elsewhere on this computer.
const SIGN_IN = /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_USE_(BEDROCK|VERTEX|FOUNDRY)$)/i;
const TODO_FLAG = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';
const ORB_TERMINAL = { TERM: 'xterm-256color', COLORTERM: 'truecolor', FORCE_HYPERLINK: '1' };
const SMOKE_QUIET = { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
const SETTING_SOURCES = ['--setting-sources', 'project,local'];
// A saved conversation's id after --resume; never one starting with '-', which Claude Code would read as an option.
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const SCRIPT = /\.(c|m)?js$/i;

const NO_CLAUDE = 'Claude Code was not found on this computer, so orbs cannot start until it is installed.';
const NO_SMOKE_CONFIG = 'The self-check needs a temp Claude Code folder in AIDINAL_SMOKE_CLAUDE_CONFIG, so it did not start Claude Code.';

/** Only text values, and never a Path, so a part cannot move the tools orbs run. */
function textOnly(vars) {
  const out = {};
  for (const [k, v] of Object.entries(vars && typeof vars === 'object' ? vars : {})) {
    if (typeof v === 'string' && k.toLowerCase() !== 'path') out[k] = v;
  }
  return out;
}

const without = (env, key) => Object.fromEntries(Object.entries(env).filter(([k]) => k !== key));

/**
 * A clean environment for a Claude Code that Covort starts: nothing inherited from another Claude Code session,
 * another tool or Covort's own process, one Path with the found Node first, the found Git Bash named for Claude Code
 * (findTools honours the person's own CLAUDE_CODE_GIT_BASH_PATH first), then the extra variables.
 * @param {{base?: object, tools?: object, keepAnthropicEnv?: boolean, extra?: object}} opts
 * @returns {object}
 */
function buildEnv({ base = process.env, tools = {}, keepAnthropicEnv = false, extra = {} } = {}) {
  const kept = {};
  for (const [k, v] of Object.entries(base || {})) {
    if (v === undefined || k.toLowerCase() === 'path' || DROP.test(k)) continue;
    if (ANTHROPIC.test(k) && !keepAnthropicEnv) continue;
    kept[k] = String(v);
  }
  const pathVar = [tools.nodeDir, tools.pathVar || paths.envGet(base, 'Path')].filter(Boolean).join(';');
  const bash = tools.gitBash ? { CLAUDE_CODE_GIT_BASH_PATH: tools.gitBash } : {};
  return { ...kept, ...bash, ...textOnly(extra), Path: pathVar };
}

/**
 * The program that runs Claude Code. AIDINAL_CLAUDE (a stand-in for tests) is honoured only in the self-check with
 * AIDINAL_SMOKE=1, and a .js stand-in runs through the found Node.
 * @returns {{file: string, pre: string[]} | {error: string}}
 */
function claudeProgram(tools = {}, baseEnv = process.env, smoke = false) {
  const own = paths.envGet(baseEnv, 'AIDINAL_CLAUDE');
  if (own && smoke && paths.envGet(baseEnv, 'AIDINAL_SMOKE') === '1') {
    if (!SCRIPT.test(own)) return { file: own, pre: [] };
    if (!tools.node) return { error: 'Node was not found on this computer, so the stand-in for Claude Code cannot run.' };
    return { file: tools.node, pre: [own] };
  }
  return tools.claude ? { file: tools.claude, pre: [] } : { error: NO_CLAUDE };
}

/**
 * The self-check's own Claude Code folder (AIDINAL_SMOKE_CLAUDE_CONFIG), or an empty string when it is missing, not a
 * full path, or the person's own ~/.claude or home folder.
 * @returns {string}
 */
function smokeClaudeDir(baseEnv = process.env) {
  const dir = String(paths.envGet(baseEnv, 'AIDINAL_SMOKE_CLAUDE_CONFIG') || '');
  if (!dir || !path.isAbsolute(dir)) return '';
  const homes = [os.homedir(), paths.envGet(baseEnv, 'USERPROFILE')].filter(Boolean);
  return homes.some(h => paths.samePath(dir, path.join(h, '.claude')) || paths.samePath(dir, h)) ? '' : dir;
}

/**
 * The names of the variables in env that sign Claude Code in or send it to another provider. The self-check removes
 * them from its own process, so nothing it starts, its server's runs included, can use this computer's sign-in.
 * @returns {string[]}
 */
function signInVars(env = process.env) {
  return Object.keys(env || {}).filter(k => SIGN_IN.test(k));
}

const isInside = (child, parent) => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// An account's slot the self-check may use: a full path inside the check's own temp folder (TEMP or TMP), and never
// the person's ~/.claude or ~/.claude-accounts.
function smokeSlot(given, baseEnv) {
  if (typeof given !== 'string' || !path.isAbsolute(given)) return '';
  const temps = ['TEMP', 'TMP'].map(k => paths.envGet(baseEnv, k)).filter(t => t && path.isAbsolute(t));
  const homes = [os.homedir(), paths.envGet(baseEnv, 'USERPROFILE')].filter(Boolean);
  const real = homes.some(h => isInside(given, path.join(h, '.claude')) || isInside(given, path.join(h, '.claude-accounts')) || paths.samePath(given, h));
  return !real && temps.some(t => isInside(given, t)) ? given : '';
}

// The self-check runs Claude Code against a temp folder of its own, never the person's ~/.claude. An account's slot
// in the check's temp folder stands in for it, so the check can run an orb on a made-up slot.
function smokeVars(baseEnv, slot) {
  const dir = smokeClaudeDir(baseEnv);
  if (!dir) return { error: NO_SMOKE_CONFIG };
  return { env: { ...SMOKE_QUIET, AIDINAL_GUARD_HEADLESS: '1', CLAUDE_CONFIG_DIR: smokeSlot(slot, baseEnv) || dir } };
}

function ollamaVars(cfg, m) {
  return {
    ANTHROPIC_BASE_URL: cfg.ollama, ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: m.model, ANTHROPIC_DEFAULT_SONNET_MODEL: m.model, ANTHROPIC_DEFAULT_OPUS_MODEL: m.model,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

// The person's id, which the team board and the mailbox name the owner by.
const ownerId = config => String((config && config.person && config.person.id) || '');
const orbSettings = config => (config && config.orb) || {};
const NAME_MAX = 80;                    // characters of a name the guard shows in a sentence or a window header
const MAIN_ORB_NAME = 'Main orb';
// Controls, separators, direction marks and every character drawn as nothing; none belongs in a name on one line.
const NOT_IN_NAME = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;
// A name as plain text on one line, one space between words, cut at a whole character.
const nameText = s => [...(typeof s === 'string' ? s : '').replace(NOT_IN_NAME, ' ').replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('').trim();
// What the guard calls the person and the orb (formats.md "Orb environment"): the person's name, and the orb's own name
// at its start. They come last, so neither a part nor config.orb.env can change them.
const names = (config, orbName) => ({ AIDINAL_OWNER_NAME: nameText(config && config.person && config.person.name), AIDINAL_ORB_NAME: nameText(orbName) });

// The layers every start shares: todo tools only when on, and the self-check's own folder and quiet switches.
function finish(env, orb, smoke, baseEnv) {
  const todo = orb.todoTools === true ? { ...without(env, TODO_FLAG), [TODO_FLAG]: '1' } : without(env, TODO_FLAG);
  if (!smoke) return { env: todo };
  const s = smokeVars(baseEnv, env.CLAUDE_CONFIG_DIR);
  return s.error ? s : { env: { ...todo, ...s.env } };
}

// Claude Code's --mcp-config for each MCP config file the parts give (computer use's server, parts/82-computer.js):
// full paths to .json files only, each after its own flag, so a file never runs into the option after it.
const mcpArgs = files => (Array.isArray(files) ? files : [files])
  .filter(f => typeof f === 'string' && path.isAbsolute(f) && /\.json$/i.test(f)).flatMap(f => ['--mcp-config', f]);

function orbProblem(rec, workdir, files) {
  if (!rec || !rec.key || !paths.isOrbId(rec.orbId) || !rec.dir) return 'This orb has no id or folder yet, so it cannot start.';
  if (!workdir) return 'There is no usable work folder, so this orb cannot start.';
  if (!files || !files.settings || !files.rules || !files.data) return 'The generated hook settings or rules are missing, so this orb cannot start.';
  return '';
}

// What hook.js and the guard read: the orb's id, folder and model, the app's data folder, the owner and the lease, and
// the names the guard says: the person's, and the orb's own at its start (the name it has on the board, else its model's).
function orbVars(m, rec, files, config) {
  const guard = (config && config.guard) || {};
  return {
    ...ORB_TERMINAL,
    AIDINAL_ORB_MODEL: m.full || m.name || m.id, AIDINAL_ORB_ID: rec.orbId, AIDINAL_ORB_DIR: rec.dir,
    AIDINAL_DATA: files.data, AIDINAL_OWNER: ownerId(config), AIDINAL_DRIVE_LEASE: guard.driveLease || 'turn',
    ...names(config, nameText(rec.boardName) || m.name || m.id),
  };
}

/**
 * How an orb starts: the found Claude Code (or the self-check's stand-in), the model, the generated settings and
 * rules, the work folder, and a clean environment. Layers, later ones winning: the cleaned inherited variables,
 * config.orb.env, the ctx.orbEnv results (an account's slot arrives there as CLAUDE_CONFIG_DIR), the Ollama variables
 * for a local model, the orb's own variables, the todo switch, then the self-check's variables, which keep a slot only
 * when it is in the check's own temp folder.
 * @returns {{file: string, args: string[], cwd: string, env: object} | {error: string}}
 */
function spawnSpec({ model, cfg, config, tools = {}, rec, files, workdir, extraEnv = {}, smoke = false, baseEnv = process.env }) {
  const m = ((cfg && cfg.models) || []).find(x => x.id === model);
  if (!m) return { error: `There is no model called ${model}, so this orb cannot start.` };
  const prog = claudeProgram(tools, baseEnv, smoke);
  if (prog.error) return { error: prog.error };
  const problem = orbProblem(rec, workdir, files);
  if (problem) return { error: problem };
  const orb = orbSettings(config);
  const extra = { ...textOnly(orb.env), ...textOnly(extraEnv), ...(m.kind === 'local' ? ollamaVars(cfg, m) : {}), ...orbVars(m, rec, files, config) };
  const done = finish(buildEnv({ base: baseEnv, tools, keepAnthropicEnv: orb.keepAnthropicEnv === true, extra }), orb, smoke, baseEnv);
  if (done.error) return { error: done.error };
  const args = [...prog.pre, '--model', m.model, '--dangerously-skip-permissions', '--settings', files.settings, ...mcpArgs(files.mcp), '--append-system-prompt-file', files.rules];
  if (smoke || orb.userSettings === false) args.push(...SETTING_SOURCES);
  if (rec.session && !rec.triedResume && SESSION_ID.test(rec.session)) args.push('--resume', rec.session);
  return { file: prog.file, args, cwd: workdir, env: done.env };
}

/**
 * How the main orb asks Claude Code one message: claude -p with the generated settings and the hub's rules, in the
 * work folder, with the same clean environment as orbs.
 * @returns {{file: string, args: string[], cwd: string, env: object} | {error: string}}
 */
function mainOrbSpec({ model, config, tools = {}, workdir, files = {}, resume = '', extraEnv = {}, smoke = false, baseEnv = process.env }) {
  const prog = claudeProgram(tools, baseEnv, smoke);
  if (prog.error) return { error: prog.error };
  if (typeof model !== 'string' || !model) return { error: 'The main orb has no model set, so it cannot answer.' };
  if (!workdir) return { error: 'There is no usable work folder, so the main orb cannot answer.' };
  if (!files.settings || !files.rules) return { error: 'The generated hook settings or rules are missing, so the main orb cannot answer.' };
  const orb = orbSettings(config);
  const extra = { ...textOnly(orb.env), ...textOnly(extraEnv), AIDINAL_OWNER: ownerId(config), ...(files.data ? { AIDINAL_DATA: files.data } : {}), ...names(config, MAIN_ORB_NAME) };
  const done = finish(buildEnv({ base: baseEnv, tools, keepAnthropicEnv: orb.keepAnthropicEnv === true, extra }), orb, smoke, baseEnv);
  if (done.error) return { error: done.error };
  const args = [...prog.pre, '-p', '--model', model, '--output-format', 'json', '--dangerously-skip-permissions', '--settings', files.settings, ...mcpArgs(files.mcp), '--append-system-prompt-file', files.rules];
  if (smoke || orb.userSettings === false) args.push(...SETTING_SOURCES);
  if (resume && SESSION_ID.test(resume)) args.push('--resume', resume);
  return { file: prog.file, args, cwd: workdir, env: done.env };
}

// ---------- the main orb as one interactive Claude Code in a terminal ----------
const MAIN_ORB_FOLDER = 'main-orb';
// A model as Claude Code's --model takes it: a name, never an option or words ('claude-opus-5-5[1m]', 'gemma4:e4b-it-qat').
const MODEL_TEXT = /^[A-Za-z0-9][\w.:[\]/-]{0,119}$/;
const PORT_TEXT = /^\d{1,5}$/;
const PORT_MAX = 65535;
const TOKEN_TEXT = /^[A-Za-z0-9_-]{16,128}$/;
// The variables only Covort gives the main orb: no part, config.orb.env or account may set them, in any spelling.
const MAIN_OWN = new Set(['AIDINAL_HUB', 'AIDINAL_ORB_DIR', 'AIDINAL_ORB_NAME', 'AIDINAL_ORB_ID', 'AIDINAL_ORB_MODEL', 'AIDINAL_OWNER', 'AIDINAL_OWNER_NAME',
  'AIDINAL_DATA', 'AIDINAL_PORT', 'AIDINAL_TOKEN', 'AIDINAL_DRIVE_LEASE']);
const MAIN_NO_MODEL = 'The main orb has no usable model set, so it cannot start.';
const MAIN_NO_WORKDIR = 'There is no usable work folder, so the main orb cannot start.';
const MAIN_NO_DIR = 'The main orb has no folder of its own yet, so it cannot start.';
const MAIN_NO_FILES = 'The generated hook settings or rules are missing, so the main orb cannot start.';

const fullPath = p => typeof p === 'string' && p !== '' && path.isAbsolute(p);
const withoutMainOwn = vars => Object.fromEntries(Object.entries(textOnly(vars)).filter(([k]) => !MAIN_OWN.has(k.toUpperCase())));
const portText = p => (typeof p === 'string' && PORT_TEXT.test(p) && Number(p) >= 1 && Number(p) <= PORT_MAX ? p : '');
const tokenText = t => (typeof t === 'string' && TOKEN_TEXT.test(t) ? t : '');
// The guard reads every lease word but turn as each (guard/drive.ps1 Get-LeaseMode); the main orb is given the same.
const leaseOf = config => (['', 'turn'].includes(String(((config && config.guard) || {}).driveLease || '').trim().toLowerCase()) ? 'turn' : 'each');

/**
 * The main orb's own folder, <userData>/main-orb, beside the orbs and never in orbs/: its AIDINAL_ORB_DIR, where the
 * hook keeps events.jsonl and session.json, the status line keeps meter.json, and Covort writes brief.txt. Nothing is
 * made here.
 * @param {string} dataDir the app's data folder (userData), a full path
 * @returns {string} '' when dataDir is not a full path
 */
function mainOrbDir(dataDir) {
  return fullPath(dataDir) ? path.join(path.resolve(dataDir), MAIN_ORB_FOLDER) : '';
}

function mainTermProblem({ model, workdir, orbDir, files }) {
  if (typeof model !== 'string' || !MODEL_TEXT.test(model)) return MAIN_NO_MODEL;
  if (!workdir) return MAIN_NO_WORKDIR;
  if (!fullPath(orbDir)) return MAIN_NO_DIR;
  if (!fullPath(files.settings) || !fullPath(files.rules)) return MAIN_NO_FILES;
  return '';
}

// What the hook, the status line, the guard and hubctl.js read in the main orb. They come last, so nothing else sets them.
function mainVars({ config, orbDir, files, port, token }) {
  const server = { ...(portText(port) ? { AIDINAL_PORT: port } : {}), ...(tokenText(token) ? { AIDINAL_TOKEN: token } : {}) };
  return {
    ...ORB_TERMINAL, AIDINAL_HUB: '1', AIDINAL_ORB_DIR: path.resolve(orbDir), AIDINAL_OWNER: ownerId(config),
    ...(fullPath(files.data) ? { AIDINAL_DATA: files.data } : {}), AIDINAL_DRIVE_LEASE: leaseOf(config), ...server, ...names(config, MAIN_ORB_NAME),
  };
}

/**
 * How the main orb starts as one long-running interactive Claude Code in a terminal (lib/main-term.js runs it): the
 * found Claude Code (or the self-check's stand-in) with --model, the permission flag, Covort's hook settings and status
 * line, an --mcp-config per MCP file (computer use), the hub's rules, and --resume for a saved conversation it has not
 * tried yet. No -p, --print, --output-format or --verbose. Environment layers, later ones winning: the cleaned
 * inherited variables, config.orb.env, the account's variables (extraEnv, its slot as CLAUDE_CONFIG_DIR), then the
 * main orb's own: the terminal variables, AIDINAL_HUB=1, its folder, AIDINAL_ORB_NAME=Main orb, the server's port and
 * token when they are well formed, the owner, the data folder and the Approve lease. Then the todo switch and the
 * self-check's variables. A refusal is one sentence.
 * @param {{model: string, config?: object, tools?: object, workdir: string, orbDir: string,
 *   files?: {settings?: string, rules?: string, data?: string, mcp?: string|string[]}, resume?: string, triedResume?: boolean,
 *   port?: string, token?: string, extraEnv?: object, smoke?: boolean, baseEnv?: object}} opts
 * @returns {{file: string, args: string[], cwd: string, env: object} | {error: string}}
 */
function mainOrbTermSpec({ model, config, tools = {}, workdir, orbDir, files = {}, resume = '', triedResume = false, port = '', token = '', extraEnv = {}, smoke = false, baseEnv = process.env } = {}) {
  const prog = claudeProgram(tools, baseEnv, smoke);
  if (prog.error) return { error: prog.error };
  const given = files && typeof files === 'object' ? files : {};
  const problem = mainTermProblem({ model, workdir, orbDir, files: given });
  if (problem) return { error: problem };
  const orb = orbSettings(config);
  const extra = { ...withoutMainOwn(orb.env), ...withoutMainOwn(extraEnv), ...mainVars({ config, orbDir, files: given, port, token }) };
  const done = finish(buildEnv({ base: baseEnv, tools, keepAnthropicEnv: orb.keepAnthropicEnv === true, extra }), orb, smoke, baseEnv);
  if (done.error) return { error: done.error };
  const args = [...prog.pre, '--model', model, '--dangerously-skip-permissions', '--settings', given.settings, ...mcpArgs(given.mcp), '--append-system-prompt-file', given.rules];
  if (smoke || orb.userSettings === false) args.push(...SETTING_SOURCES);
  if (typeof resume === 'string' && triedResume !== true && SESSION_ID.test(resume)) args.push('--resume', resume);
  return { file: prog.file, args, cwd: workdir, env: done.env };
}

/**
 * The variables the parts add for one orb (ctx.orbEnv). Only text values are kept; a part that throws is reported.
 * @param {Function[]} fns
 * @param {object} rec
 * @param {(problem: string) => void} [onProblem]
 * @returns {object}
 */
function envFrom(fns, rec, onProblem = () => {}) {
  let out = {};
  for (const fn of Array.isArray(fns) ? fns : []) {
    try {
      const got = fn(rec);
      if (got && typeof got === 'object') out = { ...out, ...textOnly(got) };
    } catch (e) {
      onProblem(`A part could not add its settings for this orb (${String((e && e.message) || e).replace(/[.\s]+$/, '')}).`);
    }
  }
  return out;
}

module.exports = { buildEnv, spawnSpec, mainOrbSpec, mainOrbTermSpec, mainOrbDir, claudeProgram, envFrom, smokeClaudeDir, signInVars, mcpArgs, NO_CLAUDE };
