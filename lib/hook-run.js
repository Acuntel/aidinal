'use strict';
// What hook.js does inside an orb (formats.md "Hook event line", "Per-shell files", "Session and checks files").
// One hook input becomes one line in <orb>/events.jsonl. A shell's command, output and error go only to its own
// shells/<id> files, which lib/bg-output.js keeps. SessionStart writes session.json, and Stop, StopFailure,
// SessionStart and the next prompt end a drive lease. A listed check command writes checks.json from the snapshot its
// precheck took before it ran (lib/hook-checks.js), once the memory gate (lib/hook-ram.js) let it run. The orb's
// context block is printed when it changed, and the main orb's brief (brief.txt, behind AIDINAL_HUB=1) in its place.
// The prompt gate and the prewrite gate (lib/hook-prewrite.js) stop a prompt or a write that runs into another orb's
// files, and the prewrite gate sends writes to Covort's own files to guard.ps1. The team board, the state word and
// every other shared file belong to the main process: the hook writes only in the orb's own folder (and, for the
// memory gate, in <data>/memory). Without AIDINAL_ORB_DIR nothing is written, and no command, output or error text
// ever goes in an event line.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const atomic = require('./atomic.js');
const words = require('./step-words.js');
const shells = require('./bg-output.js');
const checks = require('./hook-checks.js');
const gates = require('./hook-prewrite.js');
const ram = require('./hook-ram.js');
const { envGet } = require('./paths.js');
const { clip, keep, looksSecret } = require('./redact.js');

const LINE_MAX_BYTES = 8 * 1024;
const STDIN_MAX_BYTES = 128 * 1024 * 1024;
const PATH_MAX = 1024;
const TOOL_MAX = 120;
const TYPE_MAX = 60;
const MODEL_MAX = 60;
const SESSION_MAX = 80;
const SOURCE_MAX = 20;
const STATUS_MAX = 20;
const TASK_ID_MAX = 40;
const TASK_MAX = 160;
const LINES_READ = 4096;          // a prompt's line breaks are kept from this much of it at most (keepLines)
const SUBJECT_MAX = 80;
const ASK_MAX = 300;
const OPTION_MAX = 60;
const OPTIONS_MAX = 10;
const DID_MAX = 100;
const DIDS_MAX = 8;
const QUESTIONS_MAX = 4;
const BG_TASKS_MAX = 50;
const TODOS_MAX = 100;
const WF_NAME_MAX = 48;
const WF_NAME_WORDS = 6;
const SENTENCE_MAX = 300;
const CTX_HASH_CHARS = 16;
// formats.md "Injected context block": one <aidinal> block of at most lib/context-block.js CAP characters (repeated
// here, so the hook loads no more files); enough bytes are read for the cap in any characters.
const CONTEXT_CAP = 1500;
const CONTEXT_READ_MAX = 8 * 1024;
// lib/context-block.js keeps < and > out of the words, so a block has no other tag inside it.
const ONE_BLOCK = /^<aidinal>[^<>]*<\/aidinal>$/;
const TRANSCRIPT_TAIL_BYTES = 512 * 1024;
const TRANSCRIPT_LINES = 60;
const META_SCAN_MAX = 200;
const PROMPT_BLOCKED = 2;
const MEMORY_REFUSED = 2;

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const KEYS_KINDS = Object.freeze(['permission_prompt', 'elicitation_dialog']);
const STEP_WORDS = new Set(['pre', 'post', 'fail']);
// An Approve lasts the rest of its turn. A turn the person interrupts runs no Stop, so the next prompt ends it too.
const LEASE_ENDS = new Set(['stop', 'stopfail', 'session', 'prompt']);
const REPRINT_SOURCES = new Set(['clear', 'compact', 'resume', 'fork']);
// A background task's type, read by the word it holds (local_bash is a shell, local_agent an agent).
const TASK_KINDS = Object.freeze([['workflow', 'workflow'], ['monitor', 'monitor'], ['agent', 'agent'], ['teammate', 'agent']]);
const ERR_KINDS = Object.freeze([['auth', /auth|\b401\b|unauthori[sz]ed|log ?in\b/i], ['limit', /rate[_ -]?limit|usage limit|\b429\b|quota/i]]);
const RUN_IN_PATH = /[\\/]subagents[\\/]workflows[\\/]([A-Za-z0-9_-]{1,128})[\\/]/;
// Halving a Stop's list would make the tasks it left out look ended: it is kept whole, or dropped last (no list).
const WHOLE_LISTS = new Set(['bgTasks']);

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

// The question a reply ends on in plain words, as a short clarifying answer does with no **Questions** section ("Do you
// mean the lead agent, or a file?"): the last sentence of its last line, without markdown or a list mark, when it ends
// in a question mark; '' otherwise.
function plainQuestion(text) {
  const lines = str(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const last = (lines[lines.length - 1] || '').replace(/^(?:[-*>]|\d+[.)])\s+/, '').replace(/[*_`]+/g, '').trim();
  if (!last.endsWith('?')) return '';
  return keep(last.split(/(?<=[.?!])\s+/).pop(), ASK_MAX);
}
const kindOf = type => (TASK_KINDS.find(([word]) => str(type).toLowerCase().includes(word)) || [null, 'shell'])[1];

// The background tasks a Stop lists. A list that came, even empty, is kept: an empty one says every task ended, while
// a line with no list says the version sent none (bgend is read from these lists).
function bgTasksOf(v) {
  if (!Array.isArray(v)) return undefined;
  return v.filter(isObj).map(t => ({ id: idOf(t.id), type: kindOf(t.type), status: clip(t.status, STATUS_MAX) }))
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

// A workflow's own name in a few plain words ("restomo-update" is "Restomo update"; a word in capitals stays so), or ''
// when the name is anything but a few words of letters and digits, or looks secret.
function workflowWords(name) {
  const raw = typeof name === 'string' ? keep(name, WF_NAME_MAX) : '';   // a clipped name ends in an ellipsis, so it fails below
  if (!raw || !/^[A-Za-z0-9 _-]+$/.test(raw)) return '';
  const parts = raw.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean);
  if (!parts.length || parts.length > WF_NAME_WORDS) return '';
  const said = parts.map(w => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase())).join(' ');
  return said.charAt(0).toUpperCase() + said.slice(1);
}

// The Workflow call's words with the name its response gives (the call itself has none), so its line can say which
// workflow ran: "Running a workflow: Restomo update".
function workflowSay(tool, toolInput, resp) {
  const name = workflowWords(resp.workflowName);
  return name ? { say: `${words.say(tool, toolInput)}: ${name}` } : {};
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
  return { bg: true, bgId: taskId, out: str(facts.output), wf: { taskId, runId: idOf(resp.runId) }, ...workflowSay(tool, toolInput, resp) };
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

/**
 * A prompt's words for its task line (TB decision 2): its line breaks kept, so a "you" line reaches the phone with them,
 * each line's runs of spaces one space and at most one blank line, cut at n characters as clip cuts one line. It is
 * judged exactly as keep judges it, on one line, and with its breaks too. A prompt with no line break is keep's own
 * words. Only the first LINES_READ characters are read for the breaks, so a long paste costs the hook no more than keep
 * does; when those do not fill the cut, the one line stands.
 * @param {*} s
 * @param {number} n
 * @returns {string}
 */
function keepLines(s, n) {
  const flat = keep(s, n);
  if (!flat || typeof s !== 'string' || !/[\r\n]/.test(s)) return flat;
  const lines = s.slice(0, LINES_READ).replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > LINES_READ && lines.length <= n) return flat;
  const kept = lines.length > n ? `${lines.slice(0, Math.max(0, n - 1)).trimEnd()}\u2026` : lines;
  return looksSecret(kept) ? '' : kept;
}

const sessionOf = input => ({ session: clip(input.session_id, SESSION_MAX), tp: pathText(input.transcript_path) });
const runIdOf = atp => (RUN_IN_PATH.exec(str(atp)) || [])[1] || '';

const BUILDERS = {
  session: (input, facts) => ({ ...sessionOf(input), cwd: pathText(input.cwd), source: clip(input.source, SOURCE_MAX), ctx: facts.ctx }),
  prompt: (input, facts) => ({ ...sessionOf(input), cwd: pathText(input.cwd), task: keepLines(input.prompt, TASK_MAX), ctx: facts.ctx }),
  pre: preFields,
  post: postFields,
  fail: failFields,
  stop: (input, facts) => {
    const text = str(input.last_assistant_message) || str(facts.reply);
    const questions = questionsOf(text);
    return { ...sessionOf(input), did: didOf(text), questions, asks: questions.length ? '' : plainQuestion(text), bgTasks: bgTasksOf(input.background_tasks) };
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

// A line stays under 8 KB: the longest list is halved until it fits, then the longest optional texts go. A Stop's
// background task list is never halved: it is whole or, as a last resort, gone.
function fit(line) {
  if (bytesOf(line) < LINE_MAX_BYTES) return line;
  const lists = Object.keys(line).filter(k => !WHOLE_LISTS.has(k) && Array.isArray(line[k]) && line[k].length > 1);
  if (lists.length) {
    const key = lists.reduce((a, b) => (bytesOf(line[a]) >= bytesOf(line[b]) ? a : b));
    return fit({ ...line, [key]: line[key].slice(0, Math.ceil(line[key].length / 2)) });
  }
  const drop = ['ask', 'asks', 'atp', 'tp', 'cwd', 'out', 'files', 'did', 'questions', 'options', 'bgTasks', 'plan'].find(k => k in line);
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
  const tasks = Array.isArray(fields.bgTasks) ? { bgTasks: fields.bgTasks } : {};
  return fit({ t: now, e: event, ...compact(fields), ...tasks, ...always });
}

// ---------- the drive lease ----------
const endLease = orbDir => fs.rmSync(path.join(orbDir, 'drive-lease.json'), { force: true });

// ---------- the context block, or the main orb's brief ----------
// A sub orb is given its context.txt, one <aidinal> block. The main orb (AIDINAL_HUB=1) is given Covort's brief.txt
// instead, one <orbs> block of at most BRIEF_CAP characters (lib/hub-chat.js briefText writes at most 3,000), with its
// own seen file: one file is read either way, and a sub orb never reads the brief.
const BRIEF_CAP = 3200;
const BRIEF_READ_MAX = 16 * 1024;
const ONE_BRIEF = /^<orbs>[^<>]*<\/orbs>$/;
const BLOCKS = Object.freeze({
  orb: Object.freeze({ file: 'context.txt', seen: 'context-seen.json', one: ONE_BLOCK, tag: '<aidinal>', cap: CONTEXT_CAP, readMax: CONTEXT_READ_MAX, whose: 'The orb\'s', to: 'the orb' }),
  hub: Object.freeze({ file: 'brief.txt', seen: 'brief-seen.json', one: ONE_BRIEF, tag: '<orbs>', cap: BRIEF_CAP, readMax: BRIEF_READ_MAX, whose: 'The main orb\'s', to: 'the main orb' }),
});
const blockFor = env => (envGet(env, 'AIDINAL_HUB') === '1' ? BLOCKS.hub : BLOCKS.orb);

const NO_CONTEXT = Object.freeze({ text: '', hash: '' });
const notGiven = (kind, why) => ({ ...NO_CONTEXT, problem: `${kind.whose} ${kind.file} ${why}, so it was not given to ${kind.to}.` });

// The first bytes of a file, one more than asked for when it holds more; null when it does not exist.
function readHead(file, max) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  try {
    const buf = Buffer.alloc(max + 1);
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0));
  } finally {
    fs.closeSync(fd);
  }
}

// Only one block of its kind within its cap is given: anything else could crowd the prompt, and a JSON object on the
// hook's stdout would be read as the hook's own answer. A file that cannot be read is told, and never stops the step.
function readContext(orbDir, kind) {
  let bytes;
  try {
    bytes = readHead(path.join(orbDir, kind.file), kind.readMax);
  } catch (e) {
    return notGiven(kind, `could not be read (${clip(str(e && e.code) || 'an error', 20)})`);
  }
  if (!bytes) return NO_CONTEXT;
  if (bytes.length > kind.readMax) return notGiven(kind, `is longer than ${kind.readMax} bytes`);
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  const block = text.trim();
  if (!block) return NO_CONTEXT;
  if (!kind.one.test(block)) return notGiven(kind, `is not one ${kind.tag} block`);
  if (block.length > kind.cap) return notGiven(kind, `is longer than ${kind.cap} characters`);
  return { text, hash: sha256(text).slice(0, CTX_HASH_CHARS) };
}

const problemsOf = ctx => (ctx.problem ? [ctx.problem] : []);

const seenHash = (orbDir, kind) => str(objOf(atomic.readJson(path.join(orbDir, kind.seen), null)).hash);
const rememberContext = (orbDir, kind, hash, now) => atomic.writeJsonAtomic(path.join(orbDir, kind.seen), { v: 1, hash, at: now });
const forgetContext = (orbDir, kind) => fs.rmSync(path.join(orbDir, kind.seen), { force: true });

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
  const old = tryDo('Old check starts could not be cleared', () => checks.clearOldStarts(c.orbDir, c.now));
  const kind = blockFor(c.env);
  const ctx = REPRINT_SOURCES.has(source) ? readContext(c.orbDir, kind) : NO_CONTEXT;
  if (!ctx.text) {
    forgetContext(c.orbDir, kind);
    return { problems: [...old.problems, ...problemsOf(ctx)] };
  }
  rememberContext(c.orbDir, kind, ctx.hash, c.now);
  return { facts: { ctx: ctx.hash }, print: printable(ctx.text), problems: old.problems };
}

// A prompt that runs into another orb's files is blocked with the gate's sentence, and no prompt line is written: the
// status part reads blocked-prompt.json instead. The gate's own errors never block.
function promptStep(input, c) {
  const gate = tryDo('The prompt could not be compared with what the other orbs are touching', () => gates.promptGate(input, c.orbDir, c.now));
  if (gate.value) return { blocked: gate.value.text };
  const kind = blockFor(c.env);
  const ctx = readContext(c.orbDir, kind);
  const fresh = Boolean(ctx.text) && ctx.hash !== seenHash(c.orbDir, kind);
  if (fresh) rememberContext(c.orbDir, kind, ctx.hash, c.now);
  return { facts: fresh ? { ctx: ctx.hash } : {}, print: fresh ? printable(ctx.text) : '', problems: [...gate.problems, ...problemsOf(ctx)] };
}

function postStep(input, c) {
  const facts = words.isShell(str(input.tool_name)) ? shells.endShell(input, c) : shells.taskOutput(input, c);
  const check = tryDo('The check could not be recorded', () => checks.afterCheck(input, c, true));
  return { facts, problems: check.problems };
}

function failStep(input, c) {
  const check = tryDo('The check could not be updated', () => checks.afterCheck(input, c, false));
  return { facts: shells.failShell(input, c), problems: check.problems };
}

const STEPS = {
  session: sessionStep,
  prompt: promptStep,
  pre: (input, c) => { shells.startShell(input, c); return {}; },
  post: postStep,
  fail: failStep,
  stop: input => ({ facts: { reply: str(input.last_assistant_message) || lastReply(input.transcript_path) } }),
  stopfail: () => ({}),
  notify: () => ({}),
  task: () => ({}),
  substart: input => ({ facts: { meta: agentMeta(input) } }),
  substop: () => ({}),
};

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

function record(word, input, c, stdout) {
  const step = tryDo('This step could not be fully recorded', () => STEPS[word](input, c));
  const result = objOf(step.value);
  if (str(result.blocked)) return { blocked: result.blocked, problems: step.problems };
  const line = toEvent(word, input, c.now, objOf(result.facts));
  const written = line ? tryDo('The event line could not be written', () => atomic.appendLine(path.join(c.orbDir, 'events.jsonl'), line)) : { problems: [] };
  if (str(result.print)) stdout.write(result.print);
  return { blocked: '', problems: [...step.problems, ...list(result.problems), ...written.problems] };
}

// The synchronous PreToolUse precheck. First the memory gate (lib/hook-ram.js, only with its gate= word): a heavy step
// waits while memory is low and is refused, exit 2 with one sentence, after the longest wait; a gate that fails lets
// the step run. Then, for a listed check that runs, the snapshot its post hook needs, taken after the wait so it
// matches what runs. It never decides a permission. When it cannot keep a snapshot, the check's pass does not count,
// which is the safe way to fail.
async function precheck(raw, env, orbDir, args, stderr) {
  const input = gates.parseInput(raw);
  if (!input) return 0;
  const held = await ram.gate(input, env, args).catch(e => ({ run: true, problem: ram.says.failed(e) }));
  if (held.run === false) {
    stderr.write(printable(held.say));
    return MEMORY_REFUSED;
  }
  if (held.problem) stderr.write(printable(held.problem));
  tryDo('The check could not be started', () => checks.precheck(input, { orbDir, env, now: Date.now() }));
  return 0;
}

/**
 * Runs one hook: reads the input on stdin, writes the orb's files, prints what Claude Code should add to the turn,
 * and gives the exit code. Step hooks exit 0 (a problem is told on stderr); the prompt gate exits 2 to block a prompt
 * that runs into another orb's files, prewrite exits 2 to block a write, and precheck exits 2 when the memory gate
 * held a step for its longest wait.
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
  if (word === 'prewrite') return gates.prewrite(raw, env, { stdout, stderr, args });
  const orbDir = gates.orbDirOf(env);
  if (!orbDir) return 0;
  if (word === 'precheck') return precheck(raw, env, orbDir, args, stderr);
  const lease = LEASE_ENDS.has(word) ? tryDo('The drive lease could not be ended', () => endLease(orbDir)) : { problems: [] };
  const input = gates.parseInput(raw);
  const known = Object.hasOwn(STEPS, word);
  const done = known && input ? record(word, input, { env, orbDir, now: Date.now() }, stdout) : { blocked: '', problems: [] };
  const said = [
    done.blocked,
    ...lease.problems,
    ...(!known ? [`The Covort hook does not know the step word "${clip(word, 40)}", so it recorded nothing.`] : []),
    ...(known && !input ? ['The Covort hook could not read this hook input, so it recorded nothing.'] : []),
    ...done.problems,
  ].filter(Boolean);
  if (said.length) stderr.write(said.join(' ') + '\n');
  return done.blocked ? PROMPT_BLOCKED : 0;
}

module.exports = { main, toEvent };
