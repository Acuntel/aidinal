'use strict';
// The phone as a remote (spec "Phone"): the asks waiting for Approve, shown whole with Approve and Deny, and a message to
// one of your own orbs, typed into it as its next prompt exactly as if it were typed at the computer. The phone
// listener (lib/phone-server.js) checks the cookie, the Host, the body and the words first; this decides the rest.
// Approve works only for an ask the phone may approve (lib/asks.js phoneView); Deny always works. Words go only to your
// own orbs, never a teammate's, never into a menu or a key press the orb is waiting on, and never while words wait
// unsent in its prompt at the computer, which the message's Enter would send too.
const path = require('path');
const atomic = require('./atomic');
const asks = require('./asks');

// Claude Code's bracketed paste: the words land in its box as one paste, so none of them acts as a key.
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const ORB_ID = /^[A-Za-z0-9_-]{1,80}$/;
const ANSWERS = Object.freeze(['approve', 'deny']);
const SAY = Object.freeze({
  noAsks: 'The asks are not ready yet.', gone: asks.SAY.gone, answer: asks.SAY.answer,
  noOrb: 'That orb is not open any more.', keys: 'This orb is waiting for a key, so answer it in its Terminal.',
  picker: 'This orb is waiting for a choice in a menu, so pick it in its Terminal.', noTyping: 'Covort cannot type into orbs just now.',
  unsent: 'Words wait unsent in this orb\'s prompt on the computer, so send or clear them there first.',
  failed: 'The asks could not be read just now, so try again in a moment.',
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const asksOfCtx = ctx => (isObj(ctx.asks) && typeof ctx.asks.list === 'function' && typeof ctx.asks.answer === 'function' ? ctx.asks : null);

/**
 * The asks waiting now, as the phone shows them (lib/asks.js phoneView), oldest first.
 * @param {object} ctx the shell context (ctx.asks from parts/60-phone.js)
 * @param {(line: string) => void} [report] told once when the asks could not be read
 * @returns {object[]}
 */
function asksOf(ctx, report = () => {}) {
  const store = asksOfCtx(ctx);
  if (!store) return [];
  try { return list(store.list()).map(asks.validAsk).filter(Boolean).map(asks.phoneView); } catch (e) {
    report(`The phone could not read the asks waiting for Approve (${String((e && e.message) || e).replace(/[.\s]+$/, '')}).`);
    return [];
  }
}

/**
 * Answers an ask from the phone: Approve only when the phone may approve it, Deny always.
 * @param {object} ctx
 * @param {string} id the ask's id
 * @param {*} body the request body, {answer: 'approve'|'deny'}
 * @returns {{status: number, body: object}}
 */
function answer(ctx, id, body) {
  const given = isObj(body) ? body.answer : undefined;
  if (!ANSWERS.includes(given)) return { status: 400, body: { error: SAY.answer } };
  const store = asksOfCtx(ctx);
  if (!store) return { status: 503, body: { error: SAY.noAsks } };
  const view = asksOf(ctx).find(v => v.id === id);
  if (!view) return { status: 404, body: { error: SAY.gone } };
  if (given === 'approve' && !view.can) return { status: 403, body: { error: view.note } };
  const r = store.answer(id, given, 'phone');
  if (!isObj(r) || r.ok !== true) return { status: 409, body: { error: isObj(r) && str(r.why) ? r.why : SAY.gone } };
  return { status: 200, body: { ok: true } };
}

function recOf(ctx, to) {
  const recs = ctx.orbs instanceof Map ? [...ctx.orbs.values()].filter(isObj) : [];
  return recs.find(rec => rec.orbId === to) || null;
}

function statusOf(rec) {
  const read = path.isAbsolute(str(rec.dir)) ? atomic.readJson(path.join(rec.dir, 'status.json'), null) : null;
  return isObj(read) ? read : {};
}

// Why the orb cannot take words now, or '' when it can: a key it waits for, or a menu of choices.
function busyWith(st) {
  if (st.state === 'keys' || st.waiting === 'keys') return SAY.keys;
  const asking = st.state === 'question' || st.waiting === 'question';
  return asking && list(st.options).length ? SAY.picker : '';
}

// Words wait unsent in the orb's prompt at the computer (ctx.unsentIn, the viewer part's count): a message's Enter would
// send them too. Without the count, words go as before.
function holdsUnsent(ctx, rec) {
  if (typeof ctx.unsentIn !== 'function') return false;
  try { return ctx.unsentIn(rec) === true; } catch { return false; }
}

/**
 * Types a message from the phone into one of your own orbs as its next prompt, with Enter, once its Claude Code is
 * ready (ctx.typeWhenReady). The words were checked by the listener: plain words, not a shell command, whose only
 * control character may be a line feed (TB decision 2), which stays inside the one paste, so only the Enter after it
 * sends them.
 * @param {object} ctx
 * @param {string} to the orb's id, as the phone's state gives it
 * @param {string} text
 * @returns {{status: number, body: object}}
 */
function tell(ctx, to, text) {
  const rec = ORB_ID.test(str(to)) ? recOf(ctx, to) : null;
  if (!rec) return { status: 404, body: { error: SAY.noOrb } };
  const busy = busyWith(statusOf(rec));
  if (busy) return { status: 409, body: { error: busy } };
  if (holdsUnsent(ctx, rec)) return { status: 409, body: { error: SAY.unsent } };
  if (typeof ctx.typeWhenReady !== 'function') return { status: 503, body: { error: SAY.noTyping } };
  const how = ctx.typeWhenReady(rec, `${PASTE_START}${text}${PASTE_END}`, { enter: true });
  if (how === 'closed') return { status: 404, body: { error: SAY.noOrb } };
  return { status: 200, body: { ok: true, queued: how !== 'typed' } };
}

module.exports = { asksOf, answer, tell, SAY, PASTE_START, PASTE_END };
