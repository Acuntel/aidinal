'use strict';
// Turns what Claude Code wrote beside a session into satellite events (formats.md "Hook event line") for lib/status.js:
// task notes end a background task (bgend), a later Stop's background_tasks list ends the running tasks it leaves out,
// a workflow's agents that run no hooks come from their files under subagents/workflows/<runId>/, and a plain agent's
// meta file can say it finished. Meta files, their model and finished are read when they are there and never required.
// File reads take an fs-like object; everything else is pure.
const fs = require('fs');
const path = require('path');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
// lib/hook-run.js keeps at most this many tasks of a Stop's list: a list this long may have been cut short.
const LIST_MAX = 50;
const RUN_SCAN_MAX = 200;
const AGENT_FILE = /^agent-([A-Za-z0-9_-]{1,128})\.(?:jsonl|meta\.json)$/;
const RUNNING = 'running';
const RUN_KEY = 'run:';

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isStatus = s => isObj(s) && Array.isArray(s.satellites) && isObj(s.local);
// Only the fields that say something.
const compact = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));

/**
 * Where an agent's own transcript and meta file are: <session>/subagents/agent-<id>.*, or under workflows/<runId>/.
 * @param {string} transcriptPath the session's transcript (<session>.jsonl)
 * @param {string} agentId
 * @param {string} [runId]
 * @returns {{transcript: string, meta: string}|null}
 */
function agentFiles(transcriptPath, agentId, runId) {
  const tp = str(transcriptPath);
  if (!path.isAbsolute(tp) || !/\.jsonl$/i.test(tp) || !ID.test(str(agentId))) return null;
  if (runId !== undefined && runId !== '' && !ID.test(str(runId))) return null;
  const dir = path.join(tp.replace(/\.jsonl$/i, ''), 'subagents', ...(runId ? ['workflows', runId] : []));
  return { transcript: path.join(dir, `agent-${agentId}.jsonl`), meta: path.join(dir, `agent-${agentId}.meta.json`) };
}

/**
 * The agents a workflow run has written files for, by id.
 * @param {string} transcriptPath
 * @param {string} runId
 * @param {{readdirSync: Function}} [fsLike]
 * @returns {Array<{agentId: string, transcript: string, meta: string}>}
 */
function runAgents(transcriptPath, runId, fsLike = fs) {
  const probe = ID.test(str(runId)) ? agentFiles(transcriptPath, 'probe', runId) : null;
  if (!probe) return [];
  let names;
  try {
    names = fsLike.readdirSync(path.dirname(probe.transcript));
  } catch {
    return [];
  }
  const ids = [...new Set(list(names).map(n => (AGENT_FILE.exec(str(n)) || [])[1]).filter(Boolean))].sort().slice(0, RUN_SCAN_MAX);
  return ids.map(agentId => ({ agentId, ...agentFiles(transcriptPath, agentId, runId) }));
}

/**
 * An agent's meta file, read again only when its time or size changed since prev: then prev itself comes back.
 * stamp says which version was read; {stamp: '', meta: null, at: 0} when the file is missing or could not be read,
 * so a read that failed is tried again on the next call.
 * @param {string} file
 * @param {{stamp: string, meta: object|null, at: number}|null} prev what the last call gave for this file
 * @param {{statSync: Function, readFileSync: Function}} [fsLike]
 * @returns {{stamp: string, meta: object|null, at: number}}
 */
function freshMeta(file, prev, fsLike = fs) {
  let at = 0;
  let stamp = '';
  try {
    const st = fsLike.statSync(file);
    at = Number(st.mtimeMs) || 0;
    stamp = `${at}:${Number(st.size) || 0}`;
  } catch {
    return { stamp: '', meta: null, at: 0 };
  }
  if (isObj(prev) && prev.stamp === stamp) return prev;
  try {
    const meta = JSON.parse(String(fsLike.readFileSync(file, 'utf8')).replace(/^﻿/, ''));
    return isObj(meta) ? { stamp, meta, at } : { stamp, meta: null, at };
  } catch {
    return { stamp: '', meta: null, at: 0 };
  }
}

/**
 * An agent's meta file and when it was last written; {meta: null, at: 0} when it is missing or unreadable.
 * @param {string} file
 * @param {{statSync: Function, readFileSync: Function}} [fsLike]
 * @returns {{meta: object|null, at: number}}
 */
function readMeta(file, fsLike = fs) {
  const { meta, at } = freshMeta(file, null, fsLike);
  return { meta, at };
}

function recordsOf(text) {
  return str(text).split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } });
}

/**
 * The model a meta file names, or the first one an agent transcript's assistant messages name; '' when neither does.
 * @param {object|Array|string} metaOrTranscript a meta object, transcript records, or transcript text
 * @returns {string}
 */
function modelOf(metaOrTranscript) {
  if (isObj(metaOrTranscript)) return str(metaOrTranscript.model);
  const records = typeof metaOrTranscript === 'string' ? recordsOf(metaOrTranscript) : list(metaOrTranscript);
  const said = records.find(r => isObj(r) && r.type === 'assistant' && isObj(r.message) && typeof r.message.model === 'string');
  return said ? said.message.model : '';
}

/**
 * The workflows a status knows by run id, with whether each still runs.
 * @param {object} status
 * @returns {Array<{runId: string, satId: string, running: boolean, endedAt: number}>}
 */
function runsOf(status) {
  if (!isStatus(status)) return [];
  return Object.entries(isObj(status.local.alias) ? status.local.alias : {})
    .filter(([key]) => key.startsWith(RUN_KEY))
    .map(([key, satId]) => ({ runId: key.slice(RUN_KEY.length), sat: status.satellites.find(x => x.id === satId) }))
    .filter(r => ID.test(r.runId) && r.sat && r.sat.kind === 'workflow')
    .map(r => ({ runId: r.runId, satId: r.sat.id, running: r.sat.state === RUNNING, endedAt: Number(r.sat.endedAt) || 0 }));
}

/**
 * The running agents whose meta file is known from their transcript path.
 * @param {object} status
 * @returns {Array<{agentId: string, meta: string}>}
 */
function agentMetas(status) {
  if (!isStatus(status)) return [];
  return status.satellites
    .filter(x => x.kind === 'agent' && x.state === RUNNING && ID.test(str(x.id)) && path.isAbsolute(str(x.atp)) && /\.jsonl$/i.test(x.atp))
    .map(x => ({ agentId: x.id, meta: x.atp.replace(/\.jsonl$/i, '.meta.json') }));
}

/**
 * bgend lines for the running background tasks a Stop's list leaves out: they ended. A list that is missing (the
 * version sent none) or at its cap (it may have been cut short) ends nothing, and a task started after the Stop is kept.
 * @param {object} status the status after the Stop line
 * @param {Array|undefined} tasks the Stop line's bgTasks
 * @param {number} now the Stop line's time
 * @returns {object[]}
 */
function bgListToEvents(status, tasks, now) {
  if (!isStatus(status) || !Array.isArray(tasks) || tasks.length >= LIST_MAX) return [];
  const listed = new Set(tasks.filter(isObj).map(t => str(t.id)));
  return status.satellites
    .filter(x => x.state === RUNNING && x.bg && x.taskId && x.startedAt <= now && !listed.has(x.taskId))
    .map(x => ({ t: now, e: 'bgend', bgId: x.taskId, status: 'completed' }));
}

/**
 * bgend lines for task notes that carry a status, at each note's own time. A Monitor event has none and ends nothing.
 * @param {object[]} parsed notes from lib/task-notes.js parse
 * @param {number} now the time for a note that gave none
 * @returns {object[]}
 */
function notesToEvents(parsed, now) {
  return list(parsed).filter(n => isObj(n) && n.status && ID.test(str(n.taskId)))
    .map(n => compact({ t: Number(n.at) > 0 ? n.at : now, e: 'bgend', bgId: n.taskId, id: str(n.toolUseId), status: n.status, out: str(n.outputFile) }));
}

const knownAgent = (status, id) => status.satellites.some(x => x.id === id);

/**
 * The agent ids a run's list of seen ones holds: {runId: [ids] or Set}, its own keys only.
 * @param {object} seen
 * @param {string} runId
 * @returns {Set<string>}
 */
function seenIn(seen, runId) {
  const ids = isObj(seen) && Object.hasOwn(seen, runId) ? seen[runId] : null;
  return ids instanceof Set ? ids : new Set(list(ids));
}

// An agent of a workflow that runs no hooks starts when its files appear; once its workflow has ended, it ends with it.
// An agent the status knew once (seen) never starts again: a prompt drops the agents that ended, and their files stay.
function runEvents(status, runs, now, seen) {
  const known = new Map(runsOf(status).map(r => [r.runId, r]));
  return list(runs).flatMap(run => {
    const r = isObj(run) ? known.get(str(run.runId)) : null;
    if (!r) return [];
    const before = seenIn(seen, r.runId);
    return list(run.agents).filter(a => isObj(a) && ID.test(str(a.agentId)) && !knownAgent(status, a.agentId) && !before.has(a.agentId)).flatMap(a => {
      const meta = isObj(a.meta) ? a.meta : {};
      const at = Number(a.at) > 0 ? a.at : now;
      const start = compact({ t: r.running ? at : Math.min(at, r.endedAt || at), e: 'substart', agent: a.agentId, atype: str(meta.agentType) || 'workflow-subagent',
        model: modelOf(meta), atp: str(a.transcript), wf: { taskId: '', runId: r.runId } });
      return r.running ? [start] : [start, { t: Math.max(start.t, r.endedAt), e: 'substop', agent: a.agentId, atype: start.atype }];
    });
  });
}

// A running agent whose meta file says finished ended, even when its SubagentStop line never came.
function metaEvents(status, metas, now) {
  return list(metas).filter(m => isObj(m) && isObj(m.meta) && m.meta.finished === true)
    .filter(m => status.satellites.some(x => x.id === m.agentId && x.kind === 'agent' && x.state === RUNNING))
    .map(m => compact({ t: Number(m.at) > 0 ? m.at : now, e: 'substop', agent: m.agentId, model: modelOf(m.meta) }));
}

/**
 * Every satellite event the facts give, in the order they apply: task notes, the Stop list, workflow agents, meta files.
 * seen holds, by run id, the agents already turned into events: their files never start them again.
 * @param {object} status
 * @param {{notes?: object[], bgTasks?: Array, runs?: Array<{runId: string, agents: object[]}>, metas?: Array<{agentId: string, meta: object, at: number}>, seen?: Object<string, string[]|Set<string>>}} facts
 * @param {number} now
 * @returns {object[]}
 */
function reconcile(status, facts, now) {
  if (!isStatus(status)) return [];
  const f = isObj(facts) ? facts : {};
  return [
    ...notesToEvents(f.notes, now),
    ...(Array.isArray(f.bgTasks) ? bgListToEvents(status, f.bgTasks, now) : []),
    ...runEvents(status, f.runs, now, f.seen),
    ...metaEvents(status, f.metas, now),
  ];
}

/**
 * The hook lines in file order, each derived event placed before the first line later than it.
 * @param {object[]} lines
 * @param {object[]} derived
 * @returns {object[]}
 */
function mergeByTime(lines, derived) {
  const waiting = [...list(derived)].sort((a, b) => a.t - b.t);
  const out = [];
  for (const line of list(lines)) {
    while (waiting.length && waiting[0].t <= line.t) out.push(waiting.shift());
    out.push(line);
  }
  return [...out, ...waiting];
}

module.exports = {
  agentFiles, runAgents, readMeta, freshMeta, modelOf, runsOf, agentMetas, seenIn, bgListToEvents, notesToEvents, reconcile, mergeByTime, LIST_MAX,
};
