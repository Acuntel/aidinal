'use strict';
// How to stop one satellite through the orb's own Claude Code, or why it cannot be stopped alone.
//  ask-orb:   a queued message asks the orb's model to stop that background task with TaskStop.
//  interrupt: Esc in the orb's terminal; it ends the whole current turn, and the text says so.
//  cannot:    why not, with what can be stopped instead (its workflow, its agent, or the whole orb).
// Pure: sat and orb come from lib/status.js.
const RUNNING = 'running';

function nounOf(sat) {
  if (sat.kind === 'shell') return sat.monitor ? 'monitor' : 'shell';
  return sat.kind === 'workflow' ? 'workflow' : 'agent';
}

function parentOf(orb, id) {
  const sats = orb && Array.isArray(orb.satellites) ? orb.satellites : [];
  return id ? sats.find(x => x && x.id === id) || null : null;
}

const cannot = (text, offer) => ({ how: 'cannot', text, offer });

function planStop(sat, orb) {
  const whole = { kind: 'orb', id: orb && typeof orb.id === 'string' ? orb.id : '' };
  if (!sat || typeof sat !== 'object') return cannot('That task is no longer on the map. You can stop the whole orb.', [whole]);
  const noun = nounOf(sat);
  if (sat.state !== RUNNING) return cannot(`This ${noun} has already finished.`, []);
  const parent = parentOf(orb, sat.parent);
  if (parent && parent.kind === 'workflow') {
    return cannot(`This ${noun} is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.`, [{ kind: 'workflow', id: parent.id }, whole]);
  }
  if (sat.bg) {
    if (!sat.taskId) return cannot(`This ${noun} has no task id yet, so it cannot be stopped alone. You can stop the whole orb.`, [whole]);
    return { how: 'ask-orb', text: `Please use TaskStop to stop the background task ${sat.taskId} now, and leave every other task running.`, offer: [] };
  }
  if (parent && parent.state === RUNNING && parent.bg) {
    return cannot(`This ${noun} runs inside a background agent. You can stop that agent or the whole orb.`, [{ kind: 'agent', id: parent.id }, whole]);
  }
  return { how: 'interrupt', text: `Stopping this ${noun} also stops the orb's current turn.`, offer: [] };
}

module.exports = { planStop };
