'use strict';
// Folds an orb's hook event lines (formats.md "Hook event line") into the status it publishes
// (formats.md "The status an orb publishes"): the main agent, satellites, plan steps, the state by
// spec line 82, and the public view. Pure: no files and no clock; inputs are never changed.
const { nameFor, shouldRename } = require('./orb-name.js');
const touching = require('./touching.js');

const CAPS = Object.freeze({
  doing: 120, say: 120, step: 120, publicSay: 60, done: 8, doneChars: 100, question: 300, option: 60, options: 10,
  failed: 200, name: 80, files: 30, satellites: 400, publicSatellites: 40, finished: 300, calls: 50, task: 160, title: 120,
});
const QUIET_MS = 90 * 1000;
const MINUTE_MS = 60 * 1000;
const RUNNING = 'running';
const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
const AGENT_TOOLS = ['Agent', 'Task'];
const WORKFLOW_TOOL = 'Workflow';
const ASK_TOOL = 'AskUserQuestion';
const KEYS_KINDS = ['permission_prompt', 'elicitation_dialog'];
const END_STATES = { completed: 'done', done: 'done', success: 'done', failed: 'failed', error: 'failed', killed: 'stopped', stopped: 'stopped', cancelled: 'stopped' };
const FAIL_TEXT = {
  auth: 'Claude Code needs you to sign in again.',
  limit: 'The usage limit for this account was reached.',
  other: 'Claude Code stopped this turn with an error.',
};
const PUBLIC_KEYS = Object.freeze([
  'v', 'id', 'name', 'owner', 'computer', 'model', 'workspace', 'state', 'waiting', 'mainFailed', 'step', 'doing', 'done',
  'question', 'options', 'failed', 'touching', 'tokens', 'minutes', 'driving', 'sats', 'at',
]);

// ---------- text that may leave the computer ----------
// One letter of each key prefix sits in brackets so this file never holds a literal the repo's secret scan looks for.
const SECRET_PATTERNS = [
  /s[k]-ant-[A-Za-z0-9_-]{8,}/, /\bs[k]-[A-Za-z0-9_-]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bgithu[b]_pat_[A-Za-z0-9_]{20,}/,
  /\bxo[x][abprs]-[A-Za-z0-9-]{8,}/, /\bA[K]IA[0-9A-Z]{16}\b/, /-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}/,
  /\be[y]J[A-Za-z0-9_-]{6,}\.e[y]J[A-Za-z0-9_-]{4,}\./, /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/i,
];
const LONG_TOKEN = /[A-Za-z0-9+=_-]{32,}/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ALLOWED_EMAIL = /^(?:noreply@anthropic\.com|[^@]+@example\.com)$/i;
const CODE_PATTERNS = [
  /`/, /[{}]/, /=>/, /\b\w+\((?!s\))/, /;\s*$/m, /<\/?[a-z][\w-]*(?:\s[^>]*)?>/i, /\$\(/, /&&|\|\|/, /^\s*[$>#]\s+\S/,
  /(?:^|\s)--?[a-z][\w-]*/, /\b(?:const|let|var)\s+\w+\s*=/, /\bfunction\s*\w*\s*\(/, /\bimport\s+[\w{*][^\n]*\bfrom\b/,
  /\bexport\s+(?:default|const|function|class)\b/, /\bdef\s+\w+\s*\(/, /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n]*\b(?:FROM|INTO|SET|WHERE)\b/,
  /\bgit\s+(?:push|pull|commit|checkout|reset|rebase|merge|clone|add|rm|stash|log|diff|status|fetch|branch|tag|revert|switch|restore|clean|cherry-pick)\b/,
  /\bnpm\s+(?:run|test|install|i|ci|publish|start|exec|update|uninstall)\b/, /\b(?:npx|yarn|pnpm|docker|kubectl|curl|wget|sudo|winget|choco)\s+\S/,
  /\bpip3?\s+install\b/, /\bpython3?\s+(?:-m\s+\w|[\w./\\-]+\.py\b)/, /\bnode\s+[\w./\\-]+\.[cm]?js\b/,
];
const WIN_PATH = /(?:(?<![A-Za-z])[A-Za-z]:|\\\\[^\\\s]+|(?<!\S)~|%[A-Za-z_]+%)[\\/][^\s"'<>|]*/g;
const POSIX_PATH = /(^|[\s("'=])\/(?:[^\s/"'<>]+\/)+[^\s/"'<>]*/g;

const baseName = p => p.split(/[\\/]+/).filter(Boolean).pop() || '';

function clip(s, n) {
  const text = (typeof s === 'string' || typeof s === 'number' ? String(s) : '').replace(/\s+/g, ' ').trim();
  return text.length > n ? text.slice(0, Math.max(0, n - 1)).trimEnd() + '…' : text;
}

function looksSecret(s) {
  const text = String(s || '');
  if (SECRET_PATTERNS.some(p => p.test(text))) return true;
  if ((text.match(LONG_TOKEN) || []).some(t => /\d/.test(t) && /[A-Za-z]/.test(t))) return true;
  return (text.match(EMAIL) || []).some(e => !ALLOWED_EMAIL.test(e));
}

function looksLikeCode(s) {
  const text = String(s || '');
  return CODE_PATTERNS.some(p => p.test(text));
}

// Absolute paths become their last part, so no user folder leaves the computer.
function stripPaths(s) {
  return String(s || '')
    .replace(WIN_PATH, m => baseName(m))
    .replace(POSIX_PATH, (m, lead) => lead + baseName(m.slice(lead.length)));
}

// One line of plain words for anything that may be published: no path, code or secret.
function safeText(s, n) {
  const text = stripPaths(clip(s, 4 * n + 200));
  if (!text || looksSecret(text) || looksLikeCode(text)) return '';
  return clip(text, n);
}

// ---------- small pure helpers ----------
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isStatus = s => isObj(s) && Array.isArray(s.satellites) && isObj(s.local);
const isEvent = e => isObj(e) && typeof e.e === 'string' && Number.isFinite(e.t);
const sentence = s => { const t = clip(s, CAPS.doneChars - 1).replace(/[\s.:;,]+$/, ''); return t ? t[0].toUpperCase() + t.slice(1) + '.' : ''; };

function remember(ids, id, cap = CAPS.finished) {
  return ids.includes(id) ? ids : [...ids, id].slice(-cap);
}

function addDoneTo(done, text, cap = CAPS.done) {
  const line = clip(text, CAPS.doneChars);
  if (!line || done.includes(line)) return done;
  return [...done, line].slice(-cap);
}

const addDone = (s, text) => ({ ...s, done: addDoneTo(s.done, text) });

function failSentence(given, before) {
  const said = clip(given, CAPS.doneChars);
  if (/[.?]$/.test(said)) return said;
  const what = (said || clip(before, CAPS.doneChars)).replace(/[\s.:;,]+$/, '');
  return what ? `${what} did not work.` : 'A step did not work.';
}

function modelOf(m) {
  if (isObj(m)) return { id: str(m.id), name: str(m.name) };
  return { id: str(m), name: '' };
}

function empty(orb) {
  const o = isObj(orb) ? orb : {};
  return {
    v: 2, id: str(o.id), name: str(o.name), owner: str(o.owner), computer: str(o.computer), model: modelOf(o.model),
    workspace: str(o.workspace) || 'personal', state: 'idle', waiting: null, mainFailed: '', step: null, doing: '', done: [],
    question: '', options: [], failed: '', touching: { project: '', areas: [], files: [] }, tokens: 0, minutes: 0, driving: false,
    sats: { agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } }, satellites: [], at: 0,
    local: {
      turn: 'none', turnAt: 0, endAt: 0, lastAt: 0, busyMs: 0, doingAt: 0, inFlight: {}, finished: [], steps: 0,
      session: '', source: '', sessionSeen: false, exited: false, exitCode: null, ask: null, keys: false, keysAt: 0,
      plan: [], calls: [], alias: {}, files: [], task: '', title: '', tp: '',
    },
  };
}

// ---------- plan steps: TaskCreate, TaskUpdate, TodoWrite, TaskCreated, TaskCompleted ----------
const taskKey = t => (t.id ? 'id:' + t.id : 'subject:' + t.subject.toLowerCase());

function findTask(tasks, id, subject) {
  const byId = id ? tasks.findIndex(t => t.id === id) : -1;
  if (byId >= 0) return byId;
  return subject ? tasks.findIndex(t => (!id || !t.id) && t.subject.toLowerCase() === subject.toLowerCase()) : -1;
}

function upsertTask(tasks, id, subject, done) {
  const at = findTask(tasks, id, subject);
  if (at < 0) return [...tasks, { id, subject, done: done === true }];
  const was = tasks[at];
  const next = { id: was.id || id, subject: subject || was.subject, done: done === undefined ? was.done : done };
  return tasks.map((t, i) => (i === at ? next : t));
}

const PLAN_OPS = {
  create: (tasks, id, subject) => (id || subject ? upsertTask(tasks, id, subject, undefined) : null),
  complete: (tasks, id, subject) => (id || subject ? upsertTask(tasks, id, subject, true) : null),
  delete: (tasks, id) => (id ? tasks.filter(t => t.id !== id) : null),
  update: (tasks, id, subject, plan) => {
    const status = str(plan.status);
    if (!id) return null;
    if (status === 'deleted') return tasks.filter(t => t.id !== id);
    if (findTask(tasks, id, '') < 0 && status !== 'completed') return subject ? upsertTask(tasks, id, subject, false) : null;
    return upsertTask(tasks, id, subject, status === 'completed' ? true : status ? false : undefined);
  },
  todo: (tasks, id, subject, plan) => list(plan.todos).map((t, i) => ({ id: 'todo:' + i, subject: '', done: isObj(t) && t.s === 'completed' })),
};

function applyPlan(s, plan) {
  if (!isObj(plan) || !PLAN_OPS[plan.op]) return s;
  const before = s.local.plan;
  const tasks = PLAN_OPS[plan.op](before, clip(plan.taskId, 80), clip(plan.subject, 80), plan);
  if (!tasks) return s;
  const wasDone = new Set(before.filter(t => t.done).map(taskKey));
  const finishedNow = tasks.filter(t => t.done && t.subject && !wasDone.has(taskKey(t)) && !before.some(b => b.done && b.subject === t.subject));
  const of = tasks.length;
  const next = { ...s, step: of ? { n: tasks.filter(t => t.done).length, of } : null, local: { ...s.local, plan: tasks } };
  return finishedNow.reduce((acc, t) => addDone(acc, sentence(t.subject)), next);
}

// ---------- satellites: sub-agents, workflows and shells ----------
function newSat(id, kind, t, fields) {
  return {
    id, kind, parent: '', monitor: false, state: RUNNING, bg: false, say: '', type: '', model: '', step: '', done: [],
    touching: { files: [] }, startedAt: t, endedAt: 0, taskId: '', atp: '', ...fields,
  };
}

// A satellite is found by its own id or by another id it is known by (a task id, a tool call id, a run).
function satId(s, id) {
  if (!id) return '';
  if (s.satellites.some(x => x.id === id)) return id;
  const to = s.local.alias[id];
  return to && s.satellites.some(x => x.id === to) ? to : '';
}

function findSat(s, id) {
  const real = satId(s, id);
  return real ? s.satellites.find(x => x.id === real) : null;
}

function withAlias(s, from, to) {
  if (!from || !to || from === to || s.local.alias[from] === to) return s;
  return { ...s, local: { ...s.local, alias: { ...s.local.alias, [from]: to } } };
}

// At most CAPS.satellites are kept; the oldest finished ones go first.
function capSats(sats) {
  if (sats.length <= CAPS.satellites) return sats;
  const drop = new Set(sats.filter(x => x.state !== RUNNING).slice(0, sats.length - CAPS.satellites).map(x => x.id));
  return sats.filter(x => !drop.has(x.id)).slice(-CAPS.satellites);
}

function putSat(s, sat) {
  const exists = s.satellites.some(x => x.id === sat.id);
  return { ...s, satellites: capSats(exists ? s.satellites.map(x => (x.id === sat.id ? sat : x)) : [...s.satellites, sat]) };
}

function patchSat(s, id, fn) {
  const real = satId(s, id);
  return real ? { ...s, satellites: s.satellites.map(x => (x.id === real ? fn(x) : x)) } : s;
}

const endSat = (sat, state, t) => (sat.state === RUNNING ? { ...sat, state, endedAt: Math.max(t, sat.startedAt) } : sat);
const reopen = sat => (sat.state === RUNNING ? sat : { ...sat, state: RUNNING, endedAt: 0 });

function endChildren(s, parentId, state, t, which) {
  return { ...s, satellites: s.satellites.map(x => (x.parent === parentId && x.state === RUNNING && which(x) ? endSat(x, state, t) : x)) };
}

const MAX_NESTING = 8;

// True when a running background agent or workflow above this satellite keeps it going.
function heldByBackground(s, sat, depth = 0) {
  const parent = sat.parent ? findSat(s, sat.parent) : null;
  if (!parent || depth >= MAX_NESTING) return false;
  return (parent.bg && parent.state === RUNNING) || heldByBackground(s, parent, depth + 1);
}

// A foreground Agent call or command blocks the main turn, so whatever is foreground ends with that
// turn (its SubagentStop or post may simply be late), unless a running background agent holds it.
function endMainForeground(s, state, t) {
  return { ...s, satellites: s.satellites.map(x => (!x.bg && !heldByBackground(s, x) ? endSat(x, state, t) : x)) };
}

const isMonitor = ev => ev.tool === 'Monitor' || ev.monitor === true;
const isShellEvent = ev => SHELL_TOOLS.includes(ev.tool) || ev.monitor === true;

function startShell(s, ev, stale) {
  const id = str(ev.id);
  if (!id || findSat(s, id)) return s;
  const monitor = isMonitor(ev);
  const sat = newSat(id, 'shell', ev.t, { parent: str(ev.agent), monitor, bg: ev.bg === true || monitor, say: clip(ev.say, CAPS.say) });
  return putSat(s, stale && !sat.bg && !sat.parent ? endSat(sat, 'done', s.local.endAt) : sat);
}

// How a tool call ended: a post is done unless ok is false; a fail is failed unless interrupted; denied is stopped.
function endedAs(ev, how) {
  if (how === 'post') return ev.ok === false ? 'failed' : 'done';
  return ev.intr === true || how === 'denied' ? 'stopped' : 'failed';
}

// post: a background or moved command keeps running under its task id; anything else ends.
function endShell(s, ev, how) {
  const id = str(ev.id);
  if (!id) return s;
  const sat = findSat(s, id);
  const keeps = how === 'post' && ev.ok !== false && (ev.bg === true || ev.moved === true || Boolean(sat && sat.bg));
  const base = sat || newSat(id, 'shell', ev.t, { parent: str(ev.agent), monitor: isMonitor(ev), say: clip(ev.say, CAPS.say) });
  if (keeps) {
    const taskId = clip(ev.bgId, 80) || base.taskId;
    return withAlias(putSat(s, { ...base, bg: true, taskId }), taskId, base.id);
  }
  return putSat(s, endSat(base, endedAs(ev, how), ev.t));
}

function addCall(s, ev) {
  const id = str(ev.id);
  if (!id || satId(s, id) || s.local.calls.some(c => c.id === id)) return s;
  const call = { id, say: clip(ev.say, CAPS.say), bg: ev.bg === true, parent: str(ev.agent), t: ev.t };
  return { ...s, local: { ...s.local, calls: [...s.local.calls, call].slice(-CAPS.calls) } };
}

// The Agent call that started a sub-agent: the one named by its tool id, else the oldest waiting.
function takeCall(s, toolId) {
  const call = toolId ? s.local.calls.find(c => c.id === toolId) : s.local.calls[0];
  if (!call) return { s, call: null };
  return { s: { ...s, local: { ...s.local, calls: s.local.calls.filter(c => c !== call) } }, call };
}

function launchedAgent(s, ev, sat, taskId) {
  const id = str(ev.id);
  if (sat) return withAlias(withAlias(patchSat(s, sat.id, x => ({ ...x, bg: true, taskId: taskId || x.taskId })), id, sat.id), taskId, sat.id);
  if (!taskId) return s;
  const { s: rest, call } = takeCall(s, id);
  const fresh = newSat(taskId, 'agent', call ? call.t : ev.t, { say: call ? call.say : clip(ev.say, CAPS.say), parent: call ? call.parent : str(ev.agent), bg: true, taskId });
  return withAlias(putSat(rest, fresh), id, taskId);
}

function endAgentCall(s, ev, how) {
  const taskId = clip(ev.bgId, 80);
  const sat = findSat(s, str(ev.id)) || findSat(s, taskId);
  if (how === 'post' && ev.ok !== false && (ev.bg === true || ev.moved === true)) return launchedAgent(s, ev, sat, taskId);
  const { s: rest } = takeCall(s, str(ev.id));
  if (!sat) return rest;
  return patchSat(rest, sat.id, x => endSat(x, endedAs(ev, how), ev.t));
}

function startWorkflow(s, ev) {
  const id = str(ev.id);
  if (!id || findSat(s, id)) return s;
  return putSat(s, newSat(id, 'workflow', ev.t, { parent: str(ev.agent), bg: true, say: clip(ev.say, CAPS.say) }));
}

function wfKeys(wf, bgId) {
  const w = isObj(wf) ? wf : {};
  return { taskId: clip(bgId, 80) || clip(w.taskId, 80), runKey: w.runId ? 'run:' + clip(w.runId, 80) : '' };
}

// A workflow agent may arrive before its workflow: a stand-in workflow holds it until the Workflow call is seen.
function ensureWorkflow(s, wf, t) {
  const { taskId, runKey } = wfKeys(wf, '');
  const found = findSat(s, taskId) || findSat(s, runKey);
  if (found) {
    const named = patchSat(s, found.id, x => ({ ...x, taskId: x.taskId || taskId }));
    return { s: withAlias(withAlias(named, taskId, found.id), runKey, found.id), id: found.id };
  }
  const id = taskId || runKey;
  return { s: withAlias(putSat(s, newSat(id, 'workflow', t, { bg: true, taskId })), runKey, id), id };
}

function mergeWorkflow(s, own, other, keys) {
  const merged = { ...other, say: other.say || own.say, parent: other.parent || own.parent, startedAt: Math.min(own.startedAt, other.startedAt), taskId: keys.taskId || other.taskId, bg: true };
  const sats = s.satellites.filter(x => x.id !== own.id).map(x => (x.id === other.id ? merged : x.parent === own.id ? { ...x, parent: other.id } : x));
  return withAlias(withAlias(withAlias({ ...s, satellites: sats }, own.id, other.id), keys.taskId, other.id), keys.runKey, other.id);
}

function launchedWorkflow(s, ev) {
  const id = str(ev.id);
  const keys = wfKeys(ev.wf, ev.bgId);
  const own = findSat(s, id);
  const other = findSat(s, keys.taskId) || findSat(s, keys.runKey);
  if (own && other && own.id !== other.id) return mergeWorkflow(s, own, other, keys);
  const base = own || other || newSat(id, 'workflow', ev.t, { bg: true, say: clip(ev.say, CAPS.say), parent: str(ev.agent) });
  const next = putSat(s, { ...base, bg: true, taskId: keys.taskId || base.taskId });
  return withAlias(withAlias(withAlias(next, id, base.id), keys.taskId, base.id), keys.runKey, base.id);
}

function startToolSatellite(s, ev, stale) {
  if (isShellEvent(ev)) return startShell(s, ev, stale);
  if (AGENT_TOOLS.includes(ev.tool)) return addCall(s, ev);
  return ev.tool === WORKFLOW_TOOL ? startWorkflow(s, ev) : s;
}

function endToolSatellite(s, ev, how) {
  const sat = findSat(s, str(ev.id));
  const kind = sat ? sat.kind : '';
  if (isShellEvent(ev) || kind === 'shell') return endShell(s, ev, how);
  if (AGENT_TOOLS.includes(ev.tool) || kind === 'agent') return endAgentCall(s, ev, how);
  if (ev.tool !== WORKFLOW_TOOL && kind !== 'workflow') return s;
  if (how === 'post' && ev.ok !== false) return launchedWorkflow(s, ev);
  return patchSat(s, str(ev.id), x => endSat(x, endedAs(ev, how), ev.t));
}

function fromTask(id, type, t) {
  const kind = type === 'agent' ? 'agent' : type === 'workflow' ? 'workflow' : 'shell';
  return newSat(id, kind, t, { bg: true, taskId: id, monitor: type === 'monitor' });
}

const typeOf = ev => str(ev.type) || (ev.tool === 'Agent' ? 'agent' : ev.tool === WORKFLOW_TOOL ? 'workflow' : isMonitor(ev) ? 'monitor' : 'shell');

// A Stop's list of background tasks still running opens any the orb has not seen, or reopens one.
function applyBgList(s, tasks, t) {
  return list(tasks).reduce((acc, task) => {
    const id = isObj(task) ? clip(task.id, 80) : '';
    if (!id || (task.status && str(task.status).toLowerCase() !== RUNNING)) return acc;
    const sat = findSat(acc, id);
    if (sat) return patchSat(acc, sat.id, x => ({ ...reopen(x), bg: true, taskId: x.taskId || id }));
    return putSat(acc, fromTask(id, str(task.type), t));
  }, s);
}

// The event line (formats.md) ends a task with ok and intr; a status word, as in task notes and Stop lists,
// says the same, and "running" opens or reopens the task instead.
function bgEndState(ev) {
  if (ev.intr === true) return 'stopped';
  if (ev.ok === false) return 'failed';
  return END_STATES[str(ev.status).toLowerCase()] || 'done';
}

function onBgEnd(s, ev) {
  const key = clip(ev.bgId, 80) || clip(ev.id, 80);
  const status = str(ev.status).toLowerCase();
  const sat = findSat(s, clip(ev.bgId, 80)) || findSat(s, clip(ev.id, 80));
  if (status === RUNNING) {
    if (sat) return sat.state === RUNNING ? s : patchSat(s, sat.id, reopen);
    return key ? putSat(s, fromTask(key, typeOf(ev), ev.t)) : s;
  }
  if (!sat || sat.state !== RUNNING) return s;
  const state = bgEndState(ev);
  const next = patchSat(s, sat.id, x => endSat(x, state, ev.t));
  return sat.kind === 'workflow' ? endChildren(next, sat.id, state === 'done' ? 'done' : 'stopped', ev.t, () => true) : next;
}

// A SubagentStart fills in what an earlier line about the same agent did not know.
function mergeStart(seen, id, t, f, parent) {
  if (!seen) return newSat(id, 'agent', t, { ...f, parent });
  return {
    ...seen, startedAt: Math.min(seen.startedAt, t), parent: seen.parent || parent, type: f.type || seen.type, model: f.model || seen.model,
    atp: f.atp || seen.atp, say: seen.say || f.say, bg: seen.bg || f.bg,
  };
}

function onSubStart(s, ev) {
  const id = str(ev.agent);
  if (!id) return s;
  const wf = isObj(ev.wf) && (ev.wf.taskId || ev.wf.runId) ? ev.wf : null;
  const known = findSat(s, id);
  const linked = wf || (known && known.say) ? { s, call: null } : takeCall(s, str(ev.id));
  const call = linked.call;
  const w = wf ? ensureWorkflow(linked.s, wf, ev.t) : { s: linked.s, id: call ? call.parent : '' };
  const fields = { type: clip(ev.atype, 60), model: clip(ev.model, 60), atp: str(ev.atp), say: call ? call.say : '', bg: Boolean(call && call.bg) };
  const next = putSat(w.s, mergeStart(findSat(w.s, id), id, ev.t, fields, w.id));
  return call ? withAlias(next, call.id, id) : next;
}

function onSubStop(s, ev) {
  const id = str(ev.agent);
  if (!id) return s;
  const base = findSat(s, id) || newSat(id, 'agent', ev.t, { type: clip(ev.atype, 60) });
  const did = list(ev.did).map(d => clip(d, CAPS.doneChars)).filter(Boolean).slice(-CAPS.done);
  const sat = { ...endSat(base, 'done', ev.t), done: did.length ? did : base.done, model: clip(ev.model, 60) || base.model, atp: str(ev.atp) || base.atp };
  return endChildren(putSat(s, sat), sat.id, 'done', ev.t, x => !x.bg);
}

// ---------- files the orb touches ----------
function safeRepo(repoOf, file) {
  try {
    const r = repoOf(file);
    return r && typeof r.project === 'string' && r.project && typeof r.rel === 'string' && r.rel ? r : null;
  } catch {
    return null;
  }
}

// opts.repoOf(file) -> {project, rel} turns absolute files into repo-relative touching (lib/touching.js).
function applyFiles(s, files, agent, opts) {
  const abs = list(files).filter(f => typeof f === 'string' && f).slice(0, CAPS.files);
  if (!abs.length) return s;
  const next = { ...s, local: { ...s.local, files: touching.uniqueLast([...s.local.files, ...abs], CAPS.files) } };
  const hits = typeof opts.repoOf === 'function' ? abs.map(f => safeRepo(opts.repoOf, f)).filter(Boolean) : [];
  if (!hits.length) return next;
  const project = hits[hits.length - 1].project;
  const rels = hits.filter(h => h.project === project).map(h => h.rel);
  const merged = { ...next, touching: touching.mergeTouch(next.touching, { project, files: rels }, CAPS.files) };
  if (!agent) return merged;
  return patchSat(merged, agent, x => ({ ...x, touching: { files: touching.uniqueLast([...x.touching.files, ...rels], CAPS.files) } }));
}

// ---------- the main agent ----------
function busyUntil(s, t) {
  return s.local.turn === 'running' ? s.local.busyMs + Math.max(0, t - s.local.turnAt) : s.local.busyMs;
}

function withAsk(s, ev) {
  const options = list(ev.options).map(o => clip(o, CAPS.option)).filter(Boolean).slice(0, CAPS.options);
  return { ...s, question: clip(ev.ask, CAPS.question) || s.question, options, local: { ...s.local, ask: { id: str(ev.id), kind: 'picker' } } };
}

function onPrompt(s, ev) {
  if (ev.t < s.local.turnAt) return s;
  const kept = s.satellites.filter(x => x.state === RUNNING);
  const live = new Set(kept.map(x => x.id));
  const alias = Object.fromEntries(Object.entries(s.local.alias).filter(([, to]) => live.has(to)));
  const local = { ...s.local, turn: 'running', turnAt: ev.t, busyMs: busyUntil(s, ev.t), doingAt: ev.t, inFlight: {}, ask: null, keys: false, task: clip(ev.task, CAPS.task) || s.local.task, alias };
  return { ...s, doing: '', done: [], question: '', options: [], mainFailed: '', failed: '', satellites: kept, local };
}

function onPre(s, ev, opts) {
  if (ev.agent) return onAgentEvent(s, ev, opts, 'pre');
  const id = str(ev.id);
  const stale = ev.t < s.local.turnAt || (s.local.turn !== 'running' && ev.t < s.local.endAt);
  const base = applyFiles(applyPlan(s, ev.plan), ev.files, '', opts);
  if (id && (base.local.finished.includes(id) || findSat(base, id))) return base;
  const next = startToolSatellite(base, ev, stale);
  if (stale || !id) return next;
  const turn = next.local.turn === 'running' ? {} : { turn: 'running', turnAt: ev.t };
  const keys = next.local.keys && ev.t <= next.local.keysAt;
  const local = { ...next.local, ...turn, keys };
  if (ev.tool === ASK_TOOL) return withAsk({ ...next, local }, ev);
  const fresher = ev.t >= local.doingAt;
  const inFlight = Object.fromEntries([...Object.entries(local.inFlight), [id, { tool: clip(ev.tool, 40), say: clip(ev.say, CAPS.say), t: ev.t }]].slice(-CAPS.finished));
  return { ...next, doing: fresher ? clip(ev.say, CAPS.doing) || next.doing : next.doing, local: { ...local, inFlight, doingAt: fresher ? ev.t : local.doingAt } };
}

function interrupt(s, t) {
  if (s.local.turn !== 'running') return s;
  const local = { ...s.local, turn: 'interrupted', endAt: t, busyMs: busyUntil(s, t), inFlight: {}, ask: null, keys: false };
  return endMainForeground({ ...s, doing: '', local }, 'stopped', t);
}

function endMainTool(s, ev, how) {
  const id = str(ev.id);
  if (!id) return s;
  const was = s.local.inFlight[id];
  const inFlight = Object.fromEntries(Object.entries(s.local.inFlight).filter(([k]) => k !== id));
  const counted = how === 'post' && !s.local.finished.includes(id) ? 1 : 0;
  const answered = Boolean(s.local.ask && s.local.ask.id === id);
  const local = { ...s.local, inFlight, finished: remember(s.local.finished, id), steps: s.local.steps + counted, ask: answered ? null : s.local.ask };
  const next = endToolSatellite({ ...s, local, ...(answered ? { question: '', options: [] } : {}) }, ev, how);
  if (how === 'post') return next;
  if (ev.intr === true) return interrupt(next, ev.t);
  const said = was ? was.say : '';
  return addDone(next, how === 'denied' ? `${clip(ev.say, 80) || said || 'A step'} was not approved.` : failSentence(ev.say, said));
}

// Events from inside a sub-agent: its first line starts it, its steps and shells hang off it.
function onAgentEvent(s, ev, opts, how) {
  const agent = str(ev.agent);
  const sat = findSat(s, agent);
  const started = !sat ? putSat(s, newSat(agent, 'agent', ev.t, {})) : how === 'pre' && ev.t > sat.endedAt && sat.state !== RUNNING ? patchSat(s, agent, reopen) : s;
  const next = applyFiles(started, ev.files, agent, opts);
  if (how === 'pre') return patchSat(startToolSatellite(next, ev, false), agent, x => ({ ...x, step: clip(ev.say, CAPS.step) || x.step }));
  const ended = endToolSatellite(next, ev, how);
  if (how !== 'fail' || ev.intr === true) return ended;
  return patchSat(ended, agent, x => ({ ...x, done: addDoneTo(x.done, failSentence(ev.say, x.step), CAPS.done) }));
}

const onPost = (s, ev, opts) => (ev.agent ? onAgentEvent(s, ev, opts, 'post') : endMainTool(applyFiles(applyPlan(s, ev.plan), ev.files, '', opts), ev, 'post'));
const onFail = (s, ev, opts) => (ev.agent ? onAgentEvent(s, ev, opts, 'fail') : endMainTool(s, ev, 'fail'));
const onDenied = (s, ev, opts) => (ev.agent ? onAgentEvent(s, ev, opts, 'denied') : endMainTool(s, ev, 'denied'));

function onStop(s, ev) {
  if (ev.t < s.local.turnAt) return s;
  const did = list(ev.did).map(d => clip(d, CAPS.doneChars)).filter(Boolean);
  const question = list(ev.questions).map(q => clip(q, CAPS.question)).find(Boolean) || '';
  const local = { ...s.local, turn: 'ended', endAt: ev.t, busyMs: busyUntil(s, ev.t), inFlight: {}, keys: false, ask: question ? { id: '', kind: 'text' } : null };
  const next = did.reduce(addDone, { ...s, doing: '', question, options: [], local });
  return applyBgList(endMainForeground(next, 'done', ev.t), ev.bgTasks, ev.t);
}

function onStopFail(s, ev) {
  if (ev.t < s.local.turnAt) return s;
  const text = FAIL_TEXT[ev.err] || FAIL_TEXT.other;
  const local = { ...s.local, turn: 'failed', endAt: ev.t, busyMs: busyUntil(s, ev.t), inFlight: {}, keys: false, ask: null };
  return endMainForeground({ ...s, doing: '', question: '', options: [], mainFailed: text, failed: text, local }, 'stopped', ev.t);
}

function onNotify(s, ev) {
  if (!KEYS_KINDS.includes(ev.kind) || ev.t < s.local.turnAt) return s;
  return { ...s, local: { ...s.local, keys: true, keysAt: ev.t } };
}

function onSession(s, ev) {
  const source = clip(ev.source, 20);
  const local = { ...s.local, sessionSeen: true, session: clip(ev.session, 80) || s.local.session, source };
  if (source !== 'clear') return { ...s, local };
  const satellites = s.satellites.filter(x => x.state === RUNNING);
  return { ...s, step: null, doing: '', done: [], question: '', options: [], satellites, local: { ...local, turn: 'none', plan: [], ask: null, keys: false, inFlight: {} } };
}

// The pty ended. Unexpected (a non-zero code, or before any session) is the failed state.
function onExit(s, ev) {
  const code = Number.isFinite(ev.code) ? ev.code : null;
  const unexpected = code !== 0 || !s.local.sessionSeen;
  const text = !unexpected ? '' : code === null ? 'Claude Code stopped unexpectedly.' : `Claude Code stopped unexpectedly with exit code ${code}.`;
  const turn = unexpected ? 'failed' : s.local.turn === 'running' ? 'interrupted' : s.local.turn;
  const local = { ...s.local, turn, endAt: Math.max(s.local.endAt, ev.t), busyMs: busyUntil(s, ev.t), exited: true, exitCode: code, inFlight: {}, ask: null, keys: false };
  const satellites = s.satellites.map(x => endSat(x, 'stopped', ev.t));
  return { ...s, doing: '', question: '', options: [], mainFailed: text || s.mainFailed, failed: text || s.failed, satellites, local };
}

const HANDLERS = {
  prompt: onPrompt, pre: onPre, post: onPost, fail: onFail, denied: onDenied, stop: onStop, stopfail: onStopFail, notify: onNotify,
  session: onSession, exit: onExit, task: (s, ev) => applyPlan(s, ev.plan), substart: onSubStart, substop: onSubStop, bgend: onBgEnd,
};

const lastArea = s => s.touching.areas[s.touching.areas.length - 1] || '';
const nameInputs = s => ({ project: s.touching.project, area: lastArea(s), title: s.local.title, task: s.local.task });

// The name follows a new prompt, title or project (lib/orb-name.js).
function rename(prev, next) {
  if (next.name && !shouldRename(nameInputs(prev), nameInputs(next))) return next;
  const name = nameFor({ ...nameInputs(next), model: next.model });
  return name === next.name ? next : { ...next, name };
}

function settle(prev, next, ev) {
  const title = clip(ev.title, CAPS.title);
  const titled = title && title !== next.local.title ? { ...next, local: { ...next.local, title } } : next;
  const named = rename(prev, titled);
  const at = Math.max(named.at, ev.t);
  const timed = { ...named, at, local: { ...named.local, lastAt: Math.max(named.local.lastAt, ev.t), tp: str(ev.tp) || named.local.tp } };
  const eff = effectiveState(timed, {}, at);
  return { ...timed, sats: counts(timed), state: eff.state, waiting: eff.waiting, minutes: eff.minutes };
}

// One event line in, a new status out. Lines that cannot be used return the same status.
function reduce(status, event, opts) {
  if (!isStatus(status) || !isEvent(event)) return status;
  const handler = HANDLERS[event.e];
  const next = handler ? handler(status, event, isObj(opts) ? opts : {}) : status;
  return next === status ? status : settle(status, next, event);
}

// ---------- the state by spec line 82 ----------
const isQuiet = (s, now) => Object.keys(s.local.inFlight).length === 0 && now - s.local.lastAt >= QUIET_MS;

function minutesOf(s, now, ended) {
  const L = s.local;
  const open = !ended && L.turn === 'running' ? Math.max(0, (isQuiet(s, now) ? L.lastAt : now) - L.turnAt) : 0;
  return Math.round((L.busyMs + open) / MINUTE_MS);
}

function pickState(running, s, waiting) {
  if (running) return 'working';
  if (s.local.turn === 'failed' && s.failed) return 'failed';
  if (waiting) return waiting;
  return s.local.turn === 'ended' ? 'done' : 'idle';
}

// Anything running (the main turn or any satellite) is working, with waiting and mainFailed still shown;
// otherwise failed > keys > question > done > idle. 90 quiet seconds with nothing in flight end a turn
// that never reported its end (Esc), and an ended terminal is never working. facts: {ended}.
function effectiveState(status, facts, now) {
  if (!isStatus(status)) return { state: 'idle', waiting: null, mainFailed: '', question: '', options: [], failed: '', minutes: 0 };
  const L = status.local;
  const t = Number.isFinite(now) ? now : status.at;
  const ended = (isObj(facts) && facts.ended === true) || L.exited;
  const waiting = L.keys ? 'keys' : L.ask ? 'question' : null;
  const mainRunning = !ended && L.turn === 'running' && !waiting && !isQuiet(status, t);
  const satsRunning = !ended && status.satellites.some(x => x.state === RUNNING);
  return {
    state: pickState(mainRunning || satsRunning, status, waiting), waiting, mainFailed: status.mainFailed,
    question: status.question, options: status.options, failed: status.failed, minutes: minutesOf(status, t, ended),
  };
}

// ---------- counts ----------
// Agents and workflow agents count as agents (a workflow counts itself until its agents show);
// Bash, PowerShell and Monitor count as shells, inside sub-agents too. Finished means done.
function counts(status) {
  const sats = isStatus(status) ? status.satellites : [];
  const parents = new Set(sats.filter(x => x.kind === 'agent' && x.parent).map(x => x.parent));
  const groupOf = x => (x.kind === 'shell' ? 'shells' : x.kind === 'agent' || !parents.has(x.id) ? 'agents' : '');
  return sats.reduce((acc, x) => {
    const g = groupOf(x);
    const k = x.state === RUNNING ? 'running' : 'done';
    return g ? { ...acc, [g]: { ...acc[g], [k]: acc[g][k] + 1 } } : acc;
  }, { agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } });
}

// '1 shell running', '2 shells running', '3 running, 2 done' (agents only), '2 agents and 1 shell running, 3 done'.
function countsLine(c) {
  const n = (g, k) => (isObj(c) && isObj(c[g]) && Number.isFinite(c[g][k]) ? c[g][k] : 0);
  const [ar, ad, sr, sd] = [n('agents', 'running'), n('agents', 'done'), n('shells', 'running'), n('shells', 'done')];
  const bare = sr + sd === 0;
  const word = (k, one, many) => (k === 1 ? one : many);
  const phrase = (a, sh) => [a ? (bare ? `${a}` : `${a} ${word(a, 'agent', 'agents')}`) : '', sh ? `${sh} ${word(sh, 'shell', 'shells')}` : ''].filter(Boolean).join(' and ');
  if (ar + sr) return [`${phrase(ar, sr)} running`, ad + sd ? `${ad + sd} done` : ''].filter(Boolean).join(', ');
  return ad + sd ? `${phrase(ad, sd)} done` : '';
}

// ---------- the public view ----------
const num = v => (Number.isFinite(v) ? v : 0);
const isRelPath = p => typeof p === 'string' && p !== '' && !/^(?:[\\/~%]|[A-Za-z]:)/.test(p) && !p.split(/[\\/]/).includes('..') && !looksSecret(p);

function publicTouching(t) {
  const x = isObj(t) ? t : {};
  return { project: safeText(x.project, 60), areas: list(x.areas).filter(isRelPath).slice(-10), files: list(x.files).filter(isRelPath).slice(-CAPS.files) };
}

function publicSat(sat, now) {
  const minutes = Math.max(0, Math.round(((sat.endedAt || now) - sat.startedAt) / MINUTE_MS));
  return { kind: sat.kind, state: sat.state, say: safeText(sat.say, CAPS.publicSay), minutes, model: safeText(sat.model, 60) };
}

// What may leave the computer: public keys only, up to 40 satellites plus counts of the rest,
// no command, output, path, session, account, code or secret-looking text. Personal orbs: null.
function publicView(status) {
  if (!isStatus(status) || !status.workspace || status.workspace === 'personal') return null;
  const ordered = [...status.satellites.filter(x => x.state === RUNNING), ...status.satellites.filter(x => x.state !== RUNNING).reverse()];
  const rest = counts({ ...status, satellites: ordered.slice(CAPS.publicSatellites) });
  const model = modelOf(status.model);
  return {
    v: 2, id: str(status.id), name: safeText(status.name, CAPS.name) || safeText(model.name, 60), owner: str(status.owner), computer: str(status.computer),
    model: { id: safeText(model.id, 60), name: safeText(model.name, 60) }, workspace: str(status.workspace), state: str(status.state),
    waiting: status.waiting === 'question' || status.waiting === 'keys' ? status.waiting : null, mainFailed: safeText(status.mainFailed, CAPS.failed),
    step: isObj(status.step) ? { n: num(status.step.n), of: num(status.step.of) } : null, doing: safeText(status.doing, CAPS.doing),
    done: list(status.done).map(d => safeText(d, CAPS.doneChars)).filter(Boolean).slice(-CAPS.done), question: safeText(status.question, CAPS.question),
    options: list(status.options).map(o => safeText(o, CAPS.option)).filter(Boolean).slice(0, CAPS.options), failed: safeText(status.failed, CAPS.failed),
    touching: publicTouching(status.touching), tokens: num(status.tokens), minutes: num(status.minutes), driving: status.driving === true,
    sats: counts(status), at: num(status.at), satellites: ordered.slice(0, CAPS.publicSatellites).map(x => publicSat(x, num(status.at))),
    more: { agents: rest.agents.running + rest.agents.done, shells: rest.shells.running + rest.shells.done },
  };
}

module.exports = {
  empty, reduce, effectiveState, counts, countsLine, publicView, PUBLIC_KEYS, CAPS,
  text: { clip, safeText, looksLikeCode, looksSecret, stripPaths, isRelPath },
};
