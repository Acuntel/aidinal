'use strict';
// How to stop one satellite through the orb's own Claude Code, or why it cannot be stopped alone.
//  ask-orb:   a queued message asks the orb's model to stop that background task with TaskStop.
//  interrupt: Esc in the orb's terminal; it ends the whole current turn, and the text says so.
//  cannot:    why not, with what can be stopped instead (its workflow, its agent, or the whole orb).
// Pure: sat and orb come from lib/status.js.
const RUNNING = 'running';
const MAX_NESTING = 8;
// The task id goes into the orb as the person's own words, so only a plain id is ever used.
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// How the words typed into the orb open. lib/short-reply.js knows them by it, so they never become the orb's task.
const STOP_OPENING = 'Please use TaskStop to stop the background task';

function nounOf(sat) {
  if (sat.kind === 'shell') return sat.monitor ? 'monitor' : 'shell';
  return sat.kind === 'workflow' ? 'workflow' : 'agent';
}

function parentOf(orb, id) {
  const sats = orb && Array.isArray(orb.satellites) ? orb.satellites : [];
  return id ? sats.find(x => x && x.id === id) || null : null;
}

// The satellites above this one, nearest first, as far as the parent links go (bounded, loop-safe).
function ancestors(orb, sat) {
  const seen = new Set([sat.id]);
  const out = [];
  for (let parent = parentOf(orb, sat.parent); parent && out.length < MAX_NESTING && !seen.has(parent.id); parent = parentOf(orb, parent.parent)) {
    seen.add(parent.id);
    out.push(parent);
  }
  return out;
}

const cannot = (text, offer) => ({ how: 'cannot', text, offer });

function planStop(sat, orb) {
  const whole = { kind: 'orb', id: orb && typeof orb.id === 'string' ? orb.id : '' };
  if (!sat || typeof sat !== 'object') return cannot('That task is no longer on the map. You can stop the whole orb.', [whole]);
  const noun = nounOf(sat);
  if (sat.state !== RUNNING) return cannot(`This ${noun} has already finished.`, []);
  const above = ancestors(orb, sat);
  const workflow = above.find(x => x.kind === 'workflow');
  if (workflow) {
    return cannot(`This ${noun} is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.`, [{ kind: 'workflow', id: workflow.id }, whole]);
  }
  if (sat.bg) {
    if (!sat.taskId) return cannot(`This ${noun} has no task id yet, so it cannot be stopped alone. You can stop the whole orb.`, [whole]);
    if (typeof sat.taskId !== 'string' || !TASK_ID.test(sat.taskId)) {
      return cannot(`The task id of this ${noun} is not one that can be sent, so it cannot be stopped alone. You can stop the whole orb.`, [whole]);
    }
    return { how: 'ask-orb', text: `${STOP_OPENING} ${sat.taskId} now, and leave every other task running.`, offer: [] };
  }
  const agent = above.find(x => x.state === RUNNING && x.bg);
  if (agent) {
    return cannot(`This ${noun} runs inside a background agent. You can stop that agent or the whole orb.`, [{ kind: 'agent', id: agent.id }, whole]);
  }
  return { how: 'interrupt', text: `Stopping this ${noun} also stops the orb's current turn.`, offer: [] };
}

module.exports = { planStop, STOP_OPENING };
