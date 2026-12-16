#!/usr/bin/env node
'use strict';
// A stand-in for claude.exe, for tests and the hidden self-check. It plays markers in a prompt ([bash], [agent],
// [workflow 3] ...) as the tool calls Claude Code would make, runs a settings file's hooks as written, writes Claude
// Code's own file layouts and terminal titles, never calls a model or the network, and refuses the real <home>/.claude.
const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto'); const { spawn } = require('child_process');
const VERSION = '2.1.339'; const OLD_VERSION = '2.1.329'; const DEFAULT_MODEL = 'claude-opus-5-5';
const ALIASES = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2' };
const DEFAULT_STEP_MS = 150; const DEFAULT_HOOK_TIMEOUT_S = 600; const STATUS_TIMEOUT_S = 10; const MOVED_AFTER_MS = 300000;
const MONITOR_TIMEOUT_MS = 600000; const SHELL_LINES = 3; const CTRL_C_WINDOW_MS = 2000; const EXIT_REAL_HOME = 3; const TITLE_MARK = '\u2733'; const TITLE_WORDS = 4;
const SOURCES = ['user', 'project', 'local']; const FORMATS = ['text', 'json', 'stream-json'];
const BLOCKING = new Set(['PreToolUse', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'TaskCreated', 'TaskCompleted']);
const TASK_TYPES = { shell: 'local_bash', monitor: 'local_bash', agent: 'local_agent', workflow: 'local_workflow' };
const EDIT_LINE = 'A line written by the fake Claude Code.\n'; const PASTE_START = '\x1b[200~'; const PASTE_END = '\x1b[201~';
const REAL_HOME = 'The fake Claude Code will not use the real Claude Code folder. Give it a temp folder in CLAUDE_CONFIG_DIR.';
const FAILURES = {
  limit: { error: 'rate_limit', text: 'API Error: 429 This account has reached its usage limit. It resets at 6pm.', details: '429 rate_limit_error: This request would exceed the rate limit for this account.' },
  auth: { error: 'authentication_failed', text: 'API Error: 401 The sign-in is no longer valid. Please run /login.', details: '401 authentication_error: invalid authentication credentials' },
};
const VALUE_FLAGS = {
  '--settings': 'settings', '--setting-sources': 'settingSources', '--resume': 'resume', '-r': 'resume', '--session-id': 'sessionId',
  '--model': 'model', '--output-format': 'outputFormat', '--input-format': 'inputFormat', '--append-system-prompt-file': 'appendFile',
  '--append-system-prompt': 'append', '--system-prompt': 'system', '--permission-mode': 'permissionMode', '--mcp-config': 'mcpConfig',
  '--add-dir': 'addDir', '--allowedTools': 'allowed', '--disallowedTools': 'disallowed', '--max-turns': 'maxTurns', '--fallback-model': 'fallback',
};
const BOOL_FLAGS = {
  '-p': 'print', '--print': 'print', '--verbose': 'verbose', '--dangerously-skip-permissions': 'skipPermissions', '--no-session-persistence': 'noPersist',
  '--old-shapes': 'oldShapes', '--include-partial-messages': 'partial', '--strict-mcp-config': 'strictMcp', '--version': 'version', '-v': 'version',
};

// ---------- small helpers ----------
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms)); const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; const B36 = B62.slice(26);
const pick = (n, chars) => Array.from(crypto.randomBytes(n), b => chars[b % chars.length]).join('');
const hex = n => crypto.randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
const ids = {
  uuid: () => crypto.randomUUID(), toolUse: () => 'toolu_01' + pick(22, B62), msg: () => 'msg_01' + pick(22, B62), req: () => 'req_01' + pick(22, B62),
  shell: () => 'b' + pick(8, B36), workflow: () => 'w' + pick(8, B36), agent: () => 'a' + hex(16), run: () => `wf_${hex(8)}-${hex(3)}`,
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function envGet(env, name) { const key = Object.keys(env).find(k => k.toUpperCase() === name.toUpperCase()); return key === undefined ? undefined : env[key]; }
function parseJson(text, fallback) { try { return JSON.parse(text); } catch { return fallback; } }
function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
/** The real long path, through junctions, links and 8.3 names; a part not made yet keeps its name under its real parent. */
function realPath(full) { const up = path.dirname(full); if (up === full || fs.existsSync(full)) { try { return fs.realpathSync.native(full); } catch { return full; } } return path.join(realPath(up), path.basename(full)); }
function samePathKey(p) { const real = realPath(path.resolve(p)); return process.platform === 'win32' ? real.toLowerCase() : real; }
function isInside(file, dir) { const f = samePathKey(file), d = samePathKey(dir); return f === d || f.startsWith(d.endsWith(path.sep) ? d : d + path.sep); }
function userHome() { try { return os.userInfo().homedir; } catch { return ''; } }
/** The homes whose .claude folder is the real one: the passed environment's, and this process's own. */
function homesOf(env) { return [...new Set([envGet(env, 'USERPROFILE'), envGet(env, 'HOME'), os.homedir(), userHome()].filter(Boolean))]; }
/** True when dir is a real <home>/.claude folder, or anything inside one. */
function isRealClaudeDir(dir, homes) { return homes.some(home => isInside(dir, path.join(home, '.claude'))); }
/** The folder name Claude Code gives a project: the cwd with every other character than a letter or digit as '-'. */
function projectKey(cwd) { return String(cwd).replace(/[^A-Za-z0-9]/g, '-'); }
function modelInfo(name) {
  const id = ALIASES[name] || name || DEFAULT_MODEL;
  const words = id.replace(/^claude-/, '').replace(/\[.*\]$/, '').split('-').filter(w => !/^\d{6,}$/.test(w));
  const display = words.length ? words[0][0].toUpperCase() + words[0].slice(1) + (words.length > 1 ? ' ' + words.slice(1).join('.') : '') : id;
  return { id, display_name: display };
}

// ---------- the command line ----------
function parseArgs(argv) {
  const opts = { words: [] };
  for (let i = 0; i < argv.length; i++) {
    const at = argv[i].startsWith('--') ? argv[i].indexOf('=') : -1; const flag = at > 0 ? argv[i].slice(0, at) : argv[i];
    if (BOOL_FLAGS[flag]) { opts[BOOL_FLAGS[flag]] = true; continue; }
    if (VALUE_FLAGS[flag]) {
      const value = at > 0 ? argv[i].slice(at + 1) : argv[i + 1];
      if (value === undefined || (at < 0 && /^-./.test(value))) return { error: `error: option '${flag} <value>' argument missing` };
      opts[VALUE_FLAGS[flag]] = value;
      if (at < 0) i += 1;
      continue;
    }
    if (/^-./.test(flag)) return { error: `error: unknown option '${flag}'` };
    opts.words.push(argv[i]);
  }
  return { opts };
}

// ---------- settings: user, project and local files, and --settings ----------
function readSettingsFile(file) { const text = readText(file); return text ? parseJson(text, null) : null; }
function flagSettings(value, cwd) {
  const text = String(value).trim().startsWith('{') ? value : readText(path.resolve(cwd, value)); const parsed = text ? parseJson(text, null) : null;
  if (!parsed || typeof parsed !== 'object') throw new Error(`Error: The settings given with --settings could not be read as JSON: ${String(value).slice(0, 200)}.`);
  return parsed;
}
function loadSettings(opts, cwd, config) {
  const wanted = opts.settingSources === undefined ? SOURCES : opts.settingSources.split(',').map(s => s.trim()).filter(Boolean);
  const bad = wanted.find(s => !SOURCES.includes(s));
  if (bad) throw new Error(`Error processing --setting-sources: Invalid setting source: ${bad}. Valid options are: ${SOURCES.join(', ')}.`);
  const files = { user: path.join(config, 'settings.json'), project: path.join(cwd, '.claude', 'settings.json'), local: path.join(cwd, '.claude', 'settings.local.json') };
  const layers = SOURCES.filter(s => wanted.includes(s)).map(s => readSettingsFile(files[s]));
  const all = [...layers, opts.settings === undefined ? null : flagSettings(opts.settings, cwd)].filter(l => l && typeof l === 'object');
  const events = [...new Set(all.flatMap(l => Object.keys(l.hooks || {})))];
  const hooks = Object.fromEntries(events.map(e => [e, all.flatMap(l => (Array.isArray((l.hooks || {})[e]) ? l.hooks[e] : []))]));
  return { hooks, statusLine: all.reduce((found, l) => l.statusLine || found, null) };
}
/** Claude Code's matcher rules: none, '' or '*' match all; letters, digits, _ and | are exact names; else a regex. */
function hookMatches(matcher, value) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*' || value === undefined) return true;
  if (/^[A-Za-z0-9_|]+$/.test(matcher)) return matcher.split('|').includes(value);
  try { return new RegExp(matcher).test(value); } catch { return false; }
}

// ---------- running a hook: exec form, or shell form through Git Bash, else PowerShell ----------
function findGitBash(env) {
  const dirs = String(envGet(env, 'PATH') || '').split(path.delimiter).filter(Boolean);
  const fromGit = dirs.filter(d => fs.existsSync(path.join(d, 'git.exe'))).flatMap(d => [path.join(d, '..', 'bin', 'bash.exe'), path.join(d, '..', '..', 'bin', 'bash.exe')]);
  const programs = [envGet(env, 'ProgramFiles'), envGet(env, 'ProgramW6432')].filter(Boolean).map(p => path.join(p, 'Git', 'bin', 'bash.exe'));
  const found = [envGet(env, 'CLAUDE_CODE_GIT_BASH_PATH'), ...fromGit, ...programs].find(f => f && fs.existsSync(f));
  return found ? path.resolve(found) : '';
}
/** The shell a shell-form hook runs in. FAKE_CLAUDE_SHELL=powershell skips Git Bash. */
function shellFor({ env }) {
  if (process.platform !== 'win32') return { name: 'sh', file: '/bin/sh', args: cmd => ['-c', cmd] };
  const bash = String(envGet(env, 'FAKE_CLAUDE_SHELL') || '').toLowerCase() === 'powershell' ? '' : findGitBash(env);
  if (bash) return { name: 'bash', file: bash, args: cmd => ['-c', cmd] };
  const root = envGet(env, 'SystemRoot') || path.join('C:', 'Windows');
  const file = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return { name: 'powershell', file, args: cmd => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd] };
}
function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== 'win32') { child.kill('SIGKILL'); return; }
  const taskkill = path.join(envGet(process.env, 'SystemRoot') || path.join('C:', 'Windows'), 'System32', 'taskkill.exe');
  spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
}
/** Runs one command hook with the input on stdin. Resolves with its exit code, output, and whether it timed out. */
function runCommand(hook, input, ctx) {
  const exec = Array.isArray(hook.args); const shell = exec ? null : shellFor(ctx); const file = exec ? String(hook.command) : shell.file;
  const args = exec ? hook.args.map(String) : shell.args(String(hook.command || ''));
  const seconds = Number(hook.timeout) > 0 ? Number(hook.timeout) : DEFAULT_HOOK_TIMEOUT_S;
  return new Promise(resolve => {
    let stdout = '', stderr = '', settled = false, timer = null, child = null;
    const done = r => { if (!settled) { settled = true; clearTimeout(timer); resolve({ stdout, stderr, code: null, ...r }); } };
    try { child = spawn(file, args, { cwd: ctx.cwd, env: { ...ctx.env, CLAUDE_PROJECT_DIR: ctx.cwd }, windowsHide: true }); } catch (e) { done({ startError: e.message }); return; }
    child.on('error', e => done({ startError: e.message })); child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; }); child.on('close', code => done({ code })); child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input)); timer = setTimeout(() => { killTree(child); done({ timedOut: true }); }, seconds * 1000);
  });
}
function hookOutput(event, stdout) {
  const text = String(stdout || '').trim(); const j = text.startsWith('{') ? parseJson(text, null) : null;
  if (!j) return (event === 'UserPromptSubmit' || event === 'SessionStart') && text ? { context: text } : {};
  const specific = j.hookSpecificOutput || {};
  if (j.continue === false) return { block: true, stop: true, reason: j.stopReason || 'A hook stopped Claude.' };
  if (j.decision === 'block') return { block: true, reason: j.reason || 'A hook blocked this.' };
  if (specific.permissionDecision === 'deny') return { block: true, reason: specific.permissionDecisionReason || 'A hook denied this tool.' };
  return { ask: specific.permissionDecision === 'ask', context: specific.additionalContext || '' };
}
/** What one hook run means: exit 2 blocks, a failure blocks only with onFailure block, exit 0 may answer in JSON. */
function hookOutcome(event, hook, r) {
  if (r.startError || r.timedOut || (r.code !== 0 && r.code !== 2)) {
    const why = r.startError ? `could not start (${r.startError})` : r.timedOut ? `timed out after ${Number(hook.timeout) || DEFAULT_HOOK_TIMEOUT_S}s`
      : `exited with code ${r.code}${r.stderr.trim() ? ': ' + r.stderr.trim().split('\n')[0] : ''}`;
    return hook.onFailure === 'block' ? { block: true, reason: `The ${event} hook failed and blocked the call: it ${why}.` } : {};
  }
  if (r.code === 2) return BLOCKING.has(event) ? { block: true, reason: r.stderr.trim() || `The ${event} hook blocked this.` } : {};
  return hookOutput(event, r.stdout);
}
/** Runs every hook for an event whose matcher fits. Sync hooks are awaited together; async hooks never block. */
async function runHooks(ctx, event, fields, matchValue, quiet) {
  const groups = quiet ? [] : (ctx.settings.hooks[event] || []).filter(g => g && hookMatches(g.matcher, matchValue));
  const all = groups.flatMap(g => (Array.isArray(g.hooks) ? g.hooks : [])).filter(h => h && h.type === 'command' && h.command);
  const hooks = all.filter((h, i) => all.findIndex(o => o.command === h.command && JSON.stringify(o.args) === JSON.stringify(h.args)) === i);
  if (!hooks.length) return { block: false, context: [] };
  const input = { ...ctx.common(), hook_event_name: event, ...fields }; hooks.filter(h => h.async).forEach(h => ctx.track(runCommand(h, input, ctx)));
  const results = await Promise.all(hooks.filter(h => !h.async).map(h => runCommand(h, input, ctx).then(r => hookOutcome(event, h, r))));
  const blocked = results.find(r => r.block);
  return { block: !!blocked, stop: !!(blocked && blocked.stop), reason: blocked ? blocked.reason : '', ask: results.some(r => r.ask), context: results.map(r => r.context).filter(Boolean) };
}

// ---------- markers: [name slot|slot|slot], or a short form of numbers such as [bgbash 3] or [workflow 3 subhooks off] ----------
const MARKERS = {
  edit: { slots: ['file'], defaults: { file: 'notes.md' } }, keys: { slots: ['kind'], defaults: { kind: 'permission' } },
  bash: { slots: ['desc', 'cmd'], defaults: { desc: 'Run the tests', cmd: 'npm test' } }, 'bash-fail': { slots: ['desc', 'cmd'], defaults: { desc: 'Run the tests', cmd: 'npm test' } },
  bgbash: { slots: ['desc', 'cmd', 'secs'], defaults: { desc: 'Run the build in the background', cmd: 'npm run build', secs: 3 } },
  movebash: { slots: ['desc', 'cmd', 'secs'], defaults: { desc: 'Run the long tests', cmd: 'npm run test:all', secs: 3 } },
  monitor: { slots: ['desc', 'cmd', 'events', 'secs'], defaults: { desc: 'Watch the build log', cmd: 'tail -f build.log', events: 2, secs: 3 } },
  agent: { slots: ['type', 'desc', 'model'], defaults: { type: 'general-purpose', desc: 'Look through the code', model: '' } },
  bgagent: { slots: ['type', 'desc', 'secs'], defaults: { type: 'general-purpose', desc: 'Research in the background', secs: 3 } },
  subshell: { slots: ['agent', 'desc', 'cmd'], defaults: { agent: 'general-purpose', desc: 'Check the build', cmd: 'npm run build' } },
  workflow: { slots: ['name', 'agents', 'secs', 'subhooks'], defaults: { name: 'review', agents: 3, secs: 3, subhooks: true } },
  ask: { slots: ['question'], rest: 'options', defaults: { question: 'Which way should I go?', options: ['Keep it', 'Change it'] } },
  plan: { words: ['create', '3'] }, tool: { slots: ['name', 'input'], defaults: { name: 'mcp__example__ping', input: '' } }, statusline: { slots: [], defaults: {} },
  stopfail: { slots: ['kind'], defaults: { kind: 'limit' } }, crash: { slots: ['code'], defaults: { code: 1 } }, env: { slots: ['name'], defaults: { name: 'CLAUDE_CONFIG_DIR' } },
};
const NUMERIC = new Set(['secs', 'events', 'agents', 'code']); const MARKER_RE = /\[([a-z][a-z-]*)(?:\s+([^\]]*))?\]/g;
const BUILT_IN = new Set(['general-purpose', 'Explore', 'Plan', 'statusline-setup', 'output-style-setup']);
function slotValue(slot, value, fallback) {
  if (slot === 'subhooks') return !/\b(off|false|no)\b/i.test(value);
  return !NUMERIC.has(slot) ? value : Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;
}
function shortForm(spec, raw) {
  const tokens = raw.split(/\s+/); const numeric = spec.slots.filter(s => NUMERIC.has(s));
  const numbers = tokens.filter(t => /^\d+(\.\d+)?$/.test(t)).map(Number).slice(0, numeric.length); const at = tokens.indexOf('subhooks');
  const sub = at >= 0 && 'subhooks' in spec.defaults ? { subhooks: tokens[at + 1] !== 'off' } : {};
  return { ...Object.fromEntries(numbers.map((n, i) => [numeric[i], n])), ...sub };
}
function markerArgs(name, text) {
  const spec = MARKERS[name]; const raw = String(text || '').trim();
  if (spec.words) return { words: raw ? raw.split(/\s+/) : spec.words };
  if (!raw.includes('|') && /^\d/.test(raw)) return { ...spec.defaults, ...shortForm(spec, raw) };
  const parts = raw ? raw.split('|').map(s => s.trim()) : [];
  const given = spec.slots.map((slot, i) => [slot, parts[i]]).filter(([, v]) => v).map(([slot, v]) => [slot, slotValue(slot, v, spec.defaults[slot])]);
  const extra = spec.rest ? parts.slice(spec.slots.length).filter(Boolean) : [];
  return { ...spec.defaults, ...Object.fromEntries(given), ...(extra.length ? { [spec.rest]: extra } : {}) };
}
/** Finds the markers in a prompt, in order, and the prompt's own words with the markers taken out. */
function parseMarkers(prompt) {
  const markers = [];
  const text = String(prompt || '').replace(MARKER_RE, (whole, name, args) => { if (!MARKERS[name]) return whole; markers.push({ name, args: markerArgs(name, args) }); return ' '; });
  return { markers, text: text.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim() };
}

// ---------- transcripts, in Claude Code's own layout ----------
function writeFile(ctx, file, text, append) {
  if (isRealClaudeDir(file, ctx.homes)) throw new Error('The fake Claude Code will not write inside the real Claude Code folder.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (append) fs.appendFileSync(file, text); else fs.writeFileSync(file, text);
}
function emit(ctx, obj) { if (ctx.format === 'stream-json') ctx.stdout.write(JSON.stringify({ ...obj, session_id: ctx.session.id, uuid: ids.uuid() }) + '\n'); }
function say(ctx, text) { if (!ctx.print) ctx.stdout.write(String(text).replace(/\r?\n/g, '\r\n') + '\r\n'); }
function assistantMessage(ctx, content) {
  ctx.stats.input += 1200; ctx.stats.output += 60;
  const usage = { input_tokens: 12, cache_creation_input_tokens: 188, cache_read_input_tokens: 1000, output_tokens: 60, service_tier: 'standard' };
  const stop = content.some(c => c.type === 'tool_use') ? 'tool_use' : 'end_turn';
  return { id: ids.msg(), type: 'message', role: 'assistant', model: ctx.model.id, content, stop_reason: stop, stop_sequence: null, usage };
}
/** Appends one record to a chain (the main transcript or an agent's), and sends messages on in stream-json. */
function record(ctx, chain, fields) {
  const rec = { parentUuid: chain.last, isSidechain: !!chain.agentId, userType: 'external', entrypoint: ctx.print ? 'sdk-cli' : 'cli', cwd: ctx.cwd,
    sessionId: ctx.session.id, version: ctx.version, gitBranch: '', ...(chain.agentId ? { agentId: chain.agentId } : {}), ...fields,
    uuid: ids.uuid(), timestamp: new Date().toISOString() };
  chain.last = rec.uuid;
  if (chain.agentId || !ctx.noPersist) writeFile(ctx, chain.file, JSON.stringify(rec) + '\n', true);
  const message = rec.type === 'assistant' || (rec.type === 'user' && Array.isArray(rec.message.content));
  if (message) emit(ctx, { type: rec.type, message: rec.message, parent_tool_use_id: chain.parentToolUseId || null, ...(rec.toolUseResult ? { tool_use_result: rec.toolUseResult } : {}) });
  return rec;
}
/** Prints to the terminal what happens in the main conversation; an agent's own steps stay in its transcript. */
const show = (ctx, chain, text) => (chain.agentId ? undefined : say(ctx, text));
function sayText(ctx, chain, text, extra) { record(ctx, chain, { type: 'assistant', message: assistantMessage(ctx, [{ type: 'text', text }]), requestId: ids.req(), ...extra }); show(ctx, chain, text); }

// ---------- one tool call: tool_use, PreToolUse, the work, the result, then PostToolUse or PostToolUseFailure ----------
const REJECTED = "The user doesn't want to proceed with this tool use. The tool use was rejected.";
const INTERRUPTED = '[Request interrupted by user for tool use]';
const agentFields = chain => (chain.agentId ? { agent_id: chain.agentId, agent_type: chain.agentType } : {}); const pace = ctx => sleep(ctx.stepMs);
const shellResult = (stdout, extra) => ({ stdout, stderr: '', interrupted: false, isImage: false, noOutputExpected: false, ...extra });
function toolResult(ctx, chain, id, out) {
  const content = out.error || out.content;
  const result = { tool_use_id: id, type: 'tool_result', content, ...(out.error ? { is_error: true } : {}) };
  record(ctx, chain, { type: 'user', message: { role: 'user', content: [result] }, ...(out.error ? {} : { toolUseResult: out.result }) });
  show(ctx, chain, '  ' + String(content).split('\n')[0].slice(0, 160));
  return { ...out, id };
}
async function callTool(ctx, turn, chain, name, input, work) {
  if (turn.aborted) return { aborted: true };
  const id = ids.toolUse();
  record(ctx, chain, { type: 'assistant', message: assistantMessage(ctx, [{ type: 'tool_use', id, name, input }]), requestId: ids.req() });
  const label = input.description || input.command || input.file_path || input.subject || input.taskId || (input.questions ? input.questions[0].question : '');
  show(ctx, chain, `* ${name}(${String(label).slice(0, 80)})`); const hook = { ...agentFields(chain), tool_name: name, tool_input: input, tool_use_id: id };
  const pre = await runHooks(ctx, 'PreToolUse', hook, name, chain.quiet);
  if (pre.block) return toolResult(ctx, chain, id, { error: `PreToolUse:${name} hook error: ${pre.reason}` });
  if (pre.ask && !(await permission(ctx, turn, name, 'permission'))) return toolResult(ctx, chain, id, { error: REJECTED });
  if (turn.aborted) return toolResult(ctx, chain, id, { error: INTERRUPTED });
  await pace(ctx); const out = toolResult(ctx, chain, id, await work(id));
  if (out.error) await runHooks(ctx, 'PostToolUseFailure', { ...hook, error: out.error, is_interrupt: false }, name, chain.quiet);
  else await runHooks(ctx, 'PostToolUse', { ...hook, tool_response: out.result }, name, chain.quiet);
  return out;
}

// ---------- the person's answers: pickers in the terminal; in print mode a fixed choice ----------
async function choose(ctx, turn, title, options, printChoice) {
  if (!ctx.term) return printChoice;
  say(ctx, title); options.forEach((o, i) => say(ctx, `  ${i + 1}. ${o}`));
  const at = await new Promise(resolve => { ctx.term.picker = { options, index: 0, resolve }; });
  if (at < 0) turn.aborted = true;
  return at;
}
async function permission(ctx, turn, name, kind) {
  const elicit = kind === 'elicitation'; const type = elicit ? 'elicitation_dialog' : 'permission_prompt';
  const message = elicit ? 'An MCP server needs your input' : `Claude needs your permission to use ${name}`;
  await runHooks(ctx, 'Notification', { message, notification_type: type }, type); const options = elicit ? ['Accept', 'Decline'] : ['Yes', 'No'];
  const at = await choose(ctx, turn, elicit ? 'The example server asks for a project name. Accept?' : 'Do you want to proceed?', options, 1);
  say(ctx, `You chose ${at < 0 ? 'to stop' : options[at]}.`);
  if (at !== 0 && ctx.term) turn.aborted = true;
  return at === 0;
}

// ---------- the markers, played as tool calls ----------
class Crash extends Error { constructor(code) { super(`Claude Code stopped unexpectedly (exit code ${code}).`); this.exitCode = code; } }
const safeName = name => String(name).replace(/[^A-Za-z0-9_-]/g, '-') || 'workflow';
function playEdit(ctx, turn, chain, a) {
  const file = path.resolve(ctx.cwd, a.file); const input = { file_path: file, old_string: '', new_string: EDIT_LINE, replace_all: false };
  return callTool(ctx, turn, chain, 'Edit', input, async () => {
    const before = readText(file);
    if (isInside(file, ctx.cwd) && !isRealClaudeDir(file, ctx.homes)) writeFile(ctx, file, EDIT_LINE, true);
    const result = { filePath: file, oldString: '', newString: EDIT_LINE, originalFile: before, structuredPatch: [], userModified: false, replaceAll: false };
    return { content: `The file ${file} has been updated.`, result };
  });
}
function playBash(ctx, turn, chain, a, fail) {
  return callTool(ctx, turn, chain, 'Bash', { command: a.cmd, description: a.desc }, async () => (fail
    ? { error: `Exit code 1\nThe fake command failed: ${a.cmd}` }
    : { content: `Fake output of: ${a.cmd}`, result: shellResult(`Fake output of: ${a.cmd}`) }));
}
function playShellTask(ctx, turn, chain, a, moved) {
  const input = moved ? { command: a.cmd, description: a.desc, timeout: MOVED_AFTER_MS } : { command: a.cmd, description: a.desc, run_in_background: true };
  return callTool(ctx, turn, chain, 'Bash', input, async toolUseId => {
    const task = addTask(ctx, { kind: 'shell', id: ids.shell(), toolUseId, desc: a.desc, secs: a.secs, lines: SHELL_LINES });
    const text = moved ? `Command did not complete within its ${MOVED_AFTER_MS / 1000}s timeout and was moved to the background (ID: ${task.id}). Output is being written to: ${task.output}`
      : `Command running in background with ID: ${task.id}. Output is being written to: ${task.output}`;
    const extra = { backgroundTaskId: task.id, ...(moved ? { timedOutAfterMs: MOVED_AFTER_MS } : {}), ...(ctx.oldShapes ? {} : { backgroundOutputPath: task.output }) };
    return { content: text, result: shellResult('', extra) };
  });
}
function playMonitor(ctx, turn, chain, a) {
  const input = { command: a.cmd, description: a.desc, timeout_ms: MONITOR_TIMEOUT_MS };
  return callTool(ctx, turn, chain, 'Monitor', input, async toolUseId => {
    const task = addTask(ctx, { kind: 'monitor', id: ids.shell(), toolUseId, desc: a.desc, secs: a.secs, lines: a.events });
    return { content: `Monitor started (task ${task.id}). Each line it prints arrives as a notification.`, result: { persistent: false, taskId: task.id, timeoutMs: MONITOR_TIMEOUT_MS } };
  });
}
function readTool(ctx, turn, chain) {
  const file = path.join(ctx.cwd, 'README.md');
  return callTool(ctx, turn, chain, 'Read', { file_path: file }, async () => {
    const content = readText(file); const lines = content ? content.split('\n').length : 0;
    return { content: content || 'The file is empty or missing.', result: { type: 'text', file: { filePath: file, content, numLines: lines, startLine: 1, totalLines: lines } } };
  }).then(() => 'Read');
}
/** Starts an agent's own transcript and .meta.json: a plain agent under subagents/, a workflow's under subagents/workflows/<runId>/. */
function startAgent(ctx, spec) {
  const id = ids.agent();
  const dir = spec.workflow ? path.join(ctx.folder(), 'subagents', 'workflows', spec.workflow.runId) : path.join(ctx.folder(), 'subagents');
  const file = path.join(dir, `agent-${id}.jsonl`); const model = spec.model || ctx.model.id;
  const type = spec.workflow ? 'workflow-subagent' : spec.type;
  const meta = spec.workflow
    ? { agentType: type, isBuiltIn: true, description: spec.desc, workflowPhase: spec.phase, spawnDepth: 1, requestShape: 'foreground', requestNonInteractive: ctx.print, model, inWorkflowRun: true }
    : { agentType: type, isBuiltIn: BUILT_IN.has(type), description: spec.desc, toolUseId: spec.toolUseId, spawnDepth: 1, requestShape: spec.shape, requestNonInteractive: ctx.print, model };
  const chain = { file, last: null, agentId: id, agentType: type, quiet: !!spec.quiet, parentToolUseId: spec.toolUseId };
  writeFile(ctx, file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(meta));
  record(ctx, chain, { type: 'user', message: { role: 'user', content: `${spec.desc}.` } });
  return { id, type, desc: spec.desc, model, meta, chain };
}
async function finishAgent(ctx, agent, text) {
  sayText(ctx, agent.chain, text);
  const fields = { agent_id: agent.id, agent_type: agent.type, agent_transcript_path: agent.chain.file, stop_hook_active: false, last_assistant_message: text, background_tasks: [], session_crons: [] };
  await runHooks(ctx, 'SubagentStop', fields, agent.type, agent.chain.quiet);
  if (!agent.meta.inWorkflowRun) writeFile(ctx, agent.chain.file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify({ ...agent.meta, finished: true }));
}
function playAgent(ctx, turn, chain, a, inner) {
  const input = { description: a.desc, prompt: `${a.desc}.`, subagent_type: a.type, ...(a.model ? { model: a.model } : {}) };
  return callTool(ctx, turn, chain, 'Agent', input, async toolUseId => {
    const started = Date.now(); const agent = startAgent(ctx, { type: a.type, desc: a.desc, model: a.model, toolUseId, shape: 'foreground' });
    await runHooks(ctx, 'SubagentStart', { agent_id: agent.id, agent_type: agent.type }, agent.type); const used = await inner(agent.chain);
    const text = `Finished: ${a.desc}.`; await finishAgent(ctx, agent, text);
    const result = { agentId: agent.id, agentType: a.type, canContinueAgent: true, content: [{ type: 'text', text }], prompt: input.prompt, resolvedModel: modelInfo(agent.model).id,
      status: 'completed', toolStats: {}, toolsUsed: [used], totalDurationMs: Date.now() - started, totalTokens: 1260, totalToolUseCount: 1, usage: { input_tokens: 1200, output_tokens: 60 } };
    return { content: text, result };
  });
}
function playBgAgent(ctx, turn, chain, a) {
  const input = { description: a.desc, prompt: `${a.desc}.`, subagent_type: a.type, run_in_background: true };
  return callTool(ctx, turn, chain, 'Agent', input, async toolUseId => {
    const agent = startAgent(ctx, { type: a.type, desc: a.desc, toolUseId, shape: 'background' });
    await runHooks(ctx, 'SubagentStart', { agent_id: agent.id, agent_type: agent.type }, agent.type);
    const task = addTask(ctx, { kind: 'agent', id: agent.id, toolUseId, desc: a.desc, secs: a.secs, agent });
    const result = { agentId: agent.id, canContinueAgent: true, canReadOutputFile: true, description: a.desc, isAsync: true, outputFile: task.output, prompt: input.prompt,
      resolvedModel: modelInfo(agent.model).id, status: 'async_launched' };
    return { content: `Async agent launched (agentId: ${agent.id}). A notification arrives when it finishes. Output is being written to: ${task.output}`, result };
  });
}
function playWorkflow(ctx, turn, chain, a) {
  const script = `// The fake workflow "${a.name}": ${a.agents} agents, one after another.\n`;
  return callTool(ctx, turn, chain, 'Workflow', { script }, async toolUseId => {
    const runId = ids.run(); const scriptPath = path.join(ctx.folder(), 'workflows', 'scripts', `${safeName(a.name)}.js`);
    writeFile(ctx, scriptPath, script); const transcriptDir = path.join(ctx.folder(), 'subagents', 'workflows', runId);
    const task = addTask(ctx, { kind: 'workflow', id: ids.workflow(), toolUseId, desc: a.name, secs: a.secs, workflow: { ...a, runId } });
    const result = { runId, scriptPath, status: 'async_launched', summary: `Started workflow "${a.name}"`, taskId: task.id, taskType: 'local_workflow', transcriptDir, workflowName: a.name };
    return { content: `Workflow "${a.name}" is running in the background (task ${task.id}). A notification arrives when it completes.`, result };
  });
}
function playAsk(ctx, turn, chain, a) {
  const input = { questions: [{ question: a.question, header: 'Choice', multiSelect: false, options: a.options.map(label => ({ label, description: `Choose ${label}.` })) }] };
  return callTool(ctx, turn, chain, 'AskUserQuestion', input, async () => {
    const at = await choose(ctx, turn, a.question, a.options, 0);
    if (at < 0) return { error: 'The user did not answer the question.' };
    say(ctx, `You chose ${a.options[at]}.`);
    const content = `User has answered your questions: "${a.question}"="${a.options[at]}". You can now continue with the user's answers in mind.`;
    return { content, result: { questions: input.questions, answers: { [a.question]: a.options[at] } } };
  });
}
function playKeys(ctx, turn, chain, a) {
  const elicit = a.kind === 'elicitation'; const name = elicit ? 'mcp__example__ask' : 'Bash';
  const input = elicit ? { question: 'Which project?' } : { command: 'npm run deploy', description: 'Deploy the site' };
  return callTool(ctx, turn, chain, name, input, async () => {
    if (!(await permission(ctx, turn, name, a.kind))) return { error: REJECTED };
    return elicit ? { content: 'accepted', result: [{ type: 'text', text: 'accepted' }] } : { content: 'Fake output of: npm run deploy', result: shellResult('Fake output of: npm run deploy') };
  });
}
function createTask(ctx, turn, chain) {
  const id = String(ctx.session.planNext); ctx.session.planNext += 1; const subject = `Step ${id}`;
  const input = { subject, description: `${subject} of the plan.`, activeForm: `Working on step ${id}` };
  return callTool(ctx, turn, chain, 'TaskCreate', input, async () => {
    const hook = await runHooks(ctx, 'TaskCreated', { task_id: id, task_subject: subject, task_description: input.description });
    if (hook.block) return { error: `The TaskCreated hook stopped this task: ${hook.reason}` };
    ctx.session.plan.set(id, { subject, description: input.description, status: 'pending' });
    return { content: `Task #${id} created successfully: ${subject}`, result: { task: { id, subject } } };
  });
}
function updateTask(ctx, turn, chain, id, status) {
  const task = ctx.session.plan.get(id) || { subject: `Step ${id}`, description: `Step ${id} of the plan.`, status: 'pending' };
  return callTool(ctx, turn, chain, 'TaskUpdate', { taskId: id, status }, async () => {
    const hook = status === 'completed' ? await runHooks(ctx, 'TaskCompleted', { task_id: id, task_subject: task.subject, task_description: task.description }) : { block: false };
    if (hook.block) return { error: `The TaskCompleted hook kept this task open: ${hook.reason}` };
    ctx.session.plan.set(id, { ...task, status });
    return { content: `Updated task #${id} status`, result: { success: true, taskId: id, updatedFields: ['status'], statusChange: { from: task.status, to: status } } };
  });
}
async function playPlan(ctx, turn, chain, a) {
  const [verb, first, second] = a.words;
  if (verb === 'create') { for (let i = 0; i < (Number(first) || 1) && !turn.aborted; i++) await createTask(ctx, turn, chain); return; }
  if (verb === 'update' || verb === 'delete') await updateTask(ctx, turn, chain, String(first || '1'), verb === 'delete' ? 'deleted' : second || 'completed');
}
function playTool(ctx, turn, chain, a) { const input = a.input ? parseJson(a.input, {}) : {}; return callTool(ctx, turn, chain, a.name, input, async () => ({ content: 'ok', result: [{ type: 'text', text: 'ok' }] })); }
async function playStatusline(ctx, turn) {
  const line = ctx.settings.statusLine;
  if (!line || line.type !== 'command' || !line.command) { turn.notes.push('No status line is set.'); return; }
  const r = await runCommand({ command: line.command, args: line.args, timeout: STATUS_TIMEOUT_S }, statusPayload(ctx), ctx);
  turn.notes.push(String(r.stdout).split(/\r?\n/)[0].trim() || 'The status line printed nothing.');
}
const PLAYERS = {
  edit: playEdit, monitor: playMonitor, bgagent: playBgAgent, workflow: playWorkflow, ask: playAsk, keys: playKeys, plan: playPlan, tool: playTool, statusline: playStatusline,
  bash: (ctx, turn, chain, a) => playBash(ctx, turn, chain, a, false), 'bash-fail': (ctx, turn, chain, a) => playBash(ctx, turn, chain, a, true),
  bgbash: (ctx, turn, chain, a) => playShellTask(ctx, turn, chain, a, false), movebash: (ctx, turn, chain, a) => playShellTask(ctx, turn, chain, a, true),
  agent: (ctx, turn, chain, a) => playAgent(ctx, turn, chain, a, inner => readTool(ctx, turn, inner)),
  subshell: (ctx, turn, chain, a) => playAgent(ctx, turn, chain, { type: a.agent, desc: a.desc, model: '' },
    inner => playBash(ctx, turn, inner, { desc: a.desc, cmd: a.cmd }, false).then(() => 'Bash')),
  env: async (ctx, turn, chain, a) => { turn.notes.push(`${a.name} ${envGet(ctx.env, a.name) === undefined ? 'not set' : 'set'}`); },
  stopfail: async (ctx, turn, chain, a) => { turn.failure = FAILURES[a.kind] ? a.kind : 'limit'; },
  crash: async (ctx, turn, chain, a) => { throw new Crash(Math.round(a.code)); },
};

// ---------- background work: shells and monitors are real child processes; agents and workflows run in here ----------
// A task's clock starts when the turn that started it ends, so its hooks and notes always come after that turn's Stop.
const WRITER = ["const fs = require('fs'); const [file, secs, count] = process.argv.slice(1);",
  'const total = Math.max(1, Number(count)); const every = (Number(secs) * 1000) / (total + 1); let n = 0;',
  "const tick = () => { n += 1; const line = 'line ' + n + ' of ' + total; fs.appendFileSync(file, line + '\\n'); process.stdout.write(line + '\\n');",
  '  if (n < total) setTimeout(tick, every); else setTimeout(() => process.exit(0), every); }; setTimeout(tick, every);'].join('\n');
function addTask(ctx, spec) {
  const output = path.join(ctx.tmpRoot, 'claude', ctx.tmpKey, ctx.session.id, 'tasks', `${spec.id}.output`);
  const task = { ...spec, output, status: 'pending', child: null }; writeFile(ctx, output, ''); ctx.tasks.push(task);
  emit(ctx, { type: 'system', subtype: 'task_started', task_id: task.id, tool_use_id: task.toolUseId, description: task.desc, task_type: TASK_TYPES[task.kind] });
  return task;
}
function noteText(tags) { const body = tags.filter(([, v]) => v !== undefined && v !== '').map(([t, v]) => `<${t}>${v}</${t}>`).join('\n'); return `<task-notification>\n${body}\n</task-notification>`; }
/** Queues a task note. A note with a status ends the task; a Monitor event has no status. */
function queueNote(ctx, task, status, summary, extra = []) {
  const head = status ? [['task-id', task.id], ['tool-use-id', task.toolUseId], ['output-file', task.output], ['status', status]] : [['task-id', task.id]];
  if (status) task.status = 'done';
  ctx.notes.push({ task, status, summary, text: noteText([...head, ['summary', summary], ...extra]) }); ctx.wake();
}
function runChild(ctx, task, onLine) {
  return new Promise(resolve => {
    const args = ['-e', WRITER, task.output, String(task.secs), String(task.lines)];
    const child = spawn(process.execPath, args, { cwd: ctx.cwd, env: { ...ctx.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = ''; task.child = child; child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => { const lines = (buf + d).split('\n'); buf = lines.pop(); lines.map(l => l.trim()).filter(Boolean).forEach(onLine); });
    child.on('error', () => resolve(1)); child.on('close', code => resolve(code === null ? 1 : code));
  });
}
async function runShellTask(ctx, task) {
  const code = await runChild(ctx, task, () => {}); const ok = code === 0;
  queueNote(ctx, task, ok ? 'completed' : 'failed', `Background command "${task.desc}" ${ok ? 'completed' : 'failed'} (exit code ${code})`);
}
async function runMonitorTask(ctx, task) {
  const code = await runChild(ctx, task, line => queueNote(ctx, task, '', `Monitor event: "${task.desc}"`, [['event', line]]));
  queueNote(ctx, task, 'completed', `Monitor "${task.desc}" ${code === 0 ? 'stream ended' : 'script failed'}`);
}
async function runAgentTask(ctx, task) {
  await sleep(task.secs * 1000);
  if (ctx.exiting) return;
  const text = `Finished in the background: ${task.desc}.`; await finishAgent(ctx, task.agent, text); writeFile(ctx, task.output, text + '\n', true);
  queueNote(ctx, task, 'completed', `Agent "${task.desc}" finished`, [['note', 'The agent transcript holds the full work.'], ['result', text], ['usage', 'total_tokens: 1260']]);
}
async function runWorkflowTask(ctx, task) {
  const w = task.workflow; const count = Math.max(1, Math.round(w.agents)); const half = (task.secs * 1000) / count / 2;
  for (let i = 0; i < count && !ctx.exiting; i++) {
    const agent = startAgent(ctx, { desc: `${w.name}: part ${i + 1} of ${count}`, workflow: w, phase: i === count - 1 ? 'Review' : 'Build', quiet: !w.subhooks });
    await runHooks(ctx, 'SubagentStart', { agent_id: agent.id, agent_type: agent.type }, agent.type, agent.chain.quiet); await sleep(half);
    await readTool(ctx, { aborted: false }, agent.chain); await sleep(half); await finishAgent(ctx, agent, `Part ${i + 1} of ${count} is done.`);
    writeFile(ctx, task.output, `Agent ${i + 1} of ${count} finished.\n`, true);
  }
  if (!ctx.exiting) queueNote(ctx, task, 'completed', `Dynamic workflow "${w.name}" completed`, [['result', `${count} agents finished.`], ['usage', `agents: ${count}`]]);
}
const RUNNERS = { shell: runShellTask, monitor: runMonitorTask, agent: runAgentTask, workflow: runWorkflowTask };
function startTasks(ctx) {
  for (const task of ctx.tasks.filter(t => t.status === 'pending')) {
    task.status = 'running';
    RUNNERS[task.kind](ctx, task)
      .catch(e => queueNote(ctx, task, 'failed', `The task "${task.desc}" failed: ${e.message}`))
      .finally(() => { task.status = 'done'; ctx.wake(); });
  }
}
function stopTasks(ctx) { ctx.tasks.forEach(t => killTree(t.child)); }
const hasWork = ctx => ctx.notes.length > 0 || ctx.tasks.some(t => t.status !== 'done');
const waitForNote = ctx => (ctx.notes.length ? Promise.resolve() : new Promise(resolve => ctx.waiters.push(resolve)));
const backgroundTasks = ctx => ctx.tasks.filter(t => t.status !== 'done').map(t => ({ id: t.id, type: t.kind, status: 'running', description: t.desc }));

// ---------- the status line and the week's use ----------
function limits(ctx) {
  const given = parseJson(envGet(ctx.env, 'FAKE_CLAUDE_LIMITS') || '{}', {}) || {}; const now = Math.floor(Date.now() / 1000);
  return { five_hour: { utilization: Number(given.five_hour ?? 0.12), resetsAt: now + 3 * 3600 }, seven_day: { utilization: Number(given.seven_day ?? 0.34), resetsAt: now + 4 * 86400 } };
}
const costOf = ctx => Math.round(((ctx.stats.input * 3 + ctx.stats.output * 15) / 1e6) * 1e4) / 1e4;
function statusPayload(ctx) {
  const l = limits(ctx); const pct = w => ({ used_percentage: Math.round(w.utilization * 100), resets_at: w.resetsAt });
  const cost = { total_cost_usd: costOf(ctx), total_duration_ms: Date.now() - ctx.stats.started, total_api_duration_ms: ctx.stats.turns * 900, total_lines_added: 0, total_lines_removed: 0 };
  const window = { total_input_tokens: ctx.stats.input, total_output_tokens: ctx.stats.output, context_window_size: 200000, used_percentage: Math.min(100, Math.round((ctx.stats.input + ctx.stats.output) / 2000)) };
  return { hook_event_name: 'Status', session_id: ctx.session.id, transcript_path: ctx.session.file, cwd: ctx.cwd, model: ctx.model, workspace: { current_dir: ctx.cwd, project_dir: ctx.cwd },
    version: ctx.version, output_style: { name: 'default' }, cost, context_window: window, exceeds_200k_tokens: false, rate_limits: { five_hour: pct(l.five_hour), seven_day: pct(l.seven_day) } };
}

// ---------- turns ----------
function resultLine(ctx, text, isError) {
  const usage = { input_tokens: ctx.stats.input, output_tokens: ctx.stats.output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, service_tier: 'standard' };
  return { type: 'result', subtype: 'success', is_error: isError, duration_ms: Date.now() - ctx.stats.started, duration_api_ms: ctx.stats.turns * 900, num_turns: ctx.stats.turns,
    result: text, stop_reason: isError ? null : 'end_turn', session_id: ctx.session.id, total_cost_usd: costOf(ctx), usage,
    modelUsage: { [ctx.model.id]: { inputTokens: ctx.stats.input, outputTokens: ctx.stats.output, costUSD: costOf(ctx) } }, permission_denials: [], uuid: ids.uuid() };
}
function finishResult(ctx, text, isError) {
  const l = limits(ctx);
  emit(ctx, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: l.five_hour.resetsAt, rateLimitType: 'five_hour', utilization: l.five_hour.utilization, unifiedWindows: l } });
  emit(ctx, resultLine(ctx, text, isError));
  return { text, isError };
}
function failTurn(ctx, kind) {
  const f = FAILURES[kind]; sayText(ctx, ctx.main, f.text, { isApiErrorMessage: true });
  ctx.track(runHooks(ctx, 'StopFailure', { error: f.error, error_details: f.details, last_assistant_message: f.text }, f.error));
  return finishResult(ctx, f.text, true);
}
async function endTurn(ctx, turn, reply) {
  ctx.stats.turns += 1;
  if (turn.aborted) return { text: '', isError: false, interrupted: true };
  if (turn.failure) return failTurn(ctx, turn.failure);
  sayText(ctx, ctx.main, reply);
  const stop = await runHooks(ctx, 'Stop', { stop_hook_active: false, last_assistant_message: reply, background_tasks: backgroundTasks(ctx), session_crons: [] });
  if (!stop.block || stop.stop) return finishResult(ctx, reply, false);
  const more = `Going on, as a Stop hook asked: ${stop.reason}`; sayText(ctx, ctx.main, more);
  await runHooks(ctx, 'Stop', { stop_hook_active: true, last_assistant_message: more, background_tasks: backgroundTasks(ctx), session_crons: [] });
  return finishResult(ctx, more, false);
}
async function runTurn(ctx, prompt) {
  const turn = { aborted: false, notes: [], failure: null }; ctx.turn = turn; const ups = await runHooks(ctx, 'UserPromptSubmit', { prompt });
  if (ups.block) { say(ctx, ups.reason); return finishResult(ctx, ups.reason, true); }
  record(ctx, ctx.main, { type: 'user', message: { role: 'user', content: prompt } });
  ups.context.forEach(c => record(ctx, ctx.main, { type: 'attachment', attachment: { type: 'hook_additional_context', content: [c], hookName: 'UserPromptSubmit', hookEvent: 'UserPromptSubmit' } }));
  const { markers, text } = parseMarkers(prompt); retitle(ctx, topicOf(text));
  for (const m of markers) { if (turn.aborted || turn.failure) break; await pace(ctx); await PLAYERS[m.name](ctx, turn, ctx.main, m.args); }
  const reply = [text.replace(/\\n/g, '\n'), ...turn.notes].filter(Boolean).join('\n');
  return endTurn(ctx, turn, reply || 'Done.');
}
/** Delivers the waiting task notes as queued commands, then a short turn that reads them and ends with Stop. */
async function deliverNotes(ctx) {
  let last = null;
  while (ctx.notes.length && !ctx.exiting) {
    const notes = ctx.notes.splice(0); const turn = { aborted: false, notes: [], failure: null }; ctx.turn = turn;
    for (const n of notes) {
      record(ctx, ctx.main, { type: 'attachment', attachment: { type: 'queued_command', prompt: n.text, commandMode: 'task-notification', timestamp: new Date().toISOString() } });
      emit(ctx, { type: 'system', subtype: 'task_notification', task_id: n.task.id, tool_use_id: n.task.toolUseId, ...(n.status ? { status: n.status } : {}), output_file: n.task.output, summary: n.summary });
    }
    last = await endTurn(ctx, turn, notes.map(n => `${n.summary}.`).join('\n')); startTasks(ctx);
  }
  return last;
}

// ---------- sessions ----------
function configDir(env) { const given = envGet(env, 'CLAUDE_CONFIG_DIR'); return given ? path.resolve(given) : path.join(envGet(env, 'USERPROFILE') || envGet(env, 'HOME') || os.homedir(), '.claude'); }
const tmpRootOf = env => path.resolve(envGet(env, 'CLAUDE_CODE_TMPDIR') || envGet(env, 'TEMP') || envGet(env, 'TMP') || os.tmpdir());
function findSession(ctx, id) {
  const projects = path.join(ctx.config, 'projects'); const here = path.join(projects, projectKey(ctx.cwd), `${id}.jsonl`);
  if (fs.existsSync(here)) return here;
  return (fs.existsSync(projects) ? fs.readdirSync(projects) : []).map(d => path.join(projects, d, `${id}.jsonl`)).find(f => fs.existsSync(f)) || '';
}
function openSession(ctx, opts) {
  const fresh = id => ({ id, file: path.join(ctx.config, 'projects', projectKey(ctx.cwd), `${id}.jsonl`), source: 'startup', plan: new Map(), planNext: 1 });
  if (opts.resume) { const file = findSession(ctx, opts.resume); if (!file) throw new Error(`No conversation found with session ID: ${opts.resume}`); return { ...fresh(opts.resume), file, source: 'resume' }; }
  if (opts.sessionId && !UUID_RE.test(opts.sessionId)) throw new Error('Error: Invalid session ID. Must be a valid UUID.');
  if (opts.sessionId && findSession(ctx, opts.sessionId)) throw new Error(`Error: Session ID ${opts.sessionId} is already in use.`);
  return fresh(opts.sessionId || ids.uuid());
}
function lastUuid(file) { const lines = readText(file).split('\n').filter(Boolean); return lines.length ? (parseJson(lines[lines.length - 1], {}) || {}).uuid || null : null; }
function checkOptions(opts, cwd) {
  const format = opts.outputFormat || 'text';
  if (!FORMATS.includes(format)) throw new Error(`error: option '--output-format <format>' argument '${format}' is invalid. Allowed choices are ${FORMATS.join(', ')}.`);
  if (opts.print && format === 'stream-json' && !opts.verbose) throw new Error('Error: When using --print, --output-format=stream-json requires --verbose');
  if (opts.appendFile && !fs.existsSync(path.resolve(cwd, opts.appendFile))) throw new Error(`Error: The file given with --append-system-prompt-file was not found: ${opts.appendFile}`);
  return format;
}
function makeContext(opts, io) {
  const env = io.env, cwd = path.resolve(io.cwd || process.cwd()), config = configDir(env); const format = checkOptions(opts, cwd);
  const step = Number(envGet(env, 'FAKE_CLAUDE_STEP_MS'));
  const ctx = {
    env, cwd, config, homes: homesOf(env), print: !!opts.print, format: opts.print ? format : 'text', inputFormat: opts.inputFormat || 'text', noPersist: !!opts.noPersist,
    oldShapes: !!opts.oldShapes, version: opts.oldShapes ? OLD_VERSION : VERSION, model: modelInfo(opts.model), stepMs: Number.isFinite(step) && step >= 0 ? step : DEFAULT_STEP_MS,
    permissionMode: opts.skipPermissions ? 'bypassPermissions' : opts.permissionMode || 'default', tmpRoot: tmpRootOf(env),
    tmpKey: crypto.createHash('sha256').update(`${config}\n${cwd}`).digest('hex').slice(0, 16), settings: loadSettings(opts, cwd, config),
    tasks: [], notes: [], waiters: [], pending: new Set(), stats: { input: 0, output: 0, turns: 0, started: Date.now() },
    stdin: io.stdin, stdout: io.stdout, stderr: io.stderr, term: null, turn: null, exiting: false, session: null, main: null,
    folder() { return this.session.file.replace(/\.jsonl$/, ''); },
    common() { return { session_id: this.session.id, transcript_path: this.session.file, cwd: this.cwd, permission_mode: this.permissionMode }; },
    track(p) { this.pending.add(p); p.then(() => this.pending.delete(p), () => this.pending.delete(p)); },
    wake() { this.waiters.splice(0).forEach(w => w()); if (this.term) setImmediate(() => pump(this)); },
  };
  ctx.session = openSession(ctx, opts); ctx.main = { file: ctx.session.file, last: lastUuid(ctx.session.file) };
  return ctx;
}
async function sessionStart(ctx, source) {
  const r = await runHooks(ctx, 'SessionStart', { source, model: ctx.model.id }, source);
  r.context.forEach(c => record(ctx, ctx.main, { type: 'attachment', attachment: { type: 'hook_additional_context', content: [c], hookName: 'SessionStart', hookEvent: 'SessionStart' } }));
}
async function endSession(ctx, reason) { ctx.exiting = true; stopTasks(ctx); await runHooks(ctx, 'SessionEnd', { reason }, reason); await Promise.all([...ctx.pending]); }
function crashed(ctx, e) { ctx.exiting = true; stopTasks(ctx); ctx.stderr.write((e instanceof Crash ? e.message : `The fake Claude Code failed: ${e.message}`) + '\n'); return e instanceof Crash ? e.exitCode : 1; }

// ---------- print mode: -p with text, json or stream-json ----------
async function readAll(stream) { if (!stream || stream.isTTY) return ''; let text = ''; if (stream.setEncoding) stream.setEncoding('utf8'); for await (const chunk of stream) text += chunk; return text; }
/** The prompt in one stream-json input line, or null for anything that is not a user message. */
function promptOf(line) {
  const j = parseJson(String(line).trim(), null); const c = j && j.type === 'user' && j.message ? j.message.content : null;
  return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : null;
}
async function* streamPrompts(stream) {
  let buf = '';
  if (stream.setEncoding) stream.setEncoding('utf8');
  for await (const chunk of stream) { const lines = (buf + chunk).split('\n'); buf = lines.pop(); yield* lines.map(promptOf).filter(p => p !== null); }
  if (promptOf(buf) !== null) yield promptOf(buf);
}
function initLine(ctx) {
  return { type: 'system', subtype: 'init', cwd: ctx.cwd, tools: ['Agent', 'AskUserQuestion', 'Bash', 'Edit', 'Monitor', 'Read', 'TaskCreate', 'TaskUpdate', 'Workflow'], mcp_servers: [],
    model: ctx.model.id, permissionMode: ctx.permissionMode, slash_commands: ['clear', 'compact'], apiKeySource: 'none', claude_code_version: ctx.version, output_style: 'default',
    agents: ['general-purpose', 'Explore', 'Plan'], skills: [], plugins: [] };
}
async function printMode(ctx, words) {
  const streamed = ctx.inputFormat === 'stream-json'; const prompt = streamed ? '' : words.join(' ') || (await readAll(ctx.stdin)).trim();
  if (!streamed && !prompt) { ctx.stderr.write('Error: Input must be provided either through stdin or as a prompt argument when using --print\n'); return 1; }
  emit(ctx, initLine(ctx)); await sessionStart(ctx, ctx.session.source); let last = null;
  for await (const p of streamed ? streamPrompts(ctx.stdin) : [prompt]) { last = await runTurn(ctx, p); startTasks(ctx); last = (await deliverNotes(ctx)) || last; }
  while (hasWork(ctx)) { await waitForNote(ctx); last = (await deliverNotes(ctx)) || last; }
  await endSession(ctx, 'other');
  if (last && ctx.format === 'json') ctx.stdout.write(JSON.stringify(resultLine(ctx, last.text, last.isError)) + '\n');
  if (last && ctx.format === 'text') ctx.stdout.write(last.text + '\n');
  return last && last.isError ? 1 : 0;
}

// ---------- the terminal: typed prompts, pickers, queued prompts, slash commands and keys ----------
// Claude Code names its terminal with OSC 0: its mark and Claude Code, then a model's few words for the topic of a prompt,
// here the prompt's own first words. Only in the terminal, and not with CLAUDE_CODE_DISABLE_TERMINAL_TITLE set.
const topicOf = text => String(text || '').split('\n')[0].split(/\s+/).filter(Boolean).slice(0, TITLE_WORDS).join(' ').replace(/[\s.,;:!?]+$/, '');
function retitle(ctx, topic) { if (ctx.term && topic && ctx.term.title !== topic && !envGet(ctx.env, 'CLAUDE_CODE_DISABLE_TERMINAL_TITLE')) { ctx.term.title = topic; ctx.stdout.write(`\x1b]0;${TITLE_MARK} ${topic}\x07`); } }
const CONTROL_NAMES = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [String.fromCharCode(i + 1), `Ctrl+${String.fromCharCode(65 + i)}`]));
function settlePicker(ctx, at) { const p = ctx.term.picker; ctx.term.picker = null; p.resolve(at); }
function pickerKey(ctx, key) {
  const p = ctx.term.picker; const n = Number(key);
  if (/^[1-9]$/.test(key) && n <= p.options.length) return settlePicker(ctx, n - 1);
  if (key === '\r' || key === '\n') return settlePicker(ctx, p.index);
  if (key === '\x1b' || key === '\x03') return settlePicker(ctx, -1);
  if (key !== '\x1b[A' && key !== '\x1b[B') return undefined;
  p.index = (p.index + (key === '\x1b[A' ? p.options.length - 1 : 1)) % p.options.length;
  return say(ctx, `> ${p.index + 1}. ${p.options[p.index]}`);
}
function interrupt(ctx) { if (!ctx.term.busy || !ctx.turn || ctx.turn.aborted) return; ctx.turn.aborted = true; say(ctx, 'Interrupted by user.'); }
function ctrlC(ctx) {
  const t = ctx.term;
  if (t.busy && ctx.turn && !ctx.turn.aborted) return interrupt(ctx);
  if (t.buffer) { t.buffer = ''; return ctx.stdout.write('\r\n> '); }
  if (Date.now() - t.lastCtrlC < CTRL_C_WINDOW_MS) return close(ctx, 0, 'prompt_input_exit');
  t.lastCtrlC = Date.now();
  return say(ctx, 'Press Ctrl-C again to exit');
}
function submit(ctx) { const t = ctx.term; const line = t.buffer; t.buffer = ''; ctx.stdout.write('\r\n'); if (!line.trim()) return t.busy ? undefined : ctx.stdout.write('> '); t.queue.push(line); return pump(ctx); }
function onKey(ctx, key) {
  const t = ctx.term;
  if (t.picker) return pickerKey(ctx, key);
  if (key === '\r' || key === '\n') return submit(ctx);
  if (key === '\x03') return ctrlC(ctx);
  if (key === '\x1b') return interrupt(ctx);
  if (key === '\x04') return t.buffer ? undefined : close(ctx, 0, 'prompt_input_exit');
  if (key === '\x7f' || key === '\b') { if (t.buffer) { t.buffer = t.buffer.slice(0, -1); ctx.stdout.write('\b \b'); } return undefined; }
  if (key.startsWith('\x1b')) return say(ctx, `(key Esc${key.slice(1)})`);
  if (CONTROL_NAMES[key] && key !== '\t') return say(ctx, `(key ${CONTROL_NAMES[key]})`);
  t.buffer += key;
  return ctx.stdout.write(key);
}
function feedInput(ctx, chunk) {
  const t = ctx.term; let i = 0;
  while (i < chunk.length && !t.closing) {
    if (t.pasting) {
      const end = chunk.indexOf(PASTE_END, i); const part = (end < 0 ? chunk.slice(i) : chunk.slice(i, end)).replace(/\r\n?/g, '\n');
      t.buffer += part; ctx.stdout.write(part.replace(/\n/g, '\r\n'));
      if (end < 0) return;
      t.pasting = false; i = end + PASTE_END.length;
    } else if (chunk.startsWith(PASTE_START, i)) { t.pasting = true; i += PASTE_START.length; } else {
      const key = chunk[i] === '\x1b' ? /^\x1b(?:\[[0-9;?]*[ -\/]*[@-~]|O[A-Za-z])?/.exec(chunk.slice(i))[0] : chunk[i]; onKey(ctx, key);
      i += key.length;
    }
  }
}
async function clearSession(ctx) {
  await runHooks(ctx, 'SessionEnd', { reason: 'clear' }, 'clear'); ctx.session = openSession(ctx, {});
  ctx.main = { file: ctx.session.file, last: null }; await sessionStart(ctx, 'clear'); say(ctx, 'Started a new conversation.');
}
async function compactSession(ctx) {
  await runHooks(ctx, 'PreCompact', { trigger: 'manual', custom_instructions: '' }, 'manual');
  record(ctx, ctx.main, { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'manual', preTokens: ctx.stats.input } });
  await sessionStart(ctx, 'compact'); say(ctx, 'The conversation was compacted.');
}
async function handleLine(ctx, line) {
  const cmd = line.trim();
  if (cmd === '/exit' || cmd === '/quit') return close(ctx, 0, 'prompt_input_exit');
  if (cmd === '/clear') return clearSession(ctx);
  if (cmd === '/compact') return compactSession(ctx);
  if (/^\/model \S+$/.test(cmd)) { ctx.model = modelInfo(cmd.slice(7)); say(ctx, `Set model to ${ctx.model.id}`); return playStatusline(ctx, { notes: [] }); }
  await runTurn(ctx, line);
  return startTasks(ctx);
}
/** Runs queued prompts and waiting notes one at a time; a prompt typed while busy waits its turn. */
async function pump(ctx) {
  const t = ctx.term;
  if (t.busy || t.closing || (!t.queue.length && !ctx.notes.length)) return;
  t.busy = true;
  try {
    while ((t.queue.length || ctx.notes.length) && !t.closing) await (t.queue.length ? handleLine(ctx, t.queue.shift()) : deliverNotes(ctx));
  } catch (e) {
    t.busy = false;
    return t.fail(e);
  }
  t.busy = false;
  if (t.closing) return shutdown(ctx);
  return t.ended ? close(ctx, 0, 'other') : ctx.stdout.write('\r\n> ');
}
/** Ends the session once the running turn has stopped: SessionEnd, then the exit code. */
function close(ctx, code, reason) {
  const t = ctx.term;
  if (t.closing) return;
  t.closing = { code, reason };
  if (ctx.turn) ctx.turn.aborted = true;
  if (t.picker) settlePicker(ctx, -1);
  if (!t.busy) shutdown(ctx);
}
async function shutdown(ctx) { const t = ctx.term; await endSession(ctx, t.closing.reason); t.detach(); t.resolveExit(t.closing.code); }
async function interactiveMode(ctx, first) {
  const t = { buffer: '', queue: [], busy: false, picker: null, pasting: false, lastCtrlC: 0, ended: false, closing: null }; ctx.term = t;
  const done = new Promise(resolve => { t.resolveExit = resolve; }); const onData = d => feedInput(ctx, String(d));
  const onEnd = () => { t.ended = true; if (!t.busy) close(ctx, 0, 'other'); };
  t.detach = () => {
    ctx.stdin.off('data', onData); ctx.stdin.off('end', onEnd); ctx.stdout.write('\x1b[?2004l');
    if (ctx.stdin.isTTY && ctx.stdin.setRawMode) ctx.stdin.setRawMode(false);
    if (ctx.stdin.pause) ctx.stdin.pause();
  };
  t.fail = e => { t.detach(); t.resolveExit(crashed(ctx, e)); }; ctx.stdout.write(`Claude Code ${ctx.version} (fake)\r\n${ctx.cwd}\r\n\x1b[?2004h`); retitle(ctx, 'Claude Code');
  await sessionStart(ctx, ctx.session.source);
  if (ctx.stdin.isTTY && ctx.stdin.setRawMode) ctx.stdin.setRawMode(true);
  if (ctx.stdin.setEncoding) ctx.stdin.setEncoding('utf8');
  ctx.stdin.on('data', onData); ctx.stdin.on('end', onEnd); ctx.stdout.write(first ? `> ${first}\r\n` : '> ');
  if (first) { t.queue.push(first); pump(ctx); }
  return done;
}

// ---------- the entry point ----------
/** Runs the fake with argv and io {env, cwd, stdin, stdout, stderr}. Resolves with the exit code. */
async function main(argv, io = {}) {
  const env = io.env || process.env; const stdout = io.stdout || process.stdout, stderr = io.stderr || process.stderr;
  const parsed = argv[0] === 'auth' ? { opts: { auth: argv.slice(1) } } : parseArgs(argv);
  if (parsed.error) { stderr.write(parsed.error + '\n'); return 1; }
  const opts = parsed.opts;
  if (opts.version) { stdout.write(`${opts.oldShapes ? OLD_VERSION : VERSION} (Claude Code)\n`); return 0; }
  const homes = homesOf(env);
  if (isRealClaudeDir(configDir(env), homes) || isRealClaudeDir(tmpRootOf(env), homes)) { stderr.write(REAL_HOME + '\n'); return EXIT_REAL_HOME; }
  if (opts.auth) return authStatus(opts.auth, env, stdout, stderr);
  let ctx = null;
  try { ctx = makeContext(opts, { ...io, env, stdout, stderr, stdin: io.stdin || process.stdin }); } catch (e) { stderr.write(e.message + '\n'); return 1; }
  try { return opts.print ? await printMode(ctx, opts.words) : await interactiveMode(ctx, opts.words.join(' ')); } catch (e) { return crashed(ctx, e); }
}
function authStatus(args, env, stdout, stderr) {
  if (args[0] !== 'status') { stderr.write(`error: unknown command 'auth ${args[0] || ''}'\n`); return 1; }
  const config = configDir(env); const out = fs.existsSync(path.join(config, '.fake-signed-out')) || envGet(env, 'FAKE_CLAUDE_SIGNED_OUT') === '1';
  const info = out ? { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty', configDirectory: config }
    : { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'pat@example.com', orgName: 'Example Org', subscriptionType: 'max', configDirectory: config };
  const text = out ? 'Not signed in. Run claude auth login to sign in.\n' : 'Signed in to Claude with pat@example.com (Example Org).\n';
  stdout.write(args.includes('--text') ? text : JSON.stringify(info, null, 2) + '\n');
  return out ? 1 : 0;
}

if (require.main === module) {
  const exit = code => process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
  main(process.argv.slice(2), { env: process.env, cwd: process.cwd(), stdin: process.stdin, stdout: process.stdout, stderr: process.stderr })
    .then(exit, e => { process.stderr.write(`The fake Claude Code failed: ${e.message}\n`); exit(1); });
}
module.exports = { main, parseArgs, parseMarkers, hookMatches, shellFor, findGitBash, isRealClaudeDir, projectKey, modelInfo, VERSION, OLD_VERSION };
