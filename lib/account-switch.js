'use strict';
// The next account for an orb whose account ran out, and how its chat comes along. The model never changes: the next
// account is the first of your own, then the pooled ones, that is signed in, ready (no first-run screen) and still has
// that model left; with none the orb waits. Switching by itself happens only when the setting is on; otherwise it is an
// offer. The chat comes along with --resume once, through the projects folder every slot shares; when Claude Code finds
// no conversation, the orb starts fresh from its plain-words summary, which never holds code. Nothing here starts a
// program or types anything: the part does, through ctx.restartTerm, ctx.startTerm and ctx.typeWhenReady.
const usage = require('./usage');

const NO_CONVERSATION = /No conversation found/i;
// Characters that mark code, a command or markup. A line with any of them stays out of the summary.
const CODE = /[`{}<>;$=|\\]/;
// C0 and C1 controls, line and paragraph separators and direction marks (as the status part's CONTROLS): typed into a
// terminal, ESC or Ctrl+C act as key presses. A part with any of them, once spaces are made plain, stays out too.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const PART_MAX = 160;
const DONE_MAX = 5;
const SUMMARY_MAX = 1000;
const MOVED = 'This chat moved to another account.';
const GENERIC = `${MOVED} Ask me what we were working on, and carry on from there.`;

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const str = v => (typeof v === 'string' ? v : '');

function readyCheck(ready) {
  if (typeof ready === 'function') return id => { try { return ready(id) === true; } catch { return false; } };
  if (isObj(ready)) return id => ready[id] === true;
  return () => true;
}

const modelName = (model, models) => {
  const m = (Array.isArray(models) ? models : []).find(x => isObj(x) && x.id === model);
  return (m && str(m.name)) || str(model) || 'this model';
};

/**
 * The account an orb moves to when its account ran out of a model, for the same model.
 * @param {{model: string, current: string, menu: object[], usage: object, ready?: object|Function, auto?: boolean,
 *   models?: object[], now?: number}} o menu items from accounts.menuFor; ready by account id (a table or a function)
 * @returns {{action: 'switch'|'offer'|'wait', model: string, account: object|null, say?: string}}
 */
function next({ model, current, menu, usage: cache, ready, auto = false, models = [], now = Date.now() }) {
  const isReady = readyCheck(ready);
  const doc = usage.normalize(cache);
  const items = (Array.isArray(menu) ? menu : []).filter(i => isObj(i) && i.id !== current && i.on === true);
  const ordered = [...items.filter(i => i.group !== 'pooled'), ...items.filter(i => i.group === 'pooled')];
  const windowsOf = id => (doc.accounts[id] ? doc.accounts[id].windows : []);
  const pick = ordered.find(i => isReady(i.id) && !usage.ranOut(windowsOf(i.id), model, models, now) && !usage.isOut(doc, i.id, model, now));
  if (!pick) return { action: 'wait', model, account: null, say: `No other account has ${modelName(model, models)} left, so this orb waits for its own to reset.` };
  return { action: auto === true ? 'switch' : 'offer', model, account: pick };
}

const sentence = text => (/[.?]$/.test(text) ? text : `${text}.`);
function plainOnly(text) {
  const t = str(text).replace(/\s+/g, ' ').trim();
  return t && !CONTROLS.test(t) && !CODE.test(t) ? t.slice(0, PART_MAX) : '';
}

// The plain parts of a status: its name, what it finished and what it was doing.
function plainParts(status) {
  const s = isObj(status) ? status : {};
  return {
    name: plainOnly(s.name), done: (Array.isArray(s.done) ? s.done : []).map(plainOnly).filter(Boolean).slice(-DONE_MAX), doing: plainOnly(s.doing),
  };
}

// The status's step of its plan, or null.
const stepOf = s => (isObj(s) && isObj(s.step) && isNum(s.step.n) && isNum(s.step.of) && s.step.of > 0 ? s.step : null);

// Whether the status shows work from a chat: what it finished, what it was doing, or its step. Its name alone is no
// chat, since the status part names every orb from its first hook line, a new one after its model.
function showsWork(status) {
  const p = plainParts(status);
  return p.done.length > 0 || Boolean(p.doing) || stepOf(status) !== null;
}

/**
 * The orb's plain-words summary to start a fresh chat from: its name, what it finished, what it was doing and its step.
 * Only status fields made of plain words are used, and any of them that looks like code is left out, so the summary
 * holds no code. The person's own prompt is never used, since it may hold code.
 * @param {object} status the orb's status.json
 * @returns {string} one line of at most 1000 characters
 */
function summaryFor(status) {
  const s = isObj(status) ? status : {};
  const { name, done, doing } = plainParts(s);
  const at = stepOf(s);
  const step = at ? `It was at step ${Math.round(at.n)} of ${Math.round(at.of)}.` : '';
  if (!name && !done.length && !doing) return GENERIC;
  const parts = [
    MOVED, 'Here is where it stood.', name ? sentence(`The task: ${name}`) : '', done.length ? `Done so far: ${done.map(sentence).join(' ')}` : '',
    doing ? sentence(`In progress: ${doing}`) : '', step, 'Carry on from there, and ask me if anything is unclear.',
  ];
  return parts.filter(Boolean).join(' ').slice(0, SUMMARY_MAX);
}

/**
 * How the chat comes along: resume once when the conversation is in the projects folder the new slot shares, and the
 * summary to start fresh from when it is not, or when the resume finds no conversation. With no conversation to resume
 * and no work in the status (an orb with no chat yet, which still has the name its model gave it), the words are empty:
 * nothing is typed for the person.
 * @param {{canResume: boolean, status: object}} o
 * @returns {{resume: boolean, words: string}}
 */
function plan({ canResume, status }) {
  const resume = canResume === true;
  return { resume, words: resume || showsWork(status) ? summaryFor(status) : '' };
}

/** Whether Claude Code's own words say the resume found no conversation. */
function resumeFailed(text) {
  return NO_CONVERSATION.test(str(text));
}

// MOVED opens every summary; lib/short-reply.js knows it by that, so a summary never becomes the orb's task.
module.exports = { next, plan, summaryFor, resumeFailed, NO_CONVERSATION, MOVED };
