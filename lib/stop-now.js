'use strict';
// Whether a helper's Stop may type into its orb now (spec "Sub-agents and shells on the map": stopping goes through the
// orb's own Claude Code). lib/stop-plan.js says how a helper is stopped: a queued TaskStop message (ask-orb) or Esc in
// the orb's terminal (interrupt). Neither goes while the orb waits on a menu or a picker, since those keys would answer
// it for the person, nor while words wait unsent in its prompt: the message's Enter would send them too, and an Esc
// could go to them (a menu they opened, or the words themselves) instead of the turn. Then Stop types nothing, says why
// and offers the whole orb. Pure: status is the orb's status.json (lib/status.js); unsent is what the viewer part
// knows of its prompt. parts/36-viewer.js uses it for sat.view and sat.stop.
const stopPlan = require('./stop-plan.js');

const SAY = Object.freeze({
  askOrb: 'Stop asks the orb to end this background task and leave the rest running.',
  // The words for each way of typing: a message for the orb (ask-orb), or Esc in its terminal (interrupt).
  ask: Object.freeze({
    waiting: 'The orb is waiting for an answer, so Stop cannot ask it now. Answer it in the orb, or stop the whole orb.',
    waitingNow: 'The orb is waiting for an answer, so Stop cannot ask it now.',
    unsent: 'Words wait unsent in the orb\'s prompt, and Stop would send them with its own. Send or clear them in the orb, or stop the whole orb.',
    unsentNow: 'Words wait unsent in the orb\'s prompt, so Stop cannot ask it now.',
  }),
  esc: Object.freeze({
    waiting: 'The orb is waiting for an answer, so Stop cannot press Esc there now. Answer it in the orb, or stop the whole orb.',
    waitingNow: 'The orb is waiting for an answer, so Stop cannot press Esc there now.',
    unsent: 'Words wait unsent in the orb\'s prompt, and Stop\'s Esc could go to them instead of the turn. Send or clear them in the orb, or stop the whole orb.',
    unsentNow: 'Words wait unsent in the orb\'s prompt, so Stop cannot press Esc there now.',
  }),
});
// The plans that type into the orb, with their words for why they cannot now.
const TYPING = Object.freeze({ 'ask-orb': SAY.ask, interrupt: SAY.esc });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');

/**
 * Whether the orb's Claude Code waits on a menu: a permission or another dialog that asks for keys, or a picker
 * (AskUserQuestion). Words, Enter or Esc typed then would answer it for the person, and a digit could pick an option.
 * A question asked in words at the end of a turn is no menu: its prompt takes words as any prompt does.
 * @param {object} status the orb's status.json
 * @returns {boolean}
 */
function waitsOnMenu(status) {
  if (!isObj(status)) return false;
  if (status.waiting === 'keys') return true;
  const ask = isObj(status.local) && isObj(status.local.ask) ? status.local.ask : {};
  return status.waiting === 'question' && ((Array.isArray(status.options) && status.options.length > 0) || ask.kind === 'picker');
}

/**
 * How to stop a helper now: lib/stop-plan.js's plan, unless it would type into an orb that waits on a menu or a picker
 * (how 'waiting') or that holds words unsent in its prompt (how 'unsent'). Those two type nothing and offer the whole orb.
 * @param {object} sat the helper, as the orb's status keeps it
 * @param {object} status the orb's status.json
 * @param {boolean} unsent whether words wait unsent in the orb's prompt
 * @returns {{how: string, text: string, offer: object[], now?: string}} now: the shorter words shown before Stop is pressed
 */
function planFor(sat, status, unsent) {
  const plan = stopPlan.planStop(sat, status);
  const words = TYPING[plan.how];
  if (!words) return plan;
  const whole = [{ kind: 'orb', id: isObj(status) ? str(status.id) : '' }];
  if (waitsOnMenu(status)) return { how: 'waiting', text: words.waiting, now: words.waitingNow, offer: whole };
  if (unsent) return { how: 'unsent', text: words.unsent, now: words.unsentNow, offer: whole };
  return plan;
}

/**
 * What the viewer says under Stop before it is pressed.
 * @param {{how: string, text: string, offer: object[], now?: string}} plan planFor's answer
 * @returns {{how: string, say: string, offer: object[]}}
 */
function previewOf(plan) {
  const say = plan.how === 'ask-orb' ? SAY.askOrb : str(plan.now) || plan.text;
  return { how: plan.how, say, offer: plan.offer };
}

module.exports = { planFor, previewOf, waitsOnMenu, SAY };
