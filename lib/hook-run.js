'use strict';
// What hook.js does inside an orb (formats.md "Hook event line", "Per-shell files", "Session and checks files").
// One hook input becomes one line in <orb>/events.jsonl. A shell's command, output and error go only to its own
// shells/<id> files. SessionStart writes session.json, and Stop, StopFailure and SessionStart end a drive lease. A
// listed check command writes checks.json. The orb's context block is printed when it changed. The prewrite gate
// sends writes to Aidinal's own files to guard.ps1. Today's team board keeps working. Without AIDINAL_ORB_DIR nothing
// is written, and no command, output or error text ever goes in an event line.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const atomic = require('./atomic.js');
const words = require('./step-words.js');
const bgOutput = require('./bg-output.js');
const { envGet } = require('./paths.js');
const { clip, keep } = require('./redact.js');

const ROOT = path.join(__dirname, '..');
const RULES_FILE = path.join(ROOT, 'guard-rules.json');
const GUARD_FILE = path.join(ROOT, 'guard.ps1');
const LINE_MAX_BYTES = 8 * 1024;
const OUT_MAX_BYTES = 64 * 1024;
const STDIN_MAX_BYTES = 128 * 1024 * 1024;
const CMD_MAX = 256 * 1024;
const DESC_MAX = 1000;
const PATH_MAX = 1024;
const TOOL_MAX = 120;
const TYPE_MAX = 60;
const MODEL_MAX = 60;
const SESSION_MAX = 80;
const SOURCE_MAX = 20;
const STATUS_MAX = 20;
const TASK_ID_MAX = 40;
const TASK_MAX = 160;
const SUBJECT_MAX = 80;
const ASK_MAX = 300;
const OPTION_MAX = 60;
const OPTIONS_MAX = 10;
const DID_MAX = 100;
const DIDS_MAX = 8;
const QUESTIONS_MAX = 4;
const BG_TASKS_MAX = 50;
const TODOS_MAX = 100;
const SENTENCE_MAX = 300;
const CTX_HASH_CHARS = 16;
const CHECK_HASH_CHARS = 12;
const GIT_TIMEOUT_MS = 10 * 1000;
const TREE_TIMEOUT_MS = 10 * 1000;
const GUARD_WAIT_MS = 880 * 1000;          // the hook may run 900 s; the guard answers by 840 s
const GUARD_OUTPUT_MAX = 4 * 1024 * 1024;
const TRANSCRIPT_TAIL_BYTES = 512 * 1024;
const TRANSCRIPT_LINES = 60;
const META_SCAN_MAX = 200;
const REAL_DEPTH_MAX = 64;
const BOARD_RECENT_MS = 12 * 3600 * 1000;
const BOARD_NOTES = 40;
const BOARD_SHOWN_NOTES = 10;
const BOARD_TASK = 160;
const BOARD_LAST_DID = 320;
const BOARD_LAST_TEXT = 220;
const BOARD_MESSAGE = 400;
const BOARD_NOTE = 300;

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const SHA = /^[0-9a-f]{40,64}$/i;
const WRITE_TOOLS = Object.freeze(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const CHECK_SHELLS = Object.freeze(['Bash', 'PowerShell']);
const KEYS_KINDS = Object.freeze(['permission_prompt', 'elicitation_dialog']);
const STEP_WORDS = new Set(['pre', 'post', 'fail']);
const LEASE_ENDS = new Set(['stop', 'stopfail', 'session']);
const REPRINT_SOURCES = new Set(['clear', 'compact', 'resume', 'fork']);
// A background task's type, read by the word it holds (local_bash is a shell, local_agent an agent).
const TASK_KINDS = Object.freeze([['workflow', 'workflow'], ['monitor', 'monitor'], ['agent', 'agent'], ['teammate', 'agent']]);
const ERR_KINDS = Object.freeze([['auth', /auth|\b401\b|unauthori[sz]ed|log ?in\b/i], ['limit', /rate[_ -]?limit|usage limit|\b429\b|quota/i]]);
const RUN_IN_PATH = /[\\/]subagents[\\/]workflows[\\/]([A-Za-z0-9_-]{1,128})[\\/]/;
// Every part is computed by git itself, so guard.ps1 gets the same text (formats.md, checks.json tree).
const TREE_PARTS = Object.freeze([
  'git diff HEAD --binary | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin',
  'git ls-files -o --exclude-standard | git hash-object --stdin-paths | git hash-object --stdin',
]);

// ---------- small pure helpers ----------
const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const objOf = v => (isObj(v) ? v : {});
const list = v => (Array.isArray(v) ? v : []);
const idOf = v => (ID.test(str(v)) ? v : '');
const pathText = v => (str(v).length <= PATH_MAX ? str(v) : '');
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const bytesOf = v => Buffer.byteLength(JSON.stringify(v));
const withoutKey = (o, key) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
// Only the fields that say something: no undefined, no empty text and no empty list.
const compact = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
const msSince = (startedAt, now) => (Number.isFinite(startedAt) ? Math.max(0, now - startedAt) : undefined);
const normCommand = s => str(s).replace(/\s+/g, ' ').trim();
const printable = text => (text.endsWith('\n') ? text : text + '\n');

function tryDo(what, fn) {
  try {
    return { value: fn(), problems: [] };
  } catch (e) {
    return { value: undefined, problems: [`${what}: ${String(e && e.message ? e.message : e).replace(/\.$/, '')}.`] };
  }
}

// The bullets under a **Title** line (a title alone at a line's end, as orbs write them), read line by line.
function section(text, title) {
  const head = new RegExp(String.raw`\*\*${title}:?\*\*:?[ \t]*$`, 'i');
  const lines = str(text).split(/\r?\n/);
  const at = lines.findIndex(l => head.test(l));
  if (at < 0) return [];
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.trim()) continue;
    const m = /^[ \t]*[-*][ \t]+(.*)$/.exec(line);
    if (!m) break;
    out.push(m[1].trim());
  }
  return out.filter(Boolean);
}

function firstSentence(text) {
  const t = clip(text, SENTENCE_MAX * 2);
  const m = new RegExp(String.raw`^(.{1,${SENTENCE_MAX}}?[.?!])(?:\s|$)`).exec(t);
  return m ? m[1] : t;
}

const didOf = text => section(text, 'Did').map(d => keep(d, DID_MAX)).filter(Boolean).slice(0, DIDS_MAX);
const questionsOf = text => section(text, 'Questions').map(q => keep(q, ASK_MAX)).filter(Boolean).slice(0, QUESTIONS_MAX);
const kindOf = type => (TASK_KINDS.find(([word]) => str(type).toLowerCase().includes(word)) || [null, 'shell'])[1];

function bgTasksOf(v) {
  return list(v).filter(isObj).map(t => ({ id: idOf(t.id), type: kindOf(t.type), status: clip(t.status, STATUS_MAX) }))
    .filter(t => t.id).slice(0, BG_TASKS_MAX);
}

function errKind(input) {
  for (const text of [str(input.error), str(input.error_details)]) {
    const hit = ERR_KINDS.find(([, re]) => re.test(text));
    if (hit) return hit[0];
  }
  return 'other';
}

// ---------- one hook input to one event line ----------
function stepFields(input) {
  const tool = clip(input.tool_name, TOOL_MAX);
  const toolInput = objOf(input.tool_input);
  const cwd = str(input.cwd);
  const files = words.filesOf(tool, toolInput).map(f => (path.isAbsolute(f) || !cwd ? f : path.resolve(cwd, f))).map(pathText).filter(Boolean);
  return { id: idOf(input.tool_use_id), tool, say: words.say(tool, toolInput), files, agent: idOf(input.agent_id), atype: keep(input.agent_type, TYPE_MAX) };
}

function askFields(tool, toolInput) {
  if (tool !== 'AskUserQuestion') return {};
  const q = objOf(list(toolInput.questions)[0]);
  const options = list(q.options).map(o => keep(isObj(o) ? o.label : o, OPTION_MAX)).filter(Boolean).slice(0, OPTIONS_MAX);
  return { ask: keep(q.question, ASK_MAX), options };
}

// bg when asked for or given a task id; moved when the task id came without run_in_background.
function backgroundFields(tool, toolInput, resp, facts) {
  const asked = toolInput.run_in_background === true;
  if (tool === 'Bash' || tool === 'PowerShell') {
    const bgId = idOf(resp.backgroundTaskId);
    const out = str(facts.output) || pathText(resp.backgroundOutputPath) || str(facts.shellOut);
    return { bg: asked || Boolean(bgId) || undefined, bgId, out, moved: (Boolean(bgId) && !asked) || undefined };
  }
  if (tool === 'Monitor') return { bg: true, monitor: true, bgId: idOf(resp.taskId), out: str(facts.output) };
  if (words.isAgent(tool)) {
    if (resp.isAsync !== true && resp.status !== 'async_launched') return {};
    return { bg: true, bgId: idOf(resp.agentId), out: str(facts.output) || pathText(resp.outputFile), moved: !asked || undefined };
  }
  if (tool !== 'Workflow') return {};
  const taskId = idOf(resp.taskId);
  return { bg: true, bgId: taskId, out: str(facts.output), wf: { taskId, runId: idOf(resp.runId) } };
}

function planOf(tool, toolInput, resp) {
  if (tool === 'TaskCreate') return { op: 'create', taskId: clip(objOf(resp.task).id, TASK_ID_MAX), subject: keep(toolInput.subject, SUBJECT_MAX) };
  if (tool === 'TaskUpdate') {
    const status = clip(toolInput.status, STATUS_MAX);
    return { op: status === 'deleted' ? 'delete' : 'update', taskId: clip(toolInput.taskId, TASK_ID_MAX), status };
  }
  if (tool !== 'TodoWrite') return undefined;
  return { op: 'todo', todos: list(toolInput.todos).slice(0, TODOS_MAX).map(t => ({ s: clip(objOf(t).status, STATUS_MAX) })) };
}

function preFields(input) {
  const base = stepFields(input);
  const toolInput = objOf(input.tool_input);
  const monitor = base.tool === 'Monitor';
  return { ...base, bg: monitor || toolInput.run_in_background === true || undefined, monitor: monitor || undefined, ...askFields(base.tool, toolInput) };
}

function postFields(input, facts, now) {
  const base = stepFields(input);
  const toolInput = objOf(input.tool_input);
  const resp = objOf(input.tool_response);
  const failed = resp.is_error === true || resp.isError === true;
  return { ...base, ok: !failed, ms: msSince(facts.startedAt, now), ...backgroundFields(base.tool, toolInput, resp, facts), plan: planOf(base.tool, toolInput, resp) };
}

function failFields(input, facts) {
  const base = stepFields(input);
  return { ...base, say: words.failed(base.tool, objOf(input.tool_input)), ok: false, intr: input.is_interrupt === true, out: str(facts.shellOut) };
}

const sessionOf = input => ({ session: clip(input.session_id, SESSION_MAX), tp: pathText(input.transcript_path) });
const runIdOf = atp => (RUN_IN_PATH.exec(str(atp)) || [])[1] || '';

const BUILDERS = {
  session: (input, facts) => ({ ...sessionOf(input), cwd: pathText(input.cwd), source: clip(input.source, SOURCE_MAX), ctx: facts.ctx }),
  prompt: (input, facts) => ({ ...sessionOf(input), cwd: pathText(input.cwd), task: keep(input.prompt, TASK_MAX), ctx: facts.ctx }),
  pre: preFields,
  post: postFields,
  fail: failFields,
  stop: (input, facts) => {
    const text = str(input.last_assistant_message) || str(facts.reply);
    return { ...sessionOf(input), did: didOf(text), questions: questionsOf(text), bgTasks: bgTasksOf(input.background_tasks) };
  },
  stopfail: input => ({ session: clip(input.session_id, SESSION_MAX), err: errKind(input) }),
  notify: input => (KEYS_KINDS.includes(str(input.notification_type)) ? { kind: input.notification_type } : null),
  task: input => ({ plan: { op: input.hook_event_name === 'TaskCompleted' ? 'complete' : 'create', taskId: clip(input.task_id, TASK_ID_MAX), subject: keep(input.task_subject, SUBJECT_MAX) } }),
  substart: (input, facts) => {
    const meta = objOf(facts.meta);
    const runId = idOf(meta.runId);
    return { agent: idOf(input.agent_id), atype: keep(input.agent_type, TYPE_MAX), atp: pathText(meta.atp), model: keep(meta.model, MODEL_MAX), wf: runId ? { taskId: '', runId } : undefined };
  },
  substop: input => {
    const atp = pathText(input.agent_transcript_path);
    const runId = runIdOf(atp);
    const text = str(input.last_assistant_message);
    const did = didOf(text);
    return { agent: idOf(input.agent_id), atype: keep(input.agent_type, TYPE_MAX), atp, wf: runId ? { taskId: '', runId } : undefined,
      did: did.length ? did : [keep(firstSentence(text), DID_MAX)], bgTasks: bgTasksOf(input.background_tasks) };
  },
};

// A line stays under 8 KB: the longest list is halved until it fits, then the longest optional texts go.
function fit(line) {
  if (bytesOf(line) < LINE_MAX_BYTES) return line;
  const lists = Object.keys(line).filter(k => Array.isArray(line[k]) && line[k].length > 1);
  if (lists.length) {
    const key = lists.reduce((a, b) => (bytesOf(line[a]) >= bytesOf(line[b]) ? a : b));
    return fit({ ...line, [key]: line[key].slice(0, Math.ceil(line[key].length / 2)) });
  }
  const drop = ['ask', 'atp', 'tp', 'cwd', 'out', 'files', 'did', 'questions', 'options', 'bgTasks', 'plan'].find(k => k in line);
  return drop ? fit(withoutKey(line, drop)) : line;
}

/**
 * The event line for one hook input, or null when the word is unknown, the input is not an object, or the event
 * says nothing the orb shows (an idle notice). Pure: facts are what main found on disk first (output files, when a
 * shell started, an agent's meta file, the reply read from the transcript, the printed context's hash).
 * @param {string} event the step word: session, prompt, pre, post, fail, stop, stopfail, notify, task, substart or substop
 * @param {object} input the hook input as Claude Code sends it
 * @param {number} [now]
 * @param {{output?: string, shellOut?: string, startedAt?: number, meta?: object, reply?: string, ctx?: string}} [facts]
 * @returns {object|null}
 */
function toEvent(event, input, now = Date.now(), facts = {}) {
  const build = Object.hasOwn(BUILDERS, event) ? BUILDERS[event] : null;
  if (!build || !isObj(input)) return null;
  const fields = build(input, objOf(facts), now);
  if (!fields) return null;
  const always = STEP_WORDS.has(event) ? { id: str(fields.id), tool: str(fields.tool) } : {};
  return fit({ t: now, e: event, ...compact(fields), ...always });
}

// ---------- the per-shell files ----------
const shellFile = (orbDir, id, ext) => path.join(orbDir, 'shells', id + ext);

function shellRecord(input, now) {
  const toolInput = objOf(input.tool_input);
  const tool = str(input.tool_name);
  const cmd = str(toolInput.command) || str(objOf(toolInput.ws).url);
  return { v: 1, cmd: cmd.slice(0, CMD_MAX), desc: str(toolInput.description).slice(0, DESC_MAX), shell: tool,
    bg: tool === 'Monitor' || toolInput.run_in_background === true, out: '', agent: idOf(input.agent_id), startedAt: now };
}

function mergeShell(before, fresh, output, background) {
  const prev = objOf(before);
  return { ...fresh, bg: fresh.bg || prev.bg === true || background, out: output || str(prev.out),
    startedAt: Number.isFinite(prev.startedAt) ? prev.startedAt : fresh.startedAt };
}

// The last bytes of a text, cut where a character starts.
function tailOf(text, max) {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= max) return text;
  let start = buf.length - max;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start += 1;
  return buf.subarray(start).toString('utf8');
}

function outputText(resp) {
  if (typeof resp === 'string') return resp;
  const r = objOf(resp);
  return [str(r.stdout), str(r.stderr)].filter(Boolean).join('\n');
}

const writeOut = (orbDir, id, text) => atomic.writeTextAtomic(shellFile(orbDir, id, '.out'), tailOf(text, OUT_MAX_BYTES));
const findOutput = (env, input, taskId, given) => bgOutput.find({ tmpRoot: bgOutput.tmpRootOf(env), sessionId: str(input.session_id), taskId: str(taskId), given: str(given) });

// Written once at PreToolUse; a PostToolUse that came first already wrote the whole record, so it stays.
function startShell(input, c) {
  const id = idOf(input.tool_use_id);
  if (!id || !words.isShell(str(input.tool_name))) return;
  fs.mkdirSync(path.join(c.orbDir, 'shells'), { recursive: true });
  try {
    fs.writeFileSync(shellFile(c.orbDir, id, '.json'), JSON.stringify(shellRecord(input, c.now)) + '\n', { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
}

function endShell(input, c) {
  const id = idOf(input.tool_use_id);
  const tool = str(input.tool_name);
  const resp = objOf(input.tool_response);
  const taskId = tool === 'Monitor' ? resp.taskId : resp.backgroundTaskId;
  const background = tool === 'Monitor' || Boolean(idOf(taskId));
  const output = background ? findOutput(c.env, input, taskId, resp.backgroundOutputPath) : '';
  if (!id) return { output };
  const before = atomic.readJson(shellFile(c.orbDir, id, '.json'), null);
  const shellOut = background ? '' : writeOut(c.orbDir, id, outputText(input.tool_response));
  atomic.writeJsonAtomic(shellFile(c.orbDir, id, '.json'), mergeShell(before, shellRecord(input, c.now), output, background));
  return { output, shellOut, startedAt: isObj(before) && Number.isFinite(before.startedAt) ? before.startedAt : undefined };
}

function failShell(input, c) {
  const id = idOf(input.tool_use_id);
  if (!id || !words.isShell(str(input.tool_name))) return {};
  const shellOut = writeOut(c.orbDir, id, str(input.error));
  const before = atomic.readJson(shellFile(c.orbDir, id, '.json'), null);
  atomic.writeJsonAtomic(shellFile(c.orbDir, id, '.json'), mergeShell(before, shellRecord(input, c.now), '', false));
  return { shellOut };
}

function taskOutput(input, c) {
  const tool = str(input.tool_name);
  const resp = objOf(input.tool_response);
  if (words.isAgent(tool) && (resp.isAsync === true || resp.status === 'async_launched')) return { output: findOutput(c.env, input, resp.agentId, resp.outputFile) };
  return tool === 'Workflow' ? { output: findOutput(c.env, input, resp.taskId, '') } : {};
}

// ---------- checks.json and the drive lease ----------
function checkEntries(env) {
  const raw = str(envGet(env, 'AIDINAL_CHECKS')).trim();
  if (!raw) return [];
  if (!raw.startsWith('[')) return raw.split(/\r?\n/).map(normCommand).filter(Boolean);
  try {
    return list(JSON.parse(raw)).filter(x => typeof x === 'string').map(normCommand).filter(Boolean);
  } catch {
    return [];
  }
}

// The listed check a shell command is, exactly as listed (spaces and letter case aside), or ''.
function checkFor(input, env) {
  if (!CHECK_SHELLS.includes(str(input.tool_name))) return '';
  const command = normCommand(objOf(input.tool_input).command).toLowerCase();
  return command ? checkEntries(env).find(e => e.toLowerCase() === command) || '' : '';
}

const gitEnv = env => ({ ...env, GIT_OPTIONAL_LOCKS: '0' });

function gitInfo(cwd, env) {
  if (!cwd || !path.isAbsolute(cwd)) return null;
  const r = childProcess.spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel', 'HEAD'], { env: gitEnv(env), encoding: 'utf8', windowsHide: true, timeout: GIT_TIMEOUT_MS });
  if (r.error || r.status !== 0) return null;
  const [top, head] = String(r.stdout).split(/\r?\n/).map(s => s.trim());
  return top && SHA.test(head || '') ? { top: path.resolve(top), head } : null;
}

function shellOf(env) {
  if (process.platform !== 'win32') return ['/bin/sh', ['-c']];
  const comspec = str(envGet(env, 'ComSpec')) || path.join(str(envGet(env, 'SystemRoot')) || path.join('C:', path.sep, 'Windows'), 'System32', 'cmd.exe');
  return [comspec, ['/d', '/c']];
}

// The working folder's fingerprint, or '' when any part fails or runs past its limit.
function treeOf(repo, env) {
  const [shell, pre] = shellOf(env);
  const parts = [];
  for (const command of TREE_PARTS) {
    const r = childProcess.spawnSync(shell, [...pre, command], { cwd: repo, env: gitEnv(env), encoding: 'utf8', windowsHide: true, timeout: TREE_TIMEOUT_MS });
    const out = !r.error && r.status === 0 ? String(r.stdout).trim() : '';
    if (!SHA.test(out)) return '';
    parts.push(out);
  }
  return parts.join(':');
}

function recordCheck(input, c, entry) {
  const git = gitInfo(str(input.cwd), c.env);
  if (!git) return;
  const record = { v: 1, repo: git.top, head: git.head, tree: treeOf(git.top, c.env), cmd: 'sha256:' + sha256(entry).slice(0, CHECK_HASH_CHARS), ok: true, at: c.now };
  atomic.writeJsonAtomic(path.join(c.orbDir, 'checks.json'), record);
}

function failCheck(orbDir, when = () => true) {
  const file = path.join(orbDir, 'checks.json');
  const checks = atomic.readJson(file, null);
  if (isObj(checks) && checks.ok === true && when(checks)) atomic.writeJsonAtomic(file, { ...checks, ok: false });
}

// A check counts only when its command finished here: not when it went to the background or was interrupted.
function afterCheck(input, c, passed) {
  const entry = checkFor(input, c.env);
  if (!entry) return;
  if (!passed) return failCheck(c.orbDir);
  const resp = objOf(input.tool_response);
  const finished = !idOf(resp.backgroundTaskId) && objOf(input.tool_input).run_in_background !== true && resp.interrupted !== true;
  return finished ? recordCheck(input, c, entry) : undefined;
}

const endLease = orbDir => fs.rmSync(path.join(orbDir, 'drive-lease.json'), { force: true });

// ---------- the context block ----------
function readContext(orbDir) {
  let text = '';
  try {
    text = fs.readFileSync(path.join(orbDir, 'context.txt'), 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return text.trim() ? { text, hash: sha256(text).slice(0, CTX_HASH_CHARS) } : { text: '', hash: '' };
}

const SEEN = 'context-seen.json';
const seenHash = orbDir => str(objOf(atomic.readJson(path.join(orbDir, SEEN), null)).hash);
const rememberContext = (orbDir, hash, now) => atomic.writeJsonAtomic(path.join(orbDir, SEEN), { v: 1, hash, at: now });
const forgetContext = orbDir => fs.rmSync(path.join(orbDir, SEEN), { force: true });

// ---------- today's team board (AIDINAL_ORB_KEY) ----------
function boardOrb(env) {
  const key = str(envGet(env, 'AIDINAL_ORB_KEY'));
  if (!key) return null;
  const get = name => str(envGet(env, name));
  return { key, name: get('AIDINAL_ORB_NAME') || 'Orb', board: get('AIDINAL_BOARD'), state: get('AIDINAL_ORB_STATE'), owner: get('AIDINAL_OWNER') };
}

const setState = (orb, word) => (orb.state ? atomic.writeTextAtomic(orb.state, `${word} ${Date.now()}`) : undefined);

function loadBoard(file) {
  const b = objOf(file ? atomic.readJson(file, {}) : {});
  return { ...b, orbs: objOf(b.orbs), notes: list(b.notes), inbox: objOf(b.inbox) };
}

function saveBoard(file, b) {
  if (file) atomic.writeTextAtomic(file, JSON.stringify({ ...b, notes: b.notes.slice(-BOARD_NOTES) }));
}

const withOrb = (b, key, fields) => ({ ...b, orbs: { ...b.orbs, [key]: { ...objOf(b.orbs[key]), ...fields } } });

function boardLines(b, orb, mine, now) {
  const others = Object.entries(b.orbs).filter(([k, o]) => k !== orb.key && isObj(o) && now - (Number(o.at) || 0) < BOARD_RECENT_MS && (o.task || o.last));
  const out = [];
  if (others.length) out.push(orb.owner ? `Other agents working for ${orb.owner} in Aidinal right now:` : 'Other agents working in Aidinal right now:');
  for (const [, o] of others) out.push(`- ${o.name} (${o.status === 'working' ? 'working now' : 'idle'})` + (o.task ? `: asked to "${o.task}"` : '') + (o.last ? `. Its last result: ${o.last}` : ''));
  const notes = b.notes.filter(n => isObj(n) && !n.to).slice(-BOARD_SHOWN_NOTES);
  if (notes.length) out.push('Notes the team has posted:', ...notes.map(n => `- ${n.from}: ${n.text}`));
  if (mine.length) out.push('Messages sent to you by other agents:', ...mine.filter(isObj).map(n => `- ${n.from}: ${n.text}`));
  return { out, roster: others.map(([, o]) => o.name).join(', ') };
}

function boardPrompt(input, c) {
  const orb = boardOrb(c.env);
  if (!orb) return '';
  setState(orb, 'working');
  const b = loadBoard(orb.board);
  const mine = list(b.inbox[orb.key]);
  const prev = objOf(b.orbs[orb.key]);
  const fields = { name: orb.name, task: clip(input.prompt, BOARD_TASK), status: 'working', session: str(input.session_id) || str(prev.session), at: c.now };
  const next = withOrb({ ...b, inbox: withoutKey(b.inbox, orb.key) }, orb.key, fields);
  saveBoard(orb.board, next);
  const { out, roster } = boardLines(next, orb, mine, c.now);
  if (!out.length) return '';
  return `<team-board>\nYou are ${orb.name}.` + (roster ? ` You can message these agents with an @Name line: ${roster}.` : '') + `\n${out.join('\n')}\n</team-board>\n`;
}

// A For the team line: "@Name: message" goes to that orb's inbox (and shows as a note to it); anything else is a note.
function route(b, line, orb, now) {
  const to = /^@([^:]+):\s*(.+)$/.exec(line);
  const want = to ? to[1].trim().toLowerCase() : '';
  const hit = to ? Object.entries(b.orbs).find(([k, o]) => k !== orb.key && isObj(o) && o.name && (String(o.name).toLowerCase() === want || String(o.name).toLowerCase().startsWith(want))) : null;
  if (!hit) return { ...b, notes: [...b.notes, { from: orb.name, text: clip(line, BOARD_NOTE), at: now }] };
  const inbox = { ...b.inbox, [hit[0]]: [...list(b.inbox[hit[0]]), { from: orb.name, text: clip(to[2], BOARD_MESSAGE), at: now }] };
  return { ...b, inbox, notes: [...b.notes, { from: orb.name, to: hit[1].name, text: clip(to[2], BOARD_NOTE), at: now }] };
}

function boardStop(text, c) {
  const orb = boardOrb(c.env);
  if (!orb) return;
  setState(orb, 'done');
  const did = section(text, 'Did');
  const plain = text.split(/\*\*For the team\*\*/i)[0].replace(/\*\*/g, '').replace(/^[ \t]*[-*][ \t]+/gm, '');
  const fields = { name: orb.name, last: did.length ? clip(did.join('; '), BOARD_LAST_DID) : clip(plain, BOARD_LAST_TEXT), status: 'idle', at: c.now };
  const start = withOrb(loadBoard(orb.board), orb.key, fields);
  saveBoard(orb.board, section(text, 'For the team').reduce((b, line) => route(b, line, orb, c.now), start));
}

// The orb wrote or changed a page: it becomes the orb's last mock, so a double-click can open it.
function boardMock(input, c) {
  const orb = boardOrb(c.env);
  const file = str(objOf(input.tool_input).file_path);
  if (!orb || !WRITE_TOOLS.includes(str(input.tool_name)) || !/\.html?$/i.test(file)) return;
  saveBoard(orb.board, withOrb(loadBoard(orb.board), orb.key, { name: orb.name, mock: file, mockAt: c.now }));
}

// "Claude is waiting for your input" after a finished turn is not a question: the orb stays done.
function boardNotify(input, c) {
  const orb = boardOrb(c.env);
  if (!orb) return;
  const kind = str(input.notification_type);
  const waiting = kind ? KEYS_KINDS.includes(kind) : !/waiting for your input/i.test(str(input.message));
  if (waiting) setState(orb, 'waiting');
}

// ---------- what each step does on disk before its line ----------
function tailLines(file, maxBytes) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    return (start > 0 ? lines.slice(1) : lines).map(l => l.trim()).filter(Boolean);
  } finally {
    fs.closeSync(fd);
  }
}

function assistantText(line) {
  let rec;
  try {
    rec = JSON.parse(line);
  } catch {
    return '';
  }
  if (!isObj(rec) || rec.type !== 'assistant' || !isObj(rec.message)) return '';
  return list(rec.message.content).filter(p => isObj(p) && p.type === 'text').map(p => str(p.text)).join('\n').trim();
}

// The last thing the model wrote this turn, from the session's own transcript (older versions give no last message).
function lastReply(transcriptPath) {
  const tp = str(transcriptPath);
  if (!tp || !path.isAbsolute(tp) || !/\.jsonl$/i.test(tp)) return '';
  const recent = tailLines(tp, TRANSCRIPT_TAIL_BYTES).slice(-TRANSCRIPT_LINES).reverse();
  return recent.map(assistantText).find(Boolean) || '';
}

function metaFrom(file, runId) {
  const meta = objOf(atomic.readJson(file, {}));
  return { atp: file.replace(/\.meta\.json$/i, '.jsonl'), model: str(meta.model), runId };
}

// An agent's meta file: subagents/agent-<id>.meta.json, or under subagents/workflows/<runId>/ for a workflow's agent.
function agentMeta(input) {
  const id = idOf(input.agent_id);
  const tp = str(input.transcript_path);
  if (!id || !tp || !path.isAbsolute(tp)) return {};
  const subagents = path.join(tp.replace(/\.jsonl$/i, ''), 'subagents');
  const name = `agent-${id}.meta.json`;
  if (fs.existsSync(path.join(subagents, name))) return metaFrom(path.join(subagents, name), '');
  let runs = [];
  try {
    runs = fs.readdirSync(path.join(subagents, 'workflows')).slice(0, META_SCAN_MAX);
  } catch {
    return {};
  }
  const runId = runs.find(r => ID.test(r) && fs.existsSync(path.join(subagents, 'workflows', r, name)));
  return runId ? metaFrom(path.join(subagents, 'workflows', runId, name), runId) : {};
}

function sessionStep(input, c) {
  const source = clip(input.source, SOURCE_MAX);
  atomic.writeJsonAtomic(path.join(c.orbDir, 'session.json'), { v: 1, session: clip(input.session_id, SESSION_MAX), source, at: c.now });
  const ctx = REPRINT_SOURCES.has(source) ? readContext(c.orbDir) : { text: '' };
  if (!ctx.text) {
    forgetContext(c.orbDir);
    return {};
  }
  rememberContext(c.orbDir, ctx.hash, c.now);
  return { facts: { ctx: ctx.hash }, print: printable(ctx.text) };
}

function promptStep(input, c) {
  const ctx = readContext(c.orbDir);
  const fresh = Boolean(ctx.text) && ctx.hash !== seenHash(c.orbDir);
  if (fresh) rememberContext(c.orbDir, ctx.hash, c.now);
  const board = tryDo('The team board could not be updated', () => boardPrompt(input, c));
  return { facts: fresh ? { ctx: ctx.hash } : {}, print: (fresh ? printable(ctx.text) : '') + (board.value || ''), problems: board.problems };
}

function postStep(input, c) {
  const facts = words.isShell(str(input.tool_name)) ? endShell(input, c) : taskOutput(input, c);
  const extra = [tryDo('The check could not be recorded', () => afterCheck(input, c, true)), tryDo('The team board could not be updated', () => boardMock(input, c))];
  return { facts, problems: extra.flatMap(x => x.problems) };
}

function failStep(input, c) {
  const check = tryDo('The check could not be updated', () => afterCheck(input, c, false));
  return { facts: failShell(input, c), problems: check.problems };
}

function stopStep(input, c) {
  const reply = str(input.last_assistant_message) || lastReply(input.transcript_path);
  const board = tryDo('The team board could not be updated', () => boardStop(reply, c));
  return { facts: { reply }, problems: board.problems };
}

const STEPS = {
  session: sessionStep,
  prompt: promptStep,
  pre: (input, c) => { startShell(input, c); return {}; },
  post: postStep,
  fail: failStep,
  stop: stopStep,
  stopfail: () => ({}),
  notify: (input, c) => { boardNotify(input, c); return {}; },
  task: () => ({}),
  substart: input => ({ facts: { meta: agentMeta(input) } }),
  substop: () => ({}),
};

// ---------- the prewrite gate ----------
const systemRoot = env => str(envGet(env, 'SystemRoot')) || str(envGet(env, 'windir')) || path.join('C:', path.sep, 'Windows');

// A path read the way guard.ps1's Resolve-PathFrom reads it: quotes trimmed, \\?\ dropped, ~ and /c/ expanded.
function resolveFrom(base, p, env) {
  let q = str(p).trim().replace(/^["']+|["']+$/g, '');
  if (!q) return '';
  if (q.startsWith('\\\\?\\')) q = q.slice(4);
  if (q === '~' || q.startsWith('~/') || q.startsWith('~\\')) q = str(envGet(env, 'USERPROFILE')) + q.slice(1);
  const drive = /^\/([a-zA-Z])(\/|$)/.exec(q);
  if (drive) q = `${drive[1]}:/${q.slice(3)}`;
  return path.resolve(base, q).replace(/[\\/]+$/, '');
}

// A path only the guard should judge: a stream or drive-relative colon, a wildcard, a device or share, a trailing dot.
function unusual(p) {
  const q = str(p).trim().replace(/^["']+|["']+$/g, '').replace(/^\\\\\?\\/, '');
  if (/[*?"<>|\u0000-\u001f]/.test(q) || /^[\\/]{2}/.test(q)) return true;
  if (q.indexOf(':') >= 0 && !(q.indexOf(':') === 1 && /^[A-Za-z]:[\\/]/.test(q) && q.indexOf(':', 2) < 0)) return true;
  return /[. ]$/.test(q.split(/[\\/]/).pop());
}

// The path with every link, short name, device prefix and stream name resolved, through the nearest folder that
// exists. Windows drops trailing dots and spaces from a new file's name, so they go here too.
function realOf(full) {
  let dir = full;
  let rest = [];
  for (let i = 0; i < REAL_DEPTH_MAX; i += 1) {
    try {
      const named = rest.length ? [...rest.slice(0, -1), rest[rest.length - 1].replace(/[. ]+$/, '')] : [];
      return path.join(fs.realpathSync.native(dir), ...named);
    } catch {
      const up = path.dirname(dir);
      if (up === dir) return '';
      rest = [path.basename(dir), ...rest];
      dir = up;
    }
  }
  return '';
}

function likeRegex(glob) {
  const body = str(glob).split('').map(ch => (ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${body}$`, 'i');
}

function relativeTo(base, full) {
  if (!base || !full.toLowerCase().startsWith(base.toLowerCase() + path.sep)) return '';
  return full.slice(base.length + 1).split(path.sep).join('/');
}

// Whether a full path is one guard-rules.json protects: under the app, AIDINAL_DATA or AIDINAL_ORB_DIR, or anywhere.
function isProtected(full, rules, env, cwd) {
  const prot = objOf(rules.protected);
  const sets = [[ROOT, prot.root], [str(envGet(env, 'AIDINAL_DATA')), prot.data], [str(envGet(env, 'AIDINAL_ORB_DIR')), prot.orb]];
  for (const [dir, globs] of sets) {
    const lexical = dir ? resolveFrom(cwd, dir, env) : '';
    for (const base of new Set([lexical, lexical && realOf(lexical)])) {
      const rel = relativeTo(base, full);
      if (rel && list(globs).some(g => likeRegex(g).test(rel))) return true;
    }
  }
  const slashed = full.split(path.sep).join('/').toLowerCase();
  return list(prot.anywhere).some(end => slashed.endsWith('/' + str(end).toLowerCase()));
}

function readRules() {
  const rules = atomic.readJson(RULES_FILE, null);
  if (!isObj(rules) || !isObj(rules.protected)) throw new Error('guard-rules.json could not be read');
  return rules;
}

// What goes to the guard: nothing for a plain path; the call itself; or, when a link, a short name, a device prefix
// or a stream name hid one of Aidinal's own files, the call with the real path, so the guard judges the real file.
function guardCall(input, env) {
  const toolInput = objOf(input.tool_input);
  const key = str(toolInput.file_path) ? 'file_path' : 'notebook_path';
  const given = str(toolInput[key]);
  const cwd = resolveFrom(process.cwd(), str(input.cwd), env) || process.cwd();
  const full = given ? resolveFrom(cwd, given, env) : '';
  if (!full) return { send: true, paths: [] };
  const rules = readRules();
  const real = realOf(full);
  const paths = [full, real].filter(Boolean);
  if (isProtected(full, rules, env, cwd)) return { send: true, paths };
  if (real && real.toLowerCase() !== full.toLowerCase() && isProtected(real, rules, env, cwd)) {
    return { send: true, paths, call: { ...input, tool_input: { ...toolInput, [key]: real } } };
  }
  return { send: unusual(given), paths };
}

const block = (stderr, sentence) => { stderr.write(sentence + '\n'); return 2; };

function runGuard(raw, input, env, io) {
  const given = str(list(io.args)[0]);
  const powershell = given && path.isAbsolute(given) ? given : path.join(systemRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = childProcess.spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', GUARD_FILE],
    { input: raw, env, encoding: 'utf8', windowsHide: true, timeout: GUARD_WAIT_MS, maxBuffer: GUARD_OUTPUT_MAX });
  if (r.error) return block(io.stderr, `Aidinal could not start its guard for this write, so the write was blocked. The error was: ${r.error.message}.`);
  if (r.stdout) io.stdout.write(r.stdout);
  if (r.stderr) io.stderr.write(r.stderr);
  if (r.status === 0) return 0;
  if (io.orbDir) {
    const tool = clip(input.tool_name, TOOL_MAX);
    atomic.appendLine(path.join(io.orbDir, 'events.jsonl'), { t: Date.now(), e: 'denied', id: idOf(input.tool_use_id), tool, say: words.say(tool, objOf(input.tool_input)) });
  }
  return 2;
}

const orbDirOf = env => {
  const dir = str(envGet(env, 'AIDINAL_ORB_DIR')).trim();
  return dir && path.isAbsolute(dir) ? path.resolve(dir) : '';
};

function invalidateCheck(orbDir, paths) {
  const inside = (file, dir) => Boolean(dir) && (file.toLowerCase() === dir.toLowerCase() || file.toLowerCase().startsWith(dir.toLowerCase() + path.sep));
  failCheck(orbDir, checks => {
    const repo = str(checks.repo) ? path.resolve(str(checks.repo)) : '';
    return paths.some(p => inside(p, repo) || inside(p, repo && realOf(repo)));
  });
}

// Synchronous, before the write: a write in the checked repo makes the check stale, and a write to one of Aidinal's
// own files waits for the guard. Anything that goes wrong here blocks the write (exit 2).
function prewrite(raw, env, io) {
  try {
    const input = parseInput(raw);
    if (!input) return block(io.stderr, 'Aidinal could not read this write, so the write was blocked.');
    if (!WRITE_TOOLS.includes(str(input.tool_name))) return 0;
    const call = guardCall(input, env);
    const orbDir = orbDirOf(env);
    if (orbDir && call.paths.length) invalidateCheck(orbDir, call.paths);
    if (!call.send) return 0;
    return runGuard(call.call ? JSON.stringify(call.call) : raw, input, env, { ...io, orbDir });
  } catch (e) {
    return block(io.stderr, `Aidinal's write check hit an error, so the write was blocked. The error was: ${String(e && e.message).replace(/\.$/, '')}.`);
  }
}

// ---------- the entry point ----------
function readStdin(stream) {
  return new Promise(resolve => {
    if (!stream || typeof stream.on !== 'function') return resolve('');
    const chunks = [];
    let size = 0;
    stream.on('data', d => {
      const b = Buffer.isBuffer(d) ? d : Buffer.from(String(d));
      size += b.length;
      if (size <= STDIN_MAX_BYTES) chunks.push(b);
    });
    stream.on('end', () => resolve(size <= STDIN_MAX_BYTES ? Buffer.concat(chunks).toString('utf8') : null));
    stream.on('error', () => resolve(null));
    return undefined;
  });
}

function parseInput(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const v = JSON.parse(raw.replace(/^\uFEFF/, ''));
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

function record(word, input, c, stdout) {
  const step = tryDo('This step could not be fully recorded', () => STEPS[word](input, c));
  const result = objOf(step.value);
  const line = toEvent(word, input, c.now, objOf(result.facts));
  const written = line ? tryDo('The event line could not be written', () => atomic.appendLine(path.join(c.orbDir, 'events.jsonl'), line)) : { problems: [] };
  if (str(result.print)) stdout.write(result.print);
  return [...step.problems, ...list(result.problems), ...written.problems];
}

/**
 * Runs one hook: reads the input on stdin, writes the orb's files, prints what Claude Code should add to the turn,
 * and gives the exit code. Step hooks always exit 0 (a problem is told on stderr); prewrite exits 2 to block.
 * @param {string} event the step word from the settings (tool is the old name of post)
 * @param {object} [env]
 * @param {import('stream').Readable} [stdin]
 * @param {{write: Function}} [stdout]
 * @param {{write: Function}} [stderr]
 * @param {string[]} [args] the words after the step word; prewrite's first one is the PowerShell to run the guard with
 * @returns {Promise<number>}
 */
async function main(event, env = process.env, stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, args = []) {
  const word = event === 'tool' ? 'post' : str(event);
  const raw = await readStdin(stdin);
  if (word === 'prewrite') return prewrite(raw, env, { stdout, stderr, args });
  const orbDir = orbDirOf(env);
  if (!orbDir) return 0;
  const lease = LEASE_ENDS.has(word) ? tryDo('The drive lease could not be ended', () => endLease(orbDir)) : { problems: [] };
  const input = parseInput(raw);
  const known = Object.hasOwn(STEPS, word);
  const problems = [
    ...lease.problems,
    ...(!known ? [`The Aidinal hook does not know the step word "${clip(word, 40)}", so it recorded nothing.`] : []),
    ...(known && !input ? ['The Aidinal hook could not read this hook input, so it recorded nothing.'] : []),
    ...(known && input ? record(word, input, { env, orbDir, now: Date.now() }, stdout) : []),
  ];
  if (problems.length) stderr.write(problems.join(' ') + '\n');
  return 0;
}

module.exports = { main, toEvent };
